// Draws a sheep-ish loop with the mouse and captures the formation.
// node scripts/draw.mjs <prefix> [cx] [cy] [scale]
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const [prefix = 'draw', cx = '720', cy = '560', sc = '1'] = process.argv.slice(2);
mkdirSync('artifacts', { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !m.text().includes('Clock') && console.log('[console]', m.text()));
await page.goto('http://localhost:5352/?empty');
await page.waitForFunction(() => window.__meadow && !window.__meadow.store.get().loading, null, { timeout: 60000 });
await page.waitForTimeout(500);
await page.screenshot({ path: `artifacts/${prefix}-0-empty.png` });

// a loose sheep silhouette: body loop with a head bump at the right
export function sheepPath(x, y, s) {
  const pts = [];
  for (let i = 0; i <= 60; i++) {
    const t = (i / 60) * Math.PI * 2;
    let px = Math.cos(t) * 60, py = Math.sin(t) * 34;
    const head = Math.exp(-((t - 5.6) ** 2) / 0.12) ;
    px += head * 28; py -= head * 22;
    pts.push([x + px * s, y + py * s]);
  }
  return pts;
}
const pts = sheepPath(Number(cx), Number(cy), Number(sc));
await page.mouse.move(pts[0][0], pts[0][1]);
await page.mouse.down();
for (const [x, y] of pts.slice(1)) await page.mouse.move(x, y, { steps: 2 });
await page.screenshot({ path: `artifacts/${prefix}-1-drawn.png` });
await page.evaluate(() => window.__meadow.engine.stop());
await page.mouse.up();
// step the simulation by hand so every frame of the formation is captured deterministically
let frame = 0;
for (const target of [6, 18, 30, 42, 54, 66, 84, 120]) {
  await page.evaluate((n) => { for (let i = 0; i < n; i++) window.__meadow.engine.tick(1 / 60); }, target - frame);
  frame = target;
  await page.screenshot({ path: `artifacts/${prefix}-2-f${String(frame).padStart(3, '0')}.png` });
}
const info = await page.evaluate(() => window.__meadow.store.doc.sheep);
console.log(JSON.stringify(info));
await browser.close();
