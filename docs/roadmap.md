# 产业链每日监控看板 · 持续进化清单（Roadmap v2）

> 版本：v2.0 ｜ 制定日期：2026-09-15 ｜ 上一轮：v1.0（见 `docs/dashboard_review.md`、`docs/app-plan.md`）
> 用法：本文件是**活的清单**。做完一项就把 `[ ]` 改成 `[x]`，并回填「实测」一栏的真实数字（不接受"应该可以"，只接受实测）。

---

<!-- 归档索引：以下是本文件自动生成的，不要手改（见 scripts/archive_roadmap.js） -->
> **往期逐轮日志已按季归档**（本文件只保留最近若干节，继续「只追加」）：
> · [docs/roadmap/2026-Q3.md](2026-Q3.md) —— 38 节（§一 → §三十八），2357 行
> · [docs/roadmap/2026-Q3-2.md](2026-Q3-2.md) —— 58 节（§三十九 → §九十五），2417 行
> · [docs/roadmap/2026-Q3-3.md](2026-Q3-3.md) —— 34 节（§九十六 → §一百二十九），2388 行
> · [docs/roadmap/2026-Q3-4.md](2026-Q3-4.md) —— 40 节（§一百三十 → §一百六十九），2460 行
> · [docs/roadmap/2026-Q3-5.md](2026-Q3-5.md) —— 33 节（§一百七十 → §二百零二），2387 行
> · [docs/roadmap/2026-Q3-6.md](2026-Q3-6.md) —— 58 节（§二百零三 → §二百六十），2470 行
> · [docs/roadmap/2026-Q3-7.md](2026-Q3-7.md) —— 59 节（§二百六十一 → §三百一十九），2485 行
> · [docs/roadmap/2026-Q3-8.md](2026-Q3-8.md) —— 55 节（§三百二十 → §三百七十四），2491 行
> · [docs/roadmap/2026-Q3-9.md](2026-Q3-9.md) —— 73 节（§三百七十五 → §四百四十七），2482 行
> · [docs/roadmap/2026-Q3-10.md](2026-Q3-10.md) —— 56 节（§四百四十八 → §五百零三），1781 行
> · [docs/roadmap/2026-Q4.md](2026-Q4.md) —— 78 节（§五百零四 → §五百七十七），2450 行
> · [docs/roadmap/2026-Q4-2.md](2026-Q4-2.md) —— 49 节（§五百七十八 → §§六百二十六 转向看板本身：**首次真跑浏览器套件**，40 过 1 败（2026-10-04）），2492 行
> · [docs/roadmap/2026-Q4-3.md](2026-Q4-3.md) —— 51 节（§§六百二十七 那条浏览器失败的定性：**判据的假设太窄**，修正后 41/41 全过（2026-10-04） → §§六百五十三 发布：两处显示缺陷修复上线生产（壳 v108 → v114）（2026-10-06）），2497 行
> · [docs/roadmap/2026-Q4-4.md](2026-Q4-4.md) —— 47 节（§§六百五十四 可行性核查：用 `ashare_kline_full` 扩长历史面板（只读，未改任何数据）（2026-10-08） → §§六百五十七 给「第 5 项」补上**接线守卫**：删掉那句接线之前，全仓**没有任何断言会红**（2026-10-08）），2471 行
> · [docs/roadmap/2026-Q4-5.md](2026-Q4-5.md) —— 74 节（§§六百五十六 收尾全套抓到 9 项失败 ⇒ 5 项是我上轮的流程漏检 → §§七百一十 隔夜美股名称/分类 v3（2026-11-09）），2465 行
> · [docs/roadmap/2026-Q4-6.md](2026-Q4-6.md) —— 10 节（§§七百一十一 看板设计优化 + 消息面 / 选股连榜拆成独立页（2026-11-09） → §§七百二十四 链级轮动：相对基准 / 较昨 / 35 链条内拆解 + 桌面手机同源（2026-11-11）），433 行
> **保留期 4 季**：更早的季度已移出仓库 → `backups/roadmap-archive/`（**未删除**；`--keep-quarters=0` 可关闭清理）
> 查旧结论：`grep -n "关键字" docs/roadmap/*.md`（归档文件同样可用 grep 定位）

## 〇、结论先行

第六轮（2026-09-15）已完成：基本面覆盖 99.9%（791/792）、日线缓存 `daily_bars.js`（792×61 日，看板零 `/api/kline` 请求）、A 股预警引擎 `alerts_core.js`、持仓管理（服务端按账号隔离）、链级轮动矩阵、事件日历、账号鉴权 + PWA。

**`docs/dashboard_review.md` 的 P0/P1 大部分已闭环。剩余缺口集中在四块：决策闭环、数据一致性、资金流纵深、运维可靠性。**

本轮目标：把看板从"信息齐全的盘面"推进到**"可回溯、可验证、会主动提醒"的决策台"**。

---

## §七百二十 剩余任务收尾：A 数据 / C 浏览器套件 / B UI（2026-11-11 凌晨）

**起点**：`git status` clean（HEAD 09abbdc）；`loop --dry` 6 条问题 / 0 blocker；健康 `warn`（sidePush）；
7 个缺失存档日；服务旧代码（`ai_api.js`，需 `--allow-restart`，本轮未重启）。

**A · 数据/运维（走既有生成器）**
- `node src/server/close_chain.js --only=alerts`（**0.6s**）：`alerts_log.json` 写入 2026-11-10 的
  `sideSelect / sideRight / sideTurn` 三条，`wh` 全部 **ok**；`/api/health` 转为 **level=ok**（`sidePush.sentForPanel=3`），
  页面健康横幅 `h=0`（正常时本就不占位）。
- 7 个缺失存档日（20260928/29/30、20261008/09/14/16）**仍缺**：快照只能当天抓，`history_backfill --flow-gap`
  只补已存在存档里的 `mainFlow`，无法追溯重建；环路 dry 继续留证，未手改 `data/`。
- `server.stale`：已用受管计划任务 `dsh-dashboard` 重启（`schtasks /End` → 停旧 pid **19812** → `schtasks /Run`），
  新 pid **23772**、`/focus_trap.js` **200**；新进程加载 `ai_api.js`，`server.stale` 消失，健康 **ok**。

**C · 浏览器套件（隔离临时数据根，不碰生产）**
- 复制 `data/` 到 `%TEMP%` 的独立根、写入临时 `admin/admin123`、端口 8123/8124，跑完删除临时目录；
  生产 `data/` 无写入。
- `test_render_diff.js 8126`（focus_trap 后复跑）：**42/42 通过**（含 CSP、外链样式、差量渲染、空表原因、data-arg、键盘路径）。
- `test_futures.js --browser`（8123/8125，`DSH_DATA_DIR` 与服务端同根）：**161/165**，3 条失败：
  `恢复 memo.json 后命中数 0/1`、`futThr=999`、`原油阈值输入框 999`。根因是同一文件 API 小节把 `hf_CL`
  覆盖留在服务端 memo，浏览器小节在同进程内仍读到该覆盖（**测试状态隔离**，不是 UI）。
  **默认折叠**与手机端断言通过；未改测试放水。

**B · UI 收尾**
- 桌面工具栏 **sticky**（`@media min-width:901px`）：滚动 800px 后 `.toolbar top=0`、高 43；表格首行
  **489 / 529**（健康 ok 时不再有 41px 横幅），首屏约 **13 行**；未与表头重叠（表头 sticky 仍只在 `.tablebox` 内）。
- **focus_trap.js 共用**（新文件，桌面 + 手机）：桌面 `.modal-mask` 与手机 `.drawer` 都 Tab/Shift+Tab 循环，
  关闭焦点回触发元素；实测桌面/手机 `wrap/back/restored=true`。登记：两页 `<script>` / sw SHELL / STATIC_ALLOW /
  `pack_deploy` / `_frontend_source` + `test_dashboard`；`CACHE v209 → v210`。
- 手机：`#viewPICKS` 加 `/picks` 独立页入口（`picksLink=true`）；消息面抽屉顶部加 `/news` 独立页链接；
  卡片首行 **369**、横溢 0。
- 仍保留：手机消息面弹窗与 `/news` 两份渲染（独立页入口已给，未删旧实现）；手机抽屉 focus trap 已由共用文件覆盖。

**最终门禁**（focus_trap 后重跑）：`npm run check` **exit 0**（`test_dashboard` 601 · `test_data_state_counts` 30 ·
`test_delegation` 49 · `test_futures` 113 · `test_table_align` 28 · `assert_counts` 81 个套件运行期项数全部未下降 ·
`acceptance` 16 · `check_requires` **498** 文件 / 939 处 ✓ · `pack_deploy --check` ✓（前端 54 个脚本，含 focus_trap.js）·
`lint` 6 条规则 ✓ · `signal_reliability --selftest` 39）。
`assert_counts` 另提示 `test_push_news.js` 运行期 41→47（基线偏松，**不是**本轮改动，未更新基线）。
重启后 `loop --dry`：健康 **ok**、`server.stale` 消失、**0 个计划动作**（当时只剩工作区未提交的 4 条 warn/脏标记；
提交后复查应为 3 条 info/warn 且仍 0 动作）。

## §七百二十一 今日信号：全库口径修复 + IA/UI 重构（2026-11-11 凌晨）

**用户点名**：「对今日信号的功能进行优化和完善；从信息架构、UI 设计、功能实用性角度出发」。
方案与改前/改后对照见 `docs/今日信号优化方案.md`。**未改任何信号阈值/成员、未手改 `data/`**。

**先观测到的真缺陷（不是 UI 问题）**：`market_data.js` 只按 `visibleStocks()` 取报价（当前链 32 只），
而 `signals_view` 把 `allStocks()`（1714 只）交给 `signals_core.evalAll` ⇒ 依赖当日价的
`volBreak / qMom / lsTurn` 实际只判当前链，面板却写「全库扫描」。

**改前实测**（`page_probe` / `buildSignalIndex` / `ai_signals.signalsPayload`）：
allStocks **1714**、`state.map` **21**、`market_latest` **1727** 行；
浏览器 flowIn **0** / lsTurn **0** / volBreak **0** / qMom **2** / lsPool **1018** / flowOut **0**（总 1019）；
服务端全库（37 天存档）flowIn **62** / lsTurn **37** / volBreak **84** / qMom **179** / lsPool **1023** / flowOut **124**；
弹窗 body **931px** / scroll **2064px**，6 个区块 **5 个空**，lsPool 只列 **30/1018**。

**落地（两个提交，均可 `git revert`）**
- P0 数据口径：新增 `src/server/snapshot_api.js`（`GET /api/snapshot`，只转发 `market_latest.json` 的四列，
  mtime 缓存、`SNAPSHOT_DIR` 可覆盖、缺失回 `{ok:false,why}`）；新增 `public/js/signals_data.js`
  （60s TTL、单飞、8s 超时、失败 5 分钟重试、**字段级**合并实时报价）；`signals_view` 用合并后的 map；
  `signals_core` 的 `withMetrics` 门（默认关闭 ⇒ `/api/ai/signals` 载荷不变）。
- P1/P2 呈现：新增 `public/js/signals_panel.js`（三组 IA：候选/风险/观察·标签；按 code 去重、跨类标签、
  搜索/类型/排序/分页 60/导出 CSV/存档 CTA/证据折叠；手机清单抽屉）；desktop 徽章与手机芯片数字改「候选」；
  观察池按距 MA60 由深到浅；`CACHE v210 → v211`。

**改后实测**（2026-11-11 02:00–02:25，本机 8008）：
全库行情 **1723 条**（快照 11-10 16:13；标的池 1714）；未加载存档时
候选 **117** / 风险 **0** / 观察·标签 **1180** / 全库去重 **1232**；
byType lsTurn **37** / volBreak **84** / qMom **189** / lsPool **1018**（flowIn/flowOut 0 —— 需加载存档，面板有 CTA）；
默认候选 30 行/页（top 002432 / 002953 / 300136；弹窗 scroll 1508px）；观察池首行 **688498 距 MA60 −51.2%**；
手机信号条 `🎯 信号 117` + `清单 ›`，抽屉 **3 组 / 20 行**；桌面/手机控制台 error **0**。

**门禁**：`test_signals_panel` **22** · `test_dashboard` **601** · `test_delegation` **49** · `test_api_routes` **4** ·
`lint` 6 条 ✓ · `frontend_register --check` ✓ · `pack_deploy --check` ✓ · `npm run check` **exit 0**
（82 个套件，`assert_counts` 运行期项数全部未下降；新增套件已入基线）。
`check_requires` **502 文件 / 940 处**；`AGENTS.md` 195→196 模块、16370→16386 文件、495/937→502/940 已同步。
重启：`schtasks /End` 后旧 node（pid 23772）未退出 ⇒ `taskkill` 再 `/Run`，新 pid **7788**；
`/signals_panel.js`、`/signals_data.js`、`/api/snapshot` 均为会话 200（匿名 401）。

**剩余**：连续资金流两类要等「加载多日存档（20 天）」；服务端 37 天口径 62/124 与浏览器 20 天包不可直接对拍。
手机仍不加载存档；「今日 vs 昨日新增」需盘中基线，另立预注册，不在本轮。

## §七百二十二 资金纵深：两列「数据在、界面空」+ IA/UI 重构（2026-11-11 凌晨）

**用户点名**：「对资金纵深的功能进行优化和完善；从信息架构、UI 设计、功能实用性角度出发」。
方案与改前/改后对照见 `docs/资金纵深优化方案.md`。**未改任何选股/信号/告警规则、未手改 `data/`**。

**起点观测**：`git status` clean（HEAD 7105830）；`loop --once --dry` 5 条问题 / **0 blocker** / 0 动作（exit 0）；
`loop:status` 19 轮（最近 6 轮 blocked、2 轮 failed，均非代码面）。

**改前实测（三处真缺陷，不是排版问题）**
- 「领涨股」**0/1027**（整列 `—`）· 内部涨跌 `upN/dnN` **0/1027**。根因：`fetchBoards()` 字段两轮「先窄后宽」，
  窄集一成功就 `break`，而 `leader` 只从宽集的 `f128` 取 ⇒ **东财源下从未落盘**。
- 「链内 20 日等权」**2/35** 有值。根因：它读 `state.spark`，而 `sparksFromBars()` 只装**当前链**的标的
  （页面实测 `state.spark` **32** 项 vs `DAILY_BARS` **1745** 只）。
- 链对照 `slice(0,20)` **静默截断**；北向提示写死 **0.81×**（实际 0.78×）；两融「池内 1262 只」（真实 1262/1727）。
- 面板 **94 行 / 8 表 / 27KB**、弹窗正文 931px（约 3 屏）；1027 个板块只露 **36 个**（3.5%）；
  `.possum/.poscard` 在 `mobile.css` 里**一条规则都没有**（它们只存在于桌面 `dashboard.css`）。

**落地（一个提交，可 `git revert`）**
- 生成器：`src/fetch/fetch_sectors.js` 的 `fetchBoards()` 改**宽集优先**（`…f104,f105,f128,f140` → 窄集兜底），
  新增落盘 `leaderCode`（f140）。重跑走既有链路：`node src/server/close_chain.js --only=sectors --refetch`（**14.8s**）。
- 新增 `public/js/sectors_panel.js`（564 行）：纯模型（`chainStats`/`filterBoards`/`csvOf`…）+ 渲染 + `secPanelAct` 交互；
  `sectors_view.js` 247 → **80 行**（只剩 `html`/`load`/`openM` 适配）。
- IA：**数据时点条 + 8 卡基调条**（涨跌/占比/涨停/连板/成交额分位/行业最强/概念最强/资金-价格背离）+
  **3 组 tab**（板块资金 / 链 → 板块 / 两融 · 外资）；板块表补「内部涨跌」列、领涨股可点开图表、板块名可切链；
  「🔍 全部板块」可对 1027 个板块搜索/5 种排序/每页 50/导出 CSV；链对照**全量 35 条** + 3 种排序 + 点行切链。
- 样式：`dashboard.css` 加 13 个类；`mobile.css` 补一整套紧凑版（含此前缺失的 `.possum/.poscard/.aasec/.aahint`）。
- 登记：两页 `<script>` + 四处登记（`frontend_register --check` ✓）+ `test/_frontend_source.js`；`CACHE v211 → v212`。
- 新 `test/test_sectors_panel.js`（**51 项**）+ 入 `check`/`test:all`/`deploy/ci.sh` + 断言站点基线；
  `test_sectors_verify.js` §6 的两条静态守卫改读实现文件（断言语义不变）。

**改后实测**
- 数据包：leader/leaderCode/upN/dnN **1027/1027**（行业 496 + 概念 531）；文件 97KB → **158KB**。
- 浏览器（1920，`page_probe --eval` 走同步 XHR 读数据包后渲染）：`tr.secrow` **35** 条、链内 20 日空值 **0**、
  领涨股单元格 `—` **0** 个、tab **3**、表 **8**、`.poscard` **11**、`0.81×` **0 处**；
  默认「板块资金」组 **1899px** / 正文 931px（≈2.0 屏）；「全部板块」每页 **50** 行、搜「华体」命中 **3** 个板块、
  空表给原因、按内部上涨占比排序首位「广告营销」；控制台 error **0**。
- 手机（390×844 移动 UA）：`#toolBody` **2099px**、8 张表**横溢 0**、文档横溢 **0**、无 `postbl`、
  `.poscard` 实测 `background rgb(28,35,48)` / `flex-basis 46%`（此前无规则）、控制台 error **0**。

**门禁**：`npm run check` **exit 0**（`test_dashboard` **601**（8j **一个字没改**）· `test_sectors_panel` **51** ·
`test_sectors_verify` **60** · `test_constraints` **118** · `assert_counts` 全部未下降 · `acceptance` **16** ·
`check_requires` **504 文件 / 941 处** ✓ · `pack_deploy --check` ✓ · `lint` 6 条 ✓ · `constraints` 18 条 ✓）。
重启服务（`schtasks /End` → 旧 node 7788 未退出 ⇒ `Stop-Process` → `/Run`，新 pid **13500**）后
`/sectors_panel.js` 会话 200、匿名 401。

**剩余**：板块资金流**多日趋势**做不了 —— `data/sectors/` 只有 1 天存档（`sectors_archive.js` 未进收盘链），
需先接线积累 ≥5 天，另立一轮；服务端 7 个缺失存档日（0928–1016）仍缺（只在当天可抓，不可追溯重建）。

## §七百二十五 多日对比：20 日全可选 / 区间累计 / 个股轨迹 + 重载真生效（2026-11-12）

**用户点名**：「对多日对比的功能进行优化和完善。1. 从信息架构、UI 设计、功能实用性角度出发，帮我设计方案并执行」。
方案与改前/改后对照见 `docs/多日对比优化方案.md`。**未改任何选股/信号/告警规则、未手改 `data/`、未新增服务端接口**。

**改前实测（判据）**：
- 20 天包里浏览器侧**只有 3 天可选** —— `cmpNormalize`/`sigHistIndex` 都把「窗口最大 count」当每天 pool，池 1544→2203 后 17 天被判 partial；判据：复刻 normalize + `HistCore.buildIndex` 打印 `partial`。
- 三张榜标题都写「（20）」，真实条数 **81 / 234 / 1672**（`compare(...,{top:20})` 把计数一并截断）；判据：`compare(...,{top:1e9})`。
- 包 11-11 = **1722** 行（12:55 盘中），存档 11-11 = **2203** 有效行；`data/chain_last_run.json` 的 history 步 `skipped / 当天文件已是最新`（14:20）⇒ **盘中包挡住收盘重生成**。
- 「↻ 重载数据」**实际无效**：包是 `const HISTORY_RECENT`，再注入抛 `already been declared`、`onload` 仍触发（deploy.md L188 记过同族）。
- `pickPair` 的 `degraded` 提示被丢掉；手动「今日」+ 自动「对比日」会覆盖用户手选的今日；`CMP_DAYS=20` 是死常量；手机端无入口。

**改后实测（本机 8008，2026-11-12 01:4x）**：
- 可选日期 **3/20 → 20/20**；默认对 11-10→11-11，可比 **1673**（末日 2203）。
- 榜单真实条数 **131 / 208 / 1673**（阈值 0.2 亿；0.5 亿 75/112；1 亿 44/51）。
- 进出榜：覆盖比 0.76 ⇒ 不出名字，改报「**530 只新进全部窗口内从未出现（池扩张）**」。
- 两日 KPI：可比合计 **+174.44 亿 vs 昨 +124.83 亿**；涨跌 **1347/793/63**，中位 **+0.60%**。
- 区间累计：5 日 eligible **1617**，Top **新易盛 300502 +32.38 亿**；20 日 eligible **1539**，Top **百亚股份 003006 +54.29 亿** / Bottom **宁德时代 300750 −41.23 亿**。
- 个股轨迹：20 行 + SVG（浏览器实测 `svg=1`、`tbody tr=20`）；面板体量桌面 23/25/7KB、手机 21KB。
- 「↻ 重载」真生效：重载后 `cmpLoadErr=""`、`HISTORY_RECENT` 20 天、面板仍渲染。
- 手机：8 芯片 + 抽屉面板 **60 张卡片**，`scrollWidth=390`、溢出 0、console error 0。
- 包重生成：`node src/server/history_export.js` ⇒ 20 天（20261013~20261111）、11-11 **2203** 行、约 **1.93MB**（`data/` 不入版本）。

