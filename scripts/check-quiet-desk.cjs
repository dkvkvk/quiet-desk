"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

global.window = globalThis;
const root = path.resolve(__dirname, "..");
require(path.join(root, "web/audio-mixer.js"));
require(path.join(root, "web/timer.js"));
require(path.join(root, "web/store.js"));

const { TRACKS, SCENES, synthesizeTrack, normalizeLevels, AmbientMixer } = global.QuietMixer;
const { FocusTimer } = global.QuietTimer;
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
    assert.deepEqual(res1, { ok: true, rev: 1 });
    assert.equal(tabA._rev, 1);

    // Tab B loads at rev 1, then Tab A writes rev 2
    const tabB = Store.loadState();
    assert.equal(tabB._rev, 1);
    const res2 = Store.saveState(tabA);
    assert.deepEqual(res2, { ok: true, rev: 2 });

    // Tab B tries to save stale rev 1 -> conflict detected!
    const conflictRes = Store.saveState(tabB);
    assert.equal(conflictRes.ok, false);
    assert.equal(conflictRes.conflict, true);
    assert.equal(conflictRes.storedRev, 2);
    assert.equal(conflictRes.localRev, 1);

    // Forced save (e.g. confirmed backup import) succeeds and advances _rev
    const forcedRes = Store.saveState(tabB, { force: true });
    assert.deepEqual(forcedRes, { ok: true, rev: 3 });

    // QuotaExceededError is caught and surfaced cleanly
    throwQuota = true;
    const quotaRes = Store.saveState(tabB);
    assert.equal(quotaRes.ok, false);
    assert.equal(quotaRes.conflict, false);
    assert.equal(quotaRes.error.name, "QuotaExceededError");
  } finally {
    if (prevStorage === undefined) delete global.localStorage;
    else global.localStorage = prevStorage;
  }
});
