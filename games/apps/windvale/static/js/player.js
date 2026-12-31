/* 云野纪 · WINDVALE — 玩家模块
 * 第三人称角色控制：移动/跳跃/滑翔/冲刺/剑术/技能 + 环绕相机 + 防卡死。
 */
import * as THREE from 'three';
import { buildHero } from './assets.js';
import { terrainHeight, terrainSlope, WATER_LEVEL } from './world.js';
import { damageEnemy, firePlayerProjectile, spawnFrostTrap, spawnArrowRain, spawnMeteorBlackhole } from './combat.js';
import { WEAPON_SKILLS } from './rpg.js';
import { fxSwing, fxWhirl, fxDashStart, fxDashTrail, fxDashEnd, fxHeal, fxSlamStart, fxSlamLand, ring, sparks } from './vfx.js';

const GRAVITY = 30;
const WALK = 8.2, SPRINT = 13.5;
const JUMP_V = 11.5;
const GLIDE_FALL = 3.2;
const MAX_SLOPE = 1.12;        // 超过此坡度不可攀爬，沿等高线滑行
const BOUND = 430;             // 世界边界（大地图）

export const SKILLS = {
  whirl: { max: 6,  key: 'Q', name: '旋风斩' },
  dash:  { max: 3,  key: 'K', name: '疾风突进' },
  heal:  { max: 22, key: 'V', name: '风之祝福' },
  slam:  { max: 12, key: 'T', name: '裂空坠' },
};

export function initPlayer(G) {
  const { group, parts } = buildHero();
  const spawn = findSpawn();
  group.position.set(spawn.x, terrainHeight(spawn.x, spawn.z), spawn.z);
  G.scene.add(group);

  // 脚底接触阴影（软圆斑），让角色在任何光照角度下都有"贴地感"
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const cx = cv.getContext('2d');
  const grad = cx.createRadialGradient(32, 32, 2, 32, 32, 32);
  grad.addColorStop(0, 'rgba(0,0,0,0.55)');
  grad.addColorStop(0.6, 'rgba(0,0,0,0.25)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  cx.fillStyle = grad; cx.fillRect(0, 0, 64, 64);
  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(1.8, 1.8).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    })
  );
  blob.renderOrder = 2;
  G.scene.add(blob);

  const wings = buildWings();
  group.add(wings.group);

  const lantern = buildLantern();
  group.add(lantern.group);

  // 星辰护盾球（法师 V 技能特效）
  const shieldMesh = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1.35, 1),
    new THREE.MeshBasicMaterial({
      color: 0xc084fc, wireframe: true, transparent: true, opacity: 0.55,
      blending: THREE.AdditiveBlending, depthWrite: false,
    })
  );
  shieldMesh.position.y = 1.05;
  shieldMesh.visible = false;
  group.add(shieldMesh);

  G.player = {
    blob, wings, wingK: 0,
    lantern, lanternAuto: true, lanternOn: false, lanternK: 0,
    shieldMesh, shieldT: 0, shieldTick: 0,
    hawkT: 0, burstQ: 0, burstTick: 0, combo: 0, comboT: 0,
    bowDrawT: -1, bowPending: null,
    group, parts,
    vel: new THREE.Vector3(),
    yaw: 0,
    onGround: true,
    gliding: false,
    hp: 100, maxHp: 100,
    stamina: 100, maxStamina: 100,
    attackT: 99, attackCd: 0,
    hurtCd: 0, regenDelay: 0,
    walkPhase: 0,
    spawn: { ...spawn },
    respawnPoint: { ...spawn },
    dead: false,
    // 技能状态
    cds: { whirl: 0, dash: 0, heal: 0, slam: 0 },
    spinT: 0, dashT: 0, dashDir: new THREE.Vector3(0, 0, 1),
    slamming: false,
    // 防卡死
    stuckT: 0, lastX: spawn.x, lastZ: spawn.z,
  };

  G.camera3 = {
    yaw: Math.PI * 0.25, pitch: 0.42, dist: 8.5,
    pos: new THREE.Vector3(), shake: 0,
  };
  G.camera3.pos.copy(camTarget(G));
}

