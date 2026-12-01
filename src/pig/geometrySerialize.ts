import * as THREE from 'three';
import type { PigGeometries } from './pigGeometry';

interface PackedAttribute { array: Float32Array; itemSize: number }
export interface PackedGeometry {
  attributes: Record<string, PackedAttribute>;
  index: Uint32Array | null;
}
export type PackedPig = Record<keyof PigGeometries, PackedGeometry>;

export function serializeGeometries(g: PigGeometries): PackedPig {
  const out = {} as PackedPig;
  for (const [name, geo] of Object.entries(g) as [keyof PigGeometries, THREE.BufferGeometry][]) {
    const attributes: Record<string, PackedAttribute> = {};
    for (const [key, attr] of Object.entries(geo.attributes)) {
      const a = attr as THREE.BufferAttribute;
      attributes[key] = { array: new Float32Array(a.array as ArrayLike<number>), itemSize: a.itemSize };
    }
    const index = geo.getIndex();
    out[name] = { attributes, index: index ? new Uint32Array(index.array as ArrayLike<number>) : null };
  }
  return out;
}

export function deserializeGeometries(p: PackedPig): PigGeometries {
  const out = {} as PigGeometries;
  for (const [name, packed] of Object.entries(p) as [keyof PigGeometries, PackedGeometry][]) {
    const geo = new THREE.BufferGeometry();
    for (const [key, a] of Object.entries(packed.attributes)) geo.setAttribute(key, new THREE.BufferAttribute(a.array, a.itemSize));
    if (packed.index) geo.setIndex(new THREE.BufferAttribute(packed.index, 1));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    out[name] = geo;
  }
  return out;
}
