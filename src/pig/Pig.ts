import * as THREE from 'three';
import { seededRandom } from '../scene/noise';
import type { WorldUniforms } from '../scene/world';
import { LEG_IDS, lyingCentreHeight, type Anatomy, type LegId } from './anatomy';
import type { Pose } from './behaviors';
import { createCoatTexture, createPigMaterials, createPigUniforms, disposePigMaterials, type PigMaterials, type PigUniforms } from './materials';
import type { PigGeometries } from './pigGeometry';
import type { PigCoat } from './coat';

export const SHADOW_LAYER = 1;

/** The little ways one pig differs from the next (all from its seed; never chosen). */
export interface PigLook {
  earFlop: number;
  earScale: number;
  tailTurns: number;
  snout: number;
}

export function lookFromSeed(seed: number): PigLook {
  const r = seededRandom(seed * 7919 + 13);
  return {
    earFlop: 0.95 + r() * 0.55,
    earScale: 0.9 + r() * 0.25,
    tailTurns: 1.3 + r() * 1.4,
    snout: 0.88 + r() * 0.26,
  };
}

/** A curly corkscrew of a tail: a thin tube along a tightening helix. */
function tailGeometry(turns: number): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const n = 40;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = t * turns * Math.PI * 2;
    const r = 0.028 * (1 - 0.45 * t);
    pts.push(new THREE.Vector3(-t * 0.07 - r * Math.cos(a) + r, r * Math.sin(a) + t * 0.035, t * 0.01));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const geo = new THREE.TubeGeometry(curve, 48, 0.0085, 6, false);
  return geo;
}

interface Spring {
  x: number;
  v: number;
}

const stepSpring = (s: Spring, target: number, k: number, damp: number, dt: number): void => {
  s.v += (k * (target - s.x) - damp * s.v) * dt;
  s.x += s.v * dt;
};

export interface PigFrame {
  x: number;
  y: number;
  z: number;
  heading: number;
  pose: Pose;
  lie: number;
  /** World acceleration (m/s²) for the soft-body springs. */
  ax: number;
  az: number;
  /** 1 when standing on the ground (not carried or falling): legs then reach for it. */
  grounded?: number;
}

/** Share of the ground's slope the body leans into (the legs take up the rest). */
const SLOPE_FOLLOW = 0.7;

/**
 * One pig's look: a rig of groups driven by a pose, the shared mesh of its
 * build, and its own uniforms (coat texture, head matrix, springs).
 */
export class Pig {
  readonly root = new THREE.Group();
  readonly uniforms: PigUniforms;
  readonly materials: PigMaterials;
  readonly look: PigLook;
  readonly proxy: THREE.Mesh;
  private readonly bodyPivot = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly squash = new THREE.Group();
  private readonly squashInner = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly headInner = new THREE.Group();
  private readonly ears: { base: THREE.Group; flop: THREE.Group; sign: number }[] = [];
  private readonly eyes: THREE.Mesh[] = [];
  private readonly tail = new THREE.Group();
  private readonly legs = {} as Record<LegId, THREE.Group>;
  /** Ground height in world space; when set, standing pigs fit their legs to it. */
  ground: ((x: number, z: number) => number) | null = null;
  private readonly legReach: Record<LegId, number> = { FL: 1, FR: 1, HL: 1, HR: 1 };
  private readonly casters: THREE.Mesh[] = [];
  private readonly coatData: Uint8Array;
  private readonly coatTexture: THREE.DataTexture;
  private readonly tailGeo: THREE.BufferGeometry;
  private readonly eyeGeo: THREE.BufferGeometry;
  private coatVersion = -1;
  private coatTimer = 0;
  private readonly belly = { x: { x: 0, v: 0 }, y: { x: 0, v: 0 }, z: { x: 0, v: 0 } };
  private readonly earSpring: Spring = { x: 0, v: 0 };
  private lastSquash = 0;
  private casting = true;
  reduced = false;

