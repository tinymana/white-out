import * as THREE from 'three';
import { Noise2 } from '../sim/rng';

/**
 * The courier is modelled in code: a signed-distance sculpt of layered winter
 * clothing, meshed once at load with surface nets and skinned to 16 bones.
 * No external model is used, so the asset is original and trivially replaceable
 * (see docs/ASSETS.md, slot "rider").
 *
 * Sculpt space: metres, +Y up, facing +Z, the rider's left is +X.
 */

export const BONES = [
  'hips', 'spine', 'chest', 'head', 'armL', 'foreL', 'handL', 'armR', 'foreR', 'handR', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR',
] as const;
export type BoneName = (typeof BONES)[number];

type P3 = readonly [number, number, number];

/** Bind-pose segments: start, end and the reference direction that fixes twist. */
export const BIND: Record<BoneName, { a: P3; b: P3; ref: P3 }> = {
  hips: { a: [0, 0.93, 0], b: [0, 1.08, 0], ref: [0, 0, 1] },
  spine: { a: [0, 1.08, 0], b: [0, 1.26, 0], ref: [0, 0, 1] },
  chest: { a: [0, 1.26, 0], b: [0, 1.52, 0], ref: [0, 0, 1] },
  head: { a: [0, 1.57, 0], b: [0, 1.86, 0], ref: [0, 0, 1] },
  armL: { a: [0.2, 1.46, 0], b: [0.43, 1.27, 0], ref: [0, 0, 1] },
  foreL: { a: [0.43, 1.27, 0], b: [0.645, 1.095, 0], ref: [0, 0, 1] },
  handL: { a: [0.645, 1.095, 0], b: [0.78, 0.985, 0], ref: [0, 0, 1] },
  armR: { a: [-0.2, 1.46, 0], b: [-0.43, 1.27, 0], ref: [0, 0, 1] },
  foreR: { a: [-0.43, 1.27, 0], b: [-0.645, 1.095, 0], ref: [0, 0, 1] },
  handR: { a: [-0.645, 1.095, 0], b: [-0.78, 0.985, 0], ref: [0, 0, 1] },
  thighL: { a: [0.1, 0.94, 0], b: [0.135, 0.52, 0.015], ref: [0, 0, 1] },
  shinL: { a: [0.135, 0.52, 0.015], b: [0.16, 0.11, 0], ref: [0, 0, 1] },
  footL: { a: [0.16, 0.11, 0], b: [0.16, 0.05, 0.14], ref: [0, 1, 0] },
  thighR: { a: [-0.1, 0.94, 0], b: [-0.135, 0.52, 0.015], ref: [0, 0, 1] },
  shinR: { a: [-0.135, 0.52, 0.015], b: [-0.16, 0.11, 0], ref: [0, 0, 1] },
  footR: { a: [-0.16, 0.11, 0], b: [-0.16, 0.05, 0.14], ref: [0, 1, 0] },
};

export const LIMB = {
  thigh: Math.hypot(0.035, 0.42, 0.015),
  shin: Math.hypot(0.025, 0.41, 0.015),
  upper: Math.hypot(0.23, 0.19),
  fore: Math.hypot(0.215, 0.175),
} as const;

const enum Part {
  Jacket,
  Pants,
  Glove,
  Boot,
  Beanie,
  Scarf,
  Face,
  Hood,
}

const COLOR: Record<Part, [number, number, number]> = {
  [Part.Jacket]: [0.052, 0.058, 0.066],
  [Part.Pants]: [0.075, 0.08, 0.087],
  [Part.Glove]: [0.026, 0.028, 0.032],
  [Part.Boot]: [0.04, 0.042, 0.046],
  [Part.Beanie]: [0.045, 0.049, 0.056],
  [Part.Scarf]: [0.15, 0.16, 0.172],
  [Part.Face]: [0.2, 0.13, 0.1],
  [Part.Hood]: [0.075, 0.083, 0.094],
};

const len3 = (x: number, y: number, z: number): number => Math.sqrt(x * x + y * y + z * z);
const smin = (a: number, b: number, k: number): number => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

/** Capsule whose radius tapers from ra to rb. */
function taper(x: number, y: number, z: number, a: P3, b: P3, ra: number, rb: number): number {
  const bx = b[0] - a[0];
  const by = b[1] - a[1];
  const bz = b[2] - a[2];
  const px = x - a[0];
  const py = y - a[1];
  const pz = z - a[2];
  const t = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)));
  return len3(px - bx * t, py - by * t, pz - bz * t) - (ra + (rb - ra) * t);
}

