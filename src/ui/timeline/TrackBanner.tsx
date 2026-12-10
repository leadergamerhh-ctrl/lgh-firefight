/**
 * One-time banner for projects made before every track came across (§3.1): "This project has 1 audio track that
 * wasn't on the timeline (Track 1 · Mix). Add it?" [Add] [Not now]. Nothing changes until Hayden clicks Add.
 */
import { useMemo } from "react";
import { addMissingTracks, saveSettings, useApp } from "../../state/store";
import { missingStreams, streamLabel } from "../../tracks/trackTable";

export function TrackBanner() {
  const p = useApp((s) => s.h?.present);
  const dismissed = useApp((s) => s.settings.trackBannerDismissed);
  const missing = useMemo(() => (p ? missingStreams(p) : []), [p]);
  if (!p || !missing.length || dismissed?.includes(p.id)) return null;
  const n = missing.length;
  const recs = new Set(missing.map((m) => m.media.key)).size;
  const names = missing.slice(0, 4).map((m) => (recs > 1 ? `${m.media.name}: ${streamLabel(m.media, m.stream)}` : streamLabel(m.media, m.stream)));
  const more = n > 4 ? ` and ${n - 4} more` : "";
  return (
    <div className="track-banner" role="status" data-testid="track-banner">
      <span>
        This project has <b>{n} audio track{n === 1 ? "" : "s"}</b> that {n === 1 ? "wasn't" : "weren't"} on the timeline ({names.join(", ")}
        {more}). Add {n === 1 ? "it" : "them"}?
      </span>
      <span className="spacer" />
      <button className="btn small primary" onClick={addMissingTracks} data-testid="track-banner-add">
        Add
      </button>
      <button className="btn small ghost" onClick={() => void saveSettings({ trackBannerDismissed: [...(dismissed ?? []), p.id].slice(-200) })} data-testid="track-banner-later">
        Not now
      </button>
    </div>
  );
}
