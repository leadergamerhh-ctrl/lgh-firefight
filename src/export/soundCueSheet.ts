/**
 * Sound cue sheet (`<project>_sound_cues.csv` + `.md`), laid out like the LGH Sound Design Guide's log: one row per
 * sound decision, with the evidence it came from, where it sits in the recording and in the edit, the file and its
 * licence. Approved sounds only, unless Hayden ticks "Include pending and rejected ideas". Orphaned cues (their
 * footage was cut) are never listed. Sound files are named by their full path, where they are: nothing is copied.
 */
import { fpsValue, f2ms, timecode, type Project } from "../edit/model";
import { isFree, resolveCuePosition, srcFrameAt } from "../sfxboard/engine/board";
import { clock } from "../sfxboard/engine/cues";
import { CATEGORY_NAME, REJECT_REASON, type SfxCue } from "../sfxboard/types";
import { cell } from "./csv";
import { srcTc } from "./common";
import type { IntroVersion } from "../cinematic/types";
import { cueAtMs, INTRO_CUE_NAME } from "../cinematic/sound";
import { msToF } from "../cinematic/exportPlan";
import { cinematicSeqName } from "./cinematicXml";

export interface CueSheetOpts {
  /** Also list pending ideas and rejected ones (default off). */
  includeIdeas?: boolean;
  /** Pending ideas (they're worked out live, not stored): the caller passes the ones on screen. */
  pending?: SfxCue[];
  /** §B10: a Cinematic Open version whose approved intro sounds are listed after the main edit's. */
  intro?: IntroVersion;
}

export const CUE_SHEET_COLUMNS = ["Source filename", "Start–end timestamp", "Verified context", "Recommendation", "Category", "Timing & duration", "Asset / licence", "Approval status", "Sequence timecode", "Sound file"] as const;

export type CueRow = Record<(typeof CUE_SHEET_COLUMNS)[number], string> & { "Placed by"?: string };

/** 2.6 Drag Anywhere: who put each sound where it is. A column only when at least one sound was dragged or moved. */
const PLACED_NAME = { suggested: "Suggested", swipe: "Swipe", drag: "Dragged", library: "Library" } as const;
const placedBy = (q: SfxCue) => {
  const base = q.placedBy ? PLACED_NAME[q.placedBy] : q.source === "manual" ? "Library" : "Suggested";
  // A suggested sound Hayden dragged somewhere else is his placement now.
  return q.moved && base === "Suggested" ? "Dragged" : q.moved && base !== "Dragged" ? `${base} · moved` : base;
};
/** Whether the cue sheet gets a "Placed by" column (never for projects from before 2.6, nor for sounds kept where suggested). */
export const showPlacedBy = (p: Project) => (p.sfx?.cues ?? []).some((q) => q.status === "approved" && (q.moved || q.placedBy === "drag" || q.placedBy === "library" || q.placedBy === "swipe"));
/** The columns for this project (2.5.27's columns, plus "Placed by" once a sound was dragged or moved). */
export const cueColumns = (p: Project): readonly string[] => (showPlacedBy(p) ? [...CUE_SHEET_COLUMNS, "Placed by"] : CUE_SHEET_COLUMNS);

const dbText = (db: number) => `${db > 0 ? "+" : db < 0 ? "-" : ""}${Math.abs(db)} dB`;

function status(p: Project, q: SfxCue): string {
  if (q.status === "approved") {
    if (!q.override) return "Approved";
    const clip = p.seq.items.find((x) => x.kind === "clip" && x.clip.id === q.clipId);
    const tag = clip?.kind === "clip" ? p.tags.find((t) => clip.clip.tags.includes(t.id) && (p.sfx?.protectedTags ?? []).includes(t.id)) : undefined;
    return `Approved (allowed on ${tag?.name ?? "a protected clip"})`;
  }
  if (q.status === "rejected") return `Rejected${q.reason ? ` (${REJECT_REASON[q.reason]})` : ""}`;
  return "Pending";
}

