/**
 * The words on a song card, only from what was measured or what Hayden marked. The honesty rule lives here: the
 * finder's and the guess's marks are always "possible elims". Pure.
 */
import { MOOD_NAME, STYLE_NAME, type Song, type SyncStyle } from "../types";
import type { RangeContext } from "./context";
import type { FitCard } from "./fit";
import type { SyncResult } from "./sync";
import { elimCount, type RankedVibe } from "./vibe";

export const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
const secs = (f: number, fps: number) => {
  const s = Math.max(1, Math.round(f / fps));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

interface SyncElimRef {
  id: string;
  confirmed: boolean;
}

export interface SyncLineIn {
  sync: SyncResult;
  style: SyncStyle;
  /** The elims it was lined up with, in timeline order. */
  elims: readonly SyncElimRef[];
  guarded: boolean;
  /** The beat can't be trusted. */
  unsure: boolean;
  fps: number;
}

/** "Drop on your 3rd elim · 4 of 4 elims on a hit · Natural" */
export function syncLine(x: SyncLineIn): string {
  const { sync, elims } = x;
  const out: string[] = [];
  const all = elims.length > 0 && elims.every((e) => e.confirmed);
  if (x.style === "soft") {
    out.push(x.guarded ? "No drop: this clip is protected" : x.unsure ? "Beat not sure, so it's lined up softly" : "Starts and ends on a phrase");
  } else if (!elims.length) out.push("Synced to the beat only");
  else {
    const k = sync.dropOn ? elims.findIndex((e) => e.id === sync.dropOn) : -1;
    if (k >= 0) out.push(elims[k]!.confirmed ? (elims.length === 1 ? "Drop on your elim" : `Drop on your ${ordinal(k + 1)} elim`) : elims.length === 1 ? "Drop on a possible elim" : `Drop on the ${ordinal(k + 1)} possible elim`);
    out.push(`${sync.onHit} of ${sync.total} ${all ? "elim" : "possible elim"}${sync.total === 1 ? "" : "s"} on a hit`);
  }
  if (sync.shortF > x.fps / 2) out.push(`song ends ${secs(sync.shortF, x.fps)} before the clip`);
  out.push(STYLE_NAME[x.style]);
  return out.join(" · ");
}

/** "3 elims · Hype · 150 BPM · you kept it before" */
export function whyLine(s: Pick<Song, "bpm" | "unsure" | "favourite">, fit: Pick<FitCard, "mood" | "note" | "parts">, vibe: RankedVibe): string {
  const w = vibe.why[0] ?? "";
  return [w.charAt(0).toUpperCase() + w.slice(1), MOOD_NAME[fit.mood], s.unsure || s.bpm <= 0 ? "" : `${Math.round(s.bpm)} BPM`, fit.note ?? (s.favourite ? "a favourite" : "")].filter(Boolean).join(" · ");
}

/** The fit meter's tooltip: every number that went into the score. */
export function breakdown(s: Pick<Song, "moods" | "bpm" | "unsure">, fit: FitCard, c: RangeContext): string {
  const p = fit.parts;
  const elims = c.confirmed + c.possible;
  return [
    `Fit ${fit.score} of 100`,
    `Matches: ${[elims ? elimCount(c) : "", c.intensity ? `fight intensity ${c.intensity} of 5` : ""].filter(Boolean).join(", ") || "this moment"}`,
    s.moods.map((m) => MOOD_NAME[m]).join(" + "),
    s.unsure ? "beat not sure" : `${Math.round(s.bpm)} BPM`,
    `mood ${p.mood}, tempo ${p.tempo}, energy ${p.energy}, sync ${p.sync}`,
    p.taste ? (fit.note ?? `your taste ${p.taste > 0 ? "+" : ""}${p.taste}`) : "",
    p.used <= -40 ? "already in this video" : p.used < 0 ? "same artist or folder close by" : "not used yet",
    p.vocals ? "singing while you talk" : "",
    c.transcribed ? "" : "no words yet, so matched without them",
  ]
    .filter(Boolean)
    .join(" · ");
}
