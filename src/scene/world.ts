import * as THREE from 'three';

/**
 * One light rig shared by every material. The look is painted rather than
 * photographic: a warm sun over a soft two-tone ramp, with shade that turns
 * cool lavender instead of simply darker. Colours are linear-light.
 */

// the sun sits high to the upper-left and a little in front, so what the camera
// sees is lit and shadows fall to the right, like the references
export const SUN_DIR = new THREE.Vector3(-0.62, 0.74, 0.26).normalize();

// THREE.Color parses hex as sRGB and stores linear values (ColorManagement is on).
const linear = (hex: string) => new THREE.Color(hex);

export const PAPER_HEX = '#f4efe4';

export interface WorldUniforms {
  [name: string]: THREE.IUniform;
  uTime: THREE.IUniform<number>;
  uSunDir: THREE.IUniform<THREE.Vector3>;
  uSunColor: THREE.IUniform<THREE.Color>;
  uShadeColor: THREE.IUniform<THREE.Color>;
  uPaper: THREE.IUniform<THREE.Color>;
  uShadowMap: THREE.IUniform<THREE.Texture | null>;
  uShadowMatrix: THREE.IUniform<THREE.Matrix4>;
  uShadowUvPerMeter: THREE.IUniform<number>;
  uShadowDepthRange: THREE.IUniform<number>;
  uShadowEnabled: THREE.IUniform<number>;
  uWind: THREE.IUniform<number>;
  /** Where the mud is (R8, 10 cm cells over the tile). */
  uMudMask: THREE.IUniform<THREE.Texture | null>;
  /** The mud surface: r dent, g ripple height, b ripple velocity, a gloss. */
  uMudSurf: THREE.IUniform<THREE.Texture | null>;
  /** Marks on the grass: r mud stains and muddy hoofprints. */
  uMudStain: THREE.IUniform<THREE.Texture | null>;
  /** One texel of the mud surface, in uv. */
  uMudTexel: THREE.IUniform<THREE.Vector2>;
  /** Snouts nosing through the grass: xz, strength, radius. */
  uSnouts: THREE.IUniform<THREE.Vector4[]>;
  /** Pigs wading in the stream: xz, radius, strength. */
  uWaders: THREE.IUniform<THREE.Vector4[]>;
}

export const MAX_SNOUTS = 24;
export const MAX_WADERS = 8;

export function createWorldUniforms(): WorldUniforms {
  return {
    uTime: { value: 0 },
    uSunDir: { value: SUN_DIR.clone() },
    // multipliers on albedo: lit paint a touch warm, shade a soft lavender
    uSunColor: { value: linear('#fff7ea') },
    uShadeColor: { value: linear('#bdb9e3') },
    uPaper: { value: linear(PAPER_HEX) },
    uShadowMap: { value: null },
    uShadowMatrix: { value: new THREE.Matrix4() },
    uShadowUvPerMeter: { value: 0.02 },
    uShadowDepthRange: { value: 40 },
    uShadowEnabled: { value: 0 },
    uWind: { value: 1 },
    uMudMask: { value: null },
    uMudSurf: { value: null },
    uMudStain: { value: null },
    uMudTexel: { value: new THREE.Vector2(1 / 1024, 1 / 796) },
    uSnouts: { value: Array.from({ length: MAX_SNOUTS }, () => new THREE.Vector4()) },
    uWaders: { value: Array.from({ length: MAX_WADERS }, () => new THREE.Vector4()) },
  };
}
