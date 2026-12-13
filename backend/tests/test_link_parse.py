# SPDX-License-Identifier: AGPL-3.0-only
import asyncio
import gzip
import json
import random
import socket
import zlib

import httpx
import pytest
from conftest import API
from fastapi.testclient import TestClient
from pydantic import SecretStr
from urbex.app import create_app
from urbex.link_metadata import (
    ACCEPT_LANGUAGE,
    MAX_HTML_BYTES,
    MAX_RAW_BYTES,
    MOBILE_USER_AGENT,
    PageMetadata,
    fetch_metadata,
)

PATH = f"{API}/links/parse"
ORIGIN = {"Origin": "http://testserver"}
URL = "https://share.example/notes"
SHARE = f"{URL}\n地点：旧泵房\n📍 重庆市南岸区滨江路\n标签：日落、摄影\n#工业遗址[话题]# #日落"


async def example_page(url):
    assert url == URL
    return PageMetadata("江边旧泵房 - 小红书", "沿岸台阶入口在公园旁。")


def test_link_parse_is_public_and_uses_rules_without_ai(settings):
    with TestClient(create_app(settings, page_lookup=example_page), headers=ORIGIN) as client:
        assert client.post(PATH, json={"text": SHARE}).raise_for_status().json() == {
            "url": URL,
            "title": "江边旧泵房 - 小红书",
            "suggestedName": "旧泵房",
            "suggestedAddress": "重庆市南岸区滨江路",
            "suggestedCategory": "工业遗址",
            "suggestedTags": ["日落", "摄影", "工业遗址"],
            "suggestedNote": "沿岸台阶入口在公园旁。",
        }
        assert client.post(PATH, json={"text": URL}).json()["suggestedName"] == "江边旧泵房"
        assert client.post(PATH, json={"text": "路过时随手记了几句。"}).json() == {
            "url": None,
            "title": None,
            "suggestedName": None,
            "suggestedAddress": None,
            "suggestedCategory": None,
            "suggestedTags": [],
            "suggestedNote": "路过时随手记了几句。",
        }


def test_link_parse_keeps_the_share_suggestions_when_the_page_is_unavailable(settings):
    async def empty_page(url):
        assert url == URL
        return PageMetadata()

    text = (
        f"旧泵房 #工业遗址[话题]# {URL}，复制本条信息，打开【小红书】App查看精彩内容！"
        "\n地址：重庆市南岸区滨江路"
    )
    with TestClient(create_app(settings, page_lookup=empty_page), headers=ORIGIN) as client:
        result = client.post(PATH, json={"text": text}).raise_for_status().json()
    assert result["url"] == URL
    assert result["title"] == result["suggestedName"] == "旧泵房"
    assert result["suggestedAddress"] == "重庆市南岸区滨江路"
    assert result["suggestedCategory"] == "工业遗址"
    assert result["suggestedTags"] == ["工业遗址"]


@pytest.mark.parametrize("mode", ["ok", "timeout", "http_error", "bad_json", "bad_envelope"])
def test_link_parse_enriches_with_ai_and_falls_back(settings, mode):
    settings = settings.model_copy(
        update={
            "ai_base_url": "https://model.example/v1/",
            "ai_api_key": SecretStr("test-ai-key"),
            "ai_model": "test-model",
        }
    )

    def completion(request):
        assert str(request.url) == "https://model.example/v1/chat/completions"
        assert request.headers["Authorization"] == "Bearer test-ai-key"
        body = json.loads(request.content)
        assert body["model"] == "test-model"
        assert json.loads(body["messages"][1]["content"]) == {
            "text": SHARE,
            "pageTitle": "江边旧泵房 - 小红书",
            "pageDescription": "沿岸台阶入口在公园旁。",
        }
        if mode == "timeout":
            raise httpx.ReadTimeout("fixture", request=request)
        if mode == "http_error":
            return httpx.Response(503)
        if mode == "bad_envelope":
            return httpx.Response(200, json={"choices": []})
        content = "not JSON"
        if mode == "ok":
            content = (
                "```json\n"
                + json.dumps(
                    {
                        "url": "https://ignore.example/",
                        "suggestedName": "江边旧泵房",
                        "suggestedAddress": None,
                        "suggestedCategory": "\ud800",
                        "suggestedTags": [" 日落 ", "日落", None],
                        "suggestedNote": "入口靠近公园。",
                    }
                )
                + "\n```"
            )
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})

    app = create_app(
        settings, page_lookup=example_page, integration_transport=httpx.MockTransport(completion)
    )
    with TestClient(app, headers=ORIGIN) as client:
        result = client.post(PATH, json={"text": SHARE}).raise_for_status().json()
    assert result["url"] == URL and result["title"] == "江边旧泵房 - 小红书"
    assert result["suggestedAddress"] == "重庆市南岸区滨江路"
    assert result["suggestedCategory"] == "工业遗址"
    if mode == "ok":
        assert result["suggestedName"] == "江边旧泵房"
        assert result["suggestedTags"] == ["日落"]
        assert result["suggestedNote"] == "入口靠近公园。"
    else:
        assert result["suggestedName"] == "旧泵房"
        assert result["suggestedTags"] == ["日落", "摄影", "工业遗址"]
        assert result["suggestedNote"] == "沿岸台阶入口在公园旁。"


