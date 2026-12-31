import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { TERRAIN_VERT, TERRAIN_FRAG, SUN_VERT, SUN_FRAG } from './shaders.js';
import { GameAudio } from './audio.js';

const viewport = document.getElementById('viewport');
const reticleEl = document.getElementById('reticle');
const popupsEl = document.getElementById('floatingPopups');
const audio = new GameAudio();

const SECTOR_THEMES = [
  { name: 'CYBER', primary: 0x38bdf8, secondary: 0xf43f5e, sunTop: 0xfde047, sunBot: 0xec4899, fog: 0x070417 },
  { name: 'SOLARIS', primary: 0xfbbf24, secondary: 0xf97316, sunTop: 0xffffff, sunBot: 0xdc2626, fog: 0x160705 },
  { name: 'QUANTUM', primary: 0x2dd4bf, secondary: 0x8b5cf6, sunTop: 0x67e8f9, sunBot: 0x6366f1, fog: 0x04121b },
  { name: 'SINGULARITY', primary: 0xe879f9, secondary: 0x38bdf8, sunTop: 0xf5d0fe, sunBot: 0x7c3aed, fog: 0x0e041b },
];

// Renderer & Scene
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
viewport.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(SECTOR_THEMES[0].fog);
scene.fog = new THREE.FogExp2(SECTOR_THEMES[0].fog, 0.0052);

const camera = new THREE.PerspectiveCamera(64, window.innerWidth / window.innerHeight, 0.2, 420);
camera.position.set(0, 6.2, 13.5);
camera.lookAt(0, 3.6, -30);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.88, 0.48, 0.24);
composer.addPass(bloomPass);

scene.add(new THREE.AmbientLight(0x8ba4d6, 0.8));
const dirLight = new THREE.DirectionalLight(0x7dd3fc, 2.0);
dirLight.position.set(12, 24, 16);
scene.add(dirLight);
const rimLight = new THREE.PointLight(0xf43f5e, 60, 120);
rimLight.position.set(0, 14, -45);
scene.add(rimLight);

// =========================================================================
// ENVIRONMENT
// =========================================================================
const terrainUniforms = {
  uScroll: { value: 0 },
  uTime: { value: 0 },
  uPrimary: { value: new THREE.Color(SECTOR_THEMES[0].primary) },
  uSecondary: { value: new THREE.Color(SECTOR_THEMES[0].secondary) },
  uOverdrive: { value: 0 },
};

const terrainGeo = new THREE.PlaneGeometry(130, 300, 96, 110);
terrainGeo.rotateX(-Math.PI / 2);
const terrainMesh = new THREE.Mesh(
  terrainGeo,
  new THREE.ShaderMaterial({ vertexShader: TERRAIN_VERT, fragmentShader: TERRAIN_FRAG, uniforms: terrainUniforms })
);
terrainMesh.position.set(0, 0, -115);
scene.add(terrainMesh);

const sunUniforms = {
  uTime: { value: 0 },
  uTopColor: { value: new THREE.Color(SECTOR_THEMES[0].sunTop) },
  uBottomColor: { value: new THREE.Color(SECTOR_THEMES[0].sunBot) },
};
const sunMesh = new THREE.Mesh(
  new THREE.PlaneGeometry(96, 96),
  new THREE.ShaderMaterial({ vertexShader: SUN_VERT, fragmentShader: SUN_FRAG, uniforms: sunUniforms, transparent: true, depthWrite: false })
);
sunMesh.position.set(0, 36, -260);
scene.add(sunMesh);

const STAR_COUNT = 1200;
const starPositions = new Float32Array(STAR_COUNT * 6);
const starGeo = new THREE.BufferGeometry();
for (let i = 0; i < STAR_COUNT; i++) {
  const x = (Math.random() - 0.5) * 140;
  const y = 3 + Math.random() * 68;
  const z = -Math.random() * 260;
  const ix = i * 6;
  starPositions[ix] = x; starPositions[ix + 1] = y; starPositions[ix + 2] = z;
  starPositions[ix + 3] = x; starPositions[ix + 4] = y; starPositions[ix + 5] = z + 2.2;
}
starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
scene.add(new THREE.LineSegments(starGeo, new THREE.LineBasicMaterial({ color: 0xbbe8ff, transparent: true, opacity: 0.65 })));

// =========================================================================
// PLAYER STARFIGHTER + WINGMAN DRONES
// =========================================================================
const ship = new THREE.Group();
ship.position.set(0, 4.2, 0);
scene.add(ship);

const hullMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.72, roughness: 0.22 });
const trimMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, emissive: 0x0284c7, emissiveIntensity: 1.4, metalness: 0.4, roughness: 0.3 });
const cockpitMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x38bdf8, emissiveIntensity: 1.2, metalness: 0.9, roughness: 0.08 });

const nose = new THREE.Mesh(new THREE.ConeGeometry(0.58, 3.6, 6), hullMat);
nose.rotation.x = -Math.PI / 2;
nose.position.z = -0.65;
ship.add(nose);

const body = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.44, 1.8), hullMat);
body.position.set(0, 0, 0.7);
ship.add(body);

const wingShape = new THREE.Shape();
wingShape.moveTo(0.45, 0.9);
wingShape.lineTo(2.45, -0.85);
wingShape.lineTo(2.15, -1.25);
wingShape.lineTo(0.45, -0.65);
wingShape.closePath();

const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: 0.1, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03 });
wingGeo.rotateX(Math.PI / 2);
const rightWing = new THREE.Mesh(wingGeo, hullMat);
rightWing.position.set(0, 0.04, 0.25);
ship.add(rightWing);
const leftWing = rightWing.clone();
leftWing.scale.x = -1;
ship.add(leftWing);

[-1, 1].forEach((side) => {
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 1.8), trimMat);
  stripe.position.set(side * 1.15, 0.06, 0.3);
  stripe.rotation.y = side * 0.46;
  ship.add(stripe);

  const cannon = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 1.1, 8), trimMat);
  cannon.rotation.x = Math.PI / 2;
  cannon.position.set(side * 2.1, -0.05, 0.35);
  ship.add(cannon);

  const tailFin = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.65, 1.05), hullMat);
  tailFin.position.set(side * 0.56, 0.36, 0.98);
  tailFin.rotation.z = -side * 0.28;
  ship.add(tailFin);
});

const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.42, 16, 12), cockpitMat);
canopy.scale.set(0.85, 0.55, 2.0);
canopy.position.set(0, 0.26, -0.15);
ship.add(canopy);

const flameMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.92 });
const flameGeo = new THREE.ConeGeometry(0.24, 1.5, 10);
flameGeo.rotateX(Math.PI / 2);
const leftFlame = new THREE.Mesh(flameGeo, flameMat);
leftFlame.position.set(-0.36, 0, 2.1);
const rightFlame = leftFlame.clone();
rightFlame.position.x = 0.36;
ship.add(leftFlame, rightFlame);

const shieldMesh = new THREE.Mesh(
  new THREE.IcosahedronGeometry(2.65, 2),
  new THREE.MeshBasicMaterial({ color: 0x38bdf8, wireframe: true, transparent: true, opacity: 0.45 })
);
shieldMesh.visible = false;
ship.add(shieldMesh);

// Orbiting Autonomous Wingman Drones (unlocked at Weapon Lv.3!)
function makeWingman() {
  const g = new THREE.Group();
  const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.65, 0.06, 8, 20), new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
  g.add(core, halo);
  g.visible = false;
  scene.add(g);
  return { group: g, halo, fireCooldown: 0 };
}
const wingmen = [makeWingman(), makeWingman()];

// Wingtip energy trails
const TRAIL_LEN = 26;
function createTrail(colorHex) {
  const arr = new Float32Array(TRAIL_LEN * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.72 }));
  line.frustumCulled = false;
  scene.add(line);
  return { line, arr };
}
const leftTrail = createTrail(0x38bdf8);
const rightTrail = createTrail(0xf43f5e);

