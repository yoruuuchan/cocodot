# SPDX-License-Identifier: AGPL-3.0-only
import asyncio
import socket
import zlib
from dataclasses import dataclass
from html.parser import HTMLParser
from ipaddress import IPv4Address, IPv6Address, ip_address, ip_network

import httpx

PAGE_TIMEOUT = 3.0
MAX_REDIRECTS = 3
MAX_HTML_BYTES = 64 * 1024
MAX_RAW_BYTES = MAX_HTML_BYTES
GLOBAL_UNICAST_V6 = ip_network("2000::/3")
TITLE_KEYS = ("og:title", "twitter:title")
DESCRIPTION_KEYS = ("og:description", "description", "twitter:description")
MOBILE_USER_AGENT = (
    "Mozilla/5.0 (Linux; Android 14; Mobile) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Mobile Safari/537.36"
)
ACCEPT_LANGUAGE = "zh-CN,zh;q=0.9"


def _load_safe_brotli():
    try:
        import brotli  # type: ignore[import-not-found]
    except ImportError:
        return None
    try:
        # Only advertise br when the runtime brotli build enforces output_buffer_limit.
        brotli.Decompressor().process(b"", output_buffer_limit=1)
    except Exception:
        return None
    return brotli


_BROTLI = _load_safe_brotli()


def supported_accept_encoding() -> str:
    return "gzip, deflate, br" if _BROTLI is not None else "gzip, deflate"


@dataclass(frozen=True)
class PageMetadata:
    title: str | None = None
    description: str | None = None


class MetadataParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.meta: dict[str, str] = {}
        self.title: list[str] = []
        self.in_title = False

    def handle_starttag(self, tag, attrs):
        if tag == "title":
            self.in_title = True
        elif tag == "meta":
            fields = dict(attrs)
            key = (fields.get("property") or fields.get("name") or "").casefold()
            value = (fields.get("content") or "").strip()
            if key in TITLE_KEYS + DESCRIPTION_KEYS and value:
                self.meta.setdefault(key, value)

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False

    def handle_data(self, data):
        if self.in_title:
            self.title.append(data)

    def metadata(self) -> PageMetadata:
        title = next((self.meta[key] for key in TITLE_KEYS if key in self.meta), None)
        description = next((self.meta[key] for key in DESCRIPTION_KEYS if key in self.meta), None)
        return PageMetadata(
            title=title or ("".join(self.title).strip() or None), description=description
        )


def is_public(address: IPv4Address | IPv6Address) -> bool:
    if isinstance(address, IPv6Address):
        if address.ipv4_mapped is not None:
            return is_public(address.ipv4_mapped)
        if (
            address not in GLOBAL_UNICAST_V6
            or address.sixtofour
            or address.teredo
            or address.scope_id
        ):
            return False
    return address.is_global and not address.is_multicast


async def resolve_public(url: httpx.URL) -> str | None:
    if (
        url.scheme not in {"http", "https"}
        or not url.raw_host
        or url.userinfo
        or url.port is not None
    ):
        return None
    records = await asyncio.get_running_loop().getaddrinfo(
        url.raw_host.decode("ascii"), None, type=socket.SOCK_STREAM
    )
    addresses = [ip_address(record[4][0]) for record in records]
    if not addresses or not all(map(is_public, addresses)):
        return None
    return str(min(addresses, key=lambda address: address.version))


async def _read_bounded_identity(response: httpx.Response) -> bytearray:
    data = bytearray()
    async for chunk in response.aiter_raw():
        if not chunk:
            continue
        data.extend(chunk[: MAX_HTML_BYTES - len(data)])
        if len(data) >= MAX_HTML_BYTES:
            break
    return data


async def _read_bounded_zlib(response: httpx.Response, *, is_gzip: bool) -> bytearray | None:
    data = bytearray()
    raw_read = 0
    truncated = False
    decompressor = zlib.decompressobj(16 + zlib.MAX_WBITS if is_gzip else zlib.MAX_WBITS)
    allow_raw_deflate_fallback = not is_gzip

    try:
        async for chunk in response.aiter_raw():
            if not chunk:
                continue
            raw_remaining = MAX_RAW_BYTES - raw_read
            if raw_remaining <= 0:
                truncated = True
                break
            if len(chunk) > raw_remaining:
                chunk = chunk[:raw_remaining]
                truncated = True
            raw_read += len(chunk)

            out_remaining = MAX_HTML_BYTES - len(data)
            if out_remaining <= 0:
                truncated = True
                break

            try:
                out = decompressor.decompress(chunk, out_remaining)
                allow_raw_deflate_fallback = False
            except zlib.error:
                if not allow_raw_deflate_fallback:
                    return None
                # HTTP Content-Encoding: deflate may be raw RFC 1951 deflate without zlib headers.
                allow_raw_deflate_fallback = False
                decompressor = zlib.decompressobj(-zlib.MAX_WBITS)
                out = decompressor.decompress(chunk, out_remaining)

            data.extend(out)
            while len(data) < MAX_HTML_BYTES and decompressor.unconsumed_tail:
                tail = decompressor.unconsumed_tail
                step = decompressor.decompress(tail, MAX_HTML_BYTES - len(data))
                if not step:
                    break
                data.extend(step)

            if len(data) >= MAX_HTML_BYTES or truncated:
                truncated = True
                break

        if not truncated and raw_read > 0:
            remaining = MAX_HTML_BYTES - len(data)
            if remaining > 0:
                data.extend(decompressor.flush(remaining))
            if not decompressor.eof:
                return None
    except (zlib.error, EOFError, OSError, ValueError):
        return None
    return data


