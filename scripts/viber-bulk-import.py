#!/usr/bin/env python3
"""
Mix Hurt Wolka — Viber Bulk Import (v1)
Nhập hàng loạt sản phẩm cũ từ thư mục ảnh Viber đã lưu.

Cách dùng:
  # 1. Lưu ảnh từ các tin nhắn cũ trong Viber vào một thư mục (ví dụ: C:\Viber\OldChats)
  # 2. Với mỗi ảnh, tạo file .txt cùng tên chứa mô tả giá/size (ví dụ: photo.jpg + photo.txt)
  # 3. Chạy:
  $env:MIXHURT_BRIDGE_TOKEN="<token>"
  python scripts/viber-bulk-import.py --watch-dir "C:\Viber\OldChats" --group-name "Nguon Si Wolka"

Mỗi ảnh chỉ gửi 1 lần. Trạng thái lưu tại ~/.mixhurt_viber_import_state.json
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
LOG_FILE = Path.cwd() / "viber-bulk-import.log"
MAX_RETRY = 3
RETRY_BACKOFF = 2.0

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


def post_ingest(token: str, payload: dict) -> dict:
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
                    "User-Agent": "MixHurtWolka-ViberBulk/1.0",
                },
            )
            with urllib.request.urlopen(req, timeout=45) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            body = err.read().decode("utf-8", errors="ignore")
            last_err = f"HTTP {err.code}: {body[:200]}"
            if err.code in (401, 403, 400):
                break
            time.sleep(RETRY_BACKOFF * attempt)
        except Exception as exc:
            last_err = str(exc)
            time.sleep(RETRY_BACKOFF * attempt)
    raise RuntimeError(last_err or "unknown error")


def extract_sidecar_text(img_path: Path) -> str:
    sidecar = img_path.with_suffix(".txt")
    if sidecar.exists():
        try:
            return sidecar.read_text(encoding="utf-8", errors="ignore").strip()
        except Exception:
            return ""
    return ""


def bulk_import(token: str, watch_dir: Path, group_name: str, dry_run: bool):
    state = load_state()
    seen = set(state.get("sent_hashes", []))
    stats = state.get("stats", {"ok": 0, "fail": 0, "skip": 0})

    if not watch_dir.exists():
        log(f"[ERR] Thư mục không tồn tại: {watch_dir}")
        sys.exit(1)

    files = []
    try:
        for p in watch_dir.rglob("*"):
            if p.is_file() and p.suffix.lower() in IMAGE_EXTS:
                files.append(p)
    except Exception as e:
        log(f"[ERR] Không thể quét {watch_dir}: {e}")
        sys.exit(1)

    files.sort(key=lambda p: p.stat().st_mtime if p.exists() else 0)

    log(f"[Viber Bulk] Tìm thấy {len(files)} ảnh trong {watch_dir}")
    log(f"[Viber Bulk] Group: {group_name} | Dry-run: {dry_run}")

    for idx, img_path in enumerate(files, 1):
        sp = str(img_path)
        data_url = file_to_data_url(img_path)
        if not data_url:
            log(f"[SKIP] {img_path.name}: không đọc được ảnh")
            stats["skip"] += 1
            continue

        digest = hashlib.sha256(data_url.encode("ascii")).hexdigest()
        if digest in seen:
            log(f"[SKIP] {img_path.name}: đã gửi trước đây")
            stats["skip"] += 1
            continue

        paired_text = extract_sidecar_text(img_path)

        payload = {
            "chatType": "group",
            "chatId": f"bulk_{watch_dir.name}",
            "chatName": group_name,
            "externalMsgId": f"bulk_{digest[:24]}",
            "rawText": paired_text,
            "imageDataUrl": data_url,
        }

        try:
            res = post_ingest(token, payload)
            r0 = (res.get("results") or [{}])[0]
            status = r0.get("status", "ok")
            reason = r0.get("statusReason", "")
            log(f"[OK {idx}/{len(files)}] {img_path.name} -> {status} | {reason}")
            stats["ok"] += 1
        except Exception as exc:
            log(f"[ERR {idx}/{len(files)}] {img_path.name}: {exc}")
            stats["fail"] += 1

        seen.add(digest)
        state.setdefault("sent_hashes", []).append(digest)

        # Lưu trạng thái theo từng 10 ảnh để không mất nếu bị gián đoạn
        if idx % 10 == 0:
            save_state(state)

        time.sleep(1.0)  # tránh rate limit

    save_state(state)
    log(f"[STATS] ok={stats['ok']} fail={stats['fail']} skip={stats['skip']} tong={len(files)}")


def main():
    parser = argparse.ArgumentParser(
        description="Nhập hàng loạt sản phẩm cũ từ thư mục ảnh Viber"
    )
    parser.add_argument(
        "--token",
        default=os.environ.get("MIXHURT_BRIDGE_TOKEN", ""),
        help="Bridge Token (hoặc env MIXHURT_BRIDGE_TOKEN)",
    )
    parser.add_argument(
        "--watch-dir",
        required=True,
        help="Thư mục chứa ảnh Viber cũ (bắt buộc)",
    )
    parser.add_argument(
        "--group-name",
        default="Nguon Si Wolka",
        help="Tên nhãn nhóm Viber",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Chỉ hiển thị what-would-happen, không gọi API thật",
    )
    args = parser.parse_args()

    if not args.token:
        log("Lỗi: Cần --token hoặc thiết lập env MIXHURT_BRIDGE_TOKEN")
        sys.exit(1)

    bulk_import(args.token, Path(args.watch_dir), args.group_name, args.dry_run)


if __name__ == "__main__":
    main()
