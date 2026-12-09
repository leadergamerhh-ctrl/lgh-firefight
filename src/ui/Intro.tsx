/** 1.2 s storm-ring intro: the ring closes, the blade cuts, the name lands. Any key or click skips it. */
import { useEffect } from "react";
import { useApp } from "../state/store";
import { Logo } from "./Logo";

export function Intro({ done }: { done: () => void }) {
  const reduce = useApp((s) => s.prefs.reduceMotion);
  useEffect(() => {
    const t = window.setTimeout(done, reduce ? 150 : 1200);
    const skip = () => done();
    window.addEventListener("keydown", skip, { once: true });
    window.addEventListener("pointerdown", skip, { once: true });
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", skip);
      window.removeEventListener("pointerdown", skip);
    };
  }, [done, reduce]);
  return (
    <div className="intro" data-testid="intro" aria-label="Firefight">
      <div className="intro-ring">
        <Logo size={168} />
      </div>
      <div className="intro-name">FIREFIGHT</div>
      <div className="intro-sub">LGH STUDIOS · ROUGH-CUT EDITOR</div>
    </div>
  );
}
