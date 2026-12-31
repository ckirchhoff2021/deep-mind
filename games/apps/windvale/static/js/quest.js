/* 云野纪 · WINDVALE — 任务模块
 * 五座圣殿唤醒任务、光灵收集、中央灯塔终局、小地图、本地存档。
 */
import * as THREE from 'three';
import { buildShrine, buildBeacon, buildMote } from './assets.js';
import { terrainHeight, findLandSpot, terrainSlope, WORLD_SIZE, WATER_LEVEL } from './world.js';
import { spawnEnemy } from './combat.js';
import { gainXp, spawnDropChest, serializeRpg, restoreRpg } from './rpg.js';

const SAVE_KEY = 'windvale_save_v1';

const SHRINE_DEFS = [
  { id: 'lake',    name: '镜湖圣殿',   x: 150,  z: -95,  guardian: false, lore: '湖水映出天空的裂痕——第一缕风从这里苏醒。' },
  { id: 'forest',  name: '幽林圣殿',   x: -255, z: -175, guardian: true,  kind: 'slime', lore: '古树低语：沉睡的守卫不容惊扰，除非你已准备好面对它。' },
  { id: 'ridge',   name: '断崖圣殿',   x: 55,   z: -315, guardian: false, lore: '山脊之上，风把勇气刻进岩石。' },
  { id: 'east',    name: '晨曦圣殿',   x: 305,  z: 125,  guardian: true,  kind: 'golem', lore: '晨曦第一缕光落在此处，石魔像守着它已千年。' },
  { id: 'north',   name: '星语圣殿',   x: -85,  z: 300,  guardian: true,  kind: 'golem', lore: '夜最深处，星星会告诉你回家的路。' },
];

export function initQuests(G) {
  G.colliders = G.colliders || [];
  const shrines = [];
  for (const def of SHRINE_DEFS) {
    const spot = findLandSpot(def.x, def.z, WATER_LEVEL + 2.2, 0.5);
    const { group, parts } = buildShrine();
    const y = terrainHeight(spot.x, spot.z);
    group.position.set(spot.x, y - 0.15, spot.z);
    G.scene.add(group);

    // 唤醒光柱（初始隐藏）
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.7, 1.4, 90, 8, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x7ef9ff, transparent: true, opacity: 0.22,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      })
    );
    beam.position.set(spot.x, y + 45, spot.z);
    beam.visible = false;
    G.scene.add(beam);

    const s = {
      ...def, pos: new THREE.Vector3(spot.x, y, spot.z),
      group, crystal: parts.crystal, beam,
      activated: false, channeling: 0, guardian: null,
    };
    G.colliders.push({ x: spot.x, z: spot.z, r: 1.5 });
    if (def.guardian) {
      const gs = findLandSpot(spot.x + 7, spot.z + 5, WATER_LEVEL + 1, 1.2);
      s.guardian = spawnEnemy(G, 'guardian', gs.x, gs.z, { kind: def.kind || 'golem' });
      s.guardian.aggro = false;
      s.guardian.detect = 999; // 由唤醒触发
    }
    shrines.push(s);
  }

  /* 中央灯塔 */
  const peakY = terrainHeight(0, 0);
  const { group: bGroup, parts: bParts } = buildBeacon();
  bGroup.position.set(0, peakY - 0.3, 0);
  G.scene.add(bGroup);
  const beaconBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(1.4, 2.6, 160, 10, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0xffc94d, transparent: true, opacity: 0.3,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    })
  );
  beaconBeam.position.set(0, peakY + 80, 0);
  beaconBeam.visible = false;
  G.scene.add(beaconBeam);
  G.colliders.push({ x: 0, z: 0, r: 2.9 });

  /* 光灵 */
  const motes = [];
  let guard = 0;
  while (motes.length < 70 && guard++ < 14000) {
    const x = (Math.random() - 0.5) * (WORLD_SIZE - 90);
    const z = (Math.random() - 0.5) * (WORLD_SIZE - 90);
    const h = terrainHeight(x, z);
    if (h < WATER_LEVEL + 1 || terrainSlope(x, z) > 0.9) continue;
    const { group } = buildMote();
    group.position.set(x, h + 1.3, z);
    G.scene.add(group);
    motes.push({ group, base: h + 1.3, phase: Math.random() * 6, taken: false });
  }

  G.quest = {
    shrines, motes, beaconBeam,
    beacon: { group: bGroup, crystal: bParts.crystal, lit: false, pos: new THREE.Vector3(0, peakY, 0) },
    moteCount: 0, score: 0, playtime: 0, kills: 0,
    channelTarget: null,
    victory: false,
  };

  G.quest.mapExpanded = false;
  G.quest.mapZoom = 1;
  G.quest.onEnemyKilled = (e) => onEnemyKilled(G, e);
  buildMinimap(G);
}

