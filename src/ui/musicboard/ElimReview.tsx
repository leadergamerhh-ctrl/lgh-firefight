/**
 * The elim check: one possible elim at a time, played from 2 s before to 1 s after in the monitor. The same swipe
 * directions as clip swipe review; every answer is one undo step. Only "It's an elim" makes it an elim.
 */
import { useEffect, useRef, useState } from "react";
import type { Project } from "../../edit/model";
import { doUndo, useApp } from "../../state/store";
import { usePlay } from "../../state/playhead";
import { useCustom } from "../../settings/store";
import { DIR_ARROW, DIRS, type Dir } from "../../swipe/deck";
import { pollGamepads } from "../../swipe/gamepad";
import { ANSWER_NAME, answerDirs, nextToCheck, whereFrom, type ElimAnswer } from "../../musicboard/elims/review";
import { confirmElim, elimsIn, rejectElim } from "../../musicboard/elims/store";
import type { MusicRange } from "../../musicboard/engine/range";
import { stopTrying } from "../../musicboard/preview/hearMusic";
import { fpsOf } from "../../musicboard/track";
import { hms, f2ms } from "../../edit/model";
import * as engine from "../playback/engine";
import { sfx as uiSound } from "../sfx";
import { useCardSwipe } from "../sfxboard/swipepicks/useCardSwipe";

/** Plays −2 s … +1 s around a frame, then stops. */
function playAround(p: Project, f: number): () => void {
  const fps = fpsOf(p);
  const to = f + fps;
  stopTrying();
  if (usePlay.getState().playing) engine.stop();
  let live = true;
  void engine.seek(Math.max(0, Math.round(f - 2 * fps))).then(() => live && engine.play());
  const un = usePlay.subscribe((s) => {
    if (live && s.playing && s.frame >= to) engine.stop();
  });
  return () => {
    live = false;
    un();
    if (usePlay.getState().playing) engine.stop();
  };
}

export function ElimReview({ p, range, onDone }: { p: Project; range: MusicRange; onDone: () => void }) {
  const clipDirs = useCustom((s) => s.c.swipe.dirs);
  const dirs = answerDirs(clipDirs);
  const reduce = useApp((s) => s.prefs.reduceMotion);
  const [later, setLater] = useState<ReadonlySet<string>>(new Set());
  const [again, setAgain] = useState(0);
  const [count, setCount] = useState({ yes: 0, no: 0 });
  const box = useRef<HTMLDivElement>(null);
  const here = elimsIn(p, range);
  const left = here.filter((e) => e.elim.status === "possible" && !later.has(e.elim.id)).length;
  const cur = nextToCheck(here, later);
  const id = cur?.elim.id ?? null;
  const at = cur?.seqF ?? 0;

  useEffect(() => {
    box.current?.focus();
  }, []);
  useEffect(() => {
    if (id === null) return;
    return playAround(p, at);
    // Only when another one comes up, or he asks to see it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, again]);

  const answer = (a: ElimAnswer) => {
    if (!id) return;
    uiSound("thwip");
    if (a === "later") return setLater((s) => new Set(s).add(id));
    if (a === "yes" ? confirmElim(id) : rejectElim(id)) setCount((c) => ({ ...c, [a]: c[a] + 1 }));
  };
  const sw = useCardSwipe((d) => answer(dirs[d]), () => setAgain((n) => n + 1), !!cur);
  const act = useRef(answer);
  act.current = answer;
  const dirsRef = useRef(dirs);
  dirsRef.current = dirs;
  useEffect(
    () =>
      pollGamepads((a) => {
        if (a === "right" || a === "left" || a === "up" || a === "down") act.current(dirsRef.current[a]);
        else if (a === "play") setAgain((n) => n + 1);
        else if (a === "undo") doUndo();
        else if (a === "close") onDone();
      }),
    [onDone],
  );
  const onKey = (e: React.KeyboardEvent) => {
    const k: Record<string, Dir> = { ArrowRight: "right", ArrowLeft: "left", ArrowUp: "up", ArrowDown: "down" };
    const ctrl = e.ctrlKey || e.metaKey;
    if (k[e.key] && !ctrl) answer(dirs[k[e.key]!]);
    else if (e.key === " " || ((e.key === "p" || e.key === "P") && !ctrl)) setAgain((n) => n + 1);
    else if (e.key === "Backspace") doUndo();
    else if (e.key === "Escape" || e.key === "Enter") onDone();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const d = sw.drag;
  const lean = d?.dir ? dirs[d.dir] : null;
  return (
    <section className={`mb-review ${reduce ? "reduce" : ""}`} aria-label="Check possible elims" data-testid="mb-review">
      <div className="row">
        <h3 className="sub">{cur ? `${left} possible elim${left === 1 ? "" : "s"} to check` : "All checked"}</h3>
        <span className="grow" />
        <button className="btn small ghost" onClick={onDone} data-testid="mb-review-done">
          {cur ? "Close" : "Back to the songs"}
        </button>
      </div>
      <div ref={box} tabIndex={0} onKeyDown={onKey} className="mb-review-box" data-testid="mb-review-box">
        {cur ? (
          <div
            ref={sw.ref}
            key={cur.elim.id}
            className={`sp-card mb-elim-card ${reduce ? "" : "deal"} ${lean === "yes" ? "lean-keep" : lean === "no" ? "lean-replace" : lean ? "lean-skip" : ""}`}
            style={d ? { transform: `translate(${d.x}px, ${d.y}px) rotate(${d.rot}deg)`, transition: "none", ["--lean" as string]: Math.min(1, d.amount) } : undefined}
            {...sw.handlers}
            data-testid="mb-elim-card"
          >
            <div className="sp-card-head">
              <span className="mb-cross possible" aria-hidden />
              <strong className="sp-name">Possible elim</strong>
              <span className="mono faint">at {hms(f2ms(cur.seqF, p.seq.fps))}</span>
            </div>
            <p className="sp-why">{whereFrom(cur.elim)}</p>
            <div className="row sp-actions">
              <button className="btn small ghost" onClick={() => setAgain((n) => n + 1)} title="See it again (Space)">
                ▶ Again
              </button>
              <span className="grow" />
              <button className="btn small ghost" onClick={() => answer("later")} data-testid="mb-elim-later">
                Later
              </button>
              <button className="btn small ghost" onClick={() => answer("no")} data-testid="mb-elim-no">
                Not an elim
              </button>
              <button className="btn small primary" onClick={() => answer("yes")} data-testid="mb-elim-yes">
                It's an elim
              </button>
            </div>
          </div>
        ) : (
          <p className="dim" data-testid="mb-review-end">
            {count.yes || count.no ? `${count.yes} confirmed, ${count.no} turned down.` : "Nothing decided."} {later.size ? `${later.size} left as possible.` : ""}
          </p>
        )}
        {cur ? (
          <p className="faint sp-keys" aria-label="Keys">
            {DIRS.map((x) => (
              <span key={x}>
                <kbd>{DIR_ARROW[x]}</kbd> {ANSWER_NAME[dirs[x]]}
              </span>
            ))}
            <span>
              <kbd>Space</kbd> again
            </span>
            <span>
              <kbd>Backspace</kbd> undo
            </span>
          </p>
        ) : null}
      </div>
    </section>
  );
}