@pytest.mark.parametrize("public_destination", [True, False])
def test_metadata_fetch_checks_each_redirect_and_pins_dns(monkeypatch, public_destination):
    requests = []
    resolved = []
    first_ip, second_ip = "8.8.4.4", "1.1.1.1"

    async def getaddrinfo(host, _port, *, type):
        resolved.append(host)
        address = (
            first_ip
            if host == "share.example"
            else second_ip
            if public_destination
            else "192.0.2.100"
        )
        return [(socket.AF_INET, type, 0, "", (address, 0))]

    def reply(request):
        requests.append(
            (request.url.host, request.headers["Host"], request.extensions["sni_hostname"])
        )
        if request.url.path == "/notes":
            return httpx.Response(302, headers={"Location": "https://post.example/article"})
        return httpx.Response(
            200,
            headers={"Content-Type": "text/html; charset=utf-8"},
            text=(
                '<head><title>Site title</title><meta property="og:title" content="旧码头 &amp; 台阶">'
                '<meta name="description" content="江边有一座旧码头。"></head>'
            ),
        )

    async def run():
        monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", getaddrinfo)
        return await fetch_metadata(URL, transport=httpx.MockTransport(reply))

    result = asyncio.run(run())
    assert resolved == ["share.example", "post.example"]
    assert requests[0] == (first_ip, "share.example", "share.example")
    if public_destination:
        assert requests[1:] == [(second_ip, "post.example", "post.example")]
        assert result == PageMetadata("旧码头 & 台阶", "江边有一座旧码头。")
    else:
        assert len(requests) == 1 and result == PageMetadata()


class _ChunkedAsyncStream(httpx.AsyncByteStream):
    def __init__(self, payload: bytes, chunk_size: int = 1024):
        self.payload = payload
        self.chunk_size = chunk_size

    async def __aiter__(self):
        for offset in range(0, len(self.payload), self.chunk_size):
            yield self.payload[offset : offset + self.chunk_size]


@pytest.mark.parametrize("encoding_mode", ["gzip", "deflate-zlib", "deflate-raw"])
def test_metadata_fetch_decodes_gzip_and_deflate_with_mobile_headers(monkeypatch, encoding_mode):
    captured_headers = {}
    html = (
        '<html><head><meta property="og:title" content="废弃水泥厂观景台 - 小红书">'
        '<meta name="description" content="日落前 40 分钟侧光最佳。"></head></html>'
    ).encode("utf-8")

    if encoding_mode == "gzip":
        payload = gzip.compress(html)
        content_encoding = "gzip"
    elif encoding_mode == "deflate-zlib":
        payload = zlib.compress(html)
        content_encoding = "deflate"
    else:
        compressor = zlib.compressobj(wbits=-zlib.MAX_WBITS)
        payload = compressor.compress(html) + compressor.flush()
        content_encoding = "deflate"

    async def getaddrinfo(host, _port, *, type):
        return [(socket.AF_INET, type, 0, "", ("8.8.8.8", 0))]

    def reply(request):
        captured_headers.update(dict(request.headers))
        return httpx.Response(
            200,
            headers={
                "Content-Type": "text/html; charset=utf-8",
                "Content-Encoding": content_encoding,
            },
            stream=_ChunkedAsyncStream(payload, chunk_size=32),
        )

    async def run():
        monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", getaddrinfo)
        return await fetch_metadata(URL, transport=httpx.MockTransport(reply))

    result = asyncio.run(run())
    assert result == PageMetadata("废弃水泥厂观景台 - 小红书", "日落前 40 分钟侧光最佳。")
    assert captured_headers["user-agent"] == MOBILE_USER_AGENT
    assert captured_headers["accept-language"] == ACCEPT_LANGUAGE
    assert "gzip" in captured_headers["accept-encoding"]
    assert "deflate" in captured_headers["accept-encoding"]


def test_metadata_fetch_supports_custom_user_agent(monkeypatch):
    seen_ua = []
    custom_ua = "CocoDotTestBot/1.3 (+https://example.invalid)"

    async def getaddrinfo(host, _port, *, type):
        return [(socket.AF_INET, type, 0, "", ("1.1.1.1", 0))]

    def reply(request):
        seen_ua.append(request.headers["user-agent"])
        return httpx.Response(
            200,
            headers={"Content-Type": "text/html; charset=utf-8"},
            text="<head><title>旧灯塔</title></head>",
        )

    async def run():
        monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", getaddrinfo)
        return await fetch_metadata(URL, transport=httpx.MockTransport(reply), user_agent=custom_ua)

    result = asyncio.run(run())
    assert seen_ua == [custom_ua]
    assert result == PageMetadata("旧灯塔", None)


