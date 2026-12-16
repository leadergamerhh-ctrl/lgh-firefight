// 2.3: the Tracks dialog with an 8-track OBS recording (the most OBS can record): every track listed with its
// own role, switch and name; OK puts every included track on the timeline as named (a switched-off track is left
// off the timeline, as the dialog says).
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Role } from "../../core/types";
import { emptyProject, media } from "../../edit/testkit";
import { syncTable } from "../../tracks/trackTable";

vi.mock("../../backend", () => ({
  backend: new Proxy({}, { get: (_t, k) => (k === "cacheUrl" ? () => "" : async () => null) }),
}));

const { useApp } = await import("../../state/store");
const { start } = await import("../../edit/history");
const { TracksDialog } = await import("./Tracks");

const ROLES8: Role[] = ["mix", "mic", "game", "party", "music", "other", "other", "other"];
const TITLES = ["Mix", "Mic", "Game", "Discord", "Spotify", "Alerts", "Browser", "Spare"];

afterEach(cleanup);

describe("Tracks dialog, 8-track recording", () => {
  it("lists all eight tracks; OK places every included one with the chosen names and roles", () => {
    const m = { ...media("rec8"), tracks: ROLES8.map((_, index) => ({ index, codec: "aac", channels: 2, title: TITLES[index] })), roles: ROLES8, gains: ROLES8.map(() => 1) };
    useApp.setState({ h: start(syncTable({ ...emptyProject(), media: [m] }, [m.key])), media: {} });
    render(<TracksDialog keys={[m.key]} />);
    for (let i = 0; i < 8; i++) expect(screen.getByTestId(`track-row-${i}`)).toBeTruthy();
    expect(screen.queryByTestId("track-row-8")).toBeNull();
    fireEvent.change(screen.getByTestId("role-5"), { target: { value: "mic" } });
    fireEvent.change(screen.getByTestId("tname-7"), { target: { value: "Backup mic" } });
    fireEvent.click(screen.getByTestId("include-6"));
    fireEvent.click(screen.getByTestId("tracks-ok"));
    const p = useApp.getState().h!.present;
    const rec = (p.tracks ?? []).filter((t) => t.kind !== "free");
    const streams = rec.flatMap((t) => t.sources.filter((x) => x.mediaKey === m.key).map((x) => x.stream)).sort();
    expect(streams).toEqual([0, 1, 2, 3, 4, 5, 7]);
    expect(rec.find((t) => t.sources.some((x) => x.stream === 7))!.name).toBe("Backup mic");
    expect(p.media[0]!.roles[5]).toBe("mic");
    expect(p.media[0]!.include?.[6]).toBe(false);
  });

  it("with nothing changed, OK gives eight timeline tracks named from the file", () => {
    const m = { ...media("rec8b"), tracks: ROLES8.map((_, index) => ({ index, codec: "aac", channels: 2, title: TITLES[index] })), roles: ROLES8, gains: ROLES8.map(() => 1) };
    useApp.setState({ h: start(syncTable({ ...emptyProject(), media: [m] }, [m.key])), media: {} });
    render(<TracksDialog keys={[m.key]} />);
    fireEvent.click(screen.getByTestId("tracks-ok"));
    const rec = (useApp.getState().h!.present.tracks ?? []).filter((t) => t.kind !== "free");
    expect(rec).toHaveLength(8);
    expect(rec.flatMap((t) => t.sources.map((x) => x.stream)).sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
});
