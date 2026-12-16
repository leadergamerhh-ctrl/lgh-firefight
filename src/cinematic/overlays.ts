/**
 * Writes the intro's overlays next to its Premiere XML (§B9): one PNG per card with text, and one "look" PNG
 * (letterbox + vignette). File names start with the XML's own name (which contains " - Cinematic Open"), so the app
 * only ever refreshes its own files. Cards with no text yet become markers only. Browser edition: no files, markers.
 */
import { backend } from "../backend";
import { fpsValue, type Project } from "../edit/model";
import type { Overlay } from "../export/cinematicXml";
import { cardFace } from "./cards";
import { CARD_FPS, CARD_H, CARD_W, cardAnimated, cardAt, captionLayout, cardLayout, motionNote, renderCardPng, renderLookPng, type DrawOp } from "./cardPng";
import { toSrt, type Caption } from "./captions";
import { CARD_NAME } from "./exportPlan";
import type { Style } from "./styles";
import type { IntroVersion } from "./types";
import { cubeLut, effectSpecs, moodsUsed, MOOD_NAME } from "./treatments";
import { FX_NAME, renderEffects, waitJob } from "./effects";
import { dropBehindCards, fxHash } from "./treatments";

export interface OverlayResult {
  overlays: Overlay[];
  cardNotes: string[];
  notes: string[];
  extraMarkers: { name: string; comment: string; ms: number }[];
}

