# SPDX-License-Identifier: AGPL-3.0-only
import json
import os
import sqlite3
from collections.abc import Callable, Iterator
from contextlib import closing, contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from hashlib import sha256
from pathlib import Path
from secrets import token_urlsafe
from time import time
from uuid import uuid4

from .errors import RelayError, unauthenticated

PAIR_LIFETIME = 10 * 60
BODY_LIFETIME = 7 * 24 * 60 * 60
RECEIPT_LIFETIME = 14 * 24 * 60 * 60
INBOX_PAGE_SIZE = 20
RATE_WINDOW = 60
PAIR_RATE = 5
PAIR_GLOBAL_RATE = 30
INVALID_AUTH_RATE = 40
INVALID_AUTH_GLOBAL_RATE = 600
CREDENTIAL_RATES = {"sender": 30, "receiver": 120}
BUSY_TIMEOUT = 2.0
SCHEMA_VERSION = 2
SCHEMA = (
    """
    CREATE TABLE credentials (
        id TEXT PRIMARY KEY,
        role TEXT NOT NULL CHECK (role IN ('sender', 'receiver')),
        token_digest BLOB NOT NULL UNIQUE,
        sender_name TEXT
    )
    """,
    "CREATE UNIQUE INDEX single_receiver ON credentials(role) WHERE role = 'receiver'",
    """
    CREATE TABLE pairing (
        slot INTEGER PRIMARY KEY CHECK (slot = 1),
        code_digest BLOB NOT NULL,
        expires_at INTEGER NOT NULL
    )
    """,
    """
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
        sender_name TEXT,
        UNIQUE (sender_id, idempotency_key)
    )
    """,
    "CREATE INDEX inbox_order ON batches(arrival) WHERE payload IS NOT NULL",
    "CREATE INDEX body_expiry ON batches(expires_at) WHERE payload IS NOT NULL",
    "CREATE INDEX receipt_expiry ON batches(forget_at)",
    """
    CREATE TABLE rate_limits (
        bucket TEXT PRIMARY KEY,
        used INTEGER NOT NULL,
        resets_at INTEGER NOT NULL
    )
    """,
    "CREATE INDEX rate_expiry ON rate_limits(resets_at)",
)


@dataclass(frozen=True)
class Credential:
    id: str
    token_digest: bytes


def digest_secret(value: str) -> bytes:
    return sha256(value.encode("ascii")).digest()


