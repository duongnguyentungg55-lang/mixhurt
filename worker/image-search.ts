export interface SearchableProduct {
  id: string;
  sku: string;
  category: string;
  name: string;
  variant: string;
  description: string;
  badge: string;
  stock: string;
  packPrice: number;
  packSize: number;
  imageUrl: string;
}

export interface VisualSearchAnalysis {
  summary: string;
  category: string;
  productType: string;
  keywords: string[];
  colors: string[];
  material: string;
  detectedSku: string;
  aiUsed: boolean;
  quotaExceeded?: boolean;
  model: string;
}

export interface VisualSearchMatch {
  productId: string;
  score: number;
  matchPercent: number;
  matchedTerms: string[];
  matchType: "exact" | "similar";
  isExact: boolean;
}

const IMAGE_SEARCH_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    category: { type: "string" },
    productType: { type: "string" },
    keywords: {
      type: "array",
      items: { type: "string" },
    },
    colors: {
      type: "array",
      items: { type: "string" },
    },
    material: { type: "string" },
    detectedSku: { type: "string" },
  },
  required: ["summary", "category", "productType", "keywords"],
};

const POLISH_DIACRITICS: Record<string, string> = {
  ą: "a",
  ć: "c",
  ę: "e",
  ł: "l",
  ń: "n",
  ó: "o",
  ś: "s",
  ź: "z",
  ż: "z",
};

const STOP_WORDS = new Set([
  "dla",
  "oraz",
  "lub",
  "szt",
  "sztuk",
  "paczka",
  "pakiet",
  "karton",
  "hurt",
  "hurtowa",
  "hurtowy",
  "mix",
  "produkt",
  "zestaw",
  "nowosc",
  "kolor",
  "kolorow",
  "rozmiar",
  "rozmiary",
  "the",
  "and",
  "with",
  "for",
]);

