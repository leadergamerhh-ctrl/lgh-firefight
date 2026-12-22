/**
 * Settings: a searchable list of sections. Analysis (with a live "Would suggest cutting…" preview before anything
 * changes), Keyboard (rebind, find, only changed, import/export), Storage (only Eclipse Slash's own files), and the
 * "Make it yours" sections in ../settings/Customise.tsx.
 */
import { CineSettings } from "../cinematic/CineSettings";
import { Logo } from "../Logo";
import { Wordmark } from "../Wordmark";
import { useEffect, useRef, useState } from "react";
import { PRESETS, applyPreset, thresholdDb } from "../../analysis/presets";
import { backend, type CacheStats } from "../../backend";
import type { AnalysisSettings, PresetId, Sensitivity } from "../../core/types";
import { hms } from "../../edit/model";
import { ACTIONS, comboOf, conflicts, defaultKeymap, mergeKeymap, prettyKey, type Action } from "../../state/keys";
import {
  BackupSection,
  CleanupPresetsSection,
  DefaultsSection,
  DetectionSection,
  ExportPresetsSection,
  LookSection,
  OpenFile,
  SwipeSection,
  TagsLabelsSection,
  TracksSection,
  WorkspacesSection,
} from "../settings/Customise";
import {
  autosaveNow,
  closeDialog,
  previewSettings,
  project,
  reportProblem,
  saveSettings,
  type SettingsTab,
  setKeymap,
  setSettings,
  toast,
  useApp,
} from "../../state/store";
import { Modal } from "./Modal";
import { matchesSearch, NAV } from "../settings/nav";
import { MusicBoardSettings } from "../musicboard/MusicBoardSettings";
import { MusicLibrarySettings } from "../musicboard/MusicLibrarySettings";
import { LibrarySettings } from "../sfxboard/LibrarySettings";
import { SwipePicksSettings } from "../sfxboard/swipepicks/SwipePicksSettings";
import { FAST_BELOW, resolvedModel, setCalloutSettings, useCalloutSettings } from "../../state/callout";
import { checkForUpdates, setUpdateSettings, useUpdate, useUpdateSettings } from "../../state/update";

const KEYS_KIND = "eclipse-slash-shortcuts";

/** The one sentence about AI, shown in Settings → Callout and in the README (rule 6). */
export const AI_RULE =
  "No cloud AI, no cost. The only model is the local speech-to-text model for Callout, bundled with the app.";

