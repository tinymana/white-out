import { STARTER_GEAR, gearById, type Slot } from '../data/equipment';
import { FACTIONS, type FactionId } from '../data/factions';
import type { RouteId } from '../data/mountain';
import type { SettlementId } from '../data/settlements';

export const SAVE_VERSION = 1;
export const SAVE_KEY = 'whiteout.save';
const BACKUP_KEY = 'whiteout.save.backup';
const QUARANTINE_KEY = 'whiteout.save.unreadable';

export interface SaveGame {
  version: number;
  createdAt: string;
  updatedAt: string;
  playSeconds: number;
  credits: number;
  day: number;
  location: SettlementId;
  owned: string[];
  equipped: Record<Slot, string>;
  rep: Record<FactionId, number>;
  /** Deliveries per contract template. */
  done: Record<string, number>;
  flags: Record<string, boolean>;
  /** Accepted contract, kept through refreshes until delivered or dropped. */
  active: { offerId: string } | null;
  stats: {
    deliveries: number;
    failures: number;
    distance: number;
    crashes: number;
    earned: number;
    topSpeed: number;
    bestTime: Partial<Record<RouteId, number>>;
    bestStyle: Partial<Record<RouteId, number>>;
    bestCombo: number;
    bestTrick: { name: string; points: number } | null;
  };
}

export interface Store {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export function newSave(now = new Date()): SaveGame {
  const rep = Object.fromEntries(FACTIONS.map((f) => [f.id, 0])) as Record<FactionId, number>;
  return {
    version: SAVE_VERSION, createdAt: now.toISOString(), updatedAt: now.toISOString(), playSeconds: 0, credits: 40, day: 1, location: 'frostgate',
    owned: Object.values(STARTER_GEAR), equipped: { ...STARTER_GEAR }, rep, done: {}, flags: {}, active: null,
    stats: { deliveries: 0, failures: 0, distance: 0, crashes: 0, earned: 0, topSpeed: 0, bestTime: {}, bestStyle: {}, bestCombo: 0, bestTrick: null },
  };
}

type Raw = Record<string, unknown>;
/** Upgrades a save from version N to N + 1. Add an entry whenever SAVE_VERSION goes up. */
export type Migrations = Record<number, (raw: Raw) => Raw>;
export const MIGRATIONS: Migrations = {};

const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, d: number, lo = 0, hi = 1e9): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const str = (v: unknown, d: string): string => (typeof v === 'string' ? v : d);

export type LoadResult = { ok: true; save: SaveGame } | { ok: false; reason: string };