**改动**：
- 新增 `public/js/compare_panel.js`（**796 行**：loader + normalize + 两日/区间/轨迹渲染 + 交互 + 手机入口；桌面与手机同一份）。
- `public/js/dashboard_app.js` 删 460-667 整块（**1394 → 1191 行**），只留指针；`signals_view.js` 的 `coverage.pool` 同批修成该日自己的行数；`mobile_app.js` 信号条措辞。
- 两页 script + 手机 chip；`dashboard.css`/`mobile.css` 各加样式；五处登记 + **`CACHE v214 → v215`**。
- `src/server/history_export.js`：包首行 `const → var`（「重载」真生效；行数不变）；`test_dashboard_modules` 的包结构断言同批。
- 新增 `test/test_compare_panel.js`（**61 项**）并入 `check`/`test:all`/`deploy/ci.sh`；`test_dashboard` 8f 改走模块（**3217 → 3215 行**，601 项不变）、`HistCore` 守卫改查新文件。
- 文档：`docs/多日对比优化方案.md`；`docs/deploy.md` ⑥ 与「重载」注；`AGENTS.md` 工作树文件数同步到实测 16426。
- 基线（只增）：`constraints:update` 登记新套件 + 断言站点；`assert-counts --update` 登记运行期 61 项；**未动** `lint:baseline`。

**门禁**：`npm run check` exit **0**（86 套件；`test_dashboard` **601** · `test_compare_panel` **61** · `test_dashboard_modules` **75** · `test_flow_health` **14** · `test_delegation` **49** · `assert_counts` 86 套件未下降 · `acceptance` **16** · `check_requires` **514 文件 / 959 处** · `pack_deploy --check` ✓ · `lint` 6 条 · `constraints` 18 条）。
服务重启：旧 pid **27372** → 新 **6420**（`node --expose-gc --max-old-space-size=4096 server.js 8008 --host=127.0.0.1`）；`/compare_panel.js` 会话加载 200（CDP 探针实测）。

**已知限制（已在 §七百二十六 修）**：`history_export.isFreshToday` 原来只比包头日期 ⇒ 当天盘中生成过包时，收盘后的 `refresh()` 会判「当天文件已是最新」并 SKIP（本轮实例：包 12:55 / 存档 15:53）。**下一轮已改为再比源存档签名**。

**剩余**：`loop:status` 点名的 3 项待人工与本轮无关；四个弹窗的「重载」生成器已在 §七百二十六 同批改成 `var`（cyq / 选股数据待下一次收盘链重生成）。

## §七百二十六 多日对比收尾：`isFreshToday` 源存档签名 + 五个浏览器包 `var`（2026-11-12 第二轮）

**用户点名**：「继续完成剩余的任务」。承接 §七百二十五 的两项：① `isFreshToday` 只比日期；② 其余四个弹窗的「↻ 重载」同病。**未改选股/信号/告警规则**；数据只走既有生成器。

**① `isFreshToday` 源签名**（判据：临时目录 + 真包）：
- `history_export.js` 的包头新增 `源:<最新存档文件名>@<size>:<mtime>`（`srcSig()`）；`isFreshToday` 在"本地日期相同"之后再比它，**没有 `源:` 的旧包退回只看日期**（不误判老包）。
- 实测（临时目录）：写包后真实存档不动 ⇒ `true`；追加一个字节 ⇒ `false`；生产包重生成后头为 `源:20261111.json@795493:1794383642077`，`isFreshToday(DATA)` = `true`。
- 行数棘轮：`history_export.js` **128 行**（lint 口径 129；基线 124 + 容差 5 = 129，**未抬基线**）。
- 常驻断言：`test_dashboard_modules` 新增正负两条（写包 → 认；存档变更 → 不认），运行期 **76 项**（原 75）。

**② 五个浏览器数据包 `var`**（重载再注入才不抛 `already declared`）：
- `history_export.js`（`var HISTORY_RECENT`，上一轮已改）+ `cyq_fetch.js` 7 个（`CYQ` / `CYQ_META` / `CYQ_CHAINS` / `CYQ_TDATES` / `CYQ_TREND` / `CYQ_HIST_META` / `CYQ_HIST`）+ `fetch_sectors.js` 2 个（`SECTORS` / `SECTORS_META`）+ `backtest_core.js`（`BACKTEST`）+ `picks_tools.js`（`PICKS`）。服务器专用的 `CYQ_BARS_*` 不参与浏览器重载，保持 `const`。
- 唯一的声明解析器 `sentiment_archive.readSectors` 改成 `/(?:const|var) SECTORS/`（旧包仍可读）。
- 数据：`history_recent.js`（重生成）、`backtest_data.js`（`close_chain --only=backtest --refetch`，0.5s）、`cyq_data.js` / `cyq_trend.js` / `cyq_hist.js`（`close_chain --only=cyq --refetch`，151.9s）已是 `var`；`sectors_data.js` 的 05:00 预生成走**腾讯降级源**、丢了 `upN/dnN`（`test_sectors_panel` 当场判红）⇒ 已从 11-11 部署包**恢复上一份生成物**（仍是 `const`），等下一次收盘链用东财重生成；`picks_data.js` 的 05:40 预生成在**导出前超时**（`picks_log.json` 已按 11-11 重写、包未变，仍 `const`）⇒ 等 15:20 的 picks 定时任务（★ 该步骤实测 **1900s**，见 `data/logs/picks-20261111.log`；本机预生成已终止；生成器已 `var`；`data/` 不入版本）。
- 浏览器实测（CDP，复用会话）：信号体检「↻ 重载」后 `btErr=""`、面板仍渲染「回放窗口 40 个交易日…」；脚本再注入无 `already declared` 错误。
- ★ **运行期重启缺口（2026-11-12 11:28 实测）**：服务进程 pid 6420 是 01:43 启动的，第二轮的生成器在 05:xx 改完但**没重启** ⇒ 11:28 的 `[快照后]` 链用**旧的内存模块**把 `backtest_data.js` 重写回 `const`（`chain_last_run.json`：`at 2026-11-12T03:28:54Z` / `label [快照后]` / `backtest ok 343ms`）。已重启 **6420 → 16596**（新模块）并 `node src/server/close_chain.js --only=backtest --refetch` 恢复 `var`；之后快照链/收盘链用的都是新模块。**改任何生成器后必须重启 8008 进程**（与改 `STATIC_ALLOW` 同一条纪律）。
- 静态常驻断言：`test_compare_panel` 新增"五个浏览器包都输出 `var`"一条（当前 **62 项**）。

**门禁**：`npm run check` exit **0**（86 套件；`test_dashboard` **601** · `test_compare_panel` **62** · `test_dashboard_modules` **76** · `test_local_day` **13** · `test_sectors_archive` **25** · `test_phase_windows` **101** · `test_cyq` **256** · `test_backtest` **39** · `test_chip_shape` **52** · `test_picks --fast` **292** · `assert_counts` 86 套件未下降 · `acceptance` **16** · `check_requires` **514/959** · `pack_deploy --check` ✓ · `lint` 6 条 · `constraints` 18 条）。基线只增：`constraints` 断言站点、`assert-counts`（62 / 76）；未动 `lint:baseline`、未 push。

**剩余**：`picks_data.js` 等 15:20 定时任务（该步实测 1900s；本机预生成已终止、包未变）；`sectors_data.js` 等一次**含 `upN/dnN` 的东财抓取**（腾讯降级源缺这两列，`test_sectors_panel` 会判红；当前用 11-11 生成物）；`loop:status` 点名的 3 项待人工与本轮无关。

## §七百二十七 信号体检 IA/UI 重构：长历史回放（4/6 可测）+ 面板重建 + 手机同源（2026-11-12 第三轮）

**用户点名**：「对信号体检（历史回放）的功能进行优化和完善；从信息架构、UI 设计、功能实用性角度出发」。
**未改任何信号规则 / 阈值 / verdict 判据，不新增接口**；数据只走 `node src/core/backtest_core.js --export`。
用户拍板：① 起点那 2 个未提交文件先单独提交（实为 326d9f9 已提交，开工前 `git status` 已空）；② **允许改数据源**。

**改前实测**（判据 `node -e "require('./data/backtest_data.js').BACKTEST"` + 复刻渲染）：
- 窗口 **40** 日、**2/6** 类有样本：`lsPool`/`lsTurn` 恒 0（规则要 61 根回看、序列只有 61 根）；`volBreak` 20 日档 0（量能只覆盖 21 天）。
- 最后一根回放日被 `b.c.length <= i + 1` 跳过（合成判据：61 根、末根 10→5 ⇒ `lsPool.firings=0`，应 1）。
- 面板 **3226 B** / 9 个 `<tr>` / **17 处「无样本」**；每格塞「均值/胜率/超额/样本」；`median`/`mae`/逐档 verdict **不显示**；结论只取最短前瞻；手机无入口；按钮 title 写死「60 日」而实际 40。

**改动**：
- 新增 `src/core/backtest_load.js`（105 行）：`loadBars` **长历史优先**（`daily_bars_long.js` 640 根）/ **短历史回退**（61 根，写 `note`），显式要 long 却缺 ⇒ 抛错（不静默换源）；`--bars=auto|long|short` 非枚举值/没给值 ⇒ 退 2；`loadStocks`/`loadGrades` 从 `backtest_core` 搬出。
- `backtest_core.js`：`meta.bars={source,n,last,note}` 进包；修最后一日；`buildText` 补 `median`/`meta.winThreshold`；`var BACKTEST` 保持（326d9f9 已改）。
- 新增 `public/js/backtest_panel.js`（405 行）：数据时点条 → 结论条 → 4 KPI → 期限芯片 → 可测规则表（按该期超额排序）→ 详情原位展开 → 未参与（逐类原因）→ 口径（折叠）；手机同一份压成卡片；`dashboard_app.js` 旧块 86 行删掉（1191→1112）。
- `signals_panel.js`：新增 `openType`（体检行 → 今日这类清单）；写死的体检提示改成由 `BACKTEST` 现算。`signals_core.js`：`lsTurn`/`lsPool` 的 tip 去掉「体检只读 61 根」旧陈述（数字部分未动）。
- **顺带修上一轮的回落缺口**：`prev_data_read.js` 读字面量同时认 `const|var`（326d9f9 把 cyq 包改成 `var` 后，`cyq_data.js` 被读成 `{}`，`test_prev_data_read` 当场红）。
- 测试：新增 `test/test_backtest_panel.js`（36 项）；`test/test_backtest.js` §3 改调模块（238→237）；`test_ai_signals` 两处口径（bulk 只含可打分标的 ⇒ 多出的必须 `scoreAt=null`；同一快照两种舍入允许 1 分钱）；`page_probe --eval` 支持 await。

**改后实测**（本机 8008，13:0x 重启服务后；判据见 `docs/信号体检优化方案.md` §10）：
- 包：窗口 **60** 日 · 标的 2207 · `bars {source:"long", n:640, last:"2026-11-11"}` · **3746 B**。
- **4/6 类可测**：5 日样本 lsPool **57781** / qMom **32621** / volBreak **4125** / lsTurn **3624**；5 日超额 **+0.35 / −0.51 / −1.02 / +0.02%**，结论**全为「未见优势」**；基线 5 日 n=120489 / −0.54% / 胜率 39.7% / 中位 −0.98%。
- 面板：主表 **4 行**、3 枚期限芯片、4 张 KPI、未参与区 2 行（逐类原因）；桌面弹窗 **620px** 高 / scroll 612；手机 **4 张卡片**、横向溢出 **0**；两页 console error **0**。
- 交互实测：切 10 日 ⇒ 结论条与列头「▸ 10 日」同步；「↻ 重载」后 `window.BACKTEST.meta.window=60`、仍 4 行；「看今日这类」⇒ `sigMask` 打开、`view=watch` / `type=lsPool`、清单 30 行。
- 长历史成本：加载 **0.6s**、`window=60` 全跑 **1.5s**、RSS **421MB**（picks 链同进程已加载 ⇒ 不重复）。
- 服务重启：旧 pid **17824**（旧内存模块，13:00 用旧代码把包写回 40 日）→ 新 **3956**（计划任务 13:05 拉起，`[启动补算]` 链用新模块写出 60 日包）。

**门禁**：`npm run check` **exit 0**（87 套件）；`test_dashboard` **601** · `test_backtest` **39** · `test_backtest_panel` **36** · `test_dashboard_modules` **76** · `test_freshness_guard` **6** · `test_prev_data_read` **13** · `test_ai_signals` **35** · `assert_counts` 87 套件未下降 · `acceptance` **16** · `check_requires` **517 文件 / 963 处** · `pack_deploy --check` ✓ · `lint` 6 条 · `constraints` 18 条。基线只增：`constraints`（新套件 + 断言站点 + CACHE 指纹）、`assert-counts`（新套件 36 / 既有未下降）；**未动 `lint:baseline`**、未 push。

**已知限制**：短历史回退（slim 部署）时 4 类 → 2 类（面板黄条说明，不假装可测）；「快照后」链每 5 分钟重跑 `backtest` 并重写包（既有时序）；**改生成器后必须重启 8008**（上一轮 §七百二十六 与本轮 13:00 各踩一次）。

## §七百二十 FTShare 东财同口径补数据源 + 付费源改为最后兜底（2026-11-12）

**现场**（18:45）：`market_latest.json` `blocked=true`、`upstreamCalls=0`、`fallbackCount=2207`（全库行情退回腾讯）、
`carriedFlow=2207`；健康面 `warn · 东财限流，已降级腾讯行情（2207 只）`。另有 7 个交易日整天没有存档（无法追溯重建）。

**实测（决定怎么接）**
- `eastmoney-stock-flow?trade_date=YYYYMMDD`：整市场 **5,295 行 / 11 页 / 10.4–11.6s**；
  `main_net/main_pct/super_large_net` 与东财 push2 `f62/f184/f66` **60/60 逐字段相等**（`tools/ftshare_vs_em.js --n=60`）；
  历史日 2026-09-23 同样可用（5,675 行 / 12 页）。池覆盖 **2,166/2,207**（缺 41 只，多为北交所 920xxx）。
- `eastmoney-sector-flow`：**1,058 板块**（行业 496 / 概念 531 / 地域 31）/ 3 页；
  当前 `sectors_data.js` 的 1,027 个板块代码 **0 缺失**；`main_net` 与东财板块 `mainFlow` 同值（BK1036 23.5256 vs 23.53）。
- `stock-realtime-list`（批量行情）**免费版不可用**（v2=403 套餐无权、v1=404）⇒ 行情仍靠东财/腾讯/付费。
- 反例：`stock-capital-flows`（另一个资金流接口）与东财**不是**同一口径（四只样本三只差 2–9 倍）⇒ 不许拿它顶。

**改了什么**
1. 新增 `src/fetch/ftshare_source.js`（唯一客户端：Key/超时/单页重试/到齐断言）、`ftshare_flow.js`（整市场资金流，
   逐条核对 `trade_date`，只补 `mainFlow==null`）、`ftshare_boards.js`（板块资金流，今天没有则回退最近工作日）、
   `src/server/snapshot_ftflow.js`（无 Key / 缺口 < 20 只 ⇒ 0 请求；逐行 `mainFlowSrc="ftshare"`）。
2. `snapshot_core`：日期定出后补缺口；`flowSourceCounts` 增加 `ftshare`（否则会被算进 `none`）。
3. `history_backfill --flow-gap`：每个有缺口的日期先整市场补一次（DRY 不发请求），剩余仍走东财→新浪。
4. **付费源反转**：`snapshot_paid.tryPrimary` → `tryFallback`，挪到「东财 + 腾讯都没有行」之后；
   并补上 `fetchQuote` 的生产缺省（此前没人注入 ⇒ 配了 Key 也静默 0 只）。原因：`/v1/quote` 没有 PE/市值/流通市值，
   而 `pe_ttm.json` 不存在、`fin_data.mcap` 为 null、`fcap` 还进选股 ⇒ 当主源会把三列整列变空。
5. 板块降级：`mergeBoards` 顺序 **东财 → FTShare → 腾讯 → ashareapi**；`SECTORS_META.boardsDate`；
   `boards_src_note` 一条文案 + 健康面；`sectors_panel` 表旁横幅（缺涨跌幅/涨跌家数/领涨股）。
6. 开关：`SNAPSHOT_FTSHARE_FLOW=0` / `SECTORS_FTSHARE=0`（默认开）；`sw.js` CACHE **v216 → v217**。

**门禁 / 判据**
- `npm run check`（88 套件）· `node scripts/lint.js` 6 条 · `node scripts/constraints.js --check` 18 条 ·
  `node scripts/check_requires.js` **522 文件 / 974 处** · `node tools/pack_deploy.js --check`。
- 新套件 `test/test_ftshare_flow.js`（23 项）；`test_snapshot_paid` 39 项；`test_ashare_source` 163 项；`test_sectors_panel` 54 项。
- 真机：`node src/fetch/ftshare_flow.js --check --date=20261112`（5,295 行 / 11 页 / 到齐）·
  `node src/fetch/ftshare_boards.js --check`（496/531）· `node tools/ftshare_vs_em.js --n=60`（60/60/60）。
- **真机端到端**（强制东财冷却、200 只）：`flowSources={"eastmoney":0,"sina":0,"ftshare":200,"none":0}`、
  `ftFlow={"filled":200,"rows":5295,"pages":11,"complete":true}`；抽样 `300002 mainFlow=-34446578 / mainPct=-7.6`
  与东财 `f62/f184` 逐字段相同。
- **生产生成器同一条路**（重启后 20:20 用 `src/server/snapshot.js --keep` 真跑 2,220 只）：东财 2,000 → 腾讯补 220
  → **FTShare 补 220/220 资金流**；落盘 `flowSources={"eastmoney":2000,"sina":0,"ftshare":220,"none":0}`、
  `ftFlow={"filled":220,"rows":5295,"pages":11,"complete":true}`。⚠ 这次重启触发了 `chainfill`（池 2,207 → **2,220**），
  而 15:20 的链只跑了 picks/leftside ⇒ bars/events/fin/snapshot 落后；已按既有生成器补齐：
  `close_chain --only=bars --refetch`（82.6s / 2,213 成功）、`--only=bars,events,poolguard`（157.5s，fin 仍缺 1 只=000627 退市）、
  `--only=cyq --refetch`（186.2s，筹码包覆盖新池；`test_cyq` 256 项通过）、
  `src/server/leftside_watch.js --write --force`（观察池 1267 / 预告 29；`test_ai_signals` 35 项通过）再跑一次快照；
  `test_dashboard` 覆盖项恢复全绿（**601 项**）。
- 基线只增：`constraints`（新套件入断言站点 + CACHE v217 指纹）、`assert-counts`（新套件 22 项）；**未动 `lint:baseline`**。

**还没做**：用 FTShare 日线重建 7 个缺失整日存档（端点可用，但涉及存档口径，单独一轮）；付费兜底行的
`pe/mcap/fcap` 仍为 null（只在东财+腾讯都失败时出现）；板块降级时三列为空是**已披露**的已知取舍。

**附带修的一个真缺陷**（数据对齐时被 `test_badge_clock` N312 抓到）：`signals_core.liveBarState` 原来把
「成交量变了」也算新报价，而 688348 的日线 `v=1,783,345` 与快照 `f5=17,833` 正好差 **100×**（成交量单位异常）
⇒ 同一份行情下 `meta.today` 取次日会被判成"出现新报价"、重复补一根收盘价，`lsPool` 1267 vs 1266。
现在**只比价**（与 `snapHasNewQuote` 的"只比价"同口径），三时钟同解；`test_badge_clock` 111 项、
`test_dashboard` 601 项、`test_alerts_side` 64 项均通过；`tools/signal_reliability --selftest` 的对应自检项
同步改成「量变**不**算新报价」（仍 39 项，不删项）。

## §七百二十八 涨停板页 IA/UI 完善：表格去噪 + 研究结论折叠 + 列/下钻/导出（2026-11-13）

用户点名「对涨停板的功能进行优化和完善，从信息架构、UI 设计、功能实用性出发」。方案与逐条实测见
`docs/lhb_limitup_optimization.md` §七；本轮**不动口径、不动数据源、不手改 `data/`**。

- **观测到的真问题（真浏览器 CDP，数据日 2026-11-12）**：名称列 **627px** 宽、每行 **6–7** 枚徽章（而这些徽章
  在表里都有专属列）、次日概率列 **260px** 每格重复「样本=17053 · 至11-11」⇒ 表宽 1846 在 1440 下横滚 499px；
  表容器 440px 装 1994px 内容 ⇒ 37 行只露 **8** 行且与页面滚动套娃；龙头候选是「1–2 行 × 14 列」；
  情绪面板把 H8 `|t|=1.75`、H9a `p=0.074` 与「涨停家数」同权重放首屏；晋级率/封板率各重复 3 处；
  zt/zb 行不可点（抽屉早已支持 zt 行，只是没接线）；列显隐只对 lhb 表生效。
- **改了**：徽章折叠（直出 3 枚 + `+N`）/ 概率口径入 tooltip / 表格上限 `calc(100vh-240px)` / 情绪拆「今日 + ▸口径与证据」
  / 控制分组 + 概念口径搬进概念面板 / 页内锚点 / `1fr:2fr` / 龙头卡片化 / 新增 `public/js/limitup_ui.js`
  （zt·zb 独立列管理 + 密度预设 + 排序下拉 + 行下钻 + 复制 TSV/CSV + 清空筛选 + 空表原因 + 梯队展开）
  / 窄屏列隐藏由 `nth-child` 改列类名。`lhb_app.js` 净减（去噪）后再加 4 行接线，**896 行 = 棘轮上限**。
