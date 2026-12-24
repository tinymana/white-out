export type Action = 'left' | 'right' | 'tuck' | 'brake' | 'jump' | 'boost' | 'grab' | 'interact' | 'reset' | 'pause';

export const ACTION_LABEL: Record<Action, string> = {
  left: 'Steer left', right: 'Steer right', tuck: 'Tuck', brake: 'Brake', jump: 'Jump', boost: 'Boost', grab: 'Grab', interact: 'Get up / interact', reset: 'Back to last relay', pause: 'Pause',
};

export type KeyMap = Record<Action, string[]>;
export const DEFAULT_KEYS: KeyMap = {
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  tuck: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  jump: ['Space'],
  boost: ['ShiftLeft', 'ShiftRight'],
  grab: ['KeyF', 'KeyJ'],
  interact: ['KeyE', 'Enter'],
  reset: ['KeyR'],
  pause: ['Escape', 'KeyP'],
};

/** Standard Gamepad button indices. Steering is always the left stick or D-pad. */
export type PadAction = Exclude<Action, 'left' | 'right'>;
export type PadMap = Record<PadAction, number>;
export const DEFAULT_PAD: PadMap = { tuck: 7, brake: 6, jump: 0, boost: 5, grab: 2, interact: 1, reset: 3, pause: 9 };
export const PAD_NAMES = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'L3', 'R3', 'D-pad up', 'D-pad down', 'D-pad left', 'D-pad right', 'Home'];

export function keyName(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  const named: Record<string, string> = {
    ArrowLeft: '\u2190', ArrowRight: '\u2192', ArrowUp: '\u2191', ArrowDown: '\u2193', Space: 'Space', ShiftLeft: 'Shift', ShiftRight: 'Right Shift',
    ControlLeft: 'Ctrl', ControlRight: 'Right Ctrl', AltLeft: 'Alt', Escape: 'Esc', Enter: 'Enter', Backquote: '`', Tab: 'Tab',
  };
  return named[code] ?? code;
}
