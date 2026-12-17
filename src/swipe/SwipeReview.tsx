/**
 * Swipe review (§6.7): one clip at a time, full screen. → keep, ← cut, ↑ star, ↓ later — by keys, mouse/touch drag,
 * trackpad swipe or gamepad. Every swipe is exactly one undo step (Backspace / Ctrl+Z). Fights bounce back once.
 */
import { custom, useCustom } from "../settings/store";
import { orderDeck } from "../settings/apply";
import type { Project } from "../edit/model";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LABEL_INFO } from "../core/types";
import { hms, layout, type Clip } from "../edit/model";
import * as ops from "../edit/ops";
import { doUndo, edit, mediaOf, project, toast, useApp } from "../state/store";
import { scrollIntoView, toggleTag, trimToAction } from "../ui/commands";
import * as engine from "../ui/playback/engine";
import { Card } from "./Card";
import { act, actName, addTotal, buildDeck, clipMs, cutDir, DIR_ARROW, DIR_NAME, DIRS, emptyTotals, FIGHT_BOUNCE_MS, FILTERS, stampOf, suggestedAct, type Dir, type Filter, type SwipeAct, type Totals } from "./deck";
import { pollGamepads } from "./gamepad";
import { dragView, exitTo, release, type DragView } from "./gestures";
import { Pool } from "./preload";
import { play as sfx } from "./sfx";
import { WheelSwipe } from "./trackpad";
import { backend } from "../backend";
import { waitingCount } from "../sfxboard/queue";
import { pickSoundsNow } from "../sfxboard/jump";
import { SwipeSfxTray } from "../ui/sfxboard/SwipeSfxTray";
import { useSfxPrefs } from "../sfxboard/store";
import { tagForSlot } from "../edit/tagKeys";

const RATES = [1, 1.5, 2];
const SKIP_KEY = "ff-swipe-skip";

interface UndoEntry {
  index: number;
  totals: Totals;
  /** History depth after this action, so undo only steps back over our own change. */
  depth: number;
}
interface Ghost {
  id: number;
  dir: Dir;
  stamp: { text: string; cls: string };
  snap: HTMLCanvasElement | null;
  clip: Clip;
  at: number;
}

/** The deck in the order chosen in Settings → Swipe review (timeline, longest first, shortest first). */
function ordered(p: Project, ids: string[]): string[] {
  const o = custom().swipe.order;
  if (o === "timeline") return ids;
  return orderDeck(ids, (id) => {
    const c = ops.findClip(p, id);
    return c ? clipMs(p, c) : 0;
  }, o);
}

