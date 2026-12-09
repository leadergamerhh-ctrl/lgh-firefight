/**
 * The bin: Recordings (with status chips, track roles, relink, subclips), Selects ★, the Cut pile, and Hayden's own
 * bins. Clip lists filter by label, tag and note text, can group by tag, and a whole bin can be sent to the timeline.
 */
import { useMemo, useState } from "react";
import { LABEL_INFO, LABELS, type Label } from "../core/types";
import { f2ms, hms, layout, ms2f, type Clip, type Project, type Subclip } from "../edit/model";
import * as ops from "../edit/ops";
import { chips, edit, openDialog, toast, useApp, importDialog, doUndo } from "../state/store";
import { scrollIntoView } from "./commands";
import * as engine from "./playback/engine";

export function Bin() {
  const h = useApp((s) => s.h);
  const tab = useApp((s) => s.binTab);
  const p = h?.present;
  if (!p) return null;
  const bins = p.bins;
  return (
    <div className="panel panel-bin" data-panel="bin" onPointerEnter={() => useApp.setState({ hoverPanel: "bin" })}>
      <div className="panel-head">
        <h2>Bin</h2>
        <span className="grow" />
        <button className="btn small" onClick={() => void importDialog()} title="Add recordings (Ctrl+I)" data-testid="add-recordings">
          + Add
        </button>
        <button className="btn small ghost" onClick={() => openDialog({ kind: "confirm", title: "New bin", body: "Make a new bin for your own groups of clips?", ok: "Make bin", run: () => newBin() })} title="New bin (Ctrl+B)" aria-label="New bin">
          ＋▣
        </button>
      </div>
      <div className="tabs" role="tablist">
        {bins.map((b) => (
          <button
            key={b.id}
            role="tab"
            aria-selected={tab === b.id}
            className={`tab ${tab === b.id ? "on" : ""}`}
            onClick={() => useApp.setState({ binTab: b.id })}
            onDoubleClick={() => b.kind === "custom" && openDialog({ kind: "rename", what: "bin", id: b.id, value: b.name })}
            data-testid={`bin-tab-${b.kind}`}
          >
            {b.name}
            {b.kind === "cutpile" && p.cutPile.length ? <span className="count">{p.cutPile.length}</span> : null}
            {b.kind === "selects" ? <span className="count">{selects(p).length || ""}</span> : null}
          </button>
        ))}
      </div>
      <div className="panel-body">
        {tab === "recordings" ? <Recordings p={p} /> : tab === "cutpile" ? <CutPile p={p} /> : <ClipBin p={p} binId={tab} />}
      </div>
    </div>
  );
}

function newBin() {
  const id = `bin${Date.now().toString(36)}`;
  edit((p) => ({ ...p, bins: [...p.bins, { id, name: `Bin ${p.bins.filter((b) => b.kind === "custom").length + 1}`, kind: "custom", items: [] }] }), "New bin");
  useApp.setState({ binTab: id });
}

const selects = (p: Project) => ops.allClips(p).filter((c) => c.starred || c.tags.includes(1));

// ------------------------------------------------------------------ Recordings

