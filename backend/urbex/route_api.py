# SPDX-License-Identifier: AGPL-3.0-only
from uuid import UUID

from fastapi import APIRouter, Request, Response

from . import routes
from .errors import ORIGIN, VALIDATION, responses
from .route_models import (
    RouteDetail,
    RouteDraft,
    RouteLeg,
    RouteLegRequest,
    RoutePlan,
    RouteProgress,
    RouteWrite,
    SavedRoute,
)
from .storage import Store

MISSING = (404, "The route or a referenced place does not exist")


def routes_router(store: Store) -> APIRouter:
    router = APIRouter(prefix="/routes", tags=["Routes"])

    @router.get("", operation_id="listSavedRoutes")
    def list_saved_routes() -> list[SavedRoute]:
        with store.connect() as connection:
            return routes.list_routes(connection)

    @router.post(
        "",
        operation_id="createSavedRoute",
        status_code=201,
        responses=responses(ORIGIN, VALIDATION, MISSING),
    )
    def create_saved_route(body: RouteWrite) -> RouteDetail:
        with store.connect(write=True) as connection:
            return routes.save_route(connection, body)

    @router.post(
        "/plan", operation_id="planRoute", responses=responses(ORIGIN, VALIDATION, MISSING)
    )
    def plan_route(request: Request, draft: RouteDraft) -> RoutePlan:
        with store.connect() as connection:
            locations = routes.resolve_draft(connection, draft)
        return routes.plan(request.app.state.map_provider, draft, *locations)

    @router.post(
        "/plan/leg", operation_id="planRouteLeg", responses=responses(ORIGIN, VALIDATION, MISSING)
    )
    def plan_route_leg(request: Request, body: RouteLegRequest) -> RouteLeg:
        with store.connect() as connection:
            origin, destination, waypoints = routes.resolve_leg(connection, body)
        return routes.estimate_leg(
            request.app.state.map_provider, body.mode, origin, destination, waypoints, {}
        )

    @router.get(
        "/{route_id}", operation_id="getSavedRoute", responses=responses(VALIDATION, MISSING)
    )
    def get_saved_route(route_id: UUID) -> RouteDetail:
        with store.connect() as connection:
            return routes.route_detail(connection, routes.get_route(connection, route_id))

    @router.put(
        "/{route_id}",
        operation_id="updateSavedRoute",
        responses=responses(ORIGIN, VALIDATION, MISSING),
    )
    def update_saved_route(route_id: UUID, body: RouteWrite) -> RouteDetail:
        with store.connect(write=True) as connection:
            return routes.save_route(connection, body, route_id)

    @router.patch(
        "/{route_id}/stops/{place_id}",
        operation_id="setRouteStopProgress",
        responses=responses(ORIGIN, VALIDATION, MISSING, (409, "The stop was deleted")),
    )
    def set_route_stop_progress(route_id: UUID, place_id: UUID, body: RouteProgress) -> RouteDetail:
        with store.connect(write=True) as connection:
            return routes.update_progress(connection, route_id, place_id, body.completed)

    @router.delete(
        "/{route_id}",
        operation_id="deleteSavedRoute",
        status_code=204,
        responses=responses(ORIGIN, VALIDATION, MISSING),
    )
    def delete_saved_route(route_id: UUID) -> Response:
        with store.connect(write=True) as connection:
            routes.delete_route(connection, route_id)
        return Response(status_code=204)

    return router
