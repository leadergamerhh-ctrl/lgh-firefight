/** Filmstrip sprite sheets written by the analysis (src-tauri/src/analysis/motion.rs, `-start_number 0`). */
export const sheetFile = (n: number) => `thumbs_${String(n).padStart(3, "0")}.jpg`;

/** CSS for one cell of a cols×rows sprite sheet, scaled to whatever box shows it. */
export function spriteStyle(url: string, cell: number, cols: number, rows: number): Record<string, string> {
  const col = cell % cols;
  const row = Math.floor(cell / cols);
  return {
    backgroundImage: `url("${url}")`,
    backgroundSize: `${cols * 100}% ${rows * 100}%`,
    backgroundPosition: `${cols > 1 ? (col / (cols - 1)) * 100 : 0}% ${rows > 1 ? (row / (rows - 1)) * 100 : 0}%`,
  };
}

/** Index of the filmstrip thumbnail at or before `ms` (times are sorted). */
export function thumbAt(times: number[], ms: number): number {
  let lo = 0;
  let hi = times.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid]! <= ms) lo = mid;
    else hi = mid - 1;
  }
  return Math.max(0, lo);
}
