/**
 * Proportions of an OINK pig, in pig units (multiply by the root scale for
 * metres). Local space: +x forward toward the snout, +y up, ±z to the sides.
 *
 * A pig is a soft pink barrel that is nearly a ball, on four short stubs.
 * The drawn circle picks a *build*: piglets are tiny, round and big-headed;
 * grown pigs get plumper as they get bigger — the body widens and deepens
 * much more than it lengthens. Each build is meshed once and shared.
 */

export type Vec3 = [number, number, number];

export interface Build {
  /** 0 = a lean pig … 1 = a ball. */
  plump: number;
  /** Length scale of the body masses. */
  length: number;
  /** Head size relative to a grown pig's. */
  head: number;
  /** How far the trotters sit below the hips. */
  legLength: number;
  piglet: boolean;
}

/** Five builds: one piglet and four grown plumpnesses. */
export const BUILDS: Build[] = [
  { plump: 0.85, length: 0.8, head: 1.27, legLength: 0.115, piglet: true },
  { plump: 0.0, length: 1.0, head: 1.0, legLength: 0.14, piglet: false },
  { plump: 0.34, length: 1.0, head: 0.98, legLength: 0.13, piglet: false },
  { plump: 0.67, length: 0.99, head: 0.95, legLength: 0.12, piglet: false },
  { plump: 1.0, length: 0.98, head: 0.92, legLength: 0.11, piglet: false },
];

/** Drawn size (root-scale multiplier) below which a pig is a piglet. */
export const PIGLET_SIZE = 0.66;
export const MIN_SIZE = 0.42;
export const MAX_SIZE = 1.45;
/** The meadow is a miniature: characters are drawn larger than life. */
export const PIG_SCALE = 2.0;

export function isPigletSize(size: number): boolean {
  return size < PIGLET_SIZE;
}

/**
 * Drawn loop diameter (m on the ground) → pig size. Piecewise so that small
 * loops get a comfortable band of piglet sizes rather than a sliver, and
 * the biggest pigs don't need a loop the size of the meadow.
 */
const LOOP_TO_SIZE: [number, number][] = [
  [0.9, MIN_SIZE],
  [2.0, 0.64],
  [2.3, 0.7],
  [3.2, 1.0],
  [5.6, MAX_SIZE],
];

export function sizeFromLoop(diameter: number): number {
  const k = LOOP_TO_SIZE;
  if (diameter <= k[0][0]) return k[0][1];
  for (let i = 1; i < k.length; i++) {
    if (diameter <= k[i][0]) {
      const [d0, s0] = k[i - 1];
      const [d1, s1] = k[i];
      return s0 + ((diameter - d0) / (d1 - d0)) * (s1 - s0);
    }
  }
  return MAX_SIZE;
}

/** Which build a drawn size gets: bigger circles make rounder pigs. */
export function buildIndexFor(size: number): number {
  if (isPigletSize(size)) return 0;
  const t = Math.min(1, Math.max(0, (size - PIGLET_SIZE) / (MAX_SIZE - PIGLET_SIZE)));
  return 1 + Math.min(3, Math.round(t * 3 + 0.15));
}

export interface Anatomy {
  build: Build;
  /** Height of the body's centre when standing. */
  centreY: number;
  /** Body half-extents (for rolling contact and bounds). */
  radii: Vec3;
  headCentre: Vec3;
  headRadii: Vec3;
  /** Where the head turns on the body (it melts in: there is no neck to speak of). */
  neckPivot: Vec3;
  snoutCentre: Vec3;
  snoutRadius: number;
  snoutHalfLength: number;
  eye: Vec3;
  eyeRadius: number;
  ear: Vec3;
  earSize: number;
  tail: Vec3;
  hips: { id: LegId; x: number; z: number; front: boolean }[];
  hipY: number;
  legTop: number;
  legBottom: number;
}

export type LegId = 'FL' | 'FR' | 'HL' | 'HR';
export const LEG_IDS: LegId[] = ['FL', 'FR', 'HL', 'HR'];

export function anatomyFor(build: Build): Anatomy {
  const p = build.plump;
  const L = build.length;
  const H = build.head;
  const legLength = build.legLength;
  const ry = 0.25 + 0.045 * p;
  const rz = 0.245 + 0.1 * p;
  const rx = 0.4 * L + 0.01 * p;
  // the belly hangs low between short legs
  const centreY = legLength + ry * 0.86;
  const hx = (0.39 + 0.02 * p) * L + 0.03 * (H - 1);
  const headCentre: Vec3 = [hx, centreY + 0.07 + 0.02 * (H - 1), 0];
  const headRadii: Vec3 = [0.18 * H, 0.165 * H, 0.175 * H];
  const snoutCentre: Vec3 = [hx + 0.175 * H, headCentre[1] - 0.045 * H, 0];
  return {
    build,
    centreY,
    radii: [rx + 0.06, ry + 0.01, rz],
    headCentre,
    headRadii,
    neckPivot: [hx - 0.1 * H, centreY + 0.03, 0],
    snoutCentre,
    snoutRadius: 0.078 * H,
    snoutHalfLength: 0.045 * H,
    eye: [hx + 0.128 * H, headCentre[1] + 0.045 * H, 0.098 * H],
    eyeRadius: 0.021 * H,
    ear: [hx - 0.02 * H, headCentre[1] + 0.135 * H, 0.098 * H],
    earSize: H,
    tail: [-(rx + 0.04 + 0.05 * p), centreY + 0.07, 0],
    hips: [
      { id: 'FL', x: 0.19 * L, z: -0.13 - 0.05 * p, front: true },
      { id: 'FR', x: 0.19 * L, z: 0.13 + 0.05 * p, front: true },
      { id: 'HL', x: -0.21 * L, z: -0.13 - 0.05 * p, front: false },
      { id: 'HR', x: -0.21 * L, z: 0.13 + 0.05 * p, front: false },
    ],
    hipY: legLength,
    legTop: 0.11,
    legBottom: legLength,
  };
}

export const ANATOMY: Anatomy[] = BUILDS.map(anatomyFor);

/**
 * Height of the body centre above the ground for a pig lying with this
 * roll (0 = upright on its belly, ±π/2 on its side, π on its back): the
 * support distance of the body's ellipse in the roll plane.
 */
export function lyingCentreHeight(a: Anatomy, roll: number): number {
  const [, ry, rz] = a.radii;
  return Math.hypot(ry * Math.cos(roll), rz * Math.sin(roll));
}
