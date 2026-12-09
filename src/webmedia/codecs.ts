/** WebCodecs codec strings from the codec configuration records that MP4 and Matroska carry. */

const hex2 = (v: number) => v.toString(16).padStart(2, "0");

export function avcCodec(avcC: Uint8Array, prefix = "avc1"): string {
  if (avcC.length < 4) return "";
  return `${prefix}.${hex2(avcC[1]!)}${hex2(avcC[2]!)}${hex2(avcC[3]!)}`;
}

export function hevcCodec(hvcC: Uint8Array, prefix = "hvc1"): string {
  if (hvcC.length < 13) return "";
  const b1 = hvcC[1]!;
  const space = ["", "A", "B", "C"][b1 >> 6]!;
  const tier = (b1 >> 5) & 1 ? "H" : "L";
  const profile = b1 & 31;
  let compat = ((hvcC[2]! << 24) | (hvcC[3]! << 16) | (hvcC[4]! << 8) | hvcC[5]!) >>> 0;
  let rev = 0;
  for (let i = 0; i < 32; i++) {
    rev = ((rev << 1) | (compat & 1)) >>> 0;
    compat >>>= 1;
  }
  const cons = Array.from(hvcC.subarray(6, 12));
  while (cons.length && cons[cons.length - 1] === 0) cons.pop();
  return [`${prefix}.${space}${profile}`, rev.toString(16), `${tier}${hvcC[12]!}`, ...cons.map((c) => c.toString(16))].join(".");
}

export function av1Codec(av1C: Uint8Array): string {
  if (av1C.length < 4) return "av01.0.08M.08";
  const profile = av1C[1]! >> 5;
  const level = av1C[1]! & 31;
  const tier = av1C[2]! >> 7 ? "H" : "M";
  const high = (av1C[2]! >> 6) & 1;
  const twelve = (av1C[2]! >> 5) & 1;
  const depth = high ? (profile === 2 && twelve ? 12 : 10) : 8;
  return `av01.${profile}.${String(level).padStart(2, "0")}${tier}.${String(depth).padStart(2, "0")}`;
}

export function vp9Codec(vpcC: Uint8Array | undefined): string {
  if (!vpcC || vpcC.length < 8) return "vp09.00.10.08";
  return `vp09.${String(vpcC[4]!).padStart(2, "0")}.${String(vpcC[5]!).padStart(2, "0")}.${String(vpcC[6]! >> 4).padStart(2, "0")}`;
}

const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

/** Reads the parts of an AAC AudioSpecificConfig the app needs. */
export function readAsc(asc: Uint8Array): { aot: number; sampleRate: number; channels: number; frameLength: number } | null {
  if (asc.length < 2) return null;
  let bit = 0;
  const bits = (n: number) => {
    let v = 0;
    for (let i = 0; i < n; i++, bit++) v = (v << 1) | ((asc[bit >> 3]! >> (7 - (bit & 7))) & 1);
    return v;
  };
  let aot = bits(5);
  if (aot === 31) aot = 32 + bits(6);
  const fi = bits(4);
  const sampleRate = fi === 15 ? bits(24) : AAC_RATES[fi] ?? 0;
  const channels = bits(4);
  let frameLength = 1024;
  if (aot === 5 || aot === 29) {
    // HE-AAC: the decoder runs at twice the core rate.
    const ei = bits(4);
    const ext = ei === 15 ? bits(24) : AAC_RATES[ei] ?? sampleRate * 2;
    return { aot, sampleRate: ext, channels, frameLength: 2048 };
  }
  if ([1, 2, 3, 4, 6, 7, 17, 19, 20, 21, 22, 23].includes(aot)) frameLength = bits(1) ? 960 : 1024;
  return { aot, sampleRate, channels, frameLength };
}

/** A plain AAC-LC config, for Matroska files that name the codec but carry no config. */
export function makeAsc(aot: number, sampleRate: number, channels: number): Uint8Array {
  let fi = AAC_RATES.indexOf(sampleRate);
  if (fi < 0) fi = 3;
  return Uint8Array.of((aot << 3) | (fi >> 1), ((fi & 1) << 7) | ((channels & 15) << 3));
}

/** OpusHead (Matroska CodecPrivate, WebCodecs description) from an MP4 dOps box payload. */
export function opusHeadFromDops(d: Uint8Array): Uint8Array {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const map = d[10] ?? 0;
  const out = new Uint8Array(19 + (map ? 2 + d[1]! : 0));
  out.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64, 1, d[1]!]);
  const o = new DataView(out.buffer);
  o.setUint16(10, v.getUint16(2), true);
  o.setUint32(12, v.getUint32(4), true);
  o.setInt16(16, v.getInt16(8), true);
  out[18] = map;
  if (map) out.set(d.subarray(11, 13 + d[1]!), 19);
  return out;
}

/** dOps (MP4) from an OpusHead. */
export function dopsFromOpusHead(h: Uint8Array): Uint8Array {
  const v = new DataView(h.buffer, h.byteOffset, h.byteLength);
  const map = h[18] ?? 0;
  const out = new Uint8Array(11 + (map ? 2 + h[9]! : 0));
  const o = new DataView(out.buffer);
  out[0] = 0;
  out[1] = h[9]!;
  o.setUint16(2, v.getUint16(10, true));
  o.setUint32(4, v.getUint32(12, true));
  o.setInt16(8, v.getInt16(16, true));
  out[10] = map;
  if (map) out.set(h.subarray(19, 21 + h[9]!), 11);
  return out;
}
