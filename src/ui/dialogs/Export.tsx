/**
 * Export: Premiere Pro XML (every audio track separate: a WAV per track by default, or linked to the recording; with
 * an offer to make lossless MP4 copies of MKV recordings first), EDL, a markers CSV, and a quick MP4 render to watch
 * the rough cut. Every file goes where Hayden picks; nothing overwrites a recording.
 */
import { useState } from "react";
import { backend } from "../../backend";
import { f2ms, hms } from "../../edit/model";
import { checkXmeml } from "../../export/check";
import { events, needsRemux } from "../../export/common";
import { toCsv } from "../../export/csv";
import { toEdl } from "../../export/edl";
import { exportTracks, toXmeml, type XmlOpts } from "../../export/xmeml";
import { audible, streamOn, tracksOf } from "../../tracks/trackTable";
import { runtimeMs } from "../../edit/ops";
import { closeDialog, edit, moment, reportProblem, toast, useApp } from "../../state/store";
import { mixTracks, sepChoice, type SepChoice } from "../../export/septracks/choice";
import { wavPlan } from "../../export/septracks/wavPlan";
import { folderOf, NoSpaceError, writeWavs } from "../../state/septracks";
import { SeparateTracks } from "../septracks/SeparateTracks";
import type { TimelineTrack } from "../../edit/model";
import { Modal } from "./Modal";
import { calloutSettings, seqWords } from "../../state/callout";
import { srt, txt } from "../../callout/export";
import { cueSheetCsv, cueSheetMd } from "../../export/soundCueSheet";
import { sfxPlan, type SfxExportOpts } from "../../sfxboard/exportPlan";
import { ExportSfx, pendingCues, useOffline } from "../sfxboard/ExportSfx";
import { approvedIntroSounds, CINE_DEFAULT, chosenVersion, cinePath, cineXml, ExportCinematic, type CineExportChoice } from "../cinematic/ExportCinematic";
import { useOfflineMedia } from "../cinematic/IntroExport";
import { useMusic } from "../../cinematic/musicStore";
import { useCustom } from "../../settings/store";
import { musicOf } from "../../musicboard/elims/ops";
import { musicOut, type MusicExportOpts } from "../../musicboard/exportPlan";
import { checkMusicFiles, musicForRender, MusicOfflineError, renderMusicWav, songNotes } from "../../musicboard/exportRun";
import { musicCredits, musicCuesCsv, musicCuesMd } from "../../export/musicCueSheet";
import { ExportMusic } from "../musicboard/ExportMusic";
import { exportWithPreset, savePreset } from "../../settings/exportPresets";

type Kind = "xml" | "edl" | "csv" | "render" | "srt" | "txt" | "cues" | "music";

/** The browser edition can hand over text files but can't run FFmpeg, so it offers no quick render or MP4 copies. */
const WEB = import.meta.env.VITE_WEB === "1";

const ALL_KINDS: { id: Kind; name: string; blurb: string; ext: string; filter: string }[] = [
  { id: "xml", name: "Premiere Pro", blurb: "Timeline with V1 + every audio track, label colours and markers. File → Import in Premiere.", ext: "xml", filter: "Premiere XML" },
  { id: "edl", name: "EDL", blurb: "A plain edit list most editors can read (picture and two audio tracks: use the XML for all of them).", ext: "edl", filter: "Edit decision list" },
  { id: "csv", name: "Markers CSV", blurb: "One row per clip: recording, timecodes, label, intensity, tags and note.", ext: "csv", filter: "CSV" },
  { id: "render", name: "Quick render", blurb: "An MP4 of the rough cut to watch on your phone. Not for uploading: export to Premiere for the real edit.", ext: "mp4", filter: "MP4 video" },
];
const KINDS = ALL_KINDS.filter((k) => !WEB || k.id !== "render");
/** Callout's exports: only offered when the timeline has words (without them the dialog is exactly as it was). */
const WORD_KINDS: typeof ALL_KINDS = [
  { id: "srt", name: "Subtitles (SRT)", blurb: "Captions of what's said in the cut, timed to the edit (not the recording). Premiere: File → Import, then drag onto the timeline.", ext: "srt", filter: "SubRip subtitles" },
  { id: "txt", name: "Script (TXT)", blurb: "Everything said in the cut as a readable script, with the timeline time and speaker for each paragraph.", ext: "txt", filter: "Text" },
];

