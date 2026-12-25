import * as THREE from 'three';
import { clamp01, damp, lerp, wrapAngle } from '../sim/math';
import type { World } from '../sim/obstacles';
import type { Run } from '../sim/run';
import { initAtmosTextures, U } from './atmos';
import { ChaseCamera } from './camera';
import { Billboards, RideFx, Snowfall, Trail } from './effects';
import { Pipeline, type QualitySettings } from './pipeline';
import { RiderModel } from './riderModel';
import { makeMarkers, makeTrickGlow, Scatter } from './scatter';
import { makeSky, makeValleyCity } from './sky';
import { makeSnowMaterial } from './snow';
import { buildKickers, buildStructures, type Structures } from './structures';
import { makeFarRange, TerrainMesh } from './terrainMesh';
import { makePuffTexture } from './textures';

export type QualityName = 'low' | 'medium' | 'high' | 'ultra';

export interface ViewQuality extends QualitySettings {
  dprCap: number;
  particles: number;
  treeRange: number;
  lod: number;
  detail: boolean;
  snowflakes: number;
}

export const QUALITY: Record<QualityName, ViewQuality> = {
  low: { scale: 0.75, dprCap: 1, msaa: 0, bloom: false, shadows: 0, particles: 0.35, treeRange: 380, lod: 0.6, detail: false, snowflakes: 0.35 },
  medium: { scale: 1, dprCap: 1.25, msaa: 2, bloom: true, shadows: 1024, particles: 0.65, treeRange: 650, lod: 0.8, detail: true, snowflakes: 0.6 },
  high: { scale: 1, dprCap: 1.5, msaa: 4, bloom: true, shadows: 2048, particles: 1, treeRange: 1000, lod: 1, detail: true, snowflakes: 1 },
  ultra: { scale: 1, dprCap: 2, msaa: 4, bloom: true, shadows: 4096, particles: 1.3, treeRange: 1500, lod: 1.35, detail: true, snowflakes: 1.4 },
};

/** Effect overrides that players control separately from the preset. */
export interface ViewOptions {
  quality: QualityName;
  resolution: number;
  shadows: boolean;
  particles: number;
  bloom: boolean;
  adaptive: boolean;
  reducedMotion: boolean;
}

