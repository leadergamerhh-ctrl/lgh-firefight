/**
 * The bin: Recordings (with status chips, track roles, relink, subclips), Selects ★, the Cut pile, and Hayden's own
 * bins. Clip lists filter by label, tag and note text, can group by tag, and a whole bin can be sent to the timeline.
 */
import { NO_TAG } from "../theme/palette";
import { useMemo, useState } from "react";
import { LABEL_INFO, type Label } from "../core/types";
import { f2ms, hms, layout, ms2f, type Clip, type Project, type Subclip } from "../edit/model";
import * as ops from "../edit/ops";
import { analyseRecordings, chips, edit, openDialog, toast, useApp, importDialog, doUndo, waitingForAnalyse } from "../state/store";
import { scrollIntoView } from "./commands";
import { backend } from "../backend";
import { matches } from "../edit/filter";
import { FilterBar } from "./FilterBar";
import { sheetFile, spriteStyle, thumbAt } from "./thumbs";
import { startDrag, useDrop, type DropDetail } from "./dnd";
import * as engine from "./playback/engine";
import { saidIn } from "../state/callout";
import { LayoutGrid, List } from "lucide-react";
import { Ic } from "./Icon";
import { queueRows, STATE_TEXT, waitingCount } from "../sfxboard/queue";
import { openSfxFor } from "../sfxboard/jump";
import { clock } from "../sfxboard/engine/cues";
import { CineBadge, CineMenu, type CineMenuAt } from "./cinematic/CineBadge";

