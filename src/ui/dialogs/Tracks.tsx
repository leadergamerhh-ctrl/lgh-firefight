/**
 * Tracks dialog: which audio track is Game / Mic / Party / Mix, guessed from titles or a remembered layout. Each
 * track has a 5-second preview so Hayden can hear it before deciding. "Remember this layout" applies it next time.
 */
import { useEffect, useRef, useState } from "react";
import { backend } from "../../backend";
import { ROLE_NAME, ROLES, type Role } from "../../core/types";
import { closeDialog, mediaOf, reclassifyMedia, setRoles, useApp } from "../../state/store";
import { Modal } from "./Modal";
import { layoutKey } from "../../analysis/roles";

const GUESS = {
  titles: "Guessed from the track's name in the file",
  layout: "Guessed from the usual OBS layout (1 mix, 2 mic, 3 game, 4 party): the tracks have no names",
  remembered: "From a layout you told Firefight to remember",
} as const;

/** A small waveform of the whole track (from the analysis peaks, 100 per second). */
function MiniWave({ mediaKey, index, ready }: { mediaKey: string; index: number; ready: boolean }) {
  const [bars, setBars] = useState<number[] | null>(null);
  useEffect(() => {
    if (!ready) return;
    let off = false;
    void fetch(backend.cacheUrl(mediaKey, `wave_${index}.bin`))
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((b) => {
        if (off || !b) return;
        const peaks = new Int8Array(b);
        const n = 96;
        const per = Math.max(1, Math.floor(peaks.length / n));
        const out: number[] = [];
        for (let k = 0; k < n && k * per < peaks.length; k++) {
          let mx = 0;
          for (let j = k * per; j < Math.min(peaks.length, (k + 1) * per); j++) mx = Math.max(mx, Math.abs(peaks[j]!));
          out.push(mx / 127);
        }
        setBars(out);
      })
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [mediaKey, index, ready]);
  if (!bars) return <div className="miniwave empty" title={ready ? "No waveform" : "The waveform appears once the audio has been read"} />;
  return (
    <svg className="miniwave" viewBox={`0 0 ${bars.length * 2} 20`} preserveAspectRatio="none" role="img" aria-label="Waveform of this track" data-testid="miniwave">
      {bars.map((v, k) => (
        <rect key={k} x={k * 2} y={10 - Math.max(0.5, v * 10)} width={1.4} height={Math.max(1, v * 20)} />
      ))}
    </svg>
  );
}

export function TracksDialog({ keys }: { keys: string[] }) {
  const media = keys.map((k) => mediaOf(k)).filter((m): m is NonNullable<typeof m> => !!m);
  const rt = useApp((s) => s.media);
  const [roles, setR] = useState<Record<string, Role[]>>(() => Object.fromEntries(media.map((m) => [m.key, [...m.roles]])));
  const [remember, setRemember] = useState(true);
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const timer = useRef(0);
  useEffect(
    () => () => {
      audio.current?.pause();
      window.clearTimeout(timer.current);
    },
    [],
  );
  const preview = (key: string, i: number) => {
    const id = `${key}:${i}`;
    audio.current?.pause();
    window.clearTimeout(timer.current);
    if (playing === id) return setPlaying(null);
    const files = rt[key]?.view?.done.audio ?? [];
    const f = files[i];
    if (!f) return;
    const a = new Audio(backend.cacheUrl(key, f));
    audio.current = a;
    const m = mediaOf(key)!;
    // Start a little way in (past menus), 5 seconds.
    a.currentTime = Math.min(60, (m.durationMs / 1000) * 0.1);
    void a.play().catch(() => {});
    setPlaying(id);
    timer.current = window.setTimeout(() => {
      a.pause();
      setPlaying(null);
    }, 5000);
  };
  const apply = () => {
    for (const m of media) {
      const r = roles[m.key]!;
      const changed = r.join() !== m.roles.join();
      setRoles(m.key, r, remember);
      if (changed) void reclassifyMedia(m.key);
    }
    closeDialog();
  };
  const problems = media.flatMap((m) => {
    const r = roles[m.key]!;
    const out: string[] = [];
    if (!r.includes("game") && !r.includes("mix")) out.push(`${m.name}: no Game or Mix track, so fights can't be found.`);
    if (r.filter((x) => x === "game").length > 1) out.push(`${m.name}: more than one Game track.`);
    return out;
  });
  return (
    <Modal
      title="Audio tracks"
      onClose={closeDialog}
      wide
      testId="tracks-dialog"
      footer={
        <>
          <label className="row" style={{ marginRight: "auto" }}>
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember this layout
          </label>
          <button className="btn" onClick={closeDialog}>
            Cancel
          </button>
          <button className="btn primary" onClick={apply} data-testid="tracks-ok">
            Use these tracks
          </button>
        </>
      }
    >
      <p className="dim">Firefight listens to each track separately: Game for fights, Mic and Party for talking. Check the guesses; press ▶ to hear 5 seconds of a track.</p>
      {media.map((m) => (
        <div key={m.key} className="tracks-media">
          <h3 className="sub">{m.name}</h3>
          <table className="tracks">
            <thead>
              <tr>
                <th>Track</th>
                <th>Name in file</th>
                <th>Sound</th>
                <th>Use as</th>
                <th>Listen</th>
              </tr>
            </thead>
            <tbody>
              {m.tracks.map((t, i) => (
                <tr key={i}>
                  <td className="mono">{i + 1}</td>
                  <td>{t.title || <span className="faint">untitled</span>}</td>
                  <td className="faint mono">
                    <div className="col" style={{ gap: 2 }}>
                      <MiniWave mediaKey={m.key} index={i} ready={!!rt[m.key]?.view?.done.analysis} />
                      <span>
                        {t.codec.toUpperCase()} · {t.channels === 1 ? "mono" : t.channels === 2 ? "stereo" : `${t.channels} ch`}
                      </span>
                    </div>
                  </td>
                  <td>
                    <select
                      value={roles[m.key]![i]}
                      aria-label={`Track ${i + 1} role`}
                      onChange={(e) => {
                        // Recordings with the same track layout (count and names) change together: one OBS setup, one answer.
                        const v = e.target.value as Role;
                        const lk = layoutKey(m.tracks);
                        setR((r) => Object.fromEntries(Object.entries(r).map(([k, rs]) => [k, k === m.key || layoutKey(mediaOf(k)!.tracks) === lk ? rs.map((x, j) => (j === i ? v : x)) : rs])));
                      }}
                      data-testid={`role-${i}`}
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_NAME[r]}
                        </option>
                      ))}
                    </select>
                    {m.rolesHow && m.rolesHow !== "set" && roles[m.key]![i] === m.roles[i] ? (
                      <span className="chip guess" title={GUESS[m.rolesHow]} data-testid={`guess-${i}`}>
                        {m.rolesHow === "remembered" ? "remembered" : "guess"}
                      </span>
                    ) : null}
                  </td>
                  <td>
                    <button className={`btn small ${playing === `${m.key}:${i}` ? "on" : ""}`} onClick={() => preview(m.key, i)} disabled={!rt[m.key]?.view?.done.audio[i]} title={rt[m.key]?.view?.done.audio[i] ? "Play 5 seconds" : "Available once the audio has been read"}>
                      {playing === `${m.key}:${i}` ? "■ Stop" : "▶ 5 s"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {problems.map((p) => (
        <div key={p} className="warnbox">
          ⚠ {p}
        </div>
      ))}
    </Modal>
  );
}
