# SPDX-License-Identifier: AGPL-3.0-only
import asyncio
import logging
import math
import re
from datetime import UTC, datetime, timedelta

import httpx

from .config import Settings
from .errors import ApiError, ErrorCode
from .models import FeedbackRequest
from .storage import Store

LOGGER = logging.getLogger(__name__)
DOT_ATOM = r"[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+"
LOCAL_PART = re.compile(rf"{DOT_ATOM}(?:\.{DOT_ATOM})*")
DOMAIN = re.compile(
    r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,58}[a-z0-9])"
)
DISPOSABLE_DOMAINS = frozenset(
    {
        "10minutemail.com",
        "10minutemail.net",
        "10minutemail.org",
        "dispostable.com",
        "emailondeck.com",
        "fakemail.net",
        "getnada.com",
        "grr.la",
        "guerrillamail.biz",
        "guerrillamail.com",
        "guerrillamail.de",
        "guerrillamail.net",
        "guerrillamail.org",
        "guerrillamailblock.com",
        "mail.gw",
        "mail.tm",
        "maildrop.cc",
        "mailinator.com",
        "mailinator.net",
        "mailnesia.com",
        "sharklasers.com",
        "temp-mail.io",
        "temp-mail.org",
        "tempmail.com",
        "tempmail.net",
        "tempmail.plus",
        "throwawaymail.com",
        "trashmail.com",
        "trashmail.net",
        "yopmail.com",
        "yopmail.fr",
        "yopmail.net",
    }
)
DAY = timedelta(days=1)
RATE_LIMITS = ((timedelta(minutes=1), 3), (DAY, 20))
RESEND_URL = "https://api.resend.com/emails"


def normalized_email(value: str) -> str:
    local, _, domain = value.strip().partition("@")
    try:
        domain = domain.encode("idna").decode("ascii").lower()
    except UnicodeError:
        domain = ""
    email = f"{local}@{domain}"
    if (
        len(email) > 254
        or len(local) > 64
        or not LOCAL_PART.fullmatch(local)
        or not DOMAIN.fullmatch(domain)
    ):
        raise ApiError(422, ErrorCode.VALIDATION_ERROR, "Enter a valid email address")
    if any(domain == blocked or domain.endswith(f".{blocked}") for blocked in DISPOSABLE_DOMAINS):
        raise ApiError(422, ErrorCode.VALIDATION_ERROR, "Use a permanent email address")
    return email


def save_feedback(store: Store, body: FeedbackRequest, ip: str) -> tuple[str, str]:
    email = normalized_email(body.email)
    message = body.message.strip()
    if not 5 <= len(message) <= 2000:
        raise ApiError(422, ErrorCode.VALIDATION_ERROR, "Feedback must be 5 to 2000 characters")

    with store.connect(write=True) as connection:
        # Keep the rate check and insert in the same SQLite write transaction.
        now = datetime.now(UTC)
        recent = [
            datetime.fromisoformat(row[0])
            for row in connection.execute(
                "SELECT created_at FROM feedback WHERE ip = ? AND created_at > ? ORDER BY created_at",
                (ip, (now - DAY).isoformat(timespec="microseconds")),
            )
        ]
        wait = 0
        for window, limit in RATE_LIMITS:
            if (
                len(recent) >= limit
                and (retry := recent[-limit] + window - now).total_seconds() > 0
            ):
                wait = max(wait, math.ceil(retry.total_seconds()))
        if wait:
            raise ApiError(
                429,
                ErrorCode.FEEDBACK_RATE_LIMITED,
                "Too much feedback from this IP address. Try again later",
                headers={"Retry-After": str(wait)},
            )
        connection.execute(
            "INSERT INTO feedback (email, message, ip, created_at) VALUES (?, ?, ?, ?)",
            (email, message, ip, now.isoformat(timespec="microseconds")),
        )
    return email, message


async def send_notification(
    client: httpx.AsyncClient, settings: Settings, email: str, message: str
) -> None:
    key = settings.resend_api_key.get_secret_value().strip()
    sender, recipient = settings.resend_from.strip(), settings.feedback_to.strip()
    if not (key and sender and recipient):
        return
    try:
        async with asyncio.timeout(5.0):
            response = await client.post(
                RESEND_URL,
                headers={"Authorization": f"Bearer {key}"},
                json={
                    "from": sender,
                    "to": [recipient],
                    "reply_to": email,
                    "subject": "Urbex Route feedback",
                    "text": message,
                },
            )
            response.raise_for_status()
    except (httpx.HTTPError, TimeoutError, UnicodeError):
        LOGGER.warning("Could not deliver feedback email through Resend")