def utc_time(timestamp: int) -> str:
    return datetime.fromtimestamp(timestamp, UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def receipt(row: sqlite3.Row) -> dict:
    return {
        "batchId": row["batch_id"],
        "acceptedCount": row["accepted_count"],
        "receivedAt": utc_time(row["received_at"]),
        "expiresAt": utc_time(row["expires_at"]),
    }


def consume_limit(connection: sqlite3.Connection, bucket: str, maximum: int, now: int) -> None:
    current = connection.execute(
        "SELECT used, resets_at FROM rate_limits WHERE bucket = ? AND resets_at > ?",
        (bucket, now),
    ).fetchone()
    if current is not None and current["used"] >= maximum:
        raise RelayError(
            429,
            "RATE_LIMITED",
            "Wait before trying again.",
            headers={"Retry-After": str(current["resets_at"] - now)},
        )
    if current is None:
        connection.execute(
            "INSERT OR REPLACE INTO rate_limits VALUES (?, 1, ?)", (bucket, now + RATE_WINDOW)
        )
    else:
        connection.execute("UPDATE rate_limits SET used = used + 1 WHERE bucket = ?", (bucket,))


class RelayStore:
    def __init__(self, data_dir: Path, *, clock: Callable[[], float] = time):
        self.db = data_dir / "relay.sqlite3"
        self.clock = clock

    @contextmanager
    def connection(self) -> Iterator[sqlite3.Connection]:
        try:
            with closing(sqlite3.connect(self.db, timeout=BUSY_TIMEOUT)) as connection:
                connection.row_factory = sqlite3.Row
                connection.execute("PRAGMA secure_delete = ON")
                connection.execute("PRAGMA synchronous = EXTRA")
                yield connection
        except sqlite3.OperationalError as error:
            if (error.sqlite_errorcode & 0xFF) in {sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED}:
                raise RelayError(
                    409,
                    "REQUEST_IN_PROGRESS",
                    "The relay is busy. Retry the request.",
                    headers={"Retry-After": "1"},
                ) from None
            raise

    def initialize(self) -> None:
        self.db.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        os.close(os.open(self.db, os.O_CREAT | os.O_WRONLY, 0o600))
        with self.transaction() as connection:
            version = connection.execute("PRAGMA user_version").fetchone()[0]
            if version == SCHEMA_VERSION:
                return
            if version == 0:
                for statement in SCHEMA:
                    connection.execute(statement)
            elif version == 1:
                connection.execute("ALTER TABLE credentials ADD COLUMN sender_name TEXT")
                connection.execute("ALTER TABLE batches ADD COLUMN sender_name TEXT")
            else:
                raise RuntimeError("Unsupported relay database version.")
            connection.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")

    @contextmanager
    def transaction(self) -> Iterator[sqlite3.Connection]:
        with self.connection() as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            yield connection

    def prune(self) -> None:
        with self.transaction() as connection:
            now = int(self.clock())
            connection.execute("DELETE FROM pairing WHERE expires_at <= ?", (now,))
            connection.execute("DELETE FROM rate_limits WHERE resets_at <= ?", (now,))
            connection.execute("DELETE FROM batches WHERE forget_at <= ?", (now,))
            connection.execute(
                "UPDATE batches SET payload = NULL, sender_name = NULL WHERE payload IS NOT NULL AND expires_at <= ?",
                (now,),
            )

    def issue_pair_code(self, code: str) -> None:
        with self.transaction() as connection:
            connection.execute(
                "INSERT OR REPLACE INTO pairing VALUES (1, ?, ?)",
                (digest_secret(code), int(self.clock()) + PAIR_LIFETIME),
            )

    def check_pair_rate(self, peer: str) -> None:
        with self.transaction() as connection:
            now = int(self.clock())
            consume_limit(connection, "pair-global", PAIR_GLOBAL_RATE, now)
            consume_limit(connection, f"pair:{peer}", PAIR_RATE, now)

    def pair(self, code: str) -> str:
        with self.transaction() as connection:
            deleted = connection.execute(
                "DELETE FROM pairing WHERE code_digest = ? AND expires_at > ?",
                (digest_secret(code), int(self.clock())),
            ).rowcount
            if not deleted:
                raise RelayError(
                    401, "INVALID_PAIR_CODE", "The pairing code is invalid or expired."
                )
            token = token_urlsafe(32)
            connection.execute("DELETE FROM credentials WHERE role = 'receiver'")
            connection.execute(
                "INSERT INTO credentials (id, role, token_digest) VALUES (?, 'receiver', ?)",
                (str(uuid4()), digest_secret(token)),
            )
        return token

    def register_sender(self, token: str, name: str | None = None) -> str:
        sender_id = str(uuid4())
        with self.transaction() as connection:
            connection.execute(
                "INSERT INTO credentials (id, role, token_digest, sender_name) VALUES (?, 'sender', ?, ?)",
                (sender_id, digest_secret(token), name),
            )
        return sender_id

    def revoke_sender(self, sender_id: str) -> bool:
        with self.transaction() as connection:
            deleted = connection.execute(
                "DELETE FROM credentials WHERE id = ? AND role = 'sender'", (sender_id,)
            ).rowcount
        return bool(deleted)

    def revoke_receiver(self) -> None:
        with self.transaction() as connection:
            connection.execute("DELETE FROM credentials WHERE role = 'receiver'")
            connection.execute("DELETE FROM pairing")

    def authorize(self, token: str | None, role: str, peer: str) -> Credential:
        token_hash = digest_secret(token) if token else None
        with self.transaction() as connection:
            credential = connection.execute(
                "SELECT id, role, token_digest FROM credentials WHERE token_digest = ?",
                (token_hash,),
            ).fetchone()
            now = int(self.clock())
            if credential is None:
                consume_limit(connection, "auth-global", INVALID_AUTH_GLOBAL_RATE, now)
                consume_limit(connection, f"auth:{peer}", INVALID_AUTH_RATE, now)
            else:
                consume_limit(
                    connection,
                    f"credential:{credential['id']}",
                    CREDENTIAL_RATES[credential["role"]],
                    now,
                )
        if credential is None:
            raise unauthenticated()
        if credential["role"] != role:
            raise RelayError(403, "FORBIDDEN_ROLE", f"This operation requires a {role} token.")
        return Credential(credential["id"], credential["token_digest"])

    @staticmethod
    def confirm_active(connection: sqlite3.Connection, credential: Credential) -> sqlite3.Row:
        active = connection.execute(
            "SELECT sender_name FROM credentials WHERE id = ? AND token_digest = ?",
            (credential.id, credential.token_digest),
        ).fetchone()
        if active is None:
            raise unauthenticated()
        return active

    def submit(
        self,
        sender: Credential,
        key: str,
        payload: bytes,
        content_digest: bytes,
        accepted_count: int,
    ) -> tuple[dict, bool]:
        with self.transaction() as connection:
            sender_name = self.confirm_active(connection, sender)["sender_name"]
            now = int(self.clock())
            prior = connection.execute(
                "SELECT batch_id, content_digest, accepted_count, received_at, expires_at "
                "FROM batches WHERE sender_id = ? AND idempotency_key = ? AND forget_at > ?",
                (sender.id, key, now),
            ).fetchone()
            if prior is not None:
                if prior["content_digest"] != content_digest:
                    raise RelayError(
                        422,
                        "IDEMPOTENCY_CONFLICT",
                        "This Idempotency-Key was already used for different content.",
                    )
                return receipt(prior), False

            batch_id = str(uuid4())
            expires_at = now + BODY_LIFETIME
            connection.execute(
                "DELETE FROM batches WHERE sender_id = ? AND idempotency_key = ? AND forget_at <= ?",
                (sender.id, key, now),
            )
            connection.execute(
                """
                INSERT INTO batches (
                    batch_id, sender_id, idempotency_key, content_digest, accepted_count,
                    received_at, expires_at, forget_at, payload, sender_name
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    batch_id,
                    sender.id,
                    key,
                    content_digest,
                    accepted_count,
                    now,
                    expires_at,
                    now + RECEIPT_LIFETIME,
                    payload,
                    sender_name,
                ),
            )
        return {
            "batchId": batch_id,
            "acceptedCount": accepted_count,
            "receivedAt": utc_time(now),
            "expiresAt": utc_time(expires_at),
        }, True

    def inbox(self, receiver: Credential) -> list[dict]:
        with self.connection() as connection, connection:
            connection.execute("BEGIN")
            self.confirm_active(connection, receiver)
            rows = connection.execute(
                "SELECT batch_id, sender_id, sender_name, received_at, expires_at, payload FROM batches "
                "WHERE payload IS NOT NULL AND expires_at > ? ORDER BY arrival LIMIT ?",
                (int(self.clock()), INBOX_PAGE_SIZE),
            ).fetchall()
        return [
            {
                "batchId": row["batch_id"],
                "senderId": row["sender_id"],
                **({"senderName": row["sender_name"]} if row["sender_name"] is not None else {}),
                "receivedAt": utc_time(row["received_at"]),
                "expiresAt": utc_time(row["expires_at"]),
                "payload": json.loads(row["payload"]),
            }
            for row in rows
        ]

    def acknowledge(self, receiver: Credential, batch_id: str) -> None:
        with self.transaction() as connection:
            self.confirm_active(connection, receiver)
            connection.execute(
                "UPDATE batches SET payload = NULL, sender_name = NULL WHERE batch_id = ? AND payload IS NOT NULL",
                (batch_id,),
            )
