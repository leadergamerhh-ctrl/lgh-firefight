/**
 * Cinematic Open → Slot inspector → Sound (§B10): SFX Board's ideas for the selected slot's sound points, as the same
 * kind of cards as the SFX Board panel: hear it alone or in place, ✓ approve, ✗ turn down (with a reason), Leave it
 * clean; an approved sound gets level and nudge controls and can be taken back. Everything starts Pending.
 */
import { useState } from "react";
import { backend } from "../../backend";
import { INTRO_CUE_NAME } from "../../cinematic/sound";
import { approveIntroIdea, leaveIntroClean, nudgeIntroCue, rejectIntroIdea, setIntroCueGain, undoIntroDecision, useIntroSound, type PointView } from "../../cinematic/soundActions";
import { previewApi } from "../../cinematic/store";
import type { Idea } from "../../sfxboard/engine/suggest";
import { previewSound, stopPreview, togglePreview, usePreview } from "../../sfxboard/preview";
import { addFolder, sfxAvailable } from "../../sfxboard/store";
import { CATEGORY_NAME, REJECT_REASON, type RejectReason } from "../../sfxboard/types";
import { fpsValue } from "../../edit/model";
import { useApp } from "../../state/store";
import { tc } from "./SlotInspector";

/** Plays the intro from just before the point and the sound on it. */
function inPlace(at: number, id: string, gainDb: number, startMs: number, leadMs: number) {
  stopPreview();
  previewApi.seek(Math.max(0, at - 1500));
  previewApi.toggle();
  window.setTimeout(() => previewSound(id, { gainDb, startMs, maxMs: 6000 }), Math.max(0, Math.min(1500, at) - leadMs));
}

function IdeaCard({ v, idea }: { v: PointView; idea: Idea }) {
  const playing = usePreview((s) => s.playing);
  const [why, setWhy] = useState(false);
  const lead = Math.max(0, idea.sound.attackMs - idea.sound.headMs);
  return (
    <li className="cine-sfx-idea" data-testid="cine-sfx-idea">
      <div className="row">
        <button className="btn small ghost" onClick={() => togglePreview(idea.sound.id, { gainDb: idea.gainDb, startMs: idea.soundStartMs, maxMs: 8000 })} aria-label={playing === idea.sound.id ? "Stop" : `Hear ${idea.sound.name}`}>
          {playing === idea.sound.id ? "■" : "▶"}
        </button>
        <span className="grow ellipsis" title={idea.sound.path}>
          {idea.sound.name} <span className="faint">· {CATEGORY_NAME[idea.sound.category]}</span>
        </span>
        <button className="btn small ghost" onClick={() => inPlace(v.point.atMs, idea.sound.id, idea.gainDb, idea.soundStartMs, lead)} title="Play the intro here with this sound">
          In place
        </button>
      </div>
      <p className="faint small">{idea.why}</p>
      <div className="row">
        <button className="btn small primary" onClick={() => approveIntroIdea(v.point, idea)} data-testid="cine-sfx-approve">
          ✓ Approve
        </button>
        {why ? (
          <span className="row">
            {(Object.keys(REJECT_REASON) as RejectReason[]).map((r) => (
              <button key={r} className="btn small ghost" onClick={() => rejectIntroIdea(v.point, idea, r)} data-testid={`cine-sfx-reject-${r}`}>
                {REJECT_REASON[r]}
              </button>
            ))}
          </span>
        ) : (
          <button className="btn small ghost" onClick={() => setWhy(true)} data-testid="cine-sfx-reject">
            ✗ Not this
          </button>
        )}
      </div>
    </li>
  );
}

