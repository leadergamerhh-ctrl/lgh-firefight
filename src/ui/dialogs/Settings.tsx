/**
 * Settings: Analysis (with a live "Would suggest cutting…" preview before anything changes), Keys (rebind, conflicts,
 * reset), App (UI scale, motion, sounds, tags) and Cache (size, limit, clear: only Firefight's own files).
 */
import { CineSettings } from "../cinematic/CineSettings";
import { Logo } from "../Logo";
import { Wordmark } from "../Wordmark";
import { TAG_COLOURS } from "../../theme/palette";
import { useEffect, useState } from "react";
import { PRESETS, applyPreset, thresholdDb } from "../../analysis/presets";
import { backend, type CacheStats } from "../../backend";
import type { AnalysisSettings, PresetId, Sensitivity } from "../../core/types";
import { hms, MAX_TAGS } from "../../edit/model";
import { ACTIONS, comboOf, conflicts, defaultKeymap, prettyKey, type Action } from "../../state/keys";
import {
  closeDialog,
  edit,
  previewSettings,
  project,
  saveSettings,
  setKeymap,
  setPrefs,
  setSettings,
  toast,
  useApp,
} from "../../state/store";
import { Modal } from "./Modal";
import { LibrarySettings } from "../sfxboard/LibrarySettings";
import { FAST_BELOW, resolvedModel, setCalloutSettings, useCalloutSettings } from "../../state/callout";
import { checkForUpdates, setUpdateSettings, useUpdate, useUpdateSettings } from "../../state/update";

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

type Tab = "analysis" | "keys" | "app" | "callout" | "sfx" | "cinematic" | "cache" | "updates";

