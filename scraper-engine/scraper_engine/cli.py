"""CLI Bot 1: probe (safe HEAD/GET) and ingest (JSONL -> Worker).

Examples:
  python -m scraper_engine.cli --mode probe
  python -m scraper_engine.cli --mode ingest --input out/offers.jsonl
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

import requests

from .ingest import env_ingest_config, ingest_file
from .slow_mode import SlowMode, is_blocked_status, looks_like_captcha

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SOURCES = ROOT / "sources.json"
UA = "Mozilla/5.0 (compatible; MixHurtWolkaBot/1.0; +https://mixhurtwolka.shop)"


def load_sources(path: Path = DEFAULT_SOURCES) -> dict:
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def probe(sources: dict, timeout: int = 20) -> int:
    session = requests.Session()
    session.headers.update({"User-Agent": UA, "Accept-Language": "pl,en;q=0.8"})
    blocked = 0
    for source in sources["sources"]:
        url = source.get("probe_url") or f"https://{source['domain']}/"
        try:
            resp = session.get(url, timeout=timeout, allow_redirects=True)
        except requests.RequestException as exc:
            print(f"{source['id']}: ERROR {exc}")
            blocked += 1
            continue
        bad = is_blocked_status(resp.status_code) or looks_like_captcha(resp.text[:4000])
        print(
            f"{source['id']}: HTTP {resp.status_code} bytes={len(resp.content)}"
            f"{' BLOCKED' if bad else ''}"
        )
        if bad:
            blocked += 1
    print(f"\nProbes: {len(sources['sources'])}  blocked/errors: {blocked}")
    return 0 if blocked == 0 else 2


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="scraper_engine.cli")
    parser.add_argument("--mode", choices=["probe", "ingest", "check"], required=True)
    parser.add_argument("--input", help="JSONL z ofert (tryb ingest)")
    parser.add_argument("--sources", default=str(DEFAULT_SOURCES))
    parser.add_argument("--timeout", type=int, default=20)
    args = parser.parse_args(argv)

    sources = load_sources(Path(args.sources))
    if args.mode == "check":
        print(f"sources={len(sources['sources'])} blacklist={len(sources['blacklist_domains'])}")
        return 0
    if args.mode == "probe":
        return probe(sources, timeout=args.timeout)
    if not args.input:
        print("--input wymagany w trybie ingest", file=sys.stderr)
        return 2
    url, key = env_ingest_config()
    session = requests.Session()
    result = ingest_file(session, url, key, args.input)
    print(f"ingested: {result['total']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())