# SPDX-License-Identifier: AGPL-3.0-only
import json
import os
import sqlite3
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime
from hashlib import sha256
from pathlib import Path
from secrets import token_urlsafe
from threading import Barrier
from time import monotonic, sleep
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from urbex.relay import app as relay_app
from urbex.relay import store as relay_store
from urbex.relay.app import create_app
from urbex.relay.errors import RelayError
from urbex.relay.store import RelayStore
from urbex.relay.validation import MAX_BATCH_BYTES, canonical_json, decode_json, validate_batch

ROOT = Path(__file__).resolve().parents[2]
SUBMIT = "/v1/draft-batches"
INBOX = "/v1/inbox"
PAIR = "/v1/pair"
PAYLOAD = {"formatVersion": 1, "items": [{"name": "测试地点"}]}
DAY = 24 * 60 * 60


class Clock:
    def __init__(self):
        self.now = 1_800_000_000

    def __call__(self):
        return self.now


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def store(tmp_path, clock):
    database = RelayStore(tmp_path / "relay", clock=clock)
    database.initialize()
    return database


@pytest.fixture
def client(store, clock):
    with TestClient(create_app(store.db.parent, clock=clock), base_url="https://relay.test") as api:
        yield api


@pytest.fixture
def contract_root():
    configured = os.getenv("COCODOT_RELAY_TEST_CONTRACT_WORKTREE")
    return Path(configured) if configured else ROOT


def read_db(store, sql):
    with closing(sqlite3.connect(store.db)) as connection:
        return connection.execute(sql).fetchall()


def auth(token):
    return {"Authorization": f"Bearer {token}"}


def pair_code(store):
    code = token_urlsafe(16)
    store.issue_pair_code(code)
    return code


def pair_receiver(store, client):
    response = client.post(PAIR, json={"code": pair_code(store)})
    assert response.status_code == 200
    assert set(response.json()) == {"receiverToken"}
    assert response.headers["cache-control"] == "no-store"
    return response.json()["receiverToken"]


def register_sender(store, name=None):
    token = token_urlsafe(32)
    return store.register_sender(token, name), token


def submit(client, token, value=PAYLOAD, *, key=None):
    return client.post(
        SUBMIT,
        headers={**auth(token), "Idempotency-Key": key or str(uuid4())},
        json=value,
    )


def test_submit_42_then_retry_and_ack(client, store):
    sender_id, sender = register_sender(store)
    value = {
        "formatVersion": 1,
        "items": [
            {"name": f"测试地点 {index + 1}", "cityHint": "成都" if index % 2 else "重庆"}
            for index in range(42)
        ],
    }
    key = str(uuid4())
    value["items"][16]["name"] = "\u3000"
    rejected = submit(client, sender, value, key=key)
    assert rejected.status_code == 422
    assert rejected.json()["error"]["fields"][0]["path"] == "items.16.name"
    assert read_db(store, "SELECT batch_id FROM batches") == []

    value["items"][16]["name"] = "测试地点 17"
    delivered = submit(client, sender, value, key=key)
    assert delivered.status_code == 201
    receipt = delivered.json()
    assert set(receipt) == {"batchId", "acceptedCount", "receivedAt", "expiresAt"}
    assert UUID(receipt["batchId"]).version == 4
    assert receipt["acceptedCount"] == 42
    assert receipt["receivedAt"].endswith("Z")
    assert receipt["expiresAt"].endswith("Z")
    assert (
        datetime.fromisoformat(receipt["expiresAt"]) - datetime.fromisoformat(receipt["receivedAt"])
    ).days == 7

    retry = client.post(
        SUBMIT,
        content=json.dumps(value, sort_keys=True, indent=2).encode("utf-8"),
        headers={
            **auth(sender),
            "Content-Type": "application/json",
            "Idempotency-Key": f'"{key.upper()}"',
        },
    )
    assert retry.status_code == 200
    assert retry.json() == receipt
    conflict = submit(client, sender, {**value, "items": value["items"][::-1]}, key=key)
    assert conflict.status_code == 422
    assert conflict.json()["error"]["code"] == "IDEMPOTENCY_CONFLICT"

    receiver = pair_receiver(store, client)
    expected = {
        "batchId": receipt["batchId"],
        "senderId": sender_id,
        "receivedAt": receipt["receivedAt"],
        "expiresAt": receipt["expiresAt"],
        "payload": validate_batch(value),
    }
    assert client.get(INBOX, headers=auth(receiver)).json() == {"batches": [expected]}
    assert client.get(INBOX, headers=auth(receiver)).json() == {"batches": [expected]}

    ack_url = f"{SUBMIT}/{receipt['batchId']}/ack"
    first_ack = client.post(ack_url, headers=auth(receiver))
    assert first_ack.status_code == 204 and not first_ack.content
    assert client.post(ack_url, headers=auth(receiver)).status_code == 204
    assert client.get(INBOX, headers=auth(receiver)).json() == {"batches": []}
    assert read_db(store, "SELECT payload, length(content_digest) FROM batches") == [(None, 32)]
    retry_after_ack = submit(client, sender, value, key=key)
    assert retry_after_ack.status_code == 200
    assert retry_after_ack.json() == receipt


