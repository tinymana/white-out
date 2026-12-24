import type { InputHub, TouchState } from '../input/input';
import { h } from './dom';

/** Landscape touch layout: floating steering pad on the left, actions under the right thumb. */
export class TouchControls {
  readonly el: HTMLElement;
  private readonly pad: HTMLElement;
  private readonly knob: HTMLElement;
  private id: number | null = null;
  private ox = 0;
  private oy = 0;

  constructor(
    private readonly input: InputHub,
    onPause: () => void,
    onReset: () => void,
  ) {
    this.knob = h('div.knob');
    this.pad = h('div.pad', {}, this.knob);
    const zone = h('div.pad-zone', { 'aria-label': 'Steering. Drag sideways to turn, up to tuck, down to brake.' }, this.pad);
    const btn = (cls: string, label: string, key: 'jump' | 'boost' | 'grab'): HTMLElement => {
      const b = h(`div.tbtn.${cls}` as 'div', { role: 'button', 'aria-label': label }, h('span', { text: label }));
      const set = (v: boolean) => (e: PointerEvent) => {
        e.preventDefault();
        if (v) b.setPointerCapture(e.pointerId);
        this.input.touch[key] = v;
        this.input.use('touch');
        b.classList.toggle('on', v);
      };
      b.addEventListener('pointerdown', set(true));
      b.addEventListener('pointerup', set(false));
      b.addEventListener('pointercancel', set(false));
      return b;
    };
    this.el = h(
      'div.touch', { hidden: true },
      zone,
      btn('jump', 'Jump', 'jump'), btn('boost', 'Boost', 'boost'), btn('grab', 'Grab', 'grab'),
      h('div.tsmall', {}, h('button.tpause', { onclick: onPause, 'aria-label': 'Pause' }, 'Pause'), h('button.treset', { onclick: onReset, 'aria-label': 'Back to last relay' }, 'Relay')),
    );
    const t: TouchState = this.input.touch;
    zone.addEventListener('pointerdown', (e) => {
      if (this.id !== null) return;
      e.preventDefault();
      this.id = e.pointerId;
      zone.setPointerCapture(e.pointerId);
      const r = zone.getBoundingClientRect();
      this.ox = e.clientX;
      this.oy = e.clientY;
      this.pad.style.left = `${e.clientX - r.left}px`;
      this.pad.style.top = `${e.clientY - r.top}px`;
      this.pad.classList.add('live');
      this.input.use('touch');
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.id) return;
      const R = Math.max(38, Math.min(64, window.innerHeight * 0.15));
      const dx = Math.max(-1, Math.min(1, (e.clientX - this.ox) / R));
      const dy = Math.max(-1, Math.min(1, (e.clientY - this.oy) / R));
      const a = Math.abs(dx);
      t.x = a < 0.07 ? 0 : Math.sign(dx) * (0.6 * a + 0.4 * a * a);
      t.y = dy;
      this.knob.style.transform = `translate(${dx * R * 0.72}px, ${dy * R * 0.72}px)`;
    });
    const end = (e: PointerEvent): void => {
      if (e.pointerId !== this.id) return;
      this.id = null;
      t.x = t.y = 0;
      this.knob.style.transform = '';
      this.pad.classList.remove('live');
      this.pad.style.left = '';
      this.pad.style.top = '';
    };
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);
  }

  show(on: boolean): void {
    this.el.hidden = !on;
  }
}