def test_metadata_fetch_caps_gzip_zip_bomb_and_truncates_safely(monkeypatch):
    prefix = b"<html><head><title>Prefix Title</title>"
    # Push the description well past MAX_HTML_BYTES inside a highly compressible gzip bomb.
    padding = b"<!-- " + (b"A" * (2 * 1024 * 1024)) + b" -->"
    suffix = b'<meta name="description" content="should-not-be-read"></head></html>'
    bomb_bytes = gzip.compress(prefix + padding + suffix)
    chunks_read = 0
    raw_bytes_served = 0

    class TrackingBombStream(httpx.AsyncByteStream):
        async def __aiter__(self):
            nonlocal chunks_read, raw_bytes_served
            chunk_size = 1024
            for offset in range(0, len(bomb_bytes), chunk_size):
                chunks_read += 1
                piece = bomb_bytes[offset : offset + chunk_size]
                raw_bytes_served += len(piece)
                yield piece
            # Extra compressed garbage chunks beyond raw cap should never be pulled.
            for _ in range(200):
                chunks_read += 1
                raw_bytes_served += 4096
                yield b"\x00" * 4096

    async def getaddrinfo(host, _port, *, type):
        return [(socket.AF_INET, type, 0, "", ("8.8.4.4", 0))]

    def reply(_request):
        return httpx.Response(
            200,
            headers={
                "Content-Type": "text/html; charset=utf-8",
                "Content-Encoding": "gzip",
            },
            stream=TrackingBombStream(),
        )

    async def run():
        monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", getaddrinfo)
        return await fetch_metadata(URL, transport=httpx.MockTransport(reply))

    result = asyncio.run(run())
    assert result.title == "Prefix Title"
    assert result.description is None
    assert raw_bytes_served <= MAX_RAW_BYTES + 1024
    assert chunks_read < 20


@pytest.mark.parametrize(
    ("encoding", "body"),
    [
        ("gzip", b"not-valid-gzip-bytes"),
        ("gzip", gzip.compress(b"<title>Cut</title>")[:-6]),
        ("deflate", b"\xff\xff\xff\xff"),
        ("gzip, gzip", gzip.compress(gzip.compress(b"<title>Nested</title>"))),
        ("zstd", b"\x28\xb5\x2f\xfd"),
    ],
)
def test_metadata_fetch_returns_empty_on_corrupt_or_unsupported_encoding(
    monkeypatch, encoding, body
):
    async def getaddrinfo(host, _port, *, type):
        return [(socket.AF_INET, type, 0, "", ("8.8.8.8", 0))]

    def reply(_request):
        return httpx.Response(
            200,
            headers={"Content-Type": "text/html; charset=utf-8", "Content-Encoding": encoding},
            stream=_ChunkedAsyncStream(body),
        )

    async def run():
        monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", getaddrinfo)
        return await fetch_metadata(URL, transport=httpx.MockTransport(reply))

    assert asyncio.run(run()) == PageMetadata()


@pytest.mark.parametrize(
    "private_ip",
    ["127.0.0.1", "10.0.0.8", "172.16.0.5", "192.168.1.10", "169.254.169.254", "::1", "fc00::1"],
)
def test_metadata_fetch_blocks_private_redirect_targets(monkeypatch, private_ip):
    requests = []

    async def getaddrinfo(host, _port, *, type):
        if host == "share.example":
            return [(socket.AF_INET, type, 0, "", ("8.8.8.8", 0))]
        family = socket.AF_INET6 if ":" in private_ip else socket.AF_INET
        return [(family, type, 0, "", (private_ip, 0))]

    def reply(request):
        requests.append(request.url.host)
        return httpx.Response(302, headers={"Location": "https://internal.example/secret"})

    async def run():
        monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", getaddrinfo)
        return await fetch_metadata(URL, transport=httpx.MockTransport(reply))

    result = asyncio.run(run())
    assert result == PageMetadata()
    assert requests == ["8.8.8.8"]


def test_metadata_fetch_enforces_raw_byte_cap_on_large_incompressible_gzip(monkeypatch):
    assert MAX_RAW_BYTES == MAX_HTML_BYTES
    header = b"<html><head><title>Small</title></head>"
    incompressible = random.Random(2026).randbytes(MAX_RAW_BYTES * 2)
    payload = gzip.compress(header + incompressible, compresslevel=1)
    assert len(payload) > MAX_RAW_BYTES

    raw_bytes_served = 0

    class CountingStream(httpx.AsyncByteStream):
        async def __aiter__(self):
            nonlocal raw_bytes_served
            for offset in range(0, len(payload), 4096):
                chunk = payload[offset : offset + 4096]
                raw_bytes_served += len(chunk)
                yield chunk

    async def getaddrinfo(host, _port, *, type):
        return [(socket.AF_INET, type, 0, "", ("1.1.1.1", 0))]

    def reply(_request):
        return httpx.Response(
            200,
            headers={"Content-Type": "text/html; charset=utf-8", "Content-Encoding": "gzip"},
            stream=CountingStream(),
        )

    async def run():
        monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", getaddrinfo)
        return await fetch_metadata(URL, transport=httpx.MockTransport(reply))

    result = asyncio.run(run())
    assert result.title == "Small"
    assert raw_bytes_served <= MAX_RAW_BYTES + 4096
