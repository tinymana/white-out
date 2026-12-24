# Implementation plan

## Stack

TypeScript, Vite and Three.js, with no other runtime dependency. The repository was empty, so there was no engine to preserve. Vitest covers the simulation; Playwright drives an installed Chrome for playtests.

## Decisions that shape everything else

1. **The simulation never imports the renderer.** Lint enforces it. That is what lets a test rider descend every route in seconds, and it keeps handling identical at any frame rate.
2. **One heightfield.** Physics, drawn terrain, prop placement, shadows and the paper map all sample the same baked grid. Nothing is drawn that cannot be hit, and nothing invisible can be.
3. **Trails are data.** A route is a list of control points with widths and a descent profile. Forks share node height and slope, so branches always join.
4. **Grip limit, not scripted drift.** Turning demand above what the surface can hold opens a slip angle. Carving, skidding and ice all come from that one rule.
5. **The cell is shared.** Boost and the suit heater draw on the same battery, and clean carving refills it. Speed, warmth and technique are one system.
6. **Three.js loads on the first run**, so the title screen stays light.

## Milestones

| Milestone | Scope | State |
| --- | --- | --- |
| M1 | One mountain, three routes, full courier loop | Built, awaiting your playtest |
| M2 | Three settlements, travel graph with return trips, 6+ contracts, 5 hidden locations | Not started |
| M3 | Quests, faction choices, investigation puzzles, 2+ endings | Not started |
| M4 | Tuning, profiling on real devices, release packaging | Not started |

## Extension points already in place

- `MountainDef` accepts any number of nodes, edges and routes. A second mountain is a second definition.
- `SETTLEMENTS`, `NPCS`, `RECORDS` and `CONTRACTS` are typed tables with shared conditions (`Condition`), so M2 and M3 content does not need new code paths.
- Save migrations are a numbered table.
