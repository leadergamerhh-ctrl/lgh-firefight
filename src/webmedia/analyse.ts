/**
 * The browser's analysis of one recording (web edition), the same evidence the desktop pipeline writes:
 * every audio track decoded with WebCodecs in one pass over the file → 8 kHz → TrackAnalyzer (lanes + waveform),
 * then the picture from keyframes (motion + filmstrip sprite sheets). Runs in a worker; reads the file in place.
 */
import { encodeLanes } from "../analysis/lanes";
import { MH, MW, SHEET, TrackAnalyzer, edgeDensity, frameDiff, greyFromRgba, lanesFrom } from "../analysis/measure";
import type { MotionSample, TrackLane } from "../core/types";
import { Resampler } from "./resample";
import type { AudioTrack, Demuxed, VideoTrack } from "./types";

export class Cancelled extends Error {
  constructor() {
    super("cancelled");
  }
}

export interface Ctl {
  progress(f: number): void;
  /** Awaited between chunks: waits while held (playback), throws Cancelled when cancelled. */
  check(): Promise<void>;
}

export interface AnalysisOut {
  lanes: ArrayBuffer;
  /** Waveform peaks per track (wave_N.bin), null for a track that failed. */
  waves: (ArrayBuffer | null)[];
  thumbs: { json: string; sheets: Blob[] } | null;
  notes: string[];
}

/** Reads a file in large windows, in offset order. */
class Window {
  private buf = new Uint8Array(0);
  private base = 0;
  constructor(private file: Blob, private size = 4 << 20) {}
  async get(off: number, len: number): Promise<Uint8Array> {
    if (off < this.base || off + len > this.base + this.buf.length) {
      this.buf = new Uint8Array(await this.file.slice(off, Math.min(this.file.size, off + Math.max(len, this.size))).arrayBuffer());
      this.base = off;
    }
    return this.buf.subarray(off - this.base, off - this.base + len);
  }
}

async function drain(q: { decodeQueueSize: number; addEventListener?: (t: string, f: () => void, o?: AddEventListenerOptions) => void }, max: number) {
  while (q.decodeQueueSize > max)
    await new Promise<void>((r) => {
      const t = setTimeout(r, 20);
      q.addEventListener?.("dequeue", () => (clearTimeout(t), r()), { once: true });
    });
}

/** AudioData → mono Float32 (averaging channels), whatever sample format the decoder produced. */
export function monoOf(ad: AudioData): Float32Array {
  const n = ad.numberOfFrames;
  const ch = ad.numberOfChannels;
  const mono = new Float32Array(n);
  try {
    const tmp = new Float32Array(n);
    for (let c = 0; c < ch; c++) {
      ad.copyTo(tmp, { planeIndex: c, format: "f32-planar" });
      for (let i = 0; i < n; i++) mono[i]! += tmp[i]! / ch;
    }
    return mono;
  } catch {
    // Older decoders: interleaved output in its own format.
    const fmt = ad.format ?? "f32";
    const planar = fmt.endsWith("-planar");
    const bytes = ad.allocationSize({ planeIndex: 0 });
    const raw = new ArrayBuffer(bytes * (planar ? ch : 1));
    for (let c = 0; c < (planar ? ch : 1); c++) ad.copyTo(new Uint8Array(raw, c * bytes, bytes), { planeIndex: c });
    const read = fmt.startsWith("s16") ? new Int16Array(raw) : fmt.startsWith("s32") ? new Int32Array(raw) : fmt.startsWith("u8") ? new Uint8Array(raw) : new Float32Array(raw);
    const scale = fmt.startsWith("s16") ? 1 / 32768 : fmt.startsWith("s32") ? 1 / 2147483648 : 1;
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let c = 0; c < ch; c++) {
        const v = planar ? read[c * n + i]! : read[i * ch + c]!;
        s += fmt.startsWith("u8") ? (v - 128) / 128 : v * scale;
      }
      mono[i] = s / ch;
    }
    return mono;
  }
}

/** Decoder config for one track, or a plain reason it can't be decoded here. */
export async function audioConfig(t: AudioTrack): Promise<AudioDecoderConfig | string> {
  if (typeof AudioDecoder === "undefined") return "This browser can't decode audio in the background.";
  if (!t.codec) return `${t.format} audio isn't supported in the browser.`;
  const cfg: AudioDecoderConfig = { codec: t.codec, sampleRate: t.sampleRate, numberOfChannels: Math.max(1, t.channels) };
  if (t.description) cfg.description = t.description;
  try {
    const s = await AudioDecoder.isConfigSupported(cfg);
    return s.supported ? cfg : `This browser can't decode ${t.format} audio.`;
  } catch {
    return `This browser can't decode ${t.format} audio.`;
  }
}

