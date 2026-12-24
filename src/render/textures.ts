import * as THREE from 'three';
import { makeRng } from '../sim/rng';

/** Tiling gradient noise so every procedural texture wraps seamlessly. */
function tileNoise(size: number, period: number, seed: number): Float32Array {
  const rng = makeRng(seed);
  const gx = new Float32Array(period * period);
  const gy = new Float32Array(period * period);
  for (let i = 0; i < gx.length; i++) {
    const a = rng() * Math.PI * 2;
    gx[i] = Math.cos(a);
    gy[i] = Math.sin(a);
  }
  const out = new Float32Array(size * size);
  const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * period;
    const y0 = Math.floor(fy);
    const ty = fy - y0;
    const v = fade(ty);
    const r0 = (y0 % period) * period;
    const r1 = ((y0 + 1) % period) * period;
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * period;
      const x0 = Math.floor(fx);
      const tx = fx - x0;
      const u = fade(tx);
      const c0 = x0 % period;
      const c1 = (x0 + 1) % period;
      const a = gx[r0 + c0] * tx + gy[r0 + c0] * ty;
      const b = gx[r0 + c1] * (tx - 1) + gy[r0 + c1] * ty;
      const c = gx[r1 + c0] * tx + gy[r1 + c0] * (ty - 1);
      const d = gx[r1 + c1] * (tx - 1) + gy[r1 + c1] * (ty - 1);
      out[y * size + x] = (a + (b - a) * u + (c - a + (a - b - c + d) * u) * v) * 1.5;
    }
  }
  return out;
}

function tileFbm(size: number, period: number, octaves: number, seed: number, gain = 0.5): Float32Array {
  const out = new Float32Array(size * size);
  let amp = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const n = tileNoise(size, period << o, seed + o * 13);
    for (let i = 0; i < out.length; i++) out[i] += n[i] * amp;
    norm += amp;
    amp *= gain;
  }
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}

function dataTexture(data: Uint8Array, size: number, aniso: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

const b8 = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 255)));

/**
 * RG: snow surface normal, B: large tonal variation, A: ice fracture lines.
 */
export function makeSnowTexture(aniso: number): THREE.DataTexture {
  const S = 512;
  const grain = tileFbm(S, 24, 4, 11, 0.62);
  const drift = tileFbm(S, 5, 4, 29, 0.5);
  const crackA = tileFbm(S, 6, 4, 47, 0.55);
  const crackB = tileFbm(S, 9, 3, 53, 0.55);
  const h = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const o = y * S + x;
      // Wind-packed ripples, bent by the drift layer.
      const rip = Math.sin(((x * 2 + y) / S) * Math.PI * 2 * 9 + drift[o] * 9);
      h[o] = grain[o] * 2.6 + drift[o] * 7 + rip * 0.45 * (0.5 + drift[o]);
    }
  }
  const d = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const o = y * S + x;
      const dx = h[y * S + ((x + 1) % S)] - h[y * S + ((x + S - 1) % S)];
      const dy = h[((y + 1) % S) * S + x] - h[((y + S - 1) % S) * S + x];
      const l = 1 / Math.hypot(dx, dy, 1);
      const ridge = Math.max(0, 1 - Math.abs(crackA[o]) * 26) * 0.9 + Math.max(0, 1 - Math.abs(crackB[o]) * 40) * 0.6;
      d[o * 4] = b8(-dx * l * 0.5 + 0.5);
      d[o * 4 + 1] = b8(-dy * l * 0.5 + 0.5);
      d[o * 4 + 2] = b8(drift[o] * 0.9 + 0.5);
      d[o * 4 + 3] = b8(ridge);
    }
  }
  return dataTexture(d, S, aniso);
}

/** R, G: independent soft noise, B: rock strata noise, A: sharp glitter seed. */
export function makeNoiseTexture(aniso: number): THREE.DataTexture {
  const S = 512;
  const a = tileFbm(S, 4, 6, 71, 0.55);
  const b = tileFbm(S, 8, 5, 83, 0.55);
  const c = tileFbm(S, 12, 5, 97, 0.65);
  const rng = makeRng(5);
  const d = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    d[i * 4] = b8(a[i] * 1.1 + 0.5);
    d[i * 4 + 1] = b8(b[i] * 1.1 + 0.5);
    d[i * 4 + 2] = b8(0.5 + c[i] * 1.2);
    d[i * 4 + 3] = b8(rng() ** 6);
  }
  return dataTexture(d, S, aniso);
}

/** Soft lumpy puff for spray, avalanche cloud and steam. */
export function makePuffTexture(): THREE.CanvasTexture {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const img = g.createImageData(S, S);
  const n = tileFbm(S, 4, 4, 131, 0.6);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (x / S) * 2 - 1;
      const dy = (y / S) * 2 - 1;
      const r = Math.hypot(dx, dy);
      const o = y * S + x;
      const a = Math.max(0, 1 - r - n[o] * 0.45 * Math.min(1, r * 2.2));
      const v = 200 + n[o] * 90 - dy * 26;
      img.data[o * 4] = img.data[o * 4 + 1] = img.data[o * 4 + 2] = Math.max(0, Math.min(255, v));
      img.data[o * 4 + 3] = Math.min(255, a ** 1.5 * 330) * (r < 0.98 ? 1 : 0);
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

/** Canvas helper for signs, plates and the board top sheet. */
export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
