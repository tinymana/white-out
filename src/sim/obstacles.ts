import type { RailKind } from '../data/mountain';
import { clamp, lerp, smoothstep, yawOf } from './math';
import { makeRng, Noise2 } from './rng';
import type { RouteEdge, RouteGraph } from './routes';
import type { Terrain } from './terrain';

/**
 * Every solid thing on the mountain lives here. The renderer draws from the
 * same instances the collider hash is built from, so what you see is what you hit.
 */

export type SolidKind = 'tree' | 'rock' | 'steel' | 'concrete';

export interface TreeInst {
  x: number;
  y: number;
  z: number;
  h: number;
  rot: number;
  lean: number;
  variant: number;
}

export interface RockInst {
  x: number;
  y: number;
  z: number;
  r: number;
  sy: number;
  rot: number;
  variant: number;
}

export interface TowerInst {
  x: number;
  y: number;
  z: number;
  yaw: number;
  h: number;
  broken: boolean;
  line: number;
}

export interface GalleryInst {
  edge: string;
  s0: number;
  s1: number;
  half: number;
}

export interface PropInst {
  kind: 'trestle' | 'lodge' | 'wreck' | 'snowcat' | 'vent';
  x: number;
  y: number;
  z: number;
  yaw: number;
  half: number;
}

/** A straight rideable edge from its low uphill end (a) to its downhill end. */
export interface RailInst {
  kind: RailKind;
  ax: number;
  ay: number;
  az: number;
  /** Unit direction. */
  ux: number;
  uy: number;
  uz: number;
  len: number;
}

export interface MarkerInst {
  x: number;
  y: number;
  z: number;
  yaw: number;
  side: -1 | 1;
  routeClass: string;
}

export interface ForkSign {
  x: number;
  y: number;
  z: number;
  yaw: number;
  left: { name: string; cls: string };
  right: { name: string; cls: string };
}

export interface Collider {
  /** Segment end points; a circle has both ends equal. */
  ax: number;
  az: number;
  bx: number;
  bz: number;
  r: number;
  y0: number;
  y1: number;
  kind: SolidKind;
}

export interface Checkpoint {
  id: number;
  edge: string;
  s: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  half: number;
  name: string;
}

const HASH = 12;

export class ColliderHash {
  readonly list: Collider[] = [];
  private readonly map = new Map<number, number[]>();

  private key(ix: number, iz: number): number {
    return (ix + 4096) * 8192 + (iz + 4096);
  }

  add(c: Collider): void {
    const id = this.list.length;
    this.list.push(c);
    const pad = c.r + 1;
    const x0 = Math.floor((Math.min(c.ax, c.bx) - pad) / HASH);
    const x1 = Math.floor((Math.max(c.ax, c.bx) + pad) / HASH);
    const z0 = Math.floor((Math.min(c.az, c.bz) - pad) / HASH);
    const z1 = Math.floor((Math.max(c.az, c.bz) + pad) / HASH);
    for (let i = x0; i <= x1; i++) {
      for (let j = z0; j <= z1; j++) {
        const k = this.key(i, j);
        const cell = this.map.get(k);
        if (cell) cell.push(id);
        else this.map.set(k, [id]);
      }
    }
  }

  circle(x: number, z: number, r: number, y0: number, y1: number, kind: SolidKind): void {
    this.add({ ax: x, az: z, bx: x, bz: z, r, y0, y1, kind });
  }

  /** Visits colliders whose cell contains the point. */
  near(x: number, z: number, visit: (c: Collider) => void): void {
    const cell = this.map.get(this.key(Math.floor(x / HASH), Math.floor(z / HASH)));
    if (cell) for (const id of cell) visit(this.list[id]);
  }
}

export interface World {
  terrain: Terrain;
  graph: RouteGraph;
  colliders: ColliderHash;
  trees: TreeInst[];
  rocks: RockInst[];
  towers: TowerInst[];
  galleries: GalleryInst[];
  props: PropInst[];
  rails: RailInst[];
  markers: MarkerInst[];
  signs: ForkSign[];
  checkpoints: Checkpoint[];
}

