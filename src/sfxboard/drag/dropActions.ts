/**
 * 2.6 Drag Anywhere: what Hayden's drops, moves, trims, gain changes and nudges on the SFX lane do in the open
 * project. Each is one undo step and one log line, with a toast that says what happened and any quiet note
 * ("Used 2× already", "0:08 from another sound"; never a refusal). A comedy sound landing on a protected clip asks
 * first in one line (`useLaneAsk`); yes is logged as that clip's override. The pure moves are in ops.ts.
 */
import { create } from "zustand";
import { amend, doUndo, edit, toast, useApp } from "../../state/store";
import { usePlay } from "../../state/playhead";
import { layout, type Project } from "../../edit/model";
import { fx } from "../../ui/fx";
import { clock } from "../engine/cues";
import { resolveCuePosition, sfxOf, usesOf } from "../engine/board";
import { setGain } from "../engine/decide";
import { keepCard, pickPrefs } from "../swipepicks/commands";
import { sfxPrefs, useSfx } from "../store";
import type { SfxCue, Sound } from "../types";
import type { SfxSoundPayload } from "../../ui/dnd";
import { openSpot } from "../swipepicks/spotCommands";
import { momentNote } from "../swipepicks/spotMode";
import { ideaCtx } from "../actions";
import { cueSpan } from "./laneLayout";
import { useLane } from "./laneActions";
import { duplicateCue, guardAt, moveCue, nudgeCue, placeSound, trimHead, trimTail } from "./ops";

/** The one-line question on the timeline ("This clip is Emotional. Add a comedy sound anyway?"). */
export const useLaneAsk = create<{ ask: { text: string; frame: number; yes: () => void } | null }>(() => ({ ask: null }));
export const answerAsk = (yes: boolean) => {
  const a = useLaneAsk.getState().ask;
  useLaneAsk.setState({ ask: null });
  if (yes) a?.yes();
};

const project = () => useApp.getState().h?.present ?? null;
const log = (p: Project, what: string): Project => ({ ...p, log: [...p.log.slice(-999), { at: Date.now(), what }] });
const cueOf = (id: string): SfxCue | null => {
  const p = project();
  return p ? (sfxOf(p).cues.find((q) => q.id === id && q.status === "approved") ?? null) : null;
};
const fpsOf = (p: Project) => p.seq.fps[0] / p.seq.fps[1];
const msOf = (p: Project, f: number) => Math.round((f / fpsOf(p)) * 1000);
const endOf = (p: Project) => {
  const L = layout(p);
  return L.length ? L[L.length - 1]!.end : 0;
};

/** Quiet notes for a sound at a spot: how often it's used and how close the nearest other sound is. */
export function quietNotes(p: Project, hash: string | null, seqF: number, except?: string): string[] {
  const uses = usesOf(p, except);
  const notes: string[] = [];
  const mine = hash ? uses.filter((u) => u.hash === hash).length : 0;
  if (mine >= 1) notes.push(`Used ${mine}× already`);
  const ms = msOf(p, seqF);
  const near = uses.reduce<number | null>((best, u) => {
    const d = Math.abs(u.seqMs - ms);
    return d < sfxPrefs().densityWindowMs && (best === null || d < best) ? d : best;
  }, null);
  if (near !== null) notes.push(`${clock(near)} from another sound`);
  return notes;
}

const done = (what: string, p: Project, id: string | null, seqF: number, hash: string | null, extra: string | null = null) => {
  if (id) useLane.setState({ sel: id });
  const notes = quietNotes(p, hash, seqF, id ?? undefined);
  // "Moment here looks like Hype · Suggest for this spot?" (the button is right there in the toast).
  if (extra) notes.push(id ? `${extra} · Suggest for this spot?` : extra);
  // "Suggest for this spot" for 4.5 s after a drop or move; ignoring it does nothing.
  const acts = id ? [{ label: "Suggest for this spot", run: () => openSpot(seqF, "block", id) }, { label: "Undo", run: doUndo }] : [{ label: "Undo", run: doUndo }];
  toast(`${what}${notes.length ? ` · ${notes.join(" · ")}` : ""}`, notes.length ? "warn" : "good", acts, 4500);
  if (!useApp.getState().prefs.reduceMotion) fx({ kind: "ping", frame: seqF, at: performance.now() });
};

/** Ask first when a comedy sound lands on a protected clip; otherwise go ahead. */
export function guarded(p: Project, category: Sound["category"] | null, seqF: number, skip: string | null, go: (allowOn: string | null) => void) {
  const g = guardAt(p, category, seqF);
  if (!g || g.clipId === skip) return go(null);
  useLaneAsk.setState({ ask: { text: `This clip is ${g.tag}. Add a comedy sound anyway?`, frame: seqF, yes: () => go(g.clipId) } });
}

/**
 * Drop a sound on the timeline at `seqF` (its hit lands there). A pending card is kept and moved there in one step,
 * a kept card or block is moved, a library row becomes a new kept sound. Past the end it's pulled back so it fits.
 */
