import * as THREE from 'three';
import { patch } from './atmos';

/**
 * Snow, ice and rock for terrain, the far range and jump ramps.
 * aSurf: x ice, y powder, z baked sun visibility, w baked sky visibility.
 */
export function makeSnowMaterial(detail: boolean): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0 });
  return patch(mat, {
    key: `snow-${detail ? 1 : 0}`,
    vertexPars: 'attribute vec4 aSurf;\nvarying vec4 vSurf;',
    vertexMain: 'vSurf = aSurf;',
    fragmentPars: `varying vec4 vSurf;\n${detail ? '#define SNOW_DETAIL' : ''}`,
    fragmentSurface: /* glsl */ `
      float ice = vSurf.x;
      float powder = vSurf.y;
      float camDist = length(vWPos - cameraPosition);
      vec2 uvW = vWPos.xz;
      vec4 big = texture2D(uNoiseTex, uvW / 173.0);
      vec4 mid = texture2D(uNoiseTex, uvW / 31.0);
      float steep = 1.0 - wNrm.y;

      // Detail normals, faded out before they can shimmer.
      vec4 sA = texture2D(uSnowTex, uvW / 7.3);
      vec2 dn = (sA.xy - 0.5) * (1.0 - smoothstep(60.0, 190.0, camDist)) * mix(0.55, 1.05, powder);
      vec2 dn2 = (texture2D(uSnowTex, uvW.yx / 41.0).xy - 0.5) * (1.0 - smoothstep(200.0, 700.0, camDist)) * 0.9;
      #ifdef SNOW_DETAIL
        dn += (texture2D(uSnowTex, uvW / 1.9 + 0.37).xy - 0.5) * (1.0 - smoothstep(10.0, 42.0, camDist)) * 0.75;
      #endif
      vec2 pert = (dn + dn2) * (1.0 - ice * 0.85);

      // Rock shows where snow cannot hold: steep faces, broken by noise and ledges.
      vec3 an = abs(wNrm);
      vec2 uvR = an.x > an.z ? vWPos.zy : vWPos.xy;
      vec4 rA = texture2D(uNoiseTex, uvR * vec2(0.031, 0.022));
      vec4 rB = texture2D(uNoiseTex, uvR * vec2(0.12, 0.075) + 0.3);
      vec4 rC = texture2D(uNoiseTex, uvR * vec2(0.012, 0.006) + 0.7);
      float rockN = rA.b * 0.58 + rB.b * 0.42;
      // Bedding planes: tilted shelves that hold snow even on near-vertical faces.
      float bedY = uvR.y * 0.105 + uvR.x * 0.016 + (rC.r - 0.5) * 3.2 + (rA.g - 0.5) * 0.9;
      float bed = abs(fract(bedY) - 0.5) * 2.0;
      float shelf = smoothstep(0.72, 0.93, bed + (rB.r - 0.5) * 0.55) * smoothstep(0.34, 0.56, rC.g + (rA.r - 0.5) * 0.7);
      float gully = smoothstep(0.60, 0.74, rA.r * 0.6 + rC.b * 0.4);
      float rock = smoothstep(0.30, 0.47, steep + (rockN - 0.5) * 0.34 + (mid.r - 0.5) * 0.10);
      rock *= 1.0 - max(shelf * 0.92, gully * 0.75 * smoothstep(0.92, 0.6, steep));

      vec3 snowCol = mix(vec3(0.735, 0.80, 0.875), vec3(0.90, 0.925, 0.955), smoothstep(0.25, 0.75, big.r * 0.55 + mid.g * 0.45));
      snowCol = mix(snowCol, vec3(0.95, 0.965, 0.985), powder * 0.45);
      snowCol *= 0.95 + 0.09 * sA.z;

      // Ice: thin blue glass over dark old snow, with healed fractures.
      float cracks = texture2D(uSnowTex, uvW / 11.0).a * 0.7 + texture2D(uSnowTex, uvW / 4.1 + 0.2).a * 0.35;
      vec3 iceCol = mix(vec3(0.27, 0.45, 0.56), vec3(0.50, 0.68, 0.77), mid.r);
      iceCol = mix(iceCol, vec3(0.86, 0.93, 0.97), clamp(cracks, 0.0, 1.0) * 0.6);
      float dust = smoothstep(0.52, 0.72, mid.g + big.g * 0.25) * 0.55;
      float iceK = smoothstep(0.12, 0.55, ice) * (1.0 - dust);

      vec3 rockCol = mix(vec3(0.040, 0.047, 0.056), vec3(0.165, 0.176, 0.190), smoothstep(0.28, 0.72, rockN));
      rockCol *= 0.72 + 0.6 * smoothstep(0.1, 0.8, bed);
      rockCol = mix(rockCol, vec3(0.105, 0.098, 0.094), smoothstep(0.55, 0.75, rC.r) * 0.5);
      // Frost and spindrift caught in the texture.
      rockCol = mix(rockCol, vec3(0.62, 0.69, 0.76), smoothstep(0.55, 0.85, rB.r * 0.6 + wNrm.y * 0.6) * 0.6);

      vec3 base = mix(snowCol, iceCol, iceK);
      base = mix(base, rockCol, rock);
      diffuseColor.rgb = base;
      roughnessFactor = mix(mix(0.88, 0.13 + 0.2 * cracks, iceK), 0.93, rock);

      vec3 pn = wNrm + vec3(pert.x, 0.0, pert.y) * mix(1.0, 0.25, rock);
      if (rock > 0.01) {
        vec2 uvB = uvR * vec2(0.12, 0.075) + 0.3;
        float hx = texture2D(uNoiseTex, uvB + vec2(0.006, 0.0)).b - rB.b + (texture2D(uNoiseTex, uvR * vec2(0.031, 0.022) + vec2(0.005, 0.0)).b - rA.b) * 1.6;
        float hy = texture2D(uNoiseTex, uvB + vec2(0.0, 0.006)).b - rB.b + (texture2D(uNoiseTex, uvR * vec2(0.031, 0.022) + vec2(0.0, 0.005)).b - rA.b) * 1.6;
        vec3 tR = an.x > an.z ? vec3(0.0, -hy, -hx) : vec3(-hx, -hy, 0.0);
        pn += tR * 7.0 * rock * (1.0 - smoothstep(120.0, 420.0, camDist));
      }
      wNrm = normalize(pn);
      normal = normalize((viewMatrix * vec4(wNrm, 0.0)).xyz);
      float sunK = vSurf.z;
      float aoK = vSurf.w;
    `,
    sunVis: 'vSurf.z',
    ambientVis: 'mix(vSurf.w, 1.0, 0.12)',
    fragmentPost: /* glsl */ `
      {
        vec3 vDir = normalize(cameraPosition - vWPos);
        float snowK = (1.0 - rock) * (1.0 - iceK);
        // Light scattered through the pack lifts shadows towards blue.
        float back = pow(max(dot(-vDir, uSunDir), 0.0), 2.0);
        outgoingLight += snowK * vec3(0.045, 0.075, 0.115) * (0.35 + 0.65 * aoK);
        outgoingLight += snowK * vec3(0.10, 0.12, 0.14) * back * sunK * (1.0 - uWhite * 0.7);
        #ifdef SNOW_DETAIL
          float near = 1.0 - smoothstep(6.0, 34.0, camDist);
          if (near > 0.0) {
            vec2 g = uvW * 0.43;
            float s1 = texture2D(uNoiseTex, g + vDir.xz * 0.055).a;
            float s2 = texture2D(uNoiseTex, g * 1.31 - vDir.xz * 0.043).a;
            outgoingLight += snowK * near * reflectedLight.directDiffuse * smoothstep(0.42, 0.9, s1 * s2 * 2.2 + s1 * 0.12) * 1.5 * (1.0 - uWhite);
          }
        #endif
      }
    `,
  });
}
