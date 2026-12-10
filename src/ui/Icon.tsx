/**
 * Eclipse icon set: Lucide line icons at one stroke (1.5 px) and one size grid (16 px in the UI, 14 px in track
 * headers). Always decorative (aria-hidden): every button keeps its text label or aria-label.
 */
import type { LucideIcon } from "lucide-react";

export function Ic({ i: I, size = 16 }: { i: LucideIcon; size?: number }) {
  return <I size={size} strokeWidth={1.5} aria-hidden className="ic" />;
}
