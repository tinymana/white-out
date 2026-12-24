import type { MountainDef } from '../data/mountain';
import { clamp, clamp01, lerp, smoothstep } from './math';
import { projectOnEdge, proj, RouteGraph, type EdgeHit, type RouteEdge } from './routes';
import { Noise2 } from './rng';

export const CELL = 2;
const COARSE = 16;

/** Unit vector pointing towards the storm-filtered sun. Shared by the bake and the renderer. */
export const SUN_DIR = ((): { x: number; y: number; z: number } => {
  const x = -0.74;
  const y = 0.46;
  const z = -0.5;
  const l = Math.hypot(x, y, z);
  return { x: x / l, y: y / l, z: z / l };
})();

export interface Kicker {
  x: number;
  z: number;
  yaw: number;
  width: number;
  length: number;
  height: number;
}

export interface Surface {
  /** 0..1 hard ice. */
  ice: number;
  /** 0..1 loose snow depth. */
  powder: number;
  /** Metres outside the nearest rideable floor. */
  out: number;
}

/** Baked heightfield plus surface layers. All queries are pure and allocation-light. */
export class Terrain {
  readonly nx: number;
  readonly nz: number;
  readonly minX: number;
  /** North edge; world z runs from maxZ down to minZ as the rider descends. */
  readonly minZ: number;
  readonly maxX: number;
  readonly maxZ: number;
  readonly h: Float32Array;
  readonly ice: Uint8Array;
  readonly powder: Uint8Array;
  readonly out: Uint8Array;
  /** Baked large-scale sunlight and sky visibility at half resolution. */
  readonly sun: Uint8Array;
  readonly ao: Uint8Array;
  readonly lx: number;
  readonly lz: number;
  readonly kickers: Kicker[] = [];

  /** Coarse per-edge nearest sample hints, -1 when the edge is far away. */
  private readonly cnx: number;
  private readonly cnz: number;
  private readonly hint: Int16Array;

  constructor(
    readonly def: MountainDef,
    readonly graph: RouteGraph,
  ) {
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    for (const e of graph.edges) {
      for (let i = 0; i < e.n; i++) {
        x0 = Math.min(x0, e.x[i]);
        x1 = Math.max(x1, e.x[i]);
        z0 = Math.min(z0, e.z[i]);
        z1 = Math.max(z1, e.z[i]);
      }
    }
    const pad = 240;
    const snap = (v: number, up: boolean): number => (up ? Math.ceil(v / 64) : Math.floor(v / 64)) * 64;
    this.minX = snap(x0 - pad, false);
    this.maxX = snap(x1 + pad, true);
    this.minZ = snap(z0 - 130, false);
    this.maxZ = snap(z1 + 130, true);
    this.nx = (this.maxX - this.minX) / CELL + 1;
    this.nz = (this.maxZ - this.minZ) / CELL + 1;
    const n = this.nx * this.nz;
    this.h = new Float32Array(n);
    this.ice = new Uint8Array(n);
    this.powder = new Uint8Array(n);
    this.out = new Uint8Array(n);
    this.lx = Math.floor((this.nx - 1) / 2) + 1;
    this.lz = Math.floor((this.nz - 1) / 2) + 1;
    this.sun = new Uint8Array(this.lx * this.lz);
    this.ao = new Uint8Array(this.lx * this.lz);
    this.cnx = (this.maxX - this.minX) / COARSE + 1;
    this.cnz = (this.maxZ - this.minZ) / COARSE + 1;
    this.hint = new Int16Array(this.cnx * this.cnz * graph.edges.length).fill(-1);
  }

  /** Runs the bake in stages so a loading screen can repaint between them. */
  async bake(tick: (progress: number, label: string) => Promise<void> | void): Promise<void> {
    const ref = this.bakeCoarse();
    await tick(0.12, 'Surveying the face');
    const rows = 160;
    for (let j = 0; j < this.nz; j += rows) {
      this.bakeRows(j, Math.min(this.nz, j + rows), ref);
      await tick(0.12 + 0.68 * Math.min(1, (j + rows) / this.nz), 'Cutting the snowpack');
    }
    this.bakeLight();
    await tick(0.92, 'Tracking the light');
    for (const e of this.graph.edges) {
      for (const k of e.def.kickers) {
        const p = e.offset(k.t * e.length, k.lat);
        this.kickers.push({ x: p.x, z: p.z, yaw: p.yaw, width: k.width, length: k.length, height: k.height });
      }
    }
  }

