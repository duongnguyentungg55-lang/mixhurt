#!/usr/bin/env python3
"""Build today's 3 FB album manifests (20 products each) for Mix Hurt Wolka.

Slots (Warsaw default windows, same as tool_settings.facebook.schedule_windows_cet):
  - manifest.am.json   -> 07:30-08:30 CET  - AGD
  - manifest.noon.json -> 12:00-13:00 CET  - Zabawki
  - manifest.pm.json   -> 19:30-20:30 CET  - Odzież

Rules enforced here:
  - 20 photos per album, 1 photo per product, deep link at the caption bottom
    https://mixhurtwolka.shop/?produkt={SKU} (verified live, HTTP 200 + SKU on page)
  - exclude SKUs published on FB within the last 14 days (D1 post_history)
  - category rotation across slots (AGD / Zabawki / Odzież)
  - 0 prices / 0 links in main_post; captions carry no price words

Data source: D1 `mixhurtwolka-db` (read-only SELECTs via wrangler --json).
Output: manifest.{am,noon,pm}.json + manifest.json (= am copy, backward compat)
Never posts anything; run poster.py --dry-run afterwards to validate.
"""

from __future__ import annotations

import datetime as dt
import json
import subprocess
import sys
from pathlib import Path
from typing import Any

import requests

HERE = Path(__file__).resolve().parent
DB = "mixhurtwolka-db"
SHOP = "https://mixhurtwolka.shop"
PAGE_PHONE_WA = "https://wa.me/48880659992"
PAGE_MESSENGER = "https://m.me/mixhurtwolka"
ADDRESS_LINE = "ul. Nadrzeczna 16, Wólka Kosowska (Pn-Sb 07:00-16:00)"
PHOTOS_PER_ALBUM = 20
DEDUP_DAYS = 14

SLOT_ORDER = ("am", "noon", "pm")

