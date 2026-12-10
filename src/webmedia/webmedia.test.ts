// @vitest-environment node
import { describe, expect, it } from "vitest";
import { avcCodec, dopsFromOpusHead, hevcCodec, makeAsc, opusHeadFromDops, readAsc } from "./codecs";
import { demuxMkv } from "./mkv";
import { demuxMp4 } from "./mp4";
import { audioMp4 } from "./mux";
import { blobSource, SampleList } from "./types";
import { Resampler } from "./resample";

/** EBML element with a known size (8-byte size field). */
function el(id: number[], ...body: Uint8Array[]): Uint8Array {
  const n = body.reduce((s, b) => s + b.length, 0);
  const size = [0x01, 0, 0, 0, (n / 2 ** 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
  return cat(Uint8Array.from(id), Uint8Array.from(size), ...body);
}
const UNKNOWN_SIZE = Uint8Array.of(0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff);
const cat = (...a: Uint8Array[]) => {
  const out = new Uint8Array(a.reduce((s, b) => s + b.length, 0));
  let p = 0;
  for (const b of a) {
    out.set(b, p);
    p += b.length;
  }
  return out;
};
const u = (...v: number[]) => Uint8Array.from(v);
const str = (s: string) => new TextEncoder().encode(s);

describe("Matroska lacing and unknown sizes", () => {
  it("indexes Xiph-, EBML- and fixed-laced audio frames", async () => {
    const asc = makeAsc(2, 48000, 2);
    const tracks = el([0x16, 0x54, 0xae, 0x6b], el([0xae], el([0xd7], u(1)), el([0x83], u(2)), el([0x86], str("A_AAC")), el([0x63, 0xa2], asc), el([0x53, 0x6e], str("Game")), el([0xe1], el([0xb5], u(0x40, 0xe7, 0x70, 0, 0, 0, 0, 0)), el([0x9f], u(2)))));
    // Xiph: 3 frames of 10, 300, and the rest (5).
    const xiph = cat(u(0x81, 0, 0, 0x82, 2, 10, 255, 45), new Uint8Array(10 + 300 + 5));
    // EBML: 3 frames of 20, 23 (+3), rest 7.  First size vint 0x94 = 20; delta +3 as 1-byte signed vint: 3 + 63 = 66 → 0xC2.
    const ebml = cat(u(0x81, 0, 50, 0x86, 2, 0x94, 0xc2), new Uint8Array(20 + 23 + 7));
    // Fixed: 2 frames of 8.
    const fixed = cat(u(0x81, 0, 100, 0x84, 1), new Uint8Array(16));
    const cluster = cat(u(0x1f, 0x43, 0xb6, 0x75), UNKNOWN_SIZE, el([0xe7], u(0)), el([0xa3], xiph), el([0xa3], ebml), el([0xa3], fixed));
    const file = cat(el([0x1a, 0x45, 0xdf, 0xa3], el([0x42, 0x82], str("matroska"))), u(0x18, 0x53, 0x80, 0x67), UNKNOWN_SIZE, tracks, cluster);
    const d = await demuxMkv(blobSource(new Blob([file])));
    const a = d.audio[0]!;
    expect(a.title).toBe("Game");
    expect(a.channels).toBe(2);
    expect(Array.from(a.samples.size)).toEqual([10, 300, 5, 20, 23, 7, 8, 8]);
    // Offsets are back to back inside each block.
    expect(a.samples.off[1]! - a.samples.off[0]!).toBe(10);
    expect(a.samples.off[4]! - a.samples.off[3]!).toBe(20);
    // Laced frames are spaced by one AAC frame (1024 / 48 kHz).
    expect(a.samples.ptsMs[1]).toBeCloseTo(1024 / 48, 3);
    expect(a.samples.ptsMs[3]).toBe(50);
    expect(a.samples.ptsMs[6]).toBe(100);
  });
  it("takes an AAC track's codec delay off its frame times, as FFmpeg does (FFmpeg 9.1 writes one; 6.1 did not)", async () => {
    const asc = makeAsc(2, 48000, 1);
    // CodecDelay 21,333,333 ns = 1024 samples at 48 kHz (the value FFmpeg 9.1 writes for AAC).
    const entry = el([0xae], el([0xd7], u(1)), el([0x83], u(2)), el([0x86], str("A_AAC")), el([0x63, 0xa2], asc), el([0x56, 0xaa], u(0x01, 0x45, 0x85, 0x55)), el([0xe1], el([0xb5], u(0x40, 0xe7, 0x70, 0, 0, 0, 0, 0)), el([0x9f], u(1))));
    const tracks = el([0x16, 0x54, 0xae, 0x6b], entry);
    // Three unlaced frames whose block times (as written) are 0, 21 and 43 ms.
    const frame = (ms: number) => el([0xa3], u(0x81, 0, ms, 0x80), new Uint8Array(6));
    const cluster = cat(u(0x1f, 0x43, 0xb6, 0x75), UNKNOWN_SIZE, el([0xe7], u(0)), frame(0), frame(21), frame(43));
    const file = cat(el([0x1a, 0x45, 0xdf, 0xa3], el([0x42, 0x82], str("matroska"))), u(0x18, 0x53, 0x80, 0x67), UNKNOWN_SIZE, tracks, cluster);
    const a = (await demuxMkv(blobSource(new Blob([file])))).audio[0]!;
    expect(a.primingSamples).toBe(1024);
    // FFprobe shows these frames at -21, 0 and 21 ms (its times are whole milliseconds; ours keep the fraction).
    expect(a.samples.ptsMs[0]).toBeCloseTo(-21.333, 3);
    expect(a.samples.ptsMs[1]).toBeCloseTo(-0.333, 3);
    expect(a.samples.ptsMs[2]).toBeCloseTo(21.667, 3);
  });
  it("refuses a file that isn't Matroska", async () => {
    await expect(demuxMkv(blobSource(new Blob([new Uint8Array(64)])))).rejects.toThrow(/isn't a Matroska/);
  });
});

describe("codec strings", () => {
  it("H.264 and HEVC", () => {
    expect(avcCodec(u(1, 0x64, 0x00, 0x2a))).toBe("avc1.64002a");
    // Main profile, level 4.0, progressive + frame-only constraint flags (as encoders write).
    expect(hevcCodec(u(1, 0x01, 0x60, 0, 0, 0, 0x90, 0, 0, 0, 0, 0, 120))).toBe("hvc1.1.6.L120.90");
  });
  it("AAC configs", () => {
    expect(readAsc(makeAsc(2, 48000, 2))).toEqual({ aot: 2, sampleRate: 48000, channels: 2, frameLength: 1024 });
    expect(readAsc(makeAsc(2, 44100, 1))?.sampleRate).toBe(44100);
  });
  it("Opus header round trip", () => {
    const head = u(0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64, 1, 2, 0x38, 0x01, 0x80, 0xbb, 0, 0, 0, 0, 0);
    expect(Array.from(opusHeadFromDops(dopsFromOpusHead(head)))).toEqual(Array.from(head));
  });
});

describe("audio track files", () => {
  it("round-trips through the MP4 reader with the same frames", async () => {
    const src = new Uint8Array(4000).map((_, i) => i & 255);
    const l = new SampleList();
    // Interleaved: frames at every other 100-byte block.
    for (let i = 0; i < 20; i++) l.push(i * 200, 100, (i * 1024) / 48, true);
    const t = { kind: "audio" as const, id: 2, codec: "mp4a.40.2", format: "AAC", description: makeAsc(2, 48000, 1), sampleRate: 48000, channels: 1, title: "Mic", primingSamples: 1024, samples: l.finish() };
    const blob = audioMp4(new Blob([src]), t, "Mic");
    const back = await demuxMp4(blobSource(blob));
    const a = back.audio[0]!;
    expect(a.title).toBe("Mic");
    expect(a.samples.n).toBe(20);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    for (let i = 0; i < 20; i++) expect(Array.from(bytes.subarray(a.samples.off[i]!, a.samples.off[i]! + 100))).toEqual(Array.from(src.subarray(i * 200, i * 200 + 100)));
    // The priming frame is trimmed by the edit list: frame 1 plays at time 0.
    expect(a.samples.ptsMs[1]).toBeCloseTo(0, 6);
    expect(a.primingSamples).toBe(1024);
  });
  it("keeps every frame in place across big gaps, jumps back and long runs (a few large slices, not one per frame)", async () => {
    const src = new Uint8Array(10 << 20).map((_, i) => (i * 7 + (i >> 9)) & 255);
    const l = new SampleList();
    const at: number[] = [];
    for (let i = 0; i < 150; i++) at.push(1000 + i * 50); // 150 back-to-back frames: chunks of 64, 64, 22
    for (let i = 0; i < 30; i++) at.push(9_000_000 + i * 300); // past a 9 MB gap, interleaved
    for (let i = 0; i < 10; i++) at.push(20_000 + i * 50); // behind the last frame
    at.forEach((o, i) => l.push(o, 50, (i * 1024) / 48, true));
    const t = { kind: "audio" as const, id: 2, codec: "mp4a.40.2", format: "AAC", description: makeAsc(2, 48000, 1), sampleRate: 48000, channels: 1, title: "Game", primingSamples: 0, samples: l.finish() };
    const blob = audioMp4(new Blob([src]), t, "Game");
    // The two far-apart regions are not copied in whole: the file is much smaller than the source.
    expect(blob.size).toBeLessThan(200_000);
    const back = await demuxMp4(blobSource(blob));
    const a = back.audio[0]!;
    expect(a.samples.n).toBe(at.length);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    at.forEach((o, i) => expect(Array.from(bytes.subarray(a.samples.off[i]!, a.samples.off[i]! + 50))).toEqual(Array.from(src.subarray(o, o + 50))));
  });
  it("refuses formats the browser can't play on their own", () => {
    const t = { kind: "audio" as const, id: 1, codec: "", format: "Vorbis", sampleRate: 48000, channels: 2, title: null, primingSamples: 0, samples: new SampleList().finish() };
    expect(() => audioMp4(new Blob([]), t)).toThrow();
  });
});

describe("resampler", () => {
  const rms = (x: Float32Array, from: number, to: number) => Math.sqrt(x.subarray(from, to).reduce((s, v) => s + v * v, 0) / (to - from));
  const run = (rate: number, hz: number, chunk: number) => {
    const r = new Resampler(rate, 8000);
    const x = Float32Array.from({ length: rate * 2 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate));
    const parts: Float32Array[] = [];
    for (let i = 0; i < x.length; i += chunk) parts.push(r.push(x.subarray(i, i + chunk)));
    parts.push(r.finish());
    const out = new Float32Array(parts.reduce((s, p) => s + p.length, 0));
    let p = 0;
    for (const q of parts) {
      out.set(q, p);
      p += q.length;
    }
    return out;
  };
  it.each([48000, 44100, 32000])("keeps a 1 kHz tone and the length from %i Hz", (rate) => {
    const out = run(rate, 1000, 777);
    expect(out.length).toBe(16000);
    expect(rms(out, 2000, 14000)).toBeCloseTo(0.5 / Math.SQRT2, 2);
  });
  it("removes tones above 4 kHz instead of folding them down", () => {
    expect(rms(run(48000, 6000, 4096), 2000, 14000)).toBeLessThan(0.005);
    expect(rms(run(44100, 7000, 1000), 2000, 14000)).toBeLessThan(0.005);
  });
});
