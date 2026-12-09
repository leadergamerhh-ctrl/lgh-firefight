/** The one clip filter (§7), shown above bins and under the timeline toolbar. Same state in both places. */
import { LABEL_INFO, LABELS } from "../core/types";
import { filterActive, NO_FILTER, toggleLabel } from "../edit/filter";
import { useApp } from "../state/store";

export function FilterBar({ compact = false }: { compact?: boolean }) {
  const f = useApp((s) => s.filter);
  const tags = useApp((s) => s.h?.present.tags);
  const set = (patch: Partial<typeof f>) => useApp.setState({ filter: { ...useApp.getState().filter, ...patch } });
  return (
    <div className={`filters ${compact ? "compact" : ""}`} data-testid={compact ? "timeline-filter" : "bin-filter"}>
      <input type="search" placeholder="Search notes and words…" value={f.q} onChange={(e) => set({ q: e.target.value })} aria-label="Search notes and spoken words" />
      <div className="row wrap">
        {LABELS.map((l) => (
          <button
            key={l}
            className={`chip-btn ${f.labels.includes(l) ? "on" : ""}`}
            style={{ ["--c" as string]: LABEL_INFO[l].color }}
            onClick={() => useApp.setState({ filter: toggleLabel(useApp.getState().filter, l) })}
            aria-pressed={f.labels.includes(l)}
            data-testid={`filter-${l}`}
          >
            {LABEL_INFO[l].glyph} {LABEL_INFO[l].name}
          </button>
        ))}
        <select value={f.tag ?? ""} onChange={(e) => set({ tag: e.target.value ? Number(e.target.value) : null })} aria-label="Filter by tag" data-testid="filter-tag">
          <option value="">Any tag</option>
          {(tags ?? []).map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        {filterActive(f) ? (
          <button className="btn small ghost" onClick={() => useApp.setState({ filter: NO_FILTER })} data-testid="filter-clear">
            Clear filter
          </button>
        ) : null}
      </div>
    </div>
  );
}
