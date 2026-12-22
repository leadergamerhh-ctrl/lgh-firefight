/** Markers CSV: recording, start_tc, end_tc, label, intensity, tags, note — one row per clip on the timeline. */
import { LABEL_DEFAULT } from "../core/types";
import { fpsValue, timecode, type Project } from "../edit/model";
import { isFree, srcFrameAt } from "../sfxboard/engine/board";
import { events, srcTc } from "./common";
import { sfxPlan, type SfxExportOpts } from "../sfxboard/exportPlan";
import { CATEGORY_NAME } from "../sfxboard/types";
import { dropText, elimRows, musicOut } from "../musicboard/exportPlan";
import { srcFrameOf } from "../musicboard/elims/ops";

export const cell = (s: string | number) => {
  const v = String(s);
  // Formula-looking text is prefixed so spreadsheets never run it.
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function toCsv(p: Project, sfx?: SfxExportOpts): string {
  const tagName = new Map(p.tags.map((t) => [t.id, t.name]));
  const rows = [["recording", "start_tc", "end_tc", "label", "intensity", "tags", "note"]];
  for (const e of events(p))
    rows.push([e.media.name, srcTc(e.clip.inF, e.media), srcTc(e.clip.outF, e.media), LABEL_DEFAULT[e.clip.label].name + (e.clip.reaction ? " ★" : ""), String(p.segments[e.media.key]?.find((s) => s.id === e.clip.segId)?.intensity ?? 0), e.clip.tags.map((t) => tagName.get(t) ?? `Tag ${t}`).join("; "), e.clip.note]);
  // SFX Board: one row per approved sound (label SFX, tags = category, note = sound · gain · file).
  for (const m of sfx?.markers === false ? [] : sfxPlan(p, { ...sfx, track: false }).marks) {
    const q = m.cue;
    const note = `${q.soundName ?? "sound"} · ${q.gainDb > 0 ? "+" : ""}${q.gainDb} dB · ${q.soundPath ?? ""}`;
    const cat = q.category ? CATEGORY_NAME[q.category] : "";
    const media = m.at.media;
    if (!media) {
      // A free sound on a gap (2.6): no recording under it, so its row is in timeline time.
      rows.push(["Timeline", timecode(m.startF, p.seq.fps), timecode(m.endF, p.seq.fps), "SFX", "", cat, note]);
      continue;
    }
    // On footage: the recording frame under it (for a free sound that is the footage it sits over now).
    const at = isFree(q) ? (srcFrameAt(p, m.at.seqF)?.srcF ?? q.srcF) : q.srcF;
    const len = Math.round((((q.soundEndMs ?? q.durMs) - q.soundStartMs) / 1000) * fpsValue(media.fps));
    rows.push([media.name, srcTc(at, media), srcTc(at + len, media), "SFX", "", cat, note]);
  }
  // Music Board: one row per kept song (timeline time), then the elims Hayden confirmed (recording time).
  const music = musicOut(p);
  for (const m of music) rows.push(["Timeline", timecode(m.startF, p.seq.fps), timecode(m.endF, p.seq.fps), "Music", "", m.style, [m.cue.songName, dropText(p, m), m.file?.path ?? ""].filter(Boolean).join(" · ")]);
  if (music.length)
    for (const e of elimRows(p)) {
      const media = p.media.find((x) => x.key === e.elim.mediaKey)!;
      const at = srcTc(srcFrameOf(media, e.elim.srcMs), media);
      rows.push([media.name, at, at, "Elim", "", e.elim.hero ? "Drop here" : "", `at ${timecode(e.seqF, p.seq.fps)} on the timeline`]);
    }
  return "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
