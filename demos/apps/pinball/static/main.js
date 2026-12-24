import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { PinballAudio } from './audio.js';

const viewport = document.getElementById('viewport');
const popupsEl = document.getElementById('popups');
const audio = new PinballAudio();

const THEMES = {
  cyber: { label: '🎨 赛博青', bg: 0x03050f, board: 0x091124, primary: 0x38bdf8, secondary: 0xf43f5e, accent: 0xfacc15, bumperAlt: 0xa855f7 },
  magma: { label: '🎨 星际熔岩', bg: 0x100404, board: 0x1f0a0a, primary: 0xf97316, secondary: 0xef4444, accent: 0xfde047, bumperAlt: 0xfb923c },
  sakura: { label: '🎨 赛博樱花', bg: 0x0d0414, board: 0x1a0b26, primary: 0xf472b6, secondary: 0x38bdf8, accent: 0xfef08a, bumperAlt: 0xc084fc },
};
const THEME_KEYS = ['cyber', 'magma', 'sakura'];

// =========================================================================
// RENDERER, SCENE, BLOOM
// =========================================================================
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
viewport.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(THEMES.cyber.bg);
scene.fog = new THREE.FogExp2(THEMES.cyber.bg, 0.014);

const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.5, 160);
camera.position.set(0, 29, 21.5);
camera.lookAt(0, 0, 1.4);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.78, 0.48, 0.26);
composer.addPass(bloomPass);

// Lighting
scene.add(new THREE.AmbientLight(0x94a3b8, 0.85));
const keyLight = new THREE.DirectionalLight(0xe0f2fe, 2.0);
keyLight.position.set(10, 28, 16);
scene.add(keyLight);
const topPoint = new THREE.PointLight(0x38bdf8, 45, 45);
topPoint.position.set(-1, 8, -7);
scene.add(topPoint);
const botPoint = new THREE.PointLight(0xf43f5e, 38, 38);
botPoint.position.set(-1, 7, 10);
scene.add(botPoint);

// =========================================================================
// TABLE GEOMETRY CONSTANTS & PROCEDURAL PLAYFIELD TEXTURE
// =========================================================================
const BALL_R = 0.48;
const GRAVITY_Z = 27.5;
const ARCH_CENTER_X = 0;
const ARCH_CENTER_Z = -8.2;
const ARCH_R = 8.6;
const LEFT_WALL = -8.6;
const RIGHT_WALL = 8.6;
const LANE_DIVIDER_X = 6.6;
const CENTER_X = -1.0;

function createPlayfieldTexture(theme) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1800;
  const ctx = canvas.getContext('2d');

  // Deep circuit board gradient
  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  grad.addColorStop(0, '#' + theme.board.toString(16).padStart(6, '0'));
  grad.addColorStop(0.5, '#070b18');
  grad.addColorStop(1, '#040610');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Perspective neon grid lines
  const pCol = '#' + theme.primary.toString(16).padStart(6, '0');
  const sCol = '#' + theme.secondary.toString(16).padStart(6, '0');
  ctx.strokeStyle = pCol + '28';
  ctx.lineWidth = 2;
  for (let x = 0; x < canvas.width; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, canvas.height);
    ctx.stroke();
  }
  for (let y = 0; y < canvas.height; y += 48) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();
  }

  // Center holographic emblem
  const cx = canvas.width * 0.44;
  const cy = canvas.height * 0.56;
  ctx.strokeStyle = sCol + '55';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, 170, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = pCol + '77';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, 128, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = pCol + 'aa';
  ctx.font = '900 44px -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('CYBER PINBALL', cx, cy - 8);
  ctx.fillStyle = sCol + 'cc';
  ctx.font = '800 26px -apple-system, sans-serif';
  ctx.fillText('MULTIBALL READY', cx, cy + 34);

  // Chevron shoot arrows pointing up toward bumpers
  for (let i = 0; i < 3; i++) {
    const ay = cy + 190 + i * 52;
    ctx.strokeStyle = pCol + '88';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(cx - 38, ay + 18);
    ctx.lineTo(cx, ay - 10);
    ctx.lineTo(cx + 38, ay + 18);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  return tex;
}

// =========================================================================
// BUILD 3D PINBALL CABINET & INTERACTIVE ELEMENTS
// =========================================================================
const tableGroup = new THREE.Group();
scene.add(tableGroup);

const boardMat = new THREE.MeshStandardMaterial({
  map: createPlayfieldTexture(THEMES.cyber),
  roughness: 0.3,
  metalness: 0.35,
});
const boardMesh = new THREE.Mesh(new THREE.BoxGeometry(17.8, 0.8, 34.4), boardMat);
boardMesh.position.set(0, -0.4, -0.5);
tableGroup.add(boardMesh);

// Cabinet outer metal frame
const frameMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.85, roughness: 0.25 });
const neonPrimaryMat = new THREE.MeshBasicMaterial({ color: THEMES.cyber.primary });
const neonSecondaryMat = new THREE.MeshBasicMaterial({ color: THEMES.cyber.secondary });
const neonAccentMat = new THREE.MeshBasicMaterial({ color: THEMES.cyber.accent });

function addWallSegmentMesh(x1, z1, x2, z2, height = 1.25, mat = neonPrimaryMat) {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const len = Math.hypot(dx, dz);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(len, height, 0.34), frameMat);
  mesh.position.set((x1 + x2) / 2, height / 2, (z1 + z2) / 2);
  mesh.rotation.y = -Math.atan2(dz, dx);
  tableGroup.add(mesh);

  const strip = new THREE.Mesh(new THREE.BoxGeometry(len, 0.14, 0.38), mat);
  strip.position.set(0, height / 2 + 0.04, 0);
  mesh.add(strip);
  return mesh;
}

