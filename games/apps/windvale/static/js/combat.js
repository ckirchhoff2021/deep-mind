/* 云野纪 · WINDVALE — 战斗模块
 * 敌人 AI（史莱姆/石魔像/守卫）、伤害判定、命中粒子、飘字。
 */
import * as THREE from 'three';
import { buildSlime, buildGolem, buildWolf, buildBat, buildMage, buildBoss } from './assets.js';
import { terrainHeight, findLandSpot, WATER_LEVEL } from './world.js';
import { hurtPlayer } from './player.js';
import { ring, pillar, sparks, cracks, debris, hitstop } from './vfx.js';

const ENEMY_DEFS = {
  slime:    { hp: 55,  dmg: 9,  speed: 4.6, detect: 15, range: 2.1,  scale: 1.0,  score: 40 },
  wolf:     { hp: 75,  dmg: 12, speed: 6.9, detect: 20, range: 2.3,  scale: 1.0,  score: 65 },
  bat:      { hp: 48,  dmg: 10, speed: 6.2, detect: 21, range: 2.2,  scale: 1.0,  score: 55 },
  mage:     { hp: 85,  dmg: 14, speed: 3.4, detect: 24, range: 13.5, scale: 1.05, score: 110, ranged: true },
  golem:    { hp: 130, dmg: 16, speed: 3.1, detect: 17, range: 2.7,  scale: 1.15, score: 90 },
  guardian: { hp: 260, dmg: 20, speed: 3.6, detect: 22, range: 3.0,  scale: 1.5,  score: 200 },
  boss:     { hp: 620, dmg: 26, speed: 4.1, detect: 32, range: 4.2,  scale: 2.15, score: 800 },
};

const BOSS_DEFS = [
  { variant: 'frost',   name: '霜潮巨兽', x: 155,  z: -135, level: 8 },
  { variant: 'shadow',  name: '暗影领主', x: -215, z: -150, level: 12 },
  { variant: 'inferno', name: '炎魔暴君', x: 215,  z: 145,  level: 16 },
];

let enemyId = 0;

/* 敌人等级：离出生点越远越强（1~12） */
function levelAt(x, z) {
  const d = Math.hypot(x + 165, z - 145);
  return Math.min(12, 1 + Math.floor(d / 70));
}

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function spawnEnemy(G, type, x, z, opts = {}) {
  const def = ENEMY_DEFS[type];
  const guardian = type === 'guardian';
  const boss = type === 'boss';
  const kind = opts.kind || (guardian ? 'golem' : type);
  const elite = !!opts.elite;
  const level = opts.level ?? levelAt(x, z);
  const sc = def.scale * (elite ? 1.35 : 1);
  const built = kind === 'slime' ? buildSlime(sc, guardian)
    : kind === 'wolf' ? buildWolf(sc)
    : kind === 'bat' ? buildBat(sc)
    : kind === 'mage' ? buildMage(sc)
    : kind === 'boss' ? buildBoss(opts.variant || 'inferno', sc)
    : buildGolem(sc, guardian);
  const hpMul = (1 + 0.22 * (level - 1)) * (elite ? 2.6 : 1);
  const dmgMul = (1 + 0.1 * (level - 1)) * (elite ? 1.5 : 1);
  const y = terrainHeight(x, z);
  built.group.position.set(x, y, z);
  G.scene.add(built.group);

  // 血条
  const bar = makeHpBar();
  const barY = { slime: 1.7, wolf: 1.55, bat: 1.15, mage: 2.5, golem: 2.55, boss: 3.35 };
  bar.group.position.y = barY[kind] || 2.35;   // 父级已缩放 sc，这里用局部高度
  if (boss) bar.fill.material.color.setHex(0xc084fc);
  else if (elite) bar.fill.material.color.setHex(0xffd166);
  bar.group.visible = false;
  built.group.add(bar.group);

  const e = {
    id: ++enemyId, type, kind, guardian, boss,
    name: opts.name || '', variant: opts.variant || '',
    ranged: !!def.ranged,
    group: built.group, parts: built.parts, bar,
    home: new THREE.Vector3(x, y, z),
    waypoint: new THREE.Vector3(x, y, z),
    hp: def.hp * hpMul, maxHp: def.hp * hpMul,
    baseScale: sc, level, elite,
    xp: Math.round(def.score * 0.45 * (1 + 0.18 * (level - 1)) * (elite ? 3 : 1) * (boss ? 1.6 : 1)),
    dmg: Math.round(def.dmg * dmgMul), speed: def.speed, detect: def.detect, range: def.range,
    score: def.score,
    state: 'patrol', t: Math.random() * 2, fired: false, novaCd: 4,
    attackCd: 0, deadT: -1, respawnT: -1,
    aggro: !!opts.aggro,
    hopPhase: Math.random() * 6,
  };
  if (elite) {
    const aura = new THREE.Mesh(
      new THREE.RingGeometry(0.9 * sc, 1.25 * sc, 28).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xff4d4d, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
    );
    aura.position.y = 0.08;
    built.group.add(aura);
  }
  G.enemies.push(e);
  return e;
}

function makeHpBar() {
  const bg = new THREE.Mesh(
    new THREE.PlaneGeometry(1.3, 0.16),
    new THREE.MeshBasicMaterial({
      color: 0x11151f, transparent: true, opacity: 0.78,
      depthTest: false, depthWrite: false, fog: false, toneMapped: false,
    })
  );
  const fill = new THREE.Mesh(
    new THREE.PlaneGeometry(1.24, 0.1),
    new THREE.MeshBasicMaterial({
      color: 0xff5a5a, transparent: true, opacity: 1,
      depthTest: false, depthWrite: false, fog: false, toneMapped: false,
    })
  );
  fill.position.z = 0.01;
  const group = new THREE.Group();
  group.add(bg, fill);
  bg.renderOrder = 90; fill.renderOrder = 91;
  return { group, fill };
}

