// The track menu (right-click a track header) and the "+ Add track" menu: every item must work with a REAL mouse
// click. These menus sit inside the click-through header strip, so a click that falls through shows up here.
import { expect, test, type Page } from "@playwright/test";
import { openSession, state } from "./helpers";

const names = (page: Page) => state<string[]>(page, "p.tracks.map((t) => t.name)");
const track = (page: Page, name: string) => state<Record<string, unknown>>(page, `p.tracks.find((t) => t.name === ${JSON.stringify(name)})`);

async function addTrack(page: Page, template: string) {
  await page.getByTestId("add-track").click();
  await expect(page.getByTestId("add-track-menu")).toBeVisible();
  await page.getByTestId("add-track-menu").getByRole("button", { name: template }).click();
  await expect(page.getByTestId("add-track-menu")).toHaveCount(0);
}
const lastHead = async (page: Page) => {
  const n = (await names(page)).length;
  return page.getByTestId(`thead-${n - 1}`);
};

test("+ Add track opens its menu and Music adds a Music track", async ({ page }) => {
  await openSession(page);
  const before = (await names(page)).length;
  await addTrack(page, "Music");
  expect(await names(page)).toHaveLength(before + 1);
  expect((await names(page)).includes("Music")).toBe(true);
});

test("every item in the track menu works with a real click", async ({ page }) => {
  await openSession(page);
  await addTrack(page, "Music");
  const open = async () => {
    await (await lastHead(page)).click({ button: "right" });
    await expect(page.getByTestId("track-menu")).toBeVisible();
    return page.getByTestId("track-menu");
  };

  // Rename
  let m = await open();
  await m.getByTestId("track-menu-rename").click();
  await page.getByTestId("track-rename").fill("Beats");
  await page.keyboard.press("Enter");
  await expect.poll(() => names(page).then((n) => n.includes("Beats"))).toBe(true);

  // Colour swatch (menu stays open)
  m = await open();
  const sw = m.locator(".swatch").nth(2);
  await sw.click();
  await expect(m).toBeVisible();
  await expect.poll(async () => (await track(page, "Beats")).colour).not.toBe(undefined);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("track-menu")).toHaveCount(0);

  // Heights and collapse
  m = await open();
  await m.getByTestId("height-L").click();
  await expect.poll(async () => (await track(page, "Beats")).height).toBe("L");
  await m.getByTestId("height-S").click();
  await expect.poll(async () => (await track(page, "Beats")).height).toBe("S");
  await m.getByTestId("collapse").click();
  await expect.poll(async () => (await track(page, "Beats")).collapsed).toBe(true);
  await expect(m.getByTestId("collapse")).toHaveText("Expand");
  await m.getByTestId("collapse").click();
  await expect.poll(async () => (await track(page, "Beats")).collapsed).toBe(false);
  await page.keyboard.press("Escape");

  // Switch off / on (closes the menu)
  m = await open();
  await m.getByTestId("track-menu-include").click();
  await expect(page.getByTestId("track-menu")).toHaveCount(0);
  await expect.poll(async () => (await track(page, "Beats")).include).toBe(false);
  m = await open();
  await expect(m.getByTestId("track-menu-include")).toContainText("Switch on");
  await m.getByTestId("track-menu-include").click();
  await expect.poll(async () => (await track(page, "Beats")).include).toBe(true);

  // Duplicate
  const n0 = (await names(page)).length;
  m = await open();
  await m.getByTestId("track-menu-duplicate").click();
  await expect.poll(async () => (await names(page)).length).toBe(n0 + 1);

  // Move up / Move down change the order (find the header by name each time)
  const headOf = async (name: string) => page.getByTestId(`thead-${(await names(page)).indexOf(name)}`);
  const order0 = await names(page);
  await (await headOf("Beats")).click({ button: "right" });
  await page.getByTestId("track-menu").getByRole("button", { name: /Move up/ }).click();
  await expect.poll(async () => (await names(page)).join()).not.toBe(order0.join());
  const order1 = await names(page);
  await (await headOf("Beats")).click({ button: "right" });
  await page.getByTestId("track-menu").getByRole("button", { name: /Move down/ }).click();
  await expect.poll(async () => (await names(page)).join()).not.toBe(order1.join());

  // Add … track below
  const n1 = (await names(page)).length;
  await page.getByTestId(`thead-${(await names(page)).indexOf("Beats")}`).click({ button: "right" });
  await page.getByTestId("track-menu").getByRole("button", { name: "Add SFX track below" }).click();
  await expect.poll(async () => (await names(page)).length).toBe(n1 + 1);

  // Delete (empty track: no confirm)
  const n2 = (await names(page)).length;
  await page.getByTestId(`thead-${(await names(page)).indexOf("Beats")}`).click({ button: "right" });
  await page.getByTestId("track-menu-delete").click();
  await expect.poll(async () => (await names(page)).length).toBe(n2 - 1);
  expect((await names(page)).includes("Beats")).toBe(false);
});

test("Delete track with clips asks first, and Ctrl+Z brings it back", async ({ page }) => {
  await openSession(page);
  await addTrack(page, "Music");
  const id = await state<string>(page, "p.tracks[p.tracks.length - 1].id");
  await page.evaluate((tid) => {
    const w = window as unknown as { __ffApp: { getState(): { h: { present: Record<string, unknown> } }; setState(p: object): void } };
    const s = w.__ffApp.getState();
    const p = s.h.present as { audioClips?: unknown[] };
    p.audioClips = [...(p.audioClips ?? []), { id: "ac-test", trackId: tid, mediaKey: "x", seqStartFrames: 0, srcInF: 0, srcOutF: 30, gain: 1, name: "t" }];
    w.__ffApp.setState({});
  }, id);
  const n0 = (await names(page)).length;
  await (await lastHead(page)).click({ button: "right" });
  await page.getByTestId("track-menu-delete").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Delete track" }).click();
  await expect.poll(async () => (await names(page)).length).toBe(n0 - 1);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await names(page)).length).toBe(n0);
});

test("a click outside closes the menu, and so does Escape", async ({ page }) => {
  await openSession(page);
  await page.getByTestId("add-track").click();
  await expect(page.getByTestId("add-track-menu")).toBeVisible();
  await page.mouse.click(600, 120);
  await expect(page.getByTestId("add-track-menu")).toHaveCount(0);
  await page.getByTestId("thead-0").click({ button: "right" });
  await expect(page.getByTestId("track-menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("track-menu")).toHaveCount(0);
});

for (const mode of ["full", "reduce", "off"] as const) {
  test(`menus work with Motion = ${mode}`, async ({ page }) => {
    await openSession(page);
    await page.evaluate((m) => document.documentElement.setAttribute("data-motion", m), mode);
    const before = (await names(page)).length;
    await addTrack(page, "Extra");
    expect(await names(page)).toHaveLength(before + 1);
    await (await lastHead(page)).click({ button: "right" });
    await page.getByTestId("height-L").click();
    await expect.poll(async () => (await state<string[]>(page, "p.tracks.map((t) => t.height)")).includes("L")).toBe(true);
  });
}
