import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { lerp } from '../sim/math';
import type { ForkSign, World } from '../sim/obstacles';
import { makeRng } from '../sim/rng';
import type { Kicker, Terrain } from '../sim/terrain';
import { patch } from './atmos';
import { CLASS_STYLE } from './scatter';
import { canvasTexture } from './textures';

type G = THREE.BufferGeometry;
const M4 = THREE.Matrix4;

/** Collects transformed primitives per material so each structure set is one draw call. */
class Batch {
  private readonly parts = new Map<string, G[]>();

  add(mat: string, g: G, m?: THREE.Matrix4): void {
    let n = g.index ? g.toNonIndexed() : g.clone();
    for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal') n.deleteAttribute(k);
    if (m) n = n.applyMatrix4(m);
    const list = this.parts.get(mat);
    if (list) list.push(n);
    else this.parts.set(mat, [n]);
  }

  box(mat: string, w: number, h: number, d: number, x: number, y: number, z: number, base?: THREE.Matrix4, rot?: THREE.Euler): void {
    const m = new M4();
    if (rot) m.makeRotationFromEuler(rot);
    m.setPosition(x, y, z);
    if (base) m.premultiply(base);
    this.add(mat, new THREE.BoxGeometry(w, h, d), m);
  }

  /** Square or round bar between two points. */
  bar(mat: string, a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 4, base?: THREE.Matrix4): void {
    const d = b.clone().sub(a);
    const l = d.length();
    const g = new THREE.CylinderGeometry(r, r, l, sides, 1);
    const m = new M4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    m.setPosition(a.clone().add(b).multiplyScalar(0.5));
    if (base) m.premultiply(base);
    this.add(mat, g, m);
  }

  icicles(rng: () => number, a: THREE.Vector3, b: THREE.Vector3, n: number, max: number, base?: THREE.Matrix4): void {
    for (let i = 0; i < n; i++) {
      const l = max * (0.18 + rng() ** 2.2 * 0.82);
      const g = new THREE.ConeGeometry(0.022 + l * 0.034, l, 5, 1);
      const p = a.clone().lerp(b, (i + rng()) / n);
      const m = new M4().makeRotationX(Math.PI).setPosition(p.x + (rng() - 0.5) * 0.12, p.y - l / 2, p.z + (rng() - 0.5) * 0.12);
      if (base) m.premultiply(base);
      this.add('ice', g, m);
    }
  }

  build(mats: Record<string, THREE.Material>): THREE.Group {
    const out = new THREE.Group();
    for (const [k, list] of this.parts) {
      const g = mergeGeometries(list);
      if (!g) continue;
      const mesh = new THREE.Mesh(g, mats[k]);
      mesh.castShadow = k !== 'amber' && k !== 'cyan' && k !== 'trick' && k !== 'ice' && k !== 'void';
      mesh.receiveShadow = true;
      out.add(mesh);
    }
    return out;
  }
}

export function structureMaterials(): Record<string, THREE.Material> {
  const weathered = (key: string, color: number, rust: number, metal: number, streak: number): THREE.MeshStandardMaterial =>
    patch(new THREE.MeshStandardMaterial({ color, roughness: 0.82, metalness: metal }), {
      key: `weather-${key}`,
      fragmentSurface: /* glsl */ `
        vec3 an = abs(wNrm);
        vec2 uvS = an.y > max(an.x, an.z) ? vWPos.xz : (an.x > an.z ? vWPos.zy : vWPos.xy);
        vec4 a = texture2D(uNoiseTex, uvS * 0.13);
        vec4 b = texture2D(uNoiseTex, uvS * vec2(0.9, 0.22) + 0.3);
        vec4 c = texture2D(uNoiseTex, uvS * 1.4);
        diffuseColor.rgb *= 0.62 + 0.62 * a.b + 0.22 * (c.g - 0.5);
        float drip = smoothstep(0.48, 0.74, b.r) * ${streak.toFixed(2)};
        diffuseColor.rgb *= 1.0 - drip * 0.45;
        float ru = smoothstep(0.42, 0.68, a.r * 0.55 + c.b * 0.45 + drip * 0.18) * ${rust.toFixed(2)};
        vec3 rustC = mix(vec3(0.055, 0.026, 0.014), vec3(0.17, 0.082, 0.038), c.g);
        diffuseColor.rgb = mix(diffuseColor.rgb, rustC, ru);
        roughnessFactor = mix(roughnessFactor, 0.95, ru);
        float lie = smoothstep(0.45, 0.8, wNrm.y + (a.g - 0.5) * 0.4);
        float rime = smoothstep(0.62, 0.84, a.g * 0.6 + c.r * 0.4 - dot(wNrm.xz, normalize(uWind.xz + 0.001)) * 0.08) * 0.22 * step(-0.5, wNrm.y);
        float sn = max(lie, rime);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.83, 0.88, 0.93), sn);
        roughnessFactor = mix(roughnessFactor, 0.9, sn);
      `,
      fragmentPost: 'outgoingLight += diffuseColor.rgb * vec3(0.02, 0.035, 0.05);',
    });
  const glow = (color: number, k: number, key: string): THREE.MeshStandardMaterial =>
    patch(new THREE.MeshStandardMaterial({ color: 0x050505, emissive: color, emissiveIntensity: k }), { key: `glow-${key}` });
  return {
    steel: weathered('steel', 0x3a3f44, 0.85, 0.25, 0.8),
    concrete: weathered('concrete', 0x565c61, 0.03, 0, 1),
    dark: weathered('dark', 0x1d2125, 0.3, 0.2, 0.5),
    paint: weathered('paint', 0x9a4a1c, 0.6, 0.1, 0.8),
    amber: glow(0xff8420, 2.7, 'amber'),
    cyan: glow(0x12d3dd, 2.4, 'cyan'),
    // Violet belongs to jumps and rails alone, so it always means "trick here".
    trick: glow(0x9a4dff, 3.1, 'trick'),
    bark: weathered('bark', 0x4a3b30, 0, 0, 0.9),
    ice: patch(new THREE.MeshStandardMaterial({ color: 0xa9cfe0, roughness: 0.12, metalness: 0, transparent: true, opacity: 0.78, envMapIntensity: 1.6 }), { key: 'icicle', fragmentPost: 'outgoingLight += vec3(0.02, 0.05, 0.07);' }),
    void: patch(new THREE.MeshStandardMaterial({ color: 0x05070a, roughness: 1 }), { key: 'void' }),
  };
}

