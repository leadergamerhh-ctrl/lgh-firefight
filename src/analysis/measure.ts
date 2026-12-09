/**
 * The recording analysis, in TypeScript, for the browser version: a line-for-line port of the Rust analysis
 * (src-tauri/src/analysis: audio_features.rs, vad.rs, game_activity.rs, motion.rs) so both produce the same lanes.
 * Input is 8 kHz mono audio per track (push blocks of any size) and 160×90 grey frames for the picture.
 * A parity test (measure.test.ts) checks this against the lanes the Rust code wrote for the test recordings.
 */
import type { MotionSample, TrackLane } from "../core/types";

export const SR = 8000;
export const FRAME = 400; // 50 ms
export const SUB = 40; // 5 ms
export const PEAK = 80; // 10 ms
const N_FFT = 256;
export const SILENT_DB = -100;

export function toDb(meanSquare: number): number {
  return meanSquare > 1e-10 ? 10 * Math.log10(meanSquare) : SILENT_DB;
}

export interface FrameFeatures {
  db: number[];
  lowDb: number[];
  zcr: number[];
  flat: number[];
  /** 5 ms energy, dB. */
  sub: number[];
  /** Waveform: peak |x| per 10 ms, 0–127. */
  peaks: number[];
}

// ------------------------------------------------------------------ 256-point FFT (radix 2)

const BITS = Math.log2(N_FFT);
const REV = new Uint16Array(N_FFT);
for (let i = 0; i < N_FFT; i++) {
  let r = 0;
  for (let b = 0; b < BITS; b++) r |= ((i >> b) & 1) << (BITS - 1 - b);
  REV[i] = r;
}
const COS = new Float64Array(N_FFT / 2);
const SIN = new Float64Array(N_FFT / 2);
for (let i = 0; i < N_FFT / 2; i++) {
  COS[i] = Math.cos((-2 * Math.PI * i) / N_FFT);
  SIN[i] = Math.sin((-2 * Math.PI * i) / N_FFT);
}
/** In-place forward FFT of a real signal (re holds the input; im is zeroed), unnormalised like realfft. */
function fft(re: Float64Array, im: Float64Array) {
  for (let i = 0; i < N_FFT; i++) {
    const j = REV[i]!;
    if (j > i) {
      const t = re[i]!;
      re[i] = re[j]!;
      re[j] = t;
    }
    im[i] = 0;
  }
  for (let size = 2; size <= N_FFT; size <<= 1) {
    const half = size >> 1;
    const step = N_FFT / size;
    for (let s = 0; s < N_FFT; s += size) {
      for (let k = 0; k < half; k++) {
        const wr = COS[k * step]!;
        const wi = SIN[k * step]!;
        const a = s + k;
        const b = a + half;
        const xr = re[b]! * wr - im[b]! * wi;
        const xi = re[b]! * wi + im[b]! * wr;
        re[b] = re[a]! - xr;
        im[b] = im[a]! - xi;
        re[a] = re[a]! + xr;
        im[a] = im[a]! + xi;
      }
    }
  }
}

const HANN = Float64Array.from({ length: N_FFT }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N_FFT - 1)));
const BIN_HZ = SR / N_FFT;
const VB0 = Math.round(300 / BIN_HZ);
const VB1 = Math.round(3400 / BIN_HZ);

/** Per-track measurements at 8 kHz mono, streaming. */
export class TrackAnalyzer {
  private out: FrameFeatures = { db: [], lowDb: [], zcr: [], flat: [], sub: [], peaks: [] };
  private fSum = 0;
  private fLow = 0;
  private fZc = 0;
  private fN = 0;
  private sSum = 0;
  private sN = 0;
  private pMax = 0;
  private pN = 0;
  private lp = 0;
  private prevSign = 0;
  private win = new Float64Array(N_FFT);
  private wPos = 0;
  private readonly a = Math.exp((-2 * Math.PI * 200) / SR);
  private re = new Float64Array(N_FFT);
  private im = new Float64Array(N_FFT);

