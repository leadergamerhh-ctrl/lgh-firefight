/** One song card: what it is, how it lines up, why it fits; swipe or press. Nothing is placed until he keeps it. */
import type { Project } from "../../edit/model";
import { fitBars } from "../../musicboard/engine/fit";
import { breakdown, syncLine, whyLine } from "../../musicboard/engine/why";
import { isElim } from "../../musicboard/elims/ops";
import type { Board, Card, Lined } from "../../musicboard/swipe/commands";
import { useTrying } from "../../musicboard/preview/hearMusic";
import { useSongPreview } from "../../musicboard/preview/songPlayer";
import { fpsOf } from "../../musicboard/track";
import { MOOD_NAME } from "../../musicboard/types";
import type { PickAct } from "../../sfxboard/engine/palette";
import { dirOf } from "../../musicboard/swipe/directions";
import { DIR_ARROW, type Dir } from "../../swipe/deck";
import { useCardSwipe } from "../sfxboard/swipepicks/useCardSwipe";
import { LicenceBadge } from "./MusicLibrarySettings";
import { PlacedWave } from "./PlacedWave";
import { mmss } from "./SongDetail";

export function lineOf(p: Project, b: Board, l: Lined): string {
  return l.sync ? syncLine({ sync: l.sync, style: l.style, elims: b.synced.map((e) => ({ id: e.elim.id, confirmed: isElim(e.elim) })), guarded: b.ctx.guarded, unsure: l.map.unsure, fps: fpsOf(p) }) : "This song can't be lined up here";
}

export interface SongCardProps {
  p: Project;
  b: Board;
  card: Card | undefined;
  l: Lined;
  idx: number;
  focused: boolean;
  kept: boolean;
  ring: boolean;
  reduce: boolean;
  dirs: Record<Dir, PickAct>;
  /** "Replace the kept song?" */
  asking: boolean;
  onAsk: (yes: boolean) => void;
  onFocus: () => void;
  onAct: (a: PickAct, d?: Dir) => void;
  onHear: () => void;
  onAlone: () => void;
  onDetail: () => void;
  onUnkeep: () => void;
}

export function SongCard(x: SongCardProps) {
  const { p, b, card, l, idx, kept, focused, dirs } = x;
  const { song, sync } = l;
  const sw = useCardSwipe((d) => x.onAct(dirs[d], d), x.onFocus, !kept && !x.asking);
  const hearing = useTrying((s) => s.now?.hash === song.hash);
  const alone = useSongPreview((s) => s.playing === song.hash);
  const d = sw.drag;
  const lean = d?.dir ? dirs[d.dir] : null;
  const style: React.CSSProperties | undefined = d ? { transform: `translate(${d.x}px, ${d.y}px) rotate(${d.rot}deg)`, transition: "none", ["--lean" as string]: Math.min(1, d.amount) } : undefined;
  const fps = fpsOf(p);
  const used = sync ? sync.pieces.reduce((n, q) => n + q.lenF, 0) / fps : 0;
  const fit = card?.fit ?? null;
  const key = (a: PickAct) => {
    const k = dirOf(dirs, a);
    return k ? ` (${DIR_ARROW[k]})` : "";
  };
  const line = lineOf(p, b, l);
  return (
    <div
      ref={sw.ref}
      className={`sp-card mb-card ${focused ? "on" : ""} ${kept ? "kept" : ""} ${hearing ? "hearing" : ""} ${lean ? `lean-${lean}` : ""} ${x.reduce || kept ? "" : "deal"}`}
      style={style}
      {...sw.handlers}
      onClick={kept ? x.onFocus : undefined}
      data-testid={kept ? "mb-kept" : "mb-card"}
      data-song={song.name}
      data-slot={idx}
      aria-label={`${song.name}: ${line}`}
    >
      {x.ring ? <span className="sp-ring" aria-hidden data-testid="mb-ring" /> : null}
      <div className="sp-card-head">
        {kept ? (
          <span className="sp-tick" aria-hidden>
            ✓
          </span>
        ) : (
          <span className="sp-n mono">{idx + 1}</span>
        )}
        <strong className="sp-name ellip" title={song.path}>
          {song.name}
        </strong>
        {kept ? (
          <span className="chip sp-kept-chip">Kept</span>
        ) : fit ? (
          <span className="sp-fit" title={breakdown(song, fit, b.ctx)} data-testid="mb-fit" aria-label={`Fit ${fitBars(fit.score)} of 3`}>
            {[1, 2, 3].map((n) => (
              <i key={n} className={n <= fitBars(fit.score) ? "on" : ""} />
            ))}
          </span>
        ) : (
          <span className="chip">Your pick</span>
        )}
      </div>
      <div className="row sp-meta">
        {song.moods.slice(0, 2).map((m) => (
          <span className="chip" key={m}>
            {MOOD_NAME[m]}
          </span>
        ))}
        <span className="mono faint" title={song.unsure ? "The beat isn't clear; tap it in Settings → Music Board" : undefined}>
          {song.unsure || song.bpm <= 0 ? "beat not sure" : `${Math.round(song.bpm)} BPM`}
        </span>
        <span className="mono faint" title="How much of the song plays here">
          {mmss(used * 1000)}
        </span>
      </div>
      {sync ? (
        <button className="mb-wave-btn" onClick={x.onDetail} title="Why it lines up" aria-label="Show how it lines up" data-testid="mb-detail-open">
          <PlacedWave hash={song.hash} durMs={song.durMs} sync={sync} startF={b.range.startF} endF={b.range.endF} fps={fps} />
        </button>
      ) : null}
      <p className="mb-sync mono" data-testid="mb-sync">
        {line}
      </p>
      <p className="sp-why" data-testid="mb-why">
        {fit ? whyLine(song, fit, b.vibes[0]!) : "You picked this one from your library"}
      </p>
      {x.asking ? (
        <div className="sfx-confirm" role="alert">
          <span>Replace the kept song?</span>
          <button className="btn small primary" onClick={() => x.onAsk(true)} data-testid="mb-replace-kept">
            Replace it
          </button>
          <button className="btn small ghost" onClick={() => x.onAsk(false)}>
            Cancel
          </button>
        </div>
      ) : (
        <div className="row sp-actions">
          <button className={`btn small ghost ${hearing ? "on" : ""}`} onClick={x.onHear} title="Hear it in the clip (P)" aria-label={`Hear ${song.name} in the clip`} data-testid="mb-hear">
            {hearing ? "■" : "▶"}
          </button>
          <button className={`btn small ghost ${alone ? "on" : ""}`} onClick={x.onAlone} title="The song alone (Alt+P)" aria-label="Song alone">
            {alone ? "■" : "♪"}
          </button>
          <LicenceBadge v={song.licence} short />
          <span className="grow" />
          {kept ? (
            <button className="btn small ghost" onClick={x.onUnkeep} title="Take it off the timeline" data-testid="mb-unkeep">
              ↶ Take off
            </button>
          ) : (
            <>
              <button className="btn small ghost" onClick={() => x.onAct("replace")} title={`Replace this one${key("replace")}`} aria-label={`Replace ${song.name}`} data-testid="mb-replace">
                ✕
              </button>
              <button className="btn small primary" onClick={() => x.onAct("keep")} title={`Keep${key("keep")}`} disabled={!sync} data-testid="mb-keep">
                ✓ Keep
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
