/**
 * Where the farm things stand: post-and-rail fences round the back and sides
 * of the tile (open at the front, with gaps where the path and the stream
 * run out) and round hay bales lying on the golden fields. Plain data plus
 * the checks the rest of the app needs — pigs walk round bales, mud can't
 * be painted under them. No imports, so anything may use it.
 */

export interface Bale {
  readonly x: number;
  readonly z: number;
  /** Which way the bale's axis points (radians about y). */
  readonly heading: number;
}

export const BALE_RADIUS = 0.5;
export const BALE_LENGTH = 0.95;
/** A bale's footprint as a circle (it lies on its side, so it is roughly square from above). */
export const BALE_FOOTPRINT = Math.max(BALE_RADIUS, BALE_LENGTH / 2) + 0.12;

export const BALES: readonly Bale[] = [
  { x: 1.8, z: 11.3, heading: 0.3 },
  { x: 3.2, z: 11.9, heading: 0.1 },
  { x: 6.4, z: 11.2, heading: -0.4 },
  { x: -0.6, z: -11.3, heading: 1.4 },
  { x: 6.2, z: -11.5, heading: 1.6 },
];

/** Fence runs, each a polyline in world xz. */
export const FENCE_X = 16.9;
export const FENCE_Z = -13.2;
export const FENCES: readonly (readonly [number, number][])[] = [
  // the left side, from the front corner to the back
  [[-FENCE_X, 12.8], [-FENCE_X, FENCE_Z]],
  // along the back, broken where the path (x ≈ -10) and the stream (x ≈ 11.5) leave the tile
  [[-FENCE_X, FENCE_Z], [-11.2, FENCE_Z]],
  [[-8.7, FENCE_Z], [9.6, FENCE_Z]],
  [[13.4, FENCE_Z], [FENCE_X, FENCE_Z]],
  // the right side, stopping short of the big tree in the front corner
  [[FENCE_X, FENCE_Z], [FENCE_X, 9.6]],
];

/** Is (x, z) under a hay bale (with `pad` metres to spare)? */
export function isUnderBale(x: number, z: number, pad = 0): boolean {
  return BALES.some((b) => Math.hypot(x - b.x, z - b.z) < BALE_FOOTPRINT + pad);
}

/** Nudge a point of radius `r` out of any bale it overlaps; returns the point unchanged when clear. */
export function pushOutOfBales(x: number, z: number, r: number, limit?: { halfX: number; halfZ: number }): [number, number] {
  let px = x;
  let pz = z;
  // a few passes, since two bales lying close together can push a pig into each other
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (const b of BALES) {
      const min = BALE_FOOTPRINT + r + 1e-3;
      const dx = px - b.x;
      const dz = pz - b.z;
      const d = Math.hypot(dx, dz);
      if (d >= min - 1e-9) continue;
      // straight out from the bale's centre (or towards the meadow's middle if dead centre)
      let ux = d > 1e-4 ? dx / d : -Math.sign(b.x) || 1;
      let uz = d > 1e-4 ? dz / d : 0;
      // straight out would leave the meadow: step out on the side towards its middle instead
      if (limit && (Math.abs(b.x + ux * min) > limit.halfX || Math.abs(b.z + uz * min) > limit.halfZ)) {
        const m = Math.hypot(b.x, b.z) || 1;
        ux = -b.x / m;
        uz = -b.z / m;
      }
      px = b.x + ux * min;
      pz = b.z + uz * min;
      moved = true;
    }
    if (!moved) break;
  }
  return [px, pz];
}