// =========================================================================
// GAME STATE & POOLS
// =========================================================================
const game = {
  phase: 'menu',
  mode: 'classic',
  score: 0,
  combo: 1,
  maxCombo: 1,
  comboTimer: 0,
  kills: 0,
  sector: 1,
  sectorTimer: 0,
  hull: 100,
  boost: 100,
  overdrive: 60,
  missiles: 4.0,
  maxMissiles: 4,
  weaponLevel: 1, // 1: Twin, 2: Quad, 3: Hyper Spread + 2 Autonomous Wingmen!
  rollTimer: 0,
  rollCooldown: 0,
  rollDir: 1,
  boosting: false,
  overdriving: false,
  invulnTimer: 0,
  fireCooldown: 0,
  autoFire: true,
  mouseSteer: false,
  scroll: 0,
  time: 0,
  shake: 0,
  shipX: 0,
  shipY: 4.2,
  velX: 0,
  velY: 0,
  powerups: { shield: 0, magnet: 0 },
  spawnTimers: { obstacle: 0, gate: 0, ring: 0, drone: 0, shard: 0, powerup: 0 },
  boss: null,
};

const bullets = [];
const homingMissiles = [];
const enemyBullets = [];
const obstacles = [];
const laserGates = [];
const rings = [];
const drones = [];
const shards = [];
const pickups = [];
const particles = [];

const bulletGeo = new THREE.BoxGeometry(0.18, 0.18, 2.3);
const bulletMat1 = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
const bulletMat2 = new THREE.MeshBasicMaterial({ color: 0x34d399 });
const bulletMat3 = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
const missileGeo = new THREE.ConeGeometry(0.28, 1.5, 6);
missileGeo.rotateX(-Math.PI / 2);
const missileMat = new THREE.MeshBasicMaterial({ color: 0xf97316 });

const enemyBulletGeo = new THREE.SphereGeometry(0.45, 10, 10);
const enemyBulletMat = new THREE.MeshBasicMaterial({ color: 0xf43f5e });
const reflectedBulletMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });

const crystalGeo = new THREE.OctahedronGeometry(1.5, 0);
const monolithGeo = new THREE.BoxGeometry(2.1, 8.5, 2.1);
const ringGeo = new THREE.TorusGeometry(2.9, 0.17, 12, 36);
const shardGeo = new THREE.OctahedronGeometry(0.62, 0);
const particleGeo = new THREE.BoxGeometry(0.32, 0.32, 0.32);

// =========================================================================
// INPUT HANDLING (WASD + MOUSE + BARREL ROLL + HOMING MISSILES)
// =========================================================================
const keys = {};
let mouseDown = false;
const mouseTarget = { x: 0, y: 4.2 };
let lastTapLeft = 0;
let lastTapRight = 0;

function triggerBarrelRoll(dir = 1) {
  if (game.phase !== 'playing' || game.rollCooldown > 0) return;
  game.rollTimer = 0.48;
  game.rollCooldown = 1.65;
  game.rollDir = dir;
  game.invulnTimer = Math.max(game.invulnTimer, 0.5);
  game.velX += dir * 24;
  audio.playBarrelRoll();
  spawnFloatingPopup(ship.position, '🔄 BARREL ROLL!', '#38bdf8');
}

function fireHomingSalvo() {
  if (game.phase !== 'playing' || game.missiles < 1) return;
  const count = Math.min(4, Math.floor(game.missiles));
  game.missiles = Math.max(0, game.missiles - count);

  // Gather candidate targets sorted by distance
  const targets = [];
  if (game.boss) {
    game.boss.nodes.filter((n) => n.alive).forEach((n) => targets.push({ type: 'bossNode', ref: n, getPos: () => n.mesh.getWorldPosition(new THREE.Vector3()) }));
    targets.push({ type: 'bossCore', ref: game.boss, getPos: () => game.boss.mesh.position.clone() });
  }
  drones.forEach((d) => targets.push({ type: 'drone', ref: d, getPos: () => d.mesh.position.clone() }));
  obstacles.filter((o) => o.mesh.position.z < -8).forEach((o) => targets.push({ type: 'obstacle', ref: o, getPos: () => o.mesh.position.clone() }));

  for (let i = 0; i < count; i++) {
    const mesh = new THREE.Mesh(missileGeo, missileMat);
    const side = i % 2 === 0 ? -1 : 1;
    mesh.position.set(ship.position.x + side * (1.2 + i * 0.4), ship.position.y + 0.35, ship.position.z - 0.8);
    scene.add(mesh);
    const vel = new THREE.Vector3(side * (9 + i * 2), 4 + Math.random() * 4, -65);
    const target = targets.length > 0 ? targets[i % targets.length] : null;
    homingMissiles.push({ mesh, vel, target, life: 2.8 });
  }
  audio.playMissile();
  spawnFloatingPopup(ship.position, `🎯 ${count}× HOMING SALVO!`, '#fb923c');
}

window.addEventListener('keydown', (e) => {
  if (!keys[e.code]) {
    const now = performance.now();
    if (e.code === 'KeyA' || e.code === 'ArrowLeft') {
      if (now - lastTapLeft < 240) triggerBarrelRoll(-1);
      lastTapLeft = now;
    } else if (e.code === 'KeyD' || e.code === 'ArrowRight') {
      if (now - lastTapRight < 240) triggerBarrelRoll(1);
      lastTapRight = now;
    } else if (e.code === 'KeyZ') {
      triggerBarrelRoll(-1);
    } else if (e.code === 'KeyX') {
      triggerBarrelRoll(1);
    } else if (e.code === 'KeyQ') {
      fireHomingSalvo();
    } else if (e.code === 'KeyP' && (game.phase === 'playing' || game.phase === 'paused')) {
      togglePause();
    }
  }
  keys[e.code] = true;
  if (e.code === 'Space' && game.phase === 'playing') e.preventDefault();
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });

renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
renderer.domElement.addEventListener('pointerdown', (e) => {
  audio.unlock();
  if (e.button === 2) {
    fireHomingSalvo();
  } else {
    mouseDown = true;
  }
});
window.addEventListener('pointerup', () => { mouseDown = false; });
renderer.domElement.addEventListener('pointermove', (e) => {
  const nx = (e.clientX / window.innerWidth) * 2 - 1;
  const ny = -((e.clientY / window.innerHeight) * 2 - 1);
  mouseTarget.x = THREE.MathUtils.clamp(nx * 13.5, -11.5, 11.5);
  mouseTarget.y = THREE.MathUtils.clamp(5.0 + ny * 5.2, 1.5, 9.2);
});

// =========================================================================
// FLOATING POPUPS, EXPLOSIONS & SPAWNERS
// =========================================================================
function spawnFloatingPopup(worldPos, text, color = '#facc15') {
  const v = worldPos.clone().project(camera);
  if (v.z > 1) return;
  const x = (v.x * 0.5 + 0.5) * window.innerWidth;
  const y = (-v.y * 0.5 + 0.5) * window.innerHeight;
  const el = document.createElement('div');
  el.className = 'float-pop';
  el.textContent = text;
  el.style.left = `${THREE.MathUtils.clamp(x, 80, window.innerWidth - 80)}px`;
  el.style.top = `${THREE.MathUtils.clamp(y, 80, window.innerHeight - 100)}px`;
  el.style.color = color;
  popupsEl.appendChild(el);
  setTimeout(() => el.remove(), 900);
}

function showBanner(text, duration = 2000) {
  const el = document.getElementById('eventBanner');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(showBanner._t);
  showBanner._t = setTimeout(() => el.classList.remove('show'), duration);
}

