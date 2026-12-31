/**
 * Custom WebGL / GLSL Shaders for Cosmos Lab:
 * 1. Relativistic Raymarched Black Hole (GR photon geodesic bending, Doppler accretion disk, jets, lensed Milky Way)
 * 2. 120,000-particle GPU Spiral Galaxy with interactive density wave shockwave
 * 3. Glowing Cosmic Particle shader (Collision / Supernova / TDE / Wormhole / Pulsar / Binary)
 * 4. Relativistic Einstein-Rosen Wormhole Spacetime Tunnel Shader
 */

export const BLACK_HOLE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.9999, 1.0);
  }
`;

export const BLACK_HOLE_FRAG = /* glsl */ `
  precision highp float;

  varying vec2 vUv;

  uniform float uTime;
  uniform vec2 uResolution;
  uniform vec3 uCamPos;
  uniform vec3 uCamRight;
  uniform vec3 uCamUp;
  uniform vec3 uCamForward;
  uniform float uTanHalfFov;
  uniform float uAspect;

  uniform float uMass;
  uniform float uSpin;
  uniform float uDiskTemp;
  uniform float uLensing;
  uniform float uDoppler;
  uniform float uJetPower;
  uniform float uRedshiftFade;

  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float noise3(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);

    return mix(
      mix(
        mix(hash31(i + vec3(0.0, 0.0, 0.0)), hash31(i + vec3(1.0, 0.0, 0.0)), f.x),
        mix(hash31(i + vec3(0.0, 1.0, 0.0)), hash31(i + vec3(1.0, 1.0, 0.0)), f.x),
        f.y
      ),
      mix(
        mix(hash31(i + vec3(0.0, 0.0, 1.0)), hash31(i + vec3(1.0, 0.0, 1.0)), f.x),
        mix(hash31(i + vec3(0.0, 1.0, 1.0)), hash31(i + vec3(1.0, 1.0, 1.0)), f.x),
        f.y
      ),
      f.z
    );
  }

  float fbm3(vec3 p) {
    float v = 0.0;
    float a = 0.52;
    for (int i = 0; i < 4; i++) {
      v += a * noise3(p);
      p = p * 2.04 + vec3(17.1, 31.7, 11.3);
      a *= 0.5;
    }
    return v;
  }

  vec3 blackbodyColor(float t) {
    vec3 deepRed  = vec3(0.55, 0.08, 0.02);
    vec3 orange   = vec3(1.00, 0.42, 0.09);
    vec3 gold     = vec3(1.00, 0.80, 0.45);
    vec3 whiteHot = vec3(1.00, 0.96, 0.92);
    vec3 blueHot  = vec3(0.68, 0.86, 1.00);

    vec3 c = mix(deepRed, orange, smoothstep(0.0, 0.35, t));
    c = mix(c, gold, smoothstep(0.32, 0.68, t));
    c = mix(c, whiteHot, smoothstep(0.65, 1.05, t));
    c = mix(c, blueHot, smoothstep(1.02, 1.55, t));
    return c;
  }

  vec3 sampleBackground(vec3 dir) {
    vec3 d = normalize(dir);
    vec3 gd = normalize(vec3(d.x, d.y * 0.88 - d.z * 0.47, d.y * 0.47 + d.z * 0.88));
    float band = exp(-abs(gd.y) * 5.2);

    float neb1 = fbm3(gd * 3.8 + vec3(1.2, 0.4, 2.1));
    float neb2 = fbm3(gd * 7.5 - vec3(4.3, 1.7, 0.9));
    float dust = smoothstep(0.42, 0.72, fbm3(gd * 9.0 + vec3(2.0, -3.0, 1.5)));

    vec3 milkyWay = mix(vec3(0.05, 0.08, 0.18), vec3(0.38, 0.25, 0.52), neb1) * band * 0.65;
    milkyWay += vec3(0.18, 0.34, 0.55) * band * neb2 * 0.45;
    milkyWay *= (1.0 - dust * 0.55);

    vec3 deepBg = vec3(0.008, 0.011, 0.025) + vec3(0.04, 0.02, 0.07) * smoothstep(0.45, 0.85, neb1);

    vec3 starCol = vec3(0.0);
    for (int layer = 0; layer < 2; layer++) {
      float scale = layer == 0 ? 155.0 : 290.0;
      vec3 cell = floor(d * scale);
      vec3 f = fract(d * scale) - 0.5;
      float rnd = hash31(cell + float(layer) * 91.7);
      if (rnd > 0.986) {
        vec3 offset = vec3(
          hash31(cell + 13.1) - 0.5,
          hash31(cell + 29.7) - 0.5,
          hash31(cell + 53.3) - 0.5
        ) * 0.55;
        float dist = length(f - offset);
        float bright = smoothstep(0.24, 0.01, dist);
        float temp = hash31(cell + 77.7);
        vec3 tint = mix(vec3(1.0, 0.76, 0.52), vec3(0.68, 0.85, 1.0), temp);
        float mag = pow((rnd - 0.986) / 0.014, 1.8) * (layer == 0 ? 2.4 : 1.35);
        starCol += tint * bright * mag;
      }
    }

    return deepBg + milkyWay + starCol;
  }

  void main() {
    vec2 ndc = vUv * 2.0 - 1.0;
    vec3 ro = uCamPos;
    vec3 rd = normalize(
      uCamRight * (ndc.x * uTanHalfFov * uAspect) +
      uCamUp * (ndc.y * uTanHalfFov) +
      uCamForward
    );

    float rs = 1.05 * uMass;
    float rInner = rs * (2.35 - 0.72 * uSpin);
    float rOuter = rs * 9.8;

    vec3 p = ro;
    vec3 v = rd;
    vec3 hVec = cross(p, v);
    float h2 = dot(hVec, hVec);

    vec3 accum = vec3(0.0);
    float transmittance = 1.0;
    float minR = 1e6;
    bool hitHorizon = false;

    for (int i = 0; i < 120; i++) {
      float r = length(p);
      minR = min(minR, r);

      if (r < rs * 1.01) {
        hitHorizon = true;
        break;
      }
      if (r > 52.0 && dot(p, v) > 0.0) break;

      float distToPlane = abs(p.y);
      float stepSize = clamp(r * 0.08, 0.048 * uMass, 1.4);
      if (r < rOuter * 1.15 && distToPlane < 1.35 * uMass) {
        stepSize = min(stepSize, max(0.042 * uMass, distToPlane * 0.35 + 0.032 * uMass));
      }

      float invR = 1.0 / max(r, 0.001);
      float invR2 = invR * invR;
      float invR5 = invR2 * invR2 * invR;
      vec3 acc = -1.5 * rs * uLensing * h2 * invR5 * p;

      vec3 drag = cross(vec3(0.0, uSpin * 0.42 * rs * rs * invR2 * invR, 0.0), v);
      vec3 nextV = normalize(v + (acc + drag) * stepSize);
      vec3 midP = p + v * (stepSize * 0.5);
      vec3 nextP = p + nextV * stepSize;

      float rDisk = length(midP.xz);
      float diskHalfH = (0.08 + 0.055 * (rDisk / rs)) * uMass;
      if (rDisk > rInner * 0.88 && rDisk < rOuter && abs(midP.y) < diskHalfH * 2.8) {
        float radialNorm = clamp((rDisk - rInner) / (rOuter - rInner), 0.0, 1.0);
        float verticalFade = exp(-(midP.y * midP.y) / (diskHalfH * diskHalfH * 0.85));
        float innerEdge = smoothstep(rInner * 0.88, rInner * 1.12, rDisk);
        float outerEdge = 1.0 - smoothstep(rOuter * 0.62, rOuter, rDisk);

        float angle = atan(midP.z, midP.x);
        float omega = (1.65 + uSpin * 0.85) / pow(max(rDisk / rs, 1.0), 1.15);
        float swirl = angle + uTime * omega * 0.55 - log(max(rDisk, 0.1)) * (2.6 + uSpin * 1.2);

        vec3 sampleCoord = vec3(cos(swirl) * 2.2, sin(swirl) * 2.2, rDisk * 0.55 - uTime * 0.18);
        float turb = fbm3(sampleCoord * 1.15);
        float filaments = smoothstep(0.24, 0.82, turb);
        float rings = 0.72 + 0.28 * sin(rDisk * 5.2 - uTime * 1.3 + turb * 3.0);

        float density = verticalFade * innerEdge * outerEdge * (0.28 + 0.95 * filaments) * rings;

        vec3 tangentVel = normalize(vec3(-midP.z, 0.0, midP.x));
        float orbitalBeta = clamp(sqrt(0.55 * rs / max(rDisk, rs * 1.05)), 0.0, 0.62);
        float dopplerDot = dot(tangentVel, -v);
        float dopplerBoost = pow(clamp(1.0 + uDoppler * orbitalBeta * dopplerDot * 1.25, 0.32, 2.35), 2.2);

        float temp = ((1.0 - pow(radialNorm, 0.55)) * 1.05 + 0.18 * filaments) * uDiskTemp;
        temp *= (1.0 + 0.35 * uDoppler * orbitalBeta * dopplerDot);

        vec3 diskCol = blackbodyColor(temp) * dopplerBoost;
        float alpha = clamp(density * stepSize * 1.18, 0.0, 0.95);
        accum += transmittance * diskCol * alpha * 1.55;
        transmittance *= (1.0 - alpha * 0.62);
      }

      if (uJetPower > 0.01 && abs(midP.y) > rs * 1.05 && abs(midP.y) < rs * 16.0) {
        float yAbs = abs(midP.y);
        float jetR = length(midP.xz);
        float coneR = rs * (0.16 + 0.15 * pow(yAbs / rs, 0.92));
        if (jetR < coneR * 2.2) {
          float radialJet = exp(-(jetR * jetR) / (coneR * coneR * 0.55));
          float axialFade = smoothstep(rs * 1.05, rs * 2.4, yAbs) * (1.0 - smoothstep(rs * 8.0, rs * 16.0, yAbs));
          float jNoise = fbm3(vec3(midP.x * 2.2, midP.y * 0.65 - sign(midP.y) * uTime * 3.2, midP.z * 2.2));
          float jetDens = radialJet * axialFade * (0.45 + 0.85 * jNoise) * uJetPower;
          vec3 jetCol = mix(vec3(0.32, 0.55, 1.0), vec3(0.85, 0.72, 1.0), jNoise);
          accum += transmittance * jetCol * jetDens * stepSize * 0.32;
        }
      }

      p = nextP;
      v = nextV;
      if (transmittance < 0.015) break;
    }

    float photonDist = abs(minR - rs * (1.42 - 0.18 * uSpin));
    float photonRing = exp(-photonDist * 14.0 / uMass) * (hitHorizon ? 0.35 : 0.95);
    accum += blackbodyColor(1.08 * uDiskTemp) * photonRing * 0.42;

    if (!hitHorizon) {
      accum += transmittance * sampleBackground(v);
    }

    if (uRedshiftFade > 0.001) {
      vec3 redShifted = vec3(accum.r * 1.25, accum.g * 0.35, accum.b * 0.12);
      accum = mix(accum, redShifted, clamp(uRedshiftFade * 1.2, 0.0, 1.0));
      accum *= max(0.0, 1.0 - uRedshiftFade * 0.92);
    }

    accum = accum / (1.0 + accum * 0.22);
    gl_FragColor = vec4(accum, 1.0);
  }
