/* 云野纪 · WINDVALE — 动态程序化 WebAudio BGM 引擎
 * 零外部音频依赖：随昼夜与首领战状态在白天清风、夜晚星铃、首领史诗三种编曲间平滑切换。
 */

const DAY_SCALE = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];   // C5 五声大调
const NIGHT_SCALE = [440.0, 523.25, 587.33, 659.25, 783.99, 880.0];  // A4 五声小调
const BOSS_SCALE = [220.0, 261.63, 293.66, 329.63, 392.0, 440.0];    // 低沉紧迫小调

const DAY_CHORDS = [
  [130.81, 196.0, 261.63],   // C
  [196.0, 246.94, 293.66],   // G
  [110.0, 164.81, 220.0],    // Am
  [174.61, 220.0, 261.63],   // F
];
const NIGHT_CHORDS = [
  [110.0, 164.81, 220.0],    // Am
  [164.81, 196.0, 246.94],   // Em
  [174.61, 220.0, 261.63],   // F
  [146.83, 220.0, 293.66],   // Dm
];
const BOSS_BASS = [110.0, 110.0, 130.81, 146.83, 110.0, 98.0, 130.81, 123.47];

const DAY_MELODY = [0, 2, 3, 5, 3, 2, 1, 2, 4, 3, 2, 0, 1, 2, 3, -1];
const NIGHT_MELODY = [4, -1, 2, 3, -1, 0, 2, -1, 5, 3, -1, 2, 1, -1, 0, -1];
const BOSS_MELODY = [0, 3, 2, 4, 0, 5, 3, 2, 1, 3, 4, 5, 3, 2, 1, 0];

let _getCtx = null;
let _master = null;
let _muted = false;
let _volume = 0.22;
let _mode = 'day';
let _step = 0;
let _accum = 0;

export function setBgmVolume(v) {
  _volume = Math.max(0, Math.min(0.6, Number(v) * 0.32));
  if (_master && _getCtx && !_muted) {
    const ctx = _getCtx();
    if (ctx) _master.gain.setTargetAtTime(_volume, ctx.currentTime, 0.08);
  }
}

export function initBgm(getCtx) {
  _getCtx = getCtx;
  try {
    const saved = localStorage.getItem('windvale_bgm_muted');
    if (saved === '1') _muted = true;
  } catch { /* ignore */ }
}

export function isBgmMuted() { return _muted; }

export function toggleBgm(G) {
  _muted = !_muted;
  try { localStorage.setItem('windvale_bgm_muted', _muted ? '1' : '0'); } catch { /* ignore */ }
  if (_master && _getCtx) {
    const ctx = _getCtx();
    if (ctx) _master.gain.setTargetAtTime(_muted ? 0 : _volume, ctx.currentTime, 0.12);
  }
  const btn = document.getElementById('btnToggleBgm');
  if (btn) btn.textContent = _muted ? '🔇' : '🎵';
  if (G?.hud) G.hud.toast(_muted ? '背景音乐已静音（按 N 开启）' : '🎵 动态背景音乐已开启（按 N 切换）', 1800);
}

function ensureMaster(ctx) {
  if (_master) return _master;
  _master = ctx.createGain();
  _master.gain.value = _muted ? 0 : _volume;
  _master.connect(ctx.destination);
  return _master;
}

function playNote(ctx, dest, freq, dur, type, vol, attack = 0.02) {
  const t0 = ctx.currentTime;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  g.gain.setValueAtTime(0.0005, t0);
  g.gain.linearRampToValueAtTime(vol, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0005, t0 + dur);
  osc.connect(g).connect(dest);
  osc.start(t0);
  osc.stop(t0 + dur + 0.04);
}

function playKick(ctx, dest, vol = 0.28) {
  const t0 = ctx.currentTime;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(115, t0);
  osc.frequency.exponentialRampToValueAtTime(36, t0 + 0.16);
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.2);
  osc.connect(g).connect(dest);
  osc.start(t0);
  osc.stop(t0 + 0.22);
}

export function updateBgm(G, dt) {
  if (!_getCtx || _muted) return;
  const ctx = _getCtx();
  if (!ctx || ctx.state !== 'running') return;
  if (G.state !== 'play' && G.state !== 'title') return;

  const dest = ensureMaster(ctx);
  if (_master.gain.value < 0.005 && !_muted && _volume > 0) {
    _master.gain.setTargetAtTime(_volume, ctx.currentTime, 0.2);
  }

  const inBoss = !!(G.activeBoss && G.activeBoss.group.visible && G.activeBoss.deadT < 0)
    || !!(G.worldEvents && G.worldEvents.activeChallenge?.type === 'obelisk');
  const isNight = G.world && G.world.dayF < 0.36;
  const wantMode = inBoss ? 'boss' : (isNight ? 'night' : 'day');
  if (wantMode !== _mode) {
    _mode = wantMode;
    _accum = 0;
  }

  const stepDur = _mode === 'boss' ? 0.24 : (_mode === 'night' ? 0.62 : 0.44);
  _accum += dt;
  if (_accum < stepDur) return;
  _accum -= stepDur;

  const s = _step % 16;
  _step++;

  if (_mode === 'day') {
    if (s % 4 === 0) {
      const chord = DAY_CHORDS[Math.floor(s / 4) % DAY_CHORDS.length];
      for (const f of chord) playNote(ctx, dest, f, stepDur * 3.8, 'sine', 0.055, 0.25);
    }
    const idx = DAY_MELODY[s];
    if (idx >= 0) {
      playNote(ctx, dest, DAY_SCALE[idx], stepDur * 1.6, 'triangle', 0.085, 0.015);
      if (s % 2 === 0) playNote(ctx, dest, DAY_SCALE[idx] * 0.5, stepDur * 1.2, 'sine', 0.04, 0.02);
    }
  } else if (_mode === 'night') {
    if (s % 4 === 0) {
      const chord = NIGHT_CHORDS[Math.floor(s / 4) % NIGHT_CHORDS.length];
      for (const f of chord) playNote(ctx, dest, f, stepDur * 4.2, 'sine', 0.05, 0.45);
    }
    const idx = NIGHT_MELODY[s];
    if (idx >= 0) {
      playNote(ctx, dest, NIGHT_SCALE[idx] * 2, stepDur * 2.1, 'sine', 0.065, 0.02);
      playNote(ctx, dest, NIGHT_SCALE[idx], stepDur * 2.4, 'triangle', 0.04, 0.05);
    }
  } else {
    // 首领战：紧迫低鼓 + 锯齿低音脉冲 + 史诗弦乐琶音
    if (s % 2 === 0) playKick(ctx, dest, s % 4 === 0 ? 0.34 : 0.2);
    const bass = BOSS_BASS[Math.floor(s / 2) % BOSS_BASS.length];
    playNote(ctx, dest, bass, stepDur * 0.9, 'sawtooth', 0.065, 0.01);
    const idx = BOSS_MELODY[s];
    playNote(ctx, dest, BOSS_SCALE[idx] * 2, stepDur * 1.15, 'triangle', 0.085, 0.01);
    if (s % 4 === 0) playNote(ctx, dest, BOSS_SCALE[idx] * 3, stepDur * 1.6, 'sawtooth', 0.035, 0.02);
  }
}
