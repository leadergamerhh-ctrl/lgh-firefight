/**
 * Matroska / WebM index reader (OBS's default .mkv). Walks the file once in large sequential reads, noting where
 * each frame sits (SimpleBlock / BlockGroup, all lacing kinds, clusters of known or unknown size).
 */
import { av1Codec, avcCodec, hevcCodec, makeAsc, readAsc, vp9Codec } from "./codecs";
import { MediaError, SampleList, type AudioTrack, type ByteSource, type Demuxed, type VideoTrack } from "./types";

const ID = {
  EBML: 0x1a45dfa3, DocType: 0x4282, Segment: 0x18538067, Info: 0x1549a966, TimestampScale: 0x2ad7b1, Duration: 0x4489,
  Tracks: 0x1654ae6b, TrackEntry: 0xae, TrackNumber: 0xd7, TrackType: 0x83, CodecID: 0x86, CodecPrivate: 0x63a2,
  Name: 0x536e, DefaultDuration: 0x23e383, CodecDelay: 0x56aa, Video: 0xe0, PixelWidth: 0xb0, PixelHeight: 0xba,
  Audio: 0xe1, SamplingFrequency: 0xb5, OutputSamplingFrequency: 0x78b5, Channels: 0x9f, ContentEncodings: 0x6d80,
  Cluster: 0x1f43b675, Timestamp: 0xe7, SimpleBlock: 0xa3, BlockGroup: 0xa0, Block: 0xa1, ReferenceBlock: 0xfb,
};
/** Level-1 elements: one of these ends a cluster of unknown size. */
const TOP = new Set([0x114d9b74, ID.Info, ID.Tracks, ID.Cluster, 0x1c53bb6b, 0x1254c367, 0x1043a770, 0x1941a469]);
const UNKNOWN = -1;

/** Sequential reader with a sliding window, so the whole file is read in a few large slices. */
class Cursor {
  private buf: Uint8Array = new Uint8Array(0);
  private base = 0;
  constructor(private src: ByteSource, private chunk = 8 << 20) {}
  async at(pos: number, n: number): Promise<{ u: Uint8Array; o: number }> {
    if (pos < this.base || pos + n > this.base + this.buf.length) {
      this.buf = await this.src.read(pos, Math.max(n, this.chunk));
      this.base = pos;
    }
    return { u: this.buf, o: pos - this.base };
  }
}

function vint(u: Uint8Array, o: number, keepMarker: boolean): { v: number; len: number } {
  const b = u[o]!;
  let len = 1;
  while (len <= 8 && !(b & (0x80 >> (len - 1)))) len++;
  if (len > 8) return { v: 0, len: 1 };
  let v = keepMarker ? b : b & (0xff >> len);
  let allOnes = v === (0xff >> len);
  for (let i = 1; i < len; i++) {
    const x = u[o + i]!;
    if (x !== 0xff) allOnes = false;
    v = v * 256 + x;
  }
  return { v: !keepMarker && allOnes ? UNKNOWN : v, len };
}

interface El {
  id: number;
  /** Payload start (absolute) and size (UNKNOWN = -1). */
  start: number;
  size: number;
}

async function header(c: Cursor, pos: number): Promise<El> {
  const { u, o } = await c.at(pos, 16);
  const id = vint(u, o, true);
  const sz = vint(u, o + id.len, false);
  return { id: id.v, start: pos + id.len + sz.len, size: sz.v };
}

function uint(u: Uint8Array, o: number, n: number) {
  let v = 0;
  for (let i = 0; i < n; i++) v = v * 256 + u[o + i]!;
  return v;
}
function float(u: Uint8Array, o: number, n: number) {
  const d = new DataView(u.buffer, u.byteOffset + o, n);
  return n === 4 ? d.getFloat32(0) : n === 8 ? d.getFloat64(0) : 0;
}

function* elements(u: Uint8Array, start: number, end: number): Generator<{ id: number; o: number; n: number }> {
  let p = start;
  while (p < end) {
    const id = vint(u, p, true);
    const sz = vint(u, p + id.len, false);
    const o = p + id.len + sz.len;
    const n = sz.v === UNKNOWN ? end - o : sz.v;
    if (o + n > end) return;
    yield { id: id.v, o, n };
    p = o + n;
  }
}

