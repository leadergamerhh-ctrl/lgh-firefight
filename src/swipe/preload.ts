/**
 * Three reusable players for Swipe review: the current card plus the next two, preloaded and parked on their first
 * frame, so a swipe never waits for video. Players are recycled (never more than 3 video elements). Each player has
 * the clip's audio tracks (Game / Mic / Party) kept in sync with the picture, and loops inside the clip.
 */
import { backend } from "../backend";
import { f2ms, type Clip, type Media } from "../edit/model";
import { useApp, type MediaRt } from "../state/store";
import { NO_TRACKS } from "../tracks/trackTable";
import { audioTracks, videoUrl } from "../ui/playback/sources";

export const POOL_SIZE = 3;
const DRIFT_S = 0.04;

export class Player {
  readonly video: HTMLVideoElement;
  audio: HTMLAudioElement[] = [];
  private audioKey = "";
  clipId: string | null = null;
  inSec = 0;
  outSec = 0;
  rate = 1;
  playing = false;
  private raf = 0;
  volume = 1;

  constructor() {
    this.video = document.createElement("video");
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.preload = "auto";
    this.video.className = "card-video";
    if (backend.kind === "tauri") this.video.crossOrigin = "anonymous";
  }

  load(c: Clip, m: Media, rt: MediaRt | undefined) {
    this.pause();
    this.clipId = c.id;
    this.inSec = f2ms(c.inF, m.fps) / 1000;
    this.outSec = f2ms(c.outF, m.fps) / 1000;
    const url = videoUrl(m, rt);
    if (url && this.video.getAttribute("src") !== url) this.video.src = url;
    if (!url) this.video.removeAttribute("src");
    const tracks = audioTracks(m, rt, useApp.getState().h?.present.tracks ?? NO_TRACKS);
    const key = tracks.map((t) => t.url).join("|");
    if (key !== this.audioKey) {
      for (const a of this.audio) {
        a.pause();
        a.removeAttribute("src");
      }
      this.audio = tracks.map((t) => {
        const a = new Audio();
        a.preload = "auto";
        a.src = t.url;
        a.volume = Math.min(1, t.gain * this.volume);
        return a;
      });
      this.audioKey = key;
    }
    this.seek(this.inSec);
  }

  seek(sec: number) {
    sec = Math.max(this.inSec, Math.min(this.outSec - 0.05, sec));
    if (this.video.getAttribute("src")) this.video.currentTime = sec;
    for (const a of this.audio) a.currentTime = sec;
  }

  time(): number {
    return this.video.getAttribute("src") ? this.video.currentTime : this.inSec;
  }

  setRate(r: number) {
    this.rate = r;
    this.video.playbackRate = r;
    for (const a of this.audio) a.playbackRate = r;
  }

  play() {
    if (this.playing) return;
    this.playing = true;
    if (this.time() >= this.outSec - 0.1) this.seek(this.inSec);
    void this.video.play().catch(() => {});
    for (const a of this.audio) void a.play().catch(() => {});
    const tick = () => {
      if (!this.playing) return;
      const t = this.time();
      if (t >= this.outSec - 0.02 || this.video.ended) {
        // Loop inside the clip.
        this.seek(this.inSec);
      } else for (const a of this.audio) if (Math.abs(a.currentTime - t) > DRIFT_S) a.currentTime = t;
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  pause() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.video.pause();
    for (const a of this.audio) a.pause();
  }

  setVolume(v: number) {
    this.volume = v;
    for (const a of this.audio) a.volume = Math.min(1, v);
  }

  dispose() {
    this.pause();
    this.video.removeAttribute("src");
    this.video.load();
    for (const a of this.audio) a.removeAttribute("src");
    this.audio = [];
  }
}

/** Keeps the three players assigned to [current, next, next+1]; reuses a player already holding a clip. */
export class Pool {
  readonly players: Player[] = Array.from({ length: POOL_SIZE }, () => new Player());

  assign(want: (Clip | null)[], media: (key: string) => Media | undefined, rt: (key: string) => MediaRt | undefined): Map<string, Player> {
    const out = new Map<string, Player>();
    const free = new Set(this.players);
    const clips = want.filter((c): c is Clip => !!c).slice(0, POOL_SIZE);
    for (const c of clips) {
      const p = this.players.find((x) => x.clipId === c.id && free.has(x));
      if (p) {
        out.set(c.id, p);
        free.delete(p);
      }
    }
    for (const c of clips) {
      if (out.has(c.id)) continue;
      const p = [...free][0];
      const m = media(c.mediaKey);
      if (!p || !m) continue;
      free.delete(p);
      p.load(c, m, rt(c.mediaKey));
      out.set(c.id, p);
    }
    return out;
  }

  pauseAll() {
    for (const p of this.players) p.pause();
  }

  dispose() {
    for (const p of this.players) p.dispose();
  }
}
