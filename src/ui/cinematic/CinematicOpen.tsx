/**
 * The Cinematic Open tab (§B1): plan, build, watch and shape the intro, apart from the main edit. Setup on the left,
 * the preview in the centre, the slot inspector on the right, the intro strip along the bottom. Nothing here touches
 * the main timeline.
 */
import { useEffect, useMemo, useState } from "react";
import type { Alternative } from "../../cinematic/assemble";
import { buildIntro, deleteVersion, myStyles, newVersion, renameVersion, shuffleAll, switchVersion } from "../../cinematic/commands";
import { activeOf, canAddVersion, gridFor, styleById, versionsOf } from "../../cinematic/intro";
import { ensureMusic, useMusic } from "../../cinematic/musicStore";
import { useCinematic } from "../../cinematic/store";
import { useApp } from "../../state/store";
import { IntroExport } from "./IntroExport";
import { IntroPreview, previewApi } from "./IntroPreview";
import { IntroStrip } from "./IntroStrip";
import { Setup } from "./Setup";
import { ShotList } from "./ShotList";
import { SlotInspector } from "./SlotInspector";

export function CinematicOpen() {
  const p = useApp((s) => s.h?.present ?? null);
  const media = useApp((s) => s.media);
  const jobs = useApp((s) => s.jobs);
  const shots = useCinematic((s) => s.shots);
  const shotListOpen = useCinematic((s) => s.shotList);
  const analyses = useMusic((s) => s.analyses);
  const [t, setT] = useState(0);
  const [hover, setHover] = useState<Alternative | null>(null);
  const v = activeOf(p);
  const versions = versionsOf(p);
  const style = styleById(v?.styleId ?? "", myStyles());
  useEffect(() => void ensureMusic(p), [p]);
  const g = useMemo(() => (v ? gridFor(v, analyses) : null), [v, analyses]);
  const burstAt = v?.built?.acts.find((a) => a.kind === "burst")?.startMs ?? null;

  const withVideo = (p?.media ?? []).filter((m) => m.videoCodec);
  const indexed = withVideo.filter((m) => shots[m.key]);
  const waiting = withVideo.filter((m) => !shots[m.key] && !media[m.key]?.view?.offline);
  const finding = jobs.filter((j) => j.kind === "shots" && ["queued", "running", "held"].includes(j.status.state)).length;
  const hudFree = indexed.some((m) => p?.cinematic?.hud?.[m.key] === "none" || shots[m.key]!.windows.some((w) => w.hud === "none" && p?.cinematic?.hud?.[m.key] !== "full"));

  return (
    <div className="cine-ws" data-testid="cinematic-open">
      <header className="cine-bar">
        <label className="cine-version">
          <span className="sr-only">Intro version</span>
          <select value={v?.id ?? ""} onChange={(e) => switchVersion(e.target.value)} disabled={!versions.length} data-testid="cine-version" aria-label="Intro version">
            {versions.length ? versions.map((x) => <option key={x.id} value={x.id}>{x.name}</option>) : <option value="">Version 1</option>}
          </select>
        </label>
        <VersionMenu />
        <span className="sep" />
        <button className="btn primary cine-build" onClick={buildIntro} disabled={!indexed.length} title="Build the intro (B)" data-testid="cine-build">
          {v?.built ? "Rebuild" : "Build"} <span className="kbd">B</span>
        </button>
        <button className="btn" onClick={shuffleAll} disabled={!indexed.length} title="New shots everywhere except locked slots (Shift+B)" data-testid="cine-shuffle">
          Shuffle all <span className="kbd">Shift+B</span>
        </button>
        <button className={`btn ${shotListOpen ? "on" : ""}`} onClick={() => useCinematic.setState((s) => ({ shotList: !s.shotList }))} data-testid="cine-shot-list">
          Shot list
        </button>
        <span className="grow" />
        {v?.built?.notes.length ? (
          <span className="cine-notes" data-testid="cine-notes" title={v.built.notes.join("\n")}>
            {v.built.notes[0]}
            {v.built.notes.length > 1 ? ` (+${v.built.notes.length - 1})` : ""}
          </span>
        ) : null}
        <IntroExport />
      </header>
      {!indexed.length ? (
        <div className="cine-empty" data-testid="cine-empty">
          {withVideo.length ? (
            <>
              <p>Cinematic Open needs your clips analysed first.</p>
              <p className="dim">
                {finding || waiting.length ? `${waiting.length} recording${waiting.length === 1 ? " is" : "s are"} still being looked at. The shot finder runs in the background after everything else.` : "The shot finder hasn't run on these recordings."}
              </p>
              <button className="btn" onClick={() => useApp.setState({ jobsOpen: true })}>
                Show jobs
              </button>
            </>
          ) : (
            <p>Add recordings to the project first (File ▾ → Add recordings).</p>
          )}
        </div>
      ) : (
        <>
          {!hudFree ? (
            <div className="cine-banner" data-testid="cine-no-hudfree">
              No cinematic (HUD-free) shots found. Open the Shot list to see what to film in Replay Mode.
              <button className="btn small" onClick={() => useCinematic.setState({ shotList: true })}>
                Open Shot list
              </button>
            </div>
          ) : null}
          <div className="cine-grid">
            <Setup burstAtMs={burstAt} />
            <div className="cine-centre">
              {shotListOpen ? <ShotList /> : <IntroPreview built={v?.built ?? null} style={style} music={v?.music ?? null} onTime={setT} hover={hover} />}
            </div>
            <SlotInspector onHover={setHover} />
            <div className="cine-bottom">
              {v?.built && g ? (
                <IntroStrip built={v.built} grid={g.grid} offsetMs={g.offsetMs} peaks={g.analysis?.peaks ?? []} playheadMs={t} onSeek={(ms) => previewApi.seek(ms)} />
              ) : (
                <div className="cine-strip is-empty faint">Press Build (B) to put the intro together from your shots and music. You can change anything after.</div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function VersionMenu() {
  const p = useApp((s) => s.h?.present ?? null);
  const v = activeOf(p);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  if (renaming !== null)
    return (
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (v) renameVersion(v.id, renaming);
          setRenaming(null);
        }}
      >
        <input className="input" autoFocus value={renaming} onChange={(e) => setRenaming(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setRenaming(null)} aria-label="Version name" data-testid="cine-version-name" />
        <button className="btn small" type="submit">
          OK
        </button>
      </form>
    );
  return (
    <div className="row">
      <button className="btn small ghost" onClick={() => newVersion(false)} disabled={!canAddVersion(p)} title="A new, empty intro version" data-testid="cine-version-new">
        New
      </button>
      <button className="btn small ghost" onClick={() => newVersion(true)} disabled={!v || !canAddVersion(p)} title="A copy of this version to try something else" data-testid="cine-version-dup">
        Duplicate
      </button>
      <button className="btn small ghost" onClick={() => v && setRenaming(v.name)} disabled={!v}>
        Rename
      </button>
      {confirmDel ? (
        <>
          <button
            className="btn small danger"
            onClick={() => {
              if (v) deleteVersion(v.id);
              setConfirmDel(false);
            }}
            data-testid="cine-version-delete-yes"
          >
            Delete {v?.name}
          </button>
          <button className="btn small ghost" onClick={() => setConfirmDel(false)}>
            Keep
          </button>
        </>
      ) : (
        <button className="btn small ghost" onClick={() => setConfirmDel(true)} disabled={!v} data-testid="cine-version-delete">
          Delete
        </button>
      )}
    </div>
  );
}
