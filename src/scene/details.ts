import * as THREE from 'three';
import { PATH_HALF_WIDTH, pathX, STREAM_HALF_WIDTH, streamX, edgeDistance, terrainHeight } from './terrainHeight';
import { fbm2, seededRandom } from './noise';
import { LIGHTING_GLSL, NOISE_GLSL, WORLD_UNIFORMS_GLSL } from './shaderChunks';
import { GROUND_GLSL } from './terrain';
import { TILE } from './terrainHeight';
import { MAX_SNOUTS, type WorldUniforms } from './world';

/**
 * Little hand-painted marks on the ground: tufts of grass (three short
 * strokes fanning out) and scattered flowers — yellow buttercups mostly, a few
 * white daisies. Clustered by noise so they gather like real meadow flowers.
 */

function scatter(count: number, seed: number, accept: (x: number, z: number, r: number) => boolean) {
  const rand = seededRandom(seed);
  const out: [number, number][] = [];
  let attempts = 0;
  while (out.length < count && attempts < count * 30) {
    attempts++;
    const x = (rand() * 2 - 1) * 17.5;
    const z = (rand() * 2 - 1) * 13.5;
    if (edgeDistance(x, z) < 0.9) continue;
    if (Math.abs(x - streamX(z)) < STREAM_HALF_WIDTH + 0.3) continue;
    if (Math.abs(x - pathX(z)) < PATH_HALF_WIDTH + 0.05) continue;
    if (!accept(x, z, rand())) continue;
    out.push([x, z]);
  }
  return out;
}

// --- tufts ------------------------------------------------------------------

