import { describe, expect, test } from 'vitest';
import { buildIndexFor, isPigletSize, MAX_SIZE, MIN_SIZE, sizeFromLoop } from '../../src/pig/anatomy';

describe('loop size → pig', () => {
  test('small loops make piglets across a comfortable band', () => {
    for (const d of [0.9, 1.3, 1.7, 1.95]) expect(isPigletSize(sizeFromLoop(d))).toBe(true);
    expect(isPigletSize(sizeFromLoop(2.4))).toBe(false);
  });

  test('bigger loops make bigger, rounder pigs, and it never jumps backwards', () => {
    let last = 0;
    for (let d = 0.5; d < 8; d += 0.05) {
      const s = sizeFromLoop(d);
      expect(s).toBeGreaterThanOrEqual(last);
      last = s;
    }
    expect(sizeFromLoop(0.1)).toBe(MIN_SIZE);
    expect(sizeFromLoop(20)).toBe(MAX_SIZE);
    expect(buildIndexFor(sizeFromLoop(1.2))).toBe(0);
    expect(buildIndexFor(sizeFromLoop(2.6))).toBeLessThan(buildIndexFor(sizeFromLoop(5.6)));
    expect(buildIndexFor(sizeFromLoop(5.6))).toBe(4);
  });
});
