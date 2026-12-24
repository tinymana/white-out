import * as THREE from 'three';
import { smoothstep } from '../sim/math';
import { Noise2 } from '../sim/rng';
import { CELL, type Terrain } from '../sim/terrain';

const CHUNK = 64;
/** Far terrain draws as merged blocks of SUPER x SUPER chunks to keep draw calls low. */
const SUPER = 4;
const SUPER_STEP = 4;
/** Grid spacing per level of detail in metres. */
const LOD_STEP = [1, 2, 4, 4] as const;

interface Chunk {
  mesh: THREE.Mesh;
  cx: number;
  cz: number;
  x0: number;
  z0: number;
  lod: number;
  geo: (THREE.BufferGeometry | null)[];
  block: Block;
}

interface Block {
  mesh: THREE.Mesh;
  cx: number;
  cz: number;
  chunks: Chunk[];
  near: boolean;
}

/**
 * Chunked level-of-detail view of the same heightfield the physics rides on.
 * Near chunks are sampled at 1 m through the identical bicubic filter, so the
 * board sits on the drawn surface.
 */
export class TerrainMesh {
  readonly group = new THREE.Group();
  private readonly chunks: Chunk[] = [];
  private readonly blocks: Block[] = [];
  private readonly superIndex: THREE.BufferAttribute;
  private readonly index: THREE.BufferAttribute[] = [];
  private queue: { c: Chunk; lod: number; pri: number }[] = [];
  private scan = 0;
  lodScale = 1;

  constructor(
    private readonly t: Terrain,
    near: THREE.Material,
  ) {
    for (const step of LOD_STEP) this.index.push(this.makeIndex(CHUNK / step + 1));
    const size = CHUNK * SUPER;
    this.superIndex = this.makeIndex(size / SUPER_STEP + 1);
    for (let z = t.minZ; z < t.maxZ; z += size) {
      for (let x = t.minX; x < t.maxX; x += size) {
        const far = new THREE.Mesh(this.build(x, z, size, SUPER_STEP, this.superIndex), near);
        far.matrixAutoUpdate = false;
        const block: Block = { mesh: far, cx: x + size / 2, cz: z + size / 2, chunks: [], near: false };
        this.group.add(far);
        this.blocks.push(block);
        for (let j = 0; j < SUPER; j++) {
          for (let i = 0; i < SUPER; i++) {
            const x0 = x + i * CHUNK;
            const z0 = z + j * CHUNK;
            if (x0 >= t.maxX || z0 >= t.maxZ) continue;
            const mesh = new THREE.Mesh(new THREE.BufferGeometry(), near);
            mesh.receiveShadow = true;
            mesh.matrixAutoUpdate = false;
            mesh.visible = false;
            const c: Chunk = { mesh, x0, z0, cx: x0 + CHUNK / 2, cz: z0 + CHUNK / 2, lod: -1, geo: [null, null, null, null], block };
            block.chunks.push(c);
            this.chunks.push(c);
            this.group.add(mesh);
          }
        }
      }
    }
  }

  private makeIndex(n: number): THREE.BufferAttribute {
    // Regular grid plus a skirt ring that hides cracks between detail levels.
    const idx: number[] = [];
    for (let j = 0; j < n - 1; j++) {
      for (let i = 0; i < n - 1; i++) {
        const a = j * n + i;
        const b = a + 1;
        const c = a + n;
        const d = c + 1;
        // z grows with j, so this winding faces +Y.
        if ((i + j) & 1) idx.push(a, c, b, b, c, d);
        else idx.push(a, c, d, a, d, b);
      }
    }
    const ring: number[] = [];
    for (let i = 0; i < n; i++) ring.push(i);
    for (let j = 1; j < n; j++) ring.push(j * n + n - 1);
    for (let i = n - 2; i >= 0; i--) ring.push((n - 1) * n + i);
    for (let j = n - 2; j > 0; j--) ring.push(j * n);
    const base = n * n;
    for (let k = 0; k < ring.length; k++) {
      const k2 = (k + 1) % ring.length;
      idx.push(ring[k], ring[k2], base + k, ring[k2], base + k2, base + k);
    }
    return new THREE.BufferAttribute(new Uint16Array(idx), 1);
  }

