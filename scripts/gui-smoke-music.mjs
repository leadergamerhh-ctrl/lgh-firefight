// Real-app check of Music Board: launches the BUILT app through tauri-driver/WebDriver with a folder of generated
// songs and does add folder → songs measured → first fight → mark elims (E) → three cards → hear one in the clip →
// keep → save → Premiere XML with song clips, then with one rendered WAV, then the cue sheet and credits. Checks the
// files it wrote and that the recording and every song are byte-identical.
//   Linux:   xvfb-run -a node scripts/gui-smoke-music.mjs   (needs tauri-driver and WebKitWebDriver)
// The native pickers are replaced by FIREFIGHT_TEST_PICK / _SAVE_DIR / _FOLDER, as in gui-smoke.mjs.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const exe = resolve(process.argv[2] ?? `src-tauri/target/release/lgh-firefight${process.platform === "win32" ? ".exe" : ""}`);
const rec = resolve("fixtures/media/ff-h264-4trk.mp4");
for (const f of [exe, rec]) if (!existsSync(f)) throw new Error(`${f} is missing`);
const work = mkdtempSync(join(tmpdir(), "ff-gui-music-"));
const out = join(work, "exports");
mkdirSync(out);
const made = join(work, "music");
execFileSync(process.execPath, ["scripts/make-musicboard-fixtures.mjs", "--out", made, "--only", "hype_trap,epic_build,phonk,chill_lofi,sad_piano"], { stdio: "ignore" });
const songs = join(made, "songs");
const sha = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");
const stamp = () => readdirSync(songs, { recursive: true }).map(String).sort().map((f) => { const st = statSync(join(songs, f)); return st.isFile() ? `${f} ${sha(join(songs, f))} ${st.mtimeMs}` : f; }).join("\n");
const recBefore = sha(rec);
const songsBefore = stamp();

