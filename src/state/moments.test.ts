import { describe, expect, it, vi } from "vitest";

vi.mock("../backend", () => ({
  backend: new Proxy({}, { get: (_t, k) => (k === "cacheUrl" ? () => "" : async () => null) }),
}));

describe("signature moments", () => {
  it("fire when Motion is Full and stay quiet when it is Reduced or Off", async () => {
    const { moment, useApp } = await import("./store");
    useApp.setState({ prefs: { ...useApp.getState().prefs, reduceMotion: false } });
    moment("corona");
    expect(useApp.getState().moments.corona).toBeGreaterThan(0);
    const before = useApp.getState().moments.sweep;
    useApp.setState({ prefs: { ...useApp.getState().prefs, reduceMotion: true } });
    moment("sweep");
    expect(useApp.getState().moments.sweep).toBe(before);
  });
});
