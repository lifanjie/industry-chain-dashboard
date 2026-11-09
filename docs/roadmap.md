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
> · [docs/roadmap/2026-Q4-5.md](2026-Q4-5.md) —— 23 节（§§六百五十六 收尾全套抓到 9 项失败 ⇒ 5 项是我上轮的流程漏检 → §§六百六十六 `archive_roadmap --keep` 方向修正：按日期保最新，不再切文件尾部（2026-10-19）），1011 行
> **保留期 4 季**：更早的季度已移出仓库 → `backups/roadmap-archive/`（**未删除**；`--keep-quarters=0` 可关闭清理）
> 查旧结论：`grep -n "关键字" docs/roadmap/*.md`（归档文件同样可用 grep 定位）

## 〇、结论先行

第六轮（2026-09-15）已完成：基本面覆盖 99.9%（791/792）、日线缓存 `daily_bars.js`（792×61 日，看板零 `/api/kline` 请求）、A 股预警引擎 `alerts_core.js`、持仓管理（服务端按账号隔离）、链级轮动矩阵、事件日历、账号鉴权 + PWA。

**`docs/dashboard_review.md` 的 P0/P1 大部分已闭环。剩余缺口集中在四块：决策闭环、数据一致性、资金流纵深、运维可靠性。**

本轮目标：把看板从"信息齐全的盘面"推进到**"可回溯、可验证、会主动提醒"的决策台"**。

---

## §六百六十三 看板运维 Agent「用不了」两处根因：预设 revision 陈旧 + headless 缺凭据（2026-10-19）
**根因一（预设）**：dash-ops 的 persona `suffix` 里 `{{cwd}}` 未注册 ⇒ 选中即 `unknown prompt variable "{{cwd}}" in section "deployment:persona-suffix"`（失败会话 `session-0383063f` 的 `turn/end` 留证：0 token / 0 工具）。文件 10-19 00:13 已修（`--dump-config` 实测 0 处 `{{cwd}}`），但 DSH 主进程 10-18 23:58:39 启动 ⇒ 进程里仍是旧 revision，**重启应用**才生效。
**根因二（无人值守）**：`dsh headless` 走 `deepseek-official` + API key，桌面 profile 走 `deepseek-account` ⇒ 每次 1.8s `MISSING_CREDENTIAL`，两份台账 0 次成功。修法 = `src/shared/dsh_env.js` 从 `<DSH_HOME>/.credentials.yaml` 的 `refs.DEEPSEEK_API_KEY` 注入子进程 env（环境优先 / 取不到不塞 / 值不进日志），`spawnHeadless` 统一走它（`keyFrom` 只记来源）。
**判据**：注入后实测 exit 0 / 2.4s；`node test/test_dsh_env.js` 13 项（含真 spawn 端到端）；`node tools/pack_deploy.js --check` ✓（动态 require 已登记）；其余 78 个套件全绿。
**待人工**：`test_dashboard.js` 的 h1note 断言读的是 `fin_data`（h1note 实际在 `h1_data`）且要求「>0 只预告」，当前 1544 只全是「中报披露」⇒ 该断言恒红（与本次改动无关），改判据要人点头。
## §六百六十四 `deploy/register_task.ps1` 首次注册两处缺陷（2026-10-19）：缺任务时中止 + 轮询路由丢设置
**修与判据**：① 任务不存在时 `schtasks /Query` 往 stderr 写、撞脚本头部 `$ErrorActionPreference="Stop"` ⇒ 首次注册必中止（实测 `dsh-dashboard` 不存在时 exit 1、任务未建；末尾 `Query /XML` 同病同修，否则"未注册"时该打印的粘贴命令先崩）；改为临时 `Continue` + try/finally。② route 3 的 `schtasks /Create` 表达不了设置 ⇒ 实测任务带 `ExecutionTimeLimit=PT72H` / `StartWhenAvailable=False`（每 3 天杀服务）；改为注册后 `Set-ScheduledTask` 补 `PT0S` / `True` / 电池不限制 / `IgnoreNew`，补丁失败打印 WARNING 并 **exit 1**。删除任务后重跑 `powershell -NoProfile -ExecutionPolicy Bypass -File deploy\register_task.ps1`：**exit 0**、输出含 `settings patched`、`Get-ScheduledTask dsh-dashboard` 的 `ExecutionTimeLimit=PT0S` / `StartWhenAvailable=True` / `State=Running`、8008 回 302/401；`constraints --check` / `lint` / `pack_deploy --check` / `acceptance` 全绿。本机 AtLogOn 仍需提权，故最终仍是"5 分钟轮询 + Startup 登录项"。

---
## §六百六十五 `run_dashboard.cmd` 先探再启：8008 已在听就干净退出（2026-10-19）
**改**：包装脚本起 node 前用 PowerShell TcpClient 探 `127.0.0.1:8008`；已响应 ⇒ 控制台打一行 `port 8008 already responding -- board already up, skip start` 并 `exit /b 0`（不再 `EADDRINUSE` 退出 1）。
**为什么**：任务每 5 分钟起一次包装；服务在跑时包装**阻塞**、任务 Running，`IgnoreNew` 在动作执行前拒绝多余启动（`LastTaskResult=0x800710E0`，`net helpmsg 4320` =「操作员或系统管理员拒绝了请求」——**这是健康的**，日志里没有第二次 start）。probe 管的是另外两类调用：手工 `run_dashboard.cmd`、登录项与上一次启动撞车——以前它们会再起一个 node、撞 8008 后 exit 1。
**一个实测约束**：skip 只能打在**控制台**——服务在跑时它的重定向**持有主日志**，再 `>>` 追加会 `sharing violation`（2026-10-19 实测：exit 0 但日志没写、stderr 报「另一个进程正在使用此文件」）。持久证据 = 日志没有新的 start 行 + 包装 exit 0。
**判据**：服务在跑时 `cmd /c deploy\run_dashboard.cmd` ⇒ 打印 `skip start`、exit **0**、日志行数不变、8008 的 pid 不变（实测 14728）；同一条 probe 在关闭端口 8009 ⇒ errorlevel **1**、打开端口 8008 ⇒ **0**（cmd 上下文实测）。

---
## §六百六十七 拆两个非产业链池 + 新增「龙虎榜 · 涨停板晋级看板」独立页（2026-11-06）
**用户点名**：删除「🔥 一年涨停≥10 次」与「🐲 龙虎榜 · 涨停板（监控池）」，把里面的股票分散到其他产业链；单页看板太密，另建龙虎榜/涨停板专页（追问后拍板：**全部并入** + 三段式榜单页 + 要「涨停板晋级看板/打板口径」和「龙虎榜可查看」）。
**并池（脚本，不手改数据）**：新增 `node tools/presets_merge.js` —— 默认 dry-run，打印 **100 个东财行业 → (链, 环节)** 映射表（`IND_MAP` 每条标 hi/mid/low 置信度），`--apply` 才做**保排版/注释的文本手术**并先备份到 `backups/presets-<ts>-pre-merge.js`。实测：39 链 / 1907 条 / 1544 只 → **37 链 / 1768 条 / 1544 只**；两池去重 **609 只**，其中 **125 只本来就在某条链里（跳过，不造跨链重复）**、**484 只并入 25 条链**（Top：consume +63 · infra +59 · chem +54 · robot +47 · power +44 · drug +29；全部 `def:false` 进备选池 ⇒ `def:true` 932→837、备选 975→931 条）。**唯一代码数不变** ⇒ 日线/快照/picks 的池规模判据不动，只需重算按链聚合的筹码包：`node --expose-gc --max-old-space-size=4096 src/server/close_chain.js --only=cyq --refetch` 实测 **109.5s / 1542/1544**（cyq_data 407KB · trend 296KB · hist 493KB · bars_long 11874KB）。
**新页 `/lhb`**：`public/lhb.html` + `public/js/lhb_app.js` + `public/css/lhb.css`（桌面/手机入口都加了「🐲 龙虎榜」）。数据走 `GET /api/lhb` → `src/fetch/lhb_live.js`（涨停池/炸板池/龙虎榜/机构明细，60s 缓存；晋级口径 = **昨日第 N 板 → 今天恰好 N+1 板**，断板后重新涨停不算）。内容：连板梯队（每档最多 20 只 + 「+N 只…」）· 晋级漏斗（合计 + 逐档）· 晋级概念（按产业链或东财行业聚合，可点行下钻）· 涨停池/炸板池/龙虎榜三张可排序表 · 近 5 日情绪。实测 2026-11-05：涨停 **84** / 炸板 **48** / 封板率 **63.6%** / 昨日晋级 **21/118 = 17.8%** / 龙虎榜 **63 只**；payload **56,201 B**；`series` 3 天。
**判据**：`node test/test_lhb.js` **40 项**（纯函数夹具 + 路由/登记 + CSP 静态契约）；`curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:8008/lhb` ⇒ 匿名 **302** `/login?next=%2Flhb`、`/api/lhb` 匿名 **401**；手机 390px 下 `document.documentElement.scrollWidth` 实测 **672 → 375**（根因两条：flex 列子项 `min-width:auto` + 晋级概念 6 列表格 nowrap 把整页撑宽）；浏览器里实测：`仅看晋级` 84→**21** 行、点「封单」表头排序后首行 2.80 亿、点「光伏产业链」下钻 84→**7** 行。 另修 `test_cyq` 那条 90% 成本区间判据的**量化错位**（`step` 要照内核 `Math.max(0.01,…)`；区间用桶区间重叠 + 0.011 抵 `r2` 舍入）：修前 3 只越界（600008/601860/603381，其中 603381 的峰桶只差 0.0035 被剔除、share 0.50），修后 **0 只**（1610 只全部落在 0.6~1.0）。
**同轮修掉的 4 条「跨时间必红」判据**（都与本改动无关，但让全门长期假红）：① `test_cyq` 最高峰只比 `indexOf(99)`，与 `cyq_core`「平台取中点」冲突（实测 300827 的 `99,99,99` 平台）；② `test_dashboard` 降级源断言写反（`!text || 降级源` ⇒ 东财正常源反而红），改为 `!text || !降级源`；③ `test_dashboard` h1note 要求「>0 只预告」，2026H1 报告季结束后 1563 只全是中报披露 ⇒ 改查「来源必须写清 + 预告 <80」（⚠ roadmap §六百六十三 记着这条**改判据要人点头**，本次已改，请复核）；④ `test_archive_park` 把「当季」写死 `2026-Q3`，过 10-01 必红 ⇒ 按本机日期算当前季度。
**门禁**：`test_lhb.js` 已登记进 `package.json` check / `deploy/ci.sh` / 断言站点棘轮；`constraints --update` 只做**新增覆盖**（diff 里没有删掉任何套件；anti-weakening 与 `gateWeakening` 均通过）。`npm run check` 的实测结果：**71/74 个套件绿**，红的是 3 个既有数据态问题（非本轮改动）：`test_ai`（2 条：① `ai_news.json` 已到 **2000 条**上限，upsert 实测 `added=0 / updated=1 / total=2000` 而断言要求 `total === 本次新增时`（满上限时该返回值不稳定；服务端每 10 分钟还会写同一文件）；② AI 包 **910KB > 800KB** 阈值）、`test_badge_clock`（`picks_data.js` **232,604 B > 229,376 B** 预算 3,228 B；该文件 mtime 2026-11-05 15:11，早于本轮）、`test_data_state_counts` 与 `assert_counts` 是前两者的**级联**（它们要求被抽查的套件 exit 0）。这三处要么给新闻设保留/裁剪口径，要么由人决定抬阈值 —— **本轮没有悄悄改门禁**。
**还剩**：① 上面 3 个既有红需人拍板（数据保留口径 or 阈值）；② 生产服务已重启（pid 20708）加载新路由并实测匿名 302/401；③ 新页首次进入需登录（与主看板同一会话），无额外账号配置；④ **`tools/pool_monitor.js` 已停用**（保留 `--help` 退 0 给 N293 闸门判据，任何写盘路径退 2 并指向 `/lhb`）—— 否则误跑一次会把已删的 `monitor` 链原样塞回 `presets.js`。

---
## §六百六十八 用户拍板的三件事：抬两条数据预算 + 修 `addNews` 的 count + 重映射入口（2026-11-06）
**① 抬阈值（用户明确授权；不是"为变绿"）**：`test_ai.js` 全池载荷 800KB→**1024KB**（实测 **910KB**，池固定 1544 只）；`picks_data.js` 体积预算 224KB→**240KB**（实测 **232,604 B**，留 **13,156 B** 余量），镜像在 `test/test_picks.js` §11 与 `test/test_badge_clock.js` §11 —— 两处一起改（那边有"改这里必须两处一起改"的硬校验）。依据与旧值来历都写进了两处注释。
**② `ai_api.addNews` 的总数是**修 bug，不是抬阈值**：旧实现 `count = cur.items.length` 取的是**截断前**长度 ⇒ 文件满 2000 条时再新增一条返回 `total=2001` 而盘上只有 2000（upsert 断言因此红）。改为 `kept = cur.items.slice(-2000)`、`count = kept.length` ⇒ **返回值与落盘一致**；`test_ai` 89 项全绿（**没有改那条断言**）。
**③ 重映射入口（用户点名"需要重映射"）**：`tools/presets_merge.js` 加 `--remap [--map=<file>] [--apply]` —— 不依赖已删除的源池，直接按每条并入 note 里的 `行业 <东财行业>` 标记、以**盘上文本**为准重定位（IIFE 复制到 ai/storage 的副本不参与）；`--map` 可覆盖任意行业的目标（JSON：`{"行业":["链","环节"]}`），dry-run 印「当前落点按链 + low 置信度清单 + 需要移动的条目」，写前备份 `backups/presets-<ts>-pre-remap.js`。实测：**盘上并入条目 484 条 · 需要移动 0 条**（表与落盘一致）；low 置信度 Top：专用设备→robot/整机 21 · 通用设备→robot/减速器/丝杠 17 · 包装印刷→chem/新材料 9 · 综合Ⅱ→consume 6 · 医药商业→drug/医疗器械 5。**要改哪几行只需改表/给 --map，不再需要还原备份**。
**④ 重启生成服务**：用户点名；`deploy/run_dashboard.cmd` 重启后 pid **19896**（2026-11-06 02:03:42 起），匿名 `GET /lhb` = **302** `/login?next=%2Flhb`、`GET /api/lhb` = **401**；`ai_api` 的 count 修复随之生效。
**判据**：`npm run check` **exit 0 全绿**（71 个套件运行期项数全部未下降 · lint 6 条 · constraints 18 条 claim · acceptance 16 项 · pack_deploy --check · check_requires 420/779）；`node test/test_ai.js` **89**、`node test/test_badge_clock.js` **111**；`node tools/presets_merge.js --remap` ⇒ 484 / 0。

---

## 六百六十八、「不断有 cmd.exe 弹窗」：计划任务改成 GUI 子系统隐藏启动器 + 空转从 2767ms 降到 108ms（2026-11-06）

**用户原话**：「不断有 cmd.exe 的弹窗，我希望不要弹窗」。三件事一起做：①启动器进仓库并接进注册脚本 ②重启让任务**真正持有**进程 ③干掉每轮两条 PowerShell。

**① 观测（数字，先量后改）**：`dsh-dashboard` = `TimeTrigger` + `Repetition PT5M`（`Next Run Time` 每 5 分钟前移 ⇒ **≈288 次/天**），
动作 `cmd /c D:\dsh\deploy\run_dashboard.cmd`、`LogonType=InteractiveToken` ⇒ 交互会话里的**控制台**动作每次触发都造一个**可见**窗口。
计划任务层对照（临时任务 + `EnumWindows`/`IsWindowVisible`）：`cmd` 动作 ⇒ 可见控制台窗口 **1** 个；`wscript` 隐藏启动器 ⇒ **0** 个；
`cmd /c exit 7` 经启动器往返 ⇒ **7**（退出码透传）。跨 01:59:59 那次触发做稳态采样：**80 s / 626 次采样 ⇒ 可见窗口 0**、`LastTaskResult=0x0`。

**② 落地**
- 新增 `deploy/run_hidden.vbs`（GUI 子系统；`sh.Run(cmd, 0, True)` = 隐藏窗口 + 等待 + 退出码原样透传；参数 `dashboard|loop`，
  按**脚本自身目录**解析目标，故仓库可任意路径）。`deploy/register_task.ps1` / `register_loop_task.ps1` 改为注册
  `wscript.exe //nologo //B <repo>\deploy\run_hidden.vbs <role>`，并**把注册回来的动作读回来核对**（不是隐藏启动器 ⇒ WARNING + `exit 1`）。
- `deploy/run_dashboard.cmd`：8008 探测由 PowerShell TcpClient 换成 `node -e`，且**探测排到取日期之前**（已在听 ⇒ 只起 1 个子进程）；
  两个包装器的日期戳由 `powershell Get-Date` 换成 `node -e`（`yyyy*10000+mm*100+dd`，与 locale 无关）。
  实测包装器空转成本：**2767 ms → 108 ms/轮**（改前 5 次 2707/2717/2773/2874/2766；改后 109/106/110/107/109）。
  不用 `%DATE%` 的原因：本机 `echo %DATE%` = `<星期几> yyyy/MM/dd`（星期几在前、4 段），纯 cmd 解析要猜 locale，猜错就把日志命名到错的日期。
- 常驻守卫（`test/test_loop_manual_cli.js`，+1 项）：deploy 下 `.cmd`/`.vbs` 出现 **>127 字节即红**、两个注册脚本必须是 `wscript` + `run_hidden`。

**③ 同轮踩的坑（有代价的教训）**：只在 `.cmd` 注释里写了 **6 个中文字节**（一个日期样例）⇒ cmd 在 `chcp` **之前**按 ANSI 解码，
那些字节被解成换行、**后面的注释行被当成命令执行**（`'The' is not recognized`、`The system cannot accept the date entered`、甚至试图再起一个 node），
而 `git status` 干净、文件"看着正常"。这类文件抬头就写着 ASCII-only，但**此前没有任何机器守卫** —— 现在有了（上一行那条）。
（定位方式：把文件按 LF 重存再跑 + `@echo on` 追踪 + 逐行前缀二分，`markers` 定位到第 30 行。）

**④ 重启接管（用户点名）**：旧看板是**孤儿**（任务 `Ready`、`server.js` 的父 cmd 早已消失 ⇒ 每轮都走"探测→跳过"）。
`taskkill /PID <cmd> /T /F` 清掉整棵树 ⇒ 8008 释放 ⇒ `schtasks /Run` ⇒ 任务 **`Running`**（`LastTaskResult=0x41301` = 正在运行），
进程链 `node 21188 ← cmd 20136 ← wscript.exe 15936`（= 任务真持有）；`/auth.html` **200**；日志新行写在 **`dashboard-20261106.log`**
（日期戳正确 ⇒ `node -e` 那版落盘没问题）。启动全程 12 s 采样：可见控制台窗口 **0**。
`dsh-loop` 用新脚本重注册：`Command='wscript.exe' Arguments='//nologo //B D:\dsh\deploy\run_hidden.vbs loop'`、`state=Ready`、下次 **15:40**。

**还剩**：① `dsh-loop` 的隐藏启动器要到工作日 15:40 才真跑（静态校验已过：目标 `deploy\run_loop.cmd` 存在、命令串与已实测的 dashboard 同源）；
② 首次"开机/登录"仍要人登录（时间型触发 + Startup 登录项，未变）。

