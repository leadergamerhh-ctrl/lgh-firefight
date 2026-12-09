/** The timeline panel: toolbar plus the canvas (scrub, select, razor, drag to reorder, drag edges to trim). */
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { LABEL_INFO } from "../../core/types";
import { f2ms, hms, layout, type Clip, type Placed } from "../../edit/model";
import * as ops from "../../edit/ops";
import { usePlay } from "../../state/playhead";
import { doUndo, edit, fitZoom, openDialog, project, safety, toast, useApp } from "../../state/store";
import { keepLock, moveToSafe, removeClips, run, setStar, toggleTag, trimToAction, zoomBy } from "../commands";
import { onFx, type Fx } from "../fx";
import * as engine from "../playback/engine";
import { filterActive, matches } from "../../edit/filter";
import * as dnd from "../dnd";
import { FilterBar } from "../FilterBar";
import { draw, overviewFrame, setImageListener, type DrawState } from "./draw";
import { frameOf, geo, rows, snapFrame, xOf, type Geo } from "./geometry";
import { saidIn } from "../../state/callout";

type Drag =
  | { kind: "scrub" }
  | { kind: "overview" }
  | { kind: "press"; id: string; x0: number; placed: Placed }
  | { kind: "move"; id: string; x0: number; x: number; to: number }
  | { kind: "trim"; id: string; side: "in" | "out"; x0: number; delta: number; placed: Placed };

interface Menu {
  x: number;
  y: number;
  clip: Clip;
}

const toBin = (t: HTMLElement) => !!t.dataset.drop?.startsWith("bin:");


/** Mock builds only: every draw's cost in ms, read by the performance test (tests/e2e/perf.spec.ts). */
const DRAW_MS: number[] | null = import.meta.env.MODE === "mock" ? ((window as unknown as { __ffDrawMs: number[] }).__ffDrawMs = []) : null;

/** Memoised: it has no props, so a parent re-render (jobs ticking, toasts) never repaints it. */
export const Timeline = memo(function Timeline() {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 800, h: 220 });
  const [showFilter, setShowFilter] = useState(false);
  const filterOn = useApp((s) => filterActive(s.filter));
  const [menu, setMenu] = useState<Menu | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; clip: Clip; ms: number } | null>(null);
  const h = useApp((s) => s.h);
  const zoom = useApp((s) => s.zoom);
  const scrollX = useApp((s) => s.scrollX);
  const tool = useApp((s) => s.tool);
  const snapping = useApp((s) => s.prefs.snapping);
  const scale = useApp((s) => s.prefs.uiScale);
  const fightReel = usePlay((s) => s.fightReel);
  const p = h?.present;
  const L = useMemo(() => (p ? layout(p) : []), [p]);
  const g: Geo | null = p ? geo(size.w, size.h, scale, zoom, scrollX, p.seq.fps) : null;

  const st = useRef<{ drag: Drag | null; hover: string | null; mouseX: number | null; fx: Fx[]; dirty: boolean; raf: number }>({ drag: null, hover: null, mouseX: null, fx: [], dirty: true, raf: 0 });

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
      tool: s.tool,
      mouseX: S.mouseX,
      keep: filterActive(s.filter) ? (c) => matches(c, s.filter, saidIn) : null,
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
  useEffect(() => {
    setImageListener(kick);
    // Redraw only when something the timeline draws changed (a toast closing or a dialog opening must not repaint it).
    const a = useApp.subscribe((n, o) => {
      if (n.h !== o.h || n.media !== o.media || n.sel !== o.sel || n.inF !== o.inF || n.outF !== o.outF || n.prefs !== o.prefs || n.tool !== o.tool || n.filter !== o.filter || n.zoom !== o.zoom || n.scrollX !== o.scrollX) kick();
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
    const S = st.current;
    return () => {
      a();
      b();
      c();
      cancelAnimationFrame(S.raf);
      S.raf = 0;
    };
  }, [size.w, size.h]);

  if (!p || !g) return null;
  const R = rows(g);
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
    const f = frameOf(g, x);
    const pl = L.find((q) => q.start <= f && q.end > f) ?? L.find((q) => Math.abs(xOf(g, q.end) - x) < 6);
    if (!pl || pl.item.kind !== "clip") return null;
    const a = xOf(g, pl.start);
    const b = xOf(g, pl.end);
    const edgePx = Math.min(7, (b - a) / 4);
    const edge = x - a < edgePx ? "in" : b - x < edgePx ? "out" : null;
    return { placed: pl, clip: pl.item.clip, edge };
  };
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
    const { x } = pos(e);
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
    const hit = hitClip(x, y);
    if (!hit) return setMenu(null);
    if (!useApp.getState().sel.includes(hit.clip.id)) useApp.setState({ sel: [hit.clip.id] });
    setMenu({ x: e.clientX, y: e.clientY, clip: hit.clip });
  };

  const onDouble = (e: React.MouseEvent) => {
    const { x, y } = pos(e);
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
            ➤ Select
          </button>
          <button className={`btn small ${tool === "razor" ? "on" : ""}`} onClick={() => run("toolRazor")} title="Razor (C)" aria-pressed={tool === "razor"} data-testid="tool-razor">
            ✂ Razor
          </button>
        </div>
        <button className={`btn small ${snapping ? "on" : ""}`} onClick={() => run("snapping")} title="Snapping (S)" aria-pressed={snapping}>
          ⌁ Snap
        </button>
        <button className={`btn small ${fightReel ? "on" : ""}`} onClick={() => run("fightReel")} title="Fight reel: play only fights (F)" aria-pressed={fightReel}>
          ✕ Fight reel
        </button>
        <button className={`btn small ${showFilter || filterOn ? "on" : ""}`} onClick={() => setShowFilter(!showFilter)} title="Filter: dim clips that don't match a label, tag or note" aria-pressed={showFilter} data-testid="timeline-filter-toggle">
          ⚲ Filter{filterOn ? " ●" : ""}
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
      <div className="tl-canvas" ref={wrap} data-timeline data-drop="timeline">
        {!L.length ? (
          <div className="empty tl-empty">
            <h3>Drop a recording here, or press Ctrl+I. Firefight will find the fights.</h3>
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
          aria-label="Timeline. Use the keyboard shortcuts to edit; press ? for the list."
          role="application"
        />
        {tip && !menu ? <ClipTip {...tip} /> : null}
        {menu ? <ClipMenu menu={menu} close={() => setMenu(null)} /> : null}
      </div>
    </div>
  );
});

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
      <div className="menu-sep" />
      <div className="menu-tags">
        {p.tags.slice(0, 8).map((t, i) => (
          <button
            key={t.id}
            className={`tag-btn ${c.tags.includes(t.id) ? "on" : ""}`}
            onClick={() => {
              toggleTag(t.id, ids);
              close();
            }}
            title={`${t.name} (${i + 1})`}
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

