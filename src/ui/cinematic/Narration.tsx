/**
 * Cinematic Open → Setup → Narration (§B5): Hayden's own words. Add a voiceover file he recorded (transcribed with
 * Callout's offline engine for word timings) or pick lines from his commentary (ranked by a simple hook score),
 * then captions: on/off, Briefing or Whisper, position and size, and any caption's text fixed by hand.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { backend } from "../../backend";
import { allWords, type Word } from "../../callout/types";
import { CAPTION_PRESETS, placeLines, type NarrLine } from "../../cinematic/captions";
import { setNarration } from "../../cinematic/commands";
import { rankHooks, type Hook } from "../../cinematic/hookScore";
import { activeOf } from "../../cinematic/intro";
import { addVoiceover, useIntroCaptions, useNarration } from "../../cinematic/narrationStore";
import { previewApi } from "../../cinematic/store";
import { useCallout } from "../../state/callout";
import { useApp } from "../../state/store";
import { videoUrl } from "../playback/sources";
import { tc } from "./SlotInspector";
import { TextField } from "./StoryText";

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** Plays one line of a recording's sound (the original, read-only) from its in-point to its out-point. */
function usePlayer() {
  const a = useRef<HTMLAudioElement | null>(null);
  const [on, setOn] = useState<string | null>(null);
  useEffect(() => () => a.current?.pause(), []);
  const play = (id: string, url: string | null, inMs: number, outMs: number) => {
    a.current?.pause();
    if (on === id || !url) return setOn(null);
    const el = new Audio(url);
    a.current = el;
    el.currentTime = inMs / 1000;
    el.ontimeupdate = () => {
      if (el.currentTime * 1000 >= outMs) {
        el.pause();
        setOn(null);
      }
    };
    void el.play().catch(() => setOn(null));
    setOn(id);
  };
  return { on, play };
}

