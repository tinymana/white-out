import type { Store } from './save';
import { DEFAULT_KEYS, DEFAULT_PAD, type KeyMap, type PadMap } from '../input/actions';

export interface Settings {
  quality: 'low' | 'medium' | 'high' | 'ultra';
  resolution: number;
  shadows: boolean;
  bloom: boolean;
  particles: number;
  adaptive: boolean;
  fov: number;
  cameraDistance: number;
  cameraSpeed: number;
  shake: number;
  lookSensitivity: number;
  invertLook: boolean;
  steerSensitivity: number;
  deadzone: number;
  landingAssist: boolean;
  tutorial: boolean;
  vibration: boolean;
  textScale: number;
  highContrast: boolean;
  reducedMotion: boolean;
  soundCaptions: boolean;
  moth: 'off' | 'useful' | 'all';
  units: 'kmh' | 'mph';
  mute: boolean;
  volMaster: number;
  volWind: number;
  volRide: number;
  volCues: number;
  volMusic: number;
  debug: boolean;
  keys: KeyMap;
  pad: PadMap;
}

export function defaultSettings(touch = false, prefersReduced = false): Settings {
  return {
    quality: touch ? 'medium' : 'high', resolution: 1, shadows: true, bloom: true, particles: 1, adaptive: true,
    fov: 66, cameraDistance: 1, cameraSpeed: 0.8, shake: prefersReduced ? 0 : 0.6, lookSensitivity: 1, invertLook: false, steerSensitivity: 1, deadzone: 0.14,
    landingAssist: true, tutorial: true, vibration: true, textScale: 1, highContrast: false, reducedMotion: prefersReduced, soundCaptions: true, moth: 'all', units: 'kmh',
    mute: false, volMaster: 0.8, volWind: 0.7, volRide: 0.8, volCues: 0.8, volMusic: 0.6, debug: false,
    keys: structuredClone(DEFAULT_KEYS), pad: { ...DEFAULT_PAD },
  };
}

const KEY = 'whiteout.settings';

/** Merges stored values over defaults, keeping only fields whose type still matches. */
export function loadSettings(store: Store | null, base: Settings): Settings {
  let raw: unknown;
  try {
    raw = JSON.parse(store?.getItem(KEY) ?? 'null');
  } catch {
    raw = null;
  }
  if (typeof raw !== 'object' || raw === null) return base;
  const src = raw as Record<string, unknown>;
  const out = { ...base } as unknown as Record<string, unknown>;
  for (const k of Object.keys(base)) {
    if (k === 'keys' || k === 'pad') continue;
    const v = src[k];
    if (typeof v === typeof out[k] && (typeof v !== 'number' || Number.isFinite(v))) out[k] = v;
  }
  if (!['low', 'medium', 'high', 'ultra'].includes(out.quality as string)) out.quality = base.quality;
  if (!['off', 'useful', 'all'].includes(out.moth as string)) out.moth = base.moth;
  const keys = structuredClone(base.keys);
  if (typeof src.keys === 'object' && src.keys !== null) {
    for (const a of Object.keys(keys) as (keyof KeyMap)[]) {
      const list = (src.keys as Record<string, unknown>)[a];
      if (Array.isArray(list) && list.length && list.every((c) => typeof c === 'string')) keys[a] = list as string[];
    }
  }
  const pad = { ...base.pad };
  if (typeof src.pad === 'object' && src.pad !== null) {
    for (const a of Object.keys(pad) as (keyof PadMap)[]) {
      const b = (src.pad as Record<string, unknown>)[a];
      if (typeof b === 'number' && b >= 0 && b < 20) pad[a] = b;
    }
  }
  return { ...(out as unknown as Settings), keys, pad };
}

export function saveSettings(store: Store | null, s: Settings): void {
  try {
    store?.setItem(KEY, JSON.stringify(s));
  } catch {
    /* Private mode or full storage: settings last for this session only. */
  }
}