// Outer straight rails + launch lane divider
addWallSegmentMesh(LEFT_WALL, ARCH_CENTER_Z, LEFT_WALL, 15.6, 1.4, neonPrimaryMat);
addWallSegmentMesh(RIGHT_WALL, ARCH_CENTER_Z, RIGHT_WALL, 15.6, 1.4, neonPrimaryMat);
addWallSegmentMesh(LANE_DIVIDER_X, -9.2, LANE_DIVIDER_X, 15.4, 1.15, neonSecondaryMat);
addWallSegmentMesh(LEFT_WALL, 15.6, RIGHT_WALL, 15.6, 1.4, frameMat);

// Curved top arch visual
const archPts = [];
for (let i = 0; i <= 48; i++) {
  const a = Math.PI + (i / 48) * Math.PI;
  archPts.push(new THREE.Vector3(ARCH_CENTER_X + Math.cos(a) * ARCH_R, 0.65, ARCH_CENTER_Z + Math.sin(a) * ARCH_R));
}
const archCurve = new THREE.CatmullRomCurve3(archPts);
const archMesh = new THREE.Mesh(new THREE.TubeGeometry(archCurve, 48, 0.24, 10, false), neonPrimaryMat);
tableGroup.add(archMesh);

// Glowing Backbox Header behind the arch
const backbox = new THREE.Mesh(new THREE.BoxGeometry(18.2, 6.2, 1.6), frameMat);
backbox.position.set(0, 3.1, -17.8);
tableGroup.add(backbox);
const backGlow = new THREE.Mesh(new THREE.BoxGeometry(16.2, 0.22, 0.22), neonSecondaryMat);
backGlow.position.set(0, 5.9, -16.9);
tableGroup.add(backGlow);

// Inlane guide rails feeding flippers smoothly
const staticSegments = [
  // Left & right slanted guides leading straight to flippers
  { x1: -8.6, z1: 8.1, x2: -4.2, z2: 11.6, bounce: 0.55 },
  { x1: 6.6, z1: 8.1, x2: 2.2, z2: 11.6, bounce: 0.55 },
  // Left slingshot back & bottom walls
  { x1: -6.8, z1: 5.8, x2: -6.8, z2: 8.8, bounce: 0.65 },
  { x1: -6.8, z1: 8.8, x2: -4.6, z2: 9.7, bounce: 0.65 },
  // Right slingshot back & bottom walls
  { x1: 4.8, z1: 5.8, x2: 4.8, z2: 8.8, bounce: 0.65 },
  { x1: 4.8, z1: 8.8, x2: 2.6, z2: 9.7, bounce: 0.65 },
  // Upper-left deflector lip
  { x1: -8.6, z1: -7.5, x2: -6.8, z2: -5.2, bounce: 0.72 },
];
staticSegments.forEach((s) => addWallSegmentMesh(s.x1, s.z1, s.x2, s.z2, 0.95, neonPrimaryMat));

// Active Slingshot Kickers (snappy neon rubber bands!)
const slingshots = [
  { x1: -6.8, z1: 5.8, x2: -4.6, z2: 9.7, flash: 0 },
  { x1: 4.8, z1: 5.8, x2: 2.6, z2: 9.7, flash: 0 },
];
slingshots.forEach((sl) => {
  sl.mat = new THREE.MeshBasicMaterial({ color: THEMES.cyber.secondary });
  sl.mesh = addWallSegmentMesh(sl.x1, sl.z1, sl.x2, sl.z2, 1.05, sl.mat);
});

// 4 Giant Glowing Pop Bumpers
const bumpers = [
  { x: -3.7, z: -6.4, r: 1.25, flash: 0, baseColor: THEMES.cyber.primary },
  { x: 1.7, z: -6.4, r: 1.25, flash: 0, baseColor: THEMES.cyber.secondary },
  { x: -1.0, z: -3.4, r: 1.32, flash: 0, baseColor: THEMES.cyber.accent },
  { x: -1.0, z: -9.5, r: 1.25, flash: 0, baseColor: THEMES.cyber.bumperAlt },
];
bumpers.forEach((b) => {
  const g = new THREE.Group();
  g.position.set(b.x, 0, b.z);
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(b.r * 0.92, b.r, 0.9, 24),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.7, roughness: 0.2 })
  );
  base.position.y = 0.45;
  const ringMat = new THREE.MeshBasicMaterial({ color: b.baseColor });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(b.r * 0.95, 0.16, 12, 28), ringMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.85;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(b.r * 0.72, b.r * 0.84, 0.35, 24), ringMat);
  cap.position.y = 1.02;
  g.add(base, ring, cap);
  tableGroup.add(g);
  b.group = g;
  b.ringMat = ringMat;
});

// 3 Cyber Lock Targets (hit all 3 -> 3-BALL MULTIBALL FRENZY!)
const targets = [
  { x: -7.6, z: -3.2, r: 0.82, lit: false },
  { x: -7.6, z: 0.4, r: 0.82, lit: false },
  { x: 5.5, z: -2.0, r: 0.82, lit: false },
];
targets.forEach((t) => {
  t.mat = new THREE.MeshBasicMaterial({ color: THEMES.cyber.secondary });
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 1.1, 6), t.mat);
  mesh.position.set(t.x, 0.55, t.z);
  tableGroup.add(mesh);
  t.mesh = mesh;
});

