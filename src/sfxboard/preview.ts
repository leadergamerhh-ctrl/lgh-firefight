/**
 * Plays one library sound at a time (Settings table, panel "sound alone"). Read straight from Hayden's folder
 * through the app's read-only local server; nothing is copied or converted.
 */
import { create } from "zustand";
import { backend } from "../backend";

export const usePreview = create<{ playing: string | null; broken: string[] }>(() => ({ playing: null, broken: [] }));

let el: HTMLAudioElement | null = null;
let ctx: AudioContext | null = null;
let gain: GainNode | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
/** The sound loading now (for the error handler). */
let current: string | null = null;

const dbToGain = (db: number) => Math.pow(10, db / 20);

function chain(): HTMLAudioElement {
  if (el) return el;
  el = new Audio();
  el.preload = "auto";
  try {
    ctx = new AudioContext();
    gain = ctx.createGain();
    ctx.createMediaElementSource(el).connect(gain).connect(ctx.destination);
  } catch {
    ctx = null;
    gain = null;
  }
  el.addEventListener("ended", () => stopPreview());
  // The file is missing or can't be decoded: remember it for this session (Swipe Picks swaps it out).
  el.addEventListener("error", () => {
    const id = current;
    if (!id || !el?.getAttribute("src")) return;
    stopPreview();
    const b = usePreview.getState().broken;
    if (!b.includes(id)) usePreview.setState({ broken: [...b, id] });
  });
  return el;
}

/** Plays `id` from `startMs` at `gainDb` (up to `maxMs`), stopping whatever was playing. */
export function previewSound(id: string, opts: { startMs?: number; gainDb?: number; maxMs?: number } = {}): void {
  const b = backend.sfx;
  if (!b) return;
  stopPreview();
  const a = chain();
  current = id;
  a.src = b.soundUrl(id);
  const g = dbToGain(opts.gainDb ?? 0);
  if (gain) gain.gain.value = g;
  else a.volume = Math.min(1, g);
  void ctx?.resume().catch(() => {});
  const start = () => {
    try {
      a.currentTime = (opts.startMs ?? 0) / 1000;
    } catch {
      /* not seekable yet */
    }
    void a.play().catch(() => usePreview.setState({ playing: null }));
  };
  if (a.readyState >= 1) start();
  else a.addEventListener("loadedmetadata", start, { once: true });
  usePreview.setState({ playing: id });
  if (opts.maxMs) timer = setTimeout(stopPreview, opts.maxMs);
}

export function stopPreview(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  current = null;
  if (el) {
    el.pause();
    el.removeAttribute("src");
  }
  if (usePreview.getState().playing !== null) usePreview.setState({ playing: null });
}

export function togglePreview(id: string, opts?: Parameters<typeof previewSound>[1]) {
  if (usePreview.getState().playing === id) stopPreview();
  else previewSound(id, opts);
}
