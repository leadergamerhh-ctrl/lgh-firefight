/** Renders whichever dialog is open. Each one is small; the big ones live in their own files. */
import { setTrack } from "../../tracks/ops";
import { useMemo, useState } from "react";
import { calibrate } from "../../analysis/calibrate";
import { backend, type Backup } from "../../backend";
import { LABEL_INFO } from "../../core/types";
import { f2ms, hms } from "../../edit/model";
import * as ops from "../../edit/ops";
import { ACTIONS, prettyKey, type Action, panelOnly } from "../../state/keys";
import { closeDialog, edit, mediaOf, newProjectAction, openDialog, project, reportProblem, restoreFrom, setSettings, toast, useApp } from "../../state/store";
import { doRemove, doRemoveRange, run, runAuto, runBulk, startNew } from "../commands";
import { useCustom } from "../../settings/store";
import { ExportDialog } from "./Export";
import { Modal } from "./Modal";
import { SettingsDialog } from "./Settings";
import { TracksDialog } from "./Tracks";

function ProblemDetails({ what, cause, step, raw }: { what: string; cause: string; step: string; raw: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Modal
      title="What went wrong"
      onClose={closeDialog}
      testId="details-dialog"
      footer={
        <>
          <button
            className="btn"
            data-testid="details-copy"
            onClick={() => {
              void navigator.clipboard?.writeText(`${what} ${cause}\n\n${raw}`).then(
                () => setCopied(true),
                () => toast("Couldn't copy. Select the text under Details and copy it yourself.", "warn"),
              );
            }}
          >
            {copied ? "Copied" : "Copy details"}
          </button>
          <button className="btn primary" data-autofocus onClick={closeDialog}>
            Close
          </button>
        </>
      }
    >
      <p className="lead">{what}</p>
      <p>{cause}</p>
      <p className="dim">{step}</p>
      <details data-testid="details-raw">
        <summary>Details</summary>
        <pre className="mono" style={{ whiteSpace: "pre-wrap", userSelect: "text" }}>
          {raw}
        </pre>
      </details>
    </Modal>
  );
}

