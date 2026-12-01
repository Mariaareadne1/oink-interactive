import * as THREE from 'three';
import { LIGHTING_GLSL, NOISE_GLSL, WORLD_UNIFORMS_GLSL } from '../scene/shaderChunks';
import type { WorldUniforms } from '../scene/world';
import type { Anatomy } from './anatomy';
import { COAT_H, COAT_W } from './coat';

/**
 * Pig paint. Soft classic pink over the meadow's two-tone light: warm peach
 * where the sun falls, rosy in the creases and on the shaded side, a blush
 * on snout and ears, a pale dry-brush fuzz along the silhouette. Mud is read
 * from the pig's coat texture (amount + wetness) — dark, glossy and
 * chocolatey when fresh; pale, matte and crackled once it has dried.
 *
 * The head turns in the vertex shader (baked `aHead` weights), the snout
 * scales per pig (`aSnout`) and the belly jiggles on a spring (`aJiggle`).
 */

export interface PigUniforms {
  [name: string]: THREE.IUniform;
  uHeadMatrix: THREE.IUniform<THREE.Matrix4>;
  uSnoutBase: THREE.IUniform<THREE.Vector3>;
  uSnoutScale: THREE.IUniform<number>;
  uSnoutTwitch: THREE.IUniform<number>;
  uJiggle: THREE.IUniform<THREE.Vector3>;
  uBreath: THREE.IUniform<number>;
  uCoat: THREE.IUniform<THREE.DataTexture>;
  uBodyCentre: THREE.IUniform<THREE.Vector3>;
  uSnoutC: THREE.IUniform<THREE.Vector4>;
  uHighlight: THREE.IUniform<number>;
  uFade: THREE.IUniform<number>;
  uPop: THREE.IUniform<number>;
  uSeed: THREE.IUniform<number>;
  /** Mud on the ears (they sit outside the body's coat map). */
  uEarMud: THREE.IUniform<THREE.Vector2>;
}

export interface LegUniforms {
  [name: string]: THREE.IUniform;
  /** amount, wetness of this leg's mud */
  uLeg: THREE.IUniform<THREE.Vector2>;
  uLegLength: THREE.IUniform<number>;
}

export interface PigMaterials {
  skin: THREE.ShaderMaterial;
  ear: THREE.ShaderMaterial;
  eye: THREE.ShaderMaterial;
  tail: THREE.ShaderMaterial;
  legs: THREE.ShaderMaterial[];
  legUniforms: LegUniforms[];
}

export function createPigUniforms(seed: number, a: Anatomy, coat: THREE.DataTexture): PigUniforms {
  return {
    uHeadMatrix: { value: new THREE.Matrix4() },
    uSnoutBase: { value: new THREE.Vector3(a.snoutCentre[0] - a.snoutHalfLength, a.snoutCentre[1], 0) },
    uSnoutScale: { value: 1 },
    uSnoutTwitch: { value: 0 },
    uJiggle: { value: new THREE.Vector3() },
    uBreath: { value: 0 },
    uCoat: { value: coat },
    uBodyCentre: { value: new THREE.Vector3(0, a.centreY, 0) },
    uSnoutC: { value: new THREE.Vector4(a.snoutCentre[0] + a.snoutHalfLength, a.snoutCentre[1], a.snoutRadius, a.build.head) },
    uHighlight: { value: 0 },
    uFade: { value: 0 },
    uPop: { value: 1 },
    uSeed: { value: seed % 97 },
    uEarMud: { value: new THREE.Vector2() },
  };
}