def test_sender_and_receiver_isolation(client, store):
    first_id, first = register_sender(store, "muse")
    second_id, second = register_sender(store)
    key = str(uuid4())
    forged = submit(client, first, {**PAYLOAD, "senderName": "guest"}, key=key)
    assert forged.status_code == 422
    assert forged.json()["error"]["fields"][0]["path"] == "senderName"
    first_response = submit(client, first, key=key)
    second_response = submit(client, second, key=key)
    assert first_response.status_code == second_response.status_code == 201
    first_batch = first_response.json()["batchId"]
    assert first_batch != second_response.json()["batchId"]

    receiver = pair_receiver(store, client)
    assert client.get(INBOX).status_code == 401
    assert client.get(INBOX, headers=auth(token_urlsafe(32))).status_code == 401
    assert client.get(INBOX, headers=auth(first)).status_code == 403
    assert client.post(f"{SUBMIT}/{first_batch}/ack", headers=auth(second)).status_code == 403
    assert submit(client, receiver).status_code == 403
    assert client.get("/api/v1/places", headers=auth(receiver)).status_code == 404
    assert client.get("/docs").status_code == 404

    new_receiver = pair_receiver(store, client)
    assert client.get(INBOX, headers=auth(receiver)).status_code == 401
    assert store.revoke_sender(first_id)
    assert submit(client, first, key=key).status_code == 401
    batches = client.get(INBOX, headers=auth(new_receiver)).json()["batches"]
    assert [batch["senderId"] for batch in batches] == [first_id, second_id]
    assert batches[0]["senderName"] == "muse"
    assert "senderName" not in batches[1]
    assert "senderName" not in batches[0]["payload"]
    assert client.post(f"{SUBMIT}/{first_batch}/ack", headers=auth(new_receiver)).status_code == 204
    assert read_db(store, "SELECT sender_name FROM batches ORDER BY arrival") == [(None,), (None,)]
    pending = pair_code(store)
    store.revoke_receiver()
    assert client.get(INBOX, headers=auth(new_receiver)).status_code == 401
    assert client.post(PAIR, json={"code": pending}).status_code == 401


def test_inbox_page_in_arrival_order(client, store):
    _, sender = register_sender(store)
    receiver = pair_receiver(store, client)
    batch_ids = [submit(client, sender).json()["batchId"] for _ in range(22)]

    def inbox_ids():
        return [
            batch["batchId"]
            for batch in client.get(INBOX, headers=auth(receiver)).json()["batches"]
        ]

    assert inbox_ids() == batch_ids[:20]
    assert client.post(f"{SUBMIT}/{batch_ids[0]}/ack", headers=auth(receiver)).status_code == 204
    assert inbox_ids() == batch_ids[1:21]
    for batch_id in batch_ids[1:21]:
        assert client.post(f"{SUBMIT}/{batch_id}/ack", headers=auth(receiver)).status_code == 204
    assert inbox_ids() == batch_ids[21:]
    assert client.post(f"{SUBMIT}/{uuid4()}/ack", headers=auth(receiver)).status_code == 204
    assert inbox_ids() == batch_ids[21:]