interface TrackInfo {
  num: number;
  type: number;
  codecId: string;
  priv?: Uint8Array;
  name: string | null;
  defaultDurNs: number;
  codecDelayNs: number;
  width: number;
  height: number;
  rate: number;
  channels: number;
  encoded: boolean;
  list: SampleList;
  frameMs: number;
}

function readTracks(u: Uint8Array, start: number, end: number): TrackInfo[] {
  const out: TrackInfo[] = [];
  for (const te of elements(u, start, end)) {
    if (te.id !== ID.TrackEntry) continue;
    const t: TrackInfo = { num: 0, type: 0, codecId: "", name: null, defaultDurNs: 0, codecDelayNs: 0, width: 0, height: 0, rate: 8000, channels: 1, encoded: false, list: new SampleList(), frameMs: 0 };
    for (const e of elements(u, te.o, te.o + te.n)) {
      if (e.id === ID.TrackNumber) t.num = uint(u, e.o, e.n);
      else if (e.id === ID.TrackType) t.type = uint(u, e.o, e.n);
      else if (e.id === ID.CodecID) t.codecId = new TextDecoder().decode(u.subarray(e.o, e.o + e.n)).replace(/\0+$/, "");
      else if (e.id === ID.CodecPrivate) t.priv = u.slice(e.o, e.o + e.n);
      else if (e.id === ID.Name) t.name = new TextDecoder().decode(u.subarray(e.o, e.o + e.n)).replace(/\0+$/, "").trim() || null;
      else if (e.id === ID.DefaultDuration) t.defaultDurNs = uint(u, e.o, e.n);
      else if (e.id === ID.CodecDelay) t.codecDelayNs = uint(u, e.o, e.n);
      else if (e.id === ID.ContentEncodings) t.encoded = true;
      else if (e.id === ID.Video)
        for (const v of elements(u, e.o, e.o + e.n)) {
          if (v.id === ID.PixelWidth) t.width = uint(u, v.o, v.n);
          if (v.id === ID.PixelHeight) t.height = uint(u, v.o, v.n);
        }
      else if (e.id === ID.Audio)
        for (const a of elements(u, e.o, e.o + e.n)) {
          if (a.id === ID.SamplingFrequency) t.rate = float(u, a.o, a.n);
          if (a.id === ID.Channels) t.channels = uint(u, a.o, a.n);
        }
    }
    out.push(t);
  }
  return out;
}

function videoOf(t: TrackInfo): Omit<VideoTrack, "samples"> {
  const base = { kind: "video" as const, id: t.num, width: t.width, height: t.height };
  const c = t.codecId;
  if (c === "V_MPEG4/ISO/AVC") return { ...base, format: "H.264", codec: t.priv ? avcCodec(t.priv) : "", description: t.priv };
  if (c === "V_MPEGH/ISO/HEVC") return { ...base, format: "HEVC", codec: t.priv ? hevcCodec(t.priv) : "", description: t.priv };
  if (c === "V_AV1") return { ...base, format: "AV1", codec: av1Codec(t.priv ?? new Uint8Array(0)), description: t.priv?.length ? t.priv : undefined };
  if (c === "V_VP9") return { ...base, format: "VP9", codec: vp9Codec(undefined) };
  if (c === "V_VP8") return { ...base, format: "VP8", codec: "vp8" };
  return { ...base, format: c.replace(/^V_/, ""), codec: "" };
}

