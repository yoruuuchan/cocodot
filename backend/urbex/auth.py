# SPDX-License-Identifier: AGPL-3.0-only
import hmac
import math
from collections import OrderedDict
from hashlib import sha256
from threading import Lock
from time import monotonic
from typing import Annotated

from fastapi import Request, Response, Security
from fastapi.security import APIKeyCookie
from itsdangerous import BadSignature, URLSafeTimedSerializer

from .config import Settings
from .errors import ApiError, ErrorCode

COOKIE_NAME = "urbex_session"
SESSION_SECONDS = 30 * 24 * 60 * 60
LOGIN_ATTEMPTS = 8
LOGIN_WINDOW = 60
cookie_scheme = APIKeyCookie(name=COOKIE_NAME, auto_error=False, scheme_name="SiteSession")


class Auth:
    def __init__(self, settings: Settings):
        self._secure = settings.cookie_secure
        self._password = settings.site_password.get_secret_value().encode()
        secret = settings.session_secret.get_secret_value().encode()
        self._version = hmac.new(secret, self._password, sha256).hexdigest()
        self._signer = (
            URLSafeTimedSerializer(secret, salt="urbex-site-session-v1") if secret else None
        )
        self._failures: OrderedDict[str, tuple[float, int]] = OrderedDict()
        self._lock = Lock()

    def valid(self, token: str | None) -> bool:
        if not token or self._signer is None:
            return False
        try:
            version = self._signer.loads(token, max_age=SESSION_SECONDS)
        except BadSignature:
            return False
        return isinstance(version, str) and hmac.compare_digest(version, self._version)

    def login(self, supplied: str, address: str, response: Response) -> None:
        if self._signer is None:
            raise ApiError(401, ErrorCode.INVALID_PASSWORD, "Password login is unavailable")
        with self._lock:
            timestamp = monotonic()
            started, attempts = self._failures.get(address, (timestamp, 0))
            if timestamp - started >= LOGIN_WINDOW:
                started, attempts = timestamp, 0
            if attempts >= LOGIN_ATTEMPTS:
                wait = math.ceil(started + LOGIN_WINDOW - timestamp)
                raise ApiError(
                    429,
                    ErrorCode.LOGIN_RATE_LIMITED,
                    "Try again in a minute",
                    headers={"Retry-After": str(wait)},
                )
            if not hmac.compare_digest(supplied.encode(), self._password):
                self._failures[address] = (started, attempts + 1)
                self._failures.move_to_end(address)
                if len(self._failures) > 4096:
                    self._failures.popitem(last=False)
                raise ApiError(401, ErrorCode.INVALID_PASSWORD, "The site password is incorrect")
            self._failures.pop(address, None)
        response.set_cookie(
            COOKIE_NAME,
            self._signer.dumps(self._version),
            max_age=SESSION_SECONDS,
            httponly=True,
            secure=self._secure,
            samesite="strict",
            path="/",
        )

    def logout(self, response: Response) -> None:
        response.delete_cookie(
            COOKIE_NAME, path="/", httponly=True, secure=self._secure, samesite="strict"
        )


def require_session(
    request: Request, token: Annotated[str | None, Security(cookie_scheme)]
) -> None:
    if not request.app.state.auth.valid(token):
        raise ApiError(401, ErrorCode.UNAUTHENTICATED, "Enter the site password to continue")
