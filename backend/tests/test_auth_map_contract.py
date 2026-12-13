# SPDX-License-Identifier: AGPL-3.0-only
import hashlib
import json

import httpx
import pytest
from conftest import API, PASSWORD, new_place
from fastapi.testclient import TestClient
from openapi_spec_validator import validate
from pydantic import SecretStr
from urbex import rate_limit
from urbex.app import create_app
from urbex.auth import COOKIE_NAME, LOGIN_ATTEMPTS
from urbex.config import MIB
from urbex.contract import examples
from urbex.maps import AMAP_PROXY_LIMIT, AMAP_PROXY_WINDOW
from urbex.mock import CONTRACTS, mock_app


def login(client):
    return client.post(f"{API}/auth/login", json={"password": PASSWORD}).raise_for_status()


def test_private_routes_and_browser_session(settings):
    settings = settings.model_copy(update={"cookie_secure": True})
    with TestClient(create_app(settings), base_url="https://testserver") as client:
        for path in (
            "/places",
            "/backups/export",
            "/map/config",
            "/map-config",
            "/images/00000000-0000-4000-8000-000000000001",
        ):
            assert client.get(f"{API}{path}").status_code == 401
        assert client.get("/_AMapService/v4/map/styles").status_code == 401
        assert client.get("/_AMapService/v3/place/text").status_code == 401
        assert client.post(f"{API}/backups/restore").status_code == 401
        assert client.get(f"{API}/auth/session").json() == {
            "authenticated": False,
            "demoMode": False,
        }
        result = login(client)
        assert result.json() == {"authenticated": True}
        assert all(
            part in result.headers["Set-Cookie"].lower()
            for part in ("httponly", "secure", "samesite=strict")
        )
        assert client.get(f"{API}/auth/session").json() == {
            "authenticated": True,
            "demoMode": False,
        }
        assert client.get(f"{API}/map-config").json() == client.get(f"{API}/map/config").json()
        rejected = client.post(
            f"{API}/places", headers={"Origin": "https://different.example"}, json={}
        )
        assert (
            rejected.status_code == 403 and rejected.json()["error"]["code"] == "ORIGIN_FORBIDDEN"
        )
        token = client.cookies.get(COOKIE_NAME)
        assert client.post(f"{API}/auth/logout").status_code == 204
        assert client.get(f"{API}/places").status_code == 401
    rotated = settings.model_copy(update={"site_password": SecretStr("rotated-password")})
    with TestClient(create_app(rotated), base_url="https://testserver") as client:
        client.cookies.set(COOKIE_NAME, token)
        assert client.get(f"{API}/auth/session").json() == {
            "authenticated": False,
            "demoMode": False,
        }


def test_login_is_rate_limited(settings):
    with TestClient(create_app(settings)) as client:
        for _ in range(LOGIN_ATTEMPTS):
            assert client.post(f"{API}/auth/login", json={"password": "wrong"}).status_code == 401
        response = client.post(f"{API}/auth/login", json={"password": PASSWORD})
        assert response.status_code == 429 and 1 <= int(response.headers["Retry-After"]) <= 60
        assert response.json()["error"]["code"] == "LOGIN_RATE_LIMITED"