def test_one_time_pair_code_expires_and_is_atomic(client, store, clock):
    expired = pair_code(store)
    clock.now += 10 * 60
    assert client.post(PAIR, json={"code": expired}).status_code == 401

    superseded = pair_code(store)
    valid = pair_code(store)
    assert client.post(PAIR, json={"code": superseded}).status_code == 401

    barrier = Barrier(2)

    def exchange():
        barrier.wait(timeout=5)
        return client.post(PAIR, json={"code": valid})

    with ThreadPoolExecutor(max_workers=2) as threads:
        attempts = [threads.submit(exchange), threads.submit(exchange)]
        responses = [attempt.result(timeout=10) for attempt in attempts]
    assert sorted(response.status_code for response in responses) == [200, 401]
    assert len(read_db(store, "SELECT id FROM credentials WHERE role = 'receiver'")) == 1
    assert read_db(store, "SELECT slot FROM pairing") == []
    assert client.post(PAIR, json={"code": valid}).status_code == 401


def test_concurrent_submission_has_one_batch(client, store, monkeypatch):
    _, sender = register_sender(store)
    key = str(uuid4())
    barrier = Barrier(2)

    def deliver():
        barrier.wait(timeout=5)
        return submit(client, sender, key=key)

    with ThreadPoolExecutor(max_workers=2) as threads:
        attempts = [threads.submit(deliver), threads.submit(deliver)]
        responses = [attempt.result(timeout=10) for attempt in attempts]
    assert sorted(response.status_code for response in responses) == [200, 201]
    assert responses[0].json() == responses[1].json()
    assert len(read_db(store, "SELECT batch_id FROM batches")) == 1

    monkeypatch.setattr(relay_store, "BUSY_TIMEOUT", 0.05)
    with closing(sqlite3.connect(store.db)) as locked:
        locked.execute("BEGIN IMMEDIATE")
        busy = submit(client, sender, key=key)
        assert busy.status_code == 409
        assert busy.headers["retry-after"] == "1"
        assert busy.json()["error"]["code"] == "REQUEST_IN_PROGRESS"
    assert submit(client, sender, key=key).status_code == 200


def test_failed_batch_and_ack_leave_consistent_state(client, store):
    _, sender = register_sender(store)
    receiver = pair_receiver(store, client)
    key = str(uuid4())

    def database_statement(sql):
        with closing(sqlite3.connect(store.db)) as connection, connection:
            connection.execute(sql)

    database_statement(
        """
        CREATE TRIGGER test_reject_batch BEFORE INSERT ON batches
        BEGIN
            SELECT RAISE(ABORT, 'synthetic-write-failure');
        END
        """
    )
    failed = submit(client, sender, key=key)
    assert failed.status_code == 500
    assert failed.json()["error"]["code"] == "INTERNAL_ERROR"
    assert "synthetic-write-failure" not in failed.text
    assert read_db(store, "SELECT batch_id FROM batches") == []
    database_statement("DROP TRIGGER test_reject_batch")

    delivered = submit(client, sender, key=key)
    assert delivered.status_code == 201
    batch_id = delivered.json()["batchId"]
    database_statement(
        """
        CREATE TRIGGER test_reject_ack BEFORE UPDATE OF payload ON batches
        BEGIN
            SELECT RAISE(ABORT, 'synthetic-ack-failure');
        END
        """
    )
    url = f"{SUBMIT}/{batch_id}/ack"
    assert client.post(url, headers=auth(receiver)).status_code == 500
    assert client.get(INBOX, headers=auth(receiver)).json()["batches"][0]["batchId"] == batch_id
    database_statement("DROP TRIGGER test_reject_ack")

    assert client.post(url, headers=auth(receiver)).status_code == 204
    assert client.get(INBOX, headers=auth(receiver)).json() == {"batches": []}


