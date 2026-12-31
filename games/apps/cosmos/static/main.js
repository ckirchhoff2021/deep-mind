import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import {
  BLACK_HOLE_VERT,
  BLACK_HOLE_FRAG,
  GALAXY_VERT,
  GALAXY_FRAG,
  PARTICLE_GLOW_VERT,
  PARTICLE_GLOW_FRAG,
  WORMHOLE_VERT,
  WORMHOLE_FRAG,
} from './shaders.js';
import { CosmosAudio } from './audio.js';

const viewport = document.getElementById('viewport');
const audio = new CosmosAudio();

const state = {
  mode: 'blackhole',
  paused: false,
  bloomEnabled: true,
  bloomStrength: 0.9,
  qualityScale: 1.0,
  showRings: false,
  simTime: 0,

  bh: { mass: 1.0, spin: 0.72, diskTemp: 1.05, lensing: 1.0, doppler: 0.85, jetPower: 0.32, freefall: false, redshiftFade: 0.0 },
  galaxy: { arms: 4, twist: 3.8, coreRatio: 0.24, rotSpeed: 0.55, palette: 'milkyway', waveOrigin: new THREE.Vector3(), waveRadius: 0, wavePower: 0 },
  collision: { simSpeed: 1.0, gravityScale: 1.0, epoch: 0 },
  supernova: { turbulence: 1.1, gravityStrength: 1.2, palette: 'nebula', attractorActive: false, attractorPos: new THREE.Vector3(), vortexMode: false },
  wormhole: { speed: 1.2, twist: 1.35, chroma: 1.0, surge: 0.0 },
  pulsar: { spinRate: 1.3, tilt: 0.52, beamPower: 1.15, glitchFlash: 0.0 },
  binary: { speed: 1.0, flow: 1.1, novaFlash: 0.0 },
};

// Renderer + Postprocessing
const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
  preserveDrawingBuffer: true,
});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
viewport.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x02030a);

const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.1, 800);
camera.position.set(0, 2.8, 12.5);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.055;
controls.minDistance = 2.0;
controls.maxDistance = 120.0;

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  state.bloomStrength,
  0.55,
  0.22
);
composer.addPass(bloomPass);

// Helper to create glowing particle point cloud
function makeGlowPoints(count, scale = 240.0, depthTest = true) {
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const alpha = new Float32Array(count);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));

  const mat = new THREE.ShaderMaterial({
    vertexShader: PARTICLE_GLOW_VERT,
    fragmentShader: PARTICLE_GLOW_FRAG,
    uniforms: {
      uPixelRatio: { value: renderer.getPixelRatio() },
      uScale: { value: scale },
    },
    transparent: true,
    depthWrite: false,
    depthTest,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return { points, geo, mat, pos, col, size, alpha };
}

// =========================================================================
// 1. RELATIVISTIC BLACK HOLE + TDE
// =========================================================================
const bhGroup = new THREE.Group();
scene.add(bhGroup);

const bhUniforms = {
  uTime: { value: 0 },
  uResolution: { value: new THREE.Vector2(window.innerWidth, window.innerHeight) },
  uCamPos: { value: new THREE.Vector3() },
  uCamRight: { value: new THREE.Vector3(1, 0, 0) },
  uCamUp: { value: new THREE.Vector3(0, 1, 0) },
  uCamForward: { value: new THREE.Vector3(0, 0, -1) },
  uTanHalfFov: { value: Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) },
  uAspect: { value: camera.aspect },
  uMass: { value: state.bh.mass },
  uSpin: { value: state.bh.spin },
  uDiskTemp: { value: state.bh.diskTemp },
  uLensing: { value: state.bh.lensing },
  uDoppler: { value: state.bh.doppler },
  uJetPower: { value: state.bh.jetPower },
  uRedshiftFade: { value: 0.0 },
};

const bhQuad = new THREE.Mesh(
  new THREE.PlaneGeometry(2, 2),
  new THREE.ShaderMaterial({
    vertexShader: BLACK_HOLE_VERT,
    fragmentShader: BLACK_HOLE_FRAG,
    uniforms: bhUniforms,
    depthTest: false,
    depthWrite: false,
  })
);
bhQuad.frustumCulled = false;
bhQuad.renderOrder = -10;
bhGroup.add(bhQuad);

const sciRingsGroup = new THREE.Group();
sciRingsGroup.visible = false;
bhGroup.add(sciRingsGroup);

function makeSciRing(radius, colorHex) {
  const pts = [];
  for (let i = 0; i <= 128; i++) {
    const a = (i / 128) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius));
  }
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.72, depthTest: false })
  );
  line.renderOrder = 5;
  return line;
}
const ringRs = makeSciRing(1.05, 0xf43f5e);
const ringPhoton = makeSciRing(1.58, 0xfacc15);
const ringIsco = makeSciRing(2.5, 0x38bdf8);
sciRingsGroup.add(ringRs, ringPhoton, ringIsco);

const TDE_MAX = 3200;
const tde = makeGlowPoints(TDE_MAX, 260.0, false);
const tdeVel = new Float32Array(TDE_MAX * 3);
const tdeLife = new Float32Array(TDE_MAX);
let tdeCursor = 0;
tde.points.renderOrder = 4;
bhGroup.add(tde.points);

const activeStars = [];
const starGeo = new THREE.SphereGeometry(0.28, 20, 20);

function launchStar(originPos = null) {
  const rs = 1.05 * state.bh.mass;
  let pos;
  if (originPos) {
    pos = originPos.clone();
    if (pos.length() < rs * 4.5) pos.setLength(rs * 7.5);
  } else {
    const a = Math.random() * Math.PI * 2;
    const dist = rs * (8.5 + Math.random() * 4.0);
    pos = new THREE.Vector3(Math.cos(a) * dist, (Math.random() - 0.5) * 3.0, Math.sin(a) * dist);
  }
  const tangent = new THREE.Vector3(-pos.z, (Math.random() - 0.5) * 1.4, pos.x).normalize();
  const inward = pos.clone().negate().normalize();
  const speed = Math.sqrt((18.0 * state.bh.mass) / pos.length());
  const vel = tangent.multiplyScalar(speed * 0.72).addScaledVector(inward, speed * 0.28);

  const palettes = [0x7dd3fc, 0xfde047, 0xfb923c, 0xf472b6, 0xc4b5fd];
  const color = new THREE.Color(palettes[Math.floor(Math.random() * palettes.length)]);
  const mesh = new THREE.Mesh(starGeo, new THREE.MeshBasicMaterial({ color, depthTest: false }));
  mesh.position.copy(pos);
  mesh.renderOrder = 6;
  bhGroup.add(mesh);

  activeStars.push({ mesh, pos, vel, color, age: 0 });
  audio.playShockwave(110, 1.3);
  showToast('☄️ 恒星已入轨！越过洛希极限将触发潮汐拉面化');
}

function spawnTidalStream(center, baseVel, baseColor, count = 650) {
  const toBH = center.clone().negate().normalize();
  for (let i = 0; i < count; i++) {
    const idx = tdeCursor % TDE_MAX;
    tdeCursor++;
    const spread = (Math.random() - 0.5) * 1.3;
    const perp = new THREE.Vector3(Math.random() - 0.5, (Math.random() - 0.5) * 0.4, Math.random() - 0.5).normalize();

    tde.pos[idx * 3] = center.x + toBH.x * spread + perp.x * 0.35;
    tde.pos[idx * 3 + 1] = center.y + toBH.y * spread + perp.y * 0.25;
    tde.pos[idx * 3 + 2] = center.z + toBH.z * spread + perp.z * 0.35;

    const vScale = 0.8 + Math.random() * 0.55;
    tdeVel[idx * 3] = baseVel.x * vScale + (Math.random() - 0.5) * 1.4;
    tdeVel[idx * 3 + 1] = baseVel.y * vScale + (Math.random() - 0.5) * 0.6;
    tdeVel[idx * 3 + 2] = baseVel.z * vScale + (Math.random() - 0.5) * 1.4;

    const heat = Math.random();
    const c = baseColor.clone().lerp(new THREE.Color(heat > 0.5 ? 0xffffff : 0xff8833), heat * 0.65);
    tde.col[idx * 3] = c.r;
    tde.col[idx * 3 + 1] = c.g;
    tde.col[idx * 3 + 2] = c.b;
    tde.size[idx] = 0.22 + Math.random() * 0.52;
    tde.alpha[idx] = 1.0;
    tdeLife[idx] = 5.5 + Math.random() * 6.5;
  }
  audio.playShockwave(72, 1.9);
}