const W = "http://127.0.0.1:4454";
const env = { ...process.env, FIREFIGHT_HOME: join(work, "home"), FIREFIGHT_TEST_PICK: rec, FIREFIGHT_TEST_SAVE_DIR: out, FIREFIGHT_TEST_FOLDER: songs };
const drv = spawn("tauri-driver", ["--port", "4454", "--native-port", "4455"], { env, stdio: ["ignore", "inherit", "inherit"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function wd(method, path, body) {
  const r = await fetch(W + path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  if (j.value?.error) throw new Error(`${method} ${path}: ${j.value.error}: ${j.value.message}`);
  return j.value;
}
let n = 0;
const step = (s) => (n++, console.log(`✔ ${s}`));
let S = null;
try {
  for (let i = 0; i < 50; i++) { try { await fetch(W + "/status"); break; } catch { await sleep(200); } }
  S = `/session/${(await wd("POST", "/session", { capabilities: { alwaysMatch: { "tauri:options": { application: exe } } } })).sessionId}`;
  const js = (script, args = []) => wd("POST", `${S}/execute/sync`, { script, args });
  const waitFor = async (what, fn, ms = 15000) => {
    const t0 = Date.now();
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
      await sleep(300);
    }
  };
  const q = (t) => (t.startsWith("[") ? t : `[data-testid="${t}"]`);
  const count = (t) => js("return document.querySelectorAll(arguments[0]).length", [q(t)]);
  const text = (t) => js("return [...document.querySelectorAll(arguments[0])].map(e => e.textContent).join(' | ')", [q(t)]);
  const find = (t, ms) => waitFor(t, () => count(t), ms);
  const click = async (t, ms) => {
    await find(t, ms);
    const el = Object.values((await wd("POST", `${S}/elements`, { using: "css selector", value: q(t) }))[0])[0];
    try {
      await wd("POST", `${S}/element/${el}/click`, {});
    } catch (e) {
      // A toast can sit over a button for a moment.
      if (!/intercepted/.test(String(e))) throw e;
      await js("document.querySelector(arguments[0]).click()", [q(t)]);
    }
  };
  const KEY = { Control: "\uE009", Shift: "\uE008", Escape: "\uE00C", ArrowRight: "\uE014" };
  const keys = async (...ks) => {
    const k = ks.map((x) => KEY[x] ?? x);
    await wd("POST", `${S}/actions`, { actions: [{ type: "key", id: "kb", actions: [...k.map((value) => ({ type: "keyDown", value })), ...k.reverse().map((value) => ({ type: "keyUp", value }))] }] });
    await wd("DELETE", `${S}/actions`);
  };
  const files = (re) => readdirSync(out).filter((f) => re.test(f)).sort();
  const newFile = (re, had, ms) => waitFor(`a new file matching ${re}`, () => files(re).find((f) => !had.includes(f)), ms);
  const blur = () => js("document.activeElement && document.activeElement.blur()");

  await sleep(1500);
  await keys("Escape");
  await click("new-project", 20000);
  await click("add-recordings");
  await click("tracks-ok", 30000);
  await waitFor("READY", async () => /READY/.test(await text("chips")), 600000);
  await click("tab-music");
  await click("mb-choose");
  await waitFor("the first fight", () => count("mb-first"), 60000);
  await click("mb-first");
  await find("mb-range");
  // Two elims inside the fight, by key.
  await blur();
  for (let k = 0; k < 2; k++) {
    for (let i = 0; i < 40; i++) await keys("Shift", "ArrowRight");
    await keys("e");
  }
  const elims = await waitFor("2 elims", async () => { const t = await text("mb-elims"); return /2 elims/.test(t) && t; });
  step(`Marked two elims with E: "${elims.replace(/\s+/g, " ").trim().slice(0, 80)}"`);
  await waitFor("a card lined up", async () => /elim/.test(await text("mb-sync")), 120000);
  if (await count("mb-unkeep")) throw new Error("a song was kept before anyone chose one");
  const cards = await count("mb-keep");
  const sync = (await text("mb-sync")).split(" | ")[0].trim();
  step(`Dealt ${cards} card(s) from the folder: "${(await text("mb-why")).split(" | ")[0].trim()}" · "${sync}"`);
  // Heard in the clip: the real decoder feeds the player and the picture runs.
  const f0 = await js("return document.querySelector('[data-testid=\"timecode\"]')?.textContent ?? ''");
  await click("mb-hear");
  await sleep(2500);
  const f1 = await js("return document.querySelector('[data-testid=\"timecode\"]')?.textContent ?? ''");
  const bad = (await text("toast")).match(/Can't play[^|]*/);
  if (bad) throw new Error(bad[0]);
  await click("mb-hear");
  step(`Heard the song in the clip (${f0 || "?"} → ${f1 || "?"}), no playback error`);
  await click("mb-keep");
  await find("mb-unkeep");
  await blur();
  await keys("Control", "s");
  const proj = await newFile(/\.eclipse$/, [], 15000);
  const p = JSON.parse(readFileSync(join(out, proj), "utf8"));
  const cue = p.music?.cues?.[0];
  if (p.music?.cues?.length !== 1 || !cue) throw new Error("the kept song isn't in the saved project");
  const track = p.tracks.find((t) => t.id === p.music.trackId);
  step(`Kept "${cue.songName}" → track "${track?.name}", ${p.audioClips.filter((c) => c.musicCueId === cue.id).length} clip(s), saved in ${proj}`);

  const exportXml = async (mode) => {
    const had = files(/\.xml$/);
    await blur();
    await keys("Control", "e");
    await find("export-music-row");
    await click(mode);
    await click("export-go");
    const f = await newFile(/\.xml$/, had, 300000);
    await sleep(500);
    await keys("Escape");
    return [f, readFileSync(join(out, f), "utf8")];
  };
  const [x1, a] = await exportXml("export-music-clips");
  if (!a.includes(`<name>♪ ${cue.songName}</name>`) || !a.includes(encodeURIComponent(`${cue.songName}.wav`))) throw new Error("the XML has no song clip or marker");
  step(`Exported ${x1}: ${a.match(/<name>♪ [^<]*<\/name>\s*<comment>([^<]*)/)?.[1]?.slice(0, 110) ?? "song clip and marker"}`);
  // Out of the way, so the second export has a free name.
  rmSync(join(out, x1));
  const [x2, b] = await exportXml("export-music-wav");
  const dir = readdirSync(out).find((f) => /_audio$/.test(f));
  const wav = readdirSync(join(out, dir)).find((f) => /_Music\.wav$/.test(f));
  if (!wav || !b.includes(encodeURIComponent(wav)) || b.includes(encodeURIComponent(`${cue.songName}.wav`))) throw new Error("the XML doesn't use the rendered music WAV");
  const probe = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,sample_rate,channels,duration", "-of", "csv=p=0", join(out, dir, wav)]).toString().trim();
  step(`Exported ${x2} with one rendered WAV: ${wav} (${probe})`);
  await blur();
  await keys("Control", "e");
  await click("export-music");
  await click("export-go");
  const sheet = await newFile(/_music_cues\.csv$/, [], 20000);
  const credits = await newFile(/_music_credits\.txt$/, [], 20000);
  if (!/Check before upload/.test(readFileSync(join(out, credits), "utf8"))) throw new Error("the credits don't list the song without a licence");
  step(`Wrote ${sheet} and ${credits}`);
  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/gui-smoke-music.png", Buffer.from(await wd("GET", `${S}/screenshot`), "base64"));
  if (sha(rec) !== recBefore) throw new Error("THE RECORDING CHANGED");
  if (stamp() !== songsBefore) throw new Error("THE MUSIC FOLDER CHANGED");
  step("Recording and every song byte-identical (SHA-256, times unchanged); nothing written next to them");
  console.log(`\nMusic Board phase passed: ${n} steps.`);
} catch (e) {
  console.error(`\n✘ Music Board phase FAILED after ${n} steps: ${e.message}`);
  try {
    mkdirSync("test-results", { recursive: true });
    writeFileSync("test-results/gui-smoke-music-fail.png", Buffer.from(await wd("GET", `${S}/screenshot`), "base64"));
  } catch {}
  process.exitCode = 1;
} finally {
  if (S) await wd("DELETE", S).catch(() => {});
  drv.kill();
  await new Promise((r) => (drv.exitCode !== null ? r() : drv.once("exit", r)));
  rmSync(work, { recursive: true, force: true });
}
