import { describe, expect, it } from "vitest";
import {
  buildFirstComment,
  extractHashtags,
  getDailyFbPostLimit,
  validateFacebookPost,
} from "../worker/fbValidator";

const NOW = Date.UTC(2026, 11, 23, 12, 0, 0);
const MAIN =
  "Nowa kolekcja 🧢 👟 🧦 #MixHurtWolka #WolkaKosowska #HurtB2B #odziezhurt";

describe("Bot 3 — Facebook validator", () => {
  it("accepts a compliant post without links/prices", () => {
    const r = validateFacebookPost({ main: MAIN, category: "Odzież", now: NOW });
    expect(r.ok).toBe(true);
    expect(r.score).toBe(100);
    expect(r.metrics.emoji).toBe(3);
    expect(r.metrics.hashtags).toBe(4);
  });

  it("blocks links in the main post", () => {
    const r = validateFacebookPost({
      main: `${MAIN} https://mixhurtwolka.shop`,
      category: "Odzież",
      now: NOW,
    });
    expect(r.ok).toBe(false);
    expect(r.issues.some((i) => i.code === "LINK_IN_MAIN")).toBe(true);
  });

  it("blocks prices and VAT in the main post", () => {
    const r = validateFacebookPost({
      main: "Cena 54,00 zł #MixHurtWolka #WolkaKosowska #HurtB2B #odziezhurt 🧢 👟 🧦",
      category: "Odzież",
      now: NOW,
    });
    expect(r.issues.some((i) => i.code === "PRICE_OR_VAT_IN_MAIN")).toBe(true);
  });

  it("enforces emoji and hashtag ranges", () => {
    const fewEmoji = validateFacebookPost({
      main: "Test #MixHurtWolka #WolkaKosowska #HurtB2B #odziezhurt",
      category: "Odzież",
      now: NOW,
    });
    expect(fewEmoji.issues.some((i) => i.code === "EMOJI_OUT_OF_RANGE")).toBe(true);

    const manyTags = validateFacebookPost({
      main: "Test 🧢 👟 🧦 #a #b #c",
      category: "Odzież",
      now: NOW,
    });
    expect(manyTags.issues.some((i) => i.code === "HASHTAG_OUT_OF_RANGE")).toBe(true);
  });

  it("blocks the same SKU within 14 days", () => {
    const r = validateFacebookPost({
      main: MAIN,
      firstComment: "MHW-9999\nhttps://example.com/ok",
      category: "Odzież",
      now: NOW,
      history: [
        {
          publishedAt: NOW - 86_400_000,
          sku: "MHW-9999",
          category: "Odzież",
        },
      ],
    });
    expect(r.issues.some((i) => i.code === "SKU_USED_IN_14_DAYS")).toBe(true);
  });

  it("enforces the 6-hour gap", () => {
    const r = validateFacebookPost({
      main: MAIN,
      category: "Odzież",
      now: NOW,
      history: [
        {
          publishedAt: NOW - 2 * 3_600_000,
          sku: "MHW-1111",
          category: "Zabawki",
        },
      ],
    });
    expect(r.issues.some((i) => i.code === "TOO_CLOSE_TO_PREVIOUS_POST")).toBe(true);
  });

  it("enforces max 2 posts per day", () => {
    const r = validateFacebookPost({
      main: MAIN,
      category: "Odzież",
      now: NOW,
      history: [
        { publishedAt: NOW - 3_600_000, sku: "MHW-1111", category: "Zabawki" },
        { publishedAt: NOW - 2 * 3_600_000, sku: "MHW-2222", category: "AGD" },
      ],
    });
    expect(r.issues.some((i) => i.code === "TOO_MANY_POSTS_PER_DAY")).toBe(true);
  });

  it("builds the first comment with the SKU on the first line", () => {
    expect(buildFirstComment("mhw-1234", ["https://a.test", "https://b.test"])).toBe(
      "MHW-1234\nhttps://a.test\nhttps://b.test",
    );
  });

  it("extracts unique hashtags", () => {
    expect(extractHashtags("#MixHurtWolka #mixhurtwolka #HurtB2B")).toEqual([
      "#mixhurtwolka",
      "#hurtb2b",
    ]);
  });

  it("alternates daily limit between 2 posts (even day) and 3 posts (odd day)", () => {
    const evenDay = Date.UTC(2026, 11, 23, 19, 30, 0);
    const oddDay = Date.UTC(2026, 11, 24, 19, 30, 0);
    expect(getDailyFbPostLimit(evenDay)).toBe(2);
    expect(getDailyFbPostLimit(oddDay)).toBe(3);

    const oddThirdPost = validateFacebookPost({
      main: MAIN,
      category: "Odzież",
      now: oddDay,
      history: [
        { publishedAt: oddDay - 13 * 3_600_000, sku: "MHW-1111", category: "Zabawki" },
        { publishedAt: oddDay - 6.5 * 3_600_000, sku: "MHW-2222", category: "AGD" },
      ],
    });
    expect(oddThirdPost.ok).toBe(true);

    const oddFourthPost = validateFacebookPost({
      main: MAIN,
      category: "Odzież",
      now: oddDay,
      history: [
        { publishedAt: oddDay - 19 * 3_600_000, sku: "MHW-1111", category: "Zabawki" },
        { publishedAt: oddDay - 12.5 * 3_600_000, sku: "MHW-2222", category: "AGD" },
        { publishedAt: oddDay - 6.5 * 3_600_000, sku: "MHW-3333", category: "Obuwie" },
      ],
    });
    expect(oddFourthPost.issues.some((i) => i.code === "TOO_MANY_POSTS_PER_DAY")).toBe(true);
  });
});