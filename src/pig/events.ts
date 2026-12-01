/** Things the simulation tells the rest of the app about, once per occurrence. */

export type SoundKind = 'oink' | 'snort' | 'squeal' | 'squelch' | 'plop' | 'snuffle' | 'sigh' | 'splash' | 'pop';

/**
 * Marks left in the mud surface (and on the grass):
 *   footprint — a trotter pressing in, with a little rim
 *   wallow    — a pig-shaped hollow where it lay and rolled
 *   ring      — an impulse that sends a ripple outward
 *   push      — a ridge shoved up in front of a walking pig
 *   stain     — a dark mud spot on the grass (a landed splat)
 *   print     — a faint muddy hoofprint on the grass
 *   gloss     — fresh, extra-wet mud (just painted or churned)
 */
export type StampKind = 'footprint' | 'wallow' | 'ring' | 'push' | 'stain' | 'print' | 'gloss';

export interface SoundEvent {
  type: 'sound';
  sound: SoundKind;
  x: number;
  z: number;
  /** 1 = a grown pig; piglets are higher. */
  pitch: number;
  gain: number;
}

export interface StampEvent {
  type: 'stamp';
  stamp: StampKind;
  x: number;
  z: number;
  /** Radius in metres. */
  r: number;
  /** Strength 0..1. */
  s: number;
  heading: number;
}

export interface FlakeEvent {
  type: 'flakes';
  x: number;
  y: number;
  z: number;
  count: number;
}

export interface GoneEvent {
  type: 'gone';
  id: string;
}

export type HerdEvent = SoundEvent | StampEvent | FlakeEvent | GoneEvent;
