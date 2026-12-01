import { noise2 } from '../scene/noise';

/**
 * A pig's pose is a flat record of numbers, so blending between any two
 * actions is a per-key lerp. Every action is a pure function of its own
 * time (plus the pig's seed and a little context), so a pose is always
 * reproducible and testable, and interrupting an action can never strand
 * a joint. Angles in radians; offsets in pig units.
 */

export const POSE_KEYS = [
  'bodyY', 'pitch', 'roll', 'wiggle', 'squash', 'breathe', 'lie',
  'headPitch', 'headYaw', 'headRoll', 'earL', 'earR', 'earFlap',
  'tailWag', 'tailCurl', 'blink', 'snout',
  'FL', 'FR', 'HL', 'HR', 'splay', 'tuck',
] as const;

export type PoseKey = (typeof POSE_KEYS)[number];
export type Pose = Record<PoseKey, number>;

export function emptyPose(): Pose {
  const p = {} as Pose;
  for (const k of POSE_KEYS) p[k] = 0;
  return p;
}

export function blendPose(a: Pose, b: Pose, t: number): Pose {
  const out = {} as Pose;
  for (const k of POSE_KEYS) out[k] = a[k] + (b[k] - a[k]) * t;
  return out;
}

export function isFinitePose(p: Pose): boolean {
  return POSE_KEYS.every((k) => Number.isFinite(p[k]));
}

export type Action = 'idle' | 'wander' | 'graze' | 'roll' | 'nap' | 'shake' | 'leave' | 'held' | 'drop';

export interface PoseContext {
  t: number;
  seed: number;
  /** Walking speed relative to a full trot (0..~1.6). */
  stride: number;
  /** Gait phase in cycles (the simulation advances it with distance). */
  gait: number;
  /** Which side a roll or nap flops to: +1 right, -1 left. */
  side: number;
  /** Rolling in mud (a proper wallow) rather than on grass. */
  muddy: boolean;
  reduced: boolean;
  /** Seconds since touching down after a drop (drop only; < 0 while still falling). */
  landed?: number;
}

const TAU = Math.PI * 2;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const smooth = (t: number) => {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
};
const ramp = (t: number, a: number, b: number) => smooth((t - a) / (b - a));
const wobble = (t: number, seed: number, lane: number) => noise2(t, seed * 13.7 + lane * 31.1);
const hashf = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** Short events (blinks, ear flicks, sniffs) at irregular but deterministic times. */
export function pulse(t: number, seed: number, period: number, width: number, lane: number): number {
  const i = Math.floor(t / period);
  let v = 0;
  for (const k of [i - 1, i, i + 1]) {
    const at = (k + 0.15 + hashf(k + seed * 7.1 + lane) * 0.7) * period;
    if (hashf(k * 3.3 + seed + lane * 9.9) < 0.75) v = Math.max(v, Math.exp(-(((t - at) / width) ** 2)));
  }
  return v;
}

/** Breathing, blinking, ear flicks, a curly tail that never quite sits still, a twitchy snout. */
function life(p: Pose, t: number, seed: number): void {
  p.breathe = Math.sin((t * TAU) / 3.1 + seed);
  p.blink = pulse(t, seed, 3.7, 0.07, 1);
  p.earL = 0.1 * wobble(t * 0.5, seed, 2) + 0.45 * pulse(t, seed, 4.9, 0.08, 3);
  p.earR = 0.1 * wobble(t * 0.5, seed, 4) + 0.45 * pulse(t, seed, 5.7, 0.08, 5);
  p.tailWag = 0.15 * wobble(t * 0.8, seed, 6) + 0.5 * pulse(t, seed, 6.3, 0.25, 7) * Math.sin(t * 24);
  p.tailCurl = 0.1 * wobble(t * 0.6, seed, 8);
  // sniff, sniff
  p.snout = 0.25 * wobble(t * 1.5, seed, 9) + pulse(t, seed, 2.9, 0.3, 10) * Math.sin(t * 30);
}

export function idle(c: PoseContext): Pose {
  const { t, seed } = c;
  const p = emptyPose();
  life(p, t, seed);
  const look = wobble(t * 0.18, seed, 11);
  p.headYaw = 0.35 * look;
  p.headPitch = -0.04 + 0.1 * wobble(t * 0.22, seed, 12) - 0.12 * pulse(t, seed, 7.1, 0.6, 13);
  p.headRoll = 0.08 * wobble(t * 0.2, seed, 14) + 0.15 * pulse(t, seed, 9.3, 0.5, 15);
  p.wiggle = 0.03 * wobble(t * 0.15, seed, 16);
  p.bodyY = 0.004 * p.breathe;
  return p;
}

export const TROT_PERIOD = 0.44;