function updateBlackHole(dt) {
  const rs = 1.05 * state.bh.mass;
  bhUniforms.uTime.value = state.simTime;
  bhUniforms.uMass.value = state.bh.mass;
  bhUniforms.uSpin.value = state.bh.spin;
  bhUniforms.uDiskTemp.value = state.bh.diskTemp;
  bhUniforms.uLensing.value = state.bh.lensing;
  bhUniforms.uDoppler.value = state.bh.doppler;
  bhUniforms.uJetPower.value = state.bh.jetPower;

  if (state.bh.freefall) {
    const dist = camera.position.length();
    const targetDist = Math.max(rs * 1.08, dist - dt * (1.8 + 4.5 / Math.max(dist, 1.5)));
    camera.position.setLength(targetDist);
    camera.position.applyAxisAngle(new THREE.Vector3(0, 1, 0), dt * 0.35);
    state.bh.redshiftFade = THREE.MathUtils.clamp((rs * 3.0 - targetDist) / (rs * 1.8), 0, 1);
    if (targetDist <= rs * 1.12) {
      state.bh.freefall = false;
      setTimeout(() => {
        if (state.mode === 'blackhole') {
          state.bh.redshiftFade = 0;
          setCameraPreset('gargantua');
        }
      }, 900);
    }
  } else {
    state.bh.redshiftFade = THREE.MathUtils.lerp(state.bh.redshiftFade, 0, Math.min(1, dt * 4));
  }
  bhUniforms.uRedshiftFade.value = state.bh.redshiftFade;

  camera.updateMatrixWorld();
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize();
  const forward = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 2).negate().normalize();
  bhUniforms.uCamPos.value.copy(camera.position);
  bhUniforms.uCamRight.value.copy(right);
  bhUniforms.uCamUp.value.copy(up);
  bhUniforms.uCamForward.value.copy(forward);
  bhUniforms.uTanHalfFov.value = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
  bhUniforms.uAspect.value = camera.aspect;

  ringRs.scale.setScalar(state.bh.mass);
  ringPhoton.scale.setScalar(state.bh.mass * (1.5 - 0.35 * state.bh.spin) / 1.5);
  ringIsco.scale.setScalar(state.bh.mass * (2.35 - 0.72 * state.bh.spin) / 2.35);

  const G = 26.0 * state.bh.mass;
  const roche = rs * 3.55;
  for (let i = activeStars.length - 1; i >= 0; i--) {
    const s = activeStars[i];
    s.age += dt;
    const r = s.pos.length();
    if (r < roche || s.age > 14) {
      spawnTidalStream(s.pos, s.vel, s.color, 720);
      bhGroup.remove(s.mesh);
      s.mesh.material.dispose();
      activeStars.splice(i, 1);
      continue;
    }
    const accel = s.pos.clone().negate().multiplyScalar(G / Math.pow(r, 3));
    s.vel.addScaledVector(accel, dt);
    s.pos.addScaledVector(s.vel, dt);
    s.mesh.position.copy(s.pos);
    const stretch = 1.0 + Math.pow(roche / r, 2.5) * 1.8;
    s.mesh.lookAt(0, 0, 0);
    s.mesh.scale.set(1 / Math.sqrt(stretch), 1 / Math.sqrt(stretch), stretch);
    if (Math.random() < 0.85) spawnTidalStream(s.pos, s.vel, s.color, 3);
  }

  let dirty = false;
  for (let i = 0; i < TDE_MAX; i++) {
    if (tdeLife[i] <= 0) continue;
    dirty = true;
    tdeLife[i] -= dt;
    const ix = i * 3;
    const px = tde.pos[ix], py = tde.pos[ix + 1], pz = tde.pos[ix + 2];
    const r2 = px * px + py * py + pz * pz;
    const r = Math.sqrt(r2);
    if (r < rs * 1.08 || tdeLife[i] <= 0) {
      tdeLife[i] = 0;
      tde.alpha[i] = 0;
      continue;
    }
    const f = -G / (r2 * r);
    tdeVel[ix] = (tdeVel[ix] + px * f * dt) * (1 - 0.08 * dt);
    tdeVel[ix + 1] = (tdeVel[ix + 1] + (py * f - py * 0.45) * dt) * (1 - 0.16 * dt);
    tdeVel[ix + 2] = (tdeVel[ix + 2] + pz * f * dt) * (1 - 0.08 * dt);
    tde.pos[ix] += tdeVel[ix] * dt;
    tde.pos[ix + 1] += tdeVel[ix + 1] * dt;
    tde.pos[ix + 2] += tdeVel[ix + 2] * dt;
    tde.alpha[i] = Math.min(1.0, tdeLife[i] * 0.35);
  }
  if (dirty) {
    tde.geo.attributes.position.needsUpdate = true;
    tde.geo.attributes.aColor.needsUpdate = true;
    tde.geo.attributes.aSize.needsUpdate = true;
    tde.geo.attributes.aAlpha.needsUpdate = true;
  }
  audio.updateProximity((camera.position.length() - rs) / 22.0);
}

// =========================================================================
// 2. SPIRAL GALAXY (120,000 GPU PARTICLES)
// =========================================================================
const galaxyGroup = new THREE.Group();
galaxyGroup.visible = false;
scene.add(galaxyGroup);

const GALAXY_PALETTES = {
  milkyway: { core: 0xfff0d0, inner: 0xffb36b, mid: 0x60a5fa, outer: 0x6366f1 },
  andromeda: { core: 0xf5f3ff, inner: 0xc084fc, mid: 0x38bdf8, outer: 0x2dd4bf },
  sombrero: { core: 0xfffbeb, inner: 0xf59e0b, mid: 0xea580c, outer: 0x7c2d12 },
  starburst: { core: 0xffffff, inner: 0xf43f5e, mid: 0xa855f7, outer: 0x38bdf8 },
};

let galaxyPoints = null;
let galaxyUniforms = null;
let galaxyCoreMesh = null;

