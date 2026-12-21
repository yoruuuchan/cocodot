# SPDX-License-Identifier: AGPL-3.0-only
from fastapi.responses import JSONResponse


class RelayError(Exception):
    def __init__(
        self,
        status: int,
        code: str,
        message: str,
        *,
        path: str | None = None,
        headers: dict[str, str] | None = None,
    ):
        super().__init__(message)
        self.status = status
        self.code = code
        self.fields = [{"path": path, "message": message}] if path is not None else []
        self.headers = headers

    def response(self) -> JSONResponse:
        return JSONResponse(
            {"error": {"code": self.code, "message": str(self), "fields": self.fields}},
            status_code=self.status,
            headers=self.headers,
        )


def invalid_field(path: str, message: str) -> RelayError:
    return RelayError(422, "VALIDATION_ERROR", message, path=path)


def unauthenticated() -> RelayError:
    return RelayError(
        401,
        "UNAUTHENTICATED",
        "Send a valid relay bearer token.",
        headers={"WWW-Authenticate": "Bearer"},
    )
