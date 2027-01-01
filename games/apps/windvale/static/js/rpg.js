/* 云野纪 · WINDVALE — RPG 成长模块
 * 等级/经验、武器（6 阶，随等级与宝箱解锁）、宝箱（世界固定 + 精英掉落）。
 */
import * as THREE from 'three';
import { terrainHeight, terrainSlope, WATER_LEVEL, WORLD_SIZE } from './world.js';
import { mat } from './assets.js';
import { swapHeroModel, triggerIntroSkill } from './player.js';
import { ring, pillar, sparks, hitstop, fxHeal } from './vfx.js';

export const MAX_LEVEL = 20;
export const xpNeed = (lv) => Math.round(45 * Math.pow(lv, 1.55));
const hpFor = (lv) => 100 + (lv - 1) * 14;
const atkFor = (lv) => 1 + (lv - 1) * 0.11;

/* 武器稀有度颜色（6 阶） */
export const WEAPON_RARITY_COLORS = ['#e2e8f0', '#7dd3fc', '#fb923c', '#67e8f9', '#fde047', '#e879f9'];

/* 风灵祝福（消耗光灵升级，永久强化角色） */
export const TALENTS = [
  { id: 'atk',     name: '锋芒觉醒', icon: '⚔', max: 5, desc: '全伤害 +10% / 级' },
  { id: 'haste',   name: '风行迅捷', icon: '⏱', max: 5, desc: '技能冷却 -8% / 级' },
  { id: 'hp',      name: '生命滋养', icon: '❤', max: 5, desc: '生命上限 +22、回复 +15% / 级' },
  { id: 'crit',    name: '鹰眼致命', icon: '✦', max: 5, desc: '暴击率 +6%、暴击伤害 +15% / 级' },
  { id: 'agility', name: '御风之翼', icon: '🕊', max: 5, desc: '移速 +6%、冲刺滑翔体力消耗 -12% / 级' },
  { id: 'ult',     name: '奥义共鸣', icon: '⚡', max: 5, desc: '奥义充能效率 +22% / 级' },
];
export const talentCost = (lv) => 4 + lv * 4;

/* 遗物 / 符文词条系统（10 件特色遗物，最多同时装备 3 件） */
export const MAX_EQUIP_RELICS = 3;
export const RELICS = [
  { id: 'thunder',      name: '雷霆印记', icon: '⚡', rarity: '史诗', color: '#7ef9ff', desc: '暴击时触发连锁闪电，弹射周围最多 3 名敌人造成 65% 雷伤并削减韧性' },
  { id: 'frostcore',    name: '极寒星核', icon: '❄', rarity: '稀有', color: '#67e8f9', desc: '普攻与箭矢命中附带 2.2 秒寒霜减速，可轻松触发碎冰 +45% 爆发' },
  { id: 'bloodfang',    name: '嗜血獠牙', icon: '🩸', rarity: '史诗', color: '#fb7185', desc: '击败敌人立即回复 12% 最大生命，并重置 K 位移技能冷却' },
  { id: 'windplume',    name: '御风之羽', icon: '🪶', rarity: '稀有', color: '#5ef2a8', desc: '滑翔与骑乘期间每秒恢复 4% 生命与 4% 奥义能量，滑翔耐力消耗 -40%' },
  { id: 'gravity',      name: '引力星核', icon: '🌀', rarity: '史诗', color: '#c084fc', desc: '释放 Q 或 T 技能时产生引力脉冲，吸附周围 9m 内敌人' },
  { id: 'breaker',      name: '碎盾战锤', icon: '🔨', rarity: '史诗', color: '#fbbf24', desc: '对精英/首领韧性条削减 +55%，破防眩晕期间对其伤害再 +25%' },
  { id: 'arcanespring', name: '奥术涌泉', icon: '🔮', rarity: '稀有', color: '#a78bfa', desc: '全技能冷却缩减 18%，切职业入场连携技冷却缩短 2 秒' },
  { id: 'goldcompass',  name: '黄金罗盘', icon: '🧭', rarity: '稀有', color: '#fde047', desc: '击杀经验 +30%，光灵掉落率提升至 95% 且有 30% 概率双倍掉落' },
  { id: 'phoenix',      name: '不死鸟羽', icon: '🔥', rarity: '传说', color: '#fb923c', desc: '致命伤免疫一次并回复 45% 生命 + 震退周围敌人（90 秒冷却）' },
  { id: 'vanguard',     name: '先锋徽章', icon: '⚔', rarity: '传说', color: '#f472b6', desc: '触发切职业入场连携技后，获得 5 秒攻击 +25%、暴击率 +20% 增幅' },
];

/* 怪物图鉴目录（5 普通 + 3 首领） */
export const CODEX_MONSTERS = [
  { id: 'slime',   name: '原野史莱姆', icon: '🟢', tag: '普通', tip: '蓄力压扁后会发动抛物线酸液跳砸，注意离开绿圈落点。' },
  { id: 'wolf',    name: '风影狼',     icon: '🐺', tag: '普通', tip: '低伏闪红后高速直线扑咬，利用侧向冲刺或剑士 K 完美闪避反击。' },
  { id: 'bat',     name: '暗影蝠',     icon: '🦇', tag: '飞行', tip: '高空悬浮齐射暗影弹；游侠弓箭对飞行单位造成 +35% 破空伤害！' },
  { id: 'mage',    name: '焰灵法师',   icon: '🔥', tag: '远程', tip: '会在脚下生成延迟喷发的烈焰火柱，保持移动并用瞬移/突进近身压制。' },
  { id: 'golem',   name: '晶石魔像',   icon: '🗿', tag: '重甲', tip: '双臂举高蓄力发动地震重砸，可起跳躲避地面冲击波，集中削韧破防。' },
  { id: 'frost',   name: '霜潮巨兽',   icon: '❄', tag: '首领 Lv.8',  tip: '镇守霜脊雪域。半血狂暴释放寒冰天罚柱与 12 发环状冰弹，优先破防输出！' },
  { id: 'shadow',  name: '暗影领主',   icon: '🌑', tag: '首领 Lv.12', tip: '镇守绯枫幽林深处。高机动震地与暗影连环柱，善用切职业连携打断节奏。' },
  { id: 'inferno', name: '炎魔暴君',   icon: '🌋', tag: '首领 Lv.16', tip: '镇守赤岩烬土。狂暴阶段火焰震地范围达 12 米，破防期爆发 1.6× 伤害。' },
];