/** A bouncy little trot: diagonal legs together, a wiggly bum, the belly bobbing behind. */
export function walk(c: PoseContext): Pose {
  const { t, seed } = c;
  const p = emptyPose();
  life(p, t, seed);
  const s = Math.min(1.5, c.stride);
  const w = c.gait * TAU;
  const bob = Math.abs(Math.cos(w));
  const amp = 0.5 * Math.min(1, s * 1.2);
  p.FL = p.HR = amp * Math.sin(w);
  p.FR = p.HL = amp * Math.sin(w + Math.PI);
  p.bodyY = (0.012 + 0.008 * s) * bob - 0.004;
  p.squash = (0.04 * (1 - bob) - 0.012) * Math.min(1, s * 1.5);
  p.wiggle = 0.09 * Math.sin(w) * Math.min(1, s * 1.3);
  p.roll = 0.035 * Math.sin(w);
  p.pitch = 0.02 * Math.sin(2 * w);
  p.headPitch = -0.08 + 0.05 * Math.sin(2 * w + 0.7);
  p.headYaw = 0.12 * wobble(t * 0.3, seed, 20);
  p.earL += 0.25 * Math.sin(2 * w + 0.4);
  p.earR += 0.25 * Math.sin(2 * w + 0.9);
  p.tailWag = 0.35 * Math.sin(w * 2);
  return p;
}

export function graze(c: PoseContext): Pose {
  const { t, seed } = c;
  const p = emptyPose();
  life(p, t, seed);
  // snout down in the grass, nosing back and forth; every so often a look up to chew
  const cycle = 6 + 3 * hashf(Math.floor(t / 7) + seed);
  const phase = (t % cycle) / cycle;
  const up = ramp(phase, 0.78, 0.84) * (1 - ramp(phase, 0.94, 0.99));
  const nose = Math.sin(t * 1.4 + seed);
  const root = Math.max(0, Math.sin(t * 9 + seed)) ** 2;
  p.pitch = -0.07 * (1 - up);
  p.headPitch = -0.62 * (1 - up) - 0.06 * up + 0.07 * root * (1 - up);
  p.headYaw = (0.32 * nose + 0.05 * wobble(t, seed, 21)) * (1 - up) + 0.25 * up * wobble(t * 0.4, seed, 22);
  p.headRoll = 0.1 * nose * (1 - up) + 0.04 * Math.sin(t * 8) * up;
  p.snout = 1.2 * Math.sin(t * 17 + seed) * (1 - up) + p.snout * up;
  p.tailWag = 0.55 * Math.sin(t * 10) * (0.6 + 0.4 * Math.sin(t * 0.7 + seed));
  p.earL += 0.3 * (1 - up);
  p.earR += 0.3 * (1 - up);
  p.squash = 0.015 * root * (1 - up);
  p.FL = 0.08;
  p.FR = 0.04;
  return p;
}

// --- rolling -----------------------------------------------------------------

export const ROLL = {
  flop: 0.55,
  rockEnd: 4.4,
  upStart: 4.75,
  upEnd: 5.25,
  duration: 6.3,
  /** Seconds per side-to-side rock. */
  rock: 1.25,
};

/** Roll angle over the roll: onto the side, back and forth with legs in the air, then back up. */
export function rollAngle(t: number, side: number, reduced: boolean): number {
  const R = ROLL;
  if (t < R.flop) {
    // a little crouch, then flop
    return side * 1.6 * ramp(t, 0.18, R.flop) ** 1.6;
  }
  if (t < R.rockEnd) {
    const amp = reduced ? 0.32 : 0.62;
    const q = (t - R.flop) / R.rock;
    const enter = ramp(t, R.flop, R.flop + 0.5);
    return side * (1.6 + enter * (amp + amp * Math.sin(q * TAU - Math.PI / 2)));
  }
  if (t < R.upStart) return side * 1.6;
  if (t < R.upEnd) return side * 1.6 * (1 - ramp(t, R.upStart, R.upEnd));
  return 0;
}

/** A happy shake: the whole barrel shivers, ears flap, the belly sloshes. */
function shakePose(p: Pose, q: number, reduced: boolean): void {
  // q: 0..1 through the shake
  const env = Math.sin(Math.PI * clamp01(q)) * (1 - 0.4 * q);
  const amp = reduced ? 0.08 : 0.3;
  const s = Math.sin(q * TAU * 7.5);
  p.roll += amp * s * env;
  p.wiggle += amp * 0.6 * Math.sin(q * TAU * 7.5 + 1.2) * env;
  p.earFlap = (reduced ? 0.3 : 1) * s * env;
  p.headRoll += 0.25 * s * env;
  p.squash += 0.04 * Math.abs(s) * env;
  p.tailWag += 0.8 * s * env;
  p.blink = Math.max(p.blink, 0.85 * env);
}

export const SHAKE_DURATION = 1.1;

