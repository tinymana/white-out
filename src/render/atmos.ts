import * as THREE from 'three';
import { SUN_DIR } from '../sim/terrain';
import { makeNoiseTexture, makeSnowTexture } from './textures';

/**
 * One set of uniforms drives fog, light tint, wind and time in every material,
 * so weather changes are a handful of number writes per frame.
 */
export interface AtmosUniforms {
  [k: string]: THREE.IUniform;
  uTime: THREE.IUniform<number>;
  uFogColor: THREE.IUniform<THREE.Color>;
  uFogSun: THREE.IUniform<THREE.Color>;
  uFogDensity: THREE.IUniform<number>;
  uWhite: THREE.IUniform<number>;
  uSunDir: THREE.IUniform<THREE.Vector3>;
  uSnowTex: THREE.IUniform<THREE.Texture | null>;
  uNoiseTex: THREE.IUniform<THREE.Texture | null>;
  uWind: THREE.IUniform<THREE.Vector3>;
  /** Scene light level for unlit sprites, lowered inside tunnels. */
  uLight: THREE.IUniform<number>;
}

export const U: AtmosUniforms = {
  uTime: { value: 0 },
  uFogColor: { value: new THREE.Color(0x8fa3b5) },
  uFogSun: { value: new THREE.Color(0xd9dfe2) },
  uFogDensity: { value: 1 / 2000 },
  uWhite: { value: 0 },
  uSunDir: { value: new THREE.Vector3(SUN_DIR.x, SUN_DIR.y, SUN_DIR.z) },
  uSnowTex: { value: null },
  uNoiseTex: { value: null },
  uWind: { value: new THREE.Vector3(3, 0, 0) },
  uLight: { value: 1 },
};

export function initAtmosTextures(aniso: number): void {
  if (!U.uSnowTex.value) U.uSnowTex.value = makeSnowTexture(aniso);
  if (!U.uNoiseTex.value) U.uNoiseTex.value = makeNoiseTexture(aniso);
}

export const ATMOS_PARS = /* glsl */ `
uniform float uTime;
uniform vec3 uFogColor;
uniform vec3 uFogSun;
uniform float uFogDensity;
uniform float uWhite;
uniform vec3 uSunDir;
uniform vec3 uWind;
uniform float uLight;
vec3 fogTint(vec3 rd) {
  float s = max(dot(rd, uSunDir), 0.0);
  vec3 c = mix(uFogColor, uFogSun, (pow(s, 3.0) * 0.55 + pow(s, 24.0) * 0.4) * (1.0 - uWhite * 0.6));
  return c * (1.0 + 0.10 * clamp(rd.y * 2.0, -1.0, 1.0));
}
float fogAmount(vec3 wpos) {
  vec3 d = wpos - cameraPosition;
  float dist = length(d);
  // Valley haze thickens with depth below the camera.
  float sink = clamp((cameraPosition.y - wpos.y) * 0.0011, 0.0, 1.3);
  float od = dist * uFogDensity * (1.0 + sink);
  return 1.0 - exp(-od * (0.55 + 0.45 * min(1.0, od)));
}
vec3 applyFog(vec3 col, vec3 wpos) {
  vec3 rd = normalize(wpos - cameraPosition);
  return mix(col, fogTint(rd), fogAmount(wpos));
}
`;

export interface PatchOptions {
  vertexPars?: string;
  /** Runs after `transformed` is ready, before projection. */
  vertexMain?: string;
  fragmentPars?: string;
  /** Runs once normals exist and before lighting; may edit diffuseColor, roughnessFactor, normal. */
  fragmentSurface?: string;
  /** Runs on the lit colour before fog. */
  fragmentPost?: string;
  uniforms?: Record<string, THREE.IUniform>;
  /** GLSL float expression multiplying direct sun. */
  sunVis?: string;
  /** GLSL float expression multiplying ambient light. */
  ambientVis?: string;
  key: string;
}

/** Adds shared atmosphere (and optional surface code) to a standard material. */
export function patch<T extends THREE.MeshStandardMaterial>(mat: T, o: PatchOptions): T {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U, o.uniforms ?? {});
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;\nuniform float uTime;\nuniform vec3 uWind;\n${o.vertexPars ?? ''}`)
      .replace('#include <project_vertex>', /* glsl */ `
        ${o.vertexMain ?? ''}
        #include <project_vertex>
        {
          vec4 wP = vec4(transformed, 1.0);
          vec3 wN = objectNormal;
          #ifdef USE_INSTANCING
            wP = instanceMatrix * wP;
            wN = mat3(instanceMatrix) * wN;
          #endif
          vWPos = (modelMatrix * wP).xyz;
          vWNrm = mat3(modelMatrix) * wN;
        }`);
    let f = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;\nuniform sampler2D uSnowTex;\nuniform sampler2D uNoiseTex;\n${ATMOS_PARS}\n${o.fragmentPars ?? ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\nvec3 wNrm = normalize(vWNrm);\n${o.fragmentSurface ?? ''}`)
      .replace('#include <opaque_fragment>', `${o.fragmentPost ?? ''}\n#include <opaque_fragment>\ngl_FragColor.rgb = applyFog(clamp(gl_FragColor.rgb, vec3(0.0), vec3(16.0)), vWPos);`);
    if (o.sunVis) {
      const chunk = THREE.ShaderChunk.lights_fragment_begin.replace(
        'getDirectionalLightInfo( directionalLight, directLight );',
        `getDirectionalLightInfo( directionalLight, directLight );\ndirectLight.color *= ${o.sunVis};`,
      );
      f = f.replace('#include <lights_fragment_begin>', chunk);
    }
    if (o.ambientVis) {
      f = f.replace('#include <aomap_fragment>', `#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= ${o.ambientVis};\nreflectedLight.indirectSpecular *= ${o.ambientVis};`);
    }
    sh.fragmentShader = f;
  };
  mat.customProgramCacheKey = () => o.key;
  return mat;
}
