/** The built-in synonym table: words in song file and folder names → Music Board moods. */
import type { SongMood } from "../types";

type Known = Exclude<SongMood, "uncategorised">;

/** The order moods are listed in when a name says more than one thing. */
export const MOOD_ORDER: Known[] = ["sad", "funny", "victory", "epic", "aggressive", "hype", "tense", "dark", "cinematic", "chill"];

const TABLE: Record<Known, string[]> = {
  hype: ["hype", "trap", "drill", "banger", "energetic", "energy", "upbeat", "party", "club", "edm", "dubstep", "bass", "bounce", "pump", "pumped", "rave", "electro", "house", "hiphop", "hip hop", "rap", "dnb", "drum and bass", "jersey club", "turnt", "lit", "gym", "workout", "sport", "sports", "montage"],
  aggressive: ["aggressive", "phonk", "metal", "rage", "hard", "hardcore", "hardstyle", "brutal", "angry", "fight", "battle", "war", "distorted", "industrial", "heavy", "beast", "savage", "drift", "attack", "punk"],
  epic: ["epic", "heroic", "hero", "orchestral", "trailer", "legend", "legendary", "clutch", "massive", "powerful", "rise", "rising", "final boss", "boss", "anthem", "drop"],
  tense: ["tense", "tension", "suspense", "suspenseful", "sneaky", "stealth", "heist", "chase", "ticking", "countdown", "nervous", "thriller", "spy", "mystery"],
  dark: ["dark", "horror", "creepy", "eerie", "ominous", "evil", "sinister", "scary", "haunted", "grim", "shadow", "doom", "nightmare"],
  funny: ["funny", "quirky", "comedy", "comic", "goofy", "silly", "clown", "cartoon", "kazoo", "pizzicato", "ukulele", "tuba", "polka", "meme", "wacky", "whimsical", "circus", "sneaky snitch", "elevator"],
  chill: ["chill", "lofi", "lo fi", "relax", "relaxed", "relaxing", "calm", "mellow", "smooth", "jazz", "jazzy", "coffee", "study", "chillhop", "vibe", "vibes", "vibey", "sunset", "breeze", "easy", "laid back", "acoustic", "bossa", "nova"],
  sad: ["sad", "emotional", "melancholy", "melancholic", "heartbreak", "heartbroken", "lonely", "tears", "cry", "crying", "loss", "goodbye", "farewell", "sorrow", "touching", "tender", "sentimental", "nostalgic", "nostalgia", "requiem", "tribute"],
  victory: ["victory", "win", "winner", "winning", "triumph", "triumphant", "champion", "champions", "celebrate", "celebration", "fanfare", "royale", "crown", "glory", "uplifting"],
  cinematic: ["cinematic", "ambient", "ambience", "atmosphere", "atmospheric", "atmos", "soundscape", "drone", "score", "documentary", "film", "space", "ethereal", "dreamy", "pads", "piano"],
};

export const MOOD_PHRASES: [string, Known][] = [];
export const MOOD_WORDS = new Map<string, Known>();
for (const mood of MOOD_ORDER) {
  for (const w of TABLE[mood]) {
    if (w.includes(" ")) MOOD_PHRASES.push([w, mood]);
    else if (!MOOD_WORDS.has(w)) MOOD_WORDS.set(w, mood);
  }
}
MOOD_PHRASES.sort((a, b) => b[0].length - a[0].length);

/** Words that say somebody sings or raps on it, and words that say nobody does. */
export const VOCAL_WORDS = new Set(["vocal", "vocals", "lyrics", "lyric", "feat", "ft", "featuring", "acapella", "sung", "singer", "karaoke"]);
export const NO_VOCAL_WORDS = new Set(["instrumental", "instrumentals", "inst", "beat", "karaoke", "backing"]);

/** Moods a measurement may never add when the name already says the opposite. */
export const OPPOSITE: Partial<Record<SongMood, SongMood[]>> = {
  hype: ["sad", "chill", "cinematic"],
  aggressive: ["sad", "chill", "cinematic", "funny"],
  epic: ["funny", "chill", "sad"],
  chill: ["hype", "aggressive", "epic", "tense", "victory"],
  cinematic: ["hype", "aggressive", "funny"],
};
