import { RIDE } from '../data/tuning';
import type { GearStats } from '../data/equipment';
import { clamp, clamp01, damp, dot, len, lerp, smoothstep, v3, wrapAngle, yawOf, type V3 } from './math';
import { POINTS, type GrabKind } from '../data/tricks';
import type { Collider, RailInst, SolidKind, World } from './obstacles';
import type { Surface } from './terrain';
import { readAir, type AirTrick, type LandGrade } from './tricks';

export interface RideInput {
  /** -1 left .. 1 right. */
  steer: number;
  tuck: number;
  brake: number;
  jump: boolean;
  boost: boolean;
  grab: boolean;
}

export const idleInput = (): RideInput => ({ steer: 0, tuck: 0, brake: 0, jump: false, boost: false, grab: false });

export type CrashCause = 'rock' | 'tree' | 'steel' | 'concrete' | 'landing' | 'wall' | 'avalanche';

export type RiderEvent =
  | { type: 'jump'; charge: number }
  | { type: 'land'; grade: LandGrade; impact: number; air: number; trick: AirTrick | null }
  | { type: 'railOn'; rail: RailInst }
  | { type: 'railOff'; name: string; points: number; metres: number }
  | { type: 'press'; name: string; points: number }
  | { type: 'close'; kind: SolidKind }
  | { type: 'crash'; cause: CrashCause; severity: number }
  | { type: 'hit'; kind: SolidKind; impact: number }
  | { type: 'recover'; relocated: boolean };

/**
 * Snowboard dynamics on a heightfield.
 *
 * The board steers by heading; edge grip then pulls the velocity round to follow
 * it. While grip can meet that demand the line is a clean carve and keeps its
 * speed. Ask for more than the surface can hold and the slip angle opens up into
 * a skid, which sprays snow and scrubs speed.
 */
export class Rider {
  readonly p: V3 = v3();
  readonly v: V3 = v3();
  yaw = 0;
  yawRate = 0;
  /** Smoothed edge angle, -1..1. */
  edge = 0;
  grounded = true;
  airTime = 0;
  /** Seconds since last ground contact, for late jump presses. */
  sinceGround = 0;
  charge = 0;
  tuck = 0;
  brake = 0;
  boosting = false;
  battery = 100;
  switchStance = false;

  spinRate = 0;
  spun = 0;
  flip = 0;
  flipRate = 0;
  /** Grabs made in this air, in order. */
  readonly grabs: { kind: GrabKind; t: number }[] = [];
  /** The grab being held right now. */
  grab: GrabKind | null = null;
  private switchTakeoff = false;
  /** Flips need a fresh press after take-off, so tucking into a jump never throws one. */
  private pitchFree = false;
  /** Direction the landing assist has committed to: 0 back to flat, +/-1 on to the next half turn. */
  private squareSpin: number | null = null;
  private squareFlip: number | null = null;
  /** How much turning the assist had left to do; small means the rider timed it. */
  private squareErr = 0;

  rail: RailInst | null = null;
  railS = 0;
  /** Board angle across the rail, radians. */
  railYaw = 0;
  private railStart = 0;
  private railPts = 0;
  private railLock: RailInst | null = null;
  private railLockT = 0;

  /** Board press on the snow: weight on the nose or the tail. */
  press: 'nose' | 'tail' | null = null;
  pressTime = 0;

  private closeTo: Collider | null = null;
  private closeT = 0;
  private closeSeen: Collider | null = null;

  /** Body up vector, smoothed for the renderer. */
  readonly up: V3 = v3(0, 1, 0);
  readonly n: V3 = v3(0, 1, 0);
  readonly surface: Surface = { ice: 0, powder: 0, out: 0 };

  speed = 0;
  slip = 0;
  /** 0 clean carve .. 1 full skid. */
  skid = 0;
  /** How hard the current clean carve is loaded, 0..1. */
  carve = 0;
  /** Smoothed vertical load in g for suspension and shake. */
  load = 1;
  wobble = 0;
  timeToLand = 0;

  crashed = false;
  crashT = 0;
  tumble = 0;
  grace = 0;

  readonly events: RiderEvent[] = [];
  private jumpHeld = false;
  private predictT = 0;
  private readonly landN: V3 = v3(0, 1, 0);
  private wallHit = 0;
  private readonly tmp: V3 = v3();
  private readonly f: V3 = v3();
  private readonly r: V3 = v3();

  constructor(
    private readonly world: World,
    public gear: GearStats,
    public landingAssist = true,
  ) {
    this.battery = gear.battery;
  }

  place(x: number, z: number, yaw: number, speed: number): void {
    const t = this.world.terrain;
    this.p.x = x;
    this.p.z = z;
    this.p.y = t.height(x, z);
    this.yaw = yaw;
    this.yawRate = 0;
    this.edge = 0;
    t.normal(x, z, this.n);
    this.frame();
    this.v.x = this.f.x * speed;
    this.v.y = this.f.y * speed;
    this.v.z = this.f.z * speed;
    Object.assign(this.up, this.n);
    this.grounded = true;
    this.airTime = 0;
    this.sinceGround = 0;
    this.flip = 0;
    this.flipRate = 0;
    this.spinRate = 0;
    this.spun = 0;
    this.grabs.length = 0;
    this.grab = null;
    this.rail = null;
    this.press = null;
    this.pressTime = 0;
    this.closeTo = null;
    this.crashed = false;
    this.crashT = 0;
    this.tumble = 0;
    this.wobble = 0;
    this.charge = 0;
    this.load = 1;
    this.wallHit = 0;
    this.speed = speed;
    t.surface(x, z, this.surface);
  }

