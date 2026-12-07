// Local-first store, habit tracker, heatmap, period reports & AES-256-GCM backups.
(function (root) {
  "use strict";

  const STORAGE_KEY = "quiet_desk_state_v1";
  const BACKUP_FORMAT = "quiet-desk-backup-1";
  const ENCRYPTED_FORMAT = "quiet-desk-encrypted-1";
  const KDF = "PBKDF2-SHA256";
  const ITERATIONS = 210000;
  const MIN_PBKDF2_ITERATIONS = 100000;
  const MAX_PBKDF2_ITERATIONS = 600000;
  const MIN_PASSPHRASE_LENGTH = 8;
  const CIPHER = "AES-256-GCM";
  const MAX_BACKUP_BYTES = 5 * 1024 * 1024;
  const FOCUS_TAGS = ["#深度工作", "#阅读", "#编码", "#写作", "#复盘"];

  function isPlainObject(val) {
    return Boolean(val) && typeof val === "object" && !Array.isArray(val);
  }

  function localDay(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function defaultState() {
    return {
      version: "1.0.0",
      _rev: 0,
      settings: {
        theme: "system",
        palette: "paper",
        focusMinutes: 25,
        breakMinutes: 5,
        dailyGoalMinutes: 60,
        autoStopAmbient: true,
        autoLinkAudio: false,
        activeTag: FOCUS_TAGS[0],
        masterVolume: 65,
        levels: root.QuietMixer ? root.QuietMixer.normalizeLevels(root.QuietMixer.SCENES[0].levels) : {},
      },
      customScenes: [],
      tasks: [
        { id: "task-welcome-1", title: "深度阅读或核心工作 25 分钟", done: false, pomodoros: 0, donePomodoros: 0, estPomodoros: 2, createdAt: 1 },
      ],
      activeTaskId: "task-welcome-1",
      habits: [
        { id: "habit-read", name: "静心阅读 20 分钟", days: {} },
        { id: "habit-focus", name: "完成 2 个番茄钟", days: {} },
        { id: "habit-walk", name: "远离屏幕散步休息", days: {} },
      ],
      daily: {}, // { "YYYY-MM-DD": { minutes: 0, sessions: 0, tagBreakdown?: { "#深度工作": 25 } } }
    };
  }

  function normalizeState(raw) {
    const base = defaultState();
    if (!raw || typeof raw !== "object") return base;
    base._rev = Number.isSafeInteger(raw._rev) && raw._rev >= 0 ? raw._rev : 0;
    const s = raw.settings && typeof raw.settings === "object" ? raw.settings : {};
    base.settings = {
      theme: ["system", "light", "dark"].includes(s.theme) ? s.theme : "system",
      palette: ["paper", "moss"].includes(s.palette) ? s.palette : "paper",
      focusMinutes: Number.isInteger(s.focusMinutes) && s.focusMinutes >= 1 && s.focusMinutes <= 180 ? s.focusMinutes : 25,
      breakMinutes: Number.isInteger(s.breakMinutes) && s.breakMinutes >= 1 && s.breakMinutes <= 60 ? s.breakMinutes : 5,
      dailyGoalMinutes: Number.isInteger(s.dailyGoalMinutes) && s.dailyGoalMinutes >= 10 && s.dailyGoalMinutes <= 600 ? s.dailyGoalMinutes : 60,
      autoStopAmbient: typeof s.autoStopAmbient === "boolean" ? s.autoStopAmbient : true,
      autoLinkAudio: typeof s.autoLinkAudio === "boolean" ? s.autoLinkAudio : false,
      activeTag: FOCUS_TAGS.includes(s.activeTag) ? s.activeTag : FOCUS_TAGS[0],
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
        .map((task) => {
          const doneCount = Math.max(0, Math.floor(Number(task.donePomodoros ?? task.pomodoros) || 0));
          const estRaw = Number(task.estPomodoros);
          const estPomodoros = Number.isInteger(estRaw) && estRaw >= 1 && estRaw <= 8 ? estRaw : 2;
          return {
            id: task.id,
            title: task.title.trim().slice(0, 160),
            done: Boolean(task.done),
            pomodoros: doneCount,
            donePomodoros: doneCount,
            estPomodoros,
            createdAt: Number(task.createdAt) || 0,
          };
        });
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
          const tagBreakdown = {};
          if (isPlainObject(entry.tagBreakdown)) {
            for (const [tag, val] of Object.entries(entry.tagBreakdown)) {
              const cleanTag = typeof tag === "string" ? tag.trim().slice(0, 20) : "";
              const mins = Math.max(0, Math.floor(Number(val) || 0));
              if (cleanTag && mins > 0) tagBreakdown[cleanTag] = mins;
            }
          }
          if (minutes || sessions) {
            base.daily[day] = Object.keys(tagBreakdown).length
              ? { minutes, sessions, tagBreakdown }
              : { minutes, sessions };
          }
        }
      }
    }
    return base;
  }

  function recordFocus(state, minutes, today = new Date(), tag = state.settings?.activeTag) {
    const clean = Math.max(1, Math.floor(Number(minutes) || 0));
    const day = localDay(today);
    const current = state.daily[day] || { minutes: 0, sessions: 0 };
    const tagBreakdown = isPlainObject(current.tagBreakdown) ? { ...current.tagBreakdown } : {};
    const cleanTag = typeof tag === "string" ? tag.trim().slice(0, 20) : "";
    if (cleanTag) tagBreakdown[cleanTag] = (tagBreakdown[cleanTag] || 0) + clean;
    state.daily[day] = Object.keys(tagBreakdown).length
      ? { minutes: current.minutes + clean, sessions: current.sessions + 1, tagBreakdown }
      : { minutes: current.minutes + clean, sessions: current.sessions + 1 };
    const active = state.tasks.find((task) => task.id === state.activeTaskId);
    if (active) {
      const nextDone = Math.max(0, Math.floor(Number(active.donePomodoros ?? active.pomodoros) || 0)) + 1;
      active.pomodoros = nextDone;
      active.donePomodoros = nextDone;
    }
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
      const tagBreakdown = {};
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
          if (isPlainObject(entry.tagBreakdown)) {
            for (const [tag, mins] of Object.entries(entry.tagBreakdown)) {
              if (Number(mins) > 0) tagBreakdown[tag] = (tagBreakdown[tag] || 0) + Number(mins);
            }
          }
        }
        for (const habit of state.habits) {
          if (habit.days[key]) habitChecks += 1;
        }
      }
      return { start, end, minutes, sessions, metDays, habitChecks, tagBreakdown };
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
    const lines = [
      `# 静案 · QuietDesk ${title}`,
      "",
      `周期：${report.current.start} 至 ${report.current.end}（对比上期 ${report.previous.start} 至 ${report.previous.end}）`,
      "",
      `- 专注时长：${report.current.minutes} 分钟（${fmtDelta(report.delta.minutes)}）`,
      `- 完成番茄：${report.current.sessions} 个（${fmtDelta(report.delta.sessions)}）`,
      `- 达标天数：${report.current.metDays} 天（${fmtDelta(report.delta.metDays)}）`,
      `- 习惯打卡：${report.current.habitChecks} 次（${fmtDelta(report.delta.habitChecks)}）`,
    ];
    const tags = Object.entries(report.current.tagBreakdown || {})
      .filter(([, mins]) => mins > 0)
      .sort((a, b) => b[1] - a[1]);
    if (tags.length) {
      const totalTagged = tags.reduce((sum, [, mins]) => sum + mins, 0);
      lines.push("", "## 专注标签分布", "");
      for (const [tag, mins] of tags) {
        const pct = totalTagged ? Math.round((mins / totalTagged) * 100) : 0;
        lines.push(`- ${tag}：${mins} 分钟（${pct}%）`);
      }
    }
    lines.push("");
    return lines.join("\n");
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

  function validateBackupPayload(raw) {
    if (!isPlainObject(raw) || raw.format !== BACKUP_FORMAT || !isPlainObject(raw.state)) {
      throw new Error("无法识别的静案备份格式。");
    }
    const st = raw.state;
    if (st.version !== undefined && st.version !== "1.0.0") throw new Error("不支持的静案备份版本。");
    const validDay = (day) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
      const date = new Date(day + "T00:00:00Z");
      return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === day;
    };
    const validCount = (value) => value === undefined || (Number.isSafeInteger(value) && value >= 0);
    const validId = (record, seen) => {
      if (!isPlainObject(record) || typeof record.id !== "string" || !record.id.trim() || seen.has(record.id)) return false;
      seen.add(record.id);
      return true;
    };
    if (st.settings !== undefined && !isPlainObject(st.settings)) {
      throw new Error("备份中的设置字段格式无效。");
    }
    if (st.tasks !== undefined) {
      if (!Array.isArray(st.tasks) || st.tasks.length > 200) throw new Error("备份中的任务列表格式无效。");
      const ids = new Set();
      for (const task of st.tasks) {
        if (!validId(task, ids) ||
            typeof task.title !== "string" || !task.title.trim()) {
          throw new Error("备份中包含损坏的任务记录。");
        }
        if (!validCount(task.pomodoros) || !validCount(task.donePomodoros) ||
            (task.estPomodoros !== undefined && (!Number.isInteger(task.estPomodoros) || task.estPomodoros < 1 || task.estPomodoros > 8)) ||
            (task.done !== undefined && typeof task.done !== "boolean")) {
          throw new Error("备份中包含损坏的任务记录。");
        }
      }
    }
    if (st.habits !== undefined) {
      if (!Array.isArray(st.habits) || st.habits.length > 24) throw new Error("备份中的习惯列表格式无效。");
      const ids = new Set();
      for (const habit of st.habits) {
        if (!validId(habit, ids) ||
            typeof habit.name !== "string" || !habit.name.trim() ||
            (habit.days !== undefined && (!isPlainObject(habit.days) ||
              !Object.entries(habit.days).every(([day, done]) => validDay(day) && typeof done === "boolean")))) {
          throw new Error("备份中包含损坏的习惯记录。");
        }
      }
    }
    if (st.customScenes !== undefined) {
      if (!Array.isArray(st.customScenes) || st.customScenes.length > 12) throw new Error("备份中的自定义声景格式无效。");
      const ids = new Set();
      for (const scene of st.customScenes) {
        if (!validId(scene, ids) ||
            typeof scene.name !== "string" || !scene.name.trim() ||
            (scene.levels !== undefined && !isPlainObject(scene.levels))) {
          throw new Error("备份中包含损坏的自定义声景记录。");
        }
      }
    }
    if (st.daily !== undefined) {
      if (!isPlainObject(st.daily)) throw new Error("备份中的专注记录格式无效。");
      for (const [day, entry] of Object.entries(st.daily)) {
        if (!validDay(day) || !isPlainObject(entry) || !validCount(entry.minutes) || !validCount(entry.sessions)) {
          throw new Error("备份中包含损坏的专注日志记录。");
        }
        if (entry.tagBreakdown !== undefined) {
          if (!isPlainObject(entry.tagBreakdown) ||
              !Object.entries(entry.tagBreakdown).every(([tag, mins]) => typeof tag === "string" && tag.trim() && validCount(mins))) {
            throw new Error("备份中包含损坏的专注日志记录。");
          }
        }
      }
    }
    if (!isPlainObject(st.settings) || !Array.isArray(st.tasks) || !Array.isArray(st.habits) ||
        !Array.isArray(st.customScenes) || !isPlainObject(st.daily)) {
      throw new Error("备份缺少任务、习惯、声景或专注记录。");
    }
    return normalizeState(st);
  }

  async function deriveKey(crypto, passphrase, salt, iterations = ITERATIONS) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations },
      base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }

  async function encryptBackup(payload, passphrase) {
    if (typeof passphrase !== "string" || [...passphrase].length < MIN_PASSPHRASE_LENGTH) {
      throw new Error(`加密口令至少需要 ${MIN_PASSPHRASE_LENGTH} 个字符。`);
    }
    const crypto = globalThis.crypto;
    if (!crypto?.subtle || !crypto?.getRandomValues) {
      throw new Error("当前环境不支持 Web Crypto 加密，请在 HTTPS 或本机安全页面使用。");
    }
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(crypto, passphrase, salt, ITERATIONS);
    const data = new TextEncoder().encode(JSON.stringify(payload));
    const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv, tagLength: 128 }, key, data);
    return {
      format: ENCRYPTED_FORMAT, version: 1, kdf: KDF, iterations: ITERATIONS,
      salt: bytesToBase64(salt), cipher: CIPHER, iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(cipher)),
    };
  }

  async function decryptBackup(raw, passphrase) {
    if (typeof raw === "string" && new TextEncoder().encode(raw).byteLength > MAX_BACKUP_BYTES) {
      throw new Error("备份文件超过 5 MiB。");
    }
    const envelope = typeof raw === "string" ? JSON.parse(raw.replace(/^\uFEFF/, "")) : raw;
    if (typeof passphrase !== "string" || !passphrase) {
      throw new Error("该备份已加密，请输入解密口令。");
    }
    const crypto = globalThis.crypto;
    if (!crypto?.subtle) throw new Error("当前环境不支持 Web Crypto 解密。");
    if (!isPlainObject(envelope) || envelope.format !== ENCRYPTED_FORMAT || envelope.version !== 1 ||
        envelope.kdf !== KDF || envelope.cipher !== CIPHER) {
      throw new Error("加密备份格式无效或版本不受支持。");
    }
    if (!Number.isInteger(envelope.iterations) ||
        envelope.iterations < MIN_PBKDF2_ITERATIONS ||
        envelope.iterations > MAX_PBKDF2_ITERATIONS) {
      throw new Error("加密备份迭代参数超出安全范围。");
    }
    let salt, iv, ciphertext;
    try {
      salt = base64ToBytes(envelope.salt);
      iv = base64ToBytes(envelope.iv);
      ciphertext = base64ToBytes(envelope.ciphertext);
    } catch {
      throw new Error("加密备份参数损坏。");
    }
    if (salt.length !== 16 || iv.length !== 12 || ciphertext.length < 16) {
      throw new Error("加密备份参数损坏。");
    }
    const key = await deriveKey(crypto, passphrase, salt, envelope.iterations);
    try {
      const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv, tagLength: 128 }, key, ciphertext);
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(clear));
    } catch {
      throw new Error("解密口令错误，或备份文件已损坏。");
    }
  }

  async function serializeBackup(state, passphrase = "") {
    const payload = { format: BACKUP_FORMAT, exportedAt: Math.floor(Date.now() / 1000), state: normalizeState(state) };
    if (!passphrase) return JSON.stringify(payload, null, 2);
    const encrypted = await encryptBackup(payload, passphrase);
    return JSON.stringify(encrypted, null, 2);
  }

  async function parseBackup(text, passphrase = "") {
    if (typeof text !== "string") throw new Error("备份内容无效。");
    if (new TextEncoder().encode(text).byteLength > MAX_BACKUP_BYTES) throw new Error("备份文件超过 5 MiB。");
    let raw;
    try { raw = JSON.parse(text.replace(/^\uFEFF/, "")); }
    catch { throw new Error("文件不是有效的 JSON。"); }
    if (raw?.format === ENCRYPTED_FORMAT) {
      raw = await decryptBackup(raw, passphrase);
    }
    return validateBackupPayload(raw);
  }

  function loadState() {
    try {
      const saved = root.localStorage?.getItem(STORAGE_KEY);
      return saved ? normalizeState(JSON.parse(saved)) : defaultState();
    } catch {
      return defaultState();
    }
  }

  function saveState(state, options = {}) {
    const localRev = Number.isSafeInteger(state?._rev) && state._rev >= 0 ? state._rev : 0;
    try {
      const target = root.localStorage;
      if (!target) throw new Error("当前环境不支持本地存储。");

      const saved = target.getItem(STORAGE_KEY);
      let storedRev = 0;
      if (saved !== null && saved !== undefined) {
        const existing = JSON.parse(saved);
        if (Number.isSafeInteger(existing?._rev) && existing._rev >= 0) storedRev = existing._rev;
      }
      if (!options.force && (options.conflict || storedRev !== localRev)) {
        return { ok: false, rev: storedRev, conflict: true, error: "检测到其他标签页已更新数据，请同步后再保存。" };
      }

      const rev = Math.max(storedRev, localRev) + 1;
      if (!Number.isSafeInteger(rev)) throw new Error("本地数据版本号超出范围。");
      const payload = { ...normalizeState(state), _rev: rev };
      target.setItem(STORAGE_KEY, JSON.stringify(payload));
      state._rev = rev;
      return { ok: true, rev, conflict: false, error: null };
    } catch (error) {
      const quotaExceeded = error?.name === "QuotaExceededError" ||
        error?.name === "NS_ERROR_DOM_QUOTA_REACHED" || error?.code === 22 || error?.code === 1014;
      return { ok: false, rev: localRev, conflict: false, quotaExceeded,
        error: quotaExceeded ? "本地存储空间已满（QuotaExceededError），请导出备份后清理空间。" : error.message };
    }
  }

  root.QuietStore = {
    STORAGE_KEY, BACKUP_FORMAT, ENCRYPTED_FORMAT, MAX_BACKUP_BYTES,
    MIN_PASSPHRASE_LENGTH, MIN_PBKDF2_ITERATIONS, MAX_PBKDF2_ITERATIONS, FOCUS_TAGS,
    localDay, defaultState, normalizeState, validateBackupPayload,
    recordFocus, focusStreak, heatmapDays, periodSummary, exportReportMarkdown,
    encryptBackup, decryptBackup, serializeBackup, parseBackup, loadState, saveState,
  };
})(typeof window === "undefined" ? globalThis : window);
