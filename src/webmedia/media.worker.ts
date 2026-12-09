/// <reference lib="webworker" />
/** Web edition: reads and analyses recordings off the interface thread. One job at a time, as on the desktop. */
import { Cancelled, analyse, type AnalysisOut } from "./analyse";
import { demuxMkv } from "./mkv";
import { demuxMp4 } from "./mp4";
import { blobSource, type Demuxed } from "./types";

export type MediaIn =
  | { op: "index"; id: string; file: File; kind: "mp4" | "mkv" }
  | { op: "analyse"; id: string; file: File; demux: Demuxed }
  | { op: "cancel"; id: string }
  | { op: "hold"; on: boolean };

export type MediaOut =
  | { id: string; type: "progress"; f: number }
  | { id: string; type: "indexed"; demux: Demuxed }
  | { id: string; type: "analysed"; out: AnalysisOut }
  | { id: string; type: "cancelled" }
  | { id: string; type: "failed"; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const cancelled = new Set<string>();
let hold = false;

function ctlFor(id: string) {
  let last = 0;
  return {
    progress(f: number) {
      const now = performance.now();
      if (now - last < 250 && f < 1) return;
      last = now;
      ctx.postMessage({ id, type: "progress", f } satisfies MediaOut);
    },
    async check() {
      while (hold && !cancelled.has(id)) await new Promise((r) => setTimeout(r, 150));
      if (cancelled.has(id)) throw new Cancelled();
    },
  };
}

ctx.onmessage = async (e: MessageEvent<MediaIn>) => {
  const m = e.data;
  if (m.op === "cancel") return void cancelled.add(m.id);
  if (m.op === "hold") return void (hold = m.on);
  const ctl = ctlFor(m.id);
  try {
    if (m.op === "index") {
      const src = blobSource(m.file);
      const demux = m.kind === "mkv" ? await demuxMkv(src, { onProgress: ctl.progress, check: ctl.check }) : await demuxMp4(src);
      ctx.postMessage({ id: m.id, type: "indexed", demux } satisfies MediaOut);
    } else {
      const out = await analyse(m.file, m.demux, ctl);
      ctx.postMessage({ id: m.id, type: "analysed", out } satisfies MediaOut, [out.lanes, ...out.waves.filter((w): w is ArrayBuffer => !!w)]);
    }
  } catch (err) {
    if (err instanceof Cancelled) ctx.postMessage({ id: m.id, type: "cancelled" } satisfies MediaOut);
    else ctx.postMessage({ id: m.id, type: "failed", message: err instanceof Error ? err.message : String(err) } satisfies MediaOut);
  } finally {
    cancelled.delete(m.id);
  }
};
