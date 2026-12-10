/** Reads the timeline back out of an xmeml file (for the round-trip test and the export summary). */
export interface ReadClip {
  track: string;
  start: number;
  end: number;
  in: number;
  out: number;
  file: string;
  sourceTrack: number;
  label: string;
}

export function readXmeml(xml: string, parse: (s: string) => Document = (s) => new DOMParser().parseFromString(s, "application/xml")): { timebase: number; ntsc: boolean; clips: ReadClip[]; markers: { name: string; in: number }[] } {
  const doc = parse(xml);
  const seq = doc.getElementsByTagName("sequence")[0]!;
  const child = (el: Element, tag: string) => Array.from(el.children).find((x) => x.nodeName === tag);
  const t = (el: Element, tag: string) => child(el, tag)?.textContent ?? "";
  const rate = child(seq, "rate")!;
  const paths = new Map<string, string>();
  for (const f of Array.from(doc.getElementsByTagName("file"))) if (f.children.length) paths.set(f.getAttribute("id")!, t(f, "pathurl"));
  const clips: ReadClip[] = [];
  const media = child(seq, "media")!;
  for (const kind of ["video", "audio"]) {
    const tracks = Array.from(child(media, kind)!.children).filter((x) => x.nodeName === "track");
    tracks.forEach((tr, i) => {
      for (const c of Array.from(tr.children).filter((x) => x.nodeName === "clipitem")) {
        const st = child(c, "sourcetrack")!;
        clips.push({ track: `${kind === "video" ? "V" : "A"}${i + 1}`, start: +t(c, "start"), end: +t(c, "end"), in: +t(c, "in"), out: +t(c, "out"), file: paths.get(child(c, "file")!.getAttribute("id")!) ?? "", sourceTrack: +t(st, "trackindex"), label: (() => { const l = child(c, "labels"); return l ? t(l, "label2") : ""; })() });
      }
    });
  }
  const markers = Array.from(seq.children)
    .filter((x) => x.nodeName === "marker")
    .map((m) => ({ name: t(m, "name"), in: +t(m, "in") }));
  return { timebase: +t(rate, "timebase"), ntsc: t(rate, "ntsc") === "TRUE", clips, markers };
}
