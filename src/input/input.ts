import { clamp } from '../sim/math';
import type { RideInput } from '../sim/rider';
import type { Settings } from '../state/settings';
import type { Action, PadAction } from './actions';

export type Device = 'keyboard' | 'gamepad' | 'touch';

/** Touch state written by the on-screen controls. */
export interface TouchState {
  x: number;
  y: number;
  jump: boolean;
  boost: boolean;
  grab: boolean;
}

/** Merges keyboard, gamepad, touch and pointer look into one action state. */
export class InputHub {
  device: Device = 'keyboard';
  readonly touch: TouchState = { x: 0, y: 0, jump: false, boost: false, grab: false };
  lookX = 0;
  lookY = 0;
  /** Called on the press edge of pause, reset and interact. */
  onPress: (a: Action) => void = () => undefined;
  onDevice: (d: Device) => void = () => undefined;
  /** When set, the next key or button goes here instead of the game. */
  capture: ((e: { key?: string; button?: number }) => void) | null = null;
  /** Menu navigation from a gamepad: arrow, confirm and back. */
  onMenu: (m: 'up' | 'down' | 'left' | 'right' | 'ok' | 'back') => void = () => undefined;
  menuMode = true;

  private readonly down = new Set<string>();
  private readonly padPrev: boolean[] = [];
  private padAxis = 0;
  private menuRepeat = 0;
  private dragId: number | null = null;
  private dragX = 0;
  private dragY = 0;
  private steer = 0;
  private readonly out: RideInput = { steer: 0, tuck: 0, brake: 0, jump: false, boost: false, grab: false };

