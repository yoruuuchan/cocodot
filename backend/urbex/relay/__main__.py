# SPDX-License-Identifier: AGPL-3.0-only
import argparse
import os
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from ipaddress import ip_address
from pathlib import Path
from secrets import token_urlsafe

import uvicorn

from .app import create_app, default_data_dir, is_loopback
from .errors import RelayError
from .store import RelayStore
from .validation import UUID_TEXT, clean_text


def host_ip(value: str) -> str:
    try:
        return str(ip_address(value))
    except ValueError:
        raise argparse.ArgumentTypeError("Use a literal IPv4 or IPv6 address.") from None


def sender_uuid(value: str) -> str:
    if not UUID_TEXT.fullmatch(value):
        raise argparse.ArgumentTypeError("Use the sender UUID.")
    return value.lower()


def sender_name(value: str) -> str:
    try:
        name = clean_text(value, "senderName", 32, required=True)
    except RelayError as error:
        raise argparse.ArgumentTypeError(str(error)) from None
    if any(ord(char) < 32 or 127 <= ord(char) <= 159 or char in "\u2028\u2029" for char in name):
        raise argparse.ArgumentTypeError("Use a single line of text.")
    return name


@contextmanager
def provision_file(path: Path, secret: str) -> Iterator[None]:
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(descriptor, "w", encoding="ascii") as destination:
            destination.write(secret + "\n")
            destination.flush()
            os.fsync(destination.fileno())
        yield
    except Exception:
        path.unlink(missing_ok=True)
        raise


def main() -> None:
    parser = argparse.ArgumentParser(description="Manage the CocoDot private draft exchange relay.")
    parser.add_argument("--data-dir", type=Path, default=default_data_dir())
    commands = parser.add_subparsers(dest="command", required=True)

    serve = commands.add_parser("serve", help="Start the relay.")
    serve.add_argument("--host", type=host_ip, default="127.0.0.1")
    serve.add_argument("--port", type=int, default=8788)
    serve.add_argument("--ssl-certfile", type=Path)
    serve.add_argument("--ssl-keyfile", type=Path)
    serve.add_argument(
        "--trust-client-ip-header",
        help="Single-IP header trusted only from loopback reverse proxies (e.g. CF-Connecting-IP).",
    )

    pair = commands.add_parser("pair-code", help="Issue a one-time receiver pairing code.")
    pair.add_argument("--code-file", type=Path, required=True)
    sender = commands.add_parser("create-sender", help="Create a sender credential.")
    sender.add_argument("--token-file", type=Path, required=True)
    sender.add_argument("--name", type=sender_name, help="Optional display name (1-32 characters).")
    revoke = commands.add_parser("revoke-sender", help="Revoke a sender credential.")
    revoke.add_argument("sender_id", type=sender_uuid)
    commands.add_parser("revoke-receiver", help="Revoke receiver access and any pending code.")

    args = parser.parse_args()
    try:
        if args.command == "serve":
            if bool(args.ssl_certfile) != bool(args.ssl_keyfile):
                serve.error("Supply both the certificate chain and private key files.")
            if not args.ssl_certfile and not is_loopback(args.host):
                serve.error("HTTPS is required for a non-loopback address.")
            try:
                app = create_app(args.data_dir, client_ip_header=args.trust_client_ip_header)
            except ValueError as error:
                serve.error(str(error))
            uvicorn.run(
                app,
                host=args.host,
                port=args.port,
                ssl_certfile=args.ssl_certfile,
                ssl_keyfile=args.ssl_keyfile,
                proxy_headers=False,
                access_log=False,
                server_header=False,
                ws="none",
                log_level="info",
            )
            return

        store = RelayStore(args.data_dir)
        store.initialize()
        if args.command == "pair-code":
            code = token_urlsafe(16)
            with provision_file(args.code_file, code):
                store.issue_pair_code(code)
            print("Pairing code saved. It expires in 10 minutes.")
        elif args.command == "create-sender":
            token = token_urlsafe(32)
            with provision_file(args.token_file, token):
                sender_id = store.register_sender(token, name=args.name)
            print(f"Sender created. Sender ID {sender_id}")
        elif args.command == "revoke-sender":
            if not store.revoke_sender(args.sender_id):
                parser.exit(1, "No active sender with that ID.\n")
            print("Sender revoked.")
        elif args.command == "revoke-receiver":
            store.revoke_receiver()
            print("Receiver access revoked.")
    except FileExistsError:
        parser.exit(1, "The credential output file already exists. Choose a new path.\n")
    except (OSError, sqlite3.Error, RelayError, RuntimeError):
        parser.exit(1, "Relay operation failed. Check the files and data directory.\n")


if __name__ == "__main__":
    main()
