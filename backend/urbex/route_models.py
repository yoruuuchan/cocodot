# SPDX-License-Identifier: AGPL-3.0-only
from enum import StrEnum
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, Field, model_validator

from .errors import ErrorCode
from .models import CoordinateInput, Gcj02, Model, Name

MAX_WAYPOINTS = 16


class RouteMode(StrEnum):
    TRANSIT = "transit"
    WALKING = "walking"
    DRIVING = "driving"


class RoutePin(Model):
    kind: Literal["pin"]
    name: Name
    coordinate: CoordinateInput


class RoutePlace(Model):
    kind: Literal["place"]
    place_id: UUID


RouteEndpoint = Annotated[RoutePin | RoutePlace, Field(discriminator="kind")]


class RouteDraft(Model):
    mode: RouteMode
    origin: RouteEndpoint
    stop_ids: list[UUID] = Field(min_length=1, max_length=MAX_WAYPOINTS)
    end_kind: Literal["last_stop", "return_to_origin", "custom"]
    destination: RouteEndpoint | None = None

    @model_validator(mode="after")
    def check_draft(self):
        if len(set(self.stop_ids)) != len(self.stop_ids):
            raise ValueError("A place can appear only once in the ordered stops")
        if (self.end_kind == "custom") != (self.destination is not None):
            raise ValueError("A custom finish needs a destination")
        return self

    def place_ids(self) -> set[UUID]:
        ids = set(self.stop_ids)
        for point in (self.origin, self.destination):
            if isinstance(point, RoutePlace):
                ids.add(point.place_id)
        return ids


class RouteWrite(Model):
    name: Name
    draft: RouteDraft


class SavedRoute(RouteWrite):
    id: UUID
    completed_stop_ids: list[UUID]
    created_at: AwareDatetime
    updated_at: AwareDatetime

    @model_validator(mode="after")
    def check_progress(self):
        completed = set(self.completed_stop_ids)
        if len(completed) != len(self.completed_stop_ids) or not completed.issubset(
            self.draft.stop_ids
        ):
            raise ValueError("Progress must refer to distinct stops on this route")
        return self


class RouteLocation(Model):
    endpoint: RouteEndpoint
    name: str
    amap_coordinate: Gcj02 | None


class RouteDetail(SavedRoute):
    origin: RouteLocation
    stops: list[RouteLocation]
    destination: RouteLocation | None


class RouteProgress(Model):
    completed: bool


class RouteEstimate(Model):
    duration_seconds: int = Field(ge=0)
    distance_meters: int = Field(ge=0)
    transit_lines: list[str]


class RouteIssue(Model):
    code: ErrorCode
    message: str


class RouteLegRequest(Model):
    mode: RouteMode
    origin: RouteEndpoint
    destination: RouteEndpoint
    waypoints: list[RouteEndpoint] = Field(default_factory=list, max_length=MAX_WAYPOINTS)

    @model_validator(mode="after")
    def check_waypoints(self):
        if self.waypoints and self.mode != RouteMode.DRIVING:
            raise ValueError("Only driving can plan multiple points in one leg")
        return self


class RouteLeg(Model):
    origin: RouteLocation
    destination: RouteLocation
    waypoints: list[RouteLocation]
    estimate: RouteEstimate | None
    issue: RouteIssue | None


class RoutePlan(Model):
    legs: list[RouteLeg]
    omitted_stop_ids: list[UUID]