// 3 Top Rollover Multiplier Lanes (C - Y - B)
const rollovers = [
  { x: -3.2, z: -13.1, lit: false, cooldown: 0 },
  { x: -1.0, z: -13.5, lit: false, cooldown: 0 },
  { x: 1.2, z: -13.1, lit: false, cooldown: 0 },
];
rollovers.forEach((ro) => {
  ro.mat = new THREE.MeshBasicMaterial({ color: 0x1e293b });
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.08, 20), ro.mat);
  disc.position.set(ro.x, 0.05, ro.z);
  tableGroup.add(disc);
  ro.mesh = disc;
});

// Center Holographic Spinner Portal
const spinner = { x: CENTER_X, z: 1.2, spinVel: 1.2, tickAccum: 0 };
const spinnerRing = new THREE.Mesh(
  new THREE.TorusGeometry(1.1, 0.11, 10, 28),
  new THREE.MeshBasicMaterial({ color: THEMES.cyber.primary })
);
spinnerRing.position.set(spinner.x, 0.9, spinner.z);
tableGroup.add(spinnerRing);

// Ball Saver Indicator Light between flippers
const ballSaveMat = new THREE.MeshBasicMaterial({ color: 0x34d399 });
const ballSaveLight = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.08, 24), ballSaveMat);
ballSaveLight.position.set(CENTER_X, 0.05, 13.6);
tableGroup.add(ballSaveLight);

// Plunger Rod in Launch Lane
const plungerMesh = new THREE.Mesh(
  new THREE.CylinderGeometry(0.38, 0.42, 2.8, 14),
  new THREE.MeshStandardMaterial({ color: 0xf97316, emissive: 0xea580c, emissiveIntensity: 0.9, metalness: 0.7, roughness: 0.25 })
);
plungerMesh.rotation.x = Math.PI / 2;
plungerMesh.position.set(7.6, 0.5, 14.0);
tableGroup.add(plungerMesh);

// =========================================================================
// FLIPPERS (SWEPT CAPSULE PHYSICS)
// =========================================================================
function createFlipper(pivotX, pivotZ, isLeft) {
  const len = 2.75;
  const restAngle = isLeft ? 0.48 : Math.PI - 0.48;
  const activeAngle = isLeft ? -0.52 : Math.PI + 0.52;

  const group = new THREE.Group();
  group.position.set(pivotX, 0.5, pivotZ);

  const fMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    emissive: THEMES.cyber.secondary,
    emissiveIntensity: 0.85,
    metalness: 0.65,
    roughness: 0.2,
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(len, 0.68, 0.54), fMat);
  body.position.x = len * 0.5;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.72, 16), fMat);
  const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.68, 14), fMat);
  tip.position.x = len;
  group.add(body, hub, tip);
  tableGroup.add(group);

  return {
    pivotX,
    pivotZ,
    len,
    isLeft,
    restAngle,
    activeAngle,
    angle: restAngle,
    omega: 0,
    pressed: false,
    group,
    mat: fMat,
  };
}

const leftFlipper = createFlipper(-4.2, 11.6, true);
const rightFlipper = createFlipper(2.2, 11.6, false);
const flippers = [leftFlipper, rightFlipper];

// =========================================================================
// GAME STATE, BALL POOL & PARTICLES
// =========================================================================
const state = {
  score: 0,
  multiplier: 1,
  ballNum: 1,
  maxBalls: 3,
  multiballCount: 0,
  ballSaveTimer: 0,
  charging: false,
  chargePower: 0,
  themeIdx: 0,
  camMode: 0, // 0: Arcade, 1: Action Follow, 2: Low Dramatic
  shake: 0,
  nudgeCooldown: 0,
  gameOver: false,
};

const balls = [];
const ballGeo = new THREE.SphereGeometry(BALL_R, 24, 24);
const particles = [];
const sparkGeo = new THREE.BoxGeometry(0.2, 0.2, 0.2);

function spawnBall(x, z, vx = 0, vz = 0, tintHex = 0xe0f2fe) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: tintHex,
    emissiveIntensity: 0.65,
    metalness: 0.95,
    roughness: 0.08,
  });
  const mesh = new THREE.Mesh(ballGeo, mat);
  mesh.position.set(x, BALL_R, z);
  tableGroup.add(mesh);

  // Subtle glowing trail ring under ball
  const glow = new THREE.Mesh(
    new THREE.RingGeometry(0.28, 0.62, 18),
    new THREE.MeshBasicMaterial({ color: tintHex, side: THREE.DoubleSide, transparent: true, opacity: 0.55 })
  );
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = -BALL_R + 0.06;
  mesh.add(glow);

  const b = { x, z, vx, vz, mesh, inLane: x > LANE_DIVIDER_X };
  balls.push(b);
  return b;
}

function addSparks(x, z, colorHex, count = 14, speed = 11) {
  const mat = new THREE.MeshBasicMaterial({ color: colorHex });
  for (let i = 0; i < count; i++) {
    const mesh = new THREE.Mesh(sparkGeo, mat);
    mesh.position.set(x, 0.7, z);
    const a = Math.random() * Math.PI * 2;
    const sp = speed * (0.35 + Math.random() * 0.85);
    tableGroup.add(mesh);
    particles.push({
      mesh,
      vx: Math.cos(a) * sp,
      vy: 4 + Math.random() * 6,
      vz: Math.sin(a) * sp,
      life: 0.35 + Math.random() * 0.35,
      maxLife: 0.7,
    });
  }
}

