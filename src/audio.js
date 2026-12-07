// Audio engine for Air Strings.
//
// Two kinds of instruments:
//  • "synth"  – generated in the browser (Karplus–Strong plucks, FM, subtractive).
//               Instant, works offline.
//  • "sample" – real recorded notes from the FluidR3_GM General MIDI soundfont
//               (CC BY 3.0, packaged by gleitz/midi-js-soundfonts), lazy-loaded
//               one instrument at a time.
//
// Everything is routed through a stereo panner → dry/reverb → compressor.

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

export const SCALES = {
  pentatonic: [0, 2, 4, 7, 9],
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  hirajoshi: [0, 2, 3, 7, 8],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};

const BASE_MIDI = 45; // A2
const RANGE = 36;     // three octaves of string range

/** Map a normalised string length (0..1 of screen diagonal) to a MIDI note. */
export function lengthToMidi(lenNorm, scaleName) {
  const scale = SCALES[scaleName] || SCALES.pentatonic;
  const steps = scale.length * 3;
  const x = Math.min(1, Math.max(0, (lenNorm - 0.05) / 0.85));
  const idx = Math.round((1 - x) * (steps - 1)); // longer string -> lower note
  const octave = Math.floor(idx / scale.length);
  return BASE_MIDI + octave * 12 + scale[idx % scale.length];
}

export const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);
export const midiToName = (m) => NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
const midiToFile = (m) => FLAT_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);

// ---------------------------------------------------------------------------
// Instrument catalogue
// ---------------------------------------------------------------------------
// octave: shift applied to every note (bass instruments play an octave lower)
const S = (id, name, group, sf, extra = {}) => ({ id, name, group, kind: 'sample', sf, octave: 0, ...extra });
const Y = (id, name, voice, extra = {}) => ({ id, name, group: 'Synth (instant, offline)', kind: 'synth', voice, octave: 0, ...extra });

export const INSTRUMENTS = [
  Y('air', 'Air Pluck', 'pluck'),
  Y('soft-nylon', 'Soft Nylon', 'nylon'),
  Y('overdrive', 'Overdrive Guitar', 'eguitar'),
  Y('fm-epiano', 'FM Electric Piano', 'fmep'),
  Y('glass-bell', 'Glass Bell', 'bell'),
  Y('synth-bass', 'Analog Synth Bass', 'sbass', { octave: -1 }),

  S('grand', 'Grand Piano', 'Piano', 'acoustic_grand_piano'),
  S('bright', 'Bright Piano', 'Piano', 'bright_acoustic_piano'),
  S('egrand', 'Electric Grand', 'Piano', 'electric_grand_piano'),
  S('rhodes', 'Electric Piano (Rhodes)', 'Piano', 'electric_piano_1'),
  S('dx', 'Electric Piano (FM / DX)', 'Piano', 'electric_piano_2'),
  S('harpsichord', 'Harpsichord', 'Piano', 'harpsichord'),

  S('nylon', 'Acoustic Guitar (Nylon)', 'Guitar', 'acoustic_guitar_nylon'),
  S('steel', 'Acoustic Guitar (Steel)', 'Guitar', 'acoustic_guitar_steel'),
  S('jazz', 'Electric Guitar (Jazz)', 'Guitar', 'electric_guitar_jazz'),
  S('clean', 'Electric Guitar (Clean)', 'Guitar', 'electric_guitar_clean'),
  S('muted', 'Electric Guitar (Muted)', 'Guitar', 'electric_guitar_muted'),
  S('od', 'Overdriven Guitar', 'Guitar', 'overdriven_guitar'),
  S('dist', 'Distortion Guitar', 'Guitar', 'distortion_guitar'),
  S('banjo', 'Banjo', 'Guitar', 'banjo'),
  S('sitar', 'Sitar', 'Guitar', 'sitar'),

  S('upright', 'Acoustic Bass (Upright)', 'Bass', 'acoustic_bass', { octave: -1 }),
  S('finger', 'Electric Bass (Finger)', 'Bass', 'electric_bass_finger', { octave: -1 }),
  S('pick', 'Electric Bass (Pick)', 'Bass', 'electric_bass_pick', { octave: -1 }),
  S('fretless', 'Fretless Bass', 'Bass', 'fretless_bass', { octave: -1 }),
  S('slap', 'Slap Bass', 'Bass', 'slap_bass_1', { octave: -1 }),
  S('sbass-s', 'Synth Bass', 'Bass', 'synth_bass_1', { octave: -1 }),

  S('harp', 'Harp', 'Plucked & Mallets', 'orchestral_harp'),
  S('koto', 'Koto', 'Plucked & Mallets', 'koto'),
  S('pizz', 'Pizzicato Strings', 'Plucked & Mallets', 'pizzicato_strings'),
  S('kalimba', 'Kalimba', 'Plucked & Mallets', 'kalimba'),
  S('marimba', 'Marimba', 'Plucked & Mallets', 'marimba'),
  S('vibes', 'Vibraphone', 'Plucked & Mallets', 'vibraphone'),
  S('musicbox', 'Music Box', 'Plucked & Mallets', 'music_box'),
  S('celesta', 'Celesta', 'Plucked & Mallets', 'celesta'),
  S('steeldrum', 'Steel Drums', 'Plucked & Mallets', 'steel_drums'),
];