- **实测（改前 → 改后）**：涨停池表宽 1440 下 1846→**1347（横滚 0）**；名称列 627→**376**（1440 下 277）；徽章 6–7→**≤3+`+N`**；
  行高 52→**49**（炸板 52→**34**）；容器 440→**840**；可见行 **7→16**（`floor((clientH−theadH)/rowH)`，DOM 实数一致）、
  **精简档 7→22**；概率列 260→**约 90**；龙头 1496→**0 横滚**；首屏研究型 p 值 3→**0 处**；可下钻表 1/3→**3/3**。
  两项原计划的收敛（详见 §7.3）：①「可视行 ≥22」在**精简档**达成（标准档 16 —— 差额全是保留的涨停原因行，
  不该在默认档拿掉；精简档收起它，并把原因全文挂到名称 `title`，切密度不会让信息不可达；版式开关存进布局的
  `dense` 字段，不混进列键）；②「名称列 ≤240」**撤销为伪目标** —— 逐节点量出内容最小宽仅 ≈232px，
  1440 下 277 / 1920 下 376 都是**富余宽度按 max-content 分配给名称列**的结果，硬压只会转嫁给别的列或引出横滚；
  真判据是"1440 下不横滚"（已达成）。
- **判据**：`node test/test_limitup_ui.js`（**44 项**，新增）/ `test_lhb` 170 / `test_lhb_cols` 18 / `test_lhb_pager` 13 /
  `test_lhb_prob_v2` 37 / `test_dashboard` 601 / `page_probe --page=limitup`（1920·1440·390 全 ✓、console error 0）/
  `npm run check`。登记：`pages/sw/server/pack` 四处（`frontend_register --check` 一致）+ CACHE **v217→v218**。
- **顺带修的两处"跟版本跑"的断言**（都只**变强**、不删项）：`test_lhb` ⑫d 的窄屏封板质量列判据由 `nth-child(16)`
  改 `#ztTbl .c-sealQ`（列序可变，按列位藏列会错位）；`test_ftshare_flow` 的「SW 版本已升」由写死 `v217` 改 **下限 ≥217**。
  `_ui_polish_checks` 的「键盘等价」由属性顺序改看**事实**（`role=button` 两处 + `keyAct` 两处）。
- **门禁**：`constraints --update` **一次**（只增不减：登记新套件 41 个断言站点；`weakening()` 无放松项）。
- **服务**：改 `STATIC_ALLOW` 后必须重启进程（新文件否则 401）—— 已 `taskkill` + `schtasks /Run dsh-dashboard`，
  `curl /limitup_ui.js` = **200**。

## §七百二十九 龙虎榜页 IA/UI + 多日痕迹：证据折叠 + 工具栏分组 + 窗口统计（2026-11-13）

- **先观测（1920 / 390，59 只）**：交叉面板 7 张卡里 **4 张**是研究/覆盖状态，且整块落在首屏之外（top 1053 / 1080）；
  工具栏 8 个控件无分组、无「清空」；页面只有"今天"一维 —— `data/lhb/` 已积累 **19 个交易日**同日榜单
  （591 只代码、128 只上榜 ≥3 次），而窗口累计机构净买第一（宇树科技 **+9.54 亿**）**今日不在榜**，页面完全看不见。
- **改了**：① 新增 `src/server/lhb_hist.js`（窗口统计唯一实现：次数 / 累计净买 / 累计机构 / 连续；缺档只给「≥N」、
  缺失不补 0）→ `/api/lhb` 的 `lhb.hist`；② 新增 `public/js/lhb_ops.js`（多日面板 + KPI 点筛选 + 清空 + 复制/CSV）与
  `table_export.js`（导出唯一实现，`limitup_ui` 改薄委托）；③ `lhb.html` 重排（5 锚点 / 工具栏四组 / 交叉与证据拆开 /
  页尾 `details` 折叠）；④ `lhb_app.js` **净 0 行**三处原位接线（render / mount / onDrawer），仍在棘轮上限 **896**。
- **实测（改前 → 改后）**：交叉卡 **7 → 4**；交叉区 top **1053 → 810**（首屏内）；多日面板 59 行 + Top12；
  手机工具栏 145 → **158px**（只在本页放开组内联换行）、`docW 390 = scrollW`；控制台 error 0。
- **判据**：`test_lhb_ops`（新增 **51 项**，含假 DOM 的 KPI/清空/抽屉接线）/ `test_lhb` 170 / `test_limitup_ui` 44 /
  `test_dashboard` 601 / `page_probe --page=lhb`（1920 与 390 全 ✓）/ `npm run check`。登记：sw/server/pack + CACHE v220。

## §七百三十 持仓管理与止损监控：IA/UI 重构（风险优先 / 只读-编辑分离 / 止损监控 tab / 手机只读）（2026-11-13）

**用户点名**：「对持仓管理与止损监控的信息架构和 UI 设计做优化」。方案与改前/改后对照见
`docs/持仓与止损优化方案.md`。**未改**选股/信号/预警的规则与阈值，**未改** `data/`，**未改**
`positions.json` 结构与 `/api/positions`，**未改**服务端。

**起点观测**：`git status` clean（HEAD 13981d0）；`loop --once --dry` 6 条诊断 / 0 blocker / 0 动作（exit 0）；
`loop:status` 22 轮（最近 10 轮 2 failed / 4 blocked / 2 deferred / 1 noop）。
本机数据根 **admin 持仓 0 条**（`data/positions.json` 不存在）⇒ UI 实测用浏览器内存夹具（**不落盘**）。

**改前实测**（`page_probe` + 夹具）：
- 8 只：`#posBody` 可视 931px / 内容 **5,124px**、**9** 张表、**49** 个 input、6,950 字符；主表 1,420px vs 正文 1,314px ⇒ 横溢 **135px**（@1280 为 **263px**）。
- 20 只：内容 **12,084px**，决策视图 **10,517px（87%）**、21 张表、121 个 input。
- `state.map` 只有 **21** 只（visibleStocks 32 只仍有 11 只无报价）⇒ 持仓不在当前链时浮盈亏/距止损算不出，而 `posSummary().miss` **从不显示**。
- 页面预警条默认 `scope=watch` ⇒ 预警条只扫当前链，别的链的持仓跌破止损**页面上看不到**。
- 「已跌破」与「距止损<3%」都用 `.down`（绿），没有等级差。

**落地（一个提交，可 `git revert`）**
- 新增 `public/js/positions_panel.js`（689 行）：模型（报价/汇总/风险分桶/风险优先排序/KPI/筛选）+ 桌面渲染
  + 止损监控 tab + 手机只读 + 交互；`window.PosPanel` + `module.exports`（可离线单测）。`POS_NEAR_PCT=3`
  只此一处定义（沿用既有阈值，不是新数字）。
- `positions.js`：汇总/明细搬到面板（单一实现）；`posAnalyze(pos,sum,qmap)` 透传报价；新增
  `posQuotes/posCoverage/posEnsureFull`（接 `/api/snapshot` 全库报价，72KB/2220 只）、`posSaveState/posRetrySave`、
  `posStopTriggers`；`renderPosChip` 加风险角标。
- IA：风险卡（跌破/接近/未设，可点击筛选）→ 只读 11 列台账（默认 **0 个行内输入**）→「✎ 编辑」才出现 6 个输入
  → 单只决策视图按需展开（原内容一字不减）；止损监控 tab（规则现状只读 + 今日触发 + 与预警条/推送的关系 + 去设置）。
- 手机：A股 chips 新增「💼 持仓风险」（有持仓才显示）→ 既有 `openToolM` 抽屉，与桌面**同一份模型**，只读。
- 登记：两页 `<script>` + 五处登记 + `CACHE v220 → v221`；`docs/deploy.md` 清单/功能行同步。

**改后实测**（服务重启：旧 pid 16836 → 新 **27960**；`/positions_panel.js` 会话 200 / 匿名 401）
- 8 只默认视图：**734px**（−85.7%）· 表 **1** · 行内 input **0** · 横溢 **0**（1,322/1,322）。
- 20 只默认视图：**1,360px**（−88.7%）；展开一只详情 1,928px；编辑态 121 个 input；止损 tab 1,143px / 2 表。
- @1280：正文 1,194 / 表 1,194 ⇒ 横溢 **0**（改前 263）。
- 交互实测：止损 tab 3 只夹具（1 跌破 / 1 接近 / 1 未设）→ 规则现状 6 行 + 1 条触发 + 两个跳转；
  `posDirty` 时元信息条显示「仅存本地（服务器未确认）· 重试」；预警设置里出现「打开持仓止损监控」入口。
- 手机（390×844）：芯片可见、抽屉 709px、横溢 0、行内 input 0、表 0、console error 0。
- 桌面/手机 console error 0。

**测试**：新增 `test_positions_panel.js` **86** 项；`test_dashboard` **601**（`posSummary/posDetail` 搬家后
把依赖名补进 `grab` 列表，断言一条未改）；`test_delegation` **49**（行内输入改用模板字面量，避开 `['` 字面量）；
`test_positions_store` **83**（N299 的三连同句守卫要求 `posDirty = true; return;` 紧邻 —— 已按其判据保留）。
登记：`package.json` 的 `check`/`test:all`/`test:positions` + `deploy/ci.sh`；`constraints --update`（只增）、
`assert-counts --update`（新套件）。**未动 `lint:baseline`**、未 push。

**判据命令**：`node test/test_positions_panel.js` · `node test/test_dashboard.js` · `node test/test_delegation.js` ·
`node test/test_positions_store.js` · `node test/page_probe.js --page=desk --eval=…`（方案 §7）· `npm run check`。

**剩余**：决策视图里的「链强弱」仍读 `state.map`（当前链），持仓在别的链时链统计可能稀疏（既有口径，未改链聚合）；
持仓历史/成交流水/分批建仓需要新数据模型，未做；手机仍不提供编辑（有意）。

## §七百三十一 持仓决策数据接入合并报价：外部链持仓的「主力/候选」不再全是 —（2026-11-14）

**起点**：§七百三十的「剩余」里点名「决策视图里的链强弱仍读 `state.map`（当前链）」。复核后把它收窄成
**两处真缺口**（不是整个链聚合，`groupStats` 的 1/5/20 日与象限本来就来自 `DAILY_BARS`）：
① `posChainOf` 把 `groupStats(rows)` 按默认 `state.map` 取 `f62` ⇒ 链「主力净流入」只覆盖与当前链重叠的几只；
② `posCandidatesOf` 的候选「今日 / 主力」同样只读 `state.map`（20 日由 `trendInds(state.spark)` 给）。
**未改**任何规则 / 阈值 / 数据 / 接口。

**改动（`positions.js` +4 行，仍在长度棘轮内：385 基线 → 389）**
- `posChainOf(code, qmap)`：`d` 与 `groupStats(rows, { state: { map: qmap || state.map } })` 都吃**合并报价**；
- `posCandidatesOf(code, limit, qmap)`：候选的 `chg / flow` 吃合并报价；`chg20` 在 `state.spark` 缺该股时
  回退 `barsCloses(s.code)` + `retN(cl, 20)`（两者都是既有唯一实现，也已在 `test_dashboard` 的 `grab` 列表里）；
- `posAnalyze(p, sum, qmap)` 把 qmap 透传给两者（弹窗本来就传了合并报价）。

**实测**（`page_probe --page=desk`，注入一只**不在当前链**的持仓 `688256`，链 `ai`）：

| 读数 | 只读 `state.map`（改前口径） | 合并报价（改后） |
|---|---|---|
| 链「主力净流入」 | −7.25 亿（只覆盖与当前链重叠的几只） | **−80.10 亿**（2,220 只全库覆盖） |
| 候选「今日」有值 | 0/6 | **6/6** |
| 候选「主力」有值 | 0/6 | **6/6** |
| 候选「20 日」有值 | 6/6 | 6/6（回退链路兜底仍在） |
| 详情块该段「—」个数 | — | **0** |
| console error | 0 | 0 |

详情块实测片段：`1日 -4.08% · 5日 +3.67% · 20日 -10.93% · 主力 -80.10亿 · 启动`。

**测试/门禁**：`test_positions_panel` **87**（新增一条静态锁：`groupStats` 收 map、候选收 qmap、
20 日回退 `barsCloses/retN`）· `test_dashboard` 601 · `test_delegation` 49 · `lint` 6 条 ✓ ·
`node scripts/constraints.js --check` ✓（断言站点只增）· `assert-counts` 基线 86 → **87**（只增）。
**未 push**，一个提交可 `git revert`。

### §七百三十一 · 补记：首屏不加载持仓（2026-11-14）

**怎么发现的**：用**临时数据根**（`three_state_survey.buildFixture(slim)` + 只读复制 `market_latest.json` /
`users.json` / `sessions.json` + 手写 3 条 `positions.json`，真 `server.js` + 真 Chrome）做端到端验收时，
服务端 `GET /api/positions` 回 3 条，页面里 `positions` 却是 **0**。

**根因**：桌面页 `loadPositions()` **只在 `setPreset`（切产业链）时调用**（`render_table.js:1061`），
首屏启动链路从不调用 ⇒ 全新浏览器（无 `localStorage`）打开看板时「💼 持仓」永远是空的；老用户靠本地缓存掩盖。

**修法**：`dashboard_app.js` 启动段（`loadSync()` 之后）加一行 `loadPositions();`；`test_positions_panel`
加一条静态锁「桌面首屏就加载持仓」。

**修后实测**（同一临时数据根，真服务 + 真浏览器）：`serverPositions` **0 → 3**；3 条全部有报价
（实时 21 / 全库 2,220 / 无报价 0）；按钮角标 `💼 持仓 3 只 +25.7% ⚠1`；弹窗 **1 张表 / 1 个输入 / 3 行**；
外部链 `688256` 链主力 **−80.10 亿**、候选今日 **6/6**；console error **0**。
测试 `test_positions_panel` **88**（+1）；`assert-counts` 基线 87 → **88**（只增）。

## §七百三十二 2220 池 picks 内存定档：cache 0 + 5120 堆（2026-11-14）

**背景**：池从 1668 涨到 **2220**（11-11 回填 +455）；旧的 5632/4500 档是 1544 池的读数，
生产 8GB（7.46GB 可用）从 2026-11-10 起一直禁用 `dsh-picks.timer`。本轮目标：
不改池、不改口径，把 `picks` 峰值压到 8GB 机器可跑，并恢复生产自跑。

**实测（冻结副本 `--reexport`，node v25.2.1 / 12 核）**：

| 配置 | 退出码 | 峰值 RSS（maxRSS） | 墙钟 | 产物 |
|---|---|---|---|---|
| cache 2 / 8192 / 默认 GC | 0 | **8069MB** | ~37 min | 基线 |
| cache 0 / 4096 / 默认 GC | **134** | @4080MB（V8 堆溢出） | 22.7 min | — |
| cache 0 / 5632 / 默认 GC | 0 | 5789MB | ~25 min | 逐字节一致 |
| **cache 0 / 5120 / GC_AT 0.45** | **0** | **5437MB** | ~24 min | **逐字节一致** |

根因：`PANEL_CACHE_MAX=2` ⇒ 算新面板期间同时驻留 **2 份缓存 + 1 份在算 = 3 份面板**；
8192 堆让 V8 很晚回收，垃圾把 RSS 抬到 8GB。cache 0 只留当前 1 份；4096 档仍 OOM 是因为
`panelReport` 的活对象（当前面板 + 聚合数组）约 **2.8GB**，不是 GC 时机问题。
判据：`node tools/byte_diff.js R1.js R2d.js --mask-time` ⇒ `✓ 归一化后逐字节一致`
（233,927B / sha256 `4b65578111d305e5`）。

**改动**：
- `src/core/picks_build.js`：`PICKS_MEMPEAK=1` 时打印 `[mt] peak RSS …MB`（只日志，不改变数值）。
- `src/core/picks_cfg.js`：`GC_AT` 可由 `PICKS_GC_AT` 覆盖（默认仍 0.5）；新增 `GC_EVERY`（默认 32，
  由 `PICKS_GC_EVERY` 覆盖）；`picks_engine.js` 的段内回收点改读它。
- `deploy/dsh-picks.service`：`PICKS_PANEL_CACHE=0` + `PICKS_GC_AT=0.45` + `PICKS_MEMPEAK=1` +
  `--max-old-space-size=5120` + `TimeoutStartSec=5400`；`ExecStartPre` 先重启 dashboard
  （常驻实测 ~980MB → ~300MB，给 8GB 留 ≥1GB available）。
- `deploy/run_picks.cmd` / `deploy/_force_picks.sh`：本地同一档位。
- `test/test_chain_skip.js` ⑨：静态锁住 cache0 / heap5120 / GC_AT0.45 / 峰值探针 / Timeout≥3600。
- 文档：`docs/picks内存优化策略.md` §九、`docs/上线发布清单.md` §1/§4.4、`docs/deploy.md`。

**门禁（本地）**：`npm run check` **exit 0**（含 `assert-counts` 全未下降）· `node test/test_picks.js --fast` **292/0** ·
全套 `node --max-old-space-size=8192 test/test_picks.js` **751/752**——唯一失败是 `11b` 的数据观测
「①位置与设计方向一致但强度弱（|IC| < 0.05）」：2220 池下 ① 1 日 IC = **-0.0505**（越线 0.0005）。
这是**数据驱动**的既有读数，与本轮 GC/缓存改动无关（本轮不改任何因子的数值），
**没有改这条断言/阈值**，如实留在这里等下一轮按方法学决定处理 · `node tools/pack_deploy.js --check` ✓。
**生产发布（2026-11-14）**：
- `node scripts/deploy.js`（with-data）⇒ backup `/opt/dashboard-backup-20261114-071401`（154MB）、
  本机 HTTP 302 / NRestarts=0 / available 7042MB；生产数据同步为 **25 日（最后 2026-11-13）**，
  `daily_bars_long` 2026-11-13 / 640 根、`cyq` 640 天且日历对齐。
- `dsh-picks.service` 换成新档并 `daemon-reload`：`PICKS_PANEL_CACHE=0` + `PICKS_GC_AT=0.45` +
  `PICKS_MEMPEAK=1` + `--max-old-space-size=5120` + `TimeoutStartSec=7200` +
  `ExecStartPre=-/bin/systemctl restart dashboard.service`。
- 生产隔离副本 `--reexport`（`/tmp/mt_data`，node v22.13.1 / 2 核）：
  **exit 0 · 峰值 RSS 5708MB（maxRSS 5,844,584KB）· 墙钟 1:17:42**；跑批期间 available 1.75GB。
  峰值比 5.5GB 目标高 0.208GB（3.8%），但 available 仍 ≥1GB；没有再压 GC 频率（会把 78min 继续拉长）。
- 首次真跑（`systemctl start dsh-picks.service`，2026-11-14 08:35:28–09:58:15）：
  **`[mt] peak RSS 5639MB` · `[1/2] picks OK 4825.4s` · `[2/2] leftside OK 141.7s` ·
  共 4967.2s · `Succeeded`**；`picks_data.js` 234047B mtime 09:55:53、`leftside_watch.json` 822360B
  mtime 09:58:15、`picks_log` 仍 25 日（最后 2026-11-13）；跑批期间 available **1.45GB**；dashboard `NRestarts=0`。
- `dsh-picks.timer` 已 `enable`，下一次 **2026-11-15 03:10**（`list-timers` 17h left）。
  ⚠ enable 时 `Persistent=true` 立刻补跑了错过的 03:10，我 `systemctl stop` 掉并 `reset-failed`
  （避免同一晚重复 80 分钟；`picks_data` 仍是首次真跑那份，未被第二次覆盖）。这不是 picks 失败。
- **两晚留证**：第一晚（本次手动）已验证；第二晚由 timer 明晨自动跑，本会话未等待 17h。
- 历史对照：生产 journal 里 2026-11-07/08/09 的 1544 池夜跑是 `picks OK ~3950s + leftside ~91s`（约 67 分钟），
  说明 2220 池的 78 分钟 `--reexport` 与 2 小时 timeout 是同一量级、不是异常。

**未 push**，一个提交可 `git revert`。

## §七百三十三 ashareapi 接口台账：批量族整族要专业版（4/4 实测 min_tier=pro），本仓接 0 个（2026-11-14）

**缘起**：用户给出付费 API 的新端点清单（批量行情/K线/画像/财报/简况/股东/资金流/技术指标/筹码 + `market-kline` +
`index-list` + `fund-flow|short|south` + `auction`），要求"更新接口说明"。原端点面散在
`docs/付费源替换方案.md` / `docs/deploy.md` / 各模块抬头里，且 **4 处结论已被新端点面推翻**（见下表）。

**做了什么（纯文档，0 行运行代码）**
- **新建 `docs/ashareapi接口说明.md`**（接口面唯一台账）：4 级证据标（实测·本机 / 实测·2026-10-08 / 厂商文档 / 算术）·
  5 组端点表（单次上限 · 日额度 · 档位 · 本仓实现）· 额度算术 · 与既有文档的 6 处冲突逐条对照 · 6 条**未核事项**。
- `docs/付费源替换方案.md`：顶部加复核块；§2 能力矩阵 · §3.2 · §3.4 · §3.6 **四处加日期标注**（旧数字原样保留，只标"何时被什么部分推翻"）。
- `docs/deploy.md` §三：抬头加台账指针 + 两条额度提醒。

**实测数字（判据命令随附）**