SLOT_CONFIG: dict[str, dict[str, Any]] = {
    "am": {
        "category": "AGD",
        "title": "Mix Hurt Wolka — AGD i elektronika: nowa dostawa (paczki hurtowe)",
        "main_posts": [
            "🆕 NOWOŚĆ w hurtowni Mix Hurt Wolka — nowa dostawa artykułów AGD i elektroniki użytkowej prosto z Wólki Kosowskiej. W magazynie kompletne paczki: termosy, kubki termiczne, powerbanki, nawilżacze powietrza, golarki do ubrań i tablice świecące. Sprzedajemy wyłącznie hurtowo, pełne paczki i kartony, bez rozbijania asortymentu. Idealne dla sklepów AGD, punktów z elektroniką użytkową i sprzedawców internetowych w całej Polsce i Unii Europejskiej. 🔌 Zamówienia kompletujemy starannie według listy klienta, a wysyłkę realizujemy w ciągu 24 godzin. Zapraszamy też osobiście do magazynu przy ul. Nadrzecznej 16 w Wólce Kosowskiej, otwartego od poniedziałku do soboty. Napisz wiadomość, aby otrzymać ofertę hurtową dopasowaną do wielkości zamówienia. 📦 #MixHurtWolka #HurtowniaWolka #HurtB2B #AGD #Pakiety",
            "🚚 Magazyn hurtowy Mix Hurt Wolka w Wólce Kosowskiej przygotował nową dostawę artykułów AGD i elektroniki użytkowej. W ofercie hurtowej pełne paczki: termosy, kubki termiczne, powerbanky, nawilżacze powietrza i artykuły codziennego użytku. Sprzedaż wyłącznie hurtowa — kompletne paczki i kartony dla sklepów AGD oraz sprzedawców internetowych w Polsce i Unii Europejskiej. Wysyłka w 24 godziny od zaksięgowania zamówienia, paczki pakujemy starannie według listy klienta. 🏠 Zapraszamy do współpracy B2B oraz osobiście do magazynu przy ul. Nadrzecznej 16 w Wólce Kosowskiej. Napisz wiadomość, aby otrzymać ofertę hurtową dopasowaną do asortymentu Twojego sklepu. 📦 #MixHurtWolka #HurtowniaWolka #AGD #HurtB2B #Kartony",
        ],
    },
    "noon": {
        "category": "Zabawki",
        "title": "Mix Hurt Wolka — Zabawki: hit sezonu w paczkach hurtowych",
        "main_posts": [
            "🔥 HIT SEZONU w Wólce Kosowskiej — gniotki antystresowe, klocki samochody i zestawy squishy zapełniają nasz magazyn zabawek. Sprzedajemy pełne paczki hurtowe: gniotki z wazeliną, chrupiące klocki, zestawy kreatywne — każdy artykuł dostępny od razu z naszego stocku. Sprzedaż wyłącznie hurtowa dla sklepów z zabawkami, punktów prezentowych i sprzedawców internetowych. 🧸 Wysyłka w 24 godziny na terenie całej Polski i Unii Europejskiej, paczki kompletujemy starannie i bezpiecznie. Przyjedź osobiście do hurtowni przy ul. Nadrzecznej 16 w Wólce Kosowskiej lub napisz wiadomość — dobierzemy asortyment dopasowany do Twojego sklepu i wielkości zamówienia. Pełne paczki, uczciwe warunki współpracy B2B, stała dostępność. Napisz, aby otrzymać aktualną ofertę hurtową. 📦 #MixHurtWolka #Zabawki #HurtB2B #WolkaKosowska #Paczki",
            "🧸 Nowa dostawa zabawek hurtowych w Mix Hurt Wolka — gniotki antystresowe, klocki samochody i zestawy squishy czekają na odbiór w pełnych paczkach. Asortyment idealny dla sklepów z zabawkami, punktów prezentowych i sprzedawców internetowych przed sezonem. Sprzedajemy wyłącznie hurtowo, pełne paczki bez rozbijania kompletów. 🚚 Wysyłka w 24 godziny w całej Polsce i Unii Europejskiej, zamówienia pakujemy starannie według listy klienta. Współpraca B2B z hurtownią przy ul. Nadrzecznej 16 w Wólce Kosowskiej — magazyn otwarty od poniedziałku do soboty. Napisz wiadomość z listą potrzebnych modeli, a przygotujemy indywidualną ofertę hurtową dla Twojego sklepu. 🔥 #MixHurtWolka #ZabawkiHurt #HurtB2B #Gniotki #WolkaKosowska",
        ],
    },
    "pm": {
        "category": "Odzież",
        "title": "Mix Hurt Wolka — Odzież damska: paczki hurtowe z Wólki Kosowskiej",
        "main_posts": [
            "📦 Sprzedaż hurtowa w paczkach — nowa dostawa spodni jeansowych i z ekoskóry damskiej w rozmiarach 34–48. Każda paczka zawiera 10 lub 12 par w jednym rozmiarowaniu, idealna jednostka dla butików i sklepów internetowych. Mix Hurt Wolka w Wólce Kosowskiej prowadzi sprzedaż wyłącznie hurtową — kompletne paczki, bez mieszania modeli. Odzież dostępna od ręki, magazyn aktualizowany codziennie po każdej dostawie. Współpracujemy ze sklepami odzieżowymi, butikami i sprzedawcami internetowymi w całej Polsce i UE. 👖 Zamówienia pakujemy starannie i wysyłamy w ciągu 24 godzin, odbiór osobisty możliwy przy ul. Nadrzecznej 16 od poniedziałku do soboty. Napisz wiadomość z listą potrzebnych rozmiarów, a przygotujemy indywidualną ofertę hurtową. #MixHurtWolka #OdziezHurtowa #HurtB2B #Paczki #WolkaKosowska",
            "👖 NOWOŚĆ w magazynie Mix Hurt Wolka — spodnie jeansowe i z ekoskóry damskie w rozmiarach 34–48, pakowane w kompletne paczki hurtowe po 10 i 12 par. Sprzedaż wyłącznie hurtowa dla butików, sklepów odzieżowych i sprzedawców internetowych w całej Polsce i Unii Europejskiej. Nowa dostawa pojawia się w naszym magazynie codziennie, asortyment odświeżamy na bieżąco. 🚚 Wysyłka w 24 godziny od zaksięgowania zamówienia, odbiór osobisty przy ul. Nadrzecznej 16 w Wólce Kosowskiej (pn–sb). Zamówienia kompletujemy starannie według listy klienta, bez mieszania modeli w paczce. Napisz wiadomość, aby otrzymać ofertę hurtową dopasowaną do asortymentu i wielkości zamówienia Twojego sklepu. 📦 #MixHurtWolka #OdziezHurtowa #Jeans #HurtB2B #Paczki",
        ],
    },
}


