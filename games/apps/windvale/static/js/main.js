/* 云野纪 · WINDVALE — 主引擎
 * 启动流程、游戏状态机、输入、HUD 同步、风灵祝福工坊、合成音效、主循环。
 */
import * as THREE from 'three';
import { preloadGLB } from './assets.js';
import { initWorld, updateWorld, getBiomeAt, BIOMES } from './world.js';
import { initPlayer, updatePlayer, updateCamera, respawn, useSkill, toggleLantern, toggleMount, SKILLS } from './player.js';
import { updateVfx } from './vfx.js';
import {
  initRpg, updateRpg, xpNeed, weaponName, setClass, CLASSES, MAX_LEVEL,
  WEAPON_RARITY_COLORS, TALENTS, talentCost, upgradeTalent, canAffordAnyTalent,
  RELICS, MAX_EQUIP_RELICS, CODEX_MONSTERS, EXPLORATION_MILESTONES,
  toggleEquipRelic, usePotion, calcExploration, claimMilestone, grantRandomRelic, addUlt,
} from './rpg.js';
import { initCombat, updateCombat, playerAttackHits, aoeAttack, burst } from './combat.js';
import {
  initQuests, updateQuests, drawMinimap, toggleMapExpand, handleMinimapClick,
  cycleMapZoom, saveGame, loadGame, hasSave, clearSave, getSaveSummary,
} from './quest.js';
import { initWorldEvents, updateWorldEvents, getCurrentBounty, claimBounty } from './events.js';
import { initBgm, updateBgm, toggleBgm, isBgmMuted, setBgmVolume } from './bgm.js';

const SETTINGS_KEY = 'windvale_settings_v1';
function loadSettings() {
  const def = { sfxVol: 1.0, bgmVol: 0.7, mouseSens: 1.0, quality: 'med', reduceShake: false };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...def, ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return def;
}
function saveSettings(s) {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* ignore */ }
}

/* ---------- 全局状态 ---------- */
const G = {
  state: 'loading',       // loading | title | play | pause | modal | dead | victory
  scene: null, camera: null, renderer: null,
  input: {
    keys: new Set(),
    jumpPressed: false, attackPressed: false, attackHeld: false, usePressed: false,
    dragging: false, dragBtn: -1, downX: 0, downY: 0, downT: 0, lastX: 0, lastY: 0,
  },
  events: [],
  enemies: [], particles: [],
  now: 0,
  hud: {},
  sfx: null,
  settings: loadSettings(),
  combat: { aoeAttack, burst },
};
window.__WINDVALE__ = G; // 调试用

/* ---------- 合成音效（WebAudio，无外部资源） ---------- */
let audioCtx = null;
function ensureAudio() {
  if (!audioCtx) {
    try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* 忽略 */ }
  }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
}
function tone(freq, dur, type = 'sine', vol = 0.16, slide = 0) {
  if (!audioCtx) return;
  const sfxMul = G.settings ? G.settings.sfxVol : 1;
  if (sfxMul <= 0.005) return;
  const t0 = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
  gain.gain.setValueAtTime(vol * sfxMul, t0);
  gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  osc.connect(gain).connect(audioCtx.destination);
  osc.start(t0); osc.stop(t0 + dur + 0.02);
}
const _sfxLast = {};
const SFX_MIN_GAP = { land: 0.35, jump: 0.2, swing: 0.12, hit: 0.05, crit: 0.06 };
G.sfx = (name) => {
  if (!audioCtx) return;
  const gap = SFX_MIN_GAP[name];
  if (gap) {
    const t = performance.now() / 1000;
    if (t - (_sfxLast[name] || 0) < gap) return;
    _sfxLast[name] = t;
  }
  switch (name) {
    case 'jump': tone(300, 0.18, 'sine', 0.1, 220); break;
    case 'land': tone(140, 0.1, 'triangle', 0.08, -40); break;
    case 'swing': tone(520, 0.09, 'sawtooth', 0.05, -300); break;
    case 'hit': tone(220, 0.12, 'square', 0.09, -80); break;
    case 'crit': tone(620, 0.12, 'triangle', 0.13, 380); tone(310, 0.16, 'sawtooth', 0.07, -120); break;
    case 'shatter': tone(1280, 0.16, 'triangle', 0.12, -520); setTimeout(() => tone(1760, 0.14, 'sine', 0.09, -300), 45); break;
    case 'hurt': tone(160, 0.25, 'sawtooth', 0.12, -90); break;
    case 'kill': tone(440, 0.2, 'triangle', 0.12, 260); break;
    case 'collect': tone(880, 0.14, 'sine', 0.12, 420); setTimeout(() => tone(1320, 0.16, 'sine', 0.1, 200), 70); break;
    case 'channel': tone(330, 0.4, 'sine', 0.07, 120); break;
    case 'activate': [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.5, 'sine', 0.12), i * 110)); break;
    case 'beacon': [392, 523, 659, 784, 1047, 1319].forEach((f, i) => setTimeout(() => tone(f, 0.7, 'triangle', 0.12), i * 130)); break;
    case 'whirl': tone(360, 0.3, 'sawtooth', 0.1, -200); tone(720, 0.25, 'sine', 0.08, 300); break;
    case 'dash': tone(240, 0.22, 'sine', 0.12, 500); break;
    case 'dodge': tone(540, 0.18, 'sine', 0.13, 620); setTimeout(() => tone(1080, 0.22, 'triangle', 0.11, 240), 50); break;
    case 'heal': [660, 880, 1100].forEach((f, i) => setTimeout(() => tone(f, 0.3, 'sine', 0.1), i * 90)); break;
    case 'slam': tone(90, 0.4, 'sawtooth', 0.16, -50); tone(50, 0.5, 'square', 0.1); break;
    case 'fireball': tone(420, 0.16, 'sawtooth', 0.08, -220); break;
    case 'bow': tone(680, 0.09, 'triangle', 0.07, -420); break;
    case 'bolt': tone(760, 0.12, 'sine', 0.08, 320); break;
    case 'chargeFull': tone(988, 0.16, 'sine', 0.1, 320); break;
    case 'updraft': tone(280, 0.42, 'sine', 0.11, 520); break;
    case 'ult': [262, 392, 523, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.48, 'triangle', 0.12), i * 55)); break;
    case 'biome': [523, 659, 784].forEach((f, i) => setTimeout(() => tone(f, 0.45, 'sine', 0.07), i * 130)); break;
    case 'upgrade': [587, 880, 1175].forEach((f, i) => setTimeout(() => tone(f, 0.32, 'triangle', 0.11), i * 75)); break;
    case 'bossRoar': tone(110, 0.65, 'sawtooth', 0.15, -55); tone(75, 0.75, 'square', 0.1, -30); break;
  }
};

