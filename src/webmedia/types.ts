/**
 * Shared shapes for the in-browser media readers (web edition only). Recordings are read in place through
 * `Blob.slice`, never copied or changed: a demuxer only builds an index of where each frame sits in the file.
 */

/** Random access to a recording's bytes. */
export interface ByteSource {
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

export function blobSource(b: Blob): ByteSource {
  return {
    size: b.size,
    read: async (o, l) => new Uint8Array(await b.slice(o, Math.min(b.size, o + l)).arrayBuffer()),
  };
}

/** Where every frame of one track sits: byte offset, size, presentation time (ms) and keyframe flag. */
export interface Samples {
  n: number;
  off: Float64Array;
  size: Uint32Array;
  ptsMs: Float64Array;
  key: Uint8Array;
}

export class SampleList {
  n = 0;
  private off = new Float64Array(1024);
  private size = new Uint32Array(1024);
  private pts = new Float64Array(1024);
  private key = new Uint8Array(1024);
  push(off: number, size: number, ptsMs: number, key: boolean) {
    if (this.n === this.off.length) {
      const grow = <T extends Float64Array | Uint32Array | Uint8Array>(a: T): T => {
        const b = new (a.constructor as { new (n: number): T })(a.length * 2);
        b.set(a);
        return b;
      };
      this.off = grow(this.off);
      this.size = grow(this.size);
      this.pts = grow(this.pts);
      this.key = grow(this.key);
    }
    this.off[this.n] = off;
    this.size[this.n] = size;
    this.pts[this.n] = ptsMs;
    this.key[this.n] = key ? 1 : 0;
    this.n++;
  }
  finish(): Samples {
    return { n: this.n, off: this.off.slice(0, this.n), size: this.size.slice(0, this.n), ptsMs: this.pts.slice(0, this.n), key: this.key.slice(0, this.n) };
  }
}

export interface VideoTrack {
  kind: "video";
  id: number;
  /** WebCodecs codec string ("avc1.64002a"), or "" when the format is not one the browser can decode. */
  codec: string;
  /** Short name for messages: "H.264", "HEVC", "AV1", "VP9"… */
  format: string;
  description?: Uint8Array;
  width: number;
  height: number;
  samples: Samples;
}

export interface AudioTrack {
  kind: "audio";
  id: number;
  codec: string;
  format: string;
  /** AAC AudioSpecificConfig or OpusHead. */
  description?: Uint8Array;
  sampleRate: number;
  channels: number;
  /** OBS track name when the file carries one. */
  title: string | null;
  /** Samples of encoder delay to drop at the start (AAC priming / Opus pre-skip), at `sampleRate`. */
  primingSamples: number;
  samples: Samples;
}

export interface Demuxed {
  container: "mp4" | "matroska" | "webm";
  durationMs: number;
  video: VideoTrack | null;
  audio: AudioTrack[];
}

export class MediaError extends Error {}
