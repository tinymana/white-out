import type { EdgeDef, MountainDef, NodeDef } from '../data/mountain';
import { clamp, lerp, smoothstep, wrapAngle, yawOf } from './math';
import { Noise2 } from './rng';

/** Spacing of baked centreline samples in metres. */
export const EDGE_STEP = 3;

/** Result of projecting a point on to an edge centreline. */
export interface EdgeHit {
  edge: RouteEdge;
  /** Arc length from the start of the edge. */
  s: number;
  /** Signed lateral offset; positive is rider's right. */
  lat: number;
  /** Metres outside the rideable floor (0 when on it). */
  out: number;
}

/** A baked, renderer-free centreline with height, width and banking. */
export class RouteEdge {
  readonly id: string;
  readonly n: number;
  readonly length: number;
  readonly x: Float32Array;
  readonly z: Float32Array;
  readonly y: Float32Array;
  readonly w: Float32Array;
  readonly tx: Float32Array;
  readonly tz: Float32Array;
  readonly tilt: Float32Array;
  readonly step: number;

  constructor(
    readonly def: EdgeDef,
    from: NodeDef,
    to: NodeDef,
    noise: Noise2,
    /** Halls are the covered entrances behind the start and finish doors. */
    readonly hall = false,
  ) {
    this.id = def.id;
    const ctrl = [
      { x: from.x, z: -from.d, w: def.wNode, y: 0 },
      ...def.points.map((p) => ({ x: p.x, z: -p.d, w: p.w, y: p.y ?? 0 })),
      { x: to.x, z: -to.d, w: def.wNode, y: 0 },
    ];
    const dense: { x: number; z: number; w: number; y: number }[] = [];
    const last = ctrl.length - 1;
    for (let i = 0; i < last; i++) {
      const a = ctrl[i];
      const b = ctrl[i + 1];
      const seg = Math.hypot(b.x - a.x, b.z - a.z);
      const tan = (k: number): [number, number] => {
        if (k === 0) return [Math.sin(from.yaw) * seg, -Math.cos(from.yaw) * seg];
        if (k === last) return [Math.sin(to.yaw) * seg, -Math.cos(to.yaw) * seg];
        const p = ctrl[k - 1];
        const q = ctrl[k + 1];
        const l = Math.hypot(q.x - p.x, q.z - p.z) || 1;
        return [((q.x - p.x) / l) * seg, ((q.z - p.z) / l) * seg];
      };
      const [ax, az] = tan(i);
      const [bx, bz] = tan(i + 1);
      const steps = Math.max(8, Math.ceil(seg));
      for (let j = i === 0 ? 0 : 1; j <= steps; j++) {
        const t = j / steps;
        const t2 = t * t;
        const t3 = t2 * t;
        const h00 = 2 * t3 - 3 * t2 + 1;
        const h10 = t3 - 2 * t2 + t;
        const h01 = -2 * t3 + 3 * t2;
        const h11 = t3 - t2;
        const e = t * t * (3 - 2 * t);
        dense.push({
          x: h00 * a.x + h10 * ax + h01 * b.x + h11 * bx,
          z: h00 * a.z + h10 * az + h01 * b.z + h11 * bz,
          w: lerp(a.w, b.w, e),
          y: lerp(a.y, b.y, e),
        });
      }
    }
    const arc = new Float32Array(dense.length);
    for (let i = 1; i < dense.length; i++) {
      arc[i] = arc[i - 1] + Math.hypot(dense[i].x - dense[i - 1].x, dense[i].z - dense[i - 1].z);
    }
    this.length = arc[arc.length - 1];
    this.n = Math.max(2, Math.round(this.length / EDGE_STEP) + 1);
    this.step = this.length / (this.n - 1);
    const n = this.n;
    this.x = new Float32Array(n);
    this.z = new Float32Array(n);
    this.y = new Float32Array(n);
    this.w = new Float32Array(n);
    this.tx = new Float32Array(n);
    this.tz = new Float32Array(n);
    this.tilt = new Float32Array(n);
    let k = 0;
    const L = this.length;
    const phase = (from.x + to.d) * 0.37;
    for (let i = 0; i < n; i++) {
      const s = i * this.step;
      while (k < arc.length - 2 && arc[k + 1] < s) k++;
      const f = clamp((s - arc[k]) / Math.max(1e-6, arc[k + 1] - arc[k]), 0, 1);
      const a = dense[k];
      const b = dense[k + 1];
      this.x[i] = lerp(a.x, b.x, f);
      this.z[i] = lerp(a.z, b.z, f);
      this.w[i] = lerp(a.w, b.w, f);
      const t = s / L;
      const t2 = t * t;
      const t3 = t2 * t;
      // Hermite descent: exact node heights and matching slopes at forks.
      let y =
        (2 * t3 - 3 * t2 + 1) * from.y +
        (t3 - 2 * t2 + t) * -from.slope * L +
        (-2 * t3 + 3 * t2) * to.y +
        (t3 - t2) * -to.slope * L;
      y += lerp(a.y, b.y, f);
      const ends = smoothstep(18, 70, s) * smoothstep(18, 70, L - s);
      y += ends * def.roller * (noise.get(s / 21, phase) * 1.35 + noise.get(s / 47, phase + 9) * 1.5);
      this.y[i] = y;
    }
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1);
      const b = Math.min(n - 1, i + 1);
      const dx = this.x[b] - this.x[a];
      const dz = this.z[b] - this.z[a];
      const l = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / l;
      this.tz[i] = dz / l;
    }
    const raw = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 4);
      const b = Math.min(n - 1, i + 4);
      const turn = wrapAngle(yawOf(this.tx[b], this.tz[b]) - yawOf(this.tx[a], this.tz[a]));
      raw[i] = clamp((turn / ((b - a) * this.step)) * 12, -0.17, 0.17);
    }
    for (let i = 0; i < n; i++) {
      let sum = 0;
      let c = 0;
      for (let j = Math.max(0, i - 6); j <= Math.min(n - 1, i + 6); j++) {
        sum += raw[j];
        c++;
      }
      const s = i * this.step;
      this.tilt[i] = (sum / c) * smoothstep(5, 50, s) * smoothstep(5, 50, L - s);
    }
  }

  /** Interpolated centreline sample. */
  at(s: number): { x: number; y: number; z: number; w: number; tx: number; tz: number; tilt: number } {
    const f = clamp(s / this.step, 0, this.n - 1.0001);
    const i = Math.floor(f);
    const t = f - i;
    const tx = lerp(this.tx[i], this.tx[i + 1], t);
    const tz = lerp(this.tz[i], this.tz[i + 1], t);
    const l = Math.hypot(tx, tz) || 1;
    return {
      x: lerp(this.x[i], this.x[i + 1], t),
      y: lerp(this.y[i], this.y[i + 1], t),
      z: lerp(this.z[i], this.z[i + 1], t),
      w: lerp(this.w[i], this.w[i + 1], t),
      tx: tx / l,
      tz: tz / l,
      tilt: lerp(this.tilt[i], this.tilt[i + 1], t),
    };
  }

  /** World point at arc length s, offset laterally (positive = right). */
  offset(s: number, lat: number): { x: number; z: number; yaw: number; w: number } {
    const p = this.at(s);
    return { x: p.x - p.tz * lat, z: p.z + p.tx * lat, yaw: yawOf(p.tx, p.tz), w: p.w };
  }

  nearestIndex(x: number, z: number): number {
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i < this.n; i++) {
      const dx = x - this.x[i];
      const dz = z - this.z[i];
      const d = dx * dx + dz * dz;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  }
}

