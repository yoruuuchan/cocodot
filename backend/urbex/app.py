# SPDX-License-Identifier: AGPL-3.0-only
from contextlib import asynccontextmanager
from typing import Annotated, Any, Literal
from uuid import UUID

import httpx
from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    FastAPI,
    File,
    Query,
    Request,
    Response,
    Security,
    UploadFile,
)
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, StreamingResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import backups, feedback, images, links, places
from .auth import COOKIE_NAME, Auth, cookie_scheme, require_session
from .config import IMAGE_UPLOAD_BYTES, Settings
from .coordinates import to_amap, to_wgs84
from .errors import (
    MISSING_PLACE,
    ORIGIN,
    TOO_LARGE,
    VALIDATION,
    ApiError,
    ErrorCode,
    handle_http_error,
    handle_validation_error,
    responses,
)
from .frontend import FrontendFiles
from .http_boundary import API_PREFIX, HttpBoundary, handle_server_error
from .library_api import library_router
from .link_metadata import fetch_metadata
from .maps import (
    AMAP_MCP_LIMIT,
    AMAP_MCP_WINDOW,
    AMAP_PROXY_LIMIT,
    AMAP_PROXY_PATH,
    AMAP_PROXY_WINDOW,
    AmapProvider,
    MapProvider,
)
from .models import (
    AccessStatus,
    AreaText,
    BackupSummary,
    Basket,
    CoordinateInput,
    FeedbackRequest,
    FeedbackResult,
    Health,
    Label,
    LinkExtractRequest,
    LinkExtractResult,
    LinkParseResult,
    Login,
    MapConfig,
    NearbyPlaces,
    PlaceCreate,
    PlaceDetail,
    PlaceFilters,
    PlaceImage,
    PlaceList,
    PlacePatch,
    PlaceStatus,
    PoiPage,
    ReverseGeocode,
    Session,
    Sha256,
)
from .rate_limit import IpRateLimit
from .route_api import routes_router
from .storage import Store

Radius = Annotated[int, Query(alias="radiusMeters", ge=1, le=50_000)]
NearbyLimit = Annotated[int, Query(ge=1, le=50)]
Upload = Annotated[UploadFile, File(description="One file in the multipart form field 'file'")]
MAP_ERRORS = (
    (429, "Amap quota or frequency limit reached"),
    (502, "The map provider returned an error"),
    (503, "This map provider feature has no credentials configured"),
    (504, "The map provider timed out"),
)
MAP_SESSION_REQUIRED = (401, "A site session is required unless public demo mode is enabled")
MAP_SESSION_SECURITY = {"security": [{"SiteSession": []}, {}]}


def query_coordinate(
    lng: Annotated[float, Query(ge=-180, le=180)],
    lat: Annotated[float, Query(ge=-90, le=90)],
    coordinate_system: Annotated[Literal["WGS84", "GCJ02"], Query(alias="coordinateSystem")],
) -> CoordinateInput:
    return CoordinateInput(lng=lng, lat=lat, coordinate_system=coordinate_system)


QueryCoordinate = Annotated[CoordinateInput, Depends(query_coordinate)]


