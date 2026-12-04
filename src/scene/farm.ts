import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BALE_LENGTH, BALE_RADIUS, BALES, FENCES } from './farmLayout';
import { PROP_SHADOW_LAYER, propMaterial } from './props';
import { terrainHeight } from './terrainHeight';
import type { WorldUniforms } from './world';

/**
 * The farm things OINK has and MEADOW doesn't: weathered post-and-rail
 * fences round the back and sides, and round hay bales on the golden
 * fields. Both use the trees' painted material, so they share the dry-brush
 * edge and the lavender shade, and both cast shadows.
 */

const POST_SPACING = 1.6;
const POST_HEIGHT = 0.78;
const RAIL_HEIGHTS = [0.3, 0.6];
const WOOD = '#b48c60';

export function createFarm(world: WorldUniforms): THREE.Group {
  const group = new THREE.Group();
  group.name = 'farm';
  group.add(fenceMesh(world));
  BALES.forEach((b, i) => group.add(baleMesh(world, b.x, b.z, b.heading, 40 + i)));
  for (const m of group.children) m.layers.enable(PROP_SHADOW_LAYER);
  return group;
}

/** A tiny deterministic wobble, so posts lean like they were knocked in by hand. */
function wobble(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

function withAO(geo: THREE.BufferGeometry, ao: (y: number) => number): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  const values = new Float32Array(pos.count);
  for (let k = 0; k < pos.count; k++) values[k] = ao(pos.getY(k));
  geo.setAttribute('aAO', new THREE.BufferAttribute(values, 1));
  return geo;
}

function fenceMesh(world: WorldUniforms): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  const up = new THREE.Vector3(1, 0, 0);
  let n = 0;
  for (const run of FENCES) {
    for (let s = 0; s < run.length - 1; s++) {
      const [ax, az] = run[s];
      const [bx, bz] = run[s + 1];
      const count = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / POST_SPACING));
      const posts: THREE.Vector3[] = [];
      for (let k = 0; k <= count; k++) {
        const t = k / count;
        const x = ax + (bx - ax) * t;
        const z = az + (bz - az) * t;
        posts.push(new THREE.Vector3(x, terrainHeight(x, z), z));
      }
      for (const p of posts) {
        const post = new THREE.BoxGeometry(0.09, POST_HEIGHT, 0.09);
        post.translate(0, POST_HEIGHT / 2 - 0.06, 0);
        post.rotateZ(wobble(n++) * 0.05);
        post.rotateX(wobble(n++) * 0.05);
        post.rotateY(wobble(n++) * 0.4);
        post.translate(p.x, p.y, p.z);
        parts.push(withAO(post, (y) => 0.55 + 0.45 * Math.min(1, Math.max(0, (y - p.y) / 0.5))));
      }
      for (let k = 0; k < posts.length - 1; k++) {
        for (const h of RAIL_HEIGHTS) {
          const a = posts[k].clone().setY(posts[k].y + h + wobble(n++) * 0.02);
          const b = posts[k + 1].clone().setY(posts[k + 1].y + h + wobble(n++) * 0.02);
          const dir = b.clone().sub(a);
          const rail = new THREE.BoxGeometry(dir.length() + 0.08, 0.065, 0.04);
          rail.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir.normalize()));
          rail.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
          parts.push(withAO(rail, () => 0.9));
        }
      }
    }
  }
  // boxes carry uv and normal; drop uv so every part merges the same way
  for (const p of parts) p.deleteAttribute('uv');
  const geo = mergeGeometries(parts);
  if (!geo) throw new Error('Could not build the fences.');
  parts.forEach((p) => p.dispose());
  return new THREE.Mesh(geo, propMaterial(world, WOOD, '#a596c8', 0, 7));
}

function baleMesh(world: WorldUniforms, x: number, z: number, heading: number, seed: number): THREE.Mesh {
  // a rounded drum: lathe the profile round y, then lay it on its side along x
  const R = BALE_RADIUS;
  const L = BALE_LENGTH / 2;
  const e = 0.12;
  const profile: THREE.Vector2[] = [new THREE.Vector2(0.001, -L)];
  for (let k = 0; k <= 6; k++) {
    const a = -Math.PI / 2 + (k / 6) * (Math.PI / 2);
    profile.push(new THREE.Vector2(R - e + Math.cos(a) * e, -L + e + Math.sin(a) * e));
  }
  for (let k = 0; k <= 6; k++) {
    const a = (k / 6) * (Math.PI / 2);
    profile.push(new THREE.Vector2(R - e + Math.cos(a) * e, L - e + Math.sin(a) * e));
  }
  profile.push(new THREE.Vector2(0.001, L));
  const geo = new THREE.LatheGeometry(profile, 32);
  geo.rotateZ(-Math.PI / 2);
  geo.deleteAttribute('uv');
  withAO(geo, (y) => 0.5 + 0.5 * Math.min(1, Math.max(0, (y + R) / (R * 1.2))));
  const mat = propMaterial(world, '#e2bd68', '#b9a3cf', 2, seed);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, terrainHeight(x, z) + R - 0.05, z);
  mesh.rotation.y = heading;
  mesh.updateMatrixWorld(true);
  (mat.uniforms.uAxis.value as THREE.Vector3).set(1, 0, 0).applyQuaternion(mesh.quaternion).normalize();
  return mesh;
}
