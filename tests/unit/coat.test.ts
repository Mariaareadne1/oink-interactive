import { describe, expect, test } from 'vitest';
import { DRY_TIME, FLAKE_TIME, PigCoat } from '../../src/pig/coat';

const run = (coat: PigCoat, seconds: number, step = 0.1) => {
  for (let t = 0; t < seconds; t += step) coat.update(step);
};

describe('muddiness', () => {
  test('lying on one side coats that side, not the other', () => {
    const coat = new PigCoat(1);
    coat.coatWhere((d) => Math.max(0, d.z), 1, 2);
    const m = coat.muddiness();
    expect(m).toBeGreaterThan(0.2);
    expect(m).toBeLessThan(0.6);
    // the other side gets it too after rolling over
    coat.coatWhere((d) => Math.max(0, -d.z), 1, 2);
    expect(coat.muddiness()).toBeGreaterThan(m + 0.15);
  });

  test('walking in mud cakes the legs up to the mud line', () => {
    const coat = new PigCoat(2);
    for (let i = 0; i < 60; i++) coat.cakeLegs(0.5, 1, 1 / 30);
    expect(coat.legs.FL.amount).toBeCloseTo(0.5, 2);
    expect(coat.legs.HR.wet).toBe(1);
    expect(coat.muddiness()).toBeGreaterThan(0);
  });

  test('a splat leaves a spot', () => {
    const coat = new PigCoat(3);
    coat.spot({ x: 0, y: 1, z: 0 }, 0.5, 0.8);
    expect(coat.muddiness()).toBeGreaterThan(0.005);
    expect(coat.wetness()).toBe(1);
  });

  test('wet mud dries, then flakes away until the pig is pink again', () => {
    const coat = new PigCoat(4);
    coat.coatWhere(() => 1, 1, 2);
    const full = coat.muddiness();
    expect(full).toBeGreaterThan(0.8);
    run(coat, DRY_TIME * 0.5);
    expect(coat.wetness()).toBeGreaterThan(0.3);
    expect(coat.wetness()).toBeLessThan(0.7);
    expect(coat.muddiness()).toBeCloseTo(full, 1);
    run(coat, DRY_TIME * 0.6);
    expect(coat.wetness()).toBeLessThan(0.15);
    expect(coat.takeFlakes()).toBeGreaterThan(0);
    run(coat, FLAKE_TIME * 3);
    expect(coat.muddiness()).toBeLessThan(0.05);
  });

  test('the stream rinses everything off within seconds', () => {
    const coat = new PigCoat(5);
    coat.coatWhere(() => 1, 1, 2);
    coat.cakeLegs(0.7, 2, 1);
    for (let i = 0; i < 60 * 4; i++) coat.rinse(1 / 60);
    expect(coat.muddiness()).toBeLessThan(0.01);
  });

  test('a shake throws off wet mud but not dried mud', () => {
    const wet = new PigCoat(6);
    wet.coatWhere(() => 1, 1, 2);
    const before = wet.muddiness();
    wet.shakeOff(0.5);
    expect(wet.muddiness()).toBeLessThan(before * 0.7);

    const dry = new PigCoat(6);
    dry.restore(0.6, 6);
    for (let k = 0; k < dry.wet.length; k++) dry.wet[k] = 0;
    const d0 = dry.muddiness();
    dry.shakeOff(0.5);
    expect(dry.muddiness()).toBeCloseTo(d0, 5);
  });

  test('restoring a saved level gives about that much (old, dried) mud', () => {
    const coat = new PigCoat(7);
    coat.restore(0.5, 7);
    expect(coat.muddiness()).toBeGreaterThan(0.3);
    expect(coat.muddiness()).toBeLessThan(0.75);
    expect(coat.wetness()).toBeLessThan(0.3);
  });
});