/* ---------- HUD ---------- */
function setupHud() {
  const $ = (id) => document.getElementById(id);
  G.hud = {
    hpFill: $('hpFill'), hpTrail: $('hpTrail'), stFill: $('stFill'), xpFill: $('xpFill'),
    lvlNum: $('lvlNum'), weaponNameEl: $('weaponName'), hpText: $('hpText'),
    classCrest: $('classCrest'), classNameLbl: $('classNameLbl'), introStatus: $('introStatus'),
    bossBar: $('bossBar'), bossTitle: $('bossTitle'), bossPhaseTag: $('bossPhaseTag'),
    bossStaggerTag: $('bossStaggerTag'), bossHpText: $('bossHpText'), bossFill: $('bossFill'), bossPoiseFill: $('bossPoiseFill'),
    challengeBanner: $('challengeBanner'), challengeTitle: $('challengeTitle'), challengeFill: $('challengeFill'),
    biomeBanner: $('biomeBanner'), biomeTitle: $('biomeTitle'), biomeEn: $('biomeEn'), biomeSub: $('biomeSub'),
    mapBiomeLbl: $('mapBiomeLbl'), mapCoordLbl: $('mapCoordLbl'),
    crosshair: $('crosshair'), aimTag: $('aimTag'),
    bowChargeWrap: $('bowChargeWrap'), bowChargeFill: $('bowChargeFill'),
    comboBox: $('comboBox'), comboNum: $('comboNum'), comboLbl: $('comboLbl'),
    buffStrip: $('buffStrip'),
    questText: $('questText'), moteCount: $('moteCount'), scoreText: $('scoreText'), bountyLine: $('bountyLine'),
    compassArrow: $('compassArrow'), compassText: $('compassText'),
    btnOpenTalents: $('btnOpenTalents'),
    potionNum: $('potionNum'), cdPotion: $('cd_potion'), cdtPotion: $('cdt_potion'), slotMount: $('slot_mount'),
    ultSlot: $('slot_ult'), ultFill: $('ultFill'), ultPct: $('ultPct'),
    timeIcon: $('timeIcon'),
    prompt: $('prompt'), channelWrap: $('channelWrap'), channelFill: $('channelFill'),
    toastEl: $('toast'), vignette: $('vignette'),
    worldMarker: $('worldMarker'),
    minimap: $('minimap'),
    floatLayer: $('floatLayer'),
    _toastTimer: null, _biomeTimer: null, _vignetteT: 0, _lastCombo: 0,
  };
  const h = G.hud;
  h.setPrompt = (text) => {
    h.prompt.style.opacity = text ? '1' : '0';
    if (text) h.prompt.textContent = text;
  };
  h.setChannel = (k) => {
    if (k == null) { h.channelWrap.style.opacity = '0'; return; }
    h.channelWrap.style.opacity = '1';
    h.channelFill.style.width = `${Math.round(k * 100)}%`;
  };
  h.setQuest = (text, motes, score) => {
    h.questText.textContent = text;
    h.moteCount.textContent = `✦ ${motes}`;
    h.scoreText.textContent = `◈ ${score}`;
  };
  h.toast = (text, ms = 3800) => {
    h.toastEl.textContent = text;
    h.toastEl.classList.add('show');
    clearTimeout(h._toastTimer);
    h._toastTimer = setTimeout(() => h.toastEl.classList.remove('show'), ms);
  };
  h.showBiomeBanner = (biome) => {
    if (!biome || !h.biomeBanner) return;
    h.biomeTitle.textContent = biome.name;
    h.biomeTitle.style.color = biome.accent || '#fff6dc';
    h.biomeEn.textContent = biome.en || '';
    h.biomeSub.textContent = biome.sub || '';
    h.biomeBanner.classList.add('show');
    clearTimeout(h._biomeTimer);
    h._biomeTimer = setTimeout(() => h.biomeBanner.classList.remove('show'), 3600);
  };
  h.flashDamage = () => { h._vignetteT = 0.5; };
  h.floatText = (worldPos, text, color) => {
    const v = worldPos.clone().project(G.camera);
    if (v.z > 1) return;
    const el = document.createElement('div');
    el.className = 'float-text';
    el.textContent = text;
    el.style.color = color || '#fff';
    el.style.left = `${(v.x * 0.5 + 0.5) * innerWidth}px`;
    el.style.top = `${(-v.y * 0.5 + 0.5) * innerHeight}px`;
    h.floatLayer.appendChild(el);
    setTimeout(() => el.remove(), 920);
  };
}

