/**
 * Swipe Picks (2.5): what is going on at a clip's cue, from data the app already measured (tags, the cue finder's
 * moment, Callout words, voice activity, game loudness, fights, shot-like sounds). Then which "intent" that looks
 * like (Fail, Surprise, Hype…), each with the evidence it came from. Pure and deterministic; never guesses events.
 */
import { clock, FRAME_MS, onSpeech, TRIGGER_HINTS, voiceRuns, type ClipRange, type CueCandidate, type Features, type Word } from "./cues";
import { INTENT_NAME, SERIOUS_INTENTS, TAG_INTENT, type Intent, type IntentWords } from "./palette";

export interface ClipContext {
  /** Lower-case names of the clip's tags. */
  tagNames: string[];
  /** A protected tag (Emotional, Cinematic…) applies and Hayden hasn't allowed comedy on this clip. */
  guarded: boolean;
  guardName: string | null;
  /** A protected clip starts within 2 s of the cue on the timeline. */
  nearProtected: boolean;
  cue: CueCandidate;
  /** Callout words within ±3 s of the cue (recording ms). */
  words: Word[];
  transcribed: boolean;
  /** true: a ★ REACTION or a long burst of talking at the cue; false: nobody talking near it; null: unknown. */
  loud: boolean | null;
  /** A fight ends within 3 s before the cue (ms before the cue), or null. */
  fightEndedMsAgo: number | null;
  /** A shot-like sound within 0.6 s of the cue. */
  hitNear: boolean;
  /** Free time after the cue before the next spoken word or the clip end (ms). */
  gapMs: number;
  /** From the cue to the clip's end (ms). */
  remainingMs: number;
  clipMs: number;
  /** Game short-term loudness at the cue (dBFS), when measured. */
  gameDb: number | null;
  /** Nobody talks within 1 s after the cue. */
  quietAfter: boolean;
  /** The analysis isn't ready: the moment is a rough guess. */
  rough: boolean;
}

const near = (ms: number, a: number, b: number) => ms >= a && ms <= b;

/** The context at one cue. `f` null = no analysis yet (only tags count then). */
export function buildContext(f: Features | null, r: ClipRange, cue: CueCandidate, o: { tagNames: string[]; guarded: boolean; guardName: string | null; nearProtected: boolean }): ClipContext {
  const t = cue.srcMs;
  const words = f ? f.words.filter((w) => w.endMs >= t - 3000 && w.startMs <= t + 3000) : [];
  let loud: boolean | null = null;
  let fightEndedMsAgo: number | null = null;
  let hitNear = false;
  let gapMs = r.outMs - t;
  let gameDb: number | null = null;
  let quietAfter = true;
  if (f) {
    const runs = voiceRuns(f.voice, Math.max(r.inMs, t - 3000), Math.min(r.outMs, t + 3000));
    const touching = runs.filter(([a, b]) => b >= t - 700 && a <= t + 700);
    const longest = touching.reduce((m, [a, b]) => Math.max(m, b - a), 0);
    const reaction = f.reactions.some(([a, b]) => near(t, a - 700, b + 700));
    loud = reaction || longest >= 1200 ? true : touching.length ? null : false;
    for (const [, fe] of f.fights) if (fe <= t && t - fe <= 3000) fightEndedMsAgo = Math.min(fightEndedMsAgo ?? Infinity, t - fe);
    hitNear = f.hitTimes.some((h) => Math.abs(h - t) <= 600);
    const nextWord = f.words.find((w) => w.startMs > t);
    const nextRun = runs.find(([a]) => a > t);
    const nextTalk = Math.min(nextWord?.startMs ?? Infinity, nextRun?.[0] ?? Infinity, r.outMs);
    gapMs = Math.max(0, nextTalk - t);
    quietAfter = !runs.some(([a, b]) => b > t && a < t + 1000) && !words.some((w) => w.endMs > t && w.startMs < t + 1000);
    if (f.gameSt) {
      const i = Math.floor(t / FRAME_MS);
      const v = f.gameSt[i];
      gameDb = v !== undefined && Number.isFinite(v) ? v : null;
    }
    if (onSpeech(f, t)) quietAfter = false;
  }
  return {
    tagNames: o.tagNames.map((x) => x.trim().toLowerCase()),
    guarded: o.guarded,
    guardName: o.guardName,
    nearProtected: o.nearProtected,
    cue,
    words,
    transcribed: !!f && f.words.length > 0,
    loud,
    fightEndedMsAgo,
    hitNear,
    gapMs,
    remainingMs: Math.max(0, r.outMs - t),
    clipMs: r.outMs - r.inMs,
    gameDb,
    quietAfter,
    rough: !f || !!cue.rough,
  };
}

