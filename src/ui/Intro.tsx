/**
 * The Eclipse intro (≤ 1.2 s, SVG + CSS, no video): black → a faint gold disc → the black moon slides across it →
 * the corona ring flares → the diamond-ring bead flashes → a thin gold slash cuts across and the wordmark resolves.
 * Any key or click skips it; Reduce motion shows the finished frame for a moment instead.
 */
import { useEffect } from "react";
import { useApp } from "../state/store";
import { Wordmark } from "./Wordmark";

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
    <div className="intro" data-testid="intro" aria-label="Eclipse Slash">
      <svg className="intro-eclipse" viewBox="0 0 200 200" width="200" height="200" aria-hidden>
        <circle className="i-sun" cx="100" cy="100" r="62" fill="var(--gold)" />
        <circle className="i-corona" cx="100" cy="100" r="64" fill="none" stroke="var(--gold)" strokeWidth="2.5" />
        <circle className="i-moon" cx="100" cy="100" r="62" fill="var(--black)" />
        <g className="i-bead">
          <circle cx="146.4" cy="57.6" r="9" fill="var(--gold-glow)" />
          <circle cx="146.4" cy="57.6" r="3.6" fill="var(--white)" />
        </g>
        <line className="i-slash" x1="58" y1="172.7" x2="142" y2="27.3" stroke="var(--gold)" strokeWidth="2" strokeLinecap="round" pathLength="1" />
      </svg>
      <div className="intro-word">
        <Wordmark size="lg" />
      </div>
    </div>
  );
}
