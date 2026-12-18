/**
 * Audio track headers (§3.1/§3.2/§5): one per timeline track, beside its lane: colour bar, drag handle, A-number
 * and name (double-click or F2 to rename), Mute / Solo / Lock / Sync lock, volume, and a right-click menu
 * (colour, duplicate, delete, move, height, collapse, add track). Drag a header to reorder; a glowing line shows
 * where it will land. "+ Add track" sits under the last one.
 */
import { createPortal } from "react-dom";
import { useEffect, useState } from "react";
import type { TimelineTrack, TrackHeight } from "../../edit/model";
import { edit, openDialog, toast, useApp, doUndo } from "../../state/store";
import { importAudioDialog } from "../../tracks/importAudio";
import { addTrack, deleteTrack, duplicateTrack, moveTrack, setTrack, soloOnly } from "../../tracks/ops";
import { FREE_TEMPLATES, TRACK_SWATCHES } from "../../tracks/trackTable";
import { refreshGains } from "../playback/engine";
import { insertIndexAt, type Rows } from "./geometry";
import { sfx } from "../sfx";

interface Props {
  R: Rows;
  head: number;
  wrapTop: () => number;
  onScroll: (dy: number) => void;
}

/** Mixer switches and heights are quick changes (no undo step, like Premiere); the rest are undoable edits. */
const quick = (id: string, patch: Partial<TimelineTrack>) => {
  const h = useApp.getState().h;
  if (!h) return;
  const next = setTrack(h.present, id, patch);
  if (next === h.present) return;
  if ("volumeDb" in patch || "include" in patch || "syncLock" in patch) edit(() => next, "volumeDb" in patch ? "Track volume" : "include" in patch ? (patch.include ? "Switch track on" : "Switch track off") : "Sync lock");
  else useApp.setState({ h: { ...h, present: next }, dirty: true });
  refreshGains();
};

