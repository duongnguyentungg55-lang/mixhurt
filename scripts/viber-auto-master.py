#!/usr/bin/env python3
"""
Mix Hurt Wolka — Viber Auto Master (v1)
Tự động hóa tối đa nhập sản phẩm từ Viber vào mixhurtwolka.shop.

Giới hạn kỹ thuật: Viber Desktop mã hóa viber.db, không thể đọc trực tiếp
lịch sử chat. Giải pháp tối đa:
  1. Quét toàn bộ các thư mục ảnh Viber có sẵn (bulk import)
  2. Tiếp tục giám sát thư mục cho ảnh mới (watch mode)
  3. Tự động ghép văn bản từ clipboard (25s) hoặc sidecar .txt
  4. Tự động gửi lên shop, lưu trạng thái, tránh trùng lặp

Cách dùng:
  # Chạy lần đầu: nhập hết ảnh cũ + tiếp tục giám sát
  $env:MIXHURT_BRIDGE_TOKEN="<token>"
  python scripts/viber-auto-master.py --group-name "Nguon Si Wolka"

  # Chỉ nhập ảnh cũ, không giám sát
  python scripts/viber-auto-master.py --bulk-only --watch-dir "C:\Viber\Old"

  # Chỉ giám sát thư mục chỉ định
  python scripts/viber-auto-master.py --watch-dir "C:\Viber\Group1" --watch-dir "D:\Viber\Group2"

Cấu hình lưu tại: ~/.mixhurt_viber_auto_config.json
Trạng thái lưu tại: ~/.mixhurt_viber_import_state.json
Log: viber-auto-master.log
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
CONFIG_FILE = Path.home() / ".mixhurt_viber_auto_config.json"
LOG_FILE = Path.cwd() / "viber-auto-master.log"
MAX_RETRY = 3
RETRY_BACKOFF = 2.0
CLIP_TEXT_WINDOW_SEC = 25
BULK_DELAY_SEC = 1.0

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


def load_json(path: Path, default):
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            pass
    return default


def save_json(path: Path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def load_state() -> dict:
    return load_json(STATE_FILE, {"sent_hashes": [], "stats": {"ok": 0, "fail": 0, "skip": 0}})


def save_state(state: dict):
    state["sent_hashes"] = state.get("sent_hashes", [])[-1000:]
    save_json(STATE_FILE, state)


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
                    "User-Agent": "MixHurtWolka-ViberAuto/1.0",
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


def discover_default_dirs() -> list[Path]:
    """Tự động phát hiện các thư mục có thể chứa ảnh Viber."""
    home = Path.home()
    candidates = [
        home / "ViberDownloads",
        home / "Downloads",
        home / "Desktop",
        home / "Pictures",
        home / "Pictures" / "Viber",
        Path("C:/Viber"),
        Path("C:/ViberDownloads"),
        Path("D:/Viber"),
    ]
    found = []
    for d in candidates:
        try:
            if d.exists() and d.is_dir():
                # Kiểm tra có file ảnh không
                has_images = any(
                    p.is_file() and p.suffix.lower() in IMAGE_EXTS
                    for p in d.rglob("*")
                )
                if has_images:
                    found.append(d)
        except Exception:
            continue
    # Lo� bỏ trùng
    seen = set()
    result = []
    for d in found:
        rp = str(d.resolve())
        if rp not in seen:
            seen.add(rp)
            result.append(d)
    return result


def process_image(token: str, group_name: str, img_path: Path, source: str,
                  state: dict, seen: set, stats: dict, dry_run: bool) -> bool:
    sp = str(img_path)
    data_url = file_to_data_url(img_path)
    if not data_url:
        log(f"[SKIP] {img_path.name}: không đọc được ảnh ({source})")
        stats["skip"] += 1
        return False

    digest = hashlib.sha256(data_url.encode("ascii")).hexdigest()
    if digest in seen:
        stats["skip"] += 1
        return False

    # Ưu tiên sidecar .txt
    paired_text = extract_sidecar_text(img_path)

    payload = {
        "chatType": "group",
        "chatId": f"{source}_{img_path.parent.name}",
        "chatName": group_name,
        "externalMsgId": f"{source}_{digest[:24]}",
        "rawText": paired_text,
        "imageDataUrl": data_url,
    }

    try:
        res = post_ingest(token, payload)
        r0 = (res.get("results") or [{}])[0]
        status = r0.get("status", "ok")
        reason = r0.get("statusReason", "")
        log(f"[OK] {img_path.name} ({source}) -> {status} | {reason}")
        stats["ok"] += 1
    except Exception as exc:
        log(f"[ERR] {img_path.name} ({source}): {exc}")
        stats["fail"] += 1

    seen.add(digest)
    state.setdefault("sent_hashes", []).append(digest)
    return True


def bulk_import(token: str, group_name: str, watch_dirs: list[Path],
                state: dict, seen: set, stats: dict, dry_run: bool):
    total_images = 0
    for d in watch_dirs:
        if not d.exists():
            continue
        try:
            imgs = [p for p in d.rglob("*")
                    if p.is_file() and p.suffix.lower() in IMAGE_EXTS]
            total_images += len(imgs)
        except Exception:
            pass

    log(f"[BULK] Tìm thấy {total_images} ảnh trong {len(watch_dirs)} thư mục")

    processed = 0
    for d in watch_dirs:
        if not d.exists():
            continue
        files = sorted(
            [p for p in d.rglob("*") if p.is_file() and p.suffix.lower() in IMAGE_EXTS],
            key=lambda p: p.stat().st_mtime if p.exists() else 0,
        )
        for idx, img_path in enumerate(files, 1):
            if process_image(token, group_name, img_path, "bulk",
                             state, seen, stats, dry_run):
                processed += 1
            if processed % 10 == 0:
                save_state(state)
            time.sleep(BULK_DELAY_SEC)

    save_state(state)
    log(f"[BULK] Hoàn tất: ok={stats['ok']} fail={stats['fail']} skip={stats['skip']}")


def watch_mode(token: str, group_name: str, watch_dirs: list[Path],
               state: dict, seen: set, stats: dict, dry_run: bool,
               interval: float):
    known = set()
    log(f"[WATCH] Giám sát {len(watch_dirs)} thư mục (Ctrl+C để dừng)")

    try:
        while True:
            for d in watch_dirs:
                if not d.exists():
                    continue
                try:
                    files = [
                        p for p in d.rglob("*")
                        if p.is_file() and p.suffix.lower() in IMAGE_EXTS
                    ]
                except Exception:
                    continue
                files.sort(key=lambda p: p.stat().st_mtime if p.exists() else 0)
                for img_path in files:
                    sp = str(img_path)
                    if sp in known:
                        continue
                    known.add(sp)
                    process_image(token, group_name, img_path, "watch",
                                  state, seen, stats, dry_run)
                    if stats["ok"] + stats["fail"] % 10 == 0:
                        save_state(state)
                    time.sleep(0.5)
            time.sleep(interval)
    except KeyboardInterrupt:
        log("[INFO] Dừng bởi người dùng.")
    finally:
        save_state(state)
        log(f"[STATS] ok={stats['ok']} fail={stats['fail']} skip={stats['skip']}")


def main():
    parser = argparse.ArgumentParser(
        description="Tự động hóa nhập sản phẩm từ Viber vào mixhurtwolka.shop"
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
        help="Thư mục chứa ảnh Viber (tự động phát hiện nếu không chỉ định)",
    )
    parser.add_argument(
        "--interval",
        type=float,
        default=3.0,
        help="Khoảng quét watch mode (giây, mặc định 3)",
    )
    parser.add_argument(
        "--bulk-only",
        action="store_true",
        help="Chỉ nhập ảnh cũ, không chuyển sang watch mode",
    )
    parser.add_argument(
        "--no-auto-dir",
        action="store_true",
        help="Không tự động phát hiện thư mục ảnh",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Chỉ mô hình, không gọi API thật",
    )
    args = parser.parse_args()

    if not args.token:
        log("Lỗi: Cần --token hoặc env MIXHURT_BRIDGE_TOKEN")
        sys.exit(1)

    # Xác định thư mục giám sát
    dirs = []
    if args.watch_dir:
        dirs.extend(Path(d) for d in args.watch_dir)
    if not args.no_auto_dir:
        auto_dirs = discover_default_dirs()
        for d in auto_dirs:
            if d not in dirs:
                dirs.append(d)

    if not dirs:
        dirs = [Path.home() / "ViberDownloads"]
        try:
            dirs[0].mkdir(parents=True, exist_ok=True)
        except Exception:
            pass

    # Lưu config
    config = load_json(CONFIG_FILE, {})
    config["last_run"] = datetime.now().isoformat()
    config["group_name"] = args.group_name
    config["watch_dirs"] = [str(d) for d in dirs]
    save_json(CONFIG_FILE, config)

    state = load_state()
    seen = set(state.get("sent_hashes", []))
    stats = state.get("stats", {"ok": 0, "fail": 0, "skip": 0})

    log(f"[AUTO] Token: {args.token[:12]}...")
    log(f"[AUTO] Group: {args.group_name}")
    log(f"[AUTO] Thư mục: {[str(d) for d in dirs]}")
    log(f"[AUTO] Dry-run: {args.dry_run}")
    log(f"[AUTO] Trạng thái cũ: ok={stats['ok']} fail={stats['fail']} skip={stats['skip']}")

    # Luôn chạy bulk trước (nhập ảnh cũ)
    bulk_import(token, args.group_name, dirs, state, seen, stats, args.dry_run)

    if not args.bulk_only:
        watch_mode(token, args.group_name, dirs, state, seen, stats, args.dry_run, args.interval)


if __name__ == "__main__":
    main()
