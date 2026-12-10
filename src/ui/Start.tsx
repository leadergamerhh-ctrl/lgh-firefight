/** Start screen: New, Open, Recent, and Restore when there's unsaved work from last time. */
import { useEffect, useState } from "react";
import { backend } from "../backend";
import { importDialog, newProjectAction, openDialog, openProjectAt, openProjectDialog, restoreFrom, saveSettings, useApp } from "../state/store";
import { hms } from "../edit/model";
import { Logo } from "./Logo";
import { sheetFile, spriteStyle } from "./thumbs";

const NONE: never[] = [];

export function Start() {
  const info = useApp((s) => s.info);
  const recent = useApp((s) => s.settings.recent) ?? NONE;
  const infos = useApp((s) => s.settings.recentInfo);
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
            <div className="recent-cards">
              {recent.map((r, i) => {
                const info = infos?.[r];
                const name = info?.name || r.split(/[\\/]/).pop()!.replace(/\.firefight$/i, "");
                const missing = exists[i] === false;
                return (
                  <div key={r} className={`recent-card ${missing ? "missing" : ""}`} data-testid="recent-card">
                    <button className="recent-open" disabled={missing} onClick={() => void openProjectAt(r)} title={r}>
                      <div className="strip" aria-hidden>
                        {info?.strip.length
                          ? info.strip.map((t, k) => <span key={k} className="thumb" style={spriteStyle(backend.cacheUrl(t.key, sheetFile(t.sheet)), t.cell, t.cols, t.rows)} />)
                          : [0, 1, 2, 3, 4].map((k) => <span key={k} className="thumb empty" />)}
                      </div>
                      <b className="ellipsis">{name}</b>
                      <span className="faint mono ellipsis">
                        {info ? `${hms(info.runtimeMs)} · ${info.clips} clips · ${info.fights} fights` : r}
                      </span>
                      {info ? <span className="faint ellipsis">Saved {new Date(info.at).toLocaleString()}</span> : null}
                    </button>
                    {missing ? <span className="chip bad">MISSING</span> : null}
                    <button
                      className="btn small ghost recent-x"
                      aria-label="Remove from recent"
                      onClick={() => {
                        const rest = { ...(infos ?? {}) };
                        delete rest[r];
                        void saveSettings({ recent: recent.filter((x) => x !== r), recentInfo: rest });
                      }}
                    >
                      ✕
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <p className="hint">Tip: OBS recordings with separate tracks (Game, Mic, Party) give the best results. A single mixed track works too.</p>
        )}
        <div className="start-foot faint">
          <span>{import.meta.env.VITE_WEB === "1" ? "Runs in this browser · your recordings are read here and never uploaded or changed" : "Works offline · your recordings and words never leave this PC · your recordings are never changed"}</span>
          <span className="grow" />
          <button className="btn small ghost" onClick={() => openDialog({ kind: "settings", tab: "app" })} data-testid="start-settings">
            ⚙ Settings
          </button>
          <span className="mono">{info?.version ?? ""}</span>
        </div>
        {info && !info.ffmpegOk ? <div className="warnbox">FFmpeg couldn't start, so recordings can't be read. Reinstalling Firefight usually fixes this.</div> : null}
      </div>
    </div>
  );
}
