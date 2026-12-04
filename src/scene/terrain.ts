import * as THREE from 'three';
import { PATH_HALF_WIDTH, STREAM_HALF_WIDTH, TILE, terrainHeight, terrainNormal } from './terrainHeight';
import { LIGHTING_GLSL, NOISE_GLSL, WORLD_UNIFORMS_GLSL } from './shaderChunks';
import type { WorldUniforms } from './world';

/**
 * The painted ground. Colour is built the way a gouache illustrator would
 * lay it in: flat-ish field parcels with flowing borders, darker hedgerow
 * bands where they meet, long dry-brush strokes in each parcel's own
 * direction, a fine stipple of pigment grain, then the stream and the path
 * painted over the top, and a ragged dry-brush edge where the paint runs out
 * onto the paper.
 */

/** GLSL twins of streamX/pathX and the painted-ground helpers; shared with tufts and flowers. */
export const GROUND_GLSL = /* glsl */ `
const float HALF_X = ${TILE.halfX.toFixed(2)};
const float HALF_Z = ${TILE.halfZ.toFixed(2)};
const float STREAM_HW = ${STREAM_HALF_WIDTH.toFixed(2)};
const float PATH_HW = ${PATH_HALF_WIDTH.toFixed(2)};

float streamX(float z) { return 11.0 + 1.4 * sin(z * 0.21 - 0.9) + 0.5 * sin(z * 0.57 + 0.8); }
float pathX(float z) { return -4.8 + 2.8 * sin(z * 0.14 + 0.6) + z * 0.2; }
vec3 srgb(vec3 c) { return pow(c, vec3(2.2)); }
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// Field parcels: Voronoi cells on a domain-warped plane, so borders flow in
// soft curves rather than straight lines. x = distance to a border (m), y/z = cell hashes.
vec3 parcels(vec2 xz) {
  vec2 w = xz + (vec2(fbm2lite(xz * 0.07 + 5.8), fbm2lite(xz * 0.07 - 3.4)) - 0.5) * 9.0 + vec2(4.3, -2.6);
  const float CELL = 11.0;
  vec2 p = w / CELL;
  vec2 ip = floor(p), fp = fract(p);
  float d1 = 9.0, d2 = 9.0;
  vec2 id = ip;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j));
    vec2 r = g + hash22(ip + g) * 0.75 + 0.125 - fp;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; id = ip + g; }
    else if (d < d2) d2 = d;
  }
  float border = (sqrt(d2) - sqrt(d1)) * CELL * 0.5;
  return vec3(border, hash12(id), hash12(id + 19.7));
}

vec3 fieldColour(float h) {
  // much warmer than MEADOW's greens: a sunny, yellow-green farm
  if (h < 0.3) return srgb(vec3(0.75, 0.78, 0.28));   // yellow-green
  if (h < 0.52) return srgb(vec3(0.83, 0.81, 0.30));   // buttery
  if (h < 0.72) return srgb(vec3(0.70, 0.76, 0.29));   // grassy
  if (h < 0.88) return srgb(vec3(0.87, 0.83, 0.40));   // pale straw-lime
  if (h < 0.95) return srgb(vec3(0.63, 0.71, 0.26));   // deeper pasture
  return srgb(vec3(0.90, 0.77, 0.35));                 // a golden hay field
}

/** The meadow's base paint at a point, before light. Also returns how "grassy" it is (0 on path/water). */
vec3 groundPaint(vec2 xz, out float grassy) {
  vec3 pc = parcels(xz);
  vec3 c = fieldColour(pc.y);
  // warm light pooling across the fields, like a glaze laid on top
  float glow = fbm2lite(xz * 0.055 + 4.0);
  c = mix(c, c * vec3(1.1, 1.08, 0.92) + srgb(vec3(0.07, 0.06, 0.0)), smoothstep(0.42, 0.78, glow) * 0.7);
  c *= 0.93 + 0.1 * fbm2lite(xz * 0.16 - 2.0);
  // long dry-brush strokes, each parcel in its own direction
  float a = pc.z * 3.14159;
  vec2 uv = mat2(cos(a), sin(a), -sin(a), cos(a)) * xz;
  float stroke = vnoise(vec2(uv.x * 0.55, uv.y * 6.5)) * 0.65 + vnoise(vec2(uv.x * 1.6, uv.y * 15.0)) * 0.35;
  c *= 0.93 + 0.13 * stroke;
  // hedgerows where parcels meet: deep green, clumpy, with ragged edges
  // not every border is hedged: some parcels just meet in a soft change of colour
  float hedged = smoothstep(0.38, 0.58, vnoise(xz * 0.09 + 3.3));
  float hedgeW = (0.16 + 0.14 * vnoise(xz * 0.5)) * hedged;
  float hedge = 1.0 - smoothstep(hedgeW - 0.1, hedgeW + 0.12, pc.x + (vnoise(xz * 2.2) - 0.5) * 0.18);
  vec3 hedgeCol = srgb(vec3(0.46, 0.58, 0.20)) * (0.85 + 0.25 * vnoise(xz * 2.7));
  c = mix(c, hedgeCol, hedge * hedged);
  // where parcels meet without a hedge, the colours blur into each other
  c = mix(c, c * 0.94, (1.0 - smoothstep(0.0, 0.8, pc.x)) * (1.0 - hedged) * 0.5);

  grassy = 1.0;
  // the path: sand with a paler worn centre and a fine darker rim
  float dp = abs(xz.x - pathX(xz.y)) + (vnoise(xz * 1.7) - 0.5) * 0.18;
  float onPath = 1.0 - smoothstep(PATH_HW - 0.05, PATH_HW + 0.08, dp);
  vec3 sand = mix(srgb(vec3(0.90, 0.82, 0.62)), srgb(vec3(0.95, 0.90, 0.75)), smoothstep(PATH_HW * 0.9, 0.0, dp));
  sand *= 0.95 + 0.08 * vnoise(xz * 9.0);
  float rim = smoothstep(0.12, 0.0, abs(dp - PATH_HW)) * 0.5;
  c = mix(c, sand, onPath);
  c *= 1.0 - rim * 0.18;
  grassy *= 1.0 - onPath;

  // the stream: deep blue middle, paler water at the edges, a sandy bank — and it flows,
  // toward the viewer, faster in the middle than along the banks
  float lap = (vnoise(xz * 1.3 + vec2(0.0, uTime * 0.25)) - 0.5) * 0.16;
  float ds = abs(xz.x - streamX(xz.y)) + lap;
  float bank = 1.0 - smoothstep(STREAM_HW + 0.08, STREAM_HW + 0.24, ds);
  c = mix(c, srgb(vec3(0.86, 0.80, 0.60)), bank);
  float water = 1.0 - smoothstep(STREAM_HW - 0.06, STREAM_HW + 0.02, ds);
  vec3 deep = srgb(vec3(0.27, 0.47, 0.72));
  vec3 shallow = srgb(vec3(0.47, 0.70, 0.88));
  float u = (xz.x - streamX(xz.y)) / STREAM_HW;           // -1..1 across the stream
  float drift = uTime * (0.75 - 0.45 * u * u);            // shear: the middle runs quickest
  // the deep channel meanders slowly as the water moves
  float channel = smoothstep(0.1, STREAM_HW, ds + (vnoise(vec2(u * 1.5, xz.y * 0.35 - drift * 0.4)) - 0.5) * 0.35);
  vec3 w = mix(deep, shallow, channel);
  // long pale streaks carried downstream
  float streak = vnoise(vec2(u * 3.2, xz.y * 0.8 - drift)) * 0.6 + vnoise(vec2(u * 7.0 + 3.0, xz.y * 1.9 - drift * 1.6)) * 0.4;
  w = mix(w, srgb(vec3(0.66, 0.83, 0.94)), smoothstep(0.66, 0.86, streak) * 0.5);
  // the odd glint of sun, winking as it rides along
  vec2 gp = vec2(u * 5.0, (xz.y - drift * 1.1) * 2.2);
  vec2 gcell = floor(gp);
  vec2 gof = fract(gp) - 0.5 - (hash22(gcell) - 0.5) * 0.5;
  float dab = smoothstep(0.22, 0.05, length(gof * vec2(1.0, 0.55))); // soft, stretched along the flow
  float glint = step(0.9, hash12(gcell)) * dab * (0.55 + 0.45 * sin(uTime * 3.0 + hash12(gcell + 7.0) * 30.0));
  w = mix(w, srgb(vec3(0.93, 0.96, 0.98)), glint * 0.6 * (1.0 - abs(u)));
  c = mix(c, w, water);
  grassy *= 1.0 - bank;
  return c;
}

// --- mud ----------------------------------------------------------------------
vec2 mudUv(vec2 xz) { return xz / vec2(HALF_X, HALF_Z) * 0.5 + 0.5; }

/** Mud depth 0..1 from the mask, with a wet, wandering edge. */
float mudDepth(vec2 xz) {
  vec2 warp = vec2(vnoise(xz * 2.3 + 4.1), vnoise(xz * 2.3 - 8.7)) - 0.5;
  return texture2D(uMudMask, mudUv(xz + warp * 0.14)).r;
}

/** The trampled, darker ring of grass around a patch (0 in open grass and inside the mud). */
float trampled(float m) {
  return smoothstep(0.03, 0.26, m) * (1.0 - smoothstep(0.42, 0.52, m));
}

/** Darken grass with muddy hoofprints and splat stains. */
vec3 stainGrass(vec3 c, vec2 xz) {
  float st = texture2D(uMudStain, mudUv(xz)).r;
  return mix(c, c * srgb(vec3(0.52, 0.42, 0.3)), min(1.0, st) * 0.85);
}

/** Painted mud, lit in the meadow's light. Returns the colour; cover in .w */
vec4 paintMud(vec2 xz, vec3 world, vec3 baseN, float sunVis) {
  float m = mudDepth(xz);
  float cover = smoothstep(0.4, 0.5, m + (vnoise(xz * 7.0) - 0.5) * 0.07);
  if (cover <= 0.0) return vec4(0.0);
  vec2 uv = mudUv(xz);
  vec2 tx = uMudTexel;
  vec4 c = texture2D(uMudSurf, uv);
  float hL = dot(texture2D(uMudSurf, uv - vec2(tx.x, 0.0)).rg, vec2(1.0));
  float hR = dot(texture2D(uMudSurf, uv + vec2(tx.x, 0.0)).rg, vec2(1.0));
  float hD = dot(texture2D(uMudSurf, uv - vec2(0.0, tx.y)).rg, vec2(1.0));
  float hU = dot(texture2D(uMudSurf, uv + vec2(0.0, tx.y)).rg, vec2(1.0));
  float metres = 2.0 * HALF_X * tx.x;
  vec2 grad = vec2(hR - hL, hU - hD) / (2.0 * metres);
  // the mud's own lumpy, slumped body: big soft lumps and a finer churn
  vec2 lump = vec2(vnoise(xz * 2.2 + 1.7) - vnoise(xz * 2.2 + vec2(0.45, 1.7)),
                   vnoise(xz * 2.2 + 1.7) - vnoise(xz * 2.2 + vec2(1.7, 2.15))) * 0.9
            + (vec2(vnoise(xz * 9.0), vnoise(xz * 9.0 + 3.3)) - 0.5) * 0.25;
  vec3 N = normalize(vec3(-(grad.x * 2.4 + lump.x * 0.8), 1.0, -(grad.y * 2.4 + lump.y * 0.8)));
  N = normalize(mix(baseN, N, 0.9));

  float deep = smoothstep(0.5, 1.0, m);
  vec3 choc = srgb(vec3(0.36, 0.23, 0.15));
  vec3 umber = srgb(vec3(0.25, 0.155, 0.095));
  vec3 cocoa = srgb(vec3(0.55, 0.37, 0.25));
  vec3 albedo = mix(choc, umber, deep * 0.55);
  // chunky lighter swirls, stirred and slowly drifting where the mud has been churned
  vec2 sw = xz * 0.9 + vec2(vnoise(xz * 0.8 + 2.0), vnoise(xz * 0.8 - 5.0)) * 2.4;
  float swirl = sin(vnoise(sw) * 14.0 + c.r * 60.0);
  albedo = mix(albedo, cocoa, smoothstep(0.72, 0.95, swirl) * 0.55 * (1.0 - deep * 0.4));
  albedo *= 0.92 + 0.12 * vnoise(xz * 20.0);
  // pressed-in mud is wetter and darker; pushed-up ridges catch a little light
  albedo *= 1.0 - clamp(-c.r * 7.0, 0.0, 0.35);
  albedo *= 1.0 + clamp(c.r * 5.0, 0.0, 0.15);
  // a soft dark rim where the mud meets the grass
  float rim = 1.0 - smoothstep(0.5, 0.66, m);
  albedo = mix(albedo, srgb(vec3(0.24, 0.16, 0.1)), rim * 0.55);

  vec3 col = paintLight(albedo, N, sunVis, 1.0, 0.12);
  // wet gloss: quantised soft dabs of pale light where the surface turns to the sun
  vec3 V = normalize(cameraPosition - world);
  vec3 H = normalize(uSunDir + V);
  float wet = 0.45 + 0.55 * clamp(c.a, 0.0, 1.0);
  float spec = pow(max(dot(N, H), 0.0), 48.0) * wet * 2.2;
  float dab = smoothstep(0.32, 0.5, spec) * 0.75 + smoothstep(0.75, 0.95, spec) * 0.25;
  float speckle = step(0.62, vnoise(xz * 34.0 + c.r * 40.0));
  col = mix(col, srgb(vec3(0.97, 0.91, 0.81)), dab * (0.55 + 0.45 * speckle) * sunVis * (1.0 - rim * 0.7));
  // painterly wet highlights: pale curved strokes riding the swirls where they face the light
  float wetness = 0.5 + 0.5 * clamp(c.a, 0.0, 1.0);
  float band = 1.0 - smoothstep(0.0, 0.06, abs(swirl - 0.55));
  float facing = smoothstep(0.55, 0.95, dot(N, H));
  float strokeMask = step(0.45, vnoise(xz * 3.1 + 11.0));
  col = mix(col, srgb(vec3(0.93, 0.84, 0.72)), band * facing * strokeMask * wetness * 0.55 * sunVis * (1.0 - rim));
  // a broad soft sheen on fresh mud
  col += srgb(vec3(0.2, 0.17, 0.14)) * clamp(c.a, 0.0, 1.0) * smoothstep(0.3, 1.0, dot(N, H)) * 0.6 * sunVis;
  return vec4(col, cover);
}

/** Rings spreading round a pig wading in the stream. */
float waderRipples(vec2 xz) {
  float r = 0.0;
  for (int i = 0; i < 8; i++) {
    vec4 w = uWaders[i];
    if (w.w <= 0.0) continue;
    float d = length(xz - w.xy) - w.z * 0.7;
    if (d < 0.0 || d > 1.6) continue;
    r += w.w * smoothstep(0.65, 1.0, sin(d * 18.0 - uTime * 5.0)) * exp(-d * 2.2);
  }
  return min(1.0, r);
}

/** Signed distance inside the tile's rounded edge, roughened like dry-brush paint. */
float paintEdge(vec2 xz) {
  vec2 q = abs(xz) - vec2(HALF_X, HALF_Z) + 1.2;
  float box = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 1.2;
  float rough = (vnoise(xz * 0.7) - 0.5) * 0.9 + (vnoise(xz * 2.8) - 0.5) * 0.45;
  return -box + rough;
}
`;

