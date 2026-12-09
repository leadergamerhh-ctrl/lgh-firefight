// @vitest-environment node
/**
 * The browser's MP4 / MKV readers and per-track audio files against FFprobe / FFmpeg on the fixture recordings,
 * plus fragmented-MP4 and streamed-MKV copies of them (made in a temp folder; the fixtures are only read).
 * Run with `npm run test:truth`.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, openAsBlob, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { demuxMp4 } from "./mp4";
import { demuxMkv } from "./mkv";
import { audioMp4 } from "./mux";
import { blobSource, type Demuxed } from "./types";
import { fingerprint, fpsOf } from "../backend/browser";
import { existsSync, readFileSync, statSync } from "node:fs";
// The pinned sidecars when the test runner names them (scripts/test-all.ps1 on Windows), else FFmpeg on PATH.
const FFMPEG = process.env.FFMPEG || "ffmpeg";
const FFPROBE = process.env.FFPROBE || "ffprobe";

const MEDIA = "fixtures/media";
let tmp = "";
beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "ff-webmedia-"));
  const ff = (...a: string[]) => execFileSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", ...a]);
  ff("-i", join(MEDIA, "ff-h264-4trk.mp4"), "-map", "0", "-c", "copy", "-t", "40", "-movflags", "frag_keyframe+empty_moov+default_base_moof", join(tmp, "frag.mp4"));
  // Streamed Matroska (as if written to a pipe): segment of unknown size.
  const live = execFileSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-i", join(MEDIA, "ff-h264-4trk.mkv"), "-map", "0", "-c", "copy", "-t", "40", "-f", "matroska", "pipe:1"], { maxBuffer: 1 << 30 });
  writeFileSync(join(tmp, "live.mkv"), live);
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

interface Pkt {
  pts: number;
  size: number;
  pos: number;
  key: boolean;
}
function packets(file: string, sel: string): Pkt[] {
  const out = execFileSync(FFPROBE, ["-v", "error", "-select_streams", sel, "-show_entries", "packet=pts_time,size,pos,flags", "-of", "csv=p=0", file], { maxBuffer: 1 << 28 }).toString();
  return out.trim().split("\n").map((l) => {
    const [pts, size, pos, flags] = l.split(",");
    return { pts: Number(pts) * 1000, size: Number(size), pos: Number(pos), key: (flags ?? "").startsWith("K") };
  });
}

async function open(file: string): Promise<Demuxed> {
  const src = blobSource(await openAsBlob(file));
  return file.endsWith(".mkv") ? demuxMkv(src) : demuxMp4(src);
}

function pcm(file: string, map: string): Int16Array {
  const b = execFileSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-i", file, "-map", map, "-ac", "1", "-f", "s16le", "pipe:1"], { maxBuffer: 1 << 30 });
  return new Int16Array(b.buffer, b.byteOffset, b.byteLength / 2);
}

const CASES: [string, () => string, number, string | null][] = [
  ["ff-h264-4trk.mp4", () => join(MEDIA, "ff-h264-4trk.mp4"), 4, "avc1.64"],
  ["ff-h264-4trk.mkv", () => join(MEDIA, "ff-h264-4trk.mkv"), 4, "avc1.64"],
  ["ff-hevc-3trk.mp4", () => join(MEDIA, "ff-hevc-3trk.mp4"), 3, "hvc1.1.6.L"],
  ["ff-mixonly.mp4", () => join(MEDIA, "ff-mixonly.mp4"), 1, "avc1.64"],
  ["fragmented MP4", () => join(tmp, "frag.mp4"), 4, "avc1.64"],
  ["streamed MKV", () => join(tmp, "live.mkv"), 4, "avc1.64"],
];

describe.each(CASES)("reads %s like FFprobe", (_name, file, tracks, codec) => {
  it("tracks, codecs, every frame's place and time", async () => {
    const f = file();
    const d = await open(f);
    expect(d.audio.length).toBe(tracks);
    expect(d.video?.codec.startsWith(codec!)).toBe(true);
    const probeDur = Number(execFileSync(FFPROBE, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString()) * 1000;
    expect(Math.abs(d.durationMs - probeDur)).toBeLessThan(100);
    // FFprobe gives a Matroska frame's position at its block header (track number, time, flags: 4 bytes here).
    const hdr = f.endsWith(".mkv") ? 4 : 0;
    const check = (got: Demuxed["audio"][number]["samples"], want: Pkt[], video: boolean) => {
      expect(got.n).toBe(want.length);
      // FFprobe lists packets in file order, as the readers do.
      for (let i = 0; i < want.length; i += 1 + Math.floor(want.length / 400)) {
        expect(got.off[i]).toBe(want[i]!.pos + hdr);
        expect(got.size[i]).toBe(want[i]!.size);
        expect(Math.abs(got.ptsMs[i]! - want[i]!.pts)).toBeLessThan(1.01);
        if (video) expect(got.key[i] === 1).toBe(want[i]!.key);
      }
      if (video) expect(got.key.reduce((s, k) => s + k, 0)).toBe(want.filter((p) => p.key).length);
    };
    check(d.video!.samples, packets(f, "v:0"), true);
    for (let a = 0; a < tracks; a++) {
      check(d.audio[a]!.samples, packets(f, `a:${a}`), false);
      expect(d.audio[a]!.codec).toBe("mp4a.40.2");
      expect(d.audio[a]!.sampleRate).toBe(48000);
      expect(d.audio[a]!.channels).toBe(1);
    }
    if (_name === "ff-h264-4trk.mp4") expect(d.audio.map((a) => a.title)).toEqual(["Mix", "Mic", "Game", "Party"]);
    if (_name === "ff-mixonly.mp4") expect(d.audio[0]!.title).toBeNull();
  });

  it("each track's audio file plays the same sound as the original track", async () => {
    const f = file();
    const d = await open(f);
    const blob = await openAsBlob(f);
    for (let a = 0; a < Math.min(tracks, 2); a++) {
      const out = join(tmp, `t${a}.m4a`);
      writeFileSync(out, new Uint8Array(await audioMp4(blob, d.audio[a]!, "Track").arrayBuffer()));
      const want = pcm(f, `0:a:${a}`);
      const got = pcm(out, "0:a:0");
      expect(Math.abs(got.length - want.length)).toBeLessThanOrEqual(2048);
      // Same samples once lined up (priming handling may differ by a frame between containers).
      let best = 0;
      for (const lag of [0, -1024, 1024, -2048, 2048]) {
        let same = 0;
        const n = Math.min(want.length, got.length) - 4096;
        for (let i = 4096; i < n; i += 97) if (Math.abs(want[i]! - got[i + lag]!) <= 1) same++;
        best = Math.max(best, same / Math.floor((n - 4096) / 97));
      }
      expect(best).toBeGreaterThan(0.999);
    }
  }, 60000);
});

/** The browser edition probes and fingerprints a recording exactly as the desktop app does (same keys, same tracks). */
describe.each([
  ["ff-h264-4trk.mp4", "ff-h264-4trk"],
  ["ff-h264-4trk.mkv", "ff-h264-4trk.mkv"],
  ["ff-hevc-3trk.mp4", "ff-hevc-3trk"],
  ["ff-mixonly.mp4", "ff-mixonly"],
])("matches the desktop's import of %s", (file, name) => {
  it("content id, key, duration, frame rate and tracks", async () => {
    const j = join("fixtures/out", `${name}.import.json`);
    if (!existsSync(j)) throw new Error(`${j} is missing: run scripts/pipeline-truth.sh first`);
    const want = (JSON.parse(readFileSync(j, "utf8")) as { media: { key: string; contentId: string; probe: { durationMs: number; video: { fpsNum: number; fpsDen: number; width: number; height: number; codec: string }; audio: { title: string | null; codec: string; channels: number; sampleRate: number }[] } }[] }).media[0]!;
    const path = join(MEDIA, file);
    const blob = Object.assign(await openAsBlob(path), { lastModified: Math.floor(statSync(path).mtimeMs) });
    const fp = await fingerprint(blob);
    expect(fp.contentId).toBe(want.contentId);
    expect(fp.key).toBe(want.key);
    const d = await open(path);
    expect(Math.abs(d.durationMs - want.probe.durationMs)).toBeLessThan(50);
    expect(fpsOf(d)).toEqual([want.probe.video.fpsNum, want.probe.video.fpsDen]);
    expect([d.video!.width, d.video!.height]).toEqual([want.probe.video.width, want.probe.video.height]);
    expect(d.audio.map((a) => [a.title, a.channels, a.sampleRate])).toEqual(want.probe.audio.map((a) => [a.title, a.channels, a.sampleRate]));
  });
});
