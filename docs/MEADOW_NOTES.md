# Notes from studying MEADOW (the template)

OINK is a fork of MEADOW (`~/Development/meadow`, MIT, same author) with the sheep replaced by pigs and mud added. These notes record what was kept, what was dropped, and the lessons worth carrying over.

## Kept almost as-is

| Area | MEADOW files | Notes |
|---|---|---|
| Painted tile | `scene/terrainHeight.ts`, `terrain.ts`, `shaderChunks.ts`, `world.ts`, `camera.ts`, `noise.ts` | Analytic ground height (stream bed, worn path), Voronoi parcels on a warped plane, dry-brush `paintEdge`, `paintLight` (two-tone ramp, lavender shade), `castLight` (12-tap PCSS-ish). The terrain fragment shader gains a mud layer. |
| Details and props | `details.ts`, `props.ts`, `streamLife.ts`, `sdf.ts`, `wool.ts` → `puffs.ts` | Tufts and flowers learn to hide in mud and flatten around it; trees and clouds unchanged. |
| Engine | `engine/Engine.ts`, `post.ts`, `shadows.ts` | Fixed-step override for tests/recording, dynamic resolution by median frame time, context-loss handlers in `App.tsx`. |
| Interaction | `interaction/stroke.ts`, `DrawingOverlay.ts`, `PointerInput.ts`, `terrainRay.ts` | Coalesced pointer events, smoothing, closed-loop test, exact ray-march onto the analytic ground. |
| State | `state/history.ts`, `store.ts`, `persistence.ts`, `document.ts` | Immutable docs, undo/redo of snapshots, validated parsing of untrusted JSON. |
| Capture | `capture/recorder.ts` | Composites the SVG ink into the recorded frames (canvas-only recording loses it). |
| Tooling | `playwright.config.ts`, `scripts/*.mjs` | Chromium with `--use-angle=metal`; SwiftShader is far too slow. |

## Dropped

Sheep customisation (`customize.ts`, `accessories.ts`, `profile.ts`, `DressCard`, `SheepCard`, `PaintedTile`, `PaintDaub`, `cardImage.ts`, `portrait.ts`, `HoverName`), the Move tool, rotate, duplicate, and the jump/leapfrog logic. The sheep's wool puff mesher survives only for trees and clouds.

## Replaced

- **Sheep → pig.** MEADOW meshes many parts (fleece, neck, head, topknot, thighs…) separately in a worker. A pig wants its head to *melt* into its body, so OINK meshes body + head + snout as one SDF surface and moves the head in the vertex shader with a baked per-vertex head weight. Ears, legs and the curly tail are separate small meshes.
- **Behaviour.** MEADOW's controller ran on frame dt. OINK runs a fixed 60 Hz seeded simulation, so a scripted sequence of inputs replays identically (tests, demo).
- **Formation.** MEADOW paints a sheep in with brush strokes over 1.25 s. A pig *puffs* into being with a 0.4 s squash-pop and an oink.

## Lessons carried over (from MEADOW and its siblings)

- `new THREE.Color('#hex')` already stores linear values — don't `srgb()` it again.
- Things that are still forming must stay pickable.
- Canvas-only recording loses the SVG ink: composite it.
- Benchmark with back-to-back frames and a GPU sync, and say what else the machine was doing.
- Measure layout without CSS transforms (selection bar).
- Tests and scripts drive the app through `window.__oink`, never `/src` imports, so they also work against the production build.