/* 探索度里程碑奖励 */
export const EXPLORATION_MILESTONES = [
  { pct: 25,  title: '风之行者', desc: '光灵 ×12 · 生命药水 ×2', motes: 12, potions: 2, relic: false },
  { pct: 50,  title: '六境旅人', desc: '光灵 ×20 · 随机未拥有遗物 ×1', motes: 20, potions: 1, relic: true },
  { pct: 75,  title: '星穹巡礼', desc: '光灵 ×30 · 随机未拥有遗物 ×1 · 药水 ×3', motes: 30, potions: 3, relic: true },
  { pct: 100, title: '云野传奇', desc: '永久全伤害 +15% · 光灵 ×50 · 全遗物补完', motes: 50, potions: 5, relic: true, dmgBonus: true },
];

/* 职业定义（3 职业） */
export const CLASSES = {
  swordsman: {
    id: 'swordsman', name: '风行剑士', icon: '⚔',
    desc: '纯正近战剑圣 · 三连斩、完美闪避反击、旋风聚怪、空中裂空坠、剑刃风暴',
    primaryMode: 'sword',
    hpMul: 1.2, speedMul: 1.0, staminaMax: 100,
    swordMul: 1.18, bowMul: 1.0, skillMul: 1.12,
    tunic: 0x2e7fb8, hood: 0x1f5f8b,
    skillNames: { whirl: '旋风斩', dash: '疾风突进', heal: '风之祝福', slam: '裂空坠', ult: '剑刃风暴' },
  },
  ranger: {
    id: 'ranger', name: '苍穹游侠', icon: '🏹',
    desc: '高机动弓手 · 长按蓄力穿云、冰霜碎冰联动、猎鹰疾步、苍穹星矢',
    primaryMode: 'bow',
    hpMul: 0.96, speedMul: 1.16, staminaMax: 130,
    swordMul: 0.95, bowMul: 1.32, skillMul: 1.08,
    tunic: 0x2d8a56, hood: 0x1d5c38,
    skillNames: { whirl: '连珠穿云', dash: '冰霜陷阱', heal: '猎鹰疾步', slam: '万箭齐发', ult: '苍穹星矢' },
  },
  mage: {
    id: 'mage', name: '星穹法师', icon: '✦',
    desc: '奥术充能爆发 · 3层超载增幅、冰霜瞬移、星辰护盾、黑洞陨星、银河坍缩',
    primaryMode: 'staff',
    hpMul: 0.9, speedMul: 1.04, staminaMax: 115,
    swordMul: 0.9, bowMul: 1.08, skillMul: 1.34,
    tunic: 0x623b9c, hood: 0x422370,
    skillNames: { whirl: '奥术飞弹', dash: '星界瞬移', heal: '星辰护盾', slam: '黑洞陨星', ult: '银河坍缩' },
  },
};

/* 武器：tier 解锁等级 + 外观 + 伤害加成 */
export const WEAPONS = [
  { name: '旧铁剑',   bow: '短木弓',   staff: '学徒木杖', lv: 1,  bonus: 0,  len: 1.00, blade: 0xcfd6dc, glow: null,     guard: 0x6b4a2f, gem: 0x888888 },
  { name: '精钢长剑', bow: '猎手长弓', staff: '蓝晶法杖', lv: 4,  bonus: 7,  len: 1.15, blade: 0xeef6fb, glow: 0x9fd8ff, guard: 0xc9a24a, gem: 0x4aa8ff },
  { name: '赤焰之刃', bow: '烈焰反曲', staff: '炽炎权杖', lv: 8,  bonus: 15, len: 1.25, blade: 0xff9a4d, glow: 0xff5a1f, guard: 0x3a2a2a, gem: 0xff3d1f, flame: 0xff7a2f },
  { name: '寒霜弯月', bow: '寒霜月弓', staff: '霜星圣杖', lv: 12, bonus: 26, len: 1.32, blade: 0xb8f0ff, glow: 0x5cd6ff, guard: 0x7aa8c8, gem: 0xffffff, flame: 0x9fe8ff },
  { name: '雷霆圣剑', bow: '雷霆神弓', staff: '雷鸣神杖', lv: 16, bonus: 38, len: 1.42, blade: 0xfff3a0, glow: 0xffd23d, guard: 0xffd166, gem: 0xfff3a0, flame: 0xffe36b, wings: true },
  { name: '苍穹之翼', bow: '苍穹星弓', staff: '星穹权杖', lv: 20, bonus: 54, len: 1.55, blade: 0xe6ccff, glow: 0xb06bff, guard: 0xf2e6ff, gem: 0xff6bd6, flame: 0xd9a8ff, wings: true },
];

function glowMat(color, opacity) {
  return new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, blending: THREE.AdditiveBlending,
    depthWrite: false, fog: false,
  });
}

/** 构造武器模型。局部坐标：握柄在原点，剑身沿 +Y。 */
export function buildWeapon(tier) {
  const w = WEAPONS[tier];
  const g = new THREE.Group();
  const bladeMat = mat(w.blade, { metalness: 0.7, roughness: 0.25, emissive: w.glow || 0x000000, emissiveIntensity: w.glow ? 0.5 : 0 });
  const guardMat = mat(w.guard, { metalness: 0.6, roughness: 0.4 });
  const darkMat = mat(0x2a2230, { roughness: 0.8 });

  const L = w.len;
  // 握柄 + 缠带
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.3, 6), darkMat);
  grip.position.y = 0.05; g.add(grip);
  for (let i = 0; i < 3; i++) {
    const wrap = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.025, 6), guardMat);
    wrap.position.y = -0.04 + i * 0.09; g.add(wrap);
  }
  // 剑首
  const pommel = new THREE.Mesh(new THREE.OctahedronGeometry(0.065), mat(w.gem, { emissive: w.gem, emissiveIntensity: 0.9 }));
  pommel.position.y = -0.14; g.add(pommel);
  // 护手
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.06, 0.09), guardMat);
  guard.position.y = 0.22; g.add(guard);
  for (const s of [-1, 1]) {
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.14, 4), guardMat);
    spike.rotation.z = -s * Math.PI / 2; spike.position.set(s * 0.21, 0.22, 0); g.add(spike);
  }
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.055), mat(w.gem, { emissive: w.gem, emissiveIntensity: 1.2 }));
  gem.position.set(0, 0.25, 0.05); g.add(gem);
  // 翼形护手（高阶）
  if (w.wings) {
    for (const s of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const f = new THREE.Mesh(new THREE.BoxGeometry(0.2 - i * 0.04, 0.025, 0.03), guardMat);
        f.position.set(s * (0.22 + i * 0.05), 0.3 + i * 0.07, 0);
        f.rotation.z = s * (0.5 + i * 0.12);
        g.add(f);
      }
    }
  }
  // 剑身：主体 + 剑尖 + 血槽
  const bw = 0.1 + tier * 0.008;
  const main = new THREE.Mesh(new THREE.BoxGeometry(bw, L * 0.86, 0.028), bladeMat);
  main.position.y = 0.26 + L * 0.43; g.add(main);
  const tip = new THREE.Mesh(new THREE.ConeGeometry(bw * 0.72, L * 0.2, 4), bladeMat);
  tip.rotation.y = Math.PI / 4; tip.scale.z = 0.4;
  tip.position.y = 0.26 + L * 0.86 + L * 0.1; g.add(tip);
  const fuller = new THREE.Mesh(new THREE.BoxGeometry(bw * 0.22, L * 0.7, 0.034), w.glow ? glowMat(w.glow, 0.9) : darkMat);
  fuller.position.y = 0.26 + L * 0.4; g.add(fuller);

  // 光晕（高阶）
  if (w.glow) {
    const halo = new THREE.Mesh(new THREE.BoxGeometry(bw * 2.1, L * 1.0, 0.09), glowMat(w.glow, 0.22 + tier * 0.03));
    halo.position.y = 0.26 + L * 0.5; halo.name = 'halo'; g.add(halo);
  }
  const tipPoint = new THREE.Object3D();
  tipPoint.position.y = 0.26 + L; tipPoint.name = 'tip'; g.add(tipPoint);

  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.userData = { tier, tip: tipPoint };
  return g;
}

