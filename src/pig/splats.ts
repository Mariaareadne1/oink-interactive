import type { HerdEvent } from './events';

/**
 * Little painted droplets thrown by a wallow, a plop or a shake. They fly
 * on a ballistic arc in the fixed-step simulation and, when they come down,
 * land as a dark spot on the grass, a tiny ring in the mud, or a spot of
 * mud on whichever pig they hit.
 */

export type SplatKind = 0 | 1; // 0 mud, 1 water

export interface Splat {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Droplet radius (m). */
  r: number;
  kind: SplatKind;
  age: number;
  owner: string | null;
}

export interface SplatTarget {
  id: string;
  x: number;
  y: number;
  z: number;
  r: number;
  hit(splat: Splat): void;
}

export interface SplatGround {
  height(x: number, z: number): number;
  mud(x: number, z: number): number;
}

export const MAX_SPLATS = 320;
const G = 9.8;

export class Splats {
  readonly list: Splat[] = [];

  add(s: Splat): void {
    if (this.list.length >= MAX_SPLATS) this.list.shift();
    this.list.push(s);
  }

  /** Where a droplet thrown like this comes down (for reduced motion: skip the flight). */
  static landing(s: Splat, ground: SplatGround): [number, number] {
    let { x, y, z, vy } = s;
    for (let i = 0; i < 240; i++) {
      vy -= G / 60;
      x += s.vx / 60;
      y += vy / 60;
      z += s.vz / 60;
      if (y <= ground.height(x, z)) break;
    }
    return [x, z];
  }

  step(dt: number, ground: SplatGround, targets: readonly SplatTarget[], events: HerdEvent[]): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const s = this.list[i];
      s.age += dt;
      s.vy -= G * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      let gone = false;
      for (const t of targets) {
        if (t.id === s.owner && s.age < 0.35) continue;
        const d = Math.hypot(s.x - t.x, s.y - t.y, s.z - t.z);
        if (d < t.r) {
          if (s.kind === 0) t.hit(s);
          gone = true;
          break;
        }
      }
      if (!gone && s.y <= ground.height(s.x, s.z)) {
        gone = true;
        land(s, ground, events);
      }
      if (gone || s.age > 4) this.list.splice(i, 1);
    }
  }
}

export function land(s: { x: number; z: number; r: number; kind: SplatKind }, ground: SplatGround, events: HerdEvent[]): void {
  const inMud = ground.mud(s.x, s.z) > 0.45;
  if (s.kind === 1) {
    if (inMud) events.push({ type: 'stamp', stamp: 'ring', x: s.x, z: s.z, r: 0.1, s: 0.15, heading: 0 });
    return;
  }
  if (inMud) events.push({ type: 'stamp', stamp: 'ring', x: s.x, z: s.z, r: 0.12, s: 0.3, heading: 0 });
  else events.push({ type: 'stamp', stamp: 'stain', x: s.x, z: s.z, r: s.r * 2.6, s: 0.9, heading: 0 });
}