const vertex = /* glsl */ `
varying vec3 vWorld;
varying vec3 vNormal;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormal = normal;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const fragment = /* glsl */ `
${WORLD_UNIFORMS_GLSL}
${NOISE_GLSL}
${LIGHTING_GLSL}
${GROUND_GLSL}
varying vec3 vWorld;
varying vec3 vNormal;

void main() {
  vec2 xz = vWorld.xz;
  // dry-brush edge: paint thins, then breaks into specks on the paper
  float edge = paintEdge(xz);
  float cover = smoothstep(-0.1, 1.1, edge);
  if (hash12(floor(xz * 16.0)) > cover * 1.08) discard;

  float grassy;
  vec3 albedo = groundPaint(xz, grassy);
  // pigment grain: a fine stipple, and the odd pale fleck of dry brush
  albedo *= 0.95 + 0.1 * vnoise(xz * 26.0);
  float fleck = step(0.986, hash12(floor(xz * 11.0))) * grassy;
  albedo = mix(albedo, albedo * 1.25 + srgb(vec3(0.08, 0.07, 0.0)), fleck * 0.8);
  // grass trampled flat and darker around the mud, and marked by muddy trotters
  float m = mudDepth(xz);
  albedo = mix(albedo, albedo * srgb(vec3(0.7, 0.7, 0.5)), trampled(m) * grassy * 0.95);
  // soaked, churned earth right at the mud's edge
  float soaked = smoothstep(0.2, 0.42, m) * (1.0 - smoothstep(0.46, 0.52, m));
  albedo = mix(albedo, srgb(vec3(0.3, 0.22, 0.13)), soaked * 0.75);
  albedo = stainGrass(albedo, xz);
  // rings round a pig paddling in the stream
  float inWater = 1.0 - smoothstep(STREAM_HW - 0.1, STREAM_HW, abs(xz.x - streamX(xz.y)));
  albedo = mix(albedo, srgb(vec3(0.85, 0.93, 0.98)), waderRipples(xz) * inWater * 0.6);

  vec3 N = normalize(vNormal);
  float sunVis = castLight(vWorld, 0.05);
  vec3 col = paintLight(albedo, N, sunVis, 1.0, 0.2);
  vec4 mud = paintMud(xz, vWorld, N, sunVis);
  col = mix(col, mud.rgb, mud.w);
  // where the paint thins at the edge, the paper shows through
  col = mix(uPaper, col, 0.55 + 0.45 * smoothstep(0.0, 1.4, edge));
  gl_FragColor = vec4(col, 1.0);
}
`;

function buildGeometry(): THREE.BufferGeometry {
  const step = 0.1;
  const cols = Math.round((TILE.halfX * 2) / step);
  const rows = Math.round((TILE.halfZ * 2) / step);
  const positions = new Float32Array((cols + 1) * (rows + 1) * 3);
  const normals = new Float32Array(positions.length);
  let k = 0;
  for (let r = 0; r <= rows; r++) {
    const z = -TILE.halfZ + r * step;
    for (let c = 0; c <= cols; c++) {
      const x = -TILE.halfX + c * step;
      const [nx, ny, nz] = terrainNormal(x, z);
      positions.set([x, terrainHeight(x, z), z], k);
      normals.set([nx, ny, nz], k);
      k += 3;
    }
  }
  const index = new Uint32Array(cols * rows * 6);
  let o = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = r * (cols + 1) + c;
      const b = a + cols + 1;
      index.set([a, b, a + 1, a + 1, b, b + 1], o);
      o += 6;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.computeBoundingSphere();
  return geo;
}

export function createTerrain(world: WorldUniforms): THREE.Mesh {
  const material = new THREE.ShaderMaterial({ uniforms: world, vertexShader: vertex, fragmentShader: fragment });
  const mesh = new THREE.Mesh(buildGeometry(), material);
  mesh.name = 'terrain';
  return mesh;
}