function buildSpiralGalaxy() {
  if (galaxyPoints) {
    galaxyGroup.remove(galaxyPoints);
    galaxyPoints.geometry.dispose();
    galaxyPoints.material.dispose();
  }
  if (galaxyCoreMesh) galaxyGroup.remove(galaxyCoreMesh);

  const COUNT = 120000;
  const maxRadius = 26.0;
  const { arms, twist, coreRatio } = state.galaxy;
  const pal = GALAXY_PALETTES[state.galaxy.palette] || GALAXY_PALETTES.milkyway;
  const cCore = new THREE.Color(pal.core);
  const cInner = new THREE.Color(pal.inner);
  const cMid = new THREE.Color(pal.mid);
  const cOuter = new THREE.Color(pal.outer);

  const positions = new Float32Array(COUNT * 3);
  const radii = new Float32Array(COUNT);
  const angles = new Float32Array(COUNT);
  const ys = new Float32Array(COUNT);
  const speeds = new Float32Array(COUNT);
  const phases = new Float32Array(COUNT);
  const sizes = new Float32Array(COUNT);
  const colors = new Float32Array(COUNT * 3);
  const tmpCol = new THREE.Color();

  for (let i = 0; i < COUNT; i++) {
    const isBulge = Math.random() < coreRatio;
    let r, angle, y, size;
    if (isBulge) {
      r = Math.pow(Math.random(), 1.9) * maxRadius * 0.28;
      angle = Math.random() * Math.PI * 2;
      y = (Math.random() - 0.5) * 2.0 * Math.exp(-r * 0.35) * 2.4;
      size = 0.32 + Math.random() * 0.95;
    } else {
      const armIdx = i % arms;
      const u = Math.pow(Math.random(), 0.86);
      r = (0.08 + u * 0.92) * maxRadius;
      const normR = r / maxRadius;
      const scatter = (Math.random() - 0.5) * (0.42 + normR * 1.15) * (Math.random() < 0.72 ? 0.55 : 1.75);
      angle = (armIdx / arms) * Math.PI * 2 + normR * twist * 2.1 + scatter;
      const diskH = 0.25 + 1.45 * Math.exp(-normR * 4.5) + normR * 0.4;
      y = (Math.random() + Math.random() + Math.random() - 1.5) * diskH * 0.7;
      size = Math.random() > 0.985 ? 1.5 + Math.random() * 1.8 : 0.24 + Math.random() * 0.85;
    }

    const normR = Math.min(1, r / maxRadius);
    radii[i] = r;
    angles[i] = angle;
    ys[i] = y;
    speeds[i] = 0.78 / (0.38 + Math.pow(normR, 0.72) * 2.6);
    phases[i] = Math.random();
    sizes[i] = size;

    if (normR < 0.22) tmpCol.copy(cCore).lerp(cInner, normR / 0.22);
    else if (normR < 0.58) tmpCol.copy(cInner).lerp(cMid, (normR - 0.22) / 0.36);
    else tmpCol.copy(cMid).lerp(cOuter, (normR - 0.58) / 0.42);
    if (!isBulge && Math.random() > 0.94) tmpCol.lerp(new THREE.Color(0xf472b6), 0.65);

    const jitter = 0.82 + Math.random() * 0.36;
    colors[i * 3] = tmpCol.r * jitter;
    colors[i * 3 + 1] = tmpCol.g * jitter;
    colors[i * 3 + 2] = tmpCol.b * jitter;

    positions[i * 3] = Math.cos(angle) * r;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = Math.sin(angle) * r;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aRadius', new THREE.BufferAttribute(radii, 1));
  geo.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1));
  geo.setAttribute('aY', new THREE.BufferAttribute(ys, 1));
  geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));

  galaxyUniforms = {
    uTime: { value: state.simTime },
    uPixelRatio: { value: renderer.getPixelRatio() },
    uRotSpeed: { value: state.galaxy.rotSpeed },
    uWaveOrigin: { value: state.galaxy.waveOrigin },
    uWaveRadius: { value: 0 },
    uWavePower: { value: 0 },
  };
  galaxyPoints = new THREE.Points(
    geo,
    new THREE.ShaderMaterial({
      vertexShader: GALAXY_VERT,
      fragmentShader: GALAXY_FRAG,
      uniforms: galaxyUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  galaxyGroup.add(galaxyPoints);

  const coreGroup = new THREE.Group();
  coreGroup.add(new THREE.Mesh(new THREE.SphereGeometry(0.42, 24, 24), new THREE.MeshBasicMaterial({ color: 0x000000 })));
  const halo = new THREE.Mesh(
    new THREE.RingGeometry(0.46, 0.72, 64),
    new THREE.MeshBasicMaterial({ color: pal.core, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
  );
  halo.rotation.x = Math.PI / 2;
  coreGroup.add(halo);
  galaxyCoreMesh = coreGroup;
  galaxyGroup.add(galaxyCoreMesh);
}

function triggerGalaxyWave(origin = new THREE.Vector3(0, 0, 0)) {
  state.galaxy.waveOrigin.copy(origin);
  state.galaxy.waveRadius = 0.2;
  state.galaxy.wavePower = 1.65;
  audio.playShockwave(95, 1.6);
  showToast('🌊 已激发螺旋星系引力密度冲击波！');
}

function updateGalaxy(dt) {
  if (!galaxyUniforms) return;
  galaxyUniforms.uTime.value = state.simTime;
  galaxyUniforms.uRotSpeed.value = state.galaxy.rotSpeed;
  if (state.galaxy.wavePower > 0.005) {
    state.galaxy.waveRadius += dt * 11.5;
    state.galaxy.wavePower *= Math.pow(0.28, dt * 0.55);
  } else {
    state.galaxy.wavePower = 0;
  }
  galaxyUniforms.uWaveOrigin.value.copy(state.galaxy.waveOrigin);
  galaxyUniforms.uWaveRadius.value = state.galaxy.waveRadius;
  galaxyUniforms.uWavePower.value = state.galaxy.wavePower;
}

// =========================================================================
// 3. DUAL GALAXY COLLISION (90,000 STARS)
// =========================================================================
const collisionGroup = new THREE.Group();
collisionGroup.visible = false;
scene.add(collisionGroup);

const COL_COUNT = 90000;
const col = makeGlowPoints(COL_COUNT, 220.0);
const colVel = new Float32Array(COL_COUNT * 3);
collisionGroup.add(col.points);

const coreA = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), mass: 46.0 };
const coreB = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), mass: 36.0 };
const coreMeshA = new THREE.Mesh(new THREE.SphereGeometry(0.65, 20, 20), new THREE.MeshBasicMaterial({ color: 0xffd194 }));
const coreMeshB = new THREE.Mesh(new THREE.SphereGeometry(0.55, 20, 20), new THREE.MeshBasicMaterial({ color: 0x7dd3fc }));
collisionGroup.add(coreMeshA, coreMeshB);

function resetCollision() {
  state.collision.epoch = 0;
  coreA.pos.set(-14.5, 2.2, -3.5);
  coreA.vel.set(1.35, -0.22, 1.65);
  coreB.pos.set(14.5, -2.2, 3.5);
  coreB.vel.set(-1.65, 0.26, -1.95);

  const half = Math.floor(COL_COUNT * 0.54);
  const matA = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.38, 0.15, 0.28));
  const matB = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.62, 0.2, -0.45));
  const vTmp = new THREE.Vector3();
  const pTmp = new THREE.Vector3();
  const cTmp = new THREE.Color();

  for (let i = 0; i < COL_COUNT; i++) {
    const isA = i < half;
    const core = isA ? coreA : coreB;
    const rotMat = isA ? matA : matB;
    const maxR = isA ? 11.5 : 9.8;
    const u = Math.pow(Math.random(), 0.78);
    const r = 0.65 + u * maxR;
    const angle = (i % 2) * Math.PI + (r / maxR) * 4.2 + (Math.random() - 0.5) * (0.65 + u * 0.7);
    const y = (Math.random() - 0.5) * (0.45 + 1.1 * Math.exp(-r * 0.35));

    pTmp.set(Math.cos(angle) * r, y, Math.sin(angle) * r);
    const vOrb = Math.sqrt(core.mass / Math.sqrt(r * r + 1.8));
    const dirSign = isA ? 1 : -1;
    vTmp.set(-Math.sin(angle) * vOrb * dirSign, 0, Math.cos(angle) * vOrb * dirSign);

    pTmp.applyMatrix4(rotMat).add(core.pos);
    vTmp.applyMatrix4(rotMat).add(core.vel);

    col.pos[i * 3] = pTmp.x;
    col.pos[i * 3 + 1] = pTmp.y;
    col.pos[i * 3 + 2] = pTmp.z;
    colVel[i * 3] = vTmp.x;
    colVel[i * 3 + 1] = vTmp.y;
    colVel[i * 3 + 2] = vTmp.z;

    if (isA) cTmp.set(0xfff1d6).lerp(new THREE.Color(u < 0.45 ? 0xfb923c : 0xf43f5e), Math.min(1, u * 1.1));
    else cTmp.set(0xe0f2fe).lerp(new THREE.Color(u < 0.45 ? 0x38bdf8 : 0xa855f7), Math.min(1, u * 1.1));

    col.col[i * 3] = cTmp.r;
    col.col[i * 3 + 1] = cTmp.g;
    col.col[i * 3 + 2] = cTmp.b;
    col.size[i] = 0.35 + Math.random() * 0.85;
    col.alpha[i] = 0.75 + Math.random() * 0.25;
  }
  col.geo.attributes.position.needsUpdate = true;
  col.geo.attributes.aColor.needsUpdate = true;
  col.geo.attributes.aSize.needsUpdate = true;
  col.geo.attributes.aAlpha.needsUpdate = true;
}

function updateCollision(dt) {
  const step = Math.min(dt, 0.032) * state.collision.simSpeed * 1.35;
  const gScale = state.collision.gravityScale;
  state.collision.epoch += step * 18.0;

  const dx = coreB.pos.x - coreA.pos.x;
  const dy = coreB.pos.y - coreA.pos.y;
  const dz = coreB.pos.z - coreA.pos.z;
  const dist2 = dx * dx + dy * dy + dz * dz + 4.5;
  const dist = Math.sqrt(dist2);
  const invD3 = gScale / (dist2 * dist);

  coreA.vel.x += dx * coreB.mass * invD3 * step;
  coreA.vel.y += dy * coreB.mass * invD3 * step;
  coreA.vel.z += dz * coreB.mass * invD3 * step;
  coreB.vel.x -= dx * coreA.mass * invD3 * step;
  coreB.vel.y -= dy * coreA.mass * invD3 * step;
  coreB.vel.z -= dz * coreA.mass * invD3 * step;

  const friction = dist < 12.0 ? 1.0 - 0.14 * step : 1.0 - 0.02 * step;
  coreA.vel.multiplyScalar(friction);
  coreB.vel.multiplyScalar(friction);
  coreA.pos.addScaledVector(coreA.vel, step);
  coreB.pos.addScaledVector(coreB.vel, step);
  coreMeshA.position.copy(coreA.pos);
  coreMeshB.position.copy(coreB.pos);

  const ax = coreA.pos.x, ay = coreA.pos.y, az = coreA.pos.z, mA = coreA.mass * gScale;
  const bx = coreB.pos.x, by = coreB.pos.y, bz = coreB.pos.z, mB = coreB.mass * gScale;
  for (let i = 0; i < COL_COUNT; i++) {
    const ix = i * 3;
    const px = col.pos[ix], py = col.pos[ix + 1], pz = col.pos[ix + 2];
    const dax = ax - px, day = ay - py, daz = az - pz;
    const rA2 = dax * dax + day * day + daz * daz + 2.6;
    const fA = mA / (rA2 * Math.sqrt(rA2));
    const dbx = bx - px, dby = by - py, dbz = bz - pz;
    const rB2 = dbx * dbx + dby * dby + dbz * dbz + 2.6;
    const fB = mB / (rB2 * Math.sqrt(rB2));

    colVel[ix] += (dax * fA + dbx * fB) * step;
    colVel[ix + 1] += (day * fA + dby * fB) * step;
    colVel[ix + 2] += (daz * fA + dbz * fB) * step;
    col.pos[ix] = px + colVel[ix] * step;
    col.pos[ix + 1] = py + colVel[ix + 1] * step;
    col.pos[ix + 2] = pz + colVel[ix + 2] * step;
  }
  col.geo.attributes.position.needsUpdate = true;

  const realDist = coreA.pos.distanceTo(coreB.pos);
  document.getElementById('colEpoch').textContent = `${Math.round(state.collision.epoch)} Myr`;
  document.getElementById('colDist').textContent = `${realDist.toFixed(1)} kly`;
  const phaseEl = document.getElementById('colPhase');
  if (state.collision.epoch < 90) phaseEl.textContent = '首次引力捕获';
  else if (realDist < 8.5 && state.collision.epoch < 240) phaseEl.textContent = '星盘剧烈交汇 · 星暴';
  else if (realDist >= 8.5 && state.collision.epoch < 380) phaseEl.textContent = '潮汐尾与恒星桥拉伸';
  else phaseEl.textContent = '双核螺旋融合';
}