def test_v1_database_upgrades_without_losing_credentials_or_batches(tmp_path, clock):
    sender, receiver = token_urlsafe(32), token_urlsafe(32)
    sender_id, receiver_id, batch_id, key = (str(uuid4()) for _ in range(4))
    old = RelayStore(tmp_path, clock=clock)
    with closing(sqlite3.connect(old.db)) as database, database:
        database.executescript(
            """
            CREATE TABLE credentials (
                id TEXT PRIMARY KEY,
                role TEXT NOT NULL CHECK (role IN ('sender', 'receiver')),
                token_digest BLOB NOT NULL UNIQUE
            );
            CREATE TABLE pairing (
                slot INTEGER PRIMARY KEY CHECK (slot = 1),
                code_digest BLOB NOT NULL,
                expires_at INTEGER NOT NULL
            );
            CREATE TABLE batches (
                arrival INTEGER PRIMARY KEY,
                batch_id TEXT NOT NULL UNIQUE,
                sender_id TEXT NOT NULL,
                idempotency_key TEXT NOT NULL,
                content_digest BLOB NOT NULL,
                accepted_count INTEGER NOT NULL,
                received_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL,
                forget_at INTEGER NOT NULL,
                payload BLOB,
                UNIQUE (sender_id, idempotency_key)
            );
            CREATE TABLE rate_limits (
                bucket TEXT PRIMARY KEY,
                used INTEGER NOT NULL,
                resets_at INTEGER NOT NULL
            );
            PRAGMA user_version = 1;
            """
        )
        database.executemany(
            "INSERT INTO credentials VALUES (?, ?, ?)",
            [
                (sender_id, "sender", sha256(sender.encode("ascii")).digest()),
                (receiver_id, "receiver", sha256(receiver.encode("ascii")).digest()),
            ],
        )
        database.execute(
            "INSERT INTO batches VALUES (1, ?, ?, ?, ?, 1, ?, ?, ?, ?)",
            (
                batch_id,
                sender_id,
                key,
                sha256(canonical_json(PAYLOAD)).digest(),
                clock.now,
                clock.now + 7 * DAY,
                clock.now + 14 * DAY,
                canonical_json(validate_batch(PAYLOAD)),
            ),
        )

    barrier = Barrier(2)

    def start():
        barrier.wait(timeout=5)
        RelayStore(tmp_path, clock=clock).initialize()

    with ThreadPoolExecutor(max_workers=2) as threads:
        starts = [threads.submit(start), threads.submit(start)]
        for pending in starts:
            pending.result(timeout=10)

    assert read_db(old, "PRAGMA user_version") == [(2,)]
    with TestClient(create_app(tmp_path, clock=clock), base_url="https://relay.test") as api:
        retry = submit(api, sender, key=key)
        assert retry.status_code == 200 and retry.json()["batchId"] == batch_id
        queued = api.get(INBOX, headers=auth(receiver)).json()["batches"]
        assert len(queued) == 1
        assert queued[0]["senderId"] == sender_id and "senderName" not in queued[0]
        assert api.post(f"{SUBMIT}/{batch_id}/ack", headers=auth(receiver)).status_code == 204


def test_expiry_and_retry_after_restarts(store, clock):
    _, sender = register_sender(store)
    key = str(uuid4())
    with TestClient(create_app(store.db.parent, clock=clock), base_url="https://relay.test") as api:
        receiver = pair_receiver(store, api)
        original = submit(api, sender, key=key).json()
        clock.now += 7 * DAY - 1
        assert len(api.get(INBOX, headers=auth(receiver)).json()["batches"]) == 1

    clock.now += 1
    with TestClient(create_app(store.db.parent, clock=clock), base_url="https://relay.test") as api:
        assert api.get(INBOX, headers=auth(receiver)).json() == {"batches": []}
        assert read_db(store, "SELECT payload FROM batches") == [(None,)]
        retry = submit(api, sender, key=key)
        assert retry.status_code == 200 and retry.json() == original

    clock.now += 7 * DAY
    with TestClient(create_app(store.db.parent, clock=clock), base_url="https://relay.test") as api:
        assert read_db(store, "SELECT batch_id FROM batches") == []
        assert (
            api.post(f"{SUBMIT}/{original['batchId']}/ack", headers=auth(receiver)).status_code
            == 204
        )
        fresh = submit(api, sender, key=key)
        assert fresh.status_code == 201
        assert fresh.json()["batchId"] != original["batchId"]