/** 构造弓箭模型（6 阶）：可弯曲上下弓臂 + 两段 V 形可拉动弓弦 + 发光搭弦箭 */
export function buildBow(tier) {
  const w = WEAPONS[tier];
  const g = new THREE.Group();
  const limbMat = mat(tier === 0 ? 0x8b5a2b : w.blade, {
    metalness: tier >= 1 ? 0.55 : 0.1, roughness: 0.35,
    emissive: w.glow || 0x000000, emissiveIntensity: w.glow ? 0.45 : 0,
  });
  const gripMat = mat(w.guard, { roughness: 0.7 });
  const strMat = new THREE.MeshBasicMaterial({ color: w.glow || 0xf8fafc, transparent: true, opacity: 0.95 });

  // 握把
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.04, 0.24, 6), gripMat);
  g.add(grip);

  // 可随拉弓弯曲的上下弓臂组
  const mkLimb = (s) => {
    const lg = new THREE.Group();
    lg.position.set(0, s * 0.12, 0.02);
    const l1 = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.52, 0.062), limbMat);
    l1.position.set(0, s * 0.24, 0.06);
    l1.rotation.x = s * 0.32;
    const l2 = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.44, 0.05), limbMat);
    l2.position.set(0, s * 0.62, 0.0);
    l2.rotation.x = -s * 0.38;
    lg.add(l1, l2);
    return lg;
  };
  const limbTop = mkLimb(1); limbTop.name = 'limbTop';
  const limbBot = mkLimb(-1); limbBot.name = 'limbBot';
  g.add(limbTop, limbBot);

  // 两段式弓弦（拉弓时向后折成醒目 V 形）
  const strTop = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.84, 4).translate(0, -0.42, 0), strMat);
  strTop.position.set(0, 0.84, -0.08); strTop.name = 'strTop';
  const strBot = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.84, 4).translate(0, 0.42, 0), strMat);
  strBot.position.set(0, -0.84, -0.08); strBot.name = 'strBot';
  g.add(strTop, strBot);

  // 搭在弦上的发光长箭 + 蓄力光环
  const nocked = new THREE.Group();
  nocked.name = 'nockedArrow';
  const arrow = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 1.25, 5).rotateX(Math.PI / 2), mat(0xf1e5c8));
  arrow.position.set(0, 0.02, 0.42);
  const head = new THREE.Mesh(
    new THREE.ConeGeometry(0.06, 0.22, 4).rotateX(Math.PI / 2),
    mat(w.glow || 0x7ef9ff, { emissive: w.glow || 0x7ef9ff, emissiveIntensity: 1.6 })
  );
  head.position.set(0, 0.02, 1.08);
  const chargeRing = new THREE.Mesh(
    new THREE.RingGeometry(0.12, 0.18, 16),
    glowMat(w.glow || 0x7ef9ff, 0)
  );
  chargeRing.position.set(0, 0.02, 0.92);
  chargeRing.name = 'chargeRing';
  nocked.add(arrow, head, chargeRing);
  g.add(nocked);

  if (w.glow) {
    const halo = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), glowMat(w.glow, 0.32));
    halo.position.copy(head.position); halo.name = 'halo'; g.add(halo);
  }
  const tipPoint = new THREE.Object3D();
  tipPoint.position.copy(head.position); tipPoint.name = 'tip'; g.add(tipPoint);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.userData = { tier, tip: tipPoint };
  return g;
}

/** 构造法杖模型（6 阶）：长杖 + 悬浮发光法球 */
export function buildStaff(tier) {
  const w = WEAPONS[tier];
  const g = new THREE.Group();
  const shaftM = mat(tier === 0 ? 0x6b4a2f : w.guard, { metalness: 0.4, roughness: 0.5 });
  const orbCol = w.glow || 0x9f7aea;
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.042, 1.55, 6), shaftM);
  shaft.position.y = 0.62; g.add(shaft);
  const ringM = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.025, 6, 12), mat(w.guard, { metalness: 0.7, roughness: 0.3 }));
  ringM.position.y = 1.48; g.add(ringM);
  const orb = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.14, 0),
    mat(orbCol, { emissive: orbCol, emissiveIntensity: 1.6 })
  );
  orb.position.y = 1.48; g.add(orb);
  const halo = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), glowMat(orbCol, 0.3));
  halo.position.y = 1.48; halo.name = 'halo'; g.add(halo);
  const tipPoint = new THREE.Object3D();
  tipPoint.position.y = 1.56; tipPoint.name = 'tip'; g.add(tipPoint);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.userData = { tier, tip: tipPoint };
  return g;
}

