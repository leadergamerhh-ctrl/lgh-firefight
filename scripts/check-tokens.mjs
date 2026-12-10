#!/usr/bin/env node
/**
 * Eclipse Slash token guard: fails if a hex or rgb()/rgba() colour appears in src/ code outside src/theme/.
 * Every colour lives in src/theme/ (tokens for the look, palette for Hayden's tag/track/marker colours), so the theme
 * stays in one place. Not checked: tests and their golden files (test data), and the brand SVG artwork in
 * src/assets/logo/ (the icon generator needs real colours).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const SRC = join(root, "src");
const COLOUR = /#[0-9a-fA-F]{3,8}\b|\brgba?\(/;
const bad = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const rel = relative(SRC, p).split(sep).join("/");
    if (statSync(p).isDirectory()) {
      if (rel === "theme" || name === "golden") continue;
      walk(p);
    } else if (/\.(ts|tsx|css)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      readFileSync(p, "utf8").split("\n").forEach((line, i) => {
        // Character references like &#9654; and `#` inside URLs/ids are not colours.
        const clean = line.replace(/&#x?[0-9a-fA-F]+;/g, "").replace(/url\(#[^)]*\)/g, "");
        if (COLOUR.test(clean)) bad.push(`src/${rel}:${i + 1}: ${line.trim().slice(0, 120)}`);
      });
    }
  }
}
walk(SRC);
if (bad.length) {
  console.error(`Colours outside src/theme/ (use a token from src/theme/tokens.css or tokens.ts):\n${bad.join("\n")}`);
  process.exit(1);
}
console.log("check-tokens: no colours outside src/theme/");
