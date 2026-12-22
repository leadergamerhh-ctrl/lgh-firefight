/**
 * Music Board on the open project: which stretch of timeline is being scored, its ranked songs (worked out in a
 * worker), the three cards on screen, and what each swipe does. Every action is one undo step and one log line, and
 * nothing here runs without Hayden's swipe, key press or click. Only `keepSong` puts music on the timeline.
 */
import { create } from "zustand";
import { f2ms, hms, layout, type Project } from "../../edit/model";
import { edit, project, toast, useApp } from "../../state/store";
import { useCallout } from "../../state/callout";
import { fx } from "../../ui/fx";
import { allWords } from "../../callout/types";
import { backend } from "../../backend";
import { protectedTag, sfxOf } from "../../sfxboard/engine/board";
import { elimsIn, placedNow } from "../elims/store";
import { isElim, musicOf } from "../elims/ops";
import { rangeContext, type RangeContext } from "../engine/context";
import { elimsForSync, folderOf, MIN_RANGE_MS, styleFor, syncInput, syncsFor, type FitCard, type FitInput, type KeptUse, type RankOut } from "../engine/fit";
import type { HitMap } from "../engine/hits";
import { rankInWorker } from "../engine/pool";
import { cueOf, fightRanges, rangeOf, recordOf, roomFor, type MusicRange } from "../engine/range";
import { emptyTaste, learn, parseTaste, type MusicTaste } from "../engine/taste";
import { barred, vibesOf, type RankedVibe } from "../engine/vibe";
import { solve, type SyncResult } from "../engine/sync";
import { editSongs, ensureGrids, hitMapOf, useMusicLib } from "../library/store";
import { musicPrefs } from "../live";
import { useSongPreview } from "../preview/songPlayer";
import { cueState, placeCue, type CueState } from "../track";
import { VIBE_NAME, type MusicCue, type MusicHand, type Song, type SyncStyle, type Vibe } from "../types";
import { emptyHand, resolveHand, type DealCard, type Deck } from "./deal";
import * as S from "./session";

// ------------------------------------------------------------------ taste

export const useTaste = create<{ taste: MusicTaste; loaded: boolean }>(() => ({ taste: emptyTaste(), loaded: false }));
export async function loadTaste(): Promise<void> {
  if (useTaste.getState().loaded || !backend.music) return;
  const raw = await backend.music.dataGet("music-taste").catch(() => null);
  useTaste.setState({ taste: parseTaste(raw), loaded: true });
}
function teach(song: Song, vibe: Vibe, kept: boolean) {
  if (!musicPrefs().learn) return;
  const taste = learn(useTaste.getState().taste, { hash: song.hash, moods: song.moods, vibe, kept });
  useTaste.setState({ taste });
  void backend.music?.dataSet("music-taste", taste).catch(() => {});
}
export async function resetTaste(): Promise<void> {
  const taste = emptyTaste();
  useTaste.setState({ taste });
  await backend.music?.dataSet("music-taste", taste);
}

// ------------------------------------------------------------------ the range

interface BoardState {
  /** Clips he opened Music Board on ("Use the whole fight", the queue); null: follow the selection. */
  clipIds: string[] | null;
  /** The selection it was opened on: another selection takes over again. */
  forSel: string[] | null;
  /** Ranked songs per pool key (the newest few). */
  pools: Map<string, RankOut>;
  ranking: boolean;
  failed: string | null;
  detail: boolean;
  review: boolean;
}
export const useBoard = create<BoardState>(() => ({ clipIds: null, forSel: null, pools: new Map(), ranking: false, failed: null, detail: false, review: false }));

export const openRange = (clipIds: string[]) => useBoard.setState({ clipIds, forSel: useApp.getState().sel, detail: false, review: false });

let rangeMemo: { p: Project; ids: string; r: MusicRange | null } | null = null;
/** The stretch of timeline the cards are for: what he picked here, else the selection. */
export function rangeNow(p: Project, sel: readonly string[]): MusicRange | null {
  const b = useBoard.getState();
  const ids = b.clipIds && b.forSel === useApp.getState().sel ? b.clipIds : sel;
  const key = ids.join();
  if (rangeMemo && rangeMemo.p === p && rangeMemo.ids === key) return rangeMemo.r;
  rangeMemo = { p, ids: key, r: ids.length ? rangeOf(p, ids) : null };
  return rangeMemo.r;
}

