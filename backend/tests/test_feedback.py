# SPDX-License-Identifier: AGPL-3.0-only
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from urbex import feedback
from urbex.app import create_app
from urbex.errors import ApiError
from urbex.models import FeedbackRequest
from urbex.storage import Store

PATH = "/api/v1/feedback"
PAYLOAD = {"email": " Map.Reader+feedback@Example.com ", "message": "  地点建议保留旧地址  "}
ADDRESS = "198.51.100.7"


def test_feedback_validates_and_stores_without_an_email_service(settings):
    def unexpected_request(_request):
        pytest.fail("Partial Resend configuration must stay offline")

    settings = settings.model_copy(update={"resend_api_key": SecretStr("test-key")})
    app = create_app(settings, integration_transport=httpx.MockTransport(unexpected_request))
    with TestClient(app, client=(ADDRESS, 1234)) as client:
        assert client.post(PATH, json={"_trap": "filled", "email": []}).json() == {"ok": True}
        for rejected in (
            {"email": "not-an-address"},
            {"email": "a..b@example.com"},
            {"email": "me@Sub.MAILINATOR.COM"},
            {"message": "   1234   "},
            {"message": "字" * 2001},
        ):
            response = client.post(PATH, json={**PAYLOAD, **rejected})
            assert response.status_code == 422
            assert response.json()["error"]["code"] == "VALIDATION_ERROR"

        response = client.post(PATH, json=PAYLOAD, headers={"X-Forwarded-For": "192.0.2.100"})
        assert response.status_code == 200 and response.json() == {"ok": True}
        assert client.post(PATH, json={**PAYLOAD, "message": "字" * 5}).status_code == 200
        assert client.post(PATH, json={**PAYLOAD, "message": "字" * 2000}).status_code == 200
        assert client.post(PATH, json={"_trap": " "}).status_code == 200

        with app.state.store.connect() as connection:
            records = connection.execute(
                "SELECT email, message, ip FROM feedback ORDER BY id"
            ).fetchall()
        assert [tuple(row) for row in records] == [
            ("Map.Reader+feedback@example.com", message, ADDRESS)
            for message in ("地点建议保留旧地址", "字" * 5, "字" * 2000)
        ]


def test_feedback_rolling_windows_persist_across_restarts(settings, monkeypatch):
    start = datetime(2026, 11, 10, 12, tzinfo=UTC)

    class Clock(datetime):
        current = start

        @classmethod
        def now(cls, tz):
            return cls.current.astimezone(tz)

    monkeypatch.setattr(feedback, "datetime", Clock)
    with TestClient(create_app(settings), client=(ADDRESS, 1234)) as client:
        for _ in range(3):
            assert client.post(PATH, json=PAYLOAD).status_code == 200
        response = client.post(PATH, json=PAYLOAD)
        assert response.status_code == 429
        assert response.headers["Retry-After"] == "60"
        assert response.json()["error"]["code"] == "FEEDBACK_RATE_LIMITED"

        for minute in range(1, 18):
            Clock.current = start + timedelta(minutes=minute)
            assert client.post(PATH, json=PAYLOAD).status_code == 200

    with TestClient(create_app(settings), client=(ADDRESS, 1234)) as client:
        response = client.post(PATH, json=PAYLOAD)
        assert response.status_code == 429 and response.headers["Retry-After"] == "85380"
        Clock.current = start + timedelta(days=1)
        assert client.post(PATH, json=PAYLOAD).status_code == 200

    Clock.current = start + timedelta(minutes=18)
    with TestClient(create_app(settings), client=("198.51.100.8", 1234)) as client:
        assert client.post(PATH, json=PAYLOAD).status_code == 200


def test_concurrent_feedback_inserts_share_the_sqlite_quota(settings):
    Store(settings.data_dir).initialize()
    body = FeedbackRequest.model_validate(PAYLOAD)

    def submit(_):
        try:
            feedback.save_feedback(Store(settings.data_dir), body, ADDRESS)
        except ApiError as exc:
            return exc.status_code
        return 200

    with ThreadPoolExecutor(max_workers=6) as workers:
        assert sorted(workers.map(submit, range(6))) == [200, 200, 200, 429, 429, 429]


@pytest.mark.parametrize("upstream_status", [200, 503])
def test_feedback_notifies_after_commit_and_survives_resend_failure(settings, upstream_status):
    settings = settings.model_copy(
        update={
            "resend_api_key": SecretStr("test-resend-token"),
            "resend_from": "Urbex <updates@example.com>",
            "feedback_to": "owner@example.com",
        }
    )
    sent = []

    def resend(request):
        assert str(request.url) == "https://api.resend.com/emails"
        assert request.headers["Authorization"] == "Bearer test-resend-token"
        with app.state.store.connect() as connection:
            assert connection.execute("SELECT COUNT(*) FROM feedback").fetchone()[0] == 1
        sent.append(json.loads(request.content))
        return httpx.Response(upstream_status)

    app = create_app(settings, integration_transport=httpx.MockTransport(resend))
    with TestClient(app) as client:
        assert client.post(PATH, json={"_trap": "filled"}).json() == {"ok": True}
        response = client.post(PATH, json=PAYLOAD)
        assert response.status_code == 200 and response.json() == {"ok": True}
    assert sent == [
        {
            "from": "Urbex <updates@example.com>",
            "to": ["owner@example.com"],
            "reply_to": "Map.Reader+feedback@example.com",
            "subject": "Urbex Route feedback",
            "text": "地点建议保留旧地址",
        }
    ]
