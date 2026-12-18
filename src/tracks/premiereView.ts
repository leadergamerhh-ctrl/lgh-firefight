/**
 * 2.8: the A-numbers Premiere will show for this project's tracks and SFX lane, worked out the same way the XML
 * export orders them (default export choices; the Export dialog's own line is the final word for a custom export).
 * Memoised per project object so the timeline headers don't redo it on every redraw.
 */
import type { Project, TimelineTrack } from "../edit/model";
import { exportTracks } from "../export/xmeml";
import { mixTracks, sepChoice } from "../export/septracks/choice";
import { sfxPlan } from "../sfxboard/exportPlan";
import { premiereNumbers, sfxLaneAt } from "./sfxSlot";
import { legacyTable, tracksOf } from "./trackTable";

export interface PremiereView {
  byTrack: Map<string, number>;
  /** First and last A-number of the SFX track(s); null when the export carries none (no kept sounds, or SFX track off). */
  sfx: [number, number] | null;
}

const memo = new WeakMap<Project, PremiereView>();

export function premiereView(p: Project): PremiereView {
  const hit = memo.get(p);
  if (hit) return hit;
  const choice = sepChoice(p);
  const all: TimelineTrack[] = p.tracks ? tracksOf(p) : legacyTable(p.media);
  const exclude = choice.mix ? [] : mixTracks(p, all).map((t) => t.id);
  const sfxOpts = { markers: true, track: choice.sfxTrack, layout: choice.sfxLayout };
  const sx = sfxPlan(p, sfxOpts);
  const on = exportTracks(p, { exclude, sfx: sfxOpts }).on;
  const v = premiereNumbers(all, on, sx.tracks, sfxLaneAt(p));
  memo.set(p, v);
  return v;
}

/** "A2" or "A2–A3". */
export const rangeLabel = (r: readonly [number, number]) => (r[0] === r[1] ? `A${r[0]}` : `A${r[0]}–A${r[1]}`);
