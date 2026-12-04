import { clampToTile } from '../scene/terrainHeight';
import { decodeMask, encodeMask, startingMask, type MudMask } from '../mud/mask';
import { MAX_SIZE, MIN_SIZE } from '../pig/anatomy';

/**
 * The scene: plain, versioned, immutable data. Pigs are where they were put
 * (the herd's moment-to-moment wandering lives in the simulation); the mud
 * mask is a value too — a stroke of the Mud brush commits a new one, so
 * undo can bring the old one back.
 */

export interface PigRecord {
  readonly id: string;
  readonly seed: number;
  /** Root-scale multiplier from the drawing: < 0.66 is a piglet. */
  readonly size: number;
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  readonly motherId?: string;
  /** How muddy it was when saved (0..1). */
  readonly mud?: number;
}

export interface OinkDoc {
  readonly version: 2;
  readonly pigs: readonly PigRecord[];
  readonly mud: MudMask;
}

/** What is written to storage and export files. */
export interface SavedScene {
  version: 2;
  pigs: PigRecord[];
  mud: string;
}

/**
 * 2: the river moved to the right side of the map. Mud saved by version 1
 * was painted for the old map, so a version 1 meadow keeps its pigs and is
 * given the new starting puddles.
 */
export const DOC_VERSION = 2;
export const MAX_PIGS = 24;

let startMask: MudMask | null = null;
/** The puddles the meadow starts with (computed once, then shared). */
export function startingMud(): MudMask {
  startMask ??= startingMask();
  return startMask;
}

export const emptyDoc = (): OinkDoc => ({ version: DOC_VERSION, pigs: [], mud: startingMud() });

let counter = 0;
export function newPigId(): string {
  counter = (counter + 1) % 1e6;
  return `p${Date.now().toString(36)}${counter.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

export function newSeed(): number {
  return Math.floor(Math.random() * 1e6);
}

export function addPig(doc: OinkDoc, pig: PigRecord): OinkDoc {
  return { ...doc, pigs: [...doc.pigs, pig] };
}

export function updatePig(doc: OinkDoc, id: string, patch: Partial<Omit<PigRecord, 'id'>>): OinkDoc {
  return { ...doc, pigs: doc.pigs.map((p) => (p.id === id ? { ...p, ...patch } : p)) };
}

export function removePig(doc: OinkDoc, id: string): OinkDoc {
  return { ...doc, pigs: doc.pigs.filter((p) => p.id !== id) };
}

export function withMud(doc: OinkDoc, mud: MudMask): OinkDoc {
  return { ...doc, mud };
}

export function findPig(doc: OinkDoc, id: string | null): PigRecord | undefined {
  return id ? doc.pigs.find((p) => p.id === id) : undefined;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Validate untrusted input (localStorage, imported files). Bad pigs are
 * dropped rather than failing the whole file; a wrong shape returns null.
 */
export function parseDoc(input: unknown): OinkDoc | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as { version?: unknown; pigs?: unknown; mud?: unknown };
  const isOldMap = raw.version === 1;
  if ((raw.version !== DOC_VERSION && !isOldMap) || !Array.isArray(raw.pigs)) return null;
  const mud = raw.mud === undefined || isOldMap ? startingMud() : decodeMask(raw.mud);
  if (!mud) return null;
  const pigs: PigRecord[] = [];
  const seen = new Set<string>();
  for (const p of raw.pigs.slice(0, MAX_PIGS)) {
    if (!p || typeof p !== 'object') continue;
    const r = p as Record<string, unknown>;
    if (!isNum(r.x) || !isNum(r.z) || !isNum(r.heading) || !isNum(r.seed)) continue;
    const id = typeof r.id === 'string' && /^[\w-]{1,40}$/.test(r.id) && !seen.has(r.id) ? r.id : newPigId();
    seen.add(id);
    const [x, z] = clampToTile(r.x, r.z);
    const motherId = typeof r.motherId === 'string' && /^[\w-]{1,40}$/.test(r.motherId) ? r.motherId : undefined;
    pigs.push({
      id,
      seed: Math.abs(Math.floor(r.seed)) % 1e6,
      size: isNum(r.size) ? Math.min(MAX_SIZE, Math.max(MIN_SIZE, r.size)) : 1,
      x,
      z,
      heading: Math.atan2(Math.sin(r.heading), Math.cos(r.heading)),
      ...(motherId ? { motherId } : {}),
      ...(isNum(r.mud) && r.mud > 0 ? { mud: Math.min(1, r.mud) } : {}),
    });
  }
  // a mother must exist (and not be her own piglet's piglet)
  const ids = new Set(pigs.map((p) => p.id));
  const cleaned = pigs.map((p) => (p.motherId && (!ids.has(p.motherId) || p.motherId === p.id) ? { ...p, motherId: undefined } : p));
  return { version: DOC_VERSION, pigs: cleaned.map(stripUndefined), mud };
}

function stripUndefined(p: PigRecord): PigRecord {
  const out = { ...p } as Record<string, unknown>;
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out as unknown as PigRecord;
}

export function serializeDoc(doc: OinkDoc): SavedScene {
  return { version: DOC_VERSION, pigs: doc.pigs.map((p) => ({ ...p })), mud: encodeMask(doc.mud) };
}

/** A first visit: one big pig snuffling near the big puddle, with her piglet. */
export function defaultDoc(): OinkDoc {
  return {
    version: DOC_VERSION,
    pigs: [
      { id: 'mum', seed: 4, size: 1.15, x: 6.8, z: 6.2, heading: 2.4 },
      { id: 'little', seed: 9, size: 0.52, x: 8.0, z: 7.0, heading: 2.2, motherId: 'mum' },
    ],
    mud: startingMud(),
  };
}

/** A reproducible little herd, for screenshots and the demo. */
export function showcaseDoc(): OinkDoc {
  return {
    version: DOC_VERSION,
    pigs: [
      { id: 'big', seed: 11, size: 1.35, x: 2.0, z: 7.0, heading: 0.3 },
      { id: 'pl1', seed: 12, size: 0.5, x: 0.4, z: 7.8, heading: 0.3, motherId: 'big' },
      { id: 'pl2', seed: 13, size: 0.46, x: -0.8, z: 8.6, heading: 0.3, motherId: 'big' },
      { id: 'mid', seed: 23, size: 1.0, x: 7.6, z: -1.6, heading: 2.6 },
      { id: 'lean', seed: 37, size: 0.78, x: 1.6, z: -8.6, heading: 0.6, mud: 0.5 },
      { id: 'far', seed: 52, size: 1.1, x: -10.0, z: -1.6, heading: -2.4 },
    ],
    mud: startingMud(),
  };
}
