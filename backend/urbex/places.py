# SPDX-License-Identifier: AGPL-3.0-only
import json
import re
import sqlite3
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from pydantic import ValidationError

from .coordinates import distance_meters, to_amap, to_wgs84
from .errors import ApiError, ErrorCode
from .models import (
    AccessStatus,
    Basket,
    Link,
    LinkExtractResult,
    NearbyPlace,
    NearbyPlaces,
    PlaceArea,
    PlaceCreate,
    PlaceDetail,
    PlaceFields,
    PlaceFilters,
    PlaceImage,
    PlacePatch,
    PlaceStatus,
    PlaceSummary,
    Wgs84,
)
from .storage import now

DEFAULT_CATEGORIES = (
    "废墟",
    "工业遗址",
    "建筑",
    "自然景观",
    "城市景观",
    "公园",
    "博物馆",
    "展览",
    "店铺",
    "摄影点",
    "其他",
)
SCALARS = tuple(
    name
    for name in PlaceFields.model_fields
    if name not in {"tags", "links", "additional_categories"}
)
SELECT_SUMMARY = """
    SELECT p.*,
        (SELECT id FROM images WHERE place_id = p.id ORDER BY position LIMIT 1) AS cover_id,
        (SELECT json_group_array(tag) FROM (
            SELECT tag FROM place_tags WHERE place_id = p.id ORDER BY position
        )) AS tags_json
    FROM places p
"""
URL_PATTERN = re.compile(r"https?://[^\s<>\"'，。！？；、）》】]+", re.IGNORECASE)
SHARE_TITLE = re.compile(r"【([^】]{1,160})】")


def extract_link(text: str) -> LinkExtractResult:
    title = SHARE_TITLE.search(text)
    for match in URL_PATTERN.finditer(text):
        url = match.group().rstrip(".,!?;:")
        for opening, closing in (("(", ")"), ("[", "]"), ("{", "}")):
            while url.endswith(closing) and url.count(closing) > url.count(opening):
                url = url[:-1]
        try:
            link = Link(url=url, title=(title[1].strip() or None) if title else None)
        except ValidationError:
            continue
        return LinkExtractResult(link=link, fallback_note=None)
    return LinkExtractResult(link=None, fallback_note=text)


def image_url(image_id: str) -> str:
    return f"/api/v1/images/{image_id}"


def image_info(row: sqlite3.Row) -> PlaceImage:
    return PlaceImage(
        id=row["id"],
        url=image_url(row["id"]),
        media_type="image/webp",
        width=row["width"],
        height=row["height"],
        byte_size=row["byte_size"],
        created_at=row["created_at"],
    )


def row_coordinate(row: sqlite3.Row) -> Wgs84:
    return Wgs84(lng=row["lng"], lat=row["lat"], coordinate_system=row["coordinate_system"])


def summary(row: sqlite3.Row) -> PlaceSummary:
    coordinate = row_coordinate(row)
    return PlaceSummary(
        id=row["id"],
        name=row["name"],
        coordinate=coordinate,
        amap_coordinate=to_amap(coordinate),
        address=row["address"],
        category=row["category"],
        additional_categories=json.loads(row["additional_categories"]),
        tags=json.loads(row["tags_json"]),
        status=row["status"],
        access_status=row["access_status"],
        updated_at=row["updated_at"],
        cover_image_url=image_url(row["cover_id"]) if row["cover_id"] else None,
    )


def missing_place() -> ApiError:
    return ApiError(404, ErrorCode.NOT_FOUND, "The place does not exist or is deleted")


def get_place_row(connection: sqlite3.Connection, place_id: UUID, *, include_deleted: bool = False):
    where = "WHERE p.id = ?" if include_deleted else "WHERE p.id = ? AND p.deleted_at IS NULL"
    row = connection.execute(f"{SELECT_SUMMARY} {where}", (str(place_id),)).fetchone()
    if row is None:
        raise missing_place()
    return row


def detail(connection: sqlite3.Connection, place_id: UUID) -> PlaceDetail:
    row = get_place_row(connection, place_id)
    links = connection.execute(
        "SELECT url, title FROM place_links WHERE place_id = ? ORDER BY position", (str(place_id),)
    )
    images = connection.execute(
        "SELECT * FROM images WHERE place_id = ? ORDER BY position", (str(place_id),)
    )
    return PlaceDetail(
        **summary(row).model_dump(),
        province=row["province"],
        city=row["city"],
        district=row["district"],
        adcode=row["adcode"],
        access_info_date=row["access_info_date"],
        note=row["note"],
        transport_note=row["transport_note"],
        links=[Link(**link) for link in links],
        images=[image_info(image) for image in images],
        created_at=row["created_at"],
    )


