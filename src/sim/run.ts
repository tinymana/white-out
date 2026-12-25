import type { RouteId } from '../data/mountain';
import type { GearStats } from '../data/equipment';
import { POINTS, type DareDef } from '../data/tricks';
import { clamp, clamp01, smoothstep } from './math';
import type { Checkpoint, World } from './obstacles';
import { Rider, type RideInput, type RiderEvent } from './rider';
import type { EdgeHit, RouteEdge } from './routes';
import { TrickBook, type Scored } from './tricks';
import { Weather, type WeatherPlan } from './weather';

export interface RunConfig {
  mode: 'contract' | 'free';
  route: RouteId;
  gear: GearStats;
  weather: WeatherPlan;
  landingAssist: boolean;
  cargo: { name: string; kg: number; fragility: number } | null;
  /** Seconds allowed, or 0 for no deadline. */
  deadline: number;
  dare?: DareDef | null;
}

export type RunEvent =
  | RiderEvent
  | { type: 'checkpoint'; cp: Checkpoint }
  | { type: 'edge'; edge: RouteEdge; from: string | null }
  | { type: 'fork'; left: RouteEdge; right: RouteEdge; distance: number }
  | { type: 'avalanche'; phase: 'warn' | 'release' | 'clear' | 'caught' }
  | { type: 'whiteout'; phase: 'incoming' | 'hit' | 'clear' }
  | { type: 'cargo'; lost: number; left: number }
  | { type: 'exposure'; level: 50 | 80 | 100 }
  | { type: 'warmth' }
  | { type: 'scored'; trick: Scored }
  | { type: 'banked'; points: number; links: number }
  | { type: 'busted'; lost: number }
  | { type: 'dare'; dare: DareDef }
  | { type: 'finish' }
  | { type: 'collapse' };

export type AvalanchePhase = 'none' | 'warn' | 'active' | 'done';

export interface AvalancheState {
  phase: AvalanchePhase;
  /** Leading edge as arc length along the canyon. */
  front: number;
  t: number;
  edge: RouteEdge | null;
  /** Metres between the rider and the front. */
  gap: number;
}

export interface RunResult {
  time: number;
  integrity: number;
  condition: number;
  exposure: number;
  crashes: number;
  resets: number;
  style: number;
  bestCombo: number;
  bestTrick: { name: string; points: number } | null;
  /** Id of the dare, if it was met. */
  dare: string | null;
  topSpeed: number;
  distance: number;
  route: RouteId;
  delivered: boolean;
  /** Late seconds, 0 if on time or untimed. */
  late: number;
}

/** One descent: rider plus everything the mountain does to them. Renderer-free. */
export class Run {
  readonly rider: Rider;
  readonly weather: Weather;
  readonly events: RunEvent[] = [];

  time = 0;
  started = false;
  finished = false;
  failed = false;

  integrity = 100;
  condition = 100;
  exposure = 0;
  crashes = 0;
  resets = 0;
  readonly tricks: TrickBook;
  topSpeed = 0;
  distance = 0;

  hit: EdgeHit | null = null;
  edgeId = 'start-hall';
  readonly visited: string[] = [];
  checkpoint: Checkpoint;
  readonly passed = new Set<number>();
  remaining = 0;
  /** Compass bearing to the line 60 m ahead on the planned route. */
  guideYaw = 0;
  offRoute = 0;
  readonly avalanche: AvalancheState = { phase: 'none', front: 0, t: 0, edge: null, gap: 999 };

  private forkSeen = '';
  private whiteState: 'none' | 'incoming' | 'hit' = 'none';
  private exposureLevel = 0;
  private readonly plan: readonly string[];
  private navT = 0;

  constructor(
    readonly world: World,
    readonly config: RunConfig,
  ) {
    const gear = { ...config.gear, weight: config.gear.weight + (config.cargo?.kg ?? 0) };
    this.rider = new Rider(world, gear, config.landingAssist);
    this.tricks = new TrickBook(config.dare ?? null);
    this.weather = new Weather(config.weather);
    this.weather.update(0, 1);
    this.plan = world.graph.def.routes[config.route].edges;
    this.checkpoint = {
      id: -1, edge: 'start-hall', s: 0, x: 0, y: 0, z: 0, yaw: 0, half: 8, name: 'Frostgate Upper Hatch',
    };
    const hall = world.graph.edge('start-hall');
    // Start on the move, just inside the door: the first carve should come within seconds.
    const back = 17;
    const o = hall.offset(hall.length - back, 0);
    Object.assign(this.checkpoint, { x: o.x, z: o.z, yaw: o.yaw, y: world.terrain.height(o.x, o.z), s: hall.length - back });
    this.rider.place(o.x, o.z, o.yaw, 7.5);
    this.navigate();
  }

