/** Callout's data: the words the bundled speech engine heard, as the Rust job writes them (transcript.json.gz). */
export type VoiceTrack = "mic" | "party" | "mix";

export interface Word {
  id: string;
  /** The recording's media key. */
  mediaId: string;
  track: VoiceTrack;
  trackIndex: number;
  srcStartMs: number;
  srcEndMs: number;
  text: string;
  /** 0–1: the model's lowest token probability for this word. */
  conf: number;
  /** "hard" um/uh…, "soft" like/you know…, "maybe" a wordless voice burst (shown as [uh?]). */
  filler?: "hard" | "soft" | "maybe";
  /** Hayden fixed the word (double-click). */
  edited?: boolean;
}

export interface TrackText {
  index: number;
  role: VoiceTrack;
  words: Word[];
  note: string | null;
  speechMs: number;
  droppedNoVoice: number;
  droppedRepeats: number;
  droppedAbsurd: number;
}

export interface Transcript {
  version: number;
  mediaId: string;
  model: "accurate" | "fast";
  device: "vulkan" | "cpu" | null;
  tracks: TrackText[];
  seconds: number;
  mediaMs: number;
}

/** Below this the word is shown muted and italic ("not sure"). */
export const UNSURE_CONF = 0.45;

export const SPEAKER: Record<VoiceTrack, string> = { mic: "YOU", party: "PARTY", mix: "VOICE" };

/** All words of a transcript, sorted by time (every voice track interleaved). */
export function allWords(t: Transcript | null | undefined): Word[] {
  if (!t) return [];
  return t.tracks.flatMap((x) => x.words).sort((a, b) => a.srcStartMs - b.srcStartMs || a.trackIndex - b.trackIndex);
}

/** The text shown for a word: Hayden's fix if he made one. */
export const shown = (w: Word, edits: Record<string, string>): string => edits[w.id] ?? (w.filler === "maybe" ? "[uh?]" : w.text);

export const bare = (s: string) => s.toLowerCase().replace(/[^a-z0-9']/g, "");
