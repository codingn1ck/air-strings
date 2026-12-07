// Plucked-string synth using the Karplus–Strong algorithm, rendered into
// AudioBuffers (cached per pitch) and played through a stereo panner + reverb.

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const SCALES = {
  pentatonic: [0, 2, 4, 7, 9],
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  hirajoshi: [0, 2, 3, 7, 8],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};

const BASE_MIDI = 45; // A2

/** Map a normalised string length (0..1 of screen diagonal) to a MIDI note. */
export function lengthToMidi(lenNorm, scaleName) {
  const scale = SCALES[scaleName] || SCALES.pentatonic;
  const steps = scale.length * 3; // three octaves of range
  const x = Math.min(1, Math.max(0, (lenNorm - 0.05) / 0.85));
  const idx = Math.round((1 - x) * (steps - 1)); // longer string -> lower note
  const octave = Math.floor(idx / scale.length);
  return BASE_MIDI + octave * 12 + scale[idx % scale.length];
}

export const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);
export const midiToName = (m) => NOTE_NAMES[m % 12] + (Math.floor(m / 12) - 1);

export class StringSynth {
  constructor() {
    this.ctx = null;
    this.cache = new Map();
    this.enabled = true;
  }

  async init() {
    if (this.ctx) { await this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    const ctx = this.ctx;

    this.master = ctx.createGain();
    this.master.gain.value = 0.8;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;

    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this._impulse(2.6, 2.2);
    const wet = ctx.createGain();
    wet.gain.value = 0.35;

    this.dry = ctx.createGain();
    this.dry.connect(comp);
    this.dry.connect(this.reverb);
    this.reverb.connect(wet).connect(comp);
    comp.connect(this.master).connect(ctx.destination);
    await ctx.resume();
  }

  _impulse(seconds, decay) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  _render(midi) {
    if (this.cache.has(midi)) return this.cache.get(midi);
    const ctx = this.ctx;
    const sr = ctx.sampleRate;
    const freq = midiToFreq(midi);
    const period = sr / freq;
    const N = Math.max(2, Math.floor(period));
    const frac = period - N; // fractional delay via simple allpass-ish interpolation
    const seconds = 3.2;
    const len = Math.floor(sr * seconds);
    const out = new Float32Array(len);

    // Excitation: filtered noise burst
    const ring = new Float32Array(N + 1);
    let prev = 0;
    for (let i = 0; i <= N; i++) {
      const n = Math.random() * 2 - 1;
      prev = prev * 0.35 + n * 0.65; // slight lowpass for a softer pluck
      ring[i] = prev;
    }
    // Lower notes ring longer
    const decay = 0.996 + Math.min(0.0035, 0.0035 * (220 / freq) * 0.6);
    let idx = 0;
    let last = 0;
    for (let i = 0; i < len; i++) {
      const a = ring[idx];
      const nextIdx = idx + 1 > N ? 0 : idx + 1;
      const b = ring[nextIdx];
      const interp = a * (1 - frac) + b * frac;
      const v = decay * 0.5 * (interp + last);
      last = interp;
      ring[idx] = v;
      out[i] = a;
      idx = nextIdx;
    }
    // Fade tail to avoid clicks
    const fade = Math.floor(sr * 0.25);
    for (let i = 0; i < fade; i++) out[len - 1 - i] *= i / fade;

    const buf = ctx.createBuffer(1, len, sr);
    buf.copyToChannel(out, 0);
    this.cache.set(midi, buf);
    return buf;
  }

  /** Play a pluck. velocity 0..1, pan -1..1 */
  pluck(midi, velocity = 0.7, pan = 0) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this._render(midi);
    const g = ctx.createGain();
    g.gain.value = 0.15 + 0.6 * Math.min(1, Math.max(0, velocity));
    const p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (p) {
      p.pan.value = Math.max(-1, Math.min(1, pan));
      src.connect(g).connect(p).connect(this.dry);
    } else {
      src.connect(g).connect(this.dry);
    }
    src.start();
  }

  /** Soft shimmer while a string is being stretched. */
  tick(midi) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = midiToFreq(midi) * 2;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    o.connect(g).connect(this.dry);
    o.start(t);
    o.stop(t + 0.15);
  }
}
