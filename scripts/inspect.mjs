// Close-up QA renders of one pig from four angles.
// node scripts/inspect.mjs <prefix> [size] [action] [query] [mud]
//   action: idle | graze | roll | nap | wander ; mud: 0..1 (coat it before shooting)
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const [prefix = 'inspect', size = '1', action = 'idle', query = 'empty', mud = '0', wait = '1500'] = process.argv.slice(2);
const base = process.env.OINK_URL ?? 'http://localhost:5610/';
mkdirSync('artifacts', { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => m.type() === 'error' && console.log('[console]', m.text()));
await page.goto(base + (query ? `?${query}` : ''));
await page.waitForFunction(() => window.__oink?.engine, null, { timeout: 60000 });
await page.evaluate(([size, mud, px, pz]) => {
  const o = window.__oink;
  o.store.set({ uiHidden: true });
  const doc = o.lib.document.addPig(o.store.doc, { id: 'a', seed: 7, size: Number(size), x: px, z: pz, heading: 0, ...(Number(mud) > 0 ? { mud: Number(mud) } : {}) });
  o.store.commit(doc);
}, [size, mud, Number(process.env.OINK_X ?? 3), Number(process.env.OINK_Z ?? -3)]);
await page.waitForFunction(() => window.__oink.engine.herd.view('a'), null, { timeout: 60000 });
await page.evaluate((a) => {
  const h = window.__oink.engine.herd;
  const b = h.brain('a');
  b.age = 1;
  if (a !== 'idle') h.herd.command('a', a);
  else b.start('idle', 1e9, { commanded: true });
}, action);
await page.waitForTimeout(Number(wait));
const views = {
  side: [[0, 0.25, 2.1], [0, 0.3, 0]],
  three: [[1.45, 0.8, 1.45], [0.05, 0.28, 0]],
  front: [[2.0, 0.45, 0.55], [0, 0.32, 0]],
  rear: [[-1.6, 0.9, -1.2], [0, 0.3, 0]],
};
for (const [name, [cam, look]] of Object.entries(views)) {
  await page.evaluate(([cam, look]) => {
    const e = window.__oink.engine;
    const pig = e.herd.view('a');
    const p = pig.root.position;
    const k = pig.scale;
    e.paused = true;
    e.debugView({ x: p.x + cam[0] * k, y: p.y + cam[1] * k, z: p.z + cam[2] * k }, { x: p.x + look[0] * k, y: p.y + look[1] * k, z: p.z + look[2] * k }, 30);
  }, [cam, look]);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `artifacts/${prefix}-${name}.png` });
}
console.log('done');
await browser.close();
