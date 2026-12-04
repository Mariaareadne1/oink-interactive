import { describe, expect, it } from 'vitest';
import { formatClock, MAX_RECORDING_SECONDS, pickRecordingType } from '../../src/capture/recorder';

describe('recorder', () => {
  it('prefers MP4 and falls back to WebM', () => {
    expect(pickRecordingType(() => true)).toBe('video/mp4;codecs=avc1.640028');
    expect(pickRecordingType((t) => t.startsWith('video/webm'))).toBe('video/webm;codecs=vp9');
    expect(pickRecordingType(() => false)).toBeNull();
  });

  it('shows elapsed time as m:ss', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(7_900)).toBe('0:07');
    expect(formatClock(102_000)).toBe('1:42');
    expect(formatClock(-50)).toBe('0:00');
  });

  it('caps a forgotten recording at five minutes', () => {
    expect(MAX_RECORDING_SECONDS).toBe(300);
  });
});
