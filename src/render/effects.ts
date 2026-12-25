import * as THREE from 'three';
import { clamp01, lerp } from '../sim/math';
import type { Rider } from '../sim/rider';
import type { AvalancheState } from '../sim/run';
import type { Terrain } from '../sim/terrain';
import { ATMOS_PARS, U } from './atmos';

const rnd = Math.random;

/** Pooled camera-facing sprites. All spray, powder clouds, steam and exhaust go through this. */
export class Billboards {
  readonly mesh: THREE.Mesh;
  private readonly pos: Float32Array;
  private readonly data: Float32Array;
  private readonly tint: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly aPos: THREE.InstancedBufferAttribute;
  private readonly aData: THREE.InstancedBufferAttribute;
  private readonly aTint: THREE.InstancedBufferAttribute;
  private readonly geo: THREE.InstancedBufferGeometry;
  private head = 0;
  live = 0;
  limit: number;

  constructor(
    readonly cap: number,
    tex: THREE.Texture,
    private readonly opts: { drag: number; gravity: number; grow: number; soft: number; wind: number },
  ) {
    this.limit = cap;
    this.pos = new Float32Array(cap * 3);
    this.data = new Float32Array(cap * 4);
    this.tint = new Float32Array(cap * 3);
    this.vel = new Float32Array(cap * 3);
    // age, lifetime, base size, base alpha
    this.life = new Float32Array(cap * 4);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.aPos = new THREE.InstancedBufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    this.aData = new THREE.InstancedBufferAttribute(this.data, 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    this.aTint = new THREE.InstancedBufferAttribute(this.tint, 3).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    g.setAttribute('iPos', this.aPos);
    g.setAttribute('iData', this.aData);
    g.setAttribute('iTint', this.aTint);
    this.geo = g;
    const mat = new THREE.ShaderMaterial({
      uniforms: Object.assign({ tex: { value: tex } }, U),
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec3 iPos; attribute vec4 iData; attribute vec3 iTint;
        varying vec2 vUv; varying float vA; varying vec3 vW; varying vec3 vT;
        void main() {
          vUv = position.xy * 0.5 + 0.5;
          float c = cos(iData.z), s = sin(iData.z);
          vec2 q = mat2(c, s, -s, c) * position.xy * iData.x;
          vec4 v = viewMatrix * vec4(iPos, 1.0);
          v.xy += q;
          vW = iPos;
          vT = iTint;
          vA = iData.y * smoothstep(${(0.35).toFixed(2)}, ${opts.soft.toFixed(2)}, -v.z);
          gl_Position = projectionMatrix * v;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tex; varying vec2 vUv; varying float vA; varying vec3 vW; varying vec3 vT;
        ${ATMOS_PARS}
        void main() {
          vec4 t = texture2D(tex, vUv);
          float a = t.a * vA;
          if (a < 0.004) discard;
          vec3 vd = normalize(vW - cameraPosition);
          float back = pow(max(dot(vd, uSunDir), 0.0), 3.0);
          vec3 col = mix(vec3(0.34, 0.43, 0.54), vec3(1.02, 1.05, 1.09), smoothstep(0.45, 0.98, t.r)) * vT;
          col += back * vec3(0.42, 0.42, 0.40) * vT * (1.0 - uWhite * 0.6);
          gl_FragColor = vec4(applyFog(col * uLight, vW), a);
        }`,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, alpha: number, tr = 1, tg = 1, tb = 1): void {
    const i = this.head;
    this.head = (this.head + 1) % Math.max(1, Math.min(this.cap, this.limit));
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.life.set([0, life, size, alpha], i * 4);
    this.data[i * 4 + 2] = rnd() * 6.28;
    this.data[i * 4 + 3] = (rnd() - 0.5) * 1.6;
    this.tint.set([tr, tg, tb], i * 3);
  }

  update(dt: number, floor?: (x: number, z: number) => number): void {
    const { drag, gravity, grow, wind } = this.opts;
    const k = Math.exp(-drag * dt);
    const w = U.uWind.value;
    let live = 0;
    for (let i = 0; i < this.cap; i++) {
      const l = i * 4;
      if (this.life[l + 1] <= 0) {
        this.data[l + 1] = 0;
        continue;
      }
      this.life[l] += dt;
      const t = this.life[l] / this.life[l + 1];
      if (t >= 1) {
        this.life[l + 1] = 0;
        this.data[l] = 0;
        this.data[l + 1] = 0;
        continue;
      }
      live++;
      const o = i * 3;
      this.vel[o] = this.vel[o] * k + w.x * wind * dt;
      this.vel[o + 1] = this.vel[o + 1] * k - gravity * dt;
      this.vel[o + 2] = this.vel[o + 2] * k + w.z * wind * dt;
      this.pos[o] += this.vel[o] * dt;
      this.pos[o + 1] += this.vel[o + 1] * dt;
      this.pos[o + 2] += this.vel[o + 2] * dt;
      if (floor && (i + (this.head & 3)) % 4 === 0) {
        const h = floor(this.pos[o], this.pos[o + 2]);
        if (this.pos[o + 1] < h) {
          this.pos[o + 1] = h;
          this.vel[o + 1] = Math.abs(this.vel[o + 1]) * 0.1;
        }
      }
      this.data[l] = this.life[l + 2] * (1 + grow * Math.sqrt(t));
      this.data[l + 1] = this.life[l + 3] * Math.min(1, t * 9) * (1 - t) ** 1.35;
      this.data[l + 2] += this.data[l + 3] * dt;
    }
    this.live = live;
    this.mesh.visible = live > 0;
    if (live > 0) {
      this.aPos.needsUpdate = true;
      this.aData.needsUpdate = true;
      this.aTint.needsUpdate = true;
    }
  }

  clear(): void {
    this.life.fill(0);
    this.data.fill(0);
    this.mesh.visible = false;
  }

  dispose(): void {
    this.geo.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** GPU snowfall: flakes wrap in a box around the camera and stretch with relative wind. */
export class Snowfall {
  readonly mesh: THREE.Mesh;
  private readonly u = {
    uDrift: { value: new THREE.Vector3() },
    uStreak: { value: new THREE.Vector3() },
    uAmount: { value: 1 },
    uBox: { value: 34 },
  };
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly prev = new THREE.Vector3();
  private readonly max: number;

  constructor(count: number) {
    this.max = count;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const s = new Float32Array(count * 4);
    for (let i = 0; i < s.length; i++) s[i] = rnd();
    g.setAttribute('seed', new THREE.InstancedBufferAttribute(s, 4));
    g.instanceCount = count;
    this.geo = g;
    const mat = new THREE.ShaderMaterial({
      uniforms: Object.assign(this.u, U),
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec4 seed; uniform vec3 uDrift; uniform vec3 uStreak; uniform float uBox; uniform float uAmount;
        varying vec2 vQ; varying float vA; varying vec3 vW;
        void main() {
          vec3 box = vec3(uBox, uBox * 0.62, uBox);
          vec3 p = mod(seed.xyz * box + uDrift * (0.75 + 0.5 * seed.w) - cameraPosition, box) - box * 0.5 + cameraPosition;
          vW = p;
          vec4 a = viewMatrix * vec4(p, 1.0);
          vec4 b = viewMatrix * vec4(p + uStreak * (0.7 + seed.w * 0.6), 1.0);
          vec2 d = b.xy - a.xy;
          float l = length(d);
          vec2 dir = l > 1e-5 ? d / l : vec2(0.0, 1.0);
          float r = mix(0.011, 0.036, seed.w * seed.w * seed.w);
          // Never thinner than about a pixel, or flakes vanish at a distance.
          r = max(r, -a.z * 0.0019);
          vec2 off = dir * position.y * (r + l * 0.5) + vec2(-dir.y, dir.x) * position.x * r;
          a.xy += off;
          vQ = position.xy;
          float edge = 1.0 - smoothstep(uBox * 0.30, uBox * 0.5, length(p - cameraPosition));
          vA = edge * smoothstep(0.5, 2.2, -a.z) * min(1.0, 0.16 / (r * 2.0 + l)) * step(seed.x * 0.999, uAmount + 0.001);
          gl_Position = projectionMatrix * a;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vQ; varying float vA; varying vec3 vW;
        ${ATMOS_PARS}
        void main() {
          float a = exp(-dot(vQ, vQ) * 2.6) * vA;
          if (a < 0.01) discard;
          gl_FragColor = vec4(mix(vec3(0.92, 0.97, 1.04), fogTint(normalize(vW - cameraPosition)) * 1.5, uWhite * 0.35), a);
        }`,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 12;
  }

  update(dt: number, cam: THREE.Vector3, amount: number): void {
    const w = U.uWind.value;
    const fall = -2.1;
    const d = this.u.uDrift.value;
    d.x += w.x * 1.1 * dt;
    d.y += fall * dt;
    d.z += w.z * 1.1 * dt;
    // Relative motion over a short shutter gives speed streaks for free.
    const inv = dt > 0 ? 1 / dt : 0;
    const vx = (cam.x - this.prev.x) * inv;
    const vy = (cam.y - this.prev.y) * inv;
    const vz = (cam.z - this.prev.z) * inv;
    this.prev.copy(cam);
    const cut = Math.hypot(vx, vy, vz) > 90 ? 0 : 1;
    const sh = 0.019;
    const s = this.u.uStreak.value;
    const q = 0.25;
    s.x += ((w.x - vx * cut) * sh - s.x) * q;
    s.y += ((fall - vy * cut) * sh - s.y) * q;
    s.z += ((w.z - vz * cut) * sh - s.z) * q;
    this.u.uAmount.value = amount;
  }

  setDensity(k: number): void {
    this.geo.instanceCount = Math.max(1, Math.round(this.max * k));
  }

  dispose(): void {
    this.geo.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** The groove a board leaves: narrow and deep in a carve, wide and scraped in a skid. */
export class Trail {
  readonly mesh: THREE.Mesh;
  private readonly N = 520;
  private readonly pos: Float32Array;
  private readonly dat: Float32Array;
  private readonly geo = new THREE.BufferGeometry();
  private head = 0;
  private readonly last = new THREE.Vector3(1e9, 0, 0);
  private gap = true;

  constructor(private readonly t: Terrain) {
    const n = this.N;
    this.pos = new Float32Array(n * 4 * 3);
    this.dat = new Float32Array(n * 4 * 4);
    const idx: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = i * 4;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    // across, alpha, skid, lateral light term
    this.geo.setAttribute('dat', new THREE.BufferAttribute(this.dat, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      uniforms: U,
      transparent: true,
      depthWrite: false,
      // Multiplies whatever light is already on the snow, so grooves sit right in sun, shade and tunnels.
      blending: THREE.CustomBlending,
      blendSrc: THREE.ZeroFactor,
      blendDst: THREE.SrcColorFactor,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
      side: THREE.DoubleSide,
      vertexShader: 'attribute vec4 dat; varying vec4 vD; varying vec3 vW; void main() { vD = dat; vW = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        varying vec4 vD; varying vec3 vW; uniform sampler2D uNoiseTex;
        ${ATMOS_PARS}
        void main() {
          float u = vD.x;
          float n = texture2D(uNoiseTex, vW.xz * 0.7).b;
          float au = abs(u) + (n - 0.5) * 0.28 * (0.4 + vD.z);
          float groove = 1.0 - smoothstep(0.45, 0.78, au);
          float lip = smoothstep(0.55, 0.78, au) * (1.0 - smoothstep(0.8, 1.0, au));
          // Walls facing the light brighten, walls facing away go blue.
          float slope = u * vD.w;
          float lit = clamp(0.5 + slope * 1.5, 0.0, 1.0);
          vec3 col = mix(vec3(0.50, 0.58, 0.68), vec3(0.90, 0.93, 0.96), lit * 0.75 + n * 0.25);
          col = mix(col, vec3(1.13, 1.12, 1.10), lip * 0.9);
          float a = (groove * mix(0.95, 0.6, vD.z) + lip * 0.7) * vD.y * (1.0 - smoothstep(60.0, 150.0, length(vW - cameraPosition)));
          gl_FragColor = vec4(mix(vec3(1.0), col, clamp(a, 0.0, 1.0) * (1.0 - fogAmount(vW))), 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  update(r: Rider, x: number, z: number, vx: number, vz: number): void {
    const on = r.grounded && !r.rail && !r.crashed && r.speed > 0.8;
    if (!on) {
      this.gap = true;
      return;
    }
    const d = Math.hypot(x - this.last.x, z - this.last.z);
    if (d < 0.42) return;
    const l = Math.hypot(vx, vz) || 1;
    const rx = -vz / l;
    const rz = vx / l;
    const skid = clamp01(r.skid);
    const w = lerp(0.13 + Math.abs(r.edge) * 0.05, 0.62, skid) + r.surface.powder * 0.09;
    const alpha = lerp(1, 0.35, r.surface.ice);
    const light = rx * U.uSunDir.value.x + rz * U.uSunDir.value.z;
    const prev = (this.head + this.N - 1) % this.N;
    const i = this.head;
    this.head = (this.head + 1) % this.N;
    const o = i * 12;
    const q = i * 16;
    const edge = (k: number, sd: number): void => {
      const px = x + rx * w * sd;
      const pz = z + rz * w * sd;
      this.pos[o + k * 3] = px;
      this.pos[o + k * 3 + 1] = this.t.height(px, pz) + 0.035;
      this.pos[o + k * 3 + 2] = pz;
      this.dat.set([sd, alpha, skid, light], q + k * 4);
    };
    edge(2, -1);
    edge(3, 1);
    if (this.gap || d > 6) {
      this.pos.copyWithin(o, o + 6, o + 12);
      this.dat.copyWithin(q, q + 8, q + 16);
    } else {
      this.pos.copyWithin(o, prev * 12 + 6, prev * 12 + 12);
      this.dat.copyWithin(q, prev * 16 + 8, prev * 16 + 16);
    }
    this.gap = false;
    this.last.set(x, 0, z);
    this.geo.getAttribute('position').needsUpdate = true;
    this.geo.getAttribute('dat').needsUpdate = true;
  }

  clear(): void {
    this.pos.fill(0);
    this.dat.fill(0);
    this.gap = true;
    this.geo.getAttribute('position').needsUpdate = true;
    this.geo.getAttribute('dat').needsUpdate = true;
  }

  dispose(): void {
    this.geo.dispose();
  }
}

/** Emits spray from the simulation state so what you see is what the edge is doing. */
export class RideFx {
  private debt = 0;
  private haze = 0;
  private cloud = 0;
  private ventDebt = 0;

  constructor(
    private readonly spray: Billboards,
    private readonly dust: Billboards,
    private readonly terrain: Terrain,
  ) {}

  ride(r: Rider, p: THREE.Vector3, yaw: number, dt: number, density: number, port: THREE.Vector3): void {
    const fx = Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = -fz;
    const rz = fx;
    if (r.rail) {
      // Steel throws sparks, wood throws splinters of ice.
      const hot = r.rail.kind !== 'log';
      const n = Math.min(5, Math.round((hot ? 3.4 : 1.6) * density));
      for (let i = 0; i < n; i++) {
        this.spray.emit(
          p.x + (rnd() - 0.5) * 0.2, p.y + 0.02, p.z + (rnd() - 0.5) * 0.2,
          r.v.x * (0.35 + rnd() * 0.4) + (rnd() - 0.5) * 4, r.v.y * 0.4 + rnd() * 2.6, r.v.z * (0.35 + rnd() * 0.4) + (rnd() - 0.5) * 4,
          hot ? 0.018 + rnd() * 0.03 : 0.03 + rnd() * 0.09, 0.2 + rnd() * 0.35, 1, hot ? 5 : 1, hot ? 2.3 : 1, hot ? 0.7 : 1,
        );
      }
    } else if (r.grounded || r.crashed) {
      const soft = 0.35 + r.surface.powder * 1.1 - r.surface.ice * 0.4;
      const carve = Math.abs(r.edge) * clamp01(r.speed / 16) * 0.5;
      const k = clamp01(r.skid * 1.15 + carve + (r.crashed ? 0.9 : 0)) * clamp01((r.speed - 2) / 14);
      this.debt += k * soft * 1900 * density * dt;
      const side = r.crashed ? 0 : -Math.sign(r.edge || 1);
      const n = Math.min(70, Math.floor(this.debt));
      this.debt -= n;
      for (let i = 0; i < n; i++) {
        const along = (rnd() - 0.5) * 1.35;
        const thr = (1.8 + rnd() * rnd() * 7.5) * (0.45 + k);
        const out = side * (0.4 + rnd() * 0.9) * thr + (r.crashed ? (rnd() - 0.5) * 7 : 0);
        const x = p.x + fx * along + rx * -side * -0.14;
        const z = p.z + fz * along + rz * -side * -0.14;
        this.spray.emit(
          x, p.y + 0.05, z,
          r.v.x * (0.5 + rnd() * 0.35) + rx * out, r.v.y * 0.6 + thr * (0.5 + rnd() * 0.9), r.v.z * (0.5 + rnd() * 0.35) + rz * out,
          0.03 + rnd() * rnd() * rnd() * 0.34, 0.35 + rnd() * 0.7, 0.5 + rnd() * 0.45,
        );
      }
      // Rolling powder haze hangs in the wake.
      this.haze += (k * 0.8 + r.surface.powder * 0.35) * clamp01((r.speed - 5) / 18) * soft * 120 * density * dt;
      while (this.haze > 1) {
        this.haze -= 1;
        this.dust.emit(
          p.x - fx * 0.6 + (rnd() - 0.5) * 0.9, p.y + 0.12, p.z - fz * 0.6 + (rnd() - 0.5) * 0.9,
          r.v.x * 0.42 + rx * side * rnd() * 2.4, r.v.y * 0.4 + 0.5 + rnd() * 1.4, r.v.z * 0.42 + rz * side * rnd() * 2.4,
          0.3 + rnd() * 0.5, 0.7 + rnd() * 0.9, 0.12 + rnd() * 0.16,
        );
      }
    }
    if (r.boosting) {
      for (let i = 0; i < 3; i++) {
        if (rnd() > density) continue;
        this.dust.emit(
          port.x + (rnd() - 0.5) * 0.16, port.y + (rnd() - 0.5) * 0.1, port.z + (rnd() - 0.5) * 0.16,
          r.v.x * 0.72 - fx * 3, r.v.y * 0.7 + 0.4, r.v.z * 0.72 - fz * 3, 0.08 + rnd() * 0.12, 0.28 + rnd() * 0.34, 0.5, 2.6, 1.25, 0.5,
        );
      }
    }
  }

  burst(p: THREE.Vector3, v: { x: number; y: number; z: number }, power: number, density: number): void {
    const n = Math.round(26 * power * density) + 6;
    for (let i = 0; i < n; i++) {
      const a = rnd() * 6.28;
      const s = (1.2 + rnd() * 3.6) * (0.5 + power * 0.6);
      this.spray.emit(p.x, p.y + 0.08, p.z, v.x * 0.6 + Math.cos(a) * s, 0.6 + rnd() * 2.6 * power + v.y * 0.4, v.z * 0.6 + Math.sin(a) * s, 0.06 + rnd() * 0.3, 0.45 + rnd() * 0.8, 0.7);
      if (i % 3 === 0) {
        this.dust.emit(p.x + Math.cos(a) * 0.4, p.y + 0.15, p.z + Math.sin(a) * 0.4, v.x * 0.5 + Math.cos(a) * s * 0.7, 0.6 + rnd() * 1.2, v.z * 0.5 + Math.sin(a) * s * 0.7, 0.4 + rnd() * 0.7 * power, 0.9 + rnd() * 0.9, 0.24);
      }
    }
  }

  steam(ports: readonly THREE.Vector3[], cam: THREE.Vector3, dt: number): void {
    this.ventDebt += dt * 9;
    if (this.ventDebt < 1) return;
    this.ventDebt = 0;
    for (const p of ports) {
      if (p.distanceToSquared(cam) > 200 ** 2) continue;
      this.dust.emit(p.x + (rnd() - 0.5) * 0.5, p.y, p.z + (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.6, 3 + rnd() * 2, (rnd() - 0.5) * 0.6, 0.8 + rnd() * 0.6, 2.4 + rnd() * 1.6, 0.34, 1.12, 1.02, 0.94);
    }
  }

  /** The avalanche front as stacked rolling cloud across the full canyon width. */
  avalanche(a: AvalancheState, cloud: Billboards, dt: number, density: number): void {
    if (a.phase !== 'active' && a.phase !== 'warn') return;
    const e = a.edge;
    if (!e) return;
    const strength = a.phase === 'warn' ? 0.35 : 1;
    this.cloud += dt * 95 * strength * (0.4 + density * 0.6);
    while (this.cloud > 1) {
      this.cloud -= 1;
      const back = rnd() ** 2 * 46;
      const s = a.front - back;
      if (s < 4) continue;
      const w = e.at(s).w;
      const lat = (rnd() * 2 - 1) * (w + 9);
      const o = e.offset(s, lat);
      const y = this.terrain.gridHeight(o.x, o.z);
      const f = e.at(s);
      const lead = back < 7 ? 1 : 0;
      const sz = 2.4 + rnd() * 4.2 + back * 0.14;
      const up = back * 0.24 * rnd() + (lead ? 0.4 : 1.4);
      cloud.emit(o.x, y + up + sz * 0.3, o.z, f.tx * (lead ? 22 : 12), 1.5 + rnd() * 5, f.tz * (lead ? 22 : 12), sz, 1.3 + rnd() * 1.5, 0.62 * strength, 0.98, 1, 1.03);
    }
  }
}
