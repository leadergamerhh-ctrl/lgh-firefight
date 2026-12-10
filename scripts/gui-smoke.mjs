// Real-app smoke test (§11.7): launches the BUILT Firefight (release binary) through tauri-driver/WebDriver and does
// import → wait for READY → Auto rough cut → save → export Premiere XML, then checks the files it wrote. Phase 2
// relaunches it on the spoken recording for Callout: real transcription, Clean up, format-3 save, SRT export.
//   Linux:   xvfb-run -a node scripts/gui-smoke.mjs   (needs tauri-driver and WebKitWebDriver)
//   Windows: node scripts/gui-smoke.mjs                (needs tauri-driver and msedgedriver on PATH)
// The native file pickers are replaced by FIREFIGHT_TEST_PICK / FIREFIGHT_TEST_SAVE_DIR (see AppInfo).
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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
  // Updates: the real update_check command answers through the interface. Linux builds never go online (updates are
  // for Firefight for Windows), so this checks the wiring without touching the network.
  await click("start-settings");
  await click("settings-tab-updates");
  const version = (await waitText("update-current", /^\d+\.\d+\.\d+$/, 10000)).trim();
  await click("update-check-now");
  const answer = await waitText("update-result", /Updates are for Firefight for Windows/, 10000);
  step(`Settings → Updates: version ${version}; Check now answered "${answer.trim()}"`);
  await keys("Escape");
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
  const proj = readdirSync(outDir).find((f) => /\.(eclipse|firefight)$/.test(f));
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
  await new Promise((r) => (driver.exitCode !== null ? r() : driver.once("exit", r)));
}

// ── Phase 2: Callout in the real app. A fresh launch on the spoken test recording: the bundled speech engine writes
// the words down (memory sampled across the whole app while it does), Clean up cuts pauses and fillers, the project
// saves in format 3, and the SRT export is timed to the edit. The recording must stay byte-identical.
if (!process.exitCode) await calloutPhase();
// Each run's app homes and exports are ~200 MB: removed after a pass, kept after a failure to look at.
if (process.exitCode) console.error(`Kept for a look: ${work}`);
else rmSync(work, { recursive: true, force: true });