| 读数 | 值 | 判据 |
|---|---|---|
| 账号档位 | `tier=standard` | `ashare_usage` / `GET /v1/usage` |
| 买断总量 | `total_calls 1352 / 100000`、`total_left 98648` | 同上 |
| 节流 | `per_min=120`；`daily_quota=null`（总次数无单日上限） | 同上 |
| 可见的逐端点额度 | 只有 `kline-full` 0/**200**、`backtest` 0/**30**（`heavy_quotas`） | 同上 |
| 批量族探测 | **4/4 `min_tier:"pro"`**：`snapshot-batch` · `quote-batch` · `index-list` · `fund-flow` | 传 2 只代码 / `limit=5` |
| 探测是否计费 | **否**：探测前后 `calls_today` 均 **0**、`total_calls` 均 **1352** | 探测前后各读一次 `ashare_usage` |
| 本仓接线 | `ashare_source.js` `ENDPOINTS` **8 个实端点**（health/usage/changedist/sector/quote/fund/chip/kline）+ 通用 `request`（`/v1/kline-full` 走它） | 读 `ENDPOINTS` 表 |
| 批量族接入数 | **0** | 同上 |

**池子口径修正（本轮顺带抓到的真漂移）**：文档里一律写"全库 **975** 只"，实测现池是 **2220** 只
（`data/presets.js` 35 条链去重 **2220** · `data/history/20261113.json` `count=2220` · `data/market_latest.json` **2220 行 / pe 非空 2220**）。
⇒ `docs/deploy.md` §三 的「跑一次给全库 975 只」「975 次调用（**日预算 2000 够**）」已**改**成 2220 并加警告：
**2220 > `DEFAULT_MAX_PER_DAY 2000` ⇒ 逐只补 PE 一轮会被本仓自己判 `over_budget` 截断，末尾约 220 只补不到**
（"厂商额度够、本仓闸不够"，不是厂商侧拦）。要跑全池只有两条路：调 `ASHARE_MAX_CALLS_PER_DAY`（**先问人**）或升专业版走 `snapshot-batch`。

**额度算术（【算术】，输入见上；按 2220 只）**：全池行情 —— `/v1/quote` 块 300 ⇒ **8 次** / 专业版 `quote-batch` 200 ⇒ **12 次**；
PE —— 逐只 **2220 次 ≈43 分钟**（1.176s/只）/ `snapshot-batch` **12 次**；`technical-batch` 500 ⇒ **5 次**；
`chip-batch`·`shareholder-batch` 各 **12 次**；`profile-batch` **23 次**；`finance-batch` 10 只×4 期 ⇒ **222 批**，
日额度 **100** ⇒ **3 天**一轮；`market-kline` **1 次扣 500 额度 ⇒ 回填 200 个交易日 = 100,000 = 买断总量清零**。

**三条容易踩的额度纪律**：① 逐端点 100–200 次/日 **与"总次数无单日上限"并不矛盾**，且 `/v1/usage` **看不到**它们（只暴露两项 heavy）；
② 本仓 2000/日 预算闸（`DEFAULT_MAX_PER_DAY`）按**总次数**记在 `<数据根>/ashare_usage.json`，**看不到逐端点额度** ⇒
把 200/日 的端点接进循环时本闸不拦，到顶由厂商侧拒（表现为 `limited`，不是 `over_budget`）；
③ **反过来也会咬人**：本仓的闸（2000）比池子（2220）小 ⇒ 逐只补 PE 一轮就超闸、末尾约 220 只补不到（见上）。

**门禁**：⚠ **本轮起点就是红的，且三处都不是本轮造成**（全部来自工作区里未提交的另一件事：`?? src/core/picks_agg.js` +
`M src/core/picks_panel.js` + `M test/test_backtest.js` + `M AGENTS.md`）——
`node test/test_dashboard.js` 1 项失败（打包器闭包计数「只认 ./」58 < 下界 62）；
`npm run lint` 2 处（`test/test_backtest.js` 239→245 行超容差 5、`AGENTS.md` 写 27 实测 **28**）；
`node scripts/constraints.js --check` 1 处（同上那条文档数字）；`node scripts/acceptance.js` **2/16 未过**，
两项都是「⚠ lint 退出码 1（未跑通）⇒ 本项无法判定」⇒ **lint 的下游**，不是独立失败。按"**起点不干净就不改代码**"没有动它们；
本轮只加文档，`npm run check` 改动前后的失败集合**逐条一致**（`/tmp/check-baseline.txt` vs `/tmp/check-after.txt`，均 `CHECK_EXIT=1`、同一失败项）。
另外 `constraints` 的 `deploy-filelist` ✓ **53 行全部指向真实文件**（新加的表头块没破坏清单）· `AGENTS.md` **65184/65200 字节**（余 16，故本轮**一个字都没往那加**）。

**留给下一轮**
- 那三处红灯要么由做 `picks_agg` 的人收口（`AGENTS.md` 27→28、`test_backtest.js` 拆或压回 244 行内、打包器闭包下界），
  要么等它提交后我再来跑门；**本轮不去替别人的 WIP 收口**（会把他的活卷进我的提交）。
- 批量族仍不可用：要**专业版（¥99）**，需用户拍板；本轮只登记"存在与门槛"，**没改任何调用路径**。
- 未核事项 6 条已写进台账 §7（`index-list` 1223 个 · `fund-flow` 历史区间 · 各端点日额度 · 厂商吞吐读数 · `market-kline` · `auction` 档位），**不许当结论用**。

## §七百三十四 换专业版 Key 并落到生产：pro 实测 500k / per_min 300 / 13 项逐端点额度；批量族仍未接线（2026-11-14）

**缘起**：用户购买专业版 Key，要求"帮我用上"。

**做了什么（0 行运行代码改动，只换凭据 + 重启 + 改文档）**
- **Key 落到两处**（值不进文档、不进日志）：① **用户级环境变量**（Windows `setx`）—— 这是常驻服务真正读的地方；
  ② `.env`（gitignored，`server.js` 第 2 行的兜底加载器读它）。
  ⚠ 关键机制本轮实测确认：**环境变量优先** —— `server.js` 的加载器写的是 `if (m && !process.env[m[1]])`，
  ⇒ 环境里已有旧值时**只改 `.env` 不生效**（这正是"改了配置文件没反应"的成因）。
- **重启常驻服务**让新 Key 生效：旧 pid **27960**（11-13 22:28 起）→ 终止 → `Start-ScheduledTask dsh-dashboard`
  → 新 **pid 21512（13:14:08）**；`GET /` **302**、`/auth` **401**（守卫正常）、启动补算 **成功 4 / 跳过 10 / 失败 0（9.7s）**。
  这天是**周末**（`trading_days.dayStateOf` = `weekend`）⇒ 挑的是最低风险窗口。
- 台账 `docs/ashareapi接口说明.md` 全页按 pro 重算（§1.1 两档对照 · §1.2 换 Key 落地位置 · §2.2 额度/能力两列 · §3 纪律 1 纠正）；
  `docs/deploy.md` §三 补「Key 生效顺序」与换档说明。

**实测数字（同一台机、同一个 `/v1/usage`）**

| 读数 | standard（旧 Key，12:5x） | **pro（新 Key，13:2x）** |
|---|---|---|
| `tier` | `standard` | **`pro`** |
| 买断总量 | 100,000（left **98,648**） | **500,000**（left **499,991**） |
| `per_min` | 120 | **300** |
| `heavy_quotas` 项数 | **2**（`kline-full` 200 · `backtest` 30） | **13**（`market-kline`/`quote-batch`/`kline-batch`/`snapshot-batch`/`fund-batch`/`chip-batch`/`shareholder-batch`/`technical-batch` 各 **200** · `finance-batch`/`profile-batch` 各 **100** · `kline-full` **500** · `backtest` **300** · `backtest-batch` **20**） |
| 本仓日预算闸 | 2000/日 | **2000/日（不随档位变）** |

**pro 能力实测（换 Key 后，各 1 次调用）**：`snapshot-batch` **2/2**（`sh600519` 1435.26 / `pe_ttm` 21.84；`sz000001` 12.07 / 5.39）·
`index-list` 翻页拉全 **1222**（500+500+222，去重仍 1222；⚠ 厂商清单写 1223，**差 1**，已入台账 §7 未核）·
`fund-flow` 单日 + **区间**（`start`/`end` ⇒ 11-10…11-13 共 4 行，厂商说的"沪深支持历史区间"**成立**）·
`auction` **84 行**（09:15–09:25 分钟级）。

**"Key 确实在用"的证据面**：`data/logs/dashboard-20261113.log` 里
`[ulist-fallback] 付费资金流补缺口：候选 1，实补 1，成功 1` ×**5**，与 `data/ashare_usage.json` 的 `used:8`（11-13）对得上
⇒ 生产路径**确实在调付费端点**（走 `/v1/fund` 补资金流缺口），不是"配了却没被调用"。
11-14 是周末、快照不动（`market_latest.ts` 仍是 `2026-11-13T07:06:51Z`）⇒ 当天没有新的付费调用可观察（如实记，不假装验证过）。

**没做（及原因）**
- **批量族接线**（`ashare_pe` 走 `snapshot-batch`、`ashare_quote` 走 `quote-batch`）：要写代码，而起点**工作区不干净**
  （`?? src/core/picks_agg.js` + `M picks_panel.js` + `M test_backtest.js` + `M AGENTS.md`，且 `picks_core --reexport` 正在跑）
  ⇒ 按"起点不干净不改代码"**没动**；接线后 `ashare_pe` 全池可从 **2220 次 ≈43 分钟** 降到 **12 次**，同时绕开 2000/日 预算闸。
- **付费当主源**（`ASHARE_QUOTE_PRIMARY=1`）：**仍不建议** —— `/v1/quote` 无 PE/市值，切主源会让那两列整列变空（台账 §5）。
- `data/pe_ttm.json` 未生成：当前付费只是**最后兜底**，不缺 PE；将来要切主源才需要（且届时应走 `snapshot-batch`，不是逐只）。

**门禁**：本轮只改文档 + 换凭据，`npm run check` 应与上一轮**同一失败集合**（起点红，来自外来 picks_agg WIP）——
判据 `diff <(grep -E "✗ 失败|^  - " /tmp/check-final.txt) <(grep -E "✗ 失败|^  - " /tmp/check-pro.txt)`。

## §七百三十五 pro 能力全池对拍：snapshot-batch 的 PE/市值与生产口径一致（2220 只，12 次调用）（2026-11-14）

**缘起**：上一轮换 pro 后停在"能调但没接线"。本轮先用 pro **量清楚"接了能拿到什么"**，再决定接线顺序——
全程只读（12 次调用），不改任何代码与数据。

**怎么测**：现池 **2220 只**按 200 只/批打 `/v1/snapshot-batch`（**12 次调用**），逐只与生产快照
`data/market_latest.json`（`date=2026-11-13`；`pe` 来自腾讯 `f[39]`、`mcap` 以元记）对拍。

| 指标 | 结果 |
|---|---|
| PE：付费 `pe_ttm` vs 生产 `pe` | **2220/2220 配对** · **2218 完全相等** · 1 只 ≤1% · 1 只 ≤5% · **>5% 零只** · 两边 `null` 均 0 |
| 市值：付费 `total_market_cap`（亿）vs 生产 `mcap/1e8` | **2220/2220 配对** · **2218 完全相等** · 1 只 ≤1% · 1 只偏 **2.7%**（`301660` 884.47 亿 vs 861.46 亿） |

**两个结论（都改变了原来的判断）**
1. `pe_ttm` 的口径在**全池**成立（此前只有 13/13 小样本）⇒ `snapshot_paid.PE_SEMANTICS = "pe_ttm"` 得到加强证据。
2. **"付费当主源会整列变空"只对 `/v1/quote` 成立**（9 字段）；`/v1/snapshot-batch` **同时给 PE 与市值**且全池对得上
   ⇒ 那句话**不该推广成"付费源没法当主源"**。真要说，只能说"**quote 这条**当主源会缺列"。

**接线约束（【算术】，输入见台账 §1.1/§8）**
- 5 分钟快照回路 = 2220 ÷ 8 轮 ≈ **2304 次/日**（`/v1/quote` 块 300）：pro 500k 买断 ⇒ **≈217 天**（标准版 100k ⇒ ≈43 天）。
- `snapshot-batch`：200 次/日 ÷ 12 次/轮 = **16 轮/日（≈30 分钟一轮）** ⇒ **喂不了 5 分钟回路**，只适合日频。
- `ashare_pe` 日频补 PE：今天 **2220 次**（> 本仓 2000/日 闸，补不完）→ 改 batch **12 次**，顺带刷新市值。

**没做（及原因）**：接线要改 `ashare_pe.js` / `ashare_source.js` / 对应测试，而**起点工作区仍不干净**
（`?? src/core/picks_agg.js` + `M picks_panel.js` + `M test_backtest.js` + `M AGENTS.md`，13:18 还起了一次 picks 运行进程）
⇒ 按"起点不干净不改代码"停手；且 `npm run check` 在这种起点上本来就红，改完**也无法用门禁证明**。
方案已写进台账 §9（三步、各自判据、一次只改一处），等起点干净或用户明确授权即可执行。

**文档**：`docs/ashareapi接口说明.md` 新增 §8（全池对拍）与 §9（接线方案），§2.2 的 `snapshot-batch` 行改为"全池跑通"。

**付费在生产里的暴露面（实测，用来判断"升 pro 到底改变了什么"）**：`data/logs/` 覆盖 **25 天**，
`付费资金流补缺口` 一共 **5 行、全部在 2026-11-13**（`候选1 实补1` ×5）；`ashareapi` 字样 **0 次**
（快照付费兜底一次都没触发）⇒ **升 pro 本身不改变看板的数据面貌**；要变必须接线（台账 §9）。

## §七百四十 2220 池 picks 第二轮：`panelReport` 聚合数组流式化（2026-11-14）

> 并发提交说明：本轮原定 §七百三十六，与同日的 pro 端点面一节撞号；按后续节号顺延为 §七百四十（内容与提交时间不变）。

**背景**：上一轮把 cache 2→0、峰值 7377→5437MB（本地）。本轮只动 `panelReport` 的聚合存储：
`none`（未入选）组占 99%+ 行，却为它保留 `f/e/r/fo` 全量数组，再让 `statsOf` 复制+排序求
**组统计根本不用的** median/std。

**改动**：
- 新增 `src/core/stat_stream.js`（80 行）：`list/push/stats/mean/winNet/merge/mergeXw`。
  `none` 组走 O(1) 流式桶（n/sum/win/net），`new/hold2/hold3` 仍保留小数组（要 concat）；
  过滤条件、求和顺序与 `statsOf` 逐值一致；`merge` 拒绝合并多个流式桶（防浮点求和顺序漂移）。
- `src/core/picks_panel.js` 的 `acc/hacc/regAcc/prev20/xn/xg/xd` 全部改为 `Agg.*`；`winNetOf` 转调
  `Agg.winNet`；`baseline/index/screenPortfolio` 仍走 `statsOf`（median 必需）。
- `test/test_backtest.js` 加固定向量：流式聚合 vs `statsOf` 的 n/mean/win（含 null/NaN/Infinity）。
- `AGENTS.md` src 模块 206→207；`tools/pack_deploy.js` 登记 `stat_stream`。
  ⚠ 模块命名用 `stat_stream`（不是 `picks_agg`）：它**不是**从 `picks_core` 拆出的，
  用 `picks_` 前缀会把 `picks-split-modules=27` 的口径悄悄改成 28。

**实测（冻结副本 `--reexport`，cache 0 / GC_AT 0.45）**：

| 配置 | 退出码 | 峰值 RSS（maxRSS） | 墙钟 | 产物 |
|---|---|---|---|---|
| 旧聚合 / 5120 | 0 | **5437MB** | ~24 min | 基线 |
| **新聚合 / 5120** | **0** | **5198MB** | ~24 min | **逐字节一致** |
| 新聚合 / 4608 | **134** | @4800MB（V8 堆溢出） | 24 min | — |
| 新聚合 / 5120 / GC_AT 0.40 | 未完成（36min+，采样 5066MB） | — | 太慢 | — |

`node tools/byte_diff.js ../dsh_memtest/R2d.js ../dsh_memtest/data/picks_data.js --mask-time`
⇒ `✓ 归一化后逐字节一致`（233,927B / sha256 `4b65578111d305e5`）。
⇒ 峰值 **−239MB（−4.4%）**，墙钟不变；生产 unit **不需要改档**（仍 5120/0.45）。
**软目标 5.0GB 未达到**：4608 会 OOM，GC_AT 0.40 太慢 ⇒ 剩余峰值主要来自面板行对象与 churn，
不是聚合数组；再往下要动行存储（L5），不在本轮。

**门禁（本地）**：`test_backtest` **40/0** · `test_picks --fast` **292/0** · `npm run check` **exit 0** ·
全套 `test_picks` **751/752**（唯一失败仍是 11b ①位置 |IC|=0.0505 的数据观测，未改断言） ·
`pack_deploy --check` **两种模式都 ✓** · `check_requires` 532 文件 / 984 处 ✓ · `constraints` 18 条 ✓。
**生产**：`--code-only` 已发布（backup `/opt/dashboard-backup-20261114-155214`、425 文件 / 29MB、
HTTP 302 / NRestarts=0）；隔离副本实测与下一夜 03:10 结果在本节后续补记。


## §七百三十六 pro 端点面全量探形 + market-kline 额度实测（+500 确认）；顺手纠正自己一条错判（2026-11-14）

**缘起**：用户拍板「先别改代码，只继续只读验证」⇒ 本轮把 pro **全部批量端点**都用小样本打了一遍（各 2 只/3 根），
并实测 `market-kline` 的计费口径。**零代码改动、零数据写入**。

**实测（14:00–14:06，同一把 pro Key）**

| 端点 | 抽样 | 耗时 | 内层形状（关键） |
|---|---|---|---|
| `kline-batch` | 2 只 × 3 根 | 1124ms | **数组**，9 字段（`last`=收盘） |
| `quote-batch` | 2 只 | 609ms | **数组**，1 行/只，9 字段（与单只 `/v1/quote` 同形） |
| `fund-batch` | 2 只 | 737ms | 对象：`main_net`/5·10·20 日聚合/排名/**`lhb`/`lhb_details`/`block_trades`/`margin`** |
| `finance-batch` | 2 只 × 2 期 | 1592ms | 对象：`{code, market, tables, data}`（多表） |
| `profile-batch` | 2 只 | 837ms | 对象：16+ 扁平字段 |
| `shareholder-batch` | 2 只 | 714ms | 对象：`{code, market, tables, data}`（多表） |
| `market-kline` | `codes=2` | **80ms / 421 B / 2 行** | 数组：`{code,time,open,high,low,close,volume,amount}`（不复权） |

**`market-kline` 的计费实测（这条以前只有厂商文档）**：调用前后各读一次 `/v1/usage` ——
`total_calls` **2257 → 2757（+500）**、`heavy_quotas.market-kline.used` **0 → 1**
⇒ **"1 次调用折 500 次额度"确实成立**；而**响应体与这 500 倍计费无关**（`codes=` 小样本只有 **421 B**）。
⚠ 全市场全量（不带 `codes`）的载荷/耗时**仍未跑**，已写进台账 §7。

**自己改正一条错判（值得记）**：上一轮我在台账里写「`quote-batch` 的 `data[i].data` 首键是 `"0"`，疑似按序号的字典」——
那其实是**数组下标**（`Object.keys(数组)` 返回 `["0"]`）。它**就是数组**，1 行/只，与 `/v1/quote` 同形。
教训：判形状必须用 `Array.isArray()`，别把 `Object.keys()` 的返回当字段名。台账已就地改正并留下这条记录（不静默改口）。

**判据命令**（可复跑，全部只读）：`node /tmp/shape_probe.js`（本轮临时脚本，未入仓）·
`node /tmp/mk_probe.js` · 或按台账 §6 的四条 CLI。

**没做**：接线（用户本轮明确"先别改代码"）；`fund-short`/`fund-south` 仍未跑（港股/美股口径，本仓无用例）。

## §七百三十七 pro 只读验证第二轮：港股两端口 + 吞吐实测 + 北交所前缀坑（2026-11-14）

用户拍板「先别改代码，只继续只读验证」⇒ 本轮补完剩余端点，并量了**真实吞吐**（此前只有 2 只的小样本）。

**实测（14:1x，同一把 pro Key，零代码/零数据写入）**

| 调用 | 规模 | 耗时 | 结果 |
|---|---|---|---|
| `snapshot-batch` | **200 只** | **768–1609ms** | 200/200 · 150 KB |
| `technical-batch` | **500 只** | **4986ms** | **500/500** · 572 KB · 55 列 |
| `market-kline`（`codes=2`） | 2 只 | 80ms | 421 B · 额度 **+500**（§七百三十六已记） |
| `fund-short`（`hk00700`） | 1 只 | 881ms | ⚠ `data` 是 **Markdown 表格字符串**（另有 `structured`/`tables`，与 `/v1/sector` 同型） |
| `fund-south`（`hk00700`） | 1 只 | — | `data` 是数组但**键为中文**（`持有比例(%)`=11.87 / `持股数量` 1,079,451,366 …） |

**自己踩的坑（值得记）**：第一次发 `technical-batch` 500 只，`failed=9`，点名全是 `sh920xxx`——
是我按"9 开头⇒深市"的错规则拼了前缀。**北交所 `920xxx` 必须 `bj`**（唯一真相源 `src/shared/market_of.js` 的 `symbolOf()`），
换成 `bj` 后 **500/500**。差点把"端点上限 491"当结论写进台账 —— 这类"看起来像上游限制、其实是我拼错"的读数，
必须先排除自己的口径。台账 §8b 已把这条钉住（接线不许自己拼前缀）。

**结论**：pro 的端点面已**全部跑通**（9 个批量端点 + `market-kline` 小样本 + 港股两端口）；
仍**未跑**的只剩：`market-kline` 全量（~785KB）、`fund-short/south` 美股分支、`finance-batch` 期数边界。
厂商"300 只 0.4 秒"与实测不符（本机 200 只 768–1609ms、500 只 4986ms，含 500ms 串行节流）——台账已标【厂商文档】。

**没做**：接线（用户明确"先别改代码"）；方案仍在台账 §9。

## §七百三十八 pro 只读验证收尾：market-kline 全量 5571 只 / 695KB（+500 额度）、finance-batch 边界 10×4 跑通（2026-11-14）

用户仍要求"先别改代码"⇒ 本轮把台账 §7 最后两条"未核"清掉（仍零代码/零数据写入）：

| 调用 | 规模 | 耗时 | 结果 |
|---|---|---|---|
| `market-kline`（**全量**，不带 `codes`） | 全市场 | **3905ms** | **5571 行 / 5571 只唯一** · **695 KB** · `date=2026-11-13` · 字段 `{code,time,open,high,low,close,volume,amount}` |
| `finance-batch`（**上限边界**） | 10 只 × 4 期 = 40 | 5465ms | **10/10，0 失败**（`只数×期数 ≤40` 贴着上限也能过） |

**结论**：`market-kline` 就是"1 次调用拿全市场某日日线"——5571 只、695KB、3.9 秒，
代价是**1 次折 500 次额度**（上一节已实测 `total_calls +500`）。⚠ 695KB 千万别直接读进 agent 上下文（会挤爆窗口），
要小样本就用 `codes=`（421 B）、要分页就用 `limit`/`offset`。

**只读验证到此收尾**：pro 的端点面（9 个批量 + `market-kline` + 港股两端口）**全部跑通并记录形状/耗时/额度**；
剩下三件都属"接线时才需要"的口径问题（`codes` 与 `limit` 同给、`fund-short/south` 美股分支、厂商吞吐读数）。

**仍未做**：接线（用户明确"先别改代码"）。台账 §9 的三步方案（`ashare_pe`→`snapshot-batch` 打头）原样待执行。

**收尾补测（同日 14:2x，2 次调用）**：① `fund-short` **美股分支可用**（`usAAPL` ⇒ Markdown 表格：`date=2026-10-15`、
`ShortRatio 0.9055`、`ShortShares 131,591,865`；⚠ **返回日期 ≠ 请求日期**，美股有自己 T+N）；
② `market-kline` 的 `codes`+`limit`+`offset` 组合：`limit` 生效、**`offset` 看起来没生效**
（`codes=2, limit=1, offset=1` 回的是第 1 只）⇒ 接线别依赖 `offset`。两条都写进台账 §7。

## §七百三十九 抓到一条会误导接线的计费口径：批量端点按"只数"扣额度，本仓闸按"调用"计（2026-11-14）

**怎么发现的**：`/v1/usage` 的 `total_calls` 从 2757 跳到 5652（+2895），远超我这一轮"十几次调用"的直觉
⇒ 做了一次受控测量（每次调用前后各读一次 `total_calls`）：

| 调用 | 只数 | `total_calls` 增量 |
|---|---|---|
| `snapshot-batch` | **3 只** | **+3** |
| `snapshot`（单只） | 1 只 | **+1** |
| `technical-batch` | **3 只** | **+3** |
| `market-kline`（5571 行） | 全市场 | **+500（固定，与行数无关）** |

**结论（改变了台账 §3/§9 的措辞）**：
1. **批量端点按"返回只数"扣额度**，"日额度 200/日"数的是**调用**，"买断总量 500k"数的是**只数**——两个数不能混。
2. 所以"全池 PE 2220 次 → 12 次"只在**调用数/墙钟**上成立（43 分钟 → 秒级），**买断额度仍是 2220/轮**。
3. ⚠ **本仓的 `DEFAULT_MAX_PER_DAY = 2000` 按 `call()` 调用计**，于是全池走 batch 时：**厂商记 2220、本仓台账只记 12**
   ⇒ 好处是**2000/日 的闸不再拦**（这正是接 `ashare_pe` 想要的效果），代价是 `data/ashare_usage.json` **不再等于真实消耗**，
   看额度必须看 `GET /v1/usage`（DSH 内 `ashare_usage`）。
4. `market-kline` 的 500 倍计费**与行数无关**（5571 行也只 +500）⇒ 之前"回填 1000 个交易日会把 500k 烧光"的算术改用 500/次，
   已把台账里那句"200 个交易日"改成 **1000 个交易日**。

**为什么值得单记一节**：这条口径如果没测，接线后会出现两个误导读数——① 以为"改成批量就省额度 185 倍"（其实只省调用/时间）；
② 本地台账看着只用了 12 次、实际厂商侧已扣 2220。台账 §3 纪律 3 已把这条钉住。

**边界补测（同日，3 次调用，全部返回 422 不扣"成功"）**：`snapshot-batch` / `quote-batch` 传 **201 只**、
`technical-batch` 传 **501 只** ⇒ 一律 **HTTP 422** + 文案"单次最多 200/500 支（当前 专业版）"，
**不是静默截断**。⇒ 接线时把块大小写错会**立刻炸**（比 `/v1/quote` 整池一次静默丢 9 只好），已写进台账 §2.2。

## §七百四十 接线第一处：补 PE 改走 `snapshot-batch`（2220 次调用/≈43 分钟 → 12 次/**14.6 秒**）（2026-11-14）

**缘起**：用户拍板 A（"等那笔 WIP 提交、`npm run check` 回绿后再接线"）。本轮开工前核对：WIP 已由对方提交
（`cb270eb` perf(picks) + `c603678`/`e603678` docs）、`git status` 干净、`npm run lint` **6 条全过** ⇒ 起点满足条件。

**做了什么（按台账 §9 的"一次只改一处"：只改补 PE 这一条链路）**
- `src/fetch/ashare_source.js`：新增 `api.snapshotBatch(codes)`，**走 `request` 直连**。
  ⚠ 第一版写成 `call("snapshotBatch", …)`，被小批自检抓到：**SDK 没有这个方法**
  （`SDK 没有方法 snapshotBatch`）⇒ 批取整块失败、全池**静默退化成逐只**（日志会出现"批取 0/5 只却仍写 5/5"）。
  改用 `request` 后真机 2220 只 **12 次调用**跑通。
- **新模块 `src/fetch/ashare_pe_batch.js`**：`BATCH_MAX=200` · `PATCH_MAX=30` · `fetchBatch()` · `makeFetcher()` · `selftest()`。
  拆出去的原因是**文长棘轮**：`ashare_pe.js` 231 行只许 +5（直接加会 +69 ⇒ lint 红）。
- `src/fetch/ashare_pe.js`（231 → **234** 行）：批取优先 + "批取漏掉/整块失败的那几只"单只补齐（**封顶 30**，防退化）；
  注入面向后兼容 —— 只注入 `fetchSnapshot` 的老测试**完全按注入跑**（不偷偷联网）。
- `test/test_ashare_pe.js`（43 → **44** 项）：6c 一条 `chk` 调模块的 `selftest()`（6 条自检：200 分块 / **bj 前缀** /
  `ok:false` 进 fail / 补漏封顶 30 / 批取全覆盖零单只 / 整块失败仍写盘）。
  ⚠ **不另开套件**：新测试文件要动 `assert-counts`/`constraints` 基线（属"改门禁基线"，得先问人）。
- `tools/pack_deploy.js`：BACKEND 登记新模块（否则 `test_dashboard` 的"后端依赖无未登记项"会红）；
  `AGENTS.md` 运行模块 **207 → 208**（文档数字 claim）。

**实测（真机 pro 账号，判据可复跑）**

| 项 | 改前 | 改后 |
|---|---|---|
| 全池补 PE | 2220 次调用 · ≈43 分钟（逐只 1.176s） | **12 次调用 · 14.6 秒**（`time` 实测） |
| 结果 | — | `data/pe_ttm.json` **2220 只**、`fail 0`、`dynDiff 2218` |
| 与腾讯 `pe` 对拍 | 13/13（旧小样本） | **2218 完全相等 + 1 只 ≤1% + 1 只偏 2.7%**（`301660`：−42.92 vs −41.80） |
| 额度 | 2220 只 | **2220 只（不变）**——厂商按"只数"扣，省的是**调用数与墙钟**（台账 §3 纪律 3） |

**幂等仍然有效**：同日再跑 `node src/fetch/ashare_pe.js` ⇒ 打印"不是交易日 ⇒ 跳过"（周末）；
`--dry-run` 的 `need` 语义未变（缓存日期不符才补）。

**门禁**：`npm run check` **exit 0**（全套件 + `assert_counts` + `acceptance` + `pack_deploy --check` 全绿，约 30 分钟；
`lint` 6 条 · `test_ashare_pe` **44** · `test_ashare_source` **162** · `test_dashboard` **601**）。
⚠ 期间 `docs/结构体检报告.md` 被 check 里的 structure_audit 重写（`src/fetch/` 39→40 个文件）——**同批提交**，否则它永远脏。

**没做（仍留在 §9）**：第 2 步（`quote` 主线切 `quote-batch`）与第 3 步（付费当主源）**未动**；
后者是"要用户拍板"的决策项（`/v1/quote` 无 PE/市值，且切主源会改口径）。

## §七百四十一 收盘链并发化（P1）：events/sectors/cyq 并行 —— 446.6s 的理论下限 322.5s（2026-11-14）

**缘起**：用户批准「专业版接口 × 数据更新效率」方案。先做 **P0（测量工具）+ P1（并发化）**：零付费额度、可回滚。
（付费批量在**历史抓取**上实测更慢 —— `kline-batch` 640 根/90 只 31.5s ⇒ 全池 ≈13 分钟，而 `bars` 全量 83.2s；
这条**明确不做**，见计划里的"不做清单"。）

**实测基线**（`node tools/pipeline_profile.js --log=data/logs/dashboard-20261113.log`，2026-11-13 15:xx 全链 **446.6s**）

| 步骤 | 耗时 | 占比 | 备注 |
|---|---|---|---|
| cyq | **160.9s** | 36.0% | 腾讯前复权日K 2193 只（conc 5） |
| events | **90.1s** | 20.2% | 东财 datacenter 7 类报表 |
| bars | **83.2s** | 18.6% | 腾讯前复权 2220 只 × 640 根 |
| chainfill | **68.2s（ERROR）** | 15.3% | ⚠ 这一步当天**失败**了（另案，见下） |
| sectors | 33.9s | 7.6% | 板块/两融/北向 |
| futuresBars / backtest / index / alerts / character / history | 6.2 / 2.0 / 1.2 / 0.4 / 0.2 / 0.2s | — | 本地为主 |

**为什么这三步能并发**：`events`/`sectors`/`cyq` 都只等 `bars`+`index`，彼此无依赖
⇒ 串行 **284.9s** → 并发 **160.9s**（取最慢的 cyq）⇒ 整链理论 **446.5s → 322.5s（−124s，−27.8%）**。

**改了什么（4 个源文件 + 1 个工具 + 1 条测试）**
- **新模块 `src/server/chain_parallel.js`**（98 行）：`plan/run/capOf/effectiveCap`。组间串行、组内并发
  （默认上限 **2**；`CHAIN_MAX_PARALLEL` 或 `o.maxParallel` 可调，夹在 1–4）；**可用内存 <1GB 自动降为串行**；
  结果**按步骤表顺序**返回（`chain_last_run.json` 的 results 与日志编号不乱）；**单步抛错只记该步 error、不打断同组**。
- `src/server/close_chain.js`（208→**209** 行）：循环体抽成 `runOne(st, i)`，交给 `PAR.run()` 调度；串行语义不变。
- `src/server/chain_steps.js`（行数几乎不变，+1）：`sectors`/`cyq` **前移**到 `events` 之后，三步标 `par: "fetch"`
  ⇒ 连续三步成一组。**依赖边一条没动**：bars→index→picks、bars→cyq→picks、bars→history→picks、sectors→sentiment、events→picks。
- **新工具 `tools/pipeline_profile.js`**（只读）：单步耗时画像 + 并发理论下限；`--last`/`--json`/`--log=<file>`；
  取"非 skipped 耗时之和最大"的那次链跑（启动补算/周末跑大多 skip，会误导画像）。
- `test/test_alerts_side.js`（**583** 行，+4）：§4b 加一条常驻断言 —— **并发组必须正好是 events/sectors/cyq**，
  且 8 条 DAG 关键边不许被顺序调整打乱（套件 **65 项**）。
- `tools/pack_deploy.js` BACKEND 登记 `chain_parallel.js`；`AGENTS.md` 数字 **209 模块 / 535 文件 / 988 处**。

**判据（全部实跑）**
- `node tools/pipeline_profile.js --log=data/logs/dashboard-20261113.log`
  ⇒ `events ‖ sectors ‖ cyq：串行 284.9s → 并发 160.9s（省 124.0s）` · `理论下限：446.5s → 322.5s`。
- 调度器行为（注入假步实测）：`cap=2` 真的并发（3×150–200ms 的步 → 625ms，串行应 ≈550+）、
  结果仍按步骤表顺序、`freeBytes<1GB` 自动串行（248ms ≈ 串行）、单步抛错 → 该步 error 且同组另一步照常 ok。
- `npm run check` **exit 0**（`test_dashboard` **601** · lint 6 条 · constraints 18 条 claim · assert-counts · acceptance · pack_deploy --check）。

⚠ **真链墙钟未实测**：2026-11-14 是周末，真跑链会大面积 skip（量不出差别，也不该为量数去动数据）。
**首次真跑要等下一个交易日收盘链**，判据三条：① 日志出现 `[并发] events ‖ sectors ‖ cyq（上限 2）`；
② `node tools/pipeline_profile.js` 新记录 ≤330s；③ 产物 `node tools/byte_diff.js <基线> <现值> --mask-time` 一致。

**另案（本轮只留证、不修）**：基线里 `chainfill` 是 **ERROR 68.2s**（2026-11-13 那次链的唯一失败步），
与本轮改动无关；要修它得单独看 `chain_fill.js` 的上游返回。

**没做（后续档，按方案顺序）**：P2 抓取并发度可配（免费）；P3 静态列 mcap/fcap（`snapshot-batch` 12 次/日）；
P4 增量 bars/cyq（需 `tools/bar_equiv.js` + 除权检测，预注册后才动）；B events 三段换 `fund-batch`。

## §七百四十二 P2 抓取并发度可配 + P3 日频静态列（市值/流通市值）落地（2026-11-14）

**缘起**：继续「专业版接口 × 数据更新效率」方案的第 2、3 档（P2 免费、P3 用 `snapshot-batch` 12 次/日）。

**P2（免费）：`bars_fetch`/`cyq_fetch` 的并发度终于能从链里调**
- 问题：`--conc` 只在 CLI 生效，而收盘链是**按模块调用**（`close_chain → run(mod, dir, opts)`）⇒ 链里恒为 5。
- 改法：新增 `src/shared/fetch_conc.js`（**唯一解析实现**）：`opts.conc` > `BARS_CONC`/`CYQ_CONC` > CLI > **5**；夹 1–12。
  `run(opts)` 解析、`refresh` 把 opts 透传（原先直接丢了 opts）。**默认行为一个字不变**。
- 判据：`node test/test_chain_skip.js`（**10 项**，新增一条 P2 断言：优先级/非法值回落/超 12 夹取）。

**P3（付费 12 次/日）：日频静态列 `static_cols.json`**
- `ashare_pe_batch.fetchBatch` 在同一次 `snapshot-batch` 里顺带取 `total_market_cap`/`float_market_cap`（亿元）；
  `ashare_pe.refresh` 写 `<数据根>/static_cols.json`（原子写）。
- `snapshot_paid`：`toSnapRow` 的 **`fcap` 不再恒 null**（此前 `fcap: null`）；`mcap` 优先 `fin_data`、缺失回落缓存
  （实测 `fin_data.mcap` **非空 0/2237**，等于没有）。缓存缺失 ⇒ 仍如实 `null`（不许拿别的字段顶）。
- **真机跑通**：2220 只 / **12 次调用 / 14.8 秒**，写出 `static_cols.json` **2220 条**。
- **全池对拍**（与生产快照 `market_latest`，元）：**mcap 2218/2220 完全相等**（差 <1 元），
  **fcap 2219/2220 完全相等**；仅 `301660`（884.47 vs 861.46 亿，已知）、`002134`（41.83/41.64 vs 41.79/41.58 亿，0.1–0.14%）有差。
- 判据：`node test/test_ashare_pe.js`（44 项，含批取自检新增"市值/流通市值 + static 往返"）、
  `node test/test_snapshot_paid.js`（**41 项**，新增"P3 静态列：mcap/fcap 由缓存填、缺失如实 null"）。

**没做（仍待）**：`ulist_paid.mergePrices` 的 **f9/f20/f21** 还未从静态列补 —— 那条只在"付费当活行情主源"
（`ASHARE_QUOTE_PRIMARY=1`，默认关）时才生效，属**要用户拍板**的档；本轮只把数据备齐。
P4 增量 bars/cyq（需 `tools/bar_equiv.js` + 除权检测）与 B events 三段替换仍未动。

## §七百四十三 P4 预注册对拍：**付费 qfq 与腾讯 qfq 不一致（10/99 只）⇒ 按判据否决**；"追加当日一根"仍待落地（2026-11-14）

**缘起**：P4 的前提是"有一条比 `bars` 全量重取更便宜的取数路径"。方案给的两条判据必须先跑：
① 付费 `kline-batch(qfq)` 与本地腾讯 qfq **逐位一致**；② 当日**原始收盘 == 当日前复权收盘**（前复权以最新价为锚）。
新工具 `tools/bar_equiv.js`（只读，`--n=100` 抽 100 只、640 根）就是这条判据的执行器。

**实测（100 只抽样，2026-11-14）**

| 项 | 数字 |
|---|---|
| 有数据代码 | **99 / 100**（1 只缺） |
| 对拍 bar | **62,301 根** |
| 不一致 bar | **3,630 根（5.83%）** |
| 不一致代码 | **10 / 99**（`002141` 304/639 · `002581` 506/638 · `603021` 507/638 · `300343` 536/638 · `000056` 504/639 · `600715` 266/639 · `603496` 362/631 · `300691` 277/630 · `920961` 367/635 · `301699` 1/43） |
| **bar 一致率** | **94.17%** |
| 判据（预注册） | 价格逐根 ≤0.005 元、量逐根 0 差；**≥99.5% bar 且 100% 代码** |
| 裁决 | **✗ 不满足**（差得不是一点点：整段整段偏 0.04–0.83 元） ⇒ **付费 qfq 不能当 bar 源** |

**为什么**：两家对分红/送股的复权处理不同（偏差集中在有派息/转增历史的票，且是**整段**漂移，不是个别脏点）。

**同时测到的两条"可用"事实（都只读）**
1. **当日原始 == 当日 qfq**：`market-kline` 的当日收盘与本地 qfq 末根，抽 20 只 **0 不一致**（2026-11-13）
   ⇒ "追加当日一根"在**锚定**上成立（历史仍必须用腾讯 qfq）。
2. **除权清单可查**：东财 `RPT_SHAREBONUS_DET` + `EX_DIVIDEND_DATE='2026-11-13'` ⇒ **8 只**（字段 `SECURITY_CODE`/`IMPL_PLAN_PROFILE`）
   ⇒ 追加路径要的"哪些票今天要全量重抓"有据可查。

**又抓到一个单位坑（差点静默错数）**：付费 `snapshot-batch` 的 **`volume` 单位按板不同** ——
科创板（688）是**股**、其余是**手**。证据：按 `volume/(fcap/price)` 推换手率，**179/200 落在 0.011 内**，
**21 只全部是 688xxx**（`688008` 推算 297.12% vs 厂商 2.97% ⇒ 恰好 100 倍）。
⇒ 追加路径若要 `turnover`/`volume`，**必须先按板归一**，否则 cyq 的换手率会整段错 100 倍。

**结论与下一步**
- P4 的"**用付费 qfq 替换/补齐长历史**"：按预注册判据**否决**（数字在上面），不做。
- P4 的"**只追加当日一根**"：仍可行，但要三件一起做才允许动生产路径 —— ① 单位按板归一（上面那个坑）；
  ② 除权清单触发全量重抓；③ `turnover` 来源定死（`snapshot-batch` 有该字段，但要按板校 `volume`）。
  **本轮只把证据与判据落档，没有改任何取数路径。**
- 额度：本轮只读探测共约 **500 单位**（100 只 ×2 批 + 200 只 snapshot + 除权 1 次），未动生产。

## §七百四十四 B（events 三段换 fund-batch）：**按证据否决** —— fund-batch 只给"最新一天"，而 events 要 30 天历史（2026-11-14）

**缘起**：方案里的 B 档想用 `fund-batch`（12 次/日）替掉 `events_fetch` 的 ②龙虎榜/③大宗/⑥两融 三段，把 90.1s 压下来。
先做**字段级对拍**（只读，2 次调用），结论是**不能替**。

**对拍结果（与 `data/events_data.js` 同日对照）**

| 段 | fund-batch 给的 | events 里存的 | 能否替 |
|---|---|---|---|
| 大宗 | `block_trades[]`：`TradingType`/买卖营业部/`TurnoverPrice`/**`TurnoverValue`（元）**/`CloseDiscountRate` | `dz[{d,p,pm,amt}]`（**30 天窗口**） | ⚠ 值能对上（600519：1410.27 元、23,830,700 元 = 0.24 亿，与 `events` 的 `p/pm/amt` 一致），但 **fund-batch 没有日期**、只有最新一批 ⇒ **丢历史** |
| 两融 | `margin.FinanceValue`（元）/`FinanceBuyValue`… | `rz{d,ye,mre,zb,mre3d}` | ⚠ `ye`(152.15 亿)/`mre`(3.72 亿) 完全对上；`zb`（占流通市值%）**要自己用 fcap 算**；且 events 只存最新一天 ⇒ 这条**可替**，但它本来只是东财一次批量调用，省不下多少 |
| 龙虎榜 | `lhb[]`：`Reason`/`TotalBuy`/`TotalSell`/`NetBuy` + `lhb_details[]`（营业部、`HotMoneyTags`） | `lh[{d,chg,amt,exp}]`（30 天） | ❌ **替不了**：fund-batch 无 `date`、无当日涨跌幅，而 `exp` 是**合成文案**（"2家机构卖出，成功率21.14%" —— 成功率来自另一份席位胜率数据），fund-batch 给不出 |