function tuftGeometry(): THREE.InstancedBufferGeometry {
  const geo = new THREE.InstancedBufferGeometry();
  const pos: number[] = [];
  const blade: number[] = [];
  // three tapered blades fanned around the base
  for (let b = 0; b < 3; b++) {
    const a = (b / 3) * Math.PI + 0.3;
    const lean = (b - 1) * 0.35;
    const cx = Math.cos(a), cz = Math.sin(a);
    pos.push(-0.012 * cx, 0, -0.012 * cz, 0.012 * cx, 0, 0.012 * cz, lean * 0.08, 1, 0);
    blade.push(0, 0, 1);
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aTip', new THREE.Float32BufferAttribute(blade, 1));
  return geo;
}

const MUD_UV_GLSL = /* glsl */ `
vec2 mudUvD(vec2 xz) { return xz / vec2(${TILE.halfX.toFixed(2)}, ${TILE.halfZ.toFixed(2)}) * 0.5 + 0.5; }
float mudAtD(vec2 xz) { return texture2D(uMudMask, mudUvD(xz)).r; }
`;

const tuftVertex = /* glsl */ `
${WORLD_UNIFORMS_GLSL}
${NOISE_GLSL}
${MUD_UV_GLSL}
varying float vTrod;
attribute vec4 aOffset; // xyz base, w yaw
attribute vec2 aSize;   // height, rand
attribute float aTip;
varying vec3 vWorld;
varying float vTip;
varying float vRand;
void main() {
  float c = cos(aOffset.w), s = sin(aOffset.w);
  vec3 p = position;
  // swallowed by mud inside a patch, trodden short and flat around it
  float m = mudAtD(aOffset.xz);
  float trod = smoothstep(0.02, 0.3, m);
  float height = aSize.x * (1.0 - 0.6 * trod) * (1.0 - smoothstep(0.32, 0.45, m));
  p = vec3(c * p.x - s * p.z, p.y * height, s * p.x + c * p.z) * (m > 0.4 ? 0.0 : 1.0);
  float sway = (vnoise(aOffset.xz * 0.3 + uTime * 0.4) - 0.5) * 0.06 * uWind;
  p.x += sway * aTip;
  // parted and wobbling where a snout is nosing through
  for (int i = 0; i < ${MAX_SNOUTS}; i++) {
    vec4 sn = uSnouts[i];
    if (sn.z <= 0.0) continue;
    vec2 d = aOffset.xz - sn.xy;
    float r = length(d);
    if (r > sn.w) continue;
    float k = sn.z * (1.0 - r / sn.w);
    vec2 away = d / max(r, 1e-3);
    float wob = sin(uTime * 13.0 + aOffset.x * 9.0 + aOffset.z * 7.0);
    p.xz += (away * 0.09 + vec2(-away.y, away.x) * wob * 0.035) * k * aTip;
    p.y *= 1.0 - 0.35 * k * aTip;
  }
  vTrod = trod;
  vec4 wp = vec4(aOffset.xyz + p, 1.0);
  vWorld = wp.xyz;
  vTip = aTip;
  vRand = aSize.y;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const tuftFragment = /* glsl */ `
${WORLD_UNIFORMS_GLSL}
${NOISE_GLSL}
${LIGHTING_GLSL}
${GROUND_GLSL}
varying vec3 vWorld;
varying float vTip;
varying float vRand;
varying float vTrod;
void main() {
  float grassy;
  vec3 ground = groundPaint(vWorld.xz, grassy);
  ground = mix(ground, ground * srgb(vec3(0.74, 0.72, 0.52)), vTrod * 0.8);
  // a darker stroke at the root, catching light at the tip
  vec3 base = ground * srgb(vec3(0.62, 0.74, 0.6));
  vec3 tip = mix(ground * 1.12, srgb(vec3(0.94, 0.88, 0.42)), 0.3 + 0.2 * vRand);
  vec3 albedo = mix(base, tip, vTip);
  float sunVis = castLight(vWorld, 0.06);
  gl_FragColor = vec4(paintLight(albedo, vec3(0.0, 1.0, 0.0), sunVis, 1.0, 0.2), 1.0);
}
`;

// --- flowers ----------------------------------------------------------------

function flowerGeometry(): THREE.InstancedBufferGeometry {
  // a five-petal rosette, flat, facing up, centre vertex first
  const geo = new THREE.InstancedBufferGeometry();
  const pos: number[] = [0, 0.012, 0];
  const petal: number[] = [0];
  const steps = 20;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const r = 0.028 + 0.009 * Math.cos(a * 5);
    pos.push(Math.cos(a) * r, 0, Math.sin(a) * r);
    petal.push(1);
  }
  const index: number[] = [];
  for (let i = 1; i <= steps; i++) index.push(0, i + 1, i);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aPetal', new THREE.Float32BufferAttribute(petal, 1));
  geo.setIndex(index);
  return geo;
}

const flowerVertex = /* glsl */ `
${WORLD_UNIFORMS_GLSL}
${MUD_UV_GLSL}
attribute vec4 aOffset; // xyz, scale
attribute vec2 aKind;   // 0 buttercup / 1 daisy, rand
attribute float aPetal;
varying vec3 vWorld;
varying float vPetal;
varying float vKind;
void main() {
  // flowers don't grow in mud or the trampled ring round it
  float keep = 1.0 - smoothstep(0.05, 0.2, mudAtD(aOffset.xz));
  vec4 wp = vec4(aOffset.xyz + position * aOffset.w * keep + vec3(0.0, 0.07 * keep - 0.05 * (1.0 - keep), 0.0), 1.0);
  vWorld = wp.xyz;
  vPetal = aPetal;
  vKind = aKind.x;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const flowerFragment = /* glsl */ `
${WORLD_UNIFORMS_GLSL}
${NOISE_GLSL}
${LIGHTING_GLSL}
vec3 srgb(vec3 c) { return pow(c, vec3(2.2)); }
varying vec3 vWorld;
varying float vPetal;
varying float vKind;
void main() {
  vec3 petal = vKind > 0.5 ? srgb(vec3(0.97, 0.95, 0.9)) : srgb(vec3(0.99, 0.86, 0.28));
  vec3 eye = vKind > 0.5 ? srgb(vec3(0.96, 0.8, 0.25)) : srgb(vec3(0.93, 0.68, 0.18));
  vec3 albedo = mix(eye, petal, smoothstep(0.25, 0.6, vPetal));
  float sunVis = castLight(vWorld, 0.06);
  gl_FragColor = vec4(paintLight(albedo, vec3(0.0, 1.0, 0.0), sunVis, 1.0, 0.2), 1.0);
}
`;

export function createDetails(world: WorldUniforms, density = 1): THREE.Group {
  const group = new THREE.Group();
  group.name = 'details';

  // tufts: thicker along hedges and field edges, sparse in open grass
  const tufts = scatter(Math.round(5200 * density), 31, (x, z, r) => r < 0.35 + 0.65 * Math.max(0, fbm2(x / 3.5, z / 3.5, 2) + 0.15));
  const rand = seededRandom(5);
  const tOffset = new Float32Array(tufts.length * 4);
  const tSize = new Float32Array(tufts.length * 2);
  tufts.forEach(([x, z], i) => {
    tOffset.set([x, terrainHeight(x, z), z, rand() * Math.PI * 2], i * 4);
    tSize.set([0.16 + rand() * 0.16, rand()], i * 2);
  });
  const tg = tuftGeometry();
  tg.setAttribute('aOffset', new THREE.InstancedBufferAttribute(tOffset, 4));
  tg.setAttribute('aSize', new THREE.InstancedBufferAttribute(tSize, 2));
  tg.instanceCount = tufts.length;
  const tuftMesh = new THREE.Mesh(
    tg,
    new THREE.ShaderMaterial({ uniforms: world, vertexShader: tuftVertex, fragmentShader: tuftFragment, side: THREE.DoubleSide }),
  );
  tuftMesh.frustumCulled = false;
  group.add(tuftMesh);

  // flowers: in drifts where a slow noise field is high
  const flowers = scatter(Math.round(1300 * density), 77, (x, z, r) => r < Math.max(0, fbm2(x / 4 + 9, z / 4 - 3, 2) - 0.12) * 4);
  const fOffset = new Float32Array(flowers.length * 4);
  const fKind = new Float32Array(flowers.length * 2);
  flowers.forEach(([x, z], i) => {
    fOffset.set([x, terrainHeight(x, z), z, 1.5 + rand() * 0.9], i * 4);
    fKind.set([rand() < 0.22 ? 1 : 0, rand()], i * 2);
  });
  const fg = flowerGeometry();
  fg.setAttribute('aOffset', new THREE.InstancedBufferAttribute(fOffset, 4));
  fg.setAttribute('aKind', new THREE.InstancedBufferAttribute(fKind, 2));
  fg.instanceCount = flowers.length;
  const flowerMesh = new THREE.Mesh(fg, new THREE.ShaderMaterial({ uniforms: world, vertexShader: flowerVertex, fragmentShader: flowerFragment, side: THREE.DoubleSide }));
  flowerMesh.frustumCulled = false;
  group.add(flowerMesh);

  return group;
}
