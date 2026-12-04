# OINK — case study

*Draw a pig, paint some mud, let it wallow.*

OINK is MEADOW's closest sibling: the same painted 36 × 28 m tile on cream paper, the same camera, light, pen line and interface — with soft pink pigs instead of sheep, and mud. The farm itself is its own: warmer, yellower fields in a different pattern, with the river down the right side and the path down the left, a split-rail fence round the back and sides (pigs leave through the open front), and hay bales on the golden fields that pigs walk round and mud won't cover. An afternoon light (L) lowers the sun to the right and warms it, so the shadows run long. You draw a round loop and it puffs into a pig; the size of the loop decides how big and how round she is. Draw a tiny loop near her and it becomes her piglet, trotting behind in a wobbly line and copying what she does a beat later. Paint mud with the brush, and the pigs go and find it.

## What it had to feel like

The brief was a toy with one verb that feels good — wallowing — and a world that remembers it. So most of the work went into three things that have to agree with each other:

1. **The pig's body** — one soft, round, jiggly shape that reads as a pig at 40 px tall and still holds up in a close-up.
2. **The mud** — a surface that is painted rather than photoreal, but physically *there*: it dents, ripples, relaxes, and shows where pigs have been.
3. **The mud on the pig** — where it goes, how it dries, how it falls off, how the stream washes it away.

## Architecture

```
React UI (Chrome, SelectionOverlay, toasts)  ─┐
PointerInput / stroke analysis / DrawingOverlay ─┤→ OinkApp (commands, undo, persistence)
                                                │        │
                                    Store (immutable docs + history)
                                                │
Engine ── onFrame ──► PigManager ──► Herd (fixed 60 Hz, seeded)  ──► events: sound · stamp · flakes · gone
   │                     │  views: Pig (SDF mesh from worker, springs in the vertex shader, coat texture)
   │                     └► splats / flakes (instanced)
   ├── MudSurface (GPU ping-pong heightfield: dents, ripples, relax)   ◄── stamps
   ├── terrain material (mask + heightfield → painted mud, trampled ring, stained grass)
   └── PigShadows, PostPass
Sound (Web Audio oinks only, limiter)  ◄── herd sound events
```

- **The document is small and plain**: `{ version: 1, pigs: [{ id, seed, size, x, z, heading, motherId?, mud }], mud: <run-length base64 mask> }`. Everything else — what each pig is doing, how muddy each patch of skin is — lives in the simulation and is re-derived. Undo and redo are snapshots of that document, so a mud stroke and a new pig undo the same way.
- **The herd is deterministic.** A fixed-step 60 Hz simulation with per-pig seeded randomness. The same document and the same commands always play out the same way, which is what makes the unit tests and the scripted demo reliable.
- **The CPU mud mask is the truth; the GPU heightfield is the feel.** Gameplay (is this pig in mud? where are the patches? is the brush allowed here?) reads a 360 × 280 byte mask. The shader-side heightfield only adds motion — footprints, wallow dents, plop rings — and relaxes back over a few seconds.

## Decisions worth recording

### One SDF for body, head and snout
Pigs are built from a signed-distance field (body barrel + head + snout disc, smooth-unioned) meshed with surface nets in a Web Worker, five builds in all (piglet + four plumpnesses). Every pig of a build shares the mesh; individuality comes from seeded ears, tail curl, snout size and uniforms. Head turns happen in the vertex shader using a per-vertex head weight, so the neck stays soft rather than hinging.

The worker has a 10 s patience: if it doesn't answer (it failed to load, or the browser starved it), the build is meshed on the main thread instead. This was found the hard way — a Vite dev-server stall once left the meadow on "Shaping the pigs…" forever.

### Size → plumpness, and a piecewise loop mapping
A linear "diameter ÷ pig length" mapping left only a ~5 px band of loop sizes that made piglets on a laptop screen. The loop's ground diameter now goes through a piecewise curve (`sizeFromLoop`): loops up to ~2 m make piglets, ~3 m a normal pig, ~5.6 m the biggest, roundest one. On small screens the reading floor is 16 px per metre, so a finger-sized loop still makes something sensible.

### Outlines fill in
People draw a puddle by drawing its edge. When a Mud brush stroke comes back round near where it started (within 1.2 m, or 30 % of its size), goes at least 3 m round and encloses more than 1.2 m², everything inside is filled with mud on release — still skipping the path, the stream and the edge, and still inside the 200 m² cap. A half-loop or a squiggle stays a stroke. The fill is part of the same stroke, so one undo takes the whole puddle back.

### Recording a demo
The toolbar's red dot starts filming and the same button, now a red stop button with a running clock, ends it. The recorder never films the page: each frame it draws the WebGL canvas and the pen-line SVG into a 2D canvas and records that with `MediaRecorder` (MP4/H.264 where the browser can, else WebM), with the app's sound mixed in. So the wordmark, hints, toolbar and selection box can't end up in the video, and the toolbar can stay on screen to stop it and to switch tools mid-take. The pigs' blue hover and selection glow is drawn in WebGL, so it is switched off while filming. The sound track is cloned for each recording, so stopping one doesn't silence the app. A forgotten recording stops itself at 5 minutes (about 450 MB at 12 Mbit/s).

### Afternoon light
The light rig is one set of shared uniforms (sun direction and colour, shade colour, paper), and the shadow map is redrawn from the sun every frame, so a second preset is just different numbers: the sun at about 25° instead of 48°, from the right instead of the left, peach instead of white, with lilac-rose shade and warmer paper. A unit test keeps the midday preset identical to the original light and checks the afternoon shadows are more than twice as long as the things casting them.