export function normalizePl(input: string): string {
  return (input || "")
    .toLowerCase()
    .replace(/[ąćęłńóśźż]/g, (ch) => POLISH_DIACRITICS[ch] || ch)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(input: string): string[] {
  const norm = normalizePl(input);
  if (!norm) return [];
  return norm
    .split(/[\s-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function tokenMatches(haystackWords: string[], haystackFull: string, queryToken: string): boolean {
  if (!queryToken || queryToken.length < 2) return false;
  if (haystackFull.includes(queryToken)) return true;
  if (queryToken.length >= 4) {
    const stem = queryToken.slice(0, Math.min(queryToken.length - 1, 6));
    if (stem.length >= 4 && haystackWords.some((w) => w.startsWith(stem))) {
      return true;
    }
  }
  return false;
}

function tryParseAiJson(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  try {
    return JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function analyzeImageForSearch(opts: {
  ai?: Ai;
  geminiApiKey?: string;
  imageDataUrl: string;
  categories: string[];
  hint?: string;
  dominantColors?: string[];
}): Promise<VisualSearchAnalysis> {
  const uniqueCategories = Array.from(
    new Set(
      opts.categories
        .map((c) => c.trim())
        .filter((c) => c.length > 0),
    ),
  );
  const categoryListStr =
    uniqueCategories.length > 0
      ? uniqueCategories.join(", ")
      : "Odzież, Piżamy i Bielizna, Obuwie, Torebki i Plecaki, Biżuteria, Rękawiczki, Skarpety, Akcesoria, Perfumy, Kosmetyki i Zapachy, AGD, Zabawki, Prezenty, Kolekcja Świąteczna";

  const fallbackColors = (opts.dominantColors || [])
    .map((c) => c.trim())
    .filter((c) => c.length >= 2)
    .slice(0, 3);
  const hintKeywords = tokenize(opts.hint || "").slice(0, 8);
  const geminiKey = (opts.geminiApiKey || "").trim();

  if (!geminiKey && !opts.ai) {
    return {
      summary: hintKeywords.length
        ? `Wyszukiwanie: ${opts.hint?.trim().slice(0, 90)}`
        : "Analiza AI niedostępna w tym środowisku.",
      category: "",
      productType: hintKeywords[0] || "",
      keywords: hintKeywords,
      colors: fallbackColors,
      material: "",
      detectedSku: "",
      aiUsed: false,
      quotaExceeded: false,
      model: "unavailable",
    };
  }

  const systemPrompt = [
    "You are a precision visual product search engine for Mix Hurt Wolka, a Polish B2B wholesale store in Wólka Kosowska.",
    "Inspect the user's uploaded photo and extract exact Polish search attributes to match products in our catalog.",
    `Available store categories: ${categoryListStr}.`,
    "Rules:",
    "1) summary: concise natural Polish description of the main item (max 100 chars), e.g. 'Botki damskie czarne sznurowane ocieplane'.",
    "2) category: choose the single closest category from the available list (or empty string if unsure).",
    "3) productType: primary item noun in Polish (e.g. 'bluza', 'kurtka', 'sweter', 'piżama', 'skarpety', 'botki', 'torebka', 'plecak', 'rękawiczki', 'bransoletka', 'kolczyki', 'perfumy', 'zabawka').",
    "4) keywords: 6 to 12 Polish search keywords and synonyms describing type, style, gender, season, features (single words or short phrases).",
    "5) colors: 1 to 3 dominant colors in Polish (e.g. 'czarny', 'biały', 'beżowy', 'granatowy', 'czerwony').",
    "6) material: main material in Polish if visible (e.g. 'bawełna', 'welur', 'dzianina', 'stal', 'silikon', 'plusz', 'skóra', 'eko-skóra'), otherwise empty string.",
    "7) detectedSku: ONLY if a clear printed product code or SKU (such as 'PM3308-1', 'UBA683-3A', 'Z12A2321', 'MHW-AGD-201', 'A22T2') is unmistakably printed on the photo/label. Do NOT guess or invent codes; return empty string if none is clearly printed.",
    "Return ONLY valid JSON matching the schema with keys: summary, category, productType, keywords, colors, material, detectedSku.",
  ].join("\n");

  const userPromptText = opts.hint?.trim()
    ? `Przeanalizuj to zdjęcie produktu (wskazówka: ${opts.hint.trim().slice(0, 120)}) i zwróć atrybuty do wyszukiwania w katalogu hurtowni.`
    : "Przeanalizuj to zdjęcie produktu i zwróć atrybuty do wyszukiwania w katalogu hurtowni.";

  const buildAnalysisResult = (
    parsed: Record<string, unknown>,
    modelId: string,
  ): VisualSearchAnalysis => {
    const summary =
      typeof parsed.summary === "string" ? parsed.summary.trim().slice(0, 140) : "";
    const category =
      typeof parsed.category === "string" ? parsed.category.trim().slice(0, 60) : "";
    const productType =
      typeof parsed.productType === "string" ? parsed.productType.trim().slice(0, 60) : "";
    const keywords = Array.from(
      new Set([
        ...(Array.isArray(parsed.keywords)
          ? parsed.keywords
              .map((k) => (typeof k === "string" ? k.trim() : ""))
              .filter((k) => k.length >= 2)
              .slice(0, 14)
          : []),
        ...hintKeywords,
      ]),
    ).slice(0, 16);
    const colors = Array.isArray(parsed.colors)
      ? parsed.colors
          .map((c) => (typeof c === "string" ? c.trim() : ""))
          .filter((c) => c.length >= 2)
          .slice(0, 5)
      : fallbackColors;
    const material =
      typeof parsed.material === "string" ? parsed.material.trim().slice(0, 50) : "";
    const detectedSku =
      typeof parsed.detectedSku === "string"
        ? parsed.detectedSku.trim().toUpperCase().slice(0, 48)
        : "";

    return {
      summary: summary || productType || "Rozpoznano produkt na zdjęciu",
      category,
      productType,
      keywords,
      colors,
      material,
      detectedSku,
      aiUsed: true,
      quotaExceeded: false,
      model: modelId,
    };
  };

  let quotaExceeded = false;

  // 1) Prefer Google Gemini Vision API (free tier via Google AI Studio — 0 Cloudflare AI neurons)
  if (geminiKey) {
    const dataUrlMatch = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(
      opts.imageDataUrl,
    );
    if (dataUrlMatch) {
      const mimeType = dataUrlMatch[1] === "image/jpg" ? "image/jpeg" : dataUrlMatch[1];
      const base64Data = dataUrlMatch[2];
      const geminiModels = ["gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3-flash-preview"] as const;

      for (const geminiModel of geminiModels) {
        try {
          const resp = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-goog-api-key": geminiKey,
              },
              body: JSON.stringify({
                system_instruction: { parts: [{ text: systemPrompt }] },
                contents: [
                  {
                    role: "user",
                    parts: [
                      { text: userPromptText },
                      { inline_data: { mime_type: mimeType, data: base64Data } },
                    ],
                  },
                ],
                generationConfig: {
                  responseMimeType: "application/json",
                  temperature: 0.1,
                  maxOutputTokens: 450,
                },
              }),
            },
          );

          if (!resp.ok) {
            const errText = await resp.text().catch(() => `HTTP ${resp.status}`);
            if (resp.status === 429) quotaExceeded = true;
            console.warn(
              JSON.stringify({
                event: "image_search_gemini_error",
                model: geminiModel,
                status: resp.status,
                error: errText.slice(0, 240),
              }),
            );
            continue;
          }

          const json = (await resp.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text;
          const parsed = tryParseAiJson(rawText);
          if (parsed) {
            return buildAnalysisResult(parsed, geminiModel);
          }
        } catch (err) {
          console.warn(
            JSON.stringify({
              event: "image_search_gemini_exception",
              model: geminiModel,
              error: err instanceof Error ? err.message : String(err),
            }),
          );
        }
      }
    }
  }

  // 2) Fallback to Cloudflare Workers AI Vision
  const candidateModels = opts.ai
    ? ([
        "@cf/mistralai/mistral-small-3.1-24b-instruct",
        "@cf/meta/llama-4-scout-17b-16e-instruct",
      ] as const)
    : ([] as const);

  for (const modelId of candidateModels) {
    try {
      const output = (await opts.ai!.run(modelId, {
        messages: [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: [
              {
                type: "text",
                text: opts.hint?.trim()
                  ? `Przeanalizuj to zdjęcie produktu (wskazówka: ${opts.hint.trim().slice(0, 120)}) i zwróć atrybuty do wyszukiwania w katalogu hurtowni.`
                  : "Przeanalizuj to zdjęcie produktu i zwróć atrybuty do wyszukiwania w katalogu hurtowni.",
              },
              {
                type: "image_url",
                image_url: { url: opts.imageDataUrl },
              },
            ],
          },
        ],
        guided_json: IMAGE_SEARCH_SCHEMA,
        max_tokens: 450,
        temperature: 0.1,
      })) as { response?: unknown };

      const parsed = tryParseAiJson(output?.response);
      if (!parsed) continue;
      return buildAnalysisResult(parsed, modelId);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      if (/10,000 neurons|daily free allocation|rate limit|429/i.test(errMsg)) {
        quotaExceeded = true;
      }
      console.warn(
        JSON.stringify({
          event: "image_search_ai_error",
          modelId,
          quotaExceeded,
          error: errMsg,
        }),
      );
      if (quotaExceeded) break;
    }
  }

  return {
    summary: quotaExceeded
      ? "Limit darmowego AI (10 000 neuronów/dzień) wyczerpany — użyto dopasowania zapasowego"
      : "Dopasowanie zapasowe ze zdjęcia",
    category: "",
    productType: hintKeywords[0] || "",
    keywords: hintKeywords,
    colors: fallbackColors,
    material: "",
    detectedSku: "",
    aiUsed: false,
    quotaExceeded,
    model: quotaExceeded ? "quota-fallback" : "fallback",
  };
}

function normalizeCodeCompact(input: string): string {
  return normalizePl(input).replace(/[\s-]+/g, "");
}

function isStrictCodeMatch(detectedSku: string, prodSku: string, prodName: string): boolean {
  const compactDet = normalizeCodeCompact(detectedSku);
  // Require a concrete code (>= 4 chars and at least one digit) so generic brand/words never trigger 100% exact
  if (compactDet.length < 4 || !/\d/.test(compactDet)) return false;

  const compactSku = normalizeCodeCompact(prodSku);
  if (compactSku && (compactSku === compactDet || compactSku === `hw${compactDet}`)) {
    return true;
  }

  // Also check exact standalone code token inside raw product name (e.g. "Kod: UBA683-3A" or "PM3308-1")
  const rawTokens = (prodName || "")
    .split(/[\s,();/]+/)
    .map((t) => normalizeCodeCompact(t))
    .filter((t) => t.length >= 4 && /\d/.test(t));
  return rawTokens.some((tok) => tok === compactDet);
}

export function rankProductsForVisualQuery(
  products: SearchableProduct[],
  analysis: VisualSearchAnalysis,
  limit = 24,
): VisualSearchMatch[] {
  const safeLimit = Math.max(1, Math.min(48, Math.floor(limit || 24)));
  const normCategory = normalizePl(analysis.category);
  const skuTokens = tokenize(analysis.detectedSku);
  const typeTokens = tokenize(analysis.productType);
  const keywordTokens = Array.from(
    new Set([
      ...analysis.keywords.flatMap((k) => tokenize(k)),
      ...tokenize(analysis.summary),
    ]),
  ).filter((t) => !typeTokens.includes(t));
  const detailTokens = Array.from(
    new Set([
      ...analysis.colors.flatMap((c) => tokenize(c)),
      ...tokenize(analysis.material),
    ]),
  );

  const scored: Array<{
    productId: string;
    score: number;
    matchedTerms: string[];
    inStock: boolean;
    isExact: boolean;
  }> = [];

  for (const p of products) {
    const normSku = normalizePl(p.sku);
    const normCat = normalizePl(p.category);
    const normName = normalizePl(p.name);
    const normExtra = normalizePl(`${p.variant} ${p.description}`);
    const nameWords = tokenize(p.name);
    const extraWords = tokenize(`${p.variant} ${p.description}`);

    let score = 0;
    let isExact = false;
    const matched = new Set<string>();

    // 1. Strict 100% SKU / printed product code match
    if (analysis.detectedSku) {
      if (isStrictCodeMatch(analysis.detectedSku, p.sku, p.name)) {
        score += 200;
        isExact = true;
        matched.add(p.sku || analysis.detectedSku);
      } else if (normSku) {
        const cleanDetSku = normalizePl(analysis.detectedSku);
        if (cleanDetSku.length >= 4 && /\d/.test(cleanDetSku) && normSku.includes(cleanDetSku)) {
          score += 70;
          matched.add(p.sku);
        } else {
          for (const st of skuTokens) {
            if (st.length >= 4 && /\d/.test(st) && normSku.includes(st)) {
              score += 35;
              matched.add(st);
            }
          }
        }
      }
    }

    // 2. Primary product type match
    for (const tt of typeTokens) {
      if (tokenMatches(nameWords, normName, tt)) {
        score += 45;
        matched.add(tt);
      } else if (tokenMatches(extraWords, normExtra, tt)) {
        score += 18;
        matched.add(tt);
      }
    }

    // 3. Category match
    if (normCategory && normCat && (normCat === normCategory || normCat.includes(normCategory) || normCategory.includes(normCat))) {
      score += 20;
      matched.add(p.category);
    }

    // 4. Visual keywords & synonyms
    for (const kw of keywordTokens) {
      if (tokenMatches(nameWords, normName, kw)) {
        score += 16;
        matched.add(kw);
      } else if (tokenMatches(extraWords, normExtra, kw)) {
        score += 7;
        matched.add(kw);
      }
    }

    // 5. Color & material match
    for (const dt of detailTokens) {
      if (tokenMatches(nameWords, normName, dt) || tokenMatches(extraWords, normExtra, dt)) {
        score += 8;
        matched.add(dt);
      }
    }

    // Require at least a meaningful signal
    if (score >= 16) {
      scored.push({
        productId: p.id,
        score,
        matchedTerms: Array.from(matched).slice(0, 5),
        inStock: p.stock !== "Wyprzedany",
        isExact,
      });
    }
  }

  scored.sort((a, b) => {
    if (a.isExact !== b.isExact) return a.isExact ? -1 : 1;
    if (b.score !== a.score) return b.score - a.score;
    if (a.inStock !== b.inStock) return a.inStock ? -1 : 1;
    return 0;
  });

  const top = scored.slice(0, safeLimit);
  const maxSimilarScore = top.find((t) => !t.isExact)?.score || 60;

  return top.map((item) => {
    if (item.isExact) {
      return {
        productId: item.productId,
        score: item.score,
        matchPercent: 100,
        matchedTerms: item.matchedTerms,
        matchType: "exact" as const,
        isExact: true,
      };
    }
    // Non-exact matches are strictly labeled as similar (never falsely shown as 96-100%)
    const rawPct = Math.round((item.score / Math.max(maxSimilarScore, 75)) * 86);
    const matchPercent = Math.max(35, Math.min(89, rawPct));
    return {
      productId: item.productId,
      score: item.score,
      matchPercent,
      matchedTerms: item.matchedTerms,
      matchType: "similar" as const,
      isExact: false,
    };
  });
}