function Recordings({ p }: { p: Project }) {
  const media = useApp((s) => s.media);
  useApp((s) => s.jobs);
  const reading = Object.entries(media).filter(([k, v]) => k.startsWith("reading:") && v.reading);
  if (!p.media.length && !reading.length)
    return (
      <div className="empty" data-testid="bin-empty">
        <div className="empty-art" aria-hidden>
          <svg viewBox="0 0 120 80" width="120" height="80">
            <rect x="8" y="14" width="104" height="58" rx="6" fill="none" stroke="#3a3a48" strokeWidth="2" strokeDasharray="6 5" />
            <path d="M60 30v26M47 43h26" stroke="#ff5a1f" strokeWidth="3" strokeLinecap="round" />
          </svg>
        </div>
        <h3>Drop your recordings here</h3>
        <p>MKV or MP4 straight from OBS. Firefight reads them where they are and never changes, moves or deletes them.</p>
        <button className="btn primary" onClick={() => void importDialog()}>
          Add recordings… <kbd>Ctrl+I</kbd>
        </button>
      </div>
    );
  return (
    <div className="list">
      {reading.map(([k]) => (
        <div key={k} className="rec">
          <div className="rec-name">{k.slice(8).split(/[\\/]/).pop()}</div>
          <div className="row">
            <span className="chip busy">READING</span>
          </div>
        </div>
      ))}
      {p.media.map((m) => {
        const rt = media[m.key];
        const cs = chips(m.key);
        const offline = rt?.view?.offline;
        const subs = p.subclips.filter((s) => s.mediaKey === m.key);
        return (
          <div key={m.key} className={`rec ${offline ? "offline" : ""}`} data-testid="recording">
            <div className="row">
              <div className="rec-name ellipsis" title={m.path}>
                {m.name}
              </div>
              <span className="grow" />
              <span className="faint mono">{hms(m.durationMs)}</span>
            </div>
            <div className="row wrap" data-testid="chips">
              {cs.map((c) => (
                <span key={c.text} className={`chip ${c.tone}`}>
                  {c.pct !== undefined ? <span className="fill" style={{ width: `${Math.round(c.pct * 100)}%` }} /> : null}
                  <span>{c.text}</span>
                </span>
              ))}
            </div>
            <div className="faint small-text">
              {m.width}×{m.height} · {(m.fps[0] / m.fps[1]).toFixed(m.fps[1] === 1 ? 0 : 2)} fps · {m.tracks.length} audio track{m.tracks.length === 1 ? "" : "s"} · {m.roles.map((r) => r[0]!.toUpperCase() + r.slice(1)).join(" / ")}
            </div>
            <div className="row wrap">
              {offline ? (
                <button className="btn small danger" onClick={() => openDialog({ kind: "relink", key: m.key })}>
                  Relink…
                </button>
              ) : null}
              <button className="btn small" onClick={() => openDialog({ kind: "tracks", keys: [m.key] })}>
                Tracks…
              </button>
              <button className="btn small" onClick={() => useApp.setState({ source: { key: m.key, inF: null, outF: null, frame: 0 }, monitor: "source" })}>
                Open in Source
              </button>
              <button className="btn small ghost" onClick={() => openDialog({ kind: "calibrate", key: m.key })} disabled={!rt?.safety} title="Teach Firefight what a fight and a quiet moment sound like in this recording">
                Calibrate…
              </button>
            </div>
            {subs.length ? (
              <div className="subclips">
                {subs.map((s) => (
                  <SubclipRow key={s.id} s={s} p={p} />
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function SubclipRow({ s, p }: { s: Subclip; p: Project }) {
  const m = p.media.find((x) => x.key === s.mediaKey);
  return (
    <div className="clip-row" onDoubleClick={() => useApp.setState({ source: { key: s.mediaKey, inF: s.inF, outF: s.outF, frame: s.inF }, monitor: "source" })} title="Double-click to open in the Source monitor">
      <span className="glyph">✂</span>
      <span className="ellipsis grow">{s.name}</span>
      <span className="faint mono">{m ? hms(f2ms(s.outF - s.inF, m.fps)) : ""}</span>
    </div>
  );
}

// ------------------------------------------------------------------ Cut pile

function CutPile({ p }: { p: Project }) {
  const [only, setOnly] = useState<"all" | "auto" | "mine">("all");
  const list = [...p.cutPile].reverse().filter((e) => (only === "auto" ? e.auto : only === "mine" ? !e.auto : true));
  if (!p.cutPile.length)
    return (
      <div className="empty">
        <h3>The Cut pile is empty</h3>
        <p>Everything you (or Auto rough cut) remove lands here, not in the bin. Nothing is ever lost: restore any clip with one click.</p>
      </div>
    );
  const total = p.cutPile.reduce((s, e) => s + clipMs(p, e.clip), 0);
  return (
    <div className="list">
      <div className="row list-head">
        <span className="dim">
          {p.cutPile.length} clip{p.cutPile.length === 1 ? "" : "s"} · {hms(total)}
        </span>
        <span className="grow" />
        <select value={only} onChange={(e) => setOnly(e.target.value as typeof only)} aria-label="Show">
          <option value="all">All</option>
          <option value="auto">AUTO only</option>
          <option value="mine">Mine only</option>
        </select>
      </div>
      {list.map((e) => (
        <div key={e.clip.id} className="clip-row" data-testid="cut-pile-item">
          <LabelDot label={e.clip.label} />
          <span className="ellipsis grow">
            {LABEL_INFO[e.clip.label].name}
            {e.auto ? (
              <span className="chip auto" style={{ marginLeft: 6 }}>
                AUTO
              </span>
            ) : null}
          </span>
          <span className="faint mono">{hms(clipMs(p, e.clip))}</span>
          <button
            className="btn small"
            onClick={() => {
              edit((q) => ops.restore(q, e.clip.id), "Restore clip");
              toast("Restored to the timeline.", "good", [{ label: "Undo", run: doUndo }]);
            }}
          >
            Restore
          </button>
        </div>
      ))}
    </div>
  );
}

const clipMs = (p: Project, c: Clip) => {
  const m = p.media.find((x) => x.key === c.mediaKey);
  return m ? f2ms(c.outF - c.inF, m.fps) : 0;
};

function LabelDot({ label }: { label: Label }) {
  return <span className="tag-dot" style={{ background: LABEL_INFO[label].color, width: 10, height: 10, borderRadius: 3 }} title={LABEL_INFO[label].name} />;
}

// ------------------------------------------------------------------ Selects and Hayden's bins

function ClipBin({ p, binId }: { p: Project; binId: string }) {
  const bin = p.bins.find((b) => b.id === binId);
  const sel = useApp((s) => s.sel);
  const [labels, setLabels] = useState<Set<Label>>(new Set());
  const [tag, setTag] = useState<number | null>(null);
  const [q, setQ] = useState("");
  const [group, setGroup] = useState(false);
  const all = useMemo(() => {
    if (!bin) return [] as Clip[];
    if (bin.kind === "selects") return selects(p);
    const ids = new Set(bin.items);
    const fromTimeline = ops.allClips(p).filter((c) => ids.has(c.id));
    const fromSubs: Clip[] = p.subclips.filter((s) => ids.has(s.id)).map((s) => ({ id: s.id, mediaKey: s.mediaKey, segId: null, label: "UNSURE", reaction: false, inF: s.inF, outF: s.outF, tags: s.tags, note: s.note || s.name, touched: true, locked: false, auto: false, rejected: false, starred: false, later: false }));
    return [...fromTimeline, ...fromSubs];
  }, [bin, p]);
  if (!bin) return null;
  const shown = all.filter((c) => (!labels.size || labels.has(c.label)) && (tag === null || c.tags.includes(tag)) && (!q || c.note.toLowerCase().includes(q.toLowerCase()) || LABEL_INFO[c.label].name.toLowerCase().includes(q.toLowerCase())));
  const L = layout(p);
  const startOf = (id: string) => L.find((x) => x.item.kind === "clip" && x.item.clip.id === id)?.start;
  const open = (c: Clip) => {
    const f = startOf(c.id);
    if (f !== undefined) {
      useApp.setState({ sel: [c.id], monitor: "program" });
      engine.stop();
      void engine.seek(f);
      scrollIntoView(f);
    } else useApp.setState({ source: { key: c.mediaKey, inF: c.inF, outF: c.outF, frame: c.inF }, monitor: "source" });
  };
  const row = (c: Clip) => {
    const m = p.media.find((x) => x.key === c.mediaKey);
    return (
      <div key={c.id} className={`clip-row ${sel.includes(c.id) ? "on" : ""}`} onClick={() => open(c)} data-testid="bin-clip">
        <LabelDot label={c.label} />
        <span className="ellipsis grow">
          {c.starred ? <span style={{ color: "var(--gold)" }}>★ </span> : null}
          {c.note || `${LABEL_INFO[c.label].name} · ${m?.name ?? ""}`}
        </span>
        {c.tags.map((t) => {
          const d = p.tags.find((x) => x.id === t);
          return d ? <span key={t} className="tag-dot" style={{ background: d.color }} title={d.name} /> : null;
        })}
        <span className="faint mono">{m ? hms(f2ms(c.outF - c.inF, m.fps)) : ""}</span>
        {bin.kind === "custom" ? (
          <button
            className="btn small ghost"
            aria-label="Remove from bin"
            title="Remove from this bin (the clip stays on the timeline)"
            onClick={(e) => {
              e.stopPropagation();
              edit((q2) => ({ ...q2, bins: q2.bins.map((b) => (b.id === bin.id ? { ...b, items: b.items.filter((i) => i !== c.id) } : b)) }), "Removed from bin");
            }}
          >
            ✕
          </button>
        ) : null}
      </div>
    );
  };
  const groups = group
    ? [...p.tags.map((t) => ({ name: t.name, color: t.color, items: shown.filter((c) => c.tags.includes(t.id)) })), { name: "No tag", color: "#3a3a48", items: shown.filter((c) => !c.tags.length) }].filter((g) => g.items.length)
    : [{ name: "", color: "", items: shown }];
  return (
    <div className="list">
      <div className="filters">
        <input type="search" placeholder="Search notes…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search notes" />
        <div className="row wrap">
          {LABELS.map((l) => (
            <button
              key={l}
              className={`chip-btn ${labels.has(l) ? "on" : ""}`}
              style={{ ["--c" as string]: LABEL_INFO[l].color }}
              onClick={() => {
                const n = new Set(labels);
                if (n.has(l)) n.delete(l);
                else n.add(l);
                setLabels(n);
              }}
              aria-pressed={labels.has(l)}
            >
              {LABEL_INFO[l].glyph} {LABEL_INFO[l].name}
            </button>
          ))}
        </div>
        <div className="row wrap">
          <select value={tag ?? ""} onChange={(e) => setTag(e.target.value ? Number(e.target.value) : null)} aria-label="Filter by tag">
            <option value="">Any tag</option>
            {p.tags.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <label className="row">
            <input type="checkbox" checked={group} onChange={(e) => setGroup(e.target.checked)} /> Group by tag
          </label>
          <span className="grow" />
          <button
            className="btn small"
            disabled={!shown.length}
            onClick={() => {
              edit((q2) => ops.appendClips(q2, shown), "Send bin to timeline");
              toast(`Sent ${shown.length} clip${shown.length === 1 ? "" : "s"} to the end of the timeline.`, "good", [{ label: "Undo", run: doUndo }]);
            }}
            title="Copies these clips to the end of the timeline"
          >
            Send to timeline
          </button>
        </div>
      </div>
      {!all.length ? (
        <div className="empty">
          <h3>{bin.kind === "selects" ? "No selects yet" : "This bin is empty"}</h3>
          <p>{bin.kind === "selects" ? "Star a clip (swipe up in Swipe review, or right-click → Star) or give it the ★ Select tag (key 1) and it shows up here." : "Select clips on the timeline and use “Add to bin” in the Inspector, or make a subclip in the Source monitor."}</p>
        </div>
      ) : null}
      {groups.map((g) => (
        <div key={g.name || "all"}>
          {g.name ? (
            <div className="group-head">
              <span className="tag-dot" style={{ background: g.color }} /> {g.name} <span className="faint">{g.items.length}</span>
            </div>
          ) : null}
          {g.items.map(row)}
        </div>
      ))}
    </div>
  );
}

/** Makes a subclip from the Source monitor's in/out and puts it in a bin (the current custom bin, if one is open). */
export function makeSubclip() {
  const s = useApp.getState();
  if (!s.h || !s.source) return;
  const m = s.h.present.media.find((x) => x.key === s.source!.key);
  if (!m) return;
  const inF = s.source.inF ?? 0;
  const outF = s.source.outF ?? ms2f(m.durationMs, m.fps);
  if (outF <= inF) return toast("Mark an in point before the out point first.");
  const id = `sub${Date.now().toString(36)}`;
  const name = `${m.name.replace(/\.[^.]+$/, "")} ${hms(f2ms(inF, m.fps))}`;
  const bin = s.h.present.bins.find((b) => b.id === s.binTab && b.kind === "custom");
  edit((p) => ({ ...p, subclips: [...p.subclips, { id, mediaKey: m.key, inF, outF, name, tags: [], note: "" }], bins: bin ? p.bins.map((b) => (b.id === bin.id ? { ...b, items: [...b.items, id] } : b)) : p.bins }), "Make subclip");
  toast(`Subclip made${bin ? ` in ${bin.name}` : " (find it under its recording)"}.`, "good");
}

