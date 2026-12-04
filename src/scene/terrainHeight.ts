import { fbm2, noise2 } from './noise';
import { isUnderBale, pushOutOfBales } from './farmLayout';

/**
 * The meadow is a painted tile of countryside — 36 × 28 m of rolling fields
 * with a stream down its right side and a sandy path wandering down the left — seen
 * from above at a three-quarter angle. World units are metres, y up, the
 * camera sits on the +z side looking toward -z.
 *
 * Everything that needs the ground (mesh, tufts, flowers, raycasts, hooves,
 * bounds) calls these functions, so nothing can float or sink.
 */

export const TILE = { halfX: 18, halfZ: 14 };

/** Centre line of the stream, x as a function of z. */
export function streamX(z: number): number {
  return 11.0 + 1.4 * Math.sin(z * 0.21 - 0.9) + 0.5 * Math.sin(z * 0.57 + 0.8);
}
export const STREAM_HALF_WIDTH = 0.85;

/** Centre line of the path, x as a function of z. */
export function pathX(z: number): number {
  return -4.8 + 2.8 * Math.sin(z * 0.14 + 0.6) + z * 0.2;
}
export const PATH_HALF_WIDTH = 0.55;

export function terrainHeight(x: number, z: number): number {
  // soft, low rolls — a miniature landscape, not a mountain range
  let h = 1.25 * fbm2(x / 13 - 5.4, z / 13 + 8.2, 3);
  h += 0.28 * noise2(x / 6 - 2.9, z / 6 + 11.6);
  h += 0.04 * noise2(x / 1.9, z / 1.9);
  // the stream sits in a shallow, round-shouldered bed
  const ds = Math.abs(x - streamX(z));
  const bed = Math.exp(-(ds * ds) / (2 * 1.15 * 1.15));
  h -= 0.42 * bed;
  // the path is worn a touch flatter
  const dp = Math.abs(x - pathX(z));
  h -= 0.05 * Math.exp(-(dp * dp) / (2 * 0.6 * 0.6));
  return h;
}

export function terrainNormal(x: number, z: number, eps = 0.1): [number, number, number] {
  const hx = terrainHeight(x + eps, z) - terrainHeight(x - eps, z);
  const hz = terrainHeight(x, z + eps) - terrainHeight(x, z - eps);
  const nx = -hx;
  const ny = 2 * eps;
  const nz = -hz;
  const len = Math.hypot(nx, ny, nz);
  return [nx / len, ny / len, nz / len];
}

/** Distance (m) inside the tile's edge; negative outside. */
export function edgeDistance(x: number, z: number): number {
  return Math.min(TILE.halfX - Math.abs(x), TILE.halfZ - Math.abs(z));
}

/** Where sheep may stand: on the grass, clear of the feathered edge and out of the stream. */
export const MEADOW_BOUNDS = {
  halfX: TILE.halfX - 1.7,
  halfZ: TILE.halfZ - 1.6,
  /** Keep hooves this far from the stream's centre line. */
  streamClearance: STREAM_HALF_WIDTH + 0.55,
};

/** How far a pig's centre stays from a hay bale's footprint. */
export const PIG_CLEARANCE = 0.35;

export function isInMeadow(x: number, z: number): boolean {
  if (Math.abs(x) > MEADOW_BOUNDS.halfX || Math.abs(z) > MEADOW_BOUNDS.halfZ) return false;
  if (isUnderBale(x, z, PIG_CLEARANCE)) return false;
  return Math.abs(x - streamX(z)) >= MEADOW_BOUNDS.streamClearance;
}

export function clampToMeadow(x: number, z: number): [number, number] {
  const [sx, sz] = clampAwayFromStream(x, z);
  return pushOutOfBales(sx, sz, PIG_CLEARANCE, MEADOW_BOUNDS);
}

function clampAwayFromStream(x: number, z: number): [number, number] {
  let cx = Math.min(MEADOW_BOUNDS.halfX, Math.max(-MEADOW_BOUNDS.halfX, x));
  const cz = Math.min(MEADOW_BOUNDS.halfZ, Math.max(-MEADOW_BOUNDS.halfZ, z));
  const sx = streamX(cz);
  const off = cx - sx;
  if (Math.abs(off) < MEADOW_BOUNDS.streamClearance) {
    // step out onto whichever bank is nearer (the far bank only if the near one is off the tile)
    const right = sx + MEADOW_BOUNDS.streamClearance;
    const left = sx - MEADOW_BOUNDS.streamClearance;
    const rightFits = right <= MEADOW_BOUNDS.halfX;
    cx = (off >= 0 && rightFits) || left < -MEADOW_BOUNDS.halfX ? right : left;
  }
  return [cx, cz];
}

/** Where a sheep can't stand: the stream and its soft banks. */
export function isStream(x: number, z: number): boolean {
  return Math.abs(x - streamX(z)) < MEADOW_BOUNDS.streamClearance;
}

/** The meadow's outer bounds, ignoring the stream — for sheep in the air. */
export function clampToTile(x: number, z: number): [number, number] {
  return [
    Math.min(MEADOW_BOUNDS.halfX, Math.max(-MEADOW_BOUNDS.halfX, x)),
    Math.min(MEADOW_BOUNDS.halfZ, Math.max(-MEADOW_BOUNDS.halfZ, z)),
  ];
}
