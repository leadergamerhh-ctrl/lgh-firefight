/**
 * 2.8: moving the SFX lane (or the selected track) one slot or to an end. One place for the header menu, the
 * keyboard commands and the drag, so every route makes the same single "Move SFX lane" undo step.
 */
import { create } from "zustand";
import { backend } from "../../backend";
import { laneBlocks } from "../../sfxboard/drag/laneLayout";
import { setSfxPrefs, sfxPrefs } from "../../sfxboard/store";
import type { Project } from "../../edit/model";
import { edit, toast, useApp } from "../../state/store";
import { moveTrack } from "../../tracks/ops";
import { moveSfxLane, moveSlot, sfxLaneAt, SFX_SLOT } from "../../tracks/sfxSlot";
import { tracksOf } from "../../tracks/trackTable";
import { sfx } from "../sfx";

/** Bumped each time the lane is moved, so its header can flash the new Premiere number. */
export const useLaneMoved = create<{ n: number }>(() => ({ n: 0 }));

/** True when the SFX lane is on the timeline right now (kept sounds, and not hidden). */
export const laneVisible = () => {
  const h = useApp.getState().h;
  return !!h && !!backend.sfx && sfxPrefs().lane !== false && laneBlocks(h.present).length > 0;
};

/** After the lane moves: a sound, a gold flash on its caption, and the one-time hint. */
export function laneMoved() {
  sfx("drop");
  useLaneMoved.setState((s) => ({ n: s.n + 1 }));
  if (!sfxPrefs().laneHintSeen) {
    void setSfxPrefs({ laneHintSeen: true });
    toast("You can now drag the SFX lane anywhere. Premiere gets the same order.", "info", undefined, 6000);
  }
}

export type LaneStep = "up" | "down" | "top" | "bottom";

/** Moves the SFX lane; false when it was already there. */
export function stepSfxLane(step: LaneStep): boolean {
  const ok = edit((p) => {
    const at = sfxLaneAt(p);
    const n = tracksOf(p).length;
    // Gap indices in the combined list: the lane is slot `at`, so "up" is gap at-1 and "down" is gap at+2.
    const to = step === "top" ? 0 : step === "bottom" ? n + 1 : step === "up" ? at - 1 : at + 2;
    return moveSfxLane(p, to);
  }, "Move SFX lane");
  if (ok) laneMoved();
  return ok;
}

/** The slot ids on screen: the tracks, with the SFX lane among them when it is shown. */
export function slotIds(p: Project): string[] {
  const L = tracksOf(p).map((t) => t.id);
  if (laneVisible()) L.splice(sfxLaneAt(p), 0, SFX_SLOT);
  return L;
}

/** One place up or down for a track (the SFX lane counts as one slot while it's shown). */
export function stepTrack(id: string, dir: "up" | "down"): boolean {
  const ok = edit((p) => {
    if (!laneVisible()) {
      const i = tracksOf(p).findIndex((t) => t.id === id);
      return i < 0 ? p : moveTrack(p, id, dir === "up" ? i - 1 : i + 2);
    }
    const k = slotIds(p).indexOf(id);
    return k < 0 ? p : moveSlot(p, id, dir === "up" ? k - 1 : k + 2);
  }, "Move track");
  if (ok) sfx("drop");
  return ok;
}

/** Alt+Up / Alt+Down: the selected SFX lane or track one slot. */
export function stepSelected(dir: "up" | "down"): boolean {
  const sel = useApp.getState().selTrack;
  if (!sel) return false;
  if (sel === SFX_SLOT) return laneVisible() ? stepSfxLane(dir) : false;
  return stepTrack(sel, dir);
}