def create_app(
    settings: Settings | None = None,
    *,
    provider: MapProvider | None = None,
    map_transport: httpx.BaseTransport | None = None,
    page_lookup: links.PageLookup = fetch_metadata,
    integration_transport: httpx.AsyncBaseTransport | None = None,
) -> FastAPI:
    settings = settings if settings is not None else Settings()
    store = Store(settings.data_dir)
    auth = Auth(settings)
    link_parse_limit = IpRateLimit(
        links.LINK_PARSE_LIMIT,
        links.LINK_PARSE_WINDOW,
        ErrorCode.LINK_PARSE_RATE_LIMITED,
        "Too many link parsing requests from this IP address",
    )
    amap_proxy_limit = IpRateLimit(
        AMAP_PROXY_LIMIT,
        AMAP_PROXY_WINDOW,
        ErrorCode.MAP_QUOTA_EXCEEDED,
        "Too many Amap SDK proxy requests from this IP address",
    )
    amap_mcp_limit = IpRateLimit(
        AMAP_MCP_LIMIT,
        AMAP_MCP_WINDOW,
        ErrorCode.MAP_QUOTA_EXCEEDED,
        "Too many Amap MCP requests from this IP address",
    )

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        store.initialize()
        with httpx.Client(
            timeout=httpx.Timeout(5.0, connect=3.0), transport=map_transport
        ) as client:
            app.state.amap = AmapProvider(settings, client)
            app.state.map_provider = provider if provider is not None else app.state.amap
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(5.0, connect=2.0), transport=integration_transport
            ) as integration_client:
                app.state.integration_client = integration_client
                yield

    app = FastAPI(
        title="Urbex Route API",
        version="0.3.0",
        lifespan=lifespan,
        servers=[{"url": "/"}],
        description="Place map and route planner with optional public demo access. "
        "Password login sets a same-origin HTTP-only cookie. "
        "Place coordinates are persisted in WGS84. Use amapCoordinate for rendering on Amap.",
    )
    app.state.store = store
    app.state.auth = auth
    app.add_exception_handler(StarletteHTTPException, handle_http_error)
    app.add_exception_handler(RequestValidationError, handle_validation_error)
    app.add_exception_handler(Exception, handle_server_error)
    app.add_middleware(HttpBoundary, settings=settings, auth=auth)

    public = APIRouter(prefix=API_PREFIX, responses=responses((500, "Unexpected server error")))
    private = APIRouter(
        prefix=API_PREFIX,
        dependencies=[Depends(require_session)],
        responses=responses((401, "A site session is required"), (500, "Unexpected server error")),
    )

    def require_map_access(request: Request) -> None:
        if not settings.public_demo:
            require_session(request, request.cookies.get(COOKIE_NAME))

    def require_mcp_access(
        request: Request, token: Annotated[str | None, Security(cookie_scheme)]
    ) -> None:
        if settings.public_demo:
            raise ApiError(
                404, ErrorCode.NOT_FOUND, "Amap MCP proxy is disabled in public demo mode"
            )
        require_session(request, token)

    @public.get("/health", tags=["System"], operation_id="health")
    def health() -> Health:
        return Health(status="ok")

    @public.get("/auth/session", tags=["Session"], operation_id="getSession")
    def session(request: Request) -> Session:
        """Report password session or public demo access."""
        return Session(
            authenticated=settings.public_demo or auth.valid(request.cookies.get(COOKIE_NAME)),
            demo_mode=settings.public_demo,
        )

    @public.post(
        "/auth/login",
        tags=["Session"],
        operation_id="login",
        response_model_exclude={"demo_mode"},
        responses=responses(
            ORIGIN,
            (401, "The site password is incorrect"),
            TOO_LARGE,
            VALIDATION,
            (429, "Too many attempts. Retry-After is in seconds"),
        ),
    )
    def login(request: Request, response: Response, credentials: Login) -> Session:
        auth.login(
            credentials.password, request.client.host if request.client else "local", response
        )
        return Session(authenticated=True)

    @public.post(
        "/auth/logout",
        tags=["Session"],
        operation_id="logout",
        status_code=204,
        responses=responses(ORIGIN, TOO_LARGE),
    )
    def logout() -> Response:
        response = Response(status_code=204)
        auth.logout(response)
        return response

    @public.post(
        "/feedback",
        tags=["Feedback"],
        operation_id="submitFeedback",
        responses=responses(
            ORIGIN, TOO_LARGE, VALIDATION, (429, "Too many submissions. Retry-After is in seconds")
        ),
    )
    def submit_feedback(
        body: FeedbackRequest, request: Request, background_tasks: BackgroundTasks
    ) -> FeedbackResult:
        """Accept feedback from the site or an allowed app origin and optionally notify the owner."""
        if body.trap:
            return FeedbackResult(ok=True)
        ip = request.client.host if request.client else "local"
        email, message = feedback.save_feedback(store, body, ip)
        background_tasks.add_task(
            feedback.send_notification,
            request.app.state.integration_client,
            settings,
            email,
            message,
        )
        return FeedbackResult(ok=True)

    @private.get(
        "/places", tags=["Places"], operation_id="listPlaces", responses=responses(VALIDATION)
    )
    def list_places(
        q: Annotated[str | None, Query(max_length=160)] = None,
        status: Annotated[list[PlaceStatus] | None, Query(max_length=3)] = None,
        category: Annotated[list[Label] | None, Query(max_length=50)] = None,
        tag: Annotated[list[Label] | None, Query(max_length=50)] = None,
        access_status: Annotated[
            list[AccessStatus] | None, Query(alias="accessStatus", max_length=3)
        ] = None,
        city: Annotated[list[AreaText] | None, Query(max_length=50)] = None,
        district: Annotated[list[AreaText] | None, Query(max_length=50)] = None,
        collection_id: Annotated[UUID | None, Query(alias="collectionId")] = None,
        updated_within_days: Annotated[
            int | None, Query(alias="updatedWithinDays", ge=1, le=3650)
        ] = None,
        center_lng: Annotated[float | None, Query(alias="centerLng", ge=-180, le=180)] = None,
        center_lat: Annotated[float | None, Query(alias="centerLat", ge=-90, le=90)] = None,
        center_system: Annotated[
            Literal["WGS84", "GCJ02"] | None, Query(alias="centerCoordinateSystem")
        ] = None,
        radius_meters: Annotated[int | None, Query(alias="radiusMeters", ge=1, le=200_000)] = None,
    ) -> PlaceList:
        """Search private places. Values within each filter use OR. Different filters use AND."""
        center = None
        if any(
            value is not None for value in (center_lng, center_lat, center_system, radius_meters)
        ):
            if (
                center_lng is None
                or center_lat is None
                or center_system is None
                or radius_meters is None
            ):
                raise ApiError(
                    422, ErrorCode.VALIDATION_ERROR, "A radius needs a complete center coordinate"
                )
            center = to_wgs84(
                CoordinateInput(lng=center_lng, lat=center_lat, coordinate_system=center_system)
            )
        with store.connect() as connection:
            return PlaceList(
                items=places.list_places(
                    connection,
                    q.strip() if q else None,
                    status,
                    category,
                    tag,
                    access_status,
                    cities=city,
                    districts=district,
                    collection_id=collection_id,
                    updated_within_days=updated_within_days,
                    center=center,
                    radius_meters=radius_meters,
                )
            )

    @private.get("/places/filters", tags=["Places"], operation_id="getPlaceFilters")
    def get_filters() -> PlaceFilters:
        with store.connect() as connection:
            return places.filters(connection)

    @private.get(
        "/places/duplicates",
        tags=["Places"],
        operation_id="findDuplicates",
        responses=responses(VALIDATION),
    )
    def find_duplicates(
        coordinate: QueryCoordinate,
        radius_meters: Annotated[int | None, Query(alias="radiusMeters", ge=1, le=50_000)] = None,
        limit: NearbyLimit = 5,
    ) -> NearbyPlaces:
        """Preview nearby saved places before creating a new one. Creation remains independent."""
        with store.connect() as connection:
            return places.nearby(
                connection,
                to_wgs84(coordinate),
                radius_meters or settings.duplicate_radius_meters,
                limit,
            )

    @private.post(
        "/places",
        tags=["Places"],
        operation_id="createPlace",
        status_code=201,
        responses=responses(ORIGIN, TOO_LARGE, VALIDATION),
    )
    def create_place(body: PlaceCreate) -> PlaceDetail:
        """Save a name and coordinate immediately. Upload images and resolve optional details separately."""
        with store.connect(write=True) as connection:
            return places.create(connection, body)

    @private.get(
        "/places/{place_id}",
        tags=["Places"],
        operation_id="getPlace",
        responses=responses(MISSING_PLACE, VALIDATION),
    )
    def get_place(place_id: UUID) -> PlaceDetail:
        with store.connect() as connection:
            return places.detail(connection, place_id)

    @private.patch(
        "/places/{place_id}",
        tags=["Places"],
        operation_id="updatePlace",
        responses=responses(ORIGIN, MISSING_PLACE, TOO_LARGE, VALIDATION),
    )
    def update_place(place_id: UUID, body: PlacePatch) -> PlaceDetail:
        with store.connect(write=True) as connection:
            return places.update(connection, place_id, body)

    @private.delete(
        "/places/{place_id}",
        tags=["Places"],
        operation_id="deletePlace",
        status_code=204,
        responses=responses(ORIGIN, MISSING_PLACE, TOO_LARGE, VALIDATION),
    )
    def delete_place(place_id: UUID) -> Response:
        """Soft-delete a place. Its associated records remain available for undo."""
        with store.connect(write=True) as connection:
            places.set_deleted(connection, place_id, True)
        return Response(status_code=204)

    @private.post(
        "/places/{place_id}/restore",
        tags=["Places"],
        operation_id="restorePlace",
        responses=responses(ORIGIN, MISSING_PLACE, TOO_LARGE, VALIDATION),
    )
    def restore_place(place_id: UUID) -> PlaceDetail:
        with store.connect(write=True) as connection:
            places.set_deleted(connection, place_id, False)
            return places.detail(connection, place_id)

    @private.get(
        "/places/{place_id}/nearby",
        tags=["Places"],
        operation_id="getNearbyPlaces",
        responses=responses(MISSING_PLACE, VALIDATION),
    )
    def get_nearby(
        place_id: UUID, radius_meters: Radius = 5000, limit: NearbyLimit = 10
    ) -> NearbyPlaces:
        """Find other saved places within a straight-line distance, nearest first."""
        with store.connect() as connection:
            coordinate = places.row_coordinate(places.get_place_row(connection, place_id))
            return places.nearby(connection, coordinate, radius_meters, limit, exclude=place_id)

    @private.post(
        "/places/{place_id}/images",
        tags=["Images"],
        operation_id="uploadPlaceImage",
        status_code=201,
        responses=responses(
            ORIGIN,
            MISSING_PLACE,
            (409, "The place has five images"),
            TOO_LARGE,
            (422, "The request or image is invalid"),
            (400, "Malformed multipart body"),
        ),
    )
    def upload_image(place_id: UUID, file: Upload) -> PlaceImage:
        """Add one reference image in insertion order. The first remaining image is the cover."""
        payload = file.file.read(IMAGE_UPLOAD_BYTES + 1)
        if len(payload) > IMAGE_UPLOAD_BYTES:
            raise ApiError(413, ErrorCode.PAYLOAD_TOO_LARGE, "An image can be at most 20 MiB")
        return images.attach(store, place_id, payload)

    @private.delete(
        "/places/{place_id}/images/{image_id}",
        tags=["Images"],
        operation_id="deletePlaceImage",
        status_code=204,
        responses=responses(ORIGIN, MISSING_PLACE, TOO_LARGE, VALIDATION),
    )
    def delete_image(place_id: UUID, image_id: UUID) -> Response:
        images.remove(store, place_id, image_id)
        return Response(status_code=204)

    @private.get(
        "/images/{image_id}",
        tags=["Images"],
        operation_id="getPlaceImage",
        response_class=Response,
        responses={
            200: {
                "description": "Compressed WebP image",
                "content": {"image/webp": {"schema": {"type": "string", "format": "binary"}}},
            },
            **responses((404, "The image is missing or hidden"), VALIDATION),
        },
    )
    def get_image(image_id: UUID) -> Response:
        return Response(images.read(store, image_id), media_type="image/webp")

    @private.post(
        "/links/extract",
        tags=["Links"],
        operation_id="extractLink",
        responses=responses(ORIGIN, TOO_LARGE, VALIDATION),
    )
    def extract_link(body: LinkExtractRequest) -> LinkExtractResult:
        """Extract the first valid HTTP(S) URL and an optional bracketed title from pasted text."""
        return places.extract_link(body.text)

    @public.post(
        "/links/parse",
        tags=["Links"],
        operation_id="parseLink",
        responses=responses(
            ORIGIN, TOO_LARGE, VALIDATION, (429, "Too many requests. Retry-After is in seconds")
        ),
    )
    async def parse_link(body: LinkExtractRequest, request: Request) -> LinkParseResult:
        """Suggest fields from share text and public pages. An allowed Origin is required."""
        link_parse_limit.check(request.client.host if request.client else "local")
        return await links.parse_link(
            body.text, page_lookup, request.app.state.integration_client, settings
        )

    @private.get("/basket", tags=["Basket"], operation_id="getBasket")
    def get_basket() -> Basket:
        with store.connect() as connection:
            return places.basket(connection)

    @private.put(
        "/basket/{place_id}",
        tags=["Basket"],
        operation_id="addToBasket",
        responses=responses(ORIGIN, MISSING_PLACE, TOO_LARGE, VALIDATION),
    )
    def add_to_basket(place_id: UUID) -> Basket:
        """Add a place once without changing its position on repeated requests."""
        with store.connect(write=True) as connection:
            places.get_place_row(connection, place_id)
            connection.execute(
                "INSERT OR IGNORE INTO basket_items (place_id) VALUES (?)", (str(place_id),)
            )
            return places.basket(connection)

    @private.delete(
        "/basket/{place_id}",
        tags=["Basket"],
        operation_id="removeFromBasket",
        responses=responses(ORIGIN, TOO_LARGE, VALIDATION),
    )
    def remove_from_basket(place_id: UUID) -> Basket:
        with store.connect(write=True) as connection:
            connection.execute("DELETE FROM basket_items WHERE place_id = ?", (str(place_id),))
            return places.basket(connection)

    @public.get(
        "/map-config",
        tags=["Map"],
        operation_id="getSiteMapConfig",
        dependencies=[Depends(require_map_access)],
        responses=responses(MAP_SESSION_REQUIRED),
        openapi_extra=MAP_SESSION_SECURITY,
    )
    @public.get(
        "/map/config",
        tags=["Map"],
        operation_id="getMapConfig",
        dependencies=[Depends(require_map_access)],
        responses=responses(MAP_SESSION_REQUIRED),
        openapi_extra=MAP_SESSION_SECURITY,
    )
    def get_map_config(request: Request) -> MapConfig:
        """Load the site's map configuration. Public demo mode omits server Amap credentials."""
        return request.app.state.map_provider.configuration(settings.duplicate_radius_meters)

    @private.get(
        "/map/poi",
        tags=["Map"],
        operation_id="searchAmapPoi",
        responses=responses(VALIDATION, *MAP_ERRORS),
    )
    def search_poi(
        request: Request,
        q: Annotated[str, Query(min_length=1, max_length=80, pattern=r"\S")],
        region: Annotated[str | None, Query(max_length=64)] = None,
        page: Annotated[int, Query(ge=1, le=100)] = 1,
        page_size: Annotated[int, Query(alias="pageSize", ge=1, le=25)] = 10,
    ) -> PoiPage:
        """Search public Amap POIs when adding a place."""
        return request.app.state.map_provider.search(q.strip(), region, page, page_size)

    @private.get(
        "/map/reverse-geocode",
        tags=["Map"],
        operation_id="reverseGeocode",
        responses=responses(VALIDATION, *MAP_ERRORS),
    )
    def reverse_geocode(request: Request, coordinate: QueryCoordinate) -> ReverseGeocode:
        """Look up an optional address. Absent address components are null."""
        return request.app.state.map_provider.reverse(to_amap(coordinate))

    @public.post(
        "/maps/mcp",
        tags=["Map"],
        operation_id="proxyAmapMcp",
        dependencies=[Depends(require_mcp_access)],
        responses=responses(
            ORIGIN,
            TOO_LARGE,
            (400, "Disallowed MCP method, tool, or payload"),
            (401, "A site session is required"),
            (404, "Amap MCP proxy is disabled in public demo mode"),
            *MAP_ERRORS,
        ),
    )
    def proxy_amap_mcp(body: dict[str, Any], request: Request) -> JSONResponse:
        """Stateless, allowlisted Amap Streamable HTTP MCP passthrough for authenticated sessions."""
        amap_mcp_limit.check(request.client.host if request.client else "local")
        result = request.app.state.amap.mcp_call(body)
        return JSONResponse(result, headers={"Cache-Control": "private, no-store"})

    @private.get(
        "/backups/export",
        tags=["Backups"],
        operation_id="exportBackup",
        response_class=StreamingResponse,
        responses={
            200: {
                "description": "Downloadable ZIP snapshot",
                "content": {"application/zip": {"schema": {"type": "string", "format": "binary"}}},
            },
            **responses(TOO_LARGE),
        },
    )
    def export_backup() -> StreamingResponse:
        file = backups.export(store, settings.backup_max_bytes)
        return StreamingResponse(
            backups.stream_file(file),
            media_type="application/zip",
            headers={"Content-Disposition": 'attachment; filename="urbex-backup.zip"'},
        )

    @private.post(
        "/backups/validate",
        tags=["Backups"],
        operation_id="validateBackup",
        responses=responses(
            ORIGIN,
            TOO_LARGE,
            (422, "Invalid or unsupported backup"),
            (400, "Malformed multipart body"),
        ),
    )
    def validate_backup(file: Upload) -> BackupSummary:
        """Check the ZIP and return its SHA-256 and counts without changing the library."""
        with backups.validated(file.file, settings.backup_max_bytes) as (_, checked):
            return checked.summary

    @private.post(
        "/backups/restore",
        tags=["Backups"],
        operation_id="restoreBackup",
        responses=responses(
            ORIGIN,
            (409, "The archive differs from the checked file"),
            TOO_LARGE,
            (422, "Invalid or unsupported backup"),
            (400, "Malformed multipart body"),
        ),
    )
    def restore_backup(file: Upload, sha256: Annotated[Sha256, Query()]) -> BackupSummary:
        """Replace the library with the validated ZIP after the user confirms its preview."""
        with backups.validated(file.file, settings.backup_max_bytes, sha256) as (archive, checked):
            backups.restore(store, archive, checked)
            return checked.summary

    @app.get(
        f"{AMAP_PROXY_PATH}/{{service_path:path}}",
        tags=["Map"],
        operation_id="proxyAmapSdkGet",
        response_class=Response,
        dependencies=[Depends(require_session)],
        responses={
            200: {
                "description": "Response from the Amap JS service",
                "content": {
                    "application/javascript": {"schema": {"type": "string"}},
                    "application/json": {"schema": {}},
                    "application/octet-stream": {"schema": {"type": "string", "format": "binary"}},
                },
            },
            **responses(
                (401, "A site session is required"),
                (404, "Unknown SDK endpoint or the proxy is disabled"),
                *MAP_ERRORS,
                (429, "Amap quota or local proxy rate limit reached"),
            ),
        },
    )
    def proxy_amap(service_path: str, request: Request) -> Response:
        """Proxy allowlisted Amap JS SDK endpoints for private sessions."""
        amap_proxy_limit.check(request.client.host if request.client else "local")
        upstream = request.app.state.amap.proxy(
            service_path, request.query_params.multi_items(), request.headers.get("referer")
        )
        media_type = upstream.headers.get("content-type", "").split(";", 1)[0].lower()
        permitted = {
            "application/json",
            "application/javascript",
            "text/javascript",
            "application/x-javascript",
            "application/x-protobuf",
            "image/png",
            "image/jpeg",
            "image/webp",
            "text/plain",
        }
        return Response(
            upstream.content,
            media_type=media_type if media_type in permitted else "application/octet-stream",
        )

    private.include_router(routes_router(store))
    private.include_router(library_router(store))
    app.include_router(public)
    app.include_router(private)
    if (settings.frontend_dist / "index.html").is_file():
        app.mount("/", FrontendFiles(directory=settings.frontend_dist, html=True), name="frontend")
    return app