  /** Board-forward and board-right axes on the current slope plane. */
  private frame(): void {
    const { f, r, n } = this;
    const sx = Math.sin(this.yaw);
    const sz = -Math.cos(this.yaw);
    const d = sx * n.x + sz * n.z;
    f.x = sx - n.x * d;
    f.y = -n.y * d;
    f.z = sz - n.z * d;
    const l = 1 / len(f);
    f.x *= l;
    f.y *= l;
    f.z *= l;
    r.x = f.y * n.z - f.z * n.y;
    r.y = f.z * n.x - f.x * n.z;
    r.z = f.x * n.y - f.y * n.x;
  }

  step(dt: number, inp: RideInput, wind: V3): void {
    const w = this.world.terrain;
    this.grace = Math.max(0, this.grace - dt);
    this.wobble = Math.max(0, this.wobble - dt * 1.4);
    if (this.crashed) {
      this.stepCrash(dt);
      return;
    }
    const steer = clamp(inp.steer, -1, 1);
    this.tuck += (inp.tuck - this.tuck) * damp(8, dt);
    this.brake += (inp.brake - this.brake) * damp(12, dt);
    this.edge += (steer - this.edge) * damp(RIDE.edgeRate - Math.min(3, this.speed * 0.07), dt);

    this.railLockT -= dt;
    if (this.rail) this.stepRail(dt, steer, inp);
    else if (this.grounded) this.stepGround(dt, steer, inp, wind);
    else this.stepAir(dt, steer, inp, wind);
    if (this.crashed) return;

    if (!this.rail) {
      this.collide();
      if (this.crashed) return;
      this.catchRail();
    }
    this.nearMiss(dt);
    if (!w.inside(this.p.x, this.p.z)) this.relocate(true);
    this.speed = len(this.v);
  }

