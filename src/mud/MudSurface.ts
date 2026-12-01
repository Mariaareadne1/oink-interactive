import * as THREE from 'three';
import { TILE } from '../scene/terrainHeight';
import type { WorldUniforms } from '../scene/world';
import type { StampEvent } from '../pig/events';
import { MUD_H, MUD_W, type MudMask } from './mask';

/**
 * The living surface of the mud, on the GPU (ping-pong render targets over
 * the whole tile, masked to where the mud is):
 *
 *   r  dent    — plastic: trotters, wallows and the brush press it in; it
 *                sags back to smooth over several seconds
 *   g  ripple  — elastic: a damped wave equation, so a plop sends a ring out
 *   b  ripple velocity
 *   a  gloss   — how freshly wet the surface is (just painted, just churned)
 *
 * A second, smaller target holds marks on the grass (mud stains from
 * splats, muddy hoofprints) that fade over half a minute.
 */

const MAX_STAMPS = 48;
const STAMP_KIND: Record<StampEvent['stamp'], number> = { footprint: 0, wallow: 1, ring: 2, push: 3, stain: 4, print: 5, gloss: 6 };

const quadVertex = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const STAMP_GLSL = /* glsl */ `
const float HALF_X = ${TILE.halfX.toFixed(2)};
const float HALF_Z = ${TILE.halfZ.toFixed(2)};
uniform vec4 uStampA[${MAX_STAMPS}]; // x, z, radius, strength
uniform vec4 uStampB[${MAX_STAMPS}]; // kind, cos heading, sin heading, 0
uniform int uStamps;
float h12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h12(i), h12(i + vec2(1, 0)), u.x), mix(h12(i + vec2(0, 1)), h12(i + vec2(1, 1)), u.x), u.y);
}
// position in the stamp's own frame: x along the pig's heading, y to its right
vec2 stampLocal(vec2 p, int i) {
  vec2 d = p - uStampA[i].xy;
  vec2 f = vec2(uStampB[i].y, -uStampB[i].z);
  return vec2(dot(d, f), dot(d, vec2(-f.y, f.x)));
}
// a cloven trotter: two little ovals side by side
float trotter(vec2 q, float r) {
  float a = length((q - vec2(0.1 * r, -0.32 * r)) / vec2(0.55 * r, 0.36 * r));
  float b = length((q - vec2(0.1 * r, 0.32 * r)) / vec2(0.55 * r, 0.36 * r));
  return smoothstep(1.0, 0.6, min(a, b));
}
`;

const surfaceFragment = /* glsl */ `
${STAMP_GLSL}
uniform sampler2D uPrev;
uniform sampler2D uMask;
uniform vec2 uTexel;
uniform float uDt;
uniform float uMetersPerTexel;
varying vec2 vUv;
void main() {
  vec4 c = texture2D(uPrev, vUv);
  vec2 p = (vUv * 2.0 - 1.0) * vec2(HALF_X, HALF_Z);
  float m = texture2D(uMask, vUv).r;
  float inMud = smoothstep(0.3, 0.5, m);
  vec4 l = texture2D(uPrev, vUv - vec2(uTexel.x, 0.0));
  vec4 r = texture2D(uPrev, vUv + vec2(uTexel.x, 0.0));
  vec4 d = texture2D(uPrev, vUv - vec2(0.0, uTexel.y));
  vec4 u = texture2D(uPrev, vUv + vec2(0.0, uTexel.y));
  float dent = c.r;
  float wave = c.g;
  float vel = c.b;
  float gloss = c.a;
  // the dent sags: a little diffusion (ridges slump) and a slow relax toward smooth
  float avgDent = (l.r + r.r + d.r + u.r) * 0.25;
  dent += (avgDent - dent) * min(1.0, uDt * 2.0);
  dent *= exp(-uDt / 7.0);
  // ripples: a damped wave equation, slow because mud is thick
  float lap = (l.g + r.g + d.g + u.g - 4.0 * wave) / (uMetersPerTexel * uMetersPerTexel);
  vel += 0.55 * lap * uDt;
  vel *= exp(-2.4 * uDt);
  wave += vel * uDt;
  wave *= exp(-0.6 * uDt);
  gloss *= exp(-uDt / 16.0);

  for (int i = 0; i < ${MAX_STAMPS}; i++) {
    if (i >= uStamps) break;
    vec4 A = uStampA[i];
    float kind = uStampB[i].x;
    float rad = A.z;
    float s = A.w;
    float dist = length(p - A.xy);
    if (dist > rad * 2.2) continue;
    if (kind < 0.5) {
      // a trotter pressed in, with a little rim of mud squeezed up around it
      float t = trotter(stampLocal(p, i), rad);
      float rim = exp(-pow((dist - rad * 0.85) / (0.3 * rad), 2.0));
      dent = min(dent, -0.035 * s * t) + 0.01 * s * rim * (1.0 - t);
      gloss = max(gloss, 0.7 * t);
    } else if (kind < 1.5) {
      // a pig-shaped hollow, longer than it is wide, with a churned rim
      vec2 q = stampLocal(p, i) / vec2(rad * 1.35, rad * 0.8);
      float e = length(q) + (vn(p * 9.0) - 0.5) * 0.18;
      float hollow = smoothstep(1.0, 0.45, e);
      dent = min(dent, -0.08 * s * hollow) + 0.03 * s * exp(-pow((e - 1.08) / 0.16, 2.0));
      gloss = max(gloss, s * smoothstep(1.3, 0.6, e));
    } else if (kind < 2.5) {
      // an impulse: the surface is pushed down and rings outward
      vel -= 1.4 * s * smoothstep(rad, 0.0, dist);
    } else if (kind < 3.5) {
      // a bow wave shoved up ahead of a trotting pig
      vec2 q = stampLocal(p, i) / vec2(rad * 0.6, rad * 1.2);
      dent += 0.012 * s * smoothstep(1.0, 0.2, length(q));
      vel -= 0.3 * s * smoothstep(1.0, 0.0, length(q));
    } else if (kind > 5.5) {
      gloss = max(gloss, s * smoothstep(rad, rad * 0.4, dist));
    }
  }
  // outside the mud there is nothing to dent or ripple
  dent *= inMud;
  wave *= inMud;
  vel *= inMud;
  gl_FragColor = vec4(dent, wave, vel, gloss * smoothstep(0.2, 0.45, m));
}
`;

