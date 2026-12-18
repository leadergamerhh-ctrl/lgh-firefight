/**
 * Settings sections for "Make it yours" (tracks add-on §4): Workspaces, Look, Tags & labels, Detection presets,
 * Swipe review, Tracks, Export presets, Defaults, Backup & move. Every change previews live, saves at once and can
 * be put back with the section's Reset to default.
 */
import { useRef, useState, type ReactNode } from "react";
import { backend } from "../../backend";
import { LABEL_DEFAULT, LABEL_INFO, LABELS, ROLES, ROLE_NAME, type Label, type Role } from "../../core/types";
import { MAX_TAGS, type TagDef } from "../../edit/model";
import { setSlot, slotOf, tagForSlot, TAG_SLOTS } from "../../edit/tagKeys";
import { describeKey, keyTracks, removeLayout, updateLayout } from "../../tracks/layouts";
import type { ObsLayout } from "../../backend/types";
import { ROLE_COLOURS, TAG_COLOURS, TRACK_SWATCHES } from "../../theme/palette";
import { ACCENT_PRESETS, accentWarnings } from "../../theme/accent";
import { T } from "../../theme/tokens";
import { edit, saveSettings, setPrefs, setSettings, toast, useApp } from "../../state/store";
import { setCalloutSettings, useCalloutSettings } from "../../state/callout";
import { DIR_ARROW, DIR_NAME, DIRS, FILTERS, type SwipeAct } from "../../swipe/deck";
import { custom, resetSection, setCustom, useCustom } from "../../settings/store";
import { applyWorkspace, moveWorkspace, removeWorkspace, renameWorkspace, saveWorkspace, updateWorkspace } from "../../settings/workspaces";
import { applyTemplate, exportName, templateFrom, withDetection } from "../../settings/apply";
import { cleanupOpts, detectionPreset, fillerList, safePattern } from "../../settings/migrate";
import { blankPreset } from "../../settings/exportPresets";
import { exportSettings, importSettings, readSettingsFile, SECTIONS, SETTINGS_EXT, SettingsFileError, type SectionId, type SettingsFile } from "../../settings/backup";
import { AUTOSAVE_CHOICES, DEFAULT_CUSTOM, EXTRA_FILES, freeName, newId, SPEEDS, type Custom, type DetectionPreset, type ExportPreset } from "../../settings/schema";
import { prettyKey, tagKeyText } from "../../state/keys";

export function SectionHead({ title, blurb, onReset, children }: { title: string; blurb?: ReactNode; onReset?: () => void; children?: ReactNode }) {
  const [sure, setSure] = useState(false);
  return (
    <div className="mk-head">
      <div className="grow">
        <h3 className="sub">{title}</h3>
        {blurb ? <p className="dim">{blurb}</p> : null}
      </div>
      {children}
      {onReset ? (
        sure ? (
          <span className="row">
            <button
              className="btn small danger"
              onClick={() => {
                onReset();
                setSure(false);
                toast(`${title}: back to the defaults.`, "info");
              }}
              data-testid="mk-reset-ok"
            >
              Reset
            </button>
            <button className="btn small ghost" onClick={() => setSure(false)}>
              Keep
            </button>
          </span>
        ) : (
          <button className="btn small ghost" onClick={() => setSure(true)} data-testid="mk-reset">
            Reset to default
          </button>
        )
      ) : null}
    </div>
  );
}

/** A button that opens a file and hands its text over (read in the page: nothing is copied anywhere). */
export function OpenFile({ label, accept, onText, testId }: { label: string; accept: string; onText: (text: string) => void; testId?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button className="btn small" onClick={() => ref.current?.click()} data-testid={testId}>
        {label}
      </button>
      <input
        ref={ref}
        type="file"
        accept={accept}
        hidden
        data-testid={testId ? `${testId}-file` : undefined}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void f.text().then(onText);
        }}
      />
    </>
  );
}

/** Asks for a name inline (Save as preset, Save workspace…). */
function NameForm({ label, initial, onOk, testId }: { label: string; initial: string; onOk: (name: string) => void; testId: string }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(initial);
  if (!open)
    return (
      <button className="btn small" onClick={() => (setV(initial), setOpen(true))} data-testid={testId}>
        {label}
      </button>
    );
  return (
    <form
      className="row"
      onSubmit={(e) => {
        e.preventDefault();
        if (!v.trim()) return;
        onOk(v.trim());
        setOpen(false);
      }}
    >
      <input type="text" value={v} maxLength={32} autoFocus onChange={(e) => setV(e.target.value)} aria-label="Name" data-testid={`${testId}-name`} />
      <button className="btn small primary" type="submit" data-testid={`${testId}-ok`}>
        Save
      </button>
      <button className="btn small ghost" type="button" onClick={() => setOpen(false)}>
        Cancel
      </button>
    </form>
  );
}

const save = (title: string, def: string, ext: string, name: string, text: string, done: string) =>
  void backend
    .saveAs({ title, defaultPath: def, ext, name })
    .then((path) => (path ? backend.exportWrite(path, text).then(() => toast(`${done} ${path.split(/[\\/]/).pop()}`, "good")) : undefined))
    .catch((e) => toast(`Couldn't save it: ${e instanceof Error ? e.message : e}`, "bad"));

// ------------------------------------------------------------------ Workspaces