### Piglets
A piglet keeps a mother id. Each step it targets a slot behind the pig in front of it (mum, or its older sister) with a little sideways sway, which is what makes the wobbly line. Short legs, so it scurries: its pace is always a good bit quicker than mum's actual speed when it is behind. When mum starts a copyable action (roll, graze, nap, shake) each piglet schedules the same action 0.4 s + 0.3 s × its place in line later — the "beat later". Orphans attach to the first grown pig that passes within 2.4 m.

### Standing on uneven ground
The worn path is a groove and the stream has banks, so a level body on fixed legs left trotters hovering or buried by up to 15 cm. Each frame a standing pig samples the ground under all four trotters, leans its body 70 % of the way into the slope, and stretches or shortens each leg for the rest. Measured afterwards, every trotter sits within about 1 cm of the ground; an end-to-end test keeps it that way.

### The coat
Each pig carries a 48 × 24 latitude/longitude mask (amount + wetness) sampled by the direction from the body centre to each vertex's rest position. Lying or rolling coats texels facing the ground; walking cakes the legs and spatters the low belly; splats leave spots. Wet mud dries over ~45 s (dark and glossy → lighter, matte and crackled), then flakes away texel by texel at varied rates so it breaks up in bits. The stream rinses it exponentially and the pig gives a happy shake that throws droplets.

## Testing

- **Unit (Vitest)** — stroke analysis, loop → size mapping, mud stamping, merging, blocked path/stream/edge, area cap, mask encoding, document validation (hostile ids, clamping, missing mothers, caps), undo/redo of pigs and mud strokes, coat accumulate/dry/flake/rinse/shake, herd determinism, piglet attachment, following and copying, wallowing, stream rinse, reduced motion, leaving; hay bales and fences placed clear of the path, stream and puddles, pigs walking round bales and never through them, no mud under a bale; the light presets; the recorder's format choice and clock.
- **Mesh** — every build's body is watertight (no edge used by only one triangle), and plumper builds really are rounder. This test exists because the plumpest pig's back once poked out of its meshing grid and rendered with a hole in it.
- **End to end (Playwright, Chromium with Metal ANGLE)** — renders; loop → pig at the drawn place and size; open scribble refused; piglet adoption and following; mud brush paints, merges, skips the path, undoes and redoes; a drawn outline fills in; R/G/W/N change the real simulation state and Remove trots off; drag-and-drop into mud muddies the trotters; trotters meet the ground on the sunken path; undo/redo/clear/reload; PNG download from the menu; the record button films until clicked again and downloads a video while the wordmark is hidden; L switches to afternoon light and it is remembered; sound toggle remembered across reloads; 24 pigs + 12 puddles; reduced motion; touch drawing. Run against both the dev server and the production build.

## Visual QA, and what it caught

Every change to the pig or the mud was looked at, not just tested: four-angle close-ups (`scripts/inspect.mjs`), gallery stills at the game camera (`scripts/gallery.mjs`) and the demo's frames (`scripts/verify-recording.mjs`). Looking caught things no assertion would have:

- **A hole in the biggest pig's back**: the plumpest build bulged past its meshing grid → bigger grid margins, plus the watertight test above.
- **Cream ovals on a pig lying on her back**: the trotter soles were flat discs, so each one lit up with the full gloss highlight at once → rounded toes.
- **One big cream blob on a muddy belly**: the wet-mud gloss was too broad on a round surface → tighter highlights, broken up by the mud's smear pattern into small dabs.
- **Thin slab ears**: → cupped, fleshy leaves, thicker at the root.
- **A blue outline that stayed on a pig in the demo**: the hover highlight, because the scripted cursor was left over her → the demo moves the cursor away.

## The demo

`scripts/demo.mjs` drives the real app in headless Chromium and records it with the app's own recorder (so the pen ink and the sound are in the file, as with the in-app record button): a quiet meadow; a big loop puffs into a pig; two tiny circles become her piglets; the big puddle is widened towards them with the brush; she's dropped in and rolls, splats flying, piglets trotting in after her to copy; then she wades through the stream and comes out pink, piglets following. 22.2 s, 1920 × 1080 at ~56 fps, stereo Opus audio (peaks at −14.7 dB). A 1280 × 720 copy is in `docs/media/`.

## What is not done

- **Not deployed.** The brief asked for `npx vercel --prod` only after the owner says so.
- **Sound is checked by measurement, not by ear.** The only sound is an oink (piglets oink higher); the squelches, snorts and splashes were taken out. The demo's audio track is present and not clipping, but no one has listened to the new oink yet.
- **Pigs are small at the game camera.** At 1440 × 900 a grown pig is about 40–60 px long; the silhouette reads, but faces and ears are only legible in close-up. Same scale as MEADOW's sheep, kept on purpose.
- **Mobile is drawn but lightly tested**: touch drawing has an end-to-end test; the portrait framing (inherited from MEADOW) puts a cloud over the stream.
- **Recording frame rate depends on the machine.** The demo film came out at ~56 fps; a headless check of the record button at full resolution managed only ~9 fps. In a normal browser window it should be close to the demo's, but long recordings on slow machines will be choppy.
- **Slow first loads under heavy machine load** were seen during testing (dev server, and once against the production build, while other apps had the machine at a load average of 20–30). The worker fallback means pigs always appear eventually; the root cause of the stalls isn't pinned down.
