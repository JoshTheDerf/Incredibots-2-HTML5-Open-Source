# Botsmith

![Botsmith](branding/thumbnail.png)

**Build and control your own robots.**

Botsmith is a physics sandbox that runs in the browser. You put together
circles, boxes, triangles and polygons with fixed, rotating and sliding joints,
add thrusters, cannons and bombs, and give each motor, piston and thruster a
key. Then press **Play** and drive it yourself, with your keyboard or the
on-screen buttons on a phone. There are tutorial levels, a challenge editor with win and lose
conditions, replays you can record and share, a Community gallery, and saves on
your [RingStack](https://ringstack.co/) account.

It's a rebuild of the open-source **IncrediBots 2** (see
[Attribution](#attribution)), and it still loads IncrediBots 2, IncrediBots 2 CE
and IncrediBots 3 save codes and files (`.ibro` robots, `.ibre` replays, `.ibch`
challenges).

## Tech

- **TypeScript**, built with **Vite**
- **Vue 3 + Pinia + Nuxt UI 4** for the interface (`src/ui`)
- **PixiJS v8** for rendering (`src/ui/renderer`, `src/Game/Draw.ts`)
- A headless, renderer-free game core (`src/core`) on top of ported **Box2D**
  physics (Box2DFlash 2.0 and 2.1a ports, plus an optional Box2D v3 WebAssembly
  engine)
- **Vitest** for tests

The art and sound are all original. The UI is plain CSS, the sky and terrain
are drawn in code, sounds and music are synthesized with the Web Audio API, and
the logo is in [`branding/`](branding/).

## Development

```bash
npm install
npm run dev        # Vite dev server (served under /ib2/)
npm run gate       # typecheck + core-purity checks + tests
npm run test       # tests only
npm run build      # production build -> dist/
npm run preview    # serve the production build locally
```

`npm run gate` runs `vue-tsc`, the core-purity checks (the game core must not
import the UI or renderer, and must load in plain Node), and the Vitest suite.

## Publishing

### RingStack

Botsmith is published on the RingStack game portal. Game metadata (title,
tagline, thumbnail, achievements, leaderboards and cosmetics catalogue) lives in
[`ringstack.json`](ringstack.json).

```bash
npm run publish:ringstack
```

This builds with `npm run build:ringstack` (output in `dist-ringstack/`) and
uploads it with the RingStack CLI.

A GitHub Actions workflow (`.github/workflows/deploy.yml`) also builds `dist/`
and publishes it to GitHub Pages.

## Project layout

| Path | What |
| --- | --- |
| `src/ui` | Vue app: components, panels, Pinia store, renderers, sound |
| `src/core` | Headless game core (state, commands, serialization, sim loop) |
| `src/Parts`, `src/Box2D*`, `src/enginebox2d3` | Parts and physics engines |
| `src/Game`, `src/Gui`, `src/General` | Code ported from the original game (some kept as porting reference only) |
| `resource/*.dat` | Demo robot/replay and built-in challenge data |
| `branding/` | Logo and store thumbnail (SVG sources + PNG) |
| `test/` | Vitest suites |
| `docs/` | Architecture and porting notes |

## Attribution

Botsmith is built on **IncrediBots 2**, the physics robot-building game created
by **Grubby Games** and published by **Big Fish Games**, whose source code was
released as open source under the **MIT license** (Copyright © 2010 Big Fish
Games, Inc.). IncrediBots was designed by Ryan Clark, programmed by Oliver
Trujillo, with art by Matt Parry, and is built on Erin Catto's
[Box2D](https://box2d.org/) via its Flash port.

Botsmith also includes features and save-code compatibility from
**IncrediBots 2 Community Edition** (© 2010 **IncrediFriends**) and reads
IncrediBots 3 save codes. The tutorial and built-in challenge levels come from
the original games and their community.

The original copyright and permission notices are reproduced in
[`LICENSE.md`](LICENSE.md). In-game credits are under **About → Credits**.

Botsmith ships none of the original games' artwork, logos or audio; its art,
logo, sounds and music are original.

### Trademarks

"IncrediBots" is a trademark of its respective owners and is used here only to
describe Botsmith's origins and file compatibility. Botsmith is an independent
project and is **not affiliated with, sponsored by or endorsed by** Grubby Games,
Big Fish Games or IncrediFriends.

## License

Botsmith is distributed under the same MIT-style terms as the projects it
derives from; see [`LICENSE.md`](LICENSE.md), which carries their notices.
