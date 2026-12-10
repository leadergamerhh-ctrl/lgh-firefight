/**
 * Waveform peaks for the audio lanes: `wave_N.bin` (one signed byte per 10 ms) from the cache, loaded on first
 * sight and kept with coarser levels (×8 each) so a zoomed-out lane reads at most ~8 peaks per pixel.
 */
import { backend } from "../../backend";

export const PEAK_MS = 10;

interface Wave {
  levels: Uint8Array[];
}

const waves = new Map<string, Wave | null | "loading">();
let onWave: (() => void) | null = null;
export const setWaveListener = (f: () => void) => (onWave = f);

function build(raw: Int8Array): Wave {
  const l0 = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) l0[i] = Math.min(127, Math.abs(raw[i]!));
  const levels = [l0];
  while (levels[levels.length - 1]!.length > 64) {
    const prev = levels[levels.length - 1]!;
    const next = new Uint8Array(Math.ceil(prev.length / 8));
    for (let i = 0; i < next.length; i++) {
      let mx = 0;
      for (let j = i * 8; j < Math.min(prev.length, i * 8 + 8); j++) if (prev[j]! > mx) mx = prev[j]!;
      next[i] = mx;
    }
    levels.push(next);
  }
  return { levels };
}

/** Peaks of stream `stream` of cache folder `key`, or null while loading / when there are none. */
export function wave(key: string, stream: number): Wave | null {
  const id = `${key}/${stream}`;
  const w = waves.get(id);
  if (w === "loading") return null;
  if (w !== undefined) return w;
  waves.set(id, "loading");
  void fetch(backend.cacheUrl(key, `wave_${stream}.bin`))
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .then((b) => {
      waves.set(id, b && b.byteLength ? build(new Int8Array(b)) : null);
      onWave?.();
    })
    .catch(() => waves.set(id, null));
  if (waves.size > 600) waves.delete(waves.keys().next().value!);
  return null;
}

/** Forget a cached waveform (after the audio was read again). */
export const dropWave = (key: string) => {
  for (const k of [...waves.keys()]) if (k.startsWith(key + "/")) waves.delete(k);
};

/** Max peak (0–1) between two times, from the level that fits `msPerPx`. */
export function peakAt(w: Wave, fromMs: number, toMs: number, msPerPx: number): number {
  let lv = 0;
  let span = PEAK_MS;
  while (lv < w.levels.length - 1 && msPerPx / span > 8) {
    lv++;
    span *= 8;
  }
  const L = w.levels[lv]!;
  const a = Math.max(0, Math.floor(fromMs / span));
  const b = Math.min(L.length, Math.max(a + 1, Math.ceil(toMs / span)));
  let mx = 0;
  for (let i = a; i < b; i++) if (L[i]! > mx) mx = L[i]!;
  return mx / 127;
}
