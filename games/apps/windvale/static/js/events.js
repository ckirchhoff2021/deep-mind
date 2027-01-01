/* 云野纪 · WINDVALE — 开放世界探索事件模块
 * 3 处温暖篝火营地（自动回血 + 流浪商人药水/遗物/悬赏）、3 条空中风环滑翔赛道、3 处限时战斗挑战碑。
 */
import * as THREE from 'three';
import { buildCampfireHub, buildObelisk, mat } from './assets.js';
import { terrainHeight, findLandSpot, WATER_LEVEL } from './world.js';
import { spawnEnemy } from './combat.js';
import { gainXp, addUlt, grantRandomRelic, spawnDropChest } from './rpg.js';
import { ring, pillar, sparks, fxUpdraftBurst } from './vfx.js';

const CAMP_DEFS = [
  { id: 'camp_meadow', name: '风语营地', x: -142, z: 118 },
  { id: 'camp_autumn', name: '绯枫驿站', x: -152, z: -108 },
  { id: 'camp_ember',  name: '赤岩望台', x: 168,  z: 118 },
];

const COURSE_DEFS = [
  { id: 'course_meadow', name: '青原乘风道', x: -108, z: 136, dx: 0.82, dz: -0.57, rings: 6, step: 22, time: 42 },
  { id: 'course_lake',   name: '镜湖掠水道', x: 126,  z: -118, dx: 0.78, dz: -0.62, rings: 6, step: 23, time: 44 },
  { id: 'course_frost',  name: '雪域御风道', x: 88,   z: -242, dx: 0.65, dz: 0.76,  rings: 6, step: 22, time: 44 },
];

const OBELISK_DEFS = [
  { id: 'ob_autumn', name: '幽林试炼碑', x: -192, z: -96,  kinds: ['wolf', 'bat', 'mage'],   eliteKind: 'wolf' },
  { id: 'ob_ember',  name: '赤岩试炼碑', x: 196,  z: 86,   kinds: ['golem', 'mage', 'wolf'], eliteKind: 'golem' },
  { id: 'ob_star',   name: '星语试炼碑', x: -46,  z: 222,  kinds: ['bat', 'mage', 'golem'],  eliteKind: 'mage' },
];

const BOUNTY_POOL = [
  { id: 'b_slime', kind: 'slime', target: 5, title: '清理原野史莱姆', motes: 10, xp: 140 },
  { id: 'b_wolf',  kind: 'wolf',  target: 4, title: '狩猎风影狼群',   motes: 12, xp: 180 },
  { id: 'b_bat',   kind: 'bat',   target: 4, title: '驱逐暗影蝠',     motes: 12, xp: 170 },
  { id: 'b_mage',  kind: 'mage',  target: 3, title: '讨伐焰灵法师',   motes: 14, xp: 210 },
  { id: 'b_golem', kind: 'golem', target: 3, title: '粉碎晶石魔像',   motes: 15, xp: 230 },
];

function buildWindGateStart() {
  const g = new THREE.Group();
  const stone = mat(0x9ab3c2, { roughness: 0.85 });
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.42, 3.2, 6), stone);
  post.position.y = 1.6; g.add(post);
  const hoop = new THREE.Mesh(
    new THREE.TorusGeometry(1.15, 0.12, 8, 24),
    new THREE.MeshBasicMaterial({ color: 0x5ef2a8, fog: false })
  );
  hoop.position.y = 4.3; g.add(hoop);
  const halo = new THREE.Mesh(
    new THREE.RingGeometry(1.4, 1.75, 24).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x7ef9ff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
  );
  halo.position.y = 0.12; g.add(halo);
  return { group: g, hoop, halo };
}

