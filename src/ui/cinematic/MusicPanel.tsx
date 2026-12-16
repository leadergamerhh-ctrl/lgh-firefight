/**
 * Cinematic Open → Music (§B3): the song, its beat grid and Hayden's quick fixes. Tap tempo (T eight times in time,
 * ideally while it plays), ½× / 2×, drag the white downbeat flag, drag the gold DROP, drag the intro window to change
 * where the intro starts in the song, and the ending. Every fix is one undo step; nothing touches the song file.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { backend } from "../../backend";
import { gridOf, musicNote, offsetForDrop, scaleTempo, tapTempo } from "../../cinematic/music";
import { clearMusic, ensureMusic, musicOf, pickAndChooseMusic, resetMusicFix, setMusicFix, useMusic } from "../../cinematic/musicStore";
import { useApp } from "../../state/store";
import { drawMusic, firstDownbeat, hitTest, tOf, type Handle, type MusicView } from "./musicDraw";

const fmt = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export function MusicPanel({ introMs = 90_000, burstAtMs }: { introMs?: number; burstAtMs?: number | null }) {
  const p = useApp((s) => s.h?.present ?? null);
  const ref = musicOf(p);
  const analysis = useMusic((s) => (ref ? s.analyses[ref.key] : undefined));
  const busy = useMusic((s) => s.busy);
  const error = useMusic((s) => s.error);
  const canvas = useRef<HTMLCanvasElement>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playhead, setPlayhead] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [drag, setDrag] = useState<{ h: Exclude<Handle, null>; startX: number; ms: number; moved: boolean } | null>(null);
  const taps = useRef<number[]>([]);
  const [tapped, setTapped] = useState<{ n: number; bpm: number | null } | null>(null);
  const [width, setWidth] = useState(600);

  useEffect(() => void ensureMusic(p), [p]);
  const grid = useMemo(() => (analysis && ref ? gridOf(analysis, ref.fix) : null), [analysis, ref]);
  const offset = ref?.fix.offsetMs ?? 0;

  // The view while a handle is being dragged (applied as one undo step on release).
  const view: MusicView | null = useMemo(() => {
    if (!grid || !analysis) return null;
    let g = grid;
    let off = offset;
    if (drag?.moved) {
      if (drag.h === "window") off = drag.ms;
      else if (drag.h === "drop") g = { ...grid, dropMs: drag.ms };
      else g = gridOf(analysis, { ...ref!.fix, downbeatMs: drag.ms });
    }
    return { grid: g, peaks: analysis.peaks, offsetMs: off, introMs, playheadMs: playhead };
  }, [grid, analysis, offset, drag, introMs, playhead, ref]);
  const hasView = view !== null;

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(200, Math.floor(c.parentElement?.clientWidth ?? 600))));
    if (c.parentElement) ro.observe(c.parentElement);
    return () => ro.disconnect();
  }, [hasView]);
  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx || !view) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = width * dpr;
    c.height = 84 * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawMusic(ctx, view, width, 84);
  }, [view, width]);

  // Playback of the song itself (read-only, from the original file).
  useEffect(() => {
    audio.current?.pause();
    audio.current = null;
    setPlaying(false);
    setPlayhead(null);
  }, [ref?.key]);
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      if (audio.current) setPlayhead(audio.current.currentTime * 1000);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  useEffect(() => () => audio.current?.pause(), []);
  const player = () => {
    if (!audio.current && ref && backend.cinematic) {
      const a = new Audio(backend.cinematic.musicUrl(ref));
      a.onended = () => setPlaying(false);
      audio.current = a;
    }
    return audio.current;
  };
  const toggle = () => {
    const a = player();
    if (!a) return;
    if (a.paused) {
      if (playhead === null) a.currentTime = offset / 1000;
      void a.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    } else {
      a.pause();
      setPlaying(false);
    }
  };

  const tap = () => {
    const now = performance.now();
    const t = taps.current;
    if (t.length && now - t[t.length - 1]! > 2000) t.length = 0;
    t.push(now);
    const bpm = tapTempo(t);
    setTapped({ n: t.length, bpm });
    if (t.length >= 8 && bpm) {
      const a = audio.current;
      // Tapping along while it plays also places the downbeat (the first tap is taken as beat 1).
      const down = a && !a.paused ? Math.max(0, a.currentTime * 1000 - (now - t[t.length - 8]!)) : undefined;
      setMusicFix(down !== undefined ? { bpm, downbeatMs: Math.round(down) } : { bpm }, `Tapped the tempo: ${bpm} BPM`);
      t.length = 0;
      setTapped(null);
    }
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "t" || e.key === "T") {
      e.preventDefault();
      e.stopPropagation();
      tap();
    }
  };

  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!view) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const h = hitTest(view, r.width, x, e.clientY - r.top);
    const dur = view.grid.durationMs;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (h === "window") setDrag({ h, startX: x, ms: offset, moved: false });
    else if (h === "drop") setDrag({ h, startX: x, ms: view.grid.dropMs!, moved: false });
    else if (h === "downbeat") setDrag({ h, startX: x, ms: view.grid.beatsMs[firstDownbeat(view.grid)]!, moved: false });
    else seek(tOf(x, dur, r.width));
  };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!drag || !view) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    if (!drag.moved && Math.abs(x - drag.startX) < 3) return;
    const dur = view.grid.durationMs;
    const t = tOf(x, dur, r.width);
    if (drag.h === "window") {
      const base = offset + (tOf(x, dur, r.width) - tOf(drag.startX, dur, r.width));
      setDrag({ ...drag, moved: true, ms: Math.max(0, Math.min(Math.max(0, dur - 1000), base)) });
    } else setDrag({ ...drag, moved: true, ms: t });
  };
  const up = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!drag || !grid) return;
    const r = e.currentTarget.getBoundingClientRect();
    if (!drag.moved) {
      if (drag.h === "window") seek(tOf(e.clientX - r.left, grid.durationMs, r.width));
    } else if (drag.h === "window") setMusicFix({ offsetMs: Math.round(drag.ms) }, `Intro starts at ${fmt(drag.ms)} in the song`);
    else if (drag.h === "drop") setMusicFix({ dropMs: Math.round(drag.ms) }, "Moved the drop");
    else setMusicFix({ downbeatMs: Math.round(drag.ms) }, "Moved the first downbeat");
    setDrag(null);
  };
  const seek = (ms: number) => {
    const a = player();
    if (a) a.currentTime = ms / 1000;
    setPlayhead(ms);
  };

  if (!backend.cinematic) return <p className="faint" data-testid="music-panel">Music needs the desktop app.</p>;
  if (!ref)
    return (
      <div className="cine-music" data-testid="music-panel">
        <button className="btn" onClick={() => void pickAndChooseMusic()} disabled={!!busy} data-testid="music-choose">
          {busy ? "Reading the music…" : "Choose music…"}
        </button>
        <p className="faint">Or pick a song from your music folder (Settings → Cinematic Open). The music is only read, never changed.</p>
        {error ? <p className="cine-note bad" role="alert">{error}</p> : null}
      </div>
    );
  const note = analysis ? musicNote(analysis, ref.fix, introMs) : null;
  const ending = ref.fix.ending ?? "cut";
  const dropAt = grid && burstAtMs != null ? offsetForDrop(grid, burstAtMs) : null;
  return (
    <div className="cine-music" data-testid="music-panel" tabIndex={0} onKeyDown={onKey} aria-label="Music. Press T eight times in time to tap the tempo.">
      <div className="cine-music-head">
        <button className="btn small" onClick={toggle} aria-label={playing ? "Pause music" : "Play music"} data-testid="music-play" disabled={!analysis}>
          {playing ? "❚❚" : "▶"}
        </button>
        <div className="cine-music-name" title={ref.path}>
          <b>{ref.name}</b>
          <span className="mono faint">
            {fmt(ref.durationMs)}
            {grid ? ` · ${grid.bpm} BPM${grid.source === "fixed" ? " (your fix)" : ""}` : ""}
          </span>
        </div>
        <button className="btn small ghost" onClick={() => void pickAndChooseMusic()} data-testid="music-change">
          Change…
        </button>
        <button className="btn small ghost" onClick={clearMusic} aria-label="Remove the music">
          ✕
        </button>
      </div>
      {busy && !analysis ? <p className="faint">Reading the music…</p> : null}
      {error ? <p className="cine-note bad" role="alert">{error}</p> : null}
      {note ? (
        <p className={`cine-note ${note.tone}`} data-testid="music-note">
          {note.text}
        </p>
      ) : null}
      {view ? (
        <div className="cine-music-wave">
          <canvas
            ref={canvas}
            style={{ width, height: 84 }}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={() => setDrag(null)}
            data-testid="music-canvas"
            aria-label="Music waveform with beats, bars, phrases and the drop"
            role="img"
          />
        </div>
      ) : null}
      {grid ? (
        <div className="cine-music-fixes">
          <button className={`btn small ${tapped ? "on" : ""}`} onClick={tap} data-testid="music-tap" title="Tap T (or this button) eight times in time with the music">
            Tap tempo <span className="kbd">T</span>
            {tapped ? ` ${tapped.n}/8${tapped.bpm ? ` · ${tapped.bpm}` : ""}` : ""}
          </button>
          <button className="btn small" onClick={() => setMusicFix({ bpm: scaleTempo(grid, 0.5) }, "Halved the tempo")} data-testid="music-half">
            ½×
          </button>
          <button className="btn small" onClick={() => setMusicFix({ bpm: scaleTempo(grid, 2) }, "Doubled the tempo")} data-testid="music-double">
            2×
          </button>
          {grid.dropMs === null ? null : (
            <button className="btn small ghost" onClick={() => setMusicFix({ dropMs: null }, "No drop in this song")}>
              No drop
            </button>
          )}
          {dropAt !== null ? (
            <button className="btn small" onClick={() => setMusicFix({ offsetMs: dropAt }, "Started the music so the drop lands on the Burst")} data-testid="music-drop-to-burst">
              Start so the drop lands at the Burst
            </button>
          ) : null}
          {grid.source === "fixed" || ref.fix.offsetMs ? (
            <button className="btn small ghost" onClick={resetMusicFix} data-testid="music-reset">
              Reset
            </button>
          ) : null}
          <label className="cine-music-ending">
            Ending
            <select value={ending} onChange={(e) => setMusicFix({ ending: e.target.value as "cut" | "fade" }, e.target.value === "fade" ? "Ending: fade over the last bar" : "Ending: hard cut to black")} data-testid="music-ending">
              <option value="cut">Hard cut to black</option>
              <option value="fade">Fade over the last bar</option>
            </select>
          </label>
          <span className="faint mono" data-testid="music-start">
            Starts at {fmt(offset)}
          </span>
        </div>
      ) : null}
    </div>
  );
}