  private stepGround(dt: number, steer: number, inp: RideInput, wind: V3): void {
    const { v, n, f, r, p } = this;
    const terrain = this.world.terrain;
    const g = this.gear;
    const G = RIDE.gravity;
    terrain.surface(p.x, p.z, this.surface);
    const { ice, powder, out } = this.surface;
    this.frame();

    let vf = dot(v, f);
    let vr = dot(v, r);
    const speed = Math.hypot(vf, vr);

    // Heading.
    const slipA = speed > 1.5 ? Math.atan2(vr, Math.abs(vf)) : 0;
    let cap = (g.turn * RIDE.turnBase) / (1 + speed / RIDE.turnSpeedFalloff);
    cap *= 1 - RIDE.turnTuckLoss * this.tuck;
    cap *= 1 + RIDE.turnBrakeGain * this.brake;
    cap *= lerp(1, 0.84, ice) * lerp(1, 0.9 + g.float * 0.12, powder);
    cap *= 1 - this.wobble * 0.45;
    // Loading a jump settles the board, so winding up a spin does not steer you off the line.
    cap *= 1 - 0.62 * this.charge;
    // Past a big slip angle more steering only spins the board, so ease it off.
    if (Math.sign(this.edge) === -Math.sign(slipA)) cap *= 1 - 0.85 * smoothstep(0.42, 0.95, Math.abs(slipA));
    // Turning past the traverse and back uphill is a stall, never a plan. Fade it out.
    if (Math.hypot(n.x, n.z) > 0.07) {
      const off = wrapAngle(this.yaw - yawOf(n.x, n.z));
      if (Math.sign(off) === Math.sign(this.edge)) cap *= 1 - 0.94 * smoothstep(1.35, 1.95, Math.abs(off));
    }
    const want = Math.sign(this.edge) * Math.abs(this.edge) ** 1.15 * cap;
    this.yawRate += (want - this.yawRate) * damp(RIDE.yawResponse, dt);
    this.yaw = wrapAngle(this.yaw + this.yawRate * dt);
    if (Math.abs(steer) < 0.12 && speed > 2) {
      const vy = yawOf(v.x, v.z);
      this.yaw = wrapAngle(this.yaw + wrapAngle(vy - this.yaw) * damp(3.2, dt));
      const slope = Math.hypot(n.x, n.z);
      if (slope > 0.05) {
        const fall = yawOf(n.x, n.z);
        this.yaw = wrapAngle(this.yaw + clamp(wrapAngle(fall - this.yaw), -0.6, 0.6) * damp(0.42 * slope * 3, dt));
      }
    }
    this.frame();
    vf = dot(v, f);
    vr = dot(v, r);

    // Forces along the board.
    const normalG = G * clamp(this.load, 0.4, 2.2) * n.y;
    let mu = lerp(RIDE.muPacked, RIDE.muIce, ice);
    mu += powder * RIDE.muPowder * (1 - g.float * 0.55) * (1 - 0.45 * smoothstep(7, 20, speed));
    mu += Math.abs(this.edge) * 0.012;
    if (out > 6) mu += 0.02;
    const k = lerp(RIDE.dragStand, RIDE.dragTuck, this.tuck) * g.drag;
    let af = -G * f.y - Math.sign(vf) * mu * normalG - k * speed * vf;
    this.boosting = inp.boost && this.battery > 0.5 && this.brake < 0.4;
    if (this.boosting) {
      this.battery = Math.max(0, this.battery - RIDE.boostDrain * dt);
      af += RIDE.boostAccel * (1 - smoothstep(RIDE.boostTop - 9, RIDE.boostTop, speed));
    }
    af -= g.weight * 0.012 * Math.sign(vf);
    // A standing shuffle so nobody is ever marooned on a flat.
    if (speed < 4.5 && this.brake < 0.3) af += 2.6 * (1 - speed / 4.5) * (inp.tuck > 0.2 ? 1.6 : 1);
    vf += af * dt;

    // Edge hold: remove sideways slip up to the grip limit.
    vr += (-G * r.y + (wind.x * r.x + wind.z * r.z) * 0.045) * dt;
    let grip = lerp(RIDE.gripPacked * g.grip, RIDE.gripPowder * (0.92 + g.float * 0.3), powder);
    grip = lerp(grip, RIDE.gripIce * g.iceGrip, ice) * G;
    grip *= 0.72 + 0.28 * Math.min(1, Math.abs(this.edge) * 1.6 + this.brake);
    grip *= 1 - this.wobble * 0.4;
    grip *= clamp(0.55 + this.load * 0.45, 0.6, 1.35);
    const hold = clamp(-vr, -grip * dt, grip * dt);
    vr += hold;

    if (this.brake > 0.02) {
      const b = lerp(lerp(RIDE.brakePacked, RIDE.brakePowder, powder), RIDE.brakeIce, ice) * G * this.brake * dt;
      const s = Math.hypot(vf, vr);
      if (s > 0.01) {
        const q = Math.max(0, s - b) / s;
        vf *= q;
        vr *= q;
      }
    }

    v.x = f.x * vf + r.x * vr;
    v.y = f.y * vf + r.y * vr;
    v.z = f.z * vf + r.z * vr;

    const slipAbs = speed > 2 ? Math.abs(Math.atan2(vr, Math.abs(vf))) : 0;
    this.slip = slipAbs;
    const skid = Math.max(smoothstep(RIDE.carveSlip, RIDE.skidSlip, slipAbs), this.brake * smoothstep(1, 6, speed));
    this.skid += (skid - this.skid) * damp(14, dt);
    const loadTurn = Math.min(1, (Math.abs(this.yawRate) * speed) / (RIDE.gripPacked * G));
    this.carve += (loadTurn * (1 - this.skid) - this.carve) * damp(10, dt);
    // Clean, loaded carves feed the kinetic cell; that is the reward for good lines.
    const regen = 1.1 + (this.carve > 0.32 && speed > 9 ? 9.5 * this.carve : 0);
    if (!this.boosting) this.battery = Math.min(g.battery, this.battery + regen * dt);

    // Press: hold grab on the snow to ride one end of the board. Links tricks together.
    if (inp.grab && speed > 4 && this.brake < 0.4 && this.wobble < 0.3) {
      this.press ??= inp.tuck > 0.5 ? 'nose' : 'tail';
      this.pressTime += dt;
    } else this.endPress();

    // Jump: hold to load the board, release to pop.
    if (inp.jump) {
      this.charge = Math.min(1, this.charge + dt / RIDE.chargeTime);
      this.jumpHeld = true;
    } else if (this.jumpHeld) {
      this.pop();
      return;
    }

    // Move and stay glued unless the terrain falls away faster than the legs can follow.
    p.x += v.x * dt;
    p.y += v.y * dt;
    p.z += v.z * dt;
    const h = terrain.height(p.x, p.z);
    const n2 = this.tmp;
    terrain.normal(p.x, p.z, n2);
    const vn = dot(v, n2);
    const stick = G * (1 + RIDE.stickG * 0.55 + RIDE.stickTuckG * this.tuck + this.charge * 0.6) * dt;
    // The second test catches ramp lips, where the ground simply ends.
    if ((vn > stick && p.y > h - 0.02) || p.y - h > 0.07) {
      this.leaveGround();
      Object.assign(n, n2);
      return;
    }
    const acc = -vn / dt;
    this.load += (clamp(1 + acc / G, 0, 8) - this.load) * damp(16, dt);
    const s0 = len(v);
    v.x -= n2.x * vn;
    v.y -= n2.y * vn;
    v.z -= n2.z * vn;
    if (vn < 0) {
      // Gentle compressions redirect speed rather than eating it.
      const s1 = len(v);
      if (s1 > 0.01) {
        const keep = lerp(1, 0.988, smoothstep(RIDE.wallSoft, RIDE.wallSoft * 2.6, acc));
        const q = (s0 / s1) * keep;
        v.x *= q;
        v.y *= q;
        v.z *= q;
      }
      this.wallHit = Math.max(0, this.wallHit + (acc - RIDE.wallCrash) * dt);
      if (this.wallHit > 2.2 && this.grace <= 0) {
        this.crash('wall', clamp(s0, 6, 22));
        return;
      }
    } else this.wallHit = Math.max(0, this.wallHit - 40 * dt);
    p.y = h;
    Object.assign(n, n2);
    this.sinceGround = 0;
    this.airTime = 0;
    const a = damp(13, dt);
    this.up.x += (n.x - this.up.x) * a;
    this.up.y += (n.y - this.up.y) * a;
    this.up.z += (n.z - this.up.z) * a;
  }

