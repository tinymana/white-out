import { AudioEngine } from '../audio/audio';
import { combineStats } from '../data/equipment';
import { HARROW_FACE, type RouteId } from '../data/mountain';
import type { SettlementId } from '../data/settlements';
import { DebugOverlay } from '../debug/overlay';
import type { Action } from '../input/actions';
import { InputHub } from '../input/input';
import type { View, ViewOptions } from '../render/view';
import { Autopilot } from '../sim/autopilot';
import type { World } from '../sim/obstacles';
import type { RideInput } from '../sim/rider';
import { Run, type RunEvent, type RunResult } from '../sim/run';
import { planWeather, type WeatherKind } from '../sim/weather';
import { buildWorld } from '../sim/world';
import { applyDelivery, applyFailure, offerWeather, recordStyle, restoreOffer, type Offer, type Settlement } from '../state/economy';
import { browserStore, newSave, SaveSlot, type SaveGame, type Store } from '../state/save';
import { defaultSettings, loadSettings, saveSettings, type Settings } from '../state/settings';
import { Hud } from '../ui/hud';
import { moveFocus } from '../ui/dom';
import { Screens } from '../ui/screens';
import { TouchControls } from '../ui/touch';

/** Fixed simulation rate. Rendering interpolates between ticks. */
export const TICK = 1 / 120;
const MAX_FRAME = 0.1;

export type Phase = 'menu' | 'loading' | 'run' | 'paused' | 'ending';

/** Owns the session: which screen is up, the active run, persistence and the frame loop. */
export class Game {
  readonly store: Store | null;
  readonly slot: SaveSlot;
  settings: Settings;
  save: SaveGame | null = null;
  readonly input: InputHub;
  readonly audio: AudioEngine;
  readonly hud: Hud;
  readonly touch: TouchControls;
  readonly screens: Screens;
  readonly debug: DebugOverlay;
  readonly isTouch: boolean;

  world: World | null = null;
  view: View | null = null;
  run: Run | null = null;
  offer: Offer | null = null;
  phase: Phase = 'menu';
  /** Demo rider for the debug tools and automated playtests. */
  autopilot: Autopilot | null = null;
  /** When true, frames only advance through step(); used by automated tests. */
  manual = false;