// =========================================================================
// 4. SUPERNOVA & INTERACTIVE GRAVITY WELLS (80,000)
// =========================================================================
const supernovaGroup = new THREE.Group();
supernovaGroup.visible = false;
scene.add(supernovaGroup);

const SN_COUNT = 80000;
const sn = makeGlowPoints(SN_COUNT, 250.0);
const snVel = new Float32Array(SN_COUNT * 3);
const snShell = new Float32Array(SN_COUNT);
supernovaGroup.add(sn.points);

const pulsarCoreSn = new THREE.Mesh(new THREE.SphereGeometry(0.55, 24, 24), new THREE.MeshBasicMaterial({ color: 0xe0f2fe }));
const attractorRing = new THREE.Mesh(
  new THREE.TorusGeometry(1.0, 0.06, 16, 48),
  new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85 })
);
attractorRing.visible = false;
supernovaGroup.add(pulsarCoreSn, attractorRing);

const SN_PALETTES = {
  nebula: [0x38bdf8, 0xf43f5e, 0xfbbf24, 0xc084fc],
  quantum: [0x2dd4bf, 0x38bdf8, 0x818cf8, 0xf0abfc],
  solar: [0xffffff, 0xfde047, 0xf97316, 0xdc2626],
  void: [0xe879f9, 0x7c3aed, 0x3b82f6, 0x06b6d4],
};

function applySupernovaColors() {
  const pal = (SN_PALETTES[state.supernova.palette] || SN_PALETTES.nebula).map((h) => new THREE.Color(h));
  const c = new THREE.Color();
  for (let i = 0; i < SN_COUNT; i++) {
    const s = snShell[i];
    if (s < 0.33) c.copy(pal[0]).lerp(pal[1], s / 0.33);
    else if (s < 0.66) c.copy(pal[1]).lerp(pal[2], (s - 0.33) / 0.33);
    else c.copy(pal[2]).lerp(pal[3], (s - 0.66) / 0.34);
    sn.col[i * 3] = c.r;
    sn.col[i * 3 + 1] = c.g;
    sn.col[i * 3 + 2] = c.b;
  }
  sn.geo.attributes.aColor.needsUpdate = true;
}

function detonateSupernova() {
  state.supernova.vortexMode = false;
  for (let i = 0; i < SN_COUNT; i++) {
    const ix = i * 3;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    const sx = Math.sin(phi) * Math.cos(theta);
    const sy = Math.cos(phi);
    const sz = Math.sin(phi) * Math.sin(theta);

    const shell = Math.random();
    snShell[i] = shell;
    const r0 = 0.25 + shell * 1.6;
    sn.pos[ix] = sx * r0;
    sn.pos[ix + 1] = sy * r0;
    sn.pos[ix + 2] = sz * r0;

    const jetBoost = Math.abs(sy) > 0.88 ? 1.55 : 1.0;
    const filament = 0.65 + 0.6 * Math.sin(theta * 5.0) * Math.cos(phi * 4.0);
    const speed = (3.5 + shell * 12.5) * filament * jetBoost;
    snVel[ix] = sx * speed;
    snVel[ix + 1] = sy * speed;
    snVel[ix + 2] = sz * speed;
    sn.size[i] = 0.28 + Math.random() * 0.9;
    sn.alpha[i] = 0.72 + Math.random() * 0.28;
  }
  applySupernovaColors();
  sn.geo.attributes.position.needsUpdate = true;
  sn.geo.attributes.aSize.needsUpdate = true;
  sn.geo.attributes.aAlpha.needsUpdate = true;
  audio.playShockwave(64, 2.2);
  showToast('💥 超新星多壳层冲击波已引爆！Shift + 拖动可生成引力奇点');
}

function updateSupernova(dt) {
  const step = Math.min(dt, 0.032);
  const turb = state.supernova.turbulence;
  const grav = state.supernova.gravityStrength;
  const t = state.simTime;

  const useAttr = state.supernova.attractorActive;
  const ax = useAttr ? state.supernova.attractorPos.x : 0;
  const ay = useAttr ? state.supernova.attractorPos.y : 0;
  const az = useAttr ? state.supernova.attractorPos.z : 0;
  const vortex = state.supernova.vortexMode;

  pulsarCoreSn.scale.setScalar(0.85 + 0.25 * Math.sin(t * 9.0));
  attractorRing.visible = useAttr;
  if (useAttr) {
    attractorRing.position.set(ax, ay, az);
    attractorRing.rotation.x = t * 2.5;
    attractorRing.rotation.y = t * 1.9;
  }

  for (let i = 0; i < SN_COUNT; i++) {
    const ix = i * 3;
    const px = sn.pos[ix], py = sn.pos[ix + 1], pz = sn.pos[ix + 2];
    const fx = Math.sin(py * 0.26 + t * 0.9) - Math.cos(pz * 0.26 - t * 0.7);
    const fy = Math.sin(pz * 0.26 + t * 0.8) - Math.cos(px * 0.26 + t * 0.6);
    const fz = Math.sin(px * 0.26 - t * 0.85) - Math.cos(py * 0.26 + t * 0.75);

    let vx = snVel[ix] + fx * turb * 2.4 * step;
    let vy = snVel[ix + 1] + fy * turb * 2.4 * step;
    let vz = snVel[ix + 2] + fz * turb * 2.4 * step;

    const dx = ax - px, dy = ay - py, dz = az - pz;
    const d2 = dx * dx + dy * dy + dz * dz + 2.2;
    const d = Math.sqrt(d2);

    if (useAttr) {
      const pull = (58.0 * grav) / d2;
      vx += (dx * pull - dz * pull * 0.55) * step;
      vy += dy * pull * step;
      vz += (dz * pull + dx * pull * 0.55) * step;
    } else if (vortex) {
      const pull = (32.0 * grav) / (d + 1.5);
      vx += ((dx / d) * pull - pz * 0.95) * step;
      vy += ((dy / d) * pull - py * 0.6) * step;
      vz += ((dz / d) * pull + px * 0.95) * step;
    } else {
      const pull = (d > 14.0 ? 0.55 : 0.14) * grav;
      vx += (dx / d) * pull * d * 0.16 * step;
      vy += (dy / d) * pull * d * 0.16 * step;
      vz += (dz / d) * pull * d * 0.16 * step;
    }

    const drag = Math.pow(0.46, step);
    snVel[ix] = vx * drag;
    snVel[ix + 1] = vy * drag;
    snVel[ix + 2] = vz * drag;
    sn.pos[ix] = px + snVel[ix] * step;
    sn.pos[ix + 1] = py + snVel[ix + 1] * step;
    sn.pos[ix + 2] = pz + snVel[ix + 2] * step;
  }
  sn.geo.attributes.position.needsUpdate = true;
}

// =========================================================================
// 5. NEW: EINSTEIN-ROSEN WORMHOLE SPACETIME TUNNEL + 32,000 PLASMA STREAM
// =========================================================================
const wormholeGroup = new THREE.Group();
wormholeGroup.visible = false;
scene.add(wormholeGroup);

const whUniforms = {
  uTime: { value: 0 },
  uSpeed: { value: state.wormhole.speed },
  uTwist: { value: state.wormhole.twist },
  uChroma: { value: state.wormhole.chroma },
  uSurge: { value: 0 },
};

// Open cylinder along Z axis forming a curved relativistic throat
const whGeo = new THREE.CylinderGeometry(8.5, 4.2, 110, 72, 110, true);
whGeo.rotateX(Math.PI / 2);
const whMesh = new THREE.Mesh(
  whGeo,
  new THREE.ShaderMaterial({
    vertexShader: WORMHOLE_VERT,
    fragmentShader: WORMHOLE_FRAG,
    uniforms: whUniforms,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
  })
);
whMesh.position.z = -38;
wormholeGroup.add(whMesh);

// Glowing portal orb at far mouth
const portalOrb = new THREE.Mesh(
  new THREE.SphereGeometry(3.4, 32, 32),
  new THREE.MeshBasicMaterial({ color: 0x7dd3fc })
);
portalOrb.position.set(0, 0, -92);
wormholeGroup.add(portalOrb);