  private endPress(): void {
    if (this.press && this.pressTime > 0.4) {
      const t = Math.min(POINTS.pressMax, this.pressTime);
      this.events.push({ type: 'press', name: this.press === 'nose' ? 'Nose press' : 'Tail press', points: Math.round(t * POINTS.press) });
    }
    this.press = null;
    this.pressTime = 0;
  }

  private leaveGround(): void {
    this.endPress();
    this.grounded = false;
    this.airTime = 0;
    this.sinceGround = 0;
    this.spun = 0;
    this.spinRate = this.yawRate * 0.35;
    this.flip = 0;
    this.flipRate = 0;
    this.pitchFree = false;
    this.squareSpin = this.squareFlip = null;
    this.squareErr = 0;
    this.grabs.length = 0;
    this.grab = null;
    this.switchTakeoff = this.switchStance;
    this.predictT = 0;
    this.skid = 0;
  }

  private pop(): void {
    const c = this.charge;
    const j = RIDE.popBase + RIDE.popCharge * c;
    const { v, n } = this;
    // Mostly along the slope normal with a bias to straight up so it reads as height.
    v.x += n.x * j * 0.6;
    v.y += (n.y * 0.6 + 0.4) * j;
    v.z += n.z * j * 0.6;
    this.jumpHeld = false;
    this.charge = 0;
    if (this.grounded) this.leaveGround();
    // Steering while loading winds the shoulders up for a faster spin.
    if (Math.abs(this.edge) > 0.3) this.spinRate += this.edge * (0.4 + 0.6 * c) * RIDE.windUp;
    this.sinceGround = 1;
    this.p.y += 0.02;
    this.events.push({ type: 'jump', charge: c });
  }

  private stepAir(dt: number, steer: number, inp: RideInput, wind: V3): void {
    const { v, p } = this;
    const terrain = this.world.terrain;
    this.airTime += dt;
    this.sinceGround += dt;
    this.load += (0 - this.load) * damp(9, dt);
    this.skid *= 1 - damp(10, dt);
    this.carve *= 1 - damp(10, dt);

    // A press just after rolling off a lip still counts as a jump.
    if (this.jumpHeld && !inp.jump) {
      if (this.sinceGround < RIDE.coyote) this.pop();
      this.jumpHeld = false;
      this.charge = 0;
    }

    v.y -= RIDE.gravity * dt;
    const sp = len(v);
    const k = 0.0014 * this.gear.drag;
    v.x -= v.x * sp * k * dt;
    v.z -= v.z * sp * k * dt;
    const rx = Math.cos(this.yawVel());
    const rz = Math.sin(this.yawVel());
    // Steering nudges the flight path until it is clearly being used to spin.
    const drift = steer * RIDE.airSteer * (Math.abs(this.spun) > 0.8 ? 0.25 : 1);
    v.x += (rx * drift + wind.x * 0.03) * dt;
    v.z += (rz * drift + wind.z * 0.03) * dt;
    this.boosting = inp.boost && this.battery > 0.5;
    if (this.boosting) {
      this.battery = Math.max(0, this.battery - RIDE.boostDrain * dt);
      v.x += Math.sin(this.yawVel()) * RIDE.boostAccel * 0.45 * dt;
      v.z -= Math.cos(this.yawVel()) * RIDE.boostAccel * 0.45 * dt;
    }

    // Look ahead for the landing so the assist and camera can prepare.
    this.predictT -= dt;
    if (this.predictT <= 0) {
      this.predictT = 0.05;
      this.predict();
    } else this.timeToLand = Math.max(0, this.timeToLand - dt);

    const near = this.timeToLand < RIDE.assistWindow && this.landingAssist;
    const square = this.landingAssist && this.timeToLand < RIDE.squareWindow && this.airTime > 0.1;
    this.turnBody(dt, steer, square, near);
    this.rollBody(dt, inp, square);
    this.stepGrab(dt, steer, inp);

    const a = damp(near ? 5 : 1.6, dt);
    this.up.x += (this.landN.x - this.up.x) * a;
    this.up.y += (this.landN.y - this.up.y) * a;
    this.up.z += (this.landN.z - this.up.z) * a;

    p.x += v.x * dt;
    p.y += v.y * dt;
    p.z += v.z * dt;
    const h = terrain.height(p.x, p.z);
    if (p.y <= h) {
      p.y = h;
      this.land();
    }
  }