/** Scratch output for the hot projection path used while baking terrain. */
export const proj = { i: 0, f: 0, lat: 0, over: 0 };

/** Projects (x, z) on to an edge near a hint index, writing to `proj`. */
export function projectOnEdge(e: RouteEdge, x: number, z: number, hint: number, spread: number): void {
  let best = hint;
  let bd = Infinity;
  const lo = Math.max(0, hint - spread);
  const hi = Math.min(e.n - 1, hint + spread);
  for (let i = lo; i <= hi; i++) {
    const dx = x - e.x[i];
    const dz = z - e.z[i];
    const d = dx * dx + dz * dz;
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  const dx = x - e.x[best];
  const dz = z - e.z[best];
  let along = (dx * e.tx[best] + dz * e.tz[best]) / e.step;
  let i = best;
  if (along < 0 && i > 0) {
    i--;
    along += 1;
  }
  let over = 0;
  if (i >= e.n - 1) {
    i = e.n - 2;
    along += 1;
  }
  if (along < 0) {
    over = -along * e.step;
    along = 0;
  } else if (along > 1) {
    over = i === e.n - 2 ? (along - 1) * e.step : 0;
    along = 1;
  }
  const cx = lerp(e.x[i], e.x[i + 1], along);
  const cz = lerp(e.z[i], e.z[i + 1], along);
  const tx = lerp(e.tx[i], e.tx[i + 1], along);
  const tz = lerp(e.tz[i], e.tz[i + 1], along);
  proj.i = i;
  proj.f = along;
  proj.over = over;
  // Right-hand vector of a heading (tx, tz) is (-tz, tx).
  proj.lat = (x - cx) * -tz + (z - cz) * tx;
}

/** The connected network of route edges for one mountain. */
export class RouteGraph {
  readonly edges: RouteEdge[];
  readonly byId = new Map<string, RouteEdge>();
  private readonly nodes = new Map<string, NodeDef>();

  constructor(readonly def: MountainDef) {
    const noise = new Noise2(def.seed + 77);
    for (const n of def.nodes) this.nodes.set(n.id, n);
    this.edges = def.edges.map((e) => new RouteEdge(e, this.node(e.from), this.node(e.to), noise));
    const s = this.node(def.start);
    const f = this.node(def.finish);
    const hall = (id: string, name: string, from: NodeDef, to: NodeDef): RouteEdge =>
      new RouteEdge(
        {
          id, name, from: from.id, to: to.id, routeClass: 'common', points: [], wNode: 8.5,
          wall: { height: 34, width: 9 }, ridge: 1.1, ice: 0, powder: 0.05, roller: 0, trees: 0, rocks: 0, kickers: [], props: [],
        },
        from, to, noise, true,
      );
    this.edges.push(
      hall('start-hall', 'Frostgate Upper Hatch', { ...s, id: '_s', d: s.d - 60, y: s.y + 7, slope: 0.08 }, s),
      hall('finish-hall', 'Iron Hollow Door', f, { ...f, id: '_f', d: f.d + 70, y: f.y - 5, slope: 0.03 }),
    );
    for (const e of this.edges) this.byId.set(e.id, e);
  }

  node(id: string): NodeDef {
    const n = this.nodes.get(id);
    if (!n) throw new Error(`Unknown route node "${id}"`);
    return n;
  }

  edge(id: string): RouteEdge {
    const e = this.byId.get(id);
    if (!e) throw new Error(`Unknown route edge "${id}"`);
    return e;
  }

  /** Edges leaving the end of the given edge. */
  next(id: string): RouteEdge[] {
    const to = this.edge(id).def.to;
    return this.edges.filter((e) => !e.hall && e.def.from === to);
  }

  /** Shortest remaining distance to the finish from the start of each edge. */
  distanceToFinish(edgeId: string, s: number, prefer?: readonly string[]): number {
    const e = this.edge(edgeId);
    let rest = e.length - s;
    let cur = e;
    for (let guard = 0; guard < 32 && cur.def.to !== this.def.finish; guard++) {
      const options = this.next(cur.id);
      if (!options.length) break;
      const pick = options.find((o) => prefer?.includes(o.id)) ?? options.reduce((a, b) => (a.length <= b.length ? a : b));
      rest += pick.length;
      cur = pick;
    }
    return rest;
  }
}