  get frames() {
    return this.out.db.length;
  }

  push(x: ArrayLike<number>) {
    const a = this.a;
    for (let i = 0; i < x.length; i++) {
      const v = Math.fround(x[i]!);
      const sq = v * v;
      this.fSum += sq;
      this.sSum += sq;
      this.lp = Math.fround(a * this.lp + (1 - a) * v);
      this.fLow += this.lp * this.lp;
      const sign = v > 1e-4 ? 1 : v < -1e-4 ? -1 : 0;
      if (sign !== 0 && this.prevSign !== 0 && sign !== this.prevSign) this.fZc++;
      if (sign !== 0) this.prevSign = sign;
      this.win[this.wPos] = v;
      this.wPos = (this.wPos + 1) % N_FFT;
      const av = Math.abs(v);
      if (av > this.pMax) this.pMax = av;
      if (++this.pN === PEAK) {
        this.out.peaks.push(Math.round(Math.min(this.pMax, 1) * 127));
        this.pMax = 0;
        this.pN = 0;
      }
      if (++this.sN === SUB) {
        this.out.sub.push(toDb(this.sSum / SUB));
        this.sSum = 0;
        this.sN = 0;
      }
      if (++this.fN === FRAME) this.endFrame();
    }
  }

  private endFrame() {
    const ms = this.fSum / FRAME;
    this.out.db.push(toDb(ms));
    this.out.lowDb.push(toDb(this.fLow / FRAME));
    this.out.zcr.push(this.fZc / FRAME);
    for (let i = 0; i < N_FFT; i++) this.re[i] = this.win[(this.wPos + i) % N_FFT]! * HANN[i]!;
    fft(this.re, this.im);
    let lg = 0;
    let ar = 0;
    for (let k = VB0; k <= VB1; k++) {
      const p = this.re[k]! * this.re[k]! + this.im[k]! * this.im[k]! + 1e-12;
      lg += Math.log(p);
      ar += p;
    }
    const nb = VB1 - VB0 + 1;
    this.out.flat.push(ms > 1e-9 ? Math.exp(lg / nb) / (ar / nb) : 1);
    this.fSum = 0;
    this.fLow = 0;
    this.fZc = 0;
    this.fN = 0;
  }

  /** End of the track: a trailing part-frame more than half there is completed with silence. */
  finish(): FrameFeatures {
    if (this.fN >= FRAME / 2) this.push(new Float32Array(FRAME - this.fN));
    return this.out;
  }
}

/** Rolling percentile over a centred window (sliding histogram, 0.5 dB bins); see audio_features.rs. */
export function rollingPercentile(db: ArrayLike<number>, p: number, halfWin: number, ignoreBelow: number): Float32Array {
  const BINS = 220;
  const bin = (v: number) => Math.min(BINS - 1, Math.max(0, Math.floor((v + 100) * 2)));
  const n = db.length;
  const hist = new Uint32Array(BINS);
  let count = 0;
  const all: number[] = [];
  for (let i = 0; i < n; i++) if (db[i]! > ignoreBelow) all.push(db[i]!);
  all.sort((x, y) => x - y);
  const global = all.length ? all[Math.min(all.length - 1, Math.floor(all.length * p))]! : SILENT_DB;
  const out = new Float32Array(n);
  const add = (i: number, d: number) => {
    if (i < 0 || i >= n) return;
    const v = db[i]!;
    if (v <= ignoreBelow) return;
    const b = bin(v);
    hist[b] = hist[b]! + d;
    count += d;
  };
  for (let i = 0; i < Math.min(n, halfWin); i++) add(i, 1);
  for (let i = 0; i < n; i++) {
    add(i + halfWin, 1);
    add(i - halfWin - 1, -1);
    if (count < 20) {
      out[i] = global;
      continue;
    }
    const target = Math.max(1, Math.ceil(count * p));
    let acc = 0;
    let b = 0;
    while (b < BINS) {
      acc += hist[b]!;
      if (acc >= target) break;
      b++;
    }
    out[i] = b / 2 - 100 + 0.25;
  }
  return out;
}

