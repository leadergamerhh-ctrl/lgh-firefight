/**
 * Plain-English problems. A raw error ("os error 32", a FFmpeg line) never goes in front of Hayden: `explain` turns it
 * into what happened and what to do next; the raw text goes behind "Details" with a Copy button.
 */
export interface Explained {
  /** What happened, one short sentence. */
  cause: string;
  /** What to do next, one short sentence. */
  step: string;
  /** The raw text, for Details and Copy details. */
  raw: string;
}

const RULES: { test: RegExp; cause: string; step: string }[] = [
  { test: /being used by another process|sharing violation|os error 32|resource busy|EBUSY/i, cause: "That file is open in another program.", step: "Close OBS or Premiere and try again." },
  { test: /access is denied|permission denied|os error 5\b|EACCES|EPERM|read-only/i, cause: "Windows wouldn't let Eclipse Slash write there.", step: "Pick a folder you own, like Documents, and try again." },
  { test: /no space left|not enough space|disk full|os error 112|ENOSPC/i, cause: "That drive is full.", step: "Free some space or pick another drive, then try again." },
  { test: /no such file|cannot find the (file|path)|os error [23]\b|ENOENT|file not found|isn't there/i, cause: "Eclipse Slash can't find that file.", step: "It may have moved or been renamed. Relink it or pick it again." },
  { test: /ffmpeg|ffprobe|invalid data found|moov atom|decoder|demux/i, cause: "The video tools couldn't read this file.", step: "It may be damaged or still being recorded. Check that it plays, then try again." },
  { test: /network|dns|timed? ?out|connection (refused|reset)|offline|failed to fetch/i, cause: "Couldn't reach the internet.", step: "Check your connection. Everything else works without it." },
];

export function rawText(err: unknown): string {
  if (err === undefined || err === null) return "";
  if (err instanceof Error) return err.message || err.name;
  if (typeof err === "string") return err;
  try {
    return JSON.stringify(err) ?? String(err);
  } catch {
    return String(err);
  }
}

export function explain(err: unknown): Explained {
  const raw = rawText(err).trim() || "Unknown error";
  for (const r of RULES) if (r.test.test(raw)) return { cause: r.cause, step: r.step, raw };
  // Our own messages are already plain English (a capital, a full stop, no error codes): keep them as written.
  if (/^[A-Z][^\n]{8,220}\.$/.test(raw) && !/os error|errno|exception|\bat \w+\.|0x[0-9a-f]+/i.test(raw)) return { cause: raw, step: "", raw };
  return { cause: "Something went wrong.", step: "Try again. If it keeps happening, open Details and use Copy details.", raw };
}

/** "Couldn't export." + cause + step, as one message. */
export function problemText(what: string, err: unknown): string {
  const e = explain(err);
  return `${what.replace(/[.:]?\s*$/, ".")} ${e.cause} ${e.step}`.trim();
}