export function populate(terrain: Terrain): World {
  const graph = terrain.graph;
  const def = graph.def;
  const rng = makeRng(def.seed + 501);
  const noise = new Noise2(def.seed + 9);
  const colliders = new ColliderHash();
  const world: World = {
    terrain, graph, colliders, trees: [], rocks: [], towers: [], galleries: [], props: [], rails: [], markers: [], signs: [], checkpoints: [],
  };
  const groundY = (x: number, z: number): number => terrain.gridHeight(x, z);

  // Authored structures first so scattered nature can avoid them.
  let line = 0;
  for (const e of graph.edges) {
    for (const p of e.def.props) {
      const s0 = p.t * e.length;
      if (p.kind === 'towerLine') {
        const s1 = (p.t2 ?? 1) * e.length;
        const n = Math.max(1, Math.round((s1 - s0) / (p.spacing ?? 85)));
        line++;
        for (let i = 0; i <= n; i++) {
          const o = e.offset(lerp(s0, s1, i / n), p.lat ?? 20);
          const y = groundY(o.x, o.z);
          const broken = i > 0 && i < n && rng() < 0.16;
          world.towers.push({ x: o.x, y, z: o.z, yaw: o.yaw, h: 12.5 + rng() * 1.5, broken, line });
          colliders.circle(o.x, o.z, 1.15, y - 3, y + 14, 'steel');
        }
      } else if (p.kind === 'gallery') {
        const s1 = (p.t2 ?? p.t + 0.05) * e.length;
        const half = 9.4;
        world.galleries.push({ edge: e.id, s0, s1, half });
        for (const side of [-1, 1]) {
          let prev = e.offset(s0 - 16, side * (half + 6));
          const steps = Math.ceil((s1 - s0) / 7);
          for (let i = 0; i <= steps; i++) {
            const o = e.offset(lerp(s0, s1, i / steps), side * (half + 0.4));
            const y = groundY(o.x, o.z);
            colliders.add({ ax: prev.x, az: prev.z, bx: o.x, bz: o.z, r: 0.4, y0: y - 4, y1: y + 7, kind: 'concrete' });
            prev = o;
          }
        }
      } else {
        const o = e.offset(s0, p.lat ?? 0);
        const y = groundY(o.x, o.z);
        world.props.push({ kind: p.kind, x: o.x, y, z: o.z, yaw: o.yaw, half: o.w });
        const bar = (len: number, r: number, top: number, yaw: number, kind: SolidKind): void => {
          const dx = (Math.sin(yaw) * len) / 2;
          const dz = (-Math.cos(yaw) * len) / 2;
          colliders.add({ ax: o.x - dx, az: o.z - dz, bx: o.x + dx, bz: o.z + dz, r, y0: y - 3, y1: y + top, kind });
        };
        if (p.kind === 'wreck') bar(6.4, 1.35, 2.7, o.yaw + 0.5, 'steel');
        else if (p.kind === 'snowcat') bar(4, 1.5, 2.8, o.yaw + 0.35, 'steel');
        else if (p.kind === 'vent') colliders.circle(o.x, o.z, 0.9, y - 2, y + 2.4, 'steel');
        else if (p.kind === 'lodge') bar(17, 5.5, 9, o.yaw + 0.1, 'concrete');
        else if (p.kind === 'trestle') {
          for (const side of [-1, 1]) {
            const q = e.offset(s0, side * (o.w + 2.6));
            const qy = groundY(q.x, q.z);
            colliders.circle(q.x, q.z, 1.1, qy - 4, qy + 24, 'steel');
          }
        }
      }
    }
  }

  for (const e of graph.edges) {
    for (const d of e.def.rails ?? []) {
      const s0 = d.t * e.length;
      const a = e.offset(s0, d.lat);
      const b = e.offset(s0 + d.length, d.lat);
      let ay = groundY(a.x, a.z) + 0.22;
      let by = groundY(b.x, b.z) + d.lift;
      // Clear every roll in the snow underneath, keeping the uphill end low enough to ride on to.
      for (let i = 1; i < 12; i++) {
        const k = i / 12;
        const gap = lerp(ay, by, k) - (groundY(lerp(a.x, b.x, k), lerp(a.z, b.z, k)) + 0.2);
        if (gap < 0) {
          by -= gap / Math.max(0.35, k);
          ay -= gap * (1 - k) * 0.4;
        }
      }
      const len = Math.hypot(b.x - a.x, by - ay, b.z - a.z);
      const r: RailInst = { kind: d.kind, ax: a.x, ay, az: a.z, ux: (b.x - a.x) / len, uy: (by - ay) / len, uz: (b.z - a.z) / len, len };
      world.rails.push(r);
      // Solid from the side, in short lengths so the top follows the slope. The first metres stay open to ride up.
      const n = Math.ceil(len / 4);
      for (let i = 0; i < n; i++) {
        const p = Math.max(1.6, (i / n) * len);
        const q = ((i + 1) / n) * len;
        if (q <= p) continue;
        const top = Math.min(ay + r.uy * p, ay + r.uy * q);
        colliders.add({ ax: a.x + r.ux * p, az: a.z + r.uz * p, bx: a.x + r.ux * q, bz: a.z + r.uz * q, r: 0.12, y0: top - 3, y1: top - 0.16, kind: d.kind === 'log' ? 'tree' : 'steel' });
      }
    }
  }

  // Portals at both ends.
  for (const id of ['start-hall', 'finish-hall']) {
    const e = graph.edge(id);
    for (const side of [-1, 1]) {
      const a = e.offset(0, side * 9.1);
      const b = e.offset(e.length, side * 9.1);
      colliders.add({ ax: a.x, az: a.z, bx: b.x, bz: b.z, r: 0.5, y0: -1e4, y1: 1e4, kind: 'concrete' });
    }
    if (id === 'finish-hall') {
      const o = e.offset(0, 0);
      for (const side of [-1, 1]) {
        const a = e.offset(-14, side * 20);
        const b = e.offset(0, side * 9.1);
        const y = groundY(o.x, o.z);
        colliders.add({ ax: a.x, az: a.z, bx: b.x, bz: b.z, r: 0.6, y0: y - 3, y1: y + 5, kind: 'concrete' });
      }
    }
  }

  const clearOfProps = (x: number, z: number, r: number): boolean => {
    let ok = true;
    colliders.near(x, z, (c) => {
      const cx = clamp(x, Math.min(c.ax, c.bx), Math.max(c.ax, c.bx));
      const cz = clamp(z, Math.min(c.az, c.bz), Math.max(c.az, c.bz));
      if (Math.hypot(x - cx, z - cz) < r + c.r) ok = false;
    });
    for (const g of world.galleries) {
      const e = graph.edge(g.edge);
      const i = e.nearestIndex(x, z);
      const s = i * e.step;
      if (s > g.s0 - 26 && s < g.s1 + 12 && Math.hypot(x - e.x[i], z - e.z[i]) < g.half + 7) ok = false;
    }
    for (const k of terrain.kickers) if (Math.hypot(x - k.x, z - k.z) < 16) ok = false;
    return ok;
  };

  const nrm = { x: 0, y: 1, z: 0 };
  const hall = (id: string): boolean => id === 'start-hall' || id === 'finish-hall';

  // Forest and boulders on a jittered grid.
  const step = 6.4;
  for (let gx = terrain.minX + 20; gx < terrain.maxX - 20; gx += step) {
    for (let gz = terrain.minZ + 20; gz < terrain.maxZ - 20; gz += step) {
      const x = gx + (rng() - 0.5) * step * 0.95;
      const z = gz + (rng() - 0.5) * step * 0.95;
      const roll = rng();
      const size = rng();
      const rot = rng() * Math.PI * 2;
      const variant = Math.floor(rng() * 3);
      const out = terrain.outside(x, z);
      if (out > 105 || out < 1.4) continue;
      const hit = terrain.locate(x, z);
      if (!hit || hall(hit.edge.id)) continue;
      if (hit.edge.id === 'gate-run' && hit.s < 34) continue;
      if (hit.edge.id === 'hollow-apron' && hit.edge.length - hit.s < 46) continue;
      terrain.normal(x, z, nrm, 1.5);
      const forest = smoothstep(-0.35, 0.35, noise.fbm(x / 70, z / 70, 2) + (hit.edge.def.trees - 0.55) * 0.9);
      const want = hit.edge.def.trees * forest * smoothstep(1.4, 9, out) * smoothstep(0.62, 0.8, nrm.y) * (1 - smoothstep(60, 105, out) * 0.6);
      if (roll < want * 0.72) {
        if (!clearOfProps(x, z, 3.4)) continue;
        const h = lerp(5.2, 13.5, size * size * 0.75 + 0.25 * smoothstep(3, 26, out));
        const y = groundY(x, z) - 0.25;
        world.trees.push({ x, y, z, h, rot, lean: (rng() - 0.5) * 0.09, variant });
        colliders.circle(x, z, 0.24 + h * 0.022, y - 1, y + h * 0.8, 'tree');
      } else if (roll > 0.962 && out > 3 && nrm.y < 0.985) {
        const r = lerp(0.7, 3.4, size ** 2.4);
        if (!clearOfProps(x, z, r + 1.5)) continue;
        const y = groundY(x, z);
        const sy = lerp(0.55, 1, rng());
        world.rocks.push({ x, y: y - r * 0.28, z, r, sy, rot, variant });
        colliders.circle(x, z, r * 0.8, y - 2, y + r * sy * 0.6, 'rock');
      }
    }
  }

  // Readable on-floor hazards: small clusters that always leave a clean line.
  for (const e of graph.edges) {
    if (e.hall || e.def.rocks <= 0) continue;
    const gap = lerp(170, 44, e.def.rocks);
    let side = rng() < 0.5 ? -1 : 1;
    for (let s = 70; s < e.length - 60; s += gap * lerp(0.75, 1.35, rng())) {
      const w = e.at(s).w;
      side = -side;
      const n = 1 + Math.floor(rng() * 2.4);
      for (let i = 0; i < n; i++) {
        const lat = side * w * lerp(0.42, 0.98, rng());
        const o = e.offset(s + rng() * 7, lat);
        const r = lerp(0.55, 1.5, rng() ** 1.6);
        if (!clearOfProps(o.x, o.z, r + 2.4)) continue;
        const y = groundY(o.x, o.z);
        const sy = lerp(0.7, 1.05, rng());
        world.rocks.push({ x: o.x, y: y - r * 0.22, z: o.z, r, sy, rot: rng() * 6.28, variant: Math.floor(rng() * 3) });
        colliders.circle(o.x, o.z, r * 0.82, y - 2, y + r * sy * 0.66, 'rock');
      }
    }
  }

  // Outcrops break up the canyon walls. They sit above the ride line, embedded in the face.
  for (const e of graph.edges) {
    if (e.hall || e.def.wall.height < 30) continue;
    for (let s = 40; s < e.length - 40; s += 9 + rng() * 9) {
      for (const side of [-1, 1]) {
        if (rng() < 0.25) continue;
        const o = e.offset(s, side * (e.at(s).w + lerp(6, 17, rng())));
        const r = lerp(2.2, 6.2, rng() ** 1.4);
        if (terrain.outside(o.x, o.z) < 5 || !clearOfProps(o.x, o.z, r)) continue;
        const y = groundY(o.x, o.z);
        world.rocks.push({ x: o.x, y: y - r * 0.25, z: o.z, r, sy: lerp(0.8, 1.7, rng()), rot: rng() * 6.28, variant: Math.floor(rng() * 3) });
        colliders.circle(o.x, o.z, r * 0.72, y - r, y + r, 'rock');
      }
    }
  }

  // Route marker poles either side of each trail; class is encoded by colour and stripe count.
  for (const e of graph.edges) {
    if (e.hall) continue;
    const gap = e.def.routeClass === 'dangerous' ? 46 : 54;
    for (let s = 26; s < e.length - 14; s += gap) {
      for (const side of [-1, 1] as const) {
        const w = e.at(s).w;
        const o = e.offset(s, side * (w + 1.1));
        // Skip poles that would stand on a neighbouring trail near forks.
        if (terrain.outside(o.x, o.z) < 0.35) continue;
        if (world.galleries.some((g) => g.edge === e.id && s > g.s0 - 18 && s < g.s1 + 6)) continue;
        world.markers.push({ x: o.x, y: groundY(o.x, o.z), z: o.z, yaw: o.yaw, side, routeClass: e.def.routeClass });
      }
    }
  }

  const label = (e: RouteEdge): { name: string; cls: string } => ({ name: e.def.name, cls: e.def.routeClass });
  for (const n of def.nodes) {
    const outs = graph.edges.filter((e) => !e.hall && e.def.from === n.id);
    if (outs.length < 2) continue;
    const ang = (e: RouteEdge): number => {
      const i = Math.min(e.n - 1, 40);
      return yawOf(e.x[i] - n.x, e.z[i] + n.d);
    };
    const [l, r] = [...outs].sort((a, b) => ang(a) - ang(b));
    // The sign stands on the snow island where the two trails have fully parted.
    let s = 40;
    let mid = { x: n.x, z: -n.d };
    for (; s < 220; s += 4) {
      const a = l.at(s);
      const b = r.at(s);
      mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
      if (terrain.outside(mid.x, mid.z) > 1.8) break;
    }
    const y = groundY(mid.x, mid.z);
    world.signs.push({ x: mid.x, y, z: mid.z, yaw: n.yaw, left: label(l), right: label(r) });
    colliders.circle(mid.x, mid.z, 0.5, y - 1, y + 6, 'steel');
  }

  // Checkpoints: one relay beacon roughly every 300 m, never inside a structure.
  let id = 0;
  const names = ['Relay', 'Beacon', 'Marker'];
  for (const e of graph.edges) {
    if (e.hall) continue;
    const count = Math.max(1, Math.round(e.length / 300));
    for (let i = 0; i < count; i++) {
      let s = i === 0 ? Math.min(42, e.length * 0.2) : (i / count) * e.length;
      const g = world.galleries.find((q) => q.edge === e.id && s > q.s0 - 40 && s < q.s1 + 10);
      if (g) s = g.s1 + 24;
      const o = e.offset(s, 0);
      world.checkpoints.push({
        id: id++, edge: e.id, s, x: o.x, y: groundY(o.x, o.z), z: o.z, yaw: o.yaw, half: o.w,
        name: `${e.def.name} ${names[i % 3]} ${i + 1}`,
      });
    }
  }
  return world;
}
