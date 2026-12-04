# Progress

| Milestone | State |
|---|---|
| 0 · repo, study notes, art direction | done |
| 1 · meadow tile with starting mud | done |
| 2 · the pig | done — one watertight SDF body/head/snout, cupped ears, rounded trotters, curly tail; five builds; springs for belly, ears and tail; legs fit uneven ground |
| 3 · drawing → pig, piglets, wandering | done — piecewise loop → size; piglets adopt, follow in a line, copy mum a beat later; orphans attach |
| 4 · mud surface + brush | done — CPU mask (blocked on path/stream/edge, merged strokes, area and patch caps) + GPU heightfield |
| 5 · muddiness on pigs | done — coat mask, legs caked, wallow, splats, drying/crackle/flaking, stream rinse + shake |
| 6 · actions, UI, persistence, sound, capture | done — R/G/W/N, drag/drop into mud, undo/redo, save/load/export/import, PNG, video with ink and sound |
| 7 · polish, demo film, docs | done — scripted 22 s demo through the app's recorder, gallery stills, case study |
| 8 · a farm of its own | done — yellower fields, river right/path left, outline-filled puddles, fences and hay bales, afternoon light (L), start/stop video recording from the toolbar |

## Test status

- Unit (Vitest): 79 tests.
- End to end (Playwright, Chromium + Metal ANGLE): 16 tests, run against the dev server and the production build.
- Typecheck, lint and production build clean.

## Known gaps

See the end of [CASE_STUDY.md](CASE_STUDY.md#what-is-not-done). In short: not deployed (waiting for the owner), sound verified by measurement rather than by ear, pigs small at the game camera by design, mobile portrait framing inherited from MEADOW.
