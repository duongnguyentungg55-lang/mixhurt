#!/usr/bin/env python3
"""
Mix Hurt Wolka — Viber Import Command
Tự động nhập sản phẩm từ nhóm Viber vào mixhurtwolka.shop.

Chạy trên Windows, Python 3 (không cần cài thư viện ngoài).

Cách dùng:
  # Lấy Bridge Token từ https://mixhurtwolka.shop → Panel Admina → Viber AI & Logo
  set MIXHURT_BRIDGE_TOKEN=<token_cua_ban>

  # Giám sát thư mục ViberDownloads (lưu ảnh từ nhóm Viber vào đây, kèm file .txt cùng tên nếu có mô tả)
  python scripts/viber-import.py --watch-dir "%USERPROFILE%\ViberDownloads" --group-name "Nguồn Sỉ Wólka"

  # Hoặc chỉ định nhiều thư mục
  python scripts/viber-import.py --watch-dir "C:\Viber\Group1" --watch-dir "C:\Viber\Group2" --group-name "Nhóm Sỉ"

Mỗi ảnh mới trong thư mục sẽ được gửi lên shop → AI OCR → cộng lãi → đóng logo → đăng sản phẩm.
"""

import argparse
import base64
import hashlib
import json
import mimetypes
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

API_URL = os.environ.get("MIXHURT_API_URL", "https://mixhurtwolka.shop/api/viber/ingest")
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
STATE_FILE = Path.home() / ".mixhurt_viber_import_state.json"


def load_state():
    if STATE_FILE.exists():
        try:
            return json.loads(STATE_FILE.read_text("utf-8"))
        except Exception:
            pass
    return {"sent_hashes": []}


def save_state(state):
    state["sent_hashes"] = state.get("sent_hashes", [])[-500:]
    STATE_FILE.write_text(json.dumps(state, ensure_ascii=False, indent=2), "utf-8")


def post_ingest(token, payload):
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        API_URL,
        data=data,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
            "User-Agent": "MixHurtWolka-ViberImport/1.0",
        },
    )
    with urllib.request.urlopen(req, timeout=45) as resp:
        return json.loads(resp.read().decode("utf-8"))


def file_to_data_url(path):
    raw = path.read_bytes()
    if len(raw) == 0 or len(raw) > 8 * 1024 * 1024:
        return None
    mime, _ = mimetypes.guess_type(str(path))
    if mime not in ("image/jpeg", "image/png", "image/webp"):
        mime = "image/jpeg"
    return f"data:{mime};base64,{base64.b64encode(raw).decode('ascii')}"


def watch_dir(token, group_name, watch_dirs, interval):
    state = load_state()
    seen = set(state.get("sent_hashes", []))
    known = set()

    print(f"[Viber Import] Đang giám sát {len(watch_dirs)} thư mục… (Ctrl+C để dừng)")
    print(f"[Viber Import] Group: {group_name}")

    while True:
        for d in watch_dirs:
            if not d.exists():
                continue
            for p in sorted(d.rglob("*"), key=lambda x: x.stat().st_mtime if x.exists() else 0):
                if not p.is_file() or p.suffix.lower() not in IMAGE_EXTS:
                    continue
                sp = str(p)
                if sp in known:
                    continue
                known.add(sp)

                time.sleep(0.3)
                data_url = file_to_data_url(p)
                if not data_url:
                    continue

                digest = hashlib.sha256(data_url.encode("ascii")).hexdigest()
                if digest in seen:
                    continue

                # File mô tả kèm theo (tên ảnh.txt)
                sidecar = p.with_suffix(".txt")
                paired_text = ""
                if sidecar.exists():
                    try:
                        paired_text = sidecar.read_text("utf-8", errors="ignore").strip()
                    except Exception:
                        paired_text = ""

                payload = {
                    "chatType": "group",
                    "chatId": f"dir_{d.name}",
                    "chatName": group_name,
                    "externalMsgId": f"file_{digest[:24]}",
                    "rawText": paired_text,
                    "imageDataUrl": data_url,
                }

                try:
                    res = post_ingest(token, payload)
                    r0 = (res.get("results") or [{}])[0]
                    print(f"[OK] {p.name} -> {r0.get('status')} | {r0.get('statusReason','')}")
                except urllib.error.HTTPError as err:
                    body = err.read().decode("utf-8", errors="ignore")
                    print(f"[HTTP {err.code}] {p.name}: {body[:200]}")
                except Exception as exc:
                    print(f"[ERR] {p.name}: {exc}")

                seen.add(digest)
                state.setdefault("sent_hashes", []).append(digest)
                save_state(state)

        time.sleep(interval)


def main():
    parser = argparse.ArgumentParser(description="Import sản phẩm từ nhóm Viber vào mixhurtwolka.shop")
    parser.add_argument("--token", default=os.environ.get("MIXHURT_BRIDGE_TOKEN", ""), help="Bridge Token (hoặc env MIXHURT_BRIDGE_TOKEN)")
    parser.add_argument("--group-name", default="Nguồn Sỉ Wólka", help="Tên nhãn nhóm Viber")
    parser.add_argument(
        "--watch-dir",
        action="append",
        default=[],
        help="Thư mục chứa ảnh Viber cần nhập (có thể lặp lại nhiều lần)",
    )
    parser.add_argument("--interval", type=float, default=2.0, help="Khoảng thời gian quét lại (giây)")
    args = parser.parse_args()

    if not args.token:
        print("Lỗi: Cần --token hoặc thiết lập env MIXHURT_BRIDGE_TOKEN")
        print("Ví dụ: set MIXHURT_BRIDGE_TOKEN=<token> && python scripts/viber-import.py --watch-dir ...")
        sys.exit(1)

    dirs = [Path(d) for d in args.watch_dir]
    if not dirs:
        dirs = [Path.home() / "ViberDownloads"]

    watch_dir(args.token, args.group_name, dirs, args.interval)


if __name__ == "__main__":
    main()