// ------------------------------------------------------------------ what the range is, and the songs for it

export interface Card extends DealCard {
  /** null: he picked it from the library himself. */
  fit: FitCard | null;
}
export interface Board {
  range: MusicRange;
  tooShort: boolean;
  ctx: RangeContext;
  vibes: RankedVibe[];
  vibe: Vibe;
  /** Elims the songs are lined up with. */
  synced: ReturnType<typeof elimsIn>;
  possible: number;
  input: FitInput;
  poolKey: string;
  /** null: still being worked out. */
  ranked: RankOut | null;
  deck: Deck<Card>;
  hand: MusicHand;
  cue: MusicCue | null;
}

const usesOf = (p: Project, not: MusicRange): KeptUse[] => {
  const by = useMusicLib.getState().byHash;
  return musicOf(p).cues.flatMap((q) => {
    if (q.rangeId === not.id || q.clipIds.some((id) => not.clipIds.includes(id))) return [];
    const s = by.get(q.songHash);
    const a = q.pieces[0];
    const b = q.pieces[q.pieces.length - 1];
    return a && b ? [{ hash: q.songHash, artist: s?.artist ?? null, folder: s ? folderOf(s) : "", atMs: f2ms((a.seqF + b.seqF + b.lenF) / 2, p.seq.fps) }] : [];
  });
};

const ids = new WeakMap<object, number>();
let nextId = 1;
/** A small number for an object that stays the same while it isn't replaced. */
const idOf = (o: object | null | undefined): number => {
  if (!o) return 0;
  let n = ids.get(o);
  if (!n) ids.set(o, (n = nextId++));
  return n;
};
const NO_WORDS: never[] = [];

/** The input for one range and vibe (the elims, room and taste the ranking uses). */
function inputFor(p: Project, range: MusicRange, vibe: Vibe | null): Omit<Board, "ranked" | "deck" | "hand" | "cue"> {
  const prefs = musicPrefs();
  const here = elimsIn(p, range);
  const app = useApp.getState();
  const tr = useCallout.getState().transcripts;
  const ctx = rangeContext(p, range, here, { safety: (k) => app.media[k]?.safety, words: (k) => (tr[k] ? allWords(tr[k]) : NO_WORDS) });
  const vibes = vibesOf(ctx, prefs.words, vibe);
  const v = vibes[0]!.vibe;
  const synced = here.filter((e) => isElim(e.elim) || (prefs.alsoPossible && e.elim.status === "possible"));
  const room = roomFor(p, range);
  const input: FitInput = {
    ctx,
    vibe: v,
    prefs,
    taste: tasteAt(range, v),
    uses: usesOf(p, range),
    midMs: f2ms((range.startF + range.endF) / 2, p.seq.fps),
    sync: { startF: room.startF, endF: range.endF, minF: room.minF, maxF: room.maxF, elims: elimsForSync(synced), fps: p.seq.fps[0] / p.seq.fps[1] },
  };
  const lib = useMusicLib.getState();
  const poolKey = JSON.stringify([range.id, v, idOf(prefs), idOf(input.taste), idOf(lib.songs), lib.grids.size, input.sync, input.uses, ctx.guarded, ctx.intensity, ctx.confirmed, ctx.possible, ctx.talk >= 0.4]);
  return { range, tooShort: ctx.durMs < MIN_RANGE_MS, ctx, vibes, vibe: v, synced, possible: here.filter((e) => e.elim.status === "possible").length, input, poolKey };
}

/** What he learned so far, frozen while he works on one range and vibe, so the cards don't reshuffle under him. */
let tasteMemo: { key: string; t: MusicTaste } | null = null;
function tasteAt(r: MusicRange, v: Vibe): MusicTaste {
  const s = useTaste.getState();
  const key = `${r.id}|${v}|${s.loaded}`;
  if (tasteMemo?.key !== key) tasteMemo = { key, t: s.taste };
  return tasteMemo.t;
}
export const thawTaste = () => {
  tasteMemo = null;
};