`;

export const GALAXY_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aRadius;
  attribute float aAngle;
  attribute float aY;
  attribute float aSpeed;
  attribute float aPhase;
  attribute vec3 aColor;

  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uRotSpeed;
  uniform vec3 uWaveOrigin;
  uniform float uWaveRadius;
  uniform float uWavePower;

  varying vec3 vColor;
  varying float vTwinkle;
  varying float vHot;

  void main() {
    float curAngle = aAngle + uTime * aSpeed * uRotSpeed;
    vec3 pos = vec3(
      cos(curAngle) * aRadius,
      aY + sin(uTime * 0.8 + aPhase) * 0.06,
      sin(curAngle) * aRadius
    );

    float waveBoost = 0.0;
    if (uWavePower > 0.005) {
      vec3 toStar = pos - uWaveOrigin;
      float d = length(toStar.xz);
      float ring = exp(-pow((d - uWaveRadius) * 0.52, 2.0));
      waveBoost = ring * uWavePower;
      vec2 pushDir = d > 0.001 ? normalize(toStar.xz) : vec2(1.0, 0.0);
      pos.xz += pushDir * waveBoost * 0.9;
      pos.y += sin((d - uWaveRadius) * 1.4) * waveBoost * 0.55;
    }

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    vTwinkle = 0.82 + 0.18 * sin(uTime * 2.4 + aPhase * 6.2831);
    vHot = clamp(aSize * 0.35 + waveBoost * 0.85, 0.0, 1.0);
    vColor = mix(aColor, vec3(0.75, 0.93, 1.0), clamp(waveBoost * 0.7, 0.0, 0.85)) * (1.0 + waveBoost * 1.4);

    float distScale = 230.0 / max(-mvPos.z, 1.5);
    gl_PointSize = clamp(aSize * uPixelRatio * distScale * (1.0 + waveBoost * 0.65), 1.0, 44.0);
  }
`;

