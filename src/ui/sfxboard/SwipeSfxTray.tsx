/**
 * Swipe review, "pick sounds right away": a compact tray of up to 3 sound ideas under the card of a funny clip.
 * Tab into it, Enter (or a click) approves the focused idea, Esc leaves them pending. It never blocks a swipe.
 */
import { useRef } from "react";
import { f2ms, type Clip, type Project } from "../../edit/model";
import { clock } from "../../sfxboard/engine/cues";
import { approveIdea, ideasNow } from "../../sfxboard/actions";
import { clipState, isFunny, sfxOf } from "../../sfxboard/engine/board";
import { previewSound, stopPreview } from "../../sfxboard/preview";
import { useSfx } from "../../sfxboard/store";
import { CATEGORY_NAME } from "../../sfxboard/types";

export function SwipeSfxTray({ p, clip, approve }: { p: Project; clip: Clip; approve: (f: () => void) => void }) {
  useSfx((s) => s.sounds);
  useSfx((s) => s.taste);
  const box = useRef<HTMLDivElement>(null);
  if (!isFunny(clip, sfxOf(p))) return null;
  const st = clipState(p, clip);
  if (st !== "needs" && st !== "rejected") return null;
  const r = ideasNow(p, clip);
  const m = p.media.find((x) => x.key === clip.mediaKey);
  const inMs = m ? f2ms(clip.inF, m.fps) : 0;
  if (!r.ideas.length) return null;
  return (
    <div
      className="swipe-sfx-tray"
      ref={box}
      role="group"
      aria-label="Sound ideas for this funny clip"
      data-testid="swipe-sfx-tray"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          // Leave them pending: back to swiping.
          e.preventDefault();
          e.stopPropagation();
          stopPreview();
          (document.activeElement as HTMLElement | null)?.blur();
        }
      }}
    >
      <p className="faint tray-hint">♪ Sounds for this funny clip: Tab to one, Enter approves, Esc leaves them for later.</p>
      {r.ideas.slice(0, 3).map((i) => (
        <button
          key={i.sound.id + i.cue.srcMs}
          className="tray-card"
          onClick={() => approve(() => void approveIdea(clip.id, i))}
          onKeyDown={(e) => {
            if (e.key !== "p" && e.key !== "P") return;
            e.preventDefault();
            e.stopPropagation();
            previewSound(i.sound.id, { startMs: i.soundStartMs, gainDb: i.gainDb, maxMs: 2500 });
          }}
          onBlur={stopPreview}
          title={`${i.why}. Enter approves, P previews, Esc leaves it pending.`}
          data-testid="swipe-sfx-idea"
        >
          <span className="ellipsis">♪ {i.sound.name}</span>
          <span className="faint ellipsis">{CATEGORY_NAME[i.sound.category]} · {clock(Math.max(0, i.cue.srcMs - inMs))} in</span>
        </button>
      ))}
    </div>
  );
}