  /** Spin. The assist finishes a turn that is nearly there or eases back one that is not. */
  private turnBody(dt: number, steer: number, square: boolean, near: boolean): void {
    const off = wrapAngle(this.yawVel() - this.yaw);
    // Signed angle to the closest rideable heading, nose or tail first.
    const flat = Math.abs(off) > Math.PI / 2 ? wrapAngle(off + Math.PI) : off;
    if (square) {
      const T = Math.max(0.06, this.timeToLand);
      const dir = Math.sign(this.spinRate);
      const on = dir > 0 ? (flat >= 0 ? flat : flat + Math.PI) : flat <= 0 ? -flat : Math.PI - flat;
      if (this.squareSpin === null) {
        this.squareSpin = Math.abs(this.spinRate) > 1.4 && on / T < RIDE.squareSpin ? dir : 0;
        this.squareErr = Math.max(this.squareErr, Math.abs(flat));
      }
      // Once lined up, stay lined up instead of starting another half turn.
      const left = this.squareSpin !== 0 && Math.abs(flat) > 0.12 ? on * this.squareSpin : flat;
      const want = clamp(left / T, -RIDE.squareSpin, RIDE.squareSpin);
      this.spinRate += (want - this.spinRate) * damp(26, dt);
    } else if (Math.abs(steer) > 0.12) {
      const want = steer * RIDE.spinRate * (this.grab ? 1.15 : 1);
      this.spinRate += (want - this.spinRate) * damp(RIDE.spinResponse, dt);
    } else this.spinRate *= 1 - damp(this.landingAssist ? 1.6 : 0.8, dt);
    let dy = this.spinRate * dt;
    if (!square && this.landingAssist && Math.abs(steer) < 0.12 && Math.abs(this.spun) < 0.7) dy += clamp(flat, -1.45, 1.45) * damp(near ? 9 : 3, dt);
    this.yaw = wrapAngle(this.yaw + dy);
    this.spun += dy;
  }

  /** Flips: press tuck for front, brake for back, after leaving the ground. */
  private rollBody(dt: number, inp: RideInput, square: boolean): void {
    const TAU = Math.PI * 2;
    const raw = clamp(inp.tuck - inp.brake, -1, 1);
    if (Math.abs(raw) < 0.25) this.pitchFree = true;
    const turning = Math.abs(this.flip) > 0.2;
    // While a grab is held the same directions pick the grab, unless a flip is already under way.
    const pitch = this.pitchFree && Math.abs(raw) > 0.45 && (!inp.grab || turning) ? Math.sign(raw) : 0;
    const done = Math.floor(Math.abs(this.flip) / TAU) * TAU;
    const part = Math.abs(this.flip) - done;
    const dir = Math.sign(this.flip);
    if (square) {
      const T = Math.max(0.06, this.timeToLand);
      if (this.squareFlip === null) {
        this.squareFlip = part > 0.5 && (TAU - part) / T < RIDE.squareFlip ? 1 : 0;
        this.squareErr = Math.max(this.squareErr, Math.min(part, TAU - part) * 0.45);
      }
      const left = part < 0.02 ? 0 : this.squareFlip === 1 && part > 0.12 ? TAU - part : part < 1.7 ? -part : 0;
      if (left !== 0 || part < 0.02) {
        const want = clamp(left / T, -RIDE.squareFlip, RIDE.squareFlip) * (dir || 1);
        this.flipRate += (want - this.flipRate) * damp(26, dt);
      }
    } else if (pitch !== 0) this.flipRate += (pitch * RIDE.flipRate - this.flipRate) * damp(8, dt);
    else if (turning && part > 0.9 && part < TAU - 0.25) {
      // Let go mid-flip and the body carries on round at an easy pace.
      this.flipRate += (dir * RIDE.flipRate * 0.72 - this.flipRate) * damp(3, dt);
    } else {
      this.flipRate *= 1 - damp(7, dt);
      const rest = part > Math.PI ? part - TAU : part;
      this.flip -= rest * dir * damp(4, dt);
    }
    this.flip += this.flipRate * dt;
  }

  private stepGrab(dt: number, steer: number, inp: RideInput): void {
    if (!inp.grab || this.airTime < 0.06) {
      this.grab = null;
      return;
    }
    const flipping = Math.abs(this.flip) > 0.2;
    const want: GrabKind | null =
      !flipping && inp.tuck > 0.5 ? 'nose' : !flipping && inp.brake > 0.5 ? 'tail' : steer < -0.45 ? 'melon' : steer > 0.45 ? 'stale' : null;
    const cur = this.grabs[this.grabs.length - 1];
    if (!this.grab) {
      this.grab = want ?? 'indy';
      this.grabs.push({ kind: this.grab, t: 0 });
    } else if (want && want !== this.grab && cur) {
      // A quick direction change refines the grab; a later one moves the hand to a new grab.
      if (cur.t < 0.22) {
        cur.kind = want;
        this.grab = want;
      } else if (this.grabs.length < 3 && !this.grabs.some((g) => g.kind === want)) {
        this.grab = want;
        this.grabs.push({ kind: want, t: 0 });
      }
    }
    this.grabs[this.grabs.length - 1].t += dt;
  }

  /** The trick in progress, for the live readout. */
  liveTrick(): AirTrick | null {
    if (this.grounded || this.crashed) return null;
    return readAir({ spun: this.spun, flip: this.flip, grabs: this.grabs, air: this.airTime, fromSwitch: this.switchTakeoff }, false);
  }

