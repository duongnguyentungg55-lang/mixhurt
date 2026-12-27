"""Single source of truth constants for Mix Hurt Wolka standalone FB Autopilot."""

from __future__ import annotations

import re

SITE_URL = "https://mixhurtwolka.shop"
FB_PAGE_ID = "1487853314410075"
GRAPH_API_VERSION = "v26.0"
DEFAULT_MESSENGER_URL = "https://m.me/61597170003642"
WHATSAPP_URL = "https://wa.me/48880659992"
WHATSAPP_DISPLAY = "+48 880 659 992"
WAREHOUSE_ADDRESS = "ul. Nadrzeczna 16, Wólka Kosowska"
WAREHOUSE_HOURS = "Pn–Sb 07:00–16:00"
SHIPPING_SUMMARY = "Wysyłka w 24h PL & UE: DPD, InPost, COD"

# Brand identity (no cropping, #181B20 / #9CD400 badge)
BADGE_BG_HEX = "#181B20"
BADGE_ACCENT_HEX = "#9CD400"
BADGE_BG_RGB = (0x18, 0x1B, 0x20)
BADGE_ACCENT_RGB = (0x9C, 0xD4, 0x00)

MAX_MEDIA_BYTES = 3_800_000  # <= 3.8 MB
MIN_MEDIA_BYTES = 1_500
MAX_IMAGE_SIDE = 1920
MAX_ALBUM_PHOTOS = 20
MIN_TREND_SCORE = 60

MAX_POSTS_PER_DAY = 2
MIN_POST_INTERVAL_SECONDS = 6 * 3600  # >= 6h
DEDUP_SKU_DAYS = 14
FIRST_COMMENT_DELAY_SECONDS = 45
FIRST_COMMENT_RETRIES = 3

MAIN_POST_MIN_WORDS = 70
MAIN_POST_MAX_WORDS = 130
MAIN_POST_MIN_EMOJIS = 3
MAIN_POST_MAX_EMOJIS = 5
MAIN_POST_MIN_HASHTAGS = 4
MAIN_POST_MAX_HASHTAGS = 5
MAIN_POST_CTA_SENTENCE = (
    "Zapytaj o cenę hurtową — szczegóły w pierwszym komentarzu lub na WhatsApp."
)

# 16 blacklisted wholesale supplier domains (must never leak on Facebook)
BLOCKED_SUPPLIER_DOMAINS: tuple[str, ...] = (
    "hurtowniawolka.com",
    "wolka-centrum.eu",
    "wolkacentrum.eu",
    "wolka24.com",
    "wolkahurt.pl",
    "wolkahurtownia.pl",
    "wukonghurtownia.pl",
    "media.wukonghurtownia.pl",
    "ehurtwolka.pl",
    "centrumhurt.pl",
    "gdonline.pl",
    "e24wolka.eu",
    "asg3hurt.com",
    "ikonka.eu",
    "hurtowniazabawek.pl",
    "hurtowniaprzemyslowa.pl",
)

INTERNAL_LEAK_TOKENS: tuple[str, ...] = (
    "supplier_unit_netto",
    "source_url",
    "source_url_hash",
    "hala",
    "boks",
    "stoisko",
    "cipher_",
    "lindaa23",
)

BAIT_PHRASES: tuple[str, ...] = (
    "Skomentuj",
    "Zostaw kropkę",
    "Napisz Tak",
    "Udostępnij jeśli",
    "Taguj znajomego",
    "najtaniej",
    "okazja życia",
)

ALLOWED_PACKAGING_UNITS: tuple[str, ...] = ("pakiety", "kartony", "palety")

POLISH_DIACRITICS_RE = re.compile(r"[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]")
MHW_SKU_RE = re.compile(r"^MHW-[A-Z0-9][A-Z0-9\-]{1,62}$")
SYNTHETIC_SKU_RE = re.compile(r"-\d{12,}-\d+$")

SEO_B2B_KEYWORDS_PL: tuple[str, ...] = (
    "mix hurt wolka",
    "wólka kosowska",
    "wólce kosowskiej",
    "wólki kosowskiej",
    "hurtownia",
    "hurt b2b",
    "b2b",
    "pakiety",
    "kartony",
    "palety",
    "nowości",
    "bestsellery",
    "wysyłka 24h",
    "wysyłka w 24h",
    "agd",
    "odzież",
    "zabawki",
    "sklep",
    "butik",
    "allegro",
    "hurt",
)

# Deprecated Meta Graph API query parameters that must NEVER be sent in v26.0
FORBIDDEN_GRAPH_PARAMS: tuple[str, ...] = ("pretty", "debug", "date_format", "ids")
