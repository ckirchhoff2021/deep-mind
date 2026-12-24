import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { HexWorld, HEX_SIZE } from './hex_world.js';
import { TOWER_DEFS, RELIC_POOL, createDefaultModifiers } from './relics.js';
import { createTowerVisual, createEnemyVisual, ENEMY_SPECS } from './entities.js';
import { BastionVFX } from './vfx.js';
import { BastionAudio } from './audio.js';

const viewport = document.getElementById('viewport');
const popupsEl = document.getElementById('popups');
const audio = new BastionAudio();

// =========================================================================
// RENDERER, SCENE, DAY/NIGHT LIGHTING & BLOOM
// =========================================================================
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.18;
viewport.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0c1a36);
scene.fog = new THREE.FogExp2(0x0c1a36, 0.0072);

// Procedural Studio IBL Environment Map so every metallic bevel & ceramic surface gleams crisply!
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.72;
pmrem.dispose();

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.5, 220);
camera.position.set(0, 29, 27);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.maxPolarAngle = Math.PI * 0.44;
controls.minDistance = 14;
controls.maxDistance = 56;
controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.48, 0.42, 0.42);
composer.addPass(bloomPass);

// 3-Point Tactical Studio Lighting + Soft Shadows
const hemiLight = new THREE.HemisphereLight(0xbae6fd, 0x1e1b4b, 1.25);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xfff5e4, 2.35);
sunLight.position.set(22, 36, 18);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 6;
sunLight.shadow.camera.far = 95;
const sc = 24;
sunLight.shadow.camera.left = -sc;
sunLight.shadow.camera.right = sc;
sunLight.shadow.camera.top = sc;
sunLight.shadow.camera.bottom = -sc;
sunLight.shadow.bias = -0.0005;
scene.add(sunLight);

// Crisp cyan back-rim directional light carves sharp 3D silhouettes on every turret & enemy!
const rimLight = new THREE.DirectionalLight(0x7dd3fc, 1.35);
rimLight.position.set(-22, 18, -24);
scene.add(rimLight);

const nexusLight = new THREE.PointLight(0x38bdf8, 45, 38);
nexusLight.position.set(0, 5.5, 0);
scene.add(nexusLight);

// Ambient starfield surrounding floating island
(function addSkyStars() {
  const arr = new Float32Array(900 * 3);
  for (let i = 0; i < 900; i++) {
    const r = 65 + Math.random() * 55;
    const th = Math.random() * Math.PI * 2;
    const ph = Math.acos(2 * Math.random() - 1);
    arr[i * 3] = r * Math.sin(ph) * Math.cos(th);
    arr[i * 3 + 1] = r * Math.cos(ph);
    arr[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  scene.add(new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xbbe8ff, size: 0.42, transparent: true, opacity: 0.72 })));
})();

const world = new HexWorld(scene);
const vfx = new BastionVFX(scene, renderer.getPixelRatio());

// =========================================================================
// VISUAL HELPERS: RANGE RING, HOVER HEX, SKILL TARGET RING, PYLON BEAMS
// =========================================================================
const fxGroup = new THREE.Group();
scene.add(fxGroup);

const rangeRing = new THREE.Mesh(
  new THREE.RingGeometry(0.94, 1.0, 64),
  new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.65 })
);
rangeRing.rotation.x = -Math.PI / 2;
rangeRing.visible = false;
fxGroup.add(rangeRing);

