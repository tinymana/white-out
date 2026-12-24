/** Equipment content. Stats are multipliers unless the field name says otherwise. */

export type Slot = 'board' | 'pack' | 'suit';

export interface GearStats {
  /** Lower is faster at the top end. */
  drag: number;
  turn: number;
  grip: number;
  iceGrip: number;
  /** 0..1 powder flotation. */
  float: number;
  stability: number;
  /** Share of cargo damage that gets through. */
  cargoShock: number;
  /** 0..1 share of exposure blocked. */
  insulation: number;
  battery: number;
  /** Kilograms, slows acceleration out of turns slightly. */
  weight: number;
}

export interface GearItem {
  id: string;
  slot: Slot;
  name: string;
  maker: string;
  price: number;
  desc: string;
  gain: string[];
  cost: string[];
  stats: Partial<GearStats>;
}

export const BASE_STATS: GearStats = {
  drag: 1, turn: 1, grip: 1, iceGrip: 1, float: 0.2, stability: 1, cargoShock: 1, insulation: 0.1, battery: 100, weight: 0,
};

export const GEAR: readonly GearItem[] = [
  {
    id: 'board-salvage', slot: 'board', name: 'Salvage 156', maker: 'Frostgate Depot', price: 0,
    desc: 'Two broken boards and one good core. It goes down hills, which is most of the job.',
    gain: ['Predictable'], cost: ['Nothing special'], stats: {},
  },
  {
    id: 'board-ridgeline', slot: 'board', name: 'Ridgeline 154 Serrate', maker: 'Hollow Forge', price: 240,
    desc: 'Serrated tool-steel edges cut for the ice sheets under Pylon Line. Bites hard, drags a little.',
    gain: ['Ice grip +55%', 'Packed grip +8%', 'Turning +6%'], cost: ['Top speed -3%', 'Powder float down'],
    stats: { iceGrip: 1.55, grip: 1.08, turn: 1.06, drag: 1.07, float: 0.1 },
  },
  {
    id: 'pack-canvas', slot: 'pack', name: 'Canvas Haul', maker: 'Frostgate Depot', price: 0,
    desc: 'A bag with straps. The cargo feels every bump you do.',
    gain: ['Light'], cost: ['No padding'], stats: {},
  },
  {
    id: 'pack-foamcell', slot: 'pack', name: 'Foamcell Carrier', maker: 'Lantern Relief', price: 180,
    desc: 'Honeycomb gel frame built for moving ampoules between clinics. Heavier, and worth it.',
    gain: ['Cargo damage -45%'], cost: ['+3 kg', 'Turning -3%'],
    stats: { cargoShock: 0.55, weight: 3, turn: 0.97 },
  },
  {
    id: 'suit-patched', slot: 'suit', name: 'Patched Shell', maker: 'Frostgate Depot', price: 0,
    desc: 'Seven owners, eleven patches. The heater works if you hit it.',
    gain: ['Familiar smell'], cost: ['Draughty'], stats: {},
  },
  {
    id: 'suit-emberline', slot: 'suit', name: 'Emberline Liner', maker: 'Meridian Surplus', price: 210,
    desc: 'Corporate thermal weave with the tracking tag cut out. Larger cell, warmer core, bulkier cut.',
    gain: ['Exposure -40%', 'Battery +25%'], cost: ['Air drag +4%'],
    stats: { insulation: 0.46, battery: 125, drag: 1.04 },
  },
];

export const STARTER_GEAR: Record<Slot, string> = { board: 'board-salvage', pack: 'pack-canvas', suit: 'suit-patched' };

export const gearById = (id: string): GearItem | undefined => GEAR.find((g) => g.id === id);

/** Combines equipped items into one stat block. Multipliers multiply; absolutes override. */
export function combineStats(ids: readonly string[]): GearStats {
  const out: GearStats = { ...BASE_STATS };
  for (const id of ids) {
    const s = gearById(id)?.stats;
    if (!s) continue;
    if (s.drag) out.drag *= s.drag;
    if (s.turn) out.turn *= s.turn;
    if (s.grip) out.grip *= s.grip;
    if (s.iceGrip) out.iceGrip *= s.iceGrip;
    if (s.stability) out.stability *= s.stability;
    if (s.cargoShock) out.cargoShock *= s.cargoShock;
    if (s.float !== undefined) out.float = s.float;
    if (s.insulation !== undefined) out.insulation = s.insulation;
    if (s.battery !== undefined) out.battery = s.battery;
    if (s.weight) out.weight += s.weight;
  }
  return out;
}
