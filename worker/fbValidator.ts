// WHY: Website keeps wholesale Netto/Brutto visible, while Facebook MUST stay 0-price
// with 0 links in MAIN_POST to reduce reach throttling and prevent supplier leaks.

export interface FbAlbumDraft {
  mainPost: string;
  photoCaptions: Array<{ sku: string; caption: string }>;
  firstComment: string;
  // Pass the repo's single-source-of-truth blacklist (e.g. 16 domains) instead of duplicating lists.
  blockedDomains: readonly string[];
  internalTokens?: readonly string[];
}

export interface FbValidationResult {
  ok: boolean;
  errors: string[];
}

const PRICE_PATTERNS: RegExp[] = [
  /\b(pln|eur|usd|vnd|vnđ|vat|netto|brutto)\b/i,
  /\bzł\b|złot(?:y|ych|e)/i,
  /\d+[.,]\d{1,2}\s*(zł|pln|eur|€|\$)/i,
  /\b\d+\s*(zł|pln|eur|€|\$|vnđ)\b/i,
  /\b(cena|koszt)\s*[:=-]?\s*\d/i,
];

const LINK_RE = /(https?:\/\/|www\.|m\.me\/|wa\.me\/|bit\.ly\/)/i;

const BAIT_PATTERNS: RegExp[] = [
  /skomentuj/i,
  /zostaw\s+kropk[ęe]/i,
  /napisz\s+tak/i,
  /udost[ęe]pnij\s+je[śs]li/i,
  /taguj\s+znajom/i,
  /najtaniej/i,
  /okazja\s+[żz]ycia/i,
];

const HASHTAG_RE = /#[A-Za-zÀ-ž0-9_]+/gu;
const EMOJI_RE = /\p{Extended_Pictographic}/gu;

function findPriceViolation(text: string): string | null {
  for (const re of PRICE_PATTERNS) {
    const match = text.match(re);
    if (match) return match[0];
  }
  return null;
}

function findLeak(text: string, blockedDomains: readonly string[], internalTokens: readonly string[]): string | null {
  const lower = text.toLowerCase();
  for (const domain of blockedDomains) {
    if (domain && lower.includes(domain.toLowerCase())) return domain;
  }
  for (const token of internalTokens) {
    if (token && lower.includes(token.toLowerCase())) return token;
  }
  return null;
}

function hasAllCapsLine(text: string): boolean {
  return text.split(/\r?\n/).some((line) => {
    const letters = line.replace(/[^A-Za-zÀ-žĄąĆćĘęŁłŃńÓóŚśŹźŻż]/g, '');
    return letters.length >= 18 && letters === letters.toUpperCase();
  });
}

export function validateFbAlbumDraft(draft: FbAlbumDraft): FbValidationResult {
  const errors: string[] = [];
  const internalTokens = draft.internalTokens ?? ['hala', 'boks', 'stoisko', 'supplier_unit_netto'];
  const main = draft.mainPost.trim();

  const mainPrice = findPriceViolation(main);
  if (mainPrice) errors.push(`MAIN_POST_PRICE_FORBIDDEN: "${mainPrice}"`);
  if (LINK_RE.test(main)) errors.push('MAIN_POST_LINK_FORBIDDEN');
  if (hasAllCapsLine(main)) errors.push('MAIN_POST_ALL_CAPS_BLOCK');

  const words = main.split(/\s+/).filter(Boolean).length;
  if (words < 70 || words > 130) errors.push(`MAIN_POST_WORD_COUNT: ${words} (expected 70-130)`);

  const hashtags = main.match(HASHTAG_RE) ?? [];
  if (hashtags.length < 4 || hashtags.length > 5) {
    errors.push(`MAIN_POST_HASHTAGS: ${hashtags.length} (expected 4-5)`);
  }

  const emojis = main.match(EMOJI_RE) ?? [];
  if (emojis.length < 3 || emojis.length > 5) {
    errors.push(`MAIN_POST_EMOJIS: ${emojis.length} (expected 3-5)`);
  }

  for (const re of BAIT_PATTERNS) {
    if (re.test(main)) errors.push(`MAIN_POST_BAIT_FORBIDDEN: ${re.source}`);
  }

  const mainLeak = findLeak(main, draft.blockedDomains, internalTokens);
  if (mainLeak) errors.push(`MAIN_POST_LEAK: "${mainLeak}"`);

  if (draft.photoCaptions.length === 0 || draft.photoCaptions.length > 20) {
    errors.push(`PHOTO_COUNT_INVALID: ${draft.photoCaptions.length} (expected 1-20)`);
  }

  for (const [i, item] of draft.photoCaptions.entries()) {
    const pPrice = findPriceViolation(item.caption);
    if (pPrice) errors.push(`PHOTO_${i + 1}_PRICE_FORBIDDEN: "${pPrice}"`);
    const pLeak = findLeak(item.caption, draft.blockedDomains, internalTokens);
    if (pLeak) errors.push(`PHOTO_${i + 1}_LEAK: "${pLeak}"`);
    const expectedDeepLink = `https://mixhurtwolka.shop/?produkt=${item.sku}`;
    if (!item.caption.includes(expectedDeepLink)) {
      errors.push(`PHOTO_${i + 1}_MISSING_DEEP_LINK: ${expectedDeepLink}`);
    }
  }

  const commentPrice = findPriceViolation(draft.firstComment);
  if (commentPrice) errors.push(`FIRST_COMMENT_PRICE_FORBIDDEN: "${commentPrice}"`);
  const commentLeak = findLeak(draft.firstComment, draft.blockedDomains, internalTokens);
  if (commentLeak) errors.push(`FIRST_COMMENT_LEAK: "${commentLeak}"`);

  return { ok: errors.length === 0, errors };
}

