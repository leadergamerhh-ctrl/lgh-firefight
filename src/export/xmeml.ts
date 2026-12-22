/**
 * Premiere Pro XML (xmeml v4, "Final Cut Pro XML"). One sequence: V1 plus one audio track per timeline track, in
 * Hayden's order: every recording's audio streams (Mix included) and his own tracks. Recording clips are linked
 * across V1 and all their audio tracks; free clips (music, SFX…) are separate clips. Label colours by type,
 * sequence markers, and always the original recordings (or their lossless MP4 copies for MKV). Timebase 60 with
 * ntsc TRUE for 59.94.
 *
 * A pre-1.2 project whose track table hasn't changed (`tracksLegacy`) exports exactly the bytes it always did.
 */
import { LABEL_DEFAULT, type Label } from "../core/types";
import { fpsValue, type AudioClip, type AudioFile, type Media, type Project, type TimelineTrack } from "../edit/model";
import { orderWithSfx, sfxLaneAt } from "../tracks/sfxSlot";
import { dbToGain, legacyTable, streamOn, tracksOf } from "../tracks/trackTable";
import { events, isNtsc, pathUrl, premierePath, timebase, xmlEscape as x, type Event } from "./common";
import { refKey, wavFrame, type WavRef } from "./septracks/wavPlan";
import { sfxPlan, type SfxExportOpts } from "../sfxboard/exportPlan";
import { musicForXml, musicMarks, type MusicExportOpts } from "../musicboard/exportPlan";

export const PREMIERE_LABEL: Record<Label, string> = { FIGHT: "Mango", TALK: "Caribbean", QUIET: "Lavender", DOWNTIME: "Tan", DEAD_AIR: "Brown", UNSURE: "Purple" };

export interface XmlOpts {
  /** Tracks Hayden switched off for this export (on top of tracks switched off on the timeline). */
  exclude?: string[];
  /** Leave out tracks with nothing on them (off by default: an empty Music track arrives ready to use). */
  skipEmpty?: boolean;
  /** Stereo streams as one stereo clip per track (default), or split into two mono tracks. */
  stereo?: "stereo" | "mono";
  /** SFX Board: markers for approved sounds (on by default) and the optional SFX Board track. Nothing without approved cues. */
  sfx?: SfxExportOpts;
  /** Music Board: the kept songs (as clips by default) and a marker each. Nothing without kept music. */
  music?: MusicExportOpts;
  /**
   * Separate tracks. "wav": each recording stream's clips read its own WAV (from `wavs`; a stream without one stays
   * on the recording, as in link mode). "link" (the default here): the clips read the streams from the recording.
   */
  audio?: { mode: "wav" | "link"; wavs?: WavRef[] };
}

const rate = (fps: Media["fps"]) => `<rate><timebase>${timebase(fps)}</timebase><ntsc>${isNtsc(fps) ? "TRUE" : "FALSE"}</ntsc></rate>`;

/** One audio track in the sequence: a timeline track, or one channel of it when stereo is split into mono. */
interface SeqTrack {
  t: TimelineTrack;
  /** null: the whole stream; 0/1: left/right of a stereo stream split into two mono tracks. */
  part: 0 | 1 | null;
}

/** Which tracks go to Premiere with these options, and which don't (switched off, or empty and skipped). */
export function exportTracks(p: Project, opts: XmlOpts = {}): { on: TimelineTrack[]; off: TimelineTrack[] } {
  const all = p.tracks ? tracksOf(p) : legacyTable(p.media);
  const ev = events(p);
  const clips = p.audioClips ?? [];
  const empty = (t: TimelineTrack) => (t.kind === "free" ? !clips.some((c) => c.trackId === t.id) : !ev.some((e) => streamOn(t, e.media.key) !== null));
  const on: TimelineTrack[] = [];
  const off: TimelineTrack[] = [];
  for (const t of all) (t.include && !opts.exclude?.includes(t.id) && !(opts.skipEmpty && empty(t)) ? on : off).push(t);
  return { on, off };
}

/** Every track in the order Premiere gets it: the exported tracks with the SFX track(s) at the SFX lane's place. */
export function exportedOrder(p: Project, opts: XmlOpts, sfxTracks: TimelineTrack[]): TimelineTrack[] {
  const all = p.tracks ? tracksOf(p) : legacyTable(p.media);
  return orderWithSfx(all, exportTracks(p, opts).on, sfxTracks, sfxLaneAt(p));
}

