/** Program monitor (the timeline, A/B decks) and Source monitor (one recording, with its own in/out). */
import { useLabelsKey } from "../settings/store";
import { FastForward, Pause, Play, Rewind, Scissors, SkipBack, SkipForward, StepBack, StepForward } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { LABEL_INFO } from "../core/types";
import { f2ms, fpsValue, ms2f, timecode } from "../edit/model";
import { usePlay } from "../state/playhead";
import { mediaOf, useApp } from "../state/store";
import { makeSubclip } from "./Bin";
import { clipAt, run } from "./commands";
import * as engine from "./playback/engine";
import { videoUrl } from "./playback/sources";
import { Ic } from "./Icon";
import { Logo } from "./Logo";

export function Viewer() {
  const monitor = useApp((s) => s.monitor);
  const source = useApp((s) => s.source);
  const hasProject = useApp((s) => !!s.h);
  return (
    <div className="panel panel-viewer" data-panel="viewer" onPointerEnter={() => useApp.setState({ hoverPanel: "viewer" })}>
      <div className="panel-head">
        <div className="tabs flat" role="tablist">
          <button role="tab" aria-selected={monitor === "program"} className={`tab ${monitor === "program" ? "on" : ""}`} onClick={() => useApp.setState({ monitor: "program" })}>
            Program
          </button>
          <button role="tab" aria-selected={monitor === "source"} className={`tab ${monitor === "source" ? "on" : ""}`} onClick={() => useApp.setState({ monitor: "source" })} disabled={!source}>
            Source{source ? `: ${mediaOf(source.key)?.name ?? ""}` : ""}
          </button>
        </div>
        <span className="grow" />
        <Volume />
      </div>
      {hasProject ? (
        <>
          <div style={{ display: monitor === "program" ? "contents" : "none" }}>
            <Program />
          </div>
          {monitor === "source" && source ? <Source key={source.key} /> : null}
        </>
      ) : null}
    </div>
  );
}

function Volume() {
  const [v, setV] = useState(1);
  return (
    <label className="row vol" title="Preview volume">
      <span aria-hidden>{v === 0 ? "🔇" : "🔊"}</span>
      <input
        type="range"
        min={0}
        max={1.5}
        step={0.01}
        value={v}
        aria-label="Preview volume"
        onChange={(e) => {
          const x = Number(e.target.value);
          setV(x);
          engine.setVolume(x);
        }}
      />
    </label>
  );
}

function Program() {
  useLabelsKey(); // renamed labels show at once
  const a = useRef<HTMLVideoElement>(null);
  const b = useRef<HTMLVideoElement>(null);
  const frame = usePlay((s) => s.frame);
  const playing = usePlay((s) => s.playing);
  const rate = usePlay((s) => s.rate);
  const reel = usePlay((s) => s.fightReel);
  const h = useApp((s) => s.h);
  const media = useApp((s) => s.media);
  const p = h?.present;
  useEffect(() => {
    if (a.current && b.current) engine.attach([a.current, b.current]);
    return () => engine.detach();
  }, []);
  // Reload the picture when files become playable (proxy finished, relinked).
  const urls = p?.media.map((m) => videoUrl(m, media[m.key]) ?? "").join("|");
  useEffect(() => {
    if (!usePlay.getState().playing) void engine.seek(usePlay.getState().frame, true);
  }, [urls]);
  if (!p) return null;
  const at = clipAt(frame);
  const c = at?.clip;
  const m = c ? p.media.find((x) => x.key === c.mediaKey) : undefined;
  const rt = m ? media[m.key] : undefined;
  const waiting = c && m && !videoUrl(m, rt);
  const info = c ? LABEL_INFO[c.label] : null;
  return (
    <div className="viewer">
      <div className="screen" onDoubleClick={() => run("maximise")}>
        <video ref={a} className="deck" data-testid="deck-a" />
        <video ref={b} className="deck" data-testid="deck-b" />
        {!c ? <div className="screen-msg dim">{p.seq.items.length ? "Gap" : "Add a recording to start"}</div> : null}
        {waiting ? (
          <div className="screen-msg">
            <Logo size={36} busy />
            <div>{rt?.view?.offline ? "This recording is offline. Relink it from the bin." : "Getting this recording ready to play…"}</div>
            <div className="faint">You can keep editing: the timeline already works.</div>
          </div>
        ) : null}
        {info && c ? (
          <div className="screen-badge" style={{ borderColor: info.color }}>
            <span style={{ color: info.color }}>{info.glyph}</span> {info.name}
            {c.reaction ? <span style={{ color: "var(--gold)" }}> ★ REACTION</span> : null}
            {c.auto ? <span className="chip auto">AUTO</span> : null}
            {c.locked ? <span className="chip ok">KEPT</span> : null}
          </div>
        ) : null}
        {reel ? <div className="screen-reel">FIGHT REEL</div> : null}
      </div>
      <Transport frame={frame} playing={playing} rate={rate} fps={p.seq.fps} total={p.seq.items.length ? undefined : 0} />
    </div>
  );
}