export function SettingsDialog({ tab: initial }: { tab?: Tab }) {
  const [tab, setTab] = useState<Tab>(initial ?? "analysis");
  const hasProject = useApp((s) => !!s.h);
  return (
    <Modal title="Settings" onClose={closeDialog} wide testId="settings-dialog">
      <div className="settings-layout">
        <div className="tabs settings-nav" role="tablist" aria-orientation="vertical">
          {(
            [
              ["analysis", "Analysis"],
              ["keys", "Keyboard"],
              ["app", "Look, sound & tags"],
              ["callout", "Callout"],
              ["sfx", "SFX Board"],
              ["cinematic", "Cinematic Open"],
              ["cache", "Storage"],
              ["updates", "Updates"],
            ] as [Tab, string][]
          ).map(([t, n]) => (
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
        </div>
        <div className="settings-pane" role="tabpanel">
          {tab === "analysis" && hasProject ? (
            <Analysis />
          ) : tab === "keys" ? (
            <Keys />
          ) : tab === "app" ? (
            <AppTab />
          ) : tab === "callout" ? (
            <CalloutTab />
          ) : tab === "sfx" ? (
            <LibrarySettings />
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
  const groups = [...new Set(Object.values(ACTIONS).map((a) => a.group))];
  return (
    <div className="col">
      <div className="row">
        <span className="dim">Click a shortcut, then press the new keys. Esc cancels.</span>
        <span className="grow" />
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
      {warn ? <div className="warnbox">{warn}</div> : null}
      <div className="keys-cols">
        {groups.map((g) => (
          <div key={g}>
            <h3 className="sub">{g}</h3>
            {(Object.keys(ACTIONS) as Action[])
              .filter((a) => ACTIONS[a].group === g)
              .map((a) => (
                <div key={a} className="key-row">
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

// ------------------------------------------------------------------ App: scale, motion, sounds, tags

function AppTab() {
  const prefs = useApp((s) => s.prefs);
  const tags = useApp((s) => s.h?.present.tags);
  return (
    <div className="settings-grid">
      <div className="col">
        <label className="setting">
          <span>Interface size</span>
          <input
            type="range"
            min={0.9}
            max={1.5}
            step={0.05}
            value={prefs.uiScale}
            onChange={(e) => setPrefs({ uiScale: Number(e.target.value) })}
            aria-label="Interface size"
          />
          <span className="mono val">{Math.round(prefs.uiScale * 100)}%</span>
        </label>
        <label className="setting check">
          <input
            type="checkbox"
            checked={prefs.reduceMotion}
            onChange={(e) => setPrefs({ reduceMotion: e.target.checked })}
          />
          <span>Reduce motion (no slides or shakes; quick fades instead)</span>
        </label>
        <label className="setting check">
          <input type="checkbox" checked={prefs.sfx} onChange={(e) => setPrefs({ sfx: e.target.checked })} />
          <span>Swipe sounds</span>
        </label>
        <label className="setting">
          <span>Sound volume</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={prefs.sfxVolume}
            onChange={(e) => setPrefs({ sfxVolume: Number(e.target.value) })}
            disabled={!prefs.sfx}
            aria-label="Sound volume"
          />
          <span className="mono val">{Math.round(prefs.sfxVolume * 100)}%</span>
        </label>
        <label className="setting check">
          <input
            type="checkbox"
            checked={prefs.swipeHints}
            onChange={(e) => setPrefs({ swipeHints: e.target.checked })}
          />
          <span>Show the hints in Swipe review</span>
        </label>
        <label className="setting check">
          <input
            type="checkbox"
            checked={!useApp.getState().settings.introSeen}
            onChange={(e) => void saveSettings({ introSeen: !e.target.checked })}
          />
          <span>Play the intro on start</span>
        </label>
      </div>
      <div className="col">
        <h3 className="sub">
          Tags{" "}
          {tags ? (
            <span className="faint">
              ({tags.length}/{MAX_TAGS})
            </span>
          ) : null}
        </h3>
        {!tags ? <p className="dim">Open a project to edit its tags.</p> : <TagEditor />}
      </div>
    </div>
  );
}

function TagEditor() {
  const tags = useApp((s) => s.h!.present.tags);
  const set = (id: number, patch: Partial<{ name: string; color: string }>) =>
    edit((p) => ({ ...p, tags: p.tags.map((t) => (t.id === id ? { ...t, ...patch } : t)) }), "Edit tag");
  return (
    <div className="col" style={{ gap: 4 }} data-testid="tag-editor">
      {tags.map((t, i) => (
        <div key={t.id} className="row">
          <span className="mono faint" style={{ width: 16 }}>
            {i < 8 ? i + 1 : ""}
          </span>
          <input
            type="color"
            value={t.color}
            onChange={(e) => set(t.id, { color: e.target.value })}
            aria-label={`Colour of ${t.name}`}
          />
          <input
            type="text"
            value={t.name}
            maxLength={24}
            onChange={(e) => set(t.id, { name: e.target.value })}
            aria-label={`Name of tag ${i + 1}`}
          />
          <button
            className="btn small ghost"
            aria-label={`Delete ${t.name}`}
            onClick={() =>
              edit(
                (p) => ({
                  ...p,
                  tags: p.tags.filter((x) => x.id !== t.id),
                  seq: {
                    ...p.seq,
                    items: p.seq.items.map((it) =>
                      it.kind === "clip" && it.clip.tags.includes(t.id)
                        ? { kind: "clip", clip: { ...it.clip, tags: it.clip.tags.filter((x) => x !== t.id) } }
                        : it,
                    ),
                  },
                }),
                "Delete tag",
              )
            }
          >
            ✕
          </button>
        </div>
      ))}
      <button
        className="btn small"
        disabled={tags.length >= MAX_TAGS}
        onClick={() =>
          edit(
            (p) => ({
              ...p,
              tags: [
                ...p.tags,
                {
                  id: Math.max(0, ...p.tags.map((t) => t.id)) + 1,
                  name: `Tag ${p.tags.length + 1}`,
                  color: TAG_COLOURS[p.tags.length % TAG_COLOURS.length]!,
                },
              ],
            }),
            "Add tag",
          )
        }
      >
        + Add tag
      </button>
      {tags.length >= MAX_TAGS ? <p className="hint">That's the most tags a project can have ({MAX_TAGS}).</p> : null}
    </div>
  );
}

// ------------------------------------------------------------------ Updates

/** What the update check sends, in plain English (also in the README's Privacy section). */
export const UPDATE_PRIVACY =
  "The check asks Eclipse Slash's public installers page on GitHub whether a newer version exists. It sends nothing of yours: no projects, recordings, file names or words. Updates install only if they carry LGH Studios' signature.";

function Updates() {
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
          <dd className="mono" data-testid="update-current">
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
