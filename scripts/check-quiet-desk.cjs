"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

global.window = globalThis;
const root = path.resolve(__dirname, "..");
require(path.join(root, "web/audio-mixer.js"));
require(path.join(root, "web/timer.js"));
require(path.join(root, "web/store.js"));

const { TRACKS, SCENES, synthesizeTrack, normalizeLevels, AmbientMixer } = global.QuietMixer;
const { FocusTimer, breathingCue } = global.QuietTimer;
const Store = global.QuietStore;

test("all six ambient tracks synthesize bounded decorrelated stereo seamless loops", () => {
  assert.equal(TRACKS.length, 6);
  for (const track of TRACKS) {
    const [left, right] = synthesizeTrack(track.id, 4000, 4);
    assert.equal(left.length, 16000);
    assert.equal(right.length, 16000);
    let diff = 0;
    for (const channel of [left, right]) {
      let maxAbs = 0;
      for (let i = 0; i < channel.length; i++) {
        assert.ok(Number.isFinite(channel[i]));
        const abs = Math.abs(channel[i]);
        if (abs > maxAbs) maxAbs = abs;
      }
      assert.ok(maxAbs > 0.02 && maxAbs <= 0.96, `${track.id} amplitude ${maxAbs} out of expected range`);
    }
    for (let i = 0; i < 64; i++) diff += Math.abs(left[i] - right[i]);
    assert.ok(diff > 0.01, `${track.id} L/R channels must be decorrelated stereo`);
  }
});

test("AmbientMixer degrades safely without AudioContext and enforces cold-start mute", async () => {
  const mixer = new AmbientMixer({});
  assert.equal(mixer.active, false);
  assert.equal(await mixer.start(), false);
  assert.equal(mixer.active, false);
  assert.equal(mixer.playChime(), false);
  assert.deepEqual(normalizeLevels({ rain: 150, fire: -10, wind: 42 }), {
    rain: 100, fire: 0, wind: 42, brown: 0, cafe: 0, waves: 0,
  });
});

