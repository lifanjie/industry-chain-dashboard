# Loop Engineering 方案 —— 让看板自己观测、自己修、自己验、自己记账

> 状态：已落地（`src/core/loop_*.js` + `scripts/loop.js` + `test/test_loop.js` / `test/test_loop_safety.js`
> / `test/_loop_fixtures.js`）。
> 本文是这套东西的**契约**：它凭什么敢自动改、改到什么程度、怎么回滚、什么绝不许碰。
> 与 `docs/工程化改造方案.md` / `docs/工程结构评估与优化方案.md` 同一风格：先讲"为什么"，再讲"判据"。

## 一、为什么需要它（缺的是"闭环"，不是"更多脚本"）

本仓已经有两台很强的机器，但它们**各管一段、彼此不说话**：

| 已有 | 它做什么 | 它不管什么 |
|---|---|---|
| `src/server/close_chain.js`（13 步收盘链） | 按依赖顺序**跑**生成器，逐步报 ok/skipped/error | 跑完就结束了。某步 `error` 只在日志里躺一行；某步被**守卫静默跳过**（产物陈旧）根本没人回来看 |
| `npm run check`（全门禁） | **拦**住不合格的代码 | 只在"有人记得跑"时拦。红灯红了之后"谁去修、修完怎么认证、这次修动为什么成立"没有载体 |
| `docs/roadmap.md` | 人工记账 | 每条都要人手写 |

于是出现三类**真实发生过**的静默故障（都有实测记录）：

1. **数据看起来有、其实是搬来的**：`data/history/` 里 `20260923` 存档 917 行 `mainFlow` 全为 null
   ⇒ `Signals.flowStreak` 遇 null 就停 ⇒ 全市场"连续净流入/净流出"两类信号恒为 0 只，而界面只会说"今天没有"。
   实测分布（`20260923` 917/917 缺、`20260924` 779/929 缺、`20260925/26/27` 全部为 `mainFlowCarriedFrom` 搬移口径）。
2. **链跑过了，但某步没落盘**：`close_chain.js` 的产物 mtime 核对只打在日志里，
   没有人把"板块列表沿用 09-19 旧份"这类情况变成下一轮的输入（该故障**上线告警当天就命中真实故障**，靠的是人看横幅）。
3. **门红了就"改门"**：仓库自己承认这条漏洞实测过 —— 删断言 / 抬基线 / 从 `check` 里摘命令都能变绿，
   所以才有了 `constraints.js` 的四条棘轮。

**Loop Engineering 补的就是中间那一段**：把 `链的产物`、`数据健康`、`门的结论` 变成**观测**，
定级成**问题**，映射到**白名单动作**，修完**复验**，**记账**，然后下一轮。

```
OBSERVE ──▶ DIAGNOSE ──▶ ACT ──▶ VERIFY ──▶ RECORD ──┐
   ▲                                                  │
   └────────────── 下一轮（收敛判据：无动作可做）─────────┘
```

## 二、自主权边界（用户 2026-09-27 拍板：**全自主 + 自动提交**）

选的是最强档：循环可以自己改代码、自己跑门、绿了自己 `git commit`。
因此下面的红线是**这套设计成立的前提**，不是建议。

> ⚠ **这张表被一次对抗性审计逐条打过（2026-09-27）**：当时确证 18 条缺陷，R2/R3/R4/R6/R7 **全部有漏洞**。
> 最狠的一条：`git status` 读不到时，旧实现把**「读不到」当成了「干净」** —— 代码动作照跑、
> 走 `git add -A` 可能把你的未提交工作一起提交，验证不过时 `git checkout -- .` 再**不可恢复地删掉它**。
> 另一条同级的：`git status --porcelain` 的八进制转义没还原 ⇒ 含**中文路径**的提交必然
> `fatal: Invalid path` 且不回滚（本仓文档几乎全是中文路径）。
> **上一版这张表有三个不存在的标识符**（`gitDirty` / `loop_core.revertRound` / `loop_core.commitRound`）——
> 一张用来追责的红线表却指不到代码。现在表里的符号都是真的，且每条都点名守它的那条断言。

| # | 红线 | 实现处（真符号） | 判据（哪条断言守着它） |
|---|---|---|---|
<!-- ⚠ 下面"判据"列里写 `test/test_loop.js` 的断言，**跨层那些**（R1/R2*/R3*/R5/R7/R10*/R11）实际在
     姊妹套件 `test/test_loop_safety.js`（§9–§12）里 —— 两套按关注点拆开、共用 `_loop_fixtures.js`，
     表里不再逐个改文件名，只在此交代一次。 -->
| R1 | **绝不 `git push`**、绝不改远端、绝不 force / `reset --hard` | `loop_git.js` 里**能改仓库状态**的只有 `commit` / `revert`（其余导出是常量 `CFG`/`CLEAN_EXCLUDES` 与纯解析器 `unquotePath`/`splitRename`/`parsePorcelain*`；⚠ **别再写"只导出 status/changedSince/commit/revert"** —— 实测是 **11 个**导出，那句话早就漂了，见 §九 N56），且这两条的 argv 由固定白名单拼装 | 「git 的每一次调用都不含 push/remote/--force/reset --hard」——**行为断言**，逐条扫 argv；另加**入口级静态守卫**：`loop_git` 源码里不许出现 `push`/`remote`/`fetch`/`-x`/`--force`/`--hard`/`--no-verify` 字面量（§N56） |
| R2 | **起点必须干净**：有未提交改动 ⇒ 禁用代码动作（数据动作仍可做），**并且绝不许回滚** —— 回滚按**整棵树**还原（`reset` + `checkout -- .`），脏起点意味着树上还有别人的活 | `loop_core.runRound` 的 `if (!gitUsable \|\| git.dirty)` 过滤 `kind∈{code,agent}`；`codeTouched` 从"当前是否脏"里**减掉起点的脏**；`loop_git.revert({startDirty})` 直接拒绝（一个 git 命令都不发） | 「丢弃全部 code/agent 动作、不提交」+「起点就脏 + 门红 ⇒ **不回滚**、`reset`/`checkout` 一次都没发、也不跑全门」（`§N15`） |
| R2b | **「读不到」不等于「干净」**：`git status` 失败 ⇒ 同样禁用代码动作**并禁止提交** | `loop_core` 的 `gitUsable = git.ok === true` | 「git 读不到时**一次 `git add` 都没发生**」 |
| R2c | **中途读不到 ⇒ 状态未知**：轮首正常、动作后读不到 ⇒ 跑全门但**不提交、不回滚**，记 `unsafe` + `needsHuman` | `loop_core` 的 `gitLostMidRound`（且要求**轮首是干净的** —— 轮首就脏时本轮从未允许过代码动作，那是假警报） | 「git 中途读不到 ⇒ `unsafe`、needsHuman、不提交」+「仍跑了全门」 |
| R3 | **红了必回滚，且回滚后复验回到起点** | `loop_git.revert()`：`reset` → `checkout -- .` → **再读一次 `status()`** 判 `restored` | 「回滚后复验工作区已回到起点」+ 负向「checkout 没真还原时 `restored:false`」 |
| R3b | **回不回滚只看代码侧**：校验阶梯分档 `codeOk`/`dataOk`，数据侧没复核成功**绝不推翻**已过 `npm run check` 的代码 | `loop_verify.ladder()` 的分档 + `loop_core` 的 `codeFailed` | 「数据侧无法复验但代码侧过全门 ⇒ 不回滚，只记 `dataUnverified`」 |
| R3c | **提交失败也要如实报脏**：不假装回滚，明确说"工作区仍是脏的、下一轮会禁用代码动作、请人工处理" | `loop_git.commit()` 的两个失败分支都返回 `dirty:true` + 指引 | 「提交失败时如实报「工作区仍是脏的」并给人工指引」 |
| R4 | **绝不自动写门禁基线**（`constraints --update` / `lint --update-baseline` / `assert-counts --update`）——除非显式 `--allow-baseline-update` | `loop_act.writesBaseline()`；拦截在 `executeOne` **调用 `run` 之前** | 「写基线的动作在调用 run 之前就被拦下」（不依赖动作首行自觉）+「`fixer.shell-cache-bump` 不写基线」 |
| R4b | **不继承会放宽门禁的环境变量**：三个 `*_ALLOW_*` 在派生子进程前删掉（★ N283：反过来，**`data.*` 动作的子进程必须拿到 `DSH_DATA_DIR=ctx.dir`** —— 否则 `--dir=<临时根>` 只重定向观测/台账/证据包、产物落进**真数据根**；只给 `data` 类，`code`/`agent` 有意不注入） | `loop_act.childEnv()` / `GATE_LOOSENING_ENV` / ★ N283 `executeOne` 的注入层 | 「`defaultRunner` 会剔掉三个会把门禁改松的环境变量」+「`data.*` 的子进程拿到 `DSH_DATA_DIR=ctx.dir`、`code` 不注入」 |
| R5 | **绝不动 `data/`、`dist/`、`backups/`**：清理未跟踪文件默认关闭；开了也必须带 `-e` 且**绝不用 `-x`** | `loop_git.CLEAN_EXCLUDES` + `revert({untracked})` | 「必须带 -e data/dist/backups 且绝不用 -x」 |
| R6 | **上游不许被打**：只对**最近 `--recent-days`（默认 7）个存档日**内的缺口出手 | `loop_diag` 的 `flow.missing-recent`（`args.days = recentDays`）；`flow.missing-old` **没有自动动作**；★ N175：`src/core/loop_diag_actions.js` 的 `forcedRecently()` —— 同一个 `force` 动作（强制重取 ⇒ 真打上游）在最近 8 轮里已经**成功**跑过而问题仍在 ⇒ 撤下、交 agent/人工（不数 issue id：健康面的 id 会随严重度换代，见 §九 N175） | 「老缺口只有证据、没有自动动作」+「最近窗口里**成功跑过**同一条 `force` 动作 ⇒ 本轮不再发它」（§N175） |
| R7 | **每轮一个提交、可逐个 `revert`**：提交信息带轮次前缀，stdout 打印回滚命令 | `loop_git.commit()` + `loop_core` 的 `revertHint` | 「提交信息带轮次前缀与回滚命令；只 add 明确给出的路径」+「提交清单在门禁跑完之后重取」 |
| R8 | **不确定的事不自动做**：需要"发明代码"的改进走 `--agent-cmd`，产物必过门禁 | `loop_act.ACTIONS["agent.dossier"]` | 「`pending` 是独立状态，**不计入成功**」 |
| R9 | **有外部副作用的动作默认不执行**（`alerts` 会经 `alerts_server` 真推送告警） | `loop_act.sideEffectsOf()` + `data.chain-step` 的 `sideEffects`；要 `--allow-push` | 「闸门 A16：alerts 会真推送 ⇒ 默认不执行，要 --allow-push」 |
| R10 | **失败必须是失败**：`phase` 一律从 `executed` + **阶梯分档**派生，从不默认成功；清单共 8 个：`failed`/`blocked`/`deferred`/`nochange`/`unsafe`/`noop`/`verified`/`committed` | `loop_core` 的 phase 派生 | 「全部动作失败 ⇒ phase=failed 且 stop=true」+「phase 的初值不是 `"ok"`」+「`unsafe` 轮不提交」 |
| R10b | **硬判据失败单独进退出码**：缺口未下降 / 存档可读天数减少 / 冒出新的 blocker ⇒ 退出码非 0，**即使代码侧过了全门并已提交** | `loop_verify` 的 `hard:true` 三条 + `ladder().dataHardOk` + CLI 的 `hardData` | 「硬判据失败 ⇒ dataHardOk=false」「软失败（某条 issue 没消失）⇒ ok=false 但 dataHardOk=true」+「退出码契约 1 / 4」 |
| R11 | **"我修不了"不许说成"没事可做"** ——**两种形态都要挡住**：① 计划为空但有 blocker；② 计划非空但动作全被闸门挡下且仍有 blocker | `converged = plan 为空 && 无 blocker`；两种形态都记 `blocked`、退出码 **4** | 「有 blocker 但无可用动作 ⇒ phase="blocked"、converged=false、stop=true」「动作全被挡下 + 仍有 blocker ⇒ `blocked`，不是 deferred、更不是收敛」+「无 blocker 且动作只 pending ⇒ 才是 `deferred`」 |
| R12 | **参数取值不许静默回落默认值**：数值参数非数字/为空 ⇒ 退出码 **2**（旧实现 `NUM()` 回落默认值 —— `--budget=4O` 等于**关掉无人值守的时间闸门**、`--every=abc` 会立刻真跑一轮）。⚠ **N55 把这一条扩到"无意义取值"**：`0`/负数**是合法数字** ⇒ `--days=0`/`--recent-days=0` 被 `o.days \|\| DEFAULT` 静默换回 30/7、`--budget=0` 让 `if (o.budget)` 为假 **照样关闸门**、`--rounds=0` 被 `Math.max(1, …)` 吃掉 ⇒ 现在按**每参数的合法下界**（`NUM_MIN`）一律 exit 2 | `scripts/loop.js` 的 `badNumbers()`（`validateValues()` 的第一道，早于任何执行/取健康面） | 「数值参数非数字 ⇒ 退出码 2」+「**一轮都没跑**（台账没被写出来、没打印轮次横幅）」+「合法数值照旧放行」（`test/test_loop_regressions.js`）+「`0`/负数 ⇒ 退出码 2 并说明下界，`--every=0` 仍合法」（`test/test_loop_report.js` §N55） |

## 三、观测面（OBSERVE）—— **不重复实现任何已有判定**

这是本设计最要紧的一条纪律：`/api/health` 的数据健康判定**已经有唯一实现**
（`src/core/snapshot_health.js` + `server.js` 的 `/api/health`）。循环**消费**它，不抄第二份。

| 观测项 | 来源（单一真相源） | 为什么 |
|---|---|---|
| 数据健康等级与逐条结论 | **HTTP `GET /api/health`**（推荐同轮带上 `--health-url`） | 服务在跑时，循环看到的和用户看到的**是同一份结论**；服务没跑时该项记 `未观测`，不猜 |
| ↳ 取健康面的**凭据** | **账号**（`--health-user`/`--health-pass` 或环境变量 `DSH_HEALTH_USER`/`DSH_HEALTH_PASS`；循环自己 `POST /api/auth/login` 换会话）· 或现成会话 `--health-cookie` / `DSH_HEALTH_COOKIE` | `/api/health` 在**登录守卫之后**（匿名 401）⇒ 裸 `--health-url` 拿不到。**无人值守给账号**：会话过期（HTTP 401）会**自动换一次并重取**，不必人工换 cookie。⚠ **登录失败不重试**（服务端按 IP 计失败次数，5 次锁 5 分钟 ⇒ 重试会把运维锁在门外）；密码与 cookie **都不进日志**。
⚠ 这三个 `DSH_HEALTH_*` **也不传给子进程**（`loop_act.SECRET_ENV`：npm / git / 收盘链步骤 / 外部 agent 都拿不到）——
一次 `export` 不会随 `process.env` 漏进构建工具与 agent 的进程树；代价是子进程里再起一个 loop 要自己再给凭据。
⚠ **连接层一次性失败会重试一次**（2026-09-27 实测：数据动作跑完 25–36s 后**第一次**连接拿到 `ECONNRESET`（2ms），
400ms 后同一 cookie 立刻 200 —— 服务没重启）。只重试 `连接失败`；HTTP 状态码与"形状不像健康面"**不重试**（那是服务器的判断）。⚠ 2026-09-27 修掉一条**假观测**：旧 `fetchHealth` 只 `JSON.parse`，把 401 的 `{"error":"unauthorized"}` 当成健康面（实测打印「健康观测：? · undefined」）⇒ `health.unobserved` 消失、健康规则永不触发，**比"未观测"更坏**。现在只认 **2xx 且带 `level`**，否则记「未观测（HTTP 401 / 形状不像）」 |
| 链产物新鲜度/缺失 | `close_chain.js` 的 **`STEPS` 表**（`products` 字段） | 产物的唯一权威清单就是那张表；另抄一份必然漂移 |
| 上轮/连续命中情况 | `data/loop_log.json`（由 `loop_core` 读出来当 `diagnose` 的 `ctx.ledger`） | **`loop_observe` 不读台账**（审计抓过这条：旧文档写它读，实际全文不出现 `ledger`）；台账只服务自省规则 `loop.repeat` |
| 历史存档资金流缺口 | `data/history/YYYYMMDD.json` 的 `mainFlow` / `mainFlowCarriedFrom` / `flowSources` | 这是"连续资金流归零"的根因面，`/api/health` **只覆盖到"存档覆盖行数"**层 |
| **某个存档日到底是不是交易日** | **`src/shared/trading_days.js`**（唯一实现：读 `daily_bars_long.js` 的 `DATES_LONG`，**只读文件头**） | 决定"搬移是不是问题"：周末/节假日没有新报价 ⇒ 搬移正常。⚠ **存档自己那份 `nonTrade` 标只认周末**（中秋 09-25 就漏了）⇒ 不能拿它当唯一判据 |
| 门禁现状 | `node scripts/lint.js --quiet`（快，含结构门/约束门） | 便宜探针；完整 `npm run check` 放在 VERIFY，一轮只跑一次 |
| 工作区/HEAD | `git status --porcelain` / `rev-parse` | R2 的判据 |

## 四、诊断规则（DIAGNOSE）

规则是**表驱动**（`loop_diag_rules.js` 的 `RULES`，由 `loop_diag.js` 再导出 —— N236 拆出，让判据与措辞有行数空间），
每条含 `focus / level / when / evidence / actions`。
⚠ 另有可选的 `steady: true` = **常态/成功类**（`repo.clean` / `picks.dossier`：设计上每轮都该命中）——
它们**不进自省**（N23）：常态命中的"连续轮数"不含信息，把"门禁探针全绿、工作区干净"升成 warn 是范畴错误。
四类 focus 与用户勾选的四项一一对应：`data`（数据新鲜度自愈）、`picks`（选股质量迭代）、
`gate`（代码与门禁健康）、`robust`（生产链路健壮性）。

**表里就是这 19 条**（`loop_diag.RULES` 的长度被断言钉住：加规则必须同时加覆盖用例），
外加一条**运行时合成**的 `loop.repeat`：

| # | id | focus | level | 触发 | 映射动作 |
|---|---|---|---|---|---|
| 1 | `flow.missing-recent` | data | blocker / **info**（按规模） | 最近 `recentDays` 个存档日内有 `mainFlow` 为空；**成规模**（≥20 只 **或** ≥5% 行）才是 blocker，个别票（停牌、`amount=0`）降为 **info 且不给动作** | `data.flow-gap`（**仅成规模时**） |
| 2 | `flow.missing-old` | data | warn | 更早的存档日有空缺 | **无**（R6：只出人工命令，不自动抓） |
| 3 | `flow.carried` | data | warn / **info**（非交易日） | 最新存档日 >50% 行是搬移口径（`mainFlowCarriedFrom`）；**非交易日**由**独立交易日历**判（`trading_days.js`，含节假日），降为 **info 且不给动作** | `agent.dossier`（**仅交易日**） |
| 4 | `flow.coverage` | data | warn | 最新存档日行数 < 历史最大行数 × 0.95 | `agent.dossier` |
| 5 | `flow.unreadable` | data | blocker | 有存档日**读不出来**（JSON 解析失败） | `agent.dossier` |
| 5b | `flow.archive-missing` | data | warn | 有**整天**没有存档的**交易日**（判据 = `trading_days.coverage`；日历**判不了**的日子不算缺，**无自动动作**：快照只能当天抓，无法追溯重建 ⇒ 只留证） | 无（R6 的老纪律） |
| 6 | `chain.product-missing` | data | blocker | `STEPS` 里某步的产物一个都不存在（★ N277：证据与动作 `why` 必须点明「**先看** `chain_last_run.json` 里这一步的 status/detail；只有那份**读不到 / 没有这一步**时才叫『循环看不到』」） | `data.chain-step:<key>` |
| 7 | `chain.product-stale` | data | warn | 产物 mtime ≥ 3 天（★ N269：证据里附**最近一次链跑**里这一步的结果 —— 是 SKIP（附它自报的原因）还是 error，此前只能写"循环看不到"；★ N270：那一格还**分类**说清 `ok`+产物动了 / `ok`+**一个都没动**（跑了没落盘）/ error / skipped） | `data.chain-step:<key>` |
| 8 | `chain.product-ancient` | data | blocker | 产物 mtime ≥ 7 天（链实际上没在跑） | `data.chain-step:<key>` |
| 9 | `chain.step-lag` | robust | warn | 某步产物落后"最新产物" > 1.5 天 ⇒ 链内有步骤掉队（★ N262：参照点**只取非运行期状态步骤**：`alerts` 的 `alerts_log.json` 由长驻服务随时追加，被排除且逐个点名；★ N267：**收盘窗口没开的步骤不是掉队** —— 声明 `window:"close"` 的 9 步在本地 <15:05 时降为 **info** 且**不发动作**，窗口已开的照旧 warn + 动作；★ N277：证据尾与动作 `why` 也必须改口 —— 先看 `chain_last_run.json`，只有读不到/没有这一步时才退回「循环看不到」；★ N286：证据尾还要挂 `snapBlockedNote()` —— 健康面报上游冷却/抓取失败时明说「**在等窗口 ≠ 会自己好**」（链只在**快照成功后**被触发，`server.js` 的 `onAfterSave`）） | `data.chain-step:<key>` |
| 10 | `health.error` | data | blocker | `/api/health` 等级 error（**`freshRequired`**） | 由 health 明细映射（板块陈旧→`data.chain-step:sectors` 等） |
| 11 | `health.warn` | data | warn | 等级 warn（含 `boardsStale` / 腾讯降级源 / 两融复核不一致）（**`freshRequired`**） | 同上 |
| 12 | `health.unobserved` | robust | info | 本轮没取到 `/api/health` | 无（**不猜等级**）；N32：说明里必须给出**点亮方式**，否则这条告警不可行动 |
| 13 | `gate.red` | gate | blocker | `scripts/lint.js` 退出码非 0 | 按违例文本映射：壳缓存→**N108**：没开 `--allow-baseline-update` 时只发 `fixer.baseline-record`（bump 单独跑注定被回滚），开闸才发 `fixer.shell-cache-bump`（与 record 成对）、roadmap 体量→`fixer.roadmap-archive`、门禁棘轮→`fixer.baseline-record`，其余 `agent.dossier` |
| 14 | `git.dirty` | gate | warn | 工作区有改动（或 `git status` 读不到） | 无（并触发 R2/R2b 的过滤） |
| 15 | `repo.clean` | gate | info | **lint** 探针全绿且工作区干净（**不是**全门 —— 全门 `npm run check` 只在做代码动作时由 L3 跑；见 N211） | 无 |
| 16 | `picks.dossier` | picks | info | 每轮（`--focus` 含 picks 时）固定产出 | `agent.dossier`（仅当配了 `--agent-cmd`） |
| 17 | `server.stale` | robust | warn | **跑着的服务是旧代码**：`<数据根>/server_started.json` 的启动时间早于 `server.js`/`src/**` 的最新 mtime（`loop_*.js` 除外；**pid 不活就不算** —— 服务停了留下的记录不报，N201） | **无**（重启有外部副作用 ⇒ 只给人工命令：`systemctl restart dashboard` / `node server.js`） |
| 18 | `ledger.stale-trading` | robust | warn | ★ N295：**环路自己"该跑的那天没跑"** —— 台账最近一轮之后有**完整走过**的交易日（那天 16:40 之后）却没跑（判据 = **唯一实现** `loop_ledger.staleTradingItem()`，与 `--status` 同一份；日历/台账/时钟由 `dctx` + `obs.now` 注入，判不了就不报）。动机：这条事实此前**只在 `--status` 那一面**，`--dry` 的诊断与证据包里一个字都没有（实测 2026-09-30：最近一轮本地 02:01、当天交易日、15:40 窗口早过） | **无**（补一轮是人工/定时器动作 —— 证据里给出 `npm run loop -- --once --auto-commit --health-session=auto`；⚠ 本轮正常完成即消除，"连续出现"才说明定时器没触发） |
| 合 | `loop.repeat` | robust | warn | 同一 issue **连续 ≥3 轮**未消 ⇒ 自动修复无效；⚠ `steady` 类不计（N23）；`freshRequired` 类的"连续"**只数观测到的轮次**（N26：健康面取不到的那轮缺席 = 不知道，不是"好了"）；**等级默认不改**（N27：只有规则显式声明 `escalateOnRepeat` 的才抬，今仅 `health.unobserved`） | **在位**分支：升级该 issue 并**撤下它的 `force` 动作**（N22）⇒ 改出 `agent.dossier`；**合成**分支（本轮未命中）：`agent.dossier`（**总是**给 —— N25：否则它会是个没有动作的 warn，整轮被报成「收敛」） |

**`loop.repeat` 是这套东西的"自省"**：没有它，循环会永远重复同一件无效的事，并且每轮都"成功"。
⚠ 这句话在 2026-09-27 之前**代码上并不成立**：升级只改等级、动作照发（实测第 17/18/19 轮连打三次
`force` 全量重取，各 27.7/28.6/29.2s、输出逐字相同，而**上游正限流**）—— 动作面由 N22 补上。
**`freshRequired` 是 A3 的修法**：判据只存在于 `/api/health` 返回值里的动作，只有在"动作后能重新取到
健康面"时才允许执行 —— 否则它必然判失败，还会把同轮已过门的代码改动一起回滚。

**chain-step 的顺序由 `loop_diag.orderChainSteps()` 保证**（A8）：多个收盘链步骤同时要跑时，
按 `STEPS` 表下标重排，而不是按"问题严重度"排 —— 后者会把 `index`（blocker）排在 `bars`（warn）前面，
于是拿昨日大盘比今日个股，**不报错、只静默产错数据**。

## 五、动作白名单（ACT）

动作分三类，**唯一实现**在 `loop_act.js` 的 `ACTIONS` 表：

### 5.1 数据动作（`kind:"data"`，默认自动执行）

| id | 实际命令 | 为什么安全 |
|---|---|---|
| `data.flow-gap` | `node src/server/history_backfill.js --flow-gap --days=<D>` | 只补 `mainFlow/xlFlow/mainPct` 三列、幂等、自带新浪限流退避（`--pace/--conc`）；且 R6 限定只对最近 N 天出手 |
| `data.chain-step` | `node --expose-gc --max-old-space-size=4096 src/server/close_chain.js --only=<key>`（参数 `force:true` 时追加 `--force`） | 复用收盘链的**顺序与守卫**（未到收盘/当天已生成会自动 skipped）；不新增第二条执行路径。⚠ **`force` 是必需的**：`fetch_sectors.refresh()` 有"当天已生成"的幂等守卫，而"板块列表沿用旧份/降级"这类问题**当天**就得重取 ⇒ 不带 force 时动作 ok、步骤 SKIPPED、复验**必然**失败（2026-09-27 §二百二十八实测）。现在诊断对那条 issue 直接给 `force:true`；**其它步骤不给**（别把别人的守卫一起按下去）。⚠ `step=alerts` 会经 `alerts_server` **真推送告警** ⇒ 它带 `sideEffects:["push"]`，默认不执行（R9，要 `--allow-push`） |

### 5.2 代码动作（`kind:"code"`，必须过 VERIFY 才提交）

| id | 做什么 | 风险档 |
|---|---|---|
| `fixer.shell-cache-bump` | `public/sw.js` 的 `SHELL` 内容变了但 `CACHE` 没升 ⇒ **只升 CACHE 版本**（不碰基线；升完 `constraints` 的违例就消失了，基线里的 digest 由人工 `npm run constraints:update` 记录，本动作把那行命令打印出来） | 安全（A6 修法：旧实现顺手跑了 `constraints --update`，那正是 R4 禁止的基线写入） |
| `fixer.roadmap-archive` | `node scripts/archive_roadmap.js --keep=15 --apply`（幂等，节内逐字节照搬） | 安全 |
| `fixer.baseline-record` | `constraints --update` / `lint --update-baseline` / `assert-counts --update` | **`writesBaseline:true` ⇒ 默认只出人工命令**（R4），且拦截发生在调用 `run` 之前 |

### 5.3 证据动作（`kind:"agent"`）

`agent.dossier` —— 把观测 + 问题 + 证据写成 `data/loop_briefs/round-<N>.md`，
如果给了 `--agent-cmd`，就用这条命令把该文件喂给外部 agent（DSH 或任何 agent CLI），
再由循环把它改出来的东西**原样送进 VERIFY**。

> ⚠ 诚实说明：**确定性修复器库覆盖不了的改进，纯 Node 脚本发明不出来**。
> 所以"选股质量迭代"这一路的能力上限 = `--agent-cmd` 那一端的能力。
> 循环在这条路上提供的是**可信的执行外壳**：干净起点 → 证据包 → 门外验证 → 绿了提交/红了回滚。
> 这条边界写在文档里，而不是假装脚本会自己发明因子。

## 六、验证阶梯（VERIFY）

| 档 | 判据 | 何时 |
|---|---|---|
| L1 数据复验 | **重跑观测器 + 重跑诊断**，要求触发该动作的 issue **消失**或等级下降 | 有数据动作后 |
| L2 语法 | `node --check <每个改动文件>`（文件不存在时报"路径问题"而不是"语法错"） | 有代码动作后 |
| L3 门禁全体 | **`npm run check`**（全门禁，条数见 `package.json` 的 `scripts.check`）全绿 | 有代码动作后（这是唯一被认可的"代码级通过"） |
| L4 深验 | `node test/test_picks.js --fast` | 只有改动落在**选股链**时（`--deep` 开）—— ★ N140 起口径是 **`picks_core` 的静态 require 闭包**（32 个 src 文件）+ 抓取层，不再是"路径里有 `picks_` 前缀"（旧判据漏 9 个闭包成员，会让「改动不涉及选股链」变成假话） |

**L1 有三条"不只是看 issue 消失"的硬判据**（都是审计逼出来的）：
① 资金流缺口的**空行总数必须下降**；② 存档**可读天数不得减少**（否则"把存档写坏"会让缺口数字变好看）；
③ **after 不得出现 before 没有的 blocker**（旧实现只查 `from` 那几条，新冒出来的问题从不参与判定）。

**为什么不认"命令退出码 0"当数据验证**：`history_backfill --flow-gap` 在没有缺口时也会退出 0。
判据必须是**问题消失**，否则循环会"每轮都成功、什么都没修"。
**为什么不认动作自报的 `skipped` 当通过**：跳过说明产物根本没动，而复验要回答的正是"产物更新了吗"。

## 七、台账与收敛（RECORD）

- 台账：`data/loop_log.json`（**在数据根、被 `.gitignore` 覆盖**，属运行期状态，不入版本，
  与 `picks_log.json` / `walkforward.json` 同一处置）。保留最近 200 轮。
  表头 = `{version, detailFrom, note, rounds}`：`detailFrom` 给下游"结构化字段从哪轮起可信"（见下）。
   ⚠ **`n`（轮号）靠"**已有最大轮号 + 1**"推进（`loop_ledger.nextRound()`），**不是** `rounds.length + 1`**：
   台账有 **200 轮**上限，到顶后 `slice(-cap)` 会裁掉最早的 ⇒ `length` 恒等于 200 而最大轮号继续涨，
   用 length 会让**之后每一轮都拿到同一个号**（实测：200 轮夹具连跑 3 轮 ⇒ 末尾轮号 `[199,200,201,201,201]`，
   201 出现 3 次 ⇒ `--status` 一串同号行、`cleanup` 的孤儿判定（按轮号比）也糊掉）。见 §九 N50。
   ⚠ **`firstRound` = 文件里现存最早的轮号**（N51）：台账有 200 轮上限，到顶后 `slice(-cap)` 会裁掉最早的 ⇒
   "共 200 轮"**不再是全部历史**。之前文件里**没有任何痕迹**（读者只能以为一共就跑了 200 轮），而更早轮次的
   记录只剩 `loop_briefs/round-N.md` —— 那正是 `cleanup.js` 当"**孤儿**"看、可以用显式档位删掉的那批 ⇒
   不说明就可能默默删掉唯一证据。`--status` 与轮次日志都会点名「最早的 1..N 轮已被裁掉」（日志里带的
   **上限是真实生效的那个**）。⚠ 故意**不记"裁掉多少轮"的累计计数器**：多轮循环里 `led.rounds` 是未裁剪地
   增长的，用 `length - cap` 累加会把裁过的再数一遍；`firstRound` 是**状态**不是事件 ⇒ 幂等、不漂。
   ⚠ **并发写台账：不覆盖、不静默**（N52）：`saveLedger` 落盘前先读盘，若盘上出现"**我们从没见过的轮次**"
   （判据是**轮次身份 = 轮号 + `at`**；并发时两边算出的轮号**必然相同**，只比轮号会漏），就把**本轮记录**
   另存成 `loop_log.json.conflict-<ts>`、**不碰**盘上的台账，并让 `ledger.ok=false`（⇒ 退出码非 0）。
   单实例多轮**不会**误报（内存那份 `rounds` 是我们自己一路 `concat` 出来的，盘上每一轮都在里面）。
   ⚠ 这里**没有锁**：加锁要处理"锁残留把无人值守永久卡住"，那是另一个设计决定；本策略只在"真要丢数据"时发作。
   每轮记录：`{n, at, phase, issues:[id], issueDetail:[{id, focus, level, baseLevel, escalated, repeated, actions, actionIds, title, evidence}], counts, plan, risk, executed:[{action, status, detail, touched, wait}], verify, git:{head, committed, sha, reverted}, ledger:{ok,error}, botched:{ok, dir, patch, bytes, untracked}, stop, converged, ms}`。
  ⚠ `issues` 仍是 **id 数组**（`repeats()` 的连续轮次统计按 id 相减、13 轮历史台账也是这个形状）⇒ **不许改成对象**；
  要看结构化字段就读 `issueDetail`（与 `--json` 是**同一个对象**，因为 `--json` 打的就是 `rounds: results`）。
  例：`{"id":"flow.carried","level":"warn","baseLevel":"info","escalated":true,"repeated":13,"actions":0,"actionIds":[]}`
  ⇒ 下游脚本据此区分「**稳态沉淀**（`escalated:true`）」与「**新鲜告警**（`escalated:false`，此时 `baseLevel===level`）」。
  ⚠ **`actionIds` 是 N45 新增的（2026-09-27）**、与 `actions` 是**同一次映射**（`actions` = 条数，`actionIds` = id 数组）：
  只给条数，下游分不清"这条 blocker **本来就没有**可用动作"与"它的动作**被 `--skip` 排除**了"——
  `scripts/loop.js` 的汇总正是靠它把这两种情形分开说（见 §九 N45）。老轮次没有这个键 ⇒ 下游按 `|| []` 读。
  `verify` = `{ok, codeOk, dataOk, level, applicable, checks}`：⚠ **`applicable` 是本轮新增（N24）**，
  ★ **N265：`checks[].detail` 的上限是 400 字**（`loop_verify_l1.check()` 的 `CHECK_CAP`）—— 超限时**不再静默切**：
  留 360 字 + 明说「原文 N 字 ⇒ 后 M 字**没记在任何地方**」（实测 L3 红门那种 4 条长 ✗ 行的详情明文 **989 字**，
  静默切到 400 时 N261 加的「另有 M 行未列出」与「输出末 2 行」**一句都没留下**，尾部还断在半个词上），
  `false` = 阶梯跑了但**一条判据都不适用**（这一轮没有可验的东西）—— `--status` 的 `验证=` 因此有三格：
  `通过` / `未过` / **`无需`**（老台账没有该字段 ⇒ 照旧按 `ok` 印，**不**误判成「无需」）。
  ⚠ 只有**真跑过阶梯**的轮次才有这个键（`noop` 轮连 `verify` 对象都没有 ⇒ 视图印 `—`，与「无需」是两件事）。
  ⚠ **该字段按轮可选**：字段上线（**第 14 轮**，2026-09-27）之前写的轮次**没有** `issueDetail`。
  只读 `data/loop_log.json` 的下游**先读台账头的 `detailFrom`**（= 本台账里第一个带该字段的轮号；
  一轮都没有 ⇒ `null`）⇒ `round.n >= detailFrom` 才有结构化字段；缺字段时只当 id 数组用、
  **绝不许推断原等级**（原等级不可事后重建：`levelOf` 依赖当时的观测，例如 `flow.carried` 非交易日才降 info）。
  `--status` 也把这句印出来（`issueDetail` 自第 N 轮起每轮都有），人不必逐轮 diff。
  台账上限 200 轮 ⇒ 这个边界**自己会老化掉**，不需要人工回填（回填等于伪造历史）。
  实测（2026-09-27 真一轮后）：`15 轮 / 29,043 字节`，表头 `detailFrom=14`，带字段的是 **14、15 两轮**。
- 证据包：`data/loop_briefs/round-<N>.md`（同样在数据根，含**待人工命令**一节）。
  **保留约定（2026-09-27 用户点名）**：与台账**同寿命**（台账保留 200 轮 ⇒ 更早的轮次对应的证据包是**孤儿**）。
  ⚠ 它是那一轮的**唯一**诊断证据、**不可重生成** ⇒ `cleanup.js` **默认永不删**（连 `--apply` 都不删），
  只有显式 `node scripts/cleanup.js --only=briefs --days=N --apply` 才进计划，且**台账读不出来时一律不删**
  （"判不了孤儿"不等于"都是孤儿"）。默认报告里会印出「证据包 N 个 / 孤儿 M 个」。
- **`phase` 的取值与含义**（R10：一律从 `executed` 派生，从不默认成功）：

  | phase | 含义 | `stop` |
  |---|---|---|
  | `dry` | 只诊断与出计划，未执行 | 是 |
  | `noop` | 计划为空**且无 blocker** ⇒ 真收敛 | 是 |
  | `blocked` | 计划为空**但有 blocker** ⇒ "我修不了"，**不是收敛**（退出码 4） | 是 |
  | `deferred` | 有动作，但全部被闸门挡下（写基线未授权 / 有副作用未开闸 / agent 未配）——**且没有 blocker**；有 blocker 时记 `blocked` | 是 |
  | `nochange` | 动作成功但**没有任何文件改动**、也无数据变动需复验 | 是 |
  | `verified` | 数据动作复验通过，或代码验证通过但未开 `--auto-commit` | 否 |
  | `committed` | 代码验证通过且已提交 | 否 |
  | `unsafe` | **git 中途读不到** ⇒ 改了什么无法确认：跑全门、**不提交、不自动回滚**（回滚同样依赖 git） | 是 |
  | `failed` | 代码侧门禁未过（已回滚／**起点就脏 ⇒ 拒绝回滚**）／数据复验未过／全部动作失败／提交失败 | 是 |

- **阶梯是分档的**（`ladder()` 返回 `codeOk` / `dataOk`，不只是 `ok`）：编排层决定"回不回滚"只看 `codeOk`。
  `need==="code"` 而**只有数据侧**没通过或无法复验时，**绝不以数据侧的结论回滚已过 `npm run check` 的代码**，
  只记 `dataUnverified:true` 并在汇总里点出来 —— 这条是审计 A3 的**残留**形态
  （`/api/health` 重取返回 `null` 时，一条 HTTP 探测失败会把同轮的代码活一起丢掉）。

- **收敛判据**（R11）：`converged = 计划为空 && 无 blocker`。相比之下**停止判据**是独立的 `stop`
  （`noop`/`blocked`/`deferred`/`nochange`/`failed` 都停）—— 这两件事必须分开：
  旧实现把"我修不了"当成"没事可做"，于是 `--rounds=5` 会把同一批上游很重的数据动作重打 5 遍
  （正撞仓里记录的"越重试越封"）。
- **退出码**：`0` 正常 / `1` 有轮次 `failed`、`unsafe` 或台账没写成 / `2` 参数错 / `3` 内部错 / `4` `blocked`。
- **`--status --json` 的键 = 机器面契约**（★ N82：这份清单从 N60 的 12 个长到了现在这些，  而**没有任何门**在核对它 ⇒ 指针/脚本照着旧清单读会**静默读不到**新字段。现在这一块由
  `test/test_loop_docs.js` §5 **拿实际输出逐个对**：两边集合必须**完全一致**（多一个、少一个都算违例）。
  取值语义按 `note` 里写的窗口口径（全台账 / 最近 10 轮 / 只读命令的 pending）—— ★ N86 起
  **`note` 自己就是这份契约的索引**（每个键都在里面点过名，`test_loop_cli.js` §26 逐键核）：
  ⚠ ★ N91：**聚合面（`attention`/`needsHuman`）与载荷要一致** —— 载荷里非空的事实
  （损坏 / 形状不对 / 回滚无留证 / 证据包缺失 / 并发留证 / 根不一致 / 陈旧 / 写失败 / 等待）都必须有对应的聚合条，
  否则只读 `needsHuman` 的 agent 会漏掉它（N67/N90/N91 就是这条线上抓到的三处）。
  ★ **N105：等待要分类** —— `wait:"clock"`（步骤自己的守卫在等收盘，会自己好）**不算**「需要人看」，
  只在同一句尾巴里点名个数；它的明细走 `waitsClock` 键（**不报警 ≠ 藏起来**）；`gate`/`agent`/
  **没有 `wait` 的老记录**照旧算要人看（判不了就宁可要人看）。
  `{ledger, rounds, firstRound, detailFrom, fieldFrom, quarantined, quarantineError, quarantinePending, shapeEvidence,
  shapeEvidenceFresh, shapeEvidenceError, shapeEvidencePending, badRounds, conflicts, parkedRounds,
  unreadableConflicts, parkedNumbers, mergedRounds, collisionNumbers, rootEvidence, ledgerError, rootMismatch, rollback, revertedNoEvidence,
  revertedNoEvidenceRounds, failedRounds, lock, planAccount, chainRun,
  ledgerNotWritten, briefNotWritten, repeats, briefs, lastRound, waits, waitsClock, waitsClockStuck, attention, needsHuman, rootDirs, note}`
  ★ **N237：「会自己好」是个假设，要有证据才算数** —— 同一件「动作 + 步骤」（`args.step` 是**结构性字段**，
  不解析 prose）在最近 50 轮里被 `clock` 挡下 **≥2 轮**、跨 **≥12 小时**、期间**一次都没跑成**（全窗没有 `ok`）、
  **且最近一轮仍在等** ⇒ 进 `waitsClockStuck`（每项 `kind` / `action` / `step` / `rounds` / `firstAt` / `lastAt` / `hours` / `detail`）
  **并进 `attention`/`needsHuman`**（`waitsClock[i].stuck` 也逐条标出）。实测来由：真台账第 35/36/49 轮的
  `data.chain-step:picks` 跨 **37 小时**每轮都被守卫挡下、一次都没跑成，而两个面此前一直写着「会自己好、不用你管」，
  同期 `data/picks_data.js` 已 **3.06 天**没更新 ⇒ 那不是「等得起」，是**环路不是定时器**：没人在这段时间跑它就一直等下去
  （`loop_ledger.clockStuckFacts()` 是唯一实现；"最近一轮仍在等"这一条是防永久报警的 §N58 老规矩）。
  ★ **N271：`chainRun`** —— **最近一次链跑**的事实（`<数据根>/chain_last_run.json`，N269 起由 `close_chain.run()` 落盘）：
  `{exists, error, at, label, counts, steps, total, failed[], skipped[]}`。⚠ **`steps/total` 是必须的一格**：
  CLI 的 `--only=X` 同样是"一次链跑"、却只覆盖一步 ⇒ 不报覆盖数就会把"单步手跑"读成"整条链刚跑过"；
  三态分开：`exists:false` = **没有记录**（**不是**「没跑过」）/ `error` 非空 = **判不了** / 有记录。人看面同源一行。
  ★ **N264：`failedRounds[].checksNote`** —— 那一格的 `checks` **只列前 5 个**（折叠后），而 `failedCount` 是**原始**条数
  ⇒ 实测真台账第 31 轮：原始 12 条 / 折叠后 **7 个不同** / 只列 5 个，被丢掉的 `产物前进：sentiment`·`产物前进：cyq`
  在机器面上**根本不存在**（读者连"少了 2 个"都读不出来）⇒ 被截断时 `checksNote` **报数 + 点名**（最多 5 个），没截断就是 `null`；
  人看面同一段（只列 3 条）也补了「…另有 N 个**不同**的失败判据未列出（折叠后共 M 个）：<点名>」。
  ⚠ ★ N156：`planAccount = {recorded, fieldFrom, planAll, planned, droppedByFocus, droppedBySkip, droppedByDirty,
  droppedGitUnsafe, droppedFreshHealth}` 是**最近一轮的计划账**（"本来能做多少、被谁挡下"），与人看面那一行
  **同源**（`loop_ledger.planAccount()` 是唯一实现）。缺失一律 `null`（**不许**读成 0：这三个字段 N148/N149/N151
  才进记录，老台账**就是没有**），`fieldFrom` = `planAll` **自第几轮起才有**（`null` = 本台账一轮都没有）；
  这几个数**各自独立统计、不许相加**去凑 `planAll`（`--focus` 与 `--skip` 同时生效时被两者同时挡下的动作两边都不算）。
  ⚠ ★ N144：`rootEvidence = {files[{name,kind,bytes,at}], bytes, kinds}` 是**数据根里那五类留证的存量**
  （`corrupt`/`shape`/`tmp`/`conflict`/`lock`，`kinds` 是每类的条数）—— 此前只有"这一次读到损坏或撞车"才点名，
  **老的**留着再没人提（`--status` 与 `cleanup.js` 一个字都没有）。它**不进 `attention`、不改 `needsHuman`**
  （老现场不该让每一轮都喊人）；`cleanup.js` 的报告段与它**同源**（`loop_ledger.rootEvidenceFacts` 是唯一实现）。
  ⚠ ★ N98：**`rootMismatch === null` 有两种意思**（"都核过、对得上" / "**一轮都没记 `dir`，判不了**"）
  ⇒ 所以另有 `rootDirs = {total, checked, unchecked, allUncheckable}` 报**覆盖率**：
  `allUncheckable` 为真时聚合面按「判不了」如实说一句，但**不升级成 `needsHuman`**
  （老台账没这个字段是正常历史，报成"要人看"会变成永久报警 —— §N58 的窗口教训）。
- **一轮记录的字段 = 契约**（★ N83：`rounds[]` 里每条记录的字段此前**只在散文里零散提到**，
  没有一处能一眼看全、也没有门核；读 `--json` 的 agent 只能自己逆推。现在这一块由
  `test/test_loop_docs.js` §6 **拿真跑一轮的记录逐个对**：**记录里出现而这里没写的字段 = 违例**
  （防"加了字段没人更新文档"），带 `?` 的字段是**按情形可选**、其余必须都在）：
  `{n, at, dir, phase, issues, counts, issueDetail, plan, risk, manual, droppedByDirty, droppedGitUnsafe,
  droppedFreshHealth, droppedByFocus, droppedBySkip, planAll, unknownActions, gitUsable, healthRefreshed, dataDirInRepo, executed, verify, ledger,
  git, brief, briefWrite, converged, stop, needsHuman, dataUnverified, dataHardFail, unactionableBlockers, ms,
  focus, skip, obs, botched?, lockStale?}`
  ⚠ ★ N151：`planAll` = **不按 `focus`/`skip` 过滤的全量动作数** —— 于是"这一轮本来能做多少"是一条**减法账**：
  `planAll ≥ plan.length` 恒成立，且（就参数那两处而言）`planAll === plan.length + droppedByFocus + droppedBySkip`
  （两者的差集可能重叠？不会：`droppedByFocus` 是"放开 focus、保留 skip"、`droppedBySkip` 是"保留 focus、放开 skip"，
  分别对应两组动作）。算它的**唯一实现**是 `src/core/loop_plan_facts.js`（N151 从 `loop_core` 拆出，因为后者已到 445 = 基线）。
  ⚠ ★ N149：`droppedByFocus`/`droppedBySkip` = **被 `--focus` / `--skip` 挡在外面的动作**（与 `droppedByDirty` 那一族同族，
  补齐机器面）—— 元素是**带身份**的 `action:<JSON args>`（与 `plan()` 自己的去重键同源；只写 `action` 会把
  `agent.dossier` 的不同 `topic` 折叠成一个，差集永远为空）。算它们是"同一份 `plan()`（唯一实现）换参数再算一次取差集"，
  **不另写过滤**。⚠ 记录里的 `plan` 仍是**过滤后**的计划 —— 要判"这一轮能做多少"必须把两组相减，别看 `plan` 就下结论。
  ⚠ ★ N148：`focus`/`skip` 是**这一轮的参数身份**（**生效值**：没给 `--focus` 时是全部 FOCUS，没给 `--skip` 时是 `[]`）——
  此前台账里**一个键都不带**，于是"这一轮计划为什么这么短"事后解释不了、也复现不了（`--focus=data` 那轮与默认那轮
  从台账上完全看不出区别）；轮内也会印一行「本轮参数：focus=… · skip=…」（默认值照印「全部（默认）/ 无」）。
  ⚠ **三条读法**（都有实测依据，别当成"字段没值 = false"）：
  ① `briefWrite` 是 §N66（2026-09-27）才加的 ⇒ **比它早的轮次没有这个字段**（实测：真台账第 **30** 轮的记录
     里没有 `briefWrite`，而同一份代码在临时根上真跑一轮就有 30 个字段）。缺字段 = **老轮次**，
     不是"证据包写失败了"；要看"哪一轮起可信"就用**同一个诚实口径**（`detailFrom` 是针对 `issueDetail` 的同类机制）。
  ② `botched` **只在回滚轮次**出现（门红回滚前留证的那一轮）；其余轮次没有它 ⇒ 读的时候按"没有这件事"处理。
  ③ ★ N142：`unactionableBlockers` **在 `--dry` 轮与真跑轮不是一个量** —— dry 那一支**没跑**，报的是
     **静态**那一问（白名单里**根本没有**动作能修它的 blocker 数，即 `actionIds` 为空）；真跑那一支报的是
     **动态**那一问（`countBlockers(diagAfter)`：这一轮做完之后**仍在**的 blocker 数，见 `loop_core` 末尾那两行）。
     ⇒ 别跨轮次直接比这两个数；两个面都**不许**把"blocker 总数"当成"没有可用动作"（旧实现就是这么错的）。
  ⚠ 加字段要同时改这一块，否则 §6 会红。
  ⚠ **嵌套的 `ledger` = 这一轮记账的结果**（★ N138：`record()` 是**逐字段重建**它的 ⇒ `saveLedger` 返回什么、
  这里就得有什么，少一个就是"写进去了读不到"。键集**两面相等**由 `test/test_loop_ledger_view.js` §N138 真跑一轮 +
  三条返回路径（正常 / 并回 / 撞车另存）对出来，别在这里抄一份）：
  `{ok, error, rounds, firstRound, conflict, alien, merged, cap}` —— `conflict` = 侧文件路径（并回不成才有，否则 `0`）、
  `alien` = 对方那几轮的轮号（否则 `0`）、`merged` = 并回的结论（否则 `null`）、`cap` = **真实生效**的台账上限（写失败时 `null`）。
  ⚠ **嵌套的 `issueDetail[]` 每条是这个形状**（★ N95：`title` = 这条诊断的**可读结论**，人看那一面
  `loop_core` 打的就是 `[level] id —— title`；此前机器面**只有 id** ⇒ 只读 JSON 的 agent 知道
  `flow.carried` **这个名字**，却不知道这条规则自己写着「**非交易日快照 ⇒ 正常，不是数据问题**」
  ⇒ 会去修一个不是问题的问题。★ N107：**`evidence` = 判读依据**（哪一步落后几天 / 哪一天缺几行 /
  下一步跑哪条命令），此前它**只在真跑才写的证据包里** ⇒ `--dry` 的两个面都读不到；现在两面都打。
  ★ N282：**`actionTags` = 带身份的动作名**（`data.chain-step[history]` / `agent.dossier[snapshot]`，渲染器是 `loop_brief.actTag` 这个唯一实现）——
  `actionIds` 只有动作名，实测真台账 **13/36 轮**里同一个 issue 的 `actionIds` 出现**重复值**（第 31–36 轮 `chain.step-lag` 是 6–7 个
  `data.chain-step`、`health.error` 是 2 个 `agent.dossier`）⇒ 读记录的人分不出是**哪几步**、**哪几件事**。
  同批：台账的**轮字段 `plan[]`** 也换成同一套写法（旧写法 `action + ":" + args.step` ⇒ `topic` 直接丢）：
  `{id, focus, level, baseLevel, escalated, repeated, actions, actionIds, actionTags, title, evidence}`
  ⚠ **嵌套的 `obs` = 诊断的输入**（★ N96：人看那一行「观测：存档 N 天（a → b，资金流缺口 k 天）· 产物 M 步 ·
  健康 …」此前**一个字都没进机器面**；`obs` 是同一份 `loop_observe.observe()` 的**投影**，不另写判定）：
  ⚠ 下面这一块的每一个键都由 `test/test_loop_docs.js` §7 **逐层对真跑输出核**（★ N139：对象层比键集、
  `[...]` 比元素 0、`|null` 允许 null）⇒ 加字段/改名要同时改这里，否则那一节会红；也别在这里抄第二份清单：
  ★ N249：`latest` 多两格 —— `carriedFrom` = 搬移来源日 → 各多少行、`carriedCrossDay` = 其中**跨日**的行数；
  ★ N250：还有 `src` = **逐行**口径分布（文件级的 `flowSources` 在**老存档**里可能是矛盾值 ⇒ 唯一判据在 `loop_diag_conds.flowSourceTruth`，读数以逐行源为准）；
  ★ N257：`server` 还有 `dirsUnreadable`/`filesUnreadable` = 扫源码时被**静默跳过**的目录/文件数（>0 ⇒ `stale:false` **不是结论**，由规则 `server.stale` 报「判不了」）；
  ★ N259：`live` 的 `marketLatest` 多一格 `notFile`（名字在但那**不是文件** ⇒ 不是"快照新鲜"）；`snapshotFail.count` 为 `null` = **读不到**（别当 0 条）；
  ★ N259：`products` 多一格 `notFile`（**非普通文件**的产物名 —— ⚠ **只登记不改判据**：真根 `data/sentiment/` 是合法的**目录**产物，
  第一版把非文件一律当"没有产物"⇒ 当场在真根误报一个 `chain.product-missing` blocker）；
  ★ N260：顶层 `missing` 只装「**整步**一个产物都没有」（`newest == null`）的步骤；「缺了**一部分**（其余新鲜）」由规则
  `chain.product-missing` 在**诊断**里点名（台账面上那半条事实在 `issues[].evidence` 里 —— `items[]` **有意不装**每步的 `missing`，见 §九 N260）；
  ★ N275：`products` 还带 **`newestKey`**（`lagging` 的**参照步骤**）与 **`laggingPending`**（落后里**窗口还没开**的那些，N267）——
  实测真台账第 **31–36 轮**：`products.lagging` 有 6–7 步、而投影里**没有 `newestKey`** ⇒ 只读 JSON 的人**没法解读**"落后"是相对于谁；
  丢参照的读数等于没读数（这两格都是单值/≤13 键的数组，不违 §N96 的体积政策）。
  ★ N281：**又抓到四处「规则/证据包正在读、投影却吃掉」**（同一类第四次：N96 投影 → N275 `products` → N280 `waits` → 这里）：
  ⓐ `history.coverage.beyond` = 在日历知识边界**之外**、判定**判不了**的天数（证据包 §一「另有 N 天在日历外、判不了」印它；只留 `missing` ⇒ 只读机器面的人看不到"有天判不了"）；
  ⓑ `latest.flowSources` = **文件级**口径（N250 的纪律是「两侧都印、并点名以逐行源为准」——只发逐行 `src` 等于把那个矛盾藏起来，真数据实测 逐行 `eastmoney:929` vs 文件级 `none:929`）；
  ⓒ `products.live` = **运行期状态步骤**（`chain.step-lag` 的参照点**已排除**它们，投影漏了这格就没法复核"已排除 N 个"到底排除了谁）；
  ⓓ `products.items[].live` = 同一件事**按步骤**的形态（规则里的 `liveNote()` 是逐条给的 ⇒ `alerts` 的年龄**不代表**掉队）。
  这四处都是单值/≤13 键数组：实测投影 **3517B → 3764B**（+247B，+7%），远低于 §N96 的"别把 `flow.days` 整段灌进来"那条线。
  `{at, recentDays, history{dates, first, last, scanned, coverage{days, trading, covered, nonTrade, beyond, missing}},
  flow{dates, scanned, maxRows, gaps, errors, daysWithGaps[{date, rows, missing, carried, nonTrade, calSrc}], gapDates, errorDates},
  latest{date, rows, missing, carried, carriedCrossDay, carriedFrom, src, flowSources, nonTrade, calSrc}|null,
  products{steps, items[{key, label, ageDays, tradingAgeDays, freshHoliday, lagDays, newest, oldestKey, live}], missing, notFile, stale, lagging, newestKey, laggingPending, live},
  live{marketLatest{ageSec, size, notFile}, snapshotFail{count}}, health{level, headline}|null,
  server{started, at, pid, port, alive, codeFiles, newer, newestMs, newest, newerList, dirsUnreadable, filesUnreadable, stale}|null,
  thresholds{staleWarnDays, staleErrDays, lagWarnDays}}`
  ⚠ 只装**有缺口**的天（`flow.days` 在真数据根上是 19 条 ≈5.1KB，整段灌进台账会把每轮记录顶大一倍）：
  实测投影 **3764B**（全量观测 14841B，2026-09-30 真数据根；2026-09-28 的旧读数 944B/7458B 已随存档增长作废 —— **投影仍只有全量的 1/4**）。
  ⚠ 改这里的字段要同时改这两行（`test/test_loop_docs.js` §6 核**顶层**轮字段；
  `test/test_loop_cleanup.js` §6/§7 核 `issueDetail[]` 与 `obs` 两条嵌套契约）。
### 语义**变过**的字段 / **后来才加的**字段（读**老**记录时注意）

> 读 `data/loop_log.json` 的下游（脚本 / agent）注意：下面这些字段的**含义**在某一轮之后变过、或者**某一轮之后才出现** ——
> 老记录里的值是按**旧口径**算的（甚至**整格都不存在**），直接与新的比、或把缺格读成 0，都会得出错的结论。
> `自` 一列是那次改动的记账（`★ N…` 都能在环路套件里找到；A7 是审计条目）；
> `字段` 一列必须能在**真跑输出**里解析到 —— 机器门在 `test/test_loop_docs.js` §12（少一条、字段名写错、`★` 记账不存在都会被判红；
> ★ N278：`obs.*` 那几行是对 **`loop_obs_facts.obsFacts()` 的真投影输出**解析的，不是拿手写夹具"认自己写的键"）。

| 字段 | 自 | 语义 | 老记录怎么读 |
|---|---|---|---|
| `rounds[].converged` | A7 | 计划为空 **且** `counts.blocker === 0`（旧口径**只看计划为空**） | 第 1 轮就是旧口径（实测 `converged:true` + `blocker:1`）⇒ 自己按 `plan`/`counts.blocker` 判 |
| `obs.products.items[].ageDays` | N234 | 该步**最旧**那个产物的年龄（旧口径取**最新** ⇒ 同段里旧的那个永远不被点名） | 要跨轮比较就用 `items[].newest`/`oldestKey` 自己算 |
| `obs.products.lagging` | N262 | 参照点**排除运行期状态步骤**（`alerts` 的 `alerts_log.json` 由长驻服务随时追加） | 老记录里的 `lagging` 是旧口径算的，别与新记录直接比（N267 起窗口未开的还降档 info） |
| `verify.checks[].detail` | N265 | 超 400 字会**自报截断**（后多少字没记） | 老记录里那句"没记"**不存在**：长度正好 400 就是被静默切过 |
| `failedRounds[].checks` | N264 | 最多 5 条（折叠后）并带 `checksNote` 报「另有 N 个未列出」 | 老记录只有 5 条时**不能**断定"只有 5 个不同判据" |
| `obs.latest.carried` | N249 | 「搬移口径」的行数 —— **同日继承与跨日的合计**；来源日拆在 `carriedCrossDay`/`carriedFrom`，口径分布拆在 `src`（N250） | 第 **31–49** 轮（**19 轮**、`carried` 全 >0）**没有这三格** ⇒ **判不了**同日还是跨日；不许把 `carried>0` 读成"数据有问题"（要判就去读那天的 `data/history/<date>.json`） |
| `obs.products.newestKey` | N275 | 「落后」是相对于**哪一个步骤**比出来的 | 第 31–49 轮的记录里没有 ⇒ `lagging` 里那几个步骤名**没法解读**（`laggingPending` 同理：缺 ⇒ 判不了"窗口开没开"） |
| `obs.server.newerList` | N242 | 比服务进程新的**全部**源码文件（≤5 个，新→旧） | 缺 ⇒ 只剩 `newer` 计数、点不出名字（第 31–49 轮连 `newest` 都没有） |
| `obs.server.dirsUnreadable` | N257 | 扫源码时被**静默跳过**的目录数（同批还有 `filesUnreadable`） | 缺 ⇒ `stale:false` **不是结论**（那可能是"没扫到"，不是"没有更新的文件"） |
| `obs.products.items[].freshHoliday` | 2026-10-08 | 「这一段里**没有已收盘的交易日**」⇒ 产物不算超期（判据＝交易日历，见 `loop_cal_fresh.js` 头；`tradingAgeDays` 是同批的**读数**，不参与判定） | 老记录里**整格不存在** ⇒ 那时 `stale`/`lagging` 是**纯墙上时钟**口径：长假里会把"写得正对"的产物报成超期（实测 2026-10-08 前的第 65/66/67 轮连报 failed），**别**拿老记录的 `stale` 去证明"当时真掉队" |

- **一轮运行的 `--json` 顶层 = 「退出码的解释」**（★ N97：顶层四个计数**不等于**退出码 —— 实测把
  `loop_log.json` 做成**同名目录**（rename 必失败）⇒ `--once --json` 退出码 **1**，而
  `blocked/unsafe/failed/hardDataFail` **全 0**、载荷里没有任何字段能说出"为什么非 0"，
  人看那面却有 `✗ N 轮的台账没写成（第 X 轮）：…`）：
  `{rounds, blocked, unsafe, failed, hardDataFail, ledgerNotWritten, blockers, parkedRounds, conflicts, exitCode}`
  ⚠ **`ledgerNotWritten` 与 `failed` 不是一回事**：`record()` 在**相位派生之前**就落盘，台账写失败
  **不改变** `phase`（实测同一轮 `phase=blocked`、`failed=0`）⇒ 少了这一格，那条退出码路径在机器面上
  **没有解释**。⚠ 退出码 = `failed || ledgerNotWritten || unsafe || hardDataFail` ⇒ 非 0 时顶层**至少有一格非 0**；
  `blocked` 是"我修不了"（退出码 4），与上面那几个**并列而不是包含**。
  ★ **N220：`exitCode` 就是这个码本身**（0 / 1 / 4）—— 此前这一块只有上面那句**散文**写着合成规则，
  消费者（cron / 外部 agent）想拿到那个数就得**自己再实现一遍**（= 第三份实现，而 N219 刚把这条规则收敛进
  `loop_phase.exitCodeOf()`）。⚠ 它是**批级**的：`--rounds=N` 时覆盖这一批的全部轮次，不是"某一轮的码"。
  ⚠ 改这一块要同时改 `test/test_loop_cli.js` §4 的 N97 三连与 §33 的 N219/N220 两条（计数 ↔ 退出码 ↔ 人看面的轮号），
  以及 `test/test_loop_docs.js` §8 的**键集对拍**（文档清单 ↔ 实际输出的键集合完全一致，与 §5 对 `--status --json` 同源
  —— 此前这一块**没有任何门**：实测全仓 grep `hardDataFail` **0 处**，它只活在这段文档与那行 `console.log` 里）。

## 八、怎么跑

```bash
# ① 看它现在诊断出什么、打算做什么（不写任何文件）—— 永远先跑这个
node scripts/loop.js --once --dry

# ①b 健康面**要登录**（/api/health 在守卫之后，匿名 401）。两种给法：
#      · 无人值守：给**账号**，循环自己换会话，过期自动重登一次（密码别写在命令行，用环境变量）
export DSH_HEALTH_USER='admin' DSH_HEALTH_PASS='…'
#      · 一次性：贴现成会话（浏览器 F12 或 data/sessions.json 取）
# export DSH_HEALTH_COOKIE='dsh_sid=…'

# ② 只看数据面（不碰代码），一轮
node scripts/loop.js --once --focus=data --health-url=http://127.0.0.1:8008/api/health

# ③ 全自主一轮：诊断 → 动作 → npm run check → 绿了提交
node scripts/loop.js --once --auto-commit --health-url=http://127.0.0.1:8008/api/health

# ④ 连做 5 轮，每轮之间等 30 分钟（无人值守）
node scripts/loop.js --rounds=5 --every=30 --auto-commit --budget=40

# ⑤ 接上外部 agent 做"发明性"改进（选股迭代那一类）
node scripts/loop.js --once --auto-commit --agent-cmd="dsh exec -p {brief}"

# ⑤b 接上外部 agent 做**消息面分析**（★ 2026-10-02：看板只会字面匹配，语义那一半靠大模型）
#     被调用的命令会**额外收到一个参数**：证据包路径（`data/loop_briefs/round-N.md`）
#     —— 那个路径在这条链路里只是**"你在环路里"的凭据**；要分析的东西在下面第 1 步拿。
node scripts/loop.js --once --agent-cmd="node tools/news_agent.js --brief"
#     ⚠ 这两条命令只把"要你做什么 + 待分析有几个"打给 agent，**不写任何文件、不推送**：
#       真正的三步在 agent 侧（① --pending --markdown 拿原文 → ② 大模型判断 → ③ --push 推回）。
#       环路拿不回结构化结果（它只看退出码与输出尾部），所以**推送必须由 agent 自己发起** ——
#       这是有意的：消息面是 E0 并列层，一次 `--agent-cmd` 试探不该污染它。
```

**⑤b 的"多久跑一次"（2026-10-02 用户问过一次，这里一次说清）**：

- **环路里没有"消息面分析"的节拍**，也没有专门的诊断项 —— `agent.dossier` 是**诊断触发**的
  （见 §四 那张表：`picks.dossier` 在 `--focus` 含 picks 时每轮必发，其余靠 issue 命中）。所以
  「多久跑一次」= **你怎么跑环路**：`--once` 是跑一次，`--rounds=5 --every=30` 是每 30 分钟一次。
- **但更该对的是"消息累积"的节拍，不是环路的节拍**：看板侧 `news-feed` 计时器**每 10 分钟**抓一轮
  （`server.js`，`NEWS_FEED_MIN` 可调），一天能抓 ~100–200 条；其中**只有约 15% 有字可读**、
  真正能点到池内标的的更少（实测 132 条里可读 33 条、够得着本池的 2 条）。⇒ **按 10 分钟去跑大模型分析是浪费**。
- **建议的节拍 —— 其中「夜里 22:00」已由用户拍板并落地**：
  | 场景 | 建议 | 状态 |
  |---|---|---|
  | 盘中 | 每 **1–2 小时**一次，或不做（盘中快讯噪声最大、标的级消息少） | 未固化 |
  | 盘后（**15:30–16:30**） | 跑一次（当天快讯已积累完、财联社当日缓存最全） | 未固化 |
  | 夜里（**22:00 后**） | **已落地定时器**：每天 22:00 后当天一次 ⇒ 冻「待分析队列」+ 按需叫 `NEWS_AGENT_CMD` | ✅ `src/server/news_agent_night.js` |
  | 随时补 | `node tools/news_agent.js --state` 看 `pendingN`，攒够一批就手动跑（`pendingN` 就是"该不该跑"的判据） | 随用 |

**夜间那条定时器（★ 用户点名「我希望夜里 22:00 后执行」）落地形状**（`src/server/news_agent_night.js`，
`server.js` 里只有一行 `.start(DATA)` —— 那两个文件都贴着长度棘轮）：

- 22:00 后**当天一次**（`dueAt()` + `lastDay`；写失败**不算做过**，下一轮还会试）；
- 冻出 `<数据根>/news_pending_agent.json`：**待分析清单 + 原 id**（正是 `--push` 要的 `ref`）——
  为什么要冻：金十窗口会滑走、财联社缓存会滚动，"那天夜里那一批"事后取不回来；
- 配了 `NEWS_AGENT_CMD` 就**叫一次**（那才轮到外部大模型）；**没配就只留队列**并在返回值里说清
  「**未配置 `NEWS_AGENT_CMD`** ⇒ 只准备了队列」—— **绝不假装分析过了，也绝不代推**（它连 `ai_news.json` 都不写）；
- 开关：`NEWS_AGENT_OFF=1` 关 · `NEWS_AGENT_HOUR=22` 改点 · `NEWS_AGENT_CMD="…"` 交接给外部 agent。

- ⚠ **别把它接成"每 10 分钟自动分析"**：① 大模型每次要读几十条原文（token 成本）；② 分析结果进的是
  **E0 并列层**，当天重复多条同一件事只会在看板上刷屏；③ 本仓的红线是"外部调用要能被 `git revert` 掉 +
  跑完读台账"，无人值守地烧 token 不属于这条纪律里"能回滚"的东西。


**每轮结束后 stdout 会打印这轮回滚命令**（`git revert <sha>` 或 `git checkout -- .`），照抄即可。
**退出码**：`0` 正常 / `1` 有轮次 `failed`、`unsafe` 或台账没写成 / `2` 参数错 / `3` 内部错 /
**`4` `blocked`**（有 blocker 但**这一轮一个动作都没做成** —— 见 §N143：可能是"没有可用动作"，
也可能是"有动作、但在等开闸/等 agent/等收盘"；无人值守的 cron 应当把 4 当成"要人来看"，
而不是当成"一切正常"）。`unsafe` 同样要人看：那是"git 中途读不到、改了什么无法确认"。
⚠ **`--dry` 也走同一份判断**（N46，2026-09-27；**N185 补第二类**）：dry 轮的 `phase` 记 `dry`，但有两类情形
**是可判定的** —— ① 计划为空 + 有 blocker；② **计划非空但每一条都是"注定 pending"的 `agent.*`**（未配 `--agent-cmd`
时它们按定义只产出证据包、代码零改动）⇒ 两类都让 `--dry` 同样退出 **4**（其余"有确定性动作"的仍要跑完才知道）。
判据在 `loop_phase.dryWouldBlock()`（与 `derive()` 同一处，唯一实现）。
这条不是洁癖：`docs/deploy.md` 给的**首发 systemd unit 就是 `--dry`**，而 systemd 与监控读的只有退出码
—— 旧实现印着"这不是收敛"却退出 0，等于把"要人来看"报成了"一切正常"（`--focus=data` 计划出 13 个动作时仍是 0）。

两个"开闸"开关的语义（都在方案 §2 的红线里）：
`--allow-baseline-update` 允许**写门禁基线**；`--allow-push` 允许**有外部副作用的动作**
（目前只有收盘链的 `alerts`，它会真推送告警）。默认都不开。

## 九、测试与门禁（本方案自己不例外）

- 守卫在**十五套**里（共用 `test/_loop_fixtures.js` 的夹具与脚手架，**不各抄一份**；
  ⚠ **这个数进 claim 了**（`loop-guards-plan` / `loop-guards-agents` ↔ `test/test_loop*.js` 的个数）——
  它此前**没人核**，实测已经漂过两次：本节写着"十套"而仓库里是 **12 套**（漏的正是 N103 的 `test_loop_round.js`
  与 N113 的 `test_loop_manual_cli.js`，两份文档的枚举都没跟上）；★ G5 加 `test_loop_agent_cmd.js` 后为 **13 套**；
  ★ 2026-10-04 加 `test_loop_ledger_daykey.js`（`staleTradingItem` 的日键必须按**本地日** —— 凌晨跑那次的 UTC 日
  少一天 ⇒ 当天 16:40 后查会把自己那天算成"漏跑"⇒ 假警报）后为 **14 套**；
  ⚠ **项数不写死** —— 本仓纪律是"项数由套件自己打印"（它在这一节里漂过两次：103 → 111 → 128），
  离线注入、不跑真 git / 真 npm / 真网络、< 1s；**最后四套真 spawn CLI / 真 spawn 清理器 / 真读文档**）：
  `test/test_loop.js` 管四层单元，`test/test_loop_safety.js` 管跨层安全不变量，
  `test/test_loop_regressions.js` 管**只在实跑里现过形/此前零覆盖**的那几条（见下 N6–N15），
  `test/test_loop_calendar.js` 管**交易日历与逐日存档的口径**（缺口分级 / 非交易日搬移正常 / 日历是唯一真相源 /
  写存档的人也用它 / 盘中抓取与本地 K 线修复；见 §九 N111 —— N10–N14 从 regressions 那套**逐字节**搬出，
  因为那一套到了 **799/800**；**只搬不移除**，两套项数合计 **98 = 66 + 32** 不变），
  `test/test_loop_report.js` 管**读数诚实性**（N24 起的一长串），
  `test/test_loop_ledger_view.js` 管**台账视图与运行闸门**（`--status` 的回滚留证 / 在等谁 / 时钟 / 轮号 / 裁剪 /
  并发留证 / 聚合条 ＋ `--budget` 墙钟 ＋ L4 `--deep`；见 §九 N109 —— N47–N58 从 report 那套**逐字节**搬出，
  因为那一套又涨到 **800/800** 硬上限；**只搬不移除**，两套项数合计 **126 = 84 + 42** 不变），
  `test/test_loop_cli.js` 管**CLI 对外契约**（退化输入 / JSON 面 / 退出码 / `--quiet`；见 §九 N61
  —— 它是 2026-09-27 新开的**新文件**，原因写在那一节：report 那套已被两条棘轮夹死），
  `test/test_loop_ledger_facts.js` 管**台账事实契约**（留证 / 坏字段 / 证据包 / 并发留证 / 聚合面
  —— 见 §九 N99：它从 `test_loop_cli.js` 里拆出来，因为后者涨到 **794/800**、只余 6 行，
  任何新 CLI 判据都无处可放；**只搬不移除**，断言标题逐条守恒）
  `test/test_loop_cleanup.js` 管**清理器对外契约**（唯一会真删文件的入口：判不了不许动 / 坏参数不许静默变松，
  见 §九 N92 —— 它本来是 `test_loop_cli.js` 的三节，那一套后来涨到 **834 行**、越过 800 硬上限，
  于是按"同一套机制就拆出去"的纪律第三次拆分：**只搬不移除**，N69/N70/N88 的断言一条不少）
  `test/test_loop_manual_cli.js` 管**待人工清单的形态 + 健康观测的归因**（命令 vs **不是命令**（N113：此前 agent 的
  "配置办法"被印在「待人工的**命令**」标题下，照抄必失败）/ 取不到 `/api/health` 时说得出**是哪一步没成**（N114，真 HTTP 回环；
  见 §九 N114 —— `ledger_facts` 到 835/800 后按同一纪律拆出），
  `test/test_loop_round.js` 管**整轮编排的安全不变量**（虚拟仓库注入：A1 全失败必须 `failed` / A2 git 读不到 / A3 无健康面 /
  A5 提交清单 / A7 `blocked` / A11 `stop` / A13 台账留证 / A14 台账结果 ＋ N103 回滚没成功也置 `needsHuman`；
  见 §九 N103 —— 从 safety 那套拆出），
  **+ 载荷 ↔ 聚合面的逐事实核对**（见 §九 N93 —— 这一类缺陷两次都是手工铺出来的，现在有常驻判据）
  **+ 人看面 ↔ 机器面的同源核对**（见 §九 N94 —— 连续未消的**明细**此前只有人看得到）
  **+ 轮内诊断的**可读结论**（`title`）必须进机器面**（见 §九 N95 —— 此前 `issueDetail[]` 只有 id）
  **+ 诊断的**输入**（观测段 `obs`）必须进机器面**（见 §九 N96 —— 此前存档天数/缺口/产物步数只在人看面）,
  `test/test_loop_docs.js` 管**本文档自己的可核主张**（§二 红线表点名的守卫编号与实现符号必须真的存在，
  见 §九 N68 —— 那张表的抬头写着"表里的符号都是真的"，此前**没有任何机器门**在核这句话）。
  （⚠ **项数不由本文复述** —— 权威是套件自己打印的那行与 `scripts/assert_counts.json` 的基线：
  这一节历史上写死过 103 / 111 / 128，还把 `test_loop_safety` 写成 **71** 而实际是 **73**，
  两次都是"加了断言没人回来改"；`AGENTS.md` §0c 也因此**不写**项数。）
  ⚠ 拆分的理由是**硬的**：原先一个文件 871 行，越过 lint 对新文件的 800 行硬上限；按关注点切开后
  两个文件都在 800 以下 ⇒ **不再需要长度豁免**。拆分时断言站点与运行期项数**按文件重分布**，
  是机械搬家（`c5298a0` 起标签级比对：丢 0 条 / 重复 0 条 / 3 条改写 / 新增 17 条），
  `constraints` / `assert_counts` 的基线各自用留痕开关记录了一次**内容重分布**（不是放宽）。
  ⚠ **第二次拆分（2026-09-27，同样没有抬高任何棘轮）**：N6/N7/N8/N9 的回归要加 17 条断言，
  而 `test_loop_safety.js` 已贴着长度棘轮（基线 576，容差 5 行）—— 棘轮的设计意图就是"真需要更长就**拆分**"，
  于是第三条套件独立成 `test/test_loop_regressions.js`（未入长度基线，行数以 `scripts/lint_baseline.json` 为准）；
  同时 `loop_core.js` 那处改动靠**把逻辑抽成纯函数 `dataWrittenIgnored()`** 压到 **+5 行**（正好在容差内）。
  `check` / `test:all` / `deploy/ci.sh` 三处同步登记（CI 一致性由 ⑥ 的 ⓓ 守着）。
  · 18 条诊断规则**逐条**用夹具触发（审计 A17.4 抓过这条：旧文档写"逐条验"，实测只覆盖 5/16）；
  · 观测的负向用例（坏 JSON 必须报错而不是静默 0 缺口 / 读不出来的日期不算缺口）；
  · 动作白名单的四道闸门（未登记拒执行、写基线默认不动、有副作用默认不动、`pending` 不算成功）；
  · git 事务（八进制路径还原、回滚面、`-x` 禁用、回滚后复验、**起点脏 ⇒ 拒绝回滚**）；
  · 验证阶梯的负向用例（判据只在健康面里 / 新冒出的 blocker / skipped 不算通过）；
  · **整轮编排的安全不变量**（用一个"虚拟仓库"注入：已提交内容与工作区内容分开记，
    `git status` 按两者之差算出来）——A1 全失败、A2 git 读不到、A3 无健康面、A5 提交面、
    A7 blocked、A11 stop、A13 台账留证、A14 台账结果；
  · CLI 的参数**与取值**白名单、退出码语义（含**端到端**验 1 与 4 —— 那是 cron 唯一读的维度）；
  · **N6（数值参数的取值也进白名单）**：`loop.js` 的 `NUM()` 原来对非数字**静默回落默认值**
    （`isFinite(x) ? x : d`）⇒ 实测 `node scripts/loop.js --every=abc` **真的跑了一轮**（执行了
    `data.flow-gap` 的网络动作、写下台账第 7 轮）并以 1 退出；最阴的是 `--budget=4O` —— `if (o.budget)` 为假
    ⇒ **悄悄关掉无人值守的时间闸门**。现在 `--rounds/--every/--budget/--days/--recent-days` 的取值
    非数字或为空一律 **exit 2**，且断言"台账没被写出来" ⇒ 证明**一轮都没跑**（旧实现在这条上必红）。
  · **N7（"数据根被忽略"的判据是写入物，不是目录本身）**：本仓 `.gitignore` 是**内容级** `data/*`
    ⇒ `git check-ignore -q -- D:\dsh\data` 实测退出 **1**（目录不算"被忽略"），而
    `data/loop_log.json` / `data/loop_briefs/round-1.md` 退出 0 —— 旧判据看目录，于是**真仓库里每轮误报**
    "台账会让工作区变脏"，而且它给的修法（把 `data/` 加入 .gitignore）**正好会砸掉** `!data/presets.js`
    那三条否定规则。判据抽成纯函数 `loop_core.dataWrittenIgnored()`（探那两个**要写的文件**），
    离线可测，含"半覆盖也要报警"与"数据根不在仓库内 ⇒ null"两条负向用例。
  · **N8（自省结论必须出现在人看的那一面）**：`loop.repeat`（同一 issue 连续 ≥3 轮未消）算出来后
    **只有证据包 `loop_briefs/round-N.md` 看得到** —— `--status` 的台账视图里六行长得一模一样，
    读的人得自己逐行 diff（起点实测：7 轮台账里 `flow.missing-recent` 等 4 条已连续 7 轮）。
    现在 `--status` 末尾点名「连续 ≥3 轮未消」，**用的是唯一实现 `loop_diag.repeats()`**（不许 CLI 自己再数一遍，
    有静态锁），stdout 的诊断行也带 `（已连续 N 轮未消）` 前缀。负向用例：**断了就不算连续**（各命中 2 轮不报）。
  · **N9（`--agent-cmd` 配了的那条分支此前零覆盖）**：§5.3 的能力（把证据包交给外部 agent、再把它改出来的
    东西原样送进门禁）此前只测了"**没配** ⇒ `pending`、不计成功"，"配了"那半边没有任何断言。
    现在三条：`{brief}` 必须被替换成证据包路径（不许把占位符原样交给 shell）、
    agent 退出码非 0 ⇒ 动作状态是 `error`（**不许把外部 agent 的失败记成成功**）、
    命令里没写 `{brief}` ⇒ 追加在末尾（绝不能把证据包丢了）。
    ⚠ 那三条**都没碰"路径要不要加引号"**：N36（2026-09-27）实测出下面这个洞。
  · **N10（缺口要看**规模**：个别停牌票 ≠ 整天全空）**：生产存档里 3 个"缺口日"各只缺 **1 行**，
    且**都是同一只 `000627` 天茂集团**（`amount=0`、价格静止 1.58 ⇒ 停牌，本来就没有资金流数据）。
    旧判据"任意一天有 `mainFlow` 为空"把它当成 §一 记的"整天 917/917 全空" ⇒ 循环**连续 5 轮 `failed`**：
    每轮都去打上游补一只永远补不出来的停牌票（`history_backfill` 自报"补齐 0 条，失败 3 条"），
    而 L1 的硬判据"空行数下降"永远不可能成立。现在按**规模**分级（`≥20 只 或 ≥5%` 行才算 blocker；
    真故障的量级是 916/917、778/929，与 1/929 之间是一整片空白带），个别票降为 **info、不给动作**，
    标题直接点名"停牌：`amount=0`，无数据可补"。负向用例：`1/929` 必须是 info 且 `data.flow-gap` **一次都不发**；
    反面 `779/929` 必须仍是 blocker 且进计划；另有"绝对量 30/5000 也认"与"真数据兜底"两条。
  · **N11（`flow.carried` 按"交易日"收窄：真相源就在存档里）**：0926/0927 的 `data/history/*.json`
    **自己写着** `nonTrade:true` + `partialReason:"非交易日快照（周末）"`，0925（中秋）则是自报 `date:"2026-09-24"`
    （早于文件名）—— 又是"光打标没人读等于没有"。旧判据只看"最新存档日 >50% 搬移" ⇒ **每个周末/节假日必然
    命中 warn 并请一次 agent**（实测 0925 929/929、0926 679/929、0927 929/929 carried）。
    现在 `loop_observe.dayStats` 多带 `nonTrade`/`snapDate`（两个信号任一），`flow.carried` 降到 **info 且零动作**，
    标题点名"非交易日快照 ⇒ 正常"；真交易日却大面积搬移**照样 warn + 请 agent**（有反面用例）。
    ⚠ `loop.repeat` 的升级会把连续 ≥3 轮的 info 抬成 warn —— stdout 现在**自己写明**这件事：
    `[warn]（⇧ 已升级：原等级 info → warn，连续 N 轮未消）`。**2026-09-27 之前只印「已连续 N 轮未消」**，
    不印原等级 ⇒ 读的人（含写这段文档的人）会把**稳态**误读成告警 —— 那次运维自查就是这么写错的。
    `diagnose` 因此在升级时把原等级记进 `baseLevel`（证据包与 stdout 打印**同一份判定**，
    原生 warn 升级后显示 `warn → warn`，如实不修饰）。这类条目的**动作数为 0、不进计划**
    —— 关键就在这一点（不花上游/agent 预算）。
  · **N12（非交易日的判据改用**独立交易日历**）**：N11 只信**存档自己打的标**，而那份标是**写它的人按"周末"判的** ——
    实测 2026-09-25（中秋，周五）**没有** `nonTrade`，于是节假日仍会误报。现在新增
    `src/shared/trading_days.js`：唯一真相源 = `daily_bars_long.js` 的 `DATES_LONG`（`bars_fetch` 由各股真实日期
    并集生成、只留覆盖 ≥50% 标的的日期；picks 回放也用它）。**只读文件头 512KB**（日历在第 8 行）：
    `require` 整个 16.9MB 实测 **362ms / +89MB RSS**，读头解析 **5ms**。判据是**三段**（顺序要紧）：
    ① ≤ 日历末日 → 查集合（权威，含节假日）；② `(末日, 日线生成日]` → 日历是在那天之后抓的 ⇒ 确实没开市；
    ③ 再往外 → **返回 `null`（判不了）而不是 false** —— 否则"日历还没覆盖到"会把真问题洗成正常。
    `nonTradeOf()` 供观测层用，**日历优先、判不了才退回存档自标**，并把**判据来源**（`calSrc`）写进观测与证据包。
    负向用例：中秋必须是非交易日 · 日历压过存档的误标 · 超界必须 `null` · 退回时来源要写明（`§N12` 六条）。
  · **N13（写存档的人也用同一份日历）**：`history_backfill.js` 原来用 `isWeekend(date)` 判非交易日 —— 只认周末，
    于是 **2026-09-25（中秋，周五）**被写成 `nonTrade=false / partial=false`（**假完整截面**，排行/对比都把它当交易日）。
    现在 `isNonTradeDay(date)` = 日历优先、判不了才退回周末；三处调用点统一，`partialReason` 文案也跟着改。
    已对 0925/0926/0927 各跑一次既有生成器（**无缺口 ⇒ 零上游请求**）把数据矫正，全部 19 天与日历逐日一致。
    下游 `history_compare` / `signals_core` / 界面读的都是同一个 `partial` 标记 ⇒ 一次矫正三处同时正确。
  · **N14（盘中抓取：判据 + 用本地 K 线修价，0 上游请求）**：快照可能在**盘中**落盘（实测 2026-09-24 的
    `ts=12:27`），收盘后若没抓到更好的截面，那天的 `price/chg` 就是**盘中值** —— 却因行数满被当成完整交易日
    （实测只有 **4.7%** 的 `price` 等于当日 K 线收盘，最大差 11.25 元）。
    判据 `trading_days.isBeforeClose(date, ts)`（早于 15:00；**`ts` 缺失=不判**），修复在 `src/server/intraday_repair.js`
    （`writeCoverage` 唯一调用点）：按本地 `daily_bars_long` 的 `DATES_LONG + c/o/h/l` 换成收盘口径，
    `vol/amount/turnover/pe/mcap/fcap` 本地没有 ⇒ 不修、只记 `_priceFix`；修不了才标 `partial` + `intraday`。
    实测修后 **928/928 = 100%** 与 K 线收盘一致，且这一天仍然是可用的完整交易日（`close_chain` 每天自动跑）。
    **判据①只看 `ts` 会漏"ts 正常、行情其实是上午的"** ⇒ 常驻守卫**判据②**：抽样 30 只比**当日涨跌幅**
    （⚠ 用 `chg` 不用绝对价 —— 日记是**前复权**的，除权会平移绝对价而 chg 不受影响），
    单只 >0.10pp、超差占比 >20% 判"非收盘口径"，样本 <5 ⇒ **判不了**。
    实测分离度：收盘口径 **0.0%** vs 盘中抓取 **83–90%**（约 40 倍余量）；全档 14 个交易日现已全部 0.0% 超差。
- **N15（起点就脏 ⇒ 绝不回滚；运维自查抓到，审计 18 条里没有这条）**：R2 只拦 code/agent **动作**，
  拦不住**回滚** —— 而 `loop_git.revert()` 是 `reset` → `checkout -- .`，作用面是**整棵树**。
  旧实现里 `need` 由"工作区**当前**是否脏"推出（`codeTouched = changed.dirty`，没减掉起点的脏），
  于是**起点脏时照样替别人的半成品跑全门**（白烧一次 `npm run check`），门一红（半成品本来就红）
  就走进回滚分支 ⇒ **销毁别人未提交的内容**。夹具下的复现实测：`reverted=true`，
  人的未提交内容 `"// 人的半成品（未提交）"` 被还原成 `"// 人的原版"`；
  台账里**第 3 轮就是这个形态**（`dirty:true` + `reverted:true`，当时 verify 还没有 `codeOk` 分档）。
  修法两层：`codeTouched` 减掉 `git.dirty`（根因：别人的脏不是本轮的改动）+ `revert({startDirty})` 直接拒绝
  （守卫：危险的函数自带护栏，未来任何调用方都继承）。
  判据（`§N15` 四条，两个方向都钉）：`revert({startDirty:true})` **一个 git 命令都不发** ·
  脏起点 + 门红 ⇒ `reverted=false` 且 `reset`/`checkout` 一次都没发 · 脏起点 ⇒ **也不跑全门** ·
  **反面（守卫不许空转）**：起点干净、本轮自己弄脏 + 门红 ⇒ **必须回滚**（`reverted=true`）。
  ⚠ 这一条此前**零覆盖**：全套件里没有任何断言要求"合法回滚真的发生过"，
  所以一个写错的守卫可以永久关掉回滚而全绿 —— 反面那条就是为它加的。
- **N22（自省要管到**动作面**，不只是等级；2026-09-27 运维自查抓到）**：上一节自己留的话是
  "要不要「连续 N 轮不消就不再给动作」是下一个决定"，本条就是那个决定。旧实现里 `loop.repeat` 升级
  **只改等级、动作照发** —— 台账第 17/18/19 轮实测：`health.warn`（东财限流降级腾讯源）3 轮升级后仍每轮
  `data.chain-step {step:sectors, force:true}`，三次全量重取各 **27.7 / 28.6 / 29.2s**、输出逐字相同
  （`涨 140 / 跌 776 / 涨停 5`），而**上游正在限流**（正撞 R6「上游不许被打」，也是"越重试越封"）。
  现在升级后**撤下 `force` 动作**（它按定义就是"按下当天幂等守卫、再打一次上游"），路口改出
  `agent.dossier {topic:"repeat-force:<issue>"}`（未配 `--agent-cmd` 时它是 `pending` ⇒ 既不成功、
  也不叫**收敛**，见 R8/R11）；**幂等动作照发**（`data.flow-gap` 那类自愈能力不许被自省掐掉），
  **未升级（<3 轮）也照发** —— 否则"第一次限流以后就再也不试"。升级事实在 stdout 与 `--status` 都看得见。
  判据：`test/test_loop_regressions.js` §N22 四条，两个方向都钉（升级撤下 + `repeat-force:` 路口 /
  未升级仍带 force + 升级后幂等动作仍在）。
- **N23（自省也要管**范围**：常态/成功类不进自省；2026-09-27 运维自查从 `--status` 看出来抓到）**：
  上一轮给 N22 留的线索成了本条 —— `--status` 的连续视图里出现了 `repo.clean —— 连续 3 轮`，
  下一轮 dry 就实测印出 `[warn]（⇧ 已升级：原等级 info → warn，连续 3 轮未消） repo.clean —— 门禁探针全绿、工作区干净`：
  **一条"成功报告"被自省抬成了告警**，诊断计数因此从 warn 4 变 warn 5。根因是自省默认"每条 issue 都是问题"，
  而 `repo.clean`（全绿）与 `picks.dossier`（每轮固定产出的证据包）是**常态/成功类**：它们的"连续"按设计永远成立、
  不含任何信息。修法是给规则表加可选字段 `steady: true`（只这两条），并在**唯一实现** `repeats()` 里过滤 ——
  于是 `--status` 的连续视图同源一起干净。⚠ **不是**把自省关小：**条件类** info（`health.unobserved`
  "本轮没观测到健康面"、`flow.carried` 的非交易日降级）照旧在 3 轮后升级（N16 那条判据原样保留、仍是负向守卫）。
  判据：`test/test_loop_regressions.js` §N23 三条（`repo.clean` / `picks.dossier` 连续 3 轮仍是 info
  且 `repeats()` 不返回 / 负向 `health.unobserved` 照旧 `warn ← info ×3`）。
- **N24（`验证=` 的第三格：**没有可验的东西 ≠ 通过**；2026-09-27 运维自查看到台账视图抓到）**：
  `--status` 的台账表把第 20 轮印成 `deferred … 动作=0 … 验证=通过` —— 那一轮**一个动作都没执行**，
  `verify.ok=true` 只是因为阶梯的 `applicable:false`（"本轮没有需要验证的动作"），而 `loop_core` 存台账时
  **把这个字段丢了**（只存 `{ok, codeOk, dataOk, level, checks}`）⇒ 视图只剩"通过/未过"两格可印。
  修法是把**阶梯自己的判断**（不是另算一个"有没有动作"的代理判据）存进台账：`ladder()` 多返回
  `applicable = parts.some(p => p.applicable)`，`loop_core` 原样记，`--status` 印 `无需`。
  ⚠ **老台账不误判**：字段之前的轮次按 `ok` 照旧印（判据用 `=== false` 严格比，不是 falsy）。
  判据：`test/test_loop_report.js` §N24 七条（三种取值 + 端到端三格 + "`loop_core` 真的写进台账"的静态守卫）。
- **N25（自省的**合成分支**也必须给动作；同上）**：自省有两条分支 —— 在位（本轮仍命中）与合成（台账里连续 ≥3 轮、
  但**本轮恰好观测不到**那个 issue，例：健康面这一轮取不到时的 `health.warn`）。N22 之后在位分支总会给动作，
  合成分支却仍是"仅当配了 `--agent-cmd`" ⇒ 没配时它是一个**没有动作的 warn**，计划为空 ⇒
  整轮被报成 **`noop`（收敛）**。这与 R11"我修不了不许说成没事可做"直接冲突（实测：`loop.repeat:health.warn`
  连续 5 轮那阵子，dry 的输出就是"无事可做 ⇒ 收敛"）。修法：合成分支**总是**给 `agent.dossier`
  （未配 `--agent-cmd` 时它是 `pending` ⇒ 这轮记 `deferred`"不算成功"）。
  判据：`test/test_loop_report.js` §N25 两条（合成必带动作 + 负向"只连续 2 轮不合成"）。
- **新套件 `test/test_loop_report.js`（第四套，N24/N25 的落脚点）**：`test_loop_regressions.js` 已顶到
  `lint.js` 对新文件的 800 行硬上限（实测 800/800）⇒ 按关注点拆（与当初从 `test_loop_safety.js` 拆出
  regressions 同一个理由）。⚠ 拆出来**不需要动任何基线**：门禁棘轮只拦"移除"，新套件在运行期断言棘轮里
  是 note"未入基线"；只需 `package.json` 的 check/test:all + `deploy/ci.sh` 两处登记（漏登记会被 CI 一致性判违例）。
- **N26（"连续"要按**观测到的轮次**数，不是按台账行数；2026-09-27 运维自查从台账实测抓到）**：
  上一轮留下的话是"`repeats()` 数的是连续轮数，而间歇可观测的 issue 会被一次观测不到清零"。
  台账实测形状：`health.warn` **第 16–20 轮连续命中 5 轮**，第 21/22 轮健康面取不到（那两轮的 issues 里是
  `health.unobserved`）⇒ 旧实现把 `health.warn` 报成 **0 轮**（累计命中其实是 5/22 轮）。两个后果都是真的：
  ① 没配健康凭据时它**永远进不了自省**（连续数到不了 3）；② **隔轮能观测**时 N22 的门（"连续 ≥3 轮才撤下 `force`"）
  永远不生效 ⇒ 那个 28s 的强制重取会隔轮一直打上游（R6）。根因是一句语义合流：缺席被当成"好了"，
  而 `freshRequired` 类（判据**只在健康面里**）的缺席有两种意思 —— "这一轮没观测到"与"观测到了、已经好了"。
  修法：`repeats()` 里对 `freshRequired` 的 id，**跳过**"那一轮没观测到健康面"的轮次（既不计数也不清零）；
  观测到却没命中 ⇒ **照旧清零**（"好了"必须归零，否则自省会变成"永不归零"）。
  ⚠ 桥接**只给**健康面判据（`freshRequired`）：其余 id 仍按严格连续 —— N8 的反面用例（断了就不算连续）原样保留。
  判据：`test/test_loop_report.js` §N26 四条（生产台账的真实形状 + 三条负向：观测到即归零 / 不够 3 轮不升级 /
  非 `freshRequired` 的 id 不许沾光）。
- **N27（自省只**计数**、不改规则给的等级；2026-09-27 运维自查从稳态读数抓到）**：§四 的等级定义是
  "info = 观察项 / warn = 需要留意"，而 `loop.repeat` 旧实现把**连续 ≥3 轮的 info 一律抬成 warn** ——
  等于自省**替规则改判**。实测代价（第 24 轮 dry，`warn 5`）：其中 **2 条**是规则自己写着
  "（非交易日快照 ⇒ **正常，不是数据问题**）"与"（停牌：amount=0，**无数据可补**）"的 info 条目；
  N16 当时记过"稳态 6 条 warn 里 5 条是自省来的"，只修了**印刷**（印原等级），没修**该不该抬**。
  现在分成两件独立的事：**计数照旧**（`repeated` 仍记进台账与 `--status` 连续视图 —— N8 要的那一面不丢），
  **等级不动**；唯一例外是新字段 `escalateOnRepeat: true`（"未消本身就是坏消息"），今只有
  `health.unobserved`（观测不到健康面 = 循环在**盲飞**，那确实该让人留意）。⚠ 这**不是**把自省关小：
  N16 那条断言（health.unobserved info→warn、印原等级）原样保留，正是本条的负向守卫。
  判据：`test/test_loop_report.js` §N27 四条（非交易日搬移 / 个别票缺口 / 原生 warn 都保持规则给的原等级 +
  负向 `health.unobserved` 照旧升级 + 负向"`repeated` 与 `repeats()` 不丢"）。
- **N28（读数与事实不符的三处：stdout 的「缺 N 天」+ 证据包两处；2026-09-27 逐字读证据包时抓到）**：
  证据包（`loop_diag.dossier()`，**交给外部 agent 的那一份**）有两处硬伤 ——
  ① `- 历史存档：` 拼的是 `obs.flow.dates`（**数组**）而不是计数 ⇒ 实际印出 `20260906,20260907,… 天`
  （19 个日期后跟一个"天"字）；计数在 `obs.history.dates`（`loop_observe` 里就是 `flow.dates.length`，
  stdout 那行用的也是它 —— 同一份事实两处写法不一致）。
  ② `- 数据健康：**未观测**（服务没跑）` **断言了一个没验证过的因果** —— 实测当时服务好好地在跑（pid 19908），
  只是本轮没给 `--health-url`；规则标题写的是诚实的二选一"服务没在跑或没给 `--health-url`"。
  第三处在 **stdout**（`loop_core` 每轮的观测行）：`存档 19 天（…，缺 3 天）` 里的"缺 3 天"数的是
  `obs.flow.gaps.length`（**有资金流缺口**的存档日），却被放在"存档 …天"的语境里读成"存档缺了 3 天"；
  实测这两个数当时**恰好都是 3**（缺口日 0915/0923/0924 vs 真缺文件日 0912/0913/0920 —— 完全不同的日子），
  所以标签错了也看不出来。三处都改成写清楚自己统计的是什么（`资金流缺口 N 天` / 计数 / 二选一）。
  判据：`test/test_loop_report.js` §N28 三条（证据包计数行 + 未观测不许断言因果 + **端到端**跑真 CLI 断言
  stdout 那行写的是 `资金流缺口 N 天`、且旧标签「，缺 N 天」不再出现）。
- **N29（自省自己的产物不许再自省 —— 套娃；2026-09-27 本轮自查 `--status` 时抓到）**：
  `--status` 的连续视图里出现了 `loop.repeat:health.warn —— 连续 3 轮` —— **自省的产物自己进了自省**。
  ⚠ 早在 N-rules 上线当天（本轮之前的审计）就有人（我）写下"套娃不可达"的推断，**那个推断是错的**：
  当时的理由是"派生的 id 出现时基础 id 的连续必被打断"，但 **N26 之后基础 id 的连续会被桥接保住**
  （健康面一直取不到 ⇒ 每轮都合成同一个派生 id，它能连续出现）。可达条件已离线复现：
  **基础 id 掉出 `repeats()` 的 8 轮发现窗口、而派生 id 仍在窗口尾部** ⇒ 派生 id 被当成"连续 ≥3 轮"的 issue，
  合成 `loop.repeat:loop.repeat:health.warn`，连计划里都会多出一条 `agent.dossier {topic:"repeat:loop.repeat:health.warn"}`。
  实测当前台账正朝这个状态走：`loop.repeat:health.warn` 已在第 21/23/24/25 轮出现（连续 3 轮），
  而基础 id 还在 8 轮窗口内 —— 再连续几轮观测不到就会命中。
  修法一行：`repeats()` 对 `loop.repeat:` 前缀的 id 直接跳过（与 N23 的 `steady` 同一个 return）。
  ⚠ 负向守卫钉住"合法合成不受影响"：基础 id 本轮未命中、台账里连续 ≥3 轮 ⇒ 仍按 N25 合成并带动作。
  判据：`test/test_loop_report.js` §N29 三条（套娃不出现 / `repeats()` 不返回派生 id / 负向合法合成照旧）。
- **N30（文件长度棘轮到顶 ⇒ 按仓里做法**拆**：证据包渲染独立成 `loop_brief.js`；2026-09-27 动手前量出来的）**：
  实测**环路六个文件的行数余量全是 0**（`loop_act` 316/311 · `loop_core` 450/445 · `loop_diag` 383/378 ·
  `loop_git` 237/232 · `loop_observe` 241/236 · `loop_verify` 210/207 —— 都是"基线 + 容差 5"的上限），
  而 N22→N29 这一串"读数诚实"的改动**每一处都是靠压缩注释换来的空间**；再往下就得为行数牺牲功能。
  本仓对"热点文件只许拆分、不许加长"的既定做法就是**拆**（`picks_core` 拆出 22 个模块是同一个理由）。
  拆的是**纯渲染**：`dossier()`（证据包 Markdown，45 行）只读 obs/diag/meta、不做任何判定 ⇒ 独立成
  `src/core/loop_brief.js`，**零依赖**，`loop_diag` 用 `module.exports` 里的 `dossier` **再导出**它 ⇒
  `loop_core` 与各套件的调用点一行都不用改（`DG.dossier === LB.dossier`）。
  结果：`loop_diag.js` **383 → 340 行**（还回 43 行预算），`loop_brief.js` 65 行。
  ⚠ 拆分纪律（本仓踩过）：拆出来的模块**不许 require 回宿主**（会成环、并静默拿到半成品 exports）——
  §N30 有一条静态守卫直接禁掉 `require(`。
  判据：`test/test_loop_report.js` §N30 四条（身份同一 / 零依赖无环 / 宿主不再持有该实现且 ≤350 行 /
  四个小节与 N28 修过的计数行都还在）；`node scripts/check_requires.js` ⇒ 198 文件 / 334 处全指向真实文件；
  `structure_audit --check` ⇒ "测试文件里完全没提到的 src 模块（0/**82**）"。
- **N31（台账**形状**不对不许抛栈：A13 的另一半；2026-09-27 对抗式探针抓到）**：A13 治的是"台账**读不出来**"
  （非法 JSON ⇒ 改名 `.corrupt-<ts>` 留证 + 返回空台账），但**JSON 合法、字段类型错**没治 ——
  探针实测（临时数据根，`rounds:[{n:1,issues:"x"},{issues:null},{n:3}]`）：
  `loop_diag.repeats()` 在 `(r.issues || []).forEach` 上抛 `TypeError` ⇒ `--status` 与**每一轮**都 **退出码 3**、
  无人值守的人只看到一段栈（`(r.issues || [])` 只挡住 `null`/`undefined`，挡不住字符串这类真值非数组）。
  现在按**最小骨架**读：只把循环**确实按数组消费**的两个字段（`issues` / `executed`）换成 `[]`、其余字段原样保留，
  并把**轮数报出来**（`--status` 与轮次日志都印"⚠ 台账里有 N 轮形状不对 ⇒ 已按最小骨架读，原件另存 `loop_log.json.shapes-bad`"）。
  ⚠ 留证**只做一次**（固定名 `.shapes-bad`）：每轮都复制会在数据根里堆出一串同名副本；
  ⚠ 与 A13 的区别：A13 是**改名**（整份不可读），这里是**另存**（部分可读，原文件继续用）。
  这次顺手把台账读写整段拆成 `src/core/loop_ledger.js`（N30 的同一个理由：`loop_core` 也贴死棘轮，
  450 → **411 行**），`loop_core` 再导出 `loadLedger/saveLedger/ledgerPath/LEDGER_NAME/LEDGER_CAP` ⇒
  `scripts/loop.js --status`、`runRound`、`test_loop_regressions` §N7 的调用点一行都没改。
  判据：`test/test_loop_report.js` §N31 六条（最小骨架 + 留证一次 + `repeats()` 不抛栈 + 负向正常台账不写留证 +
  宿主再导出且新模块不许 require 回宿主 + **端到端** `--status` 在畸形台账上 exit 0 并说明问题）。
- **N32（告警要**可行动**，不只是诊断；2026-09-27 运维自查）**：`health.unobserved`（"本轮没观测到 `/api/health`"）
  已在生产台账里**连续告警 8 轮以上**，而文案只说"服务没在跑或没给 `--health-url`" —— **知道病了，不知道吃什么药**。
  现在标题与证据都写明点亮方式（`DSH_HEALTH_USER`/`DSH_HEALTH_PASS`、现成会话 `DSH_HEALTH_COOKIE`、
  命令行的 `--health-url`/`--health-user`/`--health-pass`，并指到 AGENTS.md §0c）。
  ⚠ 守卫：点名的变量**不许漂移** —— §N32 有一条断言，把证据/标题里出现的每个 `DSH_HEALTH_*`
  与 `loop_act.SECRET_ENV`（那三个名字的唯一真相源）对表，多一个少一个都判失败。
- **N33（交易日覆盖：让"存档 N 天"不再是唯一口径；同上）**：观测行一直只印 `存档 19 天（…，资金流缺口 3 天）`
  —— 这两个数都**看不出交易日有没有缺**（19 天里混着 5 个周末/节假日的搬移快照）。现在唯一日历
  （`trading_days.coverage()`）把三件事分开算：**判得出来的交易日** 里有几天有存档（`14/14`）、
  **缺的交易日点名**（链停一天的形态因此可见）、日历**判不了**的日子（`isTradingDay === null`）
  只计 `beyond`——**绝不算进"缺"**（N12 的老纪律）。事实在**观测层**算（`obs.history.coverage`），
  stdout 与证据包都渲染它（渲染处不重算，避免第二份口径）。
  判据：`test/test_loop_report.js` §N33 五条（3/3 全有 / 丢一个要点名 / 日历外只计 beyond 且不进 missing /
  证据包那行 / **端到端**：伪造一份 ≥20 天的日历 + 25 个存档日（故意缺 1 个交易日）⇒ stdout 印 `25/26（**缺 …）`）。
  ⚠ 那次端到端**第一版是红的**，原因值得记：伪造日历写成了**紧凑格式**（`20260820`）而真文件是 **ISO**
  （`2026-08-20`）⇒ `isTradingDay` 的三段比较按字符串比出"早于日历起点"，全部判 `null`（`0/0（另有 25 天在日历外）`）。
  夹具必须与真文件同格式 —— 这条教训已写进测试注释。
- **N34（整天没有存档的交易日：从"看得见"到"诊断得到"；2026-09-27，接 N33 的 ②）**：
  N33 让覆盖**可见**了，但没人**定级**：一整天没有存档是"看不见的数据洞" —— 多日对比与
  `Signals.flowStreak` 会**静默跳过**这一天（界面只会说"今天没有"），而且**无法追溯重建**
  （快照只能当天抓，`history_backfill --flow-gap` 只补**已存在**存档里的 mainFlow）。
  现在它是规则表第 17 条 `flow.archive-missing`（`data` / **warn** / **无动作** —— R6 的老纪律：没有可追溯重建的办法就不给自动动作）。
  判据直接吃 N33 的 `trading_days.coverage`：`missing.length > 0` 才算，**日历判不了的日子（`beyond`）不算缺**（N12 的纪律）。
  ⚠ 加规则要同时改三处：`loop_diag.RULES`（+1 行规则）、`test/test_loop.js` §3 的 `RULE_CASES`（+1 行夹具）与
  两处条数断言、以及 §四 的"表里就是这 **17** 条"（这条数字在约束门里有 claim）。
  判据：`test/test_loop_report.js` §N34 四条（报 warn 且点名 / 无动作 / 只有 `beyond` 时**不报** / 没有 coverage 时不误报）；
  `test_loop` §3 的"逐条都能被触发"从 16 → **17**。
  ⚠ 同一轮还修掉一条**我自己写歪的守卫**：N30 里那句"宿主行数 ≤350"是**当时的快照**，本轮加一条规则
  （`loop_diag` 340 → 355 行）就把它弄红了 —— 断言要盯**不变量**（"宿主不再持有那段实现"），
  别盯"当时的行数"（行数有 `lint` 的 file-length 棘轮盯）。
- **N35（两个新套件**不受任何棘轮保护**：给它们补一条守卫；2026-09-27 量基线时发现）**：
  实测三条基线对四个环路套件的覆盖 —— `constraints_baseline.json` 的 `checkCmds`（18 条）里有
  `test_loop.js` / `test_loop_safety.js`，**没有** `test_loop_regressions.js` / `test_loop_report.js`；
  静态**断言站点**棘轮只盖 `_loop_fixtures.js` / `test_loop.js` / `test_loop_safety.js`；
  `assert_counts.json`（运行期项数）里**一个环路套件都没有**。后果两条都是真的：
  ① 把两个新套件从 `npm run check` 里摘掉**没有任何机器会报**（`checkCmds` 的"少了就违例"只覆盖基线里记过的命令，
  CI 一致性判据用的是**当前**的 check 列表 ⇒ 摘掉之后它也不在"待核对"里）；
  ② 删它们里面的断言同样不报（两种棘轮都不覆盖那两个文件）。
  修法**不动任何基线**：在 `test/test_loop_safety.js` 里加**一条**守卫 —— 断言四个环路套件同时登记在
  `npm run check` 与 `deploy/ci.sh`，且 `test_loop_regressions.js` / `test_loop_report.js` 的 `chk(` 站点数
  **不得低于实测**（98 / 44）。守卫**不是空转**：本轮实测过反面 —— 临时把 `test_loop_report.js` 从 `check` 里摘掉，
  该守卫立刻 `✗`（套件 1 项失败），恢复后逐字节还原（`git diff` 无输出）。
  ⚠ **残留（如实记）**：守卫**自己**还没进棘轮基线（`test_loop_safety.js` 基线 73、现在 74）⇒ 删掉它不会报；
  要真正闭环得把两条基线记上（`constraints --update` / `assert-counts --update`）—— 按红线**先问人**，本轮没做。
- **N36（证据包路径必须**当一个参数**交给 agent：含空格时旧实现静默错参；2026-09-27 主动探针抓到）**：
  N9 测了"占位符要替换 / 退出码要如实 / 没写占位符要追加"，**没测路径本身**。本轮用一个真 recorder 探针实测：
  证据包路径含空格时（`…\data dir with space\round-1.md`），`--agent-cmd="node rec.js {brief}"` 交给 agent 的是
  **被切开的 4 段 argv**（`["…\data","dir","with","space\round-1.md"]`），而 recorder 退出码仍是 0 ⇒ 动作记 `ok` ——
  **静默错参**：agent 会去读一个不存在的路径，而循环说"成功了"。这在本仓尤其要紧（文档与数据路径**中文/空格都常见**，
  A4 那条真 git 自检专门拿"含空格 + 中文的嵌套路径"当靶子）。
  修法（helper 落在 `loop_brief.js`，`loop_act` 内联 require 以不占它那 0 行余量）：
  路径含空白或 shell 元字符 ⇒ 加双引号（`cmd.exe` 与 `sh` 都认）；用户**自己**已把 `{brief}` 用引号包住 ⇒ **不再加**第二层；
  含 `"` 的极端路径 ⇒ **拒绝执行**（宁可报错，不许静默错参）。
  ⚠ 契约：**别自己给 `{brief}` 加引号**（循环会按需加），文档示例保持 `dsh exec -p {brief}` 不变。
  判据：`test/test_loop_report.js` §N36 六条（加引号 / 不乱加 / 用户已引号时不双包 / 没占位符时追加 /
  含 `"` 时拒绝执行 / **端到端真 spawn 一个 recorder 断言 argv 只有一段**）。
- **N37（动作**会跑的命令**也要指向真实脚本：重构最容易把它们搬到别处；2026-09-27 用一次性探针量出来的）**：
  方案 §五那张动作表里的命令**是循环自己拼的**（`node src/server/close_chain.js --only=…` /
  `node scripts/archive_roadmap.js …` / `node scripts/*_counts.js --update …`），而仓里已有的三条"引用必须解析得到"
  的机器门**都不管它**：`check_requires` 只管 `require`，lint ④ 只管 `package.json` 里引用的 `*.js`，
  约束门的部署清单只管 `docs/deploy.md`。⇒ 某次重构把脚本搬走/改名之后，**循环的"急救命令"会悄悄指向不存在的文件**，
  而且要等它真被需要（违规现场）才暴露。本轮先量：一次性探针把 6 个动作的**会跑的命令 + 打印的人工命令**全收集起来逐个核 ——
  **当前没有漂移**（全部解析得到）；`agent.dossier` 那条命中的"rec.js 不存在"是探针自己编的假 agent 命令，
  不是循环持有的引用。
  修法：把探针变成**常驻守卫**（`test/test_loop_report.js` §N37 三条）：① 守卫必须覆盖**全部已登记动作**
  （新增动作不补夹具就判失败 ⇒ 不许空转，实测 6/6）；② 检查器自己的反面（喂假脚本/假 npm script 必须被抓）；
  ③ 逐个动作核"会跑的命令行 + `manualCommands` 打印的人工命令"里的每个 `*.js` 与 `npm run <script>`（含
  `constraints:update` / `lint:baseline` / `assert-counts:update` 三个 npm 名字）**都真实存在**，失败时把**哪条命令**打出来。
  判据：`test/test_loop_report.js` §N37 三条；`npm run check` ⇒ exit 0。
- **N38（规则的**渲染面**：命中时不许抛、不许出现「证据渲染失败」；2026-09-27 用真观测探针量出来的）**：
  `diagnose` 里有一层 `safe()`：`title/evidence` 抛错会被吞成一句"（规则 X 的证据渲染失败：…）"——
  也就是说**渲染面坏了不会崩、只会印在一行里**，而现有测试只断言"该 id 出现了"（§3 的 `RULE_CASES`），
  **没有任何断言看那句话**；更要紧的是：离线夹具是**照规则自己读的字段手写**的 ⇒ 夹具全绿**证明不了**
  "观测层真的提供那些字段"（真数据的形状与夹具不是一回事）。
  本轮先量：一次性探针把 17 条规则在**真观测**上逐条跑 —— 命中 **6** 条、**没有**任何一条抛错或渲染失败。
  ⚠ 探针**第一版是错的**并报了一堆假阳性（`health.error.title 抛错：Cannot read properties of null` 之类）：
  它在**未命中**的规则上也调了 `title/evidence/actions`，而生产里是 `if (!hit) return`（只在命中时渲染）。
  修法：把探针变成常驻守卫（§N38 三条）：① 三个"什么都坏"的合成 obs 合起来必须命中**全部 17 条**
  （实测 17/17 ⇒ 守卫不空转）；② 夹具路径上命中的规则，`title/evidence/actions` **一律不许抛错或渲染失败**；
  ③ **真观测**上命中的那几条同样干净（防"夹具绿、真数据炸"）。
  判据：`test/test_loop_report.js` §N38 三条；`npm run check` ⇒ exit 0。
- **N39（门红时必须**说出是哪条断言红的**；2026-09-27 假红门那次实测踩出来的）**：
  上一轮撞到一次**假红门**（同代码同命令重跑即绿），而当时**看不到是哪条断言红的** —— 因为
  `assert_counts.js` 只是把套件当子进程跑、**失败时把它的输出全丢了**，只留一句"← 退出码 1"。
  这在循环里是要紧的：`npm run check` 是**唯一的验证判据**，而 R3 是"门红必回滚"（`reset` + `checkout -- .`，
  按整棵树还原）——**一次假红就会把这一轮的真代码活丢掉**，而定位不到原因（得手工再跑一遍套件）。
  修法：`failEvidence(out, code)`（**纯函数**，可离线单测）—— 优先摘出 `✗` 断言行（最多 6 条），
  一条都没有（套件崩了/自己抛错）就退到末尾 4 行并**说明是退的**；运行器在红的套件那行**下面**打印它。
  判据：`test/test_loop_report.js` §N39 四条（有 ✗ 行就摘出来 / 没有就退到尾巴并说明 / 两种输入都必须非空 /
  **静态锁**：运行器真的调了它 —— 本仓踩过"函数写了没人调"，如 A17.6 的 `manualCommands`）。
  ⚠ 实测演示（本轮做过、随后还原）：把 §N39 里一条断言故意改成恒假 ⇒ `node scripts/assert_counts.js` 打印
  `✗ test/test_loop_report.js … ← 退出码 1` + 「套件打印的失败断言：✗ ★ N39…」。**顺带查明一件事**：
  那条套件不在 `assert_counts` 基线里 ⇒ 它"解析不出项数"**不会**被记成违例（基线里没有它）——
  这正是 §N35/N37 那类"新套件裸奔"的另一面。
- **N40（"凭据自持"要拿**真 `server.js`** 跑一遍；2026-09-27）**：N19 覆盖了这条链的**协议面**，但它用的是
  **假服务器**（自己按模型回 `200 + Set-Cookie: dsh_sid=…` / `401`）⇒ "**循环 ↔ 真登录端点 + 真 `/api/health` 形状**"
  这条组合从来没跑过，而 `DSH_HEALTH_USER` / `DSH_HEALTH_PASS` 恰恰是文档**推荐的无人值守配置**。
  本轮先用一次性探针真跑（临时 `DSH_DATA_DIR` 起真 `server.js` + 注册账号）：
  · 对账号 ⇒ `健康观测：warn · … ｜ 凭据登录成功（会话已换到；密码与 cookie 都不打印）` ✓
  · 错口令 ⇒ `健康观测：取不到（… HTTP 401 …）｜ 凭据登录失败：HTTP 401 用户名或密码错误（还可尝试 4 次）` + `health.unobserved` ✓
  · 只有过期 cookie、没给账号 ⇒ `取不到` + `health.unobserved`（并带 N32 的点亮方式）✓
  ⇒ **三条路径都如实**、没有缺陷。于是把它落成常驻用例（§N40 三条）：正确凭据**真的观测到健康面** /
  口令与 cookie **都不出现在输出里** / 错口令**如实报且不重试**。
  ⚠ 代价与形态：这是那一套里**唯一不"离线注入"**的用例（真起服务、真注册），给报告套件 +≈4s，
  因此**整套装进了 async IIFE**（与姊妹套件 `test_loop_regressions` 同一形态）。
- **N41（CLI 的"已接受参数"必须与 `--help` **一一对应**；2026-09-27 用一次性探针量出来的）**：
  本仓对"文档清单"的纪律（约束门 ⓔ：`docs/deploy.md` 的部署清单每行都要能解析到真实文件）在 **CLI 面**此前没有对应的门。
  实测：`KNOWN`（拼错的参数会被拒）里有 **25** 个旗标，而 `--help` 只写了 **23** 个 —— 少了 **`--quiet`**
  （它抑制全部进度输出、只留退出码，是 cron / 测试用的档位 ⇒ **能用但没人知道它存在**）和 `--help` 自己。
  另外 `--list-actions` 的标题把缺参数印成 `?`（`重跑收盘链步骤 \`?\``）—— 因为清单视图喂的是空 `args`。
  修法：补上 `--quiet` / `--help, -h` 的用法行；清单视图改喂一份**样例 args**（只影响这一份视图，不影响执行路径）。
  判据：`test/test_loop_report.js` §N41 四条（已接受 ⇒ 都写在 help 里 / help 里写的 ⇒ 都真被接受 /
  两侧规模 ≥20 不许空转 / 清单里不许出现 `?` 占位）。
  ⚠ 判据的**提取规则**本身就是这一轮踩出来的：第一版直接用 `--[a-z-]+` 扫全文，把帮助正文里提到的
  **别的工具**的旗标（`… 加跑 test_picks --fast`）误判成"写了却不接受" ⇒ 现在**只数用法行行首连续的旗标**，
  描述文字一开始就停（也顺便正确处理了 `--dir=DIR  --days=N  --recent-days=N` 这种一行三个的写法）。
- **N42（台账的**跨字段不变量**：字段之间必须讲同一个故事；2026-09-27 顺着一轮台账审计补的）**：
  台账是运维/下游脚本的**唯一历史**，而它每个轮次有 `plan` / `executed` / `dropped*` / `counts` / `issueDetail` /
  `phase` / `unactionableBlockers` 好几个平行字段 —— 此前**没有任何断言要求它们互相自洽**（离线套件逐轮验的是
  "动作做了没"，不是"台账记对没"）。实测（真台账 28 轮）：`executed.length === plan.length` **28/28 全过**、
  `counts` 与 `issueDetail` 的等级分布一致、`phase` 都在文档列的取值里 ⇒ **没有缺陷**，于是把它落成守卫。
  判据：`test/test_loop_report.js` §N42 三条（检查器自己不许空转：喂一条**三处**矛盾的轮次必须逐条被抓 /
  真台账**每一轮**自洽（实测 28/28）/ 非空守卫：≥20 轮且至少有 1 轮有计划动作）。
  ⚠ 本轮**两次**踩到"探针自己算错"：① 把 `droppedByDirty` 这类字段当成**计数**（它们其实是**数组**，
  两个数组相加得到 `agent.dossieragent.dossier` 这种字符串）⇒ 报了一串"计划数对不上"的假阳性；
  ② 反向用例第一版只破坏了**一处**不变量却要求 ≥2 条。教训与 §二百四十/二百四十四 同一条：
  **探针/夹具的算术与调用条件都要先对着代码核一遍**。
  顺带记一个**schema 版本**事实：`unactionableBlockers` 在 6 个老轮次里是 `undefined`（字段上线前写的轮次），
  与 `detailFrom` 记的 `issueDetail` 同一个道理 —— 下游读它要按"字段自哪轮起可信"处理。
- **N43（红了回滚**之前**先把这一轮的活存一份；2026-09-27 从 §二百四十四 那次假红门接过来的）**：
  R3 是"红了必回滚"，而 `loop_git.revert()` 是 `reset` + `checkout -- .`——**按整棵树还原**。
  假红门那一次差一点就把一整轮的**真改进**直接销毁（`reset` 之后文件就没了，想找回只能靠记忆）。
  修法：`loop_core.saveBotched()` 在 `codeFailed` 分支里**先**跑 `git diff` 把现场写进
  `<数据根>/loop_botched/round-N.patch`（+ 一份 `round-N.json` 记 round/时间/HEAD/失败判据/未跟踪文件**名字**），
  **然后**才 revert —— 语义**不变**（树照样回起点），台账多一个 `botched` 字段。
  未跟踪文件**只列名字、内容不另存**（否则把数据/新模块整份复制一遍）；与台账 A13 的 `.corrupt-` /
  N31 的 `.shapes-bad` 是同一条"先留证再动手"的纪律。
  判据：`test/test_loop_report.js` §N43 三条，**真 git 临时仓库**上端到端跑一轮「代码动作成功 + 门红」——
  ① 树照样回到起点（`status` 空、`reverted:true`）；② patch 里留着那次改动（CACHE v62 → v63 **185 字节**）；
  ③ 命令序里 `git diff` 早于 `git reset`（`git diff → git reset → git checkout -- .`）。
  ⚠ 夹具两个坑（都当场踩过并记进注释）：`core.autocrlf=false` **必须写进仓库本地配置**（循环自己的 git 调用
  不带 `-c`，否则行尾归一化会让轮首 `dirty`、R2 直接禁用代码动作）；让探针报违例时**必须同时返回 `code:1`**
  （只给违例文本而 code 仍是 0 ⇒ `gates.ok` 为真 ⇒ `gate.red` 根本不触发）。
- **N44（"没有可用动作"要分清「真的没有」与「被 `--focus` 挡在外面」；2026-09-27 从一份
  `--focus=gate` 的 dry 输出里看出来的）**：唯一一条 blocker 是 `chain.product-missing`（**data 类**）时，
  `--focus=gate` 印「有 1 条 blocker 但**没有可用动作** —— 这不是收敛」，而**同一个根** `--focus=data` 立刻
  计划出 **13** 个动作 ⇒ 那句话会被读成"循环修不了这个"，其实只是本轮聚焦在别处。
  修法在 **CLI 侧**（`scripts/loop.js` 的汇总，+11 行）：按本轮实际 `issueDetail[].focus` 与 `o.focus` 求差，
  多印一行「有 K 条 blocker 落在本轮 `--focus=…` **之外**：<id>（<focus>）⇒ …用对应的 --focus 再跑一轮就有动作」。
  ⚠ 两处细节：① 放 CLI 而不是 `loop_core` —— 后者 **450/450**（长度棘轮边上），而 `scripts/` **不在棘轮范围**；
  ② **只在给了 `--focus` 时才算**：`focused` 若是空数组，`indexOf(...) < 0` 会把**所有** blocker 都算成"之外"，
  而那正是"默认全跑"的日常形态 ⇒ 误报天天出现。
  判据：`test/test_loop_report.js` §N44 三条（**双向**，同一个空数据根只改 `--focus`）——
  ① `--focus=gate` ⇒ 点名 `chain.product-missing（data）`；② `--focus=data`（在 focus 内）⇒ 不点名；
  ③ 不给 `--focus` ⇒ 不点名。代价：报告套件 **73 → 76 项**、**8s → 13.6s**（三次真 spawn，各 1.6s）。
- **N45（同一句话的第二个"被挡住"：`--skip`；2026-09-27 顺着 N44 的线索实测出来的）**：N44 只讲了 `--focus`。
  实测：`--skip=data.chain-step` 把空数据根上 `chain.product-missing` 的 **13 个动作全排除** ⇒ 汇总照样印
  「有 1 条 blocker 但**没有可用动作**」，而这条 blocker **有**动作 —— 是**人自己**跳掉的。
  修法分两半：① `loop_diag.issueDetailOf()` 多一个 `actionIds`（只给 `actions` 的**条数**，下游分不清
  "本来没动作"与"动作被 skip 排除"）；② `loop_diag.skippedBlockers(issueDetail, {skip, focus})` **纯函数**判定
  "哪些 blocker 的动作**一个不剩地**全在 skip 里"，`scripts/loop.js` 据此多印一行。
  ⚠ 三条边界写进纯函数、**零 spawn** 地单测：**部分跳过**不提（不影响计划，提它是噪音）· 没有动作的（`[]`/缺字段）不提
  （那种「没有可用动作」本来就是实话）· 落在 `--focus` 外的别提（那是 N44 那行的职责，否则同一个 blocker 被两行各说一遍）。
  ⚠ 夹具陷阱（本轮真踩）：**空数据根的 blocker 集合依赖整仓的门禁状态** —— 运维这一轮把
  `test/test_loop.js` 加长到 283 行（基线 261 + 容差 5 ⇒ **lint 变红**）⇒ 空根上凭空多出一条 `gate.red`，
  N44 那句"场上只有一条 blocker"的假设当场失效。**代码没错、夹具假设错了** ⇒ 断言改成只问
  "**这条** blocker 有没有被点名"。同一件事的第二个教训：`test/test_loop.js` **恰好顶在棘轮上限**
  （266 = 基线 261 + 容差 5）⇒ 那边**一行都加不得**，新用例只能进 `test_loop_report.js`（无基线、上限 800）。
  判据：`test/test_loop_report.js` §N45 四条（`actionIds` 映射 + `skippedBlockers` 全跳与三条边界 + 端到端
  `--skip=data.chain-step` 点名 + 不给 `--skip` 不出现）；报告套件 **76 → 81 项**、13.6s → **14.9s**（只多 1 次 spawn）。
- **N46（`--dry` 的退出码也必须走同一份 `blocked` 判断；2026-09-27 顺着"cron 唯一读的维度"查出来的）**：
  dry 轮的 `phase` 被写成 `"dry"` ⇒ CLI 里 `results.filter(r => r.phase === "blocked")` **永远为空** ⇒
  实测：`--dry --focus=data --skip=data.chain-step`（空数据根）印着"有 1 条 blocker 但**没有可用动作** —— 这不是收敛"，
  **退出码 0**；同一条命令去掉 `--dry` ⇒ 真跑记 `blocked`、**退出码 4**。两处输出**互相矛盾**，而且矛盾的两头
  都是"给人看的"：`--help` 与 §一写着「4 = blocked」，`docs/deploy.md` 给的**首发 systemd unit 正是 `--dry`**
  —— systemd 与监控读的偏偏只有退出码（`AGENTS.md` 也点明"无人值守必须会读退出码"）。
  修法：CLI 按 **R11 ① 的同一条形状**（计划为空 && 有 blocker）把 dry 轮补进 `blocked`：
  `dryWouldBlock = r => r.phase === "dry" && r.plan.length === 0 && r.counts.blocker > 0`。
  ⚠ 当年写成"**只补这一种情形**：dry 不执行 ⇒ 有动作的那些要跑完才知道" —— **N185 实测证明前提不全**：
  还有一类在 dry 时就定得下来（计划非空但**全是**未配 `--agent-cmd` 的 `agent.*`：真跑一个也做不成）。
  实测（2026-09-29，**干净树**、同一状态）：真跑第 47 轮 3 个 `agent.dossier` 全 pending ⇒ `blocked`/exit **4**，
  而旧代码的 `--dry` 退出 **0**；补上第二类后 `--dry` = **4**（配 `--agent-cmd` 的对照仍 0）。
  其余"有确定性动作"的轮次照旧不可预判（`deferred`/`verified`/`failed` 要跑完才知道），
  汇总那行会注明"（其中 N 轮是 `--dry` 的**预判**）"，不冒充真跑。
  判据：`test/test_loop_report.js` §N46 三条（dry 计划空 + blocker ⇒ **4** 且说明是预判 /
  **同根同参的真跑也是 blocked+4**（证明 dry 的 4 不是自己乱报）/ dry 但计划非空 ⇒ 仍 **0**）。
  顺带把 `--help` 与 `AGENTS.md` 的一句话、`docs/deploy.md` 的 systemd 注释补上（这条契约以前只在"退出码"那行里）。
- **N47（"回滚了，但活留下了"要在 `--status` 那一页看得见；2026-09-27 顺着 N43 的尾巴查出来的）**：
  N43 给"假红门"上了保险（回滚**之前**把现场存进 `<数据根>/loop_botched/round-N.patch`），但**没人提这回事**：
  `--status` 的台账表只印 `**已回滚**`，一个字都不提副本 ⇒ 运维看一眼只会以为那一轮白干了（N43 想防的正是这个），
  而台账里的 `botched` 字段从前只有轮次 stdout 出现过一次。
  修法（`scripts/loop.js` 的 `showStatus`，3 段、约 15 行）：① 表格行按 `botched` 分档 ——
  `**已回滚·有留证**` / `**留证了但没回滚**`（树可能还脏，更要人看）/ `**回滚·留证失败**`；
  ② 表后逐条列出 patch 名/字节/未跟踪文件数，并且**真 `fs.existsSync` 去看它在不在**（证明不了的事不许说成"还在"：
  台账里记的路径可能已被清理或换过数据根 ⇒ 印「⚠ **文件已不在**（台账记的路径：…）」；数据根挪过位置时按当前
  `--dir` 下的同名文件兜底找一次）；③ 留证**失败**的轮次单独点名（"这一轮的改动**没有副本**，别当它还在"），
  以及"回滚了但**没有**留证记录"的老轮次单独说明（多为 N43 之前的轮次 ⇒ 别去 `loop_botched/` 里找不存在的副本）。
  判据：`test/test_loop_report.js` §N47 六条，用 `loop_core.saveLedger()` 造一份**真台账**再跑 `--status`
  （留证成功/文件已不在/留证失败/老轮次四种形态各一条 + 两条负向：没有任何留证记录时这几句一句都不出现，
  且同一段代码在上面的台账里**全都出现过** ⇒ 守卫不空转）。
- **N48（清理报告也要认识第三处留证；2026-09-27 顺着 N47 的"还剩什么"补的）**：`cleanup.js` 的报告认识
  `dist/`、`backups/`、`loop_briefs/`、停车区，甚至专门列出"**判据碰不到的字节**"—— 而 `loop_botched/`
  一个字都没有（实测：真仓库里该目录还不存在，所以**没人会发现**它是隐形的，直到哪天真红了门）。
  修法：新增一段只读统计（patch 数 / meta 数 / 体积 / 最新轮次与年龄 / **patch 与 meta 数量不一致就报警**），
  明说「只报不删（本项**没有**删除档位）」并给出取回方式（`git apply <patch>`）。
  ⚠ **故意不给删除档位**：那是"那一轮没白干"的**唯一**副本（N43 的假红门事故就是差点把它销毁）；
  要清只能人工确认已取回之后自己删 —— 少一个能误删的开关，比多一个"方便"重要。
  判据：`test/test_loop_report.js` §N48 五条（照 N17 的做法把**真** `cleanup.js` 复制进临时目录当 `ROOT`
  ⇒ 绝不碰真仓库的 data/）：报告点名它 + 数量不一致报警 + 说明取回方式 + **`--apply` 也不许删**
  （文件仍在、也不进删除清单）+ 目录不存在时**明说**"还没红过门"而不是印「0 个」。
- **N49（台账视图的时钟：`at` 存的是 UTC ISO，旧输出把 `Z` 切掉当本地印；2026-09-27 顺手查出来的）**：
  台账每轮的 `at` 是 `new Date().toISOString()`（**UTC**），而 `--status` 的表里做的是
  `String(r.at).slice(0, 19).replace("T", " ")` —— **连 `Z` 都切掉** ⇒ 印出来看着就是本地时间。
  实测：`2026-09-27` 那轮台账记 `15:34:10Z`、本地其实是 **23:34:10**（差 8 小时），而"上一轮到底什么时候
  跑的"正是运维/无人值守第一眼要看的数（`docs/deploy.md` 的 timer 也写**本地** 15:40 ⇒ 拿它比对会得出
  "定时器没跑"的错误结论）。**这正是 `tz.js` 抬头点名的那个 bug 类**（"本地时间被当成 UTC"，实测差 480 分钟）。
  修法：用本仓**唯一**的时区实现 `tz.isoLocal()` 渲染成"本地时间 + 显式偏移"（`2026-09-27 23:34:10+08:00`），
  标题那行说明**这是哪个钟**（"下表的时间是本地时间、带 UTC 偏移；台账里存的是 UTC 的 ISO"），
  坏值/缺字段退化成 `—`（不许印 `NaN`）。⚠ `--json` 与证据包里的时间**不动**（给机器读的那一面保持 ISO/Z 原样，
  它本来就是无歧义的）。
  判据：`test/test_loop_report.js` §N49 四条，且**与时区无关**：① 每行都带显式偏移、且不再是"没有钟"的写法；
  ② `Date.parse(打印值) === Date.parse(台账的 at)`（**同一个瞬间** ⇒ 既不是把 UTC 数字当本地、也不是凭空加 8 小时）；
  ③ 标题说明了是哪个钟；④ 坏值/缺字段不印 `NaN`、也不因一行坏崩掉整个视图。
- **N50（台账到 200 轮上限之后，轮号必须继续单调；2026-09-27 从 `record()` 那一行读出来的）**：
  `runLoop`/`runRound` 原先用 `led.rounds.length + 1` 定轮号 —— 台账**没到顶**时它等于"最大轮号 + 1"，
  一到顶就错：`saveLedger` 的 `slice(-LEDGER_CAP)` 开始裁掉最早的轮次 ⇒ `length` **恒等于 200**，而最大轮号
  还在涨 ⇒ **之后每一轮都拿到同一个号**。实测（200 轮夹具 n=1..200，连跑 3 轮）：
  末尾轮号 `[199,200,201,201,201]`、轮号 **201 出现 3 次** ⇒ `--status` 一串同号行（分不清哪条是哪一轮）、
  `cleanup.js` 的孤儿判定（按轮号比）跟着糊、台账的"审计链"丢掉身份。**这是"到顶那天才发作"的潜伏缺陷**。
  修法：`loop_ledger.nextRound(rounds)` = **已有最大轮号 + 1**（本模块同时管 `LEDGER_CAP` 与裁剪 ⇒ 放这里才叫唯一实现），
  两个调用点（`runRound` 的兜底、`runLoop` 的显式轮号）各改一行（`loop_core` 顶在长度棘轮上限，**一行都不许加**）。
  ⚠ 顺手防住一个新风险：`Math.max(m, r.n)` 遇到坏 `n`（`normalizeRound` 只修 `issues`/`executed`，`n:"x"` 能活到这儿）
  会返回 **NaN** ⇒ 轮号写成 "NaN"，比旧的 `length + 1` 还糟 ⇒ 非有限数一律忽略（有断言）。
  判据：`test/test_loop_report.js` §N50 三条 —— 纯函数（含"这个夹具上 `length+1` 与 `nextRound` **必须不同**"的
  不空转守卫 + 坏 `n` 免疫）+ **端到端在 200 轮夹具上进程内真跑两轮**（`probe:false`，两轮合计 ~0.5s，
  与真实现同一条 `runRound → record → saveLedger` 链）：轮号 202/203、台账仍是 200 轮、**零重复**。
- **N51（台账裁剪不许静默：`firstRound` 进文件 + 两个界面都点名；2026-09-27 顺着 N50 那条链路做的）**：
  N50 修好了"到顶后轮号不再撞号"，但**裁剪本身仍然是静默的**：文件里没有任何痕迹（没有"起始轮号"、没有
  "裁过多少"），`--status` 只说"共 200 轮"⇒ 读者只能以为这个台账一共就跑了 200 轮。而更早轮次的**记录**
  只剩 `loop_briefs/round-N.md`，那正是 `cleanup.js` 当**孤儿**看、可以用显式档位删的那批 ⇒
  不说明就可能**默默删掉唯一证据**（这与 N43/N47 的"留证要看得见"是同一条纪律的第三次应用）。
  修法：① `saveLedger` 写 `firstRound`（= 文件里现存最早的轮号）并在返回值里带上（同时带上**真实生效的 cap**
  —— ★ N138：这个 `cap` 当时**只到得了日志**，`record()` 逐字段重建 `result.ledger` 时把它**静默丢掉了** ⇒
  机器面读不到"裁到多少轮"；N138 起它也在记录里，并有一条"返回键 ⊆ 记录键"的通用守卫）；
  ② `loop_core.record()` 在"现存最早轮号比开工时更大"时点名裁剪（`--status` 侧同理，且**老台账没有该字段也能
  看出来**——靠现存最早轮号兜底）；③ `--status` 的表头也标"现存第 N 轮起（上限裁过）"。
  ⚠ **故意不记"裁掉多少轮"的累计计数器**：多轮循环里 `led.rounds` 是**未裁剪地增长**的（`runLoop` 每轮
  `concat` 到内存数组上），用 `length - cap` 去累加会把已经裁掉的再数一遍（推演：cap=3 连跑 5 轮会数成 3
  而不是 2）。`firstRound` 是**状态**不是事件 ⇒ 幂等、不需要跨轮传递、怎么算都不会漂。
  判据：`test/test_loop_report.js` §N51 六条 —— 纯函数（cap 注入：写 5 轮/上限 3 ⇒ `firstRound` 3，再存 ⇒ 4，
  单调且不数重；没到顶 ⇒ 1 不许谎报）+ `--status` 端到端（老台账无字段也能看出来；没被裁过则一句都不出现）
  + **进程内真跑两轮**（cap 注入 2 ⇒ 日志点名"已达上限 **2** 轮"、`firstRound` 推进到 4）。
- **N52（并发写台账：不覆盖、不静默；2026-09-27 把"还剩什么①"里那条做掉了）**：`--rounds` / 定时器 + 人手动
  各跑一轮时，"读 → 改 → 写"没有互斥：`saveLedger` 是 `.tmp` + 改名（**写**原子），但**读到的旧视图**会让
  后写的那个把先写的**整份挤掉**（`slice(-cap)` 之后一次改名）—— 丢一轮、而且**事后无法知道丢的是哪一轮**
  （只有 `rounds` 数组，没有别的东西可比）。
  修法（全在 `loop_ledger.saveLedger`，**不动调用方**）：落盘前先读盘，若盘上有"**我们从没见过的轮次**"就
  ① **不覆盖**（盘上保持对方那份）② 把本轮完整记录另存 `loop_log.json.conflict-<ts>` ③ `ok:false` + 说明原因
  （`ledger.ok=false` 早已进退出码 ⇒ 无人值守读得到；`--status` 也把 `conflict-*` 报出来 —— 与 N43/N47/N51
  同一条"留证要看得见"的纪律）。
  ⚠ **判据必须是轮次身份（轮号 + `at`），不能只比轮号**：并发时两个实例**必然算出同一个轮号**（都基于同一份
  旧台账）⇒ 只比轮号会**正好漏掉**这种正撞；夹具就是按"两边都写第 2 轮"构造的。
  ⚠ **不加锁**：加锁要处理"锁残留把无人值守永久卡住"（另需 `--force` 与年龄/存活判据），那是设计决定；
  本策略只在"真要丢数据"时发作，单实例路径**一行行为都不变**。
  判据：`test/test_loop_report.js` §N52 六条 —— 两条负向（同实例接着写下一轮 ⇒ 照旧 ok；**到顶 + 多轮** ⇒
  两轮都 `ok:true`、不生成 conflict 文件）+ 并发正撞（`alien=[2]`、盘上仍是对方的 `T2-theirs`、我们那轮
  在另存文件里 `T2-ours`）+ `--status` 端到端（报出并发留证 / 没有则不出现）。
- **N53（`deferred` 行要说清"在等谁"；2026-09-27 从真台账里看出来的）**：`--status` 的表格只有
  `动作=0 验证=无需`，**看不出这些轮为什么什么都没做**。而真台账里**连续 7 轮**都是
  `executed=[{action:"agent.dossier", status:"pending", detail:"未配置 --agent-cmd ⇒ 只产出证据包 …"}]`
  ⇒ 十行长得一模一样，"为什么最近什么都没干"这个**首要运维问题**在页面上没有答案（答案只在台账 JSON 与
  那一轮的 stdout 里）。与 N8（自省结论只在证据包看得到）是同一类：**算出来了，但人看的那一面没有**。
  修法（`scripts/loop.js` 的 `showStatus`）：把最近 10 轮里 `executed[].status ∈ {pending, deferred}` 的动作
  汇总成一行，并**照抄台账记的 `detail`**（不另算原因）+ 解除办法 —— 解除办法取自
  `loop_act.manualCommands()`（**唯一实现**，CLI 不另抄一份）。没有这类动作时**一句都不出现**。
  判据：`test/test_loop_report.js` §N53 两条（端到端：点名动作 + 台账原因 + 解除办法与 `manualCommands()`
  **逐字一致**；负向：动作都跑完的台账不出现这句）。
- **N54（`--budget` 是**墙钟**窗口：等 `--every` 的时间也要算；2026-09-27 顺着 R12 那条"时间闸门"查的）**：
  R12 只治了"`--budget=4O` 被静默回落 ⇒ **关掉**无人值守的时间闸门"；本轮发现闸门本身**数漏了**：
  `runLoop` 的判据是 `out.reduce((s, x) => s + (x.ms || 0), 0) >= o.budgetMs` —— **只累加每轮的用时**，
  而 `--every` 的 `sleepSync(gapMs)` **从不计入** ⇒ `--rounds=5 --every=30 --budget=60` 名义上"1 小时预算"，
  实际能跑好几个小时（每轮用时只要还没到 60s，间隔睡多久都不算）。且睡在判据**之前**：
  第 k 轮结束时剩余 `left < gap` 时，旧实现照样先睡满 gap、再跑一轮 ⇒ 必然超预算。
  修法：① 预算判据改用 `Date.now() - t0`（**墙钟**，含等待）；② 睡之前先问 `gapPlan(leftMs, gapMs)`：
  剩余不够一个间隔 ⇒ **不睡、直接停**并说明原因（`gapPlan` 是这条判据的唯一实现，拉出来就能单测）。
  ⚠ 为什么必须拉成纯函数：多轮要继续必须"真的做成活"（`verified`/`committed`）—— 其余每种 phase
  （`dry`/`noop`/`blocked`/`deferred`/`failed`/`nofchange`/`unsafe`）都会 `stop` ⇒ 端到端夹具要造一个
  "过门 + 提交"的轮次，代价远大于收益；决策函数单测 + 真实一轮的回归就够了。
  判据：`test/test_loop_report.js` §N54（`gapPlan` 四种输入：不够 ⇒ 不睡+停 / 够 ⇒ 睡满 / 没给预算 ⇒ 一直睡 /
  间隔 ≤0 ⇒ 不睡）。实测：真跑 `--once --rounds=3 --every=1 --budget=1` ⇒「停止多轮循环：本轮 noop（收敛）」、exit 0 ✓。
- **N55（数值参数的"无意义取值"也要 exit 2；2026-09-27 顺着 R12 再查一遍）**：R12 治了"非数字/为空"，
  但 `0`/负数**是合法数字**，于是它们静默地做别的事（实测 exit **0**）：
  `--days=0` / `--recent-days=0` 撞上 `loop_observe` 的三处 `o.days || DEFAULT_DAYS` / `o.recentDays || DEFAULT_RECENT`
  ⇒ **静默换回 30 / 7**（同一个病灶换了个入口）；`--budget=0` 让 CLI 的 `if (o.budget)` 为假 ⇒ **悄悄关掉无人值守的时间闸门**
  （与 R12 点名的 `--budget=4O` 后果**一模一样**）；`--rounds=0` 被 `Math.max(1, …)` 吃掉。
  ⚠ 窗口是**真的在起作用**、不是摆设：真数据根上 `--days=1` 的观测行是「资金流缺口 **0** 天」、默认是「**3** 天」
  ⇒ 窗口一歪，检查的读数就跟着歪。修法：`scripts/loop.js` 加 `NUM_MIN = {--rounds:1, --budget:1, --days:1, --recent-days:1, --every:0}`
  并在 `badNumbers()` 里连"低于下界"一起拦（`--every=0` 仍合法：就是不等待）；顺手把报错抬头从
  「取值**不是数字**」改成「取值**不合法**」（对 `--days=0` 说"不是数字"本身是假话），
  `test_loop_regressions.js` §N6 里的同一条正则**原地改**（不占新行）。
  判据：`test/test_loop_report.js` §N55（5 个非法值 ⇒ exit 2 且说明下界；`--every=0` / `--days=7` ⇒ 仍放行）。
- **N56（§2 的守卫表"逐条点名"要真的对得上；2026-09-27 逐行核对时抓到的）**：§2 那张红线表每一行都写着
  "守在哪"，本轮把**每个被点名的符号**都拿去源码里查了一遍（`gitUsable` / `gitLostMidRound` / `restored` /
  `CLEAN_EXCLUDES` / `GATE_LOOSENING_ENV` / `childEnv` / `writesBaseline` / `sideEffectsOf` / `dataHardOk` /
  `revertHint` / `converged` / `nextRound` ⇒ **全都存在** ✓），但 **R1 那一行的理由本身是错的**：
  原文写「`loop_git.js` **只导出** `status/changedSince/commit/revert`」，实测**导出 11 个键**
  （另有 `CLEAN_EXCLUDES`/`CFG`/`unquotePath`/`splitRename`/`parsePorcelain`/`parsePorcelainZ`/`revertHint`）
  —— 拆分与解析器是后来加的，"只导出 4 个"早就漂了，而它正是 R1"绝不 push"的**论据**。
  修法：① R1 那行改成**真实且可检**的理由（能改仓库状态的只有 `commit`/`revert`，其余是常量与纯解析器；
  两条写路径的 argv 由固定白名单拼装）；② 加一条**入口级静态守卫** §N56 —— `loop_git` 源码（**先剥注释**，
  免得命中"绝不用 `-x`"这类说明文字）里不许出现 `push`/`remote`/`fetch`/`-x`/`--force`/`--hard`/`--no-verify`
  字面量，且必须扫到 **≥6 个** `run("git"` 调用点（守卫不许空转；实测 **9 个**）。
  判据：`test/test_loop_report.js` §N56（一条，静态）。
- **N57（L4 深验 `--deep` 此前**零覆盖**；2026-09-27 查"文档承诺的守卫是否存在"时抓到的）**：
  `--help` 写着「`--deep` 改动落到选股链时加跑 `test_picks --fast`」，`loop_verify.verifyDeep()` 也实现得好好的，
  但**四套守卫里没有一条提到它**（`grep -n "verifyDeep|--deep" test/*.js` ⇒ 0 命中）⇒ 一旦有人把
  `ladder` 里那行 `codeParts.push(dp)` 拆掉、或把命中条件改宽/改窄，**没有任何东西会红**：
  选股链改动会在**没跑选股套件**的情况下被提交（而 L4 的本意正是"选股链改动绕不过选股套件"）。
  ⚠ 这条比"缺个用例"更值钱的一点：L4 的结果进了 **`codeParts`** ⇒ 它红了 `codeOk=false` ⇒ 编排层
  **不回滚也不提交**（R3b 的分档）；这条链此前同样没被钉住。
  判据：`test/test_loop_report.js` §N57 四条（都用**注入的假 run**，零真实开销）：
  ① `--deep` 没开 ⇒ `applicable:false`、"跳过"、**假 run 一次都没被调用**；
  ② 开了但只碰 `public/js/x.js` ⇒ 不跑并点名碰过的文件；
  ③ 开了且碰 `src/core/picks_core.js` ⇒ **恰好一次** `test_picks.js --fast`、`applicable:true`；
  ④ 双向：同一份阶梯里只有 `test_picks` 返回 1 ⇒ `codeOk=false` 且失败项名为 `L4 test_picks --fast`；
  返回 0 ⇒ `codeOk=true`（红的只有它时才拦）。
  ⚠ **一条死路（记下来免得下次再走）**：本轮先试过"把 §2 表里每一句引号断言拿去测试里做子串匹配，找不到就算缺守卫"
  —— **判据本身是错的**：文档是**复述**，测试是**自己的措辞**（实测把"alerts 默认不执行，要 --allow-push"
  报成"找不到"，而那条断言就在 `test_loop_safety.js` 里）。查"符号是否存在"可行（N56），
  查"复述句子是否存在"不可行。
- **N58（`--status` 要回答「我到底要不要动手」；2026-09-27 从运维视角补的）**：`--status` 这一页此前列了六类
  事实（`failed` / 回滚留证 / 并发留证 / 一直没跑 / 连续未消 / 台账没写成），但**第一问题没有答案** ——
  运维得自己在脑子里把这六种信号合成一次。现在多一行"要不要人看"：
  `⚠ **需要人工确认 N 项**：…（最近一轮：第 30 轮，0.3 小时前。⚠ 这只说**台账**，数据面请另跑 --dry 看诊断）`。
  实现要点（`loop_ledger.attentionItems(led, {conflictCount, repeats})`，**纯函数**，CLI 只负责印）：
  ① **只搬运已记录的事实**，不新增判定；`repeats` 仍走 `loop_diag.repeats()`（唯一实现）、
    `conflictCount` 由 CLI 读盘后传入（模块不碰 fs 之外的东西）；
  ② ⚠ **相位/写失败只数最近 10 轮**（与下表同窗口）——实测真台账 30 轮：**最近 10 轮全是 `noop`/`deferred`，
    而全台账有 10 轮 `failed`** ⇒ 不设窗口时这一行会报「10 轮 failed」并**永远在报警**（人就学会忽略它，
    比没有更糟）；设窗口后正确地不再提它；
  ③ 末尾照实报"最近一轮到现在多久"（**只报时长，不替人判定定时器有没有跑**），并**限定这句话只覆盖台账**
    （数据面明确指向 `--dry` 的诊断）—— 免得把"台账没事"读成"一切正常"。
  判据：`test/test_loop_report.js` §N58 三条（纯函数：最近窗口内的 failed/等待/冲突/连续未消各自成条、
  **窗口外的一条都不报**；外加一条静态锁"CLI 真的调了 `attentionItems`"）。
  ⚠ 这一轮踩到两个**回归**（都被我自己当场抓住并修掉，值得记）：
  ① 我用"按行号删重复声明"的手术收拾 `showStatus`，删掉了 `bot`/`waits` 两个仍被**明细块**使用的变量
     ⇒ `--status` **退出码 3**（`ReferenceError: bot is not defined`）。
     **判据不是 `node --check`**（语法合法！）而是**真跑一次看退出码** —— 这正是"退出码是唯一真相"那条纪律。
  ② 新加的"小结行"里也含「第 N 轮」⇒ N24 的 `line(n)` 助手（只按 `第 N 轮` 过滤）把**小结行**当成了轮次行 ⇒
     三条断言假红。修法是**把助手锚在表格行**（`^\s+第\s+N 轮`）——断言该看"那一行是表格行"，不是"哪行先出现"。
  ③ 另有一条 N52 的负向断言用 `/并发留证/` 扫全文，被小结行的空态文案"无并发留证"命中 ⇒ 把空态文案收敛成
     "无留证"（明细块仍精确点名两种留证）。
- **N59（`--status` 的**退化路径**要真跑一次才算数；2026-09-27 收 N58 的尾）**：N58 把小结块插在了
  `if (!led.rounds.length) return` **之前**，而小结要读 `rounds[length-1].at` ⇒
  **`--status --dir=<空目录/不存在的目录>` 直接 `TypeError: Cannot read properties of undefined (reading 'at')` ⇒ 退出码 3**。
  ⚠ 最刺眼的一点：**这一轮上线时 `npm run check` 20 条命令全绿**（`node --check` 也绿）——
  因为四套守卫**没有一条**覆盖"空台账上的 `--status`"；抓住它靠的是**手跑一次看退出码**。
  修法：小结块挪到"空台账就返回"**之后**；判据挂进 §N58 那条静态锁（报告套件已贴死 800 行，
  扩一条既有断言的**条件**不占新行）：**空数据根与不存在的数据根都必须 exit 0**。
  （本轮同一处还犯了个小错：挪动时把小结的 `console.log` 自己删掉了 ⇒ 真台账上"需要人工确认"那行整个消失；
  同样只有**真跑**才看得见 —— 这是同一条纪律在两个不同层次上的第二次实证。）
- **N61（把被两条棘轮夹死的 `test_loop_report.js` 拆出"CLI 面"；2026-09-27 顺手抓到两个缺陷）**：
  `test_loop_report.js` 已经是 **800/800 行**（"新文件"硬上限），而**断言站点数只许增不许减**（`constraints` 的棘轮）
  ⇒ **既不能长大、也不能拆出去**（拆出去=它的站点数下降），§N59/§N60 两条新判据只能"寄"在旧断言的条件里。
  **出路不是改基线**（那要人点头），而是**新开一个套件**：`constraints.js:456-458` 的 `miss()` 只报
  "**基线里有、现在没了**"（即只拦移除），**新增**命令/文件/站点是允许的 ⇒
  `test/test_loop_cli.js`（**新文件**，上限 800、零站点基线）专门装"CLI 对外契约"这一类判据：
  退化输入不许 exit 3 · JSON 面必须能直接 `JSON.parse`（不许夹在横幅里）· `--status --json` 必需键齐全 ·
  两个视图同源（`needsHuman ↔ attention`、`--list-actions` 人看表与 JSON 的动作集合一致）·
  `--quiet` 的边界 · 老台账不许印 `undefined`/`NaN`。
  登记面四处：`package.json`（`check` / `test:all` / `test:loop`）、`deploy/ci.sh`、`test_loop_safety.js` §N35 的套件清单
  （**原地**从四套改成五套 + 新套件的站点下限 11）。
  **⚠ 新套件第一次跑就抓到两个真缺陷**（都不是测试写错）：
  ① `--status` 对**没有 `phase`** 的轮次印字面量 `undefined`（实测 `第 1 轮  —  undefined  issues=0 …`）⇒ 改成 `r.phase || "—"`；
  ② `--quiet` 的文档写着"不打印进度输出（**只留退出码**，给 cron / 测试用）"，但旧实现只压了 `log()`（轮内进度），
     **横幅与汇总仍走 `console.log`** ⇒ 实测 `--once --dry --quiet` 仍吐 **333 字符** ✗ ⇒
     这两块也交给 `say()`（`--quiet`/`--json` 下一条都不印；**报错照印** —— 参数错/内部错必须说清为什么退出非 0）。
  判据：`node test/test_loop_cli.js` ⇒ **11 项全通过**（真 spawn）；`npm run check` ⇒ **exit 0**（21 条命令、
  16 个套件、CI 一致性 ✓）。
- **N94（"两个视图不许各说各话"只钉了一句 `needsHuman ↔ attention`：连续未消的**明细**只有人看得到；2026-09-28）**：
  N93 把"载荷 ↔ 聚合面"钉住了，但**两个视图之间**一直只有一条粗判据（`test_loop_cli.js` §4 的
  `needsHuman === (attention.length > 0)`）。这一轮按"人看面说了什么、机器面能不能读到**同一件事**"逐项对拍
  （16 个事实：轮数 / 首轮 / 形状不对 / 并发留证 / 停着轮数 / 读不出的侧文件 / 无留证回滚 / 待办动作数 /
  证据包核对与缺失 / 回滚留证可用与不可用 / 台账与证据包写失败 / 连续未消 …），**抓到一处真缺口**：
  人看那一面（`showStatus`，★ N8 加的）逐项列着
  「`flow.carried` —— 连续 30 轮 / `flow.missing-old` —— 连续 30 轮 / `flow.missing-recent` —— 连续 30 轮 /
  `health.unobserved` —— 连续 10 轮」，而 `--status --json` **连 `flow.carried` 这个字符串都不出现**
  （实测：机器面 30 个顶层键，无 `repeats`；`attention` 只有一句不点名的「4 项**连续 ≥3 轮未消**」）。
  后果很具体：**只读 JSON 的 agent 知道"有条数"却不知道是哪个 issue 在反复报警** ⇒ 无法回答那句警告的全部用意
  ——「该不该重打同一轮」。
  修法（不碰任何基线）：`statusJson()` 透出 `repeats: [{id, rounds}]`（**同一份** `loop_diag.repeats()`，
  不另算一份"连续几轮"），`note` 把它归进**最近 10 轮**那一组并点明它的用途。
  ⚠ 一处**口径差是有意的、不按字面比**：人看面列的是**逐项明细**（函数返回 4 项），而 `attention` 那句里的
  「N 项」数是**触发该项的聚合条条数**（此处 1 条）—— 两边都不是错的，所以判据比的是"**明细逐项相同**"，
  不是那句汇总里的数字（探针一开始按字面比，把这条口径差当成了第二处缺口，是**判据写错**）。
  常驻化：`test/test_loop_cleanup.js` §5（3 项）—— ① 真台账上人看面逐项与 `repeats[]` **逐项相同**；
  ② 每个条目的 `rounds` **真能在台账里数出来**（从末轮往回数同一 id 的连续次数，且 ≥3）——
     防"把条数抄成项数 / 把 id 抄错"这类只有真查才看得出的漂移；③ 机器面既能读条数（`attention` 汇总）
     又能读 id（`repeats[]`）。实测真台账：两面都是
     `flow.carried@30 / flow.missing-old@30 / flow.missing-recent@30 / health.unobserved@10`，逐项一致。
  ⚠ 顺带把"必需的键"清单补上 `repeats`、`note` 逐键核的标准从 29 → **30**（`keys26.length >= 26`）。
  判据：`node test/test_loop_cleanup.js` ⇒ **21 项全通过**（15 → 18，N95 再加 3 条 → 21）；`node test/test_loop_cli.js` ⇒ **79 项全通过**；`npm run check` ⇒ exit 0。
- **N95（轮内诊断的**可读结论**（`title`）没进机器面：整份 `--once --dry --json` 里连判读依据都不出现；2026-09-28）**：
  顺着 N94 的"两面逐项对拍"往 `--once --dry` 这一对视图上走，先看人看面说了什么：
  「`[info] flow.carried` —— 最新存档日 20260927 有 100% 行是**搬移口径**（**非交易日快照 ⇒ 正常，不是数据问题**）」
  —— 这一句是**判读依据**（它告诉读者这条不用修）。再看机器面：`rounds[0].issueDetail[]` 的键只有
  `id,focus,level,baseLevel,escalated,repeated,actions,actionIds` —— **没有 `title`**；实测把整份 JSON
  当字符串搜一遍，「搬移口径」「停牌」「非交易日快照」**一个字都不出现**。
  后果与 §N8 同类、方向相反：N8 是"算出来了只有证据包看得到"，这一条是"**人看得到、机器看不到**" ——
  只读 JSON 的 agent 知道 `flow.carried` **这个名字**，却不知道这条规则自己写着「正常，不是数据问题」
  ⇒ 会去修一个不是问题的问题（而"不重复实现已有判定"正是本方案的第一条纪律）。
  修法（不碰任何基线）：`issueDetailOf()` 透出 `title`（`diagnose()` 里**已渲染成字符串**的同一份结论，
  原样搬运、不另写措辞）；§七 的"一轮记录字段"契约补上嵌套形状那一行。
  常驻化：`test/test_loop_cleanup.js` §6（3 项）—— ① 真跑 `--once --dry --json`，每条 `issueDetail` 都有
  **非空 `title`** 且**逐字出现在同一次人看输出里**（两面同一份口径）；② 用**合成观测**逼出 `flow.carried`
  的**非交易日**分支，验 `title` 里真有「非交易日」（临时数据根没有历史存档 ⇒ 真跑逼不出来；
  ⚠ 夹具要显式给 `flowLatest.nonTrade = true`，否则命中的是另一分支「mainFlow 来自更早的日期」——
  这里第一次写成了宽松断言（"没命中就算过"），靠"判据不许空转"改回真判据）；③ 对照：各条 `title`
  互不相同且 ≥6 字（防"塞个 id 冒充 title"）。
  判据：`node test/test_loop_cleanup.js` ⇒ **28 项全通过**（18 → 21，N96 加 4 条 → 25，N97 加 3 条 → 28）；`node test/test_loop_cli.js` ⇒ **77 项全通过**；
  `npm run check` ⇒ exit 0（`test_loop_docs.js` §6 的字段契约不受影响 —— 它核的是**顶层**轮字段）。
- **N206（`test_loop_ledger_facts.js` 的 `★ N100 真数据不假报` 守卫里**混了两个数据根** ⇒ 数据根被重定向时整套件崩；2026-09-29）**：
  台账读 `path.join(ROOT,"data","loop_log.json")`（写死仓库根、不跟 `DSH_DATA_DIR`），日历却读 `TD.dates()` 的**默认根**
  （`trading_days` 的 `data_root.DATA`，**跟着** `DSH_DATA_DIR` 走）⇒ `test_data_state_counts` 那种口径下"台账在、日历不在"
  ⇒ `real` 为 `null` 而代码**先索引后判空** ⇒ TypeError（本机 76 项/exit 0，未生成与部署口径都 exit 1、一项没跑）。
  `src/shared/trading_days.js` 的注释本写着"必须与调用方读存档用同一个根"，此前无用例盯它。
  修法：两处都读同一个根表达式 + 把"日历取不到"按 N191 登记判不了（守卫放在**索引之前**）⇒ 三态 **76 项 / exit 0**。
  常驻守卫落在 `test_data_state_counts.js`（该文件已贴死 800 行硬上限）：静态扫目标文件源码，要求"不带根参数的 `dates()` 0 处、
  带根 `dates()` ≥2、带根 `load()` ≥2"；负向对照两条（喂崩过的写法必须命中 + 把真源码那行改回去当场红，实测 exit 1）。
  ⚠ 判据里不许出现字符串字面量（剥字符串会把 `path.join(ROOT, "data")` 变成 `path.join(ROOT, "")` ⇒ 第一版就是这么假红的）。
  ⚠ 本轮还自己踩了一次：为做负向对照用 PowerShell `Get-Content|Set-Content` 改了**中文文件**（AGENTS.md §3 禁止）⇒
  PS 5.1 加上了 BOM + CRLF；已用 Node 按 utf8 修回（前 3 字节与 HEAD 一致、LF、无 U+FFFD），**以后只走 `edit`/`write` 工具**。
- **N208（`skipCheck` 静态闸门：调用站点**只许减**；2026-09-29）**：
  `skipCheck` 是「项数静默浮动」的唯一机制（N177/N190/N196/N205/N207 那一族全是它或它的变体）⇒ 数据/钟点一变就少跑几条、
  运行期棘轮把"少跑"读成"断言被掏空" ⇒ **环路 R3 会回滚真代码**。实测清点（剥注释、排定义行）全仓只剩 **8 处 / 3 个文件**，
  全是环境类：`test_cyq.js` 5（Chrome/登录/调试端口/浏览器端找不到样本/未渲染出行）· `test_dashboard.js` 2（首次写入无 `.bak` /
  服务端 ETag 304）· `test_ai.js` 1（HTTP 段没取到 Cookie）。判据：每个文件不许超过清单里的数，新增要登记理由。
  负向对照两条：① 假源码（定义+注释+一处调用）只许数出 1；② 往真文件 `test_futures.js` 加一行死 `skipCheck(...)` ⇒ 当场红、删掉即绿。
  ⚠ 必须**同时剥注释与字符串字面量**（本文件的负向对照示例就是含 `skipCheck(` 的源码文本；只剥注释会数到自己，实测第一版报"本文件 4 处"）。
  同批把动态三态网撒宽 +6 个便宜套件（单次都 ≤0.5s）；有意不加 `test_auth`（7.09s）与 `test_loop_ledger_facts`（26.5s，已在静态根守卫里）。
- **N211（「门禁探针全绿」是**读数不诚实** —— 它只跑了 lint；2026-09-29）**：
  R1 的"门禁探针"= `scripts/lint.js --quiet`（**只有它**，见 `loop_core.js` 顶部），而 `npm run check`（**31 条命令 / 实测 354s**）
  只在做代码动作时由 L3 跑。可是**给人看的那一行**写着「`repo.clean` —— 门禁探针全绿、工作区干净」、证据包写「- 门禁探针：全绿」⇒
  读它的人（运维 agent / 人）会以为整门都绿；只要有一个套件红、`lint` 照样绿 ⇒ 那是**每轮 dry 都印的假保证**。
  修法：三处一起改成点名 **lint** 并写明**不是全门**（`loop_diag` 标题+证据 · `loop_brief` 证据包含 · 本文件 §三 表第 15 行），
  `test_loop_regressions.js` 里引用该标题的散文同步改对。⚠ 两个热点文件的行数棘轮（`loop_diag` 383 / `loop_core` 450）把注释压到 1 行 ⇒
  详细理由落在本节与 §三。
  判据：`test_loop_docs.js` 新增 `cleanWording()` 三处一致判据 + **负向对照**（把旧写法「门禁探针全绿」喂进同一个判据必须报错）⇒ 18 → **20 项全通过**；
  `lint` 通过（两个文件都在容差内）；`test_loop_regressions.js` **89 项全通过**。
- **N293（研发面入口闸门**收口完成**：24 个一次接上，"假闸门"由真 spawn 拦下；2026-09-30）**：
  ① 起点：N292 接掉 3 个"默认就真干活"的入口后，`tools/` + `tools/dev/` + `scripts/` 那 36 个读 argv 的入口里还剩 24 个没闸门 ⇒ 本轮全接上，**这一面 36/36**，`TODO292` 账本清空（机制留着）。
  ② 插法：闸门插在**首个语句之前**（跳过 shebang / 头注释 / `"use strict";`）⇒ `--help` **连 require 都不做**：48 次 spawn 共 **5.6 s**（每次 ≈115 ms），零写盘/零上游/零浏览器。
  ⚠ 三个 `tools/dev/_*.js` 的 `"use strict";` 本就在 10~25 行之后（**没进严格模式**）⇒ 插在首语句前不改变语义（`node --check` 24/24）；
  `KNOWN` 除字面量外还**手工补了动态构造的两个**：`data_snapshot.js` 的 `--dir/--out/--diff`、`picks_split_plan.js` 的 `--top/--file`（`opt("x")` 形式正则抓不到）。
  ③ 判据：`test_dashboard.js` **533 项全通过**（★N293 印「研发入口 36 · 有闸门 36 / 待办 0 · 未登记的 []」）；★N293 真 spawn ×48 ⇒ 24 个入口 `--help` 全退 0 且带用法、未知标志全退 2。
  ④ 负向对照两向：① 拆掉 `scripts/cleanup.js` 的闸门 ⇒ **三条 N293 全红**（有闸门 35、未登记的 `["scripts/cleanup.js"]`，530 通过 / 3 失败）；
  ② **假闸门**（删掉 `check_requires.js` 的 `apply()` 调用、留着 `KNOWN`）⇒ **静态那条照旧绿、spawn 那条红**（0/0）⇒ 1 失败 / 532 通过 ——
  这是"静态判据只认源码里有 `KNOWN`、挡不住从不调用 `apply()`"的实测证明，也是这层 spawn 存在的理由。
  ⑤ 顺带：requires 实测 228 文件 / **475 处**（本轮 +24）踩过 claim 带宽 ⇒ 按纪律刷新 `AGENTS.md` 的数字（448 → 475），**未动**基线。
  ⑥ ⚠ 接上后暴露的集成面：`cleanup.js` 被 **3 个套件复制进临时树**跑（regressions N17 / ledger_view N48 / archive_park 停车区档），
  而闸门的 `require("../src/shared/cli_flags.js")` **不可吞**（吞掉 = 闸门静默失效）⇒ 临时树缺这只就 `MODULE_NOT_FOUND`，首跑 `npm run check` **红 3 项**。
  修法是**给夹具补模块**（不动闸门）：regressions 与 ledger_view 各自在**原行内**补 `mkdirSync + copyFileSync`（行数不变，仍在 799 / 800 上限内）；archive_park 的 `copyTool` 早在 N246 就会跟跨目录 require ⇒ 不用改。
  **留给后来者的规矩：凡是把脚本复制到别处跑的夹具，都得把 `src/shared/cli_flags.js` 一起带上。**
- **N296（**真跑一轮**当场暴露两条：「明日作战单落后」是**假落后**、环路给它的动作**永远清不掉**；2026-09-30）**：
  ① 本轮按 N295 的补救命令真跑了第 50 轮（`--once --auto-commit --health-session=auto`）⇒ 退出码 **1**、`phase=failed`
  （`executed=[data.chain-step:ok, agent.dossier:pending×2]`；L1：`✗ issue 消失：health.warn` + **`✗ 产物前进：picks —— 该步自报 skipped（守卫命中）⇒ 连续重跑同一个被守卫挡住的动作是无效循环`**）
  —— **L1 是对的**（拒绝把"什么都没改变"记成成功），错的是喂给它的动作。
  ② `snapshot_health` 那条**没有时间窗**：`night.date < bars.last ⇒ warn`；而作战单由**服务端当天 22:00 后**生成
  （`server.js` 的 `startNightPlan` + `night_core` 的 `mins < 22*60` 守卫）⇒ "收盘后 ~ 22:00"那份计划本来就是上一交易日出、给次日用的 ⇒ **假落后**
  （现场：night 数据日 09-28 / bars.last 09-30）。修法：加"22:00 之后才判"的窗口（与生成侧同一口径；缺钟退回本机钟 —— 浏览器那两处 `assess(h)` 不传 now）。
  ③ `loop_diag_actions.healthActions` 把 `/明日作战单落后/` 映射成 `data.chain-step[picks]`（why："作战单由 picks 一步产出"）—— **错**：
  `close_chain.STEPS` 13 步里**没有 night**，作战单由 `night_core.js` 单独产出 ⇒ 动作每轮 SKIPPED、issue 照旧、L1 判 failed、退出码 1，**下一轮再来一遍**。
  修法：删掉该映射（不发动作），改由 `nightPlanNote()`（`loop_diag_conds.js`）在证据里说清"不是收盘链的活：服务端 22:00 后生成（`NIGHT_OFF=1` 可关）；22:00 后仍落后 ⇒ 人工 `node src/core/night_core.js`"。
  ④ 判据：`test_dashboard.js` **535 项**（22:00 后 ⇒ warn / 收盘后~22:00 ⇒ **不许报** / 同拍负向；★N296 映射与证据静态锁）· `test_loop.js` 59 · `test_snapshot_backoff.js` 43 · `test_sectors_verify.js` 60；
  `snapshot_health.js` 207 = 基线+容差（差一点超顶）；`npm run check` 退出码 0。
  ⑤ 还剩：服务重启（重启后服务 22:00 会自己重生成作战单、现场自愈）；**环路仍无定时器**（本轮是人工补跑，台账已有第 50 轮）。
- **N295（`--status` 里那条「该跑的那天没跑」从没进过诊断 —— 环路自己的节拍缺口要自己说；2026-09-30）**：
  ① 实测三处缺口：`loop_ledger.staleTradingItem()` **只有一个消费方** `attentionItems()`（只喂 `--status`：`scripts/loop.js` 两处调用都在 `showStatus` 里）；
  本轮 `--dry` 的 **7 条诊断里一个字都没提**它（规则表里搜不到 `ledger`/`该跑的那天`/`定时器`）；最新证据包 `round-49.md` 里同样搜不到 ⇒ 隔天读证据包的人看到"一切照旧"。
  而 09-30 是交易日、15:40 窗口早过、台账最近一轮是本地 02:01 ⇒ **真缺口**。
  ② 修法：新增规则 `ledger.stale-trading`（`robust` / `warn` / **无动作**），判据**复用唯一实现** `loop_ledger.staleTradingItem()`（与 `--status` 同一份，不重算）；
  日历（唯一历法实现 `trading_days`）由 `scripts/loop.js` 读 → `loop_core` 放进 `dctx`，台账 `at` 来自 `dctx.ledger`，时钟取 `obs.now`（**可注入**）；判不了（日历缺/边界缺/`at` 坏/空台账）一律**不报**；
  证据里给补救命令并注明"**本轮正常完成即消除**"。
  ③ 判据：真数据 `--dry` 诊断 **7 → 9 条**（多出这条 warn + 当时脏树的 `git.dirty`）；`test_loop.js` **59 项全通过**（夹具表 18 → 19、两处条数断言同步、★N295 负向三条：刚跑过/空台账/日历 `null` 都不报）；
  `test_loop_report.js` **111 项**（三变体命中 **19/19**）；`test_loop_docs.js` **31 项**（规则表补第 18 行 + claim 改「表里就是这 **19** 条」）。
  ④ 行数纪律：`test_loop.js` 266（= 基线+容差，净 0：新用例与负向断言折进已有行）· `test_loop_report.js` 800（净 0）· `loop_core.js` 450（净 0）· `loop_diag_rules.js` 298 → 322；**未动任何门禁基线**。
  ⑤ 还剩：**环路没有定时器** —— 今天 15:40 的窗口确实没人跑（新规则会每轮点名，直到有人/定时器补上；补一轮是人工/环境决定）。
- **N294（一条**挂钟依赖**的断言让整门在每天 16:40 之后必红 —— 第三次同族；2026-09-30）**：
  ① 症状：`test_loop_ledger_facts.js` 的 ★N100「真数据上不许假报」写死 `staleTradingItem(...) === null`。同一份代码、同一份数据，
  `npm run check` **16:35 过门、16:55 变红** —— 只因真钟走过 **16:40**：`staleTradingItem` 的规则是"最近一轮之后有**完整走过**的交易日（那天 16:40 后）却没跑 ⇒ 报"，
  而真台账最近一轮是本地 09-30 **02:01**（09-30 是交易日）⇒ 16:40 之后这条**真的**该报 ⇒ 断言假。危害不是"一条写错"：**每个交易日傍晚全门必红**，环路 R3 会据此**回滚真代码**（N269 → N14 → 这里，第三次）。
  ② 修法（净 0 行，文件仍 800 硬上限）：改用**注入时钟**判"该报就报" —— 边界必须 = `max(日历末日, gen)`；取**边界日 23:59** 那一刻 ⇒ 日历里凡 > 本轮那天 的交易日都已走完 ⇒ **有则必报、没有则必不报**；
  真钟那一路只判**形态**（真报了的话句子里必须带「交易日」与「定时器 `Mon..Fri 15:40`」）。
  ③ 判据：`test_loop_ledger_facts.js` **76 项全通过**（修前 `✗ 失败 1 项`，detail 印「真日历末日=2026-09-30 / gen=2026-09-30T…」）；
  负向对照：把 `staleTradingItem` 改成恒 `return null`（`src/core/loop_ledger.js` 一行、`git checkout --` 还原）⇒ ★N100 三条里两条合成 + 这条真数据全红 ⇒ 新判据不空转。
  ⚠ `git diff HEAD -- src/` 为空 ⇒ 与本轮改动无关（本轮只动 `scripts/`、`tools/`、`test/`、`docs/`、`AGENTS.md`）；**结论：凡是"真数据 + 真钟"下的断言，必须把钟注进去再判**。
- **N292（研发面（`tools/` + `scripts/`）的入口闸门：三个「`--help` 就会真干活」的先接上，其余 **点名入账**；2026-09-30）**：
  ① 起点是上一轮自己点名的"还剩"：`tools/` + `tools/dev/` + `scripts/` 共 55 个 .js 里，**读 argv 的入口 36 个**、其中 27 个没闸门（判据：剥注释后含 `process.argv.slice(2)` = 入口）。
  逐个体检后按"**默认路径会不会真动手**"分档，本轮收口三个：`scripts/push_news.js`（**全仓唯一会真推到生产**的研发入口 —— 默认就是"推"、要 `--dry` 才只看，
  会登录 `lifanjie.cn` 并 `POST /api/ai/news`）· `scripts/repo_inventory.js`（默认**整个重写**受版本控制的 `docs/仓库清单.md`，只有 `--stdout` 不写）·
  `tools/dev/_lead_timing.js`（跑完**无条件**写研究件、全程数分钟）。
  ② 修法：三个入口接共享闸门（`--help` 退 0 / 未知标志退 2，都在干活之前）；其余 24 个逐个登记进 `test_dashboard.js` 的 `TODO292` 账本。
  ③ 判据：`test_dashboard.js` **532 项全通过**（★N292 印「研发入口 36 · 有闸门 12 · 未接且已登记 24 / 账本 24 · 未登记的 `[]`」）；
  ★N292 负向（合成源码：读 argv 没闸门 ⇒ 未接 / 只在注释里 ⇒ 不算入口 / `cli_flags`·`KNOWN` ⇒ 已接 / 真账本条目确实被判未接）；
  **负向对照（真文件）**：塞一个只有 `process.argv.slice(2)` 的 `tools/_n292_probe.js` ⇒ **只有这一条红**（531 通过 / 1 失败、未登记的 `["tools/_n292_probe.js"]`），删掉即恢复；
  **负向对照（行为）**：HEAD 的 `repo_inventory.js --help` **真改写了** `docs/仓库清单.md`（已 `git checkout --` 还原）、HEAD 的 `push_news.js --help` 走的是**推送路径**
  （凭证隔离下报「缺少密码」exit 1 ⇒ 它已去读凭证），修好后只印用法。
  ⚠ `push_news` 的真负向对照（带真凭证跑 HEAD）**故意不做**：那会真登录生产并写消息面。
  ④ 还剩：`TODO292` 里那 24 个还没接 —— 其中 5 个是"**显式 `--apply` 才动手**"，风险方向相反（拼错标志 ⇒ 静默退化成 dry-run，"以为干了、其实没干"），是下一批。
- **N291（CLI 入口判定漏掉一整批「没有 `require.main` 守卫」的脚本 ⇒ `snapshot.js --help` 真跑了一次 929 只的上游抓取；2026-09-30）**：
  ① 事故（本机实测 16:12）：我想看用法、敲了 `node src/server/snapshot.js --help` —— 它**静默忽略**这个参数、**真跑了一次上游抓取**
  （日志：`[snapshot] ⚠ 没加 --keep …` → `[snapshot] 共 929 只，开始抓取（东财 ulist）…`，被 `Select-Object` 提前掐断才没写盘）。
  根因：`cli_flags.js` 的闸门在 N246/N247/N248 三轮里已接上 32 个入口，而 `test_loop_cli.js` §44 的**入口判定只认 `require.main === module`** ⇒
  直接调 `main()`／直接往下跑的脚本**从来不算入口**：`snapshot.js`、`character_fetch.js`（真抓上游）、`ai_export.js`（`--help` 掉进默认分支**真写 `ai_bundle.json`**）、
  `leftside_watch.js`（照样把清单算一遍）⇒ 那句「全仓每个 CLI 入口都有闸门（未接 = 0）」是**假覆盖**。
  ② 修法：四个入口都接共享闸门（`--help` 退 0 / 未知标志退 2，都在干活之前；`character_fetch` 按 fetch 层规矩放进 `require.main` 块内）；
  §44 的判据**按面分档**——`src/**` 只要读 `process.argv.slice(2)` 就算入口，`tools/`、`scripts/`（不进部署包）仍按 `require.main` 判；
  `picks_cli.js` 进 `TODO247` 账本（它不是独立入口：argv 在 `main(PC)` 里读，而 `picks_core` 的白名单闸门在调用它**之前**已过一遍 ⇒ 再放一个闸门 = 两份白名单会漂）。
  ③ 判据：`test_loop_cli.js` **77 项全通过**（入口 **30 → 35**、fetch **13 → 14**、有闸门 34 / 待办 1、未登记且无闸门 `[]`）；
  `test_dashboard.js` 新增 ★N291（真 spawn + `DSH_DATA_DIR` 指向**空**临时目录）⇒ **530 项全通过**（四入口 `--help` 退码 `0,0,0,0` 且空根里一个文件都没落）。
  ④ 负向对照两向：入口探测喂 `git show HEAD:<file>` ⇒ HEAD **5 个**「读 argv 没闸门」、现在 **1 个**（账本那条）；
  行为面上 HEAD 的 `ai_export.js --help` **写出 719 KB**（`[ai] → …（719 KB，1s）`），修好后同一个命令只印用法、不写文件。
  ⚠ 行数贴顶：`snapshot.js` 92 = 基线 87+5、`leftside_watch.js` 118 = 113+5（下一个想加注释的人要先拆）。
  ⑤ 同轮订正 **40 处**把 09-30 写成 `2026-10-01` 的日期（docs 28 + 注释 12；判据 `git log --date=short` 全是 09-30、`chain_last_run` 也是 09-30；`data/` 里的 2 处是市场数据日期、不动）。
- **N290（`snapshot_fail.txt` 的契约是「最近一轮未取到的标的」，而写入方只在"有失败"时才写它 ⇒ 健康面长期挂着一条**并不存在的失败**；2026-09-30）**：
  ① 实测：15:45 那轮完整快照（**929/929、0 失败**）之后，`data/snapshot_fail.txt` 仍是 15:04 那轮的 **6502 字节 / 929 行**；
  读方 `snapshot_health` ④ 只看 `failList.count > 0`（**没有**时间戳比较）⇒ 照报「最近一轮有 929 只未取到（snapshot_fail.txt）」。
  同一个健康面里 `market_snapshot_error.json`（③）**有** `ts` 比较 ⇒ 被如实降成「历史上出现过抓取全失败（2026-09-30 07:04），当前快照已恢复」—— 两条的差别正是本轮的修点。
  ② 修法：`snapshot_core.saveResult()` 成功分支**无条件重写**失败清单（`(failed || []).join("\n")`，0 失败 ⇒ 0 字节）；零成功那条保护分支不变（那一次**确实**失败了）。
  文件仍是 **589 行 = 584+5**（贴顶 ⇒ 注释写成行内，一行没加）。
  ③ 判据三层：写入方 `test_dashboard.js` ★N290（真 `saveResult` + 临时根：有失败逐行写出 / `failed:[]` ⇒ **0 字节** / 零成功仍写）+ **负向对照**（换回 HEAD ⇒ **只此一条红**：0 失败仍是上一轮的 13 字节，528 通过 / 1 失败）；
  读方合成健康面（同一份 `h`，`failList.count` 929 → 0 ⇒ 条目 **3 → 2**、那句话消失）；真数据面 `node src/server/snapshot.js --keep`（16:12，腾讯降级补回 929 只）⇒ 文件 **6502B/929 行 → 0B**，收尾 `--dry` 的健康面 7 项里不再有那条 phantom warn。
- **N289（`snapshot.js` 的 `--keep` 是个**静默的岔路口**：不加就只写 `market_latest.json`、不写当天存档；2026-09-30）**：
  ① 实测（上一轮补数据时我自己踩的）：`node src/server/snapshot.js`（**没 `--keep`**）⇒ 929/929 抓到、`market_latest.json` 更新，
  但 `data/history/20260930.json` **没动**（还是 13:44 的盘中截面）—— 而收盘链的 `history`/`bars`/`picks` 读**存档** ⇒ 链会拿旧截面算。
  `saveResult(..., keep)` 的 `keep` 只有服务端写成 `true`（`snapshot_core` 的 `cfg.keep !== false`），CLI 默认 `false` 且**不说一个字**。
  顺带一处文档漂移：`deploy.md` 附录 B 写存档名是 `history/YYYYMMDD_HHmm.json`，实测 `data/history/` **22 份全是 `YYYYMMDD.json`、`_HHmm` 0 份**。
  ② 修法：`snapshot.js` 在 `!keep` 时印一句提醒（点名 `--keep` 与"不写当天存档"）+ `deploy.md` 附录 B 改存档名并写明"必须 `--keep`"（附 22/0 实测）。
  ③ 判据：`test_snapshot_backoff.js` 42 → **43 项**（静态锁：提醒在 + 点名 `--keep` + `keep` 真传进 `saveResult`；**不真跑 CLI**：那会打上游）。
  ⚠ 该套件因此到 **154 = 基线 149 + 容差 5**（贴顶，与 `test_loop_calendar`/`test_loop_report` 同病）。
  ④ 同轮第二件（判据用错口径）：全门红在 `test_loop_calendar.js` 的 `★ N14（真数据）` —— 它拿 `price` 逐只比**绝对价**，
  而 `intraday_repair.js` 抬头就写着「`daily_bars` 是**前复权**价、除权后绝对价整体平移 ⇒ 比 `chg` 不比绝对价」；
  今天 15:46 的 `bars` 重建把 0924 重新复权 ⇒ 19/928（2.0%）假红，而模块自己的 `IR.sampleMismatch` 说 `rate=0.0%`（阈值 20%）、姊妹 Chk 照旧绿。
  ⇒ 改用唯一实现 `IR.sampleMismatch` + `IR.BAD_RATE` 判（绝对价吻合数只当信息印）；`test_loop_calendar.js` **80 项全通过**且仍是 800 行。
- **N288（冷却时刻**照 UTC 印**：环路证据写 `05:39Z`、服务日志写 `15:44` —— 同一件事两个写法，人得自己加 8 小时；2026-09-30）**：
  ① 实测：`health.error` 证据里是 `（冷却至 2026-09-30T05:39:32.589Z）`（UTC），而 N286 那条注记恰恰要求"看冷却结束时间" ⇒
  人要自己换算（本机 +08:00），同一时刻服务日志抬头却是本地钟。② 修法：`snapBlockedNote()` 命中时解析那句里的 ISO、
  用 `tz.isoLocal` 换成本地带偏移 + 「还剩约 N 分钟」/「已到点 ⇒ 下一轮应当已恢复」；**解析不到就说判不了、绝不编时间**；
  时钟取 `obs.now`（判据可注入、不依赖真钟）。③ 判据：`test_loop_manual_cli.js` 55 → **56 项**（三种输入：有 ISO / 无 ISO / 无冷却字眼；
  并断言输出里**不含 `Z`**）。④ 放 `test_loop_manual_cli` 的原因：N286 那条 Chk 所在的 `test_loop_calendar.js` 已 800 行贴顶。
- **N287（**收盘后的链一次都没跑过**：周期快照的相位从不让 tick 落进 15:05 那一分钟；2026-09-30）**：
  ① 起点是查"服务为什么没有 tick"（15:20 时日志最后一行停在 15:04:30，而 pid 探活=活、`GET /` 仍 200），查出的是更根本的事实：
  `snapshot_core.inTradingWindow()` = **09:25–15:05**（含 15:05 那一分钟），9 个收盘步骤要 **≥15:05** ⇒ 一天里**只有落在 15:05 那一分钟的 tick** 才能既快照又让窗口步骤真跑；
  而 `setInterval(5min)` 的相位跟着**服务启动时刻**：本服务起于 15:04:29 ⇒ 实测 **68 次** tick 的分钟 **mod 5 全是 4**（`:04:30/:09:30/…`）⇒ 15:05 **永不命中**；
  **8 次** `收盘链完成` **全是「成功 3 / 跳过 10」**、`成功 ≥9` 的 **0 次** ⇒ 9 个窗口步骤的产物停在 **1.9 天**（`picks_data.js` 3.5 天）。
  而 `server.js:1320` 写着「收盘后的第一次触发才真正干活」—— 只在启动分钟 ≡0 (mod 5) 时成立（≈1/5 的日子）。这也正是 N286 那条注记指的东西。
  ② 修法：抽**唯一实现** `src/server/snapshot_schedule.js` 的纯函数 `dueSnapshot(now, {inWindow, lastPostCloseDay})` —— 交易时段内 `in-session`；
  **收盘后 15:05–15:59 补一次**（一天一次）；夜里/周末/已补过 ⇒ `null`。`snapshot_core` 的 `setInterval` 改调它（该文件贴死棘轮 **589** ⇒ 判定整块拆进新模块、宿主净零行）；
  新模块进 `tools/pack_deploy.js` 的 BACKEND 闭包；`AGENTS.md` 模块数 **98 → 99**、`src/server/` **15 → 16**（文档数字门当场抓到）。
  ③ 判据：`test_dashboard.js` 新增 §N287（判定表 + 静态锁宿主真调 `sched.dueSnapshot(`；**同一条 Chk 内**证明旧判据 `inTradingWindow(15:06) === false`）；`pack_deploy --check` ✓ · `lint` ✓ · `constraints --check` ✓ · 全门绿。
  ④ ⚠ 修复**要等服务重启才生效**（需批准）⇒ 今天的窗口步骤仍不会自动跑，得靠环路真跑一轮补数据。
- **N286（「在等窗口 ⇒ 不是掉队」有个隐含前提：链真的会被触发 —— 而链只在**快照成功后**跑；2026-09-30）**：
  ① 实测：14:5x 的 `chain.step-lag` 写「8 步在等窗口（≥15:05 才轮得到）⇒ **不是掉队**」，让人以为"过了 15:05 自己就好"；
  而同一时刻服务日志近 90 分钟每轮都是「东财冷却中（至本地 **15:44**）⇒ 本轮跳过」、`[快照后] 收盘链完成` **0 次**，
  `server.js:1323` 的 `onAfterSave: function () { runChain("快照后"); }` 说明**链的触发挂在"快照成功"上**。
  （`lagPending` 的注释里早就写着"每 5 分钟（**快照成功后**）"，**但证据文本没有这半句** ⇒ 读数与事实相反。）
  ② 修法：`loop_diag_conds.snapBlockedNote(obs)`（唯一实现）—— 健康面 items 命中「冷却/限流/熔断/抓取（全部）失败/未取到」时补一句
  「**在等窗口 ≠ 会自己好**：链的触发挂在「快照成功后」（服务端 `onAfterSave`）⇒ 上游恢复前一次都不会触发…看冷却结束时间、或人工补跑（R6）」；
  **没命中时返回空串**（不许每轮印）。`chain.step-lag` 证据尾挂上它（「在等窗口」与「真掉队」两档都要说）。
  ③ 判据：`test_loop_calendar.js` 78 → **80 项全通过**（有冷却 ⇒ 注记在 / 没有 ⇒ 一个字都不加 + 原来那句照旧在；**反向**：窗口已开 + 冷却 ⇒ 仍 warn、**2 个动作照发**、注记照给）。
  ④ 生产确认：真根 `--dry --json` 的 `chain.step-lag` 证据 **1559** 字符、第 **1246** 位起就是这句，并点名当前那条真事实（东财限流、已降级腾讯 929 只）。
  ⑤ **同轮第二个（更贵的）**：修完上面那条跑全门 ⇒ `test_data_state_counts.js` 报 `test_loop_calendar.js` **三态同红**；单跑（**15:08**）红 1 项 ——
  `★ N269（端到端）`把 `history` 的 SKIP 原因写死成「未到收盘时间」，而**过 15:05** 后同一个临时根换成了「无可用存档」⇒ **每天 15:05 之后整门红**
  （该套件在 `check`/`assert-counts`/`ci.sh` 三处都跑；环路 R3 会把那段时间的好代码回滚 —— 我此前每轮都在 15:05 前跑，所以一直没撞上）。
  修法：`ok269()` = `skipped` + 原因在**已知集合**里（`未到收盘时间|无可用存档`），并加三条负向（未知原因/空原因/状态不符）⇒ 修后本套件 **80 项**、
  `test_data_state_counts` **24 项**、全门绿。⚠ 该套件因此**到 800 行硬上限**，下次改它先拆。
- **N285（审计那条高位红线只被"盖了两半"：旗标用假 run 钉、解析器喂合成串 —— 没有一条真的起 git；2026-09-30）**：
  ① 动因：本轮先手工复核过一遍（真中文名文件 ⇒ `status()` 给出原样路径、逐条 `existsSync` 为真 ⇒ A4 确实已修），
  但两次手工探针各有代价（签名传错一次；**两次都把未跟踪文件留在了真仓库里**）⇒ 这条红线该有**常驻门**，不该靠"下次再手工验"。
  ② 缺口：`test_loop_safety.js` §9 用**假 `run`** 钉 `status()` 的旗标、另一半钉解析器（**合成串**）—— **没有一条真的起 git**，
  而当年出事的正是「旗标 × 真实 git 输出」的组合。
  ③ 修法：**临时 git 仓库**里造中文名文件（含空格与全角冒号）→ 提交 → 改成"已跟踪 + 已修改" ⇒ 真 `loop_git.status()`：
  路径必须原样（无八进制残渣/引号）且逐条在磁盘上存在；**负向**：`core.quotepath=true` 的「人可读」输出**不能**直接当路径用
  （字面量取不到 ⇒ 正是那条 `fatal: Invalid path`），`unquotePath()` 还原后才命中磁盘。不碰真仓库、不碰 `data/`。
  ④ 判据：`test_loop_cleanup.js` 48 → **50 项全通过**（⚠ 放这套件而不是 `test_loop_safety.js`：后者 581 行 = 基线 576 + 容差 5，**贴顶**）。
  ⑤ 教训：**"旗标对了 + 解析器对了" ≠ "组合对了"** —— 安全攸关的红线要有一条**从真工具真输出**穿到底的常驻门；手工探针顺手就把真仓库弄脏。
- **N284（普查工具的三态结论只有"一致/不一致"两档 ⇒ 两种形态被读错：「三态同因红」被印成不一致、「本机红另两态绿」被印成一致；2026-09-30）**：
  ① 实测（2026-09-30，`npm run survey:3state` 25 套）：冒号后那 2 套标 `★不一致` 的套件，三态其实是**同因**（`本机 ?/1 · 未生成 ?/1 · 部署 ?/1`，
  都是我改了一半的代码）⇒ 标签把"与数据态**无关**"读成"数据态不一致"，读的人会去比对三态差异、白找数据态的锅；
  ② 同一条判据还有第二个洞：旧 `same = bare.n===full.n && bare.code===0 && slim.n===full.n && slim.code===0` **不查本机退出码**
  ⇒「本机红、另两态绿且项数相同」会被印成「一致✓」，与本工具抬头写的判据「三态项数逐个相等**且都 exit 0**」自相矛盾。
  ③ 修法：抽纯函数 `verdictOf(a,b,c)` ⇒ `same` / **`allRed`**（三态项数相同、退出码相同且非 0）/ `mismatch`；`survey()` 每行带 `verdict`；
  人看面三档标签 + 汇总「三态一致 A · 数据态相关不一致 B · **三态同红** C（与数据态无关 —— 先看套件自己那份 why）」；`--json` 每行带 `verdict`。
  ④ 判据：`test_data_state_counts.js` 21 → **24 项全通过**（三档表 + **负向**「旧判据在本机红时判 true、在三态同红时判 false」+ **真 survey** 接线）；
  **实测两次**：拿一个"项数固定 6、退出码固定 1"的临时探针套件 ⇒ 印成 `✗三态同红（与数据态无关）`（旧代码会印 `★不一致`），拿 `test_sina_flow.js` ⇒ `一致✓`；
  探针文件用完即删（`git status` 证明树干净）。⑤ `AGENTS.md` §4 那一行同批改口。
- **N283（`--dir` 现在**真的**把这一轮关在那个根里：`data.*` 动作的子进程拿到 `DSH_DATA_DIR=ctx.dir`；2026-09-30）**：
  ① 修上一轮的事故（§N282：`character`/`backtest`/`futuresBars` 三步没窗口守卫、真跑了、产物写进**真数据根**）：`loop_act.executeOne` 给
  `kind === "data"` 的动作**接一层 `run`**，注入 `DSH_DATA_DIR = path.resolve(ctx.dir)`。三条要点：**父进程 `path.resolve`**（子进程 cwd 是仓库根 ⇒ 相对路径会解析到别处）、
  **只给 `data` 类**（`code` 验的是仓库、`agent` 是外部进程）、**合并而非覆盖** `opts` 与运行器自带的 `env`。
  ② 判据：`test_loop_cleanup.js` 46 → **48 项**（`data.chain-step` 的 `env.DSH_DATA_DIR` == `path.resolve(ctx.dir)` 且绝对；
  `fixer.baseline-record` **不许**被注入；**负向**：没有 `ctx.dir` 时不许凭空注入、`cwd`/`timeoutMs` 照旧）。12 套件 + `test_dashboard` 527 项全绿。
  ③ ⚠ 同轮第二次自踩：拿 `fixer.shell-cache-bump` 当对照（它**进程内**改 `public/sw.js`、不调 `ctx.run`）⇒ 夹具崩 + 真把 `sw.js` 的 CACHE `v62→v67`
  （已 `git checkout --` 还原）。教训：**对照动作必须挑真走 `ctx.run` 的**（改用 `fixer.baseline-record`）。
  ④ 端到端复核（**不碰上游**）：造"只差 `picks` 产物"的临时根 ⇒ `--dry` 计划**恰好只有 `data.chain-step[picks]`**（该步窗口前 SKIPPED ⇒ 不抓上游）⇒ 真跑一轮后
  **临时根**多了 `chain_last_run.json`（`at=06:22:41Z`、`skipped:1`），而**真根**那份 mtime 仍是 **05:41:54Z**（内容照旧 `futuresBars:ok`）⇒ 这一轮真的关在临时根里。
- **N282（「同一个动作哪一件」在记录里有**四套写法**：台账 `plan[]` 丢 `topic`、`issueDetail[].actionIds` 只剩动作名；2026-09-30）**：
  ① 真台账实测：49 轮里带 `issueDetail` 的 36 轮中 **13 轮**某条 issue 的 `actionIds` 有重复值（第 31–36 轮 `chain.step-lag` = **6–7 个** `data.chain-step`、
  `health.error` = **2 个** `agent.dossier`）；轮字段 `plan[]` 旧写法 `p.action + ":" + p.args.step` **只带 `step`** ⇒ 第 42–49 轮的
  `agent.dossier` 多主题条目逐字相同。根因：同一件事**四套写法**（`actTag` 的 `" [x]"`、`kind` 的 `action:step`、两处内联 `action[x]`）。
  ② 修法：`loop_brief.actTag` 定为**唯一渲染器**、统一成 `动作[身份]`（不带空格）；`plan[]`/`issueDetail[].actionTags`/运行日志/`--status` 两处/`identOf` 全用它；
  `actionIds` **一字不动**（机器逻辑的键）；`kind` **有意不统一**（它是键、带 step 身份、被守卫按 `===` 比）。
  ③ 判据：`test_loop_cleanup.js` 44 → **46 项**（6 步/2 主题逐个分得开 + 负向"旧形状必红" + 静态锁禁 `":" + step` 回潮）；`test_loop_docs.js` §7 **31 项**（形状块同批更新）；
  `test_loop_round.js` **81 项**（N154/N108/N169 期望值随格式更新、强度不变）；12 套全绿；端到端真跑一轮 ⇒ `plan[]` 与 `actionTags` 条条可分辨。
  ④ ⚠ **事故（自记）**：验收时用 `--once --quiet --dir=<临时根>` 跑了一轮**真**轮 —— `character`/`backtest`/`futuresBars` **没有收盘窗口守卫 ⇒ 真跑了**，
  而 `data.*` 的子进程**不认 `--dir`**（`loop_act` 只传 `cwd`、全仓 `loop_*.js` 里 `DSH_DATA_DIR` **0 处**）⇒ 三个产物被写到**真数据根**（生成物、可重生成、无不可逆损失）。
  ⇒ **下一轮修**：让 `data.*` 的子进程拿到 `DSH_DATA_DIR=ctx.dir`（今天先把事实写进 `--help`）。
  ⑤ ⚠ 同轮工程约束：内联 `require("./loop_brief.js")` 让 `requires` 处数 **444 → 446**，撞穿 `AGENTS.md` 那条 ±8 容差的文档数字门 ⇒ `lint` 红 ⇒ 环路读成 `gate.red`。
  **不写基线**（问人项），改成**复用已有绑定/合并重复 require** ⇒ **442**。教训：加 require 前先看那条门。
  ⑥ 同轮顺带：`test_dashboard.js` 的「止损预警计数正确」是**依赖活行情**的守卫（`hasSnap ? map : 桩` ⇒ 有快照时桩不用），13:44 一份新快照就让 `stopRisk` 1→2、整门红；
  改成一律用桩价 + 一条「判据不是『结果恰好等于 1』而是『输入不随行情变』」的判据 ⇒ 526 → **527 项全通过**（守卫不许依赖活数据/时钟）。
- **N281（同一类第四次：机器面投影**又把四个「规则正在读」的诊断输入吃掉了**；2026-09-30）**：
  ① 这次**按机器扫**：把消费面（`loop_diag_rules`/`loop_diag_conds`/`loop_diag`/`loop_brief`）里所有 `obs.<路径>` 抽出来（去重 **70** 条），
  逐条拿**真投影**取值 ⇒ 直接取得到 49 条，其余逐条排除假阳性（方法是 `.map/.filter/.length`、`flowLatest` 在投影里叫 `latest`、`health.*` 本轮未取、`dir`/`now` 台账轮字段已有）⇒ **真缺口 4 处**。
  ② 四处都有消费点 ⇒ 少一格 = 读的人看不到那条判定所依据的原始数：`latest.flowSources`（`loop_diag_conds:48`/`loop_brief:68` —— N250 要"两侧都印"，
  只发逐行 `src` 等于把矛盾藏起来）、`coverage.beyond`（`loop_brief:62` —— **判不了 ≠ 没有**）、`products.live`（`loop_diag_rules:208` —— 引用点排除了谁）、
  `products.items[].live`（`loop_diag_conds:62` 的 `liveNote()` —— `alerts` 的年龄不代表掉队）。
  ③ 修法：`loop_obs_facts.js` 只增字段、值原样转发 ⇒ 投影 **3517B→3764B**（+7%，仍只有全量的 25%；套件形态 1622B/9652B = 17%，§N96 体积政策不动）；
  §七 shape 块与 `test_loop_docs` §7 的 `base139` 夹具同批更新（§7 逐层双面对拍）；模块头部作废的体积数一并改成复测值。
  ④ 判据：`test_loop_cleanup.js` 41 → **44 项全通过**（含"只缺一格也必须红"的负向 + 体积 < 全量一半）；`test_loop_docs.js` **31 项**；**变异测试**删 `flowSources` ⇒ 当场红；
  12 套环路套件全绿。⑤ 教训：**加字段前先问"规则读不读它"，删字段前先扫一遍消费面** —— 这类已第四次（N96 → N275 → N280 → N281），
  所以本轮把"怎么扫"写进该模块抬头，`test_loop_docs` §7 的逐层对拍就是防止"改了投影忘了改文档"的那道门。
- **N280（「去重后只有 **1** 个动作」——实际有 **7 件事**在等：`agent.dossier` 的**主题**被三处投影吃掉；2026-09-30）**：
  ① 实测真台账（第 40–49 轮）：`--status` 印「去重后只有 **1** 个动作：`agent.dossier`」+ **7 行一模一样**的 `→ agent.dossier：（配置 --agent-cmd…）`，
  而那是 **7 件不同的事**（`snapshot`/`flow-carried`/`repeat:health.error`/`repeat-force:health.error`/`upstream-forced:health.error`/`upstream-forced:health.warn`/`gate:constraints`）；
  证据包 §三 3 行开头一字不差；`--status --json` 的 `waits[]` **没有 `topic` 这一格**。N159 只防了"不同动作被并掉"，防不住"同一动作多主题"。
  ② 根因：**同一个字段被三处投影连吃三次** —— `loop_ledger.waitItems()` 条目只有 `step`（丢 `args.topic`）→ `scripts/loop.js` 的 `waitFacts()` 再投影（只留 6 格）→ `waits`/`waitsClock` 第三次投影。
  ③ 修法（只增字段/措辞，判据一字不改）：`waitItems` 加 `topic`；三个投影都带上；`attentionItems()` 在 **N159 原句之后**追加身份账（`按「动作[步骤|主题]」算是 N 件`，**只在身份数 > 动作数时**才出现）；
  `loop_manual.pool()` 带 `args`；`loop_brief` §三 每条写成 `` `agent.dossier[主题]`：… ``；`--status` 人看行按身份去重取明细。
  ④ 判据：`test_loop_manual_cli.js` §N280 **4 条**（51 → **55 项全通过**）+ **负向**（旧渲染 0/3 命中）+ **两条端到端**（人看面三个主题都点名且 N159 原句仍在；机器面 `waits[].topic` 有值）；
  12 套环路套件全绿。⑤ 教训（写给下一个人）：**加一格字段要顺着投影链数一遍** —— 本仓已第四次踩"投影吃掉新字段"（N96 的 `obsFacts`、N275 的 `products`、N280 的 `waits`）。⑥ 顺带按仓规归档 roadmap（1422→留 31 节）。
- **N279（那条「偶发红」不是测试抖、是**生产代码 1/256 出错**：VAPID 私钥丢前导零 ⇒ 推送 JWT 验不过、下个进程还把密钥作废；2026-09-30）**：
  ① 起点：`node scripts/assert_counts.js` **3 次里红 1 次**（红的是 `test_dashboard.js`，detail「新键长度=[65,31]」）——
  而 N244/N268 当年给那两条守卫补轮询时，把这种红**解释**成「Windows 上 `rename` 被 AV/占用挡住」：**解释错了**，等一秒也等不出 32 字节。
  ② 真成因：`crypto.createECDH().getPrivateKey()` 在标量最高字节为 0 时**去掉那个前导零**（20000 对里 74 对 = **0.37% ≈ 1/256**）⇒ 31 字节私钥被写进
  `vapid_keys.json`、同进程 `jwt()` **不抛错**却**验不过**（拿公布公钥 `crypto.verify` = false ⇒ push 端点 403），下个进程判"长度不对"⇒ 改名 `.bad` 重新生成
  ⇒ **所有订阅作废**。走生产路径复现：第 413 次 `Push.init()` 撞上。
  ③ 修法：生成后**左补零到 32 字节**（同一标量；`push_core.js` 行数贴顶 ⇒ 净变 0）+ 错误文案点明成因 + `init(dir,{ecdh})` 注射口（只为**可测**）。
  ④ 判据：`test_dashboard.js` 524 → **526 项全通过**（注入真·前导零标量 ⇒ 文件 32 字节 / 逐字节等于真标量 / 验签 true / 无 `.bad` / 第二进程复用）；
  **变异测试**把补零改回去 ⇒ `✗ … 私钥=31 字节 · 验签=false · .bad=true`（失败 2 项、exit 1）；改后 6000 次生成 ⇒ 非 32 字节 **0** 次（改前 23）。
  ⑤ 教训（写给下一个看随机红的人）：`assert_counts.js` 头部补了**第三种**形态 —— 既不是"数据少一份"也不是"断言被掏空"，而是**被测代码按概率出错**；
  见到随机红先看 detail 里是不是同一个数在 1/256 上抖。⑥ 修复**要等服务重启才生效**（进程仍跑旧代码，需批准）。
- **N278（「后来才加的字段」没人管 —— 台账 19/19 轮的 `obs.latest` 缺来源日 ⇒ 读老记录的人分不出「同日继承」与「跨日搬移」；顺带修掉 §12 守卫"自己写的夹具认自己写的键"那个弱点；2026-09-30）**：
  ① 实测（读全 49 轮台账）：带 `obs.latest` 的 **19 轮**（第 31–49 轮）里 `carried` **全 >0**，而这 19 轮**一个**都没有
  `carriedCrossDay`/`carriedFrom`/`src`（N249/N250 之后才有）⇒ **0/19 可判**同日还是跨日；`obs.products.newestKey`/`laggingPending`（N275）、
  `obs.server.newerList`（N242）、`obs.server.dirsUnreadable`/`filesUnreadable`（N257）同样 **0/49** —— 而 §七 那张表只管"含义变过"。
  ② 改法：§七 那节标题改为「语义**变过**的字段 / **后来才加的**字段」（**保留 `语义**变过**的字段` 这个锚点**，§12 靠它定位）+ 补 4 行；
  「老记录怎么读」按本仓既有纪律写「**缺格 ⇒ 判不了**，不许当 0 / 不许反推」（同 `repeats[].attempted` 的 `null` 口径）。
  ③ 守卫弱点（本轮真修）：`obs.*` 行此前只能拿**手写夹具**解析 —— 加一行 obs 就要再手写一个 obs 块，删掉 `loop_obs_facts.js` 里那格也不会红。
  现在 `obs.*` 一律对 **`obsFacts()` 的真投影输出**解析（合成观测喂进真函数）。判据：`test_loop_docs.js` 29 → **31 项全通过**（清单 5 → **9 行**）。
  ④ 两次**真变异测试**（做完即还原，`git status` 里没有 `loop_obs_facts.js`）：文档删一行 ⇒ `✗ 缺行：obs.server.newerList`（清单 8 行、退出码 1）；
  投影里 `newestKey` 改 `undefined` ⇒ `✗ 字段取不到：obs.products.newestKey`（旧写法下**不会红**）；自测另留 `obs.latest.nope` 必须取不到。
  ⑤ 顺带：`lint` ✓ · `constraints --check` ✓（18 条）· **`npm run check` 退出码 0**。⚠ 老记录**不回填**（`data/` 不许手改）——那 19 轮要判只能去读当天的存档。
- **N277（三条链规则的尾巴**还在说「循环看不到」**，而同一句证据的前半截已经给出答案 —— 上两轮自己造的自相矛盾；2026-09-30）**：
  ① 症状：N269/N270（`data/chain_last_run.json` + `--status` 的链跑那一行）已经让「链这一次跑了什么」看得见，四条**措辞**没跟改：
  `chain.step-lag` 证据尾与 `why`、`chain.product-missing` 证据与 `why` 都还写着「循环**看不到**（观测面只有产物 mtime）」——
  而同一条 `step-lag` 证据前 30 字就是 `（最近一次链跑 …：picks=skipped（未到收盘时间））`（真根 `--dry` 实测）。这不止措辞丑：
  照它做判断的运维会去翻服务端 stdout（环路是**另一个进程**，那里没有）。
  ② 改法（四处**同一行内**改写，零逻辑、行数净变 0）：一律改成「**先看** `chain_last_run.json`；**只有那份**读不到 / 没有这一步时**才**退回『循环看不到』」。
  ③ 判据（`test/test_loop_manual_cli.js` §N277，2 条 ⇒ 49 → **51 项全通过**）：判据是**逐处**的 ——
  「**每一处**『看不到』，在它**前 40 字**内必须给出退回条件（读不到 / 没有这一步 / 记录没有时）」；正向要求
  `step-lag` 证据同时含记录结果与退回条件、`product-missing` 证据/`why` 与 step-lag 的 `why` 都点名 `chain_last_run.json`；
  **负向对照**：改前那三条原文 ⇒ `qual=false/false/false`，改写后的合规句 ⇒ `qual=true`（判据不许退化成「有『看不到』就红」）。
  ⚠ 这道守卫**第一版是空转的**：写成「含『链跑记录』才要求退回条件」⇒ 旧句（写的是「最近一次链跑」）恒判通过，负向对照当场抓到 ⇒ 改成**逐处**判定。
  ④ 顺带生产确认：真根 `--dry`（退出码 0）里那一段已是新句（见 `docs/roadmap.md` §四百七十二 的原文照抄）；
  `test_loop.js` 58 / `test_loop_cli.js` 77 / `test_loop_docs.js` 29 / `test_loop_calendar.js` 78 / `test_loop_round.js` 81 / `test_loop_report.js` 111 项全通过，**`npm run check` 退出码 0**。
- **N276（「语义**变过**的字段」没有任何机器门 —— 读老记录的人会拿旧口径当新口径；2026-09-30）**：
  ① 症状：真台账里已有**三处**字段含义变过而无从得知 —— 第 1 轮 `converged=true` 却 `counts.blocker=1`（A7 之前 `converged` 只看"计划为空"）；
  `obs.products.items[].ageDays`（N234 起取**最旧**）、`obs.products.lagging`（N262/N267 换参照点）。它们只散在代码注释与 §九 里。
  ② 改法（**只动文档 + 守卫**）：§七 新增「语义变过的字段（读老记录时注意）」表（5 行，四列 `字段/自/语义/老记录怎么读`）；
  `test_loop_docs.js` **§12** 三道门：清单 ≥5 行 / 每行字段能在**真跑输出**里解析到（`--dry --json` 当轮记录 · `--status --json` 载荷 · 台账记录三条源任一）/
  每行 `★ N…` 记账在环路套件里真的存在；⚠ 实测 `--status --json` 的 `rounds` 是**计数** ⇒ `verify.checks[].detail` 只能用台账记录当实例（其字段契约由 §6 把着）。
  ③ 判据：`test_loop_docs.js`（27 → **29 项全通过**，§12）+ **自测**（不存在的字段 `rounds[].nope`、不存在的记账 `★ N99999` 都被抓出来）；
  `lint` ✓ · **`npm run check` 退出码 0**。④ 顺带生产确认 N266：本轮 `--dry` 的 `health.error` 证据尾部**真的补上了**「服务可能已停止这句在这里不成立（pid 15140 探活=活）」。
- **N275（投影里「哪几步落后」**不带参照** ⇒ 只读 JSON 的人没法解读；2026-09-30）**：
  ① 实测真台账第 **31–36 轮**：`obs.products.lagging` 记着 6–7 个步骤名，而投影里**没有 `newestKey`** ⇒ 读者只看到"这几步落后"、
  **不知道相对于谁**（6/19 轮非空）—— 丢参照的读数等于没读数。
  ② 改法：`loop_obs_facts` 的 `products` 补 **`newestKey`**（参照步骤）+ **`laggingPending`**（落后里**窗口还没开**的那些，N267）；
  两格是单值 / ≤13 键数组 ⇒ 不违 §N96 的体积政策（投影 `products` 段 2069 B，§N96 仍绿）。文档 §七 形状块同批更新。
  ③ 判据：`test_loop_calendar.js` §N275（76 → **78 项全通过**）：与观测**逐字同源**、`laggingPending ⊆ lagging`、
  **`lagging` 非空时参照必须点得出来**；**负向对照**：老形状 ⇒ `null`/`[]`（判不了，不许编参照）且不满足该判据。
  `test_loop_docs.js` §7 逐层形状对拍把配套的两处（文档形状块 + 合成基准 `base139`）逼出来 ⇒ 都补上后 27 项全绿。
  相邻面全绿（cleanup 41 / report 111 / cli 77 / round 81 / safety 80 / ledger_view 100 / loop 58 / manual 49 / regressions 97）；`lint` ✓ · **`npm run check` 退出码 0**。
- **N274（L4 深验红了**一个字都不印** —— L2 印 3 行、L3 印「共 N 行 + 样例 + 另有 M 行」，只有 L4 只剩 `exit 1；命中文件 …`；2026-09-30）**：
  ① 症状：`verifyDeep` 的失败详情不含任何输出 ⇒ 读的人看不出为什么红（⚠ 真台账里 L4 只出现过 1 次、还是「`--deep` 未开 ⇒ 跳过」⇒ 这是**前瞻性**的一条，如实记）。
  ② 改法：抽 `loop_verify.failRead(out, cap)`（**唯一实现**，L3/L4 共用）：`共 N 行**带失败字样**的输出（匹配行数，不是失败条数；完整输出只在本轮控制台、台账与证据包都不存）：前 cap 条 + …另有 M 行未列出`；
  一行都匹配不上 ⇒ 明说「这不是「没有失败」」（装不起来/崩了/换了格式）。L3 文案**逐字未变**（N261/N265 守卫仍绿）；L4 绿门仍只印 `exit 0；命中文件 …`。
  ③ 判据：`test_loop_manual_cli.js` §N274（47 → **49 项全通过**）：红（印共 8 行/3 条/另有 5 行）+ 绿（不许印）+ 空输出 + **负向对照**（旧写法 ⇒ 判失败）；
  `test_loop_cli.js` §45 逐字仍绿。`loop_verify.js` 113 → 136 行（基线 207）。
  相邻面全绿（cli 77 / round 81 / safety 80 / report 111 / ledger_view 100 / calendar 76 / docs 27 / loop 58 / regressions 97）；`lint` ✓ · **`npm run check` 退出码 0**。
- **N273（「退出码 0」那句话凭空断言「无 blocker」——而同一屏上面就写着 `blocker 1`；2026-09-30）**：
  ① 实测（真根 `--dry` 同一屏）：`诊断：9 条（blocker 1 …）` 下面是 `→ 退出码 0：**无 blocker**、无失败轮…`——
  退出码 0 的含义是"没有失败轮 / 台账写成 / **不构成 blocked**"，而**有 blocker 且这一轮有可做的动作**同样是 0 ⇒ 那句是凭空断言
  （N219 的教训正是"日志里没有可对照的数 ⇒ 事后无法归因"）。
  ② 改法：`buckets` 加 `blockers`（这一批各轮 blocker 数合计），`exitReasonOf()` 按它来说：`>0` ⇒ 「**有 N 条 blocker**（有可做的动作 ⇒ 不判 4，**不是收敛**）」；
  `=0` ⇒ 才说"无 blocker"；**没给数** ⇒ 「没统计 ⇒ 不代它断言「一条都没有」」。机器面 `--once --json` 顶层同批加 `blockers`（文档 §七 键清单同步，§8 对拍 10/10）。
  ③ 判据：`test_loop_manual_cli.js` §N273（44 → **47 项全通过**）：三态 + **负向对照**（旧文案 ⇒ 判失败）+
  **端到端**（空数据根：blocker 1、计划 13 个动作 ⇒ 退出码 0 ⇒ 人看说「有 1 条 blocker」、机器面 `blockers=1`）。
  ⚠ 两条守卫自己踩坑当场修：措辞里引用「无 blocker」⇒ 断言的 `!/无 blocker/` 自伤；人看那面误加 `--quiet` ⇒ 靶子行没印出来。
  相邻面全绿（cli 77 / docs 27 / calendar 76 / round 81 / safety 80 / report 111 / ledger_view 100 / loop 58）；`lint` ✓ · **`npm run check` 退出码 0**。
- **N272（「这一步 SKIP 了没有」靠**中文散文**判定 ⇒ 措辞一改就会被记成「执行成功」；2026-09-30）**：
  ① 症状：`data.chain-step` 的 SKIP 判定全靠 stdout 三段中文（`成功 0 / 跳过 N`、`未到收盘时间`）⇒ 措辞一改，SKIP 会被记成 `ok`
  —— 而 A11/N104 的纪律正是"SKIP 不许记成成功"。链从 N269 起已有**结构化**记录（`{status,detail,changed}` 落盘）⇒ 该问记录，不该猜散文。
  ② 改法：`chain_run_log.probeStep(dir, key, sinceMs)`（**只认 `at` 不早于起子进程时刻**的那份记录，≈2s 容差）+ `probeNote()` 一句话读数；
  `loop_act` 的链步骤动作**先看记录**（`skipped`/`未到收盘` 取结构化字段），记录读不到/不存在/**是旧的**/没有这一步 ⇒ **退回 stdout 判据**
  （detail 里如实写明是哪种、为什么退）。⚠ **旧记录不许给这一次下结论**：否则"这次真失败"会被上一轮的 SKIP 洗成"在等收盘"。
  ③ 判据：`test_loop_calendar.js` §N272（74 → **76 项全通过**）：记录可判（stdout 无中文）+ 无记录退回 stdout（两向）；
  **负向**：旧记录 ⇒ 照 stdout 判 `ok` 且明说「是旧的」。N104 的四条既有守卫（`test_loop_round.js`）仍绿 ⇒ 兜底没退化。
  `lint` 两次拦下行数超限（`loop_act.js` 311→326→318→**316 = 上限**）⇒ 逻辑与措辞整块搬进 `chain_run_log.js`，`loop_act` 只剩 3 行接线。
  相邻面全绿（calendar 76 / round 81 / safety 80 / regressions 97 / report 111 / cli 77 / ledger_view 100 / manual 44）；`lint` ✓ · **`npm run check` 退出码 0**。
- **N271（`--status` 答不出「链最近跑了吗、跑成什么样」——N269 落了盘却没人看；2026-09-30）**：
  ① 实测：`--status` 里 `链跑` 命中 **false**（那一页只列台账/留证/证据包/等待项）；台账里还印着「`data.chain-step:picks` 等不出来 ⇒ 去它自己的窗口内真跑一轮」，
  而"最近那次链跑**到底几步**、跳过的又是谁"没地方看得到 —— 只能从产物 mtime 猜。
  ② 改法：`chainRunFacts(dir)`（唯一实现，两个面共用）读 N269 那份记录 ⇒ 人看面加一行、机器面加键 **`chainRun`**
  （`{exists,error,at,label,counts,steps,total,failed[],skipped[]}`）。⚠ 三条纪律：**单步跑不许冒充整条链**（CLI `--only=X` 也是一次链跑 ⇒ 必须报 `steps/total`）；
  三态分开（没有记录 **≠** 没跑过 / 读不到 ⇒ 判不了 / 有记录）；失败与跳过的步骤**逐个点名**。
  ③ 判据：`test_loop_manual_cli.js` §N271（40 → **44 项全通过**）：有记录（1/13 步 + 点名）/ **整条链**（13/13，且不许印「不是整条链」——两向对照）/
  三态 / **负向对照**（旧行为 ⇒ 判据失败）。契约面同批：§七 键清单加 `chainRun`（§5 键集对拍 41/41 ✓）、`test_loop_cli.js` 的 `NEED` 加它、
  **`note` 口径索引也点名它**（§N86 那条「每个键都要在 note 里点过名」当场拦下一次：`键 40 个 / note 未提到：chainRun` ⇒ 补上后 0 个未提到）。
  相邻面全绿（cli 77 / ledger_view 100 / docs 27 / loop 58 / report 111 / round 81 / safety 80 / calendar 74）；`lint` ✓ · **`npm run check` 退出码 0**。
- **N270（记录里存了 `changed`（这一次哪些产物真的动了），规则却没读它 ⇒「**跑了没落盘**」被印成「ok」；2026-09-30）**：
  ① 症状（就在 N269 那行新代码里）：`lastRunNote()` 只印 `status（detail）`，把 `changed` 丢了 ⇒
  「`ok` 且产物动了（那次真成功）」与「`ok` 而产物**一个都没动**（**跑了没落盘**）」印成**同一句话** —— 而后者正是这三条链规则存在的理由。
  ② 改法：四态分类 —— `ok`+动了（点名动了哪些）/ `ok`+**一个都没动**（点破「跑了没落盘」）/ `error`（印它自报的原因）/ `skipped`（印守卫原因）；
  读不到 / 没记录 / 那一步不在结果里 三档照旧（N269）。
  ③ 判据：`test_loop_calendar.js` §N270（72 → **74 项全通过**）：四种形态逐条 + **负向对照**（旧写法那一行喂进同一判据必须失败）
  + 模块契约（`changed` 原样存下、读侧不许丢）；真根回归：`picks=skipped（未到收盘时间）` 那行与上一轮**逐字一致**。
  相邻面全绿（loop 58 / cli 77 / report 111 / ledger_view 100 / round 81 / safety 80）；`lint` ✓ · **`npm run check` 退出码 0**。
- **N269（链的「这一次跑了什么」此前**只打到服务端 stdout** ⇒ 环路（另一个进程）看不到，三条链规则只能写「是 SKIP 还是跑了没落盘，循环看不到」；2026-09-30）**：
  ① 症状（本轮起点）：`picks_data.js` 已 **3.35 天**没更新、而 `picks_log.json` 1.75 天前还更新过（"这一步跑了一半"）——
  `chain.product-stale` 的读数已经说了"查该步的**落盘/导出**那一段"，但**是 SKIP 了还是 error 了，谁也说不清**：
  链每个步骤都自报 `ok/skipped/error`、`close_chain.run()` 也把它们**返回**给调用方，可**没有任何一处落盘**
  —— 服务端每 5 分钟跑一次链，日志只进 stdout；环路是另一个进程。
  ② 改法：新增 **`src/core/chain_run_log.js`**（唯一落盘点）：`close_chain.run()` 结束时把
  `{at,label,counts,ms,results}` **原子写**（`.tmp<pid>` → rename）到 `<数据根>/chain_last_run.json`（只记**最近一次**，不轮转）；
  读侧 `read()` 分得开三态：**没有记录**（`exists:false`）/ **判不了**（`error` 非空，解析失败）/ 有记录；
  `stepOf(rl,key)` 点名某一步的 `status/detail/changed`。链的三条规则（`product-stale`/`product-ancient`/`step-lag`）证据里用
  `lastRunNote(obs, keys)` 把它说出来：有记录 ⇒ 「最近一次链跑 …：picks=skipped（未到收盘时间）」；
  **没记录** ⇒ 明说「这**不是**「没跑过」的判据，是**没有记录**」+ 给出真跑命令；**判不了** ⇒ 说「仍然判不了」。
  ③ 判据：`test_loop_calendar.js` §N269（68 → **72 项全通过**）：原子写无 `.tmp*` 残渣 + 读回逐项一致 + `stepOf` 点名；
  **端到端真跑一次链**（临时目录 + `--only=history`，盘中自报 SKIP ⇒ 零上游）⇒ 记录真的落盘，且**真数据根那份一个字节都没被碰**；
  规则的**三态读数**逐条；`lint` ✓（新模块被测试提到、`AGENTS.md` 的模块数 97→98 同步）· **`npm run check` 退出码 0**。
  ④ 生产实测：`node src/server/close_chain.js --only=picks`（盘中秒 SKIP）后，`--dry` 的
  `chain.product-stale` 证据末尾出现「（最近一次链跑 2026-09-30T02:09:44.275Z：**picks=skipped（未到收盘时间）**）」——
  这一格此前永远是"循环看不到"。
- **N267（`chain.step-lag` 报的 8 步「掉队」其实是**在等窗口**：服务每 5 分钟触发一整条收盘链，带收盘守卫的步骤必然落在后面、还被发 8 个注定 SKIP 的重跑动作；2026-09-30）**：
  ① 扎根实测：`server.js:1318` 的 `snap.startServerSnapshot({… 每次快照成功后跑一遍收盘链})` ⇒ 服务每 **5 分钟**触发一条链；
  `2026-09-30T01:29:37Z` 那一轮只刷新了 `character/backtest/futuresBars`（无窗口那三步），带收盘守卫（本地 ≥15:05、自报 `未到收盘时间`）的
  **9 步**（bars/index/events/history/picks/leftside/sectors/sentiment/cyq）秒过 ⇒ 产物停在 1.7 天前，而规则报「8 步掉队」+ **8 个动作**（全量 10 / 计划 10）。
  ② 改法（数据驱动）：`close_chain.STEPS` 给这 9 步声明 **`window:"close"`**（含义写在表头，与各步守卫同口径）；
  `loop_observe` 出 `items[].window` / `item.pendingWindow` / `products.laggingPending`；
  `chain.step-lag` 的 `levelOf`（有窗口已开的才 warn，全在等窗口 ⇒ **info**）、标题/证据**逐个点名在等窗口**、`actions` **只给窗口已开的**（全等窗口 ⇒ 0 动作）。
  ⚠ 事实不丢：issue 照旧报（info），只是不再假装掉队、不再发注定 SKIP 的动作。
  ③ 判据：`test_loop_calendar.js` §N267（64 → **68 项全通过**）：10:00 ⇒ info/0 动作；**16:00 ⇒ warn/2 动作**（真信号不许被降档吃掉）；
  无窗口步骤落后 ⇒ 照旧 warn+动作；**声明与守卫不许漂**（闭包含守卫 + 反向只看自己的模块，避开 `alerts` 闭包扫到 `picks_build` 的误报）；
  真根负向三态成立。**真根 `--dry` 计划 10 → 1**（只剩真超期的 `chain.product-stale [picks]`：`picks_data.js` **3.35 天**）。
  ④ ⚠ 行数纪律：`close_chain.js` 288 = 283+5、`loop_observe.js` 241 = 236+5，两处都贴死 ⇒ 声明与计算全部写在同一行内（**净 +0**）。
  相邻面全绿（loop 58 / cli 77 / report 111 / ledger_view 100 / round 81 / safety 80）；`lint` ✓ · **`npm run check` 退出码 0**。
- **N266（健康面把「快照过期」归因成「服务可能已停止」——而这条正是**服务在跑时回的**；2026-09-30）**：
  ① 生产实测：`--dry` 报 blocker `health.error`「行情快照已 **1105 分钟**未更新（**服务可能已停止**）」，而 pid 15140 活着、
  `alerts_log.json` **8 分钟**前刚写（定时器在跑）、快照文件 mtime = 服务启动后 8 秒 ⇒ 这句话是**通过 `GET /api/health` 读到的**，
  而那是服务在跑时才答得出来的（真停了走 `health.unobserved`）⇒ 该成因在**它自己的信道里不可能成立**，把运维指向错方向。
  ② 改法（**只动环路侧**）：`loop_diag_conds.healthLinkNote(obs)` 在 `health.error`/`health.warn` 证据尾部补一环**独立事实**
  （`obs.server.alive` = pid 探活，N201）：活 ⇒ 这句**在这里不成立** + 点名 pid + 指向**抓取/落盘**（并写"别去重启服务"）；
  停 ⇒ 这句**成立** + 起服务命令；**判不了** ⇒ 「既没被证实也没被否证」；健康面没有那句话 ⇒ **不补注**（不许每轮印噪声）。
  ③ 判据：`test_loop_manual_cli.js` §N266（37 → **40 项全通过**）：三态逐条 + **负向对照**（旧证据 ⇒ 判据失败）+「无那句话不补注」。
  ④ ⚠ **为什么不改源头**：`snapshot_health.js` 在 **`public/sw.js` 的 SHELL** 里（第 43 行）⇒ 改内容必须**升 `CACHE` + `constraints --update`**，
  而那是**要先问人**的动作 ⇒ 本轮不动它；待批准后源头那句可按同一口径改掉（`serverOk === true` ⇒ 说「服务在跑」）。
  ⑤ ⚠ 顺带查清（下一轮候选，已实测）：`server.js:1318` **每次快照成功后触发一整条收盘链**（默认每 **5 分钟**）⇒ 未到窗口的 8 步
  产物停在 1.7 天前、其余步骤分钟级刷新 ⇒ `chain.step-lag` **结构性**地每轮报 8 步「落后」+ 8 个重跑动作（各步再被窗口守卫 SKIP）。
  `lint` ✓ · **`npm run check` 退出码 0**。
- **N265（验证阶梯 `detail` 的 400 字上限是**静默**截断 ⇒ 把 N261 刚加的披露整段切掉、尾部断在半个词上；2026-09-30）**：
  ① 实测：`verifyGate` 在"4 条长 ✗ 行"的真实红门形态下，详情明文 **989 字**；`check()` 的 `slice(0, 400)` **无声**切到 400
  —— 尾部实测断在 `"xit 1 · ③部"`，N261 加的「另有 M 行未列出」与「输出末 2 行」**一句都没留下**（读的人以为"就这么多"）。
  ② 改法（`loop_verify_l1.js`）：`CHECK_CAP = 400` + `clipDetail()` —— ≤400 字**逐字节原样**；超限 ⇒ 留 360 字 +
  「…（⚠ **详情被截断**：原文 N 字，这一格上限 400 字 ⇒ 后 M 字**没记在任何地方**）」。**不抬上限**（那是体积政策，红线内）。
  ③ 判据：`test_loop_manual_cli.js` §N265（35 → **37 项全通过**）：840 字 ⇒ 明说截断（原文 840 / 后 480）且 ≤400 字详情逐字节原样；
  **真实形态**（`verifyGate` 红门）⇒ 落库后带披露**且**头部的「共 13 行」（N261）仍在；**负向对照**：`slice(0, 400)` 无标记 ⇒ 判据失败。
  `test_loop_safety.js` 80 项 · `test_loop_round.js` 81 项 · `test_loop_report.js` 111 项 · `test_loop_ledger_view.js` 100 项 全绿；`lint` ✓ · **`npm run check` 退出码 0**。
- **N264（`--status` 两面都把失败判据**截断**且一个字不说：机器面只给 5 条 / 人看面只给 3 条；真台账第 31 轮被丢掉 2 个不同判据；2026-09-30）**：
  ① 实测（真台账第 31 轮）：原始失败判据 **12 条** → `foldChecks` 折叠后 **7 个不同** → `failedRounds[].checks` 只列 **5 个**
  ⇒ 被丢掉的 `产物前进：sentiment` 与 `产物前进：cyq` 在**机器面上不存在**，而 `failedCount` 是**原始**条数（12），
  读者拿 `5 条 + same 合计` 也**凑不出 12**、更读不出"少了 2 个不同的"。人看面更窄（只列 3 条），
  抬头那句「最多 3 轮 × 3 条，全量读台账文件」是**段落级**的，逐轮那一段本身不报数。
  ② 改法：机器面加一格 **`checksNote`**（被截断时「折叠后共 M 个**不同**的失败判据，这里列 5 个 ⇒ 另有 K 个未列出：<点名，最多 5 个>」，
  没截断就是 `null` ⇒ 不印噪声）；人看面在 3 条之后补一行「…另有 K 个**不同**的失败判据未列出（折叠后共 M 个）：<点名> ⇒ 全量读台账 `rounds[].verify.checks`」。
  ③ 判据：`test_loop_manual_cli.js` §N264（33 → **35 项全通过**，真 spawn `--status` / `--status --json`，台账夹具直落临时目录）：
  8 条失败（折叠后 6 个不同）⇒ 机器面 `checksNote` 报「共 6 个 · 另有 1 个未列出：产物前进：cyq」+ 人看面报「另有 3 个…未列出」并点名；
  **负向对照**：只有 3 个不同（没被截断）⇒ `checksNote === null`、人看面**不许**出现「未列出」，且 3 条明细照旧给全。
  `test_loop_ledger_view.js` **100 项**（同一段的 N125 守卫）· `test_loop_cli.js` 77 项 · `test_loop_docs.js` 27 项 全绿；`lint` ✓ · **`npm run check` 退出码 0**。
- **N263（证据包——交给 agent 的那份——的「上一轮结论」把失败详情**整句丢掉**：2 条没过只点名 1 条、`detail` 一个字不印；2026-09-30）**：
  ① 实测（构造第 46 轮形态）：旧 `prevOutcome` 只印「**未过 2/3 条判据**（最先没过「L3 npm run check」）」——
  那一格的 `detail`（N261 刚补的「共 13 行带失败字样的输出 … 另有 9 行未列」）**整句丢掉**，且 2 条没过只点名 1 条。
  N39 把人看面补到"哪条断言红了"、N261 补到"几行"，**交给外部 agent 的证据包**一直只有一句话的名字 ⇒ agent 无法据此动手。
  ② 改法（`loop_brief.js`，**零依赖**不变）：带上最先没过那条的 `detail`（>240 字截断 + `…`）、写清「另有 N 条也没过」；
  `detail` 缺失 ⇒ 照实说**没记**（判不了 ≠ 没有）；`ok:false` 而**逐条判据都是过** ⇒ 点出这一格**自相矛盾**、去读台账原记录
  （旧写法在这种形状下印「未过 0/1 条判据」，看着像没事）。
  ③ 判据：`test_loop_manual_cli.js` §N263（31 → **33 项全通过**：红门 ⇒ `detail` 进包 + 「另有 1 条也没过」+ 原四件事不丢；
  **负向对照**把旧写法那一行原文喂进同一判据 ⇒ 判失败；两种边界：`detail` 缺失 ⇒ `没记`、`ok:false` 全过 ⇒ `自相矛盾`）。
  另**同批加严**端到端那条（`test_loop_round.js` §N186，真跑一整轮读真证据包文件）判据加 `/没记/` —— 该文件**仍 800 行**（贴死硬上限，只改条件不加行），
  ⇒ 证明这条读数**真的落在证据包文件上**。`test_loop_report.js` 111 项不受影响；`lint` ✓ · **`npm run check` 退出码 0**。
- **N262（`chain.step-lag` 的参照点被**长驻服务随时在写的运行期状态文件**顶到最新 ⇒ 链没跑也报 8 步落后、发 8 个重跑动作；2026-09-30）**：
  ① 实测（同一棵干净的树、隔 12 分钟两次 `--dry`）：`00:29Z` **8 条 / 计划 3**；`00:41Z` **9 条 / 计划 10**。
  中间唯一的写入是 `data/alerts_log.json`（`00:34:29Z`，一条期货异动告警），由**跑着的服务**的 `setInterval(tick, 10*60000)`
  → `alerts_server.refresh()` 追加（`server.js:1410/1438`），而收盘链最后一次跑是 **09-28 07:37Z**。
  观测层实测（探针 `D:\dsh-tmp-probe\n262.js`）：参照 `newestKey` = **`alerts`**、`lagging` = **8 步**（各 1.7 天）、`chain.step-lag` **1 条 / 8 个动作**。
  ② 病因：`allNewest` 取**所有步骤**产物 mtime 的最大值，而 `alerts` 的产物是**运行期状态文件** ⇒ 它永远看着最新，
  链 1.7 天没跑反而把 8 个真产物报成「落后」——**假读数 + 假动作源**（8 个 `close_chain --only=…`，`picks` 那件是 2.5–2.9GB 的重活）。
  ③ 改法（数据驱动，**不写死步骤名**）：`close_chain.STEPS` 的 `alerts` 步声明 **`live: true`**（运行期状态步骤 + 理由）；
  `loop_observe.scanProducts` 的 lag 参照**只取非 `live` 步骤**、`live` 步骤 `lagDays` 恒 `null`、`items[].live` 与 `products.live` 都登记
  （⚠ **净 +0 行**：该文件贴死 236+5=241 行）；规则面标题改「最新**链**产物」、证据**逐个点名**被排除的步骤，
  新增 `liveNote()` 补到两条偏旧规则的证据里（`ageDays` 不代表链跑过它）。
  ④ 判据：`test_loop_calendar.js` §N262（60 → **64 项全通过**）：不许误报 + **反向对照**（真链步骤落后 3 天仍要报，规则没被关掉）
  + 两条偏旧规则的补注 + 真根负向（**三态都成立**：参照不许是 `live` 步骤、`lagging` 不许含它）；三态夹具各 **64 项 / exit 0**。
  改后真根：`newestKey=futuresBars`、`lagging=[]`、**0 动作**，`--dry` 计划回到 **3 条（data 1）**。
  `test_loop.js` 58 项 / `test_loop_cli.js` 77 项不受影响；`lint` ✓ · **`npm run check` 退出码 0**。
  ⑤ ⚠ 顺手更正：roadmap §四百五十五 里「`loop_diag_rules.js` 262 行仍在容差内」不准 —— 实测（含 N260 提交时）是 **264 行**（本文件 §九 N260 那条没抄这个数），
  且它**不在长度基线里**（受硬上限 800 约束）。
- **N261（L3 门禁红时的读数缺一半：13 行失败只印 4 行、还不说总数；exit 非 0 而一行都匹配不上时印的是**一句空的**「exit 1：」；2026-09-30）**：
  ① 实测（探针 `D:\dsh-tmp-probe\n261.js` 喂假门输出）：13 行带失败字样的输出 ⇒ 旧详情只有 **4 行**、**一个字都不提**另外 9 行
  ⇒ 读台账 / `--status` 的人分不清「4 条」与「40 条」，而门红正是**唯一**该看清的时刻；`exit≠0` 且输出里一行都匹配不上
  `/✗|失败|未过|Error/`（装不起来 / 崩了 / 换了格式）⇒ 旧详情是 `"exit 1："` —— **一句空的**，比不印更糟（看着像"没有失败"）。
  ② 顺带证实：`ladder()` 早把整段输出挂在 `gateOut` 上，**但全仓 0 个读者**（`loop_core` 记 `verify` 只取 5 个键）
  ⇒ 门红且按 R3 回滚之后，那份唯一的失败清单**再也取不回来**。
  ③ 改法（**只动 `verifyGate` 的详情**，记录形状不变 ⇒ 不动字段契约）：`共 N 行**带失败字样**的输出`
  （**明说**这是**匹配行数**、不是失败条数）+ 前 4 行 + `…另有 M 行未列出`（M=0 时**不印**这句噪声）+
  该段输出的**末 2 行**（收尾、注明不是失败清单）+ 如实交代**完整输出只在本轮控制台、台账与证据包都不存**；
  一行都匹配不上时改说「**不是**「没有失败」」并给原文末 2 行（输出为空也照实说）。
  ④ 判据：`test/test_loop_cli.js` §45（74 → **77 项全通过**，含**负向对照**"旧写法必须判失败"与绿门不动对照）；
  `test_loop_safety.js` 80 项 / `test_loop_round.js` 81 项（阶梯的相邻面）不受影响；`lint` ✓ · **`npm run check` 退出码 0**。
  ⑤ ⚠ 还剩：证据包那一面（`loop_brief.prevOutcome`）仍只印「最先没过「L3 npm run check」」、不印这个行数读数。**（★ N263 已补上：`detail` 整句进证据包 + 写清还有几条没过）**
- **N260（某一步**缺了一部分**产物 ⇒ 诊断**一个字都不说**；⚠ 同一轮我自己又造出两个真缺陷（死断言 / 三态红），都由既有门抓出来；2026-09-30）**：
  ① 症状：`picks` 的两个产物只写下一个（`picks_log.json` 新、`picks_data.js` 缺）时，观测层**记着**
  （每步 `missing` 一直在，`ageDays` 取"现存最旧那个"=日志、照样很新鲜），但顶层 `products.missing` 只装「**整步**一个产物都没有」
  （`newest == null`）⇒ `chain.product-missing` 的 `when` 判不到 ⇒ **8 条诊断里一个字都不提**。
  ② **改前/改后实测**（同一探针 `D:\dsh-tmp-probe\n260.js`，改前那半是把 HEAD 版 `loop_diag_rules.js` + `loop_diag_conds.js` 逐字节写回后跑的）：
  只缺 `picks_data.js` ⇒ 改前 `链诊断：（无）`、改后 **`warn:chain.product-missing`**；全缺 ⇒ 前后都是 `blocker`；一个都不缺 ⇒ 前后都无。
  ③ 修法（**不新增规则**）：`loop_diag_conds` 加 `partialProducts(obs)`（`missing.length && newest != null`）；
  `chain.product-missing` 的 `when` = 整步全缺 **或** 有部分缺失；全缺仍是 **blocker**（原文案），部分缺是 **warn**
  （标题「N 个步骤的产物**缺了一部分**（其余在用，所以行数/覆盖率都看不出来）」、证据逐个点名缺的产物 + 「更像**上一次只跑了一半**」）；
  动作 `data.chain-step:<step>`。
  ④ ⚠ **`items[].missing` 有意不进投影**（`loop_obs_facts`）：`test_loop_cleanup.js` §N96 正**禁**这一格
  （逐条全发 1277B → 2676B 的体积政策），那条门在本轮第一次跑全门时**当场把这一版打红**——**不改门**，
  改回"机器面看 `issues[].evidence`"（N95/N107 契约）：
  我把这条取舍写进 `loop_obs_facts` 的注释与 §七 形状块的 `★ N260` 注里。
  ⑤ ⚠ **本轮我自己造的第二个真缺陷**：三条新守卫最初写在 `H.done()` **后面** —— 而 `done()` 里是 `process.exit`
  ⇒ 它们**一条都没跑**，输出照样是「✓ 全部通过（58 项）」+ exit 0（与"真跑了且全过"**逐字相同**）。
  修：`H.done()` 移回最后一句（58 → **60 项**），并补常驻守卫 `test_loop_docs.js` §11
  （**12 套**环路套件的最后一个 `H.done()` 之后不许再出现 `chk(`/`sec(`，且每套都必须真带 `H.done()`；
  负向对照：`done` 挪到断言前 / 整份没有 `done` ⇒ 都判失败）⇒ 该套 25 → **27 项**。
  ⑥ ⚠ **第三个**：真根负向对照把「真根一定产物齐全」写死 ⇒ **三态口径**（`test_data_state_counts.js` §N196/N197）里
  ②未生成 / ③部署口径两态**当场红**（那两态本来就缺产物）。修成**按真根状态分档**：①齐全 ⇒ 不许出现；
  ②只有部分缺失 ⇒ 只许 warn 且证据点名；③有整步缺失 ⇒ 必须报。三态实测 **60 项 / exit 0 逐态一致**。
  ⑦ 判据：`test_loop_calendar.js` 58 → **60 项全通过**；真根 `--dry` **8 条（blocker 0 / warn 4 / info 4）**、
  本档诊断 `无这条`（真根 `missing=[]`、部分缺失 `[]`）；`lint` ✓ · **`npm run check` 退出码 0**。
- **N259（`statSync` 不查 `isFile()`：live 面把**目录**读成"快照 0 秒前"、失败清单读不到却报"0 条"；⚠ 我第一版还在真根误报过一个 blocker；2026-09-30）**：
  ① 实测：把产物名**建成目录** ⇒ 旧实现 `live.marketLatest` 报「快照 **0 秒前**」（假新鲜）、
  `snapshot_fail.txt`（目录）读不到却报「未归档失败清单 **0 条**」（假零）——两处都是 `fs.statSync` 对目录同样成功 + 没查 `isFile()`。
  ② ⚠ **第一版改错了**：我把"非文件"一律按**没有产物**算 ⇒ `--dry` 当场在**真根**上变成 **9 条（blocker 1）**：
  `chain.product-missing`（`sentiment`）+ 多一个动作 —— 而 `data/sentiment/` 是**合法的目录产物**（步骤表写着 `sentiment/YYYYMMDD.json`）
  ⇒ 判据错在**我**，不在数据。**纠正**：`scanProducts` 仍按"存在"算（目录也有 mtime），只**登记** `notFile`
  （item / 每步 / 顶层三处）并在"产物偏旧"那档如实说"mtime 是**目录的**、`sentiment` 那种本来就是目录"⇒ **判据一个字不改**。
  ③ live 那一半保留严格口径：`marketLatest` 非文件 ⇒ `notFile:true` + `mtime/ageSec/size` 全 `null`；`snapshot_fail.txt` 只把 **ENOENT** 当 0、其余 `count: null`（判不了）。
  ④ 判据：`test_loop_calendar.js` 55 → **58 项全通过**（含**真根回归守卫**：`sentiment` 必须在 `notFile` 里、**不许**在 `missing` 里）；
  **负向对照实测**：还原 live 半的 `isFile()` ⇒ 第二条红；把"非文件按没有产物算"喂回 ⇒ 第一条红。
  真根 `--dry` 回到 **8 条（blocker 0）**；`lint` ✓ · **`npm run check` 退出码 0**。
  ⚠ **`parseShape` 的坑这轮踩了两次**（注释夹在形状块两个键之间 ⇒ 吞掉下一个键）—— 注释一律放块**之前**。
- **N258（并发锁**读不到**曾被当成**没有锁** ⇒ 那个数据根上**没有互斥**；2026-09-30）**：
  ① 实测：`loop.lock` **是个目录**（EISDIR ⇒ 读不到）时 `readLock` 给 `exists:false / ok:true`（**与"不存在"逐字相同**）⇒
  `--status` 印「并发锁：**没有**（此刻没有实例在持有这把锁）」（**假话**）；更糟的是 `acquire` 顺着"没有锁 ⇒ 我写一把"、
  写失败又落到 N127 的「**取不到锁 ≠ 有人在跑**」⇒ **照样开跑** ⇒ 该数据根上**没有互斥**。
  ② 病因：`readLock` 的 `catch` 把**访问性**读失败（EISDIR/EACCES/ENOTDIR）与 ENOENT 折成同一个值 ——
  而该函数**自己的注释**就写着"读不出来要能与没有锁区分开"（此前只对 JSON 坏那半做到了）。
  ③ 改法：只对 **ENOENT** 说"没有"，其余给 **`exists:null`（判不了）+ `ok:false`**；`acquire` 与 `lockFacts` 把 `ok:false`
  **判在"没有"之前**（`--break-lock` 仍可显式接管）；人看行同样把 `unreadable` 档提前；
  "当前这把锁读不到"**进聚合面**（`attentionItems` ⇒ `needsHuman:true`），⚠ 那句必须在**空台账早返回之前**
  （`return need.concat([...])`）否则"空台账 + 坏锁"会吞掉它（本轮实测踩到）。
  ④ 判据：`test_loop_cli.js` 72 → **74 项全通过**；**负向对照实测**：还原 `readLock` 的 catch ⇒ 两条同时红
  （`exists:false/ok:true`、`acquire` 落到 `writeFailed`⇒照样跑、人看「没有」）。
- **N257（扫源码时**读不到的目录**被静默跳过 ⇒「该重启」这条**漏报**；2026-09-30）**：
  ① 实测（注入假 fs 调 `observe({dir, root}, {fs, pidAlive})`）：**能都读** ⇒ `newer 1 / stale true` + **warn「旧代码」**；
  **`src/core` 读不到**（EACCES）⇒ `newer 0 / stale false` ⇒ **"该重启"漏报**，而诊断里**没有这条**（`src` 读不到同理）。
  病因：`scanServer.walk()` 的 `catch (e) { return; }` 让整棵子树静默跳过 ⇒ `codeFiles`/`newer` 只是"读得到的那些"。
  ② 改法（**不新增规则**）：`scanServer` 记 `dirsUnreadable`/`filesUnreadable`；规则 `server.stale` 的 `when` 收进来、
  `levelOf` 分档 ⇒ **不是旧代码但读不到东西 ⇒ info「判不了」**（点明「`stale:false` 这个结论**不成立**」）。
  ⚠ `stale` 语义一字不动（不编 true/false）；⚠ `loop_observe.js` 贴死 241 ⇒ 四处编辑**逐行等量替换**（净 +0）。
  ③ 判据：`test_loop_calendar.js` 53 → **55 项全通过**（三档逐条对上 · 负向：真根 `dirsUnreadable=0` 且不是"判不了"档）；
  **负向对照实测**：还原 `dirsUnreadable++` ⇒ 正向那条红、负向那条仍绿。真根 `codeFiles=77 newer=26 stale=true`（与改前一致）。
  `test_loop_docs.js` 25 项（§七 的 `server{…}` 形状已同步）· `lint` ✓ · **`npm run check` 退出码 0**。
- **N256（台账**读不到**曾被当成**从没跑过**：`--status` 两面都与空台账**逐字相同**；2026-09-30）**：
  ① 实测（`loadLedger(dir)` + `loop.js --status [--json] --dir=<临时根>`）：**没有台账**（ENOENT，新数据根）与
  **`loop_log.json` 是个目录**（EISDIR ⇒ **读不到**）两面都**逐字相同** —— 人看 `共 0 轮` +「（空：还没跑过任何一轮）」，
  机器 `ledgerError:null` +「台账里**一轮都没有**（循环从没跑过，或者数据根指错了）」⇒ **把运维指向数据根**，
  而真相是"那个路径读不出来"（既不会有 `.corrupt-*` 留证，也不是"没跑过"）。
  ② 病因：`loadLedger` 的 `catch` 把两种情形折成同一个空台账（`error:null`）；N60/N91 的措辞只认 `error`/`quarantined`。
  ③ 改法（N255 同一纪律）：只对 **ENOENT** 留空，其余读失败落进新字段 **`readError`**（`error` 仍只装"损坏"那一族）；
  `attentionItems` 的空台账分支加**第一顺位**的"读不到"档（并点明"**不会有** `.corrupt-*` 留证"）；
  `--status` 人看面在**空台账早返回之前**加一行警告；`--status --json` 的 `ledgerError` 也装上它。
  ⚠ **退出码仍 0**：`--status` 是纯读命令（N61 契约："要不要人看"由 `needsHuman` 说，不靠退出码）。
  ④ 判据：`test_loop_cli.js` 70 → **72 项全通过**（读不到两面都点名 · **负向**：空数据根仍是"一轮都没有"且不许出现"读不到"）；
  **负向对照实测**：把 `readError` 还原成旧写法 ⇒ 正向那条红、负向那条仍绿。`lint` ✓ · **`npm run check` 退出码 0**。
- **N255（「存档目录**读不到**」曾被当成「没有存档」：三种数据根的观测输出**逐字相同**；2026-09-30）**：
  ① 实测（`observe({dir})` + `diagnose` 各跑一次）：**目录不存在**（新克隆）/**空目录**（真没存档）/**`history` 是个文件**（ENOTDIR）
  三种根给出**一样**的读数 —— `dates 0 / scanned 0 / errors 0 / gaps 0`、coverage 全 0、诊断都是那 3 条，
  区别只在第三种**本该**多一条 blocker。病因：`historyDates` 的 `catch (e) { return []; }` 吞掉一切
  —— ENOENT（正常）与 ENOTDIR/EACCES（**读不到**）折成同一个「空数组」；而 `flow.unreadable` 的判据是
  `errors.length > 0` ⇒ **永远轮不到它**。"读不出来 ≠ 没有缺口"这条纪律在**目录那一层**漏了。
  ② 改法（**不新增规则、不动规则条数**）：`historyDates` 只对 **ENOENT** 返回空、其余**冒泡**；`scanFlow` 接住并记成
  `{date:"（存档目录）", dir:true, error:…}` ⇒ 走**既有**的 `flow.unreadable`（blocker + `agent.dossier`）；
  规则标题/证据补「（含**存档目录本身**）」。
  ⚠ `loop_observe.js` 本就 **241 = 基线 236 + 容差 5**（零余量）⇒ 三处编辑都做**逐行等量替换**（净 +0 行）。
  ③ 判据：`test_loop_calendar.js` 50 → **53 项全通过**（ENOENT⇒空 / ENOTDIR⇒抛 · 真文件系统 ENOTDIR ⇒ 观测 1 条 + blocker ·
  **负向**：目录不存在 ⇒ errors 0 且不报 blocker）；**负向对照实测**：还原 `return []` ⇒ 前两条红、负向那条仍绿
  （⇒ 不是"一律报警"的守卫）。真数据根复查 `errors = 0`、无多余 blocker。`lint` ✓ · **`npm run check` 退出码 0**。
- **N254（那条「裸 require 数据文件」守卫：**假阳性** + **从没有正向对照**，两条一起修；2026-09-30）**：
  ① 起因：N253 拆出的 `loop_verify_data.js` 被 `test/test_dashboard.js` 的「全仓无裸 require 收盘链数据文件」
  **当场判红** —— 它的 `DATAISH` 是**后缀**正则（`_data\.js$` 之类）⇒ 任何**源码模块**只要名字像数据文件就被当数据。
  ② 更要紧的：这条守卫**从来没有正向对照**（只断言 `leaks.length === 0`）⇒ 把整段判据删掉它照样绿，
  "它抓得住一次真漏审"从未被证明；而假阳性却当场命中。
  ③ 修法：扫描抽成**唯一实现** `scanLeaks(files)`（真树与对照都调它）+ 一条排除：require 的路径若**解析到已知源码模块**
  （按 `path.posix` 相对当前模块解析，**不按名字**）就是源码不是数据，单独记 `srcLike` 一档。
  ⚠ **不算放宽**：数据文件不在 `src/`、也不在根目录（P4 起都在 `data/`）⇒ 真漏审的三种写法
  （`require("./picks_data.js")` / `require("../data/cyq_data.js")` / 根目录模块那种）解析路径都**不在**源码集里。
  ④ 数字（判据 `node test/test_dashboard.js`）：真树判据 `0 处漏审（43 处静态豁免）` → `0 处漏审（30 处静态豁免；
  另有 **13** 处是 require **源码模块**（名字像数据文件）⇒ 不计）`——**43 = 30 + 13**，数没丢，只是原来把 6 个源码模块
  （`alerts_core`/`futures_core`/`quality`/`signals_core`/`snapshot_health`/`tz`）的 require 错记成"数据文件的静态豁免"。
  ⑤ 判据：**523 项全通过**（+2：正向对照 3/3 抓住、负向对照记进 `srcLike` 2 处）；
  **负向对照实测**：把排除那行临时关掉 ⇒ 两条对照**同时红**，而真树那条仍绿（⇒ 有牙的只有这两条）。
- **N253（给贴死棘轮的**复验面**腾出余量：L1 数据复验整块拆成 `loop_verify_l1.js`；2026-09-30）**：
  ① 起因：上一轮 N252 为了在「产物前进」里逐产物点名，被逼在 `loop_verify.js` 里**折了 4 行**才塞进棘轮容差
  （207+5 = **212**，实测就是 212 ⇒ 零余量），而 `test/test_loop_safety.js` 也是 **581 = 576+5** ⇒
  两个最该改的文件同时零余量，每轮都要付"折行/换地方"的税。
  ② 做法：按本仓纪律把**最大的一块**（L1：`check`/`idsOf`/`blockersOf`/`verifyData`）整块搬进 `src/core/loop_verify_l1.js`，
  宿主 `require` 回来**再导出** ⇒ 所有调用点一行不改。**只搬不改**：判据是行为指纹
  （17 个 `verifyData` 情景 + 4 档 `ladder` 的输出 sha1）拆分前后**同一哈希 `932307929e04bd5f`**。
  `loop_verify.js` **212 → 113 行**（余量 +99），新模块 123 行（未入基线、上限 800）。
  ③ ⚠ **当场撞到守卫假阳性**：第一版叫 `loop_verify_data.js` ⇒ `test/test_dashboard.js` 那条
  「全仓无裸 require 收盘链数据文件」**红**（它用**后缀**判据 `/(_data\.js|…)$/` ⇒ 任何 `*_data.js` 源码模块都被当数据文件）。
  改名 `loop_verify_l1.js`（名字更贴 L1 阶梯）绕开；**N254 候选**：那条后缀判据该按"解析后是否落在数据根"收窄，
  且它**从没有正向对照**（只断言 `leaks.length === 0`，假阳性倒是当场命中）。
  ④ 记账：`AGENTS.md` 的 `src-modules` claim **96 → 97**（core 56→57、"二十件"→"二十一件"）+ 模块清单加 N253 条目。
  ⑤ 判据：`test_dashboard.js` **521 项** · `test_loop_calendar.js` **50 项**（+1：身份同一 + 宿主不再持有实现）·
  12 个环路套件逐条绿 · `check_requires` **226 文件/439 处**（claim 带宽 ±4/±8 内）· `pack_deploy --check` ✓ ·
  `lint` ✓ · **`npm run check` 退出码 0**。
- **N252（复验面的「产物前进」只看**最新那个**产物 ⇒ "这一步只写了一半"被判据自己盖住；2026-09-30）**：
  ① 病：`loop_verify.verifyData` 的「产物前进：<step>」判据用 `items[].newest`（该步**最新那个**产物的 mtime），
  于是"只写了一半产物"会被印成 `mtime 前进到 …` —— **不点名是哪个前进的、也不说另一个没动**。
  实测真数据根：13 步里 **4 步**有多个产物，`picks` 的两端差 **1.61 天**（`picks_log.json` 1.6 天 / `picks_data.js` 3.2 天）
  —— 诊断面 N241 已经会报两端（"跑了一半"），**复验面反而更钝**，而回滚与否就看这几条判据。
  ② 病根：逐文件 mtime 只在**原始观测**的 `items[].products[]` 里，而 `loop_obs_facts` 的**投影**只留
  `key/label/ageDays/lagDays/newest/oldestKey`（那一层是给台账省体积的）⇒ 只看投影就只剩"最新那个"。
  ③ 修法：`ladder` 拿到的正是**原始 obs** ⇒ 在 `verifyData` 里逐产物比 `mtime`，detail 报「N/M 个产物前进」
  + 点名**没动**的那些 + 「跑了一半」。⚠ **判定 `ok` 有意不变**（还有一个前进过就仍算"前进"）：收紧成
  "全部产物都必须前进"会改变**回滚行为**（数据侧软失败 ⇒ 退出码 1 ⇒ `failed`），那需要真实证据，本轮只做**披露**。
  ⚠ 拿不到逐产物（老夹具只有投影形状）⇒ **判不了就不说**：不印花括号、不提"没动"。
  ④ **行数棘轮当场抓了我两次（值得记一笔）**：第一版把逻辑写进 `loop_verify.js`（+22 行）与 `test_loop_safety.js`（+35 行），
  `npm run check` 里 `test_constraints.js` 的 §N168 **负向对照**（"没种坏文件时 lint 必须全绿"）当场红 ——
  实测 `loop_verify.js 207→229`、`test_loop_safety.js 576→611`，两处都超容差 5。处置：
  ① 生产侧在 `loop_verify.js` 里**折 4 行**（`checks`/`done` 合并、`beforeMt` 两行并一行、注释与 `split` 各并一行）⇒ **212 = 上限**；
  ② 测试侧改放 `test/test_loop_calendar.js`（未入基线、上限 800 —— 与 N250 的"读数口径"同一处），`test_loop_safety.js` 回到 **581 = 上限**。
  ⚠ **两个文件现在都零余量**：下次动它们必须先减行或拆分（拆套件要 `assert-counts --update`，属要问人的那类）。
  ⑤ 判据：`test_loop_calendar.js` 45 → **49 项全通过**（+4：半数没动要点名 + 说「跑了一半」 · 全部前进 ⇒ 报「2/2」且不许出现"没动" ·
  只有投影形状 ⇒ 不许编 · **负向对照**：旧写法喂进同一判据必须判失败）；**负向对照实测**：detail 回退成旧写法 ⇒ **2 项红**。
  其余环路套件逐条绿 · `lint` ✓ · **`npm run check` 退出码 0**。
- **N251（归档器的**读数**与健壮性：计划行点名的是季度基名而非真写的那一片、`docs/roadmap/` 不存在时 dry-run 直接崩；2026-09-30）**：
  ① 病一（N250 那轮顺带发现，实测 2026-09-30）：`archive_roadmap.js --keep=42` 的**dry-run 计划行**印
  `docs/roadmap/2026-Q3.md ← 3 节 / 97 行`，而 `--apply` 真写的是 **`2026-Q3-9.md`**、只插入 **94 行**
  （每节的尾部空行会被 trim）⇒ 照 dry-run 去核对的人扑空、数字也对不上。根因：落位决策只存在于 `--apply` 那一支，
  dry-run 只能报"季度基名 + 各节行数之和"（**同一件事两份算法，必然漂移**）。
  ② 病二（本轮探针顺手撞出来的）：`docs/roadmap/` **不存在**时 `--keep=N` 的 dry-run 抛 `ENOENT: scandir`（退出码 1 + 栈），
  而它**刚刚**才印过「将归档 N 节 → docs/roadmap/…」—— 读它的人以为计划成立、其实什么都没发生。
  ③ 病三（同一族，在 `--rebalance` 上）：`将重新分片为 …` 报的是"各节行数之和"（不含文件头、也不去尾空行）
  ⇒ 实测偏小 2–5 行/片。
  ④ 修法：`planShards(q, secs)`（**唯一实现**：返回 `{orphan,total,first,writes:[{no,name,isNew,text,after,before,inserted}]}`）
  + `describeShards(plan)`（计划行/执行行**同一份渲染**）+ `reportPlan(write)`（`--apply` 按同一份计划写盘）；
  `shardTextOf()` 让"重排报告的行数"与"写盘文本"同源；`readDirSafe()`（**不存在 ⇒ 空**，且**不建目录** —— dry-run 的承诺是"未写盘"）。
  上限判据从累加变量 `used` 改成 `nLines(text)`（**真实行数**）⇒ 报出来的行数就是磁盘上的行数。
  ⚠ 时序**有意不动**：`--rebalance` 仍跑在归档写盘之前（`reportPlan` 的两个调用点位置不同，注释里写明原因）。
  ⑤ 判据：`test/test_archive_park.js` 新增 **6 项**（dry-run 不写盘 · 计划行点名**真分片**而非基名 · `--apply` 后 `after`/`inserted`
  **逐字兑现**且基片未动 · 跨多片**逐片点名**且行数 == 磁盘真行数 · 目录不存在时 dry-run 不崩也不建目录 · 重排报告行数 == 磁盘真行数）
  ⇒ 54 → **60 项全通过**；**负向对照**：把 `describeShards` 与 `readDirSafe` 临时回退 ⇒ **4 项红**、把重排报告改回"行数之和" ⇒ **1 项红**
  （实测旧写法 246/246/164 vs 磁盘 248/251/169）。
  ⑥ 真仓实测（同一次 `--keep=42`）：dry-run 印 `2026-Q3-9.md（1097 行，既有 1022 + 75）` ⇒ `--apply` 后该片**正好 1097 行**
  （索引也按磁盘重算成 `29 节 / 1097 行`）、`docs/roadmap.md` 1469 → **1392 行**。
  ⑦ 判据：`test_archive_park.js` 60 · `test_constraints.js` · `lint` ✓ · **`npm run check` 退出码 0**。
- **N250（「口径」有两个来源，读数不许混成一个：逐行 `src` 才是行内容，文件级 `flowSources` 在老存档里是矛盾值；2026-09-30）**：
  ① 病（N249 修完**当场**看出来的）：改完 `--dry` 的证据里印着 `flowSources={"eastmoney":0,"sina":0,"none":929}`，
  紧挨着结论「**不是**没取到真资金流」⇒ 读的人看到的是**判据自相矛盾**。真相是观测里本来就有两个分布：
  `src` = `dayStats` **逐行**数的（= 行内容）、`flowSources` = **文件级**标记；老存档那格是生成器补写 `mainFlowSrc`
  **之前**算的（N249 只修了生成侧，**已存在**的存档不回溯重写）。
  ② 修法：`loop_diag_conds.flowSourceTruth(obs)`（**唯一实现**）⇒ `{row, file, mismatch, text}`：两侧都印，
  **矛盾时点名「以逐行源为准」**并说清文件级那格为什么旧；**缺任一侧 ⇒ `mismatch:false` 且不下结论**（判不了就不说）。
  规则 `flow.carried` 的证据改用它；`loop_obs_facts` 把 `src` 加进 `latest` 投影（机器面同源）。
  ③ 证据包那一行（**交给外部 agent 的那份输入**）也改：口径格子印**逐行源**，缺逐行源才退回文件级并**如实换名**
  （`口径（文件级）`），两侧都缺印「未标」。⚠ `loop_brief.js` 有 §N30 的**零依赖静态锁**（`!/require\(/`）⇒ 那里
  只做"印哪一格"的**渲染选择**，矛盾与否的结论在 §二 的规则证据里（同一份 obs、同一实现）。
  ④ 加 `src` 进投影要**同时**改 §七 形状 + `test_loop_docs.js` §7（N139 的形状门）—— 与 N249 的同一课。
  ⑤ 判据：`test_loop_calendar.js` 新增 §N250 **5 项**（一致/矛盾/缺逐行源/两侧都缺 4 组输入 · 规则证据两侧都印+结论 ·
  **负向对照**（旧写法必须被打回）· 证据包那一行三种情形 · 真数据条件判据）⇒ 40 → **45 项全通过**；
  **负向对照实测**：把规则证据与证据包那两处临时回退 ⇒ **4 项红**（第 1 项是纯函数的语义，不随回退变色）。
  ⑥ 实测（真数据根 `20260929`）：逐行 `{"eastmoney":929}` vs 文件级 `{"eastmoney":0,"sina":0,"none":929}` ⇒ `mismatch:true`；
  证据现为 `carried 929/929；逐行源={"eastmoney":929}；文件级 flowSources={…}（⚠ 两者不一致 ⇒ 以逐行源为准…）`；
  证据包那一行 = `口径（逐行源）{"eastmoney":929}`。
  ⑦ 判据：`test_loop_docs.js` 25 · `test_loop_report.js`（含 §N30 零依赖锁）· 其余环路套件与 `test_dashboard.js` 逐条绿 · **`npm run check` 退出码 0**。
- **N249（搬移口径要看**来源日**：`flow.carried` 把「同日继承」误报成数据问题 + 落盘的 `flowSources` 与行内容自相矛盾；2026-09-30）**：
  ① **实测的病**（真数据根，`20260929.json`）：**929/929** 行的 `mainFlowCarriedFrom` **就是当天**（逐行 `mainFlowSrc=eastmoney`），
  而规则只看 `carried/rows > 0.5` ⇒ 报 **warn**、标题写「mainFlow 来自**更早**的日期」、证据写「当天**确实没取到真资金流**」
  并给一个 `agent.dossier` 动作 —— **三句全是假的**（`snapshot_core` 自己的注释：`mainFlow` 是**当日累计量**，
  同一天早先那份快照的读数仍然有效 ⇒ 只有**跨日**搬移才是问题）。
  ② 病根之二在数据面：文件级 `flowSources` 是 `fetchAll` 里、**在合并补全与同日继承之前**算的（`out.flowSources`），
  两步之后又给股票补了 `mainFlowSrc` 却**从不重算** ⇒ 那份存档自相矛盾：行里 929 个 `eastmoney`、文件里 `none:929`
  —— 环路那条假 warn 的输入正是它。
  ③ 修法（三处）：`loop_observe.dayStats` 逐只统计来源日 ⇒ `{carried, carriedCrossDay, carriedFrom}`（**同一行内**加字段，
  该文件贴死棘轮、零余量）；`loop_diag_conds.flowCarriedSameDayOnly()` 判「只有当天一个来源日且跨日 = 0」
  ⇒ 规则 `levelOf` **info**、`actions: []`、标题/证据点名来源日（跨日仍 warn + `agent.dossier`，证据点名来源日与跨日行数）；
  `snapshot_core.saveResult` 在继承/合并**之后**重算 `store.flowSources = flowSourceCounts(store.stocks)`（+1 行，贴死容差）。
  ④ 加两个观测字段要**同时**改 `loop_obs_facts` 投影 + §七 的 obs 形状 + `test_loop_docs.js` §7 夹具，否则 N139 的形状门会红
  （⚠ 这次踩到 `parseShape` 的一个坑：**不能把 `/* … */` 注释放在两个键之间** —— 该行会被并进下一个键的片段里、
  键名正则匹配不上 ⇒ `products` 整键静默消失；注释改成单独一行、放在形状块**之前**）。
  ⑤ 判据：`test_loop_calendar.js` 新增 §N249 **6 项**（分档 4 组输入 / 同日 info+零动作+点名来源日 /
  跨日仍 warn + 动作 + 点名来源日与跨日行数 / `saveResult` 两条"补 `mainFlowSrc`"的路都要重算 —— 同日继承与跨日 `--fix` 合并 /
  真数据条件判据）⇒ 34 → **40 项全通过**；**负向对照**：把三处改动临时回退 ⇒ 其中 **4 项立刻红**
  （跨日那条与分档那条保持绿 —— 它们管的正是"别放宽过头"）。
  ⑥ 附带：`docs/roadmap.md` 加一节前先 `archive_roadmap.js --keep=42 --apply`（1464 → **1367** 行，46 → 43 节，3 节逐字节进 `docs/roadmap/2026-Q3-9.md`，该片 928 → 1022 行 / 27 节）。
  ⚠ 顺带发现（**N251 已修**）：归档器 **dry-run 的计划行点名的是季度基名、不是真正要写的那一片**（印 `2026-Q3.md ← 3 节 / 97 行`，实际写 `2026-Q3-9.md` / 94 行插入）。
  ⑦ 判据：`test_loop_docs.js` 25 项 · `test_loop.js` 58 · `test_loop_cli.js` 70 · `test_loop_cleanup.js` 41 · `test_loop_regressions.js` 97 ·
  `test_loop_report.js` 111 · `test_loop_ledger_view.js` 100 · `test_loop_round.js` 81 · `test_loop_ledger_facts.js` 76 ·
  `test_loop_manual_cli.js` 31 · `test_loop_safety.js` 80 · `test_ai.js` 87 · `test_snapshot_backoff.js` 42 · **`npm run check` 退出码 0**。
- **N248（把闸门接满全仓 **30 个** CLI 入口，并当场抓出两个「看着接了其实没接」的假绿；2026-09-30）**：
  ① 把 N247 账本剩下的 **13 个**入口全部接上（`picks_core`/`night_core`/`alerts_server`（真推送）/`push_core`/`backtest_core`/
  `cross_core`/`history_export`/`history_compare`/`news_measure`/`structure_audit`/`three_state_survey`/`ws_size`），
  并把 §44 的账本**清空**（口径：**剥注释后**判入口 + 必须**真的 require 了**共享闸门）。
  ② **假绿一**：`tools/pack_deploy.js` 的 **BACKEND 清单**里写着 `src/shared/cli_flags.js`（"这个文件要进包"），
  子串判据把它当成"已接闸门" —— 而它**不认未知标志**（实测 `--definitely-not-a-flag` **exit 0** 后照旧跑完校验）⇒ 判据收紧 + 补闸门。
  ③ **假绿二**：`src/core/picks_cli.js` 只在**抬头注释**里写着 `require.main === module`（解释拆分历史的散文），
  字面扫描把它算成"永远接不上闸门的入口" ⇒ 判据改成**先剥注释**（与 `lint` ⑤ 同一课）。
  ④ `picks_core` 的白名单 = `picks_cli` 26 + 本文件 9 + 全仓调用点 = **43 个**（漏一个就挡死一条选股链工作流）；
  行数纪律：`push_core` 贴死容差（并 `let DIR`/`let KEYS` 腾 1 行）、`night_core` 余量 2 ⇒ 闸门折成 1 行。
  ⑤ 实测：入口 **30 个**（剥注释后）⇒ **30 有闸门 / 0 待办**；`--help` 退码全 0、未知标志退码全 2。
  ⑥ 判据：`test_loop_cli.js` **70 项**（+1）· `test_dashboard.js` 521 · `test_loop_calendar.js` 34 ·
  `test_picks.js --fast` **292 项**（动了 `picks_core` 必须跑）· `lint` ✓ · `constraints --check` ✓ · `npm run check` **退出码 0**。
- **N247（把**真打上游的那一批**全接上闸门：`src/fetch/*` 13 个入口 + 「还欠多少」写成唯一账本；2026-09-30）**：
  ① N246 只接了"环路自己会发命令"的 6 个；全仓还剩 25 个没闸门，最危险的是 **13 个 `src/fetch/*`**（一律真打上游）。
  ② 每个入口在 `require.main === module` 块里**第一件事**接共享闸门（`KNOWN` **宁松勿严**）；**必须在块内** ——
  这些文件同时被收盘链 `require`，在模块顶层判 argv 会拿父进程的参数去拒。每处 +2 行，都在容差内。
  ③ 守卫（`test_loop_cli.js` §44）：覆盖率 + **真 spawn 全量 13 个**（`--help` 全 0、未知标志全 2、零上游请求）+
  **待办账本**（源码里"既没闸门又不在账本里"的入口 = 0，反向也钉着 ⇒ **新入口不登记就红**）。
  ④ 实测：31 个 CLI 入口 ⇒ **18 有闸门 / 13 待办**；`AGENTS.md` 的 `check_requires` 记账 **224/406 → 225/425**。
  ⑤ 判据：`test_loop_cli.js` **69 项**（+3）· 受影响套件全绿 · `lint` ✓ · `constraints --check` ✓ · `npm run check` **退出码 0**。
  ⑥ **还剩 13 个待办**（`src/core/` 5 · `src/server/` 5 · `scripts/` 3），危险度最高的是 `alerts_server`（真推送）与 `picks_*`。
- **N246（CLI 入参闸门成为**共享唯一实现**：环路能自己发的每条命令，目标脚本都要「认得就做、不认得就拒绝」；2026-09-30）**：
  ① **起因**：N245 那次误跑（`--help` ⇒ 静默跑整套上游回填）往前推一格 —— 盘完全仓 **31 个** CLI 入口：
  **29 个不认未知标志**。环路是无人值守的：它自己拼 argv、发出去、按退出码判定 ⇒ 目标脚本"尽力而为"地错解时，
  **一件别的事会被记成成功**。
  ② **做法**：新增 `src/shared/cli_flags.js`（**唯一实现**：`checkFlags` 纯函数 + `apply` 打印）——`--help`/`-h` 退 0
  （**先于**其它任何判定）、未知标志退 2、`--x=v` 与 `--x v` 都认；接到**环路能自己发命令的 4 个目标**
  （`archive_roadmap` / `constraints` / `lint` / `assert_counts`），`history_backfill` 也改走它。白名单**宁松勿严**
  （漏一个真标志会挡死工作流）。③ **守卫**（`test_loop_cli.js` §43）：纯函数正负例 + **静态对拍**（`loop_act.js` 里 6 条 CLI
  的标志必须都在目标 `KNOWN` 里、且**表外不许有 CLI**）+ **真 spawn**（6 个 `--help` 全 0、未知标志全 2、
  `docs/roadmap.md` 逐字节不变）。④ 记账：`AGENTS.md` 模块数 95 → **96**、`src/shared/` 6 → **7**。
  ⑤ 判据：`test_loop_cli.js` **66 项**（+3）· `lint` ✓ · `constraints --check` ✓ · `npm run check` **退出码 0**。
  ⑥ **还剩**：31 个入口只接了 6 个（环路会用的）；**13 个 `src/fetch/*`**（真打上游）在最危险的下一批。
- **N245（⚠ 我误跑了一次上游回填 —— 顺带修掉「`--help` 就是开闸跑真活」+ 等号参数被静默丢掉；2026-09-30）**：
  ① **事故（如实记，04:09）**：为看用法敲了 `node src/server/history_backfill.js --help`，而旧实现**不认未知标志** ⇒
  `--help` 被静默忽略、按"没给标志"走**默认全量回填** ⇒ 真抓上游并写盘；管道里的 `Select-Object -First 20`
  （本仓点过名的手滑陷阱）在第 20 行掐断了它 ⇒ 处理完 **3 个存档日**后退出码 1。
  **影响（实测）**：`20260906.json`（非交易日 ⇒ 仅更新覆盖元信息）、`20260907/08.json` **各回填 135 只**
  （行覆盖 **791/929 → 926/929**，`flowMissing:0`）；上游约 **270 次请求**（当时健康面正报东财限流，R6 的老纪律本是"不为陈年缺口打上游"）；
  环路侧**没有**变化（再跑 `--dry` 仍 8 条诊断、观测行仍「资金流缺口 3 天」）。**处置：不回滚**（数据只走生成器、幂等，写出来的是更完整的存档）。
  ② **修法**：`--help` 退 **0**、未知标志退 **2**，两者都在**抓取之前**停住（不抓取、不写盘）；与 N232 的 `close_chain --only=` 同一族。
  ③ **同批抓到的第二个真缺陷**：环路传的是 `--days=7 --conc=2 --pace=400`，而旧解析**只认空格形式** ⇒ 三个参数**全失效**：
  临时数据根实测 `--flow-gap --dry` 等号形式「存档 **21** 个 | 并发 **4**」vs 空格形式「存档 **7** 个 | 并发 **2**」⇒
  R6 的"温和档"**从来没生效过**。⇒ 解析器**两种写法都认**。⚠ 该文件改前正贴容差上限（589+5=594）⇒ 折行腾空间，改完 **586 行**。
  ④ 判据：`test_loop_calendar.js` **34 项**（+2：等号/空格同效、`--help`/未知标志的退出码与"不写盘"）· `lint` ✓ · `npm run check` **退出码 0**。
- **N244（我自己加的那条守卫**偶发红**：判据「读一次就定生死」、detail 还看不出是哪儿不过；2026-09-30）**：
  ① **起因**：本轮 `npm run check` 红 1 项 = N238 加的那条守卫（坏键文件 ⇒ 重建 + `.bad` + 不留 `.tmp*`），
  而它的 detail 只印目录清单（`.bad` 在、`.tmp` 没有）⇒ **看不出**失败的是「新键长度 65/32」还是别的。
  ⚠ 要紧的是 `npm run check` 是 L3 的唯一判据 ⇒ **偶发红门 = 随时可能把好改动回滚掉**（N238 的理由轮到守卫自己）。
  ② **先量再动**：定向压测 **200 次**同段逻辑 ⇒ **0 次不满足**；单跑该套件 ⇒ **521 项全通过** ⇒ 时机/环境类偶发
  （Windows `rename` 被 AV/占用短暂挡住），**不是**判据算错，也没有 `push_core` 侧新缺陷 ⇒ **产品代码不动**。
  ③ **修法（只改守卫）**：判据**轮询到位**（≤20 × 50ms = 1 秒，`Atomics.wait` 同步等待）；detail 逐项印
  （目录 / 新键长度 / `.bad` / `.tmp` / err）。**判据一个字没放松** —— "读一次就定生死" → "给它一秒到位"。
  ④ 判据：`test_dashboard.js` **521 项**（detail 含 `新键长度=[65,32]`）· `npm run check` **退出码 0**。
- **N243（链的三条规则要说清「能判什么、不能判什么」：不许把**观测不到的成因**写成结论；2026-09-30）**：
  ① **起因**（把 RULES 表逐条读了一遍）：`chain.product-missing` 的证据写「这些步骤本轮**大概率报过 error**」——
  环路**没有**链的运行结果（观测面只有产物 mtime）⇒ 那是猜的，读的人会去翻一场不存在的 error；
  `chain.step-lag` 写「专抓『链跑过了但某步**被静默跳过**』」—— 只写了两种成因里的**一种**（另一头是"跑了但没落盘"）。
  同族的 `why` 也不一个口径：`chain.product-stale` 的「= 该步被守卫跳过**或**失败」是**好范本**，
  而 `step-lag` 只有「掉队」、`product-ancient` 只有「严重超期」—— `--dry` 的计划行**直接印它们**。
  ② **修法**（只改措辞与 `why`，判据/等级/动作一个没动）：三条规则统一成「**发生了什么 + 循环不知道什么**」；
  证据里明写观测边界（"循环看不到链的运行结果，要看 error 得去读链自己的输出"）。
  ③ 判据：`test_loop_cli.js` **63 项**（+3，每条先确认该规则真被触发，并**拒绝旧文案**）· 其余 10 套全绿 ·
  `lint` ✓ · `npm run check` **退出码 0**。
- **N242（读数缺一半 + 说法不对框：`server.stale` 只点名一个、`flow.carried` 的动作 `why` 指错方向；2026-09-30）**：
  ① `server.stale` 的标题写「**2** 个源码文件比它新」，而观测行与证据**都只点名一个**（N233 的 `newest`）⇒
  真数据里另外那个（`src/server/close_chain.js`）读不到，运维也就判断不了"重启会换上什么"。
  修法（`loop_observe` **行数不变**，241 = 基线 + 容差 5）：扫描时记 `acc.newerList`（mtime **新→旧**、最多 5 个），
  观测返回 + `loop_obs_facts` 投影各加 `newerList`；规则证据与 `--dry` 观测行**逐个点名**，清单被截断时报
  「另有 N 个未列出」，**拿不到清单的老观测退回 mtime 口径**（判不了不声称点过名）；`server{…}` 形状契约同步。
  ② `flow.carried` 的动作 `why` 写「**口径问题**需要判断」，而它自己的证据（两种 warn 分档）都写
  「当天**确实没取到真资金流**（与是否交易日无关 ⇒ 查上游/降级链）」⇒ 读计划的人会去查**口径**而不是**上游**。
  改成与证据同框（上游/降级链 + 没有确定性修复器），**非交易日仍不发动作**（N11 不变）。
  ③ 判据：`test_loop_cleanup.js` **41 项**（+1）· `test_loop_cli.js` **60 项**（+4）· 其余 10 套全绿 ·
  `lint` ✓ · `constraints --check` ✓ · `npm run check` **退出码 0**。
- **N241（同一步的产物**两端**都要报：不然分不清「整步没跑」与「跑了一半」；2026-09-30）**：
  ① **起因（我先读错了）**：`chain.product-stale` 的证据只有 N234 那句「最旧：`picks_data.js`」⇒ 我把 3.1 天读成"整步没跑"；
  真相是**跑了一半**：`picks_data.js` 3.1 天（09-27 01:01 本地）而 `picks_log.json` 1.5 天（09-28 15:38 本地）⇒
  **上一次跑写了日志、包没落盘**（差 1.6 天）。证据少一端，读的人只能猜。
  ② **先量再改（并否掉自己的假设）**：原打算加"链少跑一天"规则 —— 实测 `picks_log.json` 最后一天 **20260928**、
  `calBoundary=20260928`（`gen=2026-09-28T15:41`）；可判范围内逐日核过（09-22/23/24/28 交易日且都有、09-25/26/27 非交易日且都没有）
  ⇒ **零缺口**；最新存档日 09-29 **在日历边界之外 ⇒ `isTradingDay` 返回 `null`（判不了）**，与 `flow.carried` 同一口径。
  ⇒ "少跑一天"**不成立**，那条规则没做。⚠ 我第一个探针把 `null` 用 `!!` 变成了 `false`，差点写出"09-29 非交易日"这个反方向的假结论。
  ③ **修法**：`loop_diag_rules.js` 新增纯函数 `stepEnds()` / `stepEndsText()`（只用 obs 里已有的
  `items[].products[].{name,mtime}` 与 `obs.now`，**不新增观测字段**），`chain.product-stale` / `-ancient` 两条证据都报两端；
  `spread ≥ 1 天` 才多说「**跑了一半** ⇒ 查落盘/导出那一段，不是「整步没跑」」；拿不到 `products` ⇒ 退回 N234 文案、不猜。
  ④ 判据：`test_loop_cli.js` **56 项**（+2，含两条负向）· 其余 11 套全绿 · `lint` ✓ · `npm run check` **退出码 0**。
- **N240（「等不出来」也要出现在**运维的第一步**：`--dry` 的计划行 + 证据包的候选动作行；2026-09-30）**：
  ① **起因**：N237 把那句事实加进了 `--status`，而运维的第一步是 `--once --dry` 看诊断与计划 —— 那一面只印
  「产物超期 = 该步被守卫跳过或失败」⇒ 读的人以为"现在真跑就能补上"，真跑一轮还是 SKIP（白费一轮 + 一轮台账）。
  **同一份台账里的事实，出现在没人读的那一面等于没有。**
  ② **修法**：新增 `loop_diag.clockStuckNotes(issues, ledger)`（导出、可单测）—— 判据仍走 `loop_ledger.clockStuckFacts()`
  （**唯一实现**），把同一件（`action` + `args.step`）的事实**追加到该动作的 `why`**；`diagnose()` 排序前调一次。
  `plan()` 原样透出 `why` ⇒ `--dry` 计划行立刻生效；`loop_brief` 的「候选动作：`X`（why）」⇒ 证据包同步带上。
  **等级 / 动作 / 条数一律不改。**
  ③ **空转防线**：`clockStuckNotes` 返回贴上几条；守卫先确认夹具真触发了 `chain.product-stale`；别的 step / 无台账 ⇒ 原文不变。
  ④ 判据：`test_loop_cli.js` **54 项**（+2）· 其余 11 套环路全绿 · `lint` ✓ · `constraints --check` ✓ · `npm run check` **退出码 0**。
- **N239（「自动修复已证明无效」也要有证据：**一次都没跑过**的那条改口说「从来没跑过自动修复」；2026-09-30）**：
  ① **起因（实测，真台账第 47–49 轮）**：两个面都写着「连续 ≥3 轮未消（自动修复已证明无效）」，而 `flow.carried`
  的候选动作**只有** `agent.dossier`（要人/agent 动手），窗口里执行记录**全是 `pending`**（没配 `--agent-cmd`）
  ⇒ **一次都没跑过** —— "无效"与"没跑"是两件事，给运维的下一步也不同（前者"别重打"、后者"配 `--agent-cmd` 或自己动手"）。
  这是 N171 的**下一格**：N171 只堵了"连候选动作都没有"的 id；这一格是"**有**候选动作，但一次都没执行"。
  ② **判据（只用记录里已有的字段）**：候选动作 ← `issueDetail[].actionIds`（N107/N131 起每轮都写）；
  执行 ← `executed[]` 的 `action`+`status`+**`from`**（那条执行替**哪个** issue 做的 ⇒ 防"同一个动作替别人跑过"当证据）。
  ⇒ `attempted:true` / `false` / `null`（**判不了**：老记录没有 `actionIds` ⇒ 照旧说老话，不猜）。
  ③ **三处说法**：`repeats()` 每项带 `attempted`/`actionIds`，合成条目 `loop.repeat:<id>` 在 `false` 时改说
  「不是「自动修复无效」，是「没有自动修复」」；聚合面**分两组**；`--status` 两组各有标题与明细、
  `--status --json` 的 `repeats` 项带新字段（`note` 同步）。**等级 / 动作 / 连续轮数一个没动。**
  ④ 真台账前后对照：改前「1 项连续 ≥3 轮未消（自动修复已证明无效）」⇒ 改后「…但**从来没跑过自动修复**
  （flow.carried：候选动作全是 agent/人工类…）」＋明细点名 `agent.dossier`；人看面不再出现那句假话。
  ⑤ 判据：`test_loop_cli.js` **52 项**（+5：四桶 + 聚合分组 + 两条端到端真 spawn 正负）· 其余 10 套环路全绿
  （58 / 81 / 97 / 111 / 76 / 100 / 31 / 25 / 32 / 40 / 80）· `lint` ✓ · `npm run check` **退出码 0**。
- **N238（`init(dir)` 是个空操作：键文件恒用 `DATA`、还被非原子写；全门那次偶发红就在这条路径上；2026-09-30）**：
  ① **风从哪儿来**：本轮 `npm run check` **第一次退出码 1** —— `assert_counts.js` → `test_data_state_counts.js` ③部署口径，
  子进程崩在 `push_core.jwt()` 的 `crypto.createPrivateKey`（`asn1 encoding routines::not enough data`；
  栈 `push_core.js:138` ← `test_dashboard.js:1867`）。**为什么它算环路的事**：`npm run check` 是 L3 的**唯一**判据，
  门一红 R3 就**回滚真代码** ⇒ 一个偶发的环境性红门 = "好改动被回滚"，是运维 agent 最该堵的那类不确定性。
  ② **先量再动、如实记**：定向复现 **3 次**（`three_state_survey.js --suites=test_dashboard.js`）全绿、全门第 **2** 次 **exit 0**
  ⇒ **这个 flake 没抓到根因**（不写成"修好了那个 bug"）。但顺着栈读代码抓到一条**可证的真实缺陷**。
  ③ **缺陷（改前实测）**：`let DIR = DATA` + `init(dir){DIR = dir}`，而 `KEY_FILE()` 恒用 `path.join(DATA, …)` ⇒
  **`DIR` 全文件没有读者**。探针（`DSH_DATA_DIR=<A>` + `init(B)`）：`KEY_FILE()` 落在 **A**、B 是空的、A 被写入键文件。
  ⇒ 测试里那句「用临时目录，**避免污染工作区密钥**」是**假的**；该文件被**所有进程共享**（测试 + 跑着的服务）
  而写它用**非原子** `writeFileSync`（"正好在写"的读者看到半个文件）；读到坏件时还会把**共享的**生产键 `rename` 成
  `.bad`（所有订阅要重订 —— 一次读坏变永久损失）。
  ④ **修法（`push_core.js`，234 → 239 行 = 基线 + 容差 5，零余量）**：`KEY_FILE()` 改用 `DIR`；键文件**原子落盘**
  （同目录 `tmp<pid>` + `rename`）；`ensure()` **复核长度**（短私钥一律重建，别抛看不懂的 asn1 错）。
  修后同一探针：`init(B)` ⇒ 键落在 B、**A 一个文件都没有**。
  ⑤ **留下的一笔账**：asn1 flake 至今仅 1 次（3 次定向 + 2 次全门全绿）—— 本轮是"**把这一类关掉**"
  （半写文件 / 短私钥 / 跨进程共享键文件都不可能），**不是**"证明它不会再红"。
  ⑥ 判据：`test_dashboard.js` **521 项**（+2 守卫）· `test_data_state_counts.js` 三态 **521/521/521** · `test_dashboard_modules.js` 三态 71 ·
  `lint` ✓ · `npm run check` **退出码 0**。
- **N237（「在等时钟」不是免检：**等不出来**的那件，两个面都不许再说「会自己好」；2026-09-30）**：
  ① **起因（实测）**：`--status` 对 `data.chain-step:picks` 一直写「那类**会自己好、不用你管**」，而真台账是
  第 **35/36/49** 轮**每一轮**都被同一条时钟守卫挡下（`未到收盘时间`）、跨 **37 小时**、**全台账一次都没跑成**
  （同窗里 `data.chain-step` 的**其它步**有 `ok`，唯独 `picks` 没有）；同期 `data/picks_data.js` **3.06 天**没更新
  （看板的作战单/面板数据就是它）⇒ 那句「不用你管」是**假的**：根因不是步骤坏了，是**环路不是定时器** ——
  那几轮的运行时刻（本地 13:07 / 13:15 / 02:01）全在它的窗口外，没人在这段时间跑它就一直等下去。
  ② **修法（只加事实、不动分桶）**：新函数 `loop_ledger.clockStuckFacts()`（**唯一实现**）—— 同件 = `action` +
  **结构性的** `args.step`（**不解析 `detail` 里的散文**）、**≥2 轮**、跨 **≥12 小时**、全窗**没有 `ok`**、
  **且最近一轮仍在等**（防永久报警的 §N58 老规矩）。产出三样：`--status --json` 新键 **`waitsClockStuck`**
  （`kind/action/step/rounds/firstAt/lastAt/hours/detail`）、逐条 `waitsClock[i].stuck`、**进 `attention`/`needsHuman`**。
  ③ **两个面都改说法**：聚合句不再无条件说「会自己好」（改成点名 `动作:步骤` + 指路"见下一条"），
  `--status` 时钟明细行加一行「**等不出来**：最近 N 轮（第…；本地 t1 → t2，跨 X 小时）每一轮都没轮上它、
  期间一次都没跑成 ⇒ 去它自己的窗口内（如收盘后）**真跑一轮**」，原因**照抄** `detail`（不另算）。
  ④ **不动的东西**：相位/退出码一字未改（`--once --dry --json` 仍 **退出码 0**、轮记录 `needsHuman` 仍 `false`；
  `loop_phase` 从 `executed` + 阶梯分档派生，与 `attentionItems` 无关）；N105/N121 的不变量逐条仍在
  （只有时钟等待且**等得不久** ⇒ `needsHuman:false`、`attention:[]`、`waitsClock` 仍非空）。
  ⑤ **顺手抓到的第二个缺陷**：`test_loop_docs.js` §5 的契约块提取器窗口**写死 1200** 字符 —— 本轮给清单加键后
  块尾落到锚点后 **1215** ⇒ 解析器返回 **0 个键**、判据红成「文档缺 40 个键」（**指错方向**）。
  改法：读到第一个**完整** `{…}` 为止（上界 4000），**判据一个字没改**，并补负向自测（块推到锚点后 1500 字符仍须读到）。
  ⑥ 判据：`test_loop_cli.js` **47 项**（+6，全真 spawn：正/负/N105 不变量三条端到端）· `test_loop_docs.js` **25 项** ·
  `ledger_facts` 76 / `ledger_view` 100 / `report` 111 / `regressions` 97 / `round` 81 全通过 · `lint` ✓ · `constraints --check` ✓ ·
  `npm run check` **退出码 0**。
- **N236（`loop_diag.js` 的**规则表**整块搬进 `loop_diag_rules.js`：热点文件只许拆分、不许加长；2026-09-30）**：
  ① **为什么不改规则而要搬文件**：`loop_diag.js` 实测 **383 行 = 基线 378 + 容差 5**（零余量），
  而它最常改的正是 **18 条** `RULES`（N234 补一句证据就得折进同一行硬挤）⇒ 拆源文件**不需要任何授权**
  （只有抬基线才需要）；拆完 `loop_diag.js` **383 → 207**（余量 171），新文件 **199 行**（吃全局硬上限 800）。
  ② **move-only 的证明方式**：对**同一份合成 obs**（固定时钟/固定仓库）打印 `RULES` 的**可观测面**
  （逐条 `id`/`level`/`kind`/`tag`/标题/动作 id/证据字段）⇒ 拆前拆后两次都是 `RULES=18 指纹=435c16482c7981f8`；
  正文 177 行原样搬走，只加 `module.exports`（并清掉 `loop_diag.js` 里随之变死的 `healthProbeText` require 与 9 个 `conds` 名字）。
  ③ **守卫必须跟着搬**：`test_loop_docs.js` 的 N211 守卫改成**同时读两个文件** —— 只读旧文件会在新文件里**空转**。
  ③b **全门抓出了两处同形的"静态扫描面"缺口**（只跑 `lint`/`constraints` 看不见）：
  `npm run check` **第一次红 1 项** = `test_loop_safety.js` §12 的 N108 通用不变量（"诊断侧真的收到了闸门状态"）——
  它用正则读 `loop_diag.js` 的**源码文本**，而那句 `gateActions(ctx.gates.violations, ctx)` **随规则表搬走了** ⇒ 判红。
  修法是**把扫描面变宽**（`readdirSync` 出**每个** `loop_diag*.js`，并加 `≥2 个文件` 的下界防扫描面缩水），不是放宽判据；
  同期自查出**第二处（这次没红但已缩水）**：`test_loop_manual_cli.js` 的 N216 清单 `LOOP_SRC` 漏了 `loop_diag_rules.js`，
  而它里面真有 **3 处 `node …js` / 1 处 `npm run`** 字面量 ⇒ 已补进清单。**教训：拆文件要同时问"谁在按文件名读它的字节"。**
  ④ 随之同步 `AGENTS.md` 的机械数字（**运行模块 94 → 95 · `src/core/` 55 → 56 · Loop 家族十九件 → 二十件 ·**
  `check_requires` **219/399 → 224/406**）；记账前用 `archive_roadmap.js --keep=36 --apply` 把主文件
  **1478 → 1196 行**（8 节进 `2026-Q3-9.md`），否则新节会被 `roadmap-bloat`（1500 行）挡下。
  ⑤ 判据：`lint` ✓ 6 条 · `constraints --check` ✓ · `test_loop.js` **58 项** · `test_loop_docs.js` **24 项** ·
  `test_loop_safety.js` **80 项**（含修好的 N108）· `test_loop_manual_cli.js` **31 项** · `--dry` **退出码 0** · `npm run check` **退出码 0**。
- **N235（真跑一轮去验 N234，撞出**另一条红门**：`ws-size` 那个数被「每天的正常增长」顶穿；2026-09-30）**：
  ① **验成了**：`data.chain-step [picks]` 在**收盘前**跑 ⇒ 步骤自报 `SKIPPED 未到收盘时间` ⇒ 环路记 **`pending`**
  （「自报 SKIPPED ⇒ 产物没动，在等收盘，记 pending 不计成功」），汇总面按 N105 说「**在等步骤守卫放行**…那类会自己好、不算需要人工确认」
  ⇒ **不是 failed** ✓（N234 计划的动作不会把轮次判红）。
  ② **撞出的真问题**：同一轮多了 `[blocker] gate.red`：「`[文档数字/ws-size] AGENTS.md 写 844，实测 857（超出容差 ±12）`」⇒ `blocked`/退出码 4。
  根因是**claim 的设计与它自己的说明打架**：`AGENTS.md` 写着「这组数每天都在变…**不抓每天的正常增长**」，而带宽 ±12、实测增长 ≈ **+13 文件 / 3 天**
  （`b4efe35` 之后没再更新）⇒ **每 ~3 天必红一次**；本轮还精确到 1 个文件：上一轮全门绿（≤856），**我自己的真跑写了 `data/loop_briefs/round-49.md`** ⇒ 856 → 857 顶穿。
  修法（本轮做的那一半）：`AGENTS.md` 的两个数改成实测值（**844 → 857**、**163 → 164**）——claim 的判据就是"文档数 == 实测"，改文档**不动任何基线** ✓。
  **留给人拍板的那一半（本轮不动）**：这条 claim 该盯什么 ——
  (a) 维持现状：每次漂出带宽就改文档数（**每 ~3 天一次**的活；不改的话，环路每次真跑都会被这条 **blocker 挡成 exit 4**，且它挡的正是"环路自己"）；
  (b) **我的建议**：把靶子换成**不随数据逐日增长**的数 —— 代码文件数 `283` / 代码 MB `8` / 非源码占比 `95`%，把"总文件数/总 MB"降为 **note**；
      它同样抓"口径被悄悄换掉"（`data/` 若被算进代码侧，代码文件数会立刻跳），但不会被日常增长顶红；**代价 = 改一条门禁的定义** ⇒ 按红线先问人；
  (c) 只留 note、取消这条 claim —— 丢守卫，不建议。
  证据：`node scripts/ws_size.js` ⇒ 857 文件 / 164.12 MB（非源码 574 / 156.07 MB = 95%；其余 283 / 8.05 MB）；
  `constraints --check` ✓、`lint` ✓；真跑那轮台账第 **49** 轮的 `issues` 含 `gate.red`。
- **N234（`chain.product-stale` 取「一步的**最新**产物」⇒ 同段里旧的那个**永远不被点名**；2026-09-30）**：
  把 `STEPS` 里每一步的**每一个**产物的 mtime 逐个量了一遍（不只是"每步一个数"）⇒ `picks` 一步**内部跨度 1.61 天**：
  `picks_data.js` **3.03 天**（`meta.gen` 09-27 00:55+08；**看板的作战单/面板数据就是它**）而 `picks_log.json` 1.42 天（天天被写）；
  其余 12 步跨度全 0.00。而 `obs.products.items[picks].ageDays` 报 **1.4**（旧实现取 `max`(最新)）⇒ `stale=[]`、`lagging=[]`
  ⇒ **一条 `chain.*` 诊断都没有**：规则标题写着「链实际上没在跑」，却漏掉"**一段里有成员在动、另一个早死了**"这一种。
  修法（`loop_observe` 里全折进**同一行**：241 行 = 基线 236 + 容差 5，零余量）：`ageDays` 改取**最旧**产物（"全部产物都新才算这一步新"）+
  新增 `oldestKey` 点名；`newest` 留给 `lagDays`；`loop_diag` 证据补「（最旧：`<产物>`）」（382 → 383 = 基线 + 容差 5，也零余量）。
  实测（真仓库）：`picks.ageDays` **1.4 → 3**、`oldestKey=picks_data.js`、`stale=["picks"]` ⇒ `--dry` 多一条 `[warn] chain.product-stale`、
  计划多 **`data.chain-step [picks]`**（**既有生成器** ⇒ 下一轮真跑自己补上）。
  ⚠ 随轮记账的生产症状：`picks_data.js` 已 3.03 天旧而日志天天动 ⇒ 最可能"日志写了、包没写成"（该步峰值 2.5–2.9GB，OOM 会杀进程；日志先落盘、包后导出）；
  本轮**没有**手动跑它（修好判据后环路会计划出来）。
  判据：`test_loop_cleanup.js` §10 两条（真临时根 + 真实 `STEPS` 产物名 + `utimesSync`：3.4 天/0.1 天 ⇒ `ageDays≥3` + `oldestKey` 点名 + 进 `stale`；
  负向：都新鲜 ⇒ 不进）⇒ 套件 **38 → 40 项**。⚠ 加字段又被两道既有机器门当场抓住并各补一处（本会话第三例）：
  `test_loop_docs` §7 的 `obs` 形状契约（+ 夹具 `base139`）与 `loop_obs_facts` 的**投影白名单**（不补就"记录了读不到"）。
- **N233（`server.stale` 只说「N 个文件比它新」，**不点名是哪个**；2026-09-30）**：
  第 189 轮改了 `src/server/close_chain.js`（N232）⇒ 服务进程起于 07:04:29Z ⇒ `server.stale` 如实报「跑着的服务是旧代码」✓；
  但想确认**是哪个文件**时发现三个面**都只给个数**：人看行、`obs.server = {…, codeFiles, newer, newestMs, stale}`、规则证据（只有 mtime）
  —— 读者得自己把 `server.js` + `src/**` 逐个 `statSync` 翻一遍（实测我就是这么干的）。这正是本会话反复修的「读数带身份」那一家
  （N219/N222/N227/N228），而且是**判"要不要重启服务"时唯一需要的那条信息**。
  修法（**行数不变**，三处都改在同一行里）：`loop_observe` 扫描时顺手记 `acc.newest`（mtime 最大的路径），返回对象与
  `loop_obs_facts` 投影各加 `newest`；人看 `--dry` 观测行与证据包**点名**它。⚠ `loop_diag` 那条规则**不动**（382 行贴死棘轮、零余量），
  它仍只印 mtime —— 身份由另外两个面承担。
  实测（真仓库）：`obs.server = {stale:true, newer:1, newest:"D:\\dsh\\src\\server\\close_chain.js"}`（正是 N232 改的那个文件）；
  人看行「服务 **旧代码**（1 个源码文件比它新：`…close_chain.js`）」；证据包「（服务起于 …；最新改动 `D:/dsh/src/server/close_chain.js`）」。
  判据：`test_loop_cleanup.js` §9 两条（真临时根 + `utimesSync`：`stale:true`、`newer===1`、人看/投影两面都点名最新那个；负向：只有计数/空值/旧文件都判不出）
  ⇒ 套件 **36 → 38 项**。⚠ 加字段被两道**既有**机器门当场抓住并各补一处：`test_loop_docs.js` §7 的 `obs` 形状契约（文档 §七 的 `server{…}` 补 `newest`）
  + 它的自测夹具 `base139`（补同字段）—— "文档与真跑的嵌套形状逐层对拍"那道门在起作用。
- **N232（`--only=`（显式空值）被当成「不过滤」⇒ **静默跑整条收盘链**；2026-09-30）**：
  核「环路印的生成器命令真要能用」时量到：`node src/server/close_chain.js --only=` ⇒ **退出 0 且真从 `[1/13] character` 跑起**（`--only` 末尾缺值同理）——
  即**显式给了 `--only` 却挑不出步骤**时，旧实现当"没有过滤"⇒ 范围**扩到全部**，而链尾 `alerts` 是**会真推送**的那一步；
  与文件顶部那条纪律直接冲突（「拼错的参数**不会**被静默忽略（静默忽略 = 照跑整条链）」，2026-09-27 的 `--help` 事故同形态）。
  ⚠ 如实记：这两次探测**真的执行了链里的步骤** —— `--only=` 那次跑到 `character` 成功（刷新了 `data/character_data.js` mtime）、其余按守卫 SKIPPED；
  `--only=alerts` 那次**无可观测变化**（`alerts_log.json` mtime 与末条 ts 未变 ⇒ 没推送），`picks/sectors/market_latest` 未动。
  `character` 是既有生成器的一步（环路自己也会跑）⇒ 不是手改数据，但这是我的操作失误（探针不该跑真步骤）。
  修法（`selectKeys()` 2 行）：显式给 `--only` 而**挑不出步骤** ⇒ **拒绝**（CLI 退 2、明说"那**不是**跑全部"）；只拦 `--only`（`--skip=`/`--from=` 空值只是"少做"）；
  顺带把 `--dry` 分支包成干净退 2（旧写法会以未捕获异常退 1）。**不给** `--only` 仍是原意。
  判据：`test_loop_regressions.js` 两条（真 spawn：`--only= --dry` 退 2 且一步不列 / 不给 ⇒ 列全 13 步 / 只给 bars ⇒ 1 步；纯函数：显式空抛、未给全链）
  ⇒ 套件 **95 → 97 项**。⚠ 两个热点文件都在容差边缘：`close_chain.js` 283 → **288**（零余量，腾行靠并回一条两行 `console.log`）、
  `test_loop_regressions.js` 793 → 一度 806（> 800）⇒ 并回 7 处纯续行（**一条断言都没删**）⇒ **799**。
- **N231（复验诊断用的是 **R1 那次的旧门禁面**：这一轮刚修好的 `gate.red` 仍被算成「还在」；2026-09-30）**：
  `loop_core` 在 R1 跑一次 `probeGate()`（`lint.js --quiet`）放进 `dctx.gates`，而**动作之后**的复验诊断仍是
  `Object.assign({}, dctx, { ledger: led })` ⇒ 门禁面是旧的；`fixer.*` 修的恰恰是那处违例（`loop_diag_actions` 把「roadmap 体量」
  映射成 `fixer.roadmap-archive`）⇒ 这一轮**已修好**的 `gate.red` 在复验里**仍在** ⇒ `countBlockers(diagAfter)`
  （`unactionableBlockers`）与人看那行跟着报高。（**不会**误回滚：代码动作的裁决看 L3 真跑 `npm run check`；坏的是复验诊断的数字本身。）
  修法（一行、行数不变 —— `loop_core.js` 贴死 450 = 基线 445 + 容差 5）：复验诊断重建 `dctx` 时把门禁面**重取一次**
  （`gates: o.probe === false ? null : probeGate({…})`，与 R1 同一个函数/开关）。
  实测（夹具：探针第一次红、第二次绿；动作真改文件 ⇒ `need="code"`）：改前 **探针 1 次 / unactionableBlockers 2**，改后 **2 次 / 1**。
  判据：`test_loop_round.js` 新增一条（`seen231.n >= 2 && unactionableBlockers === 1`）⇒ 套件 **80 → 81 项**；
  ⚠ 该文件贴死 **800 硬上限**（新判据一度到 811 ⇒ 压成行内语句 + 并回两处旧语句，**一条断言都没删**，落 **800 整**）。
- **N230（把两条**僵尸待办**变成可核的东西：`test_cyq` 的 5 处 `skipCheck` 机器钉住 + 「CLI 级虚拟仓库」重新措辞；2026-09-30）**：
  「还剩什么」里两条挂了十几轮、每轮被照抄一遍 —— 僵尸待办本身就是运维 agent 的缺陷。①`test_cyq.js` 的 `skipCheck` 站点实测在
  **733/742/749/859/904** 行，而 `!CHROME` 闸门就在**733** ⇒ 5 处**全在手工 `--browser` 档**、非浏览器跑法一条都不跳（这正是
  `test_cyq` 三态 **198/198/198** 的原因）⇒ `test_data_state_counts.js` 加静态守卫（站点必须全在闸门之后 + 负向合成"闸门前有站点"必须判 false）
  ⇒ 该套件 **19 → 21 项**，**划掉这条待办**。②「CLI 级虚拟仓库」把"整条链"拆成可指认的几段逐段核：真 git 路径往返+事务（A4 自检 19 项，
  由 `test_loop_safety` §14 在门里真 spawn）· 真 git 临时仓库端到端回滚（`test_loop_report` §N43）· 整轮编排（`test_loop_round` 虚拟仓库）·
  真 spawn CLI 面（`test_loop_cli`）· 三态数据（25/25 一致）⇒ 剩余缺口只有一句「整条链在**一个真进程**里跑真 `npm`/`git`」，
  边际覆盖小（被四段夹紧）、代价大（分钟级 + 复制仓库 + 抖动），而本仓已明确把真 git/npm 从离线套件分出去（§0c）
  ⇒ **重新措辞**为「只有出现『只在整链上才暴露』的缺陷时，才按 N133 的办法挂进某个套件」。
  ⚠ 这条是**运维 agent 的判断**、不是用户拍板 —— 用户若要那条整链测试，直接说即可（范围 = 临时仓库 + 一次真门）。
- **N229（L3 的 `npm run check` 必需**开着 shell** —— 否则**只有 Windows 断、CI 照绿**；2026-09-30）**：
  顺着"验证阶梯里哪一条从没被真跑过"查：L3 是 `ctx.run(gateCmd, [], { cwd, shell: true })`，而**所有**套件给的
  `gateCmd` 都是 `"node fail.js"` 这类**假门**（§N43 就是）⇒ `shell` 这个选项**从没被验过**。实测（win32）：
  `execFileSync("npm", ["--version"])` **不开 shell ⇒ `spawnSync npm ENOENT`**；开 shell ⇒ `npm 11.19.1` ✓。
  ⇒ 删掉 `shell: true` 会**只有 Windows 本机断**（Windows 上 npm 是 `npm.cmd`），CI 跑 Linux 照绿（与"本机绿、CI 假绿"同一个坑的反面）。
  修法：不改代码（本来就在），**加门**——用假 `run` 调 `verifyGate()`，要求 (a) **原样**跑 `npm run check`（cmd 逐字相同、`args` 为空、
  不自己拼命令清单）；(b) `opts.shell === true`；外加**前置实测**（不开 shell 确实 ENOENT、开 shell 能跑；非 Windows 记「判不了」）。
  判据：`test_loop_safety.js` §16 新增两条 ⇒ 套件 **78 → 80 项**。
- **N228（同一把锁，**两个面各说各话**：`--status` 仍断言「有人正在跑」，而拒绝理由已经改口；2026-09-30）**：
  N227 只改了 `acquire()` 那一侧；把**同一把锁**的另一个面照一遍（构造心跳 12 秒前 / 2.5 小时前 / 读不出来三把锁实测）⇒
  `--status` 的人看行**三种都写**「并发锁：**有人正在跑**」（只有括号里的心跳时间不同），与拒绝理由「判不了…」**互相矛盾**；
  机器面更薄：`lock = {exists, holder, alive, path, text}` —— 只有 `alive:true` + **原始 ISO 心跳**，读 JSON 的 agent 要自己拿阈值比一遍（第二份判定）。
  修法（同一份实现喂两个面）：`lockFacts()` 增 `liveness: lk.livenessOf(holder)`（`{bucket,ageMs,text}`，与 N227 拒绝理由**同一个函数**）；
  人看行按三档分开说（fresh ⇒「有人正在跑（心跳 12 秒前）」；stale/unknown ⇒「**判不了它还在不在跑** —— pid 仍占着，但心跳已停 …」，并给 `--break-lock`）；
  `--status --json` 的 `note` 补上 `lock.liveness` 说明。
  判据：`test_loop_safety.js` §13 那条 N127「两面都看得见这把锁」的断言**写死了**「有人正在跑」（而它那把锁的心跳是 30 小时前 ⇒ 正是 stale）⇒
  改成按分档判 + 加一条（30 小时前 ⇒ 判不了 + `bucket=stale` + `ageMs>2h`；新鲜 ⇒ fresh；**读不出来 ⇒ 机器面不带 `liveness`**；负向：无 `liveness` 的载荷判不出分档）
  ⇒ 套件 **77 → 78 项**。
- **N227（并发锁拒绝开跑时**断言「另一个实例正在跑」**，而心跳（唯一的证据）不参与判定；2026-09-30）**：
  `loop_lock.js` 的判定链是 `pidAlive(pid)`：**pid 上有进程** ⇒ 直接拒绝，`why` 写死「另一个实例**正在跑**」，
  而 `heartbeatAt` 只印绝对 ISO。问题是 `pidAlive` **只能**证明"那个 pid 上有个进程"—— **pid 会被复用**，
  卡死的实例也照样占着 pid ⇒ 运维在"等它"与"`--break-lock`"之间二选一时读到的是**被当成事实的推断**
  （N219/N222/N225 同族：拿到了"看起来像结论"的东西，却不说"判不了"）。
  修法（**只改说法，不改任何决定**）：新增 `heartAge()` / `livenessOf()`（`fresh` ≤2h / `stale` >2h / `unknown` 心跳读不出来，
  年龄给人话），`holderText()` 的心跳带上年龄（`--status` 与接手告警同源受益），`acquire()` 的拒绝理由按三档分开
  （fresh ⇒「正在跑（心跳 12 秒前）」；stale ⇒「pid 仍占着，但**心跳已停 2.5 小时前** ⇒ **判不了**」；unknown ⇒「心跳读不出来 ⇒ **判不了**」，
  后两档明写**要人看** + `--break-lock`）。⚠ pid 活着仍**一律拒绝开跑**，阈值**不触发任何自动接管**（判不了就宁可要人看不改）。
  判据：`test_loop_safety.js` §13 加 4 条（**73 → 77 项**：三档分档 + `heartAge` 的 `null`；stale 仍拒绝且不动锁且 `why` 含「判不了」+`break-lock`；
  **负向**旧文案判不出分档；**端到端真 spawn** stale 锁 ⇒ exit 4 + 判不了 + 小时前，且不再出现「正在跑」）。
- **N226（环路自己的注释里抄着「31 条命令」，而 `loop_verify` 明说**不许写死**；2026-09-30）**：
  `loop_verify.js` 自己的注释写着「条数见 `package.json` 的 `scripts.check` —— **不写死数字**：它已经漂过三次（15 → 17 → 18）」，
  可 `loop_brief.js` 与 `loop_core.js` 的注释里**各写了一份**「31 条命令、实测 ≈354s」⇒ 下一轮加/减一个门内命令，两处立刻变假话，
  而**没有任何门**（与 N216/N220/N221 同族）。修法：两处改成「条数见 `scripts.check`」（`loop_core.js` **行内改写、行数不变**，它贴死 450）；
  `test_loop_docs.js` §10 新增静态锁：`src/core/loop_*.js`（19 个）里 `\d+\s*条命令` 必须 0 处 + **负向**（改前那两句喂进去必须各命中 1 处）
  ⇒ 该套件 **22 → 24 项**。⚠ 归档区与 `roadmap.md` 的历史节是**快照**、按纪律不改，只有**活的**注释要改。
- **N225（真 git 的**事务**此前没有任何门：`commit()` / `revert()` 只被夹具的假 `run` 覆盖过；2026-09-30）**：
  `loop_git.js` 头注释自称"红线逐条由 `test_loop.js` 与 `loop_a4_selfcheck.js` 断言"，而那份真 git 自检**只覆盖路径往返**（8 项）
  ⇒ `commit()`/`revert()`/`clean` 排除项/**起点脏拒绝**全都没在真 git 上验过，而它们才是"自动提交 + 回滚"真正的危险动作
  （`revert()` 按**整棵树**还原、`clean` 会删文件、提交正文**承诺**可逐个 `git revert`）。
  修法：`scripts/loop_a4_selfcheck.js` 加"真 git 事务"段（`status`/`commit` 的 sha+主题+起点 HEAD 式回滚命令/`revert` 的逐字节与排除项/
  起点脏 ⇒ **一个 git 命令都不发**/`git revert` 互操作/未 gitignore 数据的边界）⇒ **8 → 19 项**（实测 3.7s）；
  `test_loop_safety.js` §14 的门槛从「≥8」提到「**≥18** + 点名 `commit()`/`revert()`/排除项」，**删掉这一段就会红**⇒ 套件 **72 → 73 项**。
  ⚠ 途中把两处环境耦合钉进沙箱：① 本机 `core.autocrlf=true` ⇒ 沙箱 checkout 出 CRLF ⇒ "逐字节"假红（真仓库靠 `.gitattributes` 的
  `* text=auto eol=lf`；沙箱照抄）；② 数据根未被 gitignore ⇒ `clean -e data` 留下 `?? data/` ⇒ `restored:false` —— **如实报"未干净"、绝不删数据**，
  并把它钉成断言。⚠ 顺带纠正一处文档假话：方案 §九 末尾原写「另有一条**不进程 `npm run check`** 的真 git 守卫」——
  N133 之后它**进门**了（**不**动 check 的命令清单，而是由 `test_loop_safety.js` §14 **真 spawn**）。
- **N224（门给的补救命令**可能一节都搬不动**：`--keep=40` 写死，而搬不走的节也占名额；2026-09-30）**：
  N222/N223 改完跑门禁 ⇒ `[roadmap 体量] roadmap.md 已 1522 行 > 上限 1500：先归档再追加 —— … --keep=40`。
  照它跑：`--keep=40` 与 `--keep=39` **都印「没有需要归档的节」**（文件仍 1522 ⇒ 门照旧红），`--keep=38` 才真搬 1 节 / 47 行。
  根因：`keep` 按**全部节**数，而文件开头那个无日期的「结论先行」节（`keepAlways`）**搬不走也占名额** ⇒ 门给的命令可以**空转**。
  ⚠ 顺带第二个坑：用 `| Select-Object -First 8` 看输出 ⇒ PowerShell 提前结束管道、**把 node 掐死在写盘中途** ⇒
  节写进了分片却没从主文件删掉（= 重复）；已 `git checkout --` 还原该分片并重跑干净（归档后该节全仓只 1 份）。
  修法：切节 + `keepAlways` 规则提成纯模块 `scripts/roadmap_sections.js`（`archive_roadmap.js` 是线性脚本，require 即开跑，
  而 `constraints` 的门也要算同一个数），门改成 `adviseKeep(lines, cap)` **按当前节数与体量算** keep（返回"搬得最少"那个）。
  判据：`test/test_constraints.js` §5c 三条（合成行数组上：keep 真能压到上限以下 + 再多留一节就超 + 未超限返回 `null`；
  **负向**：把「全部节数」当 keep 压不下去；**静态锁**：`constraints.js` 调 `adviseKeep(` 且旧 `--keep=40` 字样消失）。
  实测：1522 行 / 40 节 ⇒ `adviseKeep(1500)` = 38；`--keep=38 --apply` ⇒ **1522 → 1475 行**、该节落 `2026-Q3-9.md`（6 节 / 282 行）。
- **N223（门红了一次「解析不出/exit 1」**事后无法归因** —— 三态普查把失败原因吞掉了；2026-09-30）**：
  事故：为 N222 跑 `npm run check` ⇒ **EXIT=1**，`test_data_state_counts.js` 里 `test_picks_split.js` 未生成口径
  「解析不出/exit 1」（本机 66/0、部署 66/0）；单跑该套件 **18/18 全绿**、探针 hammer **36 次**（12 轮 × 3 套）**0 次失败** ⇒ 偶发。
  根因（结构性）：`scripts/three_state_survey.js` 的 `runSuite()` catch 里只回 `{code, out}` —— `e.code`/`e.signal`/
  `e.status == null` 的语义/`e.message`/异常首行全丢；**spawn 层失败**（Windows 偶发 EPERM/EBUSY、被杀、maxBuffer 超限）
  时 `e.stdout`/`e.stderr` 常常是空的 ⇒ 与「套件自己崩了」**长得一样**，只剩「解析不出/exit 1」⇒ 无法归因。
  而这条链路的代价是：门红 ⇒ **环路 R3 会回滚真代码**。修法：`runSuite()` 返回 `why`
  = `[e.code, signal, "exit n"/"没有退出码（spawn 层失败/被杀/maxBuffer 超限）", 异常首行（≤200 字）]`，
  三态普查的坏行（人看 + `--json`）与 `test_data_state_counts.js` 的失败项都带出来（「⇒ 失败原因 …」）。
  判据：`test_data_state_counts.js` 新增一条（拿**不存在的套件**当靶子 ⇒ `why` 非空且点得出是哪一种失败；
  负向：旧形状 `{code,out}` 判 false、带原因的合成形状判 true）⇒ **18 → 19 项**。
  实测 `why` = `exit 1 · Error: Cannot find module '…__no_such_suite_n223__.js'`。
  ⚠ 如实记：那次门红与 N222 的改动**无关**且发生在**提交之前**（没提交红状态）；那次偶发的**第一因仍不知道**
  （36 次 hammer 不复现），本轮修的是"下次红了能一眼归因"。
- **N222（人看面那段输出**既没有时间、也没有观测根** —— 而 `--dry` 什么都不写；2026-09-30）**：
  把"一轮的身份"在三个面之间对拍：记录有 `at`/`dir` ✓、证据包有「生成于 …（观测根 …）」 ✓（实测全仓「观测根」**只出现在
  `loop_brief.js` 一处**）、**人看面**（每轮头部）两样都没有 ✗ ⇒ 而 `--dry` **一个文件都不写**（`npm run loop:dry` 的承诺
  就是不写盘）⇒ 那段终端输出是**唯一留证**：事后看不出什么时候跑的、也看不出看的哪个数据根（`--dir` 一给，一台机器可有好几份根）。
  修法（一行 + 行内注释）：`loop_core.js` 的轮首头部改成 `──── 第 N 轮 ────（<ISO> · 观测根 <dir>）`，
  时间与记录里的 `at` **同一个值**（同一个 `now`）。实测：`──── 第 1 轮 ────（2026-09-29T16:02:27.285Z · 观测根 C:\…）`
  = 本地 `2026-09-30 00:02 +08:00` ✓。
  判据：`test/test_loop_cli.js` §35 三条（头部的时间+根、根**逐字等于** `--dir`、时间与本机时钟 <10 分钟；
  **机器面同一件事**：`--once --dry --json` 的 `rounds[0].at`/`dir` 与头部指同一个值（实测差 1461ms，两次 spawn）；
  **负向**：旧头部 → `null`、错根 → `false`、对根 → `true`）⇒ **38 → 41 项全通过**。
  ⚠ 行数棘轮：`loop_core.js` **450** = 基线 445 + 容差 5 ⇒ **零余量**（第一版带块注释 → 451 被 lint 判违例，压成行内注释）。
- **N221（环路**自己的标志面**没有任何门：`--help` / `KNOWN` / 拒绝信息 / 解析字面量 四方对拍；2026-09-29）**：
  N216 给"环路印出来的**别人的**命令"加了门，可**它自己的标志**没有门 —— 而 `--help` 是运维 agent 的第一眼
  （照抄一个印着却不接受的标志只会得到 exit 2，很容易被读成"我参数写错了"）。逐字对拍四个面实测：
  `--help` 选项列 **30** · `KNOWN` **30** · 拒绝时的「可用：」列表 **30**（`--no-such-flag` ⇒ exit 2）· 解析字面量 **29** + `-h` 别名
  ⇒ **四方一致、无既存缺陷**，但没有任何判据盯着（加标志忘改 help / 改 help 忘进 `KNOWN` 都能静默）。
  过程中吃到两个**假标志**（写进自测）：`--fast`（来自 `--deep` 那行散文里的 `test_picks --fast`）、
  `-run`（来自 `--merge-conflicts` 续行的 `dry-run`）⇒ 正确解析是"**只取缩进 2+ 空格行的选项列**（行首连续标志 token，
  遇说明文字即停）"，不是整行扫 `--flag`。文档面（AGENTS.md / `deploy.md` / 方案 / roadmap）也扫了：3 处命中全是别的命令的
  （`snapshot.js --loop`、`systemctl --no-pager`）⇒ 无真漂移。
  判据：`test/test_loop_cli.js` §34 三条（①help ↔ `KNOWN` 集合完全一致、两侧 ≥25；②「可用：」列表 == `KNOWN` 且解析字面量都在其中、
  `-h` 只在别名两侧、退出码 2；③自测：合成的 KNOWN 外标志必须被抓、**真 help 文本**里的 `--fast`/`-run` 不许被当选项、
  `--deep` 那行只解析出 `--deep`）⇒ **35 → 38 项全通过**。顺带跑 `npm run survey:3state` 复核三态：
  **25 套件 · 三态一致 25 · 不一致 0**（`test_loop_cli.js` 三态都 38/0）。
- **N220（文档管 `--once --json` 顶层叫「退出码的解释」，可它**自己不含那个码**、而且**全仓没有门**核它；2026-09-29）**：
  顺着 N219（退出码的唯一实现）核对方案 §七 那一块时发现两件事：① 它列着
  `{rounds, blocked, unsafe, failed, hardDataFail, ledgerNotWritten, parkedRounds, conflicts}`，**不含那个码本身** ⇒
  想要那个数的人（cron / 外部 agent）只能按那段**散文**自己再实现一遍（`failed || ledgerNotWritten || unsafe || hardDataFail` ⇒ 1、
  `blocked` ⇒ 4）—— 而 N219 刚把这条规则收敛进 `loop_phase.exitCodeOf()`（散文那份就是**第三份实现**）；
  ② 这一块**没有任何机器门**（§5 的 N82 只对拍 `--status --json`；**全仓 `grep hardDataFail test/` 实测 0 处** ⇒ 改键名/加键都静默漂移）。
  修法：`scripts/loop.js` 的退出码输入**只组装一次**（`buckets`，人看面 + `--json` 面共用），`--json` 顶层新增 `exitCode`
  （与 `return` 同一个 `exitCodeOf`）；方案 §七 那一块补 `exitCode` + 说明它是**批级**的（`--rounds=N` 覆盖整批）+ 判据指路。
  实测（`--once --dry --json`）：载荷键 **9 个**；空根 ⇒ `exitCode 0`（真码 0）；同根 `--skip=data.chain-step`（计划挡空而 blocker 还在）
  ⇒ `exitCode 4` + `blocked 1`（真码 4）。
  判据：`test_loop_docs.js` §8 两条（文档清单 ↔ 实际键集**集合完全一致**，两侧 ≥8；解析器自测：缺 `exitCode` 的合成文档必须判出缺键）
  ⇒ **20 → 22 项**；`test_loop_cli.js` §33 加一条（`exitCode` == 进程真退出码，夹具 0 与 4，4 那档还要 `blocked:1`）⇒ **34 → 35 项**；`lint` ✓；`constraints --check` ✓。
- **N219（退出码**在日志里不印**、合成还写了**两遍** ⇒ 上一轮那个读错的「4」事后无法归因；2026-09-29）**：
  起点：`--once --dry --health-session=auto` ⇒ 第 49 轮 · 诊断 6 条（blocker 0 / warn 2 / info 4）· 计划 3 条 `agent.dossier` · 退出码 **0**。
  上一轮我把同一状态的码先读成 0、又"更正"成 4 ⇒ 本轮**四种方法**（`spawnSync` / `cmd` / PS 重定向 / PS 重定向+`--json`）
  与**连续 15 次**探测全部 = **0**（`blocker 0` / `plan 3` 次次相同）；按 `dryWouldBlock` 的契约（判 4 必须 `counts.blocker > 0`）0 才对，
  那个 4 **无法复现也无法归因**（只记了码、没记当时的 blocker 数）。
  由此查出两个真缺陷：① 码的合成在 `scripts/loop.js` **写了两遍**（`--json` 分支 876–877 与汇总 943–944，逐字相同；
  实测 `? EXIT.BLOCKED : EXIT.OK` **2 处**）；② **日志里一个字都不提退出码**（它是 cron/systemd/监控**唯一**读的数）。
  修法：`loop_phase` 新增 `exitCodeOf(buckets)`（失败类 ⇒ 1 优先 / 只有 blocked ⇒ 4 / 都没有 ⇒ 0）与
  `exitReasonOf(code, buckets, stuck)`；两处调用点都改走它；汇总末尾新增 `→ 退出码 N：理由` 一行；
  0 而本批有 `agent-pending`/`start-state` 时理由里**点名**它（"按 N200 有意不判 4" —— 防"0 = 一切正常"）。
  实测：空根 ⇒ `→ 退出码 0：无 blocker、无失败轮、台账都写成了…`；同根 `--skip=data.chain-step` ⇒
  `→ 退出码 4：有 blocker 而这一轮**一个动作都没做成**（含 1 轮 --dry 的预判）—— **不是收敛**…`。
  判据：`test/test_loop_cli.js` §33 五条（8 档分档 · 负向"常态不许报 4"且 `stuck` 喂非数组不许崩 · 单一实现静态锁
  + **负向对照**（旧写法 ⇒ 数出 1 处）· **端到端**印的码 == 真退出码（夹具 0 与 4）· `exitLine` 的空转负向）
  ⇒ 该套件 **29 → 34 项全通过**；`lint` ✓；`constraints --check` ✓。
- **N218（证据包 §三「待人工的命令」把「不是命令的等待项」**整档丢了** ⇒ 交给外部 agent 的那份输入读起来像"没有待办"；2026-09-29）**：
  这轮逐段核对**最近那一份真证据包**（`data/loop_briefs/round-48.md`）：三处旧措辞已被 N211/N213/N215 修掉（属历史留档），
  但 §三 印的是「（无）」—— 而同一份证据包 §二 列着候选动作、台账第 48 轮 `plan` 是 **3 条 `agent.dossier`**
  （`--dry` 复现：6 issues · blocker 0 · plan 3 条 `agent.dossier`，**退出码 0** —— 我上一轮先把这里写成 0、又"更正"成 4，
  两次都错，见 N219 与下面的更正）。
  根因：N113 把「能照抄的命令」与「不是命令的办法/在等谁」拆成两档（`manualCommands` / `manualHints`），
  但**证据包**只渲染命令档（`loop_core` 也只递了 `manual`）⇒ "计划里只有 `agent.*`（未配 `--agent-cmd`）"这个**最常见的等候态**
  在证据包里完全静音（人看面早就两档都印）。同 N150/N186/N202 一课：**人看面有、证据包没有 = 对 agent 等于没有**。
  修法（两处各一行）：`loop_core.js` 增加 `manualHints = actMod.manualHints(plan)` 并把它作为 `hints:` 交给 `dossier()`；
  `loop_brief.js` §三 命令档为空而提示档非空 ⇒ 印「（无**命令** —— 见下面那几条在等谁）」+「另外 N 条**不是命令**的等待项
  （照抄不了，是「办法 / 在等谁」）」逐条列出；两档都空**仍是**「（无）」。
  判据：`test_loop_manual_cli.js` 新增三条（提示档非空 ⇒ 两档都在；**负向**两档都空 ⇒ 不许编"另外 0 条…"；
  ③**接线静态锁** `actMod.manualHints(plan)` + `hints: manualHints` 必须都在 `loop_core` —— 少了它，前两条可以全绿而真证据包照旧是空的）
  ⇒ **28 → 31 项全通过**；`lint` ✓（`loop_brief.js` 187 行未入基线 · `loop_core.js` 445 → 450 在容差内）；`constraints --check` ✓。
  ⚠ **读数更正（N200 的纪律：读数错了要留在账上；同一段被同一轮的我写错过一次，N219 才定案）**：上面那句最初写的是
  "`--dry` 复现：exit 0"，那是**管道造成的假读数**（`node … | Out-String | Select-String … | Select-Object -First 10`
  把 node 的退出码吃掉了）；我随即"更正"成 **exit 4** —— **那次更正本身也是错的**。N219 用**四种方法**
  （`spawnSync` / `cmd` / PS 重定向 / PS 重定向 + `--json`）与**连续 15 次**探测复核：**一律 0**，当时状态
  = `blocker 0` / `plan` 3 条 `agent.dossier`，按 §N200（判 4 必须**有 blocker**）**0 才是对的**；
  那个 4 **无法复现、也无法归因**（只记了码、没记当时的 `counts.blocker`）。
  ⇒ 教训：读退出码要**不带截断**，且**与状态一起记**；补救（日志里印码 + 单一实现）见 N219。
- **N217（`--status` 把「最近 10 轮里 9 轮 `blocked`」**归错因**了 —— 同屏与「只有 3 轮被起点挡下」自相矛盾；2026-09-29）**：
  聚合句只渲染**最近那一轮**（`b1`）的成因，而前半句报的是**窗口内**的轮数 ⇒ 读的人把 9 轮全归到那一个成因上。
  实测（真台账第 39–48 轮）：9 轮 `blocked` 里**起点状态挡下 3 轮**（40/44/48，`droppedByDirty` 2/2/3、`plan` 空）、
  **另外 6 轮**（39/41/42/43/45/47）是"计划里只有 `agent.dossier`、执行全是 `pending`"（等 agent/等开闸）。
  修法：新增 `blockedCause(r)`（`plan` 空+drops>0 ⇒ start；有 pending/deferred/skipped ⇒ waiting；`plan` 空无 drops ⇒ none；其余 ⇒ other），
  聚合句改成**先给窗口内的成因分档（各自点名轮号）、再讲最近那一轮的细节**。
  判据：`test_loop_ledger_view.js` 两条（4 轮两成因各 2 ⇒ 分档必须点名；**负向**：全起点挡下 ⇒ 分档里不许出现「等待型动作」）
  ⇒ **98 → 100 项**，N132/N143/N189/N195 四条老判据在新句形下逐条仍绿。
- **N216（环路**印出来**的命令此前没有机器门：`node …js` / `npm run …` / 关键标志；2026-09-29）**：
  docs 里的命令有机器门（`test_dashboard` §1 抽 `node xxx.js` 逐个查文件），而**环路自己印给人/agent 的命令**
  （待人工清单 / 证据里的"可核读数入口" / 动作的 `cmds`）此前**一条门都没有** ⇒ 改个 npm script 名、挪个脚本、删个标志，
  环路照旧印、照着敲的人撞墙，且没有任何判据会红。实测清点 13 个 `loop_*` 源文件：7 个含命令 ⇒ **4 条** `node <路径>.js` +
  **6 个** `npm run <脚本>`，今天全部命中（无既存缺陷）。
  判据落在 `test_loop_manual_cli.js`（纯函数 `cmdProblems` + 真源码扫描）：① 路径必须存在 ② npm 脚本必须在 `package.json.scripts`
  ③ **真印了**某脚本才核它的关键标志。反空转下界 6/3/4（实测 7/4/6）；负向对照两条（合成源码必须报 3 条 +
  **端到端**：把真源码里那条 `history_backfill.js` 改成 `X.js` ⇒ 当场红并点名）⇒ **26 → 28 项**。
  ⚠ 一个坑：`picks_core.js --promote/--sticky` 的实现在 P2 拆出去的 `picks_cli.js` ⇒ 只扫主文件会**假红**，判据按"脚本+它加载的模块"写。
  ⚠ 顺手核了"step 名写错会不会静默"：`close_chain.js` 对未知步骤抛「未知步骤：…」、对未知标志退 2 ⇒ **响亮失败**，不属静默类。
- **N215（把 18 条诊断规则**逐条读一遍**：两处「判定与数字自相矛盾」+ 一处「同一句建议印两遍」；2026-09-29）**：
  方法：探针把 `test_loop.js` 的 `RULE_CASES` 逐条 `DG.diagnose`，把**人看面真正会印出来的** title/evidence/actions 全打出来逐条读。
  **(1)** `chain.product-stale`/`chain.step-lag` 的**夹具在说谎**：手写 `stale:["sectors"]` 而 item 的 `ageDays`/`lagDays` 还是 0
  ⇒ 印出「板块(sectors) **0 天**（阈值 3 天）」「落后 **0 天**」——判定说"偏旧"、数字说"不旧"；生产侧不会这样
  （`loop_observe` 就是从 `ageDays>=3`/`lagDays>=1.5` 筛的）⇒ 夹具对"生产永远产不出的输入"成立 ⇒ 分类改坏了也照样绿。
  修：夹具改真实形状（5 / 4），并在 `test_loop_cleanup.js` 加「印出来的天数必须 ≥ 各自阈值」判据 + 负向对照 ⇒ **34 → 36 项**。
  **(2)** `health.unobserved` 的 `long` 面是**短文 + HEAL**（同一句建议印两遍，实测三态 `DSH_HEALTH_USER` 各 2 次）；
  ⚠ 第一版"只留 HEAL"会把「门户**不在监听**」也建议去给凭据（该起服务）⇒ 改成**按状态各写一对文案**
  （通 ⇒ HEAL；不通 ⇒ 先起服务、明说"凭据这会儿没用"；没探 ⇒ "判不了是哪一种"再给凭据），判据钉在 `test_loop_manual_cli.js`
  ⇒ **25 → 26 项**、实测 `1/1/1`。十二条环路套件全绿；`lint` 通过；`npm run check` ⇒ exit 0。
  ⚠ 本轮我又踩了"中文串里写 ASCII 双引号"（`node --check` 是判据，这次是改完没立刻跑才漏过去）。
- **N214（同一个缺口事实，两条规则给出**相反的建议**：`flow.missing-old` 把"一只停牌票"也判 warn；2026-09-29）**：
  实测 `20260915（1/792）`（一只停牌票没资金流）在**最近缺口**那条里是 info +「占比 <5% 且 <20 只 ⇒ 不打上游（R6）、无数据可补」，
  而在**较早缺口**那条里是 **warn** + 建议跑 `history_backfill --flow-gap`（停牌票补不到）⇒ **更不可行动的那档反而更响**。
  根因：规模判据（`recentBroad`/`broadGap`）只写在最近那一侧，老缺口用 `gaps.some(不是最近)` 一把抓。
  修法：叶子逻辑进 `loop_diag_conds.js`（`oldGaps`/`oldBroad` + `missingOldTitle`/`missingOldEvidence`，**复用 `broadGap` 唯一实现**），
  `levelOf` 改成"有规模缺口 ⇒ warn，否则 ⇒ info"；证据**逐天**标注「个别票/停牌」还是「**规模缺口**」，
  **只有规模缺口那档才给**补救命令，否则明写"不打上游、backfill 也补不到 ⇒ 只留证"。`loop_diag.js` 仍 383（零行长）。
  判据：`test_loop_regressions.js` 三条（窄/宽/混合 + 负向：同一事实两条规则分档必须一致）⇒ **92 → 95 项**；
  `test_loop_cleanup.js` 那条"证据带补救命令"改用**规模缺口**夹具；`lint` 通过（该文件一度 803 > 800 ⇒ 并回注释落到 794）。
- **N213（`flow.carried` 的证据**自相矛盾**：前脚「日历不可用」、后脚「当天是交易日」；2026-09-29）**：
  真状态实测（`--dry --json`）那条 warn 写着「…判据来源：**日历不可用** ⇒ 无标记 ⇒ 当天**是交易日**却几乎全搬移…」——
  **同一句话里**前面说日历判不了这一天、后面拿"是交易日"当结论。根因：`trading_days.nonTradeOf()` 在"日历知识边界之外"返回
  `{nonTrade:存档自标, src:"日历不可用 ⇒ …"}`（实测日历末日 `2026-09-28`、最新存档 `20260929`），而证据只用
  `isNonTrade(obs)` **二分**（非交易日⇒正常／否则⇒断言交易日），把"判不了"塞进了"是交易日"那一支。
  修法：`loop_diag_conds.js` 加**四档**（交易日 / 日历判非交易日 / 日历判不了但存档自标 / **两边都判不了**）与两段文案，
  判不了那档明说"**是否交易日判不了**"并把判据支持得住的部分说清（全搬移 + `flowSources` 全 none ⇒ 确没取到真资金流）；
  ⚠ 只认**正面证据**：没有「日历：交易日」就不许下那个结论。`loop_diag.js` 贴死棘轮（383）⇒ 逻辑落叶子模块，主文件零行长。
  判据：`test_loop_regressions.js` 三条（分档 6 输入 · 判不了档不许出现「是交易日」 · 负向）⇒ **89 → 92 项**；
  顺手把 `test_loop_calendar.js` N11 真数据那条**标签**改诚实（原文写死"最新存档日是非交易日快照"，而真数据 `nonTrade=false`
  ⇒ 那条其实**无从判**、条件为假就恒过）⇒ 32 项；`lint` 通过；`npm run check` ⇒ exit 0。
- **N212（三态普查**常驻化**：`scripts/three_state_survey.js` + `npm run survey:3state`；2026-09-29）**：
  N190–N209 量"判据的靶子耦合数据/环境"用的手段**每轮都是我临时写一个探针、跑完就删**（N205/N206/N207/N209 各写一个）
  ⇒ ① 结论不可复现，② 重写时**量错过一次**（删了夹具之后拿**空目录**当"未生成口径"，数字全不对）。
  现在：一个常驻工具（口径 = 本机 / 未生成口径(`git ls-files data`) / 部署口径(`pack_deploy.DATA`)），
  `--suites=` / `--bare=` / `--slim=<真部署目录>` / `--json`，退出码 **0 一致 · 1 不一致 · 2 参数错**。
  ⚠ 三条设计细节都是踩过才写进去的：套件名两种写法都认且**不存在退 2**（否则拼错名会被当成"三态都不一致"）；
  夹具数量**在删目录之前**数好（第一版打印 `?`）；默认清单**排除 `test_data_state_counts.js` 自己**（它就是这套口径 ⇒ 递归）。
  **口径只有一份实现**：那个常驻套件改用本工具的 `buildFixture`/`runSuite`/`fixtureFileLists`。
  判据：`npm run survey:3state` ⇒ **25 · 25 一致 · 0 不一致 / exit 0**（≈10 分钟）；负向：**空目录**当部署口径 ⇒ `test_dashboard 519/0 → null/1`、exit 1 并点名；
  `test_data_state_counts.js` 改用共享实现后仍 **18 项全通过**；登记在 `AGENTS.md` §4 命令表与 `deploy/ci.sh` 抬头（**不进 `check`**：10 分钟太贵）。
- **N210（「守卫在十二套里」这句话此前**没人核**，而它已经漂了：实测 10 ≠ 12；2026-09-29）**：
  `AGENTS.md` §0c 写「十二套」（**对的**，目录里正好 12 个 `test/test_loop*.js`），但**本文件 §九**同一句写着「**十套**」，
  且它下面那份枚举真的只列了 10 个 —— 漏的正是 N103 的 `test_loop_round.js` 与 N113/N114 的 `test_loop_manual_cli.js`。
  这个数此前**没有机器门**（`loop-rules`/`loop-phases`/`loop-chain-steps`/`loop-ledger-cap`/`loop-recent-days` 都进了 claim，唯独"几套守卫"没有）。
  修法三件：① 文档改对（本文件 §九 十套 → **十二套** + 补两套进枚举；`test_loop_docs.js` 注释里的「十个」→ 十一）；
  ② 加两条 claim `loop-guards-plan` / `loop-guards-agents` ↔ `loopGuardSuites()`＝`test/test_loop*.js` 的个数
  （⚠ 正则要**锚到那句主张**：本文件别处还有历史 N 条目写着「八套」，那是当时事实、不该被拉平）；
  ③ `test_loop_docs.js` 的 `SUITES` 清单加**闭合面守卫**（注释一直写着"要跟着套件面走"、还承认 N92 漏登记过一次，但**只是注释**）。
  **顺手修掉一个静默通过的洞**：claim 解析器是 `parseInt(...)`，而 `Math.abs(NaN - w) > tol` **恒 false** ⇒ 值解不出来时那条 claim
  **看着像核过了**。加这两条 claim 时当场踩到（文档写的是**中文数字**）⇒ 现在有 `cn2num()` + claim 的 `parse` 钩子，
  且**解析不出来一律报错**（`Number.isFinite` 守卫）。
  判据：`constraints --check` 通过、文档数字自检 **16 → 18 条**；**端到端负向对照**两条 —— 把方案那句改成「九套」⇒ exit 1 且点明「写 9，实测 12」
  （AGENTS 那条仍绿 ⇒ 两条独立）、把 `test_loop_round.js` 从 `SUITES` 删掉 ⇒ `test_loop_docs.js` exit 1 且点明「漏：test_loop_round.js」；
  `test_constraints.js` 补三条负向用例 ⇒ **100 → 104 项**；`npm run check` ⇒ exit 0。
- **N209（壳缓存指纹把**数据根**耦合进了判据 ⇒ 克隆态两条假违例；2026-09-29 —— **N206/N207 那一节把它误判成"要动基线"**）**：
  `scripts/constraints.js` 的 `shellState()` 判「SHELL 条目是不是生成数据」用的是**解析出来的路径**
  （`path.relative(ROOT, p)` 以 `data` 开头），而 `resolveStatic` 跟 `DSH_DATA_DIR` 走（N179）⇒ 数据根被重定向时解析结果落在
  ROOT **之外**：`presets/us_data/futures_data` 三条**混进指纹**、另外 5 条变成「无法静态解析」⇒ 两条**假违例** ⇒
  `constraints --check` 与 `lint` 双双 exit 1 ⇒ `test_constraints.js` 的 N168 对照连锁红 ⇒ 该套件 **97/exit1**（本机 100/exit0）。
  修法：按**仓库自己的 `data/`** 判（`fs.existsSync(<ROOT>/data/<名>)`）—— 发布布局（P4），与数据根被不被重定向无关。
  ⚠ 试过改用 `sw.js` 的 `DATA_FILES` 名单 ⇒ **本体口径立刻红**（那份名单里还有 `quality.js`（在 `src/core/`、属于壳指纹）与 4 个不在 SHELL 里的包）。
  判据：本体口径输出与改动前**逐字节一致**（sha1 `48c9f61a2828`）；两个夹具口径输出也与本机逐字节一致（改前都 exit 1）；
  `lint` 三态 exit 0；`test_constraints` 三态 100/exit0；**负向对照两条（两个口径都跑）**：SHELL 加一条假条目 ⇒ 报"无法静态解析的条目变了"、
  壳文件改内容不升 CACHE ⇒ 报"内容变了但 CACHE 仍是 v62"（都 exit 1，事后当场还原）。
  常驻守卫 = `test_data_state_counts.js` 的 **N209 逐字节守恒**（三态 `constraints --check` 输出一字不差，代价 ≈1s）；
  有意**不**把 `test_constraints.js` 收进三态跑（单次 4.53s ⇒ +13.6s，病根已被精确盯住）。
  三态普查随之首次 **25/25 全一致**；`test_data_state_counts.js` 18 项 / 15.7s → **21.1s**。
- **N207（`test_ai.js` 数据分档：2/3/5 节"上下文不可用"直接崩、第 4/8c 节两处 `skipCheck` 让部署口径少 5 项；2026-09-29）**：
  实测三态：本机 **86** / 部署 **82**（第 4 节日期解析 3 条 + 第 8c 节 `flows_long` 2 条被 `skipCheck` 跳过，而第 5 节
  `if (inList)` 反而多 1 项）/ 未生成 **崩**（第 73 行解引用 `ctx.stocks`，整套件只跑了 9 项）。
  修法：`CTX_NF` 当**闸门值**（上下文可用时为空串 ⇒ `g(cond, CTX_NF)` 放行原判据；不可用时才是理由 ⇒ 判不了也占位），
  `nf2(s)` 给"数据在却坏了"的具体理由；`skipCheck` 全清 ⇒ 三态 **87 项 / exit 0**。
  **负向对照**：夹具里 `daily_bars.js` = 合法空表 + `picks_data.js` = 空对象 ⇒ **21 红 / 67 ✓、零崩溃**、每条红带理由
  ⇒ 证明闸门只在"文件不在"时开（这一跑还抓出我自己两处"只挡 null 没挡 score 缺失"的写法）。
  ⚠ 行数预算：基线 501 + 容差 5 = 506，分档第一版 526 ⇒ 靠"并声明/并注释"压回 **503**（站点数 **99 未变**、零断言删除）。
  两套（`ai` + N206 的静态守卫）都收进 `test/test_data_state_counts.js` ⇒ SUITES 4 → **5**、该套件 9 项 / 耗时 4s → **15.7s**。
- **N205（`test_dashboard.js` 从「数据缺一份就崩」改成「三态同项数」：未生成口径 **0 项 + 崩** → **519 项 / exit 0**；部署口径 514 → 519；2026-09-29）**：
  动机 = N204 结尾点名的那件事（用上它留的 368 行余量）：这套件的判据大量挂在**数据文件此刻在不在**上。实测三态：
  ① 数据未生成（全新 `git clone` 只有 3 个跟踪数据文件）＝**崩**（`ENOENT … fin_data.js`，**一项都没跑**）；
  ② 部署/slim 口径（`pack_deploy.DATA` 里的 10 个数据文件）＝**514 项**（`history/` 段那 5 条整段消失）；③ 本机＝519 项。
  做法（一律「判不了也**登记站点**」：不用 `skipCheck`、不整段 `if` 包住 `chk`，项数与数据状态无关）：
  ① `loadVM` 缺文件 ⇒ 空结构 + 记一笔（此前 load 期就抛 ENOENT）；
  ② 8c `history/` 读取兜底 + 两日对比 5 条站点；③ 8i 回测先查 `daily_bars/character_data/fin_data/h1_data` 存在性
  （原来经 `fresh_require` 崩在 `backtest_core.js:99`）；④ 8m 日线裸 `readFileSync` 兜底 + `ld` 站点；
  ⑤ 8n **35 条**从 `if (ctx && !ctx.error)` 里放出来（`ifOut` 闸门 + `ctxNF/outNF` 附注），三条**静态**守卫提到最前
  ⇒ 数据缺失时它们也**真判**（不再被数据闸门连累）；
  ⑥ 文档命令检查改**静态**分类（名单取 `pack_deploy.DATA`，`isDataRef()`）：不再拿"数据文件此刻在不在"当判据 ——
  **顺带抓到 `docs/deploy.md` 一处真漂移**（`node --check fin_data.js`；P4 后数据在 `data/`，照抄必失败，已改 `data/fin_data.js`）；
  ⑦ 覆盖 4 条 / `h1note` / `5/20/60 日涨幅` / `仅看风险 = C/D` / `全库评估可出信号` 按文件存在性登记。
  判据与数字：三态 **519 项 / exit 0**（此前：崩 / 514 / 519）；25 个套件三态普查 ⇒ **22 个完全一致**，
  仍不一致的 3 个：`test_constraints`（100 → 97/exit1，claim 层、要动基线）、`test_loop_ledger_facts`
  （76 → **崩**：`readLedger` 返回 null 时没兜底，本轮新发现）、`test_ai`（86 → 崩 / 82，待分档）。
  **负向对照**（证明闸门只在"文件不在"时开，不是"坏了也放行"）：`FIN={}` ⇒ 3 条真红；
  `DAILY_BARS={}`（带正确 `module.exports`）⇒ 6 条真红（含回测那三条）。
  `test/test_data_state_counts.js` 收编 dashboard ⇒ 6 项全通过、耗时 **4s → 14.1s**（判定 = 三态项数逐个相等且都 exit 0）。
  ⚠ 一次差点踩到自己：8c 的两条**互斥**站点被我合并成一条 ⇒ 断言站点 554 → 553（`constraints` 的站点棘轮会红）
  ⇒ 恢复 `if/else` 同形（两条站点、运行期仍只计 1 项）。
  `npm run check` ⇒ **exit 0**（31 条命令，实测 349.7s）。
- **N204（拆 `test_dashboard.js`：§8o+§8p 整块搬进新套件 `test_dashboard_modules.js`；2026-09-29，用户授权）**：
  动机：`test_dashboard.js` 贴死长度棘轮（3149 = 3145+5，零余量），而它还要做「数据缺一份也判得了」的分档
  （实测数据未生成态：8 条假红 + 1 处崩）—— 本仓纪律是"热点文件只许拆分"。
  做法：搬**一个自包含的 IIFE**（原第 2458–2831 行：§8o 补盲区四模块 + §8p `picks_regime`/`sentiment_ledger`），
  **逐字照搬、判据一字不改**；它只用到 `fs/path/DIR/chk/section`（逐行扫过：无 `await`、无重型装配）⇒ 新文件把这几样立起来即可。
  数字：`test_dashboard.js` **3149 → 2777**（从此低于基线 3145 ⇒ **368 行余量**）；新文件 402 行；项数对得上
  **519 + 71 = 590**（拆分前 590）。已接进 `npm run check`（31 条命令）与 `deploy/ci.sh`。
  两处基线各记一次（用户授权 + 文档化通道 + 写明数字）：`constraints` 断言站点 dashboard **616→554** ＋ 新文件 **72**
  = **626**（比基线多 10 = N180–N184 那批新增）；`assert_counts` 运行期 dashboard **588→519** ＋ 新套件 **71**。
  判据：两个套件各自全通过；`assert_counts` **26 个套件全部未下降**；`constraints --check` 通过；`npm run check` ⇒ exit 0。
  下一轮：用这 368 行余量做 dashboard 数据分档（loadVM 判定 + 已量出的 8 条站点）。
- **N203（收尾跑**全套** `test_picks.js`（≈21 分钟）：3 条红 —— 两条是**判据的靶子/前提过期**；2026-09-29）**：
  观测量：整套 ⇒ **✗ 3 项 / ✓ 749 项**（最慢三节：12 方法论 372s · 11c 大盘基准 357s · 11i4 非重叠 t 85s）。
  ① `✗ test_dashboard RUNTIME 集含 picks_data.js`：判据在找**手抄副本**（`RUNTIME = new Set([…`），而 **N183 已把那份名单删掉**
  （改成从 `pack_deploy` 的 `RUNTIME_OPTIONAL ∪ NEVER` 派生）⇒ 靶子没了，照它字面"修"会把 N183 删掉的副本请回来；
  改判据盯**派生式**＋ `pack_deploy` 真有 `data/picks_data.js`。② `✗ 多候选下 mr1 的冻结日…`：旧判据要求 `fresh.days === 0`
  （"还没有新样本"），那只在**写下那行那天**成立 —— 今天已有新样本 ⇒ 假红；改成只认**冻结日 ＋ 窗口门槛**（窗口不足 ⇒ passed 必须 false）。
  ③ `✗ 数据包体积可控（< 214KB）｜ 220 KB`：**真增长**（面板 560–575 天、长历史 640 根），分块实测 `split` 31.3KB · `leftside` 27.2KB ·
  `tracks` 19.8KB · `promotion` 18.4KB · `ledger` 17.7KB · `ic` 8.8KB… 文件 224,986 B —— **用户 2026-09-29 拍板按既有惯例上调到 224KB**，
  已落地（阈值 214→224 + 分块实测理由进断言，行数仍 4115=上限；`--only=11` 60 项）。同一轮用户还**批准拆 `test_dashboard.js`**
  （拆完跑一次 `npm run constraints:update` 记新基线）—— 下一轮做。
  判据：`--only=10` 25 项 · `--only=11i5` 13 项 · `npm run check` exit 0。⚠ `test_picks.js` **4115 = 4110+5**（零余量）。
- **N202（证据包补「本地服务」那一格；2026-09-29）**：N199/N201 让"跑着的服务是不是旧代码"进了**人看行**与 `obs.server`（台账/JSON），
  但**交给 agent 的那份证据包一个字都没有**（N150「证据包不带输入」/N186「证据包不带结论」的同一课）。
  ⇒ `loop_brief.dossier()` 增一行「本地服务」，三态同源：**旧代码**（N 个源码文件比它新 + 重启命令）/ **已停**（最后启动 …）/
  读不到启动记录。判据：`test_loop_report.js` 新守卫（**111 项全通过**，该文件 800/800 行）；`npm run check` exit 0。
- **N201（把 N199 规则的**残留假阳性**修掉（服务**停了**不算"旧代码"）＋ 规则表文档补齐；2026-09-29）**：
  触发：上一轮那条 `server.stale` 上线后，我拿"临时根 + 死 pid"当**正向用例**演示 —— 而那个 pid（106660）早在第 162 轮
  就被杀了 ⇒ 那两次"报得对"其实是**假阳性**（服务停了，盘上留下的 `server_started.json` 被读成"跑着的服务是旧代码"）。
  停机是常态，每轮报就是永久噪音。改法：① `scanServer` 加 `alive`（pid 探活：注入点 `deps.pidAlive`，默认
  `process.kill(pid,0)`，`EPERM` 也算活），`stale` 多一条 `alive !== false`；② `obs.server.alive` 进机器面；
  ③ 人看行分三态（「**已停** · 最后启动 X」/「起于 X」/「**旧代码**（N 个源码文件比它新）」）；④ 方案 §三 规则表补上
  `server.stale` 那一行（上一轮只改计数、漏了表）＋ `docs/deploy.md` 补"改了服务端代码必须重启"的读法（含 N198 的实测）。
  判据（三向真跑）：真根（pid 活、无更新）⇒ `alive:true / stale:false`、行「服务 起于 07:04Z」；死 pid ⇒ `alive:false /
  stale:false`、行「服务 **已停** · 最后启动 00:34Z」且无 `server.stale`；活 pid + 旧记录 ⇒ `stale:true`、行「服务 **旧代码**
  （2 个源码文件比它新）」+ `[warn] server.stale`。新守卫：`test_loop_docs.js` §三规则表 ↔ `RULES` **互为子集**（17 项）、
  `test_loop_regressions.js` pid 探活两向（89 项）；`npm run check` ⇒ exit 0。⚠ `loop_observe.js` **241 = 236+5**（零余量）。
- **N200（我上一轮那条「退出码缺陷」是**误读** —— 两条既有守卫当场打回，改动收窄成「文案 + `converged`」；2026-09-29）**：
  上一轮把两个状态记成"退出码缺陷"（① 起点脏挡空计划、② 全是注定 pending 的 `agent.dossier`，都退 0）。这一轮先按
  "`dryWouldBlock` 补第三类 + `converged` 排除挡空"改，**第一遍全场红两条**：`★ N1 反面：无 blocker 且动作只 pending ⇒ 才是 deferred`、
  `★ N185 负向：…没有 blocker 也一律不 blocked`。读守卫的理由 ⇒ **它们是对的**：未配 `--agent-cmd`、人在改代码都是**常态**，
  做成每轮 exit 4 就是**永久报警**（本仓纪律：常态不许报成报警）；"要人看"那一面由**人看行警告** + **台账聚合**（N147/N161）承担。
  收窄后**只动读数与文案**（退出码/`phase` 一律不动）：① 新导出 `loop_phase.planStuck(rec, opts)` 给"计划整批做不成"的两种成因命名
  （`start-state` / `agent-pending`）；② `loop_core` 里"被挡空"时 `converged` 不再为 true（dry 与真跑两支）＋ 人看行改印
  「计划为空**但它是被挡空的**…—— 这不是收敛」，不再印「无事可做 ⇒ 收敛」；③ 把"为什么有意挂在 `blocker > 0` 上"写进
  `dryWouldBlock` 注释（附本次被守卫打回的记录）。
  实测：`test_loop_round.js` **80 项全通过**（78 → 80：纯函数 1 条 + **端到端 dry + 起点脏** 1 条 ⇒ `plan=0 / droppedByDirty=2 /
  converged=false`，日志只有「被挡空的」）；`npm run check` ⇒ **exit 0**。⚠ `loop_core.js` 现在 **450 = 445+5**（零余量）。
  教训：**先读守卫再改判据**；`needsHuman` 之外还有人看行与台账聚合两层；动退出码契约先答"这状态是不是常态"。
  ★ 同一轮还修掉 N199 规则的**假阳性**：`scanServer` 原把 `src/**` 全算进"服务加载的代码" ⇒ 改了 `loop_phase.js`/`loop_core.js`
  之后真根 dry 就报「服务旧代码（2 个源码文件比它新）」，而那两个文件 `server.js` **根本不加载**（实测枚举确认）
  ⇒ 走文件时排除 `^loop_`，口径写进规则证据；两向复验：真根不报、`--dir`（at=00:34Z）仍报（真信号没被排掉）；加静态守卫。
- **N199（环路补上一格观测：「跑着的服务是**旧代码**」（`server.stale`）；2026-09-29）**：
  动机（N198 实测）：服务进程跑着 5.4 小时前的旧代码，"改了、验了、没生效"跨四轮才被发现 —— 环路看不见这一格。
  做法：① `server.js` 启动写 `<数据根>/server_started.json`（pid/at/cwd/port，只写数据根、不进版本）；
  ② `loop_observe.scanServer()` 读它 + 比 `server.js`/`src/**` 的 mtime（走注入 fs，拿不到就 null/0，**不猜**）；
  ③ `loop_diag` 加规则 `server.stale`（`robust`/**warn**/**`actions: []`** —— 重启有外部副作用，只给人工命令）；
  ④ 人看行加「· 服务 起于 …／**旧代码**（N 个源码文件比它新）／读不到启动记录」；⑤ `loop_obs_facts` 投影带 `server`。
  判据＋活体两向：`test_loop.js` **57 项**（+1 负向：刚起过不许报）、`npm run check` **exit 0**；真根（服务 07:04Z）⇒
  「服务 起于 2026-09-29 07:04Z」且不报；`--dir=<临时根 at=00:34Z>` ⇒「服务 **旧代码**（**10** 个源码文件比它新）」＋
  `[warn] server.stale`（证据含重启命令、`actions=0`、`obs.server` 同源）。
  `RULES` 17 → **18** ⇒ 同步改 claim「表里就是这 18 条」、`test_loop.js` 条数断言、§N38 变体夹具、§七 obs 形状（§7 逐层核）。
  ⚠ 撞棘轮：`loop_diag.js` → **381**（基线 378+5）、`server.js` → **1478**（1473+5）；这一轮**又重启了一次服务**（新代码真生效）。
  ★ 顺带撞到第二件事（下一轮）：重启后 blocker `health.error`→`health.warn` ⇒ 真根 dry **退出码 4 → 0**，
  而"这一轮一个动作都做不成"两个变体都实测到了 —— ① 起点脏挡空：`planAll:3`、`droppedByDirty:[3×agent.dossier]`、
  `plan:[]`、**`converged:true`**、`blocker=0` ⇒ **0**；② 干净树、3 个动作全是注定 pending 的 `agent.dossier`
  （未配 `--agent-cmd`）：`plan:[3×…]`、`converged:false`、`stop:true`、`blocker=0` ⇒ **0**。
  人看面两句都对，但**退出码 0 会被无人值守 runner 读成"一切正常"**。根因：`dryWouldBlock` 第 159 行要求
  `counts.blocker > 0`（N185 的①②都挂在它下面），而 `derive` 在没有 blocker 时把这类记 `deferred`（"等下一轮预算"）
  —— 与 N152 的语义（"等开闸/等 agent = 要人决定"）冲突。⇒ 下一轮补第三类（**计划里每一条都做不成**，与 blocker 无关）
  ＋ `converged` 排除"被挡空"；⚠ 改**退出码契约**（很多套件钉着）⇒ 单独一轮 + 负向用例。
- **N198（把 N193 真正**部署生效**：服务进程跑着 5.4 小时前的旧代码，四轮里没人发现 —— 这是"运维 agent 的盲点"本身；2026-09-29）**：
  量清：监听 8008 的进程 PID 106660 = `node server.js`（**父进程已退出、无计划任务** ⇒ 手工起的孤儿进程），
  起于 `08:34:06`；N193 提交于 `13:52:20` ⇒ 修复没生效。
  **生产前后对照**（同会话 HTTP，cookie 不打印）：`/api/ai/picks` 由 `source="现算（picks_data.js 未生成）"`
  （文件就在盘上）变成 `source="picks_data.js（收盘链产物，含连榜与验证）"`；`/api/ai/news` 由 `items=0`
  变成 `items=31`（AI 写的消息面终于读得回来）。
  动作：`Stop-Process` 旧进程 ⇒ 确认端口释放 ⇒ **detached** 重起（stdout/stderr 落 `data/server-8008.*.log`）
  ⇒ 验证新 PID 110300 监听、`/api/health` 200、上表两行、`sessions.json` 20 条未过期（重启不掉线）。
  ⚠ 这是本仓唯一**不由 `git revert` 兜底**的动作，命令与结果都写进 roadmap，便于复盘。
  **真正的产出是这个盲点**：环路有 24 套件、几十条红线、能读台账与健康面，却**看不见"跑着的服务是不是旧代码"**
  ⇒ "改了、验了、没生效"能静默存活 5 小时、跨四轮。
  **下一轮可做**（观测，不新功能）：服务启动时写 `<数据根>/server_started.json`（pid/时间/cwd），
  环路 R1 把它与 `server.js`+`src/**` 最新 mtime 比 ⇒ 报 `server.stale` warn + 重启命令；顺带能报"本机服务没在跑"。
- **N197（常驻守卫再扩一态：**部署/slim 口径**（N190 真正量过的那个状态）；2026-09-29）**：
  N196 的守卫只覆盖两态（本机 / 未生成），而 N190 实测的 **197→159** 那一个是**部署包口径**（只带
  `pack_deploy.DATA`、缺 RUNTIME_OPTIONAL/BACKEND_DATA）—— 真部署就长这样，所以它最该一直核。
  做法：`test/test_data_state_counts.js` 改成**三态**（① 本机 · ② 未生成 · ③ 部署/slim），夹具清单取
  `pack_deploy.DATA` 的唯一真相源；补两条断言：两个夹具都确实缺运行时生成物（各缺 5 个）、③ 与 ② 确实不同
  （10 个文件 vs 3 个）。判据：**5 项全通过 / 3.4s**，三套件三态**逐个相等**（cyq 198 · calendar 32 · futures 113），
  `npm run check` ⇒ exit 0。⚠ **老实说一句**：② ⊂ ③ ⇒ 作为探测器 **② 更强**（③ 能抓的 ② 都能抓），
  ③ 补的是"部分数据在"那条分支；别当成"多了一倍检出能力"。
  还剩：`test_ai.js` 的成本量清了（§2/§3/§5/§6 四个小节都要分档、约 20 处，且 `{error}` 载荷会让 `bp.count`/`sp.score`
  这类访问抛）⇒ 与 `test_dashboard.js`（要先拆文件）**同批在拆分那轮**做；`test_constraints.js` 的 4 处 claim 层假红要人拍板；
  N193 服务进程待重启。
- **N196（把「数据少一份 ⇒ 项数静默下降」变成**常驻守卫**（待办②的便宜版）；2026-09-29）**：
  缺口：`assert_counts` 只跑**数据齐全**那一次 ⇒ N190（`test_cyq` 少跑 62 条）/N191（两个 loop 套件崩）/
  N194（`test_futures` 112→110）那一整类**没有常驻守卫**（这三轮全靠手工 `git clone` / `DSH_DATA_DIR` 探针）。
  做法：新增 `test/test_data_state_counts.js`（**4 项 / 2.6s**）—— 三个代表套件各跑**两遍**（子进程）：
  ① 本机数据根 ② 只放 3 个**跟踪**数据文件的夹具根（presets/us/futures ＋ 空目录）；项数取**套件自己打印**的那行
  （解析器复用 `assert_counts.parseCount`，只有一份实现），两态**逐个相等**且都 exit 0；三套覆盖三种成因
  （`cyq` 整段跳过 / `loop_calendar` 运行期产物＋日历 / `futures` if-else 闸门）；外加负向"夹具里至少 2 个生成物不在"。
  已接进 `npm run check`（**29 → 30 条**）与 `deploy/ci.sh`。
  判据＋负向控制（真跑）：本仓 **4 项全通过**（cyq 198=198 · calendar 32=32 · futures 113=113）；
  **把 N194 的闸门种回去一行**（`if (FB_OK) chk(...)`）⇒ **失败 1 项**＋精确数字「齐全 113 / 夹具 112」；改回 ⇒ 全绿；
  `npm run check` ⇒ exit 0；真 clone 里也全通过（两态都"没数据" ⇒ 相等，不假红），clone 违例仍 **6**。
  还剩：守卫只覆盖 3 套（dashboard/ai 要先拆文件/压行）；`test_dashboard.js` 先拆文件；`test_ai.js` 压 20+ 行；
  `test_constraints.js` 的 claim 层假红要人拍板；**N193 服务进程待重启**。
- **N195（同一段里两处「起点脏 N」量纲不同（条动作 vs 轮）—— 真台账 3 条 vs 2+1 轮；2026-09-29）**：
  逐字读真 `--status`：N189 那支写「（起点脏 **3** / git 读不到 0）」＝**条动作**（最近一轮被挡下的动作数），
  同一段里 N147 那支写「（第 40、44、48 轮；**起点脏** 2 轮 · **git 读不到** 0 轮 · **两列都有** 1 轮）」＝**轮**。
  两处同叫「起点脏 N」、数字还恰好接近（3 条 vs 2+1 轮）⇒ 人/agent 最容易当成同一件事。
  修法：给 N189 那支补单位「**条**」（`起点脏 N 条 / git 读不到 M 条`）；`loop_ledger.js` 不在棘轮里，
  而 `test_loop_ledger_view.js` 卡在 799/800 ⇒ 两条守卫**就地改**（断言换成带单位的形状，一行不增）。
  判据＋负向控制（真跑）：真台账读作「起点脏 **3 条** / git 读不到 **0 条**」；把「条」去掉再跑 ⇒ **失败 2 项**、
  改回 ⇒ **98 项全通过**；`npm run check` ⇒ exit 0。
  顺带把 `test_dashboard.js` 待办的真实成本量清了（数据未生成态、加 loadVM 兜底后仍红）：**8 条**（文档脚本存在性 ·
  四条数据覆盖 · h1note 预告占比 · 5/20/60 涨幅 · 仅看风险）＋ **1 处崩** ⇒ 要先**拆文件**（3150/3150 无余量），归进待拍板。
- **N194（`test_futures.js` 的归档断言写死 `DIR/data` ＋ 缺产物整段跳过（项数 112→110）；2026-09-29）**：
  真 clone 违例 7 处里最后一条"项数静默下降"（**112→110**）。用**标签级 diff**（比对两份输出的 ✓/✗/⏭ 行）定位：
  只在真数据态出现 3 条（d/c/v 等长、日期升序、meta 一致），clone 上被一条「归档产物未生成（跳过一致性检查）」替换
  （3 去 1 来 = −2）。改法：① 3 条站点改成**无条件登记**（缺产物 ⇒ `chk(label, true, "判不了：…")`），两态都 113 项；
  ② 顺带修掉一个 **N179 那类"两个数据根"** —— 它读的是写死拼接的 `DIR`+`data`+`futures_bars.js`，其它套件跟
  `data_root.DATA`（`DSH_DATA_DIR`）⇒ 重定向时同一次运行里两个根；改走 `DATA`；③ 加常驻守卫：不许再有写死的 `DIR`+`data`。
  判据：本仓 **113 项全通过**、真 clone **113 项全通过**；**重定向 A/B**（数据根里故意不放该文件、本仓有）——
  旧版就地跑 ⇒「**45 个品种**」（无视重定向）；新版 ⇒「**0 个品种** ｜ 判不了」（跟着数据根走）⇒ 两件事都真的改了；
  真 clone 上 `assert_counts` 违例 **7 → 6**（崩的仍是 dashboard/constraints/ai）、本仓 `npm run check` ⇒ exit 0。
  roadmap 撞 1500 行 ⇒ 跑门禁自印的 `archive_roadmap --keep=28 --apply`（1497 → **1266** 行，5 节整节搬进 `2026-Q3-8.md`）。
  还剩：`test_dashboard.js`（load 期 `PUB` 兜底；3150/3150 要先压行）、`test_ai.js`（崩点在核心层）、`test_constraints.js`
  （clone 上 lint 的 4 处 claim 层假红 ⇒ 要人拍板）、**N193 的服务进程仍未重启**（实测进程起于 08:34、N193 提交于 13:52）。
- **N193（`/api/ai/*` 的 8 处调用把**项目根**传给要"数据根"的参数 —— AI 面在生产上一直是降级态；2026-09-29）**：
  发现路径：N192 记下"`test_ai.js` 崩在生成代码里（`picks_screen.js:47` 的 `stocks.forEach`）"，顺着查"数据未生成时 AI
  接口会怎样"，撞到更重的一条 —— `server.js` 的 AI 路由**传错根**。实测（同一份真数据，只换传参）：
  `/api/ai/picks`：`(DATA)` ⇒ `source="picks_data.js（收盘链产物，含连榜与验证）"` 且条目带 `entryRisk`；
  `(ROOT)` ⇒ `source="现算（picks_data.js 未生成）"` 且**少 `entryRisk`**。消息面写读往返：`(DATA)` 读回 **1** 条、
  `(ROOT)` 读回 **0** 条（写入口 `AI.addNews(DATA,…)` 是对的 ⇒ **AI 自己写的消息面自己读不回来**）。
  `/api/ai/news-board` 归档：`(DATA)` **5** 天 vs `(ROOT)` **0** 天。
  根因：`ai_api.js`/`news_archive.js` 的 `dir` 语义都是**数据根**，而 `server.js` 的 `ROOT = __dirname` 是项目根
  （`DATA` 才是数据根）—— 8 处 `AI.*Payload(ROOT)`/`NA.boardPayload(ROOT)` 全传错；套件与 `ai_export.js` 传的都是数据根
  ⇒ **判据的靶子从来不是生产调用路径**，所以一直没红。
  修法：① 8 处 `ROOT → DATA`；② `ai_api.js` 的 `dir || DIR`（`DIR` 本模块**从未定义**，`dir` 为空即 ReferenceError 地雷）→ `DATA`；
  ③ `picksPayload`/`bulkPayload` 补 `!ctx.stocks ⇒ {error:"上下文不可用", hint:…}`（与 `stockPayload` 同一句话收口）——
  裸数据根上这两条原来**抛异常 ⇒ HTTP 500**。
  判据：`test_ai.js` 新增 ★N193 静态守卫（不许再传项目根、且 ≥6 处传 `DATA`）；负向控制用同一条正则喂
  `git show HEAD:server.js` ⇒ 命中、喂当前文件 ⇒ 不命中（实测 `0 处 ROOT / 8 处 DATA`）；`node test/test_ai.js` ⇒ **86 项全通过**；
  本仓 `npm run check` ⇒ exit 0；裸数据根探针四个入口都不再抛。⚠ `ai_api.js` 撞长度棘轮（539+5）：先 +8 到 547 ⇒ 压成 **543**。
  还剩：**运行中的服务进程仍是旧代码（要重启 `server.js` 才生效）**；`test_ai.js` 在真 clone 上仍崩（崩点在核心层的
  `picks_screen.chainStrengthAt`，未改生成代码）；`test_dashboard.js`（load 期 `PUB` 兜底）、`test_constraints.js`
  （clone 上 lint 的 4 处 claim 层假红 ⇒ 要人拍板）、`test_futures.js` 112→110。
- **N192（环路三套本不该依赖本机数据：`loop_report`/`loop_cli`/`loop_cleanup` 在真 clone 上崩或判红；2026-09-29）**：
  这三套的章程都是"虚拟仓库注入"，却各自读了本机数据 —— 修前：`loop_report` **崩**（`TD.dates()` null ⇒ `.map`，第 245 行）、
  `loop_cli` **1 项红**（§N98 对照读真台账 ⇒ `rootDirs.total=0`）、`loop_cleanup` **3 项红**（N96 对照要"有存档的真数据根"；
  N92 两条比真 `data/loop_briefs`/`dist`/`backups` 的文件名集合）。
  修法：① `test_loop_report.js` 加 `CAL_OK`/`CAL26`/`NOCAL`，N33 五个站点（含"伪造日历"端到端）没日历时判不了；
  N42 两条没台账判不了；**N153 负向那条重写成状态无关** —— 成因与计数**两个方向都不许编**（`droppedByFocus>0 ⇒ 该出现`、
  `=0 ⇒ 不许出现`）＋减法账把 `droppedByFocus` 一起核（旧判据的前提是"本机计划里恰好没有非 data 动作"，实测 clone 上
  `planAll=14 = plan 0 + skip 13 + focus 1` ⇒ 假红）；② `test_loop_cli.js` §N98 对照：没真台账就判不了；
  ③ `test_loop_cleanup.js` N96 对照没逐日存档就判不了；N92 两条在真目录不存在时**退成更强的那条**
  「跑完也没在真数据根里造出东西」。
  实测：三套件两态都全通过（**110 / 29 / 34 项**，本仓与 clone 各一遍 exit 0）；真 clone 违例 **13 → 7**、崩的套件 **6 → 3**
  （dashboard/constraints/ai）+ `futures` 112→110；本仓 `npm run check` ⇒ exit 0。⚠ `test_loop_report.js` 795 → **798 行**
  （未入长度基线 ⇒ 硬上限 800）。
  还剩：`test_dashboard.js`（load 期 `PUB` 兜底）、`test_constraints.js`（clone 上 lint 的 4 处 claim 层假红 ⇒ 要人拍板）、
  ★ `test_ai.js` 的崩点**在生成代码里**（`PC.pickDay(ctx,…)` 在数据缺失时抛在 `src/core/picks_screen.js:47` 的 `stocks.forEach`
  ⇒ 那台机器上 AI 接口会 500 而不是说一句"数据未生成"）、`test_futures.js` 112→110。
- **N191（**真 clone** 上量门禁：17 处违例 / **9 个套件崩** —— 结构性检查的靶子不许是"当日数据在不在"；2026-09-29）**：
  夹具换了：不再用 `DSH_DATA_DIR` 重定向（那会让子进程继承同一个数据根，骗人），直接 `git clone --local` 一份真树再跑
  `node scripts/assert_counts.js` ⇒ **17 处违例、9 个套件崩**（dashboard/constraints/loop_calendar/loop_report/loop_cli/
  loop_ledger_facts/loop_cleanup/cyq/ai）+ `test_futures` 112→110；`node scripts/lint.js` 另有 **4 处 claim 层假红**
  （N163 那张"空数据根"表只报了 6 崩 + `cyq` 197→134）。
  修了 5 处（**全在基线之外**：工具 / 套件 / 读数）：
  ① `scripts/check_requires.js` 的前提本身是错的 —— `test/test_picks.js:309` 的 `require("../data/daily_bars.js")` 指向
     **生成物**却被判成"路径不存在"（＝搬迁漏改）⇒ 没生成数据的机器上这条结构性检查失败、`test_constraints.js` 崩。
     改成：目标命中 `pack_deploy` 的**数据三表**且以 `data/` 开头 ⇒ note、不算违例（清单是唯一真相源）；
     `src/*` 那几条仍严格。本仓 219/400 逐字不变 exit 0；clone 200/400 + 1 note exit 0；
     负向控制：种一个拼错的 `../data/daily_barz.js` ⇒ **仍 exit 1**。
  ② `test_loop_calendar.js`：4 处直接读运行期产物（`data/history/`、`…/20260925.json`、`data/daily_bars_long.js`、交易日历）
     ⇒ 判不了就登记判不了（日历缺 ⇒ 7 个站点判不了）。两态都 **32 项全通过**。
  ③ `test_loop_ledger_facts.js`：N100 那格直接读真 `data/loop_log.json` ⇒ 判不了；第二个 IIFE 里 `TD.dates()` 可能为 null
     也一并 null-safe。两态都 **76 项全通过**（800 → **799** 行，硬上限 800）。
  ④ `test_cyq.js`：既无 `cyq_bars_long` 也无 `daily_bars_long` 时 `buildCtx` **根本不碰筹码** ⇒ `cyqOk` 是 `undefined`
     （不是 `false`），旧判据在 clone 上判红 ⇒ 改成判不了。两态都 **198 项全通过**。
  ⑤ `scripts/assert_counts.js`：判红时多一句「**读法（N191）**」把"机器没生成数据"与"断言被掏空"分开
     （只看 `daily_bars.js`/`daily_bars_long.js`/`picks_data.js` 在不在），**仍 exit 1**；`test_constraints.js` 加 2 条常驻守卫（97 → 100）。
  实测（同一棵 clone）：**17 → 13 处违例、9 → 6 个套件崩**；本仓 `npm run check` ⇒ exit 0。
  没修：同类残留 6 个（`test_dashboard.js:145` 的 `PUB` 兜底、`test_ai.js:75`、`test_loop_report.js:245` 的 `TD.dates()` null、
  `loop_cli` 的 §N98 对照、`loop_cleanup` 的 3 项、`futures` 112→110）；**要人拍板**的是 clone 上 lint 的 4 处 claim 层假红
  （AGENTS requires 219/200 · ws-size 844/420+163/9+95/10 · deploy.md 文件清单 15/48 行 · sw.js SHELL 条目集合）——
  它们的靶子是"当日数据在不在"，而 claim 的松紧写在基线里（`constraints --update` / `lint --baseline`），按红线不擅自改。
- **N190（数据"少一份"就少跑 62 条判据、还照印「全部通过」—— `test_cyq.js` 四个整段跳过闸门；2026-09-29）**：
  先量再改（N179 的重定向夹具，同一个套件三种数据状态）：真数据 **197 项**、部署口径（只带 `DATA`，
  缺 `cyq_trend/hist/长历史`）**159 项**、连 `cyq_data.js` 也没有时 **135 项**，**三次 exit 0 且都印「全部通过」**
  ⇒ `assert-counts` 判 **197→159** 假红 ⇒ 环路 R3 会回滚真代码。根因：§7 的 **4 个
  `if (!fs.existsSync(<包>)) { skipCheck(…) } else { … }`** 且**三层嵌套**（趋势/直方图/长历史都嵌在"数据包"的 else 里）
  ⇒ **只印一行 ⏭**，54 条判据一起消失（连同 §9 需要长历史的因子对拍 = 62 条）。
  修法（N177 的纪律）：四个闸门 → **无条件登记** —— `D/T/HH/LB` 用 `existsSync ? (delete require.cache[…], require(x)) : null` 取，
  站点写成 `chk(label, X_OK ? <真判据> : true, X_OK ? <读数> : "判不了：<哪份包>未生成…")`；
  所有 `fs.statSync` / `META.xxx` / `ctx2.meta.calendarLast` 只在数据在时才求值（三元短路 ⇒ 缺数据不抛）。
  另把**与数据无关的 6 条**（直方图 / 长历史各自"进不进壳缓存 / `STATIC_ALLOW` / `pack_deploy` 清单"）
  **移出数据闸门永远真判** —— 它们在部署口径下此前一条都没跑过。
  判据：三态 **198/198/198 项全通过 exit 0**；`npm run check` ⇒ exit 0；新增守卫"本文件不许再有『缺文件就 skipCheck』的
  闸门形状"，负向控制用真源码：`gate.test(git show HEAD:test/test_cyq.js)` ⇒ true（命中 `if (!fs.existsSync(dp)) { skipCheck(`）、
  当前文件 ⇒ false（`skipCheck` 10 → **5** 处，只剩环境类）。
  顺手纠正 `scripts/assert_counts.js` 头部那句**已被推翻**的「假阳性风险**已实测排除**（数据缺失时套件直接崩）」：
  **崩只是一种形态** —— 照旧印「全部通过」而项数下降同样判红（N177 的 `test_dashboard` 588→584 同源）。
  数字：`test_cyq.js` 937 → **933 行**（去闸门比加三元更省行；另把因去闸门而多缩进的 219 行回正）；
  套件 197 → **198 项**（基线仍 197 ⇒ 棘轮只提示"偏松"，**没动基线**）。
  还剩：同口径夹具下 `test_dashboard` 588→583 且 exit 1、`test_constraints` 97→95 且 exit 1、`test_ai` 85→81、
  三个 loop 套件崩（`ENOENT …/history/20260925.json`、`TypeError` 读 null）—— ⚠ 夹具比真部署苛刻（无 `history/` 存档），
  别直接当成部署态缺陷。
- **N189（`blocked` 聚合句的**第三种成因**：动作被**起点状态**挡下时它说「没有可用动作」—— 与同屏下一行直接打脸；2026-09-29）**：
  发现方式：**逐字读真 `--status`**（不是读代码）——同一屏里两句自相矛盾：
  「最近 10 轮里有 **9** 轮 `blocked`（有 blocker 而**没有可用动作**…）」+「…**不是「没有可用动作」**」（N161 那行）。
  根因：N143 修那条聚合句时只看了**最近一轮的 `plan`**；而起点脏 / git 读不到时 R2 会把动作从 `plan` 里**拿掉**
  （`plan=[]` 但 `droppedByDirty`/`droppedGitUnsafe` 非空）⇒ 落到 `(b1.plan||[]).length === 0` 那一支，
  被说成"没有可用动作"。实测（真台账第 **40/44/48** 轮）：`plan=[]`、`droppedByDirty` = **2/2/3** 条、
  `droppedGitUnsafe` 第 40 轮也有 2 条（N157 的"两列都有"）。
  修法：`why1` 加第三支 —— `plan` 空**而** `droppedByDirty|droppedGitUnsafe` 非空 ⇒
  「有 blocker 而**它那一轮的动作被起点状态挡下**（起点脏 N / git 读不到 M）—— **不是「没有可用动作」**」。
  实测（真台账，修后）：那段变成
  「最近 10 轮里有 9 轮 `blocked`（有 blocker 而**它那一轮的动作被起点状态挡下**（起点脏 **3** / git 读不到 0）
  —— **不是「没有可用动作」** ⇒ 不是收敛、需要人/agent）：最近第 48 轮，blocker `health.error`」⇒ 与 N161 那行不再打架。
  判据：`test/test_loop_ledger_view.js` §N143 加 **3 条**（`droppedByDirty` 非空 ⇒ 说"被起点挡下"+ 两个计数如实；
  只有 `droppedGitUnsafe` 非空 ⇒ 同样；**真台账不变量**「若最近一轮 blocked 的 dropped* 非空 ⇒ 聚合面不许出现旧句」——
  这条**不依赖生产数据长什么样**）⇒ 95 → **98 项全通过**。
  ⚠ 两条教训：① 我的第一版守卫写的是 `!/没有可用动作/`，而**新文案里就引用了这个短语**（「**不是「没有可用动作」**」）
  ⇒ 判红；改成否定**旧句的完整形状**（`/而\*\*没有可用动作\*\*/`）才对 —— 断言"没说这件事"与"没提到这个短语"是两回事；
  ② 该套件撞 **800 行硬上限**（+17 → 802）⇒ 把注释压成 1 行、把三条守卫各压到 2 行 ⇒ **799**。
- **N188（两种"没有数据"的口径逐个量：全新 clone 上自检**崩**、部署包上 `test_ai` 判红 + `ai_api` 三处**错根读**；2026-09-29）**：
  手法：用 N179 的重定向造两种夹具根 ——① **部署包口径**（`NEVER ∪ RUNTIME_OPTIONAL` 都不在包里）；
  ② **全新 clone 口径**（实测 `git ls-files data` = **3 个**：`futures_data.js`/`presets.js`/`us_data.js`，其余 **48 个**是生成物）。
  实测（部署包口径、24 个套件逐个跑）：**20 个项数完全一致**（含 dashboard **590**）；
  `test_cyq.js` **197 → 174**（−23：两段 `skipCheck` 包着的块 = 8 条趋势包 + 13 条直方图 + 1 条跨文件）；
  `test_ai.js` 原来 **✗**（「缺 ic,ledger」）⇒ 修后 **exit 0 / 86 项**。
  ⚠ 两行"看着也红"的（`test_constraints` / `test_loop_report`）是**探针自身的假象**（重定向打乱"按解析路径分类"
  与"子进程继承 `DSH_DATA_DIR`"），不是部署态缺陷 —— 这条要写进判读口径，别误导下一个人。
  全新 clone 口径：`test_dashboard.js` **崩**（`ENOENT … 'D:\dsh\fin_data.js'`，路径落在**仓库根** —— `PUB` 的
  `|| path.join(DIR, rel)` 兜底）⇒ `deploy/ci.sh` 抬头那句「`data/` 缺失时相关断言自动跳过」**与实测不符**，已改成写清前提。
  修的三处代码：① `ai_api.js` 的 `picksPayload`/`factorsPayload`/`bulkPayload` **收了 `dir` 却用模块级 `DATA`** 装载
  `picks_data.js`/`cyq_data.js`（同一函数里快照按 `dir`、选股/筹码包按 `DATA` ⇒ **两个根混用**）⇒ 改 `dir || DATA`；
  ② `test_ai.js` 的复合断言改成读**载荷自己的 `caveats`**（"picks_data.js 未生成 ⇒ 因子面板为空"是它自报的）并逐项点名缺哪个
  （旧消息只印两段 ⇒ 另两个为假时指不出来）；③ **我自己的回归**：N179 那条守卫写死"`SP.DATA_ROOT === <仓库>/data`"
  ⇒ 设了 `DSH_DATA_DIR` 时必红，改成跟 env 走。
  机器门的两次意外收获：**断言站点棘轮**拦下我把 3 个 `chk(` 换成 helper（97 → 95 被判"删断言"）⇒ 改回字面 `chk(`；
  **长度棘轮**（`test_ai.js` 基线 501 + 容差 5）拦下 +19 ⇒ 压到 **505**。
  实测：`node test/test_ai.js` ⇒ 真数据 **85 项** / 部署口径 **86 项**（都全通过）；`npm run check` ⇒ exit 0。
- **N187（`--dry` 退出码那句话写在**五处**，N185 只改了**三处** —— 漏的正是运维最先看到的两处；2026-09-29）**：
  实测（`grep` 全部提及点）：那句话在 **① CLI `--help`**、② 方案 §五、③ 方案 §九 N46 叙事、④ `AGENTS.md`、
  **⑤ `docs/deploy.md` 的 systemd unit 注释**里各写了一遍。N185 改了 ②③④，**漏了 ①⑤** ——
  而 ① 是运维敲 `--help` 看的第一眼、⑤ 是**照着配 timer 的那一页**，两处都还写着「计划非空（还能自动修）时仍退 0」。
  修法：两处都补上第二类（+ `--help` 里点明"有确定性动作的仍要跑完才知道"）。
  常驻守卫（`test_loop_docs.js` §9，**句级**）：凡把 `--dry` 与「退出」写在一起的面，两类必须在**同一句**里
  （相距 ≤300 字符）—— 这样"文件别处提过 `--agent-cmd`"**不会**把守卫喂绿（自测里专门钉了这一条）。
  负向对照：把 `--help` 那段改回旧口径 ⇒ 守卫**红**并点名「缺第二类：`--help`」。
  ⚠ 负向对照**顺带抓出我自己写的空转**：第一版把 `scripts/loop.js` **源码**也当一个面，而 N185 的**代码注释**里
  就写着两类 ⇒ 那个面永远为真（改了帮助文本它照样绿）。现在只认 `--help` 的**输出**那一面（4 个面），
  并把这条写进注释与自测。
  判据：`node test/test_loop_docs.js` ⇒ **16 项全通过**（14 → 16）；`npm run check` ⇒ exit 0。
- **N186（证据包只写"诊断"，**不写这一轮的结论** —— 读它的人分不清上一轮的改动是提交了、回滚了、还是留在工作树；2026-09-29）**：
  实测（真台账第 43–47 轮的五份证据包）：第 46 轮 phase=`failed`（数据侧复验未过 1/4、代码侧过门 ⇒ **没有回滚**），
  而它的证据包里「failed / 回滚 / 判据」**一个字都没有**（五份里这类字样只有 1–3 处**顺带**提及、都不是结论）。
  根因不是漏写，是**结构**：`loop_core` 在**动作执行之前**就把证据包落盘（先留证再动手 —— 中途崩了也有证据，
  这是有意的），所以它天然只知道**诊断**、不知道**结论**。而"上一轮的结论"那一刻**已经有了**，却没被写进去。
  修法：`loop_brief.prevOutcome(rec)`（**零依赖**、只读记录字段、不重新判定）把上一轮渲染成一行
  「第 N 轮 `phase` · 已提交 <sha> / **已回滚** / 未提交（改动若在，仍在工作树里） · 判据全过 / **未过 k/m 条判据**
  （最先没过「X」）（代码侧 过/未过 / 数据侧 过/未过）」，`dossier` 把它放进抬头，并**明写一句**
  「本文件写于**动作执行之前** ⇒ **本轮**的结论请另读 `npm run loop:status` 或台账第 N 轮」——
  读者再也不会把"写于执行之前的诊断"当成"整轮的记录"。`loop_core` 只多传一个 `prev: led.rounds[末轮]`。
  实测（真跑第 48 轮）：证据包抬头出现
  「- 上一轮结论：第 47 轮 `blocked` · 未提交（改动若在，仍在工作树里） · 本轮没有需要验证的动作」+
  「- ⚠ 本文件写于**动作执行之前**（它是外部 agent 的输入）⇒ **本轮**的结论请另读 `npm run loop:status` 或台账第 48 轮」。
  判据：`test/test_loop_round.js` 新增 3 条（两条单元：四件事写全 + 三种形态/空记录不许编；一条端到端：虚拟仓库里
  跑一整轮，第 2 轮的证据包**真有**那一行）⇒ 75 → **78 项全通过**；`npm run check` ⇒ exit 0。
- **N185（`--dry` 的 `blocked` 预判漏了一整类：**计划非空但全是"注定 pending"的 agent 动作**；2026-09-29）**：
  实测（先真跑一轮再看 dry）：真跑第 47 轮 3 个 `agent.dossier` 全 `pending`（未配 `--agent-cmd`）⇒
  **`blocked` / exit 4**；同一条命令加 `--dry` ⇒ **exit 0**。同一状态、同一份计划，**dry 说"没事"、真跑说"要人来看"**。
  根因：`dryWouldBlock` 只认「计划为空 + 有 blocker」（N46），而注释把"只有这一种情形可判定"写成了事实 ——
  但 dry 时**已经知道** `--agent-cmd` 配没配，未配时 `agent.dossier` 按定义只会 `pending` ⇒ 真跑一个也做不成。
  ⚠ 它只在**干净树**上看得出来（起点脏时 R2 把 agent 动作全挡下 ⇒ 计划本来就空 ⇒ 走 N46 那条）。
  修法：判据搬进 `loop_phase.dryWouldBlock()`（与 `derive()` 同一处、唯一实现），补第二类
  `计划非空 && 每条都 /^agent\./ && 未配 --agent-cmd` ⇒ 同样 `blocked`；CLI 只传 `o.agentCmd`。
  实测（干净树、同一状态）：**旧代码 dry = 0**（`git stash` 后跑、跑完 `pop`）· **新代码 dry = 4** ·
  `--dry --agent-cmd="node -e 0"` ⇒ **0**（计划 4 个动作，都真能跑）· **真跑 = 4**。
  判据：`test/test_loop_round.js` 新增 4 条单元守卫（正/负向各两向，71 → **75 项全通过**）；
  顺带改掉三处"把结论当前提"的旧话（`scripts/loop.js` 的 N46 注释、§五 那条、`AGENTS.md` 的 loop:dry 一行）。
- **N184（把"看板自检在任何数据状态都跑得通"这件事**做完**：剩下 2 个崩点 + 3 处整段 `if` 让 20 条判据随数据消失；2026-09-29）**：
  手法：用 N179 解锁的"逐维夹具根"（把 `data/` 整拷、只剔一个文件）逐维量。**改前 → 改后**（同一个
  `node test/test_dashboard.js`）：
  · 剔 `history_recent.js`：**587 → 590** —— 那 3 条原来在 `try { … } catch { console.log("跳过 2 项") }` 里
    （手写的"2"还写错了，实际 3 条）；
  · 剔 `sectors_data.js`：**577 → 590**（另留 1 条**正确的红**：`白名单条目都有对应文件｜sectors_data.js`
    —— 它**随包**，夹具把它剔掉本来就该报）—— 那 12 条原来在 `if (SEC && SEC.boards) { … } else { console.log("…跳过 9 项") }` 里
    （"9"同样是旧数，实测消失 **12** 条）；
  · **全新部署口径**（`pack_deploy` 的 NEVER ∪ RUNTIME_OPTIONAL 全不在）：**582 + 2 假红 → 590 / 0 失败 / 0 崩**
    —— 差的 5 条是回测面板，原来包在 `if (PACK) { … }` 里。
  两个崩点也一并收掉：`daily_bars.js` @1155（`rb.v`）、`character_data.js` @1170（`top30.code`）⇒
  "没有可用样本就登记站点、理由写进消息"。
  ⚠ **有意不动**：夹具态里**剔掉随包文件**（`daily_bars.js`/`character_data.js`）仍会在
  `picks_core → backtest_core → fresh_require` 上报 `Cannot find module` —— 那两个文件在 `pack_deploy` 的
  `DATA` 表里（**随包**）⇒ 那不是部署态，而 `fresh_require` 的语义本来就是"必须存在"。
  常驻守卫：把 N178 那条静态锁扩成 **N178 + N184** —— 除 7 个 `skipCheck` 标签，再钉
  `if (PACK) {` / `if (SEC && SEC.boards) {` 两种"整段包住"的形状 + 两条正向锚点（`const btNF` / `const secNF`）。
  负向对照：植入一行 `if (PACK) { }` ⇒ 锁**红**、且是**唯一**失败项（通过项 590 → 589）；删掉即恢复。
  判据：`node test/test_dashboard.js` ⇒ **590 项全通过**；`npm run check` ⇒ exit 0。
- **N183（`test_dashboard` 把 `pack_deploy` 的"运行时生成"名单**手抄了一份** ⇒ 全新部署自检假红 3 个；2026-09-29）**：
  实测（全新部署口径夹具：无 `market_latest.json` / `history_recent.js` / `positions.json`）套件报
  「✗ 白名单条目都有对应文件（或为运行时生成）｜ night_data.js, backtest_data.js, cyq_hist.js」+「✗ 回测数据包可解析」。
  根因两条，都是同一类"两处各写一份口径"：
  ① 测试里手写 `RUNTIME = new Set(["history_recent.js","picks_data.js","cyq_data.js","cyq_trend.js"])`（4 项），
     而唯一真相源是 `tools/pack_deploy.js` 的 `RUNTIME_OPTIONAL`（含 `backtest_data.js`/`night_data.js`/`cyq_hist.js`/
     `walkforward.json`/`picks_log.json`/`leftside_watch.json`…）+ `NEVER`（`market_latest.json`/`positions.json`…）；
  ② 「回测数据包可解析」把"部署包**不带** `backtest_data.js`"当成失败。
  修法：`RUNTIME` 改成**从 `pack_deploy.js` 源码里解析**那两张表（与文件里既有的 `TOOLS` 解析同一手法）——
  手抄那份删掉；`allowMissing` 那条同时要求 `RUNTIME.size >= 8`（防解析失败后判据空转）。
  判据：`node test/test_dashboard.js` ⇒ **590 项全通过**；全新部署口径夹具 ⇒ **582 项 / 0 崩 / 0 失败**（改前 2 红）。
- **N182（全新部署跑自检**整场崩**：`history_recent.js` 是"有则带"的文件，而套件裸 `require` 它；2026-09-29）**：
  实测（重定向夹具，剔掉 `history_recent.js`）：`Cannot find module … history_recent.js` @ `test_dashboard.js:1177`
  ⇒ **整个套件死掉**（连"一片红"都不是）。而 `history_recent.js` 在 `pack_deploy` 的 `RUNTIME_OPTIONAL` 里
  （部署包**不带**，服务器首次收盘才生成）⇒ **每个全新部署都会撞上**，正撞套件自己抬头那句"刚部署时依赖它们的
  断言应记为跳过而不是失败"。
  修法：§8g 那四处裸 `require(path.join(DATA, …))`（`daily_bars`×3 / `character_data`×1）与 `history_recent` 全部改走
  本文件的 `requireIfExists`（缺文件只 `skipNote` + 兜底值）。
  判据：全新部署口径 / 剔 hist 夹具 ⇒ **不再崩**（582 / 587 项，0 失败）。
- **N181（`test_dashboard` 的**登记项数**随数据状态浮动 —— 同一台机器有没有快照会读成"断言少了 2 条"；2026-09-29）**：
  实测：夹具根（无 `market_latest.json`）**587** vs 真数据 **589**，差值来自两处
  ——`if (ctx.error) {…} else {…}`（两条路登记的项数不同：无快照 2 / 有快照 4）与 `if (held)` 包住的那条
  （没持仓时整条消失）。修法：整段**无条件登记**（判不了的那几条照旧登记、理由写进消息；
  「无快照时必须返回错误**字符串**」那条两种状态都有意义）。
  判据：真数据 / 无快照 / 无快照+无持仓 三态 **590 / 590 / 590 项**（改前 589 / 587）。
- **N180（"有日线、没有 `market_latest.json`"时套件**崩**：合成快照的键只取真快照；2026-09-29）**：
  实测：`TypeError: Cannot read properties of null (reading 'stocks')` @ `test_dashboard.js:2329` ——
  `mkSnap` 只遍历真快照的键 ⇒ 没有快照时退化成**空快照**（下面四条端到端断言等于没判），
  而 `ctx.snap.stocks` 又被直接解引用 ⇒ 崩。修法：键改为"有真快照就用它的键，否则用**日线**的键"
  （真数据路径逐字不变）；顺带把 `snapHasNewQuote` 那条从 `(q1 === false || q1 === true)`（近乎空转）
  收紧为 `q1 === false`（合成快照下这是确定值，实测 `无扰动=false · 改一只=true`）。
- **N179（`DSH_DATA_DIR` 说"可整体重定向"，可 `static_paths` 不认 —— 同一批套件里两台数据根真相；2026-09-29）**：
  起因（想给 N178 做**动态**对照时撞上）：`DSH_DATA_DIR=<空临时目录>` 下
  `data_root.DATA` = 临时目录 ✓，而 `static_paths.resolveStatic("market_latest.json")` 照旧回
  `D:\dsh\data\market_latest.json` ✗ —— AGENTS.md 那句"`DSH_DATA_DIR` 可整体重定向"**在这条路上不成立**。
  真后果不是文档不美：套件里 `PUB = SP.resolveStatic(rel) || path.join(DIR, rel)`（走 static_paths）与
  `data_root.DATA`（走 DSH_DATA_DIR）会**各读一个根** ⇒ 同一轮里两台"真相"，静默读错数据。
  修法：`ABS_ROOTS` 逐根算绝对位置 —— 除 `data` 外钉在仓库里，`data` 跟 `require("./data_root.js").DATA` 走
  （唯一实现不变）；**越界判据改成逐根**（旧实现只判"在不在仓库里"，于是从 `data` 根写 `../server.js`
  实测能解析到 `D:\dsh\server.js`）；顺带导出 `DATA_ROOT`（默认 `<仓库>/data`）。
  实测：默认三条逐字未变（`market_latest.json` → `data/`、`ui_core.js` → `public/js/`、`server.js` → 仓库根）；
  `../server.js` 与 `../../package.json` 双双 `null`（改前前者返回仓库里的 `server.js`）；
  重定向后 `probe179.json` 命中临时根、`market_latest.json` 为 `null`（夹具根没有它）、`ui_core.js` 仍走仓库。
  判据：`test/test_constraints.js` §3 新增一条（**子进程真跑** —— 同进程 `require` 缓存看不到新 env；
  `test_constraints.js` 97 → **98 项**）。
  ⚠ 顺带：`static_paths` 新增一处 `require` 把 `AGENTS.md` 那条 `requires` claim 顶出容差（文档写 390、实测
  **399**，容差 ±8）⇒ 按本仓纪律**刷新文档数字**（390 → 399），**不动基线**。
  ⚠ 还剩：重定向到**部分**夹具根时 dashboard 套件仍会硬崩（`TypeError: Cannot read properties of null
  (reading 'stocks')`；连 `presets.js` 都没有时更早崩）—— "数据缺失记跳过而不是崩"这条纪律在那一套里没做完。
- **N178（上一轮只改了"今天真开火"的 4 条；把 `test_dashboard.js` 剩下的数据/钟点条件 `skipCheck` 全部清掉；2026-09-29）**：
  起因：N177 那时只处理了当场把门顶红的 4 条，同一套件里**还有**几处 `skipCheck` 会随数据/钟点浮动
  （"今日无低位池标的 / 今日无右侧标的 / 快照没生成 / 从没写过持仓 / 开发期脚本不在包里"）。
  修法（同一条纪律「判不了也**登记站点**」）：`chk(label, !(前提) || <真判据>)` 或 `chk(label, true, 理由)`，
  理由照旧写进消息；"开发期脚本随包缺失（正常）"那条折进上一格 chk 的 message（它本来只是**汇报**，不是断言）。
  常驻守卫：新增 **★N178 静态锁** —— 剥注释后扫 `skipCheck(` 的**标签负面清单**（7 个标签）+ 两条正向锚点
  （防本判据空转）。**负向对照**：把「条件=低位观察」改回 `skipCheck` ⇒ 锁**红**（且是**唯一**失败项 ——
  那个分支今天根本没走到，纯靠静态锁抓住）。
  动态对照（正是 N179 解锁的能力）：把一个**重定向夹具根**（除 `market_latest.json` 外全拷，含 `history/`）
  喂进去真跑 ⇒ 三条判据实测打印「判不了」而**仍然登记**：
  `行情快照 覆盖`、`预警可正常产出`、`链级涨幅/资金流均有值`（改前它们会静静消失）。
  判据：`node test/test_dashboard.js` ⇒ **589 项全通过（0 跳过）**（+1 是那条静态锁）；`assert-counts` 只许上升。
- **N176（判据的**前提**要跟数据走 —— 「快照**在**」不等于「快照**有资金流**」；2026-09-29）**：
  起因：`npm run check` 红 1 条 —— `test_dashboard.js` 的「链级涨幅/资金流均有值」，而代码一行没动。
  根因：它的前提只有 `HAVE.snapshot && HAVE.bars`（**文件在不在**）。现场实测（09:29）
  `data/market_latest.json` 写着 `flowSources={"eastmoney":0,"sina":0,"none":929}`、`blocked:true`、
  `blockedUntil 2026-09-29T01:44:09Z` ⇒ **929/929 行 `mainFlow` 全空**（东财熔断、降级腾讯只有价）⇒
  `groupStats` 的 `flow: flowN ? flow / 1e8 : null` 恒为 **null** ⇒ 那条断言在**上游限流期间必然红**。
  修法（判据换成**逐链**数据感知，三态）：① 该链有资金流（`r.flowN > 0`）⇒ `flow` 必须非空（原判据）；
  ② 该链一行资金流都没有 ⇒ `flow` 必须是 **`null`**（**不许把「没数据」静默填成 0** —— 那才是真错数）而 `d5` 仍有值；
  ③ 无快照 ⇒ 照旧跳过。⚠ 顺带一条**对照**（守卫不许空转）：用两个合成快照（`mkRep(null)` / `mkRep(1e6)`）
  把 ①② 两态各真跑一遍 —— 否则"数据没到"那天这条判据等于没判。
  判据：`node test/test_dashboard.js` ⇒ **588 项全通过**（改前 1 红）。
- **N177（`skipCheck` 不计项数 ⇒ 运行期棘轮把「数据/钟点没到」当成「断言消失」⇒ 整门红 ⇒ R3 回滚真代码；2026-09-29）**：
  起因：同一次门禁里 `node scripts/assert_counts.js` 报**两条**违例 —— `test_dashboard.js`「退出码非 0」+
  「运行期项数从 **588 降到 584**」。另有两条**连带**：`test_constraints.js` §N168（它要 lint 全绿，而当时
  有一条真 `file-length` 违例）与 `test_loop_report.js` §N153（它真跑一轮，诊断里多了 `gate.red` ⇒
  `droppedByFocus=1`）—— 都是前两条的**下游**，不是各自独立的问题。
  根因：`finish()` 打印的是「通过 N 项，跳过 M 项」，而 `assert_counts.parseCount` 取的是**「通过」那个数**；
  `skipCheck` 的站点**既不通过也不失败** ⇒ 凡是"数据/钟点没到"被记跳过，运行期棘轮就当成"断言消失"。
  现场实测（09:40，上游熔断 + 盘中）正好 4 条：3 条「该类型今日无标的（需快照）」（资金流全空导致）
  + 1 条「快照日晚于日线末根」（**每个交易日的盘中都会出现**，直到收盘链写下当日 bar）。
  ⇒ 后果不是"少跑几项"，而是**环路 R3「门红必回滚」会把真的代码活回滚掉**。
  修法：按**本文件已有的先例**（`test_dashboard.js` 持仓那三条的注释：「`skipCheck` 不计入项数，而
  `assert_counts` 的基线是固定的 ⇒ 无持仓时 586 → 583 ⇒ 整门红；环路 R3 是门红必回滚」）把剩下的 4 条改成
  **无条件登记站点**：判不了时 `chk(label, true, 理由 + N177WHY)`，理由照旧写在消息里（人看面不丢"为什么没判"）。
  `N177WHY` 挂**文件顶层**（这几处断言在不同函数里，放函数里会 ReferenceError —— 第一版就踩了、套件直接崩）。
  判据：`node test/test_dashboard.js` ⇒ **588 项全通过（0 跳过）**；`node scripts/assert_counts.js` ⇒ **exit 0**
  （「24 个套件全部未下降」）；§N168/§N153 随之恢复。
  负向对照：**修前实测就是** 584 < 588 ⇒ 2 条违例（「退出码非 0」+「项数下降」），非自造。
  ⚠ 还剩（下一轮）：同一个文件里**其它** `skipCheck` 站点（`HAVE.snapshot` 的两个分支、
  「positions.json 持久化」、板块那 9 项**手工** `console.log` 跳过 —— 后者连"跳过"都不计）同理会随数据浮动；
  本轮只改了今天真开火的那 4 条。要不要干脆把运行期棘轮改成"通过 + 跳过"（那样 `chk` → `skipCheck` 的转换就
  只剩**静态站点棘轮**在守）—— 那是改棘轮语义，**留给人拍板**。
  顺带**纠正一处文档假话**：`AGENTS.md` 原写「假阳性已实测排除：数据缺失时套件是**直接崩**（exit 1）
  而不是'少跑几项'」—— 实测**不成立**（`test_dashboard.js` 正是走 `skipCheck`，既不崩也不失败），已改成实测结论。
- **N175（`force` 动作的"已经成功打过上游"**不许挂在 issue id 上** —— 健康面一换代（`error`→`warn`）强制重取又拿回配额；2026-09-29）**：
  起因（逐字读第 46 轮台账记录）：`executed[0]` = `data.chain-step args:{step:"sectors",force:true}`、`status:"ok"`、
  `detail` 里有 **26.9s**、`cmds` = `node --max-old-space-size=4096 src/server/close_chain.js --only=sectors --refetch`、
  `from:"health.warn"` —— 而**第 47 轮**的 `--dry` 计划**又把它列出来**（`data.chain-step [sectors]` + `agent.dossier`）。
  根因：N22 的「`force` 动作连续 ≥3 轮无效 ⇒ 撤下」按 **issue id** 计连续，而健康面那三个 id 只是
  `obs.health.level` 的三个取值（`health.error` / `health.warn` / `health.unobserved`，同一个观测面）⇒
  **严重度一变，id 就换代、计数从零开始、`force` 又拿回配额**；error/warn 隔轮翻转时**两个 id 的连续数都到不了 3**
  ⇒ 那个 28s 会**一直**打上游（正撞 R6「越重试越封」，N26 那句"隔轮一直打上游"的**第二种成因**）。
  修法：判据换成**台账里的执行事实** —— `loop_diag_actions.forcedRecently(ledger)` 取最近 8 轮里
  「同 `action` + 同 `args`（键序无关）且 `status:"ok"`」的 `force` 动作 → 命中轮号；`diagnose()` 在 N22 之后
  **撤下**命中者，换成 `agent.dossier {topic:"upstream-forced:<本轮 id>"}`，并把轮号写进 `title`/`why`
  （读的人能自己回台账核）。不数 id、不引入新的时间窗：窗口字面量提成 `WINDOW_ROUNDS`，
  `repeats()` 的两处 `slice(-8)` 也改用它 ⇒ 「最近 N 轮」只剩**一份**定义（行为不变）。
  ⚠ 三处**有意不抑制**（各有一条负向判据）：① 非 `force` 候选（每日该跑就跑）② 上次执行不是 `ok`
  （**失败要能重试**）③ 老台账 `executed[]` 没有 `args`（判不了就不动 ⇒ 宁可多打一次，也不静默关掉正常重取）。
  实测（真数据根）：改后 `--dry` 的 `[warn] health.warn` 标题多了
  「（自省：同一条 `force` 动作台账第 46 轮已成功打过上游而未消 ⇒ 不再重打）」，且计划里**不再有**
  `data.chain-step [sectors]`（改前 2 个动作含它）。
  负向对照（守卫不许空转）：把 `if (forced.size)` 改成 `if (false && forced.size)` ⇒ §N175 **4 条红**
  （正向 2 条 + 键序 1 条 + 真台账一致性 1 条），另 5 条负向照绿。
  判据：`node test/test_loop_regressions.js` ⇒ **88 项全通过**（79 → 88，§N175 九条）；真台账那条打印
  `真台账窗口内已成功 force 过 1 个动作：data.chain-step|[["force",true],["step","sectors"]]`；
  `node scripts/loop.js --once --dry --health-session=auto` ⇒ 人看面印出上句自省；`npm run check` ⇒ exit 0
  （`loop_diag.js` 371/378+5、`loop_diag_actions.js` 91 行未入基线未超上限；`assert-counts` 只许上升）。
- **N174（门禁的**靶子**不许是「生产数据此刻恰好长这样」—— `health.error` 好转成 `warn`（**好消息**）把 3 条判据打成红门；2026-09-29）**：
  起因：`npm run check` 在 **3 条判据**上全红，而代码一行没错 —— `test_loop_cleanup.js` §5 的 N94 三条
  报 `人看 [] / 机器 []`。根因：那三条的靶子是**真台账**（`--status --dir=<真数据根>`），并且把
  「至少 1 项连续未消」写成了硬前提。真台账第 **46** 轮 `health.error` 变成 `health.warn`
  （健康面从 error 回到 warn，**这是问题消失**）⇒ `repeats()` 从非空变成 `[]` ⇒ 前提不成立 ⇒ 三条全红。
  拿「生产数据此刻恰好处于某种状态」当门禁前提 = **假红源**：挡住提交的恰恰是"问题被修好了"。
  同类第二处（**潜在、尚未开火**）：§4 那条 N93 真台账判据的硬前提
  `facts.filter(([, on]) => on).length >= 1` —— 实测干净夹具上 `on=0`（`attention` 空、`needsHuman=false`）
  ⇒ 台账真干净那天同样会红。
  修法（**不删断言、不降覆盖**）：① §5 的靶子换成**夹具**（与 §4 同一个 `mkAuditRoot`：12 轮里 9–12 轮带
  `health.error` ⇒ 连续 **4** 轮）⇒ 判据**恒不空转**；② 真台账那一条降级为**只对照两面同源**、**不要求非空**
  （新增 ★N174 一条）；③ §4 把这段判据抽成 `n93Of(j)`（**唯一实现**，同一段喂真台账与干净夹具），
  前提改成 `on >= 1 || clean`；④ 新增一条**对照**判据：干净夹具 `on=0 / miss=0 / clean=true` ⇒
  旧写法 `on>=1` 在它上面**必然为假**（把好消息判成红），新写法绿。
  负向对照：修前真台账实测就是 `人看 [] / 机器 []`（那 3 条红门的**现场**，非自造）。
  顺带（读数诚实性）：`test_loop_regressions.js` §N171 真台账那条的**标题**写着「而 `health.error`（有动作）
  **仍在**」—— 断言里根本没有这一句（只查 `flow.missing-*` 不在），而且它同样会随生产数据变红 ⇒ 标题改成与断言一致
  （**不**去把"仍在"补成断言：那正是本轮抓到的假前提）。
  判据：`node test/test_loop_cleanup.js` ⇒ **34 项全通过**（32 → 34；两处新增判据各 1 条）；
  `node test/test_loop_regressions.js` ⇒ **79 项全通过**；`npm run check` ⇒ exit 0（`assert-counts` 只许上升 ⇒ `loop_cleanup` **32 → 34** 无需改基线；
  `test_loop_cleanup.js` 不在长度棘轮基线里）。
- **N172（N159 的**姊妹**问题：`--status` 明细行把「7 轮 / 11 个」印得两个数都不好读；2026-09-29）**：
  起因（读真台账的**明细行**，上次只读了聚合句）：`--status` 的等待明细印的是
  「最近 **7** 轮里有动作**一直没跑**（**11** 个：等开闸 / 等 agent）：agent.dossier」—— 两个数都容易读错：
  「7 轮」是**窗口里有等待的轮数**（窗口本身是 **10** 轮），「11 个」是**动作·轮次条目**（去重后其实只有 **1** 个动作）。
  同一屏的聚合句（N159 修过）已经把口径写对了，明细行却还是老口径 ⇒ 同一件事两种说法。
  修法（措辞，判据不变）：明细行改成
  「有动作**一直没跑**：**7 轮 / 11 个动作·轮次条目**（等开闸 / 等 agent）—— **去重后 1 个动作**：`agent.dossier`」；
  等时钟那行同理：「另有 **7** 个**动作·轮次条目**在等（会自己好的）时钟：… —— **去重后 1 个动作**（`data.chain-step`）」。
  ⚠ 顺带把一条守卫**改强**：`test_loop_ledger_facts.js` §N63 原来写的是字面量 `/没跑\*\*（2 个/`，
  文案一改就红 —— 而它要守的是"两视图同数"⇒ 改成**正则取数并与 `--json` 的 `waits.length` 比较**（同数同值，不再对字面量）。
  实测：真台账那两行（11 条目/7 轮/1 动作 与 7 条目/1 动作）；`node test_loop_ledger_facts.js` ⇒ **76 项全通过**（项数不变：改的是既有那条判据的**条件** —— 从对字面量改成取数比较）；
  `npm run check` ⇒ exit 0。
- **N171（自省说「自动修复已证明无效」的那两条，其实**从没有过动作** —— 真台账连续 44 轮的假话；2026-09-29）**：
  起因（接着 N169/N170 继续读**真台账**）：`--status` 的自省段列着
  「`flow.missing-old` —— 连续 **45** 轮 / `flow.missing-recent` —— 连续 **45** 轮 / `health.error` —— 连续 7 轮」，
  聚合面那句是「**3 项连续 ≥3 轮未消（自动修复已证明无效）**」。实测第 45 轮的 `issueDetail`：

  | id | `actions` | `repeated` |
  |---|---|---|
  | `flow.missing-old` | **0** | 44 |
  | `flow.missing-recent` | **0** | 44 |
  | `health.error` | 2 | 6 |

  前两条按 **R6 有意不给动作**（陈年缺口不打上游 / 个别票缺几行多为停牌）⇒ 「自动修复已证明无效」**是假的**：
  **根本没有任何自动修复被尝试过**；而且它把 `needsHuman` 永久顶起来（§N58 的"永久报警"，本仓最忌讳的形态之一）。
  修法（`loop_diag.repeats()`，**唯一实现**，判据只用记录里已有的证据）：窗口里凡有 `issueDetail` 的轮次，
  这条 id **从来没出现过 >0 个候选动作** ⇒ 不计连续。⚠ 老记录**没有** `issueDetail` ⇒ **不抑制**
  （判不了就不动，宁可多报 —— 与全仓同一条纪律）。
  实测（真台账，改前 → 改后）：`repeats()` **3 项 → 1 项**（`[{health.error, 7}]`）；聚合面那句
  「3 项连续 ≥3 轮未消」→「**1 项**…」；自省明细只剩 `health.error —— 连续 7 轮`。
  常驻化：`test_loop_regressions.js` §N171（3 项）：① `actions: 0` 的 id 不进 `repeats`；
  ② 对照（守卫不许空转）：**有过**动作的 id 照旧计入、**老记录没有 `issueDetail`** 的照旧计入（判不了不抑制）；
  ③ **真台账**断言：那两条已不在 `repeats` 里、`health.error` 仍在，且台账里那两条的 `actions` 真的是 0
  （判据不是自造的）。负向对照：把抑制那句临时改成恒假 ⇒ ①③**全红**（真台账又变成 3 项）。
  判据：`node test/test_loop_regressions.js` ⇒ **79 项全通过**（76 → 79）；`node scripts/loop.js --status` ⇒
  上面那两句；`npm run check` ⇒ exit 0。
- **N169（第一次在**真数据根**上真跑之后的收尾：执行日志与证据包里的**动作身份**丢了；2026-09-29）**：
  起因（这一轮先做**真跑验证**，再按观测到的字改）：N155–N168 十几轮全在夹具上验，真台账的最后一轮还是**第 42 轮**
  （在我这些改动之前）⇒ 本轮先跑真的一轮（`node scripts/loop.js --once --health-session=auto`）：第 43 轮 `blocked`、
  退出码 **4**、台账里 `focus`/`skip`/`planAll` 等字段第一次带真值（`fieldFrom.planAll = 43`）、
  `--status` 的计划账第一次印真数字（全量 2 / 计划 2 / 各项 0）✓ —— 顺带在**运行日志**里看到一处丢身份：
  两条 `agent.dossier`（`snapshot` 与 `repeat-force:health.error`）的执行行**整字相同**
  （`[agent] agent.dossier → pending：…`），证据包的「候选动作」行同样是两个一模一样的 `` `agent.dossier` ``。
  修法（N119 那条纪律补到这两处，**身份渲染器只留一份**）：
    ① `actTag(p)`（取 `args.topic || step || which`）从 `loop_core` 搬进 **`loop_brief.js`** 并导出
      —— 住那里的原因是**不成环**（`loop_act` 已经 require `loop_brief`；反过来 require 会成环）；
    ② `loop_act.executeOne` 的执行行加 `actTag(item)`（`loop_core` 的计划行改用它，`loop_brief` 的候选动作行也用它）；
    ③ 三条常驻断言（`test_loop_round.js` §N169）：不同 `args` 的两行**必须可分辨**且各带身份；没有身份的动作**不许加尾巴**；
      三处（计划行/执行行/候选动作行）用的是**同一个** `actTag`（静态锁）。
  负向对照：把执行行里那半句 `actTag(item)` 拿掉 ⇒ 两行**又变成逐字相同**，套件里两条**全红**。
  判据：`node test/test_loop_round.js` ⇒ **71 项全通过**（69 → 71）；`npm run check` ⇒ exit 0。
- **N170（N161 那条聚合**第一次在真台账上开火**就印了半句**推断**：「git 读不到 N 轮」对 N157 之前的老记录不成立；2026-09-29）**：
  起因（真跑第 44 轮时为验 N169 顺手再跑一轮，那一轮**起点是脏的**（我自己没提交的改动）⇒ R2 把两个 agent 动作
  全挡下、`droppedByDirty` 非空 ⇒ **N161 的聚合条第一次真的开火**）：句子印出
  「最近 10 轮里有 3 轮的代码/agent 动作被起点状态挡下（第 35、40、44 轮；起点脏 3 轮 · **git 读不到 2 轮**）」——
  而第 35/40 轮是 **N157 之前**的记录，那时 `loop_core` 把同一个动作**两列一起推**（git 明明读得到也写
  `droppedGitUnsafe`）⇒ 那半句**是推断、不是事实**（正是 N157/§N164 注释里点过的形态）。
  修法（判不了就说判不了 + 分桶）：`startBlockedFacts()` 改成三桶 —— `dirtyOnly`（只脏）/ `gitOnly`（只有 git 读不到）/
  `both`（**两列都有** ⇒ 判不了是哪种）；聚合句按桶印，并在 `both` 非空时点名那几轮与原因
  （「N157 之前两列一起推 ⇒ **判不了**是哪种，以 `droppedByDirty` 为准」）。真台账实测：
  「（第 35、40、44 轮；**起点脏** 1 轮 · **git 读不到** 0 轮 · **两列都有** 2 轮（第 35、40 轮 —— …判不了是哪种…））」。
  ⚠ 这一改**连带修正了两条守卫**（都是被真输出照出来的）：
    · `test_loop_report.js` §N119 的静态锁认的是"那行选择器住在 `loop_core`"⇒ 渲染器搬走后它红了 ⇒ 判据改成
      核 `loop_brief.actTag` 的选择器 **+ 三处共用**（意图不变，位置跟着实现走）；
    · `test_loop_cli.js` §N98 对照的负向判据写的是**裸** `/判不了/` ⇒ 任何一句诚实的"判不了"都会把它误判
      （本轮实测就这么红的；N161 那句本来也不该被它管）⇒ 改成盯住**它自己那一句**的特征串 `都没记 \`dir\``。
      ⚠ 教训：**负向判据必须指名道姓**，否则它会变成"一改文案就红"的噪音源。
  判据：`node test/test_loop_regressions.js` ⇒ **76 项全通过**（75 → 76）；`node test/test_loop_cli.js` ⇒ 29 项通过；
  `node test/test_loop_report.js` ⇒ 110 项通过；`npm run check` ⇒ exit 0。
- **N168（`scripts/lint.js` 的**规则体**从来没有任何测试碰过：把某条规则改成恒真（只留 `log("②…")` 那行）也能过；2026-09-29）**：
  起因（N167 刚给"常量"上了棘轮，接着问"那**规则的身子**呢？"）：实测 `grep -rn "scripts/lint.js\|npm run lint" test/`
  ⇒ 全仓测试里**一次都没有**调用过 `scripts/lint.js`（唯一命中的是 `tools/nginx_lint.js`）。而 `npm run check`
  里跑 lint 的那一条命令就是它 ⇒ 把规则②（文件长度棘轮）或规则①（数据根纪律）的**身子**改成恒真、
  只保留 `log("[②…")` 那一行（`lintRules` 仍数到 6）不会有任何门发现：**红线"热点文件只许拆分"与
  "数据只能走数据根"就静默失效了**（前者是 `lint_baseline.json` 的守卫，后者是 P4 的根纪律）。
  修法（`test_constraints.js` §7b，4 项）——给最要紧的两条规则补**真·负向用例**：
    ① 对照：**没种坏文件**时 lint 必须全绿（否则分不清"种出来的红"与"本来就红"）；
    ② 在 `test/` 下临时种一个 **804 行**的未入基线文件 ⇒ 规则②必须报 `file-length`（含"上限 800"）；
    ③ 在 `src/core/` 下临时种一个"把 `market_latest.json` 写进项目根"的模块 ⇒ 规则①必须报 `data-paths`；
    ④ 探针清掉后 lint 回到全绿（判据里包含"把仓库清干净"）。
  ⚠ **不给 `lint` 加"扫描根重定向"开关**（与 `DSH_DIST_DIR`/`DSH_CLEAN_ROOT` 不同——那两个是清产物用的）：
  给**门禁**配这种开关，等于把"把根指到一个干净目录"变成一条绕过门禁的路。靶子因此是**真仓库**里的临时文件，
  `finally` 里必删。
  ⚠ 负向对照：把规则②的 `bad("file-length", …)` 那句改成 `if (false && n > HARD_CAP)`（规则数仍是 6）⇒
  804 行那个探针**不再报**、套件里②那条**红**；改回即绿 ⇒ 这条守卫真能抓住"规则被掏空"。
  ⚠ **第一版自伤了一次**：探针源码原本**直接写在测试文件里**，于是规则①扫到的是**测试文件自己那一行**
  （报 `test/test_constraints.js:362 通过 ROOT 访问项目根的数据文件 …`）—— 和 `test_dashboard` 那条
  "别在注释里写旧代码字面量"是同一个坑。修法：探针源码**拼**出来（`"path." + "join(ROOT, …)"`）。
  判据：`node test/test_constraints.js` ⇒ **97 项全通过**（93 → 97）；`node scripts/lint.js` ⇒ 通过；
  `npm run check` ⇒ exit 0。
- **N167（棘轮的**实现常量**没人守：把 `lint.js` 的容差从 5 调到 999，文件长度规则就一条都不报；2026-09-29）**：
  起因（顺着 N165 再问一句"那改**实现**呢？"）：N165 保住了"**基线文件**被改"这条路；但门禁的宽严还有一半在
  **实现**里 —— `scripts/lint.js` 的 `TOLERANCE` / `HARD_CAP`（文件长度规则的容差与新文件上限）与
  `scripts/constraints.js` 里 `DOC_CLAIMS[].tol`（文档数字的容差带宽）。实测：
  `grep -rn "HARD_CAP\|TOLERANCE" test/` = **0 处**（这两个数此前没有任何守卫），而基线里也没有它们
  （`grep tol scripts/constraints_baseline.json` 无）。后果与 N165 同形：agent（或任何动作）把它们调大 ⇒
  门禁"看起来全绿"（文件长度一条不报 / 文档数字漂了也不红）⇒ 环路把它当成果 `committed`。
  修法（都在 `constraints.js`，不碰任何基线、不改任何判据）：
    ① 抽出两个纯函数 `lintKnobs(src)` / `claimTols(claims)`（可单测；解析不出 ⇒ `null`）；
    ② `gateState()` 把两者带进门禁状态（于是基线里将来会记上，`--update` 的"变松就拒绝"也管得到它们）；
    ③ `compareGates()`：`TOLERANCE > 5` / `HARD_CAP > 800`（写死的上限）或比基线**升**了 ⇒ 违例；
       claim 的任一容差**升**了 ⇒ 违例（"带宽只许收窄"）；解析不出 ⇒ 违例（读不到数就当违例，不许静默跳过）；
    ④ `gateWeakening()` 同步（`--update` 拒绝把这两处记松）。
  ⚠ 给旧夹具留了活路：`cur` 里**没有** `lintKnobs` 字段时只给提示、不判违例（那是合成/历史门禁状态）——
  真跑由 `gateState()` 提供，而这一点由常驻断言钉住（见下），不会变成绕过口子。
  常驻化：`test/test_constraints.js` §5 加两条：① 真 `lint.js` 的两个常量在写死上限内，且 `gateState()` 真的
  把它们带出来（否则检查被静默跳过）；② 合成 `TOLERANCE = 999` / `HARD_CAP = 99999` / 容差升 ⇒ 判违例，
  对齐基线 ⇒ 干净，`lintKnobs("没有这个常量").tolerance === null`（解析不出要能被认出来）。
  负向对照：把 `scripts/lint.js` 的 `TOLERANCE` 临时改成 **999** ⇒ `node scripts/constraints.js --check`
  当场报「lint 文件长度容差（TOLERANCE） = 999 已超过写死的上限 5（棘轮只许收紧）」，且套件里那条**红**；改回即绿。
  判据：`node test/test_constraints.js` ⇒ **93 项全通过**（91 → 93）；`npm run check` ⇒ exit 0。
  ⚠ 跑门时 `ws-code-mb` 那条 claim 报了「AGENTS.md 写 6，实测 8（超出容差 ±1）」——`node scripts/ws_size.js`
  实测代码/配置/测试/文档 = **278 个 / 7.5 MB**（四舍五入 8）。按 claim 的设计**刷新说明书里的那个数**
  （6 → 8），**不是**改基线、也没动带宽 ⇒ 再跑门 exit 0。
  顺手归档 roadmap（`--keep=22 --apply`）：主文件 **1392 → 976 行**（33 → 23 节），10 节逐字节搬进
  `docs/roadmap/2026-Q3-8.md`（1015 → 1422 ≤ 2500），主文件上限又重新有余量。
- **N166（§二 红线表的**判据列**此前是自由散文 —— 写「有守卫」也能过；现在每行都要**逐字点名**一条真断言；2026-09-29）**：
  起因（把那张表最后一个没被机器核过的列补上）：`test_loop_docs.js` 已核了**行数**（≥18 的棘轮）、每行四格、
  「判据」列非空、`§N/§A` 引用不悬空、实现符号能解析 —— 但**判据列的内容**只有"非空"这一条：
  把「清理未跟踪文件必须带 `-e data/dist/backups` 且**绝不用 `-x`**」换成「有守卫」照样绿。
  而这张表的抬头自己写着"表里的符号都是真的，**且每条都点名守它的那条断言**"（§N68 的由来）。
  实测（探针把每行的引号片段拿到 11 套环路套件里逐字找）：**18 行里 16 行本来就命中**，
  `R9`（「alerts 默认不执行，要 --allow-push」）与 `R11`（三句 `⇒ blocked/converged=false`）是**转述**
  —— 写的是自己的话，不是那句断言。
  修法：① 把 `R9`/`R11` 的引文换成套件里的**原文**（`闸门 A16：alerts 会真推送 ⇒ 默认不执行，要 --allow-push`；
  `有 blocker 但无可用动作 ⇒ phase="blocked"、converged=false、stop=true` 等三句）；
  ② `checkRedline()` 多算一个 `weakCriteria`：每行的判据列至少要有一个引号片段（「…」或 `` `…` ``，≥6 字）
  在 11 套环路套件里**逐字**找得到（两侧都剥 `**`、把空白压成一个空格再比）；③ 两条断言：
  每行都点名（≥18 行）+ **自测**（合成的「有守卫」必须被抓、逐字引文必须干净）。
  ⚠ 顺带核过一个**假警报**：`R2` 那行的实现列里有 `\|\|`（转义的字面量竖线），一度怀疑它会把那一行切成 6 格
  —— 用真文件复核过：套件的切分正则在 `\|\|` 上**不切**（4 格 ✓），那次是探针自己把正则写成了双反斜线。
  常驻化：`test/test_loop_docs.js` §4b（2 项）。负向对照：把 `R9` 的引文改回转述 ⇒ 该条**红**并点名 `R9`，改回即绿。
  判据：`node test/test_loop_docs.js` ⇒ **14 项全通过**（12 → 14）；`npm run check` ⇒ exit 0。
- **N165（提交清单是从 `git status` 反推的 ⇒ **agent 放松门禁基线也会被一起提交**，而门禁拿基线当参照 ⇒ 棘轮被静默放松；2026-09-29）**：
  起因（把"基线不许被绕过"这条红线追到**提交那一步**）：`loop_core` 的提交路径是
  `paths = gitMod.changedSince(root, run).files`（**整棵工作树的改动面**）⇒ 谁写了文件谁就进提交，
  而 `loop_act` 的 `writesBaseline` 闸只拦**白名单动作**（要 `--allow-baseline-update`）。
  `--agent-cmd` 那条路是外部进程：它照着证据包里那条 `fixer.baseline-record` 的命令**自己放松基线**
  （改 `scripts/lint_baseline.json` / `constraints_baseline.json` / `assert_counts.json`）时，
  环路会照常跑 `npm run check` —— 而**门禁正是拿基线当参照的** ⇒ 门是绿的 ⇒ 记 `committed`（成功）⇒
  **棘轮被静默放松**，而台账上那一轮看起来还是一次成功的修复。本仓红线明写"不为让测试变绿而抬基线"。
  修法（三处，都不碰基线本身）：
    ① `loop_core` 从改动面里挑出**三个门禁基线文件**（路径精确匹配，`\` 归一）⇒ 作为 `baseTouched` 进 phase 派生；
    ② `loop_phase.derive()`：`need === "code"` 且 `baseTouched` 非空且**没开** `--allow-baseline-update`
       ⇒ `phase = failed`、`stop`、`needsHuman = true`，**不提交、不回滚**（改动**留在工作树**里，人工审阅后自己提交）；
       显式开闸（白名单里唯一合法的放松通道）照旧 `committed`；
    ③ 理由进**判据清单**（`result.verify.checks` 里加一条 `{name:"门禁基线未被放松", ok:false}`）——
       `--status` 的「未过验证的轮次——失败判据逐条点名」只读 `verify.checks`，否则台账里只剩一句 `failed`
       （§N125 的同一课：原因不能只在日志里）。
  常驻化：`test/test_loop_round.js` §N165（3 项）：① **端到端**（夹具里让动作写一份 `scripts/assert_counts.json`）
     ⇒ `phase=failed`、`git.commit` 一次都没调、`needsHuman=true`、文件**仍在工作树**、`committed` 快照里没有它，
     且判据清单里有那条；② 负向：显式开闸 ⇒ 照旧 `committed`；③ 负向：改动面里没有基线 ⇒ 照旧 `committed`
     （含一次真一轮，防"把普通代码轮也挡下来"）。
  负向对照：把 `loop_phase` 那条 `if` 临时改成恒假 ⇒ 端到端那条**红**（`phase=committed / committed=true`，即
     被放松的基线**真的会被提交**），改回即绿。
  判据：`node test/test_loop_round.js` ⇒ **69 项全通过**（66 → 69）；12 套环路 + `lint` + `constraints` ⇒ 全绿；
  `npm run check` ⇒ exit 0。
- **N164（清理器唯一**没有年龄闸**的一档：刚切完 1 秒的 `*.bak-cutblock`（那一刀的**回滚副本**）立刻进删除计划；顺带给三档补上真靶子；2026-09-29）**：
  起因（把"唯一会真删东西的入口"再核一遍）：`cleanup.js` 共六档 —— `dist-zips`/`briefs`/`park` 各有守卫，
  `backups`/`devout` 有年龄闸，**只有 `cutbak` 既没有年龄闸、也没有任何判据**。实测（在真仓里放一个刚建的探针文件，
  跑完即删）：`node scripts/cleanup.js --only=cutbak` 立刻把它列进计划 ——
  `· [cutbak] tools\_probe_fresh.bak-cutblock（0.00 MB，cut_block.js 的手术留档（验证通过后应删））`，
  而它是 `cut_block.js` 那一刀的**回滚副本**（"验证通过"**没有任何机器判据**）⇒ 一条 `node scripts/cleanup.js --apply`
  就可能在手术中途把唯一副本带走。这与本仓对**其它**回滚副本的处置正相反（`loop_botched/*.patch` = 「本项**没有**删除档位」）。
  修法（两处）：
    ① `cutbak` 加**年龄闸**（与 `backups`/`devout` 同一档：`> --days` 天，默认 30 才进计划），抬头那行也改准；
    ② 顺手补**可测性**：`backups`/`devout`/`cutbak` 三档此前**根本没法测**（扫描根写死 `ROOT` —— 本套件自己的注释
       就写着这条"没开关 ⇒ 只能钉真目录逐字未变"）⇒ 加 `DSH_CLEAN_ROOT`（与 N88 的 `DSH_DIST_DIR` 同形），
       覆盖时报告里**打出扫描根**，且**停车区不参与**（它住在真仓库里，免得"扫描根"与"停车区"各指一棵树）。
  常驻化：`test/test_loop_cleanup.js` §10（3 项，全部在重定向的临时树里做真删除）：
    ① 旧的进计划、**刚创建的三份不进**（且打出扫描根）；② `--apply` **只删旧的**、三份新的原样还在；
    ③ 负向：`--days=9999` ⇒ 三档一个都不进计划（年龄闸真的按 `--days` 走）。
  负向对照：把 `cutbak` 的 `ageDays(f) > DAYS` 拿掉 ⇒ **2 项红**（刚建的那份进计划、`--apply` 把它带走）。改回即绿。
  实测：`node test/test_loop_cleanup.js` ⇒ **32 项全通过**（29 → 32）；`node test/test_archive_park.js` /
  `test_constraints.js` / `test_loop_regressions.js` ⇒ 全通过；`node scripts/lint.js` ⇒ 通过；`npm run check` ⇒ exit 0。
- **N163（把 N162 那类"假红"扫一遍：24 个套件在**空数据根**下的运行期项数；并让「基线偏松」看得见；2026-09-29）**：
  起因（N162 只修了一个例子，得知道还有几个）：`assert_counts` 自己的注释靠一条假设 ——「数据缺失时套件是
  **直接崩**（exit 1）而不是'少跑几项'」，而 N162 实测 `test_dashboard.js` 恰好是反例（无持仓 ⇒ 586 → 583、exit 0）
  ⇒ 那条假设**没人核过**。用 `DSH_DATA_DIR=<空目录>` 把 `npm run check` 里的 **24 个套件**各跑一遍（真跑，不是静态扫）：
  · **17 个**：空数据根下项数与正常态**逐个相同**（如 `loop_safety 72`、`loop_ledger_view 95`、`auth 117`）；
  · **6 个**：**直接崩**（exit 1、解析不出项数）⇒ 正是注释里假设的那条路，`assert_counts` 会判「没跑通」：
    `dashboard` / `loop_calendar` / `loop_report` / `loop_ledger_facts` / `futures` / `ai`；
  · **1 个**：`test_cyq.js` exit 1 且项数 197 → **134**（部分跑完就崩）—— 同样被判「没跑通」（注释里也记着这个数）；
  ⇒ **结论：N162 那种"静默少跑几项"只剩它一个，已经修掉；这条假设现在真的成立**（可复核：`node <脚本>` 见下方判据）。
  顺手加的第二件事（**基线偏松要看得见**）：这条棘轮只拦"下降" ⇒ 基线可能长期停在远低于当前的数上 ——
  实测 `node scripts/assert_counts.js` 报出 **6 个套件**：
  `loop_safety 51→72`、`loop_round 35→66`、`loop_regressions 66→75`、`loop_report 84→110`、`loop_ledger_view 51→95`、
  `loop_docs 8→12` ⇒ **它们掉一半也仍然绿**，而门面上写着"只许不降"。修法：门禁模式多一条**提示**
  （列出偏松的套件与 `基线→当前`，并给出收紧命令），⚠ **不判违例、不自动改基线**（收紧是 `--update`，要人点头）。
  常驻化：`test/test_constraints.js` §5b 加一条（偏松 ⇒ 有提示且不判违例；持平/微升 ⇒ **不许**提，防噪音）。
  负向对照：把那段临时置空 ⇒ 该条**红**，改回即绿。
  判据：`node test/test_constraints.js` ⇒ **91 项全通过**（90 → 91）；`node scripts/assert_counts.js` ⇒ exit 0
  且打印那 6 个偏松套件；`npm run check` ⇒ exit 0。
- **N162（`test_dashboard` 那条「评估上下文可构建」在**无持仓**这个合法状态下会让整门**假红**；而环路把 `npm run check` 当验证判据 ⇒ 假红 = R3 回滚掉真活；2026-09-29）**：
  起因（给 N161 跑门时撞到的**环境态**失败）：`npm run check` 红在 `test_dashboard.js` 的
  「评估上下文可构建（快照+日线+持仓）」。实测 `AS.buildContext()` ⇒ `{error: undefined, map: true, pool: 0, positions: 0}`。
  根因：默认 `ALERT_SCOPE=pos` ⇒ `pool = positions.map(…)`（`alerts_server.buildContext`），**没有持仓时池子本来就该是空的**；
  而那条断言写死 `pool.length > 0`，且同一套件别处**早已显式容忍**"无 admin 持仓"（`skipNote("…尚无持仓记录")`）
  —— 同一份自检里两个相反的前提。
  代价（为什么这属于环路工程）：环路的验证判据就是 `npm run check`（R3：门红必回滚），而 `assert_counts.js`
  自己的注释写着"一次假红就会把这一轮的真代码活丢掉" ⇒ 在"用户清空持仓 / 全新部署"这类**合法状态**下，
  环路会把好的改动回滚掉，人只看到一次红门（而这次红与那轮改动毫无关系）。
  修法（两处，**不动数据、不放宽判据**）：① 断言按**数据分档** —— 有持仓 ⇒ `pool.length > 0`（照旧强），
  无持仓 ⇒ `pool.length === 0`（这才是对的）；② 加一条**静态回归锁**（沿用本套件既有的 `TDCODE` 剥注释写法）
  钉住分档写法，并禁止 `ctx.pool.length > 0` 回潮。
  实测：`node test/test_dashboard.js` ⇒ **583 项全通过**（581 通过 + 1 失败 → 583）；负向对照（把那句临时改回写死）
  ⇒ **2 项红**（断言本身 + 回归锁），改回即绿。
  ⚠ **修完带出的三件事（都当场量过）**：① 那两处编辑让 `test/test_dashboard.js` 从 **3145 涨到 3163**
  ⇒ `lint` 的 file-length（基线 + 容差 = 3150）立刻判违例 —— 而这正好把上一条链路演示了一遍：仓里一有门禁违例，
  诊断就多出 `fixer.baseline-record`（focus=gate）⇒ 同一轮 `PF.all` 从 **13 变 14**；于是 ② `test_loop_report.js`
  §N156（**N156 那轮我自己写的**横向守卫）把 `全量` 写死成 `13` ⇒ **假红**。修法：注释压到 **3149**（**不**动基线）、
  那条守卫改成 `Number(h156[0]) >= 13`（要钉的是"两面同源 + 夹具真的挡下 13 条"，不是"总数恰好 13"）。
  ③ **更硬的一条 —— `assert_counts` 的"棘轮陷阱"**：`test_dashboard.js` 里 **3 条**数据相关判据用 `skipCheck`
  跳过（`chk` 才计数）⇒ 无持仓时运行期项数 **586 → 583**，而基线固定 **586** ⇒ `npm run check` 末位的
  `assert_counts` 判「运行期项数下降」。这与它自己的注释相反（"数据缺失时套件是直接崩，不会少跑几项"）。
  修法：那三条**无条件注册**（无持仓时判"判不了/无可失真"并写进 detail，`skipNote` 仍照印）⇒ 实测 **586 项**、
  `node scripts/assert_counts.js` ⇒ **exit 0**（「23 个套件全部未下降」）。
  ⚠ **数据面观察（本仓红线：不手改 `data/`，只如实报）**：`data/positions.json` 在 2026-09-28T17:05:59Z 被写成
  `{accounts:{admin:[]}}`；4 秒前的那份 `.bak` 里是 `[{code:"300058",…,cost:1,shares:null}]`（正是前端 UI 的行形状：
  `cost: price || null, shares: null`），而 `server.js` **只在 `POST /api/positions` 时写盘**（GET 只读）⇒
  **不是这两个测试写的**（`test_dashboard` 的写入按原状还原、`test_picks` 那次是纯内存注入）——
  最可能是仪表盘客户端把本地（空/一条）列表推了上去。**可回滚的副本**：
  `backups/longhist/data/positions.json`（2026-09-21，admin 2 行：`603893 瑞芯微 190.071×200`、`300058 蓝色光标 13.875×4800`）。
- **N161（N154 抓到的"半成品 ⇒ 之后每轮只能干数据活"那段时间，`--status` 的聚合面**一个字都不说**；2026-09-28）**：
  起因（把 N147/N154 那件事补到聚合面）：起点被 R2 挡下（起点脏 / git 读不到）时，代码/agent 动作一轮全丢 ——
  这件事此前有三个**逐轮**出口（N147 的警告行、N154 的「半成品」告警、N155/N156 的计划账行），
  但**只讲那一轮**：真台账第 33/35/40 轮都被挡下，而 `--status` 的聚合面「需要人工确认」里**一个字都没有**
  ⇒ 运维/agent 得逐轮去读 plan-account 才知道"环路已经好几轮干不了代码活了"（N154 的形态：某一轮留下半成品 ⇒
  **之后每一轮**都只能干数据活，而没人把这段时间串起来）。
  修法（**不新增键**，只多一条聚合项）：
    ① `loop_ledger.startBlockedFacts(led, {windowSize})` —— 最近 10 轮里哪些轮被起点挡下（分因：`dirty` / `gitUnsafe`
       两个**轮号数组**）＋ `latest`（**最近一轮是否也被挡下**）；**唯一实现**；
       ⚠ 只数**轮数**、不把两个数组相加 —— N157 之前的轮次两列可能同值（旧实现两列一起推），相加会重复计数；
    ② `attentionItems(led, {startBlocked})` ⇒ **只在 `latest` 为真时**成条（「最近 10 轮里有 K 轮的代码/agent 动作
       被起点状态挡下（第 …；起点脏 X 轮 · git 读不到 Y 轮），**含最近一轮** ⇒ 先提交/清理工作区 —— **不是
       「没有可用动作」**」）。⚠ **有意不给永久报警**：以前脏过、现在干净了 ⇒ 一条都不报（§N58 的教训）；
    ③ `scripts/loop.js` 两个面（`showStatus` / `statusJson`）都把这份事实传给 `attentionItems` ⇒ 人看面与
       `--json` 的 `attention[]` 同源。
  实测：真台账 `startBlockedFacts` = `{rounds:["33","35","40"], dirty:[33,35,40], gitUnsafe:[33,35,40], latest:false}`
  ⇒ **不成条**，`--status` 仍是「需要人工确认 3 项」（**没有假阳性**；这也说明老轮次两列同值的情形不会把数算重）。
  常驻化：`test_loop_regressions.js` §N161（2 项）：① 最近一轮也被挡下 ⇒ 聚合面点名轮数 + 分因轮数 + 轮号 +
  「不是「没有可用动作」」；② **负向**：以前脏过而最近一轮干净 ⇒ 不出现；一次都没脏过 ⇒ 也不出现。
  负向对照：把条件临时改成 `sb.latest || true` ⇒ 负向那条**红**（这正是"永久报警"要拦的形态），改回即绿。
  判据：`node test/test_loop_regressions.js` ⇒ **75 项全通过**（73 → 75）；`node scripts/loop.js --status` ⇒
  真台账仍 3 项、`--json` 的 `attention` 与之一致；`npm run check` ⇒ exit 0。
- **N160（计划里有**白名单外的动作**（动作表漂了）此前与"正常的 blocked/deferred"长得一模一样：`unknownActions` 写进记录却**全仓没有读者**；2026-09-28）**：
  起因（把 A1/A7 "失败必须是失败"那条线再拉一遍）：`unknownActions` 是记录里的一个字段，实测 `grep -rn unknownActions src scripts test`
  **只有 3 处命中，全是写入与打日志**（`loop_core` 算/记/印）⇒ **没有任何判定读它**。于是"表漂了"这种表级故障
  （规则表发出的动作 id 在 `loop_act.ACTIONS` 里不存在）只会得到 `skipped`（`a.run` 之前就被拒执行）⇒
  `errActs` 为空 ⇒ `derive()` 把它归成 `blocked`/`deferred`。**实测**（进程内删掉 `data.flow-gap` 的登记再跑一轮）：
  `unknownActions:["data.flow-gap"]`、`phase=blocked`、`needsHuman=false`、`executed=["data.flow-gap:skipped"]`
  —— 结论读起来是"循环在等开闸"，真相是**这个动作永远不会被执行**。
  修法（三处，都不碰基线）：
    ① `loop_core` 把 `unknownActions` 交给 `derive()`（此前只进记录与日志）；
    ② `loop_phase.derive()`：有白名单外动作 ⇒ 一律 `needsHuman = true` + 一句点名的日志（「…**动作表漂了**…
       **不是「没有可用动作」**——修好表再跑」）；且**一个动作都没做成**时记 **`failed`**（不是 `blocked`/`deferred`）
       ⇒ 退出码非 0（`scripts/loop.js` 的汇总把 `failed` 判为 1）——注意这里**不会触发回滚**（本支没有动作跑过）；
    ③ `loop_ledger.attentionItems()`：**最近 10 轮**里哪一轮的计划含白名单外动作**要成条**（点名轮号与动作 id）
       —— ②只覆盖"一个动作都没做成"那种；**部分成功**的轮次（其余动作照做、这一个被拒）此前一个字都没有。
  常驻化：`test_loop_round.js` §N160（2 项，进程内删/还登记）：① 表漂了 ⇒ `phase=failed` + `needsHuman=true` +
  日志点名 + 那一个动作 `skipped` 且无 `ok`；② **负向**：登记完好 + 回填真补上缺口 ⇒ `unknownActions` 空、
  日志里没有「动作表漂了」、`needsHuman=false`、相位 `verified`（不许误伤健康的一轮）。
  `test_loop_regressions.js` §N160（2 项）：聚合面成条（点名轮号 + 动作 id）／`unknownActions` 全空时**不出现**。
  负向对照：把 `attentionItems` 那段临时置空 ⇒ 聚合面那条**红**；把 `derive` 的 `|| unknown.length` 拿掉 ⇒
  轮级那条**红**（第一次跑就是红的，见上面的实测）。
  判据：`node test/test_loop_round.js` ⇒ **66 项全通过**（64 → 66）；`node test/test_loop_regressions.js` ⇒
  **73 项全通过**（71 → 73）；`node scripts/lint.js` / `node scripts/constraints.js --check` ⇒ 通过；`npm run check` ⇒ exit 0。
- **N159（聚合面那句把**条目**说成「个动作」**：真台账把 7 说成 7 个、20 说成 20 个，去重后各只有 **1** 个；2026-09-28）**：
  起因（读自己写的那句话）：N157 之后重读 `--status`，那句「最近 10 轮里有 **7** 个动作**一直没跑**（等开闸 / 等 agent）；
  另有 **20** 个只是**在等步骤守卫放行**」里的两个数，与 `waitItems()` 的实际内容对不上 —— 实测
  `waitItems(真台账)`：human **7 条条目 / 去重后 1 个动作**（`agent.dossier`）、clock **20 条条目 / 去重后 1 个**
  （`data.chain-step`）。根因：`waits`/`clockWaits` 是**逐轮条目**（同一条 blocker 每一轮都留一条等待，而真台账里
  那条 blocker 连着 40+ 轮没消），而句子写成「N 个**动作**」⇒ 放大 7× 与 20×。后果不是数字好看不好看：
  读它的人（或照它写 runbook 的 agent）会去找一堆**根本不存在的**"卡住的动作"，同时**低估**真正有用的结论
  ——"其实只有一个 `agent.dossier` 在反复等人、一个 `data.chain-step` 在等收盘"。
  修法（不新增键、不改任何判据）：`attentionItems()` 里那句改成**两个数都说**并**点名去重后的动作**
  （「…7 个**动作·轮次**条目一直没跑（等开闸 / 等 agent）—— 去重后只有 **1** 个动作：`agent.dossier`；
  另有 20 个条目只是在等步骤守卫放行（如未到收盘）—— 去重后只有 1 个动作：`data.chain-step`；那类会自己好、
  **不用你管**」）。⚠ 两个面（`--status` 人看面与 `--status --json` 的 `attention[]`）**同源**，所以一改两处都准；
  `waits`/`waitsClock` 数组本身仍是**逐轮条目**（机器面要轮号，能自己去重）⇒ **契约不变**、`note` 与 §七 都不用动。
  常驻化：`test/test_loop_regressions.js` §N159（2 项）—— ① 同一动作跨 3 轮各留一条 ⇒ 句子必须给出
  条目 3 与去重后 1，并点名 `agent.dossier`；② 负向：三个**不同**动作 ⇒ 条目 3 / 去重后 3，三个名字都在
  （去重不许把不同的动作并掉）。⚠ 放本套件而不是台账视图套件：后者加完 **801 > lint 对非基线文件的 800 硬上限**
  （不许删断言腾地方），本套件还有余量，抬头写的就是"**只在真跑里现过形**"。
  负向对照：把去重那半句临时去掉 ⇒ 2 项**全红**，改回即绿。
  判据：`node test/test_loop_regressions.js` ⇒ **71 项全通过**（69 → 71）；`node scripts/loop.js --status` ⇒
  真台账那句现在两个数都报、并点名两个动作；`npm run check` ⇒ exit 0。
- **N158（还拆分债：N157 把 `loop_core` 顶到 447（基线 445 + 容差 5 ⇒ 只剩 3 行）⇒ "计划守卫"整块搬进 `loop_plan_facts`；2026-09-28）**：
  起因（自查余量）：每轮开头都看一遍热点文件余量 —— N157 那三处补丁之后 `loop_core.js` **447** 行，
  距 `lint` 的长度棘轮上限（基线 445 + 容差 5 = 450）只剩 **3 行**，而本仓的纪律是"热点文件**只许拆分**"。
  切法按**同一主题**：这一段（"哪些动作这一轮不许跑" + 那两句警告）既不是观测也不是记账，而是**计划的守卫**，
  与 N151 搬出去的"减法账"（`facts()`/`line()`）在同一件事上 —— 于是搬进 `src/core/loop_plan_facts.js`：
    · `dropUnrunnable(plan, {gitUsable, gitDirty, kindOf, freshAvailable})` ⇒
      `{plan, droppedByDirty, droppedGitUnsafe, droppedFreshHealth, lines}`；
    · `lines` 是**已经渲染好**的警告句（宿主只 `log`）⇒ "措辞"与"事实"在同一处，宿主不再抄一遍；
    · **顺序不许换**：先 R2（起点）再 A3（健康面）—— 后者只看活下来的那些动作。
  ⚠ 两列仍**按原因互斥**（N157 的修法原样搬过来，不许退化回"两列一起推"）：起点脏 ⇒ `droppedByDirty`、
  git 读不到 ⇒ `droppedGitUnsafe`，警告句用两者并集（`dropped.concat(gitUnsafe)`）。
  常驻化：`test/test_loop_round.js` §N158（2 项，**直接单测纯函数**的四个分支 + 负向）—— 此前这些分支
  只有"整轮"间接覆盖：
    ① 起点脏 ⇒ 代码/agent 进 `droppedByDirty`（**不进** `droppedGitUnsafe`）、数据动作留着；git 读不到 ⇒ 进
       `droppedGitUnsafe`；`freshRequired` 且取不到健康面 ⇒ 进 `droppedFreshHealth`；警告句**只在真挡下时**才给（2 条）；
    ② 负向：干净起点 + 健康面在手 ⇒ `lines` 空、两个列表空、计划逐条原样。
  负向对照：把 `dropUnrunnable` 改回"两列一起推" ⇒ **3 条**独立断言同时红（N158 ① 与 N157 ③ 都盯着它 ——
  这正是"同一个假话被两个面各自钉住"的价值），改回即绿。
  实测：`loop_core.js` **447 → 433**（回到基线 445 以下）、`loop_plan_facts.js` 77 → 109；
  `node test/test_loop_round.js` ⇒ **64 项全通过**（62 → 64）；`node scripts/lint.js` ⇒ 通过（现在它报
  「已变短 src/core/loop_core.js 445 → 433 行（可跑 --update-baseline 收紧棘轮）」—— 本轮**不**去收，收紧基线要人点头）；
  顺手把 `docs/roadmap.md` 按季度归档（`--keep=22 --apply`：**1446 → 995 行 / 33 → 23 节**，10 节逐字节搬进
  `docs/roadmap/2026-Q3-8.md`，主文件上限 1500 又重新有余量）；`npm run check` ⇒ exit 0。
- **N157（五个读者里**只有运行日志这一面是哑的**：`droppedByFocus`/`droppedBySkip` 在 `src/` 里一次都没被印过；顺手抓到「git 读不到」的假标签；2026-09-28）**：
  起因（把同一件事的**第五个读者**补齐）：N155 补了人看面、N156 补了机器面，而这件事实的读者其实有五个
  —— 运行日志 / `--status` 人看面 / `--status --json` / 台账记录 / 证据包。实测（静态可核）：
  `grep -rn "droppedFocus\|droppedSkip" src/` 只有**写入方**（`loop_core` 计算 + 进记录 + 进证据包 meta），
  **一次 `log()` 都没有** ⇒ 被 `--skip` 砍掉 13 条的那一轮，日志只会说「计划 0 个动作」；而无人值守时
  **cron 日志常常是唯一看得见的东西**（`--quiet` 还只剩汇总）。
  修法（三处，**措辞只有一份**）：
    ① `loop_plan_facts.js` 新增 `accountOf()`（七个数量化）与 `line()`（那**一句话的唯一实现**，含"不许相加"的告诫）；
    ② `loop_core` 在计划定稿处调它并 `log("  计划账：…")` —— ⚠ **只在真挡下了东西时印**（否则每轮多一行噪音）；
    ③ `--status` 人看面那行改成**消费同一个 `line()`**（N155/N156 的渲染搬进唯一实现，措辞逐字不变 ——
       由 `test_loop_report.js` §N156 的两面同源断言当场核过）。
  ⚠ **本轮的第二个发现**（自查新面时被自己的新面打脸）：`loop_core` 旧实现把被 R2 挡下的代码/动作**同时**推进
  `droppedByDirty` 与 `droppedGitUnsafe` 两个列表 ⇒ "git 读得到、只是起点脏"的一轮，记录里 `droppedGitUnsafe`
  也非空，于是新那行会印「起点脏 **2** / git 读不到 **2**」（真数据根实测）—— 而"git 读不到"是**假话**。
  修法：两列**按原因互斥**（`gitUsable ? dropped : droppedGit`），那句警告用两者的并集（`dropped.concat(droppedGit)`）。
  ⚠ **历史轮次**（N157 之前）两列可能同值，别据 `droppedGitUnsafe` 判"当时 git 读不到" —— 这已写进
  `--status --json` 的 `note`（逐键索引）与 `loop_plan_facts` 的抬头。
  常驻化：`test/test_loop_round.js` §N157（3 项，进程内真跑整轮 + 收集 `log()`）：
  ① `--skip` 那一轮 ⇒ 日志里那行的**全量/计划/focus/skip** 与记录逐个相等（`.droppedBySkip.length > 0` 反空转）；
  ② **负向**：没挡下任何东西的默认轮 ⇒ 日志里**没有**这一行（否则每轮多一行噪音，人就学会忽略它）；
  ③ **起点脏**那一轮 ⇒ 「计划」是**起点/观测过滤后**那份（本轮第一版拿的是 `facts().plan`，真数据根实测里
     树脏时印「计划 2 条」而实际 0 条 ⇒ 被这条钉住），且 **git 读得到时「git 读不到」必须是 0**（上面那个假标签）。
  负向对照：把 `log()` 那一行临时改成 `if (false)` ⇒ ①**红**（②③ 照绿：② 判"不存在"、③ 判记录侧互斥）；改回即绿。
  判据：`node test/test_loop_round.js` ⇒ **62 项全通过**（59 → 62）；`node scripts/lint.js` ⇒ 通过
  （`loop_core.js` **445 → 447**，在容差 5 内 —— 这一处是**加长热点文件**，已按纪律记进 roadmap 的"还剩什么"）；
  `npm run check` ⇒ exit 0。
- **N156（N155 只补了**人看面** ⇒ 机器面仍读不到同一批事实：`--status --json` 的 `lastRound` 只有 `n/at/phase`、`rounds` 是**计数**；2026-09-28）**：
  起因（把上一个缺口**收干净**）：N155 让 `--status` 印出「最近一轮的计划账」，而同一份台账字段在**机器面**
  上依然读不到 —— 实测 `planAccount` 之前 `--status --json` 的 `lastRound = {n,at,phase}`、`rounds = 42`（**计数**），
  三个字段只躺在 `loop_log.json` 原文里 ⇒ **只读 JSON 的无人值守 agent** 看见「动作 0」时无法回答"N147–N152
  六轮补的那些字段到底说了什么"。这类"人看得到、机器看不到"正是 §N8 的**反向形态**（那一条是"算出来了只有
  证据包看得到"），也是本方案"两个面各说各话"的第 N 次。
  修法（**两面同源**，不是各写一遍）：
    ① 唯一实现搬进 `src/core/loop_ledger.js` 的 `planAccount(led)`（605 行，**不**在长度棘轮里）：
       `{recorded, fieldFrom, planAll, planned, droppedByFocus, droppedBySkip, droppedByDirty, droppedGitUnsafe,
       droppedFreshHealth}`；**缺失一格一格给 `null`**（不是 0：这三个字段 N148/N149/N151 才进记录，
       老台账/老轮次**就是没有**），`fieldFrom` = `planAll` **自第几轮起才有**（`null` = 本台账一轮都没有）；
    ② `--status` 人看面那一行（N155 写的）改成**消费同一个对象**（渲染归渲染，算账归算账）；
    ③ `--status --json` 新增顶层键 `planAccount`（**契约**：§七 的键清单 + `note` 的逐键索引同步更新；
       `test_loop_docs.js` §5 的键集合守卫与 `test_loop_cli.js` §26 的 `note` 逐键核会当场判违例 ⇒ 不许偷懒）。
  ⚠ 仍然**不许**：把缺失读成 0、把五个数相加去凑 `planAll`（`--focus`/`--skip` 同时生效时被两者同时挡下的动作
  两边都不算 ⇒ 相加是假账）—— 这两条在载荷的 `note`、人看面的文案、以及下面的断言里都写着。
  常驻化：`test/test_loop_report.js` §N156（2 项，真 spawn 两个面；那一套原本 755/800，加完 **782/800**）——
  同一份台账（**自己真跑一轮**造出来：N153 的夹具目录在它那一段末尾就 `rmSync` 了，本轮第一版踩到 ⇒ 读到空台账；
  也**不许**手写"我以为的记录形状"，§N146 的教训）的**人看那行**与 **`--status --json` 的 `planAccount`**
  必须给出**同一组数**（七个数字逐个比，含 `planned`/`skip`/`focus`/三类起点与观测），且与台账末轮记录逐个相等；
  再喂一份**老形状**的台账 ⇒ 两边**都**说"没记"（`recorded:false`、`planAll:null`、人看面「—」），**不许**出现 `0`。
  负向对照：把 `planAccount` 里那一格 `null` 改成 `0` ⇒ 负向那条**红**（这正是它存在的理由），改回即绿。
  判据：`node test/test_loop_report.js` ⇒ **110 项全通过**（108 → 110）；`npm run check` ⇒ exit 0。
- **N155（N148/N149/N151 把「计划被谁砍过」写进了**记录**、N150 交给了**证据包**，而**两个 CLI 面**都读不到 ⇒ 事后复盘只能看见「动作=0」；2026-09-28）**：
  起因（三种读者的**最后**一个缺口）：N153 上一轮刚为「证据包 / 记录」两面各写了一遍文案补了横向守卫，
  收尾自查时把**第三个读者**（人看面的 `--status`）也过了一遍 —— `grep` 实测 `planAll`/`droppedByFocus`/`droppedBySkip`
  在 `scripts/loop.js` 里**零命中**；顺带实测 `--status --json` 也**没有**：`lastRound` 只有 `n/at/phase` 三格、
  `rounds` 是**计数**（真台账 = 42）不是数组 ⇒ 这三个字段只有**台账原文** `loop_log.json` 与**证据包**（N150 的抬头块）
  读得到 — 而人是靠两个 CLI 面做复盘与告警的。后果：读 `npm run loop:status` 的人看见第 42 轮「动作=0」，
  **分不清**「这一轮本来就没动作」与「全量 13 条被人自己 `--skip` 砍掉了」—— 而 N151 加 `planAll` 的初衷恰恰是「读者不必自己减」。
  修法（`scripts/loop.js` 的 `showStatus`；该文件**不**长度棘轮）：表后加一行「最近一轮的计划账」——
  全量 / 计划 / 参数侧（focus · skip）/ 起点与观测侧（起点脏 · git 读不到 · 健康面不可重取）五类计数。
  ⚠ 两处**不许猜**（本仓反复栽在这里）：
    ① **老台账缺字段不许印成 0**：用 N84 的 `led.fieldFrom` 说清「本台账一轮都没有」/「自第 N 轮起才有」，
       缺的格子打「—」。实测真台账第 37–42 轮**一个都没有** `planAll`/`focus`/`skip`（`fieldFrom.planAll === undefined`），
       而 `droppedByDirty`/`droppedGitUnsafe`/`droppedFreshHealth` **有**（0/0/0）⇒ 同一行里必须混着说清。
    ② **五个数不许相加去凑全量**：`droppedByFocus`/`droppedBySkip` 各自是「换一组参数把 `plan()` 再算一遍取差集」
       （见 `loop_plan_facts.js`），`--focus` 与 `--skip` 同时生效时，被**两者同时**挡下的动作两边都不算
       ⇒ 文案里**明写**「不保证相加等于全量…别拿它们去凑账」（夹具故意给 `13 = 1 + 13` 这种对不上的账）。
  常驻化：`test/test_loop_ledger_facts.js` §N155（4 项，真 spawn `--status`）：① 新形状的轮次 ⇒ 全量/计划/五类计数
  逐个印对且点明是第几轮；② 五个数各自带名 + 明写不许相加（夹具的账**故意对不上** ⇒ 将来谁补一行 `=` 算术就红）；
  ③ 老形状 ⇒ 说「没记」+「本台账一轮都没有」，而 `全量 0 条` **必须不出现**；④ 最新一轮缺、更早某一轮有 ⇒
  按 `fieldFrom` 点名「自第 1 轮起才有」（把「有」说成「无」同样是错）。
  ⚠ **为什么放在台账事实套件而不是台账视图套件**：先写在 `test_loop_ledger_view.js` 里 ⇒ 那一套涨到 **819 行**，
  越过 lint 对**非基线文件**的 **800 硬上限**（`scripts/lint.js` 的 `HARD_CAP`）；按纪律**不许删断言腾地方**
  （那正是这条棘轮要拦的），于是搬进还有余量、且抬头写着"与人看的那一面、与磁盘对得上"的
  `test_loop_ledger_facts.js`（792/800）—— 视图套件回到 785 行 / **95 项不变**，站点数**没有**下降。
  负向对照：把那一行 `console.log` 临时掐掉 ⇒ 4 项**全红**（守卫不空转），恢复后 **76 项全通过**。
  判据：`node test/test_loop_ledger_facts.js` ⇒ **76 项全通过**（72 → 76）；`node scripts/loop.js --status` ⇒
  第 42 轮那行印出「全量 — 条 · 计划 2 条 · 起点脏 0 / git 读不到 0 / 健康面不可重取 0 ⇒ 上面的「—」是**没记**，不是 0」；
  `npm run check` ⇒ exit 0。
  ⚠ **还剩**：`--status --json` 的 `lastRound` 仍是 `n/at/phase` 三格（`rounds` 是**计数**）⇒ **只读 JSON 的 agent
  仍然拿不到这份计划账**。本轮**只**补人看面：改机器面要动 §七 的键契约与 `note`（`test_loop_cli` N86 逐键对），
  那是另一轮的账。两面**读的是同一批台账字段**（口径同源），只是读的位置不同（人看面 = `led.rounds` 末条）。
- **N154（`--agent-cmd` 的整轮路径**从没被穿过** ⇒ 补上；并发现「agent 失败后它写的半成品**既没回滚也没人提**」；2026-09-28）**：
  起因（补一个**覆盖缺口**）：`--agent-cmd` 是"把活交给外部 agent"的**唯一生产路径**，而此前只有
  **动作层**单测（`agent.dossier.run` 直调、N36 的引号探针、N135 的去重）+ A5 那条"agent 改的文件进提交"
  （那个文件是**数据动作**的钩子造的、**没经过 agent 那条命令**）⇒ 「起进程 → 改动面反推 → 门禁 → 提交」这一段
  **从没被整轮穿过**。`test/test_loop_round.js` §N154 用虚拟仓库把它补上，顺手**抓到一处真缺陷**：
  ⚠ **全失败的那一轮不会回滚**（`derive` 里 `!okActs.length` 分支先于 `codeFailed` 分支）—— 而失败的动作里若含
  **代码/agent 类**，**它可能已经改过文件**。实测（真临时仓库 + 真 git：假 agent 写一个未跟踪文件后退出 1）：
  `phase=failed`、`committed=false`、`reverted=false`、**`needsHuman=false`**，文件**留在树上**，
  轮内只有一句「✗ 1 个动作全部失败」⇒ 下一轮因**起点脏**禁用代码动作（R2），而**没人知道是这一轮留下的**
  （N147 那句只说"起点不干净"，不说**谁弄脏的**）。
  修法（`loop_phase.derive` 的全失败分支；有意**不自动回滚**）：若 `errActs` 里含 **`kind` 为 code/agent** 的动作
  ⇒ ① 如实印一句「⚠ 其中 N 个是**代码/agent 类**动作（…）⇒ 这一轮**没有回滚**（R3 只回滚「跑过、门禁没过」的轮次），
  **工作区可能留着半成品/未跟踪文件**：人工 `git status` 看一眼（那会让下一轮的代码动作因起点不干净被禁用 ——
  这不是「没有可用动作」）」；② 置 **`needsHuman`**。
  ⚠ **为什么不自动回滚**：那会销毁 agent 留下的半成品（可能正是人/git 要继续做的），而"报出来 + needsHuman"是可逆的；
  且 `revert()` 只还原**已跟踪**文件，未跟踪的半成品照样留下（要 `--revert-untracked` 才清）⇒ 自动回滚并不能真正把树弄干净。
  常驻化：`test/test_loop_round.js` §N154（4 项：**agent 那条命令真的被起了**（命令行带证据包路径、动作 `ok` + `cmds`）/
  **它改的文件流进了提交**（`added` 含 `src/agent_new.js`）/ **agent 非 0**（记 `error`、不提交、`failed`、
  `needsHuman=true`、两句警告都在）/ 负向 2：**只有数据动作**全失败时 `needsHuman` 仍 false 且不出现「半成品」那句）。
  判据：`node test/test_loop_round.js` ⇒ **59 项**（55 → 59）；`npm run check` ⇒ **exit 0**。见 roadmap §三百五十九。
  `loop_phase.js` 105 → **118**（未入长度棘轮）。
- **N153（同一轮的**三种读者**（人看面 / 台账 / 证据包）对"参数 + 被挡下的动作"必须说同一句话 —— 横向守卫；2026-09-28）**：
  起因：N147–N152 六轮分别在**三个读者**上补了"计划被谁砍过"（人看面 = N147 的警告 + N45 那条；台账 = N148/N149/N151 的字段；
  证据包 = N150 的抬头），而它们**各写了一遍文案** —— 本仓反复栽在"两个面各说各话"上，而这六轮**没有任何一条断言横着比**。
  本轮**只加守卫、不改产品代码**（一条真 CLI 的整轮 + 三面读同一份事实）：
  ① **参数**三面逐字一致（人看面那行 / 证据包那行 / 记录的 `focus`/`skip`）；
  ② **被挡下的动作**三面一致（证据包「--skip 砍掉 **13** 条」== 记录 `droppedBySkip.length` == 人看面 N45 那条警告点名的
     `chain.product-missing（动作 data.chain-step）`）；
  ③ 负向：**没发生的成因不许编**（这一轮 `droppedByFocus === []` ⇒ 证据包与人看面**都不许**出现 focus 那种排除句）
     且**减法账必须真成立**（`planAll === plan.length + droppedBySkip.length` 且 `planAll > 0`）。
  ⚠ **负向对照实测**：把证据包参数行里的 `skip` 故意吞掉 ⇒ 第①条**当场红**
  （`人看面=["data","data.chain-step,data.flow-gap"] / 证据包=["data","无"] / 记录=[…]`），恢复后绿。
  判据：`node test/test_loop_report.js` ⇒ **108 项**（105 → 108）；`npm run check` ⇒ **exit 0**。见 roadmap §三百五十八。
- **N152（"本轮预算不足"被当成**"在等开闸/等 agent"**（要人决定），而它其实是"等下一轮预算"（会自己好）；2026-09-28）**：
  自查（顺着 N143 那句"按证据说成因"往下核**分类**）：`--budget` 用完那一支在 `executeOne` 里
  **不记 `wait`** ⇒ 它落进「要人决定」桶（`waitItems` 把 `wait!=="clock"` 的都算 human）⇒ `--status` 会印
  「N 个动作**一直没跑**（等开闸 / 等 agent）」、N143 的聚合面还会把成因说成「在等 **开闸**」——
  而真相是**下一轮有全新预算、会自己好**（无人值守会为一件"下一轮就好"的事被叫起来）。
  实测（探针：`--once --budget=1` 在空数据根上）：13 个动作里 **12 个**是预算跳过（`status:"skipped"`、**无 `wait`**）、
  1 个才是 `deferred/gate`；而聚合面印的是「13 个在等 **开闸**」—— **把 13 个全说成在等开闸**（第二处假话）。
  修法（两处，都是"按证据说"）：
  ① `loop_act` 的预算支记 **`wait: "clock"`**（既有 token，语义 = 会自己好），detail 里写明"下一轮有全新预算 ⇒ 会自己好"；
  ② 聚合面不再写「<全部 N> 个在等 <某一种>」，改成**按 `wait` 类别分组计数**（新助手 `waitCountsOf`；
     `waitWordOf` 只有那一个调用点 ⇒ 删掉）：`13 个（时钟/自愈类×12 · 开闸×1）`。
  `--status` 的两处时钟文案同步（`waitsClock` 的注释 / 「另有 N 个动作**在等（会自己好的）时钟**：步骤守卫放行 / 本轮预算不足」）。
  常驻化：`test/test_loop_ledger_view.js` §N152（2 项：**动作层**（`budget:{leftMs:()=>1000}` ⇒ `status:"skipped"`、
  `wait:"clock"`、detail 含"会自己好"）/ **聚合面**（12 个 clock + 1 个 gate ⇒ 「13 个（时钟/自愈类×12 · 开闸×1）」且**不许**出现「13 个在等」）），
  另把 §N143 的四条断言改成新形态（`1 个（agent/人工×1）` / `2 个（agent/人工×2）` / `台账没记在等谁×1`）。
  判据：`node test/test_loop_ledger_view.js` ⇒ **95 项**（93 → 95）；相邻 cli 29 / ledger_facts 72 / report 105 全绿；
  `npm run check` ⇒ **exit 0**。见 roadmap §三百五十七。
- **N151（还拆分债：`loop_core.js` 445 = 基线 445 ⇒ 把"计划 + 参数差集"搬进 `loop_plan_facts.js`，并给出**减法账** `planAll`；2026-09-28）**：
  自查（每轮开头都看一遍热点文件的余量）：`loop_core.js` 在 N144–N150 七轮里被我连着加了七处补丁，
  已经涨到 **445 = 基线 445**（容差 5 ⇒ 实际余 5 行）—— 下一行改动就得为行数牺牲功能。
  按本仓既定做法（**热点文件只许拆分**，已按这条拆过 `picks_core` 22 个模块与环路 10 次）整块搬出：
  ① 搬什么：「计划（`loop_diag.plan` 唯一实现）+ `--focus`/`--skip` 两个差集」+ 它们共同的身份键口径
  （`action + JSON.stringify(args)`，与 `plan()` 自己的去重键同源）；
  ② 搬到哪：新模块 `src/core/loop_plan_facts.js`（Loop Engineering **第十九件**，`loop_core` 445 → **437**、余量 5 → **13** 行）；
  ③ 顺手补上"**减法账**"：新模块同时返回 `all`（**不按 focus/skip 过滤的全量**）⇒ 记录里多了 `planAll`，
  于是 `planAll ≥ plan.length` 成了一条可断言的不变量（读者不必自己把五个平行列表减一遍）。
  ⚠ `droppedByFocus`/`droppedBySkip` 的语义与身份键**逐字不变**（N149 的守卫跨过这次搬迁仍然全绿 ——
  这就是"搬而不改"的判据）；`loop_core` 只剩两行调用。
  ⚠ AGENTS.md 的模块计数同步（93 → **94**、`src/core` 54 → **55**、十八件 → **十九件**）——
  约束门 `src-modules` 当场核到（`node scripts/constraints.js --check` ✓ 一致（94））。
  常驻化：`test/test_loop_round.js` §N151（2 项：模块纯函数（`all ≥ planned`、空诊断 ⇒ 两个空数组、`idsOf([])` = `[]`，
  同时满足 lint ③ 的"src 模块都要被测试提到"）/ **端到端减法账**：被 `--skip` 砍掉那轮
  `planAll === plan.length + droppedBySkip.length`，默认轮 `planAll === plan.length` 且两个差集为空）。
  判据：`node test/test_loop_round.js` ⇒ **55 项**（53 → 55）；`node test/test_loop_docs.js` ⇒ **12 项**（契约 36 → 37 必在）；
  `node scripts/lint.js` ⇒ 6 条规则 ✓（`loop_core` 445 → 437，**7 个文件已变短**）；`npm run check` ⇒ **exit 0**。见 roadmap §三百五十六。
- **N150（证据包**不带「本轮参数」与「计划被谁砍过」** —— 那份输入是交给 agent 的，它会把"计划里就这些"当成"该做的就这些"；2026-09-28）**：
  自查（接着 N147/N148/N149 往下走：那三轮修的是**人看面**与**台账记录**，而证据包是**第三种读者**——外部 agent）：
  实测真证据包第 42 轮（61 行）：`focus`/`skip`/`dropped`/「参数」**一个字都没有** ⇒ 一个拿到证据包的 agent
  会把「计划里就这些」当成「该做的就这些」，而真相可能是**人自己** `--skip` 掉了 13 条（它会去修一件人明确排除的事）。
  修法（`loop_core` 传 2 个 meta 字段 + `loop_brief` 渲染 5 行，`loop_brief` **未入长度棘轮**）：
  `meta.params = {focus, skip, focusDefault}` + `meta.dropped = {focus, skip, dirty, gitUnsafe, freshHealth}`；
  证据包抬头多两行 —— 「- 本轮参数：focus=… · skip=…」（默认值照印「全部（默认）/ 无」）与
  「- ⚠ **计划被挡下**（**不是**「白名单里没有动作」）：--focus 挡在外面 N 条（…）；--skip 砍掉 N 条（…）」。
  ⚠ **老调用方**（`meta` 里没有 `params`，如 `test_loop.js` 那条纯渲染断言）**整块跳过**：不崩、也不许编。
  常驻化：`test/test_loop_report.js` §N150（3 项：纯渲染（参数行 + 被挡块 + 点名 `agent.dossier:{}` 这种**带身份**的条目）/
  负向（没有 `params` ⇒ 整块跳过；默认轮印「全部（默认）· 无」且没有被挡块）/ **端到端真 CLI 真写盘**：
  `--focus=data --skip=data.chain-step,data.flow-gap` 那一轮的证据包正文（47 行）里带上参数行与「--skip 砍掉 **13** 条」）。
  判据：`node test/test_loop_report.js` ⇒ **105 项**（102 → 105）；`npm run check` ⇒ **exit 0**。见 roadmap §三百五十五。
- **N149（被 `--focus`/`--skip` 挡在外面的动作**不进记录** —— N44/N45 只有人看面那句警告；2026-09-28）**：
  自查（接着 N147/N148 往下数"计划为什么这么短"）：记录里的 `plan` 是**过滤后**的，而"被 `--focus`/`--skip` 砍掉的"
  只出现在人看面那两句警告里（N44/N45）⇒ 只读 `--json` / 台账的 agent 看到"计划 0 条"，
  **分不清是"白名单修不了"还是"本来有 13 条、被人自己 `--skip` 掉了"**（两者下一步完全不同）。
  实测（真数据根）：`--skip=data.chain-step` 会让 13 条全消失，而记录里一个字都不说。
  修法（同一份 `plan()` 换参数再算一次取差集，**不另写过滤**）：新增 `droppedByFocus`（放开 focus、保留 skip 算出来 − 真的计划）
  与 `droppedBySkip`（保留 focus、放开 skip − 真的计划）；元素用**带身份**的 `action:<JSON args>` ——
  与 `plan()` 自己的去重键同源（⚠ **第一版只取 `action`**：`agent.dossier` 的不同 `topic` 被折叠成一个 ⇒
  差集永远为空，实测当场抓到并改成同源键）。
  常驻化：`test/test_loop_round.js` §N149（2 项：`--skip=data.flow-gap` ⇒ `droppedBySkip=["data.flow-gap:{\"days\":7}"]`
  且 `droppedByFocus` 空；`--focus=gate` ⇒ `droppedByFocus` 命中而 `droppedBySkip` 空 / 负向：默认轮两个列表都空且计划非空）。
  ⚠ 夹具口径：`dataRepo()` 默认只计划 **1** 条（`data.flow-gap`），第一版断言按 chain-step 写 ⇒ 当场红 ⇒ 改成按该夹具真实计划的动作。
  判据：`node test/test_loop_round.js` ⇒ **53 项**（51 → 53）；`node test/test_loop_docs.js` ⇒ **12 项**（契约 34 → 36 必在）；
  `npm run check` ⇒ **exit 0**。见 roadmap §三百五十四。`loop_core` 429 → **439**（基线 445，余 6 行）。
- **N148（一轮的**参数身份**（`--focus`/`--skip` 生效值）不进记录 ⇒ 台账里的短计划解释不了、也复现不了；2026-09-28）**：
  自查（把"读数要带身份"这条纪律套到**参数**上）：真台账 42 轮实测**一个键都不带** `focus`/`skip`
  ⇒ 同一份台账里，`--focus=data` 跑出来的一轮与默认那轮**看不出区别**：读者既无法解释"这一轮计划为什么这么短"，
  也无法复现它（N119/N124 是同一族：读数要带身份）。修法（一处 + 一行打印，`loop_core` 422 → 429）：
  记录里加 `focus`（**生效值**：没给 `--focus` 时是全部 FOCUS 列表）与 `skip`（没给时 `[]`，**不省键**）；
  轮内印一行「本轮参数：focus=… · skip=…」（默认值照印「全部（默认）/ 无」，免得读者以为"没印 = 没限制"）；
  §七 的「一轮记录的字段 = 契约」块同步（N83 那面当场从 33 个必在字段变 34 个）。
  常驻化：`test/test_loop_round.js` §N148（2 项：`--focus=gate --skip=fixer.shell-cache-bump` ⇒ 记录逐字相等 + 轮内那行点名；
  负向：默认轮 `focus` = **全部** FOCUS（不是 undefined/空）、`skip` = `[]`，且那行说「全部（默认）· 无」）。
  判据：`node test/test_loop_round.js` ⇒ **51 项**（49 → 51）；`node test/test_loop_docs.js` ⇒ **12 项**（契约 33 → 34 必在）；
  `npm run check` ⇒ **exit 0**。见 roadmap §三百五十三。
- **N147（R2 丢掉的代码/agent 动作在人看面上**一声不吭** —— 「没有可用动作」的第三种假象；2026-09-28）**：
  自查（把 N44/N45 那条纪律**逐种情形**过一遍）：`--focus` 挡在外面有专门警告（N44）、`--skip` 排除有专门警告（N45），
  而**第三种**"计划被参数之外的东西砍了"——起点脏 / git 读不到（R2 红线）——`loop_core` 只是把动作从计划里
  `filter` 掉（同时记进 `droppedByDirty`/`droppedGitUnsafe`），**人看面一个字都没有**。
  实测影响：`--dry` 只印「计划 **0** 个动作」+「有 blocker 但没有可用动作」，读起来就是"白名单修不了、只能人写代码"，
  而真相是"有动作、被**起点状态**挡下"（两者的下一步完全不同：一个要改代码，一个只需 `git commit` 一下）。
  修法（一处）：`loop_core` 在丢弃之后补一行 —
  「⚠ 本轮**不执行** N 个代码/agent 动作（R2：起点不干净 / git 读不到）：<点名> ⇒ **这不是「没有可用动作」**，
  是**起点状态**把它们挡下了；先提交/清理工作区（或修好 git）再跑（台账里记的是 `droppedByDirty`[/`droppedGitUnsafe`]）」。
  两种成因用**同一句里的不同措辞**分开（`起点不干净` vs `git 读不到`），台账字段名也如实写出。
  常驻化：`test/test_loop_round.js` §N147（2 项：脏起点 + 计划里有代码动作 ⇒ 警告点名 2 个动作、含「不是「没有可用动作」」、
  `droppedByDirty` 两条、且**一个都没执行**；负向：干净起点那一句一个字都不许出现且 `bump` 照跑成功）。
  ⚠ **负向对照实测**：把那一行去掉 ⇒ §N147 第一条**当场红**（`警告行=0 条`），恢复后绿。
  ⚠ 夹具口径也踩了一次：`shellBad` 违例在**开了闸**时计划里有**两个**代码动作（`bump` + `record`），
  第一版断言按 1 个写 ⇒ 当场红（改成按真实条数 2，并把两个名字都点名）。
  判据：`node test/test_loop_round.js` ⇒ **49 项**（47 → 49）；`npm run check` ⇒ **exit 0**。见 roadmap §三百五十二。
- **N146（N144 的扫描器认的是**我自己编的名字**（`.shape-*`）⇒ 形状留证永远数不到；判据改成"让真写入器先写"；2026-09-28）**：
  自查（复核上一轮刚加的东西）：`rootEvidenceFacts` 的 shape 那一行写的是 `/^loop_log\.json\.shape-/`，
  而**真写入器**（`loop_ledger.loadLedger`）写的是**固定名** `loop_log.json.shapes-bad`（N31："只存第一次"）
  ⇒ 这一类在清单里**永远为 0**；更糟的是 N144 的守卫**自己编了 `.shape-<时间戳>` 铺夹具** ⇒ 它绿着、现实没被覆盖
  ——"守卫被自造夹具喂饱"是本仓最不愿看到的那种绿（`test_loop_docs.js` §4 的自测、`§N82 自测` 都是为这个立的）。
  修法（不只是改个正则）：① 正则改成真名 `^loop_log\.json\.shapes-bad$`；② 判据改成**行为式**：
  `test/test_loop_ledger_view.js` §N146 用**真 `loadLedger`** 造两类留证 —— 喂坏 JSON ⇒ 真改名成 `.corrupt-<ts>`；
  喂坏形状（`issues` 不是数组）⇒ 真另存成 `.shapes-bad` —— 然后拿**写入器自己返回的路径**当靶子问扫描器认不认；
  再加一条负向：编出来的 `.shape-<ts>` **必须不**被认（"再编一个名字"不会静默通过）。
  ⚠ 连带修正：N144 的夹具（两处）与 `test/test_loop_cleanup.js` §N144 的夹具/断言都换成真名（它们原先也用编的名字）。
  ⚠ **负向对照实测**：把正则换回编出来的那个 ⇒ §N144 三条 + §N146 两条**五条当场红**
  （`kinds` 少 `shape`、人看面「5 份」变「4 份」），恢复后绿。
  判据：`node test/test_loop_ledger_view.js` ⇒ **93 项**（91 → 93）；`node test/test_loop_cleanup.js` ⇒ **29 项**；
  `npm run check` ⇒ **exit 0**。见 roadmap §三百五十一。
- **N145（**起点门禁本来就是红的**没有任何跨行因果提示 —— 回滚那行会被读成"你这轮改坏了门禁"；2026-09-28）**：
  自查（顺着"读数不许替读者做错的判断"这条线，这轮核**回滚那一行**）：R2 对"起点**不干净**"专门禁用代码动作，
  而"起点**门禁红**"什么都没有 —— 门禁探针在动作**之前**跑（`gates.violations` 就是**动手之前**那几处），
  可 L3 只认"`npm run check` 全绿"⇒ 只要它们还在，任何代码动作都会被判红并**回滚**。
  实测场景（本轮真踩到）：根目录多一个被 **`.gitignore` 祝福**的 `_*.txt`（`/.gitignore:16:/_*.txt`）⇒
  `git status` **干净**、`gitUsable=true`，但探针报 **2 处**违例（`layers` 根目录残留 + `constraints` 的
  `root-files` 写 11 实测 12）⇒ 这种"起点红"和本轮改动毫无关系，而回滚那行只说「代码侧门禁未过」。
  修法（**只把因果说清，不动 L3** —— 放松"代码必须过全门"是红线，见 §2 R3）：
  ① `loop_core` 在探针那行后面补一句「⚠ 起点门禁**本来就是红的**（N 处）：本轮若做代码动作，L3 会因**这同一个**
  原因判红并回滚 —— 那**未必**是本轮改动造成的；先跑 `npm run lint` 处理掉」（N>1 时再补一句"就算修对一部分，
  其余仍在 ⇒ 仍可能判红"）；② `loop_phase.derive` 的**回滚那一行**带上同一个因果（`c.gates` 由 `loop_core` 注入）。
  ⚠ 与 **N108** 的关系：N108 是"**已知的**那一处违例（壳缓存）别发注定过不了门的动作"，属于**逐规则**的知识；
  本节管的是**其余**情形（起点红的原因与本轮动作无关）—— 两者互补，不重复。
  常驻化：`test/test_loop_round.js` §N145（3 项：`derive` 单测（起点红 2 处 ⇒ 回滚行带因果 + 违例数）/
  负向（起点全绿时一个字都不许出现）/ **端到端真一整轮**（壳缓存违例 + `npm run check` 红 ⇒ 轮内两处警告、
  **回滚那一行**里既有「代码侧门禁未过」又有「未必」、`phase=failed`））。
  ⚠ 负向对照实测：把 `derive` 那半句去掉 ⇒ §N145 那条**当场红**（「（没有那句）」）；曾发现端到端那条只断言
  "整轮日志里出现过"，于是把判据**收紧到同一行**（否则它会被轮内另一处警告顺带满足）。
  判据：`node test/test_loop_round.js` ⇒ **47 项**（44 → 47）；`npm run check` ⇒ **exit 0**。见 roadmap §三百五十。
- **N144（数据根里的**环路留证存量**（隔离副本 / 形状留证 / 中间文件 / 并发留证 / 锁）**没有任何视图**看得见；2026-09-28）**：
  自查（顺着"哪些字节判据看不见"这条线，本轮从 `backups/` 挪到**数据根**）：实测 —— 临时根里放一份
  `loop_log.json.corrupt-*`（N71 隔离副本）、一份 `loop_log.json.tmp`（写台账的中间文件）、一份
  `loop_log.json.shape-*`（形状留证），`--status`（人看 + JSON）与 `cleanup.js` 的报告段**一个字都没有**
  ⇒ 它们成了**判据看不见的字节**（本仓对 `backups/` 正是这么批评的），而它们与 `loop_botched/` 同级：
  **不可重生成的现场**（`.tmp` 还是"上一次写台账没完成"的唯一痕迹）。
  修法（**一份实现、两个视图**）：`loop_ledger.rootEvidenceFacts(dir)` = 五类命名口径的**唯一真相源**
  （`corrupt`/`shape`/`tmp`/`conflict`/`lock`，返回 `{files[{name,kind,bytes,at}], bytes, kinds}`，
  无关文件一个都不算）；① `--status` 人看面一行 + 机器面新键 **`rootEvidence`**（§七 契约块同步，N82 那面
  当场从 37 键变 38 键）；② `cleanup.js` 报告段一行 + 一句"**本项没有删除档位**"。
  ⚠ 有意**不进 `attention`、不改 `needsHuman`**：老现场不该让每一轮都喊人（并发留证照旧进它在 N112 的那一条）。
  常驻化：`test/test_loop_ledger_view.js` §N144（3 项：扫描器五类都认且**无关文件不算** / 端到端真 CLI 人看面
  「5 份」+ `--json` 同源 / 负向：只有三类时 `attention` 一条不加、干净根说「0 份（没有）」）；
  `test/test_loop_cleanup.js` §N144（2 项：报告段点名并说"没有删除档位" / 负向：那三个文件名**不许**出现在"清理计划"段、
  `--only=briefs --apply` 也碰不到它们）。
  ⚠ **夹具三次踩坑**（都写进注释了）：① 台账用 `{}`（0 轮）会走 N59 的"空台账先返回"⇒ 证据行根本到不了；
  ② 留证必须在写台账**之后**造 —— `saveLedger` 自己会用 `loop_log.json.tmp` 再改名，先造好会被它吃掉（只数到 4 类）；
  ③ 拿带 `.conflict-*` 的根去验"留证不许喊人"会验错对象（并发留证**本来就该**进 attention，N112）。
  ⚠ **门禁又抓到两处**（都是"新键/新 require"的连带义务）：① `cleanup.js` 会被**三个套件单独复制进临时树**跑
  （`test_archive_park.js` / `test_loop_ledger_view.js` / `test_loop_regressions.js`：那些树里没有 `src/core/`）⇒
  **模块级 `require("../src/core/…")` 会让清理器在夹具里直接起不来**（`MODULE_NOT_FOUND`，全门当场红）⇒ 包 try/catch
  并如实说"判不了"（不许静默当成"没有留证"）；② `test_loop_cli.js` 的 **N86**（"`--status --json` 的每个键都要在
  `note` 里点过名"）当场抓到 `rootEvidence` 没被点名 ⇒ `note` 补一句口径。
  判据：`node test/test_loop_ledger_view.js` ⇒ **91 项**（88 → 91）；`node test/test_loop_cleanup.js` ⇒ **29 项**（27 → 29）；
  `node test/test_loop_docs.js` ⇒ **12 项**（契约 37 → 38 键）；`npm run check` ⇒ **exit 0**。见 roadmap §三百四十九。
- **N143（`blocked` 的**成因**：不许把「有动作、只是没做成」说成「没有可用动作」；2026-09-28）**：
  自查（顺着 N142"哪一格在说'我修不了'"的线，这回核**聚合面那句**）：真台账 4 轮 `blocked` 里有 **3** 轮
  （第 39/41/42 轮）`plan` 里**有** `agent.dossier`、`executed` 全是 `pending/agent`，而 `--status` 印的是
  「有 blocker 而**没有可用动作**」—— 同一份 `--status` 上面那行却印「最近 10 轮里有 **7** 个动作**一直没跑**
  （等开闸 / 等 agent）」⇒ **一屏两句话互相打脸**。而"没有可用动作"会把人/agent 引向"白名单修不了、
  只能人写代码"，实际是"等一个能开闸 / 能起 agent 的人"——两者要采取的行动完全不同。
  修法（按**台账里已有的证据**说话，不猜）：`loop_ledger.attentionItems` 那一句先看
  `b1.plan.length` —— 有计划动作 ⇒ 「有 blocker 而**它那一轮一个动作都没做成**：N 个在等 <类别>」
  （类别来自 `executed[].wait`，唯一译法在新助手 `waitWordOf()` 里：`agent`→agent/人工、`gate`→开闸、
  `clock`→步骤守卫放行；**老记录没记 `wait` 就如实说"台账没记在等谁"，绝不猜成某一个闸门**）；
  计划为空 ⇒ 才说「没有可用动作」（这一支与原文案一致）。同时把 `scripts/loop.js` 的单轮汇总那句
  「有 blocker 但**没有做成任何动作**」与 `--help` / AGENTS.md 的退出码表口径统一（§N143）。
  常驻化：`test/test_loop_ledger_view.js` §N143（6 项：有计划动作 + `pending/agent` ⇒ 「都没做成：1 个在等 agent/人工」
  且**不许**出现旧句 / **真数据根第 42 轮那个形状**（2 条）也这么报 / 负向：计划为空 ⇒ 才说「没有可用动作」/
  老记录没写 `wait` ⇒ 只说「台账没记在等谁」**不许猜** / **端到端真 CLI**（人看面与 `--json` 的 `attention[]` 两面同源）/
  `scripts/loop.js` 汇总行的文案）。
  ⚠ **负向对照实测**：把那一句换回旧文案 ⇒ §N143 **4 条当场红**（含端到端："人看面含旧句=true"），恢复后绿。
  实测真数据根 `--status` 现在读作「最近 10 轮里有 4 轮 `blocked`（有 blocker 而**它那一轮一个动作都没做成**：
  **2** 个在等 agent/人工 ⇒ 不是收敛、需要人/agent）：最近第 42 轮，blocker `health.error`」⇒ 与下一句
  「7 个动作一直没跑（等开闸 / 等 agent）」不再打架。
  判据：`node test/test_loop_ledger_view.js` ⇒ **88 项**（82 → 88）；`npm run check` ⇒ **exit 0**。见 roadmap §三百四十八。
- **N142（`--dry` 的 `unactionableBlockers` 报的是**blocker 总数** ⇒ 与同一份载荷里的 `plan` 自相矛盾；2026-09-28）**：
  自查（核"哪一格让 agent 判'我修不了、交给人'"）：`--dry` 那一支（`loop_core` 的 dry 早退）把
  `diag.counts.blocker`（**总数**）直接塞进 `unactionableBlockers`，而真跑那一支用的是 `countBlockers(diagAfter)`
  （跑完之后仍在的）。实测：真数据根上 `plan` 有 **2** 条 `agent.dossier`、空数据根上有 **13** 条 `data.chain-step`，
  两个根这一格**都写 1** —— 一份载荷里同时说"我有 13 条动作可做"和"这个 blocker **没有可用动作**"。
  而"有 blocker 而没有可用动作"正是 N132 聚合面（以及运维 agent）用来判"这不是收敛、要人接"的那一句
  ⇒ 一个只读 `--json` 的 agent 会据此**放弃一个本来有 13 条动作的问题**。
  修法（一处 + 一个纯函数）：`loop_core` 新增 `unactionableOf(diag)`（= `actionIds` 为空的 blocker 数，已导出），
  **dry 那一支**用它（静态那一问）；真跑那一支**一字不动**（动态那一问）—— 两个量都真，但**不是一个量**，
  所以 §七 的"读法"从两条变三条，明写"别跨轮次直接比"。
  `--skip`/`--focus` 把动作挡在外面的情形仍由 N44/N45 那两句警告单独说（不塞进这个字段）。
  常驻化：`test/test_loop_report.js` §N142（3 项：纯函数两方向（有动作 ⇒ 0 / 没动作 ⇒ 计数 / 非 blocker 不算）/
  **端到端**（空数据根 dry：blocker 1、plan 13 ⇒ 这一格必须是 **0**）/ **真跑那一面没被改**（静态函数只许出现在 dry 那一支））。
  ⚠ **负向对照实测**：把 dry 那一支换回 `diag.counts.blocker` ⇒ 端到端那条**当场红**
  （`blocker=1 / plan=13 / unactionableBlockers=1`），第二条（真跑没被改）同时红；恢复后绿。
  ⚠ 写这条时自己踩了一次**夹具**坑：`runRound` **不传 `steps`** ⇒ 产物面看不见 ⇒ `chain.product-missing`
  那条 blocker 根本不出现（第一版端到端就是 `blocker=0 / plan=0` 红的）⇒ 夹具必须补 `steps`。
  判据：`node test/test_loop_report.js` ⇒ **102 项**（99 → 102）；`npm run check` ⇒ **exit 0**。见 roadmap §三百四十七。
- **N141（**门禁成员资格**没有守卫：磁盘上 27 个 `test_*.js`，3 个不在门里，"为什么不在"只散在散文里；2026-09-28）**：
  起因：`npm run check` 是本仓唯一的门，而**新增一个套件、谁都没接**不会让任何东西变红 ——
  一个几百行的守卫就那样躺在 `test/` 里没人跑（本仓把这类叫"唯一守卫靠人记得跑 = 缺口"，N93/N102/N133 都是它）。
  实测：磁盘上 **27** 个 `test_*.js`，**24** 个在 `check` 里，**3** 个不在 —— `test_picks.js`（全套 ≈24 分钟 / 峰值 2.8GB）、
  `test_render_diff.js` 与 `test_split_modules.js`（都要**跑着的服务 + headless Chrome**）。
  三者各有正当理由，但**理由只散在 `docs/deploy.md` 的散文里**：`deploy/ci.sh` 自己只点名了 `test_picks`
  ⇒ 「有意不跑」与「忘了接」在 CI 那一面**分不开**（读 ci.sh 的人以为门里就是全部）。
  修法：① `deploy/ci.sh` 抬头把两个浏览器套件**逐条点名**（含为什么、在哪份文档里、守卫在哪）；
  ② `test/test_constraints.js` §5b2 加守卫（纯函数 `classify141(list, gate, offline)`，可喂合成数据自测）：
  **每个 `test_*.js` 要么在 `npm run check` 里、要么在「有意离线不跑」名单里**；名单里不许有僵尸项
  （盘上已没有 / 其实已在门里）；**名单每一项都必须在 `deploy/ci.sh` 或 `AGENTS.md` 里被点名**（只写在守卫里不算）。
  基线不碰（这是测试文件，不是门禁基线）；`AGENTS.md` 的 ⑥ⓓ 补一句指向它。
  ⚠ **负向对照实测**：把 ci.sh 那段点名删掉再跑 ⇒ §5b2 第二条**当场红**，并点名
  `**只在守卫里、没有出处**：test_split_modules.js`（这正是改动前的状态）；恢复后绿。
  另：**自测当场抓到我自己的一次口径错**——合成数据喂了带 `test/` 前缀的名字，而真实口径是"盘上清单 = 裸文件名、
  门里清单 = `test/<裸名>`" ⇒ 判据拼出 `test/test/a.js`、自测红（自测的用处正在这里）。
  判据：`node test/test_constraints.js` ⇒ **90 项**（87 → 90）；`node scripts/constraints.js --check` ⇒ ✓；
  `npm run check` ⇒ **exit 0**。见 roadmap §三百四十六。
- **N140（L4 深验的**命中面**只认 `picks_` 前缀 ⇒ 漏掉 `picks_core` 依赖闭包里的 9 个文件，「改动不涉及选股链」是假话；2026-09-28）**：
  起因（顺着 N139"文档契约只在顶层有门"的同一条线，这回核**判据面**）：L4 的旧判据是
  `(ctx.touched||[]).filter(f => /src\/core\/picks_/.test(f) || /src\/fetch\/.*fetch/.test(f))` ——
  只看**文件名前缀**。实测 `src/core/picks_core.js` 的静态 require 闭包：**src/ 下 32 个文件，旧判据只命中 23 个**，
  漏掉 `src/shared/fresh_require.js`、`src/shared/tz.js`、`src/core/quality.js`、`src/core/signals_core.js`、
  `src/core/history_core.js`、`src/core/history_index.js`、`src/core/leftside_core.js`、`src/core/backtest_core.js`、
  `src/core/sentiment_ledger.js`（都是 picks_core 直接/间接 `require` 的）。
  ⇒ 在 `--deep` 那一档，L4 会印「**改动不涉及选股链**：<文件列表>」并**跳过** `test_picks`，而这份文件名单里
  可能就有 `fresh_require.js` —— **一句假话**，且错的方向最要命：`npm run check` **有意不跑** `test_picks`
  （`deploy/ci.sh` 抬头写着"不含 `test/test_picks.js`"）⇒ 一次涉选股链的改动可以只过 `check` 就被提交。
  修法：把**命中面**整块搬进新模块 `src/core/loop_picks_deps.js`（78 行，Loop Engineering 第十八件）——
  闭包 = 从入口沿**相对 `require`** 走的传递闭包（本仓零 npm 依赖 ⇒ 相对引用就是全部边），入口
  `src/core/picks_core.js`；抓取层 `src/fetch/*fetch*` 的**宽**口径原样保留；`hits(touched, {root})` 返回
  `{hit, unknown, error}`，**判不了就保守**（入口读不到/闭包为空 ⇒ **所有** touched 都算命中并把 `unknown`
  交给 check 文案去说 —— 宁可多花 ~20 秒跑一次 `--fast`，也绝不静默跳过选股套件）。
  `loop_verify.verifyDeep` 改成一行调用（文件 208 → **210**，上限 212 ⇒ **不触棘轮**）。
  常驻化：`test/test_loop_ledger_view.js` §N140（4 项：闭包 ≥30 个 src 文件且**逐个**命中（旧判据下会红）/
  那 9 个成员逐个命中 **且闭包外的文件一个都不许命中**（`auth_core.js`、`public/js/x.js`）/
  **真函数端到端**（闭包成员 ⇒ 恰好起 1 次 `test_picks.js --fast`，闭包外 ⇒ 0 次）/ 坏 root ⇒ `unknown` 且保守）。
  ⚠ **负向对照实测**：把 `verifyDeep` 换回旧判据 ⇒ §N140 那条端到端**当场红**（`闭包成员 ⇒ 起 0 次进程`），
  恢复后绿 ⇒ 守卫真的钉住了这次的缺陷（不是恒真）。
  ⚠ 顺带被门禁抓住：新模块让 `AGENTS.md` 的 `src-modules` 数字失配（**"写 92，实测 93"**）⇒ 同步成
  93 个运行模块 / `src/core` 54 / Loop Engineering **十八件**（+ 模块名）。
  判据：`node test/test_loop_ledger_view.js` ⇒ **82 项**（78 → 82）；`node scripts/lint.js` ⇒ 6 条规则 ✓；
  `node scripts/constraints.js --check` ⇒ ✓（93）；`npm run check` ⇒ **exit 0**。见 roadmap §三百四十五。
- **N139（§七 的**嵌套形状**（`obs` / `issueDetail[]`）此前**没有任何门核过** —— 加逐层形状比较器；2026-09-28）**：
  起因：文档那两块嵌套形状是 N96/N107 写进去的（读 `--json` 的 agent 照它读数），而三条已有的文档契约守卫
  **全在顶层**：§5 盯 `--status --json` 的顶层键（N82）、§6 盯一轮记录的顶层字段（N83）、§N138 盯 `ledger`。
  ⇒ 往 `obs`/`issueDetail[]` 里加字段或改名，文档会**静默变旧**，照着它读的人会去读一个不存在的键。
  修法（`test/test_loop_docs.js` §7，新文件、零站点基线 ⇒ 不动任何棘轮）：① `balancedBlock`（取配平的花括号块，
  嵌套层数不限）+ `parseShape`（`{a, b{c}, d[{e}], f|null}` → spec 树）+ `cmpShape`（**逐层两面**：
  对象层比键集、`[...]` 比**元素 0**、文档没展开的当叶子、`|null` 允许 null）；② 三条断言：文档形状 ×
  **真跑一轮**的 `obs`（临时根、hermetic）、`issueDetail[]` 的**每一条**（不是只看第一条）、
  **真数据根**的**投射后** obs（本机实测覆盖 `flow.daysWithGaps[]` **3** 条与 `latest`）；
  ③ 自测：合成"完全合形状 / 少一个键 / 多一个键 / **深层数组元素里多一个键**"四份，三个方向都必须被报出来。
  ⚠ 加这一节**当场抓到两件事**：① 文档里 `thresholds` 只是个光名字（实测它有三个键
  `staleWarnDays/staleErrDays/lagWarnDays`）⇒ 补全；② 自己第一版解析器把 `flow`/`products` **误判成数组**
  （`rest.indexOf("[")` 撞上了更深层的 `daysWithGaps[{…}]`）⇒ 判据改成"紧跟名字的第一个字符是 `[`"，
  自测当场红。另一处坑：拿 `observe()` 的**原始输出**去比会得到一屏假"多键"（`dir`/`now`/`flowLatest`/
  `marketLatest.mtime`…）—— 文档写的是**投射后**那一份，必须走 `loop_obs_facts.obsFacts`（唯一实现）。
  负向对照实测：把文档里 `flow.maxRows` 改成 `maxRowsX` ⇒ §7 三条**当场红**
  （`少：obs.flow.maxRowsX 多：obs.flow.maxRows`），`issueDetail` 那条不受影响；恢复后绿。
  判据：`node test/test_loop_docs.js` ⇒ **12 项**（8 → 12）；`node scripts/constraints.js --check` ⇒ ✓；
  `npm run check` ⇒ **exit 0**。见 roadmap §三百四十四。
- **N138（`saveLedger` 的返回键在 `record()` 重建记录时被**静默丢掉**（第二个实例：`cap`）—— 把不变式做成守卫；2026-09-28）**：
  自查（核 `--json` 的机器面能不能读到"这份台账被裁到多少轮"时发现的）：`loop_core.record()` **逐字段重建**
  `result.ledger`（`{ok, error, rounds, firstRound, conflict, alien, merged}`），而 `saveLedger` 的返回键比它
  **多一个 `cap`** —— 那是 **N51 特意带上的「真实生效的上限」**（方案 §N51 的修法① 原话），`record()` 下面那行日志
  还一直在用它讲「台账已达上限 N 轮」⇒ **人看面有、机器面没有**；只读 `--json` 的 agent 判不了裁剪，
  而"裁剪"正是 §N51 要防的静默（更早轮次只剩证据包，`cleanup.js` 把那些当孤儿）。
  ⚠ 这**正是 N112 的同一类**（`record()` 丢 `merged`）——当时只"再补一个字段"、没有通用判据 ⇒ 同一个坑第二次踩。
  修法（一处 + 一条通用守卫，不碰任何基线）：① `record()` 把 `cap` 一并放进记录（写失败时为 `null`，
  与 `merged || null` 同一处置）；② 守卫不再逐个字段打补丁，而是钉**不变式**：`saveLedger` 的**三条返回路径**
  （正常 / 并回 / 撞车另存）的键集与**真跑一轮**记录里的键集**两面相等** —— 少一个 = 写进去了读不到，
  多一个 = 承诺了一个它从不返回的字段。③ §七 补一块**嵌套 `ledger`** 的说明（与 `issueDetail[]`/`obs` 同一写法），
  并明写"别在这里抄一份键清单，守卫那面对得出来"。
  ⚠ **负向对照实测**（证明守卫不空转）：临时把 `cap` 从重建里去掉 ⇒ §N138 第一条**当场红**
  （`记录键=ok,error,rounds,firstRound,conflict,alien,merged` vs `三路径并集=ok,error,rounds,firstRound,cap,merged,conflict,alien`），
  恢复后绿。改动前实测：记录键 **7** 个 / 三路径并集 **8** 个（差的就是 `cap`）；改动后 **8 = 8**、`cap=200`。
  常驻化：`test/test_loop_ledger_view.js` §N138（2 项：三路径逐个是记录键的子集且 `cap` 在记录里 /
  负向：记录键**不许比并集多**）；`test/test_loop_ledger_facts.js` 的 N80 精确键集钉到 8 个键。
  判据：`node test/test_loop_ledger_view.js` ⇒ **78 项**（76 → 78）；`node test/test_loop_ledger_facts.js` ⇒ **72 项**；
  `npm run check` ⇒ **exit 0**。见 roadmap §三百四十三。
- **N137（`--merge-conflicts --apply` **会写台账却不取锁** —— 三处注释/提示/文档都写着它"只看不写"；2026-09-28）**：
  自查（读 `mergeConflicts()` 时发现的）：`scripts/loop.js` 的行上注释、`--status` 的"拒绝开跑"那句提示、
  `loop_lock.js` 的文件头与方案 §N127 都写着「`--merge-conflicts` 只看不写 ⇒ **不取锁**」——
  这句对 **dry-run** 成立、对 **`--apply`** 不成立：`--apply` 那一步就是 `loop_ledger.saveLedger`（真写盘，
  与真跑同一份实现）。⇒ 同一句话对**其中一条路径**成立、对另一条不成立（N133「只挂在 `npm run loop:a4` 上」同族）。
  N112 当初"不敢加锁"的理由是「锁残留会把无人值守永久卡住」，而 **N127 已把锁做成 pid 死了就自愈接手**
  ⇒ 那个理由不再成立，剩下的是一个真竞态：真跑实例正处在「读台账 → 派生动作 → 写台账」中间时，
  并回把**自己那份快照**写回去（`saveLedger` 的并回只在"盘上出现我们没见过的轮次"时兜底，
  而并回**前**的窗口里两边的读-改-写是交错的）。
  修法（`scripts/loop.js` 的 `mergeConflicts()` 一处 + 四处文案纠正）：`--apply` 进来**先取锁**
  （`--break-lock` 同样可用）；有人持有且 pid 活着 / 锁读不出来 / 判不了 ⇒ **拒绝并回**
  （退出码 **4** = blocked、`ok:false`、`applied:false`、`lockTaken:false`，**台账与目录一个字节都不动、锁也不删**，
  文案点名持有者并说明"等它跑完再并"）；pid 已不在 ⇒ **自愈接手**（打印"接手了一把陈旧锁"）；
  数据根**写不下锁文件** ⇒ 与真跑同一处置（告警 + 继续，让写台账那步自己报错）；
  放锁在 `finally` 里（异常路径也放，`--json` 下**一个字都不印**）。
  `--dry`（默认）**仍旧不取锁、不建锁文件** —— 用户明确要求 dry 不受限，且"只看不写"本来就是它的语义。
  探针实测（仓库外临时根，6 种场景）：活锁（pid = 本进程）⇒ exit **4** / 台账 `1,2` 未动 / 目录逐字节未变 / 锁还在；
  同一把活锁下 dry-run ⇒ exit **0** 且报「将追加 1 轮」；无锁 ⇒ 照旧 `1,2 → 1,2,3` 且**跑完不留锁**；
  pid `999999` ⇒ 自愈接手并真并回、跑完锁消失；活锁 + `--break-lock` ⇒ 真并回；坏锁 ⇒ exit **4** + 指路 `--break-lock`。
  常驻化：`test/test_loop_ledger_view.js` §N137（6 项：活锁拒并回（exit 4 + 台账/目录未变 + 锁未删 + 点名持有者）/
  **同一把活锁下 dry-run 照跑且一个锁文件都不建** / 负向：无锁照旧真并回且不留锁 / 死 pid 自愈接手 /
  `--break-lock` 显式接管 / 坏锁判不了就不动且 `--json` 仍可直接 parse）。
  判据：`node test/test_loop_ledger_view.js` ⇒ **76 项**（70 → 76）；`node scripts/lint.js` ⇒ exit 0；
  `npm run check` ⇒ **exit 0**。见 roadmap §三百四十二。
- **N136（"为什么非 0"只在 `error` 里，而**没有任何动作会印 `error`**；2026-09-28）**：
  探针实测：执行器把进程级失败原因放在 `error`（`spawnSync … ETIMEDOUT` / `Command failed: …`），
  而**所有动作的 detail 只印 `out`**（`tail(r.out, 3)`）⇒ 超时被杀那条的 detail 是
  `agent exit 1；（无输出）`——**成因一个字都没有**；命令不存在那条反而说清了（shell 的文本进了 `out`）。
  ⇒ **超时 / 没权限（EPERM）/ 输出超上限（maxBuffer）** 三类成因在台账、证据包、`--status` 里全不可见；
  不只影响 agent（`close_chain` 某步超时同样），而且会把人/agent 引向"脚本自己退出 1"。
  修法（一处，在**唯一执行器** `defaultRunner` 的 catch 里）：把 `e.message` **并进 `out`**（已在 `out` 里就不重复），
  `error` 字段原样保留 ⇒ 超时那条的 detail 变成 `agent exit 1；spawnSync … ETIMEDOUT`；成功路径**原样不加字**。
  `loop_act.js` 303 → 309（基线 311）。
  常驻化：`test/test_loop_safety.js` §16（3 项：超时成因进 `out` 且 `error` 仍在 / **端到端到动作层**（detail 说到成因）/
  **成功时 `out` 原样**（负向：不许凭空加字））。
  判据：`node test/test_loop_safety.js` ⇒ **72 项**（69 → 72）；`npm run check` ⇒ **exit 0**。见 roadmap §三百四十一。
- **N135（同一个 agent 命令**一轮里起了 N 次**（N 条 `agent.dossier` 都对着同一份证据包）；2026-09-28）**：
  探针实测：`executePlan` 逐条 `executeOne`，而 `agent.dossier` 的 `run` 每条都起一次命令 ⇒ 计划里 3 个 `agent.dossier`
  ⇒ 命令行**逐字相同**地起了 **3 次**。三个问题叠在一起：① `topic` **根本没传给 agent**（agent 拿到的是同一份证据包，
  分不清在问哪件事）；② 第 2/3 次落在**第 1 次刚改过的树**上，而证据包写的是**轮前**状态；③ 一次超时 60 分钟 ⇒ 白烧几小时。
  （真计划里今天就是 **2** 条 ⇒ 配了 `--agent-cmd` 必然跑两遍。）
  修法（一处 **opt-in** 去重）：`executePlan` 在执行副本上装"本轮"计数 `agentRuns`；`agent.dossier` 看到它且已跑过一次
  就返回 `ok` + detail「本轮**已跑过一次** agent 命令（同一份证据包 <路径>）⇒ 不重复起进程（`topic` 只用于分辨是哪件事，
  agent 看的是整份证据包）」，`cmds` 为空。⚠ 两条不许被这一步碰掉：**没配 `--agent-cmd` 时每条仍 `pending`**
  （3 件不同的待办都要人/agent 看）；**直接调 `executeOne` 的调用方永远照跑**（不能被一个自己都不知道的旗标静默跳过）。
  常驻化：`test/test_loop_safety.js` §15（3 项：3 条动作只起 1 次且另两条说清原因 / 无 `--agent-cmd` 仍每条 `pending`（负向）/
  只一条时照起且 `executeOne` 永远照跑（负向））。
  判据：`node test/test_loop_safety.js` ⇒ **69 项**（66 → 69）；`npm run check` ⇒ **exit 0**。见 roadmap §三百四十。
- **N134（两份清单**不是互含的** —— 把"CI 有、本机没有"这条反向方向也钉住；并**纠正 N133 的叙述**；2026-09-28）**：
  核 N133 的叙述时发现它**说错了一句**（"只挂在 `npm run loop:a4` 上"）⇒ 把两份清单逐条对了一遍（实测）：
  `deploy/ci.sh` 的 node 命令 **32** 条、`npm run check` **29** 条；29 条两面都在、2 条在 check 里由 **lint 规则**代跑
  （`constraints --check` 在 ⑥、`structure_audit --check` 在 ③）、**1 条此前只 CI 跑**（`loop_a4_selfcheck` —— 即 N133 那件）、
  `check 有、ci 没有` = **0 条**。查因：`constraints.js` 的 ⓓ「CI 一致性」**只保证一个方向**（`check ⊆ ci`），
  反向没有守卫 ⇒ "CI 跑、本机不跑"可以悄悄存在，后果与那个坑一样（**本机绿 ≠ CI 绿**，只是方向相反）。
  修法：`test/test_constraints.js` §5 加两条 —— ① `deploy/ci.sh` 里 `run` 的**每一条** `node …` 都必须在 `npm run check` 里有**落点**：
  在清单里 / 被某条 lint 规则代跑 / 被某个**在册套件真 spawn**（脚本名与 `spawnSync(`/`execFileSync(` 同一行）；
  ② 自测：拿一条谁都不跑的命令喂同一判据 ⇒ 必须判「没落点」。⚠ 第一版判据**过严**（拿整条 `scripts/x.js` 匹配，
  而套件里写的是 `P("scripts", "x.js")` 两段字符串）——它**判对了**当时的现状（报了那 1 处"只 CI 跑"），改成按**文件名**匹配后转绿。
  判据：`node test/test_constraints.js` ⇒ **87 项**（85 → 87）；`npm run check` ⇒ **exit 0**。见 roadmap §三百三十九。
- **N133（**本地门禁不跑真 git 往返**（`deploy/ci.sh` 一直在跑，`npm run check` 没有）—— 两份清单不是互含的；2026-09-28）**：
  `scripts/loop_a4_selfcheck.js` 头部自己写着「**唯一跑真 git 的守卫**」：套件里全是注入/夹具，只有它覆盖
  「**git 真吐出的字节 → 我的还原 → 再交给 git**」这条**往返**（A4 八进制还原 + N3 重命名方向），
  并带**反向对照**（把旧实现交的字面量喂给真 git，确认它真 `fatal: Invalid path '/346'`）。
  它守的是"含中文路径的提交必然失败且不回滚 ⇒ 永久脏树"，而它**不在 `npm run check` 里**。
  ⚠ **叙述纠正（N134）**：它**并非**"靠人记得跑"—— `deploy/ci.sh:61` 一直在跑它；真正的缺口是
  "**本地门禁全绿也可能漏掉 A4 那一类**"（本机绿 ≠ CI 绿，与本仓点过名的那个坑方向相反）。
  N134 把这条反向方向也钉成了守卫（见下一条）。
  修法（**不动 `check` 的命令清单** ⇒ 不碰基线）：`test/test_loop_safety.js` §14 **真 spawn** 它，两条断言 ——
  ① 退出码 0 **且**它自己打印的断言数 **≥8**（"环境没有 git"时没有那句汇总 ⇒ 拿退出码 0 冒充不了）；
  ② 那次跑里反向对照在、两种重命名格式都验过，且 `npm run loop:a4` 仍指着它。
  ⇒ 从"CI 跑、本机不跑"变成"**每次本地门禁也跑**"（实测 1.2s / 8 项）。
  ★ **负向对照**（证明守卫有牙齿）：临时把 `unquotePath` 改回 A4 旧行为 ⇒ 自检 **✗ 未过：5 项**（含 `fatal: Invalid path '/346'`）、
  套件那条**当场变红**（exit 1 / 断言 0 项）；随后 `git checkout --` 复原并复验全绿。
  判据：`node test/test_loop_safety.js` ⇒ **66 项**（64 → 66）；`node scripts/loop_a4_selfcheck.js` ⇒ ✓ 8 项；
  `npm run check` ⇒ **exit 0**。见 roadmap §三百三十八。
- **N132（`blocked` 轮次**完全不进聚合面** —— "我修不了"又被说成"没事"；2026-09-28）**：
  实测（`--health-session=auto` 下）台账最近 10 轮 = `33 deferred / 34 noop / 35–37 deferred / 38 noop / **39–42 blocked**`，
  而 `--status` 的「需要人工确认 **2** 项」两条**全是别的事**（"7 个动作一直没跑"与"3 项连续 ≥3 轮未消"）——
  **4 轮 `blocked` 一个字都没提**。查因：`attentionItems()` 的 `bad` 只筛 `failed`/`unsafe`，`blocked` 不在其中；
  而 `blocked` 的定义正是「有 blocker 而**没有可用动作** ⇒ 不是收敛、需要人来看」（单轮汇总与退出码 4 都这么写）
  ⇒ **聚合面**（`--status` 那句与机器面的 `needsHuman`）不认它。这是 §R11「我修不了不许说成没事可做」的**第三个面**
  （N25 修"没有动作"、N58 修"窗口外的老失败"，这条修"blocked 不进聚合面"）。
  修法（一处新增聚合条，窗口与判据都不动）：`最近 N 轮里有 K 轮 `blocked`（有 blocker 而**没有可用动作** ⇒ 不是收敛、
  需要人/agent）：最近第 M 轮，blocker `X``；有 `issueDetail` 就**点名 blocker**，老记录退化为报 `unactionableBlockers` 条数；
  仍只数**最近 10 轮**（§N58）。改后那句从「2 项」→「**3 项**」。
  常驻化：`test/test_loop_ledger_view.js` §N132（4 项：点名条数/最近轮/blocker；**没有 blocked 时不出现**（负向）；
  窗口外的 blocked 不进聚合面 + 老记录退化为报计数；**真 CLI 端到端** —— 人看面与 `--status --json` 两面都收到，
  且它足以让 `needsHuman` 为真）。
  判据：`node test/test_loop_ledger_view.js` ⇒ **70 项**（66 → 70）；`npm run loop:status` ⇒ 3 项（含那条）；
  `npm run check` ⇒ **exit 0**。见 roadmap §三百三十七。
- **N131（还拆分债：`loop_diag.js` 只剩 **2 行** ⇒ 动作面搬进 `loop_diag_actions.js`；顺带又抓回两处"静默缩小/漂移"；2026-09-28）**：
  `loop_diag.js` 381/383（基线 378 + 容差 5）而 `RULES` 住在那儿 ⇒ 下一次加规则就会被判违例。
  一次纯机械提取（判据/措辞/去重口径一字未改）：`healthActions` + `gateActions`（"`/api/health` 明细 / 门禁违例 →
  **白名单动作 id**" 的翻译层，不判定等级、不执行）整块搬进新文件 `src/core/loop_diag_actions.js`（61 行），
  主文件 `require` 回来**再导出** ⇒ `DG.*` 对外面不变。`loop_diag.js` **381 → 346**（余量 2 → 37）；
  `src/` 模块 **91 → 92**、`src/core/` **52 → 53**、Loop Engineering **十六件 → 十七件**（`AGENTS.md` 同步）。
  ⚠ **拆分当场暴露两处"静默缩小/漂移"**：① `test_loop.js` 的**跨表不变量**（"规则引用的每一个动作 id 都在白名单里"）
  此前**只读 `loop_diag.js`** ⇒ 动作 id 一搬走只找到 **3** 个，**被"≥5 个才算数"的空转下限判红** ⇒
  与 N126 同一条修法：扫描面改成**每个** `loop_diag*.js` + 断言覆盖面 ≥2 个文件（改后 6 个 id / 3 个文件）；
  ② 约束门 `requires` claim 出带（写 212 实测 **217**；处数 372 → **381**）⇒ 按实测更新文档数字。
  常驻化：`test/test_loop_report.js` §N131（3 项：同一引用 / 健康面→动作逐条口径（含 N129 的"两条并存"）/ 门禁违例去重与成对）。
  判据：`node test/test_loop_report.js` ⇒ **99 项**（96 → 99）；`node test/test_loop.js` ⇒ **56 项**；
  `node scripts/constraints.js --check` ⇒ ✓（`src-modules` 92、`requires` 217/381）；结构门禁未测模块 **0/92**；
  `npm run check` ⇒ **exit 0**。见 roadmap §三百三十六。
- **N130（补完 N125 的归组：「无法复验」那一族；并**门禁当场抓到一处真漂移**；2026-09-28）**：
  ① `loop_verify.verifyData` 的**「无法复验」行**此前仍按**动作**逐条 push（N125 只归组了主路径）——
  健康面一次常给好几条动作（`health.error` ⇒ sectors/bars/index…）⇒ 会印出 N 行逐字相同的「无法复验：health.error」。
  现在把归组抽成**一处** `groupByFrom()`/`whoOf()`，`blocked` 与主路径**共用**（两处各写一遍正是漂移的温床）：
  一行一条 issue 并点名动作（`✗ 无法复验：health.error（3 个动作：sectors、bars、index）`），**`ok:false` 照旧**（不算通过）。
  腾地方：`check` 收成一行 + 归组注释压成一行 ⇒ `loop_verify.js` 209/212（与改前同）。
  ② **门禁抓到的真漂移**（比代码更有意思）：真跑一轮时诊断里冒出 `[blocker] gate.red` ——
  `[文档数字/ws-size] AGENTS.md 写 818，实测 831（超出容差 ±12）`：工作树每跑一轮 +1 个 brief、`data/` 也在长，
  说明书头部那组数字**出带**了 ⇒ 按 `node scripts/ws_size.js`（唯一实现）的实测改成 **831 个文件 / 163 MB**。
  ③ 顺带记下环路自己的两条行为（都是设计、不是缺陷）：`--rounds=2` 只跑 1 轮（第 40 轮 `blocked` ⇒ `stop` 是独立判据）；
  那一轮计划为空是因为**工作区脏** ⇒ R2 剔掉了全部 `agent.*` 动作（`droppedByDirty`）。
  常驻化：`test/test_loop_safety.js` §10（+1：3 个同一 issue 的动作 ⇒ 只出一行且点名动作；不同 issue 各自成行；`ok:false` 照旧）。
  判据：`node test/test_loop_safety.js` ⇒ **64 项**（63 → 64）；`node scripts/constraints.js --check` ⇒ ✓（831/163/96，改前 1 处违例）；
  `npm run check` ⇒ **exit 0**。见 roadmap §三百三十五。
  ★ **同一轮的收尾实测**：台账里 `health.error` 连续 3 轮（39/40/41）后，第 **42** 轮（**不加 `--skip`**）诊断真把
  「（自省：已撤下连续 3 轮无效的 `force` 动作，改交 agent/人工）」写上，计划里**再没有** `data.chain-step`
  （只剩两条 `agent.dossier`）⇒ **R6「越重试越封」的自限在真数据上跑通**（此前只有夹具证明过）。
- **N129（健康面里**两条事实**共存时，一条动作把另一条挤掉了；2026-09-28）**：
  用 N128 刚点亮的健康面观测时读到：`health.error` 的证据里**并列着两条**事实 ——
  `[error] 最近一次快照抓取失败（2026-09-28 07:05）：抓取全部失败(0只)` 与
  `[warn] 板块资金流本轮来自**腾讯降级源**`，而计划里**只有**一句「重跑 sectors」：
  **更重的那条（快照整轮失败、`snapshot_fail.txt` 929 只）连动作都没有**。
  查因：`healthActions()` 里 `if (/快照|抓取失败/.test(texts) && !out.length) { … agent.dossier … }` ——
  `&& !out.length` 是**首版就有的兜底写法**（`git log -S` 追到第一个 Loop Engineering 提交 `d720e02`，
  没有"有意如此"的记录）⇒ 只要 sectors 那条先命中，快照那条就被**静默挤掉**。
  顺带核过：`snapshot` **不在** `close_chain.STEPS` 的 13 步里（⇒ 根本没有 `data.chain-step[snapshot]` 这条路），
  历史存档覆盖不足那类也没有确定性修复器（N34 的红线正钉着"快照只能当天抓、无法追溯重建 ⇒ 只留证"）
  ⇒ 上游抓取该有**自己的**动作（交 agent/人工判限流 vs 改版），与别的健康动作**并存**、不是替代。
  修法：去掉 `&& !out.length`（并补一句 why：快照只能当天抓 ⇒ 不能靠反复重跑补回来，R6）；`loop_diag.js` 379 → 381。
  常驻化：`test/test_loop_regressions.js` §N129（3 项：两条并存各得其所 —— sectors 带 `force:true` +
  `agent.dossier[topic:snapshot]`；**只有板块时不许凭空多出 snapshot**（负向）；只有快照时兜底照旧）。
  判据：`node test/test_loop_regressions.js` ⇒ **69 项**（66 → 69）；`npm run check` ⇒ **exit 0**。见 roadmap §三百三十四。
- **N128（`--health-session=auto`：环路**第一次真的看见看板的健康面**（`未观测` → `error`，并浮出一条真 blocker）；2026-09-28，用户拍板）**：
  `health.unobserved` 连续 **17/18 轮**：`/api/health` 在登录守卫之后，而环路**有意不默认翻凭据文件**（N114 的纪律）。
  用户拍板加**显式开关**：`src/core/loop_health.js` 新增 `resolveSessionFile(spec, deps)`
  （**只有** `spec === "auto"`（大小写不敏感）才翻译成 `<数据根>/sessions.json`，其它值原样当路径，空 ⇒ `null`），
  `fetchHealth` 加 `onSession` 回调（**报账号名、不报 cookie**）；`loop_health_cli.create()` 接 `dataDir` 并打印
  「本机会话表（`--health-session=auto`）：<路径> ⇒ 用 **账号** 的未过期会话」，取不到时点名是**会话表这一步**没成；
  `scripts/loop.js` 传 `dataDir` 并在 `--help` 写明 `=auto`。
  纪律没松：默认仍不读凭据文件（没给该参数时 `resolveSessionFile` 根本不被调用，有判据钉着）、cookie 永不进日志
  （判据直接搜日志里有没有 `sid-A`）。
  **实测（决定性的一步）**：`node scripts/loop.js --once --dry --health-session=auto` ⇒
  `健康观测：error · 东财限流，已降级腾讯行情（329 只） 等 6 项` ⇒ 观测那格从 **未观测** 变成 **error**，
  诊断从 **5 条（blocker 0）** 变成 **6 条（blocker 1）**：`[blocker] health.error`（快照 07:05 全失败 0 只、
  `snapshot_fail.txt` 929 只、板块来自**腾讯降级源**（行业 31 vs 约 300）、历史存档 18/20 天覆盖不足 …），
  计划里出现 `data.chain-step [sectors]`（强制重取）。⇒ **那些"收敛"有一部分是"瞎着"造成的**。
  常驻化：`test/test_loop_manual_cli.js` §N128（5 项：`resolveSessionFile` 三种取值 + 纪律负向 +
  **真 CLI + 真回环门户**端到端（`obs.health={level:"warn",…}`）+ 全过期 ⇒ 如实"未观测" + 日志点名路径/账号且无 cookie）。
  判据：`node test/test_loop_manual_cli.js` ⇒ **25 项**（20 → 25）；`npm run check` ⇒ **exit 0**。见 roadmap §三百三十三。
- **N127（**并发锁**：一个数据根只许一个实例真跑 —— 用户拍板"pid + 心跳、pid 已不在就自愈接手"；2026-09-28）**：
  起因：N112 只解决了"写台账不覆盖"（merge-first + `.conflict-*`），**挡不住两个实例同时跑**（都会观测、
  都会派生子进程、都会 `git add -A && git commit` ⇒ 一个实例可能把另一个的**半成品**提交进去，台账里还看不出来）。
  新模块 `src/core/loop_lock.js`（128 行，纯叶子：`readLock`/`pidAlive`/`holderText`/`acquire`/`touch`/`release`）
  + `scripts/loop.js` 接线（取锁 / `finally` 放锁 / `--break-lock` / `--status` 一行 + `lock` 键）
  + `loop_core` 轮首钩子（刷心跳 + 把"接手了哪把陈旧锁"记进本轮 `lockStale`）。语义：
  没有锁 ⇒ 取；持有者 pid **活着** ⇒ **拒绝开跑**（exit **4**、**不写任何文件**、锁一个字节不动）；
  pid **已不在** ⇒ **自愈接手**（打印 + 记 `lockStale`）；锁**读不出来 / 别的机器写的 / 判不了 pid 死活** ⇒ 拒绝
  （判不了就宁可要人看），只留 `--break-lock`；锁文件**写不进去** ⇒ ⚠ **不当成"有人在跑"**（告警 + 继续跑，
  让真实失败自己报 1）；`--dry`/`--status` **不取锁**（★ N137 起：`--merge-conflicts` 只有**默认的 dry-run**
  不取 —— 它的 `--apply` 会写台账，所以自己取锁、有人在跑就拒并回）；`release()` **只删自己的**。
  ⚠ 本轮自己踩的两个坑（都有判据了）：① `say()` 只压 `--quiet` 不压 `--json` ⇒ 告警写进 stdout、
  整份 JSON 解析失败（N97 两条变红）⇒ `--json` 下告警走 **stderr**，并加"stdout 只许一个 JSON 文档"判据；
  ② `warn()` 调了尚未初始化的 `say()` ⇒ **TDZ**（N5 从 exit 1 变 exit 3）⇒ 改成不自依赖。
  常驻化：`test/test_loop_safety.js` §N127（11 项：取/放、活锁拒跑且锁不动、死 pid 自愈、读不出/别的机器/判不了、
  `touch` 只刷自己的、`writeFailed ≠ 有人在跑`、两条真 spawn 端到端、`--json` 纯度、`--status` 两面）。
  判据：`node test/test_loop_safety.js` ⇒ **63 项**（52 → 63）；`node test/test_loop_cli.js` ⇒ **29 项**；
  `node test/test_loop_docs.js` ⇒ **8 项**（§七 加 `lock`/`lockStale?`）；结构门禁未测模块 **0/91**；
  `npm run check` ⇒ **exit 0**。见 roadmap §三百三十二。
- **N126（还拆分债：`loop_git.js` **0 行余量**（237 = 232 + 5）⇒ 纯解析搬进 `loop_git_parse.js`，顺带把红线扫描面改成"扫所有 `loop_git*.js`"；2026-09-28）**：
  `loop_git.js` 是最安全攸关的那个文件（R1 绝不 push/force、R5 绝不用 `-x`），却正好顶在棘轮上限
  **237 = 基线 232 + 容差 5 ⇒ 0 行余量**：下一行改动（例如真要做"加锁"）进门即判违例。
  按纪律拆：`unquotePath`/`splitRename`/`parsePorcelain`/`parsePorcelainZ` 四个**纯函数**（+ A4/N3 两次审计的完整来历）
  整块搬进新文件 `src/core/loop_git_parse.js`（126 行），主文件 `require` 回来再导出 ⇒ `LG.*` 对外面一字不改
  （`test_loop_safety.js` §9 与 `scripts/loop_a4_selfcheck.js` 一直直接调它们）。`loop_git.js` **237 → 135**（余量 0 → 102）；
  `src/` 模块 **89 → 90**、`src/core/` **50 → 51**、Loop Engineering **十四件 → 十五件**（`AGENTS.md` 同步）。
  ⚠ **拆分的副作用差点自己踩进去**：全仓**两处**静态红线扫描（`test/test_loop.js` §8 与 `test/test_loop_ledger_view.js` §N56）
  此前**只读 `loop_git.js` 一个文件** ⇒ 代码搬走 = 扫描面**静默变小**（禁止字面量可以藏进新文件），
  而**两条断言当时都还是绿的**（主文件里仍有 `commit`/`revert` 的 git 调用点，`≥6` 那条照样成立）。
  ⇒ 两处同时改成扫**所有** `src/core/loop_git*.js` 并各加**覆盖面断言**（`≥2 个文件`，守卫不许空转）；
  `test_loop_safety.js` §9 再加一条**再导出同一引用**的判据（机械提取的判据 = 调用点零改动）。
  判据：`node test/test_loop_safety.js` ⇒ **53 项**（51 → 53）；`node test/test_loop.js` ⇒ **56 项**；
  `node test/test_loop_ledger_view.js` ⇒ **66 项**；结构门禁 ⇒ ✓（未测模块 **0/90**）；
  `node scripts/constraints.js --check` ⇒ ✓（`src-modules` 一致 90）；`npm run check` ⇒ **exit 0**。见 roadmap §三百三十一。
- **N125（「哪一轮 failed」说了，**为什么**没说 —— 而且失败判据里 6 条逐字相同；2026-09-28）**：
  N124 刚补上「哪一轮」（`revertedNoEvidenceRounds`），而聚合面那句「最近 10 轮里 1 轮 `failed`/`unsafe`
  （最近第 31 轮）」**仍然不说为什么** —— 第 96 轮我正是自己去读 `data/loop_log.json` 原文才搞清：
  第 31 轮 14 条判据里 12 条没过，其中 **6 条逐字相同**（同一条 `chain.step-lag` 被 6 个 `data.chain-step`
  各记一行 `issue 消失：chain.step-lag`）。这直接决定了新视图的可用性：只列 3 条时，**3 个名额会被同一句话占满**。
  修法（四面，都只是"把已有的事实读出来"，等级/`ok`/`hard`/动作一律没动）：
  ① `attentionItems()` 的聚合条带上原因（数据侧/代码侧 · 几条判据没过 · 代码侧过门 ⇒ **没有回滚** / 没过 ⇒ **已回滚** ·
  最先没过的那条名字；`unsafe` 单独说「git 中途读不到 ⇒ 不提交不回滚」）；
  ② `--status` 新增「未过验证的轮次」明细段（≤3 轮 × ≤3 条 + 轮号 + 是否回滚）；
  ③ `--status --json` 新增 **`failedRounds`**（同窗同源：`n`/`phase`/`level`/`codeOk`/`dataOk`/`failedCount`/`checks`≤5 含 `same`），
  `note` 里点名；
  ④ **产生判据的地方**（`loop_verify.verifyData`）按 `from`（issue id）**归组**，一行一条 issue 并**点名动作**
  （有 `step` 报 step）—— 与 §N119 同一条纪律；盘上的**老记录改不了** ⇒ 预览另用 `foldChecks()`
  （**唯一实现**，人看面与机器面共用）折叠逐字相同的行。`loop_verify.js` 把文件头的审计三条注释压成 4 行腾地方：
  **210 → 209 / 212**（改完反而多留 1 行）。
  常驻化：`test/test_loop_ledger_view.js` §N125（6 项：聚合面带原因 · 明细段点名+折叠 · 机器面同源 ·
  **代码侧必须说「已回滚」**（反向，防那条恒真）· 无失败轮次时全空（空转反例）· 窗口外的 `failed` 不进两面）；
  `test/test_loop_safety.js` §10（+1：4 个动作 / 2 条 issue ⇒ 只出 2 行、且动作点名）；
  `test_loop_cli.js` 的 `NEED` 加 `failedRounds`；§七 契约块同步（§N82 守卫保证不漏）。
  判据：`node test/test_loop_ledger_view.js` ⇒ **66 项**（60 → 66）；`node test/test_loop_safety.js` ⇒ **52 项**（51 → 52）；
  `node test/test_loop_cli.js` ⇒ **29 项**；`node test/test_loop_docs.js` ⇒ **8 项**；`npm run check` ⇒ **exit 0**。见 roadmap §三百三十。
- **N124（「已回滚但没有留证记录」不点名轮号、还替读者猜成因；2026-09-28）**：
  `--status` 那句原文是「另有 1 轮 `已回滚`但**没有留证记录**（多为 N43 之前的轮次）⇒ 那些轮次的改动**取不回**，
  别在 `loop_botched/` 里找」——① **没有轮号**（想知道是哪一轮只能自己去翻 37 轮台账，实测是**第 3 轮**）；
  ② 括号里是对**成因的猜测**；③ 聚合面按 §N58 只数**最近 10 轮** ⇒ 它一句都不说，读的人不知道
  "为什么上面那行不提这件事"（§N93 那张表把 `revertedNoEvidence` **有意**排除在"载荷有、聚合面必须收"之外）。
  而机器面更弱：载荷只有**计数**，`rounds` 也只是**条数** ⇒ 只读 JSON 的 agent 判不出"新出的 vs 老账"。
  修法（**只补事实，不改计数范围**）：① `--status` 明细行点名轮号（`roundLabel`，坏 `n` 印 `?`）并把两面口径差写在脸上
  （全台账 vs 最近 10 轮、窗口外的不会升级成「需要人工确认」）；② 载荷同源新增
  **`revertedNoEvidenceRounds`**（全台账，`note` 里点名）；③ `attentionItems()` 的聚合条同样点名（它在窗口内，轮号就在手上），
  并把「多为 §N43 之前的轮次」这个猜测换成事实 + 指路（更老的轮次在哪两面）。
  常驻化：`test/test_loop_ledger_view.js` §N124（6 项）——窗口外的那一轮：明细行点名、载荷给轮号、口径写在脸上、
  **不进**聚合面（负向，守住 §N58/N93 的有意取舍）；同一形状落在窗口**内** ⇒ 聚合面必须报且点名（反向，防上面那条恒真）；
  没有这一形状的台账 ⇒ 那一行与轮号数组都空（空转反例）。`test_loop_cli.js` 的 `NEED` 契约表加该键；
  ⚠ `test/test_loop_docs.js` §N82（文档契约块 ↔ 实际键**集合一致**）当场判出「文档 34 / 实际 35 / 缺 `revertedNoEvidenceRounds`」
  ⇒ 已补进 §七 的契约块（**新键不写文档就是违例**，这条门禁是有牙齿的）。
  判据：`node test/test_loop_ledger_view.js` ⇒ **60 项**（54 → 60）；`node test/test_loop_cli.js` ⇒ **29 项**；
  `node test/test_loop_docs.js` ⇒ **8 项**；`npm run check` ⇒ **exit 0**。见 roadmap §三百二十九。
- **N123（合成的自省条目说「已连续 N 轮未消」，而它**本轮根本没被观测到**；2026-09-28）**：
  真台账上读到的：`[warn] loop.repeat:chain.step-lag —— \`chain.step-lag\` 已连续 6 轮未消（自动修复无效）`
  —— 读起来像"现在还坏着"，而 `--once --dry --json` 的 `rounds[0].issues` 里**只有** `loop.repeat:chain.step-lag`、
  **没有**本体（N120 刷新产物之后它早就不在了）；同轮的 `loop.repeat:flow.carried`（连续 36 轮）一模一样。
  我**是去读 `loop_diag.js` 源码才知道这一支的语义**（`base` 不存在 = 本轮没观测到）—— 这正是不该让运维做的事。
  这一支不罕见：全台账 **36 轮里有 10 轮（28 %）**记着 `loop.repeat:*`。
  修法（**只改措辞**，判据一字不动）：合成分支的 `title` 改成
  「`X` 台账里已连续 N 轮未消，但**本轮没有再观测到它**（自动修复无效 ⇒ 交人工/agent）」，
  `evidence` 补一句「**本轮诊断里没有它** ⇒ 别照旧重打同一个动作 —— 连续计数只在**真跑记账**时才归零
  （`--dry` 不写台账，所以它会一直挂在这里）」；`level`/`actions`/`repeated`/`baseLevel` **一字不动**
  （N25 那条"不许因为「这一轮恰好没观测到它」就变成没有动作的「收敛」"原样成立，有负向判据钉着）。
  常驻化：`test/test_loop_report.js` §N123（6 项）——① 合成分支的标题/证据必须写出这两句；
  ② **负向**：等级/动作/连续轮数一字不动且计划非空（不许拿"报得好看一点"换"没有下一步"）；
  ③ **反向**：本轮**仍然**观测到它 ⇒ 不合成、那句话一个字不出现、连续事实仍记在原条目上；
  ④ 机器面同源（`issueDetailOf` 透出同一句，§N95 的延续）；
  ⑤⑥ 两条**真 CLI 端到端**（合成台账 + 空数据根）：每条 `loop.repeat:X` 的 `X` **必须不在**同一轮 `issues` 里，
  且台账末轮**确实记过** `X`（判据 = 「本轮没观测到」这句话与两面自洽，不是临时编的）。
  判据：`node test/test_loop_report.js` ⇒ **96 项**（90 → 96）；`node test/test_loop.js` ⇒ **56 项**；
  `node scripts/lint.js` ⇒ ✓（`loop_diag.js` 376 → **379**，上限 383）；`npm run check` ⇒ **exit 0**。
  顺手真跑一轮（第 37 轮，计划里只有 2 个 `agent.dossier` ⇒ 零代码改动）：**exit 0 / `deferred` / 1.3s**，
  记账后 `chain.step-lag`/`flow.carried` 两条连续归零，`--status` 的「连续 ≥3 轮未消」**5 → 3 项**
  （⚠ 也说明只跑 `--dry` 永远不会让连续归零 —— 它不写台账，这正是上面那句提示要说的）。见 roadmap §三百二十八。
- **N122（还拆分债：`loop_diag.js` 382 = 基线 378 + 容差 5，只剩 1 行；2026-09-28）**：
  `npm run lint` 的"提示"段一直在点名三处只剩 1 行余量的热点文件，其中 `loop_diag.js` 恰是**最常改**的一个
  （诊断规则表 `RULES` 住在那儿）⇒ 下一轮加一条规则就会被判违例。**纯机械提取**（不碰任何基线）：
  把 `RULES` 用的**叶子小工具**搬进新文件 `src/core/loop_diag_conds.js`（34 行）——
  `pct`/`fmtList`（纯格式化）、`recently`（**仍只转调** `loop_observe.withinRecent`，A18 那条"唯一实现"，
  实现随之搬 ⇒ 主文件**不再直接** require `loop_observe`）、`recentGaps`/`broadGap`/`recentBroad`、
  `isNonTrade`、`stepOf`/`stepLabel`；主文件解构 `require` 回来**再导出** ⇒ `DG.*` 的对外面**一字不改**
  （`test_loop.js` 一直直接调 `DG.gateActions`/`DG.healthActions`/`DG.issueDetailOf`，"再导出"是硬要求）。
  `loop_diag.js` **382 → 376**（余量 1 → 7）；`src/` 模块 **88 → 89**（`AGENTS.md` 十三件 → **十四件**）。
  ⚠ **拆分过程本身又踩了自己一次**：补的 4 条常驻判据一开始塞进 `test/test_loop.js`，而那套件**同样贴死长度棘轮**
  （基线 261 + 容差 5 ⇒ 上限 266）⇒ lint 报 `test/test_loop.js 从 261 行涨到 290 行（+ 29 > 容差 5）`。
  按 lint 自己的原话（**热点文件只许拆分、不许加长**）把这 4 条搬到 `test/test_loop_report.js`（**读数诚实性**）——
  题材也对得上：这些叶子工具**决定运维读到的字**（百分比与清单怎么写、哪条缺口够"规模"才报、
  非交易日搬移别报成故障、证据里的步骤名）。搬完 `test_loop.js` = **265 行 / 56 个断言站点**（= 基线，未下降）。
  判据：`node test/test_loop.js` ⇒ **56 项**；`node test/test_loop_report.js` ⇒ **90 项**（86 → 90）；
  `node scripts/check_requires.js` ⇒ **214 文件 / 375 处**全有效；结构门禁 ⇒ src **89**、未测模块 **0/89**；
  `npm run check` ⇒ **exit 0**（`docs/结构体检报告.md` 重生为 `0/89`）。见 roadmap §三百二十七。
- **N121（同一件事两个相反说法：`data.chain-step` 同时躺在「一直没跑」与「在等步骤守卫放行」两桶里；2026-09-28）**：
  顺手核 `--status` 那句话时读到的：它既说「最近 10 轮里有 **10 个动作一直没跑**（等开闸 / 等 agent）」，
  又说「另有 **20 个**只是在等步骤守卫放行（如未到收盘）—— 那类会自己好、**不用你管**」。**同一件事两个相反说法**，
  而前一句是**吓人**的那一个。查 `--status --json` 坐实：

  ```
  waits（要人决定）= data.chain-step ×10
  waitsClock（会自己好）= data.chain-step ×20
  ```

  同一个 `data.chain-step` **同时出现在两桶**。查因：`waitItems()` 按**每条记录**的 `x.wait` 分类，
  `wait !== "clock"` 一律归 `human`（「判不了就算要人看」，N105 那条纪律），而真台账里
  **第 27–35 轮的 `data.chain-step` 是老记录（没有 `wait` 字段）、第 36 轮记了 `wait:"clock"`** ⇒
  同一个动作跨轮**两桶都进**。于是「一直没跑」的计数里混进了**已经证明会自己好**的那个动作。
  修法（一条，在 `waitItems()` 里）：**`clock` 里的动作从 `human` 里去掉** ——
  同一动作一旦**有过**「会自己好」的记录，就不该再被算成「一直没跑」。⚠ **不是放宽判据**：
  `clock` 只由**明确写过 `wait:"clock"`** 的记录产生，没有任何 clock 记录的动作照旧全算 `human`
  （N105 那句「判不了就宁可要人看」原样成立）。改后两个桶的 `action` 集合**不相交**：

  | | 改前 | 改后 |
  |---|---|---|
  | `waits`（要人决定） | `data.chain-step ×10` + `agent.dossier` | **只剩 `agent.dossier`** |
  | `waitsClock`（会自己好） | `data.chain-step ×20` | `data.chain-step ×20`（不变） |
  | 那句汇总 | 「有 **10** 个动作一直没跑」 | 「有 **4** 个动作一直没跑」 |

  ⚠ 这一格**N110 的判据为什么不响**：它只造了**一轮**（`windowSize:1`），而病灶只在**同一个动作跨轮**
  出现不同 `wait` 时才现形 —— 单轮夹具里不可能复现。补的守卫因此专门造**两轮**（老记录无 `wait` + 新记录 `clock`），
  外加「两桶 `action` 集合不相交」与一条**真台账端到端**（`--status --json`）。
  判据：`node test/test_loop_ledger_view.js` ⇒ **54 项**（51 → 54）；`npm run check` ⇒ exit 0（见 §三百二十六）。
- **N120（把环路点名的两件事做掉 —— **动作真的有效**，且**会自己收敛**；2026-09-28）**：
  N114~N119 把观测面修好之后，本轮**不做代码改动**，只把环路已经点名、且走既有生成器能修的两件**做掉**，
  并逐条核效果（判据全部取自环路/健康面自己，不是我的说法）。

  | 动作（都不手改 `data/`） | 改前 | 改后 |
  |---|---|---|
  | `close_chain --only=sentiment`（情绪/资金面逐日存档落后 1.9 天） | 最近一份 09-26，09-27/09-28 两个交易日缺 | **OK 0.0s** ⇒ 写出 `sentiment/20260928.json`；健康里 `chain.step-lag` 那条**消失** |
  | `close_chain --only=sectors`（健康面「板块资金流来自**腾讯降级源**」+ 板块列表沿用旧份） | `板块资金流 2026-09-27` | **OK 29.1s** ⇒ **`ok 板块资金流 2026-09-28`**（两融独立复核 411/411 一致、最大差 0 元） |

  ⚠ **最值得记的一条：动作会自己收敛**。做完之后，计划里那条 `data.chain-step [sectors]`（带 `force`）
  **自己没了** —— 不是被我删掉、也不是被 `--skip` 排除，而是**判据不再命中**。这说明「计划」确实跟着事实走，
  不是一份写死的待办清单；也说明 `--dry` 看到的那 4 条里，有一条**本来就该由循环执行**（它是 `data` 类、
  不需要开闸），只是此前没人跑过真跑档。
  ⚠ 剩余的健康 `error` 逐条归因（**都不该由循环再打上游**，R6）：① 07:05 那轮整取 0 只（已保留上次有效快照，
  且当天 14:45 的快照是好的）；② 东财限流熔断（**有退避**，`upstream_backoff` 的唯一实现）；③ 历史存档 18/20 天覆盖不足
  （**既有数据质量**，`snapshot_health` 已如实报、多日对比会自动跳过）；④ `loop.repeat:health.unobserved`
  （N114/N115 已给出可行动的点亮方式，**给不给凭据是运维的决定**）。
  ⚠ 顺带记一条**本仓自己造成的运维事实**：`npm run check` 会重生成并入 `docs/结构体检报告.md`，而它含 `data/`
  的文件数与体积 ⇒ **每次跑完门禁，工作区就不是干净的**（本轮那次 `data/` 123 → 124 文件）。
  后果：**紧接在门禁之后跑循环，`git.dirty` 会禁用全部代码动作** —— 这正是 R2 门禁该做的，但要知道
  「干净起点」在门禁之后需要**先把这份生成物提交掉**。
- **N119（计划行只印 `why` ⇒ 同一动作的多条计划行印成**两行一模一样的字**；2026-09-28）**：
  N114/N115 把健康面点亮之后，带凭据跑一轮看到的**计划变多了**（4 条），于是逐条读那 4 行 —— 读到两行：

  ```
  → agent.dossier：自动修复已被证明无效 ⇒ 交出去；**不许**因为「这一轮恰好没观测到它」就变成没有动作的「收敛」
  → agent.dossier：自动修复已被证明无效 ⇒ 交出去；**不许**因为「这一轮恰好没观测到它」就变成没有动作的「收敛」
  ```

  **逐字相同**。它们是**两件不同的事**（`loop.repeat:flow.carried` 与 `loop.repeat:health.unobserved`
  各发一条，`args.topic` 不同）—— 而"该修哪个"正是这两行要给的信息。查因：计划行的渲染是
  `p.action + (p.args && p.args.step ? " [" + p.args.step + "]" : "") + "：" + p.why` ——
  **身份后缀写死只取 `step`**，而 `agent.dossier` 的身份在 `topic` 上 ⇒ 它的行永远是空标签；
  `data.chain-step` 因为身份正好是 `step` 所以一直看得见（**只有一条路被印对了**）。
  修法：身份后缀取 `topic`/`step`/`which`（本仓动作实际用到的身份键，与 `plan()` 的**去重口径同源** ——
  去重按整个 `args` 分身份，显示至少要能区分同一个 `action` 的多条）。实测改后：

  ```
  → data.chain-step [sectors]：…
  → data.chain-step [sentiment]：掉队
  → agent.dossier [repeat:flow.carried]：…
  → agent.dossier [repeat:health.unobserved]：…
  ```

  ⚠ 本轮撞到的**门禁正反馈**（值得记）：第一版把 `actTag` 放进 `loop_diag.js`，而那个文件贴死长度棘轮
  （基线 378 + 容差 5）—— 我加了 14 行（其中 13 行是注释）⇒ 当场 **+18 判违例**；而违例让诊断多出一条
  blocker `gate.red`、退出码非 0 ⇒ **那一轮的计划里 agent 动作全被 `git.dirty`/门禁挡下**（计划从 4 条掉到 2 条）。
  也就是说：**写坏一行，下一轮观测立刻看得见** —— 这正是"失败必须是失败"设计的样子。已把 `actTag` 挪到
  有余量的 `loop_core.js`（395 → 399，余量仍 46）。
  判据：`node test/test_loop_report.js` ⇒ **86 项**（84 → 86：新增 §N119 两条 —— 一条断言"同动作同 why、
  只有 `topic` 不同的两条**都要在计划里**"，一条静态锁住那行选择器不再是写死的 `step`）；
  `node scripts/loop.js --once --dry --health-session=data/sessions.json` ⇒ 四行计划**两两可区分**；
  `npm run check` ⇒ exit 0（见 §三百二十四）。
- **N118（还拆分债：`loop_core.js` **450 = 基线 445 + 容差 5、余量 0** ⇒ 把「phase 派生」整块搬进 `loop_phase.js`；2026-09-28）**：
  上一轮结束时逐文件量长度：`loop_core.js` **450/450**（**余量 0** —— 任何一行都会被长度棘轮判违例）、
  `loop_diag.js` 382/383、`night_core.js` 432/433、`test_picks.js` 4114/4115 全在 1 行以内。
  按本仓纪律（热点文件只许拆分）先把**最贴顶**的那个拆开：把 `runRound` 里的「phase 派生」整块
  （约 65 行：`if/else if/else` 全链 + 回滚前留证 + 数据侧记账）搬进 **`src/core/loop_phase.js`**。
  `loop_core.js` **450 → 394**（回到基线 445 以内）、新模块 92 行。
  ⚠ **只搬不改**：每一条分支的判据、日志文案、`needsHuman` 的置位一字未动；`committed`/`verified` 那两个
  **取值形状**也照搬（提交清单与提交动作留在 `loop_core`，它接着把形状改写成真结论）。
  ⚠ 这块是审计里最要紧的一段（A1 全失败必须 failed / A7 第二形态有 blocker 时必须 `blocked` /
  A3 残留「数据侧没复核成功**绝不**回滚代码」/ N2 硬判据失败退出码非 0 / N43 回滚先留证 / N103 回滚失败要人看），
  所以**搬完立刻补上它此前没有的直测**：`test_loop_round.js` §0 用**注入的假 git 运行器**
  （`revert()` 会真发 `git reset`/`git checkout -- .` —— 不注入就会动真工作区）把每一支钉在函数本身上，
  8 项，含两条负向（回滚**成功**时不置 `needsHuman` ↔ 回滚**失败**时必须置）。
  ⚠ 顺手被门禁抓出一处**判据自身的漂移**：`constraints` 的 `loop-phases`（口径 = 「`result.phase` 被赋值的取值个数」）
  **只扫 `loop_core.js`** ⇒ 搬走后从 **8 掉到 5**。这不是"phase 变少了"，是**判据的真相源写死在文件名上** ——
  已把它改成**两个文件都读**（口径不变），当场回到 8。这正是 ⓖ 那条 claim 想防的事，只不过这次它抓到的是**自己**。
  判据：`node test/test_loop_round.js` ⇒ **44 项**（35 → 44：新增 §0 的 8 项 + 负向那一条）、
  `node scripts/constraints.js --check` ⇒ 通过（`loop-phases` 8 / `src-modules` 88）、`npm run check` ⇒ exit 0（见 §三百二十三）。
- **N117（明日作战单的**命令行入口一直是坏的**，而两种测试都绕过了它；顺带把停滞 4 天的作战单刷新回来；2026-09-28）**：
  顺着 N115「默认那一轮到底能说什么」继续核**健康面报的错到底是不是真的**。带凭据读健康面得 `level=error`，
  逐条查下去，`明日作战单落后（数据日 2026-09-24 < 最后交易日 2026-09-28）`这条是**真的**：
  `data/night_data.js` 的 `meta.date` 停在 **09-24**、`gen` 停在 09-27 22:00。于是按"数据只能走既有生成器"的规矩去跑它 ——
  `node src/core/night_core.js`（它**自己文件头第 24 行**就写着这个用法）**当场崩**：
  `TypeError: crossP.then is not a function`（`night_core.js:221`）。
  病灶（一处，两条路只坏了一条）：`cross_core.build()` **返回的是普通值** —— 没注入 `usFetch/futFetch` 时它
  递归一次就回一个 `{error: "未注入 usFetch：…"}` **对象**，而调用方直接 `.then` ⇒
  把"没注入抓取器"这句**可读的**错误换成一句 TypeError。`refresh()` 那条路本来就有 `Promise.resolve()` 包着
  （所以 server.js 的 22:00 定时没露），**CLI 入口那条路没有** ⇒ 只有命令行使用者会撞上。
  ⚠ 为什么两种测试都没抓到：`test_picks.js` §11g 只走 `build(dir, {cross, offline, write})`、§11h 只走 `refresh(now)`，
  **没有任何一处走 `require.main === module` 那段**。这正是"两条入口，只测一条"的经典盲区。
  修法（**两处各包一层**，语义不变）：① `cross_core.build(...)` 外面包 `Promise.resolve()`；
  ② CLI 入口把 `build(...)` 包进 `Promise.resolve()`。改完 `node src/core/night_core.js --json` 与 `--offline` 两条都通。
  数据侧（走既有生成器，**不手改 `data/`**）：`night_core.refresh()` 的**正常入口**在 `server.js` 的 22:00 定时里
  （抓取器由 server 注入，core 不依赖 fetch 层 —— P8）⇒ 用同一入口刷新一次（`force`，因为当前 17:30 未到 22:00 守卫）：

  | | 改前 | 改后 |
  |---|---|---|
  | `night_data.js` `meta.date` / `barsLast` | **2026-09-24** | **2026-09-28** |
  | `meta.gen` | 2026-09-27T22:00:40 | 2026-09-28T17:18:36 |
  | 「明日作战单」健康项 | warn「落后（数据日 09-24 < 最后交易日 09-28）」 | **ok「数据日 2026-09-28」** |
  | 跨市场档位 | —（陈旧档案） | `risk-on`（`usFetch`/`futuresFetch` 真注入后） |

  判据：`node test/test_picks.js --only=11h` ⇒ **4 项**（含 N117：两条路都必须包 `Promise.resolve`；
  ⚠ 用**静态**判据不是偷懒：`night_core.js` 贴死长度棘轮 428、`test_picks.js` 贴死 4110，
  真 spawn 一次 CLI 会加载整条选股链、把 `--fast` 的 20s 变成分钟级）；
  `node test/test_picks.js --fast` ⇒ **292 项通过**（11h 在 fast 里会跑）；`npm run check` ⇒ exit 0（见 §三百二十二）。
- **N116（还拆分债：`scripts/loop.js` 已 806 行、越过 800 那条线 ⇒ 把「取健康面的整套流程」整块搬出来；2026-09-28）**：
  N115 之后 `scripts/loop.js` 到了 **806 行** —— `scripts/` 不在 `lint` 的长度棘轮范围内所以门禁没报警，
  但它已越过 `AGENTS.md` 记的 800（**判据看不见的地方最容易悄悄长胖**，这正是那条线存在的理由）。
  按同一纪律拆出 **`src/core/loop_health_cli.js`**（`create(opts)` 一个入口，把「凭据 → 换会话 → 取 → 重试 →
  过期再换一次 → 打印」整块收进闭包）：`scripts/loop.js` **806 → 746**、新模块 101 行。
  ⚠ **只搬不改**：判据（连接层重试一次 / HTTP 码不重试 / 只在"带会话被 401"时才换会话）、
  日志文案、`onFail` 语义一字未动；`hUrl`/`fetchHealth`/`run()` 三个出口让调用点只剩一行。
  ★ 搬完**补上此前没有的守卫**（这段以前只被 `test_loop_report.js` §N40 间接碰过一次）：
  `test/test_loop_manual_cli.js` §N116 用**注入的假 observer**（记调用次数）把三条判据各自钉死 ——
  连接层失败 ⇒ 取 2 次并成功；HTTP 500 ⇒ 只取 **1** 次；带会话被 401 而**没有账号可换** ⇒ 也只取 **1** 次
  （N19 抓过的真缺陷：口令错连试两次会按 IP 计数把人锁在门外）。
  ⚠ 顺手抓到一处**测试装置的静默空转**：新写的 §N116 是**另一个顶层 async IIFE**，而套件末尾的 `H.done()`
  在另一个 IIFE 里 ⇒ 不等它就跑完 ⇒ 实测套件报 **16 项**、N116 只跑了前 2 条，**其余 4 条被吞掉**。
  改成 `await done116` 后 **20 项**。这条盲区正是 `assert_counts`（运行期项数棘轮）该抓的那类，
  只是它只会往下抓（项数掉了才报），"少跑几条但仍比基线多"不会响 —— 记在这里备查。
  判据：`node test/test_loop_manual_cli.js` ⇒ **20 项**；`npm run check` ⇒ exit 0（见 §三百二十一）。
- **N115（那句「服务没在跑**或**没给凭据」把两件事写成一件；给了凭据也不去取健康面；2026-09-28）**：
  N114 让环路**能**读到真健康面了，但这一轮核的是「**默认那一轮到底能说什么**」——实测三处：
  ① 环路**从不探「那儿有没有人在听」**：`--health-url` 不给就根本不去取，`health.unobserved` 那句写的是
  「服务没在跑**或**没给凭据」——**读起来一样、处理起来完全不同**（实测当时门户明明在 8008 上 LISTENING、
  匿名拿 401，而那句话会让人去查「门户是不是挂了」）；
  ② **给了凭据却不取**：`fetchHealth` 的开关是 `o.healthUrl` 而不是「有没有凭据」⇒ `--health-session=<会话表>`
  照样一行健康数据都不取（等于白给一张会话）；
  ③ 判不了与「没探」也不分（夹具路径上没有 `healthProbe`，旧文案没有任何「没探」的说法）。
  修法（三件，都不改判定权 —— 数据健康永远由 `snapshot_health` 说了算）：
  ① `loop_health.probeHealth(url)` = **只探「有没有人在听」**：一次 TCP 连接、**不带凭据、不判定数据**；
  只探**本机**（往远端发连接探测是多余的外部副作用，直接记「判不了」）；地址解析不了/超时 ⇒ `listening:null`（判不了就说判不了）。
  ② `loop_health.healthProbeText(obs, fix)` = 那句诊断文案的**唯一来源**（标题用 `short`、证据用 `long`）：
  门户**通** ⇒ 点名「通的、只是没给凭据」+ 地址；**不通** ⇒ 点名「不在监听」+ `ECONNREFUSED`；
  **没探** ⇒ 照旧说「判不了/本轮没探」（**绝不猜成通的或挂的**）。
  ③ `scripts/loop.js` 把「取健康面」的开关从 `--health-url` 改成**解析后的地址**：给了 URL 就用它，否则**只在人已给出凭据**
  （cookie / 会话 / 账号）时用 `PORT`/默认 8008 ⇒ **只给 `--health-session` 就能自动点亮**；没人配过就不替人假设那里该有服务。
  ⚠ 拆放纪律：文案与探活都进 `src/core/loop_health.js`（`loop_diag` 只 import）。原因是实测撞了两次棘轮：
  `loop_core.js` 当时 **445+6=451 > 容差 450**、`loop_diag.js` **391 > 容差 383** ⇒ 按本仓纪律把逻辑挪到有余量的模块
  （`loop_core` 顺手把两行的 `observe(...)` 调用并成一行）：`loop_core.js` **450**、`loop_diag.js` **382** 双双回到容差内。
  判据：`node test/test_loop_manual_cli.js` ⇒ **14 项**（★ 真起一个本机 `net` 服务 ⇒ 探到「通」；关掉同一端口 ⇒
  探到「不通」+`ECONNREFUSED`；远端/坏地址 ⇒ `null` 判不了；标题与证据**同一事实同源**；没探时不许猜）；
  `node scripts/loop.js --once --dry --health-session=data/sessions.json` ⇒ **首次无需 URL 即点亮**：
  `健康观测：error · 东财限流，已降级腾讯行情（329 只） 等 7 项` + `[blocker] health.error`；
  默认（无凭据）那轮照旧写「（本轮没探）」而不是猜。
- **N114（运维面「健康」永远取不到：没人给它本机凭据，而**诊断那句话把两件事混成一件**；2026-09-28）**：
  顺着 N113 抓到的「同段真命令与假命令混排」继续核**观测输入到底能不能拿到**。
  实测（真环境）：门户**在跑**（`Get-NetTCPConnection` 见 8008 监听中），匿名取 `/api/health` 得 **HTTP 401**；
  而 `health.unobserved` 那句写的是「服务没在跑**或**没给凭据」—— 把两种完全不同的处境（门户挂了 / 门户好好的只是没凭据）
  **混成一句**，于是这条已经连续 **16 轮**升级成 warn 的警报，读的人无从下手。
  带上本机现成会话再取一次，读到的是 **level=error**（`东财限流，已降级腾讯行情（329 只） 等 7 项`：
  当轮抓取 0 只、板块资金流走腾讯降级源、**作战单落后 2 天**）—— **这些真事实此前一次都没进过环路**，
  因为没人手工贴 cookie（`--health-url` 不给就根本不去取健康面，默认那一轮「健康」恒为「未观测」）。
  修法（**显式**给凭据，不默认翻凭据文件）：
  ① `loop_observe.sessionFromFile(fp)` —— 从本机门户自己的会话表 `<数据根>/sessions.json` 里挑**最新且未过期**的那个会话
  （过期条目一律不用：服务端按 IP 计失败次数，拿过期会话去试是自伤）；读不到/全过期 ⇒ `{cookie:null, why}` 如实说是哪一步没成；
  ② `fetchHealth` 接受 `sessionFile`：**给了才读**，没给就是老行为；`cookie` 是**密钥** ⇒ 只许拿去发请求、永不进日志；
  ③ CLI 加 `--health-session=FILE`（进 `KNOWN` 白名单 + `--help`，并加进那条 401 提示里）。
  ⚠ 这段逻辑原住在 `loop_observe.js`，而它贴死长度棘轮（基线 236、当时已 240 ⇒ 只剩 1 行余量）⇒
  按同一纪律拆出 **`src/core/loop_health.js`**（`fetchHealth` + `sessionFromFile` 搬过去、`loop_observe` **再导出**
  ⇒ 既有调用点零改动）：`loop_observe.js` **240 → 210**、新模块 82 行。
  判据：`node test/test_loop_manual_cli.js` ⇒ **8 项**（会话表取最新未过期 / 全过期与文件坏各自 `why` 说得清 /
  不给 `--health-session` 时**绝不**读会话表 / **真起一个本机 HTTP 服务**收回环请求、断言 `Cookie: dsh_sid=zzz`
  真的发出去了 —— 老写法只比 `sessionFromFile()` 的返回值，那证明不了「读到了会不会发」）；
  `node scripts/loop.js --once --dry --health-url=http://127.0.0.1:8008/api/health --health-session=data/sessions.json`
  ⇒ `健康观测：error · 东财限流，已降级腾讯行情（329 只） 等 7 项`（首次点亮）、诊断 **+1 条 blocker**（`health.error`）。
- **N113（「待人工的命令」段里印着**不是命令**的东西；顺带抓到两处"盘中就红"的假失败；2026-09-28）**：
  从 N110（同一份事实的每个面都要一致）往下核"**这一段的标题与内容对得上吗**"，抓到一个观测面诚实性缺陷。
  探针（第 37 轮、真数据根，`--once --dry`）：`manualCommands()` 把 agent 动作的**解除办法**
  「（配置 --agent-cmd 后由环路自动执行）」与真命令放进**同一个数组** ⇒ `--dry` 的
  「待人工的**命令**」段、`--once` 汇总的同一段、`--status` 的「一直没跑」段**三处都按"命令"印它**：

       待人工的命令（环路默认不执行这些）：
         · （配置 --agent-cmd 后由环路自动执行）   —— 自动修复已被证明无效 ⇒ 交出去…

  照抄必失败；**而同段里 `data.chain-step` 印的却是真命令**（`node src/server/close_chain.js --only=…`）
  ⇒ 读的人没有理由怀疑其中一条是假货。这不是"文案不好看"，是**机器面承诺了一件做不到的事**
  （`executeOne` 的 `cmds` 同样从它取）。
  修法（**分档，不删事实**）：① `manualCommands()` 只发**能贴进终端**的东西 ——
  判据 `isCmdText`（本文件真命令只有 `node `/`npm run ` 两族），**不靠人手维护白名单**：
  新增动作若发出第三个占位符，它自动落进提示档；②「不是命令」的那些（agent 的配置办法 + 白名单外的 id）
  由新函数 **`manualHints()`** 给，文本**同源**（`HINT_UNREGISTERED`/`HINT_AGENT_CMD` 各只一份）；
  ③ `--status` 那一面改用 `manualHints()`（它要的本来就是「**解除办法**」，N53 的断言正是对着这段文本），
  `--dry`/汇总/`cmds` 继续用 `manualCommands()`。**两个函数名与返回形状与拆分前一致**，调用点零改动。
  ⚠ `loop_act.js` 贴死长度棘轮（基线 311）⇒ 这一套按本仓纪律**拆成新模块 `src/core/loop_manual.js`**
  （注入式接线 `create({is, eff, writesBaseline, loosen})`，**不反向 require** 以避免成环）：
  `loop_act.js` **311 → 292**、新模块 79 行。
  ⚠ 本轮**顺带抓到两处"每天盘中都会红一次"的假失败**（都是既有守卫的**判据用错了时钟**，与本次改动无关，
  已在 HEAD 的干净 worktree 上复核确认同样红）：
  ① `test_loop_calendar.js` §N14 的「标成完整、抽样却对不上」——`history/20260928.json`（`ts` 14:45）被算进去；
     它**本来就该判不了**：收盘链与 `intraday_repair` 都只在收盘后才可能把当天改成收盘口径
     （`ensureCloseBasis` 自己就按 `isBeforeClose` 分流）⇒ 改判据**共用同一个真相源**
     `trading_days.isBeforeClose(date, ts)`，不另抄一份 15:00 比较；`ts` 缺失仍照旧核。
  ② `test_dashboard.js` 的「日线缓存里对应该快照日的那根 = 当日收盘」——**那处豁免从来没生效过**：
     `snapBJ.min` 只在"拿不到 `date`、退回 ts"时才算 ⇒ 有 `date` 时恒为 `null`、`intraday` 恒 `false`。
     实测 2026-09-28 15:52 以 **129/926** 假失败（正是它本该跳过的场景）⇒ 改成 `date` 只管**归属日**、
     `ts` 独立算钟点（两者不再互为条件），现在如实跳过并印出理由：`快照 ts 北京 14:45，归属日 2026-09-28`。
  判据：`node test/test_loop_ledger_facts.js` ⇒ **72 项**（§N113 四条：形态判据覆盖**全部已登记动作**+白名单外的 id /
  非命令一条不丢且都不进命令段 / 负向：同一 id 在有副作用时两档表现不同 / 端到端 `--dry` 里那句假命令一处不剩）；
  `node test/test_loop_ledger_view.js` ⇒ **51 项**（N53 改用 `manualHints()`，逐字一致性的断言不变）；
  `node test/test_loop.js` ⇒ **56 项**（A17.6 未动）；`node test/test_loop_calendar.js` ⇒ **32 项**；
  `node test/test_dashboard.js` ⇒ **586 项 + 1 跳过（盘中）**；`npm run check` ⇒ exit 0。
- **N112（并发写台账 = 「丢一轮」：N52 只保证「不覆盖」，被挤掉的那一轮谁也说不清；2026-09-28）**：
  探针问的是一个**运维后果**，不是代码长得对不对：两个实例同时收尾（或人手跑一轮 + 定时器跑一轮）时，
  第二个写的人会**另存侧文件 + `ok:false`**（N52 修的"不覆盖"）—— 然后呢？**没有人会去读那份侧文件**：
  `--status` 只能报"停着 N 轮"、`cleanup` 只能报"孤儿"，**没有一条命令能把它们并回台账**，
  于是**两个实例都记得自己成功、台账里却少了一轮**（而"少的是哪一轮"事后无法知道）。
  实测（探针在临时目录，不进仓库）：台账 1 轮 + 盘上被另一个实例写成 2 轮 ⇒ 旧行为的落点是
  `ledger.ok=false` + `loop_log.json.conflict-<ts>`，`--status` 的 `parkedRounds=1`、`collisionNumbers=[2]`
  —— "不覆盖"这一半做到了，"**不丢**"那一半没人做。
  修法（**不加锁**，用户在这一轮明确选了"并回"而不是"加锁/还拆分债"）：
  ① `loop_ledger.mergeRounds(live, incoming)` —— **唯一实现**：只**追加**我们没见过的轮次、
  **绝不改写**盘上已有的（N52 的语义不变）；身份 = `roundKey`（`n@at`）去重；**只改我们自己的轮号**
  （与盘上撞号 ⇒ 取 `max+1` 并如实记 `renumberedFrom`）—— 轮号是 `nextRound()` / `--status` 表格 /
  `cleanup` 孤儿判定的判据，台账里**不许出现两个同号轮**（N50 的毒）。
  ② `saveLedger` 的并发分支**先试并回**：落盘前**再读一次**盘上那份，键集合与刚要写的**逐字相同**才写
  （无锁下能给的保证只有"写之前盘上仍是刚读到的那份"）；并回成功 ⇒ `ok:true` + `merged{alien, added, renumbered}`；
  并回不成（盘上又变了 / 读不出来）⇒ 才退回 N52 的"另存 + `ok:false`"。侧文件路径**保留**，`--merge-conflicts`
  **从不删**它们（只报将追加几轮、几轮撞号改成几号 ⇒ 人工核对后再 `--apply`）。
  ③ 两个面都报：`--once` 汇总一行 `⚠ 台账撞车…并回`、`--status` 人看面一行 + 机器面新键 **`mergedRounds`**。
  实测：dry-run 写盘前后快照**逐字不变**，且报「**将追加 3 轮**，其中 **3 轮撞号改号**：2→3、3→4、3→5」；
  `--apply` 后盘上是 `1@T1, 2@T2-live, 3@T2-park1(←2), 4@T3-park1(←3), 5@T3-park2(←3)` 且两份侧文件仍在；
  侧文件读不出来 ⇒ `exit 1` 且**台账一字未动**；`saveLedger` 真撞车（我们 `2@T2-ours` vs 盘上 `2@T2-theirs`）⇒
  `merged={alien:[2],added:1,renumbered:[{from:2,to:3}],note:null}`、盘上 `1@T1,2@T2-theirs,3@T2-ours(←2)`、**侧文件 0 份**；
  盘上已经有我们这一轮（幂等）⇒ `added:0` + `note:「盘上已经有我们这一轮 ⇒ 无需追加（并回是空操作）」`；
  写完之前盘上又变 ⇒ `ok:false` + 侧文件 + 零丢失。
  ⚠ **本轮抓到的最值钱的一条**：真跑一轮的端到端断言**红**了，而红的原因是
  `loop_core.record()` **逐字段重建** `result.ledger`（只抄 `ok/error/rounds/firstRound/conflict/alien`）——
  并回的结论**在重建时被丢掉**，机器面把一次成功的并回读成"没并"。
  这正是本仓"散文不是接口"的老账：**写进去了 ≠ 读得到**，只有真跑一轮、真读机器面才发现。
  修法：那一行补上 `merged`（`loop_core.js` 顶格 **450/450** ⇒ 顺手把 `|| null` 收紧成 `|| 0` 腾出字节，
  **行数一行不涨**）。
  ⚠ **有意留下的取舍**：只保证"写之前盘上仍是刚读到的那份"，两个读之间那个**微秒级窗口**仍在
  （加锁要另答"锁死了谁清"、"另一个实例崩了怎么办"，本轮不做；★ **那两问在 N127 答了**（pid + 心跳、
  pid 已不在就自愈接手），**N137 又把 `--merge-conflicts --apply` 这条写路径也纳进同一把锁** —— 见本表 N127/N137）；
  因此并回**不声称绝对安全**，只是把"静默丢一轮"变成"两条都在 + 如实记改号"，并把它同时暴露在人看面、机器面与证据包三处。
  判据：`node test/test_loop_ledger_view.js` ⇒ **51 项**（N52 那节按**并回语义**重写：真并发 ⇒ 断言 `merged` +
  改号 + 不出现侧文件；另立一格 `d52x` 钉"没有并发就**不许**误报"）；
  `node test/test_loop_ledger_facts.js` ⇒ **68 项**（N80 端到端改钉 `merged` 与 7 个键的**精确集合**）；
  `node scripts/loop.js --merge-conflicts`（数据根 0 份留证 ⇒ exit 0「不需要并回」）；`npm run check` ⇒ exit 0。
- **N111（还第二笔拆分债：把顶到 799/800 的 `test_loop_regressions.js` 的 N10–N14 搬进新套件 `test_loop_calendar.js`；2026-09-28）**：
  `test_loop_regressions.js` 已到 **799/800**（lint 硬上限）⇒ 任何新回归判据都无处可放。按同一纪律第五次拆分：
  把 **N10–N14**（缺口分级只留证 / 非交易日搬移正常 / 日历（`trading_days`）是唯一真相源 / 写存档的人也用它 /
  盘中抓取与本地 K 线修复）搬进 `test/test_loop_calendar.js`。**机械提取、逐字节照搬**：
  搬走 **216 行逐行命中**、donor 799 → 583 行；多集校验只多出"新套件自己的表头/脚手架"，**零非空行丢失**。

  | | 改前 | 改后 |
  |---|---|---|
  | `test/test_loop_regressions.js` | 799 行 / **98 站点** / **98 项** | **583 行 / 66 / 66** |
  | `test/test_loop_calendar.js` | （不存在） | **243 行 / 32 / 32** |
  | 合计 | 98 / 98 | **98 / 98（守恒）** |

  ⚠ **五处登记**一处不落（`package.json` 三处 / `ci.sh` 跑 + 表头 / `test_loop_safety.js` §N35 **十 → 十一套** +
  站点下限 regressions 98→66、新套件 32 / `test_loop_docs.js` 的 `SUITES` / `AGENTS.md` "十套 → 十一套" 两处 + 新套件一行）。
  两道棘轮按红线**先问人**（本轮用户在"做哪一件"里选了它还点头）后用逃生开关记重分布；**逐键 diff 只有预期变化**：
  assert_counts **23 套件**（regressions 98→66、新增 calendar 32；`ledger_view` 42→44 是 N110 的**增加**）、
  constraints **28 个文件 / 合计 2913 → 2915**、两个 gate 命令清单各只多一条、`shell`/`roadmap`/`checks` 一字未动。
  ⚠ **两处守卫当场各抓到一件真事**（都不是测试写错）：① `assert_counts --update` **拒绝**执行 ——
  「有套件没跑通（`test_constraints.js` 退出码 1）⇒ 先修好再记录」（N101 那条闸门生效）；
  ② 那个红是 `ws-size` claim：AGENTS.md 写着工作树 **805** 文件、实测 **818**（超出容差 ±12）⇒ 已按实测更新
  （`data/` 与 `backups/` 一天里自然长大，正是这条 claim 要盯的"量级跑偏"）。
  判据：`node test/test_loop_regressions.js` ⇒ **66 项**；`node test/test_loop_calendar.js` ⇒ **32 项**；
  `node test/test_loop_safety.js` ⇒ **53 项**；`npm run check` ⇒ exit 0。
- **N110（同一轮的两个面各说各话：`--once` 汇总把「在等收盘」印成「待开闸/待 agent」；2026-09-28）**：
  N105 已把"在等步骤守卫放行（如未到收盘）"从 `--status` 的「需要人工确认」里分了出来，但**汇总那一行**
  （`--once`/`--dry` 末尾的「待开闸/待 agent」）仍在按老口径自己 filter `deferred||pending` ⇒ 实测第 33/35 轮
  印的是「待开闸/待 agent：data.chain-step」—— 读到的意思是"有个闸门等你开"，真相是"等 15:05 自己就好"
  （那类动作**没有闸门可开**：`data.chain-step` 的 `writesBaseline` / `sideEffects` 都是 false）。
  修法（**不新增口径**）：汇总改用 `loop_ledger.waitItems({rounds: results}, {windowSize})` ——
  `attentionItems()` / `--status` 人看面的**同一实现** —— 分两行印，clock 那行点明"会自己好、不算需要人工确认"。

  | 实测（真数据根第 35 轮，盘前） | 改前 | 改后 |
  |---|---|---|
  | 汇总那一行 | `待开闸/待 agent：data.chain-step` | `在等步骤守卫放行（如未到收盘）：data.chain-step —— 那类**会自己好**、不算「需要人工确认」` |

  常驻判据（`test/test_loop_ledger_view.js` **42 → 44 项**）：① `waitItems` 对"本轮 `results`"取窗时 clock 单列、
  `agent` / `gate` / **无 `wait` 字段的老记录**进 human；② 静态锁：汇总必须用 `waitItems({ rounds: results })`、
  必须印出那两行、旧口径（`Array.from(new Set(deferred))` 那句）不许回潮。
  ⚠ **判据的边界（如实记下）**：这一格的**端到端**只能在**盘前**复现（链步骤的守卫过了 15:05 就会真跑 ⇒
  拿它当常驻判据会让套件随钟点变红/变慢）⇒ 判据落在"分组口径"与"CLI 真用了它"两处，盘前真跑的实测数字记在 roadmap §三百一十五。
  判据：`node test/test_loop_ledger_view.js` ⇒ **44 项全通过**；10 套环路套件 exit 0；`npm run check` ⇒ exit 0。
- **N109（把顶到硬上限的 `test_loop_report.js` 拆开：N47–N58 **逐字节**进新套件 `test_loop_ledger_view.js`；2026-09-28）**：
  `test_loop_report.js` 已在 **800/800**（lint 对新文件的硬上限，N108 那轮为了塞进一句注释得先压掉两行注释）⇒
  按本仓纪律"热点文件只许拆分"第四次拆分：把 **N47–N58**（`--status` 的回滚留证 / 在等谁 / 时钟 / 轮号 / 裁剪 /
  并发留证 / 聚合条 ＋ `--budget` 墙钟 ＋ L4 `--deep`）搬进 `test/test_loop_ledger_view.js`。
  **机械提取、逐字节照搬**（用的是提取脚本，不是手抄）：搬走 247 行**逐行命中新套件**，
  donor 799 → 553 行；多集校验显示"多出来的行**只有**新套件自己的表头/脚手架"，**没有一行非空行丢失**。

  | | 改前 | 改后 |
  |---|---|---|
  | `test/test_loop_report.js` | 799 行 / **126 站点** / **126 项** | **553 行** / **84 站点** / **84 项** |
  | `test/test_loop_ledger_view.js` | （不存在） | **275 行** / **42 站点** / **42 项** |
  | 合计 | 126 / 126 | **126 / 126**（守恒） |

  ⚠ 拆的过程**当场抓到一处共用件**：`lad` 被 donor 的 N24 与新套件的 N57 **同时使用** ⇒ 按规矩搬进
  `test/_loop_fixtures.js`（"两套不许各抄一份"），donor 与新套件各写 `const lad = F.lad;`。
  ⚠ **五处登记**一处不落：`package.json`（check / test:all / test:loop）、`deploy/ci.sh`（跑 + 表头）、
  `test_loop_safety.js` §N35（**九个 → 十个** + 新套件的站点下限 42 + report 的下限 126 → 84）、
  `test_loop_docs.js` 的 `SUITES`、`AGENTS.md`（"九套 → 十套"两处 + 新套件一行）。
  ⚠ 两道棘轮按红线**先问人**（用户当场点头）后用各自的逃生开关记这次内容重分布：
  `ASSERT_COUNTS_ALLOW_WEAKEN=1 npm run assert-counts:update --reason=…`、
  `CONSTRAINTS_ALLOW_GATE_WEAKEN=1 npm run constraints:update -- --reason=…`；
  **逐键 diff 证明只有预期变化**：assert_counts 22 套件（report 126→84、新增 ledger_view 42；其余 +4/+7/+5/+6/+2 是
  N104–N108 累积的**增加**）、constraints 27 个文件 / 合计 **2889 → 2913**（同样只有 report 那一处减少），
  两个 gate 命令清单各**只多一条**（新套件），`shell` / `roadmap` / `checks` 一字未动。
  ⚠ 顺带证实 **N106** 那个修复真的生效：这两条 `--update` 落盘的 `reason` 是**我写的那句**（不是 npm 脚本自带的模板）。
  判据：`node test/test_loop_report.js` ⇒ **84 项**；`node test/test_loop_ledger_view.js` ⇒ **42 项**；
  `node test/test_loop_safety.js` ⇒ **51 项**；`npm run check` ⇒ exit 0；
  `npm run assert-counts` / `node scripts/constraints.js --check` ⇒ 通过。
- **N108（自愈器注定被回滚：壳缓存违例只发 `bump`，而升完 CACHE 门禁**仍然红**；2026-09-28）**：
  `gateActions()` 对壳缓存违例只发 `fixer.shell-cache-bump`。实测（临时副本里跑真 `compareShell`，真仓库未动）：
  ① 起点 0 违例 → ② 改壳文件内容（没升 CACHE）**1 违例**（「先升 CACHE，再跑 --update」）→
  ③ 按修复器那样升完 CACHE **仍是 1 违例**（「CACHE 已从 v62 变为 v63，但基线指纹还是旧的 ⇒ 跑 --update 让它同步」）→
  ④ 记录基线后才 0。⇒ 那个动作**单独跑永远过不了 L3** ⇒ 按 R3 回滚 ⇒ 下一轮再来一遍（自愈器永远修不好，
  还每轮写一次 `loop_botched/`）；更糟的是第 ③ 态的违例会让它**再升一版**（v63→v64，空涨）。
  修法（**能过门的动作才许发**）：壳缓存违例一律发 `fixer.baseline-record`（`writesBaseline` ⇒ 默认 deferred ⇒
  给人一条可照抄的命令，`why` 里写清"**先**升 CACHE、**再**跑这条，否则工具会拒绝记录"）；
  `fixer.shell-cache-bump` **只在开了 `--allow-baseline-update` 时**才发 —— 那时 bump + record 是**一对**、
  能一起过门（`plan()` 保序 + `executePlan` 稳定排序保证 bump 在前）。
  诊断要知道闸门状态 ⇒ `loop_core` 的 `dctx` 多带 `allowBaselineUpdate`（**同行内改**，该文件顶格）。
  ⚠ 判据故意按工具自己那句原文认（`仍是`/`先升`）；**认不出来时只发 record**（给人命令）——
  宁可少一次自动修，也不发一个注定被回滚、还会空涨版本号的动作。

  | 实测（临时代码副本，真仓库未动） | ①起点 | ②改内容没升版 | ③修复器升完版 | ④记录基线后 |
  |---|---|---|---|---|
  | `compareShell` 违例数 | 0 | **1** | **1**（＝修完仍红） | 0 |

  | 计划（同一违例） | 没开闸 | 开了闸 |
  |---|---|---|
  | `gateActions` 结果 | `["fixer.baseline-record"]` | `["fixer.shell-cache-bump", "fixer.baseline-record"]` |
  | 整轮结局 | **`blocked`**（有 blocker 而无可行动作）+ 人工命令 | 两个动作都执行 ⇒ 能一起过门 |

  常驻判据：`test/test_loop_safety.js` §N108（**47 → 51 项**）四种情形 + 通用不变量（bump 必与 record 成对、
  两处传参静态核）；`test/test_loop_round.js`（**33 → 35 项**）端到端两态（`blocked` / 成对执行）；
  `test_loop.js` §5 两态 + 去重（同一条违例只映射一次）；`test_loop_report.js` N43（真 git 回滚语义）改用
  「开闸 + `--skip` 配对那半」隔离出 R3。
  判据：`node test/test_loop_safety.js` ⇒ **51 项**；`node test/test_loop_round.js` ⇒ **35 项**；
  `node test/test_loop_report.js` ⇒ **126 项**；9 套环路套件 + `test_constraints.js` exit 0；`npm run check` ⇒ exit 0。
- **N107（诊断的**判读依据**只在证据包里：只读路径连「哪一步落后几天 / 哪一天缺几行 / 下一步跑什么命令」都读不到；2026-09-28）**：
  N95 把 `title` 补进了机器面，但 `evidence`（**依据**）一直只有**真跑才写的证据包**（`loop_briefs/round-N.md`）里有。
  实测（改前，真数据根）：人看 `--once --dry` **1342 字节**、`--once --dry --json` **10397 字节**，两边
  `/落后 1\.6 天/`、`/最新产物来自/` **一次都不出现**；`issueDetail[]` 的键是
  `id,focus,level,baseLevel,escalated,repeated,actions,actionIds,title` —— **没有 `evidence`**。
  而 `--dry` 恰恰是运维/agent **第一条**会跑的命令（也是唯一的只读诊断面）⇒ 只看得见条数、看不见依据；
  对**没有自动动作**的规则（如 `flow.missing-old`）更狠：那句补救命令就是**全部**的可行动性。
  修法（不另写一份口径 —— `diagnose()` 早就把同一份字符串渲染好了）：`issueDetailOf()` 透出 `evidence`；
  `loop_core` 人看那一行在 `title` 下补一行「证据：…」（**同行内改**，该文件 `445+5` 顶格）。

  | 实测（真数据根，7 条诊断） | 改前 | 改后 |
  |---|---|---|
  | `--once --dry`（人看） | 1342 字节、无依据 | **2597 字节**，每条诊断下都有「证据：…」 |
  | `--once --dry --json` | 10397 字节、`evidence` 不存在 | **12777 字节（+23%）**，`evidence` **7/7 非空**（82–408 字） |

  常驻判据（`test/test_loop_cleanup.js` §6，**25 → 27 项**）：① 每条 `issueDetail` 的 `evidence` 非空且
  **逐字出现在同一次人看输出里**（两面同一份口径）；② `evidence` 不许是 `title` 的复读，且**可行动性**真在里面 ——
  用**合成观测**逼出 `flow.missing-old`（它没有自动动作），要求依据里同时有日期行数 `20260101（3/100）` 与补救命令
  `history_backfill.js --flow-gap`（逼不出来即判失败 ⇒ 守卫不许空转）。
  判据：`node test/test_loop_cleanup.js` ⇒ **27 项全通过**；`npm run check` ⇒ exit 0。
- **N106（"照抄就能用"在三条门禁命令上不成立：`--reason` 被模板吃掉 + 松绑开关印错；2026-09-28）**：
  `manualCommands()` 印给运维的命令是**唯一**的"人工确认"入口（R4 / A17.6 的承诺就是"可照抄"）。这一轮在**临时副本**
  里真跑了一遍（真仓库与真基线**一个字节都没动**），两处都不成立：
  ① `npm run constraints:update -- --reason=PROBE-LAST-WINS` ⇒ 落盘的 `reason` 是 **npm script 自带的那句模板**
  （"手工重设（应只用于记录既成事实…）"）。根因：三个工具都用 `args.find(a => a.indexOf("--reason=") === 0)` 取
  **第一个**，而 npm 把 `--` 之后的参数**接在**脚本自带参数**后面** ⇒ 用户写的原因**静默丢掉**。这不是小事：
  `lint_baseline.json` / `constraints_baseline.json` / `assert_counts.json` 的 `reason` 是这套门禁的**审计轨**
  —— 记错原因就是把"谁批准、为什么"记成了模板。
  ② 印的松绑开关是**别的工具的变量**：constraints 那行印 `LINT_BASELINE_ALLOW_GROWTH=0`（对 constraints 是空操作），
  而 `lint` 那行**漏了**工具自己明说的 `LINT_BASELINE_ALLOW_GROWTH=1` ⇒ 那道命令会被**自己的门禁**拒掉。
  修法（不碰任何基线）：三个工具改取**最后一个** `--reason=`（后来者覆盖＝用户的意图），抽成可单测的 `reasonOf()`；
  `manualCommands()` 的开关**由 `GATE_LOOSENING_ENV` 拼**（那三个变量正是循环禁止子进程继承的松绑开关 ⇒ 不会再印错一个），
  并注明"若被拒 ⇒ 行首加 …=1"。

  | 临时副本里实测（真仓库未动） | 改前 | 改后 |
  |---|---|---|
  | `npm run constraints:update -- --reason=PROBE-LAST-WINS` 落盘的 `reason` | **模板原因** | **`PROBE-LAST-WINS`** |
  | 印给运维的 constraints 命令里的开关 | `LINT_BASELINE_ALLOW_GROWTH=0`（空操作） | `CONSTRAINTS_ALLOW_GATE_WEAKEN=1` |
  | 印给运维的 lint 命令 | 缺 `LINT_BASELINE_ALLOW_GROWTH=1`（会被拒） | 注明该开关 |

  常驻判据（`test/test_loop_cli.js` §32，**24 → 29 项**）：① 三种命令的 npm 脚本名**都真在 `package.json` 里**；
  ② 松绑开关必须是 `GATE_LOOSENING_ENV` 里**对应那一个**（且不含另外两个）；③ 三个 npm 脚本自己都带 `--reason=`
  （这正是"取第一个"必错的前提）；④ `reasonOf()` 取末个、缺省记「（未写原因）」；⑤ 三个工具**都**用上了它
  （`lint.js` 没有导出面 ⇒ 只做静态核）。
  判据：`node test/test_loop_cli.js` ⇒ **29 项全通过**；9 套环路套件 + `test_constraints.js` exit 0；`npm run check` ⇒ exit 0。
- **N105（"在等收盘"被算进「需要人工确认」：每个盘前都报一条假警报；2026-09-28）**：
  N104 让收盘前的 6 个 `data.chain-step` 记成 `pending`（不再假红）之后，`--status` 那一行把它们**全算进
  「需要人工确认」** ⇒ 每天盘前都报一条"要人看"，而那条**会自己好**（§N58 的窗口教训同一形态：
  "永远在报警 ⇒ 人就学会忽略它了，比没有更糟"）。根因很具体：**"等待"此前只有一种**，
  `pending`/`deferred` 不分"在等谁"。
  修法（**知识放在源头，不让下游猜 prose**）：动作层如实记 `wait` 类别 —— `clock`（`data.chain-step` 自报
  「未到收盘时间」）/ `gate`（写门禁基线、或有外部副作用而被闸门挡下）/ `agent`（未配 `--agent-cmd`）；
  `loop_ledger.waitItems(led, opts)` 是**唯一实现**（窗口同样最近 10 轮），`attentionItems()`、`--status` 人看面、
  `--status --json` 三处都问它。只有 `gate`/`agent`/**没有 `wait` 的老记录**算「需要人看」
  —— **判不了就宁可要人看**（不许拿"没分类"当"不用管"）。
  ⚠ 可达性**实测校准过**：真台账落地的是 `clock`（第 33 轮 6 个）与 `gate`（测试夹具）；
  `agent` 那条自报路径**当前不可达**（计划门要求 `--agent-cmd` 才有这条动作，而那时它不会自报未配置 ——
  `--once --focus=picks` 实测第 34 轮计划为空）⇒ 它只是**防御性取值**，分类规则本身只要求"不是 `clock` 就按要人看"。
  `--status --json` 新增 **`waitsClock`**（明细留在机器面："不报警"≠"藏起来"），人看面多一行
  「另有 N 个动作**在等步骤守卫放行**（data.chain-step）—— 那类**会自己好、不用你管**」。

  | 同一份台账（第 33 轮写入后，最近 10 轮窗口） | 改前 | 改后 |
  |---|---|---|
  | 「需要人工确认」那句里的等待计数 | **13**（6 个只是等收盘的也在内） | **12**（等收盘那 6 个**单列一行**、不进 attention） |
  | 时钟等待的可见性 | 混在同一句里 | `--status --json` 的 `waitsClock` **＋** 人看面独立一行 |
  | 台账里**只有**时钟等待时 | `needsHuman:true`（假警报） | **`needsHuman:false`、`attention:[]`**（实测端到端） |

  ⚠ 边界（`test/test_loop_ledger_facts.js` **62 → 68 项**）：① 只有 `wait:"clock"` ⇒ 聚合面**没有**「一直没跑」；
  ② 老记录（无 `wait`）/ `gate` ⇒ 照旧算「一直没跑」（N93 那条不变量不破）；③ 两类同在 ⇒ 同一句尾巴里**点名** clock 的个数。
  ⚠ 顺手补掉一处**契约漂移**：`test_loop_docs.js` 的 N82 守卫**当场抓到**「文档契约块 32 个键 / 实际 33 个 —— 文档缺 `waitsClock`」，
  已同步文档（这正是那条守卫存在的意义）。
  判据：`node test/test_loop_ledger_facts.js` ⇒ **68 项全通过**；`node test/test_loop_round.js` ⇒ **33 项全通过**；
  8 套环路套件 exit 0；`npm run check` ⇒ exit 0。
- **N104（"动作此刻不可行"被报成"数据坏了"：链步骤自报 skipped 却记成执行成功 ⇒ 收盘前每轮 `failed`/退出码 1；2026-09-28）**：
  上一轮的补记已量出这个缺口：6 个 `data.chain-step` 在收盘前**必然**被步骤自己的守卫挡住（`未到收盘时间`），
  而 `data.chain-step.run()` 只看退出码 ⇒ 记 `ok`（detail 还写着"含 skipped：守卫命中属正常幂等"）⇒ 复验如实判否 ⇒
  **每轮 `failed`、退出码 1**，汇总却印"执行成功动作 6 个"。这与 **A11** 是同一条纪律的漏网：
  「`pending` 是独立状态，**不计入成功** —— 旧实现返回 ok:true 会让"什么都没做"被记成"做成了"」。
  修法（`src/core/loop_act.js`，lint 实测 **315 → 314 行**、在 `311 + 5` 容差内：注释压成一行、`return` 合并）：
  动作自己解析链路的汇总 —— 只在 `成功 0 / 跳过 >0 / 失败 0` **且**原因含「未到收盘时间」时返回 `pending:true`。
  口径**故意窄**：只报「当天已生成」这类**非等待**原因时照旧算 ok ⇒ 产物本该是新的，复验该红就红，**不许被洗成 deferred**。
  连带同步两处措辞（同一行内改，`loop_core.js` **450/450 顶格**不许加行）：台账/`--status` 的同一句话改成
  「等开闸 / 等 agent / **等步骤守卫放行，如未到收盘**」；`loop_core` 那句 blocker 分支由"全被闸门挡下"改成
  "**都没做成（闸门 / 步骤自己的守卫）**"（我的新形态是"步骤自己挡的"，旧措辞会把它归错因）。

  | 同数据、同一时刻（第 31 → 32 轮） | 改前 | 改后 |
  |---|---|---|
  | 6 个 `data.chain-step` 的状态 | **ok**（汇总"执行成功动作 **6** 个"） | **pending**（"执行成功动作 **0** 个"） |
  | 复验 | 6 × `产物前进 ✗` ＋ 6 × `issue 消失 ✗` | 「本轮**没有需要验证的动作**」（不进 L1，问题照样留在诊断里） |
  | `phase` / 退出码 | `failed` / **1** | **`deferred` / 0** |

  ⚠ **边界三条都常驻**（`test/test_loop_round.js`，**28 → 33 项**）：负向① 链路自报失败（exit 1 / `失败 1`）⇒ 仍 `failed`、状态 `error`；
  负向② 只报「当天已生成」（非等待、产物没前进）⇒ 照旧 `ok` ⇒ 复验判 `failed`（这是不许被洗白的那条边界）；
  第三，解析不到汇总时**照旧看退出码**（不许拿"没看懂"当"没做成"）。
  判据：`node test/test_loop_round.js` ⇒ **33 项全通过**；`node scripts/loop.js --once` ⇒ **`deferred` / exit 0 / 2.7s**。
- **N103（回滚**没成功**在无人值守那一面看不见：`needsHuman` 只在「起点脏、拒绝回滚」那一支置位；2026-09-28）**：
  `revert()` 有**两种**失败：`{ok:false, skipped:true}`＝起点脏、**拒绝**回滚；`{ok:false, skipped:false}`＝真去回滚了、
  **树没还原回来**。旧实现只对前者置 `needsHuman` ⇒ 后者（"活躺在半个回滚的树里"）在运维**唯一会读的那个标志**上
  一个字都不说 —— 与审计 A3 / §N2 同族（失败被记成没失败）。修法一处（`src/core/loop_core.js`）：
  `if (!rv.ok) result.needsHuman = true;` —— **任何**回滚失败都要人看，不分成因。
  ⚠ 该文件**正好卡在长度棘轮上限**（lint 报 `loop_core.js 445 → 450 行`，即「基线 445 + 容差 5」顶格）⇒ 注释压成一行、净增 0 行；新判据（就叫 **N103**，**不占 A 编号** —— `A15` 已是 `loop_verify` 里「不接受该步自报 `skipped` 当通过」那条）也**放不进原处**：
  `test_loop_safety.js` §11（整轮编排，311 行）自己就贴着上限 ⇒ 按仓里做法把它**逐字节**搬进新套件
  `test/test_loop_round.js`（只重编号 `section()`，标题按**逐个计数**核对守恒 —— N99 的教训）。

  | | 改前 | 改后 |
  |---|---|---|
  | `test/test_loop_safety.js` | 585 行 / **76 站点** / **74 项** | **294 行** / 49 站点 / **47 项** |
  | `test/test_loop_round.js` | （不存在） | **341 行** / 28 站点 / **28 项**（含新增的 N103 判据） |
  | 两套合计 | 76 站点 / 74 项 | **77 站点 / 75 项**（只增不减） |

  ⚠ 两道棘轮各**问了一次人**（用户当场点头）后记的内容重分布：
  `ASSERT_COUNTS_ALLOW_WEAKEN=1 npm run assert-counts:update --reason=…`、
  `CONSTRAINTS_ALLOW_GATE_WEAKEN=1 npm run constraints:update -- --reason=…`；
  站点棘轮覆盖 **25 → 26** 个文件、合计 **2888 → 2889**（逐键比对：只有那一处重分布 + 一个新文件）。
  ⚠ **同一次 `assert_counts --update` 里 `test_dashboard.js` 587 → 586**，与本次改动**无关**，已实测定位
  （"没解释的降数"不许过关）：`test_dashboard.js` 与 HEAD **逐字节相同**（本轮没碰它），它读到的唯一被改文件是
  `AGENTS.md`，而那一处 chk **恒为 1 项**（`all.length` 只进标签）；真正的成因是 §8 那条**数据状态依赖**的断言被
  `skipCheck` 跳过 —— 探针实测 `snap.date=2026-09-28` / `BARS_META.last=2026-09-24`（快照比日线新一天），
  输出里也印着这句跳过原因 ⇒ **586 项 + 跳过 1 项**。**对照实验**：把 `data/` 指到真数据根的临时工作树里跑
  **HEAD 版本**代码 ⇒ **同样 586 项 / 跳过 1 项**。日线覆盖到 09-28 后这一项自动回到 587。
  判据：`node test/test_loop_safety.js` ⇒ **47 项全通过**；`node test/test_loop_round.js` ⇒ **28 项全通过**；
  `npm run check` ⇒ exit 0。
- **N102（`test_constraints.js` 自己顶破长度棘轮 581/582 ⇒ 把两节端到端判据拆成新套件；2026-09-28）**：
  上一轮把 N101 的判据搬出去时已经写着"下一轮候选：`test_constraints.js` 已到 581/582 ⇒ 任何新约束类判据
  都得先拆它"。这一轮照办：把其中**自成一类的两节**搬进新套件 `test/test_archive_park.js` ——
  §8**归档器分片**（装不下就另起一片、**既有分片一律不改写**、`--rebalance` 逐节重分可回滚）+
  §9**清理器停车区**（默认路径含全量 `--apply` **永远不碰**停车区；显式 `--only=park --apply` 也只删
  "与 `HEAD:docs/roadmap/<同名>` **逐字节相同**"的，取不回来的要额外 `--force`；年龄按**季度结束日**算）。
  两者都是**不可逆**的事，且都**端到端**（在临时目录里跑真脚本，真 `backups/` 与真 `docs/roadmap/` 一个都不碰）。
  **只搬不移除**：逐字节照搬、只重编号 `section(...)`，并用**逐个计数**校验标题守恒（N99 的教训：
  只比集合会把"同一个标题出现两次"当成 0 新增）。

  | | 改前 | 改后 |
  |---|---|---|
  | `test/test_constraints.js` | 581 行 / **130 站点** / **128 项** | **244 行** / 81 站点 / 85 项 |
  | `test/test_archive_park.js` | （不存在） | **372 行** / 54 站点 / **54 项** |
  | 两套合计 | 130 站点 / 128 项 | **135 站点 / 139 项**（只增不减） |

  ⚠ **两道棘轮都要记重分布，按红线各问了一次人**（用户当场点头）：
  ① `assert_counts`（运行期项数）：`ASSERT_COUNTS_ALLOW_WEAKEN=1 npm run assert-counts:update --reason=…`；
  ② `constraints`（**断言站点**棘轮）：工具**先拒绝**（"会把门禁改松"）并打印出
  `CONSTRAINTS_ALLOW_GATE_WEAKEN=1 npm run constraints:update -- --reason=…` ⇒ 用它记。
  ⚠ **顺手补掉一处一直漏着的覆盖**：那次 `constraints --update` 把**六套环路套件**也写进了站点棘轮
  （旧版只覆盖 18 个测试文件，环路那六套从来没进）；改后覆盖 **25 个文件**，且除 `test_constraints.js`
  那一处"内容重分布"外**全是增加**（`test_safety` 73→76、`test_dashboard` 614→616 等）。
  ⚠ **更新前先逐键比对**（`_diff` 探针）：确认 70 处变化里没有预期之外的键被"顺手改松"。
  判据：`node test/test_constraints.js` ⇒ **85 项通过**；`node test/test_archive_park.js` ⇒ **54 项通过**；
  `node scripts/constraints.js --check` ⇒ 通过（站点棘轮覆盖 **25** 个文件、全部未减少）；`npm run check` ⇒ exit 0。
- **N101（门禁工具自己的一条**静默变绿**路径：套件崩了但基线数没降 ⇒ `assert_counts` 判绿；2026-09-28）**：
  `scripts/assert_counts.js` 是"**套件崩了**"这件事的**唯一机器判据**（`npm run check` 的最后一条命令），
  而它此前只比"从输出里解析出来的项数"。实测（**一次性工作树**里把某个套件跑到"**摘要行打印之后再抛错**"）：
  那个套件**退出码 1、却已经打印出完整摘要**（`✓ 全部通过（N 项）`）⇒ 解析出来的数与基线**恰好相等**
  ⇒ 旧实现**判绿**走了过去。根因很具体：`main()` 里的 `badExit`（退出码非 0 的套件）**只在 `--update` 那一支**
  被检查，门禁模式**压根没用它**。同口径一次**缺 `data/`** 的工作树实测对照：

  | | 旧实现 | 修复后 |
  |---|---|---|
  | `assert_counts` 退出码 | 1（靠别的违例） | 1 |
  | 报出「运行期断言数未过」处数 | **4** | **13** |
  | 点名"没跑通"的套件 | **一个都没有** | **9** 个 |

  修法（不碰任何基线）：`compareRuntime(base, cur, badExit)` 把"退出码非 0"算成违例，且**排在数值比较之前**
  （崩了的套件其项数不可信）；`main()` 门禁模式把 `badExit` 传进去。
  ⚠ 判据落在 `test/test_loop_ledger_facts.js` §19（**不是** `test_constraints.js` 的 assert_counts 一节）：
  那个文件贴着长度棘轮（577 + 容差 5），加 14 行当场被 lint 判"热点文件只许拆分、不许加长" ——
  照它的指引把判据**搬去有余量的那一套**。
  判据：`node test/test_loop_ledger_facts.js` ⇒ **62 项全通过**；`npm run check` ⇒ exit 0。
  ⚠ **同轮还清掉一处拆分遗留**：N99 拆 `test_loop_cli.js` 时**尾巴块被写了两遍**（第二个 `(async () => …)()`
  永远不执行，因为第一个里就 `H.done()` 了）。当时那条"标题守恒"校验只比**集合**，把"同一个标题出现两次"
  当成了 0 新增 ⇒ 现在补上**逐个计数**；两套如今都是 `H.done()` ×1、端到端块 ×1。
  另外顺手删掉 `test_constraints.js` 里那段**已被搬走**的注释（否则它自己也顶破棘轮）。
- **N100（"该跑的那天没跑"没人说：墙钟阈值 5 天要给周末留余量 ⇒ 交易日一整天没跑也一个字不提；2026-09-28）**：
  ★ N73 的 `stalenessItem()` 量的是**墙钟天数**（阈值 5 天，依据是 timer `Mon..Fri 15:40` 的最长正常空档
  —— 周末 3 天）。副作用实测：**周日晚跑过一轮之后，整个交易日（周一 07:00→15:40）都没跑**，
  那一行**一个字都不说**（4.2 天 < 5 天），要等到周二才提。而这是**日更看板**：交易日一整天没跑，
  就意味着当天的数据链没人推。
  修法（不碰任何基线）：新增 `loop_ledger.staleTradingItem(dates, calLast, lastAt, now, days)` ——
  用**交易日历**（唯一真相源 `shared/trading_days.dates()`）数"自本轮之后**已经完整走完**的交易日"
  （一天算走完 = 检查时刻已过**该日 16:40** = 收盘 15:00 + timer 15:40 + 1h 余量），**默认阈值 0**
  （只要有一个完整交易日没跑就报）。`scripts/loop.js` 两面各自把日历传进 `attentionItems`。
  它**不替换** `stalenessItem()`：那条管"**长时间**没人看"（≥5 墙钟天，含长假），这条管"**该跑的那天没跑**"。
  ⚠ **三个坑全是探针实测踩出来的**（都写在函数注释里，别"简化"掉）：
  ① **日历的知识边界**（`calLast`）：日历只覆盖到它生成那天 ⇒ 晚于边界的天**一律不算缺**；不看边界会把
     "根本没跑过"的过去几天算成漏（**假警报**，实测数出 1）—— 这是 N12/N73"日历判不了的日子不算缺"
     在时间维度上的同一条，**拿不到边界就不判**；
  ② **按日期、不按时刻比**："本轮那天"必须用**日期**排掉，否则周五 15:40 跑过、周一 17:00 检查时，
     **周五自己**会被算成一个没跑的交易日（实测数出 2 而不是 1）；
  ③ `trading_days.dates()` 返回的是 **`YYYY-MM-DD`（带横线）**，只认 `^\d{8}$` 会把整个日历**静默过滤空**
     （探针第一版就是这样，判据永远不报）。
  常驻化：`test/test_loop_ledger_facts.js` §8（4 项，用**合成日历**测边界 —— 真日历要到那天才有）——
  ① 周五跑过：周六/周日/周一 10:00（那天没走完）**都不报**、周一 17:00（走完了）**报**，且句子里有
  「交易日」与「定时器 `Mon..Fri 15:40`」；② 对照：昨天跑过 ⇒ 今天 10:00 不报、今天 17:00 报；
  ③ **判不了就不判**（日历缺 / 空 / **拿不到边界** / `at` 坏 / 时钟坏 ⇒ 五种情形一条都不报）；
  ④ **真数据上不许假报**（真台账最后一轮在周日晚 + 真日历边界 `20260924` ⇒ 不报）。
  判据：`node test/test_loop_ledger_facts.js` ⇒ **60 项全通过**（55 → 59 → 60）；`npm run check` ⇒ exit 0。
  ⚠ **同轮纠正了"知识边界"取哪个数**（探针量真数据时发现）：我第一版取的是**日历最后一天**（`20260924`），
  但 `trading_days` 库自己给的口径是 **`gen`（生成本文件的时刻）** —— 例：09-25/26/27 是**周五+周末**，
  所以日历末日停在 09-24 而 `gen` 是 **09-27**；只取末日会把**已经判得了**的那几天当成"判不了"，
  让判据在该报的时候不报。现在抽成**唯一实现** `loop_ledger.calBoundary({dates, gen}) = max(日历末日, gen 那天)`，
  `scripts/loop.js` 只负责取日历（`tradingCal()`），并加了 6 组输入的单测（含"没有 gen"/"日历空但有 gen"/
  "两者都没有 ⇒ 空串"/ISO 带横线）+ 一条**真数据断言**（边界必须是 `20260927` 而不是 `20260924`）。
  ⚠ 同轮还量到一条**操作层面的限制**（已写进 roadmap）：真日历里**只有到 09-24 为止的交易日** ⇒
  "缺交易日"这条判据的**灵敏度完全取决于日历有多新**，而日历由收盘链生成 —— **链不动，它就判不了**
  （真数据上现在确实一条都不报）。所以兜底仍然是墙钟那条（5 天）+ `chain.step-lag`（当天就报了 5 步掉队）。
- **N99（按上一轮定下的计划拆 `test_loop_cli.js`：794/800 只剩 6 行；2026-09-28）**：
  这些小节原本住在 `test/test_loop_cli.js` 里，而那一套涨到 **794 行**、离 lint 对新文件的 800 硬上限
  只剩 **6 行** ⇒ 任何新的 CLI 判据都无处可放。lint 的指引是"热点文件只许拆分、不许加长"（本仓已按这条
  拆过三次套件、两次模块），于是照办：先用一次性脚本**机械分析每个小节的顶层定义与交叉依赖**
  （198 个声明 / 31 个小节），再按**同一类机制**切 —— 这一套管"命令面本身"（参数 / 退出码 / JSON 面 /
  视图同源 / `--quiet` / `--dry` 红线），新文件 `test/test_loop_ledger_facts.js` 管"**从盘上读到的事实**"
  （留证 / 坏字段 / 证据包 / 写失败 / 隔离 / 陈旧 / 根不一致 / 并发留证 / 部分聚合面）。
  ⚠ **只搬不移除**：逐字节照搬 + 只重编号节标题，原文件原位留"已搬走"注释；独立脚本校验
  **断言标题 原 79 条 → 丢失 0 / 新增 0** ✓（站点 79 → 24 + 56）。⚠ 机械分析漏了一处（§24/§27 用了
  §7 定义的 `snapTree`）⇒ 新文件补**同名同实现**并注明"那里测 `--dry` 不写文件、这里测读命令不写文件，
  判据不同、口径相同"；跑起来立刻 `ReferenceError` 暴露。
  登记面六处：`package.json`（`check`/`test:all`/`test:loop`）、`deploy/ci.sh`、`test_loop_safety.js` §N35
  （**八套** + 站点下限）、`test_loop_docs.js` 的 `SUITES`、`AGENTS.md` §0c（七套 → 八套）、本文件 §九。
  判据：`node test/test_loop_ledger_facts.js` ⇒ **55 项全通过**（新文件 641 行）；
  `node test/test_loop_cli.js` ⇒ **24 项全通过**（240 行）；`npm run check` ⇒ exit 0。
- **N98（"判不了"与"一致"共用一个 `null`：12 轮全没记 `dir` 的台账两面上都像"就是这份跑的"；2026-09-28）**：
  顺着 N94–N97 那条"**同一件事的另一面没人说**"的线继续核。`rootMismatch()`（★ N74）负责回答
  "我看的是不是这一份台账"，但它在**没发现不一致**时返回 `null` —— 于是 `null` 同时代表两件完全不同的事：
  ① 逐轮核过、都对得上；② **一轮都没记 `dir`，根本判不了**。实测（合成：12 轮**全无 `dir`**，
  模拟从别处搬来/手抄的台账）：`rootMismatch:null`、`needsHuman:false`、`attention:[]` ——
  与"就是这份数据根跑的"**长得一模一样**；而人看那面也一个字不提（`attentionItems()` 只在**发现不一致**时
  才顺带说"另有 N 轮没记 `dir`，判不了"）。这正是 §N74 当年要防的那件事（把备份/搬家副本当当前事实），
  只是这次它藏在**另一个方向**里。
  修法（不碰任何基线）：新增 `loop_ledger.rootDirFacts(rounds)` → 载荷多一格
  `rootDirs = {total, checked, unchecked, allUncheckable}`（**只报覆盖率，不判对错**；`rootMismatch` 语义不动，
  免得改掉既有断言钉住的行为）。聚合面在 `allUncheckable` 时按「**判不了**」如实说一句 ——
  ⚠ **不升级成 `needsHuman`**：老台账确实可能没有这个字段，报成"要人看"会变成**永久报警**（§N58 的窗口教训）。
  ⚠ **本套件只余 26 行（774/800）**，所以顺手把原 §4 的 `--list-actions` 视图一致性断言**就地合并**进 §5
  （腾出空间；`chk(` 站点 77 → 79）—— 这也演示了"棘轮逼着拆"的下一步：**再加就该真拆了**。
  常驻化：`test/test_loop_cli.js` §5（2 项）—— ① 12 轮全无 `dir` ⇒ `rootDirs.allUncheckable === true`、
  `unchecked === total`、人看面按「判不了」说一句、**`needsHuman` 仍为 false**；
  ② 对照（真台账 30 轮**都记了 `dir`**）⇒ `allUncheckable === false`、`checked === total`、人看面**不许**出现那句。
  判据：`node test/test_loop_cli.js` ⇒ **79 项全通过**（77 → 79）；`npm run check` ⇒ exit 0。
- **N97（`--once --json` 的顶层汇总**解释不了退出码**：台账写不成时退出码 1 而四个计数全 0；2026-09-28）**：
  顺着"cron 只读退出码、agent 只读 JSON"这条线核一遍 `--once` 的机器面。人看那面有
  `✗ N 轮的台账没写成：…`、**stderr** 也有，退出码也算 `ledgerBad` —— 可 `--json` 的顶层只有
  `rounds/blocked/unsafe/failed/hardDataFail/parkedRounds/conflicts`。实测（把 `loop_log.json` 做成
  **同名目录** ⇒ `saveLedger` 的 rename 必失败）：

  | 看哪 | 实测 |
  |---|---|
  | `--once --json` 退出码 | **1** |
  | 顶层四个计数 | **全 0** |
  | `rounds[0].ledger` | `{ok:false, error:"EPERM: … rename …"}`（明细一直在） |
  | 载荷里能说出"为什么非 0"的字段 | **没有** |

  ⇒ 只看 JSON 的 cron/agent 会把"跑失败了"与"跑成功了但**这一轮的历史根本没落盘**"混成一件
  （后者更糟：退出码非 0 而**证据只在内存里**）。⚠ `ledgerNotWritten` 与 `failed` **不是一回事**：
  `record()` 在**相位派生之前**就落盘 ⇒ 台账写失败**不改变** `phase`（实测同一轮 `phase=blocked`、`failed=0`）
  ⇒ 这条退出码路径在机器面上**没有解释**。
  修法（不碰任何基线）：顶层加 `ledgerNotWritten`（= 本轮"台账没写成"的**条数**，与 `blocked` 等并列）；
  人看那句**点名轮号**（旧句只有 `EPERM: … rename …` 那串散文 ⇒ 机器面要核轮号得先解析它）。
  常驻化：`test/test_loop_cli.js` §4（3 项）—— ① 台账写不成的轮 ⇒ `ledgerNotWritten:1` +
  `rounds[0].ledger.ok===false` + **退出码 1 三者一致**，且对照（空数据根）必须是 0；
  ② 人看面点名**轮号与条数**、两面条数一致；③ `--status --json` 的**同一个词**（窗口内轮号）在
  "那一轮只在内存里"时必须是空 —— 即"数据根上确实没有那一轮"。
  判据：`node test/test_loop_cli.js` ⇒ **77 项全通过**（74 → 77）；`node test/test_loop_cleanup.js` ⇒ **28 项全通过**；
  `npm run check` ⇒ exit 0。
- **N96（诊断的**输入**（观测段）一个字都没进机器面：整份 `--once --dry --json` 里读不到存档天数 / 缺口日期 / 产物步数 / 阈值；2026-09-28）**：
  接着 N95 往同一对视图上走。人看那一行写着
  「观测：存档 **19** 天（20260906 → 20260927，资金流缺口 **3** 天）· 产物 **13** 步 · 健康 未观测 · 交易日覆盖 **14/14**」，
  而把整份 `--once --dry --json` 当字符串搜一遍：`dates`/`trading`/`nonTrade`/`gaps`/`products`/`thresholds`
  **全部 0 命中**（`health` 与"未观测"只是碰巧撞上了别的字面量）。后果：只读机器面的 agent 知道**有哪些问题**
  （`issueDetail`），却**看不到诊断的输入** —— 既不能复核规则为什么命中，也不能把"我看的是什么数据"写进后续轮次的理由。
  证据包里那几行数据面事实只供人读，**没有任何机器消费者**。
  修法（不碰任何基线）：`loop_obs_facts.obsFacts()` —— `loop_observe.observe()` 的**投影**（每个数原样搬，
  不另写判定），`loop_core` 在轮记录里挂一格 `obs`。⚠ **它最终落在新模块 `src/core/loop_obs_facts.js`**：
  这段先是加在 `loop_diag.js` 里的，`npm run lint` **当场**判违例
  （`✗ src/core/loop_diag.js 从 378 行涨到 408 行（+ 30 > 容差 5）：热点文件只许拆分、不许加长`）——
  `loop_diag` 也在长度棘轮里（基线 378 + 容差 5），**"贴死棘轮就往别处放/拆出去"**是本仓的既有纪律
  （本轮已按同一条拆过第三次套件），于是照办。⚠ 两处**投射**是为了不让台账膨胀：`flow.days`（真数据根
  **19 条 ≈5.1KB**）只留有缺口的天；`products.items` 只留 `key/label/ageDays/lagDays/newest`
  （`products` 是步骤表里的静态文件名、`missing` 上面已有整段 —— 逐条全发实测 **2676B**，裁剪后 **1277B**）。
  **投影实测 944B**（真数据根）/ **1934B**（空根），全量分别是 7458B / 687B ⇒ 每轮记录只多约 1.9KB。
  ⚠ `loop_core.js` **顶格 449/450**（lint 基线 445 + 容差 5）⇒ 这一挂**写成原地追加**（不新增行），
  投影本体放在**不设行数上限**的 `loop_diag.js` 里 —— 这正是"贴死棘轮就往别处放"的既有做法。
  常驻化：`test/test_loop_cleanup.js` §7（4 项）—— ① `--dry --json` 有 `obs`，且**人看那一行的四个数逐一对得上**
  （存档天数 / 首末日期 / 缺口天数 / 产物步数；两面各报一个数 = 迟早漂）；② 形态齐全且自洽
  （`gapDates` 与 `daysWithGaps` 同长、后者只装有缺口的天、`items` 里没有 `products`/`missing` 冗余键）；
  ③ **对照：`obs` 是从真磁盘观测的、不是常量模板**（换真数据根 ⇒ 天数与首末日期跟着变，且末日那天在
  `history/` 里真有文件）；④ **真跑一轮写进台账**的那一格也带 `obs`（空数据根上有 blocker ⇒ 退出码 4 属正常，
  这里只看写下来的记录）。
  判据：`node test/test_loop_cleanup.js` ⇒ **28 项全通过**（21 → 25）；`node test/test_loop_docs.js` ⇒ **8 项全通过**
  （轮字段契约补 `obs` 后 §6 仍零遗漏）；`npm run check` ⇒ exit 0。
- **N93（把 N90/N91 的手工核对**变成常驻判据**：16 个单一事实逐条过载荷 ↔ 聚合；2026-09-28）**：
  N90（证据包缺失）与 N91（损坏 / 形状不对 / 无留证回滚）都是"**同一个事实在载荷里有、聚合面没收**"，
  可两次都是**手工铺开**的 —— 修完就没有任何东西再看着这一类。这一轮把它机器化：
  先写一份**临时探针**逐条**单独**造最小台账 → 读 `--status --json` → 看三件事（该事实在载荷里真的非空了吗 /
  聚合面成条了吗 / 干净台账上有没有凭空多条），16 个事实**全部命中**（`stale`·`failed`（含 `unsafe`）·
  `ledgerNotWritten`·`briefNotWritten`·`briefs.missing`·`revertedNoEvidence`·回滚留证"文件已不在"与
  "当时就写失败"·`conflicts`·`corrupt`·形状不对·`rootMismatch`·`waits`·`repeats`·空台账），
  聚合口径挤出 **15 种**不同句子 ⇒ **今天没有缺口**（负结果，记下来免得重跑）。
  ⚠ **探针没留在仓库**：`scripts/acceptance.js` 把 `tools/dev` 钉在 **≤15** 个文件（P1 结构不变量），
  加了探针 ⇒ `npm run check` 当场红（`acceptance` 第 16 项报「16 个」）⇒ 按"同一判据不做两份实现"，
  探针用完即弃、结论**只**以常驻判据的形式留下。
  常驻化：`test/test_loop_cleanup.js` §4（4 项）—— ① 16 个事实逐个命中**且每个夹具的 `attention` 非空**；
  ② **反向对照**：12 轮干净台账 ⇒ 聚合面零条、`needsHuman:false`、证据包 0 缺失；③ **口径种数 ≥12**
  （防"每个事实都命中同一句万能话"把覆盖率刷绿）；④ **真台账**上两处一致：载荷侧每个非空计数/数组字段
  （`badRounds`/`conflicts`/`briefs.missing(recorded)`/`ledgerNotWritten`/`briefNotWritten`/`waits`/回滚留证不可用/
  `rootMismatch`/损坏）都必须有聚合条 —— 实测真台账（30 轮）**9 项全对**。
  ⚠ **一处口径差是有意的、不进那张表**：`revertedNoEvidence` 是**全台账**计数，而聚合条走 **10 轮窗口**（§N58）
  ⇒ 它**允许**"数 > 0 而窗口内为 0"（本仓真台账那一轮正是第 3 轮、窗口外）。探针一开始把这个口径差
  当成缺口报出来，是**判据写错**而不是代码错 —— 已写成显式例外并注明理由。
  ⚠ 探针自己踩的两个坑（都是"夹具没造出那个事实"）：`repeats` 的夹具只造了 4 轮（`repeats()` 要 ≥3 轮**连续**、
  且 id 得进**最近 8 轮**的 id 集）；`unsafe` 那条断言写的正则没考虑聚合句里是 `` `failed`/`unsafe` ``（带反引号）。
  判据：`node test/test_loop_cleanup.js` ⇒ **21 项全通过**（11 → 15）；`npm run check` ⇒ exit 0。
- **N92（`test_loop_cli.js` 自己涨到 **834 行**、越过 lint 对新文件的 800 硬上限 ⇒ 门直接红；2026-09-27）**：
  这不是新缺陷，是**上一轮的账没结**：N61 开那一套时它零站点基线、上限 800，之后 N69/N70/N79/N88 一路加进来，
  涨到 **834 行**（`npm run lint` 的 ②「文件长度棘轮」当场报
  「`test/test_loop_cli.js` 是新文件但已 834 行（上限 800）：请拆分后再进来」⇒ lint exit 1，
  `npm run check` 后续两条验收项跟着报"无法判定"）。
  **出路不是改基线**（抬上限要人点头，按红线不做；`--update-baseline` 也正是 R4 拦的那类动作），
  而是按"同一类机制就拆出去"的纪律**第三次拆分**：新开 `test/test_loop_cleanup.js`，
  把 `cleanup.js`（全仓**唯一会真删文件**的入口）的对外契约整块搬过去 ——
  §13 孤儿拒判（N69，4 项）· §14 删档参数校验（N70，2 项）· §28 `dist-zips` 只留最新（N88，2 项）。
  **只搬不移除**：CLI 套件 **82 → 74 项**（834 → 752 行）、新套件 **11 项**（143 行），两套合计 **85 项**
  （比原 82 多 3 条，见下）。
  三条新增判据（针对"清理器这类判据**只许在重定向过的目录里删东西**"这个此前没人守的洞）：
  ① 真 `data/loop_briefs/` 与真 `dist/` 的**文件名集合跑完逐字未变**（快照在**任何子进程之前**拍 ——
     在末尾才拍前后两张等于自己和自己比，那种守卫**必然绿**，等于没有）；
  ② 对照：临时靶子**确实被删过**（拒判那组一份没少、正常那组只剩 3 份）⇒ ①不是"什么都没跑"也能绿；
  ③ 第 2 组那两次默认跑**无法重定向**（`backups/` 那档写死 `ROOT`）⇒ 用"真 `backups/` 文件名集合逐字未变"
     钉住"没写 `--apply`"。实测：`loop_briefs` **30 项** / `dist` **3 项** / `backups` **7 项**，三者逐字未变。
  登记面（四处，与 N61 同一套）：`package.json`（`check` / `test:all` / `test:loop`）、`deploy/ci.sh`、
  `test_loop_safety.js` §N35 的套件清单（**原地**从五套改成七套 —— 顺带把一直漏登记的 `test_loop_docs.js`
  也补上，并对新套件加站点下限 11）、`test_loop_docs.js` 的 `SUITES`（判据 ② 找守卫编号的闭合面）。
  判据：`node test/test_loop_cleanup.js` ⇒ **21 项全通过**（N92 搬来三节 + 新增 3 条；N93 再加 4 条）；`node test/test_loop_cli.js` ⇒ **79 项全通过**；
  `node test/test_loop_safety.js` ⇒ **74 项全通过**（N35 那条原地扩到七套）；`npm run check` ⇒ exit 0。
- **N91（系统性核一遍"载荷里有的事实 ↔ 聚合面有没有对应的条"：抓到三类；2026-09-27）**：
  §N90 抓到"证据包缺失没进聚合"，顺手把这条线**铺开**（探针：逐条构造再问一遍）：
  5 类事实里 **2 类已覆盖**（回滚留证失败 §N67、证据包缺失 §N90）、**3 类有缺口**：
  ① **损坏**的台账被聚合成「台账里**一轮都没有**（循环从没跑过，或者数据根指错了）」—— **归错因**：
     真相是"这份台账读不出来、已按空台账读"，人该去看原件 / `.corrupt-*` 留证，而不是去重跑或改 `--dir`；
  ② **形状不对**（`badRounds`）**一条聚合条都没有** —— 台账文件本身坏了几轮（现在按最小骨架读，那几轮细节不可信）
     却不会让 `needsHuman` 变真；
  ③ **回滚了但没留证**（`revertedNoEvidence`）也没进聚合 —— 那些轮次的改动**取不回**，与 §N67 的"留证不可用"同类，
     却只有人看那一页在说。
  修法（不碰任何基线）：`attentionItems(led, {…, ledgerTrouble})` —— 空台账那支在 `corrupt` 非空时**换口径**
  （「台账**损坏**（…）⇒ 本轮按空台账读，**这不代表循环没跑过**（别据此重跑或改数据根）——去看原件 / `.corrupt-*` 留证」）；
  非空时补两条（形状不对：说清"那几轮的细节**不可信**" + 有没有副本；无留证回滚：说清"改动**取不回**"）。
  ⚠ **无留证回滚只数最近 10 轮**：老台账里 §N43 之前的轮次**天然**没有留证记录，全算进来会让这一行**永远在报警**
  （§N58 的窗口教训）—— 实测本仓真台账里那一轮是**第 3 轮**（窗口外）⇒ 新条**不出现**、`attention` 仍是原来那 2 条 ✓。
  判据（`test/test_loop_cli.js` §31，4 项）：损坏 ⇒ 说「损坏 + 不代表循环没跑过」且**不许**说「从没跑过」；
  形状不对 ⇒ 成条（"不可信"）且与 `badRounds` 同数；**窗口内外**各一（内成条、外不许成条）；干净台账 ⇒ 三类条一条都没有。
  ⚠ 这一改**当场把 §N71 的端到端判据判红**（它断言损坏台账的聚合文案是旧的「一轮都没有」）⇒ 已按新契约更新
  —— **改契约必须同步改那些钉着旧文案的断言**，否则门会红（红得对：它钉的正是被我有意换掉的那句话）。
  ⚠ 探针自己又踩了一次老坑：夹具里写 `dir:"X"` ⇒ `rootMismatch` 那条插进来把要测的事实盖住了（第 2 次），
  改成"夹具的 `dir` 与临时根一致"才测准。
  判据：`node test/test_loop_cli.js` ⇒ **79 项全通过**（N92 把 §13/§14/§28 共 8 条搬去 `test_loop_cleanup.js`，
  该套件从 82 降到 74；两套合计 84 项 —— **只搬不移除**）。
- **N90（证据包缺失**没进聚合面**：`needsHuman` 仍是 false（N65 只修了载荷与明细行）；2026-09-27）**：
  顺着"证据包 ↔ 轮次记录对不对得上"核对（先查证：真台账末轮与临时根真跑一轮**都对得上** ——
  表头轮号一致、记录的每个 issue id 都在包里 ✓，**没有缺陷**），却在**负向**那一格发现真问题：
  把某轮的 `brief` 指到一个**不存在的文件**后，`--status --json` 给出
  `briefs.missing` 有它、`attention: []`、**`needsHuman: false`** —— 也就是 §N65 当初只把这条事实放进了
  **载荷与明细行**，**没有进聚合面**；只读 `needsHuman` 的 agent 会把"那些轮**唯一且不可重生成**的证据没了"
  读成"没人需要看"（`needsHuman` 正是给机器读的那一个数）。
  修法（不碰任何基线）：`attentionItems(led, {…, briefsMissing})` 成条
  「N 轮**证据包已不在**（第 … 轮）⇒ 那是那些轮唯一、不可重生成的诊断证据，核对数据根是否搬过家 / 被显式清理过」；
  两面都在**聚合之前**先算 `briefFacts()`（唯一实现，N65 那套），随 `now`/`rollback` 一样由调用方给。
  ⚠ **聚合只收"台账里记了路径"（`recorded`）而文件不在的那些** —— 老轮次**根本没有** `brief` 字段，
  按命名约定猜出来的"缺"是**老轮次**（§N84 的读法）；把它也算成"证据丢了"会让所有老台账永久报警
  （N58 的窗口教训）。这一条是我自己第一版没想清、被 **§N73/§N74 两条既有判据当场判红**才补上的
  （它们用的是不带 `brief` 字段的夹具 ⇒ `needsHuman` 被误抬成 true）。
  判据（`test/test_loop_cli.js` §30，2 项）：记了路径却不在 ⇒ `needsHuman:true` + `attention` 成条 + 人看点名到轮；
  **对照**：同一份台账、证据包在 ⇒ 不许出现这条、`needsHuman:false`。
  判据：`node test/test_loop_cli.js` ⇒ **78 项全通过**。
  ⚠ **本轮 `npm run check` 第一次是红的，但红的是另一件事**：`ws-size` claim 报
  「AGENTS.md 写 792，实测 **805**（超出容差 ±12）」—— 这十几轮加的测试套件/文档分片把工作树顶出了带宽，
  **claim 干了它该干的事**。按文档自己的维护规则把 AGENTS.md 那组数刷成实测
  （`node scripts/ws_size.js` ⇒ **805 个文件 / 161 MB**，带宽与体积都没动）。
- **N89（健康面的**等级词表**没人对齐：看板新加一档，环路会静默漏过；2026-09-27）**：
  `/api/health` 是观测面的**唯一实现**（§三），环路只**消费**它的结论。但"看板能报哪几档 level"
  与"环路接得住哪几档"是**两个模块各自的字符串** —— 看板哪天加一档（比如给数据中断单列 `critical`），
  环路这边没有规则匹配它，于是：**健康面已被观测到**（不是 `health.unobserved`）、**却一条问题都不报**
  ⇒ 诊断看起来是干净的。这正是"跨模块词表漂移"的静默形态（同 §N32 的 `DSH_HEALTH_*` 点名守卫）。
  先查证两件容易出事的地方（都**没有问题**，记下来免得别人再查一遍）：
  ① 门禁探针**崩掉**（lint 非 0 但没有可解析的违例）⇒ `gate.red` 的判据是 `gates.ok === false`（**看退出码**，
     不是看违例条数）⇒ 照样是 **blocker**；`repo.clean` 又要求 `gates.ok` 为真 ⇒ **不会把崩掉的门禁读成绿的**。
  ② 词表实测就是 `["error","ok","warn"]`（`snapshot_health` 的 `push(...)` 与聚合比较两处），
     而 `health.error`(blocker)/`health.warn`(warn)/`health.unobserved`(info) 正好覆盖非 `ok` 两档 ✓。
  修法（不碰任何基线）：把这条**对齐**变成机器判据 —— `test_loop_cli.js` §29 **从看板源码里取词表**
  （`push("x", …)` / `x.level === "x"` / `level = "x"` 三处正则，不另抄一份），再**行为式**地喂给
  `loop_diag.diagnose()`：每一档都必须给出对应结论（`error` ⇒ 含 `health.error` 且级别为 **blocker**、
  `warn` ⇒ `health.warn`、`ok` ⇒ 一条健康问题都不报），另钉 `health.error` 必须带 `freshRequired`（A3）。
  判据：`node test/test_loop_cli.js` ⇒ **76 项全通过**（74 → 76）。
- **N88（`dist-zips` 档**从来没有守卫**，而且它的 `.sha256` 判据是**前缀**匹配；2026-09-27）**：
  这一档会去删 `<仓库>/dist` 里的旧部署包 —— 而它**用 `ROOT` 而不是数据根** ⇒ 想写判据就得动**真** `dist/`
  （实测那儿躺着 11.8MB 的发布包）⇒ 这就是它长期没有守卫的原因（也是"**判据写不出来 = 等于没判据**"的又一例）。
  顺带查出真缺陷：`.sha256` 的配对判据是 `basename(f).indexOf(keep) < 0` —— **前缀**匹配。
  实测真 `dist/` 的名字正是这组：`dashboard-deploy.zip` 是 `dashboard-deploy-slim.zip` 的**前缀**
  ⇒ 一旦 `-slim` 那次发布带了 `.sha256`，**它的 sidecar 永远清不掉**（而它的 zip 早被删了）。
  修法（不碰任何基线）：① 目录可重定向 —— `process.env.DSH_DIST_DIR || path.join(ROOT, "dist")`（测试与
  "清外部产物"都用得上，用法注释同步写明）；② 配对改成**精确同名**（`basename(f) === keepZip + ".sha256"`）。
  判据（`test/test_loop_cleanup.js` §3，2 项，**全部在 `DSH_DIST_DIR` 指向的临时目录里做**）：计划只动非最新的那对
  （`-slim.zip` **与它自己的** `.sha256`），最新那份与它的 sidecar 一个字都不许提，`--apply` 后只剩最新那一对；
  **边界**：两个 zip 的 mtime 完全相同时也要**留下恰好一个**（"绝不许把部署包清空"这条不变量）。
  判据：`node test/test_loop_cleanup.js` ⇒ **21 项全通过**（N92 从 CLI 套件搬来 §13/§14/§28 三节 + 新增 3 条；N93 又加 4 条）；
  真 `dist/` 不受影响（默认仍指 `<仓库>/dist`，且本次没跑 `--apply`）。
- **N87（读命令"只读"的全矩阵扫尾：7 命令 × 8 状态 = 56 组合，全部干净；2026-09-27）**：
  §N81 只测了 **2 种输入 × 2 个命令**（损坏 / 形状不对 × `--status` / `--dry`）。这一轮把矩阵铺开扫一遍：
  命令 = `--help` · `--list-actions`(±`--json`) · `--status`(±`--json`) · `--once --dry`(±`--json`)；
  状态 = 空目录 / 正常台账 / 损坏 / 形状不对 / 并发留证在场 / 证据包+回滚留证在场 / 数据根**是个文件** / 目录不存在。
  判据：**跑完数据根的快照逐字未变**。实测 **56/56 全部干净** ⇒ ① §N81 的只读化在更宽的矩阵上成立；
  ② **没有别的读命令会写文件**（这条线可以收了）。判据留在 `test/test_loop_cli.js` §27（只钉 §24 没覆盖的
  9 个组合：3 个轻命令 × 3 个状态 —— 全矩阵 56 个跑一遍要约 8s，**为省门禁时间只钉增量**，全矩阵的量法写在这里）。
  判据：`node test/test_loop_cli.js` ⇒ **72 项全通过**。
- **N86（载荷内的 `note` 只提了 10/29 个键：只读 JSON 的 agent 靠猜窗口口径；2026-09-27）**：
  实测（临时根）：`note` 里点名了 **10** 个键，而顶层有 **29** 个 —— 19 个（含后来加的全部窗口敏感键：
  `parkedRounds`/`unreadableConflicts`/`parkedNumbers`/`collisionNumbers`/`ledgerError`/`fieldFrom`/`briefNotWritten`…）
  **一句口径都没有**。`note` 是**载荷内**唯一的说明，只读 JSON 的下游（agent/脚本）不翻文档就得靠猜：
  "`parkedRounds` 是最近 10 轮的还是全台账的？"猜错就是真读数错。
  修法（不碰任何基线）：把 `note` 改写成**口径索引** —— 按"台账头 / 本次读盘 / 数据根里全部并发留证 / 全台账逐轮核对 /
  **最近 10 轮** / 只看台账"六类，把**每一个键**都点过名（29 个全提，654 字符），并指路 §七 的键契约。
  判据（`test/test_loop_cli.js` §26，2 项）：29 个键**一个不漏**被 `note` 点名 + 窗口口径真的写清（"最近 10 轮"/"只看台账"都在）；
  **自测**：拿一份只提一两个键的合成 note ⇒ 必须判出 ≥25 个键没被点名（规则有牙齿）。
  判据：`node test/test_loop_cli.js` ⇒ **71 项全通过**。
- **N84（"字段自第几轮起才有"只有一个特例：`detailFrom` 只管 `issueDetail`；2026-09-27）**：
  台账会随代码演进长出新字段，实测：真台账**第 30 轮**（§N66 之前写的）**没有 `briefWrite`**，
  而同一份代码在临时根上真跑一轮就有（30 个字段）。读的人（尤其 agent）看到"字段没了"分不清
  **老轮次**（正常历史）与**写失败**（要人看）—— 这正是本仓反复防的"缺字段被读成 false"。
  台账头里本来只有 `detailFrom`（= 第一个带 `issueDetail` 的轮号），**是为一个字段特设的**，管不到别的。
  修法（不碰任何基线）：`saveLedger` 多写一个 **`fieldFrom`**：每个字段名 → **第一次出现它的轮号**
  （取**最小**轮号 ⇒ 对乱序免疫；坏 `n` 忽略）；**不写死任何日期** —— 谁加字段、谁自然出现在这里，台账自己会说话。
  `detailFrom` 保留（历史特例，等价于 `fieldFrom.issueDetail`）：`loadLedger` 原样透出，`--status --json` 加键 `fieldFrom`
  （同时补进 §七 的键契约块与 §N61 的必需键清单 —— 两处守卫都在，少写一处就红）。
  ⚠ **老台账**（表头没有这个键，如实测的本仓 `data/loop_log.json`：`fieldFrom=undefined`、mtime 早于本次改动）
  ⇒ `fieldFrom: null`，读法同 `detailFrom`：**缺字段就按「老轮次」处理**。
  判据（`test/test_loop_cli.js` §25，2 项）：单元（乱序输入 ⇒ `briefWrite` 自第 2 轮起、`n`/`phase` 自第 1 轮起、
  `detailFrom` 仍为 null）；端到端（新代码写的台账 `fieldFrom` ≥25 个字段且含 `briefWrite`；
  **老台账 ⇒ null**，别把它读成"没有字段"）。
  判据：`node test/test_loop_cli.js` ⇒ **69 项全通过**。
- **N83（`rounds[]` 每轮的字段**只在散文里零散提到**：没有一处能一眼看全，也没有门核；2026-09-27）**：
  读 `--status --json` 的 agent 要拿 `rounds[]` 里的字段做判断，可**没有任何地方**列出"一轮记录到底有哪些字段"——
  只有散落在 §七 各处的 `n` / `phase` / `issueDetail` … 实测两份记录：
  - 真台账**第 30 轮**（N66 之前写的）：**29** 个字段，**没有 `briefWrite`**；
  - 同一份代码在临时根上**真跑一轮**：**30** 个字段（多了 `briefWrite`）。
  ⇒ 两件事同时存在：① 字段清单没有契约、加了字段没人更新文档（N82 刚在同一条线上抓过 17 个键）；
  ② **老轮次缺新字段**这件事只有一个诚实读法（"缺 = 老轮次"，不是"写失败了"），而 `detailFrom` 那个机制
  只覆盖了 `issueDetail`。
  修法（不碰任何基线）：§七 新增「**一轮记录的字段 = 契约**」块（30 个必在 + `botched?` 按情形可选），
  并写明两条读法（`briefWrite` 自 §N66 起、比它早的轮次没有 ⇒ 缺字段 = 老轮次；`botched` 只在回滚轮次出现）。
  守卫 `test_loop_docs.js` §6（2 项）：真跑一轮的**每一个字段**都必须在契约里（**加了字段不更新文档 = 违例**，
  契约与记录两侧都要 ≥25 个 ⇒ 不许空转）；契约里不带 `?` 的字段必须都在，且**没回滚的那轮不许出现 `botched`**
  （"按情形可选"不许被当成"随时可以没有"）。
  判据：`node test/test_loop_docs.js` ⇒ **8 项全通过**（契约 31 个含 1 个可选 / 真跑记录 30 个，零遗漏）。
- **N82（`--status --json` 的"机器面契约"漏了 17 个键：文档 12 vs 实际 29；2026-09-27）**：
  §N60 当年把键清单写进这份文档（**12 个**），此后 §N63（留证事实）· §N66（`briefWrite`/`briefNotWritten`）·
  §N71（`quarantineError`）· §N72（`shapeEvidenceFresh/Error`）· §N74（`rootMismatch`）· §N77（`parkedRounds`/
  `unreadableConflicts`）· §N79（`parkedNumbers`/`collisionNumbers`）陆续加了键 —— 实测**实际输出 29 个键**，
  而文档那份清单**从没有门核过**（`test_loop_cli.js` 只钉"必需键一个不少"这一侧，**没有**钉文档那一侧）。
  后果正是本仓反复防的那一类：指针/脚本照着旧清单读，**静默读不到**新字段（而且不会报错）。
  修法（不碰任何基线）：§七 新增一块**「`--status --json` 的键 = 机器面契约」**（列全 29 个），
  并加一条守卫 `test_loop_docs.js` §5：从文档里解析那块清单，与**真实 CLI 输出**的键**逐集合比对**
  （少一个、多一个都违例；两侧都必须 ≥20 个，守卫不许空转），另有解析器自测。
  §N60 那处历史清单加了指针（"当时是这 12 个；当前契约见 §七"）—— **历史日志不重写**，但也不许再被当成现状。
  判据：`node test/test_loop_docs.js` ⇒ **6 项全通过**（文档 29 / 实际 29，零差异）。
- **N81（两个"读"命令会**改数据根**：`--dry` 明明写着"不写任何文件"，却会改名/另存；2026-09-27）**：
  文档与 `--help` 都写着 `npm run loop:dry` = "只看诊断与计划、**不写任何文件**"（`docs/deploy.md` 的首发 systemd unit
  就是它，运维上手第一条命令也是它）；`--status` 更只是"看台账"。但 A13 的隔离（改名 `.corrupt-<ts>`）与 §N31 的另存
  （写 `.shapes-bad`）都发生在 **`loadLedger`** 里 ⇒ 实测（临时目录，探针）：

  | 输入 | `--status` | `--once --dry` | 真跑 |
  |---|---|---|---|
  | **损坏**的台账 | **改名了**（写操作） | **改名了** | 改名 + 建 brief（预期） |
  | **形状不对**的台账 | **写了 `.shapes-bad`** | **写了 `.shapes-bad`** | 同上（预期） |

  ⚠ §N62 的守卫只测了**空根**（那上面确实什么都不写）⇒ 这条承诺在**恰恰最需要它的两种输入**（坏台账）上是假的。
  修法（不碰任何基线）：`loadLedger(dir, {readOnly})` —— `--status` 与 `--dry` 传 `readOnly: true`，
  **一个文件都不许动**；真跑（`runRound`，`deps.readOnly = !!o.dryRun` 之外恒 false）**照旧留证** ⇒ A13/N31 的证据链不变
  （`test_loop_safety.js` §A13 走的是不带 readOnly 的 `loadLedger` ✓ 未受影响）。只读时**照旧如实报**：
  `quarantinePending`（真跑会改成哪个名字）与 `shapeEvidencePending`（真跑会另存哪份）；
  人看两面分别写「**只读命令没动文件**（真跑会把它改名为 X 留证…）」与「**只读命令没另存**（真跑会另存 X，那份才是这一份台账的原件）」。
  ⚠ **顺带把"副本是不是这一份"的判据从"谁写的"换成**内容比对**（`副本内容 === 当前台账文本`）：只读命令不写文件，
  但仍要能回答"磁盘上那份到底是不是这一份" ⇒ 只读时这也判得出来（相同 ⇒ 就是这一份；不同 ⇒ 早先那份；
  没有 ⇒ 只读不会去写、真跑会另存）。人看措辞同步改成「**与当前台账逐字节相同** ⇒ 就是这一份」。
  ⚠ **三处既有判据因此改了测法**（都是本文件里的 §8/§15/§16）：`--status` 不再自己写副本 ⇒
  它们改成"**预置**一份副本 / 走**真跑**写出来"再读（判据强度不变，反而更贴真实用法）。
  判据（`test/test_loop_cli.js` §24，4 项）：损坏台账上 `--status` 与 `--dry` 之后数据根**逐字未变**
  （目录里不许出现 `.corrupt-*`）且两面都说"只读命令没动文件 + 真跑会改名"；形状不对的台账上两者都**不许**写 `.shapes-bad`
  但 `badRounds` 照报；**对照**：真跑照旧留证（损坏 ⇒ 出现 `.corrupt-*`；形状不对 ⇒ 出现 `.shapes-bad`）
  —— 只读化**不许**把 A13/N31 的证据链一起关掉。
  判据：`node test/test_loop_cli.js` ⇒ **67 项全通过**。
- **N80（并发留证的**路径**不在记录里：机器面只能靠解析 error 的散文去找自己那份；2026-09-27）**：
  探针两问：① **侧文件写不成**时 `saveLedger` 说什么？② 真跑一轮 `runRound` 后，**本轮记录**里有没有侧文件路径？
  ① 实测（注入 fs，`writeFileSync` 抛 ENOSPC）：`ok:false` · `conflict:null` · `alien:[2]` ·
  `error` = 「…**没有覆盖它**，本轮记录另存也失败了（ENOSPC: no space left on device）」⇒ **它本身是诚实的**
  （"没覆盖 + 另存失败"两句都在），但**这一分支此前没有任何守卫**在钉（"简化"掉那半句不会有任何门报警）。
  ② 实测（临时数据根 + 内存里给一份**过期**视图 ⇒ 必然并发）：盘上确实写出了
  `loop_log.json.conflict-<ts>`，而 `result.ledger` 的键只有 `ok,error,rounds,firstRound`
  —— **路径只在 error 的散文里**，机器面（agent/脚本）要找到"我自己那份记录"得**字符串解析**（正是本仓反复吃过的亏：
  散文不是接口）。
  修法（不碰任何基线）：`loop_core.record()` 把 `conflict`（侧文件路径）与 `alien`（对方轮次）一并放进本轮记录
  （**原地改写那一行**，不增行数 —— `loop_core.js` 顶格 450/450；改完仍 449）。
  判据（`test/test_loop_cli.js` §23，3 项）：写不成 ⇒ `conflict:null` + error 含「没有覆盖/另存也失败了/原因」；
  写成功 ⇒ `conflict` 是**真实存在**的文件且内容是**我们那轮**（§N71/§N72 同一条纪律：声称留了证就要能指到文件）；
  **端到端**（真 `runRound`，`focus=data` + `skip=data.chain-step` ⇒ 不执行动作、不碰真仓库）⇒
  记录的键恰为 `ok,error,rounds,firstRound,conflict,alien` 且 `conflict` 指向真实存在的侧文件。
  判据：`node test/test_loop_cli.js` ⇒ **63 项全通过**。
- **N79（只说"缺 N 轮"，不说"**能不能安全追加**"：撞号信息缺失；2026-09-27）**：
  §N77/§N78 之后，三处都会报"并发留证里停着 M 轮 ⇒ 台账不完整"，但**没有一处说得出并回是否安全**。
  探针实测（台账 1..3；侧文件 A=[1,2]、B=[4]）：修前只有"共 3 轮"三个字 —— 而 N75 量过**并发实例算出的轮号都是 n=1**，
  也就是说**直接追加会造出重复轮号**（§N50 的毒：台账里分不清哪条是哪一轮，`cleanup` 的孤儿判定也跟着糊）。
  运维/agent 拿到的信息**不足以决定怎么做**，只能猜。
  修法（不碰任何基线）：`conflictFacts(dir, rounds)` 增加 `numbers`（停着的轮号，去重升序）与
  `collisions`（与台账**撞号**的那些）；人看写明「轮号 1、2、4 —— ⚠ 其中 **2 个与台账撞号**（1、2）⇒
  并回前**必须先重新编号**，直接追加会造出重复轮号（见 §N50）」，不撞号的那种则明说「**可安全追加**」；
  `attention` 条目同步带撞号个数；`--status --json` 增 `parkedNumbers` / `collisionNumbers`（进必需键清单）。
  另给人看那面补了**并回要点**（先备份数据根 —— `loop_log.json` 是运行期状态文件、不在版本控制里；
  撞号的先重新编号；**别把 `data/` 当代码提**；改完再跑一次 `--status` 复核在册轮数）。
  判据（`test/test_loop_cli.js` §22，3 项）：轮号 `[1,2,4]` + 撞号 `[1,2]` 三处一致且含并回要点；
  **对照**：侧文件轮号 4、5（不撞）⇒ 人看说"不撞号、可安全追加"、`collisionNumbers` 为空（别把安全的说成危险）；
  **负向**：没有侧文件 ⇒ 两个数组空、`parkedRounds:0`。
  判据：`node test/test_loop_cli.js` ⇒ **60 项全通过**。
- **N78（`--once` 跑完不说"这份台账不完整"：缺轮只在 `--status` 那一面看得出；2026-09-27）**：
  §N77 让 `--status` 说清了"并发留证里停着几轮 ⇒ 台账不完整"，但**第一条被跑的命令不是 `--status`**：
  运维/agent 上手机先跑的是 `node scripts/loop.js --once --dry`（`docs/deploy.md` 的首发 systemd unit 也是 `--dry`），
  而它的汇总与 `--json` 对"台账缺轮"**一个字都没有**。探针实测（临时根，1 份侧文件含 2 轮）：
  修前汇总只报本轮那几行、`--dry --json` 的顶层只有 `rounds/blocked/unsafe/failed/hardDataFail`。
  修法（不碰任何基线，`scripts/loop.js` 本就无长度棘轮）：跑完一轮后用**同一份** `conflictFacts()` 取事实 ——
  人看汇总加一行「⚠ 另有 N 份**并发留证**里停着 M 轮（这份台账**不完整**、缺这 M 轮）⇒ `npm run loop:status` 看明细
  （其中 K 份读不出来）」；`--dry --json` / 真跑 `--json` 的顶层加 `parkedRounds` 与 `conflicts`。
  判据（`test/test_loop_cli.js` §21，2 项）：有侧文件（2 轮）⇒ 汇总含"停着 2 轮/不完整/指路"且 JSON `parkedRounds:2 conflicts:1`；
  **对照**：没有侧文件 ⇒ 这句一个字都不出现、两个键为 0（不吓人）。
  判据：`node test/test_loop_cli.js` ⇒ **57 项全通过**。
- **N77（并发留证只说"几份文件"，不说"台账因此缺了几轮"；2026-09-27）**：
  §N52 让冲突记录不丢（另存 `.conflict-<ts>`），§N76 让证据包也不互相覆盖 —— 但**读的人**拿到的仍是
  「有 N 份**并发留证**」这种**只有文件个数**的说法。探针实测（2 份侧文件：一份含 2 轮、一份是坏 JSON）：
  人看与 `attention` 都只说"2 份"、`--status --json` 只有文件名清单 ⇒
  ① 读不出**台账因此缺了几轮**（"历史完不完整"这件事没有信号；N75 已量化：8 个并发进程里 7 轮的记录只在侧文件里）；
  ② 某份侧文件是**坏 JSON** 时也无人点名（它的轮数无从可知，但文件还在，删了就真没了）。
  修法（不碰任何基线）：`scanConflicts()` → `conflictFacts(dir)`，事实算一次、三处共用
  （人看明细行 / `attention` 条目 / `--status --json`）：
  **几份** · **里面停着几轮**（= 这份台账缺几轮 ⇒ 明说「**台账不完整**」） · **哪几份读不出来**（坏 JSON 点名）。
  JSON 保留 `conflicts`（文件名清单，**不改语义**）并追加 `parkedRounds` 与 `unreadableConflicts`（进必需键清单）；
  人看与 `attention` 都按"有轮次才谈得上缺"措辞（`{}` 这种空侧文件仍报"有 1 份"，但**不许**说不完整）。
  判据（`test/test_loop_cli.js` §20，3 项）：2 份（2 轮 + 1 坏）⇒ 三处都报"停着 2 轮 / 不完整 / 1 份读不出来"且点名坏文件；
  **对照**：侧文件里没有可读轮次（`{}`）⇒ 报"有 1 份"但**不许**说"不完整"；
  **负向**：没有侧文件 ⇒ 这句一个字都不出现（不吓人）。
  判据：`node test/test_loop_cli.js` ⇒ **55 项全通过**；`test_loop_report.js` §N52（同一行的端到端）行为不变。
- **N76（并发时**证据包互相覆盖**：8 轮只留 1 份、7 份侧记录全指向别人的那份；2026-09-27）**：
  先量了台账那一侧（探针，3 批 × 8 个**真进程**同时 `--once`，临时数据根）：**丢 0 轮** ——
  台账 1 轮 + `.conflict-<ts>` 侧文件 7 份 = **8/8 保住**、轮号无重复、退出码 `{1:7, 4:1}`（7 个冲突非 0、1 个 blocked）
  ⇒ §N52 的"不覆盖也不静默"**确实有效**（这条也回答了那个长期悬着的问题：现状不是"会丢数据"）。
  但顺着问**证据包**那一侧：8 个实例算出的轮号**都是 n=1** ⇒ 它们都写 `loop_briefs/round-1.md`（**同一路径**），
  实测跑完只剩 **1** 份 brief，而 7 份 `.conflict-` 侧记录里的 `brief` **全都指向那一份**（= **别人的**诊断语境）。
  即：台账有"不覆盖"纪律，**主证据没有** —— 而且侧记录还**声称**它拥有那份证据（一条假指向）。
  修法（不碰任何基线，与 §N52 对称）：`writeBrief()` 在目标**已存在**时改写
  `round-<n>.conflict-<ts>.md` 并把**这个路径**返回；`loop_core` 用它写进本轮的 `brief` 字段
  （于是每份侧记录指向**自己**那份）；`cleanup.js` 的证据包清单同步认这种名字（`BRIEF_RE`，报告与孤儿判定都用它）
  —— 否则它们会变成"判据看不见的字节"。本模块仍**零依赖**（§N30 的守卫；时间戳用 `Date` 拼，不引 `path`）。
  判据（`test/test_loop_cli.js` §19，3 项）：预置一份 `round-1.md` ⇒ 旧那份**逐字节不动** + 新的另存
  `round-1.conflict-<ts>.md` + 本轮 `brief` 指向**新那份**；**对照**：没有同名文件时照旧写 `round-1.md`（不许把正常路径也改名）；
  清理器清单认 2 个（`round-1.md` + 撞名那份）且孤儿判定仍按轮号。
  判据：`node test/test_loop_cli.js` ⇒ **52 项全通过**。
- **N74（"我看的是不是这一份台账"：陈旧/搬家副本一路静默通过；2026-09-27）**：
  每一轮记录里都写着当时的 `dir`（`loop_core` 写的），但**没有任何地方拿它跟当前数据根比**。探针实测（临时目录）：
  一份轮次记着 `D:\other\data` 的台账，在**当前**数据根上跑 `--status` ⇒ `needsHuman=false`、`attention=[]`、
  人看那面**一个字不提** —— 而空台账那条只说"循环从没跑过，或者**数据根指错了**"，对**有轮次**的陈旧副本毫无办法。
  运维/agent 由此会把一份**备份或搬过家**的台账当成当前事实（`backups/pre_p2_data/` 里就有老数据；
  `DSH_DATA_DIR` / `--dir` 也可能指错），而它看起来**完全正常**（有轮次、有时间、没有坏消息）——
  这是本仓第 N 次"看着像正常输出"的坑，但对 agent 尤其致命：它读的正是这份面。
  修法（不碰任何基线）：`loop_ledger.rootMismatch(rounds, dir)` —— 只比**记了 `dir` 的**轮次
  （老台账没这字段 ⇒ **不判**，如实报"另有 N 轮没记 `dir`，判不了"），路径按 `path.resolve` 归一后**忽略大小写**
  （Windows 盘符/大小写/分隔符不该算搬家）；`attentionItems(led, {rootMismatch, dir})` 成条，
  两个路径都摆出来 + 点明可能成因；`--status --json` 增键 `rootMismatch`（一致/判不了时为 `null`）。
  判据（`test/test_loop_cli.js` §18，3 项）：单元（`recorded`/`count`/`checked`/`unchecked` 各自对；
  全未核 ⇒ null；`d:/DSH/data` vs `D:\dsh\data` ⇒ null）+ 成条时两个路径与成因都在 +
  端到端（同根两面不报、异根两面都报且 `needsHuman:true`）。
  判据：`node test/test_loop_cli.js` ⇒ **49 项全通过**；真数据根（末轮 `dir` 与当前 `data` 一致）⇒ **不报**（无误报）。
- **N73（"还有没有人在看"没有信号：30 天没跑的台账，`needsHuman` 仍是 **false**；2026-09-27）**：
  同一类盲区的又一个方向。实测（临时数据根，最后一轮在 **30 天前**、无 failed/写失败/等待/重复）：
  `--status --json` ⇒ **`needsHuman:false`、`attention:[]`** —— 机器面说"没人需要看"，
  而人看那行只是**顺带**写着"最近一轮：… 30.0 天前"。对无人值守的运维/agent 来说这恰好是最该报警的一件事：
  **没有任何东西在看这个看板了**（`docs/deploy.md` §A 的 timer 是 `OnCalendar=Mon..Fri 15:40`，
  正常最长空档就是周末那 3 天）—— 只读 `needsHuman` 的 agent 会得出"一切正常"。
  修法（不碰任何基线）：`loop_ledger.stalenessItem(rounds, now, staleDays)` + `attentionItems(led, {now})`；
  **时钟由调用方给**（与 `conflictCount`/`repeats`/`rollback` 同一处置），**缺省 = 不判、不出这条** ——
  这一点不是洁癖：本仓有固定 `at` 的夹具（如 §N47 的 `2026-09-27`），若这里偷偷读挂钟，
  那些夹具会随真实日期推移**莫名其妙多出一条报警**（§N72 刚见过的"时间炸弹"）。
  `--status` / `--status --json` 两面显式传 `now: Date.now()` ⇒ 真环境照常工作；
  阈值默认 **5 天**（3 天周末 + 2 天余量），可由 `opts.staleDays` 覆盖；`at` 读不出来 ⇒ **不判**（不许凭空编年龄）；
  条目里写明年龄、阈值与依据，读者可自己判断。
  判据（`test/test_loop_cli.js` §17，4 项）：30 天 ⇒ 成条且说清年龄/阈值/依据、1 小时 ⇒ 不报；
  阈值两侧（4.9 不算 / 5.1 算）+ `opts.staleDays` 覆盖 + 坏 `at` 不判；**不给时钟就不判**；
  端到端：老台账两面都报且 `needsHuman:true`，新台账两面都不报（`needsHuman:false`、`attention` 空）。
  判据：`node test/test_loop_cli.js` ⇒ **46 项全通过**。
- **N72（§N31 的"另存"两个盲点：失败时**一声不吭**、命中旧副本时**谎称是这一份**；2026-09-27）**：
  `loadLedger()` 的 `.shapes-bad` 另存是"**只存第一次**"（固定名，免得每轮堆一串同名副本）。探针（临时目录，三种形态）实测：
  ① **另存失败**（把 `loop_log.json.shapes-bad` 做成一个**目录** ⇒ `writeFileSync` 抛 EISDIR；只读卷/被占用同理）：
     旧实现只把 `shapeEvidence` 置 null ⇒ 人看那面的「原件另存 X」整段**消失**，读者以为原件已经留好；
     机器面 `shapeEvidence: null` 也分不清"没坏"与"想留没留下"（`badRounds` 只说坏了几轮）；
  ② **命中早先留下的那份**（同名副本已存在）⇒ 旧实现直接把它当成本次的留证，人看印「原件另存 X」，
     而实测 **X 的内容与当前 `loop_log.json` 不相等**（是**上一份**台账的快照）⇒ 替一份旧快照背书
     （运维 agent 照它去查"这一轮坏成什么样"，查到的是别的东西）。
  同一条纪律（先核实再声称，§N71 的直接续集），修法（不碰任何基线）：`loadLedger` 多返回
  `shapeEvidenceFresh`（本轮新存）· `shapeEvidenceStale`（用的是早先那份）· `shapeEvidenceError`（失败原因，此时 `shapeEvidence: null`）；
  人看那面按三种情形分别措辞（「（**本轮新存**）」/「⚠ 但那是**早先**留下的那份副本、**不是这一份**台账」/
  「⚠ **另存也没成功**（原因）⇒ 这一份的原件**没留下**，别再动它」）；`--status --json` 增两个键
  `shapeEvidenceFresh` / `shapeEvidenceError`（"早先那份"可由 `shapeEvidence 非空 && !fresh` 推出）。
  判据（`test/test_loop_cli.js` §16，3 项，全部真 spawn + 逐字节比对副本内容）：
  新存 ⇒ 人看印「本轮新存」+ 机器面 `fresh:true` + **副本内容 == 当前台账**；
  旧副本 ⇒ 人看必须说「**不是这一份**」+ `fresh:false` + **副本内容 ≠ 当前台账**；
  失败 ⇒ 人看说「另存也没成功」且**不许**出现「原件另存」+ 机器面 `shapeEvidence:null` + `shapeEvidenceError` 非空。
  ⚠ **守卫自己又踩了一次那个坑**：第一版在**同一个目录**上先跑人看、再跑 JSON ⇒ 人看那面已经把副本写出来了，
  JSON 那次就变成"命中早先那份"（`fresh:false`）⇒ 误报红。**"新存"类判据必须每个视图一个全新目录**
  （§N63/§N65/§N71 已经各踩过一次，这是第 4 次 —— 已写进守卫注释）。
  判据：`node test/test_loop_cli.js` ⇒ **42 项全通过**；`test_loop_report.js` §N31 的行为不变（仍是"把问题说出来 + exit 0"）。
- **N71（A13 的"已留证改名"**没核实过**：改名失败时它报的是一份**不存在的**留证；2026-09-27）**：
  `loadLedger()` 的损坏分支是 `try { renameSync(p, bad) } catch (e2) {}` 然后**无条件**返回 `quarantined: bad`。
  注入 fs（`renameSync` 抛 EPERM —— 只读卷 / 文件被占用 / 权限不足，都是真实故障）实测：
  `quarantined` 仍是一份**根本不存在**的路径、`error` 只说"台账损坏"，于是三处消费者都会照念假话 ——
  `loop_core` 的轮次日志（"已留证改名：X ⇒ 本轮从空台账开始"）、`--status`（"上一份台账损坏，已留证改名：X"）、
  `--status --json` 的 `quarantined`。真正的后果是：**原件还留在 `loop_log.json`**（下一轮再来一次、每次一个新时间戳），
  而读的人以为历史已经存好了 —— 这是 §N47/§N63 那条纪律（"说留了证却不看文件在不在 = 假话"）
  在**隔离路径**上的第三次重演，也是同一类盲区第 7 次。
  修法（不碰任何基线）：`renameSync` 之后**核实**（`existsSync(bad)`，注入 fs 没实现时按成功计）；
  成功才给 `quarantined`，失败则 `quarantined: null` + 新的 `quarantineError`，并把 `error` 写成
  「台账损坏（原因）且**留证失败**（原因）⇒ 原件仍在 `loop_log.json`，请人工处理」。三处消费者同步：
  `loop_core` 的日志分支（同一行内三元，不增行数 —— 该文件**顶格 450/450**）、`--status` 新增一条
  「上一份台账损坏且**留证失败**（…）：原件仍在 loop_log.json（没被搬走）⇒ 本轮从空台账开始，请人工处理」、
  `--status --json` 新增第 18 个键 `quarantineError`。
  判据（`test/test_loop_cli.js` §15，3 项）：注入 fs 让改名失败 ⇒ `quarantined === null` + `error` 含「留证失败/原件仍在」；
  **对照**：改名成功 ⇒ `quarantined` 指向真留下的那份、`quarantineError` 为 null；
  **端到端**（两个视图各一个全新损坏目录 —— 人看那面会真的把文件搬走，这个坑 §N63/§N65 各踩过一次）：
  人看点名 + 机器面 `quarantined` 非空且**该文件真在磁盘上** + `quarantineError` 为 null + `attention` 报「一轮都没有」。
  判据：`node test/test_loop_cli.js` ⇒ **39 项全通过**；`test_loop_safety.js` §A13（正常的损坏-留证回归）行为不变。
- **N70（唯一会真删东西的入口，删档参数却是"往宽里猜"：`--days=` 空串 = 全都到期；2026-09-27）**：
  `cleanup.js` 的窗口参数是 `Number(("--days=").slice(7))` ⇒ 探针实测（**只 dry-run**，目标在真实仓库里）：
  ① `--days=`（空串）⇒ `Number("")` = **0** ⇒ 「保留 30 天」变成「**全都到期**」：
     0.41MB 的 `backups/daily_bars.js.pre400` **当场进了删除计划**、退出码 **0**；
  ② `--days=-5` / `--days=0` 同理（连新文件都算到期）；
  ③ `--days=abc` ⇒ `NaN` ⇒ 一律不算到期 ⇒ **静默地什么都不清**（读的人以为"没什么可清的"）；
  ④ `--only=nonsense`（拼错的类别）⇒ 空计划、退出 0 ⇒ **以为清了 X，其实一个都没碰**（与审计 A12
     "拼错的 `--focus` 取值也被静默吞掉、退出 0"是同一个形状）；
  ⑤ `--day=30`（拼错的旗标）⇒ **静默用默认 30**。
  这与环路 CLI 早已立下的纪律（**R12 / §N55：参数取值不许静默回落默认值**，`--days=` 空串必须 exit 2）**直接冲突** ——
  而 `cleanup.js` 是**唯一会真删东西**的入口，参数坏了比环路那边更该当场报错。
  修法（不碰任何基线）：入口处逐条校验 —— `--days` 必须是 **≥1 的整数**（空串/负数/小数/非数字 ⇒ `exit 2` + 说明），
  `--only` 只认六个已登记类别（含空列表、含未知类别 ⇒ `exit 2`），**不认识的参数**（如 `--day=30`）同样 `exit 2`；
  用法行一并更新（写清契约与"为什么"）。校验排在**任何计划构造之前** ⇒ 坏参数**一份都不会进计划**。
  判据（`test/test_loop_cleanup.js` §2，2 项）：七种坏取值 ⇒ 全部 `exit 2` + 说清原因 + **报告里没有任何 `[类别]` 计划行**；
  对照：默认 / `--days=30` / `--only=dist-zips` 仍 `exit 0` 且报告段照旧（守卫不许空转）。
  判据：`node test/test_loop_cleanup.js` ⇒ **21 项全通过**；`test_loop_regressions.js` §N17（显式删孤儿）与
  `test_constraints.js` §9（停车区）用的都是 `--days=30` ⇒ **行为不变**。
- **N69（清理器会把**全部**证据包当孤儿删光：轮号坏掉 / 台账一问三不知时"判不了"被当成了"都是孤儿"；2026-09-27）**：
  `cleanup.js --only=briefs --days=N --apply` 是**唯一会真的删证据包**的路径（证据包是那一轮**唯一**、
  不可重生成的诊断证据，抬头就写着这句话）。它的孤儿判定是
  `kept = new Set(rounds.map(r => r.n))` + 文件名里的轮号 —— 于是**只要 `n` 不可信，`kept` 就近乎空集**，
  **每一份**证据包都看起来是孤儿。探针（临时数据根，五种形态）实测：

  | 台账形态 | 旧行为 | 应为 |
  |---|---|---|
  | 正常（1..3）+ 1 份真孤儿（第 9 轮，10 天前） | 只删那一份 ✓ | 不变 |
  | 正常（1..3），无孤儿 | 一个不删 ✓ | 不变 |
  | 轮号**缺失**（`[{at:…},{at:…}]`） | 报「孤儿 2 个」⇒ **全删**、退出码 0 | **拒判** |
  | 轮号是 `null` | 报「孤儿 1 个」⇒ **全删** | **拒判** |
  | 台账**合法但一轮都没有**（`{rounds:[]}`，如刚被重置/搬走/隔离过） | 报「孤儿 2 个（…台账还剩 0 轮）」⇒ **全删** | **拒判** |

  ⚠ 三条致命点：① 删的是**不可重生成**的唯一证据；② `§N31` 对坏 `n` 是"按最小骨架读、照常跑"，
     所以在 `--status` 上它只是"形状不对"，**没人会想到它会让清理删光证据**；③ 退出码 0、报告还写着
     「本次**在计划里**」—— 只有 `--only=briefs --days=N --apply` 这一步是显式的，但它显式的是"删孤儿"，
     不是"删所有证据"。
  修法（不碰任何基线，沿用本文件既有纪律"**判不了就不许动**"，与"台账读不出来时一律不删"同源）：
  ① 轮号只认**有限数字 / 纯数字串**，任何一个不可信 ⇒ `note` + **拒判**（一份都不删）；
  ② 台账**零轮**而盘上有证据包 ⇒ 同样拒判（`{rounds:[]}` 是合法 JSON，前一条挡不住）；
  ③ 有 `note` 时报告的收尾从「本次**在计划里**」改成「**判不了 ⇒ 本次一个都不动**」（否则报告自己自相矛盾）。
  判据（`test/test_loop_cleanup.js` §1，4 项，真 spawn `cleanup.js` + `DSH_DATA_DIR` 临时根）：
  坏轮号 ⇒ 拒判 + 两份都还在；空台账 ⇒ 同上；**对照**：正常台账 + 真孤儿 ⇒ 仍只删那一份（修复不许把正常档位一起关掉）；
  正常且无孤儿 ⇒ 报告仍有「孤儿 0 个」+「只报不做」（常态报告没被吞掉）。
  判据：`node test/test_loop_cleanup.js` ⇒ **21 项全通过**；真数据根上 `cleanup.js` 输出**逐字不变**（孤儿 0、只报不做）。
- **N68（§二 红线表写着"表里的符号都是真的"，而这句话**没有任何机器门在核**；2026-09-27）**：
  §二 那张表是"改环路代码前必读"的一页，它的抬头自己写着"现在表里的符号都是真的，且每条都点名守它的那条断言"，
  并交代**上一版有三个不存在的标识符**（`gitDirty` / `loop_core.revertRound` / `loop_core.commitRound`）：
  "一张用来追责的红线表却指不到代码"。可这句话**只靠人维护** —— 改名 / 删断言之后，表会继续指着一个
  不复存在的东西，而读它的人会照着它做判断（本仓同类主张都有机器守：`deploy.md` 的部署清单每行必须解析到真文件、
  `AGENTS.md` 的数字必须等于实测）。
  实测（探针）：45 个守卫编号（`§N…`/`§A…`）**当前全部能解析**、9 个实现符号**当前全部在** ⇒ 今天没有缺陷，
  但**没有门**这件事本身就是缺口（"红线的守卫被删掉"正是最该报警的一类改动）。
  新开 `test/test_loop_docs.js`（**新文件**，上限 800、零站点基线 —— 理由同 §N61：safety 581/582、
  constraints 582/582 都贴死行数棘轮，塞不进去），四条判据：
  ① 红线表 **≥18 行**、每行四格、「判据」列不许空（**删一条红线 = 悄悄放宽约束** ⇒ 棘轮式下限）；
  ② 表里点名的**每一个守卫编号**都能在八套里找到（≥3 个的规模下限，防守卫空转）；
     <sub>（写这条时是六套；N92 拆出 `test_loop_cleanup.js` 后是七套 —— `test_loop_docs.js` 的
     `SUITES` 是按需列名，不按套数，所以拆套件不会让它静默失效，但**新套件里的守卫编号也得列进去**。）</sub>
  ③ 「实现处（真符号）」列的每个 `模块.符号` 都能解析（文件在 + 符号真在源码里），≥8 个的下限；
  ④ **检查器自测**：喂一条含 `§N999` 与 `loop_git.noSuchFn` 的合成表必须**两个都被抓**，而只含真引用/真符号的
  合成表必须干净（纯函数 + 注入读盘 ⇒ 负向用例不必改真文档）。
  登记面四处：`package.json`（`check` / `test:all` / `test:loop`）、`deploy/ci.sh`（CI 一致性由约束门 ⑥ⓓ 自动核）。
  ⚠ **它上线当轮就抓到一处真缺陷**：R12 那行的 `o.days || DEFAULT` 里是**裸竖线**（R2 那行写的是转义的 `\|\|`）⇒
  **GFM 会把那一格切开**、表格列错位（我的解析器也是先数出"6 格"才发现的）⇒ 已改成 `\|\|`。
  ⚠ 顺带记一条**解析纪律**：表格按 `|` 切列必须只认**未转义**的竖线（`split(/(?<!\\)\|/)`），
  裸 `split("|")` 会把 `\|\|` 当分隔符。
  判据：`node test/test_loop_docs.js` ⇒ **4 项全通过**；`npm run check` ⇒ exit 0（**17 个套件**、CI 覆盖 17 个）。
- **N67（聚合那句"回滚前留了证"替不存在的副本背书：3 轮里 2 轮是假的；2026-09-27）**：
  §N47 把 `--status` 的**明细**做诚实了（逐条真看磁盘：文件还在 / 已不在 / 留证失败），
  §N63 又把这三类事实搬进了机器面 —— 唯独**聚合那一句**一直按台账字段猜：
  `attentionItems()` 里 `rounds.filter(r => r.botched)` ⇒ 只要台账记着 `botched` 就报
  「N 轮**回滚前留了证**（**活还在** `loop_botched/`，核对后**可自己删**）」。
  探针（3 轮夹具：1 份在磁盘上、1 份**文件已不在**、1 份**当时就写失败**）实测：那句报的是
  「**3** 轮…活还在…可自己删」—— **2/3 是假的**，而且建议正好相反（那两轮根本没有副本可删，需要的是人来看）。
  讽刺的是：`--status` 的明细、`--status --json` 的 `rollback[]` 全是对的，**错的偏偏是唯一进
  `attention`/`needsHuman` 的那句**（机器面只读它 ⇒ agent 会照着"没事、可以自己删"去处理两件真事故）。
  修法（不碰任何基线，**唯一实现**）：`attentionItems(led, {…, rollback})` 收下 `loop.js` 的 `rollbackFacts()`
   （含**真读盘**的 `exists`），**分三类**成条：
  ① 可用（`ok && exists`）⇒「N 轮**回滚前留了证**（`loop_botched/` 里**都在**，核对后可自己删）」；
  ② 不可用（`!ok || exists===false`）⇒「N 轮**回滚留证不可用**（X 轮当时就写失败、Y 轮文件已不在）⇒ 那些轮次的
  改动**取不回**、需人来看（别当 `loop_botched/` 里还有）」；③ ⚠ **没有磁盘事实时不许替文件背书**：
  措辞降级为「台账记着路径，本轮**没读盘核对**」（`rollback` 缺省时），否则就是拿"猜"当"看过"。
  判据（`test/test_loop_cli.js` §12，3 项）：三类各一 ⇒ 聚合句是 `1 轮…都在` + `2 轮…不可用（1 轮当时就写失败、
  1 轮文件已不在）`，且**不再**出现「3 轮…」与「活还在」；`rollback[]` 三类与聚合句同源；只有一份真在磁盘上 ⇒
  说「都在」且**不许**出现「不可用」（守卫不许空转），并**单测**缺省 `rollback` 时的降级措辞。
  ⚠ 顺带修好一处**守卫自己的歧义**：§N63 那条用"出现几次 `文件已不在`"计数，而新的聚合句里也有这四个字
  ⇒ 计数从 1 变成 2 而**误报红**。改成锚定明细行的前缀（`⚠ **文件已不在**（台账记的路径：`）——
  **按措辞计数是脆的，按结构锚定才结实**（第 3 次栽在同一类写法上）。
  ⚠ 一处**有意保留**的区别：表格行标记仍是「已回滚·**有留证**」（它说的是**台账事实**：这一轮记着留证），
  磁盘真相由紧跟其后的明细段与聚合句给出 —— 三层的分工写在这里，免得下一个人以为那行也在撒谎。
- **N66（写证据包失败在**无人值守那一面**完全不可见 —— A14 的形状落在**主证据**上；2026-09-27）**：
  探针（把 `loop_briefs` 用一个**同名文件**占住 ⇒ `mkdir`/`writeFileSync` 必失败）实测旧行为：
  `--once --json` 的 stdout 长度 **2711** —— 与**不失败**时**一模一样**（本轮记录里一个 brief 相关字段都没有）；
  `--quiet` 下 stdout **0 字符**；台账里只留一个**指向不存在文件**的 `brief` 路径。
  于是"那一轮唯一的诊断证据没了"要等很久以后 `--status` 才发现（§N65），而且**没人知道为什么**
  （§N65 只能报"找不到"，报不出"当时就写失败了"）。这与审计 **A14**（台账写失败在 `--json`/`--quiet` 下
  完全不可见）是同一个形状，只是落在**主证据**上；顺带查出 A14 也没修干净：台账写失败那句仍是 `log()`，
  在 `--quiet` 下同样看不见（`result.ledger` 里有，但**那一轮现场**没有任何输出）。
  修法（不碰任何基线）：
  ① 写证据包**挪进** `loop_brief.js` 的 `writeBrief(fsx, briefDir, briefPath, text)`（返回 `{ok, error, path}`，**只报告不抛**）
     —— `loop_core.js` 贴死行数棘轮（**450/450，lint 口径，已顶格**），挪出去 + 合并一行 require ⇒ **调用点行数不增**；
     ⚠ 目录/路径由**调用方**给：`loop_brief.js` 零依赖（§N30 守卫"文件里不许出现 `require`"），
     我第一版在里面加了 `require("path")` 想着省站点，**当场被那条既有守卫判红** ⇒ 改成调用方传 `path.dirname(briefPath)`；
  ② 本轮记录新增 `briefWrite`（与 `result.ledger` **对称**），台账/证据包两侧写失败一视同仁；
  ③ 两处写失败**另开 stderr 一路**（`log()` 在 `--quiet`/`--json` 下被压掉，而 stdout 必须留给 `--json` 保持纯 JSON）；
  ④ `attentionItems()` 增「**证据包没写成**」（与台账写失败同窗：只数最近 10 轮）；
  ⑤ `--status` 表格加标记 `**证据包未写成**`，`--status --json` 加 `briefNotWritten: [轮号]`。
  判据（`test/test_loop_cli.js` §11，4 项）：`--once --json` 的 round 里 `briefWrite.ok===false` 且 `error` 非空、
  stdout 仍是**纯 JSON**；`--quiet` 的 stdout 仍为空**但 stderr 说了**；事后 `--status` 标记 + 进「需要人工确认」+
  `briefNotWritten` 点名轮号；正常数据根上 `briefWrite.ok===true`、`error===null`、不报（守卫不许空转）。
  ⚠ **这一轮新加的 require 站点把 `AGENTS.md` 的 `requires` claim 顶出了带宽**（实测 200 文件 / 348 处，
  文档写 199/339，带宽 ±4/±8 ⇒ 348 > 347）—— claim 干了它该干的事。按文档自己写的维护规则
  （"那两处要约每周刷一次，不刷就红"）**把文档刷成实测值**（`AGENTS.md` 199→200 / 339→348，
  带宽与字节数**都没动**，仍 55116 字节），**没有**用 `constraints --update` 去重设基线。
- **N65（"台账说跑过、证据却没了"没人说：三个面都只看了**一个方向**；2026-09-27）**：
  台账里每一轮都记着 `brief`（`loop_briefs/round-N.md`）—— 那一轮的完整诊断，**唯一、不可重生成**
  （`cleanup.js` 抬头就写着这句）。但**没有任何一个面看"它还在不在"**。探针实测（3 轮台账、磁盘只剩 2 个证据包）：
  ① `--status` 照样说「台账里没有需要人工确认的信号」；② `--status --json` 里连 `round-2` 三个字都不出现；
  ③ `cleanup.js` 只报「2 个 / 孤儿 **0** 个」—— 它数的是**台账里没有的那些**（孤儿），方向恰好相反，
  而且不拿台账当分母 ⇒ 读者看到"2 个"根本不知道少了 1 个。
  这与"只问退出码、不问问题消没消"（R 系列）、"说留了证却不看文件在不在"（§N47）是**同一种盲区**：
  **判据/视图只覆盖了一个方向**（本仓第 6 次）。
  修法（不碰任何基线，**唯一实现**）：`loop_ledger.js` 加 `briefFacts(dir, rounds, deps)` —— 逐轮真看磁盘
  （台账记的路径 → 数据根下同名文件兜底，与 §N63 的 `rollbackFacts()` 同口径），老台账没记 `brief` 就走命名约定
  并用 `recorded` 标出"这路径是记来的还是猜的"。`scripts/loop.js` 两面都用它：
  人看的那面**点名到轮**并说清"不可重生成"，`--status --json` 给 `briefs: {checked, missing:[{n,label,path,recorded}]}`；
  `scripts/cleanup.js` 的同一份报告补上**反方向**（`⚠ 反过来看：台账里有 N 轮找不到证据包`）。
  ⚠ **都在时也要印一行**（「· 证据包：台账 30 轮**逐轮都在**」）：沉默读起来是"没查"，不是"都在"。
  判据（`test/test_loop_cli.js` §10，3 项）：缺 1 份 ⇒ 人看点名 + 机器面 `missing` 恰为 `[2]` + `cleanup.js` 报反方向；
  都在 ⇒ 印正向行且**不许**同时报缺失（正反两向 + 不误报）。
  判据：`node test/test_loop_cli.js` ⇒ **23 项全通过**；真台账（30 轮）⇒ `briefs {"checked":30,"missing":[]}`、
  人看印「逐轮都在」、`cleanup.js` 无误报。
- **N64（坏字段不许被印成"一句看着像话的话"：`第 undefined 轮` / 负数年龄 / `→ undefined`；2026-09-27）**：
  `normalizeRound()`（§N31）只修 `issues`/`executed` **两个**字段 ⇒ 其余字段**可解析但坏掉**时能一路走到显示层。
  直接探针七种形状（合成台账，退出码全是 **0**、`node --check` 与全门都是绿的）实测四类真缺陷：
  ① **`第 undefined 轮`**（缺 `n`）/ **`第 null 轮`**（`n:null`），连"最近一轮：第 undefined 轮"一起印出来；
  ② **负数年龄**：`at` 在未来时印「最近一轮：第 1 轮，**-2284.9 小时前**」—— 对着这句话读不出"到底什么时候跑的"
     （十有八九是**台账来自另一台时钟不一致的机器**或备份还原，而这恰是运维第一眼要判的事）；
  ③ **`→ undefined：（未登记，无命令）`**：`executed[].action` 缺失时人看的那面印字面量 `undefined`，
     而机器面更隐蔽 —— `JSON.stringify` 把 `undefined` 的键**整个丢掉**，下游读到"一个没有名字的等待"；
  ④ **机器面类型不安全**：`n: "3"`（字符串）原样进 JSON ⇒ 下游 `n + 1` 得到 `"31"`（**静默错算**）；
     另有 `verify` 是字符串时旧实现印「验证=**未过**」——**瞎猜一个结论**让人去追不存在的验证失败；
     `phase` 是对象时表格那一格印 **`[object Object]`** —— 它**长得像**一个填好的格子，最容易被当成正常输出。
  修法（**不碰任何基线**）：`loop_ledger.js` 加 `roundLabel()`（轮号只有真数字/纯数字串才照印，其余 `?`，
  与 `nextRound()` 同一条纪律：那边忽略坏 `n` 不写 `NaN` 轮号、这边不许把它印成人话），两个视图都用它；
  `scripts/loop.js` 加 `roundNo()` 让机器面的轮号**只许数字或 `null`**；`waitFacts()` 的 `action` 缺失给**空串**；
  年龄改成未来时明说「**时间在未来**（超前 X，多半是机器时钟不一致）」；`verify` 非对象、`phase` 非字符串（含空串）
  都印 `?`（不再猜"未过"、不再印 `[object Object]`）。
  判据（`test/test_loop_cli.js` §9）：七种坏字段 ⇒ 不出现 `undefined`/`null`/`NaN`/`[object Object]`/负数年龄、轮号印 `?`、
  未来时间戳明说、机器面类型安全（`lastRound.n` 数字或 `null`、`waits[].action` 是**存在的**字符串），
  外加一条**好台账对照**（不许出现 `?`/「时间在未来」—— 否则断言会被"少印字"骗过）。
  ⚠ 这条守卫**上线即抓到我自己两处**：`chk(...)` 标题里嵌了 ASCII 双引号（同一个坑第 5 次）；
  更要紧的是夹具里写死的"过去"时间戳 `2026-09-28T02:00:00Z` 在跑的那一刻**本身就是未来**（当时 19:06Z）
  ⇒ 「时间在未来」多报了 4 组。**时间夹具必须现算**（`new Date(Date.now() - 3600000).toISOString()`）。
- **N63（"留了证"在机器面上等于没留：`--status --json` 缺 `shapeEvidence` / 回滚 patch / 没写成的轮号；2026-09-27）**：
  从"**运维 agent 到底靠什么读这份台账**"出发把三个来源对账（人看的 `--status` · 机器读的 `--status --json` ·
  台账原始文件 + 磁盘），实测两处：
  ① **缺陷**：`loadLedger()` 明明返回 `shapeEvidence`（`.shapes-bad` 原件路径）与人看视图要用的那一切，
     而 `statusJson()` **只搬了台账字段** ⇒ agent 读到 `badRounds:1` 却**拿不到留给它的原件路径**；
     更糟的是回滚留证：人看的那面**逐条真看磁盘**（"文件**还在**：… 取活：`git apply …`" / "⚠ 文件已不在"），
     机器面**一个字段都没有** ⇒ 只能读一句"3 轮**回滚前留了证**"—— **没有下一步**。这正是 §N47 的纪律
     （"说留了证却不看文件在不在 = 假话"）在**第二个视图**上重演，也是本仓第 4 次"判据/视图只看了一半"。
  ② **重复实现**：`conflict` 扫描（`readdirSync` + 正则）与"等着的动作"筛选在两个视图里**各写了一份** ——
     同一事实两处代码，正是漂移的温床。⇒ 抽成 `scanConflicts()` / `waitFacts()` / `rollbackFacts()`
     （**唯一实现**：`exists` 已过真实 fs，`patch` 一律给出**可用于 `git apply` 的路径**），两面都从这里取，
     人看视图的**输出逐字不变**（由 `test_loop_report.js` 的 N43/N47/N52/N53 与真台账对拍复核）。
  `--status --json` 新增 5 键：`shapeEvidence` · `ledgerError`（台账损坏的原因，此前**两个视图**都不说）·
  `rollback[]`（`{n, ok, exists, patch, bytes, untracked, error}`）· `revertedNoEvidence`（全台账）·
  `ledgerNotWritten[]`（**最近 10 轮**，与表格和 `attentionItems()` 同窗，免得窗口外的老失败让这一行永远报警）。
  `note` 里写明各自的窗口口径 —— **窗口不一致本身就会变成新的假读数**。
  判据（`test/test_loop_cli.js` §8，真 spawn）：合成台账里造齐"在 / 丢 / 留证失败"三类回滚副本 + 1 轮台账没写成 +
  1 轮无留证回滚 + 2 个等着的动作 + `detailFrom` + 并发留证 ⇒ **机器面与人看的那面同数同值**，
  且 `rollback[].exists` 与**磁盘**逐条一致、`shapeEvidence` 指向的文件**真的存在**（守卫不许空转：
  三类各断言了一个）。⚠ 一处**探针自己的坑**值得记：起初把"损坏台账"的人看/JSON 两次运行**跑在同一个目录**上，
  于是第二次读到的已经是被人看那面**改名留证过**的空目录 ⇒ 报出假缺陷"`quarantined` 在 JSON 里是 null"。
  **一次性留证的场景必须每个视图一个全新目录**（已写进探针注释）。
- **N62（"`--dry` 不写任何文件、不执行"这句承诺，此前**五套守卫一条都没查过**；2026-09-27）**：
  `--help` / 方案里都写着 `--dry` = 只看诊断与计划、不落盘、不执行动作，而**所有守卫只查过它的退出码与
  stdout 形状**（`test_loop_regressions.js` 查过"数据根被忽略"的判据是**写入物**，但靶子是**真跑**那一轮）
  ⇒ 补一条**前后快照**判据（真 spawn，`test/test_loop_cli.js` 第 7 节，**新套件有 800 行额度**，不必寄在旧断言里）：
  ① 空数据根上 `--once --dry --json` ⇒ **前后快照逐字一样**（`[]` → `[]`，**0 个写入物**）且 `rounds[].executed` 全为空数组；
  ② **对照（守卫不许空转）**：同参数去掉 `--dry` ⇒ 真写出 `loop_log.json`（2313B）与 `loop_briefs/round-1.md`（4068B）
     ⇒ 证明上面那套快照法**确实看得见写入**（快照为空不是"方法坏了"）。
  **⚠ 这条守卫自己先错了一次，被实测纠正**：初稿断言 `exit 0`，实测 **exit 4** —— 因为那个空数据根上有
  blocker（`chain.product-*` 缺失）⇒ 按 §N46"**计划为空 + 有 blocker 也退 4**"正是**正确**行为。
  改完的断言反过来把 N46 从**第二个套件**再钉了一遍（同一条契约两份独立证据）。
  判据：`node test/test_loop_cli.js` ⇒ **13 项全通过**；`npm run check` ⇒ exit 0。
- **N60（`--status --json` / `--list-actions --json` 此前被**静默忽略**；2026-09-27 从"运维 agent 怎么读它"查出来的）**：
  `--help` 写着 `--json` = "机器可读输出"，但 `--status` / `--list-actions` 走的是各自的人看视图 ⇒
  **`--json` 被静默忽略**（照样印表格）。对一个**要给脚本/agent 读**的面来说这最糟：它不会报错，
  只会给出一个解析不了的东西。修法：
  ① `--status --json` ⇒ `statusJson()`（**同一批纯函数** `loadLedger`/`attentionItems`/`repeats` 的**第二个视图**，
     `showStatus` 一行不动 —— 尤其那条"空台账先返回"的次序，见 §N59）：`{ledger, rounds, firstRound, detailFrom,
     quarantined, badRounds, conflicts, lastRound, waits, attention, needsHuman, note}`（**当时是这 12 个**；
    当前完整契约见 §七 的「`--status --json` 的键 = 机器面契约」块 —— 那一块由 §N82 的守卫逐个对）；
  ② `--list-actions --json` ⇒ `{actions:[{id, kind, risk, title, writesBaseline, mayHaveSideEffects}]}`；
  ③ ⚠ **空台账的真话**：`attentionItems([])` 原本返回空数组 ⇒ `needsHuman:false` 会被读成"一切正常"，
     而真相是"**一轮都没跑过 / 数据根指错了**" ⇒ 现在空台账直接报
     「台账里**一轮都没有**（循环从没跑过，或者数据根指错了）」⇒ `needsHuman:true`（人看的那一面不受影响：
     `showStatus` 在空台账时**先返回**，打的仍是「（空：还没跑过任何一轮）」）。
  判据**扩在两条既有断言里**（报告套件贴死 800 行）：§N58/N59/N60 那条（`--status --json` 必须可解析且
  `needsHuman:true`/`rounds:0`）+ §N41/N60 那条（`--list-actions --json` 必须可解析、≥6 个动作、
  且能分辨"写基线"与"可能有副作用"两类动作）。
- **本文件的可核数字已经进机器门（2026-09-27，用户点名）**：`scripts/constraints.js` 的 `DOC_CLAIMS`
  原来只盖 `AGENTS.md` 与 `docs/deploy.md`；现在多了 5 条 `loop-*`，正则在**本文件**里找、实测值从**唯一真相源取**：
  `loop-rules`（§四的"16 条"↔ `loop_diag.RULES.length`）· `loop-phases`（R10 的"8 个"↔ `loop_core` 里
  `result.phase` 出现过的 phase 名去掉 CLI 侧的 `dry`）· `loop-chain-steps`（§一的"13 步"↔ `close_chain.STEPS.length`）·
  `loop-ledger-cap`（§七的"200 轮"↔ `loop_core.LEDGER_CAP`）· `loop-recent-days`（R6 的"默认 7"↔ `loop_observe.DEFAULT_RECENT`）。
  ⚠ 只收**结构性数字**：行数、"第几步"、"实测分布"这类**每改必变/是历史快照**的不进 claim
  （要盯行数的是 `npm run lint` 的文件长度棘轮；基线在 `scripts/lint_baseline.json`）。
  负向用例在 `test/test_constraints.js` §2（逐条喂假数字必须报错），判据命令 `node scripts/constraints.js --check`。
- 真 git 守卫：`scripts/loop_a4_selfcheck.js`（`npm run loop:a4`，已登记进 `deploy/ci.sh`）。
  ⚠ **它确实在本地门里跑** —— 不是靠把它塞进 `npm run check` 的命令清单（N133 有意**没动那份清单**），
  而是**由 `test/test_loop_safety.js` §14 真 spawn 它**（"唯一守卫靠人记得跑"正是本仓点过名的缺口）。
  它跑真 git，验两段：①"git 的字节 → 还原 → 再交给 git"这条**往返**（含**反向对照**：把旧的错误输入喂给 git，
  确认它真的失败；以及**重命名方向**：文本 vs `-z` 相反）；②★ N225 新增的**事务**段 ——
  `commit()` 的 sha/主题/回滚命令、`revert()` 的逐字节还原与 `git clean` 排除项（`data/` 一个字节都不许碰）、
  起点脏 ⇒ **拒绝回滚且一个 git 命令都不发**、`git revert <sha>` 互操作、以及"数据根未被 gitignore"那条边界。
  离线套件不跑真 git（契约是 <1s、零副作用），两者分工不同，别合并。
- 已登记：`npm run check`（含三套环路套件）→ `deploy/ci.sh` → `constraints` 基线。
- 本文件里的"实测数字"（缺口分布等）来自 `data/history/` 实测，可随时用
  `node scripts/loop.js --once --dry --json` 复核。

## 十、不做什么（明确的"不建议做"清单）

1. **不自己发明因子/阈值**：那属方法论证伪，慢且需要人的方法论判断。循环只负责把证据与验证外壳准备好。
2. **不自动 `git push`、不自动发布部署包**：发布是人的决定。
3. **不把 `/api/health` 的判定抄一份**：抄了必然漂移，且会让"循环看到的"与"用户看到的"分叉。
4. **不把循环挂在 `server.js` 里**：循环会改代码并提交，它必须是**开发机/检出目录**里的工具，
   而不是生产进程的一部分（生产进程 OOM 会连带把提交中的循环杀掉）。
5. **不自动改 `package.json` 的 `check` 命令集合**：那是 R4 的一部分。
6. **不做"提交后工作区必须全干净"这类表面判据**：台账是在提交**之后**写的（记账不该被提交失败连累），
   而它在真实仓库里被 `.gitignore` 覆盖。判据要盯"门禁写的文件进没进提交"（A5），不是"目录里有没有刚写的东西"。
7. **不手写 `data/loop_log.json` / `data/loop_briefs/`**：它们是循环的运行期产物；
   要改行为就改 `src/core/loop_*.js`。