function PointCard({ v }: { v: PointView }) {
  const fps = useApp((s) => fpsValue(s.h?.present.seq.fps ?? [60, 1]));
  const frame = Math.round(1000 / fps);
  const q = v.decided;
  return (
    <div className={`cine-sfx-point ${q ? `is-${q.status}` : "is-pending"}`} data-testid="cine-sfx-point">
      <h4 className="cine-sfx-h">
        <i className="cine-diamond" aria-hidden /> {INTRO_CUE_NAME[v.point.kind]} <span className="faint mono">{tc(v.point.atMs)}</span> <span className="faint">· {q ? (q.status === "clean" ? "Left clean" : "Approved") : "Pending"}</span>
      </h4>
      <p className="faint small">{v.point.evidence}</p>
      {q?.status === "approved" && q.soundId ? (
        <div className="cine-sfx-approved">
          <div className="row">
            <button className="btn small ghost" onClick={() => togglePreview(q.soundId!, { gainDb: q.gainDb, startMs: q.soundStartMs, maxMs: 8000 })} aria-label={`Hear ${q.soundName}`}>
              ▶
            </button>
            <span className="grow ellipsis">{q.soundName}</span>
          </div>
          <div className="row small">
            <span className="dim">Level</span>
            <button className="btn small ghost" onClick={() => setIntroCueGain(q.id, q.gainDb - 1)} aria-label="Quieter">−</button>
            <span className="mono">{q.gainDb > 0 ? "+" : ""}{q.gainDb} dB</span>
            <button className="btn small ghost" onClick={() => setIntroCueGain(q.id, q.gainDb + 1)} aria-label="Louder">+</button>
            <span className="dim">Nudge</span>
            <button className="btn small ghost" onClick={() => nudgeIntroCue(q.id, -frame)} aria-label="One frame earlier">◀</button>
            <button className="btn small ghost" onClick={() => nudgeIntroCue(q.id, frame)} aria-label="One frame later">▶</button>
          </div>
          <button className="btn small ghost" onClick={() => undoIntroDecision(q.id)} data-testid="cine-sfx-undo">
            Replace…
          </button>
        </div>
      ) : q?.status === "clean" ? (
        <button className="btn small ghost" onClick={() => undoIntroDecision(q.id)}>
          Show ideas again
        </button>
      ) : (
        <>
          {v.ideas.length ? (
            <ul className="cine-sfx-ideas">
              {v.ideas.map((i) => (
                <IdeaCard key={i.sound.id} v={v} idea={i} />
              ))}
            </ul>
          ) : (
            <p className="faint small">No sound in your library fits this one.</p>
          )}
          <button className="btn small ghost" onClick={() => leaveIntroClean(v.point)} data-testid="cine-sfx-clean">
            Leave it clean
          </button>
        </>
      )}
    </div>
  );
}

export function IntroSoundCards({ slotId }: { slotId: string }) {
  const { views, library } = useIntroSound();
  const mine = views.filter((v) => v.point.slotId === slotId);
  if (!mine.length) return null;
  if (!library)
    return (
      <div className="cine-sfx" data-testid="cine-sfx">
        <h3 className="sub">Sound</h3>
        <p className="faint small" data-testid="cine-sfx-nolib">
          Point SFX Board at your sound folder to get intro sound ideas.
        </p>
        {sfxAvailable() ? (
          <button
            className="btn small"
            onClick={async () => {
              const p = await backend.pickFolder();
              if (p) await addFolder(p, true, "");
            }}
            data-testid="cine-sfx-folder"
          >
            Choose folder
          </button>
        ) : null}
      </div>
    );
  return (
    <div className="cine-sfx" data-testid="cine-sfx">
      <h3 className="sub">Sound</h3>
      {mine.map((v) => (
        <PointCard key={v.point.key} v={v} />
      ))}
    </div>
  );
}

/** Diamonds on the intro strip: one per sound point (gold when approved, hollow while pending, faint when clean). */
export function IntroSoundDiamonds({ x, onPick }: { x: (ms: number) => number; onPick: (slotId: string | null, ms: number) => void }) {
  const { views, library } = useIntroSound();
  // Always there (an empty row keeps the strip's layout the same).
  return (
    <div className="cine-sfx-row" aria-label="Sound ideas">
      {(library ? views : []).map((v) => {
        const st = v.decided?.status ?? "pending";
        if (st === "pending" && !v.ideas.length) return null;
        return (
          <button key={v.point.key} className={`cine-sfx-dia is-${st}`} style={{ left: x(v.point.atMs) }} onClick={() => onPick(v.point.slotId, v.point.atMs)} title={`${INTRO_CUE_NAME[v.point.kind]} · ${st === "pending" ? `${v.ideas.length} ideas` : st === "clean" ? "left clean" : v.decided?.soundName}`} data-testid="cine-sfx-dia" data-state={st} />
        );
      })}
    </div>
  );
}
