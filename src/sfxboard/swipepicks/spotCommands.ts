/**
 * 2.6 Drag Anywhere · the spot hand on the open project. The pin, the cards on screen and the sounds skipped for it
 * are UI state only (never saved, never exported). A keep is one undo step: a pin keeps a new sound with its attack
 * on the pin; "Suggest for this spot" swaps the kept sound in place (same spot, timing, and Hayden's gain if he
 * changed it). Swipe left also remembers the sound as turned down for that clip, like the per-clip cards.
 */
import { create } from "zustand";
import { doUndo, edit, project, toast, useApp } from "../../state/store";
import { fx } from "../../ui/fx";
import { useCallout } from "../../state/callout";
import type { Project } from "../../edit/model";
import { autoGain } from "../engine/suggest";
import { sfxOf } from "../engine/board";
import type { Intent } from "../engine/palette";
import type { Candidate } from "../engine/fit";
import { CATEGORY_NAME, type Sound } from "../types";
import { ideaCtx } from "../actions";
import { rememberDecision, useSfx } from "../store";
import { placeSound, replaceCueSound } from "../drag/ops";
import { useLane } from "../drag/laneActions";
import { guarded } from "../drag/dropActions";
import { pickPrefs } from "./commands";
import { withRecord } from "./session";
import { spotPicks, spotTime, type Spot, type SpotPicks } from "./spotMode";

export const SPOT_HAND = 3;

interface SpotState {
  spot: Spot | null;
  intent: Intent | null;
  /** Sounds swiped away or re-rolled for this spot (this hand only). */
  skipped: string[];
  /** The cards on screen, by sound hash (each slot changes only when that card is acted on). */
  slots: (string | null)[];
  /** "Swap sound…": the library list for this spot instead of the cards. */
  browse: boolean;
}
export const useSpot = create<SpotState>(() => ({ spot: null, intent: null, skipped: [], slots: [], browse: false }));

const log = (p: Project, what: string): Project => ({ ...p, log: [...p.log.slice(-999), { at: Date.now(), what }] });

let memo: { p: Project; spot: Spot; intent: Intent | null; skipped: string[]; sounds: unknown; r: SpotPicks } | null = null;
/** The ranked picks for the current spot (stable object while nothing it depends on changed). */
export function spotNow(p: Project): SpotPicks | null {
  const { spot, intent, skipped } = useSpot.getState();
  if (!spot) return null;
  const sounds = useSfx.getState().sounds;
  if (memo && memo.p === p && memo.spot === spot && memo.intent === intent && memo.skipped === skipped && memo.sounds === sounds) return memo.r;
  const r = spotPicks(p, spot, ideaCtx(), pickPrefs(), intent, new Set(skipped));
  memo = { p, spot, intent, skipped, sounds, r };
  return r;
}

/** Fills empty slots from the pool (best first), leaving the others where they are. */
function fill(slots: (string | null)[], pool: Candidate[], skipped: string[]): (string | null)[] {
  const out = slots.slice(0, SPOT_HAND);
  while (out.length < SPOT_HAND) out.push(null);
  const used = new Set(out.filter(Boolean) as string[]);
  const free = pool.filter((c) => !used.has(c.sound.hash) && !skipped.includes(c.sound.hash));
  return out.map((h) => (h && !skipped.includes(h) && pool.some((c) => c.sound.hash === h) ? h : (free.shift()?.sound.hash ?? null)));
}

/** The three cards on screen for the spot (dealt on first look). */
export function spotHand(p: Project): { picks: SpotPicks; cards: (Candidate | null)[] } | null {
  const r = spotNow(p);
  if (!r) return null;
  const st = useSpot.getState();
  const slots = fill(st.slots, r.pool, st.skipped);
  if (slots.join("|") !== st.slots.join("|")) queueMicrotask(() => useSpot.setState({ slots }));
  return { picks: r, cards: slots.map((h) => r.pool.find((c) => c.sound.hash === h) ?? null) };
}

/** Drop a pin (or open "Suggest for this spot" on a kept sound): the SFX Board tab shows its cards. */
export function openSpot(seqF: number, kind: Spot["kind"] = "pin", cueId?: string, browse = false) {
  useSpot.setState({ spot: { seqF: Math.max(0, Math.round(seqF)), kind, ...(cueId ? { cueId } : {}) }, intent: null, skipped: [], slots: [], browse });
  useCallout.setState({ tab: "sfx" });
}

/** Esc / "Remove pin": the cards go, nothing else changes. */
export function closeSpot() {
  useSpot.setState({ spot: null, intent: null, skipped: [], slots: [], browse: false });
}

export function setSpotBrowse(browse: boolean) {
  useSpot.setState({ browse });
}

