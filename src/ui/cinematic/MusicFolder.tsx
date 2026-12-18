/** Settings → Cinematic Open → Music folder (§B3): Hayden's songs, read-only, with length, BPM and energy once used. */
import { useEffect, useState } from "react";
import { backend } from "../../backend";
import type { FolderSong } from "../../cinematic/backend";
import { chooseMusic, musicOf } from "../../cinematic/musicStore";
import { explain } from "../../state/problem";
import { saveSettings, useApp } from "../../state/store";

const fmt = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export function MusicFolder() {
  const prefs = useApp((s) => s.settings.cinematic);
  const p = useApp((s) => s.h?.present ?? null);
  const folder = prefs?.musicFolder ?? "";
  const [songs, setSongs] = useState<FolderSong[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [licence, setLicence] = useState(prefs?.musicLicence ?? "");
  const [n, setN] = useState(0);
  const chosen = musicOf(p);
  useEffect(() => {
    if (!folder || !backend.cinematic) return setSongs(null);
    let live = true;
    backend.cinematic
      .musicFolder(folder)
      .then((l) => live && (setSongs(l), setErr(null)))
      .catch((e: unknown) => live && (setSongs(null), setErr(`${explain(e).cause} ${explain(e).step}`)));
    return () => {
      live = false;
    };
  }, [folder, n]);
  const set = (patch: { musicFolder?: string; musicLicence?: string }) => void saveSettings({ cinematic: { ...(useApp.getState().settings.cinematic ?? {}), ...patch } });
  if (!backend.cinematic) return <p className="faint">The music folder needs the desktop app.</p>;
  return (
    <div className="cine-folder" data-testid="music-folder">
      <div className="cine-folder-row">
        <span className={`ellipsis ${folder ? "" : "faint"}`} title={folder}>
          {folder || "No music folder yet"}
        </span>
        <button
          className="btn small"
          onClick={async () => {
            const f = await backend.pickFolder();
            if (f) set({ musicFolder: f });
          }}
          data-testid="music-folder-choose"
        >
          {folder ? "Change…" : "Choose folder…"}
        </button>
        {folder ? (
          <button className="btn small ghost" onClick={() => set({ musicFolder: undefined })}>
            Forget
          </button>
        ) : null}
      </div>
      <label className="cine-folder-licence">
        <span className="dim">Licence note</span>
        <input
          className="input"
          value={licence}
          placeholder="Where these songs are from and what you may do with them"
          onChange={(e) => setLicence(e.target.value)}
          onBlur={() => set({ musicLicence: licence.trim() || undefined })}
          data-testid="music-licence"
        />
      </label>
      {err ? <p className="cine-note bad">{err}</p> : null}
      {songs && !songs.length ? <p className="faint">No WAV, MP3, M4A, AAC, FLAC or OGG files directly in this folder.</p> : null}
      {songs?.length ? (
        <ul className="cine-songs" data-testid="music-songs">
          {songs.map((s) => (
            <li key={s.path} className={chosen?.path === s.path ? "on" : ""} data-testid="music-song">
              <span className="ellipsis" title={s.path}>
                {s.name}
              </span>
              <span className="mono faint">{s.durationMs !== null ? fmt(s.durationMs) : "–:––"}</span>
              <span className="mono faint">{s.bpm !== null ? `${Math.round(s.bpm)} BPM` : "BPM after first use"}</span>
              <span className="cine-energy" aria-hidden>
                {s.energy.map((e, i) => (
                  <i key={i} style={{ height: `${Math.max(8, e * 100)}%` }} />
                ))}
              </span>
              <button
                className="btn small"
                disabled={!p}
                title={p ? undefined : "Open a project first"}
                onClick={async () => {
                  if (await chooseMusic(s.path)) setN((x) => x + 1);
                }}
                data-testid="music-use"
              >
                {chosen?.path === s.path ? "In the intro" : "Use for the intro"}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
