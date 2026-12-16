/**
 * Cinematic Open → Premiere (§B9): its own xmeml v4 file with ONE sequence, "Cinematic Open – <version>".
 *   V1   the shots, from the original recordings (or their MP4 copies), correct in/out, constant speed via the
 *        standard Time Remap filter; dissolves as standard cross-dissolves (when both shots have the frames for it).
 *   A    every source audio track (the main export's all-tracks rule), levels from the slot's game/mic mix,
 *        then "Cinematic Music" (Hayden's file, read in place) and "Narration".
 *   Markers: each act, the drop, cards, flashes / dips, camera pushes; optionally every bar.
 * The main sequence's export is a separate file and never changes because of this one.
 */
import { fpsValue, type Media, type Project } from "../edit/model";
import { exportTracks } from "./xmeml";
import { isNtsc, pathUrl, premierePath, timebase, xmlEscape as x } from "./common";
import { dbToGain, roleOf, streamOn } from "../tracks/trackTable";
import { CARD_NAME, msToF, planIntro, type IntroPlan, type PlacedShot } from "../cinematic/exportPlan";
import { gridOf, type MusicAnalysis } from "../cinematic/music";
import type { IntroVersion } from "../cinematic/types";

export interface CinematicXmlOpts {
  /** A sequence marker on every bar (off by default: it's a lot of markers). */
  barMarkers?: boolean;
  /** Recordings that are offline (left out and listed). */
  offline?: ReadonlySet<string>;
  /** The song's analysis, for the drop and bar markers. */
  analysis?: MusicAnalysis | null;
}

export const cinematicSeqName = (v: IntroVersion) => `Cinematic Open – ${v.name}`;

const rateOf = (fps: Media["fps"]) => `<rate><timebase>${timebase(fps)}</timebase><ntsc>${isNtsc(fps) ? "TRUE" : "FALSE"}</ntsc></rate>`;
const oneAudio = (c: number) => `<audio><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics><channelcount>${Math.max(1, c)}</channelcount></audio>`;
const levels = (db: number) =>
  Math.abs(db) < 0.01 ? "" : `<filter><effect><name>Audio Levels</name><effectid>audiolevels</effectid><effectcategory>audiolevels</effectcategory><effecttype>audiolevels</effecttype><mediatype>audio</mediatype><parameter><parameterid>level</parameterid><name>Level</name><valuemin>0</valuemin><valuemax>3.98109</valuemax><value>${dbToGain(db).toFixed(5)}</value></parameter></effect></filter>`;
/** Constant speed: FCP 7 / Premiere's Time Remap with variable speed off. */
const timeRemap = (speed: number) =>
  `<filter><effect><name>Time Remap</name><effectid>timeremap</effectid><effectcategory>motion</effectcategory><effecttype>motion</effecttype><mediatype>video</mediatype><parameter authoringApp="PremierePro"><parameterid>variablespeed</parameterid><name>variablespeed</name><valuemin>0</valuemin><valuemax>1</valuemax><value>0</value></parameter><parameter authoringApp="PremierePro"><parameterid>speed</parameterid><name>speed</name><valuemin>-100000</valuemin><valuemax>100000</valuemax><value>${Math.round(speed * 100)}</value></parameter><parameter authoringApp="PremierePro"><parameterid>reverse</parameterid><name>reverse</name><value>FALSE</value></parameter><parameter authoringApp="PremierePro"><parameterid>frameblending</parameterid><name>frameblending</name><value>FALSE</value></parameter></effect></filter>`;

interface Mark {
  name: string;
  comment: string;
  in: number;
}

/** Dissolve length: 0.6 s, centred on the cut, only when both shots have the frames to cover it. */
function dissolveFrames(a: PlacedShot, b: PlacedShot, fps: IntroPlan["fps"]): number {
  const half = Math.max(1, Math.round(msToF(300, fps)));
  const durA = Math.round((a.media.durationMs / 1000) * fpsValue(a.media.fps));
  const ok = a.outF + half <= durA && b.inF - half >= 0 && a.seqOut === b.seqIn && a.seqOut - a.seqIn > half * 2 && b.seqOut - b.seqIn > half * 2;
  return ok ? half * 2 : 0;
}

