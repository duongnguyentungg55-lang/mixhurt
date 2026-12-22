# Mix Hurt Wolka — Agent & Gemini API Guidelines

This file sets baseline rules loaded at the start of every coding agent session in this repository (`mixhurtwolka.shop` — Cloudflare Workers + Static Assets + D1).

**Persistent operating context (Zero-VPS Free Tier, B2B rules, Tool 3 KPIs, retention, phone reconciliation):** see [`docs/HERMES_CONTEXT.md`](docs/HERMES_CONTEXT.md).

For operational workflows, AI ops plugin, scrapers, VPS configs, zero-markup pricing, SEO, and anti-shadowban Facebook rules, see the separated private repo [`duongnguyentungg55-lang/mixhurt-ops`](https://github.com/duongnguyentungg55-lang/mixhurt-ops).

---

## 1. Gemini API Guidelines

- **Docs first**: Before writing or modifying Gemini API code, consult the **`geminiDocs` MCP server** (`gemini_search_docs` / `gemini_get_doc`) at `https://gemini-api-docs-mcp.dev`. If MCP is unavailable, use [`https://aistudio.google.com/llms.txt`](https://aistudio.google.com/llms.txt) or append `.md` to any `https://aistudio.google.com/docs/...` URL.
- **Use the Interactions API**: Default to the **Interactions API** (`client.interactions.create` in SDKs, or `POST https://generativelanguage.googleapis.com/v1/interactions` via REST) for all new features and migrations instead of `generateContent`, unless a specific feature explicitly requires `generateContent`.
- **Use current SDKs only**:
  - **JavaScript / TypeScript**: `@google/genai` (`>= 3.8.0`) — **never** use deprecated `@google/generative-ai`.
  - **Python**: `google-genai` (`>= 3.8.0`) — **never** use deprecated `google-generativeai`.
  - On Cloudflare Workers (`worker/`), lightweight direct REST calls to `/v1/interactions` are also acceptable when minimizing bundle size.
- **API version (`v1` vs `v1beta`)**:
  - Default to stable **`v1`** for standard text, multimodal, streaming, and stateful (`previous_interaction_id`) Interactions API calls.
  - Opt in to **`v1beta`** only for `v1beta`-only surfaces: Managed Agents (`agent=...` / `client.agents`), Decisions API (`gemini-decision-2`), Audio Transcription (`gemini-transcribe-1`), Music Generation (`lyria-4`, `lyria-3.5`, `lyria-3-clip-preview`), Live Interactions (`models/genie-4`), and Nano Banana 3 `v1beta` image fields (`background`, `image/png`, `8K`, `image_config.task`, hard masks).
- **Use current recommended models** (see <https://aistudio.google.com/docs/latest-model.md>):
  - `gemini-4-carbon` — strongest frontier reasoning, complex agentic coding, security auditing
  - `gemini-4-neon` — frontier intelligence with fast end-to-end completion (Paid Tier)
  - `gemini-4-hydrogen` — default fast, balanced model for agentic & multimodal tasks
  - `gemini-3.5-flash-lite` — fastest, lowest-cost model for high-throughput & Free Tier fallback
  - `gemini-3.1-flash-lite` — ultra-lightweight high-frequency tasks
  - `gemini-decision-2` — calibrated yes/no, choice, and rubric scoring (`v1beta` Decisions API)
  - `gemini-nano-banana-3` / `gemini-nano-banana-2.1` — image generation & editing
  - `gemini-transcribe-1` — speech-to-text (`v1beta`)
  - `gemini-embedding-2` — multimodal embeddings
  - **Never** use deprecated models (`gemini-2.5-*`, `gemini-2.0-*`, `gemini-1.5-*`, `gemini-4-argon`). Substitute `gemini-4-hydrogen` (with `gemini-3.5-flash-lite` fallback on transient `503`/`429` Free Tier spikes).
- **State & turn-scoping**:
  - Interactions are stored by default (`store: true`); pass `previous_interaction_id` for multi-turn state. Set `store: false` only when persistence is disallowed (disables `previous_interaction_id` and `background: true`).
  - Re-specify `tools`, `system_instruction`, and `generation_config` on every turn (they are interaction-scoped).
- **API key security**:
  - Read `GEMINI_API_KEY` exclusively from environment variables or Cloudflare Worker Secrets (`env.GEMINI_API_KEY`).
  - Always send keys in the `x-goog-api-key` HTTP header (never hardcode keys, never commit `.env` / `.dev.vars`, and never pass keys in URL query strings).
  - Note: Google AI Studio issues Authorization Keys (`AQ.`) restricted to the Gemini API by default.
- **Note on existing legacy calls**: `worker/index.ts` and `worker/image-search.ts` still contain legacy `generateContent` endpoints using older preview model strings. Do not copy those patterns for new code; migrate them to `/v1/interactions` (`gemini-4-hydrogen` → `gemini-3.5-flash-lite`) when refactoring AI routes.

### Coding Agent Setup Reference

```bash
# Connect Gemini Docs MCP server (Cursor, Claude Code, Codex, VS Code)
npx add-mcp "https://gemini-api-docs-mcp.dev"

# Install official Gemini API skill
npx skills add google-gemini/gemini-skills --skill gemini-api-dev

# Antigravity (bundles both MCP server and official Gemini skills)
agy plugin install https://github.com/google-gemini/gemini-skills
```

---

## 2. Mix Hurt Wolka Core Invariants & Verification Gate

- **Pinned Cloudflare Production Target**: Account `a291a7113f8ea05e881dc57d3c3496f8`, D1 `mixhurtwolka-db` (`1d64b532-c360-441a-9522-c7c39b1dfbed`). Never touch deprecated `336a...`.
- **Zero-markup pricing**: Preserve `markup_percent = 0` and exact 2-decimal grosz pricing (`price_rounding = 0`) unless explicitly instructed otherwise.
- **Full HD media invariant**: Keep `object-contain` (no cropping) on all product images, `1920px` upload/watermark targets, and D1 media binary size `<= 720 KB` (`base64 < 1 MB` D1 limit).
- **Mandatory verification before PR / deploy**:
  ```bash
  npm run typecheck
  npm run build
  npm test
  npx wrangler deploy --dry-run
  ```
- Never run live `wrangler deploy` or destructive D1 writes without explicit user confirmation.
