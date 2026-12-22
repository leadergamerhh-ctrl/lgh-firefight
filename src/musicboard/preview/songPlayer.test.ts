import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../backend", () => ({ backend: { music: null } }));

import { useApp } from "../../state/store";
import { useMusicLib } from "../library/store";
import type { Song } from "../types";
import { forgetBroken, markBroken, useSongPreview } from "./songPlayer";

describe("a song that can't be played", () => {
  beforeEach(() => {
    forgetBroken();
    useApp.setState({ toasts: [] });
    useMusicLib.setState({ songs: [{ hash: "h1", key: "k1", name: "night_run" } as Song] });
  });
  it("is named once, in plain words, and left out until a rescan", () => {
    markBroken("h1");
    markBroken("h1");
    const said = useApp.getState().toasts.map((t) => t.text);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('Can\'t play "night_run"');
    expect(useSongPreview.getState().broken).toEqual(["h1"]);
    forgetBroken();
    expect(useSongPreview.getState().broken).toEqual([]);
  });
});
