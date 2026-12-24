import * as THREE from 'three';

export interface QualitySettings {
  /** Fraction of device pixels rendered. */
  scale: number;
  msaa: number;
  bloom: boolean;
  shadows: number;
}

/**
 * HDR scene buffer, small bloom chain, then one grading pass. Written by hand
 * instead of pulling in a composer so mobile only pays for what it uses.
 */
export class Pipeline {
  private scene: THREE.WebGLRenderTarget;
  private readonly mips: THREE.WebGLRenderTarget[] = [];
  private readonly ups: THREE.WebGLRenderTarget[] = [];
  private readonly quad: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  private readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly stage = new THREE.Scene();
  private readonly down: THREE.ShaderMaterial;
  private readonly up: THREE.ShaderMaterial;
  private readonly final: THREE.ShaderMaterial;
  private w = 1;
  private h = 1;
  bloom = true;

  /** Grade inputs animated by the game. */
  readonly fx = {
    exposure: 1, frost: 0, speed: 0, damage: 0, fade: 0, fadeColor: new THREE.Color(0xdfe8ee), warmth: 0, time: 0,
  };

  constructor(
    private readonly r: THREE.WebGLRenderer,
    q: QualitySettings,
  ) {
    const vs = 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.down = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, vertexShader: vs,
      uniforms: { t: { value: null }, px: { value: new THREE.Vector2() }, first: { value: 0 } },
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform sampler2D t; uniform vec2 px; uniform float first;
        vec3 s(vec2 o) { vec3 c = min(texture2D(t, vUv + o * px).rgb, vec3(12.0)); if (first > 0.5) { float l = max(c.r, max(c.g, c.b)); c *= smoothstep(0.92, 1.9, l); } return c; }
        void main() {
          vec3 c = s(vec2(0.0)) * 0.25 + (s(vec2(1.0, 1.0)) + s(vec2(-1.0, 1.0)) + s(vec2(1.0, -1.0)) + s(vec2(-1.0, -1.0))) * 0.125
            + (s(vec2(2.0, 0.0)) + s(vec2(-2.0, 0.0)) + s(vec2(0.0, 2.0)) + s(vec2(0.0, -2.0))) * 0.0625;
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    this.up = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, vertexShader: vs,
      uniforms: { t: { value: null }, base: { value: null }, px: { value: new THREE.Vector2() } },
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform sampler2D t; uniform sampler2D base; uniform vec2 px;
        void main() {
          vec3 c = texture2D(t, vUv).rgb * 4.0;
          c += (texture2D(t, vUv + vec2(px.x, 0.0)).rgb + texture2D(t, vUv - vec2(px.x, 0.0)).rgb + texture2D(t, vUv + vec2(0.0, px.y)).rgb + texture2D(t, vUv - vec2(0.0, px.y)).rgb) * 2.0;
          c += texture2D(t, vUv + px).rgb + texture2D(t, vUv - px).rgb + texture2D(t, vUv + vec2(px.x, -px.y)).rgb + texture2D(t, vUv + vec2(-px.x, px.y)).rgb;
          gl_FragColor = vec4(texture2D(base, vUv).rgb + c / 16.0 * 0.85, 1.0);
        }`,
    });
    this.final = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, vertexShader: vs,
      uniforms: {
        t: { value: null }, b: { value: null }, bloomK: { value: 0 }, asp: { value: 1 }, exposure: { value: 1 }, frost: { value: 0 },
        speed: { value: 0 }, damage: { value: 0 }, fade: { value: 0 }, fadeColor: { value: new THREE.Color() }, time: { value: 0 },
      },
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform sampler2D t; uniform sampler2D b;
        uniform float bloomK, asp, exposure, frost, speed, damage, fade, time; uniform vec3 fadeColor;
        float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
        // Filmic curve with a soft shoulder so snow keeps its texture.
        vec3 tone(vec3 x) { x *= 0.92; return clamp((x * (2.35 * x + 0.045)) / (x * (2.18 * x + 0.62) + 0.155), 0.0, 1.0); }
        void main() {
          vec2 c = vUv - 0.5;
          float r2 = dot(c * vec2(asp, 1.0) / max(asp, 1.0) * 1.35, c * vec2(asp, 1.0) / max(asp, 1.0) * 1.35);
          vec3 col = texture2D(t, vUv).rgb;
          if (speed > 0.01) {
            // Edge-only radial smear; the centre of the trail always stays sharp.
            float k = speed * smoothstep(0.14, 0.5, r2) * 0.034;
            col = col * 0.34 + texture2D(t, vUv - c * k).rgb * 0.26 + texture2D(t, vUv - c * k * 2.0).rgb * 0.22 + texture2D(t, vUv - c * k * 3.0).rgb * 0.18;
          }
          col += texture2D(b, vUv).rgb * bloomK;
          col *= exposure * (1.0 - 0.42 * smoothstep(0.10, 0.62, r2));
          col = tone(col);
          float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = mix(vec3(l), col, 1.10);
          col = mix(col, col * vec3(0.93, 0.99, 1.06), 1.0 - smoothstep(0.0, 0.55, l));
          if (frost > 0.001) {
            vec2 p = vUv * vec2(asp, 1.0);
            float f = n(p * 9.0) * 0.5 + n(p * 23.0) * 0.3 + n(p * 61.0) * 0.2;
            float e = smoothstep(0.62 - frost * 0.42, 0.95 - frost * 0.25, r2 * 1.7 + f * 0.42);
            col = mix(col, vec3(0.80, 0.88, 0.94) * (0.72 + 0.4 * f), e * min(1.0, frost * 1.3) * 0.85);
          }
          col = mix(col, vec3(0.42, 0.05, 0.04), damage * smoothstep(0.12, 0.6, r2) * 0.55);
          col = mix(col, fadeColor, fade);
          col = mix(col * 12.92, 1.055 * pow(max(col, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, col));
          col += (h(gl_FragCoord.xy + fract(time) * 61.0) - 0.5) / 160.0;
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.quad = new THREE.Mesh(tri, this.down);
    this.quad.frustumCulled = false;
    this.stage.add(this.quad);
    this.scene = this.makeScene(1, 1, q.msaa);
    this.bloom = q.bloom;
  }

  private makeScene(w: number, h: number, msaa: number): THREE.WebGLRenderTarget {
    return new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: msaa, depthBuffer: true, generateMipmaps: false });
  }

  configure(width: number, height: number, q: QualitySettings): void {
    const w = Math.max(2, Math.round(width * q.scale));
    const h = Math.max(2, Math.round(height * q.scale));
    this.bloom = q.bloom;
    if (w === this.w && h === this.h && this.scene.samples === q.msaa) return;
    this.w = w;
    this.h = h;
    this.scene.dispose();
    this.scene = this.makeScene(w, h, q.msaa);
    for (const m of [...this.mips, ...this.ups]) m.dispose();
    this.mips.length = 0;
    this.ups.length = 0;
    let mw = w >> 1;
    let mh = h >> 1;
    for (let i = 0; i < 5 && mw > 8 && mh > 8; i++) {
      const mk = (): THREE.WebGLRenderTarget => new THREE.WebGLRenderTarget(mw, mh, { type: THREE.HalfFloatType, depthBuffer: false });
      this.mips.push(mk());
      this.ups.push(mk());
      mw >>= 1;
      mh >>= 1;
    }
  }

  private pass(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat;
    this.r.setRenderTarget(target);
    this.r.render(this.stage, this.cam);
  }

  render(scene: THREE.Scene, camera: THREE.Camera): void {
    const r = this.r;
    r.setRenderTarget(this.scene);
    r.clear();
    r.render(scene, camera);
    let glow: THREE.Texture | null = null;
    if (this.bloom && this.mips.length > 1) {
      let src: THREE.WebGLRenderTarget = this.scene;
      this.mips.forEach((m, i) => {
        this.down.uniforms.t.value = src.texture;
        this.down.uniforms.px.value.set(1 / src.width, 1 / src.height);
        this.down.uniforms.first.value = i === 0 ? 1 : 0;
        this.pass(this.down, m);
        src = m;
      });
      for (let i = this.mips.length - 2; i >= 0; i--) {
        this.up.uniforms.t.value = src.texture;
        this.up.uniforms.px.value.set(1 / src.width, 1 / src.height);
        this.up.uniforms.base.value = this.mips[i].texture;
        this.pass(this.up, this.ups[i]);
        src = this.ups[i];
      }
      glow = src.texture;
    }
    const u = this.final.uniforms;
    const fx = this.fx;
    u.t.value = this.scene.texture;
    u.b.value = glow ?? this.scene.texture;
    u.bloomK.value = glow ? 0.42 : 0;
    u.asp.value = this.w / this.h;
    u.exposure.value = fx.exposure;
    u.frost.value = fx.frost;
    u.speed.value = fx.speed;
    u.damage.value = fx.damage;
    u.fade.value = fx.fade;
    u.fadeColor.value.copy(fx.fadeColor);
    u.time.value = fx.time;
    this.pass(this.final, null);
  }

  dispose(): void {
    this.scene.dispose();
    for (const m of [...this.mips, ...this.ups]) m.dispose();
  }
}