test("AmbientMixer starts on user gesture, crossfades tracks, and stops cleanly", async () => {
  const started = [];
  const stopped = [];
  class FakeAudioContext {
    constructor() { this.state = "running"; this.currentTime = 1; this.sampleRate = 24000; this.destination = {}; }
    createGain() {
      return {
        gain: { value: 0, setValueAtTime() {}, cancelScheduledValues() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {}, disconnect() {},
      };
    }
    createBiquadFilter() {
      return { type: "lowpass", frequency: { value: 0 }, Q: { value: 0 }, connect() {}, disconnect() {} };
    }
    createBuffer(ch, len) {
      const bufs = Array.from({ length: ch }, () => new Float32Array(len));
      return { getChannelData: (index) => bufs[index] };
    }
    createBufferSource() {
      return {
        buffer: null, loop: false, connect() {}, disconnect() {},
        start: () => started.push(1),
        stop: () => stopped.push(1),
      };
    }
    createOscillator() {
      return { type: "sine", frequency: { value: 0 }, connect() {}, disconnect() {}, start() {}, stop() {} };
    }
  }
  const mixer = new AmbientMixer({ AudioContext: FakeAudioContext });
  assert.equal(await mixer.start(), true);
  assert.equal(mixer.active, true);
  assert.ok(started.length >= 2);
  assert.equal(mixer.playChime(), true);
  await mixer.applyScene(SCENES[2].levels);
  mixer.stop();
  assert.equal(mixer.active, false);
  assert.ok(stopped.length >= 2);
});

test("FocusTimer tracks monotonic deadline, pauses accurately, and credits only natural finishes", () => {
  let now = 1000;
  const finished = [];
  const timer = new FocusTimer((phase) => (phase === "focus" ? 25 : 5), (phase, mins) => finished.push([phase, mins]), () => now);
  assert.equal(timer.formatRemaining(), "25:00");
  timer.start();
  now += 60000;
  assert.equal(timer.formatRemaining(), "24:00");
  timer.pause();
  now += 600000; // 10 minutes paused
  assert.equal(timer.formatRemaining(), "24:00");
  timer.start();
  now += 24 * 60000;
  assert.equal(timer.tick(), true);
  assert.deepEqual(finished, [["focus", 25]]);
  assert.equal(timer.phase, "break");
  timer.skip();
  assert.equal(timer.phase, "focus");
  assert.equal(finished.length, 1); // skip never credits
});

test("Store tracks daily focus, streak, 30-day heatmap, and period Markdown export", () => {
  const state = Store.defaultState();
  state.settings.dailyGoalMinutes = 50;
  const today = new Date(2026, 11, 6, 12, 0, 0);
  const yesterday = new Date(2026, 11, 5, 12, 0, 0);
  Store.recordFocus(state, 50, yesterday);
  Store.recordFocus(state, 25, today);
  assert.equal(Store.focusStreak(state, today), 1); // yesterday met, today not yet
  Store.recordFocus(state, 25, today);
  assert.equal(Store.focusStreak(state, today), 2);
  assert.equal(state.tasks[0].pomodoros, 3);

  const heat = Store.heatmapDays(state, 30, today);
  assert.equal(heat.length, 30);
  assert.equal(heat[29].level, 3);
  assert.equal(heat[29].minutes, 50);

  const report = Store.periodSummary(state, 7, today);
  assert.equal(report.current.minutes, 100);
  assert.equal(report.current.metDays, 2);
  const md = Store.exportReportMarkdown(report);
  assert.match(md, /# 静案 · QuietDesk 本周专注复盘/);
  assert.match(md, /专注时长：100 分钟/);
});

test("Store exports and imports plaintext and AES-256-GCM encrypted backups", async () => {
  const state = Store.defaultState();
  state.tasks.push({ id: "t2", title: "写完技术文档", done: false, pomodoros: 2, createdAt: 2 });
  const plain = await Store.serializeBackup(state, "");
  assert.equal(JSON.parse(plain).format, Store.BACKUP_FORMAT);
  const restoredPlain = await Store.parseBackup(plain, "");
  assert.ok(restoredPlain.tasks.some((t) => t.title === "写完技术文档"));

  const encrypted = await Store.serializeBackup(state, "quiet-secret-1");
  assert.equal(JSON.parse(encrypted).format, Store.ENCRYPTED_FORMAT);
  assert.doesNotMatch(encrypted, /写完技术文档|quiet-secret-1/);
  const restoredEnc = await Store.parseBackup(encrypted, "quiet-secret-1");
  assert.ok(restoredEnc.tasks.some((t) => t.title === "写完技术文档"));

  await assert.rejects(Store.parseBackup(encrypted, ""), /解密口令/);
  await assert.rejects(Store.parseBackup(encrypted, "wrong-pass"), /口令错误/);
});

test("Service Worker shellFiles caches every web asset and avoids auto-skipWaiting", () => {
  const sw = fs.readFileSync(path.join(root, "web/sw.js"), "utf8");
  for (const file of fs.readdirSync(path.join(root, "web"))) {
    if (file === "sw.js") continue;
    assert.ok(sw.includes(`"${file}"`), `web/sw.js missing ${file}`);
  }
  const installBlock = sw.match(/addEventListener\("install"[\s\S]*?\n\}\);/);
  assert.ok(installBlock, "install handler must exist");
  assert.doesNotMatch(installBlock[0], /skipWaiting\(/, "install must not auto-skipWaiting");
  assert.match(sw, /SKIP_WAITING/, "sw.js should support explicit SKIP_WAITING message");
});

test("validateBackupPayload and parseBackup reject malformed, oversized, or corrupted backups", async () => {
  await assert.rejects(Store.parseBackup("{not-json", ""), /有效的 JSON/);
  await assert.rejects(Store.parseBackup(JSON.stringify({ format: "other", state: {} }), ""), /无法识别/);
  assert.throws(() => Store.validateBackupPayload(null), /无法识别/);
  assert.throws(() => Store.validateBackupPayload({ format: Store.BACKUP_FORMAT, state: [] }), /无法识别/);
  assert.throws(() => Store.validateBackupPayload({ format: Store.BACKUP_FORMAT, state: { settings: "bad" } }), /设置字段/);
  assert.throws(() => Store.validateBackupPayload({ format: Store.BACKUP_FORMAT, state: { tasks: [{ id: "t1", title: "   " }] } }), /损坏的任务/);
  assert.throws(() => Store.validateBackupPayload({ format: Store.BACKUP_FORMAT, state: { tasks: [{ id: "", title: "ok" }] } }), /损坏的任务/);
  assert.throws(() => Store.validateBackupPayload({ format: Store.BACKUP_FORMAT, state: { habits: [{ id: "h1", name: "ok", days: [] }] } }), /损坏的习惯/);
  assert.throws(() => Store.validateBackupPayload({ format: Store.BACKUP_FORMAT, state: { customScenes: [{ id: "s1", name: "" }] } }), /损坏的自定义声景/);
  assert.throws(() => Store.validateBackupPayload({ format: Store.BACKUP_FORMAT, state: { daily: { "bad-date": { minutes: 10, sessions: 1 } } } }), /损坏的专注日志/);
  assert.throws(() => Store.validateBackupPayload({ format: Store.BACKUP_FORMAT, state: { daily: { "2026-12-06": { minutes: -5, sessions: 1 } } } }), /损坏的专注日志/);

  const huge = "x".repeat(Store.MAX_BACKUP_BYTES + 16);
  await assert.rejects(Store.parseBackup(huge, ""), /超过 5 MiB/);
});

test("Encryption enforces >= 8 char passphrase on new backups, keeps old short-passphrase decrypt compatibility, and validates PBKDF2/salt/iv bounds", async () => {
  const state = Store.defaultState();
  state.tasks.push({ id: "t-sec", title: "加密回归任务", done: false, pomodoros: 1, createdAt: 10 });

  // New encrypted backups require passphrase >= 8 characters
  await assert.rejects(Store.serializeBackup(state, "short7"), /至少需要 8/);
  await assert.rejects(Store.encryptBackup({ format: Store.BACKUP_FORMAT, state }, "1234567"), /至少需要 8/);

  // Simulate an older backup encrypted with a short passphrase (< 8 chars) and custom valid iterations (150000)
  const payload = { format: Store.BACKUP_FORMAT, exportedAt: 1700000000, state };
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const baseKey = await crypto.subtle.importKey("raw", new TextEncoder().encode("old4"), "PBKDF2", false, ["deriveKey"]);
  const aesKey = await crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: 150000 },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"]
  );
  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, tagLength: 128 },
    aesKey,
    new TextEncoder().encode(JSON.stringify(payload))
  );
  const legacyEnvelope = {
    format: Store.ENCRYPTED_FORMAT,
    version: 1,
    kdf: "PBKDF2-SHA256",
    iterations: 150000,
    salt: Buffer.from(salt).toString("base64"),
    cipher: "AES-256-GCM",
    iv: Buffer.from(iv).toString("base64"),
    ciphertext: Buffer.from(cipherBuf).toString("base64"),
  };

  // Old short passphrase decrypts cleanly
  const restoredLegacy = await Store.parseBackup(JSON.stringify(legacyEnvelope), "old4");
  assert.ok(restoredLegacy.tasks.some((t) => t.title === "加密回归任务"));

  // PBKDF2 iterations bounds: < 100000 and > 600000 must be rejected
  await assert.rejects(Store.decryptBackup({ ...legacyEnvelope, iterations: 99999 }, "old4"), /迭代参数/);
  await assert.rejects(Store.decryptBackup({ ...legacyEnvelope, iterations: 600001 }, "old4"), /迭代参数/);
  await assert.rejects(Store.decryptBackup({ ...legacyEnvelope, iterations: 210000.5 }, "old4"), /迭代参数/);

  // Salt and IV byte length validation (must be 16 and 12)
  await assert.rejects(Store.decryptBackup({ ...legacyEnvelope, salt: Buffer.alloc(8).toString("base64") }, "old4"), /参数损坏/);
  await assert.rejects(Store.decryptBackup({ ...legacyEnvelope, iv: Buffer.alloc(16).toString("base64") }, "old4"), /参数损坏/);
});

