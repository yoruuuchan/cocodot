# SPDX-License-Identifier: AGPL-3.0-only
import json
from io import BytesIO
from zipfile import ZipFile

import httpx
from conftest import API, PASSWORD, new_place
from fastapi.testclient import TestClient
from pydantic import SecretStr
from urbex.app import create_app

ROUTES = f"{API}/routes"
ORIGIN = {
    "kind": "pin",
    "name": "出发处",
    "coordinate": {"lng": 106.55, "lat": 29.55, "coordinateSystem": "GCJ02"},
}


def draft(*stops, mode="transit", end_kind="last_stop"):
    return {"origin": ORIGIN, "stopIds": list(stops), "mode": mode, "endKind": end_kind}


def provider_client(settings, handler):
    configured = settings.model_copy(update={"amap_web_service_key": SecretStr("test-key")})
    return TestClient(create_app(configured, map_transport=httpx.MockTransport(handler)))


def test_transit_keeps_partial_results_and_retries_one_leg(settings):
    requests = []

    def respond(request):
        if request.url.path == "/v3/geocode/regeo":
            requests.append(("city", request.url.params["location"]))
            return httpx.Response(
                200, json={"status": "1", "regeocode": {"addressComponent": {"citycode": "023"}}}
            )
        assert request.url.path == "/v5/direction/transit/integrated"
        assert request.url.params["city1"] == request.url.params["city2"] == "023"
        assert request.url.params["show_fields"] == "cost,route"
        requests.append(
            ("transit", request.url.params["origin"], request.url.params["destination"])
        )
        options = (
            []
            if sum(item[0] == "transit" for item in requests) == 2
            else [
                {
                    "distance": "600",
                    "cost": {"duration": "300"},
                    "segments": [
                        {
                            "walking": {"distance": "80"},
                            "bus": {"buslines": [{"name": "地铁1号线(A--B)"}]},
                        }
                    ],
                }
            ]
        )
        return httpx.Response(
            200, json={"status": "1", "count": str(len(options)), "route": {"transits": options}}
        )

    with provider_client(settings, respond) as client:
        assert client.get(ROUTES).status_code == 401
        client.post(f"{API}/auth/login", json={"password": PASSWORD}).raise_for_status()
        points = [new_place(client, str(index), lng=106.56 + 0.01 * index) for index in range(3)]
        ids = [point["id"] for point in points]
        plan = client.post(f"{ROUTES}/plan", json=draft(*ids)).raise_for_status().json()
        legs = plan["legs"]
        assert [leg["destination"]["endpoint"]["placeId"] for leg in legs] == ids
        assert legs[0]["estimate"]["transitLines"] == ["地铁1号线", "步行"]
        assert legs[1]["estimate"] is None and legs[1]["issue"]["code"] == "ROUTE_NO_RESULT"
        assert legs[2]["estimate"]["durationSeconds"] == 300
        assert len({item[1] for item in requests if item[0] == "city"}) == 4
        assert sum(item[0] == "city" for item in requests) == 4
        before = sum(item[0] == "transit" for item in requests)
        retry = (
            client.post(
                f"{ROUTES}/plan/leg",
                json={
                    "mode": "transit",
                    "origin": legs[1]["origin"]["endpoint"],
                    "destination": legs[1]["destination"]["endpoint"],
                },
            )
            .raise_for_status()
            .json()
        )
        assert retry["estimate"]["distanceMeters"] == 600
        assert sum(item[0] == "transit" for item in requests) == before + 1


def test_walking_segments_and_driving_waypoints_follow_stop_order(settings):
    requests = []

    def respond(request):
        requests.append((request.url.path, request.url.params))
        path = {"distance": "1800", "cost": {"duration": "860"}}
        return httpx.Response(200, json={"status": "1", "count": "1", "route": {"paths": [path]}})

    with provider_client(settings, respond) as client:
        client.post(f"{API}/auth/login", json={"password": PASSWORD}).raise_for_status()
        b = new_place(client, "乙", lng=106.568)
        a = new_place(client, "甲", lng=106.560)
        ordered = (a["id"], b["id"])
        walk = client.post(f"{ROUTES}/plan", json=draft(*ordered, mode="walking")).json()
        assert [leg["destination"]["name"] for leg in walk["legs"]] == ["甲", "乙"]
        assert [leg["estimate"]["distanceMeters"] for leg in walk["legs"]] == [1800, 1800]
        drive = (
            client.post(
                f"{ROUTES}/plan", json=draft(*ordered, mode="driving", end_kind="return_to_origin")
            )
            .raise_for_status()
            .json()
        )
        assert len(drive["legs"]) == 1
        assert [point["name"] for point in drive["legs"][0]["waypoints"]] == ["甲", "乙"]
        assert [path for path, _ in requests] == [
            "/v5/direction/walking",
            "/v5/direction/walking",
            "/v5/direction/driving",
        ]
        params = requests[-1][1]
        assert params["origin"] == params["destination"]
        assert params["waypoints"] == ";".join(
            f"{p['amapCoordinate']['lng']:.6f},{p['amapCoordinate']['lat']:.6f}" for p in (a, b)
        )


