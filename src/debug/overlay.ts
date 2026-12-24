import type { Game } from '../app/game';
import type { Run } from '../sim/run';
import { h } from '../ui/dom';

/** Developer readout. Off by default; toggle in Settings, Display or with the backquote key. */
export class DebugOverlay {
  readonly el = h('pre.debug', { hidden: true });
  private on = false;
  private readonly ms: number[] = [];
  private t = 0;

  constructor(private readonly game: Game) {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Backquote' && !e.repeat && !(e.target instanceof HTMLInputElement)) {
        game.settings.debug = !game.settings.debug;
        game.applySettings();
      } else if (this.on && e.code === 'F8') game.demo();
    });
  }

  show(v: boolean): void {
    this.on = v;
    this.el.hidden = !v;
  }

  frame(ms: number): void {
    this.ms.push(ms);
    if (this.ms.length > 90) this.ms.shift();
  }

  update(run: Run): void {
    if (!this.on || ++this.t % 6) return;
    const r = run.rider;
    const v = this.game.view;
    const avg = this.ms.reduce((a, b) => a + b, 0) / Math.max(1, this.ms.length);
    const worst = Math.max(0, ...this.ms);
    let near = Infinity;
    let kind = '-';
    let count = 0;
    run.world.colliders.near(r.p.x, r.p.z, (c) => {
      count++;
      const ex = c.bx - c.ax;
      const ez = c.bz - c.az;
      const l2 = ex * ex + ez * ez;
      const t = l2 ? Math.max(0, Math.min(1, ((r.p.x - c.ax) * ex + (r.p.z - c.az) * ez) / l2)) : 0;
      const d = Math.hypot(r.p.x - c.ax - ex * t, r.p.z - c.az - ez * t) - c.r;
      if (d < near) {
        near = d;
        kind = c.kind;
      }
    });
    const f = (n: number, d = 1): string => n.toFixed(d);
    const i = v?.renderer.info.render;
    this.el.textContent = [
      `fps ${f(1000 / avg, 0)}  frame ${f(avg)} ms  worst ${f(worst)} ms  scale ${f(v?.dyn ?? 1, 2)}`,
      `draws ${i?.calls ?? 0}  tris ${Math.round((i?.triangles ?? 0) / 1000)}k`,
      `pos ${f(r.p.x)} ${f(r.p.y)} ${f(r.p.z)}  vel ${f(r.v.x)} ${f(r.v.y)} ${f(r.v.z)}  |v| ${f(r.speed)}`,
      `${r.crashed ? 'CRASH' : r.grounded ? 'ground' : `air ${f(r.airTime, 2)}s land ${f(r.timeToLand, 2)}s`}  load ${f(r.load)}g  slip ${f(r.slip * 57.3, 0)} deg  skid ${f(r.skid, 2)}  carve ${f(r.carve, 2)}`,
      `ice ${f(r.surface.ice, 2)}  powder ${f(r.surface.powder, 2)}  outside ${f(r.surface.out)} m`,
      `edge ${run.hit?.edge.id ?? '-'}  s ${f(run.hit?.s ?? 0, 0)}/${f(run.hit?.edge.length ?? 0, 0)}  lat ${f(run.hit?.lat ?? 0)}  relay "${run.checkpoint.name}"`,
      `colliders near ${count}  closest ${near === Infinity ? '-' : `${kind} ${f(near, 2)} m`}`,
      `cargo ${f(run.integrity)}  condition ${f(run.condition)}  exposure ${f(run.exposure)}  cell ${f(r.battery, 0)}`,
      `whiteout ${f(run.weather.whiteout, 2)}  vis ${f(run.weather.visibility, 0)} m  avalanche ${run.avalanche.phase} ${run.avalanche.phase === 'active' ? `${f(run.avalanche.gap, 0)} m back` : ''}`,
      `F8 demo rider ${this.game.autopilot ? 'on' : 'off'}`,
    ].join('\n');
  }
}
