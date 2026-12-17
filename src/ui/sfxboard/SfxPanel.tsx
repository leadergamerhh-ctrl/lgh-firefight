/**
 * The SFX Board panel (beside Inspector and Callout): for the selected funny clip, 2–3 sound ideas from Hayden's
 * own library, each with where it goes and why. Preview, approve, reject with a reason, replace, nudge, level, or
 * leave the clip clean. Nothing is approved by itself; there is no "approve all".
 */
import { useEffect, useMemo, useState } from "react";
import { backend } from "../../backend";
import { f2ms, layout, type Clip, type Project } from "../../edit/model";
import { findClip } from "../../edit/ops";
import { openDialog, useApp } from "../../state/store";
import { usePlay } from "../../state/playhead";
import * as engine from "../playback/engine";
import { CATEGORY_NAME, FUNNY_CATEGORIES, REJECT_REASON, CATEGORIES, type Category, type RejectReason, type SfxCue, type Sound } from "../../sfxboard/types";
import { anchor, approvedPlaced, cuesOf, isFunny, protectedTag, resolveCuePosition, sfxOf, usesOf } from "../../sfxboard/engine/board";
import { clock } from "../../sfxboard/engine/cues";
import { denseNear, placeStartMs, autoGain, type Idea } from "../../sfxboard/engine/suggest";
import { needsDecision } from "../../sfxboard/engine/ideas";
import { allowComedy, approveIdea, ideasNow, leaveClean, nudgeCue, rejectIdea, setCueGain, undecide } from "../../sfxboard/actions";
import { setSfxPrefs, startSfx, useSfx, useSfxPrefs } from "../../sfxboard/store";
import { densityText, waitingCount } from "../../sfxboard/queue";
import { useManualCue } from "../../sfxboard/jump";
import { runtimeMs } from "../../edit/ops";
import type { CueCandidate } from "../../sfxboard/engine/cues";
import { previewSound, stopPreview, usePreview } from "../../sfxboard/preview";
import { Wave } from "./LibrarySettings";
import { SoundGrip, SwipePicks } from "./swipepicks/SwipePicks";
import { SpotPicks } from "./swipepicks/SpotPicks";
import { openSpot, useSpot } from "../../sfxboard/swipepicks/spotCommands";
import { startDrag } from "../dnd";
import { setPickPrefs, usePickFor, usePickPrefs } from "../../sfxboard/swipepicks/commands";
import { createPortal } from "react-dom";

/** Plays the program around a cue with the sound on top: 1.5 s before to 2 s after. */
export function previewInContext(p: Project, seqMs: number, s: Pick<Sound, "id" | "attackMs" | "headMs">, gainDb: number, startMs: number) {
  const fps = p.seq.fps[0] / p.seq.fps[1];
  const lead = 1500;
  const from = Math.max(0, seqMs - lead);
  void engine.seek(Math.round((from / 1000) * fps)).then(() => {
    engine.play();
    const at = placeStartMs(seqMs, s) - from;
    window.setTimeout(() => previewSound(s.id, { startMs, gainDb, maxMs: 3500 }), Math.max(0, at));
    window.setTimeout(() => {
      if (usePlay.getState().playing) engine.stop();
    }, seqMs - from + 2000);
  });
}

function seqMsOf(p: Project, clip: Clip, srcMs: number): number {
  const m = p.media.find((x) => x.key === clip.mediaKey)!;
  return anchor(p, clip.mediaKey, Math.round((srcMs / 1000) * (m.fps[0] / m.fps[1])))?.seqMs ?? 0;
}

