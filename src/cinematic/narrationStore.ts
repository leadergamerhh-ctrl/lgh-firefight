/**
 * Narration's app state (§B5): the voiceover's words once Callout's speech job has heard them, and the captions the
 * intro shows (derived, never stored: only Hayden's fixes and typed captions live in the version).
 */
import { useEffect, useMemo } from "react";
import { create } from "zustand";
import { backend } from "../backend";
import { allWords, type Word } from "../callout/types";
import { useCallout } from "../state/callout";
import { toast, useApp } from "../state/store";
import { captionsOf, narrationWords, type Caption } from "./captions";
import { setNarration } from "./commands";
import { waitJob } from "./effects";
import { activeOf } from "./intro";
import type { IntroVersion } from "./types";

interface NarrState {
  vo: Record<string, Word[]>;
  /** The voiceover being read / transcribed (its file name), or null. */
  busy: string | null;
  problem: string | null;
}
export const useNarration = create<NarrState>(() => ({ vo: {}, busy: null, problem: null }));

export async function loadVoiceoverWords(key: string): Promise<boolean> {
  const cin = backend.cinematic;
  if (!cin || useNarration.getState().vo[key]) return !!useNarration.getState().vo[key];
  const words = await cin.voiceoverWords(key).catch(() => null);
  if (!words) return false;
  useNarration.setState((s) => ({ vo: { ...s.vo, [key]: words } }));
  return true;
}

/** Add voiceover file: pick it, read it in place, transcribe it with Callout's engine, place it at the intro's start. */
export async function addVoiceover() {
  const cin = backend.cinematic;
  if (!cin) return;
  const path = await cin.pickVoiceover();
  if (!path) return;
  const name = path.split(/[\\/]/).pop() ?? path;
  useNarration.setState({ busy: name, problem: null });
  try {
    const { file, job } = await cin.voiceover(path);
    setNarration((n) => ({ ...n, voiceover: { ...file, atMs: n.voiceover?.atMs ?? 0 }, captions: n.captions ?? { on: true, preset: "briefing" } }), "Intro: voiceover added");
    if (job) {
      useApp.setState({ jobsOpen: true });
      const r = await waitJob(job, 60 * 60_000);
      if (r !== true) throw new Error(`The words couldn't be found (${r}). Captions are off; you can still type them yourself.`);
    }
    if (!(await loadVoiceoverWords(file.key))) throw new Error("No words were found in the voiceover. You can still type captions yourself.");
    toast(`Captions are ready from ${name}.`, "good");
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    useNarration.setState({ problem: msg });
    setNarration((n) => (n.voiceover && !useNarration.getState().vo[n.voiceover.key] ? { ...n, captions: { ...(n.captions ?? { preset: "briefing" }), on: false } } : n), "Intro: captions off");
  } finally {
    useNarration.setState({ busy: null });
  }
}

/** A version's captions from the words loaded now (export paths; the UI uses `useIntroCaptions`). */
export function captionsFor(v: IntroVersion | null | undefined, vo = useNarration.getState().vo, transcripts = useCallout.getState().transcripts): Caption[] {
  const n = v?.narration;
  const len = v?.built?.lengthMs ?? 0;
  if (!n || !len) return [];
  const byKey = new Map<string, Word[]>();
  const commentary = (k: string) => byKey.get(k) ?? byKey.set(k, allWords(transcripts[k])).get(k)!;
  return captionsOf(n, narrationWords(n, n.voiceover ? (vo[n.voiceover.key] ?? null) : null, commentary, len));
}

/** The active intro's captions (derived from the words and Hayden's fixes). */
export function useIntroCaptions(): Caption[] {
  const p = useApp((s) => s.h?.present ?? null);
  const vo = useNarration((s) => s.vo);
  const transcripts = useCallout((s) => s.transcripts);
  const v = activeOf(p);
  const key = v?.narration?.voiceover?.key;
  useEffect(() => {
    if (key) void loadVoiceoverWords(key);
  }, [key]);
  return useMemo(() => captionsFor(v, vo, transcripts), [v, vo, transcripts]);
}
