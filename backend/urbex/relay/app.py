# SPDX-License-Identifier: AGPL-3.0-only
import logging
import os
import re
from collections.abc import Callable
from contextlib import asynccontextmanager
from hashlib import sha256
from ipaddress import ip_address
from pathlib import Path
from time import time
from urllib.parse import urlsplit

import anyio
from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers, MutableHeaders
from starlette.exceptions import HTTPException
from starlette.middleware.cors import CORSMiddleware
from starlette.requests import ClientDisconnect
from starlette.types import ASGIApp, Receive, Scope, Send

from .errors import RelayError, invalid_field
from .store import Credential, RelayStore, digest_secret
from .validation import (
    BEARER_TOKEN,
    MAX_BATCH_BYTES,
    MAX_PAIR_BYTES,
    UUID_TEXT,
    canonical_json,
    decode_json,
    is_http_url,
    read_idempotency_key,
    read_pair_code,
    validate_batch,
)

LOGGER = logging.getLogger(__name__)
PUBLIC_FILES = Path(__file__).with_name("public")
SCHEMA_PATH = "/schemas/draft-exchange-v1.schema.json"
GUIDE_PATH = "/agent-guide.md"
SUBMIT_PATH = "/v1/draft-batches"
CLEANUP_INTERVAL = 60
HEADER_NAME = re.compile(r"[A-Za-z0-9-]+", re.A)
HTTP_LOOPBACK_HOST = re.compile(r"(localhost|[0-9.]+|\[[0-9a-f:.]+\])(?::[0-9]{1,5})?", re.I | re.A)
RESPONSE_HEADERS = {
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
}


def default_data_dir() -> Path:
    return Path(os.getenv("COCODOT_RELAY_DATA_DIR") or "data/draft-relay")


def configured_origins(origins: tuple[str, ...] | None) -> tuple[str, ...]:
    if origins is None:
        value = os.getenv("COCODOT_RELAY_ALLOWED_ORIGINS", "")
        origins = tuple(origin for item in value.split(",") if (origin := item.strip()))
    for origin in origins:
        if not is_http_url(origin) or "*" in origin:
            raise ValueError("Set explicit HTTP(S) relay origins.")
        url = urlsplit(origin)
        if origin != f"{url.scheme}://{url.netloc}":
            raise ValueError("Use relay origins without paths, trailing slashes, or query strings.")
    return origins


def is_loopback(value: str) -> bool:
    try:
        return ip_address(value).is_loopback
    except ValueError:
        return False


def is_loopback_host(value: str) -> bool:
    match = HTTP_LOOPBACK_HOST.fullmatch(value)
    return bool(match and (match[1].lower() == "localhost" or is_loopback(match[1].strip("[]"))))


class RelayBoundary:
    def __init__(self, app: ASGIApp, *, origins: tuple[str, ...]):
        self.app = app
        self.origins = origins

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        started = False

        async def send_with_headers(message):
            nonlocal started
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message).update(RESPONSE_HEADERS)
                started = True
            await send(message)

        headers = Headers(scope=scope)
        client = scope.get("client")
        hosts = headers.getlist("host")
        origins = headers.getlist("origin")
        if scope["scheme"] != "https" and not (
            scope["scheme"] == "http"
            and client
            and is_loopback(client[0])
            and len(hosts) == 1
            and is_loopback_host(hosts[0])
        ):
            response = RelayError(403, "HTTPS_REQUIRED", "Use HTTPS or loopback HTTP.").response()
            await response(scope, receive, send_with_headers)
            return
        if (
            scope["path"].startswith("/v1/")
            and origins
            and (len(origins) != 1 or origins[0] not in self.origins)
        ):
            response = RelayError(403, "ORIGIN_FORBIDDEN", "This browser origin is not allowed.")
            await response.response()(scope, receive, send_with_headers)
            return

        try:
            await self.app(scope, receive, send_with_headers)
        except Exception as error:
            if started:
                raise
            LOGGER.error("Relay request failed (%s).", type(error).__name__)
            response = RelayError(
                500, "INTERNAL_ERROR", "The relay could not complete the request."
            )
            if len(origins) == 1 and origins[0] in self.origins:
                response.headers = {"Access-Control-Allow-Origin": origins[0], "Vary": "Origin"}
            await response.response()(scope, receive, send_with_headers)


async def read_json(request: Request, maximum: int):
    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    encoding = request.headers.get("content-encoding", "identity").strip().lower()
    if content_type != "application/json" or encoding != "identity":
        raise RelayError(415, "UNSUPPORTED_MEDIA_TYPE", "Send uncompressed application/json.")
    length = request.headers.get("content-length", "")
    if length:
        if not length.isascii() or not length.isdecimal():
            raise RelayError(400, "INVALID_CONTENT_LENGTH", "Use a valid Content-Length.")
        length = length.lstrip("0") or "0"
        if len(length) > len(str(maximum)) or int(length) > maximum:
            raise RelayError(413, "PAYLOAD_TOO_LARGE", "The request exceeds its size limit.")

    body = bytearray()
    try:
        async for chunk in request.stream():
            if len(body) + len(chunk) > maximum:
                raise RelayError(413, "PAYLOAD_TOO_LARGE", "The request exceeds its size limit.")
            body.extend(chunk)
    except ClientDisconnect:
        raise RelayError(400, "INCOMPLETE_BODY", "The request body was interrupted.") from None
    return decode_json(body)


