import { CONTRACTS, contractById, type ContractTemplate } from '../data/contracts';
import { gearById, type GearItem } from '../data/equipment';
import { HARROW_FACE, type RouteId } from '../data/mountain';
import type { Condition, Talk } from '../data/settlements';
import { DARES, type DareDef } from '../data/tricks';
import { clamp, lerp } from '../sim/math';
import { hashString, makeRng } from '../sim/rng';
import type { RunResult } from '../sim/run';
import { planWeather, type WeatherKind, type WeatherPlan } from '../sim/weather';
import type { SaveGame } from './save';

export interface Offer {
  /** Stable for a given day, so a refresh shows the same board. */
  id: string;
  template: ContractTemplate;
  pay: number;
  deadline: number;
  weather: WeatherKind;
  seed: number;
  /** Optional side bet for showing off on the way down. */
  dare: DareDef;
}

/** Deterministic contract board for a day. Always offers at least one job. */
export function offersFor(save: SaveGame): Offer[] {
  const rng = makeRng(hashString(`${save.createdAt}:${save.day}`));
  const pool = CONTRACTS.filter((c) => c.from === 'frostgate' && (c.minDeliveries ?? 0) <= save.stats.deliveries && !(c.once && save.done[c.id]));
  const lead = pool.filter((c) => c.once);
  const rest = pool.filter((c) => !c.once);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [...lead, ...rest].slice(0, 3).map((t) => makeOffer(t, save.day, Math.floor(rng() * 1e9)));
}

export function makeOffer(t: ContractTemplate, day: number, seed: number): Offer {
  const rng = makeRng(seed);
  const weather = t.weather[Math.floor(rng() * t.weather.length)];
  const spread = lerp(0.94, 1.08, rng());
  const dare = dareFor(t, rng());
  const risk = weather === 'storm' ? 1.25 : weather === 'gusty' ? 1.1 : 1;
  return {
    id: `${t.id}@${day}#${seed}`, template: t, seed, weather, dare,
    pay: Math.round((t.pay * risk * spread) / 5) * 5,
    deadline: Math.round((t.deadline * (weather === 'storm' ? 1.15 : weather === 'gusty' ? 1.06 : 1)) / 5) * 5,
  };
}

/** Fragile, early work gets the gentle dares. The pick depends only on the offer, so it survives a refresh. */
function dareFor(t: ContractTemplate, roll: number): DareDef {
  const level = t.once ? 0 : t.minDeliveries ?? 0;
  const pool = t.once ? DARES.filter((d) => d.id === 'any-grab') : DARES.filter((d) => (d.minDeliveries ?? 0) <= level + 1);
  return pool[Math.floor(roll * pool.length)];
}

/** Style points become credits. The first few thousand matter most, levelling off at three quarters of the contract. */
export const stylePay = (style: number, base: number): number => Math.round(base * 0.75 * (1 - Math.exp(-style / 9000)));

/** Rebuilds an accepted offer from its id after a refresh. */
export function restoreOffer(id: string): Offer | null {
  const m = /^([a-z-]+)@(\d+)#(\d+)$/.exec(id);
  const t = m ? contractById(m[1]) : undefined;
  return m && t ? makeOffer(t, Number(m[2]), Number(m[3])) : null;
}

export const offerWeather = (o: Offer): WeatherPlan => planWeather(o.weather, o.seed);

export interface PayLine {
  label: string;
  amount: number;
}

export interface Settlement {
  lines: PayLine[];
  total: number;
  rep: number;
  grade: 'pristine' | 'intact' | 'damaged' | 'ruined';
}

/** Itemised pay. The total can never be negative and a delivery always pays something. */
export function settle(offer: Offer, r: RunResult): Settlement {
  const route = HARROW_FACE.routes[r.route];
  const grade = r.integrity >= 92 ? 'pristine' : r.integrity >= 65 ? 'intact' : r.integrity > 15 ? 'damaged' : 'ruined';
  const lines: PayLine[] = [{ label: 'Contract', amount: offer.pay }];
  const bonus = Math.round(offer.pay * (route.payout - 1));
  if (bonus > 0) lines.push({ label: `${route.name} hazard rate`, amount: bonus });
  const gross = offer.pay + bonus;
  if (grade === 'pristine') lines.push({ label: 'Perfect condition', amount: Math.round(gross * 0.12) });
  else {
    const cut = clamp((92 - r.integrity) / 92, 0, 1) ** 0.9 * 0.75;
    if (cut > 0.005) lines.push({ label: `Damage, ${100 - r.integrity}% lost`, amount: -Math.round(gross * cut) });
  }
  if (r.late > 0) lines.push({ label: `Late by ${Math.ceil(r.late)} s`, amount: -Math.round(gross * Math.min(0.4, 0.05 + r.late * 0.006)) });
  else {
    const spare = clamp((offer.deadline - r.time) / offer.deadline, 0, 0.6);
    if (spare > 0.08) lines.push({ label: `Early by ${Math.floor(offer.deadline - r.time)} s`, amount: Math.round(gross * spare * 0.4) });
  }
  let total = lines.reduce((s, l) => s + l.amount, 0);
  const floor = Math.round(offer.pay * 0.15);
  if (total < floor) {
    lines.push({ label: 'Guild minimum', amount: floor - total });
    total = floor;
  }
  // Showing off pays on top, whatever state the crate is in.
  const extra: PayLine[] = [];
  const tip = stylePay(r.style, offer.pay);
  if (tip > 0) extra.push({ label: `Style, ${r.style.toLocaleString('en-US')} points`, amount: tip });
  if (r.dare === offer.dare.id) extra.push({ label: `Dare: ${offer.dare.text}`, amount: offer.dare.pay });
  lines.push(...extra);
  total += extra.reduce((s, l) => s + l.amount, 0);
  const rep = grade === 'pristine' ? offer.template.rep + 2 : grade === 'intact' ? offer.template.rep : grade === 'damaged' ? 1 : -3;
  return { lines, total, rep: r.late > 0 ? rep - 1 : rep, grade };
}