def set_tags(connection: sqlite3.Connection, place_id: str, tags: list[str]) -> None:
    connection.execute("DELETE FROM place_tags WHERE place_id = ?", (place_id,))
    connection.executemany(
        "INSERT INTO place_tags (place_id, tag, position) VALUES (?, ?, ?)",
        [(place_id, tag, index) for index, tag in enumerate(dict.fromkeys(tags))],
    )


def set_links(connection: sqlite3.Connection, place_id: str, links: list[Link]) -> None:
    connection.execute("DELETE FROM place_links WHERE place_id = ?", (place_id,))
    connection.executemany(
        "INSERT INTO place_links (place_id, position, url, title) VALUES (?, ?, ?, ?)",
        [(place_id, index, link.url, link.title) for index, link in enumerate(links)],
    )


def category_json(categories: list[str], primary: str | None) -> str:
    return json.dumps([name for name in dict.fromkeys(categories) if name != primary])


def insert_place(
    connection: sqlite3.Connection,
    place: PlaceCreate,
    place_id: UUID,
    created_at: str,
    updated_at: str,
    deleted_at: str | None = None,
) -> None:
    coordinate = to_wgs84(place.coordinate)
    columns = (
        "id",
        "name",
        "lng",
        "lat",
        "created_at",
        "updated_at",
        "deleted_at",
        "additional_categories",
        *SCALARS,
    )
    values = [getattr(place, field) for field in SCALARS]
    if place.access_status == AccessStatus.UNKNOWN:
        values[SCALARS.index("access_info_date")] = None
    connection.execute(
        f"INSERT INTO places ({', '.join(columns)}) VALUES ({', '.join('?' for _ in columns)})",
        (
            str(place_id),
            place.name,
            coordinate.lng,
            coordinate.lat,
            created_at,
            updated_at,
            deleted_at,
            category_json(place.additional_categories, place.category),
            *values,
        ),
    )
    set_tags(connection, str(place_id), place.tags)
    set_links(connection, str(place_id), place.links)


def create(connection: sqlite3.Connection, place: PlaceCreate) -> PlaceDetail:
    place_id = uuid4()
    timestamp = now()
    insert_place(connection, place, place_id, timestamp, timestamp)
    return detail(connection, place_id)


def update(connection: sqlite3.Connection, place_id: UUID, patch: PlacePatch) -> PlaceDetail:
    current = get_place_row(connection, place_id)
    fields = patch.model_fields_set
    if not fields:
        return detail(connection, place_id)
    changes = {field: getattr(patch, field) for field in (*SCALARS, "name") if field in fields}
    if patch.coordinate is not None:
        coordinate = to_wgs84(patch.coordinate)
        changes.update(lng=coordinate.lng, lat=coordinate.lat)
    if changes.get("access_status", current["access_status"]) == AccessStatus.UNKNOWN:
        changes["access_info_date"] = None
    if "category" in fields or "additional_categories" in fields:
        categories = (
            patch.additional_categories
            if "additional_categories" in fields
            else json.loads(current["additional_categories"])
        )
        changes["additional_categories"] = category_json(
            categories, changes.get("category", current["category"])
        )
    changes["updated_at"] = now()
    connection.execute(
        f"UPDATE places SET {', '.join(f'{field} = ?' for field in changes)} WHERE id = ?",
        (*changes.values(), str(place_id)),
    )
    if "tags" in fields:
        set_tags(connection, str(place_id), patch.tags)
    if "links" in fields:
        set_links(connection, str(place_id), patch.links)
    return detail(connection, place_id)


def set_deleted(connection: sqlite3.Connection, place_id: UUID, deleted: bool) -> None:
    row = get_place_row(connection, place_id, include_deleted=True)
    if bool(row["deleted_at"]) != deleted:
        timestamp = now()
        connection.execute(
            "UPDATE places SET deleted_at = ?, updated_at = ? WHERE id = ?",
            (timestamp if deleted else None, timestamp, str(place_id)),
        )