function deckOf(p: Project, range: MusicRange, ranked: RankOut | null, v: Vibe, ctx: RangeContext): Deck<Card> {
  const by = useMusicLib.getState().byHash;
  const broken = new Set(useSongPreview.getState().broken);
  const no = new Set(recordOf(p, range).rejected ?? []);
  const known = new Map<string, Card>();
  const pool: Card[] = [];
  for (const fit of ranked?.pool ?? []) {
    const s = by.get(fit.hash);
    if (!s || s.offline || broken.has(s.hash) || broken.has(s.key)) continue;
    const c: Card = { hash: fit.hash, mood: fit.mood, artist: s.artist, folder: folderOf(s), fit };
    known.set(c.hash, c);
    if (!no.has(c.hash)) pool.push(c);
  }
  // Songs he put on a card himself: any mood he likes, except hype and comedy on a protected clip.
  const own = new Set<string>();
  const bar = ctx.guarded ? barred(v, ctx) : [];
  for (const hash of recordOf(p, range).hand?.own ?? []) {
    const s = by.get(hash);
    if (!s || s.offline || !s.measured || s.moods.some((m) => bar.includes(m))) continue;
    own.add(hash);
    if (!known.has(hash)) known.set(hash, { hash, mood: s.moods[0] ?? "uncategorised", artist: s.artist, folder: folderOf(s), fit: null });
  }
  return { pool, known, own };
}

let boardMemo: { key: unknown[]; b: Board } | null = null;
/** Everything the panel shows for a range (stable while nothing it depends on changed). */
export function boardNow(p: Project, range: MusicRange): Board {
  const app = useApp.getState();
  const lib = useMusicLib.getState();
  const st = useBoard.getState();
  const key: unknown[] = [p, range, lib.songs, lib.grids, st.pools, useTaste.getState().loaded, app.settings.musicBoard, placedNow(p), useCallout.getState().transcripts, useSongPreview.getState().broken, ...range.clips.map((c) => app.media[c.mediaKey]?.safety)];
  if (boardMemo && boardMemo.key.length === key.length && key.every((x, i) => x === boardMemo!.key[i])) return boardMemo.b;
  const rec = recordOf(p, range);
  const base = inputFor(p, range, rec.vibe ?? null);
  const ranked = st.pools.get(base.poolKey) ?? null;
  const deck = deckOf(p, range, ranked, base.vibe, base.ctx);
  const cues = new Set(musicOf(p).cues.map((q) => q.id));
  const cue = cueOf(p, range);
  // Until the songs are ranked the cards stay as they were.
  let hand = ranked || base.tooShort ? resolveHand(rec.hand, deck, cues) : (rec.hand ?? emptyHand());
  // Opened again after a save: the kept song sits on the first card.
  if (cue && !hand.slots.some((s) => s.cueId === cue.id)) {
    const at = Math.max(0, hand.slots.findIndex((s) => s.hash === cue.songHash));
    hand = { ...hand, slots: hand.slots.map((s, i) => (i === at ? { hash: cue.songHash, cueId: cue.id } : s)) };
  }
  const b: Board = { ...base, ranked, deck, hand, cue };
  boardMemo = { key, b };
  return b;
}

const running = new Set<string>();
/** Ranks the library for a board that has no pool yet. The panel calls this when it shows a range. */
export async function ensurePool(b: Board): Promise<void> {
  if (b.tooShort || b.ranked || running.has(b.poolKey)) return;
  const songs = useMusicLib.getState().songs;
  const ready = songs.filter((s) => s.measured && !s.offline);
  if (ready.some((s) => !useMusicLib.getState().grids.has(s.hash))) {
    // The key changes once the beats are in; the panel asks again then.
    const before = useMusicLib.getState().grids;
    await ensureGrids(ready.map((s) => s.hash));
    if (useMusicLib.getState().grids !== before) return;
  }
  running.add(b.poolKey);
  useBoard.setState({ ranking: true });
  try {
    const r = await rankInWorker(songs, hitMapOf, b.input);
    useBoard.setState((s) => ({ pools: new Map([...[...s.pools].slice(-7), [b.poolKey, r]]), failed: null }));
  } catch (e) {
    useBoard.setState({ failed: String((e as Error)?.message ?? e) });
  } finally {
    running.delete(b.poolKey);
    useBoard.setState({ ranking: running.size > 0 });
  }
}

