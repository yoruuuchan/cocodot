# SPDX-License-Identifier: AGPL-3.0-only
import math
from collections import OrderedDict, deque
from threading import Lock
from time import monotonic

from .errors import ApiError, ErrorCode

MAX_TRACKED_IPS = 4096


class IpRateLimit:
    def __init__(self, limit: int, window: int, code: ErrorCode, message: str) -> None:
        self.limit = limit
        self.window = window
        self.code = code
        self.message = message
        self._requests: OrderedDict[str, deque[float]] = OrderedDict()
        self._lock = Lock()

    def check(self, ip: str) -> None:
        with self._lock:
            now = monotonic()
            requests = self._requests.setdefault(ip, deque())
            while requests and requests[0] <= now - self.window:
                requests.popleft()
            if len(requests) >= self.limit:
                wait = math.ceil(requests[0] + self.window - now)
                raise ApiError(429, self.code, self.message, headers={"Retry-After": str(wait)})
            requests.append(now)
            self._requests.move_to_end(ip)
            if len(self._requests) > MAX_TRACKED_IPS:
                self._requests.popitem(last=False)