/** The rows, in timeline order (rows without a place on the timeline, e.g. rejected ideas, by recording time). */
export function cueRows(p: Project, o: CueSheetOpts = {}): CueRow[] {
  const cues = (p.sfx?.cues ?? []).filter((q) => q.status === "approved" || (o.includeIdeas && q.status === "rejected"));
  const all = [...cues, ...(o.includeIdeas ? (o.pending ?? []) : [])];
  const rows: { seqF: number; srcMs: number; id: string; row: CueRow }[] = [];
  for (const q of all) {
    // Where it plays now (the same mapping the SFX lane and every exporter use; 2.6 sounds can sit at a timeline time).
    const at = resolveCuePosition(p, q);
    if (!at) continue; // orphaned: its footage was cut
    const free = isFree(q);
    const srcAt = free ? srcFrameAt(p, at.seqF)?.srcF : q.srcF;
    const m = at.media;
    const lenMs = Math.max(0, (q.soundEndMs ?? q.durMs) - q.soundStartMs);
    if (!m || !at.clip || srcAt === undefined) {
      // A sound on a gap in the timeline: no recording under it, so its times are the sequence's.
      const lenSeq = Math.round((lenMs / 1000) * fpsValue(p.seq.fps));
      rows.push({
        seqF: at.seqF,
        srcMs: 0,
        id: q.id,
        row: {
          "Source filename": "(timeline gap)",
          "Start–end timestamp": `${timecode(at.seqF, p.seq.fps)}–${timecode(at.seqF + lenSeq, p.seq.fps)}`,
          "Verified context": q.evidence,
          Recommendation: `${q.soundName ?? "(no sound)"} at ${dbText(q.gainDb)}`,
          Category: q.category ? CATEGORY_NAME[q.category] : "",
          "Timing & duration": `on a gap in the timeline · ${(lenMs / 1000).toFixed(1)} s`,
          "Asset / licence": q.licence || "no licence note",
          "Approval status": status(p, q),
          "Sequence timecode": timecode(at.seqF, p.seq.fps),
          "Sound file": q.soundPath ?? "",
          "Placed by": placedBy(q),
        },
      });
      continue;
    }
    const lenF = Math.round((lenMs / 1000) * fpsValue(m.fps));
    const cueMs = f2ms(srcAt, m.fps);
    rows.push({
      seqF: at.seqF,
      srcMs: cueMs,
      id: q.id,
      row: {
        "Source filename": m.name,
        "Start–end timestamp": `${srcTc(srcAt, m)}–${srcTc(srcAt + lenF, m)}`,
        "Verified context": q.evidence,
        Recommendation: `${q.soundName ?? "(no sound)"} at ${dbText(q.gainDb)}`,
        Category: q.category ? CATEGORY_NAME[q.category] : "",
        "Timing & duration": `hits ${clock(cueMs - f2ms(at.clip.inF, m.fps))} into the clip · ${(lenMs / 1000).toFixed(1)} s`,
        "Asset / licence": q.licence || "no licence note",
        "Approval status": status(p, q),
        "Sequence timecode": timecode(at.seqF, p.seq.fps),
        "Sound file": q.soundPath ?? "",
        "Placed by": placedBy(q),
      },
    });
  }
  const main = rows.sort((a, b) => a.seqF - b.seqF || a.srcMs - b.srcMs || (a.id < b.id ? -1 : 1)).map((r) => r.row);
  return [...main, ...(o.intro ? introRows(p, o.intro, !!o.includeIdeas) : [])];
}

/** The intro's approved sounds (and, with ideas included, the ones turned down), in intro time. Orphaned: never listed. */
export function introRows(p: Project, v: IntroVersion, includeRejected = false): CueRow[] {
  const built = v.built;
  if (!built) return [];
  const where = `${cinematicSeqName(v)}`;
  const tcAt = (ms: number) => timecode(msToF(ms, p.seq.fps), p.seq.fps);
  return (v.sound?.cues ?? [])
    .flatMap((q) => {
      if (q.status === "clean" || (q.status === "rejected" && !includeRejected)) return [];
      const at = cueAtMs(built, q);
      if (at === null) return [];
      const lenMs = Math.max(0, q.durMs - q.soundStartMs);
      return [{ at, row: {
        "Source filename": where,
        "Start–end timestamp": `${tcAt(at)}–${tcAt(at + lenMs)}`,
        "Verified context": `${INTRO_CUE_NAME[q.kind]}: ${q.evidence}`,
        Recommendation: `${q.soundName ?? "(no sound)"} at ${dbText(q.gainDb)}`,
        Category: q.category ? CATEGORY_NAME[q.category] : "",
        "Timing & duration": `hits ${clock(at)} into the intro · ${(lenMs / 1000).toFixed(1)} s`,
        "Asset / licence": q.licence || "no licence note",
        "Approval status": q.status === "approved" ? "Approved" : `Rejected${q.reason ? ` (${REJECT_REASON[q.reason]})` : ""}`,
        "Sequence timecode": tcAt(at),
        "Sound file": q.soundPath ?? "",
      } as CueRow }];
    })
    .sort((a, b) => a.at - b.at)
    .map((r) => r.row);
}

export function cueSheetCsv(p: Project, o: CueSheetOpts = {}): string {
  const rows = cueRows(p, o);
  const cols = cueColumns(p) as (keyof CueRow)[];
  return "﻿" + [cols.map(cell).join(","), ...rows.map((r) => cols.map((c) => cell(r[c] ?? "")).join(","))].join("\r\n") + "\r\n";
}

/** Only the pipe needs escaping in a table cell (Windows paths keep their single backslashes). */
const mdCell = (s: string) => s.replace(/\|/g, "\\|").replace(/\s*[\r\n]+\s*/g, " ");

export function cueSheetMd(p: Project, o: CueSheetOpts = {}): string {
  const rows = cueRows(p, o);
  const approved = rows.filter((r) => r["Approval status"].startsWith("Approved")).length;
  const cols = cueColumns(p) as (keyof CueRow)[];
  const lines = [
    `# Sound cue sheet: ${mdCell(p.name || "Eclipse Slash rough cut")}`,
    "",
    `${approved} approved sound${approved === 1 ? "" : "s"}${o.includeIdeas ? `, plus ${rows.length - approved} pending or rejected idea${rows.length - approved === 1 ? "" : "s"}` : ""}. Made by SFX Board in Eclipse Slash. The sound files are listed where they are on this PC; nothing was copied.`,
    "",
    `| ${cols.join(" | ")} |`,
    `| ${cols.map(() => "---").join(" | ")} |`,
    ...rows.map((r) => `| ${cols.map((c) => mdCell(r[c] ?? "")).join(" | ")} |`),
    "",
  ];
  return lines.join("\n");
}