const vec = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

function towerParts(b: Batch, rng: () => number, h: number, base: THREE.Matrix4): void {
  // Four tapering legs, lattice, crossarm with sheave trains and a work platform.
  const foot = 0.82;
  const top = 0.42;
  const leg = (sx: number, sz: number, y: number): THREE.Vector3 => {
    const w = lerp(foot, top, y / h);
    return vec(sx * w, y, sz * w);
  };
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.bar('steel', leg(sx, sz, -1.5), leg(sx, sz, h), 0.095, 4, base);
  const bays = 7;
  for (let i = 0; i < bays; i++) {
    const y0 = (i / bays) * h;
    const y1 = ((i + 1) / bays) * h;
    for (const s of [-1, 1]) {
      b.bar('steel', leg(-1, s, y0), leg(1, s, y1), 0.045, 4, base);
      b.bar('steel', leg(s, 1, y0), leg(s, -1, y1), 0.045, 4, base);
      b.bar('steel', leg(-1, s, y1), leg(1, s, y1), 0.05, 4, base);
      b.bar('steel', leg(s, -1, y1), leg(s, 1, y1), 0.05, 4, base);
    }
  }
  b.box('steel', 7.4, 0.42, 0.55, 0, h + 0.1, 0, base);
  b.box('steel', 6.4, 0.16, 1.3, 0, h - 0.6, 0, base);
  for (const s of [-1, 1]) {
    b.box('dark', 0.26, 0.34, 3, s * 3.3, h - 0.18, 0, base);
    for (let i = -2; i <= 2; i++) {
      b.add('steel', new THREE.CylinderGeometry(0.2, 0.2, 0.1, 10), new M4().makeRotationZ(Math.PI / 2).setPosition(s * 3.3, h - 0.42, i * 0.58).premultiply(base));
    }
    for (let i = 0; i < 5; i++) b.bar('steel', vec(-3.1 + i * 1.55, h - 0.55, s * 0.64), vec(-3.1 + i * 1.55, h + 0.5, s * 0.64), 0.024, 4, base);
    b.bar('steel', vec(-3.1, h + 0.5, s * 0.64), vec(3.1, h + 0.5, s * 0.64), 0.024, 4, base);
    b.icicles(rng, vec(-3.4, h - 0.68, s * 0.6), vec(3.4, h - 0.68, s * 0.6), 18, 1.5, base);
  }
  b.box('concrete', 2.5, 1.5, 2.5, 0, -0.45, 0, base);
  for (let i = 0; i < 16; i++) b.bar('steel', vec(-0.16, 0.6 + (i * h) / 17, foot + 0.02), vec(0.16, 0.6 + (i * h) / 17, foot + 0.02), 0.016, 4, base);
}

/** Lift line: towers, sagging haul cable and iced chairs. */
function buildLifts(world: World, b: Batch): void {
  const rng = makeRng(808);
  const lines = new Map<number, typeof world.towers>();
  for (const t of world.towers) {
    const l = lines.get(t.line);
    if (l) l.push(t);
    else lines.set(t.line, [t]);
  }
  for (const line of lines.values()) {
    line.forEach((t) => {
      const base = new M4().makeRotationFromEuler(new THREE.Euler(t.broken ? 0.1 : 0, -t.yaw, t.broken ? 0.17 : 0)).setPosition(t.x, t.y, t.z);
      towerParts(b, rng, t.h, base);
      b.box('amber', 0.24, 0.12, 0.12, 0, t.h * 0.62, 0.72, base);
    });
    for (let i = 0; i < line.length - 1; i++) {
      const p = line[i];
      const q = line[i + 1];
      const end = (t: typeof p, s: number): THREE.Vector3 => {
        const base = new M4().makeRotationFromEuler(new THREE.Euler(t.broken ? 0.1 : 0, -t.yaw, t.broken ? 0.17 : 0)).setPosition(t.x, t.y, t.z);
        return vec(s * 3.3, t.h - 0.24, 0).applyMatrix4(base);
      };
      for (const s of [-1, 1]) {
        const A = end(p, s);
        const B = end(q, s);
        const sag = 1.6 + rng() * 1.6;
        const at = (k: number): THREE.Vector3 => {
          const v = A.clone().lerp(B, k);
          v.y -= sag * 4 * k * (1 - k);
          return v;
        };
        const n = 9;
        for (let k = 0; k < n; k++) b.bar('dark', at(k / n), at((k + 1) / n), 0.034, 3);
        for (const k of [0.3, 0.72]) {
          if (rng() < 0.3) continue;
          chair(b, rng, at(k + (rng() - 0.5) * 0.12), -p.yaw, rng() < 0.3 ? 0.5 : 0.06);
        }
      }
    }
  }
}

