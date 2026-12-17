/** The built-in synonym table: words in sound file and folder names → SFX Board categories. */
import type { Category } from "../types";

/** When words point two ways, the earlier category wins (a "cartoon fail" is a fail). */
export const PRIORITY: Category[] = ["fail", "stop", "reaction", "hype", "impact", "comedy", "transition", "suspense", "ambience"];

const TABLE: Record<Exclude<Category, "uncategorised">, string[]> = {
  comedy: ["boing", "boink", "bonk", "squeak", "squeaky", "pop", "honk", "horn", "clown", "cartoon", "cartoony", "toon", "meme", "bloop", "blip", "boop", "spring", "kazoo", "rubber", "duck", "quack", "slip", "zip", "wobble", "goofy", "silly", "funny", "comedy", "comic", "slide whistle", "bike horn", "clown horn", "bubble", "ding", "plop"],
  fail: ["fail", "fails", "failed", "sad", "trombone", "wah", "womp", "wamp", "fart", "oof", "letdown", "loser", "lose", "buzzer", "wrong", "error", "sad trombone", "record scratch", "price is wrong", "game over", "flop", "fart"],
  reaction: ["gasp", "laugh", "laughing", "laughter", "giggle", "crowd", "wow", "huh", "ohh", "ooh", "aww", "applause", "clap", "clapping", "cheer", "cheering", "boo", "yay", "scream", "sitcom", "audience", "bruh", "what"],
  // 2.5 (Swipe Picks): win / hype sounds, so a fail never gets a fanfare and a win never gets a sad trombone.
  hype: ["hype", "airhorn", "air horn", "victory", "win", "winner", "winning", "fanfare", "triumph", "celebrate", "celebration", "mlg", "epic", "champion", "level up", "levelup", "goal", "trumpet"],
  impact: ["hit", "punch", "slam", "thud", "boom", "impact", "smash", "crash", "bang", "kick", "stomp", "slap", "whack", "thump", "bass drop", "vine boom", "drop", "explosion", "explode", "braam", "brahm"],
  stop: ["freeze", "stop", "silence", "cricket", "crickets", "pause", "halt", "record stop", "tape stop", "vinyl stop", "rewind"],
  transition: ["whoosh", "woosh", "swish", "swoosh", "riser", "rise", "sweep", "transition", "swipe", "whip", "zoom", "reverse"],
  suspense: ["tension", "drone", "heartbeat", "suspense", "creepy", "dark", "horror", "eerie", "ominous", "stinger", "tension riser"],
  ambience: ["wind", "ambience", "ambient", "atmosphere", "atmos", "pad", "rumble", "room", "tone", "rain", "forest", "city", "ocean", "bed", "background", "loop"],
};

export const PHRASES: [string, Category][] = [];
export const WORDS = new Map<string, Category>();
for (const cat of PRIORITY) {
  for (const w of TABLE[cat as Exclude<Category, "uncategorised">]) {
    if (w.includes(" ")) PHRASES.push([w, cat]);
    else if (!WORDS.has(w)) WORDS.set(w, cat);
  }
}
// Longest phrases first so "record stop" beats a shorter phrase inside it.
PHRASES.sort((a, b) => b[0].length - a[0].length);
