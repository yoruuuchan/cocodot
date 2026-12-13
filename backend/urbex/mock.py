# SPDX-License-Identifier: AGPL-3.0-only
import argparse
import json
from contextlib import contextmanager
from datetime import UTC, datetime
from io import BytesIO
from itertools import pairwise
from pathlib import Path
from secrets import token_urlsafe
from tempfile import TemporaryDirectory
from uuid import UUID, uuid5

import uvicorn
from PIL import Image

from . import images, library
from .app import create_app
from .config import DEFAULT_APP_ORIGINS, Settings
from .coordinates import distance_meters, to_wgs84
from .link_metadata import PageMetadata
from .maps import amap_layer, parse_poi
from .models import Gcj02, MapConfig, PlaceCreate, PoiPage, ReverseGeocode
from .places import insert_place
from .route_models import RouteEstimate, RouteMode, SavedRoute
from .routes import put_route
from .storage import Store

MOCK_PASSWORD = "urbex-mock-only"
CONTRACTS = Path(__file__).resolve().parents[2] / "contracts"


class MockMap:
    def __init__(self, fixture: dict):
        self.pois = [poi for item in fixture["poi"] if (poi := parse_poi(item)) is not None]

    def configuration(self, duplicate_radius_meters: int) -> MapConfig:
        return MapConfig(
            mode="mock",
            base_map=amap_layer(),
            satellite_layers=[],
            sdk=None,
            place_search_available=True,
            reverse_geocode_available=True,
            duplicate_radius_meters=duplicate_radius_meters,
        )

    def search(self, query: str, region: str | None, page: int, size: int) -> PoiPage:
        query = query.casefold()
        matches = [
            poi for poi in self.pois if query in f"{poi.name} {poi.address or ''}".casefold()
        ]
        if region:
            matches.sort(key=lambda poi: region not in {poi.city, poi.district, poi.adcode})
        start = (page - 1) * size
        return PoiPage(
            items=matches[start : start + size],
            page=page,
            page_size=size,
            has_more=start + size < len(matches),
        )

    def reverse(self, coordinate: Gcj02) -> ReverseGeocode:
        wgs = to_wgs84(coordinate)
        nearest = min(self.pois, key=lambda poi: distance_meters(wgs, poi.coordinate))
        if distance_meters(wgs, nearest.coordinate) > 1000:
            return ReverseGeocode(
                address=None, city=None, province=None, district=None, adcode=None
            )
        return ReverseGeocode(
            **nearest.model_dump(include={"address", "city", "province", "district", "adcode"})
        )

    def estimate_route(self, mode: RouteMode, points, _cities) -> RouteEstimate:
        distance = round(
            sum(distance_meters(start, end) for start, end in pairwise(map(to_wgs84, points)))
        )
        speed = {RouteMode.WALKING: 1.25, RouteMode.TRANSIT: 5, RouteMode.DRIVING: 9}[mode]
        return RouteEstimate(
            distance_meters=distance,
            duration_seconds=round(distance / speed),
            transit_lines=["示例公交"] if mode == RouteMode.TRANSIT else [],
        )


def seed(store: Store, fixture: dict) -> None:
    store.initialize()
    for position, place in enumerate(fixture["places"]):
        place_id = UUID(place["id"])
        timestamp = datetime(2026, 11, 20 - position, 9, tzinfo=UTC).isoformat(
            timespec="microseconds"
        )
        with store.connect(write=True) as connection:
            insert_place(
                connection,
                PlaceCreate.model_validate(place["draft"]),
                place_id,
                timestamp,
                timestamp,
            )
        for index, color in enumerate(place["imageColors"]):
            file = BytesIO()
            Image.new("RGB", (960, 600), color).save(file, "PNG")
            image = images.attach(store, place_id, file.getvalue())
            with store.connect(write=True) as connection:
                connection.execute(
                    "UPDATE images SET id = ?, created_at = ? WHERE id = ?",
                    (str(uuid5(place_id, f"image-{index}")), timestamp, str(image.id)),
                )
                connection.execute(
                    "UPDATE places SET updated_at = ? WHERE id = ?", (timestamp, str(place_id))
                )
    with store.connect(write=True) as connection:
        connection.executemany(
            "INSERT INTO basket_items (place_id) VALUES (?)",
            [(place_id,) for place_id in fixture["basket"]],
        )
        put_route(connection, SavedRoute.model_validate(fixture["savedRoute"]))
        for collection in fixture["collections"]:
            library.store_collection(connection, library.PlaceCollection.model_validate(collection))
        for point in fixture["departurePoints"]:
            library.store_departure(connection, library.DeparturePoint.model_validate(point))


@contextmanager
def mock_app(*, public_demo: bool = False):
    fixture = json.loads((CONTRACTS / "fixtures.json").read_text(encoding="utf-8"))

    async def page_lookup(url: str) -> PageMetadata:
        return PageMetadata(**fixture["linkPages"].get(url, {}))

    with TemporaryDirectory(prefix="urbex-mock-") as directory:
        settings = Settings(
            _env_file=None,
            data_dir=Path(directory),
            public_demo=public_demo,
            site_password=MOCK_PASSWORD,
            session_secret=token_urlsafe(32),
            cookie_secure=False,
            web_origin="",
            allowed_app_origins=DEFAULT_APP_ORIGINS,
            amap_js_key="",
            amap_js_security_code="",
            amap_web_service_key="",
            amap_web_service_private_key="",
            resend_api_key="",
            resend_from="",
            feedback_to="",
            ai_base_url="",
            ai_api_key="",
            ai_model="",
            duplicate_radius_meters=250,
            backup_max_mib=256,
        )
        app = create_app(settings, provider=MockMap(fixture), page_lookup=page_lookup)
        seed(app.state.store, fixture)
        yield app


def main() -> None:
    parser = argparse.ArgumentParser(description="Start a local Urbex API using fictional data")
    parser.add_argument("--port", type=int, default=8001)
    parser.add_argument("--public-demo", action="store_true", help="Enable public demo access")
    arguments = parser.parse_args()
    with mock_app(public_demo=arguments.public_demo) as app:
        uvicorn.run(app, host="127.0.0.1", port=arguments.port, access_log=False)


if __name__ == "__main__":
    main()
