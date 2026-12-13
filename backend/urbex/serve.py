# SPDX-License-Identifier: AGPL-3.0-only
import argparse
from ipaddress import ip_address

import uvicorn

DEFAULT_PROXY_IP = "172.17.0.1"


def proxy_ips(value: str) -> str:
    if not value.strip():
        return ""
    try:
        return ",".join(str(ip_address(ip.strip())) for ip in value.split(","))
    except ValueError:
        raise argparse.ArgumentTypeError(
            "Use a comma-separated list of exact reverse proxy IP addresses"
        ) from None


def main() -> None:
    parser = argparse.ArgumentParser(description="Serve CocoDot with trusted proxy headers")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--forwarded-allow-ips", type=proxy_ips, default=DEFAULT_PROXY_IP)
    args = parser.parse_args()
    uvicorn.run(
        "urbex.app:create_app",
        factory=True,
        host=args.host,
        port=args.port,
        access_log=False,
        proxy_headers=True,
        forwarded_allow_ips=args.forwarded_allow_ips,
    )


if __name__ == "__main__":
    main()
