/**
 * Music Board · Swipe Picks: three songs for the range, already lined up with it. Swipe (or press) the way he set for
 * clip swipe review: his keep direction keeps the song (the only way music gets on the timeline), his cut direction
 * swaps just that card, star also marks it a favourite, later skips it. Every action is one Ctrl+Z.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Project } from "../../edit/model";
import { useApp } from "../../state/store";
import { comboOf, matchAction, prettyKey, type Action } from "../../state/keys";
import { useCustom } from "../../settings/store";
import { DIR_ARROW, DIRS, type Dir } from "../../swipe/deck";
import { exitTo, MAX_TILT } from "../../swipe/gestures";
import { pollGamepads } from "../../swipe/gamepad";
import { PICK_ACT_NAME, type PickAct } from "../../sfxboard/engine/palette";
import { useMusicPrefs, setMusicPrefs } from "../../musicboard/live";
import { seenCount } from "../../musicboard/swipe/deal";
import { dirOf, musicDirs } from "../../musicboard/swipe/directions";
import { cycleSync, keepSong, lined, noMusicHere, replaceSong, rerollSongs, setStyleHere, skipSong, unkeepSong, useBoard, type Board } from "../../musicboard/swipe/commands";
import { stopTrying, tryOut, useTrying } from "../../musicboard/preview/hearMusic";
import { playSection, stopSection, useSongPreview } from "../../musicboard/preview/songPlayer";
import { fpsOf } from "../../musicboard/track";
import { MOOD_NAME, STYLE_NAME, SYNC_STYLES, VIBE_NAME, type SongMood, type SyncStyle } from "../../musicboard/types";
import { doUndo } from "../../state/store";
import { sfx as uiSound } from "../sfx";
import { SongCard } from "./SongCard";
import { SyncDetail } from "./SyncDetail";

const STYLE_TIP: Record<SyncStyle, string> = {
  natural: "One unbroken piece of the song, started where the most elims land on hits",
  tight: "Also jumps by whole bars so more elims land on a hit",
  drop: "Only the drop is lined up; the rest plays as it falls",
  soft: "Starts and ends with the song's phrases; no drop",
};

interface Ghost {
  key: number;
  slot: number;
  dir: Dir;
  name: string;
}

export function Hand({ p, b, browse, next }: { p: Project; b: Board; browse: (moods: SongMood[], slot: number) => void; next: () => void }) {
  const prefs = useMusicPrefs();
  const clipDirs = useCustom((s) => s.c.swipe.dirs);
  const dirs = musicDirs(prefs, clipDirs);
  const reduce = useApp((s) => s.prefs.reduceMotion);
  const km = useApp((s) => s.keymap);
  const ranking = useBoard((s) => s.ranking);
  const failed = useBoard((s) => s.failed);
  const detail = useBoard((s) => s.detail);
  const [focus, setFocus] = useState(0);
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const [ask, setAsk] = useState<{ slot: number; star: boolean } | null>(null);
  const [ring, setRing] = useState<number | null>(null);
  const touched = useRef(false);
  const ghostKey = useRef(0);
  const root = useRef<HTMLDivElement>(null);
  const { hand } = b;
  const slot = hand.slots[focus];
  const cards = hand.slots.map((s) => (s.hash ? lined(b, s.hash) : null));
  const cur = cards[focus] ?? null;
  const pending = hand.slots.some((s) => s.hash && !s.cueId);
  const { seen, total } = seenCount(hand, b.deck.pool);
  const fitting = b.ranked?.pool.length ?? 0;

  useEffect(() => {
    setFocus(0);
    setAsk(null);
    touched.current = false;
    return () => stopTrying();
  }, [b.range.id]);

  const hear = (i: number, fromElim = false) => {
    const l = cards[i];
    if (!l?.sync) return;
    const first = b.synced[0]?.seqF ?? null;
    const from = fromElim && first !== null ? Math.max(Math.min(b.range.startF, l.sync.startF), Math.round(first - 3 * fpsOf(p))) : undefined;
    void tryOut(p, l.song, l.sync, b.range, from);
  };
  // Auto-preview: the card that gets focus from Hayden plays in the clip, exactly as it would be placed.
  const heard = `${slot?.hash ?? ""}|${cur?.style ?? ""}|${cur?.option ?? 0}`;
  useEffect(() => {
    if (!touched.current || !prefs.autoPreview || !slot?.hash || slot.cueId) return;
    hear(focus);
    // Only when the card in focus, or how it is lined up, changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, heard]);

  const fly = (i: number, dir: Dir) => {
    const l = cards[i];
    if (!l) return;
    const g: Ghost = { key: ++ghostKey.current, slot: i, dir, name: l.song.name };
    setGhosts((x) => [...x, g]);
    uiSound("thwip");
    window.setTimeout(() => setGhosts((x) => x.filter((y) => y.key !== g.key)), reduce ? 120 : 200);
  };
  const doKeep = (i: number, star: boolean, replace = false) => {
    const r = keepSong(b, i, { star, replace });
    if (r === "ask") return setAsk({ slot: i, star });
    setAsk(null);
    if (r !== "kept") return;
    stopTrying();
    uiSound("thwip");
    if (!reduce) {
      setRing(i);
      window.setTimeout(() => setRing((x) => (x === i ? null : x)), 700);
    }
  };
  const doAct = (a: PickAct, i: number, dirIn?: Dir) => {
    touched.current = true;
    setFocus(i);
    const s = hand.slots[i];
    if (!s?.hash || s.cueId) return;
    if (a === "keep" || a === "star") return doKeep(i, a === "star");
    setAsk(null);
    stopTrying();
    fly(i, dirIn ?? dirOf(dirs, a) ?? (a === "replace" ? "left" : "down"));
    if (a === "replace") replaceSong(b, i);
    else skipSong(b, i);
  };
  const reroll = () => {
    touched.current = true;
    setAsk(null);
    stopTrying();
    hand.slots.forEach((s, i) => s.hash && !s.cueId && fly(i, dirOf(dirs, "replace") ?? "left"));
    rerollSongs(b);
  };
  const alone = (i: number) => {
    const l = cards[i];
    if (!l?.sync) return;
    if (useSongPreview.getState().playing === l.song.hash) return stopSection();
    stopTrying();
    const q = l.sync.pieces[0]!;
    const fps = fpsOf(p);
    void playSection(l.song.hash, (q.songInF / fps) * 1000, ((q.songInF + q.lenF) / fps) * 1000);
  };
  const toggleHear = (i: number) => (useTrying.getState().now?.hash === hand.slots[i]?.hash ? stopTrying() : hear(i));

  const onKey = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (["INPUT", "SELECT", "TEXTAREA"].includes(t.tagName)) return;
    const a = matchAction(km, comboOf(e), "musicboard");
    if (!a) return;
    // Enter on a button presses that button.
    if (a === "mbDone" && t.tagName === "BUTTON") return;
    const n = hand.slots.length;
    switch (a) {
      case "mbCard1":
      case "mbCard2":
      case "mbCard3":
        touched.current = true;
        setFocus(Number(a.slice(6)) - 1);
        break;
      case "mbNextCard":
      case "mbPrevCard":
        touched.current = true;
        setFocus((f) => (f + (a === "mbPrevCard" ? n - 1 : 1)) % n);
        break;
      case "mbRight":
      case "mbLeft":
      case "mbUp":
      case "mbDown": {
        const d = a.slice(2).toLowerCase() as Dir;
        doAct(dirs[d], focus, d);
        break;
      }
      case "mbReroll":
        reroll();
        break;
      case "mbReplay":
        hear(focus, true);
        break;
      case "mbAlone":
        alone(focus);
        break;
      case "mbPrevSync":
      case "mbNextSync":
        touched.current = true;
        cycleSync(b, focus, a === "mbNextSync" ? 1 : -1);
        break;
      case "mbDone":
        next();
        break;
      case "mbLeave":
        stopTrying();
        (document.activeElement as HTMLElement | null)?.blur();
        useBoard.setState({ detail: false });
        if (prefs.size === "big") setMusicPrefs({ size: "inspector" });
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  // Gamepad: only while the cards have the focus, so it never takes the pad from clip swipe review.
  const pad = useRef<(a: string) => void>(() => {});
  pad.current = (a) => {
    if (!root.current?.contains(document.activeElement) || useApp.getState().swipe) return;
    if (a === "right" || a === "left" || a === "up" || a === "down") doAct(dirs[a], focus, a);
    else if (a === "play") toggleHear(focus);
    else if (a === "undo") doUndo();
    else if (a === "back2" || a === "fwd2") {
      touched.current = true;
      setFocus((f) => (f + (a === "back2" ? hand.slots.length - 1 : 1)) % hand.slots.length);
    } else if (a === "close") next();
  };
  useEffect(() => pollGamepads((a) => pad.current(a)), []);

  const k = (a: Action) => prettyKey(km[a]?.[0] ?? "");
  const wanted = b.ranked?.moods ?? [];
  if (!b.ranked && !hand.slots.some((s) => s.hash))
    return (
      <p className="dim" role="status" data-testid="mb-ranking">
        {failed ? `Couldn't compare your songs with this clip. ${failed}` : ranking || b.poolKey ? "Finding songs that fit…" : ""}
      </p>
    );
  return (
    <div ref={root} className={`sp mb-hand-box ${prefs.size === "big" ? "big" : ""} ${reduce ? "reduce" : ""}`} tabIndex={0} onKeyDown={onKey} data-testid="mb-hand-box">
      <div className="sp-hand" role="list" aria-label="Song cards" data-testid="mb-hand">
        {hand.slots.map((s, i) => {
          const l = cards[i];
          return (
            <div className="sp-slot mb-slot" role="listitem" key={i}>
              {s.hash && l ? (
                <SongCard
                  key={s.hash}
                  p={p}
                  b={b}
                  card={b.deck.known.get(s.hash)}
                  l={l}
                  idx={i}
                  focused={focus === i}
                  kept={!!s.cueId}
                  ring={ring === i}
                  reduce={reduce}
                  dirs={dirs}
                  asking={ask?.slot === i}
                  onAsk={(yes) => (yes ? doKeep(i, ask?.star ?? false, true) : setAsk(null))}
                  onFocus={() => {
                    touched.current = true;
                    setFocus(i);
                    root.current?.focus();
                  }}
                  onAct={(a, d) => doAct(a, i, d)}
                  onHear={() => {
                    setFocus(i);
                    toggleHear(i);
                  }}
                  onAlone={() => alone(i)}
                  onDetail={() => {
                    setFocus(i);
                    useBoard.setState({ detail: focus !== i || !detail });
                  }}
                  onUnkeep={() => unkeepSong(b)}
                />
              ) : (
                <div className={`sp-card sp-empty ${focus === i ? "on" : ""}`} data-testid="mb-empty">
                  <p className="dim">{s.hash ? "This song isn't in your library any more." : "No more fitting songs."}</p>
                  <button className="btn small ghost" onClick={() => browse(wanted, i)} data-testid="mb-browse">
                    Browse library
                  </button>
                </div>
              )}
              {ghosts.filter((g) => g.slot === i).map((g) => (
                <GhostSong key={g.key} g={g} reduce={reduce} />
              ))}
            </div>
          );
        })}
      </div>
      {cur?.sync && slot?.hash ? (
        <div className="row mb-style" role="group" aria-label={`How ${cur.song.name} is lined up`}>
          <span className="faint">Sync</span>
          <span className="mb-seg" data-testid="mb-style">
            {SYNC_STYLES.map((s) => {
              const off = (b.ctx.guarded || cur.map.unsure) && s !== "soft" ? (b.ctx.guarded ? "Protected clip: soft only" : "The beat isn't clear: soft only") : s === "drop" && cur.map.drop === null ? "This song has no clear drop" : null;
              return (
                <button key={s} className={`mb-seg-btn ${cur.style === s ? "on" : ""}`} aria-pressed={cur.style === s} disabled={!!off} title={off ?? STYLE_TIP[s]} onClick={() => ((touched.current = true), setStyleHere(b, focus, s))} data-testid={`mb-style-${s}`}>
                  {STYLE_NAME[s]}
                </button>
              );
            })}
          </span>
          {cur.options.length > 1 ? (
            <span className="mb-opt">
              <button className="btn icon small ghost" onClick={() => ((touched.current = true), cycleSync(b, focus, -1))} aria-label="Previous way to line it up" title={`Previous way to line it up (${k("mbPrevSync")})`}>
                ‹
              </button>
              <span className="mono faint" data-testid="mb-option">
                {cur.option + 1}/{cur.options.length}
              </span>
              <button className="btn icon small ghost" onClick={() => ((touched.current = true), cycleSync(b, focus, 1))} aria-label="Next way to line it up" title={`Next way to line it up (${k("mbNextSync")})`} data-testid="mb-next-sync">
                ›
              </button>
            </span>
          ) : null}
        </div>
      ) : null}
      {detail && cur?.sync ? <SyncDetail p={p} b={b} l={cur} onClose={() => useBoard.setState({ detail: false })} /> : null}
      {b.ranked && fitting < 3 ? (
        <p className="faint" data-testid="mb-fewer">
          {fitting ? `Only ${fitting} song${fitting === 1 ? "" : "s"} in your library fit${fitting === 1 ? "s" : ""}` : "No songs in your library fit"} {VIBE_NAME[b.vibe]}. Tag more songs as {wanted.slice(0, 2).map((m) => MOOD_NAME[m]).join(" / ")} in Settings → Music Board.
        </p>
      ) : null}
      <div className="row sp-foot">
        <button className="btn small" onClick={reroll} disabled={!pending || !b.ranked} title={`Re-roll every card that isn't kept (${k("mbReroll")})`} data-testid="mb-reroll">
          ⟳ Re-roll
        </button>
        <span className="faint mono sp-count" data-testid="mb-count">
          Seen {seen} of {total} fitting song{total === 1 ? "" : "s"}
        </span>
        <span className="grow" />
        <button className="btn small ghost" onClick={() => browse(wanted, focus)} data-testid="mb-browse-open">
          Browse library
        </button>
        <button className="btn small ghost" onClick={() => (stopTrying(), noMusicHere(b))} data-testid="mb-none">
          No music here
        </button>
        <button className="btn small primary" onClick={next} title={`Next fight without music (${k("mbDone")})`} data-testid="mb-done">
          Done → next range
        </button>
      </div>
      {hand.note ? (
        <p className="faint sp-note" data-testid="mb-note">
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
          <kbd>{k("mbReplay")}</kbd> hear it
        </span>
        <span>
          <kbd>{k("mbPrevSync")}</kbd>
          <kbd>{k("mbNextSync")}</kbd> other starts
        </span>
        <span>
          <kbd>{k("mbReroll")}</kbd> re-roll
        </span>
        {prefs.size !== "big" ? (
          <button className="link" onClick={() => setMusicPrefs({ size: "big" })} data-testid="mb-big">
            Big cards
          </button>
        ) : null}
      </p>
    </div>
  );
}

function GhostSong({ g, reduce }: { g: Ghost; reduce: boolean }) {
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
    <div className="sp-card ghost" ref={ref} aria-hidden data-testid="mb-ghost">
      <div className="sp-card-head">
        <strong className="sp-name ellip">{g.name}</strong>
      </div>
    </div>
  );
}
