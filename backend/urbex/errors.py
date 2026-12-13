# SPDX-License-Identifier: AGPL-3.0-only
from enum import StrEnum

from fastapi import HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import Field
from starlette.exceptions import HTTPException as StarletteHTTPException

from .models import Model


class ErrorCode(StrEnum):
    VALIDATION_ERROR = "VALIDATION_ERROR"
    UNAUTHENTICATED = "UNAUTHENTICATED"
    INVALID_PASSWORD = "INVALID_PASSWORD"
    LOGIN_RATE_LIMITED = "LOGIN_RATE_LIMITED"
    FEEDBACK_RATE_LIMITED = "FEEDBACK_RATE_LIMITED"
    LINK_PARSE_RATE_LIMITED = "LINK_PARSE_RATE_LIMITED"
    ORIGIN_FORBIDDEN = "ORIGIN_FORBIDDEN"
    NOT_FOUND = "NOT_FOUND"
    IMAGE_LIMIT_REACHED = "IMAGE_LIMIT_REACHED"
    INVALID_IMAGE = "INVALID_IMAGE"
    HEIC_NOT_SUPPORTED = "HEIC_NOT_SUPPORTED"
    PAYLOAD_TOO_LARGE = "PAYLOAD_TOO_LARGE"
    INVALID_BACKUP = "INVALID_BACKUP"
    BACKUP_VERSION_UNSUPPORTED = "BACKUP_VERSION_UNSUPPORTED"
    BACKUP_MISMATCH = "BACKUP_MISMATCH"
    MAP_NOT_CONFIGURED = "MAP_NOT_CONFIGURED"
    MAP_UPSTREAM_ERROR = "MAP_UPSTREAM_ERROR"
    MAP_QUOTA_EXCEEDED = "MAP_QUOTA_EXCEEDED"
    MAP_UPSTREAM_TIMEOUT = "MAP_UPSTREAM_TIMEOUT"
    ROUTE_NO_RESULT = "ROUTE_NO_RESULT"
    ROUTE_POINT_UNAVAILABLE = "ROUTE_POINT_UNAVAILABLE"
    METHOD_NOT_ALLOWED = "METHOD_NOT_ALLOWED"
    REQUEST_ERROR = "REQUEST_ERROR"
    INTERNAL_ERROR = "INTERNAL_ERROR"


class ErrorField(Model):
    path: str
    message: str


class ErrorDetail(Model):
    code: ErrorCode
    message: str
    fields: list[ErrorField] = Field(default_factory=list)


class ErrorResponse(Model):
    error: ErrorDetail


class ApiError(HTTPException):
    def __init__(self, status: int, code: ErrorCode, message: str, *, headers=None):
        super().__init__(status, detail=message, headers=headers)
        self.code = code


def error_response(status: int, code: ErrorCode, message: str, *, fields=None, headers=None):
    detail = ErrorDetail(code=code, message=message, fields=fields or [])
    return JSONResponse(
        ErrorResponse(error=detail).model_dump(mode="json", by_alias=True),
        status_code=status,
        headers={"Cache-Control": "no-store", **(headers or {})},
    )


async def handle_http_error(_request: Request, exc: StarletteHTTPException):
    codes = {404: ErrorCode.NOT_FOUND, 405: ErrorCode.METHOD_NOT_ALLOWED}
    code = (
        exc.code
        if isinstance(exc, ApiError)
        else codes.get(exc.status_code, ErrorCode.REQUEST_ERROR)
    )
    return error_response(exc.status_code, code, str(exc.detail), headers=exc.headers)


async def handle_validation_error(_request: Request, exc: RequestValidationError):
    fields = [
        ErrorField(path=".".join(map(str, item["loc"])), message=item["msg"])
        for item in exc.errors()
    ]
    return error_response(
        422, ErrorCode.VALIDATION_ERROR, "Check the request fields", fields=fields
    )


def responses(*statuses: tuple[int, str]) -> dict:
    return {
        status: {"description": description, "model": ErrorResponse}
        for status, description in statuses
    }


VALIDATION = (422, "The request contains invalid fields")
ORIGIN = (403, "The browser origin is not allowed to write to this site")
TOO_LARGE = (413, "The request exceeds its size limit")
MISSING_PLACE = (404, "The place does not exist or is deleted")
