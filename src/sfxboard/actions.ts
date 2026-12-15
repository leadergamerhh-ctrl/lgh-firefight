/**
 * SFX Board actions on the open project: each of Hayden's decisions is one undo step and one log line, and teaches
 * the taste model. Nothing here is ever called without his click or key press.
 */
import { CATEGORY_NAME, REJECT_REASON, type Category, type RejectReason } from "./types";
import { edit, project, toast, useApp } from "../state/store";
import { useCallout } from "../state/callout";
import { findClip } from "../edit/ops";
import type { Clip, Project } from "../edit/model";
import { clock } from "./engine/cues";
import { anchor, sfxOf } from "./engine/board";
import { fx } from "../ui/fx";
import * as d from "./engine/decide";
import { ideasFor, type ClipIdeas, type IdeaCtx } from "./engine/ideas";
import type { Idea } from "./engine/suggest";
import { rememberDecision, sfxPrefs, useSfx } from "./store";
import { familyOf } from "./library/autoTag";

const log = (p: Project, what: string): Project => ({ ...p, log: [...p.log.slice(-999), { at: Date.now(), what }] });

/** What the engine needs from the app right now. */
export function ideaCtx(): IdeaCtx {
  const s = useSfx.getState();
  const media = useApp.getState().media;
  const transcripts = useCallout.getState().transcripts;
  return {
    sounds: s.sounds,
    prefs: sfxPrefs(),
    taste: s.taste,
    safety: (k) => media[k]?.safety,
    words: (k) => (transcripts[k]?.tracks ?? []).flatMap((t) => t.words),
  };
}

let memo: { p: Project; clipId: string; sounds: unknown; taste: unknown; settings: unknown; media: unknown; tr: unknown; key: string; r: ClipIdeas } | null = null;
/** Ideas for a clip, recomputed only when something they depend on changed (stable object for React). */
export function ideasNow(p: Project, clip: Clip, opts: { categories?: Category[]; except?: string } = {}): ClipIdeas {
  const s = useSfx.getState();
  const settings = useApp.getState().settings.sfxBoard;
  const media = useApp.getState().media[clip.mediaKey]?.safety;
  const tr = useCallout.getState().transcripts[clip.mediaKey];
  const key = `${opts.categories?.join(",") ?? ""}|${opts.except ?? ""}`;
  if (memo && memo.p === p && memo.clipId === clip.id && memo.sounds === s.sounds && memo.taste === s.taste && memo.settings === settings && memo.media === media && memo.tr === tr && memo.key === key) return memo.r;
  const r = ideasFor(p, clip, ideaCtx(), opts);
  memo = { p, clipId: clip.id, sounds: s.sounds, taste: s.taste, settings, media, tr, key, r };
  return r;
}

const teach = (idea: Idea, status: "approved" | "rejected", reason?: RejectReason) =>
  rememberDecision({ hash: idea.sound.hash, family: idea.sound.family, category: idea.sound.category, momentType: idea.cue.type, status, reason });

export function approveIdea(clipId: string, idea: Idea): boolean {
  const c = findClip(project(), clipId);
  if (!c) return false;
  try {
    const ok = edit((p) => log(d.approve(p, c, idea), `SFX Board: approved "${idea.sound.name}" at ${clock(idea.cue.srcMs)} (${CATEGORY_NAME[idea.sound.category]})`), `Approve sound "${idea.sound.name}"`);
    if (ok) {
      teach(idea, "approved");
      // The eclipse "ping" on the new diamond (skipped with Reduce motion by the timeline).
      const now = project();
      const q = sfxOf(now).cues[sfxOf(now).cues.length - 1];
      const at = q ? anchor(now, q.mediaKey, q.srcF) : null;
      if (at) fx({ kind: "ping", frame: at.seqF, at: performance.now() });
    }
    return ok;
  } catch (e) {
    if (e instanceof d.GuardedError) toast("This clip is protected (Cinematic or Emotional). Allow comedy sounds on it first.", "warn");
    return false;
  }
}

export function rejectIdea(clipId: string, idea: Idea, reason: RejectReason) {
  const c = findClip(project(), clipId);
  if (!c) return;
  if (edit((p) => log(d.reject(p, c, idea, reason), `SFX Board: rejected "${idea.sound.name}" (${REJECT_REASON[reason]})`), `Reject sound "${idea.sound.name}"`)) teach(idea, "rejected", reason);
}

export function leaveClean(clipId: string) {
  const c = findClip(project(), clipId);
  if (!c) return;
  if (edit((p) => log(d.leaveClean(p, c), "SFX Board: left a clip clean"), "Leave it clean")) rememberDecision({ hash: null, family: null, category: null, momentType: "manual", status: "clean" });
}

export function undecide(cueId: string) {
  const q = sfxOf(project()).cues.find((x) => x.id === cueId);
  if (!q) return;
  edit((p) => log(d.undecide(p, cueId), `SFX Board: took back the decision on ${q.soundName ? `"${q.soundName}"` : "leaving a clip clean"}`), "Take back sound decision");
}

export function nudgeCue(cueId: string, frames: number) {
  edit((p) => d.nudge(p, cueId, frames), "Nudge sound");
}

export function setCueGain(cueId: string, db: number) {
  edit((p) => d.setGain(p, cueId, db), "Sound level");
}

export function allowComedy(clipId: string, on: boolean) {
  edit((p) => log(d.allowComedy(p, clipId, on), on ? "SFX Board: allowed comedy sounds on a protected clip" : "SFX Board: stopped comedy sounds on a protected clip"), on ? "Allow comedy sounds here" : "No comedy sounds here");
}

/** Remember the export choices for this project. */
export function setExportChoice(patch: { exportTrack?: boolean; exportIdeas?: boolean }) {
  edit((p) => d.setSfxProject(p, patch), "SFX export choice");
}

export const familyOfCue = (name: string | null) => familyOf(name ?? "");