function syncHud(dt) {
  const P = G.player, h = G.hud, R = G.rpg, q = G.quest;
  const hpPct = `${Math.max(0, (P.hp / P.maxHp) * 100)}%`;
  h.hpFill.style.width = hpPct;
  if (h.hpTrail) h.hpTrail.style.width = hpPct;
  const stRatio = P.stamina / P.maxStamina;
  h.stFill.style.width = `${Math.max(0, stRatio * 100)}%`;
  h.stFill.classList.toggle('low', stRatio < 0.25);

  if (R) {
    const cls = CLASSES[R.classId] || CLASSES.swordsman;
    const icon = R.weaponMode === 'bow' ? '🏹' : (R.weaponMode === 'staff' ? '✦' : '⚔');
    h.lvlNum.textContent = R.level >= MAX_LEVEL ? `${R.level} MAX` : R.level;
    h.xpFill.style.width = R.level >= MAX_LEVEL ? '100%' : `${(R.xp / xpNeed(R.level)) * 100}%`;
    if (h.classCrest) h.classCrest.textContent = icon;
    if (h.classNameLbl) h.classNameLbl.textContent = cls.name;
    h.weaponNameEl.textContent = `${icon} ${weaponName(G)} · T${R.tier + 1}`;
    h.weaponNameEl.style.color = WEAPON_RARITY_COLORS[R.tier] || '#ffe9b0';
    h.hpText.textContent = `${Math.ceil(P.hp)} / ${P.maxHp}`;

    // 同步状态卡上的快捷职业胶囊高亮 + 入场连携状态
    for (const pill of document.querySelectorAll('#hudClassPills .cpill')) {
      pill.classList.toggle('active', pill.dataset.c === R.classId);
    }
    if (h.introStatus) {
      const cd = R.introCd || 0;
      h.introStatus.classList.toggle('cd', cd > 0.05);
      h.introStatus.textContent = cd > 0.05 ? `入场连携冷却 ${cd.toFixed(1)}s` : '⚡ 切职业可触发入场连携技';
    }
    // 生命药水与风灵坐骑辅助槽
    if (h.potionNum) h.potionNum.textContent = `×${R.potions | 0}`;
    if (h.cdPotion && h.cdtPotion) {
      const pcd = R.potionCd || 0;
      h.cdPotion.style.height = `${Math.min(100, (pcd / 4.0) * 100)}%`;
      h.cdtPotion.textContent = pcd > 0.05 ? pcd.toFixed(1) : '';
    }
    if (h.slotMount) h.slotMount.classList.toggle('active-mount', !!P.mounted);

    const ranged = R.weaponMode === 'bow' || R.weaponMode === 'staff';
    if (h.crosshair) {
      h.crosshair.style.display = ranged ? 'block' : 'none';
      h.crosshair.classList.toggle('locked', ranged && !!G.aimLock);
    }
    if (h.aimTag) {
      if (ranged && G.aimLock) {
        h.aimTag.style.display = 'block';
        h.aimTag.textContent = `锁定：${G.aimLock.name} · ${G.aimLock.dist}m`;
      } else {
        h.aimTag.style.display = 'none';
      }
    }
    // 弓箭蓄力条（长按蓄力或拉弦超过阈值时显示，轻点快射不闪烁）
    if (h.bowChargeWrap) {
      const showCharge = R.weaponMode === 'bow' && P.bowCharging
        && (G.input.attackHeld || G.input.keys.has('KeyJ') || P.bowCharge > 0.22);
      h.bowChargeWrap.style.display = showCharge ? 'block' : 'none';
      if (showCharge) {
        h.bowChargeFill.style.width = `${Math.round(P.bowCharge * 100)}%`;
        h.bowChargeWrap.classList.toggle('full', P.bowCharge >= 0.85);
      }
    }
    // 终极奥义槽 R
    if (h.ultSlot && h.ultFill && h.ultPct) {
      const pct = Math.floor(R.ult || 0);
      h.ultFill.style.height = `${pct}%`;
      h.ultPct.textContent = pct >= 100 ? '就绪!' : `${pct}%`;
      h.ultSlot.classList.toggle('ready', pct >= 100);
    }
    // 连击计数
    if (h.comboBox) {
      const c = R.combo || 0;
      h.comboBox.classList.toggle('show', c >= 2);
      if (c >= 2) {
        h.comboNum.textContent = `${c} HIT`;
        h.comboLbl.textContent = `连击暴击 +${Math.min(25, c)}%`;
        if (c !== h._lastCombo) {
          h._lastCombo = c;
          h.comboBox.classList.add('pop');
          setTimeout(() => h.comboBox.classList.remove('pop'), 110);
        }
      } else {
        h._lastCombo = 0;
      }
    }
    // 活跃 Buff 胶囊条
    if (h.buffStrip) {
      const chips = [];
      if (G.worldEvents?.nearCamp) chips.push(`<div class="buff-chip gold">🔥 ${G.worldEvents.nearCamp.name} · 温暖回血中</div>`);
      if (P.mounted) chips.push(`<div class="buff-chip emerald">🦌 风灵鹿疾驰 · 移速 +72%</div>`);
      if (R.vanguardT > 0) chips.push(`<div class="buff-chip gold">⚔ 先锋连携 · 攻+25% 暴+20% ${R.vanguardT.toFixed(1)}s</div>`);
      if (R.perfectDodgeT > 0) chips.push(`<div class="buff-chip gold">⚡ 完美闪避 · 下击必暴 ${R.perfectDodgeT.toFixed(1)}s</div>`);
      if (R.bladeFuryT > 0) chips.push(`<div class="buff-chip">🍃 疾风剑势 ${R.bladeFuryT.toFixed(1)}s</div>`);
      if (P.hawkT > 0) chips.push(`<div class="buff-chip emerald">🦅 猎鹰疾步 ${P.hawkT.toFixed(1)}s</div>`);
      if (P.shieldT > 0) chips.push(`<div class="buff-chip violet">🛡 星辰护盾 ${P.shieldT.toFixed(1)}s</div>`);
      if (R.weaponMode === 'staff' && R.arcaneStacks > 0) {
        const full = R.arcaneStacks >= 3;
        chips.push(`<div class="buff-chip ${full ? 'gold' : 'violet'}">✨ 奥术充能 ${R.arcaneStacks}/3${full ? ' · 超载就绪!' : ''}</div>`);
      }
      const html = chips.join('');
      if (html !== h._lastBuffHtml) {
        h._lastBuffHtml = html;
        h.buffStrip.innerHTML = html;
      }
    }
  }

  // 世界首领血条 + 韧性破防条 HUD
  if (h.bossBar) {
    const b = G.activeBoss;
    if (b && b.group.visible && b.deadT < 0) {
      h.bossBar.style.display = 'block';
      h.bossBar.dataset.variant = b.variant || 'inferno';
      h.bossBar.classList.toggle('staggered', b.staggerT > 0);
      h.bossTitle.textContent = `☠ ${b.name} · Lv.${b.level}`;
      if (h.bossPhaseTag) h.bossPhaseTag.style.display = b.enraged ? 'inline-block' : 'none';
      if (h.bossStaggerTag) h.bossStaggerTag.style.display = b.staggerT > 0 ? 'inline-block' : 'none';
      h.bossHpText.textContent = `${Math.ceil(b.hp)} / ${Math.ceil(b.maxHp)}`;
      h.bossFill.style.width = `${Math.max(0, (b.hp / b.maxHp) * 100)}%`;
      if (h.bossPoiseFill && b.maxPoise > 0) {
        const pr = b.staggerT > 0 ? (b.staggerT / 3.5) : (b.poise / b.maxPoise);
        h.bossPoiseFill.style.width = `${Math.max(0, Math.min(100, pr * 100))}%`;
      }
    } else {
      h.bossBar.style.display = 'none';
    }
  }

  // 限时探索挑战条（空中风环滑翔 / 战斗挑战碑）
  if (h.challengeBanner) {
    const ch = G.worldEvents?.activeChallenge;
    if (ch) {
      h.challengeBanner.style.display = 'block';
      if (ch.type === 'course') {
        h.challengeTitle.textContent = `🕊 ${ch.course.name} · 风环 ${ch.nextIdx}/${ch.rings.length} · ${ch.timeLeft.toFixed(1)}s`;
      } else {
        h.challengeTitle.textContent = `⚔ ${ch.ob.name} · 第 ${ch.wave}/2 波 (剩 ${ch.alive ?? 0} 敌) · ${ch.timeLeft.toFixed(1)}s`;
      }
      h.challengeFill.style.width = `${Math.max(0, (ch.timeLeft / ch.maxTime) * 100)}%`;
    } else {
      h.challengeBanner.style.display = 'none';
    }
  }

  // 悬赏任务行
  if (h.bountyLine && G.worldEvents) {
    const b = getCurrentBounty(G);
    if (b) {
      h.bountyLine.textContent = b.ready
        ? `📜 悬赏【${b.title}】已达成！去篝火营地找商人领奖`
        : `📜 悬赏：${b.title} (${b.progress}/${b.target})`;
      h.bountyLine.style.color = b.ready ? '#5ef2a8' : '#ffd8a8';
    }
  }

  // 技能冷却（使用实际 cdMax 与精确倒计时秒数）
  for (const k in SKILLS) {
    const el = document.getElementById('cd_' + k);
    const txt = document.getElementById('cdt_' + k);
    const cd = P.cds[k] || 0;
    const maxCd = Math.max(0.1, P.cdMax?.[k] || SKILLS[k].max);
    if (el) el.style.height = `${Math.min(100, (cd / maxCd) * 100)}%`;
    if (txt) txt.textContent = cd > 0.05 ? (cd >= 10 ? Math.ceil(cd) : cd.toFixed(1)) : '';
  }

  // 小地图抬头：当前群系与坐标 + 罗盘 + 祝福可升级提示
  if (q) {
    const biome = q.currentBiome || getBiomeAt(P.group.position.x, P.group.position.z);
    if (h.mapBiomeLbl) {
      h.mapBiomeLbl.textContent = biome.name;
      h.mapBiomeLbl.style.color = biome.accent || '#ffe9b0';
    }
    if (h.mapCoordLbl) {
      h.mapCoordLbl.textContent = `${Math.round(P.group.position.x)}, ${Math.round(P.group.position.z)}`;
    }
    if (q.compass && h.compassArrow && h.compassText) {
      const deg = (q.compass.relAngle * 180) / Math.PI - 90;
      h.compassArrow.style.transform = `rotate(${deg.toFixed(1)}deg)`;
      h.compassText.textContent = `${q.compass.name} · ${Math.round(q.compass.dist)}m`;
    }
    // 3D 屏幕边缘 / 目标方向指示标（视野内悬于目标上方，视野外贴边指示方向）
    if (h.worldMarker && q.compass && !q.victory && G.state === 'play') {
      const t = q.compass;
      if (t.dist > 10) {
        const v = new THREE.Vector3(t.x, t.y ?? 10, t.z).project(G.camera);
        let sx = (v.x * 0.5 + 0.5) * innerWidth;
        let sy = (-v.y * 0.5 + 0.5) * innerHeight;
        const behind = v.z > 1;
        if (behind) { sx = innerWidth - sx; sy = innerHeight - 62; }
        const padX = 76, padY = 64;
        const offScreen = behind || sx < padX || sx > innerWidth - padX || sy < padY || sy > innerHeight - padY;
        sx = Math.max(padX, Math.min(innerWidth - padX, sx));
        sy = Math.max(padY, Math.min(innerHeight - padY, sy));
        h.worldMarker.style.display = 'block';
        h.worldMarker.style.left = `${sx.toFixed(0)}px`;
        h.worldMarker.style.top = `${sy.toFixed(0)}px`;
        h.worldMarker.classList.toggle('sealed', !!t.sealed);
        h.worldMarker.classList.toggle('edge', offScreen);
        const icon = t.sealed ? '🔒' : '◆';
        const dirArrow = offScreen ? (sx <= padX + 4 ? '◀ ' : (sx >= innerWidth - padX - 4 ? '▶ ' : (behind ? '▼ ' : '▲ '))) : '';
        h.worldMarker.textContent = `${dirArrow}${icon} ${t.name} · ${Math.round(t.dist)}m`;
      } else {
        h.worldMarker.style.display = 'none';
      }
    } else if (h.worldMarker) {
      h.worldMarker.style.display = 'none';
    }
    if (h.btnOpenTalents) {
      h.btnOpenTalents.classList.toggle('can-upgrade', canAffordAnyTalent(G));
    }
  }

  // 时间图标
  const t = G.world.time;
  const sinA = Math.sin(t * Math.PI * 2);
  h.timeIcon.textContent = sinA > 0.05 ? '☀' : sinA < -0.05 ? '☾' : '☀';
  h.timeIcon.style.color = sinA > 0.05 ? '#ffd166' : '#bcd2ff';

  // 受伤红晕
  if (h._vignetteT > 0) {
    h._vignetteT -= dt;
    h.vignette.style.opacity = Math.max(0, h._vignetteT * 1.6);
  } else {
    h.vignette.style.opacity = '0';
  }
}

