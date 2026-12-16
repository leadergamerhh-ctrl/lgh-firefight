/**
 * Renders the intro's effect clips (sketch moments, the comic burst) for the Premiere export (§B7/§B9). Each clip is
 * a background render job (low priority in the job queue, with progress in Jobs) written next to the XML; its name
 * carries a content hash, so an unchanged effect is reused, never re-rendered or replaced. A render that fails
 * leaves a marker instead and says why; the intro export still works.
 */
import { backend } from "../backend";
import type { Job } from "../backend/types";
import { fpsValue, type Project } from "../edit/model";
import type { Overlay } from "../export/cinematicXml";
import { useApp } from "../state/store";
import { CARD_H, CARD_W, cardLayout, renderCardPng, stickerLayout } from "./cardPng";
import type { Style } from "./styles";
import { effectSpecs, type EffectSpec } from "./treatments";
import type { IntroVersion } from "./types";

export const FX_NAME: Record<EffectSpec["kind"], string> = { sketch: "Sketch moment", comic: "Comic burst", behind: "Text behind subject (Experimental)" };

/** Resolves when the job finishes (done → true; failed or cancelled → its reason). */
export function waitJob(id: string, timeoutMs = 10 * 60_000): Promise<true | string> {
  return new Promise((resolve) => {
    let stop = () => {};
    const timer = window.setTimeout(() => {
      stop();
      resolve("took too long");
    }, timeoutMs);
    const check = (jobs: readonly Job[]) => {
      const j = jobs.find((x) => x.id === id);
      if (!j) return false;
      const st = j.status as { state: string; detail?: string };
      if (st.state === "done") resolve(true);
      else if (st.state === "failed") resolve(st.detail ?? "the render failed");
      else if (st.state === "cancelled") resolve("cancelled");
      else return false;
      window.clearTimeout(timer);
      stop();
      return true;
    };
    if (check(useApp.getState().jobs)) return;
    stop = useApp.subscribe((s) => void check(s.jobs));
  });
}

export function effectParams(spec: EffectSpec, p: Project, out: string, text?: string) {
  const fps = fpsValue(p.seq.fps);
  if (spec.kind === "behind") return { out, segments: [{ key: spec.mediaKey, inMs: spec.inMs, outMs: spec.outMs, audio: [], speed: spec.speed, effect: "behind" as const, text }], height: CARD_H, fps, reuse: true };
  if (spec.kind === "comic") return { out, segments: [], height: CARD_H, fps, comic: { frames: spec.frames.map((f) => ({ key: f.mediaKey, ms: f.ms, atMs: f.atMs })), durMs: spec.endMs - spec.startMs }, reuse: true };
  return { out, segments: [{ key: spec.mediaKey, inMs: spec.inMs, outMs: spec.outMs, audio: [], speed: spec.speed, effect: "sketch" as const, intensity: spec.intensity }], height: CARD_H, fps, reuse: true };
}

export async function renderEffects(p: Project, v: IntroVersion, style: Style, stem: string, offline: ReadonlySet<string>, onStep?: (msg: string) => void, tagline?: string): Promise<{ overlays: Overlay[]; notes: string[]; behindCards: number[] }> {
  const out: { overlays: Overlay[]; notes: string[]; behindCards: number[] } = { overlays: [], notes: [], behindCards: [] };
  const specs = effectSpecs(v, style, { projectName: p.name, tagline }).filter((s) => (s.kind === "comic" ? s.frames.every((f) => !offline.has(f.mediaKey)) : !offline.has(s.mediaKey)));
  if (!specs.length) return out;
  if (import.meta.env.VITE_WEB === "1") {
    out.notes.push("Effects are markers in the browser edition (the desktop app renders them).");
    return out;
  }
  for (const [i, spec] of specs.entries()) {
    const path = `${stem} - fx ${spec.kind} ${spec.hash}.mp4`;
    onStep?.(`Rendering ${i + 1} of ${specs.length} effects (${FX_NAME[spec.kind]})…`);
    try {
      // The title goes into the clip itself (between the background and the character): its picture first.
      let text: string | undefined;
      if (spec.kind === "behind") {
        if (!backend.exportWriteBytes) throw new Error("this edition can't write the title's picture");
        text = `${stem} - behind title ${spec.hash}.png`;
        const c = v.built!.cards[spec.card]!;
        await backend.exportWriteBytes(text, await renderCardPng(cardLayout({ kind: c.kind, slotId: c.slotId }, spec.face)));
      }
      const id = await backend.exportRender(effectParams(spec, p, path, text));
      const r = id ? await waitJob(id) : true;
      if (r !== true) throw new Error(r);
      out.overlays.push({ track: "Effects", path, name: FX_NAME[spec.kind], startMs: spec.startMs, endMs: spec.endMs, width: CARD_W, height: CARD_H, still: false });
      if (spec.kind === "behind") out.behindCards.push(spec.card);
      if (spec.kind === "comic" && spec.stickers.length && backend.exportWriteBytes) {
        const png = `${stem} - stickers ${spec.hash}.png`;
        await backend.exportWriteBytes(png, await renderCardPng(stickerLayout(spec.stickers)));
        out.overlays.push({ track: "Stickers", path: png, name: `Stickers: ${spec.stickers.join(" ")}`, startMs: spec.startMs, endMs: spec.endMs, width: CARD_W, height: CARD_H, still: true });
      }
    } catch (e) {
      out.notes.push(`${FX_NAME[spec.kind]} couldn't be rendered (${e instanceof Error ? e.message : e}); it's a marker instead.`);
    }
  }
  return out;
}
