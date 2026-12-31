/* 云野纪 · WINDVALE — 玩家模块
 * 第三人称角色控制：移动/跳跃/滑翔/冲刺/剑术/技能 + 环绕相机 + 防卡死。
 */
import * as THREE from 'three';
import { buildHero } from './assets.js';
import { terrainHeight, terrainSlope, WATER_LEVEL } from './world.js';
import { damageEnemy, firePlayerProjectile } from './combat.js';
import { CLASSES } from './rpg.js';
import { fxSwing, fxWhirl, fxDashStart, fxDashTrail, fxDashEnd, fxHeal, fxSlamStart, fxSlamLand } from './vfx.js';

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

  G.player = {
    blob, wings, wingK: 0,
    lantern, lanternAuto: true, lanternOn: false, lanternK: 0,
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

/* ---------- 技能 ---------- */
export function useSkill(G, kind) {
  const P = G.player;
  if (P.dead || G.state !== 'play') return;
  if (P.cds[kind] > 0) return;
  const pos = P.group.position;
  const clsId = G.rpg?.classId || 'swordsman';
  const cls = CLASSES[clsId] || CLASSES.swordsman;
  if (kind === 'whirl') {
    P.cds.whirl = SKILLS.whirl.max;
    if (clsId === 'ranger') {
      // 游侠 Q：扇形 5 箭齐发
      for (const a of [-0.3, -0.15, 0, 0.15, 0.3]) {
        firePlayerProjectile(G, { kind: 'arrow', yawOffset: a, dmgMul: 1.1 });
      }
      G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.2, 0)), '散射箭雨!', '#8affc1');
      G.sfx && G.sfx('bow');
    } else {
      P.spinT = 0.45;
      const rad = clsId === 'mage' ? 7.8 : 5.8;
      const dmg = clsId === 'mage' ? 82 : 70;
      const n = G.combat.aoeAttack(G, pos, rad, dmg);
      fxWhirl(G, pos);
      G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.2, 0)), `${cls.skillNames.whirl} ×${n}`, clsId === 'mage' ? '#d9a8ff' : '#7ef9ff');
      G.sfx && G.sfx('whirl');
    }
  } else if (kind === 'dash') {
    P.cds.dash = SKILLS.dash.max;
    P.dashT = 0.3;
    const dir = new THREE.Vector3(Math.sin(P.yaw), 0, Math.cos(P.yaw));
    P.dashDir.copy(dir);
    P.dashHit = new Set();
    P.dashTrailT = 0;
    fxDashStart(G, pos, dir);
    P.vel.y = Math.max(P.vel.y, 0);
    P.hurtCd = Math.max(P.hurtCd, 0.45); // 突进无敌帧
    G.sfx && G.sfx('dash');
  } else if (kind === 'heal') {
    P.cds.heal = SKILLS.heal.max;
    const healAmt = Math.max(40, Math.round(P.maxHp * 0.42));
    P.hp = Math.min(P.maxHp, P.hp + healAmt);
    G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.2, 0)), `+${healAmt} ❤`, '#8affc1');
    fxHeal(G, pos);
    G.sfx && G.sfx('heal');
  } else if (kind === 'slam') {
    if (!P.onGround) return;
    P.cds.slam = SKILLS.slam.max;
    P.vel.y = 15;
    P.onGround = false;
    P.slamming = true;
    fxSlamStart(G, pos);
    G.sfx && G.sfx('jump');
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
  const speed = (sprinting ? SPRINT : WALK) * (G.rpg?.speedMul || 1);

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
    if (P.dashT <= 0) fxDashEnd(G, P.group.position);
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
        // 裂空坠 / 陨星坠落 / 苍穹箭阵 落地范围伤害
        P.slamming = false;
        const clsId = G.rpg?.classId || 'swordsman';
        const cls = CLASSES[clsId] || CLASSES.swordsman;
        const rad = clsId === 'mage' ? 9.5 : (clsId === 'ranger' ? 8.5 : 7.5);
        const dmg = clsId === 'mage' ? 105 : 90;
        const n = G.combat.aoeAttack(G, pos, rad, dmg);
        fxSlamLand(G, pos);
        G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.4, 0)), `${cls.skillNames.slam} ×${n}`, '#ffd166');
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

  /* ---- 攻击（近战挥剑 / 弓箭射击 / 法师星弹） ---- */
  P.attackCd -= dt;
  if ((input.attackPressed || input.keys.has('KeyJ')) && P.attackCd <= 0) {
    const mode = G.rpg?.weaponMode || 'sword';
    P.attackT = 0;
    if (mode === 'bow') {
      P.attackCd = G.rpg?.classId === 'ranger' ? 0.34 : 0.44;
      firePlayerProjectile(G, { kind: 'arrow' });
      G.sfx && G.sfx('bow');
    } else if (mode === 'staff') {
      P.attackCd = 0.46;
      firePlayerProjectile(G, { kind: 'bolt' });
      G.sfx && G.sfx('bolt');
    } else {
      P.attackCd = 0.52;
      G.sfx && G.sfx('swing');
      G.events.push({ type: 'playerAttack', time: G.now });
      if (G.rpg) fxSwing(G, P.group.position, P.yaw, G.rpg.weaponColor || 0xcfe8ff, G.rpg.tier);
    }
  }
  P.attackT += dt;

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

  if (P.spinT > 0) {
    armR.rotation.x = -1.6; armR.rotation.z = 1.2;
    armL.rotation.x = -1.6; armL.rotation.z = -1.2;
  } else if (P.attackT < 0.32) {
    const k = P.attackT / 0.32;
    const swing = k < 0.35 ? -2.1 * (k / 0.35) : -2.1 + (k - 0.35) / 0.65 * 2.9;
    armR.rotation.x = swing;
    armR.rotation.z = 0.25;
  } else {
    armR.rotation.x = -sw * 0.8;
    armR.rotation.z = 0;
  }
  if (P.spinT <= 0) armL.rotation.x = sw * 0.8;
  if (legR) { legR.rotation.x = sw; legL.rotation.x = -sw; }

  if (P.gliding) {
    armR.rotation.x = -1.9; armL.rotation.x = -1.9;
    armR.rotation.z = 0.9; armL.rotation.z = -0.9;
  }
  if (!P.onGround && !P.gliding && legR) {
    legR.rotation.x = 0.5; legL.rotation.x = -0.3;
  }
}

export function hurtPlayer(G, dmg, fromPos) {
  const P = G.player;
  if (P.dead || P.hurtCd > 0) return;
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
