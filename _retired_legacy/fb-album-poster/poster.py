"""Facebook 20-photo album poster for v6.1 (Meta Graph API v26.0).

Default is --dry-run: no network, no credentials. Live mode requires
FB_PAGE_TOKEN / FB_PAGE_ID and writes a +45s First-Comment outbox.

Rules enforced here (same source of truth as worker/fbValidator.ts):
- 0 prices / VAT in MAIN_POST and photo captions
- 0 links in MAIN_POST (product link only at the bottom of each photo caption)
- 70-130 words, 3-5 emoji, 4-5 hashtags in MAIN_POST
- 1-20 photos, each JPEG/PNG <= 3.8 MB with a deep link
  https://mixhurtwolka.shop/?produkt={MHW_SKU}
- First Comment carries the SKU on the first line, scheduled +45s
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

GRAPH_VERSION = "v26.0"
MAX_PHOTOS = 20
MIN_WORDS = 70
MAX_WORDS = 130
MIN_EMOJI = 3
MAX_EMOJI = 5
MIN_HASHTAGS = 4
MAX_HASHTAGS = 5
MAX_MEDIA_BYTES = 3_800_000
FIRST_COMMENT_DELAY_S = 45
DEEP_LINK_RE = re.compile(r"https://mixhurtwolka\.shop/\?produkt=[A-Za-z0-9\-]+")
LINK_RE = re.compile(r"(https?://|www\.|m\.me/|wa\.me/|bit\.ly/)", re.I)
PRICE_PATTERNS = [
    re.compile(r"\b(pln|eur|usd|vnd|vnđ|vat|netto|brutto)\b", re.I),
    re.compile(r"\bzł\b|złot(?:y|ych|e)", re.I),
    re.compile(r"\d+[.,]\d{1,2}\s*(zł|pln|eur|€|\$)", re.I),
    re.compile(r"\b\d+\s*(zł|pln|eur|€|\$|vnđ)\b", re.I),
    re.compile(r"\b(cena|koszt)\s*[:=-]?\s*\d", re.I),
]
HASHTAG_RE = re.compile(r"#[A-Za-zÀ-ž0-9_]+", re.U)
_EMOJI_RANGES = (
    range(0x1F000, 0x1FB00),
    range(0x1F1E6, 0x1F200),
    range(0x2600, 0x27C0),
    range(0x2B00, 0x2C00),
)
EMOJI_RE = re.compile("[" + "".join(chr(code) for group in _EMOJI_RANGES for code in group) + "]")
BAIT_PATTERNS = [
    re.compile(r"skomentuj", re.I),
    re.compile(r"zostaw\s+kropk[ęe]", re.I),
    re.compile(r"napisz\s+tak", re.I),
    re.compile(r"udost[ęe]pnij\s+je[śs]li", re.I),
    re.compile(r"taguj\s+znajom", re.I),
    re.compile(r"najtaniej", re.I),
    re.compile(r"okazja\s+[żz]ycia", re.I),
]
ALLOWED_IMAGE_MAGIC = {
    "jpg": (b"\xff\xd8\xff", ".jpg"),
    "jpeg": (b"\xff\xd8\xff", ".jpg"),
    "png": (b"\x89PNG\r\n\x1a\n", ".png"),
}


class AlbumValidationError(ValueError):
    def __init__(self, errors: list[str]) -> None:
        super().__init__("; ".join(errors))
        self.errors = errors


def extract_hashtags(text: str) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for tag in HASHTAG_RE.findall(text or ""):
        lower = tag.lower()
        if lower not in seen:
            seen.add(lower)
            out.append(lower)
    return out


def build_first_comment(sku: str, urls: list[str] | tuple[str, ...]) -> str:
    lines = [sku.strip().upper()]
    lines.extend(url.strip() for url in urls if url and url.strip())
    return "\n".join(lines)


def _price_hit(text: str) -> str | None:
    for pattern in PRICE_PATTERNS:
        match = pattern.search(text or "")
        if match:
            return match.group(0)
    return None


def _image_kind(path: Path) -> str | None:
    try:
        head = path.read_bytes()[:16]
    except OSError:
        return None
    if head.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    return None


def validate_album(album: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    main = str(album.get("main_post") or "")
    photos = album.get("photos") or []

    if not isinstance(photos, list) or not (1 <= len(photos) <= MAX_PHOTOS):
        errors.append(f"PHOTO_COUNT_INVALID:{len(photos) if isinstance(photos, list) else 'n/a'}")

    if _price_hit(main):
        errors.append(f"MAIN_POST_PRICE_FORBIDDEN:{_price_hit(main)}")
    if LINK_RE.search(main):
        errors.append("MAIN_POST_LINK_FORBIDDEN")
    words = len(main.split())
    if not (MIN_WORDS <= words <= MAX_WORDS):
        errors.append(f"MAIN_POST_WORD_COUNT:{words}")
    emoji = EMOJI_RE.findall(main)
    if not (MIN_EMOJI <= len(emoji) <= MAX_EMOJI):
        errors.append(f"MAIN_POST_EMOJIS:{len(emoji)}")
    tags = extract_hashtags(main)
    if not (MIN_HASHTAGS <= len(tags) <= MAX_HASHTAGS):
        errors.append(f"MAIN_POST_HASHTAGS:{len(tags)}")
    for pattern in BAIT_PATTERNS:
        if pattern.search(main):
            errors.append(f"MAIN_POST_BAIT_FORBIDDEN:{pattern.pattern}")

    for index, photo in enumerate(photos, start=1):
        if not isinstance(photo, dict):
            errors.append(f"PHOTO_{index}_INVALID")
            continue
        sku = str(photo.get("sku") or "")
        caption = str(photo.get("caption") or "")
        if not sku:
            errors.append(f"PHOTO_{index}_SKU_MISSING")
        if _price_hit(caption):
            errors.append(f"PHOTO_{index}_PRICE_FORBIDDEN")
        expected = f"https://mixhurtwolka.shop/?produkt={sku.upper()}" if sku else ""
        if expected and expected not in caption:
            errors.append(f"PHOTO_{index}_MISSING_DEEP_LINK:{expected}")
        path = Path(str(photo.get("file") or ""))
        if not path.is_file():
            errors.append(f"PHOTO_{index}_FILE_MISSING:{path}")
            continue
        kind = _image_kind(path)
        if kind not in ALLOWED_IMAGE_MAGIC:
            errors.append(f"PHOTO_{index}_BAD_TYPE:{path.suffix or 'none'}")
        elif path.stat().st_size > MAX_MEDIA_BYTES:
            errors.append(f"PHOTO_{index}_TOO_LARGE:{path.stat().st_size}")

    first_comment = str(album.get("first_comment") or "")
    if _price_hit(first_comment):
        errors.append(f"FIRST_COMMENT_PRICE_FORBIDDEN:{_price_hit(first_comment)}")

    return errors


def build_plan(album: dict[str, Any], *, now: datetime | None = None) -> dict[str, Any]:
    errors = validate_album(album)
    if errors:
        raise AlbumValidationError(errors)

    moment = now or datetime.now(timezone.utc)
    photos = album.get("photos") or []
    captions = [
        {
            "sku": str(photo["sku"]).upper(),
            "caption": str(photo["caption"]),
        }
        for photo in photos
    ]
    first_comment = str(album.get("first_comment") or "").strip()
    if not first_comment:
        links: list[str] = []
        for photo in photos:
            links.extend(DEEP_LINK_RE.findall(str(photo.get("caption") or "")))
        first_comment = build_first_comment(str(photos[0]["sku"]), links)

    return {
        "graph_version": GRAPH_VERSION,
        "album_title": album.get("album_title") or "Mix Hurt Wolka",
        "main_post": str(album.get("main_post") or ""),
        "photo_captions": captions,
        "first_comment": first_comment,
        "first_comment_scheduled_at": (moment + timedelta(seconds=FIRST_COMMENT_DELAY_S))
        .isoformat()
        .replace("+00:00", "Z"),
        "first_comment_delay_s": FIRST_COMMENT_DELAY_S,
        "live": False,
    }


def _post_json(url: str, token: str, payload: dict[str, Any]) -> dict[str, Any]:
    import requests

    response = requests.post(
        url,
        headers={"Authorization": f"Bearer {token}"},
        json=payload,
        timeout=30,
    )
    response.raise_for_status()
    return response.json()


def _post_multipart(url: str, token: str, fields: dict[str, Any], file_field: str, file_path: str) -> dict[str, Any]:
    import requests

    with open(file_path, "rb") as handle:
        response = requests.post(
            url,
            headers={"Authorization": f"Bearer {token}"},
            data=fields,
            files={file_field: handle},
            timeout=60,
        )
    response.raise_for_status()
    return response.json()


def _resolve_media_paths(album: dict[str, Any], manifest_dir: Path) -> dict[str, Any]:
    photos = album.get("photos")
    if not isinstance(photos, list):
        return album
    resolved_photos = []
    for photo in photos:
        if not isinstance(photo, dict):
            resolved_photos.append(photo)
            continue
        raw_file = str(photo.get("file") or "")
        if raw_file and not Path(raw_file).is_absolute():
            candidate = (manifest_dir / raw_file).resolve()
            resolved_photos.append({**photo, "file": str(candidate)})
        else:
            resolved_photos.append(photo)
    return {**album, "photos": resolved_photos}


def daily_post_limit(moment: datetime | None = None) -> int:
    """Alternating 2/3 album posts per day (even UTC day index -> 2, odd -> 3)."""
    dt = moment or datetime.now(timezone.utc)
    epoch = datetime(1970, 1, 1, tzinfo=timezone.utc)
    day_index = int((dt.astimezone(timezone.utc) - epoch).total_seconds() // 86400)
    return 2 if day_index % 2 == 0 else 3


def publish_album(
    album: dict[str, Any],
    *,
    dry_run: bool = False,
    sleep_45: bool = False,
    sleeper: Any = None,
) -> dict[str, Any]:
    """Create the album, upload photos, publish MAIN_POST, enqueue & optionally post First Comment +45s.

    Live mode is explicit and credential-gated; dry-run never touches the network.
    """
    plan = build_plan(album)
    if dry_run:
        return {**plan, "dry_run": True, "daily_post_limit": daily_post_limit()}

    token = os.environ.get("FB_PAGE_TOKEN", "").strip()
    page_id = os.environ.get("FB_PAGE_ID", "").strip()
    if not token or not page_id:
        raise RuntimeError("FB_PAGE_TOKEN and FB_PAGE_ID must be set for --live")

    base = f"https://graph.facebook.com/{GRAPH_VERSION}/{page_id}"
    album_id = _post_json(
        f"{base}/albums",
        token,
        {"name": plan["album_title"], "published": "true", "visible": "PUBLIC"},
    ).get("id")
    if not album_id:
        raise RuntimeError("Album creation returned no id")

    photo_ids: list[str] = []
    for caption in plan["photo_captions"]:
        photo = next(p for p in album["photos"] if str(p["sku"]).upper() == caption["sku"])
        uploaded = _post_multipart(
            f"{base}/albums/{album_id}/photos",
            token,
            {"message": caption["caption"]},
            "source",
            str(photo["file"]),
        )
        photo_ids.append(str(uploaded["id"]))

    post_id = str(
        _post_json(f"{base}/feed", token, {"message": plan["main_post"], "object_attachment": album_id}).get("id", "")
    )
    comment_status = "pending"
    comment_id = ""
    if sleep_45 and post_id:
        (sleeper or time.sleep)(FIRST_COMMENT_DELAY_S)
        try:
            comment_resp = _post_json(
                f"https://graph.facebook.com/{GRAPH_VERSION}/{post_id}/comments",
                token,
                {"message": plan["first_comment"]},
            )
            comment_id = str(comment_resp.get("id") or "")
            if comment_id:
                comment_status = "posted"
        except Exception as exc:
            print(f"FIRST_COMMENT_DEFERRED: {exc}", file=sys.stderr)

    outbox_path = Path(os.environ.get("FB_OUTBOX", "fb-album-poster/out/first_comments.jsonl"))
    outbox_path.parent.mkdir(parents=True, exist_ok=True)
    record = {
        "fb_post_id": post_id,
        "album_id": album_id,
        "photo_ids": photo_ids,
        "comment_id": comment_id,
        "comment_text": plan["first_comment"],
        "scheduled_at": plan["first_comment_scheduled_at"],
        "delay_s": FIRST_COMMENT_DELAY_S,
        "status": comment_status,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    with outbox_path.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(record, ensure_ascii=False) + "\n")

    return {
        **plan,
        "dry_run": False,
        "album_id": album_id,
        "post_id": post_id,
        "comment_id": comment_id,
        "comment_status": comment_status,
        "daily_post_limit": daily_post_limit(),
        "outbox": str(outbox_path),
    }


def _load_manifest(path: Path) -> dict[str, Any]:
    with path.open(encoding="utf-8") as handle:
        return json.load(handle)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="fb-album-poster.poster")
    parser.add_argument("--manifest", required=True, help="JSON album manifest")
    parser.add_argument("--out", help="Write the plan JSON here (dry-run default)")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dry-run", action="store_true", help="Validate only without Graph API calls (default)")
    mode.add_argument("--live", action="store_true", help="Post via Graph API v26.0 (needs secrets)")
    parser.add_argument("--sleep-45", action="store_true", help="Sleep 45s AFTER publishing post, then send First Comment")
    args = parser.parse_args(argv)

    manifest_path = Path(args.manifest).resolve()
    if not manifest_path.is_file():
        print(f"manifest not found: {manifest_path}", file=sys.stderr)
        return 2

    album = _resolve_media_paths(_load_manifest(manifest_path), manifest_path.parent)
    try:
        plan = build_plan(album)
    except AlbumValidationError as exc:
        for error in exc.errors:
            print(f"VALIDATION_ERROR: {error}", file=sys.stderr)
        return 2

    if args.live:
        result = publish_album(album, dry_run=False, sleep_45=args.sleep_45)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0

    print(json.dumps(plan, ensure_ascii=False, indent=2))
    if args.out:
        Path(args.out).parent.mkdir(parents=True, exist_ok=True)
        Path(args.out).write_text(json.dumps(plan, ensure_ascii=False, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())