function addExplosion(pos, colorHex, count = 20, speed = 16) {
  const mat = new THREE.MeshBasicMaterial({ color: colorHex });
  for (let i = 0; i < count; i++) {
    const mesh = new THREE.Mesh(particleGeo, mat);
    mesh.position.copy(pos);
    const vel = new THREE.Vector3((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2)
      .normalize()
      .multiplyScalar(speed * (0.4 + Math.random() * 0.9));
    scene.add(mesh);
    particles.push({ mesh, vel, life: 0.42 + Math.random() * 0.42, maxLife: 0.85 });
  }
}

function firePlayerLaser() {
  const lv = game.weaponLevel;
  const mat = lv === 1 ? bulletMat1 : lv === 2 ? bulletMat2 : bulletMat3;
  const patterns =
    lv === 1
      ? [{ x: -1.85, vx: 0 }, { x: 1.85, vx: 0 }]
      : lv === 2
      ? [{ x: -2.1, vx: -1.8 }, { x: -0.75, vx: 0 }, { x: 0.75, vx: 0 }, { x: 2.1, vx: 1.8 }]
      : [{ x: -2.2, vx: -6.2 }, { x: -1.1, vx: -1.5 }, { x: 0, vx: 0 }, { x: 1.1, vx: 1.5 }, { x: 2.2, vx: 6.2 }];

  for (const o of patterns) {
    const mesh = new THREE.Mesh(bulletGeo, mat);
    mesh.position.set(ship.position.x + o.x, ship.position.y - 0.05, ship.position.z - 1.5);
    scene.add(mesh);
    bullets.push({ mesh, vx: o.vx, vy: 0, vz: -165, life: 1.6, dmg: 1 });
  }
  audio.playLaser(lv);
}

function spawnObstacle() {
  const isMonolith = Math.random() < 0.32;
  const theme = SECTOR_THEMES[(game.sector - 1) % SECTOR_THEMES.length];
  let mesh, radius, hp;
  if (isMonolith) {
    const mat = new THREE.MeshStandardMaterial({ color: 0x1e293b, emissive: theme.secondary, emissiveIntensity: 0.75, roughness: 0.2, metalness: 0.8 });
    mesh = new THREE.Mesh(monolithGeo, mat);
    mesh.position.set((Math.random() - 0.5) * 22, 4.25, -185);
    radius = 1.85;
    hp = 3;
  } else {
    const scale = 0.85 + Math.random() * 1.15;
    const mat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      emissive: Math.random() < 0.5 ? theme.secondary : theme.primary,
      emissiveIntensity: 0.9,
      flatShading: true,
    });
    mesh = new THREE.Mesh(crystalGeo, mat);
    mesh.scale.setScalar(scale);
    mesh.position.set((Math.random() - 0.5) * 23, 1.8 + Math.random() * 7.2, -185);
    radius = 1.45 * scale;
    hp = Math.ceil(scale * 1.5);
  }
  scene.add(mesh);
  obstacles.push({ mesh, radius, hp, isMonolith, nearMissed: false, spinX: (Math.random() - 0.5) * 2.4, spinY: (Math.random() - 0.5) * 2.4 });
}

function spawnLaserGate() {
  const isHorizontal = Math.random() < 0.65;
  const group = new THREE.Group();
  const beamMat = new THREE.MeshBasicMaterial({ color: 0xf43f5e });
  let beamY = 0;
  let beamX = 0;

  if (isHorizontal) {
    beamY = Math.random() < 0.5 ? 3.2 : 6.8;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 26, 8), beamMat);
    beam.rotation.z = Math.PI / 2;
    beam.position.y = beamY;
    group.add(beam);
  } else {
    beamX = (Math.random() - 0.5) * 14;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 12, 8), beamMat);
    beam.position.set(beamX, 5.5, 0);
    group.add(beam);
  }
  group.position.z = -185;
  scene.add(group);
  laserGates.push({ mesh: group, isHorizontal, beamX, beamY, cleared: false });
}

function spawnRing() {
  const mesh = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
  mesh.position.set((Math.random() - 0.5) * 16, 2.8 + Math.random() * 5.2, -185);
  scene.add(mesh);
  rings.push({ mesh, passed: false });
}

function spawnDrone() {
  const group = new THREE.Group();
  const core = new THREE.Mesh(
    new THREE.OctahedronGeometry(1.05, 0),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, emissive: 0xf43f5e, emissiveIntensity: 1.5, metalness: 0.8, roughness: 0.2 })
  );
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.55, 0.1, 8, 24), new THREE.MeshBasicMaterial({ color: 0xfb923c }));
  group.add(core, ring);
  group.position.set((Math.random() - 0.5) * 20, 3.0 + Math.random() * 5.5, -170);
  scene.add(group);
  drones.push({ mesh: group, ring, hp: 3 + game.sector, fireTimer: 1.0 + Math.random() * 0.8, phase: Math.random() * Math.PI * 2, targetZ: -44 - Math.random() * 24 });
}

function spawnShard(pos = null) {
  const mesh = new THREE.Mesh(shardGeo, new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
  if (pos) mesh.position.copy(pos);
  else mesh.position.set((Math.random() - 0.5) * 19, 2.2 + Math.random() * 6.5, -180);
  scene.add(mesh);
  shards.push({ mesh });
}

function spawnPowerup(pos = null) {
  const types = [
    { kind: 'weapon', color: 0xfacc15 },
    { kind: 'shield', color: 0x38bdf8 },
    { kind: 'magnet', color: 0xc084fc },
    { kind: 'missile', color: 0xf97316 },
  ];
  const pick = types[Math.floor(Math.random() * types.length)];
  const group = new THREE.Group();
  group.add(
    new THREE.Mesh(new THREE.IcosahedronGeometry(0.95, 0), new THREE.MeshBasicMaterial({ color: pick.color, wireframe: true })),
    new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), new THREE.MeshBasicMaterial({ color: 0xffffff }))
  );
  if (pos) group.position.copy(pos);
  else group.position.set((Math.random() - 0.5) * 17, 2.8 + Math.random() * 5.2, -175);
  scene.add(group);
  pickups.push({ mesh: group, kind: pick.kind, color: pick.color });
}

function spawnBoss() {
  if (game.boss) return;
  const group = new THREE.Group();

  const coreMat = new THREE.MeshStandardMaterial({ color: 0x1e1b4b, emissive: 0xf43f5e, emissiveIntensity: 1.8, metalness: 0.85, roughness: 0.15 });
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(3.3, 1), coreMat);
  const outerRing = new THREE.Mesh(new THREE.TorusGeometry(5.8, 0.32, 14, 48), new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
  const innerRing = new THREE.Mesh(new THREE.TorusGeometry(4.4, 0.22, 12, 36), new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
  innerRing.rotation.x = Math.PI / 2;
  group.add(core, outerRing, innerRing);

  // Two destructible Shield Generator Nodes on the outer ring
  const nodes = [];
  [-1, 1].forEach((side) => {
    const nodeMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(1.45, 0),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0ea5e9, emissiveIntensity: 1.6 })
    );
    nodeMesh.position.set(side * 5.8, 0, 0);
    outerRing.add(nodeMesh);
    nodes.push({ mesh: nodeMesh, hp: 14 + game.sector * 6, alive: true });
  });

  group.position.set(0, 6.2, -165);
  scene.add(group);

  const maxHp = 58 + game.sector * 30;
  game.boss = { mesh: group, core, outerRing, innerRing, nodes, hp: maxHp, maxHp, fireTimer: 1.3, phase: 0 };

  document.getElementById('bossTitle').textContent = `⚠️ SECTOR 0${game.sector} · 摧毁两侧护盾节点暴露弱点核心`;
  document.getElementById('bossBar').classList.add('show');
  updateBossBar();
  audio.playBossAlarm();
  showBanner(`⚠️ ORBITAL DREADNOUGHT DETECTED`, 2300);
}

function updateBossBar() {
  if (!game.boss) return;
  const pct = Math.max(0, Math.round((game.boss.hp / game.boss.maxHp) * 100));
  document.getElementById('bossFill').style.width = `${pct}%`;
  document.getElementById('bossHpText').textContent = `${pct}%`;
}

function applySectorTheme(sectorNum) {
  const theme = SECTOR_THEMES[(sectorNum - 1) % SECTOR_THEMES.length];
  terrainUniforms.uPrimary.value.setHex(theme.primary);
  terrainUniforms.uSecondary.value.setHex(theme.secondary);
  sunUniforms.uTopColor.value.setHex(theme.sunTop);
  sunUniforms.uBottomColor.value.setHex(theme.sunBot);
  scene.background.setHex(theme.fog);
  scene.fog.color.setHex(theme.fog);
  document.getElementById('hudSector').textContent = `0${sectorNum} · ${theme.name}`;
}

