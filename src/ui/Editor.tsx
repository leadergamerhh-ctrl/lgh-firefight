/** The editor: top bar, the four panels (resizable, ` maximises the one under the mouse), jobs drawer. */
import { Wordmark } from "./Wordmark";
import { useEffect, useRef, useState } from "react";
import { usePlay } from "../state/playhead";
import { openDialog, save, useApp } from "../state/store";
import { Bin } from "./Bin";
import { run } from "./commands";
import { Inspector } from "./Inspector";
import { JobsDrawer } from "./Jobs";
import { Logo } from "./Logo";
import { Timeline } from "./timeline/Timeline";
import { Viewer } from "./Viewer";
import { prettyKey, type Action } from "../state/keys";
import { ArrowLeftRight, Clapperboard, Command, Keyboard, ListChecks, Redo2, Settings, Undo2, Zap } from "lucide-react";
import { Ic } from "./Icon";
import { useCinematic } from "../cinematic/store";
import { CinematicOpen } from "./cinematic/CinematicOpen";

/** File ▾: New, Open, Save, Save as, Export, Backups, back to the start screen. Keyboard: Enter/Space opens, arrows move. */
function FileMenu() {
  const [open, setOpen] = useState(false);
  const km = useApp((s) => s.keymap);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", away);
    box.current?.querySelector<HTMLButtonElement>(".menu-item")?.focus();
    return () => window.removeEventListener("pointerdown", away);
  }, [open]);
  const items: { label: string; action?: Action; go: () => void }[] = [
    { label: "New project", action: "newProject", go: () => run("newProject") },
    { label: "Open project…", action: "openProject", go: () => run("openProject") },
    { label: "Save", action: "save", go: () => run("save") },
    { label: "Save as…", action: "saveAs", go: () => run("saveAs") },
    { label: "Add recordings…", action: "import", go: () => run("import") },
    { label: "Export…", action: "export", go: () => run("export") },
    { label: "Backups…", go: () => openDialog({ kind: "backups" }) },
    {
      label: "Close project (start screen)",
      go: () => void save().finally(() => useApp.setState({ screen: "start", swipe: false })),
    },
  ];
  return (
    <div className="file-menu" ref={box}>
      <button
        className={`btn small ghost ${open ? "on" : ""}`}
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="file-menu"
      >
        File ▾
      </button>
      {open ? (
        <div
          className="menu"
          role="menu"
          onKeyDown={(e) => {
            const all = Array.from(box.current?.querySelectorAll<HTMLButtonElement>(".menu-item") ?? []);
            const i = all.indexOf(document.activeElement as HTMLButtonElement);
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              e.stopPropagation();
              all[(i + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
            } else if (e.key === "Escape") {
              e.stopPropagation();
              setOpen(false);
            }
          }}
        >
          {items.map((x) => (
            <button
              key={x.label}
              role="menuitem"
              className="menu-item"
              onClick={() => {
                setOpen(false);
                x.go();
              }}
            >
              <span>{x.label}</span>
              {x.action && km[x.action][0] ? <kbd>{prettyKey(km[x.action][0]!)}</kbd> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

const SIZES_KEY = "ff-panels";
const load = (): { bin: number; insp: number; tl: number } => {
  try {
    return { bin: 280, insp: 330, tl: 300, ...JSON.parse(localStorage.getItem(SIZES_KEY) ?? "{}") };
  } catch {
    return { bin: 280, insp: 330, tl: 300 };
  }
};

export function Editor() {
  const max = useApp((s) => s.maximised);
  const [sz, setSz] = useState(load);
  const drag = useRef<{ which: "bin" | "insp" | "tl"; x: number; y: number; v: number } | null>(null);
  useEffect(() => {
    try {
      localStorage.setItem(SIZES_KEY, JSON.stringify(sz));
    } catch {
      /* private mode */
    }
  }, [sz]);
  const startDrag = (which: "bin" | "insp" | "tl") => (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { which, x: e.clientX, y: e.clientY, v: sz[which] };
  };
  const onDrag = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const v =
      d.which === "bin"
        ? d.v + (e.clientX - d.x)
        : d.which === "insp"
          ? d.v - (e.clientX - d.x)
          : d.v - (e.clientY - d.y);
    const lim = d.which === "tl" ? [180, window.innerHeight - 260] : [200, Math.max(220, window.innerWidth / 2 - 200)];
    setSz((s) => ({ ...s, [d.which]: Math.round(Math.max(lim[0]!, Math.min(lim[1]!, v))) }));
  };
  const endDrag = () => (drag.current = null);
  const ws = useCinematic((s) => s.ws);
  // Closing the project (or opening another) always comes back to the edit.
  useEffect(() => () => useCinematic.setState({ ws: "edit", sel: null, shotList: false }), []);
  return (
    <div className="app">
      <TopBar />
      {ws === "cinematic" ? (
        <CinematicOpen />
      ) : (
        <div
          className={`workspace ${max ? `max-${max}` : ""}`}
          style={{
            ["--bin-w" as string]: `${sz.bin}px`,
            ["--insp-w" as string]: `${sz.insp}px`,
            ["--tl-h" as string]: `${sz.tl}px`,
          }}
          onPointerMove={onDrag}
          onPointerUp={endDrag}
          data-testid="workspace"
        >
          <Bin />
          <div
            className="splitter v split-a"
            onPointerDown={startDrag("bin")}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize bin"
          />
          <Viewer />
          <div
            className="splitter v split-b"
            onPointerDown={startDrag("insp")}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize inspector"
          />
          <Inspector />
          <div
            className="splitter h split-c"
            onPointerDown={startDrag("tl")}
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize timeline"
          />
          <Timeline />
        </div>
      )}
      <JobsDrawer />
    </div>
  );
}

function TopBar() {
  const name = useApp((s) => s.h?.present.name ?? "");
  const dirty = useApp((s) => s.dirty);
  const savedAt = useApp((s) => s.savedAt);
  const path = useApp((s) => s.projectPath);
  const canUndo = useApp((s) => !!s.h?.past.length);
  const canRedo = useApp((s) => !!s.h?.future.length);
  const undoLabel = useApp((s) => s.h?.label);
  const jobs = useApp((s) => s.jobs);
  const reel = usePlay((s) => s.fightReel);
  const ws = useCinematic((s) => s.ws);
  const live = jobs.filter((j) => ["running", "queued", "held", "paused"].includes(j.status.state));
  const failed = jobs.filter((j) => j.status.state === "failed").length;
  const running = jobs.find((j) => j.status.state === "running");
  return (
    <header className="topbar">
      <div className="brand">
        <Logo size={20} busy={!!running} />
        <Wordmark size="sm" sub={null} />
      </div>
      <FileMenu />
      <button
        className="proj-name"
        onClick={() => openDialog({ kind: "rename", what: "project", value: name })}
        title={path ?? "Not saved yet"}
        data-testid="project-name"
      >
        {name || "Untitled"}
      </button>
      <span
        className={`save-state ${dirty ? "dirty" : ""}`}
        data-testid="save-state"
        title={path ?? "Not saved yet: autosave keeps a recovery copy"}
      >
        {dirty
          ? "● Saving…"
          : path
            ? `Saved${savedAt ? ` ${new Date(savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}`
            : "Not saved yet"}
      </span>
      <span className="sep" />
      <button
        className="btn small ghost"
        onClick={() => run("undo")}
        disabled={!canUndo}
        title={canUndo ? `Undo: ${undoLabel} (Ctrl+Z)` : "Undo (Ctrl+Z)"}
        aria-label="Undo"
      >
        <Ic i={Undo2} />
      </button>
      <button
        className="btn small ghost"
        onClick={() => run("redo")}
        disabled={!canRedo}
        title="Redo (Ctrl+Shift+Z)"
        aria-label="Redo"
      >
        <Ic i={Redo2} />
      </button>
      <span className="sep" />
      <div className="seg ws-tabs" role="tablist" aria-label="Workspace">
        <button
          role="tab"
          aria-selected={ws === "edit"}
          className={`btn small ${ws === "edit" ? "on" : ""}`}
          onClick={() => ws !== "edit" && run("cinematic")}
          data-testid="ws-edit"
        >
          Edit
        </button>
        <button
          role="tab"
          aria-selected={ws === "cinematic"}
          className={`btn small ${ws === "cinematic" ? "on" : ""}`}
          onClick={() => ws !== "cinematic" && run("cinematic")}
          title="Cinematic Open: plan and build the intro (Alt+O)"
          data-testid="ws-cinematic"
        >
          <Ic i={Clapperboard} /> Cinematic Open
        </button>
      </div>
      {ws === "edit" ? (
        <>
          <span className="sep" />
          <button className="btn small" onClick={() => run("swipe")} title="Swipe review (R)" data-testid="open-swipe">
            <Ic i={ArrowLeftRight} /> Swipe review
          </button>
          <button className="btn small" onClick={() => run("autoRoughCut")} title="Auto rough cut (Ctrl+Shift+R)">
            <Ic i={Zap} /> Auto rough cut
          </button>
        </>
      ) : null}
      {reel ? <span className="chip busy">FIGHT REEL</span> : null}
      <span className="grow" />
      <button
        className={`btn small ${live.length ? "on" : ""}`}
        onClick={() => useApp.setState((s) => ({ jobsOpen: !s.jobsOpen }))}
        title="Background jobs"
        data-testid="jobs-button"
      >
        {running ? <Logo size={16} busy /> : <Ic i={ListChecks} />} Jobs{live.length ? ` · ${live.length}` : ""}
        {failed ? <span className="chip bad">{failed}</span> : null}
      </button>
      <button className="btn small" onClick={() => void save()} title="Save (Ctrl+S)">
        Save
      </button>
      <button
        className="btn small primary"
        onClick={() => run("export")}
        title="Export (Ctrl+E)"
        data-testid="open-export"
      >
        Export
      </button>
      <button
        className="btn small ghost icon-btn"
        onClick={() => openDialog({ kind: "palette" })}
        title="Commands (Ctrl+P)"
        aria-label="Commands"
      >
        <Ic i={Command} />
      </button>
      <button
        className="btn small ghost icon-btn"
        onClick={() => openDialog({ kind: "settings" })}
        title="Settings"
        aria-label="Settings"
      >
        <Ic i={Settings} />
      </button>
      <button
        className="btn small ghost icon-btn"
        onClick={() => run("help")}
        title="Keyboard shortcuts (?)"
        aria-label="Keyboard shortcuts"
      >
        <Ic i={Keyboard} />
      </button>
    </header>
  );
}
