import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { commit, start, undo } from "../../edit/history";
import type { Project, TimelineTrack } from "../../edit/model";
import { parseProject, serialise } from "../../edit/projectfile";
import { projectWith, seg } from "../../edit/testkit";
import { findClip, remove as removeClips, trimEdge } from "../../edit/ops";
import { deleteClips, moveClips, setClipAudio } from "../../tracks/freeClips";
import { addTrack, deleteTrack, moveTrack } from "../../tracks/ops";
import { combinedIds, SFX_SLOT } from "../../tracks/sfxSlot";
import { syncLock } from "../../tracks/syncLock";
import { syncTable, tracksOf } from "../../tracks/trackTable";
import { mark, musicOf, placeElims } from "../elims/ops";
import { elimsForSync, folderOf } from "../engine/fit";
import { hitMap } from "../engine/hits";
import { cueOf, rangeOf, recordOf } from "../engine/range";
import { solve } from "../engine/sync";
import { resolveLibrary } from "../library/autoTag";
import { analysisOf, factsOf, SONG_SPECS } from "../songs.fixture";
import { stripMusicHands } from "../strip";
import { clipsOfCue, cueState, ensureTrack, livePieces, noteHandEdits, removeCue, tidyMusic } from "../track";
import type { MusicHand, Song } from "../types";
import { dealHand, HAND_SIZE, resolveHand, SEEN_ALL, seenCount, type DealCard, type Deck } from "./deal";
import * as s from "./session";

const rippleDelete = (p: Project, ids: string[]) => removeClips(p, ids, { ripple: true, confirmFight: true }).p;
const trim = (p: Project, id: string, side: "in" | "out", by: number) => trimEdge(p, id, side, findClip(p, id)![side === "in" ? "inF" : "outF"] + by).p;

const LIB: Song[] = resolveLibrary({ folders: [], songs: SONG_SPECS.map((x, i) => factsOf(x, i, "f1", "D:\\Music")), edits: {} });
const cards: DealCard[] = LIB.map((x) => ({ hash: x.hash, mood: x.moods[0]!, artist: x.artist, folder: folderOf(x) }));
const deckOf = (n = cards.length, rejected: readonly string[] = []): Deck<DealCard> => ({ pool: cards.slice(0, n).filter((c) => !rejected.includes(c.hash)), known: new Map(cards.map((c) => [c.hash, c])) });
const song = (hash: string) => LIB.find((x) => x.hash === hash)!;

function base(): Project {
  const p = projectWith([seg(0, 20_000, "TALK"), seg(20_000, 60_000, "FIGHT", { intensity: 5 }), seg(60_000, 90_000, "TALK"), seg(90_000, 120_000, "FIGHT")]);
  let q: Project = { ...syncTable(p), dontAskFightRipple: true };
  for (const f of [28, 36, 42, 50]) q = mark(q, f * 60)!.p;
  return q;
}
const clipIds = (p: Project) => p.seq.items.flatMap((i) => (i.kind === "clip" ? [i.clip.id] : []));

function world(p: Project, n = cards.length, at = 1) {
  const range = rangeOf(p, [clipIds(p)[at]!])!;
  const rec = recordOf(p, range);
  const deck = deckOf(n, rec.rejected);
  const hand = resolveHand(rec.hand, deck, new Set(musicOf(p).cues.map((c) => c.id)));
  const placed = placeElims(p, musicOf(p).elims).filter((e) => e.seqF >= range.startF && e.seqF < range.endF);
  const x: s.SwipeCtx = { p, range, hand, deck };
  const keep = (i: number, start: "under" | "bottom" | "sfx" = "under") => {
    const h = hand.slots[i]!.hash;
    if (!h) return null;
    const sg = song(h);
    const el = elimsForSync(placed);
    const sync = solve({ startF: range.startF, endF: range.endF, minF: 0, maxF: 1e9, elims: el, map: hitMap(analysisOf(SONG_SPECS[LIB.indexOf(sg)]!)), style: "natural", fps: 60, splicesPer8: 1, ending: "phrase", loop: false })[0]!;
    return s.keep(x, i, { song: sg, sync, option: 0, elims: el, start, now: 1 });
  };
  return { ...x, x, keep, placed };
}
const hashes = (h: MusicHand) => h.slots.map((y) => y.hash);

