import { seededRandom } from '../scene/noise';
import { LEG_IDS, type LegId } from './anatomy';

/**
 * How muddy a pig is, and where. The body carries a small latitude/longitude
 * mask around its centre (amount + wetness per texel); each leg carries a
 * mud line (how far up from the trotter it is caked). The shaders read the
 * mask as a texture; the simulation writes it.
 *
 *   - mud facing the ground while a pig lies or rolls in mud builds up there
 *   - walking through mud cakes the legs and spatters the low belly
 *   - wet mud dries over ~45 s (dark and glossy → light, matte, crackled),
 *     then flakes off in bits until the pink shows through
 *   - the stream rinses everything away
 */

export const COAT_W = 48;
export const COAT_H = 24;
/** Seconds for wet mud to dry. */
export const DRY_TIME = 45;
/** Dried mud flakes off over roughly this long (per texel it varies ±50 %). */
export const FLAKE_TIME = 45;

export interface Dir {
  x: number;
  y: number;
  z: number;
}

/** Unit direction (pig rest space) of each texel's centre. */
const DIRS: Dir[] = (() => {
  const out: Dir[] = [];
  for (let j = 0; j < COAT_H; j++) {
    const lat = ((j + 0.5) / COAT_H) * Math.PI - Math.PI / 2;
    for (let i = 0; i < COAT_W; i++) {
      const lon = ((i + 0.5) / COAT_W) * Math.PI * 2 - Math.PI;
      out.push({ x: Math.cos(lat) * Math.cos(lon), y: Math.sin(lat), z: Math.cos(lat) * Math.sin(lon) });
    }
  }
  return out;
})();
/** Area weight of each texel (rows near the poles are small). */
const WEIGHTS = DIRS.map((d) => Math.sqrt(Math.max(0, 1 - d.y * d.y)));
const WEIGHT_SUM = WEIGHTS.reduce((a, b) => a + b, 0);

export function coatDir(k: number): Dir {
  return DIRS[k];
}

export class PigCoat {
  readonly amount = new Float32Array(COAT_W * COAT_H);
  readonly wet = new Float32Array(COAT_W * COAT_H);
  /** Per texel: how fast its dried mud lets go (varies, so it flakes in bits). */
  private readonly flake = new Float32Array(COAT_W * COAT_H);
  readonly legs: Record<LegId, { amount: number; wet: number }> = {
    FL: { amount: 0, wet: 0 },
    FR: { amount: 0, wet: 0 },
    HL: { amount: 0, wet: 0 },
    HR: { amount: 0, wet: 0 },
  };
  /** Bumped whenever the mask changes enough to re-upload. */
  version = 0;
  /** Flakes shed since the last call to takeFlakes() (for little falling bits). */
  private shed = 0;

  constructor(seed: number) {
    const rand = seededRandom(seed * 92821 + 7);
    for (let k = 0; k < this.flake.length; k++) this.flake[k] = (0.5 + rand()) / FLAKE_TIME;
  }

  /**
   * Coat every texel in proportion to `weight(dir)` (0..1): used for the side
   * a pig is lying on. `rate` is amount per second at full weight.
   */
  coatWhere(weight: (d: Dir) => number, rate: number, dt: number): void {
    let changed = false;
    for (let k = 0; k < DIRS.length; k++) {
      const w = weight(DIRS[k]);
      if (w <= 0) continue;
      this.amount[k] = Math.min(1, this.amount[k] + w * rate * dt);
      this.wet[k] = Math.min(1, this.wet[k] + w * 4 * dt);
      changed = true;
    }
    if (changed) this.version++;
  }

  /** A splat: a soft round spot centred on a direction (radians across). */
  spot(dir: Dir, radius: number, amount: number): void {
    const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
    const cosR = Math.cos(radius);
    for (let k = 0; k < DIRS.length; k++) {
      const d = DIRS[k];
      const c = (d.x * dir.x + d.y * dir.y + d.z * dir.z) / len;
      if (c < cosR) continue;
      const f = (c - cosR) / (1 - cosR);
      this.amount[k] = Math.min(1, this.amount[k] + amount * Math.min(1, f * 1.6));
      this.wet[k] = 1;
    }
    this.version++;
  }

  /** Walking in mud cakes the legs up to `line` (0..1 of the leg). */
  cakeLegs(line: number, rate: number, dt: number): void {
    for (const id of LEG_IDS) {
      const leg = this.legs[id];
      if (leg.amount < line) leg.amount = Math.min(line, leg.amount + rate * dt);
      leg.wet = Math.min(1, leg.wet + 3 * dt);
    }
    this.version++;
  }

