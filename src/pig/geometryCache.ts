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
/**
 * If the worker hasn't answered by then (it failed to load, or the browser
 * starved it), mesh on the main thread instead: a hitch beats no pigs.
 */
const WORKER_PATIENCE_MS = 10_000;
let workerBroken = false;

/** Mesh a build right here (slow-ish, blocks a frame or two). */
async function buildHere(build: number): Promise<PigGeometries> {
  const { buildPigGeometries } = await import('./pigGeometry');
  return buildPigGeometries(build);
}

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
  worker.onerror = () => {
    // fall back to meshing here for everything still waiting, and from now on
    workerBroken = true;
    for (const [build, job] of pending) buildHere(build).then(job.resolve, job.reject);
    pending.clear();
  };
  return worker;
}

export function loadBuild(build: number): Promise<PigGeometries> {
  let p = cache.get(build);
  if (!p) {
    p = workerBroken || typeof Worker === 'undefined'
      ? buildHere(build)
      : new Promise<PigGeometries>((resolve, reject) => {
          pending.set(build, { resolve, reject });
          setTimeout(() => {
            const job = pending.get(build);
            if (!job) return;
            pending.delete(build);
            buildHere(build).then(job.resolve, job.reject);
          }, WORKER_PATIENCE_MS);
          try {
            getWorker().postMessage({ build });
          } catch {
            pending.delete(build);
            workerBroken = true;
            buildHere(build).then(resolve, reject);
          }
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
