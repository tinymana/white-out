import type { Action } from '../input/actions';

/** Coaching steps shown during a first descent and in practice. Each clears when the rider actually does it. */
export interface TutorialStep {
  id: string;
  text: string;
  keys: Action[];
  touch: string;
}

export const TUTORIAL: readonly TutorialStep[] = [
  { id: 'carve', text: 'Steer both ways. Smooth turns hold speed, hard ones skid.', keys: ['left', 'right'], touch: 'Drag the left pad sideways to steer. Smooth turns hold speed.' },
  { id: 'tuck', text: 'Tuck to go faster on open snow.', keys: ['tuck'], touch: 'Push the left pad up to tuck and go faster.' },
  { id: 'brake', text: 'Brake before tight corners.', keys: ['brake'], touch: 'Pull the left pad down to brake.' },
  { id: 'jump', text: 'Hold to load the board, release to pop.', keys: ['jump'], touch: 'Hold Jump to load the board, release to pop.' },
  { id: 'boost', text: 'Boost burns the cell that also heats your suit. Clean carves recharge it.', keys: ['boost'], touch: 'Boost burns the cell that also heats your suit.' },
  { id: 'grab', text: 'In the air, hold grab and land it. Any direction changes the grab.', keys: ['grab'], touch: 'In the air, hold Grab and land it. Drag the pad to change the grab.' },
  { id: 'spin', text: 'In the air, hold a direction to spin. Let go and it lines up the landing.', keys: ['left', 'right'], touch: 'In the air, drag the pad sideways to spin.' },
  { id: 'flip', text: 'In the air, press tuck for a frontflip or brake for a backflip.', keys: ['tuck', 'brake'], touch: 'In the air, push the pad up for a frontflip, down for a backflip.' },
  { id: 'rail', text: 'Ride up a pipe, log or girder to grind it. Steer to turn it into a boardslide.', keys: [], touch: 'Ride up a pipe or log to grind it. Steer for a boardslide.' },
];

/** Shown from the title, hub and pause menus. `{action}` becomes the current key, button or touch control. */
export const TRICK_LIST: readonly { name: string; how: string; worth: string }[] = [
  { name: 'Spin', how: 'In the air, hold {left} or {right}. Hold a direction while loading the jump to spin faster.', worth: '180 is 200, 360 is 500, 540 is 900, 720 is 1,400' },
  { name: 'Flip', how: 'In the air, press {tuck} for a frontflip or {brake} for a backflip. Add a spin for a Misty or a Rodeo.', worth: '700, a double is 2,200' },
  { name: 'Grab', how: 'In the air, hold {grab} for an Indy. Then left for Melon, right for Stalefish, up for Nose, down for Tail. Hold it longer to tweak it.', worth: '150 plus 260 a second' },
  { name: 'Grind', how: 'Ride up or land on a pipe, log or girder. Steer to swing round into a boardslide. {jump} pops off.', worth: '45 a metre, 75 for a boardslide' },
  { name: 'Press', how: 'On the snow, hold {grab} to ride the tail. Hold {tuck} as well for the nose.', worth: '170 a second, and it keeps a combo alive' },
  { name: 'Close call', how: 'Pass within a metre of a tree or rock at speed.', worth: '120' },
];
