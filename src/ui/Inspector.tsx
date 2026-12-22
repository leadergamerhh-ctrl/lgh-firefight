/**
 * The Inspector. With clips selected: what the analysis found (in honest words), the suggestion, decisions, tags and
 * notes. With nothing selected: the Suggestions panel (suggested cuts, Auto rough cut, bulk actions with a confirm,
 * presets, the runtime meter).
 */
import { useEffect, useState } from "react";
import { PRESETS } from "../analysis/presets";
import { LABEL_INFO, type PresetId } from "../core/types";
import { f2ms, hms, type Clip, type Project } from "../edit/model";
import * as ops from "../edit/ops";
import { choosePreset, edit, openDialog, useApp } from "../state/store";
import { acceptTargets, keepLock, rejectTargets, run, setStar, toggleTag, trimToAction, moveToSafe } from "./commands";
import { openCallout, useCallout, wordIndex } from "../state/callout";
import { caption, wordsOfClip } from "../callout/core";
import { prettyKey, tagKeyText } from "../state/keys";
import { slotOf } from "../edit/tagKeys";
import { CalloutPanel } from "./callout/CalloutPanel";
import { SfxPanel } from "./sfxboard/SfxPanel";
import { MusicPanel } from "./musicboard/MusicPanel";
import { fightsWithoutMusic } from "../musicboard/swipe/commands";
import { useMusicLib } from "../musicboard/library/store";
import { waitingCount } from "../sfxboard/queue";
import { Zap } from "lucide-react";
import { Ic } from "./Icon";

export function Inspector() {
  const h = useApp((s) => s.h);
  const sel = useApp((s) => s.sel);
  const tab = useCallout((s) => s.tab);
  const p = h?.present;
  if (!p) return null;
  const clips = sel.map((id) => ops.findClip(p, id)).filter((c): c is Clip => !!c);
  return (
    <div className="panel panel-inspector" data-panel="inspector" onPointerEnter={() => useApp.setState({ hoverPanel: "inspector" })}>
      <PanelTabs tab={tab} />
      {tab === "callout" ? <CalloutPanel /> : tab === "sfx" ? <SfxPanel /> : tab === "music" ? <MusicPanel /> : <InspectorBody p={p} clips={clips} />}
    </div>
  );
}

function InspectorBody({ p, clips }: { p: Project; clips: Clip[] }) {
  return (
    <>
      <div className="panel-head">
        <h2>{clips.length ? (clips.length === 1 ? "Clip" : `${clips.length} clips`) : "Suggestions"}</h2>
        <span className="grow" />
        {clips.length ? (
          <button className="btn small ghost" onClick={() => useApp.setState({ sel: [] })} title="Deselect (Ctrl+Shift+A)">
            Done
          </button>
        ) : (
          <button className="btn small ghost" onClick={() => openDialog({ kind: "settings", tab: "analysis" })} title="Analysis settings">
            ⚙ Settings
          </button>
        )}
      </div>
      <div className="panel-body pad">{clips.length === 1 ? <ClipInfo p={p} c={clips[0]!} /> : clips.length ? <Multi p={p} clips={clips} /> : <Suggestions p={p} />}</div>
    </>
  );
}