const SAMPLE_BASE = 'https://gleitz.github.io/midi-js-soundfonts/FluidR3_GM/';

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------
export class StringSynth {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.instrument = INSTRUMENTS[0];
    this.ksCache = new Map();      // `${variant}:${midi}` -> AudioBuffer
    this.sampleBanks = new Map();  // sf -> { buffers: Map<midi, AudioBuffer>, loading: Promise }
    this.voices = new Map();       // key -> { stop(t) }  (re-plucking a string chokes its old note)
    this.onStatus = () => {};
    this.gainDb = 0;   // preamp, -12 .. +30 dB
    this.volume = 0.8; // clean output level, 0 .. 1
  }

  // ---- preamp / volume ---------------------------------------------------
  // The preamp feeds a tanh stage whose input is scaled by 1/4, so the small-signal
  // gain equals the knob setting and saturation begins once (signal × gain) ≈ 1.
  setGainDb(db) {
    this.gainDb = Math.max(-12, Math.min(30, db));
    if (!this.ctx) return;
    const lin = Math.pow(10, this.gainDb / 20) * 0.25;
    this.preamp.gain.setTargetAtTime(lin, this.ctx.currentTime, 0.02);
  }
  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (!this.ctx) return;
    // perceptual curve, so the slider feels even
    this.master.gain.setTargetAtTime(Math.pow(this.volume, 2) * 1.1, this.ctx.currentTime, 0.02);
  }
  /** How hard the saturation stage is being driven right now (1 ≈ starts to colour, >2 = tearing). */
  driveLevel() {
    if (!this.ctx) return 0;
    this.meter.getFloatTimeDomainData(this._meterBuf);
    let peak = 0;
    for (let i = 0; i < this._meterBuf.length; i++) {
      const v = Math.abs(this._meterBuf[i]);
      if (v > peak) peak = v;
    }
    return peak * 4; // undo the 1/4 input scaling
  }

  async init() {
    if (this.ctx) { await this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    const ctx = this.ctx;

    // Output chain:
    //   dry + reverb ─► mix ─► PREAMP (gain knob) ─► saturation ─► VOLUME ─► safety limiter ─► speakers
    // Low gain stays clean (tanh is ~linear near 0). Pushing the preamp drives the
    // signal into the tanh curve: first warmth, then crunch, then it tears apart.
    // The limiter at the very end only catches peaks above -1 dBFS so it can't
    // damage speakers. It is NOT the old compressor that made quiet instruments quieter.
    this.mix = ctx.createGain();
    this.preamp = ctx.createGain();
    this.sat = ctx.createWaveShaper();
    this.sat.curve = this._satCurve();
    this.sat.oversample = '4x';
    this.master = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -1;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.12;
    this.mix.connect(this.preamp).connect(this.sat).connect(this.master).connect(limiter).connect(ctx.destination);

    // meter tap: measures how hard the preamp is pushing the saturation stage
    this.meter = ctx.createAnalyser();
    this.meter.fftSize = 1024;
    this.preamp.connect(this.meter);
    this._meterBuf = new Float32Array(this.meter.fftSize);
    this.setGainDb(this.gainDb);
    this.setVolume(this.volume);

    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this._impulse(2.6, 2.2);
    const wet = ctx.createGain();
    wet.gain.value = 0.3;

    this.dry = ctx.createGain();
    this.dry.connect(this.mix);
    this.dry.connect(this.reverb);
    this.reverb.connect(wet).connect(this.mix);

    // shared distortion chain for the synth electric guitar
    this.drive = ctx.createWaveShaper();
    this.drive.curve = this._driveCurve(18);
    this.drive.oversample = '4x';
    const cab = ctx.createBiquadFilter();
    cab.type = 'lowpass'; cab.frequency.value = 3400; cab.Q.value = 0.8;
    const mid = ctx.createBiquadFilter();
    mid.type = 'peaking'; mid.frequency.value = 900; mid.gain.value = 4;
    const driveOut = ctx.createGain(); driveOut.gain.value = 0.35;
    this.drive.connect(mid).connect(cab).connect(driveOut).connect(this.dry);

    await ctx.resume();
    if (this.instrument.kind === 'sample') this._loadBank(this.instrument);
  }

  /** Semitone shift the current instrument applies (e.g. -12 for basses). */
  get octaveShift() { return this.instrument.octave * 12; }

  /** Switch instrument. Sample instruments start loading immediately. */
  async setInstrument(id) {
    const inst = INSTRUMENTS.find((i) => i.id === id);
    if (!inst) return;
    this.instrument = inst;
    if (inst.kind === 'sample' && this.ctx) await this._loadBank(inst);
    else this.onStatus(null);
  }

  // ---- public play API ---------------------------------------------------
  /** Play a pluck. velocity 0..1, pan -1..1, key = identity of the string (for choking). */
  pluck(midi, velocity = 0.7, pan = 0, key = null) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const note = midi + this.octaveShift;
    const vel = Math.min(1, Math.max(0, velocity));

    if (key != null) {
      const old = this.voices.get(key);
      if (old) old.stop(t);
    }

    const out = ctx.createGain();
    out.gain.value = 1;
    let dest = this.dry;
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan)) * 0.8;
      out.connect(p).connect(this.dry);
    } else out.connect(dest);

    const inst = this.instrument;
    let voice = null;
    if (inst.kind === 'sample') voice = this._playSample(inst, note, vel, out, t);
    if (!voice) voice = this._playSynth(inst.kind === 'synth' ? inst.voice : 'pluck', note, vel, out, t);
    if (key != null && voice) this.voices.set(key, voice);
  }

  /** Soft shimmer while a string is being stretched. */
  tick(midi) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = midiToFreq(midi + this.octaveShift) * 2;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.04, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    o.connect(g).connect(this.dry);
    o.start(t);
    o.stop(t + 0.15);
  }

  // ---- samples -------------------------------------------------------------
  _loadBank(inst) {
    let bank = this.sampleBanks.get(inst.sf);
    if (bank && bank.done) { this.onStatus(null); return Promise.resolve(); }
    if (bank) { bank.report(); return bank.loading; }
    bank = { buffers: new Map(), gains: new Map(), done: false, failed: 0, report: () => {} };
    this.sampleBanks.set(inst.sf, bank);

    // notes the strings can reach for this instrument, loaded from the middle outwards
    const lo = BASE_MIDI + inst.octave * 12, hi = lo + RANGE;
    const centre = Math.round((lo + hi) / 2);
    const notes = [];
    for (let m = lo; m <= hi; m++) notes.push(m);
    notes.sort((a, b) => Math.abs(a - centre) - Math.abs(b - centre));

    let loaded = 0;
    const total = notes.length;
    const report = () => {
      if (this.instrument.sf !== inst.sf) return;
      this.onStatus(loaded + bank.failed < total ? `loading ${inst.name} ${loaded}/${total}` : null);
    };
    bank.report = report;
    report();

    const fetchOne = async (m) => {
      try {
        const r = await fetch(`${SAMPLE_BASE}${inst.sf}-mp3/${midiToFile(m)}.mp3`);
        if (!r.ok) throw new Error(r.status);
        const buf = await this.ctx.decodeAudioData(await r.arrayBuffer());
        bank.buffers.set(m, buf);
        bank.gains.set(m, this._normGain(buf));
        loaded++;
      } catch {
        bank.failed++;
      }
      report();
    };

    // small worker pool so we don't open 37 connections at once
    const queue = notes.slice();
    const worker = async () => { while (queue.length) await fetchOne(queue.shift()); };
    bank.loading = Promise.all(Array.from({ length: 6 }, worker)).then(() => {
      bank.done = true;
      if (this.instrument.sf === inst.sf) {
        this.onStatus(loaded === 0 ? `couldn't load ${inst.name} — using synth` : null);
      }
    });
    return bank.loading;
  }

  _playSample(inst, note, vel, out, t) {
    const bank = this.sampleBanks.get(inst.sf);
    if (!bank || bank.buffers.size === 0) return null; // not loaded yet → synth fallback
    // exact note, or nearest loaded note re-pitched
    let src = note, best = Infinity;
    if (!bank.buffers.has(note)) {
      for (const m of bank.buffers.keys()) {
        const d = Math.abs(m - note);
        if (d < best) { best = d; src = m; }
      }
    }
    const ctx = this.ctx;
    const node = ctx.createBufferSource();
    node.buffer = bank.buffers.get(src);
    node.playbackRate.value = Math.pow(2, (note - src) / 12);
    const g = ctx.createGain();
    // some recordings (sitar, koto, music box…) are mastered far quieter than
    // others, so each note is level-matched to a common peak before velocity
    const peak = (0.25 + 0.75 * vel) * (bank.gains.get(src) || 1);
    g.gain.setValueAtTime(peak, t);
    // natural decay for the first seconds, then a gentle release so sustained
    // instruments (organ-like distortion guitar, e-piano) don't pile up forever
    g.gain.setTargetAtTime(0, t + 2.2, 0.9);
    node.connect(g).connect(out);
    node.start(t);
    node.stop(t + 8);
    return { stop: (when) => { g.gain.cancelScheduledValues(when); g.gain.setTargetAtTime(0, when, 0.03); try { node.stop(when + 0.25); } catch {} } };
  }

  // ---- synth voices --------------------------------------------------------
  _playSynth(voice, note, vel, out, t) {
    switch (voice) {
      case 'nylon': return this._ksVoice(note, vel, out, t, 'nylon');
      case 'eguitar': return this._ksVoice(note, vel, out, t, 'electric', this.drive);
      case 'fmep': return this._fmVoice(note, vel, out, t, { ratio: 1, index: 2.6, indexDecay: 0.9, decay: 3.2, tine: true });
      case 'bell': return this._fmVoice(note, vel, out, t, { ratio: 3.5, index: 5, indexDecay: 2.5, decay: 4.5, tine: false, gain: 0.5 });
      case 'sbass': return this._bassVoice(note, vel, out, t);
      default: return this._ksVoice(note, vel, out, t, 'pluck');
    }
  }

  _ksVoice(note, vel, out, t, variant, via = null) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this._renderKS(note, variant);
    const g = ctx.createGain();
    g.gain.value = (variant === 'electric' ? 0.5 : 0.18) + 0.6 * vel;
    src.connect(g);
    g.connect(via || out); // electric goes through the shared drive/amp chain
    src.start(t);
    return { stop: (when) => { g.gain.cancelScheduledValues(when); g.gain.setTargetAtTime(0, when, 0.02); try { src.stop(when + 0.2); } catch {} } };
  }

  _renderKS(midi, variant) {
    const cacheKey = `${variant}:${midi}`;
    if (this.ksCache.has(cacheKey)) return this.ksCache.get(cacheKey);
    const sr = this.ctx.sampleRate;
    const freq = midiToFreq(midi);
    const period = sr / freq;
    const N = Math.max(2, Math.floor(period));
    const frac = period - N;
    const seconds = variant === 'electric' ? 3.5 : 3.0;
    const len = Math.floor(sr * seconds);
    const data = new Float32Array(len);

    // excitation brightness: nylon is soft & round, electric is bright
    const smooth = variant === 'nylon' ? 0.7 : variant === 'electric' ? 0.1 : 0.35;
    const ring = new Float32Array(N + 1);
    let prev = 0;
    for (let i = 0; i <= N; i++) {
      prev = prev * smooth + (Math.random() * 2 - 1) * (1 - smooth);
      ring[i] = prev;
    }
    let decay = 0.996 + Math.min(0.0035, 0.0035 * (220 / freq) * 0.6);
    if (variant === 'nylon') decay -= 0.0012;
    if (variant === 'electric') decay = Math.min(0.9995, decay + 0.0012);

    let idx = 0, last = 0;
    for (let i = 0; i < len; i++) {
      const a = ring[idx];
      const nextIdx = idx + 1 > N ? 0 : idx + 1;
      const interp = a * (1 - frac) + ring[nextIdx] * frac;
      ring[idx] = decay * 0.5 * (interp + last);
      last = interp;
      data[i] = a;
      idx = nextIdx;
    }
    const fade = Math.floor(sr * 0.25);
    for (let i = 0; i < fade; i++) data[len - 1 - i] *= i / fade;

    const buf = this.ctx.createBuffer(1, len, sr);
    buf.copyToChannel(data, 0);
    this.ksCache.set(cacheKey, buf);
    return buf;
  }

  _fmVoice(note, vel, out, t, { ratio, index, indexDecay, decay, tine, gain = 0.4 }) {
    const ctx = this.ctx;
    const f = midiToFreq(note);
    const car = ctx.createOscillator(); car.type = 'sine'; car.frequency.value = f;
    const mod = ctx.createOscillator(); mod.type = 'sine'; mod.frequency.value = f * ratio;
    const modGain = ctx.createGain();
    const idx = index * (0.6 + 0.6 * vel);
    modGain.gain.setValueAtTime(f * idx, t);
    modGain.gain.exponentialRampToValueAtTime(Math.max(1, f * 0.15), t + indexDecay);
    mod.connect(modGain).connect(car.frequency);

    const amp = ctx.createGain();
    const peak = gain * (0.35 + 0.65 * vel);
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.exponentialRampToValueAtTime(peak, t + 0.006);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    car.connect(amp).connect(out);

    const nodes = [car, mod];
    if (tine) { // short metallic "tine" click, the Rhodes/DX signature
      const tn = ctx.createOscillator(); tn.type = 'sine'; tn.frequency.value = f * 14;
      const tg = ctx.createGain();
      tg.gain.setValueAtTime(0.0001, t);
      tg.gain.exponentialRampToValueAtTime(0.06 * (0.4 + vel), t + 0.003);
      tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      tn.connect(tg).connect(out);
      nodes.push(tn);
    }
    nodes.forEach((n) => { n.start(t); n.stop(t + decay + 0.1); });
    return { stop: (when) => { amp.gain.cancelScheduledValues(when); amp.gain.setTargetAtTime(0.0001, when, 0.02); nodes.forEach((n) => { try { n.stop(when + 0.2); } catch {} }); } };
  }

  _bassVoice(note, vel, out, t) {
    const ctx = this.ctx;
    const f = midiToFreq(note);
    const saw = ctx.createOscillator(); saw.type = 'sawtooth'; saw.frequency.value = f;
    const sub = ctx.createOscillator(); sub.type = 'square'; sub.frequency.value = f / 2;
    const subG = ctx.createGain(); subG.gain.value = 0.35;
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass'; filt.Q.value = 6;
    filt.frequency.setValueAtTime(300 + 2200 * vel, t);
    filt.frequency.exponentialRampToValueAtTime(160, t + 0.35);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.exponentialRampToValueAtTime(0.35 + 0.3 * vel, t + 0.005);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
    saw.connect(filt); sub.connect(subG).connect(filt);
    filt.connect(amp).connect(out);
    [saw, sub].forEach((n) => { n.start(t); n.stop(t + 1.5); });
    return { stop: (when) => { amp.gain.cancelScheduledValues(when); amp.gain.setTargetAtTime(0.0001, when, 0.02); [saw, sub].forEach((n) => { try { n.stop(when + 0.2); } catch {} }); } };
  }

  // ---- helpers ---------------------------------------------------------------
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

  /** Gain that brings a sample's peak to a common target (clamped so noise isn't boosted absurdly). */
  _normGain(buf) {
    let peak = 0;
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < d.length; i += 4) { const v = Math.abs(d[i]); if (v > peak) peak = v; }
    }
    return peak > 0 ? Math.max(0.4, Math.min(12, 0.7 / peak)) : 1;
  }

  _satCurve() {
    // input domain -1..1 represents (signal × gain) of -4..4; tanh softly rounds peaks
    const n = 4096, curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const u = (i / (n - 1)) * 2 - 1;
      curve[i] = Math.tanh(u * 4) * 0.95;
    }
    return curve;
  }

  _driveCurve(k) {
    const n = 2048, curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      curve[i] = Math.tanh(k * x) / Math.tanh(k);
    }
    return curve;
  }
}