def test_body_boundary_rejects_large_chunked_requests(client):
    response = client.post(
        f"{API}/places",
        content=iter([b"{", b"x" * MIB]),
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 413 and response.json()["error"]["code"] == "PAYLOAD_TOO_LARGE"


def test_live_map_request_urls_and_secret_boundaries(settings):
    requested = []
    settings = settings.model_copy(
        update={
            "amap_js_key": "browser-test-key",
            "amap_js_security_code": SecretStr("js-secret"),
            "amap_web_service_key": SecretStr("web-secret"),
            "amap_web_service_private_key": SecretStr("signature-secret"),
        }
    )

    def reply(request):
        requested.append(request)
        path = request.url.path
        if path == "/v5/place/text":
            assert request.url.host == "restapi.amap.com"
            params = dict(request.url.params)
            sig = params.pop("sig")
            string = "&".join(f"{key}={value}" for key, value in sorted(params.items()))
            assert (
                sig
                == hashlib.md5(
                    (string + "signature-secret").encode(), usedforsecurity=False
                ).hexdigest()
            )
            assert params["keywords"] == "公园+" and params["region"] == "重庆市"
            assert (
                params["key"] == "web-secret"
                and params["page_size"] == "2"
                and params["page_num"] == "1"
            )
            return httpx.Response(
                200,
                json={
                    "status": "1",
                    "pois": [
                        {
                            "id": "A",
                            "name": "示例公园",
                            "location": "106.57,29.55",
                            "address": [],
                            "adcode": "500108",
                        },
                        {"id": "B", "name": "无坐标", "location": []},
                    ],
                },
            )
        if path == "/v3/geocode/regeo":
            assert request.url.params["location"] == "106.570000,29.550000"
            return httpx.Response(
                200,
                json={
                    "status": 1,
                    "regeocode": {
                        "formatted_address": "示例地址",
                        "addressComponent": {"city": [], "province": "重庆市", "adcode": "500108"},
                    },
                },
            )
        if path == "/v3/place/text":
            assert request.url.host == "restapi.amap.com"
            assert request.url.params.get_list("key") == ["browser-test-key"]
            assert request.url.params.get_list("jscode") == ["js-secret"]
            assert request.url.params.get("sig") is None
            assert request.url.params.get("keywords") == "解放碑"
            return httpx.Response(
                200, json={"status": "1", "pois": [{"id": "P1", "name": "解放碑"}]}
            )
        assert path == "/v4/map/styles" and request.url.host == "webapi.amap.com"
        assert request.url.params.get_list("key") == ["browser-test-key"]
        assert request.url.params.get_list("jscode") == ["js-secret"]
        assert request.headers["referer"] == "http://testserver/"
        if request.url.params.get("mock_echo"):
            return httpx.Response(200, json={"jscode": "js-secret"})
        return httpx.Response(200, json={"style": "demo"})

    with TestClient(create_app(settings, map_transport=httpx.MockTransport(reply))) as client:
        login(client)
        config = client.get(f"{API}/map/config").raise_for_status()
        assert config.json()["sdk"]["key"] == "browser-test-key"
        assert all(
            secret not in config.text for secret in ("js-secret", "web-secret", "signature-secret")
        )
        result = (
            client.get(f"{API}/map/poi", params={"q": "公园+", "region": "重庆市", "pageSize": 2})
            .raise_for_status()
            .json()
        )
        assert result["hasMore"] and [item["providerId"] for item in result["items"]] == ["A"]
        assert result["items"][0]["address"] is None
        assert result["items"][0]["amapCoordinate"]["coordinateSystem"] == "GCJ02"
        coordinate = result["items"][0]["coordinate"]
        address = (
            client.get(f"{API}/map/reverse-geocode", params=coordinate).raise_for_status().json()
        )
        assert address["city"] == "重庆市" and address["district"] is None
        proxy = client.get(
            "/_AMapService/v4/map/styles?key=wrong&jscode=wrong",
            headers={"Referer": "http://testserver/private-path"},
        )
        assert proxy.json() == {"style": "demo"} and "js-secret" not in proxy.text
        reflected = client.get(
            "/_AMapService/v4/map/styles?mock_echo=yes",
            headers={"Referer": "http://testserver/private-path"},
        )
        assert reflected.status_code == 502 and "js-secret" not in reflected.text
        proxy_poi = client.get(
            "/_AMapService/v3/place/text?keywords=%E8%A7%A3%E6%94%BE%E7%A2%91&key=wrong&jscode=wrong&sig=wrong",
            headers={"Referer": "http://testserver/private-path"},
        )
        assert proxy_poi.status_code == 200
        assert proxy_poi.json()["pois"][0]["name"] == "解放碑"
        assert "js-secret" not in proxy_poi.text
        assert len(requested) == 5


def test_amap_proxy_rejects_paths_outside_the_exact_allowlist_before_auth(settings):
    def reply(_request):
        pytest.fail("Unknown endpoints must never reach Amap")

    with TestClient(create_app(settings, map_transport=httpx.MockTransport(reply))) as client:
        for path in (
            "",
            "/",
            "/v4/map/styles/",
            "/v3/log/init/other",
            "/v3/geocode/regeo",
            "/v5/place/text",
            "/v4/map/Styles",
            "//v4/map/styles",
        ):
            response = client.get(f"/_AMapService{path}", follow_redirects=False)
            assert response.status_code == 404
            assert response.json()["error"]["code"] == "NOT_FOUND"


def test_amap_proxy_rate_limit_is_per_ip_and_independent_of_link_parse(settings, monkeypatch):
    requests = []
    settings = settings.model_copy(
        update={"amap_js_key": "browser-test-key", "amap_js_security_code": SecretStr("js-secret")}
    )
    monkeypatch.setattr(rate_limit, "monotonic", lambda: 1000.0)

    def reply(request):
        requests.append(request.url)
        return httpx.Response(200, json={"status": 1})

    app = create_app(settings, map_transport=httpx.MockTransport(reply))
    path = "/_AMapService/v3/direction/transit/integrated"
    with TestClient(app, client=("198.51.100.20", 5000)) as client:
        login(client)
        for _ in range(AMAP_PROXY_LIMIT):
            assert client.get(path).status_code == 200
        response = client.get("/_AMapService/v3/log/init")
        assert response.status_code == 429
        assert response.json()["error"]["code"] == "MAP_QUOTA_EXCEEDED"
        assert response.headers["Retry-After"] == str(AMAP_PROXY_WINDOW)
        assert len(requests) == AMAP_PROXY_LIMIT
        assert {url.host for url in requests} == {"restapi.amap.com"}
        assert {url.path for url in requests} == {"/v3/direction/transit/integrated"}
        parsed = client.post(
            f"{API}/links/parse",
            json={"text": "地点：渡口"},
            headers={"Origin": "http://testserver"},
        )
        assert parsed.status_code == 200

    with TestClient(app, client=("198.51.100.21", 5000)) as client:
        login(client)
        assert client.get(path).status_code == 200


@pytest.mark.parametrize(
    "body,content_type",
    [
        (b'jsonp_123_456_({"status":"1","infocode":"10000"});', "application/javascript"),
        (b'jsonp_different({"status":"1"})', "application/octet-stream"),
        (b'{"status":"1"}', "application/octet-stream"),
        (b"jsonp_123_456_(invalid_argument)", "application/octet-stream"),
    ],
)
def test_amap_proxy_serves_matching_jsonp_as_javascript(settings, body, content_type):
    settings = settings.model_copy(
        update={"amap_js_key": "browser-test-key", "amap_js_security_code": SecretStr("js-secret")}
    )

    def reply(request):
        assert request.url.path == "/v3/log/init"
        assert request.url.params["callback"] == "jsonp_123_456_"
        return httpx.Response(
            200, content=body, headers={"content-type": "application/octet-stream"}
        )

    with TestClient(create_app(settings, map_transport=httpx.MockTransport(reply))) as client:
        login(client)
        response = client.get("/_AMapService/v3/log/init", params={"callback": "jsonp_123_456_"})
        assert response.status_code == 200
        assert response.headers["content-type"] == content_type
        assert response.headers["x-content-type-options"] == "nosniff"
        assert response.content == body


@pytest.mark.parametrize(
    "mode,status,code",
    [
        ("quota", 429, "MAP_QUOTA_EXCEEDED"),
        ("bad-key", 502, "MAP_UPSTREAM_ERROR"),
        ("timeout", 504, "MAP_UPSTREAM_TIMEOUT"),
        ("shape", 502, "MAP_UPSTREAM_ERROR"),
    ],
)
def test_amap_failures_are_stable_and_do_not_block_place_write(settings, mode, status, code):
    settings = settings.model_copy(
        update={"amap_web_service_key": SecretStr("test-web-service-key")}
    )

    def reply(request):
        if mode == "timeout":
            raise httpx.ReadTimeout("fixture", request=request)
        return httpx.Response(
            200,
            json={
                "quota": {"status": "0", "infocode": "10019"},
                "bad-key": {"status": "0", "infocode": "10001"},
                "shape": {"status": "1", "pois": {}},
            }[mode],
        )

    with TestClient(create_app(settings, map_transport=httpx.MockTransport(reply))) as client:
        login(client)
        result = client.get(f"{API}/map/poi", params={"q": "测试"})
        assert result.status_code == status and result.json()["error"]["code"] == code
        assert "test-web-service-key" not in result.text
        assert new_place(client)["address"] is None


def test_live_openapi_and_mock_examples():
    with mock_app() as app, TestClient(app) as client:
        schema = client.get("/openapi.json").raise_for_status().json()
        validate(schema)
        models = schema["components"]["schemas"]
        assert set(models["PlaceCreate"]["required"]) == {"name", "coordinate"}
        assert not models["PlacePatch"].get("required")
        assert {"status", "accessStatus"} <= set(models["PlaceSummary"]["required"])
        assert models["Session"]["required"] == ["authenticated"]
        assert models["Session"]["properties"]["demoMode"]["default"] is False
        parse = schema["paths"][f"{API}/links/parse"]["post"]
        assert "security" not in parse and "401" not in parse["responses"]
        assert {"403", "429"} <= set(parse["responses"])
        assert {} in schema["paths"][f"{API}/map-config"]["get"]["security"]
        proxy = schema["paths"]["/_AMapService/{service_path}"]["get"]
        assert proxy["security"] == [{"SiteSession": []}]
        assert {"401", "404", "429"} <= set(proxy["responses"])
        assert f"{API}/airspace/dji-zones" not in schema["paths"]
        assert not any(model.startswith("Dji") for model in models)
        codes = models["ErrorCode"]["enum"]
        assert "HEIC_NOT_SUPPORTED" in codes
        assert not any(code.startswith("AIRSPACE_") for code in codes)
        assert models["BackupSummary"]["properties"]["formatVersion"]["enum"] == [1, 2, 3, 4]
        assert examples(client) == json.loads(
            (CONTRACTS / "examples.json").read_text(encoding="utf-8")
        )