  /** Running water: everything washes away quickly. */
  rinse(dt: number): void {
    const k = Math.exp(-1.6 * dt);
    for (let i = 0; i < this.amount.length; i++) {
      this.amount[i] *= k;
      if (this.amount[i] < 0.01) this.amount[i] = 0;
    }
    for (const id of LEG_IDS) {
      this.legs[id].amount *= k;
      if (this.legs[id].amount < 0.01) this.legs[id].amount = 0;
    }
    this.version++;
  }

  /** A shake throws off a share of the wet mud (dry mud stays put). */
  shakeOff(share: number): void {
    for (let i = 0; i < this.amount.length; i++) this.amount[i] *= 1 - share * this.wet[i];
    this.version++;
  }

  /** Drying, then flaking. Returns true when anything visibly changed. */
  update(dt: number): boolean {
    let changed = false;
    for (let i = 0; i < this.amount.length; i++) {
      if (this.amount[i] <= 0) {
        this.wet[i] = 0;
        continue;
      }
      if (this.wet[i] > 0) {
        this.wet[i] = Math.max(0, this.wet[i] - dt / DRY_TIME);
        changed = true;
      }
      if (this.wet[i] < 0.12) {
        const before = this.amount[i];
        this.amount[i] = Math.max(0, before - this.flake[i] * dt * (0.4 + before));
        this.shed += before - this.amount[i];
        changed = true;
      }
    }
    for (const id of LEG_IDS) {
      const leg = this.legs[id];
      if (leg.amount <= 0) continue;
      if (leg.wet > 0) leg.wet = Math.max(0, leg.wet - dt / DRY_TIME);
      else leg.amount = Math.max(0, leg.amount - dt / (FLAKE_TIME * 1.2));
      changed = true;
    }
    if (changed) this.version++;
    return changed;
  }

  /** How much mud has flaked off since last asked (in texel-amount units). */
  takeFlakes(): number {
    const s = this.shed;
    this.shed = 0;
    return s;
  }

  /** 0 = clean pink … 1 = mud from snout to tail. */
  muddiness(): number {
    let s = 0;
    for (let k = 0; k < this.amount.length; k++) s += this.amount[k] * WEIGHTS[k];
    let legs = 0;
    for (const id of LEG_IDS) legs += this.legs[id].amount;
    return Math.min(1, 0.85 * (s / WEIGHT_SUM) + 0.15 * (legs / 4));
  }

  /** How wet the mud on it is, weighted by where the mud is (0 when clean). */
  wetness(): number {
    let s = 0;
    let n = 0;
    for (let k = 0; k < this.amount.length; k++) {
      s += this.wet[k] * this.amount[k];
      n += this.amount[k];
    }
    return n > 0 ? s / n : 0;
  }

  /**
   * Restore a saved muddiness level as old, dried mud: thickest low down
   * (legs, belly, flanks), patchy higher up.
   */
  restore(level: number, seed: number): void {
    const rand = seededRandom(seed * 31 + 5);
    const l = Math.min(1, Math.max(0, level));
    for (let k = 0; k < DIRS.length; k++) {
      const low = 0.5 - DIRS[k].y * 0.5;
      this.amount[k] = Math.min(1, Math.max(0, l * (0.55 + 0.9 * low) + (rand() - 0.5) * 0.35 * l));
      this.wet[k] = this.amount[k] > 0 ? 0.25 : 0;
    }
    for (const id of LEG_IDS) this.legs[id] = { amount: Math.min(1, l * 1.6), wet: 0.25 };
    // scale so the restored pig reads back as (about) the saved level
    const m = this.muddiness();
    if (m > 0.001) {
      const f = l / m;
      for (let k = 0; k < this.amount.length; k++) this.amount[k] = Math.min(1, this.amount[k] * f);
    }
    this.version++;
  }

  /** RGBA bytes for the shader: r amount, g wetness. */
  writeTexture(out: Uint8Array): void {
    for (let k = 0; k < this.amount.length; k++) {
      out[k * 4] = Math.round(this.amount[k] * 255);
      out[k * 4 + 1] = Math.round(this.wet[k] * 255);
      out[k * 4 + 2] = 0;
      out[k * 4 + 3] = 255;
    }
  }
}