  get routeRidden(): RouteId {
    const cls = (c: string): boolean => this.visited.some((id) => this.world.graph.edge(id).def.routeClass === c);
    return cls('dangerous') ? 'dangerous' : cls('standard') ? 'standard' : 'safe';
  }

  get deadlineLeft(): number {
    return this.config.deadline > 0 ? this.config.deadline - this.time : Infinity;
  }

  result(): RunResult {
    return {
      time: this.time, integrity: Math.round(this.integrity), condition: Math.round(this.condition), exposure: Math.round(this.exposure),
      crashes: this.crashes, resets: this.resets, style: this.tricks.total, bestCombo: this.tricks.bestCombo, bestTrick: this.tricks.best,
      dare: this.tricks.dareDone ? this.tricks.dare!.id : null, topSpeed: this.topSpeed,
      distance: this.distance, route: this.routeRidden, delivered: this.finished && !this.failed,
      late: this.config.deadline > 0 ? Math.max(0, this.time - this.config.deadline) : 0,
    };
  }

  step(dt: number, input: RideInput): void {
    if (this.finished || this.failed) {
      this.coast(dt);
      return;
    }
    const r = this.rider;
    if (!this.started && r.p.z < -2) this.started = true;
    if (this.started) this.time += dt;

    const onDanger = this.hit?.edge.def.routeClass === 'dangerous';
    this.weather.update(this.time, onDanger ? 0.75 : this.hit && this.hit.edge.def.trees > 0.8 ? 0.4 : 0.1);
    this.weatherEvents();

    const px = r.p.x;
    const pz = r.p.z;
    r.step(dt, input, this.weather.wind);
    this.distance += Math.hypot(r.p.x - px, r.p.z - pz);
    this.topSpeed = Math.max(this.topSpeed, r.speed);

    this.navT -= dt;
    if (this.navT <= 0) {
      this.navT = 0.05;
      this.navigate();
    }
    this.stepAvalanche(dt);
    this.absorbRiderEvents();
    this.stepTricks(dt);
    this.stepBody(dt);

    if (r.p.z < -(this.world.graph.node(this.world.graph.def.finish).d + 8) && !r.crashed) {
      this.finished = true;
      this.bank();
      this.events.push({ type: 'finish' });
    }
  }

  /** After the line the rider rolls into the bunker under gentle braking. */
  private coast(dt: number): void {
    const r = this.rider;
    if (r.crashed && this.failed) {
      r.step(dt, { steer: 0, tuck: 0, brake: 1, jump: false, boost: false, grab: false }, this.weather.wind);
      return;
    }
    const steer = clamp(-r.yaw * 2 - r.p.x * 0.05, -1, 1);
    r.step(dt, { steer, tuck: 0, brake: r.speed > 9 ? 0.5 : 0, jump: false, boost: false, grab: false }, this.weather.wind);
    r.events.length = 0;
  }

