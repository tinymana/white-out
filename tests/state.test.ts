import { describe, expect, it } from 'vitest';
import { CONTRACTS } from '../src/data/contracts';
import { combineStats, GEAR, STARTER_GEAR } from '../src/data/equipment';
import { FACTIONS } from '../src/data/factions';
import { HARROW_FACE } from '../src/data/mountain';
import { MOTH } from '../src/data/moth';
import { NPCS, SETTLEMENTS } from '../src/data/settlements';
import { DEFAULT_KEYS } from '../src/input/actions';
import type { RunResult } from '../src/sim/run';
import { applyDelivery, applyFailure, buy, equip, meets, offersFor, pickTalk, recordStyle, restoreOffer, settle, stylePay } from '../src/state/economy';
import { exportSave, newSave, parseSave, SAVE_KEY, SaveSlot, type Store } from '../src/state/save';
import { defaultSettings, loadSettings, saveSettings } from '../src/state/settings';

const memory = (): Store & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
};
const result = (o: Partial<RunResult> = {}): RunResult => ({
  time: 150, integrity: 95, condition: 100, exposure: 20, crashes: 0, resets: 0, style: 0, bestCombo: 0, bestTrick: null, dare: null, topSpeed: 30, distance: 3000, route: 'standard', delivered: true, late: 0, ...o,
});

describe('content', () => {
  it('has unique ids and valid references', () => {
    for (const ids of [CONTRACTS.map((c) => c.id), GEAR.map((g) => g.id), FACTIONS.map((f) => f.id), CONTRACTS.map((c) => c.cargo.id)]) expect(new Set(ids).size).toBe(ids.length);
    for (const c of CONTRACTS) {
      expect(SETTLEMENTS).toHaveProperty(c.from);
      expect(SETTLEMENTS).toHaveProperty(c.to);
      expect(FACTIONS.map((f) => f.id)).toContain(c.faction);
      expect(c.pay).toBeGreaterThan(0);
      expect(c.weather.length).toBeGreaterThan(0);
      expect(c.cargo.fragility).toBeGreaterThanOrEqual(0);
      expect(c.cargo.fragility).toBeLessThanOrEqual(1);
    }
    for (const s of Object.values(SETTLEMENTS)) for (const h of s.hotspots) if (h.npc) expect(NPCS).toHaveProperty(h.npc);
    for (const id of Object.values(STARTER_GEAR)) expect(GEAR.find((g) => g.id === id)?.price).toBe(0);
  });

  it('gives every purchasable item a real change and a stated cost', () => {
    for (const g of GEAR.filter((x) => x.price > 0)) {
      expect(combineStats([g.id])).not.toEqual(combineStats([]));
      expect(g.gain.length).toBeGreaterThan(0);
      expect(g.cost.length).toBeGreaterThan(0);
    }
  });

  it('story conditions only point at contracts that exist, and every character always has something to say', () => {
    const ids = CONTRACTS.map((c) => c.id);
    const s = newSave();
    for (const n of Object.values(NPCS)) {
      for (const t of n.talks) {
        if (t.when?.done) expect(ids).toContain(t.when.done);
        if (t.when?.notDone) expect(ids).toContain(t.when.notDone);
      }
      for (const deliveries of [0, 1, 2, 5]) {
        s.stats.deliveries = deliveries;
        expect(pickTalk(s, n.talks).lines.length).toBeGreaterThan(0);
      }
    }
    for (const m of Object.values(MOTH)) expect(m.lines.length).toBeGreaterThan(0);
  });
});

describe('contracts', () => {
  it('always offers work, never repeats a cargo and survives a refresh', () => {
    const s = newSave(new Date('2026-12-24T00:00:00Z'));
    for (let day = 1; day <= 60; day++) {
      s.day = day;
      s.stats.deliveries = day - 1;
      if (day > 1) s.done['insulin-run'] = 1;
      const a = offersFor(s);
      expect(a.length).toBeGreaterThanOrEqual(1);
      expect(new Set(a.map((o) => o.template.cargo.id)).size).toBe(a.length);
      expect(offersFor(s)).toEqual(a);
      for (const o of a) expect(restoreOffer(o.id)).toEqual(o);
    }
    expect(restoreOffer('nonsense')).toBeNull();
    expect(restoreOffer('gone@1#2')).toBeNull();
  });
});

