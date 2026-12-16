# SPDX-License-Identifier: AGPL-3.0-only
import json

import httpx
import pytest
from conftest import API, PASSWORD
from fastapi.testclient import TestClient
from pydantic import SecretStr
from urbex import rate_limit
from urbex.app import create_app
from urbex.maps import AMAP_MCP_LIMIT, AMAP_MCP_WINDOW


def login(client: TestClient) -> None:
    client.post(f"{API}/auth/login", json={"password": PASSWORD}).raise_for_status()


def test_maps_mcp_requires_session_and_blocks_public_demo(settings):
    demo_settings = settings.model_copy(
        update={
            "public_demo": True,
            "amap_web_service_key": SecretStr("server-mcp-secret"),
        }
    )

    def fail_upstream(_request):
        pytest.fail("Upstream Amap MCP must never be called for unauthenticated or demo requests")

    with TestClient(create_app(settings, map_transport=httpx.MockTransport(fail_upstream))) as c:
        unauth = c.post(
            f"{API}/maps/mcp",
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": "maps_weather", "arguments": {"city": "重庆"}},
            },
        )
        assert unauth.status_code == 401
        assert unauth.json()["error"]["code"] == "UNAUTHENTICATED"

    with TestClient(
        create_app(demo_settings, map_transport=httpx.MockTransport(fail_upstream))
    ) as demo_client:
        denied = demo_client.post(
            f"{API}/maps/mcp",
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": "maps_weather", "arguments": {"city": "重庆"}},
            },
        )
        assert denied.status_code == 404
        assert "server-mcp-secret" not in denied.text


def test_maps_mcp_allowlist_and_key_rejection(settings):
    configured = settings.model_copy(
        update={"amap_web_service_key": SecretStr("server-mcp-secret")}
    )

    def fail_upstream(_request):
        pytest.fail("Disallowed methods/tools/client keys must be blocked before calling Amap")

    with TestClient(
        create_app(configured, map_transport=httpx.MockTransport(fail_upstream))
    ) as client:
        login(client)
        bad_payloads = [
            {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}},
            {
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {"name": "maps_regeocode", "arguments": {"location": "106.5,29.5"}},
            },
            {
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "key": "client-forged-key",
                "params": {"name": "maps_weather", "arguments": {"city": "重庆"}},
            },
            {
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {
                    "name": "maps_weather",
                    "arguments": {"city": "重庆", "key": "client-forged-key"},
                },
            },
        ]
        for payload in bad_payloads:
            res = client.post(f"{API}/maps/mcp", json=payload)
            assert res.status_code == 400
            assert "server-mcp-secret" not in res.text


def test_maps_mcp_returns_503_when_web_service_key_not_configured(settings):
    with TestClient(create_app(settings)) as client:
        login(client)
        res = client.post(
            f"{API}/maps/mcp",
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": "maps_weather", "arguments": {"city": "重庆"}},
            },
        )
        assert res.status_code == 503
        assert res.json()["error"]["code"] == "MAP_NOT_CONFIGURED"


