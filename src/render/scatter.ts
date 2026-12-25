import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MarkerInst, RockInst, TreeInst, World } from '../sim/obstacles';
import { makeRng, Noise2 } from '../sim/rng';
import { ATMOS_PARS, patch, U } from './atmos';
import { canvasTexture } from './textures';

/** Snow-loaded conifer. Height is normalised to 1 and scaled per instance. */
function treeGeometry(seed: number, tiers: number, spokes: number, underside = true): THREE.BufferGeometry {
  const rng = makeRng(seed);
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const tri = (a: number[], b: number[], c: number[], na: number[], nb: number[], nc: number[], ca: number[], cb: number[], cc: number[]): void => {
    pos.push(...a, ...b, ...c);
    nor.push(...na, ...nb, ...nc);
    col.push(...ca, ...cb, ...cc);
  };
  const norm = (x: number, y: number, z: number): number[] => {
    const l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
  };
  // Trunk.
  const bark = [0.06, 0.05, 0.045];
  const T = 6;
  for (let i = 0; i < T; i++) {
    const a0 = (i / T) * Math.PI * 2;
    const a1 = ((i + 1) / T) * Math.PI * 2;
    const r0 = 0.02;
    const r1 = 0.006;
    const p = (a: number, r: number, y: number): number[] => [Math.cos(a) * r, y, Math.sin(a) * r];
    const n0 = [Math.cos(a0), 0, Math.sin(a0)];
    const n1 = [Math.cos(a1), 0, Math.sin(a1)];
    tri(p(a0, r0, 0), p(a1, r1, 0.9), p(a1, r0, 0), n0, n1, n1, bark, bark, bark);
    tri(p(a0, r0, 0), p(a0, r1, 0.9), p(a1, r1, 0.9), n0, n0, n1, bark, bark, bark);
  }
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const yTop = 0.17 + f * 0.8 + (1 - f) * 0.085;
    const R = (0.215 * (1 - f) ** 0.82 + 0.018) * (0.86 + rng() * 0.28);
    const droop = 0.11 * (1 - f * 0.55) * (0.85 + rng() * 0.3);
    const off = rng() * Math.PI * 2;
    const load = 0.45 + rng() * 0.55;
    for (let s = 0; s < spokes; s++) {
      const a = off + (s / spokes) * Math.PI * 2 + (rng() - 0.5) * 0.35;
      const half = (Math.PI / spokes) * (0.98 + rng() * 0.3);
      const r = R * (0.72 + rng() * 0.5);
      const dy = droop * (0.75 + rng() * 0.5);
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const root = [ca * 0.008, yTop, sa * 0.008];
      const mid = [ca * r * 0.56, yTop - dy * 0.34 + 0.011, sa * r * 0.56];
      const tip = [ca * r, yTop - dy, sa * r];
      const wing = (sg: number): number[] => {
        const b = a + half * sg;
        return [Math.cos(b) * r * 0.66, yTop - dy * 0.86, Math.sin(b) * r * 0.66];
      };
      const wl = wing(-1);
      const wr = wing(1);
      const white = [0.86, 0.9, 0.94];
      const green = [0.03 + rng() * 0.018, 0.05 + rng() * 0.02, 0.044];
      const mixc = (k: number): number[] => white.map((w, i) => w * k + green[i] * (1 - k));
      const k = load * (0.75 + rng() * 0.35);
      const cRoot = mixc(0.2);
      const cMid = mixc(Math.min(1, k * 1.05));
      const cTip = mixc(Math.min(1, k * 0.86));
      const cWing = mixc(Math.min(1, k * 0.42));
      const nUp = norm(ca * 0.45, 1, sa * 0.45);
      const nl = norm(Math.cos(a - half) * 0.95, 0.72, Math.sin(a - half) * 0.95);
      const nr = norm(Math.cos(a + half) * 0.95, 0.72, Math.sin(a + half) * 0.95);
      tri(root, wl, mid, nUp, nl, nUp, cRoot, cWing, cMid);
      tri(root, mid, wr, nUp, nUp, nr, cRoot, cMid, cWing);
      tri(mid, wl, tip, nUp, nl, nUp, cMid, cWing, cTip);
      tri(mid, tip, wr, nUp, nUp, nr, cMid, cTip, cWing);
      if (!underside) continue;
      // Dark underside so gaps read as depth, not sky.
      const nd = norm(ca * 0.7, -0.6, sa * 0.7);
      const dk = [0.012, 0.018, 0.018];
      tri(root, tip, wl, nd, nd, nd, dk, dk, dk);
      tri(root, wr, tip, nd, nd, nd, dk, dk, dk);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

function rockGeometry(seed: number, detail: number): THREE.BufferGeometry {
  const n = new Noise2(seed);
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.getAttribute('position');
  const v = new THREE.Vector3();
  // Planar cuts through a noisy ball read as fractured stone.
  const rng = makeRng(seed);
  const cuts: { n: THREE.Vector3; d: number }[] = [];
  for (let i = 0; i < 9; i++) {
    cuts.push({ n: new THREE.Vector3(rng() * 2 - 1, rng() * 1.6 - 0.5, rng() * 2 - 1).normalize(), d: 0.62 + rng() * 0.26 });
  }
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let r = 1 + n.get(v.x * 1.7 + 4, v.y * 1.7 + v.z) * 0.24 + n.get(v.z * 4 + 9, v.x * 4 - v.y) * 0.08;
    for (const c of cuts) {
      const d = v.dot(c.n) * r;
      if (d > c.d) r *= c.d / d;
    }
    v.multiplyScalar(r);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  return g;
}

interface Pool<T> {
  items: T[];
  meshes: THREE.InstancedMesh[];
}

/** Distance-sorted instancing for trees and rocks, refreshed a few times a second. */
export class Scatter {
  readonly group = new THREE.Group();
  private readonly treesNear: Pool<TreeInst>[] = [];
  private readonly treesFar: Pool<TreeInst>;
  private readonly rocks: Pool<RockInst>[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly s = new THREE.Vector3();
  private readonly p = new THREE.Vector3();
  private readonly c = new THREE.Color();
  private readonly light = new Map<TreeInst | RockInst, number>();
  private last = new THREE.Vector3(1e9, 0, 0);
  private lastRange = 0;
  range = 900;
  nearRange = 95;

  constructor(world: World) {
    const treeMat = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, side: THREE.DoubleSide, envMapIntensity: 0.5 }), {
      key: 'tree',
      vertexMain: /* glsl */ `
        #ifdef USE_INSTANCING
          float sway = position.y * position.y;
          float ph = instanceMatrix[3].x * 0.31 + instanceMatrix[3].z * 0.17;
          transformed.x += sway * sin(uTime * 1.7 + ph) * 0.0009 * length(uWind);
          transformed.z += sway * cos(uTime * 1.3 + ph) * 0.0007 * length(uWind);
        #endif`,
      fragmentSurface: /* glsl */ `
        if (!gl_FrontFacing) normal = -normal;
        float tn = texture2D(uNoiseTex, vWPos.xy * 0.55 + vWPos.z * 0.4).b;
        diffuseColor.rgb *= 0.72 + 0.56 * tn;
      `,
      fragmentPost: 'outgoingLight += diffuseColor.rgb * vec3(0.03, 0.05, 0.075);',
    });
    for (let v = 0; v < 3; v++) {
      const list = world.trees.filter((t) => t.variant === v);
      this.treesNear.push(this.pool(list, treeGeometry(40 + v * 7, 11, 9), treeMat, 420, true));
    }
    this.treesFar = this.pool(world.trees, treeGeometry(91, 6, 5, false), treeMat, 5200, false);

    const rockMat = patch(new THREE.MeshStandardMaterial({ color: 0x33363a, roughness: 0.92 }), {
      key: 'rock',
      fragmentSurface: /* glsl */ `
        vec3 an = abs(wNrm);
        vec2 uvR = an.y > max(an.x, an.z) ? vWPos.xz : (an.x > an.z ? vWPos.zy : vWPos.xy);
        vec4 r1 = texture2D(uNoiseTex, uvR * 0.21);
        vec4 r2 = texture2D(uNoiseTex, uvR * 0.83 + 0.4);
        vec3 rc = mix(vec3(0.045, 0.05, 0.057), vec3(0.20, 0.205, 0.21), smoothstep(0.25, 0.75, r1.b * 0.6 + r2.b * 0.4));
        rc = mix(rc, vec3(0.15, 0.125, 0.10), smoothstep(0.55, 0.8, r1.r) * 0.5);
        float cap = smoothstep(0.42, 0.66, wNrm.y + (r1.r - 0.5) * 0.55 + (r2.g - 0.5) * 0.25);
        cap = max(cap, smoothstep(0.62, 0.8, r2.r) * 0.45);
        diffuseColor.rgb = mix(rc, vec3(0.86, 0.90, 0.95), cap) * (0.9 + 0.2 * vIC);
        roughnessFactor = mix(0.82, 0.9, cap);
      `,
      vertexPars: 'varying float vIC;',
      vertexMain: 'vIC = 1.0;',
      fragmentPars: 'varying float vIC;',
    });
    for (let v = 0; v < 3; v++) {
      this.rocks.push(this.pool(world.rocks.filter((r) => r.variant === v), rockGeometry(200 + v, 3), rockMat, 500, true));
    }
    for (const t of world.trees) this.light.set(t, 0.42 + 0.58 * world.terrain.sunAt(t.x, t.z));
    for (const r of world.rocks) this.light.set(r, 0.42 + 0.58 * world.terrain.sunAt(r.x, r.z));
  }

  private pool<T>(items: T[], geo: THREE.BufferGeometry, mat: THREE.Material, cap: number, shadow: boolean): Pool<T> {
    const mesh = new THREE.InstancedMesh(geo, mat, Math.min(cap, Math.max(1, items.length)));
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, this.c.setScalar(1));
    mesh.count = 0;
    mesh.castShadow = shadow;
    mesh.receiveShadow = shadow;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return { items, meshes: [mesh] };
  }

  private write(mesh: THREE.InstancedMesh, i: number, shade: number): void {
    this.m.compose(this.p, this.q, this.s);
    mesh.setMatrixAt(i, this.m);
    mesh.setColorAt(i, this.c.setScalar(shade));
  }

  private flush(mesh: THREE.InstancedMesh, n: number): void {
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  update(cam: THREE.Vector3, fwd: THREE.Vector3): void {
    if (this.last.distanceToSquared(cam) < 25 && this.lastRange === this.range) return;
    this.last.copy(cam);
    this.lastRange = this.range;
    const near2 = this.nearRange ** 2;
    const far2 = this.range ** 2;
    const seen = (x: number, z: number, d2: number): boolean => d2 < 1600 || (x - cam.x) * fwd.x + (z - cam.z) * fwd.z > -30;
    const setTree = (t: TreeInst): void => {
      this.p.set(t.x, t.y, t.z);
      this.q.setFromEuler(this.e.set(t.lean, t.rot, t.lean * 0.7));
      this.s.set(t.h * 1.05, t.h, t.h * 1.05);
    };
    for (const pool of this.treesNear) {
      const mesh = pool.meshes[0];
      let n = 0;
      const cap = mesh.instanceMatrix.count;
      for (const t of pool.items) {
        const d2 = (t.x - cam.x) ** 2 + (t.z - cam.z) ** 2;
        if (d2 > near2 || n >= cap || !seen(t.x, t.z, d2)) continue;
        setTree(t);
        this.write(mesh, n++, this.light.get(t) ?? 1);
      }
      this.flush(mesh, n);
    }
    {
      const mesh = this.treesFar.meshes[0];
      let n = 0;
      const cap = mesh.instanceMatrix.count;
      for (const t of this.treesFar.items) {
        const d2 = (t.x - cam.x) ** 2 + (t.z - cam.z) ** 2;
        if (d2 <= near2 || d2 > far2 || n >= cap || !seen(t.x, t.z, d2)) continue;
        setTree(t);
        this.write(mesh, n++, this.light.get(t) ?? 1);
      }
      this.flush(mesh, n);
    }
    for (const pool of this.rocks) {
      const mesh = pool.meshes[0];
      let n = 0;
      const cap = mesh.instanceMatrix.count;
      const r2 = Math.min(far2, 420 ** 2);
      for (const t of pool.items) {
        const d2 = (t.x - cam.x) ** 2 + (t.z - cam.z) ** 2;
        if (d2 > r2 || n >= cap || !seen(t.x, t.z, d2)) continue;
        this.p.set(t.x, t.y, t.z);
        this.q.setFromEuler(this.e.set(0, t.rot, 0));
        this.s.set(t.r, t.r * t.sy, t.r * 0.94);
        this.write(mesh, n++, this.light.get(t) ?? 1);
      }
      this.flush(mesh, n);
    }
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.InstancedMesh) {
        o.geometry.dispose();
        o.dispose();
      }
    });
  }
}