let selectedClass = 'swordsman';
function syncClassCards(cid) {
  selectedClass = cid;
  for (const c of document.querySelectorAll('.class-card')) {
    c.classList.toggle('selected', c.dataset.class === cid);
  }
}

/* ---------- 风之书三合一工坊（祝福 / 遗物配置 / 探索图鉴） ---------- */
let activeBookTab = 'talents';
function switchBookTab(tab) {
  activeBookTab = tab;
  for (const el of document.querySelectorAll('#bookTabs .mtab')) {
    el.classList.toggle('active', el.dataset.tab === tab);
  }
  document.getElementById('bookPaneTalents').style.display = tab === 'talents' ? 'block' : 'none';
  document.getElementById('bookPaneRelics').style.display = tab === 'relics' ? 'block' : 'none';
  document.getElementById('bookPaneCodex').style.display = tab === 'codex' ? 'block' : 'none';
  renderBookModal();
}

function renderBookModal() {
  if (!G.rpg || !G.quest) return;
  const R = G.rpg;
  const exp = calcExploration(G);
  const motesEl = document.getElementById('talentMotes');
  if (motesEl) motesEl.textContent = `✦ ${G.quest.moteCount} 光灵`;
  const tabRelics = document.getElementById('tabRelics');
  if (tabRelics) tabRelics.textContent = `❖ 遗物配置 (${R.equippedRelics.length}/${MAX_EQUIP_RELICS})`;
  const tabCodex = document.getElementById('tabCodex');
  if (tabCodex) tabCodex.textContent = `🗺 探索图鉴 (${exp.pct}%)`;

  if (activeBookTab === 'talents') renderTalentPane();
  else if (activeBookTab === 'relics') renderRelicPane();
  else renderCodexPane(exp);
}

function renderTalentPane() {
  const grid = document.getElementById('talentGrid');
  if (!grid || !G.rpg || !G.quest) return;
  grid.innerHTML = TALENTS.map((t) => {
    const lv = G.rpg.talents[t.id] || 0;
    const isMax = lv >= t.max;
    const cost = talentCost(lv);
    const can = !isMax && G.quest.moteCount >= cost;
    const pips = Array.from({ length: t.max }, (_, i) => `<span class="pip ${i < lv ? 'on' : ''}"></span>`).join('');
    return `
      <div class="talent-card">
        <div class="talent-top">
          <span class="talent-name">${t.icon} ${t.name}</span>
          <span style="font-size:11px;color:#ffd166;font-weight:700">Lv.${lv}/${t.max}</span>
        </div>
        <div class="talent-desc">${t.desc}</div>
        <div class="talent-foot">
          <div class="pips">${pips}</div>
          <button class="tbtn" data-tid="${t.id}" ${can ? '' : 'disabled'}>${isMax ? '已满级' : `升级 ✦${cost}`}</button>
        </div>
      </div>`;
  }).join('');
  for (const btn of grid.querySelectorAll('.tbtn')) {
    btn.onclick = () => {
      if (upgradeTalent(G, btn.dataset.tid)) {
        saveGame(G);
        renderBookModal();
      }
    };
  }
}