function damagePlayer(amount) {
  if (game.invulnTimer > 0) return;
  if (game.powerups.shield > 0) {
    game.powerups.shield = 0;
    game.invulnTimer = 1.0;
    game.shake = 0.55;
    addExplosion(ship.position, 0x38bdf8, 24, 15);
    audio.playDamage();
    spawnFloatingPopup(ship.position, '🛡️ SHIELD ABSORBED!', '#38bdf8');
    return;
  }
  game.hull = Math.max(0, game.hull - amount);
  game.combo = 1;
  game.invulnTimer = 0.85;
  game.shake = 0.8;
  audio.playDamage();
  const flash = document.getElementById('damageFlash');
  flash.style.opacity = '1';
  setTimeout(() => (flash.style.opacity = '0'), 180);
  if (game.hull <= 0) endGame();
}

function addScore(points) {
  game.score += Math.round(points * game.combo);
}

function bumpCombo() {
  game.combo = Math.min(8, game.combo + 1);
  game.maxCombo = Math.max(game.maxCombo, game.combo);
  game.comboTimer = 7.0;
}

// =========================================================================
// LIFECYCLE
// =========================================================================
function clearEntities() {
  [bullets, homingMissiles, enemyBullets, obstacles, laserGates, rings, drones, shards, pickups, particles].forEach((pool) => {
    for (const item of pool) scene.remove(item.mesh);
    pool.length = 0;
  });
  if (game.boss) {
    scene.remove(game.boss.mesh);
    game.boss = null;
  }
  document.getElementById('bossBar').classList.remove('show');
}

function startGame() {
  audio.unlock();
  clearEntities();

  game.phase = 'playing';
  game.score = 0;
  game.combo = 1;
  game.maxCombo = 1;
  game.comboTimer = 0;
  game.kills = 0;
  game.sector = 1;
  game.sectorTimer = 0;
  game.hull = 100;
  game.boost = 100;
  game.overdrive = 65;
  game.missiles = 4.0;
  game.weaponLevel = game.mode === 'boss' ? 3 : 1;
  game.rollTimer = 0;
  game.rollCooldown = 0;
  game.invulnTimer = 1.0;
  game.shipX = 0;
  game.shipY = 4.2;
  game.velX = 0;
  game.velY = 0;
  game.powerups = { shield: 5.0, magnet: 0 };
  game.spawnTimers = { obstacle: 0.45, gate: 5.0, ring: 1.1, drone: 4.0, shard: 0.9, powerup: 6.5 };

  applySectorTheme(1);
  document.getElementById('menuOverlay').classList.remove('show');
  document.getElementById('gameOverBox').classList.remove('show');
  document.getElementById('submitMsg').textContent = '';

  const modeLabel =
    game.mode === 'boss' ? '👾 BOSS RUSH · LV.3 FULL ARSENAL' : game.mode === 'endless' ? '⚡ ENDLESS HYPER-SPEED' : '🚀 SECTOR 01 · CYBER';
  showBanner(modeLabel, 1800);

  if (game.mode === 'boss') {
    setTimeout(() => { if (game.phase === 'playing') spawnBoss(); }, 2000);
  }
}

function endGame() {
  game.phase = 'gameover';
  reticleEl.style.opacity = '0';
  addExplosion(ship.position, 0xf43f5e, 48, 22);
  audio.playExplosion(true);

  document.getElementById('goScore').textContent = game.score.toLocaleString();
  document.getElementById('goSector').textContent = `0${game.sector}`;
  document.getElementById('goCombo').textContent = `×${game.maxCombo}`;
  document.getElementById('goKills').textContent = `${game.kills}`;
  document.getElementById('gameOverBox').classList.add('show');
  document.getElementById('btnStartGame').textContent = '↺ 再次出击 · PLAY AGAIN';
  document.getElementById('menuOverlay').classList.add('show');
  loadLeaderboard();
}

function togglePause() {
  if (game.phase === 'playing') {
    game.phase = 'paused';
    document.getElementById('btnPause').textContent = '▶️';
    showBanner('⏸️ PAUSED', 999999);
  } else if (game.phase === 'paused') {
    game.phase = 'playing';
    document.getElementById('btnPause').textContent = '⏸️';
    document.getElementById('eventBanner').classList.remove('show');
  }
}

async function loadLeaderboard() {
  const listEl = document.getElementById('leaderboardList');
  try {
    const res = await fetch('api/leaderboard');
    if (!res.ok) return;
    const { scores } = await res.json();
    listEl.innerHTML = scores
      .slice(0, 8)
      .map(
        (s, idx) => `
        <div class="lb-row">
          <span class="rank">#${idx + 1}</span>
          <span class="pilot">${s.pilot}</span>
          <span class="sc">${Number(s.score).toLocaleString()}</span>
          <span class="md">${s.mode}</span>
        </div>`
      )
      .join('');
  } catch {
    listEl.innerHTML = '<div style="font-size:12px;color:#64748b">排行榜离线</div>';
  }
}

document.getElementById('btnSubmitScore').addEventListener('click', async () => {
  const pilot = (document.getElementById('pilotInput').value || 'PILOT-01').trim();
  const msgEl = document.getElementById('submitMsg');
  try {
    const res = await fetch('api/leaderboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pilot, mode: game.mode, score: game.score, sector: game.sector, max_combo: game.maxCombo, kills: game.kills }),
    });
    if (res.ok) {
      const data = await res.json();
      msgEl.textContent = `🏆 战绩已记录！当前排名第 #${data.rank} 名`;
      loadLeaderboard();
    }
  } catch {
    msgEl.textContent = '❌ 上传失败';
  }
});

document.querySelectorAll('.mode-card').forEach((card) => {
  card.addEventListener('click', () => {
    document.querySelectorAll('.mode-card').forEach((c) => c.classList.remove('active'));
    card.classList.add('active');
    game.mode = card.dataset.gmode;
  });
});
document.getElementById('btnStartGame').addEventListener('click', startGame);
document.getElementById('btnAutoFire').addEventListener('click', (e) => {
  game.autoFire = !game.autoFire;
  e.currentTarget.classList.toggle('active', game.autoFire);
});
document.getElementById('btnMouseSteer').addEventListener('click', (e) => {
  game.mouseSteer = !game.mouseSteer;
  e.currentTarget.classList.toggle('active', game.mouseSteer);
});
document.getElementById('btnSound').addEventListener('click', (e) => {
  audio.unlock();
  const on = audio.toggle();
  e.currentTarget.textContent = on ? '🔊 音效' : '🔇 静音';
  e.currentTarget.classList.toggle('active', on);
});
document.getElementById('btnPause').addEventListener('click', togglePause);

// =========================================================================
// MAIN UPDATE LOOP
// =========================================================================
function updateTrails(dt, worldSpeed) {
  const updateOne = (trail, localOffset) => {
    const arr = trail.arr;
    for (let i = TRAIL_LEN - 1; i > 0; i--) {
      arr[i * 3] = arr[(i - 1) * 3];
      arr[i * 3 + 1] = arr[(i - 1) * 3 + 1];
      arr[i * 3 + 2] = arr[(i - 1) * 3 + 2] + worldSpeed * dt * 0.55;
    }
    const worldTip = localOffset.clone().applyMatrix4(ship.matrixWorld);
    arr[0] = worldTip.x; arr[1] = worldTip.y; arr[2] = worldTip.z;
    trail.line.geometry.attributes.position.needsUpdate = true;
  };
  updateOne(leftTrail, new THREE.Vector3(-2.15, 0, 0.95));
  updateOne(rightTrail, new THREE.Vector3(2.15, 0, 0.95));
}

