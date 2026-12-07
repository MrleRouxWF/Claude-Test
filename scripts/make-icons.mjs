// Renders the PNG app icons from the SVGs in public/icons (run after editing them):
//   node scripts/make-icons.mjs
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Playwright isn't a dependency of the app; use whichever copy is installed
const { chromium } = createRequire(import.meta.url)('playwright');

const dir = fileURLToPath(new URL('../public/icons/', import.meta.url));
const jobs = [
  { svg: 'icon.svg', out: 'icon-192.png', size: 192 },
  { svg: 'icon.svg', out: 'icon-512.png', size: 512 },
  { svg: 'maskable.svg', out: 'icon-maskable-512.png', size: 512 },
  // iOS rounds the corners itself and shows transparency as black
  { svg: 'maskable.svg', out: 'apple-touch-icon.png', size: 180 },
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const job of jobs) {
  const svg = readFileSync(dir + job.svg, 'utf8');
  await page.setViewportSize({ width: job.size, height: job.size });
  await page.setContent(
    `<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${job.size}" height="${job.size}" `)}</body></html>`,
  );
  await page.screenshot({ path: dir + job.out, omitBackground: true, clip: { x: 0, y: 0, width: job.size, height: job.size } });
  console.log('wrote', job.out);
}
await browser.close();
