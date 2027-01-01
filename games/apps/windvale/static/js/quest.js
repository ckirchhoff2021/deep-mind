/* 云野纪 · WINDVALE — 任务模块
 * 五座差异化圣殿、开局引导、固定种子光灵去重、主峰终局守卫与 E 键点灯仪式、防重叠大地图、可靠存档。
 */
import * as THREE from 'three';
import { buildShrine, buildBeacon, buildMote } from './assets.js';
import { terrainHeight, findLandSpot, terrainSlope, getBiomeAt, WORLD_SIZE, WATER_LEVEL } from './world.js';
import { spawnEnemy } from './combat.js';
import { gainXp, addUlt, spawnDropChest, serializeRpg, restoreRpg, hasRelic, grantRandomRelic, recordBiome, recordKillCodex } from './rpg.js';
import { onEventEnemyKilled, serializeEvents, restoreEvents } from './events.js';
import { fxTeleport, ring, pillar, sparks } from './vfx.js';

const SAVE_KEY = 'windvale_save_v1';

/* 5 座差异化圣殿：首殿位于出生点 44m 处做自然开局引导，其余分别对应收集/守卫/伏击/重甲破防 */
const SHRINE_DEFS = [
  { id: 'dawn',   name: '晨风圣殿', x: -124, z: 160, trial: 'open', lore: '晨风拂过新绿，你听见了远方四座圣殿的回响。' },
  { id: 'lake',   name: '镜湖圣殿', x: 150,  z: -95, trial: 'orbs', lore: '三缕湖风合而为一，映照出天空的裂痕。' },
  { id: 'forest', name: '幽林圣殿', x: -255, z: -175, trial: 'guardian', kind: 'slime', lore: '击败沉睡古树的酸液巨兽，封印应声碎裂。' },
  { id: 'ridge',  name: '断崖圣殿', x: 55,   z: -315, trial: 'ambush', lore: '风卫折翼于断崖之巅，山脊为你让路。' },
  { id: 'east',   name: '晨曦圣殿', x: 305,  z: 125,  trial: 'guardian', kind: 'golem', lore: '千年石魔像轰然倒下，晨曦第一缕光重燃。' },
];

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeSealDome(color = 0xf43f5e) {
  const g = new THREE.Group();
  const dome = new THREE.Mesh(
    new THREE.IcosahedronGeometry(3.4, 1),
    new THREE.MeshBasicMaterial({
      color, wireframe: true, transparent: true, opacity: 0.45,
      blending: THREE.AdditiveBlending, depthWrite: false,
    })
  );
  dome.position.y = 2.0;
  const r = new THREE.Mesh(
    new THREE.RingGeometry(3.2, 3.6, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.72,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    })
  );
  r.position.y = 0.25;
  g.add(dome, r);
  return g;
}