  private bakeCoarse(): Float32Array {
    const { cnx, cnz, graph, hint } = this;
    const ref = new Float32Array(cnx * cnz);
    const ne = graph.edges.length;
    for (let j = 0; j < cnz; j++) {
      const z = this.minZ + j * COARSE;
      for (let i = 0; i < cnx; i++) {
        const x = this.minX + i * COARSE;
        let sw = 0;
        let sh = 0;
        for (let k = 0; k < ne; k++) {
          const e = graph.edges[k];
          const idx = e.nearestIndex(x, z);
          const d = Math.hypot(x - e.x[idx], z - e.z[idx]);
          if (d < 300) hint[(j * cnx + i) * ne + k] = idx;
          const w = 1 / (1 + (d / 26) ** 3.2);
          sw += w;
          sh += w * e.y[idx];
        }
        ref[j * cnx + i] = sh / sw;
      }
    }
    // The nearest-sample lookup has seams along medial axes; relax them away.
    for (let pass = 0; pass < 5; pass++) {
      const src = ref.slice();
      for (let j = 1; j < cnz - 1; j++) {
        for (let i = 1; i < cnx - 1; i++) {
          const o = j * cnx + i;
          ref[o] = (src[o] * 2 + src[o - 1] + src[o + 1] + src[o - cnx] + src[o + cnx]) / 6;
        }
      }
    }
    return ref;
  }

  private bakeRows(j0: number, j1: number, ref: Float32Array): void {
    const { nx, cnx, graph, hint } = this;
    const ne = graph.edges.length;
    const n1 = new Noise2(this.def.seed + 1);
    const n2 = new Noise2(this.def.seed + 2);
    const n3 = new Noise2(this.def.seed + 3);
    for (let j = j0; j < j1; j++) {
      const z = this.minZ + j * CELL;
      const cj = Math.min(this.cnz - 2, Math.floor((j * CELL) / COARSE));
      const fj = (j * CELL) / COARSE - cj;
      for (let i = 0; i < nx; i++) {
        const x = this.minX + i * CELL;
        const ci = Math.min(cnx - 2, Math.floor((i * CELL) / COARSE));
        const fi = (i * CELL) / COARSE - ci;
        const c = cj * cnx + ci;
        const ce = (cj + (fj > 0.5 ? 1 : 0)) * cnx + ci + (fi > 0.5 ? 1 : 0);
        // Smooth interpolation of the far reference surface.
        const sfi = fi * fi * (3 - 2 * fi);
        const sfj = fj * fj * (3 - 2 * fj);
        const refY = lerp(lerp(ref[c], ref[c + 1], sfi), lerp(ref[c + cnx], ref[c + cnx + 1], sfi), sfj);

        let sw = 0;
        let floor = 0;
        let wallH = 0;
        let wallW = 0;
        let ridge = 0;
        let iceP = 0;
        let powP = 0;
        let tmin = 1e9;
        for (let k = 0; k < ne; k++) {
          const hi = hint[ce * ne + k];
          if (hi < 0) continue;
          const e = graph.edges[k];
          projectOnEdge(e, x, z, hi, 7);
          const idx = proj.i;
          const f = proj.f;
          const w = lerp(e.w[idx], e.w[idx + 1], f);
          const side = Math.max(0, Math.abs(proj.lat) - w);
          const t = proj.over > 0 ? Math.hypot(side, proj.over) : side;
          if (t > 235) continue;
          if (t < tmin) tmin = t;
          const tiltLat = clamp(proj.lat, -w * 1.25, w * 1.25);
          const tilt = lerp(e.tilt[idx], e.tilt[idx + 1], f);
          const slopeOut = proj.over > 0 ? 0 : 1;
          const y = lerp(e.y[idx], e.y[idx + 1], f) - tiltLat * tilt * slopeOut;
          const inv = 1 / (t + 1.2);
          const wt = inv * inv * inv;
          sw += wt;
          floor += wt * y;
          wallH += wt * e.def.wall.height;
          wallW += wt * e.def.wall.width;
          ridge += wt * e.def.ridge;
          iceP += wt * e.def.ice;
          powP += wt * e.def.powder;
        }
        const wx = n2.get(x / 160, z / 160) * 46;
        const wz = n2.get(x / 160 + 40, z / 160 - 7) * 46;
        const big = n1.ridged((x + wx) / 330, (z + wz) / 420, 5);
        const med = n2.fbm(x / 34, z / 34, 3);
        const small = n3.get(x / 7.3, z / 7.3);
        const o = j * nx + i;
        let y: number;
        let out: number;
        if (sw > 0) {
          const s = 1 / sw;
          floor *= s;
          wallH *= s;
          wallW *= s;
          ridge *= s;
          iceP *= s;
          powP *= s;
          out = tmin;
          const wt = clamp01(tmin / wallW);
          const far = smoothstep(120, 225, tmin);
          const wall = lerp(wallH * wt * wt * (3 - 2 * wt), 12, far);
          const away = smoothstep(wallW * 0.5, wallW + 105, tmin);
          ridge = lerp(ridge, 0.95, far);
          const steepness = clamp01(wallH / wallW / 2.4);
          y = lerp(floor, refY, smoothstep(30, 130, tmin));
          y += wall * (1 + med * 0.35 * wt * (1 - far));
          y += away * ridge * (10 + 128 * big);
          y += smoothstep(70, 220, tmin) * 62;
          y += med * (0.18 + 3.6 * smoothstep(2, 30, tmin));
          // Broken rock on the steep canyon faces.
          y += steepness * smoothstep(2, 9, tmin) * (1 - smoothstep(24, 60, tmin)) * (small * 1.9 + med * 5);
          y += small * 0.055;
        } else {
          out = 255;
          y = refY + 74 + (10 + 128 * big) * 0.95 + med * 3.78;
        }
        this.h[o] = y;
        this.out[o] = Math.min(255, out);
        const onFloor = 1 - smoothstep(0, 5, out);
        const iceN = n2.fbm(x / 15 + 31, z / 27 - 12, 2) * 0.5 + 0.5;
        this.ice[o] = Math.round(255 * onFloor * smoothstep(0.86 - iceP * 0.62, 0.96 - iceP * 0.62, iceN) * (iceP > 0.01 ? 1 : 0));
        const powN = n3.fbm(x / 41, z / 41, 2) * 0.5 + 0.5;
        const pow = clamp01(powP * (0.35 + 1.3 * powN) + 0.62 * smoothstep(-0.5, 6, out) * (0.65 + 0.5 * powN));
        this.powder[o] = Math.round(255 * pow);
      }
    }
  }

