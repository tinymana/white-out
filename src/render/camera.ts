import * as THREE from 'three';
import { clamp, damp, lerp, smoothstep, wrapAngle, yawOf } from '../sim/math';
import type { World } from '../sim/obstacles';
import type { Rider } from '../sim/rider';

export interface CameraSettings {
  fov: number;
  /** 0..1 how much speed widens and lowers the shot. */
  speedResponse: number;
  shake: number;
  distance: number;
}

/** Trailing chase camera. Follows velocity, not heading, so skids do not swing the view. */
export class ChaseCamera {
  readonly cam = new THREE.PerspectiveCamera(66, 1.78, 0.12, 14000);
  private yaw = 0;
  private pitch = 0;
  private readonly at = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private dist = 6;
  private fov = 66;
  private jolt = 0;
  private lift = 0;
  /** Player look offset in radians. */
  lookX = 0;
  lookY = 0;
  private lx = 0;
  private ly = 0;
  private roll = 0;
  readonly settings: CameraSettings = { fov: 66, speedResponse: 0.8, shake: 0.6, distance: 1 };

  constructor(private readonly world: World) {}

  snap(p: THREE.Vector3, yaw: number): void {
    this.yaw = yaw;
    this.at.copy(p);
    this.look.set(p.x, p.y + 1.2, p.z);
    this.dist = 5.4;
    this.lx = this.ly = 0;
    this.lift = 0;
    this.pitch = 0.16;
  }

  kick(k: number): void {
    this.jolt = Math.min(1.4, this.jolt + k);
  }

  update(r: Rider, p: THREE.Vector3, dt: number, time: number, aspect: number): void {
    const s = this.settings;
    const sp = r.speed;
    const speedK = smoothstep(6, 36, sp) * s.speedResponse;
    const dir = sp > 1.6 ? yawOf(r.v.x, r.v.z) : r.yaw;
    // Lean the view slightly into the heading so the exit of a turn comes into frame early.
    const want = dir + clamp(wrapAngle(r.yaw - dir), -0.5, 0.5) * (r.grounded ? 0.35 : 0);
    this.yaw = wrapAngle(this.yaw + wrapAngle(want - this.yaw) * damp(r.crashed ? 1.6 : lerp(4.2, 6, speedK), dt));

    const slope = sp > 2 ? Math.atan2(-r.v.y, Math.hypot(r.v.x, r.v.z)) : 0.12;
    const wantPitch = clamp(slope * (r.grounded ? 0.72 : 0.3), -0.25, 0.6) + 0.155;
    this.pitch += (wantPitch - this.pitch) * damp(r.grounded ? 3.4 : 1.7, dt);

    this.lx += (this.lookX - this.lx) * damp(9, dt);
    this.ly += (this.lookY - this.ly) * damp(9, dt);

    const wantDist = (lerp(5.1, 6.7, speedK) + (r.grounded ? 0 : 0.9) + (r.crashed ? 1.4 : 0)) * s.distance * (aspect < 1 ? 1.25 : 1);
    this.dist += (wantDist - this.dist) * damp(3, dt);

    this.at.x = p.x;
    this.at.z = p.z;
    // Vertical follow is softer than horizontal, which reads as weight over bumps.
    this.at.y += (p.y - this.at.y) * damp(r.grounded ? 13 : 9, dt);
    if (Math.abs(p.y - this.at.y) > 3.5) this.at.y = p.y + Math.sign(this.at.y - p.y) * 3.5;

    const yaw = this.yaw + this.lx;
    const pitch = clamp(this.pitch + this.ly, -0.2, 1.1);
    const cp = Math.cos(pitch);
    const cam = this.cam;
    const head = 1.28;
    const px = this.at.x - Math.sin(yaw) * cp * this.dist;
    const pz = this.at.z + Math.cos(yaw) * cp * this.dist;
    let py = this.at.y + head + Math.sin(pitch) * this.dist;

    // Keep clear of the snow, sampled along the boom so ridges push the view up in time.
    let need = 0;
    for (let i = 1; i <= 4; i++) {
      const k = i / 4;
      const x = lerp(this.at.x, px, k);
      const z = lerp(this.at.z, pz, k);
      const y = lerp(this.at.y + head, py, k);
      need = Math.max(need, (this.world.terrain.height(x, z) + 0.55 + k * 0.35 - y) / Math.max(0.35, k));
    }
    this.lift = need > this.lift ? need : this.lift + (need - this.lift) * damp(2.5, dt);
    py += Math.max(0, this.lift);
    cam.position.set(px, py, pz);

    // Slide in front of trunks and pylons that would block the rider.
    this.world.colliders.near(px, pz, (c) => {
      if (py > c.y1 + 1) return;
      const ex = c.bx - c.ax;
      const ez = c.bz - c.az;
      const l2 = ex * ex + ez * ez;
      const t = l2 > 0 ? clamp(((px - c.ax) * ex + (pz - c.az) * ez) / l2, 0, 1) : 0;
      const dx = cam.position.x - (c.ax + ex * t);
      const dz = cam.position.z - (c.az + ez * t);
      const d = Math.hypot(dx, dz);
      const m = c.r + 0.75;
      if (d < m && d > 1e-3) {
        cam.position.x += (dx / d) * (m - d);
        cam.position.z += (dz / d) * (m - d);
      }
    });

    // Upright screens aim higher, which drops the rider below the readouts stacked in the sky.
    const ahead = lerp(2.4, 7.5, speedK);
    this.look.set(this.at.x + Math.sin(yaw) * ahead, this.at.y + (aspect < 1 ? 1.95 : 1.22) - Math.sin(clamp(slope, -0.3, 0.6)) * ahead * 0.62, this.at.z - Math.cos(yaw) * ahead);
    cam.up.set(0, 1, 0);
    cam.lookAt(this.look);

    this.roll += (-r.edge * 0.035 * speedK * (r.grounded ? 1 : 0) - this.roll) * damp(4, dt);
    cam.rotateZ(this.roll);

    this.jolt = Math.max(0, this.jolt - dt * 2.6);
    const rumble = (speedK * 0.2 + r.skid * 0.22) * (r.grounded ? 1 : 0.2);
    const amp = (this.jolt * this.jolt * 1.3 + rumble * 0.16) * s.shake;
    if (amp > 0.0005) {
      cam.rotateX(Math.sin(time * 71) * 0.011 * amp);
      cam.rotateY(Math.sin(time * 57 + 1.3) * 0.009 * amp);
      cam.position.y += Math.sin(time * 63) * 0.035 * amp;
    }

    const wantFov = s.fov + speedK * 15 + (r.boosting ? 6 * s.speedResponse : 0) + (aspect < 1 ? 14 : 0);
    this.fov += (wantFov - this.fov) * damp(3.2, dt);
    cam.fov = this.fov;
    cam.aspect = aspect;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }
}
