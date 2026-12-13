# SPDX-License-Identifier: AGPL-3.0-only
import json
import sqlite3
from uuid import UUID, uuid4

from pydantic import AwareDatetime, Field, field_validator

from .coordinates import to_wgs84
from .errors import ApiError, ErrorCode
from .models import CoordinateInput, Model, Name, Wgs84
from .routes import date_text
from .storage import now


class CollectionDraft(Model):
    name: Name
    place_ids: list[UUID] = Field(max_length=5_000)

    @field_validator("place_ids")
    @classmethod
    def unique_places(cls, place_ids: list[UUID]) -> list[UUID]:
        return list(dict.fromkeys(place_ids))


class PlaceCollection(CollectionDraft):
    id: UUID
    updated_at: AwareDatetime


class DepartureDraft(Model):
    name: Name
    coordinate: CoordinateInput


class DeparturePoint(Model):
    id: UUID
    name: Name
    coordinate: Wgs84
    updated_at: AwareDatetime


def collections(connection: sqlite3.Connection) -> list[PlaceCollection]:
    return [
        PlaceCollection(
            id=row["id"],
            name=row["name"],
            place_ids=json.loads(row["place_ids"]),
            updated_at=row["updated_at"],
        )
        for row in connection.execute(
            "SELECT * FROM place_collections ORDER BY updated_at DESC, id"
        )
    ]


def store_collection(connection: sqlite3.Connection, collection: PlaceCollection) -> None:
    connection.execute(
        """
        INSERT INTO place_collections (id, name, place_ids, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name, place_ids=excluded.place_ids,
          updated_at=excluded.updated_at
        """,
        (
            str(collection.id),
            collection.name,
            json.dumps([str(place_id) for place_id in collection.place_ids]),
            date_text(collection.updated_at),
        ),
    )


def save_collection(
    connection: sqlite3.Connection, draft: CollectionDraft, collection_id: UUID | None = None
) -> PlaceCollection:
    if (
        collection_id
        and not connection.execute(
            "SELECT 1 FROM place_collections WHERE id = ?", (str(collection_id),)
        ).fetchone()
    ):
        raise ApiError(404, ErrorCode.NOT_FOUND, "The collection does not exist")
    if draft.place_ids:
        placeholders = ", ".join("?" for _ in draft.place_ids)
        found = connection.execute(
            f"SELECT COUNT(*) FROM places WHERE id IN ({placeholders})",
            [str(place_id) for place_id in draft.place_ids],
        ).fetchone()[0]
        if found != len(draft.place_ids):
            raise ApiError(
                422, ErrorCode.VALIDATION_ERROR, "The collection contains an unknown place"
            )
    result = PlaceCollection(
        id=collection_id or uuid4(), name=draft.name, place_ids=draft.place_ids, updated_at=now()
    )
    store_collection(connection, result)
    return result


def delete_collection(connection: sqlite3.Connection, collection_id: UUID) -> None:
    removed = connection.execute(
        "DELETE FROM place_collections WHERE id = ?", (str(collection_id),)
    )
    if not removed.rowcount:
        raise ApiError(404, ErrorCode.NOT_FOUND, "The collection does not exist")


def departure_points(connection: sqlite3.Connection) -> list[DeparturePoint]:
    return [
        DeparturePoint(
            id=row["id"],
            name=row["name"],
            updated_at=row["updated_at"],
            coordinate=Wgs84(lng=row["lng"], lat=row["lat"], coordinate_system="WGS84"),
        )
        for row in connection.execute("SELECT * FROM departure_points ORDER BY updated_at DESC, id")
    ]


def store_departure(connection: sqlite3.Connection, point: DeparturePoint) -> None:
    connection.execute(
        """
        INSERT INTO departure_points (id, name, lng, lat, updated_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name, lng=excluded.lng, lat=excluded.lat,
          updated_at=excluded.updated_at
        """,
        (
            str(point.id),
            point.name,
            point.coordinate.lng,
            point.coordinate.lat,
            date_text(point.updated_at),
        ),
    )


def save_departure(
    connection: sqlite3.Connection, draft: DepartureDraft, point_id: UUID | None = None
) -> DeparturePoint:
    if (
        point_id
        and not connection.execute(
            "SELECT 1 FROM departure_points WHERE id = ?", (str(point_id),)
        ).fetchone()
    ):
        raise ApiError(404, ErrorCode.NOT_FOUND, "The departure point does not exist")
    result = DeparturePoint(
        id=point_id or uuid4(),
        name=draft.name,
        coordinate=to_wgs84(draft.coordinate),
        updated_at=now(),
    )
    store_departure(connection, result)
    return result


def delete_departure(connection: sqlite3.Connection, point_id: UUID) -> None:
    removed = connection.execute("DELETE FROM departure_points WHERE id = ?", (str(point_id),))
    if not removed.rowcount:
        raise ApiError(404, ErrorCode.NOT_FOUND, "The departure point does not exist")
