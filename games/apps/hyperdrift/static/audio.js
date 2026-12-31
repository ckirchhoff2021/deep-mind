/**
 * Modern Synthwave Music & Crisp Arcade SFX Synthesizer for HYPERDRIFT 3D.
 * Built with DynamicsCompressor, stereo reverb send, kick/hi-hat/bass/arp groove,
 * and clean tactile SFX (lasers, homing missiles, barrel roll deflect, near-miss, glass shatter).
 */
export class GameAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.reverb = null;
    this.enabled = true;
    this.step = 0;
    this.beatTimer = 0;
    this.noiseBuf = null;
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();

      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -12;
      comp.ratio.value = 4.5;
      comp.connect(this.ctx.destination);

      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? 0.34 : 0;
      this.master.connect(comp);

      // Stereo room reverb for lush synthwave depth
      const rate = this.ctx.sampleRate;
      const revLen = Math.floor(rate * 1.6);
      const imp = this.ctx.createBuffer(2, revLen, rate);
      for (let ch = 0; ch < 2; ch++) {
        const d = imp.getChannelData(ch);
        for (let i = 0; i < revLen; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / revLen, 2.8) * 0.35;
      }
      this.reverb = this.ctx.createConvolver();
      this.reverb.buffer = imp;
      const revGain = this.ctx.createGain();
      revGain.gain.value = 0.35;
      this.reverb.connect(revGain).connect(this.master);

      // Reusable short noise buffer for percussion & whooshes
      const nLen = Math.floor(rate * 1.0);
      this.noiseBuf = this.ctx.createBuffer(1, nLen, rate);
      const nd = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < nLen; i++) nd[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.enabled ? 0.34 : 0, this.ctx.currentTime, 0.05);
    }
    return this.enabled;
  }

  playLaser(level = 1) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const flt = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    osc.type = 'triangle';
    const startF = 1150 + level * 140 + (Math.random() - 0.5) * 60;
    osc.frequency.setValueAtTime(startF, now);
    osc.frequency.exponentialRampToValueAtTime(240, now + 0.075);

    flt.type = 'lowpass';
    flt.frequency.value = 2600;

    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

    osc.connect(flt).connect(g).connect(this.master);
    osc.start(now);
    osc.stop(now + 0.085);
  }

  playMissile() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    // Airy rocket whoosh
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(1800, now);
    flt.frequency.exponentialRampToValueAtTime(420, now + 0.28);
    flt.Q.value = 2.4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    src.connect(flt).connect(g).connect(this.master);
    g.connect(this.reverb);
    src.start(now);
    src.stop(now + 0.32);

    // Crisp lock-on chirp
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(680, now);
    osc.frequency.exponentialRampToValueAtTime(1360, now + 0.09);
    og.gain.setValueAtTime(0.12, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(og).connect(this.master);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  playBarrelRoll() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(320, now);
    flt.frequency.exponentialRampToValueAtTime(1800, now + 0.16);
    flt.frequency.exponentialRampToValueAtTime(360, now + 0.36);
    flt.Q.value = 3.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.22, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    src.connect(flt).connect(g).connect(this.master);
    g.connect(this.reverb);
    src.start(now);
    src.stop(now + 0.4);
  }

  playDeflect() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    [880, 1318.5].forEach((f, i) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + i * 0.03);
      osc.frequency.exponentialRampToValueAtTime(f * 1.4, now + i * 0.03 + 0.12);
      g.gain.setValueAtTime(0.16, now + i * 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.03 + 0.18);
      osc.connect(g).connect(this.master);
      g.connect(this.reverb);
      osc.start(now + i * 0.03);
      osc.stop(now + i * 0.03 + 0.2);
    });
  }

  playNearMiss() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1240, now);
    osc.frequency.exponentialRampToValueAtTime(1860, now + 0.12);
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(g).connect(this.reverb);
    osc.connect(g).connect(this.master);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  playRing(combo = 1) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const scale = [440, 493.88, 523.25, 587.33, 659.25, 783.99, 880, 1046.5];
    const root = scale[Math.min(combo - 1, scale.length - 1)];
    [root, root * 1.25, root * 1.5].forEach((freq, i) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.032);
      g.gain.setValueAtTime(0.15, now + i * 0.032);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.032 + 0.28);
      osc.connect(g).connect(this.master);
      g.connect(this.reverb);
      osc.start(now + i * 0.032);
      osc.stop(now + i * 0.032 + 0.3);
    });
  }

  playExplosion(big = false) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const dur = big ? 0.95 : 0.28;

    // Warm punchy sub-bass impact
    const sub = this.ctx.createOscillator();
    const sg = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(big ? 115 : 155, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + dur);
    sg.gain.setValueAtTime(big ? 0.52 : 0.28, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + dur);
    sub.connect(sg).connect(this.master);
    sg.connect(this.reverb);
    sub.start(now);
    sub.stop(now + dur + 0.05);

    // Filtered debris burst
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(big ? 1600 : 2200, now);
    flt.frequency.exponentialRampToValueAtTime(180, now + dur);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(big ? 0.34 : 0.16, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(flt).connect(ng).connect(this.master);
    ng.connect(this.reverb);
    src.start(now);
    src.stop(now + dur + 0.05);

    // Sparkling crystal chime on small shatter
    if (!big) {
      const ch = this.ctx.createOscillator();
      const cg = this.ctx.createGain();
      ch.type = 'sine';
      ch.frequency.value = 980 + Math.random() * 480;
      cg.gain.setValueAtTime(0.06, now);
      cg.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      ch.connect(cg).connect(this.reverb);
      ch.start(now);
      ch.stop(now + 0.18);
    }
  }

  playDamage() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const flt = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.26);
    flt.type = 'lowpass';
    flt.frequency.value = 420;
    g.gain.setValueAtTime(0.42, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(flt).connect(g).connect(this.master);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  playPowerup() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.048);
      g.gain.setValueAtTime(0.14, now + idx * 0.048);
      g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.048 + 0.26);
      osc.connect(g).connect(this.master);
      g.connect(this.reverb);
      osc.start(now + idx * 0.048);
      osc.stop(now + idx * 0.048 + 0.28);
    });
  }

  playBossAlarm() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const t0 = now + i * 0.28;
      const osc = this.ctx.createOscillator();
      const flt = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(220, t0);
      osc.frequency.exponentialRampToValueAtTime(330, t0 + 0.16);
      flt.type = 'lowpass';
      flt.frequency.value = 900;
      g.gain.setValueAtTime(0.24, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.24);
      osc.connect(flt).connect(g).connect(this.master);
      g.connect(this.reverb);
      osc.start(t0);
      osc.stop(t0 + 0.25);
    }
  }

  tickMusic(dt, speedFactor, overdrive, boosting = false) {
    if (!this.enabled || !this.ctx) return;
    const stepDur = (overdrive ? 0.21 : 0.128) / Math.max(0.85, Math.min(1.3, speedFactor));
    this.beatTimer += dt;
    if (this.beatTimer < stepDur) return;
    this.beatTimer -= stepDur;

    const now = this.ctx.currentTime;
    const s = this.step % 32;
    this.step++;

    // Chord progression over 32 sixteenth-notes: Am -> F -> C -> G
    const bar = Math.floor(s / 8);
    const bassRoots = [55.0, 43.65, 65.41, 49.0];
    const arpChords = [
      [220.0, 261.63, 329.63, 440.0],
      [174.61, 220.0, 261.63, 349.23],
      [261.63, 329.63, 392.0, 523.25],
      [196.0, 246.94, 293.66, 392.0],
    ];

    // 1. Punchy synthwave kick on every 4th step
    if (s % 4 === 0) {
      const k = this.ctx.createOscillator();
      const kg = this.ctx.createGain();
      k.type = 'sine';
      k.frequency.setValueAtTime(125, now);
      k.frequency.exponentialRampToValueAtTime(38, now + 0.11);
      kg.gain.setValueAtTime(overdrive ? 0.14 : 0.24, now);
      kg.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      k.connect(kg).connect(this.master);
      k.start(now);
      k.stop(now + 0.14);
    }

    // 2. Soft crisp hi-hat on off-beats
    if (s % 2 === 1 && !overdrive) {
      const h = this.ctx.createBufferSource();
      h.buffer = this.noiseBuf;
      const hf = this.ctx.createBiquadFilter();
      hf.type = 'highpass';
      hf.frequency.value = 6500;
      const hg = this.ctx.createGain();
      hg.gain.setValueAtTime(0.038, now);
      hg.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
      h.connect(hf).connect(hg).connect(this.master);
      h.start(now);
      h.stop(now + 0.04);
    }

    // 3. Warm filtered rolling synth bass
    const bass = this.ctx.createOscillator();
    const bf = this.ctx.createBiquadFilter();
    const bg = this.ctx.createGain();
    bass.type = 'triangle';
    bass.frequency.setValueAtTime(bassRoots[bar] * (s % 2 === 0 ? 1 : 2), now);
    bf.type = 'lowpass';
    bf.frequency.setValueAtTime(overdrive ? 220 : boosting ? 680 : 460, now);
    bg.gain.setValueAtTime(0.14, now);
    bg.gain.exponentialRampToValueAtTime(0.001, now + stepDur * 0.92);
    bass.connect(bf).connect(bg).connect(this.master);
    bass.start(now);
    bass.stop(now + stepDur);

    // 4. Shimmering synthwave arpeggio pluck every 2 steps
    if (s % 2 === 0) {
      const notes = arpChords[bar];
      const note = notes[(s / 2) % notes.length];
      const arp = this.ctx.createOscillator();
      const ag = this.ctx.createGain();
      arp.type = 'sine';
      arp.frequency.setValueAtTime(note * (boosting ? 2 : 1), now);
      ag.gain.setValueAtTime(overdrive ? 0.045 : 0.072, now);
      ag.gain.exponentialRampToValueAtTime(0.001, now + stepDur * 1.7);
      arp.connect(ag).connect(this.reverb);
      arp.connect(ag).connect(this.master);
      arp.start(now);
      arp.stop(now + stepDur * 1.8);
    }
  }
}
