/**
 * Importing Hayden's own audio (§3.2): music, sound effects and voiceover from WAV, MP3, M4A, AAC, FLAC or OGG.
 * Files are read in place (never copied, changed or moved); the cache gets a playable copy and a waveform.
 * They land on the chosen track (or a new Music / SFX track) at the playhead, one after another.
 */
import { backend, type MediaView } from "../backend";
import type { AudioFile } from "../edit/model";
import { usePlay } from "../state/playhead";
import { edit, project, toast, useApp } from "../state/store";
import { addAudioFiles, placeFiles } from "./freeClips";
import { addTrack } from "./ops";
import { tracksOf } from "./trackTable";

export function audioFileFromView(v: MediaView): AudioFile {
  const a = v.probe.audio[0];
  return { key: v.key, contentId: v.contentId, path: v.path, name: v.name, durationMs: v.probe.durationMs, channels: a?.channels ?? 2, codec: a?.codec ?? "", addedAt: Date.now() };
}

/** Short files (under 10 s) are probably sound effects. */
const looksLikeSfx = (fs: AudioFile[]) => fs.every((f) => f.durationMs < 10_000);

/** Puts already-imported audio views on `trackId` (or a new Music/SFX track) at `atFrame` (default: the playhead). */
export function placeAudio(views: MediaView[], trackId?: string | null, atFrame?: number) {
  if (!views.length) return;
  const files = views.map(audioFileFromView);
  useApp.setState((s) => ({ media: { ...s.media, ...Object.fromEntries(views.map((v) => [v.key, { ...s.media[v.key], view: v, reading: false }])) } }));
  const at = atFrame ?? usePlay.getState().frame;
  let ids: string[] = [];
  let name = "";
  edit((p) => {
    let q = addAudioFiles(p, files);
    let tid = trackId && tracksOf(q).some((t) => t.id === trackId && t.kind === "free" && !t.locked) ? trackId : null;
    if (!tid) {
      const r = addTrack(q, looksLikeSfx(files) ? "SFX" : "Music");
      q = r.p;
      tid = r.id;
    }
    name = tracksOf(q).find((t) => t.id === tid)!.name;
    const r = placeFiles(q, tid, files.map((f) => f.key), at);
    ids = r.ids;
    return r.p;
  }, files.length === 1 ? `Import ${files[0]!.name}` : `Import ${files.length} audio files`);
  if (ids.length) toast(`${files.length === 1 ? files[0]!.name : `${files.length} audio files`} on ${name}. Sync lock keeps ${files.length === 1 ? "it" : "them"} lined up with your cuts.`, "good", undefined, 5000);
}

export async function importAudioPaths(paths: string[], trackId?: string | null, atFrame?: number) {
  if (!paths.length) return;
  try {
    const r = await backend.importMedia(paths);
    const audio = r.media.filter((v) => !v.probe.video && v.probe.audio.length);
    if (r.media.length > audio.length) toast("Some of those were videos: add recordings with Add recordings (Ctrl+I).", "warn");
    placeAudio(audio, trackId, atFrame);
    if (r.failed.length) toast(r.failed.map((f) => f.message).join(" "), "bad", undefined, 9000);
    if (r.skipped.length) toast(`Skipped ${r.skipped.length} file${r.skipped.length === 1 ? "" : "s"} that aren't audio Eclipse Slash can read (WAV, MP3, M4A, AAC, FLAC, OGG).`, "warn");
  } catch (e) {
    toast(`Couldn't import audio: ${e instanceof Error ? e.message : e}`, "bad", undefined, 8000);
  }
}

export async function importAudioDialog(trackId?: string | null) {
  if (!project()) return;
  if (!backend.audioFiles) return void toast("Importing music and sound effects needs the Eclipse Slash desktop app.", "warn", undefined, 6000);
  const paths = await backend.pickAudio();
  if (paths?.length) await importAudioPaths(paths, trackId);
}
