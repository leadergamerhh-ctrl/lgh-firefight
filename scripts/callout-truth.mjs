// Callout pipeline test: runs the real transcription (bundled whisper.cpp engine + small.en model, via firefight-cli)
// on the speech fixtures and checks it against their exact ground truth. Fails when:
//   word error rate > 15 % on a voice track, fewer than 90 % of word starts and ends within ±150 ms on the separate
//   voice tracks, or any word is written inside the 40 s fight (where nobody talks).
// Reports (does not gate) filler recall and the speed. Writes test-results/callout.json and copies the transcripts to
// fixtures/out/ for the UI tests (--fast writes *.fast.transcript.json instead). Usage: node scripts/callout-truth.mjs [--fast]
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { score } from "./score-transcript.mjs";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
process.chdir(root);
const exe = join("src-tauri", "target", "bench-cli", "firefight-cli" + (process.platform === "win32" ? ".exe" : ""));
if (!existsSync(exe)) execFileSync("cargo", ["build", "--manifest-path", "src-tauri/Cargo.toml", "--profile", "bench-cli", "--bin", "firefight-cli"], { stdio: "inherit" });
const home = join(root, "fixtures", "out", "callout-home");
mkdirSync("fixtures/out", { recursive: true });
mkdirSync("test-results", { recursive: true });
const fast = process.argv.includes("--fast");
const report = { model: fast ? "fast" : "accurate", runs: [] };
let ok = true;
for (const name of ["ff-callout", "ff-callout-mix"]) {
  const file = `fixtures/media/${name}.mp4`;
  const t0 = Date.now();
  const out = execFileSync(exe, ["transcribe", file, ...(fast ? ["--fast"] : [])], { env: { ...process.env, FIREFIGHT_HOME: home }, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "inherit"] }).toString();
  const wall = (Date.now() - t0) / 1000;
  const t = JSON.parse(out);
  // The UI tests use the Accurate words; a --fast run keeps its own copy beside them.
  writeFileSync(`fixtures/out/${name}${fast ? ".fast" : ""}.transcript.json`, out);
  const truth = JSON.parse(readFileSync(`fixtures/media/${name}.truth.json`, "utf8"));
  const s = score(t, truth);
  const speed = t.mediaMs / 1000 / Math.max(0.001, t.seconds);
  report.runs.push({ name, engine: truth.engine, device: t.device, speedX: +speed.toFixed(1), modelSeconds: +t.seconds.toFixed(1), wallSeconds: wall, ...s });
  console.log(`\n${name} (${t.device}, ×${speed.toFixed(1)} real time on this machine)`);
  for (const [role, r] of Object.entries(s.tracks)) {
    const sep = role !== "mix";
    const bad = [];
    if (r.wer > 0.15) bad.push(`word error rate ${(r.wer * 100).toFixed(1)} % > 15 %`);
    if (sep && (r.startWithin150 < 0.9 || r.endWithin150 < 0.9)) bad.push("word times outside ±150 ms");
    console.log(`  ${bad.length ? "✘" : "✔"} ${role}: ${r.hyp}/${r.ref} words, WER ${(r.wer * 100).toFixed(1)} %, starts ±150 ms ${(r.startWithin150 * 100).toFixed(0)} %, ends ±150 ms ${(r.endWithin150 * 100).toFixed(0)} %${bad.length ? " — " + bad.join(", ") : ""}`);
    if (bad.length) ok = false;
  }
  console.log(`  ${s.fightWords ? "✘" : "✔"} words invented inside the fight: ${s.fightWords}`);
  if (s.fightWords) ok = false;
  console.log(`  · filler recall ${(s.fillers.recall * 100).toFixed(0)} % (${s.fillers.found}/${s.fillers.truth}; um/uh/er/ah/hmm ${s.fillers.hardFound}/${s.fillers.hardTruth})`);
}
// Cinematic Open (§B5): the mic track as a voiceover file Hayden recorded (WAV), through the app's voiceover path.
if (!fast) {
  const ff = join("src-tauri", "binaries", `ffmpeg-${process.arch === "x64" ? "x86_64" : process.arch}-${process.platform === "win32" ? "pc-windows-msvc.exe" : "unknown-linux-gnu"}`);
  const wav = "fixtures/out/voiceover-mic.wav";
  execFileSync(existsSync(ff) ? ff : "ffmpeg", ["-y", "-v", "error", "-i", "fixtures/media/ff-callout.mp4", "-map", "0:a:1", "-ac", "1", "-ar", "48000", wav]);
  const out = execFileSync(exe, ["voiceover", wav], { env: { ...process.env, FIREFIGHT_HOME: home }, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "inherit"] }).toString();
  const t = JSON.parse(out);
  const truth = JSON.parse(readFileSync("fixtures/media/ff-callout.truth.json", "utf8"));
  const r = score(t, truth).tracks.mic;
  const bad = [];
  if (!r || r.wer > 0.15) bad.push(`word error rate ${r ? (r.wer * 100).toFixed(1) : "?"} % > 15 %`);
  if (r && (r.startWithin150 < 0.9 || r.endWithin150 < 0.9)) bad.push("word times outside ±150 ms");
  console.log(`\nvoiceover file (WAV of the mic track)\n  ${bad.length ? "✘" : "✔"} ${r?.hyp}/${r?.ref} words, WER ${r ? (r.wer * 100).toFixed(1) : "?"} %, starts ±150 ms ${r ? (r.startWithin150 * 100).toFixed(0) : "?"} %${bad.length ? " — " + bad.join(", ") : ""}`);
  report.voiceover = r;
  if (bad.length) ok = false;
}
writeFileSync("test-results/callout.json", JSON.stringify(report, null, 2));
process.exit(ok ? 0 : 1);
