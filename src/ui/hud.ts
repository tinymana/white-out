import { HARROW_FACE } from '../data/mountain';
import type { MothCue } from '../data/moth';
import { MOTH } from '../data/moth';
import { TUTORIAL } from '../data/tutorial';
import { keyName, PAD_NAMES, type Action, type PadAction } from '../input/actions';
import type { Device } from '../input/input';
import { wrapAngle } from '../sim/math';
import type { Run } from '../sim/run';
import type { Settings } from '../state/settings';
import { fmtTime, h } from './dom';

const TICKS = 12;

class Meter {
  readonly el: HTMLElement;
  private readonly cells: HTMLElement[] = [];
  private lit = -1;
  private state = '';

  constructor(label: string) {
    this.el = h('div.meter', { role: 'img', 'aria-label': label });
    for (let i = 0; i < TICKS; i++) {
      const c = h('i');
      this.cells.push(c);
      this.el.append(c);
    }
  }

  set(v: number, state: string): void {
    const n = v <= 0 ? 0 : Math.max(1, Math.round(v * TICKS));
    if (n !== this.lit) {
      this.cells.forEach((c, i) => c.classList.toggle('on', i < n));
      this.lit = n;
    }
    if (state !== this.state) {
      this.el.dataset.state = state;
      this.state = state;
    }
  }
}

/** In-goggle display. Reads the run each frame but only touches the DOM when a value changes. */
export class Hud {
  readonly el: HTMLElement;
  private readonly speed = h('b.speed-n', { text: '0' });
  private readonly unit = h('span.speed-u');
  private readonly cell = new Meter('Battery');
  private readonly cargo = new Meter('Cargo integrity');
  private readonly cargoBox: HTMLElement;
  private readonly cargoName = h('span.cargo-name');
  private readonly cargoPct = h('b.cargo-pct');
  private readonly cold = new Meter('Exposure');
  private readonly temp = h('b.temp');
  private readonly coldNote = h('span.cold-note');
  private readonly needle = h('div.needle');
  private readonly dist = h('b.dist');
  private readonly trail = h('span.trail');
  private readonly clock = h('b.clock');
  private readonly clockBox = h('div.clock-box', {}, h('span', { text: 'Time left' }), this.clock);
  private readonly alert = h('div.alert', { role: 'status', 'aria-live': 'assertive' });
  private readonly moth = h('p.moth', { role: 'status', 'aria-live': 'polite' });
  private readonly caption = h('p.caption');
  private readonly trick = h('div.trick');
  private readonly coach = h('div.coach');
  private readonly prompt = h('div.prompt');
  private readonly cache = new Map<HTMLElement, string>();
  private alertT = 0;
  private mothT = 0;
  private capT = 0;
  private trickT = 0;
  private mothBusy = 0;
  private readonly recent = new Map<MothCue, number>();
  private readonly used = new Map<MothCue, number>();
  private now = 0;
  private step = -1;
  private stepT = 0;
  private hold = 0;
  private hold2 = 0;
  private restT = 0;
  device: Device = 'keyboard';
  onTutorialDone: () => void = () => undefined;

  constructor(private settings: Settings) {
    this.cargoBox = h('section.hud-cargo', {}, h('div.row', {}, this.cargoName, this.cargoPct), this.cargo.el);
    this.el = h(
      'div.hud', { hidden: true },
      this.cargoBox,
      h('section.hud-nav', {}, h('div.compass', {}, this.needle), h('div.nav-text', {}, this.dist, this.trail), this.clockBox),
      h('section.hud-cold', {}, h('div.row', {}, this.coldNote, this.temp), this.cold.el),
      h('section.hud-speed', {}, h('div.speed-row', {}, this.speed, this.unit), h('div.cell-row', {}, h('span', { text: 'Cell' }), this.cell.el)),
      this.alert, this.trick, this.coach, this.prompt,
      h('div.voice', {}, this.moth, this.caption),
    );
  }

