/** Trick names and point values. Scores are arcade-sized so a good line reads as a good line. */

export type GrabKind = 'indy' | 'melon' | 'stale' | 'nose' | 'tail';

export const GRABS: Record<GrabKind, { name: string; how: string }> = {
  indy: { name: 'Indy', how: 'Grab' },
  melon: { name: 'Melon', how: 'Grab, then left' },
  stale: { name: 'Stalefish', how: 'Grab, then right' },
  nose: { name: 'Nose grab', how: 'Grab, then up' },
  tail: { name: 'Tail grab', how: 'Grab, then down' },
};

export const POINTS = {
  /** Per second of air, on every real jump. */
  air: 120,
  grab: 150,
  grabHold: 260,
  tweakAfter: 0.95,
  switchBonus: 1.2,
  /** Rail metres. */
  grind: 45,
  slide: 75,
  /** Board press, per second, capped so it links tricks rather than replacing them. */
  press: 170,
  pressMax: 1.6,
  closeCall: 120,
  perfect: 1.3,
  sketchy: 0.5,
  /** Each repeat of the same trick in one run is worth this much of the last. */
  repeat: 0.8,
  repeatFloor: 0.3,
} as const;

/** 180, 360, 540... climbs faster than linear so holding on is worth it. */
export const spinPoints = (halves: number): number => halves * 150 + halves * halves * 50;
export const flipPoints = (n: number): number => n * 700 + n * (n - 1) * 400;

export const COMBO = {
  /** Seconds to start the next trick before the chain banks. */
  window: 3.2,
  /** A clean carve keeps the chain alive much longer. */
  carveDecay: 0.32,
  maxMult: 8,
} as const;

export type DareCheck =
  | { kind: 'spin'; min: number }
  | { kind: 'flip' }
  | { kind: 'grab'; grab?: GrabKind }
  | { kind: 'grind'; metres: number }
  | { kind: 'chain'; links: number }
  | { kind: 'combo'; points: number }
  | { kind: 'style'; points: number };

export interface DareDef {
  id: string;
  text: string;
  who: string;
  pay: number;
  check: DareCheck;
  minDeliveries?: number;
}

/** Optional side bets. Missing one never costs anything. */
export const DARES: readonly DareDef[] = [
  { id: 'any-grab', text: 'Land any grab', who: 'Teo', pay: 20, check: { kind: 'grab' } },
  { id: 'spin-360', text: 'Land a 360', who: 'Pike', pay: 30, check: { kind: 'spin', min: 360 } },
  { id: 'grind-15', text: 'Grind 15 metres of rail', who: 'Pike', pay: 30, check: { kind: 'grind', metres: 15 } },
  { id: 'chain-3', text: 'Link 3 tricks in one combo', who: 'Odalys', pay: 35, check: { kind: 'chain', links: 3 } },
  { id: 'style-4k', text: 'Score 4,000 style', who: 'The lift crew', pay: 40, check: { kind: 'style', points: 4000 }, minDeliveries: 1 },
  { id: 'any-flip', text: 'Land a flip', who: 'Teo', pay: 45, check: { kind: 'flip' }, minDeliveries: 1 },
  { id: 'spin-540', text: 'Land a 540', who: 'Pike', pay: 50, check: { kind: 'spin', min: 540 }, minDeliveries: 1 },
  { id: 'combo-5k', text: 'Bank a 5,000 point combo', who: 'The lift crew', pay: 60, check: { kind: 'combo', points: 5000 }, minDeliveries: 2 },
  { id: 'style-12k', text: 'Score 12,000 style', who: 'Odalys', pay: 80, check: { kind: 'style', points: 12000 }, minDeliveries: 3 },
];

export const dareById = (id: string): DareDef | undefined => DARES.find((d) => d.id === id);