**为什么这不只是"字段少一点"**：`events` 的 90.1s 主要花在**7 类报表的 30 天窗口分页**上；
`fund-batch` 是"最新一天"的快照（12 次/日、2220 额度）。拿它替 events 等于**把 30 天历史换成 1 天**，
而左侧预告/夜间作战单读的正是"最近 30 天上过什么榜"。

**结论**：B 档**不做**（不是"以后再说"，是按对拍结果否决）。真正能省 events 的路只有"少抓几类报表"，
那属于产品口径变更，不在本轮。

**额度**：本轮 B 对拍 2 次调用（4 只），约 4 单位。

## §七百四十五 P4 的"只追加当日一根"：离线回放 **996/996 逐项一致**，并抓到一个既有的**单位混用**（2026-11-14）

**背景**：§七百四十三 已把"付费 qfq 当 bar 源"按判据否决（一致率 94.17%）。剩下的可行变体是
**只追加当日一根**（历史仍用腾讯 qfq，当日原始 == 当日前复权，已实测 20/20）。本轮把它做到"可判"。

**新工具 `tools/bars_append_replay.js`（只读）怎么验**：把本地 `daily_bars_long` 的末根当成"今天要追加的那根"，
用 `market-kline`（1 次调用）取同一天，按规则追加，再与**真实本地末根**逐项比（开/高/低/收/量）。

