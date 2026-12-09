/**
 * Audio-only MP4 for one recording track, so the browser can play OBS's Mic / Game / Party tracks separately.
 * The frames are not copied: the Blob is a small header followed by slices of the original file.
 */
import { dopsFromOpusHead, readAsc } from "./codecs";
import { MediaError, type AudioTrack } from "./types";

class W {
  parts: Uint8Array[] = [];
  len = 0;
  bytes(b: ArrayLike<number>) {
    const u = Uint8Array.from(b);
    this.parts.push(u);
    this.len += u.length;
  }
  u8(v: number) {
    this.bytes([v & 255]);
  }
  u16(v: number) {
    this.bytes([(v >> 8) & 255, v & 255]);
  }
  u32(v: number) {
    this.bytes([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);
  }
  i32(v: number) {
    this.u32(v >>> 0);
  }
  str(s: string) {
    this.bytes([...s].map((c) => c.charCodeAt(0)));
  }
  done(): Uint8Array {
    const out = new Uint8Array(this.len);
    let p = 0;
    for (const x of this.parts) {
      out.set(x, p);
      p += x.length;
    }
    return out;
  }
}

function box(type: string, ...body: (Uint8Array | ((w: W) => void))[]): Uint8Array {
  const w = new W();
  for (const b of body) if (typeof b === "function") b(w);
  else w.bytes(b);
  const inner = w.done();
  const out = new W();
  out.u32(inner.length + 8);
  out.str(type);
  out.bytes(inner);
  return out.done();
}
const full = (type: string, version: number, flags: number, ...body: (Uint8Array | ((w: W) => void))[]) =>
  box(type, (w) => (w.u8(version), w.bytes([(flags >> 16) & 255, (flags >> 8) & 255, flags & 255])), ...body);

function descriptor(tag: number, body: Uint8Array): Uint8Array {
  const n = body.length;
  return Uint8Array.from([tag, 0x80 | ((n >> 21) & 127), 0x80 | ((n >> 14) & 127), 0x80 | ((n >> 7) & 127), n & 127, ...body]);
}

function esds(asc: Uint8Array): Uint8Array {
  const dsi = descriptor(5, asc);
  const dcd = descriptor(4, Uint8Array.from([0x40, 0x15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...dsi]));
  const sl = descriptor(6, Uint8Array.of(2));
  return full("esds", 0, 0, descriptor(3, Uint8Array.from([0, 1, 0, ...dcd, ...sl])));
}

const IDENTITY = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];

