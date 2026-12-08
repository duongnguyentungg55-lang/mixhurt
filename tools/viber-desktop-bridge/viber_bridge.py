#!/usr/bin/env python3
"""
Mix Hurt Wolka — Viber Desktop Group Bridge
Connects local Viber Desktop (Windows / macOS / Linux) to https://mixhurtwolka.shop/api/viber/ingest.
Strictly tags/filters group chats ("only group conversations") and pairs text + photos for
server-side AI OCR + automatic Mix Hurt Wolka logo watermarking + auto-publish.

Zero third-party Python packages required (Python 3.9+ stdlib only).
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import mimetypes
import os
import platform
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

DEFAULT_API_URL = os.environ.get("MIXHURT_API_URL", "https://mixhurtwolka.shop/api/viber/ingest")
DEFAULT_BRIDGE_TOKEN = os.environ.get("MIXHURT_BRIDGE_TOKEN", "")
DEFAULT_GROUP_NAME = os.environ.get("MIXHURT_VIBER_GROUP", "Nhóm nguồn hàng Viber")
STATE_FILE = Path.home() / ".mixhurt_viber_bridge_state.json"
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}


def load_state() -> dict:
    if STATE_FILE.exists():
        try:
            return json.loads(STATE_FILE.read_text("utf-8"))
        except Exception:
            pass
    return {"sent_hashes": []}


def save_state(state: dict) -> None:
    state["sent_hashes"] = state.get("sent_hashes", [])[-500:]
    STATE_FILE.write_text(json.dumps(state, ensure_ascii=False, indent=2), "utf-8")


def post_ingest(api_url: str, token: str, payload: dict) -> dict:
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        api_url,
        data=data,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
            "User-Agent": "MixHurtWolka-ViberBridge/1.0",
        },
    )
    with urllib.request.urlopen(req, timeout=45) as resp:
        return json.loads(resp.read().decode("utf-8"))


def file_to_data_url(path: Path) -> str | None:
    if not path.exists() or path.suffix.lower() not in IMAGE_EXTS:
        return None
    raw = path.read_bytes()
    if len(raw) == 0 or len(raw) > 8 * 1024 * 1024:
        return None
    mime, _ = mimetypes.guess_type(str(path))
    if mime not in ("image/jpeg", "image/png", "image/webp"):
        mime = "image/jpeg"
    return f"data:{mime};base64,{base64.b64encode(raw).decode('ascii')}"


def read_clipboard_text() -> str:
    sys_name = platform.system().lower()
    try:
        if sys_name == "windows":
            out = subprocess.check_output(
                ["powershell", "-NoProfile", "-Command", "Get-Clipboard -Format Text -Raw"],
                stderr=subprocess.DEVNULL,
                timeout=3,
            )
            return out.decode("utf-8", errors="ignore").strip()
        if sys_name == "darwin":
            out = subprocess.check_output(["pbpaste"], stderr=subprocess.DEVNULL, timeout=3)
            return out.decode("utf-8", errors="ignore").strip()
        for cmd in (["wl-paste", "-n"], ["xclip", "-o", "-selection", "clipboard"]):
            try:
                out = subprocess.check_output(cmd, stderr=subprocess.DEVNULL, timeout=3)
                return out.decode("utf-8", errors="ignore").strip()
            except Exception:
                continue
    except Exception:
        return ""
    return ""


def read_clipboard_image_data_url() -> str | None:
    sys_name = platform.system().lower()
    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
        tmp_path = Path(tf.name)
    try:
        if sys_name == "windows":
            ps = (
                "Add-Type -AssemblyName System.Windows.Forms;"
                "$img=[Windows.Forms.Clipboard]::GetImage();"
                f"if($img -ne $null){{$img.Save('{str(tmp_path)}',[System.Drawing.Imaging.ImageFormat]::Png);Write-Output 'OK'}}"
            )
            out = subprocess.check_output(
                ["powershell", "-NoProfile", "-Command", ps],
                stderr=subprocess.DEVNULL,
                timeout=5,
            )
            if b"OK" in out and tmp_path.exists() and tmp_path.stat().st_size > 0:
                return file_to_data_url(tmp_path)
        elif sys_name == "darwin":
            script = (
                'try\nset imgData to the clipboard as «class PNGf»\n'
                f'set fp to open for access POSIX file "{tmp_path}" with write permission\n'
                'write imgData to fp\nclose access fp\nreturn "OK"\nend try'
            )
            out = subprocess.check_output(
                ["osascript", "-e", script], stderr=subprocess.DEVNULL, timeout=5
            )
            if b"OK" in out and tmp_path.exists() and tmp_path.stat().st_size > 0:
                return file_to_data_url(tmp_path)
    except Exception:
        return None
    finally:
        tmp_path.unlink(missing_ok=True)
    return None


def find_viber_download_dirs() -> list[Path]:
    home = Path.home()
    candidates = [
        home / "Documents" / "ViberDownloads",
        home / "Downloads" / "ViberDownloads",
        home / "Pictures" / "Viber",
    ]
    sys_name = platform.system().lower()
    if sys_name == "windows":
        appdata = Path(os.environ.get("APPDATA", ""))
        if appdata.exists():
            candidates.extend((appdata / "ViberPC").glob("*/ReceivedFiles"))
    elif sys_name == "darwin":
        vdir = home / "Library" / "Application Support" / "ViberPC"
        if vdir.exists():
            candidates.extend(vdir.glob("*/ReceivedFiles"))
    else:
        vdir = home / ".ViberPC"
        if vdir.exists():
            candidates.extend(vdir.glob("*/ReceivedFiles"))
    return [p for p in candidates if p.exists() and p.is_dir()]


def find_viber_databases() -> list[Path]:
    home = Path.home()
    paths: list[Path] = []
    for base in (
        Path(os.environ.get("APPDATA", "")) / "ViberPC" if os.environ.get("APPDATA") else None,
        home / "Library" / "Application Support" / "ViberPC",
        home / ".ViberPC",
    ):
        if base and base.exists():
            paths.extend(base.glob("*/viber.db"))
    return [p for p in paths if p.is_file()]


def try_read_unencrypted_group_messages(db_path: Path, seen_hashes: set[str], group_filter: str) -> list[dict]:
    """
    Attempts to read unencrypted legacy Viber Desktop SQLite DB, strictly filtering GROUP chats only.
    Modern Viber Desktop encrypts viber.db (SQLCipher); if encrypted, raises OperationalError cleanly.
    """
    items: list[dict] = []
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        cur = conn.cursor()
        cur.execute("SELECT name FROM sqlite_master WHERE type='table'")
        tables = {r[0] for r in cur.fetchall()}
        if "ChatInfo" not in tables or "EventInfo" not in tables:
            return []

        query = """
            SELECT e.EventID, c.ChatID, COALESCE(c.Name, ''), COALESCE(e.Body, ''), COALESCE(c.Flags, 0)
            FROM EventInfo e
            JOIN ChatInfo c ON e.ChatID = c.ChatID
            WHERE (c.Flags & 1 = 1 OR COALESCE(c.Name, '') != '')
            ORDER BY e.TimeStamp DESC
            LIMIT 25
        """
        for event_id, chat_id, chat_name, body, flags in cur.execute(query):
            # Strict group check: skip 1-on-1 chats lacking group flag/name
            if not chat_name and flags == 0:
                continue
            if group_filter and group_filter.lower() not in chat_name.lower():
                continue
            ext_id = f"vdb_{chat_id}_{event_id}"
            digest = hashlib.sha256(ext_id.encode("utf-8")).hexdigest()
            if digest in seen_hashes or not (body or "").strip():
                continue
            items.append(
                {
                    "chatType": "group",
                    "chatId": str(chat_id),
                    "chatName": chat_name or "Viber Group",
                    "externalMsgId": ext_id,
                    "rawText": str(body).strip(),
                    "_hash": digest,
                }
            )
    finally:
        conn.close()
    return items


def run_watch_loop(args: argparse.Namespace) -> None:
    if not args.token:
        print("[ERROR] Missing Bridge Token. Copy it from Panel Admina -> Viber AI & Logo.")
        sys.exit(1)

    state = load_state()
    seen = set(state.get("sent_hashes", []))
    watch_dirs = find_viber_download_dirs()
    known_files: set[str] = set()
    for d in watch_dirs:
        for p in d.rglob("*"):
            if p.is_file() and p.suffix.lower() in IMAGE_EXTS:
                known_files.add(str(p))

    last_clip_text = read_clipboard_text()
    last_clip_text_time = time.time() if last_clip_text else 0.0
    last_clip_img_hash = ""
    sqlite_encrypted_warned = False

    print("============================================================")
    print(" Mix Hurt Wolka — Viber Group Bridge (Groups Only)")
    print(f" Target API : {args.api_url}")
    print(f" Group tag  : {args.group_name}")
    print(f" Watch dirs : {[str(d) for d in watch_dirs] or ['(Clipboard + Manual Watch)']}")
    print(" Usage:")
    print("   1. In Viber Desktop, open your supplier GROUP chat.")
    print("   2. Save/download photo to ViberDownloads OR Ctrl+C text + Copy image.")
    print("   3. Bridge automatically pairs text + photo and publishes with logo!")
    print(" Press Ctrl+C to stop.")
    print("============================================================")

    while True:
        try:
            # 1) Optional unencrypted SQLite check (only if --sqlite or auto)
            if args.mode in ("auto", "sqlite") and not sqlite_encrypted_warned:
                for db_path in find_viber_databases():
                    try:
                        db_items = try_read_unencrypted_group_messages(db_path, seen, args.group_filter)
                        for item in db_items:
                            h = item.pop("_hash")
                            res = post_ingest(args.api_url, args.token, item)
                            seen.add(h)
                            state.setdefault("sent_hashes", []).append(h)
                            save_state(state)
                            print(f"[SQLITE GROUP] Sent -> {res.get('results', [{}])[0].get('status')}")
                    except sqlite3.DatabaseError:
                        sqlite_encrypted_warned = True
                        print("[INFO] Modern Viber Desktop encrypts viber.db; using ViberDownloads + Clipboard mode.")
                        break

            # 2) Clipboard watcher (pair copied text + copied image within 20 seconds)
            if args.mode in ("auto", "clipboard"):
                clip_text = read_clipboard_text()
                if clip_text and clip_text != last_clip_text:
                    last_clip_text = clip_text
                    last_clip_text_time = time.time()
                    print(f"[CLIPBOARD TEXT] Captured ({len(clip_text)} chars): {clip_text[:60]}...")

                clip_img = read_clipboard_image_data_url()
                if clip_img:
                    img_hash = hashlib.sha256(clip_img.encode("ascii")).hexdigest()
                    if img_hash != last_clip_img_hash and img_hash not in seen:
                        last_clip_img_hash = img_hash
                        paired_text = last_clip_text if (time.time() - last_clip_text_time) <= 25 else ""
                        payload = {
                            "chatType": "group",
                            "chatId": f"clip_{args.group_name}",
                            "chatName": args.group_name,
                            "externalMsgId": f"clip_{img_hash[:24]}",
                            "rawText": paired_text,
                            "imageDataUrl": clip_img,
                        }
                        res = post_ingest(args.api_url, args.token, payload)
                        seen.add(img_hash)
                        state.setdefault("sent_hashes", []).append(img_hash)
                        save_state(state)
                        r0 = (res.get("results") or [{}])[0]
                        print(f"[CLIPBOARD GROUP] Uploaded -> status={r0.get('status')} | {r0.get('statusReason')}")

            # 3) ViberDownloads watcher
            if args.mode in ("auto", "watch-dir"):
                for d in find_viber_download_dirs():
                    for p in sorted(d.rglob("*"), key=lambda x: x.stat().st_mtime if x.exists() else 0):
                        if not p.is_file() or p.suffix.lower() not in IMAGE_EXTS:
                            continue
                        sp = str(p)
                        if sp in known_files:
                            continue
                        known_files.add(sp)
                        time.sleep(0.4)
                        data_url = file_to_data_url(p)
                        if not data_url:
                            continue
                        digest = hashlib.sha256(data_url.encode("ascii")).hexdigest()
                        if digest in seen:
                            continue
                        sidecar_txt = p.with_suffix(".txt")
                        paired_text = (
                            sidecar_txt.read_text("utf-8", errors="ignore").strip()
                            if sidecar_txt.exists()
                            else (last_clip_text if (time.time() - last_clip_text_time) <= 30 else "")
                        )
                        payload = {
                            "chatType": "group",
                            "chatId": f"dir_{d.name}",
                            "chatName": args.group_name,
                            "externalMsgId": f"file_{digest[:24]}",
                            "rawText": paired_text,
                            "imageDataUrl": data_url,
                        }
                        res = post_ingest(args.api_url, args.token, payload)
                        seen.add(digest)
                        state.setdefault("sent_hashes", []).append(digest)
                        save_state(state)
                        r0 = (res.get("results") or [{}])[0]
                        print(f"[VIBER FILE] {p.name} -> status={r0.get('status')} | {r0.get('statusReason')}")

        except urllib.error.HTTPError as err:
            print(f"[HTTP ERROR] {err.code}: {err.read().decode('utf-8', errors='ignore')}")
        except KeyboardInterrupt:
            print("\nStopped Viber Desktop Bridge.")
            break
        except Exception as exc:
            print(f"[WARN] {exc}")

        time.sleep(args.interval)


def main() -> None:
    parser = argparse.ArgumentParser(description="Mix Hurt Wolka Viber Group Desktop Bridge")
    parser.add_argument("--api-url", default=DEFAULT_API_URL, help="Ingest endpoint URL")
    parser.add_argument("--token", default=DEFAULT_BRIDGE_TOKEN, help="Bridge Bearer Token")
    parser.add_argument("--group-name", default=DEFAULT_GROUP_NAME, help="Label for imported Viber group")
    parser.add_argument("--group-filter", default="", help="Optional substring filter for group name")
    parser.add_argument(
        "--mode",
        choices=("auto", "clipboard", "watch-dir", "sqlite"),
        default="auto",
        help="Capture mode",
    )
    parser.add_argument("--interval", type=float, default=1.5, help="Polling interval in seconds")
    args = parser.parse_args()
    run_watch_loop(args)


if __name__ == "__main__":
    main()