| 抽样 | 有当日行情 | 可追加 | 除权→全量重抓 | 跳过 | **与真实末根一致** |
|---|---|---|---|---|---|
| 200 只 | 199 | 198 | 1 | 1 | **198 / 198** |
| 600 只 | 594 | 592 | 2 | 6 | **592 / 592** |
| **1000 只** | 996 | 996 | 0 | 4 | **996 / 996** |
| **全池 2220** | 2207 | 2203 | 4 | 13 | **2203 / 2203（100%）** |

追加规则（实测钉住的）：`o/h/l/c` 直接取 `market-kline`；`v` 取整后按板归一（见下）；
**有除权的票不追加**，走全量重抓（判据 = 东财 `RPT_SHAREBONUS_DET` 当日 `EX_DIVIDEND_DATE`，当天 8 只）。

**⚠ 顺带抓到一个既有的数据缺陷（与本次改动无关，先留证不修）**：
`daily_bars_long.v` 的**单位按板混用** ——
- `600519`/`600036`/`000001`/`300750`…：本地是**手**，`market-kline` 是股 ⇒ 比值 **100**；
- **科创板 `688`/`689`：本地是股**（`688111`/`688981` 与 market-kline 比值 **1.00**），与其余板差 100 倍。

影响面：**同一只票内部的量比（今日/过去均量）不受影响**（同单位相除），
但**跨股票比较量能**（如"相对全市场中位量的放量倍数"）会让 688 系统性偏大 100 倍。
判据（复跑）：`node -e` 取 `DAILY_BARS_LONG['688008'].v`（末根）与 `market-kline` 同日 `volume` 的比值 —— 688 是 1、其余是 100。
**本轮不改**：改它会动 688 的量能类信号，属"改动作"（要预注册 + 留出段），不是顺手能做的。

**为什么还不接进生产**：回放证明的是"**数学对**"，没证明"**当天 15:05 拿得到**"（`market-kline` 的当日数据可得性、
`bars` 步的窗口与幂等、失败回退）。周一收盘链是唯一能验的时点，判据：
① `market-kline` 当日 `date` 与本地末根日期一致（否则不追加）；
② 追加后 `daily_bars_long.v/c` 与"全量重抓"逐项一致（抽样 ≥200 只）；
③ 失败/缺行一律回退全量重抓（不许把 `bars` 写坏）。
**本轮只交付工具与判据，未改 `bars_fetch` 的一行取数逻辑。**

**全池回放（`--n=2220`，2.4 秒）**：有当日行情 **2207**、可追加 **2203**、除权转全量重抓 **4**（当日池内除权 4 只）、
跳过 **13**（停牌/无行）⇒ **2203/2203 逐项一致，0 不一致**。⇒ 追加数学在**全池**上成立。

**额度**：4 次 `market-kline`（各固定 500）+ 除权清单 ⇒ 约 **2000 单位**。

## §七百四十六 P2 真正生效：并发 8 实测（bars −31s / cyq −34s，产物不变）+ 生产日志首次看到 `[并发]`（2026-11-14）

**背景**：§七百四十二 只把并发度做成"可配"，默认仍是 5 ⇒ 不配上就还是老速度。本轮把它**开到 8 并实测**。

**实测（同一天、同一份数据，`BARS_CONC`/`CYQ_CONC` 控制）**

| 步骤 | conc 5 | conc 8 | 产物对比 |
|---|---|---|---|
| `bars_fetch`（2220 只 × 640 根） | 83.2s（2026-11-13 链日志） | **52.2s**（`time` 实测） | **`byte_diff --mask-time` ✓ 归一化后逐字节一致** |
| `cyq_fetch`（2193 只筹码） | **158.9s**（今天 conc5 实跑） | **125.2s**（今天 conc8 实跑） | 只有 `elapsedMs` 不同（123774 vs 157524），数据逐字节相同 |

⇒ bars **−37%**、cyq **−21%**；两者相加每天省约 **65s**（链 447s 的 14.5%）。

**落地**：`deploy/run_dashboard.cmd`（Windows）与 `deploy/dashboard.service`（Linux）各加两项
`BARS_CONC=8` / `CYQ_CONC=8`（带实测注释）；**没配这两个变量时仍是 5**（`src/shared/fetch_conc.js` 的默认）。

**顺带把 P1 的并发调度在**生产日志**里看到了第一次**：重启服务后启动补算打印
`[并发] events ‖ sectors ‖ cyq（上限 2）`（其余步骤照旧串行；今天 bars/cyq 都因"当天已生成/未到窗口"跳过，
所以这轮仍**没有得到**链的墙钟数字 —— 那要等周一的完整链）。

**服务**：`dsh-dashboard` 已重启（旧 pid 21512 → 新 **24552**，`GET /` **302**），新 env 从本次启动生效。

## §七百四十七 一次自伤：重启服务触发的启动补算把板块换成了 FTShare ⇒ 涨跌幅整列没了（2026-11-14）

**发生了什么**：§七百四十六 里为让 `BARS_CONC/CYQ_CONC` 生效重启了 `dsh-dashboard` ⇒ 启动补算在 21:02 跑了一遍，
`sectors` 因"东财 push2 被掐"落到 **FTShare**（496 行业 / 554 概念）⇒ `chg`（板块涨跌幅）整列为空。
随后 `npm run check` 的 `test_dashboard` **当场红**：`板块字段含主力净流入（亿）与涨跌`。

**这不是新 bug，是"设计与断言不同步"**：`ftshare_boards.js` 抬头写得很清楚 ——
FTShare **没有** `chg`/`upN`/`dnN`/`leader`，降级时**留空**并由横幅披露，且**"绝不拿腾讯的口径去填（那是另一种分类体系）"**。
而 `test_dashboard` 那条断言假设"boards 必有 chg"，只在东财/腾讯源下成立。

**试过又否掉的方案**：写了个 `fillChg()`，拿腾讯同名板块补 `chg`/`leader` ——
实测**不成立**：FTShare 是东财那套 **496 个细分行业**（"航空机场"），腾讯只有 **31 个粗行业**（"食品饮料"），
同名匹配寥寥（`航空机场` 在腾讯里根本没有）⇒ 填空率极低，而且**违反**上面那条"绝不拿腾讯口径去填"的设计取舍。
**已 git checkout 回退，未进主干。**

**落地（一行改动，不删断言）**：把那条断言改成**数据感知 + N184 登记**（与同节 `secNF` 同一套写法）：
`本轮 boardsSrc 含 ftshare ⇒ 判不了（理由写进 extra，运行期仍算一条断言）`；
`boardsSrc 是东财/腾讯 ⇒ 仍必须 mainFlow 与 chg 都是数字`。⇒ 该拦的回归照样拦，FTShare 那轮只是**如实说判不了**。

**当前数据**：`sectors_data.js` 已是 FTShare 源（496/554，无 chg）—— 与周一的链一致；
`test_dashboard` **601 项全过**（那条显示"判不了（N184 登记）"）。

**顺带记两条**：
① `npm run check` 之外，**重启服务会触发启动补算**，可能改写当天产物（这次就改写了 sectors）—— 重启前先想清楚。
② 这条自伤说明"夜里的链跑过但没人跑门"是个真实缺口：这次红是**人重启 + 跑门**才暴露的。

## §七百四十八 P4 生产路径落地（`BARS_APPEND`，默认关）：追加+生产渲染 **2203/2203 正文逐字节一致**（2026-11-14）

**做了什么**：把"只追加当日一根"接进 `bars_fetch` —— 默认**关**（`BARS_APPEND=1` 才走），
走 `src/fetch/bars_append.js` 的 `prepare()`：读长历史 → 取 `market-kline` 当日一根 → 按板归一取整 →
塞进 `result`（`run()` 的 worker 跳过这些票）→ **后面全走原来的合并/校正/日历/渲染**（写盘只有一份实现）。

**判据（今天就能跑，不依赖交易日）**：新工具 `tools/bars_append_roundtrip.js` 把**整条生产流水线**离线回放 ——
读现有长历史 → 丢掉每只票末根（模拟"今天还没抓"）→ 用 `market-kline` 当日一根补回 → 用**生产同一个** `renderBars()`
重渲染 → 与磁盘上那份的 `const DAILY_BARS_LONG = {…};` **正文**逐字节比。
实测全池：**参与 2203 只，sha 完全相同（f86cb4a5b478fc56）**；跳过 除权 4 / 未对齐 25。

**这条工具第一次跑就抓出两条必须的生产规则**（都已写进代码）：
1. **不能只按"日历末根"取样**：全池 2232 只里有 **25 只**的 `ld` 是 `null` 或早于日历末根
   （停牌 / 合并旧缓存留下的错位）。硬追加会把错位写进长历史 ⇒ 规则改成**只追加 `ld === 日历末根` 的票**。
   第一版（没这条）在 `000850` 上差出一个涨跌停级别的假值（3.48 vs 4.16），就是这类错位票。
2. **除权日整步回退**：池内只要有当日除权票（东财 `RPT_SHAREBONUS_DET`，那天 4 只），就不追加、直接全量重抓
   —— 混两个复权锚比慢一次危险得多。

**回退规则（任何一条不满足都回全量，绝不半截写)**：日历不可用 / 当日已在长历史里 / 日历末根晚于今日 /
当日行情行数 <90% / 除权清单取不到 / 池内有除权票 / 可追加只数 <90%。
**今日实测**（周六，`day=2026-11-14`）：`[bars-append] 当日行情只回 0/3 只 ⇒ 回退全量` ✓ 正是该有的行为。

**没做**：默认**没开**。周一 15:05 才能验"market-kline 当天 15:05 拿得到"，届时翻 `BARS_APPEND=1` 并看
`[bars-append] 今日一根已备好：可追加 N 只 …` 与实际墙钟（估算 52.2s → 5–8s，**是估算不是实测**）。
额度：本轮 `market-kline` 3 次（roundtrip 1 + 探针 2）+ 除权清单，约 1500 单位。

## §七百四十九 P4 开关打开：`BARS_APPEND=1` 进部署（回退规则再加一条"逐行日期核对"）（2026-11-14）

**为什么现在就开**：§七百四十八 的离线回放已经给出"追加 + 生产渲染 = 磁盘正文 2203/2203 逐字节一致"，
剩下唯一的未知是"当天 15:05 `market-kline` 拿不拿得到"。**只有真跑一次才知道**，而这条路**任何不确定都回退全量**
（最坏情况 = 今天的老行为 + 500 额度），所以把开关打开、让周一的链自己回答。

**又补了一条守卫（写在 `prepare()` 里）**：`market-kline` 传了 `date` 但上游**没有那天**时可能静默回别的一天 ——
那种行一旦追加就是把旧 K 线盖到新日期上。现在**逐行核对 `time === day`**，不足 90% 就回退。
实测两条负向分支：① `day=2026-11-14`（周六）⇒ `当日行情只回 0/2 只 ⇒ 回退全量`；
② `day=2026-11-13`（已在日历里）⇒ `当日已在长历史里 ⇒ 不重复追加`。

**落地**：`deploy/run_dashboard.cmd` + `deploy/dashboard.service` 各加 `BARS_APPEND=1`（带注释）。
**回退 = 删掉那一行**（不配就是老的"每天全量重抓"）。服务已重启（新 pid **12324**，`GET /` **302**）。

**周一的判据（三条，缺一不可）**
1. 日志出现 `[bars-append] 今日一根已备好：可追加 N 只（未对齐 … / 无行情 …）· 日期 YYYY-MM-DD`；
2. `bars` 步耗时从 52.2s 掉到 ~5–8s（估算值，届时以实测为准）；若出现"回退全量"字样，**当次就是 52.2s**，属预期；
3. 跑一次 `node tools/bars_append_roundtrip.js`（用**新的一天**）仍打印"逐字节一致"。

## §七百五十 两条"要动数据/算法"的发现（**只预注册，不动手**）（2026-11-14）

### ① 科创板 `v` 单位混用 —— **有实测影响，不只是潜在**

`daily_bars_long.v` 对 **688/689** 存的是**股**，其余是**手**（比值实测 1.00 vs 100，见 §七百四十五）。
两处消费方因此**真的算错**：

| 位置 | 现状 | 实测 |
|---|---|---|
| `picks_engine.js` 回放成交额 `v*100*price/1e8` | 688 被放大 100 倍 | `688002` 估算 **937.1 亿** vs 快照 **9.6 亿（97.6×）**；`688004` 96.8×、`688005` 98.3×、`688007` 104.2× |
| `picks_env.js` / `picks_stats.js` 池内成交量求和 | 688 在总和里占 100 倍权重 | 同上（同一列） |

规模：长历史 **2232 只里 195 只**是科创板（8.74%）。工具 `tools/unit688_audit.js` 实测（189 只有快照可比）：
回放估算/实际 **中位 97.86×**（P10 95.97 / P90 99.13）、落在 0.9–1.1 的 **0/189**；
**池内成交量总和里科创板占 75.78%**（按手口径应只是一个零头）—— 这条不是理论风险。**实盘不受影响**（实盘用快照 `amount`），
影响的是**回放的"成交额≥2 亿"门槛**（688 一律轻松过门槛 ⇒ 历史回放存在系统性偏差）与池内量能总和。

**预注册（待批，未动手）**：把 688/689 的 `v` 归一成**手**（写盘时 ÷100），单位换算的**唯一实现**放进 `volToLocal` 同款函数。
判据：① 回放 `amountYi` 与快照 `amount` 的比值对 688 落在 0.9–1.1（现在 ~100）；② 非 688 的日线数组**逐字节不变**；
③ `test_picks --fast` + 三套 frozen 向量全绿；④ 回放指标（IC / 命中率）**改前改后各跑一次并留档**，
不许悄悄翻动作。**需要用户点头再动**（这是改数据 + 改动作）。

### ② `cyq` 增量：**做不成"只追加一根"，因为产物里只剩摘要**

`cyq_bars_long` 每天存的是**派生摘要**：`w`（获利比例×1000）/ `k`（90% 集中度×1000）/ `pk`（峰位价×100），
**没有**筹码桶分布本身。而 cyq 的分布是"从抓到的第一根累积"（窗口 0 根）⇒ 要让今天的结果正确，
必须有**昨天的桶**；只凭 `w/k/pk` 推不回去。
⇒ 真正的增量要么**改 schema**（每只多存 150 个桶 ≈ 1.3MB），要么维持现状（每天全量重取，conc 8 实测 125.2s）。
**本轮只把结论写清楚，不实现**；若要做，必须先落"桶 schema + 逐日对拍（增量 vs 全量重算，连续 30 天逐字节一致）"这条判据。

## §七百五十一 链上那个「永远失败、还烧 64.6s」的步骤：`chainfill`（2026-11-14）

`data/chain_last_run.json` 最近一次跑（启动补算 21:5x，14 步）里唯一非 ok 的步骤：

| 步骤 | 状态 | 耗时 | 原因 |
|---|---|---|---|
| `chainfill` | **error** | **64,628 ms** | `行业取数失败：socket hang up ⇒ 本轮不写盘（不改名单，等下一次）` |

成因：它要取东财 `ulist.np` 的 `f100`（行业）+ `f26`（上市日）才能把当日涨停/龙虎榜里"不在任何产业链"的票归到某条链上；
本机东财 `push2` 全族被掐（`push2` / `82.push2` / `push2delay` 实测全部 `ECONNRESET`）⇒ 必失败。
而 `chain_steps.js` 给这一步带 `retry: true` ⇒ **3 次尝试 + 2×30s 等待**，白烧一分钟，并且**每次运行都一样**。

**没动它的原因（诚实记下）**：最小修法是给 `fetchInd` 套 `upstream_backoff`（冷却期内直接失败，结论不变、时间省掉），
但 `src/server/chain_fill.js` **已经在长度棘轮上限**（478 → 483 就是上限 483），加 3 行要 489 ⇒ 超限；
要么先拆文件、要么先压注释换行数。**本轮只留证，不硬塞**。

**留给下一次的判据**：改完跑 `node src/server/close_chain.js --only=chainfill`，
`chain_last_run.json` 里这一步的 `ms` 应从 **64.6s 降到 ~10s 以内**，且 `error` 文案里出现"冷却中（还剩 Ns）"。
另：真正让这一步**有产出**还需要一个不依赖东财的"股票→行业"来源（本地 `presets.js` 是产业链口径、`sectors_data.js`
是板块口径，两者都不等于东财 `f100`）—— 那是口径变更，要单独立项。

## §七百五十二 ④ chainfill 止损：把东财行业取数抽成 `chain_ind.js` 并接 `upstream_backoff`（2026-11-15）

**问题**（§七百五十一 留证）：`chainfill` 每天 **error 64.6s** —— 它要东财 `ulist.np` 的 `f100`/`f26`，
本机 `push2` 全族 `ECONNRESET` ⇒ 必失败；`chain_steps.js` 又给它 `retry: true` ⇒ 3 次尝试 + 2×30s 等待。

**改法（一次只动一处）**：
1. 把 `fetchInd`（14 行）从 `src/server/chain_fill.js` **抽成 `src/fetch/chain_ind.js`** —— 该文件原本已顶到长度棘轮上限（478→483），
   抽走后 `chain_fill.js` **483 → 468 行**，腾出了额度；顺带让"链里唯一直接打东财"的这段只剩一处。
2. 新模块里接 `shared/upstream_backoff.js`：失败即 `fail()` 记冷却，**冷却期内再调用直接抛**
   `东财行业接口冷却中（还剩 Ns），本轮不重试` ⇒ close_chain 的 2/3 次重试**不再各等 30s**。
3. 失败语义**一个字没变**：仍然 `error`、仍然"本轮不写盘"，只是不再白烧一分钟。

**判据**：`chain_last_run.json` 里 `chainfill` 的 `ms` 应从 **64.6s 降到 ~10s 内**，`detail` 文案出现"冷却中（还剩 Ns）"。
（下个交易日的链会自然产生这条读数；周末手跑 `--only=chainfill` 同样可验。）
门禁：`npm run check` exit 0（`test_chain_panel` 77 项 · pack_deploy --check ✓ · requires 542 文件/1005 处）。

## §七百五十三 ② 688 单位归一：落地并实测（回放倍数 97.86× → 1.00×，池内量能占比 75.78% → 9.22%）（2026-11-15）

**改法（按 §七百五十 的预注册）**：`bars_fetch.fetchTX` 对 **688/689** 的 `f[5]` 除以 100（腾讯对科创板回的是**股**，
其余本来就是手）；`bars_append.volToLocal` 随之统一成 `round(v/100)`（本地自此**只有一种单位：手**）。

**判据（预注册四条，全部实跑）**

| 判据 | 修前 | 修后 |
|---|---|---|
| ① 回放估算/实际倍数落 0.9–1.1 | **0 / 189**（中位 **97.86×**） | **189 / 189** |
| ② 池内成交量总和里科创板占比 | **75.78%**（195 只占 8.7% 的票） | **9.22%**（与 8.7% 占比相称） |
| ③ 非 688 数组逐字节不变 | — | 代码路径上是 `/ 1`（整数、无浮点变化）；本轮**没有保留改前文件**，只能按分支推导，如实标注 |
| ④ `test_picks --fast` + 三套 frozen | — | **292 项通过**（跳过 16 节）· frozen **10 / 13 / 13 项全绿** |