/** Builds the playable audio file. `name` goes in the handler box (shown as the track title by players). */
export function audioMp4(source: Blob, t: AudioTrack, name = "SoundHandler"): Blob {
  const s = t.samples;
  if (!s.n) throw new MediaError("This track has no audio.");
  const opus = t.format === "Opus";
  if (t.format !== "AAC" && !opus) throw new MediaError(`${t.format} audio can't be played separately in the browser.`);
  const ts = opus ? 48000 : t.sampleRate;
  // Frame durations in the track's own clock: AAC frames are a fixed length; others follow their timestamps.
  const asc = !opus && t.description ? readAsc(t.description) : null;
  const durs = new Uint32Array(s.n);
  if (asc) durs.fill(asc.frameLength === 2048 ? 2048 : asc.frameLength);
  else {
    for (let i = 0; i + 1 < s.n; i++) durs[i] = Math.max(1, Math.round(((s.ptsMs[i + 1]! - s.ptsMs[i]!) / 1000) * ts));
    durs[s.n - 1] = s.n > 1 ? durs[s.n - 2]! : 960;
  }
  let total = 0;
  for (let i = 0; i < s.n; i++) total += durs[i]!;
  const startMs = Math.max(0, s.ptsMs[0]!);
  const priming = Math.min(t.primingSamples, total);
  const mediaMs = ((total - priming) / ts) * 1000;
  const movieMs = Math.round(startMs + mediaMs);
  // stts runs.
  const stts: [number, number][] = [];
  for (let i = 0; i < s.n; i++) {
    const last = stts[stts.length - 1];
    if (last && last[1] === durs[i]) last[0]++;
    else stts.push([1, durs[i]!]);
  }
  // Where each frame lands in the new file. Frames are taken as slices of the original, and a slice runs on through
  // the bytes between two frames (other tracks' data) when the gap is small: OBS interleaves video between almost
  // every audio frame, and a Blob made of one slice per frame is very slow for the browser to open. So a whole
  // recording's track is a few large slices instead of tens of thousands of small ones.
  const GAP = 4 << 20;
  const spans: [number, number][] = [];
  const pos = new Float64Array(s.n);
  let dataLen = 0;
  for (let i = 0; i < s.n; i++) {
    const o = s.off[i]!;
    const cur = spans[spans.length - 1];
    if (cur && o >= cur[1] && o - cur[1] <= GAP) {
      dataLen += o + s.size[i]! - cur[1];
      cur[1] = o + s.size[i]!;
      pos[i] = dataLen - s.size[i]!;
    } else {
      spans.push([o, o + s.size[i]!]);
      pos[i] = dataLen;
      dataLen += s.size[i]!;
    }
  }
  // Chunks: runs of frames that sit back to back in the new file (at most PER each).
  const PER = 64;
  const chunkFirst: number[] = [];
  for (let i = 0; i < s.n; i++) {
    const c = chunkFirst[chunkFirst.length - 1];
    if (c === undefined || i - c >= PER || pos[i] !== pos[i - 1]! + s.size[i - 1]!) chunkFirst.push(i);
  }
  const chunks = chunkFirst.length;
  const big = dataLen + 16 > 0xffffffff;
  const entry = opus
    ? box("Opus", (w) => (w.bytes(new Uint8Array(6)), w.u16(1), w.bytes(new Uint8Array(8)), w.u16(t.channels), w.u16(16), w.u32(0), w.u32(48000 * 65536)), box("dOps", dopsFromOpusHead(t.description ?? new Uint8Array(19))))
    : box("mp4a", (w) => (w.bytes(new Uint8Array(6)), w.u16(1), w.bytes(new Uint8Array(8)), w.u16(t.channels), w.u16(16), w.u32(0), w.u32(Math.min(65535, t.sampleRate) * 65536)), esds(t.description ?? new Uint8Array(2)));
  const build = (mdatStart: number) => {
    const elst: [number, number][] = [];
    if (startMs > 0.5) elst.push([Math.round(startMs), -1]);
    elst.push([Math.round(mediaMs), priming]);
    const offsets = chunkFirst.map((i) => mdatStart + pos[i]!);
    // stsc: one entry per change in frames-per-chunk.
    const stsc: [number, number][] = [];
    for (let c = 0; c < chunks; c++) {
      const n = (c + 1 < chunks ? chunkFirst[c + 1]! : s.n) - chunkFirst[c]!;
      if (stsc[stsc.length - 1]?.[1] !== n) stsc.push([c + 1, n]);
    }
    const stbl = box(
      "stbl",
      full("stsd", 0, 0, (w) => w.u32(1), entry),
      full("stts", 0, 0, (w) => {
        w.u32(stts.length);
        for (const [c, d] of stts) {
          w.u32(c);
          w.u32(d);
        }
      }),
      full("stsc", 0, 0, (w) => {
        w.u32(stsc.length);
        for (const [f, n] of stsc) {
          w.u32(f);
          w.u32(n);
          w.u32(1);
        }
      }),
      full("stsz", 0, 0, (w) => {
        w.u32(0);
        w.u32(s.n);
        for (let i = 0; i < s.n; i++) w.u32(s.size[i]!);
      }),
      big
        ? full("co64", 0, 0, (w) => {
            w.u32(offsets.length);
            for (const o of offsets) {
              w.u32(Math.floor(o / 2 ** 32));
              w.u32(o >>> 0);
            }
          })
        : full("stco", 0, 0, (w) => {
            w.u32(offsets.length);
            for (const o of offsets) w.u32(o);
          }),
    );
    const nameBytes = new TextEncoder().encode(name);
    const trak = box(
      "trak",
      full("tkhd", 0, 3, (w) => {
        w.u32(0);
        w.u32(0);
        w.u32(1);
        w.u32(0);
        w.u32(movieMs);
        w.u32(0);
        w.u32(0);
        w.u16(0);
        w.u16(0);
        w.u16(0x0100);
        w.u16(0);
        for (const m of IDENTITY) w.u32(m);
        w.u32(0);
        w.u32(0);
      }),
      box("edts", full("elst", 0, 0, (w) => {
        w.u32(elst.length);
        for (const [d, m] of elst) {
          w.u32(d);
          w.i32(m);
          w.u16(1);
          w.u16(0);
        }
      })),
      box(
        "mdia",
        full("mdhd", 0, 0, (w) => (w.u32(0), w.u32(0), w.u32(ts), w.u32(Math.min(0xffffffff, total)), w.u16(0x55c4), w.u16(0))),
        full("hdlr", 0, 0, (w) => (w.u32(0), w.str("soun"), w.u32(0), w.u32(0), w.u32(0), w.bytes(nameBytes), w.u8(0))),
        box("minf", full("smhd", 0, 0, (w) => (w.u16(0), w.u16(0))), box("dinf", full("dref", 0, 0, (w) => w.u32(1), full("url ", 0, 1))), stbl),
      ),
    );
    const mvhd = full("mvhd", 0, 0, (w) => {
      w.u32(0);
      w.u32(0);
      w.u32(1000);
      w.u32(movieMs);
      w.u32(0x10000);
      w.u16(0x0100);
      w.u16(0);
      w.u32(0);
      w.u32(0);
      for (const m of IDENTITY) w.u32(m);
      for (let i = 0; i < 6; i++) w.u32(0);
      w.u32(2);
    });
    return box("moov", mvhd, trak);
  };
  const ftyp = box("ftyp", (w) => (w.str("isom"), w.u32(512), w.str("isom"), w.str("iso2"), w.str("mp41")));
  const mdatHdr = big ? 16 : 8;
  // The moov's size doesn't depend on the offsets' values, so one sizing pass is enough.
  const moovLen = build(0).length;
  const moov = build(ftyp.length + moovLen + mdatHdr);
  const hdr = new W();
  if (big) {
    hdr.u32(1);
    hdr.str("mdat");
    hdr.u32(Math.floor((dataLen + 16) / 2 ** 32));
    hdr.u32((dataLen + 16) >>> 0);
  } else {
    hdr.u32(dataLen + 8);
    hdr.str("mdat");
  }
  const parts: BlobPart[] = [ftyp as BlobPart, moov as BlobPart, hdr.done() as BlobPart];
  for (const [a, b] of spans) parts.push(source.slice(a, b));
  return new Blob(parts, { type: "audio/mp4" });
}
