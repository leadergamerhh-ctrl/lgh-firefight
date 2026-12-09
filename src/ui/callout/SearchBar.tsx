/** Ctrl+F in Callout: find spoken words on the timeline, step through hits, tag them all or gather them in a bin. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { SeqWord } from "../../callout/core";
import { useApp } from "../../state/store";
import * as C from "../../state/callout";

export function SearchBar({ sw }: { sw: SeqWord[] }) {
  const search = C.useCallout((s) => s.search);
  const tags = useApp((s) => s.h?.present.tags ?? []);
  const p = useApp((s) => s.h?.present);
  const ref = useRef<HTMLInputElement>(null);
  const [tag, setTag] = useState<number>(tags[0]?.id ?? 1);
  const hits = useMemo(() => (p && search.q.trim() ? C.hits(search.q) : []), [p, search.q, sw]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => ref.current?.focus(), []);
  const go = (i: number) => {
    if (!hits.length) return;
    const k = ((i % hits.length) + hits.length) % hits.length;
    const h = hits[k]!;
    C.useCallout.setState((s) => ({ search: { ...s.search, i: k }, sel: { a: h.a, b: h.b }, focus: { id: sw[h.a]!.w.id, at: Date.now() } }));
    C.seekToWord(sw[h.a]!);
  };
  const close = () => C.useCallout.setState((s) => ({ search: { ...s.search, open: false } }));
  return (
    <div className="callout-search" role="search" data-testid="callout-search">
      <input
        ref={ref}
        className="input"
        placeholder="Find what you said…"
        value={search.q}
        onChange={(e) => C.useCallout.setState((s) => ({ search: { ...s.search, q: e.target.value, i: 0 } }))}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") go(search.i + (e.shiftKey ? -1 : 1) - (C.useCallout.getState().sel ? 0 : 1));
          if (e.key === "Escape") close();
        }}
        aria-label="Find words"
        data-testid="callout-search-input"
      />
      <span className="mono dim" data-testid="callout-hits">{search.q.trim() ? (hits.length ? `${Math.min(search.i + 1, hits.length)} of ${hits.length}` : "no hits") : ""}</span>
      <button className="btn small ghost icon-btn" onClick={() => go(search.i - 1)} disabled={!hits.length} aria-label="Previous hit" title="Previous (Shift+Enter)">
        ↑
      </button>
      <button className="btn small ghost icon-btn" onClick={() => go(search.i + 1)} disabled={!hits.length} aria-label="Next hit" title="Next (Enter)">
        ↓
      </button>
      <div className="callout-search-actions">
        <select className="input small" value={tag} onChange={(e) => setTag(Number(e.target.value))} aria-label="Tag to use">
          {tags.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <button className="btn small" disabled={!hits.length} onClick={() => C.tagHits(search.q.trim(), tag)} data-testid="tag-hits">
          Tag all hits
        </button>
        <button className="btn small" disabled={!hits.length} onClick={() => C.binHits(search.q.trim())} data-testid="bin-hits">
          Add hits to bin
        </button>
        <button className="btn small ghost icon-btn" onClick={close} aria-label="Close search">
          ✕
        </button>
      </div>
    </div>
  );
}
