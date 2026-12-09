// Long-recording benchmark (§11.6). Imports the 60-minute fixture through the REAL pipeline (firefight-cli: probe,
// playable, per-track audio, analysis, proxy), then measures seek latency on the proxy in Chromium (the same engine as
// WebView2), served with byte ranges from 127.0.0.1 like the app's media server.
//   node scripts/bench-long.mjs [recording] [--reuse]   → prints JSON and writes test-results/bench-long.json
//   --reuse keeps the cache from the last run (timings then show a cache hit; use it to re-run only the seek test).
// Generate the fixture first: node scripts/make-fixtures.mjs --long --only ff-long-60min
import { execFileSync, spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";

const args = process.argv.slice(2);
const REUSE = args.includes("--reuse");
const src = resolve(args.find((a) => !a.startsWith("--")) ?? "fixtures/media/ff-long-60min.mkv");
if (!existsSync(src)) throw new Error(`${src} is missing: node scripts/make-fixtures.mjs --long --only ff-long-60min`);
const home = resolve("fixtures/out/bench-home");
if (!REUSE) rmSync(home, { recursive: true, force: true });
const exe = process.platform === "win32" ? ".exe" : "";
execFileSync("cargo", ["build", "--manifest-path", "src-tauri/Cargo.toml", "--profile", "bench-cli", "--bin", "firefight-cli"], { stdio: "inherit" });
const cli = resolve(`src-tauri/target/bench-cli/firefight-cli${exe}`);

const sha = () => new Promise((ok) => { const h = createHash("sha256"); createReadStream(src).on("data", (d) => h.update(d)).on("end", () => ok(h.digest("hex"))); });
const before = await sha();

// 1. Import: every pipeline step, with the CLI's own per-phase log.
const t0 = Date.now();
const log = [];
const out = await new Promise((ok, bad) => {
  const p = spawn(cli, ["import", src], { env: { ...process.env, FIREFIGHT_HOME: home } });
  let so = "";
  p.stdout.on("data", (d) => (so += d));
  p.stderr.on("data", (d) => {
    for (const line of String(d).split("\n").filter(Boolean)) {
      log.push(`${((Date.now() - t0) / 1000).toFixed(1)} s  ${line}`);
      process.stderr.write(`${((Date.now() - t0) / 1000).toFixed(1)} s  ${line}\n`);
    }
  });
  p.on("exit", (c) => (c === 0 ? ok(JSON.parse(so)) : bad(new Error(`firefight-cli exited ${c}`))));
});
const durS = out.media[0].probe.durationMs / 1000;
const firstAt = (re) => { const l = log.find((x) => re.test(x)); return l ? parseFloat(l) : null; };
const res = {
  recording: { file: src.split(/[\\/]/).pop(), minutes: +(durS / 60).toFixed(1), gb: +(statSync(src).size / 1e9).toFixed(2), tracks: out.media[0].probe.audio.length },
  machine: { cpus: (await import("node:os")).cpus().length, cpu: (await import("node:os")).cpus()[0].model, platform: process.platform },
  readingDoneS: firstAt(/READING done/),
  totalS: +out.seconds.toFixed(1),
  jobs: out.jobs.map((j) => ({ kind: j.kind, status: j.status, speed: j.speed })),
};

// 2. Seek latency on the proxy.
const key = out.media[0].key;
const proxy = join(home, "cache", key, "proxy.mp4");
if (existsSync(proxy)) {
  const size = statSync(proxy).size;
  res.proxyGb = +(size / 1e9).toFixed(2);
  const server = createServer((req, rsp) => {
    if (req.url === "/") { rsp.writeHead(200, { "Content-Type": "text/html" }); return rsp.end(`<!doctype html><video id=v muted preload=auto src="/p.mp4"></video>`); }
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
    const a = m ? +m[1] : 0;
    const b = m && m[2] ? +m[2] : size - 1;
    rsp.writeHead(m ? 206 : 200, { "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Content-Length": b - a + 1, ...(m ? { "Content-Range": `bytes ${a}-${b}/${size}` } : {}) });
    createReadStream(proxy, { start: a, end: b }).pipe(rsp);
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const port = server.address().port;
  const { chromium } = await import("playwright");
  const br = await chromium.launch();
  const page = await br.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  const seeks = await page.evaluate(async (dur) => {
    const v = document.getElementById("v");
    await new Promise((ok) => (v.readyState >= 1 ? ok() : v.addEventListener("loadedmetadata", ok, { once: true })));
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const far = [];
    const near = [];
    for (let i = 0; i < 40; i++) {
      const t = rnd() * (dur - 5);
      const t1 = performance.now();
      v.currentTime = t;
      await new Promise((ok) => v.addEventListener("seeked", ok, { once: true }));
      far.push(performance.now() - t1);
      // Then a scrub-sized step (a few frames on) from there.
      const t2 = performance.now();
      v.currentTime = t + 0.1;
      await new Promise((ok) => v.addEventListener("seeked", ok, { once: true }));
      near.push(performance.now() - t2);
    }
    return { far, near };
  }, durS);
  await br.close();
  server.close();
  const st = (xs) => { const s = [...xs].sort((a, b) => a - b); return { p50: +s[Math.floor(s.length / 2)].toFixed(1), p95: +s[Math.floor(s.length * 0.95)].toFixed(1), max: +s[s.length - 1].toFixed(1) }; };
  res.seekMs = { randomJump: st(seeks.far), scrubStep: st(seeks.near) };
}
res.originalUnchanged = (await sha()) === before;
mkdirSync("test-results", { recursive: true });
writeFileSync("test-results/bench-long.json", JSON.stringify({ ...res, reusedCache: REUSE }, null, 2));
writeFileSync("test-results/bench-long-import.log", log.join("\n"));
console.log(JSON.stringify(res, null, 2));
if (!res.originalUnchanged) process.exit(1);