async function calloutPhase() {
  const spoken = resolve("fixtures/media/ff-callout.mp4");
  if (!existsSync(spoken)) throw new Error(`${spoken} is missing: node scripts/make-speech-fixture.mjs`);
  const before2 = sha(spoken);
  const out2 = join(work, "exports-callout");
  mkdirSync(out2);
  const env2 = { ...process.env, FIREFIGHT_HOME: join(work, "home-callout"), FIREFIGHT_TEST_PICK: spoken, FIREFIGHT_TEST_SAVE_DIR: out2 };
  const drv = spawn("tauri-driver", ["--port", "4444"], { env: env2, stdio: ["ignore", "inherit", "inherit"] });
  let sid2 = null;
  const n0 = steps.length;
  try {
    // Phase 1's app: give it 15 s to close after its session ended, else end it by force (as Task Manager would).
    // Either way, nothing it started (FFmpeg, the speech engine) may still be running afterwards.
    if (process.platform === "linux") {
      const ps = (re) => execFileSync("ps", ["-eo", "pid=,comm="]).toString().split("\n").map((l) => l.trim().split(/\s+/)).filter(([, c]) => re.test(c ?? ""));
      const waitGone = async (re, ms) => {
        const t0 = Date.now();
        while (ps(re).length && Date.now() - t0 < ms) await sleep(250);
        return ps(re);
      };
      const apps = await waitGone(/^lgh-firefight$/, 15000);
      let how = "closed";
      if (apps.length) {
        for (const [pid] of apps) process.kill(Number(pid), "SIGKILL");
        how = "was ended by force (still open 15 s after its session ended)";
      }
      const left = await waitGone(/^(lgh-firefight|whisper-|ffmpeg|ffprobe)/, 10000);
      if (left.length) throw new Error(`still running after the app ${how}: ${left.map(([p, c]) => `${c} ${p}`).join(", ")}`);
      step(`Phase 1's app ${how}; nothing it started is still running`);
    }
    for (let i = 0; i < 50; i++) { try { await fetch(W + "/status"); break; } catch { await sleep(200); } }
    sid2 = (await wd("POST", "/session", { capabilities: { alwaysMatch: { "tauri:options": { application: exe } } } })).sessionId;
    const S = `/session/${sid2}`;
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
    const text = (tid) => js(`return [...document.querySelectorAll('[data-testid="${tid}"]')].map(e => e.textContent).join(' | ')`);
    const waitText = async (tid, re, ms, each) => {
      const t0 = Date.now();
      for (;;) {
        const t = await text(tid);
        if (re.test(t)) return t;
        if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${tid} to match ${re}: "${t}"`);
        if (each) each();
        await sleep(500);
      }
    };
    // Resident memory, sampled while the app works: the app itself (Rust core + webview processes, the same
    // 1.5 GB budget as phase 1) and the speech engine on its own (Accurate peaks at ~660 MB in callout-truth).
    let peakApp = 0;
    let peakEngine = 0;
    let peakBoth = 0;
    let engines = 0;
    const sample = () => {
      if (process.platform !== "linux") return;
      const rows = execFileSync("ps", ["-eo", "rss=,comm="]).toString().trim().split("\n").map((l) => l.trim().split(/\s+/));
      const sum = (re) => rows.filter(([, c]) => re.test(c ?? "")).reduce((a, [kb]) => a + Number(kb) / 1024, 0);
      const app = sum(/^(lgh-firefight|WebKitWebProces|WebKitNetworkPr|WebKitGPUProces)/);
      const engine = sum(/^whisper-/);
      peakApp = Math.max(peakApp, app);
      peakEngine = Math.max(peakEngine, engine);
      peakBoth = Math.max(peakBoth, app + engine);
      engines = Math.max(engines, rows.filter(([, c]) => /^whisper-/.test(c ?? "")).length);
    };

    await sleep(1500);
    await keys("Escape");
    await find("start", 20000);
    await click("new-project");
    await click("add-recordings");
    await find("tracks-dialog", 30000);
    await click("tracks-ok");
    await waitText("chips", /READY/, 900000, sample);
    step("Callout phase: spoken recording analysed");
    await click("tab-callout");
    const t0 = Date.now();
    const meta = await waitText("callout-meta", /[\d,]+ words? on the timeline/, 1200000, sample);
    const words = Number(meta.match(/([\d,]+) words?/)[1].replace(/,/g, ""));
    if (words < 150) throw new Error(`only ${words} words written down`);
    step(`Callout wrote down ${words} words with the bundled engine (${meta.split("·").slice(1).join("·").trim() || "device not shown"}), ${Math.round((Date.now() - t0) / 1000)} s after READY`);
    if (process.platform === "linux") {
      step(`Peak memory while transcribing: the app ${Math.round(peakApp)} MB (budget 1,536 MB), the speech engine ${Math.round(peakEngine)} MB (budget 800 MB), both together ${Math.round(peakBoth)} MB`);
      if (peakApp > 1536) throw new Error("the app went over its 1.5 GB memory budget while transcribing");
      if (peakEngine > 800) throw new Error("the speech engine went over its 800 MB memory budget");
      if (engines !== 1) throw new Error(`${engines} speech engines ran at once (expected exactly 1)`);
    }
    const shown = await js(`return document.querySelectorAll('.callout .w').length`);
    if (shown < 20) throw new Error(`the panel shows only ${shown} words`);
    await js("document.activeElement && document.activeElement.blur()");
    await keys("Control", "Shift", "c");
    const summary = await waitText("cleanup-summary", /Removes [1-9]\d* pauses? and [1-9]\d* fillers?/, 15000);
    await click("cu-apply");
    await waitText("toast", /Cleaned up: saved \d+:\d\d/, 15000);
    step(`Clean up: ${summary.replace(/\s+/g, " ").trim()}`);
    await keys("Control", "s");
    await waitText("save-state", /Saved/, 15000);
    const proj = readdirSync(out2).find((f) => /\.(eclipse|firefight)$/.test(f));
    if (!proj) throw new Error("project file not saved");
    const p = JSON.parse(readFileSync(join(out2, proj), "utf8"));
    const pile = p.cutPile ?? [];
    const auto = pile.filter((e) => e.auto && (e.why === "pause" || e.why === "filler")).length;
    const fights = pile.filter((e) => (e.clip ?? e).label === "FIGHT").length;
    // The current project format, read from the app's own source so this check follows it.
    const want = Number(readFileSync(resolve("src/edit/projectfile.ts"), "utf8").match(/export const VERSION = (\d+);/)[1]);
    if (p.version !== want) throw new Error(`saved as format ${p.version}, expected ${want}`);
    if (!auto || auto !== pile.length) throw new Error(`Cut pile: ${auto} AUTO pause/filler pieces of ${pile.length}`);
    if (fights) throw new Error(`${fights} fights in the Cut pile`);
    step(`Saved ${proj} (format ${want}): ${auto} AUTO pause/filler pieces in the Cut pile, 0 fights cut`);
    await keys("Control", "e");
    await find("export-dialog");
    await click("export-srt");
    await click("export-go");
    for (let i = 0; i < 40 && !readdirSync(out2).some((f) => f.endsWith(".srt")); i++) await sleep(250);
    const srtName = readdirSync(out2).find((f) => f.endsWith(".srt"));
    if (!srtName) throw new Error("no SRT exported");
    const srt = readFileSync(join(out2, srtName), "utf8");
    const cues = [...srt.matchAll(/(\d\d):(\d\d):(\d\d),(\d{3}) --> (\d\d):(\d\d):(\d\d),(\d{3})/g)].map((m) => [+m[1] * 3600000 + +m[2] * 60000 + +m[3] * 1000 + +m[4], +m[5] * 3600000 + +m[6] * 60000 + +m[7] * 1000 + +m[8]]);
    if (!srt.startsWith("1\r\n") || cues.length < 5) throw new Error(`SRT looks wrong (${cues.length} cues)`);
    for (let i = 1; i < cues.length; i++) if (cues[i][0] < cues[i - 1][1]) throw new Error(`SRT cue ${i + 1} overlaps the one before`);
    step(`Exported ${srtName}: ${cues.length} cues in order, ending at ${(cues[cues.length - 1][1] / 1000).toFixed(1)} s of the edit`);
    const shot = await wd("GET", `${S}/screenshot`);
    writeFileSync("test-results/gui-smoke-callout.png", Buffer.from(shot, "base64"));
    if (sha(spoken) !== before2) throw new Error("THE SPOKEN RECORDING CHANGED");
    step("Spoken recording byte-identical (SHA-256)");
    console.log(`\nCallout phase passed: ${steps.length - n0} steps.`);
  } catch (e) {
    console.error(`\n✘ Callout phase FAILED after ${steps.length - n0} steps: ${e.message}`);
    process.exitCode = 1;
  } finally {
    if (sid2) await wd("DELETE", `/session/${sid2}`).catch(() => {});
    drv.kill();
  }
}
