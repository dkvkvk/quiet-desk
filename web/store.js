// Local-first store, habit tracker, heatmap, period reports & AES-256-GCM backups.
(function (root) {
  "use strict";

  const STORAGE_KEY = "quiet_desk_state_v1";
  const BACKUP_FORMAT = "quiet-desk-backup-1";
  const ENCRYPTED_FORMAT = "quiet-desk-encrypted-1";
  const KDF = "PBKDF2-SHA256";
  const ITERATIONS = 210000;
  const CIPHER = "AES-256-GCM";
  const MAX_BACKUP_BYTES = 8 * 1024 * 1024;

  function localDay(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function defaultState() {
    return {
      version: "1.0.0",
      settings: {
        theme: "system",
        palette: "paper",
        focusMinutes: 25,
        breakMinutes: 5,
        dailyGoalMinutes: 60,
        autoStopAmbient: true,
        masterVolume: 65,
        levels: root.QuietMixer ? root.QuietMixer.normalizeLevels(root.QuietMixer.SCENES[0].levels) : {},
      },
      customScenes: [],
      tasks: [
        { id: "task-welcome-1", title: "深度阅读或核心工作 25 分钟", done: false, pomodoros: 0, createdAt: 1 },
      ],
      activeTaskId: "task-welcome-1",
      habits: [
        { id: "habit-read", name: "静心阅读 20 分钟", days: {} },
        { id: "habit-focus", name: "完成 2 个番茄钟", days: {} },
        { id: "habit-walk", name: "远离屏幕散步休息", days: {} },
      ],
      daily: {}, // { "YYYY-MM-DD": { minutes: 0, sessions: 0 } }
    };
  }

  function normalizeState(raw) {
    const base = defaultState();
    if (!raw || typeof raw !== "object") return base;
    const s = raw.settings && typeof raw.settings === "object" ? raw.settings : {};
    base.settings = {
      theme: ["system", "light", "dark"].includes(s.theme) ? s.theme : "system",
      palette: ["paper", "moss"].includes(s.palette) ? s.palette : "paper",
      focusMinutes: Number.isInteger(s.focusMinutes) && s.focusMinutes >= 1 && s.focusMinutes <= 180 ? s.focusMinutes : 25,
      breakMinutes: Number.isInteger(s.breakMinutes) && s.breakMinutes >= 1 && s.breakMinutes <= 60 ? s.breakMinutes : 5,
      dailyGoalMinutes: Number.isInteger(s.dailyGoalMinutes) && s.dailyGoalMinutes >= 10 && s.dailyGoalMinutes <= 600 ? s.dailyGoalMinutes : 60,
      autoStopAmbient: typeof s.autoStopAmbient === "boolean" ? s.autoStopAmbient : true,
      masterVolume: Number.isFinite(Number(s.masterVolume)) ? Math.max(0, Math.min(100, Math.round(Number(s.masterVolume)))) : 65,
      levels: root.QuietMixer ? root.QuietMixer.normalizeLevels(s.levels) : (s.levels || {}),
    };
    if (Array.isArray(raw.customScenes)) {
      base.customScenes = raw.customScenes
        .filter((scene) => scene && typeof scene.id === "string" && typeof scene.name === "string" && scene.name.trim())
        .slice(0, 12)
        .map((scene) => ({
          id: scene.id,
          name: scene.name.trim().slice(0, 32),
          levels: root.QuietMixer ? root.QuietMixer.normalizeLevels(scene.levels) : (scene.levels || {}),
        }));
    }
    if (Array.isArray(raw.tasks)) {
      base.tasks = raw.tasks
        .filter((task) => task && typeof task.id === "string" && typeof task.title === "string" && task.title.trim())
        .slice(0, 200)
        .map((task) => ({
          id: task.id,
          title: task.title.trim().slice(0, 160),
          done: Boolean(task.done),
          pomodoros: Math.max(0, Math.floor(Number(task.pomodoros) || 0)),
          createdAt: Number(task.createdAt) || 0,
        }));
    }
    base.activeTaskId = base.tasks.some((task) => task.id === raw.activeTaskId) ? raw.activeTaskId : (base.tasks[0]?.id || "");
    if (Array.isArray(raw.habits)) {
      base.habits = raw.habits
        .filter((habit) => habit && typeof habit.id === "string" && typeof habit.name === "string" && habit.name.trim())
        .slice(0, 24)
        .map((habit) => {
          const days = {};
          if (habit.days && typeof habit.days === "object") {
            for (const [day, val] of Object.entries(habit.days)) {
              if (/^\d{4}-\d{2}-\d{2}$/.test(day) && val) days[day] = true;
            }
          }
          return { id: habit.id, name: habit.name.trim().slice(0, 60), days };
        });
    }
    if (raw.daily && typeof raw.daily === "object") {
      for (const [day, entry] of Object.entries(raw.daily)) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(day) && entry && typeof entry === "object") {
          const minutes = Math.max(0, Math.floor(Number(entry.minutes) || 0));
          const sessions = Math.max(0, Math.floor(Number(entry.sessions) || 0));
          if (minutes || sessions) base.daily[day] = { minutes, sessions };
        }
      }
    }
    return base;
  }

  function recordFocus(state, minutes, today = new Date()) {
    const clean = Math.max(1, Math.floor(Number(minutes) || 0));
    const day = localDay(today);
    const current = state.daily[day] || { minutes: 0, sessions: 0 };
    state.daily[day] = { minutes: current.minutes + clean, sessions: current.sessions + 1 };
    const active = state.tasks.find((task) => task.id === state.activeTaskId);
    if (active) active.pomodoros += 1;
    return state.daily[day];
  }

  function focusStreak(state, today = new Date()) {
    const goal = state.settings.dailyGoalMinutes;
    const cursor = new Date(today);
    cursor.setHours(0, 0, 0, 0);
    const met = (date) => (state.daily[localDay(date)]?.minutes || 0) >= goal;
    if (!met(cursor)) cursor.setDate(cursor.getDate() - 1);
    let streak = 0;
    while (met(cursor)) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
  }

  function heatmapDays(state, days = 30, today = new Date()) {
    const goal = state.settings.dailyGoalMinutes;
    const base = new Date(today);
    base.setHours(0, 0, 0, 0);
    return Array.from({ length: days }, (_, index) => {
      const date = new Date(base);
      date.setDate(date.getDate() + index - days + 1);
      const day = localDay(date);
      const entry = state.daily[day] || { minutes: 0, sessions: 0 };
      const ratio = goal ? entry.minutes / goal : 0;
      const level = entry.minutes === 0 ? 0 : ratio < 0.5 ? 1 : ratio < 1 ? 2 : 3;
      return { day, minutes: entry.minutes, sessions: entry.sessions, level };
    });
  }

  function periodSummary(state, days = 7, today = new Date()) {
    const base = new Date(today);
    base.setHours(0, 0, 0, 0);
    const goal = state.settings.dailyGoalMinutes;
    const collect = (offsetEnd) => {
      let minutes = 0, sessions = 0, metDays = 0, habitChecks = 0;
      let start = "", end = "";
      for (let i = days - 1; i >= 0; i--) {
        const d = new Date(base);
        d.setDate(d.getDate() - offsetEnd - i);
        const key = localDay(d);
        if (!start) start = key;
        end = key;
        const entry = state.daily[key];
        if (entry) {
          minutes += entry.minutes;
          sessions += entry.sessions;
          if (entry.minutes >= goal) metDays += 1;
        }
        for (const habit of state.habits) {
          if (habit.days[key]) habitChecks += 1;
        }
      }
      return { start, end, minutes, sessions, metDays, habitChecks };
    };
    const current = collect(0);
    const previous = collect(days);
    return {
      days,
      current,
      previous,
      delta: {
        minutes: current.minutes - previous.minutes,
        sessions: current.sessions - previous.sessions,
        metDays: current.metDays - previous.metDays,
        habitChecks: current.habitChecks - previous.habitChecks,
      },
    };
  }

  function exportReportMarkdown(report) {
    const fmtDelta = (n) => (n > 0 ? `+${n}` : n < 0 ? String(n) : "持平");
    const title = report.days === 7 ? "本周专注复盘" : "本月专注复盘";
    return [
      `# 静案 · QuietDesk ${title}`,
      "",
      `周期：${report.current.start} 至 ${report.current.end}（对比上期 ${report.previous.start} 至 ${report.previous.end}）`,
      "",
      `- 专注时长：${report.current.minutes} 分钟（${fmtDelta(report.delta.minutes)}）`,
      `- 完成番茄：${report.current.sessions} 个（${fmtDelta(report.delta.sessions)}）`,
      `- 达标天数：${report.current.metDays} 天（${fmtDelta(report.delta.metDays)}）`,
      `- 习惯打卡：${report.current.habitChecks} 次（${fmtDelta(report.delta.habitChecks)}）`,
      "",
    ].join("\n");
  }

  function bytesToBase64(bytes) {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }

  function base64ToBytes(b64) {
    const binary = atob((b64 || "").replace(/\s+/g, ""));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  async function deriveKey(crypto, passphrase, salt) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS },
      base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }

  async function serializeBackup(state, passphrase = "") {
    const payload = { format: BACKUP_FORMAT, exportedAt: Math.floor(Date.now() / 1000), state: normalizeState(state) };
    if (!passphrase) return JSON.stringify(payload, null, 2);
    const crypto = globalThis.crypto;
    if (!crypto?.subtle || !crypto?.getRandomValues) {
      throw new Error("当前环境不支持 Web Crypto 加密，请在 HTTPS 或本机安全页面使用。");
    }
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(crypto, passphrase, salt);
    const data = new TextEncoder().encode(JSON.stringify(payload));
    const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv, tagLength: 128 }, key, data);
    return JSON.stringify({
      format: ENCRYPTED_FORMAT, version: 1, kdf: KDF, iterations: ITERATIONS,
      salt: bytesToBase64(salt), cipher: CIPHER, iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(cipher)),
    }, null, 2);
  }

  async function parseBackup(text, passphrase = "") {
    if (new TextEncoder().encode(text).byteLength > MAX_BACKUP_BYTES) throw new Error("备份文件超过 8 MiB。");
    let raw;
    try { raw = JSON.parse(text.replace(/^\uFEFF/, "")); }
    catch { throw new Error("文件不是有效的 JSON。"); }
    if (raw?.format === ENCRYPTED_FORMAT) {
      if (!passphrase) throw new Error("该备份已加密，请输入解密口令。");
      const crypto = globalThis.crypto;
      if (!crypto?.subtle) throw new Error("当前环境不支持 Web Crypto 解密。");
      if (raw.version !== 1 || raw.kdf !== KDF || raw.iterations !== ITERATIONS || raw.cipher !== CIPHER) {
        throw new Error("加密备份格式无效或版本不受支持。");
      }
      const salt = base64ToBytes(raw.salt);
      const iv = base64ToBytes(raw.iv);
      const ciphertext = base64ToBytes(raw.ciphertext);
      if (salt.length !== 16 || iv.length !== 12 || ciphertext.length < 16) throw new Error("加密备份参数损坏。");
      const key = await deriveKey(crypto, passphrase, salt);
      try {
        const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv, tagLength: 128 }, key, ciphertext);
        raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(clear));
      } catch {
        throw new Error("解密口令错误，或备份文件已损坏。");
      }
    }
    if (!raw || raw.format !== BACKUP_FORMAT || !raw.state || typeof raw.state !== "object") {
      throw new Error("无法识别的静案备份格式。");
    }
    return normalizeState(raw.state);
  }

  function loadState() {
    try {
      const saved = root.localStorage?.getItem(STORAGE_KEY);
      return saved ? normalizeState(JSON.parse(saved)) : defaultState();
    } catch {
      return defaultState();
    }
  }

  function saveState(state) {
    try { root.localStorage?.setItem(STORAGE_KEY, JSON.stringify(normalizeState(state))); }
    catch { /* ignore quota error in private mode */ }
  }

  root.QuietStore = {
    STORAGE_KEY, BACKUP_FORMAT, ENCRYPTED_FORMAT, localDay, defaultState, normalizeState,
    recordFocus, focusStreak, heatmapDays, periodSummary, exportReportMarkdown,
    serializeBackup, parseBackup, loadState, saveState,
  };
})(typeof window === "undefined" ? globalThis : window);
