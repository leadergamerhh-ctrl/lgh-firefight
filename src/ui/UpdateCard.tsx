/** The update card: a newer signed version is ready. What's new, Update now (saves first), Later, Skip this version. */
import { Logo } from "./Logo";
import { installUpdate, later, mb, skipThisVersion, toggleNotes, useUpdate } from "../state/update";

export function UpdateCard() {
  const { info, offer, notesOpen, phase, progress, error } = useUpdate();
  if (!offer || info?.status !== "available") return null;
  const busy = phase === "downloading" || phase === "installing";
  const pct = progress?.total ? Math.min(100, (progress.got / progress.total) * 100) : null;
  const notes = info.notes.trim() ? info.notes.split("\n").map((l) => l.replace(/^[•*-]\s*/, "").trim()).filter(Boolean) : [];
  return (
    <section className={`update-card ${busy ? "busy" : ""}`} role="region" aria-label="Update" data-testid="update-card">
      <div className="update-head">
        <span className="update-drop" aria-hidden>
          <Logo size={30} busy={busy} />
        </span>
        <div className="grow">
          <div className="faint small-caps">New version</div>
          <div className="display update-title">
            Eclipse Slash <span className="mono">{info.version}</span>
          </div>
        </div>
        <span className="faint mono small-text">you have {info.current}</span>
      </div>

      {phase === "installing" ? (
        <p className="update-msg" data-testid="update-installing">
          Installing… Eclipse Slash closes for a moment and opens again on {info.version}. Your project is saved.
        </p>
      ) : phase === "downloading" ? (
        <div className="update-progress" data-testid="update-progress">
          <div className="bar" role="progressbar" aria-label="Downloading the update" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct === null ? undefined : Math.round(pct)}>
            <i style={{ width: pct === null ? "8%" : `${pct}%` }} className={pct === null ? "unknown" : ""} />
          </div>
          <span className="mono faint small-text">
            Downloading {progress ? mb(progress.got) : ""}
            {progress?.total ? ` of ${mb(progress.total)}` : ""} · the signature is checked before anything installs
          </span>
        </div>
      ) : (
        <>
          {notesOpen ? (
            <ul className="update-notes" data-testid="update-notes">
              {(notes.length ? notes : ["Small fixes and improvements."]).map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          ) : null}
          {error ? (
            <p className="update-msg bad" data-testid="update-error">
              {error}
            </p>
          ) : null}
          {info.canInstall ? null : (
            <p className="update-msg" data-testid="update-portable">
              This portable copy can't update itself. Get the new zip from <span className="mono">{info.page}</span>
            </p>
          )}
          <div className="row update-actions">
            <button className="btn small ghost" onClick={toggleNotes} aria-expanded={notesOpen} data-testid="update-whats-new">
              {notesOpen ? "Hide what's new" : "What's new"}
            </button>
            <span className="grow" />
            <button className="btn small ghost" onClick={skipThisVersion} data-testid="update-skip">
              Skip this version
            </button>
            <button className="btn small" onClick={later} data-testid="update-later">
              Later
            </button>
            {info.canInstall ? (
              <button className="btn small primary" onClick={() => void installUpdate()} data-testid="update-now">
                {error ? "Try again" : "Update now"}
              </button>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}
