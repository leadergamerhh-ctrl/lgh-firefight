/**
 * Updates in the real interface (mock backend standing in for the installers page). The card offers a newer version
 * a few seconds after start, shows what's new, saves the project before installing, and respects Later, Skip and the
 * Settings switch. The page itself never goes off-site: the check runs in the desktop side.
 */
import { expect, test, type Page } from "@playwright/test";
import { offsite, openSession, state, watchRequests } from "./helpers";

type FF = { update?: object; updateChecks?: number; installed?: string; settings: Record<string, unknown>; files: Record<string, string>; savePath?: string };
const ff = (page: Page) => page.evaluate(() => (window as unknown as { __ff: FF }).__ff);

const AVAILABLE = { status: "available", current: "1.0.0-mock", version: "1.1.16", notes: "• Firefight updates itself\n• Callout writes down words faster", date: "2026-12-10 12:00:00 +00:00", canInstall: true, page: "github.com/leadergamerhh-ctrl/lgh-firefight-releases/releases/latest" };

async function start(page: Page, update: object | null, settings: object = { introSeen: true }) {
  await page.addInitScript(
    ([u, s]) => {
      const w = window as unknown as { __ff: object };
      w.__ff = { files: {}, exports: {}, jobsSpeed: 4, settings: s, deleted: [], ...(u ? { update: u } : {}) };
    },
    [update, settings] as const,
  );
}

test("a newer version is offered after start; What's new; Update now saves the project first, then installs", async ({ page }) => {
  const urls = watchRequests(page);
  await start(page, AVAILABLE);
  await openSession(page);
  const card = page.getByTestId("update-card");
  await expect(card).toBeVisible({ timeout: 10_000 });
  await expect(card).toContainText("Eclipse Slash 1.1.16");
  await expect(card).toContainText("you have 1.0.0-mock");
  await page.getByTestId("update-whats-new").click();
  await expect(page.getByTestId("update-notes").locator("li")).toHaveText(["Firefight updates itself", "Callout writes down words faster"]);
  await page.screenshot({ path: "test-results/update-card.png" });

  // Unsaved work: a cut that isn't saved yet. Update now must save it before anything installs.
  await page.evaluate(() => ((window as unknown as { __ff: FF }).__ff.savePath = "E:\\VIDEO DIRECTOR\\Projects\\Update.firefight"));
  await page.keyboard.press("Control+s");
  await expect(page.getByTestId("save-state")).toContainText("Saved");
  const n = await state<number>(page, "clips.length");
  await page.evaluate(() => (window as unknown as { __ffPlay: { getState(): { set(p: object): void } } }).__ffPlay.getState().set({ frame: 900 }));
  await page.keyboard.press("Control+k");
  await page.getByTestId("update-now").click();
  await expect(page.getByTestId("update-progress")).toBeVisible();
  await expect(page.getByTestId("update-progress")).toContainText("of 300 MB");
  await expect(page.getByTestId("update-installing")).toBeVisible({ timeout: 10_000 });
  const after = await ff(page);
  expect(after.installed).toBe("1.1.16");
  const saved = JSON.parse(after.files["E:\\VIDEO DIRECTOR\\Projects\\Update.firefight"]!);
  expect(saved.seq.items.filter((i: { kind: string }) => i.kind === "clip").length).toBe(n + 1);
  expect(after.updateChecks).toBe(1);
  expect(offsite(urls)).toEqual([]);
});

test("Later hides the card; Skip this version stops it coming back on start; Check now still finds it", async ({ page }) => {
  await start(page, AVAILABLE);
  await page.goto("/");
  await expect(page.getByTestId("update-card")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("update-later").click();
  await expect(page.getByTestId("update-card")).toHaveCount(0);
  expect((await ff(page)).settings.updates).toMatchObject({ skip: null });

  await page.reload();
  await expect(page.getByTestId("update-card")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("update-skip").click();
  await expect(page.getByTestId("update-card")).toHaveCount(0);
  expect((await ff(page)).settings.updates).toMatchObject({ skip: "1.1.16" });

  // A fresh start with the skip remembered: checked, not offered.
  const settings = (await ff(page)).settings;
  await start(page, AVAILABLE, settings);
  await page.reload();
  await expect.poll(async () => (await ff(page)).updateChecks, { timeout: 10_000 }).toBe(1);
  await page.waitForTimeout(300);
  await expect(page.getByTestId("update-card")).toHaveCount(0);
  await page.getByRole("button", { name: "⚙ Settings" }).click();
  await page.getByRole("tab", { name: "Updates" }).click();
  await expect(page.getByTestId("update-current")).toHaveText("1.0.0-mock");
  await expect(page.getByTestId("update-settings")).toContainText("Skipping version 1.1.16");
  await page.getByTestId("update-check-now").click();
  await expect(page.getByTestId("update-result")).toContainText("Eclipse Slash 1.1.16 is ready");
  await expect(page.getByTestId("update-card")).toBeVisible();
});

test("with updates switched off, Firefight never checks on start; Check now still works and says up to date", async ({ page }) => {
  await start(page, null, { introSeen: true, updates: { auto: false, skip: null, lastCheck: null } });
  await page.goto("/");
  await page.getByTestId("start").waitFor();
  await page.waitForTimeout(5500);
  expect((await ff(page)).updateChecks).toBeUndefined();
  await page.getByRole("button", { name: "⚙ Settings" }).click();
  await page.getByRole("tab", { name: "Updates" }).click();
  await expect(page.getByTestId("update-auto")).not.toBeChecked();
  await expect(page.getByTestId("update-settings")).toContainText("Eclipse Slash never goes on the internet");
  await page.getByTestId("update-check-now").click();
  await expect(page.getByTestId("update-result")).toContainText("You have the newest version");
  expect((await ff(page)).updateChecks).toBe(1);
  // Switching it back on is remembered.
  await page.getByTestId("update-auto").check();
  expect((await ff(page)).settings.updates).toMatchObject({ auto: true });
});

test("the portable copy is told where to get the new version instead of installing", async ({ page }) => {
  await start(page, { ...AVAILABLE, canInstall: false });
  await page.goto("/");
  const card = page.getByTestId("update-card");
  await expect(card).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("update-portable")).toContainText("github.com/leadergamerhh-ctrl/lgh-firefight-releases/releases/latest");
  await expect(page.getByTestId("update-now")).toHaveCount(0);
});