export function Narration() {
  const p = useApp((s) => s.h?.present ?? null);
  const media = useApp((s) => s.media);
  const transcripts = useCallout((s) => s.transcripts);
  const busy = useNarration((s) => s.busy);
  const problem = useNarration((s) => s.problem);
  const vo = useNarration((s) => s.vo);
  const caps = useIntroCaptions();
  const [picking, setPicking] = useState(false);
  const [q, setQ] = useState("");
  const player = usePlayer();
  const v = activeOf(p);
  const byMedia = useMemo(() => new Map<string, Word[]>(Object.entries(transcripts).map(([k, t]) => [k, allWords(t)])), [transcripts]);
  const hooks = useMemo(() => (picking ? rankHooks(byMedia, q).slice(0, 40) : []), [picking, byMedia, q]);
  if (!p || !v?.built) return null;
  const n = v.narration ?? {};
  const lines = n.lines ?? [];
  const cap = n.captions ?? { on: false, preset: "briefing" as const };
  const hasCommentary = byMedia.size > 0 && [...byMedia.values()].some((w) => w.length);
  const canTranscribe = !!backend.cinematic;
  const voWords = n.voiceover ? vo[n.voiceover.key] : undefined;
  const len = v.built.lengthMs;
  const nameOf = (k: string) => p.media.find((m) => m.key === k)?.name ?? "recording";
  const urlOf = (k: string) => {
    const m = p.media.find((x) => x.key === k);
    return m ? videoUrl(m, media[k]) : null;
  };

  const togglePick = (h: Hook) => {
    const has = lines.some((l) => l.id === h.id);
    setNarration((cur) => {
      const kept: Omit<NarrLine, "atMs">[] = (cur.lines ?? []).filter((l) => l.id !== h.id);
      if (!has) kept.push({ id: h.id, mediaKey: h.mediaKey, stream: h.stream, inMs: h.inMs, outMs: h.outMs, text: h.text });
      const start = cur.lines?.[0]?.atMs ?? 0;
      return { ...cur, lines: placeLines(kept, start), captions: cur.captions ?? { on: true, preset: "briefing" } };
    }, has ? "Intro: line removed" : "Intro: commentary line added");
  };
  const nudge = (d: number) =>
    setNarration((cur) => {
      if (cur.voiceover) return { ...cur, voiceover: { ...cur.voiceover, atMs: Math.max(0, Math.min(len - 100, cur.voiceover.atMs + d)) } };
      const first = cur.lines?.[0];
      return first ? { ...cur, lines: placeLines(cur.lines!, Math.max(0, Math.min(len - 100, first.atMs + d))) } : cur;
    }, "Intro: narration moved");
  const starts = n.voiceover?.atMs ?? lines[0]?.atMs;

  return (
    <div className="cine-narr" data-testid="cine-narration">
      {n.voiceover ? (
        <div className="cine-vo row">
          <span className="ellipsis grow" title={n.voiceover.path}>
            🎙 {n.voiceover.name} <span className="faint">· {secs(n.voiceover.durationMs)}</span>
          </span>
          <button className="btn small ghost" onClick={() => setNarration((c) => ({ ...c, voiceover: undefined }), "Intro: voiceover removed")} data-testid="narr-vo-remove">
            Remove
          </button>
        </div>
      ) : (
        <div className="row">
          <button className="btn small" onClick={() => void addVoiceover()} disabled={!canTranscribe || !!busy} data-testid="narr-vo-add" title={canTranscribe ? "A WAV/MP3 you recorded (read in place, never changed)" : "The desktop app adds voiceover files"}>
            Add voiceover file
          </button>
          <button className={`btn small ${picking ? "on" : ""}`} onClick={() => setPicking((x) => !x)} disabled={!hasCommentary} aria-expanded={picking} data-testid="narr-pick" title={hasCommentary ? "Lines from your commentary, best openers first" : "Transcribe a recording in Callout first"}>
            Pick lines from commentary {lines.length ? `(${lines.length})` : ""}
          </button>
        </div>
      )}
      {busy ? <p className="cine-note" data-testid="narr-busy">Finding the words in {busy}… (Jobs shows progress)</p> : null}
      {problem ? <p className="cine-note warn" data-testid="narr-problem">{problem}</p> : null}
      {n.voiceover && !voWords && !busy && !problem ? <p className="cine-note faint">Waiting for the voiceover's words…</p> : null}
      {!hasCommentary && !n.voiceover ? <p className="faint small">No commentary words yet: transcribe a recording in Callout to pick lines from it.</p> : null}
      {picking && !n.voiceover ? (
        <div className="cine-hooks">
          <input className="cine-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search what you said" aria-label="Search your commentary" data-testid="narr-search" />
          <ul data-testid="narr-hooks">
            {hooks.map((h) => {
              const on = lines.some((l) => l.id === h.id);
              return (
                <li key={h.id} className={`cine-hook ${on ? "on" : ""}`}>
                  <button className="btn small ghost" onClick={() => player.play(h.id, urlOf(h.mediaKey), h.inMs, h.outMs)} aria-label={player.on === h.id ? "Stop" : "Play this line"}>
                    {player.on === h.id ? "■" : "▶"}
                  </button>
                  <button className="cine-hook-body" onClick={() => togglePick(h)} aria-pressed={on} data-testid="narr-hook">
                    <q className="cine-quote">{h.text}</q>
                    <span className="faint small">
                      {h.why.length ? h.why.join(" · ") : "—"} · {nameOf(h.mediaKey)} <span className="mono">{tc(h.inMs)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
            {!hooks.length ? <li className="faint small">Nothing matches.</li> : null}
          </ul>
        </div>
      ) : null}
      {starts !== undefined ? (
        <div className="row small">
          <span className="dim grow">Starts at {secs(starts)}</span>
          <button className="btn small ghost" onClick={() => nudge(-500)} aria-label="Start half a second earlier">
            −0.5 s
          </button>
          <button className="btn small ghost" onClick={() => nudge(500)} aria-label="Start half a second later">
            +0.5 s
          </button>
        </div>
      ) : null}

      <label className="cine-check">
        <input type="checkbox" checked={cap.on} onChange={(e) => setNarration((c) => ({ ...c, captions: { ...(c.captions ?? { preset: "briefing" }), on: e.target.checked } }), e.target.checked ? "Intro: captions on" : "Intro: captions off")} data-testid="narr-captions" /> Captions
      </label>
      {cap.on ? (
        <>
          <div className="seg" role="radiogroup" aria-label="Caption look">
            {CAPTION_PRESETS.map((x) => (
              <button key={x.id} className={`btn small ${cap.preset === x.id ? "on" : ""}`} role="radio" aria-checked={cap.preset === x.id} title={x.blurb} onClick={() => setNarration((c) => ({ ...c, captions: { ...cap, ...c.captions, preset: x.id } }), `Intro: ${x.name} captions`)} data-testid={`narr-preset-${x.id}`}>
                {x.name}
              </button>
            ))}
          </div>
          <label className="cine-field">
            <span className="dim">Position</span>
            <input type="range" min={10} max={92} step={1} value={Math.round((cap.y ?? (cap.preset === "whisper" ? 0.88 : 0.78)) * 100)} onChange={(e) => setNarration((c) => ({ ...c, captions: { ...cap, ...c.captions, y: Number(e.target.value) / 100 } }), "Intro: caption position")} />
          </label>
          <label className="cine-field">
            <span className="dim">Size</span>
            <input type="range" min={60} max={160} step={5} value={Math.round((cap.size ?? 1) * 100)} onChange={(e) => setNarration((c) => ({ ...c, captions: { ...cap, ...c.captions, size: Number(e.target.value) / 100 } }), "Intro: caption size")} />
          </label>
          <ol className="cine-caps" data-testid="narr-caps">
            {caps.map((c) => (
              <li key={c.id} className={c.edited ? "edited" : ""}>
                <button className="mono faint small cine-cap-time" onClick={() => previewApi.seek(c.startMs)} title="Show it in the preview">
                  {tc(c.startMs)}
                </button>
                <TextField
                  label=""
                  value={c.text}
                  onCommit={(x) =>
                    setNarration((cur) => {
                      const fixes = { ...(cur.fixes ?? {}) };
                      const heard = c.words.map((w) => w.text).join(" ");
                      if (!x || (c.words.length && x === heard)) delete fixes[c.id];
                      else fixes[c.id] = x;
                      const manual = !c.words.length && !x ? (cur.manual ?? []).filter((m) => m.id !== c.id) : cur.manual;
                      return { ...cur, fixes, manual };
                    }, "Intro: caption fixed")
                  }
                  testid="narr-cap"
                />
              </li>
            ))}
          </ol>
          <button
            className="btn small ghost"
            onClick={() => {
              const at = Math.max(0, Math.min(len - 500, previewApi.now()));
              setNarration((c) => ({ ...c, manual: [...(c.manual ?? []), { id: `m-${Date.now().toString(36)}`, startMs: Math.round(at), endMs: Math.round(Math.min(len, at + 1600)), text: "…" }] }), "Intro: caption typed");
            }}
            data-testid="narr-cap-add"
          >
            + Type a caption at the playhead
          </button>
        </>
      ) : null}
    </div>
  );
}