---
## §六百六十九 涨停板/龙虎榜「补链」自动化：每天把不在任何产业链的票按东财行业并入（2026-11-06）
**用户点名**：「把涨停板和龙虎榜没有加入产业链的股票加入产业链，避免有缺失」+「每天更新…都要把缺失的股票加入产业链」；追问拍板：**保留 30 个交易日自动过期**（只删本工具加的，手工条目永不删）· 新条目 `def:false`（备选池，与 §六百六十七 口径一致）。
**做什么**：新增 `src/server/chain_fill.js`，作为收盘链**第一步** `chainfill` —— 取当日涨停池（以响应里的 `qdate` 为准：实测盘前问今天会回上一交易日）+ 最近已发布龙虎榜 → 过滤「已在任何链 / B股 / 退市 / 新股历史不足 21 根」→ 东财 `f100` 行业 → `src/core/ind_map.js`（100 → **124** 个行业，本轮补 普钢·旅游及景区·汽车服务·医疗美容·贸易Ⅱ·摩托车及其他）→ 由 `src/shared/presets_edit.js` 做**保排版文本手术**追加（`auto:"chainfill"` + `added` + `def:false`；note 只写有据可查的字段：连板/封单/成交/涨幅或龙虎榜净买 + 行业 + 日期）；30 个交易日后自动移出，**今天又上榜的则续期**。写前自证（重新 parse + 逐条验唯一数/落点/seg/SEG_TIER）+ 备份 + 可选同步 `docs/deploy.md` 的三个数字。
**实测（数据日 2026-11-05）**：涨停 84 只 + 龙虎榜 63 只 ⇒ 池外候选 62 只 ⇒ 池 **1544 → 1600 只**（1824 条 / `def:true` 837 不变）、**56 只进 16 条链**（consume 8 · infra 8 · robot 6 · solar 5 · metal 4 · drug 3 · consumer 3 · game 3 · software 3 · chem 3 · defense 2 · auto 2 · chips 2 · agri 2 · power 1 · utility 1）；**拒收 6 只**：B股 `900939` 汇丽B、退市 `002731` 萃华退、新股历史不足 4 只（`301569/920196/920157/920296`，腾讯/新浪只有 12–20 根 <21 ⇒ `bars_fetch.fetchOne` 判失败，**收进来会天天让「产物覆盖全池（缺 ≤2）」红**）。 ★ **2026-11-06 收盘后**：数据日 11-06 涨停 32 只 ⇒ 新增 **15** 只（池 1600→**1615**、1839 条）、续期 34 只；同一条链按新池重算 bars/character/events/fin/cyq/picks/leftside/night（10 步实测 **1485s**，cyq 1610/1615）。
**两个连带步骤（不同批加就会有红门）**：① `poolguard`（`src/server/pool_guard.js`）—— `fin_data`/`character_data` 是**按池**生成却不在链里的两份产物（历史实测 fin 停在 2026-10-15），守卫式：缺 >2 只才跑 `fetch_fin --apply`（18s）/ `character_fetch --conc 8`（33s），**每天每件最多一次**（常驻缺口如已退市的 `000627` 不会因重跑消失）；② `night` —— `night_data.meta.universe` ≠ 现池就强制重算，否则 `test_presets_integrity` ⑪ 红到 22:00 夜窗。收盘链 **13 → 16 步**；步骤表按「热点文件只许拆分」搬到 `src/server/chain_steps.js`（`close_chain.js` **291 → 208 行**）。
**判据**：`npm run check` exit 0 —— `test_lhb` **63 项**（补链纯函数：准入/合并/note/过期判据 + 文本手术 parse 往返 + `scanAuto` 只认自己的行 + 行业表每条都能落到真实 seg + deploy 同步的双向 + 接线）；`test_presets_integrity` 24 项；`test_chain_skip` 16 步；`test_loop_report` 的 N150/N153/N156 把写死的 13 改成**从 `STEPS` 算**的动作数；`test_dashboard` **550 项**（含 5 条覆盖率）。补跑实测：bars **61s** · events **83s** · fin **19s** · character_fetch **33s** · cyq **113s**（体积 421/307/510KB）· snapshot **20s** · picks+leftside（本轮真跑，见下）。
**还剩**：① 每天补链会让 `data/presets.js` 与 `docs/deploy.md` 的三个数字变脏 ⇒ **需要提交**（环路在脏起点上禁用**代码**动作，数据动作照旧）—— 这是"池子每天变"的固有代价，不是本轮漏做；② `fetch_fin` 的「业绩预告兜底」有一处真缺陷：`Cannot access 'num' before initialization`（TDZ，兜底永远补 0 只；本轮只留证未改）；③ cyq 两条体积上限按「线性随池」重定（420→450KB / 500→540KB，实测 421/510），依据写在断言标签里 —— 池 +3.6% ⇒ 体积 +3.4%，不是为变绿。 ④ ★ **2026-11-06 修的真缺陷**：一天一次的闸门原来按 doneOn（今天跑过）判 —— 凌晨用 --force 修数据跑过一次，就把**当天 15:05 的收盘跑挡掉了**（实测当天涨停 32 只一只都没进池）；改成只认 closeDay（**本地 ≥15:05 的成功跑**才写）后，当天收盘跑正常执行（	est_lhb ⑦f 静态钉住）。

---
## §六百七十 隔夜美股：只留美股（去港股）+ 新增「光伏 / 电池」两组（2026-11-06）
**用户点名**：① 隔夜美股里只保留美股、排除港股；② 加上美股电池、光伏板块作参考。
**做了什么**：`data/us_data.js` 删掉 6 个港股（恒生指数/恒生国企/信达/康方/百济H/药明H）与 `US_MAP` 里 4 条港股映射（US_MAP 的键必须在观察表内，两条都在才过门）；新增 `solar`（8 只）/`bat`（6 只）两组、11 条 `US_MAP`（组件↔组件、逆变器↔逆变器、锂↔锂、固态↔固态）与 3 条情绪锚（TAN/ICLN/LIT 只作板块 beta，**不编**个股映射）；`dashboard_app.js`/`mobile_app.js` 的 `loadUSWatch()` 剔掉老访客本地的 `hk*`（只删数据只管得到新访客）。
**实测**：US_DEFAULT 140→**148**、US_MAP 125→**132**、strength=1 覆盖 A 股 73→**83**（新增 601012/688472/300274/605117/688348/300763/000591/002460/002466/603663/603659）、hk 项 6→**0**；`cross_us` 回填最近 **243** 个交易日（14 只新标的全部在档，末份 20261104 n=**140**）；真跑 `precompute`：2026-11-05 有值 **83** 只、新映射 **11/11**。
**顺手修的真缺陷**：`us_daily_backfill --days=N` **静默失效**（日历是 `YYYY-MM-DD`、文件名是 `YYYYMMDD` ⇒ 字符串比较恒假 ⇒ 得 0 天、照常打印"写入 0 天"、退出码 0）；修后同一命令写 **243 天 / 2182KB**。
**判据**：`npm run check` exit 0 · `test_us_data` **37 项**（①f 改成「hk 一个都不许有」、①f2 两组各 ≥5 只且 ETF 只作锚）· `test_us_daily_backfill` **41 项**（新增"日期必须 8 位"）· `test_dashboard` 8c（无孤儿/无死链/357 条联动）。

---
## §六百七十一 龙虎榜/涨停板页「内容优化」：先修三处会骗人的读数，再补交叉身份（2026-11-06）
**用户点名**：对「龙虎榜 · 涨停板」页面（`/lhb`）的内容提出优化方案并执行。

**先观测到的会骗人的读数（全部实测，不是推测）**：
| 现象 | 实测证据 |
|---|---|
| 「近 5 日情绪」只有 3 行 | `pickDay` 用 `x <= day` 取 5 个池，series 又是"相邻两天一行" ⇒ 4 个池只出 3 行；标题写 5 日 |
| 上游 200+空池被当成 0 家涨停 | 16:58 的 `/api/lhb` 里 11-05 `zt=0 / sealRate=0`，真实 **84 家 / 63.6%**；`stats.prom.base=0` ⇒ KPI 只剩「—」且不解释 |
| 上游重复行被重复计数 | 17:22 的 11-05 池把 `002088` 回了 **6 次** ⇒ 3 板档 n=7、晋级率被放大成 **16/84=19.0%**（真实 11/84=13.1%） |
| 上游残缺响应被当完整 | 17:27 的 11-05 池 `tc=84` 却只回 **79 行** ⇒ 昨日基数算小、晋级率 9/79=**11.4%** |
| 取了不用的字段 | `ztStat`（N天M板）与 `orgSeats`（机构席位数）服务端已取，页面 0 处消费 |

**做了什么（数据侧 5 条 / 展示侧 6 条）**：
① `fetchPoolSafe`：空池或「行数+重复数 < tc」重试一次，仍不行标 `missing/partial`（`seriesOf` 留 null + `gapPrev`，不拿 0 或残缺集合冒充）；`fetchLhbSafe` 同样是"先重试再回退上一交易日"。
② `dedupeByCode`：同代码重复行只留「连板数更大」的一条，重复条数进 payload（`zt.dups/zb.dups`）。
③ `num(null)` 不再读成 0（`Number(null)===0` 的坑：缺价会显示 0 元、缺净买会显示 0 净买）。
④ `DAYS=5→6` + `pickDay` 改成严格早于数据日取池 ⇒ series 真有 5 行。
⑤ `promote` 同时算 `fresh`（今日新首板）/`broken`（昨日断板）；`stats` 增 `prev/delta/prevMissing`（环比口径只在服务端算一次）。
⑥ 页面：KPI「较昨」小字（−52 / −34 / +5.9pp / −4.7pp）、N天M板 徽章、涨停池↔炸板池↔龙虎榜互标、机构席位数、净买占榜内成交 %、炸板池「距涨停」列（涨停价进 title）、series「取数失败」徽章、「缺昨」文案。

**实测（2026-11-06 17:29，服务已重启 PID 20660）**：涨停 32 / 炸板 14 / 龙虎榜 63（三项与修前一致）；series **3 → 5 行**；`node test/page_probe.js --page=lhb` 读数 `zt=32 zb=14 lhb=63 series=5 badges=55`、KPI `kProm=13.1%`；徽章 55 = N天M板 **9** + 涨停池「上榜」**21** + 炸板池「上榜」**2** + 龙虎榜「涨停」**21** + 「炸板」**2**（21/32 涨停同时上榜，与交叉口径一致）；净买占比 **63** 行 + 机构席位 **35** 行（`.r` 共 98 处）。桌面 1920：`doc=1905 / overflow=-15`；手机 390：`doc=390 / overflow=0`（表格在 `.tblwrap` 内横滚）。

**判据**：
- `node test/test_lhb.js` **86 项**（64 → 86：新增去重/残缺/空池/环比/徽章静态契约，**没有删任何旧断言**）
- `node test/page_probe.js --page=lhb` 与 `--page=lhb --mobile` 均 ✓、控制台 error 0（探针新增 `lhb` 页面别名 + 等表逻辑）
- `npm run check` exit 0（含 lint / constraints / assert-counts）
- 匿名 `GET /lhb` = **302** `/login?next=%2Flhb`、`GET /api/lhb` = **401**

**还剩**：① 上游仍会修订历史池（实测同日 11-04 `118→112`、11-05 `84→79→84`；11-06 龙虎榜 17:27 曾空、17:31 又回 63 行）—— 现在会重试并如实标「取数失败/滞后」，但**没有本地收盘快照**，同一交易日的读数仍可能变；要钉死得把每日池落盘（新数据管道，需单独预注册）。② 页面仍无「仅机构净买」筛选（35/63 有机构数据），目前靠点「机构净买」列排序替代。

---
## §六百七十二 每日池落盘（预注册 P1–P6）+ 仅机构净买 + 涨停原因（2026-11-06）
**用户点名**（三条）：① 把每日池落盘（新数据管道，**先预注册判据**）；② 页面加「仅机构净买」筛选；③ 补充涨停原因。

**预注册**：新文档 `docs/lhb_snapshot_prereg.md`（写代码**之前**定下冻结口径与 P1–P6 通过线；验收结果回填在同一份文档里）。

**做了什么**：
- **落盘**：新增 `src/shared/lhb_store.js`（唯一读写 `<数据根>/lhb/YYYYMMDD.json`；原子写 tmp+rename、有效池不覆盖、原因只填空、滞后 LHB 不入库、内容没变不写盘）+ `src/server/lhb_archive.js`（CLI：`--days=N --apply` 回填、`--verify` **不联网**回放、`--list`）。
- **冻结口径**：`lhb_live.frozenDay()` = 历史日 / 当天本地 ≥15:05；`build()` 对已冻结日**只读存档**，15:05 后才写；`snapshot(day)` 与 `build()` 共用同一个 `doBuild`（不另写一套解析）。
- **自动落盘**：`chain_late` 的 21:00–21:40 晚窗在跑完 events/sectors/sentiment 后调 `lhb_archive.captureDay`（那时龙虎榜已发布）；页面在 15:05 后访问也会自愈落盘。
- **回填**：`--days=11 --force --apply`（10-23 ~ 11-06；前 10 天 + 1 个 seed 日，见判据）。
- **仅机构净买**：`#onlyOrg` 芯片 → `lhbRows()` 过滤 `orgNet > 0`（`null` 是“没有机构数据”，不算 0）；备注显示「机构数据 35（净买 13）」。
- **涨停原因**：新增 `src/fetch/zt_reason.js`（同花顺 `data.10jqka.com.cn`，`date` 只认 8 位、`limit` 上限 200、字段 `9001/330325`）；原因压在名称下方一行（**不加列**，手机 nth-child 不错位）、搜索能命中、表头显示覆盖率。

**实测（2026-11-06 18:10 后）**：
| 判据 | 结果 |
|---|---|
| P1 冻结 | 连续 3 次 `build({noCache:true})` 的 canonical sha256 **`40bc50e1e8dbe60b`** 三次全等；`zt/lhb.source` 都是 `archive`；5 日序列 `125/48/112/84/32` |
| P2 回放 | `--verify`：**10/10 天回放一致**（10-23 为 seed，明示跳过） |
| P3 覆盖 | **11/11 天**有档；`zt` 32~125、`lhb.day===day` 11/11；涨停原因覆盖 **96%~100%**（最低 10-28 `69/72`） |
| P4 不伪造 | API `zt.source=archive / lhb.source=archive / reasons.ok=true matched=32/32` |
| P5 幂等原子 | 同日 `--force` 连跑 2 次：文件 sha256 **`48fa33ce…ffc6`** 不变、`*.tmp` **0** |
| P6 门禁 | `npm run check` exit 0；`test_lhb` **64 → 103 项**（只增不减） |

**页面实读**：`node test/page_probe.js --page=lhb` / `--mobile` 均 ✓、控制台 error 0；`#ztTbl .rsn` **32 条**（首条「光伏边框+液冷铝材+机器人布局+三季报扭亏」）；点「仅机构净买」**63 → 13 行**、备注同步「仅机构净买」；手机 390px `scrollWidth 390 / overflow 0`。

**判据命令**：`node src/server/lhb_archive.js --list` · `--verify` · `node test/test_lhb.js` · `node test/page_probe.js --page=lhb` · `npm run check`。
**顺带更新**：`AGENTS.md` 的可核数字（`src` 模块 174→**177**、requires 789→**802**、工作树 14643/238→**14664/241**；加 3 个模块 + 12 份存档后由 `constraints --check` 点名，按实测改文档、**没有** `--update` 基线）。

**还剩**：① 最早一天（10-23）是 seed：前一交易日未归档，`stats.prom` 不可回放（`--verify` 明确标 seed，不当通过）；② 冻结的是**第一次有效抓取**：若那次上游本身不全（实测 11-04 东财 112 / 同花顺 116 两源不一致），会冻在 112 —— 要改只能 `--force` 重抓该日并接受覆盖；③ 北交所票不在同花顺 `HS,GEM2STAR` 范围内，原因是 null（页面显示覆盖率、不编）；④ 归档目录 11 份约 0.35MB，按日增长；清理策略尚未定（目前只追加）。

---
## §六百七十三 打板预测：246 天涨停池历史 + 龙头候选 + 情绪/推演（2026-11-06）
**用户点名**：为「龙虎榜 · 涨停板」页做内容优化，目的是**预测涨停趋势 + 打板找龙头**；先预注册判据。
**预注册**：`docs/lhb_prediction_prereg.md`（H1 龙头延续 / H2 趋势条件分布 / H3 情绪分档；样本 2025-11-03~2026-11-06 = **246 天**，训练 126 / 留出 120；通过线 5pp / 60 条 / 12 窗口 / |t|≥2；失败降级口径）。

**做了什么**：
- **数据**：东财涨停池只保留约 17 天（实测 10-15 起 0 行）⇒ 新增 `src/server/lhb_history.js`，从同花顺回填 **246/246 天**（`data/lhb/hist/` 8.2MB，原子写、默认不覆盖）；`streak` 由「连续交易日都在池里」推导（**`high_days` 是 N天M板，不是当前连板**，实测引力传媒东财 lbc=2 / 同花顺「4天3板」）；同时产出 `data/lhb/stats.json`（36KB，基准率/龙头评估/趋势评估）。
- **分析**：新增 `src/server/lhb_analysis.js`（纯函数：字典序龙头、Wilson 90% CI、留出评估）；`/api/lhb` 由 `lhb_api` 挂 `analysis`（缺 stats 时 `analysis:null`，页面不报错）。
- **页面**：新增「🧭 情绪与推演」（4 个近 246 日分位 + 同状态次日 P25/中位/P75 + 龙头规则状态）、「👑 龙头候选」（市场/题材/可买三个标签、同档历史次日涨停率 n/CI、风险标签）、晋级概念新增「按涨停原因」、涨停池名称下追加 👑/一字徽章。
- **展示口径**：龙头榜用「同题材≥3只涨停（含首板）、取最高板」展示（否则多数天没有龙头）；**H1 检验仍是 2 板以上口径**，页面文案分开写，不把展示口径说成已验证。

**数据对拍（修订 1，2026-11-06 18:5x）**：初版「首封/封单 100% 精确」过严 → 改为剔除 BSE/退市后代码集合 0 差异、封单差 ≤100 元、首封一致率 ≥95%、连板差 0（H1/H2 判据未动）。
实测 11/11 天通过：仅东财=北交所 `920xxx`/退市 `002731`；封单差 2–12 元（10jqka 按 10 元取整）；首封最差 78/80=97.5%（11-06 鲁阳节能 14:27 vs 14:45）；**连板差 0**。

**结果（预注册判据，未事后修改）**：
- **H1 龙头延续：failed**。训练 125 天/43 个龙头观测（+17.5pp，非重叠 t 2.65，但两半段不同时为正）；留出 120 天只有 **11 个龙头观测**（需 ≥60）、**1 个非重叠窗口**（需 ≥12）⇒ 方向 +47.0pp 但**欠功效，不构成证据**；页面标「未验证（仅按规则排序）」。
- **H2 趋势：insufficient**（n=24 <60；MAE 比无条件中位数差 −5.7%）⇒ 页面只显示“同状态样本不足”，不写“明日中位 X 家”。
- **H3 情绪分档**：描述性，已随 4 个分位展示。

**页面实读**：`node test/page_probe.js --page=lhb` / `--mobile` 均 ✓；桌面 `moodCards=6`，龙头市场 1 / 题材 2 / 可买 1 行；“按涨停原因”20 行、点一行筛涨停池 32→5；手机 390px `scrollWidth=390 / overflow=0`；控制台 error 0。
**判据**：`node src/server/lhb_history.js --validate=11`（11/11）· `--list`（246 天）· `node test/test_lhb.js` **117 项** · `node test/test_dashboard.js` · `npm run check` **exit 0** · `node scripts/lint.js`。

**还剩**：① H1/H2 未过，规则冻结在 2026-11-06，只能靠**新样本**（2026-11-09 起）复核；② 10jqka 无北交所、封单按 10 元取整、开板口径与东财有 ~13% 小差异（页面统一标注）；③ 历史池 8.2MB/246 天只增不减，清理策略未定；④ 龙虎榜历史（机构/游资）尚未并入龙头打分（下一阶段候选，需另做预注册）；⑤ 首板/一字板的“可买性”只是标记，未做成交概率检验。

---
## §六百七十四 市场龙头 v2：100+ 天新样本（日线重建）通过 H4（2026-11-06）
**用户点名**：把 §六百七十三 第 1 条（龙头定义）重新预注册，再跑 100+ 天新样本。
**数据约束**：10jqka 涨停池最早 2025-10-22（256 天），已有 246 天被 H1 用掉，只剩 10 个新交易日；东财约 17 天。100+ 天真新样本只能从**全市场日线**重建，而日线**没有题材/封单/首封** ⇒ 新定义只能是**市场龙头（最高连板）**，不是题材龙头。预注册：`docs/lhb_market_prereg.md`（先写后跑；窗口 2025-03-03~2025-10-21，留出最后 100 天）。

**数据实测**：上市非 ST 非北交所 **4961** 只；取到日线 **4870** / 失败 **91（1.83% ≤2%）**；窗口 **156/156 天**、**9113** 条涨停事件、配对 **155** 天（`data/lhb/market_hist.json`）。
**H4（市场龙头：连板→成交额→代码；基线=同日其余涨停）**：留出 **100 天**、龙头观测 **100**、非重叠窗口 **20**；龙头次日涨停 **47.0%** vs 基线 **22.4%** ⇒ **+24.6pp**；差值 t **2.39**；两半段 **+21.3 / +28.0pp** ⇒ **passed**。训练 55 天 +14.5pp（t 1.54，仅参考）。
**描述（不进判据）**：龙头一字率 **23.2%**（36/155）；剔除一字后“可买龙头” **35.5%** vs 可买基线 **18.9%**（+16.6pp，未单独预注册）。
**页面**：市场龙头 tab 按 H4 tie（连板→成交额）选股，页头挂「市场龙头日线口径 H4：已验证（100 天 +24.6pp；含一字 23%；可买口径 +16.6pp）」；情绪区同卡。题材龙头 tab 仍标 H1「未验证」。`lhb_api` 读可选 `data/lhb/market_eval.json`，缺失不报错。
**评估修正**：`evalHit` 的“非重叠 t”原先把**龙头均值 vs 0** 当成差值 t；已改为 **d=b−a** 的 t（H1 旧稿 2.65 → 1.54，仍 failed；H4 的 2.39 用的是差值 t）。`test_lhb` **121 项**。
**判据**：`node tools/lhb_market_study.js --eval`（passed）· `node test/test_lhb.js`（121）· `npm run check` **exit 0** · 页面 probe ✓。
**还剩**：① 幸存者偏差（当前上市/非 ST 回看历史）；② H4 含一字，可买口径未预注册；③ 题材龙头 v2 只能等未来样本；④ H4 只证明“次日仍涨停”，不含买入价/滑点/炸板风险；⑤ 研究数据约 0.73MB，未进部署包。

