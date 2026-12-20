#!/usr/bin/env node
/**
 * PreToolUse safety gate hook for mixhurt-ai-ops plugin.
 * Inspects run_command invocations to prevent:
 *  1. Targeting deprecated Cloudflare account (336a...) -> DENY
 *  2. Destructive remote D1 SQL (DROP TABLE, TRUNCATE, unguarded DELETE FROM products) -> DENY
 *  3. Live production deploy or remote D1 mutating execution without confirmation -> ASK
 * Strictly follows Antigravity protojson PreToolUse stdout contract.
 */
import fs from "node:fs";

function readStdin() {
  try {
    return fs.readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function emit(payload) {
  process.stdout.write(JSON.stringify(payload) + "\n");
}

function main() {
  const raw = readStdin();
  let input = {};
  try {
    input = raw ? JSON.parse(raw) : {};
  } catch {
    emit({ decision: "allow" });
    return;
  }

  const toolCall = input.toolCall || {};
  const args = toolCall.args || {};
  const cmd = String(args.CommandLine || args.commandLine || args.command || "");

  if (!cmd.trim()) {
    emit({ decision: "allow" });
    return;
  }

  // 1. Hard block deprecated Cloudflare account prefix 336a when used with wrangler/CLOUDFLARE_ACCOUNT_ID
  if (
    /(CLOUDFLARE_ACCOUNT_ID|account_id)\s*[:=]\s*["']?336a/i.test(cmd) ||
    (/wrangler/i.test(cmd) && /\b336a[0-9a-f]{4,}/i.test(cmd))
  ) {
    emit({
      decision: "deny",
      reason:
        "Blocked by MixHurt AI Ops guard: deprecated Cloudflare account (336a...) is forbidden. Use pinned production account a291a7113f8ea05e881dc57d3c3496f8.",
    });
    return;
  }

  // 2. Hard block destructive SQL against remote D1
  const isRemoteD1 = /wrangler\s+d1\s+execute/i.test(cmd) && /--remote\b/i.test(cmd);
  if (isRemoteD1) {
    if (/\b(DROP\s+TABLE|TRUNCATE\s+TABLE)\b/i.test(cmd)) {
      emit({
        decision: "deny",
        reason:
          "Blocked by MixHurt AI Ops guard: DROP TABLE / TRUNCATE on remote D1 is forbidden. Create a backup and review manually.",
      });
      return;
    }
    if (/\bDELETE\s+FROM\s+products\b(?!.*\bWHERE\b)/i.test(cmd)) {
      emit({
        decision: "deny",
        reason:
          "Blocked by MixHurt AI Ops guard: unguarded DELETE FROM products on remote D1 is forbidden.",
      });
      return;
    }
    if (/\b(INSERT|UPDATE|DELETE|ALTER|REPLACE)\b/i.test(cmd)) {
      emit({
        decision: "ask",
        reason:
          "MixHurt AI Ops guard: this command mutates production remote D1. Confirm a backup (scripts/backup-d1-remote.mjs) was taken first.",
      });
      return;
    }
  }

  // 3. Ask confirmation for remote D1 migrations or live production wrangler deploy (non dry-run)
  if (/wrangler\s+d1\s+migrations\s+apply/i.test(cmd) && /--remote\b/i.test(cmd)) {
    emit({
      decision: "ask",
      reason:
        "MixHurt AI Ops guard: applying D1 migrations to --remote production. Confirm backup and review migration SQL.",
    });
    return;
  }

  if (
    (/(npm\s+run\s+deploy|wrangler\s+deploy)/i.test(cmd)) &&
    !/--dry-run\b/i.test(cmd)
  ) {
    emit({
      decision: "ask",
      reason:
        "MixHurt AI Ops guard: live production deployment to mixhurtwolka.shop. Confirm typecheck, tests, and --dry-run passed.",
    });
    return;
  }

  emit({ decision: "allow" });
}

main();
