// Real-app smoke test (§11.7): launches the BUILT Firefight (release binary) through tauri-driver/WebDriver and does
// import → wait for READY → Auto rough cut → save → export Premiere XML, then checks the files it wrote.
//   Linux:   xvfb-run -a node scripts/gui-smoke.mjs   (needs tauri-driver and WebKitWebDriver)
//   Windows: node scripts/gui-smoke.mjs                (needs tauri-driver and msedgedriver on PATH)
// The native file pickers are replaced by FIREFIGHT_TEST_PICK / FIREFIGHT_TEST_SAVE_DIR (see AppInfo).
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const exe = resolve(process.argv[2] ?? `src-tauri/target/release/lgh-firefight${process.platform === "win32" ? ".exe" : ""}`);
const rec = resolve("fixtures/media/ff-h264-4trk.mp4");
if (!existsSync(exe)) throw new Error(`${exe} is missing: npm run tauri build first`);
if (!existsSync(rec)) throw new Error(`${rec} is missing: node scripts/make-fixtures.mjs`);
const work = mkdtempSync(join(tmpdir(), "ff-gui-"));
const outDir = join(work, "exports");
mkdirSync(outDir);
const sha = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");
const before = sha(rec);

const env = { ...process.env, FIREFIGHT_HOME: join(work, "home"), FIREFIGHT_TEST_PICK: rec, FIREFIGHT_TEST_SAVE_DIR: outDir };
const driver = spawn("tauri-driver", ["--port", "4444"], { env, stdio: ["ignore", "inherit", "inherit"] });
const W = "http://127.0.0.1:4444";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function wd(method, path, body) {
  const r = await fetch(W + path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  if (j.value?.error) throw new Error(`${method} ${path}: ${j.value.error}: ${j.value.message}`);
  return j.value;
}
const steps = [];
const step = (s) => { steps.push(s); console.log(`✔ ${s}`); };

let sid = null;
try {
  for (let i = 0; i < 50; i++) { try { await fetch(W + "/status"); break; } catch { await sleep(200); } }
  sid = (await wd("POST", "/session", { capabilities: { alwaysMatch: { "tauri:options": { application: exe } } } })).sessionId;
  const S = `/session/${sid}`;
  const js = (script, args = []) => wd("POST", `${S}/execute/sync`, { script, args });
  const find = async (tid, ms = 15000) => {
    const t0 = Date.now();
    for (;;) {
      const els = await wd("POST", `${S}/elements`, { using: "css selector", value: `[data-testid="${tid}"]` });
      if (els.length) return Object.values(els[0])[0];
      if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${tid}`);
      await sleep(200);
    }
  };
  const click = async (tid) => wd("POST", `${S}/element/${await find(tid)}/click`, {});
  const keys = async (...ks) => {
    const MOD = { Control: "", Shift: "", Escape: "", Alt: "" };
    const k = ks.map((x) => MOD[x] ?? x);
    const actions = [...k.map((v) => ({ type: "keyDown", value: v })), ...k.reverse().map((v) => ({ type: "keyUp", value: v }))];
    await wd("POST", `${S}/actions`, { actions: [{ type: "key", id: "kb", actions }] });
    await wd("DELETE", `${S}/actions`);
  };
  const waitText = async (tid, re, ms) => {
    const t0 = Date.now();
    for (;;) {
      const t = await js(`return [...document.querySelectorAll('[data-testid="${tid}"]')].map(e => e.textContent).join(' | ')`);
      if (re.test(t)) return t;
      if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${tid} to match ${re}: "${t}"`);
      await sleep(500);
    }
  };

  await sleep(1500);
  await keys("Escape"); // skip the intro
  await find("start", 20000);
  step("App launched: start screen");
  const info = await js("return document.title");
  step(`Window title: ${info}`);
  await click("new-project");
  await click("add-recordings");
  await find("tracks-dialog", 30000);
  const guesses = await js(`return [...document.querySelectorAll('[data-testid^="guess-"]')].length`);
  step(`Tracks dialog: ${guesses} tracks guessed`);
  await click("tracks-ok");
  const chips = await waitText("chips", /READY/, 900000);
  step(`Recording analysed through the real pipeline: ${chips.replace(/\s+/g, " ").trim()}`);
  await sleep(1000);
  // Playback in the real webview: Space plays, the program video decodes frames and time moves.
  await js("document.activeElement && document.activeElement.blur()");
  await keys(" ");
  await sleep(2500);
  await keys(" ");
  const v = await js(`const v = [...document.querySelectorAll('video')].find(x => x.videoWidth > 0 && x.currentTime > 0.5); return v ? { w: v.videoWidth, h: v.videoHeight, t: v.currentTime } : null`);
  if (!v) throw new Error("program video didn't play (no decoded frames)");
  step(`Played in the real webview: ${v.w}×${v.h}, reached ${v.t.toFixed(2)} s`);
  if (process.platform === "linux") {
    // Whole app: the Rust core plus the webview's processes (resident memory).
    const rows = execFileSync("ps", ["-eo", "rss=,comm="]).toString().trim().split("\n").map((l) => l.trim().split(/\s+/));
    const mine = rows.filter(([, c]) => /^(lgh-firefight|WebKitWebProces|WebKitNetworkPr|WebKitGPUProces)/.test(c ?? ""));
    const mb = mine.reduce((a, [kb]) => a + Number(kb) / 1024, 0);
    step(`Memory with the project open: ${Math.round(mb)} MB across ${mine.length} processes (budget 1,536 MB)`);
    if (mb > 1536) throw new Error("over the 1.5 GB memory budget");
  }
  await keys("Control", "Shift", "r");
  const autoText = await waitText("auto-text", /Auto rough cut/, 10000);
  await click("auto-go");
  await waitText("toast", /Auto rough cut done/, 10000);
  step(`Auto rough cut: ${autoText.trim()}`);
  await keys("Control", "s");
  await waitText("save-state", /Saved/, 10000);
  const proj = readdirSync(outDir).find((f) => f.endsWith(".firefight"));
  if (!proj) throw new Error("project file not saved");
  const p = JSON.parse(readFileSync(join(outDir, proj), "utf8"));
  const clips = p.seq.items.filter((i) => i.kind === "clip").map((i) => i.clip);
  const cutFights = p.cutPile.filter((c) => (c.clip ?? c).label === "FIGHT").length;
  if (cutFights) throw new Error(`${cutFights} fights in the Cut pile`);
  step(`Saved ${proj}: ${clips.length} clips on the timeline (${clips.filter((c) => c.auto).length} AUTO), ${p.cutPile.length} in the Cut pile, 0 fights cut`);
  await keys("Control", "e");
  await find("export-dialog");
  await click("export-go");
  for (let i = 0; i < 40 && !readdirSync(outDir).some((f) => f.endsWith(".xml")); i++) await sleep(250);
  const xmlName = readdirSync(outDir).find((f) => f.endsWith(".xml"));
  if (!xmlName) throw new Error("no XML exported");
  const xml = readFileSync(join(outDir, xmlName), "utf8");
  const items = (xml.match(/<clipitem /g) ?? []).length;
  if (!xml.includes('<xmeml version="4">') || !xml.includes(encodeURI(rec.split("/").pop()))) throw new Error("XML doesn't reference the original");
  step(`Exported ${xmlName}: ${items} clipitems, points at the original recording`);
  const shot = await wd("GET", `${S}/screenshot`);
  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/gui-smoke.png", Buffer.from(shot, "base64"));
  step("Screenshot: test-results/gui-smoke.png");
  if (sha(rec) !== before) throw new Error("THE RECORDING CHANGED");
  step("Recording byte-identical (SHA-256)");
  console.log(`\nGUI smoke passed: ${steps.length} steps.`);
} catch (e) {
  console.error(`\n✘ GUI smoke FAILED after ${steps.length} steps: ${e.message}`);
  process.exitCode = 1;
} finally {
  if (sid) await wd("DELETE", `/session/${sid}`).catch(() => {});
  driver.kill();
}
