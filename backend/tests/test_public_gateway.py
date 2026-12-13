# SPDX-License-Identifier: AGPL-3.0-only
import httpx
import pytest
from conftest import API, PASSWORD
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError
from urbex import links, rate_limit
from urbex.app import create_app
from urbex.config import DEFAULT_APP_ORIGINS, MIB, Settings
from urbex.link_metadata import PageMetadata
from urbex.mock import MOCK_PASSWORD, mock_app

FEEDBACK = f"{API}/feedback"
PARSE = f"{API}/links/parse"
APP_ORIGIN = DEFAULT_APP_ORIGINS[0]
WEB_ORIGIN = "https://demo.example"


def preflight(client, path, origin, method="POST"):
    return client.options(
        path,
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": method,
            "Access-Control-Request-Headers": "content-type,x-requested-with",
        },
    )


@pytest.mark.parametrize("origin", DEFAULT_APP_ORIGINS)
@pytest.mark.parametrize(
    "path, body",
    [
        (FEEDBACK, {"email": "visitor@example.com", "message": "希望增加地点备注。"}),
        (PARSE, {"text": "地点：旧渡口"}),
    ],
)
def test_app_origins_can_preflight_and_post_to_both_gateways(settings, origin, path, body):
    with TestClient(create_app(settings), base_url=WEB_ORIGIN) as client:
        result = preflight(client, path, origin)
        assert result.status_code == 200
        assert result.headers["Access-Control-Allow-Origin"] == origin
        assert result.headers["Access-Control-Allow-Methods"] == "POST"
        allowed = {
            name.strip().lower()
            for name in result.headers["Access-Control-Allow-Headers"].split(",")
        }
        assert {"content-type", "x-requested-with"} <= allowed
        assert "Origin" in result.headers["Vary"]
        assert "Access-Control-Allow-Credentials" not in result.headers

        response = client.post(path, json=body, headers={"Origin": origin})
        assert response.status_code == 200
        assert response.headers["Access-Control-Allow-Origin"] == origin
        assert "Origin" in response.headers["Vary"]


def test_csv_origin_override_rejects_other_origins_and_preflight_methods(settings, monkeypatch):
    value = " https://app.example, capacitor://local.app ,,http://localhost:5173 "
    monkeypatch.setenv("URBEX_ALLOWED_APP_ORIGINS", value)
    options = settings.model_dump(exclude={"allowed_app_origins"})
    configured = Settings(_env_file=None, **options)
    assert configured.allowed_app_origins == (
        "https://app.example",
        "capacitor://local.app",
        "http://localhost:5173",
    )

    with TestClient(create_app(configured), base_url=WEB_ORIGIN) as client:
        custom_origin = "capacitor://local.app"
        assert preflight(client, PARSE, custom_origin).status_code == 200
        assert preflight(client, PARSE, custom_origin, "PUT").status_code == 400
        assert (
            client.post(
                PARSE, json={"text": "地点：渡口"}, headers={"Origin": custom_origin}
            ).status_code
            == 200
        )

        for origin in (APP_ORIGIN, "https://app.example.other.test", "null"):
            result = preflight(client, PARSE, origin)
            assert result.status_code == 400 and "Access-Control-Allow-Origin" not in result.headers
            response = client.post(PARSE, json={"text": "地点：渡口"}, headers={"Origin": origin})
            assert response.status_code == 403
            assert response.json()["error"]["code"] == "ORIGIN_FORBIDDEN"
            assert "Access-Control-Allow-Origin" not in response.headers

    monkeypatch.setenv("URBEX_ALLOWED_APP_ORIGINS", "")
    assert Settings(_env_file=None, **options).allowed_app_origins == ()
    monkeypatch.setenv("URBEX_ALLOWED_APP_ORIGINS", "*")
    with pytest.raises(ValidationError, match="explicit app origins"):
        Settings(_env_file=None, **options)


