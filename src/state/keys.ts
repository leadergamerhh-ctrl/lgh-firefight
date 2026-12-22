/**
 * The keymap (§6): Premiere-style defaults, rebindable, with conflict detection and Reset. A binding is a string like
 * "Ctrl+Shift+Z", "Alt+ArrowLeft", "Space", "`". Matching uses KeyboardEvent.key (layout-aware), with Shift folded in.
 */
export type Action =
  | "play" | "reverse" | "pause" | "forward" | "frameBack" | "frameFwd" | "frameBack10" | "frameFwd10" | "prevEdit" | "nextEdit"
  | "markIn" | "markOut" | "markClip" | "clearInOut" | "addEdit" | "toolSelect" | "toolRazor" | "rippleTrimStart" | "rippleTrimEnd"
  | "lift" | "rippleDelete" | "moveLeft" | "moveRight" | "nudgeLeft" | "nudgeRight" | "selectAll" | "deselectAll"
  | "zoomIn" | "zoomOut" | "zoomFit" | "marker" | "undo" | "redo" | "save" | "palette"
  | "nextSuggestion" | "prevSuggestion" | "nextAuto" | "accept" | "reject" | "keepLock" | "trimAction" | "fightReel" | "swipe"
  | "tag1" | "tag2" | "tag3" | "tag4" | "tag5" | "tag6" | "tag7" | "tag8" | "insert" | "overwrite" | "snapping" | "maximise" | "help"
  | "newBin" | "rename" | "import" | "export" | "autoRoughCut" | "newProject" | "openProject" | "saveAs"
  | "callout" | "cleanUp" | "restoreWords" | "addTrack" | "moveUp" | "moveDown" | "importAudio" | "sfxSuggest" | "sfxNext"
  | "cinematic" | "cineBuild" | "cineShuffle" | "cineShuffleSlot" | "cineLock" | "cinePlay"
  | "tag9" | "tag10" | "tag11" | "tag12" | "tag13" | "tag14" | "tag15" | "tag16" | "tag17" | "tag18"
  | "ws1" | "ws2" | "ws3" | "ws4" | "ws5" | "ws6" | "ws7" | "ws8" | "ws9" | "exportPreset"
  | "spCard1" | "spCard2" | "spCard3" | "spNextCard" | "spPrevCard" | "spRight" | "spLeft" | "spUp" | "spDown"
  | "spReroll" | "spDone" | "spReplay" | "spAlone" | "spEarlier" | "spLater" | "spEarlier10" | "spLater10" | "spLeave" | "spPlace" | "sfxEarlier10" | "sfxLater10" | "sfxPin"
  | "musicBoard" | "markElim" | "mbCard1" | "mbCard2" | "mbCard3" | "mbNextCard" | "mbPrevCard" | "mbRight" | "mbLeft" | "mbUp" | "mbDown"
  | "mbReroll" | "mbReplay" | "mbAlone" | "mbPrevSync" | "mbNextSync" | "mbDone" | "mbLeave";

export interface ActionInfo {
  name: string;
  group: "Playback" | "Editing" | "Timeline" | "Review" | "Tags" | "Callout" | "App" | "Cinematic Open" | "SFX Board · Swipe Picks" | "Music Board";
  keys: string[];
  /**
   * Keys that only work inside the Cinematic Open tab, or only while the Swipe Picks cards have focus (they may
   * reuse an editor key: they never clash with it).
   */
  scope?: KeyScope;
}

export type KeyScope = "cinematic" | "swipepicks" | "musicboard";

export type Workspace = "edit" | "cinematic";

/** Editor actions that still work inside the Cinematic Open tab (everything else there is the tab's own). */
const GLOBAL: readonly Action[] = ["undo", "redo", "save", "saveAs", "palette", "help", "export", "cinematic", "newProject", "openProject"];

