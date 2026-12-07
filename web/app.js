// QuietDesk UI controller.
(function () {
  "use strict";

  const { TRACKS, SCENES, AmbientMixer } = window.QuietMixer;
  const { FocusTimer, breathingCue } = window.QuietTimer;
  const Store = window.QuietStore;
  const TAG_COLORS = {
    "#深度工作": "#244b5a",
    "#阅读": "#2f6f52",
    "#编码": "#b97d3b",
    "#写作": "#6d597a",
    "#复盘": "#4f759b",
  };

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
  let storageConflict = false;
  let currentView = "desk";
  let heatDays = 30;
  let reportDays = 7;
  let zenMode = false;
  let toastTimer = null;
  let sleepDeadline = null;

  const mixer = new AmbientMixer(window);
  mixer.levels = { ...state.settings.levels };
  mixer.masterVolume = state.settings.masterVolume;

  const timer = new FocusTimer(
    (phase) => (phase === "focus" ? state.settings.focusMinutes : state.settings.breakMinutes),
    (phase, minutes) => {
      if (phase === "focus") {
        Store.recordFocus(state, minutes, new Date(), state.settings.activeTag);
        persistState();
        if ((state.settings.autoStopAmbient || state.settings.autoLinkAudio) && mixer.active) {
          sleepDeadline = null;
          if ($("sleep-timer-select")) $("sleep-timer-select").value = "0";
          mixer.fadeOutAndStop(2.5);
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

  function persistState(nextState = state) {
    const res = Store.saveState(nextState, { conflict: storageConflict });
    if (res.ok) state = nextState;
    if (res.conflict) storageConflict = true;
    if (!res.ok) {
      if (res.conflict) {
        toast("检测到其他标签页已更新静案数据，为避免覆盖请刷新页面。");
      } else if (res.quotaExceeded) {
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

  function switchView(view, updateHash = true) {
    currentView = ["desk", "journal", "studio"].includes(view) ? view : "desk";
    for (const id of ["desk", "journal", "studio"]) {
      $("view-" + id).hidden = id !== currentView;
    }
    document.querySelectorAll(".view-tab").forEach((tab) => {
      tab.setAttribute("aria-selected", String(tab.dataset.view === currentView));
    });
    if (updateHash && window.history?.replaceState) {
      try {
        window.history.replaceState(null, "", currentView === "desk" ? "#desk" : `#${currentView}`);
      } catch { /* ignore in restricted contexts */ }
    }
  }

  function syncViewFromHash() {
    const hash = (window.location.hash || "").replace(/^#/, "").toLowerCase();
    if (["desk", "journal", "studio"].includes(hash)) {
      switchView(hash, false);
    }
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
    const subLabel = $("active-task-label");
    if (timer.phase === "break" && timer.running) {
      const elapsed = Math.max(0, timer.totalMs() - timer.remainingMs());
      const cue = breathingCue(elapsed);
      subLabel.textContent = `4-4-4 呼吸 · ${cue.text}`;
      subLabel.classList.add("breathing-cue");
      subLabel.dataset.breathPhase = cue.phase;
    } else {
      const active = state.tasks.find((task) => task.id === state.activeTaskId);
      subLabel.textContent = active ? active.title : "自由专注";
      subLabel.classList.remove("breathing-cue");
      delete subLabel.dataset.breathPhase;
    }
    document.title = timer.running ? `${text} · ${phaseName} — 静案` : "静案 · QuietDesk";
    document.querySelectorAll("[data-preset]").forEach((btn) => {
      const [f, r] = btn.dataset.preset.split("/").map(Number);
      btn.setAttribute("aria-pressed", String(state.settings.focusMinutes === f && state.settings.breakMinutes === r));
    });
  }

  function renderFocusTags() {
    const bar = $("focus-tag-bar");
    if (!bar) return;
    bar.replaceChildren();
    for (const tag of Store.FOCUS_TAGS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn-chip";
      btn.textContent = tag;
      btn.setAttribute("aria-pressed", String(state.settings.activeTag === tag));
      btn.onclick = () => {
        state.settings.activeTag = tag;
        persistState();
        renderFocusTags();
      };
      bar.append(btn);
    }
  }

  function renderSleepTimer() {
    const pill = $("sleep-timer-pill");
    if (!pill) return;
    if (sleepDeadline === null) {
      pill.hidden = true;
      return;
    }
    const remSec = Math.max(0, Math.ceil((sleepDeadline - performance.now()) / 1000));
    const mins = Math.floor(remSec / 60);
    const secs = remSec % 60;
    pill.textContent = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")} 后渐弱`;
    pill.hidden = false;
  }

  function tickSleepTimer() {
    if (sleepDeadline === null) return;
    if (performance.now() >= sleepDeadline) {
      sleepDeadline = null;
      if ($("sleep-timer-select")) $("sleep-timer-select").value = "0";
      if (mixer.active) {
        mixer.fadeOutAndStop(6);
        renderMixerState();
        toast("定时渐弱完成，声景已柔和淡出。");
      } else {
        renderSleepTimer();
      }
      return;
    }
    renderSleepTimer();
  }

  function syncSettingsInputs() {
    $("cfg-focus").value = state.settings.focusMinutes;
    $("cfg-break").value = state.settings.breakMinutes;
    $("cfg-goal").value = state.settings.dailyGoalMinutes;
    $("cfg-palette").value = state.settings.palette;
    $("cfg-auto-stop").checked = state.settings.autoStopAmbient;
    if ($("mixer-auto-link")) $("mixer-auto-link").checked = state.settings.autoLinkAudio;
    $("master-volume").value = state.settings.masterVolume;
    paintSlider($("master-volume"));
    $("master-volume-val").textContent = `${state.settings.masterVolume}%`;
  }

  function renderMixerState() {
    const power = $("mixer-power");
    power.textContent = mixer.active ? "静音停止" : "播放声景";
    power.setAttribute("aria-pressed", String(mixer.active));
    const bars = $("audio-bars");
    if (bars) bars.classList.toggle("playing", mixer.active);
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
    renderSleepTimer();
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
        if (!persistState().ok) return;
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
      const donePomos = task.donePomodoros ?? task.pomodoros ?? 0;
      const estPomos = task.estPomodoros || 2;
      const count = document.createElement("button");
      count.type = "button";
      count.className = `pomo-pill${donePomos >= estPomos ? " met" : ""}`;
      count.textContent = `${donePomos}/${estPomos} 🍅`;
      count.title = "点击调整预估番茄数 (1-8)";
      count.setAttribute("aria-label", `任务 ${task.title} 已完成 ${donePomos} 个，预估 ${estPomos} 个番茄，点击调整预估`);
      count.onclick = () => {
        task.estPomodoros = (estPomos % 8) + 1;
        persistState();
        renderTasks();
      };
      right.append(count);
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

    const tagBox = $("tag-breakdown-box");
    if (tagBox) {
      tagBox.replaceChildren();
      const head = document.createElement("div");
      head.className = "tag-dist-head";
      const headTitle = document.createElement("span");
      headTitle.textContent = "标签专注分布";
      const entries = Object.entries(report.current.tagBreakdown || {})
        .filter(([, mins]) => mins > 0)
        .sort((a, b) => b[1] - a[1]);
      const totalTagged = entries.reduce((sum, [, mins]) => sum + mins, 0);
      const headTotal = document.createElement("span");
      headTotal.textContent = totalTagged ? `${totalTagged} 分钟` : "暂无标签记录";
      head.append(headTitle, headTotal);
      tagBox.append(head);

      if (!entries.length) {
        const empty = document.createElement("p");
        empty.className = "muted small";
        empty.textContent = "在书桌选择专注标签并完成番茄钟后，分布将显示于此。";
        tagBox.append(empty);
      } else {
        const bar = document.createElement("div");
        bar.className = "tag-dist-bar";
        const legend = document.createElement("ul");
        legend.className = "tag-dist-legend";
        entries.forEach(([tag, mins], idx) => {
          const pct = Math.round((mins / totalTagged) * 100);
          const color = TAG_COLORS[tag] || Object.values(TAG_COLORS)[idx % 5];
          const seg = document.createElement("span");
          seg.className = "tag-dist-seg";
          seg.style.width = `${(mins / totalTagged) * 100}%`;
          seg.style.background = color;
          seg.title = `${tag}：${mins} 分钟 (${pct}%)`;
          bar.append(seg);

          const li = document.createElement("li");
          const dot = document.createElement("span");
          dot.className = "tag-dot";
          dot.style.background = color;
          const label = document.createElement("span");
          label.textContent = `${tag} ${mins}分 (${pct}%)`;
          li.append(dot, label);
          legend.append(li);
        });
        tagBox.append(bar, legend);
      }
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
          if (!persistState().ok) return;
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
      if (e.isComposing || e.keyCode === 229 || !paletteMatches.length) return;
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
    $("timer-toggle").onclick = () => {
      if (timer.running) timer.pause();
      else {
        timer.start();
        if (state.settings.autoLinkAudio) {
          if (timer.phase === "focus" && !mixer.active) {
            mixer.start().then(() => renderMixerState());
          } else if (timer.phase === "break" && mixer.active) {
            mixer.fadeOutAndStop(2);
            renderMixerState();
          } else {
            void mixer.unlockChime();
          }
        } else {
          void mixer.unlockChime();
        }
      }
      renderTimer();
    };
    $("timer-reset").onclick = () => { timer.reset(); renderTimer(); };
    $("timer-skip").onclick = () => {
      timer.skip();
      if (state.settings.autoLinkAudio && timer.phase === "break" && mixer.active) {
        mixer.fadeOutAndStop(2);
        renderMixerState();
      }
      renderTimer();
    };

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
      if (mixer.active) {
        sleepDeadline = null;
        if ($("sleep-timer-select")) $("sleep-timer-select").value = "0";
        mixer.stop();
      } else {
        await mixer.start();
      }
      renderMixerState();
    };
    $("sleep-timer-select").onchange = async () => {
      const mins = Number($("sleep-timer-select").value);
      if (mins > 0) {
        sleepDeadline = performance.now() + mins * 60000;
        if (!mixer.active) await mixer.start();
        renderMixerState();
        toast(`已开启定时渐弱：${mins} 分钟后柔和淡出。`);
      } else {
        sleepDeadline = null;
        renderSleepTimer();
        toast("已关闭定时渐弱。");
      }
    };
    $("mixer-auto-link").onchange = () => {
      state.settings.autoLinkAudio = $("mixer-auto-link").checked;
      persistState();
      toast(state.settings.autoLinkAudio ? "已开启专注联动：专注自动播放，休息柔和静音。" : "已关闭专注联动。");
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
      if (!persistState().ok) return;
      renderScenes();
      toast(`已保存声景「${name}」`);
    };

    $("task-form").onsubmit = (e) => {
      e.preventDefault();
      const title = $("task-input").value.trim();
      if (!title) return;
      const estPomodoros = Math.max(1, Math.min(8, Math.round(Number($("task-est-select")?.value) || 2)));
      const task = {
        id: "task-" + Date.now().toString(36),
        title: title.slice(0, 160),
        done: false,
        pomodoros: 0,
        donePomodoros: 0,
        estPomodoros,
        createdAt: Date.now(),
      };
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
      const phrase = $("backup-passphrase").value;
      try {
        if (!phrase) {
          toast("请在口令输入框中输入备份加密口令。");
          return;
        }
        const text = await Store.serializeBackup(state, phrase);
        downloadFile(text, `quiet-desk-backup-${Store.localDay()}.encrypted.json`, "application/json");
        toast("加密备份已导出（AES-256-GCM）。");
      } catch (err) {
        toast(`加密导出失败：${err.message}`);
      } finally {
        clearPassphraseInput();
      }
    };

    $("backup-import-input").onchange = async (e) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      const phrase = $("backup-passphrase").value;
      try {
        if (file.size > Store.MAX_BACKUP_BYTES) {
          toast("导入失败：备份文件超过 5 MiB 上限。");
          return;
        }
        const imported = await Store.parseBackup(await file.text(), phrase);
        if (timer.running || timer.pausedMs !== null) {
          toast("请先完成或重置当前番茄钟，再恢复备份。");
          return;
        }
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
        if (!persistState({ ...imported, _rev: state._rev }).ok) return;
        sleepDeadline = null;
        if ($("sleep-timer-select")) $("sleep-timer-select").value = "0";
        mixer.stop();
        mixer.levels = { ...state.settings.levels };
        mixer.setMasterVolume(state.settings.masterVolume);
        applyTheme();
        syncSettingsInputs();
        renderFocusTags();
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
      if (e.isComposing || e.keyCode === 229) return;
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

    setInterval(() => { timer.tick(); tickSleepTimer(); renderTimer(); }, 250);
    document.addEventListener("visibilitychange", () => { timer.tick(); tickSleepTimer(); renderTimer(); });
    window.addEventListener("hashchange", syncViewFromHash);

    window.addEventListener("storage", (event) => {
      if (event.key !== null && event.key !== Store.STORAGE_KEY) return;
      storageConflict = true;
      toast("检测到其他标签页更新了静案数据，请刷新同步后再保存。");
    });

    $("update-dismiss-btn").onclick = () => { $("update-notice").hidden = true; };
    registerServiceWorker();
  }

  function registerServiceWorker() {
    const serviceWorker = navigator.serviceWorker;
    if (!serviceWorker) return;
    const notice = $("update-notice");
    let waiting = null;
    let previousController = serviceWorker.controller;
    let updateActivated = false;
    let reloadRequested = false;

    const canReload = () => {
      if (!(timer.running || timer.pausedMs !== null)) return true;
      toast("请先完成或重置当前番茄钟，再刷新更新。");
      return false;
    };

    $("update-refresh-btn").onclick = () => {
      if (!canReload()) return;
      if (updateActivated) {
        window.location.reload();
      } else if (waiting?.state === "installed") {
        reloadRequested = true;
        waiting.postMessage({ type: "SKIP_WAITING" });
      }
    };
    serviceWorker.addEventListener("controllerchange", () => {
      const controller = serviceWorker.controller;
      const updated = Boolean(controller && previousController && controller !== previousController);
      previousController = controller;
      if (!updated) return;
      waiting = null;
      updateActivated = true;
      notice.hidden = false;
      const shouldReload = reloadRequested;
      reloadRequested = false;
      if (shouldReload && canReload()) window.location.reload();
    });

    serviceWorker.register("./sw.js", { updateViaCache: "none" }).then((registration) => {
      const showWaiting = () => {
        if (!registration.waiting || !serviceWorker.controller) return;
        waiting = registration.waiting;
        updateActivated = false;
        notice.hidden = false;
      };
      const watchInstallation = () => {
        registration.installing?.addEventListener("statechange", showWaiting);
      };
      registration.addEventListener("updatefound", watchInstallation);
      watchInstallation();
      showWaiting();
    }).catch(() => toast("未能启用离线缓存，请稍后重试。"));
  }

  applyTheme();
  syncSettingsInputs();
  buildTrackCards();
  renderFocusTags();
  renderScenes();
  renderTasks();
  renderHabits();
  renderStats();
  renderTimer();
  syncViewFromHash();
  bindEvents();
})();