export function setSpotIntent(intent: Intent | null) {
  useSpot.setState({ intent, slots: [] });
}

/** Swipe left: the next fitting sound fills this slot; it won't be dealt for this clip again (one undo step). */
export function replaceSpotCard(i: number) {
  const p = project();
  const h = p && spotHand(p);
  const c = h?.cards[i];
  if (!p || !h || !c) return;
  const st = useSpot.getState();
  useSpot.setState({ skipped: [...st.skipped, c.sound.hash], slots: st.slots.map((x, j) => (j === i ? null : x)) });
  const clipId = h.picks.clipId;
  if (clipId) edit((x) => log(withRecord(x, clipId, (r) => ({ ...r, rejected: [...new Set([...(r.rejected ?? []), c.sound.hash])] })), `SFX Board · picks for ${spotTime(x, st.spot!.seqF)}: replaced "${c.sound.name}"`), `Replace "${c.sound.name}"`);
  rememberDecision({ hash: c.sound.hash, family: c.sound.family, category: c.sound.category, momentType: "manual", status: "rejected" });
}

/** Skip / re-roll: swap cards without a dislike. */
export function skipSpotCard(i: number) {
  const st = useSpot.getState();
  const h = st.slots[i];
  if (!h) return;
  useSpot.setState({ skipped: [...st.skipped, h], slots: st.slots.map((x, j) => (j === i ? null : x)) });
}
export function rerollSpot() {
  const st = useSpot.getState();
  const hs = st.slots.filter(Boolean) as string[];
  if (!hs.length) return;
  useSpot.setState({ skipped: [...st.skipped, ...hs], slots: [] });
}

/** Swipe right / Keep: on a pin, a new kept sound with its attack on the pin; on a block, swap the sound in place. */
export function keepSpotCard(i: number): boolean {
  const p = project();
  const c = p && spotHand(p)?.cards[i];
  return c ? keepSpotSound(c.sound) : false;
}

/** Keep any sound for the spot (a card, or a row of "Swap sound…"): one undo step. */
export function keepSpotSound(s: Sound): boolean {
  const p = project();
  const spot = useSpot.getState().spot;
  if (!p || !spot) return false;
  // The cards never deal comedy on a protected clip; a library pick asks first in one line (yes = logged override).
  let ok = true;
  guarded(p, s.category, spot.seqF, null, (allowOn) => {
    ok = keepNow(s, spot, allowOn);
  });
  return ok;
}

function keepNow(s: Sound, spot: Spot, allowOn: string | null): boolean {
  const p = project();
  if (!p) return false;
  const time = spotTime(p, spot.seqF);
  const allowNote = allowOn ? " (comedy allowed on a protected clip)" : "";
  const allow = (x: Project, id: string): Project => (allowOn ? { ...x, sfx: { ...sfxOf(x), overrides: [...new Set([...sfxOf(x).overrides, allowOn])], cues: sfxOf(x).cues.map((c) => (c.id === id ? { ...c, override: true } : c)) } } : x);
  let id: string | null = null;
  if (spot.kind === "block" && spot.cueId) {
    const q = sfxOf(p).cues.find((x) => x.id === spot.cueId);
    if (!q) return false;
    const old = q.soundHash ? useSfx.getState().byHash.get(q.soundHash) : undefined;
    const gainChanged = !old || q.gainDb !== autoGain(old);
    const ok = edit((x) => {
      const y = replaceCueSound(x, q.id, s, gainChanged);
      return y ? log(allow(y, q.id), `SFX Board · picks for ${time}: swapped "${q.soundName ?? "sound"}" for "${s.name}" (${CATEGORY_NAME[s.category]})${allowNote}`) : x;
    }, `Swap to "${s.name}"`);
    if (!ok) return false;
    id = q.id;
  } else {
    edit((x) => {
      const r = placeSound(x, s, spot.seqF, { placedBy: "swipe", evidence: `Hayden kept it from the cards for his pin at ${time}`, allowOn });
      id = r.id;
      return log(r.p, `SFX Board · picks for ${time}: kept "${s.name}" on the pin (${CATEGORY_NAME[s.category]})${allowNote}`);
    }, `Keep "${s.name}"`);
  }
  rememberDecision({ hash: s.hash, family: s.family, category: s.category, momentType: "manual", status: "approved" });
  if (id) useLane.setState({ sel: id });
  if (!useApp.getState().prefs.reduceMotion) fx({ kind: "ping", frame: spot.seqF, at: performance.now() });
  closeSpot();
  toast(spot.kind === "block" ? `Swapped in "${s.name}" at ${time}.` : `Kept "${s.name}" at ${time}.`, "good", [{ label: "Undo", run: doUndo }], 4500);
  return true;
}