def test_app_origin_does_not_allow_private_writes_even_with_a_session(settings):
    with TestClient(create_app(settings), base_url=WEB_ORIGIN) as client:
        client.post(f"{API}/auth/login", json={"password": PASSWORD}).raise_for_status()
        for path in (f"{API}/places", f"{API}/links/extract", f"{API}/backups/restore"):
            assert "Access-Control-Allow-Origin" not in preflight(client, path, APP_ORIGIN).headers
            response = client.post(path, json={}, headers={"Origin": APP_ORIGIN})
            assert response.status_code == 403
            assert response.json()["error"]["code"] == "ORIGIN_FORBIDDEN"
            assert "Access-Control-Allow-Origin" not in response.headers

        payload = {"text": "地点：渡口"}
        assert (
            client.post(
                f"{API}/links/extract", json=payload, headers={"Origin": WEB_ORIGIN}
            ).status_code
            == 200
        )


def test_app_gateway_returns_cors_headers_on_boundary_and_validation_errors(settings):
    headers = {"Origin": APP_ORIGIN, "Content-Type": "application/json"}
    with TestClient(create_app(settings), base_url=WEB_ORIGIN) as client:
        oversized = client.post(FEEDBACK, content=b"x" * (MIB + 1), headers=headers)
        invalid = client.post(PARSE, json={"text": ""}, headers=headers)
        assert oversized.status_code == 413 and invalid.status_code == 422
        for response in (oversized, invalid):
            assert response.headers["Access-Control-Allow-Origin"] == APP_ORIGIN
            assert response.headers["X-Frame-Options"] == "DENY"
            assert response.headers["Referrer-Policy"] == "strict-origin-when-cross-origin"
            assert response.headers["X-Content-Type-Options"] == "nosniff"


def test_link_parse_rejects_requests_without_one_allowed_origin(settings):
    async def lookup(_url):
        pytest.fail("Rejected requests must never look up external pages")

    settings = settings.model_copy(update={"web_origin": WEB_ORIGIN})
    with TestClient(create_app(settings, page_lookup=lookup), base_url=WEB_ORIGIN) as client:
        for headers in (
            [],
            [("Origin", "")],
            [("Origin", "null")],
            [("Origin", WEB_ORIGIN + "/")],
            [("Origin", WEB_ORIGIN + ".other.test")],
            [("Origin", WEB_ORIGIN), ("Origin", APP_ORIGIN)],
        ):
            for path in (PARSE, PARSE + "/"):
                result = client.post(path, json={"text": "https://share.example"}, headers=headers)
                assert result.status_code == 403
                assert result.json()["error"]["code"] == "ORIGIN_FORBIDDEN"
        allowed = client.post(PARSE, json={"text": "地点：渡口"}, headers={"Origin": WEB_ORIGIN})
        assert allowed.status_code == 200


def test_link_rate_limit_is_per_client_ip_and_precedes_page_lookup(settings, monkeypatch):
    clock = 1000.0
    calls = []
    monkeypatch.setattr(rate_limit, "monotonic", lambda: clock)

    async def lookup(url):
        calls.append(url)
        return PageMetadata(title="旧渡口")

    app = create_app(settings, page_lookup=lookup)
    source = ("198.51.100.10", 5000)
    payload = {"text": "https://share.example/notes"}
    headers = {"Origin": APP_ORIGIN}
    with TestClient(app, base_url=WEB_ORIGIN, client=source) as client:
        for _ in range(links.LINK_PARSE_LIMIT):
            assert client.post(PARSE, json=payload, headers=headers).status_code == 200
        result = client.post(
            PARSE, json=payload, headers={**headers, "X-Forwarded-For": "198.51.100.42"}
        )
        assert result.status_code == 429
        assert result.json()["error"]["code"] == "LINK_PARSE_RATE_LIMITED"
        assert result.headers["Retry-After"] == str(links.LINK_PARSE_WINDOW)
        assert result.headers["Access-Control-Allow-Origin"] == APP_ORIGIN
        assert "Retry-After" in result.headers["Access-Control-Expose-Headers"]
        assert preflight(client, PARSE, APP_ORIGIN).status_code == 200
        assert len(calls) == links.LINK_PARSE_LIMIT

    with TestClient(app, base_url=WEB_ORIGIN, client=("198.51.100.11", 5000)) as client:
        assert client.post(PARSE, json=payload, headers=headers).status_code == 200

    with TestClient(app, base_url=WEB_ORIGIN, client=source) as client:
        clock += links.LINK_PARSE_WINDOW - 1
        assert client.post(PARSE, json=payload, headers=headers).headers["Retry-After"] == "1"
        clock += 1
        assert client.post(PARSE, json=payload, headers=headers).status_code == 200
    assert len(calls) == links.LINK_PARSE_LIMIT + 2


