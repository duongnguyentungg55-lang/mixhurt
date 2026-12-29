"""Optional Command Center bridge for standalone fb-autopilot (8s timeout, safe fallback)."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any, Callable
from urllib.request import Request, urlopen

from constants import SITE_URL
from trend_scorer import load_trends_inbox

COMMAND_CENTER_TIMEOUT_S = 8
USER_AGENT = "MixHurtWolka-FBAutopilot/1.0"


def resolve_command_center_api_key() -> str:
    for env_name in (
        "COMMAND_CENTER_API_KEY",
        "BOT_API_TOKEN",
        "SCRAPER_INGEST_API_KEY",
        "BRAIN_API_KEY",
    ):
        val = os.environ.get(env_name, "").strip()
        if val:
            return val
    return ""


def _default_http_request(
    method: str,
    url: str,
    headers: dict[str, str],
    body: dict[str, Any] | None,
    timeout: int,
) -> tuple[int, dict[str, Any]]:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = Request(url, data=data, headers=headers, method=method.upper())
    with urlopen(req, timeout=timeout) as resp:
        status = int(getattr(resp, "status", 200))
        raw = resp.read().decode("utf-8", errors="replace")
        parsed = json.loads(raw) if raw.strip() else {}
        return status, parsed if isinstance(parsed, dict) else {}


class CommandCenterClient:
    """Optional /command-center client wrapped in try/except with 8s timeout."""

    def __init__(
        self,
        *,
        site_url: str | None = None,
        api_key: str | None = None,
        timeout: int = COMMAND_CENTER_TIMEOUT_S,
        http_request: Callable[[str, str, dict[str, str], dict[str, Any] | None, int], tuple[int, dict[str, Any]]]
        | None = None,
    ) -> None:
        raw_url = (site_url or os.environ.get("COMMAND_CENTER_URL") or SITE_URL).strip()
        self.site_url = raw_url.rstrip("/")
        self.api_key = (api_key if api_key is not None else resolve_command_center_api_key()).strip()
        self.timeout = max(1, min(15, int(timeout)))
        self.http_request = http_request or _default_http_request

    def _headers(self, *, with_json: bool = False) -> dict[str, str]:
        headers = {
            "User-Agent": USER_AGENT,
            "X-API-Key": self.api_key,
        }
        if with_json:
            headers["Content-Type"] = "application/json"
        return headers

    @staticmethod
    def _is_explicitly_disabled(value: Any) -> bool:
        if value is False or value == 0:
            return True
        if isinstance(value, str) and value.strip().lower() in ("false", "0", "off", "no"):
            return True
        return False

    def check_autopilot_enabled(self, *, fb_live_flag: bool) -> tuple[bool, str]:
        """Check FB_LIVE switch + /api/internal/autopilot/status (fallback /api/admin/autopilot/status)."""
        if not fb_live_flag:
            return False, "fb_live_false"
        if not self.api_key:
            return True, "standalone_no_api_key"
        last_http_status: int | None = None
        had_error = False
        for path in ("/api/internal/autopilot/status", "/api/admin/autopilot/status"):
            try:
                url = f"{self.site_url}{path}"
                status, data = self.http_request("GET", url, self._headers(), None, self.timeout)
                if status >= 400 or not isinstance(data, dict):
                    last_http_status = status
                    continue
                if "fb_auto_post_enabled" in data:
                    if self._is_explicitly_disabled(data.get("fb_auto_post_enabled")):
                        return False, "command_center_disabled"
                    return True, "command_center_enabled"
                fb_cfg = data.get("fb")
                if isinstance(fb_cfg, dict) and "autopilot_enabled" in fb_cfg:
                    if self._is_explicitly_disabled(fb_cfg.get("autopilot_enabled")):
                        return False, "command_center_disabled"
                    return True, "command_center_enabled"
                if path == "/api/admin/autopilot/status":
                    return True, "command_center_enabled"
            except Exception:
                had_error = True
                continue
        if last_http_status is not None:
            return True, f"standalone_http_{last_http_status}"
        if had_error:
            return True, "standalone_timeout_or_error"
        return True, "command_center_enabled"

    def fetch_trend_inbox(self, local_path: Path | None) -> dict[str, Any]:
        """Merge optional /api/admin/trends/inbox with local trends-inbox.json fallback."""
        local_data = load_trends_inbox(local_path)
        keywords = [str(k).strip() for k in (local_data.get("keywords") or []) if str(k).strip()]
        hot_cats = [str(c).strip() for c in (local_data.get("hot_categories") or []) if str(c).strip()]
        boost_skus_raw = local_data.get("boost_skus") or []
        boost_skus: list[str] = (
            [str(s).strip().upper() for s in boost_skus_raw if str(s).strip()]
            if isinstance(boost_skus_raw, list)
            else []
        )

        if not self.api_key:
            return {
                "keywords": keywords,
                "hot_categories": hot_cats,
                "boost_skus": boost_skus,
                "source": "local_trends_inbox",
            }

        try:
            url = f"{self.site_url}/api/admin/trends/inbox"
            status, data = self.http_request("GET", url, self._headers(), None, self.timeout)
            if status >= 400 or not isinstance(data, dict):
                return {
                    "keywords": keywords,
                    "hot_categories": hot_cats,
                    "boost_skus": boost_skus,
                    "source": f"local_fallback_http_{status}",
                }

            merged_kw = list(dict.fromkeys([*keywords, *(str(k).strip() for k in (data.get("keywords") or []) if str(k).strip())]))
            merged_cats = list(dict.fromkeys([*hot_cats, *(str(c).strip() for c in (data.get("hot_categories") or []) if str(c).strip())]))
            merged_skus = list(dict.fromkeys([*boost_skus, *(str(s).strip().upper() for s in (data.get("boost_skus") or []) if str(s).strip())]))
            return {
                "keywords": merged_kw,
                "hot_categories": merged_cats,
                "boost_skus": merged_skus,
                "source": "command_center_merged",
            }
        except Exception:
            return {
                "keywords": keywords,
                "hot_categories": hot_cats,
                "boost_skus": boost_skus,
                "source": "local_fallback_error",
            }

    def send_alert(
        self,
        *,
        alert_type: str,
        severity: str,
        title: str,
        payload: dict[str, Any],
        ref_id: str | None = None,
    ) -> bool:
        """Send summary or error alert to POST /api/admin/alerts (never Telegram, 8s timeout)."""
        if not self.api_key:
            return False
        try:
            url = f"{self.site_url}/api/admin/alerts"
            body = {
                "alertType": alert_type,
                "severity": severity,
                "sourceCode": "fb-autopilot",
                "refId": ref_id,
                "title": title[:180],
                "payload": payload,
            }
            status, data = self.http_request("POST", url, self._headers(with_json=True), body, self.timeout)
            return status < 400 and bool(data.get("ok", True))
        except Exception:
            return False

    def enqueue_delayed_comment(
        self,
        *,
        fb_post_id: str,
        comment_text: str,
        delay_seconds: int = 45,
    ) -> bool:
        """Persist fallback First Comment into D1 fb_delayed_comments if +45s direct post fails."""
        if not self.api_key or not fb_post_id.strip() or not comment_text.strip():
            return False
        try:
            url = f"{self.site_url}/api/admin/fb/delayed-comments"
            body = {
                "fb_post_id": fb_post_id.strip(),
                "comment_text": comment_text,
                "delay_seconds": delay_seconds,
            }
            status, data = self.http_request("POST", url, self._headers(with_json=True), body, self.timeout)
            return status < 400 and bool(data.get("ok"))
        except Exception:
            return False
