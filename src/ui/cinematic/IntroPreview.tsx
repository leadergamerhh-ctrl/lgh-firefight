/**
 * Cinematic Open → Preview (centre): the intro played live at 16:9. Two video decks swap at each cut (the next shot
 * is loaded and parked on its in-point before it's needed); dissolves fade the new deck in, flashes and dips are
 * overlays; letterbox, vignette, grade and cards are drawn on top. The music is the clock. The recordings are only
 * read; the preview plays the music, not the game audio (the levels are in the export).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { backend } from "../../backend";
import type { Alternative, Assembly, Slot } from "../../cinematic/assemble";
import type { Style } from "../../cinematic/styles";
import type { MusicRef } from "../../cinematic/types";
import { useApp } from "../../state/store";
import { videoUrl } from "../playback/sources";
import { CardView } from "./CardView";
import { cardFace } from "../../cinematic/cards";
import { activeOf } from "../../cinematic/intro";
import { tc } from "./SlotInspector";
import { ShotThumb } from "./ShotThumb";
import { effectSpecs, liveLook } from "../../cinematic/treatments";
import { captionAt, shownText } from "../../cinematic/captions";
import { useIntroCaptions } from "../../cinematic/narrationStore";



interface Deck {
  slotId: string | null;
  url: string | null;
}

export { previewApi } from "../../cinematic/store";
import { previewApi } from "../../cinematic/store";

export function IntroPreview({ built, style, music, onTime, hover }: { built: Assembly | null; style: Style; music: MusicRef | null; onTime: (ms: number) => void; hover: Alternative | null }) {
  const p = useApp((s) => s.h?.present ?? null);
  const media = useApp((s) => s.media);
  const tagline = useApp((s) => s.settings.cinematic?.tagline);
  const ver = activeOf(p);
  const vid0 = useRef<HTMLVideoElement>(null);
  const vid1 = useRef<HTMLVideoElement>(null);
  const vids = useMemo(() => [vid0, vid1], []);
  const decks = useRef<[Deck, Deck]>([{ slotId: null, url: null }, { slotId: null, url: null }]);
  const front = useRef(0);
  const audio = useRef<HTMLAudioElement | null>(null);
  const clock = useRef({ t: 0, at: 0, playing: false });
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [fx, setFx] = useState<{ kind: "flash" | "dip" | null; key: number }>({ kind: null, key: 0 });
  const [front2, setFront2] = useState(0);
  const lastSlot = useRef<string | null>(null);
  const len = built?.lengthMs ?? 0;
  const offset = music?.fix.offsetMs ?? 0;
  const fade = (music?.fix.ending ?? style.ending) === "fade";

  const slotAt = useCallback((ms: number): Slot | null => built?.slots.find((s) => s.startMs <= ms && s.endMs > ms) ?? null, [built]);
  const urlOf = useCallback(
    (key: string) => {
      const m = p?.media.find((x) => x.key === key);
      return m ? videoUrl(m, media[key]) : null;
    },
    [p, media],
  );

  /** Puts slot `s` on a deck at intro time `ms` (the back deck unless it's already loaded). */
  const load = useCallback(
    (s: Slot, ms: number, which: number) => {
      const v = vids[which]!.current;
      if (!v || !s.src) return;
      const url = urlOf(s.src.mediaKey);
      const d = decks.current[which]!;
      if (url && d.url !== url) {
        v.src = url;
        d.url = url;
      }
      d.slotId = s.id;
      const want = (s.src.inMs + Math.max(0, ms - s.startMs) * s.speed) / 1000;
      if (Math.abs(v.currentTime - want) > 0.08) v.currentTime = want;
      v.playbackRate = s.speed;
    },
    [urlOf, vids],
  );

  const frame = useCallback(
    (ms: number, scrub: boolean) => {
      const s = slotAt(ms);
      if (s?.id !== lastSlot.current) {
        const prev = lastSlot.current;
        lastSlot.current = s?.id ?? null;
        if (s?.src) {
          let which = decks.current.findIndex((d) => d.slotId === s.id);
          if (which < 0) which = 1 - front.current;
          load(s, ms, which);
          front.current = which;
          setFront2(which);
          const v = vids[which]!.current;
          if (v && clock.current.playing) void v.play().catch(() => {});
          vids[1 - which]!.current?.pause();
        }
        if (prev !== null && s && !scrub && (s.transitionIn === "flash" || s.transitionIn === "dip")) setFx((f) => ({ kind: s.transitionIn as "flash" | "dip", key: f.key + 1 }));
        // Park the next shot on the other deck.
        const next = built?.slots.find((x) => x.startMs >= (s?.endMs ?? ms) - 1 && x.src);
        if (next) load(next, next.startMs, 1 - front.current);
      } else if (scrub && s?.src) load(s, ms, front.current);
    },
    [slotAt, load, built, vids],
  );

  const tick = useCallback(() => {
    const c = clock.current;
    let ms = c.t;
    if (c.playing) {
      const a = audio.current;
      ms = a && !a.paused ? a.currentTime * 1000 - offset : c.t + (performance.now() - c.at);
      if (ms >= len) {
        if (loop) {
          seekTo(0);
          return;
        }
        stop(len);
        return;
      }
    }
    frame(ms, false);
    syncVo(ms, c.playing);
    setT(ms);
    onTime(ms);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offset, len, loop, frame, onTime]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const go = () => {
      tick();
      raf = requestAnimationFrame(go);
    };
    raf = requestAnimationFrame(go);
    return () => cancelAnimationFrame(raf);
  }, [playing, tick]);

  // The voiceover (the original file, read-only), kept in step with the intro's clock.
  const voRef = ver?.narration?.voiceover ?? null;
  const vo = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    vo.current?.pause();
    vo.current = voRef && backend.cinematic ? new Audio(backend.cinematic.musicUrl(voRef)) : null;
    return () => vo.current?.pause();
  }, [voRef?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const syncVo = (ms: number, on: boolean) => {
    const a = vo.current;
    if (!a || !voRef) return;
    const want = ms - voRef.atMs;
    if (!on || want < 0 || want >= voRef.durationMs) {
      if (!a.paused) a.pause();
      return;
    }
    if (a.paused || Math.abs(a.currentTime * 1000 - want) > 250) {
      a.currentTime = want / 1000;
      if (a.paused) void a.play().catch(() => {});
    }
  };

  // The music player (the original file, read-only).
  useEffect(() => {
    audio.current?.pause();
    audio.current = music && backend.cinematic ? new Audio(backend.cinematic.musicUrl(music)) : null;
    return () => audio.current?.pause();
  }, [music?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const stop = (at: number) => {
    clock.current = { t: at, at: performance.now(), playing: false };
    audio.current?.pause();
    vo.current?.pause();
    vids.forEach((v) => v.current?.pause());
    setPlaying(false);
    setT(at);
    onTime(at);
  };
  const seekTo = (ms: number) => {
    const at = Math.max(0, Math.min(len, ms));
    clock.current = { ...clock.current, t: at, at: performance.now() };
    if (audio.current) audio.current.currentTime = (offset + at) / 1000;
    lastSlot.current = "seek";
    frame(at, true);
    setT(at);
    onTime(at);
  };
  const toggle = () => {
    if (!built) return;
    if (clock.current.playing) return stop(t);
    const from = t >= len - 50 ? 0 : t;
    clock.current = { t: from, at: performance.now(), playing: true };
    const a = audio.current;
    if (a) {
      a.currentTime = (offset + from) / 1000;
      void a.play().catch(() => {});
    }
    lastSlot.current = "play";
    frame(from, true);
    const v = vids[front.current]!.current;
    if (v && slotAt(from)?.src) void v.play().catch(() => {});
    setPlaying(true);
  };
  previewApi.toggle = toggle;
  previewApi.seek = seekTo;
  previewApi.now = () => t;

  // A new build or swap: show the frame under the playhead again.
  useEffect(() => {
    lastSlot.current = "rebuild";
    if (built) frame(Math.min(t, built.lengthMs), true);
  }, [built]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => stop(0), []); // eslint-disable-line react-hooks/exhaustive-deps

  // Hovering an alternative shows it in place (paused on its middle frame).
  useEffect(() => {
    if (!hover) return;
    const v = vids[front.current]!.current;
    const url = urlOf(hover.src.mediaKey);
    if (!v || !url) return;
    if (decks.current[front.current]!.url !== url) {
      v.src = url;
      decks.current[front.current]!.url = url;
    }
    decks.current[front.current]!.slotId = null;
    v.currentTime = (hover.src.inMs + hover.src.outMs) / 2000;
    return () => {
      lastSlot.current = "hover";
      frame(clock.current.t, true);
    };
  }, [hover]); // eslint-disable-line react-hooks/exhaustive-deps

  const caps = useIntroCaptions();
  const capSet = ver?.narration?.captions;
  const cap = capSet?.on ? captionAt(caps, t) : null;
  const s = slotAt(t);
  const look = liveLook(ver, s, t);
  const comic = useMemo(() => (ver ? effectSpecs(ver, style).find((e) => e.kind === "comic") : undefined), [ver, style]);
  const comicNow = comic?.kind === "comic" && t >= comic.startMs && t < comic.endMs ? comic : null;
  const cards = built?.cards.filter((c) => c.startMs <= t && c.endMs > t) ?? [];
  const blackCard = cards.find((c) => c.slotId === null);
  const dissolve = s?.transitionIn === "dissolve" && t - s.startMs < 600 && playing;
  const tail = fade && built && t > built.lengthMs - (built.lengthMs > 0 ? Math.min(2400, built.lengthMs * 0.05) : 0) ? (t - (built.lengthMs - 2400)) / 2400 : 0;
  return (
    <section className="cine-preview" data-testid="cine-preview">
      <div className={`cine-screen grade-${s?.grade ?? "auto"} ${s?.family ? `fam-${s.family}` : ""}`}>
        {[0, 1].map((i) => (
          <video key={i} ref={vids[i]} muted playsInline preload="auto" className={`${front2 === i && s?.src && !blackCard ? "front" : ""} ${front2 === i && dissolve ? "dissolve" : ""}`} style={front2 === i ? { transform: look.transform, filter: look.filter } : undefined} />
        ))}
        {look.paper > 0 ? <div className="cine-paper" style={{ opacity: look.paper }} data-testid="cine-sketch-live" /> : null}
        {comicNow ? (
          <div className="cine-comic" data-testid="cine-comic-live">
            {comicNow.frames.map((f, i) =>
              t - comicNow.startMs >= f.atMs ? <ShotThumb key={i} mediaKey={f.mediaKey} ms={f.ms} className={`cine-comic-panel p${i % 6}`} /> : null,
            )}
            {comicNow.stickers.map((w, i) => (
              <span key={i} className={`cine-sticker s${i}`}>
                {w}
              </span>
            ))}
          </div>
        ) : null}
        {hover ? <div className="cine-hover-tag">Alternative · {tc(hover.src.inMs)}</div> : null}
        {!built ? <div className="cine-screen-empty">Build the intro to watch it here.</div> : null}
        {built && s && !s.src && !blackCard ? <div className="cine-screen-empty">Empty slot</div> : null}
        {cards.map((c, i) => (
          <CardView key={i} c={c} t={t} face={cardFace(c, ver ?? {}, { projectName: p?.name ?? "", tagline })} />
        ))}
        {cap && capSet ? (
          <div className={`cine-caption ${capSet.preset}`} style={{ top: `${(capSet.y ?? (capSet.preset === "whisper" ? 0.88 : 0.78)) * 100}%`, fontSize: `${(capSet.preset === "whisper" ? 1.8 : 3.2) * (capSet.size ?? 1)}cqw` }} data-testid="cine-caption">
            {capSet.preset === "briefing" ? shownText(cap, t) : cap.text}
          </div>
        ) : null}
        {style.vignette > 0 ? <div className="cine-vignette" style={{ opacity: style.vignette }} /> : null}
        {style.letterbox ? <div className="cine-letterbox" /> : null}
        {fx.kind ? <div key={fx.key} className={`cine-fx ${fx.kind}`} /> : null}
        {tail > 0 ? <div className="cine-fadeout" style={{ opacity: Math.min(1, tail) }} /> : null}
        {built && t >= built.lengthMs - 1 && !playing ? <div className="cine-screen-black" /> : null}
      </div>
      <div className="cine-transport">
        <button className="btn small" onClick={toggle} disabled={!built} aria-label={playing ? "Pause the intro" : "Play the intro"} data-testid="cine-play">
          {playing ? "❚❚" : "▶"} <span className="kbd">Space</span>
        </button>
        <button className={`btn small ghost ${loop ? "on" : ""}`} onClick={() => setLoop((l) => !l)} aria-pressed={loop}>
          Loop
        </button>
        <input type="range" min={0} max={Math.max(1, len)} step={10} value={Math.min(t, len)} onChange={(e) => seekTo(Number(e.target.value))} aria-label="Intro position" disabled={!built} className="grow" />
        <span className="mono faint" data-testid="cine-time">
          {tc(t)} / {tc(len)}
        </span>
      </div>
    </section>
  );
}
