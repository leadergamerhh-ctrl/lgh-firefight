/** UI sounds (Settings → Look → UI sounds), made live with Web Audio. */
import { play, type Sfx } from "../swipe/sfx";
import { useApp } from "../state/store";

export function sfx(kind: Sfx) {
  const p = useApp.getState().prefs;
  if (p.sfx) play(kind, p.sfxVolume * 0.6);
}