export const GALAXY_FRAG = /* glsl */ `
  precision highp float;
  varying vec3 vColor;
  varying float vTwinkle;
  varying float vHot;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float r = length(uv);
    if (r > 0.5) discard;

    float core = exp(-r * r * 34.0);
    float halo = pow(max(0.0, 1.0 - r * 2.0), 2.4) * 0.52;
    float spike = (exp(-abs(uv.x) * 26.0) * exp(-abs(uv.y) * 5.0) +
                   exp(-abs(uv.y) * 26.0) * exp(-abs(uv.x) * 5.0)) * vHot * 0.38;

    float alpha = (core + halo + spike) * vTwinkle;
    vec3 finalCol = mix(vColor, vec3(1.0), core * 0.55);
    gl_FragColor = vec4(finalCol * alpha, alpha);
  }
`;

export const PARTICLE_GLOW_VERT = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aAlpha;

  uniform float uPixelRatio;
  uniform float uScale;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = clamp(aSize * uPixelRatio * uScale / max(-mvPos.z, 1.2), 1.2, 48.0);
  }
`;

export const PARTICLE_GLOW_FRAG = /* glsl */ `
  precision highp float;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float r = length(uv);
    if (r > 0.5) discard;

    float core = exp(-r * r * 26.0);
    float glow = pow(max(0.0, 1.0 - r * 2.0), 2.1) * 0.6;
    float a = (core + glow) * vAlpha;
    vec3 col = mix(vColor, vec3(1.0), core * 0.42);
    gl_FragColor = vec4(col * a, a);
  }
