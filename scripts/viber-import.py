#!/usr/bin/env python3
"""
Mix Hurt Wolka — Viber Import Tool (v2)
Tự động nhập sản phẩm từ nhóm Viber vào mixhurtwolka.shop.

Chạy trên Windows, Python 3 (không cần cài thư viện ngoài).

Cách dùng:
  # 1. Lấy Bridge Token từ https://mixhurtwolka.shop → Panel Admina → Viber AI & Logo
  $env:MIXHURT_BRIDGE_TOKEN="<token>"

  # 2. Chạy script, giám sát thư mục ViberDownloads
  python scripts/viber-import.py --watch-dir "$env:USERPROFILE\ViberDownloads" --group-name "Nguon Si Wolka"

  # 3. Trong Viber Desktop: copy ảnh + copy tin nhắn mô tả (khoảng 25s nhau)
  #    Hoặc lưu ảnh vào thư mục --watch-dir kèm file .txt cùng tên

Mỗi ảnh chỉ được gửi 1 lần. Trạng thái lưu tại ~/.mixhurt_viber_import_state.json
Log chi tiết tại viber-import.log
"""

import argparse
import base64
import hashlib
import json
import mimetypes
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from datetime import datetime

API_URL = os.environ.get("MIXHURT_API_URL", "https://mixhurtwolka.shop/api/viber/ingest")
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
STATE_FILE = Path.home() / ".mixhurt_viber_import_state.json"
LOG_FILE = Path.cwd() / "viber-import.log"
MAX_RETRY = 3
RETRY_BACKOFF = 2.0  # seconds
MAX_TEXT_AGE_SEC = 25  # clipboard text must be within this many seconds of image

# ── UTF-8 stdout for Windows ──────────────────────────────────────────
if sys.platform == "win32":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