function makeResonanceOrb() {
  const g = new THREE.Group();
  const core = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.45, 0),
    new THREE.MeshStandardMaterial({ color: 0x7ef9ff, emissive: 0x22d3ee, emissiveIntensity: 2.2, flatShading: true })
  );
  const ringM = new THREE.Mesh(
    new THREE.TorusGeometry(0.75, 0.06, 6, 18),
    new THREE.MeshBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  g.add(core, ringM);
  return g;
}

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

    const sealed = def.trial !== 'open';
    let sealMesh = null;
    if (sealed) {
      sealMesh = makeSealDome(def.trial === 'orbs' ? 0x38bdf8 : 0xf43f5e);
      sealMesh.position.set(spot.x, y, spot.z);
      G.scene.add(sealMesh);
      if (parts.crystal) {
        parts.crystal.material.color.setHex(def.trial === 'orbs' ? 0x38bdf8 : 0xf43f5e);
        parts.crystal.material.emissive.setHex(def.trial === 'orbs' ? 0x0284c7 : 0xe11d48);
      }
    }

    const s = {
      ...def, pos: new THREE.Vector3(spot.x, y, spot.z),
      group, crystal: parts.crystal, beam, sealMesh,
      sealed, trialStarted: false,
      activated: false, channeling: 0,
      guardians: [], orbs: [],
    };
    G.colliders.push({ x: spot.x, z: spot.z, r: 1.5 });

    // 按圣殿试炼类型准备守卫或风珠（守卫初始可见，靠近即进入战备，必须击败才解封！）
    if (def.trial === 'guardian') {
      const gs = findLandSpot(spot.x + 8, spot.z + 6, WATER_LEVEL + 1, 1.2);
      const gEnemy = spawnEnemy(G, 'guardian', gs.x, gs.z, { kind: def.kind || 'golem' });
      gEnemy.aggro = false;
      gEnemy.detect = 22;
      gEnemy.shrineId = def.id;
      s.guardians.push(gEnemy);
    } else if (def.trial === 'ambush') {
      const offsets = [[8, 5, 'bat', true], [-8, 5, 'bat', true], [0, 9, 'wolf', true]];
      for (const [ox, oz, kind, elite] of offsets) {
        const gs = findLandSpot(spot.x + ox, spot.z + oz, WATER_LEVEL + 1, 1.2);
        const ge = spawnEnemy(G, kind, gs.x, gs.z, { elite, aggro: false });
        ge.respawnT = -2;
        ge.detect = 24;
        ge.shrineId = def.id;
        s.guardians.push(ge);
      }
    } else if (def.trial === 'orbs') {
      const orbAngles = [0.4, 2.5, 4.6];
      for (const a of orbAngles) {
        const ox = spot.x + Math.cos(a) * 21, oz = spot.z + Math.sin(a) * 21;
        const oy = Math.max(terrainHeight(ox, oz), WATER_LEVEL) + 2.6;
        const mesh = makeResonanceOrb();
        mesh.position.set(ox, oy, oz);
        G.scene.add(mesh);
        s.orbs.push({ mesh, pos: new THREE.Vector3(ox, oy, oz), baseY: oy, taken: false });
      }
    }
    shrines.push(s);
  }

  // 开局引导路线：在出生点 (-165, 145) 到晨风圣殿 (-124, 160) 中途放 2 只 Lv.1 低压史莱姆练手
  const g1 = findLandSpot(-146, 152, WATER_LEVEL + 1.5, 0.8);
  const g2 = findLandSpot(-140, 156, WATER_LEVEL + 1.5, 0.8);
  spawnEnemy(G, 'slime', g1.x, g1.z, { level: 1 });
  spawnEnemy(G, 'slime', g2.x, g2.z, { level: 1 });

  /* 中央灯塔 */
  const peakY = terrainHeight(0, 0);
  const { group: bGroup, parts: bParts } = buildBeacon();
  bGroup.position.set(0, peakY - 0.3, 0);
  G.scene.add(bGroup);
  const beaconBeam = new THREE.Mesh(
    new THREE.CylinderGeometry(1.4, 2.6, 160, 10, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0xffc94d, transparent: true, opacity: 0.28,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    })
  );
  beaconBeam.position.set(0, peakY + 80, 0);
  beaconBeam.visible = false;
  G.scene.add(beaconBeam);
  G.colliders.push({ x: 0, z: 0, r: 2.9 });

  /* 固定种子世界光灵（id: 0..69，存档记录已拾取 ID，彻底防止读档重刷！） */
  const motes = [];
  const moteRng = seeded(20250401);
  let guard = 0;
  while (motes.length < 70 && guard++ < 14000) {
    const x = (moteRng() - 0.5) * (WORLD_SIZE - 90);
    const z = (moteRng() - 0.5) * (WORLD_SIZE - 90);
    const h = terrainHeight(x, z);
    if (h < WATER_LEVEL + 1 || terrainSlope(x, z) > 0.9) continue;
    const { group } = buildMote();
    group.position.set(x, h + 1.3, z);
    G.scene.add(group);
    motes.push({ id: motes.length, group, base: h + 1.3, phase: moteRng() * 6, taken: false });
  }

  G.quest = {
    shrines, motes, beaconBeam,
    beacon: {
      group: bGroup, crystal: bParts.crystal,
      ready: false, lit: false, channeling: 0,
      bossSpawned: false, bossDefeated: false, finalBoss: null,
      pos: new THREE.Vector3(0, peakY, 0),
    },
    moteCount: 0, score: 0, playtime: 0, kills: 0, bossKills: 0,
    channelTarget: null,
    beaconChanneling: false,
    victory: false,
    currentBiomeId: null,
    compass: null,
    lastSaveTime: 0,
    lastSaveStr: '',
  };

  G.quest.mapExpanded = false;
  G.quest.mapZoom = 1;
  G.quest.onEnemyKilled = (e) => onEnemyKilled(G, e);
  buildMinimap(G);
}

/* ---------- 小地图（按六大群系着色） ---------- */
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
      const b = getBiomeAt(x, z);
      let r, g, bl;
      if (h < WATER_LEVEL) { r = 56; g = 136; bl = 186; }
      else if (h < 18) { [r, g, bl] = b.mapLow; }
      else if (h < 36) { [r, g, bl] = b.mapMid; }
      else if (h < 52) { r = b.id === 'frost' ? 210 : 126; g = b.id === 'frost' ? 226 : 126; bl = b.id === 'frost' ? 238 : 136; }
      else { r = 232; g = 236; bl = 242; }
      const k = (j * size + i) * 4;
      img.data[k] = r; img.data[k + 1] = g; img.data[k + 2] = bl; img.data[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  G.quest.minimapBase = cv;
  G.quest.minimapSize = size;
}