/** SFX Board's cue sheet: only offered once Hayden has decided on a sound (without one the dialog is as it was). */
const CUE_KIND: (typeof ALL_KINDS)[number] = { id: "cues", name: "Sound cue sheet", blurb: "SFX Board's approved sounds as a log: where each one goes, why, the file and its licence. Saves a .csv and a .md side by side.", ext: "csv", filter: "CSV" };

/** Music Board's cue sheet and credits: only offered with kept music. */
const MUSIC_KIND: (typeof ALL_KINDS)[number] = { id: "music", name: "Music cue sheet", blurb: "The songs you kept: where each one plays, its file, licence and the elims it hits. Saves a .csv, a .md and the credits to paste into your description.", ext: "csv", filter: "CSV" };

export function ExportDialog() {
  // Follows the project, so choices saved in it (SFX Board's track box) show at once.
  const p = useApp((s) => s.h!.present);
  const jobs = useApp((s) => s.jobs);
  const [kind, setKind] = useState<Kind>("xml");
  const [height, setHeight] = useState(720);
  const [busy, setBusy] = useState(false);
  // Separate tracks: remembered per project (absent: a WAV per track, Mix and SFX tracks on).
  const choice = sepChoice(p);
  const setChoice = (patch: Partial<SepChoice>) => edit((q) => ({ ...q, exportAudio: { ...sepChoice(q), ...patch } }), "Export audio choice");
  const [exclude, setExclude] = useState<string[]>(() => (choice.mix ? [] : mixTracks(p, p.tracks ? tracksOf(p) : []).map((t) => t.id)));
  const [progress, setProgress] = useState<number | null>(null);
  // The running WAV job (Cancel stops it) and a too-full drive (shown in the dialog, nothing written).
  const [wavJob, setWavJob] = useState<string | null>(null);
  const [noSpace, setNoSpace] = useState<string | null>(null);
  const [songGone, setSongGone] = useState<string | null>(null);
  const [skipEmpty, setSkipEmpty] = useState(false);
  const [stereo, setStereo] = useState<"stereo" | "mono">("stereo");
  const [sfxMarkers, setSfxMarkers] = useState(true);
  const [cine, setCine] = useState<CineExportChoice>(CINE_DEFAULT);
  const offlineMedia = useOfflineMedia();
  const analyses = useMusic((s) => s.analyses);
  const intro = chosenVersion(p, cine);
  const offline = useOffline(p);
  const sfxOpts: SfxExportOpts = { markers: sfxMarkers, offline, track: kind === "xml" && choice.sfxTrack, layout: choice.sfxLayout };
  const sx = sfxPlan(p, sfxOpts);
  const introSounds = approvedIntroSounds(intro);
  const sfxDecided = (p.sfx?.cues ?? []).some((q) => q.status === "approved" || q.status === "rejected") || introSounds > 0;
  const xopts: XmlOpts = { exclude, skipEmpty, stereo, sfx: sfxOpts };
  const xt = exportTracks(p, xopts);
  const allTracks = p.tracks ? tracksOf(p) : [...xt.on, ...xt.off];
  const wav = choice.audio === "wav" && !WEB;
  const sxAll = sfxPlan(p, { ...sfxOpts, track: true });
  const planFor = (dir: string) => wavPlan(p, p.name || "Eclipse Slash rough cut", { exportDir: dir, tracks: xt.on, stereo, onlyUsed: choice.onlyUsed });
  const setTrackOn = (t: TimelineTrack, on: boolean) => {
    setExclude((x) => (on ? x.filter((y) => y !== t.id) : [...x, t.id]));
    if (mixTracks(p, allTracks).includes(t)) setChoice({ mix: on });
  };
  const ev = events(p);
  const hasMusic = musicOut(p).length > 0;
  const sw = seqWords(p);
  const kinds = [...KINDS, ...(sw.length ? WORD_KINDS : []), ...(sfxDecided ? [CUE_KIND] : []), ...(hasMusic ? [MUSIC_KIND] : [])];
  const mkv = p.media.filter((m) => needsRemux(m) && ev.some((e) => e.media.key === m.key));
  const remuxing = jobs.filter((j) => j.kind === "remux" && ["queued", "running"].includes(j.status.state));
  const base = (p.name || "Eclipse Slash rough cut").replace(/[\\/:*?"<>|]/g, "_");

  const makeCopies = async () => {
    for (const m of mkv) await backend.exportRemux(m.key).catch((e) => reportProblem("Couldn't make the MP4 copy.", e));
    useApp.setState({ jobsOpen: true });
    toast("Making MP4 copies next to your MKV files. They never replace anything.", "info");
  };

  const go = async (noMusic = false) => {
    const k = kinds.find((x) => x.id === kind)!;
    // A kept song that can't be reached stops here, before he picks a file name.
    setSongGone(null);
    if (hasMusic && !noMusic && (kind === "xml" || kind === "render")) {
      try {
        await checkMusicFiles(p);
      } catch (e) {
        if (e instanceof MusicOfflineError) setSongGone(e.message);
        else reportProblem("Couldn't check your music files.", e);
        return;
      }
    }
    const path = await backend.saveAs({ title: `Export ${k.name}`, defaultPath: kind === "cues" ? `${base}_sound_cues.csv` : kind === "music" ? `${base}_music_cues.csv` : `${base}.${k.ext}`, ext: k.ext, name: k.filter });
    if (!path) return;
    setBusy(true);
    setNoSpace(null);
    try {
      if (kind === "render") {
        const segments = ev.map((e) => {
          // Every stream on a switched-on, unmuted track (solo respected), as the timeline sounds.
          const loud = audible(allTracks);
          const audio = [...new Set(allTracks.filter((t) => loud.has(t.id)).map((t) => streamOn(t, e.media.key)).filter((s): s is number => s !== null))].sort((a, b) => a - b);
          return { key: e.media.key, inMs: Math.round(f2ms(e.clip.inF, e.media.fps)), outMs: Math.round(f2ms(e.clip.outF, e.media.fps)), audio };
        });
        await backend.exportRender({ out: path, segments, height, ...(hasMusic && !noMusic ? { boardMusic: musicForRender(p, runtimeMs(p)) } : {}) });
        useApp.setState({ jobsOpen: true });
        toast("Rendering in the background. You can keep editing.", "info");
      } else if (kind === "cues") {
        const co = { includeIdeas: p.sfx?.exportIdeas ?? false, pending: p.sfx?.exportIdeas ? pendingCues(p) : [], intro: introSounds && intro ? intro : undefined };
        const md = path.replace(/\.csv$/i, "") + ".md";
        await backend.exportWrite(path, cueSheetCsv(p, co));
        await backend.exportWrite(md, cueSheetMd(p, co));
        moment("corona");
        toast(`Exported ${path.split(/[\\/]/).pop()} and ${md.split(/[\\/]/).pop()}`, "good", undefined, 8000);
      } else if (kind === "music") {
        const stem = path.replace(/\.csv$/i, "");
        const credits = `${stem.replace(/_music_cues$/i, "")}_music_credits.txt`;
        const songs = songNotes(p);
        await backend.exportWrite(path, musicCuesCsv(p, songs));
        await backend.exportWrite(`${stem}.md`, musicCuesMd(p, songs));
        await backend.exportWrite(credits, musicCredits(p, songs));
        moment("corona");
        toast(`Exported ${[path, `${stem}.md`, credits].map((f) => f.split(/[\\/]/).pop()).join(", ")}`, "good", undefined, 8000);
      } else {
        const notes: string[] = [];
        // The kept songs: as clips of his files, or the Music track rendered to one WAV first.
        let music: MusicExportOpts = { off: noMusic };
        if (kind === "xml" && !noMusic && hasMusic && musicOf(p).exportAs === "wav" && xt.on.some((t) => t.id === musicOf(p).trackId)) {
          setProgress(0);
          const r = await renderMusicWav(p, folderOf(path), (j) => setProgress(j.progress), setWavJob);
          setWavJob(null);
          if (r) {
            music = { wav: r.wav };
            notes.push(r.reused ? "The music WAV was already up to date." : "The music is one WAV.");
          }
        }
        if (noMusic) notes.push("Exported without the music.");
        let audio: XmlOpts["audio"] = { mode: "link" };
        if (kind === "xml" && wav) {
          // Every audio track as its own WAV next to the XML, then the XML points each Premiere track at its WAV.
          setProgress(0);
          const done = await writeWavs(p, planFor(folderOf(path)), (j) => setProgress(j.progress), setWavJob);
          audio = { mode: "wav", wavs: done.wavs };
          notes.push(...done.notes);
        }
        const text = kind === "xml" ? toXmeml(p, undefined, { ...xopts, audio, music }) : kind === "edl" ? toEdl(p, undefined, sfxOpts) : kind === "srt" ? srt(sw, p.wordEdits ?? {}, calloutSettings().srtSpeakers) : kind === "txt" ? txt(sw, p.wordEdits ?? {}, p.name || "Eclipse Slash rough cut") : toCsv(p, sfxOpts);
        if (kind === "xml") {
          const problems = checkXmeml(text, undefined, { allowMkv: true });
          if (problems.length) throw new Error(`The XML failed its own check: ${problems.join("; ")}`);
        }
        await backend.exportWrite(path, text);
        // The intro as its own file and sequence (the main XML above is untouched by it).
        const introPath = kind === "xml" && intro && cine.on ? cinePath(path, intro) : null;
        if (introPath && intro) {
          const { xml, notes } = await cineXml(p, intro, cine, offlineMedia, analyses, introPath);
          const problems = checkXmeml(xml, undefined, { allowMkv: true });
          if (problems.length) throw new Error(`The Cinematic Open XML failed its own check: ${problems.join("; ")}`);
          await backend.exportWrite(introPath, xml);
          if (notes.length) toast(notes.join(" "), "info", undefined, 9000);
        }
        moment("corona");
        toast(`Exported ${path.split(/[\\/]/).pop()}${introPath ? ` and ${introPath.split(/[\\/]/).pop()}` : ""}${notes.length ? `. ${notes.join(" ")}` : ""}`, "good", undefined, 9000);
      }
      closeDialog();
    } catch (e) {
      if (e instanceof NoSpaceError) setNoSpace(e.message);
      else reportProblem("Couldn't export.", e);
    } finally {
      setBusy(false);
      setProgress(null);
      setWavJob(null);
    }
  };

  return (
    <Modal
      title="Export"
      onClose={closeDialog}
      wide
      testId="export-dialog"
      footer={
        <>
          <span className="dim" style={{ marginRight: "auto" }}>
            {ev.length} clip{ev.length === 1 ? "" : "s"} · {hms(runtimeMs(p))}
          </span>
          {/* While WAVs are being written, Cancel stops that job (partial WAVs are removed; nothing else is touched). */}
          <button className="btn" onClick={wavJob ? () => void backend.jobAction(wavJob, "cancel") : closeDialog} data-testid="export-cancel">
            {wavJob ? "Cancel export" : "Cancel"}
          </button>
          <button className="btn primary" onClick={() => void go()} disabled={!ev.length || busy} data-testid="export-go">
            {busy ? (progress !== null ? `Writing WAVs… ${Math.round(progress * 100)}%` : "Exporting…") : kind === "render" ? "Render…" : "Export…"}
          </button>
        </>
      }
    >
      {!ev.length ? <div className="warnbox">The timeline is empty, so there's nothing to export yet.</div> : null}
      <PresetBar
        disabled={!ev.length || busy}
        choices={() => ({
          off: allTracks.filter((t) => exclude.includes(t.id)).map((t) => t.name),
          skipEmpty,
          stereo,
          height,
          audio: choice.audio,
          onlyUsed: choice.onlyUsed,
          sfxTrack: choice.sfxTrack,
          sfxLayout: choice.sfxLayout,
          files: { xml: kind === "xml", edl: kind === "edl", csv: kind === "csv", srt: kind === "srt", txt: kind === "txt", mp4: kind === "render" },
        })}
      />
      <div className="export-kinds" role="radiogroup" aria-label="Export type">
        {kinds.map((k) => (
          <button key={k.id} role="radio" aria-checked={kind === k.id} className={`export-kind ${kind === k.id ? "on" : ""}`} onClick={() => setKind(k.id)} data-testid={`export-${k.id}`}>
            <b>{k.name}</b>
            <span className="dim">{k.blurb}</span>
          </button>
        ))}
      </div>
      {kind === "xml" && mkv.length && !WEB ? (
        <div className="offer" data-testid="remux-offer">
          <b>Premiere and MKV don't always get along.</b>
          <p className="dim">
            {mkv.length === 1 ? "1 recording is" : `${mkv.length} recordings are`} MKV. Eclipse Slash can make a lossless MP4 copy of each, next to the original (same quality, no re-encode, takes about a minute each). The XML then points at the MP4. The MKV is never changed or replaced.
          </p>
          <div className="row">
            <button className="btn" onClick={() => void makeCopies()} disabled={remuxing.length > 0}>
              {remuxing.length ? `Making copies… (${remuxing.length} left)` : "Make MP4 copies"}
            </button>
            <span className="faint">or export now with the MKV paths.</span>
          </div>
        </div>
      ) : null}
      {kind === "xml" && (allTracks.length || sxAll.marks.length) ? (
        <SeparateTracks
          p={p}
          choice={choice}
          setChoice={setChoice}
          allTracks={allTracks}
          on={xt.on}
          setTrackOn={setTrackOn}
          skipEmpty={skipEmpty}
          setSkipEmpty={setSkipEmpty}
          stereo={stereo}
          setStereo={setStereo}
          sfx={sxAll}
          plan={planFor("")}
          web={WEB}
        />
      ) : null}
      {kind === "xml" && noSpace ? (
        <div className="warnbox orange" role="alert" data-testid="export-wav-space">
          ⚠ {noSpace}
          <div className="row">
            <button className="btn small" onClick={() => void go()} data-testid="export-wav-space-folder">
              Pick another folder
            </button>
            {!choice.onlyUsed ? (
              <button
                className="btn small"
                onClick={() => {
                  setChoice({ onlyUsed: true });
                  setNoSpace(null);
                }}
                data-testid="export-wav-space-used"
              >
                Use only the parts I used
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {kind === "xml" && xt.off.length ? (
        <div className="warnbox orange" data-testid="export-tracks-off">
          ⚠ {xt.off.length === 1 ? `${xt.off[0]!.name} is` : `${xt.off.length} tracks are`} left out of this export: {xt.off.map((t) => t.name).join(", ")}.
        </div>
      ) : null}
      {(sx.marks.length || sx.orphans.length) && ["xml", "edl", "csv", "cues"].includes(kind) ? <ExportSfx p={p} opts={sfxOpts} setMarkers={setSfxMarkers} cueSheet={kind === "cues"} /> : null}
      {hasMusic && ["xml", "csv", "edl", "music"].includes(kind) ? <ExportMusic p={p} kind={kind === "xml" ? "xml" : "other"} /> : null}
      {songGone && (kind === "xml" || kind === "render") ? (
        <div className="warnbox orange" role="alert" data-testid="export-music-offline">
          ⚠ {songGone}
          <div className="row">
            <button className="btn small" onClick={() => void go()} data-testid="export-music-retry">
              Look again
            </button>
            <button className="btn small" onClick={() => void go(true)} data-testid="export-music-without">
              Export without music
            </button>
          </div>
        </div>
      ) : null}
      {kind === "xml" && intro ? <ExportCinematic p={p} choice={cine} set={setCine} /> : null}
      {kind === "edl" ? <p className="hint" data-testid="edl-note">An EDL carries 2 audio tracks; use the Premiere XML for all {allTracks.length || "your"} audio tracks.</p> : null}
      {kind === "render" ? (
        <label className="setting">
          <span>Size</span>
          <select value={height} onChange={(e) => setHeight(Number(e.target.value))}>
            <option value={540}>540p (fastest)</option>
            <option value={720}>720p</option>
            <option value={1080}>1080p</option>
          </select>
        </label>
      ) : null}
      {WEB ? <p className="hint">In the browser, XML and EDL arrive as a small .zip (the browser only hands over common file types). Quick render and MP4 copies need the desktop app.</p> : null}
      {kind === "srt" ? <p className="hint">{sw.length.toLocaleString()} words, timed to the cut. Speakers before each line: {calloutSettings().srtSpeakers ? "on" : "off"} (Settings → Callout). The Premiere XML is unchanged by Callout.</p> : null}
      {kind === "xml" ? <p className="hint">Notes on clips and timeline markers become Premiere markers. See PREMIERE_IMPORT_CHECK.md for the one-time check in Premiere.</p> : null}
    </Modal>
  );
}

/** Export presets (Settings → Export presets): run one, or save the choices on screen as a new one. */
function PresetBar({ disabled, choices }: { disabled: boolean; choices: () => Parameters<typeof savePreset>[1] }) {
  const list = useCustom((s) => s.c.exports);
  const def = useCustom((s) => s.c.defaultExport);
  const [pick, setPick] = useState<string>(() => def ?? list[0]?.id ?? "");
  const [naming, setNaming] = useState<string | null>(null);
  const cur = list.find((x) => x.id === pick) ?? list[0];
  return (
    <div className="export-presets row wrap" data-testid="export-presets">
      <b>Presets</b>
      {cur ? (
        <>
          <select value={cur.id} onChange={(e) => setPick(e.target.value)} aria-label="Export preset" data-testid="export-preset">
            {list.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
                {x.id === (def ?? list[0]?.id) ? " (Ctrl+Shift+E)" : ""}
              </option>
            ))}
          </select>
          <button className="btn small primary" disabled={disabled} onClick={() => void exportWithPreset(cur.id).then((ok) => ok && closeDialog())} data-testid="export-with-preset">
            Export with preset
          </button>
        </>
      ) : (
        <span className="faint">None yet.</span>
      )}
      <span className="grow" />
      {naming === null ? (
        <button className="btn small ghost" onClick={() => setNaming(list.length ? `My export ${list.length + 1}` : "Premiere")} data-testid="export-save-preset">
          Save these choices as a preset…
        </button>
      ) : (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (!naming.trim()) return;
            const pr = savePreset(naming.trim(), choices());
            setPick(pr.id);
            setNaming(null);
            toast(`Saved export preset “${pr.name}”. Change its file name and folder in Settings → Export presets.`, "good");
          }}
        >
          <input type="text" value={naming} maxLength={32} autoFocus onChange={(e) => setNaming(e.target.value)} aria-label="Preset name" data-testid="export-preset-name" />
          <button className="btn small primary" type="submit" data-testid="export-preset-ok">
            Save
          </button>
          <button className="btn small ghost" type="button" onClick={() => setNaming(null)}>
            Cancel
          </button>
        </form>
      )}
    </div>
  );
}