/** Pass 1: all audio tracks at once, reading the file front to back. */
export async function audioPass(file: Blob, d: Demuxed, ctl: Ctl, weight: number): Promise<{ lanes: TrackLane[]; peaks: (Int8Array | null)[]; notes: string[] }> {
  const notes: string[] = [];
  const st = await Promise.all(
    d.audio.map(async (t, index) => {
      const s = { index, t, an: new TrackAnalyzer(), rs: null as Resampler | null, skip: t.primingSamples, dec: null as AudioDecoder | null, err: null as string | null };
      const cfg = await audioConfig(t);
      if (typeof cfg === "string") s.err = cfg;
      else {
        s.dec = new AudioDecoder({
          output: (ad) => {
            try {
              let mono = monoOf(ad);
              s.rs ??= new Resampler(ad.sampleRate, 8000);
              if (s.skip > 0) {
                const drop = Math.min(s.skip, mono.length);
                mono = mono.subarray(drop);
                s.skip -= drop;
              }
              s.an.push(s.rs.push(mono));
            } finally {
              ad.close();
            }
          },
          error: (e) => (s.err = `Audio track ${index + 1} couldn't be decoded (${e.message}).`),
        });
        s.dec.configure(cfg);
      }
      return s;
    }),
  );
  const live = st.filter((s) => s.dec);
  const ptr = live.map(() => 0);
  const win = new Window(file);
  let n = 0;
  for (;;) {
    // Next frame in file order across the tracks.
    let best = -1;
    for (let k = 0; k < live.length; k++) {
      const smp = live[k]!.t.samples;
      if (ptr[k]! < smp.n && (best < 0 || smp.off[ptr[k]!]! < live[best]!.t.samples.off[ptr[best]!]!)) best = k;
    }
    if (best < 0) break;
    const s = live[best]!;
    const i = ptr[best]!++;
    if (s.err) continue;
    const smp = s.t.samples;
    const data = await win.get(smp.off[i]!, smp.size[i]!);
    s.dec!.decode(new EncodedAudioChunk({ type: "key", timestamp: Math.round(smp.ptsMs[i]! * 1000), data }));
    if (++n % 256 === 0) {
      await drain(s.dec!, 48);
      await ctl.check();
      ctl.progress((weight * smp.off[i]!) / file.size);
    }
  }
  const lanes: TrackLane[] = [];
  const peaks: (Int8Array | null)[] = [];
  for (const s of st) {
    if (s.dec && !s.err)
      try {
        await s.dec.flush();
      } catch (e) {
        s.err ??= `Audio track ${s.index + 1} couldn't be decoded (${e instanceof Error ? e.message : e}).`;
      }
    s.dec?.close();
    if (!s.err && s.rs) s.an.push(s.rs.finish());
    const f = s.an.finish();
    if (s.err || !f.db.length) {
      const msg = s.err ?? `Audio track ${s.index + 1} has no sound data.`;
      notes.push(msg);
      const z = new Float32Array(0);
      lanes.push({ index: s.index, error: msg, db: z, lowDb: z, base: z, st: z, vad: new Uint8Array(0), hits: new Uint8Array(0), boom: new Uint8Array(0), hitTimes: new Float64Array(0) });
      peaks.push(null);
      continue;
    }
    const r = lanesFrom(s.index, f);
    lanes.push(r.lane);
    peaks.push(r.peaks);
  }
  return { lanes, peaks, notes };
}

export async function videoConfig(v: VideoTrack): Promise<VideoDecoderConfig | null> {
  if (typeof VideoDecoder === "undefined" || !v.codec) return null;
  const cfg: VideoDecoderConfig = { codec: v.codec, codedWidth: v.width || undefined, codedHeight: v.height || undefined, optimizeForLatency: true };
  if (v.description) cfg.description = v.description;
  try {
    return (await VideoDecoder.isConfigSupported(cfg)).supported ? cfg : null;
  } catch {
    return null;
  }
}

