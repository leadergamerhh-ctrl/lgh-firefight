/**
 * Export: Premiere Pro XML (with an offer to make lossless MP4 copies of MKV recordings first), EDL, a markers CSV,
 * and a quick MP4 render to watch the rough cut. Every file goes where Hayden picks; nothing overwrites a recording.
 */
import { useState } from "react";
import { backend } from "../../backend";
import { f2ms, hms } from "../../edit/model";
import { checkXmeml } from "../../export/check";
import { events, needsRemux } from "../../export/common";
import { toCsv } from "../../export/csv";
import { toEdl } from "../../export/edl";
import { toXmeml } from "../../export/xmeml";
import { runtimeMs } from "../../edit/ops";
import { closeDialog, project, toast, useApp } from "../../state/store";
import { Modal } from "./Modal";
import { calloutSettings, seqWords } from "../../state/callout";
import { srt, txt } from "../../callout/export";

type Kind = "xml" | "edl" | "csv" | "render" | "srt" | "txt";

/** The browser edition can hand over text files but can't run FFmpeg, so it offers no quick render or MP4 copies. */
const WEB = import.meta.env.VITE_WEB === "1";

const ALL_KINDS: { id: Kind; name: string; blurb: string; ext: string; filter: string }[] = [
  { id: "xml", name: "Premiere Pro", blurb: "Timeline with V1 + Game / Mic / Party audio, label colours and markers. File → Import in Premiere.", ext: "xml", filter: "Premiere XML" },
  { id: "edl", name: "EDL", blurb: "A plain edit list most editors can read (picture and two audio tracks).", ext: "edl", filter: "Edit decision list" },
  { id: "csv", name: "Markers CSV", blurb: "One row per clip: recording, timecodes, label, intensity, tags and note.", ext: "csv", filter: "CSV" },
  { id: "render", name: "Quick render", blurb: "An MP4 of the rough cut to watch on your phone. Not for uploading: export to Premiere for the real edit.", ext: "mp4", filter: "MP4 video" },
];
const KINDS = ALL_KINDS.filter((k) => !WEB || k.id !== "render");
/** Callout's exports: only offered when the timeline has words (without them the dialog is exactly as it was). */
const WORD_KINDS: typeof ALL_KINDS = [
  { id: "srt", name: "Subtitles (SRT)", blurb: "Captions of what's said in the cut, timed to the edit (not the recording). Premiere: File → Import, then drag onto the timeline.", ext: "srt", filter: "SubRip subtitles" },
  { id: "txt", name: "Script (TXT)", blurb: "Everything said in the cut as a readable script, with the timeline time and speaker for each paragraph.", ext: "txt", filter: "Text" },
];

export function ExportDialog() {
  const p = project();
  const jobs = useApp((s) => s.jobs);
  const [kind, setKind] = useState<Kind>("xml");
  const [height, setHeight] = useState(720);
  const [busy, setBusy] = useState(false);
  const ev = events(p);
  const sw = seqWords(p);
  const kinds = sw.length ? [...KINDS, ...WORD_KINDS] : KINDS;
  const mkv = p.media.filter((m) => needsRemux(m) && ev.some((e) => e.media.key === m.key));
  const remuxing = jobs.filter((j) => j.kind === "remux" && ["queued", "running"].includes(j.status.state));
  const base = (p.name || "Firefight rough cut").replace(/[\\/:*?"<>|]/g, "_");

  const makeCopies = async () => {
    for (const m of mkv) await backend.exportRemux(m.key).catch((e) => toast(String(e), "bad"));
    useApp.setState({ jobsOpen: true });
    toast("Making MP4 copies next to your MKV files. They never replace anything.", "info");
  };

  const go = async () => {
    const k = kinds.find((x) => x.id === kind)!;
    const path = await backend.saveAs({ title: `Export ${k.name}`, defaultPath: `${base}.${k.ext}`, ext: k.ext, name: k.filter });
    if (!path) return;
    setBusy(true);
    try {
      if (kind === "render") {
        const segments = ev.map((e) => {
          const audio = (["game", "mic", "party"] as const).map((r) => e.media.roles.indexOf(r)).filter((i) => i >= 0);
          const mix = e.media.roles.indexOf("mix");
          return { key: e.media.key, inMs: Math.round(f2ms(e.clip.inF, e.media.fps)), outMs: Math.round(f2ms(e.clip.outF, e.media.fps)), audio: audio.length ? audio : mix >= 0 ? [mix] : [] };
        });
        await backend.exportRender({ out: path, segments, height });
        useApp.setState({ jobsOpen: true });
        toast("Rendering in the background. You can keep editing.", "info");
      } else {
        const text = kind === "xml" ? toXmeml(p) : kind === "edl" ? toEdl(p) : kind === "srt" ? srt(sw, p.wordEdits ?? {}, calloutSettings().srtSpeakers) : kind === "txt" ? txt(sw, p.wordEdits ?? {}, p.name || "Firefight rough cut") : toCsv(p);
        if (kind === "xml") {
          const problems = checkXmeml(text, undefined, { allowMkv: true });
          if (problems.length) throw new Error(`The XML failed its own check: ${problems.join("; ")}`);
        }
        await backend.exportWrite(path, text);
        toast(`Exported ${path.split(/[\\/]/).pop()}`, "good", undefined, 8000);
      }
      closeDialog();
    } catch (e) {
      toast(`Couldn't export: ${e instanceof Error ? e.message : e}`, "bad", undefined, 9000);
    } finally {
      setBusy(false);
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
          <button className="btn" onClick={closeDialog}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => void go()} disabled={!ev.length || busy} data-testid="export-go">
            {busy ? "Exporting…" : kind === "render" ? "Render…" : "Export…"}
          </button>
        </>
      }
    >
      {!ev.length ? <div className="warnbox">The timeline is empty, so there's nothing to export yet.</div> : null}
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
            {mkv.length === 1 ? "1 recording is" : `${mkv.length} recordings are`} MKV. Firefight can make a lossless MP4 copy of each, next to the original (same quality, no re-encode, takes about a minute each). The XML then points at the MP4. The MKV is never changed or replaced.
          </p>
          <div className="row">
            <button className="btn" onClick={() => void makeCopies()} disabled={remuxing.length > 0}>
              {remuxing.length ? `Making copies… (${remuxing.length} left)` : "Make MP4 copies"}
            </button>
            <span className="faint">or export now with the MKV paths.</span>
          </div>
        </div>
      ) : null}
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