/** The ♪ Funny tab: not a bin of its own, just the SFX Board queue (shown only when funny clips exist). */
export const SFX_QUEUE_TAB = "sfx:queue";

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
          <BinTab key={b.id} b={b} on={tab === b.id} count={b.kind === "cutpile" ? p.cutPile.length : b.kind === "selects" ? selects(p).length : 0} />
        ))}
        {backend.sfx && queueRows(p).length ? (
          <button role="tab" aria-selected={tab === SFX_QUEUE_TAB} className={`tab ${tab === SFX_QUEUE_TAB ? "on" : ""}`} onClick={() => useApp.setState({ binTab: SFX_QUEUE_TAB })} data-testid="bin-tab-sfx" title="Funny clips and their sounds (SFX Board)">
            ♪ Funny
            {waitingCount(p) ? <span className="count">{waitingCount(p)}</span> : null}
          </button>
        ) : null}
      </div>
      <div className="panel-body">
        {tab === "recordings" ? <Recordings p={p} /> : tab === "cutpile" ? <CutPile p={p} /> : tab === SFX_QUEUE_TAB ? <SfxQueue p={p} /> : <ClipBin p={p} binId={tab} />}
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
  const [cineMenu, setCineMenu] = useState<CineMenuAt | null>(null);
  useApp((s) => s.jobs);
  const reading = Object.entries(media).filter(([k, v]) => k.startsWith("reading:") && v.reading);
  if (!p.media.length && !reading.length)
    return (
      <div className="empty" data-testid="bin-empty">
        <div className="empty-art" aria-hidden>
          <svg viewBox="0 0 120 80" width="120" height="80">
            <rect x="8" y="14" width="104" height="58" rx="6" fill="none" stroke="var(--hairline-strong)" strokeWidth="2" strokeDasharray="6 5" />
            <path d="M60 30v26M47 43h26" stroke="var(--gold)" strokeWidth="3" strokeLinecap="round" />
          </svg>
        </div>
        <h3>Drop your recordings here</h3>
        <p>MKV or MP4 straight from OBS. Eclipse Slash reads them where they are and never changes, moves or deletes them.</p>
        <button className="btn primary" onClick={() => void importDialog()}>
          Add recordings… <kbd>Ctrl+I</kbd>
        </button>
      </div>
    );
  const waiting = waitingForAnalyse();
  return (
    <div className="list">
      {waiting.length > 1 ? (
        <div className="row list-head">
          <span className="dim grow">{waiting.length} recordings not analysed yet</span>
          <button className="btn small primary" onClick={() => void analyseRecordings(waiting)} data-testid="analyse-all">
            Analyse all ({waiting.length})
          </button>
        </div>
      ) : null}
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
          <div
            key={m.key}
            className={`rec ${offline ? "offline" : ""}`}
            data-testid="recording"
            onContextMenu={(e) => {
              if (!rt?.view?.probe.video) return;
              e.preventDefault();
              setCineMenu({ key: m.key, x: e.clientX, y: e.clientY });
            }}
          >
            <div className="row">
              <div className="rec-name ellipsis" title={m.path}>
                {m.name}
              </div>
              <CineBadge mediaKey={m.key} p={p} />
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
              {waiting.includes(m.key) ? (
                <button className="btn small primary" onClick={() => void analyseRecordings([m.key])} title="Find the clips in this recording (auto-analyse is off in Settings → Defaults)" data-testid="analyse-one">
                  Analyse
                </button>
              ) : null}
              <button className="btn small" onClick={() => openDialog({ kind: "tracks", keys: [m.key] })}>
                Tracks…
              </button>
              <button className="btn small" onClick={() => useApp.setState({ source: { key: m.key, inF: null, outF: null, frame: 0 }, monitor: "source" })}>
                Open in Source
              </button>
              <button className="btn small ghost" onClick={() => openDialog({ kind: "calibrate", key: m.key })} disabled={!rt?.safety} title="Teach Eclipse Slash what a fight and a quiet moment sound like in this recording">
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
      {cineMenu ? <CineMenu at={cineMenu} p={p} close={() => setCineMenu(null)} /> : null}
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

const dropsClipsOn = (binId: string) => (t: HTMLElement) => t.dataset.drop === "timeline" || (!!t.dataset.drop?.startsWith("bin:") && t.dataset.drop !== `bin:${binId}`);

/** A drop on a bin: clips get filed into it, a dragged bin tab moves in front of it. */
function onBinDrop(binId: string, d: DropDetail) {
  const p = useApp.getState().h?.present;
  const bin = p?.bins.find((b) => b.id === binId);
  if (!p || !bin) return;
  if (d.payload.kind === "bin") {
    edit((q) => ops.moveBin(q, (d.payload as { id: string }).id, binId), "Move bin");
    return;
  }
  if (d.payload.kind !== "clips") return;
  const ids = d.payload.clips.map((c) => c.id);
  if (edit((q) => ops.addToBin(q, binId, ids), `Add to ${bin.name}`)) toast(`Filed ${ids.length} clip${ids.length === 1 ? "" : "s"} in ${bin.name}.`, "good", [{ label: "Undo", run: doUndo }], 4000);
}

function BinTab({ b, on, count }: { b: Project["bins"][number]; on: boolean; count: number }) {
  const droppable = b.kind === "custom" || b.kind === "selects";
  const ref = useDrop<HTMLButtonElement>((d) => onBinDrop(b.id, d));
  return (
    <button
      ref={droppable ? ref : undefined}
      role="tab"
      aria-selected={on}
      className={`tab ${on ? "on" : ""}`}
      onClick={() => useApp.setState({ binTab: b.id })}
      onDoubleClick={() => b.kind === "custom" && openDialog({ kind: "rename", what: "bin", id: b.id, value: b.name })}
      onPointerDown={b.kind === "custom" ? (e) => startDrag(e, () => ({ kind: "bin", id: b.id }), `▣ ${b.name}`, (t) => !!t.dataset.drop?.startsWith("bin:") && t.dataset.drop !== `bin:${b.id}` && t.dataset.binKind === "custom") : undefined}
      onKeyDown={(e) => {
        if (b.kind !== "custom" || !e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
        e.preventDefault();
        e.stopPropagation();
        const p = useApp.getState().h!.present;
        const custom = p.bins.filter((x) => x.kind === "custom");
        const i = custom.findIndex((x) => x.id === b.id);
        const before = e.key === "ArrowLeft" ? custom[i - 1]?.id : custom[i + 2]?.id ?? null;
        if (e.key === "ArrowLeft" && !before) return;
        edit((q) => ops.moveBin(q, b.id, before ?? null), "Move bin");
      }}
      data-testid={`bin-tab-${b.kind}`}
      data-drop={droppable ? `bin:${b.id}` : undefined}
      data-bin-kind={b.kind}
      title={b.kind === "custom" ? "Drag to reorder (or Alt+← / Alt+→). Double-click or F2 to rename. Drop clips here to file them." : b.kind === "selects" ? "Drop clips here to tag them ★ Select" : undefined}
    >
      {b.name}
      {count ? <span className="count">{count}</span> : null}
    </button>
  );
}

function readView(): "list" | "grid" {
  try {
    return localStorage.getItem("ff-bin-view") === "grid" ? "grid" : "list";
  } catch {
    return "list";
  }
}

/** A filmstrip frame from the middle of a clip (no playback needed). */
function Thumb({ c }: { c: Clip }) {
  const rt = useApp((s) => s.media[c.mediaKey]);
  const m = useApp((s) => s.h?.present.media.find((x) => x.key === c.mediaKey));
  const th = rt?.thumbs;
  if (!th || !m || !th.times.length) return <div className="thumb empty" style={{ ["--c" as string]: LABEL_INFO[c.label].color }} />;
  const i = thumbAt(th.times, f2ms((c.inF + c.outF) / 2, m.fps));
  const per = th.cols * th.rows;
  return <div className="thumb" style={{ ...spriteStyle(backend.cacheUrl(c.mediaKey, sheetFile(Math.floor(i / per))), i % per, th.cols, th.rows), ["--c" as string]: LABEL_INFO[c.label].color }} />;
}

function ClipBin({ p, binId }: { p: Project; binId: string }) {
  const bin = p.bins.find((b) => b.id === binId);
  const sel = useApp((s) => s.sel);
  const filter = useApp((s) => s.filter);
  const [group, setGroup] = useState(false);
  const [view, setView] = useState<"list" | "grid">(readView);
  const dropRef = useDrop<HTMLDivElement>((d) => onBinDrop(binId, d));
  const all = useMemo(() => {
    if (!bin) return [] as Clip[];
    if (bin.kind === "selects") return selects(p);
    const ids = new Set(bin.items);
    const fromTimeline = ops.allClips(p).filter((c) => ids.has(c.id));
    const fromSubs: Clip[] = p.subclips.filter((s) => ids.has(s.id)).map((s) => ({ id: s.id, mediaKey: s.mediaKey, segId: null, label: "UNSURE", reaction: false, inF: s.inF, outF: s.outF, tags: s.tags, note: s.note || s.name, touched: true, locked: false, auto: false, rejected: false, starred: false, later: false }));
    return [...fromTimeline, ...fromSubs];
  }, [bin, p]);
  if (!bin) return null;
  const shown = all.filter((c) => matches(c, filter, saidIn));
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
  const setViewMode = (v: "list" | "grid") => {
    setView(v);
    try {
      localStorage.setItem("ff-bin-view", v);
    } catch {
      /* per-viewer convenience only */
    }
  };
  const drag = (e: React.PointerEvent, c: Clip) => {
    const picked = sel.includes(c.id) ? shown.filter((x) => sel.includes(x.id)) : [c];
    startDrag(e, () => ({ kind: "clips", clips: picked, fromTimeline: false }), picked.length > 1 ? `${picked.length} clips` : `${LABEL_INFO[c.label].glyph} ${c.note || LABEL_INFO[c.label].name}`, dropsClipsOn(binId));
  };
  const removeBtn = (c: Clip) =>
    bin.kind === "custom" ? (
      <button
        className="btn small ghost"
        aria-label="Remove from bin"
        title="Remove from this bin (the clip stays on the timeline)"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          edit((q2) => ({ ...q2, bins: q2.bins.map((b) => (b.id === bin.id ? { ...b, items: b.items.filter((i) => i !== c.id) } : b)) }), "Removed from bin");
        }}
      >
        ✕
      </button>
    ) : null;
  const tagDots = (c: Clip) =>
    c.tags.map((t) => {
      const d = p.tags.find((x) => x.id === t);
      return d ? <span key={t} className="tag-dot" style={{ background: d.color }} title={d.name} /> : null;
    });
  const row = (c: Clip) => {
    const m = p.media.find((x) => x.key === c.mediaKey);
    const len = m ? hms(f2ms(c.outF - c.inF, m.fps)) : "";
    const title = c.note || `${LABEL_INFO[c.label].name} · ${m?.name ?? ""}`;
    if (view === "grid")
      return (
        <div key={c.id} className={`clip-card ${sel.includes(c.id) ? "on" : ""}`} onClick={() => open(c)} onPointerDown={(e) => drag(e, c)} data-testid="bin-clip" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && open(c)}>
          <Thumb c={c} />
          <div className="row">
            <LabelDot label={c.label} />
            <span className="ellipsis grow">
              {c.starred ? <span style={{ color: "var(--gold)" }}>★ </span> : null}
              {title}
            </span>
            {removeBtn(c)}
          </div>
          <div className="row">
            {tagDots(c)}
            <span className="grow" />
            <span className="faint mono">{len}</span>
          </div>
        </div>
      );
    return (
      <div key={c.id} className={`clip-row ${sel.includes(c.id) ? "on" : ""}`} onClick={() => open(c)} onPointerDown={(e) => drag(e, c)} data-testid="bin-clip" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && open(c)}>
        <LabelDot label={c.label} />
        <span className="ellipsis grow">
          {c.starred ? <span style={{ color: "var(--gold)" }}>★ </span> : null}
          {title}
        </span>
        {tagDots(c)}
        <span className="faint mono">{len}</span>
        {removeBtn(c)}
      </div>
    );
  };
  const groups = group ? ops.storyGroups(p.tags, shown).map((g) => ({ name: g.tag?.name ?? "No tag", color: g.tag?.color ?? NO_TAG, items: g.items })) : [{ name: "", color: "", items: shown }];
  const sendable = groups.flatMap((g) => g.items);
  return (
    <div className="list" ref={dropRef} data-drop={`bin:${binId}`} data-bin-kind={bin.kind}>
      <FilterBar />
      <div className="row wrap bin-tools">
        <label className="row">
          <input type="checkbox" checked={group} onChange={(e) => setGroup(e.target.checked)} data-testid="group-by-tag" /> Group by tag
        </label>
        <div className="seg-btns" role="group" aria-label="View">
          <button className={`btn small ${view === "list" ? "on" : ""}`} aria-pressed={view === "list"} onClick={() => setViewMode("list")} title="List view" aria-label="List view">
            <Ic i={List} />
          </button>
          <button className={`btn small ${view === "grid" ? "on" : ""}`} aria-pressed={view === "grid"} onClick={() => setViewMode("grid")} title="Grid view (large thumbnails)" data-testid="bin-grid" aria-label="Grid view">
            <Ic i={LayoutGrid} />
          </button>
        </div>
        <span className="grow" />
        <button
          className="btn small"
          disabled={!sendable.length}
          onClick={() => {
            edit((q2) => ops.appendClips(q2, sendable), "Send bin to timeline");
            toast(`Sent ${sendable.length} clip${sendable.length === 1 ? "" : "s"} to the end of the timeline${group ? ", in tag order" : ""}.`, "good", [{ label: "Undo", run: doUndo }]);
          }}
          title="Copies these clips to the end of the timeline, in the order shown"
          data-testid="send-to-timeline"
        >
          Send to timeline
        </button>
      </div>
      {!all.length ? (
        <div className="empty">
          <h3>{bin.kind === "selects" ? "No selects yet" : "This bin is empty"}</h3>
          <p>{bin.kind === "selects" ? "Star a clip (↑ in Swipe review unless you changed it, or right-click → Star), give it the ★ Select tag (key 1), or drag it here." : "Drag clips here from the timeline, use “Add to bin” in the Inspector, or make a subclip in the Source monitor."}</p>
        </div>
      ) : all.length && !shown.length ? (
        <div className="empty">
          <p>Nothing here matches the filter.</p>
        </div>
      ) : null}
      {groups.map((g) => (
        <div key={g.name || "all"} className={view === "grid" ? "clip-grid-wrap" : undefined}>
          {g.name ? (
            <div className="group-head">
              <span className="tag-dot" style={{ background: g.color }} /> {g.name} <span className="faint">{g.items.length}</span>
            </div>
          ) : null}
          <div className={view === "grid" ? "clip-grid" : undefined}>{g.items.map(row)}</div>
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


// ------------------------------------------------------------------ ♪ Funny (SFX Board queue)

function SfxQueue({ p }: { p: Project }) {
  const rows = queueRows(p);
  const sel = useApp((s) => s.sel);
  if (!rows.length) return <p className="dim pad">No clips are tagged Funny yet. Tag one (key 2) and it shows up here.</p>;
  return (
    <ul className="sfx-queue" data-testid="sfx-queue">
      {rows.map((r) => (
        <li key={r.clip.id}>
          <button
            className={sel.includes(r.clip.id) ? "on" : ""}
            onClick={() => {
              openSfxFor(r.clip.id);
              void engine.seek(r.start);
              scrollIntoView(r.start);
            }}
            data-testid="sfx-queue-row"
          >
            <span className="mono faint">{clock(f2ms(r.start, p.seq.fps))}</span>
            <span className="grow ellipsis">{r.clip.note || `${LABEL_INFO[r.clip.label].name} · ${p.media.find((m) => m.key === r.clip.mediaKey)?.name ?? "recording"}`}</span>
            <span className={`q-state ${r.state}`}>{r.approved > 1 ? `${r.approved} sounds approved` : STATE_TEXT[r.state]}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