  private navigate(): void {
    const { terrain, graph } = this.world;
    const r = this.rider;
    const hit = terrain.locate(r.p.x, r.p.z, this.edgeId);
    if (!hit) return;
    this.hit = hit;
    if (hit.edge.id !== this.edgeId && hit.out < 8) {
      const from = this.edgeId;
      this.edgeId = hit.edge.id;
      if (!hit.edge.hall) this.events.push({ type: 'edge', edge: hit.edge, from });
    }
    if (!hit.edge.hall && hit.out < 12 && hit.s > 70 && !this.visited.includes(hit.edge.id)) this.visited.push(hit.edge.id);
    this.offRoute = hit.out;

    const s = hit.edge.hall ? 0 : hit.s;
    const e = hit.edge.hall && hit.edge.id === 'start-hall' ? graph.edge('gate-run') : hit.edge;
    if (!e.hall) this.remaining = graph.distanceToFinish(e.id, s, this.plan);

    // Guide point 60 m on, following the planned route through forks.
    let q = s + 60;
    let g: RouteEdge = e;
    if (!e.hall) {
      while (q > g.length) {
        const opts = graph.next(g.id);
        const next = opts.find((o) => this.plan.includes(o.id)) ?? opts[0];
        if (!next) {
          q = g.length;
          break;
        }
        q -= g.length;
        g = next;
      }
      const o = g.offset(q, 0);
      this.guideYaw = Math.atan2(o.x - r.p.x, -(o.z - r.p.z));

      const opts = graph.next(e.id);
      const dist = e.length - hit.s;
      if (opts.length > 1 && dist < 170 && this.forkSeen !== e.id) {
        this.forkSeen = e.id;
        const bear = (o2: RouteEdge): number => o2.offset(90, 0).x;
        const [left, right] = [...opts].sort((a, b) => bear(a) - bear(b));
        this.events.push({ type: 'fork', left, right, distance: dist });
      }
    } else this.guideYaw = 0;

    for (const cp of this.world.checkpoints) {
      if (cp.edge !== hit.edge.id || this.passed.has(cp.id)) continue;
      if (hit.s >= cp.s && hit.s < cp.s + 60 && hit.out < 14) {
        this.passed.add(cp.id);
        this.checkpoint = cp;
        this.events.push({ type: 'checkpoint', cp });
        // Relay beacons run hot; passing one takes the edge off the cold.
        this.exposure = Math.max(0, this.exposure - 4);
      }
    }
  }

  private weatherEvents(): void {
    const w = this.weather;
    if (this.whiteState === 'none' && w.incoming > 0 && w.incoming < 6) {
      this.whiteState = 'incoming';
      this.events.push({ type: 'whiteout', phase: 'incoming' });
    } else if (this.whiteState !== 'hit' && w.whiteout > 0.3) {
      this.whiteState = 'hit';
      this.events.push({ type: 'whiteout', phase: 'hit' });
    } else if (this.whiteState === 'hit' && w.whiteout < 0.12) {
      this.whiteState = 'none';
      this.events.push({ type: 'whiteout', phase: 'clear' });
    }
  }

  private stepAvalanche(dt: number): void {
    const a = this.avalanche;
    const hit = this.hit;
    if (a.phase === 'none') {
      const av = hit?.edge.def.avalanche;
      if (hit && av && hit.s > av.trigger * hit.edge.length && hit.s < av.end * hit.edge.length * 0.6) {
        a.phase = 'warn';
        a.edge = hit.edge;
        a.t = 0;
        a.front = hit.s - 150;
        this.events.push({ type: 'avalanche', phase: 'warn' });
      }
      return;
    }
    if (a.phase === 'done' || !a.edge) return;
    const def = a.edge.def.avalanche!;
    a.t += dt;
    const onEdge = hit?.edge === a.edge;
    const s = onEdge ? hit!.s : a.edge.length + 60;
    a.gap = s - a.front;
    if (a.phase === 'warn') {
      a.front = Math.max(a.front, s - 150);
      if (a.t > 2.8) {
        a.phase = 'active';
        a.t = 0;
        this.events.push({ type: 'avalanche', phase: 'release' });
      }
      return;
    }
    // Rides a little faster when far behind so it stays a presence, never faster than a committed rider.
    const speed = clamp(def.speed + (a.gap - 60) * 0.1, def.speed - 6, def.speed + 10) * smoothstep(0, 1.6, a.t);
    a.front += speed * dt;
    a.gap = s - a.front;
    if (a.front > def.end * a.edge.length || !onEdge) {
      a.phase = 'done';
      this.events.push({ type: 'avalanche', phase: 'clear' });
      return;
    }
    if (a.gap < 3) {
      a.phase = 'done';
      this.events.push({ type: 'avalanche', phase: 'caught' });
      if (!this.rider.crashed) this.rider.crash('avalanche', 20);
      this.exposure = Math.min(100, this.exposure + 16);
      this.time += 4;
    }
  }

  private bank(): void {
    const b = this.tricks.bank();
    if (b) this.events.push({ type: 'banked', ...b });
    this.dareCheck();
  }

  private dareCheck(): void {
    if (this.tricks.checkDare()) this.events.push({ type: 'dare', dare: this.tricks.dare! });
  }