describe('economy', () => {
  const offer = offersFor(newSave(new Date('2026-12-24T00:00:00Z')))[0];

  it('pays more for risk, care and speed', () => {
    const pay = (o: Partial<RunResult>): number => settle(offer, result(o)).total;
    expect(pay({ route: 'dangerous' })).toBeGreaterThan(pay({ route: 'standard' }));
    expect(pay({ route: 'standard' })).toBeGreaterThan(pay({ route: 'safe' }));
    expect(pay({ integrity: 100 })).toBeGreaterThan(pay({ integrity: 60 }));
    expect(pay({ time: 120 })).toBeGreaterThan(pay({ time: 255 }));
    expect(pay({ time: 300, late: 40 })).toBeLessThan(pay({ time: 255 }));
  });

  it('itemised lines always add up and never go negative', () => {
    for (const integrity of [0, 10, 50, 91, 100]) {
      for (const late of [0, 5, 500]) {
        const s = settle(offer, result({ integrity, late, time: offer.deadline + late }));
        expect(s.lines.reduce((a, l) => a + l.amount, 0)).toBe(s.total);
        expect(s.total).toBeGreaterThan(0);
      }
    }
  });

  it('a decent first delivery affords an upgrade', () => {
    const s = newSave();
    applyDelivery(s, offer, result({ route: 'safe', integrity: 80, time: 175 }));
    const cheapest = Math.min(...GEAR.filter((g) => g.price > 0).map((g) => g.price));
    expect(s.credits).toBeGreaterThanOrEqual(cheapest);
    expect(s.location).toBe('iron-hollow');
    expect(s.stats.bestTime.safe).toBe(175);
  });

  it('pays for style and dares on top, within a limit, even when the cargo is wrecked', () => {
    const plain = settle(offer, result({ integrity: 0 })).total;
    const flashy = settle(offer, result({ integrity: 0, style: 4000 })).total;
    expect(flashy - plain).toBeGreaterThan(30);
    expect(stylePay(8000, 200)).toBeGreaterThan(stylePay(4000, 200));
    expect(stylePay(0, 200)).toBe(0);
    expect(settle(offer, result({ style: 1e9 })).total - settle(offer, result()).total).toBeLessThanOrEqual(offer.pay);
    const dared = settle(offer, result({ dare: offer.dare.id }));
    expect(dared.total - settle(offer, result()).total).toBe(offer.dare.pay);
    expect(settle(offer, result({ dare: 'something-else' })).total).toBe(settle(offer, result()).total);
  });

  it('keeps a best style score per route', () => {
    const s = newSave();
    expect(recordStyle(s, result({ style: 900, bestCombo: 500 }))).toBe(true);
    expect(recordStyle(s, result({ style: 800, bestCombo: 700 }))).toBe(false);
    expect(s.stats.bestStyle.standard).toBe(900);
    expect(s.stats.bestCombo).toBe(700);
  });

  it('refuses to overspend or double-charge', () => {
    const s = newSave();
    expect(buy(s, 'board-ridgeline').ok).toBe(false);
    expect(s.credits).toBe(40);
    s.credits = 500;
    expect(buy(s, 'board-ridgeline').ok).toBe(true);
    expect(s.credits).toBe(260);
    expect(s.equipped.board).toBe('board-ridgeline');
    expect(buy(s, 'board-ridgeline').ok).toBe(false);
    expect(buy(s, 'nope').ok).toBe(false);
    expect(s.credits).toBe(260);
    expect(equip(s, 'board-salvage')).toBe(true);
    expect(equip(s, 'suit-emberline')).toBe(false);
  });

  it('a failed run costs no money and leaves new work on the board', () => {
    const s = newSave();
    s.active = { offerId: offer.id };
    applyFailure(s, offer, result({ delivered: false }));
    expect(s.credits).toBe(40);
    expect(s.active).toBeNull();
    expect(s.location).toBe('frostgate');
    expect(offersFor(s).length).toBeGreaterThan(0);
  });

  it('dialogue reacts to finished contracts', () => {
    const s = newSave();
    const before = pickTalk(s, NPCS.odalys.talks).lines;
    s.stats.deliveries = 1;
    expect(pickTalk(s, NPCS.odalys.talks).lines).not.toEqual(before);
    expect(meets(s, { done: 'insulin-run' })).toBe(false);
  });
});