/** Migrates, then repairs anything out of range so a bad field never costs the whole save. */
export function parseSave(text: string, migrations: Migrations = MIGRATIONS, target = SAVE_VERSION): LoadResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'This is not a readable save file.' };
  }
  if (!isObj(raw) || typeof raw.version !== 'number') return { ok: false, reason: 'This file is not a WHITEOUT save.' };
  if (raw.version > target) return { ok: false, reason: 'This save was made by a newer version of the game.' };
  while ((raw as Raw).version !== target) {
    const v: number = (raw as Raw).version as number;
    const step = migrations[v];
    if (!step) return { ok: false, reason: `No upgrade path from save version ${v}.` };
    raw = { ...step(raw as Raw), version: v + 1 };
  }
  const r = raw as Raw;
  if (typeof r.credits !== 'number' || !isObj(r.stats)) return { ok: false, reason: 'This save is missing required data.' };
  const d = newSave();
  const owned = Array.isArray(r.owned) ? r.owned.filter((id): id is string => typeof id === 'string' && !!gearById(id)) : [];
  const ownedAll = [...new Set([...d.owned, ...owned])];
  const eq = isObj(r.equipped) ? r.equipped : {};
  const equipped = { ...d.equipped };
  for (const slot of Object.keys(equipped) as Slot[]) {
    const id = eq[slot];
    if (typeof id === 'string' && ownedAll.includes(id) && gearById(id)?.slot === slot) equipped[slot] = id;
  }
  const rep = { ...d.rep };
  if (isObj(r.rep)) for (const f of FACTIONS) rep[f.id] = num(r.rep[f.id], 0, -100, 100);
  const done: Record<string, number> = {};
  if (isObj(r.done)) for (const [k, v] of Object.entries(r.done)) done[k] = Math.floor(num(v, 0, 0, 9999));
  const flags: Record<string, boolean> = {};
  if (isObj(r.flags)) for (const [k, v] of Object.entries(r.flags)) flags[k] = v === true;
  const s = r.stats as Raw;
  const bt = isObj(s.bestTime) ? s.bestTime : {};
  const bestTime: SaveGame['stats']['bestTime'] = {};
  for (const id of ['safe', 'standard', 'dangerous'] as const) if (typeof bt[id] === 'number') bestTime[id] = num(bt[id], 0, 1, 86400);
  const bs = isObj(s.bestStyle) ? s.bestStyle : {};
  const bestStyle: SaveGame['stats']['bestStyle'] = {};
  for (const id of ['safe', 'standard', 'dangerous'] as const) if (typeof bs[id] === 'number') bestStyle[id] = Math.floor(num(bs[id], 0));
  const trick = isObj(s.bestTrick) && typeof s.bestTrick.name === 'string' ? { name: s.bestTrick.name, points: num(s.bestTrick.points, 0) } : null;
  return {
    ok: true,
    save: {
      version: target,
      createdAt: str(r.createdAt, d.createdAt), updatedAt: str(r.updatedAt, d.updatedAt),
      playSeconds: num(r.playSeconds, 0), credits: Math.floor(num(r.credits, 0)), day: Math.floor(num(r.day, 1, 1, 99999)),
      location: r.location === 'iron-hollow' ? 'iron-hollow' : 'frostgate',
      owned: ownedAll, equipped, rep, done, flags,
      active: isObj(r.active) && typeof r.active.offerId === 'string' ? { offerId: r.active.offerId } : null,
      stats: {
        deliveries: Math.floor(num(s.deliveries, 0)), failures: Math.floor(num(s.failures, 0)), distance: num(s.distance, 0), crashes: Math.floor(num(s.crashes, 0)),
        earned: num(s.earned, 0), topSpeed: num(s.topSpeed, 0, 0, 200), bestTime, bestStyle, bestCombo: Math.floor(num(s.bestCombo, 0)), bestTrick: trick,
      },
    },
  };
}

/** Browser persistence with a rolling backup. Unreadable data is set aside, never deleted. */
export class SaveSlot {
  /** Set when the last load had to fall back or failed. */
  notice = '';

  constructor(private readonly store: Store | null) {}

  load(): SaveGame | null {
    this.notice = '';
    const main = this.read(SAVE_KEY);
    if (main === null) return null;
    const a = parseSave(main);
    if (a.ok) return a.save;
    const backup = this.read(BACKUP_KEY);
    const b = backup ? parseSave(backup) : null;
    try {
      this.store?.setItem(QUARANTINE_KEY, main);
    } catch {
      /* Storage is full; the unreadable original is still in place. */
    }
    if (b?.ok) {
      this.notice = `${a.reason} Your previous backup was restored instead.`;
      return b.save;
    }
    this.notice = `${a.reason} It has been kept in this browser and was not deleted.`;
    return null;
  }

  write(save: SaveGame): boolean {
    if (!this.store) return false;
    save.updatedAt = new Date().toISOString();
    try {
      const prev = this.store.getItem(SAVE_KEY);
      if (prev && parseSave(prev).ok) this.store.setItem(BACKUP_KEY, prev);
      this.store.setItem(SAVE_KEY, JSON.stringify(save));
      return true;
    } catch {
      return false;
    }
  }

  clear(): void {
    try {
      const prev = this.store?.getItem(SAVE_KEY);
      if (prev) this.store?.setItem(BACKUP_KEY, prev);
      this.store?.removeItem(SAVE_KEY);
    } catch {
      /* Nothing to clear when storage is unavailable. */
    }
  }

  private read(k: string): string | null {
    try {
      return this.store?.getItem(k) ?? null;
    } catch {
      return null;
    }
  }
}

export const exportSave = (s: SaveGame): string => JSON.stringify(s, null, 2);

export function browserStore(): Store | null {
  try {
    const s = globalThis.localStorage;
    const k = '__whiteout_probe';
    s.setItem(k, '1');
    s.removeItem(k);
    return s;
  } catch {
    return null;
  }
}
