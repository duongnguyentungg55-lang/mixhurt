// 3-Theme Live Design System (Sunset Pop / Cyber Neon / Cobalt Fresh),
// Netto/Brutto display toggle, 06:00 drop countdown, marquee & Command Palette (⌘K).
// Strict CSP-safe external ES module (no inline scripts).

import { applyDomTranslations, getLang, getStoredLang, isValidLang, setLang, t, translateCategory } from "./i18n";

export type ThemeId = "sunset" | "neon" | "cobalt";
export type TaxMode = "netto" | "brutto";

const THEME_KEY = "mhw_theme";
const TAX_KEY = "mhw_tax";

const THEME_META: Record<ThemeId, { label: string; color: string }> = {
  sunset: { label: "Sunset Pop", color: "#4C1D95" },
  neon: { label: "Cyber Neon", color: "#080614" },
  cobalt: { label: "Cobalt Fresh", color: "#0038CC" },
};

const QUICK_CATEGORIES: ReadonlyArray<{ value: string; icon: string; label: string }> = [
  { value: "Odzież", icon: "🧥", label: "Odzież S–XXL" },
  { value: "Piżamy i Bielizna", icon: "🌙", label: "Piżamy" },
  { value: "Obuwie", icon: "🥾", label: "Obuwie" },
  { value: "Torebki i Plecaki", icon: "👜", label: "Torebki" },
  { value: "Biżuteria", icon: "💍", label: "Biżuteria" },
  { value: "Skarpety", icon: "🧦", label: "Skarpety" },
  { value: "AGD", icon: "⚡", label: "AGD & RTV" },
  { value: "Zabawki", icon: "🧸", label: "Zabawki" },
  { value: "Prezenty", icon: "🎁", label: "Prezenty" },
  { value: "Kolekcja Świąteczna", icon: "🎄", label: "Święta" },
  { value: "Palety i Kartony", icon: "📦", label: "Palety Mix" },
];

function isValidTheme(value: string | null): value is ThemeId {
  return value === "sunset" || value === "neon" || value === "cobalt";
}

function getStoredTheme(): ThemeId {
  try {
    const raw = localStorage.getItem(THEME_KEY);
    return isValidTheme(raw) ? raw : "sunset";
  } catch {
    return "sunset";
  }
}

export function getStoredTax(): TaxMode {
  try {
    return localStorage.getItem(TAX_KEY) === "brutto" ? "brutto" : "netto";
  } catch {
    return "netto";
  }
}

let currentTaxMode: TaxMode = typeof window !== "undefined" ? getStoredTax() : "netto";

export function getTaxMode(): TaxMode {
  return currentTaxMode;
}