export function WorkspacesSection() {
  const ws = useCustom((s) => s.c.workspaces);
  const km = useApp((s) => s.keymap);
  const hasProject = useApp((s) => !!s.h);
  const [renaming, setRenaming] = useState<string | null>(null);
  return (
    <div className="col" data-testid="mk-workspaces">
      <SectionHead
        title="Workspaces"
        blurb="A workspace remembers how the editor is laid out: the bin and inspector widths, the timeline height and what the right-hand panel shows. Switch with Alt+1 to Alt+9."
        onReset={() => resetSection("workspaces")}
      />
      <div className="mk-list">
        {ws.map((w, i) => {
          const key = km[`ws${i + 1}` as keyof typeof km]?.[0];
          return (
            <div key={w.id} className="mk-row" data-testid={`mk-ws-${i}`}>
              <span className="mono faint mk-key">{key ? prettyKey(key) : ""}</span>
              {renaming === w.id ? (
                <input
                  type="text"
                  defaultValue={w.name}
                  autoFocus
                  maxLength={32}
                  aria-label="Workspace name"
                  onBlur={(e) => (renameWorkspace(w.id, e.target.value || w.name), setRenaming(null))}
                  onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                />
              ) : (
                <b className="grow">{w.name}</b>
              )}
              <span className="faint small mono">
                {w.bin}·{w.insp}·{w.tl} px · {w.tab === "inspector" ? "Inspector" : w.tab === "callout" ? "Callout" : "SFX Board"}
              </span>
              <button className="btn small" onClick={() => applyWorkspace(w)} disabled={!hasProject} data-testid={`mk-ws-use-${i}`}>
                Use
              </button>
              <button className="btn small ghost" onClick={() => (updateWorkspace(w.id), toast(`${w.name} now matches the screen.`, "good"))} disabled={!hasProject} title="Save the layout on screen into this workspace">
                Update
              </button>
              <button className="btn small ghost" onClick={() => moveWorkspace(w.id, -1)} disabled={i === 0} aria-label={`Move ${w.name} up`}>
                ↑
              </button>
              <button className="btn small ghost" onClick={() => moveWorkspace(w.id, 1)} disabled={i === ws.length - 1} aria-label={`Move ${w.name} down`}>
                ↓
              </button>
              {w.builtIn ? null : (
                <>
                  <button className="btn small ghost" onClick={() => setRenaming(w.id)}>
                    Rename
                  </button>
                  <button className="btn small ghost" onClick={() => removeWorkspace(w.id)} aria-label={`Delete ${w.name}`}>
                    ✕
                  </button>
                </>
              )}
            </div>
          );
        })}
      </div>
      <NameForm label="Save the current layout as a workspace…" initial={`Workspace ${ws.length + 1}`} onOk={(n) => toast(`Saved workspace “${saveWorkspace(n).name}”.`, "good")} testId="mk-ws-save" />
      {!hasProject ? <p className="hint">Open a project to use or save a workspace.</p> : null}
    </div>
  );
}

// ------------------------------------------------------------------ Look

