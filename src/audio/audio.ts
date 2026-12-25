import { clamp01, damp } from '../sim/math';
import type { Run } from '../sim/run';
import type { Settings } from '../state/settings';

export type Cue = 'ui' | 'confirm' | 'deny' | 'jump' | 'land' | 'landHard' | 'crash' | 'checkpoint' | 'warn' | 'trick' | 'arrive' | 'paid' | 'crack' | 'rail' | 'bank';

/**
 * Every sound is synthesised in the browser from noise and oscillators, so the
 * game ships no audio files. A licensed music track can be dropped in through
 * public/asset-manifest.json (slot "music.ride" or "music.hub").
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private wind!: GainNode;
  private ride!: GainNode;
  private cues!: GainNode;
  private windG!: GainNode;
  private windF!: BiquadFilterNode;
  private howlG!: GainNode;
  private howlF!: BiquadFilterNode;
  private glideG!: GainNode;
  private glideF!: BiquadFilterNode;
  private carveG!: GainNode;
  private carveF!: BiquadFilterNode;
  private iceG!: GainNode;
  private jetG!: GainNode;
  private grindG!: GainNode;
  private rumbleG!: GainNode;
  private noise!: AudioBuffer;
  private track: HTMLAudioElement | null = null;
  private trackUrl = '';
  private readonly tracks: Partial<Record<'ride' | 'hub', string>> = {};

  constructor(private settings: Settings) {}

  setTracks(t: Partial<Record<'ride' | 'hub', string>>): void {
    Object.assign(this.tracks, t);
  }

  /** Browsers only allow audio after a gesture; safe to call on every click. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
      return;
    }
    const AC = window.AudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
    } catch {
      return;
    }
    this.build(this.ctx);
    this.configure(this.settings);
  }

  private build(c: AudioContext): void {
    const gain = (to: AudioNode, v = 0): GainNode => {
      const g = c.createGain();
      g.gain.value = v;
      g.connect(to);
      return g;
    };
    const lim = c.createDynamicsCompressor();
    lim.threshold.value = -14;
    lim.ratio.value = 8;
    lim.connect(c.destination);
    this.master = gain(lim, 0.8);
    this.wind = gain(this.master, 1);
    this.ride = gain(this.master, 1);
    this.cues = gain(this.master, 1);

    const len = c.sampleRate * 4;
    this.noise = c.createBuffer(1, len, c.sampleRate);
    const d = this.noise.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      // Slightly pink so it sounds like air, not static.
      b0 = 0.985 * b0 + w * 0.12;
      b1 = 0.86 * b1 + w * 0.22;
      d[i] = (b0 + b1 + w * 0.28) * 0.6;
    }
    const loop = (type: BiquadFilterType, f: number, q: number, to: GainNode, rate = 1): BiquadFilterNode => {
      const s = c.createBufferSource();
      s.buffer = this.noise;
      s.loop = true;
      s.playbackRate.value = rate;
      const fl = c.createBiquadFilter();
      fl.type = type;
      fl.frequency.value = f;
      fl.Q.value = q;
      s.connect(fl);
      fl.connect(to);
      s.start(0, Math.random() * 3);
      return fl;
    };
    this.windG = gain(this.wind);
    this.windF = loop('lowpass', 420, 0.4, this.windG, 0.8);
    this.howlG = gain(this.wind);
    this.howlF = loop('bandpass', 520, 9, this.howlG, 0.6);
    this.glideG = gain(this.ride);
    this.glideF = loop('bandpass', 900, 0.6, this.glideG);
    this.carveG = gain(this.ride);
    this.carveF = loop('highpass', 1800, 0.5, this.carveG, 1.1);
    this.iceG = gain(this.ride);
    loop('bandpass', 3100, 3.2, this.iceG, 1.3);
    this.grindG = gain(this.ride);
    loop('bandpass', 1750, 7, this.grindG, 0.9);
    loop('bandpass', 640, 5, this.grindG, 0.6);
    this.jetG = gain(this.ride);
    loop('lowpass', 700, 1.2, this.jetG, 0.7);
    this.rumbleG = gain(this.wind);
    loop('lowpass', 95, 1.4, this.rumbleG, 0.4);
  }

  configure(s: Settings): void {
    this.settings = s;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(s.mute ? 0 : s.volMaster, t, 0.05);
    this.wind.gain.setTargetAtTime(s.volWind, t, 0.05);
    this.ride.gain.setTargetAtTime(s.volRide, t, 0.05);
    this.cues.gain.setTargetAtTime(s.volCues, t, 0.05);
    if (this.track) this.track.volume = s.mute ? 0 : clamp01(s.volMusic * s.volMaster);
  }

  private slew(p: AudioParam, v: number, dt: number, rate = 10): void {
    p.value += (v - p.value) * damp(rate, dt);
  }

  update(run: Run | null, dt: number, active: boolean): void {
    if (!this.ctx) return;
    const r = active ? run?.rider : undefined;
    if (!r || !run) {
      for (const g of [this.glideG, this.carveG, this.iceG, this.jetG, this.grindG, this.rumbleG, this.howlG]) this.slew(g.gain, 0, dt, 6);
      this.slew(this.windG.gain, 0.05, dt, 1.5);
      return;
    }
    const sp = clamp01(r.speed / 36);
    const w = run.weather;
    const blow = clamp01(Math.hypot(w.wind.x, w.wind.z) / 22);
    this.slew(this.windG.gain, 0.07 + sp * sp * 0.5 + blow * 0.3 + (r.grounded ? 0 : 0.08), dt);
    this.slew(this.windF.frequency, 260 + sp * 1300 + blow * 380, dt);
    this.slew(this.howlG.gain, w.whiteout * 0.34 + blow * 0.09, dt, 3);
    this.slew(this.howlF.frequency, 430 + blow * 420 + Math.sin(run.time * 0.9) * 90, dt, 2);
    const on = r.grounded && !r.crashed && !r.rail ? 1 : 0;
    this.slew(this.grindG.gain, r.rail ? 0.5 + sp * 0.8 : 0, dt, 26);
    const ice = r.surface.ice;
    this.slew(this.glideG.gain, on * sp * (0.26 - ice * 0.12), dt, 16);
    this.slew(this.glideF.frequency, 500 + sp * 1200, dt);
    const edge = Math.max(r.skid, r.carve * 0.55) * clamp01(r.speed / 12) + (r.crashed ? clamp01(r.speed / 9) : 0);
    this.slew(this.carveG.gain, (on || r.crashed ? 1 : 0) * edge * 0.55 * (1 - ice * 0.6), dt, 20);
    this.slew(this.carveF.frequency, 2600 - r.skid * 1700, dt, 14);
    this.slew(this.iceG.gain, on * ice * (0.05 + edge * 0.4) * clamp01(r.speed / 10), dt, 18);
    this.slew(this.jetG.gain, r.boosting ? 0.75 : 0, dt, 14);
    const a = run.avalanche;
    const near = a.phase === 'warn' ? 0.55 : a.phase === 'active' ? clamp01(1.25 - a.gap / 190) : 0;
    this.slew(this.rumbleG.gain, near * 2.2, dt, 3);
  }

  private tone(f0: number, f1: number, dur: number, type: OscillatorType, vol: number, at = 0): void {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime + at;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.cues);
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  private puff(freq: number, dur: number, vol: number, type: BiquadFilterType = 'lowpass', at = 0): void {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime + at;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(40, freq * 0.3), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f);
    f.connect(g);
    g.connect(this.ride);
    s.start(t, Math.random() * 2, dur + 0.05);
  }

  cue(k: Cue, power = 1): void {
    if (!this.ctx) return;
    switch (k) {
      case 'ui': this.tone(620, 540, 0.05, 'triangle', 0.05); break;
      case 'confirm': this.tone(392, 392, 0.07, 'triangle', 0.09); this.tone(587, 587, 0.12, 'triangle', 0.09, 0.07); break;
      case 'deny': this.tone(210, 160, 0.16, 'square', 0.05); break;
      case 'jump': this.puff(1500, 0.16, 0.35 * power, 'bandpass'); break;
      case 'land': this.puff(420, 0.22, 0.55 * power); break;
      case 'landHard': this.puff(240, 0.4, 1.1 * power); this.tone(95, 42, 0.24, 'sine', 0.32); break;
      case 'crash': this.puff(800, 0.7, 1.2); this.puff(180, 0.5, 1.2, 'lowpass', 0.05); this.tone(120, 36, 0.36, 'sine', 0.4); break;
      case 'checkpoint': this.tone(523, 523, 0.12, 'sine', 0.13); this.tone(784, 784, 0.26, 'sine', 0.13, 0.1); break;
      case 'warn': for (let i = 0; i < 3; i++) this.tone(880, 660, 0.14, 'sawtooth', 0.06, i * 0.2); break;
      // Rises a step with every link so a growing combo can be heard.
      case 'trick': {
        const f = 523 * 2 ** (Math.min(9, power - 1) / 6);
        this.tone(f, f * 1.5, 0.12, 'triangle', 0.09);
        this.tone(f * 1.5, f * 2, 0.16, 'triangle', 0.07, 0.08);
        break;
      }
      case 'rail': this.puff(2600, 0.14, 0.8, 'bandpass'); this.tone(1240, 880, 0.18, 'triangle', 0.07); break;
      case 'bank': [523, 659, 784, 1047].forEach((f, i) => this.tone(f, f, 0.14, 'triangle', 0.075 * power, i * 0.055)); break;
      case 'arrive': [262, 330, 392, 523].forEach((f, i) => this.tone(f, f, 0.5, 'triangle', 0.09, i * 0.11)); break;
      case 'paid': [784, 988, 1175].forEach((f, i) => this.tone(f, f, 0.09, 'square', 0.03, i * 0.06)); break;
      case 'crack': this.puff(2400, 0.12, 1, 'highpass'); this.puff(130, 1.4, 1.4, 'lowpass', 0.05); break;
    }
  }

  /** Plays a supplied track if one is registered; otherwise stays silent. */
  playMusic(slot: 'ride' | 'hub' | null): void {
    const url = slot ? this.tracks[slot] ?? '' : '';
    if (url === this.trackUrl) return;
    this.trackUrl = url;
    this.track?.pause();
    this.track = null;
    if (!url) return;
    const a = new Audio(url);
    a.loop = true;
    a.volume = this.settings.mute ? 0 : clamp01(this.settings.volMusic * this.settings.volMaster);
    void a.play().catch(() => undefined);
    this.track = a;
  }
}