export function applyDelivery(save: SaveGame, offer: Offer, r: RunResult): Settlement {
  const s = settle(offer, r);
  save.credits += s.total;
  save.stats.earned += s.total;
  save.stats.deliveries++;
  save.done[offer.template.id] = (save.done[offer.template.id] ?? 0) + 1;
  save.rep[offer.template.faction] = clamp(save.rep[offer.template.faction] + s.rep, -100, 100);
  save.rep.guild = clamp(save.rep.guild + 1, -100, 100);
  const best = save.stats.bestTime[r.route];
  if (best === undefined || r.time < best) save.stats.bestTime[r.route] = r.time;
  recordRun(save, r);
  recordStyle(save, r);
  save.location = 'iron-hollow';
  save.active = null;
  save.day++;
  return s;
}

/** Collapse: the cargo is lost and the rescue is on the Guild. Never leaves the player in debt. */
export function applyFailure(save: SaveGame, offer: Offer, r: RunResult): void {
  save.stats.failures++;
  save.rep[offer.template.faction] = clamp(save.rep[offer.template.faction] - 2, -100, 100);
  recordRun(save, r);
  save.location = 'frostgate';
  save.active = null;
  save.day++;
}

/** Keeps the best style score per route. Returns true for a new record. */
export function recordStyle(save: SaveGame, r: RunResult): boolean {
  save.stats.bestCombo = Math.max(save.stats.bestCombo, r.bestCombo);
  if (r.style <= (save.stats.bestStyle[r.route] ?? 0)) return false;
  save.stats.bestStyle[r.route] = r.style;
  return true;
}

function recordRun(save: SaveGame, r: RunResult): void {
  save.stats.distance += r.distance;
  save.stats.crashes += r.crashes;
  save.stats.topSpeed = Math.max(save.stats.topSpeed, r.topSpeed);
  if (r.bestTrick && (!save.stats.bestTrick || r.bestTrick.points > save.stats.bestTrick.points)) save.stats.bestTrick = r.bestTrick;
}

export type BuyResult = { ok: true; item: GearItem } | { ok: false; reason: string };

export function buy(save: SaveGame, id: string): BuyResult {
  const item = gearById(id);
  if (!item) return { ok: false, reason: 'Pike does not stock that.' };
  if (save.owned.includes(id)) return { ok: false, reason: 'You already own this.' };
  if (save.credits < item.price) return { ok: false, reason: `You need ${item.price - save.credits} more credits.` };
  save.credits -= item.price;
  save.owned.push(id);
  save.equipped[item.slot] = id;
  return { ok: true, item };
}

export function equip(save: SaveGame, id: string): boolean {
  const item = gearById(id);
  if (!item || !save.owned.includes(id)) return false;
  save.equipped[item.slot] = id;
  return true;
}

export function meets(save: SaveGame, c?: Condition): boolean {
  if (!c) return true;
  const n = save.stats.deliveries;
  return (
    (c.minDeliveries === undefined || n >= c.minDeliveries) &&
    (c.maxDeliveries === undefined || n <= c.maxDeliveries) &&
    (c.done === undefined || !!save.done[c.done]) &&
    (c.notDone === undefined || !save.done[c.notDone]) &&
    (c.flag === undefined || !!save.flags[c.flag]) &&
    (c.notFlag === undefined || !save.flags[c.notFlag]) &&
    (c.carrying === undefined || c.carrying === !!save.active)
  );
}

export const pickTalk = (save: SaveGame, talks: readonly Talk[]): Talk => talks.find((t) => meets(save, t.when)) ?? talks[talks.length - 1];

/** Rough travel estimate shown on the map. */
export const estimate = (id: RouteId): number => HARROW_FACE.routes[id].parTime;