/* ---------- 宝箱模型 ---------- */
const CHEST = {
  wood: mat(0x8b5a2b, { roughness: 0.8 }),
  woodDark: mat(0x6b4220, { roughness: 0.9 }),
  gold: mat(0xe8b948, { metalness: 0.8, roughness: 0.3, emissive: 0x6a4a10, emissiveIntensity: 0.4 }),
};
function buildChest(rare) {
  const g = new THREE.Group();
  const gold = rare ? mat(0xb06bff, { metalness: 0.8, roughness: 0.3, emissive: 0x6a2ad0, emissiveIntensity: 0.7 }) : CHEST.gold;
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.55, 0.75), CHEST.wood);
  base.position.y = 0.275; g.add(base);
  for (const x of [-0.38, 0.38]) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.57, 0.78), gold);
    band.position.set(x, 0.275, 0); g.add(band);
  }
  const lid = new THREE.Group();
  lid.position.set(0, 0.55, -0.375);                 // 铰链
  const lidBox = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.26, 0.75), CHEST.woodDark);
  lidBox.position.set(0, 0.13, 0.375); lid.add(lidBox);
  const lidTop = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.1, 0.65), CHEST.wood);
  lidTop.position.set(0, 0.29, 0.375); lid.add(lidTop);
  for (const x of [-0.38, 0.38]) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.4, 0.78), gold);
    band.position.set(x, 0.17, 0.375); lid.add(band);
  }
  g.add(lid);
  const lock = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.2, 0.06), gold);
  lock.position.set(0, 0.55, 0.39); g.add(lock);
  // 内部光
  const inner = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.6).rotateX(-Math.PI / 2), glowMat(rare ? 0xd9a8ff : 0xffe08a, 0));
  inner.position.y = 0.52; g.add(inner);
  // 远处可见的指引光柱
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.35, 9, 8, 1, true).translate(0, 4.5, 0),
    glowMat(rare ? 0xc08aff : 0xffd166, 0.22)
  );
  beam.material.side = THREE.DoubleSide;
  g.add(beam);
  g.traverse((o) => { if (o.isMesh && o !== beam && o !== inner) o.castShadow = true; });
  return { group: g, lid, inner, beam };
}

/* ---------- 种子随机（宝箱位置固定，存档才能记住已开启） ---------- */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- 初始化 ---------- */
export function initRpg(G) {
  const R = {
    classId: 'swordsman',
    weaponMode: 'sword',               // 'sword' | 'bow' | 'staff'
    level: 1, xp: 0, tier: 0, chestTier: 0,
    chests: [], weapon: null,
    tipT: 0,
    // 进阶战斗与成长状态
    talents: { atk: 0, haste: 0, hp: 0, crit: 0, agility: 0, ult: 0 },
    ult: 0,                            // 0 ~ 100 终极奥义能量
    combo: 0, comboT: 0,               // 连击计数与衰减倒计时
    arcaneStacks: 0,                   // 法师奥术充能（0~3，满层超载）
    perfectDodgeT: 0,                  // 剑士完美闪避强化窗口
    bladeFuryT: 0,                     // 剑士疾风剑势 Buff
    // 遗物 / 药水 / 连携 / 探索图鉴
    ownedRelics: [],
    equippedRelics: [],
    potions: 2,
    potionCd: 0,
    phoenixCd: 0,
    introCd: 0,
    classSwitchCd: 0,
    vanguardT: 0,
    codex: {
      biomes: [],
      kills: {},
      claimedMilestones: [],
    },
  };
  G.rpg = R;
  bind(G);

  const rand = rng(20240607);
  // 0 号开局引导宝箱：置于出生点 (-165, 145) 通往晨风圣殿 (-124, 160) 沿途
  addChest(G, 0, -148, 151, false);
  let guard = 0;
  while (R.chests.length < 27 && guard++ < 9000) {
    const x = (rand() - 0.5) * (WORLD_SIZE - 120);
    const z = (rand() - 0.5) * (WORLD_SIZE - 120);
    const h = terrainHeight(x, z);
    if (h < WATER_LEVEL + 2 || terrainSlope(x, z) > 0.45) continue;
    if (Math.hypot(x, z) < 26) continue;                       // 山顶平台留给灯塔
    if (R.chests.some((c) => Math.hypot(c.x - x, c.z - z) < 55)) continue;
    const rare = R.chests.length % 5 === 4;                    // 每 5 个一个稀有
    addChest(G, R.chests.length, x, z, rare);
  }

  R.recalc(G, true);
  equipWeapon(G, 0);
  syncSkillBar(G);
}

/* 按武器类型划分的独立技能组（含技能图标、说明与 R 终极奥义） */
export const WEAPON_SKILLS = {
  sword: { whirl: '旋风斩',   dash: '疾风突进', heal: '风之祝福', slam: '裂空坠',   ult: '剑刃风暴', tag: '近战' },
  bow:   { whirl: '连珠穿云', dash: '冰霜陷阱', heal: '猎鹰疾步', slam: '万箭齐发', ult: '苍穹星矢', tag: '弓箭' },
  staff: { whirl: '奥术飞弹', dash: '星界瞬移', heal: '星辰护盾', slam: '黑洞陨星', ult: '银河坍缩', tag: '法术' },
};

export const SKILL_META = {
  sword: {
    whirl: { icon: '🌀', tip: '360° 剑气龙卷：微聚周围敌人并造成 2 段高频近战斩击' },
    dash:  { icon: '💨', tip: '疾风突进斩：高速穿刺并触发十字居合；敌袭瞬间闪避触发【完美闪避】' },
    heal:  { icon: '🍃', tip: '风之祝福：大额瞬回生命，并获得 6 秒【疾风剑势】攻速+30% 暴击+15%' },
    slam:  { icon: '☄', tip: '裂空坠：地面跃起或空中直接下坠，高度越高范围与伤害越大' },
    ult:   { icon: '⚔', tip: '终极奥义 · 剑刃风暴（需 100% 能量）：5 段纯近战黄金风暴连斩 + 裂地终结' },
  },
  bow: {
    whirl: { icon: '⚡', tip: '连珠穿云：极速 3 连穿透金箭；命中冰冻目标触发 +45%【碎冰】' },
    dash:  { icon: '❄', tip: '冰霜陷阱：后跃脱险并布下冰冻陷阱，减速敌人并附加碎冰易伤' },
    heal:  { icon: '🦅', tip: '猎鹰疾步：6 秒射速翻倍 + 移速提升 + 鹰眼必暴，并恢复生命与体力' },
    slam:  { icon: '🌧', tip: '万箭齐发：召唤 3 秒实体箭雨领域，持续打击并减速范围内敌人' },
    ult:   { icon: '🌟', tip: '终极奥义 · 苍穹星矢（需 100% 能量）：9 箭星辉扇射 + 强化鎏金箭雨' },
  },
  staff: {
    whirl: { icon: '✨', tip: '奥术飞弹：发射 5 枚自动追踪星弹（3 层充能超载增至 7 枚 +40% 伤）' },
    dash:  { icon: '🌌', tip: '星界瞬移：前闪 11.5 米，起点与落点爆发双冰霜新星并减速敌人' },
    heal:  { icon: '🛡', tip: '星辰护盾：8 秒减伤 60% + 持续回血 + 周围星火灼烧' },
    slam:  { icon: '🕳', tip: '黑洞陨星：重力奇点强力聚怪，巨型火陨石天降轰炸（满充能超载）' },
    ult:   { icon: '💫', tip: '终极奥义 · 银河坍缩（需 100% 能量）：展开星穹法阵，16 米范围坍缩冰爆' },
  },
};

