/** Workspaces (Settings → Workspaces, Alt+1…Alt+9): named panel layouts. */
import { useCallout } from "../state/callout";
import { toast, useApp } from "../state/store";
import { setPanels, usePanels } from "../ui/panels";
import { custom, setCustom } from "./store";
import { freeName, newId, type WorkspaceLayout } from "./schema";

/** The layout on screen now (sizes at 100 % interface size). */
export function currentLayout(): Omit<WorkspaceLayout, "id" | "name"> {
  const p = usePanels.getState();
  return { bin: p.bin, insp: p.insp, tl: p.tl, tab: useCallout.getState().tab };
}

export function applyWorkspace(w: WorkspaceLayout) {
  setPanels({ bin: w.bin, insp: w.insp, tl: w.tl });
  useCallout.setState({ tab: w.tab });
  useApp.setState({ maximised: null });
}

/** Alt+N: the Nth workspace. */
export function switchWorkspace(n: number) {
  const w = custom().workspaces[n - 1];
  if (!w) return toast(`No workspace ${n} yet. Save one in Settings → Workspaces.`);
  applyWorkspace(w);
  toast(`Workspace: ${w.name}`, "info", undefined, 1500);
}

export function saveWorkspace(name: string): WorkspaceLayout {
  const ws = custom().workspaces;
  const w: WorkspaceLayout = { id: newId("w", ws), name: freeName(name, ws), ...currentLayout() };
  setCustom({ workspaces: [...ws, w] });
  return w;
}

/** Overwrites a workspace with what's on screen now (its name stays). */
export function updateWorkspace(id: string) {
  setCustom({ workspaces: custom().workspaces.map((w) => (w.id === id ? { ...w, ...currentLayout() } : w)) });
}

export function removeWorkspace(id: string) {
  setCustom({ workspaces: custom().workspaces.filter((w) => w.id !== id || w.builtIn) });
}

export function renameWorkspace(id: string, name: string) {
  const ws = custom().workspaces;
  setCustom({ workspaces: ws.map((w) => (w.id === id && !w.builtIn ? { ...w, name: freeName(name, ws.filter((x) => x.id !== id)) } : w)) });
}

export function moveWorkspace(id: string, by: -1 | 1) {
  const ws = [...custom().workspaces];
  const i = ws.findIndex((w) => w.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= ws.length) return;
  [ws[i], ws[j]] = [ws[j]!, ws[i]!];
  setCustom({ workspaces: ws });
}
