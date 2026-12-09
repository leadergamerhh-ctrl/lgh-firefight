// Scores a Callout transcript (firefight-cli transcribe output) against the speech fixture's ground truth:
// word error rate per voice track, word timing (start and end within ±150 ms), filler recall, and invented words
// inside the fight. Usage: node scripts/score-transcript.mjs <transcript.json> <truth.json> [--json]
import { readFileSync } from "node:fs";

export const norm = (s) => s.toLowerCase().replace(/[^a-z0-9']/g, "");

/** Word-level Levenshtein alignment: returns { subs, dels, ins, pairs: [[refIndex, hypIndex]] } for exact matches. */
export function align(ref, hyp) {
  const n = ref.length, m = hyp.length;
  const d = Array.from({ length: n + 1 }, (_, i) => new Int32Array(m + 1).fill(0).map((_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1));
  let i = n, j = m, subs = 0, dels = 0, ins = 0;
  const pairs = [];
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1)) {
      if (ref[i - 1] === hyp[j - 1]) pairs.push([i - 1, j - 1]);
      else subs++;
      i--; j--;
    } else if (i > 0 && d[i][j] === d[i - 1][j] + 1) { dels++; i--; }
    else { ins++; j--; }
  }
  return { subs, dels, ins, pairs: pairs.reverse() };
}

export function score(t, truth) {
  const out = { tracks: {}, fillers: { truth: 0, found: 0, hardTruth: 0, hardFound: 0 }, fightWords: 0 };
  for (const tr of t.tracks) {
    const ref = truth.words.filter((w) => tr.role === "mix" || w.track === tr.role);
    const hyp = tr.words.filter((w) => w.filler !== "maybe" && norm(w.text));
    const r = ref.map((w) => norm(w.text)), h = hyp.map((w) => norm(w.text));
    const a = align(r, h);
    const errS = [], errE = [];
    for (const [i, j] of a.pairs) {
      errS.push(hyp[j].srcStartMs - ref[i].startMs);
      errE.push(hyp[j].srcEndMs - ref[i].endMs);
    }
    const within = (e) => e.filter((x) => Math.abs(x) <= 150).length / Math.max(1, e.length);
    const mean = (e) => e.reduce((s, x) => s + Math.abs(x), 0) / Math.max(1, e.length);
    out.tracks[tr.role] = {
      ref: r.length, hyp: h.length, wer: (a.subs + a.dels + a.ins) / Math.max(1, r.length),
      startWithin150: within(errS), endWithin150: within(errE), meanStartErrMs: Math.round(mean(errS)), meanEndErrMs: Math.round(mean(errE)),
      dropped: { noVoice: tr.droppedNoVoice, repeats: tr.droppedRepeats, absurd: tr.droppedAbsurd },
    };
    const matched = new Map(a.pairs.map(([i, j]) => [i, hyp[j]]));
    ref.forEach((w, i) => {
      if (!w.filler) return;
      const hard = ["um", "uh", "er", "ah", "hmm"].includes(norm(w.text));
      out.fillers.truth++;
      if (hard) out.fillers.hardTruth++;
      // Found = a word at the same time tagged as a filler (matched text, or any tagged word overlapping it).
      const m = matched.get(i);
      const ok = (m && m.filler) || tr.words.some((x) => x.filler && x.srcStartMs < w.endMs + 100 && x.srcEndMs > w.startMs - 100);
      if (ok) { out.fillers.found++; if (hard) out.fillers.hardFound++; }
    });
    for (const f of truth.fights) out.fightWords += tr.words.filter((w) => w.filler !== "maybe" && w.srcStartMs >= f.startMs + 500 && w.srcEndMs <= f.endMs - 500).length;
  }
  out.fillers.recall = out.fillers.found / Math.max(1, out.fillers.truth);
  out.fillers.hardRecall = out.fillers.hardFound / Math.max(1, out.fillers.hardTruth);
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [tf, truthF] = process.argv.slice(2);
  const s = score(JSON.parse(readFileSync(tf, "utf8")), JSON.parse(readFileSync(truthF, "utf8")));
  console.log(JSON.stringify(s, null, 2));
}
