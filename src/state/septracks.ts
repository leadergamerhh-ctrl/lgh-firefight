// Separate tracks, WAV mode: ask the backend to write the plan's WAVs (one job), wait for it, and say which WAVs the
// XML may point at. A track whose WAV was skipped stays on the recording in the XML (link mode) and is named in the
// notes, so nothing disappears. Used by the Export dialog and by export presets.
import { backend } from "../backend";
import type { Job, WavReport } from "../backend/types";
import type { Project } from "../edit/model";
import { gbText } from "../export/septracks/choice";
import { parseWavReport, wavSummary } from "../export/septracks/report";
import { wavItems, type WavPlan, type WavRef } from "../export/septracks/wavPlan";
import { useApp } from "./store";

export interface WavsDone {
  wavs: WavRef[];
  report: WavReport | null;
  /** Plain English, for the toast: "4 WAVs written · 1 skipped (…)". */
  notes: string[];
}

/** Resolves with the job once it has finished, failed or been cancelled. */
export function waitJob(id: string, onProgress?: (j: Job) => void): Promise<Job> {
  return new Promise((resolve) => {
    const check = (jobs: Job[]) => {
      const j = jobs.find((x) => x.id === id);
      if (!j) return false;
      onProgress?.(j);
      if (["done", "failed", "cancelled"].includes(j.status.state)) {
        resolve(j);
        return true;
      }
      return false;
    };
    if (check(useApp.getState().jobs)) return;
    const stop = useApp.subscribe((s, prev) => {
      if (s.jobs !== prev.jobs && check(s.jobs)) stop();
    });
  });
}

/** The drive is too full for this export's WAVs: checked before anything is written. */
export class NoSpaceError extends Error {
  constructor(
    readonly needBytes: number,
    readonly freeBytes: number,
    readonly spareBytes: number,
  ) {
    super(`Not enough free space on that drive: these WAVs need ${gbText(needBytes)} and it has ${gbText(Math.max(0, freeBytes))} free (Eclipse Slash keeps ${gbText(spareBytes)} spare). Pick another folder, or switch on "Only the parts I used". Nothing was written.`);
  }
}

/** Called with the WAV job's id as soon as it starts, so the dialog can cancel it. */
export async function writeWavs(p: Project, plan: WavPlan, onProgress?: (j: Job) => void, onStart?: (id: string) => void): Promise<WavsDone> {
  if (!plan.refs.length) return { wavs: [], report: null, notes: [] };
  const params = { outDir: plan.dir, items: wavItems(p, plan) };
  // Reused WAVs cost nothing: the backend counts only what it would write.
  const space = await backend.exportWavSpace(params);
  if (space.needBytes > space.freeBytes - space.spareBytes) throw new NoSpaceError(space.needBytes, space.freeBytes, space.spareBytes);
  const id = await backend.exportWavs(params);
  if (!id) throw new Error("WAVs for this export are already being written. Wait for that job to finish (Jobs).");
  onStart?.(id);
  const job = await waitJob(id, onProgress);
  if (job.status.state === "cancelled") throw new Error("Cancelled. Nothing was exported, and any earlier export in that folder is as it was.");
  if (job.status.state === "failed") throw new Error("detail" in job.status ? job.status.detail : "The WAVs couldn't be written.");
  const report = parseWavReport(job.result);
  if (!report) throw new Error("The WAV job finished without a report.");
  const ok = new Set(report.items.filter((i) => !i.skipped).map((i) => i.fileName));
  const skipped = report.items.filter((i) => i.skipped);
  const notes = [`${wavSummary(report)}.`, ...skipped.map((i) => `${i.fileName}: ${i.skipped} That track reads the recording instead.`)];
  return { wavs: plan.refs.filter((r) => ok.has(r.fileName)), report, notes };
}

/** The folder a file path is in. */
export const folderOf = (path: string) => path.replace(/[\\/][^\\/]*$/, "") || path;