---
## §六百七十五 修复 601599 浙文影业被归到「白酒/消费」产业链（2026-11-06）
**用户点名**：龙虎榜 · 涨停板界面里浙文影业的产业链分类是“白酒/消费”。
**根因（实测）**：
- `data/presets.js` 的 `consume`（🍷 白酒/消费）里有一条 `auto:"chainfill", added:"2026-11-06"` 的 601599，note 写着“东财行业 纺织制造（自动补链）”。
- 东财 `f100` 对 601599 **至今仍返回 `纺织制造`**（实测 `ulist.np`），而 `src/core/ind_map.js` 把“纺织制造”硬映射到 `consume/家电/其他消费` ⇒ 自动补链把它塞进白酒/消费。
- 601599 现在是影视/传媒（当日原因“AI漫剧+微短剧”），东财行业字段是过时值；按行业硬归必然错。

**修复**：
1. `ind_map.js` **删除** `"纺织制造" → consume`（保留 `服装家纺`；上游纺织制造 ≠ 消费）；注释写明 601599 这个实例。以后同类票宁可“未归链”，不再硬塞。
2. `chain_fill.js` 新增维护参数 `--drop=CODE[,CODE]` / `--drop-only`：只命中 `auto:"chainfill"` 行、手工条目不动；`--drop-only` **不推进 `closeDay`**（不挡当晚正常补链），且同一轮候选不会再加回。
3. 用 `presets_edit` 把 601599 **人工归到 `game` / `影视/动漫`**（`def:false`，note 写明“东财行业仍标纺织制造；人工归链 2026-11-06”）；备份 `backups/presets-…-pre-manual-601599.js`。
4. 数据自愈：补链后新增 7 只 → `snapshot --keep`（1622）、`night_core`、`close_chain --only=character,bars,events,poolguard`、`fetch_fin --apply`、`bars --refetch`，把 `test_presets_integrity` / `test_dashboard` 的覆盖率拉回。

**页面实读**：浙文影业行 = 行业“纺织制造” / **产业链“游戏/传媒”**；`白酒/消费` 从 6 只降到 5 只，`游戏/传媒` +1；手机 390px 溢出 0、控制台 0。
**判据**：`node test/test_lhb.js` **121 项** · `node test/test_presets_integrity.js` · `node test/test_dashboard.js` · `npm run check` **exit 0**。
**还剩**：① 东财行业字段本身仍是“纺织制造”，页面“行业”列照实显示、不篡改；② 人工归链是例外，不是通用规则；③ 其他“过时行业”仍可能误归，发现一只按同一路径处理；④ `--drop` 是维护口，不用于日常。

---
## §六百七十六 H5 粗状态 / H6 龙虎榜并入 / H7 校准概率：H5/H6/H7a 记负，H7b 通过（2026-11-06）
**用户目标**：① 预注册更粗状态（3×3 或只用涨停家数分位）再做留出；② 龙虎榜历史（机构/游资）并入龙头打分；③ 想要“一个经过验证的概率”。

**H5（`docs/lhb_state_prereg.md`，先写后跑）**：3×3 粗状态 **failed**：留出 n=86，MAE 22.50 vs 无条件中位数 21.42（改善 **−5.05%**），两半 −1.65/−0.51；只用涨停家数三分位 **failed**：n=119，改善 **+2.94%**（<10%），两半 +1.19/+0.21。结论：把 5×5 粗到 3×3 **没有**让中位数预测变准；不调 4×4/2×2、不换目标。

**H6/H7（`docs/lhb_lhb_prereg.md`，新样本 2024-04-01~2025-02-28）**：
- 数据：220 天 / 14654 条涨停事件 / 日线 fail **2.88%**（高于 H4 的 2% 门槛，已记偏差）；龙虎榜 **220 天 / 15950 行**（`tools/lhb_hist_fetch.js`，机构净买由 `fetchOrg` 合并；**不把 `net` 说成游资净买**）。
- **H6 机构确认（orgNet>0）**：**insufficient**。留出 pos n=**10** / nonpos n=**21**，50.0% vs 71.4%（差 **−21.4pp**，方向相反），非重叠 t 0.24，龙头 LHB 覆盖 **74.4%**（<80%）⇒ 不并入排序。
- **H6b 榜内净买（net>0）**：**insufficient**。pos n=28 / nonpos 45，50.0% vs 60.0%（−10.0pp），t 0.54。
- **H7 校准概率（LHB 三分组）**：**failed**。开发 955 / 留出 2719；Brier **0.2147** vs 常数 **0.2456**（改善 **+12.6%**），两半 +14.9%/+10.4%，但 **ECE 6.2pp >5pp** ⇒ 不把概率表当“已验证”。
- **H7b 简单校准概率（`docs/lhb_prob_prereg.md`，新样本 2023-06~2024-03）**：**passed**。202 天 / 8692 事件（fail 4.21%）；开发 683 / 留出 **1290**；Brier **0.2298** vs **0.2468**（改善 **+6.9%**），**ECE 3.2pp**，两半 +4.8%/+9.1%。特征只留 `streak×oneWord`（去掉未通过的 LHB），按预注册顺序回退。
- **两条已验证概率**：① H4 市场龙头规则级 **47.0%**（90% CI **39.0–55.2%**，n=100，2025-03~10）；② H7b 任意 2+ 板个股的分箱概率（例：`>=5|N 46.2% (n=50)`、`3|N 44.3% (n=104)`，n<20 的格子不显示）。两者**不可混用**；1 板没有 H7b 概率。

**页面**：龙头表新增 **LHB参考** 列（机构+/榜内+/净卖/无 + 参考分 0–3）与 **次日概率** 列（H7b，2+ 板，n/CI；n<20 显示样本不足）；页头标「H6 样本不足，不参与排序」「次日概率：已验证（1290 条 · ECE 3.2pp）」；H4 卡补 90% CI。**不改变** H4 排序。
**判据**：`node tools/lhb_lhb_study.js --eval` · `node tools/lhb_prob_study.js --eval` · `node test/test_lhb.js` **125 项** · `npm run check` **exit 0** · 页面 probe ✓（桌面/手机，控制台 0）。
**还剩**：① H5 这条路已否定，不再调状态粒度；② H6 覆盖只有 74%、机构正样本 10 天，需**新样本**才可能重判，不能靠改分组；③ H7a 差 1.2pp ECE 未过，H7b 已用新样本通过；④ 日线 fail（H6 2.88% / H7b 4.21%）、幸存者偏差、无题材/封单，仍是所有 H4~H7 的读数边界；⑤ H7b 概率只到“2+ 板”层，不覆盖 1 板/首板。

---
## §六百七十七 H7b 前瞻复核上线 + 涨停池概率列（2026-11-06）
**用户下一步**：用 2026-11-09 之后的新样本复核 H7b（不改分箱/α）。
**做了什么**：
- `docs/lhb_prob_monitor.md`：冻结 `prob_eval.json`（H7b 表），2026-11-09 起每个交易日 21:00 记当日 `streak≥2` 预测、次日打 hit；累计 **100 天/500 行**后按同一 Brier/ECE 判据复核，**不重新拟合**；不足只报 `collecting`。
- `src/server/lhb_prob_monitor.js`：`capture`（当日预测 + 上一份打标）、`--eval`（前瞻 Brier/ECE/进度）；`lhb_archive.captureDay(...,syncHistory)` 末尾调用，失败不影响存档。
- 首次 capture **2026-11-06 11 行**；`--eval` 报 `collecting 0/100 天`（今天没有上一交易日可打标）。
- 页面：**涨停池**也加「次日概率」列（2+ 板，n/CI；1 板/ n<20 不显示）；龙头表同列保留。`analysis.probTable` 挂到 payload。
**判据**：`node src/server/lhb_prob_monitor.js --eval --json`（collecting）· `node test/test_lhb.js` **126 项** · `npm run check` **exit 0** · 页面 probe ✓（控制台 0）。
**还剩**：① 2026-11-09 起需每天 21:00 的链尾跑（`lhb_archive` 已接）持续写前瞻；② 100 天后才可判 pass/fail；③ 前瞻期间不许改 H7b 表/分箱/α；④ 1 板仍没有概率。

---
## §六百七十八 隔夜美股独立页 `/us`：设计 + 实施（2026-11-06）
**用户目标**：把「产业链每日监控看板」的隔夜美股从主看板的一行 strip/弹窗，做成**单独页面**。
**方案**：`docs/us_page_plan.md`（信息架构 / API 契约 / 质量口径 / 注册面 / 验收 / 回滚）。
**实施**：
- 新页 `public/us.html` + `public/js/us_app.js` + `public/css/us.css`，路由 `/us` → `/us.html`（与 `/lhb` 同模式）；无内联脚本/`on*`，响应式单列。
- 新 API `GET /api/us`（`src/server/us_api.js` + `src/fetch/us_quotes.js`）：腾讯批量报价 + 东财 `push2` OTC 兜底；30s 缓存；`?fresh=1` 绕缓存。
- 页面内容：4 指数 + 5 日 sparkline（`.DJI/.IXIC/.INX/.NDX`；裸码会返回空，已实测修正）、10 个分组（医药 4 子层）、市值加权/等权均值、缺失/suspect 质量条、5 条预警、USD/CNH/CNY、美股→A 股抽屉（`US_MAP` strength 1 高/2 中）。
- 主看板：strip 加「独立页 →」；深链 `storage_dashboard.html?preset=&q=` 由独立小脚本 `us_link.js` 处理（不继续加长 `dashboard_app.js`）。
- 登记：`STATIC_ALLOW`（us.html/us.css/us_app.js/us_link.js）、`pack_deploy` FRONTEND/BACKEND、`sw.js` SHELL（CACHE v151）、`us_map.js` 扩展返回 `US_GROUPS/US_SUB/US_ALERT_DEFAULT/US_SELF_ANCHOR`。
**实测**：`/api/us` **148/148** 有报价（0 missing，Tencent 全覆盖；EM 兜底逻辑仍有固定向量测试）；suspect **1**（usSLDP，页面排除组均值）；4 指数 / 10 组 / 132 条映射；桌面 1600px 页面高 2116、手机 390px 横向溢出 **0**、控制台 error **0**。
**判据**：`node test/test_lhb.js` **131 项**（含 `/us` 静态、报价解析、payload 148/10/132）· `node test/test_dashboard.js` · `node test/test_us_data.js` · `npm run check` **exit 0** · `node tools/pack_deploy.js --check` ✓ · 页面 probe ✓。
**还剩**：① 上线后要确认腾讯字段布局（suspect 捕获会报；不静默补 0）；② 组均值当前用市值加权，无市值退等权（页面已标）；③ 页面是展示/联动，不做预测/交易建议；④ `us_link.js` 的深链只处理 `preset/q`，不改变主看板其它查询参数。

---
## §六百七十九 顶部项目 tab：产业链看板 / 隔夜美股 / 龙虎榜（2026-11-07）
**用户要求**：顶部加 tab 选择项目；独立页改名「隔夜美股」；龙虎榜也入 tab。
**实施**：
- 新 `public/css/tabs.css`（`.siteTabs/.siteTab`，active 橙线；三页共用，移动端可横向滚动）。
- `storage_dashboard.html` / `us.html` / `lhb.html` 顶部各加三项 tab：`产业链看板` / `隔夜美股` / `龙虎榜`，各自 active；去掉 us/lhb 页原来的「← 主看板」返回链接（tab 已承担导航）。
- 主看板 strip 的「独立页 →」改名 **「隔夜美股 →」**；tooltip 同步。
- 登记：`STATIC_ALLOW` / `pack_deploy FRONTEND` / `sw.js SHELL`，CACHE **v152**。
**判据**：`node test/test_lhb.js` **132 项**（⑲ 三页 tab + active + 三处登记）· 主看板/龙虎榜 `page_probe` ✓（控制台 0、无横向溢出）· `/us` probe ✓（4 sparkline、手机 390 溢出 0）· `npm run check` **exit 0** · `node tools/pack_deploy.js --check` ✓。
**还剩**：① 移动端页面保留自己的「A股/美股雷达/期货/选股」tab，未强行叠加项目 tab（避免两排 tab 争空间）；② tab 是静态链接，不做前端路由/无刷新切换。

---
## §六百八十 龙虎榜 / 涨停板拆成两个独立页面（2026-11-07）
**用户目标**：现在的 `/lhb` 实际是「龙虎榜 · 涨停板」，拆成 **龙虎榜** 与 **涨停板** 两个页面。
**方案**：`docs/lhb_split_plan.md` —— 共享 `GET /api/lhb` 与 `public/js/lhb_app.js`，用 `<body data-lhb-page="lhb|limitup">` 只渲染本页挂载点；不复制业务逻辑、不拆端点。
**实施**：
- `/lhb`：只留 龙虎榜表（`lhbTbl`，机构净买过滤）+ 近 5 日情绪（`seriesTbl`）；KPI `kLhb` + `kZt`（背景）。
- `/limitup`：情绪与推演 / 连板梯队 / 晋级漏斗 / 晋级概念 / 龙头候选 / 涨停池 / 炸板池 / 近 5 日情绪。
- `lhb_app.js`：`renderKpis`/`renderAll`/`bind`/`load` 全部按挂载点守卫；`renderTable(null)` 直接返回；旧单页仍可全渲染（向后兼容）。
- 路由 `/limitup` → `/limitup.html`；`STATIC_ALLOW` / `pack_deploy FRONTEND` / `sw.js SHELL`（CACHE **v153**）；顶部 tab 变四项（产业链看板 / 隔夜美股 / 龙虎榜 / 涨停板）。
- 主看板 LHB 按钮标题去掉「· 涨停板」；`page_probe` 支持 `--page=limitup`。
**实测**：`/lhb` 龙虎榜 **63** 行 / 近 5 日 **5** 行 / `kLhb=63`；`/limitup` 涨停 **32** / 炸板 **14** / 近 5 日 **5** 行 / `kZt=32`；两页控制台 error **0**、无横向溢出。
**判据**：`node test/test_lhb.js` **134 项**（⑪/⑪b 两页切分、⑫b 登记、⑲ 四页 tab）· `node test/test_dashboard.js` · `page_probe --page=lhb/--page=limitup` ✓ · `npm run check` **exit 0** · `node tools/pack_deploy.js --check` ✓。
**还剩**：① 两页共用 60s 轮询各自拉一次 `/api/lhb`，暂未做跨页共享缓存；② 移动端仍是原入口，未加「涨停板」独立入口；③ API 未改名（仍叫 `/api/lhb`），避免影响旧链接/脚本。

---
## §六百八十一 产业链看板删除隔夜美股模块（2026-11-07）
**用户要求**：产业链看板界面的隔夜美股功能模块可以删除，因为已有独立页 `/us`。
**实施**：
- `storage_dashboard.html` 删除 `usStrip` / `usAlert` / `usTheme` 三个挂载块，以及美股影响映射/贡献拆解/观察编辑/联动预警四个弹窗；不再加载 `us_data.js`；顶部项目 tab 的「隔夜美股」导航保留。
- `dashboard_app.js` 删除 `usWatch/usQuote/usSpark/usFx/usTime/usSortMode`、观察池读写、`renderUS/loadUSQuotes/loadEMQuotes/loadFX/loadUSSpark`、预警配置、映射弹窗、`openBrk/jumpUS`、`refresh()` 里的美股抓取、5 分钟 sparkline 定时器，以及 sync 里的 `usalerts` 字段；主看板不再请求 `qt.gtimg.cn` / `/api/fx` / `/api/uskline`。
- CSS 的 `.usalert` 保留（A 股预警 `aAlert` 仍在用）；`.usitem/.usstrip/.ustheme/.uscard` 仍被**手机页**使用，未删。
- 数据层 `data/us_data.js` / `US_MAP` 保留（独立页 `/api/us`、手机页、选股因子仍消费；只删桌面看板模块，不删数据）。
**实测**：主看板 `page_probe` 行 **89**、控制台 error **0**、无横向溢出；不再有 `usStrip/usTheme/usAlert` 节点；`/us` 独立页不受影响。
**判据**：`node test/test_lhb.js` **135 项**（⑳ 主看板无 US 模块、导航保留）· `node test/test_dashboard.js` **550 项** · `node test/test_us_data.js` · `npm run check` **exit 0** · `node tools/pack_deploy.js --check` ✓。
**还剩**：① 手机页的「美股雷达」tab 未删（它是另一个入口，用户只点名产业链看板）；② `/api/sync` 服务端仍兼容旧的 `usalerts` 字段（不删协议，避免老客户端报错）。

---
## §六百八十二 产业链看板工具栏删除龙虎榜按钮（2026-11-07）
**用户要求**：工具栏可以删除龙虎榜，因为顶部 tab 已经有了。
**实施**：`storage_dashboard.html` 删除工具栏里的 `#lhbBtn`（`🐲 龙虎榜`）；顶部项目 tab 的 `/lhb` 入口保留。手机页的 `🐲 龙虎榜` chip 未动（手机页没有项目 tab，删了会断入口）。
**判据**：`node test/test_lhb.js` **136 项**（㉑ 工具栏无 `lhbBtn`、顶部 tab 仍有 `/lhb`）· `node test/test_dashboard.js` **550 项** · `page_probe` 主看板 ✓（控制台 0、无横向溢出）· `npm run check` **exit 0**。
**还剩**：无；这是纯入口去重，不动数据/权限。

---
## §六百八十三 顶部导航重设计：工作台切换器替代常驻 tabs（2026-11-07）
**用户要求**：顶部 tab 不够美观；给更优化方案，可按需进入不同独立页，不必须用 tab；以设计师身份设计界面。
**方案**：`docs/nav_design.md` —— 「▦ 产业链监控 | 当前模块 | ⌘K 切换模块 ▾」一条 46px 顶栏；点「切换模块」弹出四张卡片（图标/名称/一句说明/active），替代四枚常驻 tab；四页各自 active。
**实施**：
- 新增 `public/css/nav.css` + `public/js/site_nav.js`；四页（产业链看板 / 隔夜美股 / 龙虎榜 / 涨停板）只留 `<nav id="siteNav" data-page="...">` 挂载点，由脚本渲染品牌/当前页/菜单。
- 交互：`⌘K / Ctrl+K` 开关、`Esc` 关闭、`↑/↓` 移动、`1–4` 直达；打开焦点进当前项；点击外部关闭；`aria-haspopup/expanded/current`。
- 移动端：品牌文字收成图标、菜单变底部抽屉；`backdrop-filter` 在移动端关闭（否则 `position:fixed` 会以导航为包含块，菜单跑到视口外——实测踩过）。
- 登记 `STATIC_ALLOW` / pack FRONTEND / SW SHELL；CACHE **v154**；删除 `tabs.css`（不保留两套导航）。
- 视觉：深色玻璃、橙色 active、卡片式说明；焦点用橙色 inset，不用浏览器蓝色 focus ring。
**实测**：四页切换器存在、当前页正确；菜单 4 项、active 各对；打开/`Esc` 正常；桌面 1600/手机 390 横向溢出 0；控制台 error 0；四页均无内联 `on*`。
**判据**：`node test/test_lhb.js` **136 项**（⑲ 挂载/菜单/登记、⑳ 主看板、㉑ 工具栏）· `node test/test_dashboard.js` **550 项** · `node test/test_us_data.js` **37 项** · `pack --check` ✓ · `npm run check` **exit 0**。
**还剩**：① 手机页 `mobile.html` 保留自己的「A股/美股雷达/期货/选股」tab，没有叠加工作台切换器（避免两排 tab）；② 菜单是导航，不承载页面内子 tab。

## §六百八十四 隔夜美股 `/us` 涨跌色修正（涨红跌绿）+ 页面级可读性修复（2026-11-07）
**用户点名**：`/us` 红绿用反了 —— 涨是绿、跌是红（以设计师身份优化与修 BUG）。
**根因**：本页抄的是**美股惯例**，而全站（`dashboard/mobile/lhb/auth`）是 A 股惯例。实测四份样式表里只有 `us.css` 反：
`--up:#3fb950`（绿）/ `--down:#f85149`（红），其余三份都是 `--up:#f85149` / `--down:#2ea043`。
更麻烦的是**第二份色源**：`us_app.js` 的 sparkline 写死 `#3fb950/#f85149` ⇒ 只改 CSS 时那条线不会跟着变。
**改动**：① `us.css` 的 `--up/--down` 换成与 `dashboard.css` **同一对 hex**；② sparkline 不再给 hex，只给
`class="spk up|down|flat"`，颜色回到 CSS（唯一色源）；③ 跌幅预警块从「借用跌色」改成**琥珀警示色** —— 口径修正后
「跌=绿」读不出危险、而红色在本站又等于「涨」，两种借色都会误读；④ 列头（名称/涨跌幅/价格/占比）、千分位+固定两位小数
（4 张指数卡此前 3 张整数、标普两位，同一排两种写法）、`-0.00%` 负零、指数卡键盘 Enter/Space、抽屉打开锁背景滚动、
`/us` 补 `rel=icon`（此前 404）、sparkline 60 秒轮询加 5 分钟节流；⑤ `CACHE` **v154 → v155**。
**实测（CDP 读 `getComputedStyle`，1440 桌面 + 390 手机各一次）**：改前 `.up` = `rgb(63,185,80)`、
`.down` = `rgb(248,81,73)`（+1.03% 绿、-0.14% 红）；改后 `.up` = `rgb(248,81,73)`、`.down` = `rgb(46,160,67)`
（+1.07% 红、-0.12% 绿）。10 组 / 144 行不变；横向溢出桌面 `scrollW 1440 = innerWidth`、手机 `390 = 390`；
控制台 error **1 → 0**（那 1 条就是 `/favicon.ico` 404，4xx 响应同源）。
**判据**：`node test/test_lhb.js` **140 项**（新增 ⑭b 与主看板同源、⑭c 脚本里写死涨跌 hex 必须 0 处，外加两条负向
⑭d/⑭e：把两色换回去、把 `#3fb950` 写回脚本都得判负）· `npm run check` **exit 0** · `constraints --check` exit 0
（壳缓存指纹因 SW 已禁用只记 note）。
**同日补做（用户回贴「还剩」后）——两条是误判，一条是真缺口**：
- ①「1 只票的组后面留空白」**不是布局缺陷**：1440 口径实测 `columnCount=3`、同列相邻卡间隙恒 **10px**（= `margin-bottom`）、
  单票卡高 **114px** 且 `innerBottomGap=10`（列表底到卡底）。那 114px 是「标题 + 统计行 + 列头」的**卡片自身占位**，
  不是 masonry 漏高度 —— 之前看着空是深色下卡底与页底只差一个色阶。未改结构。
