import { describe, expect, test } from 'vitest';
import {
  dabsAlong,
  decodeMask,
  emptyMask,
  encodeMask,
  findPatches,
  isMud,
  isMudBlocked,
  MAX_MUD_AREA,
  mudArea,
  mudAt,
  stampMud,
  startingMask,
} from '../../src/mud/mask';
import { pathX, streamX } from '../../src/scene/terrainHeight';

/** An open spot of meadow away from path, stream and edge. */
const OPEN: [number, number] = [10, -6];

describe('mud brush stamping', () => {
  test('a dab lays a round soft patch where it lands', () => {
    // Arrange
    const m = emptyMask();
    // Act
    const changed = stampMud(m, [{ x: OPEN[0], z: OPEN[1], radius: 1, strength: 1 }]);
    // Assert
    expect(changed).toBeGreaterThan(100);
    expect(isMud(m, OPEN[0], OPEN[1])).toBe(true);
    expect(isMud(m, OPEN[0] + 2, OPEN[1])).toBe(false);
    const area = mudArea(m);
    expect(area).toBeGreaterThan(Math.PI * 0.5);
    expect(area).toBeLessThan(Math.PI * 1.6);
  });

  test('a stroke lays mud all along its length', () => {
    const m = emptyMask();
    stampMud(m, dabsAlong([{ x: 8, z: -6 }, { x: 12, z: -6 }], 0.6, 1));
    for (const x of [8, 9, 10, 11, 12]) expect(isMud(m, x, -6)).toBe(true);
    expect(findPatches(m)).toHaveLength(1);
  });

  test('overlapping strokes merge into one patch', () => {
    const m = emptyMask();
    stampMud(m, dabsAlong([{ x: 8, z: -6 }, { x: 10, z: -6 }], 0.6, 1));
    stampMud(m, dabsAlong([{ x: 13, z: -6 }, { x: 15, z: -6 }], 0.6, 1));
    expect(findPatches(m)).toHaveLength(2);
    stampMud(m, dabsAlong([{ x: 9.5, z: -6 }, { x: 13.5, z: -6 }], 0.6, 1));
    expect(findPatches(m)).toHaveLength(1);
  });

  test('path, stream and the tile edge are quietly skipped', () => {
    const m = emptyMask();
    const onPath: [number, number] = [pathX(0), 0];
    const inStream: [number, number] = [streamX(3), 3];
    const atEdge: [number, number] = [17.6, 0];
    for (const [x, z] of [onPath, inStream, atEdge]) {
      expect(isMudBlocked(x, z)).toBe(true);
      stampMud(m, [{ x, z, radius: 0.7, strength: 1 }]);
      expect(mudAt(m, x, z)).toBe(0);
    }
  });

  test('the area budget stops the mud spreading past the cap', () => {
    const m = emptyMask();
    stampMud(m, dabsAlong([{ x: -14, z: -9 }, { x: -2, z: -9 }], 1.2, 1), 3);
    expect(mudArea(m)).toBeLessThan(3.6);
    expect(MAX_MUD_AREA).toBeGreaterThan(50);
  });
});

describe('patches', () => {
  test('the meadow opens with four puddles, one of them by the stream', () => {
    const patches = findPatches(startingMask());
    expect(patches).toHaveLength(4);
    const byStream = patches.some((p) => Math.abs(p.cx - streamX(p.cz)) < 4);
    expect(byStream).toBe(true);
    for (const p of patches) for (const [x, z] of p.spots) expect(isMudBlocked(x, z)).toBe(false);
  });

  test('the starting puddles are roomy, with space left to paint', () => {
    // Arrange: areas in m² (they were once 8.4, 4.4, 2.8 and 1.8, which looked lost on the tile)
    const areas = findPatches(startingMask()).map((p) => p.area);
    const total = areas.reduce((sum, a) => sum + a, 0);
    // Assert
    expect(areas[0]).toBeGreaterThan(18);
    expect(areas[areas.length - 1]).toBeGreaterThan(4);
    expect(total).toBeLessThan(MAX_MUD_AREA * 0.5);
  });

  test('patches are sorted largest first', () => {
    const areas = findPatches(startingMask()).map((p) => p.area);
    expect([...areas].sort((a, b) => b - a)).toEqual(areas);
  });
});

describe('mask persistence', () => {
  test('encode → decode keeps every solid cell and is compact', () => {
    const m = startingMask();
    const text = encodeMask(m);
    expect(text.length).toBeLessThan(8000);
    const back = decodeMask(text)!;
    expect(back).not.toBeNull();
    expect(Math.abs(mudArea(back) - mudArea(m))).toBeLessThan(0.5);
    expect(findPatches(back)).toHaveLength(findPatches(m).length);
  });

  test('rejects garbage and wrong sizes', () => {
    expect(decodeMask(42)).toBeNull();
    expect(decodeMask('%%%not base64')).toBeNull();
    expect(decodeMask(btoa(String.fromCharCode(3, 10)))).toBeNull();
    expect(decodeMask(btoa(String.fromCharCode(99, 1)))).toBeNull();
  });
});