/** Transport icons: one 1.5 px line set (Lucide), 16 px. */
const IC = { size: 16, strokeWidth: 1.5, "aria-hidden": true } as const;

function Transport({ frame, playing, rate, fps }: { frame: number; playing: boolean; rate: number; fps: [number, number]; total?: number }) {
  const inF = useApp((s) => s.inF);
  const outF = useApp((s) => s.outF);
  return (
    <div className="transport">
      <span className="tc mono" data-testid="timecode" aria-label="Timecode">
        {timecode(frame, fps)}
      </span>
      <div className="row transport-btns">
        <button className="btn ghost icon-btn" onClick={() => run("prevEdit")} title="Previous edit (↑)" aria-label="Previous edit">
          <SkipBack {...IC} />
        </button>
        <button className="btn ghost icon-btn" onClick={() => run("frameBack")} title="Back one frame (←)" aria-label="Back one frame">
          <StepBack {...IC} />
        </button>
        <button className="btn ghost icon-btn" onClick={() => run("reverse")} title="Play backwards (J)" aria-label="Play backwards">
          <Rewind {...IC} />
        </button>
        <button className="btn primary play" onClick={() => run("play")} title="Play / pause (Space)" aria-label={playing ? "Pause" : "Play"} data-testid="play">
          {playing ? <Pause {...IC} fill="currentColor" /> : <Play {...IC} fill="currentColor" />}
        </button>
        <button className="btn ghost icon-btn" onClick={() => run("forward")} title="Play forwards (L)" aria-label="Play forwards">
          <FastForward {...IC} />
        </button>
        <button className="btn ghost icon-btn" onClick={() => run("frameFwd")} title="Forward one frame (→)" aria-label="Forward one frame">
          <StepForward {...IC} />
        </button>
        <button className="btn ghost icon-btn" onClick={() => run("nextEdit")} title="Next edit (↓)" aria-label="Next edit">
          <SkipForward {...IC} />
        </button>
      </div>
      <span className="row" style={{ gap: 6 }}>
        {playing && rate !== 1 ? <span className="chip busy">{rate > 0 ? `${rate}×` : `◀ ${-rate}×`}</span> : null}
        <button className="btn small ghost" onClick={() => run("markIn")} title="Mark in (I)">
          I {inF !== null ? <span className="mono faint">{timecode(inF, fps).slice(3)}</span> : null}
        </button>
        <button className="btn small ghost" onClick={() => run("markOut")} title="Mark out (O)">
          O {outF !== null ? <span className="mono faint">{timecode(outF, fps).slice(3)}</span> : null}
        </button>
      </span>
    </div>
  );
}