function renderRelicPane() {
  const R = G.rpg;
  const slotsEl = document.getElementById('relicSlots');
  const gridEl = document.getElementById('relicGrid');
  if (!slotsEl || !gridEl) return;
  slotsEl.innerHTML = Array.from({ length: MAX_EQUIP_RELICS }, (_, i) => {
    const id = R.equippedRelics[i];
    const def = id ? RELICS.find((r) => r.id === id) : null;
    if (!def) {
      return `<div class="relic-slot"><span style="font-size:12px;color:#7f98ac;text-align:center">空遗物槽 #${i + 1}</span></div>`;
    }
    return `
      <div class="relic-slot filled" data-unequip="${def.id}" title="点击卸下">
        <div style="font-size:13px;font-weight:800;color:${def.color}">${def.icon} ${def.name}</div>
        <div style="font-size:10.5px;color:#cde4f2">点击卸下 · ${def.rarity}</div>
      </div>`;
  }).join('');
  for (const el of slotsEl.querySelectorAll('[data-unequip]')) {
    el.onclick = () => { toggleEquipRelic(G, el.dataset.unequip); saveGame(G); renderBookModal(); };
  }

  gridEl.innerHTML = RELICS.map((r) => {
    const owned = R.ownedRelics.includes(r.id);
    const eq = R.equippedRelics.includes(r.id);
    return `
      <div class="relic-card ${eq ? 'equipped' : ''} ${owned ? '' : 'locked'}" data-rid="${r.id}">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
          <span style="font-size:13px;font-weight:800;color:${owned ? r.color : '#8fa4b8'}">${r.icon} ${r.name}</span>
          <span style="font-size:10.5px;color:${eq ? '#ffd166' : (owned ? '#5ef2a8' : '#7f98ac')}">${eq ? '✓ 已装备' : (owned ? '点击装备' : '未解锁')}</span>
        </div>
        <div style="font-size:11px;color:#a8c5d8;line-height:1.5">${owned ? r.desc : '开启稀有宝箱、击败首领、完成探索挑战或在篝火营地抽取遗物匣解锁'}</div>
      </div>`;
  }).join('');
  for (const el of gridEl.querySelectorAll('.relic-card:not(.locked)')) {
    el.onclick = () => { if (toggleEquipRelic(G, el.dataset.rid)) { saveGame(G); renderBookModal(); } };
  }
}

