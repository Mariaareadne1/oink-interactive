# OINK — art direction

OINK lives in **MEADOW's painted world**: the same 36 × 28 m tile of countryside floating on cream paper, the same elevated three-quarter camera, the same gouache light whose shade turns lavender instead of grey. Nothing about the place changes except that it now has **mud** in it and **pigs** on it. Someone who has played MEADOW should recognise the field at a glance.

## What we keep from MEADOW (unchanged)

- The ragged dry-brush tile edge breaking into specks on paper.
- Field parcels with flowing borders, hedgerows on some edges, long dry-brush strokes, pigment stipple and pale flecks.
- The sandy path, the stream down the left side, puff trees (one blossom tree by the stream), clouds drifting along the far edge and dissolving.
- One light model for everything (`paintLight` + `castLight`): warm sun from the upper left, lavender shade, real cast shadows with a contact-hardening penumbra.
- The interface: Inter Tight + Fraunces italic wordmark, cream chips, the thin blue selection box, cream pen line, gentle "shiver away" for refused strokes.

## The palette, side by side

Hex values are sRGB as painted; shaders convert with `srgb()` or `new THREE.Color('#hex')` (which already stores linear values).

| | MEADOW | OINK adds |
|---|---|---|
| Paper | `#f4efe4` | — |
| Sun / shade multipliers | `#fff7ea` / `#bdb9e3` | — |
| Fields | fresh `#87b852`, spring `#9ebf54`, sage `#8fb361`, pale `#a8c461`, hay `#d1bf61` | — |
| Hedge | `#4d8740` | — |
| Path / stream | sand `#e6d19e`, deep `#4578b8`, shallow `#78b3e0` | — |
| The hero | wool cream `#f7f0e0`, face charcoal `#4d4242` | **pig pink `#f2b0a4`** |
| | | light side peach `#f9c8ad` |
| | | creases and belly shadow rose `#e2898c` |
| | | snout, ears (deeper, blushier) `#ec9a95`, inner ear `#e57f88` |
| | | trotters `#a86f68`, eyes `#2b2224` with a cream catchlight |
| The new ground | — | **wet mud chocolate `#5b3a26`**, deep umber `#3e2718` |
| | | cocoa swirls `#8b5f3f`, glossy highlight `#f6e6cc` |
| | | soft dark rim `#47301f`, trampled grass `#6e7f3f` |
| | | dry mud on a pig `#ad8b6d`, crackle `#7b5a42` |
| | | muddy hoofprint on grass `#6b5a3a` (at ~40 % over the green) |

## The pigs

- **Shape before detail.** A soft pink barrel that is almost a ball, on four short tapered stubs. Belly and bum are the biggest masses; the head melts into the body with barely any neck; the snout is a flat round disc.
- **Bigger is rounder.** The drawn circle sets size *and* plumpness: the body widens and deepens much more than it lengthens. Piglets are tiny, round and big-headed.
- **One colour.** Classic pink only. Variation comes from size, plumpness, ear size and floppiness, tail curl and snout size.
- **Painted, not plastic.** Pink in sun is peachy and warm; pink in shade becomes a dusty mauve through the lavender ramp; creases (under the belly, behind the ears, where the head meets the body) are rosier; a faint fuzz of warm light lives on the sunlit silhouette. No specular highlight on skin — only the snout gets a soft painted dab.
- **Everything jiggles.** The belly wobbles a beat after the legs stop; ears flop; the tail springs.

## The mud

- **Painted, never photoreal**: warm chocolate and umber laid in flat-ish, with a few chunkier lighter cocoa swirls, a soft darker rim where it meets the grass, and a ring of flattened, darker trampled grass beyond it.
- **Wet means glossy**: highlights are quantised soft dabs in a pale cream, not a specular hotspot. Fresh mud (just painted, just stirred) is extra glossy; settled mud is calmer.
- **It remembers**: footprints, wallows and rings are real dents in a heightfield, so the highlights slide across them as they relax.
- **On a pig**: wet mud is dark chocolate with a glossy dab; drying mud turns lighter, matte and faintly crackled, then breaks up and flakes away in bits until the pink shows again.

## What we don't do

No customisation, no colours, no accessories, no fences, no scores, no weather. If something is missing, make the pigs rounder and the mud squelchier.
