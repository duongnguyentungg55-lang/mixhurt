#!/usr/bin/env node
/**
 * SessionStart hook for mixhurt-ai-ops plugin.
 * Injects a concise operational snapshot (pinned CF/D1 target, catalog size, zero-markup invariant).
 * Strictly follows Antigravity protojson SessionStart stdout contract.
 */
import fs from "node:fs";
import path from "node:path";

function readStdin() {
  try {
    return fs.readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function findRepoRoot(startDir) {
  let dir = startDir;
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(dir, "wrangler.jsonc"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return startDir;
}

function main() {
  const raw = readStdin();
  let input = {};
  try {
    input = raw ? JSON.parse(raw) : {};
  } catch {
    input = {};
  }

  const candidateCwd =
    input.cwd ||
    (Array.isArray(input.workspacePaths) && input.workspacePaths[0]) ||
    process.cwd();
  const repoRoot = findRepoRoot(candidateCwd);

  let catalogCount = "unknown";
  const extraPath = path.join(repoRoot, "public", "pimg", "extra-products.json");
  if (fs.existsSync(extraPath)) {
    try {
      const items = JSON.parse(fs.readFileSync(extraPath, "utf8"));
      if (Array.isArray(items)) catalogCount = String(items.length);
    } catch {
      catalogCount = "parse-error";
    }
  }

  let migrationsCount = 0;
  const migDir = path.join(repoRoot, "migrations");
  if (fs.existsSync(migDir)) {
    migrationsCount = fs.readdirSync(migDir).filter((f) => f.endsWith(".sql")).length;
  }

  const msg = [
    "[MixHurt AI Ops Plugin Active]",
    `Store: mixhurtwolka.shop | Pinned CF Account: a291a711...6f8 | D1: mixhurtwolka-db (1d64b532...)`,
    `Local Catalog Snapshot: ${catalogCount} products | D1 Migrations: ${migrationsCount} files`,
    `Guardrails: markup_percent=0 (giữ nguyên giá), no 0-price publish, no FB caption links/prices, backup before remote D1 writes.`,
    `Skills: mixhurt-ai-ops | mixhurt-auto-scrape-publish | mixhurt-seo-lead-marketing | mixhurt-expert-upgrade`,
  ].join("\n");

  const output = {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: msg,
        },
      },
    ],
  };

  process.stdout.write(JSON.stringify(output) + "\n");
}

main();
