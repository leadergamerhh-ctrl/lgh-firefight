/**
 * What SFX Board adds to an export: one marker per approved sound that still sits on a kept clip, and (only when
 * Hayden turns it off) the sounds themselves on SFX tracks where the SFX lane sits (2.8; by default directly under the picture). Orphaned cues (their
 * footage was cut) and anything not approved never go out. With no approved cues the plan is empty and every
 * exporter writes exactly the bytes it always did.
 *
 * Sound files are referenced where they are, in Hayden's own folders: nothing is copied.
 */
import { fpsValue, type AudioClip, type AudioFile, type Project, type TimelineTrack } from "../edit/model";
import { FREE_TRACK_COLOURS } from "../theme/palette";
import { approvedPlaced, orphaned, type CueSpot } from "./engine/board";
import { CATEGORY_NAME, type SfxCue } from "./types";
import { layoutSfx, type SfxLayout } from "../export/septracks/sfxLayout";

export interface SfxExportOpts {
  /** One sequence marker per approved sound (default on). */
  markers?: boolean;
  /** Also place the sounds on SFX tracks (default: the project's old SFX Board choice; the Export dialog and presets
   *  pass the Separate tracks choice, on by default). */
  track?: boolean;
  /** Content hashes of sounds whose files can't be reached now: those export as markers only. */
  offline?: ReadonlySet<string>;
  /** How the SFX tracks are laid out (Separate tracks; default: SFX 1, SFX 2… only when sounds overlap). */
  layout?: SfxLayout;
}

export interface SfxMark {
  cue: SfxCue;
  at: CueSpot;
  /** Sequence frames: where the sound starts (its hit lands on the cue) and where it ends. */
  startF: number;
  endF: number;
  name: string;
  comment: string;
  /** On the SFX track (false: marker only, because the file is offline or the track is off). */
  onTrack: boolean;
}

export interface SfxPlan {
  marks: SfxMark[];
  /** Approved cues on footage that was cut: listed in the summary, never exported. */
  orphans: SfxCue[];
  /** Approved cues whose sound file is offline while the track is ticked: marker only. */
  offline: SfxCue[];
  /** Approved cues with no licence note. */
  noLicence: SfxCue[];
  /** The SFX Board track(s): one lane per set of sounds that don't overlap (normally just one). */
  tracks: TimelineTrack[];
  files: AudioFile[];
  clips: AudioClip[];
}

export const SFX_TRACK_ID = "sfx-board";

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
const dbText = (db: number) => `${db > 0 ? "+" : db < 0 ? "-" : ""}${Math.abs(db)} dB`;

/** The marker comment: category · gain · moment · file · licence. */
export function markerComment(cue: SfxCue): string {
  return [cue.category ? CATEGORY_NAME[cue.category] : "Sound", `gain ${dbText(cue.gainDb)}`, `moment: ${cue.momentType}`, `file: ${cue.soundPath ?? "(no file)"}`, `licence: ${cue.licence || "no licence note"}`].join(" · ");
}

export function sfxPlan(p: Project, o: SfxExportOpts = {}): SfxPlan {
  const empty: SfxPlan = { marks: [], orphans: [], offline: [], noLicence: [], tracks: [], files: [], clips: [] };
  if (!p.sfx?.cues.length) return empty;
  const placed = approvedPlaced(p);
  const orphans = orphaned(p);
  if (!placed.length) return { ...empty, orphans };
  const fps = fpsValue(p.seq.fps);
  const fr = (ms: number) => Math.round((ms / 1000) * fps);
  // The track is an extra on top of the markers: no markers, no track.
  const wantTrack = o.markers !== false && (o.track ?? p.sfx.exportTrack);
  const offline: SfxCue[] = [];
  const marks: SfxMark[] = placed.map(({ cue, at }) => {
    const len = Math.max(1, fr((cue.soundEndMs ?? cue.durMs) - cue.soundStartMs));
    const startF = Math.max(0, at.seqF - fr(cue.leadMs ?? 0));
    const reachable = !!cue.soundPath && !!cue.soundHash && !o.offline?.has(cue.soundHash);
    if (wantTrack && !reachable) offline.push(cue);
    return { cue, at, startF, endF: startF + len, name: `SFX: ${cue.soundName ?? "sound"}`, comment: markerComment(cue), onTrack: wantTrack && reachable };
  });
  const noLicence = placed.filter((x) => !x.cue.licence).map((x) => x.cue);
  if (!wantTrack) return { ...empty, marks, orphans, noLicence };

  // Lanes: a sound that would overlap the one before it on its track goes on the next one, so no sound is cut short.
  const onTrack = marks.filter((x) => x.onTrack);
  const byId = new Map(onTrack.map((m) => [m.cue.id, m]));
  const lanes = layoutSfx(
    onTrack.map((m) => ({ id: m.cue.id, startF: m.startF, endF: m.endF, category: m.cue.category })),
    o.layout,
    SFX_TRACK_ID,
  );
  const tracks: TimelineTrack[] = [];
  const files = new Map<string, AudioFile>();
  const clips: AudioClip[] = [];
  for (const lane of lanes) {
    tracks.push(sfxTrack(lane.id, lane.name));
    for (const id of lane.items) {
      const m = byId.get(id)!;
      const key = `sfx-${m.cue.soundHash}`;
      if (!files.has(key)) files.set(key, { key, contentId: m.cue.soundHash!, path: m.cue.soundPath!, name: fileName(m.cue.soundPath!), durationMs: m.cue.durMs, channels: 2, codec: "", addedAt: 0 });
      clips.push({ id: `sfx-${m.cue.id}`, trackId: lane.id, mediaId: key, srcInMs: m.cue.soundStartMs, srcOutMs: m.cue.soundEndMs ?? m.cue.durMs, seqStartFrames: m.startF, gainDb: m.cue.gainDb, fadeInMs: 0, fadeOutMs: 0 });
    }
  }
  return { marks, orphans, offline, noLicence, tracks, files: [...files.values()], clips };
}

function sfxTrack(id: string, name: string): TimelineTrack {
  return {
    id,
    name,
    colour: FREE_TRACK_COLOURS.sfx,
    kind: "free",
    sources: [],
    include: true,
    mute: false,
    solo: false,
    volumeDb: 0,
    locked: false,
    syncLock: false,
    height: "M",
    collapsed: false,
  };
}