function showPopup(x, z, text, color = '#facc15') {
  const v = new THREE.Vector3(x, 1.4, z).project(camera);
  if (v.z > 1) return;
  const sx = (v.x * 0.5 + 0.5) * window.innerWidth;
  const sy = (-v.y * 0.5 + 0.5) * window.innerHeight;
  const el = document.createElement('div');
  el.className = 'pop-text';
  el.textContent = text;
  el.style.left = `${THREE.MathUtils.clamp(sx, 70, window.innerWidth - 70)}px`;
  el.style.top = `${THREE.MathUtils.clamp(sy, 80, window.innerHeight - 90)}px`;
  el.style.color = color;
  popupsEl.appendChild(el);
  setTimeout(() => el.remove(), 860);
}

function showBanner(text, ms = 1800) {
  const el = document.getElementById('banner');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(showBanner._t);
  showBanner._t = setTimeout(() => el.classList.remove('show'), ms);
}

function addPoints(pts, x, z, label = null, color = '#facc15') {
  const total = pts * state.multiplier;
  state.score += total;
  if (label) showPopup(x, z, `${label} +${total}`, color);
}

function triggerMultiball() {
  state.multiballCount++;
  targets.forEach((t) => {
    t.lit = false;
    t.mat.color.setHex(THEMES[THEME_KEYS[state.themeIdx]].secondary);
  });
  audio.playMultiball();
  showBanner('🔥 3-BALL MULTIBALL FRENZY!!', 2500);
  state.ballSaveTimer = Math.max(state.ballSaveTimer, 14.0);

  // Launch 2 extra glowing neon balls from center spinner!
  spawnBall(CENTER_X - 0.8, -0.5, -10, -24, 0xfacc15);
  spawnBall(CENTER_X + 0.8, -0.5, 10, -24, 0xf43f5e);
  addSparks(CENTER_X, -0.5, 0xfacc15, 36, 18);
  state.shake = 0.65;
}

function prepareBallInLane() {
  spawnBall(7.6, 12.1, 0, 0, THEMES[THEME_KEYS[state.themeIdx]].primary);
  document.getElementById('hudStatus').textContent = '长按 Space 蓄力发球';
}

function releasePlunger() {
  if (!state.charging) return;
  state.charging = false;
  const power = Math.max(0.45, state.chargePower);
  state.chargePower = 0;
  document.getElementById('powerFill').style.width = '0%';

  // Launch any ball sitting in launch lane
  let launched = false;
  for (const b of balls) {
    if (b.x > LANE_DIVIDER_X && b.z > 8.0) {
      b.vz = -(44 + power * 22);
      b.vx = (Math.random() - 0.5) * 1.4;
      launched = true;
    }
  }
  if (launched) {
    audio.playLaunch(power);
    state.ballSaveTimer = 12.0;
    document.getElementById('hudStatus').textContent = '🛡️ 护球倒计时生效';
  }
}

function nudgeTable() {
  if (state.gameOver || state.nudgeCooldown > 0) return;
  state.nudgeCooldown = 1.4;
  state.shake = 0.45;
  audio.playFlipper(true);
  for (const b of balls) {
    if (!b.inLane) {
      b.vx += (Math.random() - 0.5) * 9.5;
      b.vz -= 5.2;
    }
  }
  showPopup(CENTER_X, 6, '📳 NUDGE!', '#38bdf8');
}

function restartGame() {
  audio.unlock();
  for (const b of balls) tableGroup.remove(b.mesh);
  balls.length = 0;
  state.score = 0;
  state.multiplier = 1;
  state.ballNum = 1;
  state.multiballCount = 0;
  state.ballSaveTimer = 0;
  state.gameOver = false;
  targets.forEach((t) => {
    t.lit = false;
    t.mat.color.setHex(THEMES[THEME_KEYS[state.themeIdx]].secondary);
  });
  rollovers.forEach((r) => {
    r.lit = false;
    r.mat.color.setHex(0x1e293b);
  });
  document.getElementById('gameOverOverlay').classList.remove('show');
  document.getElementById('submitMsg').textContent = '';
  prepareBallInLane();
  showBanner('🕹️ BALL 1 · PRESS SPACE TO LAUNCH', 1800);
}

// =========================================================================
// 10× SUB-STEPPED PINBALL PHYSICS ENGINE
// =========================================================================
function collideBallSegment(b, x1, z1, x2, z2, bounce = 0.62, extraKick = 0) {
  const vx = x2 - x1;
  const vz = z2 - z1;
  const len2 = vx * vx + vz * vz;
  let t = ((b.x - x1) * vx + (b.z - z1) * vz) / Math.max(len2, 1e-6);
  t = Math.max(0, Math.min(1, t));
  const cx = x1 + t * vx;
  const cz = z1 + t * vz;
  const dx = b.x - cx;
  const dz = b.z - cz;
  const d2 = dx * dx + dz * dz;
  const minD = BALL_R + 0.16;
  if (d2 >= minD * minD || d2 < 1e-8) return false;

  const d = Math.sqrt(d2);
  const nx = dx / d;
  const nz = dz / d;
  b.x += nx * (minD - d);
  b.z += nz * (minD - d);

  const vn = b.vx * nx + b.vz * nz;
  if (vn < 0) {
    b.vx -= (1 + bounce) * vn * nx;
    b.vz -= (1 + bounce) * vn * nz;
  }
  if (extraKick > 0) {
    b.vx += nx * extraKick;
    b.vz += nz * extraKick;
  }
  return true;
}

