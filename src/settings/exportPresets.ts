/**
 * Export presets (Settings → Export presets; File → Export with preset; Ctrl+Shift+E for the default one): the
 * chosen files, named by the preset's pattern, into its folder (or one Hayden picks). Same exporters as the Export
 * dialog; a file that's already there is never replaced ("name (2).xml"). The Cinematic Open intro isn't part of a
 * preset: export it from the Export dialog.
 */
import { backend } from "../backend";
import { f2ms } from "../edit/model";
import { checkXmeml } from "../export/check";
import { events } from "../export/common";
import { toCsv } from "../export/csv";
import { toEdl } from "../export/edl";
import { exportTracks, toXmeml, type XmlOpts } from "../export/xmeml";
import { sepChoice } from "../export/septracks/choice";
import { wavPlan } from "../export/septracks/wavPlan";
import { writeWavs } from "../state/septracks";
import { srt, txt } from "../callout/export";
import { calloutSettings, seqWords } from "../state/callout";
import { moment, project, reportProblem, toast, useApp } from "../state/store";
import { audible, streamOn, tracksOf } from "../tracks/trackTable";
import { useSfx } from "../sfxboard/store";
import type { Project } from "../edit/model";
import { musicOf } from "../musicboard/elims/ops";
import { musicOut } from "../musicboard/exportPlan";
import { checkMusicFiles, musicForRender, renderMusicWav } from "../musicboard/exportRun";
import { runtimeMs } from "../edit/ops";
import { exportName, freeFileName, offTracks } from "./apply";
import { custom, setCustom } from "./store";
import { freeName, newId, type ExportPreset } from "./schema";

const sep = (folder: string) => (folder.includes("\\") ? "\\" : "/");

/** Sound files that can't be reached now export as markers only (as in the Export dialog). */
function offlineSounds(p: Project): ReadonlySet<string> {
  const byHash = useSfx.getState().byHash;
  return new Set((p.sfx?.cues ?? []).filter((q) => q.soundHash && (!byHash.get(q.soundHash) || byHash.get(q.soundHash)!.offline)).map((q) => q.soundHash!));
}

export function presetXmlOpts(p: Project, pr: ExportPreset): XmlOpts {
  const c = sepChoice(p);
  return { exclude: offTracks(p, pr), skipEmpty: pr.skipEmpty, stereo: pr.stereo, sfx: { markers: true, offline: offlineSounds(p), track: pr.sfxTrack ?? c.sfxTrack, layout: pr.sfxLayout ?? c.sfxLayout } };
}

/** What the preset will write for this project (SRT/TXT only when the cut has words). */
export function presetFiles(p: Project, pr: ExportPreset): ("xml" | "edl" | "csv" | "srt" | "txt" | "mp4")[] {
  const words = seqWords(p).length > 0;
  return (["xml", "edl", "csv", "srt", "txt", "mp4"] as const).filter((k) => pr.files[k] && (k === "mp4" ? import.meta.env.VITE_WEB !== "1" : true) && (k === "srt" || k === "txt" ? words : true));
}

