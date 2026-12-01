/// <reference lib="webworker" />
import { buildPigGeometries } from './pigGeometry';
import { serializeGeometries } from './geometrySerialize';

// Meshing a pig's body takes a few hundred milliseconds; it runs here so the meadow keeps rendering.
self.onmessage = (event: MessageEvent<{ build: number }>) => {
  try {
    const packed = serializeGeometries(buildPigGeometries(event.data.build));
    const transfer = Object.values(packed).flatMap((p) => [
      ...Object.values(p.attributes).map((a) => a.array.buffer),
      ...(p.index ? [p.index.buffer] : []),
    ]);
    (self as unknown as Worker).postMessage({ build: event.data.build, packed }, transfer as Transferable[]);
  } catch (error) {
    (self as unknown as Worker).postMessage({ build: event.data.build, error: String(error) });
  }
};