// ------------------------------------------------------------------ one song, lined up

const syncMemo = new WeakMap<FitInput, Map<string, SyncResult[]>>();
/** The ways this song can be lined up with the range in a style, best first. */
export function syncsNow(b: Board, song: Song, style: SyncStyle): SyncResult[] {
  const m = hitMapOf(song);
  if (!m) return [];
  let by = syncMemo.get(b.input);
  if (!by) syncMemo.set(b.input, (by = new Map()));
  const k = `${song.hash}|${style}|${idOf(m)}`;
  let r = by.get(k);
  if (!r) by.set(k, (r = syncsFor(b.input, m, style)));
  return r;
}

export interface Lined {
  song: Song;
  map: HitMap;
  /** The style it really plays in (a protected clip or an unsure beat is always Soft). */
  style: SyncStyle;
  options: SyncResult[];
  option: number;
  sync: SyncResult | null;
}
/** The song on a card with the style and start he chose for it. */
export function lined(b: Board, hash: string): Lined | null {
  const song = useMusicLib.getState().byHash.get(hash);
  const map = song && hitMapOf(song);
  if (!song || !map) return null;
  const pick = b.hand.sync[hash];
  const style = styleFor(pick?.style ?? musicPrefs().style, b.ctx, map);
  const options = syncsNow(b, song, style);
  const option = Math.min(pick?.option ?? 0, Math.max(0, options.length - 1));
  return { song, map, style, options, option, sync: options[option] ?? null };
}

// ------------------------------------------------------------------ actions (one undo step each)

const log = (p: Project, what: string): Project => ({ ...p, log: [...p.log.slice(-999), { at: Date.now(), what: `Music Board: ${what}` }] });
const nameOf = (hash: string | null | undefined) => (hash ? (useMusicLib.getState().byHash.get(hash)?.name ?? "a song") : "a song");
const at = (p: Project, r: MusicRange) => hms(f2ms(r.startF, p.seq.fps));

function run(b: Board, f: (x: S.SwipeCtx<Card>) => Project | null, label: string, what: string): boolean {
  let ok = false;
  edit((p) => {
    const r = f({ p, range: b.range, hand: b.hand, deck: b.deck });
    ok = !!r;
    return r ? log(r, `${what} (${at(p, b.range)})`) : p;
  }, label);
  return ok;
}

export type KeepResult = "kept" | "ask" | "none";
/** Swipe right / Keep. With another song kept for the range it asks first ("Replace the kept song?"). */
export function keepSong(b: Board, i: number, o: { star?: boolean; replace?: boolean } = {}): KeepResult {
  const s = b.hand.slots[i];
  const l = s?.hash && !s.cueId ? lined(b, s.hash) : null;
  if (!l?.sync) return "none";
  if (b.cue && !o.replace) return "ask";
  const { song, sync, option } = l;
  const allowed = musicOf(project()).overrides ?? [];
  const override = b.range.clips.some((c) => allowed.includes(c.id) && protectedTag(c, sfxOf(project())) !== null);
  const ok = run(b, (x) => S.keep(x, i, { song, sync, option, elims: b.synced.map((e) => e.elim), start: musicPrefs().trackStart, ...(override ? { override } : {}) }), `Keep song "${song.name}"`, `kept "${song.name}"${o.star ? ", marked a favourite" : ""}`);
  if (!ok) return "none";
  teach(song, b.vibe, true);
  if (o.star && !song.favourite) void editSongs([song.hash], { favourite: true });
  if (sync.dropF !== null && sync.dropOn) fx({ kind: "ping", frame: sync.dropF, at: performance.now() });
  return "kept";
}
export const unkeepSong = (b: Board) => run(b, (x) => S.unkeep(x), "Take the song off", `took "${b.cue?.songName ?? "a song"}" off the timeline`);

