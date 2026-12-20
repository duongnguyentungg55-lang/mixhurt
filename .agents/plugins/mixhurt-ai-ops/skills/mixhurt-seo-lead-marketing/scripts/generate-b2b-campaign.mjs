#!/usr/bin/env node
/**
 * Mix Hurt Wolka — Polish/EU B2B SEO & Anti-Shadowban Campaign Generator
 * Generates:
 *  1. Validated Facebook B2B post (0 banned words, 0 links in caption, clean Polish hooks + delayed 1st comment)
 *  2. Product + Offer JSON-LD & SEO meta tags
 *  3. B2B WhatsApp / Cold Email outreach copy (Polish + English)
 * Pure Node.js (zero external deps).
 *
 * Usage:
 *   node .agents/plugins/mixhurt-ai-ops/skills/mixhurt-seo-lead-marketing/scripts/generate-b2b-campaign.mjs \
 *     [--category "Skarpety"] [--sku "HW-3473630"] [--limit 3] [--out output/campaign.json]
 */
import fs from "node:fs";
import path from "node:path";

const FB_BANNED_KEYWORDS = [
  "zł", "pln", "vat", "netto", "brutto", "kup teraz", "promocja", "rabat",
  "taniej", "wyprzedaż", "cena", "koszt", "zapłać", "zamów teraz",
];

const HOOKS = [
  (name) => `Nowa dostawa prosto do naszego magazynu hurtowego w Wólce Kosowskiej — ${name} dostępne w pełnych opakowaniach zbiorczych dla sklepów i sprzedawców.`,
  (name) => `Pozycja, o którą regularnie pytają właściciele sklepów i sprzedawcy online — ${name} gotowe do szybkiej wysyłki z Wólki Kosowskiej.`,
  (name) => `Sprawdzone zaopatrzenie hurtowe dla Twojego biznesu — ${name} w oryginalnych pakietach hurtowych z dostawą 24h na terenie Polski i UE.`,
  (name) => `Rozpakowujemy świeży lot hurtowy w naszym magazynie — ${name}, idealny asortyment dla sklepów detalicznych, butików i dystrybutorów.`,
  (name) => `Sezonowa aktualizacja oferty B2B — ${name} dostępne od ręki w pakietach zbiorczych z wysyłką kurierską DPD i InPost.`,
];

const CATEGORY_HASHTAGS = {
  Skarpety: "#SkarpetyHurt #HurtowniaSkarpet #BieliznaHurt #WólkaKosowska #MixHurtWolka #HurtowniaOdzieży #ZaopatrzenieSklepów #B2BPolska #SprzedażHurtowa #Dostawa24h",
  Odzież: "#OdzieżHurt #HurtowniaOdzieży #WólkaKosowska #MixHurtWolka #ModaHurt #ButikZaopatrzenie #B2BPolska #SprzedażHurtowa #EcommercePL #Dostawa24h",
  Zabawki: "#ZabawkiHurt #HurtowniaZabawek #WólkaKosowska #MixHurtWolka #SklepZZabawkami #B2BPolska #ZaopatrzenieSklepów #SprzedażHurtowa #Dostawa24h",
  AGD: "#AGDHurt #HurtowniaAGD #ArtykułyDomoweHurt #WólkaKosowska #MixHurtWolka #B2BPolska #ZaopatrzenieSklepów #SprzedażHurtowa #Dostawa24h",
  default: "#WólkaKosowska #MixHurtWolka #HurtowniaWielobranżowa #B2BPolska #SprzedażHurtowa #ZaopatrzenieSklepów #Dystrybucja #EcommercePL #Dostawa24h #MagazynHurtowy",
};

function getArg(flag, fallback = null) {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return fallback;
  return process.argv[idx + 1];
}