export function syncSkillBar(G) {
  const mode = G.rpg?.weaponMode || 'sword';
  const names = WEAPON_SKILLS[mode] || WEAPON_SKILLS.sword;
  const meta = SKILL_META[mode] || SKILL_META.sword;
  for (const k of ['whirl', 'dash', 'heal', 'slam', 'ult']) {
    const el = document.getElementById('sname_' + k);
    if (el) el.textContent = names[k];
    const ic = document.getElementById('sicon_' + k);
    if (ic && meta[k]) ic.textContent = meta[k].icon;
    const slot = document.getElementById('slot_' + k);
    if (slot && meta[k]) slot.dataset.tip = `${names[k]} — ${meta[k].tip}`;
  }
  const bar = document.getElementById('skillBar');
  if (bar) {
    bar.dataset.mode = mode;
  }
}

/** 切换职业：热替换独立职业 3D 建模、属性、默认武器与技能组；战斗中切换可触发入场连携技 */
export function setClass(G, classId, silent = false, healFull = false) {
  const cls = CLASSES[classId] || CLASSES.swordsman;
  const R = G.rpg, P = G.player;
  const prevClass = R.classId;
  if (!silent && !healFull && prevClass !== cls.id && (R.classSwitchCd || 0) > 0) {
    return;
  }
  if (!silent && !healFull && prevClass !== cls.id) R.classSwitchCd = 1.0;
  const oldMaxHp = Math.max(1, P.maxHp || 100);
  const hpRatio = Math.min(1, Math.max(0, P.hp / oldMaxHp));
  const oldMaxSt = Math.max(1, P.maxStamina || 100);
  const stRatio = Math.min(1, Math.max(0, P.stamina / oldMaxSt));
  R.classId = cls.id;
  R.weaponMode = cls.primaryMode;
  if (cls.primaryMode !== 'staff') R.arcaneStacks = 0;
  P.maxStamina = cls.staminaMax;
  P.stamina = healFull ? cls.staminaMax : Math.round(cls.staminaMax * stRatio);
  // 切换该职业的独立 3D 角色建模（并清理上一个职业的持续技能状态）
  swapHeroModel(G, cls.id);
  recalc(G, healFull);
  if (!healFull && !P.dead) P.hp = Math.max(1, Math.min(P.maxHp, Math.round(P.maxHp * hpRatio)));
  equipWeapon(G, R.tier, false);
  syncSkillBar(G);
  // 实战中切到不同职业且入场连携技就绪时自动发动！
  let triggeredIntro = false;
  if (!silent && !healFull && prevClass !== cls.id && G.state === 'play' && !P.dead && (R.introCd || 0) <= 0) {
    triggeredIntro = triggerIntroSkill(G, cls.id);
  }
  if (!silent && !triggeredIntro && G.hud) G.hud.toast(`职业：${cls.icon} ${cls.name}（${cls.desc}）`, 3200);
}

export function setWeaponMode(G, mode, silent = false) {
  const R = G.rpg;
  const cls = CLASSES[R.classId] || CLASSES.swordsman;
  if (mode === 'primary') mode = cls.primaryMode === 'bow' ? 'sword' : cls.primaryMode;
  if (R.weaponMode === mode) return;
  R.weaponMode = mode;
  equipWeapon(G, R.tier, false);
  syncSkillBar(G);
  if (!silent && G.hud) {
    const tag = WEAPON_SKILLS[mode]?.tag || '';
    G.hud.toast(`切换【${tag}】${weaponName(G)} · 技能组已切换（1/2/Tab）`, 2000);
  }
}

export function toggleWeaponMode(G) {
  const R = G.rpg;
  const cls = CLASSES[R.classId] || CLASSES.swordsman;
  const alt = cls.primaryMode === 'bow' ? 'sword' : 'bow';
  setWeaponMode(G, R.weaponMode === cls.primaryMode ? alt : cls.primaryMode);
}

function addChest(G, id, x, z, rare, drop = false) {
  const R = G.rpg;
  const { group, lid, inner, beam } = buildChest(rare);
  const y = terrainHeight(x, z);
  group.position.set(x, y - 0.03, z);
  group.rotation.y = Math.random() * Math.PI * 2;
  G.scene.add(group);
  const c = { id, x, z, rare, group, lid, inner, beam, opened: false, openT: 0, drop, pos: new THREE.Vector3(x, y, z) };
  R.chests.push(c);
  return c;
}

/** 精英掉落宝箱（不存档） */
export function spawnDropChest(G, pos) {
  const c = addChest(G, -1, pos.x, pos.z, true, true);
  ring(G, c.pos, { color: 0xc08aff, r0: 0.5, r1: 3, life: 0.6 });
  sparks(G, c.pos.clone().setY(c.pos.y + 1), { color: 0xe0c0ff, n: 16, speed: 4, up: 6 });
}

/* ---------- 遗物 / 药水 / 图鉴辅助函数 ---------- */
export function hasRelic(G, id) {
  return !!(G.rpg && G.rpg.equippedRelics && G.rpg.equippedRelics.includes(id));
}

export function grantRandomRelic(G, sourceLabel = '') {
  const R = G.rpg;
  if (!R) return null;
  const unowned = RELICS.filter((r) => !R.ownedRelics.includes(r.id));
  if (!unowned.length) return null;
  const pick = unowned[Math.floor(Math.random() * unowned.length)];
  R.ownedRelics.push(pick.id);
  let autoEquipped = false;
  if (R.equippedRelics.length < MAX_EQUIP_RELICS) {
    R.equippedRelics.push(pick.id);
    autoEquipped = true;
    recalc(G, false);
  }
  const msg = `${sourceLabel ? sourceLabel + '获得' : '获得'}遗物【${pick.icon} ${pick.name}】${autoEquipped ? '（已自动装备！）' : '（按 U 装备）'}`;
  G.hud && G.hud.toast(msg, 4600);
  G.sfx && G.sfx('upgrade');
  return pick;
}

export function toggleEquipRelic(G, id) {
  const R = G.rpg;
  if (!R || !R.ownedRelics.includes(id)) return false;
  const idx = R.equippedRelics.indexOf(id);
  if (idx >= 0) {
    R.equippedRelics.splice(idx, 1);
  } else {
    if (R.equippedRelics.length >= MAX_EQUIP_RELICS) {
      G.hud && G.hud.toast(`最多同时装备 ${MAX_EQUIP_RELICS} 件遗物，请先卸下一件`, 2000);
      return false;
    }
    R.equippedRelics.push(id);
  }
  recalc(G, false);
  G.sfx && G.sfx('collect');
  return true;
}