def test_saved_route_resolves_changes_preserves_progress_and_skips_deleted_stops(client):
    a = new_place(client, "第一站", lng=106.569)
    b = new_place(client, "第二站", lng=106.577)
    requested = {"name": "周末路线", "draft": draft(a["id"], b["id"], mode="walking")}
    route = client.post(ROUTES, json=requested).raise_for_status().json()
    path = f"{ROUTES}/{route['id']}"
    assert route["draft"]["origin"]["coordinate"]["coordinateSystem"] == "WGS84"
    assert client.get(ROUTES).json()[0]["id"] == route["id"]
    client.patch(f"{path}/stops/{a['id']}", json={"completed": True}).raise_for_status()
    updated = (
        client.patch(
            f"{API}/places/{b['id']}",
            json={
                "name": "改名后的第二站",
                "coordinate": {"lng": 106.588, "lat": 29.552, "coordinateSystem": "WGS84"},
            },
        )
        .raise_for_status()
        .json()
    )
    refreshed = client.get(path).json()
    assert refreshed["stops"][1]["name"] == "改名后的第二站"
    assert refreshed["stops"][1]["amapCoordinate"] == updated["amapCoordinate"]
    assert refreshed["completedStopIds"] == [a["id"]]
    client.delete(f"{API}/places/{b['id']}").raise_for_status()
    still_listed = client.get(path).json()
    assert still_listed["stops"][1]["amapCoordinate"] is None
    assert still_listed["destination"]["endpoint"]["placeId"] == a["id"]
    assert client.patch(f"{path}/stops/{b['id']}", json={"completed": True}).status_code == 409
    plan = client.post(f"{ROUTES}/plan", json=still_listed["draft"]).raise_for_status().json()
    assert plan["omittedStopIds"] == [b["id"]]
    assert [leg["destination"]["endpoint"]["placeId"] for leg in plan["legs"]] == [a["id"]]
    c = new_place(client, "替换地点", lng=106.580)
    requested["draft"]["stopIds"] = [c["id"], a["id"]]
    replaced = client.put(path, json=requested).raise_for_status().json()
    assert replaced["draft"]["stopIds"] == [c["id"], a["id"]]
    assert replaced["completedStopIds"] == [a["id"]]
    assert (
        client.post(ROUTES, json={"name": "重复", "draft": draft(a["id"], a["id"])}).status_code
        == 422
    )


def test_route_backup_round_trip_and_legacy_restore(client):
    point = new_place(client, "归档地点")["id"]
    saved = client.post(ROUTES, json={"name": "归档路线", "draft": draft(point)}).json()
    path = f"{ROUTES}/{saved['id']}"
    client.patch(f"{path}/stops/{point}", json={"completed": True}).raise_for_status()
    exported = client.get(f"{API}/backups/export").raise_for_status().content

    def submit(action, body, **params):
        return (
            client.post(
                f"{API}/backups/{action}", params=params, files={"file": ("backup.zip", body)}
            )
            .raise_for_status()
            .json()
        )

    report = submit("validate", exported)
    assert report["savedRoutes"] == 1 and report["formatVersion"] == 4
    client.delete(path).raise_for_status()
    assert client.get(path).status_code == 404
    submit("restore", exported, sha256=report["sha256"])
    assert client.get(path).json()["completedStopIds"] == [point]

    legacy = BytesIO()
    with ZipFile(BytesIO(exported)) as current, ZipFile(legacy, "w") as previous:
        manifest = json.loads(current.read("manifest.json"))
        data = json.loads(current.read("data.json"))
        manifest["formatVersion"] = 1
        del data["routes"]
        del data["collections"]
        del data["departurePoints"]
        del data["pinnedIds"]
        del data["savedOrderIds"]
        previous.writestr("manifest.json", json.dumps(manifest))
        previous.writestr("data.json", json.dumps(data))
        previous.writestr("images/", b"")
    legacy_report = submit("validate", legacy.getvalue())
    assert legacy_report["savedRoutes"] == 0 and legacy_report["formatVersion"] == 1
    submit("restore", legacy.getvalue(), sha256=legacy_report["sha256"])
    assert client.get(ROUTES).json() == []
    assert client.get(f"{API}/places/{point}").status_code == 200
