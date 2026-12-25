#!/usr/bin/env python3
"""Export ALL Mix Hurt Wolka products to Excel (.xlsx), CSV (UTF-8 BOM), and Google Sheets TSV.

Sources merged cleanly (deduplicated by uppercase SKU):
  1. Local D1 SQLite database (if present under .wrangler/state/v3/d1/...)
  2. Static catalog public/pimg/extra-products.json (9,137+ items)

Pure Python stdlib (zero external packages required). Neutralizes spreadsheet formula injection.
"""

from __future__ import annotations

import argparse
import csv
import glob
import html
import json
import sqlite3
import zipfile
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

COLUMNS = [
    "id", "sku", "name", "name_pl", "category", "pack_size", "units_per_pack",
    "pack_price_netto_pln", "pack_price_brutto_23_pln", "unit_price_netto_pln",
    "min_floor_price_pln", "currency", "variant", "badge", "stock", "stock_status",
    "is_published", "is_archived", "is_daily_hot", "hot_score", "sort_order",
    "image_url", "full_image_url", "description", "source_origin", "hala", "booth",
    "stall_name", "zone", "cluster_key", "bot_reply_mode", "bot_keywords", "bot_note",
    "internal_note", "created_at_iso", "updated_at_iso", "sync_action", "sync_status",
]


def _safe_cell_text(val: Any) -> str:
    text = "" if val is None else str(val)
    # Strip illegal XML 1.0 control chars
    text = "".join(ch for ch in text if ch in ("\t", "\n", "\r") or ord(ch) >= 0x20)
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        text = "'" + text
    return text


def _stock_status(stock: str) -> str:
    low = (stock or "").lower()
    if any(k in low for k in ("brak", "wyprzed", "out", "niedost")):
        return "HẾT HÀNG"
    if any(k in low for k in ("mało", "ostatn", "low")):
        return "SẮP HẾT"
    if any(k in low for k in ("dostęp", "w magazyn", "ok")):
        return "CÒN HÀNG"
    return "HỎI KHO"


def _col_letter(idx: int) -> str:
    out = []
    n = idx + 1
    while n > 0:
        n, rem = divmod(n - 1, 26)
        out.append(chr(65 + rem))
    return "".join(reversed(out))


def _iso(ts: Any) -> str:
    try:
        num = float(ts or 0)
    except (TypeError, ValueError):
        return ""
    if num <= 0:
        return ""
    if num < 1e11:
        num *= 1000.0
    return datetime.fromtimestamp(num / 1000.0, tz=timezone.utc).isoformat().replace("+00:00", "Z")


def _normalize_row(raw: dict[str, Any], origin: str, loc: dict[str, str] | None = None) -> dict[str, Any]:
    sku = str(raw.get("sku") or "").strip()
    pack_size = max(1, int(float(raw.get("pack_size") or raw.get("packSize") or 1)))
    netto = float(raw.get("pack_price") or raw.get("packPrice") or 0)
    brutto = round(netto * 1.23, 2)
    unit_netto = round(netto / pack_size, 2)
    min_floor = raw.get("min_floor_price")
    img = str(raw.get("image_url") or raw.get("imageUrl") or "").strip()
    if img and not img.startswith("data:"):
        full_img = img if img.startswith("http") else f"https://mixhurtwolka.shop{'' if img.startswith('/') else '/'}{img}"
    else:
        full_img = ""
    stock = str(raw.get("stock") or "")
    loc = loc or {}
    return {
        "id": str(raw.get("id") or ""),
        "sku": sku,
        "name": str(raw.get("name") or ""),
        "name_pl": str(raw.get("name_pl") or raw.get("name") or ""),
        "category": str(raw.get("category") or ""),
        "pack_size": pack_size,
        "units_per_pack": int(float(raw.get("units_per_pack") or 1)),
        "pack_price_netto_pln": round(netto, 2),
        "pack_price_brutto_23_pln": brutto,
        "unit_price_netto_pln": unit_netto,
        "min_floor_price_pln": "" if min_floor in (None, "") else round(float(min_floor), 2),
        "currency": "PLN",
        "variant": str(raw.get("variant") or ""),
        "badge": str(raw.get("badge") or ""),
        "stock": stock,
        "stock_status": str(raw.get("stock_status") or _stock_status(stock)),
        "is_published": int(raw.get("is_published") if raw.get("is_published") is not None else 1),
        "is_archived": int(raw.get("is_archived") or 0),
        "is_daily_hot": int(raw.get("is_daily_hot") or 0),
        "hot_score": int(float(raw.get("hot_score") or 0)),
        "sort_order": int(float(raw.get("sort_order") or raw.get("sortOrder") or 0)),
        "image_url": img,
        "full_image_url": full_img,
        "description": str(raw.get("description") or raw.get("desc") or ""),
        "source_origin": origin,
        "hala": loc.get("hala", ""),
        "booth": loc.get("booth", ""),
        "stall_name": loc.get("stall_name", ""),
        "zone": loc.get("zone", ""),
        "cluster_key": str(raw.get("cluster_key") or ""),
        "bot_reply_mode": str(raw.get("bot_reply_mode") or "ASK_ADMIN"),
        "bot_keywords": str(raw.get("bot_keywords") or ""),
        "bot_note": str(raw.get("bot_note") or ""),
        "internal_note": str(raw.get("internal_note") or ""),
        "created_at_iso": _iso(raw.get("created_at") or raw.get("createdAt")),
        "updated_at_iso": _iso(raw.get("updated_at") or raw.get("updatedAt") or raw.get("created_at") or raw.get("createdAt")),
        "sync_action": "KEEP",
        "sync_status": "DA DONG BO" if origin == "D1_DB" else "STATIC_CATALOG",
    }


