/**
 * 2.6 Drag Anywhere: what Hayden's clicks on the SFX lane do. Every change is one undo step (`edit`), with a toast
 * that says what happened. The pure moves are in ops.ts.
 */
import { create } from "zustand";
import { edit, doUndo, toast, useApp } from "../../state/store";
import * as engine from "../../ui/playback/engine";
import { resolveCuePosition, sfxOf } from "../engine/board";
import { undecide } from "../engine/decide";
import { previewSound, stopPreview, usePreview } from "../preview";
import { openSfxFor } from "../jump";
import { cueSpan } from "./laneLayout";
import { duplicateCue, pinToFootage, pinToTimeline } from "./ops";
import type { SfxCue } from "../types";

/** The selected lane block (its cue id) and the cue whose sound is previewing. */
export const useLane = create<{ sel: string | null; previewing: string | null }>(() => ({ sel: null, previewing: null }));
usePreview.subscribe((s) => {
  if (s.playing === null && useLane.getState().previewing !== null) useLane.setState({ previewing: null });
});

const project = () => useApp.getState().h?.present ?? null;
const cueOf = (id: string): SfxCue | null => {
  const p = project();
  return p ? (sfxOf(p).cues.find((q) => q.id === id && q.status === "approved") ?? null) : null;
};

/** Selecting clips (click, keys, bins) drops the block selection, so Delete always acts on what is highlighted. */
let selecting = false;
useApp.subscribe((n, o) => {
  if (n.sel !== o.sel && !selecting && useLane.getState().sel !== null) useLane.setState({ sel: null });
});

/** Click: select the block and show the SFX Board for the clip under it. */
export function selectBlock(id: string | null) {
  useLane.setState({ sel: id });
  if (!id) return;
  const p = project();
  const q = cueOf(id);
  const at = p && q ? resolveCuePosition(p, q) : null;
  // openSfxFor selects the clip for the panel; the lane keeps the sound as what Delete acts on.
  selecting = true;
  try {
    if (at?.clip) openSfxFor(at.clip.id);
  } finally {
    selecting = false;
  }
}

/** The selected block's cue, if it is still a kept sound (Delete removes it instead of lifting a clip). */
export function selectedBlock(): SfxCue | null {
  const id = useLane.getState().sel;
  const q = id ? cueOf(id) : null;
  if (id && !q) useLane.setState({ sel: null });
  return q;
}

/** Hear the sound on its own (as trimmed, at its gain). */
export function previewBlock(id: string) {
  const q = cueOf(id);
  if (!q?.soundId) return;
  if (useLane.getState().previewing === id) return stopPreview();
  previewSound(q.soundId, { startMs: q.soundStartMs, gainDb: q.gainDb, maxMs: (q.soundEndMs ?? q.durMs) - q.soundStartMs });
  useLane.setState({ previewing: id });
}

/** Double-click: play the picture from a second before the hit, with the sound in place. */
export function playFromBlock(id: string) {
  const p = project();
  const q = cueOf(id);
  const at = p && q ? resolveCuePosition(p, q) : null;
  if (!p || !at) return;
  const fps = p.seq.fps[0] / p.seq.fps[1];
  engine.stop();
  void engine.seek(Math.max(0, at.seqF - Math.round(fps))).then(() => engine.play(1));
}

export function removeBlock(id: string) {
  const q = cueOf(id);
  if (!q) return;
  if (edit((p) => undecide(p, id), `Remove sound “${q.soundName ?? "sound"}”`)) {
    useLane.setState({ sel: null });
    toast(`Took “${q.soundName ?? "the sound"}” off the timeline.`, "info", [{ label: "Undo", run: doUndo }], 4000);
  }
}

/** Duplicate: a copy right after the original (Alt+drag puts it anywhere). */
export function duplicateBlock(id: string) {
  const p = project();
  const q = cueOf(id);
  const at = p && q ? resolveCuePosition(p, q) : null;
  if (!p || !q || !at) return;
  const span = cueSpan(p, q, at.seqF);
  let newId: string | null = null;
  if (
    edit((x) => {
      const r = duplicateCue(x, id, at.seqF + (span.endF - span.startF));
      newId = r?.id ?? null;
      return r?.p ?? x;
    }, `Duplicate sound “${q.soundName ?? "sound"}”`)
  ) {
    useLane.setState({ sel: newId });
    toast("Added a copy right after it.", "info", [{ label: "Undo", run: doUndo }], 3000);
  }
}

export function pinBlock(id: string, to: "footage" | "timeline") {
  const q = cueOf(id);
  if (!q) return;
  if (to === "timeline") {
    if (edit((p) => pinToTimeline(p, id) ?? p, "Pin sound to timeline time")) toast("Pinned to the timeline: it stays at this time when you edit the clips under it.", "info", undefined, 3500);
    return;
  }
  if (!edit((p) => pinToFootage(p, id) ?? p, "Pin sound to footage")) return void toast("No footage under this sound to pin it to.", "warn", undefined, 3000);
  toast("Pinned to the footage: it moves with this moment when you edit.", "info", undefined, 3500);
}

/** Playhead to the block's hit. */
export function seekToBlock(id: string) {
  const p = project();
  const q = cueOf(id);
  const at = p && q ? resolveCuePosition(p, q) : null;
  if (at) void engine.seek(at.seqF);
}
