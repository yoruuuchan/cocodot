import asyncio
import json
import socket

import httpx
import pytest
from conftest import API
from fastapi.testclient import TestClient
from pydantic import SecretStr
from urbex.app import create_app
from urbex.link_metadata import PageMetadata, fetch_metadata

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