export interface RankedIntent {
  intent: Intent;
  /** 0–1. */
  conf: number;
  /** Plain-English facts it came from ("you say "oh no" at 0:12.4"). */
  evidence: string[];
  /** Words he said that matched (for matching sound names and tags). */
  said: string[];
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z' ]/g, "").trim();

/** Phrases (one or two words) from `lists` said near the cue, in order, each with its time. */
export function saidPhrases(words: Word[], lists: IntentWords): { phrase: string; intent: Intent; atMs: number }[] {
  const out: { phrase: string; intent: Intent; atMs: number }[] = [];
  const all = (Object.entries(lists) as [Intent, string[]][]).flatMap(([intent, ws]) => ws.map((w) => ({ w: norm(w), intent }))).filter((x) => x.w);
  for (let i = 0; i < words.length; i++) {
    const one = norm(words[i]!.text);
    const two = i + 1 < words.length ? `${one} ${norm(words[i + 1]!.text)}` : "";
    const hits2 = two ? all.filter((x) => x.w === two) : [];
    if (hits2.length) {
      for (const h of hits2) out.push({ phrase: h.w, intent: h.intent, atMs: words[i]!.startMs });
      i++;
      continue;
    }
    for (const h of all.filter((x) => x.w === one)) out.push({ phrase: h.w, intent: h.intent, atMs: words[i]!.startMs });
  }
  return out;
}

/**
 * What the moment looks like, most likely first. Hayden's own correction wins, then his tags, then measured
 * patterns and words. A guarded clip (or a Cinematic / Emotional tag) only ever gets Big moment, Calm or Tense.
 */
export function detectIntents(c: ClipContext, lists: IntentWords, corrected?: Intent | null): RankedIntent[] {
  const m = new Map<Intent, RankedIntent>();
  const add = (intent: Intent, conf: number, evidence: string, said?: string) => {
    const x = m.get(intent) ?? { intent, conf: 0, evidence: [], said: [] };
    x.conf = Math.min(1, Math.max(x.conf, conf) + (x.conf > 0 ? 0.05 : 0));
    if (!x.evidence.includes(evidence)) x.evidence.push(evidence);
    if (said && !x.said.includes(said)) x.said.push(said);
    m.set(intent, x);
  };
  if (corrected) add(corrected, 1, `you set this moment to ${INTENT_NAME[corrected]}`);
  for (const t of c.tagNames) {
    const i = TAG_INTENT[t];
    if (i) add(i, 0.95, `you tagged it ${t.charAt(0).toUpperCase() + t.slice(1)}`);
  }
  const cue = c.cue;
  if (cue.type === "fail") add("fail", 0.8, cue.evidence);
  if (cue.type === "pause") add("pause", 0.7, cue.evidence);
  if (cue.type === "sudden") add("surprise", 0.6, cue.evidence);
  if (cue.type === "reaction") add("surprise", 0.4, cue.evidence);
  if (cue.type === "marker") add("surprise", 0.3, cue.evidence);
  for (const s of saidPhrases(c.words, lists)) add(s.intent, s.intent === "hype" && c.fightEndedMsAgo !== null && c.loud ? 0.85 : 0.7, `you say "${s.phrase}" at ${clock(s.atMs)}`, s.phrase);
  if (c.hitNear && c.loud) add("pain", 0.5, `a shot-like sound right as you react at ${clock(cue.srcMs)}`);
  if (c.fightEndedMsAgo !== null && c.loud && !m.has("fail") && !m.has("hype")) add("fail", 0.45, `the fight stops ${(c.fightEndedMsAgo / 1000).toFixed(1)} s before you react`);
  // He says a win word after the fight: the "fight stops, then you talk" pattern is a celebration, not a fail
  // (unless he tagged it Fail or said a fail word too).
  const fail = m.get("fail");
  if (m.get("hype")?.said.length && fail && !fail.said.length && !fail.evidence.some((e) => e.startsWith("you tagged") || e.startsWith("you set"))) fail.conf = Math.min(fail.conf, 0.5);
  let out = [...m.values()];
  // Protected clips: the cinematic palette only (comedy never undercuts emotion).
  if (c.guarded || c.tagNames.some((t) => TAG_INTENT[t] === "big" || TAG_INTENT[t] === "calm")) {
    out = out.filter((x) => SERIOUS_INTENTS.includes(x.intent));
    if (!out.length) out.push({ intent: c.tagNames.includes("emotional") ? "calm" : "big", conf: 0.6, evidence: [c.guardName ? `the clip is tagged ${c.guardName}` : "a protected clip"], said: [] });
  }
  if (!out.length) out.push({ intent: "surprise", conf: 0.3, evidence: [cue.evidence], said: [] }, { intent: "fail", conf: 0.25, evidence: [cue.evidence], said: [] });
  const order = (i: Intent) => ["fail", "hype", "pain", "surprise", "confusion", "pause", "tense", "big", "calm"].indexOf(i);
  return out.sort((a, b) => b.conf - a.conf || order(a.intent) - order(b.intent));
}

/** Words that hint at a sound (cue hints like "fail", "sad", "huh", plus the matched phrases' own hints). */
export function soundHints(c: ClipContext, intents: RankedIntent[]): string[] {
  const out = new Set<string>(c.cue.hints);
  for (const i of intents) for (const s of i.said) for (const h of TRIGGER_HINTS[s] ?? s.split(" ")) out.add(h);
  for (const w of c.words) {
    const x = norm(w.text);
    if (x.length > 3) out.add(x);
  }
  return [...out];
}
