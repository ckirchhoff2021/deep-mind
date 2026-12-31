/* 云野纪 · WINDVALE — 主引擎
 * 启动流程、游戏状态机、输入、HUD 同步、合成音效、主循环。
 */
import * as THREE from 'three';
import { preloadGLB } from './assets.js';
import { initWorld, updateWorld } from './world.js';
import { initPlayer, updatePlayer, updateCamera, respawn, useSkill, toggleLantern, SKILLS } from './player.js';
import { updateVfx } from './vfx.js';
import { initRpg, updateRpg, xpNeed, weaponName, setClass, setWeaponMode, toggleWeaponMode, CLASSES, MAX_LEVEL } from './rpg.js';
import { initCombat, updateCombat, playerAttackHits, aoeAttack, burst } from './combat.js';
import { initQuests, updateQuests, drawMinimap, toggleMapExpand, cycleMapZoom, saveGame, loadGame, hasSave, clearSave } from './quest.js';

/* ---------- 全局状态 ---------- */
const G = {
  state: 'loading',       // loading | title | play | pause | dead | victory
  scene: null, camera: null, renderer: null,
  input: {
    keys: new Set(),
    jumpPressed: false, attackPressed: false, usePressed: false,
    dragging: false, lastX: 0, lastY: 0,
  },
  events: [],
  enemies: [], particles: [],
  now: 0,
  hud: {},
  sfx: null,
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
  const t0 = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
  gain.gain.setValueAtTime(vol, t0);
  gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  osc.connect(gain).connect(audioCtx.destination);
  osc.start(t0); osc.stop(t0 + dur + 0.02);
}
const _sfxLast = {};
const SFX_MIN_GAP = { land: 0.35, jump: 0.2, swing: 0.15, hit: 0.05 };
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
    case 'hurt': tone(160, 0.25, 'sawtooth', 0.12, -90); break;
    case 'kill': tone(440, 0.2, 'triangle', 0.12, 260); break;
    case 'collect': tone(880, 0.14, 'sine', 0.12, 420); setTimeout(() => tone(1320, 0.16, 'sine', 0.1, 200), 70); break;
    case 'channel': tone(330, 0.4, 'sine', 0.07, 120); break;
    case 'activate': [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.5, 'sine', 0.12), i * 110)); break;
    case 'beacon': [392, 523, 659, 784, 1047, 1319].forEach((f, i) => setTimeout(() => tone(f, 0.7, 'triangle', 0.12), i * 130)); break;
    case 'whirl': tone(360, 0.3, 'sawtooth', 0.1, -200); tone(720, 0.25, 'sine', 0.08, 300); break;
    case 'dash': tone(240, 0.22, 'sine', 0.12, 500); break;
    case 'heal': [660, 880, 1100].forEach((f, i) => setTimeout(() => tone(f, 0.3, 'sine', 0.1), i * 90)); break;
    case 'slam': tone(90, 0.4, 'sawtooth', 0.16, -50); tone(50, 0.5, 'square', 0.1); break;
    case 'fireball': tone(420, 0.16, 'sawtooth', 0.08, -220); break;
    case 'bow': tone(680, 0.09, 'triangle', 0.07, -420); break;
    case 'bolt': tone(760, 0.12, 'sine', 0.08, 320); break;
  }
};

/* ---------- HUD ---------- */
function setupHud() {
  const $ = (id) => document.getElementById(id);
  G.hud = {
    hpFill: $('hpFill'), stFill: $('stFill'), xpFill: $('xpFill'), lvlNum: $('lvlNum'), weaponNameEl: $('weaponName'), hpText: $('hpText'),
    bossBar: $('bossBar'), bossTitle: $('bossTitle'), bossHpText: $('bossHpText'), bossFill: $('bossFill'),
    crosshair: $('crosshair'), aimTag: $('aimTag'),
    questText: $('questText'), moteCount: $('moteCount'), scoreText: $('scoreText'),
    timeIcon: $('timeIcon'),
    prompt: $('prompt'), channelWrap: $('channelWrap'), channelFill: $('channelFill'),
    toastEl: $('toast'), vignette: $('vignette'),
    minimap: $('minimap'),
    floatLayer: $('floatLayer'),
    _toastTimer: null, _vignetteT: 0,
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
    setTimeout(() => el.remove(), 900);
  };
}

