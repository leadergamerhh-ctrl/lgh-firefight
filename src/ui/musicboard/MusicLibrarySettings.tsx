/**
 * Settings → Music Board → Music library: the folders Music Board reads songs from (read-only) and the song table
 * (search, moods, licence, tempo and drop fixes, vocals, favourite, never suggest, play).
 */
import { useEffect, useMemo, useState } from "react";
import { backend } from "../../backend";
import { cancelMusicScan, editSongs, pickMusicFolder, removeMusicFolder, rescanMusic, startMusicLib, updateMusicFolder, useMusicLib } from "../../musicboard/library/store";
import { forgetBroken, stopSection } from "../../musicboard/preview/songPlayer";
import { LICENCE_NAME, LICENCE_TIP, LICENCES, MOOD_NAME, SONG_MOODS, type Licence, type MusicFolder, type Song, type SongMood } from "../../musicboard/types";
import { mmss, SongDetail } from "./SongDetail";

const ROWS = 200;

/** The energy line: 24 loudness points over the song. */
export function EnergyLine({ line, w = 72, h = 18 }: { line: number[]; w?: number; h?: number }) {
  const d = line.length > 1 ? `M${line.map((v, i) => `${((i / (line.length - 1)) * w).toFixed(1)} ${(h - 1 - v * (h - 2)).toFixed(1)}`).join("L")}` : "";
  return (
    <svg className="mb-line" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden>
      <path d={d} />
    </svg>
  );
}

const LICENCE_SHORT: Record<Licence, string> = { "": "Licence ?", safe: "Safe", credit: "Credit" };

/** `short` on the cards, where there is little room; the tooltip and the label always say it in full. */
export function LicenceBadge({ v, short }: { v: Licence; short?: boolean }) {
  return (
    <span className={`chip mb-lic ${v || "unknown"}`} title={LICENCE_TIP[v]} aria-label={v === "" ? "Licence unknown" : LICENCE_NAME[v]}>
      {short ? LICENCE_SHORT[v] : v === "" ? "Licence unknown" : LICENCE_NAME[v]}
    </span>
  );
}

function LicencePick({ v, onChange, label }: { v: Licence; onChange: (l: Licence) => void; label: string }) {
  return (
    <select className="input small" value={v} onChange={(e) => onChange(e.target.value as Licence)} aria-label={label} title={LICENCE_TIP[v]}>
      {LICENCES.map((l) => (
        <option key={l} value={l}>
          {LICENCE_NAME[l]}
        </option>
      ))}
    </select>
  );
}

