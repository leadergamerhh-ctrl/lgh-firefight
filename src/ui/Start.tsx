/** Start screen: New, Open, Recent, and Restore when there's unsaved work from last time. */
import { useEffect, useState } from "react";
import { backend } from "../backend";
import { importDialog, newProjectAction, openDialog, openProjectAt, openProjectDialog, restoreFrom, saveSettings, useApp } from "../state/store";
import { Logo } from "./Logo";

const NONE: never[] = [];

export function Start() {
  const info = useApp((s) => s.info);
  const recent = useApp((s) => s.settings.recent) ?? NONE;
  const [exists, setExists] = useState<boolean[]>([]);
  const [recovery, setRecovery] = useState<string | null>(null);
  useEffect(() => {
    if (recent.length) void backend.pathsExist(recent).then(setExists);
  }, [recent]);
  useEffect(() => {
    if (info?.recovery) void backend.recoveryRead().then(setRecovery);
  }, [info]);
  return (
    <div className="start" data-testid="start">
      <div className="start-bg" aria-hidden>
        <div className="storm" />
        <div className="embers">
          {Array.from({ length: 18 }, (_, i) => (
            <i key={i} style={{ left: `${(i * 53) % 100}%`, animationDelay: `${(i * 0.37) % 6}s`, animationDuration: `${6 + ((i * 7) % 5)}s` }} />
          ))}
        </div>
      </div>
      <div className="start-card">
        <div className="start-brand">
          <Logo size={72} />
          <div>
            <h1 className="display">FIREFIGHT</h1>
            <div className="dim small-caps">LGH Studios · rough-cut editor</div>
          </div>
        </div>
        <p className="start-lead">Drop in a session. Firefight finds the fights, the talk and the dead air, and suggests a rough cut. You decide what goes.</p>
        <div className="start-actions">
          <button className="btn primary big" onClick={newProjectAction} data-testid="new-project" data-autofocus>
            New project
          </button>
          <button
            className="btn big"
            onClick={() => {
              newProjectAction();
              void importDialog();
            }}
          >
            New from recordings…
          </button>
          <button className="btn big" onClick={() => void openProjectDialog()}>
            Open project…
          </button>
        </div>
        {recovery ? (
          <div className="offer">
            <b>You have unsaved work from last time.</b>
            <div className="row">
              <button className="btn" onClick={() => restoreFrom(recovery)} data-testid="restore-recovery">
                Restore it
              </button>
              <button
                className="btn ghost"
                onClick={() => {
                  void backend.recoveryClear();
                  setRecovery(null);
                }}
              >
                Discard
              </button>
            </div>
          </div>
        ) : null}
        {recent.length ? (
          <div className="recent">
            <h3 className="sub">Recent</h3>
            {recent.map((r, i) => (
              <div key={r} className={`recent-row ${exists[i] === false ? "missing" : ""}`}>
                <button className="recent-open" disabled={exists[i] === false} onClick={() => void openProjectAt(r)} title={r}>
                  <b>{r.split(/[\\/]/).pop()!.replace(/\.firefight$/i, "")}</b>
                  <span className="faint mono ellipsis">{r}</span>
                </button>
                {exists[i] === false ? <span className="chip bad">MISSING</span> : null}
                <button className="btn small ghost" aria-label="Remove from recent" onClick={() => void saveSettings({ recent: recent.filter((x) => x !== r) })}>
                  ✕
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="hint">Tip: OBS recordings with separate tracks (Game, Mic, Party) give the best results. A single mixed track works too.</p>
        )}
        <div className="start-foot faint">
          <span>Works fully offline · nothing leaves this PC · your recordings are never changed</span>
          <span className="grow" />
          <button className="btn small ghost" onClick={() => openDialog({ kind: "settings", tab: "app" })}>
            ⚙ Settings
          </button>
          <span className="mono">{info?.version ?? ""}</span>
        </div>
        {info && !info.ffmpegOk ? <div className="warnbox">FFmpeg couldn't start, so recordings can't be read. Reinstalling Firefight usually fixes this.</div> : null}
      </div>
    </div>
  );
}
