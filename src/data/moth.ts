/**
 * MOTH, the second-hand assistant living in the player's goggles. Lines are
 * grouped by trigger; `level` 1 lines are useful, level 2 lines are only chatter.
 */
export type MothCue =
  | 'start' | 'forkBoth' | 'whiteoutSoon' | 'whiteoutHit' | 'whiteoutClear' | 'avalancheWarn' | 'avalancheGo' | 'avalancheClear' | 'avalancheCaught'
  | 'crash' | 'crashAgain' | 'cargoLow' | 'cold50' | 'cold80' | 'cold100' | 'warm' | 'batteryLow' | 'checkpoint' | 'late' | 'bigTrick' | 'offRoute' | 'finishClean' | 'finishRough' | 'reset' | 'idle' | 'ice' | 'gallery' | 'busted' | 'bigCombo' | 'dareDone' | 'closeCall';

export const MOTH: Record<MothCue, { level: 1 | 2; lines: string[] }> = {
  start: { level: 2, lines: ['Moth online. Firmware 3.1. Two updates behind and proud of it.', 'Good morning. It is not a good morning, but the phrase is hard-coded.', 'Cargo sealed. Goggles sealed. Judgement pending.'] },
  forkBoth: { level: 1, lines: ['Fork ahead. {left} is left, {right} is right.'] },
  whiteoutSoon: { level: 1, lines: ['Pressure dropping. Whiteout in about five seconds.', 'White wall coming in. Find the marker lamps and stay between them.'] },
  whiteoutHit: { level: 2, lines: ['Visibility is now a rumour.', 'I can see the lamps. Follow the lamps.'] },
  whiteoutClear: { level: 2, lines: ['Clearing. The mountain is still there. Disappointing.'] },
  avalancheWarn: { level: 1, lines: ['Slab is cracking above you. Move. Now would be good.', 'That noise is the snowpack changing its mind. Go.'] },
  avalancheGo: { level: 1, lines: ['It has let go. Do not look back. I will do that for both of us.'] },
  avalancheClear: { level: 2, lines: ['Slide has stopped. You did not. Well done.'] },
  avalancheCaught: { level: 1, lines: ['Dug out. You are upright. I have revised my opinion of up.'] },
  crash: { level: 2, lines: ['That was a tree-shaped decision.', 'Logging that as "terrain sampling".', 'Everything hurts equally. That is technically symmetry.', 'I felt that, and I am a pair of goggles.'] },
  crashAgain: { level: 1, lines: ['Brake before the hard turns, not during them. S or the left trigger.', 'You are asking for more edge than the snow has. Ease the turn, then press.'] },
  cargoLow: { level: 1, lines: ['Cargo is below half. Land softer or land less.', 'The crate is rattling. It did not rattle before.'] },
  cold50: { level: 1, lines: ['Core temperature sliding. Vents and relay lamps will help.'] },
  cold80: { level: 1, lines: ['You are getting properly cold. Stop boosting and let the heater run.'] },
  cold100: { level: 1, lines: ['Hypothermia. Get to a vent or get to the door.'] },
  warm: { level: 2, lines: ['Thermal vent. Stand in it. Romantic, isn\u2019t it.'] },
  batteryLow: { level: 1, lines: ['Cell is empty, so your heater is off. Clean carves put charge back.'] },
  checkpoint: { level: 2, lines: ['Relay logged. If you fall over, we start again from here.', 'Relay. Someone still changes these bulbs. Nobody knows who.'] },
  late: { level: 1, lines: ['We are past the deadline. Pay is dropping, dignity already has.'] },
  bigTrick: { level: 2, lines: ['Unnecessary. Do it again.', 'The cargo is insured against theft, not that.'] },
  offRoute: { level: 1, lines: ['You have left the trail. The trail misses you.'] },
  finishClean: { level: 2, lines: ['Door in sight. Try to look like this was easy.'] },
  finishRough: { level: 2, lines: ['Door in sight. Try to look alive.'] },
  reset: { level: 2, lines: ['Back at the relay. We will not discuss it.'] },
  idle: { level: 2, lines: ['Downhill is the one pointing down.', 'We can wait here until 2095 if you prefer.'] },
  ice: { level: 1, lines: ['Ice. Flat board, no sudden moves.', 'That shiny patch is ice. Set your line before it, not on it.'] },
  busted: { level: 2, lines: ['And that is why we do not count points before landing.', 'The mountain has reclaimed your points.', 'Combo gone. The crash was very fluid, though.'] },
  bigCombo: { level: 2, lines: ['I have saved that one. Nobody will believe either of us.', 'Banked. The lift crew are pretending they were not watching.', 'That was unreasonable. Points awarded.'] },
  dareDone: { level: 1, lines: ['Dare settled. Somebody in Frostgate just lost money.'] },
  closeCall: { level: 2, lines: ['That tree has your jacket fibres on it.', 'I closed my lens for that one.'] },
  gallery: { level: 2, lines: ['Avalanche gallery. Built to hold the mountain up. So far.'] },
};
