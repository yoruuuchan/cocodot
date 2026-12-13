# SPDX-License-Identifier: AGPL-3.0-only
import hashlib
import json
import sqlite3
import zlib
from collections import Counter
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from tempfile import SpooledTemporaryFile
from typing import BinaryIO
from uuid import UUID
from zipfile import ZIP_DEFLATED, ZIP_STORED, BadZipFile, ZipFile

from PIL import Image
from pydantic import AwareDatetime, Field, StrictInt, ValidationError

from . import library
from .config import IMAGE_UPLOAD_BYTES, MAX_IMAGES, MIB
from .errors import ApiError, ErrorCode
from .images import MAX_EDGE
from .models import BackupSummary, Link, Model, PlaceCreate, Sha256, Wgs84
from .places import SCALARS, insert_place, row_coordinate
from .route_models import SavedRoute
from .routes import list_routes, put_route
from .storage import Store, now

BACKUP_VERSION = 4


class Manifest(Model):
    format_version: StrictInt
    created_at: AwareDatetime


class ArchivedPlace(PlaceCreate):
    id: UUID
    coordinate: Wgs84
    created_at: AwareDatetime
    updated_at: AwareDatetime
    deleted_at: AwareDatetime | None


class ArchivedImage(Model):
    id: UUID
    place_id: UUID
    blob_key: Sha256
    position: int = Field(ge=0, le=2**63 - 2)
    width: int = Field(ge=1, le=MAX_EDGE)
    height: int = Field(ge=1, le=MAX_EDGE)
    byte_size: int = Field(ge=1, le=IMAGE_UPLOAD_BYTES)
    created_at: AwareDatetime


class ArchiveDataV1(Model):
    places: list[ArchivedPlace]
    images: list[ArchivedImage]
    basket: list[UUID]


class ArchiveDataV2(ArchiveDataV1):
    routes: list[SavedRoute]


class ArchiveDataV3(ArchiveDataV2):
    collections: list[library.PlaceCollection]
    departure_points: list[library.DeparturePoint]


class ArchiveData(ArchiveDataV3):
    """Format v4 adds two ordered place-ID lists to the v3 data.json schema."""

    pinned_ids: list[UUID]
    saved_order_ids: list[UUID]


@dataclass(frozen=True)
class CheckedBackup:
    data: ArchiveData
    blobs: dict[str, ArchivedImage]
    summary: BackupSummary


def snapshot(connection: sqlite3.Connection) -> ArchiveData:
    tags: dict[str, list[str]] = {}
    links: dict[str, list[Link]] = {}
    for row in connection.execute("SELECT * FROM place_tags ORDER BY place_id, position"):
        tags.setdefault(row["place_id"], []).append(row["tag"])
    for row in connection.execute("SELECT * FROM place_links ORDER BY place_id, position"):
        links.setdefault(row["place_id"], []).append(Link(url=row["url"], title=row["title"]))
    places = [
        ArchivedPlace(
            id=row["id"],
            name=row["name"],
            coordinate=row_coordinate(row),
            created_at=row["created_at"],
            updated_at=row["updated_at"],
            deleted_at=row["deleted_at"],
            tags=tags.get(row["id"], []),
            additional_categories=json.loads(row["additional_categories"]),
            links=links.get(row["id"], []),
            **{field: row[field] for field in SCALARS},
        )
        for row in connection.execute("SELECT * FROM places ORDER BY id")
    ]
    images = [
        ArchivedImage(**row)
        for row in connection.execute("SELECT * FROM images ORDER BY place_id, position")
    ]
    basket = [
        row[0] for row in connection.execute("SELECT place_id FROM basket_items ORDER BY position")
    ]
    ordering: dict[str, list[str]] = {"pinned": [], "saved": []}
    for row in connection.execute(
        "SELECT list_name, place_id FROM place_order ORDER BY list_name, position"
    ):
        ordering[row["list_name"]].append(row["place_id"])
    return ArchiveData(
        places=places,
        images=images,
        basket=basket,
        routes=list_routes(connection),
        collections=library.collections(connection),
        departure_points=library.departure_points(connection),
        pinned_ids=ordering["pinned"],
        saved_order_ids=ordering["saved"],
    )


def invalid_backup(
    message: str = "The backup is not a complete, readable Urbex ZIP archive",
) -> ApiError:
    return ApiError(422, ErrorCode.INVALID_BACKUP, message)


def archive_too_large() -> ApiError:
    return ApiError(
        413, ErrorCode.PAYLOAD_TOO_LARGE, "The backup exceeds the configured size limit"
    )


