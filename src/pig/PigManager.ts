import * as THREE from 'three';
import { findPatches, mudAt, type MudMask, type MudPatch } from '../mud/mask';
import { isStream, terrainHeight } from '../scene/terrainHeight';
import { MAX_SNOUTS, MAX_WADERS, type WorldUniforms } from '../scene/world';
import type { PigRecord } from '../state/document';
import { blendPose, evaluate, type Action, type Pose } from './behaviors';
import { POP_TIME, type Brain, type PigSpec } from './brain';
import type { HerdEvent, SoundEvent, StampEvent } from './events';
import { loadBuild, readyBuild } from './geometryCache';
import { Herd } from './herd';
import { Pig, SHADOW_LAYER } from './Pig';
import { MAX_SPLATS } from './splats';

/**
 * The bridge between the scene document, the herd simulation and the pigs
 * you see. The document says who exists (and where they were put); the herd
 * moves them; this draws them, flies their splats, flakes their dried mud,
 * and hands sounds and marks in the mud to whoever listens.
 */

const BLEND_TIME = 0.28;
const MAX_FLAKES = 240;

interface ViewState {
  pig: Pig | null;
  loading: boolean;
  action: Action;
  from: Pose | null;
  blend: number;
  last: Pose | null;
  vx: number;
  vz: number;
  px: number;
  pz: number;
}

interface Flake {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  spin: number;
}

export interface MudSource {
  mask(): MudMask;
  patches(): readonly MudPatch[];
}

export class PigManager {
  readonly group = new THREE.Group();
  readonly herd: Herd;
  private readonly views = new Map<string, ViewState>();
  private readonly records = new Map<string, PigRecord>();
  private readonly splatMesh: THREE.InstancedMesh;
  private readonly flakeMesh: THREE.InstancedMesh;
  private readonly flakes: Flake[] = [];
  private readonly raycaster = new THREE.Raycaster();
  private readonly tmp = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();
  private selected: string | null = null;
  private hovered: string | null = null;
  /** Called with sounds the herd makes. */
  onSound: (e: SoundEvent) => void = () => {};
  /** Called with marks for the mud surface. */
  onStamp: (e: StampEvent) => void = () => {};
  /** A pig finished trotting off the tile. */
  onGone: (id: string) => void = () => {};
  /** Screen height of the meadow (CSS px), for sizing overlays. */
  viewportHeight = 800;

