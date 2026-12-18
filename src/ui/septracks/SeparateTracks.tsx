/**
 * The Export dialog's "Separate tracks" section (Premiere XML): how the audio goes (a WAV per track, or linked to the
 * recording), the track map Premiere will get (V1, every audio track, the SFX tracks) with a switch per row and
 * mono/stereo, the Mix hint, the extra disk space and time, and how sound effects are laid out.
 */
import type { Project, TimelineTrack } from "../../edit/model";
import { channelsLabel, estimateLine, mixTracks, type SepChoice } from "../../export/septracks/choice";
import { SFX_LAYOUTS, type SfxLayout } from "../../export/septracks/sfxLayout";
import { planBytes, type WavPlan } from "../../export/septracks/wavPlan";
import type { SfxPlan } from "../../sfxboard/exportPlan";
import { closeDialog, useApp } from "../../state/store";
import { orderWithSfx, SFX_SLOT, sfxLaneAt } from "../../tracks/sfxSlot";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export interface SeparateTracksProps {
  p: Project;
  choice: SepChoice;
  setChoice: (patch: Partial<SepChoice>) => void;
  /** Every recording/own track, and those going to Premiere. */
  allTracks: TimelineTrack[];
  on: TimelineTrack[];
  setTrackOn: (t: TimelineTrack, on: boolean) => void;
  skipEmpty: boolean;
  setSkipEmpty: (v: boolean) => void;
  stereo: "stereo" | "mono";
  setStereo: (v: "stereo" | "mono") => void;
  /** The sound effects as they'd go with SFX tracks on (for the rows and the summary). */
  sfx: SfxPlan;
  /** The WAVs WAV mode would write (folder not chosen yet: only names and sizes are used). */
  plan: WavPlan;
  /** The browser edition can't write WAVs. */
  web: boolean;
}

