/**
 * Voice bleed guard (§5): when the game track rises and falls with the mic while Hayden talks (Pearson r > 0.8 over
 * ±0.5 s), that's his voice leaking into the game capture, not action. During steady talk both levels are flat, so
 * when enough of a spoken run shows bleed (20 %), the whole run is masked plus a 300 ms tail. Shot-like hits are
 * judged separately, so real action under talking still counts. Pure.
 */
export const BLEED_R = 0.8;
const W = 10;
export const BLEED_RUN_SHARE = 0.2;
const TAIL = 6;

export function bleedMask(voiceDb: Float32Array, vad: Uint8Array, gameDb: Float32Array, base: Float32Array, r = BLEED_R): Uint8Array {
  const n = Math.min(voiceDb.length, gameDb.length);
  const out = new Uint8Array(gameDb.length);
  for (let i = 0; i < n; i++) {
    if (!vad[i] || gameDb[i]! < base[i]! + 3) continue;
    const a = Math.max(0, i - W);
    const b = Math.min(n, i + W + 1);
    let mx = 0;
    let my = 0;
    for (let k = a; k < b; k++) {
      mx += voiceDb[k]!;
      my += gameDb[k]!;
    }
    const c = b - a;
    mx /= c;
    my /= c;
    let sxy = 0;
    let sxx = 0;
    let syy = 0;
    for (let k = a; k < b; k++) {
      const dx = voiceDb[k]! - mx;
      const dy = gameDb[k]! - my;
      sxy += dx * dy;
      sxx += dx * dx;
      syy += dy * dy;
    }
    const corr = sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
    if (corr > r) for (let k = Math.max(0, i - 2); k <= Math.min(gameDb.length - 1, i + 2); k++) out[k] = 1;
  }
  for (let i = 0; i < n; ) {
    if (!vad[i]) {
      i++;
      continue;
    }
    const a = i;
    while (i < n && vad[i]) i++;
    let m = 0;
    for (let k = a; k < i; k++) m += out[k]!;
    if (m >= Math.max(2, (i - a) * BLEED_RUN_SHARE)) for (let k = Math.max(0, a - 2); k < Math.min(gameDb.length, i + TAIL); k++) out[k] = 1;
  }
  return out;
}
