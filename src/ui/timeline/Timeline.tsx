/** The timeline panel: toolbar plus the canvas (scrub, select, razor, drag to reorder, drag edges to trim). */
import { useCustom } from "../../settings/store";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { LABEL_INFO } from "../../core/types";
import { f2ms, fpsValue, hms, layout, type Clip, type Placed } from "../../edit/model";
import { slotOf } from "../../edit/tagKeys";
import { prettyKey, tagKeyText } from "../../state/keys";
import * as ops from "../../edit/ops";
import { usePlay } from "../../state/playhead";
import { doUndo, edit, fitZoom, openDialog, project, safety, toast, useApp } from "../../state/store";
import { keepLock, moveToSafe, openMusicBoard, removeClips, run, setStar, toggleTag, trimToAction, zoomBy } from "../commands";
import { onFx, type Fx } from "../fx";
import * as engine from "../playback/engine";
import { filterActive, matches } from "../../edit/filter";
import * as dnd from "../dnd";
import { FilterBar } from "../FilterBar";
import { CUE_R, draw, overviewFrame, setImageListener, type DrawState } from "./draw";
import { cueMarks, type CueMark } from "../../sfxboard/queue";
import { addSoundHere, openSfxFor } from "../../sfxboard/jump";
import { pickPrefs } from "../../sfxboard/swipepicks/commands";
import { backend } from "../../backend";
import { frameOf, geo, laneAt, rows, sfxLanePx, snapFrame, xOf, type Geo } from "./geometry";
import { TrackHeaders } from "./TrackHeaders";
import { TrackBanner } from "./TrackBanner";
import { setWaveListener } from "./waves";
import { clipEnd, clipFrames, clipsOn, deleteClips, moveClips, razorAudio, setClipAudio, trimClip } from "../../tracks/freeClips";
import { NO_TRACKS } from "../../tracks/trackTable";
import type { AudioClip } from "../../edit/model";
import { saidIn } from "../../state/callout";
import { AudioLines, Filter, Magnet, MousePointer2, Scissors, Swords } from "lucide-react";
import { laneBlocks, laneRowCount, type LaneBlock } from "../../sfxboard/drag/laneLayout";
import { duplicateBlock, pinBlock, playFromBlock, previewBlock, removeBlock, selectBlock, useLane } from "../../sfxboard/drag/laneActions";
import { isFree, resolveCuePosition, sfxOf } from "../../sfxboard/engine/board";
import { setSfxPrefs, useSfx, useSfxPrefs } from "../../sfxboard/store";
import { sfxLaneAt } from "../../tracks/sfxSlot";
import { blockAt, blockZone, type SfxDraw } from "./sfxLane";
import { snapTargets, snapTo, type SnapTarget } from "../../sfxboard/drag/snapTargets";
import { openSpot, useSpot } from "../../sfxboard/swipepicks/spotCommands";
import { spotTime } from "../../sfxboard/swipepicks/spotMode";
import { answerAsk, dropSound, gainBlock, moveBlock, trimBlock, useLaneAsk } from "../../sfxboard/drag/dropActions";
import { guardAt } from "../../sfxboard/drag/ops";
import { cueSpan } from "../../sfxboard/drag/laneLayout";
import { ideaCtx } from "../../sfxboard/actions";
import { features } from "../../sfxboard/engine/features";
import { clock } from "../../sfxboard/engine/cues";
import { previewSound, stopPreview } from "../../sfxboard/preview";
import { sfxPrefs } from "../../sfxboard/store";
import type { Features } from "../../sfxboard/engine/cues";
import { Ic } from "../Icon";
import { elimAt, shownElims } from "./elimMarks";
import { elimWord, isElim } from "../../musicboard/elims/ops";
import { nudgeElim, useElims } from "../../musicboard/elims/store";
import { useMusicLib } from "../../musicboard/library/store";
import { ElimMenu, type EMenu } from "../musicboard/ElimMenu";

type Drag =
  | { kind: "scrub" }
  | { kind: "overview" }
  | { kind: "press"; id: string; x0: number; placed: Placed }
  | { kind: "move"; id: string; x0: number; x: number; to: number }
  | { kind: "trim"; id: string; side: "in" | "out"; x0: number; delta: number; placed: Placed }
  | { kind: "aPress"; id: string; x0: number; y0: number }
  | { kind: "aMove"; id: string; x0: number; df: number; toTrack: string | null }
  | { kind: "aTrim"; id: string; side: "in" | "out"; x0: number; df: number }
  | { kind: "sPress"; id: string; x0: number; copy: boolean }
  | { kind: "sMove"; id: string; x0: number; df: number; copy: boolean; what: string | null; targets: SnapTarget[] }
  | { kind: "sTrim"; id: string; side: "head" | "tail"; x0: number; df: number; keepStart: boolean }
  | { kind: "ePress"; id: string; x0: number; f: number; sure: boolean; df: number }
  | { kind: "sGain"; id: string; y0: number; db0: number; db: number };

/** A sound on its way in from the panel: where it would land (2.6 Drag Anywhere). */
interface ExtDrop {
  key: unknown;
  f: number;
  what: string | null;
  startF: number;
  endF: number;
  label: string;
  guard: boolean;
  targets: SnapTarget[];
  clip: { startF: number; endF: number } | null;
}

interface Menu {
  x: number;
  y: number;
  clip: Clip;
  /** Sequence frame under the mouse (for "Add sound here…"). */
  frame: number;
}

interface AMenu {
  x: number;
  y: number;
  clip: AudioClip;
}

const toBin = (t: HTMLElement) => !!t.dataset.drop?.startsWith("bin:");
const NO_BLOCKS: LaneBlock[] = [];

interface SMenu {
  x: number;
  y: number;
  id: string;
}


/** Mock builds only: every draw's cost in ms, read by the performance test (tests/e2e/perf.spec.ts). */
const DRAW_MS: number[] | null = import.meta.env.MODE === "mock" ? ((window as unknown as { __ffDrawMs: number[] }).__ffDrawMs = []) : null;