export const ACTIONS: Record<Action, ActionInfo> = {
  play: { name: "Play / pause", group: "Playback", keys: ["Space"] },
  reverse: { name: "Play backwards (J, faster each press)", group: "Playback", keys: ["J"] },
  pause: { name: "Stop (K)", group: "Playback", keys: ["K"] },
  forward: { name: "Play forwards (L, faster each press)", group: "Playback", keys: ["L"] },
  frameBack: { name: "Back one frame", group: "Playback", keys: ["ArrowLeft"] },
  frameFwd: { name: "Forward one frame", group: "Playback", keys: ["ArrowRight"] },
  frameBack10: { name: "Back 10 frames", group: "Playback", keys: ["Shift+ArrowLeft"] },
  frameFwd10: { name: "Forward 10 frames", group: "Playback", keys: ["Shift+ArrowRight"] },
  prevEdit: { name: "Previous edit point", group: "Playback", keys: ["ArrowUp"] },
  nextEdit: { name: "Next edit point", group: "Playback", keys: ["ArrowDown"] },
  markIn: { name: "Mark in", group: "Editing", keys: ["I"] },
  markOut: { name: "Mark out", group: "Editing", keys: ["O"] },
  markClip: { name: "Mark the clip under the playhead", group: "Editing", keys: ["X"] },
  clearInOut: { name: "Clear in and out", group: "Editing", keys: ["Ctrl+Shift+X"] },
  addEdit: { name: "Add edit (split at playhead)", group: "Editing", keys: ["Ctrl+K"] },
  toolSelect: { name: "Selection tool", group: "Editing", keys: ["V"] },
  toolRazor: { name: "Razor tool", group: "Editing", keys: ["C"] },
  rippleTrimStart: { name: "Ripple trim start to playhead", group: "Editing", keys: ["Q"] },
  rippleTrimEnd: { name: "Ripple trim end to playhead", group: "Editing", keys: ["W"] },
  lift: { name: "Lift (leave a gap)", group: "Editing", keys: ["Delete"] },
  rippleDelete: { name: "Ripple delete", group: "Editing", keys: ["Shift+Delete"] },
  moveLeft: { name: "Move clip left", group: "Editing", keys: ["Alt+ArrowLeft"] },
  moveRight: { name: "Move clip right", group: "Editing", keys: ["Alt+ArrowRight"] },
  nudgeLeft: { name: "Nudge clip one frame left", group: "Editing", keys: ["Alt+,"] },
  nudgeRight: { name: "Nudge clip one frame right", group: "Editing", keys: ["Alt+."] },
  insert: { name: "Insert source clip at playhead (with a sound selected on the SFX lane: one frame earlier)", group: "Editing", keys: [","] },
  overwrite: { name: "Overwrite source clip at playhead (with a sound selected on the SFX lane: one frame later)", group: "Editing", keys: ["."] },
  selectAll: { name: "Select all", group: "Timeline", keys: ["Ctrl+A"] },
  deselectAll: { name: "Deselect all", group: "Timeline", keys: ["Ctrl+Shift+A"] },
  zoomIn: { name: "Zoom in", group: "Timeline", keys: ["="] },
  zoomOut: { name: "Zoom out", group: "Timeline", keys: ["-"] },
  zoomFit: { name: "Zoom to fit", group: "Timeline", keys: ["\\"] },
  marker: { name: "Add marker", group: "Timeline", keys: ["M"] },
  snapping: { name: "Snapping on/off", group: "Timeline", keys: ["S"] },
  nextSuggestion: { name: "Next suggestion", group: "Review", keys: ["Tab"] },
  prevSuggestion: { name: "Previous suggestion", group: "Review", keys: ["Shift+Tab"] },
  nextAuto: { name: "Next AUTO decision", group: "Review", keys: ["Ctrl+Tab"] },
  accept: { name: "Accept suggestion", group: "Review", keys: ["Enter"] },
  reject: { name: "Reject suggestion", group: "Review", keys: ["Backspace"] },
  keepLock: { name: "Keep and lock", group: "Review", keys: ["Ctrl+L"] },
  trimAction: { name: "Trim to the action", group: "Review", keys: ["T"] },
  fightReel: { name: "Fight reel (play only fights)", group: "Review", keys: ["F"] },
  swipe: { name: "Swipe review", group: "Review", keys: ["R"] },
  autoRoughCut: { name: "Auto rough cut…", group: "Review", keys: ["Ctrl+Shift+R"] },
  sfxSuggest: { name: "SFX Board: sound ideas for this clip", group: "Review", keys: ["G"] },
  sfxNext: { name: "SFX Board: next funny clip to decide", group: "Review", keys: ["Shift+G"] },
  tag1: { name: "Tag 1", group: "Tags", keys: ["1"] },
  tag2: { name: "Tag 2", group: "Tags", keys: ["2"] },
  tag3: { name: "Tag 3", group: "Tags", keys: ["3"] },
  tag4: { name: "Tag 4", group: "Tags", keys: ["4"] },
  tag5: { name: "Tag 5", group: "Tags", keys: ["5"] },
  tag6: { name: "Tag 6", group: "Tags", keys: ["6"] },
  tag7: { name: "Tag 7", group: "Tags", keys: ["7"] },
  tag8: { name: "Tag 8", group: "Tags", keys: ["8"] },
  tag9: { name: "Tag 9", group: "Tags", keys: ["9"] },
  tag10: { name: "Tag 10", group: "Tags", keys: ["Shift+1"] },
  tag11: { name: "Tag 11", group: "Tags", keys: ["Shift+2"] },
  tag12: { name: "Tag 12", group: "Tags", keys: ["Shift+3"] },
  tag13: { name: "Tag 13", group: "Tags", keys: ["Shift+4"] },
  tag14: { name: "Tag 14", group: "Tags", keys: ["Shift+5"] },
  tag15: { name: "Tag 15", group: "Tags", keys: ["Shift+6"] },
  tag16: { name: "Tag 16", group: "Tags", keys: ["Shift+7"] },
  tag17: { name: "Tag 17", group: "Tags", keys: ["Shift+8"] },
  tag18: { name: "Tag 18", group: "Tags", keys: ["Shift+9"] },
  undo: { name: "Undo", group: "App", keys: ["Ctrl+Z"] },
  redo: { name: "Redo", group: "App", keys: ["Ctrl+Shift+Z", "Ctrl+Y"] },
  save: { name: "Save", group: "App", keys: ["Ctrl+S"] },
  saveAs: { name: "Save as…", group: "App", keys: ["Ctrl+Shift+S"] },
  newProject: { name: "New project", group: "App", keys: ["Ctrl+Alt+N"] },
  openProject: { name: "Open project…", group: "App", keys: ["Ctrl+O"] },
  palette: { name: "Command palette", group: "App", keys: ["Ctrl+P"] },
  maximise: { name: "Maximise the panel under the mouse", group: "App", keys: ["`"] },
  help: { name: "Keyboard shortcuts", group: "App", keys: ["?"] },
  newBin: { name: "New bin", group: "App", keys: ["Ctrl+B"] },
  addTrack: { name: "Add an audio track (music, SFX, voiceover…)", group: "Timeline", keys: ["Ctrl+Shift+T"] },
  moveUp: { name: "Move the selected track or SFX lane up", group: "Timeline", keys: ["Alt+ArrowUp"] },
  moveDown: { name: "Move the selected track or SFX lane down", group: "Timeline", keys: ["Alt+ArrowDown"] },
  importAudio: { name: "Import audio (music, sound effects…)…", group: "App", keys: ["Ctrl+Alt+I"] },
  rename: { name: "Rename", group: "App", keys: ["F2"] },
  import: { name: "Add recordings…", group: "App", keys: ["Ctrl+I"] },
  export: { name: "Export…", group: "App", keys: ["Ctrl+E"] },
  exportPreset: { name: "Export with my default export preset", group: "App", keys: ["Ctrl+Shift+E"] },
  ws1: { name: "Workspace 1 (Editing)", group: "App", keys: ["Alt+1"] },
  ws2: { name: "Workspace 2 (Swipe)", group: "App", keys: ["Alt+2"] },
  ws3: { name: "Workspace 3 (Callout)", group: "App", keys: ["Alt+3"] },
  ws4: { name: "Workspace 4 (Big timeline)", group: "App", keys: ["Alt+4"] },
  ws5: { name: "Workspace 5", group: "App", keys: ["Alt+5"] },
  ws6: { name: "Workspace 6", group: "App", keys: ["Alt+6"] },
  ws7: { name: "Workspace 7", group: "App", keys: ["Alt+7"] },
  ws8: { name: "Workspace 8", group: "App", keys: ["Alt+8"] },
  ws9: { name: "Workspace 9", group: "App", keys: ["Alt+9"] },
  // Callout. Ctrl+E is already Export (kept as it was), so the panel toggles with Ctrl+T ("transcript").
  callout: { name: "Show / hide Callout (the words)", group: "Callout", keys: ["Ctrl+T"] },
  cleanUp: { name: "Clean up pauses and fillers…", group: "Callout", keys: ["Ctrl+Shift+C"] },
  restoreWords: { name: "Put back the removed words nearest the playhead", group: "Callout", keys: ["Alt+R"] },
  cinematic: { name: "Cinematic Open tab (and back to the edit)", group: "Cinematic Open", keys: ["Alt+O"] },
  cineBuild: { name: "Build the intro", group: "Cinematic Open", keys: ["B"], scope: "cinematic" },
  cineShuffle: { name: "Shuffle all (new shots everywhere except locked)", group: "Cinematic Open", keys: ["Shift+B"], scope: "cinematic" },
  cineShuffleSlot: { name: "Shuffle the selected slot", group: "Cinematic Open", keys: ["S"], scope: "cinematic" },
  cineLock: { name: "Lock / unlock the selected slot", group: "Cinematic Open", keys: ["L"], scope: "cinematic" },
  cinePlay: { name: "Play / pause the intro preview", group: "Cinematic Open", keys: ["Space"], scope: "cinematic" },
  // SFX Board · Swipe Picks: only while the cards have focus, so they never steal editor keys.
  spCard1: { name: "Pick card 1", group: "SFX Board · Swipe Picks", keys: ["1"], scope: "swipepicks" },
  spCard2: { name: "Pick card 2", group: "SFX Board · Swipe Picks", keys: ["2"], scope: "swipepicks" },
  spCard3: { name: "Pick card 3", group: "SFX Board · Swipe Picks", keys: ["3"], scope: "swipepicks" },
  spNextCard: { name: "Next card", group: "SFX Board · Swipe Picks", keys: ["Tab"], scope: "swipepicks" },
  spPrevCard: { name: "Previous card", group: "SFX Board · Swipe Picks", keys: ["Shift+Tab"], scope: "swipepicks" },
  spRight: { name: "Swipe the card right (Keep, unless you changed it)", group: "SFX Board · Swipe Picks", keys: ["ArrowRight"], scope: "swipepicks" },
  spLeft: { name: "Swipe the card left (Replace this one, unless you changed it)", group: "SFX Board · Swipe Picks", keys: ["ArrowLeft"], scope: "swipepicks" },
  spUp: { name: "Swipe the card up", group: "SFX Board · Swipe Picks", keys: ["ArrowUp"], scope: "swipepicks" },
  spDown: { name: "Swipe the card down", group: "SFX Board · Swipe Picks", keys: ["ArrowDown"], scope: "swipepicks" },
  spReroll: { name: "Re-roll every card that isn't kept", group: "SFX Board · Swipe Picks", keys: ["Shift+R"], scope: "swipepicks" },
  spDone: { name: "Done → next clip", group: "SFX Board · Swipe Picks", keys: ["Enter"], scope: "swipepicks" },
  spReplay: { name: "Hear the card in the clip again", group: "SFX Board · Swipe Picks", keys: ["P"], scope: "swipepicks" },
  spAlone: { name: "Hear the sound alone", group: "SFX Board · Swipe Picks", keys: ["Alt+P"], scope: "swipepicks" },
  spEarlier: { name: "Kept sound one frame earlier", group: "SFX Board · Swipe Picks", keys: [","], scope: "swipepicks" },
  spLater: { name: "Kept sound one frame later", group: "SFX Board · Swipe Picks", keys: ["."], scope: "swipepicks" },
  spEarlier10: { name: "Kept sound 10 frames earlier", group: "SFX Board · Swipe Picks", keys: ["<"], scope: "swipepicks" },
  spLater10: { name: "Kept sound 10 frames later", group: "SFX Board · Swipe Picks", keys: [">"], scope: "swipepicks" },
  spLeave: { name: "Leave the cards (everything stays as it is)", group: "SFX Board · Swipe Picks", keys: ["Escape"], scope: "swipepicks" },
  spPlace: { name: "Put the card's sound on the playhead", group: "SFX Board · Swipe Picks", keys: ["Shift+Enter"], scope: "swipepicks" },
  sfxPin: { name: "Pick sounds for this spot (pin at the playhead)", group: "Timeline", keys: ["Ctrl+G"] },
  sfxEarlier10: { name: "Selected sound on the SFX lane 10 frames earlier", group: "Timeline", keys: ["<"] },
  sfxLater10: { name: "Selected sound on the SFX lane 10 frames later", group: "Timeline", keys: [">"] },
  musicBoard: { name: "Music Board: pick music for the selected clips", group: "Music Board", keys: ["Shift+B"] },
  markElim: { name: "Mark elim at the playhead", group: "Music Board", keys: ["E"] },
  // Music Board · Swipe Picks: only while the cards have focus.
  mbCard1: { name: "Pick song card 1", group: "Music Board", keys: ["1"], scope: "musicboard" },
  mbCard2: { name: "Pick song card 2", group: "Music Board", keys: ["2"], scope: "musicboard" },
  mbCard3: { name: "Pick song card 3", group: "Music Board", keys: ["3"], scope: "musicboard" },
  mbNextCard: { name: "Next song card", group: "Music Board", keys: ["Tab"], scope: "musicboard" },
  mbPrevCard: { name: "Previous song card", group: "Music Board", keys: ["Shift+Tab"], scope: "musicboard" },
  mbRight: { name: "Swipe the song card right (Keep, unless you changed it)", group: "Music Board", keys: ["ArrowRight"], scope: "musicboard" },
  mbLeft: { name: "Swipe the song card left (Replace this one, unless you changed it)", group: "Music Board", keys: ["ArrowLeft"], scope: "musicboard" },
  mbUp: { name: "Swipe the song card up", group: "Music Board", keys: ["ArrowUp"], scope: "musicboard" },
  mbDown: { name: "Swipe the song card down", group: "Music Board", keys: ["ArrowDown"], scope: "musicboard" },
  mbReroll: { name: "Re-roll every song card that isn't kept", group: "Music Board", keys: ["Shift+R"], scope: "musicboard" },
  mbReplay: { name: "Hear the song in the clip again", group: "Music Board", keys: ["P"], scope: "musicboard" },
  mbAlone: { name: "Hear the song alone", group: "Music Board", keys: ["Alt+P"], scope: "musicboard" },
  mbPrevSync: { name: "Previous way to line the song up", group: "Music Board", keys: ["["], scope: "musicboard" },
  mbNextSync: { name: "Next way to line the song up", group: "Music Board", keys: ["]"], scope: "musicboard" },
  mbDone: { name: "Done → next fight without music", group: "Music Board", keys: ["Enter"], scope: "musicboard" },
  mbLeave: { name: "Leave the song cards (everything stays as it is)", group: "Music Board", keys: ["Escape"], scope: "musicboard" },
};