export function toggleMapExpand(G, forceState = null) {
  const q = G.quest;
  if (!q) return;
  const next = forceState === null ? !q.mapExpanded : !!forceState;
  if (next === q.mapExpanded) return;
  q.mapExpanded = next;
  const panel = document.getElementById('mapPanel');
  const cv = G.hud.minimap;
  if (!panel || !cv) return;
  panel.classList.toggle('expanded', q.mapExpanded);
  const sz = q.mapExpanded ? Math.min(420, Math.max(260, Math.min(innerWidth - 52, innerHeight - 150))) : 176;
  cv.width = sz; cv.height = sz;
  cv.style.width = `${sz}px`; cv.style.height = `${sz}px`;
  const btn = document.getElementById('btnMapExpand');
  if (btn) btn.textContent = q.mapExpanded ? 'M 收起' : 'M 放大';
}

export function handleMinimapClick(G, clientX, clientY) {
  const q = G.quest;
  if (G.player?.dead) return;
  if (!q.mapExpanded) { toggleMapExpand(G); return; }
  const hud = G.hud.minimap;
  if (!hud) return;
  const rect = hud.getBoundingClientRect();
  const mx = ((clientX - rect.left) / rect.width) * hud.width;
  const my = ((clientY - rect.top) / rect.height) * hud.height;
  const S = hud.width, z = q.mapZoom || 1;
  const P = G.player.group.position;
  const half = 0.5 / z;
  const cx = Math.min(1 - half, Math.max(half, P.x / WORLD_SIZE + 0.5));
  const cy = Math.min(1 - half, Math.max(half, P.z / WORLD_SIZE + 0.5));
  const x0 = cx - half, y0 = cy - half;
  const toMap = (wx, wz) => [
    ((wx / WORLD_SIZE + 0.5) - x0) * z * S,
    ((wz / WORLD_SIZE + 0.5) - y0) * z * S,
  ];

  // 点击圣殿：已唤醒直接传送
  for (const s of q.shrines) {
    const [sx, sy] = toMap(s.pos.x, s.pos.z);
    if (Math.hypot(mx - sx, my - sy) < 22) {
      if (!s.activated) {
        G.hud.toast(`「${s.name}」尚未唤醒，解除封印并按 E 唤醒后即可快速传送`, 2400);
        return;
      }
      teleportTo(G, s.pos.x + 5, s.pos.z + 5, `✦ 御风传送至「${s.name}」`);
      return;
    }
  }
  // 点击篝火营地：一键传送补给
  if (G.worldEvents?.camps) {
    for (const c of G.worldEvents.camps) {
      const [cx2, cy2] = toMap(c.x, c.z);
      if (Math.hypot(mx - cx2, my - cy2) < 20) {
        teleportTo(G, c.x + 3.5, c.z + 3.5, `🔥 御风传送至「${c.name}」`);
        return;
      }
    }
  }
  toggleMapExpand(G, false);
}

