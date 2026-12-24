import { beforeAll, describe, expect, it } from 'vitest';
import { CONTRACTS } from '../src/data/contracts';
import { BASE_STATS, combineStats } from '../src/data/equipment';
import { HARROW_FACE, type RouteId } from '../src/data/mountain';
import { Autopilot } from '../src/sim/autopilot';
import type { World } from '../src/sim/obstacles';
import { idleInput, Rider, type RiderEvent } from '../src/sim/rider';
import { Run, type RunConfig, type RunEvent } from '../src/sim/run';
import { planWeather } from '../src/sim/weather';
import { buildWorld } from '../src/sim/world';
import { planeWorld } from './helpers';

const DT = 1 / 120;
const CALM = { x: 0, y: 0, z: 0 };
const on = (speed: number, ice = 0, powder = 0.15, slope = 0.27): Rider => {
  const r = new Rider(planeWorld(slope, ice, powder), { ...BASE_STATS });
  r.place(0, 0, 0, speed);
  return r;
};
const ride = (r: Rider, secs: number, inp: Partial<ReturnType<typeof idleInput>> = {}): RiderEvent[] => {
  const i = { ...idleInput(), ...inp };
  const ev: RiderEvent[] = [];
  for (let k = 0; k < secs / DT; k++) {
    r.step(DT, i, CALM);
    ev.push(...r.events.splice(0));
  }
  return ev;
};

describe('board feel', () => {
  it('answers steering within a third of a second', () => {
    const r = on(20);
    ride(r, 0.33, { steer: 1 });
    expect(r.yaw).toBeGreaterThan(0.15);
  });

  it('carves cleanly at moderate steer and keeps its speed', () => {
    const r = on(20);
    ride(r, 1.5, { steer: 0.5 });
    expect(r.slip).toBeLessThan(0.06);
    expect(r.speed).toBeGreaterThan(19);
  });

  it('breaks into a skid and scrubs speed at full steer', () => {
    const a = on(26);
    const b = on(26);
    ride(a, 1.8, { steer: 1 });
    ride(b, 1.8, { steer: 0.5 });
    expect(a.skid).toBeGreaterThan(0.4);
    expect(a.speed).toBeLessThan(b.speed - 2);
  });

  it('holds less on ice than on packed snow, and serrated edges help', () => {
    const packed = on(20);
    const ice = on(20, 1, 0);
    const sharp = new Rider(planeWorld(0.27, 1, 0), combineStats(['board-ridgeline']));
    sharp.place(0, 0, 0, 20);
    for (const r of [packed, ice, sharp]) ride(r, 1, { steer: 1 });
    expect(ice.slip).toBeGreaterThan(packed.slip * 2);
    expect(sharp.slip).toBeLessThan(ice.slip * 0.8);
  });

  it('tucks faster, brakes to a stop and never strands a rider on a gentle grade', () => {
    const up = on(10);
    const tuck = on(10);
    ride(up, 14);
    ride(tuck, 14, { tuck: 1 });
    expect(tuck.speed).toBeGreaterThan(up.speed + 3);
    ride(tuck, 7, { brake: 1 });
    expect(tuck.speed).toBeLessThan(2);
    const flat = on(0, 0, 0.8, 0.02);
    ride(flat, 5);
    expect(flat.speed).toBeGreaterThan(2);
  });

  it('is independent of how steps are batched and stable at rest', () => {
    const a = on(15);
    const b = on(15);
    ride(a, 2, { steer: 0.4 });
    ride(b, 1, { steer: 0.4 });
    ride(b, 1, { steer: 0.4 });
    expect(b.p).toEqual(a.p);
  });
});

describe('air', () => {
  const hop = (hold: number, air: Partial<ReturnType<typeof idleInput>> = {}): { r: Rider; ev: RiderEvent[] } => {
    const r = on(20);
    ride(r, hold, { jump: true });
    const ev = ride(r, 0.05);
    for (let k = 0; k < 400 && !r.grounded && !r.crashed; k++) ev.push(...ride(r, DT, air));
    return { r, ev };
  };

  it('jumps higher the longer it is loaded', () => {
    const land = (h: number): number => {
      const e = hop(h).ev.find((x) => x.type === 'land');
      return e?.type === 'land' ? e.air : 0;
    };
    expect(land(0.02)).toBeGreaterThan(0.4);
    expect(land(0.6)).toBeGreaterThan(land(0.02) + 0.3);
  });

  it('forgives a plain jump and scores a landed spin', () => {
    const plain = hop(0.6).ev.find((x) => x.type === 'land');
    expect(plain?.type === 'land' && plain.grade).toBe('clean');
    const r = on(20);
    ride(r, 0.6, { jump: true });
    const ev = ride(r, 0.05);
    while (!r.grounded && !r.crashed) ev.push(...ride(r, DT, { steer: Math.abs(r.spun) < 2.5 ? 1 : 0, grab: true }));
    const e = ev.find((x) => x.type === 'land');
    expect(r.crashed).toBe(false);
    expect(e?.type === 'land' && e.trick?.points).toBeGreaterThan(80);
  });

  it('punishes landing upside down', () => {
    // Start the flip too late to finish it.
    const r = on(20);
    ride(r, 0.6, { jump: true });
    const ev = ride(r, 0.05);
    while (!r.grounded && !r.crashed) ev.push(...ride(r, DT, r.airTime > 0.72 ? { jump: true, tuck: 1 } : {}));
    expect(ev.some((e) => e.type === 'crash')).toBe(true);
  });

  it('lets a committed full flip land', () => {
    const { ev } = hop(0.6, { jump: true, tuck: 1 });
    const e = ev.find((x) => x.type === 'land');
    expect(e?.type === 'land' && e.trick?.name).toContain('Frontflip');
  });
});