describe("the song hand", () => {
  it("deals three different songs, from different folders and at least two moods when it can", () => {
    const h = dealHand(deckOf());
    const got = hashes(h).map((x) => cards.find((c) => c.hash === x)!);
    expect(new Set(hashes(h)).size).toBe(3);
    expect(new Set(got.map((c) => c.folder)).size).toBe(3);
    expect(new Set(got.map((c) => c.mood)).size).toBeGreaterThanOrEqual(2);
    // One folder only: variety is a wish, not a rule.
    const one: Deck<DealCard> = { pool: cards.slice(0, 5).map((c) => ({ ...c, folder: "a" })), known: new Map() };
    expect(hashes(dealHand(one)).every(Boolean)).toBe(true);
  });
  it("shows what fits and leaves the rest empty", () => {
    expect(hashes(dealHand(deckOf(2))).filter(Boolean)).toHaveLength(2);
    expect(hashes(dealHand(deckOf(0)))).toEqual([null, null, null]);
  });
  it("replace changes that slot only, and that song never comes back here", () => {
    const w = world(base());
    const p = s.replace(w.x, 1)!;
    const w2 = world(p);
    expect(hashes(w2.hand)[0]).toBe(hashes(w.hand)[0]);
    expect(hashes(w2.hand)[2]).toBe(hashes(w.hand)[2]);
    expect(hashes(w2.hand)[1]).not.toBe(hashes(w.hand)[1]);
    expect(recordOf(p, w.range).rejected).toEqual([hashes(w.hand)[1]]);
    let q = p;
    for (let k = 0; k < 40; k++) {
      const y = world(q);
      expect(hashes(y.hand)).not.toContain(hashes(w.hand)[1]);
      q = s.rerollHand(y.x) ?? q;
    }
  });
  it("re-roll keeps the kept card and shows unseen songs until they have all been seen", () => {
    let p = world(base()).keep(0)!;
    const kept = hashes(world(p).hand)[0];
    const seen = new Set(hashes(world(p).hand));
    for (let k = 0; k < 9; k++) {
      p = s.rerollHand(world(p).x)!;
      const h = world(p).hand;
      expect(hashes(h)[0]).toBe(kept);
      if (seen.size + 2 <= cards.length && !h.note) for (const x of hashes(h).slice(1)) expect(seen.has(x)).toBe(false);
      hashes(h).forEach((x) => seen.add(x));
      if (seen.size >= cards.length - 1) break;
    }
    p = s.rerollHand(world(p).x)!;
    p = s.rerollHand(world(p).x)!;
    const w = world(p);
    expect(w.hand.note === SEEN_ALL || seenCount(w.hand, w.deck.pool).seen < cards.length).toBe(true);
  });
  it("skip swaps without a dislike; with nothing else to deal the card stays", () => {
    const w = world(base());
    const p = s.skip(w.x, 0)!;
    expect(recordOf(p, w.range).rejected).toBeUndefined();
    const small = world(base(), 3);
    expect(s.skip(small.x, 0)).toBeNull();
  });
});

