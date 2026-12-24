import type { FactionId } from './factions';
import type { WeatherKind } from '../sim/weather';

export interface CargoDef {
  id: string;
  name: string;
  kg: number;
  /** 0 robust .. 1 fragile. */
  fragility: number;
  note: string;
}

export interface ContractTemplate {
  id: string;
  title: string;
  client: string;
  faction: FactionId;
  from: string;
  to: string;
  cargo: CargoDef;
  /** Seconds allowed. */
  deadline: number;
  pay: number;
  rep: number;
  /** Weather the template can roll. */
  weather: WeatherKind[];
  brief: string;
  /** Shown on delivery, by outcome. */
  thanks: string;
  damaged: string;
  /** Template is only offered after this many completed deliveries. */
  minDeliveries?: number;
  once?: boolean;
}

export const CONTRACTS: readonly ContractTemplate[] = [
  {
    id: 'insulin-run',
    title: 'Twelve vials, no shaking',
    client: 'Ines Okafor, Lantern Relief',
    faction: 'relief',
    from: 'frostgate',
    to: 'iron-hollow',
    cargo: { id: 'insulin', name: 'Insulin, 12 vials', kg: 2, fragility: 0.75, note: 'Glass. Hates landings.' },
    deadline: 260,
    pay: 170,
    rep: 6,
    weather: ['calm'],
    brief: 'Iron Hollow has nineteen people on insulin and four days of it. The ore lift only carries ore. You carry this.',
    thanks: 'The medic counts the vials twice, then once more because she can.',
    damaged: 'The medic holds a cracked vial up to the light and says nothing for a while.',
    once: true,
  },
  {
    id: 'bore-gears',
    title: 'Teeth for the Bore',
    client: 'Foreman Dagny Holt',
    faction: 'hollow',
    from: 'frostgate',
    to: 'iron-hollow',
    cargo: { id: 'gears', name: 'Drill gear set', kg: 19, fragility: 0.2, note: 'Heavy. Nearly indestructible. So is Holt.' },
    deadline: 235,
    pay: 150,
    rep: 4,
    weather: ['calm', 'gusty'],
    brief: 'The Bore stripped a planetary set and the whole Hollow is on candle power. Bring teeth.',
    thanks: 'Holt weighs the case in one hand. "Good. You are still alive too."',
    damaged: 'Holt turns a chipped gear over. "I can file that. I cannot file you. Slow down."',
  },
  {
    id: 'seed-stock',
    title: 'Seed stock, keep upright',
    client: 'Lantern Relief growhouse',
    faction: 'relief',
    from: 'frostgate',
    to: 'iron-hollow',
    cargo: { id: 'seedlings', name: 'Potato slips, 40 trays', kg: 9, fragility: 0.55, note: 'Alive, for now.' },
    deadline: 245,
    pay: 185,
    rep: 5,
    weather: ['calm', 'gusty'],
    brief: 'Forty trays of potato slips for the Hollow growhouse. They have to arrive looking like plants.',
    thanks: 'Someone has already drawn a smiling potato on the growhouse door.',
    damaged: 'About half the slips are now mash. The growhouse calls it "a head start".',
    minDeliveries: 1,
  },
  {
    id: 'almanac-drive',
    title: 'One drive, no questions',
    client: 'Unsigned',
    faction: 'almanac',
    from: 'frostgate',
    to: 'iron-hollow',
    cargo: { id: 'drive', name: 'Sealed data drive', kg: 1, fragility: 0.4, note: 'Label reads: SURFACE TEMPS 2071-2094.' },
    deadline: 200,
    pay: 260,
    rep: 6,
    weather: ['gusty', 'storm'],
    brief: 'No name, no return address, double rate. The label is a set of dates and the word "surface".',
    thanks: 'A miner you have never met takes it, checks the seal and walks away without a receipt.',
    damaged: 'The seal is cracked. The miner looks at it, then at you, then leaves faster than he arrived.',
    minDeliveries: 1,
  },
  {
    id: 'meridian-cells',
    title: 'Thermal cells, insured',
    client: 'Meridian Thermal, Logistics',
    faction: 'meridian',
    from: 'frostgate',
    to: 'iron-hollow',
    cargo: { id: 'cells', name: 'Thermal cells, 6 units', kg: 14, fragility: 0.65, note: 'Do not puncture. Do not ask why.' },
    deadline: 220,
    pay: 230,
    rep: 5,
    weather: ['gusty', 'storm'],
    brief: 'Meridian pays on time and to the credit. The manifest says six cells. The crate has room for eight.',
    thanks: 'A Meridian clerk stamps the form. The form thanks you for your continued compliance.',
    damaged: 'A Meridian clerk photographs each dent. You will be hearing from a department.',
    minDeliveries: 2,
  },
];

export const contractById = (id: string): ContractTemplate | undefined => CONTRACTS.find((c) => c.id === id);