// 18,000 relativistic plasma stream particles rushing through the throat
const WH_COUNT = 18000;
const whParticles = makeGlowPoints(WH_COUNT, 155.0);
const whAngle = new Float32Array(WH_COUNT);
const whRad = new Float32Array(WH_COUNT);
const whZ = new Float32Array(WH_COUNT);
const whSpd = new Float32Array(WH_COUNT);
wormholeGroup.add(whParticles.points);

(function initWormholeParticles() {
  const c1 = new THREE.Color(0x38bdf8);
  const c2 = new THREE.Color(0xe879f9);
  const c3 = new THREE.Color(0xfef08a);
  const tmp = new THREE.Color();
  for (let i = 0; i < WH_COUNT; i++) {
    whAngle[i] = Math.random() * Math.PI * 2;
    whRad[i] = 2.6 + Math.random() * 5.6;
    whZ[i] = -95 + Math.random() * 112;
    whSpd[i] = 18 + Math.random() * 34;

    const r = Math.random();
    if (r < 0.55) tmp.copy(c1).lerp(c2, r / 0.55);
    else tmp.copy(c2).lerp(c3, (r - 0.55) / 0.45);
    whParticles.col[i * 3] = tmp.r;
    whParticles.col[i * 3 + 1] = tmp.g;
    whParticles.col[i * 3 + 2] = tmp.b;
    whParticles.size[i] = 0.2 + Math.random() * 0.55;
    whParticles.alpha[i] = 0.35 + Math.random() * 0.4;
  }
  whParticles.geo.attributes.aColor.needsUpdate = true;
  whParticles.geo.attributes.aSize.needsUpdate = true;
  whParticles.geo.attributes.aAlpha.needsUpdate = true;
})();

function updateWormhole(dt) {
  state.wormhole.surge = Math.max(0, state.wormhole.surge - dt * 0.85);
  whUniforms.uTime.value = state.simTime;
  whUniforms.uSpeed.value = state.wormhole.speed;
  whUniforms.uTwist.value = state.wormhole.twist;
  whUniforms.uChroma.value = state.wormhole.chroma;
  whUniforms.uSurge.value = state.wormhole.surge;

  const t = state.simTime;
  const twist = state.wormhole.twist;
  const speedMul = state.wormhole.speed * (1.0 + state.wormhole.surge * 2.4);

  portalOrb.position.x = Math.sin(-54 * 0.08 + t * 0.9) * 3.2 * twist;
  portalOrb.position.y = Math.cos(-54 * 0.065 + t * 0.7) * 2.4 * twist;
  portalOrb.scale.setScalar(1.0 + state.wormhole.surge * 0.55 + Math.sin(t * 5) * 0.06);

  for (let i = 0; i < WH_COUNT; i++) {
    let z = whZ[i] + whSpd[i] * speedMul * dt;
    if (z > 17) z -= 112;
    whZ[i] = z;

    const norm = THREE.MathUtils.clamp((z + 95) / 112, 0, 1);
    const radiusScale = 0.52 + norm * 0.58;
    const a = whAngle[i] + z * 0.06 * twist + t * 0.85;
    const localZ = z + 38;
    const bendX = Math.sin(localZ * 0.08 + t * 0.9) * 3.2 * twist;
    const bendY = Math.cos(localZ * 0.065 + t * 0.7) * 2.4 * twist;

    const r = whRad[i] * radiusScale;
    whParticles.pos[i * 3] = Math.cos(a) * r + bendX;
    whParticles.pos[i * 3 + 1] = Math.sin(a) * r + bendY;
    whParticles.pos[i * 3 + 2] = z;
  }
  whParticles.geo.attributes.position.needsUpdate = true;
}

// =========================================================================
// 6. NEW: MILLISECOND PULSAR MAGNETOSPHERE (60,000 DIPOLE + LIGHTHOUSE BEAMS)
// =========================================================================
const pulsarGroup = new THREE.Group();
pulsarGroup.visible = false;
scene.add(pulsarGroup);

const pulsarRotator = new THREE.Group();
pulsarGroup.add(pulsarRotator);

const pulsarTiltGroup = new THREE.Group();
pulsarRotator.add(pulsarTiltGroup);

// Blazing cyan-white neutron star core
const neutronStar = new THREE.Mesh(
  new THREE.SphereGeometry(1.15, 32, 32),
  new THREE.MeshBasicMaterial({ color: 0xe0f2fe })
);
pulsarTiltGroup.add(neutronStar);

// Twin relativistic gamma-ray lighthouse cones
const beamGeo = new THREE.ConeGeometry(3.4, 34, 32, 1, true);
const beamMat = new THREE.MeshBasicMaterial({
  color: 0x38bdf8,
  transparent: true,
  opacity: 0.32,
  side: THREE.DoubleSide,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
});
const northBeam = new THREE.Mesh(beamGeo, beamMat);
northBeam.rotation.x = Math.PI;
northBeam.position.y = 17.5;
const southBeam = new THREE.Mesh(beamGeo, beamMat);
southBeam.position.y = -17.5;
pulsarTiltGroup.add(northBeam, southBeam);

// 60,000 particles flowing along 3D magnetic dipole loops (r = L * sin^2(theta)) + polar beams
const PUL_COUNT = 60000;
const pul = makeGlowPoints(PUL_COUNT, 230.0);
const pulShellL = new Float32Array(PUL_COUNT);
const pulPhi = new Float32Array(PUL_COUNT);
const pulTheta = new Float32Array(PUL_COUNT);
const pulSpeed = new Float32Array(PUL_COUNT);
const pulKind = new Uint8Array(PUL_COUNT); // 0 = dipole loop, 1 = polar jet beam
pulsarTiltGroup.add(pul.points);

(function initPulsarParticles() {
  const cCore = new THREE.Color(0xffffff);
  const cBeam = new THREE.Color(0x38bdf8);
  const cLoop = new THREE.Color(0xa855f7);
  const cOuter = new THREE.Color(0xf43f5e);
  const tmp = new THREE.Color();

  for (let i = 0; i < PUL_COUNT; i++) {
    const isJet = i < PUL_COUNT * 0.28;
    pulKind[i] = isJet ? 1 : 0;
    pulPhi[i] = Math.random() * Math.PI * 2;

    if (isJet) {
      pulShellL[i] = Math.random() < 0.5 ? 1 : -1; // north or south jet
      pulTheta[i] = Math.random(); // height progress 0..1
      pulSpeed[i] = 0.55 + Math.random() * 0.95;
      tmp.copy(cCore).lerp(cBeam, 0.35 + pulTheta[i] * 0.65);
      pul.size[i] = 0.35 + Math.random() * 0.85;
      pul.alpha[i] = 0.85;
    } else {
      // Dipole field line L-shell radius
      pulShellL[i] = 3.2 + Math.pow(Math.random(), 0.7) * 16.5;
      pulTheta[i] = 0.14 + Math.random() * (Math.PI - 0.28);
      pulSpeed[i] = (0.35 + Math.random() * 0.65) * (Math.random() < 0.5 ? 1 : -1);
      const normL = (pulShellL[i] - 3.2) / 16.5;
      tmp.copy(cBeam).lerp(cLoop, Math.min(1, normL * 1.15));
      if (normL > 0.7) tmp.lerp(cOuter, (normL - 0.7) / 0.3);
      pul.size[i] = 0.22 + Math.random() * 0.72;
      pul.alpha[i] = 0.55 + (1 - normL) * 0.45;
    }

    pul.col[i * 3] = tmp.r;
    pul.col[i * 3 + 1] = tmp.g;
    pul.col[i * 3 + 2] = tmp.b;
  }
  pul.geo.attributes.aColor.needsUpdate = true;
  pul.geo.attributes.aSize.needsUpdate = true;
  pul.geo.attributes.aAlpha.needsUpdate = true;
})();