  private bakeLight(): void {
    const { lx, lz, nx, h } = this;
    const hor = Math.hypot(SUN_DIR.x, SUN_DIR.z);
    const dx = SUN_DIR.x / hor;
    const dz = SUN_DIR.z / hor;
    const tan = SUN_DIR.y / hor;
    const at = (i: number, j: number): number => h[Math.min(this.nz - 1, j * 2) * nx + Math.min(nx - 1, i * 2)];
    const low = new Float32Array(lx * lz);
    for (let j = 0; j < lz; j++) for (let i = 0; i < lx; i++) low[j * lx + i] = at(i, j);
    for (let j = 0; j < lz; j++) {
      for (let i = 0; i < lx; i++) {
        const y0 = low[j * lx + i] + 0.6;
        let worst = 1;
        let dist = 5;
        for (let k = 0; k < 24; k++) {
          const px = i + (dx * dist) / (CELL * 2);
          const pz = j + (dz * dist) / (CELL * 2);
          const ix = Math.floor(px);
          const iz = Math.floor(pz);
          if (ix < 0 || iz < 0 || ix >= lx - 1 || iz >= lz - 1) break;
          const fx = px - ix;
          const fz = pz - iz;
          const o = iz * lx + ix;
          const hh = lerp(lerp(low[o], low[o + 1], fx), lerp(low[o + lx], low[o + lx + 1], fx), fz);
          const clear = (y0 + dist * tan - hh) / (dist * 0.09 + 1.2);
          if (clear < worst) worst = clear;
          if (worst <= -1) break;
          dist *= 1.2;
        }
        this.sun[j * lx + i] = Math.round(255 * smoothstep(-1, 1, worst));
      }
    }
    // Sky occlusion from a two-scale height blur: hollows darken, crests stay open.
    const blur = (src: Float32Array, r: number): Float32Array => {
      const a = new Float32Array(src.length);
      const b = new Float32Array(src.length);
      const inv = 1 / (2 * r + 1);
      for (let j = 0; j < lz; j++) {
        let sum = 0;
        for (let i = -r; i <= r; i++) sum += src[j * lx + clamp(i, 0, lx - 1)];
        for (let i = 0; i < lx; i++) {
          a[j * lx + i] = sum * inv;
          sum += src[j * lx + Math.min(lx - 1, i + r + 1)] - src[j * lx + Math.max(0, i - r)];
        }
      }
      for (let i = 0; i < lx; i++) {
        let sum = 0;
        for (let j = -r; j <= r; j++) sum += a[clamp(j, 0, lz - 1) * lx + i];
        for (let j = 0; j < lz; j++) {
          b[j * lx + i] = sum * inv;
          sum += a[Math.min(lz - 1, j + r + 1) * lx + i] - a[Math.max(0, j - r) * lx + i];
        }
      }
      return b;
    };
    const b1 = blur(low, 3);
    const b2 = blur(low, 11);
    for (let i = 0; i < low.length; i++) {
      const occ = Math.max(0, b1[i] - low[i]) * 0.09 + Math.max(0, b2[i] - low[i]) * 0.021;
      this.ao[i] = Math.round(255 * clamp(1 - occ, 0.32, 1));
    }
  }

