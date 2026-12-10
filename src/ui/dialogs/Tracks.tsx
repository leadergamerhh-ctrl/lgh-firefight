/**
 * Tracks dialog (§3.1): every audio track in the file, with its role (Game / Mic / Party / Mix / Music / Other), an
 * Include switch (on by default), the timeline track it lands on and that track's name. Each track has a 5-second
 * preview. "Save this layout as…" names the setup and applies it to recordings with the same OBS tracks.
 */
import { useEffect, useRef, useState } from "react";
import { backend } from "../../backend";
import { ROLE_NAME, ROLES, type Role } from "../../core/types";
import { applyTrackChoice, closeDialog, mediaOf, reclassifyMedia, useApp } from "../../state/store";
import { AUTO, type TrackChoice } from "../../tracks/apply";
import { layoutKey } from "../../analysis/roles";
import { nameFor, NO_TRACKS, trackOfStream } from "../../tracks/trackTable";
import { Modal } from "./Modal";
import { changeRole } from "../../analysis/roles";

const GUESS = {
  titles: "Guessed from the track's name in the file",
  layout: "Guessed from the usual OBS layout (1 mix, 2 mic, 3 game, 4 party): the tracks have no names",
  remembered: "From a layout you told Eclipse Slash to remember",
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
  const table = useApp((s) => s.h?.present.tracks ?? NO_TRACKS);
  const obsLayouts = useApp((s) => s.settings.obsLayouts);
  const [roles, setR] = useState<Record<string, Role[]>>(() => Object.fromEntries(media.map((m) => [m.key, [...m.roles]])));
  const [choice, setChoice] = useState<Record<string, Omit<TrackChoice, "roles">>>(() =>
    Object.fromEntries(
      media.map((m) => [
        m.key,
        {
          include: m.tracks.map((_, i) => m.include?.[i] !== false),
          names: m.tracks.map((_, i) => trackOfStream(table, m.key, i)?.name ?? nameFor(m, i)),
          targets: m.tracks.map((_, i) => trackOfStream(table, m.key, i)?.id ?? AUTO),
        },
      ]),
    ),
  );
  const [save, setSave] = useState(true);
  const [layoutName, setLayoutName] = useState(() => (media[0] && obsLayouts?.[layoutKey(media[0].tracks)]?.name) ?? "");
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
  const patch = (key: string, i: number, f: (c: Omit<TrackChoice, "roles">) => Partial<Omit<TrackChoice, "roles">>) =>
    setChoice((all) => {
      // Recordings with the same OBS layout change together: one setup, one answer.
      const lk = layoutKey(mediaOf(key)!.tracks);
      const next = { ...all };
      for (const m of media)
        if (m.key === key || layoutKey(m.tracks) === lk) {
          const c = next[m.key]!;
          const ch = f(c);
          next[m.key] = {
            include: ch.include ? c.include.map((v, j) => (j === i ? ch.include![i]! : v)) : c.include,
            names: ch.names ? c.names.map((v, j) => (j === i ? ch.names![i]! : v)) : c.names,
            targets: m.key === key && ch.targets ? c.targets.map((v, j) => (j === i ? ch.targets![i]! : v)) : c.targets,
          };
        }
      return next;
    });
  const apply = () => {
    media.forEach((m, k) => {
      const c = choice[m.key]!;
      const changed = applyTrackChoice(m.key, { roles: roles[m.key]!, ...c }, save && k === 0 ? layoutName : save ? (obsLayouts?.[layoutKey(m.tracks)]?.name ?? layoutName) : null);
      if (changed) void reclassifyMedia(m.key);
    });
    closeDialog();
  };
  const problems = media.flatMap((m) => {
    const r = roles[m.key]!;
    const inc = choice[m.key]!.include;
    const out: string[] = [];
    if (!r.some((x, i) => (x === "game" || x === "mix") && inc[i])) out.push(`${m.name}: no Game or Mix track, so fights can't be found.`);
    if (!inc.some(Boolean)) out.push(`${m.name}: every track is switched off, so this recording will be silent on the timeline and in Premiere.`);
    return out;
  });
  const off = media.reduce((n, m) => n + choice[m.key]!.include.filter((v) => !v).length, 0);
  const sourceTracks = table.filter((t) => t.kind === "source");
  return (
    <Modal
      title="Audio tracks"
      onClose={closeDialog}
      wide
      testId="tracks-dialog"
      footer={
        <>
          <label className="row" style={{ marginRight: "auto", gap: 8 }}>
            <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} data-testid="tracks-save" /> Save this layout as
            <input className="input" style={{ width: 180 }} placeholder={`${media[0]?.tracks.length ?? 0}-track layout`} value={layoutName} onChange={(e) => setLayoutName(e.target.value)} disabled={!save} aria-label="Layout name" data-testid="tracks-layout-name" />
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
      <p className="dim">Every track goes on the timeline and to Premiere. Eclipse Slash listens for fights on every Game track and for talking on every Mic and Party track. Check the guesses; press ▶ to hear 5 seconds of a track.</p>
      {media.map((m) => (
        <div key={m.key} className="tracks-media">
          <div className="tracks-head">
            <h3 className="sub">{m.name}</h3>
            <span className="faint">· {m.tracks.length} audio track{m.tracks.length === 1 ? "" : "s"}</span>
          </div>
          <table className="tracks">
            <thead>
              <tr>
                <th>Track</th>
                <th>Sound</th>
                <th>Use as</th>
                <th>Include</th>
                <th>Timeline track</th>
                <th>Listen</th>
              </tr>
            </thead>
            <tbody>
              {m.tracks.map((t, i) => {
                const c = choice[m.key]!;
                const on = c.include[i]!;
                return (
                  <tr key={i} className={on ? "" : "off"} data-testid={`track-row-${i}`}>
                    <td>
                      <div className="col" style={{ gap: 2 }}>
                        <span className="mono">Track {i + 1}</span>
                        <span className="faint small">{t.title || "untitled"}</span>
                      </div>
                    </td>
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
                        value={roles[m.key]![i] === "ignore" ? "other" : roles[m.key]![i]}
                        aria-label={`Track ${i + 1} role`}
                        onChange={(e) => {
                          const v = e.target.value as Role;
                          setR((r) => changeRole(r, (k) => mediaOf(k)!.tracks, m.key, i, v));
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
                      <button className={`toggle ${on ? "on" : ""}`} role="switch" aria-checked={on} aria-label={`Include track ${i + 1}`} onClick={() => patch(m.key, i, (x) => ({ include: x.include.map((v, j) => (j === i ? !v : v)) }))} data-testid={`include-${i}`}>
                        <span />
                      </button>
                    </td>
                    <td>
                      <div className="col" style={{ gap: 4 }}>
                        <input className="input" value={c.names[i]} disabled={!on} aria-label={`Timeline track name for track ${i + 1}`} onChange={(e) => patch(m.key, i, (x) => ({ names: x.names.map((v, j) => (j === i ? e.target.value : v)) }))} data-testid={`tname-${i}`} />
                        {sourceTracks.length > 0 ? (
                          <select value={c.targets[i]} disabled={!on} aria-label={`Timeline track for track ${i + 1}`} onChange={(e) => patch(m.key, i, (x) => ({ targets: x.targets.map((v, j) => (j === i ? e.target.value : v)) }))} data-testid={`target-${i}`}>
                            <option value={AUTO}>Automatic</option>
                            {sourceTracks.map((st) => (
                              <option key={st.id} value={st.id}>
                                A{table.indexOf(st) + 1} · {st.name}
                              </option>
                            ))}
                          </select>
                        ) : null}
                      </div>
                    </td>
                    <td>
                      <button className={`btn small ${playing === `${m.key}:${i}` ? "on" : ""}`} onClick={() => preview(m.key, i)} disabled={!rt[m.key]?.view?.done.audio[i]} title={rt[m.key]?.view?.done.audio[i] ? "Play 5 seconds" : "Available once the audio has been read"}>
                        {playing === `${m.key}:${i}` ? "■ Stop" : "▶ 5 s"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
      {off > 0 ? (
        <div className="warnbox orange" data-testid="tracks-off-warn">
          ⚠ {off === 1 ? "1 track is" : `${off} tracks are`} switched off: {off === 1 ? "it won't" : "they won't"} be on the timeline or in Premiere.
        </div>
      ) : null}
      {problems.map((p) => (
        <div key={p} className="warnbox">
          ⚠ {p}
        </div>
      ))}
    </Modal>
  );
}