def log(msg: str):
    ts = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    line = f"[{ts}] {msg}"
    print(line, flush=True)
    try:
        with open(LOG_FILE, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass


def load_state() -> dict:
    if STATE_FILE.exists():
        try:
            return json.loads(STATE_FILE.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"sent_hashes": [], "stats": {"ok": 0, "fail": 0, "skip": 0}}


def save_state(state: dict):
    state["sent_hashes"] = state.get("sent_hashes", [])[-1000:]
    STATE_FILE.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")


def file_to_data_url(path: Path) -> str | None:
    try:
        raw = path.read_bytes()
    except Exception:
        return None
    if len(raw) == 0 or len(raw) > 8 * 1024 * 1024:
        return None
    mime, _ = mimetypes.guess_type(str(path))
    if mime not in ("image/jpeg", "image/png", "image/webp"):
        mime = "image/jpeg"
    return f"data:{mime};base64,{base64.b64encode(raw).decode('ascii')}"


def post_ingest(token: str, payload: dict, dry_run: bool = False) -> dict:
    if dry_run:
        return {"ok": True, "results": [{"status": "dry-run", "statusReason": "dry run"}]}

    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    last_err = None
    for attempt in range(1, MAX_RETRY + 1):
        try:
            req = urllib.request.Request(
                API_URL,
                data=data,
                method="POST",
                headers={
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {token}",
                    "User-Agent": "MixHurtWolka-ViberImport/2.0",
                },
            )
            with urllib.request.urlopen(req, timeout=45) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            body = err.read().decode("utf-8", errors="ignore")
            last_err = f"HTTP {err.code}: {body[:200]}"
            if err.code in (401, 403, 400):  # don't retry auth/validation errors
                break
            time.sleep(RETRY_BACKOFF * attempt)
        except Exception as exc:
            last_err = str(exc)
            time.sleep(RETRY_BACKOFF * attempt)
    raise RuntimeError(last_err or "unknown error")


def extract_sidecar_text(img_path: Path) -> str:
    """Đọc file mô tả kèm theo ảnh (tên ảnh.txt) nếu có."""
    sidecar = img_path.with_suffix(".txt")
    if sidecar.exists():
        try:
            return sidecar.read_text(encoding="utf-8", errors="ignore").strip()
        except Exception:
            return ""
    return ""


def scan_directory(token: str, group_name: str, watch_dir: Path, state: dict,
                   seen: set, known: set, dry_run: bool, stats: dict):
    if not watch_dir.exists():
        return

    files = []
    try:
        for p in watch_dir.rglob("*"):
            if p.is_file() and p.suffix.lower() in IMAGE_EXTS:
                files.append(p)
    except Exception as e:
        log(f"[WARN] Không thể quét {watch_dir}: {e}")
        return

    files.sort(key=lambda p: p.stat().st_mtime if p.exists() else 0)

    for img_path in files:
        sp = str(img_path)
        if sp in known:
            continue
        known.add(sp)

        data_url = file_to_data_url(img_path)
        if not data_url:
            continue

        digest = hashlib.sha256(data_url.encode("ascii")).hexdigest()
        if digest in seen:
            stats["skip"] += 1
            continue

        # Ưu tiên sidecar .txt, nếu không có thì để trống (sẽ pair bằng clipboard nếu có)
        paired_text = extract_sidecar_text(img_path)

        payload = {
            "chatType": "group",
            "chatId": f"dir_{watch_dir.name}",
            "chatName": group_name,
            "externalMsgId": f"file_{digest[:24]}",
            "rawText": paired_text,
            "imageDataUrl": data_url,
        }

        try:
            res = post_ingest(token, payload, dry_run=dry_run)
            r0 = (res.get("results") or [{}])[0]
            status = r0.get("status", "ok")
            reason = r0.get("statusReason", "")
            log(f"[OK] {img_path.name} -> {status} | {reason}")
            stats["ok"] += 1
        except Exception as exc:
            log(f"[ERR] {img_path.name}: {exc}")
            stats["fail"] += 1

        seen.add(digest)
        state.setdefault("sent_hashes", []).append(digest)
        save_state(state)


def watch(token: str, group_name: str, watch_dirs: list[Path], interval: float, dry_run: bool):
    state = load_state()
    seen = set(state.get("sent_hashes", []))
    known = set()
    stats = state.get("stats", {"ok": 0, "fail": 0, "skip": 0})

    log(f"[Viber Import] Đang giám sát {len(watch_dirs)} thư mục (Ctrl+C để dừng)")
    log(f"[Viber Import] Group: {group_name}")
    log(f"[Viber Import] Dry-run: {dry_run}")
    log(f"[Viber Import] Đã xử lý trước đó: ok={stats['ok']} fail={stats['fail']} skip={stats['skip']}")

    try:
        while True:
            for d in watch_dirs:
                scan_directory(token, group_name, d, state, seen, known, dry_run, stats)
            time.sleep(interval)
    except KeyboardInterrupt:
        log("[INFO] Dừng bởi người dùng.")
    finally:
        save_state(state)
        log(f"[STATS] ok={stats['ok']} fail={stats['fail']} skip={stats['skip']}")


def main():
    parser = argparse.ArgumentParser(
        description="Import sản phẩm từ nhóm Viber vào mixhurtwolka.shop"
    )
    parser.add_argument(
        "--token",
        default=os.environ.get("MIXHURT_BRIDGE_TOKEN", ""),
        help="Bridge Token (hoặc env MIXHURT_BRIDGE_TOKEN)",
    )
    parser.add_argument(
        "--group-name",
        default="Nguon Si Wolka",
        help="Tên nhãn nhóm Viber",
    )
    parser.add_argument(
        "--watch-dir",
        action="append",
        default=[],
        help="Thư mục chứa ảnh Viber (có thể lặp lại nhiều lần)",
    )
    parser.add_argument(
        "--interval",
        type=float,
        default=2.0,
        help="Khoảng thời gian quét lại (giây, mặc định 2)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Chỉ hiển thị what-would-happen, không gọi API thật",
    )
    args = parser.parse_args()

    if not args.token:
        log("Lỗi: Cần --token hoặc thiết lập env MIXHURT_BRIDGE_TOKEN")
        log('Ví dụ: $env:MIXHURT_BRIDGE_TOKEN="<token>"')
        sys.exit(1)

    dirs = [Path(d) for d in args.watch_dir]
    if not dirs:
        dirs = [Path.home() / "ViberDownloads"]

    # Tự động tạo thư mục mặc định nếu chưa có
    for d in dirs:
        try:
            d.mkdir(parents=True, exist_ok=True)
        except Exception:
            pass

    watch(args.token, args.group_name, dirs, args.interval, args.dry_run)


if __name__ == "__main__":
    main()
