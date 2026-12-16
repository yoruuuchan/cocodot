# SPDX-License-Identifier: AGPL-3.0-only
import hashlib
import json
import logging
import re
from collections.abc import Sequence
from typing import Protocol
from urllib.parse import urlsplit

import httpx
from pydantic import ValidationError

from .config import Settings
from .coordinates import to_wgs84
from .errors import ApiError, ErrorCode
from .models import AmapSdk, Gcj02, MapConfig, MapLayer, Poi, PoiPage, ReverseGeocode
from .route_models import RouteEstimate, RouteMode

LOGGER = logging.getLogger(__name__)
AMAP_REST = "https://restapi.amap.com"
AMAP_JS = "https://webapi.amap.com"
AMAP_MCP_URL = "https://mcp.amap.com/mcp"
AMAP_PROXY_PATH = "/_AMapService"
AMAP_PROXY_LIMIT = 120
AMAP_PROXY_WINDOW = 60
AMAP_MCP_LIMIT = 30
AMAP_MCP_WINDOW = 60
MCP_ALLOWED_TOOLS = frozenset({"maps_weather", "maps_around_search", "maps_text_search"})
MCP_FORBIDDEN_KEYS = frozenset({"key", "apikey", "api_key", "jscode", "sig"})
PROXY_ENDPOINTS = {
    "v4/map/styles": f"{AMAP_JS}/v4/map/styles",
    "v3/log/init": f"{AMAP_REST}/v3/log/init",
    "v3/direction/transit/integrated": f"{AMAP_REST}/v3/direction/transit/integrated",
    "v3/place/text": f"{AMAP_REST}/v3/place/text",
}
MUNICIPALITIES = {"北京市", "天津市", "上海市", "重庆市"}
QUOTA_CODES = {
    "10003",
    "10004",
    "10010",
    "10014",
    "10015",
    "10019",
    "10020",
    "10021",
    "10029",
    "40000",
    "40002",
}
JSONP_CALLBACK = re.compile(r"[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*")
ROUTING_PATHS = {
    RouteMode.TRANSIT: "/v5/direction/transit/integrated",
    RouteMode.WALKING: "/v5/direction/walking",
    RouteMode.DRIVING: "/v5/direction/driving",
}


class MapProvider(Protocol):
    def configuration(self, duplicate_radius_meters: int) -> MapConfig: ...

    def search(self, query: str, region: str | None, page: int, size: int) -> PoiPage: ...

    def reverse(self, coordinate: Gcj02) -> ReverseGeocode: ...

    def estimate_route(
        self, mode: RouteMode, points: Sequence[Gcj02], cities: dict[str, str | None]
    ) -> RouteEstimate | None: ...


def amap_layer() -> MapLayer:
    return MapLayer(id="amap", name="高德地图", kind="vector", coordinate_system="GCJ02")


def optional_text(value, length: int = 100) -> str | None:
    return (value.strip()[:length] or None) if isinstance(value, str) else None


def area_code(value) -> str | None:
    return value if isinstance(value, str) and re.fullmatch(r"[0-9]{6}", value) else None


def coordinate_text(coordinate: Gcj02) -> str:
    return f"{coordinate.lng:.6f},{coordinate.lat:.6f}"


def nonnegative_int(value) -> int | None:
    text = str(value)
    return int(text) if len(text) <= 12 and text.isascii() and text.isdecimal() else None


def transit_lines(option: dict) -> list[str]:
    names = []
    includes_walk = False
    segments = option.get("segments")
    if not isinstance(segments, list):
        return names
    for segment in segments:
        if not isinstance(segment, dict):
            continue
        walking = segment.get("walking")
        if isinstance(walking, dict) and nonnegative_int(walking.get("distance")):
            includes_walk = True
        bus = segment.get("bus")
        if isinstance(bus, dict):
            lines = bus.get("buslines") or []
            if isinstance(lines, list) and lines and isinstance(lines[0], dict):
                name = optional_text(lines[0].get("name"))
                if name:
                    names.append(name.split("(", 1)[0])
        railway = segment.get("railway")
        if isinstance(railway, dict):
            name = optional_text(railway.get("name"))
            if name:
                names.append(name)
    if includes_walk:
        names.append("步行")
    return list(dict.fromkeys(names))


