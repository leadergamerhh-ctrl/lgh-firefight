/**
 * Tracks dialog: which audio track is Game / Mic / Party / Mix, guessed from titles or a remembered layout. Each
 * track has a 5-second preview so Hayden can hear it before deciding. "Remember this layout" applies it next time.
 */
import { useEffect, useRef, useState } from "react";
import { backend } from "../../backend";
import { ROLE_NAME, ROLES, type Role } from "../../core/types";
import { closeDialog, mediaOf, reclassifyMedia, setRoles, useApp } from "../../state/store";
import { Modal } from "./Modal";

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
                    {t.codec} · {t.channels === 1 ? "mono" : t.channels === 2 ? "stereo" : `${t.channels} ch`}
                  </td>
                  <td>
                    <select
                      value={roles[m.key]![i]}
                      aria-label={`Track ${i + 1} role`}
                      onChange={(e) => setR((r) => ({ ...r, [m.key]: r[m.key]!.map((x, k) => (k === i ? (e.target.value as Role) : x)) }))}
                      data-testid={`role-${i}`}
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_NAME[r]}
                        </option>
                      ))}
                    </select>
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
