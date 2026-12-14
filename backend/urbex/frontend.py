# SPDX-License-Identifier: AGPL-3.0-only
from pathlib import Path

from starlette.datastructures import Headers
from starlette.exceptions import HTTPException
from starlette.responses import Response
from starlette.staticfiles import StaticFiles
from starlette.types import Scope

from .maps import AMAP_PROXY_PATH

RESERVED_ROOTS = {"api", AMAP_PROXY_PATH.lstrip("/")}
ASSET_ROOTS = {"assets", "download", "fonts"}
DOWNLOAD_MANIFEST = Path("download/release-manifest.json")


class FrontendFiles(StaticFiles):
    async def get_response(self, path: str, scope: Scope) -> Response:
        requested = Path(path)
        root = requested.parts[0] if requested.parts else ""
        if root in RESERVED_ROOTS or any(part.startswith(".") for part in requested.parts):
            raise HTTPException(status_code=404)

        try:
            response = await super().get_response(path, scope)
        except HTTPException as error:
            if (
                error.status_code != 404
                or root in ASSET_ROOTS
                or requested.suffix
                or "text/html" not in Headers(scope=scope).get("accept", "")
            ):
                raise
            response = await super().get_response("index.html", scope)

        if requested == DOWNLOAD_MANIFEST or response.headers.get("content-type", "").startswith(
            "text/html"
        ):
            response.headers["Cache-Control"] = "no-cache"
        return response
