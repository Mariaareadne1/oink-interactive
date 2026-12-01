import { seededRandom } from '../scene/noise';
import { anatomyFor, BUILDS, buildIndexFor, isPigletSize, PIG_SCALE, type Anatomy } from './anatomy';
import { ROLL, SHAKE_DURATION, rollAngle, type Action } from './behaviors';
import { PigCoat, type Dir } from './coat';

/**
 * One pig's mind and body in the simulation: where it is, what it is doing,
 * how long it has been doing it, and how muddy it is. The Herd steps every
 * brain at a fixed 60 Hz with seeded randomness, so the same inputs always
 * play out the same way.
 */

/** Trotting speed, pig units per second (× scale for m/s). */
export const TROT_SPEED = 0.46;
/** Distance covered per gait cycle, pig units. */
export const STRIDE_LENGTH = 0.36;
export const MAX_PIGLETS = 4;
/** How close (m) a small drawing must be to a grown pig to become her piglet. */
export const PIGLET_RANGE = 4.5;
/** An orphan piglet attaches to a grown pig that passes this close (m). */
export const ATTACH_RANGE = 2.4;
export const POP_TIME = 0.45;
export const HOLD_LIFT = 0.55;

export interface PigSpec {
  id: string;
  seed: number;
  size: number;
  x: number;
  z: number;
  heading: number;
  motherId?: string | null;
  mud?: number;
}

export class Brain {
  readonly id: string;
  readonly seed: number;
  readonly size: number;
  readonly scale: number;
  readonly piglet: boolean;
  readonly anatomy: Anatomy;
  readonly build: number;
  readonly coat: PigCoat;
  readonly rng: () => number;
  x: number;
  z: number;
  heading: number;
  speed = 0;
  gait = 0;
  action: Action = 'idle';
  /** Seconds into the current action. */
  t = 0;
  /** How long the current action runs (autonomous actions end on their own). */
  dur = 3;
  target: [number, number] | null = null;
  /** +1 / -1: which side a roll or nap flops to. */
  side = 1;
  /** Rolling in mud (a wallow) rather than on grass. */
  muddyRoll = false;
  /** A user asked for this action: no autonomous decisions until it ends. */
  commanded = false;
  motherId: string | null;
  /** Lift above the ground while carried or falling (m). */
  lift = 0;
  vy = 0;
  /** Seconds since touching down after a drop (< 0 while falling). */
  landed = -1;
  held = false;
  leaving = false;
  /** 0..1 fading out at the tile's edge. */
  fade = 0;
  age = 0;
  /** In the stream right now / was muddy when it went in. */
  inWater = false;
  rinsed = false;
  /** Depth of mud underfoot (0..1). */
  mudDepth = 0;
  wallowCooldown = 0;
  /** Seconds until this pig next says something. */
  voiceIn: number;
  /** Pending copy of mum's action (piglets). */
  copy: { action: Action; at: number; side: number; muddy: boolean } | null = null;
  attachCheck = 0;
  /** Tracks the previous gait value to detect footfalls. */
  lastGait = 0;
  /** Footfall counter (deterministic per-step effects). */
  steps = 0;
  /** Flaked-off mud waiting to fall as visible bits. */
  flakeAcc = 0;

  constructor(spec: PigSpec) {
    this.id = spec.id;
    this.seed = spec.seed;
    this.size = spec.size;
    this.scale = PIG_SCALE * spec.size;
    this.piglet = isPigletSize(spec.size);
    this.build = buildIndexFor(spec.size);
    this.anatomy = anatomyFor(BUILDS[this.build]);
    this.coat = new PigCoat(spec.seed);
    this.rng = seededRandom(spec.seed * 2654435761 + 97);
    this.x = spec.x;
    this.z = spec.z;
    this.heading = spec.heading;
    this.motherId = spec.motherId ?? null;
    if (spec.mud && spec.mud > 0.001) this.coat.restore(spec.mud, spec.seed);
    this.voiceIn = 2 + this.rng() * 8;
    this.side = this.rng() < 0.5 ? -1 : 1;
    this.dur = 1.5 + this.rng() * 3;
  }

  /** Body footprint radius (m), for keeping a polite distance. */
  get radius(): number {
    return (this.anatomy.radii[2] + 0.07) * this.scale;
  }

  /** Nose-to-tail half length (m). */
  get halfLength(): number {
    return (this.anatomy.radii[0] + 0.12) * this.scale;
  }

  get forward(): [number, number] {
    return [Math.cos(this.heading), -Math.sin(this.heading)];
  }

  /** Walking pace relative to a full trot. */
  get stride(): number {
    return this.speed / (TROT_SPEED * this.scale);
  }

  get busy(): boolean {
    return this.held || this.action === 'drop' || this.leaving || this.age < POP_TIME;
  }

  start(action: Action, dur: number, opts: { commanded?: boolean; side?: number; muddy?: boolean } = {}): void {
    this.action = action;
    this.t = 0;
    this.dur = dur;
    this.commanded = opts.commanded ?? false;
    if (opts.side !== undefined) this.side = opts.side;
    if (opts.muddy !== undefined) this.muddyRoll = opts.muddy;
    if (action !== 'wander' && action !== 'leave') this.target = null;
  }

  /** The body's roll right now (the simulation's own copy of the pose's roll). */
  currentRoll(reduced: boolean): number {
    if (this.action === 'roll') return rollAngle(this.t, this.side, reduced);
    if (this.action === 'nap') return this.side * 0.45 * Math.min(1, Math.max(0, (this.t - 0.5) / 0.9));
    return 0;
  }

  /** How far it is lying down (0 standing … 1 belly or side on the ground). */
  lying(): number {
    if (this.action === 'nap') return Math.min(1, this.t / 0.9);
    if (this.action === 'roll') return this.t < ROLL.flop ? this.t / ROLL.flop : this.t < ROLL.upEnd ? 1 : 0;
    return 0;
  }

  /** Coat whatever faces the ground while lying in mud. */
  soakLying(rate: number, dt: number, reduced: boolean): void {
    const roll = this.currentRoll(reduced);
    const c = Math.cos(roll);
    const s = Math.sin(roll);
    this.coat.coatWhere((d: Dir) => {
      // world-up component of the texel's direction after the body's roll about its long axis
      const y = d.y * c - d.z * s;
      return Math.min(1, Math.max(0, (-y - 0.2) / 0.55));
    }, rate, dt);
  }

  /** Convert a world-space offset from the body centre into the pig's own frame. */
  toLocal(dx: number, dy: number, dz: number): Dir {
    const [fx, fz] = this.forward;
    // right (+z local) is (sin h, cos h) in world xz
    const rx = Math.sin(this.heading);
    const rz = Math.cos(this.heading);
    return { x: dx * fx + dz * fz, y: dy, z: dx * rx + dz * rz };
  }

  static readonly SHAKE = SHAKE_DURATION;
}