function buildSkyRing(idx) {
  const g = new THREE.Group();
  const outer = new THREE.Mesh(
    new THREE.TorusGeometry(3.6, 0.22, 8, 28),
    new THREE.MeshBasicMaterial({ color: 0x5ef2a8, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
  );
  const inner = new THREE.Mesh(
    new THREE.TorusGeometry(2.8, 0.1, 6, 20),
    new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
  );
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(3.3, 24),
    new THREE.MeshBasicMaterial({ color: 0x7ef9ff, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false })
  );
  g.add(outer, inner, disc);
  g.userData = { idx, outer, inner };
  return g;
}

export function initWorldEvents(G) {
  G.colliders = G.colliders || [];
  const camps = [];
  for (const def of CAMP_DEFS) {
    const spot = findLandSpot(def.x, def.z, WATER_LEVEL + 2.0, 0.45);
    const y = terrainHeight(spot.x, spot.z);
    const built = buildCampfireHub();
    built.group.position.set(spot.x, y - 0.05, spot.z);
    G.scene.add(built.group);
    G.colliders.push({ x: spot.x, z: spot.z, r: 1.15 });
    const npcWorld = new THREE.Vector3(spot.x + 2.3, y, spot.z - 0.8);
    camps.push({
      ...def, x: spot.x, z: spot.z, pos: new THREE.Vector3(spot.x, y, spot.z),
      npcPos: npcWorld, group: built.group, parts: built.parts,
    });
  }

  const courses = [];
  for (const def of COURSE_DEFS) {
    const spot = findLandSpot(def.x, def.z, WATER_LEVEL + 2.5, 0.55);
    const y = terrainHeight(spot.x, spot.z);
    const startObj = buildWindGateStart();
    startObj.group.position.set(spot.x, y - 0.05, spot.z);
    G.scene.add(startObj.group);
    const len = Math.hypot(def.dx, def.dz) || 1;
    const ux = def.dx / len, uz = def.dz / len;
    courses.push({
      ...def, x: spot.x, z: spot.z, ux, uz,
      pos: new THREE.Vector3(spot.x, y, spot.z),
      startObj, completed: false,
    });
  }

  const obelisks = [];
  for (const def of OBELISK_DEFS) {
    const spot = findLandSpot(def.x, def.z, WATER_LEVEL + 2.2, 0.5);
    const y = terrainHeight(spot.x, spot.z);
    const built = buildObelisk();
    built.group.position.set(spot.x, y - 0.08, spot.z);
    G.scene.add(built.group);
    G.colliders.push({ x: spot.x, z: spot.z, r: 1.6 });
    obelisks.push({
      ...def, x: spot.x, z: spot.z, pos: new THREE.Vector3(spot.x, y, spot.z),
      group: built.group, parts: built.parts, completed: false,
    });
  }

  G.worldEvents = {
    camps, courses, obelisks,
    nearCamp: null,
    activeChallenge: null,
    bountyIndex: 0,
    bountyProgress: 0,
    bountyCompleted: 0,
  };
}

export function getCurrentBounty(G) {
  const ev = G.worldEvents;
  if (!ev) return null;
  const def = BOUNTY_POOL[ev.bountyIndex % BOUNTY_POOL.length];
  return { ...def, progress: Math.min(def.target, ev.bountyProgress || 0), ready: (ev.bountyProgress || 0) >= def.target };
}

export function claimBounty(G) {
  const ev = G.worldEvents, q = G.quest, R = G.rpg;
  const b = getCurrentBounty(G);
  if (!b || !b.ready || !q || !R) return false;
  q.moteCount += b.motes;
  q.score += b.motes * 30;
  R.potions = Math.min(9, (R.potions || 0) + 1);
  gainXp(G, b.xp, G.player.group.position.clone().setY(G.player.group.position.y + 2.2));
  ev.bountyIndex = (ev.bountyIndex + 1) % BOUNTY_POOL.length;
  ev.bountyProgress = 0;
  ev.bountyCompleted = (ev.bountyCompleted || 0) + 1;
  G.sfx && G.sfx('activate');
  G.hud && G.hud.toast(`📜 悬赏「${b.title}」完成！获得 ✦${b.motes} 光灵 · +${b.xp} XP · 药水 ×1`, 4000);
  return true;
}

export function onEventEnemyKilled(G, e) {
  const ev = G.worldEvents;
  if (!ev || !e) return;
  // 悬赏计数
  const b = getCurrentBounty(G);
  if (b && !b.ready && !e.boss && e.kind === b.kind) {
    ev.bountyProgress = Math.min(b.target, (ev.bountyProgress || 0) + 1);
    if (ev.bountyProgress >= b.target) {
      G.hud && G.hud.toast(`📜 悬赏【${b.title}】已达成！返回任意篝火营地找商人领奖`, 3800);
      G.sfx && G.sfx('collect');
    }
  }
}

/* ---------- 开启滑翔风环赛道 ---------- */
function startCourse(G, course) {
  const ev = G.worldEvents, P = G.player;
  if (ev.activeChallenge) return;
  const rings = [];
  const yaw = Math.atan2(course.ux, course.uz);
  let baseAlt = course.pos.y + 16;
  for (let i = 0; i < course.rings; i++) {
    const dist = (i + 1) * course.step;
    const sway = Math.sin(i * 1.1) * 5.5;
    const rx = course.x + course.ux * dist - course.uz * sway;
    const rz = course.z + course.uz * dist + course.ux * sway;
    const gy = Math.max(terrainHeight(rx, rz), WATER_LEVEL);
    baseAlt = Math.max(gy + 6.5, baseAlt - 1.6);
    const mesh = buildSkyRing(i);
    mesh.position.set(rx, baseAlt, rz);
    mesh.rotation.y = yaw;
    mesh.visible = i <= 1;
    G.scene.add(mesh);
    rings.push({ mesh, pos: new THREE.Vector3(rx, baseAlt, rz), passed: false });
  }
  // 起点强力升空！
  P.vel.set(course.ux * 10, 22, course.uz * 10);
  P.onGround = false;
  P.stamina = P.maxStamina;
  fxUpdraftBurst(G, P.group.position);
  G.sfx && G.sfx('updraft');
  G.hud && G.hud.toast(`🕊 开启【${course.name}】！按住空格滑翔穿越全部 ${course.rings} 个风环！`, 3600);

  ev.activeChallenge = {
    type: 'course', course, rings, nextIdx: 0,
    timeLeft: course.time, maxTime: course.time,
  };
}

function cleanupCourse(G, ch) {
  for (const r of ch.rings) {
    G.scene.remove(r.mesh);
    r.mesh.traverse((o) => { if (o.isMesh && o.material) o.material.dispose(); });
  }
}

/* ---------- 开启限时战斗挑战碑 ---------- */
function startObelisk(G, ob) {
  const ev = G.worldEvents;
  if (ev.activeChallenge) return;
  ring(G, ob.pos, { color: 0xf43f5e, r0: 1.0, r1: 12, life: 0.7, y: 0.3, opacity: 0.95 });
  pillar(G, ob.pos, { color: 0xf43f5e, radius: 2.0, height: 22, life: 0.8, opacity: 0.75 });
  G.sfx && G.sfx('bossRoar');
  G.hud && G.hud.toast(`⚔ 开启【${ob.name}】！55 秒内消灭 2 波试炼魔物！`, 3600);

  const spawned = spawnObeliskWave(G, ob, 1);
  ev.activeChallenge = {
    type: 'obelisk', ob, wave: 1, spawned,
    timeLeft: 55, maxTime: 55,
  };
}

function spawnObeliskWave(G, ob, wave) {
  const list = [];
  const count = wave === 1 ? 3 : 3;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + wave * 0.7;
    const spot = findLandSpot(ob.x + Math.cos(a) * 10, ob.z + Math.sin(a) * 10, WATER_LEVEL + 1.0, 1.0);
    const isElite = wave === 2 && i === 0;
    const kind = isElite ? ob.eliteKind : ob.kinds[i % ob.kinds.length];
    const e = spawnEnemy(G, kind, spot.x, spot.z, { elite: isElite, aggro: true });
    e.respawnT = -2;
    e.detect = 45;
    ring(G, e.group.position, { color: isElite ? 0xffd166 : 0xf43f5e, r0: 0.4, r1: 3.2, life: 0.5, y: 0.2 });
    list.push(e);
  }
  return list;
}

