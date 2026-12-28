"""CLI entrypoint for Mix Hurt Wolka standalone Facebook B2B Autopilot."""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

_MODULE_DIR = Path(__file__).resolve().parent
if str(_MODULE_DIR) not in sys.path:
    sys.path.insert(0, str(_MODULE_DIR))

from catalog_client import CatalogClient
from command_center_client import CommandCenterClient
from constants import DEFAULT_MESSENGER_URL, FB_PAGE_ID, MAX_ALBUM_PHOTOS, MIN_TREND_SCORE, SITE_URL
from publisher import get_weekday_theme, prepare_album_draft, publish_album_two_phase
from trend_scorer import init_or_check_pinned_page, select_top_products


def load_history(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {"posts": [], "posted_skus": {}, "last_hook": None, "pinned_post_id": None}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            data.setdefault("posts", [])
            data.setdefault("posted_skus", {})
            data.setdefault("last_hook", None)
            data.setdefault("pinned_post_id", None)
            return data
    except (OSError, json.JSONDecodeError):
        pass
    return {"posts": [], "posted_skus": {}, "last_hook": None, "pinned_post_id": None}


def save_history(path: Path, history: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(history, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def record_published_album(history: dict[str, Any], result: dict[str, Any]) -> dict[str, Any]:
    stamp = str(result.get("published_at") or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"))
    skus = [str(p["sku"]).upper() for p in result.get("photos", [])]
    categories = sorted({str(p.get("category") or "") for p in result.get("photos", []) if p.get("category")})

    posted_skus = dict(history.get("posted_skus") or {})
    for sku in skus:
        posted_skus[sku] = stamp

    posts = list(history.get("posts") or [])
    posts.append(
        {
            "post_id": result.get("post_id", ""),
            "published_at": stamp,
            "hook_code": result.get("hook_code"),
            "weekday_code": result.get("weekday_code"),
            "skus": skus,
            "categories": categories,
            "comment_id": result.get("comment_id", ""),
            "comment_status": result.get("comment_status", ""),
            "dry_run": False,
        }
    )

    return {
        **history,
        "posts": posts[-120:],
        "posted_skus": posted_skus,
        "last_hook": result.get("hook_code"),
    }


def main(argv: list[str] | None = None) -> int:
    module_dir = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description="Mix Hurt Wolka Standalone Facebook B2B Autopilot")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dry-run", action="store_true", help="Run full pipeline without Graph API writes (default)")
    mode.add_argument("--live", action="store_true", help="Publish live to Facebook (requires FB_LIVE=true & FB_PAGE_TOKEN)")
    parser.add_argument("--init-page", action="store_true", help="Create or verify pinned B2B intro post on Page")
    parser.add_argument("--site-url", default=SITE_URL)
    parser.add_argument("--history", default=str(module_dir / "post-history.json"))
    parser.add_argument("--trends-inbox", default=str(module_dir / "trends-inbox.json"))
    parser.add_argument("--media-dir", default=str(module_dir / "out" / "media"))
    parser.add_argument("--out", default=str(module_dir / "out" / "plan.json"))
    parser.add_argument("--max-photos", type=int, default=MAX_ALBUM_PHOTOS)
    parser.add_argument("--min-score", type=int, default=MIN_TREND_SCORE)
    args = parser.parse_args(argv)

    is_live = bool(args.live)
    fb_live_flag = os.environ.get("FB_LIVE", "false").strip().lower() == "true"
    cc_client = CommandCenterClient(site_url=args.site_url)

    if is_live:
        allowed, reason = cc_client.check_autopilot_enabled(fb_live_flag=fb_live_flag)
        if not allowed:
            if reason == "command_center_disabled":
                print("AUTOPILOT_SKIPPED: disabled in /command-center (admin_fb_config.autopilot_enabled=false)")
                return 0
            print("FB_LIVE is not 'true' — blocking live Graph API calls safely.", file=sys.stderr)
            return 3

    history_path = Path(args.history)
    history = load_history(history_path)
    page_id = (os.environ.get("FB_PAGE_ID") or FB_PAGE_ID).strip() or FB_PAGE_ID
    fb_token = os.environ.get("FB_PAGE_TOKEN", "").strip()

    try:
        if args.init_page:
            pin_res = init_or_check_pinned_page(
                page_id=page_id,
                token=fb_token,
                dry_run=not is_live,
                fb_live=fb_live_flag,
                history=history,
            )
            if is_live and pin_res.get("pinned_post_id"):
                history["pinned_post_id"] = pin_res["pinned_post_id"]
                save_history(history_path, history)
                cc_client.send_alert(
                    alert_type="FB_AUTOPILOT",
                    severity="info",
                    title=f"FB Pinned Intro Post: {pin_res['status']}",
                    payload={"page_id": page_id, "pinned_post_id": pin_res["pinned_post_id"]},
                    ref_id=str(pin_res["pinned_post_id"]),
                )
            out_path = Path(args.out)
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_text(json.dumps(pin_res, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            print(f"INIT_PAGE_OK: status={pin_res['status']} page_id={page_id}")
            return 0

        now = datetime.now(timezone.utc)
        day_code, _, _ = get_weekday_theme(now)
        allow_sunday_repost = day_code == "CN"

        client = CatalogClient(site_url=args.site_url)
        products = client.fetch_products()
        trends_inbox = cc_client.fetch_trend_inbox(Path(args.trends_inbox))

        scored = select_top_products(
            products,
            history=history,
            trends_inbox=trends_inbox,
            min_score=args.min_score,
            limit=max(1, min(MAX_ALBUM_PHOTOS, args.max_photos)),
            now=now,
            allow_repost_older_than_14d=allow_sunday_repost,
        )
        if not scored:
            msg = "NO_ELIGIBLE_PRODUCTS: 0 products cleared Trend Score >= 60"
            print(msg, file=sys.stderr)
            if is_live:
                cc_client.send_alert(
                    alert_type="OPS_FAILURE",
                    severity="warn",
                    title="FB Autopilot skipped: 0 eligible MHW products",
                    payload={"candidates": len(products)},
                    ref_id=now.strftime("%Y-%m-%d"),
                )
            return 2

        draft = prepare_album_draft(
            scored,
            catalog_client=client,
            media_dir=Path(args.media_dir),
            history=history,
            messenger_url=os.environ.get("MESSENGER_URL", DEFAULT_MESSENGER_URL),
            now=now,
        )
        result = publish_album_two_phase(
            draft,
            history=history,
            dry_run=not is_live,
            fb_live=fb_live_flag,
            page_id=page_id,
            token=fb_token,
            now=now,
            delayed_comment_fallback=lambda post_id, text: cc_client.enqueue_delayed_comment(
                fb_post_id=post_id,
                comment_text=text,
                delay_seconds=45,
            ),
        )

        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

        if is_live and result.get("live"):
            updated_history = record_published_album(history, result)
            save_history(history_path, updated_history)
            cc_client.send_alert(
                alert_type="FB_AUTOPILOT",
                severity="info" if result.get("comment_status") == "posted" else "warn",
                title=f"FB 20-Photo Album Posted ({result['weekday_code']}/Hook {result['hook_code']})",
                payload={
                    "post_id": result.get("post_id"),
                    "photo_count": len(result.get("photos", [])),
                    "comment_status": result.get("comment_status"),
                    "copy_source": result.get("copy_source"),
                    "trends_source": trends_inbox.get("source"),
                },
                ref_id=str(result.get("post_id") or now.isoformat()),
            )

        print(
            f"AUTOPILOT_OK: mode={result['mode']} source={client.last_source} "
            f"trends={trends_inbox.get('source')} candidates={len(products)} "
            f"selected={len(result['photos'])} hook={result['hook_code']} "
            f"theme={result['weekday_code']} copy={result['copy_source']} out={out_path}"
        )
        return 0
    except Exception as exc:
        if is_live:
            cc_client.send_alert(
                alert_type="OPS_FAILURE",
                severity="critical",
                title="FB Autopilot live run failed",
                payload={"error": str(exc)[:300]},
                ref_id=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H"),
            )
        raise


if __name__ == "__main__":
    raise SystemExit(main())