function findRepoRoot(startDir) {
  let dir = startDir;
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(dir, "wrangler.jsonc"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

function validateFbSafety(caption, firstComment) {
  const issues = [];
  if (/https?:\/\/|www\./i.test(caption)) {
    issues.push("URL found in main caption (move to firstComment)");
  }
  const combined = `${caption} ${firstComment}`.toLowerCase();
  for (const kw of FB_BANNED_KEYWORDS) {
    // Match whole word or currency token so substrings like 'ocena' don't false-positive, while 'cena'/'zł' do
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(^|[^a-zA-ZąćęłńóśźżĄĆĘŁŃÓŚŹŻ])${escaped}($|[^a-zA-ZąćęłńóśźżĄĆĘŁŃÓŚŹŻ])`, "i");
    if (re.test(combined)) {
      issues.push(`Banned keyword detected: "${kw}"`);
    }
  }
  const exclamations = (caption.match(/!/g) || []).length;
  if (exclamations > 3) issues.push(`Too many exclamation marks (${exclamations})`);
  const hashtags = (firstComment.match(/#[\p{L}\p{N}_]+/gu) || []).length;
  if (hashtags > 35) issues.push(`Too many hashtags (${hashtags}/35)`);

  return {
    safe: issues.length === 0,
    score: issues.length === 0 ? 100 : Math.max(0, 100 - issues.length * 20),
    issues,
  };
}

function buildProductCampaign(product, idx) {
  const hook = HOOKS[idx % HOOKS.length](product.name);
  const hashtags = CATEGORY_HASHTAGS[product.category] || CATEGORY_HASHTAGS.default;
  const productUrl = `https://mixhurtwolka.shop/?produkt=${encodeURIComponent(product.id)}`;
  const imageUrl = product.imageUrl?.startsWith("http")
    ? product.imageUrl
    : `https://mixhurtwolka.shop${product.imageUrl || "/og-image.png"}`;

  // Anti-shadowban caption: NO links, NO prices, NO banned words
  const fbCaption = [
    hook,
    "",
    `Kategoria: ${product.category} | Kod produktu: ${product.sku}`,
    `Opakowanie zbiorcze: ${product.variant || `Pakiet ${product.packSize} szt.`}`,
    "",
    "Napisz HURT w komentarzu lub na Messengerze — prześlemy aktualną ofertę magazynową oraz zdjęcia realne.",
    "Kontakt bezpośredni WhatsApp: +48 880 659 992",
  ].join("\n");

  // Delayed first comment (30-60s after publish): links + WhatsApp + clean hashtags (no banned words!)
  const fbFirstComment = [
    `Katalog hurtowy online: ${productUrl}`,
    "WhatsApp B2B (szybka odpowiedź): https://wa.me/48880659992",
    `Zapytaj o dostępność magazynową dla modelu ${product.sku} w Wólce Kosowskiej.`,
    "",
    hashtags,
  ].join("\n");

  const safety = validateFbSafety(fbCaption, fbFirstComment);

  const seoMeta = {
    title: `${product.name.slice(0, 55)} — Hurtownia Mix Hurt Wolka`,
    description: `${product.category} hurt z Wólki Kosowskiej: ${product.name} (${product.variant || `pakiet ${product.packSize} szt.`}). Bezpośredni import, wysyłka 24h PL i UE.`,
    canonical: productUrl,
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "Product",
      sku: product.sku,
      name: product.name,
      category: product.category,
      image: [imageUrl],
      description: product.desc || `${product.name} — oferta hurtowa Mix Hurt Wolka.`,
      brand: { "@type": "Brand", name: "Mix Hurt Wolka" },
      offers: {
        "@type": "Offer",
        url: productUrl,
        priceCurrency: "PLN",
        price: Number(product.packPrice).toFixed(2),
        availability:
          product.stock === "Dostępny"
            ? "https://schema.org/InStock"
            : "https://schema.org/OutOfStock",
        seller: { "@type": "Organization", name: "Mix Hurt Wolka" },
      },
    },
  };

  const b2bOutreachPl = [
    `Dzień dobry,`,
    `jesteśmy hurtownią wielobranżową z Wólki Kosowskiej (Mix Hurt Wolka). Mamy świeżą dostawę w kategorii ${product.category}, m.in. ${product.name} (SKU: ${product.sku}, ${product.variant || `pakiet ${product.packSize} szt.`}, ${Number(product.packPrice).toFixed(2)} zł netto/pakiet).`,
    `Wysyłamy w 24h (DPD / InPost / pobranie) na terenie Polski i UE, przy większych zamówieniach naliczamy progi -5% / -10%.`,
    `Pełny katalog z cenami hurtowymi: ${productUrl}`,
    `Chętnie wyślemy aktualną listę bestsellerów na WhatsApp (+48 880 659 992).`,
  ].join("\n");

  return {
    sku: product.sku,
    name: product.name,
    category: product.category,
    packPricePln: product.packPrice,
    facebook: {
      hookIndex: idx % HOOKS.length,
      caption: fbCaption,
      firstComment: fbFirstComment,
      firstCommentDelaySec: 45,
      safety,
    },
    seoMeta,
    b2bOutreachPl,
  };
}

function main() {
  const root = findRepoRoot(process.cwd());
  const category = getArg("--category");
  const sku = getArg("--sku");
  const limit = Math.max(1, Math.min(20, parseInt(getArg("--limit", "3"), 10) || 3));
  const outPath = getArg("--out");

  const extraPath = path.join(root, "public", "pimg", "extra-products.json");
  if (!fs.existsSync(extraPath)) {
    console.error("ERROR: public/pimg/extra-products.json not found.");
    process.exit(1);
  }

  const extra = JSON.parse(fs.readFileSync(extraPath, "utf8"));
  let pool = extra.filter((p) => Number(p?.packPrice) > 0 && p?.stock === "Dostępny");

  if (sku) {
    pool = pool.filter((p) => String(p.sku || "").toUpperCase() === sku.toUpperCase());
  } else if (category) {
    pool = pool.filter((p) => String(p.category || "").toLowerCase() === category.toLowerCase());
  }

  const selected = pool.slice(0, limit);
  if (selected.length === 0) {
    console.error("No matching products found for given filter.");
    process.exit(1);
  }

  const campaigns = selected.map((p, idx) => buildProductCampaign(p, idx));
  const unsafeCount = campaigns.filter((c) => !c.facebook.safety.safe).length;

  console.log("============================================================");
  console.log("  MIX HURT WOLKA — B2B SEO & ANTI-SHADOWBAN CAMPAIGN BUNDLE");
  console.log(`  Generated: ${campaigns.length} product campaigns | Safe FB: ${campaigns.length - unsafeCount}/${campaigns.length}`);
  console.log("============================================================");

  for (const c of campaigns) {
    console.log(`\n--- [${c.sku}] ${c.name} (${c.category} | ${c.packPricePln} zł) ---`);
    console.log(`FB Safety Score: ${c.facebook.safety.score}/100 (${c.facebook.safety.safe ? "SAFE" : "NEEDS FIX"})`);
    if (c.facebook.safety.issues.length) {
      console.log(`FB Issues: ${c.facebook.safety.issues.join("; ")}`);
    }
    console.log(`SEO Title: ${c.seoMeta.title}`);
    console.log(`FB Caption:\n${c.facebook.caption}`);
    console.log(`FB 1st Comment (+45s):\n${c.facebook.firstComment}`);
  }

  if (outPath) {
    const abs = path.resolve(root, outPath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, JSON.stringify({ generatedAt: new Date().toISOString(), campaigns }, null, 2), "utf8");
    console.log(`\nSaved campaign JSON -> ${path.relative(root, abs)}`);
  }

  if (unsafeCount > 0) process.exitCode = 1;
}

main();
