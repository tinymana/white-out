import type { World } from '../src/sim/obstacles';
import { ColliderHash } from '../src/sim/obstacles';
import type { Surface } from '../src/sim/terrain';

/** An endless uniform slope for isolating board behaviour from level design. */
export function planeWorld(slope: number, ice = 0, powder = 0): World {
  const terrain = {
    height: (_x: number, z: number) => z * slope,
    gridHeight: (_x: number, z: number) => z * slope,
    normal: (_x: number, _z: number, out: { x: number; y: number; z: number }) => {
      const l = 1 / Math.hypot(slope, 1);
      out.x = 0;
      out.y = l;
      out.z = -slope * l;
    },
    surface: (_x: number, _z: number, s: Surface) => {
      s.ice = ice;
      s.powder = powder;
      s.out = 0;
    },
    outside: () => 0,
    locate: () => null,
    inside: () => true,
  };
  return { terrain, colliders: new ColliderHash(), graph: { edges: [] }, rails: [] } as unknown as World;
}
