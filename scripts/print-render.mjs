// Dev-only: prints the real receipt/kitchen components to PDF via headless
// Chromium (the same engine as Chrome/Edge tills), then the caller rasterises
// the PDFs to PNG. Needs `vite` running on PRINT_BASE (default
// http://localhost:8099) and Playwright resolvable via NODE_PATH.
//   node scripts/print-render.mjs <outDir> <label>
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
const [outDir, label = "run"] = process.argv.slice(2);
const base = process.env.PRINT_BASE ?? "http://localhost:8099";
mkdirSync(outDir, { recursive: true });
// A Windows roll-printer driver still reports a finite "page" (commonly
// 58x297 / 80x297 mm); 297 mm is used here so a long receipt crosses it.
const cases = [
  ["receipt", 58, 60], ["receipt", 80, 60], ["kitchen", 58, 25], ["kitchen", 80, 25], ["drinks", 58, 3], ["drinks", 80, 3], ["order", 58, 14], ["order", 80, 14],
];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
for (const [doc, w, lines] of cases) {
  await page.goto(`${base}/print-harness.html?doc=${doc}&w=${w}&lines=${lines}`, { waitUntil: "networkidle" });
  await page.emulateMedia({ media: "print" });
  const path = `${outDir}/print_${label}_${doc}_${w}mm.pdf`;
  await page.pdf({ path, width: `${w}mm`, height: "297mm", printBackground: true, preferCSSPageSize: false });
  await page.emulateMedia({ media: "screen" });
  console.log(path);
}
await browser.close();