def parse_route_estimate(data: dict, mode: RouteMode) -> RouteEstimate | None:
    route = data.get("route")
    collection = "transits" if mode == RouteMode.TRANSIT else "paths"
    options = route.get(collection) if isinstance(route, dict) else None
    if options == [] or (options is None and str(data.get("count")) == "0"):
        return None
    if isinstance(options, list):
        for option in options:
            if not isinstance(option, dict):
                continue
            cost = option.get("cost")
            duration = nonnegative_int(
                cost.get("duration") if isinstance(cost, dict) else option.get("duration")
            )
            distance = nonnegative_int(option.get("distance"))
            if duration is not None and distance is not None:
                return RouteEstimate(
                    distance_meters=distance,
                    duration_seconds=duration,
                    transit_lines=transit_lines(option) if mode == RouteMode.TRANSIT else [],
                )
    raise ApiError(502, ErrorCode.MAP_UPSTREAM_ERROR, "Amap returned invalid route estimates")


def is_jsonp_callback(content: bytes, callback: str) -> bool:
    if not JSONP_CALLBACK.fullmatch(callback):
        return False
    prefix = f"{callback}(".encode("ascii")
    script = content.strip().removesuffix(b";").rstrip()
    if not script.startswith(prefix) or not script.endswith(b")"):
        return False
    try:
        return isinstance(json.loads(script[len(prefix) : -1]), (dict, list))
    except (ValueError, RecursionError):
        return False


def parse_poi(item) -> Poi | None:
    if not isinstance(item, dict):
        return None
    provider_id = optional_text(item.get("id"))
    name = optional_text(item.get("name"), 160)
    location = item.get("location")
    if not provider_id or not name or not isinstance(location, str):
        return None
    try:
        lng, lat = map(float, location.split(","))
        coordinate = Gcj02(lng=lng, lat=lat, coordinate_system="GCJ02")
    except (ValueError, ValidationError):
        return None
    return Poi(
        provider_id=provider_id,
        name=name,
        address=optional_text(item.get("address"), 500),
        province=optional_text(item.get("pname")),
        city=optional_text(item.get("cityname")),
        district=optional_text(item.get("adname")),
        adcode=area_code(item.get("adcode")),
        coordinate=to_wgs84(coordinate),
        amap_coordinate=coordinate,
    )


def parse_mcp_payload(response: httpx.Response, *, secrets: Sequence[str]) -> dict:
    """Parse Streamable HTTP MCP JSON or SSE responses while blocking any secret reflection."""
    raw_bytes = response.content
    for secret in secrets:
        if secret and secret.encode("utf-8") in raw_bytes:
            raise ApiError(
                502, ErrorCode.MAP_UPSTREAM_ERROR, "Amap MCP returned an unsafe response"
            )

    content_type = response.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    raw_text = response.text.strip()
    parsed: dict | None = None

    if content_type == "text/event-stream" or raw_text.startswith(("event:", "data:")):
        data_lines: list[str] = []
        candidates: list[dict] = []

        def flush_event() -> None:
            if not data_lines:
                return
            joined = "\n".join(data_lines).strip()
            data_lines.clear()
            if not joined or joined == "[DONE]":
                return
            try:
                obj = json.loads(joined)
            except ValueError:
                return
            if isinstance(obj, dict):
                candidates.append(obj)

        for line in raw_text.splitlines():
            stripped = line.strip()
            if not stripped:
                flush_event()
            elif stripped.startswith("data:"):
                data_lines.append(stripped[5:].lstrip())
        flush_event()

        for item in reversed(candidates):
            if "result" in item or "error" in item:
                parsed = item
                break
        if parsed is None and candidates:
            parsed = candidates[-1]
    else:
        try:
            obj = response.json()
        except ValueError:
            raise ApiError(
                502, ErrorCode.MAP_UPSTREAM_ERROR, "Amap MCP returned invalid JSON"
            ) from None
        if isinstance(obj, dict):
            parsed = obj

    if not isinstance(parsed, dict):
        raise ApiError(
            502, ErrorCode.MAP_UPSTREAM_ERROR, "Amap MCP returned an unexpected response"
        )

    serialized = json.dumps(parsed, ensure_ascii=False)
    for secret in secrets:
        if secret and secret in serialized:
            raise ApiError(
                502, ErrorCode.MAP_UPSTREAM_ERROR, "Amap MCP returned an unsafe response"
            )
    return parsed