export function usePotion(G) {
  const R = G.rpg, P = G.player;
  if (!R || !P || P.dead || G.state !== 'play') return false;
  if ((R.potionCd || 0) > 0) return false;
  if ((R.potions || 0) <= 0) {
    G.hud && G.hud.toast('生命药水已用尽！前往篝火营地向流浪商人购买', 2200);
    return false;
  }
  if (P.hp >= P.maxHp - 1) {
    G.hud && G.hud.toast('生命已满，无需饮用药水', 1400);
    return false;
  }
  R.potions--;
  R.potionCd = 4.0;
  const heal = Math.round(P.maxHp * 0.45);
  P.hp = Math.min(P.maxHp, P.hp + heal);
  fxHeal(G, P.group.position);
  G.hud && G.hud.floatText(P.group.position.clone().setY(P.group.position.y + 2.3), `🧪 药水 +${heal} ❤`, '#5ef2a8');
  G.sfx && G.sfx('heal');
  return true;
}

export function recordBiome(G, biomeId) {
  const c = G.rpg?.codex;
  if (!c || !biomeId) return;
  if (!c.biomes.includes(biomeId)) c.biomes.push(biomeId);
}

export function recordKillCodex(G, e) {
  const c = G.rpg?.codex;
  if (!c || !e) return;
  const key = e.boss ? (e.variant || 'inferno') : e.kind;
  c.kills[key] = (c.kills[key] || 0) + 1;
}

export function calcExploration(G) {
  const R = G.rpg, q = G.quest, ev = G.worldEvents;
  if (!R || !q) return { pct: 0, biomes: 0, shrines: 0, chests: 0, chestsTotal: 26, challenges: 0, challengesTotal: 6, monsters: 0, relics: 0 };
  const biomes = Math.min(7, R.codex?.biomes?.length || 0);
  const shrines = q.shrines.filter((s) => s.activated).length;
  const worldChests = R.chests.filter((c) => c.id >= 0);
  const chests = worldChests.filter((c) => c.opened).length;
  const chestsTotal = Math.max(1, worldChests.length);
  const doneCourses = ev ? ev.courses.filter((c) => c.completed).length : 0;
  const doneObelisks = ev ? ev.obelisks.filter((o) => o.completed).length : 0;
  const challenges = doneCourses + doneObelisks;
  const challengesTotal = (ev ? ev.courses.length + ev.obelisks.length : 6) || 6;
  const monsters = CODEX_MONSTERS.filter((m) => (R.codex?.kills?.[m.id] || 0) > 0).length;
  const relics = R.ownedRelics?.length || 0;

  const pct = Math.min(100, Math.round(
    (biomes / 7) * 20
    + (shrines / Math.max(1, q.shrines.length)) * 20
    + (chests / chestsTotal) * 20
    + (challenges / challengesTotal) * 20
    + ((monsters / CODEX_MONSTERS.length) * 10 + (relics / RELICS.length) * 10)
  ));
  return { pct, biomes, shrines, shrinesTotal: q.shrines.length, chests, chestsTotal, challenges, challengesTotal, monsters, relics };
}

export function claimMilestone(G, pct) {
  const R = G.rpg, q = G.quest;
  if (!R || !q) return false;
  const def = EXPLORATION_MILESTONES.find((m) => m.pct === pct);
  if (!def) return false;
  if (R.codex.claimedMilestones.includes(pct)) return false;
  if (calcExploration(G).pct < pct) return false;
  R.codex.claimedMilestones.push(pct);
  q.moteCount += def.motes;
  R.potions = Math.min(9, (R.potions || 0) + (def.potions || 0));
  if (def.relic) grantRandomRelic(G, `里程碑「${def.title}」`);
  recalc(G, false);
  G.sfx && G.sfx('beacon');
  G.hud && G.hud.toast(`🏆 领取探索里程碑【${def.title}】：${def.desc}`, 4200);
  return true;
}

/* ---------- 属性、天赋与连击/奥义 ---------- */
function recalc(G, healFull) {
  const R = G.rpg, P = G.player;
  const w = WEAPONS[R.tier];
  const cls = CLASSES[R.classId] || CLASSES.swordsman;
  const T = R.talents || {};
  const legendMul = R.codex?.claimedMilestones?.includes(100) ? 1.15 : 1;
  R.atk = atkFor(R.level) * (1 + (T.atk || 0) * 0.10) * legendMul;
  R.weaponBonus = w.bonus;
  R.speedMul = cls.speedMul * (1 + (T.agility || 0) * 0.06);
  R.regenMul = 1 + (T.hp || 0) * 0.15;
  const oldMax = P.maxHp;
  P.maxHp = Math.round(hpFor(R.level) * cls.hpMul) + (T.hp || 0) * 22;
  if (healFull) P.hp = P.maxHp;
  else if (P.maxHp > oldMax) P.hp += P.maxHp - oldMax;
}
function bind(G) {
  G.rpg.recalc = recalc;
  G.rpg.cdMul = () => {
    const base = 1 - (G.rpg.talents?.haste || 0) * 0.08;
    const relic = hasRelic(G, 'arcanespring') ? 0.82 : 1;
    return Math.max(0.45, base * relic);
  };
  G.rpg.staminaMul = () => Math.max(0.3, 1 - (G.rpg.talents?.agility || 0) * 0.12);
  G.rpg.dmg = (base, kind = 'sword') => {
    const cls = CLASSES[G.rpg.classId] || CLASSES.swordsman;
    const mul = kind === 'bow' ? cls.bowMul : (kind === 'skill' ? cls.skillMul : cls.swordMul);
    const vanguardMul = (G.rpg.vanguardT || 0) > 0 ? 1.25 : 1;
    return Math.round((base + G.rpg.weaponBonus) * G.rpg.atk * mul * vanguardMul);
  };
  G.rpg.rollCrit = (bonusChance = 0, guaranteed = false) => {
    const R = G.rpg;
    const T = R.talents || {};
    const comboCrit = Math.min(0.25, (R.combo || 0) * 0.01);
    const furyCrit = R.bladeFuryT > 0 ? 0.15 : 0;
    const vanguardCrit = (R.vanguardT || 0) > 0 ? 0.20 : 0;
    const chance = Math.min(0.95, 0.10 + (T.crit || 0) * 0.06 + comboCrit + furyCrit + vanguardCrit + bonusChance);
    const isCrit = guaranteed || Math.random() < chance;
    const mult = isCrit ? (1.65 + (T.crit || 0) * 0.15) : 1;
    return { isCrit, mult };
  };
}

export function addUlt(G, amount) {
  const R = G.rpg;
  if (!R || amount <= 0) return;
  const mul = 1 + (R.talents?.ult || 0) * 0.22;
  const wasFull = R.ult >= 100;
  R.ult = Math.min(100, R.ult + amount * mul);
  if (!wasFull && R.ult >= 100) {
    G.sfx && G.sfx('chargeFull');
    G.hud && G.hud.toast(`⚡ 终极奥义「${WEAPON_SKILLS[R.weaponMode]?.ult || '奥义'}」已就绪！按 R 释放`, 2600);
  }
}

