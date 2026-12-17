/**
 * SFX Board · Swipe Picks (2.5): three sound cards that fit the selected clip. Swipe (or press the arrow) the way
 * Hayden set for clip swipe review: his keep direction keeps the sound (the only way one is ever approved), his cut
 * direction swaps just that card for the next best one, star keeps it and marks it a favourite, later skips it
 * without a dislike. Re-roll swaps every card that isn't kept. Every action is one Ctrl+Z.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Clip, Project } from "../../../edit/model";
import { f2ms } from "../../../edit/model";
import { useApp } from "../../../state/store";
import { useCustom } from "../../../settings/store";
import { DIR_ARROW, DIRS, type Dir } from "../../../swipe/deck";
import { exitTo, MAX_TILT } from "../../../swipe/gestures";
import { CATEGORY_NAME, FUNNY_CATEGORIES, type Category, type SfxCue } from "../../../sfxboard/types";
import { anchor, cuesOf, protectedTag, resolveCuePosition, sfxOf, usesOf } from "../../../sfxboard/engine/board";
import { clock } from "../../../sfxboard/engine/cues";
import { denseNear } from "../../../sfxboard/engine/suggest";
import { INTENT_NAME, INTENTS, PICK_ACT_NAME, type Intent, type PickAct } from "../../../sfxboard/engine/palette";
import type { Candidate } from "../../../sfxboard/engine/fit";
import type { ClipPicks } from "../../../sfxboard/engine/picks";
import { allowComedy, nudgeCue, setCueGain, undecide } from "../../../sfxboard/actions";
import { useSfx, useSfxPrefs } from "../../../sfxboard/store";
import { correctMomentCmd, handNow, keepCard, leaveCleanPicks, replaceCard, rerollCards, setPickPrefs, skipCard, switchCueCmd, unkeepCard, usePickPrefs } from "../../../sfxboard/swipepicks/commands";
import { cardAt } from "../../../sfxboard/swipepicks/session";
import { seenCount } from "../../../sfxboard/swipepicks/deal";
import { dirOf, soundDirs } from "../../../sfxboard/swipepicks/directions";
import { previewSound, stopPreview, usePreview } from "../../../sfxboard/preview";
import { comboOf, matchAction, prettyKey, type Action } from "../../../state/keys";
import { sfx as uiSound } from "../../sfx";
import { Wave } from "../LibrarySettings";
import { useCardSwipe } from "./useCardSwipe";
import { startDrag, type SfxSoundPayload } from "../../dnd";
import { placeAtPlayhead } from "../../../sfxboard/drag/dropActions";

export interface SwipePicksProps {
  p: Project;
  clip: Clip;
  /** Plays the program around a cue with the sound on top (the panel's preview). */
  preview: (seqMs: number, s: Candidate["sound"], gainDb: number, startMs: number) => void;
  /** Done → next clip without a decision. */
  next: () => void;
  /** Opens the library browser, pre-filtered to the categories that fit this moment. */
  browse: (cats: Category[]) => void;
  approvedOutside: SfxCue[];
  renderApproved: (q: SfxCue) => React.ReactNode;
  /** Big cards: close the overlay (the clip's cards stay as they are). */
  onClose?: () => void;
}

const seqMsOf = (p: Project, clip: Clip, srcMs: number) => {
  const m = p.media.find((x) => x.key === clip.mediaKey)!;
  return anchor(p, clip.mediaKey, Math.round((srcMs / 1000) * (m.fps[0] / m.fps[1])))?.seqMs ?? 0;
};
const intoClip = (p: Project, clip: Clip, srcMs: number) => {
  const m = p.media.find((x) => x.key === clip.mediaKey)!;
  return clock(Math.max(0, srcMs - f2ms(clip.inF, m.fps)));
};
/** Three bars: 1 just fits, 2 a good fit, 3 a strong fit. */
const bars = (score: number) => (score >= 75 ? 3 : score >= 60 ? 2 : 1);

interface Ghost {
  key: number;
  slot: number;
  dir: Dir;
  name: string;
  cat: string;
}

