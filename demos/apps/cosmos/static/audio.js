/**
 * Cinematic Space Ambient Synthesizer for Cosmos Lab (Interstellar / Brian Eno inspired).
 * Features algorithmic stereo hall reverb, warm evolving harmonic pads, celestial glass chimes,
 * and deep cinematic sub-swell effects with zero harsh oscillator buzzing.
 */
export class CosmosAudio {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.master = null;
    this.reverb = null;
    this.padFilter = null;
    this.padVoices = [];
    this.chimeTimer = null;
    this.chordStep = 0;
    this.mode = 'blackhole';

    // Warm cinematic D-minor / Lydian voicings (Hz)
    this.chords = [
      [73.42, 146.83, 220.0, 261.63, 329.63],   // Dm9
      [65.41, 130.81, 196.0, 246.94, 329.63],   // Cmaj7
      [58.27, 116.54, 174.61, 220.0, 293.66],   // Bbmaj7
      [65.41, 130.81, 196.0, 220.0, 293.66],    // C6/9
    ];
    this.pentatonic = [587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];
  }

  toggle() {
    if (!this.enabled) {
      this._init();
      if (this.ctx.state === 'suspended') this.ctx.resume();
      this.master.gain.setTargetAtTime(0.42, this.ctx.currentTime, 0.8);
      this.enabled = true;
      this._startSequencer();
    } else {
      if (this.master && this.ctx) {
        this.master.gain.setTargetAtTime(0.0, this.ctx.currentTime, 0.45);
      }
      this.enabled = false;
      this._stopSequencer();
    }
    return this.enabled;
  }

  setMode(mode) {
    this.mode = mode;
    if (!this.enabled || !this.ctx || !this.padFilter) return;
    const cutoffMap = {
      blackhole: 420,
      galaxy: 780,
      collision: 620,
      supernova: 920,
      wormhole: 860,
      pulsar: 980,
      binary: 700,
    };
    this.padFilter.frequency.setTargetAtTime(cutoffMap[mode] || 650, this.ctx.currentTime, 0.9);
    this.playShimmer();
  }

  _createReverbImpulse(seconds = 4.2, decay = 2.6) {
    const rate = this.ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = this.ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const env = Math.pow(1 - i / len, decay);
        // Smooth velvet noise tail
        data[i] = (Math.random() * 2 - 1) * env * 0.48;
      }
    }
    return buf;
  }

  _init() {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx();

    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    comp.connect(this.ctx.destination);

    this.master = this.ctx.createGain();
    this.master.gain.value = 0.0;
    this.master.connect(comp);

    // Lush stereo hall reverb
    this.reverb = this.ctx.createConvolver();
    this.reverb.buffer = this._createReverbImpulse(4.4, 2.5);
    const revGain = this.ctx.createGain();
    revGain.gain.value = 0.72;
    this.reverb.connect(revGain).connect(this.master);

    // Warm low-pass bus for evolving pad voices
    this.padFilter = this.ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = 540;
    this.padFilter.Q.value = 0.9;

    const dryPad = this.ctx.createGain();
    dryPad.gain.value = 0.42;
    this.padFilter.connect(dryPad).connect(this.master);
    this.padFilter.connect(this.reverb);

    // Slow breathing LFO on pad filter
    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfo.frequency.value = 0.09;
    lfoGain.gain.value = 160;
    lfo.connect(lfoGain).connect(this.padFilter.frequency);
    lfo.start();

    // 5 lush detuned stereo voices (soft sine + triangle blend)
    const initial = this.chords[0];
    initial.forEach((freq, i) => {
      const oscA = this.ctx.createOscillator();
      const oscB = this.ctx.createOscillator();
      oscA.type = i === 0 ? 'sine' : 'triangle';
      oscB.type = 'sine';
      oscA.frequency.value = freq;
      oscB.frequency.value = freq * (1 + (i % 2 === 0 ? 0.0035 : -0.0035));

      const pan = this.ctx.createStereoPanner();
      pan.pan.value = (i - 2) * 0.34;

      const vGain = this.ctx.createGain();
      vGain.gain.value = i === 0 ? 0.16 : 0.075;

      oscA.connect(vGain);
      oscB.connect(vGain);
      vGain.connect(pan).connect(this.padFilter);
      oscA.start();
      oscB.start();
      this.padVoices.push({ oscA, oscB, vGain });
    });
  }

  _startSequencer() {
    this._stopSequencer();
    let tick = 0;
    this.chimeTimer = setInterval(() => {
      if (!this.enabled || !this.ctx) return;
      tick++;
      // Advance lush pad chord smoothly every 8s
      if (tick % 4 === 0) {
        this.chordStep = (this.chordStep + 1) % this.chords.length;
        const chord = this.chords[this.chordStep];
        const now = this.ctx.currentTime;
        this.padVoices.forEach((v, idx) => {
          const target = chord[idx] || chord[0];
          v.oscA.frequency.setTargetAtTime(target, now, 1.4);
          v.oscB.frequency.setTargetAtTime(target * (1 + (idx % 2 === 0 ? 0.0035 : -0.0035)), now, 1.4);
        });
      }
      // Occasional crystalline bell chime floating in reverb
      if (Math.random() < 0.72) {
        const note = this.pentatonic[Math.floor(Math.random() * this.pentatonic.length)];
        this._playGlassNote(note, 0.065, 2.8);
      }
    }, 2000);
  }

  _stopSequencer() {
    if (this.chimeTimer) {
      clearInterval(this.chimeTimer);
      this.chimeTimer = null;
    }
  }

  _playGlassNote(freq, volume = 0.08, dur = 2.4, delay = 0) {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const overtone = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const pan = this.ctx.createStereoPanner();

    osc.type = 'sine';
    osc.frequency.value = freq;
    overtone.type = 'sine';
    overtone.frequency.value = freq * 2.002;
    const og = this.ctx.createGain();
    og.gain.value = 0.22;

    pan.pan.value = (Math.random() - 0.5) * 1.1;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(volume, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(g);
    overtone.connect(og).connect(g);
    g.connect(pan);
    pan.connect(this.reverb);
    pan.connect(this.master);

    osc.start(now);
    overtone.start(now);
    osc.stop(now + dur + 0.1);
    overtone.stop(now + dur + 0.1);
  }

  updateProximity(normDistance) {
    if (!this.enabled || !this.ctx || !this.padFilter) return;
    const closeness = Math.max(0, Math.min(1, 1 - normDistance));
    this.padFilter.frequency.setTargetAtTime(340 + closeness * 560, this.ctx.currentTime, 0.25);
  }

  playShockwave(pitch = 72, duration = 1.9) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;

    // Warm cinematic sub-drop (pure sine, no harsh buzz)
    const sub = this.ctx.createOscillator();
    const sg = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(pitch * 1.4, now);
    sub.frequency.exponentialRampToValueAtTime(32, now + duration);
    sg.gain.setValueAtTime(0.001, now);
    sg.gain.linearRampToValueAtTime(0.36, now + 0.06);
    sg.gain.exponentialRampToValueAtTime(0.0008, now + duration);
    sub.connect(sg).connect(this.master);
    sg.connect(this.reverb);
    sub.start(now);
    sub.stop(now + duration + 0.1);

    // Filtered airy cosmic whoosh
    const bufLen = Math.floor(this.ctx.sampleRate * 1.2);
    const buf = this.ctx.createBuffer(1, bufLen, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < bufLen; i++) ch[i] = (Math.random() * 2 - 1) * Math.sin((i / bufLen) * Math.PI);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(900, now);
    flt.frequency.exponentialRampToValueAtTime(180, now + 1.1);
    flt.Q.value = 2.0;
    const ng = this.ctx.createGain();
    ng.gain.value = 0.16;
    src.connect(flt).connect(ng).connect(this.reverb);
    src.start(now);

    // Shimmering harmonic bloom
    this._playGlassNote(587.33, 0.06, 2.2, 0.05);
    this._playGlassNote(880.0, 0.05, 2.4, 0.14);
  }

  playShimmer() {
    if (!this.enabled || !this.ctx) return;
    const notes = [440.0, 587.33, 659.25, 880.0];
    notes.forEach((f, i) => this._playGlassNote(f, 0.055, 2.2, i * 0.08));
  }
}
