/**
 * Settings → SFX Board: the folders SFX Board reads sounds from (read-only), the sound table (search, filter,
 * re-tag, favourite, never suggest, licence, preview) and the rules for suggestions.
 */
import { useEffect, useMemo, useState } from "react";
import { backend } from "../../backend";
import { CATEGORIES, CATEGORY_NAME, type Category, type LibraryFolder, type Sound } from "../../sfxboard/types";
import { addFolder, cancelScan, editSounds, removeFolder, rescan, resetTaste, setSfxPrefs, startSfx, updateFolder, useSfx, useSfxPrefs } from "../../sfxboard/store";
import { togglePreview, usePreview, stopPreview } from "../../sfxboard/preview";

const secs = (ms: number) => (ms >= 10_000 ? `${Math.round(ms / 1000)} s` : `${(ms / 1000).toFixed(1)} s`);
const ROWS = 250;

export function Wave({ peaks, w = 72, h = 18 }: { peaks: number[]; w?: number; h?: number }) {
  const d = useMemo(() => {
    if (!peaks.length) return "";
    const step = Math.max(1, Math.floor(peaks.length / w));
    let s = "";
    for (let x = 0, i = 0; i < peaks.length; i += step, x++) {
      const v = Math.max(0.04, peaks[i] ?? 0) * (h / 2);
      s += `M${x + 0.5} ${h / 2 - v}V${h / 2 + v}`;
    }
    return s;
  }, [peaks, w, h]);
  return (
    <svg className="sfx-wave" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden>
      <path d={d} />
    </svg>
  );
}

