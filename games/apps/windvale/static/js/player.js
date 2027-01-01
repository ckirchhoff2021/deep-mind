/* 云野纪 · WINDVALE — 玩家模块
 * 第三人称角色控制：移动/跳跃/滑翔/冲刺/剑术/技能 + 环绕相机 + 防卡死。
 */
import * as THREE from 'three';
import { buildHero, buildWindStag } from './assets.js';
import { terrainHeight, terrainSlope, WATER_LEVEL } from './world.js';
import { damageEnemy, firePlayerProjectile, spawnFrostTrap, spawnArrowRain, spawnMeteorBlackhole, spawnCelestialVolley, triggerSupernova } from './combat.js';
import { WEAPON_SKILLS, hasRelic, addUlt } from './rpg.js';
import { fxSwing, fxWhirl, fxDashStart, fxDashTrail, fxDashEnd, fxHeal, fxSlamStart, fxSlamLand, fxPerfectDodge, fxBladeTempest, fxUpdraftBurst, fxSnipeRing, fxArcaneCast, fxBlinkBeam, fxMountSummon, fxIntroBurst, ring, pillar, sparks, cracks, hitstop } from './vfx.js';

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
  const { group: heroModel, parts } = buildHero();
  const group = new THREE.Group();
  group.add(heroModel);
  const spawn = findSpawn();
  group.position.set(spawn.x, terrainHeight(spawn.x, spawn.z), spawn.z);
  G.scene.add(group);

  // 风灵鹿坐骑（挂于角色根节点下，骑乘时显形并抬升 heroModel 至鹿背）
  const mount = buildWindStag();
  mount.group.visible = false;
  group.add(mount.group);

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
  heroModel.add(wings.group);

  const lantern = buildLantern();
  heroModel.add(lantern.group);

  // 星辰护盾球（法师 V：双层反向旋转星穹能量球 + 3 颗公转星辰卫星）
  const shieldMesh = new THREE.Group();
  const sOuter = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1.42, 1),
    new THREE.MeshBasicMaterial({
      color: 0xc084fc, wireframe: true, transparent: true, opacity: 0.68,
      blending: THREE.AdditiveBlending, depthWrite: false,
    })
  );
  const sInner = new THREE.Mesh(
    new THREE.SphereGeometry(1.24, 14, 10),
    new THREE.MeshBasicMaterial({
      color: 0x7ef9ff, transparent: true, opacity: 0.16,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    })
  );
  const sOrbit = new THREE.Group();
  const satGeo = new THREE.OctahedronGeometry(0.16, 0);
  const satMat = new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const sat = new THREE.Mesh(satGeo, satMat);
    sat.position.set(Math.cos(a) * 1.55, Math.sin(a * 2) * 0.25, Math.sin(a) * 1.55);
    sOrbit.add(sat);
  }
  shieldMesh.add(sOuter, sInner, sOrbit);
  shieldMesh.userData = { sOuter, sInner, sOrbit };
  shieldMesh.position.y = 1.08;
  shieldMesh.visible = false;
  heroModel.add(shieldMesh);

  // 游侠 V 猎鹰疾步 / 剑士 V 疾风剑势 双层符文风环
  const hawkRing = new THREE.Group();
  const hOuterMat = new THREE.MeshBasicMaterial({
    color: 0x34d399, transparent: true, opacity: 0.85,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  const hInnerMat = new THREE.MeshBasicMaterial({
    color: 0xa7f3d0, transparent: true, opacity: 0.8,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  const hOuter = new THREE.Mesh(new THREE.RingGeometry(1.05, 1.32, 28).rotateX(-Math.PI / 2), hOuterMat);
  const hInner = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.78, 6).rotateX(-Math.PI / 2), hInnerMat);
  hawkRing.add(hOuter, hInner);
  hawkRing.userData = { hOuter, hInner, hOuterMat, hInnerMat };
  hawkRing.position.y = 0.14;
  hawkRing.visible = false;
  heroModel.add(hawkRing);

  G.player = {
    blob, wings, wingK: 0,
    lantern, lanternAuto: true, lanternOn: false, lanternK: 0,
    shieldMesh, shieldT: 0, shieldTick: 0,
    hawkRing, hawkT: 0, burstQ: 0, burstTick: 0, combo: 0, comboT: 0,
    bowDrawT: -1, bowPending: null,
    bowCharging: false, bowCharge: 0, bowReleaseQueued: false, bowChargeFullPlayed: false,
    group, heroModel, parts,
    mount, mounted: false, mountPhase: 0,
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
    cdMax: { whirl: 6, dash: 3, heal: 22, slam: 12 },
    spinT: 0, whirlTick: 0,
    dashT: 0, dashDir: new THREE.Vector3(0, 0, 1),
    slamming: false, slamStartY: 0,
    tempestT: 0, tempestTick: 0, tempestLeft: 0,
    updraftCd: 0,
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
  // 标题界面：缓慢环绕风之谷主峰与云海的电影视角
  if (G.state === 'title') {
    const t = performance.now() * 0.00018;
    const rad = 115;
    G.camera.position.set(Math.cos(t) * rad, 64 + Math.sin(t * 2) * 8, Math.sin(t) * rad);
    G.camera.lookAt(0, 34, 0);
    return;
  }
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
    const shMul = G.settings?.reduceShake ? 0.15 : 1.0;
    G.camera.position.x += (Math.random() - 0.5) * c.shake * 1.4 * shMul;
    G.camera.position.y += (Math.random() - 0.5) * c.shake * 1.4 * shMul;
  }
  const p = G.player.group.position;
  G.camera.lookAt(p.x, p.y + 1.5, p.z);
}

export function swapHeroModel(G, classId) {
  const P = G.player;
  const old = P.heroModel;
  const { group: heroModel, parts } = buildHero(classId);
  heroModel.position.copy(old.position);
  // 迁移挂件：翅膀、提灯、星辰护盾、猎鹰风环
  heroModel.add(P.wings.group, P.lantern.group, P.shieldMesh, P.hawkRing);
  P.group.remove(old);
  P.group.add(heroModel);
  P.heroModel = heroModel;
  P.parts = parts;
  P.bowDrawT = -1;
  P.bowPending = null;
  P.bowCharging = false;
  P.bowCharge = 0;
  P.bowReleaseQueued = false;
  // 取消前一个职业尚未结束的连发/旋转/坠击，防止跨职业技能串扰
  P.burstQ = 0;
  P.whirlTick = 0;
  P.tempestT = 0;
  P.tempestLeft = 0;
  P.spinT = 0;
  P.slamming = false;
}

/* ---------- 风灵鹿坐骑（B 键召唤/解除） ---------- */
export function dismount(G, silent = false) {
  const P = G.player;
  if (!P || !P.mounted) return;
  P.mounted = false;
  if (P.mount) P.mount.group.visible = false;
  if (P.heroModel) P.heroModel.position.set(0, 0, 0);
  if (!silent) fxMountSummon(G, P.group.position);
}

export function toggleMount(G) {
  const P = G.player;
  if (!P || P.dead || G.state !== 'play') return;
  if (P.mounted) {
    dismount(G);
    G.sfx && G.sfx('dash');
    return;
  }
  if (P.slamming || P.spinT > 0 || P.dashT > 0) return;
  P.mounted = true;
  P.gliding = false;
  P.bowCharging = false;
  P.mount.group.visible = true;
  P.heroModel.position.set(0, 1.06, -0.08);
  fxMountSummon(G, P.group.position);
  G.hud && G.hud.floatText(P.group.position.clone().setY(P.group.position.y + 2.6), '🦌 召唤风灵鹿 · 疾驰!', '#5ef2a8');
  G.sfx && G.sfx('updraft');
}

/* ---------- 切职业入场连携技（共享 6s CD，佩戴奥术涌泉减至 4s） ---------- */
export function triggerIntroSkill(G, classId) {
  const P = G.player, R = G.rpg;
  if (!P || !R || P.dead) return false;
  dismount(G, true);
  R.introCd = hasRelic(G, 'arcanespring') ? 4.0 : 6.0;
  if (hasRelic(G, 'vanguard')) R.vanguardT = 5.0;
  P.hurtCd = Math.max(P.hurtCd, 0.55);
  const pos = P.group.position;

  if (classId === 'ranger') {
    // 游侠入场连携：扇形齐射 5 支穿透冰霜箭 + 后跃拉距
    const camFwd = new THREE.Vector3(-Math.sin(G.camera3.yaw), 0, -Math.cos(G.camera3.yaw)).normalize();
    for (const ang of [-0.28, -0.14, 0, 0.14, 0.28]) {
      firePlayerProjectile(G, {
        kind: 'arrow', yawOffset: ang, dmgMul: 1.05, pierce: true, shatter: true,
        colorOverride: 0x67e8f9, freezeT: 2.8, poiseDmg: 24,
      });
    }
    P.vel.x = -camFwd.x * 11;
    P.vel.z = -camFwd.z * 11;
    P.vel.y = Math.max(P.vel.y, 5.5);
    P.onGround = false;
    fxIntroBurst(G, pos, 0x5ef2a8);
    G.hud && G.hud.floatText(pos.clone().setY(pos.y + 2.5), '🏹 连携入场 · 疾风冰矢!', '#5ef2a8');
    G.sfx && G.sfx('bow');
  } else if (classId === 'mage') {
    // 法师入场连携：星穹引力星爆，聚怪并直接获得 2 层奥术充能
    R.arcaneStacks = Math.min(3, (R.arcaneStacks || 0) + 2);
    const n = G.combat.aoeAttack(G, pos, 10.5, 86, { kind: 'skill', pull: true, poiseDmg: 60, shatter: true });
    const camFwd = new THREE.Vector3(-Math.sin(G.camera3.yaw), 0, -Math.cos(G.camera3.yaw)).normalize();
    fxArcaneCast(G, pos, camFwd, true);
    fxIntroBurst(G, pos, 0xc084fc);
    G.hud && G.hud.floatText(pos.clone().setY(pos.y + 2.5), `✦ 连携入场 · 星穹引力 ×${n}`, '#e9d5ff');
    G.sfx && G.sfx('bolt');
  } else {
    // 剑士入场连携：纯近战断岳重斩（零远程波，高削韧必暴！）
    const n = G.combat.aoeAttack(G, pos, 7.6, 92, { kind: 'sword', guaranteedCrit: true, poiseDmg: 68 });
    fxIntroBurst(G, pos, 0xffd166);
    cracks(G, pos, { color: 0xffd166, n: 10, len: 7.2 });
    hitstop(G, 0.055);
    G.camera3.shake = Math.max(G.camera3.shake, 0.45);
    G.hud && G.hud.floatText(pos.clone().setY(pos.y + 2.5), `⚔ 连携入场 · 断岳斩 ×${n}`, '#ffd166');
    G.sfx && G.sfx('slam');
  }
  return true;
}

function setSkillCd(G, key, baseSec) {
  const P = G.player;
  const dur = Math.max(0.8, baseSec * (G.rpg?.cdMul ? G.rpg.cdMul() : 1));
  P.cds[key] = dur;
  P.cdMax[key] = dur;
}

/* 检测附近是否有正在蓄力/挥击的敌人、地面预警圈或飞来的弹幕（用于触发剑士完美闪避） */
function checkDangerNear(G, pos) {
  for (const e of G.enemies) {
    if (!e.group.visible || e.deadT >= 0) continue;
    const activeThreat = e.state === 'windup' || e.state === 'strike'
      || ((e.state === 'bossSlam' || e.state === 'nova' || e.state === 'skill') && !e.fired);
    if (activeThreat && e.group.position.distanceTo(pos) < (e.boss ? 13.5 : 8.5)) {
      return true;
    }
  }
  if (G.projectiles) {
    for (const pr of G.projectiles) {
      if (pr.mesh.position.distanceTo(pos) < 5.5) return true;
    }
  }
  if (G.zones) {
    for (const z of G.zones) {
      if (z.kind === 'enemyHazard' && z.life < 0.45 && Math.hypot(z.pos.x - pos.x, z.pos.z - pos.z) < z.rad + 1.2) {
        return true;
      }
    }
  }
  return false;
}

/* ---------- 终极奥义（R 键，满 100% 能量释放） ---------- */
export function useUltimate(G) {
  const P = G.player, R = G.rpg;
  if (P.dead || G.state !== 'play' || !R) return;
  if (R.ult < 100) {
    G.hud && G.hud.toast(`奥义能量未满（当前 ${Math.floor(R.ult)}%）— 战斗与收集光灵可充能`, 1600);
    return;
  }
  dismount(G, true);
  R.ult = 0;
  const mode = R.weaponMode || 'sword';
  const pos = P.group.position;
  if (mode === 'bow') {
    P.vel.y = Math.max(P.vel.y, 7.5);
    P.onGround = false;
    spawnCelestialVolley(G);
  } else if (mode === 'staff') {
    R.arcaneStacks = 3;
    triggerSupernova(G);
  } else {
    // 剑士 R · 剑刃风暴（纯近战 5 段黄金连斩，零远程波！）
    P.tempestT = 1.15;
    P.tempestTick = 0;
    P.tempestLeft = 5;
    P.spinT = 1.15;
    P.hurtCd = Math.max(P.hurtCd, 1.35);
    G.hud.floatText(pos.clone().setY(pos.y + 2.6), '⚔ 奥义 · 剑刃风暴!', '#ffd166');
    G.sfx && G.sfx('ult');
  }
}

/* ---------- 技能（近战剑术 / 远程弓箭 / 远程法术 三套完全独立机制） ---------- */
export function useSkill(G, kind) {
  const P = G.player, R = G.rpg;
  if (P.dead || G.state !== 'play') return;
  if (kind === 'ult') { useUltimate(G); return; }
  if (P.cds[kind] > 0) return;
  dismount(G, true);
  const pos = P.group.position;
  // 引力星核遗物：释放 Q 或 T 时产生聚怪脉冲
  if ((kind === 'whirl' || kind === 'slam') && hasRelic(G, 'gravity')) {
    ring(G, pos, { color: 0xc084fc, r0: 8.5, r1: 0.6, life: 0.35, y: 0.6, opacity: 0.75 });
    for (const e of G.enemies) {
      if (!e.group.visible || e.deadT >= 0 || e.boss) continue;
      const dx = pos.x - e.group.position.x, dz = pos.z - e.group.position.z;
      const d = Math.hypot(dx, dz);
      if (d < 9.5 && d > 1.8) {
        e.group.position.x += (dx / d) * Math.min(3.5, d - 1.6);
        e.group.position.z += (dz / d) * Math.min(3.5, d - 1.6);
      }
    }
  }
  const mode = R?.weaponMode || 'sword';
  const names = WEAPON_SKILLS[mode] || WEAPON_SKILLS.sword;

  if (kind === 'whirl') {
    if (mode === 'bow') {
      // 弓箭 Q：连珠穿透箭（极速 3 连发可穿透一整排敌人的黄金穿云箭，命中冰冻触发碎冰）
      setSkillCd(G, 'whirl', 4.5);
      P.burstQ = 3;
      P.burstTick = 0;
      G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.2, 0)), '连珠穿云箭!', '#ffd166');
    } else if (mode === 'staff') {
      // 法杖 Q：奥术飞弹（法阵展开 + 5 枚自动追踪星弹；3 层奥术充能超载增至 7 枚 +35% 伤！）
      setSkillCd(G, 'whirl', 5.0);
      const overloaded = R && R.arcaneStacks >= 3;
      if (overloaded) R.arcaneStacks = 0;
      const angles = overloaded ? [-0.72, -0.48, -0.24, 0, 0.24, 0.48, 0.72] : [-0.55, -0.28, 0, 0.28, 0.55];
      for (const a of angles) {
        firePlayerProjectile(G, {
          kind: 'bolt', yawOffset: a, dmgMul: overloaded ? 1.3 : 0.95, homing: true,
          charged: overloaded, shatter: true, colorOverride: overloaded ? 0xffd166 : 0xc084fc,
        });
      }
      const castDir = new THREE.Vector3(-Math.sin(G.camera3.yaw), 0, -Math.cos(G.camera3.yaw)).normalize();
      fxArcaneCast(G, pos, castDir, overloaded);
      G.hud.floatText(pos.clone().setY(pos.y + 2.2), overloaded ? '超载·奥术飞弹 ×7!' : '奥术飞弹 ×5', overloaded ? '#ffd166' : '#e9d5ff');
      G.sfx && G.sfx('bolt');
    } else {
      // 剑术 Q：近身 360° 旋风斩（微聚怪 + 2 段连击）
      setSkillCd(G, 'whirl', SKILLS.whirl.max);
      P.spinT = 0.48;
      P.whirlTick = 0.22;
      const n = G.combat.aoeAttack(G, pos, 6.0, 56, { kind: 'sword', pull: true });
      fxWhirl(G, pos);
      G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.2, 0)), `${names.whirl} ×${n}`, '#7ef9ff');
      G.sfx && G.sfx('whirl');
    }
  } else if (kind === 'dash') {
    const fwd = new THREE.Vector3(Math.sin(P.yaw), 0, Math.cos(P.yaw));
    if (mode === 'bow') {
      // 弓箭 K：后跃冰霜陷阱（原地布下冰冻陷阱 + 后跃拉开安全距离）
      setSkillCd(G, 'dash', 5.0);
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
      // 法杖 K：星界瞬移 + 冰霜新星（瞬间闪烁 11.5 米，起点与落点双冰环冻伤减速）
      setSkillCd(G, 'dash', 4.5);
      const camFwd = new THREE.Vector3(-Math.sin(G.camera3.yaw), 0, -Math.cos(G.camera3.yaw)).normalize();
      const burstNova = (pt) => {
        ring(G, pt, { color: 0x93c5fd, r0: 0.4, r1: 6.0, life: 0.55, y: 0.22 });
        ring(G, pt, { color: 0xc084fc, r0: 0.3, r1: 4.2, life: 0.4, y: 0.8 });
        pillar(G, pt, { color: 0xc084fc, radius: 1.3, height: 13, life: 0.45, opacity: 0.65 });
        sparks(G, pt.clone().setY(pt.y + 1), { color: 0x93c5fd, n: 26, speed: 10, up: 6 });
        for (const e of G.enemies) {
          if (!e.group.visible || e.deadT >= 0) continue;
          if (Math.hypot(e.group.position.x - pt.x, e.group.position.z - pt.z) < 5.6) {
            e.slowT = 3.2;
            damageEnemy(G, e, G.rpg ? G.rpg.dmg(48, 'skill') : 48, camFwd);
          }
        }
      };
      const fromPos = pos.clone();
      burstNova(fromPos);
      const nx = Math.max(-BOUND, Math.min(BOUND, pos.x + camFwd.x * 11.5));
      const nz = Math.max(-BOUND, Math.min(BOUND, pos.z + camFwd.z * 11.5));
      pos.set(nx, Math.max(terrainHeight(nx, nz), WATER_LEVEL - 0.5) + 0.15, nz);
      burstNova(pos.clone());
      fxBlinkBeam(G, fromPos, pos);
      P.hurtCd = Math.max(P.hurtCd, 0.55);
      G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.2, 0)), '星界瞬移!', '#c084fc');
      G.sfx && G.sfx('bolt');
    } else {
      // 剑术 K：疾风突进斩（敌袭瞬间触发完美闪避，回满体力并强化下次斩击！）
      setSkillCd(G, 'dash', SKILLS.dash.max);
      const perfect = checkDangerNear(G, pos);
      P.dashT = 0.3;
      P.dashDir.copy(fwd);
      P.vel.y = Math.max(P.vel.y, 0);
      P.dashHit = new Set(); P.dashTrailT = 0;
      fxDashStart(G, pos, P.dashDir);
      P.hurtCd = Math.max(P.hurtCd, perfect ? 0.85 : 0.48);
      if (perfect && R) {
        R.perfectDodgeT = 4.5;
        P.stamina = P.maxStamina;
        fxPerfectDodge(G, pos);
        G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.4, 0)), '⚡ 完美闪避! 下击必暴', '#ffd166');
        G.sfx && G.sfx('dodge');
      } else {
        G.sfx && G.sfx('dash');
      }
    }
  } else if (kind === 'heal') {
    if (mode === 'bow') {
      // 弓箭 V：猎鹰疾步（6 秒极速连射 + 鹰眼必暴 + 移速提升 + 回复生命与满体力）
      setSkillCd(G, 'heal', 16);
      P.hawkT = 6.0;
      const healAmt = Math.round(P.maxHp * 0.25);
      P.hp = Math.min(P.maxHp, P.hp + healAmt);
      P.stamina = P.maxStamina;
      ring(G, pos, { color: 0x34d399, r0: 0.5, r1: 4.5, life: 0.6, y: 0.2 });
      sparks(G, pos.clone().setY(pos.y + 1), { color: 0x8affc1, n: 22, speed: 6, up: 7 });
      G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.3, 0)), '猎鹰疾步! 射速×2', '#8affc1');
      G.sfx && G.sfx('heal');
    } else if (mode === 'staff') {
      // 法杖 V：星辰护盾（8 秒减伤 60% + 周围星火灼烧 + 持续缓回 + 立即满 3 层充能）
      setSkillCd(G, 'heal', 16);
      P.shieldT = 8.0;
      P.shieldTick = 0;
      if (R) R.arcaneStacks = 3;
      ring(G, pos, { color: 0xc084fc, r0: 0.5, r1: 4.2, life: 0.6, y: 0.3 });
      G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.3, 0)), '星辰护盾 · 奥术满充能!', '#e9d5ff');
      G.sfx && G.sfx('heal');
    } else {
      // 剑术 V：风之祝福（大额瞬回 + 6 秒疾风剑势：攻速+30%、暴击+15%）
      setSkillCd(G, 'heal', SKILLS.heal.max);
      const healAmt = Math.max(45, Math.round(P.maxHp * 0.45));
      P.hp = Math.min(P.maxHp, P.hp + healAmt);
      if (R) R.bladeFuryT = 6.0;
      G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.2, 0)), `+${healAmt} ❤ · 疾风剑势!`, '#8affc1');
      fxHeal(G, pos);
      G.sfx && G.sfx('heal');
    }
  } else if (kind === 'slam') {
    if (mode === 'bow') {
      // 弓箭 T：万箭齐发（持续 3 秒的实体箭雨领域）
      setSkillCd(G, 'slam', 12);
      spawnArrowRain(G);
    } else if (mode === 'staff') {
      // 法杖 T：重力奇点 + 陨星天降（满 3 层充能时触发超载陨星！）
      setSkillCd(G, 'slam', 14);
      const overloaded = R && R.arcaneStacks >= 3;
      if (overloaded) R.arcaneStacks = 0;
      spawnMeteorBlackhole(G, overloaded);
    } else {
      // 剑术 T：裂空坠（地面跃起坠击 或 空中直接高空俯冲坠击！）
      setSkillCd(G, 'slam', SKILLS.slam.max);
      P.slamStartY = pos.y;
      if (P.onGround) {
        P.vel.y = 15.5;
        P.onGround = false;
      } else {
        P.vel.y = Math.min(P.vel.y, -12);
      }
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

  /* ---- 冲刺与体力（骑乘风灵鹿时移速 ×1.72 且疾驰不消耗耐力） ---- */
  const stamMul = G.rpg?.staminaMul ? G.rpg.staminaMul() : 1;
  const wantSprint = input.keys.has('ShiftLeft') || input.keys.has('ShiftRight');
  const sprinting = wantSprint && moving && (P.mounted || P.stamina > 1) && P.onGround;
  if (sprinting && !P.mounted) P.stamina = Math.max(0, P.stamina - 16 * stamMul * dt);
  const mountMul = P.mounted ? 1.72 : 1;
  const speed = (sprinting ? SPRINT : WALK) * (G.rpg?.speedMul || 1) * (P.hawkT > 0 ? 1.32 : 1) * (G.rpg?.bladeFuryT > 0 ? 1.15 : 1) * mountMul;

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

  /* ---- 陡坡滑行：坡度超限则消除上坡分量（骑乘爬坡更强） ---- */
  if (P.onGround && P.dashT <= 0) {
    const sl = terrainSlope(P.group.position.x, P.group.position.z);
    if (sl > (P.mounted ? 1.38 : MAX_SLOPE)) {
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
    P.vel.y = P.mounted ? JUMP_V * 1.18 : JUMP_V;
    P.onGround = false;
    G.sfx && G.sfx('jump');
  }
  P.gliding = false;
  if (!P.onGround) {
    P.vel.y -= GRAVITY * dt;
    if (P.slamming && P.vel.y < 0) P.vel.y -= 42 * dt; // 坠击加速下落
    else if (input.keys.has('Space') && P.vel.y < 0 && P.stamina > 0.5) {
      if (P.mounted) dismount(G, true);
      P.vel.y = Math.max(P.vel.y, -GLIDE_FALL);
      P.gliding = true;
      const glideRelic = hasRelic(G, 'windplume') ? 0.6 : 1;
      P.stamina = Math.max(0, P.stamina - 9 * stamMul * glideRelic * dt);
    }
  }
  // 御风之羽遗物：滑翔或骑乘期间持续回复生命与奥义能量
  if ((P.gliding || P.mounted) && hasRelic(G, 'windplume')) {
    P.hp = Math.min(P.maxHp, P.hp + P.maxHp * 0.04 * dt);
    addUlt(G, 4 * dt);
  }

  /* ---- 上升气流风场：踏入即腾空御风滑翔 ---- */
  if (P.updraftCd > 0) P.updraftCd -= dt;
  if (G.world?.updrafts && P.updraftCd <= 0 && !P.slamming) {
    const px = P.group.position.x, py = P.group.position.y, pz = P.group.position.z;
    for (const u of G.world.updrafts) {
      if (Math.hypot(px - u.x, pz - u.z) < u.r && py >= u.y - 1 && py <= u.y + u.h) {
        P.vel.y = Math.max(P.vel.y, 21.5);
        P.onGround = false;
        P.stamina = Math.min(P.maxStamina, P.stamina + 30);
        P.updraftCd = 0.65;
        fxUpdraftBurst(G, P.group.position);
        G.hud.floatText(P.group.position.clone().setY(py + 2.2), '御风腾空! 按住空格滑翔', '#7ef9ff');
        G.sfx && G.sfx('updraft');
        break;
      }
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
        // 近战裂空坠落地范围伤害（从高空坠下获得额外范围与伤害加成！）
        P.slamming = false;
        const dropH = Math.max(0, (P.slamStartY || pos.y) - pos.y);
        const airMul = 1 + Math.min(0.65, dropH * 0.045);
        const rad = 7.5 + Math.min(3.5, dropH * 0.22);
        const n = G.combat.aoeAttack(G, pos, rad, Math.round(92 * airMul), { kind: 'sword', guaranteedCrit: dropH > 6 });
        fxSlamLand(G, pos);
        const tag = dropH > 6 ? `高空裂空坠 +${Math.round((airMul - 1) * 100)}% ×${n}` : `裂空坠 ×${n}`;
        G.hud.floatText(pos.clone().add(new THREE.Vector3(0, 2.4, 0)), tag, '#ffd166');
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

  /* ---- 攻击（剑士纯近战三连斩 / 游侠蓄力拉弓放箭 / 法师奥术充能星弹） ---- */
  P.attackCd -= dt;
  if (P.comboT > 0) P.comboT -= dt; else P.combo = 0;
  const mode = G.rpg?.weaponMode || 'sword';
  const wantAttack = input.attackPressed || input.keys.has('KeyJ') || input.attackHeld;
  if (wantAttack && P.mounted) dismount(G, true);

  if (mode === 'bow') {
    // 游侠拉弓：按下立即拉弦，按住持续蓄力，松手（或轻点满最小拉弦动画后）射出！
    if (wantAttack && !P.bowCharging && P.attackCd <= 0) {
      P.bowCharging = true;
      P.bowCharge = 0;
      P.bowReleaseQueued = !input.attackHeld && !input.keys.has('KeyJ');
      P.bowChargeFullPlayed = false;
      P.attackT = 0;
      P.yaw = Math.atan2(-Math.sin(G.camera3.yaw), -Math.cos(G.camera3.yaw));
    }
    if (P.bowCharging) {
      const fast = P.hawkT > 0;
      const rate = fast ? 3.2 : 2.05;
      P.bowCharge = Math.min(1, P.bowCharge + dt * rate);
      P.yaw = Math.atan2(-Math.sin(G.camera3.yaw), -Math.cos(G.camera3.yaw));
      if (P.bowCharge >= 0.98 && !P.bowChargeFullPlayed) {
        P.bowChargeFullPlayed = true;
        G.sfx && G.sfx('chargeFull');
      }
      const stillHolding = input.attackHeld || input.keys.has('KeyJ');
      if (!stillHolding) P.bowReleaseQueued = true;
      // 保证至少拉弦到 0.24 以便肉眼清晰看到 V 形拉弓动作；蓄满松手触发穿云狙击箭！
      if (P.bowReleaseQueued && P.bowCharge >= 0.24) {
        const full = P.bowCharge >= 0.85;
        P.bowCharging = false;
        P.bowReleaseQueued = false;
        P.attackCd = fast ? 0.2 : (full ? 0.44 : 0.34);
        P.attackT = 0.14;
        firePlayerProjectile(G, {
          kind: 'arrow',
          dmgMul: full ? 2.15 : (fast ? 1.25 : 1 + P.bowCharge * 0.35),
          pierce: full || fast,
          charged: full,
          shatter: full || fast,
        });
        if (full) {
          ring(G, pos, { color: 0xffd166, r0: 0.4, r1: 3.2, life: 0.3, y: 1.3 });
          G.hud.floatText(pos.clone().setY(pos.y + 2.2), '穿云满蓄力!', '#ffd166');
        }
        G.sfx && G.sfx('bow');
        P.bowCharge = 0;
      }
    }
  } else {
    P.bowCharging = false; P.bowCharge = 0;
    if ((input.attackPressed || input.keys.has('KeyJ')) && P.attackCd <= 0) {
      P.attackT = 0;
      if (mode === 'staff') {
        P.attackCd = 0.44;
        firePlayerProjectile(G, { kind: 'bolt' });
        if (G.rpg) {
          G.rpg.arcaneStacks = Math.min(3, (G.rpg.arcaneStacks || 0) + 1);
          if (G.rpg.arcaneStacks === 3) {
            ring(G, pos, { color: 0xffd166, r0: 0.5, r1: 2.6, life: 0.35, y: 1.2 });
          }
        }
        G.sfx && G.sfx('bolt');
      } else {
        // 纯正近战三连斩（不发波，第 3 段重劈宽弧刀光；疾风剑势攻速 +30%）
        const cIdx = P.combo % 3;
        P.combo = (P.combo + 1) % 3;
        P.comboT = 1.15;
        const speedMul = G.rpg?.bladeFuryT > 0 ? 0.72 : 1;
        P.attackCd = (cIdx === 2 ? 0.54 : 0.40) * speedMul;
        G.sfx && G.sfx('swing');
        G.events.push({ type: 'playerAttack', time: G.now, heavy: cIdx === 2 });
        if (G.rpg) fxSwing(G, P.group.position, P.yaw, cIdx === 2 ? 0xffd166 : (G.rpg.weaponColor || 0xcfe8ff), G.rpg.tier, cIdx);
      }
    }
  }
  P.attackT += dt;

  // 剑士 Q 旋风斩第 2 段连击
  if (P.whirlTick > 0) {
    P.whirlTick -= dt;
    if (P.whirlTick <= 0) {
      G.combat.aoeAttack(G, pos, 6.2, 54, { kind: 'sword', pull: true });
    }
  }

  // 剑士 R 终极奥义 · 剑刃风暴（5 段纯近战黄金连斩）
  if (P.tempestT > 0) {
    P.tempestT -= dt;
    P.tempestTick -= dt;
    if (P.tempestTick <= 0 && P.tempestLeft > 0) {
      P.tempestLeft--;
      const finale = P.tempestLeft === 0;
      P.tempestTick = finale ? 0.5 : 0.22;
      fxBladeTempest(G, pos, P.yaw, finale);
      const n = G.combat.aoeAttack(G, pos, finale ? 9.5 : 7.0, finale ? 140 : 58, {
        kind: 'sword', pull: !finale, guaranteedCrit: finale, ultGain: 0,
      });
      G.sfx && G.sfx(finale ? 'slam' : 'whirl');
      if (finale) G.hud.floatText(pos.clone().setY(pos.y + 2.6), `剑刃终结 ×${n}`, '#ffd166');
    }
  }

  // 游侠 Q 连珠穿透箭连发计时（每箭在弓前展开旋转金色狙击圣环 + 碎冰）
  if (P.burstQ > 0) {
    P.burstTick -= dt;
    if (P.burstTick <= 0) {
      P.burstTick = 0.11;
      P.burstQ--;
      firePlayerProjectile(G, { kind: 'arrow', dmgMul: 1.35, pierce: true, shatter: true, colorOverride: 0xffd166 });
      const bDir = new THREE.Vector3(Math.sin(P.yaw), 0, Math.cos(P.yaw)).normalize();
      fxSnipeRing(G, pos, bDir, 0xffd166, 1.15);
      G.sfx && G.sfx('bow');
    }
  }
  // 游侠 V 猎鹰疾步 / 剑士 V 疾风剑势 双层旋转符文光环 + 翠绿风痕火花
  const auraActive = P.hawkT > 0 || (G.rpg?.bladeFuryT > 0);
  if (P.hawkT > 0) P.hawkT = Math.max(0, P.hawkT - dt);
  if (P.hawkRing) {
    P.hawkRing.visible = auraActive;
    if (auraActive) {
      const { hOuter, hInner, hOuterMat, hInnerMat } = P.hawkRing.userData;
      const isHawk = P.hawkT > 0;
      hOuterMat.color.setHex(isHawk ? 0x34d399 : 0x7ef9ff);
      hInnerMat.color.setHex(isHawk ? 0xffd166 : 0xffffff);
      hOuter.rotation.y += dt * 3.8;
      hInner.rotation.y -= dt * 5.2;
      P.hawkRing.scale.setScalar(1 + Math.sin(performance.now() * 0.01) * 0.1);
      if (isHawk && moving && Math.random() < 0.45) {
        sparks(G, pos.clone().setY(pos.y + 0.9), { color: 0x8affc1, n: 1, speed: 2.5, up: 1.8, life: 0.35, gravity: 1 });
      }
    }
  }
  // 法师 V 星辰护盾（双层反向旋转能量球 + 3 颗公转星辰卫星 + 灼烧紫电脉冲）
  if (P.shieldT > 0) {
    P.shieldT = Math.max(0, P.shieldT - dt);
    P.shieldMesh.visible = true;
    const { sOuter, sInner, sOrbit } = P.shieldMesh.userData;
    sOuter.rotation.y += dt * 1.4;
    sOuter.rotation.x += dt * 0.7;
    sInner.rotation.y -= dt * 1.8;
    sOrbit.rotation.y += dt * 3.8;
    P.hp = Math.min(P.maxHp, P.hp + P.maxHp * 0.04 * dt);
    P.shieldTick -= dt;
    if (P.shieldTick <= 0) {
      P.shieldTick = 0.65;
      ring(G, pos, { color: 0xc084fc, r0: 1.2, r1: 4.2, life: 0.35, y: 0.9, opacity: 0.65 });
      G.combat && G.combat.aoeAttack(G, pos, 3.8, 22, { kind: 'skill', ultGain: 1 });
    }
  } else if (P.shieldMesh) {
    P.shieldMesh.visible = false;
  }

  /* ---- 体力回复 / 生命回复 ---- */
  if (!sprinting && !P.gliding) P.stamina = Math.min(P.maxStamina, P.stamina + 20 * dt);
  P.regenDelay -= dt;
  P.hurtCd -= dt;
  if (P.regenDelay <= 0 && P.hp > 0) {
    P.hp = Math.min(P.maxHp, P.hp + 2.4 * (G.rpg?.regenMul || 1) * dt);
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

  // 风灵鹿坐骑奔跑动画与青风蹄痕
  if (P.mounted && P.mount) {
    const mp = P.mount.parts;
    const gallop = moving ? (sprinting ? 15 : 11) : 2.2;
    P.mountPhase += dt * gallop;
    const amp = moving ? (sprinting ? 0.92 : 0.68) : 0.05;
    if (mp.legFL) {
      mp.legFL.rotation.x = Math.sin(P.mountPhase) * amp;
      mp.legFR.rotation.x = Math.sin(P.mountPhase + 0.6) * amp;
      mp.legBL.rotation.x = -Math.sin(P.mountPhase + 0.3) * amp;
      mp.legBR.rotation.x = -Math.sin(P.mountPhase + 0.9) * amp;
    }
    if (mp.neck) mp.neck.rotation.x = Math.sin(P.mountPhase) * (moving ? 0.14 : 0.04);
    if (mp.core) mp.core.rotation.y += dt * 3.2;
    if (mp.tail) mp.tail.rotation.y = Math.sin(P.mountPhase * 0.8) * 0.35;
    if (mp.aura) mp.aura.rotation.y += dt * 2.5;
    if (moving && P.onGround && Math.random() < (sprinting ? 0.65 : 0.35)) {
      sparks(G, pos.clone().setY(pos.y + 0.25), { color: 0x7ef9ff, n: 1, speed: 2.2, up: 1.5, life: 0.38, gravity: 2, size: 0.9 });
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

  const setBowDraw = (pull, full = false) => {
    // 弓臂弯曲 + 两段弓弦向后拉成明显 V 形 + 箭矢后拉 + 蓄力光环（满蓄力变金！）
    if (limbTop) limbTop.rotation.x = -pull * 0.34;
    if (limbBot) limbBot.rotation.x = pull * 0.34;
    if (strTop) strTop.rotation.x = pull * 0.62;
    if (strBot) strBot.rotation.x = -pull * 0.62;
    if (nocked) nocked.position.z = -pull * 0.52;
    if (chargeRing) {
      chargeRing.material.opacity = pull > 0.05 ? 0.9 * pull : 0;
      chargeRing.material.color.setHex(full ? 0xffd166 : 0x7ef9ff);
      chargeRing.scale.setScalar(1.65 - pull * 0.78);
    }
  };

  if (P.mounted) {
    // 骑乘风灵鹿坐姿：双腿自然前伸夹鞍，双手轻握鹿缰
    armR.rotation.x = -0.85; armR.rotation.z = 0.2;
    armL.rotation.x = -0.85; armL.rotation.z = -0.2;
    if (legR) { legR.rotation.x = -0.95; legL.rotation.x = -0.95; }
    if (P.parts.cape) P.parts.cape.rotation.x = (moving ? 0.85 : 0.28) + Math.sin(performance.now() * 0.01) * 0.1;
    if (P.parts.runeRing) P.parts.runeRing.rotation.z += dt * 1.8;
    return;
  }

  if (P.spinT > 0) {
    armR.rotation.x = -1.6; armR.rotation.z = 1.2;
    armL.rotation.x = -1.6; armL.rotation.z = -1.2;
  } else if (mode === 'bow') {
    // 侧身射箭姿态：左手平举长弓，右手大幅度抬肘外拉弓弦，背后视角一眼可见拉弓动作！
    if (P.bowCharging) {
      const pull = Math.min(1, P.bowCharge);
      armL.rotation.x = -1.55;
      armL.rotation.z = -0.22;
      armR.rotation.x = -1.42 + pull * 0.62;
      armR.rotation.z = 0.45 + pull * 0.92;
      if (nocked) nocked.visible = true;
      setBowDraw(pull, pull >= 0.85);
    } else if (P.attackT < 0.42) {
      // 刚放弦回弹：箭已离弦，弓弦弹直，右手向后上方扬开
      const rel = Math.min(1, (P.attackT - 0.12) / 0.3);
      armL.rotation.x = -1.55 - (1 - rel) * 0.14;
      armL.rotation.z = -0.22;
      armR.rotation.x = -0.85 + rel * 0.25;
      armR.rotation.z = 1.25 - rel * 0.75;
      if (nocked) nocked.visible = rel > 0.55;
      setBowDraw(0, false);
    } else {
      armL.rotation.x = -1.32 + sw * 0.12;
      armL.rotation.z = -0.18;
      armR.rotation.x = -0.95 - sw * 0.15;
      armR.rotation.z = 0.42;
      if (nocked) nocked.visible = true;
      setBowDraw(0, false);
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
  const P = G.player, R = G.rpg;
  if (P.dead || P.hurtCd > 0) return;
  if (P.mounted) dismount(G, true);
  if (P.shieldT > 0) dmg = Math.max(1, Math.round(dmg * 0.4)); // 星辰护盾减伤 60%
  // 不死鸟羽遗物：免疫一次致命伤并爆发火焰回血
  if (P.hp - dmg <= 0 && R && hasRelic(G, 'phoenix') && (R.phoenixCd || 0) <= 0) {
    R.phoenixCd = 90;
    P.hp = Math.max(1, Math.round(P.maxHp * 0.45));
    P.hurtCd = 1.8;
    const pos = P.group.position;
    ring(G, pos, { color: 0xff6b2b, r0: 0.6, r1: 9.5, life: 0.7, y: 0.4, opacity: 0.98 });
    pillar(G, pos, { color: 0xffd166, radius: 2.2, height: 22, life: 0.8, opacity: 0.8 });
    sparks(G, pos.clone().setY(pos.y + 1.2), { color: 0xff9f1c, n: 40, speed: 12, up: 10 });
    G.combat && G.combat.aoeAttack(G, pos, 8.5, 75, { kind: 'skill', poiseDmg: 45 });
    G.hud && G.hud.floatText(pos.clone().setY(pos.y + 2.6), '🔥 不死鸟羽触发 · 浴火重生!', '#ff9f1c');
    G.sfx && G.sfx('beacon');
    return;
  }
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
  dismount(G, true);
  const rp = P.respawnPoint;
  P.group.position.set(rp.x, terrainHeight(rp.x, rp.z) + 0.2, rp.z);
  P.vel.set(0, 0, 0);
  P.hp = P.maxHp;
  P.stamina = P.maxStamina;
  P.dead = false;
  P.regenDelay = 0;
  P.slamming = false;
  P.dashT = 0;
  P.spinT = 0;
  P.whirlTick = 0;
  P.burstQ = 0;
  P.tempestT = 0;
  P.tempestLeft = 0;
  P.bowCharging = false;
  P.bowCharge = 0;
  P.bowReleaseQueued = false;
  P.shieldT = 0;
  P.hawkT = 0;
  if (P.shieldMesh) P.shieldMesh.visible = false;
  if (P.hawkRing) P.hawkRing.visible = false;
  if (G.rpg) {
    G.rpg.combo = 0;
    G.rpg.comboT = 0;
    G.rpg.perfectDodgeT = 0;
    G.rpg.bladeFuryT = 0;
    G.rpg.arcaneStacks = 0;
  }
  if (G.quest) {
    G.quest.channelTarget = null;
    G.hud && G.hud.setChannel(null);
  }
}
