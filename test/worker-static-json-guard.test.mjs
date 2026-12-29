import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("Worker runtime Free Tier static JSON guard", () => {
  it("never fetches or parses extra-products.json or manifest.json inside worker/", () => {
    const workerDir = join(process.cwd(), "worker");
    const files = readdirSync(workerDir).filter((f) => f.endsWith(".ts") || f.endsWith(".js"));
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const src = readFileSync(join(workerDir, file), "utf8");
      const codeOnly = src
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/[^\n]*/g, "");
      expect(codeOnly, `${file} must not reference extra-products.json`).not.toContain(
        "extra-products.json",
      );
      expect(codeOnly, `${file} must not reference manifest.json`).not.toContain("manifest.json");
    }
  });
});