  /** Bicubic (Catmull-Rom) height of the baked grid, without jump ramps. */
  gridHeight(x: number, z: number): number {
    const gx = clamp((x - this.minX) / CELL, 1, this.nx - 3.001);
    const gz = clamp((z - this.minZ) / CELL, 1, this.nz - 3.001);
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const { h, nx } = this;
    const a0 = -0.5 * fx + fx * fx - 0.5 * fx * fx * fx;
    const a1 = 1 - 2.5 * fx * fx + 1.5 * fx * fx * fx;
    const a2 = 0.5 * fx + 2 * fx * fx - 1.5 * fx * fx * fx;
    const a3 = -0.5 * fx * fx + 0.5 * fx * fx * fx;
    const b0 = -0.5 * fz + fz * fz - 0.5 * fz * fz * fz;
    const b1 = 1 - 2.5 * fz * fz + 1.5 * fz * fz * fz;
    const b2 = 0.5 * fz + 2 * fz * fz - 1.5 * fz * fz * fz;
    const b3 = -0.5 * fz * fz + 0.5 * fz * fz * fz;
    let o = (iz - 1) * nx + ix - 1;
    const r0 = h[o] * a0 + h[o + 1] * a1 + h[o + 2] * a2 + h[o + 3] * a3;
    o += nx;
    const r1 = h[o] * a0 + h[o + 1] * a1 + h[o + 2] * a2 + h[o + 3] * a3;
    o += nx;
    const r2 = h[o] * a0 + h[o + 1] * a1 + h[o + 2] * a2 + h[o + 3] * a3;
    o += nx;
    const r3 = h[o] * a0 + h[o + 1] * a1 + h[o + 2] * a2 + h[o + 3] * a3;
    return r0 * b0 + r1 * b1 + r2 * b2 + r3 * b3;
  }

  /** World-space gradient of the last rampHeight() hit; zero past the lip. */
  private rgx = 0;
  private rgz = 0;

  /** Extra height added by packed-snow jump ramps. */
  rampHeight(x: number, z: number): number {
    let best = 0;
    this.rgx = 0;
    this.rgz = 0;
    for (const k of this.kickers) {
      const dx = x - k.x;
      const dz = z - k.z;
      if (dx * dx + dz * dz > 200) continue;
      const s = Math.sin(k.yaw);
      const c = -Math.cos(k.yaw);
      const u = dx * s + dz * c;
      if (u < 0 || u > k.length + 0.45) continue;
      const v = Math.abs(dx * -c + dz * s);
      const half = k.width / 2;
      if (v > half + 0.9) continue;
      const t = Math.min(1, u / k.length);
      let y = k.height * (0.28 * t + 0.72 * t * t);
      let g = (k.height / k.length) * (0.28 + 1.44 * t);
      if (u > k.length) {
        y *= 1 - (u - k.length) / 0.45;
        g = 0;
      }
      if (v > half) {
        const q = 1 - (v - half) / 0.9;
        y *= q;
        g *= q;
      }
      if (y > best) {
        best = y;
        this.rgx = g * s;
        this.rgz = g * c;
      }
    }
    return best;
  }

