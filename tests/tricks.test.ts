import { beforeAll, describe, expect, it } from 'vitest';
import { BASE_STATS } from '../src/data/equipment';
import { HARROW_FACE } from '../src/data/mountain';
import { DARES } from '../src/data/tricks';
import type { World } from '../src/sim/obstacles';
import { idleInput, Rider, type RideInput, type RiderEvent } from '../src/sim/rider';
import { TrickBook } from '../src/sim/tricks';
import { buildWorld } from '../src/sim/world';
import { planeWorld } from './helpers';

const DT = 1 / 120;
const CALM = { x: 0, y: 0, z: 0 };
type Plan = (r: Rider, t: number) => Partial<RideInput>;

/** Rides until `secs` pass, a crash, or the first real landing. */
function fly(r: Rider, plan: Plan, secs = 6, stopOnLand = true): RiderEvent[] {
  const ev: RiderEvent[] = [];
  let air = 0;
  for (let t = 0; t < secs; t += DT) {
    air = r.grounded ? 0 : air + DT;
    r.step(DT, { ...idleInput(), ...plan(r, air) }, CALM);
    const got = r.events.splice(0);
    ev.push(...got);
    if (got.some((e) => e.type === 'crash' || (stopOnLand && e.type === 'land' && e.air > 0.3))) break;
  }
  return ev;
}
const landing = (ev: RiderEvent[]): Extract<RiderEvent, { type: 'land' }> | undefined => ev.find((e): e is Extract<RiderEvent, { type: 'land' }> => e.type === 'land' && e.air > 0.3);

/** A loaded jump from an even slope. */
function hop(plan: Plan, windUp = 0): RiderEvent[] {
  const r = new Rider(planeWorld(0.27), { ...BASE_STATS });
  r.place(0, 0, 0, 22);
  for (let k = 0; k < 72; k++) r.step(DT, { ...idleInput(), jump: true, steer: k > 50 ? windUp : 0 }, CALM);
  r.events.length = 0;
  return fly(r, plan);
}

describe('rotation', () => {
  it('spins with steer alone and always squares up the landing', () => {
    const e = landing(hop((_r, a) => (a > 0 ? { steer: 1 } : {})));
    expect(e?.trick?.spin).toBeGreaterThanOrEqual(180);
    expect(e?.grade).not.toBe('sketchy');
  });

  it('spins further when the turn is wound up before the jump', () => {
    const cold = landing(hop((_r, a) => (a > 0 ? { steer: 1 } : {})))?.trick?.spin ?? 0;
    const wound = landing(hop((_r, a) => (a > 0 ? { steer: 1, grab: true } : {}), 1))?.trick?.spin ?? 0;
    expect(wound).toBeGreaterThanOrEqual(cold);
    expect(wound).toBeGreaterThanOrEqual(360);
  });

  it('flips on a fresh press, both ways', () => {
    const front = landing(hop((_r, a) => (a > 0.05 ? { tuck: 1 } : {})));
    const back = landing(hop((_r, a) => (a > 0.05 ? { brake: 1 } : {})));
    expect(front?.trick?.name).toContain('Frontflip');
    expect(back?.trick?.name).toContain('Backflip');
  });

  it('never flips a rider who was already tucking when they took off', () => {
    const r = new Rider(planeWorld(0.27), { ...BASE_STATS });
    r.place(0, 0, 0, 22);
    for (let k = 0; k < 72; k++) r.step(DT, { ...idleInput(), jump: true, tuck: 1 }, CALM);
    const e = landing(fly(r, () => ({ tuck: 1 })));
    expect(e?.trick?.flips ?? 0).toBe(0);
  });

  it('still punishes a flip started far too late', () => {
    const ev = hop((r, a) => (a > 0.5 && r.timeToLand < 0.4 ? { tuck: 1 } : {}));
    expect(ev.some((e) => e.type === 'crash') || landing(ev)?.trick?.flips === 0).toBe(true);
  });
});

describe('grabs', () => {
  it.each([
    ['indy', {}], ['melon', { steer: -1 }], ['stale', { steer: 1 }], ['nose', { tuck: 1 }], ['tail', { brake: 1 }],
  ] as const)('%s comes from grab plus its direction', (kind, dir) => {
    const e = landing(hop((_r, a) => (a > 0.05 ? { grab: true, ...(a > 0.1 ? dir : {}) } : {})));
    expect(e?.trick?.grabs).toEqual([kind]);
    expect(e?.trick?.flips).toBe(0);
  });

  it('counts a quick tap', () => {
    const e = landing(hop((_r, a) => (a > 0.1 && a < 0.28 ? { grab: true } : {})));
    expect(e?.trick?.grabs).toEqual(['indy']);
    expect(e?.trick?.points).toBeGreaterThan(200);
  });

  it('links two grabs in one jump', () => {
    const e = landing(hop((_r, a) => (a > 0.05 ? { grab: true, tuck: a > 0.5 ? 1 : 0 } : {})));
    expect(e?.trick?.name).toBe('Indy to Nose grab');
  });
});