const stainFragment = /* glsl */ `
${STAMP_GLSL}
uniform sampler2D uPrev;
uniform float uDt;
varying vec2 vUv;
void main() {
  vec4 c = texture2D(uPrev, vUv);
  vec2 p = (vUv * 2.0 - 1.0) * vec2(HALF_X, HALF_Z);
  float stain = c.r * exp(-uDt / 28.0);
  for (int i = 0; i < ${MAX_STAMPS}; i++) {
    if (i >= uStamps) break;
    float kind = uStampB[i].x;
    if (kind < 3.5 || kind > 5.5) continue;
    vec4 A = uStampA[i];
    float dist = length(p - A.xy);
    if (dist > A.z * 2.0) continue;
    if (kind < 4.5) {
      // a splat: a dark blob with a ragged edge and a few flecks
      float edge = dist / A.z + (vn(p * 60.0 + A.xy * 7.0) - 0.5) * 0.6;
      float fleck = step(0.86, h12(floor(p * 70.0))) * smoothstep(2.0, 1.0, dist / A.z);
      stain = max(stain, A.w * max(smoothstep(1.0, 0.7, edge), fleck * 0.8));
    } else {
      stain = max(stain, A.w * 0.75 * trotter(stampLocal(p, i), A.z));
    }
  }
  gl_FragColor = vec4(stain, 0.0, 0.0, 1.0);
}
`;

export class MudSurface {
  readonly cols: number;
  readonly rows: number;
  private surf: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private stain: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  readonly maskTexture: THREE.DataTexture;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: THREE.Mesh;
  private readonly surfMat: THREE.ShaderMaterial;
  private readonly stainMat: THREE.ShaderMaterial;
  private readonly pending: StampEvent[] = [];
  private dirty = true;

