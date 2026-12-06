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

  root.QuietTimer = { PRESETS, FocusTimer };
})(typeof window === "undefined" ? globalThis : window);