export function initCombat(G) {
  G.enemies = [];
  G.particles = [];
  G.projectiles = [];
  G.playerShots = [];
  G.zones = [];
  G.activeBoss = null;
  G.aimLock = null;
  initAimVisuals(G);
  // 野外分布（大地图加密营地）
  const camps = [
    [-140, 90], [60, 180], [-60, -180], [180, 45], [-270, -45],
    [120, -210], [-180, 255], [270, -90], [-320, 150], [230, 230],
    [-30, -290], [320, -200], [-230, -260], [90, 320],
  ];
  for (const [cx, cz] of camps) {
    const n = 4 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const s = findLandSpot(cx + (Math.random() - 0.5) * 30, cz + (Math.random() - 0.5) * 30);
      spawnEnemy(G, 'slime', s.x, s.z);
    }
  }
  const golemSpots = [
    [-90, -90], [150, 240], [-240, 180], [90, 60], [-180, -220],
    [280, 40], [-40, 240], [210, -150], [-310, -120],
  ];
  for (const [gx, gz] of golemSpots) {
    const s = findLandSpot(gx, gz);
    spawnEnemy(G, 'golem', s.x, s.z);
  }

  /* 额外营地：固定种子随机分布全图，含石魔像与精英 */
  const rnd = seeded(9091);
  let camps2 = 0, guard = 0;
  while (camps2 < 70 && guard++ < 9000) {
    const cx = (rnd() - 0.5) * 740, cz = (rnd() - 0.5) * 740;
    if (Math.hypot(cx + 165, cz - 145) < 55) continue;       // 出生点安全区
    if (Math.hypot(cx, cz) < 35) continue;                    // 灯塔平台
    const c = findLandSpot(cx, cz, WATER_LEVEL + 2.2, 0.6);
    if (Math.hypot(c.x - cx, c.z - cz) > 20) continue;
    camps2++;
    const n = 4 + Math.floor(rnd() * 3);
    const theme = rnd();
    for (let i = 0; i < n; i++) {
      const s = findLandSpot(c.x + (rnd() - 0.5) * 24, c.z + (rnd() - 0.5) * 24);
      let kind;
      if (theme < 0.24) kind = rnd() < 0.75 ? 'wolf' : 'bat';
      else if (theme < 0.44) kind = rnd() < 0.75 ? 'bat' : 'mage';
      else if (theme < 0.62) kind = i === 0 || rnd() < 0.45 ? 'mage' : 'golem';
      else if (theme < 0.80) kind = rnd() < 0.55 ? 'golem' : 'wolf';
      else kind = rnd() < 0.7 ? 'slime' : 'wolf';
      spawnEnemy(G, kind, s.x, s.z, { elite: i === 0 && rnd() < 0.4 });
    }
  }

  /* 世界首领（3 位镇守各地的 Boss） */
  for (const b of BOSS_DEFS) {
    const s = findLandSpot(b.x, b.z, WATER_LEVEL + 2.4, 0.55);
    spawnEnemy(G, 'boss', s.x, s.z, { variant: b.variant, name: b.name, level: b.level });
  }
}