function audioOf(t: TrackInfo): Omit<AudioTrack, "samples"> {
  const base = { kind: "audio" as const, id: t.num, title: t.name, sampleRate: Math.round(t.rate), channels: t.channels, primingSamples: 0 };
  const c = t.codecId;
  if (c.startsWith("A_AAC")) {
    const aot = /HE|SBR/.test(c) ? 5 : /LTP/.test(c) ? 4 : /SSR/.test(c) ? 3 : /MAIN/.test(c) ? 1 : 2;
    const asc = t.priv?.length ? t.priv : makeAsc(aot, base.sampleRate, base.channels);
    const a = readAsc(asc);
    return { ...base, format: "AAC", codec: `mp4a.40.${a?.aot ?? aot}`, description: asc, sampleRate: a?.sampleRate || base.sampleRate, channels: a?.channels || base.channels, primingSamples: Math.round((t.codecDelayNs / 1e9) * (a?.sampleRate || base.sampleRate)) };
  }
  if (c === "A_OPUS") return { ...base, format: "Opus", codec: "opus", description: t.priv, sampleRate: 48000, primingSamples: t.priv && t.priv.length >= 12 ? t.priv[10]! | (t.priv[11]! << 8) : 0 };
  if (c === "A_MPEG/L3") return { ...base, format: "MP3", codec: "mp3" };
  if (c === "A_VORBIS") return { ...base, format: "Vorbis", codec: "" };
  if (c === "A_FLAC") return { ...base, format: "FLAC", codec: "" };
  if (c.startsWith("A_PCM")) return { ...base, format: "PCM", codec: "" };
  return { ...base, format: c.replace(/^A_/, ""), codec: "" };
}

/** Reads one block's header and lacing, and records each frame. */
async function block(c: Cursor, start: number, size: number, clusterTs: number, scale: number, tracks: Map<number, TrackInfo>, simple: boolean, keyHint: boolean) {
  let { u, o } = await c.at(start, Math.min(size, 64));
  const tn = vint(u, o, false);
  const t = tracks.get(tn.v);
  if (!t) return;
  let p = o + tn.len;
  const rel = (u[p]! << 24) >> 16 | u[p + 1]!;
  const flags = u[p + 2]!;
  p += 3;
  const key = simple ? !!(flags & 0x80) : keyHint;
  // Block times include the codec's start-up delay (AAC priming: FFmpeg 9.1 writes it, 6.1 did not; OBS muxes MKV with FFmpeg): take
  // it off, as FFmpeg does, so audio lines up with the video exactly as in an MP4's edit list.
  const ts = ((clusterTs + rel) * scale) / 1e6 - t.codecDelayNs / 1e6;
  const lacing = (flags >> 1) & 3;
  const end = o + size;
  if (!lacing) {
    t.list.push(start + (p - o), end - p, ts, key || t.type === 2);
    return;
  }
  // Laced: the sizes can run past the first 64 bytes.
  ({ u, o } = await c.at(start, Math.min(size, 64 + 4096)));
  p = o + tn.len + 3;
  const count = u[p++]! + 1;
  const sizes: number[] = [];
  if (lacing === 1) {
    for (let i = 0; i < count - 1; i++) {
      let s = 0;
      let b: number;
      do s += b = u[p++]!;
      while (b === 255);
      sizes.push(s);
    }
  } else if (lacing === 3) {
    const first = vint(u, p, false);
    p += first.len;
    sizes.push(first.v);
    for (let i = 1; i < count - 1; i++) {
      const d = vint(u, p, false);
      p += d.len;
      const bias = 2 ** (7 * d.len - 1) - 1;
      sizes.push(sizes[i - 1]! + (d.v - bias));
    }
  }
  const rest = end - p - sizes.reduce((a, b) => a + b, 0);
  if (lacing === 2) for (let i = 0; i < count; i++) sizes.push((end - p) / count);
  else sizes.push(rest);
  let off = start + (p - o);
  for (let i = 0; i < count; i++) {
    t.list.push(off, sizes[i]!, ts + i * t.frameMs, true);
    off += sizes[i]!;
  }
}

/**
 * `headerOnly`: stop at the first cluster (tracks, names and duration only: instant even for hours of video).
 * `onProgress` gets the fraction read; `check` runs between clusters and may throw to stop (cancel).
 */