/** Memoised: it has no props, so a parent re-render (jobs ticking, toasts) never repaints it. */
export const Timeline = memo(function Timeline() {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 800, h: 220 });
  const [showFilter, setShowFilter] = useState(false);
  const filterOn = useApp((s) => filterActive(s.filter));
  const look = useCustom((s) => s.c.look);
  useCustom((s) => s.rev); // labels and colours changed: draw again
  const [menu, setMenu] = useState<Menu | null>(null);
  const [aMenu, setAMenu] = useState<AMenu | null>(null);
  const [sMenu, setSMenu] = useState<SMenu | null>(null);
  const [eMenu, setEMenu] = useState<EMenu | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; clip: Clip; ms: number } | null>(null);
  const h = useApp((s) => s.h);
  const zoom = useApp((s) => s.zoom);
  const sweepAt = useApp((s) => s.moments.sweep);
  const scrollX = useApp((s) => s.scrollX);
  const scrollY0 = useApp((s) => s.scrollY);
  const tracks = useApp((s) => s.h?.present.tracks ?? NO_TRACKS);
  const tool = useApp((s) => s.tool);
  const snapping = useApp((s) => s.prefs.snapping);
  const scale = useApp((s) => s.prefs.uiScale);
  const fightReel = usePlay((s) => s.fightReel);
  const p = h?.present;
  const L = useMemo(() => (p ? layout(p) : []), [p]);
  // 2.6 SFX lane: shown under V1 when the project has a kept sound (and Hayden hasn't hidden it).
  const sp = useSfxPrefs();
  const blocks = p && backend.sfx ? laneBlocks(p) : NO_BLOCKS;
  const laneOn = sp.lane !== false;
  const laneCollapsed = !!sp.laneCollapsed;
  const extSfx = dnd.useDragNow((s) => s.payload?.kind === "sfx-sound" || s.payload?.kind === "sfx-pin");
  const spot = useSpot((s) => s.spot);
  const ask = useLaneAsk((s) => s.ask);
  const laneShown = !!backend.sfx && laneOn && (blocks.length > 0 || extSfx || !!spot);
  const sfxH = laneShown ? sfxLanePx(laneRowCount(blocks), laneCollapsed, scale) : 0;
  // Vertical scroll is clamped to the tracks' height (V1 stays pinned).
  const g0: Geo | null = p ? { ...geo(size.w, size.h, scale, zoom, scrollX, p.seq.fps, 0), sfx: sfxH, sfxAt: sfxLaneAt(p) } : null;
  const maxY = g0 ? rows(g0, tracks).maxScrollY : 0;
  const scrollY = Math.max(0, Math.min(maxY, scrollY0));
  const g: Geo | null = g0 ? { ...g0, scrollY } : null;

  const st = useRef<{ drag: Drag | null; hover: string | null; mouseX: number | null; fx: Fx[]; dirty: boolean; raf: number; ext: ExtDrop | null }>({ drag: null, hover: null, mouseX: null, fx: [], dirty: true, raf: 0, ext: null });

  // Size
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // Clips dropped from a bin: inserted at the nearest edit point (one undo step).
  const dropAt = useRef<(d: dnd.DropDetail) => void>(() => {});
  dropAt.current = (d) => {
    if (d.payload.kind === "sfx-pin") {
      // The ♪ pin dropped on the timeline: cards for that exact spot.
      if (!g || !canvas.current) return;
      openSpot(frameOf(g, Math.max(g.head, d.clientX - canvas.current.getBoundingClientRect().left)), "pin");
      kick();
      return;
    }
    if (d.payload.kind === "sfx-sound") {
      // A sound dropped anywhere on the timeline: kept with its hit on the drop line (snapped as shown).
      const ext = st.current.ext;
      st.current.ext = null;
      stopPreview();
      if (!g || !canvas.current) return;
      const f = ext ? ext.f : frameOf(g, Math.max(g.head, d.clientX - canvas.current.getBoundingClientRect().left));
      dropSound(d.payload, f);
      kick();
      return;
    }
    if (d.payload.kind !== "clips" || d.payload.fromTimeline || !g || !canvas.current) return;
    const x = d.clientX - canvas.current.getBoundingClientRect().left;
    const cs = d.payload.clips;
    if (edit((q) => ops.insertClipsAt(q, cs, frameOf(g, Math.max(g.head, x))), "Drop clips on the timeline")) toast(`Put ${cs.length} clip${cs.length === 1 ? "" : "s"} on the timeline.`, "good", [{ label: "Undo", run: doUndo }], 4000);
  };
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const f = (e: Event) => dropAt.current((e as CustomEvent<dnd.DropDetail>).detail);
    el.addEventListener("ff-drop", f);
    return () => el.removeEventListener("ff-drop", f);
  }, []);

  // 2.6 Drag Anywhere: what a sound drag looks like right now (block offset, trim, level, ghost, drop line).
  const clipUnder = (f: number) => {
    const x = L.find((q) => q.item.kind === "clip" && q.start <= f && f < q.end);
    return x ? { startF: x.start, endF: x.end } : null;
  };
  const lineText = (f: number, what: string | null, guard: boolean) => `${p ? clock((f / fpsValue(p.seq.fps)) * 1000) : ""}${what ? ` · ${what}` : ""}${guard ? " · 🛡" : ""}`;
  const sfxLive = (d: Drag | null, ext: ExtDrop | null): Partial<SfxDraw> => ({
    drag: d?.kind === "sMove" ? { id: d.id, df: d.df, copy: d.copy } : null,
    trim: d?.kind === "sTrim" ? { id: d.id, side: d.side, df: d.df } : null,
    gainTip: d?.kind === "sGain" ? { id: d.id, db: d.db } : null,
    ghost: ext ? { startF: ext.startF, endF: ext.endF, label: ext.label } : null,
  });
  const dropLive = (d: Drag | null, ext: ExtDrop | null): Pick<SfxDraw, "line" | "hiClip"> | null => {
    if (ext) return { line: { f: ext.f, text: lineText(ext.f, ext.what, ext.guard), guard: ext.guard }, hiClip: ext.clip };
    if (d?.kind !== "sMove" || !p) return null;
    const b = blocks.find((x) => x.cue.id === d.id);
    if (!b) return null;
    const f = b.hitF + d.df;
    const g2 = guardAt(p, b.cue.category, f);
    const guard = !!g2 && !(b.cue.override && g2.clipId === b.at.clip?.id);
    return { line: { f, text: lineText(f, d.what, guard), guard }, hiClip: clipUnder(f) };
  };

  // A sound dragged in from a card or the library: ghost block, snapped drop line, and a quiet preview once the pointer rests.
  const extMove = useRef<(n: { payload: dnd.Payload | null; x: number; y: number; shift: boolean }) => void>(() => {});
  extMove.current = (n) => {
    const S = st.current;
    const pl = n.payload?.kind === "sfx-sound" ? n.payload : null;
    const r = canvas.current?.getBoundingClientRect();
    const inside = !!pl && !!r && !!g && n.x >= r.left + g.head && n.x <= r.right && n.y >= r.top && n.y <= r.bottom;
    if (!pl || !inside || !g || !r || !p) {
      if (S.ext) {
        S.ext = null;
        if (extRest.current) clearTimeout(extRest.current);
        stopPreview();
        kick();
      }
      return;
    }
    const s = useSfx.getState().byId.get(pl.soundId);
    const key = `${pl.soundId}|${pl.fromCueId ?? ""}`;
    const targets = S.ext?.key === key ? S.ext.targets : targetsFor(null);
    const sn = snapSound(Math.max(0, frameOf(g, n.x - r.left)), targets, n.shift);
    const lead = s ? Math.max(0, s.attackMs - s.headMs) : 0;
    const span = cueSpan(p, { leadMs: lead, durMs: s?.durMs ?? 500, soundStartMs: s?.headMs ?? 0 }, sn.f);
    const moved = S.ext?.f !== sn.f;
    S.ext = { key, f: sn.f, what: sn.what, startF: span.startF, endF: span.endF, label: s?.name ?? "Sound", guard: !!s && !!guardAt(p, s.category, sn.f), targets, clip: clipUnder(sn.f) };
    if (moved) {
      if (extRest.current) clearTimeout(extRest.current);
      stopPreview();
      if (s && sfxPrefs().dragPreview !== false) extRest.current = setTimeout(() => previewSound(s.id, { startMs: s.headMs, gainDb: -10, maxMs: 1500 }), 300);
    }
    kick();
  };
  const extRest = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const un = dnd.useDragNow.subscribe((n) => extMove.current(n));
    return () => {
      un();
      if (extRest.current) clearTimeout(extRest.current);
    };
  }, []);

  // The render loop: draws only when something changed (or an animation is running).
  const paint = useRef<() => void>(() => {});
  paint.current = () => {
    const c = canvas.current;
    const s = useApp.getState();
    if (!c || !g || !s.h) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(size.w * dpr) || c.height !== Math.round(size.h * dpr)) {
      c.width = Math.round(size.w * dpr);
      c.height = Math.round(size.h * dpr);
    }
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const now = performance.now();
    const S = st.current;
    S.fx = S.fx.filter((f) => now - f.at < 700);
    const d = S.drag;
    const ds: DrawState = {
      p: s.h.present,
      L,
      media: s.media,
      sel: new Set(s.sel),
      frame: usePlay.getState().frame,
      inF: s.inF,
      outF: s.outF,
      hoverId: S.hover,
      drag: d?.kind === "move" ? { kind: "move", id: d.id, x: d.x - d.x0, to: d.to } : d?.kind === "trim" ? { kind: "trim", id: d.id, side: d.side, delta: d.delta } : null,
      fx: S.fx,
      now,
      reduceMotion: s.prefs.reduceMotion,
      clipThumbs: look.clipThumbs,
      clipText: look.clipText,
      tool: s.tool,
      mouseX: S.mouseX,
      keep: filterActive(s.filter) ? (c) => matches(c, s.filter, saidIn) : null,
      aSel: new Set(s.aSel),
      aDrag: d?.kind === "aMove" ? { id: d.id, kind: "move", df: d.df, toTrack: d.toTrack } : d?.kind === "aTrim" ? { id: d.id, kind: d.side, df: d.df, toTrack: null } : null,
      sfx: laneShown ? { blocks, sel: useLane.getState().sel, collapsed: laneCollapsed, playing: useLane.getState().previewing, byHash: useSfx.getState().byHash, ...sfxLive(d, S.ext) } : null,
      sfxDrop: dropLive(d, S.ext),
      elims: shownElims(s.h.present),
      elimDrag: d?.kind === "ePress" && d.df ? { id: d.id, df: d.df } : null,
      sfxPin: useSpot.getState().spot ? { f: useSpot.getState().spot!.seqF, label: `Picks for ${spotTime(s.h.present, useSpot.getState().spot!.seqF)}` } : null,
    };
    const t0 = performance.now();
    draw(ctx, g, ds);
    if (DRAW_MS) {
      DRAW_MS.push(performance.now() - t0);
      (window as unknown as { __ffDrawEnd: number }).__ffDrawEnd = performance.now();
    }
    S.dirty = S.fx.length > 0;
  };
  const kick = () => {
    const S = st.current;
    S.dirty = true;
    if (S.raf) return;
    const loop = () => {
      S.raf = 0;
      paint.current();
      if (S.dirty) S.raf = requestAnimationFrame(loop);
    };
    S.raf = requestAnimationFrame(loop);
  };
  useEffect(() => {
    kick();
  });
  // A sound dragged in from the panel: bring the SFX lane into view if it is scrolled out (glides with Motion Full; instant otherwise).
  useEffect(() => {
    if (!extSfx || !g || !laneShown) return;
    const Rn = rows(g, tracks);
    const L = Rn.sfx;
    if (!L) return;
    const view = Rn.areaBottom - Rn.a1;
    const top = L.y + g.scrollY - Rn.a1;
    let to = g.scrollY;
    if (L.y < Rn.a1) to = top - 4 * scale;
    else if (L.y + L.h > Rn.areaBottom) to = top + L.h - view + 4 * scale;
    to = Math.max(0, Math.min(Rn.maxScrollY, Math.round(to)));
    if (to === g.scrollY) return;
    const from = g.scrollY;
    if (useApp.getState().prefs.motion !== "full") {
      useApp.setState({ scrollY: to });
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / 180);
      const e = 1 - (1 - k) * (1 - k);
      useApp.setState({ scrollY: Math.round(from + (to - from) * e) });
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extSfx]);
  useEffect(() => {
    setImageListener(kick);
    setWaveListener(kick);
    // Redraw only when something the timeline draws changed (a toast closing or a dialog opening must not repaint it).
    const a = useApp.subscribe((n, o) => {
      if (n.h !== o.h || n.media !== o.media || n.sel !== o.sel || n.aSel !== o.aSel || n.inF !== o.inF || n.outF !== o.outF || n.prefs !== o.prefs || n.tool !== o.tool || n.filter !== o.filter || n.zoom !== o.zoom || n.scrollX !== o.scrollX || n.scrollY !== o.scrollY) kick();
    });
    let lastFrame = usePlay.getState().frame;
    const b = usePlay.subscribe((s) => {
      if (s.frame === lastFrame) return;
      lastFrame = s.frame;
      // Follow the playhead while playing (page by page).
      if (s.playing) {
        const a2 = useApp.getState();
        const gg = a2.h && geo(size.w, size.h, a2.prefs.uiScale, a2.zoom, a2.scrollX, a2.h.present.seq.fps);
        if (gg) {
          const x = xOf(gg, s.frame);
          if (x > size.w - 30 || x < gg.head) useApp.setState({ scrollX: Math.max(0, a2.scrollX + (x - gg.head) - 40) });
        }
      }
      kick();
    });
    const c = onFx((f) => {
      st.current.fx.push(f);
      kick();
    });
    const lane = useLane.subscribe(kick);
    const pin = useSpot.subscribe(kick);
    const lib = useSfx.subscribe((n, o) => n.byHash !== o.byHash && kick());
    const el = useElims.subscribe(kick);
    const ml = useMusicLib.subscribe((n, o) => n.lib !== o.lib && kick());
    const S = st.current;
    return () => {
      el();
      ml();
      a();
      b();
      c();
      lane();
      pin();
      lib();
      cancelAnimationFrame(S.raf);
      S.raf = 0;
    };
  }, [size.w, size.h]);

  if (!p || !g) return null;
  const R = rows(g, tracks);
  const total = L.length ? L[L.length - 1]!.end : 0;
  const points = () => {
    const s = new Set<number>();
    for (const x of L) {
      s.add(x.start);
      s.add(x.end);
    }
    for (const m of p.seq.markers) s.add(m.frame);
    const ui = useApp.getState();
    if (ui.inF !== null) s.add(ui.inF);
    if (ui.outF !== null) s.add(ui.outF);
    return [...s];
  };
  const snap = (f: number, force = false) => (snapping || force ? snapFrame(f, points(), g) : f);

  const pos = (e: React.PointerEvent | React.MouseEvent | React.WheelEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const hitClip = (x: number, y: number): { placed: Placed; clip: Clip; edge: "in" | "out" | null } | null => {
    if (x < g.head || y < R.v1 || y > R.bottom) return null;
    // V1, or a recording's audio lane (Hayden's own tracks hold their own clips).
    if (y > R.v1 + g.v1 && laneAt(R, y)?.t.kind !== "source") return null;
    const f = frameOf(g, x);
    const pl = L.find((q) => q.start <= f && q.end > f) ?? L.find((q) => Math.abs(xOf(g, q.end) - x) < 6);
    if (!pl || pl.item.kind !== "clip") return null;
    const a = xOf(g, pl.start);
    const b = xOf(g, pl.end);
    const edgePx = Math.min(7, (b - a) / 4);
    const edge = x - a < edgePx ? "in" : b - x < edgePx ? "out" : null;
    return { placed: pl, clip: pl.item.clip, edge };
  };
  /** An SFX Board diamond under the mouse (on V1's top edge). */
  const hitMark = (x: number, y: number): CueMark | null => {
    if (x < g.head || Math.abs(y - R.v1) > CUE_R * g.scale + 3) return null;
    let best: CueMark | null = null;
    let bd = CUE_R * g.scale + 3;
    for (const m of cueMarks(p)) {
      const d = Math.abs(xOf(g, m.frame) + (m.kind === "clean" ? 6 * g.scale : 0) - x);
      if (d <= bd) [best, bd] = [m, d];
    }
    return best;
  };
  /** A clip on one of Hayden's own tracks under the mouse. */
  const hitFree = (x: number, y: number): { clip: AudioClip; edge: "in" | "out" | null; trackId: string } | null => {
    if (x < g.head) return null;
    const l = laneAt(R, y);
    if (!l || l.t.kind !== "free") return null;
    const f = frameOf(g, x);
    const c = clipsOn(p, l.t.id).find((q) => q.seqStartFrames <= f + 1 && clipEnd(p, q) >= f - 1);
    if (!c) return null;
    const a = xOf(g, c.seqStartFrames);
    const b = xOf(g, clipEnd(p, c));
    const edgePx = Math.min(7, (b - a) / 4);
    return { clip: c, edge: x - a < edgePx ? "in" : b - x < edgePx ? "out" : null, trackId: l.t.id };
  };
  /** What a dragged sound's hit may snap to, on screen now (words, voice and game hits as Hayden set them). */
  const targetsFor = (except: string | null): SnapTarget[] => {
    const sp2 = sfxPrefs();
    const ctx = ideaCtx();
    const feat = new Map<string, Features | null>();
    return snapTargets(p, {
      playhead: usePlay.getState().frame,
      except,
      f0: frameOf(g, g.head) - 1,
      f1: frameOf(g, g.width) + 1,
      words: sp2.snapWords !== false,
      voice: sp2.snapVoice !== false,
      game: sp2.snapGame !== false,
      featuresOf: (c) => {
        if (!feat.has(c.mediaKey)) feat.set(c.mediaKey, features(ctx.safety(c.mediaKey), p.segments[c.mediaKey], ctx.words(c.mediaKey), p.wordEdits));
        return feat.get(c.mediaKey) ?? null;
      },
    });
  };
  /** Snap distance: 8 px on screen, in frames. */
  const snapThr = () => Math.max(1, Math.round((8 / g.zoom) * fpsValue(p.seq.fps)));
  const snapSound = (raw: number, targets: SnapTarget[], free: boolean) => (snapping && !free ? snapTo(raw, targets, snapThr()) : { f: raw, what: null });
  /** A kept sound's block on the SFX lane under the mouse. */
  const hitBlock = (x: number, y: number): LaneBlock | null => (laneShown ? blockAt(g, R, { blocks, collapsed: laneCollapsed, sel: useLane.getState().sel }, x, y) : null);
  const scrollBy = (dy: number) => useApp.setState({ scrollY: Math.max(0, Math.min(maxY, useApp.getState().scrollY + dy)) });
  const seekTo = (f: number) => {
    void engine.seek(f).then(engine.grain);
  };

  const onDown = (e: React.PointerEvent) => {
    if (e.button === 2) return;
    setMenu(null);
    const { x, y } = pos(e);
    canvas.current!.setPointerCapture(e.pointerId);
    const S = st.current;
    if (y > g.height - g.overview - 2) {
      S.drag = { kind: "overview" };
      centreOn(overviewFrame(g, x, total));
      return;
    }
    if (x < g.head) return;
    setEMenu(null);
    const el = elimAt(g, p, x, y);
    if (el) {
      S.drag = { kind: "ePress", id: el.elim.id, x0: x, f: el.seqF, sure: isElim(el.elim), df: 0 };
      return;
    }
    const blk = tool === "select" ? hitBlock(x, y) : null;
    if (blk) {
      setSMenu(null);
      useLaneAsk.setState({ ask: null });
      selectBlock(blk.cue.id);
      const zone = blockZone(g, R, blk, laneCollapsed, x, y);
      if (zone === "head" || zone === "tail") S.drag = { kind: "sTrim", id: blk.cue.id, side: zone, x0: x, df: 0, keepStart: e.ctrlKey || e.metaKey };
      else if (zone === "gain") S.drag = { kind: "sGain", id: blk.cue.id, y0: y, db0: blk.cue.gainDb, db: blk.cue.gainDb };
      else S.drag = { kind: "sPress", id: blk.cue.id, x0: x, copy: e.altKey };
      return;
    }
    if (useLane.getState().sel) useLane.setState({ sel: null });
    const fh = hitFree(x, y);
    const lane = laneAt(R, y);
    if (fh || (lane?.t.kind === "free" && (tool === "razor" || e.altKey))) {
      if (tool === "razor" || e.altKey) {
        const f = snap(frameOf(g, x));
        if (lane && !lane.t.locked && edit((q) => razorAudio(q, f, [lane.t.id]), "Split audio clip")) toast("Split the audio clip.", "info", undefined, 2000);
        return;
      }
      const s = useApp.getState();
      const id = fh!.clip.id;
      const aSel = e.ctrlKey || e.metaKey ? (s.aSel.includes(id) ? s.aSel.filter((q) => q !== id) : [...s.aSel, id]) : s.aSel.includes(id) ? s.aSel : [id];
      useApp.setState({ aSel, sel: [], selTrack: fh!.trackId });
      if (lane?.t.locked) return;
      S.drag = fh!.edge ? { kind: "aTrim", id, side: fh!.edge, x0: x, df: 0 } : { kind: "aPress", id, x0: x, y0: y };
      return;
    }
    if (useApp.getState().aSel.length) useApp.setState({ aSel: [] });
    const mk = tool === "select" && !e.altKey ? hitMark(x, y) : null;
    if (mk) {
      openSfxFor(mk.clipId);
      return;
    }
    const hit = hitClip(x, y);
    if (y < R.v1 || !hit) {
      engine.stop();
      usePlay.getState().set({ scrubbing: true });
      S.drag = { kind: "scrub" };
      seekTo(snap(frameOf(g, x)));
      if (!hit && y >= R.v1 && !e.shiftKey) useApp.setState({ sel: [] });
      return;
    }
    if (tool === "razor" || e.altKey) {
      const f = snap(frameOf(g, x));
      engine.stop();
      void engine.seek(f).then(() => run("addEdit"));
      return;
    }
    const s = useApp.getState();
    const id = hit.clip.id;
    if (e.shiftKey && s.sel.length) {
      // Range select by timeline order
      const ids = L.filter((q) => q.item.kind === "clip").map((q) => (q.item as { clip: Clip }).clip.id);
      const a = ids.indexOf(s.sel[s.sel.length - 1]!);
      const b = ids.indexOf(id);
      useApp.setState({ sel: [...new Set([...s.sel, ...ids.slice(Math.min(a, b), Math.max(a, b) + 1)])] });
    } else if (e.ctrlKey || e.metaKey) useApp.setState({ sel: s.sel.includes(id) ? s.sel.filter((q) => q !== id) : [...s.sel, id] });
    else if (!s.sel.includes(id)) useApp.setState({ sel: [id] });
    if (hit.edge) S.drag = { kind: "trim", id, side: hit.edge, x0: x, delta: 0, placed: hit.placed };
    else S.drag = { kind: "press", id, x0: x, placed: hit.placed };
  };

  const dropIndex = (x: number) => {
    const f = frameOf(g, x);
    const i = L.findIndex((q) => (q.start + q.end) / 2 > f);
    return i < 0 ? L.length : i;
  };

  const onMove = (e: React.PointerEvent) => {
    const { x, y } = pos(e);
    const S = st.current;
    S.mouseX = x;
    const d = S.drag;
    if (!d) {
      const blk = hitBlock(x, y);
      if (blk) {
        const zone = blockZone(g, R, blk, laneCollapsed, x, y);
        canvas.current!.style.cursor = zone === "head" || zone === "tail" ? "ew-resize" : zone === "gain" ? "ns-resize" : "grab";
        canvas.current!.title =
          zone === "gain"
            ? `${blk.cue.soundName ?? "Sound"}: ${blk.cue.gainDb > 0 ? "+" : ""}${blk.cue.gainDb} dB. Drag up or down to change the level`
            : zone === "head"
              ? "Drag to trim the start (the hit stays put; hold Ctrl to keep the start instead)"
              : zone === "tail"
                ? "Drag to trim the end"
                : `${blk.cue.override ? "🛡 " : ""}${blk.cue.soundName ?? "Sound"}: drag to move (Alt: copy, Shift: no snapping), double-click to play from here, right-click for more`;
        setTip(null);
        if (S.hover) {
          S.hover = null;
          kick();
        }
        return;
      }
      const fh = hitFree(x, y);
      if (fh) {
        canvas.current!.style.cursor = tool === "razor" ? "crosshair" : fh.edge ? "ew-resize" : "grab";
        setTip(null);
        S.hover = null;
        kick();
        return;
      }
      const mk = hitMark(x, y);
      if (mk) {
        canvas.current!.style.cursor = "pointer";
        canvas.current!.title = mk.label;
        setTip(null);
        if (S.hover) {
          S.hover = null;
          kick();
        }
        return;
      }
      if (canvas.current!.title) canvas.current!.title = "";
      const el = elimAt(g, p, x, y);
      if (el) {
        canvas.current!.style.cursor = isElim(el.elim) ? "ew-resize" : "pointer";
        canvas.current!.title = isElim(el.elim) ? `${elimWord(el.elim)}: click to go there, drag to move it, right-click for more` : `${elimWord(el.elim)}: click to go there, right-click to say yes or no`;
        setTip(null);
        return;
      }
      if (canvas.current!.title) canvas.current!.title = "";
      const hit = hitClip(x, y);
      const id = hit?.clip.id ?? null;
      if (id !== S.hover) S.hover = id;
      canvas.current!.style.cursor = tool === "razor" && x > g.head ? "crosshair" : hit?.edge ? "ew-resize" : hit ? "grab" : y > g.height - g.overview - 2 ? "pointer" : "default";
      if (hit && y >= R.v1) {
        const m = p.media.find((q) => q.key === hit.clip.mediaKey);
        setTip({ x: e.clientX, y: e.clientY, clip: hit.clip, ms: m ? f2ms(hit.clip.outF - hit.clip.inF, m.fps) : 0 });
      } else setTip(null);
      kick();
      return;
    }
    setTip(null);
    if (d.kind === "aPress" && Math.abs(x - d.x0) > 4) S.drag = { kind: "aMove", id: d.id, x0: d.x0, df: 0, toTrack: null };
    const d2 = S.drag;
    if (d2?.kind === "ePress") {
      // An elim mark is moved by frames, never snapped: it says where the elim really is.
      if (d2.sure && Math.abs(x - d2.x0) > 2) d2.df = Math.round(frameOf(g, x) - frameOf(g, d2.x0));
      return kick();
    }
    if (d2?.kind === "aMove") {
      const c = p.audioClips?.find((q) => q.id === d2.id);
      if (c) {
        const raw = c.seqStartFrames + (frameOf(g, x) - frameOf(g, d2.x0));
        // Snap the clip's start (or end) to edit points and markers.
        const sStart = snap(raw);
        const sEnd = snap(raw + clipFrames(p, c)) - clipFrames(p, c);
        const to = Math.abs(sStart - raw) <= Math.abs(sEnd - raw) ? sStart : sEnd;
        d2.df = to - c.seqStartFrames;
        const l = laneAt(R, y);
        d2.toTrack = l && l.t.kind === "free" && l.t.id !== c.trackId ? l.t.id : null;
      }
      kick();
      return;
    }
    if (d2?.kind === "aTrim") {
      const c = p.audioClips?.find((q) => q.id === d2.id);
      if (c) {
        const edgeF = d2.side === "in" ? c.seqStartFrames : clipEnd(p, c);
        d2.df = snap(edgeF + frameOf(g, x) - frameOf(g, d2.x0)) - edgeF;
      }
      kick();
      return;
    }
    if (d.kind === "sPress" && Math.abs(x - d.x0) > 4) {
      canvas.current!.style.cursor = "grabbing";
      S.drag = { kind: "sMove", id: d.id, x0: d.x0, df: 0, copy: d.copy, what: null, targets: targetsFor(d.copy ? null : d.id) };
    }
    const d3 = S.drag;
    if (d3?.kind === "sMove") {
      const b = blocks.find((q) => q.cue.id === d3.id);
      if (b) {
        const sn = snapSound(Math.max(0, b.hitF + frameOf(g, x) - frameOf(g, d3.x0)), d3.targets, e.shiftKey);
        d3.df = sn.f - b.hitF;
        d3.what = sn.what;
      }
      kick();
      return;
    }
    if (d3?.kind === "sTrim") {
      d3.df = frameOf(g, x) - frameOf(g, d3.x0);
      kick();
      return;
    }
    if (d3?.kind === "sGain") {
      d3.db = Math.round(Math.max(-30, Math.min(12, d3.db0 + (d3.y0 - y) / 3)) * 2) / 2;
      kick();
      return;
    }
    if (d.kind === "aPress" || d.kind === "sPress") return;
    if (d.kind === "scrub") seekTo(snap(frameOf(g, x)));
    else if (d.kind === "overview") centreOn(overviewFrame(g, x, total));
    else if (d.kind === "press" && Math.abs(x - d.x0) > 5) S.drag = { kind: "move", id: d.id, x0: d.x0, x, to: dropIndex(x) };
    else if (d.kind === "move") {
      d.x = x;
      d.to = dropIndex(x);
      // Dragged off the timeline onto a bin: light it up (dropping files the clip there).
      dnd.hover(y < 0 || y > size.h || x < 0 || x > size.w ? e.clientX : null, e.clientY, toBin);
    } else if (d.kind === "trim") {
      const target = snap(frameOf(g, x));
      d.delta = d.side === "out" ? target - d.placed.end : target - d.placed.start;
    }
    kick();
  };

  const onUp = (e: React.PointerEvent) => {
    const S = st.current;
    const d = S.drag;
    S.drag = null;
    usePlay.getState().set({ scrubbing: false });
    if (!d) return;
    if (d.kind === "aMove") {
      const ids = useApp.getState().aSel.includes(d.id) ? useApp.getState().aSel : [d.id];
      if ((d.df !== 0 || d.toTrack) && !edit((q) => moveClips(q, ids, d.df, ids.length === 1 ? d.toTrack : null), "Move audio clip")) toast("There's already a clip there: audio clips on one track can't overlap.", "warn", undefined, 3500);
      kick();
      return;
    }
    if (d.kind === "aTrim") {
      if (d.df !== 0) edit((q) => trimClip(q, d.id, d.side, d.df), "Trim audio clip");
      kick();
      return;
    }
    if (d.kind === "sMove") {
      const b = blocks.find((q) => q.cue.id === d.id);
      if (b && (d.df !== 0 || d.copy)) moveBlock(d.id, b.hitF + d.df, d.copy);
      return kick();
    }
    if (d.kind === "sTrim") {
      const b = blocks.find((q) => q.cue.id === d.id);
      if (b && d.df !== 0) {
        const ms = (d.df / fpsValue(p.seq.fps)) * 1000;
        trimBlock(d.id, d.side, d.side === "head" ? b.cue.soundStartMs + ms : (b.cue.soundEndMs ?? b.cue.durMs) + ms, d.keepStart);
      }
      return kick();
    }
    if (d.kind === "sGain") {
      if (d.db !== d.db0) gainBlock(d.id, d.db);
      return kick();
    }
    if (d.kind === "ePress") {
      if (d.df) nudgeElim(d.id, d.df);
      else {
        engine.stop();
        seekTo(d.f);
      }
      return kick();
    }
    if (d.kind === "aPress" || d.kind === "sPress") return kick();
    if (d.kind === "move" && dnd.dropTargetAt(e.clientX, e.clientY)?.dataset.drop?.startsWith("bin:")) {
      const ids = useApp.getState().sel.includes(d.id) ? useApp.getState().sel : [d.id];
      const cs = ids.map((id) => ops.findClip(p, id)).filter((c): c is Clip => !!c);
      dnd.drop({ kind: "clips", clips: cs, fromTimeline: true }, e.clientX, e.clientY, toBin);
    } else if (d.kind === "move") {
      dnd.hover(null);
      const before = new Map(L.filter((q) => q.item.kind === "clip").map((q) => [(q.item as { clip: Clip }).clip.id, q.start]));
      if (edit((q) => ops.moveTo(q, d.id, d.to), "Move clip")) st.current.fx.push({ kind: "ripple", at: performance.now(), from: before });
    } else if (d.kind === "trim" && d.delta !== 0) {
      const c = (d.placed.item as { clip: Clip }).clip;
      const m = p.media.find((q) => q.key === c.mediaKey);
      if (m) {
        const srcPerSeq = (m.fps[0] / m.fps[1]) / (p.seq.fps[0] / p.seq.fps[1]);
        const srcF = d.side === "out" ? c.outF + d.delta * srcPerSeq : c.inF + d.delta * srcPerSeq;
        let problem: ops.Problem = null;
        edit((q) => {
          const r = ops.trimEdge(q, c.id, d.side, srcF, safety);
          problem = r.problem;
          return r.p;
        }, "Trim clip");
        if (problem) toast(problem === "word" ? "⚠ That trim lands in the middle of a word." : "⚠ That trim lands in the middle of the action.", "warn", [{ label: "Move to nearest safe point", run: () => moveToSafe(c.id) }], 8000);
      }
    } else if (d.kind === "press") {
      void e;
    }
    kick();
  };

  const onWheel = (e: React.WheelEvent) => {
    const { x, y } = pos(e);
    // Alt+wheel (or the wheel over the track headers) scrolls the audio tracks up and down.
    if ((e.altKey || x < g.head) && y > R.a1) return scrollBy(e.deltaY);
    if (e.ctrlKey || e.metaKey) {
      zoomBy(e.deltaY < 0 ? 1.2 : 1 / 1.2, frameOf(g, Math.max(g.head, x)));
    } else {
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      useApp.setState({ scrollX: Math.max(0, useApp.getState().scrollX + d) });
    }
  };

  const centreOn = (f: number) => {
    const s = useApp.getState();
    const t = f2ms(f, p.seq.fps) / 1000;
    useApp.setState({ scrollX: Math.max(0, t * s.zoom - (size.w - g.head) / 2) });
  };

  const onContext = (e: React.MouseEvent) => {
    e.preventDefault();
    const { x, y } = pos(e);
    setEMenu(null);
    const el = elimAt(g, p, x, y);
    if (el) {
      setMenu(null);
      setAMenu(null);
      setSMenu(null);
      return setEMenu({ x: e.clientX, y: e.clientY, id: el.elim.id });
    }
    const blk = hitBlock(x, y);
    if (blk) {
      setMenu(null);
      setAMenu(null);
      selectBlock(blk.cue.id);
      return setSMenu({ x: e.clientX, y: e.clientY, id: blk.cue.id });
    }
    setSMenu(null);
    const fh = hitFree(x, y);
    if (fh) {
      setMenu(null);
      if (!useApp.getState().aSel.includes(fh.clip.id)) useApp.setState({ aSel: [fh.clip.id], sel: [] });
      return setAMenu({ x: e.clientX, y: e.clientY, clip: fh.clip });
    }
    const hit = hitClip(x, y);
    if (!hit) return setMenu(null);
    if (!useApp.getState().sel.includes(hit.clip.id)) useApp.setState({ sel: [hit.clip.id] });
    setMenu({ x: e.clientX, y: e.clientY, clip: hit.clip, frame: frameOf(g, x) });
  };

  const onDouble = (e: React.MouseEvent) => {
    const { x, y } = pos(e);
    const blk = hitBlock(x, y);
    if (blk) return playFromBlock(blk.cue.id);
    const hit = hitClip(x, y);
    if (hit) {
      engine.stop();
      seekTo(hit.placed.start);
    }
  };

  const sug = ops.suggestedCuts(p);
  const runtime = ops.runtimeMs(p);
  const target = p.settings.targetRuntimeMs;

  return (
    <div className="panel panel-timeline" data-panel="timeline" onPointerEnter={() => useApp.setState({ hoverPanel: "timeline" })}>
      <div className="panel-head tl-head">
        <h2>Timeline</h2>
        <div className="seg-btns" role="group" aria-label="Tools">
          <button className={`btn small ${tool === "select" ? "on" : ""}`} onClick={() => run("toolSelect")} title="Selection tool (V)" aria-pressed={tool === "select"}>
            <Ic i={MousePointer2} /> Select
          </button>
          <button className={`btn small ${tool === "razor" ? "on" : ""}`} onClick={() => run("toolRazor")} title="Razor (C)" aria-pressed={tool === "razor"} data-testid="tool-razor">
            <Ic i={Scissors} /> Razor
          </button>
        </div>
        <button className={`btn small ${snapping ? "on" : ""}`} onClick={() => run("snapping")} title="Snapping (S)" aria-pressed={snapping}>
          <Ic i={Magnet} /> Snap
        </button>
        <button className={`btn small ${fightReel ? "on" : ""}`} onClick={() => run("fightReel")} title="Fight reel: play only fights (F)" aria-pressed={fightReel}>
          <Ic i={Swords} /> Fight reel
        </button>
        {backend.sfx ? (
          <button className={`btn small ${laneOn ? "on" : ""}`} onClick={() => setSfxPrefs({ lane: !laneOn })} title="SFX lane: your kept sounds as blocks under the picture" aria-pressed={laneOn} data-testid="sfx-lane-toggle">
            <Ic i={AudioLines} /> SFX lane
          </button>
        ) : null}
        <button className={`btn small ${showFilter || filterOn ? "on" : ""}`} onClick={() => setShowFilter(!showFilter)} title="Filter: dim clips that don't match a label, tag or note" aria-pressed={showFilter} data-testid="timeline-filter-toggle">
          <Ic i={Filter} /> Filter{filterOn ? " ●" : ""}
        </button>
        <span className="sep" />
        <span className="tl-sug" data-testid="suggested-cuts" title="Clips the analysis suggests cutting (hatched red)">
          Suggested cuts: <b>{sug.clips.length}</b> · {hms(sug.ms)}
        </span>
        <span className="grow" />
        <RuntimeMeter ms={runtime} target={target} />
        <button className="btn small ghost" onClick={() => zoomBy(1 / 1.5)} title="Zoom out (−)" aria-label="Zoom out">
          −
        </button>
        <input type="range" min={-4} max={6} step={0.01} value={Math.log(zoom) / Math.log(2)} onChange={(e) => zoomBy(Math.pow(2, Number(e.target.value)) / zoom)} aria-label="Zoom" className="tl-zoom" />
        <button className="btn small ghost" onClick={() => zoomBy(1.5)} title="Zoom in (=)" aria-label="Zoom in">
          +
        </button>
        <button className="btn small" onClick={fitZoom} title="Zoom to fit (\)">
          Fit
        </button>
      </div>
      {showFilter ? <FilterBar compact /> : null}
      <TrackBanner />
      <div className="tl-canvas" ref={wrap} data-timeline data-drop="timeline">
        {sweepAt ? <div key={sweepAt} className="tl-sweep" aria-hidden /> : null}
        {!L.length ? (
          <div className="empty tl-empty">
            <h3>Drop a recording here, or press Ctrl+I. Eclipse Slash will find the fights.</h3>
            <p>It lays the recording out already split into fights, talk, quiet play and downtime. Nothing gets cut until you say so.</p>
            <div className="row">
              <button className="btn primary" onClick={() => run("import")}>
                Add recordings… <kbd>Ctrl+I</kbd>
              </button>
            </div>
          </div>
        ) : null}
        <canvas
          ref={canvas}
          style={{ width: size.w, height: size.h, display: L.length ? "block" : "none" }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onPointerLeave={() => {
            st.current.mouseX = null;
            st.current.hover = null;
            setTip(null);
            kick();
          }}
          onWheel={onWheel}
          onContextMenu={onContext}
          onDoubleClick={onDouble}
          data-testid="timeline-canvas"
          data-head={g.head}
          aria-label="Timeline. Use the keyboard shortcuts to edit; press ? for the list."
          role="application"
        />
        {L.length || tracks.length ? <TrackHeaders R={R} head={g.head} wrapTop={() => wrap.current?.getBoundingClientRect().top ?? 0} onScroll={scrollBy} /> : null}
        {tip && !menu ? <ClipTip {...tip} /> : null}
        {menu ? <ClipMenu menu={menu} close={() => setMenu(null)} /> : null}
        {aMenu ? <AudioClipMenu menu={aMenu} close={() => setAMenu(null)} /> : null}
        {sMenu ? <SfxBlockMenu menu={sMenu} close={() => setSMenu(null)} /> : null}
        {eMenu ? <ElimMenu menu={eMenu} close={() => setEMenu(null)} /> : null}
        {ask ? <LaneAsk text={ask.text} left={Math.max(g.head, Math.min(size.w - 360, xOf(g, ask.frame) - 120))} top={R.sfx ? Math.max(R.a1, R.sfx.y) : 8} /> : null}
      </div>
    </div>
  );
});

