// QuietDesk 6-track procedural ambient synthesizer + gentle completion chime.
// Zero external audio files; audio starts strictly on explicit user gesture.
(function (root) {
  "use strict";

  const TRACKS = [
    { id: "rain", name: "细雨落窗", desc: "柔和雨丝与微弱节奏起伏", filter: ["lowpass", 2200, 0.7] },
    { id: "fire", name: "壁炉微火", desc: "低频暖流与偶发细微木柴噼啪", filter: ["lowpass", 1400, 0.8] },
    { id: "wind", name: "林间微风", desc: "缓慢起伏的松林风声", filter: ["bandpass", 520, 0.55] },
    { id: "brown", name: "书斋暖噪", desc: "深沉布朗噪声，温和隔绝杂音", filter: ["lowpass", 420, 0.7] },
    { id: "cafe", name: "静谧自习", desc: "温暖低通环境底噪", filter: ["lowpass", 920, 0.65] },
    { id: "waves", name: "远岸轻浪", desc: "低频舒缓呼吸海浪", filter: ["lowpass", 640, 0.75] },
  ];

  const SCENES = [
    { id: "rainy-study", name: "雨夜书斋", levels: { rain: 55, fire: 28, wind: 10, brown: 20, cafe: 0, waves: 0 } },
    { id: "winter-hearth", name: "冬日壁炉", levels: { rain: 0, fire: 65, wind: 15, brown: 30, cafe: 0, waves: 0 } },
    { id: "forest-calm", name: "林间独坐", levels: { rain: 20, fire: 0, wind: 60, brown: 0, cafe: 0, waves: 25 } },
    { id: "deep-shield", name: "深度屏蔽", levels: { rain: 15, fire: 0, wind: 0, brown: 70, cafe: 25, waves: 0 } },
  ];

  const RATE = 22050;
  const FADE = 0.28;
  const MAX_GAIN = 0.34;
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

  function synthesizeTrack(id, rate = RATE) {
    const length = rate * 8;
    const overlap = Math.floor(rate / 4);
    const data = new Float32Array(length + overlap);
    let seed = 0x515549 ^ (id.charCodeAt(0) * 2654435761);
    let fast = 0, low = 0, bass = 0;
    for (let i = -overlap; i < data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const white = seed / 2147483648 - 1;
      fast += (white - fast) * 0.26;
      low += (white - low) * 0.052;
      bass += (white - bass) * 0.014;
      if (i < 0) continue;
      const phase = (2 * Math.PI * i) / length;
      let sample = 0;
      if (id === "rain") {
        sample = (0.52 * fast + 0.24 * low) * (0.78 + 0.14 * Math.sin(phase * 2));
      } else if (id === "fire") {
        const crackle = (seed & 0x1fff) === 7 ? (white * 0.55) : 0;
        sample = 0.82 * low + 0.55 * bass + crackle;
      } else if (id === "wind") {
        sample = (0.3 * fast + 0.58 * low + 0.14 * bass) * (0.45 + 0.3 * Math.sin(phase));
      } else if (id === "brown") {
        sample = 1.25 * low + 0.58 * bass;
      } else if (id === "cafe") {
        sample = 0.78 * low + 0.26 * bass + 0.06 * fast * (1 + Math.sin(phase * 3));
      } else {
        // waves
        const swell = 0.35 + 0.52 * Math.pow(0.5 - 0.5 * Math.cos(phase), 1.4);
        sample = (0.45 * fast + 0.75 * low + 0.35 * bass) * swell;
      }
      data[i] = Math.max(-0.98, Math.min(0.98, sample));
    }
    for (let i = 0; i < overlap; i++) {
      const mix = (1 - Math.cos((Math.PI * i) / overlap)) / 2;
      data[i] = data[length + i] * (1 - mix) + data[i] * mix;
    }
    return data.subarray(0, length);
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
      if (!this.buffers.has(track.id)) {
        const samples = synthesizeTrack(track.id);
        const buffer = ctx.createBuffer(1, samples.length, RATE);
        buffer.getChannelData(0).set(samples);
        this.buffers.set(track.id, buffer);
      }
      const source = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      [filter.type, filter.frequency.value, filter.Q.value] = track.filter;
      gain.gain.setValueAtTime(0, ctx.currentTime);
      source.buffer = this.buffers.get(track.id);
      source.loop = true;
      source.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterNode);
      source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); };
      source.start();
      this.nodes.set(track.id, { source, filter, gain });
    }

    stop() {
      if (!this.active) return;
      this.active = false;
      if (!this.context || !this.masterNode) return;
      const now = this.context.currentTime;
      this._ramp(this.masterNode.gain, 0, now);
      for (const [id, entry] of this.nodes.entries()) {
        this._ramp(entry.gain.gain, 0, now);
        try { entry.source.stop(now + FADE + 0.04); } catch { /* already stopped */ }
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
        for (const [index, freq] of [523.25, 659.25, 783.99].entries()) {
          const osc = ctx.createOscillator();
          const env = ctx.createGain();
          const start = ctx.currentTime + index * 0.14;
          osc.type = "sine";
          osc.frequency.value = freq;
          env.gain.setValueAtTime(0, start);
          env.gain.linearRampToValueAtTime(0.08, start + 0.03);
          env.gain.linearRampToValueAtTime(0, start + 0.36);
          osc.connect(env);
          env.connect(ctx.destination);
          osc.onended = () => { osc.disconnect(); env.disconnect(); };
          osc.start(start);
          osc.stop(start + 0.38);
        }
        return true;
      } catch {
        return false;
      }
    }
  }

  root.QuietMixer = { TRACKS, SCENES, emptyLevels, normalizeLevels, synthesizeTrack, AmbientMixer };
})(typeof window === "undefined" ? globalThis : window);
