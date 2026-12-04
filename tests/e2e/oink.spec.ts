import { expect, test } from '@playwright/test';
import { captureStats, drawStroke, live, loop, mudArea, openOink, pigs, toScreen } from './helpers';

test.describe('OINK', () => {
  test('renders the painted meadow with its starting puddles', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await openOink(page, 'empty');
    const s = await captureStats(page);
    expect(s.grass).toBeGreaterThan(0.2);
    expect(s.mud).toBeGreaterThan(0.004);
    expect(s.std).toBeGreaterThan(15);
    expect(await mudArea(page)).toBeGreaterThan(5);
    expect(errors).toEqual([]);
  });

  test('a drawn loop becomes a pig where it was drawn, sized by the loop', async ({ page }) => {
    await openOink(page, 'empty');
    const [x1, y1] = await toScreen(page, 1, -4);
    await drawStroke(page, loop(x1, y1, 26));
    await expect.poll(async () => (await pigs(page)).length).toBe(1);
    const [small] = await pigs(page);
    expect(Math.hypot(small.x - 1, small.z - -4)).toBeLessThan(1.6);

    const [x2, y2] = await toScreen(page, -4, -6);
    await drawStroke(page, loop(x2, y2, 70));
    await expect.poll(async () => (await pigs(page)).length).toBe(2);
    const big = (await pigs(page))[1];
    expect(big.size).toBeGreaterThan(small.size * 1.6);
    // the pig is really there, pink, in the picture
    await page.waitForFunction((id) => !!window.__oink!.engine.herd.view(id), big.id, { polling: 250 });
    const s = await captureStats(page);
    expect(s.pink).toBeGreaterThan(0.002);
  });

  test('an open scribble is refused and shivers away', async ({ page }) => {
    await openOink(page, 'empty');
    const [x, y] = await toScreen(page, 6, -2);
    const pts: [number, number][] = Array.from({ length: 30 }, (_, i) => [x - 80 + i * 6, y + Math.sin(i / 3) * 10]);
    await drawStroke(page, pts);
    await expect(page.locator('.toast')).toContainText('Close the loop');
    expect((await pigs(page)).length).toBe(0);
  });

  test('a tiny loop near a grown pig becomes her piglet, and follows her', async ({ page }) => {
    await openOink(page, 'empty');
    const [mx, my] = await toScreen(page, -2, -8);
    await drawStroke(page, loop(mx, my, 45));
    await expect.poll(async () => (await pigs(page)).length).toBe(1);
    const mum = (await pigs(page))[0];
    const [px, py] = await toScreen(page, 1.4, -6.4);
    await drawStroke(page, loop(px, py, 16));
    await expect.poll(async () => (await pigs(page)).length).toBe(2);
    const piglet = (await pigs(page))[1];
    expect(piglet.size).toBeLessThan(0.66);
    expect(mum.size).toBeGreaterThan(0.8);
    expect(piglet.motherId).toBe(mum.id);
    // send her off: the piglet trots after her
    await page.evaluate((id) => window.__oink!.engine.herd.herd.command(id, 'wander'), mum.id);
    await page.waitForTimeout(6000);
    const a = await live(page, mum.id);
    const b = await live(page, piglet.id);
    expect(Math.hypot(a!.x - b!.x, a!.z - b!.z)).toBeLessThan(4.5);
  });

  test('the Mud brush paints mud, skips the path, merges strokes and undoes', async ({ page }) => {
    await openOink(page, 'empty');
    const before = await mudArea(page);
    await page.getByRole('button', { name: 'Mud' }).click();
    const [ax, ay] = await toScreen(page, -15, -1);
    const [bx, by] = await toScreen(page, -12, -1);
    await drawStroke(page, [[ax, ay], [(ax + bx) / 2, (ay + by) / 2], [bx, by]]);
    const after = await mudArea(page);
    expect(after).toBeGreaterThan(before + 1.5);
    // a second, overlapping stroke grows the same patch rather than adding one
    const patches = await page.evaluate(() => window.__oink!.lib.mask.findPatches(window.__oink!.engine.mudMask).length);
    const [cx, cy] = await toScreen(page, -13.5, 0);
    await drawStroke(page, [[cx, cy], [bx, by]]);
    expect(await page.evaluate(() => window.__oink!.lib.mask.findPatches(window.__oink!.engine.mudMask).length)).toBe(patches);
    // the path is never muddied
    const pathPt = await page.evaluate(() => window.__oink!.lib.terrain.pathX(0));
    const mudOnPath = () => page.evaluate((px) => window.__oink!.lib.mask.mudAt(window.__oink!.engine.mudMask, px, 0), pathPt);
    const onPath = await mudOnPath();
    const [px, py] = await toScreen(page, pathPt, 0);
    await drawStroke(page, [[px, py - 20], [px, py + 20]]);
    const onPathAfter = await mudOnPath();
    expect(onPathAfter).toBe(onPath);
    // undo takes the strokes back
    await page.keyboard.press('Meta+z');
    await page.keyboard.press('Meta+z');
    await page.keyboard.press('Meta+z');
    await expect.poll(() => mudArea(page)).toBeCloseTo(before, 3);
    await page.keyboard.press('Meta+Shift+z');
    await expect.poll(() => mudArea(page)).toBeGreaterThan(before + 1.5);
  });

  test('drawing a puddle outline with the Mud brush fills it in', async ({ page }) => {
    await openOink(page, 'empty');
    await page.getByRole('button', { name: 'Mud' }).click();
    const ring: [number, number][] = [];
    for (let i = 0; i <= 36; i++) {
      const a = (i / 36) * Math.PI * 2 * 0.95;
      ring.push(await toScreen(page, -12 + Math.cos(a) * 2.2, 0 + Math.sin(a) * 2.2));
    }
    const mudAtCentre = () => page.evaluate(() => window.__oink!.lib.mask.mudAt(window.__oink!.engine.mudMask, -12, 0));
    expect(await mudAtCentre()).toBe(0);
    await drawStroke(page, ring);
    await expect.poll(mudAtCentre).toBeGreaterThan(0.9);
    // one undo takes the whole puddle back
    await page.keyboard.press('Meta+z');
    await expect.poll(mudAtCentre).toBe(0);
  });

  test('actions change what a pig is really doing', async ({ page }) => {
    await openOink(page, 'empty');
    await page.evaluate(() => {
      const o = window.__oink!;
      o.store.commit(o.lib.document.addPig(o.store.doc, { id: 'a', seed: 3, size: 1, x: -1, z: -3, heading: 0 }));
    });
    await page.waitForFunction(() => !!window.__oink!.engine.herd.view('a'), null, { polling: 250 });
    await page.waitForTimeout(600);
    await page.evaluate(() => window.__oink!.store.set({ selectedId: 'a' }));
    await expect(page.getByRole('toolbar', { name: 'Selected pig' })).toBeVisible();
    for (const [key, action] of [['n', 'nap'], ['g', 'graze'], ['r', 'roll'], ['w', 'wander']] as const) {
      await page.keyboard.press(key);
      await expect.poll(async () => (await live(page, 'a'))!.action).toBe(action);
    }
    await page.getByRole('button', { name: 'Remove pig' }).click();
    expect((await pigs(page)).length).toBe(0);
    // it trots off the tile and is gone
    await expect.poll(async () => live(page, 'a'), { timeout: 40_000 }).toBeNull();
  });

  test('dropping a pig into mud plops it in and muddies it', async ({ page }) => {
    await openOink(page, 'empty');
    await page.evaluate(() => {
      const o = window.__oink!;
      o.store.commit(o.lib.document.addPig(o.store.doc, { id: 'a', seed: 5, size: 1, x: -1, z: -4, heading: 0 }));
    });
    await page.waitForFunction(() => !!window.__oink!.engine.herd.view('a'), null, { polling: 250 });
    await page.waitForTimeout(700);
    const box = await page.evaluate(() => {
      const o = window.__oink!;
      const b = o.engine.herd.view('a')!.bounds();
      const c = b.getCenter(b.min.clone()).project(o.engine.camera);
      const rect = o.engine.canvas.getBoundingClientRect();
      return [rect.left + ((c.x + 1) / 2) * rect.width, rect.top + ((1 - c.y) / 2) * rect.height];
    });
    const [tx, ty] = await toScreen(page, 3.7, 2.0);
    await page.mouse.move(box[0], box[1]);
    await page.mouse.down();
    await page.mouse.move(box[0] + 10, box[1] + 10, { steps: 3 });
    await expect.poll(async () => (await live(page, 'a'))!.action).toBe('held');
    await page.mouse.move(tx, ty, { steps: 12 });
    await page.mouse.up();
    await expect.poll(async () => (await live(page, 'a'))!.legs, { timeout: 10_000 }).toBeGreaterThan(0.3);
    const doc = (await pigs(page))[0];
    expect(Math.hypot(doc.x - 3.7, doc.z - 2.0)).toBeLessThan(1.5);
  });

  test('trotters meet the ground, even across the sunken path', async ({ page }) => {
    await openOink(page, 'empty');
    const spots = [[1, -4], [14.5, 2], [-4, 6]];
    await page.evaluate((spots) => {
      const o = window.__oink!;
      let d = o.store.doc;
      const px = o.lib.terrain.pathX(0);
      [...spots, [px, 0]].forEach(([x, z], i) => {
        d = o.lib.document.addPig(d, { id: `g${i}`, seed: 7 + i, size: [0.5, 1, 1.2, 1.45][i], x, z, heading: i * 0.9 });
      });
      o.store.commit(d);
    }, spots);
    await page.waitForFunction(() => [0, 1, 2, 3].every((i) => window.__oink!.engine.herd.view(`g${i}`)), null, { polling: 250 });
    await page.evaluate(() => {
      for (let i = 0; i < 4; i++) {
        const b = window.__oink!.engine.herd.brain(`g${i}`)!;
        b.age = 1;
        b.start('idle', 1e9, { commanded: true });
      }
    });
    await page.waitForTimeout(1200);
    const gaps = await page.evaluate(() => {
      const o = window.__oink!;
      const out: number[] = [];
      for (let i = 0; i < 4; i++) {
        const pig = o.engine.herd.view(`g${i}`)! as unknown as { root: { updateMatrixWorld(f: boolean): void }; legs: Record<string, { children: { isMesh?: boolean; geometry: { attributes: { position: { count: number } } }; matrixWorld: unknown }[] }> };
        pig.root.updateMatrixWorld(true);
        for (const g of Object.values(pig.legs)) {
          const leg = g.children.find((c) => c.isMesh)! as unknown as { geometry: { attributes: { position: unknown } }; matrixWorld: unknown };
          const pos = leg.geometry.attributes.position as { count: number; getX(k: number): number };
          const V = o.engine.camera.position.constructor as new () => { fromBufferAttribute(a: unknown, k: number): { applyMatrix4(m: unknown): { x: number; y: number; z: number } } };
          let lo = { x: 0, y: Infinity, z: 0 };
          for (let k = 0; k < pos.count; k++) {
            const v = new V().fromBufferAttribute(pos, k).applyMatrix4(leg.matrixWorld);
            if (v.y < lo.y) lo = { x: v.x, y: v.y, z: v.z };
          }
          out.push(lo.y - o.lib.terrain.terrainHeight(lo.x, lo.z));
        }
      }
      return out;
    });
    for (const g of gaps) expect(Math.abs(g)).toBeLessThan(0.04);
  });

  test('undo, redo, clear and reload keep the meadow', async ({ page }) => {
    await openOink(page, 'empty');
    const [x, y] = await toScreen(page, 7, -4);
    await drawStroke(page, loop(x, y, 40));
    await expect.poll(async () => (await pigs(page)).length).toBe(1);
    await page.keyboard.press('Meta+z');
    await expect.poll(async () => (await pigs(page)).length).toBe(0);
    await page.keyboard.press('Meta+Shift+z');
    await expect.poll(async () => (await pigs(page)).length).toBe(1);
    await page.waitForTimeout(600);
    await page.goto('/');
    await page.waitForFunction(() => window.__oink && !window.__oink.store.get().loading, null, { timeout: 90_000, polling: 250 });
    expect((await pigs(page)).length).toBe(1);
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('button', { name: 'Clear the meadow' }).click();
    expect((await pigs(page)).length).toBe(0);
    await page.keyboard.press('Meta+z');
    expect((await pigs(page)).length).toBe(1);
  });

  test('saves a PNG and toggles sound (remembered)', async ({ page }) => {
    await openOink(page, 'empty');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('button', { name: 'Save image' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^oink-.*\.png$/);
    await page.getByRole('button', { name: 'Sound on' }).click();
    await expect(page.getByRole('button', { name: 'Sound off' })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('oink.muted'))).toBe('1');
    await page.reload();
    await expect(page.getByRole('button', { name: 'Sound off' })).toBeVisible();
  });

  test('the record button films until clicked again, with the interface left out', async ({ page }) => {
    await openOink(page, 'showcase');
    const record = page.getByRole('button', { name: 'Record', exact: true });
    await record.click();
    const stop = page.getByRole('button', { name: 'Stop recording' });
    await expect(stop).toBeVisible();
    await expect(stop).toHaveText(/^\d:\d\d$/);
    // the words at the top go while filming; the toolbar stays to stop it
    await expect(page.locator('.wordmark')).toHaveCSS('opacity', '0');
    // the clock counts up (headless GPU runs slowly, so only roughly)
    const seconds = async () => {
      const [m, sec] = (await stop.innerText()).split(':').map(Number);
      return m * 60 + sec;
    };
    await expect.poll(seconds, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
    // note the size of the video handed to the download
    await page.evaluate(() => {
      const create = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (obj: Blob | MediaSource) => {
        if (obj instanceof Blob) (window as unknown as { __videoBytes: number }).__videoBytes = obj.size;
        return create(obj);
      };
    });
    const download = page.waitForEvent('download');
    await stop.click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^oink-.*\.(mp4|webm)$/);
    expect(await page.evaluate(() => (window as unknown as { __videoBytes: number }).__videoBytes)).toBeGreaterThan(20_000);
    await expect(page.getByRole('status')).toContainText(/Saved a \d+:\d\d (MP4|WEBM) recording/);
    await expect(record).toBeVisible();
    await expect(page.locator('.wordmark')).toHaveCSS('opacity', '1');
  });

  test('afternoon light: L lowers and warms the sun, and is remembered', async ({ page }) => {
    await openOink(page, 'empty');
    const sunY = () => page.evaluate(() => window.__oink!.engine.world.uSunDir.value.y);
    const day = await sunY();
    await page.keyboard.press('l');
    await expect.poll(sunY).toBeLessThan(day - 0.2);
    expect(await page.evaluate(() => localStorage.getItem('oink.light'))).toBe('afternoon');
    await page.reload();
    await page.waitForFunction(() => window.__oink && !window.__oink.store.get().loading, null, { timeout: 90_000, polling: 250 });
    await expect.poll(sunY).toBeLessThan(day - 0.2);
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('menuitemcheckbox', { name: /Afternoon light/ }).click();
    await expect.poll(sunY).toBeCloseTo(day, 3);
  });

  test('copes with 24 pigs and 12 puddles', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openOink(page, 'empty');
    await page.evaluate(() => {
      const o = window.__oink!;
      const L = o.lib;
      const mask = new Uint8Array(o.store.doc.mud);
      const spots: [number, number][] = [[-15, -1], [-14, 10], [-6, -10], [-2, -6], [0, -11.5], [5, -11], [14.8, -6], [15, 4], [2, 10], [6, 10], [-5, 5], [-8, -2]];
      L.mask.stampMud(mask, spots.map(([x, z]) => ({ x, z, radius: 0.8, strength: 1 })));
      const pigs = Array.from({ length: 24 }, (_, i) => ({ id: `p${i}`, seed: i + 1, size: i % 4 === 0 ? 0.5 : 0.8 + (i % 5) * 0.15, x: -14 + (i % 8) * 4, z: -9 + Math.floor(i / 8) * 7, heading: i }));
      o.app.loadDoc({ version: 2, pigs, mud: mask });
    });
    await page.waitForFunction(() => window.__oink!.engine.herd.count === 24, null, { polling: 250 });
    const patches = await page.evaluate(() => window.__oink!.lib.mask.findPatches(window.__oink!.engine.mudMask).length);
    expect(patches).toBeGreaterThanOrEqual(12);
    await page.waitForTimeout(4000);
    const fps = await page.evaluate(() => window.__oink!.engine.fps);
    expect(fps).toBeGreaterThan(20);
    // a 13th puddle is refused
    await page.getByRole('button', { name: 'Mud' }).click();
    const [x, y] = await toScreen(page, 2, -10);
    await drawStroke(page, [[x, y], [x + 30, y]]);
    await expect(page.locator('.toast')).toContainText('plenty');
    expect(errors).toEqual([]);
  });

  test('reduced motion: no flying splats, gentler everything', async ({ browser }) => {
    const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1200, height: 800 } });
    const page = await context.newPage();
    await openOink(page, 'empty');
    expect(await page.evaluate(() => window.__oink!.engine.reducedMotion)).toBe(true);
    await page.evaluate(() => {
      const o = window.__oink!;
      o.store.commit(o.lib.document.addPig(o.store.doc, { id: 'a', seed: 5, size: 1, x: 3.7, z: 2.0, heading: 0 }));
    });
    await page.waitForFunction(() => !!window.__oink!.engine.herd.view('a'), null, { polling: 250 });
    await page.evaluate(() => window.__oink!.engine.herd.herd.command('a', 'roll'));
    for (let i = 0; i < 10; i++) {
      await page.waitForTimeout(400);
      expect(await page.evaluate(() => window.__oink!.engine.herd.herd.splats.list.length)).toBe(0);
    }
    await context.close();
  });

  test('touch: draw a pig with a finger', async ({ browser }) => {
    const context = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await openOink(page, 'empty');
    const [x, y] = await toScreen(page, 7, -2);
    const pts = loop(x, y, 30);
    await page.evaluate((pts) => {
      const stage = document.querySelector('.stage')!;
      const canvas = document.querySelector('canvas')!;
      const fire = (type: string, [cx, cy]: [number, number]) =>
        canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: cx, clientY: cy, button: 0, buttons: type === 'pointerup' ? 0 : 1 }));
      fire('pointerdown', pts[0]);
      for (const p of pts.slice(1)) fire('pointermove', p);
      fire('pointerup', pts[pts.length - 1]);
      void stage;
    }, pts);
    await expect.poll(async () => (await pigs(page)).length).toBe(1);
    await context.close();
  });
});
