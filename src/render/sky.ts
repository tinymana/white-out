import * as THREE from 'three';
import { makeRng } from '../sim/rng';
import { ATMOS_PARS, U } from './atmos';

/** Storm sky dome sharing its horizon colour with the fog so distance dissolves cleanly. */
export function makeSky(): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    uniforms: U,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      uniform sampler2D uNoiseTex;
      ${ATMOS_PARS}
      void main() {
        vec3 rd = normalize(vDir);
        float up = max(rd.y, 0.0);
        vec3 zen = vec3(0.060, 0.082, 0.112);
        vec3 col = mix(fogTint(rd), zen, 1.0 - exp(-up * 3.6));
        float sun = max(dot(rd, uSunDir), 0.0);
        if (rd.y > 0.0) {
          vec2 uv = rd.xz / (rd.y + 0.22);
          vec2 drift = uWind.xz * uTime * 0.0006;
          vec4 a = texture2D(uNoiseTex, uv * 0.13 + drift);
          vec4 b = texture2D(uNoiseTex, uv * 0.31 + drift * 1.8 + a.rg * 0.10);
          float c = a.r * 0.62 + b.g * 0.38;
          float body = smoothstep(0.34, 0.68, c);
          float rim = smoothstep(0.42, 0.56, c) * (1.0 - smoothstep(0.56, 0.72, c));
          vec3 dark = vec3(0.082, 0.108, 0.142);
          vec3 lit = vec3(0.40, 0.48, 0.56);
          vec3 cl = mix(lit, dark, body);
          cl += rim * vec3(0.16, 0.18, 0.19) * (0.25 + 1.5 * pow(sun, 4.0));
          col = mix(col, cl, smoothstep(0.02, 0.34, rd.y) * 0.86);
        }
        // Sun smothered behind cloud.
        col += vec3(0.95, 0.90, 0.80) * (pow(sun, 420.0) * 0.55 + pow(sun, 40.0) * 0.17 + pow(sun, 7.0) * 0.07) * (1.0 - uWhite * 0.85);
        col = mix(col, fogTint(rd), uWhite * uWhite * 0.96);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), mat);
  m.frustumCulled = false;
  m.renderOrder = -1000;
  m.matrixAutoUpdate = false;
  return m;
}

const GLOW_FOG = /* glsl */ `
  float glowFade(vec3 wpos) {
    float f = fogAmount(wpos);
    return (1.0 - f) * 0.75 + 0.25 * (1.0 - f * f) * (1.0 - uWhite);
  }`;

/**
 * The Meridian Stack: the cyan heat column that dominates the valley, ringed by
 * road lights. It is visible from the first ridge and is the campaign's long shadow.
 */