test("saveState tracks monotonic _rev, detects cross-tab conflicts, and reports QuotaExceededError", () => {
  const prevStorage = global.localStorage;
  try {
    const map = new Map();
    let throwQuota = false;
    global.localStorage = {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => {
        if (throwQuota) {
          const err = new Error("Quota exceeded");
          err.name = "QuotaExceededError";
          throw err;
        }
        map.set(k, String(v));
      },
      removeItem: (k) => map.delete(k),
    };

    const tabA = Store.loadState();
    assert.equal(tabA._rev, 0);
    const res1 = Store.saveState(tabA);
    assert.deepEqual(res1, { ok: true, rev: 1, conflict: false, error: null });
    assert.equal(tabA._rev, 1);

    // Tab B loads at rev 1, then Tab A writes rev 2
    const tabB = Store.loadState();
    assert.equal(tabB._rev, 1);
    const res2 = Store.saveState(tabA);
    assert.deepEqual(res2, { ok: true, rev: 2, conflict: false, error: null });

    // Tab B tries to save stale rev 1 -> conflict detected!
    const conflictRes = Store.saveState(tabB);
    assert.equal(conflictRes.ok, false);
    assert.equal(conflictRes.conflict, true);
    // A remote storage event can flag a collision even if both tabs wrote the same revision.
    const equalRev = Store.saveState(Store.loadState(), { conflict: true });
    assert.equal(equalRev.conflict, true);
    assert.equal(conflictRes.rev, 2);

    // Forced save (e.g. confirmed backup import) succeeds and advances _rev
    const forcedRes = Store.saveState(tabB, { force: true });
    assert.deepEqual(forcedRes, { ok: true, rev: 3, conflict: false, error: null });

    // QuotaExceededError is caught and surfaced cleanly
    throwQuota = true;
    const quotaRes = Store.saveState(tabB);
    assert.equal(quotaRes.ok, false);
    assert.equal(quotaRes.conflict, false);
    assert.match(quotaRes.error, /QuotaExceededError/);
  } finally {
    if (prevStorage === undefined) delete global.localStorage;
    else global.localStorage = prevStorage;
  }
});

