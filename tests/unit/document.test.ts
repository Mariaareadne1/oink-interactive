import { describe, expect, test } from 'vitest';
import { addPig, DOC_VERSION, emptyDoc, MAX_PIGS, parseDoc, removePig, serializeDoc, updatePig, withMud, defaultDoc } from '../../src/state/document';
import { commit, createHistory, redo, undo, canUndo, canRedo } from '../../src/state/history';
import { dabsAlong, findPatches, mudArea, stampMud } from '../../src/mud/mask';
import { MAX_SIZE, MIN_SIZE } from '../../src/pig/anatomy';

const pig = (id: string, extra: Record<string, unknown> = {}) => ({ id, seed: 3, size: 1, x: 2, z: 3, heading: 0.5, ...extra });

describe('document', () => {
  test('editing returns new documents and never mutates the old one', () => {
    const a = emptyDoc();
    const b = addPig(a, pig('p'));
    const c = updatePig(b, 'p', { x: 5 });
    expect(a.pigs).toHaveLength(0);
    expect(b.pigs[0].x).toBe(2);
    expect(c.pigs[0].x).toBe(5);
    expect(removePig(c, 'p').pigs).toHaveLength(0);
    expect(c.pigs).toHaveLength(1);
  });

  test('save → load round-trips pigs, piglets and mud', () => {
    const mud = new Uint8Array(emptyDoc().mud);
    stampMud(mud, dabsAlong([{ x: -15, z: -1 }, { x: -12, z: -1 }], 0.6, 1));
    const doc = withMud(addPig(addPig(emptyDoc(), pig('mum')), pig('kid', { size: 0.5, motherId: 'mum', mud: 0.4 })), mud);
    const back = parseDoc(JSON.parse(JSON.stringify(serializeDoc(doc))))!;
    expect(back.pigs).toEqual(doc.pigs);
    expect(Math.abs(mudArea(back.mud) - mudArea(mud))).toBeLessThan(0.5);
    expect(findPatches(back.mud)).toHaveLength(findPatches(mud).length);
  });

  test('validation drops broken pigs, clamps values and caps the herd', () => {
    const raw = {
      version: DOC_VERSION,
      pigs: [
        pig('ok', { size: 99, x: 1e6, heading: 100 }),
        { id: 'bad', seed: 'x', x: 0, z: 0, heading: 0 },
        null,
        pig('orphan', { motherId: 'nobody' }),
        pig('self', { motherId: 'self' }),
        ...Array.from({ length: 40 }, (_, i) => pig(`many${i}`)),
      ],
    };
    const doc = parseDoc(raw)!;
    expect(doc.pigs.length).toBeLessThanOrEqual(MAX_PIGS);
    const ok = doc.pigs.find((p) => p.id === 'ok')!;
    expect(ok.size).toBe(MAX_SIZE);
    expect(Math.abs(ok.x)).toBeLessThan(20);
    expect(Math.abs(ok.heading)).toBeLessThanOrEqual(Math.PI);
    expect(doc.pigs.find((p) => p.id === 'bad')).toBeUndefined();
    expect(doc.pigs.find((p) => p.id === 'orphan')!.motherId).toBeUndefined();
    expect(doc.pigs.find((p) => p.id === 'self')!.motherId).toBeUndefined();
    expect(parseDoc(pig('x', { size: 0 }))).toBeNull();
    expect(parseDoc({ version: DOC_VERSION, pigs: [pig('tiny', { size: 0.01 })] })!.pigs[0].size).toBe(MIN_SIZE);
  });

  test('wrong versions, shapes and bad mud are rejected', () => {
    expect(parseDoc(null)).toBeNull();
    expect(parseDoc({ version: 3, pigs: [] })).toBeNull();
    expect(parseDoc({ version: DOC_VERSION, pigs: 'no' })).toBeNull();
    expect(parseDoc({ version: DOC_VERSION, pigs: [], mud: 7 })).toBeNull();
  });

  test('a meadow saved before the river moved keeps its pigs but gets the new puddles', () => {
    // Arrange: version 1 mud was painted for the old map, so it may sit where the river now runs
    const oldMud = serializeDoc(withMud(emptyDoc(), new Uint8Array(emptyDoc().mud.length).fill(255))).mud;
    // Act
    const doc = parseDoc({ version: 1, pigs: [pig('kept')], mud: oldMud })!;
    // Assert
    expect(DOC_VERSION).toBe(2);
    expect(doc.version).toBe(DOC_VERSION);
    expect(doc.pigs.map((p) => p.id)).toEqual(['kept']);
    expect(doc.mud).toEqual(emptyDoc().mud);
  });

  test('duplicate and hostile ids are replaced', () => {
    const doc = parseDoc({ version: DOC_VERSION, pigs: [pig('a'), pig('a'), pig('<script>')] })!;
    const ids = doc.pigs.map((p) => p.id);
    expect(new Set(ids).size).toBe(3);
    expect(ids.every((id) => /^[\w-]+$/.test(id))).toBe(true);
  });

  test('a first visit has a mother and her piglet', () => {
    const d = defaultDoc();
    expect(d.pigs.some((p) => p.motherId && d.pigs.some((m) => m.id === p.motherId))).toBe(true);
  });
});

describe('undo / redo', () => {
  test('pigs and mud strokes undo and redo in order', () => {
    let h = createHistory(emptyDoc());
    const start = h.present;
    h = commit(h, addPig(h.present, pig('p')));
    const mud = new Uint8Array(h.present.mud);
    stampMud(mud, dabsAlong([{ x: 9, z: -6 }, { x: 12, z: -6 }], 0.6, 1));
    h = commit(h, withMud(h.present, mud));
    const painted = h.present;

    h = undo(h);
    expect(mudArea(h.present.mud)).toBeCloseTo(mudArea(start.mud), 5);
    expect(h.present.pigs).toHaveLength(1);
    h = undo(h);
    expect(h.present).toBe(start);
    expect(canUndo(h)).toBe(false);
    h = redo(redo(h));
    expect(h.present).toBe(painted);
    expect(canRedo(h)).toBe(false);
  });

  test('a new edit clears the redo stack', () => {
    let h = createHistory(emptyDoc());
    h = commit(h, addPig(h.present, pig('a')));
    h = undo(h);
    h = commit(h, addPig(h.present, pig('b')));
    expect(canRedo(h)).toBe(false);
    expect(h.present.pigs.map((p) => p.id)).toEqual(['b']);
  });
});