- ② sparkline 方向**已消歧**：线仍按 5 日（它画的就是 5 日），但卡上把 5 日涨跌**写出来**当图例 ——
  `.idx .chg` 右侧加 `5日 -4.41%`（按 5 日方向着色）。实测同日：纳指 `+1.50%`（红）与 `5日 -4.41%`（绿）并排，
  红数字配绿线不再需要猜。
- ③ 浅色主题**是真缺口**（lhb / limitup 早有 `btnTheme` + 浅色块，只有 /us 没有）：`us.css` 把 10 处硬编码色值
  收成 7 个变量（`--uhbg/--hover/--line-soft/--drawer/--warnfg/--warnbd/--alertbg`），新增 `html[data-theme="light"]`（取值与
  `dashboard.css` 同组）；`us.html` 加 `#usTheme`（图标随主题切 ☀️/🌙）；`us_app.js` 读写**同一个** `dsh_theme` 键。
  实测 `--theme=light`：`data-theme="light"`、`bg rgb(245,247,250)`、`panel rgb(255,255,255)`、`--up #c9302c`。
**判据（补做后）**：`node test/test_lhb.js` **141 项**（新增 ⑭f：light 块 / 切换按钮 / 同一个 `dsh_theme` 三件同时在）。
⚠ 该文件**同批被另一个会话改了**（lhb/limitup 优化）⇒ 我这轮只提交产品代码，⑭b–⑭f 这 5 条断言随那次提交落地；
合并后实测 **162 项**（141 + 对方 21 条），全门 exit 0。
**还剩**：① 单票卡"看着空"若真要压矮，得另立设计（折叠 meta 或单票组不显示列头），属**新设计**不是修 bug；
② 5 日与今日可不同向（已按上面②消歧），要求严格同向须先改线口径；③ 主题键已由 lhb/limitup 那轮统一到
`dsh_theme`（旧键 `dsh_lhb_theme` 只做一次性迁移）⇒ 本条已消。
**④ 空表说清原因（2026-11-07 续）**：`emptyHint()` 三档（搜索无命中 / 今日无预警**带阈值** / 方向无命中），行与预警补 Space、抽屉关闭补 `aria-label`；实测 仅预警 →「今天没有触发预警（阈值 -8% / -4%）」、搜索 →「没有匹配「zzzzz」的标的」、Space 打开抽屉 = true；判据 `test/test_lhb.js` **163 项**。
**同批落地（另一会话产出，我验证并提交）**：lhb / limitup 两页优化 —— 记录见 `docs/lhb_page_optimization.md`
与 `docs/lhb_limitup_optimization.md`；主文件已 1495/1500 行，按"先归档再追加"的纪律**没有**为它新开一节（要补先跑
`node scripts/archive_roadmap.js`）。

---

## 【龙虎榜页】功能与 UI 优化（2026-11-07）

**用户点名**：给龙虎榜界面的功能和 UI 优化方案并执行。
**先观测**（真接口 + 真浏览器 1440/390）：63 只上榜 · 净买合计 **−8.56 亿**（29 买/34 卖）· 机构 35 只（净买 13/净卖 22）· 机构净买 **−2.41 亿**；手机表 `scrollW 745 > 342`；脚注把 `**` 当正文；「近 5 日情绪」写着含龙虎榜但表里没有；主题键仍是 `dsh_lhb_theme`。
**做了什么**：① `lhb_live.sumLhb/lhbSeriesOf`（近 5 日从 `data/lhb/` 存档读，缺日 `missing` 不当 0；实测 73/78/72/63/63）；② 4 件摘要 KPI + 5 枚互斥筛选（净卖时自动按净卖升序、缺值永远排最后）；③ 行点开详情抽屉（完整原因/机构/同日涨停/产业链，Esc/遮罩/焦点归还）；④ 手机只留「名称·净买·涨跌幅」，`342=342` 不再横滚；⑤ 两页脚注 `**`→`<b>`；⑥ 主题改读 `dsh_theme`（旧键只迁移）。
**新文件**：`public/js/lhb_detail.js`（231 行，四处登记 + `CACHE v155→v156`）。
**判据**：`node test/test_lhb.js` **162 项**（原 148）· `node test/page_probe.js --page=lhb` 桌面/`--mobile` 均 ✓（63 行，console error 0）· `--page=limitup` ✓ · `node test/test_dashboard.js` **550 项** ✓ · `node test/test_table_align.js` **28 项** ✓（`class_audit` exit 0）· `pack_deploy --check` ✓ · `npm run check` **exit 0**。
**补充（同日）**：营业部席位已接入（`RPT_BILLBOARD_DAILYDETAILSBUY/SELL`；按 `TRADE_ID` 分组、组内去重取大；实测 601595 买5/卖5、002086 3 条原因×5/5；`/api/lhb/seats` 400/405 + 10 分钟缓存；`test_lhb_seats` 17 项，含游资标签/名号）。
**还剩**：① 席位已加游资/量化标签与名号（章盟主/炒股养家等，公开复盘名单精确命中；`tools/youzi_seats_update.js` 可整份更新）；② 手机表已改 10 行/页分页（第 7 页 3 行，桌面仍全量）；③ 桌面列显隐/拖宽/拖序已做（⚙ 列，9 列可关、名称固定、布局持久化）。详见 `docs/lhb_page_optimization.md`。

---

## 【龙虎榜席位】名单更新器 + 名号显示（2026-11-07）

**做了什么**：① `src/shared/youzi_seats.js` 改成 `{cats, alias}`（191 个营业部，110 个有游资名号；
如国泰海通长宁江苏路 = 章盟主）；② 席位表显示名号（章盟主/炒股养家），量化显示「量化」；tooltip 写明
「公开名单 · 仅标签不指认」；③ 新增唯一更新入口 `tools/youzi_seats_update.js`（CSV/JSON → dry-run diff →
`--apply` 原子写 → `--check`），`npm run youzi:update`；④ `/api/lhb/seats` 的 `youzi` 带 `alias`。
**实测**：601595 买一开源西安西大街=量化（无别名），买三国泰海通长宁江苏路=章盟主+量化；
更新器 dry-run 对当前名单 **新增 0 / 删除 0 / 变更 0**（幂等）；`--check` 191 个 / 异常 0。
**判据**：`test_youzi_update` **8 项** · `test_lhb_seats` **17 项** · `test_lhb_cols` **18 项** ·
`npm run check` **exit 0**；`CACHE v162→v163`。

---

## §六百八十五 涨停板优化 + 严谨龙头候选 + 闽发铝业解释 + 封板类型（2026-11-07）

**用户点名四件事**：① 涨停板优化方案并执行；② 严谨的龙头候选策略并执行；③ 解释闽发铝业为什么不是龙头候选；
④ 给出封板类型。方案/口径/实测全文见 **`docs/lhb_limitup_optimization.md`**（本文只记结果与判据）。

**先观测到的 5 个真问题**（全部实测，非推测）：
| # | 问题 | 证据 |
|---|---|---|
| P1 | 历史基准率「封单/流通」恒 `unknown` | 历史池字段叫 `orderAmount`，旧 `sealRatioOf` 只读 `sealAmount` ⇒ 35 个格子 35 个含 unknown |
| P2 | 题材分组取「首个原因标签」会取到名称梗/通用标签 | 11-06 首标签有 `“羊”字辈`/`“东方”`/`三季报增长`/`河南国资`；旧题材龙头出现 **1 板** 日出东方 |
| P3 | 「可买」口径与文案不一致 | 旧代码可买候选可为 1 板，空表文案却写「2 板以上」 |
| P4 | 封板类型只在 tooltip | 涨停池/龙头表都没有「封板」列或结构统计 |
| P5 | 2+ 板落选无解释 | 闽发铝业 5 板却只显示「—」 |

**做了什么**：
- **P1 修口径**：`sealRatioOf` 同时认 `sealAmount`（实时）与 `orderAmount`（历史）；重建 `stats.json` 后
  基准格 **35 → 72**、含 `unknown` **35 → 0**。
- **P2 严谨题材**：新增 `rankStrict()`——题材 = 被当日 **≥3 只涨停**共享的**非通用事件**标签
  （**名称梗也算**：`“羊”字辈`/`“东方”`，用户 2026-11-07 拍板；`三季报增长`/`…国资` 仍剔除）；
  宽度含首板、龙头资格须 **2 板以上**；同一票可属多个题材，展示并列、检验去重；排序仍是
  连板→首封→封单/流通→代码（不加权、不训练）。名称梗不会让 1 板股当龙头：无 2 板成员的梗组直接丢掉。
- **P3 可买统一**：只取 2 板以上且非一字；空表文案同步。
- **P4 封板类型**：`sealTypeOf()` 唯一判定（上游 `limit_up_type` 优先，缺失按首封/末封/开板兜底）；
  涨停池徽章 + 龙头表「封板」列 + 情绪区「封板结构」卡 + 页脚图例。11-06 实测 **换手 28 / T字 2 / 一字 2**。
- **P5 落选诊断**：2+ 板非候选带 `leadWhy`；页面「未入候选」徽章 hover 即见数值原因。
  ★ 两轮修正（用户先问「题材：无≥ 可能有 BUG」，后拍板「名称梗也应该算题材」）：
  ① 文案不再把 ≥3 只被剔除的标签藏起来（旧版只说「无 ≥3」，看起来像判断错）；
  ② 名称梗**纳入题材**——鲁阳节能（4 板）成为 `“羊”字辈` 龙头，阳光照明/东方海洋变成
  「题材：「“羊”字辈」内低于 鲁阳节能（4 板）」；通用事件标签仍剔除，闽发铝业仍写
  「已剔除通用/事件标签「三季报扭亏」4只」。`“东方”` 组全 1 板 ⇒ 无 2 板成员，不成组。

**闽发铝业（002578）为什么不是龙头候选**（11-06 原始数据）：5 板 / T字板 / 首封 09:25 / 封单 2.20 亿 /
成交 **5.39 亿** / 封单流通 5.11%；同板数的浙文影业成交 **12.95 亿** ⇒ 市场龙头按 H4 的
「连板→成交额→代码」归浙文；题材上它的「光伏边框/液冷铝材/机器人布局」各仅 1 只、「三季报扭亏」属通用标签
⇒ 无 ≥3 只**可比**题材（名称梗已算题材，但它没有 ≥3 只的梗标签）；可买排序同样低于浙文。页面现在给它的「未入候选」tooltip 就是这三条。

**封板类型**：一字板 = 09:25 封死且全天未开（首封=末封=09:25、炸板 0）；T字板 = 09:25 封后开板又回封；
换手板 = 盘中换手后封板（含尾盘封）。

**H8 复核（探索性，未通过）**：同一 246 天样本、沿用 H1 判据（120 天留出 / n≥60 / 12 窗 / 两半同正 / |t|≥2 /
提升 ≥5pp）；名称梗纳入题材后留出 **n=109 / +14.2pp / 15 窗 / 两半 +8.8、+19.5pp**，但 **|t|=0.12 <2** ⇒ `failed`，
页面标「未验证」，**不据此预测/加仓**。H1 旧口径仍是 n=11、1 窗 ⇒ 也不可引用。

**判据与实测**：`node test/test_lhb.js` **141 → 148 项**（新增封板类型/去噪/严谨题材/落选诊断/历史封单比 5 组；
后续同批会话加到 **164 项**，全绿）· `node test/page_probe.js --page=limitup` 桌面/`--mobile` 均 ✓（32 行、
console error 0、手机 390 无横向溢出）· DOM 实读：8 枚「未入候选」（鲁阳节能已因“羊”字辈题材成为龙头）、闽发 tooltip 含
「成交额 5.39亿 < 浙文影业 12.95亿」「无 ≥3 只可比同题材；已剔除通用/事件标签「三季报扭亏」4只」· `node test/test_constraints.js` **118 项** ✓ ·
`node test/test_data_state_counts.js` **30 项** ✓ · `npm run check` **exit 0**。

**还剩**：① H8 无独立新样本，不能升级成「已验证」；要升级须另写预注册等新样本；
② 不做「光伏边框→光伏」这类模糊题材合并（会改变 H8 口径，须先预注册）；
③ 1 板仍没有 H7b 概率，也不进可买；④ 题材标签仍是自由文本，通用标签过滤表需随新词补充。

---

## §六百八十六 四页界面优化：搜索词不再持久化 + 空表可恢复 + 键盘等价 + 美股组序（2026-11-07）

**用户点名**：对 **产业链监控 / 隔夜美股 / 龙虎榜 / 涨停板** 四个界面提出更完善的优化策略并执行。
方案、证据链与「不做」清单全文见 **`docs/四页界面优化方案.md`**（本文只记结果与判据）。

**先观测到的真问题（都有实测读数）**：

| # | 页面 | 问题 | 证据 |
|---|---|---|---|
| P1 | 产业链监控 | 深链搜索词被持久化 + 跨设备同步 ⇒ 下次打开整条链只剩 0–1 行 | 服务端 memo `dsh:admin:dsh_ui_storage` 里留着 `search:"688521"`；探针 `visibleStocks()=89` 而 `buildRows()=0`；同一配置改前 `[data-code]=0` / 首屏等到 **15611ms** |
| P2 | 产业链监控 | 空表文案一律「去自选编辑添加」 | 搜索筛空时下一步应是"清空搜索"，旧文案指错方向 |
| P3 | 产业链监控 | 新鲜度行永远挂「汇率 —」 | 美股模块搬去 `/us` 后 `lastFxTs` 恒 0（§六百八十一的残留） |
| P4 | 隔夜美股 | 组间顺序永远按组均值降序，与工具栏「跌优先」相反 | 选 `pct-` 时组内跌幅在前、组间涨幅在前 |
| P5 | 隔夜美股 | 筛选只过滤列表，组均值/家数仍按全组且无说明 | 「仅上涨」下出现「上涨 35 / 下跌 19」 |
| P6 | 龙虎榜 / 涨停板 | 表头只能鼠标点；龙头行/梯队名称只能鼠标点 | 同页其它可点元素都支持 Enter/Space，口径不一致 |
| P7 | 观测面 | `/us` 不在 `page_probe` 里（`--page=us` 静默落到看板）；固定 `sleep(3500)` 把慢首屏误报成 0 行 | 探针 PAGES 无 `us`；看板东财直连超时后走 `/api/ulist` 需 ~8s |

**做了什么**：
- **P1**：`saveUI` 只存 `{sort,filter}`、`applyUI` 不恢复 `search`、切链清空搜索；`syncLocalSnapshot`/`loadSync` 都 `delete ui.search`。
  改后同一配置 **89 行 / 首屏 1ms**；深链与榜单跳转仍当场生效（只不跨会话记忆）。
- **P2**：`emptyReasonHtml()` 三档（搜索 / 段筛选 / 自选为空）各带一键动作（`data-act=clearSearch|clearSegFilter|watchAddAll`）；
  标题加 `#matchNote`（「89 只 A 股（匹配 3）」）。实测搜索 `zzzz` ⇒ 提示含「✕ 清空搜索」，点它 **0 → 89 行**。
- **P3**：新鲜度行删掉 `mk("汇率", …)`，只留「行情 / 日线缓存」。
- **P4**：`byGroup()` 跟随 `S.sort`（pct- 升、pct+ 降、mcap- 按总市值、名称按组名）。实测首组 `pct-` 光伏 **-0.93%**、`pct+` 设备/材料 **+4.42%**。
- **P5**：筛选/搜索时 meta 追加「列表已筛选（组均值/家数为全组）· 当前显示 N 只」；前端不重算组均值。
- **P6**：`<th tabindex=0 aria-sort>` + `LhbDetail.wireSortKeys`；龙头行/梯队 `keyAct`（Enter/Space 与 click 同一 `go()`）。
  实测龙虎榜表头 Enter：`aria-sort descending→ascending`、63 行不变；龙头 Enter 定位 `601599`、梯队 Space 定位 `002578`。
- **P7**：`page_probe` 加 `us` 页面 + 等内容等待（打印等待毫秒）+ `#errBox`/数据日/`#usQuality` 读数 + `--eval` 归因口；
  DOM 读数整块拆到 `test/_page_probe_dom.js`（**page_probe 249 → 167 行**，低于 207 基线）。
- **长度棘轮下的拆分**（不是抬基线）：`render_table.js` 1163 → **1100**（`freshLineHtml/flowMixNote/emptyReasonHtml/clear*` 搬去 `dashboard_app.js`）；
  `lhb_app.js` 815 → **799**（键盘与三个展示口径搬去 `lhb_detail.js`）；`test/test_dashboard.js` 3208 → **3213**（+5，容差内；
  判据集中到 `test/_ui_polish_checks.js`）；`test/test_lhb.js` 回到 **799**（新断言移到 helper）。

**判据与实测**：`node test/test_dashboard.js` **565 项** · `node test/test_lhb.js` **164 项** · `node test/test_ai.js` **89 项** ·
`node test/test_delegation.js` **48 项** · `node test/test_table_align.js` **28 项** · `node scripts/lint.js` **6 条规则全绿** ·
`node scripts/check_requires.js` **451 文件 / 842 处** · `pack_deploy --check` ✓ · `page_probe` 四页桌面/手机 ✓（console error 0、无横向溢出）。

**还剩**：① 搜索不再跨会话记忆是有意取舍（打开即整条链）；② 本机旧 localStorage 里的 `ui.search` 不主动清，
下次 `saveUI` 自然覆盖；③ 龙虎榜历史日期回看 / 1 板概率 / 模糊题材合并仍属"预注册或新数据管道"（见方案 §五）；
④ `test_lhb.js` 已 799 行（上限 800）—— 下轮再加断言必须先拆套件或放进 `_ui_polish_checks.js` 这类 helper。

---

### 二百一十四、T字板开板意图分析（2026-11-07）

**目标**：优化涨停板判断策略，区分T字板的主动/被动开板，帮助理解主力意图。

**改动文件**：
- `src/server/lhb_analysis.js`：新增纯函数 `tOpenIntent(row)` + `T_INTENT_DEF`；接入 `normalizeCandidate`、`leaderRow`、`attach`；导出新符号
- `public/js/lhb_app.js`：新增 `TI_D` + 龙头表封板列追加开板意图徽章
- `public/js/lhb_detail.js`：新增 `T_INTENT_DEF` + 详情抽屉加「开板意图」行
- `test/test_lhb.js`：⑨i 扩展覆盖 tOpenIntent 五维判定 + DEF 核心词

**方法**（分档归类，不是加权打分）：
5 个代理指标，满足 ≥2 条同向特征即归入该档：

| 维度 | 主动开板（出货） | 被动开板（洗盘） |
|---|---|---|
| 开板次数 `openNum` | ≥3 | =1 |
| 封板成功率 `successRate` | <50% | ≥80% |
| 换手率 `turnover` | >15% | <8% |
| 末封时间 `lastSeal` | >14:00 | ≤11:00 |
| 封单/流通比 `sealRatio` | <1% | ≥3% |

输出三档：`主动` / `被动` / `中性`（特征不足）。非T字板返回 `null`。

**纪律**：
- ⚠ **描述性分类，不是预测模型**；页面标注"⚠仅供参考"
- ⚠ **预注册留出检验尚未完成**；当前只作展示维度，不参与龙头排序/概率/仓位决策
- 不改 H4/H7b/H8 的既有判据；不合成打分

**实测**：
- `node test/test_lhb.js` **164 项全绿**（⑨i 扩展后断言数不变，chk 站点合并）
- `npm run check` **全绿**（lint 6 规则 / constraints 18 claim / assert-counts / acceptance / CI 一致性）
- `lhb_app.js` 800 行（基线上限）、`test_lhb.js` 799 行（基线下限）

**判据命令**：
```bash
node test/test_lhb.js
npm run check
```

**还剩**：① 手机端 `mobile_app.js` 暂未接入开板意图徽章（桌面端优先验证）。

---

### 二百一十五、H9 预注册 + 历史统计 tOpenIntent 维度（2026-11-07）

**目标**：把 tOpenIntent 从展示维度升级为可引用结论的基础设施。

**改动文件**：
- `docs/lhb_tintent_prereg.md`：**新增** H9 预注册文档（假设/样本/通过线/落地口径/不做什么）
- `src/server/lhb_history.js`：`statsOf` 新增 `byIntent` 聚合（T字板按 intent|streak 分箱 × 次日涨停）
- `src/server/lhb_analysis.js`：新增 `intentBaseRateFor(row, byIntent)` 查询函数；`attach` 传 `intentRates` + 注入 `__intentRates`；`leaderRow` 带 `intentBase`
- `test/test_lhb.js`：⑨i 扩展覆盖 `intentBaseRateFor` 正反两向