/** Swipe left / Replace: this song isn't dealt for this range again; the next best takes the same slot. */
export function replaceSong(b: Board, i: number): boolean {
  const s = b.hand.slots[i];
  const song = s?.hash ? useMusicLib.getState().byHash.get(s.hash) : undefined;
  const ok = run(b, (x) => S.replace(x, i), "Replace song card", `replaced "${nameOf(s?.hash)}"`);
  if (ok && song) teach(song, b.vibe, false);
  return ok;
}
export function skipSong(b: Board, i: number): boolean {
  const ok = run(b, (x) => S.skip(x, i), "Skip song card", `skipped "${nameOf(b.hand.slots[i]?.hash)}"`);
  if (!ok) toast("Nothing else fits here to swap in.");
  return ok;
}
/** Puts a song from the library on a card (he still has to keep it). */
export function dealSong(b: Board, i: number, song: Song): boolean {
  if (b.ctx.guarded && song.moods.some((m) => barred(b.vibe, b.ctx).includes(m))) {
    toast("This clip is protected. Allow hype music on it first.", "warn");
    return false;
  }
  return run(b, (x) => S.putCard(x, i, song.hash), "Put a song on a card", `put "${song.name}" on a card`);
}
export function rerollSongs(b: Board): boolean {
  const ok = run(b, (x) => S.rerollHand(x), "Re-roll song cards", "re-rolled the cards");
  if (!ok) toast("No other songs fit here.");
  return ok;
}
export const noMusicHere = (b: Board) => run(b, (x) => S.noMusic(x), "No music here", "no music here");
export const wantMusicHere = (b: Board) => run(b, (x) => S.wantMusic(x), "Pick music here after all", "music here after all");

/** He says what the moment is (null: back to what was detected): new cards for it, kept ones stay. */
export async function setVibeHere(b: Board, vibe: Vibe | null): Promise<void> {
  const next = inputFor(project(), b.range, vibe);
  let ranked = useBoard.getState().pools.get(next.poolKey) ?? null;
  if (!ranked && !b.tooShort) {
    await ensurePool({ ...b, ...next, ranked: null });
    ranked = useBoard.getState().pools.get(next.poolKey) ?? null;
  }
  const deck = deckOf(project(), b.range, ranked, next.vibe, next.ctx);
  edit((p) => log(S.setVibe({ p, range: b.range, hand: b.hand, deck }, vibe), vibe ? `this is ${VIBE_NAME[vibe]} (${at(p, b.range)})` : `back to the detected moment (${at(p, b.range)})`), vibe ? `This is ${VIBE_NAME[vibe]}` : "Back to the detected moment");
}

/** Another sync style for a pending card, or for the kept song (which is lined up again: one step). */
export function setStyleHere(b: Board, i: number, style: SyncStyle): boolean {
  return changeSync(b, i, { style, option: 0 }, `Sync: ${style}`);
}
/** `[` / `]`: the previous or next best way to line this song up. */
export function cycleSync(b: Board, i: number, dir: 1 | -1): boolean {
  const s = b.hand.slots[i];
  const l = s?.hash ? lined(b, s.hash) : null;
  if (!l || l.options.length < 2) {
    if (l) toast("This is the only way that lines up well.");
    return false;
  }
  const n = l.options.length;
  return changeSync(b, i, { option: (l.option + dir + n) % n }, "Another start in the song");
}
function changeSync(b: Board, i: number, patch: { style?: SyncStyle; option?: number }, label: string): boolean {
  const s = b.hand.slots[i];
  if (!s?.hash) return false;
  const hash = s.hash;
  return run(
    b,
    (x) => {
      const p = S.setSync(x, hash, patch);
      if (!s.cueId || !b.cue) return p;
      // Kept already: the pieces on the timeline change with it.
      const l = lined({ ...b, hand: { ...b.hand, sync: { ...b.hand.sync, [hash]: { ...b.hand.sync[hash], ...patch } } } }, hash);
      return l?.sync ? relay(p, b, b.cue, l) : null;
    },
    label,
    `${label.toLowerCase()} for "${nameOf(hash)}"`,
  );
}

