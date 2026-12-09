import { expect, test } from "@playwright/test";
import { openSession, state } from "./helpers";

test("swipe review: keep, cut, fight bounce, one undo per swipe, summary", async ({ page }) => {
  await openSession(page);
  await page.keyboard.press("r");
  await expect(page.getByTestId("swipe")).toBeVisible();
  await page.getByTestId("swipe-filter").selectOption("all");
  const total = await state<number>(page, "clips.length");
  await expect(page.getByTestId("swipe-progress")).toHaveText(`1 / ${total}`);
  const depth = () => state<number>(page, "s.h.past.length");
  const d0 = await depth();

  // → keep (and lock)
  const firstId = await state<string>(page, "clips[0].id");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("swipe-progress")).toHaveText(`2 / ${total}`);
  expect(await state<boolean>(page, `clips.find(c => c.id === "${firstId}").locked`)).toBe(true);
  expect(await depth()).toBe(d0 + 1);

  // Key repeat is ignored.
  await page.keyboard.down("ArrowDown");
  await page.dispatchEvent("body", "keydown", { key: "ArrowDown", repeat: true });
  await page.keyboard.up("ArrowDown");
  expect(await depth()).toBe(d0 + 2);

  // Backspace undoes exactly one swipe.
  await page.keyboard.press("Backspace");
  expect(await depth()).toBe(d0 + 1);
  await expect(page.getByTestId("swipe-progress")).toHaveText(`2 / ${total}`);

  // Walk to the first fight: it bounces once, a second ← within 3 s cuts it.
  await page.getByTestId("swipe-filter").selectOption("fights");
  const fights = await state<number>(page, "clips.filter(c => c.label === 'FIGHT').length");
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("fight-bounce")).toBeVisible();
  expect(await state<number>(page, "clips.filter(c => c.label === 'FIGHT').length")).toBe(fights);
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => state<number>(page, "clips.filter(c => c.label === 'FIGHT').length")).toBe(fights - 1);
  await page.keyboard.press("Control+z");
  await expect.poll(() => state<number>(page, "clips.filter(c => c.label === 'FIGHT').length")).toBe(fights);

  // ↑ star, ↓ later, through the deck to the summary.
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowDown");
  for (let i = 2; i < fights; i++) await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("swipe-summary")).toBeVisible();
  expect(await state<number>(page, "clips.filter(c => c.starred).length")).toBe(1);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("swipe")).toHaveCount(0);
});

test("swipe by dragging past 30 % of the card", async ({ page }) => {
  await openSession(page);
  await page.keyboard.press("r");
  await page.getByTestId("swipe-filter").selectOption("cuttable");
  const n = await state<number>(page, "clips.length");
  const card = page.getByTestId("swipe-card");
  const b = (await card.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 - b.width * 0.15, b.y + b.height / 2, { steps: 5 });
  await page.mouse.up();
  expect(await state<number>(page, "clips.length")).toBe(n);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 - b.width * 0.4, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => state<number>(page, "clips.length")).toBe(n - 1);
});
