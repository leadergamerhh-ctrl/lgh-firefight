/**
 * Streaming windowed-sinc resampler (any rate → 8 kHz mono for analysis). Stands in for FFmpeg's `-ar 8000` in the
 * browser: a Blackman-windowed sinc low-pass at 0.97 × the output Nyquist, 10 zero crossings each side. Whole-number
 * ratios (48 kHz → 8 kHz) use one fixed filter; others interpolate a finely sampled kernel.
 */
const ZC = 10;
const PHASES = 256;

export class Resampler {
  private readonly step: number;
  private readonly half: number;
  private readonly cutoff: number;
  private readonly table: Float32Array;
  /** Fixed taps for whole-number ratios: fir[m] multiplies input c - half + 1 + m. */
  private readonly fir: Float32Array | null;
  private hist = new Float32Array(0);
  private histStart = 0;
  private t = 0;
  private inCount = 0;
  private outCount = 0;
  constructor(inRate: number, outRate: number) {
    this.step = inRate / outRate;
    this.cutoff = Math.min(1, outRate / inRate) * 0.97;
    this.half = Math.ceil(ZC / this.cutoff);
    const n = this.half * PHASES;
    this.table = new Float32Array(n + 2);
    for (let i = 0; i <= n + 1; i++) this.table[i] = this.kernel(i / PHASES);
    this.fir = null;
    if (Number.isInteger(this.step)) {
      const f = new Float32Array(2 * this.half);
      for (let m = 0; m < f.length; m++) f[m] = this.kernel(Math.abs(this.half - 1 - m)) * this.cutoff;
      this.fir = f;
    }
  }
  private kernel(x: number) {
    if (x >= this.half) return 0;
    const w = 0.42 + 0.5 * Math.cos((Math.PI * x) / this.half) + 0.08 * Math.cos((2 * Math.PI * x) / this.half);
    const a = Math.PI * x * this.cutoff;
    return (x === 0 ? 1 : Math.sin(a) / a) * w;
  }
  /** Feeds input samples; returns the output samples now complete. */
  push(x: Float32Array): Float32Array {
    this.inCount += x.length;
    return this.run(x, false);
  }
  /** The tail (zero padding past the end), so the total output is round(input × out ÷ in) samples. */
  finish(): Float32Array {
    const want = Math.round(this.inCount / this.step);
    const tail = this.run(new Float32Array(this.half + 2), true);
    return tail.subarray(0, Math.max(0, want - (this.outCount - tail.length)));
  }
  private run(x: Float32Array, last: boolean): Float32Array {
    if (this.step === 1) {
      this.outCount += x.length;
      return last ? new Float32Array(0) : x.slice();
    }
    const h = new Float32Array(this.hist.length + x.length);
    h.set(this.hist);
    h.set(x, this.hist.length);
    const end = this.histStart + h.length;
    const est = Math.max(0, Math.ceil((end - this.half - this.t) / this.step) + 1);
    const out = new Float32Array(est);
    let k = 0;
    const half = this.half;
    const fir = this.fir;
    while (this.t + half < end && k < est) {
      const c = Math.floor(this.t);
      let s = 0;
      const j0 = c - half + 1 - this.histStart;
      if (fir && j0 >= 0) {
        for (let m = 0; m < fir.length; m++) s += h[j0 + m]! * fir[m]!;
      } else {
        for (let j = c - half + 1; j <= c + half; j++) {
          const idx = j - this.histStart;
          if (idx < 0 || idx >= h.length) continue;
          const p = Math.abs(this.t - j) * PHASES;
          const i = p | 0;
          if (i >= this.table.length - 1) continue;
          const f = p - i;
          s += h[idx]! * (this.table[i]! * (1 - f) + this.table[i + 1]! * f);
        }
        s *= this.cutoff;
      }
      out[k++] = s;
      this.t += this.step;
    }
    const keepFrom = Math.max(0, Math.floor(this.t) - half - this.histStart);
    this.hist = h.slice(keepFrom);
    this.histStart += keepFrom;
    this.outCount += k;
    return out.subarray(0, k);
  }
}