export function updateCombat(G, dt) {
  const P = G.player;
  const ppos = P.group.position;
  let nearBoss = null, nearBossD = 48;

  for (const e of G.enemies) {
    /* 死亡与重生 */
    if (e.deadT >= 0) {
      e.deadT += dt;
      e.group.position.y -= dt * 0.8;
      e.group.scale.multiplyScalar(Math.pow(0.3, dt));
      if (e.deadT > 0.9) {
        e.group.visible = false;
        e.deadT = -1;
        e.respawnT = (e.guardian || e.boss) ? -2 : 50; // 守卫与首领不重生
      }
      continue;
    }
    if (!e.group.visible) {
      if (e.respawnT === -2) continue;
      e.respawnT -= dt;
      if (e.respawnT <= 0 && ppos.distanceTo(e.home) > 40) {
        e.group.visible = true;
        e.group.scale.setScalar(e.baseScale);
        e.group.position.copy(e.home);
        e.hp = e.maxHp;
        e.state = 'patrol';
      }
      continue;
    }

    const dist = e.group.position.distanceTo(ppos);
    if (e.boss && dist < nearBossD) { nearBoss = e; nearBossD = dist; }
    if (dist > 170) continue; // 远处冻结

    e.t += dt;
    e.attackCd -= dt;
    if (e.slowT > 0) e.slowT -= dt;
    if (e.boss) e.novaCd -= dt;
    const epos = e.group.position;
    const spdMul = e.slowT > 0 ? 0.35 : 1;

    switch (e.state) {
      case 'patrol': {
        if (e.aggro || dist < e.detect) { e.state = 'chase'; break; }
        const toWp = e.waypoint.clone().sub(epos).setY(0);
        if (toWp.length() < 1.2 || e.t > 7) {
          e.t = 0;
          const s = findLandSpot(
            e.home.x + (Math.random() - 0.5) * 26,
            e.home.z + (Math.random() - 0.5) * 26,
            WATER_LEVEL + 0.8, 1.2
          );
          e.waypoint.set(s.x, 0, s.z);
        } else {
          moveEnemy(G, e, toWp.normalize(), e.speed * 0.5, dt);
        }
        break;
      }
      case 'chase': {
        if (!e.aggro && dist > e.detect * 2.2) { e.state = 'patrol'; break; }
        if (e.ranged) {
          if (dist < 6.5) {
            const away = epos.clone().sub(ppos).setY(0).normalize();
            moveEnemy(G, e, away, e.speed * 0.9, dt);
          } else if (dist <= e.range && e.attackCd <= 0) {
            e.state = 'windup'; e.t = 0; e.fired = false; break;
          } else if (dist > e.range * 0.85) {
            const to = ppos.clone().sub(epos).setY(0).normalize();
            moveEnemy(G, e, to, e.speed, dt);
          }
          break;
        }
        if (e.boss && e.novaCd <= 0 && dist < 24 && dist > 4.5) {
          e.state = 'nova'; e.t = 0; e.fired = false; break;
        }
        if (dist < e.range) { e.state = 'windup'; e.t = 0; e.fired = false; break; }
        const to = ppos.clone().sub(epos).setY(0).normalize();
        moveEnemy(G, e, to, e.speed * spdMul, dt);
        break;
      }
      case 'nova': {
        // 首领技能：蓄力后释放 8 向环状法球弹幕
        e.group.rotation.y = Math.atan2(ppos.x - epos.x, ppos.z - epos.z);
        flashEnemy(e, Math.min(1, e.t / 0.85));
        if (e.parts.armR) { e.parts.armR.rotation.x = -2.4; e.parts.armL.rotation.x = -2.4; }
        if (e.t >= 0.85 && !e.fired) {
          e.fired = true;
          e.novaCd = 6.5;
          spawnBossNova(G, e);
          unflash(e);
        }
        if (e.t >= 1.25) { e.state = 'recover'; e.t = 0; }
        break;
      }
      case 'windup': {
        // 蓄力闪烁
        const dur = e.ranged ? 0.72 : (e.kind === 'wolf' ? 0.38 : 0.55);
        const k = Math.min(1, e.t / dur);
        e.group.rotation.y = Math.atan2(ppos.x - epos.x, ppos.z - epos.z);
        flashEnemy(e, k);
        if (e.parts.orb) e.parts.orb.scale.setScalar(1 + k * 0.9);
        if (e.t >= dur) { e.state = 'strike'; e.t = 0; }
        break;
      }
      case 'strike': {
        if (e.ranged) {
          if (!e.fired) {
            e.fired = true;
            spawnFireball(G, e, ppos);
            e.attackCd = 1.6;
            if (e.parts.orb) e.parts.orb.scale.setScalar(1);
          }
          if (e.t >= 0.3) { e.state = 'recover'; e.t = 0; unflash(e); }
          break;
        }
        if (e.t < 0.16) {
          const to = ppos.clone().sub(epos).setY(0).normalize();
          moveEnemy(G, e, to, e.speed * (e.kind === 'wolf' ? 2.6 : 3.2), dt);
        }
        if (e.t >= 0.1 && e.t < 0.3 && epos.distanceTo(ppos) < e.range + 1.1) {
          hurtPlayer(G, e.dmg, epos);
        }
        if (e.t >= 0.42) { e.state = 'recover'; e.t = 0; unflash(e); }
        break;
      }
      case 'recover': {
        if (e.t >= (e.ranged ? 1.1 : 0.85)) e.state = 'chase';
        break;
      }
    }

    // 地面贴合 + 各类怪物动画
    const gy = Math.max(terrainHeight(epos.x, epos.z), WATER_LEVEL - 0.3);
    if (e.kind === 'slime') {
      e.hopPhase += dt * (e.state === 'chase' ? 10 : 5);
      epos.y = gy + Math.abs(Math.sin(e.hopPhase)) * 0.4;
      if (e.parts.body) {
        const sq = 1 + Math.sin(e.hopPhase * 2) * 0.08;
        e.parts.body.scale.set(1 / sq, 0.78 * sq, 1 / sq);
      }
    } else if (e.kind === 'wolf') {
      epos.y = gy;
      const spd = e.state === 'chase' || e.state === 'strike' ? 14 : (e.state === 'patrol' ? 7 : 0);
      e.hopPhase += dt * spd;
      const sw = Math.sin(e.hopPhase) * (spd > 0 ? 0.75 : 0);
      if (e.parts.legFL) {
        e.parts.legFL.rotation.x = sw; e.parts.legBR.rotation.x = sw;
        e.parts.legFR.rotation.x = -sw; e.parts.legBL.rotation.x = -sw;
      }
      if (e.parts.tail) e.parts.tail.rotation.y = Math.sin(e.t * 9) * 0.4;
    } else if (e.kind === 'bat') {
      e.hopPhase += dt * (e.state === 'chase' || e.state === 'strike' ? 15 : 10);
      const hover = e.state === 'strike' ? 0.95 : (e.state === 'windup' ? 1.45 : 1.9);
      epos.y = gy + hover + Math.sin(e.hopPhase * 0.45) * 0.25;
      const fl = Math.sin(e.hopPhase) * 0.7;
      if (e.parts.wingL) { e.parts.wingL.rotation.z = fl; e.parts.wingR.rotation.z = -fl; }
    } else if (e.kind === 'mage') {
      e.hopPhase += dt * 3.2;
      epos.y = gy + 0.35 + Math.sin(e.hopPhase) * 0.16;
      if (e.parts.orb) { e.parts.orb.rotation.y += dt * 3; e.parts.orb.rotation.x += dt * 2; }
    } else {
      epos.y = gy;
      // 魔像走路摆臂
      if (e.parts.armR && (e.state === 'chase' || e.state === 'patrol')) {
        const s = Math.sin(e.t * 7) * 0.5;
        e.parts.armR.rotation.x = s; e.parts.armL.rotation.x = -s;
      }
      if (e.state === 'windup' && e.parts.armR) {
        e.parts.armR.rotation.x = -2.2; e.parts.armL.rotation.x = -2.2;
      }
      if (e.state === 'strike' && e.parts.armR) {
        e.parts.armR.rotation.x = 0.7; e.parts.armL.rotation.x = 0.7;
      }
      if (e.parts.aura) e.parts.aura.rotation.z += dt * 1.2;
      if (e.parts.core) e.parts.core.rotation.y += dt * 2.4;
    }

    // 血条跟随朝向相机
    const showBar = (e.hp < e.maxHp || e.boss) && dist < 55;
    e.bar.group.visible = showBar;
    if (showBar) {
      // 抵消父级旋转与缩放，使血条始终正对镜头且大小一致
      e.group.getWorldQuaternion(_bq).invert();
      e.bar.group.quaternion.copy(_bq.multiply(G.camera.quaternion));
      e.bar.group.scale.setScalar(1 / Math.max(0.01, e.group.scale.x));
      e.bar.fill.scale.x = Math.max(0.001, e.hp / e.maxHp);
      e.bar.fill.position.x = -(1 - e.hp / e.maxHp) * 0.62;
    }
  }

  G.activeBoss = nearBoss;
  updateAimVisuals(G, dt);
  updateProjectiles(G, dt);
  updatePlayerShots(G, dt);
  updateZones(G, dt);
  updateParticles(G, dt);
}

