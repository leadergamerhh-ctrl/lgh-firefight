/**
 * Cinematic Open in the real interface (mock backend serving shots.json made by the REAL Rust shot finder).
 * M6: the CINEMATIC badge in the bin, the right-click correction (one undo step) and Settings → Cinematic Open.
 */
import { expect, test } from "@playwright/test";
import { offsite, openSession, state, watchRequests } from "./helpers";

test("Shot finder: CINEMATIC badge, right-click correction with undo, settings status", async ({ page }) => {
  const urls = watchRequests(page);
  await openSession(page);
  // The fixtures give one recording that is mostly HUD-free (measured, not hard-coded).
  await expect(page.getByTestId("cine-badge")).toHaveCount(1, { timeout: 15_000 });
  const recs = page.getByTestId("recording");
  const badged = await Promise.all([0, 1, 2].map(async (i) => (await recs.nth(i).getByTestId("cine-badge").count()) > 0));
  const marked = recs.nth(badged.indexOf(true));
  const other = recs.nth(badged.indexOf(false));

  // Hayden says another recording is cinematic footage: badge with ✓, recorded in the project.
  await other.click({ button: "right" });
  await expect(page.getByTestId("cine-menu")).toBeVisible();
  await expect(page.getByTestId("cine-mark-auto")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("cine-mark-cinematic").click();
  await expect(page.getByTestId("cine-menu")).toHaveCount(0);
  await expect(page.getByTestId("cine-badge")).toHaveCount(2);
  await expect(other.getByTestId("cine-badge")).toContainText("CINEMATIC ✓");
  expect(Object.values((await state<Record<string, string>>(page, "p.cinematic && p.cinematic.hud")) ?? {})).toEqual(["none"]);

  // One undo step takes it back.
  await page.keyboard.press("Control+z");
  await expect(page.getByTestId("cine-badge")).toHaveCount(1);

  // "This has a HUD" removes the measured badge; Esc closes the menu without changing anything.
  await marked.click({ button: "right" });
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("cine-menu")).toHaveCount(0);
  await expect(page.getByTestId("cine-badge")).toHaveCount(1);
  await marked.click({ button: "right" });
  await page.getByTestId("cine-mark-hud").click();
  await expect(page.getByTestId("cine-badge")).toHaveCount(0);

  // Settings shows where every recording stands, in plain English.
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByTestId("settings-dialog").getByRole("tab", { name: "Cinematic Open" }).click();
  await expect(page.getByTestId("cine-recs").locator("li")).toHaveCount(3);
  await expect(page.getByTestId("cine-recs")).toContainText("Has a HUD (your call)");
  await expect(page.getByTestId("cine-recs")).toContainText("without HUD");
  expect(offsite(urls)).toEqual([]);
});
