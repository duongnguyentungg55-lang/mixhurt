---
name: mixhurt-ai-ops
description: >-
  AI System Operations orchestrator for Mix Hurt Wolka (mixhurtwolka.shop).
  Use when monitoring system health, running daily operational checklists,
  auditing Cloudflare Worker / D1 / Cron / Command Center / Viber / Messenger /
  Facebook queue readiness, diagnosing incidents, or coordinating scheduled ops.
---

# Mix Hurt AI System Operations (`mixhurt-ai-ops`)

This skill turns the agent into an autonomous **AI Systems Operator (SRE + E-commerce Ops Lead)** for `mixhurtwolka.shop` (Cloudflare Workers + Static Assets + D1 + VPS background node + GitHub Actions).

## Quick-Start Diagnostic

Always start an operations check by running the bundled health script from the repository root:

```bash
node .agents/plugins/mixhurt-ai-ops/skills/mixhurt-ai-ops/scripts/system-health-check.mjs
```

Optional live production probe (only when network access to `mixhurtwolka.shop` is available):

```bash
node .agents/plugins/mixhurt-ai-ops/skills/mixhurt-ai-ops/scripts/system-health-check.mjs --live
```

## Daily AI Operations Runbook (Warsaw Time — CET/CEST)

| Window (Warsaw) | Subsystem | Automated Action / Verification |
| :--- | :--- | :--- |
| **02:00 UTC** | GitHub Actions (`ops.yml`) | Daily D1 remote backup + secret readiness report. Verify latest workflow run succeeded. |
| **06:00 Warsaw** | Worker Cron (`competitor-news-monitor`) | Multi-source competitor trend scan + AI scoring cached into `hot_hit_cache`. Verify `zero_empty_fallback_used` and cache freshness. |
| **07:30 Warsaw** | Worker Cron (`publishScheduledPosts`) | Morning B2B Facebook post dispatch from `fb_post_queue` (uses `env.FB_PAGE_TOKEN`). Check `post_history` for `FAILED` rows. |
| **Continuous** | Viber Pipeline (`/api/viber/ingest`, `viber-auto-master.py`) | Ingest supplier images/messages with `markup_percent = 0`. Items with missing price stay `draft` (never published with 0 zł). |
| **Continuous** | Messenger Bot (`/api/messenger/webhook`) | D1-backed Messenger responder (`messenger_conversations`, `messenger_human_takeover`). Enforces `min_floor_price` floor guard. |
| **19:30 Warsaw** | Worker Cron (`publishScheduledPosts`) | Evening B2B Facebook post dispatch. Enforce >= 3.5h spacing & max 3 posts/day. |

## Incident Triage Playbook

1. **Catalog Missing / Stale Products**:
   - Run `node scripts/audit-d1-products.mjs` (read-only) to compare D1 remote vs `public/pimg/extra-products.json`.
   - Take a backup first: `node scripts/backup-d1-remote.mjs`.
   - Preview sync: `node scripts/sync-d1-products-safe.mjs mixhurtwolka-db --dry-run`.
2. **Facebook Queue Stuck (`QUEUED` / `FAILED`)**:
   - Confirm `FB_PAGE_TOKEN` is configured as a Cloudflare Worker Secret (never in D1 `admin_fb_config`).
   - Confirm `wrangler.jsonc` cron triggers match scheduled publish windows.
   - Validate post copy via `b2b-wholesale-ops` (`action: "validate"`) to rule out shadowban/policy rejections.
3. **Viber Ingest Dropping Items or Applying Wrong Price**:
   - Verify `viber_settings.markup_percent = 0` and `BRIDGE_TOKEN` / `VIBER_BOT_TOKEN` Worker Secrets exist.
   - Switch to the `mixhurt-auto-scrape-publish` skill to audit zero-markup enforcement.
4. **D1 Quota / Latency Spikes**:
   - Check `/api/bootstrap` Edge cache (`caches.default`, 30 min TTL + 10 min isolate memo).
   - Check whether unmigrated base64 images in D1 `media_assets` are inflating reads — see `mixhurt-expert-upgrade` for R2 migration steps.
5. **Pre-Deploy Verification Gate**:
   - Run:
     ```bash
     npm run typecheck && npm test && npm run build && npx wrangler deploy --dry-run
     ```
   - Never deploy to account `336a...`; verify `wrangler.jsonc` pins `a291a7113f8ea05e881dc57d3c3496f8` and DB `1d64b532-c360-441a-9522-c7c39b1dfbed`.

## References

- System topology, routes, tables, and cron schedule: [architecture-map.md](./references/architecture-map.md)
