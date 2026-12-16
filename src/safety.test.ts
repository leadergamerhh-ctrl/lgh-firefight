/**
 * §1.2 / §11.5: the front end makes no network requests of its own. Every fetch in app code is reviewed here (all go
 * to the loopback media server in the real app, or to the mock's own files in the test build); no remote URL appears
 * anywhere in the source, the page or the styles; fonts are bundled. The Playwright suite also watches the network
 * log of every UI test, and tests/safety.rs checks the CSP that blocks everything else at runtime.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function files(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.(ts|tsx|css)$/.test(n) && !/\.test\.tsx?$/.test(n)) out.push(p);
  }
  return out;
}
const SRC = files("src").map((p) => ({ p: p.replace(/\\/g, "/"), text: readFileSync(p, "utf8") }));

describe("no network at runtime", () => {
  it("every fetch in app code is a reviewed local one", () => {
    const calls = SRC.flatMap(({ p, text }) => [...text.matchAll(/\bfetch\(([^;\n]*?)\)(?=[;\n.\s])/g)].map((m) => `${p}: fetch(${m[1]})`));
    expect(calls.sort()).toEqual([
      'src/backend/mock.ts: fetch("mock-media/callout-index.json")',
      'src/backend/mock.ts: fetch("mock-media/index.json")',
      "src/backend/mock.ts: fetch(`mock-media/${key}/transcript.json`)",
      // 2.1 Cinematic Open, mock edition only: the test music folder's index (made by the real Rust analysis).
      // 2.2 CI fix, mock edition only: the test voiceover's key, read from the speech fixture's index.
      'src/cinematic/backend.ts: fetch("mock-media/callout-index.json")',
      'src/cinematic/backend.ts: fetch("mock-media/music/index.json")',
      // 2.1 Narration (§B5), mock edition only: the test voiceover's words, from the bundled speech fixture.
      "src/cinematic/backend.ts: fetch(`mock-media/${vo}/transcript.json`)",
      // 2.1 Cinematic Open: the shot finder's results, from the same local cache.
      'src/cinematic/store.ts: fetch(backend.cacheUrl(key, "shots.json"))',
      'src/state/store.ts: fetch(backend.cacheUrl(key, "lanes.bin"))',
      'src/state/store.ts: fetch(backend.cacheUrl(key, "thumbs.json"))',
      "src/ui/dialogs/Tracks.tsx: fetch(backend.cacheUrl(mediaKey, `wave_${index}.bin`))",
      // 1.2: waveforms on every timeline track, from the same local cache.
      "src/ui/timeline/waves.ts: fetch(backend.cacheUrl(key, `wave_${stream}.bin`))",
    ]);
  });
  it("no other way to reach the network is used", () => {
    for (const { p, text } of SRC) expect(text, p).not.toMatch(/XMLHttpRequest|new WebSocket|EventSource|sendBeacon|importScripts|navigator\.connection/);
  });
  it("no remote address appears in the source, page or styles", () => {
    for (const { p, text } of SRC) expect(text.match(/\b(https?|wss?):\/\/[^\s"'`]+/g) ?? [], p).toEqual([]);
    const html = readFileSync("index.html", "utf8");
    expect(html).not.toMatch(/https?:\/\//);
  });
  it("the real app's media server is loopback only", () => {
    const rs = readFileSync("src-tauri/src/media/server.rs", "utf8");
    expect(rs).toMatch(/127\.0\.0\.1/);
    expect(rs).not.toMatch(/0\.0\.0\.0/);
  });
  it("fonts are bundled (no CDN), and the styles load nothing remote", () => {
    const main = readFileSync("src/main.tsx", "utf8");
    for (const f of ["@fontsource/chakra-petch", "@fontsource/inter", "@fontsource/jetbrains-mono"]) expect(main).toContain(f);
    for (const { p, text } of SRC.filter((x) => x.p.endsWith(".css"))) {
      expect(text, p).not.toMatch(/@import\s+url\(\s*["']?https?:/);
      for (const m of text.matchAll(/url\(([^)]*)\)/g)) expect(m[1], p).toMatch(/^["']?(data:|#|\.|\/)/);
    }
  });
  it("no analytics, telemetry or update code (except the one approved Rust updater line)", () => {
    // DEVLOG 36: Hayden approved self-updating. The Rust updater is the only exception: exactly this dependency line,
    // locked down by src-tauri/tests/safety.rs. The page itself still gets no updater or HTTP package.
    const UPDATER = 'tauri-plugin-updater = "2"';
    const cargo = readFileSync("src-tauri/Cargo.toml", "utf8");
    expect(cargo.split("\n").filter((l) => l.trim() === UPDATER)).toHaveLength(1);
    const pkg = readFileSync("package.json", "utf8") + cargo.split("\n").filter((l) => l.trim() !== UPDATER).join("\n");
    expect(pkg).not.toMatch(/sentry|analytics|telemetry|posthog|mixpanel|amplitude|segment|plugin-updater|plugin-http/i);
  });
});
