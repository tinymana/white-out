import { HARROW_FACE, type RouteId } from '../data/mountain';
import { clamp } from '../sim/math';
import type { World } from '../sim/obstacles';
import { SUN_DIR } from '../sim/terrain';

const PAD_X = 34;
/** Ink colours tuned for the pale map sheet, darker than their in-world lamp colours. */
export const ROUTE_INK: Record<RouteId, string> = { safe: '#0b7f8c', standard: '#b2600a', dangerous: '#c22d14' };
const DASH: Record<RouteId, number[]> = { safe: [], standard: [14, 6], dangerous: [4, 5] };

/**
 * Survey sheet drawn from the live heightfield: real hillshade, real contours
 * and the exact route centrelines the game rides. Downhill runs left to right.
 */
export class RouteMap {
  readonly canvas = document.createElement('canvas');
  private readonly base = document.createElement('canvas');
  private readonly W = 1240;
  private readonly H = 560;
  private readonly sx: number;
  private readonly cx: number;
  private readonly midX: number;
  private readonly sy: number;

  constructor(private readonly world: World) {
    this.canvas.width = this.base.width = this.W;
    this.canvas.height = this.base.height = this.H;
    this.canvas.className = 'map-sheet';
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'Contour map of Harrow Face showing the three routes from Frostgate to Iron Hollow');
    const len = HARROW_FACE.nodes[HARROW_FACE.nodes.length - 1].d;
    this.sx = (this.W - PAD_X * 2 - 40) / len;
    this.cx = PAD_X + 20;
    this.sy = Math.max(this.sx * 1.12, this.H / (world.terrain.maxX - world.terrain.minX - 24));
    this.midX = (world.terrain.minX + world.terrain.maxX) / 2;
    this.drawBase();
  }

  /** World to sheet. Rider's right is down the page, as seen from above. */
  private pt(x: number, z: number): [number, number] {
    return [this.cx + -z * this.sx, this.H / 2 + (x - this.midX) * this.sy];
  }

  private drawBase(): void {
    const g = this.base.getContext('2d')!;
    const { W, H } = this;
    const t = this.world.terrain;
    const img = g.createImageData(W, H);
    const hs = new Float32Array((W + 1) * (H + 1));
    for (let j = 0; j <= H; j++) {
      for (let i = 0; i <= W; i++) {
        const z = -(i - this.cx) / this.sx;
        const x = (j - H / 2) / this.sy + this.midX;
        hs[j * (W + 1) + i] = t.gridHeight(clamp(x, t.minX + 6, t.maxX - 6), clamp(z, t.minZ + 6, t.maxZ - 6));
      }
    }
    for (let j = 0; j < H; j++) {
      for (let i = 0; i < W; i++) {
        const o = j * (W + 1) + i;
        const h = hs[o];
        const dz = -(hs[o + 1] - h) * this.sx;
        const dx = (hs[o + W + 1] - h) * this.sy;
        const l = 1 / Math.hypot(dx, dz, 1);
        const s = clamp((-dx * SUN_DIR.x + SUN_DIR.y - dz * SUN_DIR.z) * l, 0, 1);
        let r = 196 + s * 44;
        let gr = 208 + s * 38;
        let b = 216 + s * 34;
        const steep = clamp((1 - l) * 2.2 - 0.45, 0, 1);
        r -= steep * 52;
        gr -= steep * 46;
        b -= steep * 40;
        const c0 = Math.floor(h / 20);
        const line = c0 !== Math.floor(hs[o + 1] / 20) || c0 !== Math.floor(hs[o + W + 1] / 20);
        if (line) {
          const major = Math.max(c0, Math.floor(hs[o + 1] / 20), Math.floor(hs[o + W + 1] / 20)) % 5 === 0;
          const k = major ? 0.5 : 0.22;
          r = r * (1 - k) + 62 * k;
          gr = gr * (1 - k) + 86 * k;
          b = b * (1 - k) + 104 * k;
        }
        const q = (j * W + i) * 4;
        img.data[q] = r;
        img.data[q + 1] = gr;
        img.data[q + 2] = b;
        img.data[q + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    // Forest stipple straight from the placed trees.
    g.fillStyle = 'rgba(28,66,60,0.5)';
    for (let i = 0; i < this.world.trees.length; i += 2) {
      const tr = this.world.trees[i];
      const [x, y] = this.pt(tr.x, tr.z);
      g.fillRect(x, y, 1.6, 1.6);
    }
    g.fillStyle = '#1d2a33';
    for (const tw of this.world.towers) {
      const [x, y] = this.pt(tw.x, tw.z);
      g.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
  }

  /** Jumps as ticks and rails as bars, so a trick line can be planned from the hub. */
  private features(g: CanvasRenderingContext2D): void {
    g.fillStyle = '#6a2fc4';
    g.strokeStyle = '#6a2fc4';
    for (const k of this.world.terrain.kickers) {
      const [x, y] = this.pt(k.x, k.z);
      g.beginPath();
      g.moveTo(x - 5, y + 5);
      g.lineTo(x + 6, y);
      g.lineTo(x - 5, y - 5);
      g.fill();
    }
    g.lineWidth = 4;
    g.lineCap = 'butt';
    for (const r of this.world.rails) {
      const [x, y] = this.pt(r.ax, r.az);
      const [x2, y2] = this.pt(r.ax + r.ux * r.len, r.az + r.uz * r.len);
      g.beginPath();
      g.moveTo(x - 2, y);
      g.lineTo(x2 + 2, y2);
      g.stroke();
    }
    g.lineCap = 'round';
  }

  draw(selected: RouteId | null): void {
    const g = this.canvas.getContext('2d')!;
    g.setLineDash([]);
    g.drawImage(this.base, 0, 0);
    const graph = this.world.graph;
    const trace = (id: RouteId): void => {
      g.beginPath();
      let first = true;
      for (const eid of HARROW_FACE.routes[id].edges) {
        const e = graph.edge(eid);
        for (let i = 0; i < e.n; i += 2) {
          const [x, y] = this.pt(e.x[i], e.z[i]);
          if (first) g.moveTo(x, y);
          else g.lineTo(x, y);
          first = false;
        }
      }
    };
    g.lineJoin = 'round';
    g.lineCap = 'round';
    const order = (['safe', 'standard', 'dangerous'] as RouteId[]).sort((a, b) => (a === selected ? 1 : 0) - (b === selected ? 1 : 0));
    for (const id of order) {
      const on = id === selected;
      trace(id);
      g.setLineDash([]);
      g.strokeStyle = on ? 'rgba(244,249,251,0.95)' : 'rgba(244,249,251,0.55)';
      g.lineWidth = on ? 12 : 6;
      g.stroke();
      g.setLineDash(DASH[id]);
      g.strokeStyle = ROUTE_INK[id];
      g.globalAlpha = on || !selected ? 1 : 0.8;
      g.lineWidth = on ? 7 : 4;
      g.stroke();
      g.globalAlpha = 1;
    }
    g.setLineDash([]);
    this.features(g);
    // Named trails sit on a plate beside the line.
    const label = (edge: string, t: number, dy: number, id: RouteId): void => {
      const e = graph.edge(edge);
      const o = e.offset(e.length * t, 0);
      const [x, y] = this.pt(o.x, o.z);
      const name = HARROW_FACE.routes[id].name;
      const on = id === selected;
      g.font = `${on ? 700 : 600} ${on ? 27 : 23}px "Saira Condensed", sans-serif`;
      const w = g.measureText(name).width;
      g.fillStyle = on ? ROUTE_INK[id] : 'rgba(232,240,244,0.9)';
      g.fillRect(x - w / 2 - 9, y + dy - 17, w + 18, 34);
      g.fillStyle = on ? '#f4f9fb' : ROUTE_INK[id];
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(name, x, y + dy + 1);
    };
    label('pilgrim-upper', 0.5, -38, 'safe');
    label('pylon-line', 0.52, -34, 'standard');
    label('widows-throat', 0.5, 40, 'dangerous');
    const spot = (node: string, name: string, align: CanvasTextAlign): void => {
      const n = graph.node(node);
      const [x, y] = this.pt(n.x, -n.d);
      g.fillStyle = '#131c23';
      g.fillRect(x - 8, y - 8, 16, 16);
      g.font = '700 30px "Saira Condensed", sans-serif';
      g.textAlign = align;
      g.strokeStyle = 'rgba(236,243,246,0.95)';
      g.lineWidth = 6;
      const tx = align === 'left' ? x - 10 : x + 12;
      g.strokeText(name, tx, y - 30);
      g.fillText(name, tx, y - 30);
      g.font = '500 20px "Saira Condensed", sans-serif';
      g.strokeText(`${n.y} m`, tx, y + 30);
      g.fillText(`${n.y} m`, tx, y + 30);
    };
    spot('S', 'Frostgate', 'left');
    spot('E', 'Iron Hollow', 'right');
    // Scale bar.
    const k = 500 * this.sx;
    g.fillStyle = '#131c23';
    g.fillRect(this.W - k - 26, this.H - 26, k, 4);
    g.font = '500 19px "Saira Condensed", sans-serif';
    g.textAlign = 'right';
    g.fillText('500 m, contours every 20 m', this.W - 26, this.H - 42);
  }
}
