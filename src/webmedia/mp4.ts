/**
 * MP4 / MOV index reader: plain files (moov sample tables), fragmented files (moof/traf/trun, as OBS writes when
 * "fragmented MP4" is on) and hybrids. Reads only box headers, the moov and each moof; frame data stays in the file.
 */
import { av1Codec, avcCodec, hevcCodec, opusHeadFromDops, readAsc, vp9Codec } from "./codecs";
import { MediaError, SampleList, type AudioTrack, type ByteSource, type Demuxed, type VideoTrack } from "./types";

const fourcc = (u: Uint8Array, o: number) => String.fromCharCode(u[o]!, u[o + 1]!, u[o + 2]!, u[o + 3]!);

interface Box {
  type: string;
  /** Payload start and end, relative to the buffer. */
  start: number;
  end: number;
}

function* children(u: Uint8Array, start: number, end: number): Generator<Box> {
  const v = new DataView(u.buffer, u.byteOffset, u.byteLength);
  let p = start;
  while (p + 8 <= end) {
    let size = v.getUint32(p);
    const type = fourcc(u, p + 4);
    let hdr = 8;
    if (size === 1) {
      size = Number(v.getBigUint64(p + 8));
      hdr = 16;
    } else if (size === 0) size = end - p;
    if (size < hdr || p + size > end) return;
    yield { type, start: p + hdr, end: p + size };
    p += size;
  }
}

const find = (u: Uint8Array, b: Box | undefined, type: string) => (b ? [...children(u, b.start, b.end)].find((c) => c.type === type) : undefined);
const path = (u: Uint8Array, b: Box | undefined, ...types: string[]) => types.reduce<Box | undefined>((x, t) => find(u, x, t), b);