export function SeparateTracks(x: SeparateTracksProps) {
  const { p, choice, sfx } = x;
  const wav = choice.audio === "wav" && !x.web;
  const mix = new Set(mixTracks(p, x.allTracks).map((t) => t.id));
  const sfxOn = choice.sfxTrack && sfx.tracks.length > 0;
  const kept = sfx.marks.length;
  const onTrack = sfx.marks.filter((m) => m.onTrack).length;
  const split = x.stereo === "mono";
  const lane = sfxLaneAt(p);
  const aOn = orderWithSfx(x.allTracks, x.on, sfxOn ? sfx.tracks : [], lane);
  // A-numbers as Premiere gets them: a track carrying stereo becomes two (L, R) when stereo is split.
  const twoOf = (t: TimelineTrack) => split && (sfx.tracks.includes(t) || channelsLabel(p, t) !== "mono");
  const numbers = new Map<string, string>();
  const names: string[] = ["V1"];
  let n = 0;
  for (const t of aOn) {
    if (twoOf(t)) {
      numbers.set(t.id, `A${n + 1}–A${n + 2}`);
      names.push(`A${n + 1} ${t.name} L`, `A${n + 2} ${t.name} R`);
      n += 2;
    } else {
      numbers.set(t.id, `A${n + 1}`);
      names.push(`A${n + 1} ${t.name}`);
      n += 1;
    }
  }
  const mapLine = names.join(" · ");
  // The table shows the tracks and the SFX track(s) in the order Premiere gets them (the SFX lane's place on the timeline).
  const rowsInOrder: ({ sfx: false; t: TimelineTrack; i: number } | { sfx: true; t: TimelineTrack; k: number })[] = [];
  x.allTracks.forEach((t, i) => {
    if (i === lane) sfx.tracks.forEach((st, k) => rowsInOrder.push({ sfx: true, t: st, k }));
    rowsInOrder.push({ sfx: false, t, i });
  });
  if (lane >= x.allTracks.length) sfx.tracks.forEach((st, k) => rowsInOrder.push({ sfx: true, t: st, k }));
  const sfxSummary = kept
    ? sfxOn
      ? `${plural(onTrack, "sound effect")} on ${plural(sfx.tracks.length, "SFX track")} · ${plural(kept, "marker")}${sfx.offline.length ? ` · ${sfx.offline.length} offline (marker only)` : ""}`
      : `${plural(kept, "sound effect")} as markers only (SFX tracks off)`
    : "";
  return (
    <div className="export-tracks septracks" data-testid="export-tracks">
      <b>Separate tracks</b>
      <div className="sep-modes" role="radiogroup" aria-label="Audio for Premiere">
        <label className={`sep-mode ${wav ? "on" : ""}`}>
          <input type="radio" name="sep-audio" checked={wav} disabled={x.web} onChange={() => x.setChoice({ audio: "wav" })} data-testid="export-audio-wav" />
          <span>
            <b>Separate WAV per track</b> <span className="dim">(recommended, always separate)</span>
            <span className="faint block">Each audio track of each recording becomes its own WAV next to the XML, linked to the picture in Premiere.</span>
            {x.web ? <span className="faint block">Needs the desktop app.</span> : null}
          </span>
        </label>
        {wav ? (
          <div className="sep-wav-opts">
            <span className="mono" data-testid="export-wav-estimate">
              {estimateLine(p, x.plan, planBytes(p, x.plan))}
            </span>
            <label className="row">
              <input type="checkbox" checked={choice.onlyUsed} onChange={(e) => x.setChoice({ onlyUsed: e.target.checked })} data-testid="export-only-used" /> Only the parts I used (smaller)
              <span className="faint">(with 2 s handles; off: whole tracks, so you can re-cut in Premiere)</span>
            </label>
          </div>
        ) : null}
        <label className={`sep-mode ${!wav ? "on" : ""}`}>
          <input type="radio" name="sep-audio" checked={!wav} onChange={() => x.setChoice({ audio: "link" })} data-testid="export-audio-link" />
          <span>
            <b>Link to the original recording</b> <span className="dim">(no extra files)</span>
            <span className="faint block">Use this once you've checked it imports separated on your PC: Premiere decides how to read the recording's tracks.</span>
          </span>
        </label>
      </div>

      <b>
        Audio tracks going to Premiere: {x.on.length} of {x.allTracks.length}
        {sfxOn ? ` + ${plural(sfx.tracks.length, "SFX track")}` : ""}
      </b>
      <div className="track-map-wrap">
        <table className="track-map" data-testid="export-track-map">
          <tbody>
            <tr className="fixed">
              <td />
              <td className="mono">V1</td>
              <td>Picture</td>
              <td className="faint">video</td>
            </tr>
            {rowsInOrder.map((row) => {
              if (row.sfx) {
                const t = row.t;
                return (
                  <tr key={t.id} className={sfxOn ? "" : "off"} data-testid="export-row-sfx">
                    <td>
                      <input type="checkbox" checked={sfxOn} onChange={(e) => x.setChoice({ sfxTrack: e.target.checked })} aria-label={`Send ${t.name} (all SFX tracks)`} data-testid={`export-track-sfx-${row.k}`} />
                    </td>
                    <td className="mono">{numbers.get(t.id) ?? "–"}</td>
                    <td>
                      <span className="tag-dot" style={{ background: t.colour }} /> {t.name}
                    </td>
                    <td className="faint">{split ? "2 × mono (L, R)" : "stereo"}</td>
                  </tr>
                );
              }
              const t = row.t;
              const i = row.i;
              const on = x.on.includes(t);
              return (
                <tr key={t.id} className={on ? "" : "off"}>
                  <td>
                    <input type="checkbox" checked={on} disabled={!t.include} onChange={(e) => x.setTrackOn(t, e.target.checked)} aria-label={`Send ${t.name}`} data-testid={`export-track-${i}`} />
                  </td>
                  <td className="mono">{numbers.get(t.id) ?? "–"}</td>
                  <td>
                    <span className="tag-dot" style={{ background: t.colour }} /> {t.name}
                    {mix.has(t.id) ? <span className="faint block" data-testid="export-mix-hint">The Mix track has everything mixed together. Turn it off if you only want the separate tracks.</span> : null}
                    {!t.include ? <span className="faint block">(switched off on the timeline)</span> : null}
                  </td>
                  <td className="faint">{split && channelsLabel(p, t) !== "mono" ? "2 × mono (L, R)" : channelsLabel(p, t)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <span className="dim" data-testid="export-premiere-line">
        Premiere tracks:{" "}
        <span className="mono" data-testid="export-track-map-line">
          {mapLine}
        </span>
      </span>
      {sfxOn ? (
        <span className="dim" data-testid="export-sfx-where">
          The SFX track{sfx.tracks.length === 1 ? "" : "s"} go{sfx.tracks.length === 1 ? "es" : ""} at {numbers.get(sfx.tracks[0]!.id)}
          {sfx.tracks.length > 1 ? ` … ${numbers.get(sfx.tracks[sfx.tracks.length - 1]!.id)}` : ""} in Premiere, the same place as the SFX lane on the timeline.{" "}
          <button
            className="btn small ghost"
            onClick={() => {
              closeDialog();
              useApp.setState({ selTrack: SFX_SLOT });
            }}
            data-testid="export-move-sfx"
          >
            Move the SFX lane
          </button>
        </span>
      ) : null}
      <div className="row wrap">
        <label className="row">
          <input type="checkbox" checked={x.skipEmpty} onChange={(e) => x.setSkipEmpty(e.target.checked)} data-testid="export-skip-empty" /> Skip empty tracks
        </label>
        <label className="row">
          Stereo tracks as
          <select value={x.stereo} onChange={(e) => x.setStereo(e.target.value as "stereo" | "mono")} data-testid="export-stereo">
            <option value="stereo">one stereo track</option>
            <option value="mono">two mono tracks (L, R)</option>
          </select>
        </label>
        {kept ? (
          <label className="row">
            Sound effects
            <select value={choice.sfxLayout} disabled={!choice.sfxTrack} onChange={(e) => x.setChoice({ sfxLayout: e.target.value as SfxLayout })} data-testid="export-sfx-layout">
              {SFX_LAYOUTS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      {kept ? (
        <span className="dim" data-testid="export-sfx-tracks-summary">
          {sfxSummary}
        </span>
      ) : null}
      <p className="hint" data-testid="export-names-note">
        Premiere may show its own track names (Audio 1, Audio 2…). A marker at 0:00 lists the map{wav ? ", and every WAV and audio clip name says its track" : ""}.
      </p>
    </div>
  );
}
