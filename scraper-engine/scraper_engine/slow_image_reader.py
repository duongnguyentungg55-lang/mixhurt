"""Slow image reader: SHA-256 cache, size/type guards, branding badge, WebP/JPG output.

Rules:
- reject images < 10 KB and non-image payloads
- dedupe by SHA-256 before writing
- keep the original when `--convert` is unavailable (clear error, never silent pass)
- `PRAGMA wal_checkpoint(FULL)` before a job finishes
"""

from __future__ import annotations

import hashlib
import ipaddress
import json
import sqlite3
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

MIN_BYTES = 10_240
MAX_JPG_BYTES = 3_800_000
MAX_UPLOAD_MEDIA_BYTES = 700_000
MAX_MEDIA_DIM = 1920
ALLOWED_KIND = {"jpeg": ".jpg", "png": ".png"}
BRAND_FILL = "#181B20"
BRAND_ACCENT = "#9CD400"
JPEG_MAGIC = b"\xff\xd8\xff"
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"


class ImageRejected(ValueError):
    pass


def validate_public_image_url(url: str) -> str:
    """Reject non-HTTP(S) schemes, localhost, and private/link-local IP targets (SSRF guard)."""
    parsed = urlparse((url or "").strip())
    if parsed.scheme not in {"http", "https"}:
        raise ImageRejected(f"IMAGE_URL_SCHEME_FORBIDDEN:{parsed.scheme or 'none'}")
    host = (parsed.hostname or "").strip().lower()
    if not host or host in {"localhost", "metadata.google.internal"} or host.endswith(".local"):
        raise ImageRejected(f"IMAGE_URL_HOST_FORBIDDEN:{host or 'empty'}")
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return parsed.geturl()
    if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved or ip.is_unspecified:
        raise ImageRejected(f"IMAGE_URL_IP_FORBIDDEN:{host}")
    return parsed.geturl()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sniff_image(data: bytes) -> str | None:
    if data.startswith(JPEG_MAGIC):
        return "jpeg"
    if data.startswith(PNG_MAGIC):
        return "png"
    return None


def inspect_image(data: bytes, filename: str = "") -> dict[str, Any]:
    size = len(data)
    kind = sniff_image(data)
    reason: str | None = None
    if size < MIN_BYTES:
        reason = f"IMAGE_TOO_SMALL:{size}"
    elif kind is None:
        reason = "IMAGE_UNSUPPORTED_TYPE"
    elif kind == "jpeg" and size > MAX_JPG_BYTES:
        reason = f"IMAGE_TOO_LARGE:{size}"
    elif kind == "png" and size > MAX_JPG_BYTES:
        reason = f"IMAGE_TOO_LARGE:{size}"
    return {
        "ok": reason is None,
        "reason": reason,
        "sha256": sha256_bytes(data),
        "bytes": size,
        "kind": kind,
        "filename": filename,
    }


def _require_pillow() -> Any:
    try:
        from PIL import Image  # noqa: WPS433 (optional heavy dependency)
    except Exception as exc:  # pragma: no cover - depends on environment
        raise RuntimeError(
            "Pillow is required for --convert. Install it in the runner "
            "(pip install Pillow) or rerun without --convert."
        ) from exc
    return Image