function updatePulsar(dt) {
  state.pulsar.glitchFlash = Math.max(0, state.pulsar.glitchFlash - dt * 1.2);
  const spin = state.pulsar.spinRate * (1.0 + state.pulsar.glitchFlash * 2.2);
  pulsarRotator.rotation.y += dt * 2.4 * spin;
  pulsarTiltGroup.rotation.z = state.pulsar.tilt;

  const beamScale = state.pulsar.beamPower * (1.0 + state.pulsar.glitchFlash * 0.9);
  beamMat.opacity = Math.min(0.85, 0.26 * beamScale);
  northBeam.scale.set(1, beamScale, 1);
  southBeam.scale.set(1, beamScale, 1);
  neutronStar.scale.setScalar(1.0 + state.pulsar.glitchFlash * 0.45 + Math.sin(state.simTime * 18) * 0.04);

  for (let i = 0; i < PUL_COUNT; i++) {
    const ix = i * 3;
    if (pulKind[i] === 1) {
      let h = pulTheta[i] + pulSpeed[i] * dt * (1.2 + state.pulsar.glitchFlash * 2.0);
      if (h > 1.0) h -= 1.0;
      pulTheta[i] = h;

      const sign = pulShellL[i];
      const y = sign * (1.2 + h * 34.0 * state.pulsar.beamPower);
      const spread = (0.18 + h * 3.1) * Math.sqrt(Math.abs(Math.sin(i * 12.9898)));
      const a = pulPhi[i] + h * 8.0 - state.simTime * 3.5;
      pul.pos[ix] = Math.cos(a) * spread;
      pul.pos[ix + 1] = y;
      pul.pos[ix + 2] = Math.sin(a) * spread;
    } else {
      let th = pulTheta[i] + pulSpeed[i] * dt * 0.75;
      if (th > Math.PI - 0.14) th = 0.14;
      if (th < 0.14) th = Math.PI - 0.14;
      pulTheta[i] = th;

      const sinT = Math.sin(th);
      const r = pulShellL[i] * sinT * sinT;
      const phi = pulPhi[i];
      pul.pos[ix] = r * sinT * Math.cos(phi);
      pul.pos[ix + 1] = r * Math.cos(th);
      pul.pos[ix + 2] = r * sinT * Math.sin(phi);
    }
  }
  pul.geo.attributes.position.needsUpdate = true;
}

// =========================================================================
// 7. NEW: BINARY STAR ROCHE LOBE MASS TRANSFER (65,000 PLASMA PARTICLES)
// =========================================================================
const binaryGroup = new THREE.Group();
binaryGroup.visible = false;
scene.add(binaryGroup);

const binaryOrbit = new THREE.Group();
binaryGroup.add(binaryOrbit);

const donorStar = new THREE.Mesh(
  new THREE.SphereGeometry(4.2, 32, 32),
  new THREE.MeshBasicMaterial({ color: 0xf97316 })
);
donorStar.position.set(-9.5, 0, 0);
const donorAura = new THREE.Mesh(
  new THREE.SphereGeometry(4.85, 24, 24),
  new THREE.MeshBasicMaterial({ color: 0xfb923c, transparent: true, opacity: 0.28, depthWrite: false, blending: THREE.AdditiveBlending })
);
donorStar.add(donorAura);

const compactStar = new THREE.Mesh(
  new THREE.SphereGeometry(0.95, 24, 24),
  new THREE.MeshBasicMaterial({ color: 0xe0f2fe })
);
compactStar.position.set(8.5, 0, 0);
binaryOrbit.add(donorStar, compactStar);

const BIN_COUNT = 65000;
const bin = makeGlowPoints(BIN_COUNT, 235.0);
const binKind = new Uint8Array(BIN_COUNT); // 0 = donor corona, 1 = L1 plasma stream, 2 = blue-white accretion disk
const binProg = new Float32Array(BIN_COUNT);
const binAngle = new Float32Array(BIN_COUNT);
const binRad = new Float32Array(BIN_COUNT);
const binY = new Float32Array(BIN_COUNT);
binaryOrbit.add(bin.points);

(function initBinaryParticles() {
  const cRed = new THREE.Color(0xea580c);
  const cGold = new THREE.Color(0xfde047);
  const cBlue = new THREE.Color(0x38bdf8);
  const cWhite = new THREE.Color(0xffffff);
  const tmp = new THREE.Color();

  for (let i = 0; i < BIN_COUNT; i++) {
    const u = Math.random();
    binProg[i] = Math.random();
    binAngle[i] = Math.random() * Math.PI * 2;
    binY[i] = (Math.random() - 0.5) * 1.4;

    if (u < 0.25) {
      // Donor giant fiery corona
      binKind[i] = 0;
      binRad[i] = 4.2 + Math.pow(Math.random(), 1.6) * 2.1;
      tmp.copy(cRed).lerp(cGold, Math.random() * 0.75);
      bin.size[i] = 0.4 + Math.random() * 0.9;
      bin.alpha[i] = 0.7;
    } else if (u < 0.55) {
      // L1 Roche lobe plasma bridge flowing from donor (-5.5) to accretion rim (+3.0)
      binKind[i] = 1;
      binRad[i] = Math.random();
      tmp.copy(cGold).lerp(cBlue, binProg[i]);
      bin.size[i] = 0.32 + Math.random() * 0.75;
      bin.alpha[i] = 0.9;
    } else {
      // Hot blue-white spiraling accretion disk around compact companion (+8.5, 0, 0)
      binKind[i] = 2;
      binRad[i] = 1.5 + Math.pow(Math.random(), 0.78) * 6.8;
      const nr = (binRad[i] - 1.5) / 6.8;
      tmp.copy(cWhite).lerp(cBlue, Math.min(1, nr * 1.2));
      if (nr > 0.65) tmp.lerp(new THREE.Color(0xa855f7), (nr - 0.65) / 0.35);
      bin.size[i] = 0.25 + Math.random() * 0.85;
      bin.alpha[i] = 0.85;
    }
    bin.col[i * 3] = tmp.r;
    bin.col[i * 3 + 1] = tmp.g;
    bin.col[i * 3 + 2] = tmp.b;
  }
  bin.geo.attributes.aColor.needsUpdate = true;
  bin.geo.attributes.aSize.needsUpdate = true;
  bin.geo.attributes.aAlpha.needsUpdate = true;
})();

function updateBinary(dt) {
  state.binary.novaFlash = Math.max(0, state.binary.novaFlash - dt * 0.9);
  const t = state.simTime;
  binaryOrbit.rotation.y += dt * 0.36 * state.binary.speed;
  compactStar.scale.setScalar(1.0 + state.binary.novaFlash * 1.35 + Math.sin(t * 14) * 0.05);

  const flow = state.binary.flow * (1.0 + state.binary.novaFlash * 1.8);
  const cGold = new THREE.Color(0xfde047);
  const cBlue = new THREE.Color(0x38bdf8);

  for (let i = 0; i < BIN_COUNT; i++) {
    const ix = i * 3;
    const kind = binKind[i];

    if (kind === 0) {
      const th = binAngle[i] + t * 0.25;
      const ph = Math.acos(Math.sin(i * 0.73 + t * 0.2));
      const r = binRad[i] + Math.sin(t * 3.0 + i) * 0.14;
      bin.pos[ix] = -9.5 + r * Math.sin(ph) * Math.cos(th);
      bin.pos[ix + 1] = r * Math.cos(ph);
      bin.pos[ix + 2] = r * Math.sin(ph) * Math.sin(th);
    } else if (kind === 1) {
      let p = binProg[i] + dt * 0.38 * flow;
      if (p > 1.0) p -= 1.0;
      binProg[i] = p;

      // Curved Coriolis-deflected ballistic trajectory from L1 (-5.4, 0, 0) into disk impact (+5.2, 0, 4.2)
      const x = THREE.MathUtils.lerp(-5.4, 6.2, p);
      const zCurve = Math.sin(p * Math.PI * 0.92) * 4.6;
      const spread = (0.35 + p * 0.95) * (binRad[i] - 0.5) * 1.8;
      const swirlA = p * 10.0 + binAngle[i] + t * 2.0;
      bin.pos[ix] = x + Math.cos(swirlA) * spread * 0.4;
      bin.pos[ix + 1] = binY[i] * (0.28 + p * 0.45) + Math.sin(swirlA) * spread * 0.3;
      bin.pos[ix + 2] = zCurve + spread;

      bin.col[ix] = THREE.MathUtils.lerp(cGold.r, cBlue.r, p);
      bin.col[ix + 1] = THREE.MathUtils.lerp(cGold.g, cBlue.g, p);
      bin.col[ix + 2] = THREE.MathUtils.lerp(cGold.b, cBlue.b, p);
    } else {
      const r = binRad[i];
      const omega = (2.8 / Math.pow(r, 0.85)) * flow;
      binAngle[i] += omega * dt;
      const flare = 1.0 + state.binary.novaFlash * (2.5 / r);
      bin.pos[ix] = 8.5 + Math.cos(binAngle[i]) * r * flare;
      bin.pos[ix + 1] = binY[i] * (0.12 + r * 0.06);
      bin.pos[ix + 2] = Math.sin(binAngle[i]) * r * flare;
    }
  }
  bin.geo.attributes.position.needsUpdate = true;
  bin.geo.attributes.aColor.needsUpdate = true;
}

// =========================================================================
// MODE SWITCHING & CAMERA PRESETS
// =========================================================================
const MODE_META = {
  blackhole: { sub: '广义相对论黑洞 · 引力透镜、多普勒吸积盘与恒星潮汐撕裂', badge: 'GLSL RAYMARCH' },
  galaxy: { sub: '120,000 GPU 粒子螺旋星系 · 密度波与超大质量核球', badge: '120K STARS' },
  collision: { sub: '双星系引力碰撞融合 · 90,000 实时 N-Body 潮汐尾与星桥', badge: '90K N-BODY' },
  supernova: { sub: '超新星多壳层爆发 · 80,000 湍流粒子与交互引力奇点', badge: '80K QUANTUM' },
  wormhole: { sub: '爱因斯坦-罗森虫洞时空隧道 · 32,000 相对论曲速等离子流', badge: '32K WORMHOLE' },
  pulsar: { sub: '毫秒脉冲星磁层 · 60,000 偶极磁力线粒子与双极伽马灯塔', badge: '60K PULSAR' },
  binary: { sub: '密近双星洛希瓣吸积 · 65,000 L1 物质桥与蓝白吸积盘', badge: '65K BINARY' },
};