describe('saves', () => {
  it('round-trips through export and import', () => {
    const s = newSave();
    s.credits = 321;
    s.flags['asked-bore'] = true;
    s.stats.bestTime.dangerous = 111.5;
    const r = parseSave(exportSave(s));
    expect(r.ok && r.save).toEqual(s);
  });

  it('repairs bad fields instead of rejecting the save', () => {
    const raw = { ...newSave(), credits: -50, owned: ['board-ridgeline', 'fake'], equipped: { board: 'suit-emberline' }, location: 'nowhere', rep: { guild: 1e9 } };
    const r = parseSave(JSON.stringify(raw));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.save.credits).toBe(0);
    expect(r.save.owned).toContain('board-ridgeline');
    expect(r.save.owned).not.toContain('fake');
    expect(r.save.equipped.board).toBe('board-salvage');
    expect(r.save.location).toBe('frostgate');
    expect(r.save.rep.guild).toBe(100);
  });

  it('opens a save from before tricks were scored', () => {
    const old = JSON.parse(JSON.stringify(newSave())) as { stats: Record<string, unknown> };
    delete old.stats.bestStyle;
    delete old.stats.bestCombo;
    const r = parseSave(JSON.stringify(old));
    expect(r.ok && r.save.stats.bestStyle).toEqual({});
    expect(r.ok && r.save.stats.bestCombo).toBe(0);
  });

  it('rejects files that are not saves, with a reason', () => {
    for (const t of ['{', '[]', '{"version":"1"}', '{"version":1}', JSON.stringify({ ...newSave(), version: 99 })]) {
      const r = parseSave(t);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason.length).toBeGreaterThan(10);
    }
  });

  it('runs migrations in order', () => {
    const old = { ...newSave(), version: 1, credits: 10 };
    const r = parseSave(JSON.stringify(old), { 1: (x) => ({ ...x, credits: (x.credits as number) + 1 }), 2: (x) => ({ ...x, credits: (x.credits as number) * 2 }) }, 3);
    expect(r.ok && r.save.credits).toBe(22);
    expect(r.ok && r.save.version).toBe(3);
    expect(parseSave(JSON.stringify(old), {}, 2).ok).toBe(false);
  });

  it('falls back to the backup and keeps unreadable data', () => {
    const m = memory();
    const slot = new SaveSlot(m);
    const s = newSave();
    s.credits = 100;
    slot.write(s);
    s.credits = 200;
    slot.write(s);
    m.data.set(SAVE_KEY, '{broken');
    const back = slot.load();
    expect(back?.credits).toBe(100);
    expect(slot.notice).toContain('backup');
    expect([...m.data.values()]).toContain('{broken');
  });

  it('works without storage', () => {
    const slot = new SaveSlot(null);
    expect(slot.load()).toBeNull();
    expect(slot.write(newSave())).toBe(false);
  });
});

describe('settings', () => {
  it('persist, and ignore values of the wrong type', () => {
    const m = memory();
    const s = defaultSettings();
    s.fov = 74;
    s.keys.jump = ['KeyK'];
    saveSettings(m, s);
    expect(loadSettings(m, defaultSettings())).toEqual(s);
    m.data.set('whiteout.settings', JSON.stringify({ fov: 'wide', quality: 'insane', keys: { jump: [] } }));
    const r = loadSettings(m, defaultSettings());
    expect(r.fov).toBe(66);
    expect(r.quality).toBe('high');
    expect(r.keys.jump).toEqual(DEFAULT_KEYS.jump);
  });
  it('no key is bound to two actions by default', () => {
    const all = Object.values(DEFAULT_KEYS).flat();
    expect(new Set(all).size).toBe(all.length);
  });
  it('route par times fit inside the shortest deadline', () => {
    for (const r of Object.values(HARROW_FACE.routes)) expect(r.parTime).toBeLessThan(Math.min(...CONTRACTS.map((c) => c.deadline)));
  });
});
