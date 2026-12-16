/**
 * Cinematic Open → Intro strip (bottom): acts as labelled bands, slots inside them (thumbnail, role, length, speed,
 * lock, HUD badge), text cards as white blocks, transition marks between slots, and the music underneath with bar
 * lines and the gold DROP. Click a slot to select it; ← / → move the selection.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Assembly, Slot } from "../../cinematic/assemble";
import type { Grid } from "../../cinematic/music";
import { useCinematic } from "../../cinematic/store";
import { ROLE_NAME } from "../../cinematic/types";
import { alpha, T } from "../../theme/tokens";
import { LIVE } from "../../theme/accent";
import { ShotThumb } from "./ShotThumb";
import { IntroSoundDiamonds } from "./IntroSoundCards";

const CARD_NAME: Record<string, string> = { bumper: "LGH bumper", recap: "Recap card", time: "Time card", location: "Location", title: "Episode title", end: "End card" };
const TRANS: Record<string, string> = { dissolve: "◇", flash: "✦", dip: "▾", cut: "" };
const sec = (ms: number) => `${(ms / 1000).toFixed(ms < 1000 ? 2 : 1)} s`;

export function IntroStrip({ built, grid, offsetMs, peaks, playheadMs, onSeek }: { built: Assembly; grid: Grid; offsetMs: number; peaks: readonly number[]; playheadMs: number; onSeek: (ms: number) => void }) {
  const sel = useCinematic((s) => s.sel);
  const builtAt = useCinematic((s) => s.builtAt);
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(900);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(300, el.clientWidth - 2)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const width = w * zoom;
  const x = (ms: number) => (ms / Math.max(1, built.lengthMs)) * width;
  const footage = built.slots;
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    e.stopPropagation();
    const i = footage.findIndex((s) => s.id === sel);
    const n = Math.max(0, Math.min(footage.length - 1, i < 0 ? 0 : i + (e.key === "ArrowRight" ? 1 : -1)));
    const s = footage[n];
    if (s) {
      useCinematic.setState({ sel: s.id });
      onSeek(s.startMs);
    }
  };
  return (
    <section className="cine-strip" aria-label="Intro strip" data-testid="cine-strip">
      <div className="cine-strip-tools">
        <span className="faint mono">{sec(built.lengthMs)} · {built.slots.filter((s) => s.src).length} shots · {built.cards.length} cards</span>
        <span className="grow" />
        <button className="btn small ghost" onClick={() => setZoom((z) => Math.max(1, z / 2))} disabled={zoom <= 1} aria-label="Zoom out">−</button>
        <button className="btn small ghost" onClick={() => setZoom((z) => Math.min(16, z * 2))} aria-label="Zoom in">+</button>
      </div>
      <div className="cine-strip-scroll" ref={box} tabIndex={0} onKeyDown={onKey}>
        <div className="cine-strip-inner" style={{ width }}>
          <div className="cine-acts">
            {built.acts.map((a, i) => (
              <div key={i} className={`cine-act k-${a.kind}`} style={{ left: x(a.startMs), width: Math.max(1, x(a.endMs) - x(a.startMs)) }} title={`${a.name}: ${sec(a.endMs - a.startMs)}`}>
                <span>{a.name}</span>
              </div>
            ))}
          </div>
          <div className="cine-slots" key={builtAt}>
            {footage.map((s, i) => (
              <SlotBox key={s.id} s={s} left={x(s.startMs)} width={Math.max(2, x(s.endMs) - x(s.startMs))} on={s.id === sel} order={i} onSeek={onSeek} />
            ))}
          </div>
          <div className="cine-cards">
            {built.cards.map((c, i) => (
              <div key={i} className={`cine-card k-${c.kind}`} style={{ left: x(c.startMs), width: Math.max(2, x(c.endMs) - x(c.startMs)) }} title={`${CARD_NAME[c.kind] ?? c.kind} · ${sec(c.endMs - c.startMs)}`} data-testid="cine-card">
                <span>{CARD_NAME[c.kind] ?? c.kind}</span>
              </div>
            ))}
          </div>
          <IntroSoundDiamonds
            x={x}
            onPick={(id, ms) => {
              if (id) useCinematic.setState({ sel: id });
              onSeek(ms);
            }}
          />
          <StripMusic grid={grid} offsetMs={offsetMs} lengthMs={built.lengthMs} peaks={peaks} width={width} />
          <div className="cine-playhead" style={{ left: x(playheadMs) }} />
        </div>
      </div>
    </section>
  );
}

function SlotBox({ s, left, width, on, order, onSeek }: { s: Slot; left: number; width: number; on: boolean; order: number; onSeek: (ms: number) => void }) {
  const small = width < 46;
  const label = `${s.role ? ROLE_NAME[s.role] : "Slot"} · ${sec(s.endMs - s.startMs)}${s.speed !== 1 ? ` · ${s.speed}×` : ""}${s.locked ? " · locked" : ""}${s.flags.includes("hud") ? " · has a HUD" : ""}${s.flags.includes("empty") ? " · empty" : ""}`;
  return (
    <button
      className={`cine-slot ${on ? "on" : ""} ${s.flags.map((f) => `f-${f}`).join(" ")} ${s.locked ? "locked" : ""}`}
      style={{ left, width, animationDelay: `${Math.min(order, 40) * 35}ms` }}
      onClick={() => {
        useCinematic.setState({ sel: s.id });
        onSeek(s.startMs);
      }}
      title={label}
      aria-label={label}
      aria-pressed={on}
      data-testid="cine-slot"
      data-slot={s.id}
    >
      {s.src ? <ShotThumb mediaKey={s.src.mediaKey} ms={(s.src.inMs + s.src.outMs) / 2} /> : <div className="cine-thumb is-empty" />}
      {TRANS[s.transitionIn] ? <i className="cine-trans" aria-hidden>{TRANS[s.transitionIn]}</i> : null}
      {small ? null : (
        <span className="cine-slot-meta">
          <span className="cine-role">{s.role ? ROLE_NAME[s.role] : "—"}</span>
          <span className="mono">{sec(s.endMs - s.startMs)}</span>
          {s.speed !== 1 ? <span className="cine-badge">{s.speed}×</span> : null}
          {s.locked ? <span className="cine-badge" aria-hidden>🔒</span> : null}
          {s.flags.includes("hud") ? <span className="cine-badge hud">HUD</span> : null}
        </span>
      )}
    </button>
  );
}

function StripMusic({ grid, offsetMs, lengthMs, peaks, width }: { grid: Grid; offsetMs: number; lengthMs: number; peaks: readonly number[]; width: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const bars = useMemo(() => grid.barsIdx.map((i) => grid.beatsMs[i]! - offsetMs).filter((t) => t >= 0 && t <= lengthMs), [grid, offsetMs, lengthMs]);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const h = 34;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(width * dpr);
    c.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = T.tlBg;
    ctx.fillRect(0, 0, width, h);
    const n = peaks.length;
    if (n && grid.durationMs > 0) {
      ctx.fillStyle = T.textFaint;
      for (let px = 0; px < width; px++) {
        const t = offsetMs + (px / width) * lengthMs;
        const i = Math.floor((t / grid.durationMs) * n);
        const v = peaks[Math.min(n - 1, Math.max(0, i))] ?? 0;
        const hh = Math.max(1, v * (h - 6) * 0.5);
        ctx.fillRect(px, h / 2 - hh, 1, hh * 2);
      }
    }
    ctx.fillStyle = alpha(T.text, 0.28);
    for (const b of bars) ctx.fillRect(Math.round((b / lengthMs) * width), 0, 1, h);
    if (grid.dropMs !== null) {
      const d = grid.dropMs - offsetMs;
      if (d >= 0 && d <= lengthMs) {
        const xx = Math.round((d / lengthMs) * width);
        ctx.fillStyle = LIVE.gold;
        ctx.fillRect(xx - 1, 0, 2, h);
      }
    }
  }, [grid, offsetMs, lengthMs, peaks, width, bars]);
  const drop = grid.dropMs !== null ? grid.dropMs - offsetMs : null;
  return (
    <div className="cine-music-row">
      <canvas ref={ref} style={{ width, height: 34 }} aria-hidden />
      {drop !== null && drop >= 0 && drop <= lengthMs ? (
        <span className="cine-drop" style={{ left: (drop / lengthMs) * width }} data-testid="cine-drop">
          DROP
        </span>
      ) : null}
    </div>
  );
}