export function SwipeReview() {
  const h = useApp((s) => s.h)!;
  const prefs = useApp((s) => s.prefs);
  const rtAll = useApp((s) => s.media);
  const p = h.present;
  const prefsSw = useCustom((s) => s.c.swipe);
  const dirs = prefsSw.dirs;
  const stamps = useMemo(() => Object.fromEntries(DIRS.map((d) => [d, stampOf(dirs[d], p.tags)])) as Record<Dir, { text: string; cls: string }>, [dirs, p.tags]);
  const cutsWith = cutDir(dirs);
  const [filter, setFilter] = useState<Filter | "callout">(() => (useApp.getState().swipeDeck ? "callout" : custom().swipe.deck));
  const [skipShort, setSkipShort] = useState(() => {
    try {
      return localStorage.getItem(SKIP_KEY) === "1" || p.settings.skipShortMs > 0;
    } catch {
      return p.settings.skipShortMs > 0;
    }
  });
  // Callout's "Swipe this" hands over a ready deck (the clips under the words being read).
  const [deck, setDeck] = useState<string[]>(() => useApp.getState().swipeDeck ?? ordered(p, buildDeck(p, custom().swipe.deck, skipShort ? 2000 : 0)));
  const [index, setIndex] = useState(0);
  const [totals, setTotals] = useState<Totals>(emptyTotals);
  const [drag, setDrag] = useState<DragView | null>(null);
  const [bounce, setBounce] = useState<{ id: string; at: number } | null>(null);
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const [playing, setPlaying] = useState(true);
  const [rate, setRate] = useState(() => custom().swipe.speed);
  const [progress, setProgress] = useState(0);
  const undoStack = useRef<UndoEntry[]>([]);
  const pool = useMemo(() => new Pool(), []);
  const cardBox = useRef<HTMLDivElement>(null);
  const wheel = useMemo(() => new WheelSwipe(), []);
  const dragStart = useRef<{ x: number; y: number; id: number } | null>(null);
  const ghostId = useRef(0);

  // Rebuild the deck when the filter changes.
  const rebuild = useCallback(
    (f: Filter, skip: boolean) => {
      setDeck(ordered(project(), buildDeck(project(), f, skip ? 2000 : 0)));
      setIndex(0);
      undoStack.current = [];
    },
    [],
  );

  const ids = deck.slice(index, index + 3);
  const clips = ids.map((id) => ops.findClip(p, id) ?? null);
  const current = clips[0] ?? null;
  const players = pool.assign(clips, (k) => mediaOf(k), (k) => rtAll[k]);
  const player = current ? players.get(current.id) : undefined;

  // Clip vanished from the timeline (cut elsewhere): move on.
  useEffect(() => {
    if (index < deck.length && !current) setIndex((i) => i + 1);
  }, [index, deck.length, current]);

  // Play the current card; park the others.
  useEffect(() => {
    for (const pl of pool.players) if (pl !== player) pl.pause();
    if (!player) return;
    player.setRate(rate);
    if (playing) player.play();
    else player.pause();
    let raf = 0;
    const tick = () => {
      setProgress(Math.max(0, Math.min(1, (player.time() - player.inSec) / Math.max(0.01, player.outSec - player.inSec))));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [player, playing, rate, current?.id, pool]);

  useEffect(() => () => pool.dispose(), [pool]);
  useEffect(() => {
    for (const pl of pool.players) pl.setVolume(1);
  }, [pool]);

  const close = useCallback(() => {
    pool.pauseAll();
    useApp.setState({ swipe: false, swipeDeck: null });
    if (!current) return;
    const at = layout(project()).find((x) => x.item.kind === "clip" && x.item.clip.id === current.id);
    if (!at) return;
    useApp.setState({ sel: [current.id] });
    void engine.seek(at.start);
    scrollIntoView(at.start);
  }, [current, pool]);

  const snapshot = (): HTMLCanvasElement | null => {
    const v = player?.video;
    if (!v || !v.videoWidth) return null;
    const c = document.createElement("canvas");
    c.width = 480;
    c.height = Math.round((480 * v.videoHeight) / v.videoWidth);
    try {
      c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
      return c;
    } catch {
      return null;
    }
  };

  /** A swipe in a direction does what Settings → Swipe review says; Enter does the suggestion (keep or cut). */
  const doSwipe = (dir: Dir) => doAct(dirs[dir], dir);
  const doAct = useCallback(
    (a: SwipeAct, dirIn?: Dir) => {
      if (!current) return;
      // The card flies the way of the direction that does this (Enter: wherever that action lives, else right/left).
      const dir: Dir = dirIn ?? DIRS.find((d) => dirs[d] === a) ?? (a === "cut" ? "left" : "right");
      const now = performance.now();
      const q = project();
      const r = act(q, current.id, a, bounce?.id === current.id ? bounce.at : null, now);
      if (r.kind === "missing") return setIndex((i) => i + 1);
      if (r.kind === "bounce") {
        setBounce({ id: current.id, at: now });
        setDrag(null);
        if (prefs.sfx) sfx("bounce", prefs.sfxVolume);
        return;
      }
      const ms = clipMs(q, current);
      const before = totals;
      edit(() => r.p, `Swipe: ${r.what.toLowerCase()}`);
      undoStack.current.push({ index, totals: before, depth: useApp.getState().h!.past.length });
      const didAct: SwipeAct = typeof a === "number" && !q.tags.some((t) => t.id === a) ? "star" : a;
      setTotals(addTotal(before, didAct, ms));
      setBounce(null);
      setDrag(null);
      const g: Ghost = { id: ++ghostId.current, dir, stamp: stampOf(didAct, q.tags), snap: snapshot(), clip: current, at: now };
      setGhosts((x) => [...x.slice(-2), g]);
      window.setTimeout(() => setGhosts((x) => x.filter((y) => y.id !== g.id)), prefs.reduceMotion ? 140 : 240);
      if (prefs.sfx) sfx(didAct === "cut" ? "chop" : didAct === "later" ? "later" : didAct === "keep" ? "whoosh" : "chime", prefs.sfxVolume);
      setIndex((i) => i + 1);
      setPlaying(true);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [current, bounce, totals, index, prefs, dirs],
  );

  const undo = useCallback(() => {
    const e = undoStack.current.pop();
    if (!e) return toast("Nothing to undo in this review.");
    if (useApp.getState().h!.past.length !== e.depth) {
      undoStack.current = [];
      return toast("The timeline changed outside Swipe review, so use Ctrl+Z there.", "warn");
    }
    doUndo();
    setIndex(e.index);
    setTotals(e.totals);
    setBounce(null);
  }, []);

  /** Non-swipe edits on the current card (tags, trim) are undo steps too; they don't move the deck. */
  const sideEdit = (f: () => void) => {
    const d0 = useApp.getState().h!.past.length;
    f();
    const d1 = useApp.getState().h!.past.length;
    if (d1 > d0) undoStack.current.push({ index, totals, depth: d1 });
  };

  const seekRel = (s: number) => player && player.seek(player.time() + s);

  // Keyboard
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (useApp.getState().dialog) return;
      if ((e.target as HTMLElement)?.tagName === "SELECT") return;
      if ((e.target as HTMLElement)?.closest?.(".swipe-sfx-tray") && (e.key === "Enter" || e.key === " " || e.key === "Escape" || e.key === "Tab")) return;
      if (e.repeat) {
        e.preventDefault();
        return;
      }
      const ctrl = e.ctrlKey || e.metaKey;
      let handled = true;
      if (e.key === "Escape") close();
      else if ((e.key === "z" || e.key === "Z") && ctrl) undo();
      else if (e.key === "Backspace") undo();
      else if (e.key === "ArrowRight" && e.shiftKey) setRate((r) => RATES[Math.min(RATES.length - 1, RATES.indexOf(r) + 1)]!);
      else if (e.key === "ArrowLeft" && e.shiftKey) setRate((r) => RATES[Math.max(0, RATES.indexOf(r) - 1)]!);
      else if (e.key === "ArrowRight") doSwipe("right");
      else if (e.key === "ArrowLeft") doSwipe("left");
      else if (e.key === "ArrowUp") doSwipe("up");
      else if (e.key === "ArrowDown") doSwipe("down");
      else if (e.key === " ") setPlaying((x) => !x);
      else if (e.key === "j" || e.key === "J") seekRel(-2);
      else if (e.key === "l" || e.key === "L") seekRel(2);
      else if (e.key === "Enter" && current) doAct(suggestedAct(current));
      else if ((e.key === "t" || e.key === "T") && current) sideEdit(() => trimToAction([current.id]));
      else if (/^[1-8]$/.test(e.key) && current) {
        const t = tagForSlot(project().tags, Number(e.key));
        if (t) sideEdit(() => toggleTag(t.id, [current.id]));
      } else handled = false;
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  });

  // Gamepad
  useEffect(
    () =>
      pollGamepads((a) => {
        if (a === "right" || a === "left" || a === "up" || a === "down") doSwipe(a);
        else if (a === "play") setPlaying((x) => !x);
        else if (a === "undo") undo();
        else if (a === "back2") seekRel(-2);
        else if (a === "fwd2") seekRel(2);
        else if (a === "trim" && current) sideEdit(() => trimToAction([current.id]));
        else if (a === "close") close();
      }),
  );

  // Pointer drag
  const box = () => cardBox.current?.getBoundingClientRect() ?? { width: 600, height: 400 };
  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStart.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragStart.current;
    if (!d) return;
    const b = box();
    setDrag(dragView(e.clientX - d.x, e.clientY - d.y, b.width, b.height));
  };
  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragStart.current;
    dragStart.current = null;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    const b = box();
    const dir = release(dx, dy, b.width, b.height);
    if (dir) doSwipe(dir);
    else {
      if (Math.abs(dx) < 4 && Math.abs(dy) < 4) setPlaying((x) => !x);
      setDrag(null);
    }
  };
  const onWheel = (e: React.WheelEvent) => {
    const dir = wheel.feed(e.deltaX, e.deltaY, performance.now(), false);
    if (dir) doSwipe(dir);
  };

  const done = index >= deck.length;
  const sfxWaiting = waitingCount(p);
  const sfxPrefs = useSfxPrefs();
  const reviewed = Math.min(index, deck.length);
  const runtime = ops.runtimeMs(p);
  const target = p.settings.targetRuntimeMs;
  const showBounce = bounce && current && bounce.id === current.id && performance.now() - bounce.at < FIGHT_BOUNCE_MS;

  return (
    <div className={`swipe ${prefs.reduceMotion ? "reduce" : ""}`} role="dialog" aria-modal="true" aria-label="Swipe review" data-testid="swipe" onWheel={onWheel}>
      <header className="swipe-top">
        <b className="display">SWIPE REVIEW</b>
        <span className="mono" data-testid="swipe-progress">
          {deck.length ? `${Math.min(reviewed + 1, deck.length)} / ${deck.length}` : "0 / 0"}
        </span>
        <div className="swipe-bar" aria-hidden>
          <span style={{ width: `${deck.length ? (reviewed / deck.length) * 100 : 0}%` }} />
        </div>
        <span className="tot keep" title="Kept">
          ✓ {totals.kept}
        </span>
        <span className="tot cut" title="Cut" data-testid="swipe-cut">
          ✕ {totals.cut} <span className="faint">({hms(totals.cutMs)})</span>
        </span>
        <span className="tot star" title="Starred">
          ★ {totals.starred}
        </span>
        <span className="tot later" title="Later">
          ⏱ {totals.later}
        </span>
        {backend.sfx && sfxWaiting ? (
          <span className="tot swipe-sfx-count" title="Funny clips waiting for sounds (SFX Board)" data-testid="swipe-sfx-count">
            ♪ {sfxWaiting}
          </span>
        ) : null}
        <span className={`tot ${runtime > target ? "over" : ""}`} title="Runtime of the timeline vs your target">
          {hms(runtime)} / {hms(target)}
        </span>
        <span className="grow" />
        <select
          value={filter}
          onChange={(e) => {
            if (e.target.value === "callout") return;
            const f = e.target.value as Filter;
            setFilter(f);
            rebuild(f, skipShort);
          }}
          aria-label="Which clips"
          data-testid="swipe-filter"
        >
          {filter === "callout" ? <option value="callout">From Callout</option> : null}
          {FILTERS.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
        <label className="row">
          <input
            type="checkbox"
            checked={skipShort}
            onChange={(e) => {
              setSkipShort(e.target.checked);
              try {
                localStorage.setItem(SKIP_KEY, e.target.checked ? "1" : "0");
              } catch {
                /* private mode */
              }
              if (filter !== "callout") rebuild(filter, e.target.checked);
            }}
          />
          Skip clips &lt; 2 s
        </label>
        <button className="btn small" onClick={close} data-testid="swipe-close">
          Done <kbd>Esc</kbd>
        </button>
      </header>

      <main className="swipe-stage">
        {!deck.length ? (
          <div className="swipe-end">
            <h2 className="display">Nothing to review here</h2>
            <p className="dim">No clips match “{FILTERS.find((f) => f.id === filter)?.name}”. Try another filter.</p>
            <button className="btn" onClick={() => rebuild("all", skipShort)}>
              Review everything
            </button>
          </div>
        ) : done ? (
          <Summary totals={totals} runtime={runtime} target={target} later={ops.allClips(p).filter((c) => c.later).length} onLater={() => {
            setFilter("later");
            rebuild("later", false);
          }} onClose={close} onUndo={undo} sfxWaiting={backend.sfx ? sfxWaiting : 0} onPickSounds={() => {
            close();
            pickSoundsNow();
          }} />
        ) : (
          <div className={`card-box size-${prefsSw.card}`} ref={cardBox} data-size={prefsSw.card}>
            {clips[1] ? <Card key={`n-${clips[1].id}`} p={p} clip={clips[1]} media={mediaOf(clips[1].mediaKey)} player={players.get(clips[1].id)} role="next" /> : null}
            {current ? (
              <Card
                key={`c-${current.id}`}
                p={p}
                clip={current}
                media={mediaOf(current.mediaKey)}
                player={player}
                role="current"
                drag={drag}
                bounce={!!showBounce}
                playing={playing}
                progress={progress}
                rate={rate}
                stamps={stamps}
                onPointerDown={onDown}
                onPointerMove={onMove}
                onPointerUp={onUp}
              />
            ) : null}
            {ghosts.map((g) => (
              <GhostCard key={g.id} g={g} reduce={prefs.reduceMotion} />
            ))}
            {showBounce ? (
              <div className="bounce-msg" role="alert" data-testid="fight-bounce">
                {cutsWith ? `This is a fight. Swipe ${DIR_NAME[cutsWith]} again to cut it.` : "This is a fight. Do it again to cut it."}
              </div>
            ) : null}
          </div>
        )}
        {!done && deck.length > 0 && current && backend.sfx && sfxPrefs.swipeMode === "now" ? (
          <SwipeSfxTray p={p} clip={current} approve={(f) => sideEdit(f)} />
        ) : null}
      </main>

      {prefs.swipeHints && !done && deck.length ? (
        <footer className="swipe-hints">
          {(["left", "right", "up", "down"] as Dir[]).map((d) => (
            <span key={d} data-testid={`swipe-hint-${d}`}>
              <kbd>{DIR_ARROW[d]}</kbd> {actName(dirs[d], p.tags)}
            </span>
          ))}
          <span>
            <kbd>Space</kbd> play
          </span>
          <span>
            <kbd>J</kbd>/<kbd>L</kbd> ±2 s
          </span>
          <span>
            <kbd>Shift</kbd>+<kbd>←→</kbd> speed
          </span>
          <span>
            <kbd>1</kbd>–<kbd>8</kbd> tags
          </span>
          <span>
            <kbd>T</kbd> trim
          </span>
          <span>
            <kbd>Enter</kbd> do the suggestion
          </span>
          <span>
            <kbd>⌫</kbd> undo
          </span>
        </footer>
      ) : null}
    </div>
  );
}

