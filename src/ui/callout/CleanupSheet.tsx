/**
 * Clean up (Ctrl+Shift+C): pauses and fillers out in one undo step, previewed first (struck through in the text),
 * every piece AUTO-tagged and kept in the Cut pile. Fights and game action are never touched. Review each walks
 * through the pieces one by one: Enter remove, Backspace keep, Tab next, Esc stop.
 */
import { useEffect } from "react";
import type { SeqWord, SoftFiller } from "../../callout/core";
import { useApp } from "../../state/store";
import { usePlay } from "../../state/playhead";
import * as C from "../../state/callout";
import { useCustom } from "../../settings/store";

const SOFT: { id: SoftFiller; name: string }[] = [
  { id: "like", name: "like" },
  { id: "youKnow", name: "you know" },
  { id: "iMean", name: "I mean" },
  { id: "so", name: "so" },
  { id: "basically", name: "basically" },
];

export function CleanupSheet({ sw }: { sw: SeqWord[] }) {
  const c = C.useCallout((s) => s.cleanup)!;
  const sel = useApp((s) => s.sel);
  const p = useApp((s) => s.h?.present);
  const fillers = useCustom((s) => s.c.fillers);
  const presets = useCustom((s) => s.c.cleanup);
  // A new plan whenever the timeline changes under the sheet.
  useEffect(() => C.replan(), [p?.seq, sw]);
  const o = c.opts;
  const plan = c.plan;
  const rev = c.review;

  // Review each keys (capture: they win over the editor's own Enter / Backspace / Tab).
  useEffect(() => {
    if (!rev) return;
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.("input, select, textarea")) return;
      const map: Record<string, () => void> = { Enter: () => C.reviewAnswer(true), Backspace: () => C.reviewAnswer(false), Tab: () => (e.shiftKey ? C.reviewBack() : C.reviewAnswer(null)), Escape: () => C.reviewStop() };
      const f = map[e.key];
      if (!f) return;
      e.preventDefault();
      e.stopPropagation();
      f();
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [rev]);

  const recordingKey = () => {
    const f = usePlay.getState().frame;
    const sw0 = sw.find((s) => s.seqEndMs >= (f / ((p?.seq.fps[0] ?? 60) / (p?.seq.fps[1] ?? 1))) * 1000) ?? sw[0];
    return sw0?.mediaKey ?? p?.media[0]?.key ?? "";
  };

  if (rev && plan) return <Review />;
  return (
    <section className="sheet cleanup" aria-label="Clean up" data-testid="cleanup-sheet">
      <header className="row">
        <h3 className="display">Clean up</h3>
        <span className="grow" />
        <button className="btn small ghost icon-btn" onClick={C.closeCleanup} aria-label="Close Clean up">
          ✕
        </button>
      </header>
      <div className="cleanup-grid">
        <label className="row">
          <input type="checkbox" checked={o.pauses} onChange={(e) => C.setCleanupOpts({ pauses: e.target.checked })} data-testid="cu-pauses" />
          <b>Pauses</b> longer than
          <input className="input tiny mono" type="number" min={0.5} max={5} step={0.1} value={(o.pauseMs / 1000).toFixed(1)} onChange={(e) => C.setCleanupOpts({ pauseMs: Math.round(Math.max(0.5, Math.min(5, Number(e.target.value) || 1)) * 1000) })} aria-label="Pause threshold in seconds" /> s
        </label>
        <div className="row seg" role="radiogroup" aria-label="What to do with pauses">
          <button className={`btn small ${o.pauseMode === "shorten" ? "on" : ""}`} role="radio" aria-checked={o.pauseMode === "shorten"} disabled={!o.pauses} onClick={() => C.setCleanupOpts({ pauseMode: "shorten" })}>
            Shorten to {(o.keepMs / 1000).toFixed(1)} s
          </button>
          <button className={`btn small ${o.pauseMode === "remove" ? "on" : ""}`} role="radio" aria-checked={o.pauseMode === "remove"} disabled={!o.pauses} onClick={() => C.setCleanupOpts({ pauseMode: "remove" })}>
            Remove
          </button>
        </div>
        <label className="row">
          <input type="checkbox" checked={o.hard} onChange={(e) => C.setCleanupOpts({ hard: e.target.checked })} data-testid="cu-hard" />
          <b>Fillers</b> um, uh, er, ah, hmm
        </label>
        <div className="row wrap soft">
          {SOFT.map((s) => (
            <label key={s.id} className={`chip toggle ${o.soft[s.id] ? "on" : ""}`}>
              <input type="checkbox" checked={o.soft[s.id]} onChange={(e) => C.setCleanupOpts({ soft: { ...o.soft, [s.id]: e.target.checked } })} />“{s.name}”
            </label>
          ))}
        </div>
        <label className="row">
          <input type="checkbox" checked={o.maybe} onChange={(e) => C.setCleanupOpts({ maybe: e.target.checked })} data-testid="cu-maybe" />
          Possible fillers <span className="faint">[uh?] short sounds with no word</span>
        </label>
        {fillers.length ? (
          <label className="row">
            <input type="checkbox" checked={!!o.extra?.length} onChange={(e) => C.setCleanupOpts({ extra: e.target.checked ? fillers : [] })} data-testid="cu-mine" />
            Your words <span className="faint">{fillers.join(", ")}</span>
          </label>
        ) : null}
        {presets.length ? (
          <label className="row">
            <span>Preset</span>
            <select
              value=""
              onChange={(e) => {
                const pr = presets.find((x) => x.id === e.target.value);
                if (pr) C.setCleanupOpts({ ...pr.opts, extra: pr.opts.extra ?? o.extra });
              }}
              data-testid="cu-preset"
            >
              <option value="">Use a preset…</option>
              {presets.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <div className="row seg" role="radiogroup" aria-label="Where">
          <button className={`btn small ${o.scope.kind === "all" ? "on" : ""}`} role="radio" aria-checked={o.scope.kind === "all"} onClick={() => C.setCleanupOpts({ scope: { kind: "all" } })}>
            Whole timeline
          </button>
          <button className={`btn small ${o.scope.kind === "clips" ? "on" : ""}`} role="radio" aria-checked={o.scope.kind === "clips"} disabled={!sel.length} onClick={() => C.setCleanupOpts({ scope: { kind: "clips", ids: sel } })}>
            Selected clips{sel.length ? ` (${sel.length})` : ""}
          </button>
          <button className={`btn small ${o.scope.kind === "media" ? "on" : ""}`} role="radio" aria-checked={o.scope.kind === "media"} onClick={() => C.setCleanupOpts({ scope: { kind: "media", key: recordingKey() } })}>
            This recording
          </button>
        </div>
      </div>
      <p className="cleanup-sum" data-testid="cleanup-summary" aria-live="polite">
        {plan ? (
          plan.removals.length ? (
            <>
              Removes <b>{plan.pauses}</b> pause{plan.pauses === 1 ? "" : "s"} and <b>{plan.fillers}</b> filler{plan.fillers === 1 ? "" : "s"}, saves <b className="mono">{C.clock(plan.savedMs)}</b>. Struck through in the text below.
            </>
          ) : (
            "Nothing to clean up with these choices."
          )
        ) : (
          "Working it out…"
        )}
        {plan && plan.protectedFight ? <span className="dim"> {plan.protectedFight} left alone in fights or game action 🔒.</span> : null}
        {plan && plan.protectedLocked ? <span className="dim"> {plan.protectedLocked} in clips you locked.</span> : null}
      </p>
      <footer className="row">
        <span className="faint">One undo step · AUTO-tagged · everything goes to the Cut pile</span>
        <span className="grow" />
        <button className="btn small" disabled={!plan?.removals.length} onClick={C.reviewStart} data-testid="cu-review">
          Review each…
        </button>
        <button className="btn small primary" disabled={!plan?.removals.length} onClick={() => C.applyPlan(false)} data-testid="cu-apply">
          Clean up{plan?.removals.length ? ` (${plan.removals.length})` : ""}
        </button>
      </footer>
    </section>
  );
}

function Review() {
  const c = C.useCallout((s) => s.cleanup)!;
  const plan = c.plan!;
  const rev = c.review!;
  const r = plan.removals[rev.i];
  const yes = Object.values(rev.answers).filter(Boolean).length;
  const done = rev.i >= plan.removals.length;
  return (
    <section className="sheet cleanup review" aria-label="Review each" data-testid="cleanup-review">
      <header className="row">
        <h3 className="display">Review each</h3>
        <span className="mono dim">
          {Math.min(rev.i + 1, plan.removals.length)} of {plan.removals.length}
        </span>
        <span className="grow" />
        <span className="chip ok">{yes} to remove</span>
      </header>
      <div className="review-bar" style={{ ["--pct" as string]: `${(rev.i / plan.removals.length) * 100}%` }} />
      {done ? (
        <p className="lead">That's all of them. {yes ? `Remove the ${yes} you said yes to?` : "You kept everything."}</p>
      ) : (
        <p className="lead" data-testid="review-what">
          <span className={`tok ${r!.kind === "pause" ? "pause" : "filler-chip"}`}>{r!.text}</span> <span className="dim">at {C.clock((r!.inF / (useApp.getState().h!.present.seq.fps[0] / useApp.getState().h!.present.seq.fps[1])) * 1000)}</span>
          {rev.answers[r!.id] !== undefined ? <span className="faint"> · you said {rev.answers[r!.id] ? "remove" : "keep"}</span> : null}
        </p>
      )}
      <div className="row wrap keys-hint">
        <span>
          <kbd>Enter</kbd> remove
        </span>
        <span>
          <kbd>⌫</kbd> keep
        </span>
        <span>
          <kbd>Tab</kbd> next
        </span>
        <span>
          <kbd>Esc</kbd> stop
        </span>
      </div>
      <footer className="row">
        {!done ? (
          <>
            <button className="btn small" onClick={() => C.reviewAnswer(false)}>
              Keep
            </button>
            <button className="btn small danger" onClick={() => C.reviewAnswer(true)} data-testid="review-remove">
              Remove
            </button>
          </>
        ) : null}
        <span className="grow" />
        <button className="btn small ghost" onClick={C.reviewStop}>
          Stop
        </button>
        <button className="btn small primary" disabled={!yes} onClick={() => C.applyPlan(true)} data-testid="review-apply">
          Remove {yes}
        </button>
      </footer>
    </section>
  );
}
