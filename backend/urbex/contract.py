# SPDX-License-Identifier: AGPL-3.0-only
import json

from fastapi.testclient import TestClient

from .config import DEFAULT_APP_ORIGINS
from .mock import CONTRACTS, MOCK_PASSWORD, mock_app

PLACE_ID = "00000000-0000-4000-8000-000000000001"
ROUTE_ID = "00000000-0000-4000-8000-000000000101"
API = "/api/v1"


def examples(client: TestClient) -> dict:
    denied = client.get(f"{API}/places").json()
    session = client.get(f"{API}/auth/session").raise_for_status().json()
    app_headers = {"Origin": DEFAULT_APP_ORIGINS[0]}
    feedback = {"email": "visitor@example.com", "message": "希望可以给地点添加照片。", "_trap": ""}
    submitted = (
        client.post(f"{API}/feedback", json=feedback, headers=app_headers).raise_for_status().json()
    )
    location = {"lng": 106.568, "lat": 29.550, "coordinateSystem": "WGS84"}
    pasted = {"text": "复制打开小红书，看看【示例渡口笔记】 https://example.com/notes"}
    parse = {
        "text": f"{pasted['text']}\n地点：示例渡口\n地址：重庆市渝中区滨江路\n分类：摄影点\n#江景[话题]#"
    }
    parsed = (
        client.post(f"{API}/links/parse", json=parse, headers=app_headers).raise_for_status().json()
    )
    client.post(f"{API}/auth/login", json={"password": MOCK_PASSWORD}).raise_for_status()
    route = client.get(f"{API}/routes/{ROUTE_ID}").raise_for_status().json()
    return {
        "createPlaceRequest": {"name": "测试地图落针", "coordinate": location},
        "updatePlaceRequest": {
            "status": "visited",
            "accessStatus": "allowed",
            "accessInfoDate": "2026-11",
        },
        "listPlacesResponse": client.get(f"{API}/places").raise_for_status().json(),
        "getPlaceResponse": client.get(f"{API}/places/{PLACE_ID}").raise_for_status().json(),
        "getPlaceFiltersResponse": client.get(f"{API}/places/filters").raise_for_status().json(),
        "getNearbyPlacesResponse": client.get(f"{API}/places/{PLACE_ID}/nearby")
        .raise_for_status()
        .json(),
        "findDuplicatesResponse": client.get(f"{API}/places/duplicates", params=location)
        .raise_for_status()
        .json(),
        "getBasketResponse": client.get(f"{API}/basket").raise_for_status().json(),
        "saveRouteRequest": {"name": route["name"], "draft": route["draft"]},
        "getSavedRouteResponse": route,
        "planRouteResponse": client.post(f"{API}/routes/plan", json=route["draft"])
        .raise_for_status()
        .json(),
        "getPlaceCollectionsResponse": client.get(f"{API}/collections").raise_for_status().json(),
        "getDeparturePointsResponse": client.get(f"{API}/departure-points")
        .raise_for_status()
        .json(),
        "exportPlacesGeoJsonResponse": client.get(f"{API}/geojson").raise_for_status().json(),
        "getMapConfigResponse": client.get(f"{API}/map/config").raise_for_status().json(),
        "getSessionResponse": session,
        "searchAmapPoiResponse": client.get(f"{API}/map/poi", params={"q": "公园"})
        .raise_for_status()
        .json(),
        "reverseGeocodeResponse": client.get(f"{API}/map/reverse-geocode", params=location)
        .raise_for_status()
        .json(),
        "extractLinkRequest": pasted,
        "extractLinkResponse": client.post(f"{API}/links/extract", json=pasted)
        .raise_for_status()
        .json(),
        "parseLinkRequest": parse,
        "parseLinkResponse": parsed,
        "submitFeedbackRequest": feedback,
        "submitFeedbackResponse": submitted,
        "unauthenticatedError": denied,
    }


def main() -> None:
    with mock_app() as app, TestClient(app) as client:
        files = {"openapi.json": app.openapi(), "examples.json": examples(client)}
        for name, value in files.items():
            (CONTRACTS / name).write_text(
                json.dumps(value, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
                newline="\n",
            )


if __name__ == "__main__":
    main()
