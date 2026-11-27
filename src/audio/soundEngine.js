/**
 * Synthesized Web Audio sound effects engine (zero external audio files needed).
 */

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.enabled = true;
  }

  ensureCtx() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playTone(freq, { type = 'sine', startOffset = 0, duration = 0.1, gain = 0.12, endFreq = null, filterFreq = null } = {}) {
    const ctx = this.ensureCtx();
    if (!ctx) return;

    const start = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(endFreq, start + duration);
    }

    g.gain.setValueAtTime(gain, start);
    g.gain.exponentialRampToValueAtTime(0.001, start + duration);

    if (filterFreq !== null) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(filterFreq, start);
      osc.connect(filter).connect(g).connect(ctx.destination);
    } else {
      osc.connect(g).connect(ctx.destination);
    }

    osc.start(start);
    osc.stop(start + duration + 0.02);
  }

  playNoise({ duration = 0.1, decayFactor = 0.35, filterType = 'bandpass', filterFreq = 1350, gain = 0.2 } = {}) {
    const ctx = this.ensureCtx();
    if (!ctx) return;

    const now = ctx.currentTime;
    const sz = Math.floor(ctx.sampleRate * duration);
    const buf = ctx.createBuffer(1, sz, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < sz; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (sz * decayFactor));
    }

    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(filterFreq, now);

    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter).connect(g).connect(ctx.destination);
    src.start(now);
  }

  play(type) {
    if (!this.ensureCtx()) return;
    try {
      switch (type) {
        case 'click':
          this.playTone(520, { type: 'triangle', duration: 0.05, gain: 0.11, endFreq: 280 });
          break;
        case 'deal':
        case 'flip':
          this.playNoise({
            duration: 0.1,
            decayFactor: 0.35,
            filterType: 'bandpass',
            filterFreq: type === 'flip' ? 2300 : 1350,
            gain: 0.2
          });
          break;
        case 'coin':
          [1580, 2370].forEach((freq, i) => {
            this.playTone(freq, { type: 'sine', startOffset: i * 0.05, duration: 0.22, gain: 0.12 });
          });
          break;
        case 'pass':
          this.playTone(420, { type: 'sine', duration: 0.09, gain: 0.12, endFreq: 670 });
          break;
        case 'challenge':
          [440, 554, 659].forEach((freq, i) => {
            this.playTone(freq, { type: 'sawtooth', startOffset: i * 0.07, duration: 0.16, gain: 0.1, filterFreq: 1400 });
          });
          break;
        case 'block':
          this.playTone(340, { type: 'triangle', duration: 0.15, gain: 0.16, endFreq: 520 });
          break;
        case 'slam':
          this.playTone(140, { type: 'sine', duration: 0.28, gain: 0.4, endFreq: 32 });
          this.playNoise({ duration: 0.16, decayFactor: 0.25, filterType: 'lowpass', filterFreq: 850, gain: 0.24 });
          break;
        case 'winReveal':
        case 'victory': {
          const notes = type === 'victory'
            ? [523.25, 659.25, 783.99, 1046.5, 1318.5]
            : [523.25, 659.25, 783.99, 1046.5];
          notes.forEach((freq, i) => {
            this.playTone(freq, { type: 'triangle', startOffset: i * 0.08, duration: 0.34, gain: 0.16 });
          });
          break;
        }
        case 'defeat':
          [349.23, 311.13, 277.18, 233.08].forEach((freq, i) => {
            this.playTone(freq, { type: 'sawtooth', startOffset: i * 0.15, duration: 0.36, gain: 0.1, filterFreq: 680 });
          });
          break;
      }
    } catch (_) {
      // Ignore Web Audio errors on restricted devices
    }
  }
}

export const sfx = new SoundEngine();
