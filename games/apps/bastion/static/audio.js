/**
 * Tactical Sci-Fi Web Audio Synthesizer for AETHER BASTION 3D.
 * Warm hall reverb + dynamics compressor: clean build/upgrade chimes, crisp pulse shots,
 * mortar explosions, cryo freeze crystals, orbital ion beam roar, and relic fanfare.
 */
export class BastionAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.reverb = null;
    this.noiseBuf = null;
    this.enabled = true;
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

      const rate = this.ctx.sampleRate;
      const rLen = Math.floor(rate * 1.6);
      const imp = this.ctx.createBuffer(2, rLen, rate);
      for (let ch = 0; ch < 2; ch++) {
        const d = imp.getChannelData(ch);
        for (let i = 0; i < rLen; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / rLen, 2.8) * 0.32;
      }
      this.reverb = this.ctx.createConvolver();
      this.reverb.buffer = imp;
      const rg = this.ctx.createGain();
      rg.gain.value = 0.38;
      this.reverb.connect(rg).connect(this.master);

      const nLen = Math.floor(rate * 1.0);
      this.noiseBuf = this.ctx.createBuffer(1, nLen, rate);
      const nd = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < nLen; i++) nd[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.enabled ? 0.34 : 0, this.ctx.currentTime, 0.05);
    }
    return this.enabled;
  }

  playBuild() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    [330, 495, 660].forEach((f, i) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = f;
      g.gain.setValueAtTime(0.14, now + i * 0.035);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.035 + 0.16);
      osc.connect(g).connect(this.master);
      g.connect(this.reverb);
      osc.start(now + i * 0.035);
      osc.stop(now + i * 0.035 + 0.18);
    });
  }

  playUpgrade() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    [440, 554.37, 659.25, 880].forEach((f, i) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      g.gain.setValueAtTime(0.15, now + i * 0.05);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.05 + 0.28);
      osc.connect(g).connect(this.master);
      g.connect(this.reverb);
      osc.start(now + i * 0.05);
      osc.stop(now + i * 0.05 + 0.3);
    });
  }

  playError() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(175, now);
    osc.frequency.linearRampToValueAtTime(115, now + 0.14);
    g.gain.setValueAtTime(0.2, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(g).connect(this.master);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  playPulseShot(heavy = false) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(heavy ? 640 : 920 + Math.random() * 140, now);
    osc.frequency.exponentialRampToValueAtTime(heavy ? 120 : 260, now + (heavy ? 0.14 : 0.06));
    g.gain.setValueAtTime(heavy ? 0.14 : 0.065, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.16 : 0.07));
    osc.connect(g).connect(this.master);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  playMortarBoom() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const sub = this.ctx.createOscillator();
    const sg = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(125, now);
    sub.frequency.exponentialRampToValueAtTime(30, now + 0.36);
    sg.gain.setValueAtTime(0.3, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    sub.connect(sg).connect(this.master);
    sg.connect(this.reverb);
    sub.start(now);
    sub.stop(now + 0.4);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(1100, now);
    flt.frequency.exponentialRampToValueAtTime(140, now + 0.32);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.18, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    src.connect(flt).connect(ng).connect(this.master);
    src.start(now);
    src.stop(now + 0.35);
  }

  playCryo() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    [1318.5, 1760].forEach((f, i) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + i * 0.03);
      g.gain.setValueAtTime(0.06, now + i * 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.03 + 0.2);
      osc.connect(g).connect(this.reverb);
      osc.start(now + i * 0.03);
      osc.stop(now + i * 0.03 + 0.22);
    });
  }

  playOrbitalStrike() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    // Huge deep ion skybeam drop
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(280, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.95);
    g.gain.setValueAtTime(0.45, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.0);
    osc.connect(g).connect(this.master);
    g.connect(this.reverb);
    osc.start(now);
    osc.stop(now + 1.05);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(1400, now);
    flt.frequency.exponentialRampToValueAtTime(160, now + 0.85);
    flt.Q.value = 1.6;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.32, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
    src.connect(flt).connect(ng).connect(this.reverb);
    ng.connect(this.master);
    src.start(now);
    src.stop(now + 0.92);
  }

  playWaveStart() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    [220, 293.66, 329.63].forEach((f, i) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = f;
      g.gain.setValueAtTime(0.14, now + i * 0.09);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.09 + 0.45);
      osc.connect(g).connect(this.reverb);
      osc.connect(g).connect(this.master);
      osc.start(now + i * 0.09);
      osc.stop(now + i * 0.09 + 0.48);
    });
  }

  playRelic() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      g.gain.setValueAtTime(0.14, now + i * 0.055);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.055 + 0.35);
      osc.connect(g).connect(this.reverb);
      osc.connect(g).connect(this.master);
      osc.start(now + i * 0.055);
      osc.stop(now + i * 0.055 + 0.38);
    });
  }
}
