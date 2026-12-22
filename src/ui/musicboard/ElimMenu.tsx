/** Right-click on an elim crosshair. A possible one offers yes or no; an elim offers the drop, the lesson and a nudge. */
import { useEffect } from "react";
import { f2ms, hms, type Project } from "../../edit/model";
import { project } from "../../state/store";
import { elimWord, isElim } from "../../musicboard/elims/ops";
import { whereFrom } from "../../musicboard/elims/review";
import { confirmElim, elimById, elimsIn, heroElim, NO_GAME_TRACK, nudgeElim, gameTrackOf, placedNow, rejectElim, removeElim, teachFrom } from "../../musicboard/elims/store";
import { fightRanges, rangeOf, type MusicRange } from "../../musicboard/engine/range";
import { selectionRange } from "../../musicboard/swipe/commands";

/** The range an elim belongs to: the one on the panel when it's in there, else its fight, else its clip. */
export function rangeAround(p: Project, clipId: string): MusicRange | null {
  const now = selectionRange(p);
  if (now?.clipIds.includes(clipId)) return now;
  return fightRanges(p).find((r) => r.clipIds.includes(clipId)) ?? rangeOf(p, [clipId]);
}

export interface EMenu {
  x: number;
  y: number;
  id: string;
}

export function ElimMenu({ menu, close }: { menu: EMenu; close: () => void }) {
  const p = project();
  const e = elimById(p, menu.id);
  const at = placedNow(p).find((x) => x.elim.id === menu.id);
  useEffect(() => {
    const h = (ev: PointerEvent) => {
      if (!(ev.target as HTMLElement).closest(".menu")) close();
    };
    const k = (ev: KeyboardEvent) => ev.key === "Escape" && close();
    window.addEventListener("pointerdown", h);
    window.addEventListener("keydown", k);
    return () => {
      window.removeEventListener("pointerdown", h);
      window.removeEventListener("keydown", k);
    };
  }, [close]);
  if (!e || !at) return null;
  const item = (label: string, f: () => void, testId: string, o: { danger?: boolean; disabled?: boolean; title?: string } = {}) => (
    <button
      className={`menu-item ${o.danger ? "danger" : ""}`}
      disabled={o.disabled}
      title={o.title}
      onClick={() => {
        close();
        f();
      }}
      data-testid={testId}
    >
      <span>{label}</span>
    </button>
  );
  const sure = isElim(e);
  const m = p.media.find((x) => x.key === e.mediaKey);
  const noGame = !m || gameTrackOf(m) === null;
  const r = rangeAround(p, at.clipId);
  const inRange = r ? elimsIn(p, r).map((x) => x.elim.id) : [];
  return (
    <div className="menu" style={{ left: Math.min(window.innerWidth - 270, menu.x), top: Math.min(window.innerHeight - 260, menu.y) }} role="menu" data-testid="elim-menu">
      <div className="menu-label faint">
        {elimWord(e)} · {hms(f2ms(at.seqF, p.seq.fps))}
        {e.hero ? " · ★ drop here" : ""}
      </div>
      {sure ? (
        <>
          {e.hero ? item("Let the drop go on the last elim", () => heroElim(e.id, inRange, false), "elim-unhero") : item("Put the drop here", () => heroElim(e.id, inRange, true), "elim-hero", { title: "The song's drop lands on this elim. One per fight." })}
          {item("This is what an elim sounds like", () => void teachFrom(e.id), "elim-teach", { disabled: noGame, title: noGame ? NO_GAME_TRACK : "Learns the sound here and listens for it in your recordings. Everything it finds is a possible elim until you say yes." })}
          <div className="menu-sep" />
          {item("Move one frame earlier", () => nudgeElim(e.id, -1), "elim-earlier")}
          {item("Move one frame later", () => nudgeElim(e.id, 1), "elim-later")}
          <div className="menu-sep" />
          {item("Remove the mark", () => removeElim(e.id), "elim-remove", { danger: true })}
        </>
      ) : (
        <>
          <div className="menu-label faint">{whereFrom(e)}</div>
          {item("It's an elim", () => confirmElim(e.id), "elim-yes")}
          {item("Not an elim", () => rejectElim(e.id), "elim-no")}
        </>
      )}
    </div>
  );
}
