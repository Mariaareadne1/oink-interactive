import { describe, expect, test } from 'vitest';
import { BALE_FOOTPRINT, BALES, FENCES, isUnderBale, pushOutOfBales } from '../../src/scene/farmLayout';
import { clampToMeadow, edgeDistance, isInMeadow, MEADOW_BOUNDS, PATH_HALF_WIDTH, pathX, STREAM_HALF_WIDTH, streamX } from '../../src/scene/terrainHeight';
import { findPatches, isMudBlocked, startingMask, stampMud, emptyMask, isMud } from '../../src/mud/mask';

describe('the farm layout', () => {
  test('bales sit on open grass: off the path, out of the stream, clear of the starting puddles', () => {
    const puddles = findPatches(startingMask());
    for (const b of BALES) {
      expect(Math.abs(b.x - pathX(b.z))).toBeGreaterThan(PATH_HALF_WIDTH + BALE_FOOTPRINT);
      expect(Math.abs(b.x - streamX(b.z))).toBeGreaterThan(STREAM_HALF_WIDTH + BALE_FOOTPRINT + 0.5);
      expect(edgeDistance(b.x, b.z)).toBeGreaterThan(1.5);
      for (const p of puddles) expect(Math.hypot(b.x - p.cx, b.z - p.cz)).toBeGreaterThan(3);
    }
  });

  test('fences run just outside where pigs roam, and never across the path or stream', () => {
    for (const run of FENCES) {
      const [[ax, az], [bx, bz]] = run;
      for (let t = 0; t <= 1; t += 0.02) {
        const x = ax + (bx - ax) * t;
        const z = az + (bz - az) * t;
        expect(Math.abs(x) > MEADOW_BOUNDS.halfX || Math.abs(z) > MEADOW_BOUNDS.halfZ).toBe(true);
        expect(edgeDistance(x, z)).toBeGreaterThan(0.6);
        expect(Math.abs(x - pathX(z))).toBeGreaterThan(PATH_HALF_WIDTH + 0.3);
        expect(Math.abs(x - streamX(z))).toBeGreaterThan(STREAM_HALF_WIDTH + 0.3);
      }
    }
  });

  test('a pig is nudged out of a bale and the meadow treats bales as not-ground', () => {
    const b = BALES[0];
    expect(isUnderBale(b.x, b.z)).toBe(true);
    const [x, z] = pushOutOfBales(b.x + 0.1, b.z, 0.4);
    for (const o of BALES) expect(Math.hypot(x - o.x, z - o.z)).toBeGreaterThan(BALE_FOOTPRINT + 0.4 - 0.01);
    expect(pushOutOfBales(0, 0, 0.4)).toEqual([0, 0]);
    expect(isInMeadow(b.x, b.z)).toBe(false);
    const [cx, cz] = clampToMeadow(b.x, b.z);
    expect(isUnderBale(cx, cz)).toBe(false);
    expect(isInMeadow(cx, cz)).toBe(true);
    // a pig dropped on the outer side of a bale by the front edge is moved inwards, not off the meadow
    for (const o of BALES) {
      const [ox, oz] = clampToMeadow(o.x, o.z + Math.sign(o.z) * 0.3);
      expect(isInMeadow(ox, oz)).toBe(true);
    }
  });

  test('mud cannot be painted under a bale', () => {
    const b = BALES[0];
    expect(isMudBlocked(b.x, b.z)).toBe(true);
    const m = emptyMask();
    stampMud(m, [{ x: b.x, z: b.z, radius: 1.2, strength: 1 }]);
    expect(isMud(m, b.x, b.z)).toBe(false);
  });
});