describe('combos', () => {
  it('multiplies the chain by its links, then banks', () => {
    const b = new TrickBook();
    b.add('180', 200, 'air', 'clean');
    b.add('Indy', 300, 'air', 'clean');
    expect(b.pending).toBe(1000);
    expect(b.total).toBe(0);
    let banked = 0;
    for (let t = 0; t < 4; t += DT) banked += b.step(DT, false, false)?.points ?? 0;
    expect(banked).toBe(1000);
    expect(b.total).toBe(1000);
    expect(b.bestCombo).toBe(1000);
  });

  it('holds in the air, lasts longer in a carve and is lost in a crash', () => {
    const wait = (carving: boolean): number => {
      const b = new TrickBook();
      b.add('180', 200, 'air');
      let t = 0;
      while (!b.step(DT, false, carving)) t += DT;
      return t;
    };
    expect(wait(true)).toBeGreaterThan(wait(false) * 2.5);
    const b = new TrickBook();
    b.add('180', 200, 'air');
    for (let t = 0; t < 10; t += DT) expect(b.step(DT, true, false)).toBeNull();
    expect(b.bust()).toBe(200);
    expect(b.total).toBe(0);
  });

  it('pays less for repeats and rewards the landing', () => {
    const b = new TrickBook();
    const first = b.add('360', 500, 'air', 'clean').points;
    expect(b.add('360', 500, 'air', 'clean').points).toBeLessThan(first);
    expect(new TrickBook().add('360', 500, 'air', 'perfect').points).toBe(650);
    expect(new TrickBook().add('360', 500, 'air', 'sketchy').points).toBe(250);
  });

  it('a close call feeds a chain without growing the multiplier', () => {
    const b = new TrickBook();
    b.add('180', 200, 'air');
    b.add('Close call', 120, 'close');
    expect(b.links).toBe(1);
    expect(b.pending).toBe(320);
  });

  it('every dare can be met, and only once', () => {
    for (const d of DARES) {
      const b = new TrickBook(d);
      expect(b.checkDare(), d.id).toBe(false);
      for (let i = 0; i < 6; i++) b.landed({ name: `Trick ${i}`, points: 2000, spin: 720, flips: 1, grabs: ['tail'] }, 'clean');
      b.grindMetres = 40;
      b.bank();
      expect(b.checkDare(), d.id).toBe(true);
      expect(b.checkDare(), d.id).toBe(false);
    }
  });
});

describe('on the mountain', () => {
  let world: World;
  beforeAll(async () => {
    world = await buildWorld(HARROW_FACE);
  });

  it('every jump is safe to ride straight, spin, flip or grab at normal speeds', () => {
    const plans: [string, Plan][] = [
      ['straight', () => ({})], ['spin', (r) => (r.grounded ? {} : { steer: 1 })], ['spin left', (r) => (r.grounded ? {} : { steer: -1 })],
      ['backflip', (r, air) => (air > 0.05 && Math.abs(r.flip) < 4.6 ? { brake: 1 } : {})],
      ['grab', (r) => (r.grounded ? {} : { grab: true })], ['spin grab', (r) => (r.grounded ? {} : { steer: 1, grab: true })],
    ];
    const bad: string[] = [];
    for (const e of world.graph.edges) {
      for (const k of e.def.kickers) {
        for (const speed of [16, 21, 26]) {
          for (const [name, plan] of plans) {
            // A flip with no pop and little speed is meant to be a gamble.
            if (name === 'backflip' && speed < 20) continue;
            const r = new Rider(world, { ...BASE_STATS });
            const o = e.offset(k.t * e.length - 16, k.lat);
            r.place(o.x, o.z, o.yaw, speed);
            const ev = fly(r, plan, 5);
            const l = landing(ev);
            if (ev.some((x) => x.type === 'crash')) bad.push(`${e.id} ${k.t} ${name} at ${speed}: crash`);
            else if (l && l.air > 0.7 && !l.trick) bad.push(`${e.id} ${k.t} ${name} at ${speed}: no score`);
          }
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('every rail can be ridden up from the snow and left cleanly', () => {
    const bad: string[] = [];
    for (const q of world.rails) {
      for (const speed of [11, 17, 24]) {
        for (const steer of [0, 1]) {
          const r = new Rider(world, { ...BASE_STATS });
          const back = 9;
          const h = Math.hypot(q.ux, q.uz);
          r.place(q.ax - (q.ux / h) * back, q.az - (q.uz / h) * back, Math.atan2(q.ux, -q.uz), speed);
          // Stop shortly after the dismount: past that the trail bends and a hands-off rider is on their own.
          const ev = fly(r, (x) => (x.rail && x.railS < 4 ? { steer } : {}), (back + q.len) / speed + 1.4, false);
          const tag = `${q.kind} at ${q.ax.toFixed(0)},${q.az.toFixed(0)} speed ${speed} steer ${steer}`;
          const off = ev.find((x) => x.type === 'railOff');
          if (off?.type !== 'railOff' || off.metres < q.len * 0.7) bad.push(`${tag}: not ridden`);
          if (ev.some((x) => x.type === 'crash')) bad.push(`${tag}: crash`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('every route has rails and jumps', () => {
    for (const r of Object.values(HARROW_FACE.routes)) {
      const e = r.edges.map((id) => world.graph.edge(id).def);
      expect(e.reduce((s, d) => s + d.kickers.length, 0)).toBeGreaterThanOrEqual(6);
      expect(e.reduce((s, d) => s + (d.rails?.length ?? 0), 0)).toBeGreaterThanOrEqual(4);
    }
  });
});
