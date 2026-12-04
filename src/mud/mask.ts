import { noise2 } from '../scene/noise';
import { isUnderBale } from '../scene/farmLayout';
import { edgeDistance, PATH_HALF_WIDTH, pathX, STREAM_HALF_WIDTH, streamX, TILE } from '../scene/terrainHeight';

/**
 * Where the mud is: a coarse grid over the whole tile, one byte per 10 cm
 * cell (0 = grass, 255 = deep mud). It is the gameplay truth — pigs ask it
 * whether they are standing in mud, the Mud brush paints into it, scenes
 * save it — and the terrain shader reads it as a texture. Masks are treated
 * as immutable values: every edit returns a new array (undo keeps the old).
 */

export const MUD_CELL = 0.1;
export const MUD_W = Math.round((TILE.halfX * 2) / MUD_CELL);
export const MUD_H = Math.round((TILE.halfZ * 2) / MUD_CELL);
/** A cell at or above this value is mud a pig can wallow in. */
export const MUD_SOLID = 128;
/** Painting stops once this much of the meadow is mud (m²). */
export const MAX_MUD_AREA = 200;
export const MAX_PATCHES = 12;
/** Patches smaller than this (m²) are puddle crumbs, not patches. */
const MIN_PATCH_AREA = 0.25;

export type MudMask = Uint8Array;

export const emptyMask = (): MudMask => new Uint8Array(MUD_W * MUD_H);

export function cellCentre(i: number, j: number): [number, number] {
  return [-TILE.halfX + (i + 0.5) * MUD_CELL, -TILE.halfZ + (j + 0.5) * MUD_CELL];
}

/** Mud can't be painted on the path, in the stream (or its banks), under a hay bale or out at the ragged edge. */
export function isMudBlocked(x: number, z: number): boolean {
  if (edgeDistance(x, z) < 1.5) return true;
  if (isUnderBale(x, z, 0.15)) return true;
  if (Math.abs(x - streamX(z)) < STREAM_HALF_WIDTH + 0.45) return true;
  return Math.abs(x - pathX(z)) < PATH_HALF_WIDTH + 0.22;
}

/** Bilinear mud depth (0..1) at a world point. */
export function mudAt(mask: MudMask, x: number, z: number): number {
  const fx = (x + TILE.halfX) / MUD_CELL - 0.5;
  const fz = (z + TILE.halfZ) / MUD_CELL - 0.5;
  const i0 = Math.floor(fx);
  const j0 = Math.floor(fz);
  const tx = fx - i0;
  const tz = fz - j0;
  const at = (i: number, j: number) => (i < 0 || j < 0 || i >= MUD_W || j >= MUD_H ? 0 : mask[i + j * MUD_W]);
  const a = at(i0, j0) + (at(i0 + 1, j0) - at(i0, j0)) * tx;
  const b = at(i0, j0 + 1) + (at(i0 + 1, j0 + 1) - at(i0, j0 + 1)) * tx;
  return (a + (b - a) * tz) / 255;
}

export function isMud(mask: MudMask, x: number, z: number): boolean {
  return mudAt(mask, x, z) >= MUD_SOLID / 255;
}

export function mudArea(mask: MudMask): number {
  let n = 0;
  for (let k = 0; k < mask.length; k++) if (mask[k] >= MUD_SOLID) n++;
  return n * MUD_CELL * MUD_CELL;
}

export interface BrushDab {
  x: number;
  z: number;
  /** Brush radius in metres. */
  radius: number;
  /** 0..1 — how much mud one dab lays down at its centre. */
  strength?: number;
}

/**
 * Lay mud along a brush stroke, in place on `target` (a working copy the
 * caller owns). The edge is soft and wobbles like wet paint; blocked cells
 * are quietly skipped. Returns the number of cells changed.
 */
export function stampMud(target: MudMask, dabs: readonly BrushDab[], areaBudget = Infinity): number {
  let changed = 0;
  let area = Number.isFinite(areaBudget) ? mudArea(target) : 0;
  for (const dab of dabs) {
    const strength = dab.strength ?? 0.6;
    const r = dab.radius;
    const i0 = Math.max(0, Math.floor((dab.x - r - 0.3 + TILE.halfX) / MUD_CELL));
    const i1 = Math.min(MUD_W - 1, Math.ceil((dab.x + r + 0.3 + TILE.halfX) / MUD_CELL));
    const j0 = Math.max(0, Math.floor((dab.z - r - 0.3 + TILE.halfZ) / MUD_CELL));
    const j1 = Math.min(MUD_H - 1, Math.ceil((dab.z + r + 0.3 + TILE.halfZ) / MUD_CELL));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const [x, z] = cellCentre(i, j);
        // the brush edge wanders like wet gouache
        const wobble = 0.22 * r * noise2(x * 1.7 + 3.1, z * 1.7 - 5.3) + 0.08 * r * noise2(x * 5, z * 5);
        const d = Math.hypot(x - dab.x, z - dab.z) + wobble;
        if (d > r) continue;
        if (isMudBlocked(x, z)) continue;
        const t = Math.min(1, (r - d) / (r * 0.55));
        const fall = t * t * (3 - 2 * t);
        const k = i + j * MUD_W;
        const before = target[k];
        const next = Math.min(255, Math.round(before + fall * strength * 255));
        if (next === before) continue;
        if (before < MUD_SOLID && next >= MUD_SOLID) {
          if (area + MUD_CELL * MUD_CELL > areaBudget) continue;
          area += MUD_CELL * MUD_CELL;
        }
        target[k] = next;
        changed++;
      }
    }
  }
  return changed;
}