  /** Metres and points so far on the current rail. */
  liveRail(): { name: string; points: number } | null {
    return this.rail ? { name: this.railName(), points: Math.round(this.railPts / 10) * 10 } : null;
  }

  private railName(): string {
    const a = Math.abs(wrapAngle(this.railYaw));
    const kind = { pipe: 'pipe', log: 'log', girder: 'girder' }[this.rail?.kind ?? 'pipe'];
    return a > 0.7 && a < Math.PI - 0.7 ? `Boardslide, ${kind}` : a >= Math.PI - 0.7 ? `Switch 50-50, ${kind}` : `50-50, ${kind}`;
  }

  /** Snaps on to a rail when the board comes down on it, or rides up its low end from the snow. */
  private catchRail(): void {
    const { p, v } = this;
    if (Math.hypot(v.x, v.z) < RIDE.railMinSpeed) return;
    for (const q of this.world.rails) {
      const dx = p.x - q.ax;
      const dz = p.z - q.az;
      if (dx * dx + dz * dz > (q.len + 4) ** 2 || (q === this.railLock && this.railLockT > 0)) continue;
      const flat = Math.hypot(q.ux, q.uz);
      const hx = q.ux / flat;
      const hz = q.uz / flat;
      const s = (dx * hx + dz * hz) / flat;
      const lat = Math.abs(dx * -hz + dz * hx);
      if (s < -0.2 || s > q.len - 0.6 || lat > (this.landingAssist ? RIDE.railReach : 0.45)) continue;
      const vs = (v.x * hx + v.z * hz) / Math.hypot(v.x, v.z);
      if (vs < 0.72) continue;
      const y = q.ay + q.uy * s;
      const above = p.y - y;
      const falling = v.y - q.uy * Math.hypot(v.x, v.z) < 0.6;
      const drop = !this.grounded && falling && above < 0.3 && above > -0.45;
      const roll = this.grounded && s < 3 && above > -0.5 && lat < 0.6 && vs > 0.88;
      if (!drop && !roll) continue;
      if (drop && this.airTime > 0.22) this.finishAir(Math.max(0, -v.y) * 0.5, true);
      else this.endPress();
      const speed = v.x * q.ux + v.y * q.uy + v.z * q.uz;
      this.rail = q;
      this.railS = Math.max(0, s);
      this.railStart = this.railS;
      this.railPts = 0;
      this.grounded = true;
      this.railYaw = wrapAngle(this.yaw - yawOf(q.ux, q.uz));
      v.x = q.ux * speed;
      v.y = q.uy * speed;
      v.z = q.uz * speed;
      this.flip = this.flipRate = this.spinRate = 0;
      this.skid = this.carve = 0;
      this.events.push({ type: 'railOn', rail: q });
      return;
    }
  }

  private stepRail(dt: number, steer: number, inp: RideInput): void {
    const q = this.rail!;
    const { v, p } = this;
    let speed = v.x * q.ux + v.y * q.uy + v.z * q.uz;
    speed += (-RIDE.gravity * q.uy - RIDE.railFriction * RIDE.gravity - RIDE.dragStand * speed * speed) * dt;
    if (inp.boost && this.battery > 0.5) {
      this.boosting = true;
      this.battery = Math.max(0, this.battery - RIDE.boostDrain * dt);
      speed += RIDE.boostAccel * 0.7 * dt;
    } else this.boosting = false;
    speed = Math.max(3, speed);
    this.railS += speed * dt;
    // Steer to swing the board across the rail; let go and it settles on the nearest slide.
    if (Math.abs(steer) > 0.15) this.railYaw += steer * 4.4 * dt;
    else {
      const rest = Math.round(this.railYaw / (Math.PI / 2)) * (Math.PI / 2);
      this.railYaw += (rest - this.railYaw) * damp(11, dt);
    }
    const slide = Math.abs(Math.sin(this.railYaw)) > 0.7;
    this.railPts += speed * dt * (slide ? POINTS.slide : POINTS.grind);
    this.yaw = wrapAngle(yawOf(q.ux, q.uz) + this.railYaw);
    p.x = q.ax + q.ux * this.railS;
    p.y = q.ay + q.uy * this.railS;
    p.z = q.az + q.uz * this.railS;
    v.x = q.ux * speed;
    v.y = q.uy * speed;
    v.z = q.uz * speed;
    this.n.x = this.n.z = 0;
    this.n.y = 1;
    const a = damp(12, dt);
    this.up.x += (0 - this.up.x) * a;
    this.up.y += (1 - this.up.y) * a;
    this.up.z += (0.12 - this.up.z) * a;
    this.surface.ice = this.surface.powder = this.surface.out = 0;
    this.load += (1 - this.load) * damp(10, dt);
    this.airTime = 0;
    this.sinceGround = 0;
    this.slip = 0;

    if (inp.jump) {
      this.charge = Math.min(1, this.charge + dt / RIDE.chargeTime);
      this.jumpHeld = true;
    } else if (this.jumpHeld) {
      this.leaveRail();
      this.pop();
      return;
    }
    if (this.railS >= q.len) {
      this.leaveRail();
      v.y += 1.3;
      const spin = steer;
      this.leaveGround();
      this.spinRate = spin * 2;
    }
  }