export class View {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly chase: ChaseCamera;
  readonly pipe: Pipeline;
  readonly rider: RiderModel;
  private readonly terrain: TerrainMesh;
  private readonly scatter: Scatter;
  private readonly structures: Structures;
  private readonly sun = new THREE.DirectionalLight(0xffefdc, 3);
  private readonly hemi = new THREE.HemisphereLight(0x9db9d6, 0x7f93a8, 0.75);
  private readonly points: THREE.PointLight[] = [];
  private readonly spray: Billboards;
  private readonly dust: Billboards;
  private readonly cloud: Billboards;
  private readonly snow: Snowfall;
  private readonly trail: Trail;
  private readonly fx: RideFx;
  private q: ViewQuality = QUALITY.high;
  opts: ViewOptions = { quality: 'high', resolution: 1, shadows: true, particles: 1, bloom: true, adaptive: true, reducedMotion: false };
  /** Adaptive resolution factor, 0.55..1. */
  dyn = 1;
  private slow = 0;
  private quick = 0;
  private time = 0;
  private readonly p = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private readonly prev = new THREE.Vector3();
  private prevYaw = 0;
  private lampT = 0;
  private sunVis = 1;
  private frost = 0;
  private hurt = 0;
  private readonly snowMats: THREE.MeshStandardMaterial[];

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly world: World,
    opts: ViewOptions,
  ) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    this.renderer = renderer;
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.info.autoReset = false;
    initAtmosTextures(Math.min(8, renderer.capabilities.getMaxAnisotropy()));
    this.opts = { ...opts };
    this.q = QUALITY[opts.quality];
    this.pipe = new Pipeline(renderer, this.q);

    const sky = makeSky();
    this.scene.add(sky);
    this.bakeEnvironment();

    const near = makeSnowMaterial(this.q.detail);
    const far = makeSnowMaterial(false);
    this.snowMats = [near, far];
    this.terrain = new TerrainMesh(world.terrain, near);
    this.scene.add(this.terrain.group, makeFarRange(world.terrain, far), makeValleyCity());
    this.scatter = new Scatter(world);
    this.scene.add(this.scatter.group);
    this.structures = buildStructures(world);
    this.scene.add(this.structures.group, makeMarkers(world.markers), makeTrickGlow(world), buildKickers(world.terrain, near));

    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -44;
    sc.right = sc.top = 44;
    sc.near = 10;
    sc.far = 260;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.06;
    this.scene.add(this.sun, this.sun.target, this.hemi);
    for (let i = 0; i < 4; i++) {
      const l = new THREE.PointLight(0xff9d45, 0, 46, 1.9);
      this.points.push(l);
      this.scene.add(l);
    }

    this.rider = new RiderModel(opts.quality === 'low' ? 'low' : 'high');
    this.scene.add(this.rider.root);

    const puff = makePuffTexture();
    this.spray = new Billboards(1500, puff, { drag: 0.9, gravity: 8.5, grow: 0.5, soft: 1.6, wind: 0.5 });
    this.dust = new Billboards(420, puff, { drag: 1.5, gravity: 0.35, grow: 2.6, soft: 3.4, wind: 0.7 });
    this.cloud = new Billboards(460, puff, { drag: 0.7, gravity: 0.5, grow: 0.8, soft: 9, wind: 0.2 });
    this.snow = new Snowfall(4200);
    this.trail = new Trail(world.terrain);
    this.fx = new RideFx(this.spray, this.dust, world.terrain);
    this.scene.add(this.trail.mesh, this.spray.mesh, this.dust.mesh, this.cloud.mesh, this.snow.mesh);
    this.chase = new ChaseCamera(world);
    this.applyOptions(opts);
  }

  /** Image-based ambient from the same sky the player sees. */
  private bakeEnvironment(): void {
    const s = new THREE.Scene();
    s.add(makeSky());
    const floor = new THREE.Mesh(new THREE.CircleGeometry(40, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.36, 0.42, 0.5) }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -6;
    s.add(floor);
    const g = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = g.fromScene(s, 0, 0.1, 100).texture;
    this.scene.environmentIntensity = 1;
    g.dispose();
  }

  applyOptions(o: ViewOptions): void {
    this.opts = { ...o };
    const q = (this.q = QUALITY[o.quality]);
    const useShadow = o.shadows && q.shadows > 0;
    if (this.sun.castShadow !== useShadow || this.sun.shadow.mapSize.x !== q.shadows) {
      this.sun.castShadow = useShadow;
      if (useShadow) {
        this.sun.shadow.mapSize.set(q.shadows, q.shadows);
        this.sun.shadow.map?.dispose();
        this.sun.shadow.map = null;
      }
    }
    this.scatter.range = q.treeRange;
    this.scatter.nearRange = { low: 40, medium: 62, high: 95, ultra: 120 }[o.quality];
    this.terrain.lodScale = q.lod;
    this.snow.setDensity(Math.min(1, q.snowflakes * o.particles * 0.72));
    this.spray.limit = Math.round(1500 * Math.min(1, q.particles * o.particles));
    this.dyn = 1;
    this.resize();
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, this.q.dprCap);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.pipe.configure(w * dpr, h * dpr, { ...this.q, scale: this.q.scale * this.opts.resolution * this.dyn, bloom: this.q.bloom && this.opts.bloom });
  }

  /** Drops or restores internal resolution when frame time stays off target. */
  adapt(ms: number): void {
    // Ignore one-off stalls such as tab switches; only sustained load should cost resolution.
    if (!this.opts.adaptive || ms > 250) return;
    if (ms > 21) {
      this.slow += ms;
      this.quick = 0;
    } else {
      this.slow = Math.max(0, this.slow - ms * 0.6);
      this.quick = ms < 17.6 ? this.quick + ms : 0;
    }
    if (this.slow > 900 && this.dyn > 0.56) {
      this.dyn = Math.max(0.55, this.dyn - 0.1);
      this.slow = 0;
      this.resize();
    } else if (this.quick > 9000 && this.dyn < 1) {
      this.dyn = Math.min(1, this.dyn + 0.05);
      this.quick = 0;
      this.resize();
    }
  }

  /** Jump-cuts every smoothed value to a new run. */
  begin(run: Run): void {
    const r = run.rider;
    this.p.set(r.p.x, r.p.y, r.p.z);
    this.prev.copy(this.p);
    this.prevYaw = r.yaw;
    this.trail.clear();
    this.spray.clear();
    this.dust.clear();
    this.cloud.clear();
    this.chase.snap(this.p, r.yaw);
    this.terrain.settle(this.p.x, this.p.z);
    this.frost = 0;
    this.hurt = 0;
    for (const b of this.structures.beacons) for (const m of b.mats) m.emissive.set(0xff9a3a);
  }

  /** Records the pre-step transform so rendering can interpolate between physics ticks. */
  store(run: Run): void {
    const r = run.rider;
    this.prev.set(r.p.x, r.p.y, r.p.z);
    this.prevYaw = r.yaw;
  }

  cut(run: Run): void {
    const r = run.rider;
    this.p.set(r.p.x, r.p.y, r.p.z);
    this.prev.copy(this.p);
    this.prevYaw = r.yaw;
    this.chase.snap(this.p, r.yaw);
    this.trail.clear();
    this.terrain.settle(this.p.x, this.p.z);
  }

  burst(run: Run, power: number): void {
    this.fx.burst(this.p.set(run.rider.p.x, run.rider.p.y, run.rider.p.z), run.rider.v, power, this.density);
  }

  lightBeacon(cp: number): void {
    const b = this.structures.beacons.find((x) => x.cp === cp);
    if (b) for (const m of b.mats) m.emissive.set(0x29dfe6);
  }

  damage(k: number): void {
    this.hurt = Math.min(1, this.hurt + k);
  }

  private get density(): number {
    return this.q.particles * this.opts.particles;
  }

  update(run: Run, alpha: number, dt: number): void {
    this.time += dt;
    const r = run.rider;
    const t = this.world.terrain;
    this.p.set(lerp(this.prev.x, r.p.x, alpha), lerp(this.prev.y, r.p.y, alpha), lerp(this.prev.z, r.p.z, alpha));
    const yaw = this.prevYaw + wrapAngle(r.yaw - this.prevYaw) * alpha;

    // Weather to light.
    const w = run.weather;
    const white = w.whiteout;
    U.uTime.value = this.time;
    U.uWhite.value = white;
    U.uFogDensity.value = 1 / w.visibility;
    U.uWind.value.set(w.wind.x, 0, w.wind.z);
    const storm = w.plan.kind === 'storm' ? 1 : w.plan.kind === 'gusty' ? 0.5 : 0;
    U.uFogColor.value.setRGB(lerp(0.165, 0.46, white), lerp(0.235, 0.525, white), lerp(0.32, 0.59, white)).multiplyScalar(1 - storm * 0.12);
    U.uFogSun.value.setRGB(lerp(0.70, 0.58, white), lerp(0.69, 0.62, white), lerp(0.66, 0.66, white)).multiplyScalar(1 - storm * 0.3);
    const hallK = this.hall(this.p);
    const shade = lerp(0.62, 1, t.sunAt(this.p.x, this.p.z));
    U.uLight.value = (1 - hallK * 0.62) * shade;
    this.sun.intensity = 1.95 * (1 - storm * 0.3) * (1 - white * 0.82) * (1 - hallK);
    this.hemi.intensity = (0.3 + white * 0.9) * (1 - hallK * 0.86);
    this.scene.environmentIntensity = lerp(0.72, 1.3, white) * (1 - hallK * 0.84);

    const sv = t.sunAt(this.p.x, this.p.z);
    this.sunVis += (sv - this.sunVis) * damp(6, dt);
    this.rider.update(r, this.p, yaw, { time: this.time, dt, sunVis: this.sunVis });

    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    this.chase.update(r, this.p, dt, this.time, aspect);
    const cam = this.chase.cam;
    cam.getWorldDirection(this.fwd);

    this.sun.target.position.copy(this.p).addScaledVector(this.fwd, 24);
    // Snap the shadow frustum to its texels so edges do not crawl.
    const tx = 88 / Math.max(1, this.sun.shadow.mapSize.x);
    this.sun.target.position.set(Math.round(this.sun.target.position.x / tx) * tx, Math.round(this.sun.target.position.y / tx) * tx, Math.round(this.sun.target.position.z / tx) * tx);
    this.sun.position.copy(this.sun.target.position).addScaledVector(U.uSunDir.value, 130);
    this.sun.target.updateMatrixWorld();

    this.terrain.update(cam.position.x + this.fwd.x * 30, cam.position.z + this.fwd.z * 30, 3);
    this.scatter.update(cam.position, this.fwd);
    this.poolLamps(dt, r.boosting);

    this.trail.update(r, this.p.x, this.p.z, r.v.x, r.v.z);
    this.fx.ride(r, this.p, yaw, dt, this.density, this.rider.boostPort);
    this.fx.steam(this.structures.steamPorts, cam.position, dt);
    this.fx.avalanche(run.avalanche, this.cloud, dt, this.density);
    this.spray.update(dt, (x, z) => t.gridHeight(x, z));
    this.dust.update(dt);
    this.cloud.update(dt);
    const inside = 1 - hallK;
    this.snow.update(dt, cam.position, inside * lerp(w.plan.kind === 'calm' ? 0.42 : 0.72, 1, white));

    // Cold creeps in from the edge of the goggles.
    const fx = this.pipe.fx;
    const cold = clamp01((run.exposure - 45) / 55) * 0.85 + white * 0.12;
    this.frost += (cold - this.frost) * damp(1.2, dt);
    this.hurt = Math.max(0, this.hurt - dt * 1.5);
    fx.frost = this.frost;
    fx.damage = this.hurt;
    fx.time = this.time;
    const speedFx = this.opts.reducedMotion ? 0 : clamp01((r.speed - 17) / 22) + (r.boosting ? 0.35 : 0);
    fx.speed += (Math.min(1, speedFx) - fx.speed) * damp(4, dt);
    fx.exposure = lerp(0.77, 1.15, hallK);
  }

  /** 0 outside .. 1 deep inside a tunnel, for light adaptation. */
  private hall(p: THREE.Vector3): number {
    const g = this.world.graph;
    const f = g.node(g.def.finish).d;
    let k = Math.max(clamp01((p.z + 1) / 10), clamp01((-p.z - f - 1) / 12));
    for (const s of this.world.galleries) {
      const e = g.edge(s.edge);
      const a = e.at(s.s0);
      if (Math.abs(p.z - a.z) > 260) continue;
      const i = e.nearestIndex(p.x, p.z);
      const at = i * e.step;
      if (Math.hypot(p.x - e.x[i], p.z - e.z[i]) < s.half + 1) k = Math.max(k, clamp01(Math.min(at - s.s0, s.s1 - at) / 9) * 0.62);
    }
    return k;
  }

  private poolLamps(dt: number, boosting: boolean): void {
    this.lampT -= dt;
    if (this.lampT <= 0) {
      this.lampT = 0.12;
      const near = this.structures.lamps
        .map((l) => ({ l, d: l.p.distanceToSquared(this.p) - l.k * 3 }))
        .filter((a) => a.d < 90 ** 2)
        .sort((a, b) => a.d - b.d)
        .slice(0, this.points.length - 1);
      for (let i = 0; i < this.points.length - 1; i++) {
        const s = near[i];
        const pl = this.points[i];
        if (!s) {
          pl.intensity = 0;
          continue;
        }
        pl.position.copy(s.l.p);
        pl.color.set(s.l.color);
        pl.intensity = s.l.k * clamp01((90 - Math.sqrt(Math.max(0, s.d))) / 30);
      }
    }
    const b = this.points[this.points.length - 1];
    b.color.set(0xff7a22);
    b.position.copy(this.rider.boostPort);
    b.intensity += ((boosting ? 22 : 0) - b.intensity) * damp(16, dt);
  }

  render(): void {
    this.renderer.info.reset();
    this.pipe.render(this.scene, this.chase.cam);
  }

  /** Compiles shaders up front so the first descent does not hitch. */
  async warm(): Promise<void> {
    await this.renderer.compileAsync(this.scene, this.chase.cam).catch(() => undefined);
  }

  dispose(): void {
    this.terrain.dispose();
    this.scatter.dispose();
    this.spray.dispose();
    this.dust.dispose();
    this.cloud.dispose();
    this.snow.dispose();
    this.trail.dispose();
    this.pipe.dispose();
    for (const m of this.snowMats) m.dispose();
    this.renderer.dispose();
  }
}