test("Service Worker keeps the active release intact until the waiting release is approved", async () => {
  const source = fs.readFileSync(path.join(path.join(root, "web"), "sw.js"), "utf8");
  const scope = "https://pwa.example.test/project/";
  const releases = new Map();
  const caches = {
    async open(key) {
      if (!releases.has(key)) releases.set(key, new Map());
      const entries = releases.get(key);
      return {
        async addAll(requests) {
          const pending = [];
          for (const request of requests) {
            assert.equal(request.cache, "reload");
            if (failInstall && request.url.endsWith("/styles.css")) throw new Error("asset unavailable");
            pending.push([request.url, request.url]);
          }
          for (const [url, response] of pending) entries.set(url, response);
        },
        async match(url) { return entries.get(url); },
      };
    },
    async keys() { return [...releases.keys()]; },
    async delete(key) { return releases.delete(key); },
  };
  let failInstall = false;
  function startWorker(revision) {
    const handlers = new Map();
    const lifecycle = { skipCalls: 0, claimCalls: 0 };
    const self = {
      registration: { scope },
      addEventListener(type, handler) { handlers.set(type, handler); },
      async skipWaiting() { lifecycle.skipCalls++; },
      clients: { async claim() { lifecycle.claimCalls++; } },
    };
    vm.runInNewContext(source.replace("1.0.0-dev", revision), { self, caches, Request, URL,
      fetch: () => { throw new Error("unexpected offline network request"); } });
    function emit(type, event = {}) {
      let work;
      handlers.get(type)({ ...event, waitUntil(p) { work = p; }, respondWith(p) { work = p; } });
      return work;
    }
    return { emit, lifecycle };
  }
  const live = startWorker("old-release");
  await live.emit("install");
  await live.emit("activate");
  const request = { url: scope, mode: "navigate", method: "GET" };
  const oldKey = [...releases.keys()][0];
  const oldIndex = scope + "index.html";
  releases.get(oldKey).set(oldIndex, "old release");
  const next = startWorker("new-release");
  failInstall = true;
  await assert.rejects(next.emit("install"), /asset unavailable/);
  assert.equal(await live.emit("fetch", { request }), "old release");
  assert.equal(next.lifecycle.skipCalls, 0);
  failInstall = false;
  await next.emit("install");
  assert.equal(next.lifecycle.skipCalls, 0);
  assert.equal(next.lifecycle.claimCalls, 0);
  assert.equal(await live.emit("fetch", { request }), "old release");
  assert.equal(next.emit("fetch", { request: { url: scope + "api/private", method: "GET" } }), undefined);
  next.emit("message", { data: { type: "unrelated" } });
  assert.equal(next.lifecycle.skipCalls, 0);
  await next.emit("message", { data: { type: "SKIP_WAITING" } });
  assert.equal(next.lifecycle.skipCalls, 1);
  await next.emit("activate");
  assert.equal(next.lifecycle.claimCalls, 1);
  assert.equal(releases.has(oldKey), false);
  assert.equal(await next.emit("fetch", { request }), oldIndex);
});