function collideBallFlipper(b, f) {
  const tipX = f.pivotX + Math.cos(f.angle) * f.len;
  const tipZ = f.pivotZ + Math.sin(f.angle) * f.len;
  const vx = tipX - f.pivotX;
  const vz = tipZ - f.pivotZ;
  const len2 = vx * vx + vz * vz;
  let t = ((b.x - f.pivotX) * vx + (b.z - f.pivotZ) * vz) / Math.max(len2, 1e-6);
  t = Math.max(0, Math.min(1, t));

  const cx = f.pivotX + t * vx;
  const cz = f.pivotZ + t * vz;
  const dx = b.x - cx;
  const dz = b.z - cz;
  const d2 = dx * dx + dz * dz;
  const minD = BALL_R + 0.28;
  if (d2 >= minD * minD || d2 < 1e-8) return;

  const d = Math.sqrt(d2);
  const nx = dx / d;
  const nz = dz / d;
  b.x += nx * (minD - d);
  b.z += nz * (minD - d);

  // Surface linear velocity of flipper contact point: v = omega × r
  const rx = cx - f.pivotX;
  const rz = cz - f.pivotZ;
  const surfVx = -f.omega * rz;
  const surfVz = f.omega * rx;

  const relVx = b.vx - surfVx;
  const relVz = b.vz - surfVz;
  const relVn = relVx * nx + relVz * nz;

  if (relVn < 0) {
    const bounce = Math.abs(f.omega) > 2 ? 0.85 : 0.42;
    b.vx -= (1 + bounce) * relVn * nx;
    b.vz -= (1 + bounce) * relVn * nz;
    if (Math.abs(f.omega) > 3) {
      // Extra crisp arcade impulse toward upper playfield
      b.vx += surfVx * 0.45;
      b.vz += Math.min(-8.5, surfVz * 0.55);
      addSparks(cx, cz, THEMES[THEME_KEYS[state.themeIdx]].primary, 6, 8);
    }
  }
}

