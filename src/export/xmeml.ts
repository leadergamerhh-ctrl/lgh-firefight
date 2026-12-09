/**
 * Premiere Pro XML (xmeml v4, "Final Cut Pro XML"). One sequence: V1 plus A1 Game / A2 Mic / A3 Party, every clip
 * linked across its tracks, label colours by type, sequence markers, and always the original recordings (or their
 * lossless MP4 copies for MKV). Timebase 60 with ntsc TRUE for 59.94.
 */
import { LABEL_INFO, type Label } from "../core/types";
import { fpsValue, type Media, type Project } from "../edit/model";
import { events, isNtsc, pathUrl, premierePath, roleTrack, timebase, xmlEscape as x, type Event } from "./common";

export const PREMIERE_LABEL: Record<Label, string> = { FIGHT: "Mango", TALK: "Caribbean", QUIET: "Lavender", DOWNTIME: "Tan", DEAD_AIR: "Brown", UNSURE: "Purple" };
const ROLES = ["game", "mic", "party"] as const;

const rate = (fps: Media["fps"]) => `<rate><timebase>${timebase(fps)}</timebase><ntsc>${isNtsc(fps) ? "TRUE" : "FALSE"}</ntsc></rate>`;

export function toXmeml(p: Project, name = p.name || "Firefight rough cut"): string {
  const ev = events(p);
  const seqFps = p.seq.fps;
  const total = ev.length ? ev[ev.length - 1]!.end : 0;
  const first = new Set<string>();
  const fileIds = new Map(p.media.map((m, i) => [m.key, `file-${i + 1}`]));
  const media0 = ev[0]?.media ?? p.media[0];
  const width = media0?.width ?? 1920;
  const height = media0?.height ?? 1080;
  // Clip item ids: V = clipitem-v-N, A1..A3 = clipitem-a{t}-N (N = event index + 1).
  const aTracks = ROLES.map((r) => ev.map((e) => roleTrack(e.media, r)));
  const fileDef = (m: Media) => {
    const id = fileIds.get(m.key)!;
    if (first.has(id)) return `<file id="${id}"/>`;
    first.add(id);
    const dur = Math.round((m.durationMs / 1000) * fpsValue(m.fps));
    const path = premierePath(m);
    const fname = path.split(/[\\/]/).pop()!;
    const audio = m.tracks.map((t) => `<audio><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics><channelcount>${Math.max(1, t.channels)}</channelcount></audio>`).join("");
    return `<file id="${id}"><name>${x(fname)}</name><pathurl>${x(pathUrl(path))}</pathurl>${rate(m.fps)}<duration>${dur}</duration><timecode>${rate(m.fps)}<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode><media><video><samplecharacteristics>${rate(m.fps)}<width>${m.width}</width><height>${m.height}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics></video>${audio}</media></file>`;
  };
  const links = (i: number, e: Event) => {
    const out = [`<link><linkclipref>clipitem-v-${i + 1}</linkclipref><mediatype>video</mediatype><trackindex>1</trackindex><clipindex>${i + 1}</clipindex></link>`];
    ROLES.forEach((_, t) => {
      if (aTracks[t]![i] === null) return;
      const clipindex = aTracks[t]!.slice(0, i + 1).filter((v) => v !== null).length;
      out.push(`<link><linkclipref>clipitem-a${t + 1}-${i + 1}</linkclipref><mediatype>audio</mediatype><trackindex>${t + 1}</trackindex><clipindex>${clipindex}</clipindex></link>`);
    });
    void e;
    return out.join("");
  };
  const labelOf = (e: Event) => (e.clip.starred ? "Yellow" : PREMIERE_LABEL[e.clip.label]);
  const clipName = (e: Event) => `${LABEL_INFO[e.clip.label].name}${e.clip.reaction ? " ★" : ""} · ${e.media.name}`;
  const durOf = (m: Media) => Math.round((m.durationMs / 1000) * fpsValue(m.fps));
  const notes = (e: Event) => (e.clip.note ? `<comments><mastercomment1>${x(e.clip.note)}</mastercomment1></comments>` : "");
  const vItems = ev
    .map((e, i) => {
      const f = fileDef(e.media);
      return `<clipitem id="clipitem-v-${i + 1}"><masterclipid>masterclip-${fileIds.get(e.media.key)}</masterclipid><name>${x(clipName(e))}</name><enabled>TRUE</enabled><duration>${durOf(e.media)}</duration>${rate(e.media.fps)}<start>${e.start}</start><end>${e.end}</end><in>${e.clip.inF}</in><out>${e.clip.outF}</out><alphatype>none</alphatype>${f}<sourcetrack><mediatype>video</mediatype><trackindex>1</trackindex></sourcetrack>${links(i, e)}<labels><label2>${labelOf(e)}</label2></labels>${notes(e)}</clipitem>`;
    })
    .join("");
  const aTrack = (t: number) =>
    ev
      .map((e, i) => {
        const src = aTracks[t]![i];
        if (src === null || src === undefined) return "";
        return `<clipitem id="clipitem-a${t + 1}-${i + 1}"><masterclipid>masterclip-${fileIds.get(e.media.key)}</masterclipid><name>${x(clipName(e))}</name><enabled>TRUE</enabled><duration>${durOf(e.media)}</duration>${rate(e.media.fps)}<start>${e.start}</start><end>${e.end}</end><in>${e.clip.inF}</in><out>${e.clip.outF}</out><file id="${fileIds.get(e.media.key)}"/><sourcetrack><mediatype>audio</mediatype><trackindex>${src + 1}</trackindex></sourcetrack>${links(i, e)}<labels><label2>${labelOf(e)}</label2></labels></clipitem>`;
      })
      .join("");
  const markers = p.seq.markers.map((m) => `<marker><comment>${x(m.note)}</comment><name>${x(m.name)}</name><in>${m.frame}</in><out>-1</out></marker>`).join("");
  const clipNoteMarkers = ev
    .filter((e) => e.clip.note)
    .map((e) => `<marker><comment>${x(e.clip.note)}</comment><name>${x(clipName(e))}</name><in>${e.start}</in><out>-1</out></marker>`)
    .join("");
  const trackNames = ["Game", "Mic", "Party"];
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE xmeml>`,
    `<xmeml version="4">`,
    `<sequence id="sequence-1"><uuid>${p.id}</uuid><name>${x(name)}</name><duration>${total}</duration>${rate(seqFps)}`,
    `<timecode>${rate(seqFps)}<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode>`,
    `<media><video><format><samplecharacteristics>${rate(seqFps)}<width>${width}</width><height>${height}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics></format>`,
    `<track>${vItems}<enabled>TRUE</enabled><locked>FALSE</locked></track></video>`,
    `<audio><numOutputChannels>2</numOutputChannels><format><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics></format>`,
    ...ROLES.map((_, t) => `<track>${aTrack(t)}<enabled>TRUE</enabled><locked>FALSE</locked><name>${trackNames[t]}</name><outputchannelindex>${(t % 2) + 1}</outputchannelindex></track>`),
    `</audio></media>`,
    markers + clipNoteMarkers,
    `</sequence>`,
    `</xmeml>`,
    ``,
  ].join("\n");
}
