/**
 * Calibrate (§5): Hayden marks a real fight and some quiet play (5–15 s each); the threshold is set halfway between
 * the two measured levels (fight 75th percentile, quiet 95th, over the quiet baseline), but never closer than 2 dB
 * above the loudest quiet moment shown. Pure.
 */
import { FRAME_MS } from "../core/types";
import type { GameLane } from "./activity";

const pct = (g: Pick<GameLane, "st" | "base" | "bleed">, startMs: number, endMs: number, p: number) => {
  const v: number[] = [];
  for (let i = Math.max(0, Math.floor(startMs / FRAME_MS)); i < Math.min(g.st.length, Math.ceil(endMs / FRAME_MS)); i++) {
    if (g.bleed[i]) continue;
    const x = g.st[i]! - g.base[i]!;
    if (Number.isFinite(x)) v.push(x);
  }
  if (!v.length) return NaN;
  v.sort((x, y) => x - y);
  return v[Math.floor(p * (v.length - 1))]!;
};

export type Calibration = { ok: true; fightDb: number; quietDb: number; thresholdDb: number; message: string } | { ok: false; reason: string };

export function calibrate(g: Pick<GameLane, "st" | "base" | "bleed">, fight: { startMs: number; endMs: number }, quiet: { startMs: number; endMs: number }): Calibration {
  for (const [r, what] of [
    [fight, "fight"],
    [quiet, "quiet play"],
  ] as const) {
    const len = r.endMs - r.startMs;
    if (len < 5000 || len > 15000) return { ok: false, reason: `Mark 5 to 15 seconds of ${what} (that was ${Math.round(len / 1000)} s).` };
  }
  const f = pct(g, fight.startMs, fight.endMs, 0.75);
  const q = pct(g, quiet.startMs, quiet.endMs, 0.95);
  const qTop = pct(g, quiet.startMs, quiet.endMs, 0.99);
  if (!Number.isFinite(f) || !Number.isFinite(q)) return { ok: false, reason: "There's no game sound measured there." };
  const gap = f - q;
  if (gap < 3) return { ok: false, reason: `The fight is only ${gap.toFixed(1)} dB louder than the quiet play, so they can't be told apart. Try a busier fight or a calmer stretch.` };
  const half = (f + q) / 2;
  const thresholdDb = Math.round(Math.min(30, Math.max(2, half, qTop + 2)) * 10) / 10;
  return { ok: true, fightDb: Math.round(f * 10) / 10, quietDb: Math.round(q * 10) / 10, thresholdDb, message: `Fights here are about ${Math.round(gap)} dB above quiet play. Threshold set to ${thresholdDb} dB (halfway).` };
}
