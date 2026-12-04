import { describe, expect, test } from 'vitest';
import * as THREE from 'three';
import { applyLight, LIGHTS, readLightMode, saveLightMode, sunVector } from '../../src/scene/lighting';
import { createWorldUniforms } from '../../src/scene/world';

describe('time of day', () => {
  test('midday is the light the meadow always had', () => {
    const world = createWorldUniforms();
    const before = world.uSunDir.value.clone();
    applyLight(world, 'day');
    expect(world.uSunDir.value.distanceTo(before)).toBeLessThan(1e-6);
  });

  test('afternoon sun is lower, from the other side, and warmer', () => {
    const world = createWorldUniforms();
    applyLight(world, 'afternoon');
    const sun = world.uSunDir.value;
    expect(sun.y).toBeLessThan(sunVector('day').y - 0.2);
    expect(sun.x).toBeGreaterThan(0);
    // long shadows: a 1 m post throws a shadow over 2 m long
    expect(Math.hypot(sun.x, sun.z) / sun.y).toBeGreaterThan(2);
    const c = new THREE.Color(LIGHTS.afternoon.sun);
    expect(c.r - c.b).toBeGreaterThan(new THREE.Color(LIGHTS.day.sun).r - new THREE.Color(LIGHTS.day.sun).b);
  });

  test('the choice is remembered, and anything odd falls back to midday', () => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    expect(readLightMode()).toBe('day');
    saveLightMode('afternoon');
    expect(readLightMode()).toBe('afternoon');
    store.set('oink.light', 'midnight');
    expect(readLightMode()).toBe('day');
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });
});