export function dropSound(pl: SfxSoundPayload, seqF: number): boolean {
  const p = project();
  if (!p) return false;
  if (pl.fromCueId && cueOf(pl.fromCueId)) return moveBlock(pl.fromCueId, seqF, false);
  const s = useSfx.getState().byId.get(pl.soundId);
  if (!s) {
    toast("That sound isn't in your library any more.", "warn", undefined, 4000);
    return false;
  }
  if (s.offline) {
    toast(`File missing: relink "${s.name}" in Settings → SFX Board, then drop it again.`, "warn", undefined, 6000);
    return false;
  }
  let f = Math.max(0, Math.round(seqF));
  const end = endOf(p);
  const span = cueSpan(p, { leadMs: Math.max(0, s.attackMs - s.headMs), durMs: s.durMs, soundStartMs: s.headMs }, f);
  let note = "";
  if (end > 0 && span.endF > end) {
    f = Math.max(0, f - (span.endF - end));
    note = " (pulled back so it ends with the video)";
  }
  const placedBy = pl.library ? "library" : "drag";
  const go = (allowOn: string | null) => {
    // A pending Swipe Picks card: keep it (the hand shows "Kept"), then move it to the drop, as one undo step.
    if (pl.card) {
      const before = project();
      if (keepCard(pl.card.clipId, pl.card.slot) === "kept") {
        const now = project()!;
        const q = sfxOf(now).cues[sfxOf(now).cues.length - 1];
        if (q && q !== sfxOf(before!).cues[sfxOf(before!).cues.length - 1]) {
          amend((x) => {
            const m = moveCue(x, q.id, f);
            const y = m ? { ...m, sfx: { ...sfxOf(m), cues: sfxOf(m).cues.map((c) => (c.id === q.id ? { ...c, placedBy: "drag" as const, ...(allowOn ? { override: true } : {}) } : c)) } } : x;
            const z = allowOn ? { ...y, sfx: { ...sfxOf(y), overrides: [...new Set([...sfxOf(y).overrides, allowOn])] } } : y;
            return log(z, `SFX Board · Drag Anywhere: dropped "${s.name}" at ${clock(msOf(z, f))} on the timeline${allowOn ? " (comedy allowed on a protected clip)" : ""}`);
          }, `Drop sound "${s.name}"`);
          done(`Kept "${s.name}" where you dropped it${note}.`, project()!, q.id, f, s.hash);
          return;
        }
      }
      return;
    }
    let id: string | null = null;
    const ok = edit((x) => {
      const r = placeSound(x, s, f, { placedBy, allowOn });
      id = r.id;
      return log(r.p, `SFX Board · Drag Anywhere: dropped "${s.name}" at ${clock(msOf(x, f))}${placedBy === "library" ? " from the library" : ""}${allowOn ? " (comedy allowed on a protected clip)" : ""}`);
    }, `Drop sound "${s.name}"`);
    if (ok) done(`Kept "${s.name}" where you dropped it${note}.`, project()!, id, f, s.hash);
  };
  guarded(p, s.category, f, null, go);
  return true;
}

/** Move a kept sound so its hit sits on `seqF` (Alt: a copy goes there and the original stays). */
export function moveBlock(id: string, seqF: number, copy: boolean): boolean {
  const p = project();
  const q = cueOf(id);
  if (!p || !q) return false;
  const f = Math.max(0, Math.round(seqF));
  const from = resolveCuePosition(p, q);
  if (!copy && from?.seqF === f) return false;
  // The sound's own clip already has Hayden's yes (or it isn't comedy): no need to ask again there.
  const go = (allowOn: string | null) => {
    let newId: string | null = copy ? null : id;
    const ok = edit((x) => {
      let y: Project | null;
      if (copy) {
        const r = duplicateCue(x, id, f);
        newId = r?.id ?? null;
        y = r?.p ?? null;
      } else y = moveCue(x, id, f);
      if (!y) return x;
      if (allowOn) {
        y = { ...y, sfx: { ...sfxOf(y), overrides: [...new Set([...sfxOf(y).overrides, allowOn])], cues: sfxOf(y).cues.map((c) => (c.id === newId ? { ...c, override: true } : c)) } };
      }
      return log(y, `SFX Board · Drag Anywhere: ${copy ? "copied" : "moved"} "${q.soundName ?? "sound"}" to ${clock(msOf(x, f))}`);
    }, `${copy ? "Duplicate" : "Move"} sound "${q.soundName ?? "sound"}"`);
    if (!ok) return;
    const now = project()!;
    const mn = !copy && sfxPrefs().momentNote !== false ? momentNote(now, q, from?.seqF ?? null, f, ideaCtx(), pickPrefs()) : null;
    done(copy ? `Added a copy of "${q.soundName ?? "the sound"}".` : `Moved "${q.soundName ?? "the sound"}".`, now, newId, f, q.soundHash, mn);
  };
  guarded(p, q.category, f, q.override ? (from?.clip?.id ?? null) : null, go);
  return true;
}

/** , / . on a selected block (Shift: 10 frames). */
export function nudgeBlock(id: string, frames: number): boolean {
  const q = cueOf(id);
  if (!q) return false;
  return edit((x) => nudgeCue(x, id, frames) ?? x, `Nudge sound "${q.soundName ?? "sound"}"`);
}

/** Drag a block's left or right edge. Head: the hit stays unless `keepStart` (Ctrl). */
export function trimBlock(id: string, side: "head" | "tail", fileMs: number, keepStart = false): boolean {
  const q = cueOf(id);
  if (!q) return false;
  return edit((x) => (side === "head" ? trimHead(x, id, fileMs, keepStart) : trimTail(x, id, fileMs)) ?? x, `Trim sound "${q.soundName ?? "sound"}"`);
}

/** Drag the block's thin top line up or down. */
export function gainBlock(id: string, db: number): boolean {
  const q = cueOf(id);
  if (!q) return false;
  return edit((x) => setGain(x, id, db), `Level of sound "${q.soundName ?? "sound"}"`);
}

/** Keyboard alternative to dragging: the chosen card or library sound goes on the playhead. */
export function placeAtPlayhead(pl: SfxSoundPayload): boolean {
  return dropSound(pl, usePlay.getState().frame);
}
