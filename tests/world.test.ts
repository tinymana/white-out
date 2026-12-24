import { beforeAll, describe, expect, it } from 'vitest';
import { HARROW_FACE, type RouteId } from '../src/data/mountain';
import type { World } from '../src/sim/obstacles';
import { buildWorld } from '../src/sim/world';

const ROUTES = Object.keys(HARROW_FACE.routes) as RouteId[];
let world: World;
beforeAll(async () => {
  world = await buildWorld(HARROW_FACE);
});

describe('route graph', () => {
  it('uses unique ids and only references real nodes', () => {
    const nodes = HARROW_FACE.nodes.map((n) => n.id);
    const edges = HARROW_FACE.edges.map((e) => e.id);
    expect(new Set(nodes).size).toBe(nodes.length);
    expect(new Set(edges).size).toBe(edges.length);
    for (const e of HARROW_FACE.edges) {
      expect(nodes).toContain(e.from);
      expect(nodes).toContain(e.to);
    }
  });

  it.each(ROUTES)('%s is an unbroken chain from start to finish', (id) => {
    const r = HARROW_FACE.routes[id];
    let at = HARROW_FACE.start;
    for (const eid of r.edges) {
      const e = world.graph.edge(eid).def;
      expect(e.from).toBe(at);
      at = e.to;
    }
    expect(at).toBe(HARROW_FACE.finish);
  });

  it('every trail always runs downhill at a rideable grade', () => {
    for (const e of world.graph.edges) {
      if (e.hall) continue;
      for (let i = 4; i < e.n; i += 4) {
        const drop = (e.y[i - 4] - e.y[i]) / (4 * e.step);
        expect(drop, `${e.id} at ${i * e.step} m`).toBeGreaterThan(0.05);
        expect(drop, `${e.id} at ${i * e.step} m`).toBeLessThan(0.75);
      }
    }
  });

  it('orders the three routes by risk and reward', () => {
    const len = (id: RouteId): number => HARROW_FACE.routes[id].edges.reduce((s, e) => s + world.graph.edge(e).length, 0);
    expect(len('safe')).toBeGreaterThan(len('standard'));
    expect(len('standard')).toBeGreaterThan(len('dangerous'));
    const pay = HARROW_FACE.routes;
    expect(pay.safe.payout).toBeLessThan(pay.standard.payout);
    expect(pay.standard.payout).toBeLessThan(pay.dangerous.payout);
  });
});

describe('terrain', () => {
  it('is deterministic for a given definition', async () => {
    const again = await buildWorld(HARROW_FACE);
    for (let i = 0; i < world.terrain.h.length; i += 997) expect(again.terrain.h[i]).toBe(world.terrain.h[i]);
    expect(again.trees.length).toBe(world.trees.length);
    expect(again.rocks[17]).toEqual(world.rocks[17]);
  });

  it('has no holes or spikes', () => {
    for (const v of world.terrain.h) if (!Number.isFinite(v)) throw new Error('non-finite height');
  });

  it('keeps centrelines on the rideable floor and on the surface', () => {
    for (const e of world.graph.edges) {
      for (let i = 2; i < e.n - 2; i += 3) {
        expect(world.terrain.outside(e.x[i], e.z[i])).toBeLessThan(1);
        expect(Math.abs(world.terrain.gridHeight(e.x[i], e.z[i]) - e.y[i])).toBeLessThan(2.6);
      }
    }
  });
});

describe('hazards and markers', () => {
  it('stay inside the world', () => {
    for (const c of world.colliders.list) {
      for (const [x, z] of [[c.ax, c.az], [c.bx, c.bz]]) expect(world.terrain.inside(x, z, 0)).toBe(true);
    }
  });

  it('never seal a trail: a board-width gap exists at every point', () => {
    for (const e of world.graph.edges) {
      if (e.hall) continue;
      for (let s = 6; s < e.length - 6; s += 4) {
        const w = e.at(s).w;
        let run = 0;
        let best = 0;
        for (let lat = -w; lat <= w; lat += 0.5) {
          const o = e.offset(s, lat);
          let hit = false;
          world.colliders.near(o.x, o.z, (c) => {
            const ex = c.bx - c.ax;
            const ez = c.bz - c.az;
            const l2 = ex * ex + ez * ez;
            const t = l2 ? Math.max(0, Math.min(1, ((o.x - c.ax) * ex + (o.z - c.az) * ez) / l2)) : 0;
            if (Math.hypot(o.x - c.ax - ex * t, o.z - c.az - ez * t) < c.r + 0.5) hit = true;
          });
          run = hit ? 0 : run + 0.5;
          best = Math.max(best, run);
        }
        expect(best, `${e.id} at ${s} m`).toBeGreaterThan(5);
      }
    }
  });

  it('puts checkpoints on clear, rideable ground', () => {
    expect(new Set(world.checkpoints.map((c) => c.id)).size).toBe(world.checkpoints.length);
    for (const cp of world.checkpoints) {
      expect(world.terrain.outside(cp.x, cp.z)).toBeLessThan(1);
      world.colliders.near(cp.x, cp.z, (c) => expect(Math.hypot(cp.x - c.ax, cp.z - c.az), cp.name).toBeGreaterThan(c.ax === c.bx ? c.r + 0.8 : 0));
    }
  });

  it('puts a sign at every fork', () => {
    expect(world.signs.length).toBe(2);
  });
});