/* ---------- 小地图 ---------- */
function buildMinimap(G) {
  const size = 320;
  const cv = document.createElement('canvas');
  cv.width = size; cv.height = size;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = (i / size - 0.5) * WORLD_SIZE;
      const z = (j / size - 0.5) * WORLD_SIZE;
      const h = terrainHeight(x, z);
      let r, g, b;
      if (h < WATER_LEVEL) { r = 63; g = 130; b = 175; }
      else if (h < 16) { r = 106; g = 168; b = 79; }
      else if (h < 34) { r = 78; g = 128; b = 60; }
      else if (h < 52) { r = 130; g = 130; b = 138; }
      else { r = 226; g = 230; b = 234; }
      const k = (j * size + i) * 4;
      img.data[k] = r; img.data[k + 1] = g; img.data[k + 2] = b; img.data[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  G.quest.minimapBase = cv;
  G.quest.minimapSize = size;
}

export function toggleMapExpand(G) {
  const q = G.quest;
  q.mapExpanded = !q.mapExpanded;
  const panel = document.getElementById('mapPanel');
  const cv = G.hud.minimap;
  if (!panel || !cv) return;
  panel.classList.toggle('expanded', q.mapExpanded);
  const sz = q.mapExpanded ? 400 : 176;
  cv.width = sz; cv.height = sz;
}

export function cycleMapZoom(G, dir = 1) {
  const q = G.quest;
  const levels = [1, 1.8, 2.8];
  const idx = levels.indexOf(q.mapZoom);
  const next = Math.max(0, Math.min(levels.length - 1, (idx < 0 ? 0 : idx) + dir));
  q.mapZoom = levels[next];
  const lbl = document.getElementById('mapZoomLbl');
  if (lbl) lbl.textContent = `${q.mapZoom}×`;
}

export function drawMinimap(G) {
  const q = G.quest;
  const hud = G.hud.minimap;
  if (!hud || !q.minimapBase) return;
  const ctx = hud.getContext('2d');
  const S = hud.width;
  const B = q.minimapSize;
  const z = q.mapZoom || 1;
  const P = G.player.group.position;
  const pu = P.x / WORLD_SIZE + 0.5;
  const pv = P.z / WORLD_SIZE + 0.5;
  const half = 0.5 / z;
  const cx = Math.min(1 - half, Math.max(half, pu));
  const cy = Math.min(1 - half, Math.max(half, pv));
  const x0 = cx - half, y0 = cy - half;

  ctx.clearRect(0, 0, S, S);
  ctx.drawImage(q.minimapBase, x0 * B, y0 * B, B / z, B / z, 0, 0, S, S);

  const toMap = (wx, wz) => [
    ((wx / WORLD_SIZE + 0.5) - x0) * z * S,
    ((wz / WORLD_SIZE + 0.5) - y0) * z * S,
  ];
  const k = q.mapExpanded ? 1.35 : 1;

  // 圣殿
  for (const s of q.shrines) {
    const [x, y] = toMap(s.pos.x, s.pos.z);
    if (x < -12 || x > S + 12 || y < -12 || y > S + 12) continue;
    ctx.beginPath();
    ctx.arc(x, y, 3.6 * k, 0, Math.PI * 2);
    ctx.fillStyle = s.activated ? '#ffd166' : '#e8f6ff';
    ctx.fill();
    ctx.strokeStyle = 'rgba(10,20,30,0.8)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    if (q.mapExpanded) {
      ctx.font = '11px sans-serif';
      ctx.fillStyle = s.activated ? '#ffe9a8' : '#e8f6ff';
      ctx.textAlign = 'center';
      ctx.fillText(s.name, x, y - 7);
    }
  }
  // 宝箱（未开启，小图显示 160m，大图显示 320m）
  if (G.rpg) {
    const maxD = q.mapExpanded ? 320 : 160;
    for (const c of G.rpg.chests) {
      if (c.opened || Math.hypot(c.x - P.x, c.z - P.z) > maxD) continue;
      const [x, y] = toMap(c.x, c.z);
      if (x < -8 || x > S + 8 || y < -8 || y > S + 8) continue;
      const r = 2.6 * k;
      ctx.fillStyle = c.rare ? '#c08aff' : '#ffd166';
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
      ctx.strokeStyle = 'rgba(10,20,30,0.85)';
      ctx.strokeRect(x - r, y - r, r * 2, r * 2);
    }
  }
  // 世界首领（醒目脉冲红圈 + 大号白边红菱形）
  const tt = performance.now() * 0.001;
  if (G.enemies) {
    const pulse = 0.5 + 0.5 * Math.sin(tt * 5);
    for (const e of G.enemies) {
      if (!e.boss || !e.group.visible || e.deadT >= 0) continue;
      const [x, y] = toMap(e.group.position.x, e.group.position.z);
      if (x < -16 || x > S + 16 || y < -16 || y > S + 16) continue;
      const r = 6.8 * k;
      // 外层脉冲光晕
      ctx.beginPath();
      ctx.arc(x, y, r * (1.35 + pulse * 0.45), 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 45, 85, ${0.22 + pulse * 0.2})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(255, 90, 120, ${0.55 + pulse * 0.4})`;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      // 主菱形
      ctx.beginPath();
      ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y);
      ctx.closePath();
      ctx.fillStyle = '#ff1e42';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
      // 中心亮点
      ctx.beginPath();
      ctx.arc(x, y, 2 * k, 0, Math.PI * 2);
      ctx.fillStyle = '#ffe98a';
      ctx.fill();
      if (q.mapExpanded && e.name) {
        ctx.font = 'bold 12px sans-serif';
        ctx.fillStyle = '#ff9eb5';
        ctx.textAlign = 'center';
        ctx.fillText(`☠ ${e.name}`, x, y - r - 6);
      }
    }
  }
  // 灯塔
  {
    const [x, y] = toMap(0, 0);
    if (x >= -10 && x <= S + 10 && y >= -10 && y <= S + 10) {
      ctx.beginPath();
      ctx.arc(x, y, 4.4 * k, 0, Math.PI * 2);
      ctx.fillStyle = q.beacon.lit ? '#ffb23e' : '#9aa0ad';
      ctx.fill();
      ctx.strokeStyle = 'rgba(10,20,30,0.85)';
      ctx.stroke();
    }
  }
  // 玩家：视野扇形（相机方向） + 醒目大号角色朝向箭头（P.yaw）
  const [px, py] = toMap(P.x, P.z);
  // 1) 相机视野扇形
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(-G.camera3.yaw);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, 23 * k, -Math.PI / 2 - 0.45, -Math.PI / 2 + 0.45);
  ctx.closePath();
  ctx.fillStyle = 'rgba(150, 235, 255, 0.34)';
  ctx.fill();
  ctx.restore();
  // 2) 角色朝向箭头（高对比度红+白双描边）
  ctx.save();
  ctx.translate(px, py);
  ctx.beginPath();
  ctx.arc(0, 0, 9.5 * k, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 50, 75, 0.22)';
  ctx.fill();
  ctx.rotate(Math.PI - G.player.yaw);
  ctx.beginPath();
  ctx.moveTo(0, -8.5 * k);
  ctx.lineTo(5.8 * k, 5.6 * k);
  ctx.lineTo(0, 2.8 * k);
  ctx.lineTo(-5.8 * k, 5.6 * k);
  ctx.closePath();
  ctx.fillStyle = '#ff2a4b';
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

/* ---------- 每帧更新 ---------- */
export function updateQuests(G, dt) {
  const q = G.quest;
  const P = G.player;
  const ppos = P.group.position;
  q.playtime += dt;
  const tt = performance.now() * 0.001;

  /* 圣殿水晶动画 + 交互 */
  let nearest = null, nearestD = 5.2;
  for (const s of q.shrines) {
    if (s.crystal) {
      s.crystal.rotation.y += dt * (s.activated ? 1.6 : 0.5);
      s.crystal.position.y = 3.15 + Math.sin(tt * 1.4 + s.pos.x) * 0.18;
      if (s.activated) {
        s.crystal.material.emissiveIntensity = 1.8 + Math.sin(tt * 3) * 0.5;
      }
    }
    if (!s.activated) {
      const d = ppos.distanceTo(s.pos);
      if (d < nearestD) { nearest = s; nearestD = d; }
    }
  }

  /* 引导通道 */
  if (q.channelTarget) {
    const s = q.channelTarget;
    if (ppos.distanceTo(s.pos) > 6.5 || P.dead) {
      q.channelTarget = null;
      G.hud.setChannel(null);
    } else {
      s.channeling += dt;
      G.hud.setChannel(Math.min(1, s.channeling / 1.4));
      if (s.channeling >= 1.4) activateShrine(G, s);
    }
  } else if (nearest && G.input.usePressed) {
    q.channelTarget = nearest;
    nearest.channeling = 0;
    G.sfx && G.sfx('channel');
  }
  G.hud.setPrompt(nearest && !q.channelTarget ? `按 E 唤醒 ${nearest.name}` : null);

  /* 光灵 */
  for (const m of q.motes) {
    if (m.taken) continue;
    m.group.position.y = m.base + Math.sin(tt * 2 + m.phase) * 0.35;
    m.group.rotation.y += dt * 1.8;
    if (m.group.position.distanceTo(ppos.clone().setY(m.group.position.y)) < 1.9
      || Math.hypot(m.group.position.x - ppos.x, m.group.position.z - ppos.z) < 1.6) {
      m.taken = true;
      m.group.visible = false;
      q.moteCount++;
      q.score += 25;
      P.hp = Math.min(P.maxHp, P.hp + 6);
      G.hud.floatText(m.group.position, '+6 ✦', '#ffe98a');
      G.sfx && G.sfx('collect');
    }
  }

  /* 灯塔终局 */
  const activated = q.shrines.filter((s) => s.activated).length;
  if (!q.beacon.lit && activated === q.shrines.length) {
    q.beacon.lit = true;
    q.beaconBeam.visible = true;
    if (q.beacon.crystal) q.beacon.crystal.material.emissiveIntensity = 2.6;
    G.hud.toast('五殿已醒 —— 中央灯塔燃起，登上主峰！', 5200);
    G.sfx && G.sfx('beacon');
  }
  if (q.beacon.crystal) q.beacon.crystal.rotation.y += dt * (q.beacon.lit ? 2.2 : 0.4);
  if (q.beacon.lit && !q.victory && ppos.distanceTo(q.beacon.pos) < 7.5) {
    q.victory = true;
    G.setState('victory');
  }

  /* 任务文案 */
  G.hud.setQuest(
    q.beacon.lit && !q.victory
      ? '登上世界中央的主峰，点亮灯塔！'
      : `唤醒圣殿 ${activated} / ${q.shrines.length}`,
    q.moteCount, q.score
  );
}

function activateShrine(G, s) {
  const q = G.quest;
  q.channelTarget = null;
  s.activated = true;
  G.hud.setChannel(null);
  s.beam.visible = true;
  if (s.crystal) {
    s.crystal.material.color.setHex(0xffe9a8);
    s.crystal.material.emissive.setHex(0xffb23e);
    s.crystal.material.emissiveIntensity = 2.2;
  }
  if (s.guardian && s.guardian.group.visible && s.guardian.deadT < 0) {
    s.guardian.aggro = true;
    s.guardian.detect = 60;
    s.guardian.state = 'chase';
  }
  // 设为重生点
  const rp = findLandSpot(s.pos.x + 5, s.pos.z + 5);
  G.player.respawnPoint = { x: rp.x, z: rp.z };
  q.score += 300;
  G.hud.toast(`${s.name} 已唤醒 · ${s.lore}`, 5600);
  G.sfx && G.sfx('activate');
  saveGame(G);
}

export function onEnemyKilled(G, e) {
  const q = G.quest;
  q.kills++;
  q.score += e.score;
  if (G.rpg) {
    gainXp(G, e.xp || 10, e.group.position.clone().setY(e.group.position.y + 2.4));
    if (e.boss) {
      spawnDropChest(G, e.group.position);
      G.hud.toast(`☠ 首领「${e.name}」已被击败！掉落稀有宝箱！`, 4800);
      G.sfx && G.sfx('beacon');
    } else if (e.elite) {
      spawnDropChest(G, e.group.position);
      G.hud.toast('精英怪掉落了一个稀有宝箱！', 2600);
    }
  }
  // 掉落光灵
  if (Math.random() < 0.65) {
    const { group } = buildMote();
    const p = e.group.position;
    group.position.set(p.x, terrainHeight(p.x, p.z) + 1.3, p.z);
    G.scene.add(group);
    q.motes.push({ group, base: group.position.y, phase: Math.random() * 6, taken: false });
  }
}

/* ---------- 存档 ---------- */
export function saveGame(G) {
  const q = G.quest;
  const data = {
    shrines: q.shrines.filter((s) => s.activated).map((s) => s.id),
    motes: q.moteCount, score: q.score, kills: q.kills,
    playtime: Math.floor(q.playtime),
    hp: Math.round(G.player.hp),
    pos: { x: G.player.group.position.x, z: G.player.group.position.z },
    beacon: q.beacon.lit,
    rpg: G.rpg ? serializeRpg(G) : null,
  };
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(data)); } catch { /* 忽略 */ }
}

export function loadGame(G) {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.shrines)) return false;
    const q = G.quest;
    if (G.rpg && data.rpg) restoreRpg(G, data.rpg);
    for (const s of q.shrines) {
      if (data.shrines.includes(s.id)) {
        s.activated = true;
        s.beam.visible = true;
        if (s.crystal) {
          s.crystal.material.color.setHex(0xffe9a8);
          s.crystal.material.emissive.setHex(0xffb23e);
          s.crystal.material.emissiveIntensity = 2.2;
        }
        if (s.guardian) { s.guardian.hp = 0; s.guardian.deadT = 0.91; s.guardian.respawnT = -2; s.guardian.group.visible = false; }
        const rp = findLandSpot(s.pos.x + 5, s.pos.z + 5);
        G.player.respawnPoint = { x: rp.x, z: rp.z };
      }
    }
    q.moteCount = data.motes || 0;
    q.score = data.score || 0;
    q.kills = data.kills || 0;
    q.playtime = data.playtime || 0;
    if (data.hp) G.player.hp = Math.min(G.player.maxHp, data.hp);
    if (data.beacon) {
      q.beacon.lit = true;
      q.beaconBeam.visible = true;
      if (q.beacon.crystal) q.beacon.crystal.material.emissiveIntensity = 2.6;
    }
    if (data.pos) {
      const y = terrainHeight(data.pos.x, data.pos.z);
      if (y > WATER_LEVEL) G.player.group.position.set(data.pos.x, y, data.pos.z);
    }
    return true;
  } catch {
    return false;
  }
}

export function hasSave() {
  try { return !!localStorage.getItem(SAVE_KEY); } catch { return false; }
}

export function clearSave() {
  try { localStorage.removeItem(SAVE_KEY); } catch { /* 忽略 */ }
}
