import { clamp, wrapAngle, yawOf } from './math';
import type { World } from './obstacles';
import { idleInput, type RideInput, type Rider } from './rider';

/**
 * A plain line-following rider. Used headless to prove every route is physically
 * connected and beatable, and by the debug overlay to demo a run.
 */
export class Autopilot {
  private lat = 0;
  readonly input: RideInput = idleInput();

  constructor(
    private readonly world: World,
    private readonly route: readonly string[],
    /** 0 cautious .. 1 committed. */
    private readonly skill = 0.6,
  ) {}

  update(rider: Rider, dt: number): RideInput {
    const inp = this.input;
    const { terrain, graph } = this.world;
    const { p, v } = rider;
    inp.jump = false;
    inp.boost = false;
    inp.grab = false;
    const hit = terrain.locate(p.x, p.z);
    if (!hit) return Object.assign(inp, idleInput());

    let edge = hit.edge;
    // Near forks the closest centreline may be the wrong branch; stay on plan.
    if (!edge.hall && !this.route.includes(edge.id)) {
      const from = this.route.map((id) => graph.edge(id)).find((e) => e.def.from === edge.def.from || e.def.to === edge.def.to);
      if (from) edge = from;
    }
    const s = edge === hit.edge ? hit.s : edge.nearestIndex(p.x, p.z) * edge.step;
    const look = 7 + rider.speed * (0.72 + 0.12 * this.skill);

    const pointAt = (ds: number, lat: number): { x: number; z: number; yaw: number; w: number } => {
      let e = edge;
      let q = s + ds;
      while (q > e.length) {
        q -= e.length;
        const next = e.hall ? graph.edge(this.route[0]) : graph.next(e.id).find((n) => this.route.includes(n.id));
        if (!next) {
          const end = graph.edge('finish-hall');
          return end.offset(Math.min(q, end.length), 0);
        }
        e = next;
      }
      const w = e.at(q).w;
      return e.offset(q, clamp(lat, -w * 0.8, w * 0.8));
    };

    // Pick the clearest lateral lane over the next couple of seconds.
    let bestLat = 0;
    let best = Infinity;
    const w = edge.at(s).w;
    for (let i = -4; i <= 4; i++) {
      const lat = (i / 4) * w * 0.78;
      let cost = Math.abs(lat) * 0.12 + Math.abs(lat - this.lat) * 0.35;
      for (let ds = 5; ds < 12 + rider.speed * 1.9; ds += 3) {
        const q = pointAt(ds, lat);
        this.world.colliders.near(q.x, q.z, (c) => {
          const cx = clamp(q.x, Math.min(c.ax, c.bx), Math.max(c.ax, c.bx));
          const cz = clamp(q.z, Math.min(c.az, c.bz), Math.max(c.az, c.bz));
          const gap = Math.hypot(q.x - cx, q.z - cz) - c.r;
          if (gap < 2) cost += (2 - gap) * 26 * (1 - ds / 90);
        });
      }
      if (cost < best) {
        best = cost;
        bestLat = lat;
      }
    }
    this.lat += clamp(bestLat - this.lat, -9 * dt, 9 * dt);

    const aim = pointAt(look, this.lat);
    const want = yawOf(aim.x - p.x, aim.z - p.z);
    const heading = rider.speed > 2 ? yawOf(v.x, v.z) : rider.yaw;
    const err = wrapAngle(want - heading);
    const lead = wrapAngle(rider.yaw - heading);
    inp.steer = rider.grounded ? clamp(err * 3.4 - lead * 0.9, -1, 1) : 0;

    const far = pointAt(look * 2, 0);
    const bend = Math.abs(wrapAngle(far.yaw - heading));
    const limit = 19 + this.skill * 15 - bend * 13;
    inp.tuck = rider.speed < limit - 3 && bend < 0.45 ? 1 : 0;
    inp.brake = rider.speed > limit + 3 ? clamp((rider.speed - limit - 3) / 6, 0, 0.8) : 0;
    if (Math.abs(err) > 1.1 && rider.speed > 9) inp.brake = 1;
    // Tuck and brake throw flips in the air; this rider keeps it simple.
    if (!rider.grounded || rider.rail) inp.tuck = inp.brake = 0;
    return inp;
  }
}
