import { HARROW_FACE } from '../data/mountain';
import type { MothCue } from '../data/moth';
import { MOTH } from '../data/moth';
import { COMBO, type DareDef } from '../data/tricks';
import { TUTORIAL } from '../data/tutorial';
import { keyName, PAD_NAMES, type Action, type PadAction } from '../input/actions';
import type { Device } from '../input/input';
import { wrapAngle } from '../sim/math';
import type { Run } from '../sim/run';
import type { Scored } from '../sim/tricks';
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
  private readonly styleN = h('b.style-n', { text: '0' });
  private readonly dareEl = h('span.dare');
  private readonly comboName = h('b.combo-name');
  private readonly comboPts = h('span.combo-pts');
  private readonly comboMult = h('span.combo-mult');
  private readonly comboBar = h('i');
  private readonly combo = h('div.combo', {}, h('div.combo-row', {}, this.comboName), h('div.combo-row', {}, this.comboPts, this.comboMult), h('div.combo-bar', {}, this.comboBar));
  private readonly coach = h('div.coach');
  private readonly prompt = h('div.prompt');
  private readonly cache = new Map<HTMLElement, string>();
  private alertT = 0;
  private mothT = 0;
  private capT = 0;
  /** Seconds the last result stays up after the chain ends. */
  private comboT = 0;
  private shownStyle = 0;
  private lastName = '';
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
      h('section.hud-style', {}, h('span.style-l', { text: 'Style' }), this.styleN, this.dareEl),
      this.alert, this.combo, this.coach, this.prompt,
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
    this.alertT = this.mothT = this.capT = this.comboT = 0;
    this.shownStyle = 0;
    this.lastName = '';
    this.setDare(run.config.dare ?? null, false);
    this.mothBusy = 0;
    this.recent.clear();
    for (const e of [this.alert, this.moth, this.caption, this.combo, this.prompt, this.coach]) e.classList.remove('show');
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

  setDare(d: DareDef | null, done: boolean): void {
    this.dareEl.hidden = !d;
    if (!d) return;
    this.dareEl.classList.toggle('done', done);
    this.text(this.dareEl, done ? `Dare done, +${d.pay} cr` : `Dare: ${d.text}, ${d.pay} cr`);
  }

  /** A trick just scored: show its final value and how it landed. */
  scored(t: Scored): void {
    const how = t.grade === 'perfect' ? 'Perfect! ' : t.grade === 'sketchy' ? 'Sketchy. ' : '';
    this.lastName = `${how}${t.name}`;
    this.combo.dataset.grade = t.grade ?? 'clean';
    this.pulse();
  }

  banked(points: number, links: number): void {
    this.text(this.comboName, links > 1 ? `${links}-trick combo` : this.lastName);
    this.text(this.comboPts, `+${points.toLocaleString('en-US')}`);
    this.text(this.comboMult, '');
    this.combo.dataset.grade = 'bank';
    this.combo.classList.add('show');
    this.comboT = 1.6;
    this.pulse();
  }

  busted(lost: number): void {
    this.text(this.comboName, 'Combo lost');
    this.text(this.comboPts, `-${lost.toLocaleString('en-US')}`);
    this.text(this.comboMult, '');
    this.combo.dataset.grade = 'bust';
    this.combo.classList.add('show');
    this.comboT = 1.8;
  }

  private pulse(): void {
    this.combo.classList.remove('hit');
    void this.combo.offsetWidth;
    this.combo.classList.add('hit');
  }

  /** The scoreboard is always live: the trick in the air, then the chain and its countdown. */
  private tricks(run: Run, dt: number): void {
    const b = run.tricks;
    const r = run.rider;
    const gap = b.total - this.shownStyle;
    this.shownStyle = Math.abs(gap) < 12 ? b.total : this.shownStyle + gap * Math.min(1, dt * 9);
    this.text(this.styleN, Math.round(this.shownStyle).toLocaleString('en-US'));
    const live = r.liveTrick() ?? r.liveRail() ?? (r.press && r.pressTime > 0.4 ? { name: r.press === 'nose' ? 'Nose press' : 'Tail press', points: Math.round(Math.min(1.6, r.pressTime) * 17) * 10 } : null);
    const chain = b.links > 0;
    if (live || chain) {
      const links = b.links + (live ? 1 : 0);
      const mult = Math.min(COMBO.maxMult, Math.max(1, links));
      this.text(this.comboName, live ? live.name : this.lastName);
      this.text(this.comboPts, Math.round(b.chain + (live?.points ?? 0)).toLocaleString('en-US'));
      this.text(this.comboMult, mult > 1 ? `x${mult}` : '');
      if (live) this.combo.dataset.grade = 'live';
      this.comboBar.style.transform = `scaleX(${live ? 1 : Math.max(0, b.timer / COMBO.window).toFixed(3)})`;
      this.combo.classList.add('show');
      this.combo.classList.toggle('timed', chain && !live);
      this.comboT = 0.05;
    } else {
      this.combo.classList.remove('timed');
      this.comboT -= dt;
      if (this.comboT <= 0) this.combo.classList.remove('show');
    }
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
    const once = t.id === 'jump' || t.id === 'grab' || t.id === 'spin' || t.id === 'flip' || t.id === 'rail';
    const done = t.id === 'carve' ? this.hold > 0.35 && this.hold2 > 0.35 : once ? this.hold > 0 : this.hold > 0.45;
    if (done || this.stepT > (once ? 26 : 18)) {
      this.step++;
      this.stepT = this.hold = this.hold2 = 0;
      this.restT = 1.1;
      if (this.step >= TUTORIAL.length) this.onTutorialDone();
    }
  }

  /** Clears a one-off coaching step when the rider does the thing it asks for. */
  did(what: 'jump' | 'grab' | 'spin' | 'flip' | 'rail'): void {
    if (this.step >= 0 && TUTORIAL[this.step]?.id === what) this.hold = 1;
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
    this.tricks(run, dt);
    this.coachStep(run, dt);
  }

  routeName(id: keyof typeof HARROW_FACE.routes): string {
    return HARROW_FACE.routes[id].name;
  }
}