function updateHUD() {
  document.getElementById('hudScore').textContent = String(game.score).padStart(6, '0');
  document.getElementById('hudCombo').textContent = `×${game.combo}`;
  document.getElementById('hudWeapon').textContent = game.weaponLevel >= 3 ? 'LV.3 MAX' : `LV.${game.weaponLevel}`;
  document.getElementById('valHull').textContent = `${Math.round(game.hull)}%`;
  document.getElementById('barHull').style.width = `${game.hull}%`;
  document.getElementById('valBoost').textContent = `${Math.round(game.boost)}%`;
  document.getElementById('barBoost').style.width = `${game.boost}%`;
  document.getElementById('valMissile').textContent = `${Math.floor(game.missiles)} / ${game.maxMissiles}`;
  document.getElementById('barMissile').style.width = `${(game.missiles / game.maxMissiles) * 100}%`;
  document.getElementById('valOverdrive').textContent = `${Math.round(game.overdrive)}%`;
  document.getElementById('barOverdrive').style.width = `${game.overdrive}%`;

  document.getElementById('pwShield').classList.toggle('active', game.powerups.shield > 0);
  document.getElementById('pwMagnet').classList.toggle('active', game.powerups.magnet > 0);
  document.getElementById('pwRoll').classList.toggle('active', game.rollCooldown <= 0);
}

function hitBossCore(dmg, hitPos) {
  if (!game.boss) return;
  const nodesAlive = game.boss.nodes.filter((n) => n.alive).length;
  const effectiveDmg = nodesAlive === 0 ? dmg * 2.0 : dmg * 0.65;
  game.boss.hp -= effectiveDmg;
  addScore(nodesAlive === 0 ? 75 : 30);
  addExplosion(hitPos, nodesAlive === 0 ? 0xfacc15 : 0x38bdf8, 5, 11);
  updateBossBar();

  if (game.boss.hp <= 0) {
    game.kills += 6;
    addScore(3500);
    game.hull = Math.min(100, game.hull + 40);
    game.overdrive = 100;
    game.missiles = game.maxMissiles;
    game.shake = 1.35;
    addExplosion(game.boss.mesh.position, 0xf43f5e, 64, 28);
    addExplosion(game.boss.mesh.position, 0x38bdf8, 44, 22);
    audio.playExplosion(true);
    scene.remove(game.boss.mesh);
    game.boss = null;
    document.getElementById('bossBar').classList.remove('show');
    game.sector++;
    applySectorTheme(game.sector);
    showBanner(`🏆 BOSS DESTROYED! SECTOR 0${game.sector}`, 2600);
  }
}

let lastTime = performance.now();
let frames = 0;
let fpsAccum = 0;