  private stepTricks(dt: number): void {
    const r = this.rider;
    const holding = !r.grounded || !!r.rail || !!r.press;
    const b = this.tricks.step(dt, holding, r.carve > 0.34 && r.skid < 0.5);
    if (b) {
      this.events.push({ type: 'banked', ...b });
      this.dareCheck();
    }
  }

  private absorbRiderEvents(): void {
    const r = this.rider;
    for (const e of r.events) {
      if (e.type === 'crash') {
        this.crashes++;
        this.hurtCargo(4 + e.severity * 0.95);
        this.condition = Math.max(0, this.condition - (3 + e.severity * 0.7));
        this.exposure = Math.min(100, this.exposure + 4);
        const lost = this.tricks.bust();
        if (lost > 0) this.events.push({ type: 'busted', lost });
      } else if (e.type === 'hit') {
        this.hurtCargo(e.impact * 0.55);
      } else if (e.type === 'land') {
        if (e.impact > 6.5) this.hurtCargo((e.impact - 6.5) ** 1.25 * 0.75);
        if (e.trick) {
          this.events.push({ type: 'scored', trick: this.tricks.landed(e.trick, e.grade) });
          this.dareCheck();
        }
      } else if (e.type === 'railOff') {
        this.tricks.grindMetres += e.metres;
        this.events.push({ type: 'scored', trick: this.tricks.add(e.name, e.points, 'rail') });
        this.dareCheck();
      } else if (e.type === 'press') {
        this.events.push({ type: 'scored', trick: this.tricks.add(e.name, e.points, 'press') });
        this.dareCheck();
      } else if (e.type === 'close') {
        this.events.push({ type: 'scored', trick: this.tricks.add('Close call', POINTS.closeCall, 'close') });
      }
      this.events.push(e);
    }
    r.events.length = 0;
  }

  private hurtCargo(raw: number): void {
    if (!this.config.cargo || this.integrity <= 0) return;
    const lost = raw * (0.3 + this.config.cargo.fragility * 0.9) * this.config.gear.cargoShock;
    if (lost < 0.4) return;
    this.integrity = Math.max(0, this.integrity - lost);
    this.events.push({ type: 'cargo', lost, left: this.integrity });
  }

  private stepBody(dt: number): void {
    if (!this.started) return;
    const r = this.rider;
    const w = this.weather;
    const cold = clamp01((-w.tempC - 20) / 32);
    let rate = 0.12 + cold * 0.2 + w.whiteout * 0.3 + smoothstep(12, 34, r.speed) * 0.08;
    rate *= 1 - this.config.gear.insulation;
    // A live cell runs the suit heater. Spend it all on boost and the cold gets in.
    if (r.battery < 12) rate += 0.55;
    let warm = false;
    for (const p of this.world.props) {
      if (p.kind === 'vent' && Math.hypot(p.x - r.p.x, p.z - r.p.z) < 13) warm = true;
    }
    if (warm) {
      if (this.exposure > 3) this.events.push({ type: 'warmth' });
      rate = -9;
    }
    this.exposure = clamp(this.exposure + rate * dt, 0, 100);
    const lvl = this.exposure >= 100 ? 100 : this.exposure >= 80 ? 80 : this.exposure >= 50 ? 50 : 0;
    if (lvl > this.exposureLevel) this.events.push({ type: 'exposure', level: lvl as 50 | 80 | 100 });
    this.exposureLevel = lvl;
    if (this.exposure >= 100) this.condition = Math.max(0, this.condition - 1.8 * dt);
    if (this.condition <= 0 && !this.failed) {
      this.failed = true;
      this.events.push({ type: 'collapse' });
      if (!r.crashed) r.crash('landing', 6);
    }
  }

  /** Player-requested return to the last relay beacon. Costs time, never the run. */
  resetToCheckpoint(): void {
    if (this.finished || this.failed) return;
    const c = this.checkpoint;
    this.resets++;
    this.tricks.bust();
    if (this.started) this.time += 5;
    this.rider.place(c.x, c.z, c.yaw, 7.5);
    this.rider.grace = 1.5;
    this.edgeId = c.edge;
    if (this.avalanche.phase === 'active' || this.avalanche.phase === 'warn') {
      this.avalanche.phase = 'done';
      this.events.push({ type: 'avalanche', phase: 'clear' });
    }
    this.navigate();
    this.events.push({ type: 'recover', relocated: true });
  }
}