/** The one-line question for a comedy sound dropped on a protected clip (Enter = add anyway, Esc = cancel). */
function LaneAsk({ text, left, top }: { text: string; left: number; top: number }) {
  const yes = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    yes.current?.focus();
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        answerAsk(e.key === "Enter");
      }
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, []);
  return (
    <div className="tl-sfx-ask" role="alertdialog" aria-label={text} style={{ left, top }} data-testid="sfx-ask">
      <span>🛡 {text}</span>
      <button ref={yes} className="btn small primary" onClick={() => answerAsk(true)} data-testid="sfx-ask-yes">
        Add anyway
      </button>
      <button className="btn small ghost" onClick={() => answerAsk(false)} data-testid="sfx-ask-no">
        Cancel
      </button>
    </div>
  );
}

function AudioClipMenu({ menu, close }: { menu: AMenu; close: () => void }) {
  const p = project();
  const c = p.audioClips?.find((x) => x.id === menu.clip.id) ?? menu.clip;
  const ids = useApp.getState().aSel.length ? useApp.getState().aSel : [c.id];
  const file = p.audioFiles?.find((f) => f.key === c.mediaId);
  useEffect(() => {
    const h = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest(".menu")) close();
    };
    const k = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("pointerdown", h);
    window.addEventListener("keydown", k);
    return () => {
      window.removeEventListener("pointerdown", h);
      window.removeEventListener("keydown", k);
    };
  }, [close]);
  const item = (label: string, f: () => void, testId?: string, danger = false) => (
    <button
      className={`menu-item ${danger ? "danger" : ""}`}
      onClick={() => {
        close();
        f();
      }}
      data-testid={testId}
    >
      <span>{label}</span>
    </button>
  );
  const gain = (d: number) => edit((q) => setClipAudio(q, ids, { gainDb: Math.round(((q.audioClips?.find((x) => x.id === c.id)?.gainDb ?? 0) + d) * 10) / 10 }), "Clip gain");
  const fades = (ms: number) => edit((q) => setClipAudio(q, ids, { fadeInMs: ms, fadeOutMs: ms }), ms ? "Add fades" : "Remove fades");
  return (
    <div className="menu" style={{ left: Math.min(window.innerWidth - 260, menu.x), top: Math.min(window.innerHeight - 340, menu.y) }} role="menu" data-testid="audio-clip-menu">
      <div className="menu-label faint">
        {file?.name ?? "Audio clip"} · {c.gainDb > 0 ? "+" : ""}
        {c.gainDb.toFixed(1)} dB
      </div>
      {item("Louder (+3 dB)", () => gain(3), "aclip-louder")}
      {item("Quieter (−3 dB)", () => gain(-3), "aclip-quieter")}
      {item("Gain back to 0 dB", () => edit((q) => setClipAudio(q, ids, { gainDb: 0 }), "Clip gain"))}
      <div className="menu-sep" />
      {item("Fade in and out (1 s)", () => fades(1000), "aclip-fade")}
      {item("Fade in only (1 s)", () => edit((q) => setClipAudio(q, ids, { fadeInMs: 1000 }), "Fade in"))}
      {item("Fade out only (1 s)", () => edit((q) => setClipAudio(q, ids, { fadeOutMs: 1000 }), "Fade out"))}
      {item("No fades", () => fades(0))}
      <div className="menu-sep" />
      {item("Split at the playhead", () => edit((q) => razorAudio(q, usePlay.getState().frame, [c.trackId]), "Split audio clip"))}
      {item("Delete", () => {
        edit((q) => deleteClips(q, ids), ids.length === 1 ? "Delete audio clip" : `Delete ${ids.length} audio clips`);
        useApp.setState({ aSel: [] });
      }, "aclip-delete", true)}
    </div>
  );
}

