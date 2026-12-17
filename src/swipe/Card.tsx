/** One swipe card: the clip playing, what the analysis found, the suggestion, and the KEEP / CUT / ★ / LATER stamps. */
import { useEffect, useRef, type CSSProperties, type PointerEvent as RPE } from "react";
import { LABEL_INFO } from "../core/types";
import { f2ms, hms, type Clip, type Media, type Project } from "../edit/model";
import { suggestion } from "../edit/ops";
import type { Dir } from "./deck";
import type { DragView } from "./gestures";
import type { Player } from "./preload";
import { caption, wordsOfClip } from "../callout/core";
import { useCallout, useCalloutSettings, wordIndex } from "../state/callout";

/** Callout: the first words said in this clip (Settings → Callout → captions). */
function CardCaption({ p, clip, media }: { p: Project; clip: Clip; media: Media | undefined }) {
  const transcripts = useCallout((s) => s.transcripts);
  const on = useCalloutSettings().captions;
  if (!on || !media || !transcripts[clip.mediaKey]) return null;
  const text = caption(wordsOfClip(clip, media.fps, wordIndex(transcripts)), p.wordEdits ?? {});
  return text ? (
    <div className="card-caption" data-testid="card-caption">
      {text}
    </div>
  ) : null;
}

export const STAMP: Record<Dir, { text: string; cls: string }> = {
  right: { text: "KEEP", cls: "keep" },
  left: { text: "CUT", cls: "cut" },
  up: { text: "★ STAR", cls: "star" },
  down: { text: "LATER", cls: "later" },
};

interface Props {
  p: Project;
  clip: Clip;
  media: Media | undefined;
  player: Player | undefined;
  role: "current" | "next";
  drag?: DragView | null;
  bounce?: boolean;
  playing?: boolean;
  progress?: number;
  rate?: number;
  /** The stamp each direction shows (Settings → Swipe review decides what each does). */
  stamps?: Record<Dir, { text: string; cls: string }>;
  onPointerDown?: (e: RPE<HTMLDivElement>) => void;
  onPointerMove?: (e: RPE<HTMLDivElement>) => void;
  onPointerUp?: (e: RPE<HTMLDivElement>) => void;
}

export function Card({ p, clip, media, player, role, drag, bounce, playing, progress, rate, stamps = STAMP, onPointerDown, onPointerMove, onPointerUp }: Props) {
  const slot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const s = slot.current;
    if (s && player && player.video.parentElement !== s) s.appendChild(player.video);
  });
  const info = LABEL_INFO[clip.label];
  const seg = p.segments[clip.mediaKey]?.find((x) => x.id === clip.segId);
  const sug = suggestion(clip);
  const ms = media ? f2ms(clip.outF - clip.inF, media.fps) : 0;
  const style: CSSProperties = drag ? { transform: `translate(${drag.x}px, ${drag.y}px) rotate(${drag.rot}deg)`, transition: "none" } : {};
  return (
    <div
      className={`card ${role} ${bounce ? "bounce" : ""}`}
      style={{ ...style, ["--label" as string]: info.color }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      data-testid={role === "current" ? "swipe-card" : undefined}
      aria-label={role === "current" ? `${info.name} clip, ${hms(ms)}` : undefined}
    >
      <div className="card-media" ref={slot}>
        {!player?.video.getAttribute("src") ? <div className="card-wait">Getting this recording ready to play…</div> : null}
      </div>
      {role === "current" && drag?.dir ? (
        <div className={`stamp ${stamps[drag.dir].cls}`} style={{ opacity: Math.min(1, drag.amount) }} data-testid="swipe-stamp">
          {stamps[drag.dir].text}
        </div>
      ) : null}
      <div className="card-top">
        <span className="label-pill big" style={{ background: info.color }}>
          {info.glyph} {info.name}
        </span>
        {clip.reaction ? <span className="chip gold">★ REACTION</span> : null}
        {clip.auto ? <span className="chip auto">AUTO</span> : null}
        {clip.locked ? <span className="chip ok">KEPT</span> : null}
        {clip.starred ? <span className="chip gold">★</span> : null}
        {clip.later ? <span className="chip">LATER</span> : null}
        <span className="grow" />
        {role === "current" && rate && rate !== 1 ? <span className="chip busy">{rate}×</span> : null}
        <span className="card-len mono">{hms(ms)}</span>
      </div>
      <div className="card-bottom">
        <div className="card-facts">
          <span>{seg?.hits ? `≈ ${seg.hits} shot-like sound${seg.hits === 1 ? "" : "s"}` : info.plain}</span>
          {seg?.talkMs ? <span>· talking {hms(seg.talkMs)}</span> : null}
          {seg ? (
            <span className="intensity" aria-label={`Intensity ${seg.intensity} of 5`}>
              {[0, 1, 2, 3, 4].map((k) => (
                <i key={k} className={k < seg.intensity ? "" : "off"} />
              ))}
            </span>
          ) : null}
        </div>
        <div className="row wrap">
          {sug !== "none" ? <span className={`sug ${sug}`}>Suggestion: {sug === "cut" ? "cut" : "keep"}</span> : null}
          {clip.label === "FIGHT" ? <span className="sug protect">Protected fight</span> : null}
          {clip.tags.map((t) => {
            const d = p.tags.find((x) => x.id === t);
            return d ? (
              <span key={t} className="tag-chip" style={{ borderColor: d.color }}>
                <span className="tag-dot" style={{ background: d.color }} /> {d.name}
              </span>
            ) : null;
          })}
          <span className="grow" />
          <span className="faint mono small-text">
            {media?.name} @ {media ? hms(f2ms(clip.inF, media.fps)) : ""}
          </span>
        </div>
        {clip.note ? <div className="card-note">“{clip.note}”</div> : null}
        <CardCaption p={p} clip={clip} media={media} />
        {role === "current" ? (
          <div className="card-progress" aria-hidden>
            <span style={{ width: `${Math.round((progress ?? 0) * 100)}%` }} />
          </div>
        ) : null}
      </div>
      {role === "current" && !playing ? <div className="card-paused" aria-hidden>❚❚</div> : null}
    </div>
  );
}
