/**
 * The Export dialog's SFX Board section (only when there are approved sounds or sounds on cut footage): sound markers
 * (on by default), the optional "SFX Board" track (off until Hayden ticks it, remembered per project), the cue sheet's
 * "include ideas" box, and warnings that never block the export.
 */
import { useMemo, useState } from "react";
import type { Project } from "../../edit/model";
import { ideasNow, setExportChoice } from "../../sfxboard/actions";
import { clipState, funnyClips, sfxOf } from "../../sfxboard/engine/board";
import { cueFromIdea } from "../../sfxboard/engine/decide";
import { sfxPlan, type SfxExportOpts, type SfxPlan } from "../../sfxboard/exportPlan";
import { useSfx } from "../../sfxboard/store";
import type { SfxCue } from "../../sfxboard/types";

/** Content hashes of sounds the library can't reach now (offline folder, or gone from the library). */
export function useOffline(p: Project): ReadonlySet<string> {
  const byHash = useSfx((s) => s.byHash);
  return useMemo(() => new Set((p.sfx?.cues ?? []).filter((q) => q.soundHash && (!byHash.get(q.soundHash) || byHash.get(q.soundHash)!.offline)).map((q) => q.soundHash!)), [p.sfx, byHash]);
}

/** Pending ideas for clips still waiting for a decision (worked out live; only for the cue sheet's include box). */
export function pendingCues(p: Project): SfxCue[] {
  const out: SfxCue[] = [];
  for (const c of funnyClips(p)) if (clipState(p, c) === "needs") for (const i of ideasNow(p, c).ideas) out.push({ ...cueFromIdea(p, c, i, 0), id: `pending-${c.id}-${i.sound.id}` });
  return out;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function ExportSfx({ p, opts, setMarkers, cueSheet }: { p: Project; opts: SfxExportOpts; setMarkers: (on: boolean) => void; cueSheet: boolean }) {
  const s = sfxOf(p);
  const plan: SfxPlan = sfxPlan(p, opts);
  const [open, setOpen] = useState(false);
  const n = plan.marks.length;
  const markers = opts.markers !== false;
  const summary = cueSheet
    ? `${plural(n, "approved sound")} in the cue sheet${s.exportIdeas ? ", plus pending and rejected ideas" : ""}`
    : !markers
      ? "No sound markers"
      : `${plural(n, "sound marker")}${s.exportTrack ? " + an SFX Board track" : ""}`;
  const warnings = [
    plan.noLicence.length ? `${plural(plan.noLicence.length, "sound has", "sounds have")} no licence note.` : "",
    !cueSheet && plan.offline.length ? `${plural(plan.offline.length, "sound file is", "sound files are")} offline (will be a marker only): ${plan.offline.map((q) => q.soundName).join(", ")}.` : "",
    plan.orphans.length ? `${plural(plan.orphans.length, "approved sound is", "approved sounds are")} on footage you cut, so ${plan.orphans.length === 1 ? "it isn't" : "they aren't"} exported.` : "",
  ].filter(Boolean);
  return (
    <div className="export-sfx" data-testid="export-sfx">
      <div className="row">
        <b>SFX Board</b>
        <span className="dim grow" data-testid="export-sfx-summary">
          {summary}
        </span>
        <button className="btn small ghost" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid="export-sfx-change">
          {open ? "Done" : "Change"}
        </button>
      </div>
      {open ? (
        <div className="export-sfx-opts">
          {cueSheet ? (
            <label className="row">
              <input type="checkbox" checked={s.exportIdeas} onChange={(e) => setExportChoice({ exportIdeas: e.target.checked })} data-testid="export-sfx-ideas" /> Include pending and rejected ideas in the cue sheet
            </label>
          ) : (
            <>
              <label className="row">
                <input type="checkbox" checked={markers} onChange={(e) => setMarkers(e.target.checked)} data-testid="export-sfx-markers" /> Add sound markers
              </label>
              <label className="row">
                <input type="checkbox" checked={s.exportTrack} disabled={!markers} onChange={(e) => setExportChoice({ exportTrack: e.target.checked })} data-testid="export-sfx-track" /> Also place the sounds on an SFX track
                <span className="faint">(Premiere XML; after all your tracks)</span>
              </label>
            </>
          )}
        </div>
      ) : null}
      {warnings.length ? (
        <ul className="export-sfx-warn" data-testid="export-sfx-warn">
          {warnings.map((w) => (
            <li key={w}>⚠ {w}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