describe("keeping a song", () => {
  it("puts its pieces on a Music track, on the exact frames, with the drop on the last elim", () => {
    const w = world(base());
    const p = w.keep(0)!;
    const cue = cueOf(p, w.range)!;
    const t = tracksOf(p).find((x) => x.id === musicOf(p).trackId)!;
    expect([t.name, t.kind, t.syncLock]).toEqual(["Music", "free", true]);
    expect(livePieces(p, cue.id)).toEqual(cue.pieces);
    expect(cue.heroElimId).toBe(musicOf(p).elims.find((e) => Math.round(e.srcMs) === 50_000)!.id);
    expect(Math.abs(cue.dropF! - 3000)).toBeLessThanOrEqual(1);
    expect(cueState(p, cue, w.placed)).toBe("ok");
    // Nothing about the footage or its audio changed.
    expect(p.seq).toBe(w.p.seq);
    expect(p.media).toBe(w.p.media);
  });
  it("one kept song per range: keeping another takes its place", () => {
    const a = world(base()).keep(0)!;
    const b = world(a).keep(1)!;
    expect(musicOf(b).cues).toHaveLength(1);
    expect(new Set((b.audioClips ?? []).map((c) => c.musicCueId)).size).toBe(1);
    const h = world(b).hand;
    expect(h.slots[0]!.cueId).toBeUndefined();
    expect(h.slots[1]!.cueId).toBeTruthy();
  });
  it("two ranges share the one track, and never overlap", () => {
    const a = world(base()).keep(0)!;
    const b = world(a, cards.length, 3).keep(1)!;
    expect(tracksOf(b).filter((t) => t.kind === "free")).toHaveLength(1);
    expect(musicOf(b).cues).toHaveLength(2);
  });
  it("starts the Music track where Settings says, with and without a moved SFX lane", () => {
    const p0 = addTrack(base(), "Voiceover").p;
    const names = (p: Project) => combinedIds(p).map((id) => (id === SFX_SLOT ? "SFX lane" : tracksOf(p).find((t) => t.id === id)!.name));
    expect(names(ensureTrack(p0, "under").p).slice(-2)).toEqual(["Music", "Voiceover"]);
    expect(names(ensureTrack(p0, "bottom").p).slice(-1)).toEqual(["Music"]);
    expect(names(ensureTrack(p0, "sfx").p).slice(0, 2)).toEqual(["SFX lane", "Music"]);
    const moved = { ...p0, sfxLaneAt: 2 };
    const n = names(ensureTrack(moved, "sfx").p);
    expect(n[n.indexOf("SFX lane") + 1]).toBe("Music");
    expect(n.indexOf("SFX lane")).toBe(2);
    // Once made it's his: Music Board never moves it again.
    const made = ensureTrack(p0, "under");
    const up = moveTrack(made.p, made.id, 0);
    expect(ensureTrack(up, "bottom").p).toBe(up);
  });
  it("taking it back, or 'No music here', clears the timeline again", () => {
    const w = world(base());
    const p = w.keep(0)!;
    const u = s.unkeep(world(p).x)!;
    expect(musicOf(u).cues).toEqual([]);
    expect(u.audioClips).toEqual([]);
    const n = s.noMusic(world(p).x);
    expect(musicOf(n).cues).toEqual([]);
    expect(recordOf(n, w.range).none).toBe(true);
    expect(recordOf(s.wantMusic(world(n).x), w.range).none).toBeUndefined();
    expect(recordOf(world(n).keep(1)!, w.range).none).toBeUndefined();
  });
});

describe("edits after a keep", () => {
  const kept = () => world(base()).keep(0)!;
  const elims = (p: Project) => placeElims(p, musicOf(p).elims);
  const after = (p: Project, q: Project) => tidyMusic(syncLock(p, noteHandEdits(p, q)));
  it("follows a cut before the fight, still in sync", () => {
    const p = kept();
    const q = after(p, rippleDelete(p, [clipIds(p)[0]!]));
    const cue = musicOf(q).cues[0]!;
    expect(cueState(q, cue, elims(q))).toBe("ok");
    expect(livePieces(q, cue.id).at(-1)!.seqF).toBeLessThan(cue.pieces.at(-1)!.seqF);
  });
  it("notices when a trim inside the range moves an elim against the music", () => {
    const p = kept();
    const id = musicOf(p).trackId!;
    const loose = { ...p, tracks: tracksOf(p).map((t: TimelineTrack) => (t.id === id ? { ...t, syncLock: false } : t)) };
    const q = after(loose, trim(loose, clipIds(p)[1]!, "in", 60));
    expect(cueState(q, musicOf(q).cues[0]!, elims(q))).toBe("moved");
  });
  it("a hand edit marks it edited by him; Music Board's own changes don't", () => {
    const p = kept();
    const c = clipsOfCue(p, musicOf(p).cues[0]!.id)[0]!;
    for (const q of [moveClips(p, [c.id], 30), setClipAudio(p, [c.id], { gainDb: -3 })]) expect(cueState(q, musicOf(after(p, q)).cues[0]!, [])).toBe("edited");
    const other = world(p).keep(1)!;
    expect(musicOf(after(p, other)).cues[0]!.editedByHand).toBeUndefined();
  });
  it("deleting its last piece, or the Music track, removes the cue; the next keep makes a new track", () => {
    const p = kept();
    const ids = clipsOfCue(p, musicOf(p).cues[0]!.id).map((c) => c.id);
    expect(musicOf(after(p, deleteClips(p, ids))).cues).toEqual([]);
    const q = after(p, deleteTrack(p, musicOf(p).trackId!));
    expect(musicOf(q).cues).toEqual([]);
    expect(musicOf(q).trackId).toBeUndefined();
    expect(world(q).hand.slots[0]!.cueId).toBeUndefined();
    expect(musicOf(world(q).keep(0)!).trackId).toBeTruthy();
    expect(removeCue(p, "nope")).toBe(p);
  });
  it("saved choices survive a trim of the range", () => {
    const p = s.setVibe(world(base()).x, "clutch");
    const q = trim(p, clipIds(p)[1]!, "out", -30);
    const r = rangeOf(q, [clipIds(q)[1]!])!;
    expect(recordOf(q, r).vibe).toBe("clutch");
    const again = s.setVibe(world(q).x, "tense");
    expect(Object.keys(musicOf(again).picks)).toEqual([r.id]);
  });
});