def list_places(
    connection: sqlite3.Connection,
    query: str | None,
    statuses: list[PlaceStatus] | None,
    categories: list[str] | None,
    tags: list[str] | None,
    access: list[AccessStatus] | None,
    *,
    cities: list[str] | None = None,
    districts: list[str] | None = None,
    collection_id: UUID | None = None,
    updated_within_days: int | None = None,
    center: Wgs84 | None = None,
    radius_meters: int | None = None,
) -> list[PlaceSummary]:
    where = ["p.deleted_at IS NULL"]
    args = []
    for column, values in (
        ("status", statuses),
        ("access_status", access),
        ("city", cities),
        ("district", districts),
    ):
        if values:
            where.append(f"p.{column} IN ({', '.join('?' for _ in values)})")
            args.extend(values)
    if categories:
        placeholders = ", ".join("?" for _ in categories)
        where.append(f"""(p.category IN ({placeholders}) OR EXISTS (
            SELECT 1 FROM json_each(p.additional_categories) WHERE value IN ({placeholders})
        ))""")
        args.extend(categories * 2)
    if collection_id is not None:
        where.append("""EXISTS (
            SELECT 1 FROM place_collections c, json_each(c.place_ids) member
            WHERE c.id = ? AND member.value = p.id
        )""")
        args.append(str(collection_id))
    if updated_within_days is not None:
        where.append("p.updated_at >= ?")
        cutoff = datetime.now(UTC) - timedelta(days=updated_within_days)
        args.append(cutoff.isoformat(timespec="microseconds"))
    if tags:
        where.append(f"""EXISTS (SELECT 1 FROM place_tags t WHERE t.place_id = p.id
            AND t.tag IN ({", ".join("?" for _ in tags)}))""")
        args.extend(tags)
    if query:
        search = query.casefold()
        searchable = " OR ".join(
            f"instr(casefold(coalesce(p.{field}, '')), ?) > 0"
            for field in ("name", "address", "note", "transport_note")
        )
        where.append(f"""({searchable} OR EXISTS (
            SELECT 1 FROM place_tags t WHERE t.place_id = p.id AND instr(casefold(t.tag), ?) > 0
        ))""")
        args.extend([search] * 5)
    rows = connection.execute(
        f"{SELECT_SUMMARY} WHERE {' AND '.join(where)} ORDER BY p.updated_at DESC, p.id", args
    )
    return [
        summary(row)
        for row in rows
        if center is None
        or radius_meters is None
        or distance_meters(center, row_coordinate(row)) <= radius_meters
    ]


def filters(connection: sqlite3.Connection) -> PlaceFilters:
    categories = connection.execute("""
        SELECT category FROM places WHERE deleted_at IS NULL AND category IS NOT NULL
        UNION
        SELECT value FROM places p, json_each(p.additional_categories) WHERE p.deleted_at IS NULL
    """)
    tags = connection.execute("""
        SELECT DISTINCT t.tag FROM place_tags t JOIN places p ON p.id = t.place_id
        WHERE p.deleted_at IS NULL
    """)
    custom = {row[0] for row in categories}.difference(DEFAULT_CATEGORIES)
    areas = connection.execute("""
        SELECT DISTINCT city, district FROM places WHERE deleted_at IS NULL
          AND (city IS NOT NULL OR district IS NOT NULL)
        ORDER BY city, district
    """)
    return PlaceFilters(
        categories=[*DEFAULT_CATEGORIES, *sorted(custom)],
        tags=sorted(row[0] for row in tags),
        areas=[PlaceArea(**area) for area in areas],
    )


def nearby(
    connection: sqlite3.Connection,
    coordinate: Wgs84,
    radius: int,
    limit: int,
    exclude: UUID | None = None,
) -> NearbyPlaces:
    rows = connection.execute(
        """
        SELECT id, lng, lat, coordinate_system FROM places WHERE deleted_at IS NULL AND id != ?
    """,
        (str(exclude) if exclude else "",),
    )
    distances = [
        (distance, row["id"])
        for row in rows
        if (distance := distance_meters(coordinate, row_coordinate(row))) <= radius
    ]
    items = [
        NearbyPlace(
            **summary(get_place_row(connection, UUID(place_id))).model_dump(),
            distance_meters=round(distance),
        )
        for distance, place_id in sorted(distances)[:limit]
    ]
    return NearbyPlaces(items=items, radius_meters=radius)


def basket(connection: sqlite3.Connection) -> Basket:
    rows = connection.execute(f"""
        {SELECT_SUMMARY} JOIN basket_items b ON p.id = b.place_id
        WHERE p.deleted_at IS NULL ORDER BY b.position
    """)
    items = [summary(row) for row in rows]
    return Basket(items=items, count=len(items))
