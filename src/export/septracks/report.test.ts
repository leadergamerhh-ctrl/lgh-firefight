import { describe, expect, it } from "vitest";
import { parseWavReport, wavSummary } from "./report";

const item = (o: Partial<{ written: boolean; reused: boolean; skipped: string | null }>) => ({ fileName: "a.wav", path: "/x/a.wav", written: false, reused: false, bytes: 1, channels: 2, sampleRate: 48000, skipped: null, ...o });

describe("separate tracks report", () => {
  it("reads the job's result and says what happened", () => {
    const r = parseWavReport(JSON.stringify({ outDir: "/x", items: [item({ written: true }), item({ written: true }), item({ reused: true }), item({ skipped: "The recording is offline" })] }));
    expect(r).not.toBeNull();
    expect(wavSummary(r!)).toBe("2 WAVs written · 1 reused · 1 skipped");
    expect(wavSummary({ outDir: "/x", items: [item({ written: true })] })).toBe("1 WAV written");
    expect(wavSummary({ outDir: "/x", items: [] })).toBe("No WAVs");
  });
  it("isn't fooled by other results", () => {
    expect(parseWavReport(null)).toBeNull();
    expect(parseWavReport("C:\\Videos\\clip.mp4")).toBeNull();
    expect(parseWavReport('{"items":3}')).toBeNull();
  });
});
