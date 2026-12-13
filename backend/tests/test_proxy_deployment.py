# SPDX-License-Identifier: AGPL-3.0-only
import sys

import pytest
import uvicorn
from conftest import API
from fastapi.testclient import TestClient
from urbex import links, serve
from urbex.app import create_app
from urbex.link_metadata import PageMetadata

PARSE = f"{API}/links/parse"
PAYLOAD = {"text": "https://share.example/notes"}


@pytest.fixture
def running_app(settings, monkeypatch):
    requests = []
    configs = []

    async def lookup(url):
        requests.append(url)
        return PageMetadata(title="旧渡口")

    def start(target, **options):
        assert target == "urbex.app:create_app"
        config = uvicorn.Config(
            lambda: create_app(settings, page_lookup=lookup), log_config=None, **options
        )
        configs.append(config)

    monkeypatch.setattr(sys, "argv", ["urbex-serve"])
    monkeypatch.setenv("FORWARDED_ALLOW_IPS", "*")
    monkeypatch.setattr(uvicorn, "run", start)
    serve.main()
    (config,) = configs
    assert config.forwarded_allow_ips == "172.17.0.1"
    assert config.proxy_headers is True
    config.load()
    return config.loaded_app, requests


def test_trusted_bridge_restores_two_client_buckets(running_app):
    app, requests = running_app
    headers = {
        "Origin": "https://site.example",
        "X-Forwarded-Proto": "https",
        "X-Forwarded-For": "198.51.100.10",
    }
    with TestClient(app, base_url="http://site.example", client=("172.17.0.1", 1000)) as client:
        for _ in range(links.LINK_PARSE_LIMIT):
            assert client.post(PARSE, json=PAYLOAD, headers=headers).status_code == 200
        first = client.post(PARSE, json=PAYLOAD, headers=headers)
        assert first.status_code == 429

        # If a proxy appends its observed client, the rightmost untrusted address still wins.
        appended = {**headers, "X-Forwarded-For": "203.0.113.1, 198.51.100.10"}
        assert client.post(PARSE, json=PAYLOAD, headers=appended).status_code == 429
        other = {**headers, "X-Forwarded-For": "198.51.100.11"}
        assert client.post(PARSE, json=PAYLOAD, headers=other).status_code == 200
    assert len(requests) == links.LINK_PARSE_LIMIT + 1


def test_untrusted_peer_cannot_change_scheme_or_reset_rate_limit_with_xff(running_app):
    app, requests = running_app
    headers = {"Origin": "http://site.example"}
    with TestClient(app, base_url="http://site.example", client=("172.17.0.2", 1000)) as client:
        bad_scheme = {"Origin": "https://site.example", "X-Forwarded-Proto": "https"}
        assert client.post(PARSE, json=PAYLOAD, headers=bad_scheme).status_code == 403
        for _ in range(links.LINK_PARSE_LIMIT):
            assert client.post(PARSE, json=PAYLOAD, headers=headers).status_code == 200

        for claimed_ip in ("198.51.100.11", "198.51.100.12"):
            forged = {**headers, "X-Forwarded-For": claimed_ip}
            response = client.post(PARSE, json=PAYLOAD, headers=forged)
            assert response.status_code == 429
            assert response.json()["error"]["code"] == "LINK_PARSE_RATE_LIMITED"
    assert len(requests) == links.LINK_PARSE_LIMIT


@pytest.mark.parametrize("value", ["*", "172.17.0.1,*", "0.0.0.0/0", "::/0", "proxy.example"])
def test_serve_rejects_non_ip_trust_configuration(monkeypatch, value):
    def start(*_args, **_kwargs):
        pytest.fail("Uvicorn must not start with an invalid trust configuration")

    monkeypatch.setattr(sys, "argv", ["urbex-serve", "--forwarded-allow-ips", value])
    monkeypatch.setattr(uvicorn, "run", start)
    with pytest.raises(SystemExit) as error:
        serve.main()
    assert error.value.code == 2