def test_maps_mcp_passthrough_json_sse_handshake_and_secret_scrub(settings):
    configured = settings.model_copy(
        update={"amap_web_service_key": SecretStr("server-mcp-secret-token")}
    )
    calls: list[dict] = []

    def reply(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "mcp.amap.com"
        assert request.url.path == "/mcp"
        assert request.url.params.get("key") == "server-mcp-secret-token"
        body = json.loads(request.content.decode("utf-8"))
        calls.append(
            {"method": body.get("method"), "session": request.headers.get("mcp-session-id")}
        )

        if body.get("method") == "initialize":
            return httpx.Response(
                200,
                headers={"Mcp-Session-Id": "srv-session-42", "Content-Type": "application/json"},
                json={
                    "jsonrpc": "2.0",
                    "id": body["id"],
                    "result": {"protocolVersion": "2025-03-26"},
                },
            )

        tool = body["params"]["name"]
        args = body["params"]["arguments"]

        if tool == "maps_weather":
            if request.headers.get("mcp-session-id") != "srv-session-42":
                return httpx.Response(
                    400, json={"error": {"message": "Session initialize required"}}
                )
            sse_data = json.dumps(
                {
                    "jsonrpc": "2.0",
                    "id": body["id"],
                    "result": {
                        "content": [
                            {
                                "type": "text",
                                "text": json.dumps(
                                    {"city": "重庆市", "weather": "多云"}, ensure_ascii=False
                                ),
                            }
                        ]
                    },
                },
                ensure_ascii=False,
            )
            return httpx.Response(
                200,
                headers={"Content-Type": "text/event-stream"},
                content=f"event: message\ndata: {sse_data}\n\n".encode("utf-8"),
            )

        if tool == "maps_text_search" and args.get("keywords") == "echo-secret":
            return httpx.Response(
                200,
                json={
                    "jsonrpc": "2.0",
                    "id": body["id"],
                    "result": {
                        "content": [{"type": "text", "text": "leaked server-mcp-secret-token"}]
                    },
                },
            )

        return httpx.Response(
            200,
            json={
                "jsonrpc": "2.0",
                "id": body["id"],
                "result": {"content": [{"type": "text", "text": json.dumps({"pois": []})}]},
            },
        )

    with TestClient(create_app(configured, map_transport=httpx.MockTransport(reply))) as client:
        login(client)

        # 1) Handshake + SSE response
        weather = client.post(
            f"{API}/maps/mcp?key=ignored-client-key",
            json={
                "jsonrpc": "2.0",
                "id": 7,
                "method": "tools/call",
                "params": {"name": "maps_weather", "arguments": {"city": "重庆"}},
            },
        )
        assert weather.status_code == 200
        assert weather.headers["cache-control"] == "private, no-store"
        assert weather.json()["id"] == 7
        weather_payload = json.loads(weather.json()["result"]["content"][0]["text"])
        assert weather_payload["city"] == "重庆市"
        assert "server-mcp-secret-token" not in weather.text
        assert [c["method"] for c in calls] == ["tools/call", "initialize", "tools/call"]

        # 2) Around search direct JSON
        around = client.post(
            f"{API}/maps/mcp",
            json={
                "jsonrpc": "2.0",
                "id": 8,
                "method": "tools/call",
                "params": {
                    "name": "maps_around_search",
                    "arguments": {"location": "106.57,29.55", "keywords": "咖啡", "radius": "1500"},
                },
            },
        )
        assert around.status_code == 200
        assert around.json()["id"] == 8

        # 3) Reflected server key must be blocked with 502
        leaked = client.post(
            f"{API}/maps/mcp",
            json={
                "jsonrpc": "2.0",
                "id": 9,
                "method": "tools/call",
                "params": {"name": "maps_text_search", "arguments": {"keywords": "echo-secret"}},
            },
        )
        assert leaked.status_code == 502
        assert "server-mcp-secret-token" not in leaked.text


def test_maps_mcp_is_rate_limited_per_ip(settings, monkeypatch):
    configured = settings.model_copy(
        update={"amap_web_service_key": SecretStr("server-mcp-secret")}
    )
    monkeypatch.setattr(rate_limit, "monotonic", lambda: 2000.0)

    def reply(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        return httpx.Response(
            200,
            json={"jsonrpc": "2.0", "id": body["id"], "result": {"content": []}},
        )

    app = create_app(configured, map_transport=httpx.MockTransport(reply))
    payload = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {"name": "maps_weather", "arguments": {"city": "重庆"}},
    }
    with TestClient(app, client=("198.51.100.30", 5000)) as client:
        login(client)
        for _ in range(AMAP_MCP_LIMIT):
            assert client.post(f"{API}/maps/mcp", json=payload).status_code == 200
        blocked = client.post(f"{API}/maps/mcp", json=payload)
        assert blocked.status_code == 429
        assert blocked.json()["error"]["code"] == "MAP_QUOTA_EXCEEDED"
        assert blocked.headers["Retry-After"] == str(AMAP_MCP_WINDOW)