function GhostCard({ g, reduce }: { g: Ghost; reduce: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (g.snap && holder.current && !holder.current.firstChild) holder.current.appendChild(g.snap);
    const b = el.getBoundingClientRect();
    const t = exitTo(g.dir, b.width, b.height);
    requestAnimationFrame(() => {
      el.style.transition = reduce ? "opacity 120ms linear" : "transform 220ms cubic-bezier(.3,.7,.4,1), opacity 220ms ease-in";
      el.style.opacity = "0";
      if (!reduce) el.style.transform = `translate(${t.x}px, ${t.y}px) rotate(${t.rot}deg)`;
    });
  }, [g, reduce]);
  const info = LABEL_INFO[g.clip.label];
  return (
    <div className="card ghost" ref={ref} style={{ ["--label" as string]: info.color }} aria-hidden>
      <div className="card-media" ref={holder} />
      <div className={`stamp ${g.stamp.cls}`} style={{ opacity: 1 }}>
        {g.stamp.text}
      </div>
    </div>
  );
}

function Summary({ totals, runtime, target, later, onLater, onClose, onUndo, sfxWaiting, onPickSounds }: { totals: Totals; runtime: number; target: number; later: number; onLater: () => void; onClose: () => void; onUndo: () => void; sfxWaiting: number; onPickSounds: () => void }) {
  return (
    <div className="swipe-end" data-testid="swipe-summary">
      <h2 className="display">Review done</h2>
      <div className="summary-grid">
        <div>
          <b>{totals.kept}</b>
          <span>kept</span>
        </div>
        <div>
          <b>{totals.cut}</b>
          <span>cut · {hms(totals.cutMs)}</span>
        </div>
        <div>
          <b>{totals.starred}</b>
          <span>starred</span>
        </div>
        <div>
          <b>{totals.later}</b>
          <span>for later</span>
        </div>
      </div>
      <p className={runtime > target ? "warn-text" : "dim"}>
        The timeline runs {hms(runtime)} ({runtime > target ? `${hms(runtime - target)} over` : `${hms(target - runtime)} under`} your {hms(target)} target).
      </p>
      {sfxWaiting ? (
        <p className="row" data-testid="swipe-sfx-prompt">
          <span>
            ♪ {sfxWaiting} funny clip{sfxWaiting === 1 ? " is" : "s are"} waiting for sounds.
          </span>
          <button className="btn small" onClick={onPickSounds} data-testid="swipe-pick-sounds">
            Pick sounds now
          </button>
        </p>
      ) : null}
      <div className="row">
        {later ? (
          <button className="btn" onClick={onLater}>
            Review the {later} “later” clip{later === 1 ? "" : "s"}
          </button>
        ) : null}
        <button className="btn ghost" onClick={onUndo}>
          Undo last
        </button>
        <button className="btn primary" onClick={onClose} data-autofocus>
          Back to the timeline
        </button>
      </div>
    </div>
  );
}
