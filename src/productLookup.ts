export interface LookupableProduct {
  id: string;
  sku?: string;
  isPublished?: number;
}

function buildLookupCandidates(rawQuery: string): string[] {
  const trimmed = String(rawQuery || "").trim();
  if (!trimmed) return [];
  const stripped = trimmed.replace(/[.,;:!?)\]]+$/, "").trim();
  if (stripped && stripped !== trimmed) {
    return [trimmed, stripped];
  }
  return [trimmed];
}

/**
 * Resolves a product from `?produkt=<id_or_sku>` deep links.
 * Supports exact/case-insensitive `id` as well as exact/case-insensitive `sku`
 * (used by Facebook album photo links such as `/?produkt=MHW-...&src=fb_album`).
 */
export function findProductByIdOrSku<T extends LookupableProduct>(
  products: readonly T[],
  rawQuery: string,
  opts?: { includeUnpublished?: boolean },
): T | undefined {
  const candidates = buildLookupCandidates(rawQuery);
  if (candidates.length === 0 || !Array.isArray(products) || products.length === 0) {
    return undefined;
  }

  const includeUnpublished = Boolean(opts?.includeUnpublished);
  const pool = includeUnpublished
    ? products
    : products.filter((p) => p && p.isPublished !== 0);

  for (const candidate of candidates) {
    const exactId = pool.find((p) => p.id === candidate);
    if (exactId) return exactId;
  }

  for (const candidate of candidates) {
    const lower = candidate.toLowerCase();
    const ciId = pool.find((p) => String(p.id || "").trim().toLowerCase() === lower);
    if (ciId) return ciId;
  }

  for (const candidate of candidates) {
    const upper = candidate.toUpperCase();
    const bySku = pool.find(
      (p) => String(p.sku || "").trim().toUpperCase() === upper,
    );
    if (bySku) return bySku;
  }

  return undefined;
}
