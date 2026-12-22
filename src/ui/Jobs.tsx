/** The Jobs drawer: what Firefight is doing in the background, in plain words, with pause / cancel / retry. */
import { backend, type Job } from "../backend";
import { useApp } from "../state/store";
import { parseWavReport, wavSummary } from "../export/septracks/report";

const NONE: never[] = [];

const KIND: Record<Job["kind"], string> = { playable: "Making it playable", remux: "MP4 copy for Premiere", audio: "Reading the audio tracks", analysis: "Analysing", render: "Quick render", proxy: "Smooth-playback copy (proxy)", transcribe: "Callout: writing down the words", shots: "Cinematic Open: finding shots", wav: "Separate tracks: writing WAVs", music: "Music Board: listening to your songs", elims: "Music Board: finding possible elims" };

/** A finished job's result as a line: the WAV job's report in words, anything else as it is. */
const resultLine = (j: Job) => {
  if (j.kind !== "wav") return j.result;
  const r = parseWavReport(j.result);
  return r ? wavSummary(r) : j.result;
};

const fmtEta = (s: number | null) => (s === null ? "" : s < 60 ? `${Math.round(s)} s left` : `${Math.round(s / 60)} min left`);

export function JobsDrawer() {
  const open = useApp((s) => s.jobsOpen);
  const jobs = useApp((s) => s.jobs);
  const media = useApp((s) => s.h?.present.media) ?? NONE;
  if (!open) return null;
  const live = jobs.filter((j) => j.status.state !== "done" && j.status.state !== "cancelled");
  const done = jobs.filter((j) => j.status.state === "done").slice(-8).reverse();
  const name = (j: Job) => media.find((m) => m.key === j.key)?.name ?? j.label;
  return (
    <aside className="drawer" aria-label="Background jobs" data-testid="jobs-drawer">
      <header className="row">
        <h2 className="display">Jobs</h2>
        <span className="grow" />
        <button className="btn small ghost" onClick={() => useApp.setState({ jobsOpen: false })} aria-label="Close jobs">
          ✕
        </button>
      </header>
      <div className="drawer-body">
        {!live.length ? <p className="dim">Nothing running. Eclipse Slash does its heavy work here while you edit.</p> : null}
        {live.map((j) => (
          <div key={j.id} className={`job ${j.status.state}`}>
            <div className="row">
              <b>{j.key.startsWith("wav-music-") ? "Music Board: writing the Music track" : KIND[j.kind]}</b>
              <span className="grow" />
              <span className={`chip ${j.status.state === "failed" ? "bad" : j.status.state === "running" ? "busy" : ""}`}>{j.status.state.toUpperCase()}</span>
            </div>
            <div className="dim ellipsis">{name(j)}</div>
            <div className="bar">
              <span style={{ width: `${Math.round(j.progress * 100)}%` }} />
            </div>
            <div className="row faint mono small-text">
              <span>{Math.round(j.progress * 100)}%</span>
              {j.speed ? <span>×{j.speed.toFixed(1)} real time</span> : null}
              <span>{fmtEta(j.etaS)}</span>
            </div>
            {"detail" in j.status ? <div className={j.status.state === "failed" ? "bad-text" : "dim"}>{j.status.detail}</div> : null}
            {j.note ? <div className="faint">{j.note}</div> : null}
            <div className="row">
              {j.status.state === "running" || j.status.state === "queued" || j.status.state === "held" ? (
                <button className="btn small" onClick={() => void backend.jobAction(j.id, "pause")}>
                  Pause
                </button>
              ) : null}
              {j.status.state === "paused" ? (
                <button className="btn small" onClick={() => void backend.jobAction(j.id, "resume")}>
                  Resume
                </button>
              ) : null}
              {j.status.state === "failed" ? (
                <button className="btn small" onClick={() => void backend.jobAction(j.id, "retry")}>
                  Try again
                </button>
              ) : null}
              <button className="btn small ghost" onClick={() => void backend.jobAction(j.id, "cancel")}>
                Cancel
              </button>
            </div>
          </div>
        ))}
        {done.length ? <h3 className="faint small-caps">Finished</h3> : null}
        {done.map((j) => (
          <div key={j.id} className="job done">
            <div className="row">
              <span>✓ {KIND[j.kind]}</span>
              <span className="grow" />
            </div>
            <div className="faint ellipsis">{resultLine(j) ?? name(j)}</div>
          </div>
        ))}
      </div>
    </aside>
  );
}