export function LookSection() {
  const look = useCustom((s) => s.c.look);
  const prefs = useApp((s) => s.prefs);
  const introOn = useApp((s) => !s.settings.introSeen);
  const set = (p: Partial<Custom["look"]>) => setCustom({ look: { ...custom().look, ...p } });
  const accent = look.accent ?? T.gold;
  const warns = accentWarnings(accent);
  return (
    <div className="settings-grid" data-testid="mk-look">
      <div className="col">
        <SectionHead
          title="Look and sound"
          onReset={() => {
            resetSection("look");
            setPrefs({ uiScale: 1, sfx: true, sfxVolume: 0.6, swipeHints: true });
          }}
        />
        <label className="setting">
          <span>Interface size</span>
          <input type="range" min={0.8} max={1.5} step={0.05} value={prefs.uiScale} onChange={(e) => setPrefs({ uiScale: Number(e.target.value) })} aria-label="Interface size" />
          <span className="mono val">{Math.round(prefs.uiScale * 100)}%</span>
        </label>
        <label className="setting">
          <span>Callout's words</span>
          <input type="range" min={12} max={24} step={1} value={look.transcriptPx} onChange={(e) => set({ transcriptPx: Number(e.target.value) })} aria-label="Transcript text size" />
          <span className="mono val">{look.transcriptPx} px</span>
        </label>
        <label className="setting check">
          <input type="checkbox" checked={look.clipThumbs} onChange={(e) => set({ clipThumbs: e.target.checked })} data-testid="mk-clip-thumbs" />
          <span>Pictures in timeline clips</span>
        </label>
        <label className="setting check">
          <input type="checkbox" checked={look.clipText} onChange={(e) => set({ clipText: e.target.checked })} data-testid="mk-clip-text" />
          <span>Label text in timeline clips</span>
        </label>
        <label className="setting">
          <span>Motion</span>
          <select value={prefs.motion} onChange={(e) => setPrefs({ motion: e.target.value as "full" | "reduced" | "off" })} data-testid="mk-motion" aria-describedby="mk-motion-hint">
            <option value="full">Full</option>
            <option value="reduced">Reduced</option>
            <option value="off">Off</option>
          </select>
        </label>
        <p className="hint" id="mk-motion-hint">
          Full animates panels, menus and swipe cards. Reduced keeps quick fades and drops slides and bursts. Off shows every change at once.
        </p>
        <label className="setting check">
          <input type="checkbox" checked={introOn} onChange={(e) => void saveSettings({ introSeen: !e.target.checked })} />
          <span>Play the opening animation when Eclipse Slash starts</span>
        </label>
        <label className="setting check">
          <input type="checkbox" checked={prefs.sfx} onChange={(e) => setPrefs({ sfx: e.target.checked })} />
          <span>Interface sounds (swipes, razor)</span>
        </label>
        <label className="setting">
          <span>Sound volume</span>
          <input type="range" min={0} max={1} step={0.05} value={prefs.sfxVolume} onChange={(e) => setPrefs({ sfxVolume: Number(e.target.value) })} disabled={!prefs.sfx} aria-label="Sound volume" />
          <span className="mono val">{Math.round(prefs.sfxVolume * 100)}%</span>
        </label>
        <label className="setting check">
          <input type="checkbox" checked={prefs.swipeHints} onChange={(e) => setPrefs({ swipeHints: e.target.checked })} />
          <span>Show the hints in Swipe review</span>
        </label>
      </div>
      <div className="col">
        <h3 className="sub">Accent colour</h3>
        <div className="mk-swatches" role="radiogroup" aria-label="Accent colour">
          {ACCENT_PRESETS.map((a, i) => (
            <button
              key={a.hex}
              role="radio"
              aria-checked={accent.toUpperCase() === a.hex}
              aria-label={a.name}
              title={a.name}
              className={`mk-swatch ${accent.toUpperCase() === a.hex ? "on" : ""}`}
              style={{ background: a.hex }}
              onClick={() => set({ accent: i === 0 ? null : a.hex })}
              data-testid={`mk-accent-${i}`}
            />
          ))}
          <label className="mk-swatch custom" title="Pick any colour">
            <input type="color" value={accent.toLowerCase()} onChange={(e) => set({ accent: e.target.value.toUpperCase() })} aria-label="Pick any accent colour" data-testid="mk-accent-pick" />
          </label>
        </div>
        <div className="mk-accent-preview" aria-hidden>
          <button className="btn small primary" tabIndex={-1}>
            Export
          </button>
          <span className="chip" style={{ color: "var(--gold)" }}>
            ● Playhead
          </span>
          <span style={{ color: "var(--gold)" }}>Selected</span>
        </div>
        {warns.length ? (
          <div className="warnbox" data-testid="mk-accent-warn">
            {warns.map((w) => (
              <div key={w}>{w}</div>
            ))}
          </div>
        ) : (
          <p className="hint" data-testid="mk-accent-ok">
            Reads well on the black panels and the timeline.
          </p>
        )}
        <p className="hint">The accent only changes how Eclipse Slash looks. Tag, track and label colours in your exports stay as they are.</p>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Tags & labels


function TagEditor() {
  const tags = useApp((s) => s.h!.present.tags);
  const km = useApp((s) => s.keymap);
  const setKey = (id: number, n: number | null) => edit((p) => ({ ...p, tags: setSlot(p.tags, id, n) }), "Change tag key");
  const set = (id: number, patch: Partial<TagDef>) => edit((p) => ({ ...p, tags: p.tags.map((t) => (t.id === id ? { ...t, ...patch } : t)) }), "Edit tag");
  const move = (i: number, by: -1 | 1) =>
    edit((p) => {
      const t = [...p.tags];
      const j = i + by;
      if (j < 0 || j >= t.length) return p;
      [t[i], t[j]] = [t[j]!, t[i]!];
      return { ...p, tags: t };
    }, "Reorder tags");
  return (
    <div className="col" style={{ gap: 4 }} data-testid="tag-editor">
      {tags.map((t, i) => (
        <div key={t.id} className="row">
          <select
            className="mono"
            style={{ width: 62 }}
            value={slotOf(tags, t.id) ?? 0}
            onChange={(e) => setKey(t.id, Number(e.target.value) || null)}
            aria-label={`Quick key for ${t.name}`}
            title="The key that tags the selected clips with this tag"
            data-testid={`tag-key-${t.id}`}
          >
            <option value={0}>none</option>
            {Array.from({ length: TAG_SLOTS }, (_, k) => k + 1).map((n) => {
              const who = tagForSlot(tags, n);
              return (
                <option key={n} value={n}>
                  {tagKeyText(km, n) || `(unbound ${n})`}
                  {who && who.id !== t.id ? ` · ${who.name}` : ""}
                </option>
              );
            })}
          </select>
          <input type="color" value={t.color} onChange={(e) => set(t.id, { color: e.target.value })} aria-label={`Colour of ${t.name}`} />
          <input type="text" value={t.name} maxLength={24} onChange={(e) => set(t.id, { name: e.target.value })} aria-label={`Name of tag ${i + 1}`} />
          <button className="btn small ghost" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${t.name} up`}>
            ↑
          </button>
          <button className="btn small ghost" onClick={() => move(i, 1)} disabled={i === tags.length - 1} aria-label={`Move ${t.name} down`}>
            ↓
          </button>
          <button
            className="btn small ghost"
            aria-label={`Delete ${t.name}`}
            onClick={() =>
              edit(
                (p) => ({
                  ...p,
                  tags: p.tags.filter((x) => x.id !== t.id),
                  seq: { ...p.seq, items: p.seq.items.map((it) => (it.kind === "clip" && it.clip.tags.includes(t.id) ? { kind: "clip", clip: { ...it.clip, tags: it.clip.tags.filter((x) => x !== t.id) } } : it)) },
                }),
                "Delete tag",
              )
            }
          >
            ✕
          </button>
        </div>
      ))}
      <div className="row wrap">
        <button
          className="btn small"
          disabled={tags.length >= MAX_TAGS}
          onClick={() => edit((p) => ({ ...p, tags: [...p.tags, { id: Math.max(0, ...p.tags.map((t) => t.id)) + 1, name: `Tag ${p.tags.length + 1}`, color: TAG_COLOURS[p.tags.length % TAG_COLOURS.length]! }] }), "Add tag")}
          data-testid="tag-add"
        >
          + Add tag
        </button>
        <button
          className="btn small ghost"
          onClick={() => {
            setCustom({ defaults: { ...custom().defaults, tags: tags.map((t) => ({ ...t })) } });
            toast("New projects will start with these tags.", "good");
          }}
          data-testid="tag-default"
        >
          Use these tags for new projects
        </button>
      </div>
      <p className="hint">
        Pick any tag&apos;s quick key; picking a key another tag has swaps the two. Tags you haven&apos;t given a key take 1–9 and Shift+1–9 in list order. Change the keys themselves in Keyboard.
      </p>
    </div>
  );
}

export function TagsLabelsSection() {
  const hasTags = useApp((s) => !!s.h);
  const labels = useCustom((s) => s.c.labels);
  const def = useCustom((s) => s.c.defaults.tags);
  const set = (l: Label, patch: { name?: string; color?: string }) => {
    const cur = { ...(custom().labels[l] ?? {}), ...patch };
    if (cur.name !== undefined && (!cur.name.trim() || cur.name === LABEL_DEFAULT[l].name)) delete cur.name;
    if (cur.color !== undefined && cur.color.toLowerCase() === LABEL_DEFAULT[l].color.toLowerCase()) delete cur.color;
    const next = { ...custom().labels };
    if (cur.name || cur.color) next[l] = cur;
    else delete next[l];
    setCustom({ labels: next });
  };
  return (
    <div className="settings-grid" data-testid="mk-tags">
      <div className="col">
        <SectionHead title="Tags" blurb="This project's tags. Any number; the first 18 have quick keys." onReset={def ? () => setCustom({ defaults: { ...custom().defaults, tags: null } }) : undefined} />
        {hasTags ? <TagEditor /> : <p className="dim">Open a project to edit its tags.</p>}
        {def ? <p className="hint">New projects start with your {def.length} tags. Reset puts back the app's own.</p> : null}
      </div>
      <div className="col">
        <SectionHead title="Labels" blurb="Rename or recolour the labels the analysis gives clips. Only how they look here changes: what they mean, and your exports, stay the same." onReset={() => resetSection("labels")} />
        {LABELS.map((l) => (
          <div key={l} className="row" data-testid={`mk-label-${l}`}>
            <input type="color" value={LABEL_INFO[l].color.toLowerCase()} onChange={(e) => set(l, { color: e.target.value })} aria-label={`Colour of ${LABEL_DEFAULT[l].name}`} />
            <input type="text" value={labels[l]?.name ?? ""} placeholder={LABEL_DEFAULT[l].name} maxLength={20} onChange={(e) => set(l, { name: e.target.value })} aria-label={`Name for ${LABEL_DEFAULT[l].name}`} />
            <span className="faint small">{LABEL_DEFAULT[l].name}</span>
            {(() => {
              const w = accentWarnings(LABEL_INFO[l].color).filter((x) => x.startsWith("Too dark"));
              return w.length ? <span className="chip bad">hard to see</span> : null;
            })()}
          </div>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Detection presets

const PRESET_KIND = "eclipse-slash-detection-preset";

export function DetectionSection() {
  const list = useCustom((s) => s.c.detection);
  const cur = useApp((s) => s.h?.present.settings);
  const layouts = useApp((s) => s.settings.obsLayouts);
  const setList = (detection: DetectionPreset[]) => setCustom({ detection });
  const add = (name: string, s: DetectionPreset["s"]) => {
    const d: DetectionPreset = { id: newId("d", list), name: freeName(name, list), s };
    setList([...list, d]);
    return d;
  };
  return (
    <div className="col" data-testid="mk-detection">
      <SectionHead
        title="Detection presets"
        blurb="Save the analysis settings that work for a game (Fortnite, Warzone, Valorant…) and switch with one click. A preset can also switch on by itself for an OBS layout."
        onReset={() => resetSection("detection")}
      />
      <div className="mk-list">
        {list.length ? null : <p className="faint">No presets yet.</p>}
        {list.map((d, i) => (
          <div key={d.id} className="mk-row" data-testid={`mk-det-${i}`}>
            <input type="text" value={d.name} maxLength={32} onChange={(e) => setList(list.map((x) => (x.id === d.id ? { ...x, name: e.target.value || x.name } : x)))} aria-label="Preset name" />
            <span className="faint small grow">
              {d.s.sensitivity} · join {d.s.mergeMs / 1000} s · tail {d.s.fightTailMs / 1000} s
            </span>
            <button
              className="btn small"
              disabled={!cur}
              onClick={() => void setSettings(withDetection(cur!, d), true).then(() => toast(`Using “${d.name}”. Clips you've decided on keep their labels; Undo puts the old ones back.`, "good"))}
              data-testid={`mk-det-use-${i}`}
            >
              Use in this project
            </button>
            <button className="btn small ghost" onClick={() => save("Export detection preset", `${d.name}.eclipse-preset`, "eclipse-preset", "Detection preset", JSON.stringify({ kind: PRESET_KIND, name: d.name, s: d.s }, null, 2), "Saved")}>
              Export…
            </button>
            <button className="btn small ghost" onClick={() => setList(list.filter((x) => x.id !== d.id))} aria-label={`Delete ${d.name}`}>
              ✕
            </button>
          </div>
        ))}
      </div>
      <div className="row wrap">
        {cur ? <NameForm label="Save this project's settings as a preset…" initial="Fortnite" onOk={(n) => toast(`Saved preset “${add(n, cur).name}”.`, "good")} testId="mk-det-save" /> : <span className="hint">Open a project to save its settings as a preset.</span>}
        <OpenFile
          label="Import…"
          accept=".eclipse-preset,.json"
          testId="mk-det-import"
          onText={(text) => {
            try {
              const o = JSON.parse(text);
              const d = o?.kind === PRESET_KIND ? detectionPreset({ id: "x", name: o.name, s: o.s }) : null;
              if (!d) throw new Error();
              toast(`Imported preset “${add(d.name, d.s).name}”.`, "good");
            } catch {
              toast("That file isn't an Eclipse Slash detection preset.", "bad");
            }
          }}
        />
      </div>
      <h3 className="sub">Switch on by itself for an OBS layout</h3>
      {!layouts || !Object.keys(layouts).length ? (
        <p className="faint">No saved OBS layouts yet. Save one from a recording's Tracks dialog (“Save this layout as…”).</p>
      ) : (
        Object.entries(layouts).map(([key, l]) => (
          <label key={key} className="setting" data-testid="mk-layout-preset">
            <span>
              {l.name} <span className="faint small">{describeKey(key)}</span>
            </span>
            <select
              value={l.detection && list.some((d) => d.id === l.detection) ? l.detection : ""}
              onChange={(e) => {
                const next = { ...l, ...(e.target.value ? { detection: e.target.value } : {}) };
                if (!e.target.value) delete next.detection;
                void saveSettings({ obsLayouts: { ...layouts, [key]: next } });
              }}
              aria-label={`Detection preset for ${l.name}`}
            >
              <option value="">No preset</option>
              {list.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <span />
          </label>
        ))
      )}
    </div>
  );
}

// ------------------------------------------------------------------ Callout: Clean up presets and your own words

export function CleanupPresetsSection() {
  const list = useCustom((s) => s.c.cleanup);
  const fillers = useCustom((s) => s.c.fillers);
  const saved = useCalloutSettings().cleanup;
  const [word, setWord] = useState("");
  return (
    <div className="col" data-testid="mk-cleanup">
      <SectionHead title="Clean up presets and your words" onReset={() => setCustom({ cleanup: DEFAULT_CUSTOM.cleanup, fillers: DEFAULT_CUSTOM.fillers })} />
      <div className="mk-list">
        {list.map((pr, i) => (
          <div key={pr.id} className="mk-row" data-testid={`mk-cu-${i}`}>
            <b className="grow">{pr.name}</b>
            <span className="faint small">
              pauses over {(pr.opts.pauseMs / 1000).toFixed(1)} s {pr.opts.pauseMode === "remove" ? "removed" : `→ ${(pr.opts.keepMs / 1000).toFixed(1)} s`}
            </span>
            <button className="btn small" onClick={() => (setCalloutSettings({ cleanup: { ...pr.opts, scope: { kind: "all" } } }), toast(`Clean up will start from “${pr.name}”.`, "good"))}>
              Make it the starting point
            </button>
            <button className="btn small ghost" onClick={() => setCustom({ cleanup: list.filter((x) => x.id !== pr.id) })} aria-label={`Delete ${pr.name}`}>
              ✕
            </button>
          </div>
        ))}
      </div>
      <NameForm
        label="Save the last Clean up choices as a preset…"
        initial={list.length ? `Preset ${list.length + 1}` : "Tight"}
        onOk={(n) => {
          setCustom({ cleanup: [...list, { id: newId("c", list), name: freeName(n, list), opts: cleanupOpts(saved ?? {}) }] });
          toast("Saved. Pick it in the Clean up sheet.", "good");
        }}
        testId="mk-cu-save"
      />
      <h4 className="sub">Your filler words</h4>
      <p className="hint">Single words Clean up offers to cut, as well as um and uh (a catchphrase, “bruh”…). They never cut inside a fight.</p>
      <div className="row wrap">
        {fillers.map((w) => (
          <span key={w} className="chip">
            {w}
            <button className="btn tiny ghost" onClick={() => setCustom({ fillers: fillers.filter((x) => x !== w) })} aria-label={`Remove ${w}`}>
              ✕
            </button>
          </span>
        ))}
      </div>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          const add = fillerList(word.split(/[\s,]+/));
          if (add.length) setCustom({ fillers: fillerList([...fillers, ...add]) });
          setWord("");
        }}
      >
        <input type="text" value={word} onChange={(e) => setWord(e.target.value)} placeholder="Add a word" maxLength={60} aria-label="Add a filler word" data-testid="mk-filler" />
        <button className="btn small" type="submit" data-testid="mk-filler-add">
          Add
        </button>
      </form>
    </div>
  );
}

// ------------------------------------------------------------------ Swipe review

export function SwipeSection() {
  const sw = useCustom((s) => s.c.swipe);
  const tags = useApp((s) => s.h?.present.tags);
  const captions = useCalloutSettings().captions;
  const set = (p: Partial<Custom["swipe"]>) => setCustom({ swipe: { ...custom().swipe, ...p } });
  return (
    <div className="col" data-testid="mk-swipe">
      <SectionHead title="Swipe review" onReset={() => resetSection("swipe")} />
      {DIRS.map((d) => (
        <label className="setting" key={d}>
          <span>
            {DIR_ARROW[d]} (swipe {DIR_NAME[d]}) does
          </span>
          <select
            value={String(sw.dirs[d])}
            onChange={(e) => {
              const v = e.target.value;
              const a: SwipeAct = v === "keep" || v === "cut" || v === "star" || v === "later" ? v : Number(v);
              const dirs = { ...sw.dirs, [d]: a };
              set({ dirs, ...(d === "up" && (a === "star" || typeof a === "number") ? { up: a } : {}) });
            }}
            data-testid={`mk-swipe-${d}`}
          >
            <option value="keep">Keep</option>
            <option value="cut">Cut</option>
            <option value="star">★ Star and keep</option>
            <option value="later">Later</option>
            {(tags ?? []).map((t) => (
              <option key={t.id} value={t.id}>
                Keep and tag “{t.name}”
              </option>
            ))}
            {typeof sw.dirs[d] === "number" && !tags?.some((t) => t.id === sw.dirs[d]) ? <option value={sw.dirs[d]}>Keep and tag (tag {sw.dirs[d]})</option> : null}
          </select>
          <span />
        </label>
      ))}
      {!DIRS.some((d) => sw.dirs[d] === "cut") ? (
        <p className="warnbox orange" data-testid="mk-swipe-nocut">
          No direction cuts clips, so Swipe review can only keep them. Enter still does the suggestion, including cuts.
        </p>
      ) : null}
      {!DIRS.some((d) => sw.dirs[d] !== "cut" && sw.dirs[d] !== "later") ? (
        <p className="warnbox orange" data-testid="mk-swipe-nokeep">
          No direction keeps clips. Enter still keeps a clip when that&apos;s the suggestion.
        </p>
      ) : null}
      <label className="setting">
        <span>Card size</span>
        <select value={sw.card} onChange={(e) => set({ card: e.target.value as Custom["swipe"]["card"] })} data-testid="mk-swipe-card">
          <option value="s">Small</option>
          <option value="m">Medium</option>
          <option value="l">Large</option>
        </select>
        <span />
      </label>
      <label className="setting">
        <span>Playback speed to start at</span>
        <select value={sw.speed} onChange={(e) => set({ speed: Number(e.target.value) })} data-testid="mk-swipe-speed">
          {SPEEDS.map((x) => (
            <option key={x} value={x}>
              ×{x}
            </option>
          ))}
        </select>
        <span />
      </label>
      <label className="setting">
        <span>Deck to open with</span>
        <select value={sw.deck} onChange={(e) => set({ deck: e.target.value as Custom["swipe"]["deck"] })} data-testid="mk-swipe-deck">
          {FILTERS.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
        <span />
      </label>
      <label className="setting">
        <span>Order</span>
        <select value={sw.order} onChange={(e) => set({ order: e.target.value as Custom["swipe"]["order"] })} data-testid="mk-swipe-order">
          <option value="timeline">Timeline order</option>
          <option value="longest">Longest first</option>
          <option value="shortest">Shortest first</option>
        </select>
        <span />
      </label>
      <label className="setting check">
        <input type="checkbox" checked={captions} onChange={(e) => setCalloutSettings({ captions: e.target.checked })} />
        <span>Show the words said on each card (Callout)</span>
      </label>
      <p className="hint">← cut, → keep and ↓ later stay as they are. Fights still bounce off the first ← whatever ↑ does.</p>
    </div>
  );
}

// ------------------------------------------------------------------ Tracks

export function TracksSection() {
  const tr = useCustom((s) => s.c.tracks);
  const templates = useCustom((s) => s.c.templates);
  const p = useApp((s) => s.h?.present);
  const layouts = useApp((s) => s.settings.obsLayouts);
  const set = (x: Partial<Custom["tracks"]>) => setCustom({ tracks: { ...custom().tracks, ...x } });
  const free = p?.tracks?.filter((t) => t.kind === "free").length ?? 0;
  return (
    <div className="settings-grid" data-testid="mk-tracks">
      <div className="col">
        <SectionHead title="Tracks" onReset={() => setCustom({ tracks: DEFAULT_CUSTOM.tracks })} />
        <label className="setting">
          <span>Every new project starts with</span>
          <select value={tr.template ?? ""} onChange={(e) => set({ template: e.target.value || null })} data-testid="mk-default-template">
            <option value="">No extra tracks</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <span />
        </label>
        <label className="setting check">
          <input type="checkbox" checked={tr.syncLock} onChange={(e) => set({ syncLock: e.target.checked })} data-testid="mk-synclock" />
          <span>Sync lock on for new music, SFX and voiceover tracks</span>
        </label>
        <h4 className="sub">Colour of new recording tracks</h4>
        {ROLES.map((r) => (
          <label key={r} className="setting">
            <span>{ROLE_NAME[r]}</span>
            <input type="color" value={(tr.roleColours[r] ?? ROLE_COLOURS[r]).toLowerCase()} onChange={(e) => set({ roleColours: { ...tr.roleColours, [r]: e.target.value } })} aria-label={`Colour for ${ROLE_NAME[r]} tracks`} />
            <span />
          </label>
        ))}
        <p className="hint">Tracks already on a timeline keep their colours.</p>
      </div>
      <div className="col">
        <h3 className="sub">Track templates</h3>
        <p className="dim">Your own tracks (music, SFX, voiceover…) with their names, colours, order, volume and sync lock, ready for any project.</p>
        <div className="mk-list">
          {templates.length ? null : <p className="faint">No templates yet.</p>}
          {templates.map((t, i) => (
            <div key={t.id} className="mk-row" data-testid={`mk-tpl-${i}`}>
              <b className="grow">{t.name}</b>
              <span className="mk-dots">
                {t.tracks.map((x) => (
                  <span key={x.name} className="mk-dot" style={{ background: x.colour }} title={x.name} />
                ))}
              </span>
              <span className="faint small">{t.tracks.map((x) => x.name).join(", ") || "no tracks"}</span>
              <button
                className="btn small"
                disabled={!p}
                onClick={() => {
                  edit((q) => applyTemplate(q, t), `Add tracks from “${t.name}”`);
                  toast(`Added the tracks from “${t.name}” (any already here were left alone).`, "good");
                }}
                data-testid={`mk-tpl-add-${i}`}
              >
                Add to this project
              </button>
              <button className="btn small ghost" onClick={() => setCustom({ templates: templates.filter((x) => x.id !== t.id), tracks: { ...tr, template: tr.template === t.id ? null : tr.template } })} aria-label={`Delete ${t.name}`}>
                ✕
              </button>
            </div>
          ))}
        </div>
        {p ? (
          free ? (
            <NameForm label="Save this project's track setup as a template…" initial="My tracks" onOk={(n) => (setCustom({ templates: [...templates, templateFrom(p, newId("t", templates), freeName(n, templates))] }), toast("Template saved.", "good"))} testId="mk-tpl-save" />
          ) : (
            <p className="hint">Add a music, SFX or voiceover track to this project to save it as a template.</p>
          )
        ) : (
          <p className="hint">Open a project to save its tracks as a template.</p>
        )}
        <p className="hint">Swatches: {TRACK_SWATCHES.length} ready colours in each track's right-click menu.</p>
      </div>
      <ObsLayouts layouts={layouts} />
    </div>
  );
}

/** 2.4: saved OBS layouts, managed here as well as in a recording's Tracks dialog. */
function ObsLayouts({ layouts }: { layouts: Record<string, ObsLayout> | undefined }) {
  const legacy = useApp((s) => s.settings.layouts);
  const [confirm, setConfirm] = useState<string | null>(null);
  const entries = Object.entries(layouts ?? {});
  const older = Object.keys(legacy ?? {}).filter((k) => !layouts?.[k]);
  const save = (key: string, patch: Parameters<typeof updateLayout>[2]) => void saveSettings({ obsLayouts: updateLayout({ obsLayouts: layouts }, key, patch) });
  const forget = (key: string) => {
    void saveSettings(removeLayout({ obsLayouts: layouts, layouts: legacy }, key));
    setConfirm(null);
    toast("Layout forgotten. The next recording with these tracks will be guessed afresh.", "good");
  };
  return (
    <div className="col span-all" data-testid="mk-obs-layouts">
      <h3 className="sub">OBS layouts</h3>
      <p className="dim">
        What each of your OBS audio tracks is, whether it comes in, and its timeline name. A recording with the same tracks gets its layout automatically. Changes apply to recordings you add from now on; recordings already in a project keep theirs (change those in their Tracks dialog).
      </p>
      {entries.length ? null : <p className="faint">No saved OBS layouts yet. Save one from a recording&apos;s Tracks dialog (“Save this layout as…”).</p>}
      {entries.map(([key, l], i) => {
        const obs = keyTracks(key);
        const noFights = !l.roles.some((r, j) => (r === "game" || r === "mix") && l.include[j] !== false);
        return (
          <details key={key} className="mk-preset" data-testid={`mk-layout-${i}`}>
            <summary>
              <b>{l.name}</b>
              <span className="faint small">{describeKey(key)}</span>
              <span className="faint small">{l.include.filter((x) => x !== false).length} of {obs.length} come in</span>
            </summary>
            <label className="setting">
              <span>Name</span>
              <input type="text" defaultValue={l.name} maxLength={40} onBlur={(e) => e.target.value.trim() !== l.name && save(key, { name: e.target.value })} aria-label="Layout name" data-testid={`mk-layout-name-${i}`} />
              <span />
            </label>
            <div className="table-wrap">
              <table className="mk-table">
                <thead>
                  <tr>
                    <th>OBS track</th>
                    <th>What it is</th>
                    <th>Comes in</th>
                    <th>Timeline name</th>
                  </tr>
                </thead>
                <tbody>
                  {obs.map((t, j) => (
                    <tr key={j} data-testid={`mk-layout-${i}-track-${j}`}>
                      <td>
                        {j + 1}. {t || <span className="faint">untitled</span>}
                      </td>
                      <td>
                        <select value={l.roles[j] === "ignore" || !l.roles[j] ? "other" : l.roles[j]} onChange={(e) => save(key, { roles: obs.map((_, k) => (k === j ? (e.target.value as Role) : (l.roles[k] ?? "other"))) })} aria-label={`What track ${j + 1} is`} data-testid={`mk-layout-${i}-role-${j}`}>
                          {ROLES.map((r) => (
                            <option key={r} value={r}>
                              {ROLE_NAME[r]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <input type="checkbox" checked={l.include[j] !== false} onChange={(e) => save(key, { include: obs.map((_, k) => (k === j ? e.target.checked : l.include[k] !== false)) })} aria-label={`Track ${j + 1} comes in`} data-testid={`mk-layout-${i}-in-${j}`} />
                      </td>
                      <td>
                        <input type="text" defaultValue={l.names[j] ?? ""} maxLength={32} onBlur={(e) => e.target.value !== (l.names[j] ?? "") && save(key, { names: obs.map((_, k) => (k === j ? e.target.value.trim() || `Track ${j + 1}` : (l.names[k] ?? `Track ${k + 1}`))) })} aria-label={`Timeline name for track ${j + 1}`} data-testid={`mk-layout-${i}-name-${j}`} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {noFights ? <p className="warnbox orange">No Game or Mix track comes in, so fights can&apos;t be found in recordings with this layout.</p> : null}
            <div className="row">
              {confirm === key ? (
                <>
                  <span>Forget “{l.name}”?</span>
                  <button className="btn small danger" onClick={() => forget(key)} data-testid={`mk-layout-forget-ok-${i}`}>
                    Forget it
                  </button>
                  <button className="btn small ghost" onClick={() => setConfirm(null)}>
                    Keep it
                  </button>
                </>
              ) : (
                <button className="btn small ghost" onClick={() => setConfirm(key)} data-testid={`mk-layout-forget-${i}`}>
                  Forget this layout…
                </button>
              )}
            </div>
          </details>
        );
      })}
      {older.length ? (
        <div className="mk-list">
          <p className="dim">Remembered by an older version (roles only):</p>
          {older.map((k) => (
            <div key={k} className="mk-row" data-testid="mk-layout-older">
              <span className="grow">{describeKey(k)}</span>
              <span className="faint small">{(legacy?.[k] ?? []).map((r) => ROLE_NAME[r]).join(", ")}</span>
              <button className="btn small ghost" onClick={() => forget(k)} aria-label={`Forget ${describeKey(k)}`}>
                ✕
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------ Export presets

function PresetEditor({ pr, isDefault, onChange, onDelete, onDefault, i }: { pr: ExportPreset; isDefault: boolean; onChange: (p: ExportPreset) => void; onDelete: () => void; onDefault: () => void; i: number }) {
  const name = useApp((s) => s.h?.present.name ?? "Untitled");
  return (
    <details className="mk-preset" data-testid={`mk-ex-${i}`} open={i === 0}>
      <summary>
        <b>{pr.name}</b>
        {isDefault ? <span className="chip ok">Ctrl+Shift+E</span> : null}
        <span className="faint small">{EXTRA_FILES.filter((f) => pr.files[f.id]).map((f) => f.name).join(" · ") || "no files"}</span>
      </summary>
      <label className="setting">
        <span>Name</span>
        <input type="text" value={pr.name} maxLength={32} onChange={(e) => onChange({ ...pr, name: e.target.value || pr.name })} aria-label="Preset name" />
        <span />
      </label>
      <label className="setting">
        <span>File name</span>
        <input type="text" value={pr.pattern} maxLength={80} onChange={(e) => onChange({ ...pr, pattern: safePattern(e.target.value) || "{project}" })} aria-label="File name pattern" data-testid={`mk-ex-pattern-${i}`} />
        <span />
      </label>
      <p className="hint">
        {"{project} {date} {time} {preset}"} → <span className="mono">{exportName(pr, name)}.xml</span>
      </p>
      <div className="setting">
        <span>Folder</span>
        <span className="mono ellipsis" title={pr.folder ?? ""}>
          {pr.folder ?? "Ask each time"}
        </span>
        <span className="row">
          <button className="btn small" onClick={() => void backend.pickFolder().then((f) => f && onChange({ ...pr, folder: f }))}>
            Choose…
          </button>
          {pr.folder ? (
            <button className="btn small ghost" onClick={() => onChange({ ...pr, folder: null })}>
              Ask
            </button>
          ) : null}
        </span>
      </div>
      <div className="row wrap">
        {EXTRA_FILES.map((f) => (
          <label key={f.id} className={`chip toggle ${pr.files[f.id] ? "on" : ""}`}>
            <input type="checkbox" checked={pr.files[f.id]} onChange={(e) => onChange({ ...pr, files: { ...pr.files, [f.id]: e.target.checked } })} data-testid={`mk-ex-${i}-${f.id}`} />
            {f.name}
          </label>
        ))}
      </div>
      <label className="setting">
        <span>Stereo tracks as</span>
        <select value={pr.stereo} onChange={(e) => onChange({ ...pr, stereo: e.target.value as "stereo" | "mono" })}>
          <option value="stereo">Stereo clips</option>
          <option value="mono">Two mono clips</option>
        </select>
        <span />
      </label>
      <label className="setting check">
        <input type="checkbox" checked={pr.skipEmpty} onChange={(e) => onChange({ ...pr, skipEmpty: e.target.checked })} />
        <span>Skip empty tracks</span>
      </label>
      <label className="setting">
        <span>Leave out tracks named</span>
        <input type="text" value={pr.off.join(", ")} onChange={(e) => onChange({ ...pr, off: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })} placeholder="e.g. Party, Mix" aria-label="Tracks to leave out" />
        <span />
      </label>
      <label className="setting">
        <span>Quick render quality</span>
        <select value={pr.height} onChange={(e) => onChange({ ...pr, height: Number(e.target.value) })}>
          <option value={480}>480p (small)</option>
          <option value={720}>720p</option>
          <option value={1080}>1080p</option>
        </select>
        <span />
      </label>
      <div className="row">
        <button className="btn small" disabled={isDefault} onClick={onDefault} data-testid={`mk-ex-default-${i}`}>
          {isDefault ? "Default (Ctrl+Shift+E)" : "Make default"}
        </button>
        <span className="grow" />
        <button className="btn small ghost danger" onClick={onDelete}>
          Delete preset
        </button>
      </div>
    </details>
  );
}

export function ExportPresetsSection() {
  const list = useCustom((s) => s.c.exports);
  const def = useCustom((s) => s.c.defaultExport);
  const effective = def ?? list[0]?.id ?? null;
  const put = (exports: ExportPreset[], defaultExport = custom().defaultExport) => setCustom({ exports, defaultExport: defaultExport && exports.some((e) => e.id === defaultExport) ? defaultExport : null });
  return (
    <div className="col" data-testid="mk-exports">
      <SectionHead
        title="Export presets"
        blurb="Named sets of export choices: which files, how they're named, where they go. Run one from the Export dialog, or the default with Ctrl+Shift+E. A file that's already there is never replaced."
        onReset={() => setCustom({ exports: [], defaultExport: null })}
      >
        <button className="btn small primary" onClick={() => put([...list, blankPreset(list)])} data-testid="mk-ex-new">
          + New preset
        </button>
      </SectionHead>
      {list.length ? null : <p className="faint">No export presets yet. Make one here, or save the choices in the Export dialog as a preset.</p>}
      {list.map((pr, i) => (
        <PresetEditor
          key={pr.id}
          i={i}
          pr={pr}
          isDefault={effective === pr.id}
          onChange={(np) => put(list.map((x) => (x.id === pr.id ? np : x)))}
          onDelete={() => put(list.filter((x) => x.id !== pr.id))}
          onDefault={() => put(list, pr.id)}
        />
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ Defaults

export function DefaultsSection() {
  const d = useCustom((s) => s.c.defaults);
  const auto = useCalloutSettings().auto;
  const set = (x: Partial<Custom["defaults"]>) => setCustom({ defaults: { ...custom().defaults, ...x } });
  return (
    <div className="col" data-testid="mk-defaults">
      <SectionHead title="Defaults" onReset={() => setCustom({ defaults: { ...DEFAULT_CUSTOM.defaults, tags: custom().defaults.tags } })} />
      <label className="setting">
        <span>Autosave after the last change</span>
        <select value={d.autosaveSec} onChange={(e) => set({ autosaveSec: Number(e.target.value) })} data-testid="mk-autosave">
          {AUTOSAVE_CHOICES.map((s) => (
            <option key={s} value={s}>
              {s === 1 ? "1 second" : s === 60 ? "1 minute" : `${s} seconds`}
            </option>
          ))}
        </select>
        <span />
      </label>
      <label className="setting">
        <span>Backups kept per project</span>
        <input type="range" min={3} max={100} step={1} value={d.backups} onChange={(e) => set({ backups: Number(e.target.value) })} aria-label="Backups kept per project" />
        <span className="mono val">{d.backups}</span>
      </label>
      <label className="setting">
        <span>Target length for new projects</span>
        <input type="range" min={3} max={30} step={0.5} value={d.targetMin} onChange={(e) => set({ targetMin: Number(e.target.value) })} aria-label="Target length for new projects" />
        <span className="mono val">{d.targetMin} min</span>
      </label>
      <label className="setting check">
        <input type="checkbox" checked={auto} onChange={(e) => setCalloutSettings({ auto: e.target.checked })} />
        <span>Write down the words of every recording automatically (Callout)</span>
      </label>
      <label className="setting check">
        <input type="checkbox" checked={d.autoAnalyse} onChange={(e) => set({ autoAnalyse: e.target.checked })} data-testid="mk-auto-analyse" />
        <span>Analyse recordings as soon as they're added</span>
      </label>
      <p className="hint">
        {d.autoAnalyse
          ? "Analysing is what makes the clips. You can pause it any time from Jobs."
          : "New recordings get a playable copy only. Press Analyse on a recording in the bin (or Analyse all) when you want its clips."}{" "}
        The cache limit and the cache folder are in Storage.
      </p>
    </div>
  );
}

// ------------------------------------------------------------------ Backup & move

export function BackupSection() {
  const info = useApp((s) => s.info);
  const [file, setFile] = useState<SettingsFile | null>(null);
  const [pick, setPick] = useState<SectionId[]>([]);
  return (
    <div className="col" data-testid="mk-backup">
      <SectionHead title="Backup & move" blurb="Every setting in one file: keep it safe, or open it on another PC. Your projects, recordings and sounds aren't in it." />
      <div className="row wrap">
        <button
          className="btn primary"
          onClick={() => save("Export all settings", `Eclipse Slash settings.${SETTINGS_EXT}`, SETTINGS_EXT, "Eclipse Slash settings", exportSettings(useApp.getState().settings, info?.version ?? "?"), "Saved your settings to")}
          data-testid="mk-settings-export"
        >
          Export all settings…
        </button>
        <OpenFile
          label="Import settings…"
          accept={`.${SETTINGS_EXT},.json`}
          testId="mk-settings-import"
          onText={(t) => {
            try {
              const f = readSettingsFile(t);
              setFile(f);
              setPick(f.sections);
            } catch (e) {
              toast(e instanceof SettingsFileError ? e.message : "Couldn't read that file.", "bad");
            }
          }}
        />
      </div>
      {file ? (
        <div className="mk-import" data-testid="mk-import">
          <p>
            Settings from Eclipse Slash {file.app}
            {file.savedAt ? `, saved ${new Date(file.savedAt).toLocaleDateString()}` : ""}. Choose what to bring in: the rest stays as it is.
          </p>
          {SECTIONS.filter((s) => file.sections.includes(s.id)).map((s) => (
            <label key={s.id} className="setting check">
              <input type="checkbox" checked={pick.includes(s.id)} onChange={(e) => setPick((x) => (e.target.checked ? [...x, s.id] : x.filter((y) => y !== s.id)))} data-testid={`mk-import-${s.id}`} />
              <span>{s.name}</span>
            </label>
          ))}
          <div className="row">
            <button
              className="btn primary"
              disabled={!pick.length}
              onClick={() => {
                const next = importSettings(useApp.getState().settings, file, pick);
                useApp.setState({ settings: next, ...(next.keymap ? { keymap: { ...useApp.getState().keymap, ...next.keymap } } : {}) });
                if (pick.includes("look")) setPrefs({ uiScale: next.uiScale ?? 1, reduceMotion: next.reduceMotion ?? false, sfx: next.sfx ?? true, sfxVolume: next.sfxVolume ?? 0.6, swipeHints: next.swipeHints ?? true });
                void saveSettings(next);
                setFile(null);
                toast(`Brought in ${pick.length} section${pick.length === 1 ? "" : "s"}.`, "good");
              }}
              data-testid="mk-import-go"
            >
              Import the ticked sections
            </button>
            <button className="btn ghost" onClick={() => setFile(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      <p className="hint">Not included: the recent projects list, and the music folder (it's a place on this PC; choose it again on the other one).</p>
    </div>
  );
}