function FolderRow({ f, measured }: { f: MusicFolder; measured: number }) {
  const [sure, setSure] = useState(false);
  const [open, setOpen] = useState(false);
  return (
    <li className={`sfx-folder ${f.offline ? "offline" : ""}`} data-testid="mb-folder">
      <div className="sfx-folder-main">
        <span className="mono path" title={f.path}>
          {f.path}
        </span>
        <span className="faint" data-testid="mb-folder-status">
          {f.offline ? `Your music folder is offline (${f.path}). Its songs stay listed but aren't dealt.` : `${f.count} song${f.count === 1 ? "" : "s"} · ${measured} analysed`}
          {f.unreadable.length ? (
            <button className="link" onClick={() => setOpen(!open)}>
              {" "}
              · {f.unreadable.length} couldn't be read
            </button>
          ) : null}
        </span>
      </div>
      <label className="setting check tight">
        <input type="checkbox" checked={f.recursive} onChange={(e) => void updateMusicFolder(f.id, { recursive: e.target.checked })} />
        <span>Include subfolders</span>
      </label>
      <LicencePick v={f.licence} label="Licence for this folder" onChange={(l) => void updateMusicFolder(f.id, { licence: l })} />
      <div className="row">
        <button className="btn small" onClick={() => (forgetBroken(), rescanMusic(f.id))}>
          Rescan
        </button>
        {sure ? (
          <>
            <button className="btn small danger" onClick={() => void removeMusicFolder(f.id)} data-testid="mb-folder-remove-yes">
              Remove from list
            </button>
            <button className="btn small ghost" onClick={() => setSure(false)}>
              Keep
            </button>
          </>
        ) : (
          <button className="btn small ghost" onClick={() => setSure(true)} data-testid="mb-folder-remove">
            Remove
          </button>
        )}
      </div>
      {sure ? <p className="hint">Takes this folder off Music Board's list. The folder and its songs stay exactly where they are.</p> : null}
      {open ? (
        <ul className="sfx-unreadable">
          {f.unreadable.map((u) => (
            <li key={u.path}>
              <span className="mono">{u.path}</span> <span className="faint">{u.reason}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function MoodPick({ s }: { s: Song }) {
  const toggle = (m: SongMood) => {
    const now: SongMood[] = s.moods.filter((x) => x !== "uncategorised");
    const next: SongMood[] = now.includes(m) ? now.filter((x) => x !== m) : [...now, m];
    void editSongs([s.hash], { moods: next.length ? next : null });
  };
  return (
    <div className="mb-moods" role="group" aria-label={`Moods for ${s.name}`}>
      {SONG_MOODS.filter((m) => m !== "uncategorised").map((m) => (
        <button key={m} className={`chip toggle ${s.moods.includes(m) ? "on" : ""}`} aria-pressed={s.moods.includes(m)} onClick={() => toggle(m)} data-testid={`mb-mood-${m}`}>
          {MOOD_NAME[m]}
        </button>
      ))}
      {s.moodSource === "hayden" ? (
        <button className="link" onClick={() => void editSongs([s.hash], { moods: null })}>
          Back to the guess
        </button>
      ) : null}
    </div>
  );
}

function SongRow({ s, open, onOpen }: { s: Song; open: boolean; onOpen: () => void }) {
  const [credit, setCredit] = useState(s.credit);
  useEffect(() => setCredit(s.credit), [s.credit]);
  const ready = s.measured > 0;
  return (
    <>
      <tr className={`${s.offline ? "offline" : ""} ${open ? "open" : ""}`} data-testid="mb-song" data-song={s.name}>
        <td className="name" title={s.path}>
          <button className="link mb-open" aria-expanded={open} onClick={onOpen} data-testid="mb-song-open">
            {open ? "▾" : "▸"} {s.name}
          </button>
          {s.also?.length ? <span className="faint"> ×{s.also.length + 1}</span> : null}
        </td>
        <td className="mono num">{mmss(s.durMs)}</td>
        <td className="mono num" title={s.unsure ? "Beat unsure: open the song and tap the tempo" : undefined}>
          {ready ? (s.bpm > 0 ? `${Math.round(s.bpm)}${s.unsure ? "?" : ""}` : "–") : "…"}
        </td>
        <td>
          <EnergyLine line={s.line} />
        </td>
        <td>
          <span className="mb-chips" title={`Moods ${s.moodWhy.join(", ")}`}>
            {s.moods.map((m) => (
              <span className="chip" key={m}>
                {MOOD_NAME[m]}
              </span>
            ))}
          </span>
        </td>
        <td className="mono num">{ready ? (s.dropMs !== null ? mmss(s.dropMs) : "no") : "…"}</td>
        <td>
          <LicenceBadge v={s.licence} />
        </td>
        <td>
          <button className={`btn icon small fav ${s.favourite ? "on" : ""}`} aria-pressed={s.favourite} aria-label={`Favourite ${s.name}`} onClick={() => void editSongs([s.hash], { favourite: s.favourite ? null : true })}>
            ★
          </button>
        </td>
        <td>
          <button className={`btn icon small fav ${s.never ? "on" : ""}`} aria-pressed={s.never} aria-label={`Never suggest ${s.name}`} title="Never suggest this song" onClick={() => void editSongs([s.hash], { never: s.never ? null : true })} data-testid="mb-never">
            🚫
          </button>
        </td>
      </tr>
      {open ? (
        <tr className="mb-detail-row">
          <td colSpan={9}>
            {ready ? <SongDetail s={s} /> : <p className="faint">Not measured yet: the scan is still on its way.</p>}
            <MoodPick s={s} />
            <div className="row mb-more">
              <label className="setting check tight">
                <input type="checkbox" checked={s.vocals} onChange={(e) => void editSongs([s.hash], { vocals: e.target.checked })} />
                <span>Has vocals</span>
              </label>
              <LicencePick v={s.licence} label={`Licence for ${s.name}`} onChange={(l) => void editSongs([s.hash], { licence: l })} />
              <input className="input small grow" placeholder="Credit line for the YouTube description" aria-label={`Credit line for ${s.name}`} value={credit} onChange={(e) => setCredit(e.target.value)} onBlur={() => credit !== s.credit && void editSongs([s.hash], { credit: credit.trim() || null })} />
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}

export function MusicLibrarySettings() {
  const lib = useMusicLib((s) => s.lib);
  const songs = useMusicLib((s) => s.songs);
  const error = useMusicLib((s) => s.error);
  const [q, setQ] = useState("");
  const [mood, setMood] = useState<SongMood | "all" | "fav">("all");
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    void startMusicLib();
    return () => stopSection();
  }, []);
  const shown = useMemo(() => {
    const ws = q.toLowerCase().split(/\s+/).filter(Boolean);
    return songs.filter((s) => {
      if (mood === "fav" ? !s.favourite : mood !== "all" && !s.moods.includes(mood)) return false;
      const hay = `${s.name} ${s.subdirs.join(" ")} ${s.moods.map((m) => MOOD_NAME[m]).join(" ")}`.toLowerCase();
      return ws.every((w) => hay.includes(w));
    });
  }, [songs, q, mood]);
  const measured = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of songs) if (s.measured) m.set(s.folderId, (m.get(s.folderId) ?? 0) + 1);
    return m;
  }, [songs]);

  if (!backend.music)
    return (
      <div className="sfx-empty" data-testid="mb-settings">
        <h3 className="sub">Music Board needs the desktop app</h3>
        <p className="dim">It reads songs from folders on your PC, which this edition can't open.</p>
      </div>
    );
  const scan = lib?.scan;
  return (
    <div className="sfx-settings" data-testid="mb-settings">
      <h3 className="sub">Music library</h3>
      <p className="dim">Music Board only reads these folders. It never copies, renames, moves, converts or deletes a song.</p>
      {lib && lib.folders.length ? (
        <ul className="sfx-folders">
          {lib.folders.map((f) => (
            <FolderRow key={f.id} f={f} measured={measured.get(f.id) ?? 0} />
          ))}
        </ul>
      ) : (
        <div className="sfx-empty" data-testid="mb-empty">
          <p>
            <strong>Point Music Board at your music folder.</strong>
          </p>
          <p className="dim">It finds each song's beat, hits and drop, and guesses its mood from the name and the sound. You can fix any guess below.</p>
        </div>
      )}
      <div className="row">
        <button className="btn primary small" onClick={() => void pickMusicFolder()} data-testid="mb-add-folder">
          Add folder…
        </button>
        {lib?.folders.length ? (
          <button className="btn small" onClick={() => (forgetBroken(), rescanMusic())} disabled={!!scan}>
            Rescan all
          </button>
        ) : null}
      </div>
      {scan ? (
        <div className="sfx-scan" role="status" data-testid="mb-scan">
          <div className="bar">
            <div className="fill" style={{ width: `${scan.total ? (scan.done / scan.total) * 100 : 0}%` }} />
          </div>
          <span className="faint">
            Listening to {scan.done}/{scan.total}
          </span>
          <button className="btn small ghost" onClick={cancelMusicScan}>
            Stop
          </button>
        </div>
      ) : null}
      {error ? <p className="callout-note bad">{error}</p> : null}
      {songs.length ? (
        <div className="sfx-library">
          <div className="row sfx-filter">
            <input className="input" placeholder="Search songs" aria-label="Search songs" value={q} onChange={(e) => setQ(e.target.value)} data-testid="mb-search" />
            <select className="input" value={mood} onChange={(e) => setMood(e.target.value as typeof mood)} aria-label="Show mood" data-testid="mb-mood-filter">
              <option value="all">All moods</option>
              <option value="fav">★ Favourites</option>
              {SONG_MOODS.map((m) => (
                <option key={m} value={m}>
                  {MOOD_NAME[m]}
                </option>
              ))}
            </select>
            <span className="faint">
              {shown.length} of {songs.length}
            </span>
          </div>
          <div className="sfx-table-wrap">
            <table className="sfx-table mb-table">
              <thead>
                <tr>
                  <th>Song</th>
                  <th>Length</th>
                  <th>BPM</th>
                  <th>Energy</th>
                  <th>Moods</th>
                  <th>Drop</th>
                  <th>Licence</th>
                  <th>Fav</th>
                  <th>Never</th>
                </tr>
              </thead>
              <tbody>
                {shown.slice(0, ROWS).map((s) => (
                  <SongRow key={s.hash} s={s} open={open === s.hash} onOpen={() => setOpen(open === s.hash ? null : s.hash)} />
                ))}
              </tbody>
            </table>
          </div>
          {shown.length > ROWS ? <p className="hint">Showing the first {ROWS}. Search to narrow it down.</p> : null}
        </div>
      ) : null}
    </div>
  );
}