  configure(s: Settings): void {
    this.settings = s;
    this.unit.textContent = s.units === 'mph' ? 'mph' : 'km/h';
  }

  private text(el: HTMLElement, v: string): void {
    if (this.cache.get(el) === v) return;
    this.cache.set(el, v);
    el.textContent = v;
  }

  begin(run: Run, tutorial: boolean): void {
    this.cache.clear();
    this.cargoBox.hidden = !run.config.cargo;
    this.clockBox.hidden = run.config.deadline <= 0;
    this.text(this.cargoName, run.config.cargo?.name ?? '');
    this.alertT = this.mothT = this.capT = this.trickT = 0;
    this.mothBusy = 0;
    this.recent.clear();
    for (const e of [this.alert, this.moth, this.caption, this.trick, this.prompt, this.coach]) e.classList.remove('show');
    this.step = tutorial ? 0 : -1;
    this.stepT = this.hold = this.hold2 = this.restT = 0;
    this.configure(this.settings);
  }

  show(on: boolean): void {
    this.el.hidden = !on;
  }

  warn(text: string, kind: 'danger' | 'info' | 'good', secs = 3): void {
    this.alert.textContent = text;
    this.alert.dataset.kind = kind;
    this.alert.classList.add('show');
    this.alertT = secs;
  }

  say(cue: MothCue, vars: Record<string, string> = {}): void {
    const mode = this.settings.moth;
    const def = MOTH[cue];
    if (mode === 'off' || (mode === 'useful' && def.level === 2)) return;
    const last = this.recent.get(cue) ?? -1e9;
    if (this.now - last < (def.level === 1 ? 9 : 45)) return;
    if (this.mothBusy > 0 && def.level === 2) return;
    this.recent.set(cue, this.now);
    const n = this.used.get(cue) ?? Math.floor(Math.random() * def.lines.length);
    this.used.set(cue, n + 1);
    let line = def.lines[n % def.lines.length];
    for (const [k, v] of Object.entries(vars)) line = line.replace(`{${k}}`, v);
    this.moth.textContent = line;
    this.moth.classList.add('show');
    this.mothT = 2.6 + line.length * 0.052;
    this.mothBusy = this.mothT + (def.level === 2 ? 4 : 0.5);
  }

  /** Visual stand-in for a sound cue. */
  sound(text: string): void {
    if (!this.settings.soundCaptions) return;
    this.caption.textContent = `(${text})`;
    this.caption.classList.add('show');
    this.capT = 2.4;
  }

  trickPop(name: string, points: number, sketchy: boolean): void {
    this.trick.replaceChildren(h('b', { text: name }), h('span', { text: sketchy ? `Sketchy landing, ${points}` : `Style ${points}` }));
    this.trick.classList.add('show');
    this.trickT = 2;
  }

  keyFor(a: Action): string {
    if (this.device === 'gamepad' && a !== 'left' && a !== 'right') return PAD_NAMES[this.settings.pad[a as PadAction]] ?? '?';
    if (this.device === 'gamepad') return 'Left stick';
    return keyName(this.settings.keys[a][0]);
  }

  setPrompt(a: Action | null, text = ''): void {
    if (!a) {
      this.prompt.classList.remove('show');
      return;
    }
    const k = this.device === 'touch' ? 'Tap' : this.keyFor(a);
    const sig = `${k}|${text}`;
    if (this.cache.get(this.prompt) !== sig) {
      this.cache.set(this.prompt, sig);
      this.prompt.replaceChildren(h('kbd', { text: k }), ` ${text}`);
    }
    this.prompt.classList.add('show');
  }