const GROUPS = {
  blackhole: bhGroup,
  galaxy: galaxyGroup,
  collision: collisionGroup,
  supernova: supernovaGroup,
  wormhole: wormholeGroup,
  pulsar: pulsarGroup,
  binary: binaryGroup,
};

function switchMode(mode) {
  if (!GROUPS[mode]) return;
  state.mode = mode;
  state.bh.freefall = false;
  state.bh.redshiftFade = 0;

  for (const [k, g] of Object.entries(GROUPS)) g.visible = k === mode;

  document.querySelectorAll('.dock-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  document.querySelectorAll('.panel-group').forEach((p) => p.classList.toggle('active', p.dataset.panel === mode));

  const meta = MODE_META[mode];
  document.getElementById('modeSubtitle').textContent = meta.sub;
  document.getElementById('statParticles').textContent = meta.badge;

  controls.target.set(0, 0, 0);
  if (mode === 'blackhole') setCameraPreset('gargantua');
  else if (mode === 'galaxy') {
    if (!galaxyPoints) buildSpiralGalaxy();
    camera.position.set(0, 22, 26);
  } else if (mode === 'collision') {
    resetCollision();
    camera.position.set(0, 24, 34);
  } else if (mode === 'supernova') {
    detonateSupernova();
    camera.position.set(0, 10, 26);
  } else if (mode === 'wormhole') {
    camera.position.set(0, 0.5, 14);
    controls.target.set(0, 0, -40);
  } else if (mode === 'pulsar') {
    camera.position.set(0, 9, 28);
  } else if (mode === 'binary') {
    camera.position.set(0, 14, 27);
  }
  controls.update();
  audio.setMode(mode);
}

function setCameraPreset(preset) {
  state.bh.freefall = false;
  state.bh.redshiftFade = 0;
  controls.target.set(0, 0, 0);
  if (preset === 'gargantua') camera.position.set(0, 2.6, 12.2);
  else if (preset === 'photon') camera.position.set(3.2, 0.85, 4.9);
  else if (preset === 'polar') {
    camera.position.set(0.8, 15.5, 4.2);
    state.bh.jetPower = Math.max(state.bh.jetPower, 0.88);
    document.getElementById('bhJet').value = state.bh.jetPower;
    document.getElementById('valJet').textContent = state.bh.jetPower.toFixed(2);
  } else if (preset === 'freefall') {
    camera.position.set(0, 1.9, 10.5);
    state.bh.freefall = true;
    showToast('⚠️ 正在坠入事件视界：感受引力红移与时间膨胀...');
  }
  controls.update();
}

// 3D Pointer Interaction
const raycaster = new THREE.Raycaster();
const ndcMouse = new THREE.Vector2();
const interactPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

function getPointer3D(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  ndcMouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  ndcMouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(ndcMouse, camera);
  const hit = new THREE.Vector3();
  if (state.mode === 'supernova') {
    const camNormal = new THREE.Vector3();
    camera.getWorldDirection(camNormal).negate();
    interactPlane.setFromNormalAndCoplanarPoint(camNormal, new THREE.Vector3(0, 0, 0));
  } else {
    interactPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 0));
  }
  raycaster.ray.intersectPlane(interactPlane, hit);
  return hit;
}

renderer.domElement.addEventListener('dblclick', (e) => {
  const hit = getPointer3D(e);
  if (state.mode === 'blackhole') launchStar(hit.length() > 1 ? hit : null);
  else if (state.mode === 'galaxy') triggerGalaxyWave(hit);
  else if (state.mode === 'supernova') detonateSupernova();
  else if (state.mode === 'wormhole') triggerWarpSurge();
  else if (state.mode === 'pulsar') triggerGlitchBurst();
  else if (state.mode === 'binary') triggerNovaFlare();
});

renderer.domElement.addEventListener('pointerdown', (e) => {
  if (state.mode === 'supernova' && e.shiftKey) {
    controls.enabled = false;
    state.supernova.attractorActive = true;
    state.supernova.attractorPos.copy(getPointer3D(e));
  }
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (state.mode === 'supernova' && state.supernova.attractorActive) {
    state.supernova.attractorPos.copy(getPointer3D(e));
  }
});
window.addEventListener('pointerup', () => {
  if (state.supernova.attractorActive) {
    state.supernova.attractorActive = false;
    controls.enabled = true;
  }
});

function triggerWarpSurge() {
  state.wormhole.surge = 1.6;
  audio.playShockwave(105, 1.5);
  showToast('⚡ 超光速曲速脉冲已激发！');
}

function triggerGlitchBurst() {
  state.pulsar.glitchFlash = 1.5;
  audio.playShockwave(125, 1.4);
  showToast('💫 中子星自转星震（Glitch）伽马耀斑爆发！');
}

function triggerNovaFlare() {
  state.binary.novaFlash = 1.6;
  audio.playShockwave(90, 1.8);
  showToast('💥 致密伴星表面热核新星闪耀！');
}

// =========================================================================
// BACKEND TELEMETRY & PRESETS
// =========================================================================
let telemetryTimer = 0;
async function refreshTelemetry() {
  if (state.mode !== 'blackhole') return;
  const rs = 1.05 * state.bh.mass;
  const distRs = Math.max(1.05, camera.position.length() / rs);
  try {
    const res = await fetch('api/telemetry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mass_solar: 4300000 * state.bh.mass, spin: state.bh.spin, camera_distance_rs: distRs }),
    });
    if (!res.ok) return;
    const data = await res.json();
    document.getElementById('telRs').textContent = `${(data.rs_km / 1e7).toFixed(2)} × 10⁷ km`;
    document.getElementById('telIsco').textContent = `${data.isco_rs.toFixed(2)} rₛ`;
    document.getElementById('telVel').textContent = `${data.isco_velocity_c.toFixed(2)} c`;
    document.getElementById('telDilation').textContent = `${data.time_dilation.toFixed(3)}×`;
  } catch {
    // fallback
  }
}

