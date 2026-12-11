"""Scraper giá sản phẩm từ trang bán buôn Ba Lan (Playwright sync)."""
import random
import re
import time
from datetime import datetime
from pathlib import Path
from urllib.parse import urljoin

import pandas as pd
from playwright.sync_api import Page, TimeoutError as PWTimeout, sync_playwright

import config

COLUMNS = [
    "scraped_at", "sku", "category", "title", "packaging_info",
    "pack_price_pln", "unit_price_pln", "product_url",
]


def clean_pln_price(text):
    """'3,00 zł / szt.' -> 3.0 ; '1 234,50 zł' -> 1234.5 ; không hợp lệ -> None."""
    if text is None:
        return None
    s = str(text).replace("\xa0", " ").replace("\u202f", " ")
    s = re.split(r"/", s)[0]  # bỏ phần '/ szt.'
    s = re.sub(r"(?i)zł|pln", "", s)
    m = re.search(r"\d[\d\s.]*(?:,\d+)?|\d+(?:\.\d+)?", s)
    if not m:
        return None
    num = m.group(0).strip()
    if "," in num:
        num = num.replace(" ", "").replace(".", "").replace(",", ".")
    else:
        num = num.replace(" ", "")
    try:
        return float(num)
    except ValueError:
        return None


def delay(extra=0.0):
    time.sleep(random.uniform(*config.DELAY_RANGE) + extra)


def with_retry(fn, *args, **kwargs):
    last = None
    for attempt in range(1, config.MAX_RETRIES + 1):
        try:
            return fn(*args, **kwargs)
        except Exception as e:  # lỗi mạng / timeout
            last = e
            wait = config.RETRY_BACKOFF * attempt
            print(f"  [retry {attempt}/{config.MAX_RETRIES}] {e!r} - chờ {wait}s")
            time.sleep(wait)
    raise last


def _text(el, selector):
    if not selector:
        return ""
    node = el.query_selector(selector)
    return node.inner_text().strip() if node else ""


def parse_card(card, page_url, now, today):
    S = config.SELECTORS
    link = card.query_selector(S["product_link"])
    href = link.get_attribute("href") if link else None
    title = _text(card, S["title"])
    if not title and not href:
        return None
    raw_title = _text(card, S["title"])
    m = re.search(r"Kod:\s*(\S+)", raw_title)
    sku = m.group(1) if m else (_text(card, S["sku"]) or f"{config.SKU_FALLBACK_PREFIX}-{today}")
    title = re.sub(r"\s*Kod:\s*\S+", "", raw_title).strip()
    unit = clean_pln_price(_text(card, S["unit_price"]))
    pack = clean_pln_price(_text(card, S["pack_price"]))
    qty = None
    qn = card.query_selector(S.get("qty", "")) if S.get("qty") else None
    if qn:
        try:
            qty = int(qn.get_attribute("value"))
        except (TypeError, ValueError):
            qty = None
    if pack is None and unit is not None and qty:
        pack = round(unit * qty, 2)
    packaging = _text(card, S["packaging_info"])
    if not packaging:
        size = re.search(r"\(([^)]*)\)", title)
        parts = [f"Paczka {qty} szt." if qty else "", f"Rozmiary {size.group(1)}" if size else ""]
        packaging = " • ".join(x for x in parts if x)
    return {
        "scraped_at": now,
        "sku": sku,
        "category": _text(card, S["category"]) or config.DEFAULT_CATEGORY,
        "title": title,
        "packaging_info": packaging,
        "pack_price_pln": pack,
        "unit_price_pln": unit,
        "product_url": urljoin(page_url, href) if href else "",
    }


def extract_cards(page: Page):
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    today = datetime.now().strftime("%Y-%m-%d")
    rows = []
    for card in page.query_selector_all(config.SELECTORS["product_card"]):
        row = parse_card(card, page.url, now, today)
        if row:
            rows.append(row)
    return rows


def goto(page: Page, url):
    page.goto(url, wait_until="domcontentloaded", timeout=config.NAV_TIMEOUT_MS)
    try:
        page.wait_for_selector(config.SELECTORS["product_card"], timeout=15000)
    except PWTimeout:
        pass


def scrape_pagination(page: Page):
    rows, seen_pages = [], set()
    with_retry(goto, page, config.TARGET_URL)
    for n in range(1, config.MAX_PAGES + 1):
        if page.url in seen_pages:
            break
        seen_pages.add(page.url)
        page_rows = extract_cards(page)
        print(f"Trang {n}: {len(page_rows)} sản phẩm ({page.url})")
        rows.extend(page_rows)
        if config.MAX_PRODUCTS and len(rows) >= config.MAX_PRODUCTS:
            break
        nxt = page.query_selector(config.SELECTORS["next_page"])
        if not nxt or not page_rows:
            break
        href = nxt.get_attribute("href")
        delay()
        if href and not href.startswith("#"):
            with_retry(goto, page, urljoin(page.url, href))
        else:
            with_retry(lambda: (nxt.click(), page.wait_for_load_state("domcontentloaded")))
    return rows


def scrape_scroll(page: Page):
    with_retry(goto, page, config.TARGET_URL)
    prev = -1
    for i in range(config.MAX_SCROLLS):
        count = len(page.query_selector_all(config.SELECTORS["product_card"]))
        print(f"Scroll {i + 1}: {count} sản phẩm")
        if count == prev:
            break
        prev = count
        page.mouse.wheel(0, random.randint(2500, 4000))
        page.keyboard.press("End")
        delay()
    return extract_cards(page)


def export(rows):
    out = Path(config.OUTPUT_DIR)
    out.mkdir(parents=True, exist_ok=True)
    if config.MAX_PRODUCTS:
        rows = rows[: config.MAX_PRODUCTS]
    df = pd.DataFrame(rows, columns=COLUMNS)
    if df["product_url"].ne("").any():
        df = df.drop_duplicates(subset=["product_url"])
    if not config.EXPORT_PRODUCT_URL:
        df = df.drop(columns=["product_url"])
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    base = out / f"{config.OUTPUT_BASENAME}_{stamp}"
    df.to_csv(f"{base}.csv", index=False, encoding="utf-8-sig")
    df.to_excel(f"{base}.xlsx", index=False)
    print(f"Đã xuất {len(df)} dòng -> {base}.csv / {base}.xlsx")


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=config.HEADLESS,
            args=["--disable-blink-features=AutomationControlled"],
        )
        ctx = browser.new_context(
            user_agent=config.USER_AGENT,
            viewport=config.VIEWPORT,
            locale=config.LOCALE,
            timezone_id=config.TIMEZONE,
            extra_http_headers={"Accept-Language": "pl-PL,pl;q=0.9,en;q=0.5"},
        )
        ctx.add_init_script(
            "Object.defineProperty(navigator,'webdriver',{get:()=>undefined});"
        )
        page = ctx.new_page()
        try:
            if config.PAGINATION_MODE == "scroll":
                rows = scrape_scroll(page)
            else:
                rows = scrape_pagination(page)
        finally:
            browser.close()
    if not rows:
        print("Không thu được dữ liệu - kiểm tra TARGET_URL và SELECTORS trong config.py")
        return
    export(rows)


if __name__ == "__main__":
    main()
