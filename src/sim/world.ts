import type { MountainDef } from '../data/mountain';
import { populate, type World } from './obstacles';
import { RouteGraph } from './routes';
import { Terrain } from './terrain';

export type { World } from './obstacles';

/** Builds the complete deterministic mountain. Same definition in, same world out. */
export async function buildWorld(
  def: MountainDef,
  tick: (progress: number, label: string) => Promise<void> | void = () => undefined,
): Promise<World> {
  const graph = new RouteGraph(def);
  const terrain = new Terrain(def, graph);
  await terrain.bake(tick);
  const world = populate(terrain);
  await tick(1, 'Marking the trails');
  return world;
}