function CalloutTab() {
  const c = useCalloutSettings();
  const speech = useApp((s) => s.info?.speech);
  const using = resolvedModel(c);
  return (
    <div className="settings-grid" data-testid="callout-settings">
      <div className="col">
        <p className="dim">
          Callout writes down what you and your party say, on this PC, after each recording is analysed. Your audio and
          words never leave the PC.
        </p>
        {!speech ? (
          <p className="callout-note bad">
            This edition has no speech engine: Callout's words need Eclipse Slash for Windows.
          </p>
        ) : !speech.engineOk || (!speech.accurateOk && !speech.fastOk) ? (
          <p className="callout-note bad">Speech model missing, reinstall Eclipse Slash.</p>
        ) : null}
        <label className="setting check">
          <input type="checkbox" checked={c.auto} onChange={(e) => setCalloutSettings({ auto: e.target.checked })} />
          <span>Write down the words of every recording automatically</span>
        </label>
        <div className="setting">
          <span>Speech model</span>
          <div className="row seg" role="radiogroup" aria-label="Speech model">
            {(
              [
                ["auto", "Automatic"],
                ["accurate", "Accurate"],
                ["fast", "Fast"],
              ] as const
            ).map(([v, n]) => (
              <button
                key={v}
                className={`btn small ${c.model === v ? "on" : ""}`}
                role="radio"
                aria-checked={c.model === v}
                onClick={() => setCalloutSettings({ model: v })}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
        <p className="hint">
          Accurate (small.en) hears more; Fast (base.en) is about twice as quick. Automatic uses Accurate unless it ran
          slower than ×{FAST_BELOW} real time on this PC.
          {c.accurateSpeed !== null ? ` Measured here: Accurate at ×${c.accurateSpeed}.` : ""} New recordings use{" "}
          <b>{using === "accurate" ? "Accurate" : "Fast"}</b>.
        </p>
        <label className="setting check">
          <input
            type="checkbox"
            checked={c.pauseWhilePlaying}
            onChange={(e) => setCalloutSettings({ pauseWhilePlaying: e.target.checked })}
            data-testid="pause-while-playing"
          />
          <span>Pause while I'm playing video</span>
        </label>
      </div>
      <div className="col">
        <label className="setting check">
          <input
            type="checkbox"
            checked={c.captions}
            onChange={(e) => setCalloutSettings({ captions: e.target.checked })}
            data-testid="swipe-captions"
          />
          <span>Show captions on Swipe review cards</span>
        </label>
        <label className="setting check">
          <input
            type="checkbox"
            checked={c.srtSpeakers}
            onChange={(e) => setCalloutSettings({ srtSpeakers: e.target.checked })}
          />
          <span>Put the speaker (YOU, PARTY) before each subtitle line</span>
        </label>
        <h3 className="sub">About</h3>
        <p className="dim" data-testid="ai-rule">
          {AI_RULE}
        </p>
      </div>
    </div>
  );
}

type Tab = SettingsTab;

export function SettingsDialog({ tab: initial }: { tab?: Tab }) {
  const [tab, setTab] = useState<Tab>(initial ?? "analysis");
  const [q, setQ] = useState("");
  const hasProject = useApp((s) => !!s.h);
  const shown = q.trim() ? matchesSearch(q) : NAV;
  return (
    <Modal title="Settings" onClose={closeDialog} wide testId="settings-dialog">
      <div className="settings-layout">
        <div className="settings-side">
          <input
            type="search"
            className="settings-search"
            placeholder="Search settings"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              const m = matchesSearch(e.target.value).filter((n) => n.id !== "analysis" || hasProject);
              if (e.target.value.trim() && m.length && !m.some((n) => n.id === tab)) setTab(m[0]!.id);
            }}
            aria-label="Search settings"
            data-testid="settings-search"
          />
          <div className="tabs settings-nav" role="tablist" aria-orientation="vertical">
            {shown.map(({ id: t, name: n }) => (
              <button
                key={t}
                role="tab"
                aria-selected={tab === t}
                className={`tab ${tab === t ? "on" : ""}`}
                onClick={() => setTab(t)}
                disabled={t === "analysis" && !hasProject}
                data-testid={`settings-tab-${t}`}
              >
                {n}
              </button>
            ))}
            {shown.length ? null : <p className="faint small settings-none">Nothing matches “{q}”.</p>}
          </div>
        </div>
        <div className="settings-pane" role="tabpanel">
          {tab === "analysis" ? (
            hasProject ? (
              <Analysis />
            ) : (
              <p className="dim">Open a project to change how it's analysed. Saved detection presets are in Detection presets.</p>
            )
          ) : tab === "keys" ? (
            <Keys />
          ) : tab === "app" ? (
            <LookSection />
          ) : tab === "workspaces" ? (
            <WorkspacesSection />
          ) : tab === "tags" ? (
            <TagsLabelsSection />
          ) : tab === "detection" ? (
            <DetectionSection />
          ) : tab === "callout" ? (
            <div className="col">
              <CalloutTab />
              <CleanupPresetsSection />
            </div>
          ) : tab === "swipe" ? (
            <SwipeSection />
          ) : tab === "tracks" ? (
            <TracksSection />
          ) : tab === "exports" ? (
            <ExportPresetsSection />
          ) : tab === "defaults" ? (
            <DefaultsSection />
          ) : tab === "backup" ? (
            <BackupSection />
          ) : tab === "sfx" ? (
            <div className="col">
              <LibrarySettings />
              <SwipePicksSettings />
            </div>
          ) : tab === "music" ? (
            <div className="col">
              <MusicLibrarySettings />
              <MusicBoardSettings />
            </div>
          ) : tab === "cinematic" ? (
            <CineSettings />
          ) : tab === "cache" ? (
            <Cache />
          ) : tab === "updates" ? (
            <Updates />
          ) : null}
        </div>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ Analysis

function Analysis() {
  const cur = project().settings;
  const [s, setS] = useState<AnalysisSettings>(cur);
  const preview = useApp((x) => x.preview);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => {
      setBusy(true);
      void previewSettings(s).finally(() => setBusy(false));
    }, 250);
    return () => window.clearTimeout(t);
  }, [s]);
  const upd = (p: Partial<AnalysisSettings>) =>
    setS((x) => ({ ...x, ...p, preset: "preset" in p ? p.preset! : "custom" }));
  const changed = JSON.stringify(s) !== JSON.stringify(cur);
  const num = (
    k: keyof AnalysisSettings,
    label: string,
    min: number,
    max: number,
    step: number,
    unit: string,
    scale = 1,
    help?: string,
  ) => (
    <label className="setting">
      <span>
        {label}
        {help ? <span className="hint"> · {help}</span> : null}
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={(s[k] as number) / scale}
        onChange={(e) => upd({ [k]: Number(e.target.value) * scale } as Partial<AnalysisSettings>)}
      />
      <span className="mono val">
        {((s[k] as number) / scale).toLocaleString(undefined, { maximumFractionDigits: 1 })} {unit}
      </span>
    </label>
  );
  return (
    <div className="settings-grid">
      <div className="col">
        <div className="presets row wrap" role="radiogroup" aria-label="Preset">
          {(Object.keys(PRESETS) as Exclude<PresetId, "custom">[]).map((id) => (
            <button
              key={id}
              role="radio"
              aria-checked={s.preset === id}
              className={`preset small ${s.preset === id ? "on" : ""}`}
              onClick={() => setS((x) => applyPreset(x, id))}
            >
              <b>{PRESETS[id].name}</b>
            </button>
          ))}
          <span className={`preset small ${s.preset === "custom" ? "on" : ""}`}>Custom</span>
        </div>
        <label className="setting">
          <span>Fight sensitivity</span>
          <select
            value={s.sensitivity}
            onChange={(e) => upd({ sensitivity: e.target.value as Sensitivity, calibratedDb: null })}
          >
            <option value="low">Low (only loud fights)</option>
            <option value="medium">Medium</option>
            <option value="high">High (catches small fights)</option>
          </select>
          <span className="mono val">{thresholdDb(s)} dB</span>
        </label>
        {s.calibratedDb !== null ? (
          <div className="row">
            <span className="chip ok">CALIBRATED {s.calibratedDb} dB</span>
            <button className="btn small ghost" onClick={() => upd({ calibratedDb: null })}>
              Forget calibration
            </button>
          </div>
        ) : null}
        {num("hitsPerSec", "Shot-like sounds per second", 0.5, 4, 0.1, "/s")}
        {num("mergeMs", "Join fights closer than", 2, 20, 0.5, "s", 1000)}
        {num("fightLeadMs", "Lead-in before a fight", 0, 6, 0.25, "s", 1000)}
        {num("fightTailMs", "Tail after a fight", 0, 6, 0.25, "s", 1000)}
        {num("deadAirAfterMs", "Silence becomes dead air after", 2, 15, 0.5, "s", 1000)}
        {num("minSegmentMs", "Shortest clip", 0.5, 5, 0.25, "s", 1000)}
        {num("quietAfterFightDowntimeMs", "Quiet after a fight becomes downtime after", 0, 60, 1, "s", 1000, "0 = off")}
        {num("targetRuntimeMs", "Target runtime", 3, 30, 0.5, "min", 60000)}
        <label className="setting check">
          <input type="checkbox" checked={s.useMotion} onChange={(e) => upd({ useMotion: e.target.checked })} />
          <span>Use the picture too (menus and still screens count as downtime)</span>
        </label>
        <label className="setting check">
          <input type="checkbox" checked={s.bleedGuard} onChange={(e) => upd({ bleedGuard: e.target.checked })} />
          <span>Ignore game sound leaking into the mic</span>
        </label>
        <label className="setting">
          <span>Auto rough cut: quiet play</span>
          <select value={s.quietPolicy} onChange={(e) => upd({ quietPolicy: e.target.value as "keep" | "leave" })}>
            <option value="keep">Keep it</option>
            <option value="leave">Leave it for me</option>
          </select>
        </label>
        <label className="setting">
          <span>Auto rough cut: unsure clips</span>
          <select value={s.unsurePolicy} onChange={(e) => upd({ unsurePolicy: e.target.value as "keep" | "leave" })}>
            <option value="keep">Keep them</option>
            <option value="leave">Leave them for me</option>
          </select>
        </label>
        <p className="hint">
          Fights are never cut by a suggestion, a bulk action or Auto rough cut, whatever these settings say.
        </p>
      </div>
      <div className="col preview-col">
        <div className="preview-card" data-testid="settings-preview" aria-live="polite">
          <div className="faint small-caps">With these settings</div>
          {preview && preview.settings === s ? (
            <div className="display big">
              Would suggest cutting {preview.cutCount} clip{preview.cutCount === 1 ? "" : "s"} · {hms(preview.cutMs)}
            </div>
          ) : (
            <div className="dim">{busy ? "Working it out…" : "Change a setting to see what it would do."}</div>
          )}
          <p className="hint">Nothing changes until you press Apply. Clips you've decided on are never relabelled.</p>
        </div>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button className="btn" onClick={() => setS(cur)} disabled={!changed}>
            Reset
          </button>
          <button
            className="btn primary"
            disabled={!changed}
            onClick={() => {
              void setSettings(s, true).then(() => toast("Settings applied. Undo puts the old labels back.", "good"));
              closeDialog();
            }}
            data-testid="settings-apply"
          >
            Apply
          </button>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Keys

function Keys() {
  const km = useApp((s) => s.keymap);
  const [listen, setListen] = useState<Action | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  useEffect(() => {
    if (!listen) return;
    const h = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
      if (e.key === "Escape") return setListen(null);
      const combo = comboOf(e);
      const c = conflicts(km, combo, listen);
      const next = { ...km, [listen]: [combo] };
      for (const a of c) next[a] = next[a].filter((k) => k !== combo);
      setKeymap(next);
      setWarn(c.length ? `${prettyKey(combo)} was used by “${ACTIONS[c[0]!].name}”; that one is now unbound.` : null);
      setListen(null);
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [listen, km]);
  const [find, setFind] = useState("");
  const [changed, setChanged] = useState(false);
  const def = defaultKeymap();
  const isChanged = (a: Action) => km[a].join("|") !== def[a].join("|");
  const want = (a: Action) =>
    (!changed || isChanged(a)) &&
    (!find.trim() || `${ACTIONS[a].name} ${ACTIONS[a].group} ${km[a].map(prettyKey).join(" ")}`.toLowerCase().includes(find.trim().toLowerCase()));
  const all = Object.keys(ACTIONS) as Action[];
  const groups = [...new Set(Object.values(ACTIONS).map((a) => a.group))].filter((g) => all.some((a) => ACTIONS[a].group === g && want(a)));
  return (
    <div className="col">
      <div className="row wrap">
        <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a shortcut" aria-label="Find a shortcut" data-testid="keys-find" />
        <label className="row small">
          <input type="checkbox" checked={changed} onChange={(e) => setChanged(e.target.checked)} data-testid="keys-changed" />
          Only the ones I changed
        </label>
        <span className="grow" />
        <button
          className="btn small"
          onClick={() =>
            void backend
              .saveAs({ title: "Export shortcuts", defaultPath: "Eclipse Slash shortcuts.eclipse-keys", ext: "eclipse-keys", name: "Shortcuts" })
              .then((path) => (path ? backend.exportWrite(path, JSON.stringify({ kind: KEYS_KIND, keymap: km }, null, 2)).then(() => toast("Shortcuts saved.", "good")) : undefined))
              .catch((e) => reportProblem("Couldn't save your shortcuts file.", e))
          }
          data-testid="keys-export"
        >
          Export…
        </button>
        <OpenFile
          label="Import…"
          accept=".eclipse-keys,.json"
          testId="keys-import"
          onText={(t) => {
            try {
              const o = JSON.parse(t);
              if (o?.kind !== KEYS_KIND || !o.keymap || typeof o.keymap !== "object") throw new Error();
              setKeymap(mergeKeymap(o.keymap));
              setWarn(null);
              toast("Shortcuts imported.", "good");
            } catch {
              toast("That file isn't an Eclipse Slash shortcuts file.", "bad");
            }
          }}
        />
        <button
          className="btn small"
          onClick={() => {
            setKeymap(defaultKeymap());
            setWarn(null);
          }}
        >
          Reset all
        </button>
      </div>
      <span className="dim">Click a shortcut, then press the new keys. Esc cancels.</span>
      {groups.length ? null : <p className="faint">No shortcuts match.</p>}
      {warn ? <div className="warnbox">{warn}</div> : null}
      <div className="keys-cols">
        {groups.map((g) => (
          <div key={g}>
            <h3 className="sub">{g}</h3>
            {(Object.keys(ACTIONS) as Action[])
              .filter((a) => ACTIONS[a].group === g && want(a))
              .map((a) => (
                <div key={a} className={`key-row ${isChanged(a) ? "changed" : ""}`}>
                  <span className="grow">{ACTIONS[a].name}</span>
                  <button
                    className={`btn small key-btn ${listen === a ? "on" : ""}`}
                    onClick={() => setListen(a)}
                    aria-label={`Change shortcut for ${ACTIONS[a].name}`}
                  >
                    {listen === a ? (
                      "Press keys…"
                    ) : km[a].length ? (
                      km[a].map((k) => <kbd key={k}>{prettyKey(k)}</kbd>)
                    ) : (
                      <span className="faint">none</span>
                    )}
                  </button>
                </div>
              ))}
          </div>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Updates

/** What the update check sends, in plain English (also in the README's Privacy section). */
export const UPDATE_PRIVACY =
  "The check asks Eclipse Slash's public installers page on GitHub whether a newer version exists. It sends nothing of yours: no projects, recordings, file names or words. Updates install only if they carry LGH Studios' signature.";

function Updates() {
  const aboutClicks = useRef(0);
  const u = useUpdateSettings();
  const info = useApp((s) => s.info);
  const { phase, info: last } = useUpdate();
  return (
    <div className="settings-grid" data-testid="update-settings">
      <div className="col">
        <div className="about" data-testid="about">
          <Logo size={44} />
          <div>
            <Wordmark size="sm" sub={null} />
            <div className="about-ver mono">
              {info?.version ?? ""} <span className="dim">· formerly Firefight</span>
            </div>
            <div className="dim small-text">LGH Studios · rough-cut editor for OBS sessions</div>
          </div>
        </div>
        {WEB ? (
          <p className="dim">The browser edition is always the newest version: there's nothing to update.</p>
        ) : (
          <>
            <p className="dim">
              Eclipse Slash can keep itself up to date. When there's a new version you'll see what's new and choose when
              to install it; your project is saved first and Eclipse Slash reopens on the new version.
            </p>
            <label className="setting check">
              <input
                type="checkbox"
                checked={u.auto}
                onChange={(e) => setUpdateSettings({ auto: e.target.checked })}
                data-testid="update-auto"
              />
              <span>Check for updates when Eclipse Slash starts</span>
            </label>
            <p className="hint">
              {u.auto
                ? UPDATE_PRIVACY
                : "Off: Eclipse Slash never goes on the internet. You can still press Check now."}
            </p>
            {u.skip ? (
              <div className="row">
                <span className="dim">Skipping version {u.skip}.</span>
                <button className="btn small ghost" onClick={() => setUpdateSettings({ skip: null })}>
                  Stop skipping
                </button>
              </div>
            ) : null}
          </>
        )}
      </div>
      <div className="col">
        <dl className="facts">
          <dt>This version</dt>
          <dd className="mono" data-testid="update-current" onClick={() => { aboutClicks.current += 1; if (aboutClicks.current >= 5) { aboutClicks.current = 0; toast("Cut clean. — LGH Studios", "good", undefined, 3500); } }}>
            {info?.version ?? "…"}
          </dd>
          {WEB ? null : (
            <>
              <dt>Last checked</dt>
              <dd className="mono">{u.lastCheck ? new Date(u.lastCheck).toLocaleString() : "never"}</dd>
            </>
          )}
        </dl>
        {WEB ? null : (
          <div className="row">
            <button
              className="btn"
              disabled={phase !== "idle"}
              onClick={() => void checkForUpdates(true)}
              data-testid="update-check-now"
            >
              {phase === "checking" ? "Checking…" : "Check now"}
            </button>
          </div>
        )}
        {last?.status === "available" ? (
          <p className="dim" data-testid="update-result">
            Eclipse Slash {last.version} is ready: see the card at the bottom left.
          </p>
        ) : last?.status === "latest" ? (
          <p className="dim" data-testid="update-result">
            You have the newest version.
          </p>
        ) : last?.status === "unsupported" ? (
          <p className="dim" data-testid="update-result">
            {last.reason}
          </p>
        ) : last?.status === "failed" ? (
          <div data-testid="update-result">
            <p className="dim">{last.reason}</p>
            <details>
              <summary>Show details</summary>
              <p className="mono faint">{last.detail}</p>
            </details>
          </div>
        ) : null}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Cache

/**
 * Where the cache lives (2.4): Hayden picks a folder, Eclipse Slash makes its own "Eclipse Slash cache" folder in it
 * and switches at the next start, so no job ever has files in two places. The old folder is left as it is.
 */
function CacheFolder({ st, reload }: { st: CacheStats; reload: () => void }) {
  const picked = useApp((s) => s.settings.cacheFolder ?? "");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const choose = async () => {
    setErr(null);
    const f = await backend.pickFolder();
    if (!f) return;
    setBusy(true);
    try {
      const r = await backend.checkCacheFolder(f);
      await saveSettings({ cacheFolder: f });
      toast(`New cache folder: ${r.dir} (${gb(r.free)} free). It's used after a restart.`, "good");
    } catch (e) {
      setErr(`${e instanceof Error ? e.message : String(e)} Pick another folder.`);
    } finally {
      setBusy(false);
      reload();
    }
  };
  const backToDefault = async () => {
    setErr(null);
    await saveSettings({ cacheFolder: "" });
    reload();
  };
  const restart = async () => {
    await autosaveNow();
    await backend.restartApp();
  };
  return (
    <div className="col" data-testid="cache-folder">
      <div className="row">
        <button className="btn" onClick={() => void choose()} disabled={busy} data-testid="cache-folder-pick" title="Pick a folder on a drive with more room; Eclipse Slash makes its own folder inside it">
          Choose cache folder…
        </button>
        {picked ? (
          <button className="btn ghost" onClick={() => void backToDefault()} data-testid="cache-folder-default">
            Use the default folder
          </button>
        ) : null}
      </div>
      {err ? (
        <p className="hint warn" role="alert" data-testid="cache-folder-error">
          {err}
        </p>
      ) : null}
      {st.missing ? (
        <p className="hint warn" role="status" data-testid="cache-folder-missing">
          Your cache folder {st.missing} isn't there (is that drive plugged in?). Eclipse Slash is using the default folder until it's back.
        </p>
      ) : null}
      {st.next ? (
        <div className="row hint" role="status" data-testid="cache-folder-next">
          <span className="grow">
            After a restart, new playable copies, proxies and analysis go to <span className="mono">{st.next}</span>. What's already in the
            current folder stays there (use Clear cache first if you want that space back).
          </span>
          <button className="btn small" onClick={() => void restart()} data-testid="cache-folder-restart" title="Saves your project, then restarts Eclipse Slash">
            Restart now
          </button>
        </div>
      ) : null}
    </div>
  );
}

const WEB = import.meta.env.VITE_WEB === "1";
const gb = (b: number) => `${(b / 2 ** 30).toFixed(1)} GB`;

function Cache() {
  const [st, setSt] = useState<CacheStats | null>(null);
  const cap = useApp((s) => s.settings.cacheCapGb ?? 50);
  const info = useApp((s) => s.info);
  const load = () =>
    void backend
      .cacheStats()
      .then(setSt)
      .catch(() => setSt(null));
  useEffect(load, []);
  return (
    <div className="col">
      <p className="dim">
        {WEB
          ? "Eclipse Slash keeps each recording's analysis and filmstrip in this browser's storage, so projects reopen instantly. Your recordings themselves are never copied, uploaded or changed."
          : "Eclipse Slash keeps playable copies, proxies and analysis in its own cache folder. Your recordings are never stored, changed or deleted."}
      </p>
      {st ? (
        <dl className="facts">
          <dt>Cache size</dt>
          <dd className="mono">{gb(st.bytes)}</dd>
          <dt>Recordings cached</dt>
          <dd className="mono">{st.entries}</dd>
          <dt>{WEB ? "Space left for this page" : "Free on that drive"}</dt>
          <dd className="mono">{gb(st.free)}</dd>
          {WEB ? null : (
            <>
              <dt>Folder</dt>
              <dd className="mono ellipsis" title={st.dir}>
                {st.dir}
              </dd>
            </>
          )}
        </dl>
      ) : (
        <p className="faint">Reading…</p>
      )}
      <label className="setting" hidden={WEB}>
        <span>Cache limit (oldest unused recordings are cleared first)</span>
        <input
          type="range"
          min={10}
          max={500}
          step={10}
          value={cap}
          onChange={(e) => void saveSettings({ cacheCapGb: Number(e.target.value) })}
          aria-label="Cache limit"
        />
        <span className="mono val">{cap} GB</span>
      </label>
      {WEB ? null : <p className="hint">Proxies pause by themselves when the drive has less than 5 GB free.</p>}
      {WEB || !st ? null : <CacheFolder st={st} reload={load} />}
      <div className="row">
        <button
          className="btn danger"
          onClick={() =>
            useApp.setState({
              dialog: {
                kind: "confirm",
                title: "Clear the cache?",
                body: WEB
                  ? "This deletes the saved analysis and filmstrips for recordings that aren't open. Your recordings and projects are not touched. Anything cleared is rebuilt when you open it again."
                  : "This deletes Eclipse Slash's own playable copies, proxies and analysis for recordings that aren't open. Your recordings and projects are not touched. Anything cleared is rebuilt when you open it again.",
                ok: "Clear cache",
                danger: true,
                run: () =>
                  void backend.cacheClear().then((n) => {
                    toast(`Cleared ${gb(n)}.`, "good");
                  }),
              },
            })
          }
        >
          Clear cache…
        </button>
      </div>
      {info ? (
        <details>
          <summary>Show details</summary>
          <ul className="evidence mono">
            <li>Eclipse Slash {info.version}</li>
            <li>{info.ffmpeg}</li>
            {WEB ? null : (
              <li>Hardware video encoding (AMD): {info.hasAmf ? "available" : "not available, using the CPU"}</li>
            )}
            <li>Backups: {info.backupsDir}</li>
            <li>{AI_RULE}</li>
          </ul>
        </details>
      ) : null}
    </div>
  );
}