def load_all_products(repo_root: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    seen_skus: set[str] = set()
    loc_by_sku: dict[str, dict[str, str]] = {}

    d1_files = [
        p for p in glob.glob(str(repo_root / ".wrangler/state/v3/d1/miniflare-D1DatabaseObject/*.sqlite"))
        if "metadata" not in p
    ]
    for db_path in d1_files:
        con = sqlite3.connect(db_path)
        con.row_factory = sqlite3.Row
        try:
            for r in con.execute(
                """SELECT UPPER(TRIM(o.supplier_sku)) AS sku_u,
                          COALESCE(s.hala, '') AS hala,
                          COALESCE(s.booth, '') AS booth,
                          COALESCE(s.stall_name, '') AS stall_name
                   FROM supplier_offers o
                   LEFT JOIN suppliers s ON s.id = o.supplier_id
                   WHERE o.is_archived = 0"""
            ).fetchall():
                if r["sku_u"]:
                    loc_by_sku[r["sku_u"]] = {
                        "hala": r["hala"],
                        "booth": r["booth"],
                        "stall_name": r["stall_name"],
                        "zone": r["hala"],
                    }
        except sqlite3.OperationalError:
            pass

        try:
            for r in con.execute("SELECT * FROM products ORDER BY sort_order ASC, sku ASC").fetchall():
                d = dict(r)
                sku_key = str(d.get("sku") or "").strip().upper()
                if not sku_key or sku_key in seen_skus:
                    continue
                seen_skus.add(sku_key)
                rows.append(_normalize_row(d, "D1_DB", loc_by_sku.get(sku_key)))
        except sqlite3.OperationalError:
            pass
        finally:
            con.close()

    extra_path = repo_root / "public/pimg/extra-products.json"
    if extra_path.is_file():
        extra = json.loads(extra_path.read_text(encoding="utf-8"))
        for item in extra:
            sku_key = str(item.get("sku") or "").strip().upper()
            if not sku_key or sku_key in seen_skus:
                continue
            seen_skus.add(sku_key)
            rows.append(_normalize_row(item, "STATIC_CATALOG", loc_by_sku.get(sku_key)))

    return rows


def _sheet_xml(headers: list[str], data_rows: list[list[Any]], *, freeze_top: bool = True, auto_filter: bool = True, numeric_cols: set[int] | None = None) -> str:
    numeric_cols = numeric_cols or set()
    last_col = _col_letter(len(headers) - 1)
    total_rows = len(data_rows) + 1
    parts = [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    ]
    if freeze_top:
        parts.append('<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>')
    parts.append('<sheetData>')

    # Header row (style 1: dark #181B20 bg, lime #9CD400 bold text)
    hcells = []
    for ci, h in enumerate(headers):
        ref = f"{_col_letter(ci)}1"
        hcells.append(f'<c r="{ref}" s="1" t="inlineStr"><is><t>{html.escape(str(h))}</t></is></c>')
    parts.append(f'<row r="1">{"".join(hcells)}</row>')

    for ri, row in enumerate(data_rows, start=2):
        cells = []
        for ci, val in enumerate(row):
            ref = f"{_col_letter(ci)}{ri}"
            if ci in numeric_cols and isinstance(val, (int, float)) and not isinstance(val, bool):
                cells.append(f'<c r="{ref}"><v>{val}</v></c>')
            else:
                txt = _safe_cell_text(val)
                if txt == "":
                    continue
                cells.append(f'<c r="{ref}" t="inlineStr"><is><t xml:space="preserve">{html.escape(txt)}</t></is></c>')
        parts.append(f'<row r="{ri}">{"".join(cells)}</row>')

    parts.append('</sheetData>')
    if auto_filter:
        parts.append(f'<autoFilter ref="A1:{last_col}{total_rows}"/>')
    parts.append('</worksheet>')
    return "".join(parts)


def write_xlsx(path: Path, rows: list[dict[str, Any]], date_label: str) -> None:
    numeric_names = {
        "pack_size", "units_per_pack", "pack_price_netto_pln", "pack_price_brutto_23_pln",
        "unit_price_netto_pln", "min_floor_price_pln", "is_published", "is_archived",
        "is_daily_hot", "hot_score", "sort_order",
    }
    numeric_idx = {i for i, c in enumerate(COLUMNS) if c in numeric_names}
    product_matrix = [[r[c] for c in COLUMNS] for r in rows]

    cat_counts = Counter(r["category"] or "Khác" for r in rows)
    src_counts = Counter(r["source_origin"] for r in rows)
    badge_counts = Counter(r["badge"] or "(none)" for r in rows)
    prices = [float(r["pack_price_netto_pln"]) for r in rows if float(r["pack_price_netto_pln"]) > 0]
    summary_rows: list[list[Any]] = [
        ["Ngày xuất", date_label],
        ["Tổng số sản phẩm duy nhất (dedup SKU)", len(rows)],
        ["Nguồn D1_DB", src_counts.get("D1_DB", 0)],
        ["Nguồn STATIC_CATALOG", src_counts.get("STATIC_CATALOG", 0)],
        ["Giá Netto thấp nhất (PLN)", round(min(prices), 2) if prices else 0],
        ["Giá Netto cao nhất (PLN)", round(max(prices), 2) if prices else 0],
        ["Giá Netto trung bình (PLN)", round(sum(prices) / len(prices), 2) if prices else 0],
        ["Ghi chú", "Mở trực tiếp bằng Excel hoặc upload lên Google Drive → Mở bằng Google Sheets"],
        ["", ""],
        ["DANH MỤC (CATEGORY)", "SỐ LƯỢNG SP"],
    ]
    for cat, cnt in cat_counts.most_common():
        summary_rows.append([cat, cnt])
    summary_rows.append(["", ""])
    summary_rows.append(["NHÃN (BADGE)", "SỐ LƯỢNG SP"])
    for b, cnt in badge_counts.most_common(10):
        summary_rows.append([b, cnt])

    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        '</Types>'
    )
    rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        '</Relationships>'
    )
    wb = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<sheets>'
        '<sheet name="ALL_PRODUCTS" sheetId="1" r:id="rId1"/>'
        '<sheet name="SUMMARY" sheetId="2" r:id="rId2"/>'
        '</sheets>'
        '</workbook>'
    )
    wb_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>'
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
        '</Relationships>'
    )
    styles = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        '<fonts count="2">'
        '<font><sz val="10"/><name val="Calibri"/></font>'
        '<font><b/><sz val="10"/><color rgb="FF9CD400"/><name val="Calibri"/></font>'
        '</fonts>'
        '<fills count="3">'
        '<fill><patternFill patternType="none"/></fill>'
        '<fill><patternFill patternType="gray125"/></fill>'
        '<fill><patternFill patternType="solid"><fgColor rgb="FF181B20"/></patternFill></fill>'
        '</fills>'
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        '<cellXfs count="2">'
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'
        '</cellXfs>'
        '</styleSheet>'
    )

    sheet1 = _sheet_xml(COLUMNS, product_matrix, freeze_top=True, auto_filter=True, numeric_cols=numeric_idx)
    sheet2 = _sheet_xml(["CHỈ SỐ / DANH MỤC", "GIÁ TRỊ"], summary_rows, freeze_top=True, auto_filter=False, numeric_cols={1})

    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", rels)
        zf.writestr("xl/workbook.xml", wb)
        zf.writestr("xl/_rels/workbook.xml.rels", wb_rels)
        zf.writestr("xl/styles.xml", styles)
        zf.writestr("xl/worksheets/sheet1.xml", sheet1)
        zf.writestr("xl/worksheets/sheet2.xml", sheet2)


