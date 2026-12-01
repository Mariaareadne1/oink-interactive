# OINK

**Draw a pig, paint some mud, let it wallow.**

A small painted meadow in the browser. Draw a round loop on the grass and it puffs into a soft pink pig — a big loop makes a big, very round pig; a tiny loop near her makes a piglet that trots along behind and copies what she does. Paint mud with the Mud brush and the pigs go and find it: they wallow, get muddy, dry out, flake, and rinse off in the stream.

OINK is the sibling of [MEADOW](https://github.com/Mariaareadne1/meadow-interactive): the same painted world and interface, with pigs and mud instead of sheep.

> Work in progress — see [PROGRESS.md](PROGRESS.md).

## Run it

```bash
npm install
npm run dev          # http://localhost:5610
```

## Controls

| | |
|---|---|
| Draw a closed loop | a pig (size sets size and roundness) |
| Small loop near a grown pig | her piglet |
| Mud brush | paint mud (not on the path, stream or tile edge) |
| Drag a pig | carry it; drop it in mud for a plop |
| R · G · W · N | roll · graze · wander · nap |
| Delete | trots off the tile edge |
| Tab | next pig |
| ⌘Z · ⇧⌘Z | undo · redo |
| H | hide interface |

## Stack

Vite, TypeScript, plain Three.js with custom `ShaderMaterial`s, React for the interface only. Vitest and Playwright for tests.

MIT licensed.