export function addCombo(G) {
  const R = G.rpg;
  if (!R) return;
  R.combo = Math.min(99, (R.combo || 0) + 1);
  R.comboT = 4.2;
}

export function canAffordAnyTalent(G) {
  const R = G.rpg, q = G.quest;
  if (!R || !q) return false;
  return TALENTS.some((t) => {
    const lv = R.talents[t.id] || 0;
    return lv < t.max && q.moteCount >= talentCost(lv);
  });
}

export function upgradeTalent(G, id) {
  const R = G.rpg, q = G.quest;
  const def = TALENTS.find((t) => t.id === id);
  if (!def || !R || !q) return false;
  const lv = R.talents[id] || 0;
  if (lv >= def.max) return false;
  const cost = talentCost(lv);
  if (q.moteCount < cost) {
    G.hud && G.hud.toast(`光灵不足（需要 ✦ ${cost}）`, 1800);
    return false;
  }
  q.moteCount -= cost;
  R.talents[id] = lv + 1;
  recalc(G, false);
  const pos = G.player.group.position;
  ring(G, pos, { color: 0xffd166, r0: 0.4, r1: 4.5, life: 0.55, y: 0.25 });
  sparks(G, pos.clone().setY(pos.y + 1.2), { color: 0xffe98a, n: 20, speed: 6, up: 7 });
  G.sfx && G.sfx('upgrade');
  G.hud && G.hud.toast(`✦ 风灵祝福升级：${def.name} Lv.${lv + 1}`, 2400);
  return true;
}

export function weaponNameFor(mode, tier) {
  const w = WEAPONS[Math.min(WEAPONS.length - 1, Math.max(0, tier))];
  return mode === 'bow' ? w.bow : (mode === 'staff' ? w.staff : w.name);
}

export function gainXp(G, amount, pos) {
  const R = G.rpg;
  if (R.level >= MAX_LEVEL) return;
  R.xp += amount;
  if (pos) G.hud.floatText(pos, `+${amount} XP`, '#b8a4ff');
  while (R.level < MAX_LEVEL && R.xp >= xpNeed(R.level)) {
    R.xp -= xpNeed(R.level);
    R.level++;
    onLevelUp(G);
  }
  if (R.level >= MAX_LEVEL) R.xp = 0;
}

function onLevelUp(G) {
  const R = G.rpg, P = G.player;
  recalc(G, true);
  P.stamina = P.maxStamina;
  const pos = P.group.position;
  ring(G, pos, { color: 0xffd166, r0: 0.5, r1: 7, life: 0.8 });
  ring(G, pos, { color: 0xffffff, r0: 0.3, r1: 4.5, life: 0.5, y: 0.4 });
  pillar(G, pos, { color: 0xffe08a, radius: 1.6, height: 18, life: 1.0, opacity: 0.6 });
  sparks(G, pos.clone().setY(pos.y + 0.8), { color: 0xffe08a, n: 40, speed: 7, up: 10, life: 1.1 });
  G.camera3.shake = Math.max(G.camera3.shake, 0.3);
  hitstop(G, 0.06);
  G.sfx && G.sfx('beacon');
  let msg = `升级！Lv.${R.level} · 生命上限 ${P.maxHp} · 攻击 +${Math.round((R.atk - 1) * 100)}%`;
  // 自动换上更强的武器
  let t = R.tier;
  for (let i = WEAPONS.length - 1; i > t; i--) if (R.level >= WEAPONS[i].lv) { t = i; break; }
  if (t > R.tier) { R.tier = t; equipWeapon(G, t, true); msg += `\n获得武器：${weaponNameFor(R.weaponMode, t)}`; }
  G.hud.toast(msg, 4200);
  G.autoSave && G.autoSave();
}

/* ---------- 装备 ---------- */
export function equipWeapon(G, tier, fancy = false) {
  const R = G.rpg, P = G.player;
  R.tier = Math.max(R.tier, tier);
  tier = R.tier;
  if (R.weapon && R.weapon.parent) R.weapon.parent.remove(R.weapon);
  const mode = R.weaponMode || 'sword';
  const slot = mode === 'bow' ? (P.parts.armL || P.parts.armR || P.group) : (P.parts.armR || P.group);
  const w = mode === 'bow' ? buildBow(tier) : (mode === 'staff' ? buildStaff(tier) : buildWeapon(tier));
  const old = P.parts.sword;
  if (old) old.visible = false;
  if (mode === 'bow') {
    // 挂在左手：当左手前举（rotation.x ≈ -PI/2）时，弓身竖直朝前、箭尖正对目标
    w.position.set(0, -0.48, 0.06);
    w.rotation.set(Math.PI / 2, 0, 0);
  } else if (mode === 'sword') {
    // 魁梧重甲剑士大剑：稳握于臂甲护手，尺寸更霸气
    w.position.set(0, -0.6, 0.14);
    w.rotation.set(Math.PI / 4, 0, 0);
    w.scale.setScalar(1.22);
  } else {
    w.position.set(0, -0.5, 0.1);
    w.rotation.set(Math.PI / 4, 0, 0);
  }
  slot.add(w);
  R.weapon = w;
  R.weaponColor = WEAPONS[tier].glow || WEAPONS[tier].blade;
  recalc(G, false);
  if (fancy) {
    const p = P.group.position.clone().setY(P.group.position.y + 1.2);
    ring(G, P.group.position, { color: WEAPONS[tier].glow || 0xffffff, r0: 0.3, r1: 3.5, life: 0.6, y: 1.2 });
    sparks(G, p, { color: WEAPONS[tier].glow || 0xffffff, n: 24, speed: 5, up: 5 });
  }
}
export function weaponName(G) {
  const w = WEAPONS[G.rpg.tier];
  const m = G.rpg.weaponMode;
  return m === 'bow' ? w.bow : (m === 'staff' ? w.staff : w.name);
}