/** Class language used by markers, signs, HUD and map: colour plus shape plus stripe count. */
export const CLASS_STYLE: Record<string, { color: number; css: string; stripes: number; label: string }> = {
  common: { color: 0xbfd3df, css: '#bfd3df', stripes: 0, label: 'Common' },
  safe: { color: 0x36d6dc, css: '#36d6dc', stripes: 1, label: 'Safe' },
  standard: { color: 0xffb347, css: '#ffb347', stripes: 2, label: 'Standard' },
  dangerous: { color: 0xff5a3c, css: '#ff5a3c', stripes: 3, label: 'Dangerous' },
};

/** Halos that cut through fog further than the poles do, so a whiteout is tense but never blind. */
function lampGlow(lamps: readonly { x: number; y: number; z: number; color: number }[], strength: number): THREE.Points {
  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  for (const m of lamps) {
    pos.push(m.x, m.y, m.z);
    c.set(m.color).multiplyScalar(strength);
    col.push(c.r, c.g, c.b);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const mat = new THREE.ShaderMaterial({
    uniforms: U,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 color; varying vec3 vC; varying float vK; uniform float uWhite; uniform float uFogDensity;
      void main() {
        vec4 v = viewMatrix * vec4(position, 1.0);
        float d = -v.z;
        vC = color;
        vK = (0.22 + uWhite * 1.25) * exp(-d * uFogDensity * 0.55) * (1.0 - smoothstep(420.0, 620.0, d));
        gl_Position = projectionMatrix * v;
        gl_PointSize = clamp((700.0 + uWhite * 1500.0) / max(d, 1.0), 3.0, 90.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vC; varying float vK;
      ${ATMOS_PARS}
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        gl_FragColor = vec4(vC * (exp(-r * r * 22.0) * 1.5 + exp(-r * r * 4.5) * 0.4) * smoothstep(1.0, 0.7, r) * vK, 1.0);
      }`,
  });
  const p = new THREE.Points(geo, mat);
  p.frustumCulled = false;
  p.renderOrder = 4;
  return p;
}

/** Paired violet halos at every jump lip and rail entry, readable from well up the hill. */
export function makeTrickGlow(world: World): THREE.Points {
  const color = 0xa866ff;
  const lamps: { x: number; y: number; z: number; color: number }[] = [];
  const t = world.terrain;
  for (const k of t.kickers) {
    const s = Math.sin(k.yaw);
    const c = -Math.cos(k.yaw);
    for (const sd of [-1, 1]) {
      const lat = sd * (k.width / 2 + 0.25);
      const x = k.x + s * k.length - c * lat;
      const z = k.z + c * k.length + s * lat;
      lamps.push({ x, y: t.gridHeight(x, z) + k.height + 1.3, z, color });
    }
  }
  for (const r of world.rails) {
    const h = Math.hypot(r.ux, r.uz);
    for (const sd of [-0.8, 0.8]) {
      const x = r.ax - (r.uz / h) * sd;
      const z = r.az + (r.ux / h) * sd;
      lamps.push({ x, y: t.gridHeight(x, z) + 1.05, z, color });
    }
  }
  return lampGlow(lamps, 2.6);
}

/** Trail poles: a banded mast, class plate and a small lamp that carries through fog. */
export function makeMarkers(markers: readonly MarkerInst[]): THREE.Group {
  const g = new THREE.Group();
  const pole = new THREE.CylinderGeometry(0.035, 0.045, 2.5, 7);
  pole.translate(0, 1.05, 0);
  const lamp = new THREE.OctahedronGeometry(0.085, 0);
  lamp.translate(0, 2.42, 0);
  const poleMat = patch(new THREE.MeshStandardMaterial({ color: 0x2a2f34, roughness: 0.7, metalness: 0.3 }), {
    key: 'pole',
    fragmentSurface: /* glsl */ `
      float band = step(0.5, fract(vWPos.y * 1.1));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75, 0.80, 0.84), band * 0.55);
      float rime = smoothstep(0.45, 0.7, texture2D(uNoiseTex, vWPos.xy * 0.8 + vWPos.z).r + dot(wNrm.xz, normalize(uWind.xz + 0.001)) * -0.18);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.89, 0.94), rime * 0.8);`,
  });
  const q = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  for (const cls of Object.keys(CLASS_STYLE)) {
    const list = markers.filter((m) => m.routeClass === cls);
    if (!list.length) continue;
    const st = CLASS_STYLE[cls];
    const plateTex = canvasTexture(64, 128, (c) => {
      c.fillStyle = '#0d1114';
      c.fillRect(0, 0, 64, 128);
      c.fillStyle = st.css;
      if (st.stripes === 0) c.fillRect(8, 8, 48, 10);
      for (let i = 0; i < st.stripes; i++) {
        c.beginPath();
        const y = 14 + i * 34;
        c.moveTo(8, y + 16);
        c.lineTo(56, y);
        c.lineTo(56, y + 14);
        c.lineTo(8, y + 30);
        c.fill();
      }
      c.strokeStyle = st.css;
      c.lineWidth = 4;
      c.strokeRect(3, 3, 58, 122);
    });
    const plate = new THREE.PlaneGeometry(0.42, 0.84);
    plate.translate(0, 1.78, 0.05);
    const plateMat = patch(new THREE.MeshStandardMaterial({ map: plateTex, emissiveMap: plateTex, emissive: 0xffffff, emissiveIntensity: 0.55, roughness: 0.6, side: THREE.DoubleSide }), { key: 'plate' });
    const lampMat = patch(new THREE.MeshStandardMaterial({ color: 0x000000, emissive: st.color, emissiveIntensity: 3.4 }), {
      key: 'lampfog',
      // Lamps punch through a whiteout so the trail stays readable.
      fragmentPost: 'outgoingLight *= 1.0 + 3.0 * uWhite;',
    });
    const pm = new THREE.InstancedMesh(pole, poleMat, list.length);
    const pl = new THREE.InstancedMesh(plate, plateMat, list.length);
    const lm = new THREE.InstancedMesh(lamp, lampMat, list.length);
    const m4 = new THREE.Matrix4();
    list.forEach((m, i) => {
      q.setFromEuler(new THREE.Euler(0, -m.yaw + m.side * -0.28, (m.x % 0.13) - 0.05));
      m4.compose(new THREE.Vector3(m.x, m.y, m.z), q, one);
      pm.setMatrixAt(i, m4);
      pl.setMatrixAt(i, m4);
      lm.setMatrixAt(i, m4);
    });
    pm.castShadow = true;
    g.add(pm, pl, lm);
  }
  g.add(lampGlow(markers.map((m) => ({ x: m.x, y: m.y + 2.42, z: m.z, color: (CLASS_STYLE[m.routeClass] ?? CLASS_STYLE.common).color })), 1));
  return g;
}

export { mergeGeometries };