def export(store: Store, max_bytes: int) -> BinaryIO:
    file = SpooledTemporaryFile(max_size=2 * MIB, mode="w+b")
    try:
        with store.connect() as connection, ZipFile(file, "w", compression=ZIP_DEFLATED) as archive:
            data = snapshot(connection)
            blobs = {image.blob_key: image for image in data.images}
            manifest = (
                Manifest(format_version=BACKUP_VERSION, created_at=now())
                .model_dump_json(by_alias=True)
                .encode()
            )
            body = data.model_dump_json(by_alias=True).encode()
            if (
                len(manifest) + len(body) + sum(image.byte_size for image in blobs.values())
                > max_bytes
            ):
                raise archive_too_large()
            archive.writestr("manifest.json", manifest)
            archive.writestr("data.json", body)
            archive.writestr("images/", b"")
            for key, image in blobs.items():
                payload = store.blob_path(key).read_bytes()
                if len(payload) != image.byte_size or hashlib.sha256(payload).hexdigest() != key:
                    raise ApiError(500, ErrorCode.INTERNAL_ERROR, "A stored image is damaged")
                archive.writestr(f"images/{key}.webp", payload, compress_type=ZIP_STORED)
        if file.tell() > max_bytes:
            raise archive_too_large()
        file.seek(0)
    except BaseException:
        file.close()
        raise
    return file


def stream_file(file: BinaryIO) -> Iterator[bytes]:
    with file:
        while chunk := file.read(MIB):
            yield chunk


def checked_blobs(data: ArchiveData) -> dict[str, ArchivedImage]:
    place_ids = {place.id for place in data.places}
    if len(place_ids) != len(data.places):
        raise invalid_backup("The backup has duplicate place IDs")
    if len(set(data.basket)) != len(data.basket) or not set(data.basket).issubset(place_ids):
        raise invalid_backup("The backup has invalid basket references")
    for field, ids in (("pinnedIds", data.pinned_ids), ("savedOrderIds", data.saved_order_ids)):
        if len(set(ids)) != len(ids) or not place_ids.issuperset(ids):
            raise invalid_backup(f"The backup has invalid {field} references")
    if len({route.id for route in data.routes}) != len(data.routes) or any(
        not route.draft.place_ids().issubset(place_ids) for route in data.routes
    ):
        raise invalid_backup("The backup has invalid saved route references")
    if len({collection.id for collection in data.collections}) != len(data.collections) or any(
        not set(collection.place_ids).issubset(place_ids) for collection in data.collections
    ):
        raise invalid_backup("The backup has invalid saved collection references")
    if len({point.id for point in data.departure_points}) != len(data.departure_points):
        raise invalid_backup("The backup has duplicate departure point IDs")
    if any(place.access_status == "unknown" and place.access_info_date for place in data.places):
        raise invalid_backup("The backup has access dates without an access status")
    image_ids: set[UUID] = set()
    positions: set[tuple[UUID, int]] = set()
    per_place: Counter[UUID] = Counter()
    blobs: dict[str, ArchivedImage] = {}
    for image in data.images:
        position = (image.place_id, image.position)
        per_place[image.place_id] += 1
        if (
            image.place_id not in place_ids
            or image.id in image_ids
            or position in positions
            or per_place[image.place_id] > MAX_IMAGES
        ):
            raise invalid_backup("The backup has invalid place image references")
        image_ids.add(image.id)
        positions.add(position)
        earlier = blobs.setdefault(image.blob_key, image)
        if (image.width, image.height, image.byte_size) != (
            earlier.width,
            earlier.height,
            earlier.byte_size,
        ):
            raise invalid_backup("The backup has inconsistent image metadata")
    return blobs


