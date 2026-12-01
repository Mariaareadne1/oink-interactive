# OINK — case study

*Draw a pig, paint some mud, let it wallow.*

OINK is MEADOW's closest sibling: the same painted 36 × 28 m tile on cream paper, the same camera, light, pen line and interface — with soft pink pigs instead of sheep, and mud. You draw a round loop and it puffs into a pig; the size of the loop decides how big and how round she is. Draw a tiny loop near her and it becomes her piglet, trotting behind in a wobbly line and copying what she does a beat later. Paint mud with the brush, and the pigs go and find it.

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
Sound (Web Audio, formant voices, limiter)  ◄── herd sound events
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

### Piglets
A piglet keeps a mother id. Each step it targets a slot behind the pig in front of it (mum, or its older sister) with a little sideways sway, which is what makes the wobbly line. Short legs, so it scurries: its pace is always a good bit quicker than mum's actual speed when it is behind. When mum starts a copyable action (roll, graze, nap, shake) each piglet schedules the same action 0.4 s + 0.3 s × its place in line later — the "beat later". Orphans attach to the first grown pig that passes within 2.4 m.

### The coat
Each pig carries a 48 × 24 latitude/longitude mask (amount + wetness) sampled by the direction from the body centre to each vertex's rest position. Lying or rolling coats texels facing the ground; walking cakes the legs and spatters the low belly; splats leave spots. Wet mud dries over ~45 s (dark and glossy → lighter, matte and crackled), then flakes away texel by texel at varied rates so it breaks up in bits. The stream rinses it exponentially and the pig gives a happy shake that throws droplets.

## Testing

- **Unit (Vitest)** — stroke analysis, loop → size mapping, mud stamping, merging, blocked path/stream/edge, area cap, mask encoding, document validation (hostile ids, clamping, missing mothers, caps), undo/redo of pigs and mud strokes, coat accumulate/dry/flake/rinse/shake, herd determinism, piglet attachment, following and copying, wallowing, stream rinse, reduced motion, leaving.
- **End to end (Playwright, Chromium with Metal ANGLE)** — renders; loop → pig at the drawn place and size; open scribble refused; piglet adoption and following; mud brush paints, merges, skips the path, undoes and redoes; R/G/W/N change the real simulation state and Remove trots off; drag-and-drop into mud muddies the trotters; undo/redo/clear/reload; PNG download; sound toggle remembered across reloads; 24 pigs + 12 puddles; reduced motion; touch drawing. Run against both the dev server and the production build.

## What is not done

*(kept honest — see PROGRESS.md for the live list)*
