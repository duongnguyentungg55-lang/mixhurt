"""Bot 1 — scraper-engine (Slow Mode, zero-VPS).

Zasady:
- 1 wątek, 5-12 s / strona, 2-5 s / obraz, pauza 30-60 s co 15 SKU, limit 30 SKU / sesja.
- Stop natychmiast przy 403/429/503/401 lub CAPTCHA.
- Odrzuć obrazy < 10 KB; deduplikacja SHA-256.
- Delta: nie nadpisuj całego katalogu; tylko nowe/changed.
"""

from __future__ import annotations

import hashlib
import time
from dataclasses import dataclass, field
from typing import Callable, Iterable

BLOCKED_STATUS = {401, 403, 429, 503}
MIN_IMAGE_BYTES = 10_240
MAX_PER_SESSION = 30
PAUSE_EVERY = 15


@dataclass
class SlowMode:
    page_delay: tuple[float, float] = (5.0, 12.0)
    image_delay: tuple[float, float] = (2.0, 5.0)
    pause_every: int = PAUSE_EVERY
    pause_seconds: tuple[float, float] = (30.0, 60.0)
    max_per_session: int = MAX_PER_SESSION
    sleep: Callable[[float], None] = field(default=time.sleep, repr=False)

    def _rand(self, pair: tuple[float, float]) -> float:
        import random

        return random.uniform(*pair)

    def before_page(self) -> None:
        self.sleep(self._rand(self.page_delay))

    def before_image(self) -> None:
        self.sleep(self._rand(self.image_delay))

    def maybe_pause(self, sku_count: int) -> bool:
        if sku_count > 0 and sku_count % self.pause_every == 0:
            self.sleep(self._rand(self.pause_seconds))
            return True
        return False

    def budget_left(self, sku_count: int) -> bool:
        return sku_count < self.max_per_session


def is_blocked_status(status: int) -> bool:
    return status in BLOCKED_STATUS


def looks_like_captcha(text: str) -> bool:
    lowered = (text or "").lower()
    markers = ("captcha", "robot check", "you are human", "are you human", "js/challenge", "cf-chl")
    return any(m in lowered for m in markers)


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def is_usable_image(size: int, content_type: str = "") -> bool:
    if size < MIN_IMAGE_BYTES:
        return False
    ctype = (content_type or "").lower()
    return not ctype or ctype.startswith(("image/jpeg", "image/png", "image/webp"))


def dedupe_by_hash(items: Iterable[dict]) -> list[dict]:
    seen: set[str] = set()
    out: list[dict] = []
    for item in items:
        digest = item.get("sha256") or sha256_bytes(str(item.get("bytes", "")).encode())
        if digest in seen:
            continue
        seen.add(digest)
        out.append(item)
    return out


def batches(items: list, size: int = 32) -> Iterable[list]:
    for i in range(0, len(items), size):
        yield items[i : i + size]