/** MPEG-4 descriptor walk inside esds: returns objectTypeIndication and DecoderSpecificInfo. */
function readEsds(u: Uint8Array, start: number, end: number): { oti: number; dsi?: Uint8Array } {
  let p = start + 4; // version + flags
  let oti = 0;
  let dsi: Uint8Array | undefined;
  const desc = () => {
    const tag = u[p++]!;
    let len = 0;
    for (let i = 0; i < 4; i++) {
      const b = u[p++]!;
      len = (len << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return { tag, len, at: p };
  };
  while (p < end) {
    const d = desc();
    if (d.tag === 3) {
      p += 2;
      const fl = u[p++]!;
      if (fl & 0x80) p += 2;
      if (fl & 0x40) p += 1 + u[p]!;
      if (fl & 0x20) p += 2;
    } else if (d.tag === 4) {
      oti = u[p]!;
      p += 13;
    } else if (d.tag === 5) {
      dsi = u.slice(p, p + d.len);
      p += d.len;
    } else p = d.at + d.len;
  }
  return { oti, dsi };
}

type Entry =
  | (Omit<VideoTrack, "id" | "samples"> & { kind: "video" })
  | (Omit<AudioTrack, "id" | "samples" | "title"> & { kind: "audio" });

interface TrakInfo {
  id: number;
  handler: string;
  timescale: number;
  name: string | null;
  /** Presentation offset: (time - mediaTime) / timescale + emptyMs. */
  mediaTime: number;
  emptyMs: number;
  entry: Entry;
  list: SampleList;
  /** Running decode time for fragments. */
  nextDts: number;
  trex: { dur: number; size: number; flags: number };
}

function readStsd(u: Uint8Array, stsd: Box, handler: string): TrakInfo["entry"] | null {
  const e = [...children(u, stsd.start + 8, stsd.end)][0];
  if (!e) return null;
  const v = new DataView(u.buffer, u.byteOffset, u.byteLength);
  if (handler === "vide") {
    const width = v.getUint16(e.start + 24);
    const height = v.getUint16(e.start + 26);
    const kids = [...children(u, e.start + 78, e.end)];
    const rec = (t: string) => {
      const b = kids.find((k) => k.type === t);
      return b ? u.slice(b.start, b.end) : undefined;
    };
    const base = { kind: "video" as const, width, height };
    switch (e.type) {
      case "avc1":
      case "avc3": {
        const d = rec("avcC");
        return { ...base, format: "H.264", codec: d ? avcCodec(d, e.type) : "", description: e.type === "avc1" ? d : undefined };
      }
      case "hvc1":
      case "hev1": {
        const d = rec("hvcC");
        return { ...base, format: "HEVC", codec: d ? hevcCodec(d, e.type) : "", description: e.type === "hvc1" ? d : undefined };
      }
      case "av01": {
        const d = rec("av1C");
        return { ...base, format: "AV1", codec: d ? av1Codec(d) : "", description: d };
      }
      case "vp09": {
        const d = rec("vpcC");
        return { ...base, format: "VP9", codec: vp9Codec(d) };
      }
      default:
        return { ...base, format: e.type, codec: "" };
    }
  }
  if (handler === "soun") {
    const version = v.getUint16(e.start + 8);
    const channels = v.getUint16(e.start + 16);
    const sampleRate = v.getUint32(e.start + 24) >>> 16;
    const extra = version === 1 ? 16 : version === 2 ? 36 : 0;
    const kids = [...children(u, e.start + 28 + extra, e.end)];
    const base = { kind: "audio" as const, channels, sampleRate, primingSamples: 0 };
    if (e.type === "mp4a") {
      let esds = kids.find((k) => k.type === "esds");
      if (!esds) {
        const wave = kids.find((k) => k.type === "wave");
        if (wave) esds = find(u, wave, "esds");
      }
      if (!esds) return { ...base, format: "AAC", codec: "" };
      const { oti, dsi } = readEsds(u, esds.start, esds.end);
      if ((oti === 0x40 || oti === 0x66 || oti === 0x67) && dsi) {
        const a = readAsc(dsi);
        return { ...base, format: "AAC", codec: `mp4a.40.${a?.aot ?? 2}`, description: dsi, sampleRate: a?.sampleRate || sampleRate, channels: a?.channels || channels };
      }
      if (oti === 0x69 || oti === 0x6b) return { ...base, format: "MP3", codec: "mp3" };
      return { ...base, format: `audio type ${oti}`, codec: "" };
    }
    if (e.type === "Opus") {
      const d = kids.find((k) => k.type === "dOps");
      const head = d ? opusHeadFromDops(u.subarray(d.start, d.end)) : undefined;
      return { ...base, format: "Opus", codec: "opus", description: head, sampleRate: 48000, primingSamples: head ? new DataView(head.buffer).getUint16(10, true) : 0 };
    }
    if (e.type === ".mp3") return { ...base, format: "MP3", codec: "mp3" };
    return { ...base, format: e.type, codec: "" };
  }
  return null;
}

function readTrak(u: Uint8Array, trak: Box, movieTs: number): TrakInfo | null {
  const v = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const tkhd = find(u, trak, "tkhd");
  const mdia = find(u, trak, "mdia");
  const mdhd = find(u, mdia, "mdhd");
  const hdlr = find(u, mdia, "hdlr");
  const stbl = path(u, mdia, "minf", "stbl");
  if (!tkhd || !mdhd || !hdlr || !stbl) return null;
  const id = v.getUint32(tkhd.start + (u[tkhd.start] === 1 ? 20 : 12));
  const timescale = v.getUint32(mdhd.start + (u[mdhd.start] === 1 ? 20 : 12));
  const handler = fourcc(u, hdlr.start + 8);
  if (handler !== "vide" && handler !== "soun") return null;
  const stsd = find(u, stbl, "stsd");
  const entry = stsd && readStsd(u, stsd, handler);
  if (!entry || !timescale) return null;
  const hname = new TextDecoder().decode(u.subarray(hdlr.start + 24, hdlr.end)).replace(/\0.*$/s, "").trim();
  let name: string | null = null;
  const udtaName = path(u, trak, "udta", "name");
  if (udtaName) name = new TextDecoder().decode(u.subarray(udtaName.start, udtaName.end)).replace(/\0.*$/s, "").trim() || null;
  if (!name && hname && !/^(Sound|Video)Handler$|^Core Media|^Apple|^Mainconcept|^GPAC|^L-SMASH|^ISO Media/i.test(hname)) name = hname;
  // Edit list: an empty edit delays the track; the first media edit says where presentation starts.
  let mediaTime = 0;
  let emptyMs = 0;
  const elst = path(u, trak, "edts", "elst");
  if (elst) {
    const ver = u[elst.start]!;
    const count = v.getUint32(elst.start + 4);
    let p = elst.start + 8;
    for (let i = 0; i < count; i++) {
      const dur = ver === 1 ? Number(v.getBigUint64(p)) : v.getUint32(p);
      const mt = ver === 1 ? Number(v.getBigInt64(p + 8)) : v.getInt32(p + 4);
      p += ver === 1 ? 20 : 12;
      if (mt === -1) emptyMs += (dur / movieTs) * 1000;
      else {
        mediaTime = mt;
        break;
      }
    }
  }
  if (entry.kind === "audio" && entry.format === "AAC") entry.primingSamples = Math.round((mediaTime / timescale) * entry.sampleRate);
  const t: TrakInfo = { id, handler, timescale, name, mediaTime, emptyMs, entry, list: new SampleList(), nextDts: 0, trex: { dur: 0, size: 0, flags: 0 } };
  readStbl(u, stbl, t);
  return t;
}

const toMs = (t: TrakInfo, ticks: number) => ((ticks - t.mediaTime) / t.timescale) * 1000 + t.emptyMs;

function readStbl(u: Uint8Array, stbl: Box, t: TrakInfo) {
  const v = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const box = (ty: string) => find(u, stbl, ty);
  const stsz = box("stsz");
  const stz2 = box("stz2");
  const stco = box("stco");
  const co64 = box("co64");
  const stsc = box("stsc");
  const stts = box("stts");
  if ((!stsz && !stz2) || (!stco && !co64) || !stsc || !stts) return;
  // Sizes.
  let n: number;
  let sizeAt: (i: number) => number;
  if (stsz) {
    const fixed = v.getUint32(stsz.start + 4);
    n = v.getUint32(stsz.start + 8);
    sizeAt = fixed ? () => fixed : (i) => v.getUint32(stsz.start + 12 + i * 4);
  } else {
    const field = u[stz2!.start + 7]!;
    n = v.getUint32(stz2!.start + 8);
    const b = stz2!.start + 12;
    sizeAt = field === 16 ? (i) => v.getUint16(b + i * 2) : field === 8 ? (i) => u[b + i]! : (i) => (u[b + (i >> 1)]! >> (i & 1 ? 0 : 4)) & 15;
  }
  if (!n) return;
  const chunks = v.getUint32((stco ?? co64)!.start + 4);
  const chunkOff = (c: number) => (stco ? v.getUint32(stco.start + 8 + c * 4) : Number(v.getBigUint64(co64!.start + 8 + c * 8)));
  // Decode times.
  const dts = new Float64Array(n);
  {
    let p = stts.start + 8;
    let i = 0;
    let d = 0;
    for (let e = v.getUint32(stts.start + 4); e > 0 && i < n; e--, p += 8) {
      const count = v.getUint32(p);
      const delta = v.getUint32(p + 4);
      for (let k = 0; k < count && i < n; k++, i++) {
        dts[i] = d;
        d += delta;
      }
    }
    for (; i < n; i++) dts[i] = d;
    t.nextDts = d;
  }
  const cts = new Float64Array(n);
  const ctts = box("ctts");
  if (ctts) {
    const signed = u[ctts.start] === 1;
    let p = ctts.start + 8;
    let i = 0;
    for (let e = v.getUint32(ctts.start + 4); e > 0 && i < n; e--, p += 8) {
      const count = v.getUint32(p);
      const off = signed ? v.getInt32(p + 4) : v.getUint32(p + 4);
      for (let k = 0; k < count && i < n; k++, i++) cts[i] = off;
    }
  }
  let sync: Uint8Array | null = null;
  const stss = box("stss");
  if (stss) {
    sync = new Uint8Array(n);
    const c = v.getUint32(stss.start + 4);
    for (let k = 0; k < c; k++) {
      const s = v.getUint32(stss.start + 8 + k * 4) - 1;
      if (s >= 0 && s < n) sync[s] = 1;
    }
  }
  // Chunks → sample offsets.
  const ents = v.getUint32(stsc.start + 4);
  let i = 0;
  for (let e = 0; e < ents && i < n; e++) {
    const p = stsc.start + 8 + e * 12;
    const first = v.getUint32(p) - 1;
    const per = v.getUint32(p + 4);
    const last = e + 1 < ents ? v.getUint32(p + 12) - 1 : chunks;
    for (let c = first; c < last && i < n; c++) {
      let off = chunkOff(c);
      for (let k = 0; k < per && i < n; k++, i++) {
        const s = sizeAt(i);
        t.list.push(off, s, toMs(t, dts[i]! + cts[i]!), sync ? sync[i] === 1 : true);
        off += s;
      }
    }
  }
}

function readMoof(u: Uint8Array, moofStart: number, traks: Map<number, TrakInfo>) {
  const v = new DataView(u.buffer, u.byteOffset, u.byteLength);
  for (const traf of children(u, 8, u.length)) {
    if (traf.type !== "traf") continue;
    const tfhd = find(u, traf, "tfhd");
    if (!tfhd) continue;
    const fl = v.getUint32(tfhd.start) & 0xffffff;
    const t = traks.get(v.getUint32(tfhd.start + 4));
    if (!t) continue;
    let p = tfhd.start + 8;
    let base = moofStart;
    if (fl & 1) {
      base = Number(v.getBigUint64(p));
      p += 8;
    }
    if (fl & 2) p += 4;
    let dDur = t.trex.dur;
    let dSize = t.trex.size;
    let dFlags = t.trex.flags;
    if (fl & 8) {
      dDur = v.getUint32(p);
      p += 4;
    }
    if (fl & 0x10) {
      dSize = v.getUint32(p);
      p += 4;
    }
    if (fl & 0x20) dFlags = v.getUint32(p);
    const tfdt = find(u, traf, "tfdt");
    if (tfdt) t.nextDts = u[tfdt.start] === 1 ? Number(v.getBigUint64(tfdt.start + 4)) : v.getUint32(tfdt.start + 4);
    let dataEnd = base;
    for (const run of children(u, traf.start, traf.end)) {
      if (run.type !== "trun") continue;
      const rf = v.getUint32(run.start) & 0xffffff;
      const signed = u[run.start] === 1;
      const count = v.getUint32(run.start + 4);
      let q = run.start + 8;
      let off = dataEnd;
      if (rf & 1) {
        off = base + v.getInt32(q);
        q += 4;
      }
      let firstFlags: number | null = null;
      if (rf & 4) {
        firstFlags = v.getUint32(q);
        q += 4;
      }
      for (let k = 0; k < count; k++) {
        let dur = dDur;
        let size = dSize;
        let sf = dFlags;
        let ct = 0;
        if (rf & 0x100) {
          dur = v.getUint32(q);
          q += 4;
        }
        if (rf & 0x200) {
          size = v.getUint32(q);
          q += 4;
        }
        if (rf & 0x400) {
          sf = v.getUint32(q);
          q += 4;
        }
        if (rf & 0x800) {
          ct = signed ? v.getInt32(q) : v.getUint32(q);
          q += 4;
        }
        if (k === 0 && firstFlags !== null) sf = firstFlags;
        const key = t.handler === "soun" || !(sf & 0x10000);
        t.list.push(off, size, toMs(t, t.nextDts + ct), key);
        off += size;
        t.nextDts += dur;
      }
      dataEnd = off;
    }
  }
}

export async function demuxMp4(src: ByteSource): Promise<Demuxed> {
  let pos = 0;

  let traks: Map<number, TrakInfo> | null = null;
  let movieTs = 1000;
  let movieDur = 0;
  let brand = "";
  const pendingMoofs: [number, number][] = [];
  while (pos + 8 <= src.size) {
    const h = await src.read(pos, 16);
    const v = new DataView(h.buffer, h.byteOffset, h.byteLength);
    let size = v.getUint32(0);
    const type = fourcc(h, 4);
    if (size === 1) size = Number(v.getBigUint64(8));
    else if (size === 0) size = src.size - pos;
    if (size < 8 || !/^[\x20-\x7e]{4}$/.test(type)) break;
    if (type === "ftyp") brand = fourcc(h, 8);
    if (type === "moov") {
      const moov = await src.read(pos, size);
      const mv = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
      const root = [...children(moov, 0, moov.length)][0]!;
      const mvhd = find(moov, root, "mvhd");
      if (mvhd) {
        const v1 = moov[mvhd.start] === 1;
        movieTs = mv.getUint32(mvhd.start + (v1 ? 20 : 12)) || 1000;
        movieDur = v1 ? Number(mv.getBigUint64(mvhd.start + 24)) : mv.getUint32(mvhd.start + 16);
      }
      traks = new Map();
      for (const b of children(moov, root.start, root.end)) {
        if (b.type !== "trak") continue;
        const t = readTrak(moov, b, movieTs);
        if (t) traks.set(t.id, t);
      }
      const mvex = find(moov, root, "mvex");
      if (mvex)
        for (const trex of children(moov, mvex.start, mvex.end)) {
          if (trex.type !== "trex") continue;
          const t = traks.get(mv.getUint32(trex.start + 4));
          if (t) t.trex = { dur: mv.getUint32(trex.start + 12), size: mv.getUint32(trex.start + 16), flags: mv.getUint32(trex.start + 20) };
        }
      for (const [m, sz] of pendingMoofs.splice(0)) readMoof(await src.read(m, sz), m, traks);
    }
    if (type === "moof") {
      if (traks) readMoof(await src.read(pos, size), pos, traks);
      else pendingMoofs.push([pos, size]);
    }
    pos += size;
  }
  if (!traks) throw new MediaError(brand ? "This MP4 has no index (moov). It may still be recording or was cut off." : "This isn't an MP4 file the app can read.");
  let video: VideoTrack | null = null;
  const audio: AudioTrack[] = [];
  let end = 0;
  for (const t of traks.values()) {
    const s = t.list.finish();
    if (!s.n) continue;
    for (let i = 0; i < s.n; i++) end = Math.max(end, s.ptsMs[i]!);
    if (t.entry.kind === "video" && !video) video = { ...t.entry, id: t.id, samples: s };
    if (t.entry.kind === "audio") audio.push({ ...t.entry, id: t.id, title: t.name, samples: s });
  }
  const durationMs = movieDur > 0 ? (movieDur / movieTs) * 1000 : end;
  return { container: "mp4", durationMs, video, audio };
}