`;

export const WORMHOLE_VERT = /* glsl */ `
  varying vec2 vUv;
  varying float vDepth;
  uniform float uTime;
  uniform float uTwist;

  void main() {
    vUv = uv;
    vec3 pos = position;
    // Bend the wormhole throat dynamically like curved spacetime
    float z = pos.z;
    pos.x += sin(z * 0.08 + uTime * 0.9) * 3.2 * uTwist;
    pos.y += cos(z * 0.065 + uTime * 0.7) * 2.4 * uTwist;
    vDepth = z;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

export const WORMHOLE_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  varying float vDepth;

  uniform float uTime;
  uniform float uSpeed;
  uniform float uTwist;
  uniform float uChroma;
  uniform float uSurge;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm2(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise2(p);
      p = p * 2.02 + vec2(13.7, 29.1);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    // vUv.y = 1.0 is nearest the camera (+Z), vUv.y = 0.0 is the far portal throat (-Z)
    float farT = 1.0 - vUv.y;
    float flow = uTime * (1.5 + uSurge * 2.6) * uSpeed;
    vec2 uv = vec2(vUv.x * 6.0 + farT * 2.6 * uTwist - uTime * 0.28, farT * 9.0 + flow);

    // Chromatic spacetime dispersion sampling
    float off = 0.055 * uChroma * (1.0 + uSurge * 0.6);
    float rN = fbm2(uv + vec2(off, 0.0));
    float gN = fbm2(uv);
    float bN = fbm2(uv - vec2(off, 0.0));

    // Crisp spacetime metric geodesic rings & ribs
    float ringLine = smoothstep(0.93, 0.992, abs(sin((farT * 38.0 + flow * 3.8) * 3.14159)));
    float ribLine = smoothstep(0.955, 0.995, abs(sin((vUv.x * 20.0 + farT * 6.0 * uTwist) * 3.14159)));

    vec3 col = mix(vec3(0.015, 0.025, 0.09), vec3(0.08, 0.42, 0.85), smoothstep(0.28, 0.82, bN));
    col += vec3(0.62, 0.16, 0.58) * smoothstep(0.38, 0.86, rN) * 0.52;
    col += vec3(0.32, 0.78, 1.0) * (ringLine * 0.42 + ribLine * 0.28) * (1.0 + uSurge * 0.75);

    // Luminous far portal throat glow (at farT -> 1.0, i.e., deep inside the tunnel)
    float portal = smoothstep(0.76, 1.0, farT);
    col += vec3(0.55, 0.82, 1.0) * portal * (0.95 + uSurge * 0.65);

    // Smooth fade near the camera mouth so foreground never washes out
    float nearFade = smoothstep(0.0, 0.18, farT);
    gl_FragColor = vec4(col * nearFade, 0.88 * nearFade);
  }
`;