export function roll(c: PoseContext): Pose {
  const { t, seed, side, reduced } = c;
  const R = ROLL;
  const p = emptyPose();
  life(p, t, seed);
  p.roll = rollAngle(t, side, reduced);
  const down = ramp(t, 0.18, R.flop) * (1 - ramp(t, R.upStart, R.upEnd));
  p.lie = down;
  // crouch before the flop, splat on impact
  p.squash = 0.08 * ramp(t, 0, 0.18) * (1 - ramp(t, 0.18, 0.4));
  const impact = t - R.flop;
  if (impact > 0 && impact < 0.5) p.squash += 0.2 * Math.exp(-impact * 7) * Math.cos(impact * 22);
  // legs in the air: kicking happily while rocking
  const rocking = ramp(t, R.flop, R.flop + 0.3) * (1 - ramp(t, R.rockEnd - 0.1, R.rockEnd + 0.2));
  const kick = reduced ? 0.25 : 0.55;
  p.FL = kick * Math.sin(t * 9.5) * rocking;
  p.FR = kick * Math.sin(t * 9.5 + 2.1) * rocking;
  p.HL = kick * Math.sin(t * 8.3 + 1.0) * rocking;
  p.HR = kick * Math.sin(t * 8.3 + 3.3) * rocking;
  p.splay = 0.55 * rocking;
  p.headYaw = 0.35 * Math.sin(t * 2.3) * rocking;
  p.headPitch = 0.15 * rocking;
  p.snout = Math.sin(t * 20) * rocking;
  p.tailWag = 0.7 * Math.sin(t * 13) * rocking;
  // eyes half shut in bliss
  p.blink = Math.max(p.blink, 0.55 * rocking);
  // scramble up: legs paddle, a little stretch as it rises
  const up = ramp(t, R.upStart - 0.1, R.upStart + 0.1) * (1 - ramp(t, R.upEnd, R.upEnd + 0.2));
  p.FL += 0.6 * Math.sin(t * 22) * up;
  p.FR += 0.6 * Math.sin(t * 22 + Math.PI) * up;
  p.HL += 0.5 * Math.sin(t * 22 + 1) * up;
  p.HR += 0.5 * Math.sin(t * 22 + 1 + Math.PI) * up;
  p.squash -= 0.07 * up;
  if (t > R.upEnd) shakePose(p, (t - R.upEnd) / (R.duration - R.upEnd), reduced);
  void c.muddy;
  return p;
}

export function shake(c: PoseContext): Pose {
  const p = idle(c);
  shakePose(p, c.t / SHAKE_DURATION, c.reduced);
  return p;
}

// --- napping -------------------------------------------------------------------

export function nap(c: PoseContext): Pose {
  const { t, seed, side } = c;
  const p = emptyPose();
  life(p, t, seed);
  const down = ramp(t, 0, 0.9);
  p.lie = down;
  p.tuck = down;
  p.roll = side * 0.45 * ramp(t, 0.5, 1.4);
  // slow, deep sleepy breaths once settled
  const settled = ramp(t, 1.2, 2.5);
  p.breathe = p.breathe * (1 - settled) + 1.8 * Math.sin((t * TAU) / 4.4 + seed) * settled;
  p.blink = Math.max(p.blink, ramp(t, 0.8, 1.6));
  p.headPitch = -0.22 * down;
  p.headYaw = side * 0.18 * down;
  p.headRoll = side * 0.2 * down;
  p.earL = -0.25 * down + 0.15 * pulse(t, seed, 9.1, 0.1, 31);
  p.earR = -0.25 * down;
  p.tailWag *= 1 - settled;
  p.tailCurl = -0.4 * settled;
  p.snout *= 1 - settled * 0.8;
  p.squash = 0.06 * down;
  return p;
}

// --- carried and dropped -----------------------------------------------------------

export function held(c: PoseContext): Pose {
  const { t, seed } = c;
  const p = emptyPose();
  life(p, t, seed);
  // dangling: little legs paddle in the air, a wriggle, ears hang
  p.FL = 0.35 * Math.sin(t * 9);
  p.FR = 0.35 * Math.sin(t * 9 + 2);
  p.HL = 0.3 * Math.sin(t * 8 + 1);
  p.HR = 0.3 * Math.sin(t * 8 + 3);
  p.splay = 0.2;
  p.squash = -0.06;
  p.wiggle = 0.12 * Math.sin(t * 3.3);
  p.headPitch = -0.15 + 0.08 * Math.sin(t * 2.1);
  p.earL = p.earR = -0.35;
  p.tailCurl = 0.3;
  return p;
}

export function drop(c: PoseContext): Pose {
  const p = held(c);
  const since = c.landed ?? -1;
  if (since < 0) return p;
  // splat onto the ground and wobble back up
  const k = Math.exp(-since * 5);
  const settle = ramp(since, 0, 0.25);
  const out = blendPose(p, idle(c), settle);
  out.squash = 0.3 * k * Math.cos(since * 16) * (c.reduced ? 0.4 : 1);
  return out;
}

export function evaluate(action: Action, c: PoseContext): Pose {
  switch (action) {
    case 'idle': return idle(c);
    case 'wander': return walk(c);
    case 'leave': return walk(c);
    case 'graze': return graze(c);
    case 'roll': return roll(c);
    case 'nap': return nap(c);
    case 'shake': return shake(c);
    case 'held': return held(c);
    case 'drop': return drop(c);
  }
}
