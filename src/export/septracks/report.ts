// Separate tracks: reading the WAV job's report (its result, as JSON) and saying it in plain English.
import type { WavReport } from "../../backend/types";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The report from a finished "wav" job, or null when the result isn't one. */
export function parseWavReport(result: string | null | undefined): WavReport | null {
  if (!result) return null;
  try {
    const r = JSON.parse(result) as WavReport;
    return r && Array.isArray(r.items) && typeof r.outDir === "string" ? r : null;
  } catch {
    return null;
  }
}

/** "4 WAVs written · 2 reused · 1 skipped" (the Jobs list and the export summary). */
export function wavSummary(r: WavReport): string {
  const written = r.items.filter((i) => i.written).length;
  const reused = r.items.filter((i) => i.reused).length;
  const skipped = r.items.filter((i) => i.skipped).length;
  const parts = [written ? `${plural(written, "WAV")} written` : "", reused ? `${reused} reused` : "", skipped ? `${skipped} skipped` : ""].filter(Boolean);
  return parts.length ? parts.join(" · ") : "No WAVs";
}