  private leaveRail(): void {
    const q = this.rail!;
    const metres = this.railS - this.railStart;
    if (metres > 1.5) this.events.push({ type: 'railOff', name: this.railName(), points: Math.round(this.railPts), metres });
    this.rail = null;
    this.railLock = q;
    this.railLockT = 0.7;
    this.n.y = 1;
  }

  /** Rewards threading past something solid at speed, once it is clear it did not hurt. */
  private nearMiss(dt: number): void {
    if (this.closeTo) {
      this.closeT -= dt;
      if (this.closeT <= 0) {
        this.events.push({ type: 'close', kind: this.closeTo.kind });
        this.closeTo = null;
      }
      return;
    }
    if (this.speed < 15 || this.rail || this.grace > 0) return;
    const { p } = this;
    this.world.colliders.near(p.x, p.z, (c) => {
      if (this.closeTo || c === this.closeSeen || c.ax !== c.bx || c.az !== c.bz || p.y > c.y1 || p.y < c.y0) return;
      if (Math.hypot(p.x - c.ax, p.z - c.az) > c.r + 1.05) return;
      this.closeTo = c;
      this.closeSeen = c;
      this.closeT = 0.35;
    });
  }

  private yawVel(): number {
    return Math.hypot(this.v.x, this.v.z) > 0.5 ? yawOf(this.v.x, this.v.z) : this.yaw;
  }

  private predict(): void {
    const { p, v } = this;
    const t = this.world.terrain;
    let x = p.x;
    let y = p.y;
    let z = p.z;
    let vy = v.y;
    const h = 0.06;
    let time = 0;
    for (; time < 3; time += h) {
      x += v.x * h;
      z += v.z * h;
      vy -= RIDE.gravity * h;
      y += vy * h;
      if (y <= t.height(x, z)) break;
    }
    this.timeToLand = time;
    t.normal(x, z, this.landN, 1.2);
  }

  private land(): void {
    const { v, n } = this;
    const terrain = this.world.terrain;
    terrain.normal(this.p.x, this.p.z, n);
    const vn = dot(v, n);
    const impact = Math.max(0, -vn);
    const air = this.airTime;
    v.x -= n.x * vn;
    v.y -= n.y * vn;
    v.z -= n.z * vn;
    this.grounded = true;
    this.grab = null;
    this.load = clamp(1 + impact * 0.5, 1, 7);
    this.jumpHeld = false;
    this.charge = 0;

    const off = wrapAngle(this.yawVel() - this.yaw);
    const reversed = Math.abs(off) > Math.PI / 2;
    const mis = Math.abs(reversed ? wrapAngle(off + Math.PI) : off);
    const flipRest = Math.abs(this.flip - Math.round(this.flip / (Math.PI * 2)) * Math.PI * 2);
    const sp = len(v);
    const real = air > 0.22;

    if (real && this.grace <= 0) {
      const twisted = mis > RIDE.crashAngle && sp > 7;
      const upside = flipRest > RIDE.crashFlip;
      const slam = impact > RIDE.crashImpact * this.gear.stability;
      if (twisted || upside || slam) {
        this.crash('landing', clamp(Math.max(impact, sp * 0.35), 5, 22));
        return;
      }
    }
    if (reversed) {
      this.switchStance = !this.switchStance;
      this.yaw = wrapAngle(this.yaw + Math.PI);
    }
    const sketchy = real && (mis > RIDE.cleanAngle || flipRest > 0.6 || impact > RIDE.sketchyImpact);
    if (sketchy) {
      this.wobble = Math.min(1, 0.55 + mis * 0.3);
      const q = 0.82;
      v.x *= q;
      v.y *= q;
      v.z *= q;
    } else if (impact > 5) {
      const q = 1 - Math.min(0.1, (impact - 5) * 0.012);
      v.x *= q;
      v.y *= q;
      v.z *= q;
    }
    // Perfect is earned: the rotation has to be nearly home before the assist takes over.
    const turned = Math.abs(this.spun) > 2.6 || Math.abs(this.flip) > 5;
    const perfect = !sketchy && turned && this.squareErr < RIDE.perfectTiming && mis < 0.3 && flipRest < 0.3 && impact < 9.5;
    this.finishAir(impact, real, sketchy ? 'sketchy' : perfect ? 'perfect' : 'clean');
  }

  /** Scores the jump that just ended, on snow or on a rail, and clears the air state. */
  private finishAir(impact: number, real: boolean, grade: LandGrade = 'clean'): void {
    const air = this.airTime;
    const trick = real ? readAir({ spun: this.spun, flip: this.flip, grabs: this.grabs, air, fromSwitch: this.switchTakeoff }, true) : null;
    if (trick && grade !== 'sketchy') this.battery = Math.min(this.gear.battery, this.battery + Math.min(30, trick.points * 0.016));
    if (air > 0.12) this.events.push({ type: 'land', grade, impact, air, trick });
    this.flip = 0;
    this.flipRate = 0;
    this.spinRate = 0;
    this.spun = 0;
    this.grabs.length = 0;
    this.grab = null;
    this.airTime = 0;
    this.sinceGround = 0;
  }