export type Keymap = Record<Action, string[]>;

export const defaultKeymap = (): Keymap => Object.fromEntries(Object.entries(ACTIONS).map(([a, i]) => [a, [...i.keys]])) as Keymap;

const KEY_NAMES: Record<string, string> = { " ": "Space", Spacebar: "Space", Esc: "Escape", Del: "Delete", Left: "ArrowLeft", Right: "ArrowRight", Up: "ArrowUp", Down: "ArrowDown" };

/** The binding string for a keyboard event ("Ctrl+Shift+Z"). Shift is implied by characters like "?". */
export function comboOf(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "code">): string {
  let k = KEY_NAMES[e.key] ?? e.key;
  // Alt+, / Alt+. on some layouts produce other characters: fall back to the physical key.
  if (e.altKey && e.code === "Comma") k = ",";
  if (e.altKey && e.code === "Period") k = ".";
  if (e.code === "Backquote") k = "`";
  // Shift+1…9 (tags 10–18) and Alt+1…9 (workspaces): the digit, whatever character the layout puts on it ("!", "\"", "§"…).
  if ((e.shiftKey || e.altKey) && !e.ctrlKey && !e.metaKey && /^Digit[0-9]$/.test(e.code)) k = e.code.slice(5);
  if (k.length === 1) k = k.toUpperCase();
  const printable = k.length === 1 && !/[A-Z0-9]/.test(k);
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey && !printable) parts.push("Shift");
  parts.push(k);
  return parts.join("+");
}

