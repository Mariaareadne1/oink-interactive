import { deserializeGeometries, type PackedPig } from './geometrySerialize';
import type { PigGeometries } from './pigGeometry';
import { BUILDS } from './anatomy';

/**
 * One mesh per build (piglet + four plumpnesses), generated off the main
 * thread on demand and shared by every pig of that build.
 */

const cache = new Map<number, Promise<PigGeometries>>();
const ready = new Map<number, PigGeometries>();
let worker: Worker | null = null;
const pending = new Map<number, { resolve: (g: PigGeometries) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./geometry.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (event: MessageEvent<{ build: number; packed?: PackedPig; error?: string }>) => {
    const { build, packed, error } = event.data;
    const job = pending.get(build);
    if (!job) return;
    pending.delete(build);
    if (packed) job.resolve(deserializeGeometries(packed));
    else job.reject(new Error(error ?? 'Pig geometry failed to build'));
  };
  worker.onerror = (event) => {
    for (const job of pending.values()) job.reject(new Error(event.message || 'Pig geometry worker crashed'));
    pending.clear();
  };
  return worker;
}

export function loadBuild(build: number): Promise<PigGeometries> {
  let p = cache.get(build);
  if (!p) {
    p = new Promise<PigGeometries>((resolve, reject) => {
      pending.set(build, { resolve, reject });
      getWorker().postMessage({ build });
    });
    cache.set(build, p);
    p.then((g) => ready.set(build, g)).catch(() => cache.delete(build));
  }
  return p;
}

/** Already meshed (so a new pig can pop in this very frame). */
export function readyBuild(build: number): PigGeometries | null {
  return ready.get(build) ?? null;
}

/** Mesh every build, the commonest first. */
export function preloadBuilds(): Promise<void> {
  const order = [2, 0, 3, 1, 4].filter((b) => b < BUILDS.length);
  return order.reduce<Promise<unknown>>((chain, b) => chain.then(() => loadBuild(b)), Promise.resolve()).then(() => undefined);
}
