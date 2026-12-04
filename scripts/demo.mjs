// Scripted ~20 s demo, recorded by the app's own compositing recorder (ink included).
// node scripts/demo.mjs [width] [height]  ->  artifacts/oink-demo.webm|mp4
//
// quiet meadow → a big pig drawn → two tiny circles become her piglets →
// a puddle painted beside her → she's dropped in and rolls, piglets copy,
// splats fly → muddy all over → she wanders through the stream and comes out pink.
import { chromium } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'node:fs';

const [W = '1920', H = '1080'] = process.argv.slice(2);
const w = Number(W), h = Number(H);
const base = process.env.OINK_URL ?? 'http://localhost:5610/';
mkdirSync('artifacts', { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: w, height: h } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(base + '?empty');
await page.evaluate(() => localStorage.clear());
await page.goto(base + '?empty');
await page.waitForFunction(() => window.__oink && !window.__oink.store.get().loading, null, { timeout: 90000 });
// let every build finish meshing so nothing hitches on camera
await page.evaluate(() => Promise.all([0, 1, 2, 3, 4].map((b) => import('/src/pig/geometryCache.ts').then((m) => m.loadBuild(b)))));
await page.waitForTimeout(1500);

const sleep = (ms) => page.waitForTimeout(ms);
const screen = (x, z) =>
  page.evaluate(([x, z]) => {
    const o = window.__oink, cam = o.engine.camera, r = o.engine.canvas.getBoundingClientRect();
    const v = cam.position.clone().set(x, o.lib.terrain.terrainHeight(x, z), z).project(cam);
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  }, [x, z]);

/** A hand-drawn-looking loop: slightly lumpy, starts and ends with a small overlap. */
async function loop(x, z, rx, ms) {
  const [cx, cy] = await screen(x, z);
  const pts = [];
  // each mouse move already costs about a frame, so the point count sets the drawing speed
  const n = Math.max(20, Math.round(ms / 34));
  for (let i = 0; i <= n + 2; i++) {
    const t = (i / n) * Math.PI * 2 + 0.4;
    const wob = 1 + Math.sin(t * 3 + 1) * 0.05 + Math.sin(t * 5) * 0.03;
    pts.push([cx + Math.cos(t) * rx * wob, cy + Math.sin(t) * rx * 0.78 * wob]);
  }
  await page.mouse.move(...pts[0]);
  await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(...p);
  await page.mouse.up();
}

/** A brush stroke through world points. */
async function brush(points, ms) {
  const sp = [];
  for (const [x, z] of points) sp.push(await screen(x, z));
  await page.mouse.move(...sp[0]);
  await page.mouse.down();
  const steps = Math.max(8, Math.round(ms / 34));
  for (let i = 1; i <= steps; i++) {
    const f = (i / steps) * (sp.length - 1);
    const k = Math.min(sp.length - 2, Math.floor(f));
    const t = f - k;
    await page.mouse.move(sp[k][0] + (sp[k + 1][0] - sp[k][0]) * t, sp[k][1] + (sp[k + 1][1] - sp[k][1]) * t);
  }
  await page.mouse.up();
}

async function pigAt(id) {
  return page.evaluate((i) => {
    const o = window.__oink, b = o.engine.herd.view(i).bounds(), cam = o.engine.camera;
    const c = b.getCenter(b.min.clone()).project(cam);
    return [((c.x + 1) / 2) * innerWidth, ((1 - c.y) / 2) * innerHeight];
  }, id);
}

async function drag(id, x, z, ms) {
  const [sx, sy] = await pigAt(id);
  const [tx, ty] = await screen(x, z);
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  const n = Math.max(8, Math.round(ms / 34));
  for (let i = 1; i <= n; i++) {
    const t = i / n, e = t * t * (3 - 2 * t);
    await page.mouse.move(sx + (tx - sx) * e, sy + (ty - sy) * e - Math.sin(t * Math.PI) * 40);
  }
  await page.mouse.up();
  // park the cursor off the tile so no hover outline lingers on her
  await page.mouse.move(w - 20, h - 20);
  await page.evaluate(() => window.__oink.store.set({ selectedId: null }));
}

const ids = () => page.evaluate(() => window.__oink.store.doc.pigs.map((p) => p.id));

// sound starts only after a real gesture: a click on the paper, well away from the tile
await page.mouse.click(24, h - 24);
await page.waitForTimeout(900);
await page.evaluate(() => {
  const o = window.__oink;
  o.store.set({ uiHidden: true });
  o.engine.adaptive = false;
  window.__demoDone = new Promise((r) => (window.__finishDemo = r));
  window.__demo = import('/src/capture/recorder.ts').then(({ recordCanvas }) =>
    recordCanvas(o.engine.canvas, { seconds: 40, ink: document.querySelector('svg.ink'), audio: o.sound.recordStream(), until: window.__demoDone, videoBitsPerSecond: 18_000_000 }),
  );
});

// the big puddle is at (3.7, 2.0), near the front; the stream runs at x ≈ 10.9 beside it
await sleep(1200);
await loop(4.6, 8.0, 70, 1000); // a big round pig
await sleep(500);
const [mum] = await ids();
await loop(7.0, 9.4, 20, 500); // two tiny circles: her piglets
await sleep(150);
await loop(2.2, 9.6, 19, 500);
await sleep(400);
await page.evaluate(() => window.__oink.store.set({ tool: 'mud' }));
await brush([[3.6, 4.6], [4.8, 5.6], [6.0, 5.0], [7.0, 5.8]], 900); // widen the puddle towards them
await brush([[2.8, 5.2], [4.2, 6.4], [5.6, 6.2]], 700);
await page.evaluate(() => window.__oink.store.set({ tool: 'draw' }));
await sleep(300);
await drag(mum, 5.4, 4.6, 1100); // plop!
await sleep(900);
await page.evaluate((id) => window.__oink.engine.herd.herd.command(id, 'roll'), mum);
await sleep(3800); // she wallows; the piglets trot in after her and copy
// off through the stream: she wades across and comes out pink
await page.evaluate((id) => {
  const o = window.__oink, b = o.engine.herd.brain(id), z = b.z;
  b.target = [o.lib.terrain.streamX(z) + 2.6, z - 0.4];
  b.start('wander', 18, { commanded: true });
}, mum);
await page.waitForFunction((id) => {
  const b = window.__oink.engine.herd.brain(id);
  return b.x > window.__oink.lib.terrain.streamX(b.z) + 1.6;
}, mum, { timeout: 20000 }).catch(() => console.log('(she took her time in the stream)'));
await sleep(1300);
const stats = await page.evaluate((id) => ({ mud: window.__oink.engine.herd.brain(id).coat.muddiness() }), mum);
console.log('mum muddiness at the end', stats.mud.toFixed(2));
await page.evaluate(() => window.__finishDemo());
const out = await page.evaluate(async () => {
  const rec = await window.__demo;
  const buf = new Uint8Array(await rec.blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { b64: btoa(bin), ext: rec.extension, ms: rec.durationMs, type: rec.type };
});
const file = `artifacts/oink-demo.${out.ext}`;
writeFileSync(file, Buffer.from(out.b64, 'base64'));
console.log(file, out.type, `${(out.ms / 1000).toFixed(1)} s`);
await browser.close();