const safe = (s: string) => s.replace(/[\\/:*?"<>|]/g, "_");

/**
 * An animated card as a MOV with alpha (desktop): every frame drawn with `cardAt` into the cache, then one render job
 * makes the MOV. Its name carries a content hash, so an unchanged card is reused, never replaced. Null when this
 * edition can't (the caller keeps the PNG and the marker).
 */
async function writeAnimatedCard(ops: DrawOp[], face: Parameters<typeof cardAt>[1], durMs: number, seqFps: number, path: (hash: string) => string, onStep?: (msg: string) => void): Promise<string | null> {
  if (import.meta.env.VITE_WEB === "1" || !backend.cardFrame) return null;
  const hash = fxHash({ ops, face, durMs, fps: CARD_FPS, seqFps, v: 1 });
  const out = path(hash);
  const count = Math.max(1, Math.round((durMs / 1000) * CARD_FPS));
  let last = "";
  let bytes: Uint8Array = new Uint8Array();
  for (let i = 0; i < count; i++) {
    const f = cardAt(ops, face, (i * 1000) / CARD_FPS, durMs);
    const key = JSON.stringify(f);
    // Once the animation has settled the frames repeat: drawn once, sent again.
    if (key !== last) bytes = await renderCardPng(f.ops, CARD_W, CARD_H, f.alpha);
    last = key;
    await backend.cardFrame(hash, i, bytes);
    if (i % 15 === 0) onStep?.(`Drawing ${out.split(/[\\/]/).pop()} (${Math.round((i / count) * 100)} %)…`);
  }
  const id = await backend.exportRender({ out, segments: [], height: CARD_H, fps: seqFps, frames: { set: hash, fps: CARD_FPS, count }, reuse: true });
  const r = id ? await waitJob(id) : true;
  if (r !== true) throw new Error(r);
  return out;
}

export async function writeOverlays(p: Project, v: IntroVersion, style: Style, xmlPath: string, tagline?: string, onStep?: (msg: string) => void): Promise<OverlayResult> {
  const built = v.built;
  const out: OverlayResult = { overlays: [], cardNotes: [], notes: [], extraMarkers: [] };
  if (!built) return out;
  const stem = xmlPath.replace(/\.xml$/i, "");
  const write = backend.exportWriteBytes?.bind(backend);
  let blank = 0;
  for (const [i, c] of built.cards.entries()) {
    const face = cardFace(c, v, { projectName: p.name, tagline });
    if (!face.lines.length) {
      if (c.kind !== "end") blank++;
      out.cardNotes.push(c.kind === "end" ? "" : "no text yet");
      continue;
    }
    const motion = motionNote(face);
    const name = `${CARD_NAME[c.kind] ?? c.kind}: ${face.lines.join(" ")}`;
    const ops = cardLayout(c, face);
    if (cardAnimated(face)) {
      try {
        const mov = await writeAnimatedCard(ops, face, c.endMs - c.startMs, fpsValue(p.seq.fps), (h) => `${stem} - card ${i + 1} ${safe(CARD_NAME[c.kind] ?? c.kind)} ${h}.mov`, onStep);
        if (mov) {
          out.cardNotes.push(`"${face.lines.join(" / ")}" · animated (MOV with alpha)`);
          out.overlays.push({ track: "Cards", path: mov, name, startMs: c.startMs, endMs: c.endMs, width: CARD_W, height: CARD_H, still: false });
          continue;
        }
      } catch (e) {
        out.notes.push(`The ${CARD_NAME[c.kind] ?? c.kind} card's animation couldn't be made (${e instanceof Error ? e.message : e}); it's a still PNG instead.`);
      }
    }
    out.cardNotes.push(`"${face.lines.join(" / ")}"${motion ? ` · ${motion}` : ""}`);
    if (!write) continue;
    const path = `${stem} - card ${i + 1} ${safe(CARD_NAME[c.kind] ?? c.kind)}.png`;
    await write(path, await renderCardPng(ops));
    out.overlays.push({ track: "Cards", path, name, startMs: c.startMs, endMs: c.endMs, width: CARD_W, height: CARD_H, still: true });
  }
  if (write && (style.letterbox || style.vignette > 0)) {
    const path = `${stem} - look.png`;
    await write(path, await renderLookPng(style.letterbox, style.vignette));
    out.overlays.push({ track: "Look", path, name: `${style.letterbox ? "Letterbox 2.39:1" : ""}${style.letterbox && style.vignette ? " + " : ""}${style.vignette ? "vignette" : ""}`, startMs: 0, endMs: built.lengthMs, width: CARD_W, height: CARD_H, still: true });
  }
  if (blank) out.notes.push(`${blank === 1 ? "1 card has" : `${blank} cards have`} no text yet (a marker only).`);
  if (!write && built.cards.length) out.notes.push("Cards and the letterbox are markers in the browser edition (the desktop app writes them as PNGs).");
  return out;
}

/**
 * Everything the intro's Premiere export needs next to its XML: card and look PNGs, one .cube LUT per colour mood
 * (with markers saying where each goes), and the effect clips (rendered in the background, or markers if a render
 * fails). `xmlPath` must be the intro's own file (its name contains " - Cinematic Open").
 */
export async function introAssets(p: Project, v: IntroVersion, style: Style, xmlPath: string, offline: ReadonlySet<string>, tagline?: string, onStep?: (msg: string) => void, captions: readonly Caption[] = []): Promise<OverlayResult> {
  const out = await writeOverlays(p, v, style, xmlPath, tagline, onStep);
  const built = v.built;
  if (!built) return out;
  const stem = xmlPath.replace(/\.xml$/i, "");
  const file = (s: string) => s.split(/[\\/]/).pop()!;
  const cap = await writeCaptions(v, stem, captions);
  out.overlays.push(...cap.overlays);
  out.notes.push(...cap.notes);
  out.extraMarkers.push(...cap.markers);
  for (const { mood, ranges } of moodsUsed(built)) {
    if (mood === "natural") continue;
    const lut = `${stem} - ${MOOD_NAME[mood]} LUT.cube`;
    await backend.exportWrite(lut, cubeLut(mood));
    for (const [a, b] of ranges) out.extraMarkers.push({ name: `Look: ${MOOD_NAME[mood]}`, comment: `Put ${file(lut)} on an adjustment layer from here for ${((b - a) / 1000).toFixed(1)} s (Lumetri → Creative → Look)`, ms: a });
  }
  const fx = await renderEffects(p, v, style, stem, offline, onStep, tagline);
  out.overlays = dropBehindCards(out.overlays, built.cards, fx.behindCards);
  out.overlays.push(...fx.overlays);
  out.notes.push(...fx.notes);
  for (const i of fx.behindCards) out.extraMarkers.push({ name: "Text behind subject", comment: `Experimental: the ${CARD_NAME[built.cards[i]!.kind] ?? "card"} text is inside the effect clip (behind the character). Turn it off in the Cinematic Open tab if the cut-out looks wrong.`, ms: built.cards[i]!.startMs });
  for (const s of effectSpecs(v, style, { projectName: p.name, tagline })) if (!fx.overlays.some((o) => o.path.includes(s.hash))) out.extraMarkers.push({ name: FX_NAME[s.kind], comment: `${FX_NAME[s.kind]} here (not rendered: see the export notes)`, ms: s.startMs });
  return out;
}

/** Captions next to the intro's XML: an SRT sidecar always, and one transparent PNG per caption (desktop). */
export async function writeCaptions(v: IntroVersion, stem: string, captions: readonly Caption[]): Promise<{ overlays: Overlay[]; notes: string[]; markers: OverlayResult["extraMarkers"] }> {
  const res: { overlays: Overlay[]; notes: string[]; markers: OverlayResult["extraMarkers"] } = { overlays: [], notes: [], markers: [] };
  const set = v.narration?.captions;
  if (!set?.on || !captions.length) return res;
  const srt = `${stem} - captions.srt`;
  await backend.exportWrite(srt, toSrt(captions));
  res.notes.push(`Captions: ${srt.split(/[\\/]/).pop()} (import it in Premiere's Captions panel, or use the PNGs on the Captions track).`);
  const write = backend.exportWriteBytes?.bind(backend);
  if (!write) return res;
  for (const [i, c] of captions.entries()) {
    const path = `${stem} - caption ${String(i + 1).padStart(2, "0")}.png`;
    await write(path, await renderCardPng(captionLayout(c.text, set.preset, set.y, set.size ?? 1)));
    res.overlays.push({ track: "Captions", path, name: `Caption: ${c.text}`, startMs: c.startMs, endMs: Math.max(c.endMs, c.startMs + 100), width: CARD_W, height: CARD_H, still: true });
  }
  if (set.preset === "briefing" && captions.some((c) => !c.edited && c.words.length > 1)) res.markers.push({ name: "Captions", comment: "Briefing captions: each phrase's words appear as spoken (the PNG is the whole phrase; the SRT has the timings)", ms: captions[0]!.startMs });
  return res;
}
