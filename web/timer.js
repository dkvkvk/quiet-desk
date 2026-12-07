// Monotonic-clock Pomodoro timer with background-tab drift immunity.
(function (root) {
  "use strict";

  const PRESETS = [
    { id: "classic", name: "经典 25/5", focus: 25, rest: 5 },
    { id: "deep", name: "深度 45/10", focus: 45, rest: 10 },
    { id: "long", name: "沉浸 60/15", focus: 60, rest: 15 },
  ];

  class FocusTimer {
    constructor(getMinutes, onComplete, clock = () => performance.now()) {
      this.getMinutes = getMinutes;
      this.onComplete = onComplete;
      this.clock = clock;
      this.phase = "focus";
      this.reset();
    }

    get running() { return this.deadline !== null; }

    reset() {
      this.deadline = null;
      this.duration = null;
      this.pausedMs = null;
    }

    skip() {
      this.phase = this.phase === "focus" ? "break" : "focus";
      this.reset();
    }

    totalMs() {
      const minutes = this.duration ?? this.getMinutes(this.phase);
      return Math.max(1, minutes) * 60000;
    }

    remainingMs(now = this.clock()) {
      if (this.deadline !== null) return Math.max(0, this.deadline - now);
      return this.pausedMs ?? this.totalMs();
    }

    progress(now = this.clock()) {
      const total = this.totalMs();
      return total ? Math.max(0, Math.min(1, 1 - this.remainingMs(now) / total)) : 0;
    }

    start() {
      if (this.deadline !== null) return;
      this.duration ??= Math.max(1, this.getMinutes(this.phase));
      this.deadline = this.clock() + (this.pausedMs ?? this.duration * 60000);
      this.pausedMs = null;
    }

    pause() {
      if (this.deadline === null || this.tick()) return;
      this.pausedMs = this.remainingMs();
      this.deadline = null;
    }

    tick() {
      if (this.deadline === null || this.remainingMs() > 0) return false;
      const finishedPhase = this.phase;
      const minutes = this.duration;
      this.skip();
      this.onComplete(finishedPhase, minutes);
      return true;
    }

    formatRemaining(now = this.clock()) {
      const seconds = Math.ceil(this.remainingMs(now) / 1000);
      const mins = Math.floor(seconds / 60);
      const secs = seconds % 60;
      return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
    }
  }

  // Calm 4-4-4 breathing cue (4s inhale -> 4s hold -> 4s exhale) for restorative breaks.
  function breathingCue(elapsedMs = 0) {
    const safeMs = Math.max(0, Number(elapsedMs) || 0);
    const secInCycle = Math.floor(safeMs / 1000) % 12;
    const phaseIndex = Math.floor(secInCycle / 4);
    const seconds = 4 - (secInCycle % 4);
    if (phaseIndex === 0) return { phase: "inhale", label: "吸气", seconds, text: `吸气 ${seconds}s` };
    if (phaseIndex === 1) return { phase: "hold", label: "屏息", seconds, text: `屏息 ${seconds}s` };
    return { phase: "exhale", label: "呼气", seconds, text: `呼气 ${seconds}s` };
  }

  root.QuietTimer = { PRESETS, FocusTimer, breathingCue };
})(typeof window === "undefined" ? globalThis : window);
