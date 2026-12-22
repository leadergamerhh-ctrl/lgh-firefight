/**
 * The Music Board panel (beside Inspector, Callout and SFX Board): what the selected stretch is, its elims, and three
 * songs from his own folders already lined up with it. Everything stays Pending until he keeps it.
 */
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { backend } from "../../backend";
import { f2ms, hms, type Project } from "../../edit/model";
import { openDialog, useApp } from "../../state/store";
import { useCallout } from "../../state/callout";
import { isElim, musicOf } from "../../musicboard/elims/ops";
import { elimsIn, NO_GAME_TRACK, NO_SOUND, findElims, gameTrackOf, startElims, useElims } from "../../musicboard/elims/store";
import { widerFight, type MusicRange } from "../../musicboard/engine/range";
import { pickMusicFolder, startMusicLib, useMusicLib } from "../../musicboard/library/store";
import { setMusicPrefs, useMusicPrefs } from "../../musicboard/live";
import { stopTrying } from "../../musicboard/preview/hearMusic";
import { useSongPreview } from "../../musicboard/preview/songPlayer";
import { allowMusicHere, boardNow, cueStates, ensurePool, fightsWithoutMusic, loadTaste, nextRange, openRange, rangeNow, resyncCue, setVibeHere, unkeepSong, useBoard, useTaste, wantMusicHere, type Board } from "../../musicboard/swipe/commands";
import { recordOf } from "../../musicboard/engine/range";
import { STYLE_NAME, VIBE_NAME, VIBES, type SongMood } from "../../musicboard/types";
import { protectedTag, sfxOf } from "../../sfxboard/engine/board";
import * as engine from "../playback/engine";
import { ElimReview } from "./ElimReview";
import { Hand } from "./Hand";
import { SongBrowser } from "./SongBrowser";
import { mmss } from "./SongDetail";

const lenOf = (p: Project, r: Pick<MusicRange, "startF" | "endF">) => mmss(f2ms(r.endF - r.startF, p.seq.fps));
const clipsText = (n: number) => `${n} clip${n === 1 ? "" : "s"}`;

function goNext(cur: MusicRange | null) {
  stopTrying();
  const n = nextRange(cur);
  if (n) void engine.seek(n.startF);
}