  private build(x0: number, z0: number, size: number, step: number, index: THREE.BufferAttribute): THREE.BufferGeometry {
    const t = this.t;
    const n = size / step + 1;
    const m = n + 2;
    const hs = new Float32Array(m * m);
    for (let j = 0; j < m; j++) {
      const z = z0 + (j - 1) * step;
      for (let i = 0; i < m; i++) {
        const x = x0 + (i - 1) * step;
        if (step < CELL) hs[j * m + i] = t.gridHeight(x, z);
        else {
          const gi = Math.max(0, Math.min(t.nx - 1, Math.round((x - t.minX) / CELL)));
          const gj = Math.max(0, Math.min(t.nz - 1, Math.round((z - t.minZ) / CELL)));
          hs[j * m + i] = t.h[gj * t.nx + gi];
        }
      }
    }
    const ringN = 4 * (n - 1);
    const total = n * n + ringN;
    const pos = new Float32Array(total * 3);
    const nrm = new Int8Array(total * 4);
    const surf = new Uint8Array(total * 4);
    const s = { ice: 0, powder: 0, out: 0 };
    for (let j = 0; j < n; j++) {
      const z = z0 + j * step;
      for (let i = 0; i < n; i++) {
        const x = x0 + i * step;
        const o = j * n + i;
        const h = (j + 1) * m + i + 1;
        pos[o * 3] = x;
        pos[o * 3 + 1] = hs[h];
        pos[o * 3 + 2] = z;
        const dx = (hs[h + 1] - hs[h - 1]) / (2 * step);
        const dz = (hs[h + m] - hs[h - m]) / (2 * step);
        const l = 127 / Math.sqrt(dx * dx + dz * dz + 1);
        nrm[o * 4] = -dx * l;
        nrm[o * 4 + 1] = l;
        nrm[o * 4 + 2] = -dz * l;
        t.surface(x, z, s);
        surf[o * 4] = s.ice * 255;
        surf[o * 4 + 1] = s.powder * 255;
        surf[o * 4 + 2] = t.sunAt(x, z) * 255;
        surf[o * 4 + 3] = t.aoAt(x, z) * 255;
      }
    }
    let k = n * n;
    const drop = 0.6 + step * 0.9;
    const skirt = (o: number): void => {
      pos[k * 3] = pos[o * 3];
      pos[k * 3 + 1] = pos[o * 3 + 1] - drop;
      pos[k * 3 + 2] = pos[o * 3 + 2];
      for (let q = 0; q < 4; q++) {
        nrm[k * 4 + q] = nrm[o * 4 + q];
        surf[k * 4 + q] = surf[o * 4 + q];
      }
      k++;
    };
    for (let i = 0; i < n; i++) skirt(i);
    for (let j = 1; j < n; j++) skirt(j * n + n - 1);
    for (let i = n - 2; i >= 0; i--) skirt((n - 1) * n + i);
    for (let j = n - 2; j > 0; j--) skirt(j * n);

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 4, true));
    g.setAttribute('aSurf', new THREE.BufferAttribute(surf, 4, true));
    g.setIndex(index);
    g.computeBoundingSphere();
    return g;
  }

  private lodFor(c: Chunk, x: number, z: number): number {
    const d = Math.hypot(c.cx - x, c.cz - z) / this.lodScale;
    return d < 88 ? 0 : d < 215 ? 1 : d < 520 ? 2 : 3;
  }

  /** Picks detail levels and spends at most `budgetMs` building geometry. */
  update(x: number, z: number, budgetMs: number): void {
    if (--this.scan <= 0) {
      this.scan = 6;
      this.queue = [];
      for (const b of this.blocks) {
        const half = (CHUNK * SUPER) / 2;
        const dx = Math.max(0, Math.abs(b.cx - x) - half);
        const dz = Math.max(0, Math.abs(b.cz - z) - half);
        b.near = Math.hypot(dx, dz) < 230 * this.lodScale;
      }
      for (const c of this.chunks) {
        if (!c.block.near) {
          for (let l = 0; l < 3; l++) {
            c.geo[l]?.dispose();
            c.geo[l] = null;
          }
          c.lod = -1;
          continue;
        }
        const want = this.lodFor(c, x, z);
        if (want === c.lod) continue;
        const ready = c.geo[want];
        if (ready) {
          c.lod = want;
          c.mesh.geometry = ready;
        } else this.queue.push({ c, lod: want, pri: Math.hypot(c.cx - x, c.cz - z) - (want === 0 ? 400 : 0) });
        // Drop finest geometry well behind the rider to keep memory flat.
        if (want >= 2 && c.geo[0]) {
          c.geo[0].dispose();
          c.geo[0] = null;
        }
      }
      this.queue.sort((a, b) => b.pri - a.pri);
    }
    const t0 = performance.now();
    while (this.queue.length && performance.now() - t0 < budgetMs) {
      const { c, lod } = this.queue.pop()!;
      const g = c.geo[lod] ?? this.build(c.x0, c.z0, CHUNK, LOD_STEP[lod], this.index[lod]);
      c.geo[lod] = g;
      c.lod = lod;
      c.mesh.geometry = g;
    }
    // A block switches to its detailed chunks only once all of them exist.
    for (const b of this.blocks) {
      const ready = b.near && b.chunks.every((c) => c.lod >= 0);
      b.mesh.visible = !ready;
      for (const c of b.chunks) c.mesh.visible = ready;
    }
  }

  /** Builds everything wanted around a point immediately; used on load and teleport. */
  settle(x: number, z: number): void {
    this.scan = 0;
    this.update(x, z, 1e9);
  }

  dispose(): void {
    for (const c of this.chunks) for (const g of c.geo) g?.dispose();
    for (const b of this.blocks) b.mesh.geometry.dispose();
  }
}