function IdeaCard({ p, clip, idea, focused, onFocus, idx }: { p: Project; clip: Clip; idea: Idea; focused: boolean; onFocus: () => void; idx: number }) {
  const [rejecting, setRejecting] = useState(false);
  const [dense, setDense] = useState<string | null>(null);
  const playing = usePreview((s) => s.playing === idea.sound.id);
  const prefs = useSfxPrefs();
  const seqMs = seqMsOf(p, clip, idea.cue.srcMs);
  const doApprove = (force = false) => {
    const near = denseNear(seqMs, usesOf(p), prefs);
    if (!force && near.length && FUNNY_CATEGORIES.includes(idea.sound.category)) {
      setDense(`That's ${near.length + 1} comedy sounds within ${Math.round(prefs.densityWindowMs / 1000)} s. Approve anyway?`);
      return;
    }
    setDense(null);
    approveIdea(clip.id, idea);
  };
  return (
    <div className={`sfx-idea ${focused ? "on" : ""}`} onClick={onFocus} data-testid="sfx-idea" data-sound={idea.sound.name} tabIndex={-1}>
      <div className="sfx-idea-head">
        <span className="sfx-idea-n mono">{idx + 1}</span>
        <Wave peaks={idea.sound.peaks} w={48} h={16} />
        <strong className="grow ellip" title={idea.sound.path}>
          {idea.sound.name}
        </strong>
      </div>
      <p className="sfx-why" data-testid="sfx-why">
        {idea.why}
      </p>
      <div className="sfx-meta faint mono">
        {CATEGORY_NAME[idea.sound.category]} · at {clock(idea.cue.srcMs - f2ms(clip.inF, p.media.find((m) => m.key === clip.mediaKey)!.fps))} into the clip · {(idea.sound.durMs / 1000).toFixed(1)} s · {idea.gainDb > 0 ? "+" : ""}
        {idea.gainDb} dB
      </div>
      {dense ? (
        <div className="sfx-confirm" role="alert">
          <span>{dense}</span>
          <button className="btn small primary" onClick={() => doApprove(true)}>
            Approve anyway
          </button>
          <button className="btn small ghost" onClick={() => setDense(null)}>
            Cancel
          </button>
        </div>
      ) : rejecting ? (
        <div className="sfx-reasons" role="group" aria-label="Why not?">
          {(Object.keys(REJECT_REASON) as RejectReason[]).map((r) => (
            <button key={r} className="btn small" onClick={() => rejectIdea(clip.id, idea, r)} data-testid={`sfx-reason-${r}`}>
              {REJECT_REASON[r]}
            </button>
          ))}
          <button className="btn small ghost" onClick={() => setRejecting(false)}>
            Cancel
          </button>
        </div>
      ) : (
        <div className="row sfx-actions">
          <button className="btn small" onClick={() => previewInContext(p, seqMs, idea.sound, idea.gainDb, idea.soundStartMs)} title="Preview in the clip (P)" data-testid="sfx-preview">
            ▶ Preview
          </button>
          <button className={`btn small ghost ${playing ? "on" : ""}`} onClick={() => (playing ? stopPreview() : previewSound(idea.sound.id, { startMs: idea.soundStartMs, gainDb: idea.gainDb }))} title="Sound alone (Alt+P)">
            {playing ? "■" : "♪"} Alone
          </button>
          <span className="grow" />
          <button className="btn small ghost" onClick={() => setRejecting(true)} title="Reject (Shift+Backspace)" data-testid="sfx-reject">
            Reject
          </button>
          <button className="btn small primary" onClick={() => doApprove()} title="Approve (Enter)" data-testid="sfx-approve">
            Approve
          </button>
        </div>
      )}
    </div>
  );
}

export function Approved({ p, cue }: { p: Project; cue: SfxCue }) {
  const s = useSfx((x) => (cue.soundHash ? x.byHash.get(cue.soundHash) : undefined));
  const at = resolveCuePosition(p, cue);
  return (
    <div className="sfx-approved" data-testid="sfx-approved">
      <div className="row">
        <span className="sfx-tick" aria-hidden>
          ✓
        </span>
        <strong className="grow ellip">{cue.soundName}</strong>
        {!s ? <span className="chip bad">Missing from your library</span> : null}
        <span className="faint mono">{at ? clock(at.seqMs) : "cut out"}</span>
      </div>
      <div className="row sfx-tune">
        <button className="btn small ghost" onClick={() => nudgeCue(cue.id, -1)} title="Earlier by a frame (,)" aria-label="Earlier">
          ‹
        </button>
        <button className="btn small ghost" onClick={() => nudgeCue(cue.id, 1)} title="Later by a frame (.)" aria-label="Later">
          ›
        </button>
        <label className="sfx-gain grow">
          <input type="range" min={-30} max={12} step={0.5} value={cue.gainDb} onChange={(e) => setCueGain(cue.id, Number(e.target.value))} aria-label={`Level of ${cue.soundName}`} />
          <span className="mono">
            {cue.gainDb > 0 ? "+" : ""}
            {cue.gainDb} dB
          </span>
        </label>
        {s && at ? (
          <button className="btn small ghost" onClick={() => previewInContext(p, at.seqMs, s, cue.gainDb, cue.soundStartMs)} title="Preview in the clip (P)">
            ▶
          </button>
        ) : null}
        <button className="btn small ghost" onClick={() => undecide(cue.id)} title="Take back" data-testid="sfx-undecide">
          Undo
        </button>
      </div>
      <p className="faint sfx-why">{cue.evidence}</p>
    </div>
  );
}

