# SPDX-License-Identifier: AGPL-3.0-only
from uuid import UUID

from fastapi import APIRouter, Response
from fastapi.responses import JSONResponse

from . import geojson, library
from .config import GEOJSON_UPLOAD_BYTES
from .errors import ORIGIN, TOO_LARGE, VALIDATION, ApiError, ErrorCode, responses
from .geojson import GeoJsonCollection, GeoJsonFeature, GeoJsonImport, GeoJsonImportResult
from .library import CollectionDraft, DepartureDraft, DeparturePoint, PlaceCollection
from .storage import Store

MISSING = (404, "The saved item does not exist")
WRITE = responses(ORIGIN, VALIDATION, TOO_LARGE)
EDIT = responses(ORIGIN, VALIDATION, MISSING, TOO_LARGE)


class GeoJsonResponse(JSONResponse):
    media_type = "application/geo+json"


def library_router(store: Store) -> APIRouter:
    router = APIRouter(tags=["Place library"])

    @router.get("/collections", operation_id="listPlaceCollections")
    def list_collections() -> list[PlaceCollection]:
        with store.connect() as connection:
            return library.collections(connection)

    @router.post(
        "/collections", operation_id="createPlaceCollection", status_code=201, responses=WRITE
    )
    def create_collection(body: CollectionDraft) -> PlaceCollection:
        with store.connect(write=True) as connection:
            return library.save_collection(connection, body)

    @router.put(
        "/collections/{collection_id}", operation_id="updatePlaceCollection", responses=EDIT
    )
    def update_collection(collection_id: UUID, body: CollectionDraft) -> PlaceCollection:
        with store.connect(write=True) as connection:
            return library.save_collection(connection, body, collection_id)

    @router.delete(
        "/collections/{collection_id}",
        operation_id="deletePlaceCollection",
        status_code=204,
        responses=EDIT,
    )
    def delete_collection(collection_id: UUID) -> Response:
        with store.connect(write=True) as connection:
            library.delete_collection(connection, collection_id)
        return Response(status_code=204)

    @router.get("/departure-points", operation_id="listDeparturePoints")
    def list_departures() -> list[DeparturePoint]:
        with store.connect() as connection:
            return library.departure_points(connection)

    @router.post(
        "/departure-points", operation_id="createDeparturePoint", status_code=201, responses=WRITE
    )
    def create_departure(body: DepartureDraft) -> DeparturePoint:
        with store.connect(write=True) as connection:
            return library.save_departure(connection, body)

    @router.put("/departure-points/{point_id}", operation_id="updateDeparturePoint", responses=EDIT)
    def update_departure(point_id: UUID, body: DepartureDraft) -> DeparturePoint:
        with store.connect(write=True) as connection:
            return library.save_departure(connection, body, point_id)

    @router.delete(
        "/departure-points/{point_id}",
        operation_id="deleteDeparturePoint",
        status_code=204,
        responses=EDIT,
    )
    def delete_departure(point_id: UUID) -> Response:
        with store.connect(write=True) as connection:
            library.delete_departure(connection, point_id)
        return Response(status_code=204)

    @router.get(
        "/geojson",
        operation_id="exportPlacesGeoJson",
        response_class=GeoJsonResponse,
        response_model=GeoJsonCollection,
        responses=responses(TOO_LARGE),
    )
    def export_geojson() -> GeoJsonResponse:
        with store.connect() as connection:
            collection = geojson.export_places(connection)
        response = GeoJsonResponse(
            collection.model_dump(mode="json", by_alias=True),
            headers={"Content-Disposition": 'attachment; filename="urbex-places.geojson"'},
        )
        if len(response.body) > GEOJSON_UPLOAD_BYTES:
            raise ApiError(413, ErrorCode.PAYLOAD_TOO_LARGE, geojson.EXPORT_LIMIT)
        return response

    @router.post("/geojson", operation_id="importPlacesGeoJson", responses=WRITE)
    def import_geojson(body: GeoJsonImport | GeoJsonFeature) -> GeoJsonImportResult:
        with store.connect(write=True) as connection:
            return geojson.import_places(connection, body)

    return router