/* 滑翔之翼：每侧 6 片羽翼呈扇形展开，带微光 */
function buildWings() {
  const root = new THREE.Group();
  root.position.set(0, 1.3, -0.2);
  const featherMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, emissive: 0x8fd8ff, emissiveIntensity: 0.22,
    flatShading: true, roughness: 0.6, side: THREE.DoubleSide, transparent: true, opacity: 0.95,
  });
  const glow = new THREE.MeshBasicMaterial({
    color: 0x9fe4ff, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending,
    depthWrite: false, side: THREE.DoubleSide, fog: false,
  });
  const sides = [];
  for (const s of [1, -1]) {
    const wing = new THREE.Group();
    wing.scale.x = s;                         // 左翼镜像
    for (let i = 0; i < 6; i++) {
      const L = 1.55 - i * 0.14;
      const geo = new THREE.BoxGeometry(L, 0.025, 0.2 - i * 0.012).translate(L / 2, 0, 0);
      const f = new THREE.Mesh(geo, featherMat);
      f.rotation.set(0, i * 0.2, 0.55 - i * 0.17);
      f.position.set(0.05, 0, -i * 0.03);
      wing.add(f);
      const h = new THREE.Mesh(geo, glow);
      h.scale.set(1.04, 2.2, 1.5);
      h.rotation.copy(f.rotation); h.position.copy(f.position);
      wing.add(h);
    }
    root.add(wing);
    sides.push(wing);
  }
  root.visible = false;
  root.traverse((o) => { if (o.isMesh) o.castShadow = false; });
  return { group: root, sides };
}

/* 随身提灯（肩侧悬浮暖光精灵灯，入夜自动亮起，按 L 手动开关） */
function buildLantern() {
  const g = new THREE.Group();
  g.position.set(-0.62, 2.08, 0.28);
  const core = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.11, 0),
    new THREE.MeshBasicMaterial({ color: 0xfff3c4, fog: false, toneMapped: false })
  );
  const halo = new THREE.Mesh(
    new THREE.SphereGeometry(0.26, 10, 8),
    new THREE.MeshBasicMaterial({
      color: 0xffb84d, transparent: true, opacity: 0.36,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    })
  );
  const light = new THREE.PointLight(0xffcf7a, 0, 32, 1.25);
  light.position.set(0, 0.25, 0.35);
  g.add(core, halo, light);
  g.visible = false;
  return { group: g, core, halo, light };
}

export function toggleLantern(G) {
  const P = G.player;
  const cur = P.lanternAuto ? (G.world.dayF < 0.48) : P.lanternOn;
  P.lanternAuto = false;
  P.lanternOn = !cur;
  G.sfx && G.sfx('collect');
  G.hud && G.hud.toast(P.lanternOn ? '随身提灯已点亮（按 L 开关）' : '随身提灯已关闭（按 L 开关）', 1800);
}

function findSpawn() {
  // 螺旋找一块平地
  for (let ring = 0; ring <= 6; ring++) {
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const x = -165 + Math.cos(a) * ring * 12;
      const z = 145 + Math.sin(a) * ring * 12;
      if (terrainHeight(x, z) > WATER_LEVEL + 1.6 && terrainSlope(x, z) < 0.6) return { x, z };
    }
  }
  return { x: -165, z: 145 };
}

function camTarget(G) {
  const p = G.player.group.position, c = G.camera3;
  const off = new THREE.Vector3(
    Math.sin(c.yaw) * Math.cos(c.pitch),
    Math.sin(c.pitch),
    Math.cos(c.yaw) * Math.cos(c.pitch)
  ).multiplyScalar(c.dist);
  return new THREE.Vector3().copy(p).add(off).add(new THREE.Vector3(0, 1.6, 0));
}

const _off = new THREE.Vector3();
export function updateCamera(G, dt) {
  const c = G.camera3;
  // 相机相对玩家的偏移做平滑，位置刚性跟随玩家，避免移动时因滞后/帧间隔抖动
  const p0 = G.player.group.position;
  const want = camTarget(G);
  if (!c.off) c.off = new THREE.Vector3().subVectors(want, p0);
  _off.subVectors(want, p0);
  c.off.lerp(_off, 1 - Math.pow(0.0001, dt));
  c.pos.copy(p0).add(c.off);
  const gy = terrainHeight(c.pos.x, c.pos.z) + 0.6;
  if (c.pos.y < gy) c.pos.y = gy;
  G.camera.position.copy(c.pos);
  if (c.shake > 0) {
    c.shake -= dt;
    G.camera.position.x += (Math.random() - 0.5) * c.shake * 1.4;
    G.camera.position.y += (Math.random() - 0.5) * c.shake * 1.4;
  }
  const p = G.player.group.position;
  G.camera.lookAt(p.x, p.y + 1.5, p.z);
}

export function swapHeroModel(G, classId) {
  const P = G.player;
  const old = P.group;
  const pos = old.position.clone();
  const rotY = old.rotation.y;
  const { group, parts } = buildHero(classId);
  group.position.copy(pos);
  group.rotation.y = rotY;
  // 迁移挂件：翅膀、提灯、星辰护盾
  group.add(P.wings.group, P.lantern.group, P.shieldMesh);
  G.scene.remove(old);
  G.scene.add(group);
  P.group = group;
  P.parts = parts;
  P.bowDrawT = -1;
  P.bowPending = null;
}