function cleanupObelisk(G, ch) {
  for (const e of ch.spawned) {
    if (e.group.visible && e.deadT < 0) {
      e.hp = 0; e.deadT = 0.92; e.respawnT = -2; e.group.visible = false; e.bar.group.visible = false;
    }
  }
}

/* ---------- 每帧更新 ---------- */
export function updateWorldEvents(G, dt) {
  const ev = G.worldEvents;
  if (!ev) return;
  const P = G.player;
  const ppos = P.group.position;
  const tt = performance.now() * 0.001;

  // 1. 篝火营地动画 + 自动回血 + 流浪商人交互
  ev.nearCamp = null;
  let nearMerchant = null;
  for (const c of ev.camps) {
    const { flameOuter, flameInner, light, healRing, marker } = c.parts;
    const flick = 0.88 + Math.sin(tt * 11 + c.x) * 0.12 + Math.sin(tt * 23) * 0.06;
    flameOuter.scale.set(0.95 + Math.sin(tt * 9) * 0.08, flick, 0.95 + Math.cos(tt * 8) * 0.08);
    flameInner.scale.set(1, 0.85 + Math.sin(tt * 14) * 0.2, 1);
    light.intensity = 13.5 * flick;
    healRing.rotation.y += dt * 0.4;
    marker.position.y = 2.45 + Math.sin(tt * 3.2) * 0.16;
    marker.rotation.y += dt * 2.2;

    const dCamp = Math.hypot(ppos.x - c.x, ppos.z - c.z);
    if (dCamp < 6.4 && !P.dead) {
      ev.nearCamp = c;
      if (P.hp < P.maxHp) {
        P.hp = Math.min(P.maxHp, P.hp + P.maxHp * 0.085 * dt);
        if (Math.random() < 0.22) {
          sparks(G, ppos.clone().setY(ppos.y + 0.8), { color: 0xffb703, n: 1, speed: 1.5, up: 2.5, life: 0.45, gravity: -1 });
        }
      }
      if (Math.random() < 0.18) {
        sparks(G, c.pos.clone().setY(c.pos.y + 0.9), { color: 0xff9f1c, n: 1, speed: 1.2, up: 3.5, life: 0.55, gravity: -1 });
      }
    }
    if (Math.hypot(ppos.x - c.npcPos.x, ppos.z - c.npcPos.z) < 4.2 && !P.dead) {
      nearMerchant = c;
    }
  }

  // 2. 滑翔赛道起点动画 + 交互
  let nearCourse = null;
  for (const c of ev.courses) {
    c.startObj.hoop.rotation.y += dt * 1.4;
    c.startObj.halo.rotation.y -= dt * 0.9;
    c.startObj.hoop.material.color.setHex(c.completed ? 0xffd166 : 0x5ef2a8);
    if (!ev.activeChallenge && !P.dead && Math.hypot(ppos.x - c.x, ppos.z - c.z) < 4.2) {
      nearCourse = c;
    }
  }

  // 3. 战斗挑战碑动画 + 交互
  let nearObelisk = null;
  for (const ob of ev.obelisks) {
    ob.parts.crystal.rotation.y += dt * (ob.completed ? 0.8 : 2.2);
    ob.parts.crystal.position.y = 5.35 + Math.sin(tt * 2.4 + ob.x) * 0.22;
    ob.parts.ringMesh.rotation.y += dt * 1.1;
    if (ob.completed) {
      ob.parts.crystal.material.color.setHex(0xffd166);
      ob.parts.crystal.material.emissive.setHex(0xffb703);
      ob.parts.ringMesh.material.color.setHex(0xffd166);
    }
    if (!ob.completed && !ev.activeChallenge && !P.dead && Math.hypot(ppos.x - ob.x, ppos.z - ob.z) < 4.6) {
      nearObelisk = ob;
    }
  }

  // 交互触发
  if (nearMerchant) {
    G.hud.setPrompt(`按 E 与${nearMerchant.name}商人交易 / 领悬赏`);
    if (G.input.usePressed && G.openCampShop) G.openCampShop(nearMerchant);
  } else if (nearCourse) {
    G.hud.setPrompt(`按 E 开启【${nearCourse.name}】滑翔挑战${nearCourse.completed ? '（重玩）' : ''}`);
    if (G.input.usePressed) startCourse(G, nearCourse);
  } else if (nearObelisk) {
    G.hud.setPrompt(`按 E 开启【${nearObelisk.name}】限时战斗试炼`);
    if (G.input.usePressed) startObelisk(G, nearObelisk);
  }

  // 4. 活跃限时挑战推进
  const ch = ev.activeChallenge;
  if (ch) {
    ch.timeLeft -= dt;
    if (P.dead || ch.timeLeft <= 0) {
      if (ch.type === 'course') cleanupCourse(G, ch);
      else cleanupObelisk(G, ch);
      G.hud && G.hud.toast(`挑战【${ch.type === 'course' ? ch.course.name : ch.ob.name}】超时失败，可重新开启！`, 3000);
      ev.activeChallenge = null;
      return;
    }

    if (ch.type === 'course') {
      const cur = ch.rings[ch.nextIdx];
      for (let i = ch.nextIdx; i < ch.rings.length; i++) {
        const r = ch.rings[i];
        r.mesh.visible = i <= ch.nextIdx + 2;
        r.mesh.userData.inner.rotation.z += dt * 3.0;
        r.mesh.scale.setScalar(i === ch.nextIdx ? 1.12 + Math.sin(tt * 8) * 0.06 : 0.85);
      }
      if (cur && ppos.distanceTo(cur.pos) < 5.0) {
        cur.passed = true;
        cur.mesh.visible = false;
        ch.nextIdx++;
        // 穿越加速 + 耐力回满 + 柔和升力
        P.stamina = P.maxStamina;
        P.vel.y = Math.max(P.vel.y, 7.2);
        P.vel.x += ch.course.ux * 7.5;
        P.vel.z += ch.course.uz * 7.5;
        ring(G, cur.pos, { color: 0xffd166, r0: 1.0, r1: 6.5, life: 0.45, y: 0 });
        sparks(G, cur.pos, { color: 0x5ef2a8, n: 18, speed: 7, up: 4 });
        G.sfx && G.sfx('collect');

        if (ch.nextIdx >= ch.rings.length) {
          const firstClear = !ch.course.completed;
          ch.course.completed = true;
          cleanupCourse(G, ch);
          ev.activeChallenge = null;
          G.quest.moteCount += firstClear ? 10 : 3;
          G.quest.score += firstClear ? 400 : 100;
          addUlt(G, 30);
          gainXp(G, firstClear ? 220 : 60, ppos.clone().setY(ppos.y + 2.5));
          if (firstClear) {
            spawnDropChest(G, ppos);
            grantRandomRelic(G, `完成「${ch.course.name}」`);
          }
          G.hud && G.hud.toast(`🕊 【${ch.course.name}】通关！${firstClear ? '获得 ✦10 光灵、稀有宝箱与遗物！' : '获得 ✦3 光灵！'}`, 4600);
          G.sfx && G.sfx('beacon');
          G.autoSave && G.autoSave();
        }
      }
    } else if (ch.type === 'obelisk') {
      const alive = ch.spawned.filter((e) => e.group.visible && e.deadT < 0 && e.hp > 0).length;
      ch.alive = alive;
      if (alive === 0) {
        if (ch.wave === 1) {
          ch.wave = 2;
          ch.spawned = spawnObeliskWave(G, ch.ob, 2);
          G.hud && G.hud.toast(`⚔ 【${ch.ob.name}】第 2 波精英强敌现身！`, 2600);
          G.sfx && G.sfx('bossRoar');
        } else {
          ch.ob.completed = true;
          ev.activeChallenge = null;
          G.quest.moteCount += 12;
          G.quest.score += 500;
          addUlt(G, 40);
          gainXp(G, 280, ch.ob.pos.clone().setY(ch.ob.pos.y + 2.5));
          spawnDropChest(G, ch.ob.pos.clone().add(new THREE.Vector3(3, 0, 3)));
          grantRandomRelic(G, `通关「${ch.ob.name}」`);
          ring(G, ch.ob.pos, { color: 0xffd166, r0: 1.0, r1: 12, life: 0.75, y: 0.3 });
          G.hud && G.hud.toast(`🏆 【${ch.ob.name}】试炼通关！获得 ✦12 光灵、稀有宝箱与遗物！`, 4800);
          G.sfx && G.sfx('beacon');
          G.autoSave && G.autoSave();
        }
      }
    }
  }
}

export function serializeEvents(G) {
  const ev = G.worldEvents;
  if (!ev) return null;
  return {
    courses: ev.courses.filter((c) => c.completed).map((c) => c.id),
    obelisks: ev.obelisks.filter((o) => o.completed).map((o) => o.id),
    bountyIndex: ev.bountyIndex | 0,
    bountyProgress: ev.bountyProgress | 0,
    bountyCompleted: ev.bountyCompleted | 0,
  };
}

export function restoreEvents(G, d) {
  const ev = G.worldEvents;
  if (!ev || !d) return;
  if (Array.isArray(d.courses)) {
    for (const c of ev.courses) if (d.courses.includes(c.id)) c.completed = true;
  }
  if (Array.isArray(d.obelisks)) {
    for (const o of ev.obelisks) if (d.obelisks.includes(o.id)) o.completed = true;
  }
  ev.bountyIndex = d.bountyIndex | 0;
  ev.bountyProgress = d.bountyProgress | 0;
  ev.bountyCompleted = d.bountyCompleted | 0;
}