const scopeOf = (a: Action) => ACTIONS[a]?.scope ?? "edit";

/**
 * The action for a key in a workspace. In the editor, the Cinematic Open tab's own keys never fire; inside the tab,
 * its keys come first and only the app-wide editor actions (undo, save, help…) still work, so nothing typed there
 * can change the main timeline.
 */
export function matchAction(km: Keymap, combo: string, ws: Workspace | "swipepicks" | "musicboard" = "edit"): Action | null {
  const hits = (Object.entries(km) as [Action, string[]][]).filter(([, ks]) => ks.includes(combo)).map(([a]) => a);
  if (ws === "edit") return hits.find((a) => scopeOf(a) === "edit") ?? null;
  // The Swipe Picks cards: only their own keys (Ctrl+Z, Ctrl+S… fall through to the editor as usual).
  if (ws === "swipepicks" || ws === "musicboard") return hits.find((a) => scopeOf(a) === ws) ?? null;
  return hits.find((a) => scopeOf(a) === "cinematic") ?? hits.find((a) => GLOBAL.includes(a)) ?? null;
}

/**
 * Other actions already using `combo` in the same place (the editor, or the Cinematic Open tab): the scope of
 * `except` when given, else of the first action bound to it. A tab key that reuses an editor key is not a conflict.
 */