/** Pass 2: the picture. Keyframes give motion and the filmstrip; sparse keyframes fall back to 2 frames a second. */
export async function videoPass(file: Blob, d: Demuxed, ctl: Ctl, from: number): Promise<{ motion?: { samples: MotionSample[]; spacingMs: number }; thumbs?: { times: number[]; sheets: Blob[] }; note?: string }> {
  const v = d.video;
  if (!v) return {};
  const cfg = await videoConfig(v);
  if (!cfg) return { note: `This browser can't decode ${v.format} video, so motion and the filmstrip are skipped.` };
  const s = v.samples;
  const keys: number[] = [];
  for (let i = 0; i < s.n; i++) if (s.key[i]) keys.push(i);
  if (!keys.length) return {};
  const keyTimes = keys.map((i) => s.ptsMs[i]!).sort((a, b) => a - b);
  const gaps: number[] = [];
  for (let i = 1; i < keyTimes.length; i++) gaps.push(keyTimes[i]! - keyTimes[i - 1]!);
  gaps.sort((a, b) => a - b);
  const spacing = gaps.length ? gaps[Math.floor(gaps.length / 2)]! : Infinity;
  const sparse = !(spacing <= 2500) && d.durationMs > 6000;

  const small = new OffscreenCanvas(MW, MH);
  const sx = small.getContext("2d", { willReadFrequently: true })!;
  let sheet = new OffscreenCanvas(MW * SHEET, MH * SHEET);
  let shx = sheet.getContext("2d")!;
  const sheets: Promise<Blob>[] = [];
  const thumbTimes: number[] = [];
  const samples: MotionSample[] = [];
  const lag = sparse ? 4 : 1;
  const prev: Uint8Array[] = [];
  const keyPts = new Set(keys.map((i) => Math.round(s.ptsMs[i]! * 1000)));
  let target = 0;
  let decErr: string | null = null;

  const grab = (frame: VideoFrame) => {
    sx.drawImage(frame, 0, 0, MW, MH);
    return greyFromRgba(sx.getImageData(0, 0, MW, MH).data);
  };
  const thumb = (frame: VideoFrame, tMs: number) => {
    const cell = thumbTimes.length % (SHEET * SHEET);
    shx.drawImage(frame, (cell % SHEET) * MW, Math.floor(cell / SHEET) * MH, MW, MH);
    thumbTimes.push(tMs);
    if (cell === SHEET * SHEET - 1) {
      sheets.push(sheet.convertToBlob({ type: "image/jpeg", quality: 0.8 }));
      sheet = new OffscreenCanvas(MW * SHEET, MH * SHEET);
      shx = sheet.getContext("2d")!;
    }
  };
  const sample = (y: Uint8Array, tMs: number) => {
    prev.push(y);
    const diff = prev.length > lag ? frameDiff(prev[0]!, y) : NaN;
    if (prev.length > lag) prev.shift();
    samples.push({ tMs, diff, edges: edgeDensity(y) });
  };
  const dec = new VideoDecoder({
    output: (frame) => {
      try {
        const ms = frame.timestamp / 1000;
        if (!sparse) {
          thumb(frame, ms);
          sample(grab(frame), ms);
        } else {
          if (keyPts.has(frame.timestamp)) thumb(frame, ms);
          let y: Uint8Array | null = null;
          while (ms >= target * 500 - 8) {
            y ??= grab(frame);
            sample(y, target * 500);
            target++;
          }
        }
      } finally {
        frame.close();
      }
    },
    error: (e) => (decErr = e.message),
  });
  dec.configure(cfg);
  const win = new Window(file, 8 << 20);
  const list = sparse ? Array.from({ length: s.n }, (_, i) => i) : keys;
  for (let k = 0; k < list.length && !decErr; k++) {
    const i = list[k]!;
    const data = await win.get(s.off[i]!, s.size[i]!);
    dec.decode(new EncodedVideoChunk({ type: s.key[i] ? "key" : "delta", timestamp: Math.round(s.ptsMs[i]! * 1000), data }));
    if (k % 8 === 7) {
      await drain(dec, sparse ? 12 : 4);
      await ctl.check();
      ctl.progress(from + ((1 - from) * k) / list.length);
    }
  }
  try {
    if (!decErr) await dec.flush();
  } catch (e) {
    decErr ??= e instanceof Error ? e.message : String(e);
  }
  dec.close();
  if (thumbTimes.length % (SHEET * SHEET)) sheets.push(sheet.convertToBlob({ type: "image/jpeg", quality: 0.8 }));
  if (decErr && !samples.length) return { note: `The video couldn't be decoded here (${decErr}), so motion and the filmstrip are skipped.` };
  // Keyframe mode sorts by time (decode order can differ); the first sample has no previous picture.
  samples.sort((a, b) => a.tMs - b.tMs);
  return { motion: { samples, spacingMs: sparse ? 2000 : spacing }, thumbs: { times: thumbTimes, sheets: await Promise.all(sheets) } };
}

export async function analyse(file: Blob, d: Demuxed, ctl: Ctl): Promise<AnalysisOut> {
  const hasVideo = !!d.video;
  const a = await audioPass(file, d, ctl, hasVideo ? 0.6 : 1);
  const v = hasVideo ? await videoPass(file, d, ctl, 0.6) : {};
  const frames = a.lanes.reduce((m, t) => Math.max(m, t.db.length), 0) || Math.ceil(d.durationMs / 50);
  const lanes = encodeLanes({ durationMs: d.durationMs, frames, tracks: a.lanes, motion: v.motion });
  const waves = a.peaks.map((p) => (p ? (new Uint8Array(p.buffer, p.byteOffset, p.byteLength).slice().buffer as ArrayBuffer) : null));
  const thumbs = v.thumbs && v.thumbs.times.length ? { json: JSON.stringify({ times: v.thumbs.times, sheets: v.thumbs.sheets.length, cols: SHEET, rows: SHEET, w: MW, h: MH }), sheets: v.thumbs.sheets } : null;
  ctl.progress(1);
  return { lanes, waves, thumbs, notes: [...a.notes, ...(v.note ? [v.note] : [])] };
}