export async function demuxMkv(src: ByteSource, opts: { headerOnly?: boolean; onProgress?: (f: number) => void; check?: () => Promise<void> } = {}): Promise<Demuxed> {
  const { onProgress, headerOnly, check } = opts;
  const c = new Cursor(src);
  const ebml = await header(c, 0);
  if (ebml.id !== ID.EBML) throw new MediaError("This isn't a Matroska (MKV) file the app can read.");
  let docType = "matroska";
  {
    const { u, o } = await c.at(ebml.start, ebml.size);
    for (const e of elements(u, o, o + ebml.size)) if (e.id === ID.DocType) docType = new TextDecoder().decode(u.subarray(e.o, e.o + e.n));
  }
  const seg = await header(c, ebml.start + ebml.size);
  if (seg.id !== ID.Segment) throw new MediaError("This MKV has no content segment.");
  const segEnd = seg.size === UNKNOWN ? src.size : Math.min(src.size, seg.start + seg.size);
  let scale = 1e6;
  let durMs = 0;
  let tracks: TrackInfo[] = [];
  const byNum = new Map<number, TrackInfo>();
  let pos = seg.start;
  let lastReport = 0;
  while (pos < segEnd) {
    const el = await header(c, pos);
    if (el.id === ID.Cluster) {
      if (headerOnly) break;
      if (check) await check();
      const end = el.size === UNKNOWN ? segEnd : el.start + el.size;
      let q = el.start;
      let cts = 0;
      while (q < end) {
        const ch = await header(c, q);
        if (el.size === UNKNOWN && TOP.has(ch.id)) break;
        if (ch.size === UNKNOWN || ch.start + ch.size > segEnd) {
          q = segEnd; // cut-off recording: keep what was indexed
          break;
        }
        if (ch.id === ID.Timestamp) {
          const { u, o } = await c.at(ch.start, ch.size);
          cts = uint(u, o, ch.size);
        } else if (ch.id === ID.SimpleBlock) await block(c, ch.start, ch.size, cts, scale, byNum, true, false);
        else if (ch.id === ID.BlockGroup) {
          const { u, o } = await c.at(ch.start, Math.min(ch.size, 1 << 20));
          let blk: { o: number; n: number } | null = null;
          let ref = false;
          const scanned = Math.min(ch.size, 1 << 20) === ch.size;
          for (const e of elements(u, o, o + Math.min(ch.size, u.length - o))) {
            if (e.id === ID.Block) blk = { o: ch.start + (e.o - o), n: e.n };
            if (e.id === ID.ReferenceBlock) ref = true;
          }
          if (!scanned) {
            // A huge group: find the Block header without reading it all.
            let r = ch.start;
            while (r < ch.start + ch.size) {
              const h = await header(c, r);
              if (h.id === ID.Block) blk = { o: h.start, n: h.size };
              if (h.id === ID.ReferenceBlock) ref = true;
              r = h.start + h.size;
            }
          }
          if (blk) await block(c, blk.o, blk.n, cts, scale, byNum, false, !ref);
        }
        q = ch.start + ch.size;
      }
      pos = q;
      if (onProgress && pos - lastReport > 64 << 20) {
        lastReport = pos;
        onProgress(pos / src.size);
      }
      continue;
    }
    if (el.size === UNKNOWN) break;
    if (el.id === ID.Info || el.id === ID.Tracks) {
      const { u, o } = await c.at(el.start, el.size);
      if (el.id === ID.Info)
        for (const e of elements(u, o, o + el.size)) {
          if (e.id === ID.TimestampScale) scale = uint(u, e.o, e.n);
          if (e.id === ID.Duration) durMs = float(u, e.o, e.n);
        }
      else {
        tracks = readTracks(u, o, o + el.size);
        for (const t of tracks) byNum.set(t.num, t);
      }
      if (el.id === ID.Tracks)
        for (const t of tracks) {
          if (t.type !== 2) continue;
          const a = audioOf(t);
          const asc = a.format === "AAC" && a.description ? readAsc(a.description) : null;
          t.frameMs = asc ? (asc.frameLength / asc.sampleRate) * 1000 : t.defaultDurNs / 1e6;
        }
    }
    pos = el.start + el.size;
  }
  if (!tracks.length) throw new MediaError("This MKV has no tracks the app can read.");
  durMs = (durMs * scale) / 1e6;
  let video: VideoTrack | null = null;
  const audio: AudioTrack[] = [];
  let end = 0;
  for (const t of tracks) {
    if (t.encoded) continue;
    const s = t.list.finish();
    if (!s.n && !headerOnly) continue;
    for (let i = 0; i < s.n; i++) end = Math.max(end, s.ptsMs[i]!);
    if (t.type === 1 && !video) video = { ...videoOf(t), samples: s };
    if (t.type === 2) audio.push({ ...audioOf(t), samples: s });
  }
  return { container: docType === "webm" ? "webm" : "matroska", durationMs: durMs || end, video, audio };
}