async def _read_bounded_brotli(response: httpx.Response) -> bytearray | None:
    if _BROTLI is None:
        return None
    data = bytearray()
    raw_read = 0
    truncated = False
    decompressor = _BROTLI.Decompressor()
    brotli_error = getattr(_BROTLI, "error", Exception)

    try:
        async for chunk in response.aiter_raw():
            if not chunk:
                continue
            raw_remaining = MAX_RAW_BYTES - raw_read
            if raw_remaining <= 0:
                truncated = True
                break
            if len(chunk) > raw_remaining:
                chunk = chunk[:raw_remaining]
                truncated = True
            raw_read += len(chunk)

            out_remaining = MAX_HTML_BYTES - len(data)
            if out_remaining <= 0:
                truncated = True
                break
            out = decompressor.process(chunk, output_buffer_limit=out_remaining)
            data.extend(out)
            while len(data) < MAX_HTML_BYTES and not decompressor.can_accept_more_data():
                step = decompressor.process(b"", output_buffer_limit=MAX_HTML_BYTES - len(data))
                if not step:
                    break
                data.extend(step)
            if len(data) >= MAX_HTML_BYTES or truncated:
                truncated = True
                break

        if not truncated and raw_read > 0 and not decompressor.is_finished():
            return None
    except (brotli_error, EOFError, OSError, ValueError):
        return None
    return data


async def read_metadata(response: httpx.Response) -> PageMetadata:
    media_type = response.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if media_type not in {"text/html", "application/xhtml+xml"}:
        return PageMetadata()

    encoding = response.headers.get("content-encoding", "").strip().lower()
    allowed_encodings = {"", "identity", "gzip", "x-gzip", "deflate"}
    if _BROTLI is not None:
        allowed_encodings.add("br")
    if encoding not in allowed_encodings:
        return PageMetadata()

    if response.is_stream_consumed:
        # MockTransport responses constructed with `text=` / `content=` are already materialized.
        data: bytearray | None = bytearray()
        async for chunk in response.aiter_bytes():
            if not chunk:
                continue
            data.extend(chunk[: MAX_HTML_BYTES - len(data)])
            if len(data) >= MAX_HTML_BYTES:
                break
    elif encoding in {"", "identity"}:
        data = await _read_bounded_identity(response)
    elif encoding in {"gzip", "x-gzip"}:
        data = await _read_bounded_zlib(response, is_gzip=True)
    elif encoding == "deflate":
        data = await _read_bounded_zlib(response, is_gzip=False)
    else:
        data = await _read_bounded_brotli(response)

    if data is None:
        return PageMetadata()

    parser = MetadataParser()
    try:
        parser.feed(data.decode(response.encoding or "utf-8", errors="replace"))
        parser.close()
    except (LookupError, AssertionError):
        return PageMetadata()
    return parser.metadata()


async def fetch_metadata(
    raw_url: str,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
    user_agent: str | None = None,
) -> PageMetadata:
    effective_ua = (user_agent or "").strip() or MOBILE_USER_AGENT
    try:
        async with asyncio.timeout(PAGE_TIMEOUT):
            url = httpx.URL(raw_url)
            for _ in range(MAX_REDIRECTS + 1):
                ip = await resolve_public(url)
                if ip is None:
                    break

                # Pin DNS for this hop. Keep the original host for routing and TLS verification.
                async with (
                    httpx.AsyncClient(transport=transport, trust_env=False) as client,
                    client.stream(
                        "GET",
                        url.copy_with(host=ip),
                        headers={
                            "Host": url.netloc.decode("ascii"),
                            "Accept": "text/html, application/xhtml+xml",
                            "Accept-Encoding": supported_accept_encoding(),
                            "Accept-Language": ACCEPT_LANGUAGE,
                            "User-Agent": effective_ua,
                        },
                        extensions={"sni_hostname": url.raw_host.decode("ascii")},
                    ) as response,
                ):
                    if response.has_redirect_location:
                        url = url.join(response.headers["location"])
                        continue
                    response.raise_for_status()
                    return await read_metadata(response)
    except (httpx.HTTPError, httpx.InvalidURL, OSError, ValueError):
        pass
    return PageMetadata()
