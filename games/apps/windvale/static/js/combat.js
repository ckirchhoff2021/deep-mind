/* 云野纪 · WINDVALE — 战斗模块
 * 敌人 AI（史莱姆/石魔像/守卫）、伤害判定、命中粒子、飘字。
 */
import * as THREE from 'three';
import { buildSlime, buildGolem, buildWolf, buildBat, buildMage, buildBoss } from './assets.js';
import { terrainHeight, findLandSpot, WATER_LEVEL } from './world.js';
import { hurtPlayer } from './player.js';
import { addCombo, addUlt, hasRelic } from './rpg.js';
import { ring, pillar, sparks, cracks, debris, hitstop, fxCrit, fxShatter, fxSupernova, fxBossEnrage, fxSnipeRing, fxIceCage, fxCelestialBurst, fxStaggerBreak, fxChainLightning } from './vfx.js';

const ENEMY_DEFS = {
  slime:    { hp: 72,  dmg: 13, speed: 5.0, detect: 18, range: 2.2,  scale: 1.0,  score: 45 },
  wolf:     { hp: 95,  dmg: 16, speed: 7.4, detect: 23, range: 2.4,  scale: 1.0,  score: 75 },
  bat:      { hp: 62,  dmg: 14, speed: 6.8, detect: 24, range: 2.3,  scale: 1.0,  score: 65 },
  mage:     { hp: 108, dmg: 19, speed: 3.8, detect: 27, range: 15.5, scale: 1.05, score: 125, ranged: true },
  golem:    { hp: 170, dmg: 22, speed: 3.5, detect: 20, range: 2.8,  scale: 1.15, score: 110 },
  guardian: { hp: 340, dmg: 27, speed: 4.0, detect: 25, range: 3.2,  scale: 1.5,  score: 240 },
  boss:     { hp: 820, dmg: 34, speed: 4.5, detect: 36, range: 4.4,  scale: 2.15, score: 900 },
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

  // 血条（精英/守卫/首领附加下方白色韧性破防条）
  const hasPoise = !!(boss || guardian || elite);
  const maxPoise = boss ? (260 + level * 14) : (guardian ? 180 : (elite ? 115 : 0));
  const bar = makeHpBar(hasPoise);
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
    poise: maxPoise, maxPoise, staggerT: 0,
    baseScale: sc, level, elite,
    xp: Math.round(def.score * 0.45 * (1 + 0.18 * (level - 1)) * (elite ? 3 : 1) * (boss ? 1.6 : 1)),
    dmg: Math.round(def.dmg * dmgMul), speed: def.speed, detect: def.detect, range: def.range,
    score: def.score,
    state: 'patrol', t: Math.random() * 2, fired: false, novaCd: 4,
    skillCd: 2.5 + Math.random() * 3.5, skillKind: '', skillStart: null, skillTarget: null,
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

function makeHpBar(hasPoise = false) {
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
  let poiseFill = null;
  if (hasPoise) {
    const pBg = new THREE.Mesh(
      new THREE.PlaneGeometry(1.3, 0.08),
      new THREE.MeshBasicMaterial({
        color: 0x0b0f18, transparent: true, opacity: 0.8,
        depthTest: false, depthWrite: false, fog: false, toneMapped: false,
      })
    );
    pBg.position.set(0, -0.13, 0);
    pBg.renderOrder = 90;
    poiseFill = new THREE.Mesh(
      new THREE.PlaneGeometry(1.24, 0.05),
      new THREE.MeshBasicMaterial({
        color: 0xf8fafc, transparent: true, opacity: 0.96,
        depthTest: false, depthWrite: false, fog: false, toneMapped: false,
      })
    );
    poiseFill.position.set(0, -0.13, 0.01);
    poiseFill.renderOrder = 91;
    group.add(pBg, poiseFill);
  }
  return { group, fill, poiseFill };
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
        e.poise = e.maxPoise;
        e.staggerT = 0;
        e.state = 'patrol';
        e.slowT = 0;
        e.hitFlashT = 0;
        e.aggro = false;
        e.attackCd = 0;
        unflash(e);
      }
      continue;
    }

    const dist = e.group.position.distanceTo(ppos);
    if (e.boss && dist < nearBossD) { nearBoss = e; nearBossD = dist; }
    if (dist > 170) continue; // 远处冻结

    e.t += dt;
    e.attackCd -= dt;
    e.skillCd = (e.skillCd ?? 3) - dt;
    const isCasting = e.state === 'windup' || e.state === 'nova' || e.state === 'bossSlam' || (e.state === 'skill' && !e.fired);
    if (e.slowT > 0) {
      e.slowT -= dt;
      if (e.slowT <= 0) {
        e.slowT = 0;
        if (!(e.hitFlashT > 0) && !isCasting) unflash(e);
      }
    }
    if (e.hitFlashT > 0) {
      e.hitFlashT -= dt;
      if (e.hitFlashT <= 0 && !isCasting) unflash(e);
    }
    if (e.boss) {
      e.novaCd -= dt;
      e.slamCd = (e.slamCd ?? 6.5) - dt;
      e.pillarCd = (e.pillarCd ?? 8.0) - dt;
      e.sigCd = (e.sigCd ?? 4.5) - dt;
      // 世界首领 50% 血量触发狂暴二阶段！
      if (!e.enraged && e.hp > 0 && e.hp <= e.maxHp * 0.5) {
        e.enraged = true;
        e.speed *= 1.24;
        e.novaCd = Math.min(e.novaCd, 1.5);
        e.pillarCd = Math.min(e.pillarCd, 2.5);
        const col = e.variant === 'frost' ? 0x67e8f9 : (e.variant === 'shadow' ? 0xc084fc : 0xff6b2b);
        fxBossEnrage(G, e.group.position, col);
        G.hud && G.hud.toast(`☠ ${e.name} 进入狂暴二阶段！注意躲避震地冲击波与元素天罚！`, 3600);
        G.sfx && G.sfx('bossRoar');
      }
    }
    const epos = e.group.position;
    const spdMul = e.slowT > 0 ? 0.35 : 1;

    switch (e.state) {
      case 'staggered': {
        // 破防眩晕状态（3.5 秒停止攻击，全身金光脉动，承受 1.6× ~ 2.0× 易伤）
        e.staggerT -= dt;
        const pulse = 0.45 + 0.35 * Math.sin(e.t * 14);
        flashEnemy(e, pulse, 0xffd166);
        if (Math.random() < 0.25) {
          sparks(G, epos.clone().setY(epos.y + (e.boss ? 3.2 : 1.9)), { color: 0xffe98a, n: 1, speed: 2.2, up: 1.5, life: 0.3, gravity: 2 });
        }
        if (e.staggerT <= 0) {
          e.staggerT = 0;
          e.poise = e.maxPoise;
          e.state = 'chase';
          unflash(e);
        }
        break;
      }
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
        if (!e.aggro && dist > e.detect * 2.3) { e.state = 'patrol'; break; }
        if (e.ranged) {
          // 焰灵法师专属技能：烈焰地雷火柱（脚下红圈延迟喷发）
          if (e.skillCd <= 0 && dist < 19) {
            e.state = 'skill'; e.skillKind = 'mageRing'; e.t = 0; e.fired = false;
            ring(G, epos, { color: 0xff5a1f, r0: 0.4, r1: 2.8, life: 0.5, y: 0.3 });
            break;
          }
          if (dist < 6.2) {
            const away = epos.clone().sub(ppos).setY(0).normalize();
            moveEnemy(G, e, away, e.speed * 0.95 * spdMul, dt);
          } else if (dist <= e.range && e.attackCd <= 0) {
            e.state = 'windup'; e.t = 0; e.fired = false; break;
          } else if (dist > e.range * 0.85) {
            const to = ppos.clone().sub(epos).setY(0).normalize();
            moveEnemy(G, e, to, e.speed * spdMul, dt);
          }
          break;
        }
        // 世界首领：优先释放各自独特的招牌机制，再轮换通用首领技
        if (e.boss) {
          if (e.sigCd <= 0 && dist < 26) {
            e.state = 'skill'; e.t = 0; e.fired = false;
            if (e.variant === 'frost') {
              e.skillKind = 'bossFrostCage';
              ring(G, epos, { color: 0x67e8f9, r0: 1.0, r1: 6.5, life: 0.6, y: 0.3 });
            } else if (e.variant === 'shadow') {
              e.skillKind = 'bossShadowBlink';
              e.skillTarget = null;
              ring(G, epos, { color: 0xc084fc, r0: 3.5, r1: 0.4, life: 0.45, y: 1.0 });
            } else {
              e.skillKind = 'bossInfernoWave';
              e.waveLeft = e.enraged ? 3 : 2;
              ring(G, epos, { color: 0xff6b2b, r0: 1.2, r1: 8.5, life: 0.7, y: 0.25 });
            }
            break;
          }
          if (e.slamCd <= 0 && dist < 13.5) {
            e.state = 'bossSlam'; e.t = 0; e.fired = false;
            const col = e.variant === 'frost' ? 0x67e8f9 : (e.variant === 'shadow' ? 0xc084fc : 0xff3d3d);
            ring(G, epos, { color: col, r0: 1.5, r1: e.enraged ? 12.2 : 9.8, life: 0.95, y: 0.2, opacity: 0.92 });
            break;
          }
          if (e.pillarCd <= 0 && dist < 28) {
            e.state = 'skill'; e.skillKind = 'bossPillars'; e.t = 0; e.fired = false;
            break;
          }
          if (e.novaCd <= 0 && dist < 25 && dist > 4.2) {
            e.state = 'nova'; e.t = 0; e.fired = false; break;
          }
        } else if (e.skillCd <= 0) {
          // 各类普通/精英/守卫怪物的专属技能！
          if (e.kind === 'slime' && dist > 3.8 && dist < 12.5) {
            e.state = 'skill'; e.skillKind = 'slimeLeap'; e.t = 0; e.fired = false;
            e.skillStart = epos.clone();
            e.skillTarget = ppos.clone();
            ring(G, e.skillTarget, { color: 0x84cc16, r0: 0.5, r1: 3.8, life: 0.95, y: 0.18, opacity: 0.85 });
            break;
          }
          if (e.kind === 'wolf' && dist > 4.5 && dist < 14.5) {
            e.state = 'skill'; e.skillKind = 'wolfDash'; e.t = 0; e.fired = false;
            e.skillTarget = ppos.clone().sub(epos).setY(0).normalize();
            ring(G, epos, { color: 0xff4d4d, r0: 0.4, r1: 2.6, life: 0.48, y: 0.2 });
            break;
          }
          if (e.kind === 'bat' && dist > 5.5 && dist < 17.5) {
            e.state = 'skill'; e.skillKind = 'batBolt'; e.t = 0; e.fired = false;
            ring(G, epos, { color: 0xf43f5e, r0: 0.3, r1: 2.2, life: 0.5, y: 0.1 });
            break;
          }
          if (e.kind === 'golem' && dist < (e.guardian ? 8.5 : 7.5)) {
            e.state = 'skill'; e.skillKind = 'golemQuake'; e.t = 0; e.fired = false;
            const qr = e.guardian ? 7.6 : 6.2;
            ring(G, epos, { color: 0xff5a1f, r0: 1.0, r1: qr, life: 0.85, y: 0.2, opacity: 0.9 });
            break;
          }
        }
        if (dist < e.range) { e.state = 'windup'; e.t = 0; e.fired = false; break; }
        const to = ppos.clone().sub(epos).setY(0).normalize();
        moveEnemy(G, e, to, e.speed * spdMul, dt);
        break;
      }
      case 'skill': {
        e.group.rotation.y = Math.atan2(ppos.x - epos.x, ppos.z - epos.z);
        if (e.skillKind === 'slimeLeap') {
          // 史莱姆：0.52s 蓄力压扁 → 0.42s 抛物线酸液跳砸
          if (e.t < 0.52) {
            flashEnemy(e, e.t / 0.52, 0xa3e635);
            if (e.parts.body) e.parts.body.scale.set(1.3, 0.45, 1.3);
          } else if (e.t < 0.94) {
            const k = (e.t - 0.52) / 0.42;
            const nx = e.skillStart.x + (e.skillTarget.x - e.skillStart.x) * k;
            const nz = e.skillStart.z + (e.skillTarget.z - e.skillStart.z) * k;
            const gy0 = Math.max(terrainHeight(nx, nz), WATER_LEVEL - 0.3);
            epos.set(nx, gy0 + Math.sin(k * Math.PI) * 4.8, nz);
          } else if (!e.fired) {
            e.fired = true;
            e.skillCd = e.elite ? 5.2 : 6.8;
            const rad = e.elite ? 4.6 : 3.8;
            ring(G, epos, { color: 0xa3e635, r0: 0.5, r1: rad + 0.5, life: 0.48, y: 0.2, opacity: 0.92 });
            sparks(G, epos.clone().setY(epos.y + 0.6), { color: 0xbef264, n: 18, speed: 8, up: 6 });
            if (Math.hypot(ppos.x - epos.x, ppos.z - epos.z) < rad && ppos.y - epos.y < 2.0) {
              hurtPlayer(G, Math.round(e.dmg * 1.25), epos);
            }
            unflash(e);
            G.sfx && G.sfx('land');
          }
          if (e.t >= 1.18) { e.state = 'recover'; e.t = 0; unflash(e); }
        } else if (e.skillKind === 'wolfDash') {
          // 风影狼：0.46s 低伏蓄力 → 0.34s 高速直线扑咬冲刺
          if (e.t < 0.46) {
            flashEnemy(e, e.t / 0.46, 0xff4d4d);
            e.skillTarget = ppos.clone().sub(epos).setY(0).normalize();
            e.group.rotation.y = Math.atan2(e.skillTarget.x, e.skillTarget.z);
          } else if (e.t < 0.8) {
            if (!e.fired) {
              moveEnemy(G, e, e.skillTarget, 26 * spdMul, dt);
              if (Math.random() < 0.6) sparks(G, epos.clone().setY(epos.y + 0.6), { color: 0xff6b6b, n: 1, speed: 3, up: 1, life: 0.25 });
              if (epos.distanceTo(ppos) < 2.3) {
                e.fired = true;
                hurtPlayer(G, Math.round(e.dmg * 1.35), epos);
                ring(G, ppos, { color: 0xff4d4d, r0: 0.3, r1: 2.5, life: 0.28, y: 0.9 });
              }
            }
          } else {
            e.skillCd = e.elite ? 4.4 : 6.0;
            e.state = 'recover'; e.t = 0; unflash(e);
          }
        } else if (e.skillKind === 'batBolt') {
          // 暗影蝠：空中蓄力后扇形齐射暗影弹（普通 2 发，精英 3 发）
          if (e.t < 0.52) {
            flashEnemy(e, e.t / 0.52, 0xf43f5e);
          } else if (!e.fired) {
            e.fired = true;
            e.skillCd = e.elite ? 4.2 : 5.6;
            const offs = e.elite ? [-0.22, 0, 0.22] : [-0.14, 0.14];
            for (const ang of offs) spawnEnemyBolt(G, e, ppos, { yawOffset: ang, color: 0xf43f5e, speed: 19, dmgMul: 0.95 });
            unflash(e);
          }
          if (e.t >= 0.8) { e.state = 'recover'; e.t = 0; unflash(e); }
        } else if (e.skillKind === 'mageRing') {
          // 焰灵法师：在玩家脚下布设延迟爆发烈焰火柱（精英 2 连环）
          if (e.t < 0.55) {
            flashEnemy(e, e.t / 0.55, 0xff7b00);
            if (e.parts.orb) e.parts.orb.scale.setScalar(1 + (e.t / 0.55) * 1.1);
          } else if (!e.fired) {
            e.fired = true;
            e.skillCd = e.elite ? 5.2 : 6.8;
            if (e.parts.orb) e.parts.orb.scale.setScalar(1);
            spawnEnemyHazard(G, ppos, { rad: 3.4, delay: 1.05, dmg: Math.round(e.dmg * 1.3), color: 0xff5a1f });
            if (e.elite) {
              const lead = ppos.clone().add(new THREE.Vector3(G.player.vel.x * 0.55, 0, G.player.vel.z * 0.55));
              spawnEnemyHazard(G, lead, { rad: 3.6, delay: 1.3, dmg: Math.round(e.dmg * 1.3), color: 0xff3d3d });
            }
            unflash(e);
          }
          if (e.t >= 0.85) { e.state = 'recover'; e.t = 0; unflash(e); }
        } else if (e.skillKind === 'golemQuake') {
          // 石魔像 / 圣殿守卫：0.85s 举臂蓄力 → 地震重砸（可跳跃闪避）
          if (!e.fired) flashEnemy(e, Math.min(1, e.t / 0.85), 0xff5a1f);
          if (e.parts.armR) { e.parts.armR.rotation.x = e.fired ? 0.8 : -2.6; e.parts.armL.rotation.x = e.fired ? 0.8 : -2.6; }
          if (e.t >= 0.85 && !e.fired) {
            e.fired = true;
            e.skillCd = e.guardian ? 5.2 : 6.5;
            const qr = e.guardian ? 7.6 : 6.2;
            ring(G, epos, { color: 0xff7a2f, r0: 0.8, r1: qr + 0.6, life: 0.55, y: 0.22, opacity: 0.95 });
            cracks(G, epos, { color: 0xff7a2f, n: 8, len: qr });
            debris(G, epos.clone().setY(epos.y + 0.4), { n: 10, speed: 9 });
            G.camera3.shake = Math.max(G.camera3.shake, 0.42);
            G.sfx && G.sfx('slam');
            if (Math.hypot(ppos.x - epos.x, ppos.z - epos.z) < qr && ppos.y - epos.y < 1.9) {
              hurtPlayer(G, Math.round(e.dmg * 1.35), epos);
            }
            unflash(e);
          }
          if (e.t >= 1.25) { e.state = 'recover'; e.t = 0; unflash(e); }
        } else if (e.skillKind === 'bossFrostCage') {
          // ❄ 霜潮巨兽招牌：极寒冰牢阵（玩家周围环形 5 冰爆圈 + 3 枚扇形冰锥）
          if (!e.fired) flashEnemy(e, Math.min(1, e.t / 0.65), 0x67e8f9);
          if (e.parts.armR) { e.parts.armR.rotation.x = -2.4; e.parts.armL.rotation.x = -2.4; }
          if (e.t >= 0.65 && !e.fired) {
            e.fired = true;
            e.sigCd = e.enraged ? 6.0 : 8.5;
            const ringN = e.enraged ? 6 : 5;
            const baseA = Math.random() * Math.PI * 2;
            for (let k = 0; k < ringN; k++) {
              const a = baseA + (k / ringN) * Math.PI * 2;
              const hp = ppos.clone().add(new THREE.Vector3(Math.cos(a) * 5.2, 0, Math.sin(a) * 5.2));
              spawnEnemyHazard(G, hp, { rad: 3.1, delay: 1.15, dmg: Math.round(e.dmg * 1.15), color: 0x38bdf8 });
            }
            for (const ang of [-0.22, 0, 0.22]) {
              spawnEnemyBolt(G, e, ppos, { yawOffset: ang, color: 0x67e8f9, speed: 20, dmgMul: 0.95 });
            }
            G.hud.floatText(epos.clone().setY(epos.y + 4.2), '❄ 极寒冰牢阵!', '#67e8f9');
            unflash(e);
          }
          if (e.t >= 1.05) { e.state = 'recover'; e.t = 0; unflash(e); }
        } else if (e.skillKind === 'bossShadowBlink') {
          // 🌑 暗影领主招牌：暗影折跃斩（隐遁闪现至玩家身后 + 0.65s 预警 + 暗影横扫）
          if (e.t < 0.42) {
            flashEnemy(e, e.t / 0.42, 0xc084fc);
          } else if (!e.skillTarget) {
            e.skillTarget = true;
            sparks(G, epos.clone().setY(epos.y + 1.8), { color: 0xc084fc, n: 22, speed: 9, up: 6 });
            const backX = ppos.x - Math.sin(G.player.yaw) * 4.8;
            const backZ = ppos.z - Math.cos(G.player.yaw) * 4.8;
            const by = Math.max(terrainHeight(backX, backZ), WATER_LEVEL - 0.2);
            epos.set(backX, by, backZ);
            ring(G, epos, { color: 0xe879f9, r0: 0.8, r1: 8.2, life: 0.65, y: 0.25, opacity: 0.95 });
            G.hud.floatText(epos.clone().setY(epos.y + 4.2), '🌑 暗影折跃斩!', '#e879f9');
            G.sfx && G.sfx('dash');
          } else if (e.t < 1.07) {
            flashEnemy(e, (e.t - 0.42) / 0.65, 0xf43f5e);
            if (e.parts.armR) { e.parts.armR.rotation.x = -2.6; e.parts.armL.rotation.x = -1.2; }
          } else if (!e.fired) {
            e.fired = true;
            e.sigCd = e.enraged ? 5.6 : 8.0;
            const rad = e.enraged ? 8.8 : 7.6;
            ring(G, epos, { color: 0xc084fc, r0: 0.6, r1: rad + 0.6, life: 0.48, y: 1.1, opacity: 0.96 });
            sparks(G, epos.clone().setY(epos.y + 1.6), { color: 0xf43f5e, n: 30, speed: 13, up: 7 });
            G.camera3.shake = Math.max(G.camera3.shake, 0.55);
            G.sfx && G.sfx('slam');
            if (Math.hypot(ppos.x - epos.x, ppos.z - epos.z) < rad) {
              hurtPlayer(G, Math.round(e.dmg * 1.3), epos);
            }
            unflash(e);
          }
          if (e.t >= 1.35) { e.state = 'recover'; e.t = 0; unflash(e); }
        } else if (e.skillKind === 'bossInfernoWave') {
          // 🌋 炎魔暴君招牌：熔岩连环裂地波（连续 2~3 道可跳跃躲避的火焰震荡环 + 追踪火陨）
          if (e.t < 0.7) {
            flashEnemy(e, e.t / 0.7, 0xff5a1f);
            if (e.parts.armR) { e.parts.armR.rotation.x = -2.8; e.parts.armL.rotation.x = -2.8; }
          } else {
            const waveIdx = Math.floor((e.t - 0.7) / 0.45);
            const firedCount = e.firedCount || 0;
            if (waveIdx >= firedCount && firedCount < (e.waveLeft || 2)) {
              e.firedCount = firedCount + 1;
              const rad = 7.5 + firedCount * 3.8;
              ring(G, epos, { color: 0xff6b2b, r0: rad - 3.0, r1: rad + 1.0, life: 0.52, y: 0.25, opacity: 0.96 });
              cracks(G, epos, { color: 0xff9f1c, n: 10, len: rad });
              G.camera3.shake = Math.max(G.camera3.shake, 0.5);
              G.sfx && G.sfx('slam');
              if (firedCount === 0) G.hud.floatText(epos.clone().setY(epos.y + 4.2), '🌋 熔岩连环裂地!', '#ff9f1c');
              const hDist = Math.hypot(ppos.x - epos.x, ppos.z - epos.z);
              if (hDist < rad && ppos.y - epos.y < 1.95) {
                hurtPlayer(G, Math.round(e.dmg * 1.15), epos);
              }
              if (firedCount === (e.waveLeft || 2) - 1) {
                spawnEnemyHazard(G, ppos.clone(), { rad: 4.2, delay: 1.05, dmg: Math.round(e.dmg * 1.3), color: 0xff4500 });
              }
            }
            if (e.t >= 0.7 + (e.waveLeft || 2) * 0.45 + 0.3) {
              e.sigCd = e.enraged ? 6.2 : 8.8;
              e.firedCount = 0;
              e.state = 'recover'; e.t = 0; unflash(e);
            }
          }
        } else if (e.skillKind === 'bossPillars') {
          // 世界首领：连续在玩家走位路径召唤 3 处元素天罚火/冰/影柱
          const col = e.variant === 'frost' ? 0x67e8f9 : (e.variant === 'shadow' ? 0xc084fc : 0xff5a1f);
          if (!e.fired) flashEnemy(e, Math.min(1, e.t / 0.7), col);
          if (e.parts.armR) { e.parts.armR.rotation.x = -2.5; e.parts.armL.rotation.x = -2.5; }
          if (e.t >= 0.7 && !e.fired) {
            e.fired = true;
            e.pillarCd = e.enraged ? 6.2 : 8.5;
            const count = e.enraged ? 4 : 3;
            for (let k = 0; k < count; k++) {
              const offset = k === 0
                ? new THREE.Vector3(0, 0, 0)
                : new THREE.Vector3(G.player.vel.x * (0.35 * k) + (Math.random() - 0.5) * 4, 0, G.player.vel.z * (0.35 * k) + (Math.random() - 0.5) * 4);
              spawnEnemyHazard(G, ppos.clone().add(offset), {
                rad: e.enraged ? 4.4 : 3.9, delay: 0.95 + k * 0.25,
                dmg: Math.round(e.dmg * 1.25), color: col,
              });
            }
            unflash(e);
          }
          if (e.t >= 1.05) { e.state = 'recover'; e.t = 0; unflash(e); }
        } else {
          e.state = 'chase';
        }
        break;
      }
      case 'bossSlam': {
        // 首领技能：1 秒预警后震地爆发（可通过跳跃/冲刺闪避）
        e.group.rotation.y = Math.atan2(ppos.x - epos.x, ppos.z - epos.z);
        if (!e.fired) flashEnemy(e, Math.min(1, e.t / 0.95));
        if (e.parts.armR) { e.parts.armR.rotation.x = e.fired ? 0.65 : -2.8; e.parts.armL.rotation.x = e.fired ? 0.65 : -2.8; }
        if (e.t >= 0.95 && !e.fired) {
          e.fired = true;
          e.slamCd = e.enraged ? 6.0 : 8.2;
          const col = e.variant === 'frost' ? 0x67e8f9 : (e.variant === 'shadow' ? 0xc084fc : 0xff5a1f);
          const rad = e.enraged ? 11.8 : 9.4;
          ring(G, epos, { color: col, r0: 1.5, r1: rad + 0.8, life: 0.65, y: 0.25, opacity: 0.95 });
          cracks(G, epos, { color: col, n: 12, len: rad });
          sparks(G, epos.clone().setY(epos.y + 1), { color: col, n: 32, speed: 12, up: 8 });
          G.camera3.shake = Math.max(G.camera3.shake, 0.75);
          G.sfx && G.sfx('slam');
          const hDist = Math.hypot(ppos.x - epos.x, ppos.z - epos.z);
          if (hDist < rad && ppos.y - epos.y < 2.2) {
            hurtPlayer(G, Math.round(e.dmg * 1.25), epos);
          }
          unflash(e);
        }
        if (e.t >= 1.38) { e.state = 'recover'; e.t = 0; unflash(e); }
        break;
      }
      case 'nova': {
        // 首领技能：蓄力后释放环状法球弹幕（狂暴阶段 12 发）
        e.group.rotation.y = Math.atan2(ppos.x - epos.x, ppos.z - epos.z);
        if (!e.fired) flashEnemy(e, Math.min(1, e.t / 0.85));
        if (e.parts.armR) { e.parts.armR.rotation.x = e.fired ? 0.3 : -2.4; e.parts.armL.rotation.x = e.fired ? 0.3 : -2.4; }
        if (e.t >= 0.85 && !e.fired) {
          e.fired = true;
          e.novaCd = e.enraged ? 4.8 : 6.5;
          spawnBossNova(G, e);
          unflash(e);
        }
        if (e.t >= 1.25) { e.state = 'recover'; e.t = 0; unflash(e); }
        break;
      }
      case 'windup': {
        // 蓄力闪烁
        const dur = e.ranged ? 0.62 : (e.kind === 'wolf' ? 0.34 : 0.48);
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
            if (e.elite) {
              for (const ang of [-0.2, 0, 0.2]) spawnEnemyBolt(G, e, ppos, { yawOffset: ang, color: 0xff5a1f, speed: 19, dmgMul: 0.9 });
            } else {
              spawnFireball(G, e, ppos);
            }
            e.attackCd = e.elite ? 1.25 : 1.45;
            if (e.parts.orb) e.parts.orb.scale.setScalar(1);
          }
          if (e.t >= 0.26) { e.state = 'recover'; e.t = 0; unflash(e); }
          break;
        }
        if (e.t < 0.16) {
          const to = ppos.clone().sub(epos).setY(0).normalize();
          moveEnemy(G, e, to, e.speed * (e.kind === 'wolf' ? 2.6 : 3.2) * spdMul, dt);
        }
        if (e.t >= 0.1 && e.t < 0.3 && epos.distanceTo(ppos) < e.range + 1.1) {
          hurtPlayer(G, e.dmg, epos);
        }
        if (e.t >= 0.38) { e.state = 'recover'; e.t = 0; unflash(e); }
        break;
      }
      case 'recover': {
        if (e.t >= (e.ranged ? 0.85 : 0.65)) e.state = 'chase';
        break;
      }
    }

    // 地面贴合 + 各类怪物动画（史莱姆跳砸期间跳过地面覆写）
    const gy = Math.max(terrainHeight(epos.x, epos.z), WATER_LEVEL - 0.3);
    if (e.kind === 'slime') {
      if (!(e.state === 'skill' && e.skillKind === 'slimeLeap')) {
        e.hopPhase += dt * (e.state === 'chase' ? 10 : 5);
        epos.y = gy + Math.abs(Math.sin(e.hopPhase)) * 0.4;
        if (e.parts.body) {
          const sq = 1 + Math.sin(e.hopPhase * 2) * 0.08;
          e.parts.body.scale.set(1 / sq, 0.78 * sq, 1 / sq);
        }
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
      if (e.parts.aura) e.parts.aura.rotation.y += dt * 1.2;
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
      if (e.bar.poiseFill && e.maxPoise > 0) {
        const pr = e.staggerT > 0 ? (e.staggerT / 3.5) : (e.poise / e.maxPoise);
        e.bar.poiseFill.scale.x = Math.max(0.001, pr);
        e.bar.poiseFill.position.x = -(1 - pr) * 0.62;
        e.bar.poiseFill.material.color.setHex(e.staggerT > 0 ? 0xffd166 : 0xf1f5f9);
      }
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
  const count = e.enraged ? 12 : 8;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + e.group.rotation.y;
    const dir = new THREE.Vector3(Math.sin(a), -0.06, Math.cos(a)).normalize();
    const g = new THREE.Group();
    const core = new THREE.Mesh(_fbGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }));
    const halo = new THREE.Mesh(_fbHaloGeo, new THREE.MeshBasicMaterial({
      color: col, transparent: true, opacity: 0.65, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
    g.add(core, halo);
    g.position.copy(start);
    G.scene.add(g);
    G.projectiles.push({ mesh: g, vel: dir.multiplyScalar(e.enraged ? 16.5 : 14.5), dmg: Math.round(e.dmg * 0.85), life: 2.8 });
  }
  G.sfx && G.sfx('fireball');
}

/* ---------- 玩家远程射击（高速飞矢 / 追踪奥术星弹） ---------- */
const _arrowShaft = new THREE.CylinderGeometry(0.018, 0.018, 1.65, 5).rotateX(Math.PI / 2);
const _arrowHead = new THREE.ConeGeometry(0.055, 0.32, 4).rotateX(Math.PI / 2);
const _arrowFletch = new THREE.BoxGeometry(0.18, 0.012, 0.28);
const _arrowTrail = new THREE.BoxGeometry(0.026, 0.026, 2.5);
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

export function firePlayerProjectile(G, { kind = 'arrow', yawOffset = 0, dmgMul = 1, pierce = false, homing = false, colorOverride = null, charged = false, shatter = false, ultGain = null, freezeT = 0, poiseDmg = null } = {}) {
  const P = G.player;
  const aim = getAimTarget(G);
  const start = aim.start;
  let dir = aim.dir.clone();
  if (yawOffset) dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), yawOffset).normalize();

  // 射击时人物转向目标方向并更新矩阵，确保武器尖端世界坐标精准
  P.yaw = Math.atan2(dir.x, dir.z);
  P.group.rotation.y = P.yaw;
  P.group.updateMatrixWorld(true);

  const color = colorOverride || (charged ? 0xffd166 : (G.rpg ? (G.rpg.weaponColor || 0x7ef9ff) : 0x7ef9ff));
  if (yawOffset === 0) {
    sparks(G, start.clone().addScaledVector(dir, 0.9), { color, n: charged ? 10 : 4, speed: charged ? 5 : 3, up: 0.8, life: 0.24, gravity: 2, size: charged ? 1.0 : 0.7 });
  }
  const g = new THREE.Group();
  if (kind === 'bolt') {
    const boltCol = colorOverride || (color === 0xcfd6dc ? 0xc084fc : color);
    const core = new THREE.Mesh(_boltCore, new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }));
    const halo = new THREE.Mesh(_boltHalo, new THREE.MeshBasicMaterial({
      color: boltCol, transparent: true, opacity: 0.7,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
    // 奥术星环交叉环绕星弹
    const orbit = new THREE.Mesh(
      new THREE.TorusGeometry(0.32, 0.035, 5, 16),
      new THREE.MeshBasicMaterial({ color: 0x7ef9ff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
    );
    orbit.rotation.x = Math.PI / 3;
    g.add(core, halo, orbit);
    if (charged) g.scale.setScalar(1.35);
  } else {
    // 真正的修长飞矢：1.65m 细箭杆 + 锋利金属箭头 + 3 片十字箭羽 + 细长流光尾迹
    const shaft = new THREE.Mesh(_arrowShaft, new THREE.MeshBasicMaterial({ color: (pierce || charged) ? 0xffe98a : 0xe8d8b8, fog: false }));
    const head = new THREE.Mesh(_arrowHead, new THREE.MeshBasicMaterial({ color: (pierce || charged) ? 0xffd166 : 0xffffff, fog: false }));
    head.position.z = 0.92;
    const fletchMat = new THREE.MeshBasicMaterial({ color: (pierce || charged) ? 0xffb703 : 0x7ef9ff, fog: false, side: THREE.DoubleSide });
    const f1 = new THREE.Mesh(_arrowFletch, fletchMat); f1.position.z = -0.68;
    const f2 = new THREE.Mesh(_arrowFletch, fletchMat); f2.position.z = -0.68; f2.rotation.z = Math.PI / 2;
    const trail = new THREE.Mesh(_arrowTrail, new THREE.MeshBasicMaterial({
      color: (pierce || charged) ? 0xffd166 : color, transparent: true, opacity: (pierce || charged) ? 0.85 : 0.55,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
    trail.position.z = -1.1;
    g.add(shaft, head, f1, f2, trail);
    if (charged) g.scale.set(1.35, 1.35, 1.25);
  }
  // 箭矢/星弹直接从武器尖端发出，若锁定目标则自枪口精瞄目标中心
  const tipObj = G.rpg?.weapon?.userData?.tip;
  const muzzle = tipObj ? tipObj.getWorldPosition(new THREE.Vector3()) : start.clone().addScaledVector(dir, 0.8);
  if (aim.targetPos && !yawOffset) {
    const toT = aim.targetPos.clone().sub(muzzle);
    if (toT.lengthSq() > 0.25) dir = toT.normalize();
  }
  g.position.copy(muzzle);
  g.lookAt(g.position.clone().add(dir));
  G.scene.add(g);

  const speed = kind === 'bolt' ? (homing ? 26 : 34) : (charged ? 86 : (pierce ? 78 : 66));
  const baseDmg = kind === 'bolt' ? 30 : 32;
  const dmg = Math.round((G.rpg ? G.rpg.dmg(baseDmg, kind === 'bolt' ? 'skill' : 'bow') : baseDmg) * dmgMul);
  G.playerShots.push({
    mesh: g, vel: dir.clone().multiplyScalar(speed), dir: dir.clone(), speed,
    kind, dmg, color, life: 1.6, gravity: kind === 'arrow' ? (pierce || charged ? 0.35 : 1.2) : 0,
    pierce: pierce || charged, homing, charged, shatter: shatter || pierce || charged || kind === 'bolt',
    ultGain, freezeT, poiseDmg: poiseDmg ?? (charged ? 32 : (pierce ? 22 : 14)),
    hitSet: (pierce || charged) ? new Set() : null,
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
    if (s.kind === 'arrow') {
      s.mesh.lookAt(s.mesh.position.clone().add(s.vel));
      if ((s.pierce || s.charged) && Math.random() < 0.55) {
        sparks(G, s.mesh.position.clone(), { color: s.color, n: 1, speed: 1.5, up: 0.6, life: 0.25, gravity: 1, size: 0.8 });
      }
    } else {
      s.mesh.rotation.x += dt * 10; s.mesh.rotation.y += dt * 8;
      if (Math.random() < 0.65) {
        sparks(G, s.mesh.position.clone(), { color: s.color, n: 1, speed: 1.8, up: 0.8, life: 0.28, gravity: 0, size: 0.85 });
      }
    }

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
        const hawkCrit = s.kind === 'arrow' && G.player.hawkT > 0 && (e.kind === 'bat' || e.group.position.distanceTo(G.player.group.position) > 16);
        if (s.freezeT > 0) e.slowT = Math.max(e.slowT || 0, s.freezeT);
        else if (hasRelic(G, 'frostcore')) e.slowT = Math.max(e.slowT || 0, 2.2);
        damageEnemy(G, e, dmg, s.dir, {
          guaranteedCrit: s.charged || hawkCrit,
          shatter: s.shatter,
          ultGain: s.ultGain ?? (s.charged ? 8 : 4),
          poiseDmg: s.poiseDmg,
        });
        if (airBonus > 1) G.hud.floatText(e.group.position.clone().add(new THREE.Vector3(0, 1.8, 0)), '破空!', '#7ef9ff');
        sparks(G, s.mesh.position.clone(), { color: s.color, n: s.charged ? 14 : 8, speed: 5, up: 3, life: 0.4 });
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

/* ---------- 职业专属持续技能领域（游侠冰霜陷阱 / 持续箭雨天穹 / 法师重力黑洞陨星） ---------- */
export function spawnFrostTrap(G, pos) {
  const center = pos.clone();
  center.y = terrainHeight(center.x, center.z) + 0.12;
  const g = new THREE.Group();
  const r1 = new THREE.Mesh(
    new THREE.RingGeometry(2.8, 3.2, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  // 六芒星双三角冰霜符文
  const t1 = new THREE.Mesh(
    new THREE.RingGeometry(1.7, 1.95, 3).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xa5f3fc, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  const t2 = new THREE.Mesh(
    new THREE.RingGeometry(1.7, 1.95, 3).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  t2.rotation.y = Math.PI;
  g.add(r1, t1, t2);
  // 6 根悬浮环绕发光冰晶棱柱
  const cryGeo = new THREE.OctahedronGeometry(0.24, 0);
  const cryMat = new THREE.MeshBasicMaterial({ color: 0x7ef9ff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const c = new THREE.Mesh(cryGeo, cryMat);
    c.scale.set(0.65, 2.2, 0.65);
    c.position.set(Math.cos(a) * 2.5, 0.65, Math.sin(a) * 2.5);
    g.add(c);
  }
  g.position.copy(center);
  G.scene.add(g);
  G.zones.push({ kind: 'trap', mesh: g, pos: center, life: 7.0, triggered: false });
}

export function spawnArrowRain(G, gilded = false) {
  const aim = getAimTarget(G);
  const center = aim.targetPos ? aim.targetPos.clone() : aim.start.clone().addScaledVector(aim.dir, 16);
  center.y = terrainHeight(center.x, center.z) + 0.12;
  const rad = gilded ? 10.4 : 8.2;
  const col = gilded ? 0xffd166 : 0x8affc1;
  const g = new THREE.Group();
  // 地面落点双环
  const groundOuter = new THREE.Mesh(
    new THREE.RingGeometry(rad - 0.55, rad + 0.2, 40).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  const groundStar = new THREE.Mesh(
    new THREE.RingGeometry(rad * 0.55, rad * 0.62, 6).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.65, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  // 空中 16m 处巨大的旋转星芒箭阵天穹（箭雨从此传送阵倾泻而下！）
  const skyRing = new THREE.Mesh(
    new THREE.RingGeometry(rad * 0.72, rad * 0.92, 36).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  skyRing.position.y = 15.8;
  const skyHex = new THREE.Mesh(
    new THREE.RingGeometry(rad * 0.42, rad * 0.56, 6).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: gilded ? 0x8affc1 : 0x7ef9ff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  skyHex.position.y = 15.5;
  g.add(groundOuter, groundStar, skyRing, skyHex);
  g.position.copy(center);
  G.scene.add(g);
  G.zones.push({ kind: 'arrowRain', mesh: g, pos: center, life: gilded ? 3.8 : 3.0, tick: 0, rad, gilded });
  G.hud.floatText(center.clone().setY(center.y + 2.5), gilded ? '苍穹星矢 · 天降箭海!' : '万箭齐发!', gilded ? '#ffd166' : '#8affc1');
  G.sfx && G.sfx('bow');
}

export function spawnCelestialVolley(G) {
  const pos = G.player.group.position;
  const aim = getAimTarget(G);
  fxCelestialBurst(G, pos, aim.dir);
  for (let i = -4; i <= 4; i++) {
    firePlayerProjectile(G, {
      kind: 'arrow', yawOffset: i * 0.11, dmgMul: 1.55, pierce: true, charged: true, colorOverride: 0xffd166, ultGain: 0,
    });
  }
  spawnArrowRain(G, true);
  G.camera3.shake = Math.max(G.camera3.shake, 0.72);
  G.sfx && G.sfx('ult');
}

export function triggerSupernova(G) {
  const pos = G.player.group.position.clone();
  fxSupernova(G, pos);
  const n = aoeAttack(G, pos, 16.5, 195, { kind: 'skill', guaranteedCrit: true, shatter: true, freezeT: 3.5, ultGain: 0 });
  // 额外召唤 6 枚环绕发射的黄金超载追踪星弹扫清残敌
  for (let i = 0; i < 6; i++) {
    firePlayerProjectile(G, {
      kind: 'bolt', yawOffset: (i / 6) * Math.PI * 2, dmgMul: 1.15, homing: true, charged: true, colorOverride: 0xffd166, ultGain: 0,
    });
  }
  G.hud.floatText(pos.clone().setY(pos.y + 3.0), `银河坍缩 ×${n}`, '#e9d5ff');
  G.sfx && G.sfx('ult');
}

export function spawnMeteorBlackhole(G, overloaded = false) {
  const aim = getAimTarget(G);
  const center = aim.targetPos ? aim.targetPos.clone() : aim.start.clone().addScaledVector(aim.dir, 17);
  center.y = terrainHeight(center.x, center.z);
  const g = new THREE.Group();
  const hole = new THREE.Mesh(
    new THREE.SphereGeometry(overloaded ? 1.55 : 1.2, 14, 12),
    new THREE.MeshBasicMaterial({ color: 0x0e041d, fog: false })
  );
  // 炽亮吸积盘 + 两层倾斜引力环
  const vortex = new THREE.Mesh(
    new THREE.RingGeometry(1.5, overloaded ? 5.2 : 4.0, 36).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: overloaded ? 0xffd166 : 0xa855f7, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  const tiltRing1 = new THREE.Mesh(
    new THREE.TorusGeometry(overloaded ? 2.8 : 2.2, 0.08, 6, 28),
    new THREE.MeshBasicMaterial({ color: 0x7ef9ff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  tiltRing1.position.y = 1.65; tiltRing1.rotation.set(0.95, 0.3, 0);
  const tiltRing2 = new THREE.Mesh(
    new THREE.TorusGeometry(overloaded ? 3.5 : 2.7, 0.07, 6, 28),
    new THREE.MeshBasicMaterial({ color: overloaded ? 0xffd166 : 0xe879f9, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  tiltRing2.position.y = 1.65; tiltRing2.rotation.set(-0.85, 0.6, 0.4);
  hole.position.y = 1.65;
  vortex.position.y = 0.22;
  g.add(hole, vortex, tiltRing1, tiltRing2);
  g.position.copy(center);
  G.scene.add(g);

  // 高空巨型魔导火陨石，1.15 秒斜坠砸入黑洞中心
  const meteor = new THREE.Group();
  const rock = new THREE.Mesh(
    new THREE.DodecahedronGeometry(overloaded ? 2.25 : 1.75, 0),
    new THREE.MeshStandardMaterial({ color: 0xff6b2b, emissive: 0xff4500, emissiveIntensity: 2.5, flatShading: true })
  );
  const mHalo = new THREE.Mesh(
    new THREE.SphereGeometry(overloaded ? 3.3 : 2.55, 12, 10),
    new THREE.MeshBasicMaterial({ color: 0xffb703, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
  );
  meteor.add(rock, mHalo);
  const mStart = center.clone().add(new THREE.Vector3(10, 34, -8));
  meteor.position.copy(mStart);
  G.scene.add(meteor);

  G.zones.push({ kind: 'meteor', mesh: g, meteor, mStart, pos: center, life: 1.15, max: 1.15, overloaded });
  G.hud.floatText(center.clone().setY(center.y + 3.0), overloaded ? '超载·重力奇点陨星!' : '重力奇点 · 陨星天降!', overloaded ? '#ffd166' : '#e9d5ff');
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
        fxIceCage(G, z.pos);
        for (const e of G.enemies) {
          if (!e.group.visible || e.deadT >= 0) continue;
          if (Math.hypot(e.group.position.x - z.pos.x, e.group.position.z - z.pos.z) < 6.4) {
            e.slowT = 3.5;
            damageEnemy(G, e, G.rpg ? G.rpg.dmg(66, 'bow') : 66, new THREE.Vector3(0, 0, 1));
          }
        }
        G.hud.floatText(z.pos.clone().setY(z.pos.y + 2.4), '冰晶牢笼爆发!', '#67e8f9');
        G.sfx && G.sfx('slam');
        z.life = 0;
      }
    } else if (z.kind === 'arrowRain') {
      z.mesh.rotation.y += dt * 1.4;
      z.tick -= dt;
      if (z.tick <= 0) {
        z.tick = z.gilded ? 0.18 : 0.22;
        const rad = z.rad || 8.2;
        const perWave = z.gilded ? 7 : 5;
        for (let k = 0; k < perWave; k++) {
          const a = Math.random() * Math.PI * 2, r = Math.random() * (rad - 0.4);
          const ax = z.pos.x + Math.cos(a) * r, az = z.pos.z + Math.sin(a) * r;
          const ay = terrainHeight(ax, az);
          const ag = new THREE.Group();
          const sh = new THREE.Mesh(_arrowShaft, new THREE.MeshBasicMaterial({ color: z.gilded ? 0xffe98a : 0xa7f3d0, fog: false }));
          const tr = new THREE.Mesh(_arrowTrail, new THREE.MeshBasicMaterial({ color: z.gilded ? 0xffd166 : 0x34d399, transparent: true, opacity: 0.82, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
          ag.add(sh, tr);
          ag.position.set(ax, ay + 16, az);
          ag.rotation.x = Math.PI / 2;
          G.scene.add(ag);
          G.playerShots.push({
            mesh: ag, vel: new THREE.Vector3(0, -68, 0), dir: new THREE.Vector3(0, -1, 0), speed: 68,
            kind: 'arrow', dmg: G.rpg ? G.rpg.dmg(z.gilded ? 34 : 24, 'bow') : 24,
            color: z.gilded ? 0xffd166 : 0x8affc1, life: 0.35, gravity: 0, pierce: true, shatter: true,
            ultGain: z.gilded ? 0 : 1, hitSet: new Set(),
          });
          if (k < 2) {
            ring(G, new THREE.Vector3(ax, ay, az), { color: z.gilded ? 0xffd166 : 0x8affc1, r0: 0.25, r1: 2.1, life: 0.26, y: 0.16, opacity: 0.8 });
          }
        }
        aoeAttack(G, z.pos, rad + 0.4, z.gilded ? 28 : 18, { kind: 'bow', freezeT: 0.7, ultGain: z.gilded ? 0 : 1 });
        G.sfx && G.sfx('bow');
      }
    } else if (z.kind === 'meteor') {
      const k = 1 - Math.max(0, z.life / z.max);
      z.mesh.rotation.y += dt * 7;
      // 黑洞引力：将范围内怪物拉向中心
      const pullR = z.overloaded ? 16 : 13;
      for (const e of G.enemies) {
        if (!e.group.visible || e.deadT >= 0 || e.boss) continue;
        const dx = z.pos.x - e.group.position.x, dz = z.pos.z - e.group.position.z;
        const d = Math.hypot(dx, dz);
        if (d < pullR && d > 0.8) {
          e.group.position.x += (dx / d) * 12 * dt;
          e.group.position.z += (dz / d) * 12 * dt;
        }
      }
      // 陨石下坠 + 炽焰尾迹火花雨
      z.meteor.position.lerpVectors(z.mStart, z.pos, k * k);
      z.meteor.rotation.x += dt * 6; z.meteor.rotation.z += dt * 4;
      if (Math.random() < 0.85) {
        sparks(G, z.meteor.position.clone(), { color: z.overloaded ? 0xffd166 : 0xff6b2b, n: 2, speed: 5, up: 3, life: 0.35, gravity: 4, size: 1.3 });
      }
      if (z.life <= 0) {
        const n = aoeAttack(G, z.pos, z.overloaded ? 14.5 : 11.5, z.overloaded ? 190 : 135, { kind: 'skill', shatter: true, guaranteedCrit: z.overloaded });
        ring(G, z.pos, { color: 0xff6b2b, r0: 1.0, r1: z.overloaded ? 16.5 : 13.0, life: 0.8, y: 0.2 });
        ring(G, z.pos, { color: 0xc084fc, r0: 0.5, r1: z.overloaded ? 13.0 : 10.0, life: 0.65, y: 0.45 });
        ring(G, z.pos, { color: 0xffffff, r0: 0.4, r1: 8.0, life: 0.38, y: 0.9 });
        pillar(G, z.pos, { color: 0xff9f1c, radius: z.overloaded ? 4.0 : 3.2, height: 30, life: 0.8, opacity: 0.85 });
        pillar(G, z.pos, { color: 0xffffff, radius: 1.4, height: 34, life: 0.48, opacity: 0.9 });
        cracks(G, z.pos, { color: 0xff6b2b, n: 18, len: z.overloaded ? 14 : 11.5 });
        debris(G, z.pos.clone().setY(z.pos.y + 0.6), { n: 22, speed: 13 });
        sparks(G, z.pos.clone().setY(z.pos.y + 1.2), { color: 0xffd166, n: 54, speed: 16, up: 13 });
        G.camera3.shake = Math.max(G.camera3.shake, 1.05);
        hitstop(G, 0.09);
        G.hud.floatText(z.pos.clone().setY(z.pos.y + 3.2), `${z.overloaded ? '超载' : ''}陨星轰击 ×${n}`, '#ff9f1c');
        G.sfx && G.sfx('slam');
        G.scene.remove(z.meteor);
        z.meteor.traverse((o) => { if (o.isMesh && o.material) o.material.dispose(); });
      }
    } else if (z.kind === 'enemyHazard') {
      // 怪物地面预警技能（焰灵法师烈焰柱 / 首领元素天罚柱）
      const prog = 1 - Math.max(0, z.life / z.max);
      z.mesh.rotation.y += dt * 2.5;
      if (z.inner) z.inner.scale.setScalar(Math.max(0.05, prog));
      if (z.life <= 0) {
        ring(G, z.pos, { color: z.color, r0: 0.4, r1: z.rad + 0.8, life: 0.5, y: 0.2, opacity: 0.95 });
        pillar(G, z.pos, { color: z.color, radius: z.rad * 0.45, height: 18, life: 0.55, opacity: 0.82 });
        sparks(G, z.pos.clone().setY(z.pos.y + 1.0), { color: z.color, n: 24, speed: 10, up: 10 });
        G.sfx && G.sfx('fireball');
        const ppos = G.player.group.position;
        if (Math.hypot(ppos.x - z.pos.x, ppos.z - z.pos.z) < z.rad && Math.abs(ppos.y - z.pos.y) < 4.5) {
          hurtPlayer(G, z.dmg, z.pos);
        }
      }
    }
    if (z.life <= 0) {
      G.scene.remove(z.mesh);
      z.mesh.traverse((o) => { if (o.isMesh && o.material) o.material.dispose(); });
      G.zones.splice(i, 1);
    }
  }
}

/* ---------- 远程火球 / 暗影弹 / 地面预警法阵 ---------- */
const _fbGeo = new THREE.OctahedronGeometry(0.24, 1);
const _fbHaloGeo = new THREE.SphereGeometry(0.42, 8, 6);
function spawnEnemyBolt(G, e, ppos, { yawOffset = 0, color = 0xff5a1f, speed = 18.5, dmgMul = 1 } = {}) {
  const start = e.group.position.clone().add(new THREE.Vector3(0, e.kind === 'bat' ? 0.1 : 1.9 * e.baseScale, 0));
  const target = ppos.clone().add(new THREE.Vector3(0, 1.05, 0));
  const dir = target.sub(start).normalize();
  if (yawOffset) dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), yawOffset).normalize();
  const g = new THREE.Group();
  const core = new THREE.Mesh(_fbGeo, new THREE.MeshBasicMaterial({ color: 0xffe07d, fog: false }));
  const halo = new THREE.Mesh(_fbHaloGeo, new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.62, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  }));
  g.add(core, halo);
  g.position.copy(start);
  G.scene.add(g);
  G.projectiles.push({ mesh: g, vel: dir.multiplyScalar(speed), dmg: Math.round(e.dmg * dmgMul), life: 2.6 });
  G.sfx && G.sfx('fireball');
}

function spawnFireball(G, e, ppos) {
  spawnEnemyBolt(G, e, ppos, { color: 0xff5a1f, speed: 18.5, dmgMul: 1 });
}

function spawnEnemyHazard(G, pos, { rad = 3.5, delay = 1.05, dmg = 24, color = 0xff5a1f } = {}) {
  const center = pos.clone();
  center.y = terrainHeight(center.x, center.z) + 0.14;
  const g = new THREE.Group();
  const outer = new THREE.Mesh(
    new THREE.RingGeometry(rad - 0.25, rad, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  const inner = new THREE.Mesh(
    new THREE.CircleGeometry(rad - 0.25, 28).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  inner.scale.setScalar(0.05);
  g.add(outer, inner);
  g.position.copy(center);
  G.scene.add(g);
  G.zones.push({ kind: 'enemyHazard', mesh: g, inner, pos: center, rad, dmg, color, life: delay, max: delay });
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
  const nx = epos.x + dir.x * speed * dt;
  const nz = epos.z + dir.z * speed * dt;
  // 地面怪物避免走入深水
  if (e.kind !== 'bat' && terrainHeight(nx, nz) < WATER_LEVEL - 0.55 && terrainHeight(epos.x, epos.z) >= WATER_LEVEL - 0.55) {
    return;
  }
  epos.x = nx;
  epos.z = nz;
  if (dir.lengthSq() > 0.01) {
    const targetYaw = Math.atan2(dir.x, dir.z);
    let d = targetYaw - e.group.rotation.y;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    e.group.rotation.y += d * Math.min(1, dt * 8);
  }
}

function ensureBaseEmissive(m) {
  if (!m.userData) m.userData = {};
  if (m.userData._baseEmissiveHex === undefined) {
    m.userData._baseEmissiveHex = m.emissive ? m.emissive.getHex() : 0;
    m.userData._baseEmissiveInt = m.emissiveIntensity ?? 1;
  }
}

function flashEnemy(e, k, hex = 0xff4444) {
  e.group.traverse((o) => {
    if (o.isMesh && o.material && o.material.emissive !== undefined && !o.material.userData?.keep) {
      ensureBaseEmissive(o.material);
      o.material.emissive.setHex(hex);
      o.material.emissiveIntensity = 0.25 + k * 0.9;
    }
  });
}
function unflash(e) {
  e.group.traverse((o) => {
    if (o.isMesh && o.material && o.material.emissive !== undefined && !o.material.userData?.keep) {
      ensureBaseEmissive(o.material);
      if (e.slowT > 0) {
        o.material.emissive.setHex(0x38bdf8);
        o.material.emissiveIntensity = 0.42;
      } else {
        o.material.emissive.setHex(o.material.userData._baseEmissiveHex);
        o.material.emissiveIntensity = o.material.userData._baseEmissiveInt;
      }
    }
  });
}

/* ---------- 玩家近战攻击判定（支持三连斩终结重劈 + 完美闪避反击） ---------- */
export function playerAttackHits(G, heavy = false) {
  const P = G.player, R = G.rpg;
  const origin = P.group.position;
  const fwd = new THREE.Vector3(Math.sin(P.yaw), 0, Math.cos(P.yaw));
  const RANGE = heavy ? 4.1 : 3.3;
  const ARC = heavy ? 1.6 : 1.35; // 弧度
  const riposte = R && R.perfectDodgeT > 0;
  let hitAny = false;
  for (const e of G.enemies) {
    if (!e.group.visible || e.deadT >= 0) continue;
    if (Math.abs(e.group.position.y - origin.y) > 3.2) continue;
    const to = e.group.position.clone().sub(origin).setY(0);
    const d = to.length();
    const extra = e.boss ? 2.1 : (e.guardian ? 0.9 : 0);
    if (d > RANGE + extra) continue;
    const ang = d > 0.01 ? to.normalize().angleTo(fwd) : 0;
    if (ang > ARC) continue;
    const base = (34 + Math.floor(Math.random() * 8)) * (heavy ? 1.38 : 1) * (riposte ? 1.45 : 1);
    if (hasRelic(G, 'frostcore')) e.slowT = Math.max(e.slowT || 0, 2.2);
    damageEnemy(G, e, R ? R.dmg(base, 'sword') : Math.round(base), fwd, {
      guaranteedCrit: riposte,
      critBonus: heavy ? 0.15 : 0,
      ultGain: heavy ? 8 : 5,
      poiseDmg: riposte ? 56 : (heavy ? 34 : 16),
    });
    if (heavy || riposte) {
      sparks(G, e.group.position.clone().add(new THREE.Vector3(0, 1.1, 0)), { color: 0xffd166, n: 12, speed: 8, up: 5, life: 0.45 });
    }
    hitAny = true;
  }
  if (hitAny && riposte && R) {
    R.perfectDodgeT = 0;
    G.hud.floatText(origin.clone().setY(origin.y + 2.4), '剑意反击!', '#ffd166');
  }
  if (hitAny && (heavy || riposte)) {
    G.camera3.shake = Math.max(G.camera3.shake, 0.24);
    hitstop(G, 0.045);
  }
  return hitAny;
}

export function damageEnemy(G, e, dmg, dir, opts = {}) {
  const R = G.rpg;
  let finalDmg = dmg;
  let isCrit = false;
  let shattered = false;

  // 暴击判定
  if (R && R.rollCrit) {
    const cr = R.rollCrit(opts.critBonus || 0, !!opts.guaranteedCrit);
    isCrit = cr.isCrit;
    finalDmg = Math.round(finalDmg * cr.mult);
  }
  // 碎冰 / 元素共鸣增伤（命中减速/冰冻敌人 +45%）
  if (opts.shatter && e.slowT > 0) {
    shattered = true;
    finalDmg = Math.round(finalDmg * 1.45);
    e.slowT = Math.min(e.slowT, 0.6);
    fxShatter(G, e.group.position);
    G.sfx && G.sfx('shatter');
  }
  // 破防眩晕易伤（×1.6，佩戴碎盾战锤再 +25% 达 ×2.0！）
  if (e.staggerT > 0) {
    finalDmg = Math.round(finalDmg * (hasRelic(G, 'breaker') ? 2.0 : 1.6));
  }

  e.hp -= finalDmg;
  if (e.state === 'patrol') e.state = 'chase';
  e.aggro = true;
  // 精英 / 守卫 / 首领 韧性条削减与破防判定
  if (e.maxPoise > 0 && e.staggerT <= 0 && e.hp > 0) {
    const pMul = hasRelic(G, 'breaker') ? 1.55 : 1;
    const pDmg = (opts.poiseDmg ?? 15) * (isCrit ? 1.25 : 1) * pMul;
    e.poise = Math.max(0, e.poise - pDmg);
    if (e.poise <= 0) {
      e.state = 'staggered';
      e.staggerT = 3.5;
      e.t = 0;
      e.fired = true;
      fxStaggerBreak(G, e.group.position, e.boss ? 1.4 : 1);
      G.hud.floatText(e.group.position.clone().add(new THREE.Vector3(0, e.boss ? 3.5 : 2.3, 0)), '💥 破防! 易伤 ×1.6', '#ffd166');
      G.sfx && G.sfx('shatter');
    }
  }
  // 雷霆印记遗物：暴击触发连锁闪电弹射周围最多 3 名敌人
  if (isCrit && !opts._chain && hasRelic(G, 'thunder')) {
    let jumps = 0;
    for (const other of G.enemies) {
      if (other === e || !other.group.visible || other.deadT >= 0) continue;
      if (other.group.position.distanceTo(e.group.position) < 11) {
        fxChainLightning(G, e.group.position, other.group.position);
        const chainDmg = Math.max(12, Math.round(finalDmg * 0.65));
        damageEnemy(G, other, chainDmg, dir, { _chain: true, ultGain: 1, poiseDmg: 14 });
        if (++jumps >= 3) break;
      }
    }
  }
  // 营地同伴联动：惊动周围 11m 内的怪物一起迎战
  for (const ally of G.enemies) {
    if (ally !== e && ally.group.visible && ally.deadT < 0 && !ally.aggro && !ally.guardian) {
      if (ally.group.position.distanceTo(e.group.position) < 11) {
        ally.aggro = true;
        if (ally.state === 'patrol') ally.state = 'chase';
      }
    }
  }
  addCombo(G);
  addUlt(G, opts.ultGain ?? 4);

  // 受击白闪 + 击退
  flashEnemy(e, 0.85, isCrit ? 0xffe08a : 0xffffff);
  e.hitFlashT = 0.11;
  const kbMul = e.boss ? 0.12 : 0.52;
  e.group.position.x += dir.x * kbMul;
  e.group.position.z += dir.z * kbMul;
  spawnBurst(G, e.group.position.clone().add(new THREE.Vector3(0, 1, 0)), isCrit ? 0xff9f1c : 0xffd166, isCrit ? 11 : 7);

  if (shattered) {
    G.hud.floatText(e.group.position.clone().add(new THREE.Vector3(0, 1.5, 0)), `❄ 碎冰 -${finalDmg}!`, '#67e8f9');
  } else if (isCrit) {
    fxCrit(G, e.group.position);
    G.hud.floatText(e.group.position.clone().add(new THREE.Vector3(0, 1.2, 0)), `💥 -${finalDmg}!`, '#ff6b4a');
    G.sfx && G.sfx('crit');
  } else {
    G.hud.floatText(e.group.position, `-${finalDmg}`, '#ffd166');
    G.sfx && G.sfx('hit');
  }

  if (e.hp <= 0) {
    e.deadT = 0;
    e.bar.group.visible = false;
    addUlt(G, e.boss ? 45 : (e.elite ? 18 : 8));
    // 嗜血獠牙遗物：击杀回血 12% 并立即重置 K 位移技能冷却
    if (hasRelic(G, 'bloodfang') && G.player && !G.player.dead) {
      const P = G.player;
      const heal = Math.max(12, Math.round(P.maxHp * 0.12));
      P.hp = Math.min(P.maxHp, P.hp + heal);
      P.cds.dash = 0;
      G.hud.floatText(P.group.position.clone().setY(P.group.position.y + 2.1), `🩸 +${heal} · K重置`, '#fb7185');
    }
    G.quest && G.quest.onEnemyKilled(e);
    spawnBurst(G, e.group.position.clone().add(new THREE.Vector3(0, 1, 0)), 0x8affc1, 14);
    G.sfx && G.sfx('kill');
  }
}

/* ---------- 范围攻击（技能用：径向击退 + 可选聚怪/冰冻/暴击） ---------- */
export function aoeAttack(G, origin, radius, dmg, opts = {}) {
  let n = 0;
  const kind = opts.kind || 'skill';
  for (const e of G.enemies) {
    if (!e.group.visible || e.deadT >= 0) continue;
    const dx = e.group.position.x - origin.x, dz = e.group.position.z - origin.z;
    const dy = Math.abs(e.group.position.y - origin.y);
    const dist = Math.hypot(dx, dz);
    if (dist > radius + (e.boss ? 2.2 : (e.guardian ? 1 : 0)) || dy > 5.0) continue;
    const dir = dist > 0.05 ? new THREE.Vector3(dx / dist, 0, dz / dist) : new THREE.Vector3(0, 0, 1);
    if (opts.pull && !e.boss && dist > 1.6) {
      e.group.position.x -= (dx / dist) * Math.min(2.0, dist - 1.4);
      e.group.position.z -= (dz / dist) * Math.min(2.0, dist - 1.4);
    }
    if (opts.freezeT) e.slowT = Math.max(e.slowT || 0, opts.freezeT);
    damageEnemy(G, e, G.rpg ? G.rpg.dmg(dmg, kind) : dmg, dir, { poiseDmg: 34, ...opts });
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
