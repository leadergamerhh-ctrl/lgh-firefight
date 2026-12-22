/**
 * Callout: the words of the current timeline, laid out like a script. Paragraphs per speaker with the clip's colour
 * bar; the word under the playhead lights up; select words and press Delete to ripple-cut them into the Cut pile;
 * ✂ pills put them back; double-click fixes a word; Ctrl+F searches; Clean up removes pauses and fillers in one
 * undo step. A virtual list keeps a six-hour session as light as a six-minute one.
 */
import { useCustom } from "../../settings/store";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LABEL_INFO } from "../../core/types";
import { buildDoc, type Paragraph, type Removal, type SeqWord, type Token } from "../../callout/core";
import { UNSURE_CONF, shown } from "../../callout/types";
import { findClip } from "../../edit/ops";
import { layout, type Project } from "../../edit/model";
import { usePlay } from "../../state/playhead";
import { openDialog, toast, useApp } from "../../state/store";
import * as C from "../../state/callout";
import { CleanupSheet } from "./CleanupSheet";
import { SearchBar } from "./SearchBar";
import { ArrowLeftRight, Search, Sparkles } from "lucide-react";
import { Ic } from "../Icon";
import { Logo } from "../Logo";

const NO_EDITS: Record<string, string> = {};

export function CalloutPanel() {
  const p = useApp((s) => s.h?.present);
  const transcripts = C.useCallout((s) => s.transcripts);
  const cleanup = C.useCallout((s) => s.cleanup);
  const search = C.useCallout((s) => s.search);
  const idx = useMemo(() => C.wordIndex(transcripts), [transcripts]);
  const sw = useMemo(() => (p ? C.seqWords(p, idx) : []), [p, idx]);
  const doc = useMemo(() => (p ? buildDoc(p, sw) : []), [p, sw]);
  const box = useRef<HTMLDivElement>(null);
  if (!p) return null;
  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input, textarea, select")) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const st = C.useCallout.getState();
    if (ctrl && e.key.toLowerCase() === "f") {
      e.preventDefault();
      e.stopPropagation();
      C.useCallout.setState({ search: { ...st.search, open: true } });
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && !ctrl && !e.altKey && st.sel) {
      e.preventDefault();
      e.stopPropagation();
      C.deleteSelected();
      return;
    }
    if (e.key === "Tab" && !ctrl && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      jumpSuggestion(sw, doc, e.shiftKey ? -1 : 1);
      return;
    }
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && st.sel && !ctrl && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      const d = e.key === "ArrowLeft" ? -1 : 1;
      const b = Math.max(0, Math.min(sw.length - 1, st.sel.b + d));
      C.useCallout.setState({ sel: e.shiftKey ? { a: st.sel.a, b } : { a: b, b } });
      if (sw[b]) C.seekToWord(sw[b]);
      return;
    }
    if (e.key === "Escape" && st.sel) {
      e.stopPropagation();
      C.useCallout.setState({ sel: null });
    }
  };
  return (
    <div className="callout" data-testid="callout" ref={box} tabIndex={-1} onKeyDown={onKey}>
      <Header p={p} words={sw.length} />
      {search.open ? <SearchBar sw={sw} /> : null}
      {cleanup ? <CleanupSheet sw={sw} /> : null}
      <Doc p={p} sw={sw} doc={doc} plan={cleanup?.plan?.removals ?? null} />
    </div>
  );
}

/** Tab / Shift+Tab: the next filler or long pause after (before) the selection or playhead. */
function jumpSuggestion(sw: SeqWord[], doc: Paragraph[], dir: 1 | -1) {
  const st = C.useCallout.getState();
  const p = useApp.getState().h!.present;
  const fps = p.seq.fps[0] / p.seq.fps[1];
  const nowMs = st.sel && sw[st.sel.b] ? sw[st.sel.b]!.seqStartMs : (usePlay.getState().frame / fps) * 1000;
  const marks: { ms: number; i: number | null }[] = [];
  sw.forEach((s, i) => s.w.filler && marks.push({ ms: s.seqStartMs, i }));
  for (const para of doc) for (const t of para.tokens) if (t.kind === "pause") marks.push({ ms: t.atMs, i: null });
  marks.sort((a, b) => a.ms - b.ms);
  const m = dir > 0 ? marks.find((x) => x.ms > nowMs + 1) : [...marks].reverse().find((x) => x.ms < nowMs - 1);
  if (!m) return toast(dir > 0 ? "No more fillers or long pauses after this." : "No fillers or long pauses before this.");
  usePlay.getState().set({ frame: Math.round((m.ms / 1000) * fps) });
  if (m.i !== null) C.useCallout.setState({ sel: { a: m.i, b: m.i }, focus: { id: sw[m.i]!.w.id, at: Date.now() } });
  else C.useCallout.setState({ sel: null });
}