  constructor(private readonly world: WorldUniforms, quality: 'high' | 'low') {
    this.cols = quality === 'high' ? 1024 : 640;
    this.rows = Math.round(this.cols * (TILE.halfZ / TILE.halfX));
    const make = (w: number, h: number, type: THREE.TextureDataType) =>
      new THREE.WebGLRenderTarget(w, h, {
        type,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
      });
    this.surf = [make(this.cols, this.rows, THREE.HalfFloatType), make(this.cols, this.rows, THREE.HalfFloatType)];
    const sw = Math.round(this.cols * 0.75);
    const sh = Math.round(this.rows * 0.75);
    this.stain = [make(sw, sh, THREE.UnsignedByteType), make(sw, sh, THREE.UnsignedByteType)];

    this.maskTexture = new THREE.DataTexture(new Uint8Array(MUD_W * MUD_H), MUD_W, MUD_H, THREE.RedFormat, THREE.UnsignedByteType);
    this.maskTexture.minFilter = THREE.LinearFilter;
    this.maskTexture.magFilter = THREE.LinearFilter;
    this.maskTexture.needsUpdate = true;
    world.uMudMask.value = this.maskTexture;

    const stampUniforms = () => ({
      uStampA: { value: Array.from({ length: MAX_STAMPS }, () => new THREE.Vector4()) },
      uStampB: { value: Array.from({ length: MAX_STAMPS }, () => new THREE.Vector4()) },
      uStamps: { value: 0 },
      uPrev: { value: null as THREE.Texture | null },
      uDt: { value: 0 },
    });
    this.surfMat = new THREE.ShaderMaterial({
      uniforms: {
        ...stampUniforms(),
        uMask: { value: this.maskTexture },
        uTexel: { value: new THREE.Vector2(1 / this.cols, 1 / this.rows) },
        uMetersPerTexel: { value: (TILE.halfX * 2) / this.cols },
      },
      vertexShader: quadVertex,
      fragmentShader: surfaceFragment,
      depthTest: false,
      depthWrite: false,
    });
    this.stainMat = new THREE.ShaderMaterial({
      uniforms: stampUniforms(),
      vertexShader: quadVertex,
      fragmentShader: stainFragment,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.surfMat);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    world.uMudTexel.value.set(1 / this.cols, 1 / this.rows);
    this.publish();
  }

  /** Show a new mud mask (a brush stroke, undo, a loaded scene). */
  setMask(mask: MudMask): void {
    (this.maskTexture.image.data as Uint8Array).set(mask);
    this.maskTexture.needsUpdate = true;
  }

  stamp(e: StampEvent): void {
    if (this.pending.length < 512) this.pending.push(e);
  }

  /** One frame of the mud working: apply queued marks, ripple, relax. */
  evolve(renderer: THREE.WebGLRenderer, dt: number): void {
    if (this.dirty) this.clear(renderer);
    if (dt <= 0 && this.pending.length === 0) return;
    const step = Math.min(dt, 1 / 30);
    // a burst of marks is spread over passes of MAX_STAMPS
    let first = true;
    do {
      const batch = this.pending.splice(0, MAX_STAMPS);
      for (const mat of [this.surfMat, this.stainMat]) this.loadStamps(mat, batch, first ? step : 0);
      this.pass(renderer, this.surfMat, this.surf);
      this.pass(renderer, this.stainMat, this.stain);
      first = false;
    } while (this.pending.length > 0);
    this.publish();
  }

  private loadStamps(mat: THREE.ShaderMaterial, batch: readonly StampEvent[], dt: number): void {
    const u = mat.uniforms;
    batch.forEach((e, i) => {
      u.uStampA.value[i].set(e.x, e.z, e.r, e.s);
      u.uStampB.value[i].set(STAMP_KIND[e.stamp], Math.cos(e.heading), Math.sin(e.heading), 0);
    });
    u.uStamps.value = batch.length;
    u.uDt.value = dt;
  }

  private pass(renderer: THREE.WebGLRenderer, mat: THREE.ShaderMaterial, pair: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget]): void {
    mat.uniforms.uPrev.value = pair[0].texture;
    this.quad.material = mat;
    renderer.setRenderTarget(pair[1]);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(null);
    const t = pair[0];
    pair[0] = pair[1];
    pair[1] = t;
  }

  private publish(): void {
    this.world.uMudSurf.value = this.surf[0].texture;
    this.world.uMudStain.value = this.stain[0].texture;
  }

  /** Smooth, settled mud and clean grass (start, and after the context is restored). */
  clear(renderer: THREE.WebGLRenderer): void {
    this.dirty = false;
    const prev = new THREE.Color();
    renderer.getClearColor(prev);
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    for (const t of [...this.surf, ...this.stain]) {
      renderer.setRenderTarget(t);
      renderer.clear(true, false, false);
    }
    renderer.setRenderTarget(null);
    renderer.setClearColor(prev, alpha);
  }

  invalidate(): void {
    this.dirty = true;
    this.maskTexture.needsUpdate = true;
  }

  /** Read the surface back at world points (tests and QA). Slow: a GPU sync per call. */
  read(renderer: THREE.WebGLRenderer, points: readonly { x: number; z: number }[]): { dent: number; wave: number; gloss: number; stain: number }[] {
    const buf = new Uint16Array(4);
    const sbuf = new Uint8Array(4);
    return points.map(({ x, z }) => {
      const u = (x / TILE.halfX + 1) / 2;
      const v = (z / TILE.halfZ + 1) / 2;
      const c = Math.min(this.cols - 1, Math.max(0, Math.floor(u * this.cols)));
      const r = Math.min(this.rows - 1, Math.max(0, Math.floor(v * this.rows)));
      renderer.readRenderTargetPixels(this.surf[0], c, r, 1, 1, buf);
      const sw = this.stain[0].width;
      const sh = this.stain[0].height;
      renderer.readRenderTargetPixels(this.stain[0], Math.min(sw - 1, Math.floor(u * sw)), Math.min(sh - 1, Math.floor(v * sh)), 1, 1, sbuf);
      const h = (i: number) => THREE.DataUtils.fromHalfFloat(buf[i]);
      return { dent: h(0), wave: h(1), gloss: h(3), stain: sbuf[0] / 255 };
    });
  }

  dispose(): void {
    for (const t of [...this.surf, ...this.stain]) t.dispose();
    this.maskTexture.dispose();
    this.surfMat.dispose();
    this.stainMat.dispose();
    this.quad.geometry.dispose();
  }
}
