import * as THREE from 'three';
import type { Engine } from '../engine/Engine';
import type { Sound } from '../audio/Sound';
import { Store } from '../state/store';
import {
  addPig, emptyDoc, findPig, MAX_PIGS, newPigId, newSeed, removePig, updatePig, withMud,
  type OinkDoc, type PigRecord,
} from '../state/document';
import { saveDoc } from '../state/persistence';
import { analyzeStroke, type Pt } from '../interaction/stroke';
import { screenToTerrain } from '../interaction/terrainRay';
import { clampToMeadow, edgeDistance, isInMeadow, terrainHeight } from '../scene/terrainHeight';
import { dabsAlong, fillIfClosed, findPatches, isMud, MAX_MUD_AREA, MAX_PATCHES, mudArea, stampMud, type MudMask } from '../mud/mask';
import { buildIndexFor, isPigletSize, sizeFromLoop } from '../pig/anatomy';
import { MAX_PIGLETS, PIGLET_RANGE } from '../pig/brain';
import { loadBuild, preloadBuilds } from '../pig/geometryCache';
import { saveLightMode, type LightMode } from '../scene/lighting';

/**
 * Application commands. UI and pointer input call these; they turn intent
 * into document edits (undoable) or into live requests to the herd.
 */

export type StrokeResult = { ok: true; id: string } | { ok: false; message: string };
export type PigCommand = 'roll' | 'graze' | 'wander' | 'nap';

/** Drawn loop diameter (m) of a size-1 pig. */
/** On small screens the meadow is tiny: read loops as if it were at least this many px per metre. */
const MIN_PPM = 16;
export const MUD_BRUSH_RADIUS = 0.6;
const SAVE_EVERY_MS = 4000;

export class OinkApp {
  private drag: { id: string; offsetX: number; offsetZ: number; startX: number; startZ: number; lastValid: boolean } | null = null;
  private paint: { mask: MudMask; last: { x: number; z: number } | null; points: { x: number; z: number }[]; changed: boolean } | null = null;
  private saveTimer = 0;
  private saveInterval = 0;
  private readonly unsub: (() => void)[] = [];
  hoverId: string | null = null;

  constructor(readonly engine: Engine, readonly store: Store, readonly sound: Sound) {}

  start(): void {
    const herd = this.engine.herd;
    let prevDoc: OinkDoc | null = null;
    const onChange = () => {
      const doc = this.store.doc;
      if (doc === prevDoc) return;
      const first = prevDoc === null;
      prevDoc = doc;
      if (first) herd.reset(doc.pigs);
      else herd.sync(doc.pigs);
      if (!this.paint) this.engine.setMudMask(doc.mud);
      this.scheduleSave();
    };
    this.unsub.push(this.store.subscribe(onChange));
    onChange();

    herd.onSound = (e) => this.sound.play(e);
    this.sound.panAt = (x, z) => {
      const v = new THREE.Vector3(x, terrainHeight(x, z), z).project(this.engine.camera);
      return Math.max(-1, Math.min(1, v.x));
    };
    // the pigs already in the meadow first, then every other build in the background
    const needed = [...new Set(this.store.doc.pigs.map((p) => buildIndexFor(p.size)))];
    Promise.all(needed.map((b) => loadBuild(b)))
      .then(() => {
        this.store.set({ loading: false });
        return preloadBuilds();
      })
      .catch((err: unknown) => this.store.set({ fatal: `The pigs could not be built: ${err instanceof Error ? err.message : String(err)}` }));

    this.unsub.push(
      this.engine.onFrame(() => {
        // no selection glow in a recording: the film shows only the meadow
        const { selectedId, recording } = this.store.get();
        herd.setSelected(recording ? null : selectedId);
        herd.setHovered(recording ? null : this.hoverId);
      }),
    );
    // pigs wander on their own: keep the saved meadow roughly where they are
    this.saveInterval = window.setInterval(() => this.saveNow(), SAVE_EVERY_MS);
    window.addEventListener('pagehide', this.saveNow);
  }