const ellipsoid = (x: number, y: number, z: number, rx: number, ry: number, rz: number): number => {
  const k0 = len3(x / rx, y / ry, z / rz);
  const k1 = len3(x / (rx * rx), y / (ry * ry), z / (rz * rz));
  return k0 < 1e-5 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
};

const roundBox = (x: number, y: number, z: number, hx: number, hy: number, hz: number, r: number): number => {
  const qx = Math.abs(x) - hx + r;
  const qy = Math.abs(y) - hy + r;
  const qz = Math.abs(z) - hz + r;
  return len3(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
};

const mix3 = (a: P3, b: P3, t: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const noise = new Noise2(314);
/** Cheap 3D-ish noise from three 2D slices. */
const n3 = (x: number, y: number, z: number): number => (noise.get(x + z * 0.37, y) + noise.get(y + 7.7, z - x * 0.31)) * 0.6;

/** Fabric folds: compressed rings near joints, long drag lines elsewhere. */
function folds(x: number, y: number, z: number, amp: number): number {
  const w = n3(x * 5, y * 5, z * 5);
  const rings = Math.sin(y * 78 + x * 22 + w * 5.5) * 0.5 + Math.sin(y * 43 - z * 38 + w * 7 + 1.3) * 0.7;
  return (rings * (0.55 + 0.45 * n3(x * 9 + 4, y * 7, z * 9)) + n3(x * 17, y * 17, z * 17) * 0.8) * amp;
}

let lastPart: Part = Part.Jacket;

/** Full sculpt distance; also records which garment is closest. */
function sculpt(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  let d = 9;
  let part = Part.Jacket;
  const put = (v: number, p: Part): void => {
    if (v < d) {
      d = v;
      part = p;
    }
  };

  // Jacket: torso barrel, chest, shoulders, hem and sleeves melt together.
  if (y > 0.72 && y < 1.68) {
    let j = taper(x / 1.22, y, z / 0.92, [0, 0.98, -0.005], [0, 1.4, 0.005], 0.158, 0.168);
    j = smin(j, ellipsoid(x, y - 1.4, z - 0.012, 0.235, 0.16, 0.158), 0.08);
    j = smin(j, ellipsoid(x, y - 0.9, z, 0.202, 0.085, 0.172), 0.05);
    const sh = BIND.armL.a;
    const el = BIND.foreL.a;
    const wr = BIND.handL.a;
    let arm = taper(ax, y, z, sh, el, 0.092, 0.072);
    arm = smin(arm, taper(ax, y, z, el, wr, 0.074, 0.06), 0.03);
    arm = smin(arm, taper(ax, y, z, mix3(el, wr, 0.8), mix3(el, wr, 0.93), 0.064, 0.066), 0.012);
    j = smin(j, arm, 0.075);
    j += folds(x, y, z, 0.0034 + 0.0022 * Math.max(0, ax - 0.22));
    put(j, Part.Jacket);
    // Hood bunched behind the neck.
    let h = ellipsoid(x, y - 1.515, z + 0.105, 0.152, 0.078, 0.083);
    h = smin(h, ellipsoid(ax - 0.1, y - 1.535, z + 0.02, 0.062, 0.05, 0.105), 0.05);
    put(h + folds(x * 1.4, y * 1.2, z, 0.0036), Part.Hood);
  }

  // Loose trousers stacked over the boots.
  if (y < 1.1 && y > 0.04) {
    const hp = BIND.thighL.a;
    const kn = BIND.shinL.a;
    const an = BIND.footL.a;
    let p = taper(ax, y, z, hp, kn, 0.122, 0.094);
    p = smin(p, taper(ax, y, z, kn, mix3(kn, an, 0.86), 0.096, 0.108), 0.05);
    p = smin(p, ellipsoid(x, y - 0.95, z, 0.178, 0.11, 0.142), 0.06);
    p = Math.max(p, 0.135 - y);
    p += folds(ax * 1.1, y * 0.9 + 3, z, 0.0046);
    put(p, Part.Pants);
  }

  // Boots.
  if (y < 0.34) {
    let b = roundBox(ax - 0.16, y - 0.062, z - 0.042, 0.062, 0.058, 0.158, 0.042);
    b = smin(b, taper(ax, y, z, [0.16, 0.08, -0.03], [0.156, 0.25, -0.012], 0.076, 0.078), 0.05);
    b = smin(b, ellipsoid(ax - 0.16, y - 0.07, z - 0.14, 0.066, 0.056, 0.07), 0.03);
    b += Math.sin(y * 210) * 0.0009;
    put(b, Part.Boot);
  }

  // Gloves: palm, gauntlet, four curled fingers and a thumb.
  if (ax > 0.55 && y < 1.24) {
    const wr = BIND.handL.a;
    const tip = BIND.handL.b;
    const dx = (tip[0] - wr[0]) / 0.174;
    const dy = (tip[1] - wr[1]) / 0.174;
    let g = taper(ax, y, z, mix3(BIND.foreL.a, wr, 0.86), wr, 0.058, 0.05);
    const px = ax - wr[0];
    const py = y - wr[1];
    // Local axes: u along the hand, w across the back of the hand.
    const u = px * dx + py * dy;
    const w = px * -dy + py * dx;
    g = smin(g, roundBox(u - 0.056, w, z, 0.058, 0.026, 0.048, 0.024), 0.03);
    for (let i = 0; i < 4; i++) {
      const fz = 0.034 - i * 0.0225;
      const l = 0.094 + (i === 1 || i === 2 ? 0.01 : 0);
      let f = taper(u, w, z, [0.1, 0.002, fz], [l + 0.042, -0.012, fz * 1.1], 0.0155, 0.0145);
      f = smin(f, taper(u, w, z, [l + 0.042, -0.012, fz * 1.1], [l + 0.058, -0.044, fz * 1.05], 0.0145, 0.013), 0.008);
      g = smin(g, f, 0.008);
    }
    let th = taper(u, w, z, [0.035, -0.008, 0.045], [0.082, -0.03, 0.078], 0.0185, 0.0155);
    th = smin(th, taper(u, w, z, [0.082, -0.03, 0.078], [0.112, -0.044, 0.07], 0.0155, 0.014), 0.008);
    g = smin(g, th, 0.02);
    put(g, Part.Glove);
  }

  // Head stack.
  if (y > 1.42 && ax < 0.24) {
    put(ellipsoid(x, y - 1.69, z - 0.012, 0.082, 0.12, 0.098), Part.Face);
    let s = ellipsoid(x, y - 1.548, z - 0.012, 0.124, 0.062, 0.126);
    s = smin(s, ellipsoid(x, y - 1.6, z - 0.03, 0.1, 0.056, 0.104), 0.035);
    s = smin(s, ellipsoid(x, y - 1.643, z - 0.052, 0.076, 0.047, 0.07), 0.03);
    s += Math.sin(y * 150 + Math.sin(x * 26 + 1) * 1.7 + z * 18) * 0.0032 + n3(x * 20, y * 20, z * 20) * 0.003;
    put(s, Part.Scarf);
    let c = ellipsoid(x, y - 1.757, z + 0.008, 0.101, 0.118, 0.112);
    c = Math.max(c, 1.742 - y - z * 0.12);
    const ang = Math.atan2(x, z);
    const rr = Math.hypot(x / 0.1, (z + 0.006) / 0.111);
    const yy = y - 1.752 - z * 0.12;
    const band = len3((rr - 1) * 0.105, 0, 0) - 0.014;
    const cuff = Math.max(band, Math.abs(yy) - 0.031);
    c = smin(c, cuff, 0.014);
    // Knit ribbing.
    c += Math.sin(ang * 34) * 0.0013;
    put(c, Part.Beanie);
  }
  lastPart = part;
  return d;
}

const GROUP: Record<Part, readonly number[]> = {
  [Part.Jacket]: [0, 1, 2, 4, 5, 6, 7, 8, 9],
  [Part.Hood]: [2],
  [Part.Pants]: [0, 10, 11, 12, 13, 14, 15],
  [Part.Boot]: [12, 15],
  [Part.Glove]: [5, 6, 8, 9],
  [Part.Beanie]: [3],
  [Part.Face]: [3],
  [Part.Scarf]: [2, 3],
};

function segDist(x: number, y: number, z: number, a: P3, b: P3): number {
  return taper(x, y, z, a, b, 0, 0);
}

/** Meshes the sculpt with naive surface nets over a narrow band. */
export function buildRiderGeometry(cell = 0.0145): THREE.BufferGeometry {
  const min: P3 = [-0.92, -0.02, -0.26];
  const nx = Math.ceil(1.84 / cell) + 1;
  const ny = Math.ceil(1.94 / cell) + 1;
  const nz = Math.ceil(0.56 / cell) + 1;
  const F = new Float32Array(nx * ny * nz).fill(1);
  // Coarse pass decides which blocks can contain the surface.
  const B = 4;
  for (let k = 0; k < nz; k += B) {
    for (let j = 0; j < ny; j += B) {
      for (let i = 0; i < nx; i += B) {
        const h = (B * cell) / 2;
        const c = sculpt(min[0] + i * cell + h, min[1] + j * cell + h, min[2] + k * cell + h);
        const far = Math.abs(c) > h * 2.6;
        for (let kk = k; kk < Math.min(nz, k + B); kk++) {
          for (let jj = j; jj < Math.min(ny, j + B); jj++) {
            for (let ii = i; ii < Math.min(nx, i + B); ii++) {
              F[(kk * ny + jj) * nx + ii] = far ? c : sculpt(min[0] + ii * cell, min[1] + jj * cell, min[2] + kk * cell);
            }
          }
        }
      }
    }
  }
  const vid = new Int32Array(nx * ny * nz).fill(-1);
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const si: number[] = [];
  const sw: number[] = [];
  const at = (i: number, j: number, k: number): number => F[(k * ny + j) * nx + i];
  const corner = [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1];
  const edges = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7];
  const v = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++) {
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          v[c] = at(i + corner[c * 3], j + corner[c * 3 + 1], k + corner[c * 3 + 2]);
          if (v[c] < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let x = 0;
        let y = 0;
        let z = 0;
        let n = 0;
        for (let e = 0; e < 12; e++) {
          const a = edges[e * 2];
          const b = edges[e * 2 + 1];
          if (v[a] < 0 === v[b] < 0) continue;
          const t = v[a] / (v[a] - v[b]);
          x += corner[a * 3] + (corner[b * 3] - corner[a * 3]) * t;
          y += corner[a * 3 + 1] + (corner[b * 3 + 1] - corner[a * 3 + 1]) * t;
          z += corner[a * 3 + 2] + (corner[b * 3 + 2] - corner[a * 3 + 2]) * t;
          n++;
        }
        const wx = min[0] + (i + x / n) * cell;
        const wy = min[1] + (j + y / n) * cell;
        const wz = min[2] + (k + z / n) * cell;
        vid[(k * ny + j) * nx + i] = pos.length / 3;
        pos.push(wx, wy, wz);
        const e = 0.004;
        let gx = sculpt(wx + e, wy, wz) - sculpt(wx - e, wy, wz);
        let gy = sculpt(wx, wy + e, wz) - sculpt(wx, wy - e, wz);
        let gz = sculpt(wx, wy, wz + e) - sculpt(wx, wy, wz - e);
        const gl = 1 / (len3(gx, gy, gz) || 1);
        gx *= gl;
        gy *= gl;
        gz *= gl;
        nor.push(gx, gy, gz);
        sculpt(wx, wy, wz);
        const part = lastPart;
        const base = COLOR[part];
        let shade = 1 + n3(wx * 11, wy * 11, wz * 11) * 0.22;
        // Faded camouflage on the shell and trousers.
        if (part === Part.Jacket || part === Part.Pants) {
          const camo = noise.get(wx * 8 + 3, wy * 8 + wz * 4) + noise.get(wx * 19, wy * 19) * 0.4;
          shade *= camo > 0.22 ? 1.75 : camo < -0.32 ? 0.66 : 1;
        }
        col.push(base[0] * shade, base[1] * shade, base[2] * shade);

        const w: [number, number][] = GROUP[part].map((bi) => {
          const bone = BIND[BONES[bi]];
          const sideOk = bi < 4 || (wx >= 0) === (BONES[bi].endsWith('L'));
          const d = segDist(wx, wy, wz, bone.a, bone.b);
          return [bi, sideOk || Math.abs(wx) < 0.02 ? 1 / (d ** 5 + 1e-7) : 0];
        });
        w.sort((p, q) => q[1] - p[1]);
        const top = w.slice(0, 4);
        while (top.length < 4) top.push([0, 0]);
        const sum = top.reduce((s, p) => s + p[1], 0) || 1;
        for (const [bi, wt] of top) {
          si.push(bi);
          sw.push(wt / sum);
        }
      }
    }
  }
  const idx: number[] = [];
  const id = (i: number, j: number, k: number): number => vid[(k * ny + j) * nx + i];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean): void => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) idx.push(a, c, b, a, d, c);
    else idx.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz - 1; k++) {
    for (let j = 1; j < ny - 1; j++) {
      for (let i = 1; i < nx - 1; i++) {
        const s0 = at(i, j, k) < 0;
        if (s0 !== at(i + 1, j, k) < 0) quad(id(i, j - 1, k - 1), id(i, j, k - 1), id(i, j, k), id(i, j - 1, k), !s0);
        if (s0 !== at(i, j + 1, k) < 0) quad(id(i - 1, j, k - 1), id(i - 1, j, k), id(i, j, k), id(i, j, k - 1), !s0);
        if (s0 !== at(i, j, k + 1) < 0) quad(id(i - 1, j - 1, k), id(i, j - 1, k), id(i, j, k), id(i - 1, j, k), !s0);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  g.setIndex(idx);
  return g;
}
