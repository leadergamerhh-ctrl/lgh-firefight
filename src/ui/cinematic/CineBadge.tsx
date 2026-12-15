/**
 * Cinematic Open in the main bin (§B2): a small read-only "CINEMATIC" badge on HUD-free recordings, and the
 * right-click correction ("This is cinematic footage / This has a HUD"). Nothing else in the bin changes.
 */
import { useEffect } from "react";
import type { Project } from "../../edit/model";
import { cinematicVerdict, hudOverrides, setHudOverride, useCinematic } from "../../cinematic/store";

export function CineBadge({ mediaKey, p }: { mediaKey: string; p: Project }) {
  const shots = useCinematic((s) => s.shots);
  const v = cinematicVerdict(mediaKey, p, shots);
  if (!v?.cinematic) return null;
  const ix = shots[mediaKey];
  const title = v.byHayden ? "You marked this as cinematic footage (no HUD). Right-click to change." : `${Math.round((ix?.hudFree ?? 1) * 100)}% of this recording has no game HUD (like a Replay Mode capture). Right-click to correct it.`;
  return (
    <span className="chip cine" data-testid="cine-badge" title={title}>
      CINEMATIC{v.byHayden ? " ✓" : ""}
    </span>
  );
}

export interface CineMenuAt {
  key: string;
  x: number;
  y: number;
}

export function CineMenu({ at, p, close }: { at: CineMenuAt; p: Project; close: () => void }) {
  const o = hudOverrides(p)[at.key];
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
  const item = (label: string, on: boolean, f: () => void, testid: string) => (
    <button
      className={`menu-item ${on ? "on" : ""}`}
      role="menuitemradio"
      aria-checked={on}
      data-testid={testid}
      onClick={() => {
        close();
        f();
      }}
    >
      <span>{label}</span>
      {on ? <span aria-hidden>✓</span> : null}
    </button>
  );
  return (
    <div className="menu" style={{ left: Math.min(window.innerWidth - 240, at.x), top: Math.min(window.innerHeight - 160, at.y) }} role="menu" data-testid="cine-menu">
      <div className="menu-label faint">Cinematic Open</div>
      {item("This is cinematic footage", o === "none", () => setHudOverride(at.key, "none"), "cine-mark-cinematic")}
      {item("This has a HUD", o === "full", () => setHudOverride(at.key, "full"), "cine-mark-hud")}
      {item("Let the shot finder decide", !o, () => setHudOverride(at.key, null), "cine-mark-auto")}
    </div>
  );
}
