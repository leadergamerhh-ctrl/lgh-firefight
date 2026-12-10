/**
 * Browser edition helpers (`npm run build:web`, published as a claude.ai artifact). Files are handed to the viewer through
 * the artifact's `downloads` capability. It only accepts common file types, so Premiere XML, EDL and .firefight
 * projects travel inside a small .zip (stored, not compressed). Opening a project accepts the .zip or the bare file.
 */

type Downloads = { save(r: { filename: string; data: string | Blob | ArrayBuffer | ArrayBufferView }): Promise<{ status: string }> };
type ClaudeHost = { use?: (name: string) => Promise<unknown> };

let dl: Promise<Downloads | null> | null = null;
function downloads(): Promise<Downloads | null> {
  const c = (window as unknown as { claude?: ClaudeHost }).claude;
  dl ??= c?.use ? (c.use("downloads") as Promise<Downloads | null>).catch(() => null) : Promise.resolve(null);
  return dl;
}

/** True when the viewer can be handed a file (inside claude.ai). Outside it, files stay in this page only. */
export async function canDownload() {
  return !!(await downloads());
}

const DIRECT = /\.(csv|txt|json|md|html|zip)$/i;

/** Offers `name` (with `text` as its contents) to the viewer. Types the viewer can't receive directly go in a .zip. */
export async function offerFile(name: string, text: string): Promise<"saved" | "kept"> {
  const d = await downloads();
  if (!d) {
    // Inside claude.ai without the downloads permission: the file stays in this page. In an ordinary browser tab
    // (the same build opened outside claude.ai), a normal download works.
    if ((window as unknown as { claude?: ClaudeHost }).claude) return "kept";
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/octet-stream" }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    return "saved";
  }
  const direct = DIRECT.test(name);
  const filename = direct ? name : `${name}.zip`;
  const data: string | Blob = direct ? text : zipStore([{ name, data: new TextEncoder().encode(text) }]);
  try {
    await d.save({ filename, data });
    return "saved";
  } catch (e) {
    const code = (e as { code?: string })?.code;
    if (code === "declined") throw new Error("Download cancelled.", { cause: e });
    if (code === "rate_limited") throw new Error("Another download is waiting for you to confirm. Try again in a moment.", { cause: e });
    throw new Error("Files can't be saved in this view. Open the page in a browser on a computer to download.", { cause: e });
  }
}

// ---------------------------------------------------------------- tiny ZIP (store only)

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(b: Uint8Array) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A ZIP archive with each file stored as is (method 0). Enough for one text file, readable everywhere. */
export function zipStore(files: { name: string; data: Uint8Array }[]): Blob {
  const parts: BlobPart[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const f of files) {
    const name = new TextEncoder().encode(f.name);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(local.buffer, name, f.data as BlobPart);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(12, time, true);
    cen.setUint16(14, date, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, f.data.length, true);
    cen.setUint32(24, f.data.length, true);
    cen.setUint16(28, name.length, true);
    cen.setUint32(42, offset, true);
    const c = new Uint8Array(46 + name.length);
    c.set(new Uint8Array(cen.buffer), 0);
    c.set(name, 46);
    central.push(c);
    offset += 30 + name.length + f.data.length;
  }
  const size = central.reduce((a, c) => a + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...(central as BlobPart[]), end.buffer], { type: "application/zip" });
}

/** Reads the stored (uncompressed) files of a ZIP made by {@link zipStore}. Compressed entries are reported, not guessed. */
export function unzipStored(buf: ArrayBuffer): { name: string; data: Uint8Array }[] {
  const v = new DataView(buf);
  const out: { name: string; data: Uint8Array }[] = [];
  let p = 0;
  while (p + 30 <= buf.byteLength && v.getUint32(p, true) === 0x04034b50) {
    const method = v.getUint16(p + 8, true);
    const size = v.getUint32(p + 18, true);
    const nlen = v.getUint16(p + 26, true);
    const xlen = v.getUint16(p + 28, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, p + 30, nlen));
    const start = p + 30 + nlen + xlen;
    if (method !== 0) throw new Error(`${name} is compressed inside the zip. Unzip it first, then open the .eclipse (or .firefight) file.`);
    out.push({ name, data: new Uint8Array(buf.slice(start, start + size)) });
    p = start + size;
  }
  return out;
}

/** Lets the viewer pick a .firefight project (or the .zip it was downloaded in). Resolves null if they cancel. */
export function pickProjectFile(): Promise<{ name: string; text: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".eclipse,.firefight,.zip,.json";
    input.addEventListener("cancel", () => resolve(null));
    input.addEventListener("change", () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      void f.arrayBuffer().then(
        (buf) => {
          try {
            if (/\.zip$/i.test(f.name)) {
              const inner = unzipStored(buf).find((x) => /\.(eclipse|firefight|json)$/i.test(x.name));
              if (!inner) throw new Error("That zip has no .eclipse or .firefight project in it.");
              resolve({ name: inner.name.split("/").pop()!, text: new TextDecoder().decode(inner.data) });
            } else resolve({ name: f.name, text: new TextDecoder().decode(buf) });
          } catch (e) {
            resolve({ name: f.name, text: `\u0000${e instanceof Error ? e.message : e}` });
          }
        },
        () => resolve(null),
      );
    });
    input.click();
  });
}

/** Opens the browser's file picker. Resolves null if the viewer cancels. `folder` picks a whole folder instead. */
export function pickFiles(o: { accept?: string; multiple?: boolean; folder?: boolean }): Promise<File[] | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    if (o.accept) input.accept = o.accept;
    input.multiple = !!o.multiple;
    if (o.folder) input.webkitdirectory = true;
    input.addEventListener("cancel", () => resolve(null));
    input.addEventListener("change", () => resolve(input.files?.length ? [...input.files] : null));
    input.click();
  });
}