/** Short-term loudness: mean energy over a centred window of `frames` frames, dBFS. */
export function shortTerm(db: ArrayLike<number>, frames: number): Float32Array {
  const n = db.length;
  const lin = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) lin[i + 1] = lin[i]! + (db[i]! <= SILENT_DB ? 0 : Math.pow(10, db[i]! / 10));
  const h = Math.floor(frames / 2);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - h);
    const b = Math.min(n, i + h);
    out[i] = toDb((lin[b]! - lin[a]!) / Math.max(1, b - a));
  }
  return out;
}

/** Quiet baseline: rolling 20th percentile over 30 s (±15 s). */
export const baseline = (db: ArrayLike<number>) => rollingPercentile(db, 0.2, 300, -70);

// ------------------------------------------------------------------ voice (vad.rs)

export const VAD = { overFloorDb: 10, minDb: -52, maxFlat: 0.35, hangoverFrames: 6, minFrames: 3 };

export function detectVoice(f: FrameFeatures, t = VAD): Uint8Array {
  const n = f.db.length;
  const withSilence = rollingPercentile(f.db, 0.1, 300, -101);
  const withoutSilence = rollingPercentile(f.db, 0.1, 300, -70);
  const middle = rollingPercentile(f.db, 0.5, 300, -101);
  const raw = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const floor = middle[i]! > -70 ? withoutSilence[i]! : withSilence[i]!;
    const loud = f.db[i]! >= Math.max(floor + t.overFloorDb, t.minDb);
    const tonal = f.flat[i]! <= t.maxFlat;
    const zc = f.zcr[i]! >= 0.005 && f.zcr[i]! <= 0.45;
    const rumble = f.lowDb[i]! >= f.db[i]! - 1.5;
    raw[i] = loud && tonal && zc && !rumble ? 1 : 0;
  }
  const sm = new Uint8Array(n);
  for (let i = 0; i < n; i++) sm[i] = (i > 0 ? raw[i - 1]! : 0) + raw[i]! + (i + 1 < n ? raw[i + 1]! : 0) >= 2 ? 1 : 0;
  for (let i = 0; i < n; ) {
    if (sm[i] === 1) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && sm[j] === 0) j++;
    if (i > 0 && j < n && j - i <= t.hangoverFrames) sm.fill(1, i, j);
    i = j;
  }
  for (let i = 0; i < n; ) {
    if (sm[i] === 0) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && sm[j] === 1) j++;
    if (j - i < t.minFrames) sm.fill(0, i, j);
    i = j;
  }
  return sm;
}

// ------------------------------------------------------------------ game activity (game_activity.rs)

const SUB_MS = SUB / 8;
const PER_FRAME = FRAME / SUB;

export function detectHits(sub: ArrayLike<number>, frames: number): { perFrame: Uint8Array; timesMs: number[] } {
  const perFrame = new Uint8Array(frames);
  const timesMs: number[] = [];
  let last = -1_000_000;
  for (let k = 10; k < sub.length; k++) {
    const e = sub[k]!;
    if (e < -50 || k - last < 12) continue;
    let bg = 0;
    for (let j = k - 10; j < k; j++) bg += sub[j]! <= SILENT_DB ? 0 : Math.pow(10, sub[j]! / 10);
    const bgDb = bg > 0 ? 10 * Math.log10(bg / 10) : SILENT_DB;
    if (e - bgDb < 10) continue;
    let pk = e;
    let pkAt = k;
    for (let j = k + 1; j < Math.min(k + 5, sub.length); j++)
      if (sub[j]! > pk) {
        pk = sub[j]!;
        pkAt = j;
      }
    let decays = false;
    for (let j = pkAt + 1; j < Math.min(pkAt + 31, sub.length); j++)
      if (sub[j]! <= pk - 12) {
        decays = true;
        break;
      }
    if (!decays) continue;
    last = k;
    timesMs.push(k * SUB_MS);
    const f = Math.floor(k / PER_FRAME);
    if (f < frames) perFrame[f] = Math.min(255, perFrame[f]! + 1);
  }
  return { perFrame, timesMs };
}

