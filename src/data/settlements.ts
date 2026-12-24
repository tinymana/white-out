/** Settlement and character content. Dialogue picks the first entry whose conditions match. */

export type SettlementId = 'frostgate' | 'iron-hollow';

export interface Condition {
  minDeliveries?: number;
  maxDeliveries?: number;
  /** Contract template that must have been delivered. */
  done?: string;
  notDone?: string;
  flag?: string;
  notFlag?: string;
  /** Contract currently accepted. */
  carrying?: boolean;
}

export interface Reply {
  text: string;
  answer: string;
  setFlag?: string;
  rep?: { faction: 'guild' | 'relief' | 'hollow' | 'meridian' | 'almanac'; amount: number };
  when?: Condition;
}

export interface Talk {
  when?: Condition;
  lines: string[];
  replies?: Reply[];
}

export interface NpcDef {
  id: string;
  name: string;
  role: string;
  talks: Talk[];
}

export type HotspotAction = 'contracts' | 'shop' | 'depart' | 'lift' | 'talk' | 'records';

export interface HotspotDef {
  id: string;
  label: string;
  hint: string;
  action: HotspotAction;
  npc?: string;
  /** Position over the 16:9 scene art, in percent. */
  x: number;
  y: number;
}

export interface SettlementDef {
  id: SettlementId;
  name: string;
  depth: string;
  art: string;
  intro: string;
  hotspots: HotspotDef[];
}

export const SETTLEMENTS: Record<SettlementId, SettlementDef> = {
  frostgate: {
    id: 'frostgate',
    name: 'Frostgate',
    depth: '180 m under Harrow Face',
    art: 'art/frostgate.webp',
    intro: 'Starter depot. Forty thousand people, one good noodle stall.',
    hotspots: [
      { id: 'board', label: 'Contract terminal', hint: 'Find work', action: 'contracts', x: 56.5, y: 60 },
      { id: 'gear', label: "Pike's bench", hint: 'Buy and fit gear', action: 'shop', x: 86, y: 63 },
      { id: 'odalys', label: 'Odalys Brandt', hint: 'Guild dispatcher', action: 'talk', npc: 'odalys', x: 14, y: 52 },
      { id: 'teo', label: 'Teo', hint: 'Noodles and hearsay', action: 'talk', npc: 'teo', x: 7.5, y: 72 },
      { id: 'hatch', label: 'Upper hatch', hint: 'Route map and departure', action: 'depart', x: 58, y: 30 },
    ],
  },
  'iron-hollow': {
    id: 'iron-hollow',
    name: 'Iron Hollow',
    depth: '90 m under the lower face',
    art: 'art/iron-hollow.webp',
    intro: 'Mining town wrapped around the Bore, a heat shaft nobody outside is allowed to call broken.',
    hotspots: [
      { id: 'holt', label: 'Dagny Holt', hint: 'Bore foreman', action: 'talk', npc: 'holt', x: 47, y: 72 },
      { id: 'console', label: 'Weather console', hint: 'Old surface readings', action: 'records', x: 9.5, y: 56 },
      { id: 'lift', label: 'Ore lift', hint: 'Ride back up to Frostgate', action: 'lift', x: 88, y: 70 },
    ],
  },
};