  private acc = 0;
  private last = 0;
  private endT = 0;
  private playClock = 0;
  private crashStreak = 0;
  private lastCrash = -99;
  private stillT = 0;
  private wasIce = false;
  private wasGallery = false;
  private lateSaid = false;
  private cargoSaid = false;
  private batterySaid = false;
  private freeSetup: { route: RouteId; weather: WeatherKind } = { route: 'safe', weather: 'calm' };

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly ui: HTMLElement,
  ) {
    this.store = browserStore();
    this.slot = new SaveSlot(this.store);
    this.isTouch = window.matchMedia('(pointer: coarse)').matches && navigator.maxTouchPoints > 0;
    this.settings = loadSettings(this.store, defaultSettings(this.isTouch, window.matchMedia('(prefers-reduced-motion: reduce)').matches));
    this.input = new InputHub(this.settings, canvas);
    this.audio = new AudioEngine(this.settings);
    this.hud = new Hud(this.settings);
    this.touch = new TouchControls(this.input, () => this.pause(), () => this.toRelay());
    this.debug = new DebugOverlay(this);
    this.screens = new Screens(this);
    ui.append(this.hud.el, this.touch.el, this.screens.el, this.debug.el);

    this.input.onPress = (a) => this.press(a);
    this.input.onDevice = (d) => {
      this.hud.device = d;
      ui.dataset.device = d;
      this.touch.show(this.phase === 'run' && (d === 'touch' || this.isTouch));
    };
    this.input.onMenu = (m) => {
      if (m === 'ok') (document.activeElement as HTMLElement | null)?.click();
      else if (m === 'back') this.screens.back();
      else moveFocus(this.screens.el, m);
    };
    if (this.isTouch) this.input.use('touch');
    this.hud.onTutorialDone = () => {
      this.settings.tutorial = false;
      saveSettings(this.store, this.settings);
    };
    window.addEventListener('resize', () => {
      this.view?.resize();
      if (this.phase === 'paused') this.view?.render();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.phase === 'run' && !this.manual) this.pause();
    });
    const unlock = (): void => this.audio.unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    this.applySettings();
    void this.loadManifest();
  }

  start(): void {
    this.save = this.slot.load();
    this.screens.title(this.slot.notice);
    requestAnimationFrame((t) => {
      this.last = t;
      this.frame(t);
    });
  }

  private async loadManifest(): Promise<void> {
    try {
      const r = await fetch('asset-manifest.json');
      const m = (await r.json()) as { slots?: Record<string, { file?: string | null }> };
      const hub = m.slots?.['music.hub']?.file;
      const ride = m.slots?.['music.ride']?.file;
      this.audio.setTracks({ ...(hub ? { hub } : {}), ...(ride ? { ride } : {}) });
    } catch {
      /* The manifest only adds optional audio, so the game plays on without it. */
    }
  }

  applySettings(): void {
    const s = this.settings;
    document.documentElement.style.setProperty('--ts', String(s.textScale));
    document.documentElement.classList.toggle('contrast', s.highContrast);
    document.documentElement.classList.toggle('calm', s.reducedMotion);
    this.input.configure(s);
    this.audio.configure(s);
    this.hud.configure(s);
    this.debug.show(s.debug);
    this.applyView();
    saveSettings(this.store, s);
  }

  private viewOptions(): ViewOptions {
    const s = this.settings;
    return { quality: s.quality, resolution: s.resolution, shadows: s.shadows, particles: s.particles, bloom: s.bloom, adaptive: s.adaptive && !this.manual, reducedMotion: s.reducedMotion };
  }

  private applyView(): void {
    const v = this.view;
    if (!v) return;
    const s = this.settings;
    Object.assign(v.chase.settings, { fov: s.fov, distance: s.cameraDistance, speedResponse: s.reducedMotion ? Math.min(0.3, s.cameraSpeed) : s.cameraSpeed, shake: s.reducedMotion ? 0 : s.shake });
    v.applyOptions(this.viewOptions());
    if (this.phase === 'paused') v.render();
  }

  persist(): void {
    if (!this.save) return;
    this.save.playSeconds += this.playClock;
    this.playClock = 0;
    if (!this.slot.write(this.save)) this.screens.toast('Could not save. Your browser is blocking storage, so export your save before closing.');
  }

  // Menu flow

  newGame(): void {
    this.save = newSave();
    this.persist();
    this.screens.intro();
  }

  continueGame(): void {
    const s = this.save ?? this.slot.load();
    if (!s) return;
    this.save = s;
    this.enter(s.location);
  }

  enter(id: SettlementId): void {
    this.phase = 'menu';
    this.input.menuMode = true;
    this.run = null;
    if (this.save) {
      if (this.save.location !== id) {
        this.save.location = id;
        this.persist();
      }
      this.offer = this.save.active ? restoreOffer(this.save.active.offerId) : null;
      if (this.save.active && !this.offer) this.save.active = null;
    }
    this.audio.playMusic('hub');
    this.screens.settlement(id);
  }

  toTitle(): void {
    this.phase = 'menu';
    this.input.menuMode = true;
    this.run = null;
    this.hud.show(false);
    this.touch.show(false);
    this.audio.playMusic(null);
    this.screens.title('');
  }

  accept(o: Offer): void {
    if (!this.save) return;
    this.save.active = { offerId: o.id };
    this.offer = o;
    this.persist();
    this.audio.cue('confirm');
  }

  dropContract(): void {
    if (!this.save) return;
    this.save.active = null;
    this.offer = null;
    this.persist();
  }

  async ensureWorld(): Promise<World> {
    if (this.world) return this.world;
    const show = this.screens.loading('Surveying Harrow Face');
    this.world = await buildWorld(HARROW_FACE, async (p, label) => {
      show(p, label);
      await nextPaint();
    });
    return this.world;
  }

  private async ensureView(): Promise<View> {
    const world = await this.ensureWorld();
    if (this.view) return this.view;
    const show = this.screens.loading('Opening the upper hatch');
    show(0.2, 'Loading the snow');
    await nextPaint();
    // The renderer is split out so the title screen never waits for Three.js.
    const { View: V } = await import('../render/view');
    show(0.45, 'Building the mountain');
    await nextPaint();
    this.view = new V(this.canvas, world, this.viewOptions());
    this.applyView();
    show(0.85, 'Warming the goggles');
    await nextPaint();
    await this.view.warm();
    return this.view;
  }

  async rideContract(route: RouteId): Promise<void> {
    if (!this.save || !this.offer) return;
    const o = this.offer;
    const c = o.template.cargo;
    await this.launch(
      (w) =>
        new Run(w, {
          mode: 'contract', route, gear: combineStats(Object.values(this.save!.equipped)), weather: offerWeather(o), landingAssist: this.settings.landingAssist,
          cargo: { name: c.name, kg: c.kg, fragility: c.fragility }, deadline: o.deadline, dare: o.dare,
        }),
    );
  }

  async rideFree(route: RouteId, weather: WeatherKind): Promise<void> {
    this.freeSetup = { route, weather };
    await this.launch(
      (w) =>
        new Run(w, {
          mode: 'free', route, gear: combineStats(this.save ? Object.values(this.save.equipped) : []), weather: planWeather(weather, 94), landingAssist: this.settings.landingAssist, cargo: null, deadline: 0,
        }),
    );
  }

  async rideAgain(): Promise<void> {
    await this.rideFree(this.freeSetup.route, this.freeSetup.weather);
  }

  private async launch(make: (w: World) => Run): Promise<void> {
    this.phase = 'loading';
    try {
      const v = await this.ensureView();
      const run = make(v.world);
      this.run = run;
      this.autopilot = null;
      this.acc = 0;
      this.endT = 0;
      this.crashStreak = 0;
      this.lastCrash = -99;
      this.stillT = 0;
      this.wasIce = this.wasGallery = this.lateSaid = this.cargoSaid = this.batterySaid = false;
      v.begin(run);
      v.pipe.fx.fade = 1;
      v.pipe.fx.fadeColor.set(0x05080b);
      this.hud.begin(run, this.settings.tutorial);
      this.resumeRun();
      this.audio.playMusic('ride');
      this.hud.say('start');
    } catch (err) {
      console.error(err);
      this.phase = 'menu';
      this.screens.failure('The 3D view could not start.', 'This browser may have WebGL 2 turned off. Turn on hardware acceleration, or try the latest Chrome, Edge, Firefox or Safari.');
    }
  }

  private resumeRun(): void {
    this.phase = 'run';
    this.input.release();
    this.input.menuMode = false;
    this.screens.hide();
    this.hud.show(true);
    this.touch.show(this.isTouch || this.input.device === 'touch');
    (document.activeElement as HTMLElement | null)?.blur();
    this.last = performance.now();
  }

  pause(): void {
    if (this.phase !== 'run' || !this.run || this.run.finished) return;
    this.phase = 'paused';
    this.input.release();
    this.input.menuMode = true;
    this.hud.show(false);
    this.touch.show(false);
    this.audio.update(null, 0.5, false);
    this.screens.pause();
  }

  resume(): void {
    if (this.phase === 'paused') this.resumeRun();
  }

  toRelay(): void {
    const run = this.run;
    if (!run || run.finished || run.failed) return;
    run.resetToCheckpoint();
    this.view?.cut(run);
    if (this.phase === 'paused') this.resumeRun();
    this.hud.warn(`Back at ${run.checkpoint.name}. 5 seconds lost.`, 'info', 2.4);
    this.hud.say('reset');
  }

  /** Leaves a run without finishing. An accepted contract stays accepted. */
  abandon(): void {
    this.hud.show(false);
    this.touch.show(false);
    const free = this.run?.config.mode === 'free';
    this.run = null;
    if (free && !this.save) this.toTitle();
    else this.enter(this.save?.location ?? 'frostgate');
  }

  private press(a: Action): void {
    if (this.phase !== 'run' || !this.run) return;
    if (a === 'pause') this.pause();
    else if (a === 'reset') this.toRelay();
    else if (a === 'interact') this.getUp();
  }

  private getUp(): void {
    const r = this.run?.rider;
    if (r?.crashed && r.crashT > 0.7) r.crashT = 9;
  }

  // Frame loop

  private frame(t: number): void {
    requestAnimationFrame((n) => this.frame(n));
    if (this.manual) return;
    const ms = t - this.last;
    this.last = t;
    this.advance(Math.min(MAX_FRAME, Math.max(0, ms / 1000)));
    if (this.phase === 'run' || this.phase === 'ending') this.view?.adapt(ms);
    this.debug.frame(ms);
  }

  /** Advances by wall-clock seconds and draws once. Public so tests can drive it deterministically. */
  advance(dt: number, draw = true): void {
    const inp = this.input.poll(dt);
    const run = this.run;
    const view = this.view;
    if (!run || !view || (this.phase !== 'run' && this.phase !== 'ending')) {
      this.audio.update(null, dt, false);
      return;
    }
    this.playClock += dt;
    this.acc += dt;
    while (this.acc >= TICK) {
      this.acc -= TICK;
      const use: RideInput = this.autopilot ? this.autopilot.update(run.rider, TICK) : inp;
      view.store(run);
      run.step(TICK, use);
    }
    this.handle(run.events.splice(0));
    view.chase.lookX = this.input.lookX;
    view.chase.lookY = this.input.lookY;
    view.update(run, this.acc / TICK, dt);
    this.ambient(run, dt);
    this.hud.update(run, dt);
    this.audio.update(run, dt, true);
    this.ending(run, dt);
    this.debug.update(run);
    if (draw) view.render();
  }

  /** Situational remarks and prompts that depend on state rather than single events. */
  private ambient(run: Run, dt: number): void {
    const r = run.rider;
    const iceNow = r.grounded && r.surface.ice > 0.55 && r.speed > 10;
    if (iceNow && !this.wasIce) {
      this.hud.say('ice');
      this.hud.sound('board scraping on ice');
    }
    this.wasIce = iceNow;
    const g = run.world.galleries.some((q) => run.hit?.edge.id === q.edge && run.hit.s > q.s0 - 60 && run.hit.s < q.s1);
    if (g && !this.wasGallery) this.hud.say('gallery');
    this.wasGallery = g;
    this.stillT = r.speed < 1.5 && !r.crashed && !run.finished ? this.stillT + dt : 0;
    if (this.stillT > 9) this.hud.say('idle');
    if (run.offRoute > 34 && !r.crashed) this.hud.say('offRoute');
    if (r.battery < 3 && !this.batterySaid) {
      this.batterySaid = true;
      this.hud.say('batteryLow');
    } else if (r.battery > 40) this.batterySaid = false;
    if (run.config.deadline > 0 && run.deadlineLeft < 0 && !this.lateSaid) {
      this.lateSaid = true;
      this.hud.say('late');
    }
    if (run.config.cargo && run.integrity < 50 && !this.cargoSaid) {
      this.cargoSaid = true;
      this.hud.say('cargoLow');
    }
    if (r.crashed && r.crashT > 0.7 && !run.failed) this.hud.setPrompt('interact', 'Get up');
    else if (this.stillT > 4 && run.started) this.hud.setPrompt('reset', 'Back to last relay');
    else this.hud.setPrompt(null);
  }

  private handle(events: RunEvent[]): void {
    const run = this.run!;
    const view = this.view!;
    const hud = this.hud;
    for (const e of events) {
      switch (e.type) {
        case 'jump':
          this.audio.cue('jump', 0.6 + e.charge * 0.6);
          hud.did('jump');
          break;
        case 'land':
          if (e.air > 0.3) {
            const hard = e.impact > 9;
            view.burst(run, Math.min(1.6, e.impact / 8));
            view.chase.kick(Math.min(1, e.impact / 16));
            this.audio.cue(hard ? 'landHard' : 'land', Math.min(1.3, 0.3 + e.impact / 10));
            this.input.rumble(e.impact / 18, 0.3, 70 + e.impact * 8);
          }
          if (e.trick) {
            if (e.trick.grabs.length) hud.did('grab');
            if (e.trick.spin >= 180) hud.did('spin');
            if (e.trick.flips > 0) hud.did('flip');
          } else if (e.grade === 'sketchy') hud.warn('Sketchy landing', 'info', 1.2);
          break;
        case 'railOn':
          this.audio.cue('rail');
          view.chase.kick(0.3);
          this.input.rumble(0.3, 0.5, 90);
          break;
        case 'railOff':
          hud.did('rail');
          break;
        case 'scored':
          hud.scored(e.trick);
          if (e.trick.grade !== 'sketchy') this.audio.cue('trick', e.trick.links);
          break;
        case 'banked':
          hud.banked(e.points, e.links);
          this.audio.cue('bank', e.points > 3000 ? 1.4 : 1);
          if (e.points >= 4000) hud.say('bigCombo');
          break;
        case 'busted':
          hud.busted(e.lost);
          if (e.lost > 1500) hud.say('busted');
          break;
        case 'dare':
          hud.setDare(e.dare, true);
          hud.warn(`Dare done: ${e.dare.text}`, 'good', 2.6);
          hud.say('dareDone');
          this.audio.cue('confirm');
          break;
        case 'crash':
          this.audio.cue('crash');
          hud.sound('impact');
          view.burst(run, 1.8);
          view.chase.kick(1);
          view.damage(0.8);
          this.input.rumble(1, 0.8, 320);
          this.crashStreak = run.time - this.lastCrash < 25 ? this.crashStreak + 1 : 1;
          this.lastCrash = run.time;
          if (e.cause !== 'avalanche') hud.say(this.crashStreak >= 3 ? 'crashAgain' : 'crash');
          break;
        case 'hit':
          this.audio.cue('land', 0.9);
          view.chase.kick(0.5);
          view.damage(0.25);
          this.input.rumble(0.5, 0.4, 120);
          break;
        case 'recover':
          if (e.relocated) view.cut(run);
          break;
        case 'checkpoint':
          view.lightBeacon(e.cp.id);
          this.audio.cue('checkpoint');
          hud.warn(`Relay reached: ${e.cp.name}`, 'good', 1.8);
          hud.say('checkpoint');
          break;
        case 'fork':
          hud.warn(`\u2190 ${e.left.def.name}     ${e.right.def.name} \u2192`, 'info', 4.5);
          hud.say('forkBoth', { left: e.left.def.name, right: e.right.def.name });
          break;
        case 'avalanche':
          if (e.phase === 'warn') {
            hud.warn('Avalanche above. Ride now, do not stop.', 'danger', 3.4);
            hud.sound('deep cracking overhead');
            hud.say('avalancheWarn');
            this.audio.cue('crack');
            this.audio.cue('warn');
            view.chase.kick(0.7);
            this.input.rumble(0.5, 0.9, 600);
          } else if (e.phase === 'release') {
            hud.sound('roaring, getting closer');
            hud.say('avalancheGo');
            this.audio.cue('crack');
          } else if (e.phase === 'caught') {
            hud.warn('Caught by the slide', 'danger', 2.6);
            hud.say('avalancheCaught');
          } else hud.say('avalancheClear');
          break;
        case 'whiteout':
          if (e.phase === 'incoming') {
            hud.warn('Whiteout incoming. Follow the marker lamps.', 'danger', 3.4);
            hud.sound('wind rising');
            hud.say('whiteoutSoon');
            this.audio.cue('warn');
          } else hud.say(e.phase === 'hit' ? 'whiteoutHit' : 'whiteoutClear');
          break;
        case 'cargo':
          if (e.lost > 6) hud.warn(`Cargo damaged, ${Math.round(e.left)}% left`, 'danger', 1.8);
          break;
        case 'exposure':
          hud.say(e.level === 100 ? 'cold100' : e.level === 80 ? 'cold80' : 'cold50');
          if (e.level >= 80) this.audio.cue('warn');
          break;
        case 'warmth':
          hud.say('warm');
          break;
        case 'edge':
          if (e.edge.id === 'hollow-apron') hud.say(run.crashes === 0 ? 'finishClean' : 'finishRough');
          break;
        case 'finish':
          this.audio.cue('arrive');
          hud.warn('Iron Hollow. Delivered.', 'good', 3);
          break;
        case 'collapse':
          hud.warn('You have collapsed. Rescue is on the way.', 'danger', 4);
          break;
      }
    }
  }

  private ending(run: Run, dt: number): void {
    const fx = this.view!.pipe.fx;
    if (!run.finished && !run.failed) {
      fx.fade = Math.max(0, fx.fade - dt * 1.4);
      return;
    }
    this.phase = 'ending';
    this.touch.show(false);
    this.endT += dt;
    fx.fadeColor.set(run.failed ? 0xdbe5ec : 0x05080b);
    fx.fade = Math.min(1, Math.max(0, (this.endT - 1.7) / 1));
    if (this.endT < 2.9) return;
    const result = run.result();
    this.hud.show(false);
    this.run = null;
    this.phase = 'menu';
    this.input.menuMode = true;
    this.audio.playMusic('hub');
    this.conclude(run, result);
  }

  private conclude(run: Run, result: RunResult): void {
    if (run.config.mode === 'free') {
      const before = this.save?.stats.bestStyle[result.route] ?? 0;
      const record = !!this.save && recordStyle(this.save, result);
      if (record) this.persist();
      this.screens.freeSummary(result, record, before);
      return;
    }
    const save = this.save!;
    const offer = this.offer!;
    if (run.failed) {
      applyFailure(save, offer, result);
      this.offer = null;
      this.persist();
      this.screens.collapsed(offer);
      return;
    }
    const pay: Settlement = applyDelivery(save, offer, result);
    this.offer = null;
    this.persist();
    this.audio.cue('paid');
    this.screens.debrief(offer, result, pay);
  }

  demo(): void {
    if (this.run && this.world) this.autopilot = this.autopilot ? null : new Autopilot(this.world, HARROW_FACE.routes[this.run.config.route].edges, 0.7);
  }
}

/** Yields long enough for the browser to repaint, with a timer fallback for hidden tabs. */
const nextPaint = (): Promise<void> =>
  new Promise((res) => {
    let done = false;
    const go = (): void => {
      if (!done) {
        done = true;
        res();
      }
    };
    requestAnimationFrame(() => setTimeout(go, 0));
    setTimeout(go, 120);
  });