function syncHud(dt) {
  const P = G.player, h = G.hud;
  h.hpFill.style.width = `${(P.hp / P.maxHp) * 100}%`;
  h.stFill.style.width = `${(P.stamina / P.maxStamina) * 100}%`;
  const R = G.rpg;
  if (R) {
    const cls = CLASSES[R.classId] || CLASSES.swordsman;
    const icon = R.weaponMode === 'bow' ? '🏹' : (R.weaponMode === 'staff' ? '✦' : '⚔');
    h.lvlNum.textContent = R.level >= MAX_LEVEL ? `${R.level} MAX` : R.level;
    h.xpFill.style.width = R.level >= MAX_LEVEL ? '100%' : `${(R.xp / xpNeed(R.level)) * 100}%`;
    h.weaponNameEl.textContent = `${icon} ${weaponName(G)} · ${cls.name} [1/2/3切职业]`;
    h.hpText.textContent = `${Math.ceil(P.hp)}/${P.maxHp}`;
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
  }
  // 世界首领血条 HUD
  if (h.bossBar) {
    const b = G.activeBoss;
    if (b && b.group.visible && b.deadT < 0) {
      h.bossBar.style.display = 'block';
      h.bossTitle.textContent = `☠ ${b.name} · Lv.${b.level}`;
      h.bossHpText.textContent = `${Math.ceil(b.hp)} / ${Math.ceil(b.maxHp)}`;
      h.bossFill.style.width = `${Math.max(0, (b.hp / b.maxHp) * 100)}%`;
    } else {
      h.bossBar.style.display = 'none';
    }
  }
  // 技能冷却
  for (const k in SKILLS) {
    const el = document.getElementById('cd_' + k);
    if (el) el.style.height = `${(P.cds[k] / SKILLS[k].max) * 100}%`;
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

/* ---------- 输入 ---------- */
function setupInput() {
  const inp = G.input;
  addEventListener('keydown', (e) => {
    if (e.repeat) return;
    ensureAudio();
    if (e.code === 'Escape') { togglePause(); return; }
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
  addEventListener('blur', () => { inp.keys.clear(); if (G.state === 'play') togglePause(true); });

  const cv = G.renderer.domElement;
  cv.addEventListener('mousedown', (e) => {
    ensureAudio();
    if (G.state !== 'play') return;
    if (e.button === 0) inp.attackPressed = true;
    if (e.button === 2) useSkill(G, 'dash');
    if (e.button === 2 || e.button === 0) { inp.dragging = true; inp.lastX = e.clientX; inp.lastY = e.clientY; }
  });
  addEventListener('mouseup', () => { inp.dragging = false; });
  addEventListener('mousemove', (e) => {
    if (!inp.dragging || G.state !== 'play') return;
    const dx = e.clientX - inp.lastX, dy = e.clientY - inp.lastY;
    inp.lastX = e.clientX; inp.lastY = e.clientY;
    const c = G.camera3;
    c.yaw -= dx * 0.0052;
    c.pitch = Math.max(0.06, Math.min(1.25, c.pitch + dy * 0.004));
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
    G.state = 'pause';
    showScreen('pauseScreen');
  } else if (G.state === 'pause') {
    G.state = 'play';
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
  G.state = state;
  if (state === 'dead') {
    showScreen('deathScreen');
  } else if (state === 'victory') {
    const q = G.quest;
    document.getElementById('vStats').innerHTML =
      `用时 ${Math.floor(q.playtime / 60)} 分 ${Math.floor(q.playtime % 60)} 秒 · 等级 ${G.rpg.level} · 光灵 ${q.moteCount} · 击败 ${q.kills} · 总分 ${q.score}`;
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
  renderer.toneMappingExposure = 1.05;
  document.getElementById('glCanvas').appendChild(renderer.domElement);
  G.renderer = renderer;

  G.scene = new THREE.Scene();
  G.camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.1, 3200);

  await preloadGLB(['hero', 'slime', 'golem', 'guardian_slime', 'guardian_golem', 'shrine', 'beacon']);

  initWorld(G);
  initPlayer(G);
  initCombat(G);
  initQuests(G);
  initRpg(G);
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
  document.getElementById('btnStart').onclick = () => { ensureAudio(); startGame(false, selectedClass); };
  const btnContinue = document.getElementById('btnContinue');
  if (hasSave()) {
    btnContinue.style.display = 'inline-block';
    btnContinue.onclick = () => { ensureAudio(); startGame(true); };
  }
  document.getElementById('minimap').onclick = () => { if (G.state === 'play') toggleMapExpand(G); };
  document.getElementById('btnMapExpand').onclick = () => { if (G.state === 'play') toggleMapExpand(G); };
  document.getElementById('btnZoomIn').onclick = () => { if (G.state === 'play') cycleMapZoom(G, 1); };
  document.getElementById('btnZoomOut').onclick = () => { if (G.state === 'play') cycleMapZoom(G, -1); };
  document.getElementById('btnResume').onclick = () => togglePause();
  document.getElementById('btnPauseSave').onclick = () => { saveGame(G); G.hud.toast('冒险已保存', 1800); };
  document.getElementById('btnRespawn').onclick = () => { respawn(G); G.state = 'play'; hideScreens(); };
  document.getElementById('btnAgain').onclick = () => location.reload();

  G.state = 'title';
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
      // 攻击事件 → 判定（第三段重劈伤害 +35% 并带轻微顿帧）
      for (let i = G.events.length - 1; i >= 0; i--) {
        if (G.events[i].type === 'playerAttack') playerAttackHits(G, G.events[i].heavy);
        G.events.splice(i, 1);
      }
      updateQuests(G, dt);
      updateRpg(G, dt);                 // 宝箱提示需覆盖圣殿提示，且必须在清除按键之前
      G.input.jumpPressed = false;
      G.input.attackPressed = false;
      G.input.usePressed = false;
      syncHud(dt);
      drawMinimap(G);
    }
    if (G.state === 'play' || G.state === 'title' || G.state === 'pause') {
      updateWorld(G, G.state === 'pause' ? 0 : dt);
    }
    updateVfx(G, G.state === 'pause' ? 0 : rawDt);
    updateCamera(G, rawDt);
    renderer.render(G.scene, G.camera);
  });
}

function startGame(continueSave, classId = 'swordsman') {
  hideScreens();
  if (continueSave) {
    loadGame(G);
    G.hud.toast('欢迎回来，风继续吹。', 3200);
  } else {
    clearSave();
    setClass(G, classId, true);
    const cls = CLASSES[classId] || CLASSES.swordsman;
    G.hud.toast(`以「${cls.name}」踏入风之谷 —— 1/2/3 切换职业 · M 放大地图 · L 开关提灯`, 6200);
  }
  G.state = 'play';
}

boot().catch((err) => {
  console.error(err);
  const el = document.getElementById('loadingScreen');
  if (el) el.innerHTML = `<div class="loading-text">加载失败：${err.message}<br>请刷新重试</div>`;
});