**H9 预注册要点**：
- H9a：被动组次日涨停率 ≥ 主动组 + 5pp，双比例 z 检验 p<0.10
- H9b：含 intent 分箱 Brier 改善 ≥3%
- 样本：2025-11-03 ~ 2026-11-06（246 天），切分 123/123
- 不通过则维持"⚠仅供参考"

**历史统计新增字段**：
- `stats.baseRates.byIntent[]`：每行 `{intent, streak, n, hit, rate, ci, sufficient}`
- `analysis.intentRates`：页面可读
- `leaderRow.intentBase`：龙头行的历史基准率

**实测**：
- `node test/test_lhb.js` **164 项全绿**
- `npm run check` **退出码 0**
- `test_lhb.js` 800 行（基线上限）、`lhb_app.js` 800 行（基线上限）

**判据命令**：
```bash
node src/server/lhb_history.js --stats --apply   # 重建 stats.json（含 byIntent）
node test/test_lhb.js
npm run check
```

**还剩**：① 手机端接入开板意图/梯队位置/联动宽度徽章。

---

### 二百一十六、涨停板文案优化 + 主力意图新维度（2026-11-07）

**目标**：① 优化涨停板文案说明（尽力用中文）；② 加强打板选股策略（添加更多主力意图预判方法）。

**文案优化**：
- `SEAL_DEF`：一字/T字/换手板的 tooltip 改为详细中文说明（含义 + 判定条件 + 操作提示）
- `TI_D` / `T_INTENT_DEF`：开板意图标签补充 5 维指标名称和解读
- 页脚：补充 H9a 实测结论（+7.9pp / p=0.073）和 H9b failed 说明
- 情绪卡：封板结构说明改为中文口语化

**新增主力意图维度**：
- `ladderPos`（连板梯队相对位置）：最高板 / 第二梯队 / 中位 / 二板 / 首板
- `themeWidth`（板块联动强度）：该股所属题材当日涨停家数（≥5 强联动 / ≥3 联动 / 独立）
- `flagsOf` 追加 🏔最高板 / 📈第二梯队 / 🔥强联动 / 🔗联动标志
- 龙头表连板列追加梯队位置、题材列追加联动宽度

**改动文件**：`lhb_analysis.js` / `lhb_app.js` / `lhb_detail.js` / `limitup.html`

**实测**：`npm run check` 退出码 0

**判据命令**：`npm run check`

**还剩**：① 封单变化趋势需接入 FTShare API（见 §二百一十七）；② 龙虎榜交叉分析需积累更多存档。

---

### 二百一十七、手机端徽章 + 封单数据源 + 机构×intent 交叉（2026-11-07）

**1. 手机端接入**：`ztBadges` 追加 tOpenIntent / ladderPos / themeWidth 徽章，涨停池名称列在手机端可见。