  private collide(): void {
    if (this.crashed) return;
    const { p, v } = this;
    const R = 0.42;
    this.world.colliders.near(p.x, p.z, (c) => {
      if (this.crashed || p.y > c.y1 || p.y < c.y0) return;
      const ex = c.bx - c.ax;
      const ez = c.bz - c.az;
      const l2 = ex * ex + ez * ez;
      const t = l2 > 0 ? clamp01(((p.x - c.ax) * ex + (p.z - c.az) * ez) / l2) : 0;
      let nx = p.x - (c.ax + ex * t);
      let nz = p.z - (c.az + ez * t);
      let d = Math.hypot(nx, nz);
      const reach = c.r + R;
      if (d >= reach) return;
      if (d < 1e-4) {
        nx = -v.x;
        nz = -v.z;
        d = Math.hypot(nx, nz) || 1;
      }
      nx /= d;
      nz /= d;
      p.x += nx * (reach - d + 0.01);
      p.z += nz * (reach - d + 0.01);
      const vn = v.x * nx + v.z * nz;
      if (vn >= 0) return;
      const impact = -vn;
      if (impact > RIDE.crashHit && this.grace <= 0) {
        v.x -= nx * vn * 1.35;
        v.z -= nz * vn * 1.35;
        this.crash(c.kind, clamp(impact, 6, 24));
        return;
      }
      v.x -= nx * vn * 1.25;
      v.z -= nz * vn * 1.25;
      const q = 1 - Math.min(0.3, impact * 0.025);
      v.x *= q;
      v.z *= q;
      this.yaw = wrapAngle(this.yaw + wrapAngle(this.yawVel() - this.yaw) * 0.6);
      if (impact > 1.5) {
        this.wobble = Math.min(1, this.wobble + impact * 0.07);
        this.events.push({ type: 'hit', kind: c.kind, impact });
      }
    });
  }

  crash(cause: CrashCause, severity: number): void {
    if (this.crashed) return;
    this.crashed = true;
    this.crashT = 0;
    this.tumble = 0;
    this.boosting = false;
    this.grabs.length = 0;
    this.grab = null;
    this.rail = null;
    this.press = null;
    this.pressTime = 0;
    this.closeTo = null;
    this.jumpHeld = false;
    this.charge = 0;
    this.tuck = 0;
    this.brake = 0;
    const q = cause === 'landing' ? 0.62 : 0.42;
    this.v.x *= q;
    this.v.y = Math.max(this.v.y * q, 1.8);
    this.v.z *= q;
    this.events.push({ type: 'crash', cause, severity });
  }

  private stepCrash(dt: number): void {
    const { p, v, n } = this;
    const terrain = this.world.terrain;
    this.crashT += dt;
    v.y -= RIDE.gravity * dt;
    p.x += v.x * dt;
    p.y += v.y * dt;
    p.z += v.z * dt;
    const h = terrain.height(p.x, p.z);
    if (p.y <= h) {
      p.y = h;
      terrain.normal(p.x, p.z, n);
      const vn = dot(v, n);
      if (vn < 0) {
        v.x -= n.x * vn * 1.15;
        v.y -= n.y * vn * 1.15;
        v.z -= n.z * vn * 1.15;
      }
      const s = len(v);
      const q = Math.max(0, s - 9 * dt) / (s || 1);
      v.x *= q;
      v.y *= q;
      v.z *= q;
    }
    this.speed = len(v);
    this.tumble += clamp(this.speed, 1.5, 10) * 0.9 * dt;
    this.skid = clamp01(this.speed / 10);
    this.load = 1;
    if (this.crashT > RIDE.crashTime && (this.speed < 7 || this.crashT > RIDE.crashTime + 1)) this.relocate(false);
  }

  /** Stands the rider back up, on the trail if they ended somewhere unrideable. */
  private relocate(force: boolean): void {
    const { terrain, graph } = this.world;
    const hit = terrain.locate(this.p.x, this.p.z);
    const edge = hit?.edge ?? graph.edges[0];
    const s = clamp(hit?.s ?? 0, 4, edge.length - 6);
    const o = edge.offset(s, 0);
    const bad = force || !hit || hit.out > 2.5 || this.n.y < 0.8;
    const lat = hit ? clamp(hit.lat, -o.w * 0.6, o.w * 0.6) : 0;
    let q = edge.offset(s, bad ? lat * 0.4 : lat);
    // Never stand up inside a boulder.
    for (const tryLat of [0, 0.35, -0.35, 0.65, -0.65]) {
      let ok = true;
      this.world.colliders.near(q.x, q.z, (c) => {
        const cx = clamp(q.x, Math.min(c.ax, c.bx), Math.max(c.ax, c.bx));
        const cz = clamp(q.z, Math.min(c.az, c.bz), Math.max(c.az, c.bz));
        if (Math.hypot(q.x - cx, q.z - cz) < c.r + 1.2) ok = false;
      });
      if (ok) break;
      q = edge.offset(s, tryLat * o.w);
    }
    this.place(q.x, q.z, o.yaw, RIDE.recoverSpeed);
    this.grace = 1.4;
    this.events.push({ type: 'recover', relocated: bad });
  }
}
