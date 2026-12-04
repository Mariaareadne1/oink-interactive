import { describe, expect, test } from 'vitest';
import { isAudible } from '../../src/audio/Sound';
import type { SoundKind } from '../../src/pig/events';

describe('sounds', () => {
  test('only oinks are heard: grown-up oinks and piglet squeaks', () => {
    expect(isAudible('oink')).toBe(true);
    expect(isAudible('squeal')).toBe(true);
  });

  test('every other noise is silent', () => {
    const quiet: SoundKind[] = ['snort', 'squelch', 'plop', 'snuffle', 'sigh', 'splash', 'pop'];
    for (const kind of quiet) expect(isAudible(kind)).toBe(false);
  });
});