/** The same kept song, lined up again (keeps its id and his volume). */
function relay(p: Project, b: Board, cue: MusicCue, l: Lined): Project {
  const gainDb = p.audioClips?.find((c) => c.musicCueId === cue.id)?.gainDb;
  return placeCue(p, { range: b.range, song: l.song, sync: l.sync!, option: l.option, start: musicPrefs().trackStart, elims: b.synced.map((e) => e.elim), ...(gainDb === undefined ? {} : { gainDb }), now: cue.keptAt, ...(cue.override ? { override: true } : {}) }, [cue.id], cue.id).p;
}

/** Lets hype, comedy and drops onto this protected clip (his explicit click), or takes that back. */
export const allowMusicHere = (b: Board, on: boolean) => edit((p) => log(S.allowHere(p, b.range, on), `${on ? "hype, funny and drops allowed" : "protected again"} (${at(p, b.range)})`), on ? "Allow hype music here" : "Protect this clip again");

// ------------------------------------------------------------------ kept music that no longer lines up

let stateMemo: { p: Project; placed: unknown; v: Map<string, CueState> } | null = null;
export function cueStates(p: Project): Map<string, CueState> {
  const placed = placedNow(p);
  if (stateMemo && stateMemo.p === p && stateMemo.placed === placed) return stateMemo.v;
  const v = new Map(musicOf(p).cues.map((q) => [q.id, cueState(p, q, placed)]));
  stateMemo = { p, placed, v };
  return v;
}

/** The range a kept song is for now (its clips may have been trimmed or partly cut since). */
export const rangeOfCue = (p: Project, q: MusicCue): MusicRange | null => rangeOf(p, q.clipIds);

/** Re-sync: the same song, lined up with where the elims are now. One undo step; never runs by itself. */
export async function resyncCue(id: string): Promise<boolean> {
  const p0 = project();
  const cue = musicOf(p0).cues.find((q) => q.id === id);
  const range = cue && rangeOfCue(p0, cue);
  if (!cue || !range) return false;
  const song = useMusicLib.getState().byHash.get(cue.songHash);
  if (!song) {
    toast(`"${cue.songName}" isn't in your music library any more, so it can't be lined up again.`, "warn");
    return false;
  }
  await ensureGrids([song.hash]);
  const b = boardNow(project(), range);
  const map = hitMapOf(song);
  const sync = map ? solve(syncInput(b.input, map, cue.style))[0] : undefined;
  if (!map || !sync) {
    toast(`"${song.name}" can't be lined up with this any more.`, "warn");
    return false;
  }
  return edit((p) => log(relay(p, b, cue, { song, map, style: sync.style, options: [sync], option: 0, sync }), `lined "${song.name}" up again (${at(p, range)})`), "Re-sync the music");
}

// ------------------------------------------------------------------ the queue

let queueMemo: { items: unknown; music: unknown; v: MusicRange[] } | null = null;
/** Fights with no music decision yet (no song kept, and not "No music here"). */
export function fightsWithoutMusic(p: Project): MusicRange[] {
  if (queueMemo && queueMemo.items === p.seq.items && queueMemo.music === p.music) return queueMemo.v;
  const v = fightRanges(p).filter((r) => (r.endF - r.startF) * 1000 >= MIN_RANGE_MS * (p.seq.fps[0] / p.seq.fps[1]) && !cueOf(p, r) && !recordOf(p, r).none);
  queueMemo = { items: p.seq.items, music: p.music, v };
  return v;
}
/** Done → the next fight without music after this range (then from the start). */
export function nextRange(after: MusicRange | null): MusicRange | null {
  const q = fightsWithoutMusic(project()).filter((r) => !after || r.clipIds.join() !== after.clipIds.join());
  const n = q.find((r) => !after || r.startF >= after.endF) ?? q[0] ?? null;
  if (n) {
    useApp.setState({ sel: n.clipIds });
    openRange(n.clipIds);
  }
  return n;
}
export const selectionRange = (p: Project) => rangeNow(p, useApp.getState().sel);
export const totalFrames = (p: Project) => layout(p).at(-1)?.end ?? 0;
