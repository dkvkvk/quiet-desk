// QuietDesk Studio Stereo Procedural Ambient Engine.
// Uses stereo decorrelated Paul Kellet pink/brown noise, realistic micro-envelopes,
// and live Web Audio LFO filter modulation. Zero external audio files; cold-start muted.
(function (root) {
  "use strict";

  const TRACKS = [
    { id: "rain", name: "细雨落窗", desc: "立体声柔和雨幕与细碎雨滴" },
    { id: "fire", name: "壁炉微火", desc: "深沉炉火暖流与轻柔木柴噼啪" },
    { id: "wind", name: "林间微风", desc: "缓慢呼吸扫频的松林微风" },
    { id: "brown", name: "书斋暖噪", desc: "丝滑低频布朗噪声，温和隔音" },
    { id: "cafe", name: "静谧自习", desc: "温暖柔和的图书馆室内底噪" },
    { id: "waves", name: "远岸轻浪", desc: "自然涌退的立体声海浪呼吸" },
  ];

  const SCENES = [
    { id: "rainy-study", name: "雨夜书斋", levels: { rain: 58, fire: 26, wind: 0, brown: 18, cafe: 0, waves: 0 } },
    { id: "winter-hearth", name: "冬日壁炉", levels: { rain: 0, fire: 62, wind: 14, brown: 24, cafe: 0, waves: 0 } },
    { id: "forest-calm", name: "林间独坐", levels: { rain: 22, fire: 0, wind: 52, brown: 0, cafe: 0, waves: 20 } },
    { id: "deep-shield", name: "深度屏蔽", levels: { rain: 15, fire: 0, wind: 0, brown: 68, cafe: 24, waves: 0 } },
  ];

  const FADE = 0.35;
  const MAX_GAIN = 0.42;
  const clamp = (value) => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));

  function emptyLevels() {
    return Object.fromEntries(TRACKS.map((track) => [track.id, 0]));
  }

  function normalizeLevels(raw) {
    const out = emptyLevels();
    if (!raw || typeof raw !== "object") return out;
    for (const track of TRACKS) out[track.id] = clamp(raw[track.id]);
    return out;
  }

  // Deterministic PRNG for reproducible, decorrelated stereo noise channels.
  function makeRng(seed) {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  // Paul Kellet's refined pink noise filter (-3 dB/octave natural acoustic spectrum).
  function makePinkNoise(rng) {
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    return () => {
      const white = rng() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      const pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
      b6 = white * 0.115926;
      return pink * 0.11;
    };
  }

  // Leaky-integrated brown noise (-6 dB/octave warm deep spectrum, DC-safe).
  function makeBrownNoise(rng) {
    let last = 0;
    return () => {
      const white = rng() * 2 - 1;
      last = (last + 0.022 * white) / 1.022;
      return last * 3.1;
    };
  }

  function crossfadeLoop(data, length, overlap) {
    for (let i = 0; i < overlap; i++) {
      const mix = (1 - Math.cos((Math.PI * i) / overlap)) / 2;
      data[i] = data[length + i] * (1 - mix) + data[i] * mix;
    }
    return data.subarray(0, length);
  }

  // Synthesize a seamless 16-second stereo pair [left, right] for a track.
  function synthesizeTrack(id, rate = 32000, seconds = 14) {
    const length = Math.floor(rate * seconds);
    const overlap = Math.floor(rate * 0.5);
    const total = length + overlap;
    const channels = [new Float32Array(total), new Float32Array(total)];

    for (let ch = 0; ch < 2; ch++) {
      const rng = makeRng((0x717569 ^ (id.charCodeAt(0) * 19937) ^ (ch * 0x9e3779b9)) >>> 0);
      const pink = makePinkNoise(rng);
      const brown = makeBrownNoise(rng);
      const out = channels[ch];

      // Warm up filter state so sample 0 has zero transient.
      for (let w = 0; w < 256; w++) { pink(); brown(); }

      if (id === "rain") {
        // Velvety pink-noise rain bed + soft exponential raindrop micro-splashes.
        let lp = 0;
        for (let i = 0; i < total; i++) {
          const p = pink();
          lp += (p - lp) * 0.34;
          out[i] = lp * 0.72 + p * 0.14;
        }
        const dropCount = Math.floor(seconds * 26);
        for (let d = 0; d < dropCount; d++) {
          const pos = Math.floor(rng() * (total - 600));
          const dur = Math.floor(rate * (0.006 + rng() * 0.016));
          const amp = 0.04 + rng() * 0.08;
          let prev = 0;
          for (let k = 0; k < dur && pos + k < total; k++) {
            const env = Math.exp((-4.5 * k) / dur) * Math.sin((Math.PI * k) / dur);
            const n = (rng() * 2 - 1) * 0.6 + prev * 0.4;
            prev = n;
            out[pos + k] += n * env * amp;
          }
        }
      } else if (id === "fire") {
        // Warm low hearth rumble + natural short damped wood crackles (no harsh 1-sample pops).
        let rumble = 0;
        for (let i = 0; i < total; i++) {
          const b = brown();
          rumble += (b - rumble) * 0.08;
          out[i] = rumble * 0.85 + pink() * 0.06;
        }
        const crackles = Math.floor(seconds * 11);
        for (let c = 0; c < crackles; c++) {
          const pos = Math.floor(rng() * (total - 500));
          const dur = Math.floor(rate * (0.003 + rng() * 0.009));
          const amp = 0.07 + rng() * 0.14;
          const freq = (1400 + rng() * 2200) / rate;
          for (let k = 0; k < dur && pos + k < total; k++) {
            const env = Math.exp((-5.5 * k) / dur);
            const tone = Math.sin(2 * Math.PI * freq * k) * 0.45 + (rng() * 2 - 1) * 0.55;
            out[pos + k] += tone * env * amp;
          }
        }
      } else if (id === "brown") {
        let smooth = 0;
        for (let i = 0; i < total; i++) {
          const b = brown();
          smooth += (b - smooth) * 0.14;
          out[i] = smooth * 0.92;
        }
      } else if (id === "cafe") {
        // Cozy warm room tone: gentle mid-low pink noise without artificial periodic waves.
        let lp = 0;
        let hp = 0;
        for (let i = 0; i < total; i++) {
          const p = pink();
          lp += (p - lp) * 0.18;
          hp += (lp - hp) * 0.015;
          out[i] = (lp - hp * 0.5) * 0.88 + brown() * 0.18;
        }
      } else {
        // wind & waves: rich stereo pink+brown bed, shaped dynamically by live Web Audio LFOs.
        for (let i = 0; i < total; i++) {
          out[i] = pink() * 0.62 + brown() * 0.38;
        }
      }

      for (let i = 0; i < total; i++) {
        out[i] = Math.max(-0.95, Math.min(0.95, out[i]));
      }
      channels[ch] = crossfadeLoop(out, length, overlap);
    }

    return channels;
  }

  class AmbientMixer {
    constructor(platform = root) {
      this.platform = platform;
      this.context = null;
      this.masterNode = null;
      this.active = false;
      this.masterVolume = 65;
      this.levels = normalizeLevels(SCENES[0].levels);
      this.buffers = new Map();
      this.nodes = new Map();
    }

    hasActiveLevels() {
      return Object.values(this.levels).some((value) => value > 0);
    }

    _ramp(param, target, now) {
      if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(now);
      else {
        const current = param.value;
        param.cancelScheduledValues(now);
        param.setValueAtTime(current, now);
      }
      param.linearRampToValueAtTime(target, now + FADE);
    }

    async _ensureContext() {
      const Ctx = this.platform.AudioContext || this.platform.webkitAudioContext;
      if (!Ctx) return null;
      const ctx = (this.context ||= new Ctx());
      if (ctx.state === "suspended") await ctx.resume();
      if (!this.masterNode) {
        this.masterNode = ctx.createGain();
        this.masterNode.gain.setValueAtTime(0, ctx.currentTime);
        this.masterNode.connect(ctx.destination);
      }
      return ctx;
    }

    _syncTrackGain(id, now) {
      const entry = this.nodes.get(id);
      if (!entry) return;
      const level = this.active ? (this.levels[id] / 100) : 0;
      this._ramp(entry.gain.gain, level, now);
    }

    async start() {
      try {
        if (!this.hasActiveLevels()) this.levels = normalizeLevels(SCENES[0].levels);
        const ctx = await this._ensureContext();
        if (!ctx) return false;
        this.active = true;
        const now = ctx.currentTime;
        this._ramp(this.masterNode.gain, (this.masterVolume / 100) * MAX_GAIN, now);
        for (const track of TRACKS) {
          if (this.levels[track.id] > 0 && !this.nodes.has(track.id)) this._mountTrack(ctx, track);
          this._syncTrackGain(track.id, now);
        }
        return true;
      } catch {
        this.active = false;
        return false;
      }
    }

    _mountTrack(ctx, track) {
      const rate = Math.min(48000, Math.max(22050, Number(ctx.sampleRate) || 32000));
      if (!this.buffers.has(track.id)) {
        const [left, right] = synthesizeTrack(track.id, rate);
        const buffer = ctx.createBuffer(2, left.length, rate);
        buffer.getChannelData(0).set(left);
        buffer.getChannelData(1).set(right);
        this.buffers.set(track.id, buffer);
      }
      const source = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      const extras = [];

      if (track.id === "rain") {
        filter.type = "lowpass";
        filter.frequency.value = 3400;
        filter.Q.value = 0.5;
      } else if (track.id === "fire") {
        filter.type = "lowpass";
        filter.frequency.value = 1800;
        filter.Q.value = 0.6;
      } else if (track.id === "brown") {
        filter.type = "lowpass";
        filter.frequency.value = 280;
        filter.Q.value = 0.5;
      } else if (track.id === "cafe") {
        filter.type = "lowpass";
        filter.frequency.value = 850;
        filter.Q.value = 0.55;
      } else if (track.id === "wind") {
        filter.type = "bandpass";
        filter.frequency.value = 340;
        filter.Q.value = 1.25;
        if (typeof ctx.createOscillator === "function") {
          const lfo = ctx.createOscillator();
          const lfoGain = ctx.createGain();
          lfo.type = "sine";
          lfo.frequency.value = 0.075; // ~13.3s gentle organic breeze sweep
          lfoGain.gain.value = 150;
          lfo.connect(lfoGain);
          lfoGain.connect(filter.frequency);
          lfo.start();
          extras.push(lfo, lfoGain);
        }
      } else {
        // waves: slow ~11s surf swell modulating filter cutoff + gentle wave amplitude
        filter.type = "lowpass";
        filter.frequency.value = 620;
        filter.Q.value = 0.65;
        if (typeof ctx.createOscillator === "function") {
          const lfo = ctx.createOscillator();
          const freqDepth = ctx.createGain();
          lfo.type = "sine";
          lfo.frequency.value = 0.09;
          freqDepth.gain.value = 420;
          lfo.connect(freqDepth);
          freqDepth.connect(filter.frequency);
          lfo.start();
          extras.push(lfo, freqDepth);
        }
      }

      gain.gain.setValueAtTime(0, ctx.currentTime);
      source.buffer = this.buffers.get(track.id);
      source.loop = true;
      source.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterNode);
      source.onended = () => {
        source.disconnect();
        filter.disconnect();
        gain.disconnect();
        for (const node of extras) {
          try { if (typeof node.stop === "function") node.stop(); } catch { /* ignore */ }
          try { node.disconnect(); } catch { /* ignore */ }
        }
      };
      source.start();
      this.nodes.set(track.id, { source, filter, gain, extras });
    }

    stop() {
      if (!this.active) return;
      this.active = false;
      if (!this.context || !this.masterNode) return;
      const now = this.context.currentTime;
      this._ramp(this.masterNode.gain, 0, now);
      for (const [id, entry] of this.nodes.entries()) {
        this._ramp(entry.gain.gain, 0, now);
        try { entry.source.stop(now + FADE + 0.05); } catch { /* already stopped */ }
        for (const node of entry.extras || []) {
          try { if (typeof node.stop === "function") node.stop(now + FADE + 0.05); } catch { /* ignore */ }
        }
        this.nodes.delete(id);
      }
    }

    async setTrackLevel(id, value) {
      if (!Object.hasOwn(this.levels, id)) return;
      this.levels[id] = clamp(value);
      if (!this.active || !this.context) return;
      const track = TRACKS.find((item) => item.id === id);
      if (this.levels[id] > 0 && !this.nodes.has(id) && track) this._mountTrack(this.context, track);
      this._syncTrackGain(id, this.context.currentTime);
      if (!this.hasActiveLevels()) this.stop();
    }

    setMasterVolume(value) {
      this.masterVolume = clamp(value);
      if (this.active && this.context && this.masterNode) {
        this._ramp(this.masterNode.gain, (this.masterVolume / 100) * MAX_GAIN, this.context.currentTime);
      }
    }

    async applyScene(levels, autoplay = false) {
      this.levels = normalizeLevels(levels);
      if (autoplay && !this.active) return this.start();
      if (!this.active || !this.context) return false;
      const now = this.context.currentTime;
      for (const track of TRACKS) {
        if (this.levels[track.id] > 0 && !this.nodes.has(track.id)) this._mountTrack(this.context, track);
        this._syncTrackGain(track.id, now);
      }
      if (!this.hasActiveLevels()) this.stop();
      return this.active;
    }

    async unlockChime() {
      try { return Boolean(await this._ensureContext()); }
      catch { return false; }
    }

    playChime() {
      try {
        const ctx = this.context;
        if (!ctx || ctx.state !== "running") return false;
        // Soft warm major triad bell (C5 -> E5 -> G5)
        for (const [index, freq] of [523.25, 659.25, 783.99].entries()) {
          const osc = ctx.createOscillator();
          const env = ctx.createGain();
          const start = ctx.currentTime + index * 0.16;
          osc.type = "sine";
          osc.frequency.value = freq;
          env.gain.setValueAtTime(0, start);
          env.gain.linearRampToValueAtTime(0.065, start + 0.03);
          env.gain.exponentialRampToValueAtTime(0.0005, start + 0.55);
          osc.connect(env);
          env.connect(ctx.destination);
          osc.onended = () => { osc.disconnect(); env.disconnect(); };
          osc.start(start);
          osc.stop(start + 0.58);
        }
        return true;
      } catch {
        return false;
      }
    }
  }

  root.QuietMixer = { TRACKS, SCENES, emptyLevels, normalizeLevels, synthesizeTrack, AmbientMixer };
})(typeof window === "undefined" ? globalThis : window);
