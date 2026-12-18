/**
 * 2.6 Drag Anywhere · "Picks for 0:12.4": three cards matched to one exact spot (a pin, or a kept sound Hayden asked
 * to re-suggest). Same cards, swipes and keys as the per-clip hand; Esc or "Remove pin" puts the panel back.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../../edit/model";
import { useApp } from "../../../state/store";
import { useCustom } from "../../../settings/store";
import { DIR_ARROW, type Dir } from "../../../swipe/deck";
import { CATEGORY_NAME, CATEGORIES, type Category } from "../../../sfxboard/types";
import { useSfx } from "../../../sfxboard/store";
import { sfxOf } from "../../../sfxboard/engine/board";
import { INTENT_NAME, INTENTS, type Intent, type PickAct } from "../../../sfxboard/engine/palette";
import type { Candidate } from "../../../sfxboard/engine/fit";
import { usePickPrefs } from "../../../sfxboard/swipepicks/commands";
import { dirOf, soundDirs } from "../../../sfxboard/swipepicks/directions";
import { closeSpot, keepSpotCard, keepSpotSound, replaceSpotCard, rerollSpot, setSpotBrowse, setSpotIntent, skipSpotCard, spotHand, useSpot } from "../../../sfxboard/swipepicks/spotCommands";
import { spotTime } from "../../../sfxboard/swipepicks/spotMode";
import { previewSound, stopPreview, usePreview } from "../../../sfxboard/preview";
import { comboOf, matchAction } from "../../../state/keys";
import { Wave } from "../LibrarySettings";
import { useCardSwipe } from "./useCardSwipe";
import { SoundGrip } from "./SwipePicks";
import { previewInContext } from "../SfxPanel";

const bars = (score: number) => (score >= 75 ? 3 : score >= 60 ? 2 : 1);

export function SpotPicks({ p }: { p: Project }) {
  const spot = useSpot((s) => s.spot);
  useSpot((s) => s.slots);
  useSpot((s) => s.intent);
  const browse = useSpot((s) => s.browse);
  useSfxTick();
  const prefs = usePickPrefs();
  const clipDirs = useCustom((s) => s.c.swipe.dirs);
  const dirs = soundDirs(prefs, clipDirs);
  const km = useApp((s) => s.keymap);
  const reduce = useApp((s) => s.prefs.reduceMotion);
  const [focus, setFocus] = useState(0);
  useEffect(() => setFocus(0), [spot]);
  // Keyboard first: the cards take focus when a spot opens (1/2/3, arrows, Esc work at once), and the timeline gets
  // it back when they close.
  const root = useRef<HTMLDivElement>(null);
  const spotKey = spot ? `${spot.kind}:${spot.seqF}:${spot.cueId ?? ""}` : "";
  useEffect(() => {
    if (!spotKey || browse) return;
    root.current?.focus({ preventScroll: true });
  }, [spotKey, browse]);
  useEffect(() => {
    const el = root;
    return () => {
      const a = document.activeElement;
      if (!a || a === document.body || (el.current && el.current.contains(a))) (document.querySelector('[data-testid="timeline-canvas"]') as HTMLElement | null)?.focus({ preventScroll: true });
    };
  }, []);
  const h = spotHand(p);
  if (!spot || !h) return null;
  const { picks, cards } = h;
  const time = spotTime(p, spot.seqF);
  const cue = spot.cueId ? sfxOf(p).cues.find((q) => q.id === spot.cueId) : undefined;
  const top = picks.intents[0];

  const act = (a: PickAct, i: number) => {
    if (a === "keep" || a === "star") keepSpotCard(i);
    else if (a === "replace") replaceSpotCard(i);
    else skipSpotCard(i);
  };
  const hear = (c: Candidate, alone: boolean) => {
    if (alone || !picks.clipId) previewSound(c.sound.id, { startMs: c.soundStartMs, gainDb: c.gainDb });
    else previewInContext(p, (spot.seqF / (p.seq.fps[0] / p.seq.fps[1])) * 1000, c.sound, c.gainDb, c.soundStartMs);
  };

  const onKey = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA") return;
    if (browse) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeSpot();
      }
      return;
    }
    const a = matchAction(km, comboOf(e), "swipepicks");
    if (!a) return;
    const c = cards[focus];
    switch (a) {
      case "spCard1":
      case "spCard2":
      case "spCard3":
        setFocus(Number(a.slice(6)) - 1);
        break;
      case "spNextCard":
      case "spPrevCard":
        setFocus((f) => (f + (a === "spPrevCard" ? 2 : 1)) % 3);
        break;
      case "spRight":
      case "spLeft":
      case "spUp":
      case "spDown":
        if (c) act(dirs[a.slice(2).toLowerCase() as Dir], focus);
        break;
      case "spReroll":
        rerollSpot();
        break;
      case "spReplay":
      case "spAlone":
        if (c) hear(c, a === "spAlone");
        break;
      case "spLeave":
        stopPreview();
        closeSpot();
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div ref={root} className={`sp spot ${reduce ? "reduce" : ""}`} tabIndex={0} onKeyDown={onKey} data-testid="spot">
      <div className="row sp-top">
        <span className="spot-pin" aria-hidden />
        <strong data-testid="spot-title">Picks for {time}</strong>
        {cue ? <span className="faint ellip">instead of “{cue.soundName}”</span> : null}
        <span className="grow" />
        <label className="faint sp-moment-pick">
          Moment{" "}
          <select className="input small" value={useSpot.getState().intent ?? ""} onChange={(e) => setSpotIntent((e.target.value || null) as Intent | null)} aria-label="Moment" data-testid="spot-moment">
            <option value="">{top ? `${INTENT_NAME[top.intent]} (detected)` : "Detect"}</option>
            {INTENTS.map((i) => (
              <option key={i} value={i}>
                {INTENT_NAME[i]}
              </option>
            ))}
          </select>
        </label>
        <button className="btn small ghost" onClick={closeSpot} title="Remove the pin (Esc). Nothing is added." data-testid="spot-close">
          {spot.kind === "pin" ? "Remove pin" : "Close"}
        </button>
      </div>
      {browse ? (
        <SpotLibrary keepLabel={spot.kind === "block" ? "Swap" : "Use"} skip={cue?.soundHash ?? null} />
      ) : null}
      {browse ? null : picks.note ? (
        <p className="faint sp-note" role="status" data-testid="spot-note">
          {picks.note}
        </p>
      ) : null}
      {browse ? null : picks.none && !cards.some(Boolean) ? (
        <p className="dim" data-testid="spot-none">
          {picks.none}
        </p>
      ) : (
        <div className="sp-hand" role="list" aria-label={`Sound cards for ${time}`} data-testid="spot-hand">
          {cards.map((c, i) => (
            <div className="sp-slot" role="listitem" key={i}>
              {c ? (
                <SpotCard key={c.sound.hash} c={c} idx={i} focused={focus === i} dirs={dirs} keepLabel={spot.kind === "block" ? "Swap" : "Keep"} onFocus={() => setFocus(i)} onAct={(a) => act(a, i)} onHear={(alone) => hear(c, alone)} />
              ) : (
                <div className="sp-card sp-empty">
                  <p className="dim">No more fitting sounds.</p>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="row sp-foot">
        {browse ? null : (
          <button className="btn small" onClick={rerollSpot} title="Re-roll the cards (Shift+R)" data-testid="spot-reroll" disabled={!cards.some(Boolean)}>
            Re-roll
          </button>
        )}
        <button className="btn small ghost" onClick={() => setSpotBrowse(!browse)} title={browse ? "Back to the three cards" : "Pick any sound from your library for this spot"} data-testid="spot-browse">
          {browse ? "Back to picks" : "Browse library…"}
        </button>
        <span className="faint">{spot.kind === "pin" ? "Keep puts the sound's hit on the pin." : "Swap keeps the same spot and timing."}</span>
      </div>
    </div>
  );
}

/** "Swap sound…" / "Browse library…": any sound from the library for this exact spot (same keep rules, one undo). */
function SpotLibrary({ keepLabel, skip }: { keepLabel: string; skip: string | null }) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<Category | "all">("all");
  const sounds = useSfx((s) => s.sounds);
  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return sounds.filter((s) => !s.offline && s.hash !== skip && (cat === "all" || s.category === cat) && words.every((w) => `${s.name} ${s.tags.join(" ")}`.toLowerCase().includes(w))).slice(0, 60);
  }, [sounds, q, cat, skip]);
  return (
    <div className="sfx-replace" data-testid="spot-lib">
      <div className="row sfx-replace-bar">
        <input className="input small grow" autoFocus placeholder="Search your sounds" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search your sounds" data-testid="spot-lib-search" />
        <select className="input small" value={cat} onChange={(e) => setCat(e.target.value as typeof cat)} aria-label="Category">
          <option value="all">All</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_NAME[c]}
            </option>
          ))}
        </select>
      </div>
      {list.length ? null : <p className="dim">No sounds match. Try another word, or add sounds in Settings → SFX Board.</p>}
      <ul className="sfx-replace-list">
        {list.map((s) => (
          <li key={s.id} data-testid="spot-lib-row" data-sound={s.name}>
            <button className="btn icon small" onClick={() => previewSound(s.id, { startMs: s.headMs })} aria-label={`Play ${s.name}`}>
              ▶
            </button>
            <span className="grow ellip">{s.name}</span>
            <span className="faint">{CATEGORY_NAME[s.category]}</span>
            <button className="btn small" onClick={() => keepSpotSound(s)} data-testid="spot-lib-use">
              {keepLabel}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Re-render when the library or taste changes (the pool depends on them). */
function useSfxTick() {
  useApp((s) => s.h?.present);
}

function SpotCard({ c, idx, focused, dirs, keepLabel, onFocus, onAct, onHear }: { c: Candidate; idx: number; focused: boolean; dirs: Record<Dir, PickAct>; keepLabel: string; onFocus: () => void; onAct: (a: PickAct) => void; onHear: (alone: boolean) => void }) {
  const sw = useCardSwipe((d) => onAct(dirs[d]), onFocus, true);
  const playing = usePreview((s) => s.playing === c.sound.id);
  const d = sw.drag;
  const style: React.CSSProperties | undefined = d ? { transform: `translate(${d.x}px, ${d.y}px) rotate(${d.rot}deg)`, transition: "none" } : undefined;
  const keepDir = dirOf(dirs, "keep");
  const replaceDir = dirOf(dirs, "replace");
  return (
    <div ref={sw.ref} className={`sp-card ${focused ? "on" : ""}`} style={style} {...sw.handlers} data-testid="spot-card" data-sound={c.sound.name} data-slot={idx} aria-label={`${c.sound.name}: ${c.why}`}>
      <div className="sp-card-head">
        <SoundGrip name={c.sound.name} payload={() => ({ kind: "sfx-sound", soundId: c.sound.id })} />
        <span className="sp-n mono">{idx + 1}</span>
        <strong className="sp-name ellip" title={c.sound.path}>
          {c.sound.name}
        </strong>
        <span className="sp-fit" title={`Fit ${c.score}/100 · Matches: ${c.breakdown.join(" · ")}`} aria-label={`Fit ${bars(c.score)} of 3`}>
          {[1, 2, 3].map((b) => (
            <i key={b} className={b <= bars(c.score) ? "on" : ""} />
          ))}
        </span>
      </div>
      <div className="row sp-meta">
        <span className="chip">{CATEGORY_NAME[c.sound.category]}</span>
        <span className="mono faint">{(c.sound.durMs / 1000).toFixed(1)} s</span>
        <span className="grow" />
        <span className={playing ? "sp-wave playing" : "sp-wave"}>
          <Wave peaks={c.sound.peaks} w={56} h={16} />
        </span>
      </div>
      <p className="sp-why" data-testid="spot-why">
        {c.why}
      </p>
      <div className="row sp-actions">
        <button className="btn small ghost" onClick={() => onHear(false)} title="Hear it at the spot (P)" aria-label={`Preview ${c.sound.name}`}>
          ▶
        </button>
        <button className={`btn small ghost ${playing ? "on" : ""}`} onClick={() => (playing ? stopPreview() : onHear(true))} title="The sound alone (Alt+P)" aria-label="Sound alone">
          {playing ? "■" : "♪"}
        </button>
        <span className="grow" />
        <button className="btn small ghost" onClick={() => onAct("replace")} title={`Replace this one${replaceDir ? ` (${DIR_ARROW[replaceDir]})` : ""}`} data-testid="spot-replace">
          ✕
        </button>
        <button className="btn small primary" onClick={() => onAct("keep")} title={`${keepLabel}${keepDir ? ` (${DIR_ARROW[keepDir]})` : ""}`} data-testid="spot-keep">
          ✓ {keepLabel}
        </button>
      </div>
    </div>
  );
}