/** Replace: any sound from the library (search), placed at the best moment. */
export function Replace({ p, clip, onDone, atMs, only }: { p: Project; clip: Clip; onDone: () => void; atMs?: number; only?: Category[] }) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<Category | "all">("all");
  const sounds = useSfx((s) => s.sounds);
  const base = ideasNow(p, clip, { categories: CATEGORIES });
  const media = p.media.find((m) => m.key === clip.mediaKey);
  // "Add sound here…" puts the cue where Hayden right-clicked; otherwise the best moment, or the clip's middle.
  const here = (ms: number, what: string): CueCandidate => ({ srcMs: Math.round(ms), type: "manual", score: 0, evidence: `${what} at ${clock(ms)}`, hints: [] });
  const cue = atMs !== undefined ? here(atMs, "You placed it") : base.ideas[0]?.cue ?? (media ? here((f2ms(clip.inF, media.fps) + f2ms(clip.outF, media.fps)) / 2, "Middle of the clip") : undefined);
  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return sounds.filter((s) => !s.offline && (cat === "all" ? !only?.length || only.includes(s.category) : s.category === cat) && words.every((w) => `${s.name} ${s.tags.join(" ")}`.toLowerCase().includes(w))).slice(0, 60);
  }, [sounds, q, cat, only]);
  if (!cue) return <p className="dim">No moment found in this clip.</p>;
  return (
    <div className="sfx-replace" data-testid="sfx-replace">
      {atMs !== undefined ? <p className="faint">Pick a sound for {clock(atMs)} in the recording.</p> : null}
      <div className="row sfx-replace-bar">
        <input className="input small grow" autoFocus placeholder="Search your sounds" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search your sounds" />
        <select className="input small" value={cat} onChange={(e) => setCat(e.target.value as typeof cat)} aria-label="Category">
          <option value="all">{only?.length ? "Fits this moment" : "All"}</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_NAME[c]}
            </option>
          ))}
        </select>
        <button className="btn small ghost" onClick={onDone}>
          Close
        </button>
      </div>
      <ul className="sfx-replace-list">
        {list.map((s) => (
          <li key={s.id} data-testid="sfx-replace-row" data-sound={s.name}>
            <SoundGrip name={s.name} payload={() => ({ kind: "sfx-sound", soundId: s.id, library: true })} />
            <button className="btn icon small" onClick={() => previewSound(s.id, { startMs: s.headMs })} aria-label={`Play ${s.name}`}>
              ▶
            </button>
            <span className="grow ellip">{s.name}</span>
            <span className="faint">{CATEGORY_NAME[s.category]}</span>
            <button
              className="btn small"
              onClick={() => {
                if (approveIdea(clip.id, { cue: { ...cue, type: "manual", evidence: cue.type === "manual" ? cue.evidence : `Your pick · ${cue.evidence}` }, sound: s, score: 0, why: "Your pick", gainDb: autoGain(s), soundStartMs: Math.round(s.headMs) })) onDone();
              }}
              data-testid="sfx-replace-use"
            >
              Use
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ClipBoard({ p, clip }: { p: Project; clip: Clip }) {
  const r = ideasNow(p, clip);
  const [focus, setFocus] = useState(0);
  const manual = useManualCue((s) => (s.at?.clipId === clip.id ? s.at.srcMs : undefined));
  const [replacing, setReplacingRaw] = useState(false);
  const setReplacing = (on: boolean | ((x: boolean) => boolean)) => {
    if (!on) useManualCue.setState({ at: null });
    setReplacingRaw(on);
  };
  const s = sfxOf(p);
  const prot = protectedTag(clip, s);
  const tagName = p.tags.find((t) => t.id === prot)?.name;
  const mine = cuesOf(p, clip);
  const approved = mine.filter((q) => q.status === "approved");
  const clean = mine.some((q) => q.status === "clean");
  useEffect(() => setFocus(0), [clip.id]);
  const idea = r.ideas[Math.min(focus, r.ideas.length - 1)];

  const onKey = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA") return;
    const k = e.key;
    let used = true;
    if (k === "ArrowDown") setFocus((f) => Math.min(r.ideas.length - 1, f + 1));
    else if (k === "ArrowUp") setFocus((f) => Math.max(0, f - 1));
    else if (k === "Enter" && idea) approveIdea(clip.id, idea);
    else if (k === "Backspace" && e.shiftKey && idea) rejectIdea(clip.id, idea, "sound");
    else if ((k === "p" || k === "P") && e.altKey && idea) previewSound(idea.sound.id, { startMs: idea.soundStartMs, gainDb: idea.gainDb });
    else if ((k === "p" || k === "P") && !e.ctrlKey && !e.metaKey && idea) previewInContext(p, seqMsOf(p, clip, idea.cue.srcMs), idea.sound, idea.gainDb, idea.soundStartMs);
    else if ((k === "e" || k === "E") && e.altKey) setReplacing(true);
    else if ((k === "," || k === ".") && approved.length) nudgeCue(approved[approved.length - 1]!.id, (k === "," ? -1 : 1) * (e.shiftKey ? 10 : 1));
    else if (k === "Escape") {
      stopPreview();
      setReplacing(false);
    } else used = false;
    if (used) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  return (
    <div className="sfx-clip" tabIndex={0} onKeyDown={onKey} data-testid="sfx-clip">
      {prot !== null && !s.overrides.includes(clip.id) ? (
        <div className="sfx-guard" data-testid="sfx-guarded">
          <p>
            <strong>Protected.</strong> This clip is tagged {tagName}, so SFX Board keeps comedy sounds off it.
          </p>
          <button className="btn small" onClick={() => allowComedy(clip.id, true)} data-testid="sfx-allow">
            Allow comedy sounds on this clip
          </button>
        </div>
      ) : (
        <>
          {prot !== null ? (
            <p className="faint">
              Comedy sounds allowed on this {tagName} clip.{" "}
              <button className="link" onClick={() => allowComedy(clip.id, false)}>
                Stop
              </button>
            </p>
          ) : null}
          {approved.map((q) => (
            <Approved key={q.id} p={p} cue={q} />
          ))}
          {clean ? (
            <p className="sfx-clean" data-testid="sfx-clean">
              Left clean: no sound on this clip.{" "}
              <button className="link" onClick={() => undecide(mine.find((q) => q.status === "clean")!.id)}>
                Change
              </button>
            </p>
          ) : replacing || manual !== undefined ? (
            <Replace p={p} clip={clip} atMs={manual} onDone={() => setReplacing(false)} />
          ) : (
            <>
              {r.rough ? <p className="callout-note">Analysis isn't ready for this recording yet, so the timing is a rough guess.</p> : null}
              {r.ideas.length ? (
                <div className="sfx-ideas">
                  <h3 className="sub">{approved.length ? "More ideas" : "Ideas"}</h3>
                  {r.ideas.map((i, n) => (
                    <IdeaCard key={i.sound.id + i.cue.srcMs} p={p} clip={clip} idea={i} idx={n} focused={n === focus} onFocus={() => setFocus(n)} />
                  ))}
                </div>
              ) : (
                <p className="dim" data-testid="sfx-none">
                  {r.none}
                </p>
              )}
              <div className="row sfx-foot">
                <button className="btn small ghost" onClick={() => setReplacing(true)} title="Pick any sound (Alt+E)" data-testid="sfx-replace-open" disabled={!useSfx.getState().sounds.length}>
                  Pick another…
                </button>
                <span className="grow" />
                <button className="btn small ghost" onClick={() => leaveClean(clip.id)} data-testid="sfx-leave-clean">
                  Leave it clean
                </button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** Swipe Picks for a clip, with the library browser ("Browse library", Alt+E) and "Add sound here…" around it. */
function SwipeBoard({ p, clip }: { p: Project; clip: Clip }) {
  const manual = useManualCue((s) => (s.at?.clipId === clip.id ? s.at.srcMs : undefined));
  const [browsing, setBrowsing] = useState<Category[] | null>(null);
  const big = usePickPrefs().size === "big";
  const [bigOpen, setBigOpen] = useState(true);
  useEffect(() => {
    setBrowsing(null);
    setBigOpen(true);
  }, [clip.id]);
  useEffect(() => {
    if (!big || !bigOpen) return;
    requestAnimationFrame(() => (document.querySelector("[data-testid=sp-overlay] [data-testid=sp]") as HTMLElement | null)?.focus());
  }, [big, bigOpen, clip.id]);
  const mine = cuesOf(p, clip);
  const inHand = new Set((sfxOf(p).picks?.[clip.id]?.hand?.slots ?? []).flatMap((x) => (x.cueId ? [x.cueId] : [])));
  const outside = mine.filter((q) => q.status === "approved" && !inHand.has(q.id));
  if (browsing || manual !== undefined)
    return (
      <Replace
        p={p}
        clip={clip}
        atMs={manual}
        only={browsing ?? undefined}
        onDone={() => {
          useManualCue.setState({ at: null });
          setBrowsing(null);
        }}
      />
    );
  const cards = (
    <div
      onKeyDown={(e) => {
        if ((e.key === "e" || e.key === "E") && e.altKey) {
          e.preventDefault();
          setBrowsing([]);
        }
      }}
    >
      <SwipePicks
        p={p}
        clip={clip}
        preview={(seqMs, s, gainDb, startMs) => previewInContext(p, seqMs, s, gainDb, startMs)}
        next={nextNeedingDecision}
        browse={(cats) => setBrowsing(cats)}
        approvedOutside={outside}
        renderApproved={(q) => <Approved key={q.id} p={p} cue={q} />}
        onClose={big ? () => setBigOpen(false) : undefined}
      />
    </div>
  );
  if (!big) return cards;
  // Big cards (Settings → SFX Board → Swipe Picks → Card size): the same hand, over the editor.
  return (
    <div className="sp-big-here">
      <p className="dim">The cards for this clip open in the middle of the screen.</p>
      <div className="row">
        <button className="btn small" onClick={() => setBigOpen(true)} data-testid="sp-open-big">
          Show big cards
        </button>
        <button className="btn small ghost" onClick={() => setPickPrefs({ size: "inspector" })}>
          Show them here instead
        </button>
      </div>
      {bigOpen
        ? createPortal(
            <div className="scrim sp-overlay" data-testid="sp-overlay" onPointerDown={(e) => e.target === e.currentTarget && setBigOpen(false)}>
              <div className="sp-overlay-box" role="dialog" aria-label="SFX Board · Swipe Picks">
                <h2 className="sp-overlay-title">SFX Board · Swipe Picks</h2>
                {cards}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

export function nextNeedingDecision(): void {
  const st = useApp.getState();
  const p = st.h?.present;
  if (!p) return;
  const list = needsDecision(p);
  if (!list.length) return;
  const cur = st.sel[0];
  const L = layout(p);
  const startOf = (id: string) => L.find((x) => x.item.kind === "clip" && x.item.clip.id === id)?.start ?? 0;
  const from = cur ? startOf(cur) : -1;
  const next = list.find((c) => startOf(c.id) > from) ?? list[0]!;
  useApp.setState({ sel: [next.id] });
  void engine.seek(startOf(next.id));
}

export function SfxPanel() {
  const p = useApp((s) => s.h?.present);
  const sel = useApp((s) => s.sel);
  const lib = useSfx((s) => s.lib);
  const count = useSfx((s) => s.sounds.length);
  const manualFor = useManualCue((s) => s.at?.clipId);
  const pickFor = usePickFor((s) => s.clipId);
  const view = usePickPrefs().view;
  const spot = useSpot((s) => s.spot);
  useEffect(() => {
    void startSfx();
  }, []);
  useEffect(() => {
    if (manualFor && sel[0] !== manualFor) useManualCue.setState({ at: null });
  }, [sel, manualFor]);
  if (!p) return null;
  const clip = sel.length === 1 ? findClip(p, sel[0]!) : undefined;
  const s = sfxOf(p);
  const waiting = waitingCount(p);
  const placed = approvedPlaced(p).length;
  const density = densityText(p, runtimeMs(p));
  return (
    <>
      <div className="panel-head sfx-head">
        <h2>{view === "swipe" ? "SFX Board · Swipe Picks" : "SFX Board"}</h2>
        <span className="grow" />
        {backend.sfx ? (
          <span className="seg sp-view" role="group" aria-label="Cards">
            <button className={`btn small ghost ${view === "swipe" ? "on" : ""}`} aria-pressed={view === "swipe"} onClick={() => void setPickPrefs({ view: "swipe" })} data-testid="sp-view-swipe" title="Cards: Swipe">
              Swipe
            </button>
            <button className={`btn small ghost ${view === "list" ? "on" : ""}`} aria-pressed={view === "list"} onClick={() => void setPickPrefs({ view: "list" })} data-testid="sp-view-list" title="Cards: List">
              List
            </button>
          </span>
        ) : null}
        {backend.sfx ? (
          <span
            className="btn small ghost sp-pin-grip"
            role="button"
            tabIndex={0}
            aria-label="Drag the pin onto the timeline to pick sounds for that exact spot (or press Ctrl+G at the playhead)"
            title="Drag onto the timeline: cards for that exact spot (Ctrl+G = at the playhead)"
            onPointerDown={(e) => startDrag(e, () => ({ kind: "sfx-pin" }), "♪ Pick sounds here", (t) => t.dataset.drop === "timeline")}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), openSpot(usePlay.getState().frame, "pin"))}
            data-testid="sfx-pin-grip"
          >
            ♪ Pin
          </span>
        ) : null}
        <span className="faint" data-testid="sfx-count">
          {waiting ? `${waiting} funny clip${waiting === 1 ? "" : "s"} to decide` : "All decided"} · {placed} approved
        </span>
      </div>
      {backend.sfx && (density || placed) ? <SfxStrip density={density} /> : null}
      <div className="panel-body pad sfx-panel" data-testid="sfx-panel">
        {!backend.sfx ? (
          <p className="dim">SFX Board needs the desktop app: it reads sounds from folders on your PC.</p>
        ) : lib && !lib.folders.length ? (
          <div className="sfx-empty">
            <p>
              <strong>Point SFX Board at your sound folders.</strong>
            </p>
            <p className="dim">Then tag a clip Funny and pick from 2–3 ideas here.</p>
            <button className="btn small primary" onClick={() => openDialog({ kind: "settings", tab: "sfx" })} data-testid="sfx-open-settings">
              Add sound folders…
            </button>
          </div>
        ) : lib && lib.folders.every((f) => f.offline) ? (
          <div className="sfx-empty" data-testid="sfx-offline">
            <p>
              <strong>Your sound folder is offline</strong> ({lib.folders.map((f) => f.path).join(", ")}).
            </p>
            <p className="dim">Plug the drive in or choose another folder.</p>
            <button className="btn small" onClick={() => openDialog({ kind: "settings", tab: "sfx" })}>
              Sound folders…
            </button>
          </div>
        ) : spot ? (
          <SpotPicks p={p} />
        ) : !clip ? (
          <div>
            <p className="dim">Select a clip tagged {p.tags.find((t) => t.id === s.funnyTag)?.name ?? "Funny"} to see sound ideas.</p>
            {waiting ? (
              <button className="btn small" onClick={nextNeedingDecision} data-testid="sfx-next">
                Next funny clip (Shift+G)
              </button>
            ) : null}
            <p className="faint">{count} sounds in your library.</p>
          </div>
        ) : !isFunny(clip, s) && manualFor !== clip.id && !cuesOf(p, clip).some((q) => q.status === "approved") && !(view === "swipe" && (pickFor === clip.id || protectedTag(clip, s) !== null)) ? (
          <div>
            <p className="dim">This clip isn't tagged {p.tags.find((t) => t.id === s.funnyTag)?.name ?? "Funny"}. SFX Board only suggests sounds for funny clips.</p>
            {view === "swipe" ? (
              <button className="btn small" onClick={() => usePickFor.setState({ clipId: clip.id })} data-testid="sp-anyway">
                Pick sounds for it anyway (G)
              </button>
            ) : null}
            {waiting ? (
              <button className="btn small" onClick={nextNeedingDecision}>
                Next funny clip (Shift+G)
              </button>
            ) : null}
          </div>
        ) : view === "swipe" ? (
          <SwipeBoard p={p} clip={clip} />
        ) : (
          <ClipBoard p={p} clip={clip} />
        )}
      </div>
    </>
  );
}

/** The density line ("Comedy sounds: 7 in 12:40 · about 1 every 1:50") and "Hear approved sounds while playing". */
function SfxStrip({ density }: { density: string | null }) {
  const prefs = useSfxPrefs();
  return (
    <div className="sfx-strip" data-testid="sfx-density">
      <span className="grow faint">{density ?? "No comedy sounds approved yet."}</span>
      <label className="row sfx-hear" title="Play approved sounds on top while the timeline plays">
        <input type="checkbox" checked={prefs.hearApproved} onChange={(e) => void setSfxPrefs({ hearApproved: e.target.checked })} data-testid="sfx-hear" />
        Hear while playing
      </label>
    </div>
  );
}