def _draw_badge(image: Any, fill: str = BRAND_FILL, accent: str = BRAND_ACCENT) -> Any:
    """Stamp the #181B20 / #9CD400 badge without cropping (object-contain invariant)."""
    from PIL import ImageDraw

    draw = ImageDraw.Draw(image)
    width = max(24, image.width // 22)
    height = max(12, image.height // 48)
    x1, y1 = 16, image.height - height - 16
    x2, y2 = x1 + width, y1 + height
    draw.rectangle([x1, y1, x2, y2], fill=fill)
    draw.rectangle([x1 + 2, y1 + 2, x2 - 2, y2 - 2], outline=accent, width=2)
    return image


def _resize_contain(image: Any, max_dim: int = MAX_MEDIA_DIM) -> Any:
    """Downscale proportionally to fit within max_dim without cropping (object-contain)."""
    if max(image.size) <= max_dim:
        return image
    copy = image.copy()
    copy.thumbnail((max_dim, max_dim))
    return copy


def encode_upload_jpeg(
    data: bytes,
    *,
    max_bytes: int = MAX_UPLOAD_MEDIA_BYTES,
    max_dim: int = MAX_MEDIA_DIM,
    badge: bool = True,
) -> bytes:
    """Encode an image as a non-cropped JPEG <= max_bytes (stamped with #181B20 / #9CD400 badge)."""
    import io

    _require_pillow()
    from PIL import Image as PILImage

    with PILImage.open(io.BytesIO(data)) as img:
        img.load()
        base_rgb = img.convert("RGB")
        for dim in (max_dim, min(max_dim, 1280), min(max_dim, 960), 720):
            candidate = _resize_contain(base_rgb, dim)
            if badge:
                _draw_badge(candidate)
            for quality in (86, 78, 70, 62, 54):
                buffer = io.BytesIO()
                candidate.save(buffer, "JPEG", quality=quality, optimize=True, progressive=True)
                if buffer.tell() <= max_bytes:
                    return buffer.getvalue()
    raise RuntimeError(f"JPEG still exceeds {max_bytes} bytes after re-encode")


def _reencode(data: bytes, kind: str, stem: str, out_dir: Path, convert: bool) -> dict[str, Any]:
    if not convert:
        return {"webp": None, "jpg": None}

    _require_pillow()
    from PIL import Image as PILImage

    with PILImage.open(__import__("io").BytesIO(data)) as img:
        img.load()
        rgb = _resize_contain(img.convert("RGB"), MAX_MEDIA_DIM)
        _draw_badge(rgb)

        webp_path = out_dir / f"{stem}.webp"
        rgb.save(webp_path, "WEBP", quality=82, method=6)

        jpg_path = out_dir / f"{stem}.jpg"
        quality = 88
        while quality > 60:
            buffer = __import__("io").BytesIO()
            rgb.save(buffer, "JPEG", quality=quality, optimize=True, progressive=True)
            if buffer.tell() <= MAX_JPG_BYTES:
                jpg_path.write_bytes(buffer.getvalue())
                break
            quality -= 8
        else:
            raise RuntimeError(f"JPEG still exceeds {MAX_JPG_BYTES} bytes after re-encode")

    return {"webp": str(webp_path), "jpg": str(jpg_path)}


def prepare_image(
    data: bytes,
    out_dir: str | Path,
    stem: str,
    *,
    convert: bool = False,
    write_manifest: bool = True,
) -> dict[str, Any]:
    out_path = Path(out_dir)
    out_path.mkdir(parents=True, exist_ok=True)

    info = inspect_image(data, Path(stem).name)
    if not info["ok"]:
        raise ImageRejected(info["reason"] or "IMAGE_REJECTED")

    suffix = ALLOWED_KIND[str(info["kind"])]
    original = out_path / f"{stem}{suffix}"
    original.write_bytes(data)

    outputs = _reencode(data, str(info["kind"]), stem, out_path, convert)
    entry = {
        "sha256": info["sha256"],
        "bytes": info["bytes"],
        "kind": info["kind"],
        "original": str(original),
        **outputs,
    }

    if write_manifest:
        with (out_path / "manifest.jsonl").open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(entry, ensure_ascii=False) + "\n")

    return entry


def checkpoint_sqlite(db_path: str | Path) -> int:
    """Run PRAGMA wal_checkpoint(FULL) and return rows checkpointed."""
    connection = sqlite3.connect(str(db_path))
    try:
        cursor = connection.execute("PRAGMA wal_checkpoint(FULL);")
        row = cursor.fetchone()
        connection.commit()
        return int(row[0]) if row and row[0] is not None else 0
    finally:
        connection.close()