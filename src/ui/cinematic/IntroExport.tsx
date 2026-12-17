/**
 * Getting the intro out (§B9), in the tab's header: Send to timeline (start or playhead, one undo, replace the last
 * one), and Export ▾ with the Premiere sequence, the edit list and a preview MP4. Every file goes where Hayden picks.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { backend } from "../../backend";
import { fpsValue, f2ms, type Project } from "../../edit/model";
import { checkXmeml } from "../../export/check";
import { introAssets, writeCaptions, writeOverlays } from "../../cinematic/overlays";
import { dropBehindCards } from "../../cinematic/treatments";
import { captionsFor } from "../../cinematic/narrationStore";
import { renderEffects } from "../../cinematic/effects";
import { toCinematicXmeml } from "../../export/cinematicXml";
import { editListCsv, editListMd } from "../../export/cinematicEditList";
import { sendToTimeline } from "../../cinematic/commands";
import { hasIntroOnTimeline, msToF, planIntro } from "../../cinematic/exportPlan";
import { activeOf, styleById } from "../../cinematic/intro";
import { useMusic } from "../../cinematic/musicStore";
import { myStyles } from "../../cinematic/commands";
import { usePlay } from "../../state/playhead";
import { toast, useApp } from "../../state/store";
import { audible, roleOf, streamOn, tracksOf } from "../../tracks/trackTable";
import type { RenderSegment } from "../../backend/types";
import { approvedIntroSounds } from "./ExportCinematic";

const WEB = import.meta.env.VITE_WEB === "1";

/** Recordings Eclipse Slash can't find right now (their shots are left out and listed). */
export function useOfflineMedia(): ReadonlySet<string> {
  const media = useApp((s) => s.media);
  return useMemo(() => new Set(Object.entries(media).flatMap(([k, m]) => (m?.view?.offline ? [k] : []))), [media]);
}

