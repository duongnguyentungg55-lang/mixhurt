/**
 * Bot 5 — Broker V2 helpers: Merkandi feed (zero-price) and order guard.
 *
 * Rules:
 *  - Merkandi XML must NOT carry <price>; only JPEG/PNG images >= 500px (dimension
 *    check happens in Bot 1/ingest, here we keep URL + extension filters).
 *  - Floor price is a hard floor: HTTP 422 BELOW_MIN_FLOOR_PRICE.
 *  - Duplicate order_code: HTTP 409 DUPLICATE_ORDER_CODE.
 *  - WDT: pending proof -> WDT_PENDING_PROOF, otherwise WDT_0.
 */

export const MERKANDI_MAX_IMAGES = 7;
export const BROKER_MAX_LINES = 100;
export const BROKER_MAX_CARTONS = 5000;

const IMAGE_RE = /\.(jpe?g|png)(\?.*)?$/i;

export interface MerkandiItem {
  sku: string;
  name: string;
  imageUrls: string[];
}

export interface MerkandiParseResult {
  items: MerkandiItem[];
  ignoredPriceTags: number;
  ignoredImageCount: number;
}

function tagBlock(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}[\\s>][\\s\\S]*?<\\/${tag}>`, "gi");
  return xml.match(re) ?? [];
}

function innerText(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return m ? (m[1] ?? "").trim() : "";
}

export function parseMerkandiFeed(xml: string): MerkandiParseResult {
  const items = new Map<string, MerkandiItem>();
  let ignoredPriceTags = 0;
  let ignoredImageCount = 0;

  // <price> is never allowed in the feed; count and discard it explicitly.
  ignoredPriceTags = (xml.match(/<price[\s>]/gi) ?? []).length;

  const blocks = [
    ...tagBlock(xml, "item"),
    ...tagBlock(xml, "product"),
  ];

  for (const block of blocks) {
    const sku = innerText(block, "sku") || innerText(block, "code") || innerText(block, "supplier_sku");
    const name = innerText(block, "name") || innerText(block, "title");
    if (!sku || !name) continue;

    const imageBlocks = [...tagBlock(block, "image"), ...tagBlock(block, "images")];
    const imageUrls: string[] = [];
    for (const ib of imageBlocks) {
      const inner = /^<images[\s>]/i.test(ib) ? ib : innerText(ib, "image");
      for (const m of inner.match(/https?:\/\/\S+/gi) ?? []) {
            const url = m.replace(/[),;]+$/, "");
            if (IMAGE_RE.test(url) && !imageUrls.includes(url)) {
              if (imageUrls.length < MERKANDI_MAX_IMAGES) imageUrls.push(url);
              else ignoredImageCount += 1;
            } else {
              ignoredImageCount += 1;
            }
          }
    }

    const key = sku.toUpperCase();
    const existing = items.get(key);
    if (existing) {
      for (const url of imageUrls) {
        if (existing.imageUrls.length < MERKANDI_MAX_IMAGES && !existing.imageUrls.includes(url)) {
          existing.imageUrls.push(url);
        }
      }
    } else {
      items.set(key, { sku: key, name, imageUrls });
    }
  }

  return { items: Array.from(items.values()), ignoredPriceTags, ignoredImageCount };
}

export interface BrokerProduct {
  id: string;
  pack_price: number;
  min_floor_price: number | null;
}

export interface BrokerOrderItem {
  productId: string;
  cartons: number;
}

export type BrokerErrorCode =
  | "BELOW_MIN_FLOOR_PRICE"
  | "DUPLICATE_ORDER_CODE"
  | "PRODUCT_NOT_FOUND"
  | "INVALID_QUANTITY"
  | "TOO_MANY_LINES"
  | "WDT_PENDING_PROOF";

export interface BrokerOrderInput {
  orderCode: string;
  items: BrokerOrderItem[];
  products: BrokerProduct[];
  existingOrderCodes: Set<string>;
  wdtProof?: "pending" | "proof" | null;
}

export interface BrokerOrderEvaluation {
  ok: boolean;
  wdtStatus: "WDT_0" | "WDT_PENDING_PROOF";
  totalCartons: number;
  errors: Array<{ code: BrokerErrorCode; message: string; productId?: string }>;
}

export function evaluateBrokerOrder(input: BrokerOrderInput): BrokerOrderEvaluation {
  const errors: BrokerOrderEvaluation["errors"] = [];
  const productById = new Map(input.products.map((p) => [p.id, p]));
  let totalCartons = 0;

  if (input.items.length === 0) {
    errors.push({ code: "INVALID_QUANTITY", message: "Koszyk jest pusty." });
  }
  if (input.items.length > BROKER_MAX_LINES) {
    errors.push({ code: "TOO_MANY_LINES", message: `Maks. ${BROKER_MAX_LINES} pozycji.` });
  }
  if (input.existingOrderCodes.has(input.orderCode)) {
    errors.push({ code: "DUPLICATE_ORDER_CODE", message: "Kod zamówienia już istnieje." });
  }

  for (const item of input.items) {
    const cartons = Math.floor(Number(item.cartons));
    if (!Number.isFinite(cartons) || cartons < 1 || cartons > BROKER_MAX_CARTONS) {
      errors.push({ code: "INVALID_QUANTITY", message: "Nieprawidłowa ilość.", productId: item.productId });
      continue;
    }
    totalCartons += cartons;

    const product = productById.get(item.productId);
    if (!product) {
      errors.push({ code: "PRODUCT_NOT_FOUND", message: "Brak produktu w katalogu.", productId: item.productId });
      continue;
    }
    if (
      product.min_floor_price !== null &&
      product.min_floor_price !== undefined &&
      product.pack_price < product.min_floor_price
    ) {
      errors.push({
        code: "BELOW_MIN_FLOOR_PRICE",
        message: "Cena poniżej progu minimalnego.",
        productId: item.productId,
      });
    }
  }

  const wdtStatus = input.wdtProof === "pending" ? "WDT_PENDING_PROOF" : "WDT_0";
  if (wdtStatus === "WDT_PENDING_PROOF") {
    errors.push({ code: "WDT_PENDING_PROOF", message: "Wymagane dowód WDT przed potwierdzeniem." });
  }

  return { ok: errors.length === 0, wdtStatus, totalCartons, errors };
}