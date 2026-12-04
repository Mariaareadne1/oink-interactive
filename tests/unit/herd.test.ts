import { describe, expect, test } from 'vitest';
import { Herd, STEP, type HerdWorld } from '../../src/pig/herd';
import { findPatches, isMud, mudAt, startingMask, type MudMask } from '../../src/mud/mask';
import { isStream, streamX, terrainHeight } from '../../src/scene/terrainHeight';
import { BALE_FOOTPRINT, BALES } from '../../src/scene/farmLayout';

function world(mask: MudMask = startingMask()): HerdWorld {
  const patches = findPatches(mask);
  return {
    height: terrainHeight,
    mud: (x, z) => mudAt(mask, x, z),
    isWater: isStream,
    patches: () => patches,
  };
}

const seconds = (h: Herd, s: number) => {
  for (let i = 0; i < Math.round(s / STEP); i++) h.step();
};

const snapshot = (h: Herd) => [...h.brains.values()].map((b) => [b.id, b.x.toFixed(5), b.z.toFixed(5), b.action, b.coat.muddiness().toFixed(5)]);

function family(h: Herd) {
  h.add({ id: 'mum', seed: 4, size: 1.1, x: 8, z: -5, heading: 0 });
  h.add({ id: 'a', seed: 5, size: 0.5, x: 7, z: -4.5, heading: 0, motherId: 'mum' });
  h.add({ id: 'b', seed: 6, size: 0.48, x: 6.5, z: -5.5, heading: 0, motherId: 'mum' });
}

describe('herd simulation', () => {
  test('is deterministic: the same seeds play out identically', () => {
    const a = new Herd(world());
    const b = new Herd(world());
    family(a);
    family(b);
    seconds(a, 30);
    seconds(b, 30);
    expect(snapshot(a)).toEqual(snapshot(b));
  });

  test('a piglet keeps a mother, and only grown pigs can be mothers', () => {
    const h = new Herd(world());
    family(h);
    expect(h.brains.get('a')!.motherId).toBe('mum');
    expect(h.pigletsOf('mum')).toHaveLength(2);
    const near = h.motherNear(7, -5, 4.5);
    expect(near?.id).toBe('mum');
    // a piglet can't be anybody's mother
    const odd = h.add({ id: 'c', seed: 7, size: 0.5, x: 0, z: 0, heading: 0, motherId: 'a' });
    expect(odd.motherId).toBeNull();
  });

  test('piglets follow mum when she wanders off', () => {
    const h = new Herd(world());
    family(h);
    seconds(h, 1);
    h.command('mum', 'wander');
    seconds(h, 10);
    const mum = h.brains.get('mum')!;
    expect(Math.hypot(mum.x - 8, mum.z + 5)).toBeGreaterThan(1);
    for (const id of ['a', 'b']) {
      const p = h.brains.get(id)!;
      expect(Math.hypot(p.x - mum.x, p.z - mum.z)).toBeLessThan(4);
    }
  });

  test('piglets copy what mum does a beat later', () => {
    const h = new Herd(world());
    family(h);
    seconds(h, 2);
    expect(h.command('mum', 'nap')).toBe(true);
    seconds(h, 0.2);
    expect(h.brains.get('a')!.action).not.toBe('nap');
    seconds(h, 3);
    expect(h.brains.get('a')!.action).toBe('nap');
    expect(h.brains.get('b')!.action).toBe('nap');
  });

  test('a lone piglet attaches to a grown pig that comes close', () => {
    const h = new Herd(world());
    h.add({ id: 'kid', seed: 8, size: 0.5, x: 10, z: -6, heading: 0 });
    seconds(h, 1);
    expect(h.brains.get('kid')!.motherId).toBeNull();
    const kid = h.brains.get('kid')!;
    h.add({ id: 'big', seed: 9, size: 1.1, x: kid.x + 1.2, z: kid.z, heading: 0 });
    seconds(h, 2);
    expect(h.brains.get('kid')!.motherId).toBe('big');
  });

  test('rolling in mud makes a pig muddy and throws splats', () => {
    const mask = startingMask();
    const h = new Herd(world(mask));
    // the big central wallow
    expect(isMud(mask, 3.7, 2.0)).toBe(true);
    h.add({ id: 'p', seed: 3, size: 1, x: 3.7, z: 2.0, heading: 0 });
    seconds(h, 1);
    h.command('p', 'roll');
    let splats = 0;
    for (let i = 0; i < 60 * 4; i++) {
      h.step();
      splats = Math.max(splats, h.splats.list.length);
    }
    expect(splats).toBeGreaterThan(0);
    expect(h.brains.get('p')!.coat.muddiness()).toBeGreaterThan(0.25);
  });

  test('a muddy pig in the stream comes out pink', () => {
    const h = new Herd(world());
    const z = 3;
    h.add({ id: 'p', seed: 3, size: 1, x: streamX(z), z, heading: 0, mud: 0.8 });
    const b = h.brains.get('p')!;
    const before = b.coat.muddiness();
    expect(before).toBeGreaterThan(0.4);
    for (let i = 0; i < 60 * 3; i++) {
      b.x = streamX(z);
      b.z = z;
      h.step();
    }
    expect(b.coat.muddiness()).toBeLessThan(before * 0.2);
  });

  test('reduced motion: no flying splats', () => {
    const h = new Herd(world());
    h.reduced = true;
    h.add({ id: 'p', seed: 3, size: 1, x: 3.7, z: 2.0, heading: 0 });
    seconds(h, 1);
    h.command('p', 'roll');
    for (let i = 0; i < 60 * 4; i++) {
      h.step();
      expect(h.splats.list.length).toBe(0);
    }
  });

  test('a pig walks round a hay bale, never through it', () => {
    const h = new Herd(world());
    const bale = BALES[2];
    h.add({ id: 'p', seed: 3, size: 1, x: bale.x - 2.5, z: bale.z - 0.6, heading: 0 });
    seconds(h, 0.5);
    const b = h.brains.get('p')!;
    b.target = [bale.x + 2.5, bale.z - 0.3];
    b.start('wander', 30, { commanded: true });
    let closest = Infinity;
    for (let i = 0; i < 60 * 12; i++) {
      h.step();
      closest = Math.min(closest, Math.hypot(b.x - bale.x, b.z - bale.z));
    }
    expect(closest).toBeGreaterThan(BALE_FOOTPRINT);
    expect(b.x).toBeGreaterThan(bale.x + 1);
  });

  test('a removed pig trots off the tile and is gone', () => {
    const h = new Herd(world());
    h.add({ id: 'p', seed: 3, size: 1, x: 8, z: -5, heading: 0 });
    seconds(h, 1);
    h.leave('p');
    let gone = false;
    for (let i = 0; i < 60 * 40 && !gone; i++) {
      h.step();
      gone = h.takeEvents().some((e) => e.type === 'gone');
      // fences run round the back and sides: it leaves through the open front
      const b = h.brains.get('p');
      if (b && Math.abs(b.x) > 17 && !gone) throw new Error(`left through a side at x=${b.x.toFixed(1)}`);
    }
    expect(gone).toBe(true);
  });
});