export function TrackHeaders({ R, head, wrapTop, onScroll }: Props) {
  const sel = useApp((s) => s.selTrack);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; t: TimelineTrack } | null>(null);
  const [drag, setDrag] = useState<{ id: string; y: number; to: number } | null>(null);
  const [addMenu, setAddMenu] = useState<{ x: number; y: number } | null>(null);
  const n = R.lanes.length;

  const startDrag = (e: React.PointerEvent, id: string) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const y = e.clientY - wrapTop();
    setDrag({ id, y, to: insertIndexAt(R, y) });
  };
  const moveDrag = (e: React.PointerEvent) => {
    if (!drag) return;
    const y = e.clientY - wrapTop();
    setDrag({ ...drag, y, to: insertIndexAt(R, y) });
  };
  const endDrag = () => {
    if (!drag) return;
    const d = drag;
    setDrag(null);
    if (edit((p) => moveTrack(p, d.id, d.to), "Move track")) sfx("drop");
  };
  const dropY = drag ? (drag.to < n ? R.lanes[drag.to]!.y - 1 : R.addY - 1) : 0;

  return (
    <div className="theads" style={{ width: head, top: 0 }} onWheel={(e) => onScroll(e.deltaY)} data-testid="track-headers">
      {R.lanes.map((l) => {
        const t = l.t;
        if (l.y + l.h < R.a1 || l.y > R.areaBottom) return null;
        const small = l.h < 22;
        return (
          <div
            key={t.id}
            className={`thead ${sel === t.id ? "sel" : ""} ${t.include ? "" : "off"} ${small ? "small" : ""} ${l.h >= 40 ? "tall" : ""} ${t.collapsed ? "collapsed" : ""}`}
            style={{ top: l.y, height: l.h, width: head, clipPath: `inset(${Math.max(0, R.a1 - l.y)}px 0 ${Math.max(0, l.y + l.h - R.areaBottom)}px 0)` }}
            onPointerDown={() => useApp.setState({ selTrack: t.id })}
            onContextMenu={(e) => {
              e.preventDefault();
              useApp.setState({ selTrack: t.id });
              setMenu({ x: e.clientX, y: e.clientY, t });
            }}
            data-testid={`thead-${l.i}`}
            title={t.kind === "source" ? `${t.name}: from your recording${t.sources.length === 1 ? "" : "s"}. Right-click for more.` : `${t.name}: your own track (music, sound effects…). Drop audio files on it. Right-click for more.`}
          >
            <span className="tbar" style={{ background: t.colour, boxShadow: sel === t.id ? `0 0 8px ${t.colour}` : undefined }} />
            <span className="tgrip" onPointerDown={(e) => startDrag(e, t.id)} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={() => setDrag(null)} aria-label={`Drag to move ${t.name}`} role="button" title="Drag to move this track">
              ⋮⋮
            </span>
            <span className="tlabel">
              {!small ? <span className="tid">A{l.i + 1}{t.kind === "free" ? " ✦" : ""}</span> : null}
              {renaming === t.id ? (
                <input
                  className="tname"
                  defaultValue={t.name}
                  autoFocus
                  maxLength={40}
                  aria-label="Track name"
                  data-testid="track-rename"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                    if (e.key === "Escape") setRenaming(null);
                    e.stopPropagation();
                  }}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    setRenaming(null);
                    if (v && v !== t.name) edit((p) => setTrack(p, t.id, { name: v }), "Rename track");
                  }}
                />
              ) : (
                <span className="tname" onDoubleClick={() => setRenaming(t.id)} data-testid={`tname-${l.i}`}>
                  {small ? `A${l.i + 1} ` : ""}
                  {t.name}
                </span>
              )}
            </span>
            <span className="tbtns">
              <button className={`tchip m ${t.mute ? "on" : ""}`} aria-pressed={t.mute} title="Mute (this track is silent while you edit; exports still include it)" onClick={() => quick(t.id, { mute: !t.mute })} data-testid={`mute-${l.i}`}>
                M
              </button>
              <button
                className={`tchip s ${t.solo ? "on" : ""}`}
                aria-pressed={t.solo}
                title="Solo (hear only soloed tracks). Alt+click: solo only this one"
                onClick={(e) => {
                  if (e.altKey) {
                    const h = useApp.getState().h;
                    if (h) useApp.setState({ h: { ...h, present: soloOnly(h.present, t.id) }, dirty: true });
                    refreshGains();
                  } else quick(t.id, { solo: !t.solo });
                }}
                data-testid={`solo-${l.i}`}
              >
                S
              </button>
              {!small ? (
                <button className={`tchip l ${t.locked ? "on" : ""}`} aria-pressed={t.locked} title="Lock (no edits on this track)" onClick={() => quick(t.id, { locked: !t.locked })}>
                  🔒︎
                </button>
              ) : null}
              {t.kind === "free" && !small ? (
                <button className={`tchip y ${t.syncLock ? "on" : ""}`} aria-pressed={t.syncLock} title="Sync lock: this track's clips stay lined up with the recordings when you cut or move them" onClick={() => quick(t.id, { syncLock: !t.syncLock })} data-testid={`sync-${l.i}`}>
                  ⇆
                </button>
              ) : null}
            </span>
            {l.h >= 40 ? (
              <input
                type="range"
                className="tvol"
                min={-24}
                max={12}
                step={0.5}
                defaultValue={t.volumeDb}
                key={`${t.id}:${t.volumeDb}`}
                aria-label={`${t.name} volume`}
                title={`Volume ${t.volumeDb > 0 ? "+" : ""}${t.volumeDb.toFixed(1)} dB (double-click: 0 dB)`}
                onPointerUp={(e) => quick(t.id, { volumeDb: Number((e.target as HTMLInputElement).value) })}
                onKeyUp={(e) => quick(t.id, { volumeDb: Number((e.target as HTMLInputElement).value) })}
                onDoubleClick={() => quick(t.id, { volumeDb: 0 })}
                data-testid={`vol-${l.i}`}
              />
            ) : null}
          </div>
        );
      })}
      {R.addY < R.areaBottom - 4 ? (
        <button className="taddbtn" style={{ top: Math.max(R.a1, R.addY + 2) }} onClick={(e) => setAddMenu({ x: e.clientX, y: e.clientY })} data-testid="add-track" title="Add a track for music, sound effects or voiceover (Ctrl+Shift+T)">
          + Add track
        </button>
      ) : null}
      {drag ? <div className="tdrop" style={{ top: dropY, width: "100vw" }} data-testid="track-drop-line" /> : null}
      {menu ? <TrackMenu at={menu} close={() => setMenu(null)} rename={() => setRenaming(menu.t.id)} /> : null}
      {addMenu ? <AddMenu at={addMenu} close={() => setAddMenu(null)} /> : null}
    </div>
  );
}

function useDismiss(close: () => void) {
  useEffect(() => {
    const h = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest(".menu")) close();
    };
    const k = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("pointerdown", h);
    window.addEventListener("keydown", k);
    return () => {
      window.removeEventListener("pointerdown", h);
      window.removeEventListener("keydown", k);
    };
  }, [close]);
}

export function addFromTemplate(name: string, at?: number) {
  let id = "";
  edit((p) => {
    const r = addTrack(p, name, at);
    id = r.id;
    return r.p;
  }, `Add ${name} track`);
  useApp.setState({ selTrack: id });
  sfx("pop");
  return id;
}