def test_expired_body_is_physically_cleared_by_idle_cleanup(store, clock, monkeypatch):
    monkeypatch.setattr(relay_app, "CLEANUP_INTERVAL", 0.02)
    _, sender = register_sender(store)
    with TestClient(create_app(store.db.parent, clock=clock), base_url="https://relay.test") as api:
        assert submit(api, sender).status_code == 201
        clock.now += 7 * DAY
        deadline = monotonic() + 3
        while read_db(store, "SELECT payload FROM batches") != [(None,)]:
            assert monotonic() < deadline
            sleep(0.02)
    assert read_db(store, "SELECT length(content_digest) FROM batches") == [(32,)]


def test_rate_limits_persist_and_reopen(store, clock, monkeypatch):
    monkeypatch.setattr(relay_store, "PAIR_RATE", 2)
    monkeypatch.setattr(relay_store, "INVALID_AUTH_RATE", 2)
    monkeypatch.setitem(relay_store.CREDENTIAL_RATES, "sender", 2)
    _, sender = register_sender(store)
    _, another_sender = register_sender(store)
    valid = pair_code(store)
    with TestClient(create_app(store.db.parent, clock=clock), base_url="https://relay.test") as api:
        for _ in range(2):
            assert api.post(PAIR, json={"code": token_urlsafe(16)}).status_code == 401
            assert api.get(INBOX).status_code == 401
            assert submit(api, sender).status_code == 201

    with TestClient(create_app(store.db.parent, clock=clock), base_url="https://relay.test") as api:
        denied = [api.post(PAIR, json={"code": valid}), api.get(INBOX), submit(api, sender)]
        for response in denied:
            assert response.status_code == 429
            assert response.headers["retry-after"] == "60"
            assert response.json()["error"]["code"] == "RATE_LIMITED"
        assert submit(api, another_sender).status_code == 201
        clock.now += 60
        assert api.post(PAIR, json={"code": valid}).status_code == 200
        assert api.get(INBOX).status_code == 401
        assert submit(api, sender).status_code == 201


def test_json_statuses_and_byte_limits(client, store):
    _, sender = register_sender(store)
    assert client.post(SUBMIT, headers=auth(sender), json=PAYLOAD).status_code == 400
    assert submit(client, sender, key="not-a-uuid").status_code == 400
    headers = {
        **auth(sender),
        "Idempotency-Key": str(uuid4()),
        "Content-Type": "application/json; charset=utf-8",
    }
    wrong_type = client.post(
        SUBMIT, headers={**headers, "Content-Type": "text/plain"}, content="{}"
    )
    assert wrong_type.status_code == 415
    assert (
        client.post(
            SUBMIT, headers={**headers, "Content-Encoding": "gzip"}, content="{}"
        ).status_code
        == 415
    )
    for malformed in (b"\xff", b'{"formatVersion":NaN}', b"{"):
        assert client.post(SUBMIT, headers=headers, content=malformed).status_code == 400
    for wrong in (
        {"formatVersion": True, "items": PAYLOAD["items"]},
        {"formatVersion": 1, "items": [{}] * 101},
    ):
        assert client.post(SUBMIT, headers=headers, json=wrong).status_code == 422
    assert read_db(store, "SELECT batch_id FROM batches") == []

    content = b"\xef\xbb\xbf" + json.dumps(PAYLOAD).encode("utf-8")
    content += b" " * (MAX_BATCH_BYTES - len(content))
    assert client.post(SUBMIT, headers=headers, content=content).status_code == 201
    assert client.post(SUBMIT, headers=headers, content=content + b" ").status_code == 413
    chunks = iter((content[:100_000], content[100_000:], b" "))
    assert client.post(SUBMIT, headers=headers, content=chunks).status_code == 413
    replay = json.dumps(PAYLOAD).replace('"formatVersion": 1', '"formatVersion": 1.0')
    assert client.post(SUBMIT, headers=headers, content=replay).status_code == 200
    assert client.post(PAIR, json={"code": 123}).status_code == 422