def d1(query: str) -> list[dict[str, Any]]:
    """Read-only D1 SELECT via wrangler --json (single statement per call)."""
    import shutil

    npx = shutil.which("npx") or shutil.which("npx.cmd") or "npx"
    result = subprocess.run(
        [npx, "wrangler", "d1", "execute", DB, "--remote", "--json", "--command", query],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        cwd=str(HERE / ".."),
        check=True,
    )
    payload = json.loads(result.stdout)
    blocks = payload if isinstance(payload, list) else [payload]
    rows: list[dict[str, Any]] = []
    for block in blocks:
        rows.extend(block.get("results", []))
    return rows


def verify_deep_link(sku: str) -> bool:
    url = f"{SHOP}/?produkt={sku}"
    try:
        response = requests.get(url, timeout=20)
        body = response.text or ""
        return response.status_code == 200 and sku.lower() in body.lower()
    except requests.RequestException:
        return False


def photo_caption(name: str, sku: str, pack_size: Any) -> str:
    pack = f"• Pakiet: {int(pack_size)} szt.\n" if pack_size else ""
    return (
        f"📦 {name}\n"
        f"• Kod: {sku}\n"
        f"{pack}"
        "• Wysyłka 24h PL & UE • Zapytaj o ofertę hurtową\n"
        f"👉 https://mixhurtwolka.shop/?produkt={sku}"
    )


def build_album(slot: str, day_index: int, posted_skus: set[str]) -> dict[str, Any]:
    config = SLOT_CONFIG[slot]
    category = config["category"]
    exclude = ",".join(f"'{sku}'" for sku in sorted(posted_skus)) or "''"
    rows = d1(
        "SELECT sku, name, category, pack_size, badge, image_url FROM products "
        f"WHERE category = '{category}' AND is_published = 1 AND is_archived = 0 "
        f"AND image_url LIKE '/pimg/%' AND sku NOT IN ({exclude}) "
        "ORDER BY hot_score DESC, updated_at DESC LIMIT 40"
    )
    photos: list[dict[str, Any]] = []
    for row in rows:
        sku = str(row["sku"]).upper()
        if len(photos) >= PHOTOS_PER_ALBUM:
            break
        if not verify_deep_link(sku):
            print(f"  skip {sku}: dead deep link", file=sys.stderr)
            continue
        photos.append(
            {
                "sku": sku,
                "file": f"media/{sku}.jpg",
                "image_url": row["image_url"],
                "caption": photo_caption(str(row["name"]), sku, row.get("pack_size")),
            }
        )
    if len(photos) < PHOTOS_PER_ALBUM:
        raise RuntimeError(f"slot {slot}: only {len(photos)} verified products (<{PHOTOS_PER_ALBUM})")

    main_post = config["main_posts"][day_index % len(config["main_posts"])]
    return {
        "album_title": config["title"],
        "slot": slot,
        "category": category,
        "main_post": main_post,
        "photos": photos,
        "first_comment": (
            f"{photos[0]['sku']}\n{SHOP}\n{PAGE_PHONE_WA}\n{PAGE_MESSENGER}\n{ADDRESS_LINE}"
        ),
    }


def main() -> int:
    today = dt.date.today()
    day_index = today.timetuple().tm_yday
    print(f"[build] {today.isoformat()} (day #{day_index})")

    cutoff_ms = int(
        (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=DEDUP_DAYS)).timestamp() * 1000
    )
    posted = d1(
        "SELECT DISTINCT sku FROM post_history "
        f"WHERE status = 'PUBLISHED' AND posted_at >= {cutoff_ms}"
    )
    posted_skus = {str(row["sku"]).upper() for row in posted}
    print(f"[build] SKUs locked last {DEDUP_DAYS} days: {len(posted_skus)}")

    for slot in SLOT_ORDER:
        album = build_album(slot, day_index, posted_skus)
        for sku_photo in album["photos"]:
            posted_skus.add(sku_photo["sku"])  # one product across slots per day
        path = HERE / f"manifest.{slot}.json"
        path.write_text(json.dumps(album, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"[build] {path.name}: {len(album['photos'])} photos, category={album['category']}")

    shutil_copy_am()
    return 0


def shutil_copy_am() -> None:
    source = HERE / "manifest.am.json"
    target = HERE / "manifest.json"
    target.write_text(source.read_text(encoding="utf-8"), encoding="utf-8")
    print("[build] manifest.json <- manifest.am.json (backward compat)")


if __name__ == "__main__":
    raise SystemExit(main())