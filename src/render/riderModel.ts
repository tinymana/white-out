import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp, clamp01, damp, lerp, smoothstep } from '../sim/math';
import type { GrabKind } from '../data/tricks';
import type { Rider } from '../sim/rider';
import { patch } from './atmos';
import { BIND, BONES, buildRiderGeometry, LIMB, type BoneName } from './riderBody';
import { canvasTexture } from './textures';

const V = THREE.Vector3;
type Vec = THREE.Vector3;

const UP = new V(0, 1, 0);

/** Two-bone IK: places the middle joint towards `pole`. Returns the reachable end point too. */
function ik(a: Vec, target: Vec, l1: number, l2: number, pole: Vec, mid: Vec, end: Vec): void {
  const d = target.clone().sub(a);
  let l = d.length();
  const max = (l1 + l2) * 0.998;
  if (l > max) {
    d.multiplyScalar(max / l);
    l = max;
  }
  const dir = d.clone().divideScalar(l || 1);
  const cos = clamp((l1 * l1 + l * l - l2 * l2) / (2 * l1 * l || 1), -1, 1);
  const h = Math.sqrt(1 - cos * cos) * l1;
  const side = pole.clone().addScaledVector(dir, -pole.dot(dir));
  if (side.lengthSq() < 1e-6) side.set(0, 0, 1);
  side.normalize();
  mid.copy(a).addScaledVector(dir, cos * l1).addScaledVector(side, h);
  end.copy(a).add(d);
}

const X = new V();
const Y = new V();
const Z = new V();
function frame(out: THREE.Matrix4, origin: Vec, dir: Vec, ref: Vec): THREE.Matrix4 {
  Y.copy(dir).normalize();
  Z.copy(ref).addScaledVector(Y, -ref.dot(Y));
  if (Z.lengthSq() < 1e-6) Z.set(0.01, 0.2, 1).addScaledVector(Y, -Y.z);
  Z.normalize();
  X.crossVectors(Y, Z);
  return out.makeBasis(X, Y, Z).setPosition(origin);
}

export interface RiderPoseInput {
  /** Seconds of real time for idle motion. */
  time: number;
  dt: number;
  sunVis: number;
}

export class RiderModel {
  /** World transform: position and heading. Children live in board space (-Z forward). */
  readonly root = new THREE.Group();
  private readonly lean = new THREE.Group();
  private readonly board = new THREE.Group();
  private readonly bones: THREE.Bone[] = [];
  private readonly inv: THREE.Matrix4[] = [];
  private readonly attached: { o: THREE.Object3D; bone: number }[] = [];
  private readonly sunU = { value: 1 };
  private readonly boostMat: THREE.MeshStandardMaterial;

  // Smoothed pose state.
  private crouch = 0.35;
  private edge = 0;
  private tuck = 0;
  private skid = 0;
  private air = 0;
  private grabK = 0;
  private grabPose: GrabKind = 'indy';
  /** -1 nose press .. 1 tail press. */
  private press = 0;
  private railK = 0;
  private spin = 0;
  private bump = 0;
  private bumpV = 0;
  private stand = 0;
  private flail = 0;
  private readonly q = new THREE.Quaternion();
  private readonly upS = new V(0, 1, 0);
  private readonly tumbleAxis = new V(1, 0, 0);
  /** World-space contact points and gear for effects. */
  readonly boostPort = new V();
  readonly headPos = new V();