def test_shared_validation_examples(contract_root):
    examples = json.loads(
        (contract_root / "contracts/draft-exchange-v1.examples.json").read_bytes()
    )
    for example in examples["valid"]:
        raw = json.dumps(example["input"]).encode("utf-8")
        assert validate_batch(decode_json(raw)) == example["expected"], example["label"]
    for example in examples["invalid"]:
        raw = json.dumps(example["input"]).encode("utf-8")
        with pytest.raises(RelayError) as error:
            validate_batch(decode_json(raw))
        assert error.value.status == 422, example["label"]
        assert error.value.fields[0]["path"] == example["path"], example["label"]


def test_public_discovery_documents(client, contract_root, monkeypatch):
    public_source = contract_root / "backend/urbex/relay/public"
    if contract_root != ROOT:
        monkeypatch.setattr(relay_app, "PUBLIC_FILES", public_source)

    discovery = client.get("/cocodot.json")
    assert discovery.status_code == 200
    assert discovery.json() == {
        "formatVersion": 1,
        "schema": "/schemas/draft-exchange-v1.schema.json",
        "guide": "/agent-guide.md",
        "submit": SUBMIT,
        "maxPayloadBytes": MAX_BATCH_BYTES,
    }
    schema = client.get(discovery.json()["schema"])
    guide = client.get(discovery.json()["guide"])
    assert schema.status_code == guide.status_code == 200
    assert schema.headers["content-type"] == "application/schema+json"
    assert schema.content == (public_source / "draft-exchange-v1.schema.json").read_bytes()
    assert guide.headers["content-type"].startswith("text/markdown")
    assert guide.content == (public_source / "agent-guide.md").read_bytes()


def test_loopback_and_cors(store, clock):
    origin = "https://localhost"
    app = create_app(store.db.parent, allowed_origins=(origin,), clock=clock)
    with TestClient(app, base_url="http://127.0.0.1:8788", client=("127.0.0.1", 12345)) as api:
        assert api.get("/cocodot.json").status_code == 200
        assert api.get("/cocodot.json", headers={"Host": "relay.test"}).status_code == 403
        assert api.post(f"{PAIR}/", follow_redirects=False).status_code == 404
        assert api.post(PAIR, headers={"Origin": "https://other.test"}).status_code == 403

    with TestClient(app, base_url="http://127.0.0.1:8788", client=("192.0.2.10", 12345)) as api:
        plain = api.get("/cocodot.json", headers={"X-Forwarded-Proto": "https"})
        assert plain.status_code == 403
        assert plain.json()["error"]["code"] == "HTTPS_REQUIRED"

    with TestClient(app, base_url="https://relay.test") as api:
        preflight = api.options(
            SUBMIT,
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "authorization, content-type, idempotency-key",
            },
        )
        assert preflight.status_code == 200
        assert preflight.headers["access-control-allow-origin"] == origin
        assert "access-control-allow-credentials" not in preflight.headers
        paired = api.post(PAIR, headers={"Origin": origin}, json={"code": pair_code(store)})
        assert paired.status_code == 200
        assert paired.headers["access-control-allow-origin"] == origin
        assert paired.headers["cache-control"] == "no-store"
        assert paired.headers["referrer-policy"] == "no-referrer"
        disallowed = api.get(INBOX, headers={"Origin": "null"})
        assert disallowed.status_code == 403
        assert "access-control-allow-origin" not in disallowed.headers

    for origin in ("*", "https://localhost/", "https://user@example.org", "null"):
        with pytest.raises(ValueError):
            create_app(store.db.parent, allowed_origins=(origin,))