/** Low-detail mountain range that continues past the playable heightfield to the horizon. */
export function makeFarRange(t: Terrain, mat: THREE.Material): THREE.Mesh {
  const n1 = new Noise2(t.def.seed + 91);
  const n2 = new Noise2(t.def.seed + 92);
  const RA = 180;
  const RR = 62;
  const cx = (t.minX + t.maxX) / 2;
  const pos: number[] = [];
  const surf: number[] = [];
  const idx: number[] = [];
  const grid = (x: number, z: number): number => t.gridHeight(Math.max(t.minX + 4, Math.min(t.maxX - 4, x)), Math.max(t.minZ + 4, Math.min(t.maxZ - 4, z)));
  for (let j = 0; j <= RR; j++) {
    const q = j / RR;
    for (let i = 0; i <= RA; i++) {
      const a = (i / RA) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      // Start just inside the rectangular edge of the detailed terrain.
      const hx = (t.maxX - t.minX) / 2 - 10;
      const hz = (t.maxZ - t.minZ) / 2 - 10;
      const mz = (t.maxZ + t.minZ) / 2;
      const r0 = Math.min(hx / Math.max(1e-4, Math.abs(ca)), hz / Math.max(1e-4, Math.abs(sa)));
      const reach = 9800 * q ** 2.1;
      const x = cx + ca * (r0 + reach);
      const z = mz + sa * (r0 + reach);
      const edgeY = grid(x, z);
      const d = -z;
      const downhill = smoothstep(2500, 5200, d);
      const spread = Math.abs(x) / 2400;
      // Valley floor opens ahead of the run; everything else climbs into peaks.
      const valley = downhill * (1 - smoothstep(0.35, 1.25, spread)) * (1 - smoothstep(8200, 11000, d));
      const big = n1.ridged(x / 2600 + 3, z / 2600, 4);
      const mid = n2.ridged(x / 900, z / 900, 3);
      const baseY = 950 - smoothstep(-300, 5400, d) * 1000;
      const peak = baseY + (big * 1500 + mid * 260 - 330) * (0.35 + smoothstep(0, 2400, reach) * 0.75);
      const floorY = -40 + mid * 46;
      const far = peak * (1 - valley) + floorY * valley;
      const y = edgeY * (1 - smoothstep(0, 520, reach)) + far * smoothstep(0, 520, reach) - (j === 0 ? 14 : 0);
      pos.push(x, y, z);
      surf.push(0, 0.5, 1, 1);
    }
  }
  const W = RA + 1;
  for (let j = 0; j < RR; j++) {
    for (let i = 0; i < RA; i++) {
      const a = j * W + i;
      idx.push(a, a + 1, a + W, a + 1, a + W + 1, a + W);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aSurf', new THREE.Float32BufferAttribute(surf, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  const nr = g.getAttribute('normal');
  if (nr.getY(W * 20 + 10) < 0) {
    for (let i = 0; i < idx.length; i += 3) {
      const s = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = s;
    }
    g.setIndex(idx);
    g.computeVertexNormals();
  }
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  return m;
}