// ---------------------------------------------------------------------------
// Backwards-compatible single-post validator (used by /api/admin/hot-hit/preview-fb
// and test/fb-validator.test.ts). The album validator above stays the source of
// truth for 20-photo albums; this one validates one MAIN_POST + First Comment.
// ---------------------------------------------------------------------------

export interface FbPostHistoryItem {
  publishedAt: number;
  sku?: string | null;
  category?: string | null;
}

export interface FbPostInput {
  main: string;
  firstComment?: string;
  category?: string;
  now?: number;
  maxPostsPerDay?: number;
  history?: FbPostHistoryItem[];
  blockedDomains?: readonly string[];
}

export interface FbIssue {
  code: string;
  message: string;
}

export interface FbMetrics {
  emoji: number;
  hashtags: number;
  words: number;
  links: number;
}

export interface FbValidationResultLegacy {
  ok: boolean;
  score: number;
  metrics: FbMetrics;
  issues: FbIssue[];
}

const DAY_MS = 86_400_000;
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

/**
 * Alternating daily cadence:
 * - even UTC day index -> 2 album posts/day (07:30, 19:30 CET)
 * - odd UTC day index  -> 3 album posts/day (07:30, 14:00, 20:30 CET; 6.5h apart)
 */
export function getDailyFbPostLimit(now: number = Date.now()): 2 | 3 {
  const dayIndex = Math.floor(now / DAY_MS);
  return Math.abs(dayIndex) % 2 === 0 ? 2 : 3;
}

export function buildFirstComment(sku: string, urls: readonly string[]): string {
  const normalizedSku = sku.trim().toUpperCase();
  const lines = [normalizedSku, ...urls.filter((u) => typeof u === 'string' && u.trim())];
  return lines.join('\n');
}

export function extractHashtags(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of text.match(HASHTAG_RE) ?? []) {
    const lower = tag.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      out.push(lower);
    }
  }
  return out;
}

export function validateFacebookPost(input: FbPostInput): FbValidationResultLegacy {
  const now = input.now ?? Date.now();
  const main = input.main ?? '';
  const issues: FbIssue[] = [];

  const emojis = main.match(EMOJI_RE) ?? [];
  const hashtags = extractHashtags(main);
  const links = main.match(LINK_RE) ?? [];
  const words = main.split(/\s+/).filter(Boolean).length;

  if (links.length > 0) {
    issues.push({ code: 'LINK_IN_MAIN', message: 'MAIN_POST cannot contain links.' });
  }
  if (findPriceViolation(main)) {
    issues.push({ code: 'PRICE_OR_VAT_IN_MAIN', message: 'MAIN_POST cannot contain prices or VAT.' });
  }
  if (emojis.length < 3 || emojis.length > 5) {
    issues.push({ code: 'EMOJI_OUT_OF_RANGE', message: `Expected 3-5 emojis, found ${emojis.length}.` });
  }
  if (hashtags.length < 4 || hashtags.length > 5) {
    issues.push({ code: 'HASHTAG_OUT_OF_RANGE', message: `Expected 4-5 hashtags, found ${hashtags.length}.` });
  }

  const firstComment = input.firstComment ?? '';
  const sku = (firstComment.split('\n')[0] ?? '').trim().toUpperCase();
  const history = input.history ?? [];

  if (sku) {
    const usedWithin14d = history.some(
      (h) =>
        h.sku &&
        h.sku.trim().toUpperCase() === sku &&
        now - h.publishedAt >= 0 &&
        now - h.publishedAt <= 14 * DAY_MS,
    );
    if (usedWithin14d) {
      issues.push({ code: 'SKU_USED_IN_14_DAYS', message: `SKU ${sku} was published in the last 14 days.` });
    }
  }

  const latest = history.reduce<number>(
    (max, h) => (h.publishedAt > max ? h.publishedAt : max),
    0,
  );
  if (latest > 0 && now - latest < SIX_HOURS_MS) {
    issues.push({
      code: 'TOO_CLOSE_TO_PREVIOUS_POST',
      message: 'Previous post is less than 6 hours away.',
    });
  }

  const dailyLimit = input.maxPostsPerDay ?? getDailyFbPostLimit(now);
  const todayKey = new Date(now).toISOString().slice(0, 10);
  const todayCount = history.filter((h) => new Date(h.publishedAt).toISOString().slice(0, 10) === todayKey).length;
  if (todayCount >= dailyLimit) {
    issues.push({
      code: 'TOO_MANY_POSTS_PER_DAY',
      message: `Maximum ${dailyLimit} posts per day (alternating 2/3 cadence).`,
    });
  }

  const ok = issues.length === 0;
  return {
    ok,
    score: ok ? 100 : Math.max(0, 100 - issues.length * 20),
    metrics: { emoji: emojis.length, hashtags: hashtags.length, words, links: links.length },
    issues,
  };
}