function Header({ p, words }: { p: Project; words: number }) {
  const transcripts = C.useCallout((s) => s.transcripts);
  const problems = C.useCallout((s) => s.problem);
  const jobs = useApp((s) => s.jobs);
  const info = useApp((s) => s.info);
  const sel = C.useCallout((s) => s.sel);
  const live = jobs.filter((j) => j.kind === "transcribe" && ["queued", "running", "held", "paused"].includes(j.status.state));
  const ts = Object.values(transcripts);
  const devices = new Set(ts.map((t) => t.device));
  const models = new Set(ts.map((t) => t.model));
  const where = devices.has("vulkan") ? "graphics chip" : devices.has("cpu") ? "processor" : null;
  const notes = p.media.flatMap((m) => (transcripts[m.key]?.tracks ?? []).filter((t) => t.note).map((t) => `${m.name} · ${t.role === "mic" ? "Mic" : t.role === "party" ? "Party" : "Mix"}: ${t.note}`));
  const probs = p.media.filter((m) => problems[m.key]).map((m) => ({ key: m.key, name: m.name, text: problems[m.key]! }));
  return (
    <div className="callout-head">
      <span className="callout-meta" data-testid="callout-meta">
        {words ? `${words.toLocaleString()} word${words === 1 ? "" : "s"} on the timeline` : "No words on the timeline yet"}
        {where ? ` · ${[...models].map((m) => (m === "accurate" ? "Accurate" : "Fast")).join(" + ")} on the ${where}` : ""}
      </span>
      {words ? (
      <div className="row">
        <button className="btn small ghost" onClick={() => C.useCallout.setState((s) => ({ search: { ...s.search, open: !s.search.open } }))} title="Find words (Ctrl+F)" data-testid="callout-find">
          <Ic i={Search} /> Find
        </button>
        <span className="grow" />
        <button className="btn small" onClick={() => swipeThis(sel)} title="Swipe review the clips you're reading" data-testid="callout-swipe">
          <Ic i={ArrowLeftRight} /> Swipe this
        </button>
        <button className="btn small primary" onClick={() => C.openCleanup()} title="Clean up pauses and fillers (Ctrl+Shift+C)" data-testid="callout-cleanup">
          <Ic i={Sparkles} /> Clean up
        </button>
      </div>
      ) : null}
      {live.map((j) => (
        <div key={j.id} className="callout-job" data-testid="callout-job">
          <Logo size={14} busy />
          <span>
            Writing down the words of {p.media.find((m) => m.key === j.key)?.name ?? "a recording"}
            {j.status.state === "held" ? ` · ${j.status.detail}` : j.status.state === "paused" ? " · paused" : ` · ${Math.round(j.progress * 100)}%`}
            {j.note ? <span className="faint"> · {j.note}</span> : null}
          </span>
          <span className="bar" style={{ ["--pct" as string]: `${Math.round(j.progress * 100)}%` }} />
        </div>
      ))}
      {probs.map((x) => (
        <div key={x.key} className="callout-note bad" role="status" data-testid="callout-problem">
          <b>{x.name}:</b> {x.text}
          {info?.speech ? (
            <button className="btn small ghost" onClick={() => void C.transcribe(x.key, true)}>
              Try again
            </button>
          ) : null}
        </div>
      ))}
      {notes.length ? (
        <div className="callout-note" data-testid="callout-notes">
          {notes.slice(0, 3).map((n) => (
            <div key={n}>{n}</div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function swipeThis(sel: { a: number; b: number } | null) {
  const p = useApp.getState().h!.present;
  const sw = C.seqWords(p);
  let ids: string[];
  if (sel && sw[Math.min(sel.a, sel.b)]) ids = [...new Set(sw.slice(Math.min(sel.a, sel.b), Math.max(sel.a, sel.b) + 1).map((s) => s.clipId))];
  else {
    // The clips around the playhead: from the one under it to the end of the timeline.
    const f = usePlay.getState().frame;
    const L = layout(p).filter((x) => x.item.kind === "clip");
    const at = Math.max(0, L.findIndex((x) => x.end > f));
    ids = L.slice(at).map((x) => (x.item as { clip: { id: string } }).clip.id);
  }
  if (!ids.length) return toast("Nothing to swipe here yet.");
  useApp.setState({ swipeDeck: ids, swipe: true });
}

// ─── The document (virtual list) ───────────────────────────────────────────────────────────────────────────

const PARA_GAP = 14;

function estimate(para: Paragraph, width: number, px = 15): number {
  let chars = 0;
  for (const t of para.tokens) chars += t.kind === "word" ? t.sw.w.text.length + 1 : 12;
  const cw = 8.4 * (px / 15);
  const perLine = Math.max(20, Math.floor(Math.min(width, 72 * cw) / cw));
  return 24 + Math.ceil(chars / perLine) * Math.round(26 * (px / 15)) + PARA_GAP;
}

function Doc({ p, sw, doc, plan }: { p: Project; sw: SeqWord[]; doc: Paragraph[]; plan: Removal[] | null }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, h: 600, w: 320 });
  const heights = useRef(new Map<string, number>());
  const [measureTick, setMeasureTick] = useState(0);
  const textPx = useCustom((s) => s.c.look.transcriptPx);
  useLayoutEffect(() => {
    // A new text size changes every paragraph's height: measure them afresh.
    heights.current.clear();
    setMeasureTick((t) => t + 1);
  }, [textPx]);
  const manualAt = useRef(0);
  const programmatic = useRef(false);
  const edits = p.wordEdits ?? NO_EDITS;
  const sel = C.useCallout((s) => s.sel);
  const focus = C.useCallout((s) => s.focus);
  const fixing = C.useCallout((s) => s.fixing);
  const hitsQ = C.useCallout((s) => (s.search.open ? s.search.q : ""));

  // Layout: paragraph tops from measured (or estimated) heights.
  const tops = useMemo(() => {
    void measureTick;
    const out = new Float64Array(doc.length + 1);
    for (let i = 0; i < doc.length; i++) out[i + 1] = out[i]! + (heights.current.get(doc[i]!.key) ?? estimate(doc[i]!, view.w - 40, textPx));
    return out;
  }, [doc, view.w, measureTick, textPx]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setView((v) => ({ ...v, h: el.clientHeight, w: el.clientWidth })));
    ro.observe(el);
    setView({ top: el.scrollTop, h: el.clientHeight, w: el.clientWidth });
    return () => ro.disconnect();
  }, []);

  const first = Math.max(0, upper(tops, view.top - 800) - 1);
  const last = Math.min(doc.length, upper(tops, view.top + view.h + 800) + 1);

  // Words inside the Clean up preview, and search hits, by word index.
  const { struck, going } = useMemo(() => {
    const s = new Set<number>();
    // Pause chips Clean up shortens or removes: chip start (timeline ms) → ms that go.
    const g = new Map<number, number>();
    if (!plan?.length) return { struck: s, going: g };
    const fps = p.seq.fps[0] / p.seq.fps[1];
    // Sorted, non-overlapping timeline ranges: binary search (a long session has thousands of removals).
    const rs = plan.flatMap((r) => r.parts.map((pt) => [(pt.inF / fps) * 1000, (pt.outF / fps) * 1000] as const)).sort((a, b) => a[0] - b[0]);
    const firstEndingAfter = (ms: number) => {
      let lo = 0, hi = rs.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (rs[mid]![1] <= ms) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    sw.forEach((x, i) => {
      const mid = (x.seqStartMs + x.seqEndMs) / 2;
      const r = rs[firstEndingAfter(mid)];
      if (r && mid >= r[0]) s.add(i);
    });
    for (const para of doc)
      for (const t of para.tokens) {
        if (t.kind !== "pause") continue;
        let cut = 0;
        for (let k = firstEndingAfter(t.atMs); k < rs.length && rs[k]![0] < t.atMs + t.ms; k++) cut += Math.max(0, Math.min(rs[k]![1], t.atMs + t.ms) - Math.max(rs[k]![0], t.atMs));
        if (cut > 50) g.set(t.atMs, cut);
      }
    return { struck: s, going: g };
  }, [plan, sw, doc, p.seq.fps]);
  const hitSet = useMemo(() => {
    const s = new Set<number>();
    if (hitsQ.trim()) for (const h of C.hits(hitsQ)) for (let i = h.a; i <= h.b; i++) s.add(i);
    return s;
  }, [hitsQ, sw]); // eslint-disable-line react-hooks/exhaustive-deps

  // Measure what's on screen.
  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    let changed = false;
    for (const n of el.querySelectorAll<HTMLElement>("[data-para]")) {
      const k = n.dataset.para!;
      const h = n.offsetHeight + PARA_GAP;
      if (Math.abs((heights.current.get(k) ?? -1) - h) > 1) {
        heights.current.set(k, h);
        changed = true;
      }
    }
    if (changed) setMeasureTick((t) => t + 1);
  }, []);
  useLayoutEffect(measure);

  // Scroll a word into view.
  const scrollToWord = useCallback(
    (i: number, smooth: boolean) => {
      const el = scroller.current;
      if (!el) return;
      const pi = doc.findIndex((d) => d.tokens.some((t) => t.kind === "word" && t.i === i));
      if (pi < 0) return;
      const node = el.querySelector<HTMLElement>(`[data-i="${i}"]`);
      let y = tops[pi]!;
      if (node) y = node.offsetTop - 0;
      const want = y - el.clientHeight * 0.35;
      if (node && node.offsetTop > el.scrollTop + 40 && node.offsetTop < el.scrollTop + el.clientHeight - 60) return;
      programmatic.current = true;
      el.scrollTo({ top: Math.max(0, want), behavior: smooth && !document.documentElement.dataset.motion ? "smooth" : "auto" });
    },
    [doc, tops],
  );

  useEffect(() => {
    if (!focus) return;
    const i = sw.findIndex((s) => s.w.id === focus.id);
    if (i >= 0) {
      scrollToWord(i, false);
      // A second pass once the paragraph is rendered and measured.
      requestAnimationFrame(() => scrollToWord(i, false));
    }
  }, [focus, sw, scrollToWord]);

  // The word under the playhead: a class flip on one element (no re-render at 60 fps); follow while playing unless
  // Hayden scrolled in the last 5 s.
  const nowRef = useRef<{ i: number; el: HTMLElement | null }>({ i: -1, el: null });
  useEffect(() => {
    const fps = p.seq.fps[0] / p.seq.fps[1];
    const paint = (frame: number, playing: boolean) => {
      const ms = (frame / fps) * 1000;
      const i = wordAt(sw, ms);
      const el = i >= 0 ? scroller.current?.querySelector<HTMLElement>(`[data-i="${i}"]`) ?? null : null;
      if (nowRef.current.el && nowRef.current.el !== el) nowRef.current.el.classList.remove("now");
      if (el) el.classList.add("now");
      const moved = i !== nowRef.current.i;
      nowRef.current = { i, el };
      if (moved && i >= 0 && playing && Date.now() - manualAt.current > 5000) scrollToWord(i, true);
    };
    const s = usePlay.getState();
    paint(s.frame, s.playing);
    return usePlay.subscribe((st, prev) => {
      if (st.frame !== prev.frame || st.playing !== prev.playing) paint(st.frame, st.playing);
    });
  }, [sw, p.seq.fps, scrollToWord, first, last]);

  const onScroll = () => {
    const el = scroller.current!;
    if (programmatic.current) programmatic.current = false;
    setView((v) => (Math.abs(v.top - el.scrollTop) < 40 ? v : { ...v, top: el.scrollTop }));
  };
  const markManual = () => {
    manualAt.current = Date.now();
  };

  // Selecting by dragging across words.
  const dragging = useRef<number | null>(null);
  useEffect(() => {
    const up = () => (dragging.current = null);
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, []);

  // Stable, so scrolling draws only the paragraphs that come into view.
  const onWordDown = useCallback(
    (i: number, e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      const st = C.useCallout.getState();
      if (e.shiftKey && st.sel) C.useCallout.setState({ sel: { a: st.sel.a, b: i } });
      else C.useCallout.setState({ sel: { a: i, b: i } });
      dragging.current = i;
      if (sw[i]) C.seekToWord(sw[i]!);
      (e.currentTarget.closest(".callout") as HTMLElement | null)?.focus({ preventScroll: true });
    },
    [sw],
  );
  const onWordEnter = useCallback((i: number) => {
    if (dragging.current === null) return;
    const st = C.useCallout.getState();
    if (st.sel) C.useCallout.setState({ sel: { a: st.sel.a, b: i } });
  }, []);

  // Fight chips alone aren't a transcript: with no words, explain why instead.
  if (!sw.length) return <Empty />;

  const lo = sel ? Math.min(sel.a, sel.b) : -1;
  const hi = sel ? Math.max(sel.a, sel.b) : -1;
  return (
    <div className="callout-doc" ref={scroller} onScroll={onScroll} onWheel={markManual} onTouchMove={markManual} onPointerDown={(e) => e.target === scroller.current && markManual()} data-testid="callout-doc">
      <div style={{ height: tops[doc.length], position: "relative" }}>
        {doc.slice(first, last).map((para, k) => (
          <Para
            key={para.key}
            p={p}
            para={para}
            top={tops[first + k]!}
            edits={edits}
            lo={lo}
            hi={hi}
            struck={struck}
            going={going}
            hits={hitSet}
            fixing={fixing}
            onWordDown={onWordDown}
            onWordEnter={onWordEnter}
          />
        ))}
      </div>
    </div>
  );
}

const upper = (a: Float64Array, v: number) => {
  let lo = 0, hi = a.length - 1;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (a[m]! <= v) lo = m + 1;
    else hi = m;
  }
  return lo;
};

/** The word being said at `ms` (or the last one before it, within 1.5 s). */
function wordAt(sw: SeqWord[], ms: number): number {
  let lo = 0, hi = sw.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (sw[m]!.seqStartMs <= ms) lo = m + 1;
    else hi = m;
  }
  const i = lo - 1;
  if (i < 0) return -1;
  return ms - sw[i]!.seqEndMs < 1500 ? i : -1;
}

interface ParaProps {
  p: Project;
  para: Paragraph;
  top: number;
  edits: Record<string, string>;
  lo: number;
  hi: number;
  struck: Set<number>;
  going: Map<number, number>;
  hits: Set<number>;
  fixing: string | null;
  onWordDown: (i: number, e: React.PointerEvent<HTMLElement>) => void;
  onWordEnter: (i: number) => void;
}

const Para = memo(function Para({ p, para, top, edits, lo, hi, struck, going, hits, fixing, onWordDown, onWordEnter }: ParaProps) {
  const clip = para.clipId ? findClip(p, para.clipId) : undefined;
  const color = clip ? LABEL_INFO[clip.label].color : "var(--line)";
  const at = clock(para.atMs);
  return (
    <div className="para" data-para={para.key} style={{ top, ["--bar" as string]: color }}>
      {para.speaker ? (
        <div className="para-head">
          <span className={`speaker ${para.track ?? ""}`}>{para.speaker}</span>
          <button className="para-time mono" onClick={() => usePlay.getState().set({ frame: Math.round((para.atMs / 1000) * (p.seq.fps[0] / p.seq.fps[1])) })} title="Go there">
            {at}
          </button>
        </div>
      ) : null}
      <p className="para-text">
        {para.tokens.map((t, k) => (
          <Tok key={k} t={t} p={p} edits={edits} sel={t.kind === "word" && t.i >= lo && t.i <= hi} struck={t.kind === "word" && struck.has(t.i)} going={t.kind === "pause" ? going.get(t.atMs) : undefined} hit={t.kind === "word" && hits.has(t.i)} fixing={t.kind === "word" && fixing === t.sw.w.id} onWordDown={onWordDown} onWordEnter={onWordEnter} />
        ))}
      </p>
    </div>
  );
});

function Tok({ t, p, edits, sel, struck, going, hit, fixing, onWordDown, onWordEnter }: { t: Token; p: Project; edits: Record<string, string>; sel: boolean; struck: boolean; going?: number; hit: boolean; fixing: boolean; onWordDown: ParaProps["onWordDown"]; onWordEnter: ParaProps["onWordEnter"] }) {
  const fps = p.seq.fps[0] / p.seq.fps[1];
  if (t.kind === "word") {
    const w = t.sw.w;
    if (fixing) return <FixWord id={w.id} value={shown(w, edits)} />;
    const unsure = w.conf < UNSURE_CONF && !edits[w.id];
    const cls = ["w", w.filler ? `filler ${w.filler}` : "", unsure ? "unsure" : "", sel ? "sel" : "", struck ? "struck" : "", hit ? "hit" : "", edits[w.id] ? "fixed" : ""].filter(Boolean).join(" ");
    const title = `${clock(t.sw.seqStartMs)}${unsure ? " · not sure about this word" : ""}${w.filler === "maybe" ? " · a short sound that might be a filler" : w.filler ? " · filler" : ""}${edits[w.id] ? ` · you fixed this (heard "${w.text}")` : ""}`;
    return (
      <>
        <span className={cls} data-i={t.i} title={title} onPointerDown={(e) => onWordDown(t.i, e)} onPointerEnter={() => onWordEnter(t.i)} onDoubleClick={() => C.useCallout.setState({ fixing: w.id })}>
          {shown(w, edits)}
        </span>{" "}
      </>
    );
  }
  if (t.kind === "pause")
    return (
      <>
        <button className={`tok pause${going ? " going" : ""}`} onClick={() => usePlay.getState().set({ frame: Math.round((t.atMs / 1000) * fps) })} title={going ? "Clean up shortens this pause." : "A pause. Clean up can shorten or remove it."} data-testid="pause-chip">
          [··· {(t.ms / 1000).toFixed(1)} s{going ? <b>{"\u00a0→ "}{(Math.max(0, t.ms - going) / 1000).toFixed(1)} s</b> : null}]
        </button>{" "}
      </>
    );
  if (t.kind === "fight")
    return (
      <>
        <button className="tok fight" onClick={() => usePlay.getState().set({ frame: Math.round((t.atMs / 1000) * fps) })} title="A fight. Protected: Clean up never touches it, and cutting words in it asks first." data-testid="fight-chip">
          [{LABEL_INFO.FIGHT.glyph} FIGHT {Math.round(t.ms / 1000)} s 🔒]
        </button>{" "}
      </>
    );
  return (
    <>
      <button className="tok cut" onClick={() => C.restoreWords(t.ids, t.frame)} title="Removed here. Click (or Alt+R) to put it back." data-testid="cut-pill" data-frame={t.frame}>
        ✂ {(t.ms / 1000).toFixed(1)} s
      </button>{" "}
    </>
  );
}

function FixWord({ id, value }: { id: string; value: string }) {
  const [v, setV] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <input
      ref={ref}
      className="fix-word"
      value={v}
      size={Math.max(3, v.length + 1)}
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") C.fixWord(id, v);
        if (e.key === "Escape") C.useCallout.setState({ fixing: null });
      }}
      onBlur={() => C.fixWord(id, v)}
      aria-label="Fix this word"
      data-testid="fix-word"
    />
  );
}

