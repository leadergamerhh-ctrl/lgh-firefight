/**
 * Sync detail: why a song lines up. The range with its elims, and the song under it: bars, phrases, hits, bar-jumps
 * and the drop, with a line for every elim that says what it lands on. Looking only; nothing changes here.
 */
import { useEffect, useRef, useState } from "react";
import type { Project } from "../../edit/model";
import { f2ms } from "../../edit/model";
import { isElim } from "../../musicboard/elims/ops";
import type { Board, Lined } from "../../musicboard/swipe/commands";
import { songAt, type Landing } from "../../musicboard/engine/sync";
import { ordinal } from "../../musicboard/engine/why";
import { fpsOf } from "../../musicboard/track";
import { STYLE_NAME } from "../../musicboard/types";
import { LIVE } from "../../theme/accent";
import { alpha, T } from "../../theme/tokens";
import { usePeaks } from "./PlacedWave";

const H = 132;
const KIND: Record<Landing["kind"], string> = { drop: "the drop", stop: "a cut-out", accent: "a hard hit", downbeat: "the first beat of a bar", off: "no hit" };

export function landingText(l: Landing, fps: number): string {
  if (l.on) return `on ${KIND[l.kind]}`;
  if (l.kind === "off") return "between hits";
  const ms = Math.round((Math.abs(l.offF) / fps) * 1000);
  return `${ms} ms ${l.offF > 0 ? "before" : "after"} ${KIND[l.kind]}`;
}

export function SyncDetail({ p, b, l, onClose }: { p: Project; b: Board; l: Lined; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(560);
  const peaks = usePeaks(l.song.hash);
  const fps = fpsOf(p);
  const sync = l.sync;
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(220, Math.floor(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    const c = canvas.current;
    const g = c?.getContext("2d");
    if (!c || !g || !sync) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = w * dpr;
    c.height = H * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, H);
    const a = Math.min(b.range.startF, sync.startF);
    const z = Math.max(b.range.endF, sync.endF);
    const x = (f: number) => ((f - a) / Math.max(1, z - a)) * w;
    const top = 26;
    const base = H - 20;
    // The range, on a slightly lighter ground than the lead-in and the tail.
    g.fillStyle = T.panelRaised;
    g.fillRect(x(b.range.startF), top, x(b.range.endF) - x(b.range.startF), base - top);
    const toSeq = (songF: number, q: { songInF: number; seqF: number }) => q.seqF + songF - q.songInF;
    const sf = (ms: number) => Math.round((ms / 1000) * fps);
    for (const q of sync.pieces) {
      const inside = (f: number) => f >= q.songInF && f <= q.songInF + q.lenF;
      if (peaks?.length) {
        const per = peaks.length / Math.max(1, l.song.durMs);
        g.fillStyle = alpha(T.textMuted, 0.5);
        const mid = (top + base) / 2;
        for (let px = Math.floor(x(q.seqF)); px < x(q.seqF + q.lenF); px += 2) {
          const f = a + (px / w) * (z - a);
          const v = peaks[Math.floor(f2ms(q.songInF + f - q.seqF, p.seq.fps) * per)] ?? 0;
          const y = Math.max(0.5, v * ((base - top) / 2 - 6));
          g.fillRect(px, mid - y, 1.2, y * 2);
        }
      }
      for (const ms of l.map.bars) if (inside(sf(ms))) {
        const phrase = l.map.phrases.includes(ms);
        g.fillStyle = alpha(T.text, phrase ? 0.45 : 0.16);
        g.fillRect(x(toSeq(sf(ms), q)), phrase ? top : base - 14, 1, phrase ? base - top : 14);
      }
      let dot = -1e9;
      for (const h of l.map.hits) if (inside(sf(h.ms)) && h.kind !== "downbeat") {
        const hx = x(toSeq(sf(h.ms), q));
        if (hx - dot < 6 && h.strength < 0.9) continue;
        dot = hx;
        g.fillStyle = alpha(LIVE.gold, 0.3 + 0.7 * h.strength);
        g.beginPath();
        g.arc(hx, base - 5, h.kind === "drop" ? 0 : 2.4, 0, Math.PI * 2);
        g.fill();
      }
    }
    let named = -1e9;
    for (const q of sync.pieces.slice(1)) {
      g.fillStyle = LIVE.gold;
      g.fillRect(x(q.seqF) - 0.5, top - 6, 1, base - top + 12);
      g.font = `10px ${getComputedStyle(c).getPropertyValue("--mono") || "monospace"}`;
      // Two jumps close together share one label.
      const tx = Math.min(w - 26, x(q.seqF) + 3);
      if (tx - named > 30) g.fillText("jump", (named = tx), base + 14);
    }
    for (const e of sync.landings) {
      const at = x(e.f);
      g.strokeStyle = e.on ? LIVE.gold : alpha(LIVE.gold, 0.45);
      g.lineWidth = e.on ? 1.6 : 1;
      g.beginPath();
      g.moveTo(at, top - 4);
      g.lineTo(at, base);
      g.moveTo(at + 5, top - 12);
      g.arc(at, top - 12, 5, 0, Math.PI * 2);
      g.moveTo(at - 8, top - 12);
      g.lineTo(at + 8, top - 12);
      g.moveTo(at, top - 20);
      g.lineTo(at, top - 4);
      g.stroke();
    }
    if (sync.dropF !== null) {
      const at = x(sync.dropF);
      g.fillStyle = LIVE.gold;
      g.beginPath();
      g.moveTo(at, base - 12);
      g.lineTo(at + 6, base - 5);
      g.lineTo(at, base + 2);
      g.lineTo(at - 6, base - 5);
      g.closePath();
      g.fill();
    }
  }, [p, b, l, sync, peaks, w, fps]);
  if (!sync) return null;
  const start = songAt(sync.pieces, sync.startF);
  return (
    <section className="mb-sync-detail" aria-label={`How ${l.song.name} lines up`} data-testid="mb-sync-detail">
      <div className="row">
        <h3 className="sub ellip">
          {l.song.name} · {STYLE_NAME[l.style]}
        </h3>
        <span className="grow" />
        <button className="btn small ghost" onClick={onClose} aria-label="Close sync detail" data-testid="mb-detail-close">
          ✕
        </button>
      </div>
      <div ref={wrap}>
        <canvas ref={canvas} style={{ width: "100%", height: H }} role="img" aria-label="The clip's elims over the song's bars and hits" />
      </div>
      <ul className="mb-lands">
        {sync.landings.map((x) => {
          const i = b.synced.findIndex((e) => e.elim.id === x.elimId);
          const e = b.synced[i];
          if (!e) return null;
          return (
            <li key={`${x.elimId}:${x.f}`} className={x.on ? "on" : ""}>
              <span aria-hidden>{x.on ? "◆" : "◇"}</span> {isElim(e.elim) ? `${ordinal(i + 1)} elim` : `${ordinal(i + 1)} possible elim`}: {landingText(x, fps)}
            </li>
          );
        })}
        {sync.landings.length ? null : <li>No elims here, so it starts and ends with the song's own phrases.</li>}
      </ul>
      <p className="faint">
        {start !== null ? `Starts ${(start / fps).toFixed(1)} s into the song` : ""}
        {sync.pieces.length > 1 ? ` · ${sync.pieces.length - 1} bar-jump${sync.pieces.length === 2 ? "" : "s"}` : " · one unbroken piece"}
        {sync.endsOnPhrase ? " · ends on the phrase" : " · fades out"}. Your footage never moves; only the song does.
      </p>
    </section>
  );
}