def _needs_mcp_initialize(response: httpx.Response, parsed: dict | None) -> bool:
    if response.status_code in {400, 404}:
        body_lower = response.text.lower()
        if any(token in body_lower for token in ("session", "initialize", "mcp-session-id")):
            return True
    if isinstance(parsed, dict) and isinstance(parsed.get("error"), dict):
        msg = str(parsed["error"].get("message", "")).lower()
        if any(token in msg for token in ("session", "initialize", "not initialized")):
            return True
    return False


class AmapProvider:
    def __init__(self, settings: Settings, client: httpx.Client):
        self.settings = settings
        self.client = client

    def configuration(self, duplicate_radius_meters: int) -> MapConfig:
        sdk = None
        if not self.settings.public_demo and self.settings.amap_js_key:
            sdk = AmapSdk(
                key=self.settings.amap_js_key, version="2.0", security_proxy_path=AMAP_PROXY_PATH
            )
        available = not self.settings.public_demo and bool(
            self.settings.amap_web_service_key.get_secret_value()
        )
        return MapConfig(
            mode="live",
            base_map=amap_layer(),
            satellite_layers=[],
            sdk=sdk,
            place_search_available=available,
            reverse_geocode_available=available,
            duplicate_radius_meters=duplicate_radius_meters,
        )

    def _get(self, url: str, *, params, headers=None) -> httpx.Response:
        try:
            response = self.client.get(url, params=params, headers=headers)
        except httpx.TimeoutException:
            raise ApiError(
                504, ErrorCode.MAP_UPSTREAM_TIMEOUT, "Amap did not respond in time"
            ) from None
        except httpx.RequestError:
            raise ApiError(502, ErrorCode.MAP_UPSTREAM_ERROR, "Amap could not be reached") from None
        if response.status_code == 429:
            raise ApiError(
                429, ErrorCode.MAP_QUOTA_EXCEEDED, "Amap quota or frequency limit reached"
            )
        if not response.is_success:
            raise ApiError(502, ErrorCode.MAP_UPSTREAM_ERROR, "Amap rejected the request")
        return response

    def _rest(self, path: str, params: dict[str, str]) -> dict:
        api_key = self.settings.amap_web_service_key.get_secret_value()
        if self.settings.public_demo or not api_key:
            raise ApiError(503, ErrorCode.MAP_NOT_CONFIGURED, "Amap Web Service is not configured")
        params = {**params, "key": api_key, "output": "JSON"}
        private_key = self.settings.amap_web_service_private_key.get_secret_value()
        if private_key:
            signature_text = "&".join(f"{name}={params[name]}" for name in sorted(params))
            params["sig"] = hashlib.md5(
                (signature_text + private_key).encode("utf-8"), usedforsecurity=False
            ).hexdigest()
        try:
            data = self._get(f"{AMAP_REST}{path}", params=params).json()
        except ValueError:
            raise ApiError(
                502, ErrorCode.MAP_UPSTREAM_ERROR, "Amap returned invalid JSON"
            ) from None
        if not isinstance(data, dict):
            raise ApiError(
                502, ErrorCode.MAP_UPSTREAM_ERROR, "Amap returned an unexpected response"
            )
        if str(data.get("status")) != "1":
            code = str(data.get("infocode"))
            LOGGER.warning(
                "Amap request failed with code %s", code if code.isdecimal() else "unknown"
            )
            if code in QUOTA_CODES:
                raise ApiError(
                    429, ErrorCode.MAP_QUOTA_EXCEEDED, "Amap quota or frequency limit reached"
                )
            raise ApiError(502, ErrorCode.MAP_UPSTREAM_ERROR, "Amap rejected the request")
        return data

    def search(self, query: str, region: str | None, page: int, size: int) -> PoiPage:
        params = {"keywords": query, "page_size": str(size), "page_num": str(page)}
        if region:
            params["region"] = region
        results = self._rest("/v5/place/text", params).get("pois")
        if not isinstance(results, list):
            raise ApiError(502, ErrorCode.MAP_UPSTREAM_ERROR, "Amap returned invalid POI results")
        items = [poi for item in results if (poi := parse_poi(item)) is not None]
        return PoiPage(
            items=items, page=page, page_size=size, has_more=page < 100 and len(results) == size
        )

    def _reverse_result(self, coordinate: Gcj02) -> tuple[dict, dict]:
        data = self._rest(
            "/v3/geocode/regeo",
            {"location": coordinate_text(coordinate), "extensions": "base"},
        )
        result = data.get("regeocode")
        if not isinstance(result, dict):
            result = {}
        area = result.get("addressComponent")
        return result, area if isinstance(area, dict) else {}

    def reverse(self, coordinate: Gcj02) -> ReverseGeocode:
        result, area = self._reverse_result(coordinate)
        province = optional_text(area.get("province"))
        city = optional_text(area.get("city"))
        if not city and province in MUNICIPALITIES:
            city = province
        return ReverseGeocode(
            address=optional_text(result.get("formatted_address"), 500),
            province=province,
            city=city,
            district=optional_text(area.get("district")),
            adcode=area_code(area.get("adcode")),
        )

    def estimate_route(
        self, mode: RouteMode, points: Sequence[Gcj02], cities: dict[str, str | None]
    ) -> RouteEstimate | None:
        coordinates = [coordinate_text(point) for point in points]
        origin, destination = coordinates[0], coordinates[-1]
        if all(point == origin for point in coordinates):
            return RouteEstimate(duration_seconds=0, distance_meters=0, transit_lines=[])

        params = {"origin": origin, "destination": destination, "show_fields": "cost"}
        if mode == RouteMode.TRANSIT:
            for param, point in (("city1", points[0]), ("city2", points[-1])):
                location = coordinate_text(point)
                if location not in cities:
                    _, area = self._reverse_result(point)
                    value = area.get("citycode")
                    cities[location] = (
                        value
                        if isinstance(value, str) and re.fullmatch(r"[0-9]{3,6}", value)
                        else None
                    )
                city = cities[location]
                if city is None:
                    raise ApiError(
                        422, ErrorCode.ROUTE_POINT_UNAVAILABLE, "Amap could not identify the city"
                    )
                params[param] = city
            params["show_fields"] = "cost,route"
            params["alternative_route"] = "1"
        elif len(coordinates) > 2:
            params["waypoints"] = ";".join(coordinates[1:-1])
        return parse_route_estimate(self._rest(ROUTING_PATHS[mode], params), mode)

    def proxy(
        self, path: str, params: Sequence[tuple[str, str]], referer: str | None
    ) -> httpx.Response:
        upstream = PROXY_ENDPOINTS.get(path)
        if self.settings.public_demo or upstream is None:
            raise ApiError(404, ErrorCode.NOT_FOUND, "Unknown Amap SDK path")
        key = self.settings.amap_js_key
        if not key:
            raise ApiError(503, ErrorCode.MAP_NOT_CONFIGURED, "Amap JS API is not configured")
        security_code = self.settings.amap_js_security_code.get_secret_value()
        clean = [
            (name, value) for name, value in params if name.lower() not in {"key", "jscode", "sig"}
        ]
        clean.extend([("key", key), ("jscode", security_code)])
        headers = {}
        if referer:
            url = urlsplit(referer)
            if url.scheme in {"http", "https"} and url.hostname and url.username is None:
                headers["Referer"] = f"{url.scheme}://{url.netloc}/"
        response = self._get(upstream, params=clean, headers=headers)
        if security_code and security_code.encode() in response.content:
            raise ApiError(502, ErrorCode.MAP_UPSTREAM_ERROR, "Amap returned an unsafe response")
        callback = next((value for name, value in clean if name == "callback"), None)
        if callback and is_jsonp_callback(response.content, callback):
            response.headers["content-type"] = "application/javascript"
        return response

    def _post_mcp(
        self,
        api_key: str,
        body: dict,
        *,
        session_id: str | None = None,
    ) -> httpx.Response:
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }
        if session_id:
            headers["Mcp-Session-Id"] = session_id
        try:
            response = self.client.post(
                AMAP_MCP_URL,
                params={"key": api_key},
                headers=headers,
                json=body,
            )
        except httpx.TimeoutException:
            raise ApiError(
                504, ErrorCode.MAP_UPSTREAM_TIMEOUT, "Amap MCP did not respond in time"
            ) from None
        except httpx.RequestError:
            raise ApiError(
                502, ErrorCode.MAP_UPSTREAM_ERROR, "Amap MCP could not be reached"
            ) from None
        if response.status_code == 429:
            raise ApiError(
                429, ErrorCode.MAP_QUOTA_EXCEEDED, "Amap quota or frequency limit reached"
            )
        return response

    def mcp_call(self, payload: dict) -> dict:
        """
        Controlled stateless passthrough to AMap Streamable HTTP MCP.

        COMPLIANCE BOUNDARY (AMap Terms of Service §3.5 / §7.3):
        Zero caching and zero disk persistence. Only allowlisted read-only tools are forwarded,
        using the server-side `amap_web_service_key` exclusively.
        """
        if self.settings.public_demo:
            raise ApiError(
                404, ErrorCode.NOT_FOUND, "Amap MCP proxy is disabled in public demo mode"
            )
        api_key = self.settings.amap_web_service_key.get_secret_value().strip()
        if not api_key:
            raise ApiError(503, ErrorCode.MAP_NOT_CONFIGURED, "Amap Web Service is not configured")

        if not isinstance(payload, dict):
            raise ApiError(400, ErrorCode.REQUEST_ERROR, "MCP payload must be a JSON object")
        if any(str(k).lower() in MCP_FORBIDDEN_KEYS for k in payload):
            raise ApiError(
                400, ErrorCode.REQUEST_ERROR, "Client-supplied Amap keys are not allowed"
            )

        jsonrpc = payload.get("jsonrpc", "2.0")
        if jsonrpc != "2.0":
            raise ApiError(400, ErrorCode.REQUEST_ERROR, "Only JSON-RPC 2.0 is supported")

        method = payload.get("method")
        if method != "tools/call":
            raise ApiError(400, ErrorCode.REQUEST_ERROR, "Only MCP method tools/call is allowed")

        params = payload.get("params")
        if not isinstance(params, dict):
            raise ApiError(400, ErrorCode.REQUEST_ERROR, "MCP params must be an object")
        if any(str(k).lower() in MCP_FORBIDDEN_KEYS for k in params):
            raise ApiError(
                400, ErrorCode.REQUEST_ERROR, "Client-supplied Amap keys are not allowed"
            )

        tool_name = params.get("name")
        if not isinstance(tool_name, str) or tool_name not in MCP_ALLOWED_TOOLS:
            raise ApiError(
                400,
                ErrorCode.REQUEST_ERROR,
                "Requested MCP tool is not allowlisted",
            )

        raw_arguments = params.get("arguments")
        if raw_arguments is None:
            arguments: dict = {}
        elif isinstance(raw_arguments, dict):
            if any(str(k).lower() in MCP_FORBIDDEN_KEYS for k in raw_arguments):
                raise ApiError(
                    400, ErrorCode.REQUEST_ERROR, "Client-supplied Amap keys are not allowed"
                )
            arguments = dict(raw_arguments)
        else:
            raise ApiError(400, ErrorCode.REQUEST_ERROR, "MCP tool arguments must be an object")

        request_id = payload.get("id", 1)
        if not isinstance(request_id, (str, int)) or isinstance(request_id, bool):
            request_id = 1

        rpc_body = {
            "jsonrpc": "2.0",
            "id": request_id,
            "method": "tools/call",
            "params": {"name": tool_name, "arguments": arguments},
        }
        secrets = (
            api_key,
            self.settings.amap_web_service_private_key.get_secret_value().strip(),
            self.settings.amap_js_security_code.get_secret_value().strip(),
        )

        response = self._post_mcp(api_key, rpc_body)
        parsed: dict | None = None
        if response.is_success:
            parsed = parse_mcp_payload(response, secrets=secrets)

        if _needs_mcp_initialize(response, parsed):
            init_body = {
                "jsonrpc": "2.0",
                "id": "init",
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-03-26",
                    "capabilities": {},
                    "clientInfo": {"name": "cocodot", "version": "1.3.1"},
                },
            }
            init_resp = self._post_mcp(api_key, init_body)
            if not init_resp.is_success:
                raise ApiError(502, ErrorCode.MAP_UPSTREAM_ERROR, "Amap MCP initialization failed")
            session_id = init_resp.headers.get("mcp-session-id")
            response = self._post_mcp(api_key, rpc_body, session_id=session_id)
            if not response.is_success:
                raise ApiError(502, ErrorCode.MAP_UPSTREAM_ERROR, "Amap MCP rejected the request")
            parsed = parse_mcp_payload(response, secrets=secrets)
        elif not response.is_success:
            raise ApiError(502, ErrorCode.MAP_UPSTREAM_ERROR, "Amap MCP rejected the request")

        assert parsed is not None
        return parsed