describe('collisions', () => {
  const hitRock = (lat: number): RiderEvent[] => {
    const w = planeWorld(0.27);
    w.colliders.circle(lat, -20, 1, -100, 100, 'rock');
    const r = new Rider(w, { ...BASE_STATS });
    r.place(0, 0, 0, 20);
    return ride(r, 1.5);
  };
  it('crashes head-on, glances off the edge and misses when clear', () => {
    expect(hitRock(0).some((e) => e.type === 'crash')).toBe(true);
    const graze = hitRock(1.38);
    expect(graze.some((e) => e.type === 'crash')).toBe(false);
    expect(hitRock(3)).toHaveLength(0);
  });
});

describe('full descents', () => {
  let world: World;
  beforeAll(async () => {
    world = await buildWorld(HARROW_FACE);
  });
  const cfg = (route: RouteId, over: Partial<RunConfig> = {}): RunConfig => ({
    mode: 'contract', route, gear: combineStats([]), weather: planWeather('calm', 5), landingAssist: true, cargo: { name: 'Test crate', kg: 5, fragility: 0.5 }, deadline: 260, ...over,
  });
  const descend = (c: RunConfig, skill = 0.6, limit = 420): { run: Run; events: RunEvent[] } => {
    const run = new Run(world, c);
    const ap = new Autopilot(world, HARROW_FACE.routes[c.route].edges, skill);
    const events: RunEvent[] = [];
    for (let t = 0; t < limit && !run.finished && !run.failed; t += DT) {
      run.step(DT, ap.update(run.rider, DT));
      events.push(...run.events.splice(0));
    }
    return { run, events };
  };

  it.each(['safe', 'standard', 'dangerous'] as RouteId[])('%s can be ridden from door to door by a plain line-follower', (id) => {
    for (const skill of [0.2, 0.6, 1]) {
      const { run } = descend(cfg(id), skill);
      expect(run.finished, `${id} at skill ${skill}`).toBe(true);
      expect(run.routeRidden).toBe(id);
      expect(run.crashes).toBeLessThanOrEqual(2);
      expect(run.integrity).toBeGreaterThan(30);
      const par = HARROW_FACE.routes[id].parTime;
      expect(run.time).toBeLessThan(par * 1.12);
    }
  });

  it('every contract is possible on the slowest route in its worst weather', () => {
    for (const t of CONTRACTS) {
      for (const w of t.weather) {
        const { run } = descend(cfg('safe', { weather: planWeather(w, 11), cargo: t.cargo, deadline: t.deadline }), 0.2);
        expect(run.finished, t.id).toBe(true);
        expect(run.time, `${t.id} in ${w}`).toBeLessThan(t.deadline);
      }
    }
  });

  it('is deterministic', () => {
    const a = descend(cfg('standard')).run.result();
    const b = descend(cfg('standard')).run.result();
    expect(b).toEqual(a);
  });

  it('warns before the avalanche moves, and a committed rider outruns it', () => {
    const { events, run } = descend(cfg('dangerous'), 0.6);
    const phases = events.flatMap((e) => (e.type === 'avalanche' ? [e.phase] : []));
    expect(phases.slice(0, 2)).toEqual(['warn', 'release']);
    expect(phases).not.toContain('caught');
    expect(run.finished).toBe(true);
  });

  it('catches a rider who stops, without ending the run', () => {
    const run = new Run(world, cfg('dangerous'));
    const ap = new Autopilot(world, HARROW_FACE.routes.dangerous.edges, 0.6);
    const seen: string[] = [];
    for (let t = 0; t < 420 && !run.finished; t += DT) {
      const inp = { ...ap.update(run.rider, DT) };
      if (run.avalanche.phase === 'active') Object.assign(inp, { brake: 1, tuck: 0 });
      run.step(DT, inp);
      for (const e of run.events.splice(0)) if (e.type === 'avalanche') seen.push(e.phase);
    }
    expect(seen).toContain('caught');
    expect(run.finished).toBe(true);
  });

  it('recovers from every checkpoint', () => {
    for (const cp of world.checkpoints) {
      const cls = world.graph.edge(cp.edge).def.routeClass;
      const run = new Run(world, cfg(cls === 'common' ? 'standard' : cls));
      run.checkpoint = cp;
      run.started = true;
      run.resetToCheckpoint();
      const ap = new Autopilot(world, HARROW_FACE.routes[run.config.route].edges, 0.4);
      const z = run.rider.p.z;
      for (let t = 0; t < 6; t += DT) run.step(DT, ap.update(run.rider, DT));
      expect(run.rider.p.z, cp.name).toBeLessThan(z - 25);
    }
  });

  it('puts a rider who leaves the world back on the mountain', () => {
    const run = new Run(world, cfg('safe'));
    run.rider.place(world.terrain.maxX - 14, -800, Math.PI / 2, 25);
    for (let t = 0; t < 12; t += DT) run.step(DT, idleInput());
    expect(world.terrain.inside(run.rider.p.x, run.rider.p.z)).toBe(true);
  });

  it('ends in a rescue, not a softlock, when the cold wins', () => {
    const run = new Run(world, cfg('safe'));
    run.started = true;
    run.exposure = 100;
    run.condition = 4;
    const ev: string[] = [];
    for (let t = 0; t < 8 && !run.failed; t += DT) {
      run.step(DT, { ...idleInput(), brake: 1 });
      ev.push(...run.events.splice(0).map((e) => e.type));
    }
    expect(run.failed).toBe(true);
    expect(ev).toContain('collapse');
  });
});
