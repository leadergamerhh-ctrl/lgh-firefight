/**
 * Parity (§11): the browser analysis (measure.ts) against the real Rust pipeline's lanes for each fixture recording
 * (made by scripts/pipeline-truth.sh). Both read the same 8 kHz mono samples (FFmpeg decodes the desktop's own copy of
 * each track here), so any difference is the port's. Run with `npm run test:truth`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseLanes } from "./lanes";
import { TrackAnalyzer, lanesFrom } from "./measure";
import { Resampler } from "../webmedia/resample";
// The pinned sidecars when the test runner names them (scripts/test-all.ps1 on Windows), else FFmpeg on PATH.
const FFMPEG = process.env.FFMPEG || "ffmpeg";

const DIR = process.env.FF_TRUTH_DIR ?? "fixtures/out";
const FIXTURES = [
  ["ff-h264-4trk.mp4", "ff-h264-4trk"],
  ["ff-h264-4trk.mkv", "ff-h264-4trk.mkv"],
  ["ff-hevc-3trk.mp4", "ff-hevc-3trk"],
  ["ff-mixonly.mp4", "ff-mixonly"],
] as const;

function samples(file: string, track: number): Float32Array {
  const out = execFileSync(FFMPEG, ["-hide_banner", "-nostats", "-loglevel", "error", "-i", file, "-map", `0:a:${track}`, "-vn", "-ac", "1", "-ar", "8000", "-f", "f32le", "pipe:1"], { maxBuffer: 1 << 30 });
  return new Float32Array(out.buffer, out.byteOffset, out.byteLength / 4);
}

/**
 * The audio the desktop analysed: its own copy of the track (pipeline-truth keeps the cache under DIR/home), else the
 * recording. They differ for an MKV with a codec start-up delay (FFmpeg 9.1 writes one): FFmpeg's copy to .m4a
 * rounds it to whole milliseconds, 16 samples (0.33 ms) off a direct decode, too little to matter in the app but
 * enough to move levels at a gunshot's edge. Reading the same samples keeps this a test of the port alone.
 */
function analysed(name: string, file: string, track: number): string {
  const imp = join(DIR, `${name}.import.json`);
  if (existsSync(imp)) {
    const m = (JSON.parse(readFileSync(imp, "utf8")) as { media: { key: string; done?: { audio?: string[] } }[] }).media[0]!;
    const own = m.done?.audio?.[track];
    if (own && existsSync(join(DIR, "home", "cache", m.key, own))) return join(DIR, "home", "cache", m.key, own);
  }
  return join("fixtures/media", file);
}

function agree(a: ArrayLike<number>, b: ArrayLike<number>) {
  const n = Math.min(a.length, b.length);
  let same = 0;
  for (let i = 0; i < n; i++) if (a[i] === b[i]) same++;
  return n ? same / n : 1;
}

describe.each(FIXTURES)("browser analysis matches the desktop on %s", (file, name) => {
  const lanesPath = join(DIR, `${name}.lanes.bin`);
  it("same levels, voice, hits and booms", () => {
    if (!existsSync(lanesPath)) throw new Error(`${lanesPath} is missing: run scripts/pipeline-truth.sh first`);
    const want = parseLanes(new Uint8Array(readFileSync(lanesPath)).buffer);
    for (const t of want.tracks) {
      const a = new TrackAnalyzer();
      const src = analysed(name, file, t.index);
      const x = samples(src, src.endsWith(".m4a") ? 0 : t.index);
      for (let i = 0; i < x.length; i += 8192) a.push(x.subarray(i, i + 8192));
      const { lane } = lanesFrom(t.index, a.finish());
      expect(Math.abs(lane.db.length - t.db.length), `track ${t.index} frames`).toBeLessThanOrEqual(1);
      const n = Math.min(lane.db.length, t.db.length);
      let worst = 0;
      for (let i = 0; i < n; i++) if (t.db[i]! > -90) worst = Math.max(worst, Math.abs(lane.db[i]! - t.db[i]!), Math.abs(lane.base[i]! - t.base[i]!));
      expect(worst, `track ${t.index} level`).toBeLessThan(0.05);
      expect(agree(lane.vad, t.vad), `track ${t.index} voice`).toBeGreaterThan(0.995);
      expect(agree(lane.boom, t.boom), `track ${t.index} booms`).toBeGreaterThan(0.995);
      expect(agree(lane.hits, t.hits), `track ${t.index} hits`).toBeGreaterThan(0.995);
      expect(Math.abs(lane.hitTimes.length - t.hitTimes.length), `track ${t.index} hit count`).toBeLessThanOrEqual(Math.max(1, t.hitTimes.length * 0.01));
    }
  });
});

/** The browser's own path: 48 kHz decode (FFmpeg here, WebCodecs there) → Resampler → analysis. */
describe("browser resampling keeps the analysis the same", () => {
  it.each(FIXTURES)("%s", (file, name) => {
    const want = parseLanes(new Uint8Array(readFileSync(join(DIR, `${name}.lanes.bin`))).buffer);
    const t = want.tracks[0]!;
    const out = execFileSync(FFMPEG, ["-hide_banner", "-nostats", "-loglevel", "error", "-i", join("fixtures/media", file), "-map", "0:a:0", "-vn", "-ac", "1", "-f", "f32le", "pipe:1"], { maxBuffer: 1 << 30 });
    const x = new Float32Array(out.buffer, out.byteOffset, out.byteLength / 4);
    const r = new Resampler(48000, 8000);
    const a = new TrackAnalyzer();
    for (let i = 0; i < x.length; i += 4800) a.push(r.push(x.subarray(i, i + 4800)));
    a.push(r.finish());
    const { lane } = lanesFrom(0, a.finish());
    expect(Math.abs(lane.db.length - t.db.length)).toBeLessThanOrEqual(1);
    const n = Math.min(lane.db.length, t.db.length);
    let sum = 0;
    let cnt = 0;
    for (let i = 0; i < n; i++)
      if (t.db[i]! > -60) {
        sum += Math.abs(lane.db[i]! - t.db[i]!);
        cnt++;
      }
    expect(sum / Math.max(1, cnt)).toBeLessThan(0.3);
    expect(agree(lane.vad, t.vad)).toBeGreaterThan(0.98);
    expect(agree(lane.boom, t.boom)).toBeGreaterThan(0.98);
    expect(Math.abs(lane.hitTimes.length - t.hitTimes.length)).toBeLessThanOrEqual(Math.max(2, t.hitTimes.length * 0.05));
  });
});
