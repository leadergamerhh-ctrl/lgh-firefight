/** Settings sections: their names and the words the search box finds them by (kept apart from the dialog so tests can read it). */
import type { SettingsTab } from "../../state/store";

/** Every section, its name and the words a search finds it by. */
export const NAV: { id: SettingsTab; name: string; words: string }[] = [
  { id: "workspaces", name: "Workspaces", words: "layout panels alt bin inspector timeline height swipe callout big" },
  { id: "app", name: "Look & sound", words: "accent colour color theme interface size scale font transcript thumbnails pictures clip text intro sounds volume motion contrast hints" },
  { id: "tags", name: "Tags & labels", words: "tag tags label labels rename recolour colour fight talk quiet downtime dead air unsure keys shift" },
  { id: "analysis", name: "Analysis", words: "sensitivity threshold merge join fight tail detection quiet loud" },
  { id: "detection", name: "Detection presets", words: "preset game fortnite warzone valorant obs layout import export" },
  { id: "callout", name: "Callout", words: "words transcript speech model clean up filler um uh pauses captions preset" },
  { id: "swipe", name: "Swipe review", words: "swipe up down left right direction arrows keep cut later star tag card size speed deck order autoplay words" },
  { id: "tracks", name: "Tracks", words: "track template sync lock role colours colors obs layouts music sfx voiceover" },
  { id: "exports", name: "Export presets", words: "export preset premiere xml edl csv srt txt mp4 folder name pattern ctrl shift e render quality stereo mono" },
  { id: "keys", name: "Keyboard", words: "keys shortcuts keymap hotkeys bind import export" },
  { id: "defaults", name: "Defaults", words: "autosave backups target length transcribe new project analyse analyze automatically auto" },
  { id: "cache", name: "Storage", words: "cache storage disk space clear limit folder" },
  { id: "backup", name: "Backup & move", words: "backup move export import settings file another pc" },
  { id: "sfx", name: "SFX Board", words: "sfx sound effects library folder swipe picks cards moment strict palette words big learning drag anywhere lane snap pin preview moment" },
  { id: "music", name: "Music Board", words: "music songs library folder mood vibe elim eliminations kills sync drop tight natural soft ducking voice licence credit swipe cards bpm tempo tap learning" },
  { id: "cinematic", name: "Cinematic Open", words: "cinematic intro open music shots" },
  { id: "updates", name: "Updates", words: "update version check install" },
];

/** The sections a search finds (every word must appear in the name or the section's words). */
export function matchesSearch(q: string): { id: SettingsTab; name: string }[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return NAV.filter((n) => words.every((w) => `${n.name} ${n.words}`.toLowerCase().includes(w)));
}

