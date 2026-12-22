/**
 * Browse library: any song from his own folders for this range, the fitting moods first. "Put on a card" only deals
 * it onto a card, lined up like the others; it's on the timeline when he keeps it.
 */
import { useEffect, useMemo, useState } from "react";
import { useMusicLib } from "../../musicboard/library/store";
import { playSection, stopSection, useSongPreview } from "../../musicboard/preview/songPlayer";
import { dealSong, type Board } from "../../musicboard/swipe/commands";
import { barred } from "../../musicboard/engine/vibe";
import { MOOD_NAME, SONG_MOODS, type SongMood } from "../../musicboard/types";
import { EnergyLine, LicenceBadge } from "./MusicLibrarySettings";
import { mmss } from "./SongDetail";

const ROWS = 60;

export function SongBrowser({ b, slot, moods, onDone }: { b: Board; slot: number; moods: SongMood[]; onDone: () => void }) {
  const songs = useMusicLib((s) => s.songs);
  const playing = useSongPreview((s) => s.playing);
  const [q, setQ] = useState("");
  const [mood, setMood] = useState<SongMood | "fit" | "all">(moods.length ? "fit" : "all");
  useEffect(() => () => stopSection(), []);
  const bar = b.ctx.guarded ? barred(b.vibe, b.ctx) : [];
  const onCards = new Set(b.hand.slots.map((s) => s.hash));
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return songs.filter((s) => (mood === "all" || (mood === "fit" ? s.moods.some((m) => moods.includes(m)) : s.moods.includes(mood))) && (!t || s.name.toLowerCase().includes(t) || (s.artist ?? "").toLowerCase().includes(t)));
  }, [songs, q, mood, moods]);
  // The first card that isn't kept, when he opened this from a kept one.
  const to = b.hand.slots[slot]?.cueId ? b.hand.slots.findIndex((s) => !s.cueId) : slot;
  return (
    <section className="mb-browser" aria-label="Browse your music library" data-testid="mb-browser">
      <div className="row">
        <input className="input small grow" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search songs" aria-label="Search songs" autoFocus />
        <select className="input small" value={mood} onChange={(e) => setMood(e.target.value as SongMood | "fit" | "all")} aria-label="Mood">
          {moods.length ? <option value="fit">Fits this moment</option> : null}
          <option value="all">All moods</option>
          {SONG_MOODS.map((m) => (
            <option key={m} value={m}>
              {MOOD_NAME[m]}
            </option>
          ))}
        </select>
        <button className="btn small ghost" onClick={onDone} data-testid="mb-browser-close">
          Close
        </button>
      </div>
      <ul className="mb-browse-list">
        {list.slice(0, ROWS).map((s) => {
          const no = s.offline ? "Its file is offline" : !s.measured ? "Not analysed yet" : s.moods.some((m) => bar.includes(m)) ? "This clip is protected" : onCards.has(s.hash) ? "Already on a card" : null;
          return (
            <li key={s.hash} data-testid="mb-browse-row" data-song={s.name}>
              <button className="btn icon small" onClick={() => (playing === s.hash ? stopSection() : void playSection(s.hash, s.dropMs !== null ? Math.max(0, s.dropMs - 4000) : 0, s.durMs))} disabled={s.offline} aria-label={playing === s.hash ? `Stop ${s.name}` : `Play ${s.name}`}>
                {playing === s.hash ? "■" : "▶"}
              </button>
              <span className="mb-browse-name">
                <span className="ellip" title={s.path}>
                  {s.name}
                </span>
                <span className="faint">
                  {s.moods.map((m) => MOOD_NAME[m]).join(", ")} · {s.unsure ? "beat not sure" : `${Math.round(s.bpm)} BPM`} · {mmss(s.durMs)}
                </span>
              </span>
              <EnergyLine line={s.line} w={48} h={16} />
              <LicenceBadge v={s.licence} />
              <button className="btn small" disabled={!!no} title={no ?? "Lines it up and puts it on the card; you still decide"} onClick={() => dealSong(b, Math.max(0, to), s) && onDone()} data-testid="mb-browse-use">
                Put on a card
              </button>
            </li>
          );
        })}
      </ul>
      {list.length > ROWS ? <p className="faint">Showing {ROWS} of {list.length}. Search to narrow it down.</p> : null}
      {list.length ? null : <p className="dim">No songs match.</p>}
    </section>
  );
}