describe("saving and undo", () => {
  it("the file holds decisions, not cards; an untouched project gets nothing new", () => {
    const w = world(base());
    const p = s.replace(world(w.keep(0)!).x, 1)!;
    const back = parseProject(serialise(p, null));
    expect(musicOf(back).cues).toEqual(musicOf(p).cues);
    expect(musicOf(back).elims).toEqual(musicOf(p).elims);
    expect(back.audioClips).toEqual(p.audioClips);
    expect(recordOf(back, w.range).rejected).toEqual(recordOf(p, w.range).rejected);
    expect(JSON.stringify(musicOf(back))).not.toContain('"hand"');
    const plain = projectWith([seg(0, 9000, "FIGHT")]);
    expect(stripMusicHands(plain)).toBe(plain);
    expect(serialise(plain, null)).not.toContain("music");
  });
  it("property: any run of swipes puts at most one song down, only through Keep, and undoes step by step", () => {
    const act = fc.tuple(fc.constantFrom("keep", "replace", "skip", "reroll", "none", "vibe", "sync", "unkeep"), fc.nat(HAND_SIZE - 1));
    fc.assert(
      fc.property(fc.array(act, { maxLength: 14 }), fc.integer({ min: 0, max: cards.length }), (acts, n) => {
        let h = start(base());
        const past: Project[] = [h.present];
        let kept = false;
        for (const [a, i] of acts) {
          const w = world(h.present, n);
          const hash = w.hand.slots[i]!.hash;
          const q = a === "keep" ? w.keep(i) : a === "replace" ? s.replace(w.x, i) : a === "skip" ? s.skip(w.x, i) : a === "reroll" ? s.rerollHand(w.x) : a === "none" ? s.noMusic(w.x) : a === "vibe" ? s.setVibe(w.x, "clutch") : a === "unkeep" ? s.unkeep(w.x) : hash ? s.setSync(w.x, hash, { option: 1 }) : null;
          if (!q) continue;
          if (a === "keep") kept = true;
          if (a === "none" || a === "unkeep") kept = false;
          h = commit(h, tidyMusic(noteHandEdits(h.present, q)), a);
          past.push(h.present);
          expect(musicOf(h.present).cues.length).toBe(kept ? 1 : 0);
          expect((h.present.audioClips ?? []).length > 0).toBe(kept);
          expect(h.present.seq).toBe(past[0]!.seq);
          expect(h.present.media).toBe(past[0]!.media);
          const show = hashes(world(h.present, n).hand).filter(Boolean);
          expect(new Set(show).size).toBe(show.length);
        }
        while (past.length > 1) {
          past.pop();
          h = undo(h);
          expect(h.present).toBe(past[past.length - 1]);
        }
      }),
      { numRuns: 60 },
    );
  });
});
