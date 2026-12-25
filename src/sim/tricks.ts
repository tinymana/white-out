import { COMBO, flipPoints, GRABS, POINTS, spinPoints, type DareDef, type GrabKind } from '../data/tricks';

export type LandGrade = 'perfect' | 'clean' | 'sketchy';

/** What a rider did between take-off and landing. */
export interface AirTrick {
  name: string;
  points: number;
  spin: number;
  flips: number;
  grabs: GrabKind[];
}

export interface AirState {
  /** Radians, signed. */
  spun: number;
  flip: number;
  grabs: readonly { kind: GrabKind; t: number }[];
  air: number;
  fromSwitch: boolean;
}

/** Names and values the current rotation. `settle` rounds to the landing; otherwise it counts completed turns for the live readout. */
export function readAir(s: AirState, settle: boolean): AirTrick | null {
  const turn = Math.abs(s.spun) / Math.PI;
  const roll = Math.abs(s.flip) / (Math.PI * 2);
  const halves = settle ? Math.round(turn) : Math.floor(turn + 0.12);
  const flips = settle ? Math.round(roll) : Math.floor(roll + 0.08);
  const parts: string[] = [];
  let pts = 0;
  const count = flips > 2 ? 'Triple ' : flips > 1 ? 'Double ' : '';
  if (flips > 0 && halves > 0) parts.push(`${count}${s.flip > 0 ? 'Misty' : 'Rodeo'} ${halves * 180}`);
  else if (flips > 0) parts.push(`${count}${s.flip > 0 ? 'Frontflip' : 'Backflip'}`);
  else if (halves > 0) parts.push(String(halves * 180));
  if (flips > 0) pts += flipPoints(flips);
  if (halves > 0) pts += spinPoints(halves);
  const done = s.grabs.filter((g) => g.t > 0.1);
  if (done.length) {
    parts.push(done.map((g) => (g.t > POINTS.tweakAfter ? `tweaked ${GRABS[g.kind].name}` : GRABS[g.kind].name)).join(' to '));
    for (const g of done) pts += POINTS.grab + Math.min(1.8, g.t) * POINTS.grabHold;
  }
  if (!parts.length) {
    if (s.air < 0.7) return null;
    parts.push(s.air > 1.7 ? 'Huge air' : s.air > 1.15 ? 'Big air' : 'Air');
  } else if (s.fromSwitch) {
    parts.unshift('Switch');
    pts *= POINTS.switchBonus;
  }
  pts += Math.min(3, s.air) * POINTS.air;
  const name = parts.join(' ');
  return { name: name[0].toUpperCase() + name.slice(1), points: Math.round(pts / 10) * 10, spin: halves * 180, flips, grabs: done.map((g) => g.kind) };
}

export type TrickSource = 'air' | 'rail' | 'press' | 'close';

export interface Scored {
  name: string;
  points: number;
  source: TrickSource;
  grade: LandGrade | null;
  links: number;
  mult: number;
  chain: number;
}

/**
 * Keeps score for one run. Tricks join a chain whose value is the sum of its
 * tricks times the number of links. The chain banks when it goes quiet and is
 * lost in a crash, so every extra trick is a decision.
 */
export class TrickBook {
  /** Banked points. */
  total = 0;
  chain = 0;
  links = 0;
  timer = 0;
  bestCombo = 0;
  grindMetres = 0;
  best: { name: string; points: number } | null = null;
  dareDone = false;
  private readonly seen = new Map<string, number>();
  private maxSpin = 0;
  private anyFlip = false;
  private maxLinks = 0;
  private readonly grabs = new Set<GrabKind>();

  constructor(readonly dare: DareDef | null = null) {}

  get mult(): number {
    return Math.min(COMBO.maxMult, Math.max(1, this.links));
  }

  /** What the open chain would bank right now. */
  get pending(): number {
    return Math.round(this.chain * this.mult);
  }

  add(name: string, raw: number, source: TrickSource, grade: LandGrade | null = null): Scored {
    // "Switch 180 Indy" and "180 Indy" are different tricks; the same one twice is worth less.
    const n = this.seen.get(name) ?? 0;
    if (source !== 'close') this.seen.set(name, n + 1);
    const fresh = source === 'close' ? 1 : Math.max(POINTS.repeatFloor, POINTS.repeat ** n);
    const g = grade === 'perfect' ? POINTS.perfect : grade === 'sketchy' ? POINTS.sketchy : 1;
    const points = Math.max(10, Math.round((raw * fresh * g) / 10) * 10);
    this.chain += points;
    if (source !== 'close' || this.links === 0) this.links++;
    this.timer = COMBO.window;
    this.maxLinks = Math.max(this.maxLinks, this.links);
    if (source !== 'close' && (!this.best || points > this.best.points)) this.best = { name, points };
    return { name, points, source, grade, links: this.links, mult: this.mult, chain: this.pending };
  }

  landed(t: AirTrick, grade: LandGrade): Scored {
    this.maxSpin = Math.max(this.maxSpin, t.spin);
    if (t.flips > 0) this.anyFlip = true;
    for (const k of t.grabs) this.grabs.add(k);
    return this.add(t.name, t.points, 'air', grade);
  }

  /** Returns points when the chain banks this step. */
  step(dt: number, holding: boolean, carving: boolean): { points: number; links: number } | null {
    if (this.links === 0 || holding) return null;
    this.timer -= dt * (carving ? COMBO.carveDecay : 1);
    return this.timer <= 0 ? this.bank() : null;
  }

  bank(): { points: number; links: number } | null {
    if (this.links === 0) return null;
    const out = { points: this.pending, links: this.links };
    this.total += out.points;
    this.bestCombo = Math.max(this.bestCombo, out.points);
    this.chain = this.links = this.timer = 0;
    return out;
  }

  /** A crash drops the open chain. Banked points are safe. */
  bust(): number {
    const lost = this.pending;
    this.chain = this.links = this.timer = 0;
    return lost;
  }

  /** True exactly once, when the dare is first met. */
  checkDare(): boolean {
    if (!this.dare || this.dareDone) return false;
    const c = this.dare.check;
    const met =
      c.kind === 'spin' ? this.maxSpin >= c.min
      : c.kind === 'flip' ? this.anyFlip
      : c.kind === 'grab' ? (c.grab ? this.grabs.has(c.grab) : this.grabs.size > 0)
      : c.kind === 'grind' ? this.grindMetres >= c.metres
      : c.kind === 'chain' ? this.maxLinks >= c.links
      : c.kind === 'combo' ? this.bestCombo >= c.points
      : this.total >= c.points;
    if (met) this.dareDone = true;
    return met;
  }
}
