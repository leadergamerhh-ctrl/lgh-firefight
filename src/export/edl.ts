/** CMX3600 EDL: one event per clip on V, A (Game) and A2 (Mic), with the clip name as a comment. */
import { LABEL_DEFAULT } from "../core/types";
import { timecode, type Project } from "../edit/model";
import { events, roleTrack } from "./common";
import { sfxPlan, type SfxExportOpts } from "../sfxboard/exportPlan";
import { CATEGORY_NAME } from "../sfxboard/types";
import { dropText, musicOut } from "../musicboard/exportPlan";

export function toEdl(p: Project, title = p.name || "Eclipse Slash rough cut", sfx?: SfxExportOpts): string {
  const ev = events(p);
  // SFX Board: a `* SFX:` comment at each approved sound's record time, under the clip it sits on. Events unchanged.
  const marks = sfx?.markers === false ? [] : sfxPlan(p, { ...sfx, track: false }).marks;
  const lines = [`TITLE: ${title.replace(/[^\x20-\x7e]/g, "").slice(0, 70)}`, "FCM: NON-DROP FRAME", ""];
  const sfxLine = (m: (typeof marks)[number]) => `* SFX: ${timecode(m.at.seqF, p.seq.fps)} ${m.cue.soundName ?? "sound"} - ${m.cue.category ? CATEGORY_NAME[m.cue.category] : "Sound"} - ${m.cue.gainDb > 0 ? "+" : ""}${m.cue.gainDb} dB - ${m.cue.soundPath ?? ""}`;
  let n = 0;
  const reel = (k: string) => `AX`.padEnd(8) + k;
  void reel;
  for (const e of ev) {
    const src = (f: number) => timecode(f, e.media.fps);
    const rec = (f: number) => timecode(f, p.seq.fps);
    const chans: [string, boolean][] = [
      ["V", true],
      ["A", roleTrack(e.media, "game") !== null],
      ["A2", roleTrack(e.media, "mic") !== null],
    ];
    for (const [ch, ok] of chans) {
      if (!ok) continue;
      n++;
      lines.push(`${String(n).padStart(3, "0")}  AX       ${ch.padEnd(5)} C        ${src(e.clip.inF)} ${src(e.clip.outF)} ${rec(e.start)} ${rec(e.end)}`);
      lines.push(`* FROM CLIP NAME: ${e.media.name}`);
      lines.push(`* COMMENT: ${LABEL_DEFAULT[e.clip.label].name}${e.clip.reaction ? " REACTION" : ""}${e.clip.note ? ` - ${e.clip.note.replace(/\s+/g, " ")}` : ""}`);
      lines.push("");
    }
    const here = marks.filter((m) => m.at.clip?.id === e.clip.id);
    for (const m of here) lines.push(sfxLine(m));
    if (here.length) lines.push("");
  }
  // Free sounds on a gap (2.6): no clip to sit under, so they follow the last event.
  const loose = marks.filter((m) => !m.at.clip);
  for (const m of loose) lines.push(sfxLine(m));
  if (loose.length) lines.push("");
  // Music Board: where each kept song starts and ends, and its file (an EDL can't carry the music track itself).
  const ascii = (t: string) => t.replace(/[^\x20-\x7e]/g, "?");
  const music = musicOut(p);
  for (const m of music) lines.push(`* MUSIC: ${timecode(m.startF, p.seq.fps)} ${timecode(m.endF, p.seq.fps)} ${ascii([m.cue.songName, m.style, dropText(p, m), m.file?.path ?? ""].filter(Boolean).join(" - "))}`);
  if (music.length) lines.push("");
  return lines.join("\r\n");
}