function stepPhysics(dt) {
  const SUBSTEPS = 10;
  const sdt = dt / SUBSTEPS;

  for (let s = 0; s < SUBSTEPS; s++) {
    // 1. Update Flippers angular motion
    for (const f of flippers) {
      const target = f.pressed ? f.activeAngle : f.restAngle;
      const diff = target - f.angle;
      const maxRate = f.pressed ? 24.0 : 14.0;
      const prev = f.angle;
      if (Math.abs(diff) <= maxRate * sdt) f.angle = target;
      else f.angle += Math.sign(diff) * maxRate * sdt;
      f.omega = (f.angle - prev) / sdt;
    }

    // 2. Update Balls
    for (let i = balls.length - 1; i >= 0; i--) {
      const b = balls[i];
      b.vz += GRAVITY_Z * sdt;
      // Subtle air drag & speed cap
      const drag = 1.0 - 0.045 * sdt;
      b.vx *= drag;
      b.vz *= drag;
      const speed = Math.hypot(b.vx, b.vz);
      if (speed > 66) {
        b.vx *= 66 / speed;
        b.vz *= 66 / speed;
      }

      b.x += b.vx * sdt;
      b.z += b.vz * sdt;

      // Track whether ball has exited plunger lane
      if (b.inLane && b.x < LANE_DIVIDER_X - BALL_R) b.inLane = false;

      // Top Curved Circular Arch (z < ARCH_CENTER_Z)
      if (b.z < ARCH_CENTER_Z) {
        const dx = b.x - ARCH_CENTER_X;
        const dz = b.z - ARCH_CENTER_Z;
        const d = Math.hypot(dx, dz);
        const maxR = ARCH_R - BALL_R;
        if (d > maxR && d > 1e-5) {
          const nx = -dx / d;
          const nz = -dz / d;
          b.x = ARCH_CENTER_X + (dx / d) * maxR;
          b.z = ARCH_CENTER_Z + (dz / d) * maxR;
          const vn = b.vx * nx + b.vz * nz;
          if (vn < 0) {
            b.vx -= 1.45 * vn * nx;
            b.vz -= 1.45 * vn * nz;
          }
        }
      } else {
        // Left & Right outer straight walls
        if (b.x < LEFT_WALL + BALL_R) {
          b.x = LEFT_WALL + BALL_R;
          if (b.vx < 0) b.vx *= -0.68;
        }
        if (b.x > RIGHT_WALL - BALL_R) {
          b.x = RIGHT_WALL - BALL_R;
          if (b.vx > 0) b.vx *= -0.68;
        }
      }

      // Plunger lane divider wall (z from -9.2 down to 15.4) + One-way exit gate
      if (b.z > -9.2 && b.z < 15.4) {
        if (b.inLane && b.x < LANE_DIVIDER_X + BALL_R + 0.14) {
          b.x = LANE_DIVIDER_X + BALL_R + 0.14;
          if (b.vx < 0) b.vx *= -0.45;
        } else if (!b.inLane && b.x > LANE_DIVIDER_X - BALL_R - 0.14) {
          b.x = LANE_DIVIDER_X - BALL_R - 0.14;
          if (b.vx > 0) b.vx *= -0.65;
        }
      }
      // One-way gate at top of divider so playfield balls don't re-enter plunger lane
      if (!b.inLane && b.z <= -9.2 && b.z > -12.6 && b.x > LANE_DIVIDER_X - BALL_R) {
        b.x = LANE_DIVIDER_X - BALL_R;
        if (b.vx > 0) b.vx *= -0.6;
      }

      // Plunger lane resting floor
      if (b.inLane && b.z > 12.15) {
        b.z = 12.15;
        b.vz = Math.min(0, b.vz);
        b.vx *= 0.8;
      }

      // Static walls
      for (const seg of staticSegments) collideBallSegment(b, seg.x1, seg.z1, seg.x2, seg.z2, seg.bounce);

      // Slingshot Kickers
      for (const sl of slingshots) {
        if (collideBallSegment(b, sl.x1, sl.z1, sl.x2, sl.z2, 0.9, 17.5)) {
          sl.flash = 1.0;
          addPoints(150, (sl.x1 + sl.x2) / 2, (sl.z1 + sl.z2) / 2, '⚡ SLING');
          addSparks(b.x, b.z, THEMES[THEME_KEYS[state.themeIdx]].secondary, 10, 12);
          audio.playSlingshot();
          state.shake = Math.max(state.shake, 0.22);
        }
      }

      // Pop Bumpers
      for (const bmp of bumpers) {
        const dx = b.x - bmp.x;
        const dz = b.z - bmp.z;
        const d = Math.hypot(dx, dz);
        const minD = BALL_R + bmp.r;
        if (d < minD && d > 1e-5) {
          const nx = dx / d;
          const nz = dz / d;
          b.x = bmp.x + nx * minD;
          b.z = bmp.z + nz * minD;
          const kick = 23.5;
          b.vx = nx * kick + (Math.random() - 0.5) * 2.2;
          b.vz = nz * kick + (Math.random() - 0.5) * 2.2;
          bmp.flash = 1.0;
          addPoints(250, bmp.x, bmp.z, '💥 BUMPER', '#38bdf8');
          addSparks(bmp.x + nx * bmp.r, bmp.z + nz * bmp.r, bmp.baseColor, 14, 13);
          audio.playBumper();
          state.shake = Math.max(state.shake, 0.26);
        }
      }

      // Cyber Lock Targets
      for (const t of targets) {
        const dx = b.x - t.x;
        const dz = b.z - t.z;
        const d = Math.hypot(dx, dz);
        const minD = BALL_R + t.r;
        if (d < minD && d > 1e-5) {
          const nx = dx / d;
          const nz = dz / d;
          b.x = t.x + nx * minD;
          b.z = t.z + nz * minD;
          b.vx = nx * 16.5;
          b.vz = nz * 16.5;
          if (!t.lit) {
            t.lit = true;
            t.mat.color.setHex(0x34d399);
            const litCount = targets.filter((k) => k.lit).length;
            addPoints(600, t.x, t.z, `🔒 LOCK ${litCount}/3`, '#34d399');
            addSparks(t.x, t.z, 0x34d399, 18, 14);
            audio.playTarget(litCount);
            if (litCount === targets.length) triggerMultiball();
          } else {
            addPoints(200, t.x, t.z);
            audio.playSlingshot();
          }
        }
      }

      // Top Rollover Multiplier Lanes
      for (const ro of rollovers) {
        if (ro.cooldown > 0) continue;
        if (Math.hypot(b.x - ro.x, b.z - ro.z) < 0.85) {
          ro.cooldown = 1.0;
          ro.lit = true;
          ro.mat.color.setHex(0xfacc15);
          addPoints(300, ro.x, ro.z, '✦ LANE', '#facc15');
          audio.playSpinner();
          if (rollovers.every((r) => r.lit)) {
            state.multiplier = Math.min(8, state.multiplier + 1);
            rollovers.forEach((r) => {
              r.lit = false;
              r.mat.color.setHex(0x1e293b);
            });
            audio.playTarget(4);
            showBanner(`✨ MULTIPLIER UP → ×${state.multiplier}!`, 1600);
          }
        }
      }

      // Center Holographic Spinner
      if (Math.hypot(b.x - spinner.x, b.z - spinner.z) < 1.15 && Math.hypot(b.vx, b.vz) > 4) {
        spinner.spinVel = Math.min(28, spinner.spinVel + 12);
      }

      // Flippers
      for (const f of flippers) collideBallFlipper(b, f);

      // Ball-to-Ball elastic collision (during Multiball!)
      for (let j = i - 1; j >= 0; j--) {
        const o = balls[j];
        const dx = b.x - o.x;
        const dz = b.z - o.z;
        const d = Math.hypot(dx, dz);
        const minD = BALL_R * 2;
        if (d < minD && d > 1e-5) {
          const nx = dx / d;
          const nz = dz / d;
          const overlap = (minD - d) * 0.5;
          b.x += nx * overlap; b.z += nz * overlap;
          o.x -= nx * overlap; o.z -= nz * overlap;
          const rvx = b.vx - o.vx;
          const rvz = b.vz - o.vz;
          const vn = rvx * nx + rvz * nz;
          if (vn < 0) {
            b.vx -= vn * nx * 0.95; b.vz -= vn * nz * 0.95;
            o.vx += vn * nx * 0.95; o.vz += vn * nz * 0.95;
          }
        }
      }

      // Drain Check (z > 15.1 outside launch lane)
      if (!b.inLane && b.z > 15.1) {
        tableGroup.remove(b.mesh);
        balls.splice(i, 1);

        if (balls.length === 0) {
          if (state.ballSaveTimer > 0) {
            audio.playLaunch(0.9);
            showBanner('🛡️ BALL SAVED! 自动重新发球', 1500);
            spawnBall(7.6, 12.1, 0, -56, THEMES[THEME_KEYS[state.themeIdx]].primary);
          } else {
            audio.playDrain();
            if (state.ballNum < state.maxBalls) {
              state.ballNum++;
              state.multiplier = 1;
              prepareBallInLane();
              showBanner(`BALL ${state.ballNum} / ${state.maxBalls}`, 1500);
            } else {
              triggerGameOver();
            }
          }
        }
      }
    }
  }
}