export function applyTheme(theme: ThemeId): void {
  const safeTheme: ThemeId = isValidTheme(theme) ? theme : "sunset";
  document.documentElement.setAttribute("data-theme", safeTheme);
  try {
    localStorage.setItem(THEME_KEY, safeTheme);
  } catch {
    // ignore storage errors in private mode
  }

  const metaTheme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute("content", THEME_META[safeTheme].color);

  document.querySelectorAll<HTMLElement>("[data-set-theme]").forEach((btn) => {
    const active = btn.getAttribute("data-set-theme") === safeTheme;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
}

export function applyTaxMode(mode: TaxMode, notify = true): void {
  const safeMode: TaxMode = mode === "brutto" ? "brutto" : "netto";
  currentTaxMode = safeMode;
  document.documentElement.setAttribute("data-tax", safeMode);
  try {
    localStorage.setItem(TAX_KEY, safeMode);
  } catch {
    // ignore
  }

  document.querySelectorAll<HTMLElement>("[data-tax-thumb]").forEach((thumb) => {
    thumb.style.transform = safeMode === "brutto" ? "translateX(100%)" : "translateX(0%)";
  });
  document.querySelectorAll<HTMLElement>("[data-tax-toggle]").forEach((btn) => {
    const active = btn.getAttribute("data-tax-toggle") === safeMode;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  });

  if (notify && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("mhw:taxchange", { detail: { mode: safeMode } }));
  }
}

function startDropCountdown(): void {
  const timerEl = document.getElementById("dropTimer");
  if (!timerEl) return;

  const tick = () => {
    const now = new Date();
    const target = new Date(now);
    target.setHours(6, 0, 0, 0);
    if (target <= now) target.setDate(target.getDate() + 1);
    const totalSec = Math.max(0, Math.floor((target.getTime() - now.getTime()) / 1000));
    const hh = String(Math.floor(totalSec / 3600)).padStart(2, "0");
    const mm = String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0");
    const ss = String(totalSec % 60).padStart(2, "0");
    timerEl.textContent = `${hh}:${mm}:${ss}`;
  };
  tick();
  window.setInterval(tick, 1000);
}

function syncAnnouncementMarquee(): void {
  const source = document.getElementById("announcementText");
  const track = document.getElementById("announcementMarqueeDup");
  if (!source || !track) return;

  const sync = () => {
    const text = source.textContent?.trim() || "Wysyłka 24h PL & UE • Wólka Kosowska";
    track.textContent = text;
  };
  sync();
  const obs = new MutationObserver(sync);
  obs.observe(source, { childList: true, characterData: true, subtree: true });
}

function bindCartBadgeBounce(): void {
  const badge = document.getElementById("headerCartBadge");
  if (!badge) return;
  let lastVal = badge.textContent || "0";
  const obs = new MutationObserver(() => {
    const nextVal = badge.textContent || "0";
    if (nextVal !== lastVal) {
      lastVal = nextVal;
      badge.classList.remove("animate-bounce-once");
      void badge.offsetWidth;
      badge.classList.add("animate-bounce-once");
    }
  });
  obs.observe(badge, { childList: true, characterData: true, subtree: true });
}

function runCatalogSearch(query: string): void {
  const clean = query.trim();
  const desktop = document.getElementById("searchDesktop") as HTMLInputElement | null;
  const mobile = document.getElementById("searchMobile") as HTMLInputElement | null;
  if (desktop) {
    desktop.value = clean;
    desktop.dispatchEvent(new Event("input", { bubbles: true }));
  } else if (mobile) {
    mobile.value = clean;
    mobile.dispatchEvent(new Event("input", { bubbles: true }));
  }
  document.getElementById("katalog")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function jumpToCategory(category: string): void {
  const select = document.getElementById("categorySelect") as HTMLSelectElement | null;
  if (select) {
    const hasOption = Array.from(select.options).some((opt) => opt.value === category);
    if (hasOption) {
      select.value = category;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }
  document.getElementById("katalog")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function clickAction(action: string): void {
  const target = document.querySelector<HTMLElement>(`[data-action="${action}"]`);
  target?.click();
}

function initCommandPalette(): void {
  const modal = document.getElementById("cmdPaletteModal");
  const input = document.getElementById("cmdPaletteInput") as HTMLInputElement | null;
  const list = document.getElementById("cmdPaletteList");
  const openBtn = document.getElementById("btnCmdOpen");
  if (!modal || !input || !list) return;

  type CmdItem = { group: string; icon: string; label: string; hint?: string; run: () => void };

  const buildItems = (q: string): CmdItem[] => {
    const lang = getLang();
    const ql = q.trim().toLowerCase();
    const items: CmdItem[] = [];

    if (q.trim()) {
      items.push({
        group: t("catalog_title", lang),
        icon: "🔎",
        label: `${t("cmd_search_prefix", lang)} "${q.trim()}"`,
        hint: "Enter",
        run: () => runCatalogSearch(q),
      });
    }

    const actions: CmdItem[] = [
      { group: t("cmd_group_lang", lang), icon: "🇵🇱", label: "Polski (PL)", hint: lang === "pl" ? "✓" : "", run: () => setLang("pl") },
      { group: t("cmd_group_lang", lang), icon: "🇻🇳", label: "Tiếng Việt (VI)", hint: lang === "vi" ? "✓" : "", run: () => setLang("vi") },
      { group: t("cmd_group_lang", lang), icon: "🇨🇳", label: "中文 (ZH)", hint: lang === "zh" ? "✓" : "", run: () => setLang("zh") },
      { group: t("cmd_group_theme", lang), icon: "🌅", label: "Theme: Sunset Pop", run: () => applyTheme("sunset") },
      { group: t("cmd_group_theme", lang), icon: "⚡", label: "Theme: Cyber Neon", run: () => applyTheme("neon") },
      { group: t("cmd_group_theme", lang), icon: "💎", label: "Theme: Cobalt Fresh", run: () => applyTheme("cobalt") },
      {
        group: t("cmd_group_actions", lang),
        icon: "📷",
        label: t("cmd_ai", lang),
        run: () => clickAction("open-image-search"),
      },
      {
        group: t("cmd_group_actions", lang),
        icon: "🛒",
        label: t("cmd_cart", lang),
        run: () => clickAction("open-cart"),
      },
      {
        group: t("cmd_group_actions", lang),
        icon: "🧾",
        label: t("cmd_tax", lang),
        run: () => applyTaxMode(getStoredTax() === "netto" ? "brutto" : "netto"),
      },
      {
        group: t("cmd_group_actions", lang),
        icon: "▦",
        label: t("cmd_grid", lang),
        run: () => document.getElementById("btnViewGrid")?.click(),
      },
      {
        group: t("cmd_group_actions", lang),
        icon: "☰",
        label: t("cmd_table", lang),
        run: () => document.getElementById("btnViewTable")?.click(),
      },
      {
        group: t("cmd_group_actions", lang),
        icon: "🔒",
        label: t("cmd_admin", lang),
        run: () => clickAction("open-admin-entry"),
      },
      ...QUICK_CATEGORIES.map((c) => ({
        group: t("cmd_group_cats", lang),
        icon: c.icon,
        label: lang === "pl" ? c.label : translateCategory(c.value, lang),
        hint: "→",
        run: () => jumpToCategory(c.value),
      })),
    ];

    const filtered = ql
      ? actions.filter((a) => `${a.label} ${a.group}`.toLowerCase().includes(ql))
      : actions;
    return [...items, ...filtered];
  };

  let currentItems: CmdItem[] = [];

  const render = (q: string) => {
    currentItems = buildItems(q);
    list.innerHTML = "";
    if (!currentItems.length) {
      const empty = document.createElement("div");
      empty.className = "py-6 text-center text-xs sub-text";
      empty.textContent = t("cmd_empty");
      list.appendChild(empty);
      return;
    }

    let lastGroup = "";
    currentItems.forEach((item, idx) => {
      if (item.group !== lastGroup) {
        lastGroup = item.group;
        const header = document.createElement("div");
        header.className = "px-3 pt-2.5 pb-1 text-[10px] font-mono font-bold uppercase tracking-wider sub-text";
        header.textContent = lastGroup;
        list.appendChild(header);
      }

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className =
        "cmd-row w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between gap-3 text-xs font-bold transition cursor-pointer";
      btn.dataset.cmdIndex = String(idx);

      const left = document.createElement("span");
      left.className = "flex items-center gap-2.5 min-w-0";
      const ic = document.createElement("span");
      ic.className = "text-sm shrink-0";
      ic.textContent = item.icon;
      const lbl = document.createElement("span");
      lbl.className = "truncate";
      lbl.textContent = item.label;
      left.append(ic, lbl);

      const hint = document.createElement("span");
      hint.className = "font-mono text-[10px] sub-text shrink-0";
      hint.textContent = item.hint || "↵";

      btn.append(left, hint);
      btn.addEventListener("click", () => {
        close();
        item.run();
      });
      list.appendChild(btn);
    });
  };

  const open = () => {
    modal.classList.remove("hidden");
    modal.classList.add("flex");
    input.value = "";
    render("");
    window.setTimeout(() => input.focus(), 30);
  };

  const close = () => {
    modal.classList.add("hidden");
    modal.classList.remove("flex");
  };

  openBtn?.addEventListener("click", open);
  modal.querySelectorAll<HTMLElement>("[data-cmd-close]").forEach((el) => {
    el.addEventListener("click", close);
  });
  modal.addEventListener("click", (e) => {
    if (e.target === modal) close();
  });
  input.addEventListener("input", () => render(input.value));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (currentItems.length > 0) {
        const chosen = currentItems[0];
        close();
        chosen.run();
      } else if (input.value.trim()) {
        const q = input.value;
        close();
        runCatalogSearch(q);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  });

  window.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (modal.classList.contains("hidden")) open();
      else close();
    } else if (e.key === "Escape" && !modal.classList.contains("hidden")) {
      close();
    }
  });
}

function initThemeSystem(): void {
  applyTheme(getStoredTheme());
  applyTaxMode(getStoredTax(), false);
  applyDomTranslations(getStoredLang());

  document.querySelectorAll<HTMLElement>("[data-set-theme]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.getAttribute("data-set-theme");
      if (isValidTheme(next)) applyTheme(next);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-tax-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.getAttribute("data-tax-toggle") === "brutto" ? "brutto" : "netto";
      applyTaxMode(next);
    });
  });

  document.querySelectorAll<HTMLElement>("[data-lang-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.getAttribute("data-lang-toggle");
      if (isValidLang(next)) setLang(next);
    });
  });

  startDropCountdown();
  syncAnnouncementMarquee();
  bindCartBadgeBounce();
  initCommandPalette();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initThemeSystem);
} else {
  initThemeSystem();
}