export function detectBooms(db: ArrayLike<number>, lowDb: ArrayLike<number>, base: ArrayLike<number>): Uint8Array {
  const n = db.length;
  const out = new Uint8Array(n);
  const ok = (k: number) => lowDb[k]! - base[k]! >= 15 && lowDb[k]! >= db[k]! - 4 && db[k]! > -40;
  for (let i = 0; i < n; ) {
    if (!ok(i)) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && ok(j)) j++;
    if (j - i >= 6) out.fill(1, i, j);
    i = j;
  }
  return out;
}

/** Everything the classifier reads for one track (mod.rs lanes_from), plus the waveform peaks. */
export function lanesFrom(index: number, f: FrameFeatures): { lane: TrackLane; peaks: Int8Array } {
  const base = baseline(f.db);
  const hits = detectHits(f.sub, f.db.length);
  return {
    lane: {
      index,
      error: null,
      db: Float32Array.from(f.db),
      lowDb: Float32Array.from(f.lowDb),
      base,
      st: shortTerm(f.db, 8),
      vad: detectVoice(f),
      hits: hits.perFrame,
      boom: detectBooms(f.db, f.lowDb, base),
      hitTimes: Float64Array.from(hits.timesMs),
    },
    peaks: Int8Array.from(f.peaks),
  };
}

// ------------------------------------------------------------------ picture (motion.rs)

export const MW = 160;
export const MH = 90;
export const SHEET = 10;

export function frameDiff(a: Uint8Array, b: Uint8Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i]! - b[i]!);
  return s / a.length;
}

export function edgeDensity(y: Uint8Array): number {
  let e = 0;
  for (let r = 1; r < MH - 1; r++)
    for (let c = 1; c < MW - 1; c++) {
      const i = r * MW + c;
      if (Math.abs(y[i + 1]! - y[i - 1]!) + Math.abs(y[i + MW]! - y[i - MW]!) >= 40) e++;
    }
  return e / ((MW - 2) * (MH - 2));
}

/** Motion samples from grey frames at known times (keyframes), like motion.rs: diff to the previous sample. */
export function motionFromFrames(frames: Uint8Array[], timesMs: number[], lagSamples = 1): { samples: MotionSample[]; spacingMs: number } {
  const n = Math.min(frames.length, timesMs.length);
  const gaps: number[] = [];
  for (let i = 1; i < n; i++) gaps.push(timesMs[i]! - timesMs[i - 1]!);
  gaps.sort((x, y) => x - y);
  const spacing = gaps.length ? gaps[Math.floor(gaps.length / 2)]! * lagSamples : Infinity;
  const samples: MotionSample[] = [];
  for (let i = 0; i < n; i++) samples.push({ tMs: timesMs[i]!, diff: i < lagSamples ? NaN : frameDiff(frames[i - lagSamples]!, frames[i]!), edges: edgeDensity(frames[i]!) });
  return { samples, spacingMs: spacing };
}

/** Grey 160×90 luma from RGBA pixels (BT.601, like FFmpeg's format=gray). */
export function greyFromRgba(rgba: Uint8ClampedArray): Uint8Array {
  const out = new Uint8Array(MW * MH);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) out[i] = Math.round(16 + (65.738 * rgba[j]! + 129.057 * rgba[j + 1]! + 25.064 * rgba[j + 2]!) / 256);
  return out;
}
