/** One-shot signature moments: a corona pulse when an export finishes. Transform/opacity only; never blocks input. */
import { useApp } from "../state/store";

export function Moments() {
  const at = useApp((s) => s.moments.corona);
  if (!at) return null;
  return <div key={at} className="moment-corona" aria-hidden />;
}