/** Right-click on a kept sound's block on the SFX lane. */
function SfxBlockMenu({ menu, close }: { menu: SMenu; close: () => void }) {
  const p = project();
  const q = sfxOf(p).cues.find((x) => x.id === menu.id && x.status === "approved");
  const at = q ? resolveCuePosition(p, q) : null;
  useEffect(() => {
    const h = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest(".menu")) close();
    };
    const k = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("pointerdown", h);
    window.addEventListener("keydown", k);
    return () => {
      window.removeEventListener("pointerdown", h);
      window.removeEventListener("keydown", k);
    };
  }, [close]);
  if (!q || !at) return null;
  const item = (label: string, f: () => void, testId: string, key?: string, danger = false, disabled = false, title?: string) => (
    <button
      className={`menu-item ${danger ? "danger" : ""}`}
      disabled={disabled}
      title={title}
      onClick={() => {
        close();
        f();
      }}
      data-testid={testId}
    >
      <span>{label}</span>
      {key ? <kbd>{key}</kbd> : null}
    </button>
  );
  const free = isFree(q);
  const where = !at.clip ? "On a gap, pinned to the timeline" : free ? "Pinned to the timeline time" : "Pinned to the footage";
  return (
    <div className="menu" style={{ left: Math.min(window.innerWidth - 270, menu.x), top: Math.min(window.innerHeight - 300, menu.y) }} role="menu" data-testid="sfx-block-menu">
      <div className="menu-label faint">
        {q.override ? "🛡 " : ""}
        {q.soundName ?? "Sound"} · {q.gainDb > 0 ? "+" : ""}
        {q.gainDb.toFixed(1)} dB
      </div>
      <div className="menu-label faint" data-testid="sfx-block-where">
        {where}
      </div>
      {item("Preview the sound", () => previewBlock(q.id), "sblk-preview")}
      {item("Play from here", () => playFromBlock(q.id), "sblk-play", "Double-click")}
      <div className="menu-sep" />
      {free
        ? item("Pin to footage", () => pinBlock(q.id, "footage"), "sblk-pin-footage", undefined, false, !at.clip, at.clip ? "It moves with this moment when you edit." : "No footage under this sound to pin it to.")
        : item("Pin to timeline time", () => pinBlock(q.id, "timeline"), "sblk-pin-timeline", undefined, false, false, "It stays at this time when you edit the clips under it.")}
      {item("Suggest for this spot", () => openSpot(at.seqF, "block", q.id), "sblk-suggest", undefined, false, false, "Three cards for this exact spot; keeping one swaps it in, same timing.")}
      {item("Swap sound…", () => openSpot(at.seqF, "block", q.id, true), "sblk-swap", undefined, false, false, "Pick any sound from your library for this spot; same timing.")}
      {item("Duplicate", () => duplicateBlock(q.id), "sblk-duplicate")}
      <div className="menu-sep" />
      {item("Remove the sound", () => removeBlock(q.id), "sblk-remove", "Del", true)}
    </div>
  );
}

