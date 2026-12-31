/**
 * Crisp Mechanical + Neon Arcade Web Audio Synthesizer for CYBER PINBALL 3D.
 * Solenoid flipper clacks, musical pop-bumper bells, slingshot snaps, spinner ticks,
 * plunger spring release, and euphoric Multiball Frenzy fanfare with stereo reverb!
 */
export class PinballAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.reverb = null;
    this.noiseBuf = null;
    this.enabled = true;
    this.bumperNote = 0;
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();

      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -12;
      comp.ratio.value = 4;
      comp.connect(this.ctx.destination);

      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? 0.36 : 0;
      this.master.connect(comp);

      // Clean bright arcade hall reverb
      const rate = this.ctx.sampleRate;
      const revLen = Math.floor(rate * 1.3);
      const imp = this.ctx.createBuffer(2, revLen, rate);
      for (let ch = 0; ch < 2; ch++) {
        const d = imp.getChannelData(ch);
        for (let i = 0; i < revLen; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / revLen, 3.0) * 0.3;
      }
      this.reverb = this.ctx.createConvolver();
      this.reverb.buffer = imp;
      const rg = this.ctx.createGain();
      rg.gain.value = 0.38;
      this.reverb.connect(rg).connect(this.master);

      const nLen = Math.floor(rate * 0.5);
      this.noiseBuf = this.ctx.createBuffer(1, nLen, rate);
      const nd = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < nLen; i++) nd[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.enabled ? 0.36 : 0, this.ctx.currentTime, 0.04);
    }
    return this.enabled;
  }

  // Crisp mechanical solenoid flipper thump
  playFlipper(up = true) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(up ? 190 : 120, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.055);
    g.gain.setValueAtTime(up ? 0.28 : 0.12, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(g).connect(this.master);
    osc.start(now);
    osc.stop(now + 0.065);

    if (up) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const flt = this.ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.value = 1800;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.14, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.025);
      src.connect(flt).connect(ng).connect(this.master);
      src.start(now);
      src.stop(now + 0.03);
    }
  }

  // Musical neon pop-bumper bell + warm thump
  playBumper() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
    const f = scale[this.bumperNote % scale.length];
    this.bumperNote++;

    // Punchy pop solenoid
    const thump = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(165, now);
    thump.frequency.exponentialRampToValueAtTime(48, now + 0.09);
    tg.gain.setValueAtTime(0.32, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    thump.connect(tg).connect(this.master);
    thump.start(now);
    thump.stop(now + 0.11);

    // Sparkling harmonic chime
    [f, f * 2.0].forEach((freq, i) => {
      const bell = this.ctx.createOscillator();
      const bg = this.ctx.createGain();
      bell.type = 'sine';
      bell.frequency.value = freq;
      bg.gain.setValueAtTime(i === 0 ? 0.2 : 0.07, now);
      bg.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      bell.connect(bg).connect(this.master);
      bg.connect(this.reverb);
      bell.start(now);
      bell.stop(now + 0.3);
    });
  }

  playSlingshot() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(860, now + 0.07);
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(g).connect(this.master);
    g.connect(this.reverb);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  playTarget(count = 1) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const base = 440 * Math.pow(1.18, count);
    [base, base * 1.25, base * 1.5].forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      g.gain.setValueAtTime(0.16, now + idx * 0.045);
      g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.045 + 0.26);
      osc.connect(g).connect(this.master);
      g.connect(this.reverb);
      osc.start(now + idx * 0.045);
      osc.stop(now + idx * 0.045 + 0.28);
    });
  }

  playSpinner() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 1180 + Math.random() * 240;
    g.gain.setValueAtTime(0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    osc.connect(g).connect(this.reverb);
    osc.connect(g).connect(this.master);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  playLaunch(power = 0.8) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(420 + power * 360, now + 0.18);
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(g).connect(this.master);
    g.connect(this.reverb);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  playMultiball() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98];
    notes.forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = f;
      g.gain.setValueAtTime(0.18, now + idx * 0.06);
      g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.06 + 0.45);
      osc.connect(g).connect(this.master);
      g.connect(this.reverb);
      osc.start(now + idx * 0.06);
      osc.stop(now + idx * 0.06 + 0.48);
    });
  }

  playDrain() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const notes = [392.0, 329.63, 261.63, 196.0];
    notes.forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      g.gain.setValueAtTime(0.16, now + idx * 0.09);
      g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.09 + 0.24);
      osc.connect(g).connect(this.master);
      g.connect(this.reverb);
      osc.start(now + idx * 0.09);
      osc.stop(now + idx * 0.09 + 0.26);
    });
  }
}
