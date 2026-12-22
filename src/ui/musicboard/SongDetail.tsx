/**
 * One song opened up in the music library: its waveform with bars, phrases, hits and the drop, playback from the
 * original file (read-only), and the same beat fixes as Cinematic Open (tap tempo, ½× / 2×, drag the downbeat, drag
 * the drop). The fixes are Hayden's edits to the library entry; the song file never changes.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { backend } from "../../backend";
import { gridOf, scaleTempo, tapTempo, type MusicAnalysis, type MusicFix } from "../../cinematic/music";
import { hitMap } from "../../musicboard/engine/hits";
import { editSongs } from "../../musicboard/library/store";
import { playSection, songClock, stopSection, useSongPreview } from "../../musicboard/preview/songPlayer";
import type { Song } from "../../musicboard/types";
import { drawMusic, firstDownbeat, hitTest, tOf, xOf, type Handle } from "../cinematic/musicDraw";
import { LIVE } from "../../theme/accent";
import { alpha, T } from "../../theme/tokens";

const H = 84;
export const mmss = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export function SongDetail({ s }: { s: Song }) {
  const [a, setA] = useState<MusicAnalysis | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [head, setHead] = useState<number | null>(null);
  const [drag, setDrag] = useState<{ h: Exclude<Handle, null>; startX: number; ms: number; moved: boolean } | null>(null);
  const taps = useRef<number[]>([]);
  const [tapped, setTapped] = useState<{ n: number; bpm: number | null } | null>(null);
  const playing = useSongPreview((x) => x.playing === s.hash);

  useEffect(() => {
    let dead = false;
    setErr(null);
    backend.music?.analysis(s.hash).then(
      (x) => !dead && setA(x),
      (e) => !dead && setErr(String((e as Error)?.message ?? e)),
    );
    return () => {
      dead = true;
    };
  }, [s.hash, s.measured]);

  const fix: MusicFix = useMemo(() => {
    if (!drag?.moved) return s.fix;
    return drag.h === "drop" ? { ...s.fix, dropMs: drag.ms } : { ...s.fix, downbeatMs: drag.ms };
  }, [s.fix, drag]);
  const grid = useMemo(() => (a ? gridOf(a, fix) : null), [a, fix]);
  const map = useMemo(() => (a ? hitMap(a, fix) : null), [a, fix]);
  const view = useMemo(() => (grid && a ? { grid, peaks: a.peaks, offsetMs: 0, introMs: a.durationMs, playheadMs: head } : null), [grid, a, head]);
  const ready = view !== null;

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(200, Math.floor(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ready]);
  useEffect(() => {
    const c = canvas.current;
    const g = c?.getContext("2d");
    if (!c || !g || !view || !map) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = width * dpr;
    c.height = H * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawMusic(g, view, width, H);
    // Hits as gold dots (brighter = stronger), the drop as a gold diamond.
    for (const h of map.hits) {
      const x = xOf(h.ms, map.durMs, width);
      if (h.kind === "drop") {
        g.fillStyle = LIVE.gold;
        g.beginPath();
        g.moveTo(x, H - 13);
        g.lineTo(x + 5, H - 8);
        g.lineTo(x, H - 3);
        g.lineTo(x - 5, H - 8);
        g.closePath();
        g.fill();
      } else if (h.strength >= 0.5) {
        g.fillStyle = h.kind === "stop" ? T.dangerText : alpha(LIVE.gold, 0.25 + 0.6 * h.strength);
        g.beginPath();
        g.arc(x, H - 8, h.kind === "stop" ? 2.5 : 1.6, 0, Math.PI * 2);
        g.fill();
      }
    }
  }, [view, map, width]);

  useEffect(() => {
    if (!playing) return setHead(null);
    let raf = 0;
    const tick = () => {
      setHead(songClock());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  useEffect(() => () => stopSection(s.hash), [s.hash]);

  const setFix = (patch: MusicFix) => void editSongs([s.hash], { fix: { ...s.fix, ...patch } });
  const seek = (ms: number) => void playSection(s.hash, ms, s.durMs);
  const tap = () => {
    const now = performance.now();
    const t = taps.current;
    if (t.length && now - t[t.length - 1]! > 2000) t.length = 0;
    t.push(now);
    const bpm = tapTempo(t);
    setTapped({ n: t.length, bpm });
    if (t.length < 8 || !bpm) return;
    // Tapping along while it plays also places the downbeat (the first tap is taken as beat 1).
    const at = songClock();
    setFix(playing && at !== null ? { bpm, downbeatMs: Math.max(0, Math.round(at - (now - t[t.length - 8]!))) } : { bpm });
    t.length = 0;
    setTapped(null);
  };
  const onKey = (e: KeyboardEvent) => {
    if ((e.key === "t" || e.key === "T") && (e.target as HTMLElement).tagName !== "INPUT") {
      e.preventDefault();
      e.stopPropagation();
      tap();
    }
  };
  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!view || !grid) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const h = hitTest(view, r.width, x, e.clientY - r.top);
    if (h === "drop" || h === "downbeat") {
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ h, startX: x, ms: h === "drop" ? grid.dropMs! : grid.beatsMs[firstDownbeat(grid)]!, moved: false });
    } else seek(tOf(x, grid.durationMs, r.width));
  };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!drag || !grid) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    if (drag.moved || Math.abs(x - drag.startX) >= 3) setDrag({ ...drag, moved: true, ms: tOf(x, grid.durationMs, r.width) });
  };
  const up = () => {
    if (drag?.moved) setFix(drag.h === "drop" ? { dropMs: Math.round(drag.ms) } : { downbeatMs: Math.round(drag.ms) });
    setDrag(null);
  };

  if (err)
    return (
      <p className="callout-note bad" data-testid="mb-detail">
        {err}
      </p>
    );
  if (!grid || !map)
    return (
      <p className="faint" data-testid="mb-detail">
        Reading the beat…
      </p>
    );
  const fixed = Object.keys(s.fix).length > 0;
  return (
    <div className="mb-detail" tabIndex={0} onKeyDown={onKey} data-testid="mb-detail" aria-label={`${s.name}. Press T eight times in time to tap the tempo.`}>
      {map.unsure ? (
        <p className="callout-note" data-testid="mb-unsure">
          Beat unsure: tap the tempo to sync this song.
        </p>
      ) : null}
      <div ref={wrap} className="mb-wave">
        <canvas ref={canvas} style={{ width, height: H }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)} role="img" aria-label="Song waveform with bars, phrases, hits and the drop" data-testid="mb-wave" />
      </div>
      <div className="row mb-fixes">
        <button className="btn small" onClick={() => (playing ? stopSection(s.hash) : seek(head ?? 0))} aria-label={playing ? "Stop" : `Play ${s.name}`}>
          {playing ? "■" : "▶"}
        </button>
        <button className={`btn small ${tapped ? "on" : ""}`} onClick={tap} title="Tap T (or this button) eight times in time with the music" data-testid="mb-tap">
          Tap tempo <kbd>T</kbd>
          {tapped ? ` ${tapped.n}/8${tapped.bpm ? ` · ${tapped.bpm}` : ""}` : ""}
        </button>
        <button className="btn small" disabled={scaleTempo(grid, 0.5) === grid.bpm} title="Half the tempo (between 60 and 200 BPM)" onClick={() => setFix({ bpm: scaleTempo(grid, 0.5) })} data-testid="mb-half">
          ½×
        </button>
        <button className="btn small" disabled={scaleTempo(grid, 2) === grid.bpm} title="Double the tempo (between 60 and 200 BPM)" onClick={() => setFix({ bpm: scaleTempo(grid, 2) })} data-testid="mb-double">
          2×
        </button>
        {grid.dropMs !== null ? (
          <button className="btn small ghost" onClick={() => setFix({ dropMs: null })}>
            No drop
          </button>
        ) : (
          <button className="btn small ghost" onClick={() => setFix({ dropMs: Math.round(head ?? grid.durationMs / 2) })} title="Puts the drop at the playback position (or the middle); drag the gold flag to move it">
            Add a drop
          </button>
        )}
        {fixed ? (
          <button className="btn small ghost" onClick={() => void editSongs([s.hash], { fix: null })} data-testid="mb-fix-reset">
            Back to what was measured
          </button>
        ) : null}
        <span className="grow" />
        <span className="faint mono">
          {grid.bpm} BPM{fixed ? " (your fix)" : ""} · {map.hits.length} hits{map.stops.length ? ` · ${map.stops.length} cut-out${map.stops.length === 1 ? "" : "s"}` : ""}
          {grid.dropMs !== null ? ` · drop at ${mmss(grid.dropMs)}` : ""}
        </span>
      </div>
    </div>
  );
}
