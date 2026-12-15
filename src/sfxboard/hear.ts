/**
 * "Hear approved sounds while the timeline plays" (Settings → SFX Board, on by default): plays each approved
 * sound when the playhead crosses its start at normal speed. Playback only; nothing is placed or rendered.
 */
import { backend } from "../backend";
import { useApp } from "../state/store";
import { usePlay } from "../state/playhead";
import { approvedPlaced } from "./engine/board";
import { placeStartMs } from "./engine/suggest";
import { sfxPrefs, useSfx } from "./store";

const pool: HTMLAudioElement[] = [];
let last = -1;
let started = false;

function voice(): HTMLAudioElement {
  const free = pool.find((a) => a.paused || a.ended);
  if (free) return free;
  const a = new Audio();
  if (pool.length < 6) pool.push(a);
  return a;
}

function stopAll() {
  for (const a of pool) a.pause();
}

export function startHearing() {
  if (started || !backend.sfx) return;
  started = true;
  usePlay.subscribe((s, prev) => {
    if (!s.playing || s.rate !== 1 || s.scrubbing) {
      if (prev.playing && !s.playing) stopAll();
      last = -1;
      return;
    }
    const from = last < 0 ? s.frame - 1 : last;
    last = s.frame;
    if (s.frame <= from || s.frame - from > 30 || !sfxPrefs().hearApproved) return;
    const p = useApp.getState().h?.present;
    if (!p?.sfx?.cues.length) return;
    const fps = p.seq.fps[0] / p.seq.fps[1];
    const byHash = useSfx.getState().byHash;
    for (const { cue, at } of approvedPlaced(p)) {
      const snd = cue.soundHash ? byHash.get(cue.soundHash) : undefined;
      if (!snd || snd.offline) continue;
      const startF = (placeStartMs(at.seqMs, snd) / 1000) * fps;
      if (startF > from && startF <= s.frame) {
        const a = voice();
        a.src = backend.sfx!.soundUrl(snd.id);
        a.volume = Math.min(1, Math.pow(10, cue.gainDb / 20));
        try {
          a.currentTime = cue.soundStartMs / 1000;
        } catch {
          /* not loaded yet */
        }
        void a.play().catch(() => {});
      }
    }
  });
}
