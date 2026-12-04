import type { Page } from '@playwright/test';

export async function openOink(page: Page, query = 'empty'): Promise<void> {
  await page.goto(query ? `/?${query}` : '/');
  await page.waitForFunction(() => window.__oink && !window.__oink.store.get().loading, null, { timeout: 90_000, polling: 250 });
}

/** Client (CSS px) position of a world point on the ground. */
export async function toScreen(page: Page, x: number, z: number): Promise<[number, number]> {
  return page.evaluate(([x, z]) => {
    const o = window.__oink!;
    const cam = o.engine.camera;
    const rect = o.engine.canvas.getBoundingClientRect();
    const y = o.lib.terrain.terrainHeight(x, z);
    const v = cam.position.clone().set(x, y, z).project(cam);
    return [rect.left + ((v.x + 1) / 2) * rect.width, rect.top + ((1 - v.y) / 2) * rect.height] as [number, number];
  }, [x, z]);
}

/** A round loop of radius r (px) around a screen point, closed. */
export function loop(cx: number, cy: number, r: number, squash = 0.8): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 48; i++) {
    const t = (i / 48) * Math.PI * 2;
    pts.push([cx + Math.cos(t) * r, cy + Math.sin(t) * r * squash]);
  }
  return pts;
}

export async function drawStroke(page: Page, pts: [number, number][]): Promise<void> {
  await page.mouse.move(pts[0][0], pts[0][1]);
  await page.mouse.down();
  for (const [x, y] of pts.slice(1)) await page.mouse.move(x, y, { steps: 2 });
  await page.mouse.up();
}

export async function pigs(page: Page) {
  return page.evaluate(() => window.__oink!.store.doc.pigs.map((p) => ({ ...p })));
}

/** Where the herd really has each pig right now. */
export async function live(page: Page, id: string) {
  return page.evaluate((i) => {
    const b = window.__oink!.engine.herd.brain(i);
    return b ? { x: b.x, z: b.z, action: b.action, mud: b.coat.muddiness(), legs: b.coat.legs.FL.amount, motherId: b.motherId, lift: b.lift } : null;
  }, id);
}

export async function mudArea(page: Page): Promise<number> {
  return page.evaluate(() => window.__oink!.lib.mask.mudArea(window.__oink!.engine.mudMask));
}

/** Render a PNG through the app's capture path and measure its pixels in the page. */
export async function captureStats(page: Page) {
  return page.evaluate(async () => {
    const blob = await window.__oink!.engine.capturePNG(1);
    const bmp = await createImageBitmap(blob);
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0);
    const d = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
    let sum = 0, sumSq = 0, n = 0, grass = 0, pink = 0, mud = 0;
    for (let i = 0; i < d.length; i += 4 * 37) {
      const [r, g, b] = [d[i], d[i + 1], d[i + 2]];
      const l = (r + g + b) / 3;
      sum += l; sumSq += l * l; n++;
      // the fields run from green to buttery yellow: far more green than blue, red no more than a little ahead
      if (g > b * 1.8 && g >= r - 40) grass++;
      if (r > 200 && g > 110 && g < 190 && b > 100 && b < 180 && r - g > 40) pink++;
      if (r > g + 12 && g > b && r < 120 && l < 90) mud++;
    }
    const mean = sum / n;
    return { width: bmp.width, height: bmp.height, size: blob.size, mean, std: Math.sqrt(sumSq / n - mean * mean), grass: grass / n, pink: pink / n, mud: mud / n };
  });
}