def configured_client_ip_header(header: str | None) -> str | None:
    if header is None:
        header = os.getenv("COCODOT_RELAY_CLIENT_IP_HEADER", "").strip()
    else:
        header = header.strip()
    if not header:
        return None
    if not HEADER_NAME.fullmatch(header):
        raise ValueError("Use an ASCII HTTP header name for client IP forwarding.")
    return header.lower()


def peer_key(request: Request, client_ip_header: str | None = None) -> str:
    peer = request.client.host if request.client else "unknown"
    if client_ip_header and is_loopback(peer):
        values = request.headers.getlist(client_ip_header)
        if len(values) == 1:
            try:
                peer = str(ip_address(values[0].strip()))
            except ValueError:
                pass
    return digest_secret(peer).hex()


def authorize(
    store: RelayStore,
    request: Request,
    role: str,
    client_ip_header: str | None = None,
) -> Credential:
    headers = request.headers.getlist("authorization")
    parts = headers[0].split() if len(headers) == 1 else []
    token = (
        parts[1]
        if len(parts) == 2 and parts[0].lower() == "bearer" and BEARER_TOKEN.fullmatch(parts[1])
        else None
    )
    return store.authorize(token, role, peer_key(request, client_ip_header))


def save_batch(store: RelayStore, sender: Credential, key: str, value) -> tuple[dict, bool]:
    payload = validate_batch(value)
    canonical = canonical_json({"formatVersion": 1, "items": value["items"]})
    return store.submit(
        sender,
        key,
        canonical_json(payload),
        sha256(canonical).digest(),
        len(payload["items"]),
    )


def create_app(
    data_dir: Path | None = None,
    *,
    allowed_origins: tuple[str, ...] | None = None,
    client_ip_header: str | None = None,
    clock: Callable[[], float] = time,
) -> FastAPI:
    origins = configured_origins(allowed_origins)
    trusted_ip_header = configured_client_ip_header(client_ip_header)
    store = RelayStore(data_dir or default_data_dir(), clock=clock)

    async def clean_expired() -> None:
        while True:
            await anyio.sleep(CLEANUP_INTERVAL)
            try:
                await run_in_threadpool(store.prune)
            except Exception as error:
                LOGGER.error("Relay cleanup failed (%s).", type(error).__name__)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        await run_in_threadpool(store.initialize)
        await run_in_threadpool(store.prune)
        async with anyio.create_task_group() as tasks:
            tasks.start_soon(clean_expired)
            try:
                yield
            finally:
                tasks.cancel_scope.cancel()

    app = FastAPI(
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        redirect_slashes=False,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_methods=["GET", "POST"],
        allow_headers=["Authorization", "Content-Type", "Idempotency-Key"],
        expose_headers=["Retry-After"],
    )
    app.add_middleware(RelayBoundary, origins=origins)

    @app.exception_handler(RelayError)
    async def handle_relay_error(_request: Request, error: RelayError) -> JSONResponse:
        return error.response()

    @app.exception_handler(HTTPException)
    async def handle_http_error(_request: Request, error: HTTPException) -> JSONResponse:
        code = {404: "NOT_FOUND", 405: "METHOD_NOT_ALLOWED"}.get(error.status_code, "REQUEST_ERROR")
        return RelayError(
            error.status_code, code, str(error.detail), headers=error.headers
        ).response()

    @app.get("/cocodot.json")
    def discovery() -> dict:
        return {
            "formatVersion": 1,
            "schema": SCHEMA_PATH,
            "guide": GUIDE_PATH,
            "submit": SUBMIT_PATH,
            "maxPayloadBytes": MAX_BATCH_BYTES,
        }

    @app.get(SCHEMA_PATH)
    def schema() -> Response:
        return Response(
            (PUBLIC_FILES / "draft-exchange-v1.schema.json").read_bytes(),
            media_type="application/schema+json",
        )

    @app.get(GUIDE_PATH)
    def guide() -> Response:
        return Response((PUBLIC_FILES / "agent-guide.md").read_bytes(), media_type="text/markdown")

    @app.post("/v1/pair")
    async def pair(request: Request) -> JSONResponse:
        await run_in_threadpool(store.check_pair_rate, peer_key(request, trusted_ip_header))
        code = read_pair_code(await read_json(request, MAX_PAIR_BYTES))
        token = await run_in_threadpool(store.pair, code)
        return JSONResponse({"receiverToken": token})

    @app.post(SUBMIT_PATH)
    async def submit(request: Request) -> JSONResponse:
        sender = await run_in_threadpool(authorize, store, request, "sender", trusted_ip_header)
        key = read_idempotency_key(request.headers.getlist("idempotency-key"))
        value = await read_json(request, MAX_BATCH_BYTES)
        result, created = await run_in_threadpool(save_batch, store, sender, key, value)
        return JSONResponse(result, status_code=201 if created else 200)

    @app.get("/v1/inbox")
    def inbox(request: Request) -> dict:
        receiver = authorize(store, request, "receiver", trusted_ip_header)
        return {"batches": store.inbox(receiver)}

    @app.post("/v1/draft-batches/{batch_id}/ack", status_code=204)
    def acknowledge(request: Request, batch_id: str) -> Response:
        receiver = authorize(store, request, "receiver", trusted_ip_header)
        if not UUID_TEXT.fullmatch(batch_id):
            raise invalid_field("batchId", "Use a batch UUID.")
        store.acknowledge(receiver, batch_id.lower())
        return Response(status_code=204)

    return app