/** Interpolate dabs along a polyline so a fast stroke still paints a continuous band. */
export function dabsAlong(points: readonly { x: number; z: number }[], radius: number, strength = 0.6): BrushDab[] {
  const out: BrushDab[] = [];
  const step = radius * 0.35;
  for (let p = 0; p < points.length; p++) {
    const a = points[p];
    if (p === 0) {
      out.push({ x: a.x, z: a.z, radius, strength });
      continue;
    }
    const b = points[p - 1];
    const d = Math.hypot(a.x - b.x, a.z - b.z);
    const n = Math.max(1, Math.ceil(d / step));
    for (let s = 1; s <= n; s++) out.push({ x: b.x + ((a.x - b.x) * s) / n, z: b.z + ((a.z - b.z) * s) / n, radius, strength: strength * 0.5 });
  }
  return out;
}

/** A loop drawn with the brush must go at least this far round (m) to be filled. */
const MIN_LOOP_LENGTH = 3;
/** …and enclose at least this much (m²). */
const MIN_LOOP_AREA = 1.2;

/**
 * When a brush stroke comes back round to where it started, fill the inside
 * with mud, so drawing a puddle's outline makes a whole puddle. Works on
 * `target` in place (a working copy the caller owns), skips the path, the
 * stream and the edge like the brush does, and stops at the area budget.
 * Returns the number of cells filled; 0 when the stroke isn't a closed loop.
 */
export function fillIfClosed(target: MudMask, points: readonly { x: number; z: number }[], areaBudget = Infinity): number {
  if (points.length < 4) return 0;
  let length = 0;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let k = 0; k < points.length; k++) {
    const p = points[k];
    if (k > 0) length += Math.hypot(p.x - points[k - 1].x, p.z - points[k - 1].z);
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }
  const first = points[0];
  const last = points[points.length - 1];
  const gap = Math.hypot(last.x - first.x, last.z - first.z);
  const span = Math.max(maxX - minX, maxZ - minZ);
  const closed = gap < Math.max(1.2, 0.3 * span) && gap < length * 0.25;
  if (!closed || length < MIN_LOOP_LENGTH || Math.abs(polygonArea(points)) < MIN_LOOP_AREA) return 0;

  let area = Number.isFinite(areaBudget) ? mudArea(target) : 0;
  let filled = 0;
  const i0 = Math.max(0, Math.floor((minX + TILE.halfX) / MUD_CELL));
  const i1 = Math.min(MUD_W - 1, Math.ceil((maxX + TILE.halfX) / MUD_CELL));
  const j0 = Math.max(0, Math.floor((minZ + TILE.halfZ) / MUD_CELL));
  const j1 = Math.min(MUD_H - 1, Math.ceil((maxZ + TILE.halfZ) / MUD_CELL));
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const [x, z] = cellCentre(i, j);
      const k = i + j * MUD_W;
      if (target[k] === 255 || !insidePolygon(points, x, z) || isMudBlocked(x, z)) continue;
      if (target[k] < MUD_SOLID) {
        if (area + MUD_CELL * MUD_CELL > areaBudget) continue;
        area += MUD_CELL * MUD_CELL;
      }
      target[k] = 255;
      filled++;
    }
  }
  return filled;
}

/** Signed area of a polygon in the xz plane (shoelace). */
function polygonArea(pts: readonly { x: number; z: number }[]): number {
  let a = 0;
  for (let k = 0; k < pts.length; k++) {
    const p = pts[k];
    const q = pts[(k + 1) % pts.length];
    a += p.x * q.z - q.x * p.z;
  }
  return a / 2;
}