  constructor(private readonly world: WorldUniforms, private readonly camera: THREE.Camera, mud: MudSource, reduced = false) {
    this.group.name = 'pigs';
    this.herd = new Herd({
      height: terrainHeight,
      mud: (x, z) => mudAt(mud.mask(), x, z),
      isWater: isStream,
      patches: () => mud.patches(),
    });
    this.herd.reduced = reduced;

    const splatMat = new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `
        varying vec3 vColor;
        varying vec3 vN;
        void main() {
          vColor = instanceColor;
          vN = normalize(normalMatrix * mat3(instanceMatrix) * normal);
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying vec3 vN;
        void main() {
          float l = 0.75 + 0.35 * max(0.0, dot(normalize(vN), normalize(vec3(-0.4, 0.8, 0.5))));
          float glint = smoothstep(0.86, 0.93, dot(normalize(vN), normalize(vec3(-0.3, 0.7, 0.65))));
          gl_FragColor = vec4(mix(vColor * l, vec3(0.95, 0.9, 0.82), glint * 0.7), 1.0);
        }`,
    });
    this.splatMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), splatMat, MAX_SPLATS);
    this.splatMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SPLATS * 3), 3);
    this.splatMesh.count = 0;
    this.splatMesh.frustumCulled = false;
    this.group.add(this.splatMesh);

    this.flakeMesh = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(1, 0), splatMat, MAX_FLAKES);
    this.flakeMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_FLAKES * 3), 3);
    this.flakeMesh.count = 0;
    this.flakeMesh.frustumCulled = false;
    this.group.add(this.flakeMesh);
  }

  get reduced(): boolean {
    return this.herd.reduced;
  }

  // --- document sync ------------------------------------------------------------------------

  /**
   * Make the herd match the document. New records become pigs; records that
   * changed position (a drag, an undo) move their pig; pigs missing from the
   * document vanish — unless they are trotting off, which they finish.
   */
  sync(pigs: readonly PigRecord[]): void {
    const ids = new Set(pigs.map((p) => p.id));
    for (const id of [...this.herd.brains.keys()]) {
      const b = this.herd.brains.get(id)!;
      if (!ids.has(id) && !b.leaving) this.drop(id);
    }
    for (const rec of pigs) {
      const prev = this.records.get(rec.id);
      const b = this.herd.brains.get(rec.id);
      if (!b) {
        this.spawn(rec, !prev);
      } else if (b.leaving) {
        this.herd.add(toSpec(rec));
      } else if (prev && prev !== rec) {
        if (prev.x !== rec.x || prev.z !== rec.z) this.herd.place(rec.id, rec.x, rec.z);
        if ((prev.motherId ?? null) !== (rec.motherId ?? null)) b.motherId = rec.motherId ?? null;
      }
      this.records.set(rec.id, rec);
    }
    for (const id of [...this.records.keys()]) if (!ids.has(id)) this.records.delete(id);
  }

  /** Clear everything at once (load, clear the meadow). */
  reset(pigs: readonly PigRecord[]): void {
    for (const id of [...this.views.keys()]) this.drop(id);
    this.records.clear();
    this.herd.splats.list.length = 0;
    this.flakes.length = 0;
    this.sync(pigs);
    // freshly loaded pigs are simply there, no pop
    for (const b of this.herd.brains.values()) b.age = POP_TIME;
  }

  private spawn(rec: PigRecord, fresh: boolean): void {
    const b = this.herd.add(toSpec(rec));
    if (!fresh) b.age = POP_TIME;
    else this.herd.sound(b, b.piglet ? 'squeal' : 'oink', 0.9);
    const state: ViewState = { pig: null, loading: false, action: b.action, from: null, blend: 1, last: null, vx: 0, vz: 0, px: b.x, pz: b.z };
    this.views.set(rec.id, state);
    this.ensureView(b, state);
  }

  private ensureView(b: Brain, state: ViewState): void {
    if (state.pig || state.loading) return;
    const geo = readyBuild(b.build);
    if (geo) {
      this.makeView(b, state);
      return;
    }
    state.loading = true;
    void loadBuild(b.build)
      .then(() => {
        state.loading = false;
        if (this.views.get(b.id) === state) this.makeView(b, state);
      })
      .catch((err: unknown) => {
        state.loading = false;
        console.error('Could not build a pig', err);
      });
  }

  private makeView(b: Brain, state: ViewState): void {
    const geo = readyBuild(b.build);
    if (!geo) return;
    const pig = new Pig(b.id, b.seed, b.scale, b.anatomy, geo, this.world);
    pig.ground = terrainHeight;
    pig.reduced = this.herd.reduced;
    pig.updateCoat(b.coat, 0, true);
    state.pig = pig;
    this.group.add(pig.root);
  }

  private drop(id: string): void {
    this.herd.delete(id);
    const v = this.views.get(id);
    v?.pig?.dispose();
    this.views.delete(id);
  }

  /** Remove (trot off the edge, then gone). */
  leave(id: string): void {
    this.herd.leave(id);
  }

  // --- interaction -----------------------------------------------------------------------------

  pick(ndc: THREE.Vector2): string | null {
    this.raycaster.setFromCamera(ndc, this.camera);
    const proxies: THREE.Object3D[] = [];
    for (const v of this.views.values()) if (v.pig) proxies.push(v.pig.proxy);
    this.group.updateMatrixWorld(true);
    const hit = this.raycaster.intersectObjects(proxies, false)[0];
    const id = hit?.object.userData.pigId as string | undefined;
    if (!id) return null;
    const b = this.herd.brains.get(id);
    return b && !b.leaving ? id : null;
  }

  setSelected(id: string | null): void {
    this.selected = id;
  }

  setHovered(id: string | null): void {
    this.hovered = id;
  }

  brain(id: string): Brain | undefined {
    return this.herd.brains.get(id);
  }

  view(id: string): Pig | null {
    return this.views.get(id)?.pig ?? null;
  }

  /** Where every pig really is right now (for saving). */
  snapshot(): Map<string, { x: number; z: number; heading: number; mud: number }> {
    const out = new Map<string, { x: number; z: number; heading: number; mud: number }>();
    for (const b of this.herd.brains.values()) {
      if (b.leaving) continue;
      out.set(b.id, { x: b.x, z: b.z, heading: b.heading, mud: b.coat.muddiness() });
    }
    return out;
  }

  /** Napping pigs' heads, for the floating z's. */
  sleepers(): { id: string; x: number; y: number; z: number; scale: number; t: number }[] {
    const out: { id: string; x: number; y: number; z: number; scale: number; t: number }[] = [];
    for (const b of this.herd.brains.values()) {
      if (b.action !== 'nap' || b.t < 1.6) continue;
      const [fx, fz] = b.forward;
      const hx = b.anatomy.headCentre[0] * b.scale * 0.8;
      out.push({ id: b.id, x: b.x + fx * hx, y: terrainHeight(b.x, b.z) + b.anatomy.centreY * b.scale * 1.1, z: b.z + fz * hx, scale: b.scale, t: b.t });
    }
    return out;
  }

  // --- the frame -----------------------------------------------------------------------------

  update(dt: number): void {
    if (dt > 0) this.herd.advance(dt);
    this.handle(this.herd.takeEvents());
    for (const [id, state] of this.views) {
      const b = this.herd.brains.get(id);
      if (!b) continue;
      this.ensureView(b, state);
      this.pose(b, state, dt);
    }
    this.updateSplats();
    this.updateFlakes(dt);
    this.updateGrassAndWater();
  }

  private handle(events: HerdEvent[]): void {
    for (const e of events) {
      if (e.type === 'sound') this.onSound(e);
      else if (e.type === 'stamp') this.onStamp(e);
      else if (e.type === 'flakes') this.spawnFlakes(e.x, e.y, e.z, e.count);
      else if (e.type === 'gone') {
        const v = this.views.get(e.id);
        v?.pig?.dispose();
        this.views.delete(e.id);
        this.records.delete(e.id);
        this.onGone(e.id);
      }
    }
  }

  private pose(b: Brain, state: ViewState, dt: number): void {
    const pig = state.pig;
    if (b.action !== state.action) {
      // crossfade from wherever the body was into the new action
      state.from = state.last;
      state.blend = 0;
      state.action = b.action;
    }
    const ctx = {
      t: b.action === 'idle' ? this.herd.time + b.seed : b.t,
      seed: b.seed,
      stride: b.stride,
      gait: b.gait,
      side: b.side,
      muddy: b.muddyRoll,
      reduced: this.herd.reduced,
      landed: b.landed,
    };
    let pose = evaluate(b.action, ctx);
    if (state.from && state.blend < 1) {
      state.blend = Math.min(1, state.blend + dt / BLEND_TIME);
      const k = state.blend * state.blend * (3 - 2 * state.blend);
      pose = blendPose(state.from, pose, k);
    }
    state.last = pose;

    // acceleration for the springs, from how the velocity changed this frame
    let ax = 0;
    let az = 0;
    if (dt > 0) {
      const vx = (b.x - state.px) / dt;
      const vz = (b.z - state.pz) / dt;
      ax = (vx - state.vx) / dt;
      az = (vz - state.vz) / dt;
      state.vx = vx;
      state.vz = vz;
    }
    state.px = b.x;
    state.pz = b.z;
    if (!pig) return;

    // sink a little into deep mud
    const sink = b.lift > 0.01 ? 0 : 0.05 * b.scale * Math.max(0, b.mudDepth - 0.45);
    const y = terrainHeight(b.x, b.z) + b.lift - sink;
    pig.applyFrame({ x: b.x, y, z: b.z, heading: b.heading, pose, lie: pose.lie, ax: clampAcc(ax), az: clampAcc(az), grounded: b.lift > 0.01 || b.held ? 0 : 1 }, dt);
    pig.setPop(b.age / POP_TIME);
    pig.setFade(b.fade);
    pig.setHighlight(b.id === this.selected ? 1 : b.id === this.hovered ? 0.5 : 0);
    pig.updateCoat(b.coat, dt);
  }

  private updateSplats(): void {
    const list = this.herd.splats.list;
    const n = Math.min(list.length, MAX_SPLATS);
    for (let i = 0; i < n; i++) {
      const s = list[i];
      this.tmp.position.set(s.x, s.y, s.z);
      // stretched a little along the flight
      const sp = Math.hypot(s.vx, s.vy, s.vz);
      this.tmp.scale.set(s.r, s.r, s.r * (1 + Math.min(1, sp * 0.08)));
      this.tmp.lookAt(s.x + s.vx, s.y + s.vy, s.z + s.vz);
      this.tmp.updateMatrix();
      this.splatMesh.setMatrixAt(i, this.tmp.matrix);
      if (s.kind === 0) this.tmpColor.setRGB(0.09, 0.045, 0.022);
      else this.tmpColor.setRGB(0.7, 0.85, 0.95);
      this.splatMesh.setColorAt(i, this.tmpColor);
    }
    this.splatMesh.count = n;
    this.splatMesh.instanceMatrix.needsUpdate = true;
    if (this.splatMesh.instanceColor) this.splatMesh.instanceColor.needsUpdate = true;
  }

  private spawnFlakes(x: number, y: number, z: number, count: number): void {
    for (let i = 0; i < count; i++) {
      if (this.flakes.length >= MAX_FLAKES) this.flakes.shift();
      const a = Math.random() * Math.PI * 2;
      this.flakes.push({
        x: x + Math.cos(a) * 0.3,
        y: y + Math.random() * 0.2,
        z: z + Math.sin(a) * 0.3,
        vx: Math.cos(a) * 0.4,
        vy: 0.3 + Math.random() * 0.5,
        vz: Math.sin(a) * 0.4,
        age: 0,
        spin: Math.random() * 6,
      });
    }
  }

  private updateFlakes(dt: number): void {
    for (let i = this.flakes.length - 1; i >= 0; i--) {
      const f = this.flakes[i];
      f.age += dt;
      f.vy -= 9.8 * dt;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.z += f.vz * dt;
      const g = terrainHeight(f.x, f.z);
      if (f.y < g) {
        f.y = g;
        f.vx = f.vz = f.vy = 0;
      }
      if (f.age > 2.2) this.flakes.splice(i, 1);
    }
    const n = this.flakes.length;
    for (let i = 0; i < n; i++) {
      const f = this.flakes[i];
      const s = 0.022 * (1 - Math.max(0, f.age - 1.4) / 0.8);
      this.tmp.position.set(f.x, f.y + s * 0.5, f.z);
      this.tmp.rotation.set(f.spin * f.age, f.spin, 0);
      this.tmp.scale.set(s, s * 0.45, s);
      this.tmp.updateMatrix();
      this.flakeMesh.setMatrixAt(i, this.tmp.matrix);
      this.tmpColor.setRGB(0.4, 0.27, 0.18);
      this.flakeMesh.setColorAt(i, this.tmpColor);
    }
    this.flakeMesh.count = n;
    this.flakeMesh.instanceMatrix.needsUpdate = true;
    if (this.flakeMesh.instanceColor) this.flakeMesh.instanceColor.needsUpdate = true;
  }

  /** Snouts parting the grass, and rings round pigs paddling in the stream. */
  private updateGrassAndWater(): void {
    const snouts = this.world.uSnouts.value;
    const waders = this.world.uWaders.value;
    let s = 0;
    let w = 0;
    for (const b of this.herd.brains.values()) {
      if (b.action === 'graze' && s < MAX_SNOUTS) {
        const [fx, fz] = b.forward;
        const reach = (b.anatomy.snoutCentre[0] + 0.02) * b.scale;
        const turn = Math.sin(b.t * 1.4 + b.seed) * 0.32;
        const hx = Math.cos(turn) * fx - Math.sin(turn) * -fz;
        const hz = Math.cos(turn) * fz + Math.sin(turn) * -fx;
        snouts[s++].set(b.x + hx * reach, b.z + hz * reach, Math.min(1, b.t / 0.6), 0.35 * b.scale);
      }
      if (b.inWater && w < MAX_WADERS) waders[w++].set(b.x, b.z, b.radius, Math.min(1, 0.4 + b.speed));
    }
    for (; s < MAX_SNOUTS; s++) snouts[s].set(0, 0, 0, 1);
    for (; w < MAX_WADERS; w++) waders[w].set(0, 0, 0, 0);
  }

  get count(): number {
    return this.herd.brains.size;
  }

  dispose(): void {
    for (const v of this.views.values()) v.pig?.dispose();
    this.views.clear();
    this.splatMesh.geometry.dispose();
    this.flakeMesh.geometry.dispose();
    (this.splatMesh.material as THREE.Material).dispose();
  }
}

export { SHADOW_LAYER };

function toSpec(r: PigRecord): PigSpec {
  return { id: r.id, seed: r.seed, size: r.size, x: r.x, z: r.z, heading: r.heading, motherId: r.motherId ?? null, mud: r.mud };
}

function clampAcc(a: number): number {
  return Math.max(-30, Math.min(30, a));
}

/** Cached patches for a mask (recomputed only when the mask object changes). */
export function patchCache(): (mask: MudMask) => readonly MudPatch[] {
  let last: MudMask | null = null;
  let patches: MudPatch[] = [];
  return (mask) => {
    if (mask !== last) {
      last = mask;
      patches = findPatches(mask);
    }
    return patches;
  };
}