test("A Service Worker update never reloads an unconfirmed tab", async () => {
  const source = fs.readFileSync(path.join(path.join(root, "web"), "app.js"), "utf8");
  const register = source.match(/^([ \t]*)function registerServiceWorker\(\) \{[\s\S]*?^\1\}/m);
  assert.ok(register);
  async function tab(controller = {}) {
    const events = new Map();
    const notice = { hidden: true };
    const button = {};
    const stats = { requests: 0, reloads: 0 };
    const waiting = { state: "installed", postMessage(message) { if (message.type === "SKIP_WAITING") stats.requests++; } };
    const registration = { waiting, addEventListener() {} };
    const serviceWorker = {
      controller,
      register: async () => registration,
      addEventListener(type, listener) { events.set(type, listener); }
    };
    const context = {
      navigator: { serviceWorker },
      window: { location: { reload() { stats.reloads++; } } },
      $: (id) => ({ "update-notice": notice, "update-refresh-btn": button })[id],
      showToast() {}, toast() {}, isEditMode: false, activeAbortController: null, timer: { running: false, pausedMs: null },
    };
    vm.runInNewContext(register[0] + "\nregisterServiceWorker();", context);
    await Promise.resolve();
    function activate() { serviceWorker.controller = {}; events.get("controllerchange")(); }
    return { activate, button, context, notice, stats };
  }
  const first = await tab(null);
  first.activate();
  assert.equal(first.notice.hidden, true);
  assert.equal(first.stats.reloads, 0);
  const other = await tab();
  other.activate();
  assert.equal(other.notice.hidden, false);
  assert.equal(other.stats.reloads, 0);
  const local = await tab();
  const setBusy = (flag) => {
    local.context.isEditMode = flag;
    local.context.activeAbortController = flag ? {} : null;
    local.context.timer.running = flag;
  };
  setBusy(true);
  local.button.onclick();
  assert.equal(local.stats.requests, 0);
  setBusy(false);
  local.button.onclick();
  assert.equal(local.stats.requests, 1);
  setBusy(true);
  local.activate();
  assert.equal(local.stats.reloads, 0);
  setBusy(false);
  local.button.onclick();
  assert.equal(local.stats.reloads, 1);
});

test("QuietDesk backup rejects partial workspaces, invalid calendar dates, and duplicate items", () => {
  const state = Store.defaultState();
  const envelope = (value) => ({ format: Store.BACKUP_FORMAT, state: value });
  assert.throws(() => Store.validateBackupPayload(envelope({})), /缺少/);
  assert.throws(() => Store.validateBackupPayload(envelope({ ...state, daily: { "2026-02-31": { minutes: 25 } } })), /专注日志/);
  assert.throws(() => Store.validateBackupPayload(envelope({ ...state, tasks: [state.tasks[0], state.tasks[0]] })), /任务记录/);
  assert.throws(() => Store.validateBackupPayload(envelope({ ...state, habits: [{ id: "h", name: "Read", days: { "2026-12-07": "false" } }] })), /习惯记录/);
});

test("v2.0: Task donePomodoros / estPomodoros tracking and backward-compatible normalization", () => {
  const legacy = Store.normalizeState({
    tasks: [{ id: "legacy-1", title: "旧版任务", done: false, pomodoros: 3, createdAt: 1 }],
    activeTaskId: "legacy-1",
  });
  assert.equal(legacy.tasks[0].donePomodoros, 3);
  assert.equal(legacy.tasks[0].pomodoros, 3);
  assert.equal(legacy.tasks[0].estPomodoros, 2);

  legacy.tasks[0].estPomodoros = 5;
  Store.recordFocus(legacy, 25, new Date(2026, 11, 7, 10, 0, 0), "#编码");
  assert.equal(legacy.tasks[0].donePomodoros, 4);
  assert.equal(legacy.tasks[0].pomodoros, 4);
  assert.equal(legacy.tasks[0].estPomodoros, 5);

  const envelope = (tasks) => ({ format: Store.BACKUP_FORMAT, state: { ...Store.defaultState(), tasks } });
  assert.throws(() => Store.validateBackupPayload(envelope([{ id: "t1", title: "超限", estPomodoros: 9 }])), /任务记录/);
  assert.throws(() => Store.validateBackupPayload(envelope([{ id: "t1", title: "为零", estPomodoros: 0 }])), /任务记录/);
});

