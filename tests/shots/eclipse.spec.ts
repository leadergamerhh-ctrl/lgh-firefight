/** Screenshots of the key screens (Eclipse Slash §6.7) into build-cache/shots. A look check, not a gate. */
import { test, type Page } from "@playwright/test";
import { openSpoken } from "../e2e/helpers";

const OUT = "build-cache/shots";
test.setTimeout(180_000);

const SIZES = [
  { w: 1920, h: 1080, tag: "" },
  { w: 1366, h: 768, tag: "-1366" },
];

for (const s of SIZES) {
  test(`key screens ${s.w}x${s.h}`, async ({ page }) => {
    await page.setViewportSize({ width: s.w, height: s.h });
    const shot = (n: string) => page.screenshot({ path: `${OUT}/${n}${s.tag}.png` });
    await page.goto("/");
    await page.waitForTimeout(700); // mid-intro: the moon has crossed, the corona is flaring
    await shot("0-intro");
    await page.keyboard.press("Escape");
    await page.getByTestId("start").waitFor();
    await page.waitForTimeout(300);
    await shot("1-start");
    await openSpoken(page);
    await page.waitForTimeout(800);
    await shot("2-editor");
    await page.getByTestId("tab-callout").click();
    await page.waitForTimeout(600);
    await shot("3-callout");
    await page.getByTestId("tab-callout").press("Escape");
    await dialog(page, /Export/, "4-export", shot);
    await dialog(page, "Settings", "5-settings", shot);
    await page.getByRole("button", { name: "Settings", exact: true }).first().click();
    await page.getByRole("tab", { name: "Updates" }).click();
    await page.waitForTimeout(300);
    await shot("6-about");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /Tracks/ }).first().click();
    await page.getByTestId("tracks-dialog").waitFor();
    await page.waitForTimeout(300);
    await shot("7-tracks");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /Swipe review/ }).first().click();
    await page.waitForTimeout(800);
    await shot("8-swipe");
    await page.keyboard.press("Escape");
  });
}

async function dialog(page: Page, name: string | RegExp, file: string, shot: (n: string) => Promise<unknown>) {
  await page.getByRole("button", typeof name === "string" ? { name, exact: true } : { name }).first().click();
  await page.waitForTimeout(400);
  await shot(file);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
}

for (const scale of [0.9, 1.5]) {
  test(`editor at interface size ${scale * 100}%`, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto("/");
    await page.keyboard.press("Escape");
    await openSpoken(page);
    await page.evaluate((s) => {
      const w = window as unknown as { __ffApp: { getState(): { prefs: object }; setState(p: object): void } };
      w.__ffApp.setState({ prefs: { ...w.__ffApp.getState().prefs, uiScale: s } });
    }, scale);
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${OUT}/9-scale-${scale * 100}-1366.png` });
  });
}
