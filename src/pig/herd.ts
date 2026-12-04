import { edgeDistance, MEADOW_BOUNDS, streamX, TILE } from '../scene/terrainHeight';
import { isUnderBale, pushOutOfBales } from '../scene/farmLayout';
import type { MudPatch } from '../mud/mask';
import { ROLL } from './behaviors';
import type { Action } from './behaviors';
import { Brain, ATTACH_RANGE, HOLD_LIFT, MAX_PIGLETS, POP_TIME, STRIDE_LENGTH, TROT_SPEED, type PigSpec } from './brain';
import type { HerdEvent, SoundKind, StampKind } from './events';
import { land, Splats, type Splat, type SplatKind, type SplatTarget } from './splats';

/**
 * The herd's fixed-step simulation. Everything a pig decides and does —
 * wandering off to mud, wallowing, following mum, rinsing in the stream,
 * mud drying and flaking — happens here at exactly 60 Hz with seeded
 * randomness, so a recording or a test replays identically. The view reads
 * the brains; sounds and marks in the mud come out as events.
 */

export const STEP = 1 / 60;
const MAX_STEPS_PER_FRAME = 8;
const TURN_RATE = 2.6;
const COPYABLE: Action[] = ['roll', 'graze', 'nap', 'shake'];

export interface HerdWorld {
  height(x: number, z: number): number;
  /** Mud depth 0..1 at a point. */
  mud(x: number, z: number): number;
  isWater(x: number, z: number): boolean;
  patches(): readonly MudPatch[];
}

export const ACTION_TIMES: Record<'graze' | 'nap' | 'idle', [number, number]> = {
  graze: [6, 12],
  nap: [14, 24],
  idle: [2, 5],
};

export class Herd {
  readonly brains = new Map<string, Brain>();
  readonly splats = new Splats();
  events: HerdEvent[] = [];
  time = 0;
  reduced = false;
  private acc = 0;

  constructor(private readonly world: HerdWorld) {}

  // --- membership ---------------------------------------------------------------

  add(spec: PigSpec): Brain {
    const existing = this.brains.get(spec.id);
    if (existing) {
      // undo brought back a pig that was trotting off: it turns round and stays
      existing.leaving = false;
      existing.fade = 0;
      existing.start('idle', 2);
      return existing;
    }
    const b = new Brain(spec);
    if (b.motherId && !this.canMother(b.motherId)) b.motherId = null;
    this.brains.set(spec.id, b);
    return b;
  }

  /** Remove at once (clear, load). */
  delete(id: string): void {
    this.brains.delete(id);
    for (const b of this.brains.values()) if (b.motherId === id) b.motherId = null;
  }

  /** Trot off the nearest edge of the tile and fade away. */
  leave(id: string): void {
    const b = this.brains.get(id);
    if (!b || b.leaving) return;
    b.held = false;
    b.lift = 0;
    b.leaving = true;
    b.motherId = null;
    for (const o of this.brains.values()) if (o.motherId === id) o.motherId = null;
    b.target = this.edgeTarget(b);
    b.start('leave', 30);
  }

  private canMother(id: string): boolean {
    const m = this.brains.get(id);
    return !!m && !m.piglet && !m.leaving && this.pigletsOf(id).length < MAX_PIGLETS;
  }

  pigletsOf(id: string): Brain[] {
    return [...this.brains.values()].filter((b) => b.motherId === id);
  }

