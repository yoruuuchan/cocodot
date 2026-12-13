# SPDX-License-Identifier: AGPL-3.0-only
import sqlite3
from typing import Annotated, Any, Literal
from uuid import UUID, uuid4

from pydantic import ConfigDict, Field, ValidationError

from .errors import ApiError, ErrorCode
from .models import CoordinateInput, Model, PlaceCreate
from .places import detail, insert_place
from .storage import now

MAX_GEOJSON_FEATURES = 20_000
EXPORT_LIMIT = "GeoJSON exceeds the import limit. Use a ZIP backup to transfer the whole library"


class GeoJsonObject(Model):
    # GeoJSON permits unrelated foreign members such as bbox and application metadata.
    model_config = ConfigDict(extra="ignore")


class GeoJsonPoint(GeoJsonObject):
    type: Literal["Point"]
    coordinates: list[Annotated[float, Field(strict=True)]] = Field(min_length=2, max_length=3)


class GeoJsonFeature(GeoJsonObject):
    type: Literal["Feature"]
    id: str | int | None = None
    geometry: GeoJsonPoint
    properties: dict[str, Any] | None


class GeoJsonCollection(GeoJsonObject):
    type: Literal["FeatureCollection"]
    features: list[GeoJsonFeature]


class GeoJsonImport(GeoJsonCollection):
    features: list[GeoJsonFeature] = Field(max_length=MAX_GEOJSON_FEATURES)


class GeoJsonImportResult(Model):
    created: int
    skipped: int


PLACE_PROPERTIES = tuple(
    field.alias for name, field in PlaceCreate.model_fields.items() if name != "coordinate"
)


def export_places(connection: sqlite3.Connection) -> GeoJsonCollection:
    features = []
    for row in connection.execute(
        "SELECT id FROM places WHERE deleted_at IS NULL ORDER BY created_at, id"
    ):
        if len(features) == MAX_GEOJSON_FEATURES:
            raise ApiError(413, ErrorCode.PAYLOAD_TOO_LARGE, EXPORT_LIMIT)
        place = detail(connection, UUID(row["id"]))
        record = place.model_dump(mode="json", by_alias=True)
        features.append(
            GeoJsonFeature(
                type="Feature",
                id=row["id"],
                geometry=GeoJsonPoint(
                    type="Point", coordinates=[place.coordinate.lng, place.coordinate.lat]
                ),
                properties={name: record[name] for name in PLACE_PROPERTIES if name in record},
            )
        )
    return GeoJsonCollection(type="FeatureCollection", features=features)


def import_places(
    connection: sqlite3.Connection, body: GeoJsonImport | GeoJsonFeature
) -> GeoJsonImportResult:
    features = body.features if isinstance(body, GeoJsonImport) else [body]
    known_ids = set()
    known_locations = set()
    for row in connection.execute("SELECT id, name, lng, lat, deleted_at FROM places"):
        known_ids.add(row["id"])
        if row["deleted_at"] is None:
            known_locations.add(
                (row["name"].casefold(), round(row["lng"], 7), round(row["lat"], 7))
            )
    created = 0
    stamp = now()
    for index, feature in enumerate(features, start=1):
        properties = feature.properties or {}
        fields = {name: properties[name] for name in PLACE_PROPERTIES if name in properties}
        lng, lat, *_ = feature.geometry.coordinates
        name = properties.get("name") or properties.get("title")
        label = str(feature.id)[:80] if feature.id is not None else f"{lng:.7f}, {lat:.7f}"
        fields["name"] = (
            name.strip() if isinstance(name, str) and name.strip() else f"导入地点 {label}"
        )
        try:
            point = CoordinateInput(lng=lng, lat=lat, coordinate_system="WGS84")
            place = PlaceCreate.model_validate({**fields, "coordinate": point})
        except ValidationError:
            raise ApiError(
                422, ErrorCode.VALIDATION_ERROR, f"GeoJSON feature {index} has invalid place data"
            ) from None
        key = (place.name.casefold(), round(point.lng, 7), round(point.lat, 7))
        place_id = None
        if isinstance(feature.id, str):
            try:
                place_id = UUID(feature.id)
            except ValueError:
                pass
        if place_id is None:
            if key in known_locations:
                continue
            place_id = uuid4()
        elif str(place_id) in known_ids:
            continue
        insert_place(connection, place, place_id, stamp, stamp)
        known_ids.add(str(place_id))
        known_locations.add(key)
        created += 1
    return GeoJsonImportResult(created=created, skipped=len(features) - created)
