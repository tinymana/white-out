import type { Game } from '../app/game';
import { GEAR, type GearItem, type Slot } from '../data/equipment';
import { FACTIONS } from '../data/factions';
import { HARROW_FACE, type RouteId } from '../data/mountain';
import { NPCS, RECORDS, SETTLEMENTS, type HotspotDef, type SettlementId } from '../data/settlements';
import { ACTION_LABEL, DEFAULT_KEYS, DEFAULT_PAD, keyName, PAD_NAMES, type Action, type PadAction } from '../input/actions';
import { TRICK_LIST } from '../data/tutorial';
import type { World } from '../sim/obstacles';
import type { RunResult } from '../sim/run';
import { WEATHER_LABEL, type WeatherKind } from '../sim/weather';
import { buy, equip, estimate, meets, offersFor, pickTalk, type Offer, type Settlement } from '../state/economy';
import { exportSave, parseSave } from '../state/save';
import { defaultSettings, type Settings } from '../state/settings';
import { clear, fmtTime, focusables, h } from './dom';
import { ROUTE_INK, RouteMap } from './routeMap';

const art = (file: string): string => `url("${file}")`;
const credits = (n: number): string => `${n} cr`;
const fragile = (f: number): string => (f > 0.65 ? 'Very fragile' : f > 0.45 ? 'Fragile' : f > 0.25 ? 'Sturdy' : 'Tough');
const STRIPES: Record<RouteId, number> = { safe: 1, standard: 2, dangerous: 3 };

/** Every full-screen menu. Screens rebuild their DOM on open; there is no hidden state in the markup. */
export class Screens {
  readonly el = h('div.screens');
  private readonly bg = h('div.bg');
  private readonly body = h('div.body');
  private readonly toasts = h('div.toasts', { role: 'status', 'aria-live': 'polite' });
  private onBack: (() => void) | null = null;
  private map: RouteMap | null = null;

