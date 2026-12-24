# Assets

The machine-readable list is `public/asset-manifest.json`: every slot with its file, source, licence and status.

## Supplied by Tiny Mana Studios

| File | Used for | Original |
| --- | --- | --- |
| `public/art/title.webp` | Title screen | Whiteout_courier_beneath_the_ice.png |
| `public/art/logo.webp` | Logo in portrait | Whiteout_beneath_the_ice_logo.png |
| `public/art/frostgate.webp` | Frostgate hub | Under-Ice_Courier_in_the_Hub.png |
| `public/art/iron-hollow.webp` | Iron Hollow | Courier_at_the_Frozen_Chamber.png |
| `public/art/ravine-leap.webp` | Opening, loading, portrait title | Whiteout_couriers_ravine_leap.png |
| `public/art/ice-canyon.webp` | Opening, route map | Whiteout_Run_Through_the_Ice_Canyon.png |

These are WebP copies. The originals are not in the repository.

## Generated in code

The rider, trees, rocks, lifts, bunkers, bridges, sky, snow textures and all sound effects are made at load time. They are original and can be replaced one at a time:

- **Rider:** `src/render/riderBody.ts` sculpts the clothing and `riderModel.ts` poses it. To use a modelled character, load a glTF in `RiderModel` and map its skeleton to the 16 bones in `BONES`.
- **Trees and rocks:** swap the geometry passed to `Scatter`.
- **Structures:** `src/render/structures.ts`.

If a replacement changes size, change its collider in `src/sim/obstacles.ts` too. Collision is built from the same instances that are drawn.

## Adding music

1. Put a track you have the rights to in `public/audio/`.
2. Set `music.hub` or `music.ride` in `public/asset-manifest.json` to its path, and fill in source and licence.

With no file set, the music channel stays silent.

## Typefaces

Saira Condensed and B612, both SIL Open Font License 1.1, bundled through Fontsource.

## Libraries

Three.js, MIT licence.
