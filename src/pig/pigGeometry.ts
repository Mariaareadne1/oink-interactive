import * as THREE from 'three';
import { meshSDF, sdEllipsoid, smin, type SDF } from '../scene/sdf';
import { anatomyFor, BUILDS, type Anatomy } from './anatomy';

/**
 * Pig geometry. Body, head and snout are ONE signed-distance surface, so the
 * head melts into the body with barely a neck; the head is turned in the
 * vertex shader using a per-vertex head weight baked here (`aHead`), and the
 * snout can be scaled per pig (`aSnout`). `aJiggle` says how much each vertex
 * wobbles with the soft-body springs: a lot in the low belly, a little up the
 * back, nothing in the face. Ears are separate floppy leaves; legs are short
 * tapered stubs. Meshing runs in a worker.
 */

export interface PigGeometries {
  body: THREE.BufferGeometry;
  ear: THREE.BufferGeometry;
  leg: THREE.BufferGeometry;
}

const smooth01 = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** A capped cylinder along x with rounded rims. */
function sdSnout(x: number, y: number, z: number, cx: number, cy: number, cz: number, r: number, h: number, round: number): number {
  const dx = Math.abs(x - cx) - (h - round);
  const dr = Math.hypot(y - cy, z - cz) - (r - round);
  return Math.min(Math.max(dx, dr), 0) + Math.hypot(Math.max(dx, 0), Math.max(dr, 0)) - round;
}

export function bodyField(a: Anatomy): SDF {
  const p = a.build.plump;
  const L = a.build.length;
  const cy = a.centreY;
  const [, ry, rz] = a.radii;
  const [hx, hy] = a.headCentre;
  const [hrx, hry, hrz] = a.headRadii;
  const [sx, sy] = a.snoutCentre;
  const H = a.build.head;
  return (x, y, z) => {
    // the barrel: belly, shoulders and a round bum, all blended soft
    let d = sdEllipsoid(x, y, z, 0, cy, 0, 0.4 * L, ry, rz);
    d = smin(d, sdEllipsoid(x, y, z, 0.01, cy - 0.055, 0, 0.31 * L, ry * 0.86, rz * 0.97), 0.12);
    d = smin(d, sdEllipsoid(x, y, z, -0.2 * L, cy + 0.01, 0, 0.25 * L, ry * 0.97, rz * 0.96), 0.1);
    d = smin(d, sdEllipsoid(x, y, z, 0.17 * L, cy + 0.02, 0, 0.24 * L, ry * 0.94, rz * 0.92), 0.1);
    // a big round head melting straight into the shoulders
    const head = smin(
      sdEllipsoid(x, y, z, hx, hy, 0, hrx, hry, hrz),
      // full cheeks and jowls
      Math.min(
        sdEllipsoid(x, y, z, hx + 0.07 * H, hy - 0.06 * H, -0.072 * H, 0.105 * H, 0.085 * H, 0.08 * H),
        sdEllipsoid(x, y, z, hx + 0.07 * H, hy - 0.06 * H, 0.072 * H, 0.105 * H, 0.085 * H, 0.08 * H),
      ),
      0.05,
    );
    d = smin(d, head, 0.13 + 0.03 * p);
    // the snout: a flat round disc, softly joined
    d = smin(d, sdSnout(x, y, z, sx, sy, 0, a.snoutRadius, a.snoutHalfLength, 0.022 * H), 0.045);
    return d;
  };
}

/** Bake the deformation weights the vertex shader uses. */
function addWeights(geo: THREE.BufferGeometry, a: Anatomy): void {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const n = pos.count;
  const head = new Float32Array(n);
  const snout = new Float32Array(n);
  const jiggle = new Float32Array(n);
  const H = a.build.head;
  const back = a.neckPivot[0] - 0.04 * H;
  const snoutX = a.snoutCentre[0] - a.snoutHalfLength;
  for (let v = 0; v < n; v++) {
    const x = pos.getX(v);
    const y = pos.getY(v);
    const h = smooth01(back, back + 0.17 * H, x);
    head[v] = h;
    snout[v] = smooth01(snoutX - 0.035 * H, snoutX + 0.015 * H, x);
    // the low belly swings most; the back a little; the face not at all
    const low = smooth01(a.centreY + 0.12, a.centreY - 0.2, y);
    jiggle[v] = (0.25 + 0.75 * low) * (1 - h);
  }
  geo.setAttribute('aHead', new THREE.BufferAttribute(head, 1));
  geo.setAttribute('aSnout', new THREE.BufferAttribute(snout, 1));
  geo.setAttribute('aJiggle', new THREE.BufferAttribute(jiggle, 1));
}