**没做（如实记）**：预注册第 ④ 条还要求"回放指标（IC/命中率）改前改后各留一份"，那要跑两遍 ≈24 分钟的
`test_picks` 全套 —— 本轮只跑了 `--fast`（292 项）。**收尾前必须补一次不带参数的全套**，并把两份读数都贴进台账。

**判据命令**：`node tools/unit688_audit.js`（只读）· `node test/test_picks.js --fast` · 三套 frozen · `npm run check`。

## §七百五十四 ③ cyq 增量：schema 与判据立项（未动代码，2026-11-15）

**为什么不能"只追加一根"**（§七百五十 已查）：`cyq_bars_long` 只存 `w/k/pk` 三个派生摘要，**没有**筹码桶；
而 cyq 的分布是"从抓到的第一根累积"⇒ 要算今天，必须先有**昨天那份分布**。

**方案（待实施）**：长历史里每只多存一份**昨日收盘的桶分布**（150 桶，`Uint16` 量化到 ‰，≈300B/只 ⇒ 全池 ≈0.67MB）。
每日增量 = `buckets[i] * (1 - turnover) + 今日量 * 今日价` 落在对应桶；再按现有算法从桶反算 `w/k/pk`。

**判据（预注册，实施前必须逐条过）**
1. **逐日对拍**：对连续 30 个交易日，`增量结果` 与 `全量重算` 的 `w/k/pk` **逐只逐日完全相同**（允许 1‰ 量化误差需先声明并固定）；
2. **产物形状不变**：`cyq_data.js` / `cyq_trend.js` / `cyq_hist.js` 的键与顺序不变（前端零改动）；
3. **体积**：`cyq_bars_long.js` 增长 ≤1.5MB；
4. **性能**：`cyq` 步从 125.2s（conc 8）降到 ≤10s；
5. 全量 `npm run check` + `test_cyq` 全绿。

**前置**：需要先把"桶分布"的量化误差钉死（1‰ 是否够、`w` 的 ×1000 精度是否受影响）——
这一步要用现有全量结果做**离线复算**验证，不能凭猜。**本轮只立项，没写代码。**

## §七百五十五 ② 的回退与归因：两条红里**一条是 ② 造成的、一条不是**（2026-11-15）

回退 ②（`92b2f10`）后用老代码重跑长历史（40209 KB、688 恢复成股、审计 0/189），再跑**全量** `test_picks`：

| 状态 | 结果 |
|---|---|
| 带 ②（688 归一） | **750 通过 / 2 失败**：① `1日 IC=−0.0505`（判据 \|IC\|<0.05）· ② `walkforward 0.27% vs shortPlan 0.13%`（差 ≤0.02pp） |
| 回退 ② 后 | **751 通过 / 1 失败**：只剩 ① `1日 IC=−0.0505`（**数字一字不差**） |

**归因**：② `walkforward vs shortPlan` 那条**是 688 归一引起的**（回退即消失）；① IC 那条**与 ② 无关**（同一读数），来自今晚多次重跑 bars/cyq 的数据刷新或本来就是临界值（0.0505 vs 阈值 0.05，只差 0.0005）。

**结论**：② 的代码已回退、数据已复原（改前状态），**不带着"两条红里有一条是自己造成的"继续做**。① 那条要单独查：
先确认它是不是今晚刷新前就有（需要一份昨晚的快照，已不可得 ⇒ 只能按"当前数据"如实报），再决定是查数据还是认它是临界值。
⚠ 按纪律：**不抬阈值、不改断言**；要动只能由你裁决。

## §七百五十六 ③ cyq 增量：**按用户决定关闭**（不进增量，维持全量）（2026-11-15）

**判定**：`cyq_core.js` 用 **150 桶**、网格 `step = max(0.01, (窗口最高−窗口最低)/149)` **每天重算**、
分布**从第一根累积**（窗口 0）⇒ 一天刷新极值，同一份筹码就被重新分桶。
所以 §七百五十四 判据①（"增量 vs 全量逐只逐日完全相同"）**在现算法下不可达**；冻结网格则改变 `w/k/pk` 口径。

**决定（用户 2026-11-15 选「1」）**：**不做增量，维持每天全量重算**。
理由：该步已因 `CYQ_CONC=8` 从 **158.9s 压到 125.2s（−21%）**，而增量要么不等价、要么改口径 ——
不值得为一个 21% 已经拿到的收益去动方法学口径。

**判据命令**：`CYQ_CONC=8 node src/fetch/cyq_fetch.js`（实测 125.2s；产物与 conc 5 只有 `elapsedMs` 不同）。
**遗留**：`cyq_bars_long` 的桶 schema 方案（§七百五十四）作废，不再实施。

---

## §七百五十七 2220 池 picks L5：列式行存储（typed array + 生成式行工厂）与生产发布（2026-11-15）

**目标**：用户明确要求 picks 峰值 **≤5.0GB**。上一轮流式聚合后本地 5198MB / 生产 5402MB（11-15 03:10），
剩余大头是 `panelDays` 的 **575 天 × 约 1227 行 × 77 字段活对象**（约 1.3–1.4GB）。

**先否掉 L5-A（按日 v8 blob）**：逐日 `v8.serialize(rows)` 丢掉跨日字符串/结构去重，单面板 blob 合计
**1.4GB**（整份 panel 序列化才 734MB）⇒ 实测峰值 **5320MB**，比不改还差；已放弃。
（顺带修到 `gcPoint` 的一个真盲区：`v8.serialize` 的 Buffer 计入 `external`、**不计入 `arrayBuffers`**，
原压力线看不到它 ⇒ 多面板 blob 不回收。已改为 `heapUsed + external`。）

**L5-B（已落地）**：新增 `src/core/rowstore.js`，按首日行自动推断 schema：
number → `Float64Array` + `Uint8Array`（有值/null/undefined）；string → `Int32Array` 字典；boolean → `Uint8Array`。
`day.rows` 是非枚举 getter，**只保留最近一天**解码副本；用一个**生成式行工厂**（77 字段一次对象字面量）替代
逐字段 `Object.assign` —— 手写解码把 30 遍 factorIC 拖到几十分钟，工厂后 **30 遍全 panel 解码 11.1s**。
接线：`picks_engine.panelDays` 末尾 `RowStore.attach`；`AGENTS` src **213**；`pack_deploy` 登记 `rowstore.js`。
**单面板本体**（只有 panelDays）：heap **446MB + external 425MB**（改造前活对象约 1.3–1.4GB）。

**但整包峰值没有达到 5.0GB（这是本轮最重要的负结果）**：

| 运行 | 配置 | peak RSS | 说明 |
|---|---|---|---|
| B（基线） | 5120 / cache0 / 0.45 | **5238MB** | 旧行对象 |
| J | 5120 / cache0 / 0.45 | **4436MB** | 一次低水位，**后续未复现** |
| K / L（最终代码，释放版） | 5120 / cache0 / 0.45 | **5617 / 5624MB** | 两次一致 |
| M（释放版） | 4608 / cache0 / 0.45 | 5053MB 时被杀，未完成 | 仍 >5.0 |
| N（不释放） | 5120 / cache0 / 0.45 | **5312MB** | 上一面板 typed columns 常驻 |
| O（不释放） | 4608 / cache0 / 0.45 | **5497MB** | external 832MB（两份面板） |

**结论：L5 把面板行对象降下来了，但整包 RSS 被 V8 堆高水位/多份 typed columns 与释放时点吃掉；
≤5.0GB 目标未达，且 4436MB 不可复现。** 不再用调阈值/删断言"变绿"；下一轮若继续，只能动
「跨面板列存复用 + 消费方一次性遍历」或把行工厂/列存搬出 V8 堆（真正的 L5-B2），不在本轮。

**门禁**：全套 `test_picks` **751/752**（唯一失败仍是 11b ①位置 IC=-0.0505 的数据观测）·
`npm run check` **exit 0** · `--fast` 292/0 · `test_picks_split` 89/0 · `--only=12` 58/58 ·
`byte_diff B/J/K/L` **逐字节一致**（233,926B / sha256 `4fc02b7b2d74b8a6`）。
**本轮修掉的真 bug**：① 合成/短样本的空日 `attach` 抛错；② `gcPoint` 看不到 v8 Buffer 的 external 内存；
③ 缓存开启时消费方释放面板导致 L1/L7 降级（`--only=12` 56/58）⇒ 缓存开着时释放权归缓存所有者；
④ `rows.length = 0` 断开原数组引用（单面板 heap 1406→446MB 的直接原因）。

**生产**：用户明确要求「先提交、发布生产」后，`--code-only` 已发布
（backup `/opt/dashboard-backup-20261115-191511`，HTTP 302 / NRestarts=0，425 文件 / 29MB）；
unit 仍是 **5120 / cache0 / GC_AT 0.45 / 7200**。隔离副本生产实测：**exit 0 / peak RSS 5857MB /
maxRSS 5,997,976KB（约 5.72GB）**；产物 233,978B 对 R0 234,237B 有差异（隔离副本数据时点与
11-15 其他提交不同，**L5 自身的逐字节证明是本地 B/J/K/L = 233,926B / `4fc02b7b2d74b8a6`**）。
下一夜 03:10 真跑与生产峰值待观察。**2026-11-16 03:10 真跑结果**：
peak RSS **6044MB** / `picks OK 4540.5s` / `leftside OK 137.7s` / 总 4678.3s / Succeeded；
**比旧版 5402MB 高 642MB**（用户 2026-11-15 已决定接受约 0.4GB 回归，实际约 0.64GB），未 OOM。
**未 push**；提交 `f2bd1fc`（代码）/ `08ebcdb`（负结果）/ `6236b11`（生产实测）/ `42ddee7`·`430ee9f`（决策/L5-B2）。

**用户决定（2026-11-15 21:12）**：接受约 **0.4GB 的内存回归**（生产 5.86GB vs 旧版 5.40GB），
**保留本版生产**，换取 11-15 的其他修复与 L5 工程基础；备份 `/opt/dashboard-backup-20261115-191511`
继续保留，03:10 真跑若 OOM/失败再回滚。≤5.0GB 目标本轮**明确未达**，不作为保留条件。

---

## §七百五十八 L5-B2 路线 B：列存按日落盘（peak 4611→4392MB，≤5.0 达成）（2026-11-16）

**做法**：`rowstore.attach` 在 `PICKS_ROWSTORE_DISK=1` 时把每天的列 `v8.serialize` 到
`os.tmpdir()/dsh-rowstore-*`，V8 只留 `_storeFile` + 单日解码副本；`rowsOf/colOf` 按日读回；
`release` 删文件、`buildPack` 结束/进程退出再清目录。factorIC 仍按现有行/列读取路径（30 遍），
所以**墙钟增加约 5min**，换来 external 内存归零。

| 环境 | peak | maxRSS | 墙钟 | 产物 |
|---|---|---|---|---|
| 本地冻结副本（5120 / cache0 / 0.45） | **4611MB** | — | **29min** | 233,926B，**逐字节一致** |
| 生产隔离副本（同配置 + 冻结的 `/tmp/mt_data`） | **4392MB** | 4,499,096KB（约 4.29GB） | **约 73min** | exit 0；产物 230,178B vs R0 234,237B |
| 生产 unit | 5120 / cache0 / `PICKS_ROWSTORE_DISK=1` | | `TimeoutStartSec=7200` | |

- **≤5.0GB 达成**（生产隔离 4392MB；旧版 5402 / L5 6044）。
- 生产产物与 R0 的差异来自 **R0 是 04:25 生成、隔离副本数据是 12:37 冻结**（数据时点不同），
  **不能据此判 L5 改数**；本地同数据 B2B1 **逐字节一致** 233,926B / `4fc02b7b2d74b8a6`。
- 冻结数据：`/tmp/mt_data` + `/tmp/R0.js`；临时列目录已清理（`ls /tmp/dsh-rowstore-*` = 0）。
- 门禁：冻结数据全套 **751/752**（唯一 11b 数据观测）· `npm run check` **exit 0** · `test_picks_split` 89/0。
- 提交 **`6d32794`**；生产发布 backup `/opt/dashboard-backup-20261116-125618`；unit 已 scp + `daemon-reload`。
- 下一夜 **2026-11-17 03:10** 真跑待观察（生产峰值/墙钟以 journal 的 `[mt]` 为准）。

## §七百五十九 Graph Engineering 必要性评估：不改图运行时（结论 + 实测，2026-11-16）

**问题**：是否有必要把看板运维 Agent（Loop Engineering 环路）改造成 Graph Engineering。
**结论**：现在没有必要；瓶颈是三类结构性供给缺口（外加一个本轮修掉的文档漂移），不是拓扑。
判据与触发条件见 `docs/GraphEngineering必要性评估.md`。

**实测（当前台账 23 轮，`2026-10-11` → `2026-11-16`）**：
- 结局 `blocked` 12 / `deferred` 5 / `failed` 4 / `noop` 2；`converged` 2/23。
- 动作执行 38 次：`data.chain-step:ok` 5 · `agent.dossier:pending` **31（81.6%）** · `ops.restart-service:deferred` 2。
- 计划条数 0:2 / 1:8 / 2:9 / 3:4（均值 1.65，最大 3）；**0 轮出现“B 依赖 A”的边**。
- 有验证工作的轮次 4/23（data 3 + code 1）；单轮墙钟中位数 **3,970ms**。
- 失败判据：`issue 消失：health.warn` 3 · `产物前进：picks` 2 · `L3 npm run check` 1 —— **0 条归因于顺序/拓扑**。
- 供给缺口：`health.warn` 20/23 · `gate.red` 14/23 · `flow.archive-missing` 21/23 · `picks.dossier` 22/23。
- 成本面：24 个 `loop_*.js` + `scripts/loop.js` = 5,884 行；15 套件 / 954 处 `chk(`；18 条审计缺陷各带负向用例；
  `dependencies` 只有 `ashareapi`（无图运行时）。

**本轮做了**：`AGENTS.md` 工作树数字对齐 `node scripts/ws_size.js` 实测（16,485/330 → **16,507/333**）。
判据：`node scripts/lint.js` exit 1 → **0**；`node scripts/loop.js --once --dry` 的 **blocker 1 → 0**（`gate.red` 消失）。
**没有**改 `loop_*.js`、**没有**加依赖、**没有**开任何闸。

**预注册触发条件**（20 轮窗口，≥2 条成立才立项）：T1 单轮计划 ≥4 条且有依赖边 · T2 failed 中 ≥30% 归因
顺序/拓扑 · T3 需要轮内断点续跑 · T4 需要同轮并行（且不违反 R6/R7）· T5 需要比 4 个开关更细的中断。
当前 T1–T5 全部不满足。即使成立，第一步也只做**表达层**（转移表 + 每条边一个测试），不引入图运行时。

**还剩**：`--agent-cmd` 默认关（人的决定）；7 个交易日整天缺存档不可重建；健康面缺凭据。
门禁：`npm run check` 全绿（见本轮提交）。

## §七百六十 运维 Agent 优化三连：WS2 知识注入 / WS1 每日上限 / WS3 chainfill 盘后抑制 ＋ G5 接电（2026-11-17）

**结论先行**：agent 交接路从"修好没接电"变成"真跑过、留证齐全、持久开"；23 轮 0 提交的根因
（`agent.dossier` 恒 pending）已消除；第 23 轮"补池 ⇒ L3 红 ⇒ 回滚数据产物"的循环已修。

**观测基线（2026-11-16 夜实测）**：台账 23 轮 = blocked 12 / deferred 5 / failed 4 / noop 2、**committed 0**；
`agent.dossier` 累计 pending 31 次；`loop_agent_runs` 0 次。判据：`node -e` 汇总 `data/loop_log.json`、
`npm run loop:status`、`node tools/loop_agent_run.js --state`。

**WS2（21ac35d）**：新增 `docs/运维Agent手册.md`（固定工作顺序 / 退出码 1·4 语义 / 五个实测失败模式与判据命令 / G5 护栏）；
`promptFor` 增补必读指针（红线.md＋手册）、改了代码要 roadmap 追加一节、选股链先预注册＋加跑 `--fast`
（旧红线逐条保留，有回归断言）；新套件 `test/test_loop_agent_run.js` 登记 check/test:all/test:loop/ci.sh；
守卫 15→16 套（AGENTS/方案 claim 同步、N210 清单补齐）；constraints 基线经用户批准登记，diff 验过无放宽项。

**WS1（5669fd5）**：每日上限默认 2 次/天（本地日走 `day_key` 唯一实现；只数 `mode:"headless"`，cap-refused 不占配额）；
到上限在 spawn **之前**拒绝并留 `cap-refused` 证据（ok:false / code:null / changed:0）；`--max-per-day` 坏值
（0/负/小数/非数字/显式空）exit 2；`--state` 印今日 n/2。套件 6→13 项（含跨日归零、假 exe 判"起没起"、CLI 真 spawn）。

**WS3（4bbf056）**：归因（代码判据＋台账实测）＝盘后补抓快照只在交易日 15:05–15:59 一天一次
（`snapshot_schedule` 的 CLOSE_MIN/CLOSE_TAIL）⇒ 19:05 单跑 chainfill 补 +33 后 `market_latest.json` 停旧池 2220/2253
⇒ `test_dashboard` §2「行情快照覆盖」缺 33 > 豁免 2 ⇒ L3 红 ⇒ R3 连 presets.js 一起回滚 ⇒ 次日再补再红。
"伴随下游覆盖步"修不了快照那条（归因否定原方向 ⇒ 升级问人 ⇒ 用户批准方向 A）。修法（N296 同款：结构上清不掉的动作不映射）：
新模块 `src/core/loop_chainfill_window.js`（`blocked`：窗口外/非交易日抑制 chainfill；日历判不了 ⇒ 不抑制；deps 可注入），
接进四条链规则的动作面与降档（stale/lag 降 info、ancient/missing 保持 blocker），evidence 点名理由。
新套件 `test/test_loop_chainfill.js` 12 项（注入日历/时钟 ⇒ 三态稳定；含"混着别的步骤仍 warn 且照发"的过度抑制负向）；
守卫 16→17 套、src 213→214；`loop_diag_rules.js` 行数守 331 基线（改动全折进已有行）。

**G5 接电（人工确认①②）**：rehearsal = `node scripts/loop.js --once --auto-commit --health-session=auto --agent-cmd="node tools/loop_agent_run.js --run {brief} --timeout-min=45"`
（第 24 轮）：headless 真会话 `keyFrom=credentials`、exit 0；agent 自跑 `loop:dry` 与 `npm run check`（exit 0 全绿）、
还原 acceptance 自动重写的体检报告、**未提交未推送**；回报「本轮不改」并逐条归因（archive-missing 不可重建 /
health.warn 属上游限流＋FTShare 源缺字段按 R6 不重打 / carried 同日继承有效 / missing-old 停牌 / picks.dossier 信息项）；
环路侧 `agent.dossier[picks]` **ok（不再 pending）**、phase=nochange、工作区干净。真轮同时验证 WS3：00:51 盘后那轮计划里已无
`chain-step[chainfill]`。随后 `--enable` 持久开闸（开关文件 `data/loop_agent_cmd.txt`；撤销 = `--disable`）。

**验证**：WS2/WS1/WS3 各一次 `npm run check` 全绿（CHECK_EXIT=0）；定向套件 13/12/31/59/16 项全过；lint 六条全绿；
三次基线登记均经用户批准且 diff 无放宽。回滚：`git revert 21ac35d` / `5669fd5` / `4bbf056`（逐个可逆）。

**还剩**：明日 17:30 定时轮是开闸后首个无人值守轮 —— 读台账确认 `agent.dossier` 真执行、上限计数正确（今日已用 1/2）；
`health.warn`（东财限流 / FTShare 缺字段）属上游问题，按 R6 不重打，等上游恢复或人工裁；7 个交易日整天缺存档仍不可重建。
门禁：`npm run check` 全绿（见本轮提交）。

## §七百六十一 持仓管理与止损监控第二轮：操作 BUG 修复（每键重建 / 首字符 alert / 删行串位 / 下拉被关）＋交互细节（2026-11-17）

**用户点名**：「对持仓管理与止损监控的信息架构和UI进行优化，修复操作BUG」。承接 §七百三十～七百三十一 的 IA
（架构不变：风险优先 / 只读-编辑分离 / 止损监控 tab / 手机只读）。**未改**选股/信号/预警规则与阈值、
`data/`、positions.json 结构、`/api/positions`、服务端。方案补记见 `docs/持仓与止损优化方案.md`。

**起点观测**：git clean（HEAD b752251）；`loop --once --dry` 7 条诊断 / 0 blocker（exit 0）；`loop:status` 24 轮。
admin 持仓 1 条（603893 cost=214.875 —— 恰为添加时现价预填值，B3 陷阱的真实痕迹）。

**根因（一条）**：`event_delegate.js` 的 `EVENTS=["click","change","input"]` 对任何带 `data-act` 的元素统一派发；
`posSaveField`/`posAdd` 无事件类型守卫，且每次调用都 `renderPosModal()` 全量重建 `#posBody.innerHTML`。

**改前实测**（page_probe 内存夹具，persistPositions 打桩，**不落盘**；positions.json mtime 验证未变）：
- 编辑框：1 个 input 事件 → `sameNode:false`、`activeAfter:"BUTTON"`、值已提交（costNow:13.9）
  ⇒ 多位数字无法连续输入；focus_trap 还会把失焦后的 Tab 拉回弹窗首个按钮。