/* ---------- 技能（近战剑术 / 远程弓箭 / 远程法术 三套完全独立机制） ---------- */
export function useSkill(G, kind) {
  const P = G.player;
  if (P.dead || G.state !== 'play') return;
  if (P.cds[kind] > 0) return;
  const pos = P.group.position;
  const mode = G.rpg?.weaponMode || 'sword';
  const names = WEAPON_SKILLS[mode] || WEAPON_SKILLS.sword;

  if (kind === 'whirl') {
    if (mode === 'bow') {
      // 弓箭 Q：连珠穿透箭（极速 3 连发可穿透一整排敌人的黄金穿云箭）
      P.cds.whirl = 4.5;
      P.burstQ = 3;
      P.burstTick = 0;
      G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.2, 0)), '连珠穿云箭!', '#ffd166');
    } else if (mode === 'staff') {
      // 法杖 Q：奥术飞弹（释放 5 枚自动拐弯追踪敌人的星弹）
      P.cds.whirl = 5.0;
      for (const a of [-0.55, -0.28, 0, 0.28, 0.55]) {
        firePlayerProjectile(G, { kind: 'bolt', yawOffset: a, dmgMul: 0.95, homing: true, colorOverride: 0xc084fc });
      }
      ring(G, pos, { color: 0xc084fc, r0: 0.6, r1: 3.8, life: 0.45, y: 1.1 });
      G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.2, 0)), '奥术飞弹 ×5', '#e9d5ff');
      G.sfx && G.sfx('bolt');
    } else {
      // 剑术 Q：近身 360° 旋风斩
      P.cds.whirl = SKILLS.whirl.max;
      P.spinT = 0.45;
      const n = G.combat.aoeAttack(G, pos, 5.8, 72);
      fxWhirl(G, pos);
      G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.2, 0)), `${names.whirl} ×${n}`, '#7ef9ff');
      G.sfx && G.sfx('whirl');
    }
  } else if (kind === 'dash') {
    const fwd = new THREE.Vector3(Math.sin(P.yaw), 0, Math.cos(P.yaw));
    if (mode === 'bow') {
      // 弓箭 K：后跃冰霜陷阱（原地布下冰冻陷阱 + 后跃拉开安全距离）
      P.cds.dash = 5.0;
      spawnFrostTrap(G, pos);
      const camFwd = new THREE.Vector3(-Math.sin(G.camera3.yaw), 0, -Math.cos(G.camera3.yaw)).normalize();
      P.dashDir.copy(camFwd).negate();
      P.dashT = 0.28;
      P.vel.y = 7.2;
      P.onGround = false;
      P.hurtCd = Math.max(P.hurtCd, 0.55);
      P.dashHit = new Set(); P.dashTrailT = 0;
      fxDashStart(G, pos, P.dashDir);
      G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.2, 0)), '后跃·冰霜陷阱', '#67e8f9');
      G.sfx && G.sfx('dash');
    } else if (mode === 'staff') {
      // 法杖 K：星界瞬移 + 冰霜新星（瞬间闪烁 11 米，起点与落点双冰环冻伤减速）
      P.cds.dash = 4.5;
      const camFwd = new THREE.Vector3(-Math.sin(G.camera3.yaw), 0, -Math.cos(G.camera3.yaw)).normalize();
      const burstNova = (pt) => {
        ring(G, pt, { color: 0x93c5fd, r0: 0.4, r1: 5.2, life: 0.5, y: 0.25 });
        sparks(G, pt.clone().setY(pt.y + 1), { color: 0xc084fc, n: 18, speed: 8, up: 4 });
        for (const e of G.enemies) {
          if (!e.group.visible || e.deadT >= 0) continue;
          if (Math.hypot(e.group.position.x - pt.x, e.group.position.z - pt.z) < 5.2) {
            e.slowT = 2.6;
            damageEnemy(G, e, G.rpg ? G.rpg.dmg(46, 'skill') : 46, camFwd);
          }
        }
      };
      burstNova(pos.clone());
      const nx = Math.max(-BOUND, Math.min(BOUND, pos.x + camFwd.x * 11.5));
      const nz = Math.max(-BOUND, Math.min(BOUND, pos.z + camFwd.z * 11.5));
      pos.set(nx, Math.max(terrainHeight(nx, nz), WATER_LEVEL - 0.5) + 0.15, nz);
      burstNova(pos.clone());
      P.hurtCd = Math.max(P.hurtCd, 0.55);
      G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.2, 0)), '星界瞬移!', '#c084fc');
      G.sfx && G.sfx('bolt');
    } else {
      // 剑术 K：疾风突进斩
      P.cds.dash = SKILLS.dash.max;
      P.dashT = 0.3;
      P.dashDir.copy(fwd);
      P.vel.y = Math.max(P.vel.y, 0);
      P.dashHit = new Set(); P.dashTrailT = 0;
      fxDashStart(G, pos, P.dashDir);
      P.hurtCd = Math.max(P.hurtCd, 0.48);
      G.sfx && G.sfx('dash');
    }
  } else if (kind === 'heal') {
    if (mode === 'bow') {
      // 弓箭 V：猎鹰疾步（6 秒极速连射 + 移速提升 + 回复生命与满体力）
      P.cds.heal = 16;
      P.hawkT = 6.0;
      const healAmt = Math.round(P.maxHp * 0.25);
      P.hp = Math.min(P.maxHp, P.hp + healAmt);
      P.stamina = P.maxStamina;
      ring(G, pos, { color: 0x34d399, r0: 0.5, r1: 4.5, life: 0.6, y: 0.2 });
      sparks(G, pos.clone().setY(pos.y + 1), { color: 0x8affc1, n: 22, speed: 6, up: 7 });
      G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.3, 0)), '猎鹰疾步! 射速×2', '#8affc1');
      G.sfx && G.sfx('heal');
    } else if (mode === 'staff') {
      // 法杖 V：星辰护盾（8 秒减伤 60% + 周围星火灼烧 + 持续缓回）
      P.cds.heal = 16;
      P.shieldT = 8.0;
      P.shieldTick = 0;
      ring(G, pos, { color: 0xc084fc, r0: 0.5, r1: 4.2, life: 0.6, y: 0.3 });
      G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.3, 0)), '星辰护盾展开!', '#e9d5ff');
      G.sfx && G.sfx('heal');
    } else {
      // 剑术 V：风之祝福（大额瞬回）
      P.cds.heal = SKILLS.heal.max;
      const healAmt = Math.max(45, Math.round(P.maxHp * 0.45));
      P.hp = Math.min(P.maxHp, P.hp + healAmt);
      G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.2, 0)), `+${healAmt} ❤`, '#8affc1');
      fxHeal(G, pos);
      G.sfx && G.sfx('heal');
    }
  } else if (kind === 'slam') {
    if (mode === 'bow') {
      // 弓箭 T：万箭齐发（持续 3 秒的实体箭雨领域）
      P.cds.slam = 12;
      spawnArrowRain(G);
    } else if (mode === 'staff') {
      // 法杖 T：重力奇点 + 陨星天降（黑洞聚怪 + 巨型陨石轰炸）
      P.cds.slam = 14;
      spawnMeteorBlackhole(G);
    } else {
      // 剑术 T：裂空坠
      if (!P.onGround) return;
      P.cds.slam = SKILLS.slam.max;
      P.vel.y = 15;
      P.onGround = false;
      P.slamming = true;
      fxSlamStart(G, pos);
      G.sfx && G.sfx('jump');
    }
  }
}

