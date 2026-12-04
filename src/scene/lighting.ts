import * as THREE from 'three';
import type { WorldUniforms } from './world';

/**
 * The two times of day the farm can be painted at. Midday is the house
 * light: a high sun from the upper left, short shadows, cool lavender shade.
 * Afternoon is low and golden from the front right, so shadows stretch out
 * long behind the bales, fences and pigs, the shade turns rosy, and the
 * paper warms to peach. The choice is remembered.
 */

export type LightMode = 'day' | 'afternoon';

export interface LightPreset {
  sunDir: [number, number, number];
  sun: string;
  shade: string;
  paper: string;
}

export const LIGHTS: Record<LightMode, LightPreset> = {
  day: { sunDir: [-0.62, 0.74, 0.26], sun: '#fff7ea', shade: '#bdb9e3', paper: '#f4efe4' },
  afternoon: { sunDir: [0.66, 0.42, 0.62], sun: '#ffe2b4', shade: '#c9b2d6', paper: '#f6e6d3' },
};

const LIGHT_KEY = 'oink.light';

export function readLightMode(): LightMode {
  try {
    return localStorage.getItem(LIGHT_KEY) === 'afternoon' ? 'afternoon' : 'day';
  } catch {
    return 'day';
  }
}

export function saveLightMode(mode: LightMode): void {
  try {
    localStorage.setItem(LIGHT_KEY, mode);
  } catch {
    // private mode: the choice just isn't remembered
  }
}

/** Set the shared light uniforms for a time of day. */
export function applyLight(world: WorldUniforms, mode: LightMode): LightPreset {
  const p = LIGHTS[mode];
  world.uSunDir.value.set(...p.sunDir).normalize();
  world.uSunColor.value.set(p.sun);
  world.uShadeColor.value.set(p.shade);
  world.uPaper.value.set(p.paper);
  return p;
}

export const sunVector = (mode: LightMode): THREE.Vector3 => new THREE.Vector3(...LIGHTS[mode].sunDir).normalize();
