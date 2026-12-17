/** Swipe sounds, made live with Web Audio (no sound files): a whoosh (keep), a chop (cut), a chime (star). */
let ctx: AudioContext | null = null;

function ac(): AudioContext | null {
  if (!ctx) {
    try {
      ctx = new AudioContext();
    } catch {
      return null;
    }
  }
  void ctx.resume();
  return ctx;
}

function noise(c: AudioContext, secs: number): AudioBufferSourceNode {
  const b = c.createBuffer(1, Math.ceil(c.sampleRate * secs), c.sampleRate);
  const d = b.getChannelData(0);
  let seed = 12345;
  for (let i = 0; i < d.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    d[i] = (seed / 0x7fffffff) * 2 - 1;
  }
  const s = c.createBufferSource();
  s.buffer = b;
  return s;
}

export type Sfx = "whoosh" | "chop" | "chime" | "bounce" | "later" | "pop" | "drop" | "shing" | "thwip";

export function play(kind: Sfx, volume: number) {
  const c = ac();
  if (!c || volume <= 0) return;
  const t = c.currentTime;
  const out = c.createGain();
  out.gain.value = volume * 0.5;
  out.connect(c.destination);
  if (kind === "thwip") {
    // Swipe Picks: a soft card "thwip" — a breath of noise through a band-pass sliding down, ~0.1 s.
    const n = noise(c, 0.13);
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 1.4;
    bp.frequency.setValueAtTime(2800, t);
    bp.frequency.exponentialRampToValueAtTime(700, t + 0.1);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.3, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
    n.connect(bp).connect(g).connect(out);
    n.start(t);
    n.stop(t + 0.13);
    return;
  }
  if (kind === "shing") {
    // Razor: a short, soft metallic "shing" — three inharmonic partials gliding up a touch, plus a whisper of
    // bright noise, all gone in ~0.22 s.
    for (const [f, a, d] of [
      [2350, 0.22, 0.2],
      [3710, 0.14, 0.16],
      [5230, 0.08, 0.12],
    ] as const) {
      const o = c.createOscillator();
      o.type = "sine";
      o.frequency.setValueAtTime(f, t);
      o.frequency.exponentialRampToValueAtTime(f * 1.04, t + d);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(a, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + d + 0.02);
    }
    const n = noise(c, 0.06);
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 6500;
    bp.Q.value = 2;
    const ng = c.createGain();
    ng.gain.setValueAtTime(0.12, t);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    n.connect(bp).connect(ng).connect(out);
    n.start(t);
    return;
  }
  if (kind === "pop" || kind === "drop") {
    // UI blips (track added / moved): a short tuned click.
    const o = c.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(kind === "pop" ? 660 : 330, t);
    o.frequency.exponentialRampToValueAtTime(kind === "pop" ? 990 : 220, t + 0.07);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + 0.12);
    return;
  }
  if (kind === "whoosh" || kind === "later") {
    const n = noise(c, 0.3);
    const f = c.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = 1.2;
    f.frequency.setValueAtTime(kind === "later" ? 1400 : 500, t);
    f.frequency.exponentialRampToValueAtTime(kind === "later" ? 400 : 3200, t + 0.22);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.9, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
    n.connect(f).connect(g).connect(out);
    n.start(t);
    n.stop(t + 0.3);
  } else if (kind === "chop") {
    const n = noise(c, 0.12);
    const hp = c.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 1800;
    const g = c.createGain();
    g.gain.setValueAtTime(1, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    n.connect(hp).connect(g).connect(out);
    n.start(t);
    const o = c.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.16);
    const og = c.createGain();
    og.gain.setValueAtTime(0.9, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    o.connect(og).connect(out);
    o.start(t);
    o.stop(t + 0.2);
  } else if (kind === "chime") {
    for (const [f, d, a] of [
      [1046.5, 0.9, 0.5],
      [1568, 0.7, 0.3],
      [2093, 0.5, 0.15],
    ] as const) {
      const o = c.createOscillator();
      o.type = "sine";
      o.frequency.value = f;
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(a, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + d + 0.05);
    }
  } else if (kind === "bounce") {
    const o = c.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(220, t);
    o.frequency.exponentialRampToValueAtTime(330, t + 0.08);
    o.frequency.exponentialRampToValueAtTime(180, t + 0.2);
    const g = c.createGain();
    g.gain.setValueAtTime(0.6, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + 0.26);
  }
}
