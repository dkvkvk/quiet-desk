// QuietDesk Studio Stereo Procedural Ambient Engine v2.
// Sculpted with proper high-pass rumble removal, warm Paul Kellet pink/brown spectra,
// purely noise-based natural wood crackles (zero sine tones), and organic stereo width.
(function (root) {
  "use strict";

  const TRACKS = [
    { id: "rain", name: "细雨落窗", desc: "温润窗外细雨，柔和无刺耳沙声" },
    { id: "fire", name: "壁炉微火", desc: "温暖炉火低语与自然木柴轻脆噼啪" },
    { id: "wind", name: "林间微风", desc: "柔和宽频松林微风，缓慢呼吸起伏" },
    { id: "brown", name: "书斋暖噪", desc: "丝滑去轰鸣布朗暖噪，温和隔绝杂音" },
    { id: "cafe", name: "静谧自习", desc: "轻柔通透的书房空气感底噪" },
    { id: "waves", name: "远岸轻浪", desc: "自然涌起与退潮的轻柔海浪" },
  ];

  const SCENES = [
    { id: "rainy-study", name: "雨夜书斋", levels: { rain: 62, fire: 28, wind: 0, brown: 16, cafe: 0, waves: 0 } },
    { id: "winter-hearth", name: "冬日壁炉", levels: { rain: 0, fire: 65, wind: 16, brown: 22, cafe: 0, waves: 0 } },
    { id: "forest-calm", name: "林间独坐", levels: { rain: 20, fire: 0, wind: 55, brown: 0, cafe: 0, waves: 25 } },
    { id: "deep-shield", name: "深度屏蔽", levels: { rain: 18, fire: 0, wind: 0, brown: 68, cafe: 22, waves: 0 } },
  ];

  const FADE = 0.35;
  const MAX_GAIN = 0.38;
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

  function makeRng(seed) {
    let s = seed >>> 0;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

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

  // Inline RBJ 2-pole biquad filter (lowpass / highpass / bandpass) for studio-clean sculpting.
  function applyBiquad(input, type, freq, Q, sr) {
    const out = new Float32Array(input.length);
    const w0 = (2 * Math.PI * Math.min(freq, sr * 0.45)) / sr;
    const alpha = Math.sin(w0) / (2 * Q);
    const cosw0 = Math.cos(w0);
    let b0, b1, b2, a0, a1, a2;
    if (type === "lowpass") {
      b0 = (1 - cosw0) / 2; b1 = 1 - cosw0; b2 = (1 - cosw0) / 2;
      a0 = 1 + alpha; a1 = -2 * cosw0; a2 = 1 - alpha;
    } else if (type === "highpass") {
      b0 = (1 + cosw0) / 2; b1 = -(1 + cosw0); b2 = (1 + cosw0) / 2;
      a0 = 1 + alpha; a1 = -2 * cosw0; a2 = 1 - alpha;
    } else {
      b0 = alpha; b1 = 0; b2 = -alpha;
      a0 = 1 + alpha; a1 = -2 * cosw0; a2 = 1 - alpha;
    }
    b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < input.length; i++) {
      const x0 = input[i];
      const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      out[i] = y0;
      x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    }
    return out;
  }

  function crossfadeLoop(data, length, overlap) {
    for (let i = 0; i < overlap; i++) {
      const mix = (1 - Math.cos((Math.PI * i) / overlap)) / 2;
      data[i] = data[length + i] * (1 - mix) + data[i] * mix;
    }
    return data.subarray(0, length);
  }

  function normalizeRms(data, targetRms) {
    let sumSq = 0;
    for (let i = 0; i < data.length; i++) sumSq += data[i] * data[i];
    const rms = Math.sqrt(sumSq / data.length) || 1;
    const scale = targetRms / rms;
    for (let i = 0; i < data.length; i++) {
      data[i] = Math.max(-0.92, Math.min(0.92, data[i] * scale));
    }
    return data;
  }

  // Synthesize a seamless decorrelated stereo pair [left, right] with clean highpass/lowpass sculpting.
  function synthesizeTrack(id, rate = 32000, seconds = 14) {
    const length = Math.floor(rate * seconds);
    const overlap = Math.floor(rate * 0.6);
    const total = length + overlap;
    const channels = [new Float32Array(total), new Float32Array(total)];

    for (let ch = 0; ch < 2; ch++) {
      const rng = makeRng((0x61736b ^ (id.charCodeAt(0) * 2654435761) ^ (ch * 0x9e3779b9)) >>> 0);
      const pink = makePinkNoise(rng);
      for (let w = 0; w < 256; w++) pink();

      let raw = new Float32Array(total);

      if (id === "rain") {
        // Gentle window rain: warm mid-band pink bed (260Hz - 1900Hz) + delicate soft patter bursts.
        for (let i = 0; i < total; i++) raw[i] = pink();
        let bed = applyBiquad(applyBiquad(raw, "highpass", 260, 0.7, rate), "lowpass", 1900, 0.6, rate);
        // Add subtle, very soft raindrop patter (pure filtered noise, zero metallic highs)
        const drops = new Float32Array(total);
        const count = Math.floor(seconds * 38);
        for (let d = 0; d < count; d++) {
          const pos = Math.floor(rng() * (total - 800));
          const dur = Math.floor(rate * (0.008 + rng() * 0.018));
          const amp = 0.08 + rng() * 0.14;
          for (let k = 0; k < dur && pos + k < total; k++) {
            const env = Math.sin((Math.PI * k) / dur) * Math.exp((-3.2 * k) / dur);
            drops[pos + k] += (rng() * 2 - 1) * env * amp;
          }
        }
        const softDrops = applyBiquad(applyBiquad(drops, "bandpass", 1350, 0.9, rate), "lowpass", 2400, 0.7, rate);
        for (let i = 0; i < total; i++) raw[i] = bed[i] * 0.85 + softDrops[i] * 0.55;
        raw = normalizeRms(raw, 0.11);
      } else if (id === "fire") {
        // Cozy fireplace: gentle warm flame bed (95Hz - 420Hz, zero sub-bass subway boom)
        // + pure noise-impulse wood crackles (1.5-5ms bandpass snaps, ZERO sine tones!).
        for (let i = 0; i < total; i++) raw[i] = pink();
        let flame = applyBiquad(applyBiquad(raw, "highpass", 95, 0.7, rate), "lowpass", 420, 0.65, rate);
        // Subtle organic flame flicker using slow random walk
        let flick = 0.85;
        for (let i = 0; i < total; i++) {
          flick += ((rng() * 2 - 1) * 0.002) + (0.85 - flick) * 0.0004;
          flame[i] *= Math.max(0.55, Math.min(1.2, flick));
        }
        const snaps = new Float32Array(total);
        const snapCount = Math.floor(seconds * 14);
        for (let c = 0; c < snapCount; c++) {
          const pos = Math.floor(rng() * (total - 600));
          const dur = Math.floor(rate * (0.0015 + rng() * 0.0045));
          const amp = 0.25 + rng() * 0.45;
          for (let k = 0; k < dur && pos + k < total; k++) {
            const env = Math.exp((-6.0 * k) / dur);
            snaps[pos + k] += (rng() * 2 - 1) * env * amp;
          }
        }
        const woodSnaps = applyBiquad(applyBiquad(snaps, "highpass", 1100, 0.7, rate), "lowpass", 3600, 0.7, rate);
        for (let i = 0; i < total; i++) raw[i] = flame[i] * 0.75 + woodSnaps[i] * 0.95;
        raw = normalizeRms(raw, 0.10);
      } else if (id === "brown") {
        // Silky, warm, non-boomy brown noise: high-passed at 75Hz to kill mud, rolled off smoothly at 320Hz.
        let last = 0;
        for (let i = 0; i < total; i++) {
          last = (last + 0.025 * (rng() * 2 - 1)) / 1.025;
          raw[i] = last * 3.0;
        }
        raw = applyBiquad(applyBiquad(raw, "highpass", 75, 0.7, rate), "lowpass", 320, 0.6, rate);
        raw = normalizeRms(raw, 0.11);
      } else if (id === "cafe") {
        // Airy, gentle study room ambience (220Hz - 1250Hz soft mid-band, completely free of rumble or hiss).
        for (let i = 0; i < total; i++) raw[i] = pink();
        raw = applyBiquad(applyBiquad(raw, "highpass", 220, 0.7, rate), "lowpass", 1250, 0.6, rate);
        raw = normalizeRms(raw, 0.09);
      } else if (id === "wind") {
        // Soft pine breeze: clean 180Hz - 950Hz pink noise, gently breathed by live LFO in Web Audio.
        for (let i = 0; i < total; i++) raw[i] = pink();
        raw = applyBiquad(applyBiquad(raw, "highpass", 180, 0.7, rate), "lowpass", 950, 0.65, rate);
        raw = normalizeRms(raw, 0.10);
      } else {
        // waves: organic ocean surf with two overlapping wave swells per loop (gentle water + airy foam wash).
        for (let i = 0; i < total; i++) raw[i] = pink();
        const water = applyBiquad(applyBiquad(raw, "highpass", 110, 0.7, rate), "lowpass", 520, 0.65, rate);
        const foam = applyBiquad(applyBiquad(raw, "highpass", 420, 0.7, rate), "lowpass", 2200, 0.65, rate);
        const phaseOffset = ch * 0.18; // subtle stereo wave arrival offset
        for (let i = 0; i < total; i++) {
          const t = (2 * Math.PI * i) / length + phaseOffset;
          // Smooth asymmetric swell: builds up gently, washes into foam, recedes softly
          const swell = 0.25 + 0.75 * Math.pow(0.5 - 0.5 * Math.cos(t), 1.6);
          const foamEnv = Math.pow(Math.max(0, 0.5 - 0.5 * Math.cos(t - 0.25)), 2.8);
          raw[i] = water[i] * swell * 0.9 + foam[i] * foamEnv * 0.55;
        }
        raw = normalizeRms(raw, 0.11);
      }

      channels[ch] = crossfadeLoop(raw, length, overlap);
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

    _ramp(param, target, now, duration = FADE) {
      if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(now);
      else {
        const current = param.value;
        param.cancelScheduledValues(now);
        param.setValueAtTime(current, now);
      }
      param.linearRampToValueAtTime(target, now + duration);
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

      if (track.id === "wind") {
        filter.type = "bandpass";
        filter.frequency.value = 420;
        filter.Q.value = 0.85;
        if (typeof ctx.createOscillator === "function") {
          const lfo = ctx.createOscillator();
          const lfoGain = ctx.createGain();
          lfo.type = "sine";
          lfo.frequency.value = 0.065;
          lfoGain.gain.value = 130;
          lfo.connect(lfoGain);
          lfoGain.connect(filter.frequency);
          lfo.start();
          extras.push(lfo, lfoGain);
        }
      } else {
        // Gentle final safety smoothing filter (tracks are already sculpted in stereo buffer)
        filter.type = "lowpass";
        filter.frequency.value = track.id === "fire" ? 3600 : track.id === "rain" ? 2400 : 2800;
        filter.Q.value = 0.5;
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

    fadeOutAndStop(durationSec = 6) {
      if (!this.active) return false;
      const fade = Math.max(0.1, Number(durationSec) || 6);
      this.active = false;
      if (!this.context || !this.masterNode) return true;
      const now = this.context.currentTime;
      this._ramp(this.masterNode.gain, 0, now, fade);
      for (const [id, entry] of this.nodes.entries()) {
        this._ramp(entry.gain.gain, 0, now, fade);
        try { entry.source.stop(now + fade + 0.05); } catch { /* already stopped */ }
        for (const node of entry.extras || []) {
          try { if (typeof node.stop === "function") node.stop(now + fade + 0.05); } catch { /* ignore */ }
        }
        this.nodes.delete(id);
      }
      return true;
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