export function conflicts(km: Keymap, combo: string, except?: Action): Action[] {
  const bound = (Object.entries(km) as [Action, string[]][]).filter(([, ks]) => ks.includes(combo)).map(([a]) => a);
  const scope = except ? scopeOf(except) : bound[0] ? scopeOf(bound[0]) : "edit";
  // App-wide actions are live in both places, so they clash with keys of either scope.
  const clashes = (a: Action) => scopeOf(a) === scope || (scope !== "edit" && GLOBAL.includes(a)) || (except !== undefined && GLOBAL.includes(except));
  return bound.filter((a) => a !== except && clashes(a));
}

export function mergeKeymap(saved?: Record<string, string[]>): Keymap {
  const km = defaultKeymap();
  if (saved) for (const [a, ks] of Object.entries(saved)) if (a in km && Array.isArray(ks)) km[a as Action] = ks.filter((k) => typeof k === "string");
  return km;
}

/** Keys that only work while the Swipe Picks cards have focus: not offered in the command palette. */
export const panelOnly = (a: Action) => scopeOf(a) === "swipepicks" || scopeOf(a) === "musicboard";

/** The key that quick tag slot n (1–18) is on right now, as shown on screen ("" when unbound). */
export const tagKeyText = (km: Keymap, n: number | null) => (n === null ? "" : prettyKey(km[`tag${n}` as Action]?.[0] ?? "").replace("Shift+", "⇧"));

export const prettyKey = (k: string) => k.replace("ArrowLeft", "←").replace("ArrowRight", "→").replace("ArrowUp", "↑").replace("ArrowDown", "↓").replace("Delete", "Del").replace("Backspace", "⌫").replace("Escape", "Esc");
