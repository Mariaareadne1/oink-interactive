import { describe, expect, test } from 'vitest';
import * as THREE from 'three';
import { buildPigGeometries } from '../../src/pig/pigGeometry';
import { BUILDS } from '../../src/pig/anatomy';

/**
 * Edges used by exactly one triangle are holes. Surface nets welds by grid
 * vertex, so a closed body has none; a body clipped by its meshing grid does.
 */
function openEdges(geo: THREE.BufferGeometry): number {
  const index = geo.getIndex()!.array;
  const count = new Map<string, number>();
  for (let t = 0; t < index.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = index[t + e];
      const b = index[t + ((e + 1) % 3)];
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      count.set(key, (count.get(key) ?? 0) + 1);
    }
  }
  let open = 0;
  for (const n of count.values()) if (n === 1) open++;
  return open;
}

describe('pig meshes', () => {
  test.each(BUILDS.map((_, i) => i))('build %i body is closed (no holes)', (i) => {
    const { body } = buildPigGeometries(i);
    expect(body.getIndex()!.count).toBeGreaterThan(3000);
    expect(openEdges(body)).toBe(0);
  }, 30_000);

  test('plumper builds are rounder: wider and deeper relative to length', () => {
    const ratio = (i: number) => {
      const { body } = buildPigGeometries(i);
      body.computeBoundingBox();
      const s = body.boundingBox!.getSize(new THREE.Vector3());
      return (s.y + s.z) / 2 / s.x;
    };
    expect(ratio(4)).toBeGreaterThan(ratio(1) * 1.1);
  }, 30_000);
});