function chair(b: Batch, rng: () => number, at: THREE.Vector3, yaw: number, tilt: number): void {
  const base = new M4().makeRotationFromEuler(new THREE.Euler((rng() - 0.5) * 0.14, yaw, (rng() - 0.5) * 2 * tilt)).setPosition(at);
  b.bar('steel', vec(0, 0.05, 0), vec(0, -1.05, 0.22), 0.035, 5, base);
  b.bar('steel', vec(0, -1.05, 0.22), vec(0, -1.3, 0), 0.035, 5, base);
  b.bar('steel', vec(-0.86, -1.3, 0), vec(0.86, -1.3, 0), 0.032, 5, base);
  for (const s of [-1, 1]) {
    b.bar('steel', vec(s * 0.86, -1.3, 0), vec(s * 0.86, -2.35, 0.1), 0.03, 5, base);
    b.bar('steel', vec(s * 0.86, -2.35, 0.1), vec(s * 0.86, -2.3, -0.42), 0.028, 5, base);
    b.bar('steel', vec(s * 0.86, -1.95, 0.05), vec(s * 0.86, -1.95, -0.4), 0.022, 5, base);
  }
  b.box('paint', 1.72, 0.07, 0.5, 0, -2.34, -0.14, base);
  b.box('paint', 1.72, 0.46, 0.05, 0, -1.94, 0.12, base, new THREE.Euler(-0.12, 0, 0));
  b.icicles(rng, vec(-0.85, -2.37, -0.32), vec(0.85, -2.37, -0.32), 8, 0.7, base);
}

/** Reinforced bunker mouth. Local frame: opening faces -Z of `out`, tunnel runs to +Z. */
function portal(b: Batch, base: THREE.Matrix4, rng: () => number, depth: number, wide: number): void {
  const W = wide;
  const H = 8.6;
  // Tunnel lining.
  b.box('concrete', 1.6, H + 6, depth, -W - 0.8, H / 2 - 2, depth / 2, base);
  b.box('concrete', 1.6, H + 6, depth, W + 0.8, H / 2 - 2, depth / 2, base);
  b.box('concrete', W * 2 + 3.2, 1.8, depth, 0, H + 0.9, depth / 2, base);
  b.box('void', W * 2, H, 0.3, 0, H / 2 - 0.4, depth - 0.2, base);
  // Stepped brow, buttresses and wing walls.
  b.box('concrete', W * 2 + 9, 3.4, 3.4, 0, H + 2, -0.4, base, new THREE.Euler(-0.06, 0, 0));
  b.box('concrete', W * 2 + 14, 2, 6, 0, H + 4.4, 1.8, base);
  for (const s of [-1, 1]) {
    b.box('concrete', 3.4, H + 8, 4, s * (W + 2.6), H / 2 - 1.6, -0.6, base, new THREE.Euler(0, 0, s * -0.05));
    b.box('concrete', 6.5, H + 3, 3, s * (W + 7), H / 2 - 2.6, 1.2, base);
    b.box('dark', 0.5, H, 0.7, s * (W - 0.15), H / 2, -1.4, base);
    b.box('dark', 0.36, H, 0.5, s * (W - 0.1), H / 2, 6, base);
    for (let i = 0; i < 6; i++) b.box(i % 2 ? 'amber' : 'dark', 0.12, 0.5, 0.75, s * (W - 0.45), 0.7 + i * 0.62, -1.4, base);
    b.box('amber', 0.3, 1.5, 0.24, s * (W + 1.6), 4.9, -2.7, base);
    b.icicles(rng, vec(s * 1, H + 0.35, -2.2), vec(s * (W + 4), H + 0.35, -2.2), 26, 2.6, base);
  }
  for (let z = 3; z < depth - 3; z += 7) {
    b.box('amber', 3.4, 0.12, 0.34, 0, H - 0.12, z, base);
    b.box('steel', W * 2, 0.4, 0.5, 0, H - 0.3, z + 3.4, base);
    for (const s of [-1, 1]) b.box('cyan', 0.1, 0.12, 2.2, s * (W - 0.06), 1.4, z, base);
  }
  b.box('amber', 6.8, 0.2, 0.3, 0, H - 0.25, -1.9, base);
}