function FolderRow({ f }: { f: LibraryFolder }) {
  const [sure, setSure] = useState(false);
  const [lic, setLic] = useState(f.licence);
  const [open, setOpen] = useState(false);
  return (
    <li className={`sfx-folder ${f.offline ? "offline" : ""}`} data-testid="sfx-folder">
      <div className="sfx-folder-main">
        <span className="mono path" title={f.path}>
          {f.path}
        </span>
        <span className="faint">
          {f.offline ? "Offline: the folder isn't there right now (sounds kept, not suggested)" : `${f.count} sound${f.count === 1 ? "" : "s"}`}
          {f.unreadable.length ? (
            <button className="link" onClick={() => setOpen(!open)}>
              {" "}
              · {f.unreadable.length} couldn't be read
            </button>
          ) : null}
        </span>
      </div>
      <label className="setting check tight">
        <input type="checkbox" checked={f.recursive} onChange={(e) => void updateFolder(f.id, { recursive: e.target.checked })} />
        <span>Include subfolders</span>
      </label>
      <input
        className="input small"
        placeholder="Licence (e.g. Purchased pack, CC0)"
        aria-label="Licence for this folder"
        value={lic}
        onChange={(e) => setLic(e.target.value)}
        onBlur={() => lic !== f.licence && void updateFolder(f.id, { licence: lic })}
      />
      <div className="row">
        <button className="btn small" onClick={() => rescan(f.id)}>
          Rescan
        </button>
        {sure ? (
          <>
            <button className="btn small danger" onClick={() => void removeFolder(f.id)} data-testid="sfx-folder-remove-yes">
              Remove from list
            </button>
            <button className="btn small ghost" onClick={() => setSure(false)}>
              Keep
            </button>
          </>
        ) : (
          <button className="btn small ghost" onClick={() => setSure(true)} data-testid="sfx-folder-remove">
            Remove
          </button>
        )}
      </div>
      {sure ? <p className="hint">Takes this folder off SFX Board's list. The folder and its sounds stay exactly where they are.</p> : null}
      {open ? (
        <ul className="sfx-unreadable">
          {f.unreadable.map((u) => (
            <li key={u.path}>
              <span className="mono">{u.path}</span> <span className="faint">{u.reason}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function SoundRow({ s }: { s: Sound }) {
  const playing = usePreview((p) => p.playing === s.id);
  const [tags, setTags] = useState(s.tags.join(", "));
  useEffect(() => setTags(s.tags.join(", ")), [s.tags]);
  return (
    <tr className={s.offline ? "offline" : ""} data-testid="sfx-sound">
      <td>
        <button
          className={`btn icon small ${playing ? "on" : ""}`}
          aria-label={playing ? `Stop ${s.name}` : `Play ${s.name}`}
          onClick={() => togglePreview(s.id, { startMs: s.headMs })}
          disabled={s.offline}
        >
          {playing ? "■" : "▶"}
        </button>
      </td>
      <td>
        <Wave peaks={s.peaks} />
      </td>
      <td className="name" title={s.path}>
        {s.name}
        {s.also?.length ? <span className="faint"> ×{s.also.length + 1}</span> : null}
      </td>
      <td>
        <select
          className="input small"
          aria-label={`Category for ${s.name}`}
          value={s.category}
          onChange={(e) => void editSounds([s.hash], { category: e.target.value as Category })}
        >
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_NAME[c]}
            </option>
          ))}
        </select>
        {s.tagSource === "auto" ? <span className="faint auto-tag"> auto</span> : null}
      </td>
      <td>
        <input
          className="input small"
          aria-label={`Tags for ${s.name}`}
          value={tags}
          onChange={(e) => setTags(e.target.value)}
          onBlur={() => {
            const t = tags.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
            if (t.join(",") !== s.tags.join(",")) void editSounds([s.hash], { tags: t });
          }}
        />
      </td>
      <td className="mono num">{secs(s.durMs)}</td>
      <td className="mono num">{Number.isFinite(s.lufs) ? `${Math.round(s.lufs)} LUFS` : "–"}</td>
      <td>
        <button
          className={`btn icon small fav ${s.favourite ? "on" : ""}`}
          aria-pressed={s.favourite}
          aria-label={`Favourite ${s.name}`}
          onClick={() => void editSounds([s.hash], { favourite: s.favourite ? null : true })}
        >
          ★
        </button>
      </td>
      <td>
        <label className="setting check tight">
          <input
            type="checkbox"
            checked={s.neverSuggest}
            aria-label={`Never suggest ${s.name}`}
            onChange={(e) => void editSounds([s.hash], { neverSuggest: e.target.checked ? true : null })}
          />
        </label>
      </td>
    </tr>
  );
}

function Rules() {
  const p = useSfxPrefs();
  const [words, setWords] = useState(p.triggerWords.join(", "));
  return (
    <div className="col sfx-rules">
      <h3 className="sub">How SFX Board suggests</h3>
      <label className="setting">
        <span>Don't repeat a sound within</span>
        <input type="number" className="input small num" min={0} max={30} step={0.5} value={p.repeatWindowMs / 60_000} onChange={(e) => void setSfxPrefs({ repeatWindowMs: Math.max(0, Number(e.target.value)) * 60_000 })} aria-label="Repeat window in minutes" />
        <span className="faint">min</span>
      </label>
      <label className="setting">
        <span>Use one sound at most</span>
        <input type="number" className="input small num" min={1} max={20} value={p.maxUses} onChange={(e) => void setSfxPrefs({ maxUses: Math.max(1, Math.round(Number(e.target.value))) })} aria-label="Most uses of one sound" />
        <span className="faint">times per video</span>
      </label>
      <label className="setting">
        <span>Ask before two comedy sounds within</span>
        <input type="number" className="input small num" min={0} max={120} value={p.densityWindowMs / 1000} onChange={(e) => void setSfxPrefs({ densityWindowMs: Math.max(0, Number(e.target.value)) * 1000 })} aria-label="Density window in seconds" />
        <span className="faint">s</span>
      </label>
      <label className="setting check">
        <input type="checkbox" checked={p.hearApproved} onChange={(e) => void setSfxPrefs({ hearApproved: e.target.checked })} />
        <span>Hear approved sounds while the timeline plays</span>
      </label>
      <h3 className="sub">Drag Anywhere</h3>
      {(
        [
          ["lane", "Show the SFX lane on the timeline when there are kept sounds"],
          ["dragPreview", "Hear a sound quietly when a drag rests on the timeline"],
          ["snapWords", "Snap dragged sounds to words"],
          ["snapVoice", "Snap dragged sounds to where talking starts and stops"],
          ["snapGame", "Snap dragged sounds to game hits"],
          ["momentNote", "After a move, say when the new spot looks like a different moment"],
        ] as const
      ).map(([k, label]) => (
        <label className="setting check" key={k}>
          <input type="checkbox" checked={p[k] !== false} onChange={(e) => void setSfxPrefs({ [k]: e.target.checked })} data-testid={`sfx-set-${k}`} />
          <span>{label}</span>
        </label>
      ))}
      <div className="setting">
        <span>Where the SFX lane starts in a new project</span>
        <div className="row seg" role="radiogroup" aria-label="Where the SFX lane starts in a new project">
          {(
            [
              ["under", "Under the picture"],
              ["after", "After my tracks"],
            ] as const
          ).map(([v, n]) => (
            <button key={v} className={`btn small ${(p.laneStart ?? "under") === v ? "on" : ""}`} role="radio" aria-checked={(p.laneStart ?? "under") === v} onClick={() => void setSfxPrefs({ laneStart: v })} data-testid={`sfx-lane-start-${v}`}>
              {n}
            </button>
          ))}
        </div>
      </div>
      <p className="faint">You can drag the SFX lane anywhere among your tracks, and Premiere gets the same order. This only picks where it starts.</p>
      <p className="faint">Snapping to the playhead, clip edges, markers and other sounds is always on. Press S to switch snapping off, or hold Shift while dragging.</p>
      <div className="setting">
        <span>In Swipe review, pick sounds</span>
        <div className="row seg" role="radiogroup" aria-label="When to pick sounds in Swipe review">
          {(
            [
              ["end", "At the end"],
              ["now", "Right away"],
            ] as const
          ).map(([v, n]) => (
            <button key={v} className={`btn small ${p.swipeMode === v ? "on" : ""}`} role="radio" aria-checked={p.swipeMode === v} onClick={() => void setSfxPrefs({ swipeMode: v })}>
              {n}
            </button>
          ))}
        </div>
      </div>
      <label className="setting col-setting">
        <span>Words that hint at a funny moment (from Callout)</span>
        <input
          className="input"
          value={words}
          onChange={(e) => setWords(e.target.value)}
          onBlur={() => void setSfxPrefs({ triggerWords: words.split(",").map((w) => w.trim().toLowerCase()).filter(Boolean) })}
          aria-label="Trigger words"
        />
      </label>
      <div className="row">
        <button className="btn small ghost" onClick={resetTaste}>
          Forget what SFX Board learned
        </button>
      </div>
      <p className="hint">SFX Board learns from your approvals and rejections on this PC only. Nothing is sent anywhere.</p>
    </div>
  );
}

export function LibrarySettings() {
  const lib = useSfx((s) => s.lib);
  const sounds = useSfx((s) => s.sounds);
  const error = useSfx((s) => s.error);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<Category | "all" | "fav">("all");
  useEffect(() => {
    void startSfx();
    return stopPreview;
  }, []);

  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return sounds.filter((s) => {
      if (cat === "fav" ? !s.favourite : cat !== "all" && s.category !== cat) return false;
      const hay = `${s.name} ${s.tags.join(" ")} ${s.subdirs.join(" ")} ${CATEGORY_NAME[s.category]}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [sounds, q, cat]);

  if (!backend.sfx)
    return (
      <div className="sfx-empty" data-testid="sfx-settings">
        <h3 className="sub">SFX Board needs the desktop app</h3>
        <p className="dim">It reads sounds from folders on your PC, which this edition can't open.</p>
      </div>
    );

  const add = async () => {
    const p = await backend.pickFolder();
    if (p) await addFolder(p, true, "");
  };
  const scan = lib?.scan;

  return (
    <div className="sfx-settings" data-testid="sfx-settings">
      <div className="settings-grid">
        <div className="col">
          <h3 className="sub">Sound folders</h3>
          <p className="dim">SFX Board only reads these folders. It never copies, renames, moves, converts or deletes a sound.</p>
          {lib && lib.folders.length ? (
            <ul className="sfx-folders">
              {lib.folders.map((f) => (
                <FolderRow key={f.id} f={f} />
              ))}
            </ul>
          ) : (
            <div className="sfx-empty" data-testid="sfx-empty">
              <p>
                <strong>Point SFX Board at your sound folders.</strong>
              </p>
              <p className="dim">It suggests comedy sounds from them for clips you tag Funny. Folder and file names help it guess what each sound is; you can fix any guess below.</p>
            </div>
          )}
          <div className="row">
            <button className="btn primary small" onClick={() => void add()} data-testid="sfx-add-folder">
              Add sound folder…
            </button>
            {lib?.folders.length ? (
              <button className="btn small" onClick={() => rescan()} disabled={!!scan}>
                Rescan all
              </button>
            ) : null}
          </div>
          {scan ? (
            <div className="sfx-scan" role="status" data-testid="sfx-scan">
              <div className="bar">
                <div className="fill" style={{ width: `${scan.total ? (scan.done / scan.total) * 100 : 0}%` }} />
              </div>
              <span className="faint">
                Reading {scan.done}/{scan.total}
                {scan.etaS !== null ? ` · about ${Math.max(1, Math.round(scan.etaS))} s left` : ""}
              </span>
              <button className="btn small ghost" onClick={cancelScan}>
                Stop
              </button>
            </div>
          ) : null}
          {error ? <p className="callout-note bad">{error}</p> : null}
        </div>
        <Rules />
      </div>
      {sounds.length ? (
        <div className="sfx-library">
          <div className="row sfx-filter">
            <input className="input" placeholder="Search sounds" aria-label="Search sounds" value={q} onChange={(e) => setQ(e.target.value)} data-testid="sfx-search" />
            <select className="input" value={cat} onChange={(e) => setCat(e.target.value as typeof cat)} aria-label="Show category">
              <option value="all">All categories</option>
              <option value="fav">★ Favourites</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_NAME[c]}
                </option>
              ))}
            </select>
            <span className="faint">
              {shown.length} of {sounds.length}
            </span>
          </div>
          <div className="sfx-table-wrap">
            <table className="sfx-table">
              <thead>
                <tr>
                  <th />
                  <th />
                  <th>Sound</th>
                  <th>Category</th>
                  <th>Tags</th>
                  <th>Length</th>
                  <th>Loudness</th>
                  <th>Fav</th>
                  <th>Never suggest</th>
                </tr>
              </thead>
              <tbody>
                {shown.slice(0, ROWS).map((s) => (
                  <SoundRow key={s.id} s={s} />
                ))}
              </tbody>
            </table>
          </div>
          {shown.length > ROWS ? <p className="hint">Showing the first {ROWS}. Search to narrow it down.</p> : null}
        </div>
      ) : null}
    </div>
  );
}