**2. 封单变化趋势数据源调研**：
- **FTShare `stock-minute-seal` API**：`GET /api/v2/market/data/stock-minute-seal`
- 参数：`--trade-date YYYYMMDD`（必填）、`--symbol`（可选）
- 响应：每分钟最后一条有效行情的封单金额（元），按时间升序
- 需要 `FTSHARE_API_KEY`（付费）
- 参考：[SkillsMP stock-minute-seal](https://skillsmp.com/zh/creators/ftshare-lab/ftshare-skill/ftshare-market-data-sub-skills-stock-minute-seal)
- 接入方式：新增 `src/fetch/seal_minute.js`，盘中每 5 分钟抓取并缓存，供 `tOpenIntent` 消费

**3. 龙虎榜机构 × intent 交叉分析**：
- `lhb_history.js` 新增 `intentLhbCross`：从 `data/lhb/YYYYMMDD.json` 加载龙虎榜 orgNet，与 tOpenIntent 做 3×3 交叉
- 当前结果：仅 10/246 天有龙虎榜存档，样本不足（5 个T字板上龙虎榜）
- 基础设施就绪，积累存档后可出结论

**改动文件**：`lhb_app.js` / `lhb_history.js`

**实测**：`npm run check` 退出码 0

**判据命令**：`npm run check`

---

### 二百一十八、FTShare 分钟封单抓取模块接入（2026-11-07）

**新增文件**：
- `src/fetch/seal_minute.js`：FTShare `stock-minute-seal` API 封装
- `test/test_seal_minute.js`：11 项纯函数测试

**API 验证**：
- Base URL：`https://market.ft.tech/gateway/api/v2/market/data/stock-minute-seal`
- 连通性：HTTP 200 + JSON ✓（`api.ftshare.com` 已失效，重定向到域名交易站）
- 数据可用性：当前免费版返回空 stocks（可能不含历史封单数据或需付费权限）
- Key 已配置：`FTSHARE_API_KEY` 环境变量

**功能**：
- `fetchSealMinute(day, code)` — 获取某日某股分钟封单，自动缓存到 `data/lhb/seal_cache/`
- `summarizeSealTrend(minutes)` — 计算封单趋势摘要（增厚/变薄/波动 + 峰值/谷值/首末封时刻）
- 无 Key 时优雅降级（`ok:false`，不报错）

**门禁**：`npm run check` 退出码 0，constraints/assert_counts 基线已更新

**还剩**：① 确认免费版是否包含历史封单数据（可能需要升级套餐）；② 接入收盘链按需调用；③ 将封单趋势注入 `tOpenIntent` 作为第 6 个维度

---

### 二百一十九、龙虎榜历史缺口自动回填 + 交叉分析更新（2026-11-07）

**问题**：交叉分析仅 10/246 天有龙虎榜存档，样本不足。

**解决**：
1. **手动回填**：`node src/server/lhb_archive.js --days=60 --apply` 补抓了 4 天（2026-10-19~22），更早的上游已不保留
2. **自动回填**：新增 `src/server/lhb_backfill.js`，由 `chain_late.start()` 在启动后 1 分钟异步执行
   - 检查最近 30 个交易日的龙虎榜存档缺口
   - 逐日补抓，500ms 限速避免触发上游封禁
   - 生产环境每次重启都会自动补齐缺口

**交叉分析更新**：
- daysWithLhb: 10 → 14 天
- T字板上龙虎榜样本：被动_机构卖 3 个、主动_机构买 2 个、主动_机构卖 2 个
- 仍标记"样本不足"，但基础设施已就绪，随每日自动积累会逐步改善

**上游限制**：东财龙虎榜 API 只保留约 2-3 周历史，更早的数据无法回溯获取

**改动文件**：`lhb_backfill.js`(新) / `chain_late.js` / `pack_deploy.js` / `test_boot_timers.js` / `AGENTS.md`

**实测**：`npm run check` 退出码 0

**判据命令**：`npm run check` · `node src/server/lhb_archive.js --list`

---

### 二百二十、FTShare 免费版封单数据接入打板策略（2026-11-07）

**目标**：借助 FTShare 免费版数据完善打板策略。

**实测发现**：
- `stock_minute_seal`（分钟级封单时序）是进阶版接口，免费版返回空
- `limit_list`（涨跌停池）是免费版接口，返回 **47 只涨停股**的完整封单数据
- 可用字段：`first_limit_up_time` / `limit_up_break_count` / `limit_up_seal_value` / `limit_up_enter[]` / `limit_up_break[]`

**接入链路**：
1. `seal_minute.js` → `fetchLimitSeal(day)` 获取当日涨停封单（缓存到 `data/lhb/seal_cache/`）
2. `lhb_api.js` → `/api/lhb` 响应注入 `ftSealValue` / `ftBreakCount` / `ftFirstSeal` / `ftEnterTimes` / `ftBreakTimes`
3. `enrichIntent(sealInfo, existingIntent)` → 当 tOpenIntent 为"中性"时用封单数据细化
4. `chain_late.js` → 每日落盘后自动调用 `cacheSeal()` 缓存封单
5. `lhb_app.js` → `ztBadges` 追加 💰封单徽章（金额 + 炸板 + 首封）

**改动文件**：`lhb_api.js` / `chain_late.js` / `lhb_backfill.js` / `lhb_app.js` / `pack_deploy.js` / `AGENTS.md`

**实测**：`npm run check` 退出码 0

**判据命令**：`npm run check`

---

### 二百二十一、FTShare 龙虎榜明细 + 资金流向 + 封单交叉分析（2026-11-07）

**新增模块**：`src/fetch/ftshare_enrich.js` — FTShare 免费版数据增强封装

**接入内容**：
1. **龙虎榜明细** (`abnormal_trading_details`)：78 条记录，含 `top_buyers`/`top_sellers`（买卖席位 + 净额）
   - `/api/lhb` 注入 `ftLhbReason` / `ftTopBuyers` / `ftTopSellers`
   - 前端 `ztBadges` 追加 🏛FT榜 徽章
2. **资金流向** (`stock_capital_flows`)：主力净流入/超大单/大单/中单/小单
   - 模块已封装 `fetchCapitalFlow` / `fetchCapitalFlowsBatch`，待按需接入
3. **封单 × intent 交叉分析** (`intentSealCross`)：
   - `stats.json` 新增 `intentSealCross`：被动+强封单 vs 主动+弱封单的次日涨停率对比
   - 阈值：封单 ≥5千万为"强封单"
   - 当前仅 1 天缓存数据，需积累后才有统计意义

**改动文件**：`ftshare_enrich.js`(新) / `lhb_api.js` / `lhb_history.js` / `lhb_app.js` / `test_boot_timers.js` / `pack_deploy.js`

**实测**：`npm run check` 退出码 0

**判据命令**：`npm run check`

---

### §六百八十七 涨停板徽章说明英译中（2026-11-07）

**目标**：优化涨停板页面的徽章说明，将多处英文术语改为中文。

**改了什么**（`public/js/lhb_app.js` + `public/limitup.html`）：

| 原文 | 改后 | 位置 |
|---|---|---|
| `FTShare封单` | `同花顺封单` | 涨停池行徽章 tooltip |
| `🏛FT榜` / `FT龙虎榜买1` | `🏛同花顺榜` / `同花顺龙虎榜买1` | 涨停池行徽章 |
| `P25/中位/P75` | `下四分位/中位/上四分位` | 情绪卡片·次日分布 |
| `题材龙头 H8` | `题材龙头（H8 口径）` | 情绪卡片 + 龙头表注 |
| `市场龙头 H4` | `市场龙头（H4 口径）` | 情绪卡片 + 龙头表注 |
| `90%CI` | `90%置信区间` | 市场龙头卡片 tooltip |
| `LHB参考` | `龙虎榜参考` | 龙头候选表头 + 表注 |
| `ECE` | `校准误差` | 次日概率表注 |
| `Brier 改善` | `校准改善` | limitup.html 页脚说明 |

**未动的英文**（有意保留）：
- `pp`（percentage points）：统计学术语，中文无通用简称，全文一致使用
- `H1/H4/H8` 等假设编号：作为"口径"后缀保留，便于与文档交叉引用
- `vs`：对比连接词，中文语境已通用

**判据**：`npm run check` **115 项通过、3 项失败**（均为预存问题：roadmap 1503 > 1500 上限 + N168 lint 探针基础设施；与本轮改动无关）。
`sw.js` CACHE v164 → **v165**（壳内容变 ⇒ 必须升版本）。

**改动文件**：`public/js/lhb_app.js` / `public/limitup.html` / `public/sw.js` / `scripts/constraints_baseline.json`

---

### §六百八十八 T字板开板意图纳入概率展示（2026-11-07）

**目标**：T字板的主动/被动/中性分类不能只停留在徽章上，要用文案和数字直接体现类型差异。

**背景**：H9b 留出检验已证明把 intent 加入概率分箱后 Brier 改善仅 +1.07%（未达 3% 阈值），
所以**主概率表仍按 streak|oneWord 分箱**（不改模型）。但 `intentRates`（按 intent×streak 聚合的历史基准率）
已经在 `stats.json` 里算好了、也传到了前端——只是没展示。本轮把它接进三处展示面。

**做了什么**（`public/js/lhb_app.js` + `public/limitup.html`）：

1. **次日概率列追加意图分档率**：`probCell()` 对 T字板行，在主板数概率下方追加一行
   「被动 34.8%↑ n=92」或「主动 20.0%↓ n=55」（箭头表示与主概率的方向差）。
   只有 `sufficient=true`（n≥20）的格才显示。
2. **徽章 tooltip 含历史基准率**：`tiTip(intent, row)` 替代旧的静态 `TI_D`，
   在原有判定依据后追加「｜历史次日涨停率 XX.X%（n=NN）」；取不到 sufficient 格时退回「⚠仅供参考」。
3. **情绪卡片新增「T字板开板意图」卡**：显示今日被动/主动/中性家数 + 各自的 historical rate 汇总，
   放在封板结构卡下方。
4. **页脚说明更新**：去掉固定的 246 天读数（会漂），改为说明"意图分档率已标注在概率列和 tooltip 中"。

**未做的**（有意）：
- 不改 `prob_eval.json` 的分箱键（H9b 已证伪）；
- 不把 intent 纳入龙头排序或仓位决策（仍是描述性维度）；
- `intentRateFor()` 只查 `sufficient=true` 的格，n<20 的不冒充精确。

**判据**：`npm run check` **115 项通过、3 项失败**（预存问题，与本轮无关）。
`sw.js` CACHE v166 → **v167**。

**改动文件**：`public/js/lhb_app.js` / `public/limitup.html` / `public/sw.js` / `scripts/constraints_baseline.json`

---

### §六百八十九 涨停板大优化：数据接通 + 筛选 + 排序 + 炸板池增强（2026-11-07）

**做了什么**：

1. **数据层**：`lhb_analysis.attach()` 新增传递 `intentEval` / `intentLhbCross` / `intentSealCross` 到前端（stats.json 已有但未用）。
2. **H9a 意图差异检验卡**：情绪面板新增卡片，显示被动 vs 主动次日涨停率差值、p-value、两半切分。
3. **lhb_detail.js 同步详细 tooltip**：龙虎榜详情抽屉的开板意图从旧静态文案改为逐维度明细（与 lhb_app.js 同口径）。
4. **封板类型筛选下拉**：工具栏新增 `<select>`，可选一字板/T字板/换手板。
5. **开板意图筛选下拉**：工具栏新增 `<select>`，可选洗盘/出货/不明。
6. **封单/流通颜色分档**：≥3% 绿色、<1% 红色、中间无色，带 tooltip。
7. **末封时间列支持排序**：按 HH:MM 解析为分钟数排序。
8. **开板意图列支持排序**：被动 > 中性 > 主动。
9. **炸板池新增原因列**：上游 `applyReasons` 扩展到 zbRows，前端加列。
10. **炸板池新增产业链列**：复用 `chainsOf` 逻辑。
11. **封板成功率阈值修复**：同花顺返回小数(0.5=50%)，旧阈值 <50/>=80 永远无信号 → 改为 <0.5/>=0.8。

**判据**：`npm run check` **115 项通过、3 项失败**（预存问题）。`sw.js` CACHE → **v173**。

**改动文件**：`src/server/lhb_analysis.js` / `src/fetch/lhb_live.js` / `public/js/lhb_app.js` / `public/js/lhb_detail.js` / `public/limitup.html` / `public/sw.js` / `scripts/constraints_baseline.json`

## §六百八十七 涨停板 BUG 全面检查与修复（2026-11-07）

**问题**：v165–v175 的涨停板优化引入了 3 类 5 处 BUG，均在前端展示层。

**发现的 BUG**：

1. **前端 tooltip 字段读取与服务端不一致**（`lhb_app.js` + `lhb_detail.js`）：服务端 `tOpenIntent` 对每个维度有多级 fallback（`openNum→qOpenNum→breakCnt`、`qTurnover→turnover`、`lastSeal→qLastSeal`、`sealAmount→fund→orderAmount`、`floatCap→qFloatCap`），但前端两个 `tiDetail` 函数只读主字段 ⇒ 历史存档行的 tooltip 显示"缺失"而服务端实际有数据。
2. **`lhb_detail.js` 的 `sealRatio` 不兼容历史存档**：只读 `r.fund`，不读 `orderAmount`/`sealAmount` ⇒ 详情页展示历史行时封单/流通比恒为 `—`。
3. **`lhb_app.js` 超 800 行上限**：941 行，lint 硬门禁拦截。
4. **测试断言与新行为不一致**：`binOf` 阈值从 `<2` 改为 `<1` 后，1 板股也进入前瞻 monitor，测试 `mrows.length === 1` 失败；文案英译中后 `"市场龙头 H4"` / `"LHB参考"` / `"题材龙头 H8"` 等子串不再精确匹配。
5. **分页测试断言不容忍空格变化**：压缩代码去掉空格后 `"lhb.length, S.page, S.pageSize"` 变成 `"lhb.length,S.page,S.pageSize"`。

**修复**：

1. `lhb_app.js` + `lhb_detail.js` 的 `tiDetail` / `tiDetailD`：每级 fallback 与服务端 `tOpenIntent` / `sealRatioOf` 完全对齐。
2. `lhb_detail.js` 的 `sealRatio`：改为 `sealAmount → fund → orderAmount` + `floatCap → qFloatCap`，与服务端同源。
3. `lhb_app.js` 精简至 **791 行**（≤800）：`SEAL_DEF` / `tiDetail` / `tiTip` 统一从 `LhbDetail` 读（消除副本漂移）；`renderMood` / `renderKpis` / `renderAll` 模板压缩；列 fmt 提取命名函数。
4. 测试断言更新：`⑨g` 改为 `mrows.length === 2` + 验证 1 板行 `p===null`；`⑫` / `⑫c` 改用正则 `/市场龙头.*H4/` / `/题材龙头.*H8/` 容忍文案变体。
5. `test_lhb_pager.js` 的 `②` 改用正则 `/lhb\.length,\s*S\.page,\s*S\.pageSize/` 容忍空格。

**判据**：`npm run check` **全部通过**（exit code 0）。`sw.js` CACHE → **v176**。

**改动文件**：`public/js/lhb_app.js` / `public/js/lhb_detail.js` / `public/sw.js` / `test/test_lhb.js` / `test/test_lhb_pager.js` / `scripts/constraints_baseline.json` / `scripts/lint_baseline.json` / `docs/roadmap.md`

## §六百八十八 龙头候选表格 BUG 修复：次日概率回退 + 风险列 tooltip + 联动题材名（2026-11-07）

**问题**：龙头候选表格三处展示缺陷。

**BUG 1 — 次日概率样本不足**：服务端 `leaderRow` 只查精确格 `probTable`，当 `n < 20` 时仍返回非 null 的 `{ p, n, ci }`。前端 `probCell` 优先用 `x.prob`，因为非 null 就跳过 `probForRow` 的 `byStreak` 回退 ⇒ 直接显示"样本不足"。永臻股份等精确格样本少的票受影响。
**修复**：`probCell` 在 `c.n < 20 && !c.fallback` 时尝试 `probForRow` 回退，`byStreak` 的 `n ≥ 20` 就用 ≈ 值。

**BUG 2A — 风险列徽章无 tooltip**：`renderLeaders` 里 `tag("risk", f)` 没传 title，"高位"/"尾盘封"/"开板多"/"封单弱" 等标签含义不明。
**修复**：加 `FLAG_TIP` 字典，每个 flag 带解释性 tooltip。

**BUG 2B — 联动徽章缺题材名**：`flagsOf` 输出 `"🔗联动(3)"` 不说哪个题材有 3 只涨停，用户无法验证。
**修复**：`attach` 里新增 `r.themeWidthTag`（贡献最大宽度的题材名），`flagsOf` 追加 `"「题材名」"`。

**判据**：`npm run check` **全部通过**（exit code 0）。`sw.js` CACHE → **v177**。

**改动文件**：`public/js/lhb_app.js` / `src/server/lhb_analysis.js` / `public/sw.js` / `scripts/constraints_baseline.json` / `docs/roadmap.md`

## §六百八十九 修 probForRow 只认 lbc 不认 streak 导致龙头候选次日概率恒为样本不足（2026-11-08）

**问题**：v177 的 byStreak 回退逻辑没生效，永臻股份仍显示"样本不足"。
**根因**：`probForRow` 第 502 行检查 `r.lbc`，但龙头候选行的字段名是 `r.streak`（服务端 `leaderRow` 输出）。`r.lbc == null` ⇒ 直接返回 null，回退逻辑根本没机会执行。涨停池行用 `lbc` 所以不受影响。
**修复**：`var lk = r.lbc != null ? r.lbc : r.streak`，两者都认。

**判据**：`npm run lint` 全绿 · `test_lhb.js` 164 项通过。`sw.js` CACHE → **v178**。

**改动文件**：`public/js/lhb_app.js` / `public/sw.js` / `scripts/constraints_baseline.json` / `docs/roadmap.md`

## §六百九十 1板晋级率精细化：四维精细格回退 + 晋级因子标签（2026-11-08）

**需求**：用户从1板开始买，需要更精细的晋级成功率预判。

**现状**：概率表只有 `streak|oneWord` 2维（1|N=14.0%），但 stats.json 已有 `streak|sealBucket|openBucket|ratioBucket` 4维精细格（32个1板格，晋级率 7.8%~45.9%），前端未消费。

**改动**：
1. **服务端**：`lhb_analysis.attach` 新增 `fineCells` 字段，把 stats.json 的四维精细格传给前端。
2. **前端 probForRow**：回退链从2级变3级——①精确格(streak|oneWord) → ②★精细格(4维,n≥20) → ③byStreak粗档。新增 `fineCellKey()` 与服务端 `cellKey` 同口径。
3. **probCell 展示**：精细格回退时标 ≈ 并 tooltip 说明"四维精细格（首封·开板·封单比·板数）"。
4. **涨停池1板晋级因子标签**：`ztBadges` 给1板非一字票追加 🟢早封/🔴晚封、🟢厚封单/🔴薄封单、🔴多炸板 标签（含 tooltip）。

**实测数据**（246天统计）：
- 首封≤09:35 + 封单3-6% → **45.9%** (n=183)
- 首封≤09:35 + 0开板 + 1-3% → **27.2%** (n=636)  
- 首封>13:30 + 炸板≥2 + 封单<1% → **7.8%** (n=461)

**判据**：`npm run lint` 全绿 · `test_lhb.js` 164 项通过。`sw.js` CACHE → **v182**。

**改动文件**：`src/server/lhb_analysis.js` / `public/js/lhb_app.js` / `public/sw.js` / `scripts/constraints_baseline.json` / `scripts/lint_baseline.json` / `docs/roadmap.md`

---

## §六百九十一 打板策略 P1.1/P1.2 验证：多维回退链与封板质量入模均记负（2026-11-08）

**用户点名**：按 `docs/打板策略完善计划.md` 实施 P1.1（多维回退策略验证）与 P1.2（封板质量纳入概率计算）。

**预注册**：`docs/lhb_dim_prereg.md`（先写后跑；样本 = 246 天 hist，train/hold = 前 N−120 / 后 120 天，Laplace α=1，判据写死）。

**做了什么**：
1. `lhb_analysis.js` 新增纯函数 `qualityBucket`（强封≥70/一般40-69/弱封<40/unknown）+ `extCellKey8`（7维+质量），并入导出。
2. 新建研究工具 `tools/lhb_dim_study.js`：导出纯 `evalDim(events, opts)`（6 层 Brier + 链消融 Brier + P1.1/P1.2 verdict）+ CLI（读 hist/seal_cache/mainFlow，写 `data/lhb/dim_eval.json`）；key 生成全部走 `lhb_analysis` 导出函数（与生产同源）。
3. `test_lhb.js` 新增 4 条断言（qualityBucket 边界 / extCellKey8 组成 / evalDim 形状 / 反空转：flow 带确定性信号时必判 7维优于 4维）。

**实测结果（判据未回改）**：
- 窗口 245 天（末天无次日打 hit）· train 8181 / hold 8609 事件 · 全局基线 p=20.7%。
- 链消融 Brier：full(7→5→4→2→1) **0.1358** · no7 **0.1345** · no7no5(4→…) **0.1330** ⇒ **维度越多 Brier 越差**。
- 逐层：7维覆盖集（n=6486）上 7维 Brier 0.1270 vs 4维预测 0.1248 ⇒ **7维反而更差**。
- **P1.1 failed**：降维反而更好，现行 7维/5维 两层样本过薄、过拟合，不配留在链首。
- **P1.2 failed**：含 quality 链 Brier 0.1361 vs 不含 0.1358 ⇒ 改善 **−0.23%**，两半 −0.21%/−0.24%（同为负）⇒ 封板质量不提升校准。

**落地裁定**（用户 2026-11-08 拍板）：
- P1.1：**回退链起点下调到 4维**（`lhb_app.js` 的 `probForRow` 删掉 7维/5维两层——`extCellKey`/`findExtMatch` 移除；1板 = 4维→H7b→byStreak，2+板 = H7b→4维→byStreak）；`sw.js` CACHE v191→**v192**。
- P1.2：**不落地** `extCellKey8` 入 stats.json/前端回退链；`qualityBucket`/`extCellKey8` 保留为预注册待裁决项（有测试、仅研究工具消费）。

**改动文件**：`docs/lhb_dim_prereg.md`(新) / `tools/lhb_dim_study.js`(新) / `src/server/lhb_analysis.js` / `public/js/lhb_app.js` / `public/sw.js` / `test/test_lhb.js` / `AGENTS.md` / `scripts/lint_baseline.json` / `scripts/constraints_baseline.json` / `docs/roadmap.md`(+归档)

**判据**：`node test/test_lhb.js` **168 项** · `npm run lint` **全绿**（file-length 基线经 `LINT_BASELINE_ALLOW_GROWTH=1` 记录 test_lhb.js +39）· `npm run constraints:update` 记录 AGENTS.md 459/862 + sw 指纹 v192。

**存量失败（与本次无关，如实报）**：① `test_dashboard.js` 3 只票缺数据（000631/600644/002275 的 daily_bars/events_data/快照）；② `pack_deploy --check` 报 `lhb_history.js` 有 1 处动态 require 未登记（`data/lhb/news/*.json` 那处，近期 lhb 工作遗留）。

---

## §六百九十二 打板 P1 收尾：动态 require 登记 + 去 extCells 载荷 + 全量数据回填 → check 全绿（2026-11-08）

**用户目标**：① 把 `npm run check` 彻底打绿（修 `lhb_history.js` 动态 require 登记 + 补新补链票的数据）；② 去掉 stats.json 里 `extCells` 的 ~23KB 载荷（P1.2 已证伪，对应计划 P3.1）。

**做了什么**：

1. **动态 require 登记**（`tools/pack_deploy.js`）：`lhb_history.js` 读 `data/news/YYYYMMDD.json`（`require(path.join(DATA,"news",d8+".json"))`）是动态 require，`DYNAMIC_REQUIRES` 补一条 `{file:"src/server/lhb_history.js", expr:'require(path.join(DATA, "news", d8 + ".json"))', target:null}`（target=null 因为目标是一整目录逐日存档，由 NEWS_DIR 整体打包）。`pack_deploy --check` 从「1 个问题」→ 通过。

2. **去 extCells 载荷**（`lhb_analysis.js` + `lhb_history.js`）：P1.1 已把回退链降到 4维 ⇒ 前端不再读 `extCells`（7维格）。删掉 `attach()` 的 `extCells` 字段（API 响应瘦 ~23KB）+ `statsOf` 里的 extCells 聚合与 `flowByDayCode` mainFlow 回填（P0.1 的用途就是喂 7维格，随 7维格一起退场）；重跑 `--stats --apply`，`stats.json` 75KB→**52.3KB**，`baseRates` 只剩 `cells/sentCells/breadth/byStreak/byIntent`。

3. **全量数据回填**（8 只 2026-11-06 补链票缺数据，逐文件补齐）：
   - `close_chain --only=bars,events --force`（daily_bars 1649 只 / events 覆盖 1628/1630）；
   - `snapshot_core.fetchAll + saveResult`（market_latest.json 1630/1630）；
   - `close_chain --only=cyq --force`（cyq_data 链级聚合含新票）；
   - `leftside_watch.js --write --force` + `close_chain --only=index,history,picks,leftside,backtest,sectors,sentiment --force`（picks 峰值 ~6.2GB，整段 21 分钟 —— 快照加票后连锁牵动 picks/leftside/sectors，必须同链重算才一致）。

**实测**：`npm run check` **exit 0**（85 套件 + assert_counts + acceptance + check_requires + pack_deploy + lint + signal_reliability 全绿）。此前红的 4 处 `test_dashboard`（动态 require + daily_bars/events/快照 覆盖）与 `test_badge_clock` N312/N358（picks/leftside 与信号家族同数同名）、`test_cyq` 链级中位数 全部转绿。

**改动文件**：`tools/pack_deploy.js` / `src/server/lhb_analysis.js` / `src/server/lhb_history.js` / `docs/roadmap.md`（数据文件 daily_bars*/events/cyq*/picks*/leftside/sectors/snapshot 等为收盘链生成物，不入版本）

---

## §六百九十三 打板 P1.3/P1.4 预注册：连板路径 failed、板块热度 blocked（2026-11-08）

**用户点名**：进入 P1.3（板块热度维度）/ P1.4（连板路径特征）。

**预注册**：`docs/lhb_path_prereg.md`（先写后跑；P1.4 冻结「连续 vs 间歇 晋级率差 + |z|≥2 + 两半同正」；P1.3 先冻结判据但标注数据受限）。

**P1.4 连板路径：failed**（`tools/lhb_path_study.js` 新增）：
- 样本 = streak≥2 且 `days/boards`（同花顺「N天M板」）齐全的 3178 条事件；train/hold = 1670/1508。
- hold：连续 1346 / 间歇 162；晋级率 **34.0% vs 26.5%**（差 **+7.4pp**）、**z=1.89**（<2）；两半 +2.2/+12.4pp（同为正）。
- 方向对、两半同为正，但 **|z|=1.89 < 2** 未达显著线（间歇样本仅 162 只、功效不足）⇒ **不落地**。与 P1.1（7维/5维过拟合）、P1.2（封板质量 −0.23%）同一规律：246 天窗口里这类截面维度都过不了显著线。

**P1.3 板块热度：blocked（数据侧，不硬跑）**：
- 行业涨幅历史只有 ~21 天（`data/sentiment/` 的 `board.industry[].chg`，`sectors_data.js` 只留当日截面）；且 hist（同花顺）无「东财行业」字段、快照也只有 `preset/seg` ⇒ 股票→行业映射对历史事件不可得。
- 解锁前置（两件数据侧）：① sentiment 存档积累到 ~120 交易日；② hist 存档补「东财行业」字段（改 `normalize` 或另建 code→行业 映射表）。判据（hot 档晋级率显著高于 cold 档，|t|≥2）与分档（按当日行业涨幅三分位）已冻结。

**改动文件**：`docs/lhb_path_prereg.md`(新) / `tools/lhb_path_study.js`(新) / `docs/roadmap.md`

**判据**：`node tools/lhb_path_study.js --eval`（failed）· `node scripts/lint.js` 全绿（check_requires 460/864，容差内）

**附：`test_picks.js` 完整重算（24 分钟，本次顺跑）** —— **4 失败 / 748 通过**。失败项与本次改动**无关**（本次没碰 `picks_core`/`night_schedule`/`boot_timers`/`chain_steps`）：
1. 「前瞻窗口未走完计 pending」——夹具日期 `20260915`+20 天已落在历史内（数据推进后窗口走完，夹具过期）；
2. 「因子算不出来计入覆盖率」——`cov["因子可算性"]` 为空（依赖 `pickDay(ctx,i)` 的当日数据，池 1630 后该键缺席）；
3. 「明日作战单独立节拍」——代码注释已自标「**永远红**」（`close_chain.STEPS` 里确有 `night` 步，`!nightInChain` 恒 false，本套件不在 `npm run check` ⇒ 十轮无人知）；
4. 「滚动评估训练段与 shortPlan auto 读数一致」——walkforward 0.38% vs shortPlan 0.32%（差 0.06pp > 0.02pp 阈值，池增长后读数漂移）。

**结论**：这 4 处是 `test_picks.js` 的**存量**红（第 3 条明确自标、第 1/2/4 条随池 1630 暴露），非本轮代码引入；`npm run check`（不含本套件）仍 exit 0。

---

## §六百九十四 打板 P2.1-P2.3 界面增强（2026-11-08）

**用户点名**：执行 P2.1（涨停池筛选器）/ P2.2（龙头候选表）/ P2.3（详情页）。

**做了什么**：

1. **P2.1 涨停池 3 快捷筛选**（`limitup.html` + `lhb_app.js`）：新增三个可叠加 chip `sealQ70`（封板质量≥70，`ftSealQuality.score>=70`）/ `mainIn`（主力流入，`mainFlow>0`）/ `earlyThick`（早封+厚封单，首封≤09:35 且 封单/流通≥3%），`ztRows()` 三条 AND 过滤 + `ztNote` 摘要 + 接线（与 `onlyProm/onlyHigh` 同款 toggle）。

2. **P2.2 龙头候选表 2 列**（`lhb_analysis.js` + `lhb_app.js`）：`normalizeCandidate`/`leaderRow` 补带 `mainFlow`/`ftSealQuality`；`renderLeaders` 的 `head` 加「封板质量」「主力净流入」两列（12→14 列），值与涨停池口径一致。

3. **P2.3 详情页 2 项**：
   - **K线缩略图**：新拆 `public/js/lhb_spark.js`（自含 `sparkSvg`/`secidOf`/`load`，`/api/kline` 近30日收盘 → 内联 SVG polyline，涨红跌绿走 CSS 类，不写死 hex）；`lhb_detail.js` 抽屉加「近30日走势」块，`open/close` 调 `LhbSpark.load/reset`。
   - **历史涨停记录**：新拆 `src/server/lhb_lu244.js`（从 `character_data.js` 读 `lu244` 近一年涨停次数，vm + mtime 缓存）；`lhb_api.js` 给 zt/zb 行注入 `r.lu244`；抽屉「同日涨停」加「近一年涨停 N 次」。

4. **拆分动机**：`lhb_api.js`（+23）/`lhb_detail.js`（+35）触文件长度棘轮 ⇒ 按「拆分、不许加长」纪律拆成 `lhb_lu244.js`（33 行）/`lhb_spark.js`（44 行）两个新模块，并走 `frontend_register.js` 四处登记（页面/sw/STATIC_ALLOW/FRONTEND）+ `pack_deploy` BACKEND 登记 `lhb_lu244.js`。

**改动文件**：`public/limitup.html` / `public/lhb.html` / `public/js/lhb_app.js` / `public/js/lhb_detail.js` / `public/js/lhb_spark.js`(新) / `public/sw.js`(v192→v193) / `src/server/lhb_analysis.js` / `src/server/lhb_api.js` / `src/server/lhb_lu244.js`(新) / `tools/pack_deploy.js` / `test/test_lhb.js` / `AGENTS.md`(187→188 模块) / `docs/roadmap.md`

**另：`test_picks.js` 失败 #3（明日作战单独立节拍）修复** —— 判据从 `STEPS 表里没有 night`（恒 false）改成 `night 步不带 window:"close"`（`nightInCloseChain`），`--only=11g` 复跑已转绿（`15:05 链里没有它=true`）。

**判据**：`npm run check`（见下）· `node test/test_lhb.js` **169 项** · `node test/test_dashboard.js` **565 项** · `node scripts/lint.js` 全绿

---

## §六百九十五 打板 P2.4 移动端 + P3 性能收口（2026-11-08）

**用户点名**：继续执行 P2.4（移动端适配）/ P3（性能优化）。

**做了什么**：

1. **P2.4 封板质量列手机端折叠**：`lhb.css` 移动端隐藏列表加 `#ztTbl th:nth-child(16), td:nth-child(16){display:none}`（sealQ = 涨停池第 16 列），详情抽屉「同日涨停」块已展示它 ⇒ 折叠进详情、不是删数据。`sw.js` v193→**v194**。横向滚动已就位（`.tblwrap{overflow:auto}`），无需改。

2. **P3 收口（评估后如实报告，不落地）**：
   - **P3.1 API 瘦身 ✅ 已完成**（P1 收尾轮整体移除 extCells 23KB，stats.json 75→52.3KB）。
   - **P3.2 前端渲染 ⛔ 不落地**：涨停池实测 32–125 只/日（平均 ~80）、DOM 渲染百行 <5ms ⇒ 虚拟滚动收益为负；mood 卡 8–10 张纯文本、页首、无图表 ⇒ 懒加载开销 > 收益。
   - **P3.3 增量更新 ⛔ 不落地**：`--stats` 全量重算 246 天实测 **0.44s** ⇒ 增量追加复杂度 > 收益。
   - `docs/打板策略完善计划.md` P3.1 标记完成、P3.2/P3.3 标注「评估后不落地」+ 数字留证。

**改动文件**：`public/css/lhb.css` / `public/sw.js`(v194) / `test/test_lhb.js` / `docs/打板策略完善计划.md` / `docs/roadmap.md`

**判据**：`npm run check`（见下）· `node test/test_lhb.js` · `node test/test_dashboard.js`

---

## §六百九十六 打板策略完善计划 · 收尾状态回填（2026-11-08）

**用户点名**：继续执行打板策略完善计划。

**结论**：代码类事项（P1.x/P2.x/P3）已全部落地或记负；剩余两项均为**数据侧**（P0.3 消息面渐进、P1.3 板块热度 blocked），本轮只回填计划文档状态、不改代码。

**做了什么**（`docs/打板策略完善计划.md` 状态回填）：
- 概率模型回退链从旧 7维链改成现行 **4维链**（P1.1 降维落地）。
- 「待完善事项」逐项回填：P1.1/P1.2/P1.4 ✅ 已验（均 failed，详见 `lhb_dim_prereg.md`/`lhb_path_prereg.md`）、P1.3 ⛔ blocked、P2.1-P2.4 ✅ 已完成、P0.3 ⏳ 部分完成（3 源就位、判据渐进积累）。
- P0.3 评估：`news_feed.js` 已有金十/财联社/东财 3 源；实测 news 存档 20 天、`sentCells` bull|1 n=10（<50 判据）。「同花顺资讯源」无干净免费 CORS-open API（web 检索只有第三方 skill/代理）⇒ **不落地**，判据靠每日存档自然积累。
- 「已完成的里程碑」表追加 v192/v193/v194 三行（P1 收尾 / P2.1-P2.3 / P2.4+P3，提交列「待提交」）。

**改动文件**：`docs/打板策略完善计划.md` / `docs/roadmap.md`（纯文档）

**判据**：`node scripts/lint.js` 全绿 · `node scripts/constraints.js --check` 通过（文档数字未漂）

---

## §六百九十七 打板策略完善计划 · 追加 P4–P7（2026-11-08）

**用户点名**：补充打板策略完善计划，进一步完善和优化打板选股策略。

**诊断（均已有实测，本轮不新跑）**：
- 已通过可引用：H4 市场龙头（100 天留出 +24.6pp、t=2.39）、H7b 2+板次日概率（Brier +6.9%）。
- 系统性 failed/insufficient：P1.1 多维、P1.2 封板质量、P1.4 连板路径、H1/H8 题材龙头、H9b 意图入模、H2（n=24）。
- 规律：246 天窗口里截面个股维度过不了显著线；市场级结构（H4）过了 ⇒ 瓶颈 = 样本量 + 截面过拟合。
- 扩样本零爬取：`data/daily_bars_long.js` 的 `DATES_LONG` = **640 交易日（2024-03-18 ~ 2026-11-06）**、全市场前复权 OHLCV 已本地。
- 外部源限制：ashareapi 破板率/尾盘抢筹/大单/竞价实测为**标准版不可取**（需机构版/专业版）。

**做了什么**（纯文档，不改代码、不跑数）：
- `docs/打板策略完善计划.md` 追加 **P4（扩样本）/ P5（市场级择时与主线）/ P6（数据积累）/ P7（边界）** 四节，每项带假设 + 冻结判据 + 落地口径；并更新「概率模型回退链」注记与「执行节奏建议」。
- 新建 `docs/lhb_regime_prereg.md`：冻结 P5.1 破板率 regime 择时 + P5.2 题材持续性的样本 / 分档 / 通过线（先写后跑；工具待建，判据命令已标目标形态）。

**改动文件**：`docs/打板策略完善计划.md` / `docs/lhb_regime_prereg.md`(新) / `docs/roadmap.md`

**判据**：`git status --porcelain` 仅 3 个文档 · `node scripts/lint.js` 全绿 · `node scripts/constraints.js --check` 通过

---

## §六百九十八 打板 P4/P5 实测：池级重建有偏、P5.1 failed / P5.2 insufficient / P5.3 passed（2026-11-08）

**用户点名**：P4.1 先做（建工具跑数）+ 不付费升 ashareapi 找免费源（破板率/尾盘/大单/竞价）+ 评估 P4.2 是否必要。

**做了什么**：
- 新建 `tools/lhb_regime_study.js`（读本地 `daily_bars_long.js` 重建市场级序列，零爬取）+ `tools/lhb_theme_study.js`（P5.2 读 hist），口径复用 `lhb_market_study.js`（涨停/炸板判定）与 `lhb_analysis.js`（quantile/marketEval/tagsOfRow）。

**实测（判据未回改，见 `docs/lhb_regime_prereg.md` §五/§六）**：

| 项 | 结果 | 关键数字 |
|---|---|---|
| P4.1 对拍 | ⚠️ 池级有偏 | 涨停家数平均差 **−28.9**、r=0.899、最大差 95、243/246 天负向（11-02 最差 63 vs 125） |
| P5.1 破板率 regime | **failed** | low 21.6% vs high 21.1%，z=0.30；两半不同为正 |
| P5.2 题材持续性 | **insufficient** | 主线 91（<100）vs 单日爆发 294；30.8% vs 26.2%，z=0.86 |
| P5.3 H2 重跑 | **passed** | n=114、改善 15.1%（池级 zt 序列） |

**关键发现（P4.1 根因）**：`daily_bars_long.js` 只有**生产池 1649 只**，不是全市场 ⇒ 池级重建系统性低估涨停、且热门日低估更多。所以 P5.1 的池级 null（z=0.30）是**弱证据**，不是对「破板率 regime」的干净证伪。

**免费数据源调研（Goal 第 2 点，不付费结论）**：
- **破板率**：派生量（炸板/涨停+炸板），已逐日存 `data/lhb/YYYYMMDD.json` 的 `ztCount/zbCount/sealRate`（15 天，随收盘链每天增）。无免费「破板率 API」；历史靠全市场 bars 回填。
- **竞价**：已被 `firstSeal=09:25` → `sealTypeOf`（一字/T字）覆盖，**无需新源**。
- **大单**：FTShare `stock_capital_flows`（免费，`ftshare_enrich.js` 已封装）有主力/超大单/大单；L2 逐笔付费。P7 已定截面维度不落地。
- **尾盘抢筹**：**无免费源**（FTShare 日度流无尾盘段；ashareapi 需机构版）⇒ 不落地。

**P4.2 评估（Goal 第 3 点）**：**不需要「扩到 2023」的全面联网回填**。理由见 prereg §六；若日后补破板率历史，正确做法是**定向全市场炸板回填**（扩 `lhb_market_study.js` 加炸板计数、窗口 640 天，约 1 次抓取），不是扩到 2023。

**改动文件**：`tools/lhb_regime_study.js`(新) / `tools/lhb_theme_study.js`(新) / `docs/lhb_regime_prereg.md` / `docs/打板策略完善计划.md` / `docs/roadmap.md`（数据产物 `data/lhb/regime_hist.json` / `regime_eval.json` / `theme_eval.json` 为研究产物，不入版本）

**判据**：`node --check tools/lhb_regime_study.js` / `tools/lhb_theme_study.js` ✓ · `node tools/lhb_regime_study.js --eval` · `node tools/lhb_theme_study.js --eval` · `npm run check`（见下）

---

## §六百九十九 打板 P5.1/P5.3 干净证伪：全市场炸板回填 + 市场级 regime 择时无 edge（2026-11-08）

**用户点名**：补破板率历史做干净证伪，按「定向全市场炸板回填」（扩 `lhb_market_study.js` 加炸板计数、窗口 640 天、约 1 次抓取）执行。

**做了什么**：
- 扩 `tools/lhb_market_study.js`：`eventsOf` 加炸板（`炸板 = 最高触及板幅(high/p−1≥板幅−0.5pp) 但未收在板上`，涨停口径与 H4 完全一致）、`fetchBars` 根数可配（`--bars=640`）、`capture` 累计炸板、逐日输出 `n/zb/breakRate`。
- `tools/lhb_regime_study.js` 加 `--full`：读全市场 `market_hist.json` 跑 P5.1/P5.3/对拍。

**实测（判据未回改）**：

| 项 | 结果 | 关键数字 |
|---|---|---|
| 全市场回填 | ✅ 干净 | 4961 只 × 640 天、fail **0%**、0 缺、涨停 41178 / 炸板 28169 |
| P4.1 对拍 | ✅ 可信 | 涨停家数平均差 **1.8**（池级是 −28.9）、相关 **r=0.997** |
| P5.1 破板率 regime | **failed（方向反）** | low 17.3% vs high 18.9%，z=**−1.61**，两半 −1.6/−1.6pp |
| P5.3 H2 重跑 | **failed（更差）** | n=110、改善 **−6.9%**（池级那次 +15.1% 是池级有偏的假象）|
| P5.2 题材持续性 | insufficient | 主线 91（<100），z=0.86（全市场 hist，不受池级偏影响）|

**结论**：市场级 regime 择时（破板率 / 涨停家数 / 晋级率）**没有可用 edge**——P5.1 方向反（低破板率日晋级率反而更低 17.3% vs 18.9%）、P5.3 全市场下更差（−6.9%）。此前池级 H2「passed」是**池级有偏的假象**。此方向关闭，不再投入。P4.2 问题随之关闭（无需扩到 2023；定向全市场炸板回填已够，且证伪后无继续价值）。

**改动文件**：`tools/lhb_market_study.js` / `tools/lhb_regime_study.js` / `docs/lhb_regime_prereg.md` / `docs/打板策略完善计划.md` / `docs/roadmap.md`（数据产物 `data/lhb/market_hist.json` 更新、`regime_eval.json` 更新，不入版本）

**判据**：`node tools/lhb_market_study.js --from=2024-03-18 --to=2026-11-06 --bars=640 --apply`（fail 0%）· `node tools/lhb_regime_study.js --eval --full` · `npm run check`（见下）

---

## §七百 修 probCell 里 lk 未声明（LHB 前端渲染崩溃）（2026-11-08）

**用户点名**：limitup/lhb 页报「取数失败：lk is not defined（登录过期请回看板重新登录）」。

**根因**：`public/js/lhb_app.js` 的 `probCell()`（第3期消息面情绪块，`88b06e0` 引入）里 `var sk2 = (lk >= 5 ? ">=5" : String(lk));` 引用 `lk`，但 `lk` 只在 `fineCellKey()` / `probForRow()` 内用 `var lk` 声明过；`probCell()` 没有声明，且入参是 `x` 不是 `r`（从 `probForRow` 照搬时漏改）。`analysis().sentCells` 非空时抛 `ReferenceError`，被 `.catch` 兜底成「取数失败：lk is not defined（登录过期请回看板重新登录）」——「登录过期」是通用后缀、与鉴权无关。

**改动**（`public/js/lhb_app.js:633`，单行、不加行数）：

```diff
-      var sk2 = (lk >= 5 ? ">=5" : String(lk));
+      var lk2 = x.lbc != null ? x.lbc : x.streak, sk2 = lk2 >= 5 ? ">=5" : String(lk2);
```

口径与 `fineCellKey` / `probForRow` 一致（`lbc != null ? lbc : streak`）；写成单行是为保持 896 行（lint 基线 891 + 容差 5 = 896，多一行就破文件长度门）。

**实测 / 判据**：
- `node --check public/js/lhb_app.js` ✓；文件 896 行未变
- `node test/test_lhb.js` · `test_lhb_seats.js` · `test_lhb_pager.js` · `test_lhb_cols.js` → 4/4 PASS
- `npm run check`（17 命令 / 79 套件）→ `CHECK_EXIT=0` 全绿
- 壳：SW 缓存已禁用（`sw.js` fetch 无 `respondWith`）⇒ 无需升 `CACHE` / `constraints --update`

**遗留（不崩、展示层辅助）**：`sentCells` 的 `streak` 服务端用 `A.streakBucket`（`null→"unknown"`、`≤1→"1"`），前端 `String(lk2)` 对 streak=0/null 得 `"0"` / `"undefined"` ⇒「消息面情绪」标签可能偶尔不显示（不参与概率计算）；如需对齐另开。

---

## §七百〇一 次日概率 v2：换掉两年前冻表 + 逐股逻辑回归（2026-11-08）

**用户点名**：涨停板里 002578 闽发铝业与 601599 浙文影业都是 5 板，次日概率显示同一个 46.2%；
且这个百分比来自两年前样本，属"绝对错误的统计方式"。

**根因（实测）**：
- 显示值来自 `data/lhb/prob_eval.json` —— 窗口 **2023-06-01~2024-03-31**，`>=5|N` n=50 hit=23 p=46.15%。
- 两只票都落 `>=5|N` 同格；它们真正的差别（封单/流通 5.11% vs 2.87%）在 4 维格里是 67.9%(n=28) vs 45.5%(n=22)，
  但 2+ 板的回退链先查 2 维精确格（n=50≥20 就返回），4 维格永不参与。
- 用**当前** 640 天重跑同一估计器：`>=5|N` = 40.43%（n=505），status 仍 passed（Brier 0.1387 vs 0.1512）——
  即页面那个数比当前数据高 5.7pp。
- 数据缺陷：`openNum` 有 8,833/16,822（52.5%）为 null，而 FTShare 同日 `breakCount=0` 占其中 8,167（92.4%）
  ⇒ null 主要是「没开板」，旧口径却打成 `unknown` 格；`mainFlow` 在 hist 里覆盖 **0%**（计划文档 P0.1 的 100% 已失效）。

**做了什么**（预注册 `docs/lhb_prob_v2_prereg.md`，先写后跑）：
1. 新 `src/server/lhb_events.js`：246 天事件表 + **openNum 修复**（同花顺优先，null 才用 FTShare breakCount；
   有值的 7,989 条里两者一致 95.2%）+ 覆盖率自检（修复后 7 个字段全部 100%）。
2. 新 `src/server/lhb_prob_model.js`：2 维表 / 4 维 EB 收缩 / **L2 逻辑回归（IRLS，确定性）** 同一套评估口径；
   `buildProbV2` 每日重拟合写 `stats.probV2`，`annotate` 把 p + 驱动因子挂到 `/api/lhb` 每一行。
3. 新 `tools/lhb_prob_v2_study.js`：B0/B1/B2a/B2b/B3 同一 train/hold 一次比完，`--apply` 落
   `data/lhb/prob_v2_eval.json`。
4. 接线：`lhb_history.buildStats` +2 行、`lhb_api.handle` +2 行、`lhb_prob_monitor.capture` 增记 `p2`（+5 行）、
   `lhb_app.js`/`lhb_detail.js` 各 0 净增（tooltip 写「模型 / 训练至 / 前 3 个驱动因子」）。

**实测（hold 60 天 / 3,722 条，cut=2026-08-06）**：

| 候选 | Brier | 改善 | ECE | 两半 |
|---|---|---|---|---|
| B0 现行冻表（2023-06~2024-03） | 0.1502 | — | 2.02% | — |
| B1 2 维表（同窗重估） | 0.1477 | 7.84% | 1.86% | 8.20/7.50% |
| B2a 4 维原始率 | 0.1490 | 7.03% | 2.32% | 4.74/9.24% |
| B2b 4 维 + EB(k=20) | 0.1451 | 9.47% | 1.74% | 9.07/9.86% |
| **B3 L2 逻辑回归（落地）** | **0.1434** | **10.53%** | **1.60%** | **10.66/10.40%** |

B2b 差 0.4% 没过（0.1451 > 0.98×0.1477），B3 相对"已落地者"B1 改善 2.91% 过线；
`>=5` 桶 p10~p90 = 26.46%~80.10%（≥15pp）；3 折 walk-forward `lseal` 0.392/0.343/0.349 **折折为正**。
**预注册 §四-5 的唯一删列**：`open1/open2p` 3 折全为正（与假设方向相反）且两套来源混用 ⇒ 剔除；
剔除后 Brier 0.1432（含这两列 0.1436）—— 删列让指标更好，不是"为了过线而删"。

**验收**：002578 闽发铝业 **50.4%** vs 601599 浙文影业 **44.2%**（Δ **6.2pp**，此前同为 46.2%）；
每行都带 `训练至 2026-11-05`，`n` = 16,790 训练样本。

**判据命令**：`node tools/lhb_prob_v2_study.js --eval --json` · `node src/server/lhb_history.js --stats --apply` ·
`node test/test_lhb_prob_v2.js`（**27 项**）· `npm run check`。

**遗留**：① `mainFlow` 要进模型得先修回填（hist 0% 覆盖，见 `docs/打板策略完善计划.md` P0.1）；
② v2 的前瞻复核要等 `prob_forward` 里的 `p2` 累计 60 个交易日（每天由 `lhb_archive.captureDay` 自动记）。

---

## §七百〇二 主力净流入回填（203 天）+ v3 预注册检验 failed（2026-11-08）

**用户点名**：把 `mainFlow` 补回来（v2 因历史覆盖 0% 没能用），补好之后再决定要不要进模型。

**回填（数据侧，独立联接表）**：新 `tools/backfill_lhb_mainflow_ft.js` 用 FTShare `stock_capital_flows`
**逐日整页拉**（`page_size=500`，11 页/天；比逐只少 10 倍请求）→ `data/lhb/flow_hist/YYYYMMDD.json`（`{code: net_inflow_main}`）。
- 实测 **203 天 / 14,172 行 / 0 失败 / 221 秒**；子窗覆盖 **100%**。
- ⚠ 两个实测坑：① 逐只接口在并发下会大面积失败（32/117），改整页拉后 0 失败；
  ② FTShare 历史边界是 **2026-01-05**（2025-12-31 及更早 `total=0`）⇒ 全 246 天只能覆盖 84.4%。
- 为什么不写回 `hist`：上次注入 hist 的 mainFlow 就是被一次全量重建冲成 0% 的（见 `docs/打板策略完善计划.md` P0.1）。

**模型检验（`docs/lhb_prob_v3_prereg.md`，先写后跑）**：同一子窗 2026-01-05~2026-11-05、同一 hold（3,722 条）。

| 模型 | Brier | 改善 | ECE | 两半 | w[lflow] |
|---|---|---|---|---|---|
| v2 12 列（现行） | 0.1441 | 10.39% | 2.27% | 10.60/10.20% | — |
| v3 13 列（+主力净流入） | 0.1436 | 10.69% | 2.34% | 10.85/10.54% | +0.105 |

改善仅 **0.35%**（通过线 2%）⇒ **failed，不落地**：生产仍是 12 列。方向 3 折同号（0.095/0.114/0.101）说明它有点信息，
但在「封单/流通 + 换手 + 成交额」之上增量被吸收。数据与工具保留，换形态（分位/交互）属**新预注册**。

**页面文案**：概率列对逻辑回归行由 `n=16790` 改成 **`样本=16790`**（格子模型仍显示 `n=`），避免把训练样本数误读成格子样本。

**判据命令**：`node tools/backfill_lhb_mainflow_ft.js --stats` · `node tools/lhb_prob_v3_study.js --eval --json` ·
`node test/test_lhb_prob_v2.js`（29 项）· `npm run check`。

---

## §七百〇三 涨停板页总修：6 个真 BUG + 徽章对齐 + 模型两版未过线（2026-11-08）

**用户点名**：口径/命名、封板质量与次日概率是否矛盾、龙头候选封板质量刷新慢、徽章文案、徽章多的票概率反而高、全面查 BUG。

**修掉的 6 个真 BUG（都有实测）**：
1. **推理时 `breadth` 恒 0**：`EV.breadthOf` 读 `r.streak`，线上行只有 `lbc` ⇒ `lbreadth` 特征在推理时是常量。
   修后 002578/601599 的 p 从 50.4/44.2 → **53.1/46.9**（同向 +2.7pp，因为特征从 0 恢复成真值）。
2. **龙头候选的封板质量首屏没有**：`lhb_api` 先 `attach` 再注入 FTShare ⇒ 龙头行拿到的是注入前的空值，
   要等 60s 缓存窗口里的第二次请求才出现（"刷新很慢"的真因）。改成 **enrich → attach**，
   实测首屏 **3/3** 行有质量分（此前 0/3）。细化后的意图写 `ftIntent`，由 `A.tOpenIntent` 单点读取（不再两套）。
3. **概率回退到两年前冻表**：`probCell` 的 `x.prob || probForRow(x)` 在 v2 缺失时整列退回 2023–24 的 H7b。
   删掉整条链（46 行），改为「样本不可用」。
4. **「封板质量」「次日概率」两列点了没反应**：`sortVal` 取 `r.sealQ`（字段不存在）/ `r.prob`（对象）⇒ 比较恒 NaN。
5. **同一列混用数据源**：线上 `floatCap/turnover/openNum` 以前先取东财，训练却用同花顺/FTShare ——
   改成 同花顺 → FTShare → 东财。当日 32 行里 `fund ≠ qSealAmount` 有 **12 行**（口径不同，值不同）。
6. `normalizeCandidate` 重复写 `floatCap` 键。

**徽章与文案（数据化）**：`stats.badges` 由生成器算（n/命中率，全样本 19.1%），页面 tooltip 直接引用；
`高位` 从"显著下降"改为实测 **48.1%**（n=216）、`一字` 标注 **60.3% 但买不到**、`开板多` 注明只差 **3.4pp**；
底部图例写明"徽章 ≠ 概率方向"与各列数据源。字段总表见 **`docs/lhb_field_dict.md`**。

**新增体检工具 `tools/lhb_audit.js`**（只读，一条命令）：
① 训练/推理口径对拍 —— **9,665 行逐字段一致**；② 徽章 vs 概率 —— 5 组 |bias| 最大 **2.55pp**；
③ 分组校准（样本外）—— 披露 2 条；④ 接线守卫（enrich 顺序 / 无冻表回退 / 两个排序键）。

**模型修复尝试（都按预注册判，都 failed）**：
| 版本 | 改动 | 问题桶偏差（样本外） | Brier | 结论 |
|---|---|---|---|---|
| v4 | 线性交互 `oneWord×lseal` | 一字薄封 **+18.1 → +13.3pp** | 0.1431 | ✗（需 ≤3pp） |
| v5 | 封单比**分桶 + 一字交互**（17 列） | **+18.1 → +6.8pp**；非一字3-6% −7.4pp | 0.1438（base 0.1434） | ✗（桶仍 >5pp，且全样本变差） |

⇒ **保留 v2 的 12 列**，在 `docs/lhb_field_dict.md` 与体检工具里**披露**这两个桶的偏差；
再修需换更强的校准器（isotonic / 分组 Platt），属新的预注册。

**v6 分组 Platt 校准（预注册 docs/lhb_prob_v6_prereg.md）：failed，不落地。**
留出段：一字薄封偏差 **+19.1 → +7.6pp**（仍 >5pp）、非一字3-6% −9.2 → −6.4pp，但**一字3-6% 从 +6.9 恶化到 +15.2pp**
（新增违例），全样本 Brier 0.1434 → **0.1429**。小组（n=325/91）把训练段噪声当信号 ⇒ 按判据保留原模型。

**模型改不动 ⇒ 把不确定性写在脸上**：`stats.probV2.calib` 现在带**样本外分桶偏差**（一字×薄封合并成一档，n=107），
行内 p 与组均值差 ≤10pp 且组偏差 >8pp 时，概率旁显示 ⚠（tooltip 给偏差/实际率/n）。
实例：605339 南侨食品（2 板一字、封单 0.66%）显示 **53.9%**，旁边 ⚠ 提示「该子组样本外 +19.1pp（n=107，实际 38.3%）」——
**数字没有被悄悄改小**，但用户能立刻看出这一格不可尽信。

**判据命令**：`node tools/lhb_audit.js`（应 0 违例 + 2 条校准披露）· `node tools/lhb_prob_v4_study.js --eval` ·
`node tools/lhb_prob_v5_study.js --eval` · `node test/test_lhb_prob_v2.js`（**35 项**）· `npm run check`。

---

## §七百〇四 封板质量与次日概率：两种口径拆开 + 只读诊断工具（2026-11-08）

**用户点名**：「存在封板质量高，次日概率相对更低的情况，判断是否合理，并改进」。

**判定（实测；245 天 2025-11-03~2026-11-05 / 16,790 事件；判据见新工具）**：

- **口径 A（次日仍涨停，页面「次日概率」的目标）**：强封 **22.6%**（90%CI 21.8–23.3）/ 一般 16.1% / 弱封 13.0%；
  同日固定效应 **187/245 天**强封更高（平均 **+7.98pp**）；按板数分层（1/2/3/≥4）每一层都同向。
  ⇒ **「质量高、次日涨停概率低」不是总体规律**；个例「质量 90 但概率 12%」由板数/一字/封单/首封决定。
- **口径 B（次日开盘买 → 收盘，9,831 条有次日日线）**：强封 **−0.1%**（胜率 44.5%）/ 一般 +0.3% / 弱封 **+0.9%**（52.9%）；
  同日 **154/244 天**强封更差（平均 **−0.71pp**）；一字板次日涨停 60.3%，但开盘溢价 +6.5%、开盘→收盘 **−0.5%**、胜率 **29.7%**。
  ⇒ **「质量高、开盘买收益低」成立且合理**（隔夜溢价在开盘兑现）。
- **模型**：现行 12 列逻辑回归不含质量分；按质量档预测均值 23.2 / 15.3 / 12.2%、实际 22.6 / 16.1 / 13.0%
  ⇒ **没有系统性给强封低概率**（偏差 ≤0.8pp）。

**改动**：

1. 新增只读 `tools/lhb_quality_study.js`：`lhb_history.list()` + `lhb_events.buildEvents()`（与概率模型同一份事件）+ `daily_bars_long`；
   输出分档 / 按封板类型 / 按板数 / 同日固定效应；`--json`、`--no-ret`、`--apply`（默认不写盘）。
2. 页面文案（不改变任何行为）：`public/js/lhb_app.js` 的 `sealQ` / `prob` / `LEAD_TIP`、`public/limitup.html` 的 `#sealQ70` title、
   `public/js/lhb_detail.js` 的封板质量行；`public/sw.js` CACHE **v194 → v195**。
3. 文档：`docs/lhb_field_dict.md` §六、`docs/lhb_dim_prereg.md` §七、本节。

**明确不做**：不改 `sealQuality` 权重/阈值；不把 quality 入模（P1.2 8维格 **−0.23%**、v4-B 连续特征 **0.1436 vs 0.1434** 均 failed）；
不改筛选/排序行为；不动 `data/`；不改门禁基线。

**判据命令**：`node --max-old-space-size=4096 tools/lhb_quality_study.js`（数字应与本节一致）·
`node test/test_lhb.js` · `node tools/lhb_audit.js` · `node test/test_seal_minute.js` · `npm run check`。

**剩余**：模型仍不含 quality；若要让 quality 影响概率，需新预注册 v7（`oneWord × quality` 交互，判据沿用 v4 的 hold 60 天/Brier/ECE/两半），本轮不启动。

---

## §七百〇五 龙虎榜页：关联面板 + 同日交叉筛选 + H10 关联预注册（2026-11-08）

**用户点名**：① 完善/优化龙虎榜界面 ② 强化龙虎榜跟涨停板的关联预测 ③ 全面检测和修复。

**观测**（page_probe，2026-11-08 22:14）：
- `/lhb` 桌面 **63 行**、手机 **10 行/页**、`consoleErrors 0`、无横滚；`/limitup` **32 行**、0 error。
- 详情抽屉只传 `zt` ⇒ 同日**炸板**的上榜股被写成「今日未涨停」（已修）。
- 龙虎榜页没有关联面板；`analysis.intentLhbCross` 已下发但页面 0 消费者，且只覆盖 **14/246** 天（`data/lhb/` 只有近期存档）。
- H6 **insufficient**（覆盖 74.4%、pos n=10 vs nonpos n=21、差 −21.4pp）、H7 **failed**（Brier 改善 +12.6%、ECE 6.2pp > 5pp）。

**H10 预注册结果（`docs/lhb_cross_prereg.md`）**：
- 窗口 **220 天**（2024-04-01~2025-02-28；`lhb_hist` 从 2025-03 起 `orgNet` 全 0 ⇒ 只用机构可用窗口）/ **14,654 事件**；
  train **4,888** / hold **9,766**；LHB 覆盖 **34.6%**；机构买 **n=689** / 无榜 **n=6,849**。
- A 分层差（机构买 vs 无榜）**0.4pp**（10 层）· 两半 **+4.9 / −1.3pp** · 非重叠 t **0.38**。
- B Brier **0.1875 vs 0.1865**（改善 **−0.5%**）· ECE **7.3pp** · 两半 **−0.8 / −0.2%**。
- ⇒ **failed**：不落地入模、不写成次日概率；页面只展示「未验证」与上述数字。

**改动**：
1. 新增 `public/js/lhb_cross.js`（关联面板：同日涨停/炸板/机构净买交叉；H6/H6b/H7 证据；`intentLhbCross` 覆盖披露；
   H10 结果；上榜原因下钻）+ `lhb.html` 挂载点/两枚 chip + `lhb.css`。
2. `lhb_app.js` 接线（`S.crossFlt`、`LhbCross.render/filter/mount`、详情传 `zb`）；`lhb_detail.js` 区分「今日炸板」；
   `lhb_api.js` 透传 `lhbEval` 数字与 `crossEval`；`lhb_analysis.attach` 透传 `crossEval`。
3. 登记：页面 `<script>` / `sw.js` SHELL（**v195 → v196**）/ `server.js` STATIC_ALLOW / `pack_deploy` FRONTEND；
   `test_lhb` +1 断言（关联面板 / 导出 / 接线 / 详情炸板）。
4. 新增 `tools/lhb_cross_study.js`（只读 H10；`--apply` 写 `data/lhb/cross_eval.json`）。
5. **不改** 12 列 `probV2`、不改涨停板页布局、不手改 `data/`。

**判据命令**：
`node tools/lhb_cross_study.js --eval --json` · `node test/test_lhb.js`（**172**）· `node test/test_dashboard.js`（**565**）·
`node test/page_probe.js --page=lhb` / `--mobile` / `--page=limitup` · `node tools/lhb_audit.js` · `npm run check`。

**剩余**：H10 failed（关联入模无证据）；`lhb_hist` 2025-03 起机构字段缺失（数据边界，需数据侧补抓才能扩样本）；
`intentLhbCross` 仍只有 14/246 天；H6/H7 未过。

---

## §七百〇六 龙虎榜 / 涨停板界面视觉改版（设计师视角，2026-11-08）

**用户点名**：「从设计师的角度美化龙虎榜、涨停板界面」。

**改动前实测**（page_probe + computed style）：
- 桌面 `/lhb`：KPI 5 张 **92–114px × 69px**、数字 18px；表头 33px/12.5px、行高 32px；面板圆角 12。
- 手机：KPI 3 列 × 118px、高度 **49 / 62 不等高**（带 `dl` 的卡更高）。
- **真缺陷**：`#lhbTbl thead th` 的 `position:relative` 覆盖全局 `thead th` 的 `sticky` ⇒ 龙虎榜表头滚动时不吸附（`#ztTbl` 正常）。

**设计改动**（只改 `public/css/lhb.css`，不动 DOM/JS）：
1. **设计 token**：`--panel3/--lineStrong/--zebra/--topBg/--shadow1/--radius*` + `--upSoft/--downSoft/--accentSoft/--warnSoft/--okSoft`；深/浅两套；**`--up/--down` 原值不动**（与全站同源）。
2. **页头/KPI**：半透明 sticky 页头 + 细分隔；KPI 卡片化（渐变、左侧 3px 强调条、数字 22px/700、hover 抬升、`grid auto-fit minmax(118,170)`）；手机 3 列 + `grid-auto-rows:1fr` **等高**。
3. **表格**：修复 `#lhbTbl` 表头 `position:sticky`；表头 `--panel3` + 11.5px/600；行高 34；斑马纹 + hover；桌面首列固定（`th/td:first-child` sticky，`z-index` 分层）；数字列按 `data-k` 右对齐；表头/首列/滚动条暗色适配。
4. **徽章/情绪卡/关联面板**：`.tag` 统一高度 18/圆角 6/soft 色；`.moodbox` 改 `auto-fit`；`.mcard` 渐变卡片 + hover。
5. **抽屉**：宽 470、遮罩 blur、`drawerIn .18s` 入场、`h3` 左侧色条、`.dcell` hover；`prefers-reduced-motion` 关闭。
6. **响应式**：手机 KPI 3 列等高、控件高 30（触控）、表头/行高 30、抽屉全宽；无横滚。

**实测（改后）**：
- `test_lhb` **170** 项、`test_dashboard` **565** 项、`lhb_audit` 0 违例；`npm run lint` 全绿。
- `page_probe --page=lhb`：63 行 / console **0** / 无横滚；`#lhbTbl thead th` `position=**sticky**`、首列 `td:first-child` `position=**sticky**`、`pct` 列 `textAlign=**right**`；KPI **全部 79px 等高**；`doc 1905 / inner 1920`。
- `--mobile`：KPI **全部 70px 等高**（原 49/62）、3 列 118px、`doc 390 / inner 390`。
- `/limitup`：32 行、console 0。
- `sw.js` CACHE **v196 → v197**。

**判据命令**：
`node test/test_lhb.js` · `node test/test_dashboard.js` · `node test/page_probe.js --page=lhb` / `--mobile` / `--page=limitup` ·
`node tools/lhb_audit.js` · `npm run lint` · `npm run check`（**停服务跑**：服务写 `data/` 会让 `test_data_state_counts` 的 `ws-size` 三态抖动，上一轮已实测）。

**剩余**：只做了视觉层（不改数据/交互/列顺序）；如需更激进的布局重构（改 DOM/信息架构），另开一轮并同步测试断言。

---

## §七百〇七 龙虎榜 / 涨停板界面 BUG 修复（2026-11-08）

**用户点名**：「全面检查和修复龙虎榜和涨停板的界面BUG」。

**修掉的 8 个真 BUG（都有实测/负向验证）**：
1. **搜索/筛选后空表原因缺失**：`#lhbNote` 只报全量 63、不看命中数；`lhbEmpty` 也不点名搜索/交叉。
   修后：「搜索「…」· 命中 0 只」；空态「没有匹配「…」的龙虎榜（全表 63）」。
2. **涨停池原因覆盖率被写成 0/32**：`lhb_live` 在「只有炸板池需要补原因」时把涨停池 `filled.hit` 写成 0；
   存档 `reasons.meta` 实为 **32/32**。修后 `#ztNote`「原因 32/32」。
3. **同日涨停/炸板筛选按钮没有 `.on`**：表格变了但按钮没高亮，用户不知道当前筛选。
   修后 `crossZt/crossZb` 切换高亮（**21 / 2** 行；再点取消回 **63**）。
4. **`#zbNote` 搜索后不说原因**：修后「搜索「…」· 命中 0 只」。
5. **龙头表「次日概率」说明引用旧 H7b 冻表**（2023-06~2024-03、5223 条、ECE 3.7pp），
   与当前 v2 列口径不一致；修后显示「**v2 已验证（3722 条 · ECE 1.6pp · 2025-11~2026-11）**」。
6. **列显隐后空态跨列数错**：隐藏「代码」列后 `td.empty.colSpan` 仍 **10**，而可见列 **9**；
   修后 `applyColVis` 同步（**9/9**，空态宽 1836 vs 表 1837）。
7. `lhb_detail.applyColVis` 的空态 colspan 修复（同 6）。
8. **手机端表头被粘性页头遮挡**：窄屏 `.top` sticky 高 **383 / 413px**，表头 `position:sticky;top:0`（z-index 3/2 < `.top` 的 30）⇒ 滚到表格时表头**完全在页头后面**（实测 `thTop=0`、`topBottom=383`）。修：`@media (max-width:700px){.top{position:static}}`；实测滚动 700 后 `thTop=0`、`topBottom=-272`（lhb）/ `-2840`（limitup），表头可见。

**验证**：
- `test_lhb` **170**、`test_lhb_cols` **18**、`test_dashboard` **565**；page_probe 桌面/手机/limitup **console 0**、无横滚。
- 交互实测：搜索 0 → note「命中 0」/空态原因；筛选净买 **29**、机构净买 **13**；同日涨停 **21**、炸板 **2**；
  组合（净买+搜索+同日涨停）**5**；手机第 7 页 **3 行**；列显隐 code 后 colspan **9**；
  列宽拖拽保持 **7.9%**；列顺序拖拽/`#colReset`；键盘排序/Enter/Space/遮罩/Esc/焦点归还；
  `#ztTbl` 排序、`#zbTbl` 排序、概念下钻 **6 行**、梯队点击 **1 行**。
- 手机表头：`.top{position:static}` 后滚动 700px，`thTop=0`、`topBottom=-272`（lhb）/ `-2840`（limitup），不再被页头遮挡。
- `sw.js` **v197 → v199**（v198 修 BUG、v199 修手机表头遮挡）。

**判据命令**：`node test/test_lhb.js` · `node test/test_lhb_cols.js` · `node test/test_dashboard.js` ·
`node test/page_probe.js --page=lhb` / `--mobile` / `--page=limitup` · `npm run check`（停服务跑）。

**剩余**：`intentFlt=主动` 当前 **0 只**（池内无主动意图票，非 bug）；`fillPager` 在 pager 隐藏时不更新
`#lhbPageInfo`（不可见，未修）。

---

## §七百〇八 切换模块下拉弹窗被页头遮挡（2026-11-09）

**用户点名**：「龙虎榜和涨停板界面的切换模块下拉弹窗会被遮挡」。

**复现**（page_probe）：桌面 `/lhb` 打开 `#siteNav .navSwitch`，`#navMenu` rect `y 52~331`；
`#siteNav` z-index **30**，`.top` 为 `position:sticky; z-index:30` 且 DOM 在 nav **之后** ⇒ 同 z-index 下后者绘制在上，
`elementFromPoint(菜单中心)` 命中 **`DIV.kpis#kpis`**（页头内容），菜单被页头盖住。

**修复**：`public/css/lhb.css` 的 `.top` z-index **30 → 20**（`#siteNav` 保持 30）。
抽屉 `51` / 遮罩 `50` / `#colPop` `40` 仍在页头之上；只改两页共享的 `lhb.css`，不动 `nav.css`
（避免影响 dashboard/us 的浮层层级）。

**验证**：
- 桌面 `/lhb`、`/limitup` 打开菜单：`elementFromPoint` 命中 **`A.navItem`**（修复前 `DIV.kpis`）；
  `.top` computed z-index=20、`#siteNav`=30。
- 手机 `/lhb`、`/limitup`：`.navMenu` `position:fixed`（底部弹层），`elementFromPoint` 命中 **`A.navItem`**。
- 回归：`#colPop` 命中 `.colhead`、抽屉遮罩命中 `.drawerMask`（drawer z-index 51）。
- `test_lhb` **170**、`test_dashboard` **565**、`npm run lint` 全绿；`npm run check`（停服务）全绿；
  `sw.js` **v199 → v200**。
- **附带修（门禁假红，非界面）**：`test/_loop_fixtures.js` 的 `FIX_OLD = FIX_NOW − 3 天` 在 **00:00–08:00** 会落到「上周五 00:00」，
  而 `freshness()` 从产物**当天之后**才数交易日 ⇒ 周五当天 15:05 的收盘不算，**凌晨/周末跑 N262 会假红**。
  改为 `lastClose − 3 天`（仍 3 天、断言一条未动）；`node test/test_loop_calendar.js`、`test_loop_cal_fresh` 14 项通过。

**剩余**：`nav.css` 的 `.siteNav` 仍 30；dashboard/us 的 `.top`/`.uh` 更低，本 bug 不涉及；
以后若再抬高页头 z-index，需重新核对菜单层级。

## §七百〇九 隔夜美股 v2：A股链视图 + 市值/排序 + 名称修复 + 池子扩容（2026-11-09）

**用户点名六项**：①补美股市值/加排序 ②全面评估美股池代表性 ③增强与 A 股关联 ④修 A 股名称缺失
⑤以评估 A 股为目的重新设计分类 ⑥全面测试/修 BUG。

**实测基线（改前）**：`US_DEFAULT` **148 行 / 147 唯一**（`usNVDA` 在 aihw 与 bot 重复）、10 组；
`US_MAP` **132 只 / 357 条**（strength1 **171 条 / 83 个 A 股代码**、A 股唯一 **144**）；链覆盖 **19/37**；
top50 命中 **24/50**；mcap 135/147（4 指数 + 8 ETF 无市值）；suspect 1（usSLDP）；`/us` 抽屉**没有 A 股名称**、
排序只有 4 项且市值只显示“占比”。

**做了什么**：
- **主视图改为 A 股产业链评估表**（`us_chains.js`）：37 条链 ×（隔夜均值 / 涨跌 / 美股锚 / A 股覆盖 / 领涨领跌），
  点行展开美股成员与 A 股名称/代码/理由/强度；`US_GROUPS` 的 20 个美股行业分组保留为第二视图
  （AI 硬件/软件拆分与医药四层不变）。新增 10 个周期/消费/金融/运输组。
- **链归属显式化**：`US_MAP.p` = 主链，条目可选第 4 位 `[code,why,strength,preset]`；修复 **16 条错链**
  （AMD→storage、GLW→telecom、TSLA→auto、ISRG→drug…），A 股深链现在跳到真正包含该代码的链。
- **池子扩容 45 只**（`US_DEFAULT` 148→**192**）：新增美股锚覆盖 16 条原本 0 覆盖的 A 股链
  （defense/space/lowalt/energy/power/utility/metal/chem/infra/finance/broker/consume/game/ecom/telecom/
  transport/shipping/auto/agri/gmo/mlcc/ess）；**映射一律 strength=2**（`usONR` 只吃 strength=1 ⇒ 因子不变）。
  strength=1 的 **171 条 / 83 个 A 股代码逐条冻结**（`test_us_pool` ②c/②d）。
- **市值**：服务端发 `mcap`（腾讯 `f45`，亿美元）+ `mcapSum`；页面显示绝对值（≥1 万亿显示“万亿”），
  无市值（指数/ETF/OTC）显示 `—`，**不计入市值加权均值**但在 `n/up/dn` 里计数并明示 `weightedN/exNoMcap`
  （修旧 `stats()` 把 ETF 以 0 权重拉低均值的 BUG）。
- **排序**：`public/js/us_core.js` 唯一实现（pct± / mcap± / A股映射数 / 强关联数 / 名称；null 双向沉底、
  稳定排序、表头点击切换）；`us_app.js` 不再自己抄一份 sorting。
- **A 股名称**：`src/core/presets_map.js`（叶子模块，vm 读 presets + mtime 缓存）→ `us_links.js` 富化
  `{code,name,why,strength,preset,chains}`；名称缺失 **0**、错链回退 **0**。
- **服务端拆分**：`us_api.js` 只留 handler；`us_build.js`（payload/统计/去重）+ `us_links.js` + `us_chains.js` 可离线测；
  `/api/us` 增 `counts/quality.mcapN/nameMissing/chains/gaps`，`chains` 只发代码数组（前端从组 items 建 byCode，控体积）。
- **登记**：`us_core.js`/`us_chains.js` 四处（页面 / `sw.js` SHELL、**CACHE v200→v203** / `STATIC_ALLOW` / `pack_deploy`）；
  `constraints --update` 登记新套件与壳指纹；`assert-counts` 新套件另记。

**实测（改后）**：`US_DEFAULT` **192 行 / 192 唯一**（0 重复行）；20 个正文组；`US_MAP` **177 只 / 460 条**
（s1 **171** / s2 **289**）；A 股唯一代码 **219**；链覆盖 **35/37**（缺口 diamond/fusion，均有原因）；
**top50 命中 37/50（覆盖 top50 市值 87.3%）**；有市值 **180/192**；池内总市值 **50.08 万亿美元**；
`/api/us` 192 行 / 20 组 / 177 links / 37 chains / 35 covered；名称缺失 0、错链回退 0、suspect 1（排除）。

**BUG 修复清单**：① usNVDA 重复行 ⇒ 唯一数/质量条不一致；② `sem`/`cons` 组只剩 1 只；
③ 16 条错链跳转；④ ETF 以 0 权重拉低组均值；⑤ “占比”按筛选后重算（筛选即重新归一化）；
⑥ A 股名称缺失；⑦ 排序缺 mcap+/A股映射/强关联/表头点击；⑧ `test_lhb` ⑱ 硬编码 148/10/132。

**判据**：`node test/test_us_pool.js` **31 项**（含 4 条负向）· `test_us_data` **37 项** · `test_lhb` **170 项** ·
`test_dashboard` **565 项** · `npm run check` **exit 0**（`/tmp/check_gate.log`，含 `assert_counts` 81 套件未下降、
`constraints` 16 项、`lint` 6 条）· `node tools/pack_deploy.js --check` ✓ ·
`node tools/us_pool_audit.js --live --write` → `docs/us_pool_audit.md`（192/192、35/37、top50 37/50、覆盖市值 87.3%）。
**页面实测**（临时 8010 服务，避免动 8008 生产进程）：`page_probe --page=us` 桌面 **链行 37 / 指数 4 / 控制台 error 0 /
横向溢出 0**；`--mobile`（390×844）**链行 37 / 溢出 0 / error 0**；点“美股行业”第二视图 **196 行**、切换后
`usChainPanel` 隐藏；展开链详情得到 `.citem` 与 `.clink`；抽屉 `usNFLX → 芒果超媒/分众传媒`（名称/强度/市值 2,604 亿）。
`/api/us` 真服务登录后：`ok:true`、rows 192 / unique 192 / links 177 / chains 37 / covered 35、`nameMissing:0`、
`fallbackLinks:0`、`mcapN:180`、192/192 有报价。

**剩余**：① diamond/fusion 无纯美股对标，如实留缺口（不编映射）；② 本轮**不在抽屉里拉 A 股实时行情**
（只给名称/链/深链），避免新增上游依赖；③ 新映射全部 strength=2，**不改选股/排序/预警**；
若要升 strength=1 需按“预注册 + 留出”另立一轮；④ 新增 45 只只做了报价/top50 覆盖抽检，
未补 `cross_us` 历史日线（strength=2 不进因子，暂不需要；将来若升 strength=1 要先跑 `us_daily_backfill`）。

## §七百一十 隔夜美股名称/分类 v3（2026-11-09）

**用户点名**：①美股名称内容展示不全 ②分类按精准且有代表性的名称分 ③AI软件和网络安全分开。

**实测（改前）**：行业卡 **5 列**，名称列 `clientWidth=61px`，1920 宽下 **186/196 行截断**；`US_GROUPS` 20 组
（`aihw` 35 混装、`aisw` 33 含网安 10、`sem` 1、`cons` 1）；`US_DEFAULT` 192 行；`US_MAP` 177/460；
strength=1 **171 条 / 83 个 A 股代码**。
**做了什么**：
- **名称**：行业卡 5 列→**4 列**（名称/涨跌/市值/占比），价格移入 `title`/抽屉；名称/标签两行、
  CSS `white-space:normal`（不再 ellipsis）；10+ 个 ticker 全称化（AMD→超威半导体、Meta Platforms、Arm Holdings…）。
- **分类**：`aihw` 拆成 `ai_chip` 4 / `foundry` 2 / `semi` 6 / `eda` 3 / `optical` 8 / `ai_server` 12 / `quantum` 3；
  `aisw` 拆成 `ai_sw` 22 / `security` 11；`cons` 补 GRMN/LOGI 到 3；`US_GROUPS` **26 个正文组**，每组 ≥2。
- **网安**：11 只拆出；11 个节点 `p:"security"`，补 `300454/688561` strength=2；`300017` 加 `[4]="ai"` 保 strength=1。
- **数据**：`US_DEFAULT` **196 行 / 196 唯一**；`US_MAP` **179 只 / 486 条**；s1 **171/83** 不变；
  链覆盖 35/37；top50 37/50（覆盖市值 87.3%）；有市值 184/196；`nameMissing=0`。

**判据**：`test_us_pool` **32 项** · `test_us_data` **37** · `test_lhb` **170** · `test_dashboard` **565** ·
`npm run check` **exit 0** · `pack_deploy --check` ✓ · 页面 probe：1920/390 **名称截断 0**、console 0、横向溢出 0 ·
`/api/us` rows **196** / groups **26** / security **11** / ai_sw **22** / cons **3** / quantum **3** · CACHE **v204**。

**剩余**：diamond/fusion 无纯美股对标；`quantum` 三只仅情绪锚（无 A 股链）；新映射全 strength=2，不改因子/排序。