export function updatePlayer(G, dt) {
  const P = G.player;
  if (P.dead) return;
  const input = G.input;
  const c = G.camera3;
  for (const k in P.cds) P.cds[k] = Math.max(0, P.cds[k] - dt);

  /* ---- 移动方向（WASD + 方向键，相对相机） ---- */
  let mx = 0, mz = 0;
  if (input.keys.has('KeyW') || input.keys.has('ArrowUp')) mz += 1;
  if (input.keys.has('KeyS') || input.keys.has('ArrowDown')) mz -= 1;
  if (input.keys.has('KeyA') || input.keys.has('ArrowLeft')) mx -= 1;
  if (input.keys.has('KeyD') || input.keys.has('ArrowRight')) mx += 1;
  const moving = mx !== 0 || mz !== 0;
  const dir = new THREE.Vector3();
  if (moving) {
    const fwd = new THREE.Vector3(-Math.sin(c.yaw), 0, -Math.cos(c.yaw));
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    dir.copy(fwd).multiplyScalar(mz).add(right.multiplyScalar(mx)).normalize();
  }

  /* ---- 冲刺与体力 ---- */
  const wantSprint = input.keys.has('ShiftLeft') || input.keys.has('ShiftRight');
  const sprinting = wantSprint && moving && P.stamina > 1 && P.onGround;
  if (sprinting) P.stamina = Math.max(0, P.stamina - 16 * dt);
  const speed = (sprinting ? SPRINT : WALK) * (G.rpg?.speedMul || 1) * (P.hawkT > 0 ? 1.32 : 1);

  /* ---- 水平速度 ---- */
  const accel = P.onGround ? 46 : 20;
  P.vel.x += dir.x * accel * dt;
  P.vel.z += dir.z * accel * dt;

  // 疾风突进：覆盖水平速度
  if (P.dashT > 0) {
    P.dashT -= dt;
    const k = 30 * (0.4 + P.dashT / 0.3 * 0.6);
    P.vel.x = P.dashDir.x * k;
    P.vel.z = P.dashDir.z * k;
    // 残影 + 沿途伤害
    P.dashTrailT -= dt;
    if (P.dashTrailT <= 0) { P.dashTrailT = 0.035; fxDashTrail(G, P.group.position, P.yaw, P.dashDir); }
    for (const e of G.enemies) {
      if (!e.group.visible || e.deadT >= 0 || P.dashHit.has(e)) continue;
      if (e.group.position.distanceTo(P.group.position) < 2.6 + (e.guardian ? 0.8 : 0)) {
        P.dashHit.add(e);
        damageEnemy(G, e, G.rpg ? G.rpg.dmg(45) : 45, P.dashDir);
        G.camera3.shake = Math.max(G.camera3.shake, 0.3);
      }
    }
    if (P.dashT <= 0) fxDashEnd(G, P.group.position, P.yaw);
  } else {
    const hv = Math.hypot(P.vel.x, P.vel.z);
    if (hv > speed) { P.vel.x *= speed / hv; P.vel.z *= speed / hv; }
    if (P.onGround && !moving) {
      const f = Math.pow(0.0002, dt);
      P.vel.x *= f; P.vel.z *= f;
    }
  }

  /* ---- 陡坡滑行：坡度超限则消除上坡分量 ---- */
  if (P.onGround && P.dashT <= 0) {
    const sl = terrainSlope(P.group.position.x, P.group.position.z);
    if (sl > MAX_SLOPE) {
      const e = 1.5, px = P.group.position.x, pz = P.group.position.z;
      const gx = terrainHeight(px + e, pz) - terrainHeight(px - e, pz);
      const gz = terrainHeight(px, pz + e) - terrainHeight(px, pz - e);
      const gl = Math.hypot(gx, gz) || 1;
      const ux = gx / gl, uz = gz / gl;
      const dot = P.vel.x * ux + P.vel.z * uz;
      if (dot > 0) { P.vel.x -= ux * dot; P.vel.z -= uz * dot; }
    }
  }

  /* ---- 跳跃 / 滑翔 / 裂空坠 ---- */
  if (input.jumpPressed && P.onGround) {
    P.vel.y = JUMP_V;
    P.onGround = false;
    G.sfx && G.sfx('jump');
  }
  P.gliding = false;
  if (!P.onGround) {
    P.vel.y -= GRAVITY * dt;
    if (P.slamming && P.vel.y < 0) P.vel.y -= 42 * dt; // 坠击加速下落
    else if (input.keys.has('Space') && P.vel.y < 0 && P.stamina > 0.5) {
      P.vel.y = Math.max(P.vel.y, -GLIDE_FALL);
      P.gliding = true;
      P.stamina = Math.max(0, P.stamina - 9 * dt);
    }
  }

  /* ---- 积分与地形碰撞 ---- */
  const pos = P.group.position;
  pos.x += P.vel.x * dt;
  pos.z += P.vel.z * dt;
  pos.y += P.vel.y * dt;

  // 世界边界：柔性推回
  if (Math.abs(pos.x) > BOUND) { pos.x = Math.sign(pos.x) * BOUND; P.vel.x *= -0.2; }
  if (Math.abs(pos.z) > BOUND) { pos.z = Math.sign(pos.z) * BOUND; P.vel.z *= -0.2; }

  // 建筑碰撞（圣殿基座/灯塔，滑动响应不卡死）
  if (G.colliders) {
    for (const col of G.colliders) {
      const dx = pos.x - col.x, dz = pos.z - col.z;
      const d = Math.hypot(dx, dz);
      const minD = col.r + 0.5;
      if (d < minD && d > 0.001) {
        pos.x = col.x + (dx / d) * minD;
        pos.z = col.z + (dz / d) * minD;
      }
    }
  }

  const ground = terrainHeight(pos.x, pos.z);
  const floor = Math.max(ground, WATER_LEVEL - 0.6);
  // 贴地：下坡/横穿斜坡时紧贴地面，避免每帧"离地→落地"抖动
  const wasGround = P.onGround;
  P.airT = wasGround ? 0 : (P.airT || 0) + dt;
  if (wasGround && P.vel.y <= 0 && P.dashT <= 0 && pos.y - floor < 0.9) pos.y = floor;
  if (pos.y <= floor) {
    pos.y = floor;
    if ((!wasGround && P.airT > 0.3 && P.vel.y < -6) || P.slamming) {
      if (P.slamming) {
        // 近战裂空坠落地范围伤害
        P.slamming = false;
        const n = G.combat.aoeAttack(G, pos, 7.5, 92);
        fxSlamLand(G, pos);
        G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.4, 0)), `裂空坠 ×${n}`, '#ffd166');
        G.sfx && G.sfx('slam');
      } else {
        G.sfx && G.sfx('land');
      }
    }
    P.vel.y = 0;
    P.onGround = true;
  } else {
    P.onGround = false;
  }
  const inWater = ground < WATER_LEVEL - 0.4;
  if (inWater) { P.vel.x *= Math.pow(0.02, dt); P.vel.z *= Math.pow(0.02, dt); }

  /* ---- 防卡死：持续输入但几乎没位移 → 自动脱困 ---- */
  const disp = Math.hypot(pos.x - P.lastX, pos.z - P.lastZ);
  P.lastX = pos.x; P.lastZ = pos.z;
  if (moving && disp < 0.4 * dt && P.dashT <= 0) {
    P.stuckT += dt;
    if (P.stuckT > 1.6) {
      P.stuckT = 0;
      P.vel.y = 9;
      P.vel.x += dir.x * 6; P.vel.z += dir.z * 6;
      P.onGround = false;
    }
  } else {
    P.stuckT = 0;
  }

  /* ---- 朝向（旋风斩时快速旋转） ---- */
  if (P.spinT > 0) {
    P.spinT -= dt;
    P.yaw += dt * 16;
  } else if (moving) {
    const targetYaw = Math.atan2(dir.x, dir.z);
    let d = targetYaw - P.yaw;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    P.yaw += d * Math.min(1, dt * 12);
  }
  P.group.rotation.y = P.yaw;

  /* ---- 攻击（剑士纯近战三连斩 / 游侠拉弓放箭 / 法师星弹） ---- */
  P.attackCd -= dt;
  if (P.comboT > 0) P.comboT -= dt; else P.combo = 0;
  if ((input.attackPressed || input.keys.has('KeyJ')) && P.attackCd <= 0 && P.bowDrawT < 0) {
    const mode = G.rpg?.weaponMode || 'sword';
    P.attackT = 0;
    if (mode === 'bow') {
      const fast = P.hawkT > 0;
      P.attackCd = fast ? 0.22 : 0.42;
      P.bowDrawT = fast ? 0.08 : 0.14;
      P.bowDrawMax = P.bowDrawT;
      P.bowPending = { kind: 'arrow', dmgMul: fast ? 1.25 : 1, pierce: fast };
      P.yaw = Math.atan2(-Math.sin(G.camera3.yaw), -Math.cos(G.camera3.yaw));
    } else if (mode === 'staff') {
      P.attackCd = 0.46;
      firePlayerProjectile(G, { kind: 'bolt' });
      G.sfx && G.sfx('bolt');
    } else {
      // 纯正近战三连斩（不发波，第 3 段重劈宽弧刀光）
      const cIdx = P.combo % 3;
      P.combo = (P.combo + 1) % 3;
      P.comboT = 1.1;
      P.attackCd = cIdx === 2 ? 0.56 : 0.42;
      G.sfx && G.sfx('swing');
      G.events.push({ type: 'playerAttack', time: G.now, heavy: cIdx === 2 });
      if (G.rpg) fxSwing(G, P.group.position, P.yaw, cIdx === 2 ? 0xffd166 : (G.rpg.weaponColor || 0xcfe8ff), G.rpg.tier, cIdx);
    }
  }
  // 弓箭拉满释放
  if (P.bowDrawT >= 0) {
    P.bowDrawT -= dt;
    if (P.bowDrawT <= 0) {
      P.bowDrawT = -1;
      if (P.bowPending) {
        firePlayerProjectile(G, P.bowPending);
        G.sfx && G.sfx('bow');
        P.bowPending = null;
      }
    }
  }
  P.attackT += dt;

  // 游侠 Q 连珠穿透箭连发计时
  if (P.burstQ > 0) {
    P.burstTick -= dt;
    if (P.burstTick <= 0) {
      P.burstTick = 0.11;
      P.burstQ--;
      firePlayerProjectile(G, { kind: 'arrow', dmgMul: 1.35, pierce: true, colorOverride: 0xffd166 });
      G.sfx && G.sfx('bow');
    }
  }
  // 游侠 V 猎鹰疾步 Buff
  if (P.hawkT > 0) P.hawkT = Math.max(0, P.hawkT - dt);
  // 法师 V 星辰护盾（旋转护盾球 + 贴身星火灼烧 + 持续缓回）
  if (P.shieldT > 0) {
    P.shieldT = Math.max(0, P.shieldT - dt);
    P.shieldMesh.visible = true;
    P.shieldMesh.rotation.y += dt * 1.6;
    P.shieldMesh.rotation.x += dt * 0.9;
    P.hp = Math.min(P.maxHp, P.hp + P.maxHp * 0.04 * dt);
    P.shieldTick -= dt;
    if (P.shieldTick <= 0) {
      P.shieldTick = 0.65;
      G.combat && G.combat.aoeAttack(G, pos, 3.6, 22);
    }
  } else if (P.shieldMesh) {
    P.shieldMesh.visible = false;
  }

  /* ---- 体力回复 / 生命回复 ---- */
  if (!sprinting && !P.gliding) P.stamina = Math.min(P.maxStamina, P.stamina + 20 * dt);
  P.regenDelay -= dt;
  P.hurtCd -= dt;
  if (P.regenDelay <= 0 && P.hp > 0) {
    P.hp = Math.min(P.maxHp, P.hp + 2.4 * dt);
  }

  // 接触阴影跟随地面，离地越高越淡越小
  const gy = terrainHeight(pos.x, pos.z);
  const air = Math.max(0, pos.y - Math.max(gy, WATER_LEVEL - 0.6));
  P.blob.position.set(pos.x, Math.max(gy, WATER_LEVEL - 0.6) + 0.06, pos.z);
  P.blob.scale.setScalar(Math.max(0.4, 1 - air * 0.08));
  P.blob.material.opacity = Math.max(0.15, 1 - air * 0.12);

  // 滑翔之翼：展开/收拢 + 轻微扇动
  {
    const W = P.wings, tt = performance.now() * 0.001;
    P.wingK += ((P.gliding ? 1 : 0) - P.wingK) * Math.min(1, dt * 12);
    W.group.visible = P.wingK > 0.03;
    if (W.group.visible) {
      const k = P.wingK, flap = Math.sin(tt * 9) * 0.08 * k;
      W.group.scale.setScalar(0.3 + 0.7 * k);
      W.sides.forEach((w) => { w.rotation.z = (k - 1) * 0.9 + flap; });
    }
  }

  // 随身提灯：入夜自动平滑点亮（或按 L 手动开关），照亮人物与周围局部区域
  {
    const L = P.lantern, tt = performance.now() * 0.001;
    const want = P.lanternAuto ? (G.world && G.world.dayF < 0.48 ? 1 : 0) : (P.lanternOn ? 1 : 0);
    P.lanternK += (want - P.lanternK) * Math.min(1, dt * 4);
    const active = P.lanternK > 0.02;
    L.group.visible = active;
    if (active) {
      const flicker = 0.94 + Math.sin(tt * 7.5) * 0.04 + Math.sin(tt * 17) * 0.02;
      L.light.intensity = 12 * P.lanternK * flicker;
      L.group.position.y = 2.08 + Math.sin(tt * 2.6) * 0.09;
      L.core.rotation.y += dt * 2.2;
      L.core.scale.setScalar(0.5 + 0.5 * P.lanternK);
      L.halo.material.opacity = 0.36 * P.lanternK * flicker;
    } else {
      L.light.intensity = 0;
    }
  }

  animateHero(G, dt, moving, sprinting);
}