const hoverHexRing = new THREE.Mesh(
  new THREE.RingGeometry(HEX_SIZE * 0.72, HEX_SIZE * 0.92, 6),
  new THREE.MeshBasicMaterial({ color: 0x34d399, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
);
hoverHexRing.rotation.x = -Math.PI / 2;
hoverHexRing.rotation.z = Math.PI / 6;
hoverHexRing.visible = false;
fxGroup.add(hoverHexRing);

const skillRing = new THREE.Mesh(
  new THREE.RingGeometry(3.5, 4.0, 48),
  new THREE.MeshBasicMaterial({ color: 0xf43f5e, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
);
skillRing.rotation.x = -Math.PI / 2;
skillRing.visible = false;
fxGroup.add(skillRing);

const pylonLinkGroup = new THREE.Group();
fxGroup.add(pylonLinkGroup);

const focusMarker = new THREE.Mesh(
  new THREE.TorusGeometry(0.95, 0.08, 8, 24),
  new THREE.MeshBasicMaterial({ color: 0xfacc15 })
);
focusMarker.rotation.x = Math.PI / 2;
focusMarker.visible = false;
fxGroup.add(focusMarker);

// =========================================================================
// GAME STATE
// =========================================================================
const state = {
  seed: 2026,
  difficulty: 'standard', // standard | hard | endless
  phase: 'build', // build | wave | relic | ended
  wave: 1,
  maxWaves: 15,
  energy: 260,
  nexusHp: 20,
  nexusMaxHp: 20,
  score: 0,
  kills: 0,
  speedMul: 1,
  time: 0,
  overdriveTimer: 0,
  selectedBuild: 'pulse', // tower id or null
  activeSkill: null, // 'orbital' | 'emp' | null
  selectedTower: null,
  focusEnemy: null,
  hoveredTile: null,
  modifiers: createDefaultModifiers(),
  relics: [], // array of relic ids
  skills: {
    orbital: { cd: 0, maxCd: 26 },
    emp: { cd: 0, maxCd: 22 },
    overdrive: { cd: 0, maxCd: 30 },
  },
  spawnQueue: [],
  spawnTimer: 0,
  trickleAccum: 0,
  shake: 0,
};

const towers = [];
const enemies = [];
const projectiles = [];
const beams = [];
const burnPools = [];
const particles = [];

// =========================================================================
// WAVE COMPOSITIONS (15 CAMPAIGN WAVES + INFINITE SCALING)
// =========================================================================
function buildWaveQueue(waveNum) {
  const queue = [];
  const diffMul = state.difficulty === 'hard' ? 1.28 : state.difficulty === 'endless' ? 1.15 : 1.0;
  const hpScale = (1 + (waveNum - 1) * 0.27 + Math.pow(Math.max(0, waveNum - 8), 1.35) * 0.14) * diffMul;
  const portalCount = world.portals.length;

  const pushGroup = (kind, count, spacing = 0.65) => {
    for (let i = 0; i < count; i++) {
      queue.push({ kind, portalIdx: i % portalCount, hpScale, delay: spacing });
    }
  };

  if (waveNum === 1) {
    pushGroup('swarmling', 10, 0.78);
  } else if (waveNum === 2) {
    pushGroup('swarmling', 12, 0.65);
    pushGroup('juggernaut', 3, 1.3);
  } else if (waveNum === 3) {
    pushGroup('swarmling', 10, 0.55);
    pushGroup('blinker', 5, 0.9);
    pushGroup('juggernaut', 3, 1.2);
  } else if (waveNum === 4) {
    pushGroup('flyer', 6, 0.95);
    pushGroup('swarmling', 14, 0.48);
    pushGroup('juggernaut', 4, 1.1);
  } else {
    pushGroup('swarmling', 10 + waveNum * 2, Math.max(0.28, 0.58 - waveNum * 0.02));
    pushGroup('juggernaut', 3 + Math.floor(waveNum * 0.6), 1.05);
    pushGroup('blinker', 3 + Math.floor(waveNum * 0.5), 0.85);
    if (waveNum >= 4) pushGroup('flyer', 3 + Math.floor(waveNum * 0.55), 0.9);
    if (waveNum % 5 === 0) {
      queue.push({ kind: 'boss', portalIdx: 0, hpScale: hpScale * 1.15, delay: 1.8 });
      if (waveNum >= 15) queue.push({ kind: 'boss', portalIdx: 1, hpScale: hpScale * 1.1, delay: 2.2 });
    }
  }
  return queue;
}

// =========================================================================
// TOWER MANAGEMENT, BUFFS & STATS
// =========================================================================
function getTowerStats(tower) {
  const def = TOWER_DEFS[tower.type];
  const m = state.modifiers;
  const lvMul = 1 + (tower.level - 1) * 0.58;
  const branch = tower.branch && def.branches ? def.branches[tower.branch] : null;

  let range = def.range * (1 + (tower.level - 1) * 0.1) * (branch ? branch.rangeMul : 1);
  let damage = def.damage * lvMul * (branch ? branch.dmgMul : 1) * m.globalDmgMul;
  let fireRate = def.fireRate * (1 + (tower.level - 1) * 0.14) * (branch ? branch.rateMul : 1) * m.globalRateMul;

  // High ground elevation bonus!
  if (tower.tile.type === 'high' && def.range > 0) {
    range *= 1 + m.highRangeBonus;
    damage *= 1 + m.highDmgBonus;
  }

  // Overclock Pylon adjacency buff!
  if (tower.pylonBuffCount > 0 && def.range > 0) {
    const pRate = TOWER_DEFS.pylon.buffRate + m.pylonBonus;
    const pRange = TOWER_DEFS.pylon.buffRange + m.pylonBonus * 0.5;
    fireRate *= 1 + pRate * Math.min(2, tower.pylonBuffCount);
    range *= 1 + pRange * Math.min(2, tower.pylonBuffCount);
  }

  // Honeycomb adjacent synergy relic
  if (m.adjacentSynergy > 0 && tower.adjacentTowers > 0) {
    damage *= 1 + m.adjacentSynergy * tower.adjacentTowers;
  }

  // Commander Overdrive Surge
  if (state.overdriveTimer > 0) {
    fireRate *= 2.0;
  }

  return { range, damage, fireRate };
}

function recalcAdjacencyBuffs() {
  while (pylonLinkGroup.children.length > 0) pylonLinkGroup.remove(pylonLinkGroup.children[0]);
  const linkMat = new THREE.LineBasicMaterial({ color: 0xc084fc, transparent: true, opacity: 0.58 });

  for (const t of towers) {
    t.pylonBuffCount = 0;
    t.adjacentTowers = 0;
  }

  for (const t of towers) {
    const nbs = world.getNeighbors(t.tile);
    for (const nb of nbs) {
      if (!nb.building) continue;
      if (nb.building.type !== 'wall') t.adjacentTowers++;
      if (t.type === 'pylon' && nb.building.type !== 'pylon' && nb.building.type !== 'wall') {
        nb.building.pylonBuffCount += t.level;
        const pts = [
          new THREE.Vector3(t.tile.x, t.tile.surfaceY + 1.9, t.tile.z),
          new THREE.Vector3(nb.x, nb.surfaceY + 1.1, nb.z),
        ];
        pylonLinkGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), linkMat));
      }
    }
  }
}

function placeTower(tile, type, level = 1, branch = null, free = false) {
  const def = TOWER_DEFS[type];
  if (!free) {
    if (state.energy < def.cost) {
      audio.playError();
      setTooltip(`❌ 能源不足（需要 ${def.cost} 能源）`, true);
      return null;
    }
    const check = world.canPlaceAt(tile, type, enemies.filter((e) => !e.flying));
    if (!check.ok) {
      audio.playError();
      setTooltip(`❌ ${check.reason}`, true);
      return null;
    }
    state.energy -= def.cost;
  }

  const vis = createTowerVisual(type, level, branch);
  vis.root.position.set(tile.x, tile.surfaceY, tile.z);
  world.root.add(vis.root);

  const tower = {
    id: `${tile.key}_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`,
    type,
    tile,
    level,
    branch,
    invested: def.cost,
    cooldown: 0,
    lockTarget: null,
    lockTime: 0,
    empTimer: 0,
    totalDmg: 0,
    kills: 0,
    pylonBuffCount: 0,
    adjacentTowers: 0,
    vis,
  };

  tile.building = tower;
  towers.push(tower);
  recalcAdjacencyBuffs();
  world.refreshPaths();
  rerouteGroundEnemies();

  if (!free) {
    audio.playBuild();
    vfx.emitBurst(tile.x, tile.surfaceY + 0.8, tile.z, def.color, 22, { speed: 7, size: 0.65 });
    vfx.spawnShockwave(tile.x, tile.surfaceY + 0.08, tile.z, 2.1, def.color, 0.38);
    spawnPopup(tile.x, tile.surfaceY + 1.6, tile.z, `${def.icon} 部署完成`, '#38bdf8');
  }
  updateHUD();
  return tower;
}

function rebuildTowerVisual(tower) {
  world.root.remove(tower.vis.root);
  tower.vis = createTowerVisual(tower.type, tower.level, tower.branch);
  tower.vis.root.position.set(tower.tile.x, tower.tile.surfaceY, tower.tile.z);
  world.root.add(tower.vis.root);
}

function upgradeTower(tower, branchKey = null) {
  const def = TOWER_DEFS[tower.type];
  if (tower.level >= 3 || tower.type === 'wall') return;
  const cost = Math.round(def.cost * (tower.level === 1 ? 0.9 : 1.45));
  if (state.energy < cost) {
    audio.playError();
    setTooltip(`❌ 升级需要 ${cost} 能源`, true);
    return;
  }
  state.energy -= cost;
  tower.invested += cost;
  tower.level++;
  if (branchKey) tower.branch = branchKey;
  rebuildTowerVisual(tower);
  recalcAdjacencyBuffs();
  audio.playUpgrade();
  vfx.emitBurst(tower.tile.x, tower.tile.surfaceY + 1.1, tower.tile.z, 0xfacc15, 32, { speed: 9.5, size: 0.78 });
  vfx.spawnShockwave(tower.tile.x, tower.tile.surfaceY + 0.1, tower.tile.z, 2.8, 0xfacc15, 0.45);
  spawnPopup(tower.tile.x, tower.tile.surfaceY + 2.1, tower.tile.z, `⬆️ LV.${tower.level}`, '#facc15');
  selectTower(tower);
  updateHUD();
}

function sellTower(tower) {
  const refund = Math.round(tower.invested * 0.75);
  state.energy += refund;
  tower.tile.building = null;
  world.root.remove(tower.vis.root);
  const idx = towers.indexOf(tower);
  if (idx >= 0) towers.splice(idx, 1);
  if (state.selectedTower === tower) selectTower(null);
  recalcAdjacencyBuffs();
  world.refreshPaths();
  rerouteGroundEnemies();
  audio.playBuild();
  spawnPopup(tower.tile.x, tower.tile.surfaceY + 1.2, tower.tile.z, `+${refund} 能源`, '#34d399');
  updateHUD();
}

function rerouteGroundEnemies() {
  for (const en of enemies) {
    if (en.flying) continue;
    const newPath = world.findPath(en.currentTileKey);
    if (newPath && newPath.length > 0) {
      en.path = newPath;
      en.pathIdx = newPath.length > 1 ? 1 : 0;
    }
  }
}

// =========================================================================
// ENEMIES, COMBAT, PROJECTILES & DAMAGE PIPELINE
// =========================================================================
function spawnEnemy(kind, portalIdx, hpScale) {
  const portal = world.portals[portalIdx % world.portals.length];
  const spec = ENEMY_SPECS[kind];
  const vis = createEnemyVisual(kind);

  const startY = spec.flying ? 3.55 : portal.surfaceY;
  vis.group.position.set(portal.x, startY, portal.z);
  vis.group.userData.enemyRef = null;
  world.root.add(vis.group);

  const path = spec.flying ? [portal, world.nexusTile] : world.findPath(portal.key) || [portal, world.nexusTile];
  const enemy = {
    kind,
    flying: spec.flying,
    x: portal.x,
    y: startY,
    z: portal.z,
    hp: Math.round(spec.hp * hpScale),
    maxHp: Math.round(spec.hp * hpScale),
    shield: Math.round(spec.shield * hpScale),
    maxShield: Math.round(spec.shield * hpScale),
    speed: spec.speed,
    bounty: Math.round(spec.bounty * (1 + state.wave * 0.06)),
    nexusDmg: spec.nexusDmg,
    radius: spec.radius,
    path,
    pathIdx: path.length > 1 ? 1 : 0,
    currentTileKey: portal.key,
    slowTimer: 0,
    slowFactor: 1.0,
    vulnMul: 1.0,
    stunTimer: 0,
    blinkTimer: 3.8 + Math.random() * 2.0,
    empCastTimer: 6.5,
    shieldRegenDelay: 0,
    vis,
    dead: false,
  };
  vis.group.traverse((o) => (o.userData.enemyRef = enemy));
  enemies.push(enemy);
}

function applyDamage(enemy, rawDmg, sourceTower = null, opts = {}) {
  if (enemy.dead) return;
  const m = state.modifiers;
  let dmg = rawDmg;

  // Vulnerability from Cryo Nova
  if (enemy.slowTimer > 0) dmg *= enemy.vulnMul;
  // Frost-Fire Resonance relic for Mortar
  if (opts.isMortar && enemy.slowTimer > 0 && m.frostFireMul > 1.0) dmg *= m.frostFireMul;
  // Boss bonus relic
  if (enemy.kind === 'boss') dmg *= m.bossDmgMul;

  // Critical hit roll
  let isCrit = false;
  if (!opts.noCrit && Math.random() < m.critChance) {
    dmg *= 2.0;
    isCrit = true;
  }

  enemy.shieldRegenDelay = 3.5;

  // Shield absorption first (amplified by Prism / Shield Breaker relic!)
  if (enemy.shield > 0) {
    const shMul = m.shieldDmgMul * (opts.shieldBonus || 1.0);
    const shDmg = dmg * shMul;
    if (enemy.shield >= shDmg) {
      enemy.shield -= shDmg;
      dmg = 0;
    } else {
      const remRatio = 1 - enemy.shield / shDmg;
      enemy.shield = 0;
      dmg *= remRatio;
      spawnSparks(enemy.x, enemy.y + 0.7, enemy.z, 0x38bdf8, 12, 8);
    }
  }

  if (dmg > 0) {
    enemy.hp -= dmg;
  }

  if (sourceTower) sourceTower.totalDmg += rawDmg;

  if (isCrit && Math.random() < 0.45) {
    spawnPopup(enemy.x, enemy.y + 1.8, enemy.z, `💥 ${Math.round(rawDmg * 2)}!`, '#facc15');
  }

  // Chain Arc relic jump
  if (!opts.isChain && m.chainArc > 0 && (opts.canChain || false)) {
    let jumped = 0;
    for (const other of enemies) {
      if (other === enemy || other.dead || jumped >= 2) continue;
      if (Math.hypot(other.x - enemy.x, other.z - enemy.z) < 4.2) {
        jumped++;
        spawnBeam(
          new THREE.Vector3(enemy.x, enemy.y + 0.7, enemy.z),
          new THREE.Vector3(other.x, other.y + 0.7, other.z),
          0x7dd3fc,
          0.14
        );
        applyDamage(other, rawDmg * m.chainArc, sourceTower, { isChain: true, noCrit: true });
      }
    }
  }

  if (enemy.hp <= 0) {
    killEnemy(enemy, sourceTower);
  }
}

function killEnemy(enemy, sourceTower) {
  if (enemy.dead) return;
  enemy.dead = true;
  state.kills++;
  const gold = Math.round(enemy.bounty * state.modifiers.bountyMul);
  state.energy += gold;
  state.score += gold * 12;
  if (sourceTower) sourceTower.kills++;

  // Cryo Shatter branch ice explosion on death!
  if (enemy.slowTimer > 0 && enemy.shatterBlast) {
    spawnSparks(enemy.x, enemy.y + 0.7, enemy.z, 0x67e8f9, 18, 11);
    for (const nb of enemies) {
      if (nb !== enemy && !nb.dead && Math.hypot(nb.x - enemy.x, nb.z - enemy.z) < 3.4) {
        applyDamage(nb, 42, sourceTower, { noCrit: true });
      }
    }
  }

  const count = enemy.kind === 'boss' ? 42 : 14;
  spawnSparks(enemy.x, enemy.y + 0.8, enemy.z, ENEMY_SPECS[enemy.kind].color, count, enemy.kind === 'boss' ? 16 : 9);
  spawnPopup(enemy.x, enemy.y + 1.4, enemy.z, `+${gold}⚡`, '#fde047');

  if (enemy.kind === 'boss') {
    state.shake = 0.9;
    audio.playOrbitalStrike();
    showBanner('🏆 攻城巨像已被摧毁！', 2200);
  }

  if (state.focusEnemy === enemy) {
    state.focusEnemy = null;
    focusMarker.visible = false;
  }

  world.root.remove(enemy.vis.group);
  const idx = enemies.indexOf(enemy);
  if (idx >= 0) enemies.splice(idx, 1);
  updateHUD();
}

// =========================================================================
// COMMANDER ORBITAL SKILLS (Q / W / E)
// =========================================================================
function castOrbitalStrike(x, y, z) {
  const m = state.modifiers;
  const cd = state.skills.orbital.maxCd * m.skillCdMul;
  state.skills.orbital.cd = cd;
  state.activeSkill = null;
  skillRing.visible = false;
  updateSkillButtons();

  audio.playOrbitalStrike();
  state.shake = 1.1;

  // Giant multi-layer volumetric sky-to-ground ion pillar + shockwaves + glowing GLSL sparks!
  const radius = 4.5 * (1 + (m.orbitalPowerMul - 1) * 0.4);
  const dmg = Math.round(280 * (1 + state.wave * 0.22) * m.orbitalPowerMul);
  vfx.spawnOrbitalStrike(x, y, z, radius);
  spawnPopup(x, y + 3.2, z, `☄️ ORBITAL STRIKE!`, '#38bdf8');

  for (const en of [...enemies]) {
    if (Math.hypot(en.x - x, en.z - z) <= radius) {
      applyDamage(en, dmg, null, { shieldBonus: 2.0 });
    }
  }
}

function castEmpFreeze(x, y, z) {
  const m = state.modifiers;
  state.skills.emp.cd = state.skills.emp.maxCd * m.skillCdMul;
  state.activeSkill = null;
  skillRing.visible = false;
  updateSkillButtons();

  audio.playCryo();
  vfx.spawnShockwave(x, y + 0.1, z, 5.8, 0x67e8f9, 0.58);
  vfx.spawnShockwave(x, y + 0.14, z, 3.8, 0xffffff, 0.4);
  vfx.emitBurst(x, y + 0.8, z, 0x67e8f9, 46, { speed: 11, size: 0.85, life: 0.75, upward: 6 });
  spawnPopup(x, y + 2.4, z, `❄️ EMP 静滞 4.5s!`, '#67e8f9');

  for (const en of enemies) {
    if (Math.hypot(en.x - x, en.z - z) <= 5.5) {
      en.stunTimer = Math.max(en.stunTimer, 4.5);
      en.shield = 0; // Strips shields cleanly!
    }
  }
}

function castGlobalOverdrive() {
  if (state.skills.overdrive.cd > 0) return;
  audio.unlock();
  state.skills.overdrive.cd = state.skills.overdrive.maxCd * state.modifiers.skillCdMul;
  state.overdriveTimer = 8.0;
  audio.playUpgrade();
  showBanner('⚡ 全域炮塔超频启动！8 秒 2× 射速', 2000);
  updateSkillButtons();
}

// =========================================================================
// VFX HELPERS (Routed to Volumetric GLSL BastionVFX Engine)
// =========================================================================
function spawnBeam(p1, p2, colorHex, duration = 0.14, thickness = 0.13) {
  vfx.spawnLaserBeam(p1, p2, colorHex, thickness, duration);
}

function spawnSparks(x, y, z, colorHex, count = 16, speed = 9) {
  vfx.emitBurst(x, y, z, colorHex, count, { speed, size: 0.68, life: 0.55 });
}

function spawnPopup(x, y, z, text, color = '#facc15') {
  const v = new THREE.Vector3(x, y, z).project(camera);
  if (v.z > 1) return;
  const el = document.createElement('div');
  el.className = 'pop-float';
  el.textContent = text;
  el.style.left = `${THREE.MathUtils.clamp((v.x * 0.5 + 0.5) * window.innerWidth, 70, window.innerWidth - 70)}px`;
  el.style.top = `${THREE.MathUtils.clamp((-v.y * 0.5 + 0.5) * window.innerHeight, 75, window.innerHeight - 95)}px`;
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

function setTooltip(text, warn = false) {
  const el = document.getElementById('tooltipBar');
  el.innerHTML = text;
  el.classList.toggle('warn', warn);
}

// =========================================================================
// WAVE LIFECYCLE & ROGUELITE RELIC SELECTION
// =========================================================================
function startNextWave() {
  if (state.phase !== 'build') return;
  audio.unlock();
  state.phase = 'wave';
  state.spawnQueue = buildWaveQueue(state.wave);
  state.spawnTimer = 0.2;
  audio.playWaveStart();
  const isBoss = state.wave % 5 === 0;
  showBanner(isBoss ? `⚠️ WAVE ${state.wave} · 攻城巨像 Boss 来袭！` : `⚔️ WAVE ${state.wave} 敌军压境！`, 2000);
  updateHUD();
}

function onWaveCleared() {
  // Base wave bonus + Crystal Extractor dividends!
  let extractorIncome = 0;
  for (const t of towers) {
    if (t.type === 'extractor') {
      extractorIncome += Math.round(TOWER_DEFS.extractor.incomePerWave * (1 + (t.level - 1) * 0.7) * state.modifiers.extractorMul);
    }
  }
  const baseBonus = 75 + state.wave * 15;
  const totalBonus = baseBonus + extractorIncome;
  state.energy += totalBonus;
  state.score += state.wave * 400;

  if (state.modifiers.waveHeal > 0) {
    state.nexusHp = Math.min(state.nexusMaxHp + 6, state.nexusHp + state.modifiers.waveHeal);
  }

  // Check Victory for standard / hard 15-wave campaign
  if (state.difficulty !== 'endless' && state.wave >= state.maxWaves) {
    endCampaign(true);
    return;
  }

  state.wave++;
  state.phase = 'relic';
  audio.playRelic();
  openRelicModal(baseBonus, extractorIncome);
  updateHUD();
}

function openRelicModal(baseBonus, extractorIncome) {
  const shuffled = [...RELIC_POOL].sort(() => Math.random() - 0.5).slice(0, 3);
  document.getElementById('relicWaveBonus').textContent =
    extractorIncome > 0
      ? `波次结算：基础奖励 +${baseBonus}⚡ + 晶矿采掘红利 +${extractorIncome}⚡`
      : `波次结算：基础奖励 +${baseBonus}⚡（在外围青色晶矿建采掘塔可获巨额红利）`;

  const container = document.getElementById('relicChoices');
  container.innerHTML = '';
  for (const rel of shuffled) {
    const card = document.createElement('button');
    card.className = `relic-card ${rel.rarity}`;
    card.innerHTML = `
      <div class="rc-icon">${rel.icon}</div>
      <div class="rc-rarity">${rel.rarity}</div>
      <div class="rc-name">${rel.name}</div>
      <div class="rc-desc">${rel.desc}</div>
    `;
    card.addEventListener('click', () => {
      applyRelicById(rel.id, true);
      document.getElementById('relicOverlay').classList.remove('show');
      state.phase = 'build';
      audio.playUpgrade();
      showBanner(`✨ 已装载科技遗物：${rel.name}`, 1800);
      updateHUD();
    });
    container.appendChild(card);
  }
  document.getElementById('relicOverlay').classList.add('show');
}

function applyRelicById(relicId, grantImmediate = true) {
  const rel = RELIC_POOL.find((r) => r.id === relicId);
  if (!rel) return;
  state.relics.push(relicId);
  rel.apply(state.modifiers, {
    addEnergy: (v) => { if (grantImmediate) state.energy += v; },
    healNexus: (v) => { if (grantImmediate) state.nexusHp += v; },
  });
  renderRelicBar();
}

function renderRelicBar() {
  const bar = document.getElementById('relicBar');
  bar.innerHTML = '';
  for (const id of state.relics) {
    const rel = RELIC_POOL.find((r) => r.id === id);
    if (!rel) continue;
    const chip = document.createElement('div');
    chip.className = 'relic-chip';
    chip.textContent = rel.icon;
    chip.title = `${rel.name}：${rel.desc}`;
    bar.appendChild(chip);
  }
}

function endCampaign(victory) {
  state.phase = 'ended';
  document.getElementById('endKicker').textContent = victory ? 'CAMPAIGN VICTORY' : 'NEXUS BREACHED';
  document.getElementById('endTitle').textContent = victory ? '🏆 星际要塞防线大捷！' : '💥 以太核心已失守';
  document.getElementById('endScore').textContent = state.score.toLocaleString();
  document.getElementById('endWave').textContent = `${state.wave}`;
  document.getElementById('endKills').textContent = `${state.kills}`;
  document.getElementById('endRelics').textContent = `${state.relics.length}`;
  document.getElementById('endSubmitMsg').textContent = '';
  document.getElementById('endOverlay').classList.add('show');
  loadLeaderboard();
}

// =========================================================================
// SAVE / LOAD & NEW CAMPAIGN (FASTAPI BACKEND)
// =========================================================================
function initCampaign(seed = 2026, difficulty = 'standard') {
  // Clean runtime entities
  for (const t of towers) world.root.remove(t.vis.root);
  towers.length = 0;
  for (const en of enemies) world.root.remove(en.vis.group);
  enemies.length = 0;
  for (const p of projectiles) fxGroup.remove(p.mesh);
  projectiles.length = 0;
  for (const b of beams) fxGroup.remove(b.mesh);
  beams.length = 0;
  for (const pool of burnPools) fxGroup.remove(pool.mesh);
  burnPools.length = 0;

  state.seed = seed;
  state.difficulty = difficulty;
  state.maxWaves = difficulty === 'endless' ? 999 : 15;
  state.phase = 'build';
  state.wave = 1;
  state.energy = difficulty === 'hard' ? 230 : 260;
  state.nexusHp = difficulty === 'hard' ? 15 : 20;
  state.nexusMaxHp = state.nexusHp;
  state.score = 0;
  state.kills = 0;
  state.overdriveTimer = 0;
  state.selectedTower = null;
  state.focusEnemy = null;
  focusMarker.visible = false;
  state.modifiers = createDefaultModifiers();
  state.relics = [];
  state.skills.orbital.cd = 0;
  state.skills.emp.cd = 0;
  state.skills.overdrive.cd = 0;
  state.spawnQueue = [];

  world.generate(seed);
  selectTower(null);
  renderRelicBar();
  updateHUD();
  updateSkillButtons();
  showBanner(`🏰 浮岛种子 #${seed} 已部署 · 构建你的防线！`, 2200);
}

function serializeSnapshot() {
  return {
    seed: state.seed,
    difficulty: state.difficulty,
    wave: state.wave,
    energy: state.energy,
    nexusHp: state.nexusHp,
    nexusMaxHp: state.nexusMaxHp,
    score: state.score,
    kills: state.kills,
    relics: [...state.relics],
    towers: towers.map((t) => ({
      key: t.tile.key,
      type: t.type,
      level: t.level,
      branch: t.branch,
      invested: t.invested,
    })),
  };
}

function restoreSnapshot(snap) {
  initCampaign(snap.seed, snap.difficulty || 'standard');
  state.wave = snap.wave || 1;
  state.energy = snap.energy ?? 260;
  state.nexusHp = snap.nexusHp ?? 20;
  state.nexusMaxHp = snap.nexusMaxHp ?? 20;
  state.score = snap.score ?? 0;
  state.kills = snap.kills ?? 0;
  for (const rid of snap.relics || []) {
    applyRelicById(rid, false);
  }
  for (const td of snap.towers || []) {
    const tile = world.tiles.get(td.key);
    if (tile) {
      const placed = placeTower(tile, td.type, td.level || 1, td.branch || null, true);
      if (placed && td.invested) placed.invested = td.invested;
    }
  }
  updateHUD();
  showBanner(`📂 已恢复战局 · 第 ${state.wave} 波`, 2000);
}

async function refreshSavesList() {
  const listEl = document.getElementById('saveList');
  try {
    const res = await fetch('api/saves');
    if (!res.ok) return;
    const { saves } = await res.json();
    if (!saves.length) {
      listEl.innerHTML = '<div class="save-meta">暂无本地存档</div>';
      return;
    }
    listEl.innerHTML = '';
    for (const s of saves) {
      const row = document.createElement('div');
      row.className = 'save-item';
      row.innerHTML = `
        <div>
          <strong>${s.name}</strong>
          <div class="save-meta">Wave ${s.wave} · 种子 #${s.seed} · ${s.difficulty.toUpperCase()} · ${s.score} 分</div>
        </div>
        <div class="save-btns">
          <button class="icon-btn" data-load="${s.id}">读档</button>
          <button class="icon-btn" data-del="${s.id}">✕</button>
        </div>
      `;
      row.querySelector('[data-load]').addEventListener('click', () => {
        restoreSnapshot(s.snapshot);
        document.getElementById('saveOverlay').classList.remove('show');
      });
      row.querySelector('[data-del]').addEventListener('click', async () => {
        await fetch(`api/saves/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
        refreshSavesList();
      });
      listEl.appendChild(row);
    }
  } catch {
    listEl.innerHTML = '<div class="save-meta">存档读取失败</div>';
  }
}

async function loadLeaderboard() {
  const el = document.getElementById('lbList');
  try {
    const res = await fetch('api/leaderboard');
    if (!res.ok) return;
    const { scores } = await res.json();
    el.innerHTML = scores
      .slice(0, 8)
      .map(
        (s, idx) => `
      <div class="lb-row">
        <span class="rk">#${idx + 1}</span>
        <span>${s.commander} ${s.victory ? '👑' : ''}</span>
        <span class="sc">${Number(s.score).toLocaleString()}</span>
        <span class="wv">W${s.wave}</span>
      </div>`
      )
      .join('');
  } catch {
    el.innerHTML = '';
  }
}

// =========================================================================
// UI: BUILD DOCK, INSPECTOR, RAYCASTER INTERACTION
// =========================================================================
const buildDock = document.getElementById('buildDock');
Object.values(TOWER_DEFS).forEach((def) => {
  const btn = document.createElement('button');
  btn.className = 'build-btn' + (def.id === state.selectedBuild ? ' active' : '');
  btn.dataset.tower = def.id;
  btn.title = `${def.name} (${def.cost}⚡)：${def.desc}`;
  btn.innerHTML = `
    <span class="hotkey">${def.hotkey}</span>
    <span class="b-icon">${def.icon}</span>
    <span class="b-name">${def.name}</span>
    <span class="b-cost">${def.cost}⚡</span>
  `;
  btn.addEventListener('click', () => selectBuildMode(def.id));
  buildDock.appendChild(btn);
});

function selectBuildMode(towerId) {
  state.selectedBuild = state.selectedBuild === towerId ? null : towerId;
  state.activeSkill = null;
  skillRing.visible = false;
  if (state.selectedBuild) selectTower(null);
  document.querySelectorAll('.build-btn').forEach((b) => b.classList.toggle('active', b.dataset.tower === state.selectedBuild));
  document.querySelectorAll('.skill-btn').forEach((b) => b.classList.remove('active'));
  if (state.selectedBuild) {
    const def = TOWER_DEFS[state.selectedBuild];
    setTooltip(`${def.icon} <b>${def.name}</b>（${def.cost}⚡）：${def.desc}`);
  } else {
    setTooltip('💡 点击已有炮塔查看详情/升级，或选择下方建筑部署');
  }
}

function selectTower(tower) {
  state.selectedTower = tower;
  const insp = document.getElementById('inspector');
  if (!tower) {
    insp.classList.remove('show');
    if (!state.selectedBuild) rangeRing.visible = false;
    return;
  }

  state.selectedBuild = null;
  document.querySelectorAll('.build-btn').forEach((b) => b.classList.remove('active'));

  const def = TOWER_DEFS[tower.type];
  const stats = getTowerStats(tower);
  const branchInfo = tower.branch && def.branches ? def.branches[tower.branch] : null;
  document.getElementById('inspTitle').textContent = `${def.icon} ${branchInfo ? branchInfo.name : def.name} (LV.${tower.level})`;

  const badges = [];
  if (tower.tile.type === 'high' && def.range > 0) badges.push('<span class="badge-tag gold">🏔️ 高地加成</span>');
  if (tower.pylonBuffCount > 0 && def.range > 0) badges.push(`<span class="badge-tag violet">💠 信标增幅 ×${Math.min(2, tower.pylonBuffCount)}</span>`);
  if (tower.empTimer > 0) badges.push('<span class="badge-tag">⚡ EMP 瘫痪中</span>');
  document.getElementById('inspBadges').innerHTML = badges.join('');

  const statsEl = document.getElementById('inspStats');
  if (tower.type === 'extractor') {
    const waveInc = Math.round(def.incomePerWave * (1 + (tower.level - 1) * 0.7) * state.modifiers.extractorMul);
    statsEl.innerHTML = `
      <div><span>波次红利</span><b>+${waveInc}⚡</b></div>
      <div><span>持续产出</span><b>${(def.tricklePerSec * tower.level * state.modifiers.extractorMul).toFixed(1)}/s</b></div>
    `;
  } else if (tower.type === 'pylon') {
    statsEl.innerHTML = `
      <div><span>射速增幅</span><b>+${Math.round((def.buffRate + state.modifiers.pylonBonus) * 100)}%</b></div>
      <div><span>射程增幅</span><b>+${Math.round((def.buffRange + state.modifiers.pylonBonus * 0.5) * 100)}%</b></div>
    `;
  } else {
    statsEl.innerHTML = `
      <div><span>单发/秒伤</span><b>${Math.round(stats.damage)}</b></div>
      <div><span>有效射程</span><b>${stats.range.toFixed(1)}</b></div>
      <div><span>攻击频率</span><b>${stats.fireRate.toFixed(2)}/s</b></div>
      <div><span>累计输出</span><b>${Math.round(tower.totalDmg)}</b></div>
    `;
  }

  const actionsEl = document.getElementById('inspActions');
  actionsEl.innerHTML = '';
  if (tower.type !== 'wall' && tower.level === 1) {
    const cost = Math.round(def.cost * 0.9);
    const btn = document.createElement('button');
    btn.className = 'up-btn';
    btn.disabled = state.energy < cost;
    btn.innerHTML = `⬆️ 升级至 LV.2（${cost}⚡）<small>基础威力 +58%、射程 +10%、射速 +14%</small>`;
    btn.addEventListener('click', () => upgradeTower(tower));
    actionsEl.appendChild(btn);
  } else if (tower.type !== 'wall' && tower.level === 2) {
    const cost = Math.round(def.cost * 1.45);
    if (def.branches) {
      for (const [bKey, bInfo] of Object.entries(def.branches)) {
        const btn = document.createElement('button');
        btn.className = 'up-btn';
        btn.disabled = state.energy < cost;
        btn.innerHTML = `🌟 专精进化：${bInfo.name}（${cost}⚡）<small>${bInfo.desc}</small>`;
        btn.addEventListener('click', () => upgradeTower(tower, bKey));
        actionsEl.appendChild(btn);
      }
    } else {
      const btn = document.createElement('button');
      btn.className = 'up-btn';
      btn.disabled = state.energy < cost;
      btn.innerHTML = `⬆️ 升级至 LV.3 MAX（${cost}⚡）<small>大幅提升核心效能</small>`;
      btn.addEventListener('click', () => upgradeTower(tower));
      actionsEl.appendChild(btn);
    }
  }

  const sellBtn = document.createElement('button');
  sellBtn.className = 'sell-btn';
  sellBtn.textContent = `🗑️ 拆除回收 (+${Math.round(tower.invested * 0.75)}⚡)`;
  sellBtn.addEventListener('click', () => sellTower(tower));
  actionsEl.appendChild(sellBtn);

  // Show range ring around selected tower
  if (stats.range > 0) {
    rangeRing.scale.setScalar(stats.range);
    rangeRing.position.set(tower.tile.x, tower.tile.surfaceY + 0.16, tower.tile.z);
    rangeRing.visible = true;
  } else {
    rangeRing.visible = false;
  }
  insp.classList.add('show');
}

function updateHUD() {
  document.getElementById('hudEnergy').textContent = Math.floor(state.energy);
  document.getElementById('hudHp').textContent = `${state.nexusHp} / ${state.nexusMaxHp}`;
  document.getElementById('hudWave').textContent = state.difficulty === 'endless' ? `${state.wave} / ∞` : `${state.wave} / ${state.maxWaves}`;
  document.getElementById('hudScore').textContent = state.score.toLocaleString();

  const waveBtn = document.getElementById('btnStartWave');
  waveBtn.disabled = state.phase !== 'build';
  waveBtn.textContent = state.phase === 'wave' ? `⚔️ 第 ${state.wave} 波激战中...` : `⚔️ 发起第 ${state.wave} 波 [Space]`;

  document.getElementById('hudPhase').textContent =
    state.phase === 'build' ? '筹备期 · 自由迷宫建造' : state.phase === 'wave' ? `战斗期 · 剩余敌军 ${enemies.length + state.spawnQueue.length}` : '选择科技遗物';

  document.querySelectorAll('.build-btn').forEach((b) => {
    const def = TOWER_DEFS[b.dataset.tower];
    b.classList.toggle('cant-afford', state.energy < def.cost);
  });
}

function updateSkillButtons() {
  ['orbital', 'emp', 'overdrive'].forEach((k) => {
    const sk = state.skills[k];
    const btn = document.getElementById(k === 'orbital' ? 'skOrbital' : k === 'emp' ? 'skEmp' : 'skOverdrive');
    const cdEl = document.getElementById(k === 'orbital' ? 'cdOrbital' : k === 'emp' ? 'cdEmp' : 'cdOverdrive');
    btn.disabled = sk.cd > 0;
    btn.classList.toggle('active', state.activeSkill === k);
    cdEl.textContent = sk.cd > 0 ? `${Math.ceil(sk.cd)}s` : '就绪';
  });
}

// Raycaster Hover & Click
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

function getHitTile(e) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);

  // Check enemy priority click first when not placing a skill
  if (!state.activeSkill && !state.selectedBuild && enemies.length > 0) {
    const enemyHits = raycaster.intersectObjects(enemies.map((en) => en.vis.group), true);
    if (enemyHits.length > 0 && enemyHits[0].object.userData.enemyRef) {
      return { enemy: enemyHits[0].object.userData.enemyRef, tile: null };
    }
  }

  const hits = raycaster.intersectObjects(world.tileMeshes, false);
  if (hits.length > 0) {
    return { tile: world.tiles.get(hits[0].object.userData.tileKey), point: hits[0].point, enemy: null };
  }
  return { tile: null, enemy: null };
}

renderer.domElement.addEventListener('pointermove', (e) => {
  const res = getHitTile(e);
  const tile = res.tile;
  state.hoveredTile = tile;

  if (state.activeSkill && tile) {
    skillRing.visible = true;
    skillRing.position.set(tile.x, tile.surfaceY + 0.22, tile.z);
    skillRing.material.color.setHex(state.activeSkill === 'orbital' ? 0xf43f5e : 0x67e8f9);
    hoverHexRing.visible = false;
    world.showPreviewPaths(null);
    return;
  }
  skillRing.visible = false;

  if (state.selectedBuild && tile) {
    const def = TOWER_DEFS[state.selectedBuild];
    const check = world.canPlaceAt(tile, state.selectedBuild, enemies.filter((en) => !en.flying));
    hoverHexRing.visible = true;
    hoverHexRing.position.set(tile.x, tile.surfaceY + 0.14, tile.z);
    hoverHexRing.material.color.setHex(check.ok && state.energy >= def.cost ? 0x34d399 : 0xf43f5e);

    if (check.ok && def.range > 0) {
      const bonus = tile.type === 'high' ? 1 + state.modifiers.highRangeBonus : 1;
      rangeRing.scale.setScalar(def.range * bonus);
      rangeRing.position.set(tile.x, tile.surfaceY + 0.16, tile.z);
      rangeRing.visible = true;
    } else if (!state.selectedTower) {
      rangeRing.visible = false;
    }
    // Live A* rerouted path preview!
    world.showPreviewPaths(check.ok ? check.paths : null);
    if (!check.ok) setTooltip(`❌ ${check.reason}`, true);
    else if (tile.type === 'high' && def.range > 0) setTooltip(`🏔️ 高地岩台：部署 ${def.name} 获得 +${Math.round(state.modifiers.highRangeBonus * 100)}% 射程与伤害加成！`);
    else setTooltip(`${def.icon} 左键点击部署 ${def.name}（${def.cost}⚡）`);
  } else {
    hoverHexRing.visible = false;
    world.showPreviewPaths(null);
  }
});

renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.button === 2) {
    // Right-click cancels build / skill mode
    if (state.selectedBuild || state.activeSkill) {
      state.selectedBuild = null;
      state.activeSkill = null;
      hoverHexRing.visible = false;
      skillRing.visible = false;
      world.showPreviewPaths(null);
      document.querySelectorAll('.build-btn, .skill-btn').forEach((b) => b.classList.remove('active'));
    }
    return;
  }
  if (e.button !== 0) return;
  audio.unlock();

  const res = getHitTile(e);
  if (state.activeSkill && res.tile) {
    if (state.activeSkill === 'orbital') castOrbitalStrike(res.tile.x, res.tile.surfaceY, res.tile.z);
    else if (state.activeSkill === 'emp') castEmpFreeze(res.tile.x, res.tile.surfaceY, res.tile.z);
    return;
  }

  if (res.enemy) {
    state.focusEnemy = res.enemy;
    focusMarker.visible = true;
    spawnPopup(res.enemy.x, res.enemy.y + 2.0, res.enemy.z, '🎯 集火目标', '#facc15');
    return;
  }

  const tile = res.tile;
  if (!tile) {
    selectTower(null);
    return;
  }

  if (tile.building) {
    selectTower(tile.building);
    return;
  }

  if (state.selectedBuild) {
    placeTower(tile, state.selectedBuild);
  } else {
    selectTower(null);
  }
});

// Button & Hotkey Bindings
document.getElementById('btnStartWave').addEventListener('click', startNextWave);
document.getElementById('btnCloseInsp').addEventListener('click', () => selectTower(null));

document.getElementById('btnSpeed').addEventListener('click', (e) => {
  state.speedMul = state.speedMul === 1 ? 2 : 1;
  e.currentTarget.textContent = `${state.speedMul}×`;
  e.currentTarget.classList.toggle('active', state.speedMul === 2);
});

document.getElementById('btnSound').addEventListener('click', (e) => {
  audio.unlock();
  const on = audio.toggle();
  e.currentTarget.textContent = on ? '🔊' : '🔇';
  e.currentTarget.classList.toggle('active', on);
});

document.getElementById('skOrbital').addEventListener('click', () => {
  if (state.skills.orbital.cd > 0) return;
  state.activeSkill = state.activeSkill === 'orbital' ? null : 'orbital';
  state.selectedBuild = null;
  document.querySelectorAll('.build-btn').forEach((b) => b.classList.remove('active'));
  updateSkillButtons();
  setTooltip('☄️ 点击岛屿任意位置召唤轨道离子天罚！');
});

document.getElementById('skEmp').addEventListener('click', () => {
  if (state.skills.emp.cd > 0) return;
  state.activeSkill = state.activeSkill === 'emp' ? null : 'emp';
  state.selectedBuild = null;
  document.querySelectorAll('.build-btn').forEach((b) => b.classList.remove('active'));
  updateSkillButtons();
  setTooltip('❄️ 点击岛屿任意位置释放 EMP 静滞冻结！');
});

document.getElementById('skOverdrive').addEventListener('click', castGlobalOverdrive);

// Save/Load Modal
document.getElementById('btnSaveModal').addEventListener('click', () => {
  document.getElementById('saveNameInput').value = `第${state.wave}波 · 种子#${state.seed}`;
  document.getElementById('seedInput').value = state.seed;
  refreshSavesList();
  document.getElementById('saveOverlay').classList.add('show');
});
document.getElementById('btnCloseSave').addEventListener('click', () => {
  document.getElementById('saveOverlay').classList.remove('show');
});
document.getElementById('btnDoSave').addEventListener('click', async () => {
  const name = (document.getElementById('saveNameInput').value || `Wave ${state.wave}`).trim();
  const res = await fetch('api/saves', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      seed: state.seed,
      wave: state.wave,
      difficulty: state.difficulty,
      score: state.score,
      snapshot: serializeSnapshot(),
    }),
  });
  if (res.ok) {
    showBanner('💾 战局进度已保存至本地后端！', 1600);
    refreshSavesList();
  }
});

let chosenDiff = 'standard';
document.querySelectorAll('.diff-btn').forEach((b) => {
  b.addEventListener('click', () => {
    document.querySelectorAll('.diff-btn').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    chosenDiff = b.dataset.diff;
  });
});
document.getElementById('btnRandSeed').addEventListener('click', () => {
  document.getElementById('seedInput').value = Math.floor(1000 + Math.random() * 89999);
});
document.getElementById('btnNewCampaign').addEventListener('click', () => {
  const seed = parseInt(document.getElementById('seedInput').value, 10) || 2026;
  document.getElementById('saveOverlay').classList.remove('show');
  initCampaign(seed, chosenDiff);
});

document.getElementById('btnSubmitScore').addEventListener('click', async () => {
  const commander = (document.getElementById('commanderInput').value || 'COMMANDER').trim();
  const res = await fetch('api/leaderboard', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      commander,
      score: state.score,
      wave: state.wave,
      difficulty: state.difficulty,
      victory: state.nexusHp > 0,
      relics: state.relics.length,
    }),
  });
  if (res.ok) {
    const data = await res.json();
    document.getElementById('endSubmitMsg').textContent = `🏆 已上榜！当前排名第 #${data.rank} 名`;
    loadLeaderboard();
  }
});
document.getElementById('btnPlayAgain').addEventListener('click', () => {
  document.getElementById('endOverlay').classList.remove('show');
  initCampaign(Math.floor(1000 + Math.random() * 89999), state.difficulty);
});