function RuntimeMeter({ ms, target }: { ms: number; target: number }) {
  const pct = Math.min(1.5, ms / Math.max(1, target));
  const over = ms > target;
  return (
    <div className={`runtime ${over ? "over" : ""}`} title={`Runtime of the clips on the timeline. Target ${hms(target)}.`} data-testid="runtime">
      <span className="mono">{hms(ms)}</span>
      <span className="runtime-bar">
        <span style={{ width: `${Math.min(100, pct * 66.7)}%` }} />
        <i style={{ left: "66.7%" }} />
      </span>
      <span className="faint mono">/ {hms(target)}</span>
    </div>
  );
}

function ClipTip({ x, y, clip, ms }: { x: number; y: number; clip: Clip; ms: number }) {
  const info = LABEL_INFO[clip.label];
  const seg = project().segments[clip.mediaKey]?.find((s) => s.id === clip.segId);
  const sug = ops.suggestion(clip);
  return (
    <div className="tl-tip" style={{ left: Math.min(window.innerWidth - 300, x + 14), top: Math.max(8, y - 96) }} role="tooltip">
      <div className="row">
        <span className="label-pill" style={{ background: info.color }}>
          {info.glyph} {info.name}
        </span>
        <span className="mono dim">{hms(ms)}</span>
        {clip.reaction ? <span className="chip" style={{ color: "var(--gold)" }}>★ REACTION</span> : null}
      </div>
      <div className="dim">{info.plain}</div>
      {seg && seg.hits ? <div className="mono">≈ {seg.hits} shot-like sound{seg.hits === 1 ? "" : "s"}</div> : null}
      {sug !== "none" ? <div className={sug === "cut" ? "tip-cut" : "tip-keep"}>Suggestion: {sug === "cut" ? "cut it" : "keep it"}</div> : null}
    </div>
  );
}