def test_cli_manages_credentials_without_emitting_them(tmp_path):
    root = tmp_path / "cli"
    arguments = [sys.executable, "-m", "urbex.relay", "--data-dir", str(root)]

    def run(*args, check=True):
        return subprocess.run(
            [*arguments, *args],
            cwd=ROOT,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=20,
            check=check,
        )

    code_file = tmp_path / "pair-code"
    token_file = tmp_path / "sender-token"
    pair_output = run("pair-code", "--code-file", str(code_file)).stdout
    sender_output = run(
        "create-sender", "--name", "  muse  ", "--token-file", str(token_file)
    ).stdout
    code = code_file.read_text(encoding="ascii").strip()
    sender = token_file.read_text(encoding="ascii").strip()
    sender_id = sender_output.strip().split()[-1]
    assert UUID(sender_id).version == 4
    assert not any(value in pair_output + sender_output for value in (code, sender))

    duplicate = run("pair-code", "--code-file", str(code_file), check=False)
    assert duplicate.returncode == 1
    assert code_file.read_text(encoding="ascii").strip() == code

    with TestClient(create_app(root), base_url="https://relay.test") as api:
        response = api.post(PAIR, json={"code": code})
        assert response.status_code == 200
        receiver = response.json()["receiverToken"]
        assert submit(api, sender).status_code == 201
        batches = api.get(INBOX, headers=auth(receiver)).json()["batches"]
        assert len(batches) == 1 and batches[0]["senderName"] == "muse"
        run("revoke-sender", sender_id)
        assert submit(api, sender).status_code == 401
        run("revoke-receiver")
        assert api.get(INBOX, headers=auth(receiver)).status_code == 401

    database_content = (root / "relay.sqlite3").read_bytes()
    assert not any(value.encode("ascii") in database_content for value in (code, sender, receiver))
    assert run("serve", "--host", "0.0.0.0", check=False).returncode == 2
    invalid_file = tmp_path / "invalid-sender-token"
    invalid_name = run(
        "create-sender", "--name", "📷" * 33, "--token-file", str(invalid_file), check=False
    )
    assert invalid_name.returncode == 2 and not invalid_file.exists()


def test_trusted_client_ip_header_only_applies_on_loopback(store, clock):
    loopback_app = create_app(store.db.parent, client_ip_header="CF-Connecting-IP", clock=clock)
    with TestClient(
        loopback_app, base_url="https://relay.test", client=("127.0.0.1", 50000)
    ) as api:
        for _ in range(5):
            assert (
                api.post(
                    PAIR, json={"code": "wrong"}, headers={"CF-Connecting-IP": "198.51.100.10"}
                ).status_code
                == 401
            )
        assert (
            api.post(
                PAIR, json={"code": "wrong"}, headers={"CF-Connecting-IP": "198.51.100.10"}
            ).status_code
            == 429
        )
        # Another client IP behind the same loopback tunnel still gets its own rate-limit bucket.
        assert (
            api.post(
                PAIR,
                json={"code": pair_code(store)},
                headers={"CF-Connecting-IP": "203.0.113.20"},
            ).status_code
            == 200
        )
        # Invalid or missing header falls back to direct loopback peer without crashing.
        assert (
            api.post(
                PAIR,
                json={"code": "wrong"},
                headers={"CF-Connecting-IP": "not-an-ip"},
            ).status_code
            == 401
        )

    # Non-loopback clients must never be able to spoof the client IP header.
    with TestClient(
        loopback_app, base_url="https://relay.test", client=("198.51.100.99", 50000)
    ) as api:
        for idx in range(5):
            assert (
                api.post(
                    PAIR,
                    json={"code": "wrong"},
                    headers={"CF-Connecting-IP": f"203.0.113.{idx + 1}"},
                ).status_code
                == 401
            )
        assert (
            api.post(
                PAIR,
                json={"code": "wrong"},
                headers={"CF-Connecting-IP": "203.0.113.99"},
            ).status_code
            == 429
        )

    with pytest.raises(ValueError):
        create_app(store.db.parent, client_ip_header="bad header!")
