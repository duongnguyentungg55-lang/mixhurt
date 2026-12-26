"""Render crawler_meta.json as Markdown for $GITHUB_STEP_SUMMARY.

Usage:
  python3 scripts/crawl_summary.py [path/to/crawler_meta.json]
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path


def build_summary(meta: dict) -> str:
    lines = [
        "## Crawl summary",
        "",
        f"- source: `{meta.get('source_code') or 'multi'}`",
        f"- found: {meta.get('total_found', 0)}",
        f"- emitted: {meta.get('emitted', 0)}",
        f"- blocked: {bool(meta.get('blocked'))}",
        f"- partial block: {bool(meta.get('partial_block'))}",
    ]
    for source in meta.get("sources", []):
        lines.append(
            f"- `{source.get('id')}`: found={source.get('found', 0)} "
            f"emitted={source.get('emitted', 0)} "
            f"blocked={source.get('blocked') or 'no'}"
        )
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Render crawler_meta.json as Markdown.")
    parser.add_argument("meta", nargs="?", default="out/crawler_meta.json")
    args = parser.parse_args(argv)
    path = Path(args.meta)
    if not path.exists():
        print(f"Missing meta file: {path}", file=sys.stderr)
        return 1
    try:
        meta = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        print(f"Invalid JSON in {path}: {exc}", file=sys.stderr)
        return 1
    sys.stdout.write(build_summary(meta))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