test("v2.0: Focus session tagBreakdown aggregates into periodSummary and Markdown report", () => {
  const state = Store.defaultState();
  const day1 = new Date(2026, 11, 6, 9, 0, 0);
  const day2 = new Date(2026, 11, 7, 14, 0, 0);
  Store.recordFocus(state, 25, day1, "#编码");
  Store.recordFocus(state, 25, day2, "#编码");
  Store.recordFocus(state, 25, day2, "#阅读");

  const report = Store.periodSummary(state, 7, day2);
  assert.deepEqual(report.current.tagBreakdown, { "#编码": 50, "#阅读": 25 });

  const md = Store.exportReportMarkdown(report);
  assert.match(md, /## 专注标签分布/);
  assert.match(md, /- #编码：50 分钟（67%）/);
  assert.match(md, /- #阅读：25 分钟（33%）/);

  const badBackup = {
    format: Store.BACKUP_FORMAT,
    state: { ...state, daily: { "2026-12-07": { minutes: 25, sessions: 1, tagBreakdown: { "#编码": -5 } } } },
  };
  assert.throws(() => Store.validateBackupPayload(badBackup), /专注日志/);
});

test("v2.0: AmbientMixer.fadeOutAndStop schedules smooth fade ramp and stops cleanly", async () => {
  const ramps = [];
  const stopTimes = [];
  class FakeAudioContext {
    constructor() { this.state = "running"; this.currentTime = 10; this.sampleRate = 24000; this.destination = {}; }
    createGain() {
      return {
        gain: {
          value: 0.25,
          setValueAtTime() {},
          cancelScheduledValues() {},
          linearRampToValueAtTime(target, endTime) { ramps.push([target, endTime]); },
          exponentialRampToValueAtTime() {},
        },
        connect() {}, disconnect() {},
      };
    }
    createBiquadFilter() {
      return { type: "lowpass", frequency: { value: 0 }, Q: { value: 0 }, connect() {}, disconnect() {} };
    }
    createBuffer(ch, len) {
      const bufs = Array.from({ length: ch }, () => new Float32Array(len));
      return { getChannelData: (index) => bufs[index] };
    }
    createBufferSource() {
      return {
        buffer: null, loop: false, connect() {}, disconnect() {},
        start() {},
        stop: (when) => stopTimes.push(when),
      };
    }
    createOscillator() {
      return { type: "sine", frequency: { value: 0 }, connect() {}, disconnect() {}, start() {}, stop() {} };
    }
  }
  const mixer = new AmbientMixer({ AudioContext: FakeAudioContext });
  assert.equal(mixer.fadeOutAndStop(6), false); // inactive no-op
  assert.equal(await mixer.start(), true);
  ramps.length = 0;
  stopTimes.length = 0;

  assert.equal(mixer.fadeOutAndStop(6), true);
  assert.equal(mixer.active, false);
  assert.equal(mixer.nodes.size, 0);
  assert.ok(ramps.some(([target, endTime]) => target === 0 && endTime === 16));
  assert.ok(stopTimes.length >= 2 && stopTimes.every((t) => Math.abs(t - 16.05) < 1e-6));
});

test("v2.0: breathingCue computes 4-4-4 restorative breath phases accurately", () => {
  assert.deepEqual(breathingCue(0), { phase: "inhale", label: "吸气", seconds: 4, text: "吸气 4s" });
  assert.deepEqual(breathingCue(3500), { phase: "inhale", label: "吸气", seconds: 1, text: "吸气 1s" });
  assert.deepEqual(breathingCue(4000), { phase: "hold", label: "屏息", seconds: 4, text: "屏息 4s" });
  assert.deepEqual(breathingCue(8000), { phase: "exhale", label: "呼气", seconds: 4, text: "呼气 4s" });
  assert.deepEqual(breathingCue(11999), { phase: "exhale", label: "呼气", seconds: 1, text: "呼气 1s" });
  assert.deepEqual(breathingCue(12000), { phase: "inhale", label: "吸气", seconds: 4, text: "吸气 4s" });
});
