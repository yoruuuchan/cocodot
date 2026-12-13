# SPDX-License-Identifier: AGPL-3.0-only
from datetime import date
from enum import StrEnum
from typing import Annotated, Literal
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)
from pydantic.alias_generators import to_camel
from pydantic.json_schema import SkipJsonSchema


class Model(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel, populate_by_name=True, extra="forbid", allow_inf_nan=False
    )


class PlaceStatus(StrEnum):
    WANT_TO_GO = "want_to_go"
    VISITED = "visited"
    ON_HOLD = "on_hold"


class AccessStatus(StrEnum):
    UNKNOWN = "unknown"
    ALLOWED = "allowed"
    BLOCKED = "blocked"


def validate_url(value: str) -> str:
    if any(char.isspace() or ord(char) < 32 or char == "\\" for char in value):
        raise ValueError("Enter an HTTP(S) URL")
    url = urlsplit(value)
    if url.scheme not in {"http", "https"} or not url.hostname or url.username is not None:
        raise ValueError("Enter an HTTP(S) URL without embedded credentials")
    _ = url.port
    return value


def validate_info_date(value: str) -> str:
    date.fromisoformat(f"{value}-01" if len(value) == 7 else value)
    return value


Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
Note = Annotated[str, StringConstraints(max_length=10_000)]
AddressText = Annotated[str, StringConstraints(max_length=500)]
AreaText = Annotated[str, StringConstraints(max_length=100)]
LinkUrl = Annotated[
    str, StringConstraints(min_length=1, max_length=2048), AfterValidator(validate_url)
]
Sha256 = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]
InfoDate = Annotated[
    str,
    StringConstraints(pattern=r"^\d{4}-\d{2}(-\d{2})?$"),
    AfterValidator(validate_info_date),
]


class LongLat(Model):
    lng: float = Field(ge=-180, le=180, strict=True)
    lat: float = Field(ge=-90, le=90, strict=True)


class CoordinateInput(LongLat):
    coordinate_system: Literal["WGS84", "GCJ02"]


class Wgs84(LongLat):
    coordinate_system: Literal["WGS84"]


class Gcj02(LongLat):
    coordinate_system: Literal["GCJ02"]


class Link(Model):
    url: LinkUrl
    title: Name | None = None


class LinkExtractRequest(Model):
    text: Annotated[str, StringConstraints(min_length=1, max_length=10_000)]


class LinkExtractResult(Model):
    link: Link | None
    fallback_note: str | None


class LinkParseResult(Model):
    url: LinkUrl | None
    title: Name | None
    suggested_name: Name | None
    suggested_address: AddressText | None
    suggested_category: Label | None
    suggested_tags: list[Label] = Field(max_length=50)
    suggested_note: Note | None


class FeedbackRequest(Model):
    email: str = Field(description="Reply email address, up to 254 characters.")
    message: str = Field(description="Feedback text, 5 to 2000 characters after trimming.")
    trap: str = Field(default="", alias="_trap")

    @model_validator(mode="before")
    @classmethod
    def ignore_trapped_fields(cls, value: object) -> object:
        if isinstance(value, dict) and isinstance(trap := value.get("_trap"), str) and trap:
            return {"_trap": trap, "email": "", "message": ""}
        return value


class FeedbackResult(Model):
    ok: Literal[True]


class AddressFields(Model):
    address: AddressText | None = None
    province: AreaText | None = None
    city: AreaText | None = None
    district: AreaText | None = None
    adcode: Annotated[str, StringConstraints(pattern=r"^\d{6}$")] | None = None


class PlaceFields(AddressFields):
    category: Label | None = None
    additional_categories: list[Label] = Field(default_factory=list, max_length=16)
    tags: list[Label] = Field(default_factory=list, max_length=50)
    status: PlaceStatus = PlaceStatus.WANT_TO_GO
    access_status: AccessStatus = AccessStatus.UNKNOWN
    access_info_date: InfoDate | None = Field(default=None, description="YYYY-MM or YYYY-MM-DD")
    note: Note | None = None
    transport_note: Note | None = None
    links: list[Link] = Field(default_factory=list, max_length=50)


class PlaceCreate(PlaceFields):
    """The name and position are sufficient to save a place."""

    name: Name
    coordinate: CoordinateInput


class PlacePatch(PlaceFields):
    """Omit unchanged fields. A null clears a nullable field. Arrays replace the entire list."""

    name: Name | SkipJsonSchema[None] = Field(default=None, validate_default=False)
    coordinate: CoordinateInput | SkipJsonSchema[None] = Field(default=None, validate_default=False)

    @field_validator("name", "coordinate")
    @classmethod
    def reject_null(cls, value):
        if value is None:
            raise ValueError("Omit this field to leave it unchanged")
        return value


class PlaceImage(Model):
    id: UUID
    url: str
    media_type: Literal["image/webp"]
    width: int
    height: int
    byte_size: int
    created_at: AwareDatetime


class PlaceSummary(Model):
    id: UUID
    name: str
    coordinate: Wgs84
    amap_coordinate: Gcj02
    address: str | None
    category: str | None
    additional_categories: list[str]
    tags: list[str]
    status: PlaceStatus
    access_status: AccessStatus
    cover_image_url: str | None
    updated_at: AwareDatetime


class PlaceDetail(PlaceSummary):
    province: str | None
    city: str | None
    district: str | None
    adcode: str | None
    access_info_date: InfoDate | None
    note: str | None
    transport_note: str | None
    links: list[Link]
    images: list[PlaceImage]
    created_at: AwareDatetime


class PlaceList(Model):
    items: list[PlaceSummary]


class PlaceArea(Model):
    city: str | None
    district: str | None


class PlaceFilters(Model):
    categories: list[str]
    tags: list[str]
    areas: list[PlaceArea]


class NearbyPlace(PlaceSummary):
    distance_meters: int


class NearbyPlaces(Model):
    items: list[NearbyPlace]
    radius_meters: int


class Basket(Model):
    items: list[PlaceSummary]
    count: int


class Session(Model):
    authenticated: bool
    demo_mode: bool = Field(default=False, description="Public demo access is enabled.")


class Login(Model):
    password: Annotated[str, StringConstraints(min_length=1, max_length=256)] = Field(
        json_schema_extra={"format": "password", "writeOnly": True}
    )


class Health(Model):
    status: Literal["ok"]


class MapLayer(Model):
    id: str
    name: str
    kind: Literal["vector", "satellite"]
    coordinate_system: Literal["WGS84", "GCJ02"]


class AmapSdk(Model):
    key: str
    version: Literal["2.0"]
    security_proxy_path: Literal["/_AMapService"]


class MapConfig(Model):
    mode: Literal["live", "mock"]
    base_map: MapLayer
    satellite_layers: list[MapLayer]
    sdk: AmapSdk | None
    place_search_available: bool
    reverse_geocode_available: bool
    duplicate_radius_meters: int


class Poi(Model):
    provider_id: str
    name: str
    address: str | None
    province: str | None
    city: str | None
    district: str | None
    adcode: str | None
    coordinate: Wgs84
    amap_coordinate: Gcj02


class PoiPage(Model):
    items: list[Poi]
    page: int
    page_size: int
    has_more: bool


class ReverseGeocode(Model):
    address: str | None
    province: str | None
    city: str | None
    district: str | None
    adcode: str | None


class BackupSummary(Model):
    format_version: Literal[1, 2, 3, 4]
    created_at: AwareDatetime
    sha256: Sha256
    places: int
    images: int
    basket_items: int
    saved_routes: int
    collections: int
    departure_points: int