function ClipMenu({ menu, close }: { menu: Menu; close: () => void }) {
  const km = useApp((s) => s.keymap);
  const p = project();
  const c = ops.findClip(p, menu.clip.id) ?? menu.clip;
  const ids = useApp.getState().sel.length ? useApp.getState().sel : [c.id];
  const item = (label: string, f: () => void, key?: string, danger = false) => (
    <button
      className={`menu-item ${danger ? "danger" : ""}`}
      onClick={() => {
        close();
        f();
      }}
    >
      <span>{label}</span>
      {key ? <kbd>{key}</kbd> : null}
    </button>
  );
  useEffect(() => {
    const h = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest(".menu")) close();
    };
    const k = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("pointerdown", h);
    window.addEventListener("keydown", k);
    return () => {
      window.removeEventListener("pointerdown", h);
      window.removeEventListener("keydown", k);
    };
  }, [close]);
  return (
    <div className="menu" style={{ left: Math.min(window.innerWidth - 240, menu.x), top: Math.min(window.innerHeight - 380, menu.y) }} role="menu">
      {item(c.locked ? "Unlock" : "Keep and lock", () => keepLock(ids), "Ctrl+L")}
      {item(c.starred ? "Remove star" : "Star ★", () => setStar(ids))}
      {item("Trim to the action", () => trimToAction(ids), "T")}
      {item("Open in Source monitor", () => {
        const m = p.media.find((x) => x.key === c.mediaKey);
        if (m) useApp.setState({ source: { key: m.key, inF: c.inF, outF: c.outF, frame: c.inF }, monitor: "source" });
      })}
      {item("Add marker here", () => run("marker"), "M")}
      {backend.sfx ? (
        <>
          {item(pickPrefs().view === "list" ? "Suggest sounds" : "Pick sounds (swipe)", () => openSfxFor(c.id), "G")}
          {item("Pick sounds for this spot", () => openSpot(menu.frame, "pin"), "Ctrl+G")}
          {item("Add sound here…", () => {
            const pl = layout(p).find((x) => x.item.kind === "clip" && x.item.clip.id === c.id);
            const m = p.media.find((x) => x.key === c.mediaKey);
            if (!pl || !m) return;
            const into = Math.max(0, Math.min(pl.end - pl.start - 1, menu.frame - pl.start));
            const ratio = (c.outF - c.inF) / Math.max(1, pl.end - pl.start);
            addSoundHere(c.id, f2ms(c.inF + Math.round(into * ratio), m.fps));
          })}
        </>
      ) : null}
      {backend.music ? item("Pick music (swipe)", () => openMusicBoard(ids), prettyKey(km.musicBoard[0] ?? "")) : null}
      <div className="menu-sep" />
      <div className="menu-tags">
        {p.tags.slice(0, 8).map((t) => (
          <button
            key={t.id}
            className={`tag-btn ${c.tags.includes(t.id) ? "on" : ""}`}
            onClick={() => {
              toggleTag(t.id, ids);
              close();
            }}
            title={tagKeyText(km, slotOf(p.tags, t.id)) ? `${t.name} (${tagKeyText(km, slotOf(p.tags, t.id))})` : t.name}
          >
            <span className="tag-dot" style={{ background: t.color }} />
            {t.name}
          </button>
        ))}
      </div>
      <div className="menu-sep" />
      {item("Lift (leave a gap)", () => removeClips(ids, false), "Del", c.label === "FIGHT")}
      {item("Ripple delete", () => removeClips(ids, true), "Shift+Del", true)}
      {c.unsafe ? item("Move to nearest safe point", () => moveToSafe(c.id)) : null}
      {item("Show details…", () => openDialog({ kind: "confirm", title: "Clip details", body: details(c), ok: "Close", run: () => {} }))}
    </div>
  );
}

function details(c: Clip): string {
  const p = project();
  const seg = p.segments[c.mediaKey]?.find((s) => s.id === c.segId);
  const m = p.media.find((x) => x.key === c.mediaKey);
  const lines = [`Recording: ${m?.name ?? c.mediaKey}`, `Source frames: ${c.inF}–${c.outF}${m ? ` (${hms(f2ms(c.inF, m.fps))}–${hms(f2ms(c.outF, m.fps))})` : ""}`];
  if (seg) {
    lines.push(`Confidence: ${seg.confidence}`, `Intensity: ${seg.intensity}/5`, `≈ ${seg.hits} shot-like sounds, ${seg.booms} rumbles`, `Talk: ${hms(seg.talkMs)}`);
    lines.push(...seg.evidence.map((e) => `• ${e}`));
  }
  return lines.join("\n");
}