/** Even-odd test: is (x, z) inside the closed polygon? */
function insidePolygon(pts: readonly { x: number; z: number }[], x: number, z: number): boolean {
  let inside = false;
  for (let k = 0, l = pts.length - 1; k < pts.length; l = k++) {
    const a = pts[k];
    const b = pts[l];
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

export interface MudPatch {
  /** Area in m². */
  area: number;
  cx: number;
  cz: number;
  /** A few points well inside the patch, for pigs to aim at. */
  spots: [number, number][];
}

/** Connected patches of solid mud (4-connected), largest first. */
export function findPatches(mask: MudMask): MudPatch[] {
  const seen = new Uint8Array(mask.length);
  const patches: MudPatch[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start++) {
    if (seen[start] || mask[start] < MUD_SOLID) continue;
    stack.push(start);
    seen[start] = 1;
    let n = 0, sx = 0, sz = 0;
    const deep: number[] = [];
    while (stack.length) {
      const k = stack.pop()!;
      const i = k % MUD_W;
      const j = (k - i) / MUD_W;
      const [x, z] = cellCentre(i, j);
      n++;
      sx += x;
      sz += z;
      if (mask[k] > 220) deep.push(k);
      const push = (q: number) => {
        if (!seen[q] && mask[q] >= MUD_SOLID) {
          seen[q] = 1;
          stack.push(q);
        }
      };
      if (i > 0) push(k - 1);
      if (i < MUD_W - 1) push(k + 1);
      if (j > 0) push(k - MUD_W);
      if (j < MUD_H - 1) push(k + MUD_W);
    }
    const area = n * MUD_CELL * MUD_CELL;
    if (area < MIN_PATCH_AREA) continue;
    const cx = sx / n;
    const cz = sz / n;
    const pool = deep.length ? deep : [];
    const spots: [number, number][] = [];
    for (let s = 0; s < Math.min(6, pool.length); s++) {
      const k = pool[Math.floor(((s + 0.5) / 6) * pool.length)];
      const i = k % MUD_W;
      spots.push(cellCentre(i, (k - i) / MUD_W));
    }
    if (!spots.length) spots.push([cx, cz]);
    patches.push({ area, cx, cz, spots });
  }
  return patches.sort((a, b) => b.area - a.area);
}

/** The puddles already there when the meadow opens: three of different sizes and one by the stream. */
export function startingMask(): MudMask {
  const m = emptyMask();
  const blob = (x: number, z: number, r: number, lobes: [number, number, number][]) => {
    stampMud(m, [{ x, z, radius: r, strength: 1 }]);
    stampMud(m, lobes.map(([dx, dz, rr]) => ({ x: x + dx, z: z + dz, radius: rr, strength: 1 })));
  };
  blob(3.4, 2.0, 3.2, [[2.3, 0.9, 2.3], [-2.0, -0.6, 2.1], [0.6, -1.9, 1.8]]); // the big wallow, centre
  blob(6.0, -6.2, 2.4, [[1.3, -0.5, 1.7], [-1.3, 1.1, 1.7]]); // by the stream
  blob(-11.0, 5.6, 2.3, [[1.5, -0.6, 1.6]]); // left of the path
  blob(-12.4, -6.6, 2.0, [[1.4, 0.3, 1.4]]); // far back on the left
  return m;
}

// --- compact persistence: run-length bytes as base64 -------------------------

/** Quantise to 16 levels and run-length encode; a whole meadow's mud is a few hundred bytes. */
export function encodeMask(mask: MudMask): string {
  const bytes: number[] = [];
  let k = 0;
  while (k < mask.length) {
    const v = mask[k] >> 4;
    let run = 1;
    while (k + run < mask.length && mask[k + run] >> 4 === v) run++;
    k += run;
    bytes.push(v);
    // varint run length
    let r = run;
    while (r >= 0x80) {
      bytes.push((r & 0x7f) | 0x80);
      r >>>= 7;
    }
    bytes.push(r);
  }
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

/** Decode a saved mask; null when it is malformed or the wrong size. */
export function decodeMask(text: unknown): MudMask | null {
  if (typeof text !== 'string' || text.length > 400_000) return null;
  let raw: string;
  try {
    raw = atob(text);
  } catch {
    return null;
  }
  const out = emptyMask();
  let k = 0;
  let p = 0;
  while (p < raw.length) {
    const v = raw.charCodeAt(p++);
    if (v > 15) return null;
    let run = 0;
    let shift = 0;
    for (;;) {
      if (p >= raw.length || shift > 21) return null;
      const b = raw.charCodeAt(p++);
      run |= (b & 0x7f) << shift;
      if (b < 0x80) break;
      shift += 7;
    }
    if (run === 0 || k + run > out.length) return null;
    // put each level back in the middle of its band (0 stays exactly grass)
    out.fill(v === 0 ? 0 : v === 15 ? 255 : v * 16 + 8, k, k + run);
    k += run;
  }
  return k === out.length ? out : null;
}