def main() -> int:
    parser = argparse.ArgumentParser(description="Export all Mix Hurt Wolka products to XLSX, CSV, TSV.")
    parser.add_argument("--date", default="2026-12-24", help="Date label for output filenames")
    parser.add_argument("--out-dir", default="reports", help="Output directory")
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parents[1]
    out_dir = Path(args.out_dir)
    if not out_dir.is_absolute():
        out_dir = repo_root / out_dir
    out_dir.mkdir(parents=True, exist_ok=True)

    rows = load_all_products(repo_root)
    xlsx_path = out_dir / f"mixhurtwolka-all-products-{args.date}.xlsx"
    csv_path = out_dir / f"mixhurtwolka-all-products-{args.date}.csv"
    tsv_path = out_dir / f"mixhurtwolka-all-products-{args.date}.tsv"

    write_xlsx(xlsx_path, rows, args.date)

    with csv_path.open("w", encoding="utf-8-sig", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(COLUMNS)
        for r in rows:
            w.writerow([_safe_cell_text(r[c]) for c in COLUMNS])

    with tsv_path.open("w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh, delimiter="\t")
        w.writerow(COLUMNS)
        for r in rows:
            w.writerow([_safe_cell_text(r[c]).replace("\t", " ").replace("\r", " ").replace("\n", " ") for c in COLUMNS])

    print(f"Exported {len(rows)} unique products ({len(COLUMNS)} columns):")
    print(f"  XLSX: {xlsx_path} ({xlsx_path.stat().st_size:,} bytes)")
    print(f"  CSV : {csv_path} ({csv_path.stat().st_size:,} bytes)")
    print(f"  TSV : {tsv_path} ({tsv_path.stat().st_size:,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