/* ---- 程序化角色动画 ---- */
function animateHero(G, dt, moving, sprinting) {
  const P = G.player;
  const { armR, armL, legR, legL, sword } = P.parts;
  if (!armR) return;
  const speedF = moving ? (sprinting ? 1.6 : 1) : 0;
  P.walkPhase += dt * 9 * speedF;
  const sw = Math.sin(P.walkPhase) * 0.55 * speedF;

  const mode = G.rpg?.weaponMode || 'sword';
  const bow = mode === 'bow' ? G.rpg?.weapon : null;
  const nocked = bow ? bow.getObjectByName('nockedArrow') : null;
  const strTop = bow ? bow.getObjectByName('strTop') : null;
  const strBot = bow ? bow.getObjectByName('strBot') : null;
  const limbTop = bow ? bow.getObjectByName('limbTop') : null;
  const limbBot = bow ? bow.getObjectByName('limbBot') : null;
  const chargeRing = bow ? bow.getObjectByName('chargeRing') : null;

  const setBowDraw = (pull) => {
    // 弓臂弯曲 + 两段弓弦向后拉成明显 V 形 + 箭矢后拉 + 蓄力光环
    if (limbTop) limbTop.rotation.x = -pull * 0.28;
    if (limbBot) limbBot.rotation.x = pull * 0.28;
    if (strTop) strTop.rotation.x = pull * 0.55;
    if (strBot) strBot.rotation.x = -pull * 0.55;
    if (nocked) nocked.position.z = -pull * 0.46;
    if (chargeRing) {
      chargeRing.material.opacity = pull > 0.05 ? 0.85 * pull : 0;
      chargeRing.scale.setScalar(1.6 - pull * 0.7);
    }
  };

  if (P.spinT > 0) {
    armR.rotation.x = -1.6; armR.rotation.z = 1.2;
    armL.rotation.x = -1.6; armL.rotation.z = -1.2;
  } else if (mode === 'bow') {
    // 侧身射箭姿态：左手平举长弓，右手大幅度抬肘外拉弓弦，背后视角一眼可见拉弓动作！
    if (P.bowDrawT >= 0) {
      const pull = Math.min(1, 1 - P.bowDrawT / Math.max(0.01, P.bowDrawMax || 0.14));
      armL.rotation.x = -1.55;
      armL.rotation.z = -0.22;
      // 右手向后上方大幅拉开（背后视角非常清晰）
      armR.rotation.x = -1.42 + pull * 0.55;
      armR.rotation.z = 0.45 + pull * 0.85;
      if (nocked) nocked.visible = true;
      setBowDraw(pull);
    } else if (P.attackT < 0.42) {
      // 刚放弦回弹：箭已离弦，弓弦弹直，右手向后上方扬开
      const rel = Math.min(1, (P.attackT - 0.12) / 0.3);
      armL.rotation.x = -1.55 - (1 - rel) * 0.14;
      armL.rotation.z = -0.22;
      armR.rotation.x = -0.85 + rel * 0.25;
      armR.rotation.z = 1.25 - rel * 0.75;
      if (nocked) nocked.visible = rel > 0.55;
      setBowDraw(0);
    } else {
      armL.rotation.x = -1.32 + sw * 0.12;
      armL.rotation.z = -0.18;
      armR.rotation.x = -0.95 - sw * 0.15;
      armR.rotation.z = 0.42;
      if (nocked) nocked.visible = true;
      setBowDraw(0);
    }
  } else if (mode === 'staff' && P.attackT < 0.32) {
    // 法杖施法：右手前指施放星弹
    const k = P.attackT / 0.32;
    armR.rotation.x = -1.45 + Math.sin(k * Math.PI) * -0.35;
    armR.rotation.z = 0.15;
    armL.rotation.x = -0.6;
    armL.rotation.z = -0.25;
  } else if (P.attackT < 0.32) {
    const k = P.attackT / 0.32;
    const swing = k < 0.35 ? -2.1 * (k / 0.35) : -2.1 + (k - 0.35) / 0.65 * 2.9;
    armR.rotation.x = swing;
    armR.rotation.z = 0.25;
    armL.rotation.x = sw * 0.8;
    armL.rotation.z = 0;
  } else {
    armR.rotation.x = -sw * 0.8;
    armR.rotation.z = 0;
    armL.rotation.x = sw * 0.8;
    armL.rotation.z = 0;
  }
  if (legR) { legR.rotation.x = sw; legL.rotation.x = -sw; }

  if (P.gliding) {
    armR.rotation.x = -1.9; armL.rotation.x = -1.9;
    armR.rotation.z = 0.9; armL.rotation.z = -0.9;
  }
  if (!P.onGround && !P.gliding && legR) {
    legR.rotation.x = 0.5; legL.rotation.x = -0.3;
  }
  // 职业专属挂件动画：游侠披风飘动 / 法师背后星环旋转
  if (P.parts.cape) {
    P.parts.cape.rotation.x = (moving ? (sprinting ? 0.72 : 0.48) : 0.18) + Math.sin(performance.now() * 0.008) * 0.08;
  }
  if (P.parts.runeRing) {
    P.parts.runeRing.rotation.z += dt * 1.4;
  }
}

export function hurtPlayer(G, dmg, fromPos) {
  const P = G.player;
  if (P.dead || P.hurtCd > 0) return;
  if (P.shieldT > 0) dmg = Math.max(1, Math.round(dmg * 0.4)); // 星辰护盾减伤 60%
  P.hurtCd = 0.55;
  P.regenDelay = 6;
  P.hp -= dmg;
  G.hud.flashDamage();
  G.sfx && G.sfx('hurt');
  if (fromPos) {
    const kb = new THREE.Vector3().subVectors(P.group.position, fromPos).setY(0).normalize().multiplyScalar(7);
    P.vel.x += kb.x; P.vel.z += kb.z;
  }
  if (P.hp <= 0) {
    P.hp = 0;
    P.dead = true;
    G.setState('dead');
  }
}

export function respawn(G) {
  const P = G.player;
  const rp = P.respawnPoint;
  P.group.position.set(rp.x, terrainHeight(rp.x, rp.z) + 0.2, rp.z);
  P.vel.set(0, 0, 0);
  P.hp = P.maxHp;
  P.stamina = P.maxStamina;
  P.dead = false;
  P.regenDelay = 0;
  P.slamming = false;
  P.dashT = 0;
}