/** Funny clips still waiting for a decision, counted once per project version (the store updates far more often). */
/** Inspector | Callout, in the same panel (Ctrl+T switches). */
function PanelTabs({ tab }: { tab: "inspector" | "callout" | "sfx" | "music" }) {
  const km = useApp((s) => s.keymap);
  const busy = useApp((s) => s.jobs.some((j) => j.kind === "transcribe" && j.status.state === "running"));
  const set = (t: "inspector" | "callout" | "sfx" | "music") => useCallout.setState({ tab: t });
  const hasSongs = useMusicLib((s) => s.songs.length > 0);
  const funny = useApp((s) => (s.h ? waitingCount(s.h.present) : 0));
  // Only once there are songs to pick from: an empty library has nothing to nag about.
  const quiet = useApp((s) => (s.h && hasSongs ? fightsWithoutMusic(s.h.present).length : 0));
  const key = km.callout[0] ? prettyKey(km.callout[0]) : "";
  return (
    <div className="panel-tabs" role="tablist" aria-label="Inspector, Callout, SFX Board or Music Board">
      <button role="tab" aria-selected={tab === "inspector"} className={`ptab ${tab === "inspector" ? "on" : ""}`} onClick={() => set("inspector")} data-testid="tab-inspector">
        Inspector
      </button>
      <button role="tab" aria-selected={tab === "callout"} className={`ptab ${tab === "callout" ? "on" : ""}`} onClick={() => set("callout")} title={key ? `Callout: the words (${key})` : "Callout: the words"} data-testid="tab-callout">
        Callout{busy ? <span className="ptab-dot" aria-label="writing down words" /> : null}
      </button>
      <button role="tab" aria-selected={tab === "sfx"} className={`ptab ${tab === "sfx" ? "on" : ""}`} onClick={() => set("sfx")} title="SFX Board: sound ideas for funny clips (G)" data-testid="tab-sfx">
        SFX Board{funny ? <span className="ptab-count mono">{funny}</span> : null}
      </button>
      <button role="tab" aria-selected={tab === "music"} className={`ptab ${tab === "music" ? "on" : ""}`} onClick={() => set("music")} title={`Music Board: songs that fit, lined up with your elims${km.musicBoard[0] ? ` (${prettyKey(km.musicBoard[0])})` : ""}`} data-testid="tab-music">
        Music{quiet ? <span className="ptab-count mono">{quiet}</span> : null}
      </button>
    </div>
  );
}

/** The words of one clip, with a jump into Callout. */
function WordsExcerpt({ c }: { c: Clip }) {
  const transcripts = useCallout((s) => s.transcripts);
  const p = useApp((s) => s.h?.present);
  const m = p?.media.find((x) => x.key === c.mediaKey);
  if (!m || !transcripts[c.mediaKey]) return null;
  const ws = wordsOfClip(c, m.fps, wordIndex(transcripts));
  const edits = p?.wordEdits ?? {};
  return (
    <div className="words-excerpt" data-testid="words-excerpt">
      <h3 className="sub">Words</h3>
      {ws.length ? (
        <>
          <p className="excerpt">“{caption(ws, edits, 40)}”</p>
          <button className="btn small ghost" onClick={() => openCallout(ws[0]!.id)} data-testid="open-in-callout">
            Open in Callout →
          </button>
        </>
      ) : (
        <p className="faint">Nobody talks in this clip.</p>
      )}
    </div>
  );
}