// =========================================================================
// GAME OVER & LEADERBOARD
// =========================================================================
async function loadLeaderboard() {
  const el = document.getElementById('lbList');
  try {
    const res = await fetch('api/leaderboard');
    if (!res.ok) return;
    const { scores } = await res.json();
    el.innerHTML = scores
      .slice(0, 6)
      .map(
        (s, i) => `
      <div class="lb-row">
        <span class="rk">#${i + 1}</span>
        <span>${s.player}</span>
        <span class="sc">${Number(s.score).toLocaleString()}</span>
        <span class="th">${s.theme}</span>
      </div>`
      )
      .join('');
  } catch {
    el.innerHTML = '';
  }
}

function triggerGameOver() {
  state.gameOver = true;
  document.getElementById('finalScore').textContent = state.score.toLocaleString();
  document.getElementById('finalMeta').textContent = `本局共触发 ${state.multiballCount} 次三球 Multiball 狂欢`;
  document.getElementById('gameOverOverlay').classList.add('show');
  loadLeaderboard();
}

document.getElementById('btnSubmit').addEventListener('click', async () => {
  const player = (document.getElementById('playerInput').value || 'ARCADE-01').trim();
  const msg = document.getElementById('submitMsg');
  try {
    const res = await fetch('api/leaderboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        player,
        score: state.score,
        multiballs: state.multiballCount,
        theme: THEME_KEYS[state.themeIdx],
      }),
    });
    if (res.ok) {
      const data = await res.json();
      msg.textContent = `🏆 战绩已入榜！当前排名第 #${data.rank} 名`;
      loadLeaderboard();
    }
  } catch {
    msg.textContent = '❌ 提交失败';
  }
});

// =========================================================================
// CONTROLS & THEME SWITCHING
// =========================================================================
function setLeftFlip(down) {
  audio.unlock();
  if (leftFlipper.pressed !== down) audio.playFlipper(down);
  leftFlipper.pressed = down;
  document.getElementById('btnLeftFlip').classList.toggle('pressed', down);
}

function setRightFlip(down) {
  audio.unlock();
  if (rightFlipper.pressed !== down) audio.playFlipper(down);
  rightFlipper.pressed = down;
  document.getElementById('btnRightFlip').classList.toggle('pressed', down);
}

window.addEventListener('keydown', (e) => {
  if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
  if (e.code === 'KeyA' || e.code === 'ArrowLeft' || e.code === 'ShiftLeft') setLeftFlip(true);
  if (e.code === 'KeyD' || e.code === 'ArrowRight' || e.code === 'ShiftRight') setRightFlip(true);
  if (e.code === 'Space') {
    e.preventDefault();
    audio.unlock();
    state.charging = true;
  }
  if (e.code === 'KeyW' || e.code === 'ArrowUp') nudgeTable();
  if (e.code === 'KeyC') cycleCamera();
  if (e.code === 'KeyR') restartGame();
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'KeyA' || e.code === 'ArrowLeft' || e.code === 'ShiftLeft') setLeftFlip(false);
  if (e.code === 'KeyD' || e.code === 'ArrowRight' || e.code === 'ShiftRight') setRightFlip(false);
  if (e.code === 'Space') releasePlunger();
});

// On-screen button bindings
const btnL = document.getElementById('btnLeftFlip');
const btnR = document.getElementById('btnRightFlip');
const btnLaunch = document.getElementById('btnLaunch');

btnL.addEventListener('pointerdown', () => setLeftFlip(true));
btnL.addEventListener('pointerup', () => setLeftFlip(false));
btnL.addEventListener('pointerleave', () => setLeftFlip(false));

btnR.addEventListener('pointerdown', () => setRightFlip(true));
btnR.addEventListener('pointerup', () => setRightFlip(false));
btnR.addEventListener('pointerleave', () => setRightFlip(false));

btnLaunch.addEventListener('pointerdown', () => { audio.unlock(); state.charging = true; });
window.addEventListener('pointerup', () => { if (state.charging) releasePlunger(); });

document.getElementById('btnNudge').addEventListener('click', nudgeTable);
document.getElementById('btnRestart').addEventListener('click', restartGame);
document.getElementById('btnPlayAgain').addEventListener('click', restartGame);

document.getElementById('btnSound').addEventListener('click', (e) => {
  audio.unlock();
  const on = audio.toggle();
  e.currentTarget.textContent = on ? '🔊 音效' : '🔇 静音';
  e.currentTarget.classList.toggle('active', on);
});

function cycleCamera() {
  state.camMode = (state.camMode + 1) % 3;
  const labels = ['经典街机视角', '动态追球视角', '低角电影视角'];
  showBanner(`🎥 ${labels[state.camMode]}`, 1200);
}
document.getElementById('btnCam').addEventListener('click', cycleCamera);

document.getElementById('btnTheme').addEventListener('click', (e) => {
  state.themeIdx = (state.themeIdx + 1) % THEME_KEYS.length;
  const th = THEMES[THEME_KEYS[state.themeIdx]];
  e.currentTarget.textContent = th.label;
  scene.background.setHex(th.bg);
  scene.fog.color.setHex(th.bg);
  boardMat.map.dispose();
  boardMat.map = createPlayfieldTexture(th);
  boardMat.needsUpdate = true;
  neonPrimaryMat.color.setHex(th.primary);
  neonSecondaryMat.color.setHex(th.secondary);
  neonAccentMat.color.setHex(th.accent);
  topPoint.color.setHex(th.primary);
  botPoint.color.setHex(th.secondary);
  leftFlipper.mat.emissive.setHex(th.secondary);
  rightFlipper.mat.emissive.setHex(th.secondary);
  bumpers[0].baseColor = th.primary;
  bumpers[1].baseColor = th.secondary;
  bumpers[2].baseColor = th.accent;
  bumpers[3].baseColor = th.bumperAlt;
});