export function makeValleyCity(): THREE.Group {
  const g = new THREE.Group();
  const cx = 160;
  const cz = -5900;
  const rng = makeRng(404);

  const additive = (frag: string, extra = ''): THREE.ShaderMaterial =>
    new THREE.ShaderMaterial({
      uniforms: U,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec2 vUv; varying vec3 vW;
        ${extra}
        void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `varying vec2 vUv; varying vec3 vW;\n${ATMOS_PARS}\n${GLOW_FOG}\nvoid main() { ${frag} }`,
    });

  // Light column: crossed cards that fade up into the cloud base.
  const beam = additive(`
    float x = abs(vUv.x - 0.5) * 2.0;
    float core = exp(-x * x * 90.0) * 2.2 + exp(-x * x * 9.0) * 0.32;
    float h = pow(clamp(1.0 - vUv.y, 0.0, 1.0), 2.6);
    float pulse = 0.92 + 0.08 * sin(uTime * 1.3 + vUv.y * 22.0);
    gl_FragColor = vec4(vec3(0.10, 0.78, 0.82) * core * h * pulse * glowFade(vW) * 2.3, 1.0);`);
  const beamGeo = new THREE.PlaneGeometry(760, 2100);
  const b = new THREE.Mesh(beamGeo, beam);
  b.position.set(cx, 1050, cz);
  g.add(b);

  const halo = additive(`
    float r = length(vUv - 0.5) * 2.0;
    gl_FragColor = vec4((vec3(0.05, 0.42, 0.46) * exp(-r * r * 9.0) + vec3(0.42, 0.20, 0.06) * exp(-r * r * 3.4) * 0.45) * smoothstep(1.0, 0.6, r) * glowFade(vW), 1.0);`);
  const hm = new THREE.Mesh(new THREE.PlaneGeometry(4200, 1500), halo);
  hm.position.set(cx, 140, cz + 160);
  g.add(hm);

  // Tower and blocks as dark mass with lit windows.
  const boxes = 260;
  const geo = new THREE.BoxGeometry(1, 1, 1);
  geo.translate(0, 0.5, 0);
  const bm = new THREE.ShaderMaterial({
    uniforms: U,
    vertexShader: /* glsl */ `
      varying vec3 vW; varying vec3 vL; varying vec3 vN; varying float vS;
      void main() { vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0); vW = w.xyz; vL = position; vN = normal; vS = float(gl_InstanceID); gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      varying vec3 vW; varying vec3 vL; varying vec3 vN; varying float vS;
      ${ATMOS_PARS}
      ${GLOW_FOG}
      float h1(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
      void main() {
        vec3 col = vec3(0.035, 0.045, 0.058);
        vec2 c = floor(vec2((vW.x + vW.z) / 9.0, vW.y / 8.0));
        float on = step(0.60, h1(c + vS)) * step(abs(vN.y), 0.5);
        vec3 win = mix(vec3(1.0, 0.52, 0.18), vec3(0.15, 0.85, 0.9), step(0.86, h1(c * 1.7 + vS)));
        col = mix(col, fogTint(normalize(vW - cameraPosition)), fogAmount(vW));
        col += win * on * 1.1 * glowFade(vW);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const im = new THREE.InstancedMesh(geo, bm, boxes);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  for (let i = 0; i < boxes; i++) {
    const core = i < 9;
    const a = rng() * Math.PI * 2;
    const r = core ? rng() * 90 : 130 + rng() ** 1.5 * 1150;
    const h = core ? 260 + rng() * 240 : (30 + rng() * 120) * (1 - r / 1900);
    const w = core ? 40 + rng() * 40 : 26 + rng() * 62;
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * 3);
    m4.compose(new THREE.Vector3(cx + Math.cos(a) * r, -60, cz + Math.sin(a) * r * 0.8), q, new THREE.Vector3(w, h + 60, w * (0.7 + rng() * 0.6)));
    im.setMatrixAt(i, m4);
  }
  im.frustumCulled = false;
  g.add(im);

  // Ring roads and the switchback out of the valley, as strings of lamps.
  const pts: number[] = [];
  const cols: number[] = [];
  const lamp = (x: number, y: number, z: number, cyan: boolean): void => {
    pts.push(x, y, z);
    if (cyan) cols.push(0.12, 0.8, 0.85);
    else cols.push(1, 0.5, 0.16);
  };
  for (const [r, n, squash] of [[620, 120, 0.72], [980, 170, 0.66], [1380, 210, 0.6]] as const) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      if (Math.sin(a * 3 + r) > 0.82) continue;
      lamp(cx + Math.cos(a) * r + rng() * 8, 14 + rng() * 5, cz + Math.sin(a) * r * squash, false);
    }
  }
  for (let i = 0; i < 260; i++) {
    const t = i / 260;
    lamp(cx - 300 + Math.sin(t * 9.5) * 330 * (1 - t * 0.4), 10 + t * 190, cz + 1100 + t * 1500, false);
  }
  for (let i = 0; i < 260; i++) {
    const a = rng() * Math.PI * 2;
    const r = 90 + rng() * 1150;
    lamp(cx + Math.cos(a) * r, 8 + rng() * 60, cz + Math.sin(a) * r * 0.75, rng() < 0.18);
  }
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  pg.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  const pm = new THREE.ShaderMaterial({
    uniforms: U,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 color; varying vec3 vC; varying vec3 vW;
      void main() { vC = color; vW = position; vec4 v = viewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * v; gl_PointSize = clamp(9000.0 / -v.z, 1.6, 7.0); }`,
    fragmentShader: /* glsl */ `
      varying vec3 vC; varying vec3 vW;
      ${ATMOS_PARS}
      ${GLOW_FOG}
      void main() { float r = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vC * exp(-r * r * 3.2) * 1.6 * glowFade(vW), 1.0); }`,
  });
  const p = new THREE.Points(pg, pm);
  p.frustumCulled = false;
  g.add(p);
  g.traverse((o) => {
    o.renderOrder = o === im ? 1 : 2;
  });
  return g;
}