export function SwipePicks({ p, clip, preview, next, browse, approvedOutside, renderApproved, onClose }: SwipePicksProps) {
  const { picks, hand } = handNow(p, clip);
  const prefs = usePickPrefs();
  const clipDirs = useCustom((s) => s.c.swipe.dirs);
  const dirs = soundDirs(prefs, clipDirs);
  const reduce = useApp((s) => s.prefs.reduceMotion);
  const [focus, setFocus] = useState(0);
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const [dense, setDense] = useState<{ slot: number; text: string; star: boolean } | null>(null);
  const touched = useRef(false);
  const ghostKey = useRef(0);
  const km = useApp((s) => s.keymap);
  const [momentOpen, setMomentOpen] = useState(false);
  const [ring, setRing] = useState<number | null>(null);
  const broken = usePreview((s) => s.broken);
  const lastBroken = broken.length ? (useSfx.getState().sounds.find((x) => x.id === broken[broken.length - 1]) ?? null) : null;
  const s = sfxOf(p);
  const prot = protectedTag(clip, s);
  const tagName = p.tags.find((t) => t.id === prot)?.name;
  const guarded = prot !== null && !s.overrides.includes(clip.id);
  const mine = cuesOf(p, clip);
  const clean = mine.find((q) => q.status === "clean");
  const sfxPrefs = useSfxPrefs();
  const top = picks.intents[0];
  const { seen, total } = seenCount(hand, picks.pool);
  const fitting = picks.pool.length + hand.slots.filter((x) => x.cueId).length;

  useEffect(() => {
    setFocus(0);
    setDense(null);
    setMomentOpen(false);
    touched.current = false;
  }, [clip.id]);

  // Auto-preview: a card that gets focus from Hayden plays in context (Settings: Auto-preview on focus).
  const focusedHash = hand.slots[focus]?.hash ?? null;
  useEffect(() => {
    if (!touched.current || !prefs.autoPreview) return;
    const c = cardAt(picks, hand, focus);
    if (c && !hand.slots[focus]?.cueId) preview(seqMsOf(p, clip, c.cue.srcMs), c.sound, c.gainDb, c.soundStartMs);
    // Only when the focused card itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, focusedHash]);

  const fly = (slot: number, dir: Dir) => {
    const c = cardAt(picks, hand, slot);
    if (!c) return;
    const g: Ghost = { key: ++ghostKey.current, slot, dir, name: c.sound.name, cat: CATEGORY_NAME[c.sound.category] };
    setGhosts((x) => [...x, g]);
    uiSound("thwip");
    window.setTimeout(() => setGhosts((x) => x.filter((y) => y.key !== g.key)), reduce ? 120 : 200);
  };

  const doKeep = (slot: number, star: boolean, force = false) => {
    const c = cardAt(picks, hand, slot);
    if (!c || hand.slots[slot]?.cueId) return;
    const near = denseNear(seqMsOf(p, clip, c.cue.srcMs), usesOf(p), sfxPrefs);
    if (!force && near.length && FUNNY_CATEGORIES.includes(c.sound.category)) {
      setDense({ slot, star, text: `That's ${near.length + 1} comedy sounds within ${Math.round(sfxPrefs.densityWindowMs / 1000)} s. Keep anyway?` });
      return;
    }
    setDense(null);
    stopPreview();
    const r = keepCard(clip.id, slot, star);
    if (r !== "kept") return;
    uiSound("thwip");
    if (!reduce) {
      setRing(slot);
      window.setTimeout(() => setRing((x) => (x === slot ? null : x)), 700);
    }
    if (prefs.afterKeep === "next") next();
  };

  const doAct = (a: PickAct, slot: number, dirIn?: Dir) => {
    touched.current = true;
    setFocus(slot);
    const s0 = hand.slots[slot];
    if (!s0?.hash || s0.cueId) return;
    if (a === "keep" || a === "star") return doKeep(slot, a === "star");
    setDense(null);
    const dir = dirIn ?? dirOf(dirs, a) ?? (a === "replace" ? "left" : "down");
    fly(slot, dir);
    if (a === "replace") replaceCard(clip.id, slot);
    else skipCard(clip.id, slot);
  };

  const reroll = () => {
    touched.current = true;
    setDense(null);
    hand.slots.forEach((x, i) => {
      if (x.hash && !x.cueId) fly(i, dirOf(dirs, "replace") ?? "left");
    });
    rerollCards(clip.id);
  };

  const replay = (alone: boolean) => {
    const c = cardAt(picks, hand, focus);
    const kept = hand.slots[focus]?.cueId;
    const q = kept ? mine.find((x) => x.id === kept) : undefined;
    if (c && alone) previewSound(c.sound.id, { startMs: c.soundStartMs, gainDb: c.gainDb });
    else if (c) preview(seqMsOf(p, clip, c.cue.srcMs), c.sound, c.gainDb, c.soundStartMs);
    else if (q) {
      const snd = q.soundHash ? useSfx.getState().byHash.get(q.soundHash) : undefined;
      if (snd && alone) previewSound(snd.id, { startMs: q.soundStartMs, gainDb: q.gainDb });
      const at = resolveCuePosition(p, q);
      if (snd && at && !alone) preview(at.seqMs, snd, q.gainDb, q.soundStartMs);
    }
  };

  // Panel keys (Settings → Keyboard → SFX Board · Swipe Picks): only while the cards have focus.
  const onKey = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA") return;
    const a = matchAction(km, comboOf(e), "swipepicks");
    if (!a) return;
    const n = hand.slots.length;
    const kept = hand.slots[focus]?.cueId;
    switch (a) {
      case "spCard1":
      case "spCard2":
      case "spCard3":
        touched.current = true;
        setFocus(Math.min(n - 1, Number(a.slice(6)) - 1));
        break;
      case "spNextCard":
      case "spPrevCard":
        touched.current = true;
        setFocus((f) => (f + (a === "spPrevCard" ? n - 1 : 1)) % n);
        break;
      case "spRight":
      case "spLeft":
      case "spUp":
      case "spDown": {
        const d = a.slice(2).toLowerCase() as Dir;
        doAct(dirs[d], focus, d);
        break;
      }
      case "spReroll":
        reroll();
        break;
      case "spDone":
        next();
        break;
      case "spReplay":
      case "spAlone":
        replay(a === "spAlone");
        break;
      case "spEarlier":
      case "spLater":
      case "spEarlier10":
      case "spLater10":
        if (!kept) return;
        nudgeCue(kept, (a.startsWith("spEarlier") ? -1 : 1) * (a.endsWith("10") ? 10 : 1));
        break;
      case "spPlace": {
        // Keyboard alternative to dragging: the focused card (pending or kept) goes on the playhead.
        const slot = hand.slots[focus];
        const c = slot && !slot.cueId && slot.hash ? cardAt(picks, hand, focus) : null;
        const q = slot?.cueId ? cuesOf(p, clip).find((x) => x.id === slot.cueId) : null;
        if (c) placeAtPlayhead({ kind: "sfx-sound", soundId: c.sound.id, card: { clipId: clip.id, slot: focus } });
        else if (q?.soundId) placeAtPlayhead({ kind: "sfx-sound", soundId: q.soundId, fromCueId: q.id });
        else return;
        break;
      }
      case "spLeave":
        stopPreview();
        setMomentOpen(false);
        (e.currentTarget as HTMLElement).blur();
        if (prefs.size === "big") onClose?.();
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };
  const keyOf = (a: Action) => prettyKey(km[a]?.[0] ?? "");

  if (clean)
    return (
      <div className="sp" data-testid="sp">
        <p className="sfx-clean" data-testid="sfx-clean">
          Left clean: no sound on this clip.{" "}
          <button className="link" onClick={() => undecide(clean.id)}>
            Change
          </button>
        </p>
      </div>
    );

  const fewer = picks.pool.length > 0 && fitting < 3;
  const corrected = sfxOf(p).picks?.[clip.id]?.intent ?? null;
  const setMoment = (i: Intent | null) => {
    touched.current = true;
    setDense(null);
    hand.slots.forEach((x, k) => {
      if (x.hash && !x.cueId) fly(k, "down");
    });
    correctMomentCmd(clip.id, i);
  };
  return (
    <div className={`sp ${prefs.size === "big" ? "big" : ""} ${reduce ? "reduce" : ""}`} tabIndex={0} onKeyDown={onKey} data-testid="sp">
      {guarded ? (
        <div className="sfx-guard sp-guard" data-testid="sfx-guarded">
          <p>
            <span aria-hidden>🛡</span> <strong>Protected.</strong> This clip is tagged {tagName}, so only cinematic sounds are dealt here.
          </p>
          <button className="btn small" onClick={() => allowComedy(clip.id, true)} data-testid="sfx-allow">
            Allow comedy sounds on this clip
          </button>
        </div>
      ) : prot !== null ? (
        <p className="faint">
          🛡 Comedy sounds allowed on this {tagName} clip.{" "}
          <button className="link" onClick={() => allowComedy(clip.id, false)}>
            Stop
          </button>
        </p>
      ) : null}
      {top ? (
        <div className="row sp-moment">
          <span className="sp-moment-wrap">
            <button
              className={`chip sp-moment-chip ${corrected ? "on" : ""}`}
              title={`${top.evidence.join(" · ")}. Click to change it.`}
              aria-haspopup="menu"
              aria-expanded={momentOpen}
              onClick={() => setMomentOpen((o) => !o)}
              data-testid="sp-moment"
            >
              Moment: {INTENT_NAME[top.intent]}
              {corrected ? " (yours)" : ""} ▾
            </button>
            {momentOpen ? (
              <div className="menu sp-moment-menu" role="menu" data-testid="sp-moment-menu" onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setMomentOpen(false))}>
                <div className="menu-label faint">What's happening here?</div>
                {INTENTS.map((i) => (
                  <button
                    key={i}
                    role="menuitemradio"
                    aria-checked={top.intent === i}
                    className={`menu-item ${top.intent === i ? "on" : ""}`}
                    onClick={() => {
                      setMomentOpen(false);
                      setMoment(i);
                    }}
                    data-testid={`sp-moment-${i}`}
                  >
                    <span>{INTENT_NAME[i]}</span>
                    {top.intent === i ? <span aria-hidden>✓</span> : null}
                  </button>
                ))}
                {corrected ? (
                  <>
                    <div className="menu-sep" />
                    <button
                      role="menuitem"
                      className="menu-item"
                      onClick={() => {
                        setMomentOpen(false);
                        setMoment(null);
                      }}
                      data-testid="sp-moment-auto"
                    >
                      <span>Back to what was detected</span>
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}
          </span>
          {picks.cues.length > 1 ? (
            <select
              className="input small sp-cue"
              value={picks.cueIdx}
              onChange={(e) => {
                touched.current = true;
                switchCueCmd(clip.id, Number(e.target.value));
              }}
              aria-label="Which moment in the clip"
              title="Other moments the cue finder found in this clip. Changing it deals new cards (kept ones stay)."
              data-testid="sp-cue"
            >
              {picks.cues.map((c, i) => (
                <option key={i} value={i}>
                  at {intoClip(p, clip, c.srcMs)} · {c.evidence}
                </option>
              ))}
            </select>
          ) : null}
          {prefs.size === "big" && onClose ? (
            <>
              <span className="grow" />
              <button className="btn small ghost" onClick={onClose} title="Close (the cards stay as they are)" aria-label="Close big cards" data-testid="sp-close">
                ✕
              </button>
            </>
          ) : null}
        </div>
      ) : null}
      {picks.ctx?.rough ? (
        <p className="faint" data-testid="sp-rough">
          Analysis still running; cards may change when it's done.
        </p>
      ) : null}
      {lastBroken ? (
        <p className="faint sp-note" role="status" data-testid="sp-broken">
          Couldn't play “{lastBroken.name}”: the file is missing or can't be read, so it won't be dealt again until the app restarts.
        </p>
      ) : null}
      {approvedOutside.map((q) => renderApproved(q))}
      {picks.none && !hand.slots.some((x) => x.cueId) ? (
        <div className="sp-none">
          <p className="dim" data-testid="sp-none">
            {picks.none}
          </p>
          {picks.cues.length ? (
            <button className="btn small" onClick={() => browse([])} data-testid="sp-browse">
              Browse library
            </button>
          ) : null}
        </div>
      ) : (
        <>
          <div className="sp-hand" role="list" aria-label="Sound cards" data-testid="sp-hand">
            {hand.slots.map((slot, i) => (
              <div className="sp-slot" role="listitem" key={i}>
                {slot.cueId ? (
                  <KeptCard p={p} clip={clip} cueId={slot.cueId} focused={focus === i} onFocus={() => setFocus(i)} onUndo={() => unkeepCard(clip.id, i)} idx={i} ring={ring === i} />
                ) : slot.hash && cardAt(picks, hand, i) ? (
                  <SoundCard
                    key={slot.hash}
                    p={p}
                    clip={clip}
                    c={cardAt(picks, hand, i)!}
                    idx={i}
                    focused={focus === i}
                    dirs={dirs}
                    reduce={reduce}
                    dense={dense?.slot === i ? dense.text : null}
                    onDenseOk={() => doKeep(i, dense?.star ?? false, true)}
                    onDenseCancel={() => setDense(null)}
                    onFocus={() => {
                      touched.current = true;
                      setFocus(i);
                    }}
                    onAct={(a, d) => doAct(a, i, d)}
                    onPreview={(c) => preview(seqMsOf(p, clip, c.cue.srcMs), c.sound, c.gainDb, c.soundStartMs)}
                  />
                ) : (
                  <div className={`sp-card sp-empty ${focus === i ? "on" : ""}`} data-testid="sp-empty">
                    <p className="dim">No more fitting sounds.</p>
                    <button className="btn small ghost" onClick={() => browse(wanted(picks))} data-testid="sp-browse">
                      Browse library
                    </button>
                  </div>
                )}
                {ghosts
                  .filter((g) => g.slot === i)
                  .map((g) => (
                    <GhostCard key={g.key} g={g} reduce={reduce} />
                  ))}
              </div>
            ))}
          </div>
          {fewer ? (
            <p className="faint" data-testid="sp-fewer">
              Only {fitting} sound{fitting === 1 ? "" : "s"} in your library fit{fitting === 1 ? "s" : ""} this moment. Tag more sounds as {picks.want.slice(0, 3).join(" / ")} in Settings → SFX Board.
            </p>
          ) : null}
          <div className="row sp-foot">
            <button className="btn small" onClick={reroll} title={`Re-roll every card that isn't kept (${keyOf("spReroll")})`} data-testid="sp-reroll" disabled={!hand.slots.some((x) => x.hash && !x.cueId)}>
              ⟳ Re-roll
            </button>
            <span className="faint mono sp-count" data-testid="sp-count">
              Seen {seen} of {total} fitting sound{total === 1 ? "" : "s"}
            </span>
            <span className="grow" />
            <button className="btn small ghost" onClick={() => leaveCleanPicks(clip.id)} data-testid="sfx-leave-clean">
              Leave it clean
            </button>
            <button className="btn small primary" onClick={next} title={`Next clip without a decision (${keyOf("spDone")})`} data-testid="sp-done">
              Done → next clip
            </button>
          </div>
          {hand.note ? (
            <p className="faint sp-note" data-testid="sp-note">
              {hand.note}
            </p>
          ) : null}
          <p className="faint sp-keys" aria-label="Keys">
            {DIRS.map((d) => (
              <span key={d}>
                <kbd>{DIR_ARROW[d]}</kbd> {PICK_ACT_NAME[dirs[d]]}
              </span>
            ))}
            <span>
              <kbd>{keyOf("spCard1")}</kbd>–<kbd>{keyOf("spCard3")}</kbd> pick a card
            </span>
            <span>
              <kbd>{keyOf("spReplay")}</kbd> hear it
            </span>
            <span>
              <kbd>{keyOf("spReroll")}</kbd> re-roll
            </span>
            {prefs.size !== "big" ? (
              <button className="link" onClick={() => setPickPrefs({ size: "big" })} data-testid="sp-big">
                Big cards
              </button>
            ) : null}
          </p>
        </>
      )}
    </div>
  );
}

const wanted = (picks: ClipPicks): Category[] => [...new Set(picks.pool.map((c) => c.sound.category))];

function SoundCard(props: {
  p: Project;
  clip: Clip;
  c: Candidate;
  idx: number;
  focused: boolean;
  dirs: Record<Dir, PickAct>;
  reduce: boolean;
  dense: string | null;
  onDenseOk: () => void;
  onDenseCancel: () => void;
  onFocus: () => void;
  onAct: (a: PickAct, d?: Dir) => void;
  onPreview: (c: Candidate) => void;
}) {
  const { p, clip, c, idx, focused, dirs, reduce, dense } = props;
  const sw = useCardSwipe((d) => props.onAct(dirs[d], d), props.onFocus, !dense);
  const playing = usePreview((s) => s.playing === c.sound.id);
  const d = sw.drag;
  const lean = d && d.dir ? dirs[d.dir] : null;
  const style: React.CSSProperties | undefined = d ? { transform: `translate(${d.x}px, ${d.y}px) rotate(${d.rot}deg)`, transition: "none", ["--lean" as string]: Math.min(1, d.amount) } : undefined;
  const keepDir = dirOf(dirs, "keep");
  const replaceDir = dirOf(dirs, "replace");
  return (
    <div
      ref={sw.ref}
      className={`sp-card ${focused ? "on" : ""} ${lean ? `lean-${lean}` : ""} ${reduce ? "" : "deal"}`}
      style={style}
      {...sw.handlers}
      data-testid="sp-card"
      data-sound={c.sound.name}
      data-slot={idx}
      aria-label={`${c.sound.name}: ${c.why}`}
    >
      <div className="sp-card-head">
        <SoundGrip name={c.sound.name} payload={() => ({ kind: "sfx-sound", soundId: c.sound.id, card: { clipId: clip.id, slot: idx } })} />
        <span className="sp-n mono">{idx + 1}</span>
        <strong className="sp-name ellip" title={c.sound.path}>
          {c.sound.name}
        </strong>
        <span className="sp-fit" title={`Fit ${c.score}/100 · Matches: ${c.breakdown.join(" · ")}`} data-testid="sp-fit" aria-label={`Fit ${bars(c.score)} of 3`}>
          {[1, 2, 3].map((b) => (
            <i key={b} className={b <= bars(c.score) ? "on" : ""} />
          ))}
        </span>
      </div>
      <div className="row sp-meta">
        <span className="chip">{CATEGORY_NAME[c.sound.category]}</span>
        <span className="mono faint">{(c.sound.durMs / 1000).toFixed(1)} s</span>
        <span className="mono faint">at {intoClip(p, clip, c.cue.srcMs)}</span>
        <span className="grow" />
        <span className={playing ? "sp-wave playing" : "sp-wave"}>
          <Wave peaks={c.sound.peaks} w={56} h={16} />
        </span>
      </div>
      <p className="sp-why" data-testid="sp-why">
        {c.why}
      </p>
      {dense ? (
        <div className="sfx-confirm" role="alert">
          <span>{dense}</span>
          <button className="btn small primary" onClick={props.onDenseOk} data-testid="sp-dense-ok">
            Keep anyway
          </button>
          <button className="btn small ghost" onClick={props.onDenseCancel}>
            Cancel
          </button>
        </div>
      ) : (
        <div className="row sp-actions">
          <button className="btn small ghost" onClick={() => props.onPreview(c)} title="Hear it in the clip (P)" aria-label={`Preview ${c.sound.name}`} data-testid="sp-preview">
            ▶
          </button>
          <button className={`btn small ghost ${playing ? "on" : ""}`} onClick={() => (playing ? stopPreview() : previewSound(c.sound.id, { startMs: c.soundStartMs, gainDb: c.gainDb }))} title="The sound alone (Alt+P)" aria-label="Sound alone">
            {playing ? "■" : "♪"}
          </button>
          <span className="grow" />
          <button className="btn small ghost" onClick={() => props.onAct("replace")} title={`Replace this one${replaceDir ? ` (${DIR_ARROW[replaceDir]})` : ""}`} data-testid="sp-replace">
            ✕
          </button>
          <button className="btn small primary" onClick={() => props.onAct("keep")} title={`Keep${keepDir ? ` (${DIR_ARROW[keepDir]})` : ""}`} data-testid="sp-keep">
            ✓ Keep
          </button>
        </div>
      )}
    </div>
  );
}

/** The drag handle on a sound: drag it onto the timeline to put the sound exactly there (the card itself swipes). */
export function SoundGrip({ name, payload }: { name: string; payload: () => SfxSoundPayload }) {
  return (
    <span
      className="sp-grip"
      role="button"
      aria-label={`Drag ${name} onto the timeline`}
      title="Drag onto the timeline to put it exactly there (Shift+Enter puts it on the playhead)"
      onPointerDown={(e) => {
        e.stopPropagation();
        startDrag(e, payload, `♪ ${name}`, (t) => t.dataset.drop === "timeline");
      }}
      onClick={(e) => e.stopPropagation()}
      data-testid="sp-grip"
    >
      ⠿
    </span>
  );
}

function KeptCard({ p, clip, cueId, focused, onFocus, onUndo, idx, ring }: { p: Project; clip: Clip; cueId: string; focused: boolean; onFocus: () => void; onUndo: () => void; idx: number; ring: boolean }) {
  // Look it up across the project: a card dragged elsewhere on the timeline still shows as kept here.
  const q = sfxOf(p).cues.find((x) => x.id === cueId);
  if (!q) return null;
  const at = resolveCuePosition(p, q);
  const elsewhere = q.clipId !== clip.id;
  return (
    <div className={`sp-card kept ${focused ? "on" : ""}`} onClick={onFocus} data-testid="sp-kept" data-sound={q.soundName} data-slot={idx}>
      {ring ? <span className="sp-ring" aria-hidden data-testid="sp-ring" /> : null}
      <div className="sp-card-head">
        {q.soundId ? <SoundGrip name={q.soundName ?? "Sound"} payload={() => ({ kind: "sfx-sound", soundId: q.soundId!, fromCueId: q.id })} /> : null}
        <span className="sp-tick" aria-hidden>
          ✓
        </span>
        <strong className="sp-name ellip">{q.soundName}</strong>
        <span className="chip sp-kept-chip">Kept</span>
      </div>
      <div className="row sp-meta">
        <span className="chip">{q.category ? CATEGORY_NAME[q.category] : "Sound"}</span>
        <span className="mono faint" data-testid="sp-kept-at">{!at ? "cut out" : elsewhere ? `on the timeline at ${clock((at.seqF / (p.seq.fps[0] / p.seq.fps[1])) * 1000)}` : `at ${intoClip(p, clip, f2ms(q.srcF, p.media.find((m) => m.key === q.mediaKey)!.fps))}`}</span>
      </div>
      <div className="row sp-tune">
        <button className="btn small ghost" onClick={() => nudgeCue(q.id, -1)} title="Earlier by a frame (,)" aria-label="Earlier">
          ‹
        </button>
        <button className="btn small ghost" onClick={() => nudgeCue(q.id, 1)} title="Later by a frame (.)" aria-label="Later">
          ›
        </button>
        <label className="sfx-gain grow">
          <input type="range" min={-30} max={12} step={0.5} value={q.gainDb} onChange={(e) => setCueGain(q.id, Number(e.target.value))} aria-label={`Level of ${q.soundName}`} />
          <span className="mono">
            {q.gainDb > 0 ? "+" : ""}
            {q.gainDb} dB
          </span>
        </label>
        <button className="btn small ghost" onClick={onUndo} title="Take it back" data-testid="sp-unkeep">
          ↶ Undo
        </button>
      </div>
    </div>
  );
}

function GhostCard({ g, reduce }: { g: Ghost; reduce: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const b = el.getBoundingClientRect();
    const t = exitTo(g.dir, b.width, b.height);
    requestAnimationFrame(() => {
      el.style.transition = reduce ? "opacity 100ms linear" : "transform 180ms cubic-bezier(.3,.7,.4,1), opacity 180ms ease-in";
      el.style.opacity = "0";
      if (!reduce) el.style.transform = `translate(${t.x}px, ${t.y}px) rotate(${Math.sign(t.rot) * MAX_TILT}deg)`;
    });
  }, [g, reduce]);
  return (
    <div className="sp-card ghost" ref={ref} aria-hidden data-testid="sp-ghost">
      <div className="sp-card-head">
        <strong className="sp-name ellip">{g.name}</strong>
      </div>
      <span className="chip">{g.cat}</span>
    </div>
  );
}
