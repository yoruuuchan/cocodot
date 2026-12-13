# SPDX-License-Identifier: AGPL-3.0-only
from fastapi import Request
from starlette.datastructures import Headers, MutableHeaders
from starlette.middleware.cors import CORSMiddleware
from starlette.types import ASGIApp, Receive, Scope, Send

from .auth import COOKIE_NAME, Auth
from .config import GEOJSON_UPLOAD_BYTES, IMAGE_UPLOAD_BYTES, MIB, Settings
from .errors import ApiError, ErrorCode, error_response
from .maps import AMAP_PROXY_PATH, PROXY_ENDPOINTS

API_PREFIX = "/api/v1"
WRITE_METHODS = {"POST", "PATCH", "PUT", "DELETE"}
LINK_PARSE_PATH = f"{API_PREFIX}/links/parse"
APP_GATEWAYS = {f"{API_PREFIX}/feedback", LINK_PARSE_PATH}
SECURITY_HEADERS = {
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Content-Type-Options": "nosniff",
}


async def handle_server_error(_request: Request, _exc: Exception):
    return error_response(
        500,
        ErrorCode.INTERNAL_ERROR,
        "The server could not complete the request",
        headers=SECURITY_HEADERS,
    )


class HttpBoundary:
    def __init__(self, app: ASGIApp, *, settings: Settings, auth: Auth):
        self.app = app
        self.settings = settings
        self.auth = auth
        self.gateway_cors = CORSMiddleware(
            self.handle_http,
            allow_origins=settings.allowed_app_origins,
            allow_methods=("POST",),
            allow_headers=("Content-Type", "X-Requested-With"),
            expose_headers=("Retry-After",),
        )

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = scope["path"]
        proxy_prefix = f"{AMAP_PROXY_PATH}/"
        is_amap_proxy = path == AMAP_PROXY_PATH or path.startswith(proxy_prefix)

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                output = MutableHeaders(scope=message)
                if is_amap_proxy or path.startswith(f"{API_PREFIX}/"):
                    output["Cache-Control"] = "private, no-store"
                output.update(SECURITY_HEADERS)
            await send(message)

        if is_amap_proxy and (
            self.settings.public_demo or path.removeprefix(proxy_prefix) not in PROXY_ENDPOINTS
        ):
            response = error_response(404, ErrorCode.NOT_FOUND, "Unknown Amap SDK path")
            await response(scope, receive, send_with_headers)
        elif path.rstrip("/") in APP_GATEWAYS and scope["method"] in {"POST", "OPTIONS"}:
            await self.gateway_cors(scope, receive, send_with_headers)
        else:
            await self.handle_http(scope, receive, send_with_headers)

    async def handle_http(self, scope: Scope, receive: Receive, send: Send) -> None:
        path = scope["path"].rstrip("/")
        method = scope["method"]
        headers = Headers(scope=scope)
        if path.startswith(f"{API_PREFIX}/") and method in WRITE_METHODS:
            origin = headers.get("origin")
            expected = self.settings.web_origin or f"{scope['scheme']}://{headers.get('host', '')}"
            from_app = (
                method == "POST"
                and path in APP_GATEWAYS
                and origin in self.settings.allowed_app_origins
            )
            missing_parse_origin = path == LINK_PARSE_PATH and (
                not origin or len(headers.getlist("origin")) != 1
            )
            if missing_parse_origin or (origin is not None and origin != expected and not from_app):
                response = error_response(
                    403, ErrorCode.ORIGIN_FORBIDDEN, "Send a valid site or allowed app origin"
                )
                await response(scope, receive, send)
                return

        upload = False
        maximum = MIB
        if method == "POST" and path in {
            f"{API_PREFIX}/backups/validate",
            f"{API_PREFIX}/backups/restore",
        }:
            maximum = self.settings.backup_max_bytes + 128 * 1024
            upload = True
        elif (
            method == "POST"
            and path.startswith(f"{API_PREFIX}/places/")
            and path.endswith("/images")
        ):
            maximum = IMAGE_UPLOAD_BYTES + 128 * 1024
            upload = True
        elif method == "POST" and path == f"{API_PREFIX}/geojson":
            maximum = GEOJSON_UPLOAD_BYTES
            upload = True

        if upload and not self.auth.valid(Request(scope).cookies.get(COOKIE_NAME)):
            response = error_response(
                401, ErrorCode.UNAUTHENTICATED, "Enter the site password to continue"
            )
            await response(scope, receive, send)
            return

        length = headers.get("content-length", "0")
        if (
            method in WRITE_METHODS
            and length.isascii()
            and length.isdecimal()
            and (len(length) > 12 or int(length) > maximum)
        ):
            response = error_response(
                413, ErrorCode.PAYLOAD_TOO_LARGE, "The request exceeds its size limit"
            )
            await response(scope, receive, send)
            return

        received = 0

        async def read():
            nonlocal received
            message = await receive()
            if message["type"] == "http.request" and method in WRITE_METHODS:
                received += len(message.get("body", b""))
                if received > maximum:
                    raise ApiError(
                        413, ErrorCode.PAYLOAD_TOO_LARGE, "The request exceeds its size limit"
                    )
            return message

        await self.app(scope, read, send)