  constructor(quality: 'low' | 'high') {
    this.root.add(this.lean);
    this.lean.add(this.board);
    const cloth = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, envMapIntensity: 0.6 }), {
      key: 'cloth',
      uniforms: { uSunV: this.sunU },
      sunVis: 'uSunV',
      vertexPars: 'varying vec3 vBind;',
      vertexMain: 'vBind = position;',
      fragmentPars: 'uniform float uSunV; varying vec3 vBind;',
      fragmentSurface: /* glsl */ `
        // Weave, then rime and spindrift settled on whatever faces up.
        float weave = texture2D(uNoiseTex, vBind.xy * 5.0 + vBind.zz * 3.0).g;
        diffuseColor.rgb *= 0.82 + 0.36 * weave;
        float s1 = texture2D(uNoiseTex, vBind.xz * 2.2 + vBind.y * 1.3).r;
        float s2 = texture2D(uNoiseTex, vBind.xy * 6.3 + vBind.z).b;
        float grain = texture2D(uNoiseTex, vBind.xy * 3.1 + vBind.z * 2.0).a;
        float cover = smoothstep(0.60, 1.02, wNrm.y * 0.62 + s1 * 0.42 + s2 * 0.26);
        cover = max(cover, smoothstep(0.55, 0.02, vBind.y + (s1 - 0.5) * 0.5) * 0.72 * (0.6 + 0.4 * weave));
        cover = max(cover * 0.8, step(0.52, grain) * 0.35);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.86, 0.92), cover);
      `,
      fragmentPost: /* glsl */ `
        { vec3 vd = normalize(cameraPosition - vWPos);
          float rim = pow(1.0 - max(dot(wNrm, vd), 0.0), 3.0);
          outgoingLight += rim * vec3(0.16, 0.20, 0.25) * (0.25 + 0.75 * max(dot(wNrm, uSunDir), 0.0)); }
      `,
    });
    const body = new THREE.SkinnedMesh(buildRiderGeometry(quality === 'low' ? 0.02 : 0.0142), cloth);
    for (const name of BONES) {
      const b = new THREE.Bone();
      b.name = name;
      b.matrixAutoUpdate = false;
      this.bones.push(b);
      const def = BIND[name];
      const m = frame(new THREE.Matrix4(), new V(...def.a), new V(...def.b).sub(new V(...def.a)), new V(...def.ref));
      this.inv.push(m.invert());
    }
    body.bindMode = THREE.DetachedBindMode;
    body.bind(new THREE.Skeleton(this.bones, this.inv.map((m) => m.clone())), new THREE.Matrix4());
    body.castShadow = true;
    body.receiveShadow = true;
    body.frustumCulled = false;
    this.lean.add(body);

    const hard = (color: number, rough: number, metal = 0): THREE.MeshStandardMaterial =>
      patch(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal }), {
        key: 'riderhard', uniforms: { uSunV: this.sunU }, sunVis: 'uSunV', fragmentPars: 'uniform float uSunV;',
        fragmentSurface: /* glsl */ `
          float dirt = texture2D(uNoiseTex, vWNrm.xy * 0.4 + vWNrm.z).g;
          diffuseColor.rgb *= 0.8 + 0.4 * dirt;`,
      });
    const cyan = patch(new THREE.MeshStandardMaterial({ color: 0x04282b, emissive: 0x18e6ee, emissiveIntensity: 2.6 }), { key: 'glowhard' });
    this.boostMat = patch(new THREE.MeshStandardMaterial({ color: 0x120a04, emissive: 0xff7a1e, emissiveIntensity: 0.06 }), { key: 'glowhard' });
    const black = hard(0x15171a, 0.7);
    const strap = hard(0x0e1012, 0.85);
    const buckle = hard(0x6b6254, 0.45, 0.6);

    this.buildGoggles(black, strap);
    this.buildPack(black, strap, buckle, cyan);
    this.buildPatches();
    this.buildBoard(black, strap, buckle);
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = true;
    });
  }

  private attach(o: THREE.Object3D, bone: BoneName): void {
    o.matrixAutoUpdate = false;
    this.lean.add(o);
    this.attached.push({ o, bone: BONES.indexOf(bone) });
  }

  private buildGoggles(black: THREE.Material, strap: THREE.Material): void {
    const g = new THREE.Group();
    const curved = (w: number, h: number, r: number, d: number, bow: number): THREE.BufferGeometry => {
      const geo = new RoundedBoxGeometry(w, h, d, 4, r);
      geo.applyMatrix4(new THREE.Matrix4().makeScale(1, 1, 1));
      const p = geo.getAttribute('position');
      for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) - p.getX(i) ** 2 * bow);
      geo.computeVertexNormals();
      return geo;
    };
    const rim = new THREE.Mesh(curved(0.186, 0.09, 0.03, 0.05, 6.2), black);
    rim.position.set(0, 1.707, 0.101);
    const lensMat = patch(new THREE.MeshStandardMaterial({ color: 0x063c42, emissive: 0x0fb9c4, emissiveIntensity: 0.75, roughness: 0.08, metalness: 0.4, envMapIntensity: 1.8 }), {
      key: 'lens',
      fragmentPost: 'outgoingLight *= 0.72 + 0.55 * smoothstep(-0.6, 0.8, vWNrm.y);',
    });
    const lens = new THREE.Mesh(curved(0.164, 0.068, 0.024, 0.05, 6.2), lensMat);
    lens.position.set(0, 1.707, 0.108);
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.108, 0.014, 6, 40), strap);
    band.scale.set(1.0, 1.1, 1.5);
    band.rotation.x = Math.PI / 2 + 0.07;
    band.position.set(0, 1.716, -0.004);
    g.add(rim, lens, band);
    this.attach(g, 'head');
  }

  private buildPack(black: THREE.Material, strap: THREE.Material, buckle: THREE.Material, cyan: THREE.Material): void {
    const g = new THREE.Group();
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material, r = 0.02, rx = 0): void => {
      const b = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2.1, h / 2.1, d / 2.1)), m);
      b.position.set(x, y, z);
      b.rotation.x = rx;
      g.add(b);
    };
    const canvas = patch(new THREE.MeshStandardMaterial({ color: 0x23272b, roughness: 0.9 }), {
      key: 'packcanvas', uniforms: { uSunV: this.sunU }, sunVis: 'uSunV', fragmentPars: 'uniform float uSunV;',
      fragmentSurface: /* glsl */ `
        float pn = texture2D(uNoiseTex, vWNrm.xz * 0.7 + vWNrm.y).r;
        float settle = smoothstep(0.55, 1.0, wNrm.y * 0.75 + pn * 0.45);
        diffuseColor.rgb = mix(diffuseColor.rgb * (0.7 + 0.6 * pn), vec3(0.80, 0.86, 0.92), settle * 0.8);`,
    });
    // Main frame, lid, side pods and the sealed cargo module.
    box(0.33, 0.46, 0.17, 0, 1.24, -0.25, canvas, 0.045);
    box(0.35, 0.11, 0.2, 0, 1.485, -0.25, canvas, 0.04, 0.08);
    box(0.25, 0.27, 0.1, 0, 1.21, -0.365, black, 0.022);
    box(0.2, 0.09, 0.05, 0, 1.4, -0.372, canvas, 0.02);
    for (const s of [-1, 1]) {
      box(0.085, 0.26, 0.13, s * 0.2, 1.17, -0.25, canvas, 0.03);
      box(0.07, 0.12, 0.11, s * 0.2, 1.36, -0.25, black, 0.022);
      box(0.012, 0.17, 0.012, s * 0.09, 1.23, -0.418, cyan, 0.005);
      box(0.008, 0.11, 0.02, s * 0.245, 1.17, -0.25, cyan, 0.003);
      // Shoulder straps and chest rig.
      const curve = new THREE.CatmullRomCurve3([
        new V(s * 0.125, 1.5, -0.17), new V(s * 0.135, 1.575, -0.03), new V(s * 0.132, 1.5, 0.125), new V(s * 0.14, 1.36, 0.178), new V(s * 0.185, 1.18, 0.12), new V(s * 0.2, 1.1, -0.08), new V(s * 0.17, 1.06, -0.19),
      ]);
      const t = new THREE.Mesh(new THREE.TubeGeometry(curve, 28, 0.019, 6), strap);
      g.add(t);
      box(0.045, 0.03, 0.018, s * 0.137, 1.41, 0.182, buckle, 0.004);
      box(0.052, 0.024, 0.02, s * 0.12, 1.05, -0.345, buckle, 0.004);
      box(0.026, 0.4, 0.012, s * 0.075, 1.25, -0.342, strap, 0.004);
    }
    box(0.27, 0.026, 0.02, 0, 1.33, 0.182, strap, 0.006);
    box(0.05, 0.034, 0.02, 0, 1.33, 0.192, buckle, 0.005);
    // Comms unit on the chest.
    box(0.062, 0.098, 0.032, 0.09, 1.28, 0.185, black, 0.008);
    box(0.012, 0.05, 0.01, 0.09, 1.285, 0.203, cyan, 0.003);
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.009, 6, 18, Math.PI), strap);
    handle.position.set(0, 1.54, -0.27);
    g.add(handle);
    // Thermal exhaust the boost vents through.
    for (const s of [-1, 1]) {
      const port = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.032, 0.05, 14), this.boostMat);
      port.position.set(s * 0.06, 1.0, -0.33);
      port.rotation.x = 0.5;
      g.add(port);
    }
    this.attach(g, 'chest');
  }

  private buildPatches(): void {
    const tex = canvasTexture(128, 96, (c) => {
      c.clearRect(0, 0, 128, 96);
      c.fillStyle = '#d5dbe0';
      for (let i = 0; i < 3; i++) {
        c.beginPath();
        const x = 14 + i * 34;
        c.moveTo(x + 18, 10);
        c.lineTo(x + 40, 10);
        c.lineTo(x + 22, 86);
        c.lineTo(x, 86);
        c.fill();
      }
      c.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < 260; i++) {
        c.globalAlpha = 0.5;
        const s = Math.abs(Math.sin(i * 12.9898) * 43758.5) % 1;
        const t = Math.abs(Math.sin(i * 78.233) * 12543.1) % 1;
        c.fillRect(s * 128, t * 96, 1 + s * 3, 1 + t * 3);
      }
    });
    const m = patch(new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2, side: THREE.DoubleSide }), {
      key: 'patchdecal', uniforms: { uSunV: this.sunU }, sunVis: 'uSunV', fragmentPars: 'uniform float uSunV;',
    });
    for (const s of [-1, 1] as const) {
      const geo = new THREE.CylinderGeometry(0.0935, 0.0885, 0.085, 10, 1, true, -0.62, 1.24);
      const mesh = new THREE.Mesh(geo, m);
      const a = new V(s * 0.2, 1.46, 0);
      const b = new V(s * 0.43, 1.27, 0);
      const dir = b.clone().sub(a).normalize();
      const out = new V(s * 0.64, 0.77, 0).normalize();
      const x = new V().crossVectors(dir.clone().negate(), out).normalize();
      mesh.applyMatrix4(new THREE.Matrix4().makeBasis(x, dir.clone().negate(), out).setPosition(a.clone().lerp(b, 0.47)));
      const holder = new THREE.Group();
      holder.add(mesh);
      this.attach(holder, s > 0 ? 'armL' : 'armR');
    }
  }

  private buildBoard(black: THREE.Material, strap: THREE.Material, buckle: THREE.Material): void {
    const half = 0.8;
    const width = (t: number): number => {
      const a = Math.abs(t);
      const side = 0.132 + 0.014 * (a / 0.72) ** 2;
      if (a < 0.74) return side;
      const q = (a - 0.74) / 0.26;
      return 0.146 * Math.sqrt(Math.max(0, 1 - q * q));
    };
    const rise = (t: number): number => {
      const a = Math.abs(t);
      return a > 0.72 ? ((a - 0.72) / 0.28) ** 1.9 * 0.088 : -0.004 * (1 - a / 0.72);
    };
    const N = 64;
    const M = 6;
    const build = (y0: number, up: boolean): THREE.BufferGeometry => {
      const p: number[] = [];
      const uv: number[] = [];
      const ix: number[] = [];
      for (let i = 0; i <= N; i++) {
        const t = (i / N) * 2 - 1;
        const w = Math.max(0.0015, width(t));
        for (let j = 0; j <= M; j++) {
          const s = (j / M) * 2 - 1;
          p.push(s * w, rise(t) + y0, t * half);
          uv.push((s * w) / 0.3 + 0.5, i / N);
        }
      }
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < M; j++) {
          const a = i * (M + 1) + j;
          const b = a + 1;
          const c = a + M + 1;
          const d = c + 1;
          if (up) ix.push(a, c, b, b, c, d);
          else ix.push(a, b, c, b, d, c);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(ix);
      g.computeVertexNormals();
      return g;
    };
    const rail = (): THREE.BufferGeometry => {
      const p: number[] = [];
      const ix: number[] = [];
      for (let i = 0; i <= N; i++) {
        const t = (i / N) * 2 - 1;
        const w = Math.max(0.0015, width(t));
        for (const s of [-1, 1]) p.push(s * w, rise(t), t * half, s * w, rise(t) + 0.013, t * half);
      }
      for (let i = 0; i < N; i++) {
        const a = i * 4;
        ix.push(a, a + 1, a + 4, a + 1, a + 5, a + 4, a + 2, a + 6, a + 3, a + 3, a + 6, a + 7);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      g.setIndex(ix);
      g.computeVertexNormals();
      return g;
    };
    const art = canvasTexture(256, 1024, (c) => {
      c.fillStyle = '#17191c';
      c.fillRect(0, 0, 256, 1024);
      c.fillStyle = '#c9d0d6';
      const bar = (y: number, h: number): void => {
        c.beginPath();
        c.moveTo(0, y + 150);
        c.lineTo(256, y);
        c.lineTo(256, y + h);
        c.lineTo(0, y + h + 150);
        c.fill();
      };
      bar(70, 84);
      bar(196, 40);
      bar(650, 40);
      bar(724, 84);
      // Wear: scratches and chipped paint.
      let seed = 7;
      const rnd = (): number => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
      for (let i = 0; i < 900; i++) {
        c.fillStyle = rnd() < 0.72 ? `rgba(20,22,25,${0.25 + rnd() * 0.6})` : `rgba(190,200,210,${rnd() * 0.3})`;
        c.fillRect(rnd() * 256, rnd() * 1024, 1 + rnd() * 5, 1 + rnd() * 9);
      }
      c.strokeStyle = 'rgba(160,172,182,0.35)';
      for (let i = 0; i < 60; i++) {
        c.lineWidth = rnd() * 1.4;
        c.beginPath();
        const x = rnd() * 256;
        const y = rnd() * 1024;
        c.moveTo(x, y);
        c.lineTo(x + (rnd() - 0.5) * 40, y + rnd() * 160);
        c.stroke();
      }
    });
    const deck = patch(new THREE.MeshStandardMaterial({ map: art, roughness: 0.42, metalness: 0.05 }), {
      key: 'deck', uniforms: { uSunV: this.sunU }, sunVis: 'uSunV', fragmentPars: 'uniform float uSunV;',
      fragmentSurface: /* glsl */ `
        float dn = texture2D(uNoiseTex, vMapUv * vec2(0.6, 2.2)).r;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.88, 0.93), smoothstep(0.56, 0.74, dn) * 0.75 * step(0.2, wNrm.y));`,
    });
    this.board.add(new THREE.Mesh(build(0.013, true), deck), new THREE.Mesh(build(0, false), deck));
    const edgeMat = patch(new THREE.MeshStandardMaterial({ color: 0x9a6a42, roughness: 0.4, metalness: 0.5, side: THREE.DoubleSide }), { key: 'boardrail' });
    this.board.add(new THREE.Mesh(rail(), edgeMat));

    // Bindings: base plate, highback and two ratchet straps per foot.
    const solids: THREE.BufferGeometry[] = [];
    const straps: THREE.BufferGeometry[] = [];
    const metal: THREE.BufferGeometry[] = [];
    for (const [z, duck] of [[-0.27, 0.24], [0.27, -0.16]] as const) {
      const place = (g: THREE.BufferGeometry, m: THREE.Matrix4): THREE.BufferGeometry => {
        const n = g.index ? g.toNonIndexed() : g;
        n.deleteAttribute('uv');
        return n.applyMatrix4(m).applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI / 2 + duck).setPosition(0, 0.013, z));
      };
      const T = (x: number, y: number, zz: number, rx = 0): THREE.Matrix4 => new THREE.Matrix4().makeRotationX(rx).setPosition(x, y, zz);
      solids.push(place(new RoundedBoxGeometry(0.125, 0.018, 0.27, 2, 0.006), T(0, 0.01, 0.02)));
      solids.push(place(new RoundedBoxGeometry(0.105, 0.17, 0.014, 2, 0.006), T(0, 0.1, -0.112, -0.2)));
      for (const [zz, y, r] of [[0.03, 0.082, 0.082], [0.115, 0.055, 0.076]] as const) {
        const arc = new THREE.TorusGeometry(r, 0.0105, 6, 18, Math.PI);
        straps.push(place(arc, T(0, y - 0.05, zz, -0.15)));
        metal.push(place(new RoundedBoxGeometry(0.03, 0.016, 0.03, 1, 0.004), T(0.05, y + 0.012, zz)));
      }
    }
    const add = (gs: THREE.BufferGeometry[], m: THREE.Material): void => {
      const g = mergeGeometries(gs);
      if (g) this.board.add(new THREE.Mesh(g, m));
    };
    add(solids, black);
    add(straps, strap);
    add(metal, buckle);
  }

  private setBone(name: BoneName, a: Vec, b: Vec, ref: Vec): void {
    const i = BONES.indexOf(name);
    const d = b.clone().sub(a);
    if (d.lengthSq() < 1e-8) d.set(0, 1, 0);
    frame(this.bones[i].matrixWorld, a, d, ref);
  }

  /** Reads the simulation and writes a full-body pose. `p` is the interpolated position. */
  update(r: Rider, p: Vec, yaw: number, inp: RiderPoseInput): void {
    const { dt, time } = inp;
    this.sunU.value = inp.sunVis;
    this.boostMat.emissiveIntensity += ((r.boosting ? 9 : 0.06) - this.boostMat.emissiveIntensity) * damp(14, dt);
    const sw = r.switchStance ? -1 : 1;
    const airborne = !r.grounded && !r.crashed;

    // Springs and easing.
    this.edge += (r.edge - this.edge) * damp(13, dt);
    this.tuck += (r.tuck - this.tuck) * damp(9, dt);
    this.skid += ((r.rail ? 0 : Math.max(r.brake, r.skid * 0.55)) - this.skid) * damp(10, dt);
    this.air += ((airborne && r.airTime > 0.05 ? 1 : 0) - this.air) * damp(airborne ? 9 : 14, dt);
    this.grabK += ((r.grab ? 1 : 0) - this.grabK) * damp(12, dt);
    if (r.grab) this.grabPose = r.grab;
    this.press += ((r.press === 'tail' ? 1 : r.press === 'nose' ? -1 : 0) - this.press) * damp(11, dt);
    this.railK += ((r.rail ? 1 : 0) - this.railK) * damp(14, dt);
    this.spin += (r.spinRate - this.spin) * damp(8, dt);
    this.stand += ((r.speed < 1.2 && r.grounded && !r.crashed ? 1 : 0) - this.stand) * damp(3, dt);
    this.flail += ((r.crashed ? 1 : 0) - this.flail) * damp(r.crashed ? 20 : 4, dt);
    const force = (clamp(r.load, 0, 6) - 1) * 0.16;
    this.bumpV += ((force - this.bump) * 130 - this.bumpV * 15) * dt;
    this.bump += this.bumpV * dt;
    const k = this.edge;
    const ak = Math.abs(k);
    const speedK = smoothstep(3, 22, r.speed);
    const land = airborne ? 1 - smoothstep(0.05, 0.45, r.timeToLand) : 0;
    let want = 0.3 + ak * 0.26 + this.tuck * 0.3 + r.charge * 0.42 + this.bump + this.air * lerp(0.14, -0.2, land) + this.skid * 0.12;
    want = lerp(want, 0.46 + 0.05 * Math.sin(time * 6), this.railK);
    want = lerp(want, 0.4, Math.abs(this.press) * 0.7);
    want = lerp(want, 0.08, this.stand);
    want = lerp(want, 0.92, this.grabK);
    want = lerp(want, 0.6 + 0.25 * Math.sin(r.crashT * 9), this.flail);
    this.crouch += (clamp(want, 0.02, 1) - this.crouch) * damp(18, dt);
    const c = this.crouch;

    // Root: position, terrain-aligned up and heading.
    this.root.position.copy(p);
    this.upS.set(r.up.x, r.up.y, r.up.z).normalize();
    const f = new V(Math.sin(yaw), 0, -Math.cos(yaw));
    f.addScaledVector(this.upS, -f.dot(this.upS)).normalize();
    const right = new V().crossVectors(f, this.upS);
    const m = new THREE.Matrix4().makeBasis(right, this.upS, f.clone().negate());
    this.q.setFromRotationMatrix(m);
    this.root.quaternion.copy(this.q);

    // Carve lean pivots about the loaded edge; skids lay the board across the hill.
    const leanA = -k * lerp(0.42, 0.78, speedK) * (1 - this.air * 0.75) * (1 - this.railK * 0.88);
    this.lean.rotation.set(0, 0, 0);
    this.lean.position.set(0, 0, 0);
    this.lean.rotateZ(leanA);
    this.lean.position.x = Math.sign(k) * 0.13 * (1 - Math.cos(leanA));
    this.lean.position.y = Math.abs(Math.sin(leanA)) * 0.12;
    const brakeYaw = this.skid * 1.05 * (k >= 0 ? 1 : -1) * (airborne ? 0 : 1);
    this.lean.rotateY(-brakeYaw + (sw < 0 ? Math.PI : 0));
    if (airborne || Math.abs(r.flip) > 0.01) {
      const pivot = new V(0, 0.75, 0);
      const qf = new THREE.Quaternion().setFromAxisAngle(new V(sw, 0, 0), -r.flip);
      this.lean.quaternion.multiply(qf);
      this.lean.position.add(pivot.clone().sub(pivot.clone().applyQuaternion(this.lean.quaternion)).multiplyScalar(clamp01(Math.abs(r.flip) * 2)));
    }
    if (this.flail > 0.02) {
      const pivot = new V(0, 0.45, 0);
      this.tumbleAxis.set(-1, 0.25 * sw, 0.45 * Math.sin(r.tumble * 0.4 + 1)).normalize();
      const settle = r.crashed ? 1 : 0;
      const qt = new THREE.Quaternion().setFromAxisAngle(this.tumbleAxis, r.tumble * settle);
      this.lean.quaternion.multiply(qt);
      this.lean.position.add(pivot.clone().sub(pivot.clone().applyQuaternion(qt)).multiplyScalar(0.8));
    }

    // A press lifts one end of the board and pivots on the other foot.
    const tip = this.press * sw * 0.27;
    this.board.rotation.x = tip;
    this.board.position.y = 0.27 * Math.abs(Math.sin(tip));

    this.pose(c, k * sw * (1 - this.railK), sw, r, time, speedK);

    this.root.updateMatrixWorld(true);
    for (const a of this.attached) {
      a.o.matrix.multiplyMatrices(this.bones[a.bone].matrixWorld, this.inv[a.bone]);
      a.o.updateMatrixWorld(true);
    }
    this.boostPort.set(0, 1.0, -0.33).applyMatrix4(this.bones[2].matrixWorld.clone().multiply(this.inv[2])).applyMatrix4(this.lean.matrixWorld);
    this.headPos.set(0, 1.7, 0).applyMatrix4(this.bones[3].matrixWorld.clone().multiply(this.inv[3])).applyMatrix4(this.lean.matrixWorld);
  }

  /**
   * Body in board space. Regular stance: chest faces +X, left foot leads at -Z.
   * `e` is edge angle in the body's frame: positive presses the toes.
   */
  private pose(c: number, e: number, sw: number, r: Rider, t: number, speedK: number): void {
    const toe = Math.max(0, e);
    const heel = Math.max(0, -e);
    const travel = -sw;
    const fl = this.flail;
    const a = this.air;
    const g = this.grabK;
    const breathe = Math.sin(t * 1.9) * 0.006;
    const chatter = speedK * (1 - a) * Math.sin(t * 47) * 0.0035;

    const ankL = new V(0.005, 0.125, -0.27);
    const ankR = new V(0.005, 0.125, 0.27);
    const ps = Math.sin(this.press * sw * 0.27);
    ankL.y += 0.27 * ps + 0.27 * Math.abs(ps);
    ankR.y += -0.27 * ps + 0.27 * Math.abs(ps);
    const toeL = new V(Math.cos(0.24), -0.42, -Math.sin(0.24)).multiplyScalar(0.15);
    const toeR = new V(Math.cos(0.16), -0.42, Math.sin(0.16)).multiplyScalar(0.15);

    // Hips sink with crouch and slide opposite the shoulders to stay over the edge.
    const hipY = lerp(0.985, 0.5, c) + breathe + chatter;
    const hips = new V(-0.055 - c * 0.1 + toe * 0.17 - heel * 0.16 - this.tuck * 0.04, hipY + toe * 0.02, travel * (0.03 + this.tuck * 0.05 - this.skid * 0.05) - travel * this.press * 0.2);

    // Torso pitch towards the toes, plus a twist that opens the chest to the direction of travel.
    let pitch = 0.2 + c * 0.42 + this.tuck * 0.52 - toe * 0.34 + heel * 0.32 - this.stand * 0.12;
    pitch = lerp(pitch, 0.85, g);
    let roll = travel * (0.05 + this.tuck * 0.2) + clamp(this.spin * 0.04, -0.2, 0.2);
    roll = lerp(roll, 0, g * 0.5);
    let twist = 0.42 + this.tuck * 0.28 + heel * 0.25 - toe * 0.28 + a * 0.05 - this.stand * 0.25;
    twist *= travel;
    twist += clamp(this.spin * 0.07, -0.4, 0.4);
    pitch += fl * Math.sin(r.crashT * 7) * 0.5;

    const spineDir = new V(Math.sin(pitch), Math.cos(pitch), Math.sin(roll)).normalize();
    const facingAt = (tw: number): Vec => {
      const v = new V(Math.cos(tw), 0, Math.sin(tw));
      return v.addScaledVector(spineDir, -v.dot(spineDir)).normalize();
    };
    const pelvisDir = new V().copy(UP).lerp(spineDir, 0.45).normalize();
    const fHip = facingAt(twist * 0.3);
    const fSpine = facingAt(twist * 0.65);
    const fChest = facingAt(twist);
    const spine0 = hips.clone().addScaledVector(pelvisDir, 0.15);
    const mid = new V().copy(pelvisDir).lerp(spineDir, 0.7).normalize();
    const chest0 = spine0.clone().addScaledVector(mid, 0.18);
    const neck = chest0.clone().addScaledVector(spineDir, 0.305);
    this.setBone('hips', hips, spine0, fHip);
    this.setBone('spine', spine0, chest0, fSpine);
    this.setBone('chest', chest0, neck, fChest);

    // Eyes down the hill, a little into the turn.
    const look = new V(0.42 + e * 0.35, -0.12 - this.tuck * 0.02, travel).normalize();
    look.lerp(fChest, this.stand * 0.25 + fl * 0.6).normalize();
    const headUp = new V().copy(UP).lerp(spineDir, 0.35).addScaledVector(look, -0.05).normalize();
    this.setBone('head', neck, neck.clone().addScaledVector(headUp, 0.29), look);

    // Legs: ankles are strapped in, knees track over the toes.
    const leftDir = new V().crossVectors(UP, fHip).normalize();
    const hipL = hips.clone().addScaledVector(leftDir, 0.1);
    const hipR = hips.clone().addScaledVector(leftDir, -0.1);
    const knee = new V();
    const end = new V();
    const leg = (hip: Vec, ank: Vec, toeV: Vec, out: number, s: 'L' | 'R'): void => {
      const pole = new V(1, 0.15, out * (0.42 + c * 0.25));
      ik(hip, ank, LIMB.thigh, LIMB.shin, pole, knee, end);
      const bend = pole.clone().normalize();
      this.setBone(`thigh${s}`, hip, knee, bend);
      this.setBone(`shin${s}`, knee, end, bend);
      this.setBone(`foot${s}`, ank, ank.clone().add(toeV), UP);
    };
    leg(hipL, ankL, toeL, -1, 'L');
    leg(hipR, ankR, toeR, 1, 'R');

    // Arms: wide for balance, tight in a tuck, inside hand down to the snow in deep carves.
    const chestLeft = new V().crossVectors(spineDir, fChest).normalize();
    const shL = chest0.clone().addScaledVector(spineDir, 0.2).addScaledVector(chestLeft, 0.2);
    const shR = chest0.clone().addScaledVector(spineDir, 0.2).addScaledVector(chestLeft, -0.2);
    const sway = Math.sin(t * 2.3) * 0.02;
    const deep = smoothstep(0.55, 1, Math.abs(e)) * speedK * (1 - a);
    const arm = (s: 'L' | 'R'): void => {
      const sg = s === 'L' ? 1 : -1;
      const lead = sg * -travel > 0;
      const sh = s === 'L' ? shL : shR;
      const z = -sg;
      const h = new V();
      // Relaxed riding position: hands wide over nose and tail.
      h.set(lead ? 0.3 : 0.1, lerp(-0.26, -0.12, speedK) + (lead ? 0.02 : 0.06) + sway * sg, z * lerp(0.36, 0.47, speedK));
      h.lerp(new V(0.12, -0.44, z * 0.16), this.stand);
      h.lerp(lead ? new V(0.36, -0.2, z * 0.2) : new V(0.02, -0.12, z * 0.42), this.tuck * 0.85);
      h.lerp(new V(0.1 + (lead ? 0.12 : -0.1), 0.05 + 0.05 * Math.sin(t * 5 + sg), z * 0.5), a * 0.7);
      // Tightrope arms on a rail.
      h.lerp(new V(0.06, 0.12 + 0.07 * Math.sin(t * 7 + sg * 1.4), z * 0.52), this.railK * 0.85);
      h.y += this.bump * 0.35;
      // Counterbalance through the turn.
      h.x += e * 0.12;
      h.y -= e * (lead ? 0.06 : -0.04);
      h.add(sh);
      if (deep > 0.01) {
        if (toe > 0 && lead) h.lerp(new V(0.72, 0.1, z * 0.46), deep * 0.85);
        if (heel > 0 && !lead) h.lerp(new V(-0.55, 0.34, z * 0.52), deep * 0.7);
      }
      if (g > 0.01) {
        const k = this.grabPose;
        const rear = !lead;
        let target: Vec | null = null;
        if (k === 'indy' && rear) target = new V(0.13, 0.06, 0.04 * -travel);
        else if (k === 'melon' && lead) target = new V(-0.13, 0.06, 0.02);
        else if (k === 'stale' && rear) target = new V(-0.13, 0.07, 0.06 * -travel);
        else if (k === 'nose' && lead) target = new V(0.03, 0.12, travel * 0.7);
        else if (k === 'tail' && rear) target = new V(0.03, 0.12, -travel * 0.7);
        if (target) h.lerp(target, g);
        else h.lerp(new V(-0.25, hips.y + 0.75, z * 0.62), g * 0.8);
      }
      if (fl > 0.01) h.lerp(sh.clone().add(new V(0.3 * Math.sin(r.crashT * 11 + sg * 2), 0.32 * Math.cos(r.crashT * 9 + sg), z * 0.36)), fl * 0.9);
      const pole = new V(-0.45, -0.75, z * 0.35);
      const elbow = new V();
      const wrist = new V();
      ik(sh, h, LIMB.upper, LIMB.fore, pole, elbow, wrist);
      const twistRef = fChest.clone().lerp(UP, 0.35).normalize();
      this.setBone(`arm${s}`, sh, elbow, twistRef);
      this.setBone(`fore${s}`, elbow, wrist, twistRef);
      const hd = wrist.clone().sub(elbow).normalize().lerp(new V(0.25, -0.25, z * 0.5), 0.25).normalize();
      this.setBone(`hand${s}`, wrist, wrist.clone().addScaledVector(hd, 0.17), twistRef);
    };
    arm('L');
    arm('R');
  }
}