  height(x: number, z: number): number {
    return this.gridHeight(x, z) + this.rampHeight(x, z);
  }

  /**
   * Surface normal over a board-sized footprint. Ramp slope is added
   * analytically so a rider is not tipped forward before actually leaving the lip.
   */
  normal(x: number, z: number, out: { x: number; y: number; z: number }, e = 0.55): void {
    this.rampHeight(x, z);
    const dx = (this.gridHeight(x + e, z) - this.gridHeight(x - e, z)) / (2 * e) + this.rgx;
    const dz = (this.gridHeight(x, z + e) - this.gridHeight(x, z - e)) / (2 * e) + this.rgz;
    const l = 1 / Math.sqrt(dx * dx + dz * dz + 1);
    out.x = -dx * l;
    out.y = l;
    out.z = -dz * l;
  }

  private bilinear(a: Uint8Array, x: number, z: number): number {
    const gx = clamp((x - this.minX) / CELL, 0, this.nx - 1.001);
    const gz = clamp((z - this.minZ) / CELL, 0, this.nz - 1.001);
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const o = iz * this.nx + ix;
    const fx = gx - ix;
    return lerp(lerp(a[o], a[o + 1], fx), lerp(a[o + this.nx], a[o + this.nx + 1], fx), gz - iz);
  }

  surface(x: number, z: number, s: Surface): void {
    s.ice = this.bilinear(this.ice, x, z) / 255;
    s.powder = this.bilinear(this.powder, x, z) / 255;
    s.out = this.bilinear(this.out, x, z);
  }

  outside(x: number, z: number): number {
    return this.bilinear(this.out, x, z);
  }

  private low(a: Uint8Array, x: number, z: number): number {
    const gx = clamp((x - this.minX) / (CELL * 2), 0, this.lx - 1.001);
    const gz = clamp((z - this.minZ) / (CELL * 2), 0, this.lz - 1.001);
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const o = iz * this.lx + ix;
    const fx = gx - ix;
    return lerp(lerp(a[o], a[o + 1], fx), lerp(a[o + this.lx], a[o + this.lx + 1], fx), gz - iz) / 255;
  }

  sunAt(x: number, z: number): number {
    return this.low(this.sun, x, z);
  }

  aoAt(x: number, z: number): number {
    return this.low(this.ao, x, z);
  }

  inside(x: number, z: number, margin = 12): boolean {
    return x > this.minX + margin && x < this.maxX - margin && z > this.minZ + margin && z < this.maxZ - margin;
  }

  /** Finds the best matching route edge, favouring `prefer` while still on or near its floor. */
  locate(x: number, z: number, prefer?: string): EdgeHit | null {
    const ne = this.graph.edges.length;
    const ci = clamp(Math.round((x - this.minX) / COARSE), 0, this.cnx - 1);
    const cj = clamp(Math.round((z - this.minZ) / COARSE), 0, this.cnz - 1);
    const c = (cj * this.cnx + ci) * ne;
    let best: EdgeHit | null = null;
    let score = Infinity;
    for (let k = 0; k < ne; k++) {
      const hi = this.hint[c + k];
      if (hi < 0) continue;
      const e: RouteEdge = this.graph.edges[k];
      projectOnEdge(e, x, z, hi, 7);
      const w = lerp(e.w[proj.i], e.w[proj.i + 1], proj.f);
      const side = Math.max(0, Math.abs(proj.lat) - w);
      const out = Math.hypot(side, proj.over);
      const sc = out + (Math.abs(proj.lat) / w) * 0.5 + (e.hall ? 6 : 0) - (e.id === prefer ? 4 : 0) + proj.over * 2;
      if (sc < score) {
        score = sc;
        best = { edge: e, s: (proj.i + proj.f) * e.step, lat: proj.lat, out };
      }
    }
    return best;
  }
}