export async function exportWithPreset(id?: string | null): Promise<boolean> {
  const c = custom();
  const pr = c.exports.find((e) => e.id === (id ?? c.defaultExport)) ?? (id ? undefined : c.exports[0]);
  if (!pr) {
    toast("No export preset yet. Make one in Settings → Export presets.", "info");
    return false;
  }
  const p = project();
  const ev = events(p);
  if (!ev.length) {
    toast("Nothing on the timeline to export yet.");
    return false;
  }
  const kinds = presetFiles(p, pr);
  if (!kinds.length) {
    toast(`“${pr.name}” has no files to write for this project.`, "warn");
    return false;
  }
  const folder = pr.folder ?? (await backend.pickFolder());
  if (!folder) return false;
  const base = exportName(pr, p.name);
  const s = sep(folder);
  const candidates = kinds.flatMap((k) => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${folder}${s}${n ? `${base} (${n + 1})` : base}.${k}`));
  const exists = await backend.pathsExist(candidates).catch(() => candidates.map(() => false));
  const taken = new Set(candidates.filter((_, i) => exists[i]));
  const written: string[] = [];
  const notes: string[] = [];
  try {
    const xopts = presetXmlOpts(p, pr);
    // Music Board: the songs he kept go the way he chose for this project; an offline one stops the export.
    const songs = musicOut(p).length > 0;
    if (songs && (kinds.includes("xml") || kinds.includes("mp4"))) await checkMusicFiles(p);
    if (songs && kinds.includes("xml") && musicOf(p).exportAs === "wav" && exportTracks(p, xopts).on.some((t) => t.id === musicOf(p).trackId)) {
      const r = await renderMusicWav(p, folder);
      if (r) xopts.music = { wav: r.wav };
    }
    // Separate tracks: a WAV per track unless the preset (or the project) says link to the recording.
    const c = sepChoice(p);
    if (kinds.includes("xml") && (pr.audio ?? c.audio) === "wav" && import.meta.env.VITE_WEB !== "1") {
      const plan = wavPlan(p, p.name || "Eclipse Slash rough cut", { exportDir: folder, tracks: exportTracks(p, xopts).on, stereo: pr.stereo, onlyUsed: pr.onlyUsed ?? c.onlyUsed });
      const done = await writeWavs(p, plan);
      xopts.audio = { mode: "wav", wavs: done.wavs };
      notes.push(...done.notes);
    } else xopts.audio = { mode: "link" };
    const sw = seqWords(p);
    for (const k of kinds) {
      const name = freeFileName(base, k, (n) => taken.has(`${folder}${s}${n}`));
      const path = `${folder}${s}${name}`;
      if (k === "mp4") {
        const tracks = tracksOf(p);
        const loud = audible(tracks);
        const segments = ev.map((e) => ({
          key: e.media.key,
          inMs: Math.round(f2ms(e.clip.inF, e.media.fps)),
          outMs: Math.round(f2ms(e.clip.outF, e.media.fps)),
          audio: [...new Set(tracks.filter((t) => loud.has(t.id)).map((t) => streamOn(t, e.media.key)).filter((x): x is number => x !== null))].sort((a, b) => a - b),
        }));
        await backend.exportRender({ out: path, segments, height: pr.height, ...(songs ? { boardMusic: musicForRender(p, runtimeMs(p)) } : {}) });
        useApp.setState({ jobsOpen: true });
      } else {
        const text =
          k === "xml" ? toXmeml(p, undefined, xopts) : k === "edl" ? toEdl(p, undefined, xopts.sfx) : k === "csv" ? toCsv(p, xopts.sfx) : k === "srt" ? srt(sw, p.wordEdits ?? {}, calloutSettings().srtSpeakers) : txt(sw, p.wordEdits ?? {}, p.name || "Eclipse Slash rough cut");
        if (k === "xml") {
          const problems = checkXmeml(text, undefined, { allowMkv: true });
          if (problems.length) throw new Error(`The XML failed its own check: ${problems.join("; ")}`);
        }
        await backend.exportWrite(path, text);
      }
      written.push(name);
    }
    moment("corona");
    toast(`Exported with “${pr.name}”: ${written.join(", ")}${kinds.includes("mp4") ? " (the MP4 renders in the background)" : ""}${notes.length ? `. ${notes.join(" ")}` : ""}`, "good", undefined, 9000);
    return true;
  } catch (e) {
    reportProblem(`Couldn't export everything${written.length ? ` (wrote ${written.join(", ")})` : ""}.`, e);
    return false;
  }
}

/** Saves the Export dialog's choices as a preset. */
export function savePreset(name: string, choices: Pick<ExportPreset, "off" | "skipEmpty" | "stereo" | "files" | "height"> & Partial<Pick<ExportPreset, "audio" | "onlyUsed" | "sfxTrack" | "sfxLayout">>): ExportPreset {
  const ex = custom().exports;
  const pr: ExportPreset = { id: newId("e", ex), name: freeName(name, ex), pattern: "{project}_{date}_roughcut", folder: null, ...choices };
  setCustom({ exports: [...ex, pr], defaultExport: custom().defaultExport ?? pr.id });
  return pr;
}

export const blankPreset = (taken: ExportPreset[]): ExportPreset => ({
  id: newId("e", taken),
  name: freeName("My export", taken),
  pattern: "{project}_{date}_roughcut",
  folder: null,
  files: { xml: true, edl: false, csv: false, srt: false, txt: false, mp4: false },
  stereo: "stereo",
  skipEmpty: false,
  off: [],
  height: 720,
});