  private coachStep(run: Run, dt: number): void {
    const show = this.step >= 0 && this.step < TUTORIAL.length && run.started && !run.finished && this.restT <= 0;
    this.restT -= dt;
    this.coach.classList.toggle('show', show);
    if (!show) return;
    const t = TUTORIAL[this.step];
    const sig = `${t.id}|${this.device}`;
    if (this.cache.get(this.coach) !== sig) {
      this.cache.set(this.coach, sig);
      if (this.device === 'touch') this.coach.replaceChildren(h('span', { text: t.touch }));
      else {
        const names = this.device === 'gamepad' && t.id === 'carve' ? ['Left stick'] : t.keys.map((k) => this.keyFor(k));
        this.coach.replaceChildren(...names.map((n) => h('kbd', { text: n })), h('span', { text: t.text }));
      }
    }
    const r = run.rider;
    this.stepT += dt;
    if (t.id === 'carve') {
      if (r.edge < -0.5) this.hold += dt;
      if (r.edge > 0.5) this.hold2 += dt;
    } else if (t.id === 'tuck' && r.tuck > 0.6) this.hold += dt;
    else if (t.id === 'brake' && r.brake > 0.5) this.hold += dt;
    else if (t.id === 'boost' && r.boosting) this.hold += dt;
    const done = t.id === 'carve' ? this.hold > 0.35 && this.hold2 > 0.35 : t.id === 'jump' ? this.hold > 0 : this.hold > 0.45;
    if (done || this.stepT > 18) {
      this.step++;
      this.stepT = this.hold = this.hold2 = 0;
      this.restT = 1.1;
      if (this.step >= TUTORIAL.length) this.onTutorialDone();
    }
  }

  jumped(): void {
    if (this.step >= 0 && TUTORIAL[this.step]?.id === 'jump') this.hold = 1;
  }

  update(run: Run, dt: number): void {
    this.now += dt;
    const r = run.rider;
    const k = this.settings.units === 'mph' ? 2.2369 : 3.6;
    this.text(this.speed, String(Math.round(r.speed * k)));
    const cell = r.battery / r.gear.battery;
    this.cell.set(cell, r.boosting ? 'burn' : cell < 0.13 ? 'bad' : 'ok');
    if (run.config.cargo) {
      const v = run.integrity;
      this.text(this.cargoPct, `${Math.round(v)}%`);
      this.cargo.set(v / 100, v < 35 ? 'bad' : v < 70 ? 'warn' : 'ok');
    }
    this.text(this.temp, `${Math.round(run.weather.tempC)}\u00b0C`);
    const x = run.exposure;
    this.cold.set(x / 100, x >= 80 ? 'bad' : x >= 50 ? 'warn' : 'cold');
    this.text(this.coldNote, x >= 100 ? 'Hypothermia' : x >= 80 ? 'Severe exposure' : x >= 50 ? 'Getting cold' : 'Exposure');
    const a = wrapAngle(run.guideYaw - (r.speed > 2 ? Math.atan2(r.v.x, -r.v.z) : r.yaw));
    this.needle.style.transform = `rotate(${(a * 57.3).toFixed(1)}deg)`;
    this.text(this.dist, run.remaining >= 1000 ? `${(run.remaining / 1000).toFixed(1)} km` : `${Math.max(0, Math.round(run.remaining / 10) * 10)} m`);
    const e = run.hit?.edge;
    this.text(this.trail, e ? (e.hall ? (run.started ? 'Iron Hollow' : 'Frostgate hatch') : e.def.name) : '');
    if (run.config.deadline > 0) {
      const left = run.deadlineLeft;
      this.text(this.clock, left >= 0 ? fmtTime(left) : `${fmtTime(-left)} late`);
      this.clockBox.dataset.state = left < 0 ? 'bad' : left < 30 ? 'warn' : 'ok';
    }
    this.alertT -= dt;
    if (this.alertT <= 0) this.alert.classList.remove('show');
    this.mothT -= dt;
    this.mothBusy -= dt;
    if (this.mothT <= 0) this.moth.classList.remove('show');
    this.capT -= dt;
    if (this.capT <= 0) this.caption.classList.remove('show');
    this.trickT -= dt;
    if (this.trickT <= 0) this.trick.classList.remove('show');
    this.coachStep(run, dt);
  }

  routeName(id: keyof typeof HARROW_FACE.routes): string {
    return HARROW_FACE.routes[id].name;
  }
}