/** A floppy triangular leaf, root at the origin, pointing up +y, cupped toward +z. */
export function earField(): SDF {
  const w = 0.098; // half-width at the root
  const h = 0.16; // root to tip
  return (x, y, z) => {
    const t = Math.min(1, Math.max(0, y / h));
    // a real cup: the edges curl forward, more so toward the root; a soft forward bend to the tip
    const zc = z - 0.26 * y * y - 1.5 * x * x * (1 - 0.4 * t);
    // a leaf: rounded triangle with gently convex sides
    const qx = Math.abs(x);
    const qy = y;
    const ex = w, ey = h; // edge from (w,0) to (0,h)
    const len = Math.hypot(ex, ey);
    const bulge = 0.018 * Math.sin(Math.PI * t);
    const side = ((qx - w) * ey + qy * ex) / len - bulge;
    const base = -qy;
    const tip = qy - h;
    const d2 = Math.max(side, base, tip) + 0.016;
    // thick and fleshy at the root, thin at the tip
    const th = 0.015 * (1 - 0.65 * t);
    const dz = Math.abs(zc) - th;
    return Math.min(Math.max(d2, dz), 0) + Math.hypot(Math.max(d2, 0), Math.max(dz, 0)) - 0.005;
  };
}

/** A short tapered stub, hip at y = 0, trotter at y = -length. */
export function legGeometry(length: number): THREE.BufferGeometry {
  const top = 0.12; // hidden inside the body
  const profile: THREE.Vector2[] = [new THREE.Vector2(0.0001, top)];
  const steps = 16;
  // plump at the top, tapering to a neat trotter
  const radiusAt = (t: number) => 0.074 - 0.02 * t;
  const toe = radiusAt(1) * 0.92;
  const shaftEnd = -length + toe * 0.6;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    profile.push(new THREE.Vector2(radiusAt(t), top - t * (top - shaftEnd)));
  }
  // a rounded, slightly flattened toe — never a flat disc, which would catch the light all at once
  const capSteps = 8;
  for (let i = 1; i <= capSteps; i++) {
    const a = (i / capSteps) * (Math.PI / 2);
    profile.push(new THREE.Vector2(Math.max(0.0001, Math.cos(a) * toe), shaftEnd - Math.sin(a) * (shaftEnd + length)));
  }
  const geo = new THREE.LatheGeometry(profile.reverse(), 18);
  geo.computeVertexNormals();
  return geo;
}

export function buildPigGeometries(buildIndex: number): PigGeometries {
  const a = anatomyFor(BUILDS[buildIndex] ?? BUILDS[2]);
  const [rx, ry, rz] = a.radii;
  const H = a.build.head;
  // generous margins: the belly, bum and back bulge past the radii on the
  // plumpest builds, and anything outside the grid is clipped open
  const PAD = 0.18;
  const minX = -rx - PAD;
  const maxX = a.snoutCentre[0] + a.snoutHalfLength + 0.08;
  const topY = Math.max(a.headCentre[1] + a.headRadii[1] + 0.08, a.centreY + ry + PAD);
  const body = meshSDF(bodyField(a), {
    min: [minX, a.centreY - ry - PAD, -rz - PAD],
    max: [maxX, topY, rz + PAD],
    cell: a.build.piglet ? 0.0075 : 0.0095,
  });
  addWeights(body, a);
  const ear = meshSDF(earField(), { min: [-0.13, -0.035, -0.06], max: [0.13, 0.2, 0.1], cell: 0.0042 });
  void H;
  return { body, ear, leg: legGeometry(a.legBottom) };
}