export const NPCS: Record<string, NpcDef> = {
  odalys: {
    id: 'odalys',
    name: 'Odalys Brandt',
    role: 'Dispatcher, Linewalkers Guild',
    talks: [
      {
        when: { carrying: true },
        lines: ['You are holding a crate and talking to me. One of those is the job.', 'Pilgrim Road if you like your cargo whole. Pylon Line if you like money. The Throat if you like neither of us sleeping.'],
      },
      {
        when: { maxDeliveries: 0 },
        lines: [
          'New name on the wall. Good. We had space.',
          'Rule one: the cargo gets there. Rule two: so do you, if there is time.',
          'Terminal is behind the carts. Take the insulin run. Short, clean, and somebody actually needs it.',
        ],
        replies: [
          { text: 'What happened to the last courier?', answer: 'Which one? Go on, before the light turns.' },
          { text: 'What does the Guild take?', answer: 'Nothing on your first ten. After that, stories. We are short on good ones.' },
        ],
      },
      {
        when: { done: 'almanac-drive', notFlag: 'told-odalys-drive' },
        lines: ['You ran a drive with no sender. I saw the slip.', 'I am not asking what was on it. I am asking if you looked at the label.'],
        replies: [
          { text: 'Surface temperatures. Twenty-three years of them.', answer: 'There is no such file. Meridian told the council it burned in the seventies. So. Mind who hears you say that.', setFlag: 'told-odalys-drive', rep: { faction: 'guild', amount: 2 } },
          { text: 'I do not read other people\u2019s mail.', answer: 'Good answer. Keep using it.', setFlag: 'told-odalys-drive' },
        ],
      },
      {
        when: { minDeliveries: 3 },
        lines: ['Three clean arrivals. I have started writing your name in ink.', 'Dispatch keeps asking why the lower face is colder than the forecast. I keep asking who writes the forecast.'],
      },
      {
        when: { minDeliveries: 1 },
        lines: ['You came back with an empty pack and both knees. That puts you in the top half.', 'Pike has kit worth the money now that you have money.'],
      },
    ],
  },
  teo: {
    id: 'teo',
    name: 'Teo',
    role: 'Noodle stall',
    talks: [
      {
        when: { maxDeliveries: 0 },
        lines: ['Sit. Eat. First bowl is free, second bowl you tell me what the sky looked like.', 'My grandmother said it used to be blue. She also said fish were free, so.'],
      },
      {
        when: { done: 'meridian-cells' },
        lines: ['You carried Meridian crates? My nephew loads those. Always two more than the paper says.', 'I sell soup. I notice when somebody is hiding two bowls.'],
      },
      {
        when: { minDeliveries: 1 },
        lines: ['So. What did it look like?', 'Grey. Everyone says grey. One day somebody will come in here and say another colour and I will close the shop.'],
        replies: [
          { text: 'There is a light in the valley. Blue-green.', answer: 'The Stack. Meridian says it pulls heat up for us. Funny. Heat that goes up and nobody gets warmer.', when: { notFlag: 'asked-stack' }, setFlag: 'asked-stack' },
          { text: 'Grey.', answer: 'Grey. Eat your noodles.' },
        ],
      },
    ],
  },
  holt: {
    id: 'holt',
    name: 'Dagny Holt',
    role: 'Foreman, Iron Hollow Union',
    talks: [
      {
        when: { done: 'bore-gears' },
        lines: ['Hear that? That is the Bore turning over. Your gears.', 'It should be louder. We drilled for twice the heat we get. Meter on the wall says the rest goes "to distribution".'],
      },
      {
        when: { done: 'insulin-run', maxDeliveries: 1 },
        lines: ['You are the one with the vials. Nineteen people say thank you. Eighteen, the nineteenth is asleep, but she would.', 'That behind the glass is the Bore. Look all you like. Do not lean on it.'],
        replies: [
          { text: 'What does it do?', answer: 'Brings heat up from eleven kilometres down. Used to feel it in the floor. Ask me why you cannot now.', setFlag: 'asked-bore' },
          { text: 'Just here for the lift.', answer: 'End of the gallery. Mind the ice, it is the only thing down here that works properly.' },
        ],
      },
      {
        lines: ['Lift is running. Mostly.', 'If you are carrying something of mine, it goes on the bench. If you are not, bring me something of mine.'],
      },
    ],
  },
};

/** Lore entries for the console, unlocked by progress. */
export const RECORDS: { title: string; body: string; when?: Condition }[] = [
  { title: 'Harrow Face, automatic station', body: 'Reading for tonight: minus 31. Forecast supplied by Meridian Thermal: minus 44. Difference logged. Difference has been logged every night for nine years.' },
  { title: 'Bore output', body: 'Heat raised: 212 megawatts. Heat delivered to Iron Hollow: 24. Heat delivered to Frostgate: 31. Remainder: distribution.', when: { minDeliveries: 2 } },
  { title: 'Fragment, station 9', body: 'The surface was warming in 2071. Four winters in a row. Then the Stack was lit, and it was not.', when: { done: 'almanac-drive' } },
];
