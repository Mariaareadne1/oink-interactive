import * as THREE from 'three';
import type { PigManager } from '../pig/PigManager';

/**
 * Little cream-ink "z"s floating up from napping pigs, drawn into the same
 * SVG as the pen line (so screenshots and recordings carry them too). Each
 * sleeper lets one go every second or so; they drift, wobble, grow and fade.
 */

const NS = 'http://www.w3.org/2000/svg';
const LIFE = 2.6;
const EVERY = 1.1;

interface Z {
  el: SVGPathElement;
  x: number;
  y: number;
  z: number;
  age: number;
  size: number;
  phase: number;
}

export class NapZs {
  private readonly zs: Z[] = [];
  private readonly timers = new Map<string, number>();
  private readonly v = new THREE.Vector3();

  constructor(
    private readonly svg: SVGSVGElement,
    private readonly herd: PigManager,
    private readonly camera: THREE.Camera,
    private readonly rect: () => DOMRect,
  ) {}

  update(dt: number): void {
    const sleepers = this.herd.sleepers();
    const awake = new Set(this.timers.keys());
    for (const s of sleepers) {
      awake.delete(s.id);
      const t = (this.timers.get(s.id) ?? EVERY * 0.6) + dt;
      if (t >= EVERY) {
        this.timers.set(s.id, 0);
        this.spawn(s.x, s.y, s.z, s.scale);
      } else this.timers.set(s.id, t);
    }
    for (const id of awake) this.timers.delete(id);

    const r = this.rect();
    for (let i = this.zs.length - 1; i >= 0; i--) {
      const z = this.zs[i];
      z.age += dt;
      if (z.age >= LIFE) {
        z.el.remove();
        this.zs.splice(i, 1);
        continue;
      }
      const k = z.age / LIFE;
      // rise, drift sideways in a lazy wobble
      this.v.set(z.x + Math.sin(z.age * 2.2 + z.phase) * 0.12 * z.size + k * 0.25 * z.size, z.y + k * 0.9 * z.size, z.z).project(this.camera);
      const sx = ((this.v.x + 1) / 2) * r.width;
      const sy = ((1 - this.v.y) / 2) * r.height;
      const h = (7 + 9 * k) * Math.min(1.6, z.size / 2);
      z.el.setAttribute('d', zPath(sx, sy, h));
      const alpha = Math.min(1, z.age / 0.3) * (1 - Math.max(0, (k - 0.6) / 0.4));
      z.el.style.opacity = alpha.toFixed(3);
    }
  }

  private spawn(x: number, y: number, z: number, scale: number): void {
    const el = document.createElementNS(NS, 'path');
    el.classList.add('ink-line', 'zzz');
    this.svg.appendChild(el);
    this.zs.push({ el, x, y, z, age: 0, size: scale, phase: Math.random() * 6 });
  }

  clear(): void {
    for (const z of this.zs) z.el.remove();
    this.zs.length = 0;
    this.timers.clear();
  }
}

/** A hand-drawn "z": top stroke, diagonal, bottom stroke, slightly loose. */
function zPath(x: number, y: number, h: number): string {
  const w = h * 0.8;
  const f = (n: number) => n.toFixed(1);
  return `M${f(x)},${f(y)} Q${f(x + w * 0.5)},${f(y - h * 0.06)} ${f(x + w)},${f(y + h * 0.02)} L${f(x + w * 0.05)},${f(y + h)} Q${f(x + w * 0.5)},${f(y + h * 0.95)} ${f(x + w * 1.05)},${f(y + h * 1.02)}`;
}
