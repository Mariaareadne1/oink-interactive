// Regenerates the documentation stills: the engine is stopped and stepped at a fixed 60 Hz,
// so each still is the same every run. UI hidden unless noted.
// node scripts/gallery.mjs  ->  artifacts/gallery/*.png
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
mkdirSync('artifacts/gallery', { recursive: true });
const base = process.env.OINK_URL ?? 'http://localhost:5610/';
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu'] });

async function open(query, w = 1440, h = 900) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto(`${base}?${query}`);
  await page.evaluate(() => localStorage.clear());
  await page.goto(`${base}?${query}`);
  await page.waitForFunction(() => {
    const o = window.__oink;
    return o && !o.store.get().loading && o.store.doc.pigs.every((p) => o.engine.herd.view(p.id));
  }, null, { timeout: 90000 });
  await page.waitForTimeout(1500);
  return page;
}

/** Stop the clock, run `fn(o)` in the page, step `steps` sim frames, shoot. */
async function still(page, name, fn = '', steps = 60, ui = false) {
  await page.evaluate(({ fn, steps, ui }) => {
    const o = window.__oink;
    o.store.set({ uiHidden: !ui });
    o.engine.stop();
    if (fn) new Function('o', fn)(o);
    for (let i = 0; i < steps; i++) o.engine.tick(1 / 60);
    o.engine.render();
  }, { fn, steps, ui });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `artifacts/gallery/${name}.png` });
  await page.evaluate(() => window.__oink.engine.start());
}

const add = (id, seed, size, x, z, heading, extra = '') =>
  `o.store.commit(o.lib.document.addPig(o.store.doc, { id: '${id}', seed: ${seed}, size: ${size}, x: ${x}, z: ${z}, heading: ${heading} ${extra} }));`;
const cmd = (id, a) => `o.engine.herd.herd.command('${id}', '${a}');`;

let p = await open('');
await still(p, '01-first-visit', '', 30, true);
await p.close();

p = await open('showcase');
await still(p, '02-herd', '', 120);
await still(p, '03-wallow', `o.engine.herd.herd.place('big', 3.7, 2.0); ${cmd('big', 'roll')}`, 110);
await still(p, '04-muddy-family', '', 600);
await still(p, '05-selected', `o.store.set({ selectedId: 'mid' });`, 20, true);
await p.close();

p = await open('empty');
await p.evaluate(new Function(`const o = window.__oink; ${add('nap', 21, 1.2, -1.5, -3.5, 2.2)} ${add('graze', 33, 0.9, 1.5, -8.5, 0.4)} ${add('pl', 34, 0.5, 3.0, -7.6, 0.4, ", motherId: 'graze'")}`));
await p.waitForFunction(() => ['nap', 'graze', 'pl'].every((id) => window.__oink.engine.herd.view(id)), null, { timeout: 60000 });
await p.waitForTimeout(800);
await still(p, '06-nap-and-graze', `${cmd('nap', 'nap')} ${cmd('graze', 'graze')}`, 240);
await p.close();

p = await open('showcase');
await still(p, '08-afternoon', `o.app.setLight('afternoon');`, 240);
await p.close();

p = await open('showcase', 390, 844);
await still(p, '07-mobile', '', 60, true);
await p.close();
await browser.close();
console.log('gallery done');