  private scheduleSave(): void {
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(this.saveNow, 250);
  }

  /** The document with every pig where it really is now (not put into history). */
  liveDoc(): OinkDoc {
    const live = this.engine.herd.snapshot();
    const doc = this.store.doc;
    return {
      ...doc,
      pigs: doc.pigs.map((p) => {
        const l = live.get(p.id);
        if (!l) return p;
        const next: PigRecord = { ...p, x: round(l.x), z: round(l.z), heading: round(l.heading) };
        return l.mud > 0.01 ? { ...next, mud: round(l.mud) } : withoutMud(next);
      }),
    };
  }

  saveNow = (): void => {
    saveDoc(this.liveDoc());
  };

  get rect(): DOMRect {
    return this.engine.canvas.getBoundingClientRect();
  }

  // --- drawing a pig -------------------------------------------------------------------------

  /** Screen pixels per metre at a point on the ground. */
  pixelsPerMeterAt(p: THREE.Vector3): number {
    const cam = this.engine.camera;
    const rect = this.rect;
    const a = p.clone().project(cam);
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0).normalize();
    const b = p.clone().add(right).project(cam);
    return Math.max(1, Math.hypot((b.x - a.x) * rect.width * 0.5, (b.y - a.y) * rect.height * 0.5));
  }

  createFromStroke(points: readonly Pt[]): StrokeResult {
    const a = analyzeStroke(points);
    if (!a.valid) return { ok: false, message: 'Draw a little bigger — a round loop makes a pig.' };
    if (!a.closed) return { ok: false, message: 'Close the loop — pigs are round.' };
    if (this.store.doc.pigs.length >= MAX_PIGS) return { ok: false, message: 'The meadow is full of pigs. Remove one to make room.' };

    const cam = this.engine.camera;
    const rect = this.rect;
    const onTile = (p: THREE.Vector3 | null) => (p && edgeDistance(p.x, p.z) > 0.2 ? p : null);
    let hit = onTile(screenToTerrain(cam, rect, a.centroid.x, a.centroid.y + a.bbox.height * 0.15));
    if (!hit) return { ok: false, message: 'Pigs need ground under their trotters — draw on the meadow.' };
    if (!isInMeadow(hit.x, hit.z)) {
      const [x, z] = clampToMeadow(hit.x, hit.z);
      hit = new THREE.Vector3(x, terrainHeight(x, z), z);
    }

    // the loop's size picks the pig's size (and so how round it is)
    const ppm = Math.max(MIN_PPM, this.pixelsPerMeterAt(hit));
    const size = sizeFromLoop(Math.max(a.bbox.width, a.bbox.height * 1.25) / ppm);
    const yaw = cam.rotation.y;
    const heading = yaw + (a.facing === 1 ? -0.4 : Math.PI + 0.4) + (Math.random() - 0.5) * 0.4;
    const record: PigRecord = {
      id: newPigId(),
      seed: newSeed(),
      size: round(size),
      x: round(hit.x),
      z: round(hit.z),
      heading: round(heading),
      ...this.motherFor(size, hit.x, hit.z),
    };
    this.store.commit(addPig(this.store.doc, record), { hasDrawn: true });
    return { ok: true, id: record.id };
  }

  /** A small loop drawn near a grown pig becomes her piglet. */
  private motherFor(size: number, x: number, z: number): { motherId?: string } {
    if (!isPigletSize(size)) return {};
    const mum = this.engine.herd.herd.motherNear(x, z, PIGLET_RANGE);
    if (!mum || this.engine.herd.herd.pigletsOf(mum.id).length >= MAX_PIGLETS) return {};
    return { motherId: mum.id };
  }

  // --- the mud brush ---------------------------------------------------------------------------

  /** Start a stroke of mud. Returns a message if there's no room for more mud. */
  beginMud(clientX: number, clientY: number): string | null {
    const hit = screenToTerrain(this.engine.camera, this.rect, clientX, clientY);
    const doc = this.store.doc;
    const area = mudArea(doc.mud);
    const inMud = hit ? isMud(doc.mud, hit.x, hit.z) : false;
    if (!inMud && findPatches(doc.mud).length >= MAX_PATCHES) return 'That’s plenty of puddles. Add to one that’s there.';
    if (area >= MAX_MUD_AREA - 0.5) return 'That’s plenty of mud for one meadow.';
    this.paint = { mask: new Uint8Array(doc.mud), last: null, points: [], changed: false };
    this.store.set({ selectedId: null });
    this.mudTo(clientX, clientY);
    return null;
  }

  mudTo(clientX: number, clientY: number): void {
    const p = this.paint;
    if (!p) return;
    const hit = screenToTerrain(this.engine.camera, this.rect, clientX, clientY);
    if (!hit) {
      p.last = null;
      return;
    }
    const here = { x: hit.x, z: hit.z };
    const path = p.last ? [p.last, here] : [here];
    const dabs = dabsAlong(path, MUD_BRUSH_RADIUS, 0.55);
    p.points.push(here);
    const changed = stampMud(p.mask, dabs, MAX_MUD_AREA);
    if (changed > 0) {
      p.changed = true;
      this.engine.setMudMask(p.mask);
      this.engine.mud.setMask(p.mask);
      // fresh mud is glossy and a little stirred
      for (const d of dabs.filter((_, i) => i % 2 === 0)) {
        this.engine.mud.stamp({ type: 'stamp', stamp: 'gloss', x: d.x, z: d.z, r: MUD_BRUSH_RADIUS * 1.2, s: 1, heading: 0 });
        this.engine.mud.stamp({ type: 'stamp', stamp: 'ring', x: d.x, z: d.z, r: MUD_BRUSH_RADIUS * 0.6, s: 0.25, heading: 0 });
      }
    }
    p.last = here;
  }

  endMud(cancel = false): void {
    const p = this.paint;
    if (!p) return;
    this.paint = null;
    if (cancel) {
      this.engine.setMudMask(this.store.doc.mud);
      return;
    }
    // an outline that comes back round to its start fills in as a whole puddle
    if (fillIfClosed(p.mask, p.points, MAX_MUD_AREA) > 0) {
      p.changed = true;
      this.engine.setMudMask(p.mask);
      this.engine.mud.setMask(p.mask);
      const c = centroid(p.points);
      this.engine.mud.stamp({ type: 'stamp', stamp: 'gloss', x: c.x, z: c.z, r: c.r, s: 1, heading: 0 });
      this.engine.mud.stamp({ type: 'stamp', stamp: 'ring', x: c.x, z: c.z, r: c.r * 0.5, s: 0.3, heading: 0 });
    }
    if (!p.changed) {
      this.engine.setMudMask(this.store.doc.mud);
      return;
    }
    this.store.commit(withMud(this.store.doc, p.mask), { hasDrawn: true });
  }

  get painting(): boolean {
    return this.paint !== null;
  }

  // --- selection & dragging --------------------------------------------------------------------

  pickAt(clientX: number, clientY: number): string | null {
    const rect = this.rect;
    return this.engine.herd.pick(new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1));
  }

  isGround(clientX: number, clientY: number): boolean {
    const hit = screenToTerrain(this.engine.camera, this.rect, clientX, clientY);
    return !!hit && edgeDistance(hit.x, hit.z) > 0.2;
  }

  select(id: string | null): void {
    if (this.store.get().selectedId !== id) this.store.set({ selectedId: id });
  }

  /** Tab: the next pig along. */
  cycle(dir = 1): void {
    const pigs = this.store.doc.pigs;
    if (pigs.length === 0) return;
    const i = pigs.findIndex((p) => p.id === this.store.get().selectedId);
    const next = pigs[(i + dir + pigs.length) % pigs.length];
    this.select(next.id);
  }

  beginDrag(id: string, clientX: number, clientY: number): void {
    const b = this.engine.herd.brain(id);
    if (!b || b.leaving) return;
    const hit = screenToTerrain(this.engine.camera, this.rect, clientX, clientY);
    this.drag = { id, offsetX: hit ? b.x - hit.x : 0, offsetZ: hit ? b.z - hit.z : 0, startX: b.x, startZ: b.z, lastValid: true };
    this.engine.herd.herd.hold(id, true);
  }

  dragTo(clientX: number, clientY: number): boolean {
    const d = this.drag;
    if (!d) return false;
    const hit = screenToTerrain(this.engine.camera, this.rect, clientX, clientY);
    if (!hit) return (d.lastValid = false);
    const tx = hit.x + d.offsetX;
    const tz = hit.z + d.offsetZ;
    const [x, z] = clampToMeadow(tx, tz);
    d.lastValid = Math.hypot(x - tx, z - tz) < 0.5;
    this.engine.herd.herd.place(d.id, x, z);
    return d.lastValid;
  }

  endDrag(cancel = false): void {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    const herd = this.engine.herd.herd;
    if (cancel) herd.place(d.id, d.startX, d.startZ);
    herd.hold(d.id, false);
    const b = herd.brains.get(d.id);
    if (!b || cancel) return;
    if (Math.hypot(b.x - d.startX, b.z - d.startZ) > 0.01 && findPig(this.store.doc, d.id)) {
      this.store.commit(updatePig(this.store.doc, d.id, { x: round(b.x), z: round(b.z) }));
    }
  }

  get dragging(): boolean {
    return this.drag !== null;
  }

  // --- per-pig commands -------------------------------------------------------------------------

  command(action: PigCommand, id = this.store.get().selectedId): void {
    if (!id) return;
    if (!this.engine.herd.herd.command(id, action)) this.store.toast('Not just now — she’s busy.');
  }

  remove(id = this.store.get().selectedId): void {
    if (!id || !findPig(this.store.doc, id)) return;
    this.engine.herd.leave(id);
    this.store.commit(removePig(this.store.doc, id), { selectedId: null });
  }

  /** Clear the meadow: no pigs, just the puddles it started with. */
  /** Midday or afternoon light; remembered for next time. */
  setLight(mode: LightMode): void {
    this.engine.setLight(mode);
    saveLightMode(mode);
    this.store.set({ light: mode });
  }

  reset(): void {
    this.store.commit(emptyDoc(), { selectedId: null });
    this.store.toast('The meadow is quiet again. Undo brings the pigs back.');
  }

  loadDoc(doc: OinkDoc): void {
    this.store.commit(doc, { selectedId: null });
    this.engine.herd.reset(doc.pigs);
  }

  undo(): void {
    this.store.undo();
  }

  redo(): void {
    this.store.redo();
  }

  dispose(): void {
    this.saveNow();
    window.clearTimeout(this.saveTimer);
    window.clearInterval(this.saveInterval);
    window.removeEventListener('pagehide', this.saveNow);
    for (const u of this.unsub) u();
  }
}

const round = (v: number) => Math.round(v * 1000) / 1000;

function withoutMud(p: PigRecord): PigRecord {
  const { mud: _mud, ...rest } = p;
  void _mud;
  return rest;
}

/** The middle of a drawn loop, and roughly how far it reaches. */
function centroid(points: readonly { x: number; z: number }[]): { x: number; z: number; r: number } {
  let x = 0, z = 0;
  for (const p of points) {
    x += p.x;
    z += p.z;
  }
  x /= points.length;
  z /= points.length;
  let r = 0;
  for (const p of points) r = Math.max(r, Math.hypot(p.x - x, p.z - z));
  return { x, z, r };
}
