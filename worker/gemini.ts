// worker/gemini.ts — Google Generative Language Interactions API (v1) helper.
//
// The old generateContent endpoint is retired. All Gemini calls must go through
// POST https://generativelanguage.googleapis.com/v1/interactions with the key
// in the x-goog-api-key header (never in the URL). The API returns a step-based
// response; parseInteractionsText() reconstructs the plain text that the rest of
// the app expects.

export type GeminiInputPart =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mime_type: string }
  | { type: 'audio'; data: string; mime_type: string };

export interface GeminiGenerationConfig {
  temperature?: number;
  top_p?: number;
  max_output_tokens?: number;
  [key: string]: unknown;
}

export interface GeminiResponseFormat {
  type?: string;
  json_schema?: unknown;
  [key: string]: unknown;
}

export interface GeminiRequest {
  model: string;
  input: GeminiInputPart[];
  system_instruction?: string | { parts?: Array<{ text: string }> } | unknown;
  generation_config?: GeminiGenerationConfig;
  response_format?: GeminiResponseFormat;
  store?: boolean;
  [key: string]: unknown;
}

export interface GeminiCallOptions {
  apiKey: string;
  models?: string[];
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface GeminiResult {
  ok: boolean;
  text: string;
  model: string;
  status: number;
  error?: string;
  quotaExceeded?: boolean;
  raw?: unknown;
}

const DEFAULT_MODELS = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const;

const DEPRECATED_MODEL_PREFIXES = [
  'gemini-2.5-',
  'gemini-2.0-',
  'gemini-1.5-',
  'gemini-4-argon',
] as const;

const DEPRECATED_EXACT_MODELS = new Set([
  'gemini-3.6-flash',
  'gemini-3.8-flash',
  'gemini-3-flash-preview',
]);

export function isDeprecatedModel(model: string): boolean {
  const value = model.trim();
  if (!value) return true;
  if (DEPRECATED_EXACT_MODELS.has(value)) return true;
  return DEPRECATED_MODEL_PREFIXES.some((prefix) => value.startsWith(prefix));
}

/**
 * Build the fallback chain: the configured model first (when not deprecated),
 * then the two supported defaults. Duplicates are removed.
 */
export function buildModelChain(preferred?: string | null): string[] {
  const chain: string[] = [];
  const add = (model: string | undefined | null) => {
    if (!model) return;
    const value = model.trim();
    if (!value || isDeprecatedModel(value)) return;
    if (!chain.includes(value)) chain.push(value);
  };
  add(preferred);
  for (const model of DEFAULT_MODELS) add(model);
  if (chain.length === 0) chain.push(...DEFAULT_MODELS);
  return chain;
}

/**
 * The Interactions API returns steps; concatenate every text part in
 * `step.type === 'model_output'` steps, preserving order.
 */
function extractTextItems(items: unknown[], out: string[]): void {
  for (const item of items) {
    if (typeof item === 'string') {
      if (item) out.push(item);
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const part = item as { type?: unknown; text?: unknown; content?: unknown; parts?: unknown };
    if ((part.type === 'text' || part.type === undefined) && typeof part.text === 'string') {
      out.push(part.text);
      continue;
    }
    if (Array.isArray(part.content)) {
      extractTextItems(part.content, out);
    } else if (Array.isArray(part.parts)) {
      extractTextItems(part.parts, out);
    }
  }
}

export function parseInteractionsText(raw: unknown): string {
  if (!raw || typeof raw !== 'object') return '';
  const obj = raw as { steps?: unknown; outputs?: unknown; output_text?: unknown };

  const stepParts: string[] = [];
  if (Array.isArray(obj.steps)) {
    for (const step of obj.steps) {
      if (!step || typeof step !== 'object') continue;
      const stepObj = step as { type?: unknown; content?: unknown };
      if (stepObj.type !== 'model_output') continue;

      const content = stepObj.content;
      const list = Array.isArray(content)
        ? content
        : content && typeof content === 'object' && Array.isArray((content as { parts?: unknown }).parts)
          ? (content as { parts: unknown[] }).parts
          : [];
      extractTextItems(list, stepParts);
    }
  }
  if (stepParts.length > 0) return stepParts.join('\n');

  const outputParts: string[] = [];
  if (Array.isArray(obj.outputs)) {
    extractTextItems(obj.outputs, outputParts);
  }
  if (outputParts.length > 0) return outputParts.join('\n');

  if (typeof obj.output_text === 'string' && obj.output_text) {
    return obj.output_text;
  }
  return '';
}

function normalizeSystemInstruction(sys: unknown): string | undefined {
  if (typeof sys === 'string') return sys.trim() ? sys : undefined;
  if (sys && typeof sys === 'object' && Array.isArray((sys as { parts?: unknown }).parts)) {
    const joined = ((sys as { parts: Array<{ text?: unknown }> }).parts)
      .map((p) => (typeof p?.text === 'string' ? p.text : ''))
      .filter(Boolean)
      .join('\n')
      .trim();
    return joined || undefined;
  }
  return undefined;
}

function sanitizeGenerationConfig(
  model: string,
  config?: GeminiGenerationConfig,
): GeminiGenerationConfig | undefined {
  if (!config || typeof config !== 'object') return undefined;
  const cleaned: GeminiGenerationConfig = { ...config };
  if (model.startsWith('gemini-4-')) {
    delete cleaned.temperature;
    delete cleaned.top_p;
    delete cleaned.top_k;
  }
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

async function readLimitedText(response: Response, limit = 4000): Promise<string> {
  const text = await response.text().catch(() => '');
  return text.slice(0, limit);
}

/**
 * Call the Interactions API with automatic model fallback on transient or
 * model-compatibility errors. Returns the first successful model text; on total
 * failure returns the last status and a human-readable error. A 429 chain sets
 * quotaExceeded.
 */
export async function callGeminiInteractions(
  request: GeminiRequest,
  options: GeminiCallOptions,
): Promise<GeminiResult> {
  const apiKey = (options.apiKey || '').trim();
  if (!apiKey) {
    return { ok: false, text: '', model: request.model, status: 503, error: 'Missing GEMINI_API_KEY' };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const chain = buildModelChain(options.models?.[0] ?? request.model);
  const endpoint = 'https://generativelanguage.googleapis.com/v1/interactions';
  const errors: string[] = [];
  let lastStatus = 503;
  let lastModel = chain[chain.length - 1] || request.model;

  const normalizedSystem = normalizeSystemInstruction(request.system_instruction);

  for (const model of chain) {
    lastModel = model;
    const body: Record<string, unknown> = {
      model,
      input: request.input,
      store: false,
    };
    if (normalizedSystem !== undefined) body.system_instruction = normalizedSystem;
    const genConfig = sanitizeGenerationConfig(model, request.generation_config);
    if (genConfig !== undefined) body.generation_config = genConfig;
    if (request.response_format !== undefined) body.response_format = request.response_format;

    const controller = new AbortController();
    const timer = options.timeoutMs
      ? setTimeout(() => controller.abort(), options.timeoutMs)
      : null;
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(body),
        signal: controller?.signal,
      });

      if (response.ok) {
        const raw = await response.json().catch(() => null);
        const text = parseInteractionsText(raw);
        if (!text) {
          errors.push(`${model}: empty text`);
          lastStatus = 502;
          continue;
        }
        return { ok: true, text, model, status: 200, raw };
      }

      lastStatus = response.status;
      const detail = await readLimitedText(response);
      errors.push(`${model}:${response.status}`);
      if (
        response.status === 429 ||
        response.status === 404 ||
        response.status === 503 ||
        response.status === 502 ||
        response.status === 500 ||
        (response.status === 400 && !/API_KEY_INVALID|API key not valid/i.test(detail))
      ) {
        continue;
      }
      return {
        ok: false,
        text: '',
        model,
        status: response.status,
        error: detail || `HTTP ${response.status}`,
        raw: detail,
      };
    } catch (err) {
      lastStatus = 503;
      errors.push(`${model}:network`);
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { ok: false, text: '', model, status: 504, error: 'Gemini request timed out' };
      }
      continue;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  return {
    ok: false,
    text: '',
    model: lastModel,
    status: lastStatus,
    error: errors.slice(-3).join('; ') || 'All Gemini models failed',
    quotaExceeded: lastStatus === 429,
    raw: errors.join('; '),
  };
}