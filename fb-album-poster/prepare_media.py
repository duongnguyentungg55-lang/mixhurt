#!/usr/bin/env python3
"""Prepare FB album media: fetch product photos and convert them to album-ready JPEGs.

Meta Graph API v26.0 only accepts JPEG/PNG attachments <= 3.8 MB, while the
shop serves `/pimg/*.webp`. This script turns a manifest's photos into
`media/<SKU>.jpg` files next to the manifest, so `poster.py --dry-run`
(and `--live`) can validate/post them.

Usage:
    python prepare_media.py manifest.am.json [manifest.noon.json ...]
    python prepare_media.py --all            # manifest.am/noon/pm.json

Resolution order per photo:
  1. local repo copy  ../<public>/pimg/<basename>   (offline, preferred)
  2. HTTP download    <base-url><image_url>         (fallback)

Output: JPEG (RGB, max edge 1280 px, quality <= 85, always <= 3_800_000 bytes).
Never posts anything; network is read-only image fetching.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Any

try:
    import requests
except ImportError:  # pragma: no cover
    requests = None  # type: ignore[assignment]

from PIL import Image

BASE_URL_DEFAULT = "https://mixhurtwolka.shop"
MAX_MEDIA_BYTES = 3_800_000
MAX_EDGE_PX = 1280
QUALITY_LADDER = (85, 80, 75, 70, 62, 55)

JPEG_MAGIC = b"\xff\xd8\xff"


def _load_manifest(path: Path) -> dict[str, Any]:
    import json

    with path.open(encoding="utf-8") as handle:
        return json.load(handle)


def _fetch_bytes(image_url: str, base_url: str) -> bytes:
    if image_url.startswith("http://") or image_url.startswith("https://"):
        url = image_url
    else:
        url = base_url.rstrip("/") + "/" + image_url.lstrip("/")
    if requests is None:
        import urllib.request

        with urllib.request.urlopen(url, timeout=30) as resp:  # noqa: S310
            return resp.read()
    response = requests.get(url, timeout=30)
    response.raise_for_status()
    return response.content


def _local_pimg_candidates(image_url: str, manifest_dir: Path) -> list[Path]:
    name = image_url.strip("/").split("/")[-1]
    return [
        (manifest_dir / ".." / ".." / "public" / "pimg" / name).resolve(),
        (manifest_dir / ".." / "public" / "pimg" / name).resolve(),
    ]


def convert_to_jpeg(raw: bytes, out_path: Path) -> int:
    import io

    with Image.open(io.BytesIO(raw)) as image:
        rgb = image.convert("RGB")
        if max(rgb.size) > MAX_EDGE_PX:
            rgb.thumbnail((MAX_EDGE_PX, MAX_EDGE_PX))
        for quality in QUALITY_LADDER:
            buffer = io.BytesIO()
            rgb.save(buffer, format="JPEG", quality=quality, optimize=True)
            data = buffer.getvalue()
            if len(data) <= MAX_MEDIA_BYTES:
                out_path.write_bytes(data)
                return len(data)
    raise RuntimeError(f"cannot compress below {MAX_MEDIA_BYTES} bytes: {out_path}")


def prepare(manifest_path: Path, base_url: str, media_dir: Path) -> tuple[int, int]:
    album = _load_manifest(manifest_path)
    manifest_dir = manifest_path.parent.resolve()
    ok = missing = 0
    for photo in album.get("photos", []):
        sku = str(photo.get("sku", "")).upper()
        image_url = str(photo.get("image_url", "") or "")
        file_field = str(photo.get("file", "") or f"media/{sku}.jpg")
        target = (manifest_dir / file_field)
        target.parent.mkdir(parents=True, exist_ok=True)
        raw: bytes | None = None
        source = ""
        if image_url:
            for candidate in _local_pimg_candidates(image_url, manifest_dir):
                if candidate.is_file():
                    raw = candidate.read_bytes()
                    source = str(candidate)
                    break
        if raw is None and image_url:
            try:
                raw = _fetch_bytes(image_url, base_url)
                source = image_url
            except Exception as exc:  # noqa: BLE001
                print(f"  FAIL {sku}: download {image_url}: {exc}", file=sys.stderr)
                missing += 1
                continue
        if raw is None:
            print(f"  FAIL {sku}: no image_url", file=sys.stderr)
            missing += 1
            continue
        size = convert_to_jpeg(raw, target)
        if not target.read_bytes().startswith(JPEG_MAGIC):
            print(f"  FAIL {sku}: not a JPEG after conversion", file=sys.stderr)
            missing += 1
            continue
        ok += 1
        print(f"  OK   {sku} -> {file_field} ({size} B) [{source}]"[:160])
    return ok, missing


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="fb-album-poster.prepare_media")
    parser.add_argument("manifests", nargs="*")
    parser.add_argument("--all", action="store_true", help="run manifest.am/noon/pm.json")
    parser.add_argument("--base-url", default=BASE_URL_DEFAULT)
    args = parser.parse_args(argv)

    paths: list[Path] = [Path(m) for m in args.manifests]
    if args.all or not paths:
        for name in ("manifest.am.json", "manifest.noon.json", "manifest.pm.json"):
            candidate = Path(__file__).resolve().parent / name
            if candidate.is_file():
                paths.append(candidate)

    if not paths:
        print("no manifests found", file=sys.stderr)
        return 2

    total_ok = total_missing = 0
    for path in paths:
        if not path.is_file():
            print(f"manifest not found: {path}", file=sys.stderr)
            return 2
        print(f"[prepare] {path}")
        ok, missing = prepare(path, args.base_url, Path("media"))
        total_ok += ok
        total_missing += missing

    print(f"[prepare] done: {total_ok} photos ready, {total_missing} failed")
    return 0 if total_missing == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())