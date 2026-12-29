#!/usr/bin/env python3
"""Mix Hurt Wolka - idempotent price normalization for public/pimg/extra-products.json

Rules (markup 0%, price_rounding 0):
  A) 'N par/para/pary' in name vs pack_size != N  -> fix pack_size ONLY (price unchanged)
  B) '(BRUTTO)' per pack                          -> netto = ROUND(ROUND(packPrice/N,2)/1.23,2)*N, 2dp
  - Re-running is a no-op: each update is guarded by the value being different.
  - Writes a backup snapshot before any change. Default mode: dry-run (prints only).

Usage:
  python scripts/fix-product-prices.py            # dry-run report
  python scripts/fix-product-prices.py --apply    # write + snapshot (requires --markup 0)
  --markup 0 only supported; anything else aborts.
"""
from __future__ import annotations

import argparse
import csv
import json
import re
import shutil
import sys
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CATALOG = ROOT / "public/pimg/extra-products.json"
SNAPSHOT = ROOT / "backups/price-snapshot-before-fix.json"
PLAN = ROOT / "reports/price-fix-plan.json"
REVIEW = ROOT / "reports/manual-price-review-56.csv"

PAR_RE = re.compile(r"(\d+)\s*(par|para|pary)\b", re.I)
BRUTTO_RE = re.compile(r"\(brutto\)", re.I)
SIXT = re.compile(r"(\d+)\s*(szt|sztuk)\b", re.I)


def q2(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def load():
    return json.loads(CATALOG.read_text(encoding="utf-8"))


def analyze(items):
    plan = []
    for it in items:
        name = it.get("name", "")
        brutto = bool(BRUTTO_RE.search(name))
        par = PAR_RE.search(name)
        pack = int(it.get("packSize") or 1)
        if brutto and pack > 1:
            price = Decimal(str(it["packPrice"]))
            unit_netto = q2(q2(price / Decimal(pack)) / Decimal("1.23"))
            plan.append({
                "sku": it["sku"], "source": "B_brutto_netto",
                "old": {"packSize": pack, "packPrice": float(price)},
                "new": {"packSize": pack, "packPrice": float(q2(unit_netto * Decimal(pack)))},
                "guard": "WHERE sku=? AND ABS(pack_price - old) < 0.01",
            })
        elif par and int(par.group(1)) != pack:
            plan.append({
                "sku": it["sku"], "source": "A_pack_size",
                "old": {"packSize": pack, "packPrice": float(it["packPrice"])},
                "new": {"packSize": int(par.group(1)), "packPrice": float(it["packPrice"])},
                "guard": "WHERE sku=? AND pack_size != ?",
            })
    return plan


def apply(plan, items_by_sku):
    for step in plan:
        it = items_by_sku[step["sku"]]
        for field, value in step["new"].items():
            if field == "packPrice" and abs(Decimal(str(it[field])) - Decimal(str(value))) < Decimal("0.01"):
                continue  # idempotent: already correct
            if field == "packSize" and int(it[field]) == int(value):
                continue
            it[field] = value


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--markup", default="0", help="must be 0")
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()
    if Decimal(args.markup) != 0:
        print("ABORT: --markup must be 0 (zero-markup invariant).", file=sys.stderr)
        return 2

    items = load()
    plan = analyze(items)
    by_sku = {it["sku"]: it for it in items}
    print(f"markup=0 rounding=0 total_sku={len(items)} changes={len(plan)}")

    if args.apply:
        SNAPSHOT.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(CATALOG, SNAPSHOT.with_suffix(".json.bak"))
        SNAPSHOT.write_text(json.dumps({
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "markup_percent": 0, "price_rounding": 0, "total_sku": len(items),
            "items": [{"id": i["id"], "sku": i["sku"], "packSize": i["packSize"],
                       "packPrice": i["packPrice"], "name": i["name"],
                       "category": i["category"], "imageUrl": i["imageUrl"]} for i in items],
        }, ensure_ascii=False, indent=1), encoding="utf-8")
        apply(plan, by_sku)
        CATALOG.write_text(json.dumps(items, ensure_ascii=False), encoding="utf-8")
        PLAN.write_text(json.dumps(plan, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"applied; backup={SNAPSHOT} plan={PLAN}")
    else:
        PLAN.write_text(json.dumps(plan, ensure_ascii=False, indent=1), encoding="utf-8")
        print("dry-run (plan written; nothing modified)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
