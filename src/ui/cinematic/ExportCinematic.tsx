/**
 * The Export dialog's Cinematic Open section (§B9), shown only for the Premiere XML and only when an intro has been
 * built. Ticked, the intro goes out as its own file and its own sequence next to the main XML; the main XML's bytes
 * never change.
 */
import type { Project } from "../../edit/model";
import { toCinematicXmeml } from "../../export/cinematicXml";
import { activeOf, versionsOf } from "../../cinematic/intro";
import type { MusicAnalysis } from "../../cinematic/music";
import type { IntroVersion } from "../../cinematic/types";

export interface CineExportChoice {
  on: boolean;
  /** "" = the version open in the tab. */
  versionId: string;
  bars: boolean;
}

export const CINE_DEFAULT: CineExportChoice = { on: true, versionId: "", bars: false };

/** Versions that have been built (only those can be exported). */
export function builtVersions(p: Project): IntroVersion[] {
  return versionsOf(p).filter((v) => v.built);
}

export function chosenVersion(p: Project, c: CineExportChoice): IntroVersion | null {
  const vs = builtVersions(p);
  return vs.find((v) => v.id === c.versionId) ?? vs.find((v) => v.id === activeOf(p)?.id) ?? vs[0] ?? null;
}

/** The path of the intro's file next to the main XML. */
export function cinePath(mainPath: string, v: IntroVersion): string {
  return `${mainPath.replace(/\.xml$/i, "")} - Cinematic Open - ${v.name.replace(/[\\/:*?"<>|]/g, "_")}.xml`;
}

export function cineXml(p: Project, v: IntroVersion, c: CineExportChoice, offline: ReadonlySet<string>, analyses: Readonly<Record<string, MusicAnalysis>>) {
  return toCinematicXmeml(p, v, { barMarkers: c.bars, offline, analysis: v.music ? (analyses[v.music.key] ?? null) : null });
}

export function ExportCinematic({ p, choice, set }: { p: Project; choice: CineExportChoice; set: (c: CineExportChoice) => void }) {
  const vs = builtVersions(p);
  const v = chosenVersion(p, choice);
  if (!v) return null;
  return (
    <div className="export-sfx export-cine" data-testid="export-cine">
      <label className="row">
        <input type="checkbox" checked={choice.on} onChange={(e) => set({ ...choice, on: e.target.checked })} data-testid="export-cine-on" />
        <b>Cinematic Open</b>
        <span className="dim grow">{choice.on ? `also saved as its own sequence, “Cinematic Open – ${v.name}”` : "not included"}</span>
      </label>
      {choice.on ? (
        <div className="export-sfx-opts">
          {vs.length > 1 ? (
            <label className="row">
              Version
              <select value={v.id} onChange={(e) => set({ ...choice, versionId: e.target.value })} data-testid="export-cine-version">
                {vs.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="row">
            <input type="checkbox" checked={choice.bars} onChange={(e) => set({ ...choice, bars: e.target.checked })} data-testid="export-cine-bars" /> A marker on every bar
          </label>
          <p className="faint">A separate file next to the main XML. Your main sequence is exported exactly as before.</p>
        </div>
      ) : null}
    </div>
  );
}
