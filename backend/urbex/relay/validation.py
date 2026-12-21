# SPDX-License-Identifier: AGPL-3.0-only
import json
import re
from typing import Any, NoReturn

from pydantic import AnyHttpUrl, ValidationError

from .errors import RelayError, invalid_field

MAX_BATCH_BYTES = 1024 * 1024
MAX_PAIR_BYTES = 1024
MAX_ITEMS = 100
MAX_TAGS = 20
WHITE_SPACE = (
    "\t\n\v\f\r \u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006"
    "\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000"
)
TEXT_LIMITS = {
    "name": 160,
    "cityHint": 100,
    "addressHint": 500,
    "category": 64,
    "note": 2000,
    "sourceUrl": 2048,
}
ITEM_FIELDS = TEXT_LIMITS.keys() | {"tags"}
HTTP_AUTHORITY = re.compile(r"https?://([^/?#]+)", flags=re.IGNORECASE | re.ASCII)
HTTP_FORBIDDEN = re.compile(r"[\x00-\x1f\x7f-\x9f\\" + WHITE_SPACE + r"]")
UUID_TEXT = re.compile(r"[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}")
PAIR_CODE = re.compile(r"[A-Za-z0-9_-]{22}")
BEARER_TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")


def reject_non_json_number(_: str) -> NoReturn:
    raise ValueError("Invalid JSON number")


def decode_json(body: bytes | bytearray) -> Any:
    try:
        # Version 1 is the only allowed number. Match the browser's numeric JSON semantics.
        return json.loads(
            body.decode("utf-8-sig"), parse_int=float, parse_constant=reject_non_json_number
        )
    except (ValueError, RecursionError):
        raise RelayError(400, "INVALID_JSON", "Send valid UTF-8 JSON.") from None


def canonical_json(value: Any) -> bytes:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode(
        "utf-8"
    )


def check_object(value: Any, allowed: set[str], path: str = "$") -> None:
    if not isinstance(value, dict):
        raise invalid_field(path, "Use a JSON object.")

    for field in value:
        if field not in allowed:
            # Keep malformed or very long keys out of error responses.
            if field.isprintable() and 0 < len(field) <= 128:
                path = field if path == "$" else f"{path}.{field}"
            raise invalid_field(path, "This field is not supported.")


def clean_text(value: Any, path: str, max_length: int, *, required: bool = False) -> str:
    if value is None and not required:
        return ""
    if not isinstance(value, str):
        raise invalid_field(path, "Use text.")
    value = value.strip(WHITE_SPACE)
    if required and not value:
        raise invalid_field(path, "Enter a value.")
    if len(value) > max_length:
        raise invalid_field(path, f"Use at most {max_length} characters.")
    if any(0xD800 <= ord(character) <= 0xDFFF for character in value):
        raise invalid_field(path, "Use valid Unicode text.")
    return value


def is_http_url(value: str) -> bool:
    authority = HTTP_AUTHORITY.match(value)
    if not authority or "@" in authority[1] or HTTP_FORBIDDEN.search(value):
        return False
    try:
        AnyHttpUrl(value)
    except ValidationError:
        return False
    return True


def clean_item(value: Any, index: int) -> dict:
    path = f"items.{index}"
    check_object(value, ITEM_FIELDS, path)
    item: dict = {}
    for field, maximum in TEXT_LIMITS.items():
        text = clean_text(value.get(field), f"{path}.{field}", maximum, required=field == "name")
        if text:
            item[field] = text
    if "sourceUrl" in item and not is_http_url(item["sourceUrl"]):
        raise invalid_field(
            f"{path}.sourceUrl", "Use a complete HTTP(S) URL without embedded credentials."
        )

    tags = value.get("tags")
    if tags is None:
        tags = []
    if not isinstance(tags, list) or len(tags) > MAX_TAGS:
        raise invalid_field(f"{path}.tags", f"Use an array of up to {MAX_TAGS} tags.")
    item["tags"] = list(
        dict.fromkeys(
            clean_text(tag, f"{path}.tags.{tag_index}", 64, required=True)
            for tag_index, tag in enumerate(tags)
        )
    )
    return item


def validate_batch(value: Any) -> dict:
    check_object(value, {"formatVersion", "items"})
    version = value.get("formatVersion")
    if type(version) not in (int, float) or version != 1:
        raise invalid_field("formatVersion", "Use format version 1.")
    items = value.get("items")
    if not isinstance(items, list) or not 1 <= len(items) <= MAX_ITEMS:
        raise invalid_field("items", f"Use an array of 1 to {MAX_ITEMS} drafts.")
    return {
        "formatVersion": 1,
        "items": [clean_item(item, index) for index, item in enumerate(items)],
    }


def read_pair_code(value: Any) -> str:
    check_object(value, {"code"})
    code = value.get("code")
    if not isinstance(code, str):
        raise invalid_field("code", "Use the pairing code.")
    if not PAIR_CODE.fullmatch(code):
        raise RelayError(401, "INVALID_PAIR_CODE", "The pairing code is invalid or expired.")
    return code


def read_idempotency_key(values: list[str]) -> str:
    if len(values) != 1:
        raise RelayError(
            400,
            "INVALID_IDEMPOTENCY_KEY",
            "Send a single Idempotency-Key header containing a UUID.",
        )
    value = values[0]
    if value.startswith('"') and value.endswith('"'):
        value = value[1:-1]
    if not UUID_TEXT.fullmatch(value):
        raise RelayError(400, "INVALID_IDEMPOTENCY_KEY", "Use a UUID as the Idempotency-Key.")
    return value.lower()