function renderCodexPane(exp) {
  const R = G.rpg;
  const sumEl = document.getElementById('codexSummary');
  const bioEl = document.getElementById('codexBiomes');
  const monEl = document.getElementById('codexMonsters');
  if (!sumEl || !bioEl || !monEl) return;

  const msHtml = EXPLORATION_MILESTONES.map((m) => {
    const claimed = R.codex.claimedMilestones.includes(m.pct);
    const ready = !claimed && exp.pct >= m.pct;
    return `
      <div class="ms-card ${claimed ? 'claimed' : (ready ? 'ready' : '')}">
        <div style="font-weight:800;color:${claimed ? '#5ef2a8' : '#ffd166'}">${m.pct}% · ${m.title}</div>
        <div style="color:#a8c5d8;margin:4px 0;font-size:10.5px">${m.desc}</div>
        ${claimed ? '<span style="color:#5ef2a8;font-weight:700">✓ 已领取</span>'
          : (ready ? `<button class="tbtn" data-ms="${m.pct}">领取</button>` : `<span style="color:#7f98ac">未达成</span>`)}
      </div>`;
  }).join('');

  sumEl.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
      <span style="font-size:15px;font-weight:800;color:#ffe9b0">世界总探索度：${exp.pct}%</span>
      <span style="font-size:11.5px;color:#9fc2d8">群系 ${exp.biomes}/7 · 圣殿 ${exp.shrines}/${exp.shrinesTotal} · 宝箱 ${exp.chests}/${exp.chestsTotal} · 挑战 ${exp.challenges}/${exp.challengesTotal} · 遗物 ${exp.relics}/${RELICS.length}</span>
    </div>
    <div class="bar"><div class="bar-fill" style="width:${exp.pct}%;background:linear-gradient(90deg,#38bdf8,#5ef2a8,#ffd166)"></div></div>
    <div class="milestone-row">${msHtml}</div>`;
  for (const btn of sumEl.querySelectorAll('[data-ms]')) {
    btn.onclick = () => { if (claimMilestone(G, Number(btn.dataset.ms))) { saveGame(G); renderBookModal(); } };
  }

  bioEl.innerHTML = Object.values(BIOMES).map((b) => {
    const found = R.codex.biomes.includes(b.id);
    return `<span class="bchip ${found ? 'found' : ''}">${found ? '✓ ' : '? '}${b.name}</span>`;
  }).join('');

  monEl.innerHTML = CODEX_MONSTERS.map((m) => {
    const kills = R.codex.kills[m.id] || 0;
    return `
      <div class="codex-card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px">
          <span style="font-weight:800;color:${kills > 0 ? '#ffe9b0' : '#7f98ac'}">${m.icon} ${m.name} <small style="color:#9fc2d8">[${m.tag}]</small></span>
          <span style="color:#5ef2a8;font-weight:700">击败 ${kills}</span>
        </div>
        <div style="color:#a8c5d8;line-height:1.45">${m.tip}</div>
      </div>`;
  }).join('');
}

/* ---------- 篝火营地：流浪商人商铺 & 悬赏 ---------- */
let currentCamp = null;
function renderCampShop() {
  if (!G.rpg || !G.quest) return;
  const R = G.rpg, q = G.quest;
  const titleEl = document.getElementById('campShopTitle');
  if (titleEl) titleEl.textContent = `🔥 ${currentCamp?.name || '篝火营地'} · 流浪商人`;
  const motesEl = document.getElementById('campMotes');
  if (motesEl) motesEl.textContent = `✦ ${q.moteCount} 光灵`;
  const potOwn = document.getElementById('shopPotionOwn');
  if (potOwn) potOwn.textContent = `（持有 ${R.potions}/9）`;
  const btnPot = document.getElementById('btnBuyPotion');
  if (btnPot) btnPot.disabled = q.moteCount < 4 || R.potions >= 9;
  const unownedLeft = RELICS.filter((r) => !R.ownedRelics.includes(r.id)).length;
  const btnRel = document.getElementById('btnBuyRelic');
  if (btnRel) {
    btnRel.textContent = unownedLeft > 0 ? '开启 ✦14' : '已集齐';
    btnRel.disabled = q.moteCount < 14 || unownedLeft <= 0;
  }

  const bBox = document.getElementById('campBountyBox');
  const b = getCurrentBounty(G);
  if (bBox && b) {
    const pct = Math.round((b.progress / b.target) * 100);
    bBox.innerHTML = `
      <div style="font-size:14px;font-weight:800;color:#fff3c4">${b.title}</div>
      <div style="color:#a8c5d8">进度：<b>${b.progress} / ${b.target}</b></div>
      <div class="bar thin" style="margin:6px 0"><div class="bar-fill" style="width:${pct}%;background:linear-gradient(90deg,#ffd166,#5ef2a8)"></div></div>
      <div style="color:#8affc1">奖励：✦${b.motes} 光灵 · +${b.xp} XP · 生命药水 ×1</div>
      <div style="margin-top:10px">
        <button class="tbtn" id="btnClaimBounty" ${b.ready ? '' : 'disabled'}>${b.ready ? '🎁 领取悬赏奖励' : '讨伐进行中…'}</button>
      </div>
      <div style="margin-top:8px;font-size:11px;color:#8fb4ca">已完成悬赏次数：${G.worldEvents?.bountyCompleted || 0}</div>`;
    const claimBtn = document.getElementById('btnClaimBounty');
    if (claimBtn) {
      claimBtn.onclick = () => { if (claimBounty(G)) { saveGame(G); renderCampShop(); } };
    }
  }
}

G.openCampShop = (camp) => {
  currentCamp = camp;
  toggleMapExpand(G, false);
  G.input.keys.clear();
  G.input.attackHeld = false;
  renderCampShop();
  setUiState('modal');
  showScreen('campScreen');
};

function setUiState(st) {
  G.state = st;
  if (document.body) document.body.dataset.state = st;
}

function toggleModal(screenId) {
  const el = document.getElementById(screenId);
  if (!el) return;
  const isOpen = el.classList.contains('show');
  if (isOpen) {
    hideScreens();
    setUiState('play');
  } else if (G.state === 'play' || G.state === 'pause' || G.state === 'modal') {
    toggleMapExpand(G, false);
    if (screenId === 'talentScreen') renderBookModal();
    G.input.keys.clear();
    G.input.attackHeld = false;
    setUiState('modal');
    showScreen(screenId);
  }
}

/* ---------- 输入 ---------- */
function setupInput() {
  const inp = G.input;
  addEventListener('keydown', (e) => {
    if (e.repeat) return;
    ensureAudio();
    if (e.code === 'Escape') {
      if (G.state === 'modal') { hideScreens(); setUiState('play'); return; }
      if (G.quest?.mapExpanded) { toggleMapExpand(G, false); return; }
      togglePause();
      return;
    }
    if (e.code === 'KeyU' && (G.state === 'play' || G.state === 'modal')) {
      toggleModal('talentScreen');
      return;
    }
    if (e.code === 'KeyH' && (G.state === 'play' || G.state === 'modal')) {
      toggleModal('helpScreen');
      return;
    }
    if (G.state !== 'play') return;
    if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    inp.keys.add(e.code);
    if (e.code === 'Space') inp.jumpPressed = true;
    if (e.code === 'KeyE') inp.usePressed = true;
    if (e.code === 'KeyJ') inp.attackPressed = true;
    if (e.code === 'KeyQ') useSkill(G, 'whirl');
    if (e.code === 'KeyK') useSkill(G, 'dash');
    if (e.code === 'KeyV') useSkill(G, 'heal');
    if (e.code === 'KeyT') useSkill(G, 'slam');
    if (e.code === 'KeyR') useSkill(G, 'ult');
    if (e.code === 'KeyB') toggleMount(G);
    if (e.code === 'KeyG') usePotion(G);
    if (e.code === 'KeyN') toggleBgm(G);
    if (e.code === 'KeyL') toggleLantern(G);
    if (e.code === 'KeyM') toggleMapExpand(G);
    if (e.code === 'Tab' || e.code === 'KeyC') {
      e.preventDefault();
      const ids = ['swordsman', 'ranger', 'mage'];
      const next = ids[(ids.indexOf(G.rpg?.classId || 'swordsman') + 1) % ids.length];
      setClass(G, next);
      syncClassCards(next);
    }
    if (e.code === 'Digit1') { setClass(G, 'swordsman'); syncClassCards('swordsman'); }
    if (e.code === 'Digit2') { setClass(G, 'ranger'); syncClassCards('ranger'); }
    if (e.code === 'Digit3') { setClass(G, 'mage'); syncClassCards('mage'); }
    if (e.code === 'KeyF') { saveGame(G); G.hud.toast('冒险已保存', 1800); }
  });
  addEventListener('keyup', (e) => { inp.keys.delete(e.code); });
  addEventListener('blur', () => {
    inp.keys.clear(); inp.attackHeld = false; inp.dragging = false;
    if (G.state === 'play') togglePause(true);
  });

  const cv = G.renderer.domElement;
  let lmbHoldTimer = null;
  let lmbHoldActivated = false;
  cv.addEventListener('mousedown', (e) => {
    ensureAudio();
    if (G.state !== 'play') return;
    if (e.button === 0 || e.button === 2) {
      inp.dragging = true;
      inp.dragBtn = e.button;
      inp.downX = inp.lastX = e.clientX;
      inp.downY = inp.lastY = e.clientY;
      inp.downT = performance.now();
    }
    if (e.button === 0) {
      // 左键防拖动误触：延迟 165ms 仍未拖动才进入长按蓄力（游侠拉弓），轻点则在 mouseup 触发攻击
      lmbHoldActivated = false;
      clearTimeout(lmbHoldTimer);
      lmbHoldTimer = setTimeout(() => {
        if (inp.dragging && inp.dragBtn === 0 && G.state === 'play') {
          lmbHoldActivated = true;
          inp.attackHeld = true;
          inp.attackPressed = true;
        }
      }, 165);
    }
  });
  addEventListener('mouseup', (e) => {
    if (e.button === 0) {
      clearTimeout(lmbHoldTimer);
      inp.attackHeld = false;
      if (inp.dragBtn === 0 && G.state === 'play' && !lmbHoldActivated) {
        const moved = Math.hypot(e.clientX - inp.downX, e.clientY - inp.downY);
        const dur = performance.now() - inp.downT;
        if (moved < 8 && dur < 280) inp.attackPressed = true;
      }
      lmbHoldActivated = false;
    }
    // 右键轻点（未拖动视角）才释放 K 技能，旋转视角不再误触技能！
    if (e.button === 2 && inp.dragBtn === 2 && G.state === 'play') {
      const moved = Math.hypot(e.clientX - inp.downX, e.clientY - inp.downY);
      const dur = performance.now() - inp.downT;
      if (moved < 8 && dur < 260) useSkill(G, 'dash');
    }
    if (e.button === inp.dragBtn) {
      inp.dragging = false;
      inp.dragBtn = -1;
    }
  });
  addEventListener('mousemove', (e) => {
    if (!inp.dragging || G.state !== 'play') return;
    const dx = e.clientX - inp.lastX, dy = e.clientY - inp.lastY;
    inp.lastX = e.clientX; inp.lastY = e.clientY;
    if (inp.dragBtn === 0 && !lmbHoldActivated) {
      const moved = Math.hypot(e.clientX - inp.downX, e.clientY - inp.downY);
      if (moved >= 8) clearTimeout(lmbHoldTimer); // 确认为拖动旋转视角，取消攻击判定
    }
    const sens = G.settings ? G.settings.mouseSens : 1.0;
    const c = G.camera3;
    c.yaw -= dx * 0.0052 * sens;
    c.pitch = Math.max(0.06, Math.min(1.25, c.pitch + dy * 0.004 * sens));
  });
  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  cv.addEventListener('wheel', (e) => {
    if (G.state !== 'play') return;
    const c = G.camera3;
    c.dist = Math.max(4.5, Math.min(15, c.dist + e.deltaY * 0.008));
    e.preventDefault();
  }, { passive: false });
}

function togglePause(force) {
  if (G.state === 'play' || (force && G.state === 'play')) {
    toggleMapExpand(G, false);
    G.input.keys.clear();
    G.input.attackHeld = false;
    setUiState('pause');
    showScreen('pauseScreen');
  } else if (G.state === 'pause') {
    setUiState('play');
    hideScreens();
  }
}

/* ---------- 屏幕切换 ---------- */
function showScreen(id) {
  hideScreens();
  const el = document.getElementById(id);
  if (el) el.classList.add('show');
}
function hideScreens() {
  for (const el of document.querySelectorAll('.screen')) el.classList.remove('show');
}

G.setState = (state) => {
  setUiState(state);
  if (state === 'dead') {
    toggleMapExpand(G, false);
    G.input.attackHeld = false;
    showScreen('deathScreen');
  } else if (state === 'victory') {
    toggleMapExpand(G, false);
    const q = G.quest;
    document.getElementById('vStats').innerHTML =
      `用时 ${Math.floor(q.playtime / 60)} 分 ${Math.floor(q.playtime % 60)} 秒 · 等级 ${G.rpg.level} · 光灵 ${q.moteCount} · 击败 ${q.kills}（首领 ${q.bossKills || 0}/3）· 总分 ${q.score}`;
    showScreen('victoryScreen');
    G.sfx && G.sfx('beacon');
    clearSave();
  }
};

/* ---------- 启动 ---------- */
async function boot() {
  setupHud();
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.8));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.98;
  document.getElementById('glCanvas').appendChild(renderer.domElement);
  G.renderer = renderer;

  const applySettings = () => {
    const s = G.settings;
    const pr = s.quality === 'low' ? 1.0 : (s.quality === 'high' ? Math.min(devicePixelRatio, 2.0) : Math.min(devicePixelRatio, 1.5));
    renderer.setPixelRatio(pr);
    renderer.shadowMap.enabled = s.quality !== 'low';
    setBgmVolume(s.bgmVol);
    saveSettings(s);
  };
  applySettings();
  G.autoSave = () => saveGame(G, true);

  G.scene = new THREE.Scene();
  G.camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.1, 3200);

  await preloadGLB(['hero', 'slime', 'golem', 'guardian_slime', 'guardian_golem', 'shrine', 'beacon']);

  initWorld(G);
  initPlayer(G);
  initCombat(G);
  initQuests(G);
  initRpg(G);
  initWorldEvents(G);
  initBgm(() => audioCtx);
  const bgmBtn = document.getElementById('btnToggleBgm');
  if (bgmBtn) bgmBtn.textContent = isBgmMuted() ? '🔇' : '🎵';
  setupInput();

  addEventListener('resize', () => {
    G.camera.aspect = innerWidth / innerHeight;
    G.camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  /* 标题屏 & 暂停屏职业选择 */
  for (const card of document.querySelectorAll('#classGrid .class-card')) {
    card.onclick = () => syncClassCards(card.dataset.class);
  }
  for (const card of document.querySelectorAll('#pauseClassGrid .class-card')) {
    card.onclick = () => {
      syncClassCards(card.dataset.class);
      setClass(G, card.dataset.class);
    };
  }
  /* HUD 快捷职业切换胶囊 + 点击技能槽释放 */
  for (const pill of document.querySelectorAll('#hudClassPills .cpill')) {
    pill.onclick = () => {
      if (G.state !== 'play') return;
      ensureAudio();
      setClass(G, pill.dataset.c);
      syncClassCards(pill.dataset.c);
    };
  }
  for (const slot of document.querySelectorAll('#skillBar .skill[data-skill]')) {
    slot.onclick = () => {
      if (G.state !== 'play') return;
      ensureAudio();
      useSkill(G, slot.dataset.skill);
    };
  }
  const slotPot = document.getElementById('slot_potion');
  if (slotPot) slotPot.onclick = () => { if (G.state === 'play') { ensureAudio(); usePotion(G); } };
  const slotMnt = document.getElementById('slot_mount');
  if (slotMnt) slotMnt.onclick = () => { if (G.state === 'play') { ensureAudio(); toggleMount(G); } };

  for (const tab of document.querySelectorAll('#bookTabs .mtab')) {
    tab.onclick = () => switchBookTab(tab.dataset.tab);
  }
  document.getElementById('btnToggleBgm').onclick = () => { ensureAudio(); toggleBgm(G); };
  document.getElementById('btnCloseCamp').onclick = () => toggleModal('campScreen');
  document.getElementById('btnBuyPotion').onclick = () => {
    if (G.quest.moteCount >= 4 && G.rpg.potions < 9) {
      G.quest.moteCount -= 4;
      G.rpg.potions++;
      G.sfx && G.sfx('collect');
      saveGame(G);
      renderCampShop();
    }
  };
  document.getElementById('btnBuyRelic').onclick = () => {
    if (G.quest.moteCount >= 14) {
      const got = grantRandomRelic(G, '秘境遗物匣');
      if (got) {
        G.quest.moteCount -= 14;
        saveGame(G);
        renderCampShop();
      }
    }
  };
  document.getElementById('btnCampRest').onclick = () => {
    G.player.hp = G.player.maxHp;
    G.player.stamina = G.player.maxStamina;
    addUlt(G, 20);
    G.sfx && G.sfx('heal');
    G.hud.toast('🔥 在篝火旁充分休憩，状态已恢复！', 2200);
    renderCampShop();
  };

  document.getElementById('btnStart').onclick = () => {
    ensureAudio();
    if (hasSave()) {
      const info = getSaveSummary();
      const box = document.getElementById('confirmSaveInfo');
      if (box && info) {
        box.innerHTML = `检测到已有冒险进度：<b>Lv.${info.level}</b> · 已唤醒 <b>${info.shrines}/5</b> 座圣殿 · ✦ ${info.motes} 光灵<br>最近保存：${info.savedAt}<br><span style="color:#fda4af">开始新冒险将覆盖此存档，确定继续吗？</span>`;
      }
      showScreen('confirmNewScreen');
      return;
    }
    startGame(false, selectedClass);
  };
  document.getElementById('btnConfirmOverwrite').onclick = () => { ensureAudio(); startGame(false, selectedClass); };
  document.getElementById('btnCancelOverwrite').onclick = () => showScreen('titleScreen');

  /* 游戏设置面板同步与交互 */
  const syncSettingsUI = () => {
    const s = G.settings;
    document.getElementById('optSfxVol').value = Math.round(s.sfxVol * 100);
    document.getElementById('lblSfxVol').textContent = `${Math.round(s.sfxVol * 100)}%`;
    document.getElementById('optBgmVol').value = Math.round(s.bgmVol * 100);
    document.getElementById('lblBgmVol').textContent = `${Math.round(s.bgmVol * 100)}%`;
    document.getElementById('optSens').value = Math.round(s.mouseSens * 100);
    document.getElementById('lblSens').textContent = `${s.mouseSens.toFixed(1)}×`;
    for (const b of document.querySelectorAll('#optQualityGroup .seg-btn')) b.classList.toggle('active', b.dataset.q === s.quality);
    for (const b of document.querySelectorAll('#optShakeGroup .seg-btn')) b.classList.toggle('active', (b.dataset.s === '1') === !!s.reduceShake);
  };
  syncSettingsUI();
  document.getElementById('optSfxVol').oninput = (e) => {
    G.settings.sfxVol = Number(e.target.value) / 100;
    document.getElementById('lblSfxVol').textContent = `${e.target.value}%`;
    applySettings();
  };
  document.getElementById('optBgmVol').oninput = (e) => {
    G.settings.bgmVol = Number(e.target.value) / 100;
    document.getElementById('lblBgmVol').textContent = `${e.target.value}%`;
    applySettings();
  };
  document.getElementById('optSens').oninput = (e) => {
    G.settings.mouseSens = Number(e.target.value) / 100;
    document.getElementById('lblSens').textContent = `${G.settings.mouseSens.toFixed(1)}×`;
    applySettings();
  };
  for (const b of document.querySelectorAll('#optQualityGroup .seg-btn')) {
    b.onclick = () => { G.settings.quality = b.dataset.q; syncSettingsUI(); applySettings(); };
  }
  for (const b of document.querySelectorAll('#optShakeGroup .seg-btn')) {
    b.onclick = () => { G.settings.reduceShake = b.dataset.s === '1'; syncSettingsUI(); applySettings(); };
  }
  document.getElementById('btnOpenSettings').onclick = () => { syncSettingsUI(); toggleModal('settingsScreen'); };
  document.getElementById('btnPauseSettings').onclick = () => { syncSettingsUI(); toggleModal('settingsScreen'); };
  document.getElementById('btnCloseSettings').onclick = () => toggleModal('settingsScreen');
  document.getElementById('btnDoneSettings').onclick = () => toggleModal('settingsScreen');

  // 页面退出或切入后台时自动保存进度
  addEventListener('beforeunload', () => { if (G.state === 'play' || G.state === 'pause' || G.state === 'modal') saveGame(G, false); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && (G.state === 'play' || G.state === 'pause' || G.state === 'modal')) saveGame(G, true);
  });
  const btnContinue = document.getElementById('btnContinue');
  if (hasSave()) {
    btnContinue.style.display = 'inline-block';
    btnContinue.onclick = () => { ensureAudio(); startGame(true); };
  }
  document.getElementById('minimap').onclick = (e) => { if (G.state === 'play') handleMinimapClick(G, e.clientX, e.clientY); };
  document.getElementById('btnMapExpand').onclick = () => { if (G.state === 'play') toggleMapExpand(G); };
  document.getElementById('btnZoomIn').onclick = () => { if (G.state === 'play') cycleMapZoom(G, 1); };
  document.getElementById('btnZoomOut').onclick = () => { if (G.state === 'play') cycleMapZoom(G, -1); };
  document.getElementById('btnOpenTalents').onclick = () => { ensureAudio(); toggleModal('talentScreen'); };
  document.getElementById('btnCloseTalents').onclick = () => toggleModal('talentScreen');
  document.getElementById('btnPauseTalents').onclick = () => { ensureAudio(); toggleModal('talentScreen'); };
  document.getElementById('btnOpenHelp').onclick = () => toggleModal('helpScreen');
  document.getElementById('btnCloseHelp').onclick = () => toggleModal('helpScreen');
  document.getElementById('btnResume').onclick = () => togglePause();
  document.getElementById('btnPauseSave').onclick = () => { saveGame(G); G.hud.toast('冒险已保存', 1800); };
  document.getElementById('btnRespawn').onclick = () => { respawn(G); setUiState('play'); hideScreens(); };
  document.getElementById('btnAgain').onclick = () => location.reload();

  setUiState('title');
  showScreen('titleScreen');
  document.getElementById('loadingScreen').style.display = 'none';

  let last = performance.now();
  renderer.setAnimationLoop(() => {
    const now = performance.now();
    const rawDt = Math.min(0.05, (now - last) / 1000);
    let dt = rawDt;
    if (G.hitstop > 0) { G.hitstop -= rawDt; dt = rawDt * 0.06; }   // 命中顿帧
    last = now;
    G.now = now / 1000;

    if (G.state === 'play') {
      updatePlayer(G, dt);
      updateCombat(G, dt);
      for (let i = G.events.length - 1; i >= 0; i--) {
        if (G.events[i].type === 'playerAttack') playerAttackHits(G, G.events[i].heavy);
        G.events.splice(i, 1);
      }
      updateQuests(G, dt);
      updateRpg(G, dt);                 // 宝箱提示需覆盖圣殿提示，且必须在清除按键之前
      updateWorldEvents(G, dt);         // 篝火商人、滑翔风环、战斗试炼碑交互
      G.input.jumpPressed = false;
      G.input.attackPressed = false;
      G.input.usePressed = false;
      syncHud(dt);
      drawMinimap(G);
    }
    if (G.state === 'play' || G.state === 'title' || G.state === 'pause' || G.state === 'modal') {
      updateWorld(G, (G.state === 'pause' || G.state === 'modal') ? 0 : dt);
      updateBgm(G, rawDt);
    }
    updateVfx(G, (G.state === 'pause' || G.state === 'modal') ? 0 : rawDt);
    updateCamera(G, rawDt);
    renderer.render(G.scene, G.camera);
  });
}

function startGame(continueSave, classId = 'swordsman') {
  hideScreens();
  if (continueSave) {
    loadGame(G);
    syncClassCards(G.rpg?.classId || 'swordsman');
    G.hud.toast('欢迎回来，六境之风仍在吹拂。', 3200);
  } else {
    clearSave();
    setClass(G, classId, true, true);
    syncClassCards(classId);
    const cls = CLASSES[classId] || CLASSES.swordsman;
    G.hud.toast(`以「${cls.name}」踏入风之谷 · R 终极奥义 · U 光灵祝福 · M 大地图传送 · H 玩法指南`, 6200);
  }
  const b = getBiomeAt(G.player.group.position.x, G.player.group.position.z);
  G.quest.currentBiomeId = b.id;
  G.quest.currentBiome = b;
  G.hud.showBiomeBanner(b);
  setUiState('play');
}

boot().catch((err) => {
  console.error(err);
  const el = document.getElementById('loadingScreen');
  if (el) el.innerHTML = `<div class="loading-text">加载失败：${err.message}<br>请刷新重试</div>`;
});
