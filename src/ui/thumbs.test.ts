import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { sheetFile } from "./thumbs";

it("names filmstrip sheets the way the Rust analysis writes them (numbered from 0)", () => {
  const rs = readFileSync("src-tauri/src/analysis/motion.rs", "utf8");
  expect(rs).toContain('join("thumbs_%03d.jpg")');
  expect(rs).toMatch(/"-start_number"\.into\(\), "0"\.into\(\)/);
  expect(sheetFile(0)).toBe("thumbs_000.jpg");
  expect(sheetFile(12)).toBe("thumbs_012.jpg");
});

it("finds sprite cells", async () => {
  const { spriteStyle, thumbAt } = await import("./thumbs");
  expect(thumbAt([0, 2000, 4000], 3999)).toBe(1);
  expect(thumbAt([0, 2000, 4000], 99999)).toBe(2);
  expect(thumbAt([500], 0)).toBe(0);
  const s = spriteStyle("u", 23, 10, 10);
  expect(s.backgroundPosition).toBe(`${(3 / 9) * 100}% ${(2 / 9) * 100}%`);
  expect(s.backgroundSize).toBe("1000% 1000%");
});
