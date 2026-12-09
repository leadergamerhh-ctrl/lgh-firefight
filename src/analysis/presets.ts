/** Presets and settings (§6.6). */
import type { AnalysisSettings, PresetId } from "../core/types";

export const DEFAULT_SETTINGS: AnalysisSettings = {
  preset: "fps",
  sensitivity: "medium",
  calibratedDb: null,
  hitsPerSec: 1.5,
  mergeMs: 8000,
  minSegmentMs: 1000,
  fightLeadMs: 2000,
  fightTailMs: 2500,
  deadAirAfterMs: 4000,
  useMotion: true,
  bleedGuard: true,
  quietAfterFightDowntimeMs: 0,
  quietPolicy: "keep",
  unsurePolicy: "leave",
  skipShortMs: 0,
  targetRuntimeMs: 12 * 60_000,
};

export const PRESETS: Record<Exclude<PresetId, "custom">, { name: string; blurb: string; apply: Partial<AnalysisSettings> }> = {
  fps: { name: "FPS", blurb: "Tight fights, quick merges. The default.", apply: { sensitivity: "medium", mergeMs: 8000, quietAfterFightDowntimeMs: 0, quietPolicy: "keep", fightTailMs: 2500 } },
  "battle-royale": {
    name: "Battle royale",
    blurb: "Longer fights (12 s merge); the quiet run after a fight with no talking (over 20 s) becomes downtime.",
    apply: { sensitivity: "medium", mergeMs: 12000, quietAfterFightDowntimeMs: 20000, quietPolicy: "leave", fightTailMs: 3000 },
  },
  chill: { name: "Chill", blurb: "Talk-first sessions: keeps quiet play, gentler on fights.", apply: { sensitivity: "low", mergeMs: 8000, quietAfterFightDowntimeMs: 0, quietPolicy: "keep", deadAirAfterMs: 6000 } },
};

export function applyPreset(s: AnalysisSettings, id: PresetId): AnalysisSettings {
  if (id === "custom") return { ...s, preset: "custom" };
  return { ...s, ...PRESETS[id].apply, preset: id };
}

/** The threshold actually used: the calibrated one, or the sensitivity level. */
export function thresholdDb(s: AnalysisSettings): number {
  return s.calibratedDb ?? { low: 12, medium: 9, high: 6 }[s.sensitivity];
}
