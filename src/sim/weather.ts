import { clamp01, lerp, smoothstep, type V3 } from './math';
import { makeRng, Noise2 } from './rng';

export type WeatherKind = 'calm' | 'gusty' | 'storm';

export interface Front {
  start: number;
  duration: number;
  strength: number;
}

export interface WeatherPlan {
  kind: WeatherKind;
  seed: number;
  fronts: Front[];
  /** Prevailing wind heading and speed in m/s. */
  windYaw: number;
  windSpeed: number;
  tempC: number;
}

export const WEATHER_LABEL: Record<WeatherKind, string> = {
  calm: 'Light snow',
  gusty: 'Gusting, one whiteout likely',
  storm: 'Storm, repeated whiteouts',
};

/** Seeds a full forecast up front so the briefing can describe exactly what will happen. */
export function planWeather(kind: WeatherKind, seed: number): WeatherPlan {
  const rng = makeRng(seed ^ 0x51f0);
  const fronts: Front[] = [];
  const count = kind === 'calm' ? 0 : kind === 'gusty' ? 1 : 3;
  let t = kind === 'storm' ? 24 + rng() * 10 : 46 + rng() * 26;
  for (let i = 0; i < count; i++) {
    const duration = lerp(14, 24, rng());
    fronts.push({ start: t, duration, strength: kind === 'storm' ? lerp(0.75, 1, rng()) : lerp(0.55, 0.8, rng()) });
    t += duration + lerp(16, 30, rng());
  }
  return {
    kind, seed, fronts,
    windYaw: lerp(1.1, 1.9, rng()) * (rng() < 0.5 ? -1 : 1),
    windSpeed: kind === 'calm' ? 3 : kind === 'gusty' ? 8 : 12,
    tempC: kind === 'calm' ? -31 : kind === 'gusty' ? -38 : -46,
  };
}

export class Weather {
  /** 0 clear .. 1 full whiteout. */
  whiteout = 0;
  /** Distance in metres at which fog hides about two thirds of contrast. */
  visibility = 3000;
  readonly wind: V3 = { x: 0, y: 0, z: 0 };
  tempC: number;
  /** Seconds until the next front, or -1. */
  incoming = -1;
  private readonly noise: Noise2;

  constructor(readonly plan: WeatherPlan) {
    this.noise = new Noise2(plan.seed + 3);
    this.tempC = plan.tempC;
  }

  update(t: number, shelter: number): void {
    let w = 0;
    this.incoming = -1;
    for (const f of this.plan.fronts) {
      const k = smoothstep(f.start, f.start + 4, t) * (1 - smoothstep(f.start + f.duration - 5, f.start + f.duration, t));
      w = Math.max(w, k * f.strength);
      const wait = f.start - t;
      if (wait > 0 && (this.incoming < 0 || wait < this.incoming)) this.incoming = wait;
    }
    this.whiteout = w;
    const base = this.plan.kind === 'calm' ? 3000 : this.plan.kind === 'gusty' ? 1500 : 700;
    this.visibility = 1 / lerp(1 / base, 1 / 62, clamp01(w) ** 1.4);
    const gust = 0.65 + 0.5 * this.noise.get(t * 0.23, 3.1) + 0.3 * this.noise.get(t * 0.9, 8.7);
    const s = this.plan.windSpeed * (1 + w * 1.1) * Math.max(0.1, gust) * (1 - shelter * 0.7);
    const yaw = this.plan.windYaw + this.noise.get(t * 0.08, 20) * 0.5;
    this.wind.x = Math.sin(yaw) * s;
    this.wind.z = -Math.cos(yaw) * s;
    this.tempC = this.plan.tempC - w * 9;
  }
}
