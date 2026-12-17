/**
 * Jumping to SFX Board from elsewhere (timeline diamonds, the Bin's ♪ tab, swipe review's "Pick sounds now", the
 * clip menu's "Add sound here…"). Kept apart from queue.ts so the queue stays pure and testable.
 */
import { create } from "zustand";
import { useCallout } from "../state/callout";
import { useApp } from "../state/store";
import { needsDecision } from "./engine/ideas";
import { usePickFor } from "./swipepicks/commands";

/** Select a clip and show its SFX Board tab. */
export function openSfxFor(clipId: string) {
  useApp.setState({ sel: [clipId] });
  useCallout.setState({ tab: "sfx" });
  // Swipe Picks deals cards for this clip even when it isn't tagged Funny (Hayden asked for them).
  usePickFor.setState({ clipId });
}

/** From swipe review's summary: the first funny clip still waiting, in its SFX Board tab. */
export function pickSoundsNow(): boolean {
  const p = useApp.getState().h?.present;
  const first = p ? needsDecision(p)[0] : undefined;
  if (!first) return false;
  openSfxFor(first.id);
  return true;
}

/** "Add sound here…": the clip and recording time Hayden right-clicked; the panel opens its Replace browser there. */
export const useManualCue = create<{ at: { clipId: string; srcMs: number } | null }>(() => ({ at: null }));
export function addSoundHere(clipId: string, srcMs: number) {
  useManualCue.setState({ at: { clipId, srcMs } });
  openSfxFor(clipId);
}