const safe = (s: string) => s.replace(/[\\/:*?"<>|]/g, "_");

/** The preview render: one segment per shot (black for gaps and cards on their own), the song under everything. */
export function introRender(p: Project, offline: ReadonlySet<string>, out: string): { out: string; segments: RenderSegment[]; height: number; fps: number; letterbox: boolean; vignette: number; music?: { key: string; offsetMs: number; db: number; fadeOutMs: number }; overlays?: { path: string; startMs: number; endMs: number }[] } | null {
  const v = activeOf(p);
  if (!v?.built) return null;
  const plan = planIntro(p, v.built, offline);
  const style = styleById(v.styleId, myStyles());
  const fps = fpsValue(plan.fps);
  const tracks = p.tracks ? tracksOf(p) : [];
  const loud = audible(tracks);
  const segs: RenderSegment[] = [];
  let at = 0;
  const black = (frames: number) => frames > 0 && segs.push({ key: "", inMs: 0, outMs: Math.round(f2ms(frames, plan.fps)), audio: [], audioDb: [], speed: 1 });
  const fade = (v.music?.fix.ending ?? style.ending) === "fade";
  plan.shots.forEach((s) => {
    black(s.seqIn - at);
    const streams = [...new Set(tracks.filter((t) => loud.has(t.id)).map((t) => streamOn(t, s.media.key)).filter((x): x is number => x !== null))].sort((a, b) => a - b);
    const inMs = Math.round(f2ms(s.inF, s.media.fps));
    const lenMs = f2ms(s.seqOut - s.seqIn, plan.fps) * s.speed;
    segs.push({ key: s.media.key, inMs, outMs: Math.round(inMs + lenMs), audio: streams, audioDb: streams.map((x) => (roleOf(s.media, x) === "mic" ? s.slot.micDb : s.slot.gameDb)), speed: s.speed, grade: s.slot.grade === "auto" ? (s.slot.family ?? undefined) : s.slot.grade });
    at = s.seqOut;
  });
  black(plan.lengthF - at);
  if (fade && segs.length) segs[segs.length - 1]!.fadeOutMs = 2000;
  const m = v.music;
  return { out, segments: segs, height: 1080, fps, letterbox: style.letterbox, vignette: style.vignette, music: m ? { key: m.key, offsetMs: m.fix.offsetMs ?? 0, db: 0, fadeOutMs: fade ? 2000 : 0 } : undefined };
}

export function IntroExport() {
  const p = useApp((s) => s.h?.present ?? null);
  const analyses = useMusic((s) => s.analyses);
  const offline = useOfflineMedia();
  const [open, setOpen] = useState<"send" | "export" | null>(null);
  const [replace, setReplace] = useState(true);
  const [bars, setBars] = useState(false);
  const [sfxTrack, setSfxTrack] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(null);
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [open]);
  const v = activeOf(p);
  if (!p || !v?.built) return null;
  const had = hasIntroOnTimeline(p);
  const base = `${safe(p.name || "Eclipse Slash")} - Cinematic Open - ${safe(v.name)}`;

  const send = (where: "start" | "playhead") => {
    setOpen(null);
    sendToTimeline(where, had && replace, usePlay.getState().frame, offline);
  };
  const premiere = async () => {
    setOpen(null);
    const path = await backend.saveAs({ title: "Export the intro to Premiere", defaultPath: `${base}.xml`, ext: "xml", name: "Premiere XML" });
    if (!path) return;
    try {
      const ov = await introAssets(p, v, styleById(v.styleId, myStyles()), path, offline, useApp.getState().settings.cinematic?.tagline, (m) => toast(m, "info", undefined, 4000), captionsFor(v));
      const { xml, notes } = toCinematicXmeml(p, v, { barMarkers: bars, offline, analysis: v.music ? (analyses[v.music.key] ?? null) : null, overlays: ov.overlays, cardNotes: ov.cardNotes, extraMarkers: ov.extraMarkers, sfxTrack });
      notes.push(...ov.notes);
      const problems = checkXmeml(xml, undefined, { allowMkv: true });
      if (problems.length) throw new Error(`The XML failed its own check: ${problems.join("; ")}`);
      await backend.exportWrite(path, xml);
      toast(`Exported ${path.split(/[\\/]/).pop()}: a separate "Cinematic Open – ${v.name}" sequence.${notes.length ? ` ${notes.join(" ")}` : ""}`, "good", undefined, 9000);
    } catch (e) {
      toast(`Couldn't export: ${e instanceof Error ? e.message : e}`, "bad", undefined, 9000);
    }
  };
  const editList = async () => {
    setOpen(null);
    const path = await backend.saveAs({ title: "Save the intro's edit list", defaultPath: `${base} - edit list.md`, ext: "md", name: "Markdown" });
    if (!path) return;
    const csv = path.replace(/\.md$/i, "") + ".csv";
    try {
      await backend.exportWrite(path, editListMd(p, v, offline));
      await backend.exportWrite(csv, editListCsv(p, v, offline));
      toast(`Saved ${path.split(/[\\/]/).pop()} and ${csv.split(/[\\/]/).pop()}`, "good", undefined, 8000);
    } catch (e) {
      toast(`Couldn't save: ${e instanceof Error ? e.message : e}`, "bad", undefined, 9000);
    }
  };
  const render = async () => {
    setOpen(null);
    const path = await backend.saveAs({ title: "Render the intro preview", defaultPath: `${base} - preview.mp4`, ext: "mp4", name: "MP4 video" });
    if (!path) return;
    const params = introRender(p, offline, path);
    if (!params) return;
    try {
      // Story cards and effect clips (sketch, comic burst + stickers) are drawn into the preview too; the letterbox
      // and vignette are already part of the render itself.
      const stem = path.replace(/\.mp4$/i, "");
      const style = styleById(v.styleId, myStyles());
      const step = (m: string) => toast(m, "info", undefined, 4000);
      const tagline = useApp.getState().settings.cinematic?.tagline;
      const cards = await writeOverlays(p, v, style, `${stem}.xml`, tagline, step);
      const fx = await renderEffects(p, v, style, stem, offline, step, tagline);
      const caps = await writeCaptions(v, stem, captionsFor(v));
      const over = [...fx.overlays, ...dropBehindCards(cards.overlays, v.built?.cards ?? [], fx.behindCards).filter((o) => o.track !== "Look"), ...caps.overlays];
      if (over.length) params.overlays = over.map((o) => ({ path: o.path, startMs: o.startMs, endMs: o.endMs }));
      await backend.exportRender(params);
      useApp.setState({ jobsOpen: true });
      toast("Rendering the intro preview in the background (1080p).", "info");
    } catch (e) {
      toast(`Couldn't render: ${e instanceof Error ? e.message : e}`, "bad", undefined, 9000);
    }
  };
  const frames = msToF(v.built.lengthMs, p.seq.fps);

  return (
    <div className="row cine-export" ref={box}>
      <div className="cine-pop-wrap">
        <button className={`btn ${open === "send" ? "on" : ""}`} onClick={() => setOpen(open === "send" ? null : "send")} aria-haspopup="menu" aria-expanded={open === "send"} data-testid="cine-send">
          Send to timeline ▾
        </button>
        {open === "send" ? (
          <div className="menu cine-pop" role="menu" data-testid="cine-send-menu">
            <button className="menu-item" role="menuitem" onClick={() => send("start")} data-testid="cine-send-start">
              At the start of the timeline
            </button>
            <button className="menu-item" role="menuitem" onClick={() => send("playhead")} data-testid="cine-send-playhead">
              At the playhead
            </button>
            {had ? (
              <label className="menu-item cine-check">
                <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} data-testid="cine-send-replace" /> Replace the intro I sent before
              </label>
            ) : null}
            <span className="menu-label faint">{(frames / fpsValue(p.seq.fps)).toFixed(1)} s · one undo (Ctrl+Z) takes it back</span>
          </div>
        ) : null}
      </div>
      <div className="cine-pop-wrap">
        <button className={`btn ${open === "export" ? "on" : ""}`} onClick={() => setOpen(open === "export" ? null : "export")} aria-haspopup="menu" aria-expanded={open === "export"} data-testid="cine-export">
          Export ▾
        </button>
        {open === "export" ? (
          <div className="menu cine-pop" role="menu" data-testid="cine-export-menu">
            <button className="menu-item" role="menuitem" onClick={() => void premiere()} data-testid="cine-export-premiere">
              Premiere Pro sequence (.xml)
            </button>
            <label className="menu-item cine-check">
              <input type="checkbox" checked={bars} onChange={(e) => setBars(e.target.checked)} data-testid="cine-export-bars" /> A marker on every bar
            </label>
            {approvedIntroSounds(v) ? (
              <label className="menu-item cine-check">
                <input type="checkbox" checked={sfxTrack} onChange={(e) => setSfxTrack(e.target.checked)} data-testid="cine-export-sfx" /> Approved sounds on an SFX · Intro track
              </label>
            ) : null}
            <button className="menu-item" role="menuitem" onClick={() => void editList()} data-testid="cine-export-editlist">
              Edit list (.md + .csv)
            </button>
            {WEB ? null : (
              <button className="menu-item" role="menuitem" onClick={() => void render()} data-testid="cine-export-render">
                Render preview MP4 (1080p)
              </button>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