function spawnBossNova(G, e) {
  const start = e.group.position.clone().add(new THREE.Vector3(0, 2.8, 0));
  const col = e.variant === 'frost' ? 0x67e8f9 : (e.variant === 'shadow' ? 0xc084fc : 0xff6b2b);
  ring(G, e.group.position, { color: col, r0: 1.2, r1: 11, life: 0.65, y: 0.25 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + e.group.rotation.y;
    const dir = new THREE.Vector3(Math.sin(a), -0.06, Math.cos(a)).normalize();
    const g = new THREE.Group();
    const core = new THREE.Mesh(_fbGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }));
    const halo = new THREE.Mesh(_fbHaloGeo, new THREE.MeshBasicMaterial({
      color: col, transparent: true, opacity: 0.65, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
    g.add(core, halo);
    g.position.copy(start);
    G.scene.add(g);
    G.projectiles.push({ mesh: g, vel: dir.multiplyScalar(14.5), dmg: Math.round(e.dmg * 0.85), life: 2.8 });
  }
  G.sfx && G.sfx('fireball');
}

/* ---------- 玩家远程射击（高速飞矢 / 追踪奥术星弹） ---------- */
const _arrowShaft = new THREE.CylinderGeometry(0.018, 0.018, 1.65, 5).rotateX(Math.PI / 2);
const _arrowHead = new THREE.ConeGeometry(0.055, 0.32, 4).rotateX(Math.PI / 2);
const _arrowFletch = new THREE.BoxGeometry(0.18, 0.012, 0.28);
const _arrowTrail = new THREE.BoxGeometry(0.026, 0.026, 2.5);
const _waveArc = new THREE.RingGeometry(0.75, 1.35, 18, 1, -0.95, 1.9).rotateX(-Math.PI / 2);
const _boltCore = new THREE.OctahedronGeometry(0.18, 0);
const _boltHalo = new THREE.SphereGeometry(0.32, 8, 6);
const KIND_NAMES = { slime: '史莱姆', wolf: '风影狼', bat: '暗影蝠', mage: '焰灵法师', golem: '石魔像', guardian: '圣殿守卫', boss: '首领' };

const AIM_SEGS = 24;
function initAimVisuals(G) {
  const pos = new Float32Array((AIM_SEGS + 1) * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const line = new THREE.Line(geo, new THREE.LineBasicMaterial({
    color: 0x7ef9ff, transparent: true, opacity: 0.72, depthWrite: false, fog: false,
  }));
  line.frustumCulled = false;
  line.visible = false;
  G.scene.add(line);

  // 3D 目标锁定环（套在被锁定敌人身上旋转）
  const lockGroup = new THREE.Group();
  const outer = new THREE.Mesh(
    new THREE.RingGeometry(0.68, 0.74, 28),
    new THREE.MeshBasicMaterial({
      color: 0xffd166, transparent: true, opacity: 0.78,
      blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, side: THREE.DoubleSide, fog: false,
    })
  );
  const inner = new THREE.Mesh(
    new THREE.RingGeometry(0.34, 0.39, 4),
    new THREE.MeshBasicMaterial({
      color: 0xff5252, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, side: THREE.DoubleSide, fog: false,
    })
  );
  outer.renderOrder = 85; inner.renderOrder = 86;
  lockGroup.add(outer, inner);
  lockGroup.visible = false;
  G.scene.add(lockGroup);

  // 无锁定时显示的落点光圈
  const dot = new THREE.Mesh(
    new THREE.RingGeometry(0.28, 0.48, 20).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      color: 0x7ef9ff, transparent: true, opacity: 0.75,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
    })
  );
  dot.visible = false;
  G.scene.add(dot);

  G.aimFx = { line, pos, lockGroup, outer, inner, dot };
}

export function getAimTarget(G) {
  const P = G.player, c = G.camera3;
  const start = P.group.position.clone().add(new THREE.Vector3(0, 1.48, 0));
  const baseDir = new THREE.Vector3(
    -Math.sin(c.yaw) * Math.cos(c.pitch * 0.65),
    -Math.sin(c.pitch * 0.55) + 0.08,
    -Math.cos(c.yaw) * Math.cos(c.pitch * 0.65)
  ).normalize();

  let bestEnemy = null, bestPos = null, bestScore = Infinity, bestDist = 0;
  for (const e of G.enemies) {
    if (!e.group.visible || e.deadT >= 0) continue;
    const aimY = e.kind === 'bat' ? 0.1 : (e.boss ? 2.4 : 1.0);
    const tpos = e.group.position.clone().add(new THREE.Vector3(0, aimY, 0));
    const to = tpos.clone().sub(start);
    const d = to.length();
    if (d > 58 || d < 1.2) continue;
    const ang = to.clone().normalize().angleTo(baseDir);
    if (ang > 0.36) continue;
    const score = ang * 40 + d * 0.18 - (e.kind === 'bat' ? 2.8 : 0) - (e.boss ? 1.5 : 0);
    if (score < bestScore) { bestScore = score; bestEnemy = e; bestPos = tpos; bestDist = d; }
  }
  const dir = bestPos ? bestPos.clone().sub(start).normalize() : baseDir;
  return { start, dir, enemy: bestEnemy, targetPos: bestPos, dist: bestDist };
}

function updateAimVisuals(G, dt) {
  const fx = G.aimFx;
  if (!fx) return;
  const mode = G.rpg?.weaponMode || 'sword';
  const ranged = (mode === 'bow' || mode === 'staff') && !G.player.dead && G.state === 'play';
  if (!ranged) {
    fx.line.visible = false;
    fx.lockGroup.visible = false;
    fx.dot.visible = false;
    G.aimLock = null;
    return;
  }

  const aim = getAimTarget(G);
  const locked = !!aim.enemy;
  const tt = performance.now() * 0.001;
  const speed = mode === 'staff' ? 32 : 66;
  const grav = mode === 'bow' ? 1.2 : 0;

  // 1) 绘制 3D 抛物线/射线瞄准轨迹
  fx.line.visible = true;
  fx.line.material.color.setHex(locked ? 0xffd166 : (mode === 'staff' ? 0xd9a8ff : 0x7ef9ff));
  const maxT = locked ? Math.min(1.3, aim.dist / speed) : 0.72;
  let endX = aim.start.x, endY = aim.start.y, endZ = aim.start.z;
  let hitGround = false;
  for (let i = 0; i <= AIM_SEGS; i++) {
    const t = (i / AIM_SEGS) * maxT;
    let x = aim.start.x + aim.dir.x * speed * t;
    let y = aim.start.y + aim.dir.y * speed * t - 0.5 * grav * t * t;
    let z = aim.start.z + aim.dir.z * speed * t;
    const gy = terrainHeight(x, z) + 0.08;
    if (!hitGround && !locked && y < gy) {
      y = gy; hitGround = true;
    } else if (hitGround) {
      x = endX; y = endY; z = endZ;
    }
    fx.pos[i * 3] = x; fx.pos[i * 3 + 1] = y; fx.pos[i * 3 + 2] = z;
    endX = x; endY = y; endZ = z;
  }
  fx.line.geometry.attributes.position.needsUpdate = true;

  // 2) 目标锁定环 或 落点光圈
  if (locked) {
    fx.lockGroup.visible = true;
    fx.dot.visible = false;
    fx.lockGroup.position.copy(aim.targetPos);
    fx.lockGroup.quaternion.copy(G.camera.quaternion);
    const sc = (aim.enemy.boss ? 1.35 : (aim.enemy.elite ? 1.05 : 0.85)) * (1 + Math.sin(tt * 8) * 0.06);
    fx.lockGroup.scale.setScalar(sc);
    fx.inner.rotation.z = tt * 3.2;
    fx.outer.rotation.z = -tt * 1.4;
    const nm = aim.enemy.name || ((aim.enemy.elite ? '精英' : '') + (KIND_NAMES[aim.enemy.kind] || '敌人'));
    G.aimLock = { enemy: aim.enemy, name: nm, dist: Math.round(aim.dist) };
  } else {
    fx.lockGroup.visible = false;
    fx.dot.visible = true;
    fx.dot.position.set(endX, Math.max(endY, terrainHeight(endX, endZ) + 0.12), endZ);
    fx.dot.scale.setScalar(1 + Math.sin(tt * 6) * 0.15);
    fx.dot.material.color.setHex(mode === 'staff' ? 0xd9a8ff : 0x7ef9ff);
    G.aimLock = null;
  }
}

export function firePlayerProjectile(G, { kind = 'arrow', yawOffset = 0, dmgMul = 1, pierce = false, homing = false, colorOverride = null } = {}) {
  const P = G.player;
  const aim = getAimTarget(G);
  const start = aim.start;
  const dir = aim.dir.clone();
  if (yawOffset) dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), yawOffset).normalize();

  // 射击时人物转向目标方向
  P.yaw = Math.atan2(dir.x, dir.z);

  const color = colorOverride || (G.rpg ? (G.rpg.weaponColor || 0x7ef9ff) : 0x7ef9ff);
  if (yawOffset === 0) {
    sparks(G, start.clone().addScaledVector(dir, 0.9), { color, n: 4, speed: 3, up: 0.8, life: 0.2, gravity: 2, size: 0.7 });
  }
  const g = new THREE.Group();
  if (kind === 'wave') {
    // 剑士月牙剑气（可斩击空中飞行怪，穿透路径敌人）
    const wCol = colorOverride || (color === 0xcfd6dc ? 0x7ef9ff : color);
    const arc = new THREE.Mesh(_waveArc, new THREE.MeshBasicMaterial({
      color: wCol, transparent: true, opacity: 0.92,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
    }));
    arc.rotation.y = -Math.PI / 2;
    const core = new THREE.Mesh(_waveArc, new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.75,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
    }));
    core.scale.setScalar(0.85); core.rotation.y = -Math.PI / 2;
    g.add(arc, core);
  } else if (kind === 'bolt') {
    const boltCol = colorOverride || (color === 0xcfd6dc ? 0xc084fc : color);
    const core = new THREE.Mesh(_boltCore, new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }));
    const halo = new THREE.Mesh(_boltHalo, new THREE.MeshBasicMaterial({
      color: boltCol, transparent: true, opacity: 0.65,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
    g.add(core, halo);
  } else {
    // 真正的修长飞矢：1.65m 细箭杆 + 锋利金属箭头 + 3 片十字箭羽 + 细长流光尾迹
    const shaft = new THREE.Mesh(_arrowShaft, new THREE.MeshBasicMaterial({ color: pierce ? 0xffe98a : 0xe8d8b8, fog: false }));
    const head = new THREE.Mesh(_arrowHead, new THREE.MeshBasicMaterial({ color: pierce ? 0xffd166 : 0xffffff, fog: false }));
    head.position.z = 0.92;
    const fletchMat = new THREE.MeshBasicMaterial({ color: pierce ? 0xffb703 : 0x7ef9ff, fog: false, side: THREE.DoubleSide });
    const f1 = new THREE.Mesh(_arrowFletch, fletchMat); f1.position.z = -0.68;
    const f2 = new THREE.Mesh(_arrowFletch, fletchMat); f2.position.z = -0.68; f2.rotation.z = Math.PI / 2;
    const trail = new THREE.Mesh(_arrowTrail, new THREE.MeshBasicMaterial({
      color: pierce ? 0xffd166 : color, transparent: true, opacity: pierce ? 0.8 : 0.55,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
    trail.position.z = -1.1;
    g.add(shaft, head, f1, f2, trail);
  }
  // 箭矢/星弹直接从武器尖端发出（不再凭空从胸口冒出）
  const tipObj = G.rpg?.weapon?.userData?.tip;
  const muzzle = tipObj ? tipObj.getWorldPosition(new THREE.Vector3()) : start.clone().addScaledVector(dir, 0.8);
  g.position.copy(muzzle);
  g.lookAt(g.position.clone().add(dir));
  G.scene.add(g);

  const speed = kind === 'wave' ? 30 : (kind === 'bolt' ? (homing ? 26 : 34) : (pierce ? 78 : 66));
  const baseDmg = kind === 'wave' ? 24 : (kind === 'bolt' ? 30 : 32);
  const dmg = Math.round((G.rpg ? G.rpg.dmg(baseDmg, kind === 'wave' ? 'sword' : (kind === 'bolt' ? 'skill' : 'bow')) : baseDmg) * dmgMul);
  G.playerShots.push({
    mesh: g, vel: dir.clone().multiplyScalar(speed), dir: dir.clone(), speed,
    kind, dmg, color, life: kind === 'wave' ? 0.68 : 1.6, gravity: kind === 'arrow' ? (pierce ? 0.4 : 1.2) : 0,
    pierce: pierce || kind === 'wave', homing, hitSet: (pierce || kind === 'wave') ? new Set() : null,
  });
}

function updatePlayerShots(G, dt) {
  if (!G.playerShots) return;
  for (let i = G.playerShots.length - 1; i >= 0; i--) {
    const s = G.playerShots[i];
    s.life -= dt;
    // 追踪奥术飞弹：自动向附近最近敌人转向
    if (s.homing) {
      let best = null, bd = 28;
      for (const e of G.enemies) {
        if (!e.group.visible || e.deadT >= 0) continue;
        const d = e.group.position.distanceTo(s.mesh.position);
        if (d < bd) { bd = d; best = e; }
      }
      if (best) {
        const aimY = best.kind === 'bat' ? 0.1 : (best.boss ? 2.2 : 1.0);
        const want = best.group.position.clone().add(new THREE.Vector3(0, aimY, 0)).sub(s.mesh.position).normalize();
        s.dir.lerp(want, Math.min(1, dt * 8.5)).normalize();
        s.vel.copy(s.dir).multiplyScalar(s.speed);
      }
    }
    s.vel.y -= s.gravity * dt;
    s.mesh.position.addScaledVector(s.vel, dt);
    if (s.kind === 'arrow') s.mesh.lookAt(s.mesh.position.clone().add(s.vel));
    else if (s.kind === 'wave') s.mesh.scale.setScalar(1 + (0.68 - s.life) * 0.9);
    else { s.mesh.rotation.x += dt * 10; s.mesh.rotation.y += dt * 8; }

    let hit = false;
    for (const e of G.enemies) {
      if (!e.group.visible || e.deadT >= 0) continue;
      if (s.hitSet && s.hitSet.has(e)) continue;
      const aimY = e.kind === 'bat' ? 0.1 : (e.boss ? 2.2 : 1.0);
      const r = e.boss ? 2.6 : (e.guardian ? 1.8 : (e.kind === 'bat' ? 1.45 : 1.25));
      const dx = s.mesh.position.x - e.group.position.x;
      const dy = s.mesh.position.y - (e.group.position.y + aimY);
      const dz = s.mesh.position.z - e.group.position.z;
      if (dx * dx + dy * dy + dz * dz < r * r) {
        const airBonus = (s.kind === 'arrow' && e.kind === 'bat') ? 1.35 : 1;
        const dmg = Math.round(s.dmg * airBonus);
        damageEnemy(G, e, dmg, s.dir);
        if (airBonus > 1) G.hud.floatText(e.group.position.clone().add(new THREE.Vector3(0, 1.8, 0)), '破空!', '#7ef9ff');
        sparks(G, s.mesh.position.clone(), { color: s.color, n: 8, speed: 5, up: 3, life: 0.4 });
        if (s.pierce) {
          s.hitSet.add(e);
        } else {
          hit = true;
          break;
        }
      }
    }
    const groundHit = s.mesh.position.y < terrainHeight(s.mesh.position.x, s.mesh.position.z);
    if (hit || groundHit || s.life <= 0) {
      G.scene.remove(s.mesh);
      s.mesh.traverse((o) => { if (o.isMesh && o.material) o.material.dispose(); });
      G.playerShots.splice(i, 1);
    }
  }
}

/* ---------- 职业专属持续技能领域（游侠冰霜陷阱 / 持续箭雨 / 法师重力黑洞陨星） ---------- */
export function spawnFrostTrap(G, pos) {
  const center = pos.clone();
  center.y = terrainHeight(center.x, center.z) + 0.12;
  const g = new THREE.Group();
  const r1 = new THREE.Mesh(
    new THREE.RingGeometry(2.6, 3.0, 28).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  const r2 = new THREE.Mesh(
    new THREE.RingGeometry(1.0, 1.3, 6).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xa5f3fc, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  g.add(r1, r2);
  g.position.copy(center);
  G.scene.add(g);
  G.zones.push({ kind: 'trap', mesh: g, pos: center, life: 7.0, triggered: false });
}

export function spawnArrowRain(G) {
  const aim = getAimTarget(G);
  const center = aim.targetPos ? aim.targetPos.clone() : aim.start.clone().addScaledVector(aim.dir, 16);
  center.y = terrainHeight(center.x, center.z) + 0.12;
  const g = new THREE.Mesh(
    new THREE.RingGeometry(7.6, 8.2, 36).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x8affc1, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  g.position.copy(center);
  G.scene.add(g);
  G.zones.push({ kind: 'arrowRain', mesh: g, pos: center, life: 3.0, tick: 0 });
  G.hud.floatText(center.clone().setY(center.y + 2.5), '万箭齐发!', '#8affc1');
  G.sfx && G.sfx('bow');
}

export function spawnMeteorBlackhole(G) {
  const aim = getAimTarget(G);
  const center = aim.targetPos ? aim.targetPos.clone() : aim.start.clone().addScaledVector(aim.dir, 17);
  center.y = terrainHeight(center.x, center.z);
  const g = new THREE.Group();
  const hole = new THREE.Mesh(
    new THREE.SphereGeometry(1.1, 14, 12),
    new THREE.MeshBasicMaterial({ color: 0x16072b, fog: false })
  );
  const vortex = new THREE.Mesh(
    new THREE.RingGeometry(1.4, 3.6, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xa855f7, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  hole.position.y = 1.6;
  vortex.position.y = 0.2;
  g.add(hole, vortex);
  g.position.copy(center);
  G.scene.add(g);

  // 高空巨型火陨石，1.15 秒斜坠砸入黑洞中心
  const meteor = new THREE.Group();
  const rock = new THREE.Mesh(
    new THREE.DodecahedronGeometry(1.65, 0),
    new THREE.MeshStandardMaterial({ color: 0xff6b2b, emissive: 0xff4500, emissiveIntensity: 2.2, flatShading: true })
  );
  const mHalo = new THREE.Mesh(
    new THREE.SphereGeometry(2.35, 12, 10),
    new THREE.MeshBasicMaterial({ color: 0xffb703, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
  );
  meteor.add(rock, mHalo);
  const mStart = center.clone().add(new THREE.Vector3(10, 34, -8));
  meteor.position.copy(mStart);
  G.scene.add(meteor);

  G.zones.push({ kind: 'meteor', mesh: g, meteor, mStart, pos: center, life: 1.15, max: 1.15 });
  G.hud.floatText(center.clone().setY(center.y + 3.0), '重力奇点 · 陨星天降!', '#e9d5ff');
  G.sfx && G.sfx('channel');
}

function updateZones(G, dt) {
  if (!G.zones) return;
  for (let i = G.zones.length - 1; i >= 0; i--) {
    const z = G.zones[i];
    z.life -= dt;
    if (z.kind === 'trap') {
      z.mesh.rotation.y += dt * 1.8;
      // 检测踩踏
      for (const e of G.enemies) {
        if (!e.group.visible || e.deadT >= 0) continue;
        if (Math.hypot(e.group.position.x - z.pos.x, e.group.position.z - z.pos.z) < 3.8) {
          z.triggered = true;
          break;
        }
      }
      if (z.triggered) {
        ring(G, z.pos, { color: 0x67e8f9, r0: 0.6, r1: 6.5, life: 0.55, y: 0.2 });
        sparks(G, z.pos.clone().setY(z.pos.y + 0.8), { color: 0xa5f3fc, n: 24, speed: 9, up: 7 });
        for (const e of G.enemies) {
          if (!e.group.visible || e.deadT >= 0) continue;
          if (Math.hypot(e.group.position.x - z.pos.x, e.group.position.z - z.pos.z) < 6.2) {
            e.slowT = 3.2;
            damageEnemy(G, e, G.rpg ? G.rpg.dmg(62, 'bow') : 62, new THREE.Vector3(0, 0, 1));
          }
        }
        G.hud.floatText(z.pos.clone().setY(z.pos.y + 2), '冰霜陷阱爆发!', '#67e8f9');
        G.sfx && G.sfx('slam');
        z.life = 0;
      }
    } else if (z.kind === 'arrowRain') {
      z.mesh.rotation.z += dt * 1.2;
      z.tick -= dt;
      if (z.tick <= 0) {
        z.tick = 0.24;
        // 每波降下 5 支实体光箭 + 范围伤害
        for (let k = 0; k < 5; k++) {
          const a = Math.random() * Math.PI * 2, r = Math.random() * 7.6;
          const ax = z.pos.x + Math.cos(a) * r, az = z.pos.z + Math.sin(a) * r;
          const ay = terrainHeight(ax, az);
          const ag = new THREE.Group();
          const sh = new THREE.Mesh(_arrowShaft, new THREE.MeshBasicMaterial({ color: 0xa7f3d0, fog: false }));
          const tr = new THREE.Mesh(_arrowTrail, new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
          ag.add(sh, tr);
          ag.position.set(ax, ay + 16, az);
          ag.rotation.x = Math.PI / 2;
          G.scene.add(ag);
          G.playerShots.push({
            mesh: ag, vel: new THREE.Vector3(0, -68, 0), dir: new THREE.Vector3(0, -1, 0), speed: 68,
            kind: 'arrow', dmg: G.rpg ? G.rpg.dmg(24, 'bow') : 24, color: 0x8affc1, life: 0.35, gravity: 0, pierce: true, hitSet: new Set(),
          });
        }
        aoeAttack(G, z.pos, 8.2, 18);
        G.sfx && G.sfx('bow');
      }
    } else if (z.kind === 'meteor') {
      const k = 1 - Math.max(0, z.life / z.max);
      z.mesh.rotation.y += dt * 7;
      // 黑洞引力：将 13 米内怪物拉向中心
      for (const e of G.enemies) {
        if (!e.group.visible || e.deadT >= 0 || e.boss) continue;
        const dx = z.pos.x - e.group.position.x, dz = z.pos.z - e.group.position.z;
        const d = Math.hypot(dx, dz);
        if (d < 13 && d > 0.8) {
          e.group.position.x += (dx / d) * 11 * dt;
          e.group.position.z += (dz / d) * 11 * dt;
        }
      }
      // 陨石下坠
      z.meteor.position.lerpVectors(z.mStart, z.pos, k * k);
      z.meteor.rotation.x += dt * 6; z.meteor.rotation.z += dt * 4;
      if (z.life <= 0) {
        const n = aoeAttack(G, z.pos, 11.5, 135);
        ring(G, z.pos, { color: 0xff6b2b, r0: 1.0, r1: 12.5, life: 0.75, y: 0.2 });
        ring(G, z.pos, { color: 0xc084fc, r0: 0.5, r1: 9.5, life: 0.6, y: 0.35 });
        pillar(G, z.pos, { color: 0xff9f1c, radius: 3.2, height: 26, life: 0.75, opacity: 0.8 });
        cracks(G, z.pos, { color: 0xff6b2b, n: 14, len: 11 });
        debris(G, z.pos.clone().setY(z.pos.y + 0.6), { n: 18, speed: 12 });
        sparks(G, z.pos.clone().setY(z.pos.y + 1.2), { color: 0xffd166, n: 45, speed: 14, up: 11 });
        G.camera3.shake = Math.max(G.camera3.shake, 1.0);
        hitstop(G, 0.09);
        G.hud.floatText(z.pos.clone().setY(z.pos.y + 3.2), `陨星轰击 ×${n}`, '#ff9f1c');
        G.sfx && G.sfx('slam');
        G.scene.remove(z.meteor);
        z.meteor.traverse((o) => { if (o.isMesh && o.material) o.material.dispose(); });
      }
    }
    if (z.life <= 0) {
      G.scene.remove(z.mesh);
      z.mesh.traverse((o) => { if (o.isMesh && o.material) o.material.dispose(); });
      G.zones.splice(i, 1);
    }
  }
}

/* ---------- 远程火球 ---------- */
const _fbGeo = new THREE.OctahedronGeometry(0.24, 1);
const _fbHaloGeo = new THREE.SphereGeometry(0.42, 8, 6);
function spawnFireball(G, e, ppos) {
  const start = e.group.position.clone().add(new THREE.Vector3(0, 1.9 * e.baseScale, 0));
  const target = ppos.clone().add(new THREE.Vector3(0, 1.05, 0));
  const dir = target.sub(start).normalize();
  const g = new THREE.Group();
  const core = new THREE.Mesh(_fbGeo, new THREE.MeshBasicMaterial({ color: 0xffe07d, fog: false }));
  const halo = new THREE.Mesh(_fbHaloGeo, new THREE.MeshBasicMaterial({
    color: 0xff5a1f, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  }));
  g.add(core, halo);
  g.position.copy(start);
  G.scene.add(g);
  G.projectiles.push({ mesh: g, vel: dir.multiplyScalar(15.5), dmg: e.dmg, life: 2.5 });
  G.sfx && G.sfx('fireball');
}

function updateProjectiles(G, dt) {
  if (!G.projectiles) return;
  const ppos = G.player.group.position;
  for (let i = G.projectiles.length - 1; i >= 0; i--) {
    const pr = G.projectiles[i];
    pr.life -= dt;
    pr.mesh.position.addScaledVector(pr.vel, dt);
    pr.mesh.rotation.x += dt * 8; pr.mesh.rotation.y += dt * 6;
    const dx = pr.mesh.position.x - ppos.x, dz = pr.mesh.position.z - ppos.z;
    const dy = pr.mesh.position.y - (ppos.y + 1.0);
    const hitPlayer = dx * dx + dz * dz + dy * dy < 1.15 * 1.15;
    const hitGround = pr.mesh.position.y < terrainHeight(pr.mesh.position.x, pr.mesh.position.z);
    if (hitPlayer) {
      hurtPlayer(G, pr.dmg, pr.mesh.position);
      spawnBurst(G, pr.mesh.position.clone(), 0xff7a2f, 8);
    }
    if (hitPlayer || hitGround || pr.life <= 0) {
      G.scene.remove(pr.mesh);
      pr.mesh.traverse((o) => { if (o.isMesh && o.material) o.material.dispose(); });
      G.projectiles.splice(i, 1);
    }
  }
}

const _bq = new THREE.Quaternion();

function moveEnemy(G, e, dir, speed, dt) {
  const epos = e.group.position;
  epos.x += dir.x * speed * dt;
  epos.z += dir.z * speed * dt;
  if (dir.lengthSq() > 0.01) {
    const targetYaw = Math.atan2(dir.x, dir.z);
    let d = targetYaw - e.group.rotation.y;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    e.group.rotation.y += d * Math.min(1, dt * 8);
  }
}

function flashEnemy(e, k) {
  e.group.traverse((o) => {
    if (o.isMesh && o.material && o.material.emissive !== undefined && !o.material.userData?.keep) {
      if (!o.userData.baseEmissive) o.userData.baseEmissive = o.material.emissiveIntensity ?? 0;
      o.material.emissive = o.material.emissive || new THREE.Color(0xff3333);
      o.material.emissive.setHex(0xff4444);
      o.material.emissiveIntensity = 0.25 + k * 0.9;
    }
  });
}
function unflash(e) {
  e.group.traverse((o) => {
    if (o.isMesh && o.material && o.material.emissive !== undefined) {
      if (o.userData.baseEmissive !== undefined) o.material.emissiveIntensity = o.userData.baseEmissive;
      else o.material.emissiveIntensity = 0;
    }
  });
}

/* ---------- 玩家攻击判定 ---------- */
export function playerAttackHits(G) {
  const P = G.player;
  const origin = P.group.position;
  const fwd = new THREE.Vector3(Math.sin(P.yaw), 0, Math.cos(P.yaw));
  const RANGE = 3.1, ARC = 1.25; // 弧度
  let hitAny = false;
  for (const e of G.enemies) {
    if (!e.group.visible || e.deadT >= 0) continue;
    const to = e.group.position.clone().sub(origin).setY(0);
    const d = to.length();
    if (d > RANGE + (e.guardian ? 0.8 : 0)) continue;
    const ang = to.normalize().angleTo(fwd);
    if (ang > ARC) continue;
    damageEnemy(G, e, G.rpg ? G.rpg.dmg(34 + Math.floor(Math.random() * 8)) : 34 + Math.floor(Math.random() * 8), fwd);
    hitAny = true;
  }
  return hitAny;
}

export function damageEnemy(G, e, dmg, dir) {
  e.hp -= dmg;
  if (e.state === 'patrol') e.state = 'chase';
  e.aggro = true;
  // 击退
  e.group.position.x += dir.x * 0.5;
  e.group.position.z += dir.z * 0.5;
  spawnBurst(G, e.group.position.clone().add(new THREE.Vector3(0, 1, 0)), 0xffd166, 7);
  G.hud.floatText(e.group.position, `-${dmg}`, '#ffd166');
  G.sfx && G.sfx('hit');
  if (e.hp <= 0) {
    e.deadT = 0;
    e.bar.group.visible = false;
    G.quest && G.quest.onEnemyKilled(e);
    spawnBurst(G, e.group.position.clone().add(new THREE.Vector3(0, 1, 0)), 0x8affc1, 14);
    G.sfx && G.sfx('kill');
  }
}

/* ---------- 范围攻击（技能用） ---------- */
export function aoeAttack(G, origin, radius, dmg) {
  let n = 0;
  const fwd = new THREE.Vector3(0, 0, 1);
  for (const e of G.enemies) {
    if (!e.group.visible || e.deadT >= 0) continue;
    const dx = e.group.position.x - origin.x, dz = e.group.position.z - origin.z;
    const dy = Math.abs(e.group.position.y - origin.y);
    if (Math.hypot(dx, dz) > radius + (e.boss ? 2.2 : (e.guardian ? 1 : 0)) || dy > 4.5) continue;
    damageEnemy(G, e, G.rpg ? G.rpg.dmg(dmg, 'skill') : dmg, fwd);
    n++;
  }
  return n;
}

/* ---------- 命中粒子 ---------- */
const _pgeo = new THREE.TetrahedronGeometry(0.12);
export function burst(G, pos, color, n) {
  spawnBurst(G, pos, color, n);
}
function spawnBurst(G, pos, color, n) {
  for (let i = 0; i < n; i++) {
    if (G.particles.length > 140) break;
    const m = new THREE.Mesh(_pgeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 }));
    m.position.copy(pos);
    const v = new THREE.Vector3((Math.random() - 0.5) * 7, Math.random() * 6 + 2, (Math.random() - 0.5) * 7);
    G.particles.push({ m, v, life: 0.7 + Math.random() * 0.3 });
    G.scene.add(m);
  }
}

function updateParticles(G, dt) {
  for (let i = G.particles.length - 1; i >= 0; i--) {
    const p = G.particles[i];
    p.life -= dt;
    p.v.y -= 16 * dt;
    p.m.position.addScaledVector(p.v, dt);
    p.m.rotation.x += dt * 6; p.m.rotation.y += dt * 5;
    p.m.material.opacity = Math.max(0, p.life * 1.6);
    if (p.life <= 0) {
      G.scene.remove(p.m);
      p.m.material.dispose();
      G.particles.splice(i, 1);
    }
  }
}