function VibeChip({ b }: { b: Board }) {
  const [open, setOpen] = useState(false);
  const mine = b.vibes[0]!.why[0] === "you chose it";
  const pick = (v: (typeof VIBES)[number] | null) => {
    setOpen(false);
    stopTrying();
    void setVibeHere(b, v);
  };
  return (
    <span className="sp-moment-wrap" onKeyDown={(e) => e.key === "Escape" && open && (e.stopPropagation(), setOpen(false))}>
      <button className={`chip sp-moment-chip ${mine ? "on" : ""}`} aria-haspopup="menu" aria-expanded={open} title={`${b.vibes[0]!.why.join(" · ")}. Click to change it.`} onClick={() => setOpen(!open)} data-testid="mb-vibe">
        Vibe: {VIBE_NAME[b.vibe]}
        {mine ? " (yours)" : ""} ▾
      </button>
      {open ? (
        <div className="menu sp-moment-menu" role="menu" data-testid="mb-vibe-menu">
          <div className="menu-label faint">What's happening here?</div>
          {VIBES.map((v) => (
            <button key={v} role="menuitemradio" aria-checked={b.vibe === v} className={`menu-item ${b.vibe === v ? "on" : ""}`} onClick={() => pick(v)} data-testid={`mb-vibe-${v}`}>
              <span>{VIBE_NAME[v]}</span>
              {b.vibe === v ? <span aria-hidden>✓</span> : null}
            </button>
          ))}
          {mine ? (
            <>
              <div className="menu-sep" />
              <button role="menuitem" className="menu-item" onClick={() => pick(null)} data-testid="mb-vibe-auto">
                <span>Back to what was detected</span>
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </span>
  );
}

/** "3 elims · 4 possible elims to check →", and how to get some when there are none. */
function ElimsLine({ p, b }: { p: Project; b: Board }) {
  const here = elimsIn(p, b.range);
  const sure = here.filter((e) => isElim(e.elim)).length;
  const poss = here.length - sure;
  const taught = useElims((s) => (s.book?.sounds.length ?? 0) > 0);
  const looked = useElims((s) => b.range.clips.every((c) => s.found[c.mediaKey]));
  const noGame = b.range.clips.some((c) => {
    const m = p.media.find((x) => x.key === c.mediaKey);
    return m && gameTrackOf(m) === null;
  });
  const busy = useApp((s) => s.jobs.some((j) => j.kind === "elims" && ["queued", "running", "held"].includes(j.status.state)));
  return (
    <div className="mb-elims" data-testid="mb-elims">
      <span className={`mb-cross ${sure ? "" : "possible"}`} aria-hidden />
      <span>{sure ? `${sure} elim${sure === 1 ? "" : "s"}` : "No elims marked here."}</span>
      {poss ? (
        <button className="link" onClick={() => (stopTrying(), useBoard.setState({ review: true }))} data-testid="mb-check">
          {poss} possible elim{poss === 1 ? "" : "s"} to check →
        </button>
      ) : null}
      {!sure && !poss ? <span className="faint">Put the playhead on one and press E.</span> : null}
      {busy ? (
        <span className="faint" role="status">
          Listening for elims…
        </span>
      ) : taught && !looked && !noGame ? (
        <button className="link" onClick={() => void findElims()} data-testid="mb-find">
          Listen for your elim sound
        </button>
      ) : taught && noGame ? (
        <span className="faint">{NO_GAME_TRACK}.</span>
      ) : !taught && sure ? (
        <span className="faint" title={NO_SOUND}>
          Right-click an elim to teach its sound.
        </span>
      ) : null}
    </div>
  );
}

function Kept({ p, b }: { p: Project; b: Board }) {
  const q = b.cue;
  if (!q) return null;
  const st = cueStates(p).get(q.id) ?? "ok";
  return (
    <div className={`mb-keptline ${st}`} data-testid="mb-keptline">
      <span aria-hidden>♪</span>
      <strong className="ellip">{q.songName}</strong>
      <span className="faint">{STYLE_NAME[q.style]}</span>
      {st === "edited" ? <span className="chip" title="You changed it by hand on the timeline, so Music Board leaves it alone">Edited by you</span> : null}
      {st === "moved" || st === "cut" ? (
        <>
          <span className="chip bad" title={st === "moved" ? "An edit moved an elim against the music" : "An edit took a piece out of the music"} data-testid="mb-outofsync">
            Out of sync
          </span>
          <button className="btn small" onClick={() => void resyncCue(q.id)} data-testid="mb-resync">
            Re-sync
          </button>
        </>
      ) : null}
      <span className="grow" />
      <button className="btn small ghost" onClick={() => unkeepSong(b)} title="Take it off the timeline">
        Take off
      </button>
    </div>
  );
}

function RangeBoard({ p, range }: { p: Project; range: MusicRange }) {
  // What boardNow reads besides the project.
  useMusicLib((s) => s.songs);
  useMusicLib((s) => s.grids);
  useBoard((s) => s.pools);
  useTaste((s) => s.loaded);
  useElims((s) => s.found);
  useCallout((s) => s.transcripts);
  useApp((s) => s.media);
  useSongPreview((s) => s.broken);
  const prefs = useMusicPrefs();
  const review = useBoard((s) => s.review);
  const failed = useBoard((s) => s.failed);
  const [browse, setBrowse] = useState<{ moods: SongMood[]; slot: number } | null>(null);
  const b = boardNow(p, range);
  const wider = widerFight(p, range);
  const rec = recordOf(p, range);
  useEffect(() => {
    if (!failed) void ensurePool(b);
  }, [b, failed]);
  useEffect(() => {
    setBrowse(null);
    useBoard.setState({ failed: null });
  }, [range.id]);
  const allowed = !b.ctx.guarded && range.clips.some((c) => (musicOf(p).overrides ?? []).includes(c.id) && protectedTag(c, sfxOf(p)) !== null);
  const next = () => goNext(range);

  const cards = browse ? (
    <SongBrowser b={b} slot={browse.slot} moods={browse.moods} onDone={() => setBrowse(null)} />
  ) : (
    <Hand p={p} b={b} browse={(moods, slot) => (stopTrying(), setBrowse({ moods, slot }))} next={next} />
  );
  const big = prefs.size === "big";
  return (
    <>
      <div className="row mb-range">
        <strong data-testid="mb-range">
          {clipsText(range.clipIds.length)} · {lenOf(p, range)}
        </strong>
        <span className="faint mono">at {hms(f2ms(range.startF, p.seq.fps))}</span>
        {b.tooShort ? null : <VibeChip b={b} />}
        {wider ? (
          <button className="btn small" onClick={() => openRange(wider.clipIds)} data-testid="mb-wider">
            Use the whole fight ({clipsText(wider.clipIds.length)}, {lenOf(p, wider)})
          </button>
        ) : null}
      </div>
      {b.ctx.guarded ? (
        <div className="sfx-guard sp-guard" data-testid="mb-guarded">
          <p>
            <strong>Protected.</strong> This clip is tagged {b.ctx.guardName}, so only calm music is dealt, with no drop.
          </p>
          <button className="btn small" onClick={() => allowMusicHere(b, true)} data-testid="mb-allow">
            Allow hype music here
          </button>
        </div>
      ) : allowed ? (
        <p className="faint">
          Hype music allowed on this protected clip.{" "}
          <button className="link" onClick={() => allowMusicHere(b, false)}>
            Protect it again
          </button>
        </p>
      ) : null}
      {b.ctx.analysed ? null : (
        <p className="faint" data-testid="mb-rough">
          Analysis still running; cards may change.
        </p>
      )}
      <ElimsLine p={p} b={b} />
      <Kept p={p} b={b} />
      {review ? (
        <ElimReview p={p} range={range} onDone={() => useBoard.setState({ review: false })} />
      ) : rec.none ? (
        <p className="sfx-clean" data-testid="mb-nomusic">
          No music here.{" "}
          <button className="link" onClick={() => wantMusicHere(b)}>
            Change
          </button>{" "}
          <button className="btn small primary" onClick={next}>
            Next range
          </button>
        </p>
      ) : b.tooShort && !browse && !b.hand.slots.some((s) => s.hash) ? (
        <div className="sp-none">
          <p className="dim" data-testid="mb-short">
            Too short for music. Select a longer stretch, or pick a song yourself.
          </p>
          <button className="btn small" onClick={() => setBrowse({ moods: [], slot: 0 })}>
            Browse library
          </button>
        </div>
      ) : big && !browse ? (
        <>
          <p className="dim">The cards are open in the middle of the screen.</p>
          {createPortal(
            <div className="scrim sp-overlay" data-testid="mb-overlay" onPointerDown={(e) => e.target === e.currentTarget && setMusicPrefs({ size: "inspector" })}>
              <div className="sp-overlay-box" role="dialog" aria-label="Music Board · Swipe Picks">
                <div className="row">
                  <h2 className="sp-overlay-title">Music Board · Swipe Picks</h2>
                  <span className="grow" />
                  <button className="btn small ghost" onClick={() => setMusicPrefs({ size: "inspector" })} data-testid="mb-small">
                    Show them in the panel
                  </button>
                </div>
                {cards}
              </div>
            </div>,
            document.body,
          )}
        </>
      ) : (
        cards
      )}
    </>
  );
}

export function MusicPanel() {
  const p = useApp((s) => s.h?.present);
  const sel = useApp((s) => s.sel);
  const lib = useMusicLib((s) => s.lib);
  const count = useMusicLib((s) => s.songs.length);
  const error = useMusicLib((s) => s.error);
  useBoard((s) => s.clipIds);
  useEffect(() => {
    void startMusicLib();
    void startElims();
    void loadTaste();
    return () => stopTrying();
  }, []);
  if (!p) return null;
  const range = rangeNow(p, sel);
  const waiting = fightsWithoutMusic(p);
  const scan = lib?.scan ?? null;
  return (
    <>
      <div className="panel-head sfx-head">
        <h2>Music Board · Swipe Picks</h2>
        <span className="grow" />
        {waiting.length && count ? (
          <button className="btn small ghost" onClick={() => goNext(range)} title="Jump to the next one" data-testid="mb-queue">
            ♪ {waiting.length} fight{waiting.length === 1 ? "" : "s"} without music
          </button>
        ) : null}
        <button className="btn small ghost" onClick={() => openDialog({ kind: "settings", tab: "music" })} title="Music Board settings" aria-label="Music Board settings">
          ⚙
        </button>
      </div>
      <div className="panel-body pad mb-panel" data-testid="mb-panel">
        {!backend.music ? (
          <p className="dim">Music Board reads your own music folders, so it needs the desktop app.</p>
        ) : error ? (
          <p className="dim" role="alert">
            Couldn't open your music library. {error}
          </p>
        ) : !lib ? (
          <p className="dim">Opening your music library…</p>
        ) : !lib.folders.length ? (
          <div className="sp-none" data-testid="mb-nofolder">
            <p>Point Music Board at your music folder.</p>
            <p className="faint">Songs are read where they are. Nothing is copied, changed or uploaded.</p>
            <button className="btn primary" onClick={() => void pickMusicFolder()} data-testid="mb-choose">
              Choose folder
            </button>
          </div>
        ) : (
          <>
            {scan ? (
              <p className="faint" role="status">
                Listening to your songs: {scan.done} of {scan.total}
              </p>
            ) : null}
            {!count ? (
              <p className="dim" role="status" data-testid="mb-nosongs">
                {lib.folders.some((f) => f.scannedAt === null && !f.offline) ? "Reading your music folder…" : "No songs found in your music folder. Add songs to it, or choose another one in Settings → Music Board."}
              </p>
            ) : range ? (
              <RangeBoard key={range.clipIds[0]} p={p} range={range} />
            ) : (
              <div className="sp-none" data-testid="mb-norange">
                <p className="dim">Select a clip, or several, and three songs that fit are dealt here.</p>
                {waiting.length ? (
                  <button className="btn" onClick={() => goNext(null)} data-testid="mb-first">
                    Start with the first fight
                  </button>
                ) : null}
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
