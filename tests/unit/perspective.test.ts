import { describe, expect, test } from 'vitest';
import * as THREE from 'three';
import { createCamera, frameCamera } from '../../src/scene/camera';
import { raycastTerrain, screenToTerrain } from '../../src/interaction/terrainRay';
import { clampToMeadow, edgeDistance, isInMeadow, MEADOW_BOUNDS, streamX, terrainHeight, TILE } from '../../src/scene/terrainHeight';

const SHEEP_TOP = 0.62 * 2.1;

function setup(w = 1440, h = 900) {
  const camera = createCamera();
  frameCamera(camera, w, h);
  return { camera, rect: { left: 0, top: 0, width: w, height: h } };
}

/**
 * Projected pixel size of a sheep standing at (x, z), measured across the
 * screen (an aerial camera sees near sheep more from above, so vertical
 * extent is not a fair measure of distance).
 */
function projectedHeight(camera: THREE.PerspectiveCamera, h: number, x: number, z: number): number {
  const y = terrainHeight(x, z) + SHEEP_TOP / 2;
  const a = new THREE.Vector3(x - 0.6, y, z).project(camera);
  const b = new THREE.Vector3(x + 0.6, y, z).project(camera);
  return ((b.x - a.x) / 2) * h * camera.aspect;
}

const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => new THREE.Vector3(sx * TILE.halfX, 0, sz * TILE.halfZ));

describe('camera framing', () => {
  test('landscape: the whole tile fits with a margin of paper', () => {
    const { camera } = setup();
    for (const c of corners) {
      const p = c.clone().project(camera);
      expect(Math.abs(p.x)).toBeLessThanOrEqual(0.87);
      expect(Math.abs(p.y)).toBeLessThanOrEqual(0.87);
    }
  });

  test('the camera looks down at the tile from above and in front', () => {
    const { camera } = setup();
    expect(camera.position.y).toBeGreaterThan(15);
    expect(camera.position.z).toBeGreaterThan(TILE.halfZ);
  });

  test('portrait: the camera turns so the tile fills the height of the screen', () => {
    const { camera } = setup(390, 844);
    expect(Math.abs(camera.rotation.y)).toBeCloseTo(Math.PI / 2, 5);
    let maxY = 0;
    for (const c of corners) maxY = Math.max(maxY, Math.abs(c.clone().project(camera).y));
    expect(maxY).toBeGreaterThan(0.6);
    expect(maxY).toBeLessThanOrEqual(0.83);
  });
});

describe('screen to ground', () => {
  test('rays hit the terrain surface exactly and project back to the same pixel', () => {
    const { camera, rect } = setup();
    for (const [sx, sy] of [[720, 450], [400, 650], [1100, 300], [720, 700]]) {
      const hit = screenToTerrain(camera, rect, sx, sy);
      expect(hit, `${sx},${sy}`).not.toBeNull();
      expect(hit!.y).toBeCloseTo(terrainHeight(hit!.x, hit!.z), 3);
      expect(edgeDistance(hit!.x, hit!.z)).toBeGreaterThan(0);
      const back = hit!.clone().project(camera);
      expect(((back.x + 1) / 2) * rect.width).toBeCloseTo(sx, 0);
      expect(((1 - back.y) / 2) * rect.height).toBeCloseTo(sy, 0);
    }
  });

  test('the paper around the tile is not ground', () => {
    const { camera, rect } = setup();
    for (const [sx, sy] of [[20, 20], [1420, 880], [30, 450]]) {
      const hit = screenToTerrain(camera, rect, sx, sy);
      expect(!hit || edgeDistance(hit.x, hit.z) < 0).toBe(true);
    }
  });

  test('a ray that starts underground reports no hit', () => {
    const o = new THREE.Vector3(0, terrainHeight(0, -2) - 1, -2);
    expect(raycastTerrain(o, new THREE.Vector3(0, -1, 0))).toBeNull();
  });

  test('ground intersections stay valid after a resize', () => {
    const { camera, rect } = setup();
    const before = screenToTerrain(camera, rect, 720, 500)!;
    frameCamera(camera, 800, 1000);
    const p = before.clone().project(camera);
    const after = screenToTerrain(camera, { left: 0, top: 0, width: 800, height: 1000 }, ((p.x + 1) / 2) * 800, ((1 - p.y) / 2) * 1000)!;
    expect(after.distanceTo(before)).toBeLessThan(0.05);
    expect(rect.width).toBe(1440);
  });
});

describe('perspective', () => {
  test('a sheep at the far side of the tile looks clearly smaller than at the near side', () => {
    const { camera } = setup();
    const near = projectedHeight(camera, 900, 2, MEADOW_BOUNDS.halfZ);
    const far = projectedHeight(camera, 900, 2, -MEADOW_BOUNDS.halfZ);
    expect(near / far).toBeGreaterThan(1.3);
    expect(far).toBeGreaterThan(25); // still a readable character
  });

  test('apparent size falls off continuously along a drag path away from the camera', () => {
    const { camera } = setup();
    let prev = Infinity;
    for (let z = MEADOW_BOUNDS.halfZ; z > -MEADOW_BOUNDS.halfZ; z -= 1) {
      const h = projectedHeight(camera, 900, 3, z);
      expect(h).toBeLessThan(prev);
      prev = h;
    }
  });

  test('every point of the meadow bounds is in frame', () => {
    const { camera } = setup();
    for (const [x, z] of [[-MEADOW_BOUNDS.halfX, -MEADOW_BOUNDS.halfZ], [MEADOW_BOUNDS.halfX, MEADOW_BOUNDS.halfZ], [0, 0]]) {
      const p = new THREE.Vector3(x, terrainHeight(x, z), z).project(camera);
      expect(Math.abs(p.x)).toBeLessThan(1);
      expect(Math.abs(p.y)).toBeLessThan(1);
    }
  });
});

describe('meadow bounds', () => {
  test('sheep are kept out of the stream and off the edge', () => {
    for (let z = -12; z <= 12; z += 0.5) {
      const [x, cz] = clampToMeadow(streamX(z), z);
      expect(isInMeadow(x, cz)).toBe(true);
    }
    const [x, z] = clampToMeadow(99, -99);
    expect(isInMeadow(x, z)).toBe(true);
  });
});
