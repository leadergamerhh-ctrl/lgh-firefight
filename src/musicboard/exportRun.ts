/** Music Board's side of an export run: the licences for the credits, the offline check, and the rendered WAV. */
import { backend } from "../backend";
import type { Job } from "../backend/types";
import { ms2f, type Project } from "../edit/model";
import type { SongNotes } from "../export/musicCueSheet";
import { audioDir, joinPath, safeName } from "../export/septracks/wavPlan";
import { parseWavReport } from "../export/septracks/report";
import { waitJob } from "../state/septracks";
import { useApp } from "../state/store";
import { audible, tracksOf } from "../tracks/trackTable";
import { duckPoints, talkRuns, type DuckPoint } from "./engine/duck";
import { musicFiles, musicWavSpec, wavSpan, type MusicWav, type MusicWavSpec } from "./exportPlan";
import { useMusicLib } from "./library/store";
import { musicPrefs } from "./live";
import { musicOf } from "./elims/ops";
import { musicTrackOf } from "./track";

export class MusicOfflineError extends Error {
  constructor(readonly paths: string[]) {
    super(paths.length === 1 ? `Music file is offline: ${paths[0]}` : `${paths.length} music files are offline: ${paths.join(", ")}`);
  }
}

/** Licences and credits of the kept songs, from the library (a song that left it counts as Unknown). */
export function songNotes(p: Project): SongNotes {
  const by = useMusicLib.getState().byHash;
  return new Map(musicOf(p).cues.flatMap((q) => (by.has(q.songHash) ? [[q.songHash, by.get(q.songHash)!] as const] : [])));
}

/** Stops before anything is written when a kept song's file can't be reached. */
export async function checkMusicFiles(p: Project): Promise<void> {
  const files = musicFiles(p);
  if (!files.length) return;
  const there = await backend.pathsExist(files.map((f) => f.path));
  const gone = files.filter((_, i) => !there[i]).map((f) => f.path);
  if (gone.length) throw new MusicOfflineError(gone);
}

/** The dips under his voice across the whole Music track, exactly as the preview makes them. */
function dips(p: Project, startF: number, lenF: number): DuckPoint[] {
  const { duck } = musicPrefs();
  const media = useApp.getState().media;
  const fps = p.seq.fps[0] / p.seq.fps[1];
  const pad = Math.ceil((1 + (duck.attackMs + duck.releaseMs) / 1000) * fps);
  const a = Math.max(0, startF - pad);
  const b = startF + lenF + pad;
  return duck.on ? duckPoints(talkRuns(p, a, b, (k) => media[k]?.safety, duck), duck, (a / fps) * 1000, (b / fps) * 1000) : [];
}

export const wavName = (p: Project) => `${safeName(p.name || "Eclipse Slash", "Eclipse Slash")}_Music.wav`;

/** Renders the Music track to one WAV in the export's audio folder. null: the track is switched off or empty. */
export async function renderMusicWav(p: Project, exportDir: string, onProgress?: (j: Job) => void, onStart?: (id: string) => void): Promise<{ wav: MusicWav; reused: boolean } | null> {
  const span = wavSpan(p);
  const music = span && musicTrackOf(p)?.include ? musicWavSpec(p, dips(p, span.startF, span.lenF)) : null;
  if (!span || !music || !backend.music) return null;
  const outDir = audioDir(exportDir, p.name || "Eclipse Slash rough cut");
  const fileName = wavName(p);
  const id = await backend.music.exportWav({ outDir, fileName, music });
  onStart?.(id);
  const job = await waitJob(id, onProgress);
  if (job.status.state === "cancelled") throw new Error("Cancelled. Nothing was exported, and any earlier export in that folder is as it was.");
  if (job.status.state === "failed") throw new Error("detail" in job.status ? job.status.detail : "The music WAV couldn't be written.");
  const done = parseWavReport(job.result)?.items[0];
  if (!done) throw new Error("The music WAV finished without a report.");
  return { wav: { path: done.path || joinPath(outDir, fileName), name: fileName, ...span }, reused: done.reused };
}

/** The kept songs for the quick render, from the start of the cut; nothing when the track is muted or empty. */
export function musicForRender(p: Project, totalMs: number): MusicWavSpec | undefined {
  const t = musicTrackOf(p);
  if (!t || !audible(tracksOf(p)).has(t.id) || !wavSpan(p)) return undefined;
  const spec = musicWavSpec(p, dips(p, 0, ms2f(totalMs, p.seq.fps)));
  return spec ? { ...spec, startMs: 0, lenMs: totalMs, segs: spec.segs.map((s) => ({ ...s, gainDb: s.gainDb + t.volumeDb })) } : undefined;
}