def validate_archive(archive: ZipFile, digest: str, max_bytes: int) -> CheckedBackup:
    members = archive.infolist()
    paths = {member.filename: member for member in members}
    if len(paths) != len(members) or {"manifest.json", "data.json"}.difference(paths):
        raise invalid_backup()
    if sum(member.file_size for member in members) > max_bytes:
        raise archive_too_large()
    if any(
        member.filename != member.orig_filename
        or member.compress_type not in {ZIP_DEFLATED, ZIP_STORED}
        for member in members
    ):
        raise invalid_backup()
    manifest = Manifest.model_validate_json(archive.read("manifest.json"))
    if manifest.format_version not in {1, 2, 3, BACKUP_VERSION}:
        raise ApiError(
            422, ErrorCode.BACKUP_VERSION_UNSUPPORTED, "This backup format version is not supported"
        )
    contents = archive.read("data.json")
    if manifest.format_version == 1:
        original = ArchiveDataV1.model_validate_json(contents)
        data = ArchiveData(
            **original.model_dump(),
            routes=[],
            collections=[],
            departure_points=[],
            pinned_ids=[],
            saved_order_ids=[],
        )
    elif manifest.format_version == 2:
        previous = ArchiveDataV2.model_validate_json(contents)
        data = ArchiveData(
            **previous.model_dump(),
            collections=[],
            departure_points=[],
            pinned_ids=[],
            saved_order_ids=[],
        )
    elif manifest.format_version == 3:
        previous = ArchiveDataV3.model_validate_json(contents)
        data = ArchiveData(**previous.model_dump(), pinned_ids=[], saved_order_ids=[])
    else:
        data = ArchiveData.model_validate_json(contents)
    blobs = checked_blobs(data)
    expected = {"manifest.json", "data.json", *(f"images/{key}.webp" for key in blobs)}
    if "images/" in paths and paths["images/"].file_size == 0:
        expected.add("images/")
    if expected != set(paths):
        raise invalid_backup("The backup image inventory does not match the files in the archive")
    for key, metadata in blobs.items():
        name = f"images/{key}.webp"
        if paths[name].file_size != metadata.byte_size:
            raise invalid_backup("A backup image has an unexpected size")
        with archive.open(name) as member:
            if hashlib.file_digest(member, "sha256").hexdigest() != key:
                raise invalid_backup("A backup image checksum does not match")
        with archive.open(name) as member, Image.open(member, formats=["WEBP"]) as image:
            if image.size != (metadata.width, metadata.height) or getattr(
                image, "is_animated", False
            ):
                raise invalid_backup("A backup image does not match its metadata")
            image.load()
    return CheckedBackup(
        data=data,
        blobs=blobs,
        summary=BackupSummary(
            format_version=manifest.format_version,
            created_at=manifest.created_at,
            sha256=digest,
            places=len(data.places),
            images=len(data.images),
            basket_items=len(data.basket),
            saved_routes=len(data.routes),
            collections=len(data.collections),
            departure_points=len(data.departure_points),
        ),
    )


@contextmanager
def validated(file: BinaryIO, max_bytes: int, checksum: str | None = None):
    if file.seek(0, 2) > max_bytes:
        raise archive_too_large()
    file.seek(0)
    digest = hashlib.file_digest(file, "sha256").hexdigest()
    if checksum is not None and checksum != digest:
        raise ApiError(
            409, ErrorCode.BACKUP_MISMATCH, "The uploaded file differs from the validated backup"
        )
    file.seek(0)
    try:
        archive = ZipFile(file)
    except BadZipFile:
        raise invalid_backup() from None
    with archive:
        try:
            result = validate_archive(archive, digest, max_bytes)
        except (
            BadZipFile,
            OSError,
            ValidationError,
            RuntimeError,
            ValueError,
            SyntaxError,
            EOFError,
            zlib.error,
            Image.DecompressionBombError,
        ):
            raise invalid_backup() from None
        yield archive, result


def utc_timestamp(value: datetime) -> str:
    return value.astimezone(UTC).isoformat(timespec="microseconds")


def restore(store: Store, archive: ZipFile, backup: CheckedBackup) -> None:
    data = backup.data
    touched: set[str] = set()
    with store.lock:
        try:
            with store.connect(write=True) as connection:
                old_keys = {
                    row[0] for row in connection.execute("SELECT DISTINCT blob_key FROM images")
                }
                for key in backup.blobs:
                    touched.add(key)
                    store.put_blob(key, archive.read(f"images/{key}.webp"))
                connection.execute("DELETE FROM saved_routes")
                connection.execute("DELETE FROM place_collections")
                connection.execute("DELETE FROM departure_points")
                connection.execute("DELETE FROM places")
                for place in data.places:
                    insert_place(
                        connection,
                        place,
                        place.id,
                        utc_timestamp(place.created_at),
                        utc_timestamp(place.updated_at),
                        utc_timestamp(place.deleted_at) if place.deleted_at else None,
                    )
                connection.executemany(
                    """
                    INSERT INTO images (id, place_id, blob_key, position, width, height, byte_size, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                    [
                        (
                            str(image.id),
                            str(image.place_id),
                            image.blob_key,
                            image.position,
                            image.width,
                            image.height,
                            image.byte_size,
                            utc_timestamp(image.created_at),
                        )
                        for image in data.images
                    ],
                )
                connection.executemany(
                    "INSERT INTO basket_items (position, place_id) VALUES (?, ?)",
                    [
                        (position, str(place_id))
                        for position, place_id in enumerate(data.basket, start=1)
                    ],
                )
                for route in data.routes:
                    put_route(connection, route)
                for collection in data.collections:
                    library.store_collection(connection, collection)
                for point in data.departure_points:
                    library.store_departure(connection, point)
                for list_name, ids in (
                    ("pinned", data.pinned_ids),
                    ("saved", data.saved_order_ids),
                ):
                    connection.executemany(
                        "INSERT INTO place_order (list_name, position, place_id) VALUES (?, ?, ?)",
                        (
                            (list_name, position, str(place_id))
                            for position, place_id in enumerate(ids)
                        ),
                    )
        except Exception:
            store.discard_unreferenced(touched)
            raise
        store.discard_unreferenced(old_keys - touched)
