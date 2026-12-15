/**
 * Data palettes: colours Hayden picks for tags, tracks and markers. They are saved in project files and some reach
 * Premiere exports, so their values never change with the theme (exports stay byte-identical). They live here only
 * so that every colour in the code sits under src/theme/.
 */
export const TAG_DEFAULTS = {
  select: "#f5c451",
  funny: "#22d3ee",
  clutch: "#ff5a1f",
  fail: "#ff3b4a",
  cinematic: "#a28dff",
  hook: "#4ade80",
  ending: "#f472b6",
  maybe: "#9a98a8",
  emotional: "#38bdf8",
} as const;

export const TAG_COLOURS = ["#f5c451", "#22d3ee", "#ff5a1f", "#ff3b4a", "#a28dff", "#4ade80", "#f472b6", "#9a98a8", "#38bdf8", "#facc15", "#fb923c", "#c084fc"];

export const ROLE_COLOURS = { game: "#ff5a1f", mic: "#22d3ee", party: "#f472b6", mix: "#f5c451", music: "#4ade80", other: "#9a98a8", ignore: "#9a98a8" } as const;

export const FREE_TRACK_COLOURS = { music: "#4ade80", sfx: "#a28dff", voiceover: "#22d3ee", extra: "#9a98a8" } as const;

export const TRACK_SWATCHES = ["#ff5a1f", "#f5c451", "#4ade80", "#22d3ee", "#a28dff", "#f472b6", "#ff3b4a", "#9a98a8", "#60a5fa", "#fb923c"];

/** Default marker colour (in projects and the Premiere XML). */
export const MARKER_DEFAULT = "#f5c451";
/** Fallback for a track or tag with no colour. */
export const NEUTRAL = "#9a98a8";
export const NO_TAG = "#3a3a48";