function Empty() {
  const info = useApp((s) => s.info);
  const media = useApp((s) => s.h?.present.media.length ?? 0);
  const transcripts = C.useCallout((s) => s.transcripts);
  const jobs = useApp((s) => s.jobs.some((j) => j.kind === "transcribe" && ["queued", "running", "held"].includes(j.status.state)));
  const anyWords = Object.values(transcripts).some((t) => t.tracks.some((x) => x.words.length));
  let title = "Your words will appear here";
  let body = "Callout listens to your Mic and Party tracks after each recording is analysed, on this PC, and writes down every word. Delete words to cut them; Clean up removes pauses and ums in one step.";
  if (!info?.speech) {
    title = "Callout needs the desktop app";
    body = "Speech-to-text runs on Eclipse Slash for Windows' own bundled engine, offline. The browser edition can still cut, swipe and export, but it can't write down words.";
  } else if (!info.speech.engineOk || (!info.speech.accurateOk && !info.speech.fastOk)) {
    title = "Speech model missing";
    body = "Speech model missing, reinstall Eclipse Slash. Everything else keeps working.";
  } else if (!media) body = "Add a recording and Callout writes down what you say, offline, while you edit.";
  else if (jobs) title = "Listening…";
  else if (anyWords) {
    title = "No words in this cut";
    body = "The clips on the timeline have no talking in them. Words from the Cut pile come back when you restore those clips.";
  }
  return (
    <div className="callout-empty" data-testid="callout-empty">
      <svg viewBox="0 0 120 64" width="120" height="64" aria-hidden className="callout-glyph">
        <path d="M8 40 Q 20 8 32 40 T 56 40 T 80 40 T 104 40" />
        <circle cx="112" cy="40" r="3" />
      </svg>
      <h3 className="display">{title}</h3>
      <p className="dim">{body}</p>
      {info?.speech && media ? (
        <button className="btn small ghost" onClick={() => openDialog({ kind: "settings", tab: "callout" })}>
          Callout settings
        </button>
      ) : null}
    </div>
  );
}

export const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s % 60).padStart(2, "0")}`;
};
