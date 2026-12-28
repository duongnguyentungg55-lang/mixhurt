"""CLI Bot 1: check, probe, crawl (HTML -> JSONL), ingest (JSONL -> Worker),
and the multi-source pipeline (crawl -> cipher proposals -> images -> ingest).

Examples:
  python -m scraper_engine.cli --mode check
  python -m scraper_engine.cli --mode probe
  python -m scraper_engine.cli --mode crawl --source wc --max-items 50 --output out/offers.jsonl
  python -m scraper_engine.cli --mode ingest --input out/offers.jsonl --index out/offers_index.json
  python -m scraper_engine.cli --mode pipeline --source all --max-items 100 \
    --per-source-max 40 --images-limit 20
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Sequence

import requests

from .crawler import DEFAULT_MAX_ITEMS, resolve_source_ids, run_crawl
from .ingest import env_ingest_config, ingest_file, ingest_indexed
from .pipeline import run_pipeline
from .slow_mode import SlowMode, is_blocked_status, looks_like_captcha

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SOURCES = ROOT / "sources.json"
DEFAULT_OUTPUT = Path("out/offers.jsonl")
DEFAULT_META = Path("out/crawler_meta.json")
DEFAULT_INDEX = Path("out/offers_index.json")
DEFAULT_CHECKPOINT = Path("out/paused_antibot.json")
DEFAULT_PROPOSALS = Path("out/cipher_proposals.jsonl")
DEFAULT_IMAGES_DIR = Path("out/images")
UA = "Mozilla/5.0 (compatible; MixHurtWolkaBot/1.0; +https://mixhurtwolka.shop)"


def load_sources(path: Path = DEFAULT_SOURCES) -> dict:
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def _read_meta(path: Path) -> dict:
    try:
        meta = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return meta if isinstance(meta, dict) else {}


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
    """Resolve --source; "all" uses the curated sources.json priority order."""
    return resolve_source_ids(sources, source)


def crawl(
    sources: dict,
    *,
    source: str,
    output: Path,
    meta_path: Path,
    max_items: int,
    per_source_max: int | None = None,
    index_path: Path | None = None,
    timeout: int = 20,
) -> int:
    source_ids = parse_source_ids(sources, source)
    return run_crawl(
        sources,
        source_ids=source_ids,
        output=output,
        meta_path=meta_path,
        max_items=max_items,
        per_source_max=per_source_max,
        index_path=index_path,
        timeout=timeout,
        slow=SlowMode(),
    )


def ingest(
    input_path: Path,
    *,
    source_ids: list[str] | None = None,
    index_path: Path | None = None,
    meta_path: Path | None = None,
) -> int:
    """Ingest a JSONL, grouped per source when an index is available.

    Without an index this falls back to the legacy single-source meta payload
    (and says so when --source filtering was requested).
    """
    url, key = env_ingest_config()
    session = requests.Session()
    meta = _read_meta(meta_path or input_path.with_name("crawler_meta.json"))

    if index_path is not None and Path(index_path).exists():
        result = ingest_indexed(
            session,
            url,
            key,
            str(input_path),
            index_path,
            source_ids=source_ids,
            default_source_code=str(meta.get("source_code") or "mhw"),
            default_source_domain=meta.get("source_domain") or None,
            default_source_name=meta.get("source_name") or None,
            total_source_items=meta.get("total_found") or meta.get("emitted"),
        )
        print(f"ingested: {result['total']} (per source: {result['per_source']})")
        return 0

    if source_ids:
        print(
            f"INGEST_SOURCE_FILTER_IGNORED: no index at {index_path}; "
            f"cannot filter --source {source_ids}",
            file=sys.stderr,
        )

    source_code = str(meta.get("source_code") or "mhw")
    result = ingest_file(
        session,
        url,
        key,
        str(input_path),
        source_code=source_code,
        source_domain=meta.get("source_domain") or None,
        source_name=meta.get("source_name") or None,
        total_source_items=meta.get("total_found") or meta.get("emitted"),
    )
    print(f"ingested: {result['total']}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="scraper_engine.cli")
    parser.add_argument("--mode", choices=["probe", "ingest", "check", "crawl", "pipeline"], required=True)
    parser.add_argument("--input", help="JSONL ofert (tryb ingest)")
    parser.add_argument("--output", default=str(DEFAULT_OUTPUT), help="JSONL wyjściowy (crawl/pipeline)")
    parser.add_argument("--meta", default=str(DEFAULT_META), help="Meta JSON (crawl/pipeline)")
    parser.add_argument("--index", default=str(DEFAULT_INDEX), help="Indeks per-source (JSON)")
    parser.add_argument("--checkpoint", default=str(DEFAULT_CHECKPOINT), help="Checkpoint paused_antibot")
    parser.add_argument("--proposals", default=str(DEFAULT_PROPOSALS), help="Propozycje szyfru (internal)")
    parser.add_argument("--images-dir", default=str(DEFAULT_IMAGES_DIR), help="Katalog obrazów")
    parser.add_argument("--images-limit", type=int, default=0, help="Max obrazów w pipeline (0 = off)")
    parser.add_argument("--convert-images", action="store_true", help="pipeline: generuj WebP + JPG <= 3.8MB (wymaga Pillow)")
    parser.add_argument("--upload-images", action="store_true", help="pipeline: wgraj przetworzone obrazy do Worker/R2 i wyczyść URL przed ingest")
    parser.add_argument("--hot-target", type=int, default=25, help="Cel Hot Hit/Nowość na zmianę (domyślnie 25 = 50/dzień)")
    parser.add_argument("--per-source-max", type=int, default=None, help="Maks. ofert na źródło")
    parser.add_argument(
        "--source",
        default=None,
        help="ID źródła / lista rozdzielona przecinkami / 'all'. "
        "Crawl: domyślnie wc; ingest/pipeline: wszystkie z indeksu",
    )
    parser.add_argument("--max-items", type=int, default=DEFAULT_MAX_ITEMS, help="Maks. ofert na przebieg (łącznie)")
    parser.add_argument("--sources", default=str(DEFAULT_SOURCES))
    parser.add_argument("--timeout", type=int, default=20)
    parser.add_argument("--skip-ingest", action="store_true", help="pipeline: pomiń ingest")
    parser.add_argument("--sync-checkpoints", action="store_true", help="pipeline: wyślij paused_antibot do Workera")
    parser.add_argument("--no-proposals", action="store_true", help="pipeline: pomiń propozycje cipher")
    parser.add_argument("--no-images", action="store_true", help="pipeline: pomiń przygotowanie obrazów")
    parser.add_argument("--reset-checkpoint", action="store_true", help="pipeline: wyczyść checkpoint paused_antibot")
    args = parser.parse_args(argv)

    if args.max_items < 1:
        print("--max-items musi być >= 1", file=sys.stderr)
        return 2
    if args.per_source_max is not None and args.per_source_max < 1:
        print("--per-source-max musi być >= 1", file=sys.stderr)
        return 2
    if args.images_limit < 0:
        print("--images-limit musi być >= 0", file=sys.stderr)
        return 2
    if args.hot_target < 0:
        print("--hot-target musi być >= 0", file=sys.stderr)
        return 2

    sources = load_sources(Path(args.sources))
    if args.mode == "check":
        print(f"sources={len(sources['sources'])} blacklist={len(sources['blacklist_domains'])}")
        return 0
    if args.mode == "probe":
        return probe(sources, timeout=args.timeout)

    source = args.source
    if args.mode == "crawl":
        return crawl(
            sources,
            source=source or "wc",
            output=Path(args.output),
            meta_path=Path(args.meta),
            max_items=args.max_items,
            per_source_max=args.per_source_max,
            index_path=Path(args.index),
            timeout=args.timeout,
        )
    if args.mode == "ingest":
        if not args.input:
            print("--input wymagany w trybie ingest", file=sys.stderr)
            return 2
        source_ids = resolve_source_ids(sources, source) if source else None
        return ingest(
            Path(args.input),
            source_ids=source_ids,
            index_path=Path(args.index),
        )

    return run_pipeline(
        sources,
        source=source or "all",
        output=Path(args.output),
        meta_path=Path(args.meta),
        index_path=Path(args.index),
        checkpoint_path=Path(args.checkpoint),
        proposals_path=Path(args.proposals),
        max_items=args.max_items,
        per_source_max=args.per_source_max,
        timeout=args.timeout,
        images_dir=Path(args.images_dir),
        images_limit=args.images_limit,
        convert_images=args.convert_images,
        upload_images=args.upload_images,
        hot_target=args.hot_target,
        do_proposals=not args.no_proposals,
        do_images=not args.no_images,
        skip_ingest=args.skip_ingest,
        sync_checkpoints=args.sync_checkpoints,
        reset_checkpoint=args.reset_checkpoint,
    )


if __name__ == "__main__":
    raise SystemExit(main())