# SPDX-License-Identifier: AGPL-3.0-only
import json
import sqlite3
from datetime import UTC, datetime
from itertools import pairwise
from uuid import UUID, uuid4

from .coordinates import to_amap, to_wgs84
from .errors import ApiError, ErrorCode
from .maps import MapProvider
from .models import CoordinateInput
from .places import row_coordinate
from .route_models import (
    RouteDetail,
    RouteDraft,
    RouteEndpoint,
    RouteIssue,
    RouteLeg,
    RouteLegRequest,
    RouteLocation,
    RouteMode,
    RoutePin,
    RoutePlace,
    RoutePlan,
    RouteWrite,
    SavedRoute,
)


def missing_route() -> ApiError:
    return ApiError(404, ErrorCode.NOT_FOUND, "The saved route does not exist")


def date_text(value: datetime) -> str:
    return value.astimezone(UTC).isoformat(timespec="microseconds")


def read_route(row: sqlite3.Row) -> SavedRoute:
    return SavedRoute(
        id=row["id"],
        name=row["name"],
        draft=RouteDraft.model_validate_json(row["draft_json"]),
        completed_stop_ids=json.loads(row["completed_json"]),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def get_route(connection: sqlite3.Connection, route_id: UUID) -> SavedRoute:
    row = connection.execute("SELECT * FROM saved_routes WHERE id = ?", (str(route_id),)).fetchone()
    if row is None:
        raise missing_route()
    return read_route(row)


def list_routes(connection: sqlite3.Connection) -> list[SavedRoute]:
    return [
        read_route(row)
        for row in connection.execute("SELECT * FROM saved_routes ORDER BY updated_at DESC, id")
    ]


def put_route(connection: sqlite3.Connection, route: SavedRoute) -> None:
    connection.execute(
        """
        INSERT INTO saved_routes (id, name, draft_json, completed_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET
            name=excluded.name, draft_json=excluded.draft_json,
            completed_json=excluded.completed_json, updated_at=excluded.updated_at
        """,
        (
            str(route.id),
            route.name,
            route.draft.model_dump_json(),
            json.dumps([str(place_id) for place_id in route.completed_stop_ids]),
            date_text(route.created_at),
            date_text(route.updated_at),
        ),
    )


def place_rows(connection: sqlite3.Connection, ids: set[UUID]) -> dict[UUID, sqlite3.Row]:
    if not ids:
        return {}
    placeholders = ", ".join("?" for _ in ids)
    rows = connection.execute(
        f"SELECT id, name, lng, lat, coordinate_system, deleted_at FROM places WHERE id IN ({placeholders})",
        [str(place_id) for place_id in ids],
    )
    return {UUID(row["id"]): row for row in rows}


def resolve_point(endpoint: RouteEndpoint, rows: dict[UUID, sqlite3.Row]) -> RouteLocation:
    if isinstance(endpoint, RoutePin):
        return RouteLocation(
            endpoint=endpoint,
            name=endpoint.name,
            amap_coordinate=to_amap(to_wgs84(endpoint.coordinate)),
        )

    row = rows.get(endpoint.place_id)
    if row is None:
        raise ApiError(404, ErrorCode.NOT_FOUND, "A place referenced by this route does not exist")
    return RouteLocation(
        endpoint=endpoint,
        name=row["name"],
        amap_coordinate=to_amap(row_coordinate(row)) if row["deleted_at"] is None else None,
    )


def resolve_draft(
    connection: sqlite3.Connection, draft: RouteDraft
) -> tuple[RouteLocation, list[RouteLocation], RouteLocation | None]:
    rows = place_rows(connection, draft.place_ids())
    origin = resolve_point(draft.origin, rows)
    stops = [
        resolve_point(RoutePlace(kind="place", place_id=place_id), rows)
        for place_id in draft.stop_ids
    ]
    if draft.end_kind == "return_to_origin":
        destination = origin
    elif draft.destination is not None:
        destination = resolve_point(draft.destination, rows)
    else:
        destination = next((stop for stop in reversed(stops) if stop.amap_coordinate), None)
    return origin, stops, destination


def route_detail(connection: sqlite3.Connection, route: SavedRoute) -> RouteDetail:
    origin, stops, destination = resolve_draft(connection, route.draft)
    return RouteDetail(**route.model_dump(), origin=origin, stops=stops, destination=destination)


def canonical_pin(endpoint: RouteEndpoint | None) -> RouteEndpoint | None:
    if isinstance(endpoint, RoutePin):
        coordinate = to_wgs84(endpoint.coordinate)
        return endpoint.model_copy(
            update={"coordinate": CoordinateInput(**coordinate.model_dump())}
        )
    return endpoint


def save_route(
    connection: sqlite3.Connection, body: RouteWrite, route_id: UUID | None = None
) -> RouteDetail:
    existing = get_route(connection, route_id) if route_id else None
    draft = body.draft.model_copy(
        update={
            "origin": canonical_pin(body.draft.origin),
            "destination": canonical_pin(body.draft.destination),
        }
    )
    selected = set(existing.completed_stop_ids) if existing else set()
    time = datetime.now(UTC)
    route = SavedRoute(
        id=route_id or uuid4(),
        name=body.name,
        draft=draft,
        completed_stop_ids=[place_id for place_id in draft.stop_ids if place_id in selected],
        created_at=existing.created_at if existing else time,
        updated_at=time,
    )
    result = route_detail(connection, route)
    put_route(connection, route)
    return result


def update_progress(
    connection: sqlite3.Connection, route_id: UUID, place_id: UUID, completed: bool
) -> RouteDetail:
    route = get_route(connection, route_id)
    if place_id not in route.draft.stop_ids:
        raise ApiError(404, ErrorCode.NOT_FOUND, "This place is not a stop on the route")
    if completed:
        stop = resolve_point(
            RoutePlace(kind="place", place_id=place_id), place_rows(connection, {place_id})
        )
        if stop.amap_coordinate is None:
            raise ApiError(409, ErrorCode.ROUTE_POINT_UNAVAILABLE, "This stop was deleted")
    selected = set(route.completed_stop_ids)
    if completed == (place_id in selected):
        return route_detail(connection, route)
    if completed:
        selected.add(place_id)
    else:
        selected.discard(place_id)
    route.completed_stop_ids = [point for point in route.draft.stop_ids if point in selected]
    route.updated_at = datetime.now(UTC)
    put_route(connection, route)
    return route_detail(connection, route)


def delete_route(connection: sqlite3.Connection, route_id: UUID) -> None:
    deleted = connection.execute("DELETE FROM saved_routes WHERE id = ?", (str(route_id),))
    if deleted.rowcount == 0:
        raise missing_route()


def estimate_leg(
    provider: MapProvider,
    mode: RouteMode,
    origin: RouteLocation,
    destination: RouteLocation,
    waypoints: list[RouteLocation],
    cities: dict[str, str | None],
) -> RouteLeg:
    points = [point.amap_coordinate for point in [origin, *waypoints, destination]]
    usable = [point for point in points if point is not None]
    estimate = None
    issue = None
    if len(usable) != len(points):
        issue = RouteIssue(
            code=ErrorCode.ROUTE_POINT_UNAVAILABLE, message="A route point was deleted"
        )
    else:
        try:
            estimate = provider.estimate_route(mode, usable, cities)
        except ApiError as error:
            issue = RouteIssue(code=error.code, message=str(error.detail))
        if estimate is None and issue is None:
            issue = RouteIssue(
                code=ErrorCode.ROUTE_NO_RESULT, message="Amap found no route for this leg"
            )
    return RouteLeg(
        origin=origin, destination=destination, waypoints=waypoints, estimate=estimate, issue=issue
    )


def plan(
    provider: MapProvider,
    draft: RouteDraft,
    origin: RouteLocation,
    stops: list[RouteLocation],
    destination: RouteLocation | None,
) -> RoutePlan:
    active = [stop for stop in stops if stop.amap_coordinate is not None]
    omitted = [
        place_id
        for place_id, stop in zip(draft.stop_ids, stops, strict=True)
        if stop.amap_coordinate is None
    ]
    points = [origin, *active]
    if destination is not None and draft.end_kind != "last_stop":
        points.append(destination)
    cities: dict[str, str | None] = {}
    if draft.mode == RouteMode.DRIVING and len(points) >= 2:
        legs = [estimate_leg(provider, draft.mode, points[0], points[-1], points[1:-1], cities)]
    else:
        legs = [
            estimate_leg(provider, draft.mode, start, end, [], cities)
            for start, end in pairwise(points)
        ]
    return RoutePlan(legs=legs, omitted_stop_ids=omitted)


def resolve_leg(
    connection: sqlite3.Connection, leg: RouteLegRequest
) -> tuple[RouteLocation, RouteLocation, list[RouteLocation]]:
    points = (leg.origin, leg.destination, *leg.waypoints)
    rows = place_rows(
        connection, {point.place_id for point in points if isinstance(point, RoutePlace)}
    )
    return (
        resolve_point(leg.origin, rows),
        resolve_point(leg.destination, rows),
        [resolve_point(point, rows) for point in leg.waypoints],
    )
