/**
 * Custom WebGL / GLSL Shaders for HYPERDRIFT 3D:
 * 1. Infinite Synthwave Cyber-Canyon Terrain with glowing neon grid & flanking ridges
 * 2. Retro-Futuristic Horizon Sun & Plasma Sky
 */

export const TERRAIN_VERT = /* glsl */ `
  uniform float uScroll;
  uniform float uTime;

  varying vec3 vWorldPos;
  varying float vRidge;
  varying float vGridZ;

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

  void main() {
    vec3 pos = position;
    float worldZ = pos.z - uScroll;
    vGridZ = worldZ;

    // Flat playable highway in center (|x| < 14), dramatic canyon mountains outside
    float absX = abs(pos.x);
    float canyonMask = smoothstep(13.5, 34.0, absX);
    float n1 = noise2(vec2(pos.x * 0.09, worldZ * 0.055));
    float n2 = noise2(vec2(pos.x * 0.22 + 7.1, worldZ * 0.14));
    float ridgeH = (n1 * 18.0 + n2 * 7.5) * canyonMask;

    // Subtle energy ripple along highway floor
    float floorRipple = sin(worldZ * 0.18 + uTime * 3.0) * 0.12 * (1.0 - canyonMask);
    pos.y += ridgeH + floorRipple;
    vRidge = canyonMask * clamp(ridgeH / 18.0, 0.0, 1.0);

    vec4 wp = modelMatrix * vec4(pos, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const TERRAIN_FRAG = /* glsl */ `
  precision highp float;

  uniform vec3 uPrimary;
  uniform vec3 uSecondary;
  uniform float uOverdrive;

  varying vec3 vWorldPos;
  varying float vRidge;
  varying float vGridZ;

  void main() {
    // Crisp anti-aliased procedural neon grid
    vec2 coord = vec2(vWorldPos.x * 0.36, vGridZ * 0.24);
    vec2 grid = abs(fract(coord - 0.5) - 0.5) / max(fwidth(coord), vec2(0.001));
    float line = 1.0 - min(min(grid.x, grid.y), 1.0);

    // Center highway lane stripes
    float laneEdge = smoothstep(0.32, 0.0, abs(abs(vWorldPos.x) - 12.8));
    float centerGuide = smoothstep(0.18, 0.0, abs(vWorldPos.x)) * 0.45;

    float distFade = exp(-max(0.0, -vWorldPos.z - 25.0) * 0.0085);

    vec3 baseCol = mix(vec3(0.02, 0.015, 0.06), uSecondary * 0.24, vRidge);
    vec3 gridCol = mix(uPrimary, uSecondary, vRidge * 0.85);
    gridCol = mix(gridCol, vec3(0.35, 0.92, 1.0), uOverdrive * 0.65);

    vec3 col = baseCol + gridCol * (line * (0.62 + vRidge * 0.95) + laneEdge * 1.45 + centerGuide);
    col *= distFade;

    // Distant horizon atmospheric glow
    float horizonGlow = smoothstep(-60.0, -240.0, vWorldPos.z);
    col = mix(col, uSecondary * 0.22 + vec3(0.03, 0.01, 0.08), horizonGlow);

    gl_FragColor = vec4(col, 1.0);
  }
`;

export const SUN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const SUN_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;

  uniform float uTime;
  uniform vec3 uTopColor;
  uniform vec3 uBottomColor;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    float grad = clamp((p.y + 1.0) * 0.5, 0.0, 1.0);
    vec3 col = mix(uBottomColor, uTopColor, grad);

    // Classic synthwave horizontal scanline slices on lower half
    float slice = 1.0;
    if (p.y < 0.15) {
      float stripes = sin((p.y * 28.0) - uTime * 1.8);
      float cut = smoothstep(-0.35, 0.15, p.y);
      slice = smoothstep(-0.5 + cut * 0.7, -0.35 + cut * 0.7, stripes);
    }

    float edge = smoothstep(1.0, 0.94, r);
    float alpha = edge * slice;
    if (alpha < 0.02) discard;
    gl_FragColor = vec4(col * 1.35, alpha);
  }
`;
