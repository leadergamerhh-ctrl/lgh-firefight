/**
 * Shot list (§B8): what to film in Replay Mode for a style and length, and how many matching shots the project
 * already has (from the shot finder). Pure; derived from the style's act/role requirements × the target length.
 */
import { assemble } from "./assemble";
import { gridOf } from "./music";
import { silentAnalysis } from "./intro";
import type { Style } from "./styles";
import { ROLE_NAME, type Candidate, type Role } from "./types";

export interface ShotItem {
  role: Role;
  title: string;
  how: string;
  /** How many the intro needs (slots of this role in HUD-free acts). */
  need: number;
  /** How many strong HUD-free matches the project already has. */
  found: number;
}

const HOW: Record<Role, string> = {
  establishing: "Landmark establishing shots: the place from a distance, slow pan or still, 6 s each",
  walkin: "Walk-in: camera low behind you, you walk toward a landmark, 8 s, slow push",
  portrait: "Portrait: face close-up, dark background, 5 s",
  detail: "Detail: a close look at an item, a sign or your hands, 3 s",
  overhead: "Overhead: straight down on you in a room, 4 s",
  action: "Action: the fight itself (gameplay with the HUD is fine here)",
  reaction: "Reaction: your big moment, with your voice on the mic",
  hero: "Hero: you posing in front of the place the video is about, 8 s, still or slow push",
  backplate: "Backplate: a dark, calm wide shot for text to sit on, 6 s",
};

/** A strong match: HUD-free and clearly good for the role. */
export const STRONG = 0.5;

export function shotList(style: Style, targetMs: number, cands: readonly Candidate[]): ShotItem[] {
  // The intro's structure doesn't depend on the footage: build it with none to count the slots per role.
  const plan = assemble({ candidates: [], grid: gridOf(silentAnalysis(targetMs)), offsetMs: 0, style, targetMs, seed: 1 });
  const need = new Map<Role, number>();
  for (const s of plan.slots) {
    const spec = style.acts[s.act];
    if (!s.role || !spec || (spec.hud !== "none" && s.role !== "hero")) continue;
    need.set(s.role, (need.get(s.role) ?? 0) + 1);
  }
  // A silhouette is a portrait shot against the light: worth its own line when portraits are needed.
  const items: ShotItem[] = [];
  for (const [role, n] of [...need].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))) {
    const found = cands.filter((c) => c.hud === "none" && c.roles[role] >= STRONG).length;
    items.push({ role, title: ROLE_NAME[role], how: HOW[role], need: n, found });
  }
  if (need.has("portrait")) {
    const found = cands.filter((c) => c.hud === "none" && c.w.silhouette >= 0.5).length;
    items.push({ role: "portrait", title: "Silhouette", how: "Silhouette: you against a bright sky or doorway, 4 s", need: 1, found });
  }
  return items;
}

export const REPLAY_TIPS = [
  "Record these in Replay Mode so there's no game HUD: look for the option to hide the HUD before you record.",
  "Use the free or drone camera and lower its speed for slow, smooth moves.",
  "Try depth of field to blur the background on portraits and details.",
  "Hold each shot a little longer than the list says: the intro trims to the beat.",
  "Menu names change between seasons, so check these in the game: they are general tips, not exact steps.",
];

export function shotListText(styleName: string, lengthS: number, items: readonly ShotItem[]): string {
  const lines = [`# Shot list: ${styleName}, ${lengthS} s`, "", ...items.map((i) => `- [${i.found >= i.need ? "x" : " "}] ${i.how} — need ${i.need}, ${i.found ? `${i.found} found` : "none yet"}`), "", "## Replay Mode tips", "", ...REPLAY_TIPS.map((t) => `- ${t}`), ""];
  return lines.join("\n");
}
