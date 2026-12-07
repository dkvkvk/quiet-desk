// QuietDesk UI controller.
(function () {
  "use strict";

  const { TRACKS, SCENES, AmbientMixer } = window.QuietMixer;
  const { FocusTimer } = window.QuietTimer;
  const Store = window.QuietStore;

  const CIRCUMFERENCE = 2 * Math.PI * 106;
  const $ = (id) => document.getElementById(id);
  const TRACK_ICONS = {
    rain: '<svg class="track-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M7 15a4 4 0 0 1 .9-7.9A5.5 5.5 0 0 1 18.6 9 3.5 3.5 0 0 1 18 16H7z"/><path d="M9 19l-1 2M13 19l-1 2M17 19l-1 2"/></svg>',
    fire: '<svg class="track-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3c2.5 3.2 5 5.6 5 9.2a5 5 0 1 1-10 0c0-2 1-4.1 2.4-5.7.2 1.5 1 2.4 2.1 2.4C11.1 7 11.4 4.8 12 3z"/></svg>',
    wind: '<svg class="track-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 8h11a2.5 2.5 0 1 0-2.5-2.5M3 12h15a2.5 2.5 0 1 1-2.5 2.5M3 16h8"/></svg>',
    brown: '<svg class="track-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 12h2l2-5 3 10 3-8 2 3h4"/></svg>',
    cafe: '<svg class="track-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 10h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5v-5z"/><path d="M16 11h2a2.5 2.5 0 0 1 0 5h-2"/><path d="M8 6c0-1 .8-1.5.8-2.5M12 6c0-1 .8-1.5.8-2.5"/></svg>',
    waves: '<svg class="track-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2 10c2.2-2.2 4.8-2.2 7 0s4.8 2.2 7 0 4.8-2.2 6 0"/><path d="M2 15c2.2-2.2 4.8-2.2 7 0s4.8 2.2 7 0 4.8-2.2 6 0"/></svg>',
  };

  let state = Store.loadState();
  let currentView = "desk";
  let heatDays = 30;
  let reportDays = 7;
  let zenMode = false;
  let toastTimer = null;

  const mixer = new AmbientMixer(window);
  mixer.levels = { ...state.settings.levels };
  mixer.masterVolume = state.settings.masterVolume;

  const timer = new FocusTimer(
    (phase) => (phase === "focus" ? state.settings.focusMinutes : state.settings.breakMinutes),
    (phase, minutes) => {
      if (phase === "focus") {
        Store.recordFocus(state, minutes);
        persistState();
        if (state.settings.autoStopAmbient && mixer.active) {
          mixer.stop();
          renderMixerState();
        }
        renderTasks();
        renderStats();
        toast(`专注 ${minutes} 分钟完成，休息一下吧。`);
      } else {
        toast("休息结束，准备进入下一轮专注。");
      }
      mixer.playChime();
      renderTimer();
    }
  );

  function toast(message) {
    const el = $("toast");
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }

  function persistState(options) {
    const res = Store.saveState(state, options);
    if (!res.ok) {
      if (res.conflict) {
        toast("检测到其他标签页已更新静案数据，为避免覆盖请刷新页面。");
      } else if (res.error?.name === "QuotaExceededError") {
        toast("本地存储空间已满，当前更改未能保存，请先导出备份。");
      } else {
        toast("保存本地数据失败，请检查浏览器存储权限。");
      }
    }
    return res;
  }

  function downloadFile(text, filename, type = "text/plain;charset=utf-8") {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function applyTheme() {
    const mode = state.settings.theme;
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    const resolved = mode === "system" ? (prefersDark ? "dark" : "light") : mode;
    document.documentElement.dataset.theme = resolved;
    document.documentElement.dataset.palette = state.settings.palette;
    $("theme-btn").textContent = mode === "system" ? "跟随系统" : mode === "dark" ? "墨砚暗色" : "素笺浅色";
  }

  function setZen(enabled) {
    zenMode = Boolean(enabled);
    document.documentElement.dataset.zen = zenMode ? "true" : "false";
    $("zen-bar").hidden = !zenMode;
  }

  function switchView(view) {
    currentView = ["desk", "journal", "studio"].includes(view) ? view : "desk";
    for (const id of ["desk", "journal", "studio"]) {
      $("view-" + id).hidden = id !== currentView;
    }
    document.querySelectorAll(".view-tab").forEach((tab) => {
      tab.setAttribute("aria-selected", String(tab.dataset.view === currentView));
    });
  }

  function paintSlider(slider) {
    if (slider) slider.style.setProperty("--pct", `${slider.value}%`);
  }

  function renderTimer() {
    const text = timer.formatRemaining();
    const phaseName = timer.phase === "focus" ? "专注中" : "休息中";
    $("timer-display").textContent = text;
    $("timer-phase").textContent = phaseName;
    $("zen-status").textContent = `${phaseName} · ${text}`;
    $("timer-toggle").textContent = timer.running ? "暂停" : timer.pausedMs !== null ? "继续专注" : "开始专注";
    $("timer-ring-wrap").classList.toggle("running", timer.running);
    const offset = CIRCUMFERENCE * (1 - timer.progress());
    $("ring-progress").style.strokeDashoffset = offset.toFixed(2);
    const active = state.tasks.find((task) => task.id === state.activeTaskId);
    $("active-task-label").textContent = active ? active.title : "自由专注";
    document.title = timer.running ? `${text} · ${phaseName} — 静案` : "静案 · QuietDesk";
    document.querySelectorAll("[data-preset]").forEach((btn) => {
      const [f, r] = btn.dataset.preset.split("/").map(Number);
      btn.setAttribute("aria-pressed", String(state.settings.focusMinutes === f && state.settings.breakMinutes === r));
    });
  }

  function syncSettingsInputs() {
    $("cfg-focus").value = state.settings.focusMinutes;
    $("cfg-break").value = state.settings.breakMinutes;
    $("cfg-goal").value = state.settings.dailyGoalMinutes;
    $("cfg-palette").value = state.settings.palette;
    $("cfg-auto-stop").checked = state.settings.autoStopAmbient;
    $("master-volume").value = state.settings.masterVolume;
    paintSlider($("master-volume"));
    $("master-volume-val").textContent = `${state.settings.masterVolume}%`;
  }

  function renderMixerState() {
    const power = $("mixer-power");
    power.textContent = mixer.active ? "静音停止" : "播放声景";
    power.setAttribute("aria-pressed", String(mixer.active));
    $("zen-audio-btn").textContent = mixer.active ? "白噪音：开" : "白噪音：关";
    document.querySelectorAll(".track-card").forEach((card) => {
      const id = card.dataset.trackId;
      const val = mixer.levels[id] || 0;
      card.classList.toggle("on", mixer.active && val > 0);
      const slider = card.querySelector("input[type='range']");
      const out = card.querySelector("output");
      if (slider) { slider.value = val; paintSlider(slider); }
      if (out) out.textContent = `${val}%`;
    });
  }

  function renderScenes() {
    const bar = $("scene-bar");
    bar.replaceChildren();
    const all = [...SCENES, ...state.customScenes.map((s) => ({ ...s, custom: true }))];
    for (const scene of all) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn-chip";
      btn.textContent = scene.name;
      btn.onclick = async () => {
        await mixer.applyScene(scene.levels, true);
        state.settings.levels = { ...mixer.levels };
        persistState();
        renderMixerState();
        toast(`已切换声景：${scene.name}`);
      };
      bar.append(btn);
      if (scene.custom) {
        const del = document.createElement("button");
        del.type = "button";
        del.className = "btn-quiet";
        del.textContent = "×";
        del.setAttribute("aria-label", `删除声景 ${scene.name}`);
        del.onclick = () => {
          state.customScenes = state.customScenes.filter((item) => item.id !== scene.id);
          persistState();
          renderScenes();
        };
        bar.append(del);
      }
    }
  }

  function buildTrackCards() {
    const list = $("track-list");
    list.replaceChildren();
    for (const track of TRACKS) {
      const card = document.createElement("div");
      card.className = "track-card";
      card.dataset.trackId = track.id;
      const top = document.createElement("div");
      top.className = "track-top";
      const labelWrap = document.createElement("div");
      labelWrap.className = "track-label";
      labelWrap.innerHTML = Object.prototype.hasOwnProperty.call(TRACK_ICONS, track.id) ? TRACK_ICONS[track.id] : "";
      const title = document.createElement("strong");
      title.textContent = track.name;
      labelWrap.append(title);
      const out = document.createElement("output");
      out.textContent = `${mixer.levels[track.id] || 0}%`;
      top.append(labelWrap, out);
      const desc = document.createElement("p");
      desc.className = "track-desc";
      desc.textContent = track.desc;
      const slider = document.createElement("input");
      slider.type = "range";
      slider.className = "quiet-slider";
      slider.min = "0";
      slider.max = "100";
      slider.value = String(mixer.levels[track.id] || 0);
      paintSlider(slider);
      slider.setAttribute("aria-label", `${track.name} 音量`);
      slider.oninput = async () => {
        const val = Number(slider.value);
        paintSlider(slider);
        out.textContent = `${val}%`;
        await mixer.setTrackLevel(track.id, val);
        state.settings.levels = { ...mixer.levels };
        persistState();
        renderMixerState();
      };
      card.append(top, desc, slider);
      list.append(card);
    }
    renderMixerState();
  }

  function renderTasks() {
    const today = state.daily[Store.localDay()] || { minutes: 0, sessions: 0 };
    $("today-metric").textContent = `今日 ${today.minutes} / ${state.settings.dailyGoalMinutes} 分钟 · ${today.sessions} 番茄`;
    const list = $("task-list");
    list.replaceChildren();
    if (!state.tasks.length) {
      const empty = document.createElement("li");
      empty.className = "muted small";
      empty.textContent = "暂无任务，添加一件此刻要专注的事吧。";
      list.append(empty);
      return;
    }
    for (const task of state.tasks) {
      const row = document.createElement("li");
      row.className = `item-row${task.id === state.activeTaskId ? " active" : ""}${task.done ? " done" : ""}`;
      const main = document.createElement("div");
      main.className = "item-main";
      const check = document.createElement("input");
      check.type = "checkbox";
      check.checked = task.done;
      check.setAttribute("aria-label", `完成任务 ${task.title}`);
      check.onchange = () => {
        task.done = check.checked;
        persistState();
        renderTasks();
      };
      const titleBtn = document.createElement("button");
      titleBtn.type = "button";
      titleBtn.className = "btn-quiet item-title";
      titleBtn.textContent = task.title;
      titleBtn.onclick = () => {
        state.activeTaskId = task.id;
        persistState();
        renderTasks();
        renderTimer();
      };
      main.append(check, titleBtn);
      const right = document.createElement("div");
      right.className = "row";
      if (task.pomodoros) {
        const count = document.createElement("span");
        count.className = "muted small";
        count.textContent = `${task.pomodoros}🍅`;
        right.append(count);
      }
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn-quiet";
      del.textContent = "×";
      del.setAttribute("aria-label", `删除任务 ${task.title}`);
      del.onclick = () => {
        state.tasks = state.tasks.filter((item) => item.id !== task.id);
        if (state.activeTaskId === task.id) state.activeTaskId = state.tasks[0]?.id || "";
        persistState();
        renderTasks();
        renderTimer();
      };
      right.append(del);
      row.append(main, right);
      list.append(row);
    }
  }

  function renderHabits() {
    const todayKey = Store.localDay();
    const list = $("habit-list");
    list.replaceChildren();
    for (const habit of state.habits) {
      const row = document.createElement("li");
      row.className = `item-row${habit.days[todayKey] ? " active" : ""}`;
      const main = document.createElement("label");
      main.className = "item-main";
      const check = document.createElement("input");
      check.type = "checkbox";
      check.checked = Boolean(habit.days[todayKey]);
      check.onchange = () => {
        if (check.checked) habit.days[todayKey] = true;
        else delete habit.days[todayKey];
        persistState();
        renderHabits();
        renderStats();
      };
      const name = document.createElement("span");
      name.className = "item-title";
      name.textContent = habit.name;
      main.append(check, name);
      const total = document.createElement("span");
      total.className = "muted small";
      total.textContent = `累计 ${Object.keys(habit.days).length} 天`;
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn-quiet";
      del.textContent = "×";
      del.setAttribute("aria-label", `删除习惯 ${habit.name}`);
      del.onclick = () => {
        state.habits = state.habits.filter((item) => item.id !== habit.id);
        persistState();
        renderHabits();
        renderStats();
      };
      row.append(main, total, del);
      list.append(row);
    }
  }

  function renderStats() {
    $("streak-badge").textContent = `连续达标 ${Store.focusStreak(state)} 天`;
    document.querySelectorAll("[data-heat-days]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(Number(btn.dataset.heatDays) === heatDays));
    });
    const grid = $("heatmap-grid");
    grid.replaceChildren();
    for (const cell of Store.heatmapDays(state, heatDays)) {
      const li = document.createElement("li");
      li.dataset.level = String(cell.level);
      const detail = `${cell.day} · 专注 ${cell.minutes} 分钟 · ${cell.sessions} 个番茄`;
      li.title = detail;
      li.setAttribute("aria-label", detail);
      grid.append(li);
    }

    document.querySelectorAll("[data-report-days]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(Number(btn.dataset.reportDays) === reportDays));
    });
    const report = Store.periodSummary(state, reportDays);
    const fmt = (n) => (n > 0 ? `+${n}` : n < 0 ? String(n) : "持平");
    const items = [
      ["专注分钟", `${report.current.minutes} 分`, fmt(report.delta.minutes)],
      ["完成番茄", `${report.current.sessions} 个`, fmt(report.delta.sessions)],
      ["达标天数", `${report.current.metDays} 天`, fmt(report.delta.metDays)],
      ["习惯打卡", `${report.current.habitChecks} 次`, fmt(report.delta.habitChecks)],
    ];
    const dl = $("report-grid");
    dl.replaceChildren();
    for (const [label, value, delta] of items) {
      const box = document.createElement("div");
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = value;
      const small = document.createElement("small");
      small.textContent = `较上期 ${delta}`;
      dd.append(small);
      box.append(dt, dd);
      dl.append(box);
    }
  }

  // Command Palette
  function buildCommands() {
    return [
      { title: "前往：专注书桌", tag: "desk", run: () => switchView("desk") },
      { title: "前往：复盘与微习惯", tag: "journal", run: () => switchView("journal") },
      { title: "前往：设置与加密备份", tag: "studio", run: () => switchView("studio") },
      { title: timer.running ? "暂停番茄钟" : "开始专注计时", tag: "timer", run: () => $("timer-toggle").click() },
      { title: mixer.active ? "静音停止白噪音" : "播放环境白噪音", tag: "audio", run: () => $("mixer-power").click() },
      { title: zenMode ? "退出沉浸书桌模式" : "进入沉浸书桌模式", tag: "zen", run: () => setZen(!zenMode) },
      { title: "切换深浅主题", tag: "theme", run: () => $("theme-btn").click() },
      { title: "导出复盘 Markdown", tag: "export", run: () => $("export-report-btn").click() },
      { title: "加密导出本地备份", tag: "backup", run: () => $("backup-enc-btn").click() },
      ...SCENES.map((scene) => ({
        title: `切换声景：${scene.name}`,
        tag: "scene",
        run: async () => {
          await mixer.applyScene(scene.levels, true);
          state.settings.levels = { ...mixer.levels };
          persistState();
          renderMixerState();
          toast(`已切换声景：${scene.name}`);
        },
      })),
    ];
  }

  let paletteIndex = 0;
  let paletteMatches = [];

  function openPalette() {
    const dialog = $("palette-dialog");
    const search = $("palette-search");
    const list = $("palette-list");
    const redraw = () => {
      const q = search.value.trim().toLowerCase();
      paletteMatches = buildCommands().filter((cmd) => !q || `${cmd.title} ${cmd.tag}`.toLowerCase().includes(q));
      paletteIndex = 0;
      list.replaceChildren();
      paletteMatches.forEach((cmd, idx) => {
        const li = document.createElement("li");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = idx === 0 ? "btn-quiet selected" : "btn-quiet";
        btn.textContent = cmd.title;
        btn.onclick = () => { dialog.close(); cmd.run(); };
        li.append(btn);
        list.append(li);
      });
    };
    search.value = "";
    search.oninput = redraw;
    search.onkeydown = (e) => {
      if (!paletteMatches.length) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        paletteIndex = (paletteIndex + (e.key === "ArrowDown" ? 1 : -1) + paletteMatches.length) % paletteMatches.length;
        list.querySelectorAll("button").forEach((b, i) => b.classList.toggle("selected", i === paletteIndex));
      } else if (e.key === "Enter") {
        e.preventDefault();
        const chosen = paletteMatches[paletteIndex];
        dialog.close();
        if (chosen) chosen.run();
      }
    };
    redraw();
    if (!dialog.open) dialog.showModal();
    search.focus();
  }

  function bindEvents() {
    $("timer-toggle").onclick = async () => {
      if (timer.running) timer.pause();
      else {
        await mixer.unlockChime();
        timer.start();
      }
      renderTimer();
    };
    $("timer-reset").onclick = () => { timer.reset(); renderTimer(); };
    $("timer-skip").onclick = () => { timer.skip(); renderTimer(); };

    document.querySelectorAll("[data-preset]").forEach((btn) => {
      btn.onclick = () => {
        const [f, r] = btn.dataset.preset.split("/").map(Number);
        state.settings.focusMinutes = f;
        state.settings.breakMinutes = r;
        persistState();
        if (!timer.running && timer.pausedMs === null) timer.reset();
        syncSettingsInputs();
        renderTimer();
      };
    });

    const saveNumberSetting = (id, key, min, max) => {
      $(id).onchange = () => {
        const val = Math.round(Number($(id).value));
        if (Number.isInteger(val) && val >= min && val <= max) {
          state.settings[key] = val;
          persistState();
          if (!timer.running && timer.pausedMs === null) timer.reset();
          renderTimer();
          renderTasks();
          renderStats();
        }
        syncSettingsInputs();
      };
    };
    saveNumberSetting("cfg-focus", "focusMinutes", 1, 180);
    saveNumberSetting("cfg-break", "breakMinutes", 1, 60);
    saveNumberSetting("cfg-goal", "dailyGoalMinutes", 10, 600);

    $("cfg-palette").onchange = () => {
      state.settings.palette = $("cfg-palette").value;
      persistState();
      applyTheme();
    };
    $("cfg-auto-stop").onchange = () => {
      state.settings.autoStopAmbient = $("cfg-auto-stop").checked;
      persistState();
    };

    $("mixer-power").onclick = async () => {
      if (mixer.active) mixer.stop();
      else await mixer.start();
      renderMixerState();
    };
    $("zen-audio-btn").onclick = () => $("mixer-power").click();
    $("master-volume").oninput = () => {
      const val = Number($("master-volume").value);
      paintSlider($("master-volume"));
      $("master-volume-val").textContent = `${val}%`;
      mixer.setMasterVolume(val);
      state.settings.masterVolume = val;
      persistState();
    };
    document.querySelectorAll(".view-tab").forEach((tab) => {
      tab.onclick = () => switchView(tab.dataset.view);
    });

    $("scene-save-form").onsubmit = (e) => {
      e.preventDefault();
      const name = $("scene-name-input").value.trim();
      if (!name) return;
      state.customScenes.push({ id: "scene-" + Date.now().toString(36), name: name.slice(0, 32), levels: { ...mixer.levels } });
      $("scene-name-input").value = "";
      persistState();
      renderScenes();
      toast(`已保存声景「${name}」`);
    };

    $("task-form").onsubmit = (e) => {
      e.preventDefault();
      const title = $("task-input").value.trim();
      if (!title) return;
      const task = { id: "task-" + Date.now().toString(36), title: title.slice(0, 160), done: false, pomodoros: 0, createdAt: Date.now() };
      state.tasks.unshift(task);
      state.activeTaskId = task.id;
      $("task-input").value = "";
      persistState();
      renderTasks();
      renderTimer();
    };

    $("habit-form").onsubmit = (e) => {
      e.preventDefault();
      const name = $("habit-input").value.trim();
      if (!name) return;
      state.habits.push({ id: "habit-" + Date.now().toString(36), name: name.slice(0, 60), days: {} });
      $("habit-input").value = "";
      persistState();
      renderHabits();
      renderStats();
    };

    document.querySelectorAll("[data-heat-days]").forEach((btn) => {
      btn.onclick = () => { heatDays = Number(btn.dataset.heatDays); renderStats(); };
    });
    document.querySelectorAll("[data-report-days]").forEach((btn) => {
      btn.onclick = () => { reportDays = Number(btn.dataset.reportDays); renderStats(); };
    });

    $("export-report-btn").onclick = () => {
      const report = Store.periodSummary(state, reportDays);
      downloadFile(Store.exportReportMarkdown(report), `quiet-desk-${reportDays === 7 ? "weekly" : "monthly"}-${Store.localDay()}.md`);
      toast("复盘 Markdown 已导出。");
    };

    $("backup-plain-btn").onclick = async () => {
      const text = await Store.serializeBackup(state, "");
      downloadFile(text, `quiet-desk-backup-${Store.localDay()}.json`, "application/json");
      toast("明文备份已导出。");
    };

    const clearPassphraseInput = () => {
      const input = $("backup-passphrase");
      if (input) input.value = "";
    };

    $("backup-enc-btn").onclick = async () => {
      let phrase = "";
      try {
        phrase = $("backup-passphrase")?.value || "";
        if (!phrase) {
          phrase = window.prompt("请输入备份加密口令（至少 8 位，导入时需同一口令）：") || "";
        }
        if (!phrase) return;
        const text = await Store.serializeBackup(state, phrase);
        downloadFile(text, `quiet-desk-backup-${Store.localDay()}.encrypted.json`, "application/json");
        toast("加密备份已导出（AES-256-GCM）。");
      } catch (err) {
        toast(`加密导出失败：${err.message}`);
      } finally {
        phrase = "";
        clearPassphraseInput();
      }
    };

    $("backup-import-input").onchange = async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      if (file.size > Store.MAX_BACKUP_BYTES) {
        clearPassphraseInput();
        toast("导入失败：备份文件超过 5 MiB 上限。");
        return;
      }
      let phrase = "";
      try {
        const text = await file.text();
        try {
          if (JSON.parse(text.replace(/^\uFEFF/, ""))?.format === Store.ENCRYPTED_FORMAT) {
            phrase = $("backup-passphrase")?.value || "";
            if (!phrase) {
              phrase = window.prompt("该备份已加密，请输入解密口令：") || "";
            }
          }
        } catch { /* handled by parseBackup */ }
        const imported = await Store.parseBackup(text, phrase);
        const focusDays = Object.keys(imported.daily).length;
        const summary = [
          "确认导入此备份并替换当前全部本地数据？",
          `• 任务：${imported.tasks.length} 项`,
          `• 微习惯：${imported.habits.length} 项`,
          `• 自定义声景：${imported.customScenes.length} 个`,
          `• 专注记录：${focusDays} 天`,
        ].join("\n");
        if (!window.confirm(summary)) {
          toast("已取消导入备份。");
          return;
        }
        state = imported;
        persistState({ force: true });
        mixer.levels = { ...state.settings.levels };
        mixer.masterVolume = state.settings.masterVolume;
        applyTheme();
        syncSettingsInputs();
        renderScenes();
        renderMixerState();
        renderTasks();
        renderHabits();
        renderStats();
        renderTimer();
        toast("备份导入成功。");
      } catch (err) {
        toast(`导入失败：${err.message}`);
      } finally {
        phrase = "";
        clearPassphraseInput();
      }
    };

    $("theme-btn").onclick = () => {
      const order = ["system", "light", "dark"];
      state.settings.theme = order[(order.indexOf(state.settings.theme) + 1) % order.length];
      persistState();
      applyTheme();
    };
    $("zen-btn").onclick = () => setZen(!zenMode);
    $("zen-exit-btn").onclick = () => setZen(false);
    $("palette-btn").onclick = openPalette;
    $("shortcuts-btn").onclick = () => $("shortcuts-dialog").showModal();
    document.querySelectorAll("[data-close-dialog]").forEach((btn) => {
      btn.onclick = () => btn.closest("dialog")?.close();
    });

    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openPalette();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        setZen(!zenMode);
        return;
      }
      if (e.key === "Escape" && zenMode && !document.querySelector("dialog[open]")) {
        setZen(false);
        return;
      }
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || document.querySelector("dialog[open]")) return;
      if (e.key === " ") { e.preventDefault(); $("timer-toggle").click(); }
      else if (e.key.toLowerCase() === "m") { $("mixer-power").click(); }
      else if (e.key === "?") { $("shortcuts-dialog").showModal(); }
    });

    const syncOnline = () => { $("offline-pill").hidden = navigator.onLine !== false; };
    window.addEventListener("online", syncOnline);
    window.addEventListener("offline", syncOnline);
    syncOnline();

    if (window.matchMedia) {
      window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
    }

    setInterval(() => { timer.tick(); renderTimer(); }, 250);
    document.addEventListener("visibilitychange", () => { timer.tick(); renderTimer(); });

    window.addEventListener("storage", (e) => {
      if (e.key !== Store.STORAGE_KEY || !e.newValue) return;
      try {
        const incoming = JSON.parse(e.newValue);
        if (Number.isInteger(incoming?._rev) && incoming._rev > (state._rev || 0)) {
          toast("检测到其他标签页更新了静案数据，刷新页面可同步最新状态。");
        }
      } catch {
        toast("检测到其他标签页修改了静案数据，建议刷新页面同步。");
      }
    });

    if ("serviceWorker" in navigator) {
      const hadController = Boolean(navigator.serviceWorker.controller);
      const bar = $("update-notice");
      let waitingWorker = null;
      let refreshing = false;

      const showUpdate = (worker) => {
        if (!worker || !hadController) return;
        waitingWorker = worker;
        bar.hidden = false;
      };

      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!hadController || refreshing) return;
        refreshing = true;
        window.location.reload();
      });

      $("update-refresh-btn").onclick = () => {
        if (timer.running) {
          const ok = window.confirm("当前番茄钟正在计时中，立即刷新将中断本次专注。确定要刷新以应用新版本吗？");
          if (!ok) return;
        }
        if (waitingWorker) {
          waitingWorker.postMessage({ type: "SKIP_WAITING" });
        } else {
          window.location.reload();
        }
      };

      $("update-dismiss-btn").onclick = () => { bar.hidden = true; };

      navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).then((reg) => {
        if (reg.waiting) showUpdate(reg.waiting);
        reg.addEventListener("updatefound", () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              showUpdate(installing);
            }
          });
        });
      }).catch(() => {});
    }
  }

  applyTheme();
  syncSettingsInputs();
  buildTrackCards();
  renderScenes();
  renderTasks();
  renderHabits();
  renderStats();
  renderTimer();
  bindEvents();
})();