export function toCinematicXmeml(p: Project, v: IntroVersion, opts: CinematicXmlOpts = {}): { xml: string; plan: IntroPlan; notes: string[] } {
  if (!v.built) throw new Error("Build the intro first.");
  const built = v.built;
  const plan = planIntro(p, built, opts.offline);
  const fps = plan.fps;
  const total = Math.max(1, plan.lengthF);
  const notes: string[] = [];
  if (plan.offline.length) notes.push(`Left out (offline): ${plan.offline.join(", ")}`);
  const fileIds = new Map<string, string>();
  const defined = new Set<string>();
  const fileDef = (m: Media) => {
    if (!fileIds.has(m.key)) fileIds.set(m.key, `file-${fileIds.size + 1}`);
    const id = fileIds.get(m.key)!;
    if (defined.has(id)) return `<file id="${id}"/>`;
    defined.add(id);
    const dur = Math.round((m.durationMs / 1000) * fpsValue(m.fps));
    const path = premierePath(m);
    return `<file id="${id}"><name>${x(path.split(/[\\/]/).pop()!)}</name><pathurl>${x(pathUrl(path))}</pathurl>${rateOf(m.fps)}<duration>${dur}</duration><timecode>${rateOf(m.fps)}<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode><media><video><samplecharacteristics>${rateOf(m.fps)}<width>${m.width}</width><height>${m.height}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics></video>${m.tracks.map((t) => oneAudio(t.channels)).join("")}</media></file>`;
  };
  const durOf = (m: Media) => Math.round((m.durationMs / 1000) * fpsValue(m.fps));
  const nameOf = (s: PlacedShot) => `${s.slot.role ?? "shot"} · ${s.media.name}`;

  // The source audio tracks, as the main export would send them (switched-off tracks stay off).
  const srcTracks = exportTracks(p).on.filter((t) => t.kind === "source");
  const aOn = srcTracks.map((t) => plan.shots.map((s) => streamOn(t, s.media.key)));
  const links = (i: number) => {
    const out = [`<link><linkclipref>cv-${i + 1}</linkclipref><mediatype>video</mediatype><trackindex>1</trackindex><clipindex>${i + 1}</clipindex></link>`];
    srcTracks.forEach((_, t) => {
      if (aOn[t]![i] === null) return;
      const clipindex = aOn[t]!.slice(0, i + 1).filter((z) => z !== null).length;
      out.push(`<link><linkclipref>ca${t + 1}-${i + 1}</linkclipref><mediatype>audio</mediatype><trackindex>${t + 1}</trackindex><clipindex>${clipindex}</clipindex></link>`);
    });
    return out.join("");
  };

  // V1, with cross-dissolves between shots that ask for one.
  const marks: Mark[] = [];
  const v1: string[] = [];
  plan.shots.forEach((s, i) => {
    const prev = plan.shots[i - 1];
    if (prev && s.slot.transitionIn === "dissolve") {
      const d = dissolveFrames(prev, s, fps);
      if (d) v1.push(`<transitionitem><start>${s.seqIn - d / 2}</start><end>${s.seqIn + d / 2}</end><alignment>center</alignment>${rateOf(fps)}<effect><name>Cross Dissolve</name><effectid>Cross Dissolve</effectid><effectcategory>Dissolve</effectcategory><effecttype>transition</effecttype><mediatype>video</mediatype></effect></transitionitem>`);
      else marks.push({ name: "Dissolve", comment: "Cross dissolve here (not enough frames around the cut to add it automatically)", in: s.seqIn });
    }
    if (s.slot.transitionIn === "flash" || s.slot.transitionIn === "dip") marks.push({ name: s.slot.transitionIn === "flash" ? "Flash" : "Dip to black", comment: s.slot.transitionIn === "flash" ? "A quick flash to white on this cut" : "A short dip to black on this cut", in: s.seqIn });
    if (s.slot.move === "push") marks.push({ name: "Push in", comment: "Push in 100→106 % over this shot (Motion → Scale)", in: s.seqIn });
    if (s.slot.flags.includes("hud")) marks.push({ name: "HUD shot", comment: "This shot has the game HUD: not enough HUD-free footage for this slot", in: s.seqIn });
    const file = fileDef(s.media);
    v1.push(
      `<clipitem id="cv-${i + 1}"><masterclipid>masterclip-${fileIds.get(s.media.key)}</masterclipid><name>${x(nameOf(s))}</name><enabled>TRUE</enabled><duration>${durOf(s.media)}</duration>${rateOf(s.media.fps)}<start>${s.seqIn}</start><end>${s.seqOut}</end><in>${s.inF}</in><out>${s.outF}</out><alphatype>none</alphatype>${file}<sourcetrack><mediatype>video</mediatype><trackindex>1</trackindex></sourcetrack>${s.speed !== 1 ? timeRemap(s.speed) : ""}${links(i)}<comments><mastercomment1>${x(s.slot.why)}</mastercomment1></comments></clipitem>`,
    );
  });
  if (plan.shots.some((s) => s.speed !== 1)) notes.push("Slow-motion shots use Premiere's Time Remap (constant speed).");

  const aTracks: string[] = srcTracks.map((t, ti) => {
    const items = plan.shots
      .map((s, i) => {
        const stream = aOn[ti]![i];
        if (stream === null || stream === undefined) return "";
        const db = (roleOf(s.media, stream) === "mic" ? s.slot.micDb : s.slot.gameDb) + t.volumeDb;
        return `<clipitem id="ca${ti + 1}-${i + 1}"><masterclipid>masterclip-${fileIds.get(s.media.key)}</masterclipid><name>${x(nameOf(s))}</name><enabled>TRUE</enabled><duration>${durOf(s.media)}</duration>${rateOf(s.media.fps)}<start>${s.seqIn}</start><end>${s.seqOut}</end><in>${s.inF}</in><out>${s.outF}</out><file id="${fileIds.get(s.media.key)}"/><sourcetrack><mediatype>audio</mediatype><trackindex>${stream + 1}</trackindex></sourcetrack>${s.speed !== 1 ? timeRemap(s.speed) : ""}${levels(db)}${links(i)}</clipitem>`;
      })
      .join("");
    return `<track>${items}<enabled>TRUE</enabled><locked>FALSE</locked><name>${x(t.name)}</name><outputchannelindex>${(ti % 2) + 1}</outputchannelindex></track>`;
  });

  // Cinematic Music: Hayden's song from where the intro starts in it, as long as the intro.
  const music = v.music;
  let musicTrack = "";
  if (music) {
    const off = music.fix.offsetMs ?? 0;
    const inF = msToF(off, fps);
    const songF = Math.max(1, msToF(music.durationMs, fps));
    const len = Math.max(1, Math.min(total, songF - inF));
    const fade = (music.fix.ending ?? "cut") === "fade" ? `<marker><comment>Fade the music out over the last 2 s</comment><name>Music fade out</name><in>${inF + Math.max(0, len - msToF(2000, fps))}</in><out>-1</out></marker>` : "";
    musicTrack = `<clipitem id="cm-1"><masterclipid>masterclip-music-1</masterclipid><name>${x(music.name)}</name><enabled>TRUE</enabled><duration>${songF}</duration>${rateOf(fps)}<start>0</start><end>${len}</end><in>${inF}</in><out>${inF + len}</out><file id="music-1"><name>${x(music.name)}</name><pathurl>${x(pathUrl(music.path))}</pathurl>${rateOf(fps)}<duration>${songF}</duration><media>${oneAudio(2)}</media></file><sourcetrack><mediatype>audio</mediatype><trackindex>1</trackindex></sourcetrack>${fade}</clipitem>`;
  } else notes.push("No music chosen: the Cinematic Music track is empty.");
  const n = srcTracks.length;
  aTracks.push(`<track>${musicTrack}<enabled>TRUE</enabled><locked>FALSE</locked><name>Cinematic Music</name><outputchannelindex>${(n % 2) + 1}</outputchannelindex></track>`);
  aTracks.push(`<track><enabled>TRUE</enabled><locked>FALSE</locked><name>Narration</name><outputchannelindex>${((n + 1) % 2) + 1}</outputchannelindex></track>`);

  // Sequence markers: acts, cards, the drop, (bars).
  for (const a of built.acts) marks.push({ name: a.name, comment: `Act: ${a.name}`, in: msToF(a.startMs, fps) });
  for (const c of built.cards) marks.push({ name: CARD_NAME[c.kind] ?? c.kind, comment: `${CARD_NAME[c.kind] ?? c.kind} (${((c.endMs - c.startMs) / 1000).toFixed(1)} s)`, in: msToF(c.startMs, fps) });
  const a = opts.analysis ?? null;
  if (a && music) {
    const g = gridOf(a, music.fix);
    const off = music.fix.offsetMs ?? 0;
    if (g.dropMs !== null && g.dropMs >= off && g.dropMs - off < built.lengthMs) marks.push({ name: "DROP", comment: "The music drop", in: msToF(g.dropMs - off, fps) });
    if (opts.barMarkers)
      g.barsIdx.forEach((bi, k) => {
        const t = g.beatsMs[bi]! - off;
        if (t >= 0 && t < built.lengthMs) marks.push({ name: `Bar ${k + 1}`, comment: "", in: msToF(t, fps) });
      });
  }
  marks.sort((p1, p2) => p1.in - p2.in);
  const names = [...srcTracks.map((t) => t.name), "Cinematic Music", "Narration"];
  const markerXml = [`<marker><comment>${x(names.map((nm, i) => `A${i + 1} = ${nm}`).join(", "))}</comment><name>Audio tracks</name><in>0</in><out>-1</out></marker>`, ...marks.map((m) => `<marker><comment>${x(m.comment)}</comment><name>${x(m.name)}</name><in>${Math.min(Math.max(0, m.in), total - 1)}</in><out>-1</out></marker>`)].join("");

  const m0 = plan.shots[0]?.media ?? p.media[0];
  const xml = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<!DOCTYPE xmeml>`,
    `<xmeml version="4">`,
    `<sequence id="cinematic-open"><uuid>${x(`${p.id}-${v.id}`)}</uuid><name>${x(cinematicSeqName(v))}</name><duration>${total}</duration>${rateOf(fps)}`,
    `<timecode>${rateOf(fps)}<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode>`,
    `<media><video><format><samplecharacteristics>${rateOf(fps)}<width>${m0?.width ?? 1920}</width><height>${m0?.height ?? 1080}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics></format>`,
    `<track>${v1.join("")}<enabled>TRUE</enabled><locked>FALSE</locked></track></video>`,
    `<audio><numOutputChannels>2</numOutputChannels><format><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics></format>`,
    ...aTracks,
    `</audio></media>`,
    markerXml,
    `</sequence>`,
    `</xmeml>`,
    ``,
  ].join("\n");
  return { xml, plan, notes };
}
