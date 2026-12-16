/**
 * The editor's panel sizes (bin width, inspector width, timeline height), remembered on this PC. Workspaces
 * (Settings → Workspaces, Alt+1…Alt+9) set them; dragging a splitter changes them.
 */
import { create } from "zustand";

export interface PanelSizes {
  bin: number;
  insp: number;
  tl: number;
}

const KEY = "ff-panels";
export const DEFAULT_PANELS: PanelSizes = { bin: 280, insp: 330, tl: 300 };

function load(): PanelSizes {
  try {
    return { ...DEFAULT_PANELS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return DEFAULT_PANELS;
  }
}

export const usePanels = create<PanelSizes>(load);

export function setPanels(patch: Partial<PanelSizes>) {
  usePanels.setState(patch);
  try {
    localStorage.setItem(KEY, JSON.stringify(usePanels.getState()));
  } catch {
    /* private mode: sizes just aren't remembered */
  }
}