function AddMenu({ at, close }: { at: { x: number; y: number }; close: () => void }) {
  useDismiss(close);
  return createPortal(
    <div className="menu" style={{ position: "fixed", left: Math.min(window.innerWidth - 220, at.x), top: Math.min(window.innerHeight - 200, at.y) }} role="menu" data-testid="add-track-menu">
      {FREE_TEMPLATES.map((t) => (
        <button
          key={t.name}
          className="menu-item"
          onClick={() => {
            close();
            addFromTemplate(t.name);
          }}
        >
          <span>
            <span className="tag-dot" style={{ background: t.colour }} /> {t.name}
          </span>
        </button>
      ))}
    </div>,
    document.body,
  );
}

function TrackMenu({ at, close, rename }: { at: { x: number; y: number; t: TimelineTrack }; close: () => void; rename: () => void }) {
  useDismiss(close);
  const t = useApp((s) => s.h?.present.tracks?.find((x) => x.id === at.t.id)) ?? at.t;
  const tracks = useApp((s) => s.h?.present.tracks);
  const i = tracks?.indexOf(t) ?? 0;
  const n = tracks?.length ?? 0;
  const item = (label: string, f: () => void, key?: string, danger = false, testId?: string) => (
    <button
      className={`menu-item ${danger ? "danger" : ""}`}
      onClick={() => {
        close();
        f();
      }}
      data-testid={testId}
    >
      <span>{label}</span>
      {key ? <kbd>{key}</kbd> : null}
    </button>
  );
  const heights: [TrackHeight, string][] = [
    ["S", "Small"],
    ["M", "Medium"],
    ["L", "Large"],
  ];
  return createPortal(
    <div className="menu" style={{ position: "fixed", left: Math.min(window.innerWidth - 250, at.x), top: Math.min(window.innerHeight - 460, at.y) }} role="menu" data-testid="track-menu">
      {item("Rename", rename, "F2", false, "track-menu-rename")}
      <div className="menu-tags" role="group" aria-label="Colour">
        {TRACK_SWATCHES.map((c) => (
          <button key={c} className={`swatch ${t.colour === c ? "on" : ""}`} style={{ background: c }} aria-label={`Colour ${c}`} onClick={() => edit((p) => setTrack(p, t.id, { colour: c }), "Track colour")} data-testid={`swatch-${c.slice(1)}`} />
        ))}
      </div>
      <div className="menu-sep" />
      {t.kind === "free" ? item("Import audio onto this track…", () => void importAudioDialog(t.id), "Ctrl+Alt+I") : null}
      {t.kind === "free"
        ? item("Duplicate", () => {
            edit((p) => duplicateTrack(p, t.id).p, "Duplicate track");
          }, undefined, false, "track-menu-duplicate")
        : null}
      {item(t.include ? "Switch off (leave out of the sound and every export)" : "Switch on", () => quick(t.id, { include: !t.include }), undefined, false, "track-menu-include")}
      {i > 0 ? item("Move up", () => edit((p) => moveTrack(p, t.id, i - 1), "Move track")) : null}
      {i < n - 1 ? item("Move down", () => edit((p) => moveTrack(p, t.id, i + 2), "Move track")) : null}
      <div className="menu-sep" />
      <div className="menu-tags" role="group" aria-label="Height">
        {heights.map(([h, name]) => (
          <button key={h} className={`tag-btn ${t.height === h && !t.collapsed ? "on" : ""}`} onClick={() => quick(t.id, { height: h, collapsed: false })} data-testid={`height-${h}`}>
            {name}
          </button>
        ))}
        <button className={`tag-btn ${t.collapsed ? "on" : ""}`} onClick={() => quick(t.id, { collapsed: !t.collapsed })} data-testid="collapse">
          {t.collapsed ? "Expand" : "Collapse"}
        </button>
      </div>
      <div className="menu-sep" />
      {FREE_TEMPLATES.map((tp) => item(`Add ${tp.name} track below`, () => addFromTemplate(tp.name, i + 1)))}
      {t.kind === "free"
        ? item(
            "Delete track…",
            () => {
              const clips = (useApp.getState().h?.present.audioClips ?? []).filter((c) => c.trackId === t.id).length;
              const go = () => {
                if (edit((p) => deleteTrack(p, t.id), `Delete ${t.name}`)) toast(`Deleted ${t.name}.`, "info", [{ label: "Undo", run: doUndo }], 6000);
              };
              if (!clips) return go();
              openDialog({ kind: "confirm", title: `Delete ${t.name}?`, body: `Its ${clips} clip${clips === 1 ? "" : "s"} go too. Your audio files aren't touched, and Undo (Ctrl+Z) brings it all back.`, ok: "Delete track", danger: true, run: go });
            },
            "Del",
            true,
            "track-menu-delete",
          )
        : null}
    </div>,
    document.body,
  );
}
