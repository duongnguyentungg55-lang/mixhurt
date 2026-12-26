"""CLI Bot 1: check, probe, crawl (HTML -> JSONL) and ingest (JSONL -> Worker).

Examples:
  python -m scraper_engine.cli --mode check
  python -m scraper_engine.cli --mode probe
  python -m scraper_engine.cli --mode crawl --source wc --max-items 50 --output out/offers.jsonl
  python -m scraper_engine.cli --mode ingest --input out/offers.jsonl
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

import requests

from .crawler import DEFAULT_MAX_ITEMS, run_crawl
from .ingest import env_ingest_config, ingest_file
from .slow_mode import SlowMode, is_blocked_status, looks_like_captcha

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SOURCES = ROOT / "sources.json"
DEFAULT_OUTPUT = Path("out/offers.jsonl")
DEFAULT_META = Path("out/crawler_meta.json")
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


def parse_source_ids(sources: dict, source: str) -> list[str]:
    available = {str(s.get("id")) for s in sources.get("sources", [])}
    if source == "all":
        return sorted(available)
    ids = [part.strip() for part in source.split(",") if part.strip()]
    unknown = [sid for sid in ids if sid not in available]
    if unknown:
        print(f"UNKNOWN_SOURCE: {', '.join(unknown)}", file=sys.stderr)
        raise SystemExit(2)
    return ids


def crawl(
    sources: dict,
    *,
    source: str,
    output: Path,
    meta_path: Path,
    max_items: int,
    timeout: int,
) -> int:
    source_ids = parse_source_ids(sources, source)
    return run_crawl(
        sources,
        source_ids=source_ids,
        output=output,
        meta_path=meta_path,
        max_items=max_items,
        timeout=timeout,
        slow=SlowMode(),
    )


def ingest(input_path: Path) -> int:
    url, key = env_ingest_config()
    meta_path = input_path.with_name("crawler_meta.json")
    source_code = "mhw"
    source_domain: str | None = None
    source_name: str | None = None
    total_source_items: int | None = None
    if meta_path.exists():
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            meta = {}
        source_code = str(meta.get("source_code") or source_code)
        source_domain = meta.get("source_domain") or None
        source_name = meta.get("source_name") or None
        total_source_items = meta.get("total_found") or meta.get("emitted")
    session = requests.Session()
    result = ingest_file(
        session,
        url,
        key,
        str(input_path),
        source_code=source_code,
        source_domain=source_domain,
        source_name=source_name,
        total_source_items=total_source_items,
    )
    print(f"ingested: {result['total']}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="scraper_engine.cli")
    parser.add_argument("--mode", choices=["probe", "ingest", "check", "crawl"], required=True)
    parser.add_argument("--input", help="JSONL z ofert (tryb ingest)")
    parser.add_argument("--output", default=str(DEFAULT_OUTPUT), help="JSONL wyjściowy (tryb crawl)")
    parser.add_argument("--meta", default=str(DEFAULT_META), help="Meta JSON (tryb crawl)")
    parser.add_argument("--source", default="wc", help="ID źródła albo 'all' (tryb crawl)")
    parser.add_argument("--max-items", type=int, default=DEFAULT_MAX_ITEMS, help="Maks. ofert na przebieg")
    parser.add_argument("--sources", default=str(DEFAULT_SOURCES))
    parser.add_argument("--timeout", type=int, default=20)
    args = parser.parse_args(argv)

    if args.max_items < 1:
        print("--max-items musi być >= 1", file=sys.stderr)
        return 2

    sources = load_sources(Path(args.sources))
    if args.mode == "check":
        print(f"sources={len(sources['sources'])} blacklist={len(sources['blacklist_domains'])}")
        return 0
    if args.mode == "probe":
        return probe(sources, timeout=args.timeout)
    if args.mode == "crawl":
        return crawl(
            sources,
            source=args.source,
            output=Path(args.output),
            meta_path=Path(args.meta),
            max_items=args.max_items,
            timeout=args.timeout,
        )
    if not args.input:
        print("--input wymagany w trybie ingest", file=sys.stderr)
        return 2
    return ingest(Path(args.input))


if __name__ == "__main__":
    raise SystemExit(main())
