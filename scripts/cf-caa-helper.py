#!/usr/bin/env python3
"""Cloudflare CAA helper for mixhurtwolka.shop.

Actions (via GitHub Actions workflow_dispatch or local env):
  list    - print current CAA records for apex and www (read-only, no secrets printed)
  add-www - add the standard 12 CAA records to www.mixhurtwolka.shop (requires CONFIRM=ADD_WWW_CAA)

Design notes:
- Never prints the API token. Errors from the API are redacted of any header/token context.
- Idempotent: existing records with the same content are not re-added.
- Uses the Cloudflare API v4 with the account-scoped API token.
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

API_BASE = "https://api.cloudflare.com/client/v4"
APEX = "mixhurtwolka.shop"
WWW = "www.mixhurtwolka.shop"
TTL_AUTO = "auto"

# The 6 allowed CAs (issue + issuewild), exactly matching the apex set.
CA_ISSUERS = [
    "comodoca.com",
    "digicert.com; cansignhttpexchanges=yes",
    "letsencrypt.org",
    "pki.goog; cansignhttpexchanges=yes",
    "sectigo.com",
    "ssl.com",
]


def desired_records() -> list[dict]:
    out: list[dict] = []
    for ca in CA_ISSUERS:
        out.append(
            {
                "type": "CAA",
                "name": APEX,
                "content": f"0 issue \"{ca}\"",
                "ttl": TTL_AUTO,
            }
        )
        out.append(
            {
                "type": "CAA",
                "name": WWW,
                "content": f"0 issue \"{ca}\"",
                "ttl": TTL_AUTO,
            }
        )
        out.append(
            {
                "type": "CAA",
                "name": APEX,
                "content": f"0 issuewild \"{ca}\"",
                "ttl": TTL_AUTO,
            }
        )
        out.append(
            {
                "type": "CAA",
                "name": WWW,
                "content": f"0 issuewild \"{ca}\"",
                "ttl": TTL_AUTO,
            }
        )
    return out


def log(msg: str) -> None:
    print(msg, flush=True)


def api_token() -> str:
    token = os.environ.get("CLOUDFLARE_API_TOKEN", "")
    if not token:
        log("ERROR: CLOUDFLARE_API_TOKEN is not set.")
        sys.exit(2)
    return token


def api(method: str, path: str, token: str, payload: dict | None = None) -> dict:
    url = f"{API_BASE}{path}"
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Authorization", f"Bearer {token}")
    req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            body = resp.read().decode()
    except urllib.error.HTTPError as e:
        # Do not leak request headers (Authorization) in output.
        body = e.read().decode(errors="replace")
        try:
            err = json.loads(body)
        except Exception:
            err = {"errors": [{"message": body[:500]}]}
        log(f"HTTP {e.code} for {method} {path}: {json.dumps(err, ensure_ascii=False)}")
        sys.exit(3)
    except urllib.error.URLError as e:
        log(f"Network error for {method} {path}: {e.__class__.__name__}")
        sys.exit(4)
    try:
        return json.loads(body)
    except Exception:
        log(f"Non-JSON response for {method} {path}: {body[:500]}")
        sys.exit(5)


def zone_id_for(zone_name: str, token: str) -> str:
    # Use the account-level zones list scoped by name.
    path = f"/zones?name={urllib.parse.quote(zone_name)}&per_page=1"
    result = api("GET", path, token)
    if not result.get("success"):
        log(f"ERROR: could not resolve zone {zone_name}: {result.get('errors')}")
        sys.exit(6)
    zones = result.get("result") or []
    if not zones:
        log(f"ERROR: zone {zone_name} not found for this token.")
        sys.exit(7)
    return zones[0]["id"]


def list_caa(zone_id: str, token: str, zone_name: str) -> list[dict]:
    path = f"/zones/{zone_id}/dns_records?type=CAA&per_page=100"
    result = api("GET", path, token)
    if not result.get("success"):
        log(f"ERROR: listing CAA for {zone_name} failed: {result.get('errors')}")
        sys.exit(8)
    records = result.get("result") or []
    info = result.get("result_info") or {}
    log(f"-- CAA for {zone_name}: {len(records)} record(s) (result_info={json.dumps(info, ensure_ascii=False)}) --")
    for r in records:
        log(f"  {r.get('type')} {r.get('name')} ttl={r.get('ttl')} content={r.get('content')!r}")
    return records


def same_content(r: dict, content: str, name: str) -> bool:
    return (
        r.get("type") == "CAA"
        and (r.get("name") or "").rstrip(".") == name
        and (r.get("content") or "") == content
    )


def add_records(zone_id: str, token: str, zone_name: str, to_add: list[dict]) -> None:
    existing = list_caa(zone_id, token, zone_name)
    existing_keys = {(r.get("name", "").rstrip("."), r.get("content", "")) for r in existing}
    pending = [r for r in to_add if (r["name"], r["content"]) not in existing_keys]
    if not pending:
        log(f"No new CAA records needed for {zone_name}.")
        return
    created: list[str] = []
    for rec in pending:
        payload = {k: rec[k] for k in ("type", "name", "content", "ttl") if k in rec}
        result = api("POST", f"/zones/{zone_id}/dns_records", token, payload)
        if not result.get("success"):
            log(f"ERROR: create failed for {payload}: {result.get('errors')}")
            sys.exit(9)
        new_id = result.get("result", {}).get("id")
        created.append(new_id)
        log(f"Created CAA {payload['content']!r} on {zone_name} (id={new_id})")
    log(f"Done: {len(created)} record(s) created on {zone_name}.")


def main() -> None:
    action = os.environ.get("ACTION", "list").strip()
    confirm = os.environ.get("CONFIRM", "").strip()
    token = api_token()

    if action == "list-all":
        result = api("GET", "/zones?per_page=50", token)
        zones = result.get("result") or []
        for z in zones:
            if z.get("name") != APEX:
                continue
            log(f"== zone id={z.get('id')} status={z.get('status')} name={z.get('name')} name_servers={z.get('name_servers')} ==")
            list_caa(z.get("id"), token, f"{APEX} [zone {z.get('id')}]")
        return

    if action == "zones":
        result = api("GET", "/zones?per_page=50", token)
        if not result.get("success"):
            log(f"ERROR: listing zones failed: {result.get('errors')}")
            sys.exit(13)
        for z in result.get("result") or []:
            log(f"  zone id={z.get('id')} name={z.get('name')} status={z.get('status')}")
        return

    if action == "list":
        apex_id = zone_id_for(APEX, token)
        www_id = zone_id_for(WWW, token) if www_resolves(WWW, token) else None
        list_caa(apex_id, token, APEX)
        if www_id:
            list_caa(www_id, token, WWW)
        else:
            log(f"NOTE: zone {WWW} not resolvable via this token; skipping www listing.")
        return

    if action == "add-www":
        if confirm != "ADD_WWW_CAA":
            log("Refusing: action=add-www requires CONFIRM=ADD_WWW_CAA.")
            sys.exit(10)
        apex_id = zone_id_for(APEX, token)
        if not www_resolves(WWW, token):
            log(f"ERROR: {WWW} not found in this account; refusing to add CAA there.")
            sys.exit(11)
        www_id = zone_id_for(WWW, token)
        # Build the desired set, but only for www (apex untouched).
        desired = [r for r in desired_records() if r["name"] == WWW]
        add_records(www_id, token, WWW, desired)
        return

    log(f"ERROR: unknown action {action!r}. Use 'list' or 'add-www'.")
    sys.exit(12)


def www_resolves(name: str, token: str) -> bool:
    """Return True if the zone exists in this token's scope."""
    try:
        zone_id_for(name, token)
        return True
    except SystemExit:
        return False


if __name__ == "__main__":
    main()