function signTexture(title: string, sub: string, css: string): THREE.CanvasTexture {
  return canvasTexture(1024, 192, (c) => {
    c.fillStyle = '#070b0e';
    c.fillRect(0, 0, 1024, 192);
    c.fillStyle = css;
    c.font = '700 112px "Saira Condensed", "Arial Narrow", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(title.toUpperCase(), 512, 84);
    c.font = '500 34px "Saira Condensed", "Arial Narrow", sans-serif';
    c.globalAlpha = 0.75;
    c.fillText(sub.toUpperCase(), 512, 158);
    c.globalAlpha = 1;
    c.fillRect(24, 20, 6, 152);
    c.fillRect(994, 20, 6, 152);
  });
}

function litPlane(tex: THREE.Texture, w: number, h: number, k: number): THREE.Mesh {
  const m = patch(new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: k, roughness: 0.5 }), { key: 'sign' });
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
}

function forkSign(s: ForkSign): THREE.Group {
  const g = new THREE.Group();
  g.position.set(s.x, s.y, s.z);
  g.rotation.y = -s.yaw;
  const tex = canvasTexture(1024, 512, (c) => {
    const half = (x: number, name: string, cls: string, dir: -1 | 1): void => {
      const st = CLASS_STYLE[cls] ?? CLASS_STYLE.common;
      c.save();
      c.translate(x, 0);
      c.fillStyle = '#0a0f13';
      c.fillRect(6, 6, 500, 500);
      c.strokeStyle = st.css;
      c.lineWidth = 8;
      c.strokeRect(14, 14, 484, 484);
      c.fillStyle = st.css;
      c.beginPath();
      const cx = 256;
      c.moveTo(cx + dir * 150, 150);
      c.lineTo(cx + dir * 30, 60);
      c.lineTo(cx + dir * 30, 112);
      c.lineTo(cx - dir * 130, 112);
      c.lineTo(cx - dir * 130, 188);
      c.lineTo(cx + dir * 30, 188);
      c.lineTo(cx + dir * 30, 240);
      c.fill();
      c.font = '700 74px "Saira Condensed", "Arial Narrow", sans-serif';
      c.textAlign = 'center';
      c.fillText(name.toUpperCase(), 256, 338, 460);
      c.font = '600 46px "Saira Condensed", "Arial Narrow", sans-serif';
      c.fillStyle = '#d6e0e6';
      c.fillText((cls === 'common' ? 'Onward' : st.label).toUpperCase(), 256, 400);
      c.fillStyle = st.css;
      const n = Math.max(1, st.stripes);
      for (let i = 0; i < n; i++) c.fillRect(256 - n * 34 + i * 68 + 6, 430, 56, 34);
      c.restore();
    };
    half(0, s.left.name, s.left.cls, -1);
    half(512, s.right.name, s.right.cls, 1);
  });
  const board = litPlane(tex, 6.6, 3.3, 0.85);
  board.position.set(0, 4.1, 0.16);
  g.add(board);
  return g;
}

export interface Structures {
  group: THREE.Group;
  /** World positions of warm lamps for the pooled point lights. */
  lamps: { p: THREE.Vector3; color: number; k: number }[];
  beacons: { cp: number; mats: THREE.MeshStandardMaterial[] }[];
  steamPorts: THREE.Vector3[];
}

