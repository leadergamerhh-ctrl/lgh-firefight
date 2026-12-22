/**
 * Music cue sheet (`_music_cues.csv` + `.md`) and the credits to paste under the video (`_music_credits.txt`).
 * Kept songs only. Files are named where they are; nothing is copied. The licence is what Hayden wrote down: a song
 * without one is listed under "Check before upload", never called safe.
 */
import { f2ms, timecode, type Project } from "../edit/model";
import { dropText, musicOut, tenths, type MusicOut } from "../musicboard/exportPlan";
import { livePieces } from "../musicboard/track";
import { LICENCE_NAME, type Licence } from "../musicboard/types";
import { cell } from "./csv";

/** What the music library knows about a song now. */
export interface SongNote {
  licence: Licence;
  credit: string;
}
export type SongNotes = ReadonlyMap<string, SongNote>;

export const MUSIC_CUE_COLUMNS = ["Song", "Song file", "Licence", "Credit line", "In the song", "In the edit", "Style", "Drop", "Elims on a hit", "Pieces"] as const;
type Row = Record<(typeof MUSIC_CUE_COLUMNS)[number], string>;

const NONE: SongNote = { licence: "", credit: "" };
const noteOf = (s: SongNotes, x: MusicOut) => s.get(x.cue.songHash) ?? NONE;

export function musicRows(p: Project, songs: SongNotes): Row[] {
  return musicOut(p).map((x) => {
    const s = noteOf(songs, x);
    const tc = (f: number) => timecode(f, p.seq.fps);
    const pieces = livePieces(p, x.cue.id);
    return {
      Song: x.cue.songName,
      "Song file": x.file?.path ?? "",
      Licence: LICENCE_NAME[s.licence],
      "Credit line": s.credit,
      // A spliced song plays several stretches: each one is listed.
      "In the song": pieces.map((q) => `${tenths(f2ms(q.songInF, p.seq.fps))}–${tenths(f2ms(q.songInF + q.lenF, p.seq.fps))}`).join("; "),
      "In the edit": `${tc(x.startF)}–${tc(x.endF)}`,
      Style: x.style,
      Drop: dropText(p, x),
      "Elims on a hit": x.hitsF.length ? `${x.hitsF.length}: ${x.hitsF.map((f) => tenths(f2ms(f, p.seq.fps))).join(", ")}` : "",
      Pieces: String(pieces.length),
    };
  });
}

export function musicCuesCsv(p: Project, songs: SongNotes): string {
  const rows = musicRows(p, songs);
  return "\ufeff" + [MUSIC_CUE_COLUMNS.map(cell).join(","), ...rows.map((r) => MUSIC_CUE_COLUMNS.map((c) => cell(r[c])).join(","))].join("\r\n") + "\r\n";
}

const md = (s: string) => s.replace(/\|/g, "\\|").replace(/\s*[\r\n]+\s*/g, " ");

export function musicCuesMd(p: Project, songs: SongNotes): string {
  const rows = musicRows(p, songs);
  return [
    `# Music cue sheet: ${md(p.name || "Eclipse Slash rough cut")}`,
    "",
    `${rows.length} kept song${rows.length === 1 ? "" : "s"}. Made by Music Board in Eclipse Slash. The songs are listed where they are on this PC; nothing was copied.`,
    "",
    `| ${MUSIC_CUE_COLUMNS.join(" | ")} |`,
    `| ${MUSIC_CUE_COLUMNS.map(() => "---").join(" | ")} |`,
    ...rows.map((r) => `| ${MUSIC_CUE_COLUMNS.map((c) => md(r[c])).join(" | ")} |`),
    "",
  ].join("\n");
}

/** Kept songs, each once, in timeline order. */
function keptSongs(p: Project, songs: SongNotes) {
  const seen = new Set<string>();
  return musicOut(p).flatMap((x) => {
    if (seen.has(x.cue.songHash)) return [];
    seen.add(x.cue.songHash);
    return [{ name: x.cue.songName, file: x.file?.path ?? "", ...noteOf(songs, x) }];
  });
}

/** Kept songs whose licence Hayden hasn't filled in. */
export const unknownSongs = (p: Project, songs: SongNotes) => keptSongs(p, songs).filter((s) => !s.licence);

/** Ready to paste into the YouTube description. */
export function musicCredits(p: Project, songs: SongNotes): string {
  const all = keptSongs(p, songs);
  const credit = all.filter((s) => s.licence !== "" && (s.credit || s.licence === "credit"));
  const check = all.filter((s) => !s.licence);
  const out: string[] = [];
  if (credit.length) out.push("Music:", ...credit.map((s) => s.credit || `${s.name} (needs a credit line: add it in Settings → Music Board)`));
  if (check.length) {
    if (out.length) out.push("");
    out.push("Check before upload (no licence noted, so these may get a copyright claim):", ...check.map((s) => `${s.name}${s.credit ? ` · ${s.credit}` : ""}${s.file ? ` · ${s.file}` : ""}`));
  }
  if (!out.length) out.push("No credits needed: every kept song is marked Safe for YouTube.");
  return out.join("\r\n") + "\r\n";
}