/** True while the project still exports the pre-1.2 bytes. */
export const isLegacyExport = (p: Project, opts: XmlOpts = {}) => (p.tracksLegacy === true || !p.tracks) && !opts.exclude?.length && !opts.skipEmpty && (opts.stereo ?? "stereo") === "stereo" && opts.audio?.mode !== "wav";

export function toXmeml(p0: Project, name = p0.name || "Eclipse Slash rough cut", opts: XmlOpts = {}): string {
  // Kept songs are ordinary clips on the Music track; this only swaps them for the rendered WAV, or leaves them out.
  const p = musicForXml(p0, opts.music);
  const legacy = isLegacyExport(p, opts);
  // SFX Board's track(s) go where Hayden put the SFX lane on the timeline (2.8): what he sees is what Premiere gets.
  const sx = sfxPlan(p, opts.sfx);
  const tracks = exportedOrder(p, opts, sx.tracks);
  const mono = !legacy && opts.stereo === "mono";
  const ev = events(p);
  const seqFps = p.seq.fps;
  const filesOf = new Map([...(p.audioFiles ?? []), ...sx.files].map((f) => [f.key, f]));
  const freeClips = [...(p.audioClips ?? []), ...sx.clips].filter((c) => filesOf.has(c.mediaId) && tracks.some((t) => t.id === c.trackId && t.kind === "free"));
  const fr = (ms: number) => Math.round((ms / 1000) * fpsValue(seqFps));
  const freeLen = (c: AudioClip) => Math.max(1, fr(c.srcOutMs - c.srcInMs));
  const freeEnd = freeClips.reduce((mx, c) => Math.max(mx, c.seqStartFrames + freeLen(c)), 0);
  const total = Math.max(ev.length ? ev[ev.length - 1]!.end : 0, freeEnd);
  const first = new Set<string>();
  const fileIds = new Map(p.media.map((m, i) => [m.key, `file-${i + 1}`]));
  const media0 = ev[0]?.media ?? p.media[0];
  const width = media0?.width ?? 1920;
  const height = media0?.height ?? 1080;
  const chans = (m: Media, s: number) => Math.max(1, m.tracks[s]?.channels ?? 2);
  const freeOf = (t: TimelineTrack) => freeClips.filter((c) => c.trackId === t.id).sort((a, b) => a.seqStartFrames - b.seqStartFrames);
  const mediaBy = new Map(p.media.map((m) => [m.key, m]));
  const channelsOn = (t: TimelineTrack): number[] => (t.kind === "source" ? t.sources.flatMap((s) => (mediaBy.get(s.mediaKey) ? [chans(mediaBy.get(s.mediaKey)!, s.stream)] : [])) : freeOf(t).map((c) => Math.max(1, filesOf.get(c.mediaId)?.channels ?? 2)));

  // The sequence's audio tracks. Splitting to mono turns a track that carries stereo into two tracks (L, R).
  const seqTracks: SeqTrack[] = [];
  for (const t of tracks) {
    if (mono && channelsOn(t).some((c) => c >= 2)) seqTracks.push({ t, part: 0 }, { t, part: 1 });
    else seqTracks.push({ t, part: null });
  }
  /** The file's audio "track" Premiere reads: one per stream, or one per channel when splitting to mono. */
  const srcIndex = (m: Media, stream: number, part: 0 | 1 | null) => {
    if (!mono) return stream + 1;
    let n = 0;
    for (let i = 0; i < stream; i++) n += chans(m, i);
    return n + 1 + Math.min(part ?? 0, chans(m, stream) - 1);
  };
  const aOn = seqTracks.map((st) => (st.t.kind === "source" ? ev.map((e) => streamOn(st.t, e.media.key)) : ev.map(() => null)));

  // Each audio block says how many channels it has and how they're laid out (Apple's FCP7 XML: layout mono/stereo,
  // one audiochannel per channel with its source channel and label), so Premiere never has to guess. Legacy exports
  // keep their old bytes.
  const chanDesc = (c: number) => {
    const ch = (n: number, label: string) => `<audiochannel><sourcechannel>${n}</sourcechannel><channellabel>${label}</channellabel></audiochannel>`;
    if (c === 1) return `<layout>mono</layout>${ch(1, "discrete")}`;
    if (c === 2) return `<layout>stereo</layout>${ch(1, "left")}${ch(2, "right")}`;
    return Array.from({ length: c }, (_, k) => ch(k + 1, "discrete")).join("");
  };
  const oneAudio = (c: number, sr = 48000, depth = 16) =>
    legacy ? `<audio><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics><channelcount>${c}</channelcount></audio>` : `<audio><samplecharacteristics><depth>${depth}</depth><samplerate>${sr}</samplerate></samplecharacteristics><channelcount>${c}</channelcount>${chanDesc(c)}</audio>`;
  const audioOf = (channels: number[], rates: number[] = []) =>
    mono ? channels.map((c, i) => new Array<string>(Math.max(1, c)).fill(oneAudio(1, rates[i])).join("")).join("") : channels.map((c, i) => oneAudio(Math.max(1, c), rates[i])).join("");
  const srOf = (m: Media, s: number) => m.tracks[s]?.sampleRate ?? 48000;

  // Separate tracks, WAV mode: one WAV per stream (or per channel when stereo is split), each its own <file>.
  const wavMode = opts.audio?.mode === "wav";
  const wavBy = new Map((wavMode ? (opts.audio?.wavs ?? []) : []).map((w) => [refKey(w.mediaKey, w.stream, w.channel), w]));
  const wavOf = (m: Media, stream: number, part: 0 | 1 | null): WavRef | undefined => wavBy.get(refKey(m.key, stream, part !== null && chans(m, stream) >= 2 ? part : null));
  const wavIds = new Map<string, string>();
  const wavDef = (w: WavRef, m: Media): { id: string; xml: string } => {
    const k = refKey(w.mediaKey, w.stream, w.channel);
    const have = wavIds.get(k);
    if (have) return { id: have, xml: `<file id="${have}"/>` };
    const id = `wfile-${wavIds.size + 1}`;
    wavIds.set(k, id);
    const block = `<audio><samplecharacteristics><depth>24</depth><samplerate>${srOf(m, w.stream)}</samplerate></samplecharacteristics><channelcount>${w.channels}</channelcount>${chanDesc(w.channels)}</audio>`;
    return { id, xml: `<file id="${id}"><name>${x(w.fileName)}</name><pathurl>${x(pathUrl(w.path))}</pathurl>${rate(m.fps)}<duration>${w.lengthF}</duration><media>${block}</media></file>` };
  };
  const fileDef = (m: Media) => {
    const id = fileIds.get(m.key)!;
    if (first.has(id)) return `<file id="${id}"/>`;
    first.add(id);
    const dur = Math.round((m.durationMs / 1000) * fpsValue(m.fps));
    const path = premierePath(m);
    const fname = path.split(/[\\/]/).pop()!;
    return `<file id="${id}"><name>${x(fname)}</name><pathurl>${x(pathUrl(path))}</pathurl>${rate(m.fps)}<duration>${dur}</duration><timecode>${rate(m.fps)}<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode><media><video><samplecharacteristics>${rate(m.fps)}<width>${m.width}</width><height>${m.height}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics></video>${audioOf(
      m.tracks.map((t) => t.channels),
      m.tracks.map((_, i) => srOf(m, i)),
    )}</media></file>`;
  };
  const links = (i: number) => {
    const out = [`<link><linkclipref>clipitem-v-${i + 1}</linkclipref><mediatype>video</mediatype><trackindex>1</trackindex><clipindex>${i + 1}</clipindex></link>`];
    seqTracks.forEach((_, t) => {
      if (aOn[t]![i] === null) return;
      const clipindex = aOn[t]!.slice(0, i + 1).filter((v) => v !== null).length;
      out.push(`<link><linkclipref>clipitem-a${t + 1}-${i + 1}</linkclipref><mediatype>audio</mediatype><trackindex>${t + 1}</trackindex><clipindex>${clipindex}</clipindex></link>`);
    });
    return out.join("");
  };
  const labelOf = (e: Event) => (e.clip.starred ? "Yellow" : PREMIERE_LABEL[e.clip.label]);
  const clipName = (e: Event) => `${LABEL_DEFAULT[e.clip.label].name}${e.clip.reaction ? " ★" : ""} · ${e.media.name}`;
  const durOf = (m: Media) => Math.round((m.durationMs / 1000) * fpsValue(m.fps));
  const notes = (e: Event) => (e.clip.note ? `<comments><mastercomment1>${x(e.clip.note)}</mastercomment1></comments>` : "");
  /** Audio Levels (linear gain), written only when a level isn't 0 dB, so unchanged projects keep their bytes. */
  const levels = (db: number) =>
    Math.abs(db) < 0.01 ? "" : `<filter><effect><name>Audio Levels</name><effectid>audiolevels</effectid><effectcategory>audiolevels</effectcategory><effecttype>audiolevels</effecttype><mediatype>audio</mediatype><parameter><parameterid>level</parameterid><name>Level</name><valuemin>0</valuemin><valuemax>3.98109</valuemax><value>${dbToGain(db).toFixed(5)}</value></parameter></effect></filter>`;
  const vItems = ev
    .map((e, i) => {
      const f = fileDef(e.media);
      return `<clipitem id="clipitem-v-${i + 1}"><masterclipid>masterclip-${fileIds.get(e.media.key)}</masterclipid><name>${x(clipName(e))}</name><enabled>TRUE</enabled><duration>${durOf(e.media)}</duration>${rate(e.media.fps)}<start>${e.start}</start><end>${e.end}</end><in>${e.clip.inF}</in><out>${e.clip.outF}</out><alphatype>none</alphatype>${f}<sourcetrack><mediatype>video</mediatype><trackindex>1</trackindex></sourcetrack>${links(i)}<labels><label2>${labelOf(e)}</label2></labels>${notes(e)}</clipitem>`;
    })
    .join("");

  // Hayden's audio files: defined once (at first use), at the sequence rate.
  const afIds = new Map<string, string>();
  const afDef = (f: AudioFile): { id: string; xml: string } => {
    const have = afIds.get(f.key);
    if (have) return { id: have, xml: `<file id="${have}"/>` };
    const id = `afile-${afIds.size + 1}`;
    afIds.set(f.key, id);
    return { id, xml: `<file id="${id}"><name>${x(f.name)}</name><pathurl>${x(pathUrl(f.path))}</pathurl>${rate(seqFps)}<duration>${fr(f.durationMs)}</duration><media>${audioOf([f.channels])}</media></file>` };
  };
  const freeItem = (c: AudioClip, st: SeqTrack, ti: number, k: number) => {
    const f = filesOf.get(c.mediaId)!;
    const def = afDef(f);
    const inF = fr(c.srcInMs);
    const len = freeLen(c);
    // Fades go across as clip markers: Premiere's import of keyframed levels from XML isn't reliable enough.
    const fade = [c.fadeInMs > 0 ? `fade in ${(c.fadeInMs / 1000).toFixed(1)} s` : "", c.fadeOutMs > 0 ? `fade out ${(c.fadeOutMs / 1000).toFixed(1)} s` : ""].filter(Boolean).join(", ");
    const marker = fade ? `<marker><comment>${x(fade)}</comment><name>${x(fade)}</name><in>${inF}</in><out>-1</out></marker>` : "";
    return `<clipitem id="clipitem-a${ti + 1}-f${k + 1}"><masterclipid>masterclip-${def.id}</masterclipid><name>${x(f.name)}</name><enabled>TRUE</enabled><duration>${fr(f.durationMs)}</duration>${rate(seqFps)}<start>${c.seqStartFrames}</start><end>${c.seqStartFrames + len}</end><in>${inF}</in><out>${inF + len}</out>${def.xml}<sourcetrack><mediatype>audio</mediatype><trackindex>${st.part === null ? 1 : Math.min(st.part, Math.max(1, f.channels) - 1) + 1}</trackindex></sourcetrack>${levels(c.gainDb + st.t.volumeDb)}${marker}</clipitem>`;
  };
  const side = (st: SeqTrack) => (st.part === null ? "" : st.part === 0 ? " L" : " R");
  const aTrack = (t: number) => {
    const st = seqTracks[t]!;
    if (st.t.kind === "free") return freeOf(st.t).map((c, k) => freeItem(c, st, t, k)).join("");
    return ev
      .map((e, i) => {
        const src = aOn[t]![i];
        if (src === null || src === undefined) return "";
        const w = wavOf(e.media, src, st.part);
        if (w) {
          // WAV mode: the clip reads its own WAV (one stream, track 1), still linked to the video clip.
          const def = wavDef(w, e.media);
          const inF = wavFrame(w.frames, e.clip.inF);
          const outF = inF + (e.clip.outF - e.clip.inF);
          return `<clipitem id="clipitem-a${t + 1}-${i + 1}"><masterclipid>masterclip-${def.id}</masterclipid><name>${x(`${clipName(e)} · ${st.t.name}${side(st)}`)}</name><enabled>TRUE</enabled><duration>${w.lengthF}</duration>${rate(e.media.fps)}<start>${e.start}</start><end>${e.end}</end><in>${inF}</in><out>${outF}</out>${def.xml}<sourcetrack><mediatype>audio</mediatype><trackindex>1</trackindex></sourcetrack>${levels(st.t.volumeDb)}${links(i)}<labels><label2>${labelOf(e)}</label2></labels></clipitem>`;
        }
        return `<clipitem id="clipitem-a${t + 1}-${i + 1}"><masterclipid>masterclip-${fileIds.get(e.media.key)}</masterclipid><name>${x(clipName(e))}</name><enabled>TRUE</enabled><duration>${durOf(e.media)}</duration>${rate(e.media.fps)}<start>${e.start}</start><end>${e.end}</end><in>${e.clip.inF}</in><out>${e.clip.outF}</out><file id="${fileIds.get(e.media.key)}"/><sourcetrack><mediatype>audio</mediatype><trackindex>${srcIndex(e.media, src, st.part)}</trackindex></sourcetrack>${levels(st.t.volumeDb)}${links(i)}<labels><label2>${labelOf(e)}</label2></labels></clipitem>`;
      })
      .join("");
  };
  const markers = p.seq.markers.map((m) => `<marker><comment>${x(m.note)}</comment><name>${x(m.name)}</name><in>${m.frame}</in><out>-1</out></marker>`).join("");
  const clipNoteMarkers = ev
    .filter((e) => e.clip.note)
    .map((e) => `<marker><comment>${x(e.clip.note)}</comment><name>${x(clipName(e))}</name><in>${e.start}</in><out>-1</out></marker>`)
    .join("");
  // One marker per approved sound: from where the sound starts to where it ends, inside the sequence.
  const sfxMarkers = opts.sfx?.markers === false ? "" : sx.marks.map((m) => `<marker><comment>${x(m.comment)}</comment><name>${x(m.name)}</name><in>${Math.min(m.startF, total - 1)}</in><out>${Math.min(m.endF, total)}</out></marker>`).join("");
  // Music Board: one marker per kept song, over the time it plays.
  const musicMarkers = musicMarks(p0, opts.music, tracks).map((m) => `<marker><comment>${x(m.comment)}</comment><name>${x(m.name)}</name><in>${Math.min(m.startF, total - 1)}</in><out>${Math.min(m.endF, total)}</out></marker>`).join("");
  // Premiere may not show track names from XML, so a marker at 0 lists them (legacy exports keep their bytes).
  const nameMarker = legacy || !seqTracks.length ? "" : `<marker><comment>${x(seqTracks.map((st, i) => `A${i + 1} ${st.t.name}${side(st)}`).join(" · "))}</comment><name>Audio tracks</name><in>0</in><out>-1</out></marker>`;
  const isMono = (t: TimelineTrack) => {
    const c = channelsOn(t);
    return c.length > 0 && c.every((n) => n === 1);
  };
  const trackAttrs = (st: SeqTrack) => (legacy ? "" : st.part !== null ? ` currentExplodedTrackIndex="${st.part}" totalExplodedTrackCount="2" premiereTrackType="Mono"` : ` currentExplodedTrackIndex="0" totalExplodedTrackCount="1" premiereTrackType="${isMono(st.t) ? "Mono" : "Stereo"}"`);
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE xmeml>`,
    `<xmeml version="4">`,
    `<sequence id="sequence-1"><uuid>${p.id}</uuid><name>${x(name)}</name><duration>${total}</duration>${rate(seqFps)}`,
    `<timecode>${rate(seqFps)}<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode>`,
    `<media><video><format><samplecharacteristics>${rate(seqFps)}<width>${width}</width><height>${height}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics></format>`,
    `<track>${vItems}<enabled>TRUE</enabled><locked>FALSE</locked></track></video>`,
    `<audio><numOutputChannels>2</numOutputChannels><format><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics></format>`,
    ...seqTracks.map((st, t) => `<track${trackAttrs(st)}>${aTrack(t)}<enabled>TRUE</enabled><locked>FALSE</locked><name>${x(st.t.name)}${side(st)}</name><outputchannelindex>${st.part === null ? (t % 2) + 1 : st.part + 1}</outputchannelindex></track>`),
    `</audio></media>`,
    nameMarker + markers + clipNoteMarkers + sfxMarkers + musicMarkers,
    `</sequence>`,
    `</xmeml>`,
    ``,
  ].join("\n");
}
