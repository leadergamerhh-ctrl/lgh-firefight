/** CMX3600 EDL: one event per clip on V, A (Game) and A2 (Mic), with the clip name as a comment. */
import { LABEL_INFO } from "../core/types";
import { timecode, type Project } from "../edit/model";
import { events, roleTrack } from "./common";

export function toEdl(p: Project, title = p.name || "Eclipse Slash rough cut"): string {
  const ev = events(p);
  const lines = [`TITLE: ${title.replace(/[^\x20-\x7e]/g, "").slice(0, 70)}`, "FCM: NON-DROP FRAME", ""];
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
      lines.push(`* COMMENT: ${LABEL_INFO[e.clip.label].name}${e.clip.reaction ? " REACTION" : ""}${e.clip.note ? ` - ${e.clip.note.replace(/\s+/g, " ")}` : ""}`);
      lines.push("");
    }
  }
  return lines.join("\r\n");
}