window.addEventListener('keydown', (e) => {
  if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
  const keyMap = { Digit1: 'wall', Digit2: 'extractor', Digit3: 'pulse', Digit4: 'prism', Digit5: 'cryo', Digit6: 'mortar', Digit7: 'pylon' };
  if (keyMap[e.code]) selectBuildMode(keyMap[e.code]);
  else if (e.code === 'Space') { e.preventDefault(); startNextWave(); }
  else if (e.code === 'KeyQ') document.getElementById('skOrbital').click();
  else if (e.code === 'KeyW') document.getElementById('skEmp').click();
  else if (e.code === 'KeyE') castGlobalOverdrive();
  else if (e.code === 'Escape') {
    state.selectedBuild = null;
    state.activeSkill = null;
    selectTower(null);
    document.querySelectorAll('.build-btn, .skill-btn').forEach((b) => b.classList.remove('active'));
  }
});

// =========================================================================
// MAIN SIMULATION & RENDER LOOP
// =========================================================================
const boltGeo = new THREE.SphereGeometry(0.18, 8, 8);
const shellGeo = new THREE.SphereGeometry(0.32, 10, 10);

function updateSimulation(dt) {
  // Smooth Day (Build) <-> Dramatic Twilight (Wave) lighting while keeping silhouettes razor sharp
  const targetNight = state.phase === 'wave' ? 1.0 : 0.0;
  sunLight.intensity = THREE.MathUtils.lerp(sunLight.intensity, targetNight ? 1.85 : 2.45, dt * 1.8);
  hemiLight.intensity = THREE.MathUtils.lerp(hemiLight.intensity, targetNight ? 1.05 : 1.35, dt * 1.8);
  bloomPass.strength = THREE.MathUtils.lerp(bloomPass.strength, targetNight ? 0.68 : 0.45, dt * 1.8);
  const bgTarget = new THREE.Color(targetNight ? 0x071024 : 0x0e1f3e);
  scene.background.lerp(bgTarget, dt * 1.6);
  scene.fog.color.copy(scene.background);

  // Skill cooldowns & Overdrive
  if (state.overdriveTimer > 0) state.overdriveTimer = Math.max(0, state.overdriveTimer - dt);
  for (const k of ['orbital', 'emp', 'overdrive']) {
    if (state.skills[k].cd > 0) state.skills[k].cd = Math.max(0, state.skills[k].cd - dt);
  }
  updateSkillButtons();

  // Wave spawner + Crystal Extractor passive trickle
  if (state.phase === 'wave') {
    if (state.spawnQueue.length > 0) {
      state.spawnTimer -= dt;
      if (state.spawnTimer <= 0) {
        const next = state.spawnQueue.shift();
        spawnEnemy(next.kind, next.portalIdx, next.hpScale);
        state.spawnTimer = next.delay;
      }
    }

    // Passive energy trickle from Crystal Extractors during combat
    state.trickleAccum += dt;
    if (state.trickleAccum >= 1.0) {
      state.trickleAccum -= 1.0;
      let gain = 0;
      for (const t of towers) {
        if (t.type === 'extractor') gain += TOWER_DEFS.extractor.tricklePerSec * t.level * state.modifiers.extractorMul;
      }
      if (gain > 0) {
        state.energy += gain;
        updateHUD();
      }
    }

    if (state.spawnQueue.length === 0 && enemies.length === 0) {
      onWaveCleared();
    }
  }

  // Update Enemies
  for (let i = enemies.length - 1; i >= 0; i--) {
    const en = enemies[i];
    if (en.dead) continue;

    // Face HP bars toward camera
    en.vis.barBg.quaternion.copy(camera.quaternion);
    en.vis.hpFill.scale.x = Math.max(0.001, en.hp / en.maxHp);
    en.vis.hpFill.position.x = -((1 - en.vis.hpFill.scale.x) * (en.vis.barWidth - 0.06)) * 0.5;
    if (en.vis.shFill && en.maxShield > 0) {
      const sr = Math.max(0, en.shield / en.maxShield);
      en.vis.shFill.visible = sr > 0.01;
      en.vis.shFill.scale.x = Math.max(0.001, sr);
      if (en.vis.shieldBubble) en.vis.shieldBubble.visible = sr > 0.01;
    }

    // Shield regen if not recently hit
    if (en.maxShield > 0) {
      en.shieldRegenDelay -= dt;
      if (en.shieldRegenDelay <= 0 && en.shield < en.maxShield) {
        en.shield = Math.min(en.maxShield, en.shield + en.maxShield * 0.14 * dt);
      }
    }

    if (en.slowTimer > 0) {
      en.slowTimer -= dt;
      if (en.slowTimer <= 0) {
        en.slowFactor = 1.0;
        en.vulnMul = 1.0;
      }
    }

    if (en.stunTimer > 0) {
      en.stunTimer -= dt;
      continue;
    }

    // Phase Blinker periodic warp forward!
    if (en.kind === 'blinker' && !en.flying) {
      en.blinkTimer -= dt;
      if (en.blinkTimer <= 0 && en.pathIdx < en.path.length - 2) {
        en.blinkTimer = 4.6;
        en.pathIdx = Math.min(en.path.length - 1, en.pathIdx + 2);
        const dest = en.path[en.pathIdx];
        spawnSparks(en.x, en.y + 0.8, en.z, 0xc084fc, 10, 7);
        en.x = dest.x;
        en.z = dest.z;
        en.currentTileKey = dest.key;
        spawnSparks(en.x, en.y + 0.8, en.z, 0xc084fc, 10, 7);
      }
    }

    // Siege Behemoth Boss EMP pulse disables nearest tower briefly!
    if (en.kind === 'boss') {
      en.empCastTimer -= dt;
      if (en.empCastTimer <= 0) {
        en.empCastTimer = 7.2;
        spawnSparks(en.x, en.y + 1.4, en.z, 0xf43f5e, 24, 14);
        let stunned = 0;
        for (const t of towers) {
          if (t.type === 'wall' || t.type === 'extractor' || stunned >= 2) continue;
          if (Math.hypot(t.tile.x - en.x, t.tile.z - en.z) < 7.2) {
            t.empTimer = 3.2;
            stunned++;
            spawnPopup(t.tile.x, t.tile.surfaceY + 2.0, t.tile.z, '⚡ 被 Boss EMP 瘫痪!', '#f43f5e');
          }
        }
      }
    }

    // Move along path
    const targetTile = en.path[en.pathIdx];
    if (!targetTile) continue;
    const dx = targetTile.x - en.x;
    const dz = targetTile.z - en.z;
    const dist = Math.hypot(dx, dz);
    const step = en.speed * en.slowFactor * dt;

    if (dist <= step) {
      en.x = targetTile.x;
      en.z = targetTile.z;
      en.currentTileKey = targetTile.key;
      en.pathIdx++;
      if (en.pathIdx >= en.path.length) {
        // Reached Aether Nexus!
        state.nexusHp = Math.max(0, state.nexusHp - en.nexusDmg);
        state.shake = 0.7;
        audio.playError();
        spawnPopup(0, 3.2, 0, `-${en.nexusDmg} 核心生命!`, '#f43f5e');
        world.root.remove(en.vis.group);
        enemies.splice(i, 1);
        updateHUD();
        if (state.nexusHp <= 0) endCampaign(false);
        continue;
      }
    } else {
      en.x += (dx / dist) * step;
      en.z += (dz / dist) * step;
      en.vis.group.rotation.y = Math.atan2(dx, dz);
    }

    const bob = en.flying ? Math.sin(state.time * 4.5 + i) * 0.25 : 0;
    en.vis.group.position.set(en.x, en.y + bob, en.z);
  }

  // Update Focus Target Marker
  if (state.focusEnemy && !state.focusEnemy.dead) {
    focusMarker.visible = true;
    focusMarker.position.set(state.focusEnemy.x, state.focusEnemy.y + 0.15, state.focusEnemy.z);
    focusMarker.rotation.z += dt * 3.0;
  } else {
    focusMarker.visible = false;
  }

  // Update Towers & Combat Firing
  for (const t of towers) {
    if (t.vis.spinner) t.vis.spinner.rotation.y += dt * (t.type === 'prism' ? 1.8 + t.lockTime * 1.4 : 1.3);
    if (t.empTimer > 0) {
      t.empTimer -= dt;
      continue;
    }

    const def = TOWER_DEFS[t.type];
    if (def.range <= 0) continue;
    const stats = getTowerStats(t);
    t.cooldown = Math.max(0, t.cooldown - dt);

    // Pick best target in range (priority focus target first, then closest to Nexus)
    const findTarget = (exclude = null) => {
      if (
        state.focusEnemy &&
        !state.focusEnemy.dead &&
        state.focusEnemy !== exclude &&
        (!state.focusEnemy.flying || def.canTargetAir) &&
        Math.hypot(state.focusEnemy.x - t.tile.x, state.focusEnemy.z - t.tile.z) <= stats.range
      ) {
        return state.focusEnemy;
      }
      let best = null;
      let bestRem = Infinity;
      for (const en of enemies) {
        if (en.dead || en === exclude) continue;
        if (en.flying && !def.canTargetAir) continue;
        const d = Math.hypot(en.x - t.tile.x, en.z - t.tile.z);
        if (d <= stats.range) {
          const rem = en.path.length - en.pathIdx;
          if (rem < bestRem) {
            bestRem = rem;
            best = en;
          }
        }
      }
      return best;
    };

    if (t.type === 'prism') {
      // Continuous ramping laser beam!
      if (!t.lockTarget || t.lockTarget.dead || Math.hypot(t.lockTarget.x - t.tile.x, t.lockTarget.z - t.tile.z) > stats.range) {
        t.lockTarget = findTarget();
        t.lockTime = 0;
      }
      if (t.lockTarget) {
        t.lockTime = Math.min(4.5, t.lockTime + dt);
        const maxRamp = t.branch === 'overburn' ? 6.0 : 4.2;
        const ramp = 1 + (maxRamp - 1) * (t.lockTime / 4.5);
        const dps = stats.damage * ramp * dt;
        const p1 = new THREE.Vector3(t.tile.x, t.tile.surfaceY + 1.95, t.tile.z);
        const p2 = new THREE.Vector3(t.lockTarget.x, t.lockTarget.y + 0.75, t.lockTarget.z);
        spawnBeam(p1, p2, t.vis.accentHex, 0.045, 0.14);
        if (Math.random() < dt * 16) {
          vfx.emitBurst(p2.x, p2.y, p2.z, t.vis.accentHex, 2, { speed: 5.5, size: 0.48, life: 0.3 });
        }
        applyDamage(t.lockTarget, dps, t, { shieldBonus: t.branch === 'overburn' ? 2.2 : 1.5, noCrit: true, canChain: Math.random() < dt * 2.5 });

        // Splitbeam branch locks a second target simultaneously!
        if (t.branch === 'splitbeam') {
          const sec = findTarget(t.lockTarget);
          if (sec) {
            spawnBeam(p1, new THREE.Vector3(sec.x, sec.y + 0.75, sec.z), 0xe879f9, 0.06);
            applyDamage(sec, dps * 0.72, t, { shieldBonus: 1.5, noCrit: true });
          }
        }
      }
      continue;
    }

    if (t.cooldown > 0) continue;

    if (t.type === 'cryo') {
      const inRange = enemies.filter((en) => !en.dead && Math.hypot(en.x - t.tile.x, en.z - t.tile.z) <= stats.range);
      if (inRange.length > 0) {
        t.cooldown = 1 / stats.fireRate;
        audio.playCryo();
        vfx.spawnShockwave(t.tile.x, t.tile.surfaceY + 0.12, t.tile.z, stats.range, t.vis.accentHex, 0.45);
        vfx.emitBurst(t.tile.x, t.tile.surfaceY + 1.4, t.tile.z, t.vis.accentHex, 20, { speed: 7, size: 0.72, gravity: 4 });

        const slowVal = t.branch === 'blizzard' ? 0.35 : def.slowFactor;
        const vuln = t.branch === 'shatter' ? 1.55 : 1.3;
        for (const en of inRange) {
          en.slowTimer = Math.max(en.slowTimer, def.slowDuration);
          en.slowFactor = Math.min(en.slowFactor, slowVal);
          en.vulnMul = Math.max(en.vulnMul, vuln);
          if (t.branch === 'shatter') en.shatterBlast = true;
          applyDamage(en, stats.damage, t);
        }
      }
      continue;
    }

    const target = findTarget();
    if (!target) continue;

    // Rotate turret toward target
    if (t.vis.turretHead) {
      t.vis.turretHead.rotation.y = Math.atan2(target.x - t.tile.x, target.z - t.tile.z);
    }

    t.cooldown = 1 / stats.fireRate;
    const muzzle = new THREE.Vector3(t.tile.x, t.tile.surfaceY + 1.25, t.tile.z);

    if (t.type === 'pulse') {
      audio.playPulseShot(t.branch === 'railgun');
      if (t.branch === 'railgun') {
        // Instant penetrating electromagnetic sniper beam!
        spawnBeam(muzzle, new THREE.Vector3(target.x, target.y + 0.75, target.z), 0x7dd3fc, 0.22);
        applyDamage(target, stats.damage, t, { shieldBonus: 1.35, canChain: true });
        spawnSparks(target.x, target.y + 0.8, target.z, 0x7dd3fc, 10, 10);
      } else {
        const mesh = new THREE.Mesh(boltGeo, new THREE.MeshBasicMaterial({ color: t.vis.accentHex }));
        mesh.position.copy(muzzle);
        fxGroup.add(mesh);
        projectiles.push({ kind: 'bolt', mesh, x: muzzle.x, y: muzzle.y, z: muzzle.z, target, speed: 34, dmg: stats.damage, tower: t });
      }
    } else if (t.type === 'mortar') {
      audio.playPulseShot(true);
      const mesh = new THREE.Mesh(shellGeo, new THREE.MeshBasicMaterial({ color: t.vis.accentHex }));
      mesh.position.copy(muzzle);
      fxGroup.add(mesh);
      const splash = def.splashRadius * (t.branch === 'thermobaric' ? 1.45 : 1.0);
      projectiles.push({
        kind: 'mortar',
        mesh,
        sx: muzzle.x,
        sy: muzzle.y,
        sz: muzzle.z,
        tx: target.x,
        ty: target.y + 0.3,
        tz: target.z,
        prog: 0,
        dur: 0.72,
        dmg: stats.damage,
        splash,
        tower: t,
      });
    }
  }

  // Update Projectiles
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const p = projectiles[i];
    if (p.kind === 'bolt') {
      if (p.target.dead) {
        fxGroup.remove(p.mesh);
        projectiles.splice(i, 1);
        continue;
      }
      const dx = p.target.x - p.x;
      const dy = p.target.y + 0.6 - p.y;
      const dz = p.target.z - p.z;
      const d = Math.hypot(dx, dy, dz);
      const step = p.speed * dt;
      if (d <= step + 0.45) {
        applyDamage(p.target, p.dmg, p.tower, { canChain: true });
        if (state.modifiers.knockbackChance > 0 && !p.target.dead && !p.target.flying && Math.random() < state.modifiers.knockbackChance) {
          p.target.pathIdx = Math.max(1, p.target.pathIdx - 1);
        }
        fxGroup.remove(p.mesh);
        projectiles.splice(i, 1);
      } else {
        p.x += (dx / d) * step;
        p.y += (dy / d) * step;
        p.z += (dz / d) * step;
        p.mesh.position.set(p.x, p.y, p.z);
      }
    } else if (p.kind === 'mortar') {
      p.prog += dt / p.dur;
      if (p.prog >= 1) {
        audio.playMortarBoom();
        vfx.spawnShockwave(p.tx, p.ty + 0.1, p.tz, p.splash * 1.05, 0xf97316, 0.45);
        vfx.emitBurst(p.tx, p.ty + 0.6, p.tz, 0xf97316, 32, { speed: 12, size: 0.88, life: 0.65, upward: 7 });
        vfx.emitBurst(p.tx, p.ty + 0.6, p.tz, 0xfef08a, 14, { speed: 7, size: 0.72, life: 0.45, upward: 8 });
        for (const en of [...enemies]) {
          if (!en.flying && Math.hypot(en.x - p.tx, en.z - p.tz) <= p.splash) {
            applyDamage(en, p.dmg, p.tower, { isMortar: true });
          }
        }
        // Leave glowing burning plasma pool!
        const poolMesh = new THREE.Mesh(
          new THREE.CircleGeometry(p.splash * 0.75, 24),
          new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.42, side: THREE.DoubleSide })
        );
        poolMesh.rotation.x = -Math.PI / 2;
        poolMesh.position.set(p.tx, p.ty + 0.12, p.tz);
        fxGroup.add(poolMesh);
        burnPools.push({
          mesh: poolMesh,
          x: p.tx,
          z: p.tz,
          r: p.splash * 0.78,
          dps: p.dmg * (p.tower.branch === 'thermobaric' ? 0.45 : 0.22),
          life: 3.0,
          tower: p.tower,
        });

        fxGroup.remove(p.mesh);
        projectiles.splice(i, 1);
      } else {
        const t = p.prog;
        const arcH = 4 * t * (1 - t) * 7.5;
        p.mesh.position.set(
          THREE.MathUtils.lerp(p.sx, p.tx, t),
          THREE.MathUtils.lerp(p.sy, p.ty, t) + arcH,
          THREE.MathUtils.lerp(p.sz, p.tz, t)
        );
        if (Math.random() < 0.75) {
          vfx.emitBurst(p.mesh.position.x, p.mesh.position.y, p.mesh.position.z, 0xfb923c, 1, { speed: 1.2, size: 0.45, life: 0.28, gravity: 2, upward: 0.5 });
        }
      }
    }
  }

  // Update Burning Ground Pools
  for (let i = burnPools.length - 1; i >= 0; i--) {
    const bp = burnPools[i];
    bp.life -= dt;
    bp.mesh.material.opacity = Math.min(0.45, bp.life * 0.2);
    for (const en of [...enemies]) {
      if (!en.flying && Math.hypot(en.x - bp.x, en.z - bp.z) <= bp.r) {
        applyDamage(en, bp.dps * dt, bp.tower, { noCrit: true, isMortar: true });
      }
    }
    if (bp.life <= 0) {
      fxGroup.remove(bp.mesh);
      burnPools.splice(i, 1);
    }
  }

  // Update Transient Beams & Sparks
  for (let i = beams.length - 1; i >= 0; i--) {
    const b = beams[i];
    b.life -= dt;
    const ratio = Math.max(0, b.life / b.maxLife);
    b.mesh.material.opacity = ratio * 0.9;
    if (b.shrink) b.mesh.scale.set(ratio, 1, ratio);
    if (b.life <= 0) {
      fxGroup.remove(b.mesh);
      beams.splice(i, 1);
    }
  }
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    p.vy -= 18 * dt;
    p.mesh.position.x += p.vx * dt;
    p.mesh.position.y = Math.max(0.2, p.mesh.position.y + p.vy * dt);
    p.mesh.position.z += p.vz * dt;
    p.mesh.scale.setScalar(Math.max(0.01, p.life / p.maxLife));
    if (p.life <= 0) {
      fxGroup.remove(p.mesh);
      particles.splice(i, 1);
    }
  }
}

// =========================================================================
// MAIN RAF LOOP
// =========================================================================
let lastTime = performance.now();
let frames = 0;
let fpsAccum = 0;

function animate(now) {
  requestAnimationFrame(animate);
  const rawDt = Math.min(0.04, (now - lastTime) / 1000);
  lastTime = now;

  frames++;
  fpsAccum += rawDt;
  if (fpsAccum >= 0.5) {
    document.getElementById('hudFps').textContent = `${Math.round(frames / fpsAccum)} FPS`;
    frames = 0;
    fpsAccum = 0;
  }

  const dt = rawDt * state.speedMul;
  state.time += dt;

  controls.update();
  if (state.shake > 0) {
    camera.position.x += (Math.random() - 0.5) * state.shake * 0.5;
    camera.position.z += (Math.random() - 0.5) * state.shake * 0.5;
    state.shake = Math.max(0, state.shake - rawDt * 2.5);
  }

  world.animateProps(state.time);
  vfx.update(dt, state.time);
  if (state.phase === 'build' || state.phase === 'wave') {
    updateSimulation(dt);
  }

  composer.render();
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  vfx.setPixelRatio(renderer.getPixelRatio());
});

initCampaign(2026, 'standard');
requestAnimationFrame(animate);
