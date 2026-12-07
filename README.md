<p align="center"><img src="web/favicon.svg" width="76" alt="静案 · QuietDesk 图标"></p>
<h1 align="center">静案 · QuietDesk</h1>
<p align="center"><strong>零依赖、离线优先的极简专注书桌 PWA：六轨立体声实时合成白噪音、番茄钟、微习惯与热力图复盘。</strong></p>
<p align="center">
  <a href="https://dkvkvk.github.io/quiet-desk/"><strong>立即在线体验 ↗</strong></a>
  · <a href="#界面预览">界面预览</a>
  · <a href="#核心特性">核心特性</a>
  · <a href="#快捷键">快捷键</a>
  · <a href="#本地运行与测试">本地运行</a>
</p>

无需加载任何外部音频文件——全部六轨环境音均由浏览器 Web Audio API 立体声实时合成，冷启动默认静音、切换柔和淡入淡出，断网亦可随时打开进入心流状态。

![静案专注书桌与六轨声景调音台（暖纸浅色模式）](docs/screenshots/desk-light.png)

## 界面预览

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/journal-light.png" alt="每日微习惯、30天专注热力图与标签复盘"><br>
      <sub><b>复盘与习惯</b> · 微习惯打卡、30/90 天专注热力图、周期复盘与标签占比</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/desk-dark.png" alt="静案深色青苔主题书桌"><br>
      <sub><b>深色青苔（Dark Moss）模式</b> · 柔和护眼配色与 5 柱实时声学指示器</sub>
    </td>
  </tr>
</table>

## 核心特性

| 模块 | 功能说明 |
| :--- | :--- |
| **六轨立体声实时声景** | 纯 Web Audio 合成**细雨落窗、壁炉微火、林间微风、书斋暖噪、静谧自习、远岸轻浪**六轨立体声（Kellet 粉/棕噪 + 自然微包络 + LFO 呼吸起伏），零外部音频体积，支持自由混音、一键场景预设与保存自定义声景配方。 |
| **定时渐弱与专注联动** | 内置 `15 / 30 / 60 分钟` 助眠定时渐弱计时器与 5 柱实时声学指示；开启**专注联动**后，开始番茄自动播放声景、进入休息或专注结束时自动平滑淡出并奏响柔和合成风铃。 |
| **单调时钟番茄钟与呼吸引导** | 支持 `25/5`、`45/10`、`60/15` 及自定义时长，后台标签页计时不漂移；休息阶段提供舒缓呼吸引导，帮助大脑真正放松。 |
| **焦点任务与专注标签** | 为任务设定预估番茄数（`1–8🍅`）并记录已完成番茄进度；支持 `#深度工作 / #阅读 / #编码 / #写作 / #复盘` 标签分类，自动沉淀到周期复盘分布图。 |
| **微习惯打卡与热力图复盘** | 追踪每日微习惯累计天数与连续达标天数，提供近 `30 / 90 天` 专注热力图及「本周 / 本月」环比复盘，支持一键导出 Markdown 复盘稿与 `@media print` 纸质打印。 |
| **沉浸模式与加密数据主权** | 支持一键沉浸书桌（`Ctrl+Shift+Z`）、全局命令面板（`Ctrl+K`）、宣纸暖白 / 苔原青雾双色板与浅/深主题；零服务器零账号，支持明文 JSON 与 **PBKDF2-SHA256 + AES-256-GCM** 加密备份。 |

## 快捷键

| 快捷键 | 说明 |
| :--- | :--- |
| `Space` | 开始 / 暂停番茄钟（非输入状态） |
| `M` | 播放 / 停止环境白噪音 |
| `Ctrl+K` / `⌘K` | 打开全局命令与声景切换面板 |
| `Ctrl+Shift+Z` | 切换极简沉浸书桌模式 |
| `?` / `Esc` | 打开快捷键说明 / 关闭弹窗或退出沉浸模式 |

## 本地运行与测试

需要 Node.js 20+（零 `npm install` 依赖）。

```bash
# 运行单元测试与安全回归测试
node --test scripts/check-quiet-desk.cjs

# 本地静态预览（任选其一）
npx serve web
# 或
python -m http.server 8080 -d web
```

仓库已配置 `.github/workflows/pages.yml` 与 `.github/workflows/ci.yml`，推送至 `main` 分支自动执行回归测试与 Service Worker 缓存版本注入并发布至 GitHub Pages。

---

<sub>属于 <b>素笺工坊 · Folio Suite</b> 离线优先工具系列 · 同系列：<a href="https://github.com/dkvkvk/verba-folio">素笺研习 Verba Folio</a> · <a href="https://github.com/dkvkvk/clear-ledger">素账 ClearLedger</a> · <a href="https://github.com/dkvkvk/paper-folio">研笺 PaperFolio</a> · <a href="https://github.com/dkvkvk/prompt-forge">码坊 PromptForge</a></sub>
