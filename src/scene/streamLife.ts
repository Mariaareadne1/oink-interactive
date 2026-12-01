import * as THREE from 'three';
import { STREAM_HALF_WIDTH, streamX, terrainHeight, TILE } from './terrainHeight';
import { seededRandom } from './noise';
import { LIGHTING_GLSL, NOISE_GLSL, WORLD_UNIFORMS_GLSL } from './shaderChunks';
import type { WorldUniforms } from './world';

/**
 * A few leaves and blossom petals riding the stream: they drift downstream
 * (toward the viewer), quicker in the middle than at the edges, turning slowly
 * and bobbing, and slip off the end of the tile to come round again.
 */

interface Floater { mesh: THREE.Mesh; u: number; z: number; speed: number; spin: number; phase: number }

const vertex = /* glsl */ `
varying vec3 vWorld;
varying vec2 vUv;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const fragment = /* glsl */ `
${WORLD_UNIFORMS_GLSL}
${NOISE_GLSL}
${LIGHTING_GLSL}
uniform vec3 uColor;
varying vec3 vWorld;
varying vec2 vUv;
void main() {
  // a painted vein down the middle, a little darker at the edges
  float vein = smoothstep(0.035, 0.0, abs(vUv.y - 0.5)) * step(0.1, vUv.x) * step(vUv.x, 0.9);
  vec3 albedo = uColor * (0.92 + 0.12 * vnoise(vUv * 9.0)) * (1.0 - vein * 0.18);
  vec3 col = paintLight(albedo, vec3(0.0, 1.0, 0.0), castLight(vWorld, 0.03), 1.0, 0.3);
  gl_FragColor = vec4(col, 1.0);
}
`;

function leafGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.18, 0);
  shape.quadraticCurveTo(0, 0.11, 0.18, 0);
  shape.quadraticCurveTo(0, -0.11, -0.18, 0);
  const geo = new THREE.ShapeGeometry(shape, 8);
  geo.rotateX(-Math.PI / 2);
  // ShapeGeometry's uvs are positions: normalise to 0..1 for the vein
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) + 0.18) / 0.36, (uv.getY(i) + 0.11) / 0.22);
  return geo;
}

const COLOURS = ['#7fb34f', '#9cc25a', '#d9b44a', '#e8a7b7', '#f0c3cd', '#88b955'];

export interface StreamLife {
  group: THREE.Group;
  update(dt: number): void;
}

export function createStreamLife(world: WorldUniforms, count = 9): StreamLife {
  const group = new THREE.Group();
  group.name = 'stream-life';
  const geo = leafGeometry();
  const rand = seededRandom(91);
  const floaters: Floater[] = [];
  for (let i = 0; i < count; i++) {
    const colour = COLOURS[i % COLOURS.length];
    const petal = colour.startsWith('#e') || colour.startsWith('#f');
    const mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({ uniforms: { ...world, uColor: { value: new THREE.Color(colour) } }, vertexShader: vertex, fragmentShader: fragment, side: THREE.DoubleSide }),
    );
    mesh.scale.setScalar(petal ? 0.7 : 1.0 + rand() * 0.45);
    group.add(mesh);
    floaters.push({
      mesh,
      u: (rand() * 2 - 1) * 0.6,
      z: -TILE.halfZ + rand() * TILE.halfZ * 2,
      speed: 0.45 + rand() * 0.25,
      spin: (rand() - 0.5) * 0.8,
      phase: rand() * 10,
    });
  }

  const place = (f: Floater, t: number) => {
    const x = streamX(f.z) + f.u * STREAM_HALF_WIDTH * 0.8;
    const edge = Math.min(1, (TILE.halfZ - 0.8 - Math.abs(f.z)) / 1.5);
    f.mesh.position.set(x, terrainHeight(x, f.z) + 0.015 + 0.008 * Math.sin(t * 2 + f.phase), f.z);
    f.mesh.visible = edge > 0;
    f.mesh.scale.setScalar(Math.max(0.001, edge) * (f.mesh.userData.size ?? (f.mesh.userData.size = f.mesh.scale.x)));
  };
  let time = 0;
  floaters.forEach((f) => place(f, 0));

  return {
    group,
    update(dt: number) {
      time += dt;
      for (const f of floaters) {
        f.z += f.speed * (1 - 0.45 * f.u * f.u) * dt;
        f.u += Math.sin(time * 0.5 + f.phase) * 0.04 * dt; // eddies nudge it side to side
        f.u = Math.max(-0.75, Math.min(0.75, f.u));
        if (f.z > TILE.halfZ) f.z = -TILE.halfZ;
        f.mesh.rotation.y += f.spin * dt;
        place(f, time);
      }
    },
  };
}
