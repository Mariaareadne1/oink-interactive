import type { Page } from '@playwright/test';

export async function openMeadow(page: Page, query = 'empty'): Promise<void> {
  await page.goto(query ? `/?${query}` : '/');
  await page.waitForFunction(() => window.__meadow && !window.__meadow.store.get().loading, null, { timeout: 90_000 });
}

/** A loose sheep outline around (cx, cy), head bump on the right. */
export function sheepStroke(cx: number, cy: number, s = 1): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 60; i++) {
    const t = (i / 60) * Math.PI * 2;
    const head = Math.exp(-((t - 5.6) ** 2) / 0.12);
    pts.push([cx + (Math.cos(t) * 60 + head * 28) * s, cy + (Math.sin(t) * 34 - head * 22) * s]);
  }
  return pts;
}

export async function drawStroke(page: Page, pts: [number, number][]): Promise<void> {
  await page.mouse.move(pts[0][0], pts[0][1]);
  await page.mouse.down();
  for (const [x, y] of pts.slice(1)) await page.mouse.move(x, y, { steps: 2 });
  await page.mouse.up();
}

export async function sheepIds(page: Page): Promise<string[]> {
  return page.evaluate(() => window.__meadow!.store.doc.sheep.map((s) => s.id));
}

export async function waitFormed(page: Page, id: string): Promise<void> {
  await page.waitForFunction((i) => window.__meadow!.engine.flock.isFormed(i), id, { timeout: 60_000 });
}

/** Screen-space box of a sheep's visible body (CSS px). */
export async function screenBox(page: Page, id: string) {
  return page.evaluate((i) => {
    const m = window.__meadow!;
    const sheep = m.engine.flock.get(i)!.sheep!;
    const b = sheep.bounds();
    const cam = m.engine.camera;
    const rect = m.engine.canvas.getBoundingClientRect();
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let k = 0; k < 8; k++) {
      const v = b.min.clone();
      if (k & 1) v.x = b.max.x;
      if (k & 2) v.y = b.max.y;
      if (k & 4) v.z = b.max.z;
      v.project(cam);
      const sx = rect.left + ((v.x + 1) / 2) * rect.width;
      const sy = rect.top + ((1 - v.y) / 2) * rect.height;
      minX = Math.min(minX, sx); maxX = Math.max(maxX, sx); minY = Math.min(minY, sy); maxY = Math.max(maxY, sy);
    }
    return { x: (minX + maxX) / 2, y: (minY + maxY) / 2, w: maxX - minX, h: maxY - minY };
  }, id);
}

/** Render a PNG through the app's capture path and measure its pixels in the page. */
export async function captureStats(page: Page) {
  return page.evaluate(async () => {
    const blob = await window.__meadow!.engine.capturePNG(1);
    const bmp = await createImageBitmap(blob);
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0);
    const d = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
    let sum = 0, sumSq = 0, n = 0, paper = 0, grassGreen = 0;
    for (let i = 0; i < d.length; i += 4 * 97) {
      const l = (d[i] + d[i + 1] + d[i + 2]) / 3;
      sum += l; sumSq += l * l; n++;
      if (l > 215 && Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) < 30) paper++;
      if (d[i + 1] > d[i] + 10 && d[i + 1] > d[i + 2] + 10) grassGreen++;
    }
    const mean = sum / n;
    return { width: bmp.width, height: bmp.height, size: blob.size, mean, std: Math.sqrt(sumSq / n - mean * mean), paper: paper / n, grass: grassGreen / n };
  });
}