function teleportTo(G, tx, tz, msg) {
  const P = G.player.group.position;
  const rp = findLandSpot(tx, tz);
  const ry = terrainHeight(rp.x, rp.z) + 0.25;
  fxTeleport(G, P.clone());
  P.set(rp.x, ry, rp.z);
  G.player.vel.set(0, 0, 0);
  G.player.slamming = false;
  G.player.dashT = 0;
  G.player.spinT = 0;
  G.player.onGround = false;
  G.quest.channelTarget = null;
  G.quest.beaconChanneling = false;
  G.hud.setChannel(null);
  fxTeleport(G, P.clone());
  toggleMapExpand(G, false);
  G.sfx && G.sfx('activate');
  G.hud.toast(msg, 2600);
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

/* 大地图智能标签防重叠摆放 */
function drawSmartLabel(ctx, text, x, y, color, font, placed, S) {
  ctx.font = font;
  const w = ctx.measureText(text).width + 8;
  const h = 15;
  const candidates = [
    [0, -11], [0, 17], [w * 0.55, -2], [-w * 0.55, -2], [0, -25], [0, 30],
  ];
  let bestX = x, bestY = y - 11;
  for (const [ox, oy] of candidates) {
    const cx = Math.max(w / 2 + 4, Math.min(S - w / 2 - 4, x + ox));
    const cy = Math.max(h + 2, Math.min(S - 4, y + oy));
    const box = { x1: cx - w / 2, y1: cy - h + 3, x2: cx + w / 2, y2: cy + 3 };
    const hit = placed.some((b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2));
    if (!hit) { bestX = cx; bestY = cy; placed.push(box); break; }
  }
  ctx.fillStyle = 'rgba(6, 12, 22, 0.72)';
  ctx.fillRect(bestX - w / 2, bestY - h + 3, w, h);
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.fillText(text, bestX, bestY);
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
  const k = q.mapExpanded ? 1.3 : 1;
  const labels = [];

  // 上升气流风场
  if (G.world?.updrafts) {
    for (const u of G.world.updrafts) {
      const [x, y] = toMap(u.x, u.z);
      if (x < -8 || x > S + 8 || y < -8 || y > S + 8) continue;
      ctx.beginPath();
      ctx.arc(x, y, 2.3 * k, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(126, 249, 255, 0.72)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
  }

  // 篝火营地 / 滑翔赛道 / 战斗挑战碑
  if (G.worldEvents) {
    for (const c of G.worldEvents.camps) {
      const [x, y] = toMap(c.x, c.z);
      if (x < -12 || x > S + 12 || y < -12 || y > S + 12) continue;
      ctx.beginPath();
      ctx.arc(x, y, 4.2 * k, 0, Math.PI * 2);
      ctx.fillStyle = '#ff922b';
      ctx.fill();
      ctx.strokeStyle = '#fff3bf';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      if (q.mapExpanded) labels.push({ prio: 3, text: `🔥${c.name}`, x, y, color: '#ffd8a8', font: 'bold 10.5px sans-serif' });
    }
    for (const c of G.worldEvents.courses) {
      const [x, y] = toMap(c.x, c.z);
      if (x < -10 || x > S + 10 || y < -10 || y > S + 10) continue;
      ctx.beginPath();
      ctx.arc(x, y, 3.5 * k, 0, Math.PI * 2);
      ctx.strokeStyle = c.completed ? '#ffd166' : '#5ef2a8';
      ctx.lineWidth = 2;
      ctx.stroke();
      if (q.mapExpanded) labels.push({ prio: 4, text: `🕊${c.name}${c.completed ? '✓' : ''}`, x, y, color: c.completed ? '#ffe9b0' : '#8affc1', font: '10px sans-serif' });
    }
    for (const ob of G.worldEvents.obelisks) {
      const [x, y] = toMap(ob.x, ob.z);
      if (x < -10 || x > S + 10 || y < -10 || y > S + 10) continue;
      const r = 4.0 * k;
      ctx.beginPath();
      ctx.moveTo(x, y - r); ctx.lineTo(x + r, y + r * 0.8); ctx.lineTo(x - r, y + r * 0.8);
      ctx.closePath();
      ctx.fillStyle = ob.completed ? '#ffd166' : '#f43f5e';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      if (q.mapExpanded) labels.push({ prio: 4, text: `⚔${ob.name}${ob.completed ? '✓' : ''}`, x, y, color: ob.completed ? '#ffe9b0' : '#fda4af', font: '10px sans-serif' });
    }
  }

  // 圣殿
  for (const s of q.shrines) {
    const [x, y] = toMap(s.pos.x, s.pos.z);
    if (x < -12 || x > S + 12 || y < -12 || y > S + 12) continue;
    if (s.activated && q.mapExpanded) {
      ctx.beginPath();
      ctx.arc(x, y, 8.0, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 209, 102, 0.72)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x, y, 3.8 * k, 0, Math.PI * 2);
    ctx.fillStyle = s.activated ? '#ffd166' : (s.sealed ? '#fb7185' : '#e8f6ff');
    ctx.fill();
    ctx.strokeStyle = 'rgba(10,20,30,0.85)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    if (q.mapExpanded) {
      labels.push({
        prio: 2,
        text: s.activated ? `${s.name}[传送]` : (s.sealed ? `🔒${s.name}` : s.name),
        x, y, color: s.activated ? '#ffe9a8' : '#e8f6ff', font: 'bold 10.5px sans-serif',
      });
    }
  }

  // 宝箱
  if (G.rpg) {
    const maxD = q.mapExpanded ? 320 : 160;
    for (const c of G.rpg.chests) {
      if (c.opened || Math.hypot(c.x - P.x, c.z - P.z) > maxD) continue;
      const [x, y] = toMap(c.x, c.z);
      if (x < -8 || x > S + 8 || y < -8 || y > S + 8) continue;
      const r = 2.4 * k;
      ctx.fillStyle = c.rare ? '#c08aff' : '#ffd166';
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
      ctx.strokeStyle = 'rgba(10,20,30,0.85)';
      ctx.strokeRect(x - r, y - r, r * 2, r * 2);
    }
  }

  // 世界首领
  const tt = performance.now() * 0.001;
  if (G.enemies) {
    const pulse = 0.5 + 0.5 * Math.sin(tt * 5);
    for (const e of G.enemies) {
      if (!e.boss || !e.group.visible || e.deadT >= 0) continue;
      const [x, y] = toMap(e.group.position.x, e.group.position.z);
      if (x < -16 || x > S + 16 || y < -16 || y > S + 16) continue;
      const r = 6.4 * k;
      ctx.beginPath();
      ctx.arc(x, y, r * (1.35 + pulse * 0.45), 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 45, 85, ${0.22 + pulse * 0.2})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(255, 90, 120, ${0.55 + pulse * 0.4})`;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y);
      ctx.closePath();
      ctx.fillStyle = '#ff1e42';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
      if (q.mapExpanded && e.name) {
        labels.push({ prio: 1, text: `☠${e.name}`, x, y: y - 4, color: '#ff9eb5', font: 'bold 11px sans-serif' });
      }
    }
  }

  // 灯塔
  {
    const [x, y] = toMap(0, 0);
    if (x >= -10 && x <= S + 10 && y >= -10 && y <= S + 10) {
      ctx.beginPath();
      ctx.arc(x, y, 4.4 * k, 0, Math.PI * 2);
      ctx.fillStyle = q.beacon.ready ? '#ffb23e' : '#9aa0ad';
      ctx.fill();
      ctx.strokeStyle = 'rgba(10,20,30,0.85)';
      ctx.stroke();
      if (q.mapExpanded) labels.push({ prio: 2, text: '☀中央灯塔', x, y, color: '#ffe98a', font: 'bold 10.5px sans-serif' });
    }
  }

  // 玩家朝向与视野扇形
  const [px, py] = toMap(P.x, P.z);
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
  ctx.save();
  ctx.translate(px, py);
  ctx.beginPath();
  ctx.arc(0, 0, 9.2 * k, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 50, 75, 0.22)';
  ctx.fill();
  ctx.rotate(Math.PI - G.player.yaw);
  ctx.beginPath();
  ctx.moveTo(0, -8.2 * k);
  ctx.lineTo(5.6 * k, 5.4 * k);
  ctx.lineTo(0, 2.6 * k);
  ctx.lineTo(-5.6 * k, 5.4 * k);
  ctx.closePath();
  ctx.fillStyle = '#ff2a4b';
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // 最后按优先级绘制智能防重叠文字标签
  if (q.mapExpanded && labels.length) {
    labels.sort((a, b) => a.prio - b.prio);
    const placed = [];
    for (const lb of labels) drawSmartLabel(ctx, lb.text, lb.x, lb.y, lb.color, lb.font, placed, S);
  }
}

/* ---------- 圣殿解封辅助 ---------- */
function unsealShrine(G, s) {
  if (!s.sealed) return;
  s.sealed = false;
  if (s.sealMesh) s.sealMesh.visible = false;
  if (s.crystal) {
    s.crystal.material.color.setHex(0x67e8f9);
    s.crystal.material.emissive.setHex(0x22d3ee);
    s.crystal.material.emissiveIntensity = 1.1;
  }
  ring(G, s.pos, { color: 0x7ef9ff, r0: 1.0, r1: 9.5, life: 0.7, y: 0.4, opacity: 0.95 });
  sparks(G, s.pos.clone().setY(s.pos.y + 2.2), { color: 0x7ef9ff, n: 26, speed: 9, up: 7 });
  G.sfx && G.sfx('activate');
  G.hud && G.hud.toast(`✦ 「${s.name}」封印已解除！靠近按 E 唤醒圣殿`, 3600);
}

/* ---------- 每帧更新 ---------- */
export function updateQuests(G, dt) {
  const q = G.quest;
  const P = G.player;
  const ppos = P.group.position;
  q.playtime += dt;
  const tt = performance.now() * 0.001;

  /* 圣殿水晶动画、封印试炼、共鸣风珠与交互 */
  let nearest = null, nearestD = 5.4;
  for (const s of q.shrines) {
    if (s.crystal) {
      s.crystal.rotation.y += dt * (s.activated ? 1.6 : 0.6);
      s.crystal.position.y = 3.15 + Math.sin(tt * 1.4 + s.pos.x) * 0.18;
      if (s.activated) s.crystal.material.emissiveIntensity = 1.8 + Math.sin(tt * 3) * 0.5;
    }
    if (s.sealMesh && s.sealMesh.visible) {
      s.sealMesh.rotation.y += dt * 0.85;
    }
    // 镜湖圣殿：3 枚共鸣风珠收集
    if (!s.activated && s.sealed && s.trial === 'orbs') {
      let takenCount = 0;
      for (const orb of s.orbs) {
        if (orb.taken) { takenCount++; continue; }
        orb.mesh.position.y = orb.baseY + Math.sin(tt * 2.5 + orb.pos.x) * 0.35;
        orb.mesh.rotation.y += dt * 2.4;
        if (Math.hypot(ppos.x - orb.pos.x, ppos.z - orb.pos.z) < 2.4 && Math.abs(ppos.y + 1.0 - orb.mesh.position.y) < 3.2) {
          orb.taken = true;
          orb.mesh.visible = false;
          takenCount++;
          ring(G, orb.mesh.position, { color: 0x7ef9ff, r0: 0.4, r1: 4.5, life: 0.45, y: 0 });
          G.sfx && G.sfx('collect');
          G.hud.toast(`✦ 镜湖共鸣风珠 ${takenCount} / ${s.orbs.length}`, 2200);
        }
      }
      if (takenCount >= s.orbs.length) unsealShrine(G, s);
    }
    // 守卫 / 伏击型圣殿：靠近 22m 触发警觉，全部击败才解封！
    if (!s.activated && s.sealed && (s.trial === 'guardian' || s.trial === 'ambush')) {
      const alive = s.guardians.filter((g) => g.group.visible && g.deadT < 0 && g.hp > 0);
      if (alive.length === 0) {
        unsealShrine(G, s);
      } else if (!s.trialStarted && ppos.distanceTo(s.pos) < 23) {
        s.trialStarted = true;
        for (const g of alive) { g.aggro = true; g.detect = 55; g.state = 'chase'; }
        G.hud.toast(`🔒 「${s.name}」被封印！击败周围守卫（剩 ${alive.length}）以解除封印！`, 3800);
        G.sfx && G.sfx('bossRoar');
      }
    }

    if (!s.activated) {
      const d = ppos.distanceTo(s.pos);
      if (d < nearestD) { nearest = s; nearestD = d; }
    }
  }

  /* 圣殿引导通道（封印未解前严禁唤醒！） */
  let promptText = null;
  if (q.channelTarget) {
    const s = q.channelTarget;
    if (ppos.distanceTo(s.pos) > 6.5 || P.dead || s.sealed) {
      q.channelTarget = null;
      G.hud.setChannel(null);
    } else {
      s.channeling += dt;
      G.hud.setChannel(Math.min(1, s.channeling / 1.4));
      if (s.channeling >= 1.4) activateShrine(G, s);
    }
  } else if (nearest) {
    if (nearest.sealed) {
      if (nearest.trial === 'orbs') {
        const got = nearest.orbs.filter((o) => o.taken).length;
        promptText = `🔒 封印中：收集周围 3 枚蓝色风珠（${got}/${nearest.orbs.length}）`;
      } else {
        const left = nearest.guardians.filter((g) => g.group.visible && g.deadT < 0 && g.hp > 0).length;
        promptText = `🔒 封印中：请先击败圣殿守卫（剩余 ${left}）`;
      }
      if (G.input.usePressed) {
        G.hud.toast(promptText, 2400);
        // 立刻激怒守卫方便开战
        for (const g of nearest.guardians) {
          if (g.group.visible && g.deadT < 0) { g.aggro = true; g.detect = 60; g.state = 'chase'; }
        }
      }
    } else {
      promptText = `按 E 唤醒 ${nearest.name}`;
      if (G.input.usePressed) {
        q.channelTarget = nearest;
        nearest.channeling = 0;
        G.sfx && G.sfx('channel');
      }
    }
  }

  /* 终局中央灯塔：五殿齐醒 → 登顶迎战最终守卫 → 击败后按 E 亲手点亮！ */
  const activated = q.shrines.filter((s) => s.activated).length;
  const B = q.beacon;
  if (!B.ready && activated === q.shrines.length) {
    B.ready = true;
    q.beaconBeam.visible = true;
    if (B.crystal) B.crystal.material.emissiveIntensity = 1.6;
    G.hud.toast('✦ 五殿已醒！登上世界中央主峰，击败天穹仲裁者并按 E 亲手点亮灯塔！', 5600);
    G.sfx && G.sfx('beacon');
    saveGame(G, true);
  }
  if (B.crystal) B.crystal.rotation.y += dt * (B.lit ? 3.0 : (B.ready ? 1.5 : 0.4));

  if (B.ready && !q.victory) {
    const dPeak = ppos.distanceTo(B.pos);
    // 登顶触发最终守卫战
    if (!B.bossSpawned && !B.bossDefeated && dPeak < 24) {
      B.bossSpawned = true;
      const spot = findLandSpot(8, 8, WATER_LEVEL + 1, 1.0);
      const fb = spawnEnemy(G, 'boss', spot.x, spot.z, { variant: 'shadow', name: '天穹仲裁者', level: 14, aggro: true });
      fb.isFinalBoss = true;
      B.finalBoss = fb;
      ring(G, fb.group.position, { color: 0xffd166, r0: 1.5, r1: 14, life: 0.85, y: 0.3 });
      pillar(G, fb.group.position, { color: 0xc084fc, radius: 2.5, height: 30, life: 0.9, opacity: 0.8 });
      G.hud.toast('⚡ 天穹仲裁者降临主峰！击败它以解除灯塔最终封印！', 4800);
      G.sfx && G.sfx('bossRoar');
    }
    if (B.bossSpawned && !B.bossDefeated && B.finalBoss && (!B.finalBoss.group.visible || B.finalBoss.deadT >= 0 || B.finalBoss.hp <= 0)) {
      B.bossDefeated = true;
      G.hud.toast('✦ 天穹仲裁者已败！靠近灯塔按 E 亲手点亮风之谷灯塔！', 4800);
      G.sfx && G.sfx('activate');
      saveGame(G, true);
    }

    if (q.beaconChanneling) {
      if (dPeak > 7.5 || P.dead) {
        q.beaconChanneling = false;
        G.hud.setChannel(null);
      } else {
        B.channeling += dt;
        G.hud.setChannel(Math.min(1, B.channeling / 1.8));
        if (B.channeling >= 1.8) {
          q.beaconChanneling = false;
          B.lit = true;
          q.victory = true;
          G.hud.setChannel(null);
          if (B.crystal) B.crystal.material.emissiveIntensity = 3.2;
          pillar(G, B.pos, { color: 0xffd166, radius: 4.5, height: 120, life: 2.0, opacity: 0.9 });
          sparks(G, B.pos.clone().setY(B.pos.y + 4), { color: 0xffe98a, n: 60, speed: 16, up: 18, life: 1.5 });
          G.setState('victory');
        }
      }
    } else if (dPeak < 6.8) {
      if (!B.bossDefeated) {
        promptText = '🔒 请先击败主峰「天穹仲裁者」以解除灯塔封印';
      } else {
        promptText = '按 E 亲手点亮中央灯塔！';
        if (G.input.usePressed) {
          q.beaconChanneling = true;
          B.channeling = 0;
          G.sfx && G.sfx('channel');
        }
      }
    }
  }
  G.hud.setPrompt(!q.channelTarget && !q.beaconChanneling ? promptText : null);

  /* 群系探索提示 */
  const biome = getBiomeAt(ppos.x, ppos.z);
  recordBiome(G, biome.id);
  if (biome.id !== q.currentBiomeId) {
    const first = q.currentBiomeId == null;
    q.currentBiomeId = biome.id;
    q.currentBiome = biome;
    if (!first && G.hud?.showBiomeBanner) {
      G.hud.showBiomeBanner(biome);
      G.sfx && G.sfx('biome');
    }
  }

  /* 光灵拾取 */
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
      addUlt(G, 6);
      P.hp = Math.min(P.maxHp, P.hp + 6);
      G.hud.floatText(m.group.position, '+1 ✦', '#ffe98a');
      G.sfx && G.sfx('collect');
    }
  }

  /* 目标罗盘与屏幕 3D 指向标坐标 */
  {
    let target = null, bestD = Infinity;
    for (const s of q.shrines) {
      if (s.activated) continue;
      const d = Math.hypot(s.pos.x - ppos.x, s.pos.z - ppos.z);
      if (d < bestD) { bestD = d; target = { name: s.name, x: s.pos.x, y: s.pos.y + 4.5, z: s.pos.z, dist: d, sealed: s.sealed }; }
    }
    if (!target) {
      const d = Math.hypot(ppos.x, ppos.z);
      target = { name: B.bossDefeated ? '点亮中央灯塔' : '主峰·天穹仲裁者', x: 0, y: B.pos.y + 12, z: 0, dist: d, sealed: !B.bossDefeated };
    }
    const worldAng = Math.atan2(target.x - ppos.x, target.z - ppos.z);
    const camFwdAng = Math.atan2(-Math.sin(G.camera3.yaw), -Math.cos(G.camera3.yaw));
    target.relAngle = camFwdAng - worldAng;
    q.compass = target;
  }

  /* 任务文案 */
  let questMsg = `唤醒圣殿 ${activated} / ${q.shrines.length}`;
  if (B.ready && !q.victory) {
    questMsg = B.bossDefeated ? '按 E 亲手点亮中央灯塔！' : '登上中央主峰，击败天穹仲裁者！';
  }
  G.hud.setQuest(questMsg, q.moteCount, q.score);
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
  const rp = findLandSpot(s.pos.x + 5, s.pos.z + 5);
  G.player.respawnPoint = { x: rp.x, z: rp.z };
  q.score += 300;
  addUlt(G, 25);
  G.hud.toast(`${s.name} 已唤醒（大地图可点击传送）· ${s.lore}`, 5600);
  G.sfx && G.sfx('activate');
  saveGame(G, true);
}

export function onEnemyKilled(G, e) {
  const q = G.quest;
  q.kills++;
  q.score += e.score;
  recordKillCodex(G, e);
  onEventEnemyKilled(G, e);
  if (G.rpg) {
    const xpMul = hasRelic(G, 'goldcompass') ? 1.3 : 1;
    gainXp(G, Math.round((e.xp || 10) * xpMul), e.group.position.clone().setY(e.group.position.y + 2.4));
    if (e.boss && !e.isFinalBoss) {
      q.bossKills = (q.bossKills || 0) + 1;
      q.moteCount += 12;
      spawnDropChest(G, e.group.position);
      grantRandomRelic(G, `击败首领「${e.name}」`);
      G.hud.toast(`☠ 首领「${e.name}」已被击败！获得光灵 ×12、遗物与稀有宝箱！`, 4800);
      G.sfx && G.sfx('beacon');
      saveGame(G, true);
    } else if (e.elite) {
      spawnDropChest(G, e.group.position);
      G.hud.toast('精英怪掉落了一个稀有宝箱！', 2600);
    }
  }
  // 掉落光灵（id: -1 临时掉落，不占世界固定光灵 ID）
  const compass = hasRelic(G, 'goldcompass');
  if (Math.random() < (compass ? 0.95 : 0.65)) {
    const count = (compass && Math.random() < 0.3) ? 2 : 1;
    for (let k = 0; k < count; k++) {
      const { group } = buildMote();
      const p = e.group.position;
      const ox = k ? 0.9 : 0, oz = k ? -0.7 : 0;
      group.position.set(p.x + ox, terrainHeight(p.x + ox, p.z + oz) + 1.3, p.z + oz);
      G.scene.add(group);
      q.motes.push({ id: -1, group, base: group.position.y, phase: Math.random() * 6, taken: false });
    }
  }
}

/* ---------- 可靠存档（含固定光灵去重、自动保存节流、最近保存时间） ---------- */
function formatTimeNow() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function saveGame(G, isAuto = false) {
  const q = G.quest;
  if (!q || G.state === 'loading' || G.state === 'title' || G.state === 'victory') return false;
  const now = performance.now();
  if (isAuto && now - (q.lastSaveTime || 0) < 1200) return false;
  q.lastSaveTime = now;
  const savedAt = formatTimeNow();
  q.lastSaveStr = savedAt;

  const defeatedBosses = (G.enemies || [])
    .filter((e) => e.boss && !e.isFinalBoss && (!e.group.visible || e.deadT >= 0 || e.hp <= 0))
    .map((e) => e.variant);
  const takenMotes = q.motes.filter((m) => m.id >= 0 && m.taken).map((m) => m.id);
  const data = {
    v: 3,
    savedAt,
    shrines: q.shrines.filter((s) => s.activated).map((s) => s.id),
    unsealedShrines: q.shrines.filter((s) => !s.sealed && !s.activated).map((s) => s.id),
    takenMotes,
    motes: q.moteCount, score: q.score, kills: q.kills, bossKills: q.bossKills || 0,
    defeatedBosses,
    playtime: Math.floor(q.playtime),
    hp: Math.round(G.player.hp),
    pos: { x: G.player.group.position.x, z: G.player.group.position.z },
    beaconReady: q.beacon.ready,
    beaconBossDefeated: q.beacon.bossDefeated,
    rpg: G.rpg ? serializeRpg(G) : null,
    events: serializeEvents(G),
  };
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(data)); } catch { return false; }
  const badge = document.getElementById('saveTimeLbl');
  if (badge) badge.textContent = `已保存 ${savedAt}`;
  return true;
}

export function getSaveSummary() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (!d) return null;
    return {
      level: d.rpg?.level || 1,
      shrines: Array.isArray(d.shrines) ? d.shrines.length : 0,
      motes: d.motes || 0,
      savedAt: d.savedAt || '未知时间',
    };
  } catch { return null; }
}

export function loadGame(G) {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.shrines)) return false;
    const q = G.quest;
    if (G.rpg && data.rpg) restoreRpg(G, data.rpg);
    if (data.events) restoreEvents(G, data.events);

    // 恢复已拾取世界光灵（杜绝读档重刷！）
    if (Array.isArray(data.takenMotes)) {
      const takenSet = new Set(data.takenMotes);
      for (const m of q.motes) {
        if (m.id >= 0 && takenSet.has(m.id)) { m.taken = true; m.group.visible = false; }
      }
    }

    for (const s of q.shrines) {
      const isAct = data.shrines.includes(s.id);
      const isUnsealed = isAct || (Array.isArray(data.unsealedShrines) && data.unsealedShrines.includes(s.id));
      if (isUnsealed) {
        s.sealed = false;
        if (s.sealMesh) s.sealMesh.visible = false;
        for (const g of s.guardians) { g.hp = 0; g.deadT = -1; g.respawnT = -2; g.group.visible = false; g.bar.group.visible = false; }
        for (const o of s.orbs) { o.taken = true; o.mesh.visible = false; }
      }
      if (isAct) {
        s.activated = true;
        s.beam.visible = true;
        if (s.crystal) {
          s.crystal.material.color.setHex(0xffe9a8);
          s.crystal.material.emissive.setHex(0xffb23e);
          s.crystal.material.emissiveIntensity = 2.2;
        }
        const rp = findLandSpot(s.pos.x + 5, s.pos.z + 5);
        G.player.respawnPoint = { x: rp.x, z: rp.z };
      }
    }
    if (Array.isArray(data.defeatedBosses) && G.enemies) {
      for (const e of G.enemies) {
        if (e.boss && data.defeatedBosses.includes(e.variant)) {
          e.hp = 0; e.deadT = -1; e.respawnT = -2; e.group.visible = false; e.bar.group.visible = false;
        }
      }
    }
    q.moteCount = data.motes || 0;
    q.score = data.score || 0;
    q.kills = data.kills || 0;
    q.bossKills = data.bossKills || (Array.isArray(data.defeatedBosses) ? data.defeatedBosses.length : 0);
    q.playtime = data.playtime || 0;
    q.lastSaveStr = data.savedAt || '';
    const badge = document.getElementById('saveTimeLbl');
    if (badge && q.lastSaveStr) badge.textContent = `已保存 ${q.lastSaveStr}`;

    if (data.hp) G.player.hp = Math.min(G.player.maxHp, data.hp);
    if (data.beaconReady || data.beacon) {
      q.beacon.ready = true;
      q.beacon.bossDefeated = !!data.beaconBossDefeated;
      q.beaconBeam.visible = true;
      if (q.beacon.crystal) q.beacon.crystal.material.emissiveIntensity = 1.6;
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
