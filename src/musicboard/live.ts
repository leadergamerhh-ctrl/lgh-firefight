/** Music Board's settings on the open app (stable object while they don't change). */
import { saveSettings, useApp } from "../state/store";
import { musicPrefsOf, type MusicPrefs } from "./prefs";

let memo: { raw: unknown; v: MusicPrefs } | null = null;
export function musicPrefs(): MusicPrefs {
  const raw = useApp.getState().settings.musicBoard;
  if (!memo || memo.raw !== raw) memo = { raw, v: musicPrefsOf(raw) };
  return memo.v;
}
export function useMusicPrefs(): MusicPrefs {
  useApp((s) => s.settings.musicBoard);
  return musicPrefs();
}
export const setMusicPrefs = (patch: Partial<MusicPrefs>) => void saveSettings({ musicBoard: { ...musicPrefs(), ...patch } });