/** Source monitor: plays one recording directly (no timeline), with its own in/out for insert and overwrite. */
function Source() {
  const v = useRef<HTMLVideoElement>(null);
  const src = useApp((s) => s.source)!;
  const rt = useApp((s) => s.media[src.key]);
  const m = mediaOf(src.key);
  const [playing, setPlaying] = useState(false);
  const url = m ? videoUrl(m, rt) : null;
  const fps = m?.fps ?? [60, 1];
  const total = m ? ms2f(m.durationMs, m.fps) : 0;

  const setFrame = (f: number) => {
    f = Math.max(0, Math.min(total - 1, Math.round(f)));
    useApp.setState({ source: { ...useApp.getState().source!, frame: f } });
    if (v.current && url) v.current.currentTime = f2ms(f, fps) / 1000;
  };
  useEffect(() => {
    const el = v.current;
    if (!el || !url) return;
    el.currentTime = f2ms(src.frame, fps) / 1000;
    let raf = 0;
    const tick = () => {
      if (!el.paused) useApp.setState({ source: { ...useApp.getState().source!, frame: ms2f(el.currentTime * 1000, fps) } });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (typeof d === "number") {
        el.pause();
        setPlaying(false);
        setFrame(useApp.getState().source!.frame + d);
      } else if (d === "toggle") {
        if (el.paused) void el.play().then(() => setPlaying(true));
        else {
          el.pause();
          setPlaying(false);
        }
      } else if (d === "stop") {
        el.pause();
        setPlaying(false);
      } else if (d === "forward") {
        el.playbackRate = el.paused ? 1 : Math.min(4, el.playbackRate * 2);
        void el.play().then(() => setPlaying(true));
      } else if (d === "reverse") setFrame(useApp.getState().source!.frame - Math.round(fpsValue(fps) * 2));
    };
    window.addEventListener("ff-source", on);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("ff-source", on);
      el.pause();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);
  if (!m) return null;
  const pct = (f: number | null) => (f === null ? null : `${(f / Math.max(1, total)) * 100}%`);
  return (
    <div className="viewer">
      <div className="screen">
        {url ? <video ref={v} className="deck" style={{ opacity: 1 }} src={url} muted={false} preload="auto" /> : <div className="screen-msg">Getting this recording ready to play…</div>}
      </div>
      <div
        className="src-bar"
        onPointerDown={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          e.currentTarget.setPointerCapture(e.pointerId);
          setFrame(((e.clientX - r.left) / r.width) * total);
        }}
        onPointerMove={(e) => {
          if (!e.buttons) return;
          const r = e.currentTarget.getBoundingClientRect();
          setFrame(((e.clientX - r.left) / r.width) * total);
        }}
      >
        {src.inF !== null || src.outF !== null ? <span className="src-range" style={{ left: pct(src.inF ?? 0)!, right: `calc(100% - ${pct(src.outF ?? total)})` }} /> : null}
        <span className="src-head" style={{ left: pct(src.frame)! }} />
      </div>
      <div className="transport">
        <span className="tc mono">{timecode(src.frame, fps)}</span>
        <div className="row transport-btns">
          <button className="btn ghost icon-btn" onClick={() => setFrame(src.frame - 1)} aria-label="Back one frame">
            <StepBack {...IC} />
          </button>
          <button className="btn primary play" onClick={() => window.dispatchEvent(new CustomEvent("ff-source", { detail: "toggle" }))} aria-label={playing ? "Pause" : "Play"}>
            {playing ? <Pause {...IC} fill="currentColor" /> : <Play {...IC} fill="currentColor" />}
          </button>
          <button className="btn ghost icon-btn" onClick={() => setFrame(src.frame + 1)} aria-label="Forward one frame">
            <StepForward {...IC} />
          </button>
        </div>
        <span className="row" style={{ gap: 6 }}>
          <button className="btn small ghost" onClick={() => run("markIn")}>
            I
          </button>
          <button className="btn small ghost" onClick={() => run("markOut")}>
            O
          </button>
          <button className="btn small" onClick={() => run("insert")} title="Insert at the playhead (,)">
            Insert <kbd>,</kbd>
          </button>
          <button className="btn small" onClick={() => run("overwrite")} title="Overwrite at the playhead (.)">
            Overwrite <kbd>.</kbd>
          </button>
          <button className="btn small ghost" onClick={makeSubclip} title="Keep this in/out range as a subclip (goes into the open bin)" data-testid="make-subclip">
            <Ic i={Scissors} /> Subclip
          </button>
        </span>
      </div>
    </div>
  );
}