  constructor(
    private settings: Settings,
    surface: HTMLElement,
  ) {
    window.addEventListener('keydown', (e) => this.keyDown(e));
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.release());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.release();
    });
    surface.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || this.menuMode) return;
      this.dragId = e.pointerId;
      this.dragX = e.clientX;
      this.dragY = e.clientY;
      surface.setPointerCapture(e.pointerId);
    });
    surface.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.dragId) return;
      const k = 0.006 * this.settings.lookSensitivity;
      this.lookX = clamp((e.clientX - this.dragX) * k, -2.4, 2.4);
      this.lookY = clamp((e.clientY - this.dragY) * k * (this.settings.invertLook ? -1 : 1), -0.5, 0.8);
    });
    const end = (e: PointerEvent): void => {
      if (e.pointerId !== this.dragId) return;
      this.dragId = null;
      this.lookX = this.lookY = 0;
    };
    surface.addEventListener('pointerup', end);
    surface.addEventListener('pointercancel', end);
  }

  configure(s: Settings): void {
    this.settings = s;
  }

  release(): void {
    this.down.clear();
    this.steer = 0;
    this.lookX = this.lookY = 0;
    this.dragId = null;
    Object.assign(this.touch, { x: 0, y: 0, jump: false, boost: false, grab: false });
  }

  use(d: Device): void {
    if (this.device === d) return;
    this.device = d;
    this.onDevice(d);
  }

  private keyDown(e: KeyboardEvent): void {
    if (this.capture) {
      e.preventDefault();
      e.stopPropagation();
      const c = this.capture;
      this.capture = null;
      c({ key: e.code });
      return;
    }
    const t = e.target as HTMLElement | null;
    if (t && ((t.tagName === 'INPUT' && !(e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'Escape')) || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
    if (!e.repeat) this.use('keyboard');
    if (this.menuMode) {
      if (e.code === 'Escape' && !e.repeat) this.onMenu('back');
      const arrow = ({ ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' } as const)[e.code as 'ArrowUp'];
      if (arrow) {
        e.preventDefault();
        this.onMenu(arrow);
      }
      return;
    }
    const keys = this.settings.keys;
    for (const a of Object.keys(keys) as Action[]) {
      if (!keys[a].includes(e.code)) continue;
      e.preventDefault();
      if (!e.repeat && (a === 'pause' || a === 'reset' || a === 'interact')) this.onPress(a);
    }
    this.down.add(e.code);
  }

  private held(a: Action): boolean {
    for (const c of this.settings.keys[a]) if (this.down.has(c)) return true;
    return false;
  }

  private gamepad(): Gamepad | null {
    if (typeof navigator.getGamepads !== 'function') return null;
    for (const p of navigator.getGamepads()) if (p?.connected && p.axes.length >= 2) return p;
    return null;
  }

  private static curve(v: number, dead: number): number {
    const a = Math.abs(v);
    if (a < dead) return 0;
    const t = Math.min(1, (a - dead) / (0.96 - dead));
    // Gentle near centre for holding a line, full authority at the rim.
    return Math.sign(v) * (0.55 * t + 0.45 * t * t);
  }

  /** Called once per frame, before simulation steps. */
  poll(dt: number): RideInput {
    const s = this.settings;
    const o = this.out;
    let steer = 0;
    let tuck = 0;
    let brake = 0;
    let jump = false;
    let boost = false;
    let grab = false;

    if (!this.menuMode) {
      const dir = (this.held('right') ? 1 : 0) - (this.held('left') ? 1 : 0);
      // Digital keys ramp briefly so a tap nudges and a hold commits.
      const rate = dir === 0 ? 11 : Math.sign(this.steer) === -dir ? 15 : 7.5;
      this.steer += clamp(dir - this.steer, -rate * dt, rate * dt);
      steer = this.steer;
      tuck = this.held('tuck') ? 1 : 0;
      brake = this.held('brake') ? 1 : 0;
      jump = this.held('jump');
      boost = this.held('boost');
      grab = this.held('grab');
    }

    const pad = this.gamepad();
    if (pad) {
      const val = (i: number): number => pad.buttons[i]?.value ?? 0;
      const on = (i: number): boolean => pad.buttons[i]?.pressed ?? false;
      const ax = InputHub.curve(pad.axes[0] ?? 0, s.deadzone) + (on(15) ? 1 : 0) - (on(14) ? 1 : 0);
      let active = Math.abs(ax) > 0.05;
      pad.buttons.forEach((b, i) => {
        const edge = b.pressed && !this.padPrev[i];
        if (edge) {
          active = true;
          if (this.capture) {
            const c = this.capture;
            this.capture = null;
            c({ button: i });
          } else if (this.menuMode) {
            if (i === 0) this.onMenu('ok');
            else if (i === 1) this.onMenu('back');
          } else {
            for (const a of ['pause', 'reset', 'interact'] as PadAction[]) if (s.pad[a] === i) this.onPress(a);
          }
        }
        this.padPrev[i] = b.pressed;
      });
      if (this.menuMode) {
        const ay = (pad.axes[1] ?? 0) + (on(13) ? 1 : 0) - (on(12) ? 1 : 0);
        const m = Math.abs(ay) > 0.55 ? (ay > 0 ? 'down' : 'up') : Math.abs(ax) > 0.55 ? (ax > 0 ? 'right' : 'left') : null;
        this.menuRepeat -= dt;
        if (!m) this.menuRepeat = 0;
        else if (this.menuRepeat <= 0) {
          this.onMenu(m);
          this.menuRepeat = this.padAxis ? 0.13 : 0.36;
          active = true;
        }
        this.padAxis = m ? 1 : 0;
      } else {
        steer += ax;
        tuck = Math.max(tuck, val(s.pad.tuck));
        brake = Math.max(brake, val(s.pad.brake));
        // Stick forward and back also work, so one thumb can ride.
        const ay = InputHub.curve(pad.axes[1] ?? 0, 0.45);
        tuck = Math.max(tuck, -ay);
        brake = Math.max(brake, ay);
        jump ||= on(s.pad.jump);
        boost ||= on(s.pad.boost);
        grab ||= on(s.pad.grab);
        const rx = InputHub.curve(pad.axes[2] ?? 0, s.deadzone);
        const ry = InputHub.curve(pad.axes[3] ?? 0, s.deadzone);
        if (this.dragId === null) {
          this.lookX = clamp(rx * 2.1 * s.lookSensitivity, -3, 3);
          this.lookY = clamp(ry * 0.55 * s.lookSensitivity * (s.invertLook ? -1 : 1), -0.5, 0.8);
        }
      }
      if (active) this.use('gamepad');
    }

    const t = this.touch;
    if (!this.menuMode) {
      steer += t.x;
      tuck = Math.max(tuck, clamp((-t.y - 0.35) / 0.5, 0, 1));
      brake = Math.max(brake, clamp((t.y - 0.35) / 0.5, 0, 1));
      jump ||= t.jump;
      boost ||= t.boost;
      grab ||= t.grab;
    }

    o.steer = clamp(steer * s.steerSensitivity, -1, 1);
    o.tuck = tuck;
    o.brake = brake;
    o.jump = jump;
    o.boost = boost;
    o.grab = grab;
    return o;
  }

  rumble(strong: number, weak: number, ms: number): void {
    if (!this.settings.vibration) return;
    if (this.device === 'gamepad') {
      const p = this.gamepad();
      void p?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: clamp(strong, 0, 1), weakMagnitude: clamp(weak, 0, 1) }).catch(() => undefined);
    } else if (this.device === 'touch' && typeof navigator.vibrate === 'function') navigator.vibrate(Math.min(90, ms));
  }
}
