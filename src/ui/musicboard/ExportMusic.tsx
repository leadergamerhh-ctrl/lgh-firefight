/**
 * The Export dialog's Music row (only with kept music): song clips or one rendered WAV, what goes along, and the
 * licence warning, which never blocks. A song whose file is offline stops the export and offers one without music.
 */
import { edit } from "../../state/store";
import type { Project } from "../../edit/model";
import { unknownSongs } from "../../export/musicCueSheet";
import { withMusic, musicOf } from "../../musicboard/elims/ops";
import { musicOut, wavSpan, type MusicAs } from "../../musicboard/exportPlan";
import { songNotes } from "../../musicboard/exportRun";
import { useMusicLib } from "../../musicboard/library/store";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function ExportMusic({ p, kind }: { p: Project; kind: "xml" | "other" }) {
  // Licences can change while the dialog is open.
  useMusicLib((s) => s.byHash);
  const out = musicOut(p);
  if (!out.length) return null;
  const as: MusicAs = musicOf(p).exportAs === "wav" && wavSpan(p) ? "wav" : "clips";
  const set = (v: MusicAs) => edit((q) => withMusic(q, (m) => ({ ...m, exportAs: v })), "Export music choice");
  const unknown = unknownSongs(p, songNotes(p));
  return (
    <div className="export-sfx" data-testid="export-music-row">
      <div className="row">
        <b>Music</b>
        <span className="dim grow" data-testid="export-music-summary">
          {plural(out.length, "kept song")} + a marker for each
        </span>
      </div>
      {kind === "xml" ? (
        <div className="sep-modes" role="radiogroup" aria-label="How the music goes to Premiere">
          <label className={`sep-mode ${as === "clips" ? "on" : ""}`}>
            <input type="radio" name="music-as" checked={as === "clips"} onChange={() => set("clips")} data-testid="export-music-clips" />
            <span>
              <b>Song clips</b> <span className="dim">(you can still move and trim them)</span>
              <span className="faint block">Your own song files on the Music track, frame for frame. The marker says how to duck them in Premiere.</span>
            </span>
          </label>
          <label className={`sep-mode ${as === "wav" ? "on" : ""}`}>
            <input type="radio" name="music-as" checked={as === "wav"} onChange={() => set("wav")} data-testid="export-music-wav" />
            <span>
              <b>One rendered WAV</b> <span className="dim">(exactly what you heard)</span>
              <span className="faint block">Splices, fades and the dips under your voice are already in it.</span>
            </span>
          </label>
        </div>
      ) : null}
      {unknown.length ? (
        <ul className="export-sfx-warn" data-testid="export-music-warn">
          <li>
            ⚠ Check before you upload: {plural(unknown.length, "song has", "songs have")} no licence noted ({unknown.map((s) => s.name).join(", ")}).
          </li>
        </ul>
      ) : null}
    </div>
  );
}
