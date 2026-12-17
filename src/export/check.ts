/**
 * Structural checker for the Premiere XML (§9): parses it and checks what Premiere relies on. Returns plain-English
 * problems (empty = fine). Runs before every export and in the tests.
 */
export interface CheckOpts {
  /** Hayden chose to export with MKV paths after being offered MP4 copies: not a problem then. */
  allowMkv?: boolean;
}

export function checkXmeml(xml: string, parse: (s: string) => Document = (s) => new DOMParser().parseFromString(s, "application/xml"), opts: CheckOpts = {}): string[] {
  const out: string[] = [];
  const doc = parse(xml);
  if (doc.getElementsByTagName("parsererror").length) return ["The XML isn't well-formed."];
  const root = doc.documentElement;
  if (root.nodeName !== "xmeml" || root.getAttribute("version") !== "4") out.push("The root must be <xmeml version=\"4\">.");
  const seqs = root.getElementsByTagName("sequence");
  if (seqs.length !== 1) out.push(`Expected one sequence, found ${seqs.length}.`);
  const seq = seqs[0];
  if (!seq) return out;
  const num = (el: Element | null | undefined, tag: string) => {
    const c = el ? Array.from(el.children).find((x) => x.nodeName === tag) : undefined;
    return c ? Number(c.textContent) : NaN;
  };
  const txt = (el: Element, tag: string) => Array.from(el.children).find((x) => x.nodeName === tag)?.textContent ?? "";
  const rateOf = (el: Element) => {
    const r = Array.from(el.children).find((x) => x.nodeName === "rate");
    return r ? { tb: num(r, "timebase"), ntsc: txt(r, "ntsc") } : null;
  };
  const sr = rateOf(seq);
  if (!sr || !(sr.tb > 0) || !["TRUE", "FALSE"].includes(sr.ntsc)) out.push("The sequence needs a rate with a timebase and ntsc TRUE/FALSE.");
  const files = new Map<string, Element>();
  for (const f of Array.from(doc.getElementsByTagName("file"))) {
    const id = f.getAttribute("id");
    if (!id) out.push("A <file> has no id.");
    else if (f.children.length) {
      if (files.has(id)) out.push(`File ${id} is defined twice.`);
      files.set(id, f);
      const url = txt(f, "pathurl");
      if (!/^file:\/\/localhost\/[A-Za-z](%3A|:)?\//.test(url) && !/^file:\/\/localhost\//.test(url)) out.push(`File ${id} has a bad pathurl.`);
      if (/ /.test(url)) out.push(`File ${id}'s pathurl has unencoded spaces.`);
      if (/\.mkv$/i.test(url) && !opts.allowMkv) out.push(`File ${id} is an MKV: Premiere can't import MKV. Make the MP4 copy first.`);
    }
  }
  const media = Array.from(seq.children).find((x) => x.nodeName === "media");
  const tracks = (kind: string) => (media ? Array.from(Array.from(media.children).find((x) => x.nodeName === kind)?.children ?? []).filter((x) => x.nodeName === "track") : []);
  const v = tracks("video");
  const a = tracks("audio");
  if (v.length < 1) out.push("No video track.");
  const ids = new Map<string, { el: Element; type: string; track: number; index: number }>();
  const check = (list: Element[], type: string) =>
    list.forEach((t, ti) => {
      let lastEnd = -1;
      Array.from(t.children)
        .filter((c) => c.nodeName === "clipitem")
        .forEach((c, ci) => {
          const id = c.getAttribute("id") ?? "";
          if (ids.has(id)) out.push(`Clip item ${id} appears twice.`);
          ids.set(id, { el: c, type, track: ti + 1, index: ci + 1 });
          const s = num(c, "start");
          const e = num(c, "end");
          const i = num(c, "in");
          const o = num(c, "out");
          if (!(e > s) || !(o > i)) out.push(`${id}: start/end or in/out are out of order.`);
          // Same rate: lengths must match. A clip at another rate (59.94 in a 60 sequence) is converted, so it may differ.
          const cr = rateOf(c);
          // A clip with a constant-speed Time Remap (Cinematic Open's slow motion) covers (out − in) / speed frames.
          const remapped = Array.from(c.getElementsByTagName("effectid")).some((x) => x.textContent === "timeremap");
          if (!remapped && Math.abs(e - s - (o - i)) > 1 && cr?.tb === sr?.tb && cr?.ntsc === sr?.ntsc) out.push(`${id}: its length on the timeline doesn't match its source length.`);
          if (s < lastEnd) out.push(`${id} overlaps the clip before it.`);
          lastEnd = e;
          const f = Array.from(c.children).find((x) => x.nodeName === "file");
          if (!f || !files.has(f.getAttribute("id") ?? "")) out.push(`${id} points to a file that isn't defined.`);
          const st = Array.from(c.children).find((x) => x.nodeName === "sourcetrack");
          if (!st || txt(st, "mediatype") !== type || !(num(st, "trackindex") >= 1)) out.push(`${id} needs a ${type} sourcetrack.`);
          else if (type === "audio" && f) {
            // The audio track it reads must exist in the file (Premiere shows silence otherwise).
            const def = files.get(f.getAttribute("id") ?? "");
            const fm = def ? Array.from(def.children).find((x) => x.nodeName === "media") : undefined;
            const n = fm ? Array.from(fm.children).filter((x) => x.nodeName === "audio").length : 0;
            if (fm && num(st, "trackindex") > n) out.push(`${id} reads audio track ${num(st, "trackindex")}, but its file only has ${n}.`);
          }
          if (!rateOf(c)) out.push(`${id} has no rate.`);
        });
    });
  check(v, "video");
  check(a, "audio");
  // Links must point at real clip items, at the right track and index, and be mutual.
  for (const [id, info] of ids) {
    const ls = Array.from(info.el.children).filter((x) => x.nodeName === "link");
    for (const l of ls) {
      const ref = txt(l, "linkclipref");
      const target = ids.get(ref);
      if (!target) {
        out.push(`${id} links to ${ref}, which doesn't exist.`);
        continue;
      }
      if (txt(l, "mediatype") !== target.type || num(l, "trackindex") !== target.track || num(l, "clipindex") !== target.index) out.push(`${id}'s link to ${ref} has the wrong track or position.`);
      const back = Array.from(target.el.children).some((x) => x.nodeName === "link" && txt(x, "linkclipref") === id);
      if (!back) out.push(`${ref} doesn't link back to ${id}.`);
    }
  }
  // No merged streams: each audio track of a recording clip must read its own source. Two tracks reading the same
  // audio of the same file (other than the L/R halves of a stereo track split into mono), or several tracks reading a
  // file whose audio is one block of more than two channels, means Premiere ends up with streams merged together.
  const groups = new Map<string, { track: number; file: string; idx: number }[]>();
  for (const [, info] of ids) {
    if (info.type !== "audio") continue;
    const vlink = Array.from(info.el.children).find((x) => x.nodeName === "link" && txt(x, "mediatype") === "video");
    const f = Array.from(info.el.children).find((x) => x.nodeName === "file");
    const st = Array.from(info.el.children).find((x) => x.nodeName === "sourcetrack");
    if (!vlink || !f || !st) continue;
    const key = txt(vlink, "linkclipref");
    (groups.get(key) ?? groups.set(key, []).get(key)!).push({ track: info.track, file: f.getAttribute("id") ?? "", idx: num(st, "trackindex") });
  }
  const exploded = (t: number) => a[t - 1]?.getAttribute("totalExplodedTrackCount") === "2";
  const pair = (t1: number, t2: number) => Math.abs(t1 - t2) === 1 && exploded(t1) && exploded(t2) && a[t1 - 1]?.getAttribute("currentExplodedTrackIndex") !== a[t2 - 1]?.getAttribute("currentExplodedTrackIndex");
  const merged = new Set<string>();
  for (const items of groups.values()) {
    for (let i = 0; i < items.length; i++)
      for (let j = i + 1; j < items.length; j++) {
        const x = items[i]!;
        const y = items[j]!;
        if (x.track === y.track || x.file !== y.file || x.idx !== y.idx || pair(x.track, y.track)) continue;
        const msg = `A${Math.min(x.track, y.track)} and A${Math.max(x.track, y.track)} both read audio track ${x.idx} of ${x.file}: Premiere would play the same stream twice instead of separate tracks.`;
        if (!merged.has(msg)) out.push(msg);
        merged.add(msg);
      }
    const byFile = new Map<string, Set<number>>();
    for (const it of items) (byFile.get(it.file) ?? byFile.set(it.file, new Set()).get(it.file)!).add(it.track);
    for (const [fid, ts] of byFile) {
      const fm = Array.from(files.get(fid)?.children ?? []).find((x) => x.nodeName === "media");
      const blocks = fm ? Array.from(fm.children).filter((x) => x.nodeName === "audio") : [];
      const c = blocks.length === 1 ? num(blocks[0], "channelcount") : NaN;
      const msg = `${fid} has all its audio in one ${c}-channel block, read by ${ts.size} tracks: Premiere would merge the streams into one.`;
      if (c > 2 && ts.size > 1 && !merged.has(msg)) {
        out.push(msg);
        merged.add(msg);
      }
    }
  }
  return out;
}