  /** The grown pig nearest (x, z) within `range` that has room for another piglet. */
  motherNear(x: number, z: number, range: number): Brain | null {
    let best: Brain | null = null;
    let bestD = range;
    for (const b of this.brains.values()) {
      if (b.piglet || b.leaving || this.pigletsOf(b.id).length >= MAX_PIGLETS) continue;
      const d = Math.hypot(b.x - x, b.z - z);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    return best;
  }

  // --- commands --------------------------------------------------------------------

  /** A user-requested action. Returns false when the pig can't right now. */
  command(id: string, action: 'roll' | 'graze' | 'wander' | 'nap'): boolean {
    const b = this.brains.get(id);
    if (!b || b.leaving || b.held) return false;
    if (action === 'roll') this.startRoll(b, true);
    else if (action === 'graze') this.startAction(b, 'graze', 10 + b.rng() * 4, true);
    else if (action === 'nap') this.startAction(b, 'nap', 16 + b.rng() * 6, true);
    else {
      b.target = this.wanderTarget(b, 0.7);
      b.start('wander', 18, { commanded: true });
    }
    return true;
  }

  place(id: string, x: number, z: number): void {
    const b = this.brains.get(id);
    if (!b) return;
    b.x = x;
    b.z = z;
  }

  hold(id: string, held: boolean): void {
    const b = this.brains.get(id);
    if (!b || b.leaving) return;
    if (held) {
      b.held = true;
      b.target = null;
      b.start('held', 1e9);
      this.sound(b, b.piglet ? 'squeal' : 'oink', 1);
    } else if (b.held) {
      b.held = false;
      b.vy = 0;
      b.landed = -1;
      b.start('drop', 1e9);
    }
  }

  // --- stepping ---------------------------------------------------------------------

  /** Advance by real time in fixed steps. */
  advance(dt: number): void {
    this.acc = Math.min(this.acc + dt, STEP * MAX_STEPS_PER_FRAME);
    while (this.acc >= STEP - 1e-9) {
      this.acc -= STEP;
      this.step();
    }
  }

  step(): void {
    const dt = STEP;
    this.time += dt;
    for (const b of this.brains.values()) this.stepBrain(b, dt);
    // pigs keep a polite distance even when standing still
    this.separate(dt);
    this.splats.step(dt, this.world, this.splatTargets(), this.events);
    for (const b of [...this.brains.values()]) {
      if (b.fade >= 1) {
        this.brains.delete(b.id);
        this.events.push({ type: 'gone', id: b.id });
      }
    }
  }

  takeEvents(): HerdEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  private stepBrain(b: Brain, dt: number): void {
    b.age += dt;
    b.t += dt;
    b.wallowCooldown = Math.max(0, b.wallowCooldown - dt);
    const prevGait = b.gait;

    if (b.held) {
      b.lift += (HOLD_LIFT * Math.min(1.2, b.scale / 2) - b.lift) * Math.min(1, dt * 10);
      b.speed = 0;
      this.dryAndFlake(b, dt);
      return;
    }

    if (b.action === 'drop') this.fall(b, dt);
    else if (b.action === 'wander' || b.action === 'leave') this.walk(b, dt);
    else b.speed = Math.max(0, b.speed - dt * 3 * b.scale);

    if (b.action === 'roll') this.rolling(b, dt);
    this.followMum(b);

    // ground under the trotters
    b.mudDepth = this.world.mud(b.x, b.z);
    const wasInWater = b.inWater;
    b.inWater = this.world.isWater(b.x, b.z);
    this.wetAndMuddy(b, dt, wasInWater);

    // the gait advances with distance; footfalls on the quarter beats
    b.gait += (b.speed / (STRIDE_LENGTH * b.scale)) * dt * (b.piglet ? 1.35 : 1);
    this.footfalls(b, prevGait);
    this.voice(b, dt);
    this.dryAndFlake(b, dt);

    if (b.leaving) {
      if (edgeDistance(b.x, b.z) < 1.0 || b.t > 25) b.fade = Math.min(1, b.fade + dt / 0.9);
      return;
    }
    if (b.age < POP_TIME) return;
    if (b.action !== 'drop' && b.t >= b.dur) this.finish(b);
  }

  /** The current action ran its course: choose what's next. */
  private finish(b: Brain): void {
    const was = b.action;
    if (was === 'nap') this.sound(b, 'snort', 0.6);
    if (was === 'wander' && b.mudDepth > 0.45 && b.wallowCooldown === 0 && b.rng() < 0.8) {
      this.startRoll(b, false);
      return;
    }
    if (b.motherId) {
      b.start('idle', 0.5 + b.rng());
      return;
    }
    this.decide(b);
  }

  private decide(b: Brain): void {
    const r = b.rng();
    const muddiness = b.coat.muddiness();
    if (b.mudDepth > 0.45 && b.wallowCooldown === 0 && r < 0.7) {
      this.startRoll(b, false);
      return;
    }
    const mud = this.nearestMud(b, 9);
    if (mud && b.wallowCooldown === 0 && muddiness < 0.55 && r < 0.6) {
      b.target = mud;
      b.start('wander', 20);
      return;
    }
    // muddy pigs sometimes go for a paddle in the stream
    if (muddiness > 0.35 && Math.abs(b.x - streamX(b.z)) < 8 && r < 0.3) {
      b.target = this.acrossStream(b);
      b.start('wander', 20);
      return;
    }
    const q = b.rng();
    if (q < 0.34) this.startAction(b, 'graze', rand(b, ACTION_TIMES.graze));
    else if (q < 0.64) {
      b.target = this.wanderTarget(b, 0.4);
      b.start('wander', 16);
    } else if (q < 0.9) b.start('idle', rand(b, ACTION_TIMES.idle));
    else if (q < 0.96) this.startAction(b, 'nap', rand(b, ACTION_TIMES.nap));
    else this.startRoll(b, false);
  }

  private startAction(b: Brain, action: Action, dur: number, commanded = false): void {
    b.start(action, dur, { commanded, side: b.rng() < 0.5 ? -1 : 1 });
    if (action === 'nap') this.sound(b, 'sigh', 0.8);
    if (action === 'graze') this.sound(b, 'snuffle', 0.7);
    this.tellPiglets(b);
  }

  private startRoll(b: Brain, commanded: boolean): void {
    const muddy = b.mudDepth > 0.45;
    b.start('roll', ROLL.duration, { commanded, side: b.rng() < 0.5 ? -1 : 1, muddy });
    if (muddy) b.wallowCooldown = 25 + b.rng() * 20;
    this.tellPiglets(b);
  }

  /** Mum is doing something: her piglets do it too, a beat later each. */
  private tellPiglets(mum: Brain): void {
    if (!COPYABLE.includes(mum.action)) return;
    this.pigletsOf(mum.id).forEach((p, i) => {
      p.copy = { action: mum.action, at: this.time + 0.4 + 0.3 * i, side: mum.side, muddy: mum.muddyRoll };
    });
  }

  // --- piglets ---------------------------------------------------------------------------

  private followMum(b: Brain): void {
    if (!b.piglet || b.busy) return;
    if (b.motherId) {
      const mum = this.brains.get(b.motherId);
      if (!mum || mum.leaving) b.motherId = null;
    }
    if (!b.motherId) {
      // an orphan attaches itself to the first grown pig that comes close
      b.attachCheck -= STEP;
      if (b.attachCheck <= 0) {
        b.attachCheck = 0.5;
        const mum = this.motherNear(b.x, b.z, ATTACH_RANGE);
        if (mum) {
          b.motherId = mum.id;
          this.sound(b, 'squeal', 0.7);
        }
      }
      return;
    }
    if (b.commanded && b.action !== 'wander') return;
    const mum = this.brains.get(b.motherId)!;
    const sisters = this.pigletsOf(mum.id);
    const index = sisters.indexOf(b);
    const leader = index > 0 ? sisters[index - 1] : mum;
    const [fx, fz] = leader.forward;
    const gap = leader.halfLength + b.halfLength * 0.9 + 0.12;
    const sway = Math.sin(this.time * 1.3 + index * 1.7) * 0.18 * b.scale;
    const sx = leader.x - fx * gap - fz * sway;
    const sz = leader.z - fz * gap + fx * sway;
    const dist = Math.hypot(sx - b.x, sz - b.z);
    const nearMum = Math.hypot(mum.x - b.x, mum.z - b.z) < 3.5;

    if (b.copy && this.time >= b.copy.at) {
      const c = b.copy;
      if (nearMum && mum.action === c.action) {
        b.copy = null;
        if (c.action === 'roll') {
          const muddy = b.mudDepth > 0.45;
          b.start('roll', ROLL.duration, { side: c.side, muddy });
        } else {
          b.start(c.action, Math.max(1.5, mum.dur - mum.t + 0.3), { side: c.side });
          if (c.action === 'graze') this.sound(b, 'snuffle', 0.5);
        }
        return;
      }
      if (this.time > c.at + 6 || mum.action !== c.action) b.copy = null;
    }
    // mid-copy (rolling, grazing beside her…): let it run
    if (COPYABLE.includes(b.action) && b.t < b.dur) return;
    const followRange = 0.18 * b.scale + 0.25;
    if (dist > followRange) {
      b.target = [sx, sz];
      if (b.action !== 'wander') b.start('wander', 1e9);
    } else if (b.action === 'wander') {
      b.target = null;
      b.start('idle', 0.4 + b.rng() * 0.6);
    }
  }

  // --- movement ------------------------------------------------------------------------

  private walk(b: Brain, dt: number): void {
    const target = b.target;
    if (!target) {
      b.speed = Math.max(0, b.speed - dt * 3 * b.scale);
      if (b.t > 0.5 && !b.leaving) b.dur = 0;
      return;
    }
    const dx = target[0] - b.x;
    const dz = target[1] - b.z;
    const dist = Math.hypot(dx, dz);
    const arrive = b.leaving ? 0.05 : 0.25 + 0.05 * b.scale;
    if (dist < arrive && !b.leaving) {
      b.target = null;
      b.dur = b.t; // done: finish() picks what's next
      return;
    }
    const desired = Math.atan2(-dz, dx);
    let diff = Math.atan2(Math.sin(desired - b.heading), Math.cos(desired - b.heading));
    const turn = TURN_RATE * (b.piglet ? 1.4 : 1);
    diff = Math.max(-turn * dt, Math.min(turn * dt, diff));
    b.heading += diff;
    // a piglet hurrying after mum scurries; everyone slows to wade
    let pace = TROT_SPEED * b.scale;
    if (b.motherId) {
      pace *= Math.min(2.9, 0.75 + (dist * 0.8) / b.scale);
      // short legs, so scurry: always a good bit quicker than mum when behind
      const mum = this.brains.get(b.motherId);
      if (mum && dist > 0.4) pace = Math.max(pace, mum.speed * (1.15 + 0.35 * Math.min(1, dist / 2)));
    }
    if (b.leaving) pace *= 1.15;
    if (b.inWater) pace *= 0.6;
    if (b.mudDepth > 0.5) pace *= 0.75;
    // ease into a stop when close, and slow for sharp turns
    pace *= Math.min(1, dist / (0.6 * b.scale) + 0.35) * (0.55 + 0.45 * Math.cos(Math.min(Math.PI / 2, Math.abs(diff) / dt / turn)));
    b.speed += (pace - b.speed) * Math.min(1, dt * 4);
    const [fx, fz] = b.forward;
    let nx = b.x + fx * b.speed * dt;
    let nz = b.z + fz * b.speed * dt;
    const lim = b.leaving ? { x: TILE.halfX - 0.5, z: TILE.halfZ - 0.5 } : { x: MEADOW_BOUNDS.halfX, z: MEADOW_BOUNDS.halfZ };
    if (Math.abs(nx) > lim.x || Math.abs(nz) > lim.z) {
      nx = Math.max(-lim.x, Math.min(lim.x, nx));
      nz = Math.max(-lim.z, Math.min(lim.z, nz));
      if (!b.leaving && !b.motherId) b.target = this.wanderTarget(b, 0);
    }
    b.x = nx;
    b.z = nz;
  }

  private separate(dt: number): void {
    const list = [...this.brains.values()].filter((b) => !b.held && b.lift <= 0.01 && b.fade < 0.5);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const c = list[j];
        const dx = c.x - a.x;
        const dz = c.z - a.z;
        const d = Math.hypot(dx, dz) || 1e-4;
        // family huddles closer
        const family = a.motherId === c.id || c.motherId === a.id || (!!a.motherId && a.motherId === c.motherId);
        const min = (a.radius + c.radius) * (family ? 0.8 : 1.0);
        if (d >= min) continue;
        const push = ((min - d) / d) * Math.min(1, dt * 6) * 0.5;
        // whoever is lying down or mid-action is harder to shove
        const wa = a.lying() > 0.5 ? 0.25 : 1;
        const wc = c.lying() > 0.5 ? 0.25 : 1;
        a.x -= dx * push * wa;
        a.z -= dz * push * wa;
        c.x += dx * push * wc;
        c.z += dz * push * wc;
      }
    }
    for (const b of list) {
      const lim = b.leaving ? TILE : { halfX: MEADOW_BOUNDS.halfX, halfZ: MEADOW_BOUNDS.halfZ };
      b.x = Math.max(-lim.halfX, Math.min(lim.halfX, b.x));
      b.z = Math.max(-lim.halfZ, Math.min(lim.halfZ, b.z));
      // hay bales are solid: walk round them, never through
      [b.x, b.z] = pushOutOfBales(b.x, b.z, b.radius * 0.8, lim);
    }
  }

  private fall(b: Brain, dt: number): void {
    if (b.landed < 0) {
      b.vy -= 9.8 * dt;
      b.lift += b.vy * dt;
      if (b.lift <= 0) {
        b.lift = 0;
        b.landed = 0;
        this.touchDown(b, -b.vy);
      }
      return;
    }
    b.landed += dt;
    if (b.landed > 0.75) {
      b.landed = -1;
      if (b.mudDepth > 0.45) this.startRoll(b, false);
      else b.start('idle', 1 + b.rng() * 2);
    }
  }

  private touchDown(b: Brain, speed: number): void {
    const s = Math.min(1, speed / 3);
    const muddy = this.world.mud(b.x, b.z) > 0.45;
    if (muddy) {
      this.sound(b, 'plop', 0.6 + 0.6 * s);
      this.stamp('ring', b.x, b.z, 0.45 * b.scale, 0.8 + 0.4 * s, b.heading);
      this.stamp('wallow', b.x, b.z, 0.32 * b.scale, 0.45, b.heading);
      this.stamp('gloss', b.x, b.z, 0.8 * b.scale, 0.8, 0);
      this.throwSplats(b, Math.round(10 + 10 * s), 0, 1.0 + s);
      b.coat.coatWhere((d) => Math.max(0, (-d.y - 0.25) / 0.5), 0.9, 1);
      b.coat.cakeLegs(0.85, 10, 1);
    } else {
      this.sound(b, 'snort', 0.5 + 0.4 * s);
    }
  }

  // --- rolling, mud and water ------------------------------------------------------------

  private rolling(b: Brain, dt: number): void {
    const t = b.t;
    const prev = t - dt;
    const crossed = (mark: number) => prev < mark && t >= mark;
    const muddy = b.muddyRoll && b.mudDepth > 0.3;
    if (crossed(ROLL.flop)) {
      this.sound(b, b.piglet ? 'squeal' : 'oink', 0.9);
      if (muddy) {
        this.sound(b, 'squelch', 1);
        this.stamp('wallow', b.x, b.z, 0.42 * b.scale, 1, b.heading);
        this.stamp('ring', b.x, b.z, 0.5 * b.scale, 1, b.heading);
        this.stamp('gloss', b.x, b.z, 0.9 * b.scale, 1, 0);
        this.throwSplats(b, 16, 0, 1.2);
      }
    }
    // each rock to the far side and back sloshes the mud again
    const half = ROLL.rock / 2;
    if (t > ROLL.flop && t < ROLL.rockEnd && muddy) {
      const k = Math.floor((t - ROLL.flop) / half);
      const kp = Math.floor((prev - ROLL.flop) / half);
      if (k !== kp && k > 0) {
        this.sound(b, 'squelch', 0.6);
        this.stamp('wallow', b.x, b.z, 0.4 * b.scale, 0.45, b.heading);
        this.stamp('ring', b.x, b.z, 0.35 * b.scale, 0.45, b.heading);
        this.throwSplats(b, 6, 0, 0.9);
      }
      b.soakLying(1.6, dt, this.reduced);
    }
    if (crossed(ROLL.upStart) && muddy) this.sound(b, 'squelch', 0.7);
    if (crossed(ROLL.upEnd)) this.shakeOut(b);
  }

  /** A happy shake: wet mud and water fly off. */
  private shakeOut(b: Brain): void {
    this.sound(b, 'snort', 0.8);
    const wetMud = b.coat.wetness() * b.coat.muddiness();
    if (wetMud > 0.05) {
      this.throwSplats(b, Math.round(4 + 14 * wetMud), 0, 0.8);
      b.coat.shakeOff(0.15);
    }
    if (b.rinsed) {
      this.throwSplats(b, 14, 1, 0.8);
      b.rinsed = false;
    }
  }

  private wetAndMuddy(b: Brain, dt: number, wasInWater: boolean): void {
    if (b.lift > 0.05) return;
    if (b.inWater) {
      if (b.coat.muddiness() > 0.03) b.rinsed = true;
      b.coat.rinse(dt);
    } else if (wasInWater && b.rinsed && !b.busy && !b.commanded) {
      // out of the stream, pink again: a happy shake (then carry on)
      b.start('shake', Brain.SHAKE);
      this.shakeOut(b);
    }
    if (b.mudDepth > 0.4) {
      b.coat.cakeLegs(b.mudDepth > 0.65 ? 0.8 : 0.55, 1.4, dt);
      if (b.action === 'nap' && b.lying() > 0.8) b.soakLying(0.5, dt, this.reduced);
    }
  }

  private footfalls(b: Brain, prevGait: number): void {
    if (b.speed < 0.05) return;
    const beats = Math.floor(b.gait * 2 + 0.5) - Math.floor(prevGait * 2 + 0.5);
    if (beats <= 0) return;
    b.steps++;
    // the diagonal pair that just landed
    const pairA = Math.floor(b.gait * 2 + 0.5) % 2 === 0;
    const [fx, fz] = b.forward;
    const rx = Math.sin(b.heading);
    const rz = Math.cos(b.heading);
    const reach = 0.06 * b.scale;
    for (const hip of b.anatomy.hips) {
      const diagA = hip.id === 'FL' || hip.id === 'HR';
      if (diagA !== pairA) continue;
      const ax = hip.x * b.scale + reach;
      const az = hip.z * b.scale;
      const x = b.x + fx * ax + rx * az;
      const z = b.z + fz * ax + rz * az;
      const depth = this.world.mud(x, z);
      if (depth > 0.3) {
        this.stamp('footprint', x, z, 0.075 * b.scale, Math.min(1, 0.5 + depth * 0.6), b.heading);
      } else if (!b.inWater) {
        const leg = b.coat.legs[hip.id];
        const strength = leg.amount * (0.3 + 0.7 * leg.wet);
        if (strength > 0.12) this.stamp('print', x, z, 0.06 * b.scale, strength, b.heading);
      }
    }
    if (b.mudDepth > 0.35) {
      if (b.steps % 2 === 0) this.stamp('push', b.x + fx * b.halfLength * 0.9, b.z + fz * b.halfLength * 0.9, 0.22 * b.scale, 0.5, b.heading);
      if (b.rng() < 0.55) this.sound(b, 'squelch', 0.35 + 0.25 * b.rng());
      // the odd splash up onto the belly
      if (b.rng() < 0.18) b.coat.spot({ x: (b.rng() - 0.5) * 1.4, y: -0.7, z: (b.rng() - 0.5) * 1.6 }, 0.32, 0.4);
      if (b.rng() < 0.12) this.throwSplats(b, 2, 0, 0.35);
    } else if (b.inWater && b.rng() < 0.3) {
      this.sound(b, 'splash', 0.4);
    }
  }

  private voice(b: Brain, dt: number): void {
    b.voiceIn -= dt;
    if (b.voiceIn > 0) return;
    const happy = b.mudDepth > 0.4 || b.action === 'roll';
    b.voiceIn = (happy ? 3 : 7) + b.rng() * (happy ? 5 : 12);
    if (b.action === 'nap') {
      if (b.rng() < 0.4) this.sound(b, 'sigh', 0.35);
      return;
    }
    if (b.action === 'graze') this.sound(b, 'snuffle', 0.6);
    else this.sound(b, b.rng() < 0.6 ? 'oink' : 'snort', 0.55 + 0.3 * b.rng());
  }

  private dryAndFlake(b: Brain, dt: number): void {
    b.coat.update(dt);
    const shed = b.coat.takeFlakes();
    if (shed > 0) {
      b.flakeAcc += shed;
      if (b.flakeAcc > 1.2) {
        const n = Math.min(4, Math.floor(b.flakeAcc / 1.2));
        b.flakeAcc -= n * 1.2;
        const y = this.world.height(b.x, b.z) + b.anatomy.centreY * b.scale + b.lift;
        this.events.push({ type: 'flakes', x: b.x, y, z: b.z, count: n });
      }
    }
  }

  // --- splats -----------------------------------------------------------------------------

  throwSplats(b: Brain, count: number, kind: SplatKind, power: number): void {
    const y0 = this.world.height(b.x, b.z) + (kind === 1 ? 0.5 : 0.25) * b.scale;
    for (let i = 0; i < count; i++) {
      const a = b.rng() * Math.PI * 2;
      const sp = (1.1 + b.rng() * 2.2) * power * Math.sqrt(b.scale / 2);
      const s: Splat = {
        x: b.x + Math.cos(a) * b.radius * 0.6,
        y: y0,
        z: b.z + Math.sin(a) * b.radius * 0.6,
        vx: Math.cos(a) * sp,
        vy: (1.6 + b.rng() * 2.4) * power,
        vz: Math.sin(a) * sp,
        r: (kind === 1 ? 0.025 : 0.035) + b.rng() * 0.035,
        kind,
        age: 0,
        owner: b.id,
      };
      if (this.reduced) {
        // no flying droplets: they simply appear where they'd have landed
        const [x, z] = Splats.landing(s, this.world);
        land({ x, z, r: s.r, kind }, this.world, this.events);
      } else this.splats.add(s);
    }
  }

  private splatTargets(): SplatTarget[] {
    const out: SplatTarget[] = [];
    for (const b of this.brains.values()) {
      if (b.fade > 0.3) continue;
      const lie = b.lying();
      const cy = this.world.height(b.x, b.z) + b.lift + b.anatomy.centreY * b.scale * (1 - 0.3 * lie);
      out.push({
        id: b.id,
        x: b.x,
        y: cy,
        z: b.z,
        r: (b.anatomy.radii[2] + 0.04) * b.scale,
        hit: (s) => b.coat.spot(b.toLocal(s.x - b.x, s.y - cy, s.z - b.z), 0.3 + s.r * 2, 0.7),
      });
    }
    return out;
  }

  // --- targets -------------------------------------------------------------------------------

  private nearestMud(b: Brain, range: number): [number, number] | null {
    let best: [number, number] | null = null;
    let bestD = range;
    for (const p of this.world.patches()) {
      for (const s of p.spots) {
        const d = Math.hypot(s[0] - b.x, s[1] - b.z);
        if (d < bestD) {
          bestD = d;
          best = s;
        }
      }
    }
    if (!best) return null;
    // aim somewhere inside, not always the same spot
    const j = 0.25 * b.scale;
    return [best[0] + (b.rng() - 0.5) * j, best[1] + (b.rng() - 0.5) * j];
  }

  /** Somewhere new to trot to; `mudBias` is the chance of heading for nearby mud. */
  wanderTarget(b: Brain, mudBias: number): [number, number] {
    if (mudBias > 0 && b.rng() < mudBias) {
      const mud = this.nearestMud(b, 10);
      if (mud) return mud;
    }
    for (let tries = 0; tries < 12; tries++) {
      const a = b.heading + (b.rng() - 0.5) * 2.6 + (tries > 5 ? Math.PI : 0);
      const d = 3 + b.rng() * 5;
      const x = b.x + Math.cos(a) * d;
      const z = b.z - Math.sin(a) * d;
      if (Math.abs(x) < MEADOW_BOUNDS.halfX - 0.5 && Math.abs(z) < MEADOW_BOUNDS.halfZ - 0.5 && !this.world.isWater(x, z) && !isUnderBale(x, z, 0.6)) return [x, z];
    }
    return [b.x * 0.5, b.z * 0.5];
  }

  private acrossStream(b: Brain): [number, number] {
    const sx = streamX(b.z);
    const side = b.x > sx ? -1 : 1;
    let x = sx + side * 2.4;
    if (Math.abs(x) > MEADOW_BOUNDS.halfX - 0.3) x = sx - side * 2.4; // no room on the far bank: just paddle in and back out
    return [x, b.z + (b.rng() - 0.5) * 2];
  }

  /** Fences run round the back and sides, so a pig that is leaving trots off the open front. */
  private edgeTarget(b: Brain): [number, number] {
    return [b.x * 0.85, TILE.halfZ + 1];
  }

  // --- event helpers ------------------------------------------------------------------------

  sound(b: Brain, sound: SoundKind, gain: number): void {
    this.events.push({ type: 'sound', sound, x: b.x, z: b.z, pitch: b.piglet ? 1.6 : 1.12 - 0.12 * b.size, gain });
  }

  stamp(stamp: StampKind, x: number, z: number, r: number, s: number, heading: number): void {
    this.events.push({ type: 'stamp', stamp, x, z, r, s, heading });
  }
}

function rand(b: Brain, [lo, hi]: [number, number]): number {
  return lo + b.rng() * (hi - lo);
}