def test_demo_without_password_disables_credential_proxy_and_protects_private_data(
    settings, monkeypatch
):
    monkeypatch.setenv("URBEX_PUBLIC_DEMO", "true")
    monkeypatch.setenv("URBEX_SITE_PASSWORD", "")
    monkeypatch.setenv("URBEX_SESSION_SECRET", "")
    options = settings.model_dump(exclude={"site_password", "session_secret", "public_demo"})
    demo = Settings(
        _env_file=None,
        **{
            **options,
            "amap_js_key": "browser-test-key",
            "amap_js_security_code": "js-secret",
            "amap_web_service_key": "web-secret",
        },
    )

    def amap(_request):
        pytest.fail("Public demo mode must never proxy server Amap credentials")

    app = create_app(demo, map_transport=httpx.MockTransport(amap))
    with TestClient(app, base_url=WEB_ORIGIN) as client:
        session = client.get(f"{API}/auth/session").raise_for_status()
        assert session.json() == {"authenticated": True, "demoMode": True}
        assert "Set-Cookie" not in session.headers
        for path in ("/map-config", "/map/config"):
            config = client.get(f"{API}{path}").raise_for_status()
            assert config.json()["sdk"] is None
            assert config.json()["placeSearchAvailable"] is False
            assert config.json()["reverseGeocodeAvailable"] is False
            assert all(
                value not in config.text
                for value in ("browser-test-key", "js-secret", "web-secret")
            )
        proxy = client.get("/_AMapService/v4/map/styles", params={"jscode": "client-value"})
        assert proxy.status_code == 404
        proxy_poi = client.get("/_AMapService/v3/place/text", params={"keywords": "解放碑"})
        assert proxy_poi.status_code == 404
        assert client.get(f"{API}/places").status_code == 401
        assert client.post(f"{API}/places", json={}).status_code == 401
        assert (
            client.post(
                PARSE, json={"text": "地点：渡口"}, headers={"Origin": WEB_ORIGIN}
            ).status_code
            == 200
        )
        assert client.post(f"{API}/auth/login", json={"password": PASSWORD}).status_code == 401

    monkeypatch.setenv("URBEX_PUBLIC_DEMO", "false")
    with pytest.raises(ValidationError, match="Password login requires"):
        Settings(_env_file=None, **options)


def test_demo_with_owner_session_keeps_server_amap_credentials_disabled(settings):
    settings = settings.model_copy(
        update={
            "public_demo": True,
            "amap_js_key": "browser-test-key",
            "amap_js_security_code": SecretStr("js-secret"),
            "amap_web_service_key": SecretStr("web-secret"),
        }
    )

    def amap(_request):
        pytest.fail("An owner session must not re-enable Amap credentials in public demo mode")

    with TestClient(create_app(settings, map_transport=httpx.MockTransport(amap))) as client:
        client.post(f"{API}/auth/login", json={"password": PASSWORD}).raise_for_status()
        assert client.get("/_AMapService/v3/log/init").status_code == 404
        assert (
            client.get("/_AMapService/v3/place/text", params={"keywords": "解放碑"}).status_code
            == 404
        )
        search = client.get(f"{API}/map/poi", params={"q": "渡口"})
        assert search.status_code == 503 and search.json()["error"]["code"] == "MAP_NOT_CONFIGURED"


def test_mock_supports_demo_sessions_and_password_access_to_fictional_places():
    with mock_app(public_demo=True) as app, TestClient(app) as client:
        assert client.get(f"{API}/auth/session").json() == {"authenticated": True, "demoMode": True}
        assert client.get(f"{API}/map-config").raise_for_status().json()["mode"] == "mock"
        assert client.get(f"{API}/places").status_code == 401
        client.post(f"{API}/auth/login", json={"password": MOCK_PASSWORD}).raise_for_status()
        assert client.get(f"{API}/places").raise_for_status().json()["items"]
