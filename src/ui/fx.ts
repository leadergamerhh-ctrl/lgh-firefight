/** Micro-feedback events the timeline animates: a 120 ms slice flash, a 150 ms ripple slide, a gold pulse, a 160 ms ping ring on an approved sound. */
export type Fx = { kind: "slice"; frame: number; at: number } | { kind: "ripple"; at: number; from: Map<string, number> } | { kind: "pulse"; ids: string[]; at: number } | { kind: "ping"; frame: number; at: number };

const subs = new Set<(f: Fx) => void>();
export const onFx = (f: (x: Fx) => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
export function fx(f: Fx) {
  subs.forEach((s) => s(f));
}
export const FX_MS = { slice: 120, ripple: 150, pulse: 600, ping: 160 } as const;