  constructor(private readonly game: Game) {
    this.el.append(this.bg, this.body, this.toasts);
    this.el.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button')) this.game.audio.cue('ui');
    });
  }

  private open(cls: string, image: string | null, onBack: (() => void) | null, ...kids: (Node | null)[]): void {
    this.el.hidden = false;
    this.el.dataset.screen = cls;
    if (image !== null) this.bg.style.backgroundImage = image ? art(image) : 'none';
    clear(this.body);
    this.body.className = `body ${cls}`;
    this.body.append(...kids.filter((k): k is Node => !!k));
    this.body.scrollTop = 0;
    this.onBack = onBack;
    const pick = this.body.querySelector<HTMLElement>('[data-first]') ?? focusables(this.body)[0];
    pick?.focus({ preventScroll: true });
  }

  hide(): void {
    this.el.hidden = true;
    clear(this.body);
    this.onBack = null;
  }

  back(): void {
    this.onBack?.();
  }

  toast(text: string): void {
    const t = h('p.toast', { text });
    this.toasts.append(t);
    setTimeout(() => t.remove(), 6000);
  }

  private btn(label: string, onclick: () => void, cls = '', attrs: Record<string, string | boolean | undefined> = {}): HTMLButtonElement {
    return h(`button.btn${cls ? `.${cls}` : ''}` as 'button', { type: 'button', onclick, ...attrs }, h('span', { text: label }));
  }

  // Title

  title(notice: string): void {
    const g = this.game;
    const save = g.save ?? g.slot.load();
    g.save = save;
    const item = (label: string, fn: () => void, first = false): HTMLElement =>
      h('li', {}, h('button.menu-item', { type: 'button', onclick: fn, 'data-first': first }, h('span', { text: label })));
    this.open(
      'title', 'art/title.webp', null,
      h('img.title-logo', { src: 'art/logo.webp', alt: 'WHITEOUT: Beneath the Ice' }),
      h('nav.title-menu', { 'aria-label': 'Main menu' },
        h('ul', {},
          save ? item('Continue', () => g.continueGame(), true) : null,
          item('New game', () => (save ? this.confirmNew() : g.newGame()), !save),
          item('Free ride', () => void this.freeRide()),
          item('Tricks', () => this.tricks(() => this.title(''))),
          item('Settings', () => this.settings(() => this.title(''))),
          item('Credits', () => this.credits()),
        ),
        save ? h('p.title-save', { text: `Day ${save.day}, ${SETTLEMENTS[save.location].name}. ${save.stats.deliveries} delivered, ${credits(save.credits)}.` }) : null,
        notice ? h('p.title-notice', { role: 'alert', text: notice }) : null,
      ),
    );
  }

  private confirmNew(): void {
    this.confirm('Start a new game?', 'Your current save will be replaced. One backup is kept, and you can export the save first from Settings.', 'Start new game', () => this.game.newGame(), () => this.title(''));
  }

  private confirm(title: string, text: string, yes: string, ok: () => void, no: () => void): void {
    this.open('dialog', null, no, h('section.sheet.small', { role: 'alertdialog', 'aria-label': title }, h('h1', { text: title }), h('p', { text }), h('div.actions', {}, this.btn(yes, ok, 'danger'), this.btn('Cancel', no, '', { 'data-first': true }))));
  }

  failure(title: string, text: string): void {
    this.open('dialog', 'art/ice-canyon.webp', () => this.title(''), h('section.sheet.small', {}, h('h1', { text: title }), h('p', { text }), h('div.actions', {}, this.btn('Back to title', () => this.title('')))));
  }

  /** How to do everything, in terms of whatever the player is holding. */
  tricks(back: () => void): void {
    const g = this.game;
    const touch: Record<string, string> = { left: 'pad left', right: 'pad right', tuck: 'pad up', brake: 'pad down', grab: 'Grab', jump: 'Jump' };
    const label = (a: string): string => (g.input.device === 'touch' ? touch[a] ?? a : g.input.device === 'gamepad' && (a === 'left' || a === 'right') ? `stick ${a}` : g.hud.keyFor(a as Action));
    const how = (t: string): (Node | string)[] => t.split(/\{(\w+)\}/).map((x, i) => (i % 2 ? h('kbd', { text: label(x) }) : i ? `\u2060${x}` : x)); // word joiner keeps punctuation with its key
    this.open(
      'dialog', null, back,
      h('section.sheet.wide.tricks', {}, h('header.settings-head', {}, h('h1', { text: 'Tricks' }), this.btn('Back', back, 'primary', { 'data-first': true })),
        h('p', { text: 'Tricks are optional and they pay. Land one, start another before the bar runs out, and the whole chain multiplies. Carving keeps the bar alive. Crash and you lose the chain, but never points you have banked.' }),
        h('div.trick-list', {}, ...TRICK_LIST.map((t) => h('article', {}, h('h2', { text: t.name }), h('p', {}, ...how(t.how)), h('p.worth', { text: t.worth })))),
        h('p.hint', { text: 'Let go just as a spin or flip comes round and the landing is perfect, worth 30% more. A sketchy one is worth half. Repeating the same trick pays a little less each time.' })),
    );
  }

  credits(): void {
    const back = (): void => this.title('');
    this.open(
      'dialog', null, back,
      h('section.sheet', {},
        h('h1', { text: 'Credits' }),
        h('p', { text: 'WHITEOUT: Beneath the Ice is made by Tiny Mana Studios. Creative direction by Ian Dunn.' }),
        h('p', { text: 'Key art and logo supplied by Tiny Mana Studios. The mountain, rider, equipment and every sound effect are generated by the game\u2019s own code.' }),
        h('p', { text: 'Built with Three.js (MIT). Typefaces: B612 and Saira Condensed (SIL Open Font License 1.1).' }),
        h('div.actions', {}, this.btn('Back', back)),
      ),
    );
  }

  // Opening

  intro(): void {
    const pages: [string, string, string][] = [
      ['art/ravine-leap.webp', '2094', 'It has been winter for twenty-three years. Nobody under thirty has seen a field.'],
      ['art/frostgate.webp', 'Everyone moved down', 'The cities are under the mountains now, warmed by shafts that run to the hot rock. Between them there is only the surface.'],
      ['art/ice-canyon.webp', 'Someone has to cross it', 'Medicine, parts, letters, secrets. The lifts carry ore. Couriers carry everything else. Today that includes you.'],
    ];
    const show = (i: number): void => {
      if (i >= pages.length) {
        this.game.enter('frostgate');
        return;
      }
      const [img, head, text] = pages[i];
      this.open(
        'intro', img, () => this.game.enter('frostgate'),
        h('section.intro-text', {}, h('h1', { text: head }), h('p', { text }),
          h('div.actions', {}, this.btn(i === pages.length - 1 ? 'Enter Frostgate' : 'Next', () => show(i + 1), 'primary', { 'data-first': true }), i < pages.length - 1 ? this.btn('Skip', () => this.game.enter('frostgate')) : null)),
      );
    };
    show(0);
  }

  loading(title: string): (p: number, label: string) => void {
    const bar = h('i');
    const text = h('p', { text: 'Starting' });
    this.open('loading', 'art/ravine-leap.webp', null, h('section.load', { role: 'status' }, h('h1', { text: title }), h('div.load-bar', {}, bar), text, h('p.turn', { text: 'Upright works. Sideways shows you more of the trail.' })));
    return (p, label) => {
      bar.style.transform = `scaleX(${Math.min(1, p)})`;
      text.textContent = label;
    };
  }

  // Settlements

  settlement(id: SettlementId): void {
    const g = this.game;
    const s = SETTLEMENTS[id];
    const save = g.save!;
    const go = (spot: HotspotDef): void => {
      if (spot.action === 'contracts') this.contracts();
      else if (spot.action === 'shop') this.shop();
      else if (spot.action === 'talk' && spot.npc) this.talk(spot.npc, id);
      else if (spot.action === 'records') this.records(id);
      else if (spot.action === 'depart') {
        if (g.offer) void this.routes();
        else this.noContract();
      } else if (spot.action === 'lift') g.enter('frostgate');
    };
    const next = id === 'iron-hollow' ? 'lift' : save.active ? 'hatch' : 'board';
    const offer = g.offer;
    this.open(
      'hub', s.art, () => this.hubMenu(id),
      h('header.hub-head', {},
        h('div', {}, h('h1', { text: s.name }), h('p', { text: s.depth })),
        h('dl.hub-stats', {}, h('div', {}, h('dt', { text: 'Day' }), h('dd', { text: String(save.day) })), h('div', {}, h('dt', { text: 'Credits' }), h('dd', { text: String(save.credits) })), h('div', {}, h('dt', { text: 'Delivered' }), h('dd', { text: String(save.stats.deliveries) }))),
        this.btn('Menu', () => this.hubMenu(id), 'quiet'),
      ),
      h('div.stage', {},
        ...s.hotspots.map((p) =>
          h('button.spot', { type: 'button', onclick: () => go(p), style: `--x:${p.x}%;top:${p.y}%`, 'data-first': p.id === next, 'data-next': p.id === next }, h('b', { text: p.label }), h('small', { text: p.hint })),
        ),
      ),
      h('footer.hub-foot', {}, h('p', { text: offer ? `Carrying ${offer.template.cargo.name} for ${offer.template.client}. Leave by the upper hatch when you are ready.` : s.intro })),
    );
  }

  private hubMenu(id: SettlementId): void {
    const g = this.game;
    const back = (): void => this.settlement(id);
    this.open(
      'dialog', null, back,
      h('section.sheet.small', {}, h('h1', { text: 'Menu' }), h('p', { text: 'Your game is saved.' }),
        h('div.stack', {}, this.btn('Back to ' + SETTLEMENTS[id].name, back, 'primary', { 'data-first': true }), this.btn('Guild record', () => this.record(id)), this.btn('Free ride', () => void this.freeRide()), this.btn('Tricks', () => this.tricks(() => this.hubMenu(id))), this.btn('Settings', () => this.settings(() => this.hubMenu(id))), this.btn('Quit to title', () => g.toTitle()))),
    );
  }

  private record(id: SettlementId): void {
    const s = this.game.save!;
    const back = (): void => this.hubMenu(id);
    const row = (k: string, v: string): HTMLElement => h('div', {}, h('dt', { text: k }), h('dd', { text: v }));
    this.open(
      'dialog', null, back,
      h('section.sheet', {},
        h('h1', { text: 'Guild record' }),
        h('dl.facts', {},
          row('Delivered', String(s.stats.deliveries)), row('Lost', String(s.stats.failures)), row('Earned', credits(s.stats.earned)),
          row('Distance ridden', `${(s.stats.distance / 1000).toFixed(1)} km`), row('Crashes', String(s.stats.crashes)), row('Top speed', this.speed(s.stats.topSpeed)),
          row('Best trick', s.stats.bestTrick ? `${s.stats.bestTrick.name}, ${s.stats.bestTrick.points}` : 'None yet'),
          row('Best combo', s.stats.bestCombo ? s.stats.bestCombo.toLocaleString('en-US') : 'None yet'),
          ...(Object.keys(HARROW_FACE.routes) as RouteId[]).map((r) => row(HARROW_FACE.routes[r].name, s.stats.bestTime[r] || s.stats.bestStyle[r] ? [s.stats.bestTime[r] ? fmtTime(s.stats.bestTime[r]!) : '', s.stats.bestStyle[r] ? `${s.stats.bestStyle[r]!.toLocaleString('en-US')} style` : ''].filter(Boolean).join(', ') : 'Not ridden')),
        ),
        h('h2', { text: 'Standing' }),
        h('ul.standing', {}, ...FACTIONS.map((f) => h('li', {}, h('div', {}, h('b', { text: f.name }), h('p', { text: f.line })), h('span', { text: s.rep[f.id] > 0 ? `+${s.rep[f.id]}` : String(s.rep[f.id]) })))),
        h('div.actions', {}, this.btn('Back', back, '', { 'data-first': true })),
      ),
    );
  }

  private speed(ms: number): string {
    return this.game.settings.units === 'mph' ? `${Math.round(ms * 2.2369)} mph` : `${Math.round(ms * 3.6)} km/h`;
  }

  private noContract(): void {
    const back = (): void => this.settlement('frostgate');
    this.open(
      'dialog', null, back,
      h('section.sheet.small', {}, h('h1', { text: 'Nothing to carry yet' }), h('p', { text: 'Take a contract at the terminal first, or go up empty-handed and practise.' }),
        h('div.actions', {}, this.btn('Open the terminal', () => this.contracts(), 'primary', { 'data-first': true }), this.btn('Practise', () => void this.freeRide()), this.btn('Stay here', back))),
    );
  }

  talk(npc: string, from: SettlementId): void {
    const g = this.game;
    const save = g.save!;
    const who = NPCS[npc];
    const talk = pickTalk(save, who.talks);
    const back = (): void => this.settlement(from);
    const log = h('div.lines', { 'aria-live': 'polite' }, ...talk.lines.map((l) => h('p', { text: l })));
    const replies = h('div.replies');
    const render = (): void => {
      clear(replies);
      for (const r of (talk.replies ?? []).filter((x) => meets(save, x.when))) {
        replies.append(
          h('button.reply', { type: 'button', onclick: () => {
            log.append(h('p.said', { text: r.text }), h('p', { text: r.answer }));
            if (r.setFlag) save.flags[r.setFlag] = true;
            if (r.rep) save.rep[r.rep.faction] = Math.min(100, save.rep[r.rep.faction] + r.rep.amount);
            g.persist();
            clear(replies);
            replies.append(this.btn('Leave', back, '', { 'data-first': true }));
            focusables(replies)[0]?.focus();
            log.scrollTop = log.scrollHeight;
          } }, r.text),
        );
      }
      replies.append(this.btn('Leave', back));
    };
    render();
    this.open('talkview', null, back, h('section.sheet.talk', {}, h('header', {}, h('h1', { text: who.name }), h('p', { text: who.role })), log, replies));
  }

  private records(from: SettlementId): void {
    const save = this.game.save!;
    const back = (): void => this.settlement(from);
    this.open(
      'dialog', null, back,
      h('section.sheet', {}, h('h1', { text: 'Weather console' }), h('p', { text: 'Half the keys are frozen. It still answers.' }),
        ...RECORDS.map((r) => (meets(save, r.when) ? h('article.entry', {}, h('h2', { text: r.title }), h('p', { text: r.body })) : h('article.entry.locked', {}, h('h2', { text: 'Unreadable entry' }), h('p', { text: 'This one needs more to go on. Keep working.' })))),
        h('div.actions', {}, this.btn('Step away', back, '', { 'data-first': true }))),
    );
  }

  // Contracts

  private docket(o: Offer, foot: Node[], stamp = ''): HTMLElement {
    const t = o.template;
    const f = (k: string, v: string): HTMLElement => h('div', {}, h('dt', { text: k }), h('dd', { text: v }));
    return h('article.docket', { 'data-faction': t.faction },
      h('div.docket-main', {},
        h('h2', { text: t.title }),
        h('p.client', { text: t.client }),
        h('p', { text: t.brief }),
        h('dl', {},
          f('Cargo', t.cargo.name), f('Handling', `${fragile(t.cargo.fragility)}, ${t.cargo.kg} kg`), f('Deliver to', SETTLEMENTS[t.to as SettlementId].name), f('Time allowed', fmtTime(o.deadline)), f('Forecast', WEATHER_LABEL[o.weather])),
        h('p.note', { text: t.cargo.note }),
        h('p.dare-line', {}, h('b', { text: `${o.dare.who} dares you: ` }), `${o.dare.text[0].toLowerCase()}${o.dare.text.slice(1)} on the way. ${o.dare.pay} credits, no penalty.`),
        stamp ? h('strong.stamp', { text: stamp }) : null,
      ),
      h('div.docket-stub', {}, h('div.pay', {}, h('b', { text: String(o.pay) }), h('span', { text: 'credits' })), ...foot),
    );
  }

  contracts(): void {
    const g = this.game;
    const save = g.save!;
    const back = (): void => this.settlement('frostgate');
    const active = g.offer;
    const list = active ? [active] : offersFor(save);
    this.open(
      'board', null, back,
      h('header.panel-head', {}, h('h1', { text: active ? 'Your contract' : 'Contract terminal' }), h('p', { text: active ? 'One job at a time. Ride it, or hand it back.' : `Day ${save.day}. All work today runs from Frostgate to Iron Hollow.` }), this.btn('Back', back, 'quiet')),
      h('div.dockets', {},
        ...list.map((o, i) =>
          this.docket(
            o,
            active
              ? [this.btn('Choose a route', () => void this.routes(), 'primary', { 'data-first': true }), this.btn('Hand it back', () => { g.dropContract(); this.contracts(); })]
              : [this.btn('Accept contract', () => { g.accept(o); this.contracts(); }, 'primary', { 'data-first': i === 0 })],
            active ? 'Accepted' : '',
          ),
        ),
      ),
    );
  }

  // Shop

  shop(): void {
    const g = this.game;
    const save = g.save!;
    const back = (): void => this.settlement('frostgate');
    const slots: [Slot, string][] = [['board', 'Boards'], ['pack', 'Cargo packs'], ['suit', 'Shells and liners']];
    const card = (it: GearItem): HTMLElement => {
      const owned = save.owned.includes(it.id);
      const fitted = save.equipped[it.slot] === it.id;
      const short = it.price - save.credits;
      let action: HTMLElement;
      if (fitted) action = h('strong.fitted', { text: 'Fitted' });
      else if (owned) action = this.btn('Fit this', () => { equip(save, it.id); g.persist(); this.shop(); });
      else {
        action = this.btn(short > 0 ? `Need ${short} more` : `Buy for ${it.price}`, () => {
          const r = buy(save, it.id);
          if (r.ok) {
            g.persist();
            g.audio.cue('paid');
            this.shop();
            this.toast(`${it.name} bought and fitted.`);
          } else {
            g.audio.cue('deny');
            this.toast(r.reason);
          }
        }, short > 0 ? '' : 'primary', { 'aria-disabled': short > 0 ? 'true' : undefined, 'data-buy': it.id });
      }
      return h('article.gear', { 'data-fitted': fitted },
        h('div', {}, h('h3', { text: it.name }), h('p.maker', { text: it.maker }), h('p', { text: it.desc })),
        h('ul.effects', {}, ...it.gain.map((x) => h('li.gain', { text: x })), ...it.cost.map((x) => h('li.cost', { text: x }))),
        action,
      );
    };
    this.open(
      'shop', null, back,
      h('header.panel-head', {}, h('h1', { text: "Pike's bench" }), h('p', { text: `You have ${credits(save.credits)}. Everything here trades one thing for another.` }), this.btn('Back', back, 'quiet', { 'data-first': true })),
      h('div.racks', {}, ...slots.map(([s, label]) => h('section.rack', {}, h('h2', { text: label }), ...GEAR.filter((i) => i.slot === s).map(card)))),
    );
  }

  // Route choice

  private async sheet(): Promise<{ map: RouteMap; world: World }> {
    const world = await this.game.ensureWorld();
    await document.fonts?.load('700 27px "Saira Condensed"').catch(() => undefined);
    this.map ??= new RouteMap(world);
    return { map: this.map, world };
  }

  async routes(): Promise<void> {
    const o = this.game.offer!;
    await this.routePicker({
      title: 'Choose your line', sub: `${o.template.cargo.name} to Iron Hollow. ${fmtTime(o.deadline)} allowed. ${WEATHER_LABEL[o.weather]}.`,
      pay: (id) => `${Math.round(o.pay * HARROW_FACE.routes[id].payout)} cr`, go: 'Ride out', ride: (id) => void this.game.rideContract(id), back: () => this.settlement('frostgate'),
    });
  }

  async freeRide(): Promise<void> {
    let weather: WeatherKind = 'calm';
    const g = this.game;
    const back = (): void => (g.save && g.phase === 'menu' && this.cameFromHub ? this.settlement(g.save.location) : this.title(''));
    this.cameFromHub = this.el.dataset.screen !== 'title';
    const pick = h('div.weather-pick', { role: 'radiogroup', 'aria-label': 'Weather' }, ...(['calm', 'gusty', 'storm'] as WeatherKind[]).map((w) =>
      h('button.chip', { type: 'button', role: 'radio', 'aria-checked': w === weather ? 'true' : 'false', onclick: (e) => {
        weather = w;
        pick.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', b === e.currentTarget ? 'true' : 'false'));
      } }, { calm: 'Calm', gusty: 'Gusting', storm: 'Storm' }[w])));
    await this.routePicker({ title: 'Free ride', sub: 'The same mountain and the same physics, with no cargo and no clock.', go: 'Drop in', ride: (id) => void g.rideFree(id, weather), back, extra: pick });
  }

  private cameFromHub = false;

  private async routePicker(o: { title: string; sub: string; pay?: (id: RouteId) => string; go: string; ride: (id: RouteId) => void; back: () => void; extra?: HTMLElement }): Promise<void> {
    const { map, world } = await this.sheet();
    let sel: RouteId = 'safe';
    const detail = h('div.route-detail', { 'aria-live': 'polite' });
    const ids = Object.keys(HARROW_FACE.routes) as RouteId[];
    const tabs = ids.map((id) => {
      const r = HARROW_FACE.routes[id];
      return h('button.route', { type: 'button', role: 'radio', style: `--ink:${ROUTE_INK[id]}`, 'data-first': id === sel, 'data-route': id, onclick: () => choose(id) },
        h('span.slashes', { 'aria-hidden': 'true' }, ...Array.from({ length: STRIPES[id] }, () => h('i'))),
        h('b', { text: r.name }), h('small', { text: { safe: 'Safe', standard: 'Standard', dangerous: 'Dangerous' }[id] }));
    });
    const choose = (id: RouteId): void => {
      sel = id;
      tabs.forEach((t, i) => t.setAttribute('aria-checked', ids[i] === id ? 'true' : 'false'));
      map.draw(id);
      const r = HARROW_FACE.routes[id];
      const len = r.edges.reduce((s, e) => s + world.graph.edge(e).length, 0);
      const best = this.game.save?.stats.bestTime[id];
      const style = this.game.save?.stats.bestStyle[id];
      const f = (k: string, v: string): HTMLElement => h('div', {}, h('dt', { text: k }), h('dd', { text: v }));
      detail.replaceChildren(
        h('p', { text: r.blurb }),
        h('dl.facts', {}, f('Distance', `${(len / 1000).toFixed(1)} km`), f('Usual time', `about ${fmtTime(estimate(id))}`), o.pay ? f('Pays', `${o.pay(id)} (${r.payout.toFixed(2)}x)`) : f('Your best', best ? fmtTime(best) : 'Not ridden'), f('Best style', style ? style.toLocaleString('en-US') : 'None yet')),
        h('ul.hazards', {}, ...r.hazards.map((x) => h('li', { text: x }))),
      );
    };
    choose(sel);
    this.open(
      'map', 'art/ice-canyon.webp', o.back,
      h('header.panel-head', {}, h('h1', { text: o.title }), h('p', { text: o.sub }), this.btn('Back', o.back, 'quiet')),
      h('div.map-wrap', {}, h('div.map-frame', {}, map.canvas, h('p.map-key', { text: 'Violet arrows are jumps. Violet bars are rails.' })),
        h('aside.map-side', {}, h('div.route-list', { role: 'radiogroup', 'aria-label': 'Route' }, ...tabs), detail, o.extra ?? null, h('p.fork-note', { text: 'You can still change your mind at each fork. You are paid for the line you actually ride.' }), h('div.go', {}, this.btn(o.go, () => o.ride(sel), 'primary', { 'data-ride': true })))),
    );
  }

  // After a run

  private resultFacts(r: RunResult): HTMLElement {
    const f = (k: string, v: string): HTMLElement => h('div', {}, h('dt', { text: k }), h('dd', { text: v }));
    return h('dl.facts', {}, f('Line ridden', HARROW_FACE.routes[r.route].name), f('Time', fmtTime(r.time)), f('Top speed', this.speed(r.topSpeed)), f('Crashes', String(r.crashes)), f('Best trick', r.bestTrick ? `${r.bestTrick.name}, ${r.bestTrick.points.toLocaleString('en-US')}` : 'Kept it tidy'), f('Best combo', r.bestCombo.toLocaleString('en-US')));
  }

  debrief(o: Offer, r: RunResult, s: Settlement): void {
    const t = o.template;
    const stamp = { pristine: 'Perfect', intact: 'Intact', damaged: 'Damaged', ruined: 'Ruined' }[s.grade];
    const save = this.game.save!;
    this.open(
      'debrief', SETTLEMENTS['iron-hollow'].art, () => this.game.enter('iron-hollow'),
      h('article.docket.receipt', { 'data-faction': t.faction },
        h('div.docket-main', {},
          h('h1', { text: 'Delivered' }), h('p.client', { text: `${t.cargo.name}, ${r.integrity}% intact` }),
          h('p', { text: s.grade === 'pristine' || s.grade === 'intact' ? t.thanks : t.damaged }),
          this.resultFacts(r), h('strong.stamp', { 'data-grade': s.grade, text: stamp })),
        h('div.docket-stub', {},
          h('table.pay-lines', {}, h('tbody', {}, ...s.lines.map((l) => h('tr', {}, h('th', { scope: 'row', text: l.label }), h('td', { text: l.amount > 0 ? `+${l.amount}` : String(l.amount) }))), h('tr.total', {}, h('th', { scope: 'row', text: 'Paid' }), h('td', { 'data-total': true, text: String(s.total) })))),
          h('p.balance', { text: `You now have ${credits(save.credits)}. Game saved.` }),
          this.btn('Enter Iron Hollow', () => this.game.enter('iron-hollow'), 'primary', { 'data-first': true })),
      ),
    );
  }

  collapsed(o: Offer): void {
    this.open(
      'debrief', 'art/ravine-leap.webp', () => this.game.enter('frostgate'),
      h('section.sheet.small', {}, h('h1', { text: 'Pulled off the mountain' }), h('p', { text: `The Guild sled found you before the cold finished. ${o.template.cargo.name} did not make it.` }), h('p', { text: 'No charge, no pay. Your credits and gear are untouched, and the terminal has other work.' }), h('div.actions', {}, this.btn('Wake up in Frostgate', () => this.game.enter('frostgate'), 'primary', { 'data-first': true }))),
    );
  }

  freeSummary(r: RunResult, record: boolean, before: number): void {
    const g = this.game;
    const leave = (): void => (g.save && this.cameFromHub ? g.enter(g.save.location) : g.toTitle());
    const note = record && before > 0 ? `New best on ${HARROW_FACE.routes[r.route].name}. The old one was ${before.toLocaleString('en-US')}.` : record ? `First score on ${HARROW_FACE.routes[r.route].name}. Now beat it.` : before > 0 ? `Your best here is ${before.toLocaleString('en-US')}.` : '';
    this.open(
      'debrief', 'art/iron-hollow.webp', leave,
      h('section.sheet', {}, h('h1', { text: 'End of the line' }),
        h('div.big-score', {}, h('b', { 'data-style': true, text: r.style.toLocaleString('en-US') }), h('span', { text: 'style' })),
        note ? h('p', { text: note }) : null, this.resultFacts(r),
        h('div.actions', {}, this.btn('Ride again', () => void g.rideAgain(), 'primary', { 'data-first': true }), this.btn('Change route', () => void this.freeRide()), this.btn('Leave', leave))),
    );
  }

  // Pause and settings

  pause(): void {
    const g = this.game;
    const free = g.run?.config.mode === 'free';
    this.open(
      'pause', '', () => g.resume(),
      h('section.sheet.small', {}, h('h1', { text: 'Paused' }),
        h('div.stack', {},
          this.btn('Resume', () => g.resume(), 'primary', { 'data-first': true }),
          this.btn('Back to last relay', () => g.toRelay()),
          free ? this.btn('Start over', () => void g.rideAgain()) : null,
          this.btn('Tricks', () => this.tricks(() => this.pause())),
          this.btn('Settings', () => this.settings(() => this.pause())),
          this.btn(free ? 'Leave run' : 'Turn back to Frostgate', () => g.abandon())),
        free ? null : h('p.hint', { text: 'Turning back keeps the contract. You can try again.' })),
    );
  }

  settings(back: () => void, tab = 'Display'): void {
    const g = this.game;
    const s = g.settings;
    const apply = (): void => g.applySettings();
    const range = (label: string, key: keyof Settings, min: number, max: number, step: number, fmt: (v: number) => string): HTMLElement => {
      const out = h('output', { text: fmt(s[key] as number) });
      const inp = h('input', { type: 'range', min, max, step, value: s[key] as number, 'aria-label': label, oninput: (e) => {
        (s as unknown as Record<string, number>)[key] = Number((e.target as HTMLInputElement).value);
        out.textContent = fmt(s[key] as number);
        apply();
      } });
      return h('label.set', {}, h('span', { text: label }), inp, out);
    };
    const toggle = (label: string, key: keyof Settings, note = ''): HTMLElement => {
      const b = h('button.switch', { type: 'button', role: 'switch', 'aria-checked': String(s[key]), 'aria-label': label, onclick: () => {
        (s as unknown as Record<string, boolean>)[key] = !s[key];
        b.setAttribute('aria-checked', String(s[key]));
        b.textContent = s[key] ? 'On' : 'Off';
        apply();
      } }, s[key] ? 'On' : 'Off');
      return h('div.set', {}, h('span', {}, label, note ? h('small', { text: note }) : null), b);
    };
    const choice = (label: string, key: keyof Settings, opts: [string, string][]): HTMLElement => {
      const row = h('div.choices', { role: 'radiogroup', 'aria-label': label }, ...opts.map(([v, n]) => h('button.chip', { type: 'button', role: 'radio', 'aria-checked': String(s[key] === v), onclick: (e) => {
        (s as unknown as Record<string, string>)[key] = v;
        row.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b === e.currentTarget)));
        apply();
      } }, n)));
      return h('div.set', {}, h('span', { text: label }), row);
    };
    const pct = (v: number): string => `${Math.round(v * 100)}%`;
    const tabs: Record<string, () => (Node | null)[]> = {
      Display: () => [
        choice('Quality', 'quality', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']]),
        range('Resolution', 'resolution', 0.5, 1, 0.05, pct),
        toggle('Adjust resolution automatically', 'adaptive', 'Lowers resolution when frames run slow'),
        toggle('Shadows', 'shadows'), toggle('Glow', 'bloom'),
        range('Snow and spray', 'particles', 0.2, 1.3, 0.1, pct),
        choice('Speed in', 'units', [['kmh', 'km/h'], ['mph', 'mph']]),
        toggle('Developer overlay', 'debug', 'Frame rate, velocity, route and collision readouts'),
      ],
      Camera: () => [
        range('Field of view', 'fov', 52, 86, 1, (v) => `${v}\u00b0`),
        range('Distance', 'cameraDistance', 0.8, 1.5, 0.05, pct),
        range('Speed response', 'cameraSpeed', 0, 1, 0.05, pct),
        range('Shake', 'shake', 0, 1, 0.05, pct),
        range('Look sensitivity', 'lookSensitivity', 0.3, 2, 0.1, pct),
        toggle('Invert look up and down', 'invertLook'),
      ],
      Controls: () => [this.bindings(() => this.settings(back, 'Controls')), range('Steering sensitivity', 'steerSensitivity', 0.6, 1.4, 0.05, pct), range('Stick dead zone', 'deadzone', 0.05, 0.4, 0.01, pct), toggle('Landing assist', 'landingAssist', 'Lines the board up before touchdown'), toggle('Vibration', 'vibration')],
      Sound: () => [toggle('Mute everything', 'mute'), range('Overall', 'volMaster', 0, 1, 0.05, pct), range('Wind and mountain', 'volWind', 0, 1, 0.05, pct), range('Board and rider', 'volRide', 0, 1, 0.05, pct), range('Alerts and menus', 'volCues', 0, 1, 0.05, pct), range('Music', 'volMusic', 0, 1, 0.05, pct), h('p.hint', { text: 'No music track ships with this build. A supplied track will use this volume.' })],
      Comfort: () => [
        range('Text size', 'textScale', 0.85, 1.5, 0.05, pct), toggle('High contrast', 'highContrast'), toggle('Reduce motion', 'reducedMotion', 'Removes speed blur, shake and most zoom'),
        toggle('Sound captions', 'soundCaptions', 'Shows important sounds as text'),
        choice('Moth, the goggle assistant', 'moth', [['all', 'Chatty'], ['useful', 'Warnings only'], ['off', 'Silent']]),
        toggle('Coaching on the next run', 'tutorial'),
      ],
      'Save data': () => [this.saveData(() => this.settings(back, 'Save data'), back)],
    };
    const nav = h('div.tabs', { role: 'tablist' }, ...Object.keys(tabs).map((t) => h('button.tab', { type: 'button', role: 'tab', 'aria-selected': String(t === tab), 'data-first': t === tab, onclick: () => this.settings(back, t) }, t)));
    this.open('settings', null, back, h('section.sheet.wide', {}, h('header.settings-head', {}, h('h1', { text: 'Settings' }), this.btn('Done', back, 'primary')), nav, h('div.set-list', { role: 'tabpanel' }, ...tabs[tab]())));
  }

  private bindings(refresh: () => void): HTMLElement {
    const g = this.game;
    const s = g.settings;
    const rows = (Object.keys(ACTION_LABEL) as Action[]).map((a) => {
      const kb = h('button.bind', { type: 'button', 'aria-label': `Change key for ${ACTION_LABEL[a]}`, onclick: () => {
        kb.textContent = 'Press a key';
        g.input.capture = ({ key }) => {
          if (key && key !== 'Escape') {
            // A key can only do one thing, so take it away from its old action first.
            for (const o of Object.keys(s.keys) as Action[]) if (o !== a && s.keys[o].length > 1) s.keys[o] = s.keys[o].filter((k) => k !== key);
            const clash = (Object.keys(s.keys) as Action[]).find((o) => o !== a && s.keys[o].includes(key));
            if (clash) {
              this.toast(`${keyName(key)} is the only key for "${ACTION_LABEL[clash]}". Change that one first.`);
            } else s.keys[a] = [key, ...s.keys[a].filter((k) => k !== key)].slice(0, 2);
            g.applySettings();
          }
          refresh();
        };
      } }, s.keys[a].map(keyName).join(' or '));
      const isPad = a !== 'left' && a !== 'right';
      const pd = isPad
        ? h('button.bind', { type: 'button', 'aria-label': `Change gamepad button for ${ACTION_LABEL[a]}`, onclick: () => {
            pd.textContent = 'Press a button';
            g.input.capture = ({ button }) => {
              if (button !== undefined) {
                const old = s.pad[a as PadAction];
                for (const o of Object.keys(s.pad) as PadAction[]) if (s.pad[o] === button) s.pad[o] = old;
                s.pad[a as PadAction] = button;
                g.applySettings();
              }
              refresh();
            };
          } }, PAD_NAMES[s.pad[a as PadAction]] ?? '?')
        : h('span.bind.fixed', { text: 'Left stick' });
      return h('tr', {}, h('th', { scope: 'row', text: ACTION_LABEL[a] }), h('td', {}, kb), h('td', {}, pd));
    });
    return h('div.binds', {},
      h('table', {}, h('thead', {}, h('tr', {}, h('th', { text: 'Action' }), h('th', { text: 'Keyboard' }), h('th', { text: 'Gamepad' }))), h('tbody', {}, ...rows)),
      h('p.hint', { text: 'Drag with the mouse or use the right stick to look around. How to do every trick is under Tricks in the menu.' }),
      this.btn('Restore default controls', () => {
        s.keys = structuredClone(DEFAULT_KEYS);
        s.pad = { ...DEFAULT_PAD };
        g.applySettings();
        refresh();
      }));
  }

  private saveData(refresh: () => void, back: () => void): HTMLElement {
    const g = this.game;
    const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: () => {
      const f = file.files?.[0];
      if (!f) return;
      void f.text().then((t) => {
        const r = parseSave(t);
        if (!r.ok) {
          this.toast(r.reason);
          return;
        }
        g.save = r.save;
        g.persist();
        this.toast('Save imported.');
        g.continueGame();
      });
    } });
    const inRun = !!g.run;
    return h('div.save-tools', {},
      h('p', { text: g.save ? `Day ${g.save.day}, ${g.save.stats.deliveries} delivered, ${credits(g.save.credits)}. Saved in this browser after every contract, purchase and conversation.` : 'There is no saved game in this browser yet.' }),
      h('div.actions', {},
        g.save ? this.btn('Export save', () => {
          const url = URL.createObjectURL(new Blob([exportSave(g.save!)], { type: 'application/json' }));
          h('a', { href: url, download: `whiteout-save-day-${g.save!.day}.json` }).click();
          setTimeout(() => URL.revokeObjectURL(url), 2000);
        }) : null,
        inRun ? null : this.btn('Import save', () => file.click()),
        inRun || !g.save ? null : this.btn('Delete save', () => this.confirm('Delete this save?', 'This removes your progress from this browser. One backup copy stays until you start again.', 'Delete save', () => { g.slot.clear(); g.save = null; g.offer = null; g.toTitle(); }, refresh), 'danger'),
        this.btn('Reset settings', () => { Object.assign(g.settings, defaultSettings(g.isTouch)); g.applySettings(); this.settings(back, 'Save data'); this.toast('Settings are back to default.'); })),
      inRun ? h('p.hint', { text: 'Import and delete are available outside a run.' }) : null,
      file);
  }
}