/* ---------- 每帧 ---------- */
export function updateRpg(G, dt) {
  const R = G.rpg, P = G.player;
  const ppos = P.group.position;
  const tt = performance.now() * 0.001;

  // 连击与战斗 Buff / 冷却倒计时
  if (R.comboT > 0) {
    R.comboT -= dt;
    if (R.comboT <= 0) R.combo = 0;
  }
  if (R.perfectDodgeT > 0) R.perfectDodgeT = Math.max(0, R.perfectDodgeT - dt);
  if (R.bladeFuryT > 0) R.bladeFuryT = Math.max(0, R.bladeFuryT - dt);
  if (R.potionCd > 0) R.potionCd = Math.max(0, R.potionCd - dt);
  if (R.phoenixCd > 0) R.phoenixCd = Math.max(0, R.phoenixCd - dt);
  if (R.introCd > 0) R.introCd = Math.max(0, R.introCd - dt);
  if (R.classSwitchCd > 0) R.classSwitchCd = Math.max(0, R.classSwitchCd - dt);
  if (R.vanguardT > 0) R.vanguardT = Math.max(0, R.vanguardT - dt);

  // 武器光晕脉动 + 高阶武器尖端火花
  const w = R.weapon;
  if (w) {
    const halo = w.getObjectByName('halo');
    if (halo) halo.material.opacity = (0.2 + R.tier * 0.03) * (0.8 + 0.2 * Math.sin(tt * 6));
    const def = WEAPONS[R.tier];
    if (def.flame) {
      R.tipT -= dt;
      if (R.tipT <= 0) {
        R.tipT = 0.07;
        const wp = new THREE.Vector3();
        w.userData.tip.getWorldPosition(wp);
        sparks(G, wp, { color: def.flame, n: 1, speed: 0.8, up: 1.6, life: 0.5, gravity: -1.5, size: 1.2 });
      }
    }
  }

  // 宝箱
  let near = null, nd = 3.2;
  for (const c of R.chests) {
    if (c.opened) {
      if (c.openT < 1) {
        c.openT = Math.min(1, c.openT + dt * 2.2);
        const e = 1 - Math.pow(1 - c.openT, 3);
        c.lid.rotation.x = -e * 1.9;
        c.inner.material.opacity = 0.9 * e;
        c.beam.material.opacity = 0.22 * (1 - e);
      }
      continue;
    }
    c.beam.material.opacity = 0.18 + Math.sin(tt * 2 + c.x) * 0.06;
    const d = ppos.distanceTo(c.pos);
    if (d < nd) { near = c; nd = d; }
  }
  if (near && !P.dead) {
    G.hud.setPrompt('按 E 开启宝箱');
    if (G.input.usePressed) openChest(G, near);
  }
}

function openChest(G, c) {
  const R = G.rpg, P = G.player, q = G.quest;
  c.opened = true;
  c.beam.visible = true;
  const base = c.pos;
  const color = c.rare ? 0xc08aff : 0xffd166;
  ring(G, base, { color, r0: 0.5, r1: 4, life: 0.6 });
  pillar(G, base, { color, radius: 0.9, height: 10, life: 0.8, opacity: 0.6 });
  sparks(G, base.clone().setY(base.y + 0.8), { color, n: 30, speed: 6, up: 9, life: 1.0 });
  G.sfx && G.sfx('activate');

  const lv = R.level;
  const lines = [];
  const mote = (c.rare ? 10 : 4) + Math.floor(Math.random() * 5);
  q.moteCount += mote; q.score += mote * 25;
  addUlt(G, c.rare ? 22 : 10);
  lines.push(`光灵 ×${mote}`);
  const xp = Math.round((c.rare ? 90 : 45) + lv * (c.rare ? 28 : 14));
  gainXp(G, xp, base.clone().setY(base.y + 2));
  lines.push(`经验 +${xp}`);

  const roll = Math.random();
  if (roll < (c.rare ? 0.55 : 0.42)) {
    R.potions = Math.min(9, (R.potions || 0) + 1);
    lines.push('生命药水 ×1');
  }
  // 遗物：稀有箱 80% 概率掉落未拥有遗物（普通箱 20%）
  if (Math.random() < (c.rare ? 0.8 : 0.2)) {
    const rel = grantRandomRelic(G, c.rare ? '稀有宝箱' : '宝箱');
    if (rel) lines.push(`❖ 遗物：${rel.name}`);
  }
  // 武器：稀有箱高概率给下一阶（需不超过 等级阶+1）
  const maxByLv = WEAPONS.reduce((m, w, i) => (lv + 3 >= w.lv ? i : m), 0);
  const want = Math.min(maxByLv, R.tier + 1);
  if (want > R.tier && Math.random() < (c.rare ? 0.55 : 0.12)) {
    equipWeapon(G, want, true);
    lines.push(`★ 武器：${weaponNameFor(R.weaponMode, want)}`);
  }
  G.hud.toast(`${c.rare ? '稀有' : ''}宝箱：${lines.join(' · ')}`, 4600);
  G.autoSave && G.autoSave();
}

/* ---------- 存档 ---------- */
export function serializeRpg(G) {
  const R = G.rpg;
  return {
    classId: R.classId, weaponMode: R.weaponMode,
    level: R.level, xp: R.xp, tier: R.tier,
    talents: { ...(R.talents || {}) },
    ult: Math.round(R.ult || 0),
    potions: R.potions | 0,
    ownedRelics: [...(R.ownedRelics || [])],
    equippedRelics: [...(R.equippedRelics || [])],
    codex: {
      biomes: [...(R.codex?.biomes || [])],
      kills: { ...(R.codex?.kills || {}) },
      claimedMilestones: [...(R.codex?.claimedMilestones || [])],
    },
    opened: R.chests.filter((c) => c.opened && c.id >= 0).map((c) => c.id),
  };
}
export function restoreRpg(G, d) {
  if (!d) return;
  const R = G.rpg;
  R.level = Math.min(MAX_LEVEL, Math.max(1, d.level | 0 || 1));
  R.xp = Math.max(0, d.xp | 0);
  R.tier = Math.min(WEAPONS.length - 1, Math.max(0, d.tier | 0));
  if (d.talents && typeof d.talents === 'object') {
    for (const t of TALENTS) {
      R.talents[t.id] = Math.min(t.max, Math.max(0, d.talents[t.id] | 0));
    }
  }
  R.ult = Math.min(100, Math.max(0, d.ult | 0));
  R.potions = Math.min(9, Math.max(0, d.potions ?? 2));
  R.ownedRelics = Array.isArray(d.ownedRelics) ? d.ownedRelics.filter((id) => RELICS.some((r) => r.id === id)) : [];
  R.equippedRelics = Array.isArray(d.equippedRelics)
    ? d.equippedRelics.filter((id) => R.ownedRelics.includes(id)).slice(0, MAX_EQUIP_RELICS) : [];
  if (d.codex && typeof d.codex === 'object') {
    R.codex = {
      biomes: Array.isArray(d.codex.biomes) ? [...d.codex.biomes] : [],
      kills: d.codex.kills && typeof d.codex.kills === 'object' ? { ...d.codex.kills } : {},
      claimedMilestones: Array.isArray(d.codex.claimedMilestones) ? [...d.codex.claimedMilestones] : [],
    };
  }
  for (const c of R.chests) {
    if (d.opened && d.opened.includes(c.id)) {
      c.opened = true; c.openT = 1;
      c.lid.rotation.x = -1.9; c.inner.material.opacity = 0.9; c.beam.material.opacity = 0;
    }
  }
  setClass(G, d.classId || 'swordsman', true, true);
}