function ClipInfo({ p, c }: { p: Project; c: Clip }) {
  const km = useApp((s) => s.keymap);
  const info = LABEL_INFO[c.label];
  const m = p.media.find((x) => x.key === c.mediaKey);
  const seg = p.segments[c.mediaKey]?.find((s) => s.id === c.segId);
  const sug = ops.suggestion(c);
  const [note, setNote] = useState(c.note);
  useEffect(() => setNote(c.note), [c.id, c.note]);
  const saveNote = () => note !== c.note && edit((q) => ops.patchClips(q, [c.id], { note }), "Edit note");
  const customBins = p.bins.filter((b) => b.kind === "custom");
  return (
    <div className="col insp" data-testid="clip-inspector">
      <div className="row wrap">
        <span className="label-pill big" style={{ background: info.color }}>
          {info.glyph} {info.name}
        </span>
        {c.reaction ? <span className="chip" style={{ color: "var(--gold)", borderColor: "color-mix(in srgb, var(--gold) 50%, transparent)" }}>★ REACTION</span> : null}
        {c.auto ? <span className="chip auto">AUTO</span> : null}
        {c.locked ? <span className="chip ok">KEPT</span> : null}
        {c.later ? <span className="chip">LATER</span> : null}
      </div>
      <p className="dim">{info.plain}</p>
      <dl className="facts">
        <dt>Length</dt>
        <dd className="mono">{m ? hms(f2ms(c.outF - c.inF, m.fps)) : "—"}</dd>
        <dt>From</dt>
        <dd className="ellipsis" title={m?.path}>
          {m?.name} <span className="faint mono">@ {m ? hms(f2ms(c.inF, m.fps)) : ""}</span>
        </dd>
        {seg ? (
          <>
            <dt>Action</dt>
            <dd>{seg.hits ? `≈ ${seg.hits} shot-like sound${seg.hits === 1 ? "" : "s"}` : "No shot-like sounds"}{seg.booms ? `, ≈ ${seg.booms} rumble${seg.booms === 1 ? "" : "s"}` : ""}</dd>
            <dt>Intensity</dt>
            <dd aria-label={`${seg.intensity} out of 5`}>
              {"▮".repeat(seg.intensity)}
              <span className="faint">{"▯".repeat(5 - seg.intensity)}</span>
            </dd>
            <dt>Talking</dt>
            <dd>{seg.talkMs ? hms(seg.talkMs) : "None"}</dd>
            <dt>Sure?</dt>
            <dd>{seg.confidence === "high" ? "Fairly sure" : seg.confidence === "medium" ? "Somewhat sure" : "Not sure"}</dd>
          </>
        ) : (
          <>
            <dt>Made by</dt>
            <dd>You (not from the analysis)</dd>
          </>
        )}
      </dl>
      <WordsExcerpt c={c} />
      {c.unsafe ? (
        <div className="warnbox">
          ⚠ The {c.unsafe.side === "in" ? "start" : "end"} of this clip lands in the middle of {c.unsafe.reason === "word" ? "a word" : "the action"}.
          <button className="btn small" onClick={() => moveToSafe(c.id)}>
            Move to nearest safe point
          </button>
        </div>
      ) : null}
      <div className={`sugbox ${sug}`}>
        {sug === "cut" ? (
          <>
            <b>Suggestion: cut it.</b> <span className="dim">Nothing happens until you say so.</span>
          </>
        ) : sug === "keep" ? (
          <>
            <b>Suggestion: keep it.</b>
          </>
        ) : c.touched || c.locked ? (
          <span className="dim">You've decided on this clip; suggestions leave it alone.</span>
        ) : (
          <span className="dim">No suggestion. This one's your call.</span>
        )}
        {sug !== "none" ? (
          <div className="row">
            <button className="btn small primary" onClick={() => acceptTargets([c.id])}>
              Accept <kbd>Enter</kbd>
            </button>
            <button className="btn small" onClick={() => rejectTargets([c.id])}>
              Reject <kbd>⌫</kbd>
            </button>
          </div>
        ) : null}
      </div>
      <div className="row wrap">
        <button className={`btn small ${c.locked ? "on" : ""}`} onClick={() => keepLock([c.id])}>
          {c.locked ? "Unlock" : "Keep & lock"} <kbd>Ctrl+L</kbd>
        </button>
        <button className={`btn small ${c.starred ? "on" : ""}`} onClick={() => setStar([c.id])}>
          ★ Star
        </button>
        <button className="btn small" onClick={() => trimToAction([c.id])} disabled={!seg?.hits}>
          Trim to action <kbd>T</kbd>
        </button>
        <button className="btn small" onClick={() => edit((q) => ops.patchClips(q, [c.id], { later: !c.later }), c.later ? "Clear Later" : "Mark for later")}>
          {c.later ? "Not later" : "Later"}
        </button>
      </div>
      <h3 className="sub">Tags</h3>
      <div className="row wrap">
        {p.tags.map((t) => {
          const k = tagKeyText(km, slotOf(p.tags, t.id));
          return (
            <button key={t.id} className={`tag-btn ${c.tags.includes(t.id) ? "on" : ""}`} onClick={() => toggleTag(t.id, [c.id])} title={k ? `Key ${k}` : undefined} data-testid={`clip-tag-${t.id}`}>
              <span className="tag-dot" style={{ background: t.color }} />
              {t.name}
              {k ? <span className="faint mono"> {k}</span> : null}
            </button>
          );
        })}
        <button className="btn small ghost" onClick={() => openDialog({ kind: "settings", tab: "tags" })} title="Edit tags">
          Edit tags…
        </button>
      </div>
      <h3 className="sub">Note</h3>
      <textarea value={note} rows={3} placeholder="A note for this clip (exported as a marker in Premiere)…" onChange={(e) => setNote(e.target.value)} onBlur={saveNote} data-testid="clip-note" />
      {customBins.length ? (
        <div className="row wrap">
          <span className="faint">Add to bin:</span>
          {customBins.map((b) => (
            <button key={b.id} className="btn small" disabled={b.items.includes(c.id)} onClick={() => edit((q) => ({ ...q, bins: q.bins.map((x) => (x.id === b.id ? { ...x, items: [...x.items, c.id] } : x)) }), `Add to ${b.name}`)}>
              {b.name}
            </button>
          ))}
        </div>
      ) : null}
      {seg ? (
        <details>
          <summary>Show details</summary>
          <ul className="evidence">
            {seg.evidence.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
            {seg.edgeMovedMs && (seg.edgeMovedMs[0] || seg.edgeMovedMs[1]) ? <li>Edges moved to safe points by {Math.round(seg.edgeMovedMs[0])} ms / {Math.round(seg.edgeMovedMs[1])} ms.</li> : null}
            <li className="mono faint">
              frames {c.inF}–{c.outF} · segment {c.segId ?? "—"}
            </li>
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function Multi({ p, clips }: { p: Project; clips: Clip[] }) {
  const ids = clips.map((c) => c.id);
  const ms = clips.reduce((s, c) => {
    const m = p.media.find((x) => x.key === c.mediaKey);
    return s + (m ? f2ms(c.outF - c.inF, m.fps) : 0);
  }, 0);
  const fights = clips.filter((c) => c.label === "FIGHT").length;
  return (
    <div className="col insp">
      <p>
        <b>{clips.length}</b> clips · {hms(ms)}
        {fights ? <span className="dim"> · {fights} fight{fights === 1 ? "" : "s"} (protected)</span> : null}
      </p>
      <div className="row wrap">
        <button className="btn small" onClick={() => keepLock(ids)}>
          Keep & lock all
        </button>
        <button className="btn small" onClick={() => setStar(ids)}>
          ★ Star all
        </button>
        <button className="btn small" onClick={() => acceptTargets(ids)}>
          Accept suggestions
        </button>
        <button className="btn small" onClick={() => run("rippleDelete")}>
          Ripple delete
        </button>
      </div>
      <h3 className="sub">Tags</h3>
      <div className="row wrap">
        {p.tags.map((t) => (
          <button key={t.id} className={`tag-btn ${clips.every((c) => c.tags.includes(t.id)) ? "on" : ""}`} onClick={() => toggleTag(t.id, ids)}>
            <span className="tag-dot" style={{ background: t.color }} />
            {t.name}
          </button>
        ))}
      </div>
    </div>
  );
}

function Suggestions({ p }: { p: Project }) {
  const sug = ops.suggestedCuts(p);
  const plan = ops.planAuto(p);
  const runtime = ops.runtimeMs(p);
  const target = p.settings.targetRuntimeMs;
  const clips = ops.allClips(p);
  const counts = new Map<string, number>();
  for (const c of clips) counts.set(c.label, (counts.get(c.label) ?? 0) + 1);
  if (!clips.length && !p.cutPile.length)
    return (
      <div className="empty">
        <h3>Suggestions show up here</h3>
        <p>Once a recording is analysed, Eclipse Slash suggests what to cut (hatched red on the timeline). It never cuts a fight, and nothing happens until you say so.</p>
      </div>
    );
  return (
    <div className="col insp" data-testid="suggestions">
      <div className="bigstat">
        <div>
          <div className="faint small-caps">Suggested cuts</div>
          <div className="display big" data-testid="suggested-count">
            {sug.clips.length} <span className="dim">· {hms(sug.ms)}</span>
          </div>
        </div>
      </div>
      <div className="row wrap">
        <button className="btn small" onClick={() => run("nextSuggestion")}>
          Review next <kbd>Tab</kbd>
        </button>
        <button className="btn small" onClick={() => run("swipe")}>
          Swipe review <kbd>R</kbd>
        </button>
      </div>
      <button className="btn primary wide" onClick={() => run("autoRoughCut")} data-testid="auto-rough-cut" disabled={!plan.cut.length && !plan.keep.length}>
        <Ic i={Zap} /> Auto rough cut…
      </button>
      <p className="hint">Keeps fights, talk and reactions; cuts downtime and dead air. One step to undo. Your own decisions stay.</p>

      <h3 className="sub">Runtime</h3>
      <div className={`runtime wide ${runtime > target ? "over" : ""}`}>
        <span className="mono">{hms(runtime)}</span>
        <span className="runtime-bar">
          <span style={{ width: `${Math.min(100, (runtime / target) * 66.7)}%` }} />
          <i style={{ left: "66.7%" }} />
        </span>
        <span className="faint mono">target {hms(target)}</span>
      </div>
      <p className="hint">{runtime > target ? `${hms(runtime - target)} over your target.` : `${hms(target - runtime)} under your target.`}</p>

      <h3 className="sub">On the timeline</h3>
      <div className="labels-grid">
        {(Object.keys(LABEL_INFO) as (keyof typeof LABEL_INFO)[]).map((l) => (
          <div key={l} className="row">
            <span className="tag-dot" style={{ background: LABEL_INFO[l].color, borderRadius: 3 }} />
            <span className="grow">{LABEL_INFO[l].name}</span>
            <span className="mono dim">{counts.get(l) ?? 0}</span>
          </div>
        ))}
      </div>

      <h3 className="sub">Bulk actions</h3>
      <div className="col" style={{ gap: 4 }}>
        {(Object.keys(ops.BULK) as ops.BulkKind[]).map((k) => {
          const t = ops.bulkTargets(p, k);
          const ms = t.reduce((s, c) => {
            const m = p.media.find((x) => x.key === c.mediaKey);
            return s + (m ? f2ms(c.outF - c.inF, m.fps) : 0);
          }, 0);
          return (
            <button key={k} className="btn small bulk" disabled={!t.length} onClick={() => openDialog({ kind: "bulk", bulk: k, count: t.length, ms })} data-testid={`bulk-${k}`}>
              <span className="grow">{ops.BULK[k].name}</span>
              <span className="mono faint">
                {t.length} · {hms(ms)}
              </span>
            </button>
          );
        })}
      </div>
      <p className="hint">Bulk actions never touch fights, talk, reactions or clips you've decided on.</p>

      <h3 className="sub">Preset</h3>
      <div className="presets" role="radiogroup" aria-label="Preset">
        {(Object.keys(PRESETS) as Exclude<PresetId, "custom">[]).map((id) => (
          <button key={id} role="radio" aria-checked={p.settings.preset === id} className={`preset ${p.settings.preset === id ? "on" : ""}`} onClick={() => void choosePreset(id)}>
            <b>{PRESETS[id].name}</b>
            <span className="faint">{PRESETS[id].blurb}</span>
          </button>
        ))}
        {p.settings.preset === "custom" ? <div className="faint">Custom settings (changed in Settings).</div> : null}
      </div>
    </div>
  );
}