export function Dialogs() {
  const d = useApp((s) => s.dialog);
  if (!d) return null;
  switch (d.kind) {
    case "tracks":
      return <TracksDialog keys={d.keys} />;
    case "settings":
      return <SettingsDialog tab={d.tab} />;
    case "export":
      return <ExportDialog />;
    case "auto":
      return (
        <Modal
          title="Auto rough cut"
          onClose={closeDialog}
          testId="auto-dialog"
          footer={
            <>
              <button className="btn" onClick={closeDialog}>
                Not now
              </button>
              <button
                className="btn primary"
                data-autofocus
                onClick={() => {
                  closeDialog();
                  runAuto();
                }}
                data-testid="auto-go"
              >
                Do it
              </button>
            </>
          }
        >
          <p className="lead" data-testid="auto-text">
            {d.text}
          </p>
          <p className="hint">It's one step: Ctrl+Z puts everything back. Every decision it makes gets an AUTO chip so you can review them (Ctrl+Tab).</p>
        </Modal>
      );
    case "bulk":
      return (
        <Modal
          title={ops.BULK[d.bulk].name}
          onClose={closeDialog}
          testId="bulk-dialog"
          footer={
            <>
              <button className="btn" onClick={closeDialog}>
                Cancel
              </button>
              <button
                className={`btn ${ops.BULK[d.bulk].act === "cut" ? "danger" : "primary"}`}
                data-autofocus
                onClick={() => {
                  closeDialog();
                  runBulk(d.bulk);
                }}
                data-testid="bulk-go"
              >
                {ops.BULK[d.bulk].act === "cut" ? `Cut ${d.count}` : `Keep ${d.count}`}
              </button>
            </>
          }
        >
          <p className="lead">
            {ops.BULK[d.bulk].act === "cut" ? "Cut" : "Keep"} {d.count} clip{d.count === 1 ? "" : "s"} ({hms(d.ms)})?
          </p>
          <p className="hint">{ops.BULK[d.bulk].act === "cut" ? "They go to the Cut pile and the timeline closes up. One undo step. " : ""}Fights, talk, reactions and clips you've decided on are never touched.</p>
        </Modal>
      );
    case "fightCut":
      return <FightCut ids={d.ids} ripple={d.ripple} range={d.range} words={d.words} />;
    case "help":
      return <Help />;
    case "palette":
      return <Palette />;
    case "calibrate":
      return <Calibrate mediaKey={d.key} />;
    case "relink":
      return <Relink mediaKey={d.key} />;
    case "restore":
      return (
        <Modal
          title="Restore your work?"
          onClose={closeDialog}
          testId="restore-dialog"
          footer={
            <>
              <button className="btn" onClick={closeDialog}>
                Start fresh
              </button>
              <button
                className="btn primary"
                data-autofocus
                onClick={() => {
                  closeDialog();
                  restoreFrom(d.json);
                }}
                data-testid="restore-go"
              >
                Restore
              </button>
            </>
          }
        >
          <p className="lead">{d.from}</p>
          <p className="dim">Eclipse Slash kept your last changes. Restore them now? (Your saved project file hasn't been touched either way.)</p>
        </Modal>
      );
    case "backups":
      return <Backups />;
    case "newFromTemplate":
      return <NewFromTemplate />;
    case "rename":
      return <Rename what={d.what} id={d.id} value={d.value} />;
    case "details":
      return <ProblemDetails what={d.what} cause={d.cause} step={d.step} raw={d.raw} />;
    case "confirm":
      return (
        <Modal
          title={d.title}
          onClose={closeDialog}
          footer={
            <>
              {d.ok !== "Close" ? (
                <button className="btn" onClick={closeDialog}>
                  Cancel
                </button>
              ) : null}
              <button
                className={`btn ${d.danger ? "danger" : "primary"}`}
                data-autofocus
                onClick={() => {
                  closeDialog();
                  d.run();
                }}
              >
                {d.ok}
              </button>
            </>
          }
        >
          <p style={{ whiteSpace: "pre-wrap" }}>{d.body}</p>
        </Modal>
      );
  }
}

function FightCut({ ids, ripple, range, words }: { ids: string[]; ripple: boolean; range?: [number, number]; words?: { fights: number; go: () => void } }) {
  const [dontAsk, setDontAsk] = useState(false);
  const p = project();
  const fights = words ? words.fights : range ? ops.rangePlan(p, range[0], range[1]).fights : ids.filter((id) => ops.findClip(p, id)?.label === "FIGHT").length;
  return (
    <Modal
      title="Cut a fight?"
      onClose={closeDialog}
      testId="fight-dialog"
      footer={
        <>
          <label className="row" style={{ marginRight: "auto" }}>
            <input type="checkbox" checked={dontAsk} onChange={(e) => setDontAsk(e.target.checked)} data-testid="dont-ask" /> Don't ask again for this project
          </label>
          <button className="btn primary" data-autofocus onClick={closeDialog}>
            Keep it
          </button>
          <button
            className="btn danger"
            onClick={() => {
              closeDialog();
              if (dontAsk) edit((q) => ({ ...q, dontAskFightRipple: true, log: [...q.log, { at: Date.now(), what: "Turned off the fight confirm for this project" }] }), "Stop asking about fights");
              if (words) words.go();
              else if (range) doRemoveRange(range[0], range[1], true);
              else doRemove(ids, ripple, true);
            }}
            data-testid="fight-go"
          >
            Cut {fights === 1 ? "the fight" : `${fights} fights`}
          </button>
        </>
      }
    >
      <p className="lead">
        {words ? (fights === 1 ? "These words are inside a fight." : `These words run through ${fights} fights.`) : fights === 1 ? "This clip is a fight." : `${fights} of these clips are fights.`} Fights are protected: Eclipse Slash never cuts them on its own.
      </p>
      <p className="dim">You can still cut it. It goes to the Cut pile (restore it any time) and it's written in the project log.</p>
    </Modal>
  );
}

function Help() {
  const km = useApp((s) => s.keymap);
  const groups = [...new Set(Object.values(ACTIONS).map((a) => a.group))];
  return (
    <Modal title="Keyboard shortcuts" onClose={closeDialog} wide testId="help-dialog">
      <div className="keys-cols">
        {groups.map((g) => (
          <div key={g}>
            <h3 className="sub">{g}</h3>
            {(Object.keys(ACTIONS) as Action[])
              .filter((a) => ACTIONS[a].group === g)
              .map((a) => (
                <div key={a} className="key-row">
                  <span className="grow">{ACTIONS[a].name}</span>
                  <span>
                    {km[a].map((k) => (
                      <kbd key={k}>{prettyKey(k)}</kbd>
                    ))}
                  </span>
                </div>
              ))}
          </div>
        ))}
      </div>
      <p className="hint">
        Change any of these in Settings → Keyboard. <kbd>`</kbd> maximises the panel under the mouse.
      </p>
    </Modal>
  );
}

function Palette() {
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const km = useApp((s) => s.keymap);
  const extra: { name: string; run: () => void; key?: string }[] = [
    { name: "Settings…", run: () => openDialog({ kind: "settings" }) },
    { name: "Backups…", run: () => openDialog({ kind: "backups" }) },
    { name: "Show jobs", run: () => useApp.setState({ jobsOpen: true }) },
  ];
  const list = useMemo(() => {
    const all = [...(Object.keys(ACTIONS) as Action[]).filter((a) => !panelOnly(a)).map((a) => ({ name: ACTIONS[a].name, run: () => run(a), key: km[a][0] })), ...extra];
    const qq = q.toLowerCase();
    return all.filter((x) => !qq || x.name.toLowerCase().includes(qq)).slice(0, 12);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, km]);
  const pick = (k: number) => {
    const x = list[k];
    if (!x) return;
    closeDialog();
    window.setTimeout(x.run, 0);
  };
  return (
    <Modal title="Command" onClose={closeDialog} testId="palette">
      <input
        type="search"
        placeholder="Type a command…"
        value={q}
        data-autofocus
        style={{ width: "100%" }}
        onChange={(e) => {
          setQ(e.target.value);
          setI(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setI((x) => Math.min(list.length - 1, x + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setI((x) => Math.max(0, x - 1));
          } else if (e.key === "Enter") pick(i);
        }}
        aria-label="Command"
      />
      <div className="palette-list" role="listbox">
        {list.map((x, k) => (
          <button key={x.name} role="option" aria-selected={k === i} className={`menu-item ${k === i ? "on" : ""}`} onClick={() => pick(k)} onPointerEnter={() => setI(k)}>
            <span>{x.name}</span>
            {x.key ? <kbd>{prettyKey(x.key)}</kbd> : null}
          </button>
        ))}
      </div>
    </Modal>
  );
}

function Calibrate({ mediaKey }: { mediaKey: string }) {
  const p = project();
  const m = mediaOf(mediaKey);
  const sf = useApp((s) => s.media[mediaKey]?.safety);
  const clips = ops.allClips(p).filter((c) => c.mediaKey === mediaKey);
  const fights = clips.filter((c) => c.label === "FIGHT");
  const quiets = clips.filter((c) => c.label === "QUIET" || c.label === "DOWNTIME");
  const [f, setF] = useState(fights[0]?.id ?? "");
  const [qq, setQ] = useState(quiets[0]?.id ?? "");
  if (!m) return null;
  const span = (id: string) => {
    const c = clips.find((x) => x.id === id);
    if (!c) return null;
    const a = f2ms(c.inF, m.fps);
    const b = f2ms(c.outF, m.fps);
    // Use the middle 5–15 s of the clip.
    const len = Math.min(15000, Math.max(5000, b - a));
    const mid = (a + b) / 2;
    return { startMs: Math.max(0, mid - len / 2), endMs: mid + len / 2 };
  };
  const fs = span(f);
  const qs = span(qq);
  const r = sf?.gameSt && sf.gameBase && sf.gameBleed && fs && qs ? calibrate({ st: sf.gameSt, base: sf.gameBase, bleed: sf.gameBleed }, fs, qs) : null;
  const opt = (c: (typeof clips)[number]) => (
    <option key={c.id} value={c.id}>
      {LABEL_INFO[c.label].name} at {hms(f2ms(c.inF, m.fps))} ({hms(f2ms(c.outF - c.inF, m.fps))})
    </option>
  );
  return (
    <Modal
      title="Calibrate"
      onClose={closeDialog}
      testId="calibrate-dialog"
      footer={
        <>
          <button className="btn" onClick={closeDialog}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={!r?.ok}
            onClick={() => {
              if (!r?.ok) return;
              closeDialog();
              void setSettings({ calibratedDb: r.thresholdDb }).then(() => toast(`Calibrated: ${r.message}`, "good", undefined, 8000));
            }}
          >
            Use this
          </button>
        </>
      }
    >
      <p className="dim">Pick a real fight and a stretch of quiet play from {m.name}. Eclipse Slash measures both and sets the fight threshold halfway between them.</p>
      <label className="setting">
        <span>A real fight</span>
        <select value={f} onChange={(e) => setF(e.target.value)}>
          {fights.map(opt)}
        </select>
      </label>
      <label className="setting">
        <span>Quiet play</span>
        <select value={qq} onChange={(e) => setQ(e.target.value)}>
          {quiets.map(opt)}
        </select>
      </label>
      {!fights.length || !quiets.length ? <div className="warnbox">This recording needs at least one fight and one quiet stretch to calibrate.</div> : null}
      {r ? r.ok ? <div className="okbox">{r.message}</div> : <div className="warnbox">{r.reason}</div> : null}
      {!sf?.gameSt ? <div className="warnbox">This recording has no Game track, so there's nothing to calibrate.</div> : null}
    </Modal>
  );
}

function Relink({ mediaKey }: { mediaKey: string }) {
  const m = mediaOf(mediaKey);
  const [busy, setBusy] = useState(false);
  if (!m) return null;
  const pick = async () => {
    const files = await backend.pickMedia();
    const f = files?.[0];
    if (!f) return;
    await relink(f);
  };
  const relink = async (path: string) => {
    setBusy(true);
    try {
      const v = await backend.relink(mediaKey, path);
      edit((p) => ({ ...p, media: p.media.map((x) => (x.key === mediaKey ? { ...x, path: v.path } : x)) }), "Relink recording");
      useApp.setState((s) => ({ media: { ...s.media, [mediaKey]: { ...s.media[mediaKey]!, view: v } } }));
      toast(`Found it: ${v.name}`, "good");
      closeDialog();
    } catch (e) {
      reportProblem("Couldn't use that file.", e);
    } finally {
      setBusy(false);
    }
  };
  const search = async () => {
    const folder = await backend.pickFolder();
    if (!folder) return;
    setBusy(true);
    const found = await backend.findRelink(mediaKey, folder).catch(() => null);
    setBusy(false);
    if (found) await relink(found);
    else toast("Couldn't find that recording in the folder (it checks the content, not just the name).", "warn", undefined, 8000);
  };
  return (
    <Modal
      title="Recording is offline"
      onClose={closeDialog}
      testId="relink-dialog"
      footer={
        <>
          <button className="btn" onClick={closeDialog}>
            Later
          </button>
          <button className="btn" onClick={() => void search()} disabled={busy}>
            Search a folder…
          </button>
          <button className="btn primary" onClick={() => void pick()} disabled={busy}>
            Find the file…
          </button>
        </>
      }
    >
      {import.meta.env.VITE_WEB === "1" ? (
        <>
          <p className="lead">Pick {m.name} again to keep working with it.</p>
          <p className="dim">
            Browsers forget which files a page may read when it reloads. Your edits and its analysis are kept. Eclipse Slash checks the file's content, so the wrong recording can't be linked by mistake. Tip: pick all of this project's recordings at once and every one is reconnected.
          </p>
        </>
      ) : (
        <>
          <p className="lead">Eclipse Slash can't find {m.name}.</p>
          <p className="dim">
            It was at <span className="mono">{m.path}</span>. If you moved or renamed it, point Eclipse Slash at it. It checks the file's content so the wrong recording can't be linked by mistake. Your edits are safe meanwhile.
          </p>
        </>
      )}
    </Modal>
  );
}

function Backups() {
  const path = useApp((s) => s.projectPath);
  const [list, setList] = useState<Backup[] | null>(null);
  useMemo(() => void backend.backupsList(path).then(setList).catch(() => setList([])), [path]);
  return (
    <Modal title="Backups" onClose={closeDialog} testId="backups-dialog">
      <p className="dim">Eclipse Slash keeps the last 20 versions of each project (about one a minute while you work). Opening one never changes your project file until you save.</p>
      {!list ? <p className="faint">Reading…</p> : !list.length ? <p className="faint">No backups yet.</p> : null}
      <div className="col" style={{ gap: 4 }}>
        {list?.map((b) => (
          <div key={b.path} className="clip-row">
            <span className="grow">{new Date(b.savedMs).toLocaleString()}</span>
            <span className="faint mono">{Math.round(b.size / 1024)} KB</span>
            <button
              className="btn small"
              onClick={() =>
                void backend.backupRead(b.path).then((json) => {
                  closeDialog();
                  restoreFrom(json);
                })
              }
            >
              Open
            </button>
          </div>
        ))}
      </div>
    </Modal>
  );
}

function Rename({ what, id, value }: { what: "project" | "bin" | "tag" | "marker" | "track"; id?: string; value: string }) {
  const [v, setV] = useState(value);
  const ok = () => {
    const name = v.trim();
    if (!name) return;
    closeDialog();
    if (what === "project") edit((p) => ({ ...p, name }), "Rename project");
    else if (what === "bin") edit((p) => ({ ...p, bins: p.bins.map((b) => (b.id === id ? { ...b, name } : b)) }), "Rename bin");
    else if (what === "marker") edit((p) => ({ ...p, seq: { ...p.seq, markers: p.seq.markers.map((m) => (m.id === id ? { ...m, name } : m)) } }), "Rename marker");
    else if (what === "track" && id) edit((p) => setTrack(p, id, { name }), "Rename track");
  };
  return (
    <Modal
      title={`Rename ${what}`}
      onClose={closeDialog}
      footer={
        <>
          <button className="btn" onClick={closeDialog}>
            Cancel
          </button>
          <button className="btn primary" onClick={ok}>
            Rename
          </button>
        </>
      }
    >
      <input type="text" value={v} data-autofocus style={{ width: "100%" }} maxLength={80} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === "Enter" && ok()} aria-label="Name" data-testid="rename-input" />
    </Modal>
  );
}

/** "New project from template": pick one of Hayden's saved track setups (or none) for a fresh project. */
function NewFromTemplate() {
  const templates = useCustom((s) => s.c.templates);
  const def = useCustom((s) => s.c.tracks.template);
  const [pick, setPick] = useState<string | null>(def && templates.some((t) => t.id === def) ? def : (templates[0]?.id ?? null));
  const go = () => {
    closeDialog();
    startNew(() => newProjectAction(undefined, pick));
  };
  return (
    <Modal
      title="New project from template"
      onClose={closeDialog}
      testId="from-template-dialog"
      footer={
        <>
          <button className="btn" onClick={closeDialog}>
            Cancel
          </button>
          <button className="btn primary" onClick={go} data-testid="from-template-go" data-autofocus>
            Start project
          </button>
        </>
      }
    >
      {templates.length ? (
        <div className="col" style={{ gap: 6 }} role="radiogroup" aria-label="Track template">
          {templates.map((t) => (
            <label key={t.id} className="row" data-testid={`from-template-${t.id}`}>
              <input type="radio" name="tpl" checked={pick === t.id} onChange={() => setPick(t.id)} />
              <b>{t.name}</b>
              {t.id === def ? <span className="faint"> (default)</span> : null}
              <span className="dim"> · {t.tracks.length ? t.tracks.map((x) => x.name).join(", ") : "no extra tracks"}</span>
            </label>
          ))}
          <label className="row" data-testid="from-template-none">
            <input type="radio" name="tpl" checked={pick === null} onChange={() => setPick(null)} />
            <b>No template</b>
            <span className="dim"> · only your recordings&apos; tracks</span>
          </label>
        </div>
      ) : (
        <p className="dim" data-testid="from-template-empty">
          You haven&apos;t saved a track template yet. Set up your tracks in a project, then use Settings → Tracks → &ldquo;Save this project&apos;s track setup as a template…&rdquo;. Start project makes a plain new project.
        </p>
      )}
      <p className="hint">Your tags and target length come along as usual; the template adds your own tracks (music, SFX, voiceover…), empty and ready.</p>
    </Modal>
  );
}