// =========================================================================
// MAIN ANIMATION LOOP
// =========================================================================
let lastTime = performance.now();
let frames = 0;
let fpsAccum = 0;

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.035, (now - lastTime) / 1000);
  lastTime = now;

  frames++;
  fpsAccum += dt;
  if (fpsAccum >= 0.5) {
    document.getElementById('hudFps').textContent = `${Math.round(frames / fpsAccum)} FPS`;
    frames = 0;
    fpsAccum = 0;
  }

  if (state.charging) {
    state.chargePower = Math.min(1, state.chargePower + dt * 1.15);
    document.getElementById('powerFill').style.width = `${Math.round(state.chargePower * 100)}%`;
  }
  plungerMesh.position.z = 14.0 + state.chargePower * 1.6;

  if (state.nudgeCooldown > 0) state.nudgeCooldown = Math.max(0, state.nudgeCooldown - dt);
  if (state.ballSaveTimer > 0) state.ballSaveTimer = Math.max(0, state.ballSaveTimer - dt);
  for (const r of rollovers) if (r.cooldown > 0) r.cooldown = Math.max(0, r.cooldown - dt);

  if (!state.gameOver) {
    stepPhysics(dt);
  }

  // Sync visual meshes
  for (const f of flippers) {
    f.group.rotation.y = -f.angle;
  }
  for (const b of balls) {
    b.mesh.position.set(b.x, BALL_R, b.z);
  }

  // Animate bumpers & slingshots
  for (const bmp of bumpers) {
    bmp.flash = Math.max(0, bmp.flash - dt * 5.0);
    bmp.group.scale.setScalar(1 + bmp.flash * 0.16);
    bmp.ringMat.color.setHex(bmp.flash > 0.25 ? 0xffffff : bmp.baseColor);
  }
  for (const sl of slingshots) {
    sl.flash = Math.max(0, sl.flash - dt * 5.5);
    sl.mat.color.setHex(sl.flash > 0.2 ? 0xffffff : THEMES[THEME_KEYS[state.themeIdx]].secondary);
  }

  // Holographic spinner rotation & score ticks
  spinner.spinVel = Math.max(1.2, spinner.spinVel * Math.pow(0.28, dt));
  spinnerRing.rotation.y += spinner.spinVel * dt;
  if (spinner.spinVel > 4.5) {
    spinner.tickAccum += spinner.spinVel * dt;
    if (spinner.tickAccum > 2.2) {
      spinner.tickAccum = 0;
      addPoints(80, spinner.x, spinner.z);
      audio.playSpinner();
    }
  }

  // Blinking ball save indicator
  const saveOn = state.ballSaveTimer > 0 && Math.sin(now * 0.015) > -0.2;
  ballSaveMat.color.setHex(saveOn ? 0x34d399 : 0x0f172a);

  // Update sparks
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    p.vy -= 22 * dt;
    p.mesh.position.x += p.vx * dt;
    p.mesh.position.y = Math.max(0.1, p.mesh.position.y + p.vy * dt);
    p.mesh.position.z += p.vz * dt;
    p.mesh.scale.setScalar(Math.max(0.01, p.life / p.maxLife));
    if (p.life <= 0) {
      tableGroup.remove(p.mesh);
      particles.splice(i, 1);
    }
  }

  // Smooth Camera + Impact Shake
  const leadBall = balls[0];
  let tx = 0, ty = 29.0, tz = 21.5, lx = 0, lz = 1.4;
  if (state.camMode === 1 && leadBall) {
    tx = leadBall.x * 0.35;
    ty = 24.5;
    tz = 19.5 + leadBall.z * 0.28;
    lx = leadBall.x * 0.25;
    lz = leadBall.z * 0.35;
  } else if (state.camMode === 2) {
    tx = 0;
    ty = 17.5;
    tz = 25.5;
    lx = 0;
    lz = -2.0;
  }

  const sx = state.shake > 0 ? (Math.random() - 0.5) * state.shake : 0;
  const sz = state.shake > 0 ? (Math.random() - 0.5) * state.shake : 0;
  state.shake = Math.max(0, state.shake - dt * 2.5);

  camera.position.x = THREE.MathUtils.lerp(camera.position.x, tx, dt * 6) + sx;
  camera.position.y = THREE.MathUtils.lerp(camera.position.y, ty, dt * 6);
  camera.position.z = THREE.MathUtils.lerp(camera.position.z, tz, dt * 6) + sz;
  camera.lookAt(lx, 0, lz);

  // Update HUD
  document.getElementById('hudScore').textContent = state.score.toLocaleString().padStart(6, '0');
  document.getElementById('hudMult').textContent = `×${state.multiplier}`;
  document.getElementById('hudBalls').textContent = `${state.ballNum} / ${state.maxBalls}`;
  document.getElementById('hudLock').textContent = `${targets.filter((t) => t.lit).length} / 3`;
  if (balls.length > 1) {
    document.getElementById('hudStatus').textContent = `🔥 ${balls.length} 球狂欢中！`;
  } else if (state.ballSaveTimer > 0) {
    document.getElementById('hudStatus').textContent = `🛡️ 护球 ${Math.ceil(state.ballSaveTimer)}s`;
  } else if (balls[0] && !balls[0].inLane) {
    document.getElementById('hudStatus').textContent = '激战中 · A/D 控球';
  }

  composer.render();
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});

prepareBallInLane();
loadLeaderboard();
showBanner('🕹️ 长按 SPACE 蓄力发球！', 2200);
requestAnimationFrame(animate);