function animate(now) {
  requestAnimationFrame(animate);
  const rawDt = Math.min(0.045, (now - lastTime) / 1000);
  lastTime = now;

  frames++;
  fpsAccum += rawDt;
  if (fpsAccum >= 0.5) {
    document.getElementById('hudFps').textContent = `${Math.round(frames / fpsAccum)} FPS`;
    frames = 0;
    fpsAccum = 0;
  }

  if (game.phase === 'paused') {
    composer.render();
    return;
  }

  game.time += rawDt;
  sunUniforms.uTime.value = game.time;
  terrainUniforms.uTime.value = game.time;

  if (game.phase !== 'playing') {
    reticleEl.style.opacity = '0';
    wingmen.forEach((w) => (w.group.visible = false));
    const idleSpeed = 48;
    game.scroll += idleSpeed * rawDt;
    terrainUniforms.uScroll.value = game.scroll;
    ship.visible = game.phase === 'menu';
    ship.position.set(Math.sin(game.time * 1.1) * 4.2, 4.3 + Math.cos(game.time * 1.7) * 0.65, 0);
    ship.rotation.z = -Math.cos(game.time * 1.1) * 0.32;
    ship.rotation.x = Math.sin(game.time * 1.7) * 0.08;
    ship.updateMatrixWorld();
    updateTrails(rawDt, idleSpeed);
    updateWarpStars(rawDt, idleSpeed, false);
    updateParticles(rawDt);
    composer.render();
    return;
  }

  ship.visible = true;
  reticleEl.style.opacity = '1';

  const wantOverdrive = (keys.ShiftLeft || keys.ShiftRight || keys.KeyE) && game.overdrive > 2;
  game.overdriving = wantOverdrive;
  game.overdrive = wantOverdrive ? Math.max(0, game.overdrive - rawDt * 26) : Math.min(100, game.overdrive + rawDt * 4.8);
  document.getElementById('overdriveVignette').style.opacity = game.overdriving ? '1' : '0';
  terrainUniforms.uOverdrive.value = THREE.MathUtils.lerp(terrainUniforms.uOverdrive.value, game.overdriving ? 1 : 0, rawDt * 8);

  const worldDt = rawDt * (game.overdriving ? 0.42 : 1.0);
  const wantBoost = keys.Space && game.boost > 2;
  game.boosting = wantBoost;
  game.boost = wantBoost ? Math.max(0, game.boost - rawDt * 32) : Math.min(100, game.boost + rawDt * 15);
  game.missiles = Math.min(game.maxMissiles, game.missiles + rawDt * 0.32);

  const baseSpeed = (game.mode === 'endless' ? 88 : 66) + game.sector * 8;
  const worldSpeed = baseSpeed * (game.boosting ? 1.65 : 1.0);
  game.scroll += worldSpeed * worldDt;
  terrainUniforms.uScroll.value = game.scroll;

  game.score += Math.round(worldSpeed * worldDt * 0.55 * game.combo);
  audio.tickMusic(rawDt, worldSpeed / 70, game.overdriving, game.boosting);

  if (game.combo > 1) {
    game.comboTimer -= rawDt;
    if (game.comboTimer <= 0) game.combo = 1;
  }
  for (const k of ['shield', 'magnet']) {
    if (game.powerups[k] > 0) game.powerups[k] = Math.max(0, game.powerups[k] - rawDt);
  }
  if (game.invulnTimer > 0) game.invulnTimer -= rawDt;
  if (game.rollCooldown > 0) game.rollCooldown = Math.max(0, game.rollCooldown - rawDt);

  shieldMesh.visible = game.powerups.shield > 0 || game.rollTimer > 0;
  shieldMesh.rotation.y += rawDt * (game.rollTimer > 0 ? 8.0 : 1.8);

  // Movement
  let ix = 0, iy = 0;
  if (keys.KeyA || keys.ArrowLeft) ix -= 1;
  if (keys.KeyD || keys.ArrowRight) ix += 1;
  if (keys.KeyW || keys.ArrowUp) iy += 1;
  if (keys.KeyS || keys.ArrowDown) iy -= 1;

  if (game.mouseSteer && ix === 0 && iy === 0) {
    game.velX = (mouseTarget.x - game.shipX) * 7.8;
    game.velY = (mouseTarget.y - game.shipY) * 7.8;
  } else {
    game.velX = THREE.MathUtils.lerp(game.velX, ix * 25, Math.min(1, rawDt * 13));
    game.velY = THREE.MathUtils.lerp(game.velY, iy * 19, Math.min(1, rawDt * 13));
  }
  game.shipX = THREE.MathUtils.clamp(game.shipX + game.velX * rawDt, -11.5, 11.5);
  game.shipY = THREE.MathUtils.clamp(game.shipY + game.velY * rawDt, 1.5, 9.2);
  ship.position.set(game.shipX, game.shipY, 0);

  if (game.rollTimer > 0) {
    game.rollTimer = Math.max(0, game.rollTimer - rawDt);
    const prog = 1 - game.rollTimer / 0.48;
    ship.rotation.z = -game.rollDir * prog * Math.PI * 2;
  } else {
    ship.rotation.z = THREE.MathUtils.lerp(ship.rotation.z, -game.velX * 0.028, rawDt * 11);
  }
  ship.rotation.x = THREE.MathUtils.lerp(ship.rotation.x, game.velY * 0.02, rawDt * 11);
  ship.updateMatrixWorld();

  // Autonomous Wingman Drones (Weapon Lv.3)
  wingmen.forEach((w, idx) => {
    const active = game.weaponLevel >= 3;
    w.group.visible = active;
    if (!active) return;
    const side = idx === 0 ? -1 : 1;
    const tx = ship.position.x + side * 3.4;
    const ty = ship.position.y + 0.7 + Math.sin(game.time * 4 + idx * 3) * 0.45;
    w.group.position.lerp(new THREE.Vector3(tx, ty, -0.4), rawDt * 10);
    w.halo.rotation.z += rawDt * 5;
    w.fireCooldown -= rawDt;
    if (w.fireCooldown <= 0) {
      // Auto-aim at nearest drone or boss
      let aimPos = null;
      if (game.boss) aimPos = game.boss.mesh.position;
      else if (drones.length > 0) aimPos = drones[0].mesh.position;
      if (aimPos) {
        w.fireCooldown = 0.42;
        const dir = aimPos.clone().sub(w.group.position).normalize();
        const mesh = new THREE.Mesh(bulletGeo, bulletMat3);
        mesh.position.copy(w.group.position);
        scene.add(mesh);
        bullets.push({ mesh, vx: dir.x * 165, vy: dir.y * 165, vz: dir.z * 165, life: 1.4, dmg: 1 });
      }
    }
  });

  // Project live aiming reticle 45 units ahead of ship
  const aimPoint = new THREE.Vector3(ship.position.x, ship.position.y, -48).project(camera);
  reticleEl.style.left = `${(aimPoint.x * 0.5 + 0.5) * window.innerWidth}px`;
  reticleEl.style.top = `${(-aimPoint.y * 0.5 + 0.5) * window.innerHeight}px`;
  const hasLock =
    (game.boss && Math.abs(game.boss.mesh.position.x - ship.position.x) < 5.5) ||
    drones.some((d) => Math.abs(d.mesh.position.x - ship.position.x) < 3.2) ||
    obstacles.some((o) => o.mesh.position.z < -8 && Math.abs(o.mesh.position.x - ship.position.x) < 2.8);
  reticleEl.classList.toggle('locked', hasLock);

  const fScale = (game.boosting ? 2.2 : 1.0) + Math.sin(game.time * 48) * 0.16;
  leftFlame.scale.set(1, 1, fScale);
  rightFlame.scale.set(1, 1, fScale);
  flameMat.color.setHex(game.boosting ? 0xfacc15 : 0x38bdf8);

  const targetFov = game.boosting ? 80 : game.overdriving ? 58 : 64;
  camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, rawDt * 7);
  camera.updateProjectionMatrix();

  const sx = game.shake > 0 ? (Math.random() - 0.5) * game.shake * 1.4 : 0;
  const sy = game.shake > 0 ? (Math.random() - 0.5) * game.shake * 1.4 : 0;
  game.shake = Math.max(0, game.shake - rawDt * 2.4);
  camera.position.x = THREE.MathUtils.lerp(camera.position.x, game.shipX * 0.48, rawDt * 7) + sx;
  camera.position.y = THREE.MathUtils.lerp(camera.position.y, game.shipY * 0.52 + 3.4, rawDt * 7) + sy;
  camera.lookAt(game.shipX * 0.3, game.shipY * 0.55 + 0.5, -38);

  // Player Firing
  game.fireCooldown -= rawDt;
  if ((game.autoFire || mouseDown || keys.KeyF || keys.KeyJ) && game.fireCooldown <= 0) {
    firePlayerLaser();
    game.fireCooldown = game.weaponLevel >= 2 ? 0.13 : 0.16;
  }

  // Sector & Boss timer
  if (!game.boss) {
    game.sectorTimer += worldDt;
    const bossInterval = game.mode === 'boss' ? 4.0 : game.mode === 'endless' ? 60.0 : 32.0;
    if (game.sectorTimer >= bossInterval) {
      game.sectorTimer = 0;
      spawnBoss();
    }
  }

  // Spawners
  const density = game.mode === 'endless' ? 1.35 : 1.0 + (game.sector - 1) * 0.16;
  game.spawnTimers.obstacle -= worldDt * density;
  if (game.spawnTimers.obstacle <= 0 && !game.boss) {
    spawnObstacle();
    game.spawnTimers.obstacle = 0.54 + Math.random() * 0.4;
  }
  game.spawnTimers.gate -= worldDt * density;
  if (game.spawnTimers.gate <= 0 && !game.boss) {
    spawnLaserGate();
    game.spawnTimers.gate = 5.5 + Math.random() * 2.5;
  }
  game.spawnTimers.ring -= worldDt;
  if (game.spawnTimers.ring <= 0) {
    spawnRing();
    game.spawnTimers.ring = game.mode === 'endless' ? 2.1 : 3.0;
  }
  game.spawnTimers.drone -= worldDt * density;
  if (game.spawnTimers.drone <= 0 && !game.boss && drones.length < 3) {
    spawnDrone();
    game.spawnTimers.drone = 4.5 + Math.random() * 2.4;
  }
  game.spawnTimers.shard -= worldDt;
  if (game.spawnTimers.shard <= 0) {
    spawnShard();
    game.spawnTimers.shard = 1.45;
  }
  game.spawnTimers.powerup -= worldDt;
  if (game.spawnTimers.powerup <= 0) {
    spawnPowerup();
    game.spawnTimers.powerup = 9.5;
  }

  // Update Player Bullets
  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    b.life -= rawDt;
    b.mesh.position.x += b.vx * rawDt;
    b.mesh.position.y += (b.vy || 0) * rawDt;
    b.mesh.position.z += b.vz * rawDt;
    if (b.life <= 0 || b.mesh.position.z < -200) {
      scene.remove(b.mesh);
      bullets.splice(i, 1);
    }
  }

  // Update Homing Missiles
  for (let i = homingMissiles.length - 1; i >= 0; i--) {
    const m = homingMissiles[i];
    m.life -= rawDt;
    if (m.target) {
      const tp = m.target.getPos();
      const desired = tp.sub(m.mesh.position).normalize().multiplyScalar(118);
      m.vel.lerp(desired, rawDt * 7.5);
    }
    m.mesh.position.addScaledVector(m.vel, rawDt);
    m.mesh.lookAt(m.mesh.position.clone().add(m.vel));
    if (Math.random() < 0.7) addExplosion(m.mesh.position, 0xfb923c, 1, 2);

    let hit = false;
    // Check drones
    for (let j = drones.length - 1; j >= 0; j--) {
      if (m.mesh.position.distanceTo(drones[j].mesh.position) < 2.8) {
        drones[j].hp -= 4;
        hit = true;
        if (drones[j].hp <= 0) {
          game.kills++;
          bumpCombo();
          addScore(520);
          addExplosion(drones[j].mesh.position, 0xf43f5e, 28, 20);
          audio.playExplosion(false);
          spawnFloatingPopup(drones[j].mesh.position, '🎯 MISSILE KILL!', '#fb923c');
          if (Math.random() < 0.5) spawnPowerup(drones[j].mesh.position);
          scene.remove(drones[j].mesh);
          drones.splice(j, 1);
        }
        break;
      }
    }
    // Check obstacles
    if (!hit) {
      for (let j = obstacles.length - 1; j >= 0; j--) {
        if (m.mesh.position.distanceTo(obstacles[j].mesh.position) < obstacles[j].radius + 1.8) {
          hit = true;
          game.kills++;
          addScore(220);
          addExplosion(obstacles[j].mesh.position, 0xf97316, 22, 18);
          audio.playExplosion(false);
          scene.remove(obstacles[j].mesh);
          obstacles.splice(j, 1);
          break;
        }
      }
    }
    // Check Boss
    if (!hit && game.boss) {
      for (const node of game.boss.nodes) {
        if (node.alive && m.mesh.position.distanceTo(node.mesh.getWorldPosition(new THREE.Vector3())) < 2.8) {
          hit = true;
          node.hp -= 5;
          addExplosion(m.mesh.position, 0x38bdf8, 14, 15);
          if (node.hp <= 0) {
            node.alive = false;
            node.mesh.visible = false;
            addScore(1000);
            audio.playExplosion(true);
            spawnFloatingPopup(game.boss.mesh.position, '💥 SHIELD NODE DESTROYED!', '#facc15');
          }
          break;
        }
      }
      if (!hit && m.mesh.position.distanceTo(game.boss.mesh.position) < 4.6) {
        hit = true;
        hitBossCore(4.5, m.mesh.position);
      }
    }

    if (hit || m.life <= 0 || m.mesh.position.z < -210) {
      if (hit) audio.playExplosion(false);
      scene.remove(m.mesh);
      homingMissiles.splice(i, 1);
    }
  }

  // Update Obstacles + Near-Miss Detection
  for (let i = obstacles.length - 1; i >= 0; i--) {
    const o = obstacles[i];
    o.mesh.position.z += worldSpeed * worldDt;
    if (!o.isMonolith) {
      o.mesh.rotation.x += o.spinX * worldDt;
      o.mesh.rotation.y += o.spinY * worldDt;
    }

    let destroyed = false;
    for (let j = bullets.length - 1; j >= 0; j--) {
      const b = bullets[j];
      const hitDist = o.isMonolith
        ? Math.abs(b.mesh.position.x - o.mesh.position.x) < 1.5 && Math.abs(b.mesh.position.z - o.mesh.position.z) < 2.2
        : b.mesh.position.distanceTo(o.mesh.position) < o.radius + 0.9;
      if (hitDist) {
        scene.remove(b.mesh);
        bullets.splice(j, 1);
        o.hp -= b.dmg;
        addExplosion(b.mesh.position, 0x38bdf8, 5, 8);
        if (o.hp <= 0) {
          destroyed = true;
          game.kills++;
          addScore(180);
          addExplosion(o.mesh.position, 0xf43f5e, 18, 16);
          audio.playExplosion(false);
          if (Math.random() < 0.35) spawnShard(o.mesh.position);
          break;
        }
      }
    }
    if (destroyed) {
      scene.remove(o.mesh);
      obstacles.splice(i, 1);
      continue;
    }

    const collide = o.isMonolith
      ? Math.abs(ship.position.x - o.mesh.position.x) < 2.0 && Math.abs(ship.position.z - o.mesh.position.z) < 2.1
      : ship.position.distanceTo(o.mesh.position) < o.radius + 1.05;
    if (collide) {
      if (game.boosting && game.powerups.shield > 0) {
        addExplosion(o.mesh.position, 0x38bdf8, 20, 18);
        audio.playExplosion(false);
        addScore(250);
      } else {
        damagePlayer(22);
      }
      scene.remove(o.mesh);
      obstacles.splice(i, 1);
      continue;
    }

    // Near-Miss adrenaline reward!
    if (!o.nearMissed && o.mesh.position.z > -1.5 && o.mesh.position.z < 2.5) {
      const d = o.isMonolith ? Math.abs(ship.position.x - o.mesh.position.x) : ship.position.distanceTo(o.mesh.position);
      if (d < o.radius + 3.1) {
        o.nearMissed = true;
        addScore(150);
        game.boost = Math.min(100, game.boost + 14);
        game.missiles = Math.min(game.maxMissiles, game.missiles + 0.5);
        game.comboTimer = Math.max(game.comboTimer, 4.5);
        audio.playNearMiss();
        spawnFloatingPopup(ship.position, '⚡ NEAR MISS +150', '#38bdf8');
      }
    }

    if (o.mesh.position.z > 18) {
      scene.remove(o.mesh);
      obstacles.splice(i, 1);
    }
  }

  // Update Neon Laser Gates
  for (let i = laserGates.length - 1; i >= 0; i--) {
    const g = laserGates[i];
    g.mesh.position.z += worldSpeed * worldDt;
    if (!g.cleared && Math.abs(g.mesh.position.z - ship.position.z) < 1.3) {
      const hit = g.isHorizontal ? Math.abs(ship.position.y - g.beamY) < 1.15 : Math.abs(ship.position.x - g.beamX) < 1.35;
      if (hit) {
        g.cleared = true;
        damagePlayer(20);
      } else {
        g.cleared = true;
        addScore(200);
        game.boost = Math.min(100, game.boost + 12);
        audio.playNearMiss();
        spawnFloatingPopup(ship.position, '⚡ LASER DODGE +200', '#34d399');
      }
    }
    if (g.mesh.position.z > 18) {
      scene.remove(g.mesh);
      laserGates.splice(i, 1);
    }
  }

  // Update Boost Rings
  for (let i = rings.length - 1; i >= 0; i--) {
    const r = rings[i];
    r.mesh.position.z += worldSpeed * worldDt;
    r.mesh.rotation.z += worldDt * 1.4;
    if (!r.passed && Math.abs(r.mesh.position.z - ship.position.z) < 2.2) {
      if (Math.hypot(r.mesh.position.x - ship.position.x, r.mesh.position.y - ship.position.y) < 3.45) {
        r.passed = true;
        bumpCombo();
        addScore(250);
        game.boost = Math.min(100, game.boost + 24);
        game.overdrive = Math.min(100, game.overdrive + 16);
        game.missiles = Math.min(game.maxMissiles, game.missiles + 0.75);
        r.mesh.material.color.setHex(0x34d399);
        audio.playRing(game.combo);
        spawnFloatingPopup(r.mesh.position, `💍 RING ×${game.combo}`, '#34d399');
      }
    }
    if (r.mesh.position.z > 18) {
      scene.remove(r.mesh);
      rings.splice(i, 1);
    }
  }

  // Update Drones
  for (let i = drones.length - 1; i >= 0; i--) {
    const d = drones[i];
    d.phase += worldDt * 2.2;
    if (d.mesh.position.z < d.targetZ) {
      d.mesh.position.z += worldSpeed * 0.9 * worldDt;
    } else {
      d.mesh.position.x = THREE.MathUtils.lerp(d.mesh.position.x, Math.sin(d.phase) * 9.5, worldDt * 2.4);
      d.mesh.position.y = THREE.MathUtils.lerp(d.mesh.position.y, 4.8 + Math.cos(d.phase * 1.3) * 2.4, worldDt * 2.4);
      d.fireTimer -= worldDt;
      if (d.fireTimer <= 0) {
        d.fireTimer = 1.65;
        fireEnemyOrb(d.mesh.position, ship.position, 52);
      }
    }
    d.ring.rotation.x += worldDt * 3.5;
    d.ring.rotation.y += worldDt * 2.8;

    let dead = false;
    for (let j = bullets.length - 1; j >= 0; j--) {
      if (bullets[j].mesh.position.distanceTo(d.mesh.position) < 2.0) {
        scene.remove(bullets[j].mesh);
        bullets.splice(j, 1);
        d.hp -= 1;
        addExplosion(d.mesh.position, 0xfb923c, 5, 10);
        if (d.hp <= 0) {
          dead = true;
          game.kills++;
          bumpCombo();
          addScore(450);
          addExplosion(d.mesh.position, 0xf43f5e, 26, 18);
          audio.playExplosion(false);
          if (Math.random() < 0.5) spawnPowerup(d.mesh.position);
          break;
        }
      }
    }
    if (dead) {
      scene.remove(d.mesh);
      drones.splice(i, 1);
    }
  }

  // Update Multi-Phase Boss
  if (game.boss) {
    const boss = game.boss;
    boss.phase += worldDt;
    if (boss.mesh.position.z < -48) {
      boss.mesh.position.z += 52 * worldDt;
    } else {
      boss.mesh.position.x = Math.sin(boss.phase * 0.85) * 9.2;
      boss.mesh.position.y = 5.6 + Math.cos(boss.phase * 1.3) * 2.2;
      boss.fireTimer -= worldDt;
      if (boss.fireTimer <= 0) {
        boss.fireTimer = Math.max(0.75, 1.45 - game.sector * 0.12);
        for (let k = -1; k <= 1; k++) {
          const aim = ship.position.clone().add(new THREE.Vector3(k * 3.8, (Math.random() - 0.5) * 1.4, 0));
          fireEnemyOrb(boss.mesh.position, aim, 58 + game.sector * 4);
        }
      }
    }
    boss.outerRing.rotation.z += worldDt * 1.4;
    boss.innerRing.rotation.y -= worldDt * 2.4;
    boss.core.rotation.x += worldDt * 1.1;

    for (let j = bullets.length - 1; j >= 0; j--) {
      if (!game.boss) break;
      let consumed = false;
      // Check shield nodes first
      for (const node of boss.nodes) {
        if (!node.alive) continue;
        const np = node.mesh.getWorldPosition(new THREE.Vector3());
        if (bullets[j].mesh.position.distanceTo(np) < 2.2) {
          consumed = true;
          node.hp -= bullets[j].dmg;
          addExplosion(np, 0x38bdf8, 5, 10);
          if (node.hp <= 0) {
            node.alive = false;
            node.mesh.visible = false;
            addScore(1000);
            audio.playExplosion(true);
            spawnFloatingPopup(np, '💥 护盾节点已摧毁! 2× 暴击', '#facc15');
            if (boss.nodes.every((n) => !n.alive)) {
              document.getElementById('bossTitle').textContent = `🔥 CORE EXPOSED! DOUBLE DAMAGE!`;
            }
          }
          break;
        }
      }
      if (!consumed && bullets[j].mesh.position.distanceTo(boss.mesh.position) < 4.3) {
        consumed = true;
        hitBossCore(bullets[j].dmg, bullets[j].mesh.position);
      }
      if (consumed) {
        scene.remove(bullets[j].mesh);
        bullets.splice(j, 1);
      }
    }
  }

  // Update Enemy Bullets (with Barrel Roll Deflection!)
  for (let i = enemyBullets.length - 1; i >= 0; i--) {
    const eb = enemyBullets[i];
    eb.mesh.position.addScaledVector(eb.vel, worldDt);

    if (eb.reflected) {
      // Reflected plasma hits Boss or drones for huge counter damage!
      if (game.boss && eb.mesh.position.distanceTo(game.boss.mesh.position) < 5.0) {
        hitBossCore(6, eb.mesh.position);
        spawnFloatingPopup(eb.mesh.position, '🔄 COUNTER HIT!', '#38bdf8');
        scene.remove(eb.mesh);
        enemyBullets.splice(i, 1);
        continue;
      }
      for (let j = drones.length - 1; j >= 0; j--) {
        if (eb.mesh.position.distanceTo(drones[j].mesh.position) < 2.6) {
          addExplosion(drones[j].mesh.position, 0x38bdf8, 26, 20);
          audio.playExplosion(false);
          addScore(600);
          game.kills++;
          scene.remove(drones[j].mesh);
          drones.splice(j, 1);
          scene.remove(eb.mesh);
          enemyBullets.splice(i, 1);
          eb.reflected = false;
          break;
        }
      }
    } else if (eb.mesh.position.distanceTo(ship.position) < (game.rollTimer > 0 ? 3.2 : 1.75)) {
      if (game.rollTimer > 0) {
        // BARREL ROLL DEFLECT!
        eb.reflected = true;
        eb.mesh.material = reflectedBulletMat;
        eb.vel.negate().multiplyScalar(2.4);
        addScore(300);
        audio.playDeflect();
        spawnFloatingPopup(ship.position, '🔄 DEFLECTED +300!', '#38bdf8');
      } else {
        damagePlayer(18);
        scene.remove(eb.mesh);
        enemyBullets.splice(i, 1);
        continue;
      }
    }

    if (eb.mesh.position.z > 20 || eb.mesh.position.z < -200 || eb.mesh.position.length() > 260) {
      scene.remove(eb.mesh);
      enemyBullets.splice(i, 1);
    }
  }

  // Update Shards & Pickups
  for (let i = shards.length - 1; i >= 0; i--) {
    const s = shards[i];
    s.mesh.position.z += worldSpeed * worldDt;
    s.mesh.rotation.y += rawDt * 3.2;
    if (game.powerups.magnet > 0 && s.mesh.position.z > -65) s.mesh.position.lerp(ship.position, rawDt * 6.5);
    if (s.mesh.position.distanceTo(ship.position) < 2.2) {
      addScore(120);
      game.overdrive = Math.min(100, game.overdrive + 6);
      audio.playRing(game.combo + 1);
      scene.remove(s.mesh);
      shards.splice(i, 1);
      continue;
    }
    if (s.mesh.position.z > 16) {
      scene.remove(s.mesh);
      shards.splice(i, 1);
    }
  }

  for (let i = pickups.length - 1; i >= 0; i--) {
    const p = pickups[i];
    p.mesh.position.z += worldSpeed * 0.85 * worldDt;
    p.mesh.rotation.x += rawDt * 2.2;
    p.mesh.rotation.y += rawDt * 2.8;
    if (p.mesh.position.distanceTo(ship.position) < 2.65) {
      audio.playPowerup();
      if (p.kind === 'weapon') {
        if (game.weaponLevel < 3) {
          game.weaponLevel++;
          showBanner(game.weaponLevel === 3 ? '⚡ WEAPON LV.3 + WINGMAN DRONES!' : '⚡ WEAPON UPGRADED TO LV.2!', 1800);
        } else {
          addScore(600);
          spawnFloatingPopup(ship.position, '⚡ MAX WEAPON +600', '#facc15');
        }
      } else if (p.kind === 'shield') {
        game.powerups.shield = 16;
        game.hull = Math.min(100, game.hull + 22);
        spawnFloatingPopup(ship.position, '🛡️ AEGIS SHIELD', '#38bdf8');
      } else if (p.kind === 'magnet') {
        game.powerups.magnet = 15;
        spawnFloatingPopup(ship.position, '🧲 SHARD MAGNET', '#c084fc');
      } else {
        game.missiles = game.maxMissiles;
        game.overdrive = Math.min(100, game.overdrive + 45);
        spawnFloatingPopup(ship.position, '🎯 MISSILES FULL!', '#fb923c');
      }
      scene.remove(p.mesh);
      pickups.splice(i, 1);
      continue;
    }
    if (p.mesh.position.z > 16) {
      scene.remove(p.mesh);
      pickups.splice(i, 1);
    }
  }

  updateTrails(rawDt, worldSpeed);
  updateWarpStars(worldDt, worldSpeed, game.boosting);
  updateParticles(rawDt);
  updateHUD();
  composer.render();
}

