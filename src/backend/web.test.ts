import { crc32, unzipStored, zipStore } from "./web";

async function bytes(b: Blob): Promise<ArrayBuffer> {
  if (typeof b.arrayBuffer === "function") return b.arrayBuffer();
  return new Promise((res) => {
    const r = new FileReader();
    r.onload = () => res(r.result as ArrayBuffer);
    r.readAsArrayBuffer(b);
  });
}

describe("browser edition zip", () => {
  it("computes the standard CRC-32", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("round-trips a project through a stored zip, byte for byte", async () => {
    const text = JSON.stringify({ name: "Squad wins — ünïcode", clips: [1, 2, 3] });
    const zip = zipStore([{ name: "Squad wins.firefight", data: new TextEncoder().encode(text) }]);
    const buf = await bytes(zip);
    const v = new DataView(buf);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    expect(v.getUint32(buf.byteLength - 22, true)).toBe(0x06054b50);
    const out = unzipStored(buf);
    expect(out).toHaveLength(1);
    expect(out[0]!.name).toBe("Squad wins.firefight");
    expect(new TextDecoder().decode(out[0]!.data)).toBe(text);
  });

  it("refuses compressed entries instead of guessing", () => {
    const buf = new ArrayBuffer(40);
    const v = new DataView(buf);
    v.setUint32(0, 0x04034b50, true);
    v.setUint16(8, 8, true); // deflate
    v.setUint16(26, 1, true);
    expect(() => unzipStored(buf)).toThrow(/compressed/);
  });
});
