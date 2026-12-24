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
];