async function loadPresets() {
  const listEl = document.getElementById('presetList');
  try {
    const res = await fetch('api/presets');
    if (!res.ok) return;
    const { presets } = await res.json();
    listEl.innerHTML = '';
    presets.forEach((p) => {
      const row = document.createElement('div');
      row.className = 'preset-item';
      row.innerHTML = `<span>${p.name}</span>`;
      row.addEventListener('click', () => applyPreset(p));
      if (!p.builtin) {
        const del = document.createElement('button');
        del.className = 'preset-del';
        del.textContent = '✕';
        del.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          await fetch(`api/presets/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
          loadPresets();
        });
        row.appendChild(del);
      }
      listEl.appendChild(row);
    });
  } catch {
    listEl.innerHTML = '';
  }
}

function applyPreset(preset) {
  switchMode(preset.mode);
  const p = preset.params || {};
  if (p.bloomStrength != null) {
    state.bloomStrength = p.bloomStrength;
    bloomPass.strength = state.bloomEnabled ? p.bloomStrength : 0;
    document.getElementById('bloomRange').value = p.bloomStrength;
    document.getElementById('valBloom').textContent = p.bloomStrength.toFixed(2);
  }
  if (preset.mode === 'blackhole') {
    Object.assign(state.bh, p);
    refreshTelemetry();
  } else if (preset.mode === 'galaxy') {
    Object.assign(state.galaxy, p);
    buildSpiralGalaxy();
  } else if (preset.mode === 'wormhole') {
    if (p.warpSpeed != null) state.wormhole.speed = p.warpSpeed;
    if (p.twist != null) state.wormhole.twist = p.twist;
  } else if (preset.mode === 'pulsar') {
    Object.assign(state.pulsar, p);
  }
  showToast(`✦ 已应用预设：${preset.name}`);
}

// =========================================================================
// UI BINDINGS
// =========================================================================
function bindSlider(id, valId, cb, fmt = (v) => v.toFixed(2)) {
  const el = document.getElementById(id);
  const out = document.getElementById(valId);
  el.addEventListener('input', () => {
    const v = parseFloat(el.value);
    out.textContent = fmt(v);
    cb(v);
  });
}

document.querySelectorAll('.dock-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchMode(btn.dataset.mode));
});

bindSlider('bhMass', 'valMass', (v) => { state.bh.mass = v; refreshTelemetry(); }, (v) => (4.3 * v).toFixed(1));
bindSlider('bhSpin', 'valSpin', (v) => { state.bh.spin = v; refreshTelemetry(); });
bindSlider('bhTemp', 'valTemp', (v) => { state.bh.diskTemp = v; });
bindSlider('bhLens', 'valLens', (v) => { state.bh.lensing = v; });
bindSlider('bhDoppler', 'valDoppler', (v) => { state.bh.doppler = v; });
bindSlider('bhJet', 'valJet', (v) => { state.bh.jetPower = v; });

document.getElementById('btnLaunchStar').addEventListener('click', () => launchStar());
document.getElementById('btnToggleRings').addEventListener('click', (e) => {
  state.showRings = !state.showRings;
  sciRingsGroup.visible = state.showRings;
  e.currentTarget.classList.toggle('active', state.showRings);
});
document.querySelectorAll('[data-cam]').forEach((btn) => btn.addEventListener('click', () => setCameraPreset(btn.dataset.cam)));

bindSlider('galArms', 'valArms', (v) => { state.galaxy.arms = Math.round(v); buildSpiralGalaxy(); }, (v) => `${Math.round(v)}`);
bindSlider('galTwist', 'valTwist', (v) => { state.galaxy.twist = v; buildSpiralGalaxy(); }, (v) => v.toFixed(1));
bindSlider('galCore', 'valCore', (v) => { state.galaxy.coreRatio = v; buildSpiralGalaxy(); });
bindSlider('galSpeed', 'valGalSpeed', (v) => { state.galaxy.rotSpeed = v; });
document.querySelectorAll('[data-palette]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-palette]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.galaxy.palette = btn.dataset.palette;
    buildSpiralGalaxy();
  });
});
document.getElementById('btnGalaxyWave').addEventListener('click', () => triggerGalaxyWave(new THREE.Vector3()));
document.getElementById('btnRegenGalaxy').addEventListener('click', () => {
  state.galaxy.arms = 2 + Math.floor(Math.random() * 5);
  state.galaxy.twist = Number((2.2 + Math.random() * 4.2).toFixed(1));
  document.getElementById('galArms').value = state.galaxy.arms;
  document.getElementById('valArms').textContent = state.galaxy.arms;
  document.getElementById('galTwist').value = state.galaxy.twist;
  document.getElementById('valTwist').textContent = state.galaxy.twist.toFixed(1);
  buildSpiralGalaxy();
  audio.playShimmer();
});

bindSlider('colSpeed', 'valColSpeed', (v) => { state.collision.simSpeed = v; });
bindSlider('colGrav', 'valColGrav', (v) => { state.collision.gravityScale = v; });
document.getElementById('btnResetCollision').addEventListener('click', () => { resetCollision(); audio.playShimmer(); });
document.getElementById('btnBurstCollision').addEventListener('click', () => {
  coreA.vel.multiplyScalar(1.35);
  coreB.vel.multiplyScalar(1.35);
  audio.playShockwave(92, 1.2);
});

bindSlider('snTurb', 'valSnTurb', (v) => { state.supernova.turbulence = v; });
bindSlider('snGrav', 'valSnGrav', (v) => { state.supernova.gravityStrength = v; });
document.querySelectorAll('[data-snpalette]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-snpalette]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.supernova.palette = btn.dataset.snpalette;
    applySupernovaColors();
  });
});
document.getElementById('btnDetonate').addEventListener('click', () => detonateSupernova());
document.getElementById('btnVortex').addEventListener('click', (e) => {
  state.supernova.vortexMode = !state.supernova.vortexMode;
  e.currentTarget.classList.toggle('active', state.supernova.vortexMode);
});

// New mode bindings
bindSlider('whSpeed', 'valWhSpeed', (v) => { state.wormhole.speed = v; });
bindSlider('whTwist', 'valWhTwist', (v) => { state.wormhole.twist = v; });
bindSlider('whChroma', 'valWhChroma', (v) => { state.wormhole.chroma = v; });
document.getElementById('btnWarpSurge').addEventListener('click', triggerWarpSurge);

bindSlider('pulSpin', 'valPulSpin', (v) => { state.pulsar.spinRate = v; });
bindSlider('pulTilt', 'valPulTilt', (v) => { state.pulsar.tilt = v; });
bindSlider('pulBeam', 'valPulBeam', (v) => { state.pulsar.beamPower = v; });
document.getElementById('btnGlitchBurst').addEventListener('click', triggerGlitchBurst);

bindSlider('binSpeed', 'valBinSpeed', (v) => { state.binary.speed = v; });
bindSlider('binFlow', 'valBinFlow', (v) => { state.binary.flow = v; });
document.getElementById('btnNovaFlare').addEventListener('click', triggerNovaFlare);

bindSlider('bloomRange', 'valBloom', (v) => {
  state.bloomStrength = v;
  bloomPass.strength = state.bloomEnabled ? v : 0;
});

document.querySelectorAll('[data-qual]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-qual]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.qualityScale = parseFloat(btn.dataset.qual);
    handleResize();
  });
});

document.getElementById('btnBloom').addEventListener('click', (e) => {
  state.bloomEnabled = !state.bloomEnabled;
  bloomPass.strength = state.bloomEnabled ? state.bloomStrength : 0;
  e.currentTarget.classList.toggle('active', state.bloomEnabled);
});

document.getElementById('btnAudio').addEventListener('click', (e) => {
  const on = audio.toggle();
  audio.setMode(state.mode);
  e.currentTarget.textContent = on ? '🔊 配乐' : '🔇 配乐';
  e.currentTarget.classList.toggle('active', on);
});

document.getElementById('btnPause').addEventListener('click', (e) => {
  state.paused = !state.paused;
  e.currentTarget.textContent = state.paused ? '▶️' : '⏸️';
  e.currentTarget.classList.toggle('active', state.paused);
});

document.getElementById('btnTogglePanel').addEventListener('click', (e) => {
  const drawer = document.getElementById('drawer');
  const collapsed = drawer.classList.toggle('collapsed');
  e.currentTarget.classList.toggle('active', !collapsed);
});

document.getElementById('btnShot').addEventListener('click', () => {
  composer.render();
  const a = document.createElement('a');
  a.download = `cosmos-${state.mode}-${Date.now()}.png`;
  a.href = renderer.domElement.toDataURL('image/png');
  a.click();
  showToast('📸 已导出当前 3D 宇宙高清 PNG 截图');
});

document.getElementById('btnSavePreset').addEventListener('click', async () => {
  const defaultName = `${state.mode.toUpperCase()} 预设 ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`;
  const name = window.prompt('输入预设名称：', defaultName);
  if (!name || !name.trim()) return;
  const params = { ...(state[state.mode] || {}), bloomStrength: state.bloomStrength };
  delete params.waveOrigin;
  delete params.attractorPos;
  try {
    const res = await fetch('api/presets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name.trim(), mode: state.mode, params }),
    });
    if (res.ok) {
      showToast('💾 预设已保存');
      loadPresets();
    }
  } catch {
    showToast('❌ 保存预设失败');
  }
});

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function handleResize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const dpr = Math.min((window.devicePixelRatio || 1) * state.qualityScale, 2.0);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h);
  composer.setPixelRatio(dpr);
  composer.setSize(w, h);
  bhUniforms.uResolution.value.set(w * dpr, h * dpr);
  [tde, col, sn, whParticles, pul, bin].forEach((p) => (p.mat.uniforms.uPixelRatio.value = dpr));
  if (galaxyUniforms) galaxyUniforms.uPixelRatio.value = dpr;
}
window.addEventListener('resize', handleResize);

// =========================================================================
// MAIN LOOP
// =========================================================================
let lastTime = performance.now();
let frames = 0;
let fpsAccum = 0;
const fpsEl = document.getElementById('statFps');

function animate(now) {
  requestAnimationFrame(animate);
  const rawDt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  frames++;
  fpsAccum += rawDt;
  if (fpsAccum >= 0.5) {
    fpsEl.textContent = `${Math.round(frames / fpsAccum)} FPS`;
    frames = 0;
    fpsAccum = 0;
  }

  const dt = state.paused ? 0 : rawDt;
  state.simTime += dt;
  controls.update();

  if (state.mode === 'blackhole') {
    updateBlackHole(dt);
    telemetryTimer += rawDt;
    if (telemetryTimer > 0.7) {
      telemetryTimer = 0;
      refreshTelemetry();
    }
  } else if (state.mode === 'galaxy') {
    updateGalaxy(dt);
  } else if (state.mode === 'collision' && !state.paused) {
    updateCollision(dt);
  } else if (state.mode === 'supernova' && !state.paused) {
    updateSupernova(dt);
  } else if (state.mode === 'wormhole' && !state.paused) {
    updateWormhole(dt);
  } else if (state.mode === 'pulsar' && !state.paused) {
    updatePulsar(dt);
  } else if (state.mode === 'binary' && !state.paused) {
    updateBinary(dt);
  }

  composer.render();
}

buildSpiralGalaxy();
loadPresets();
refreshTelemetry();
requestAnimationFrame(animate);
