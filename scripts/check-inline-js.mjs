// Fails the build if an inline <script> in a public HTML page has a syntax error.
import { readdirSync, readFileSync } from "node:fs";
import { Script } from "node:vm";

let failed = false;
for (const file of readdirSync("public").filter((f) => f.endsWith(".html"))) {
  const html = readFileSync(`public/${file}`, "utf8");
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) {
    const line = html.slice(0, m.index).split("\n").length;
    try {
      new Script(m[1], { filename: `public/${file}`, lineOffset: line - 1 });
    } catch (err) {
      console.error(err.stack.split("\n").slice(0, 4).join("\n"));
      failed = true;
    }
  }
}
if (failed) process.exit(1);