export function buildStructures(world: World): Structures {
  const mats = structureMaterials();
  const group = new THREE.Group();
  const lamps: Structures['lamps'] = [];
  const steamPorts: THREE.Vector3[] = [];
  const rng = makeRng(1312);
  const { graph, terrain } = world;

  const lifts = new Batch();
  buildLifts(world, lifts);
  group.add(lifts.build(mats));

  // Bunker mouths.
  const doors = new Batch();
  const s = graph.edge('start-hall');
  const top = s.at(s.length);
  // The start faces downhill, so its tunnel runs back uphill (+Z).
  const startBase = new M4().setPosition(top.x, top.y - 0.3, top.z + 1.5);
  portal(doors, startBase, rng, 52, 8.6);
  const f = graph.edge('finish-hall');
  const bot = f.at(0);
  const endBase = new M4().makeRotationY(Math.PI).setPosition(bot.x, bot.y - 0.3, bot.z - 1.5);
  portal(doors, endBase, rng, 64, 8.6);
  group.add(doors.build(mats));
  const nameplate = (title: string, sub: string, base: THREE.Matrix4, flip: boolean): void => {
    const p = litPlane(signTexture(title, sub, '#3be3ea'), 13, 2.44, 1.5);
    const m = new M4().makeRotationY(Math.PI).setPosition(0, 10.9, -2.3);
    p.applyMatrix4(m.premultiply(base));
    if (flip) p.updateMatrix();
    group.add(p);
  };
  nameplate('Iron Hollow', 'Meridian lease 14 / Union held', endBase, false);
  nameplate('Frostgate', 'Upper hatch / 1040 m', startBase, false);
  for (const [b, d] of [[startBase, 52], [endBase, 64]] as const) {
    for (let z = 3; z < d - 6; z += 14) lamps.push({ p: vec(0, 7.2, z).applyMatrix4(b), color: 0xffb27a, k: 34 });
    for (const sd of [-1, 1]) lamps.push({ p: vec(sd * 9, 5, -4).applyMatrix4(b), color: 0xffa258, k: 60 });
  }

  // Avalanche galleries over the trail.
  const shed = new Batch();
  for (const g of world.galleries) {
    const e = graph.edge(g.edge);
    const n = Math.ceil((g.s1 - g.s0) / 6);
    const seg = (g.s1 - g.s0) / n;
    for (let i = 0; i < n; i++) {
      const o = e.offset(g.s0 + (i + 0.5) * seg, 0);
      const a = e.offset(g.s0 + i * seg, 0);
      const c = e.offset(g.s0 + (i + 1) * seg, 0);
      const ya = terrain.gridHeight(a.x, a.z);
      const yc = terrain.gridHeight(c.x, c.z);
      const y = terrain.gridHeight(o.x, o.z);
      const pitch = Math.atan2(yc - ya, seg);
      const base = new M4().makeRotationFromEuler(new THREE.Euler(pitch, -o.yaw, 0, 'YXZ')).setPosition(o.x, y, o.z);
      const W = g.half + 0.4;
      const H = 6.8;
      shed.box('concrete', W * 2 + 4, 0.9, seg + 0.5, 0, H + 0.45, 0, base, new THREE.Euler(0, 0, 0.045));
      shed.box('concrete', 1.1, H + 4, seg + 0.4, W + 0.55, H / 2 - 1.8, 0, base);
      // Open colonnade on the downhill side lets the light rake in.
      shed.box('concrete', 1.1, 1.4, seg + 0.4, -W - 0.55, 0.3, 0, base);
      shed.box('concrete', 1.2, H + 3, 1.15, -W - 0.55, H / 2 - 1.2, 0, base);
      shed.box('steel', W * 2, 0.5, 0.42, 0, H - 0.2, 0, base);
      shed.icicles(rng, vec(-W - 1.7, H + 0.05, -seg / 2), vec(-W - 1.7, H + 0.05, seg / 2), 12, 2.4, base);
      if (i % 2 === 0) {
        shed.box('amber', 0.3, 0.16, 2.6, 3.4, H - 0.5, 0, base);
        shed.box('cyan', 0.08, 0.1, 1.8, W - 0.05, 1.5, 0, base);
        lamps.push({ p: vec(2.4, H - 1.1, 0).applyMatrix4(base), color: 0xffb27a, k: 34 });
      }
      if (i === 0 || i === n - 1) {
        const zz = i === 0 ? seg / 2 : -seg / 2;
        shed.box('concrete', W * 2 + 6.4, 2, 1.2, 0, H + 1.1, zz, base);
        for (const sd of [-1, 1]) {
          shed.box('concrete', 1.8, H + 6, 1.8, sd * (W + 0.9), H / 2 - 1.8, zz, base);
          for (let k = 0; k < 6; k++) shed.box(k % 2 ? 'amber' : 'dark', 0.1, 0.46, 1.84, sd * (W - 0.02), 0.6 + k * 0.6, zz, base);
        }
        shed.icicles(rng, vec(-W - 2, H + 0.1, zz + (i === 0 ? 0.7 : -0.7)), vec(W + 2, H + 0.1, zz + (i === 0 ? 0.7 : -0.7)), 46, 2.4, base);
      }
    }
  }
  group.add(shed.build(mats));

  // One-off props.
  const misc = new Batch();
  for (const p of world.props) {
    const base = new M4().makeRotationY(-p.yaw).setPosition(p.x, p.y, p.z);
    if (p.kind === 'trestle') {
      const W = p.half + 2.6;
      const H = 17;
      const span = 44;
      for (const zz of [-1.7, 1.7]) {
        misc.bar('steel', vec(-span / 2, H, zz), vec(span / 2, H - 1.5, zz), 0.3, 4, base);
        misc.bar('steel', vec(-span / 2, H + 2.6, zz), vec(span / 2 - 6, H + 1.4, zz), 0.2, 4, base);
        for (let i = 0; i < 13; i++) {
          const x0 = -span / 2 + (i * span) / 14;
          const x1 = x0 + span / 14;
          if (i > 10) continue;
          misc.bar('steel', vec(x0, H, zz), vec(x1, H + 2.4, zz), 0.1, 4, base);
          misc.bar('steel', vec(x1, H + 2.4, zz), vec(x1, H - 0.05, zz), 0.1, 4, base);
        }
      }
      for (let i = 0; i < 26; i++) if (rng() > 0.22) misc.box('dark', 1.2, 0.18, 4.2, -span / 2 + (i + 0.5) * (span / 26), H + 0.2 - i * 0.055, 0, base);
      for (const sd of [-1, 1]) {
        for (const zz of [-1.5, 1.5]) {
          misc.bar('steel', vec(sd * W, -4, zz * 1.3), vec(sd * (W - 0.4), H, zz), 0.32, 6, base);
        }
        for (let y = 1; y < H - 2; y += 4) {
          misc.bar('steel', vec(sd * W, y, -1.9), vec(sd * W, y + 4, 1.7), 0.09, 4, base);
          misc.bar('steel', vec(sd * W, y, 1.9), vec(sd * W, y + 4, -1.7), 0.09, 4, base);
        }
        misc.box('amber', 0.4, 0.26, 0.26, sd * (W - 0.8), H - 1.2, 2.1, base);
        lamps.push({ p: vec(sd * (W - 1.4), H - 5, 2.4).applyMatrix4(base), color: 0xff9d45, k: 60 });
      }
      for (let i = 0; i < 4; i++) {
        const x = -8 + i * 5;
        misc.bar('dark', vec(x, H, 1.6), vec(x + 1.4, H - 5 - rng() * 4, 1.8), 0.035, 3, base);
      }
      misc.icicles(rng, vec(-span / 2 + 4, H - 0.3, 1.8), vec(span / 2 - 4, H - 1.6, 1.8), 64, 4.2, base);
      misc.icicles(rng, vec(-span / 2 + 4, H - 0.3, -1.8), vec(span / 2 - 4, H - 1.6, -1.8), 40, 3.4, base);
    } else if (p.kind === 'wreck') {
      const t = new M4().makeRotationFromEuler(new THREE.Euler(0.05, -0.5, 0.24)).setPosition(0, 0.2, 0).premultiply(base);
      misc.box('paint', 2.6, 2.7, 6.6, 0, 0.9, 0, t);
      for (let i = 0; i < 11; i++) for (const sd of [-1, 1]) misc.box('paint', 0.1, 2.5, 0.22, sd * 1.32, 0.9, -3 + i * 0.6, t);
      misc.box('dark', 2.3, 2.3, 0.1, 0, 0.9, 3.32, t);
      misc.box('steel', 2.8, 0.2, 6.8, 0, -0.5, 0, t);
      misc.box('cyan', 0.3, 0.1, 0.05, 0.8, 1.9, 3.4, t);
    } else if (p.kind === 'snowcat') {
      const t = new M4().makeRotationFromEuler(new THREE.Euler(-0.08, -0.35, -0.14)).setPosition(0, -0.1, 0).premultiply(base);
      misc.box('paint', 2.3, 1.2, 4.2, 0, 1.15, 0, t);
      misc.box('dark', 2.1, 1.15, 1.7, 0, 2.2, -0.7, t);
      for (const sd of [-1, 1]) {
        misc.box('dark', 0.75, 0.8, 4.7, sd * 1.45, 0.5, 0, t);
        for (let i = 0; i < 6; i++) misc.add('steel', new THREE.CylinderGeometry(0.32, 0.32, 0.8, 12), new M4().makeRotationZ(Math.PI / 2).setPosition(sd * 1.45, 0.42, -1.9 + i * 0.76).premultiply(t));
        misc.box('amber', 0.3, 0.14, 0.1, sd * 0.7, 2.85, -1.5, t);
      }
      misc.box('steel', 3.4, 0.9, 0.14, 0, 0.75, -2.75, t, new THREE.Euler(0.25, 0, 0));
      lamps.push({ p: vec(0, 2.6, -2.6).applyMatrix4(t), color: 0xff9d45, k: 40 });
    } else if (p.kind === 'vent') {
      misc.add('concrete', new THREE.CylinderGeometry(1.15, 1.4, 1.6, 14), new M4().setPosition(0, 0.2, 0).premultiply(base));
      misc.add('steel', new THREE.CylinderGeometry(0.62, 0.72, 2.6, 14), new M4().setPosition(0, 1.4, 0).premultiply(base));
      misc.add('amber', new THREE.CylinderGeometry(0.54, 0.54, 0.05, 14), new M4().setPosition(0, 2.71, 0).premultiply(base));
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        misc.box('amber', 0.12, 0.7, 0.12, Math.cos(a) * 1.32, 0.35, Math.sin(a) * 1.32, base);
      }
      lamps.push({ p: vec(0, 3.4, 0).applyMatrix4(base), color: 0xff8a2a, k: 190 });
      steamPorts.push(vec(0, 2.8, 0).applyMatrix4(base));
    } else if (p.kind === 'lodge') {
      const t = new M4().makeRotationFromEuler(new THREE.Euler(0.03, -0.1, 0.05)).setPosition(0, -2.2, 0).premultiply(base);
      misc.box('concrete', 11, 4, 21, 0, 1.4, 0, t);
      misc.box('dark', 10.4, 3.4, 20.4, 0, 5, 0, t);
      for (let i = 0; i < 9; i++) {
        for (const sd of [-1, 1]) {
          misc.box('steel', 0.24, 3.6, 0.24, sd * 5.3, 5, -9.6 + i * 2.4, t);
          if (rng() < 0.34) misc.box('amber', 0.06, 1.3, 1.5, sd * 5.24, 5.1, -8.4 + i * 2.4, t);
        }
      }
      for (const sd of [-1, 1]) misc.box('steel', 8.2, 0.5, 23, sd * 3.3, 8.5, 0, t, new THREE.Euler(0, 0, sd * -0.6));
      misc.box('concrete', 1.6, 5, 1.6, 2.4, 10.4, 4, t);
      misc.icicles(rng, vec(6.7, 6.3, -11), vec(6.7, 6.3, 11), 60, 2.6, t);
      lamps.push({ p: vec(8, 5, 0).applyMatrix4(t), color: 0xff9d45, k: 150 });
    }
  }
  group.add(misc.build(mats));

  // Rails: lit at both ends so a line can be picked out from well up the hill.
  const rails = new Batch();
  for (const r of world.rails) {
    const dir = vec(r.ux, r.uy, r.uz);
    const at = (s: number): THREE.Vector3 => vec(r.ax + r.ux * s, r.ay + r.uy * s, r.az + r.uz * s);
    const side = vec(-r.uz, 0, r.ux).normalize();
    const upv = new THREE.Vector3().crossVectors(dir, side).multiplyScalar(-1).normalize();
    const drop = (s: number, d: number): THREE.Vector3 => at(s).addScaledVector(upv, -d);
    const basis = new M4().makeBasis(side, upv, new THREE.Vector3().crossVectors(side, upv)).setPosition(at(r.len / 2));
    if (r.kind === 'pipe') {
      rails.bar('steel', drop(-0.3, 0.17), drop(r.len, 0.17), 0.17, 12);
      for (let s = 3; s < r.len; s += 4.6) rails.bar('steel', drop(s, 0.17), drop(s + 0.16, 0.17), 0.215, 12);
    } else if (r.kind === 'girder') {
      rails.box('steel', 0.4, 0.05, r.len + 0.3, 0, -0.025, 0, basis);
      rails.box('steel', 0.4, 0.05, r.len + 0.3, 0, -0.355, 0, basis);
      rails.box('steel', 0.05, 0.3, r.len + 0.3, 0, -0.19, 0, basis);
    } else {
      rails.bar('bark', drop(-0.6, 0.23), drop(r.len * 0.5, 0.21), 0.225, 9);
      rails.bar('bark', drop(r.len * 0.5, 0.2), drop(r.len, 0.18), 0.19, 9);
      for (let s = 2.5; s < r.len; s += 2.1) {
        const q = drop(s, 0.24);
        rails.bar('bark', q, q.clone().addScaledVector(side, (rng() < 0.5 ? -1 : 1) * (0.4 + rng() * 0.5)).addScaledVector(upv, -0.12), 0.035, 5);
      }
    }
    // Legs down into the snow, and icicles under the high end.
    for (let s = r.len * 0.35; s <= r.len; s += r.len * 0.32) {
      const q = drop(s, 0.3);
      const g = terrain.gridHeight(q.x, q.z);
      if (q.y - g < 0.05) continue;
      for (const sd of [-1, 1]) rails.bar('dark', q, vec(q.x + side.x * sd * 0.32, g - 0.5, q.z + side.z * sd * 0.32), 0.05, 5);
    }
    rails.icicles(rng, drop(r.len * 0.5, 0.36), drop(r.len, 0.36), 12, 0.5);
    for (const [s, w] of [[0.25, 0.8], [r.len - 0.1, 0.62]] as const) {
      for (const sd of [-1, 1]) {
        const q = at(s).addScaledVector(side, sd * w);
        const g = terrain.gridHeight(q.x, q.z);
        rails.bar('dark', vec(q.x, g - 0.3, q.z), vec(q.x, g + 1.15, q.z), 0.024, 5);
        rails.bar('trick', vec(q.x, g + 0.72, q.z), vec(q.x, g + 1.15, q.z), 0.034, 6);
      }
    }
  }
  group.add(rails.build(mats));

  // Fork signs.
  const posts = new Batch();
  for (const sg of world.signs) {
    const base = new M4().makeRotationY(-sg.yaw).setPosition(sg.x, sg.y, sg.z);
    for (const sd of [-1, 1]) posts.bar('steel', vec(sd * 2.5, -1, 0), vec(sd * 2.5, 5.9, 0), 0.11, 6, base);
    posts.box('dark', 6.9, 3.6, 0.16, 0, 4.1, 0.05, base);
    posts.box('amber', 5.6, 0.1, 0.16, 0, 6.05, 0.4, base);
    posts.icicles(rng, vec(-3.3, 2.3, 0.1), vec(3.3, 2.3, 0.1), 22, 0.9, base);
    lamps.push({ p: vec(0, 5.8, 1.6).applyMatrix4(base), color: 0xffb060, k: 40 });
    group.add(forkSign(sg));
  }

  // Relay beacons at checkpoints.
  const beacons: Structures['beacons'] = [];
  for (const cp of world.checkpoints) {
    const e = graph.edge(cp.edge);
    const set: THREE.MeshStandardMaterial[] = [];
    const lampMat = patch(new THREE.MeshStandardMaterial({ color: 0x050505, emissive: 0xff9a3a, emissiveIntensity: 4.6 }), {
      key: 'beacon', fragmentPost: 'outgoingLight *= 1.0 + 2.0 * uWhite;',
    });
    set.push(lampMat);
    for (const sd of [-1, 1]) {
      const o = e.offset(cp.s, sd * (cp.half + 1.7));
      if (terrain.outside(o.x, o.z) < 0.5) continue;
      const y = terrain.gridHeight(o.x, o.z);
      const base = new M4().makeRotationY(-o.yaw).setPosition(o.x, y, o.z);
      posts.bar('steel', vec(0, -1, 0), vec(0, 4.6, 0), 0.1, 6, base);
      posts.box('dark', 0.5, 0.9, 0.5, 0, 1.1, 0, base);
      posts.box('steel', 0.7, 0.08, 0.7, 0, 4.62, 0, base);
      const l = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.62, 10), lampMat);
      l.position.set(o.x, y + 4.98, o.z);
      group.add(l);
      lamps.push({ p: vec(0, 4.6, 0).applyMatrix4(base), color: 0xff9d45, k: 34 });
    }
    beacons.push({ cp: cp.id, mats: set });
  }
  group.add(posts.build(mats));

  // Communications mast above the start, straight off the title art.
  const mast = new Batch();
  const mx = top.x + 26;
  const mz = top.z + 24;
  const mb = new M4().setPosition(mx, terrain.gridHeight(mx, mz) - 1, mz);
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) mast.bar('steel', vec(sx * 1.6, 0, sz * 1.6), vec(sx * 0.25, 30, sz * 0.25), 0.09, 4, mb);
  for (let i = 0; i < 14; i++) {
    const w0 = lerp(1.6, 0.25, i / 14);
    const w1 = lerp(1.6, 0.25, (i + 1) / 14);
    const y0 = (i / 14) * 30;
    const y1 = ((i + 1) / 14) * 30;
    for (const sd of [-1, 1]) {
      mast.bar('steel', vec(-w0, y0, sd * w0), vec(w1, y1, sd * w1), 0.04, 3, mb);
      mast.bar('steel', vec(sd * w0, y0, w0), vec(sd * w1, y1, -w1), 0.04, 3, mb);
    }
  }
  mast.box('amber', 0.4, 0.5, 0.4, 0, 30.4, 0, mb);
  mast.box('amber', 0.3, 0.3, 0.3, 0.9, 16, 0.9, mb);
  group.add(mast.build(mats));

  group.traverse((o) => {
    o.matrixAutoUpdate = false;
    o.updateMatrix();
  });
  return { group, lamps, beacons, steamPorts };
}

