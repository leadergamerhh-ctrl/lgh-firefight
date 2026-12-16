/**
 * Cinematic Open styles (§B4): each is a list of acts with roles, slot lengths (in seconds, cut on bar lines; the
 * Burst on beats), transitions, grades, cards and anchors. Built from the measured technique of Hayden's references
 * (§0.1), never their content. Hayden's own styles are the same shape, saved as `.lghstyle` (see styleIO.ts).
 */
import type { Role } from "./types";
import type { PlacePreset, TitlePreset } from "./cards";

export type ActKind = "bumper" | "recap" | "opening" | "time" | "story" | "briefing" | "burst" | "sketch" | "title" | "endcard";
export type Transition = "cut" | "dissolve" | "flash" | "dip";
export type Grade = "auto" | "blue" | "magenta" | "gold" | "green" | "neutral" | "mono";
export type CardKind = "bumper" | "recap" | "time" | "location" | "title" | "end";

export interface ActSpec {
  kind: ActKind;
  /** Shown in the strip: "Opening", "Story"… */
  name: string;
  /** Roles for the act's footage slots, used in order and repeated. Empty: a card on its own (no footage). */
  roles: Role[];
  /** Slot length range, seconds (rounded to whole bars; Burst slots to beats). */
  slotSec: [number, number];
  /** Act length: a share of the flexible time, or a fixed number of seconds / bars. */
  share?: number;
  fixedSec?: number;
  fixedBars?: [number, number];
  /** "none": only HUD-free shots unless none exist (then flagged). "any": HUD allowed. */
  hud: "none" | "any";
  transition: Transition;
  grade: Grade;
  card?: CardKind;
  /** The Burst starts on the drop; the Title lands on the last phrase line. */
  anchor?: "drop" | "lastPhrase";
  /** Prefer shots of one colour family across the act (the references' all-blue / all-magenta runs). */
  moodMatch?: boolean;
  /** A quick comic-panel treatment: Hayden's Cinematic / Emotional shots never go here. */
  comedy?: boolean;
  /** Off unless Hayden turns it on (the Recap card, the end card). */
  optional?: boolean;
  /** Narration phrases drive the slots when there is narration (The Briefing). */
  narrated?: boolean;
}

export interface Style {
  id: string;
  name: string;
  description: string;
  builtIn: boolean;
  acts: ActSpec[];
  /** 60 fps HUD-free shots may play slower for floaty movement (30 fps sources never below 0.8×). */
  slowMo: [number, number] | null;
  letterbox: boolean;
  vignette: number;
  /** Ending: hard cut to black (default for these styles) or fade over the last bar. */
  ending: "cut" | "fade";
  /** "Save my style": the title and place-card looks to start from (Hayden's own styles only). */
  textPresets?: { title?: TitlePreset; place?: PlacePreset };
}

export const EPISODE_OPEN: Style = {
  id: "episode-open",
  name: "Episode Open",
  description: "Bumper, a slow HUD-free opening, a time card, the story, a quick burst on the drop, then the big title.",
  builtIn: true,
  slowMo: [0.7, 0.9],
  letterbox: true,
  vignette: 0.35,
  ending: "cut",
  acts: [
    { kind: "bumper", name: "Bumper", roles: [], slotSec: [4, 4], fixedSec: 4, hud: "none", transition: "cut", grade: "neutral", card: "bumper" },
    { kind: "recap", name: "Recap", roles: ["backplate"], slotSec: [4, 6], fixedBars: [2, 3], hud: "none", transition: "dissolve", grade: "neutral", card: "recap", optional: true },
    { kind: "opening", name: "Opening", roles: ["establishing", "walkin", "portrait"], slotSec: [4, 8], share: 0.42, hud: "none", transition: "dissolve", grade: "auto", moodMatch: true },
    { kind: "time", name: "Time card", roles: [], slotSec: [2, 4], fixedBars: [1, 2], hud: "none", transition: "flash", grade: "neutral", card: "time" },
    { kind: "story", name: "Story", roles: ["establishing", "walkin", "detail", "portrait", "detail"], slotSec: [2, 6], share: 0.58, hud: "none", transition: "cut", grade: "auto", card: "location" },
    { kind: "burst", name: "Burst", roles: ["reaction", "action", "portrait", "action"], slotSec: [0.25, 0.4], fixedSec: 3, hud: "any", transition: "cut", grade: "auto", anchor: "drop", comedy: true },
    { kind: "title", name: "Title", roles: ["hero"], slotSec: [4, 10], fixedBars: [2, 4], hud: "none", transition: "flash", grade: "auto", card: "title", anchor: "lastPhrase" },
  ],
};

export const THE_BRIEFING: Style = {
  id: "the-briefing",
  name: "The Briefing",
  description: "Your narration drives it: one shot per phrase, word-by-word captions, a place card when you name one, then the burst and the title.",
  builtIn: true,
  slowMo: [0.8, 1],
  letterbox: true,
  vignette: 0.25,
  ending: "cut",
  acts: [
    { kind: "bumper", name: "Bumper", roles: [], slotSec: [4, 4], fixedSec: 4, hud: "none", transition: "cut", grade: "neutral", card: "bumper" },
    { kind: "briefing", name: "Briefing", roles: ["portrait", "detail", "action", "establishing", "action"], slotSec: [2, 5], share: 1, hud: "any", transition: "cut", grade: "auto", narrated: true, card: "location" },
    { kind: "burst", name: "Burst", roles: ["action", "reaction", "action", "portrait"], slotSec: [0.25, 0.4], fixedSec: 3, hud: "any", transition: "cut", grade: "auto", anchor: "drop", comedy: true },
    { kind: "title", name: "Title", roles: ["hero"], slotSec: [4, 10], fixedBars: [2, 4], hud: "none", transition: "flash", grade: "auto", card: "title", anchor: "lastPhrase" },
  ],
};

export const THE_EXPERIENCE: Style = {
  id: "the-experience",
  name: "The Experience",
  description: "Long, slow walk-ins and establishing shots with heavy vignette and letterbox, a sketch moment, the title held for two bars.",
  builtIn: true,
  slowMo: [0.5, 0.8],
  letterbox: true,
  vignette: 0.6,
  ending: "cut",
  acts: [
    { kind: "bumper", name: "Bumper", roles: [], slotSec: [4, 4], fixedSec: 4, hud: "none", transition: "cut", grade: "neutral", card: "bumper" },
    { kind: "opening", name: "Arrival", roles: ["walkin", "establishing"], slotSec: [6, 10], share: 0.5, hud: "none", transition: "dissolve", grade: "auto", moodMatch: true, card: "location" },
    { kind: "sketch", name: "Sketch", roles: ["portrait"], slotSec: [2, 4], fixedBars: [1, 2], hud: "none", transition: "flash", grade: "mono" },
    { kind: "story", name: "Journey", roles: ["establishing", "walkin", "walkin"], slotSec: [6, 10], share: 0.5, hud: "none", transition: "dissolve", grade: "auto", moodMatch: true, card: "location" },
    { kind: "title", name: "Title", roles: ["hero"], slotSec: [4, 10], fixedBars: [2, 2], hud: "none", transition: "dip", grade: "auto", card: "title", anchor: "lastPhrase" },
    { kind: "endcard", name: "End card", roles: [], slotSec: [2, 4], fixedBars: [1, 2], hud: "none", transition: "cut", grade: "neutral", card: "end", optional: true },
  ],
};

export const BUILT_IN: readonly Style[] = [EPISODE_OPEN, THE_BRIEFING, THE_EXPERIENCE];
export const DEFAULT_STYLE = EPISODE_OPEN;
