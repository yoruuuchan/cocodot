# SPDX-License-Identifier: AGPL-3.0-only
import logging
import os
import sqlite3
from contextlib import closing, contextmanager
from datetime import UTC, datetime
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import RLock

LOGGER = logging.getLogger(__name__)
MIGRATIONS = Path(__file__).with_name("migrations")


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="microseconds")


class Store:
    def __init__(self, data_dir: Path):
        self.root = data_dir
        self.db = data_dir / "places.sqlite3"
        self.images = data_dir / "images"
        self.lock = RLock()

    def initialize(self) -> None:
        with self.lock:
            self.images.mkdir(parents=True, exist_ok=True)
            migrations = sorted(MIGRATIONS.glob("*.sql"))
            with closing(sqlite3.connect(self.db)) as connection:
                connection.execute("PRAGMA busy_timeout = 5000")
                connection.execute("PRAGMA journal_mode = WAL")
                connection.execute("PRAGMA foreign_keys = ON")
                version = connection.execute("PRAGMA user_version").fetchone()[0]
                if version > len(migrations):
                    raise RuntimeError("The database schema is newer than this application")
                for number, path in enumerate(migrations[version:], start=version + 1):
                    sql = path.read_text(encoding="utf-8")
                    connection.executescript(
                        f"BEGIN IMMEDIATE;\n{sql}\nPRAGMA user_version = {number};\nCOMMIT;"
                    )

    @contextmanager
    def connect(self, *, write: bool = False):
        with self.lock, closing(sqlite3.connect(self.db)) as connection:
            connection.row_factory = sqlite3.Row
            connection.execute("PRAGMA busy_timeout = 5000")
            connection.execute("PRAGMA foreign_keys = ON")
            connection.create_function("casefold", 1, str.casefold, deterministic=True)
            with connection:
                connection.execute("BEGIN IMMEDIATE" if write else "BEGIN")
                yield connection

    def blob_path(self, key: str) -> Path:
        return self.images / f"{key}.webp"

    def put_blob(self, key: str, payload: bytes) -> None:
        path = self.blob_path(key)
        if path.is_file() and path.read_bytes() == payload:
            return
        with NamedTemporaryFile(dir=self.images, prefix=".pending-", delete=False) as file:
            temporary = Path(file.name)
            try:
                file.write(payload)
                file.flush()
                os.fsync(file.fileno())
                file.close()
                os.replace(temporary, path)
            finally:
                file.close()
                temporary.unlink(missing_ok=True)

    def discard_unreferenced(self, keys: set[str]) -> None:
        if not keys:
            return
        with self.connect() as connection:
            for key in keys:
                if connection.execute(
                    "SELECT 1 FROM images WHERE blob_key = ? LIMIT 1", (key,)
                ).fetchone():
                    continue
                try:
                    self.blob_path(key).unlink(missing_ok=True)
                except OSError:
                    LOGGER.warning("Could not remove an unreferenced image file")