function fireEnemyOrb(origin, target, speed) {
  const mesh = new THREE.Mesh(enemyBulletGeo, enemyBulletMat);
  mesh.position.copy(origin);
  const vel = target.clone().sub(origin).normalize().multiplyScalar(speed);
  scene.add(mesh);
  enemyBullets.push({ mesh, vel, reflected: false });
}

function updateWarpStars(dt, speed, boost) {
  const streakLen = boost ? 9.5 : 2.6;
  for (let i = 0; i < STAR_COUNT; i++) {
    const ix = i * 6;
    let z = starPositions[ix + 2] + speed * 1.45 * dt;
    if (z > 20) {
      z = -240 - Math.random() * 40;
      const nx = (Math.random() - 0.5) * 140;
      const ny = 3 + Math.random() * 68;
      starPositions[ix] = nx; starPositions[ix + 1] = ny;
      starPositions[ix + 3] = nx; starPositions[ix + 4] = ny;
    }
    starPositions[ix + 2] = z;
    starPositions[ix + 5] = z + streakLen;
  }
  starGeo.attributes.position.needsUpdate = true;
}

function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    p.mesh.position.addScaledVector(p.vel, dt);
    p.mesh.rotation.x += dt * 7;
    p.mesh.rotation.y += dt * 5;
    const s = Math.max(0.01, p.life / p.maxLife);
    p.mesh.scale.setScalar(s);
    if (p.life <= 0) {
      scene.remove(p.mesh);
      particles.splice(i, 1);
    }
  }
}

window.addEventListener('resize', () => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
});

loadLeaderboard();
requestAnimationFrame(animate);
