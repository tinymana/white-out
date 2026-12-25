# WHITEOUT: Beneath the Ice

A snowboard courier game for the browser, by Tiny Mana Studios. It is 2094, it has been winter for twenty-three years, and someone has to carry the insulin.

![Carving on the Gate Run](docs/shots/carve.jpg)

This is milestone 1: one mountain, three routes, and the complete courier loop. See [Status](#status) for exactly what exists.

## Run it

Needs Node 20.19 or newer.

```bash
npm install
npm run dev        # play at the address it prints
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server with live reload |
| `npm run build` | Type-check and build to `dist/` |
| `npm run preview` | Serve `dist/` locally |
| `npm run build:single` | One self-contained file, `dist-single/whiteout.html`, that opens by double-clicking |
| `npm test` | Simulation, content, economy and save tests (about 30 s) |
| `npm run e2e` | Plays the whole loop in a real browser through the real menus |
| `npm run e2e:devices` | Touch, gamepad and phone layout playtest |
| `npm run check` | Lint, types, tests and build in one go |
| `npm run release` | Runs `check`, then refreshes `play/`, the copy GitHub Pages serves |
| `npm run e2e:pages` | Serves the repository the way GitHub Pages does and starts a run from the public address |

The browser playtests use an installed Google Chrome. Run `npm run build` first, and set `CHROME=/path/to/chrome` if it is not found.

## Controls

| Action | Keyboard | Gamepad | Touch |
| --- | --- | --- | --- |
| Steer | A D or ← → | Left stick, D-pad | Drag the left pad sideways |
| Tuck (faster) | W or ↑ | RT, or stick forward | Push the pad up |
| Brake | S or ↓ | LT, or stick back | Pull the pad down |
| Jump | Hold and release Space | A | Jump |
| Boost | Shift | RB | Boost |
| Grab, or press on the snow | F or J | X | Grab |
| Get up early after a crash | E | B | |
| Back to last relay | R | Y | Relay |
| Pause | Esc or P | Menu | Pause |
| Look around | Drag with the mouse | Right stick | |

Every key and button can be changed in Settings, Controls.

### Tricks

Tricks are optional. The full list is under **Tricks** on the title screen, in the hub menu and on pause, shown with your own controls.

| Trick | How | Points |
| --- | --- | --- |
| Spin | Steer in the air. Steer while loading the jump to spin faster | 180 is 200, 360 is 500, 540 is 900, 720 is 1,400 |
| Flip | Press tuck (front) or brake (back) in the air. With a spin it becomes a Misty or Rodeo | 700, double 2,200 |
| Grab | Hold grab: Indy, or with a direction Melon, Stalefish, Nose, Tail | 150, plus 260 a second |
| Grind | Ride or land on a pipe, log or girder. Steer round into a boardslide | 45 a metre, 75 for a boardslide |
| Press | Hold grab on the snow. Tuck as well for a nose press | 170 a second |
| Close call | Pass within a metre of a tree or rock at speed | 120 |

Each trick landed before the bar runs out adds one to the multiplier, up to 8. Carving slows the bar. The chain banks when the bar empties and is lost in a crash; banked points are safe. Timing a spin or flip to finish on its own is a perfect landing, worth 30% more. A sketchy landing is worth half, and repeats pay less.

Banked style adds credits to a delivery, up to three quarters of the contract. Most contracts also carry a dare for a flat bonus. Violet lights mark every jump and rail on the mountain and on the map. Points and dares are in `src/data/tricks.ts`; jumps and rails are placed in `src/data/mountain.ts`.

**How the board works.** Steering turns the board, and the edge then pulls you round to follow it. While the snow can hold what you ask for, that is a clean carve: it keeps your speed and recharges the cell. Ask for more and it breaks into a skid, which sprays snow and scrubs speed. Ice holds much less. Boost drains the same cell that heats your suit, so an empty cell means you get cold faster.

## Put it online

`npm run build` writes a static site to `dist/` with relative paths, so it works from any host or sub-folder. There is no server, account or API key.

- **GitHub Pages, from the branch (how this repository is set up now):** run `npm run release`, commit and push. Pages serves the source files, which a browser cannot run, so `index.html` hands visitors to the built copy in `play/`. **Every push to `main` goes live**, and `play/` only changes when you run `npm run release`.
- **GitHub Pages, from Actions:** if you switch Pages to "GitHub Actions" in the repository settings, publish by running the "Publish to GitHub Pages" workflow by hand. Pushing then deploys nothing, and `play/` is not needed.
- **Anywhere else:** upload the contents of `dist/`.

## Saves

Progress is kept in the browser after every contract, purchase and conversation, with one rolling backup. Saves carry a version number, are checked on load, and out-of-range fields are repaired. A save that cannot be read is set aside, never deleted. Settings, Save data has export, import and a confirmed delete.

To change the format, raise `SAVE_VERSION` in `src/state/save.ts` and add a step to `MIGRATIONS`.

## Where things are

```
src/data/      Content: mountain layout, contracts, gear, dialogue, handling constants
src/sim/       Terrain, routes, obstacles, board physics, weather, the run. No rendering code
src/render/    Three.js view: snow, sky, rider, structures, effects, camera
src/state/     Saves, economy, settings
src/input/     Keyboard, gamepad and touch merged into one set of actions
src/ui/        Menus, HUD, route map, touch controls
src/app/       Session flow and the frame loop
src/debug/     Developer overlay
tests/         Unit tests, and browser playtests in tests/e2e/
docs/          Plan, route graph and asset notes
play/          Built copy for GitHub Pages. Generated by `npm run release`; do not edit
```

The simulation runs at a fixed 120 steps a second and the renderer interpolates between steps, so handling is identical at any frame rate. Handling constants are all in `src/data/tuning.ts`. Trails, jumps and hazards are all in `src/data/mountain.ts`: move a control point and the terrain, collision, props, checkpoints, map and tests follow.

Developer overlay: press the backquote key or use Settings, Display. F8 hands the board to a demo rider while it is open.

## Assets

The key art and logo were supplied by the studio. Everything else is generated by code at load time, and there are no audio files. Details and replacement steps are in [docs/ASSETS.md](docs/ASSETS.md).

## Status

### Milestone 1

- [x] One mountain with three connected routes: Pilgrim Road, Pylon Line, Widow's Throat
- [x] Carving, skidding, ice, powder, jumps, crashes and in-place recovery
- [x] Spins, flips, five grabs, rail grinds, presses and close calls, with live scoring, combos, dares, style pay and best scores
- [x] Chase camera with field of view, distance, speed response, shake and inverted look
- [x] Weather with whiteouts, wind and cold; one telegraphed avalanche
- [x] Relay checkpoints, cargo damage, exposure, deadline
- [x] Frostgate hub, Iron Hollow destination, contract board, itemised pay
- [x] Three upgrades with trade-offs, one per slot
- [x] Saves with backup, versioning, export and import
- [x] Title, free ride, coaching, settings, credits
- [x] Keyboard, gamepad and touch, all remappable except the touch layout
- [x] Quality presets, automatic resolution, text size, high contrast, reduced motion, sound captions

### Known limits

- Frame rate has not been measured on real graphics hardware. The build was tested on a software renderer, which checks correctness but not speed.
- Real gamepads and real phones have not been tried. Both were tested by emulation in Chrome, including folding-phone sizes open and closed, sideways and upright. Safari (which every iPhone browser uses underneath) and Firefox are untested.
- Sound is synthesised and has only been checked for errors, not listened to.
- Settlements are illustrated scenes with hotspots, not walkable spaces.
- All contracts run from Frostgate to Iron Hollow. The ore lift is the way back.
- No repair shop, trader, inventory puzzles, rival couriers or drones yet, and no hidden locations.
- There is no music. The volume control and asset slots are ready for a track.

### Next

- **M2:** Lantern Deep, return routes, at least six contract types, more boards and gear, reputation effects, five hidden locations
- **M3:** Scripted quests, faction choices, investigation puzzles, at least two endings
- **M4:** Tuning from real playtests, profiling on real devices, richer environments and animation
