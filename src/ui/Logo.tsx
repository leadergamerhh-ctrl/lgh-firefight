/**
 * The Eclipse Slash mark: a black moon, a thin glowing Corona Gold ring, one sharp slash at about -60° that leaves a
 * gap in the ring, and the "diamond ring" bead of light at the gap's edge. Original LGH artwork; colours from the
 * theme tokens. `busy` sets the bead orbiting the ring (the app's busy state). Small sizes drop the glow and thicken
 * the ring so it still reads at 16 px.
 */
import { useId } from "react";

export function Logo({ size = 22, busy = false, spin }: { size?: number; busy?: boolean; spin?: boolean }) {
  const id = useId().replace(/:/g, "");
  const small = size <= 24;
  const orbit = busy || !!spin;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden className={`eclipse-mark${orbit ? " orbit" : ""}${small ? " small" : ""}`}>
      <defs>
        <mask id={`gap${id}`}>
          <rect width="64" height="64" fill="var(--white)" />
          <rect x="-6" y="30.1" width="76" height="3.8" fill="var(--black)" transform="rotate(-60 32 32)" />
        </mask>
      </defs>
      <circle cx="32" cy="32" r="31" fill="var(--black)" />
      <g mask={`url(#gap${id})`}>
        {small ? null : <circle className="corona" cx="32" cy="32" r="23" fill="none" stroke="var(--gold-glow)" strokeWidth="6" />}
        <circle className="ring" cx="32" cy="32" r="23" fill="none" stroke="var(--gold)" strokeWidth={small ? 4 : 2.4} />
      </g>
      <circle cx="32" cy="32" r={small ? 20.6 : 21.6} fill="var(--black)" />
      <polygon className="slash" points={small ? "17,58 33.4,32.9 47,6 30.6,31.1" : "17,58 32.8,32.5 47,6 31.2,31.5"} fill="var(--gold)" />
      <g className="bead">
        {small ? null : <circle cx="46.8" cy="14.4" r="3.8" fill="var(--gold-glow)" />}
        <circle cx="46.8" cy="14.4" r={small ? 3 : 2.1} fill="var(--white)" />
      </g>
    </svg>
  );
}