/** Packed-snow jump ramps drawn from the same function the physics rides. */
export function buildKickers(t: Terrain, snow: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const flags = new Batch();
  const make = (k: Kicker): THREE.Mesh => {
    const nu = 22;
    const nv = 18;
    const pos: number[] = [];
    const surf: number[] = [];
    const idx: number[] = [];
    const half = k.width / 2 + 0.92;
    const s = Math.sin(k.yaw);
    const c = -Math.cos(k.yaw);
    const L = k.length + 0.47;
    for (let i = 0; i <= nu; i++) {
      // Bunch rows at the lip so the drop stays crisp.
      const u = i < nu - 4 ? (i / (nu - 4)) * k.length : k.length + ((i - (nu - 4)) / 4) * 0.47;
      for (let j = 0; j <= nv; j++) {
        const v = -half + (j / nv) * half * 2;
        const x = k.x + s * u - c * v;
        const z = k.z + c * u + s * v;
        const edge = u < 0.5 || u >= L - 0.02 || Math.abs(v) > half - 0.03;
        pos.push(x, t.height(x, z) + (edge ? -0.08 : 0.035), z);
        surf.push(0, 0.1, t.sunAt(x, z), t.aoAt(x, z));
      }
    }
    for (let i = 0; i < nu; i++) {
      for (let j = 0; j < nv; j++) {
        const a = i * (nv + 1) + j;
        idx.push(a, a + 1, a + nv + 1, a + 1, a + nv + 2, a + nv + 1);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('aSurf', new THREE.Float32BufferAttribute(surf, 4));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, snow);
    m.castShadow = true;
    m.receiveShadow = true;
    const base = new M4().makeRotationY(-k.yaw).setPosition(k.x, t.height(k.x, k.z), k.z);
    // Dyed lip line and side wands make every jump readable from a distance.
    for (const sd of [-1, 1]) {
      const lx = sd * (k.width / 2 + 0.25);
      const p = vec(k.x - c * lx + s * k.length, 0, k.z + s * lx + c * k.length);
      p.y = t.gridHeight(p.x, p.z);
      const b2 = new M4().makeRotationY(-k.yaw).setPosition(p);
      flags.bar('dark', vec(0, -0.4, 0), vec(0, k.height + 1.5, 0), 0.03, 5, b2);
      flags.box('trick', 0.07, 0.75, 0.07, 0, k.height + 1.1, 0, b2);
    }
    const lipA = k.x + s * (k.length - 0.1);
    const lipZ = k.z + c * (k.length - 0.1);
    for (let j = 0; j < 10; j++) {
      const v = lerp(-k.width / 2, k.width / 2, (j + 0.5) / 10);
      const x = lipA - c * v;
      const z = lipZ + s * v;
      flags.box('trick', (k.width / 10) * 0.62, 0.02, 0.07, x, t.height(x, z) + 0.045, z, undefined, new THREE.Euler(0, -k.yaw, 0));
    }
    void base;
    return m;
  };
  for (const k of t.kickers) g.add(make(k));
  g.add(flags.build(structureMaterials()));
  return g;
}
