/** Markers CSV: recording, start_tc, end_tc, label, intensity, tags, note — one row per clip on the timeline. */
import { LABEL_INFO } from "../core/types";
import type { Project } from "../edit/model";
import { events, srcTc } from "./common";

const cell = (s: string | number) => {
  const v = String(s);
  // Formula-looking text is prefixed so spreadsheets never run it.
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function toCsv(p: Project): string {
  const tagName = new Map(p.tags.map((t) => [t.id, t.name]));
  const rows = [["recording", "start_tc", "end_tc", "label", "intensity", "tags", "note"]];
  for (const e of events(p))
    rows.push([e.media.name, srcTc(e.clip.inF, e.media), srcTc(e.clip.outF, e.media), LABEL_INFO[e.clip.label].name + (e.clip.reaction ? " ★" : ""), String(p.segments[e.media.key]?.find((s) => s.id === e.clip.segId)?.intensity ?? 0), e.clip.tags.map((t) => tagName.get(t) ?? `Tag ${t}`).join("; "), e.clip.note]);
  return "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