export function createCoatTexture(): { texture: THREE.DataTexture; data: Uint8Array } {
  const data = new Uint8Array(COAT_W * COAT_H * 4);
  for (let i = 0; i < COAT_W * COAT_H; i++) data[i * 4 + 3] = 255;
  const texture = new THREE.DataTexture(data, COAT_W, COAT_H, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return { texture, data };
}

const PIG_UNIFORMS_GLSL = /* glsl */ `
uniform mat4 uHeadMatrix;
uniform vec3 uSnoutBase;
uniform float uSnoutScale;
uniform float uSnoutTwitch;
uniform vec3 uJiggle;
uniform float uBreath;
uniform sampler2D uCoat;
uniform vec3 uBodyCentre;
uniform vec4 uSnoutC;
uniform float uHighlight;
uniform float uFade;
uniform float uPop;
uniform float uSeed;
uniform vec2 uEarMud;
`;

const COMMON_FRAG = /* glsl */ `
${WORLD_UNIFORMS_GLSL}
${PIG_UNIFORMS_GLSL}
${NOISE_GLSL}
${LIGHTING_GLSL}
vec3 srgb(vec3 c) { return pow(c, vec3(2.2)); }

// screen-door fade (trotting off the tile edge): no transparency sorting
void fadeClip() {
  if (uFade > 0.0 && hash12(floor(gl_FragCoord.xy)) < uFade) discard;
}

vec3 selectGlow(vec3 N, vec3 V) {
  float rim = pow(1.0 - max(dot(N, V), 0.0), 2.5);
  return vec3(0.12, 0.3, 0.75) * uHighlight * rim * 0.6;
}

// pink paint: peach in the sun, rose in the shade and the creases
vec3 skinLight(vec3 albedo, vec3 N, vec3 V, float sunVis, float ao) {
  float ndl = dot(N, uSunDir);
  vec3 col = paintLight(albedo, N, sunVis, ao, 0.28);
  float warm = smoothstep(0.1, 0.8, ndl) * sunVis;
  col = mix(col, col * srgb(vec3(1.06, 0.98, 0.9)) + srgb(vec3(0.05, 0.03, 0.0)), warm * 0.6);
  float crease = (1.0 - ao) * 1.4;
  col = mix(col, col * srgb(vec3(0.95, 0.78, 0.8)), clamp(crease, 0.0, 0.5));
  // shade on pink skin stays warm and rosy rather than going mauve
  float shade = 1.0 - smoothstep(-0.2, 0.5, ndl) * sunVis;
  col = mix(col, col * srgb(vec3(1.08, 0.96, 0.93)), shade * 0.5);
  // a pale fuzz of bristles catching the light along the silhouette
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  float fuzz = rim * (0.55 + 0.45 * vnoise(gl_FragCoord.xy * 0.35));
  col += srgb(vec3(1.0, 0.88, 0.8)) * fuzz * 0.22 * (0.4 + 0.6 * sunVis);
  return col;
}

// mud over the skin: amount a, wetness w; returns colour with cover in .w
vec4 mudCoat(vec3 col, vec3 N, vec3 V, vec3 world, vec3 rest, float a, float w, float sunVis) {
  float n = vnoise(rest.xz * 22.0 + rest.y * 9.0 + uSeed) * 0.6 + vnoise(rest.yz * 45.0 - uSeed) * 0.4;
  float cover = smoothstep(0.22, 0.42, a + (n - 0.5) * 0.35);
  if (cover <= 0.0) return vec4(col, 0.0);
  vec3 wetC = mix(srgb(vec3(0.36, 0.23, 0.15)), srgb(vec3(0.25, 0.155, 0.095)), smoothstep(0.5, 1.0, a));
  vec3 dryC = srgb(vec3(0.68, 0.55, 0.43));
  vec3 albedo = mix(dryC, wetC, w);
  // dried mud crackles: dark lines between pale plates
  vec2 cq = rest.xy * 34.0 + rest.zx * 21.0;
  float cell = abs(vnoise(cq) - vnoise(cq + 3.7));
  float crack = (1.0 - smoothstep(0.0, 0.06, cell)) * (1.0 - w) * smoothstep(0.35, 0.7, a);
  albedo = mix(albedo, srgb(vec3(0.48, 0.35, 0.26)), crack * 0.8);
  // a lighter, drier crust at the thin edges
  albedo = mix(albedo, albedo * 1.15, (1.0 - smoothstep(0.3, 0.6, a)) * (1.0 - w) * 0.5);
  albedo *= 0.93 + 0.12 * n;
  // lighter cocoa smears in the wet mud
  float smear = sin(vnoise(rest.xy * 9.0 + rest.z * 5.0 + uSeed) * 13.0);
  albedo = mix(albedo, srgb(vec3(0.52, 0.35, 0.23)), smoothstep(0.6, 0.95, smear) * 0.45 * w);
  vec3 m = paintLight(albedo, N, sunVis, 1.0, 0.2);
  // wet mud shines: quantised dabs of pale light
  vec3 H = normalize(uSunDir + V);
  // broken up by the smear pattern so a broad round belly gets several small dabs, not one blob
  float spec = pow(max(dot(N, H), 0.0), 56.0) * w * 2.4 * (0.35 + 0.65 * smoothstep(0.2, 0.8, smear * 0.5 + 0.5));
  float dab = smoothstep(0.45, 0.6, spec) * 0.7 + smoothstep(0.8, 0.95, spec) * 0.3;
  m = mix(m, srgb(vec3(0.97, 0.91, 0.82)), dab * sunVis * 0.75);
  return vec4(mix(col, m, cover), cover);
}
`;

// --- body / head / snout -------------------------------------------------------------

const skinVertex = /* glsl */ `
${PIG_UNIFORMS_GLSL}
attribute float aAO;
attribute float aHead;
attribute float aSnout;
attribute float aJiggle;
varying vec3 vRest;
varying vec3 vRestN;
varying vec3 vWorld;
varying vec3 vNormalW;
varying float vAO;
varying float vSnout;
void main() {
  vec3 p = position;
  vec3 n = normal;
  // the snout: a per-pig size, and a twitch of the tip
  vec3 s = p - uSnoutBase;
  p = mix(p, uSnoutBase + vec3(s.x * (0.85 + 0.15 * uSnoutScale), s.yz * uSnoutScale), aSnout);
  p.y += aSnout * uSnoutTwitch * 0.012;
  // belly and haunches swing on their spring, and swell with each breath
  p += uJiggle * aJiggle;
  p += n * uBreath * 0.006 * aJiggle;
  // the head turns about the neck
  vec3 ph = (uHeadMatrix * vec4(p, 1.0)).xyz;
  vec3 nh = mat3(uHeadMatrix) * n;
  p = mix(p, ph, aHead);
  n = normalize(mix(n, nh, aHead));
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vRest = position;
  vRestN = normal;
  vWorld = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * n);
  vAO = aAO;
  vSnout = aSnout;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const skinFragment = /* glsl */ `
${COMMON_FRAG}
varying vec3 vRest;
varying vec3 vRestN;
varying vec3 vWorld;
varying vec3 vNormalW;
varying float vAO;
varying float vSnout;
void main() {
  fadeClip();
  vec3 N = normalize(vNormalW);
  vec3 V = normalize(cameraPosition - vWorld);
  float sunVis = castLightFast(vWorld + normalize(vNormalW) * 0.06, 0.1);
  vec3 pink = srgb(vec3(0.965, 0.74, 0.69));
  vec3 blush = srgb(vec3(0.925, 0.604, 0.584));
  // pigment grain and a soft mottle so the pink reads as paint
  float grain = vnoise(vRest.xy * 40.0 + vRest.z * 17.0 + uSeed);
  vec3 albedo = pink * (0.96 + 0.07 * grain);
  // rosy blush on the cheeks, the snout and the low belly
  float cheek = smoothstep(0.06, 0.0, abs(length(vRest.yz - vec2(uSnoutC.y - 0.03 * uSnoutC.w, 0.0)) - 0.11 * uSnoutC.w)) * smoothstep(uSnoutC.x - 0.3 * uSnoutC.w, uSnoutC.x - 0.12 * uSnoutC.w, vRest.x);
  float belly = smoothstep(uBodyCentre.y - 0.05, uBodyCentre.y - 0.25, vRest.y);
  albedo = mix(albedo, blush, max(vSnout * 0.85, max(cheek * 0.2, belly * 0.25)));

  // the snout's flat end: a rose disc with two nostrils
  float face = smoothstep(0.55, 0.8, vRestN.x) * vSnout;
  if (face > 0.0) {
    vec2 q = (vRest.yz - vec2(uSnoutC.y, 0.0)) / max(uSnoutC.z, 1e-3);
    albedo = mix(albedo, srgb(vec3(0.89, 0.53, 0.55)), face * 0.6);
    vec2 nq = vec2(q.x * 1.25, abs(q.y) - 0.36);
    float nostril = 1.0 - smoothstep(0.17, 0.24, length(nq));
    albedo = mix(albedo, srgb(vec3(0.42, 0.2, 0.22)), nostril * face);
  }

  vec3 col = skinLight(albedo, N, V, sunVis, mix(1.0, vAO, 0.5));

  // mud from the coat map, by direction from the body's centre (rest space)
  vec3 d = normalize(vRest - uBodyCentre);
  float lat = asin(clamp(d.y, -1.0, 1.0));
  float lon = atan(d.z, d.x);
  vec4 c = texture2D(uCoat, vec2(lon / 6.2831853 + 0.5, lat / 3.14159265 + 0.5));
  col = mudCoat(col, N, V, vWorld, vRest, c.r, c.g, sunVis).rgb;

  col += selectGlow(N, V);
  // the pop: a flash of pale paint as the drawing puffs into a pig
  col = mix(col, srgb(vec3(1.0, 0.93, 0.9)), (1.0 - uPop) * 0.5);
  gl_FragColor = vec4(col, 1.0);
}
`;

// --- ears -----------------------------------------------------------------------------

const earVertex = /* glsl */ `
attribute float aAO;
varying vec3 vRest;
varying vec3 vWorld;
varying vec3 vNormalW;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vRest = position;
  vWorld = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const earFragment = /* glsl */ `
${COMMON_FRAG}
varying vec3 vRest;
varying vec3 vWorld;
varying vec3 vNormalW;
void main() {
  fadeClip();
  vec3 N = normalize(vNormalW);
  vec3 V = normalize(cameraPosition - vWorld);
  if (!gl_FrontFacing) N = -N;
  float sunVis = castLightFast(vWorld + normalize(vNormalW) * 0.06, 0.1);
  // inside of the cup is a deeper pink; the sun glows through the thin leaf
  float inner = smoothstep(-0.002, 0.004, vRest.z) * (1.0 - smoothstep(0.035, 0.07, abs(vRest.x) + vRest.y * 0.12));
  vec3 albedo = mix(srgb(vec3(0.925, 0.604, 0.584)), srgb(vec3(0.898, 0.498, 0.533)), inner * 0.8);
  vec3 col = skinLight(albedo, N, V, sunVis, 1.0);
  float through = max(0.0, dot(-N, uSunDir)) * sunVis;
  col += srgb(vec3(0.95, 0.45, 0.42)) * through * 0.25;
  col = mudCoat(col, N, V, vWorld, vRest * 1.5, uEarMud.x * smoothstep(0.12, 0.0, vRest.y), uEarMud.y, sunVis).rgb;
  col += selectGlow(N, V);
  col = mix(col, srgb(vec3(1.0, 0.93, 0.9)), (1.0 - uPop) * 0.5);
  gl_FragColor = vec4(col, 1.0);
}
`;

// --- eyes -----------------------------------------------------------------------------

const eyeVertex = /* glsl */ `
varying vec3 vNormalV;
varying vec3 vLocal;
void main() {
  vLocal = position;
  vNormalV = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const eyeFragment = /* glsl */ `
uniform float uFade;
varying vec3 vNormalV;
varying vec3 vLocal;
float h12(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  if (uFade > 0.0 && h12(floor(gl_FragCoord.xy)) < uFade) discard;
  vec3 c = pow(vec3(0.17, 0.13, 0.14), vec3(2.2));
  // one bright catchlight up and toward the sun
  float glint = smoothstep(0.82, 0.9, dot(normalize(vNormalV), normalize(vec3(-0.35, 0.6, 0.72))));
  c = mix(c, vec3(1.0, 0.97, 0.92), glint);
  gl_FragColor = vec4(c, 1.0);
}
`;

// --- legs -----------------------------------------------------------------------------

const legVertex = /* glsl */ `
varying vec3 vRest;
varying vec3 vWorld;
varying vec3 vNormalW;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vRest = position;
  vWorld = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const legFragment = /* glsl */ `
${COMMON_FRAG}
uniform vec2 uLeg;
uniform float uLegLength;
varying vec3 vRest;
varying vec3 vWorld;
varying vec3 vNormalW;
void main() {
  fadeClip();
  vec3 N = normalize(vNormalW);
  vec3 V = normalize(cameraPosition - vWorld);
  float sunVis = castLightFast(vWorld + normalize(vNormalW) * 0.06, 0.1);
  float fromFoot = vRest.y + uLegLength; // 0 at the trotter
  vec3 albedo = srgb(vec3(0.93, 0.68, 0.64));
  albedo = mix(albedo, srgb(vec3(0.66, 0.435, 0.408)), 1.0 - smoothstep(0.015, 0.035, fromFoot));
  // the top of the leg sits in the belly's shadow
  float under = smoothstep(uLegLength * 0.35, uLegLength + 0.05, fromFoot);
  vec3 col = skinLight(albedo, N, V, sunVis, 1.0 - 0.35 * under);
  // caked from the trotter up to the mud line, with a wobbly edge
  float line = uLeg.x * (uLegLength + 0.08) + (vnoise(vRest.xz * 60.0 + uSeed) - 0.5) * 0.03;
  float caked = smoothstep(line + 0.01, line - 0.01, fromFoot) * step(0.02, uLeg.x);
  col = mudCoat(col, N, V, vWorld, vRest * 2.0, caked * 0.9, uLeg.y, sunVis).rgb;
  col += selectGlow(N, V);
  gl_FragColor = vec4(col, 1.0);
}
`;

// --- tail -----------------------------------------------------------------------------

const tailFragment = /* glsl */ `
${COMMON_FRAG}
varying vec3 vRest;
varying vec3 vWorld;
varying vec3 vNormalW;
void main() {
  fadeClip();
  vec3 N = normalize(vNormalW);
  vec3 V = normalize(cameraPosition - vWorld);
  float sunVis = castLightFast(vWorld + normalize(vNormalW) * 0.06, 0.1);
  vec3 col = skinLight(srgb(vec3(0.94, 0.65, 0.62)), N, V, sunVis, 1.0);
  col = mudCoat(col, N, V, vWorld, vRest * 3.0, uEarMud.x * 0.8, uEarMud.y, sunVis).rgb;
  col += selectGlow(N, V);
  gl_FragColor = vec4(col, 1.0);
}
`;

export function createPigMaterials(world: WorldUniforms, u: PigUniforms, legLength: number): PigMaterials {
  const uniforms = { ...world, ...u };
  const skin = new THREE.ShaderMaterial({ uniforms, vertexShader: skinVertex, fragmentShader: skinFragment });
  const ear = new THREE.ShaderMaterial({ uniforms, vertexShader: earVertex, fragmentShader: earFragment, side: THREE.DoubleSide });
  const eye = new THREE.ShaderMaterial({ uniforms: { uFade: u.uFade }, vertexShader: eyeVertex, fragmentShader: eyeFragment });
  const tail = new THREE.ShaderMaterial({ uniforms, vertexShader: legVertex, fragmentShader: tailFragment });
  const legUniforms: LegUniforms[] = [];
  const legs: THREE.ShaderMaterial[] = [];
  for (let i = 0; i < 4; i++) {
    const lu: LegUniforms = { uLeg: { value: new THREE.Vector2() }, uLegLength: { value: legLength } };
    legUniforms.push(lu);
    legs.push(new THREE.ShaderMaterial({ uniforms: { ...uniforms, ...lu }, vertexShader: legVertex, fragmentShader: legFragment }));
  }
  return { skin, ear, eye, tail, legs, legUniforms };
}

export function disposePigMaterials(m: PigMaterials): void {
  m.skin.dispose();
  m.ear.dispose();
  m.eye.dispose();
  m.tail.dispose();
  for (const l of m.legs) l.dispose();
}
