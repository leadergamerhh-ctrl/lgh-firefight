/** High-frequency playback state lives in its own tiny store so 60 fps updates don't re-render the whole app. */
import { create } from "zustand";

export interface PlayState {
  /** Sequence frame (program) */
  frame: number;
  playing: boolean;
  /** J/K/L shuttle rate: −8…8 (0.25 while jogging with K held), 1 = normal. */
  rate: number;
  /** Fight reel: play only FIGHT clips. */
  fightReel: boolean;
  /** Scrubbing (dragging the playhead). */
  scrubbing: boolean;
  set: (p: Partial<Omit<PlayState, "set">>) => void;
}

export const usePlay = create<PlayState>((set) => ({ frame: 0, playing: false, rate: 1, fightReel: false, scrubbing: false, set: (p) => set(p) }));
