# Route graph: Harrow Face

Source of truth: `src/data/mountain.ts`. Checked by `tests/world.test.ts` and `tests/ride.test.ts`.

```mermaid
graph TD
  S[Frostgate hatch, 1040 m] -->|Gate Run| A{First fork}
  A -->|Pilgrim Road, safe| M2[Lower junction]
  A -->|The Shoulder| B{Second fork}
  B -->|Pylon Line, standard| M1[Throat exit]
  B -->|Widow's Throat, dangerous| M1
  M1 -->|Lower Switch| M2
  M2 -->|Hollow Apron| E[Iron Hollow door, 262 m]
```

| Route | Trails | Pay | Main hazards |
| --- | --- | --- | --- |
| Pilgrim Road | Gate Run, Pilgrim Road, Hollow Apron | 1.00x | Trees outside the markers, time in the cold |
| Pylon Line | Gate Run, The Shoulder, Pylon Line, Lower Switch, Hollow Apron | 1.30x | Ice, rollers, lift wreckage |
| Widow's Throat | Gate Run, The Shoulder, Widow's Throat, Lower Switch, Hollow Apron | 1.75x | Avalanche, narrow canyon, heavy ice, rocks |

Pay follows the line actually ridden, not the one chosen on the map.

## What the tests guarantee

- Every route is an unbroken chain from start to finish, and always runs downhill at a rideable grade.
- A gap of at least 5 m is clear of obstacles at every point of every trail.
- A plain line-following rider finishes every route at three skill levels.
- Every contract can be delivered on time by the most cautious rider, on the slowest route, in its worst weather.
- Every relay checkpoint is on clear ground and leads onward.
- The avalanche always warns before it moves. A rider who keeps going escapes, and one who stops is caught but not failed.
- Every jump can be ridden straight, spun and grabbed at three speeds without a crash, and flipped from 75 km/h up.
- Every rail can be ridden on, slid and left at three speeds without a crash.
- Every route has at least six jumps and four rails.
- The same definition always builds the same mountain.

## Reading a trail

Marker plates carry colour and stripe count together: one stripe is safe, two is standard, three is dangerous. Violet always means a trick: lit wands on both sides of a jump, and at the entry of every rail. The route map marks jumps with violet arrows and rails with violet bars. Violet is used for nothing else on the mountain.