  constructor(readonly id: string, seed: number, readonly scale: number, readonly anatomy: Anatomy, geo: PigGeometries, world: WorldUniforms) {
    this.look = lookFromSeed(seed);
    const coat = createCoatTexture();
    this.coatData = coat.data;
    this.coatTexture = coat.texture;
    this.uniforms = createPigUniforms(seed, anatomy, coat.texture);
    this.uniforms.uSnoutScale.value = this.look.snout;
    this.materials = createPigMaterials(world, this.uniforms, anatomy.legBottom);
    const a = anatomy;
    const m = this.materials;
    this.root.name = `pig-${id}`;
    this.root.scale.setScalar(scale);

    this.root.add(this.bodyPivot);
    this.bodyPivot.rotation.order = 'YZX';
    this.bodyPivot.add(this.body);
    this.body.position.y = -a.centreY;

    // squash about the belly, so a flop splats onto the ground
    const squashY = a.centreY - a.radii[1] * 0.8;
    this.squash.position.y = squashY;
    this.squashInner.position.y = -squashY;
    this.body.add(this.squash);
    this.squash.add(this.squashInner);
    this.addMesh(this.squashInner, geo.body, m.skin);

    // the head group carries ears and eyes; the head mesh itself bends in the shader
    this.head.position.set(...a.neckPivot);
    this.head.rotation.order = 'YZX';
    this.headInner.position.set(-a.neckPivot[0], -a.neckPivot[1], -a.neckPivot[2]);
    this.squashInner.add(this.head);
    this.head.add(this.headInner);

    for (const sign of [-1, 1]) {
      const base = new THREE.Group();
      base.position.set(a.ear[0], a.ear[1], a.ear[2] * sign);
      const flop = new THREE.Group();
      base.add(flop);
      const ear = this.addMesh(flop, geo.ear, m.ear);
      ear.rotation.y = Math.PI / 2;
      ear.scale.setScalar(a.earSize * this.look.earScale);
      this.headInner.add(base);
      this.ears.push({ base, flop, sign });
    }

    this.eyeGeo = new THREE.SphereGeometry(a.eyeRadius, 12, 8);
    for (const sign of [-1, 1]) {
      const eye = new THREE.Mesh(this.eyeGeo, m.eye);
      eye.position.set(a.eye[0], a.eye[1], a.eye[2] * sign);
      eye.scale.set(0.8, 1, 1);
      this.headInner.add(eye);
      this.eyes.push(eye);
    }

    this.tailGeo = tailGeometry(this.look.tailTurns);
    this.tail.position.set(...a.tail);
    this.squashInner.add(this.tail);
    this.addMesh(this.tail, this.tailGeo, m.tail);

    LEG_IDS.forEach((id, i) => {
      const hip = a.hips.find((h) => h.id === id)!;
      const g = new THREE.Group();
      g.position.set(hip.x, a.hipY, hip.z);
      g.rotation.order = 'XZY';
      this.addMesh(g, geo.leg, m.legs[i]);
      this.body.add(g);
      this.legs[id] = g;
    });

    this.proxy = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial({ visible: false }));
    this.proxy.scale.set(a.radii[0] + 0.12, a.radii[1] + 0.04, a.radii[2] + 0.03);
    this.proxy.position.set(0.04, a.centreY, 0);
    this.proxy.userData.pigId = id;
    this.body.add(this.proxy);
  }

  private addMesh(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.layers.enable(SHADOW_LAYER);
    // the head bends in the vertex shader, so bounds are a little generous
    mesh.frustumCulled = false;
    this.casters.push(mesh);
    parent.add(mesh);
    return mesh;
  }

  setHighlight(v: number): void {
    this.uniforms.uHighlight.value = v;
  }

  /** 0 → 1 over the ~0.4 s squash-pop when a drawing puffs into a pig. */
  setPop(t: number): void {
    const k = Math.min(1, Math.max(0, t));
    this.uniforms.uPop.value = k;
    let s: number;
    if (this.reduced) s = 0.6 + 0.4 * k;
    else {
      // swell past full size, then settle (an overshooting spring)
      s = 1 - Math.exp(-k * 6) * Math.cos(k * 9.5);
    }
    this.root.scale.setScalar(this.scale * Math.max(0.05, s));
  }

  setFade(f: number): void {
    this.uniforms.uFade.value = f;
    const casting = f < 0.5;
    if (casting !== this.casting) {
      this.casting = casting;
      for (const mesh of this.casters) {
        if (casting) mesh.layers.enable(SHADOW_LAYER);
        else mesh.layers.disable(SHADOW_LAYER);
      }
    }
  }

  /** Copy the simulation's mud into the coat texture (a few times a second is plenty). */
  updateCoat(coat: PigCoat, dt: number, force = false): void {
    this.coatTimer -= dt;
    if (!force && (coat.version === this.coatVersion || this.coatTimer > 0)) return;
    this.coatTimer = 0.1;
    this.coatVersion = coat.version;
    coat.writeTexture(this.coatData);
    this.coatTexture.needsUpdate = true;
    // legs: their own mud lines; ears and tail: what's on the head and rump
    LEG_IDS.forEach((id, i) => this.materials.legUniforms[i].uLeg.value.set(coat.legs[id].amount, coat.legs[id].wet));
    this.uniforms.uEarMud.value.set(Math.min(1, coat.muddiness() * 1.2), coat.wetness());
  }

  applyFrame(f: PigFrame, dt: number): void {
    const p = f.pose;
    const a = this.anatomy;
    this.root.position.set(f.x, f.y, f.z);
    this.root.rotation.y = f.heading;

    // the body's centre rides at standing height, or rests on whatever side is down
    const lying = lyingCentreHeight(a, p.roll) + (1 - Math.cos(p.roll)) * 0.0;
    const tucked = a.radii[1] * 0.98 + 0.01;
    const lowCentre = Math.abs(p.roll) > 0.05 ? Math.max(lying, tucked * Math.cos(p.roll) ** 2) : tucked;
    const centre = a.centreY + (lowCentre - a.centreY) * p.lie + p.bodyY;
    const fit = this.fitGround(f, p);
    this.bodyPivot.position.set(0, centre + fit.lift, 0);
    this.bodyPivot.rotation.set(p.roll + fit.roll, p.wiggle, p.pitch + fit.pitch);

    const sq = p.squash + 0.01 * p.breathe;
    this.squash.scale.set(1 + sq * 0.4, 1 - sq, 1 + sq * 0.5);
    this.uniforms.uBreath.value = p.breathe;

    // head: pitch about z (nose up +), yaw about y, roll about x
    this.head.rotation.set(p.headRoll, p.headYaw, p.headPitch);
    this.head.updateMatrix();
    this.headInner.updateMatrix();
    this.uniforms.uHeadMatrix.value.multiplyMatrices(this.head.matrix, this.headInner.matrix);
    this.uniforms.uSnoutTwitch.value = p.snout;

    // soft-body springs: the belly lags behind changes of speed and bounces with the squash
    const c = Math.cos(f.heading);
    const s = Math.sin(f.heading);
    const fwdAcc = f.ax * c - f.az * s;
    const sideAcc = f.ax * s + f.az * c;
    const dSquash = dt > 0 ? (sq - this.lastSquash) / dt : 0;
    this.lastSquash = sq;
    const k = 140;
    const damp = this.reduced ? 2 * Math.sqrt(k) : 7;
    const gain = this.reduced ? 0.3 : 1;
    const h = Math.min(dt, 1 / 30);
    if (h > 0) {
      stepSpring(this.belly.x, -fwdAcc * 0.0045 * gain, k, damp, h);
      stepSpring(this.belly.z, -sideAcc * 0.0045 * gain, k, damp, h);
      stepSpring(this.belly.y, -dSquash * 0.004 * gain, k, damp, h);
      stepSpring(this.earSpring, (p.squash * 2.2 - fwdAcc * 0.05) * gain, 90, this.reduced ? 19 : 5, h);
    }
    const clampJ = (v: number) => Math.max(-0.03, Math.min(0.03, v));
    this.uniforms.uJiggle.value.set(clampJ(this.belly.x.x), clampJ(this.belly.y.x), clampJ(this.belly.z.x));

    // ears: tilted out, flopping forward by nature, flicking and flapping with the pose
    const flop = this.look.earFlop;
    const bounce = Math.max(-0.4, Math.min(0.4, this.earSpring.x));
    for (const e of this.ears) {
      const flick = e.sign < 0 ? p.earL : p.earR;
      e.base.rotation.set(e.sign * (0.5 + 0.35 * p.earFlap * e.sign + 0.2 * Math.max(0, -flick)), 0, 0);
      e.flop.rotation.set(0, 0, -(flop + 0.35 * bounce - 0.5 * Math.max(0, flick) + 0.2 * Math.max(0, -flick)));
    }

    const lid = 1 - 0.92 * Math.min(1, p.blink);
    for (const eye of this.eyes) eye.scale.set(0.8, Math.max(0.08, lid), 1);

    this.tail.rotation.set(0.4 * Math.sin(p.tailWag * 2.4), p.tailWag, 0.2 + p.tailCurl * 0.5);
    this.tail.scale.set(1, 1 + p.tailCurl * 0.4, 1);

    // legs: swing fore and aft, splay outward when rolling, fold under when lying
    for (const hip of a.hips) {
      const g = this.legs[hip.id];
      const side = hip.z < 0 ? -1 : 1;
      const swing = p[hip.id];
      const fold = p.tuck;
      g.rotation.set(side * p.splay * 0.9, 0, swing + (hip.front ? -1 : 1) * fold * 1.1);
      g.scale.set(1, (1 - 0.35 * fold) * this.legReach[hip.id], 1);
    }
  }

  /**
   * Standing on a slope (the worn path, the stream bank): lean the body part
   * of the way into it and stretch or shorten each leg to meet its own patch
   * of ground, so no trotter hovers or sinks into the grass.
   */
  private fitGround(f: PigFrame, p: Pose): { pitch: number; roll: number; lift: number } {
    const a = this.anatomy;
    const stand = (f.grounded ?? 0) * (1 - p.lie) * Math.max(0, 1 - Math.abs(p.roll) * 3) * (1 - p.tuck);
    for (const id of LEG_IDS) this.legReach[id] = 1;
    if (!this.ground || stand < 0.01) return { pitch: 0, roll: 0, lift: 0 };
    const k = this.scale;
    const c = Math.cos(f.heading);
    const s = Math.sin(f.heading);
    const g0 = this.ground(f.x, f.z);
    // ground under each trotter relative to under the middle, in pig units
    const d = a.hips.map((h) => (this.ground!(f.x + (h.x * c + h.z * s) * k, f.z + (-h.x * s + h.z * c) * k) - g0) / k);
    const front = a.hips.map((h, i) => (h.front ? d[i] : NaN)).filter((v) => !Number.isNaN(v));
    const back = a.hips.map((h, i) => (h.front ? NaN : d[i])).filter((v) => !Number.isNaN(v));
    const right = a.hips.map((h, i) => (h.z > 0 ? d[i] : NaN)).filter((v) => !Number.isNaN(v));
    const left = a.hips.map((h, i) => (h.z > 0 ? NaN : d[i])).filter((v) => !Number.isNaN(v));
    const avg = (v: number[]) => v.reduce((x, y) => x + y, 0) / v.length;
    const span = a.hips[0].x - a.hips[2].x;
    const width = a.hips[1].z - a.hips[0].z;
    const pitch = Math.atan2(avg(front) - avg(back), span) * SLOPE_FOLLOW * stand;
    const roll = -Math.atan2(avg(right) - avg(left), width) * SLOPE_FOLLOW * stand;
    const lift = avg(d) * stand;
    const L = a.legBottom;
    a.hips.forEach((h, i) => {
      // where the tilted body has already put this trotter, and what's left for the leg
      const placed = lift + h.x * Math.sin(pitch) - h.z * Math.sin(roll);
      const err = (d[i] * stand - placed);
      this.legReach[h.id] = Math.max(0.55, Math.min(1.6, (L - err) / L));
    });
    return { pitch, roll, lift };
  }

  /** World-space bounds of the visible pig (for overlays and tests). */
  bounds(target = new THREE.Box3()): THREE.Box3 {
    this.root.updateMatrixWorld(true);
    target.makeEmpty();
    const tmp = new THREE.Box3();
    for (const mesh of this.casters) {
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      tmp.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld);
      target.union(tmp);
    }
    return target;
  }

  dispose(): void {
    disposePigMaterials(this.materials);
    this.coatTexture.dispose();
    this.tailGeo.dispose();
    this.eyeGeo.dispose();
    this.proxy.geometry.dispose();
    (this.proxy.material as THREE.Material).dispose();
    this.root.removeFromParent();
  }
}