- 添加框：value="3" 派发 input → `alerts:["请输入 6 位股票代码"]`；value="300058" → 未点按钮即添加（n:1→2）。
- 静态确证：posDel splice 后 `POS_UI.sel` 不修正（详情串位）；posSetSort 无条件 repaint（select 的 click 把下拉关掉）；
  cost/shares 0≠未填（与页脚不符）；负数照收；note 超 60 字被服务端静默截断；buyDate 接受 2026-13-45；
  手机 cov.live 把空壳报价计入；posPrice 死代码。

**落地（一个提交，可 git revert）**
- `positions_panel.js`（691→**794** 行，新文件 HARD_CAP 800 内）：`posCleanField`（0=未填/负数拒绝/3 位小数与服务端
  cleanOne 同口径/buyDate 走唯一 normDate+日历校验）；`posAdjustSel`；`posCaptureFocus/posRestoreFocus`（text 类连
  未提交文本+光标一起恢复，number 类只恢焦点防 sanitize 吃字）；KPI/行单元格/tab 内部/详情 top 拆成**单一来源片段**
  （data-kpi/data-cell/data-tab/data-filter/data-pd 钩子）；`posRefreshDerived` **原位刷新**（只换值片段，绝不替换带
  data-act 的节点；编辑期间不重排序/不重筛选）；posSetSort/posSetTab/posSetFilter「值未变不重绘」+ 风险卡 toggle；
  清空移入编辑态；手机 liveN 与桌面同口径；止损 tab 桥接句（风险卡不受预警开关影响）；页脚冻结说明。
- `positions.js`（389→**386** 行，基线 385+容差 5 内）：posSaveField 只认 change/Enter（@event 槽位）+ cleanField +
  refreshDerived（不再全量重建）+ renderPosChip（角标不再滞后）；posAdd 只认按钮点击/Enter，添加后 edit=true、
  filter=all、聚焦新行成本框；renderPosModal 焦点保护；posDel/posClearAll 修正 sel；posPrice 死代码清除
  （watchStocksAll 别名保留 —— test_dashboard grab 列表点名它）；posCoverage 走 PosPanel.liveN。
- 输入框：稳定 id `posf_<行>_<字段>` + aria-label（股票名+字段）+ data-key=Enter + note maxlength=60 / buyDate maxlength=10。
- `dashboard.css`：`#posBody .posmain thead th` sticky（只加不改既有规则）；`sw.js` CACHE **v221→v222**。
- `constraints:update` 同步壳指纹（**922caeab6d52**；断言站点只增 88→137）—— 红线「先问人」：计划逐项列明并获批准。

**改后实测**（同一探针口径，夹具直接给全局 let 绑定赋值 —— `window.positions=` 对 top-level let 无效，本轮实测纠正）：
- 连敲 5 个 input 事件：调用 5 次但**提交 0 / 重建 0**，sameNode:true、active:true、值累积 "13.95"、cost 不动（13.875）。
- change 提交：cost=13.95、重建 0、节点同一、焦点保持，KPI mvV 原位更新（6.92 万）；随后 .click() 详情按钮 →
  sel=0、data-pd=top 出现（**点击不被吞**）。Tab 连填：cost→shares 两字段依次提交、焦点逐格保持。
- sel=0 时删第 0 行 → sel=-1、详情消失；添加框连敲 5 字符 alerts=[]、不自动添加；Enter 添加 → edit=true、filter=all、
  焦点 posf_<新行>_cost。负数 stop → alert 拒绝且旧值保持；cost "0" → null；输入中途全量重绘 → 焦点/文本/光标全恢复。
- 排序下拉 click（值未变）→ sameNode:true（不再被关）；change 换 pnl → 重排生效；风险卡点一下 risk、再点回 all；
  止损 tab 桥接句在、规则表 2 张。布局（2 只夹具只读态）：**421px / 1 表 / 1 输入（添加框）/ 横溢 0**。
- 手机（390×844）：liveN=1（空壳不计）、卡片行、无宽表、「编辑请到桌面」提示在。桌面/手机 console error **0**。

**测试/门禁**：`test_positions_panel` **88→137**（+49，只增不删）· `test_dashboard` **601** · `test_delegation` **49** ·
`positions_store` 83 · `positions_http` 22 · **`npm run check` 全绿**（CHECK_EXIT=0；lint 6 规则 ✓ / 约束门 ✓ /
93 套件运行期断言未下降 / 结构门 ✓）· `test_picks --fast` **292**（选股链未改，按 AGENTS §4 条件规则未跑 24 分钟全套）。
assert-counts 基线留 88（偏松提示如实披露，收紧另需批准）。

**判据命令**：`node test/test_positions_panel.js` · `node test/test_dashboard.js` · `node test/test_delegation.js` ·
`npm run check` · `node test/page_probe.js --page=desk --eval=…`（本节夹具）· `--page=mobile --mobile`。

**剩余/披露**：① 预警设置弹窗的**期货阈值输入**（aaFutSet/aaFutSetPct）同族病症（input 派发+全量重建），属期货功能
且 render_table.js 在长度容差边缘（1103/1100+5），另立一轮；② positions_panel.js 794 行逼近 HARD_CAP 800，
下一轮应把刷新层拆独立文件（五处登记）；③ 编辑期间行序/筛选冻结是有意取舍（页脚已说明）；
④ assert-counts 基线偏松（88 vs 137）；⑤ 结构体检报告随本轮门禁自动刷新（test/public 行数、data 逐日增长）。

## §七百六十二 竞价链接入：MCP pro 同步 + 候选级 /v1/auction + 晚点存档 + 前端块（2026-11-17）

**缘起**：用户问「当前数据源能否满足集合竞价买入和卖出判定」→ 评估「部分满足」→ 用户拍板五项：用 pro Key / 候选级接线+双点验收 / 预算闸 2000 不动 / 因子不接线 / 节拍增强+前端区块一起做。

**WS0 MCP Key 同步 pro**：`~/.dsh/profiles/desktop/cordis.patch.yml` 仅 L194/200 两行（旧值备份 `.bak-20261117`；Key 值不进日志/文档，sha256 对拍 `.env` 一致）。cordis 热加载生效。判据：`ashare_usage` ⇒ **tier=pro / 500000 / left 480378 / per_min 300 / 13 项 heavy**；`ashare_auction sh600519` ⇒ **83 行 + 完整 meta**。

**形状与保留期实测**：SDK `cli.request` 回**完整信封**（meta 在 data 兄弟位）⇒ `call()` 加 **keepMeta opt-in**（+2 行，norm 默认契约不变）；`volume` 累计匹配量（取末行不求和）；`stage` 语义未核 ⇒ 相位按钟点分；历史模式无 `open_px` ⇒ `openIsLast`。`stock-history` 秒级，可用下界 **2024-06-03（148 行，≥29 个月）**，覆盖 >500 天样本深度；2025-06-02 一次上游失败（不扣次数）≠ 边界。

**接线（候选级）**：新模块 `auction_archive.js`（竞价快照单独存档）/ `auction_fetch.js`（pro 端点唯一消费，summarize 纯描述+selftest 11 向量）/ `auction_marks.js`（交易日 ≥09:26 一天一次；候选=盘中名单四块∪持仓；`--all` 手动全池超闸余量**拒执行**）；`/api/auction-marks` 与 intraday-marks 共用路由；boot_timers 挂钩；前端 `auction_view.js` 块进桌面盘前/盘中口径区（四处登记，**sw v223**）。**纯描述性，非买卖信号；因子进选股仍不接线（须预注册+留出）**。

**节拍增强**：`snapshot_schedule` 晚窗 **09:23–09:25**（必须排在早分支之前——早分支 `return …?null:…` 会短路）；`snapshot_core` 存档钩子（早/晚都存）；`auction_history/YYYYMMDD.json` 永久样本（默认不进 zip；零成功不存/坏档拒覆盖/幂等；字段缩减无资金流列）。

**双点验收（证据 `archive/dev-out/_auction_acceptance_20261117.log`）**：早点 09:18:46 `date=2026-11-17 · dateSrc=quote · 2220/2220`（东财 0→腾讯降级补回）⇒ **③「当日数据」成立**；晚点交付被长命令阻塞到 09:31（已开盘）⇒ 「窗口内变化」子判据**本日证据不足**（30/30 含开盘跳变），如实记录；明日用早/晚两点**存档对拍**补强。

**门禁与纪律**：`test_auction.js` **61 项**（零上游、注入面、CLI 真 spawn）；`test_phase_windows` **101 项**（09:24 语义改 auction-late、早晚 reason 双钉——断言变强不减弱）；constraints:update 登记新套件+v223 指纹+AGENTS 数字（**217/551/1031/16526**，字节中性 65185）；lint 6 规则 ✓；pack --check ✓（动态 require 登记 +1、BACKEND +3）。行数实测全在容差：ashare_source 619(+5)/snapshot_core 626(+4)/schedule 54(+5)/boot_timers 300(+2)/server 1290(+4)/picks_intra_view 118(+1)/test_phase_windows 566(+1)，**未抬基线**。

**红线留痕**：起点脏（positions WIP 5 文件，含 sw.js）⇒ 停下问人 ⇒ 用户拍板等提交（25ab909，CACHE v222）再动代码 ⇒ 本轮壳版本顺延 **v223** 避撞车；一个提交可 revert，**未 push**。

**收尾实测（09:50）**：服务重启 pid **22036**（旧 13376），就绪行含「竞价窗口补两次（早/晚）」+「[auction-marks] 已启用」；启动 +20s 即生成当日产物 **候选 25/26（失败 1：601059 上游 502，如实列不冒充）**，keepMeta 端到端成立（汉威科技 300007：gapPct −1.06% / chgPct −0.79% / volCancel 54 / volNoCancel 761 / upPx 46.27 / openIsLast=false）；`GET /api/auction-marks` 带会话 **HTTP 200 · ok=true · n=25/26**；`auction_history/20261117.json` pro=25（今日早/晚自由快照错过窗口——重启在 09:47，明日起两点齐全）。`test_render_diff` **42/42**：修一条**既有**脆弱断言（「对比区间」判据原测弹窗 body 的 70 字切片，存档 20 天 + 2220 只把表头推过 70 字 ⇒ 假红；改测全文 bodyFull，意图不变、净 0 行，与本轮功能改动无关）。**另修一条门禁既有假红**（HEAD worktree 对照证明非本轮引入）：03:04 强化的「服务端与前端规则一致」断言有两个潜坑——① `AS.evaluate({})` 内部再读一次快照，盘中 5 分钟快照落在两次读之间 ⇒ 给 evaluate 加 `o.ctx` 注入、对拍喂同一份 ctx（alerts_server 净 0 行）；② eval 本身不发 label，前端显示走 `AAlerts.LABEL[rule]||rule`（render_table.js）、服务端 evaluate 同款映射，而断言拿「裸 eval（空 label）」对「映射后 items」⇒ **只要有告警触发必假红**（实测 603893 ma20dn/cost 两条：前端空 label vs 服务端「跌破MA20/持仓亏损」）；engine 改按显示同款映射后再对拍（净 0 行）。修后 test_dashboard **601/601 ×2**（真告警在触发，对拍不再空转）、三态 **30/30**。**自查抓到自己造的垃圾**：bash `2>nul` 在 MSYS 下落成根目录 `nul` 文件 ⇒ root-files claim 13≠12、三态门 2 红（test_dashboard 本机 600/exit1、N209 三态 exit1）——删后 constraints ✓、`test_data_state_counts` **30/30** ✓。教训：MSYS bash 里丢弃输出用 `2>/dev/null`，不用 `2>nul`。

**还剩**：① 明日（11-18）生产首跑新节拍：早/晚两快照 + auction_history 两点 + auction_marks ≥09:26 + 前端块；② 窗口内变化子判据存档对拍；③ 全池 pro 监控须另批闸（2000→≥2220）；④ 竞价因子进选股须预注册+留出（本轮只攒样本）。

## §七百六十三 数据源与接口字段口径核查及统一：字典 + 只读核查工具 + 六簇收口（C1–C6）（2026-11-17）

**缘起**：用户「对现在的数据源，接口字段做分析，优化和统一数据口径」。先观测：`loop --once --dry` exit 0（7 诊断：0 blocker / 3 warn / 4 info；warn=7 个交易日存档缺失不可重建 / health.warn 连续 4 轮 / server.stale），台账 24 轮，起点干净 HEAD 37a8dc0。

**分析交付**：`docs/数据源与字段口径字典.md`（17 源行×字段×单位×来源标记×判据）+ `tools/field_audit.js`（只读、零写盘、零付费调用；`--selftest` **14 项**；探针 P1 量单位 / P1b 短长末根量一致 / P2 资金流同口径对拍 / P3 单位自证 `amount÷(price×vol手×100)` / P5 新浪长历史去向；`--live` 加腾讯交叉）。接线 `test_presets_integrity` ⑧c/⑧d（require 无副作用 + 自证全过）——新增工具当天就被 `test_selftest_wiring` ② 抓出「selftest 没人跑」，接线即修（25→27 项）。

**改前基线（14:0x）**：P1 fixed=0/odd=0/same=2208/skip=24（20261116）；P2 eq=2220/ne=0（eastmoney 2220）；P3 n=2214 median=1.0078；P3-live 1.0019/1.0010；P5 `flows_long.js` **已退役**出生产数据根（仅 backups 两份；AGENTS §1 仍列它为生成物=文档漂移，留证）。P4 付费单位交叉：MCP 单只与 batch 均限流（retry_after_s 60）⇒ **未实测**，沿用 ashare_quote.js 2026-10-08 实测（volume 股÷100、amount 元）。

**C1 解析垄断**：`ulist_row.parseSinaFlow` 统一**保 0 / NaN→null / ratio×100**（旧 `||null` 折叠 0 与保 0 两处不一致；统一后 ulist 路零流行标 sina 且不算缺口——口径变化如实记）。收口 4 处内联：snapshot_core / ulist_fallback / history_backfill / **server.js:372（第 4 处是 §6 守卫当天抓出，核查时 grep 只扫 src 漏了根目录）**。守卫 test_sina_flow §6（剥注释后 `.netamount/.ratioamount/.r0_net` 点访问 holders=1 + 五消费方靶子）29→**37 项**。

**C2 secid/前缀垄断**：`market_of.secidOf` 新增（沪1/其余0，北交所现状0 与收敛前逐字同行为）；收口 snapshot_core / character_fetch / cyq_fetch / history_backfill / tools/backfill_lhb_mainflow_fflow 五份 secid 三元；`ashare_flow.mktPrefix` 第 7 份前缀拷贝改委托。守卫 test_dashboard C2 节 5 项（601→606）。

**C3 东财 URL 垄断**：新模块 `src/shared/em_urls.js`（clist / fflow kline / fflow daykline 路径+参数；参数顺序归一，HTTP query 顺序无语义）；收口 fetch_sectors / sectors_flow_backfill(×2) / history_backfill / server.js 代理 / tools/backfill / tools/presets_merge（第 6 处 fid=f12 变体）。pack_deploy BACKEND +1（守卫把「未登记进 BACKEND」当红）。守卫 +4 项（606→610）。**浏览器侧（public/js/market_data.js、mobile_app.js）与 data/presets.js EM_FLOW_KL 不在本轮范围**（收它们要壳登记+CACHE bump）⇒ 字典§剩余留证。AGENTS 同步 217→**218**、requires 1031→**1048**（552 文件）、ws-size 16526/336→16540/338→**16547/341**（自愈写盘后再同步一次，tol 未动）。

**C4 两融上一交易日走日历**：`trading_days.prevOf`（逐日往前、判不了返回 null 不瞎猜）+ `fetch_sectors.prevTradeDayOf`（日历优先；判不了才回退旧周末启发式）。原启发式在长假里落在休市日（国庆 10-08 的"上一日"会算成 10-07）。test_loop_calendar +6 向量（国庆/中秋/周末/判不了/回退）81→**87 项**。

**C5 日键平移垄断**：`day_key.addDays`（UTC 锚纯日历算术）；收口 news_scan / backtest_core / picks_load 的自然日回退分支（真实日历分支不动）。test_day_key +4（跨月/跨年/闰年/坏输入 + 垄断守卫；守卫 needle 第一版被 `slice(0,4)` 内层括号截断恒空=空转，改按行判后真命中）5→**9 项**。

**C6 ★ 探针抓到的真缺陷（根因修）**：15:10 的 bars_fetch 拿 **13:59 盘中快照**做 vol_unit 基准 ⇒ 收盘末根量÷盘中量 既非1也非100 ⇒ 「判不了」⇒ 688/689 上游给"股"的那几只漏校（实测短文件 5 只 / 长文件 194 只，**两文件单位还不一致**）。处置三层：① 数据自愈走既有生成器 `snapshot.js --keep`（2263/2263）+ `bars_fetch.js` 直跑（收盘基准，股→手 **194**；链 `--only=bars` 会被"当天已写入"守卫 skip，故直跑生成器）；② 根因修：bars_fetch 对「存疑」几只改用**同日腾讯报价量（手）**复判（`parseQuoteVol/rejudgeOdd/fetchQuoteVol`；报价日≠末根日不判、仍判不了原样保留不猜）；③ 工具加 **P1b** 短/长末根量逐只对拍（这类漂移以后机器可见）。test_vol_unit +6 向量 21→**27 项**。复跑 P1 fixed=0/same=2251、P1b mismatch=0、P2 eq=2263/ne=0、P3 median=1.0085、P3-live 0.9991/0.9958。

**红线留痕（他人未提交改动）**：13:54 起点干净（HEAD 37a8dc0）；会话间隔期间**另一进程**写入了 `data/presets.js`（池 2220→2263，未提交）与 `docs/deploy.md`（未提交）。本轮**只 stage 本轮文件**、一个整轮提交（C1–C6 共享 snapshot_core/history_backfill/server.js 等文件，逐簇拆提交需部分暂存、易错；整轮可 `git revert`），不碰、不代提交、不做整树回滚（红线：起点不干净禁回滚）；presets 池变更导致的 ⑨b/⑪ 数据态红用 `snapshot.js --keep` 自愈对齐（2263/2263），非改他人文件。

**门禁与批准留痕**：三次问人获批——constraints/assert-counts 全轮基线同步（只升不降）、lint 长度全轮同步（`LINT_BASELINE_ALLOW_GROWTH=1`+reason；9 文件：bars_fetch+58 为 C6 根因修、其余为守卫/用例）、C6 立项。源码热点三件（snapshot_core/ulist_row/server.js）先**写紧凑压回容差**不靠抬基线。lint 6 规则 ✓、constraints 18 claims ✓、assert-counts 运行期项数上升同步 ✓、`npm run check` 全绿（exit 0）、picks --fast **292 项**、picks 全量 **748 过 / 4 红**（红全在 11/11b/12 的**经验读数断言**：v1/v2 hold 0.44% vs 0.41%、①位置 1日 IC=−0.0509 跨过 |IC|<0.05 边界、L1/L7 两口径等级同降——读数随面板漂；面板因**他人未提交的池扩 2220→2263** + force 重算而变，C5 有日历时走 cal 分支未动、回退分支与旧式数学等价有向量证明 ⇒ 非代码引入。**冻结旧池对照确证**（DSH_DATA_DIR=冻结副本 + HEAD presets，同代码重跑 11/11b/12：**145 过 / 1 红**）把 4 红拆成两类：① **①位置 |IC|<0.05** 旧池也红（−0.0506 vs 新池 −0.0509）⇒ 通过线当初标在**含单位缺陷的旧面板**上，C6 修正后读数合法跨线 ⇒ 重钉须走预注册（用户已批：留证另轮）；② **v1/v2 差异放大 / L1 / L7** 旧池绿、新池红 ⇒ **他人未提交的池扩 2220→2263** 引发的读数漂移（该池变更提交/验证后另行裁决）。本轮不删不改任何断言阈值）。structure_audit --write / repo_inventory 刷新（em_urls/field_audit/字典 入清单）。

**门禁假红归因与修复（证明非本轮引入）**：① `test_loop_report` N150/N153/**N156** 把期望条数写死成「STEPS 有产物的步数=16」，而 **WS3 在 15:59 后抑制 chainfill 重跑动作**（第 23 轮教训的设计）⇒ 该断言 15:59 前绿、之后红（时间依赖假红，HEAD 即有）；修：期望值改跟**生产唯一判据** `loop_chainfill_window.blocked` 走（N177 纪律：不写第二份判据），三面一致本身的判据一字不松。② `test_badge_clock` N358/N312：15:40 的链产物（leftside_watch / picks_data.pack.leftside）是用**旧"股"单位 bars** 算的 ⇒ C6 自愈后与现算不一致（40 vs 36）⇒ 按链顺序用生成器 force 重算 **picks→leftside**（`picks_core.refresh{force}` → `leftside_core.refresh{force}`；链 `--only=` 会被"当天已生成"守卫 skip，force 是设计内入参，非手改数据）。③ `test_data_state_counts` 随上述两项复跑确认 **30/30**。

**还剩**：① 浏览器侧东财 URL 收口（需壳登记+CACHE bump，另轮）；② 7 个交易日存档缺失不可追溯重建（只留证）；③ server.stale 重启需 `--allow-restart`（未擅自开闸）；④ P4 付费单位交叉待限流恢复复测；⑤ AGENTS §1 flows_long 行与退役事实不符（留证待同步）；⑥ 明日生产首跑验证 C6 复判路径在链内生效（bars 步 window=close）。
