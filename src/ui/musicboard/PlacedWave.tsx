/**
 * The part of a song that plays under a range: its loudness, bar-jumps as gold seams, a gold tick for every elim it
 * is lined up with (brighter when a hit lands there) and a diamond for the drop. Drawn from the measured waveform.
 */
import { useEffect, useMemo, useState } from "react";
import { backend } from "../../backend";
import type { SyncResult } from "../../musicboard/engine/sync";

const cache = new Map<string, number[]>();
const asked = new Map<string, Promise<number[]>>();
/** About 20 levels a second, 0–1. */
export function usePeaks(hash: string): number[] | null {
  const [p, setP] = useState<number[] | null>(() => cache.get(hash) ?? null);
  useEffect(() => {
    const had = cache.get(hash);
    if (had) return setP(had);
    setP(null);
    let dead = false;
    let q = asked.get(hash);
    if (!q) {
      q = backend.music!.analysis(hash).then((a) => a.peaks);
      asked.set(hash, q);
      void q.then((x) => cache.set(hash, x)).catch(() => {}).finally(() => asked.delete(hash));
    }
    q.then((x) => !dead && setP(x), () => {});
    return () => {
      dead = true;
    };
  }, [hash]);
  return p;
}

export function PlacedWave({ hash, durMs, sync, startF, endF, fps, w = 200, h = 34 }: { hash: string; durMs: number; sync: SyncResult; startF: number; endF: number; fps: number; w?: number; h?: number }) {
  const peaks = usePeaks(hash);
  const a = Math.min(startF, sync.startF);
  const b = Math.max(endF, sync.endF);
  const x = (f: number) => ((f - a) / Math.max(1, b - a)) * w;
  const path = useMemo(() => {
    if (!peaks?.length) return "";
    const per = peaks.length / Math.max(1, durMs);
    let d = "";
    const mid = h / 2;
    for (let px = 0; px < w; px += 2) {
      const f0 = a + (px / w) * (b - a);
      const f1 = a + ((px + 2) / w) * (b - a);
      const pc = sync.pieces.find((q) => f0 >= q.seqF && f0 < q.seqF + q.lenF);
      if (!pc) continue;
      const m0 = ((pc.songInF + f0 - pc.seqF) / fps) * 1000 * per;
      const m1 = ((pc.songInF + f1 - pc.seqF) / fps) * 1000 * per;
      let v = 0;
      for (let i = Math.floor(m0); i <= Math.min(peaks.length - 1, Math.floor(m1)); i++) v = Math.max(v, peaks[i]!);
      const y = Math.max(0.5, v * (mid - 3));
      d += `M${px + 1} ${(mid - y).toFixed(1)}V${(mid + y).toFixed(1)}`;
    }
    return d;
  }, [peaks, durMs, w, h, a, b, sync, fps]);
  return (
    <svg className="mb-placed" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={`The part of the song that plays${sync.total ? `, ${sync.onHit} of ${sync.total} marks on a hit` : ""}`} data-testid="mb-placed">
      {a < startF ? <rect className="mb-pre" x={0} y={0} width={x(startF)} height={h} /> : null}
      <path className="mb-placed-wave" d={path} />
      {sync.pieces.slice(1).map((q) => (
        <line key={q.seqF} className="mb-seam" x1={x(q.seqF)} x2={x(q.seqF)} y1={2} y2={h - 2} />
      ))}
      {sync.landings.map((l) => (
        <line key={`${l.elimId}:${l.f}`} className={`mb-tick ${l.on ? "on" : l.near ? "near" : ""}`} x1={x(l.f)} x2={x(l.f)} y1={0} y2={h} />
      ))}
      {sync.dropF !== null ? <path className="mb-drop" d={`M${x(sync.dropF)} ${h - 9}l4 4l-4 4l-4 -4z`} /> : null}
    </svg>
  );
}
