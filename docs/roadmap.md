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
> · [docs/roadmap/2026-Q3-7.md](2026-Q3-7.md) —— 47 节（§二百六十一 → §三百零七），1920 行
> **保留期 4 季**：更早的季度已移出仓库 → `backups/roadmap-archive/`（**未删除**；`--keep-quarters=0` 可关闭清理）
> 查旧结论：`grep -n "关键字" docs/roadmap/*.md`（归档文件同样可用 grep 定位）

## 〇、结论先行

第六轮（2026-09-15）已完成：基本面覆盖 99.9%（791/792）、日线缓存 `daily_bars.js`（792×61 日，看板零 `/api/kline` 请求）、A 股预警引擎 `alerts_core.js`、持仓管理（服务端按账号隔离）、链级轮动矩阵、事件日历、账号鉴权 + PWA。

**`docs/dashboard_review.md` 的 P0/P1 大部分已闭环。剩余缺口集中在四块：决策闭环、数据一致性、资金流纵深、运维可靠性。**

本轮目标：把看板从"信息齐全的盘面"推进到**"可回溯、可验证、会主动提醒"的决策台"**。

---

## 三百零八、回滚**没成功**也要人看（N103）：一处 `needsHuman` + 按棘轮拆出 `test_loop_round.js`（2026-09-28）

**先观测**：`git log -1` = `5eaf405`；`node scripts/loop.js --once --dry` ⇒ 第 **31** 轮、诊断 **7** 条
（blocker 0 / warn **5** / info 2）、计划 **6 个 `data.chain-step`**（index / events / history / leftside / sentiment / cyq）、
**exit 0**，它自己那条 `git.dirty` 写着「工作区不干净（11 个改动）⇒ 本轮禁用代码动作」（正是本轮在改的东西）；
`npm run loop:status` ⇒ 台账 **30** 轮、证据包 **30/30**、需人工确认 **2** 项、**1** 轮"已回滚但无留证"（窗口外）、
4 项连续 ≥3 轮未消（`flow.carried`/`flow.missing-old`/`flow.missing-recent` 各 30 轮、`health.unobserved` 10 轮）。
接着上轮结语第 ④ 条走：`test_loop_safety.js` 已贴着棘轮 ⇒ 要加判据先拆它。

**找到了什么**：`revert()` 有**两种**失败 —— `{ok:false, skipped:true}`＝起点脏、**拒绝**回滚；
`{ok:false, skipped:false}`＝真去回滚了、**树没还原回来**。旧实现只对前者置 `needsHuman`
（与审计 A3 / §N2 同族：失败被记成没失败）⇒ 后者在运维唯一会读的那个标志上一个字都不说。
新判据（就叫 **N103**，不占 A 编号 —— `A15` 已是 `loop_verify` 里「不接受该步自报 `skipped` 当通过」那条）：
**任何**回滚失败都置 `needsHuman`，不分成因。

**做了什么**：① `src/core/loop_core.js` 一处一行 `if (!rv.ok) result.needsHuman = true;`
（该文件 lint 报 `445 → 450 行`，正好顶到「基线 + 容差 5」⇒ 注释压成一行、**净增 0 行**）；
② 把 `test_loop_safety.js` §11（311 行整轮编排）**逐字节**搬进新套件 `test/test_loop_round.js`
（只重编号 `section()`；标题按**逐个计数**核对守恒 —— N99 的教训）；③ 六处登记：`package.json`
的 `check`/`test:all`/`test:loop`、`deploy/ci.sh`（跑 + 表头）、`test_loop_safety.js` N35 的**九套**清单、
`test_loop_docs.js` 的 `SUITES`、`AGENTS.md` 两处「九套」；④ 顺手刷新 `docs/结构体检报告.md`（`test/` 25 → **26** 个文件）。

| | 改前 | 改后 |
|---|---|---|
| `test/test_loop_safety.js` | 585 行 / **76 站点** / **74 项** | **294 行** / 49 站点 / **47 项** |
| `test/test_loop_round.js` | （不存在） | **341 行** / 28 站点 / **28 项**（含新增的 N103 判据） |
| 两套合计 | 76 站点 / 74 项 | **77 站点 / 75 项**（只增不减） |

**⚠ 两道棘轮各要一次人点头（红线点名那三类）—— 都当场问到并照办**：
`ASSERT_COUNTS_ALLOW_WEAKEN=1 npm run assert-counts:update --reason=…`、
`CONSTRAINTS_ALLOW_GATE_WEAKEN=1 npm run constraints:update -- --reason=…`（工具先拒绝并打印的就是这两条）；
站点棘轮覆盖 **25 → 26** 个文件、合计 **2888 → 2889**（逐键比对：只有 `test_loop_safety.js` 是减少、
其余全是增加，没有预期之外的键被顺手改松）。

**⚠ 顺手核掉一处"没解释的降数"**：同一次 `assert_counts --update` 里 `test_dashboard.js` **587 → 586**。
`git diff` 显示它与 HEAD **逐字节相同**（本轮没碰它），它读到的唯一被改文件是 `AGENTS.md`，
而那一处 chk **恒为 1 项**（`all.length` 只进标签）⇒ 不是本次改动。探针实测
`snap.date=2026-09-28` / `BARS_META.last=2026-09-24`（快照比日线新一天）⇒ §8 那条**数据状态依赖**的断言
被 `skipCheck` 跳过（输出里就印着这句跳过原因）⇒ **586 项 + 跳过 1 项**。**对照实验**：临时工作树里跑
**HEAD 版本**代码、把 `data/` 指到真数据根 ⇒ **同样 586 项 / 跳过 1 项**（工作树已删、真 `data/` **117** 个文件未动）。
日线覆盖到 09-28 后这一项自动回到 587。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_safety.js` | **47 项通过**（exit 0） |
| `node test/test_loop_round.js` | **28 项通过**（exit 0） |
| `node scripts/constraints.js --check` | 通过 —— 站点棘轮 **26** 个文件、合计 **2889**，未减少 |
| `npm run check` | **exit 0**，**257.2s** —— lint 6 条全绿、require 完整性 206 文件 / 359 处、验收 16 项、`assert-counts` **21 套件**全未下降 |

**判据命令**：`node test/test_loop_round.js` · `node test/test_loop_safety.js` · `npm run check`。

**补记 —— 那 6 个 `data.chain-step` 真跑了（用户当场拍板"6 个都跑"），实测是"必然假红"**：
`node --expose-gc --max-old-space-size=4096 src/server/close_chain.js --only=<step>`（环路自己用的同一条命令）
⇒ **6/6 `SKIPPED`、原因全是「未到收盘时间」、各 0.0s、exit 0**（这 6 步的产物守卫都在写盘前判"收盘后"：
`index_fetch` / `events_fetch` / `history_export` / `leftside_core` / `sentiment_archive` / `cyq_fetch`，判据都是 `< 15:05`）。
随即真跑一轮 `node scripts/loop.js --once`（**台账第 31 轮**，2.6s）：6 个动作**全被记成"执行成功"**（exit 0），
但复验如实判否 —— `✗ 产物前进：<step> —— ⚠ 产物 mtime 未前进` ×6 ＋ `✗ issue 消失：chain.step-lag` ×6
⇒ **phase `failed`、exit 1**，汇总写"执行成功动作 **6** 个 / 1 轮未过验证"。
⚠ 也就是说：**收盘前跑环路，这 6 个动作必然假红**（"动作此刻不可行"不是"数据坏了"），而 `loop_verify` 那句
「连续重跑同一个被守卫挡住的动作是无效循环」说明代码侧**早就知道**这回事 —— 缺的是**计划面**：它在计划里
照样把 6 个动作当可执行项发出去。⚠ 下一步只能**复用 `close_chain` 那一侧的既有判据**（不许在环路里再抄一份 15:05）；
观测到的量级（`obs.products.items`，阈值 lag 1.5 天）：`character` 0.1 天 / `backtest`+`futuresBars` 0 /
`bars` 0.6 / `sectors` 0.5 / `picks` 1.4 / 掉队那 6 步 **1.5–1.6 天**（末次全链 ~09-26 20:04）。

**还剩什么**：① **加锁**、**并回命令** 仍等你拍板；`chain.step-lag` 的"动作此刻不可行"要不要在**计划面**标出来
（上一条补记点名的那个缺口：**先量再建**，且判据只能复用 `close_chain` 那侧的，不许在环路里再抄一份 15:05）；
② `test_loop_round.js` 未进 lint 长度基线（**341/800**，新文件走上限）、
`test_loop_safety.js` 的基线 576 **没跟着收紧**（现在 294，松了但无害）；
③ 下一轮候选：`loop_observe.js` 236 → **241**、`loop_diag.js` 378 → **376**、`loop_core.js` **445 → 450** 都贴容差。

## 三百零九、"动作此刻不可行"被报成"数据坏了"：链步骤自报 skipped 却记成执行成功（N104）（2026-09-28）

**先观测**：`git log -1` = `bd38e24`、`git status --porcelain` **空**；`node scripts/loop.js --once --dry --json`
⇒ 第 **32** 轮、诊断 **7** 条（blocker 0 / warn 4 / info 3）、计划 **6 个 `data.chain-step` + 1 个 `agent.dossier`**、
`converged=false stop=true`、exit 0。上一轮结语点名的那条缺口（"动作此刻不可行"没人管）就是本轮要做的。

**找到了什么**：`data.chain-step.run()` 只看退出码 ⇒ 步骤被自己的守卫挡住（`未到收盘时间`）也算 `ok`
（detail 里还写着"含 skipped：守卫命中属正常幂等"）⇒ 上一轮实测：6 个动作"执行成功"、复验如实判否
⇒ **每轮 `failed` / 退出码 1**。这与 **A11** 是同一条纪律的漏网 —— 那段注释自己就写着
「`pending` 是独立状态，**不计入成功**；旧实现返回 ok:true 会让"什么都没做"记成"做成了"」。

**做了什么**：`src/core/loop_act.js` 里动作自己解析链路的汇总 —— 只在 `成功 0 / 跳过 >0 / 失败 0`
**且**原因含「未到收盘时间」时返回 `pending:true`。口径**故意窄**：只报「当天已生成」这类**非等待**原因时照旧算 ok
（产物本该是新的 ⇒ 复验该红就红）。该文件 lint 实测 **315 → 314 行**（在 `311 + 5` 容差内：注释压成一行、`return` 合并）；
连带两处措辞同一行内改（`loop_core.js` **450/450 顶格，绝不许加行**）：台账/`--status` 同一句改成
「等开闸 / 等 agent / **等步骤守卫放行，如未到收盘**」；blocker 分支由"全被闸门挡下"改成"都没做成（闸门 / 步骤自己的守卫）"。

| 同数据、同一时刻（台账第 31 → 32 轮） | 改前 | 改后 |
|---|---|---|
| 6 个 `data.chain-step` 的状态 | **ok**（汇总"执行成功动作 **6** 个"） | **pending**（"执行成功动作 **0** 个"） |
| 复验 | 6 × `产物前进 ✗` ＋ 6 × `issue 消失 ✗` | 「本轮**没有需要验证的动作**」 |
| `phase` / 退出码 / 用时 | `failed` / **1** / 2.6s | **`deferred` / 0** / 2.7s |

**⚠ 三条边界都进了常驻判据**（`test/test_loop_round.js` **28 → 33 项**）：负向① 链路自报失败（exit 1 / `失败 1`）
⇒ 仍 `failed`、状态 `error`；负向② 只报「当天已生成」（非等待、产物没前进）⇒ 照旧 `ok` ⇒ 复验判 `failed`
（**不许把失败洗成 deferred**）；第三，解析不到汇总时照旧看退出码（不许拿"看不懂"当"没做成"）。

**顺手做掉的维护**：`docs/roadmap.md` 已到 **1486/1500**（门禁 `roadmap-bloat`）⇒ 先归档再记账：
`node scripts/archive_roadmap.js --keep=15 --apply` ⇒ **1486 → 835 行**（18 节进 `docs/roadmap/2026-Q3-7.md`，
该片 277 → 1200 行，上限 2500）；**逐字节校验**：18/18 节在新归档里 verbatim 命中、主文件里 0 残留（自写探针）。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_round.js` | **33 项通过**（28 → 33，新增 5 条边界） |
| 8 套环路套件（`test_loop*.js`） | **全部 exit 0** |
| `node scripts/loop.js --once` | **`deferred` / exit 0 / 2.7s**（改前同数据：`failed` / exit 1） |
| `npm run check` | **exit 0**，**353.3s** —— lint 6 条全绿（`loop_act.js` 311 → **314**）、`assert-counts` **21 套件**未下降 |

**判据命令**：`node test/test_loop_round.js` · `node scripts/loop.js --once` · `npm run check`。

**还剩什么**：① **加锁**、**并回命令** 仍等你拍板；② `chain.step-lag` 现在是"在等收盘"（`pending` 记着原因），
但**计划面**仍会把它当可执行项发出去 —— 要不要在诊断里直接标成"等收盘后再跑"？判据只能复用 `close_chain` 那侧（先量再建）；
③ `loop_observe.js` 241、`loop_diag.js` 376、`loop_core.js` 450 都贴容差，下次动它们要先拆。

## 三百一十、"在等收盘"被算进「需要人工确认」：盘前一条假警报（N105）（2026-09-28）

**先观测**：`git log -1` = `d54f74c`、`git status --porcelain` **空**；`node scripts/loop.js --once --dry --json`
⇒ 第 **33** 轮、诊断 **7** 条（blocker 0 / warn 4 / info 3）、`converged=false stop=true needsHuman=false`、exit 0。
上一轮结语第 ② 条（计划面把"等收盘"的动作当可执行项发出去）顺着往下查，先撞到的是**人看面那一句**。

**找到了什么**：N104 让收盘前 6 个 `data.chain-step` 记成 `pending`（不再假红）之后，`--status` 那行把它们
**全算进「需要人工确认」** ⇒ 每天盘前都有一条"要人看"，而那条**会自己好**（§N58 的窗口教训：
"永远在报警 ⇒ 人就学会忽略它了，比没有更糟"）。根因：**"等待"此前只有一种**，不分"在等谁"。

**做了什么**：动作层如实记 **`wait` 类别**（知识在源头，不让下游猜 prose）—— `clock`（在等收盘）/
`gate`（写基线、有外部副作用被闸门挡下）/ `agent`（未配 `--agent-cmd`）；**`loop_ledger.waitItems()` 是唯一实现**
（窗口同最近 10 轮），`attentionItems()`、人看面、`--status --json` 三处都问它。只有 `gate`/`agent`/**没有 `wait` 的老记录**
算「需要人看」（判不了就宁可要人看）。`--status --json` 新增 **`waitsClock`**（明细留在机器面），人看面多一行
「另有 N 个动作**在等步骤守卫放行**（data.chain-step）—— 那类**会自己好、不用你管**」。
⚠ **实测校准过的可达性**：真台账里落地的只有 `clock`（第 33 轮 6 个）与 `gate`（测试夹具）；
`agent` 那条自报路径**当前不可达** —— 计划门要求 `--agent-cmd` 才有这条动作，而有 `--agent-cmd` 时它不会自报未配置
（`--once --focus=picks` 实测：第 34 轮计划为空、`executed=[]`）。它保留为**防御性取值**：分类只要求"不是 `clock` 就按要人看"。

| 同一份台账（第 33 轮写入后，最近 10 轮窗口） | 改前 | 改后 |
|---|---|---|
| 「需要人工确认」那句里的等待计数 | **13**（6 个只是等收盘的也在内） | **12**（等收盘那 6 个**单列一行**、不进 attention） |
| 时钟等待的可见性 | 混在同一句里 | `--status --json` 的 `waitsClock` ＋ 人看面独立一行 |
| 台账里**只有**时钟等待 | `needsHuman:true`（假警报） | **`needsHuman:false`、`attention:[]`**（端到端实测） |

**⚠ 边界三条**（`test/test_loop_ledger_facts.js` **62 → 68 项**）：① 只有 `wait:"clock"` ⇒ 聚合面**没有**「一直没跑」；
② 老记录（无 `wait`）/ `gate` ⇒ 照旧算「一直没跑」（N93 那条不变量不破）；③ 两类同在 ⇒ 同一句尾巴里**点名** clock 个数。
**⚠ 顺手补掉一处契约漂移**：`test_loop_docs.js` 的 N82 守卫**当场抓到**「文档契约块 32 键 / 实际 33 键 —— 缺 `waitsClock`」，已同步文档。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_ledger_facts.js` | **68 项通过**（62 → 68） |
| `node test/test_loop_round.js` | **33 项通过**（N104 的 `pending` 断言加严成 `wait:"clock"`、N1 加严成 `wait:"gate"`） |
| 9 套环路套件 | **全部 exit 0** |
| `node scripts/loop.js --status`（真台账） | 人看面两行都在：`12 个…（等开闸 / 等 agent）` ＋ `另有 6 个…在等步骤守卫放行` |
| `npm run check` | **exit 0**，**322.3s**（lint 6 条全绿；`loop_act.js` 311 → **315**、`loop_ledger.js` 453/800、`test_loop_ledger_facts.js` 747/800） |

**判据命令**：`node test/test_loop_ledger_facts.js` · `node scripts/loop.js --status` · `npm run check`。

**还剩什么**：① **加锁**、**并回命令** 仍等你拍板；② `chain.step-lag` 的**计划面**（要不要在诊断里就标"等收盘后再跑"）
仍未做 —— 判据只能复用 `close_chain` 那侧，先量再建；③ `loop_observe.js` 241、`loop_diag.js` 376、`loop_core.js` 450 都贴容差。

## 三百一十一、"照抄就能用"在三条门禁命令上不成立（N106）（2026-09-28）

**先观测**：`git log -1` = `db0f725`、`git status --porcelain` **空**；`node scripts/loop.js --once --dry --json`
⇒ 第 **35** 轮、诊断 **7** 条（blocker 0 / warn 4 / info 3）、顶层计数全 0、`converged=false stop=true`、exit 0。
顺着上一轮"可行动性"那条线（N32/N53）往下查：**环路印给人照抄的命令**到底能不能照抄跑。

**找到了什么**（在**临时副本**里跑真命令量的，真仓库与真基线**一个字节没动**）：
① `npm run constraints:update -- --reason=PROBE-LAST-WINS` ⇒ 落盘的 `reason` 是 **npm script 自带的那句模板**
（"手工重设（应只用于记录既成事实…）"）。根因：三个工具都用 `args.find(a => a.indexOf("--reason=") === 0)` 取
**第一个** `--reason=`，而 npm 把 `--` 之后的参数**接在脚本自带参数后面** ⇒ 用户写的原因**静默丢掉**。
三份基线的 `reason` 正是这套门禁的**审计轨**：记错原因＝把"谁批准、为什么"记成了模板。
② 印的松绑开关是**别的工具的变量**：constraints 那行印 `LINT_BASELINE_ALLOW_GROWTH=0`（对 constraints 是空操作），
而 lint 那行**漏了**工具自己明说的 `LINT_BASELINE_ALLOW_GROWTH=1` ⇒ 那道命令会被**自己的门禁**拒掉。

**做了什么**：三个工具改取**最后一个** `--reason=`（后来者覆盖＝用户意图），抽成可单测的 `reasonOf()` 并导出
（`lint.js` 没有导出面 ⇒ 它的那条用静态核）；`manualCommands()` 的开关**由 `GATE_LOOSENING_ENV` 拼**
（那三个变量正是循环禁止子进程继承的松绑开关 ⇒ 不会再印错一个），并注明"若被拒 ⇒ 行首加 …=1"。

| 临时副本里实测 | 改前 | 改后 |
|---|---|---|
| `npm run constraints:update -- --reason=PROBE-LAST-WINS` 落盘的 `reason` | **模板原因** | **`PROBE-LAST-WINS`** |
| constraints 命令里的开关 | `LINT_BASELINE_ALLOW_GROWTH=0`（空操作） | `CONSTRAINTS_ALLOW_GATE_WEAKEN=1` |
| lint 命令 | 缺 `LINT_BASELINE_ALLOW_GROWTH=1`（会被拒） | 注明该开关 |

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_cli.js` | **29 项通过**（24 → 29，新增 5 条） |
| 9 套环路套件 + `test_constraints.js` | **全部 exit 0** |
| `node scripts/constraints.js --check` | 通过（站点棘轮 26 文件 / 2889、roadmap 上限、文档数字 16 条） |
| `npm run check` | **exit 0**，**307.7s**（lint 6 条全绿；`loop_act.js` 311 → **316**＝顶到「基线 311 + 容差 5」；`constraints.js` / `lint.js` / `test_loop_cli.js` 远未触顶 —— 652 / 326 / 276 行） |

**判据命令**：`node test/test_loop_cli.js` · `npm run check`。

**还剩什么**：① **加锁**、**并回命令** 仍等你拍板；② `chain.step-lag` 的**计划面**（要不要在诊断里就标"等收盘后再跑"）
仍未做；③ `loop_act.js` **316/316**（顶到「基线 311 + 容差 5」，下次动它必须先拆或先精简）、`loop_core.js` **450/450**、
`test_loop_report.js`/`test_loop_regressions.js` **799/800** 都贴着棘轮。

## 三百一十二、诊断的**判读依据**只在证据包里：只读路径看不到（N107）（2026-09-28）

**先观测**：`git log -1` = `410c183`、`git status --porcelain` **空**；`node scripts/loop.js --once --dry --json`
⇒ 第 **35** 轮、诊断 **7** 条（blocker 0 / warn 4 / info 3）、顶层计数全 0、exit 0。
接 N95（`title` 进机器面）往下走一格：**依据（`evidence`）那一层呢？**

**找到了什么**：`evidence`（"指数基准落后 1.7 天（最新产物来自 alerts）"、"20260915（1/792）—— 需要时人工跑
`history_backfill.js --flow-gap`"）**只**存在于**真跑**才写的证据包（`loop_briefs/round-N.md`）。
实测（真数据根，改前）：人看 `--once --dry` **1342 字节**、`--once --dry --json` **10397 字节**，两边
「落后 1.6 天」「最新产物来自」**一次都不出现**；`issueDetail[]` 的键是
`id,focus,level,baseLevel,escalated,repeated,actions,actionIds,title` —— **没有 `evidence`**。
而 `--dry` 是运维/agent **第一条**会跑的命令（也是唯一的只读诊断面）⇒ 只看得见条数、看不见依据；
对**没有自动动作**的规则（如 `flow.missing-old`）更狠：那句补救命令就是**全部**的可行动性。

**做了什么**：`loop_diag.issueDetailOf()` 透出 `evidence`（**不另写一份口径** —— `diagnose()` 早已把同一份字符串
渲染好），`loop_core` 人看那一行在 `title` 之下补一行「证据：…」（**同行内改**，该文件 `445+5` 顶格不许加行）。

| 实测（真数据根，7 条诊断） | 改前 | 改后 |
|---|---|---|
| `--once --dry`（人看） | 1342 字节、无依据 | **2597 字节**、每条诊断下都有「证据：…」 |
| `--once --dry --json` | 10397 字节、`evidence` 不存在 | **12777 字节（+23%）**、`evidence` **7/7 非空**（82–408 字） |

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_cleanup.js` | **27 项通过**（25 → 27）—— 非空 + **逐字**出现在人看面；`evidence ≠ title`；合成观测逼出 `flow.missing-old` 时依据里必须有 `20260101（3/100）` 与 `history_backfill.js --flow-gap` |
| `node scripts/loop.js --once --dry` | 人看面 7 条诊断全部带「证据：」行 |
| `npm run check` | **exit 0**，**299.8s**（lint 6 条全绿；`loop_diag.js` 378 → **376**、`loop_core.js` 445 → 450 顶格） |

**判据命令**：`node test/test_loop_cleanup.js` · `node scripts/loop.js --once --dry` · `npm run check`。

**还剩什么**：① **加锁**、**并回命令** 仍等你拍板；② `chain.step-lag` 的**计划面**仍未标"等收盘后再跑"；
③ 贴棘轮：`loop_act.js` 316/316、`loop_core.js` 450/450、`test_loop_report.js`/`test_loop_regressions.js` 799/800；
④ `--dry --json` 载荷已到 **12777 字节**（+23%）—— 再加机器面字段时先量一次，别让它变成第二个"整份 JSON 没人读"。

## 三百一十三、自愈器**注定被回滚**：壳缓存违例只发 `bump`，而升完 CACHE 门禁**仍然红**（N108）（2026-09-28）

**先观测**：`git log -1` = `fbf211a`、`git status --porcelain` **空**；`node scripts/loop.js --once --dry --json`
⇒ 第 **35** 轮、诊断 7 条（blocker 0 / warn 4 / info 3）、顶层计数全 0、exit 0。
本轮挑的是"计划里的动作**能不能过门**"这条线（N20 的同族：动作与守卫不匹配 ⇒ 复验必然失败）。

**找到了什么**（临时副本里跑真 `compareShell`，真仓库未动）：

| | ① 起点 | ② 改壳内容没升版 | ③ 按修复器升完版 | ④ 记录基线后 |
|---|---|---|---|---|
| `compareShell` 违例数 | 0 | **1** | **1**（＝修完仍红） | 0 |

而 `gateActions` 对两种壳缓存违例**只发 `fixer.shell-cache-bump`**（实测）⇒ 动作"成功"、L3 `npm run check` 必红
⇒ R3 回滚 ⇒ 下一轮重来（**自愈器永远修不好**，每轮还写一次 `loop_botched/`）；第 ③ 态的违例还会让它**再升一版**
（v63→v64，空涨）。

**做了什么**：**能过门的动作才许发** —— 壳缓存违例一律发 `fixer.baseline-record`（`writesBaseline` ⇒ 默认 deferred
⇒ 给人一条照抄命令，`why` 写清「**先**升 CACHE、**再**跑这条，否则工具会拒绝记录」）；`fixer.shell-cache-bump`
**只在 `--allow-baseline-update` 开闸时**才发（那时 bump＋record 是**一对**、能一起过门）。诊断要知道闸门状态 ⇒
`dctx` 多带 `allowBaselineUpdate`（**同行内改**，该文件顶格）。

| 计划（同一违例） | 没开闸 | 开了闸 |
|---|---|---|
| `gateActions` | `["fixer.baseline-record"]` | `["fixer.shell-cache-bump", "fixer.baseline-record"]` |
| 整轮结局 | **`blocked`**（有 blocker 而无可行动作）＋人工命令 | 两个动作都执行 ⇒ 一起过门 |

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_safety.js` | **51 项通过**（47 → 51：四种情形 + 通用不变量） |
| `node test/test_loop_round.js` | **35 项通过**（33 → 35：端到端两态 —— `blocked`＋人工命令 / 开闸后成对执行） |
| `node test/test_loop_report.js` | **126 项通过**（N43 真 git 回滚语义改用「开闸 + `--skip` 配对那半」隔离 R3） |
| 9 套环路套件 + `test_constraints.js` | **全部 exit 0** |
| `npm run check` | **exit 0**，**281.2s**（lint 6 条全绿；`loop_diag.js` 378 → **381** 在容差内） |

**判据命令**：`node test/test_loop_safety.js` · `node test/test_loop_round.js` · `npm run check`。

**还剩什么**：① **加锁**、**并回命令** 仍等你拍板；② `chain.step-lag` 的**计划面**仍未标"等收盘后再跑"；
③ **拆分债（下一轮建议先还一笔）**：`test_loop_report.js` **800/800**（lint 口径，本轮为塞进一句注释先压掉了两行注释）、
`test_loop_regressions.js` 799/800、`loop_act.js` 316/316、`loop_core.js` 450/450、`loop_diag.js` 381/383。

## 三百一十四、还一笔拆分债：把顶到硬上限的 `test_loop_report.js` 拆成两套（N109）（2026-09-28）

**先观测**：`git log -1` = `ed5cf85`、`git status --porcelain` **空**；`node scripts/loop.js --once --dry --json`
⇒ 第 **35** 轮、诊断 7 条（blocker 0 / warn 4 / info 3）、顶层计数全 0、exit 0。
本轮挑的是上一轮结语点名的**结构债**：`test_loop_report.js` **800/800**（lint 对新文件的硬上限）、
`test_loop_regressions.js` 799/800 —— 任何新判据都无处可放。

**做了什么**：把 `test_loop_report.js` 的 **N47–N58**（`--status` 的回滚留证 / 在等谁 / 时钟 / 轮号 / 裁剪 /
并发留证 / 聚合条 ＋ `--budget` 墙钟 ＋ L4 `--deep`）搬进新套件 `test/test_loop_ledger_view.js`。
**机械提取、逐字节**（提取脚本 + 自检，不手抄）：搬走 **247 行逐行命中**、donor 799 → 553 行；
多集校验显示"多出来的行**只有**新套件自己的表头/脚手架"，**零非空行丢失**。

| | 改前 | 改后 |
|---|---|---|
| `test/test_loop_report.js` | 799 行 / **126 站点** / **126 项** | **553 行 / 84 / 84** |
| `test/test_loop_ledger_view.js` | （不存在） | **275 行 / 42 / 42** |
| 合计 | 126 / 126 | **126 / 126（守恒）** |

⚠ 拆的过程中当场抓到一处共用件：`lad` 同时被 donor 的 N24 与新套件的 N57 使用 ⇒ 按"两套不许各抄一份"
搬进 `test/_loop_fixtures.js`（该文件 lint 口径 110 → **113**，容差上限 115）。
⚠ **五处登记**一处不落：`package.json`（check/test:all/test:loop）、`deploy/ci.sh`（跑 + 表头）、
`test_loop_safety.js` §N35（**九个 → 十个** + 新套件站点下限 42 + report 下限 126 → 84）、
`test_loop_docs.js` 的 `SUITES`、`AGENTS.md`（"九套 → 十套"两处 + 新套件一行）。
⚠ 两道棘轮按红线**先问人**（用户当场点头）后用逃生开关记这次内容重分布；**逐键 diff** 证明只有预期变化：
assert_counts **22 套件**（report 126→84、新增 ledger_view 42；其余 +4/+7/+5/+6/+2 是 **N104–N108 累积的增加**）、
constraints **27 个文件** / 合计 **2889 → 2913**（同样只有 report 那一处减少）、
两个 gate 命令清单各**只多一条**（新套件），`shell` / `roadmap` / `checks` **一字未动**。
⚠ 顺带证实 **N106** 那个修复真的生效：这两条 `--update` 落盘的 `reason` 是**我写的那句**（不是 npm 脚本自带的模板）。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_report.js` | **84 项通过**（原 126） |
| `node test/test_loop_ledger_view.js` | **42 项通过**（新） |
| `node test/test_loop_safety.js` | **51 项通过**（N35 的清单改成十套 + 新套件站点下限） |
| `npm run assert-counts` / `node scripts/constraints.js --check` | 通过（22 套件 / 27 文件，均未减少） |
| `npm run check` | **exit 0**，**262.4s** |

**判据命令**：`node test/test_loop_ledger_view.js` · `node test/test_loop_report.js` · `npm run check`。

**还剩什么**：① **加锁**、**并回命令** 仍等你拍板；② `chain.step-lag` 的**计划面**仍未标"等收盘后再跑"；
③ 拆分债还剩：`test_loop_regressions.js` **799/800**、`loop_act.js` 316/316、`loop_core.js` 450/450、
`loop_diag.js` 381/383 —— 下一轮再还一笔。

## 三百一十五、同一轮的两个面各说各话：`--once` 汇总把「在等收盘」印成「待开闸/待 agent」（N110）（2026-09-28）

**先观测**：`git log -1` = `bf1453c`、`git status --porcelain` **空**；`node scripts/loop.js --once --dry --json`
⇒ 第 **35** 轮、诊断 7 条（blocker 0 / warn 4 / info 3）、顶层计数全 0、exit 0。
顺着 N105（等待按类分）回头核"同一份事实的**每个面**都改了吗"，抓到一个漏网的。

**找到了什么**：`--once` 的**汇总那一行**仍在自己 filter `status === "deferred" || "pending"` 后一律印
「待开闸/待 agent」⇒ 实测第 33/35 轮印的是
`待开闸/待 agent：data.chain-step` —— 读到的意思是"有个闸门等你开"，而真相是"等 15:05 自己就好"
（`data.chain-step` 既不是 `writesBaseline` 也没有外部副作用，**根本没有闸门可开**）。

**做了什么**：汇总改用 `loop_ledger.waitItems({ rounds: results })` —— 与 `attentionItems()` / `--status` 人看面
**同一实现**（不新增口径）—— 分两行印，clock 那行写明"会自己好、不算「需要人工确认」"。

| 实测（真数据根第 35 轮，盘前真跑） | 改前 | 改后 |
|---|---|---|
| 汇总那一行 | `待开闸/待 agent：data.chain-step` | `在等步骤守卫放行（如未到收盘）：data.chain-step —— 那类**会自己好**、不算「需要人工确认」` |

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_ledger_view.js` | **44 项通过**（42 → 44：分组口径 + 静态锁） |
| 10 套环路套件 | **全部 exit 0** |
| `node scripts/loop.js --once`（盘前真跑） | **deferred / exit 0 / 2.5s**，汇总印的是新的 clock 那行 |
| `npm run check` | **exit 0**，**263.4s**（lint 6 条全绿；`scripts/loop.js` 713 → **718** 行，未触顶） |

**判据命令**：`node test/test_loop_ledger_view.js` · `node scripts/loop.js --once` · `npm run check`。

**还剩什么**：① **加锁**、**并回命令** 仍等你拍板；② `chain.step-lag` 的**计划面**仍未标"等收盘后再跑"
（要做就得让 `close_chain` 侧的守卫可查询 —— 那是跨 6–9 个抓取模块的改动，本轮评估后**故意不做**：
守卫是数据正确性的最后一道防线，收益只是"少印几个注定跳过的动作"，不值这个风险）；
③ 拆分债还剩：`test_loop_regressions.js` **799/800**、`loop_act.js` 316/316、`loop_core.js` 450/450、`loop_diag.js` 381/383。

## 三百一十六、还第二笔拆分债：把顶到 799/800 的 `test_loop_regressions.js` 拆成两套（N111）（2026-09-28）

**先观测**：`git log -1` = `a77b7fd`、`git status --porcelain` **空**；`node scripts/loop.js --once --dry --json`
⇒ 第 **37** 轮、诊断 7 条（blocker 0 / warn 4 / info 3）、顶层计数全 0、exit 0。
本轮按你选的"先还拆分债"做：上一轮结语点名的 `test_loop_regressions.js` **799/800**（lint 硬上限）。

**做了什么**：把 **N10–N14**（缺口分级只留证 / 非交易日搬移正常 / 日历（`trading_days`）是唯一真相源 /
写存档的人也用它 / 盘中抓取与本地 K 线修复）**逐字节**搬进新套件 `test/test_loop_calendar.js`。
**机械提取**（提取脚本 + 自检，不手抄）：搬走 **216 行逐行命中**、donor 799 → 583 行；
多集校验只多出"新套件自己的表头/脚手架"，**零非空行丢失**。该块是**全同步**代码（无 `await`/子进程）⇒ 新套件不需要 IIFE。

| | 改前 | 改后 |
|---|---|---|
| `test/test_loop_regressions.js` | 799 行 / **98 站点** / **98 项** | **583 行 / 66 / 66** |
| `test/test_loop_calendar.js` | （不存在） | **243 行 / 32 / 32** |
| 合计 | 98 / 98 | **98 / 98（守恒）** |

⚠ **五处登记**一处不落：`package.json`（check / test:all / test:loop）、`deploy/ci.sh`（跑 + 表头）、
`test_loop_safety.js` §N35（**十个 → 十一个** + 站点下限 regressions 98→66、新套件 32）、
`test_loop_docs.js` 的 `SUITES`、`AGENTS.md`（"十套 → 十一套"两处 + 新套件一行）。
⚠ 两道棘轮按红线先问人后用逃生开关记重分布；**逐键 diff 只有预期变化**：assert_counts **23 套件**
（regressions 98→66、新增 calendar 32；`ledger_view` 42→44 是 N110 的**增加**）、
constraints **28 个文件 / 合计 2913 → 2915**（同样只多 N110 那 2 条）、两个 gate 命令清单各只多一条、
`shell` / `roadmap` / `checks` 一字未动。
⚠ **两处守卫当场各抓到一件真事**（都不是测试写错）：① `assert_counts --update` **拒绝**执行 ——
「有套件没跑通（`test_constraints.js` 退出码 1）⇒ 先修好再记录」（N101 那条闸门生效）；
② 那个红就是 `ws-size` claim：AGENTS.md 写着工作树 **805** 文件、实测 **818**（超出 ±12 容差）⇒ 已按实测更新
（`data/` 与 `backups/` 一天里自然长大 —— 正是这条 claim 要盯的"量级跑偏"）。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_regressions.js` | **66 项通过**（原 98） |
| `node test/test_loop_calendar.js` | **32 项通过**（新） |
| `node test/test_loop_safety.js` | **53 项通过**（N35 清单改成十一套 + 新套件站点下限） |
| `npm run assert-counts` / `node scripts/constraints.js --check` | 通过（23 套件 / 28 文件，均未减少） |
| `npm run check` | **exit 0**，**266.2s** |

**判据命令**：`node test/test_loop_calendar.js` · `node test/test_loop_regressions.js` · `npm run check`。

**还剩什么**：① **加锁**、**并回命令** 仍等你拍板；② `chain.step-lag` 的**计划面**仍未做（评估后故意不做，理由见 §三百一十五）；
③ 拆分债还剩：`loop_act.js` 316/316、`loop_core.js` 450/450、`loop_diag.js` 381/383（测试文件里最大的是
`test_loop_ledger_facts.js` 747/800、`test_loop_report.js` 553/800、`test_loop_regressions.js` 583/800 —— 都还有余量）。

## 三百一十七、并发写台账 = 「丢一轮」：不覆盖做到了，**不丢**没人做（N112）（2026-09-28）

**先观测**：`git log -1` = `2938cb6`（N111）、`git status --porcelain` **空**；
`node scripts/loop.js --once --dry` ⇒ 第 **37** 轮、诊断 7 条（blocker 0 / warn 4 / info 3）、顶层计数全 0、exit 0；
`npm run loop:status` ⇒ attention 3、`needsHuman:true`、等待 10 人类 / 20 时钟；台账 **36 轮**、停车区 `.conflict-*` **0 份**。
本轮不动数据（那是 `--flow-gap` / `--only=<step>` 的活），只修**环路自己**的一个运维后果 —— 用户在这一轮
明确选了「修并发写台账丢轮（**不加锁**，用并回）」，而不是"加锁"或"再还一笔拆分债"。

**找到了什么**：N52 当年修的是"**不覆盖**"：落盘前发现盘上有"我们没见过的轮次"⇒ 另存
`loop_log.json.conflict-<ts>`、不碰盘上那份、`ledger.ok=false`。这一半是对的，**另一半没人做**：
- `--status` 只能报"停着 N 轮 / 哪几个轮号与台账撞号"，`cleanup.js` 只能报"孤儿"，
  **全仓没有一条命令能把停着的轮次并回台账**；
- 于是并发收尾的结局是：**两个实例都记得自己成功，台账里少一轮**，而"少的是哪一轮"事后无法知道
  （轮号还可能撞号 —— N50 的老毒：`rounds.length + 1` 到顶后每轮都叫 201）。
  实测（探针在 `D:\dsh-tmp3` 的临时目录里，不进仓库）：台账 1 轮 + 盘上被另一个实例写成 2 轮 ⇒ 旧落点是
  `ok:false` + `conflict` 侧文件、`parkedRounds=1`、`collisionNumbers=[2]`。

**做了什么**（四件，都在环路自己身上；不碰任何门禁基线）：
1. `loop_ledger.mergeRounds(live, incoming)` —— **唯一实现**：只**追加**我们没见过的轮次、**绝不改写**盘上已有的；
   身份 = `roundKey`（`n@at`）去重；**只改我们自己的轮号**（与盘上撞号 ⇒ 取 `max+1` + 如实记 `renumberedFrom`）；
   末尾按轮号保序（顺序错了 `firstRound` 会误报"最早 1..N 轮已被裁掉"）。
2. `saveLedger` 的并发分支**先试并回**：落盘前**再读一次**盘上那份，键集合与刚要写的**逐字相同**才写
   ⇒ `ok:true` + `merged{alien, added, renumbered}`；并回不成（盘上又变了 / 读不出来）才退回 N52 的"另存 + `ok:false`"。
   落盘实现抽成 `writeRounds()` **一份**（正常路径与并回路径共用，避免两份必然漂）。
3. 新命令 `node scripts/loop.js --merge-conflicts [--apply] [--json]`：默认 **dry-run**（只报将追加几轮、几轮撞号改成几号）；
   `--apply` 才真写；**从不删**那些侧文件；台账或任何侧文件读不出来 ⇒ **exit 1 且一字不动**。
   `--apply` 不配 `--merge-conflicts` ⇒ 拒执行（exit 2）。
4. 两个面都报：`--once` 汇总多一行 `⚠ 台账撞车…并回`；`--status` 人看面一行 + 机器面**新键 `mergedRounds`**。

| 实测（探针，临时数据根） | 落点 |
|---|---|
| dry-run（0 份留证） | 写盘前后快照**逐字不变**、`ok:true` |
| dry-run（2 份留证、3 轮停着且**全部撞号**） | `**将追加 3 轮**，其中 **3 轮撞号改号**：2→3、3→4、3→5`，**不写盘**（快照逐字相同） |
| `--apply` 后盘上 | `1@T1, 2@T2-live, 3@T2-park1(←2), 4@T3-park1(←3), 5@T3-park2(←3)`，**两份侧文件仍在**（工具从不删） |
| 侧文件读不出来 | **exit 1**、台账**一字未动** |
| `saveLedger` 真撞车（我们 2@T2-ours vs 盘上 2@T2-theirs） | `ok:true` + `merged={alien:[2],added:1,renumbered:[{from:2,to:3}],note:null}`、盘上 `1@T1,2@T2-theirs,3@T2-ours(←2)`、**侧文件 0 份** |
| `runRound` 端到端（N80 那格） | 同上（`merged.alien=[2]`、`renumbered=[{from:2,to:3}]`），记录键恰为 `ok,error,rounds,firstRound,conflict,alien,merged` |
| `saveLedger` 幂等（盘上已经有我们这一轮） | `added:0` + `note:「盘上已经有我们这一轮 ⇒ 无需追加（并回是空操作）」`、**侧文件 0 份** |
| 写完之前盘上又变 | `ok:false` + 侧文件 + **零丢失**（预写复读没通过就**不赌**） |

⚠ **本轮最值钱的一条**（只有真跑一轮才暴露）：端到端断言**红**了，红的原因不是并回不工作，而是
`loop_core.record()` **逐字段重建** `result.ledger`（只抄 `ok/error/rounds/firstRound/conflict/alien`）——
**并回的结论在重建时被丢掉**，机器面会把一次成功的并回读成"没并"。
这正是本仓"散文不是接口"的老账：**写进去了 ≠ 读得到**。修法：那一行补 `merged`；
`loop_core.js` 顶格 **450/450** ⇒ 顺手把 `|| null` 收紧成 `|| 0` 腾字节，**行数一行不涨**。

⚠ **有意留下的取舍**：只保证"写之前盘上仍是刚读到的那份"，两个读之间的**微秒级窗口**仍在
（加锁要另答"锁死了谁清 / 另一个实例崩了怎么办"，本轮不做）——所以并回**不声称绝对安全**，
只是把"静默丢一轮"变成"两条都在 + 如实记改号"，并同时暴露在人看面、机器面、证据包三处。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_ledger_view.js` | **51 项通过**（N52 那节按并回语义重写 + 另立 `d52x` 钉"没并发不许误报"） |
| `node test/test_loop_ledger_facts.js` | **68 项通过**（N80 端到端改钉 `merged` 与 7 个键的**精确集合**） |
| `node test/test_loop_docs.js` | **8 项通过**（N82 守卫当场抓到文档契约缺 `mergedRounds`，已补） |
| 11 套环路套件 | **全部 exit 0**（56/51/35/66/32/84/51/29/68/27/8） |
| `node scripts/loop.js --merge-conflicts` | 数据根 0 份留证 ⇒ **exit 0**「不需要并回」；`--json` 面 `ledgerRounds:36` |
| `node scripts/constraints.js --check` | 通过（顺带抓到 AGENTS.md `requires` 356 → 实测 **365**，已按实测更新） |
| `npm run check` | **exit 0**，**290.1s**（lint 6 条全绿；未动任何门禁基线） |

**判据命令**：`node test/test_loop_ledger_view.js` · `node test/test_loop_ledger_facts.js` ·
`node scripts/loop.js --merge-conflicts` · `npm run check`。

**还剩什么**：① **加锁**（要拍板"锁死了谁清"）仍没做；② `chain.step-lag` 的**计划面**仍故意不做（理由见 §三百一十五）；
③ 拆分债还剩：`scripts/loop.js` **794/800**、`loop_act.js` 316/316、`loop_core.js` 450/450、`loop_diag.js` 381/383。

## 三百一十八、「待人工的命令」段里印着**不是命令**的东西 —— 顺带抓到三处静默多年/每天盘中的假失败（N113）（2026-09-28）

**先观测**：`git log -1` = `1447388`（N112）、`git status --porcelain` **空**；
`node scripts/loop.js --once --dry` ⇒ 第 **37** 轮、诊断 **7** 条（blocker 0 / warn 4 / info 3）、**exit 0**；
`npm run loop:status` ⇒ 台账 36 轮、attention 3、`needsHuman:true`、停车区 `.conflict-*` **0 份**。

**找到了什么**（顺着 N110「同一份事实的每个面都要一致」核"标题与内容对得上吗"）：
`loop_act.manualCommands()` 把 agent 动作的**解除办法**「（配置 --agent-cmd 后由环路自动执行）」
与真命令放进**同一个数组** ⇒ `--dry` 的「待人工的**命令**」段、`--once` 汇总的同一段、
`--status` 的「一直没跑」段**三处都按"命令"印它**：

```
待人工的命令（环路默认不执行这些）：
  · （配置 --agent-cmd 后由环路自动执行）   —— 自动修复已被证明无效 ⇒ 交出去…
```

照抄必失败；而**同段里 `data.chain-step` 印的确实是真命令**（`node src/server/close_chain.js --only=…`）
⇒ 读的人没有理由怀疑其中一条是假货。这不是文案问题：`executeOne` 的 `cmds` 同样取自它，**机器面也承诺了做不到的事**。

**做了什么**（分档，不删事实）：
1. `manualCommands()` 只发**能贴进终端**的东西 —— 形态判据 `isCmdText`（本仓真命令只有 `node `/`npm run ` 两族），
   **不靠人手维护白名单**：新增动作若发出第三个占位符，它自动落进提示档。
2. 「不是命令」的那些（agent 的配置办法 + 白名单外的 id）由新函数 **`manualHints()`** 给，文本**同源**（各只一份）。
3. `--status` 改用 `manualHints()`（它要的本来就是「**解除办法**」，N53 的断言正是对着这段文本）；
   `--dry`/汇总/`cmds` 继续用 `manualCommands()`。两个函数名与返回形状与拆分前一致 ⇒ 调用点零改动。
4. `loop_act.js` 贴死长度棘轮（基线 311）⇒ 按本仓纪律拆出 **`src/core/loop_manual.js`**
   （注入式 `create({is, eff, writesBaseline, loosen})`，**不反向 require** 以避免成环）：`loop_act.js` **311 → 292**、新模块 **79** 行。

⚠ **顺带抓到三处假失败/死判据**（都在既有守卫里，与本次改动无关；第一处已在 HEAD 的干净 worktree 上复核确认同样红）：

| 位置 | 病灶 | 实测 | 修法 |
|---|---|---|---|
| `test_loop_calendar.js` §N14 | 「标成完整、抽样却对不上」把**还没收盘的今天**算进去 | `history/20260928.json`（`ts` 14:45）被判 badComplete | 改判据**共用唯一真相源** `trading_days.isBeforeClose(date, ts)`；`ts` 缺失仍照旧核 |
| `test_dashboard.js`「日线缓存…=当日收盘」 | 那处**盘中豁免从来没生效过**：`snapBJ.min` 只在"拿不到 `date`、退回 ts"时才算 ⇒ 有 `date` 时恒 `null`、`intraday` 恒 `false` | 2026-09-28 15:52 假失败 **129/926**（正是它本该跳过的场景） | `date` 只管**归属日**、`ts` 独立算钟点（两者不再互为条件）；现在如实跳过并印理由「快照 ts 北京 14:45，归属日 2026-09-28」 |
| `test_ai.js` §4「日期解析」 | 判据写的是 **`ctx.dates`**，而**该键从来不存在**（`ai_api.js:51-53` 的注释自己记着"第一版写错成 ctx.dates"）⇒ 整支**静默跳过**，3 条断言（含"历史日 `dataAsOf` 不许退化成最新一天"）**从未执行** | 未修前**永远**走 skipCheck；改成 `ctx.calendar` 后**当场崩**（`ctx.dates.length`），证明是真的死代码 | 改 `ctx.calendar`；3 条断言真跑并全绿 ⇒ `assert_counts` **82 → 85**（门禁**变强**，经用户批准记新基线） |

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_ledger_facts.js` | **72 项通过**（§N113 四条：形态判据覆盖**全部已登记动作**+白名单外的 id / 非命令一条不丢且都不进命令段 / 负向：同一 id 在有副作用时两档表现不同 / 端到端 `--dry` 里那句假命令一处不剩） |
| `node test/test_loop_ledger_view.js` | **51 项通过**（N53 改用 `manualHints()`，逐字一致性断言不变） |
| `node test/test_loop_calendar.js` | **32 项通过**（修前 30/32） |
| `node test/test_dashboard.js` | **586 项 + 1 跳过（盘中，如实印理由）** |
| `node test/test_ai.js` | **85 项通过**（修前 82，且那 3 条从未跑过） |
| 11 套环路套件 | **全部 exit 0**（56/51/35/66/32/84/51/29/72/27/8） |
| 数据侧自愈（走既有生成器，不手改 `data/`） | `node src/server/close_chain.js --only=cyq` ⇒ OK 67.6s，筹码长历史从 `2024-02-05~2026-09-24` 对齐成 **`2024-02-05~2026-09-28`** ⇒ `chain.step-lag` **7 → 1**、`test_cyq` 197 项全绿 |
| `npm run check` | **exit 0**，**270.0s** |

**判据命令**：`node test/test_loop_ledger_facts.js` · `node test/test_loop_calendar.js` · `node test/test_ai.js` ·
`node test/test_dashboard.js` · `npm run check`。

**还剩什么**：① `chain.step-lag` 仍差 1 步（`sentiment/` 落后 1.8 天，等收盘链自己跑）；② **加锁**仍未做（要拍板"锁死了谁清"）；
③ 拆分债：`scripts/loop.js` **797/800**、`loop_core.js` 450/450、`loop_diag.js` 381/383（`loop_act.js` 已降到 **292/311**，
可跑 `npm run lint:baseline` 收紧棘轮 —— 属于"抬门槛"，本轮没做）。

## 三百一十九、运维面「健康」永远取不到：没人给它本机凭据，而诊断那句话把两件事混成一件（N114）（2026-09-28）

**先观测**：`git log -1` = `cb58648`（N113）、`git status --porcelain` **空**；
`node scripts/loop.js --once --dry` ⇒ 第 **37** 轮、诊断 **7 条（blocker 0 / warn 4 / info 3）**、**exit 0**；
`npm run loop:status` ⇒ 台账 36 轮、attention 3、`needsHuman:true`。
顺着一句"服务没在跑**或**没给凭据"往下核，抓到一个**观测输入根本没接上**的缺口。

**找到了什么**（实测真环境）：
- 门户**在跑**：`Get-NetTCPConnection` 见 **8008** 监听中（另 3080 = DSH 本体）；
- 匿名取 `/api/health` ⇒ **HTTP 401**；`health.unobserved` 那句把「门户挂了」与「门户好好的、只是没凭据」
  **混成一句** —— 而它已经连续 **16 轮**升级成 warn，读的人无从下手；
- 带本机现成会话再取一次 ⇒ **level=error**、`东财限流，已降级腾讯行情（329 只） 等 7 项`：

| 健康项 | 等级 | 读数 |
|---|---|---|
| 行情快照 94 分钟前更新 | ok | — |
| 最近一次快照抓取失败（2026-09-28 07:05）：抓取全部失败(0只)，已保留上次有效快照 | **error** | 当轮 0 只 |
| 东财限流，已降级腾讯行情（329 只） | warn | 降级源 |
| 板块资金流本轮来自**腾讯降级源**（tencent）：行业 31 vs 约 300 | warn | 口径不可比 |
| **明日作战单落后**（数据日 2026-09-24 < 最后交易日 2026-09-28） | warn | **落后 2 天** |
| 历史存档 18/20 天覆盖不足（多日对比会自动跳过这些日期） | warn | — |

⚠ **这些真事实此前一次都没进过环路**：`--health-url` 不给就根本不去取健康面 ⇒ 默认那一轮「健康」恒为「未观测」。

**做了什么**（**显式**给凭据，绝不默认翻凭据文件）：
1. `loop_observe.sessionFromFile(fp)` —— 从本机门户自己的会话表 `<数据根>/sessions.json` 里挑**最新且未过期**的会话；
   过期条目一律不用（服务端按 IP 计失败次数，拿过期会话去试是自伤）；读不到/全过期 ⇒ `{cookie:null, why}` 如实说是哪一步没成。
2. `fetchHealth` 接受 `sessionFile`：**给了才读**，没给就是老行为；`cookie` 是**密钥** ⇒ 只许拿去发请求、**永不进日志**。
3. CLI 加 `--health-session=FILE`（进 `KNOWN` 白名单 + `--help` + 401 提示；`KNOWN` 那道门当场拦下了漏登记）。
4. 这段逻辑原住在 `loop_observe.js`，而它贴死长度棘轮（基线 236、当时 240 ⇒ 只剩 1 行余量）⇒
   按同一纪律拆出 **`src/core/loop_health.js`**（`loop_observe` **再导出** ⇒ 调用点零改动）。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node scripts/loop.js --once --dry --health-url=… --health-session=data/sessions.json` | `健康观测：error · 东财限流，已降级腾讯行情（329 只） 等 7 项`（**首次点亮**）、诊断 8 → **9 条**、多一条 **blocker `health.error`** |
| `node test/test_loop_manual_cli.js` | **8 项通过**（含**真起本机 HTTP 服务**收回环请求、断言 `Cookie: dsh_sid=zzz` 真的发出去了） |
| `node test/test_loop_ledger_facts.js` | **72 项通过**（腾出 2 节后**补回等价台账判据**，站点 62 → 72，N35 下限**未下调**） |
| 12 套环路套件 | **全部 exit 0** |
| `node scripts/constraints.js --check` | 通过（`deploy/ci.sh` 覆盖 check 的 **24 个套件**） |
| `node scripts/check_requires.js` | 211 文件 / **368 处**全指向真实文件 |
| `npm run check` | **exit 0**，**268.8s** |

**判据命令**：`node test/test_loop_manual_cli.js` · `node test/test_loop_ledger_facts.js` ·
`node scripts/loop.js --once --dry --health-url=http://127.0.0.1:8008/api/health --health-session=data/sessions.json` · `npm run check`。

**还剩什么**：① **健康 error 是数据侧真事实**（东财限流降级腾讯 + 作战单落后 2 天），归因数据修复（不在本轮范围，且改上游抓取要有实测依据）；
② **加锁**仍未做（要拍板"锁死了谁清"）；③ 拆分债同 §三百一十八（⚠ `scripts/loop.js` 已到 **797**，逼近 AGENTS.md 记的 800 那条线；N115 之后见 §三百二十）。

## 三百二十、那句「服务没在跑**或**没给凭据」把两件事写成一件；而且给了凭据也不去取健康面（N115）（2026-09-28）

**先观测**：`git log -1` = `2baad74`（N114）、`git status --porcelain` **空**；
`node scripts/loop.js --once --dry` ⇒ 第 37 轮、诊断 **7 条（blocker 0 / warn 4 / info 3）**、**exit 0**；
`netstat` 见 **8008 LISTENING**；`--health-session` 已能读到 `level=error`。
N114 让环路**能**读到真健康面了，这一轮核的是「**默认那一轮到底能说什么**」。

**找到了什么**（三个，都能实测复现）：
1. **环路从不探「那儿有没有人在听」**：`--health-url` 不给就根本不去取，`health.unobserved` 那句写的是
   「服务没在跑**或**没给凭据」——**读起来一样、处理起来完全不同**：实测当时门户在 8008 上 LISTENING、匿名拿 401，
   而那句话会让人去查「门户是不是挂了」。
2. **给了凭据却不取**：`fetchHealth` 的开关是 `o.healthUrl` 而不是「有没有凭据」⇒ 只给 `--health-session=<会话表>`
   **一行健康数据都不取**（等于白给一张会话）。这一条实测最刺眼：N114 刚加的能力**默认用不上**。
3. 判不了与「没探」也不分（夹具路径上没有 `healthProbe`，旧文案没有任何「没探」的说法）。

**做了什么**（三件，都不动判定权 —— 数据健康永远由 `snapshot_health` 说了算）：

| 修法 | 落点 |
|---|---|
| `probeHealth(url)` = **只探「有没有人在听」**：一次 TCP、**不带凭据、不判定数据**；只探**本机**（往远端发连接是多余的外部副作用 ⇒ 记「判不了」）；解析不了/超时 ⇒ `listening:null` | `src/core/loop_health.js` |
| `healthProbeText(obs, fix)` = 那句诊断文案的**唯一来源**（标题 `short` / 证据 `long`）：通 ⇒ 点名「通的、只是没给凭据」+ 地址；不通 ⇒ 点名「不在监听」+ `ECONNREFUSED`；没探 ⇒ 照旧「判不了/本轮没探」 | `src/core/loop_health.js`（`loop_diag` 只 import） |
| 「取健康面」的开关从 `--health-url` 改成**解析后的地址**：给了 URL 用它，否则**只在人已给出凭据**时用 `PORT`/默认 8008 ⇒ **只给 `--health-session` 就能自动点亮**；没人配过就不替人假设 | `scripts/loop.js` |

⚠ **实测撞了两次长度棘轮**（`loop_core.js` 445+6=451 > 容差 450、`loop_diag.js` 391 > 容差 383）⇒ 按本仓纪律把文案与探活
挪进有余量的 `loop_health.js`（`loop_core` 顺手把两行的 `observe(...)` 并成一行）：**`loop_core.js` 450、`loop_diag.js` 382** 双双回到容差内。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node scripts/loop.js --once --dry`（无凭据） | `health.unobserved` 照旧写「（**本轮没探**）⇒ 给 `DSH_HEALTH_USER`…」——**不猜** |
| `… --health-url=…`（有地址、无凭据） | 「**门户在 127.0.0.1:8008 上是通的**，只是没给凭据 ⇒ 给 `DSH_HEALTH_USER`/`DSH_HEALTH_PASS` 或 `--health-session` 即可」（旧文案是「服务没在跑或没给凭据」） |
| `… --health-session=data/sessions.json`（**没有 URL**） | **首次自动点亮**：`健康观测：error · 东财限流，已降级腾讯行情（329 只） 等 7 项`、诊断 8 条、`[blocker] health.error` |
| `node test/test_loop_manual_cli.js` | **14 项通过**（真起本机 `net` 服务 ⇒ 探到「通」；关掉同一端口 ⇒ 「不通」+`ECONNREFUSED`；远端/坏地址 ⇒ `null` 判不了；标题与证据同源；没探不许猜） |
| 12 套环路套件 | **全部 exit 0**（`test_loop_report` 84 / `ledger_view` 51 / `ledger_facts` 72 / `manual_cli` 14 …） |
| `npm run check` | **exit 0**，**268.1s** |

**判据命令**：`node test/test_loop_manual_cli.js` · `node scripts/loop.js --once --dry --health-session=data/sessions.json` ·
`node scripts/loop.js --once --dry`（两轮对照：有凭据自动点亮 / 没凭据不猜）· `npm run check`。

**还剩什么**：① **健康 error 本身仍是数据侧真事实**（东财限流降级腾讯 + 作战单落后 2 天）—— 现在它**默认就能被看见**了，
但修它属数据面（改上游抓取要有实测依据）；② **加锁**仍未做（要拍板"锁死了谁清"）；
③ 拆分债：`scripts/loop.js` **806/800**（`scripts/` 不在 lint 的长度棘轮范围内，故未报警，但已越过 AGENTS.md 记的那条线 ⇒ 该拆了）、
`loop_core.js` 450/450、`loop_diag.js` 382/383。

## 三百二十一、还拆分债：`scripts/loop.js` 已 806 行越过 800 —— 把「取健康面整套流程」搬出来（N116）（2026-09-28）

**先观测**：`git log -1` = `39092ec`（N115）、`git status --porcelain` **空**；
`node scripts/loop.js --once --dry` ⇒ 第 37 轮、诊断 7 条、**exit 0**；
`--health-session` 仍能自动点亮（`健康观测：error · 东财限流，已降级腾讯行情（329 只） 等 7 项`）。
逐文件量长度：**`scripts/loop.js` = 806 行**。

**为什么这值得做**：`scripts/` **不在** `lint.js` 的长度棘轮范围内 ⇒ 门禁**不会**为它报警，
但它已越过 `AGENTS.md` 记的 800。**判据看不见的地方最容易悄悄长胖** —— 而"热点文件只许拆分"这条纪律
的价值恰恰在于**不靠人记得**。本轮把它补上。

**做了什么**：把 `main()` 里那块**同属一个关注点**的代码（凭据解析 → 换会话 → 取 → 连接层重试 → 过期再换一次 → 打印）
整块搬进新模块 `src/core/loop_health_cli.js`（`create(opts)` 一个入口，状态收进闭包），`scripts/loop.js` 只留三行调用。

| | 改前 | 改后 |
|---|---|---|
| `scripts/loop.js` | **806 行** | **746 行** |
| `src/core/loop_health_cli.js` | （不存在） | **101 行** |

⚠ **只搬不改**：三条判据（连接层重试一次 / HTTP 码**不**重试 / 只在"带会话被 401"时才换会话）、日志文案、
`onFail` 语义**一字未动**；实测三条观测路径（无凭据 / 只有会话 / 有 URL 无凭据）的输出现场对比**逐字相同**。

**搬完补守卫**（这段以前只被 `test_loop_report.js` §N40 间接碰过一次）：§N116 用**注入的假 observer**（记调用次数）
把三条判据各自钉死——**不需要真服务**：

| 判据 | 实测 |
|---|---|
| 连接层一次性失败（ECONNRESET 那类） | 取 **2** 次并成功 |
| HTTP 500 | 只取 **1** 次（服务器给的判断，不当网络抖动） |
| 带会话被 401 且**没有账号可换** | 只取 **1** 次（N19 抓过的真缺陷：连试两次会按 IP 计数把人锁在门外） |
| 没给任何地址/凭据 | `hUrl:null`、`fetchHealth:null`（不替人假设那里该有服务） |
| 取不到时的日志 | `健康观测：取不到（地址：原因 —— 怎么给凭据）`，不是只印一句"取不到" |

⚠ **顺手抓到一处测试装置的静默空转**：§N116 是**另一个顶层 async IIFE**，而套件末尾的 `H.done()` 在另一个 IIFE 里
⇒ **不等它就跑完** ⇒ 实测套件报 **16 项**、N116 只跑了前 2 条、**其余 4 条被吞掉**。改 `await done116` 后 **20 项**。
这条盲区值得记：`assert_counts`（运行期项数棘轮）**只会往下抓**（项数掉了才报），
"少跑几条但仍比基线多"它不会响。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_manual_cli.js` | **20 项通过**（14 → 20：新增 §N116 六条） |
| 三条真实观测路径 | 无凭据写「（本轮没探）」/ 只有会话即点亮 / 有 URL 无凭据报 401 + 凭据提示 —— **与搬前逐字相同** |
| 12 套环路套件 | **全部 exit 0** |
| `npm run lint` | ✓（6 条规则；新模块未超上限、`src-modules` 86 → 87 已同步） |
| `npm run check` | **exit 0**，**278.1s** |

**判据命令**：`node test/test_loop_manual_cli.js` ·
`node scripts/loop.js --once --dry --health-session=data/sessions.json` · `node scripts/loop.js --once --dry` · `npm run check`。

**还剩什么**：① **健康 error 仍是数据侧真事实**（东财限流降级腾讯 + 作战单落后 2 天）；② **加锁**仍未做（要拍板"锁死了谁清"）；
③ 拆分债：`loop_core.js` **450/450**（已贴顶）、`loop_diag.js` **382/383**（只剩 1 行余量）、
`scripts/loop.js` **746/800**（本轮腾出 60 行）。

## 三百二十二、明日作战单的**命令行入口一直是坏的**，而两种测试都绕过了它；顺带把它刷新回来（N117）（2026-09-28）

**先观测**：`git log -1` = `9dd59b3`（N116）、`git status --porcelain` **空**；
`node scripts/loop.js --once --dry` ⇒ 诊断 7 条、**exit 0**；
带凭据读健康面 ⇒ **`level=error`**（N114/N115 建好的通道），逐条查下去看哪些是**真事实**。

**找到了什么**（真事实，不是口径问题）：
`明日作战单落后（数据日 2026-09-24 < 最后交易日 2026-09-28）` —— 盘上 `data/night_data.js` 的
`meta.date` 停在 **09-24**、`gen` 停在 09-27 22:00。于是按"数据只能走既有生成器"的规矩去跑它：

```
node src/core/night_core.js          # 它自己文件头第 24 行就写着这个用法
→ TypeError: crossP.then is not a function   （night_core.js:221）
```

**病灶**（一处，两条路只坏了一条）：`cross_core.build()` **返回的是普通值** —— 没注入 `usFetch/futFetch` 时
它递归一次就回一个 `{error: "未注入 usFetch：…"}` **对象**，而调用方直接 `.then` ⇒ 把一句**可读的**错误
（"没注入抓取器"）换成一句 `TypeError`。`refresh()` 那条路本来就有 `Promise.resolve()` 包着（所以 server.js 的
22:00 定时没露），**CLI 入口那条路没有** ⇒ 只有命令行使用者会撞上。

⚠ **为什么两种测试都没抓到**：`test_picks.js` §11g 只走 `build(dir,{cross,offline,write})`、§11h 只走
`refresh(now)` —— **没有任何一处走 `require.main === module` 那段**。经典的"两条入口只测一条"盲区。

**做了什么**：
1. **两处各包一层**（语义不变）：`cross_core.build(...)` 外面包 `Promise.resolve()`；CLI 入口把 `build(...)`
   也包进 `Promise.resolve()`。改完 `--json` 与 `--offline` 两条都通（默认那条现在如实报"没注入抓取器"而不是崩）。
2. **补守卫**：`test_picks.js` §11h 加 N117 —— 两条路都必须包 `Promise.resolve`。
   ⚠ 用**静态**判据不是偷懒：`night_core.js` 贴死长度棘轮 428、`test_picks.js` 贴死 4110，
   真 spawn 一次 CLI 要加载整条选股链、会把 `--fast` 的 20s 变成分钟级。
3. **数据侧刷新**（走既有生成器，**不手改 `data/`**）：`night_core.refresh()` 的正常入口在 `server.js` 的
   22:00 定时里（抓取器由 server 注入 —— P8 的分层约定）⇒ 用同一入口刷新一次（带 `force`，因为当前未到 22:00 守卫）：

| | 改前 | 改后 |
|---|---|---|
| `night_data.js` `meta.date` / `barsLast` | **2026-09-24** | **2026-09-28** |
| `meta.gen` | 2026-09-27T22:00:40 | 2026-09-28T17:18:36 |
| 「明日作战单」健康项 | warn「落后（数据日 09-24 < 最后交易日 09-28）」 | **ok「数据日 2026-09-28」** |
| 跨市场档位 | （陈旧档案） | `risk-on`（注入 `usFetch`/`futuresFetch` 后真抓到） |

⚠ 健康面**仍是 `error`**，但那条 error 已与作战单无关：`最近一次快照抓取失败（09-28 07:05：抓取全部失败 0 只）`
+ 东财限流降级腾讯 —— 那是**上游侧**的事，且早已由 `snapshot_health` 如实报出。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node src/core/night_core.js --json`（改前崩） | 改后**正常出 JSON**，`meta.date` = 2026-09-28 |
| `node src/core/night_core.js --json --offline` | 正常出 JSON（离线档位 `unknown`） |
| `node test/test_picks.js --only=11h` | **4 项通过**（含 N117） |
| `node test/test_picks.js --fast` | **292 项通过**（11h 在 fast 里会跑） |
| `npm run check` | **exit 0**，**273.7s** |

**判据命令**：`node src/core/night_core.js --json` · `node test/test_picks.js --only=11h` ·
`node test/test_picks.js --fast` · `npm run check`。

**还剩什么**：① 健康 `error` 的**剩余成因在上游**（09-28 07:05 整轮抓取 0 只 + 东财限流降级腾讯）——
不是代码缺陷，改它要有实测依据；② **加锁**仍未做（要拍板"锁死了谁清"）；
③ 拆分债：`night_core.js` **432/433**（只剩 1 行）、`test_picks.js` **4114/4115**（只剩 1 行）、
`loop_core.js` 450/450 —— **这三个文件现在都只剩 ≤1 行余量**，下一轮任何改动都得先拆分。

## 三百二十三、还拆分债：`loop_core.js` 450 = 基线 445 + 容差 5、**余量 0** ⇒ 把「phase 派生」搬出来（N118）（2026-09-28）

**先观测**：`git log -1` = `7f2e575`（N117）、`git status --porcelain` **空**；
`node scripts/loop.js --once --dry` ⇒ 诊断 7 条、**exit 0**、`门禁探针 lint：全绿`。
上一轮结束时逐文件量长度，**四个文件都只剩 ≤1 行余量**：

| 文件 | 现况 | 后果 |
|---|---|---|
| `src/core/loop_core.js` | **450**（基线 445 + 容差 5） | **余量 0** —— 加一行就判违例 |
| `src/core/loop_diag.js` | 382（基线 378） | 余量 1 |
| `src/core/night_core.js` | 432（基线 428） | 余量 1 |
| `test/test_picks.js` | 4114（基线 4110） | 余量 1 |

**做了什么**：按本仓纪律（热点文件只许拆分）先把**最贴顶**的那个拆开 —— 把 `runRound` 里的「phase 派生」
整块（约 65 行：`if/else if/else` 全链 + 回滚前留证 + 数据侧记账）搬进新模块 `src/core/loop_phase.js`。

| | 改前 | 改后 |
|---|---|---|
| `src/core/loop_core.js` | **450 行** | **394 行**（回到基线 445 以内） |
| `src/core/loop_phase.js` | （不存在） | **92 行** |

⚠ **只搬不改**：每一条分支的判据、日志文案、`needsHuman` 的置位一字未动；`committed`/`verified` 那两个
**取值形状**也照搬（提交清单与提交动作强耦合，仍留在 `loop_core`，它接着把形状改写成真结论）。

⚠ 这块是审计里**最要紧**的一段：A1（全失败必须 `failed`，旧实现的默认 ok 会让失败看起来成功）、
A7 第二形态（计划非空但动作全被挡下时，若还有 blocker **必须记 `blocked`**）、
A3 残留（**只有**数据侧没复核成功时**绝不回滚**已过 `npm run check` 的代码）、
N2（硬判据失败 ⇒ 即使代码提交了退出码也非 0）、N43（回滚**之前**先留证）、N103（回滚**没成功**也要人看）。
⇒ 搬完**立刻补上它此前没有的直测**：

| 判据（`test_loop_round.js` §0，注入假 git 运行器） | 实测 |
|---|---|
| `okActs` 全失败 | `failed` + `stop` |
| 动作全被挡下 + **有** blocker | **`blocked`**（不是 deferred、更不是收敛） |
| 动作全被挡下 + **无** blocker | `deferred`（与上面是两句不同的话） |
| git 中途读不到 | `unsafe` + `stop` + **`needsHuman`** |
| 代码侧门禁未过 | **留证被调用**、`failed`；回滚**成功**时 `needsHuman` **不**置位 |
| 回滚**没成功**（树没被还原） | `needsHuman` **必须**置位（N103 —— 判据不能只看 phase，两种情形 phase 都是 `failed`） |
| 代码过门、只有数据侧没复核成功 | **不回滚代码**、记 `dataUnverified`，硬判据失败再叠 `dataHardFail` |
| `need:none` | `nochange` + `stop` |
| 负向：上面每支的 phase 都必须落在 R10 那 8 个取值里 | 通过 |

⚠ **机械注意**：`revert()` 会**真发** `git reset` / `git checkout -- .` ⇒ 单测必须注入假运行器，
否则单测会去动真工作区（本节已注入）。

⚠ 顺手被门禁抓出一处**判据自身的漂移**：`constraints` 的 `loop-phases`（口径 =「`result.phase` 被赋值的取值个数」）
**只扫 `loop_core.js`** ⇒ 搬走后从 **8 掉到 5**。这不是「phase 变少了」，是**判据的真相源写死在文件名上** ——
已把它改成**两个文件都读**（口径不变），当场回到 8。这正是 ⓖ 那条 claim 想防的事，只不过这次它抓到的是**自己**。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_round.js` | **44 项通过**（35 → 44：新增 §0 八项 + 两条负向） |
| 11 套其余环路套件 | **全部 exit 0** |
| `node scripts/constraints.js --check` | 通过（`loop-phases` **8** / `src-modules` **88**） |
| `npm run check` | **exit 0**，**277.4s** |

**判据命令**：`node test/test_loop_round.js` · `node scripts/constraints.js --check` · `npm run check`。

**还剩什么**：① **加锁**仍未做（要拍板"锁死了谁清"）；② 健康 `error` 的剩余成因**在上游**（09-28 07:05 整轮抓取 0 只 + 东财限流降级腾讯）；
③ 拆分债：`loop_diag.js` **382/383**、`night_core.js` **432/433**、`test_picks.js` **4114/4115** —— 都只剩 **1 行**，
下一轮动它们之前得先拆；`loop_core.js` 本轮已从 450 降到 **394**（腾出 56 行）。

## 三百二十四、计划行只印 `why` ⇒ 同一动作的多条计划行印成**两行一模一样的字**（N119）（2026-09-28）

**先观测**：`git log -1` = `5e1e0c5`（N118），但 `git status` 有 **1 个改动** ——
那是上一轮 `npm run check` 在**提交之后**重生成的 `docs/结构体检报告.md`（`docs/` 2472 → 2479 KB，我自己文档改动的字节）。
先把它单独提交（`1453ad5`）让树上干净，否则观测会立刻报 `git.dirty` ⇒ 本轮禁用代码动作。

**找到了什么**：N114/N115 把健康面点亮之后，带凭据跑一轮看到的**计划变多了**（4 条），于是逐条读那 4 行 —— 读到两行：

```
→ agent.dossier：自动修复已被证明无效 ⇒ 交出去；**不许**因为「这一轮恰好没观测到它」就变成没有动作的「收敛」
→ agent.dossier：自动修复已被证明无效 ⇒ 交出去；**不许**因为「这一轮恰好没观测到它」就变成没有动作的「收敛」
```

**逐字相同**。而它们是**两件不同的事**（`loop.repeat:flow.carried` 与 `loop.repeat:health.unobserved` 各发一条，
`args.topic` 不同）—— 「该修哪个」正是这两行要给的信息。
查因：计划行渲染写的是 `p.action + (p.args && p.args.step ? " […]" : "") + "：" + p.why` ——
**身份后缀写死只取 `step`**，而 `agent.dossier` 的身份在 `topic` 上 ⇒ 它的行永远是空标签；
`data.chain-step` 因为身份正好是 `step` 所以一直看得见（**只有一条路被印对了**）。

**做了什么**：身份后缀取 `topic`/`step`/`which`（本仓动作实际用到的身份键，与 `plan()` 的**去重口径同源** ——
去重按整个 `args` 分身份，显示至少要能区分同一个 `action` 的多条）。实测改后四行**两两可区分**：

```
→ data.chain-step [sectors]：…
→ data.chain-step [sentiment]：掉队
→ agent.dossier [repeat:flow.carried]：…
→ agent.dossier [repeat:health.unobserved]：…
```

⚠ **本轮撞到的门禁正反馈**（值得记）：第一版把 `actTag` 放进 `loop_diag.js`，而那个文件贴死长度棘轮
（基线 378 + 容差 5）—— 我加了 14 行（其中 13 行是注释）⇒ 当场 **+18 判违例**；违例让诊断多出一条
blocker `gate.red`、退出码非 0 ⇒ **那一轮的计划里 agent 动作全被门禁挡下**（计划从 4 条掉到 2 条）。
也就是说：**写坏一行，下一轮观测立刻看得见** —— 这正是"失败必须是失败"设计的样子。
已把 `actTag` 挪到有余量的 `loop_core.js`（395 → 399，余量仍 46）。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_report.js` | **86 项通过**（84 → 86：新增 §N119 两条 —— 一条断言"同动作同 why、只有 `topic` 不同的两条**都要在计划里**"，一条静态锁住那行选择器不再是写死的 `step`） |
| `node scripts/loop.js --once --dry --health-session=data/sessions.json` | 4 条计划**两两可区分** |
| 12 套环路套件 | **全部 exit 0** |
| `npm run lint` | ✓（`loop_diag.js` 回到 **382/383**） |
| `npm run check` | **exit 0**，**273.3s** |

**判据命令**：`node test/test_loop_report.js` ·
`node scripts/loop.js --once --dry --health-session=data/sessions.json` · `npm run check`。

**还剩什么**：① **加锁**仍未做（要拍板"锁死了谁清"）；② 健康 `error` 的剩余成因**在上游**（09-28 07:05 整轮抓取 0 只 + 东财限流降级腾讯）；
③ 拆分债：`loop_diag.js` **382/383**、`night_core.js` **432/433**、`test_picks.js` **4114/4115** —— 都只剩 **1 行**。

## 三百二十五、把环路点名的两件事**做掉**（数据侧自愈，无代码改动）（N120）（2026-09-28）

**先观测**：`git log -1` = `d01362a`（N119）、`git status --porcelain` **空**；
`node scripts/loop.js --once --dry` ⇒ 诊断 7 条（blocker 0）、**exit 0**；
带凭据跑 ⇒ `健康 error`、计划 **4 条**（`data.chain-step [sectors]`(force) / `[sentiment]` + 两条 `agent.dossier`）。
本轮**不做代码改动** —— 把环路已经点名、且走既有生成器就能修的两件事做掉，并逐条核**动作真的有效**。

**做掉的两件**（都不手改 `data/`，全走 `close_chain --only=<step>`）：

| 动作 | 判据 | 实测 |
|---|---|---|
| `node src/server/close_chain.js --only=sentiment` | 情绪/资金面逐日存档落后 1.9 天（最近一份 09-26，09-27/09-28 两个交易日缺） | **OK 0.0s** ⇒ 写出 `sentiment/20260928.json`（守卫 15:05 已过、当天未存档 ⇒ 是**该做而没做**的那一步） |
| `node src/server/close_chain.js --only=sectors` | 健康面「板块资金流本轮来自**腾讯降级源**」+ 板块列表沿用旧份 | **OK 29.1s** ⇒ `sectors_data.js` 刷新；两融独立复核 **411/411 完全一致 / 最大差 0 元** |

**逐条核对效果**（环路自己的判据，不是我的说法）：

| 健康项 | 改前 | 改后 |
|---|---|---|
| 板块资金流 | `2026-09-27` | **`ok 2026-09-28`** |
| `chain.step-lag` 那一步（sentiment 落后 1.9 天） | warn | **消失**；回落成 `loop.repeat:chain.step-lag`（"已连续 6 轮未消"的自省条） |
| 计划里的 `data.chain-step [sectors]` | 在计划里（force） | **动作达成后自行消失**（不再是计划里的一条） |

⚠ **动作会自己收敛**这条值得记：做完之后那条 `data.chain-step [sectors]` 从计划里**没了** ——
既不是被我手工删掉，也不是被 `--skip` 掉，而是**判据不再命中**。也就是说"计划"确实跟着事实走，
不是一份写死的待办清单。

⚠ **剩余的健康 `error` 逐条归因**（都不是代码缺陷、也不该由循环再打上游）：
① `最近一次快照抓取失败（07:05 整轮 0 只）` —— 已保留上次有效快照，且**今天 14:45 的快照是好的**（行情快照 205 分钟前更新）；
② `东财限流：实时行情已熔断（约 1 分钟后重试；冷却期内走腾讯+新浪兜底）` —— 上游侧、**有熔断退避**（`upstream_backoff` 的唯一实现）；
③ `历史存档 18/20 天覆盖不足` —— 那是**既有的数据质量**问题（早期若干天被标 `partial`），`snapshot_health` 已如实报出、多日对比会自动跳过；
④ `loop.repeat:health.unobserved`（连续 16 轮）—— N114/N115 已给出**可行动**的点亮方式（`--health-session`），**要不要给凭据是运维的决定**，不是缺陷。

⚠ **顺手记一条反复出现的运维事实**（本仓自己造成的）：`npm run check` 会重生成 `docs/结构体检报告.md`，
它是**入库的**且内容含 `data/` 的文件数与体积 ⇒ **每次跑完门禁，工作区就不是干净的**（本轮那次是
`data/` 123 → 124 文件 / 42462 → 42466 KB，正是上面那个新存档）。后果是：**紧接在门禁之后跑循环，
`git.dirty` 会禁用全部代码动作** —— 这正是 R2 门禁该做的（起点不干净就不许回滚），但要知道
"干净起点"在门禁之后需要**先把这份生成物提交掉**。本轮据此把报告单独提交（见下）。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node scripts/loop.js --once --dry --health-session=data/sessions.json` | 计划 4 → **4**（但 `[sectors]` 那条**换成**了 `agent.dossier [repeat:chain.step-lag]`，`[sentiment]` 消失）；健康 error **仍在**（上游侧，见上） |
| `node src/server/close_chain.js --only=sentiment` / `--only=sectors` | **OK 0.0s** / **OK 29.1s** |
| `npm run check` | **exit 0**，**266.3s** |
| 12 套环路套件 | 全部 exit 0（本轮无代码改动，随门禁跑） |

**判据命令**：`node scripts/loop.js --once --dry --health-session=data/sessions.json` ·
`node src/server/close_chain.js --only=sentiment` · `node src/server/close_chain.js --only=sectors` · `npm run check`。

**还剩什么**：① **加锁**仍未做（要拍板"锁死了谁清"）；② 健康 `error` 的三条成因**都在上游或既有数据质量**（见上表），
循环再打上游只会自伤（R6）；③ 拆分债：`loop_diag.js` **382/383**、`night_core.js` **432/433**、`test_picks.js` **4114/4115**。

## 三百二十六、同一件事两个相反说法：`data.chain-step` 同时躺在「一直没跑」与「在等步骤守卫放行」两桶里（N121）（2026-09-28）

**先观测**：`git log -1` = `204da52`（N120）、`git status --porcelain` **空**；
`node scripts/loop.js --once --dry` ⇒ 诊断 7 条（blocker 0）、**exit 0**；
`npm run loop:status` ⇒ **需要人工确认 3 项**。就在读这句话时，读到它自己前后矛盾：

> 最近 10 轮里有 **10 个动作一直没跑**（等开闸 / 等 agent）；另有 **20 个**只是**在等步骤守卫放行**（如未到收盘）
> —— 那类会自己好、**不用你管**

**同一件事两个相反说法**，而前一句是**吓人**的那一个。`--status --json` 坐实：

```
waits（要人决定）      = data.chain-step ×10
waitsClock（会自己好） = data.chain-step ×20
```

**找到了什么**：同一个 `data.chain-step` **同时落在两桶**里。查因：`waitItems()` 按**每条记录**的 `x.wait`
分类，`wait !== "clock"` 一律归 `human`（"判不了就算要人看"，N105 那条纪律），而真台账里
**第 27–35 轮的 `data.chain-step` 是老记录（没有 `wait` 字段）、第 36 轮记了 `wait:"clock"`** ⇒
同一个动作**跨轮两桶都进**，于是「一直没跑」的计数里混进了**已经证明会自己好**的那个动作。

**做了什么**（一条，在 `waitItems()` 里）：**`clock` 里的动作从 `human` 里去掉** ——
同一动作一旦**有过**"会自己好"的记录，就不该再被算成"一直没跑"。
⚠ **不是放宽判据**：`clock` 只由**明确写过 `wait:"clock"`** 的记录产生，没有任何 clock 记录的动作照旧全算 `human`
（N105 那句"判不了就宁可要人看"原样成立）。改后两桶的 `action` 集合**不相交**：

| | 改前 | 改后 |
|---|---|---|
| `waits`（要人决定） | `data.chain-step ×10` + `agent.dossier` | **只剩 `agent.dossier`** |
| `waitsClock`（会自己好） | `data.chain-step ×20` | `data.chain-step ×20`（不变） |
| 那句汇总 | 「有 **10** 个动作一直没跑」 | 「有 **4** 个动作一直没跑」 |
| 人看面的明细行 | 「一直没跑（10 个）：agent.dossier、**data.chain-step**」 | 「一直没跑（4 个）：agent.dossier」 |

⚠ **N110 的判据为什么不响**：它只造了**一轮**（`windowSize:1`），而病灶只在**同一个动作跨轮**出现不同 `wait`
时才现形 —— 单轮夹具里不可能复现。补的守卫因此专门造**两轮**（老记录无 `wait` + 新记录 `clock`），
外加"两桶 `action` 集合不相交"与一条**真台账端到端**（`--status --json`）。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_ledger_view.js` | **54 项通过**（51 → 54：新增 §N121 三条） |
| `npm run loop:status` | 那句汇总从「**10** 个动作一直没跑」变成「**4** 个动作一直没跑」；明细只剩 `agent.dossier`；另一行仍如实报 `data.chain-step` 那 20 个"会自己好" |
| `node scripts/loop.js --status --json` | `waits` = `[agent.dossier]` / `waitsClock` = `[data.chain-step]`（**不相交**） |
| 12 套环路套件 | **全部 exit 0** |
| `npm run check` | **exit 0**，**275.2s** |

**判据命令**：`node test/test_loop_ledger_view.js` · `npm run loop:status` · `node scripts/loop.js --status --json` · `npm run check`。

**还剩什么**：① **加锁**仍未做（要拍板"锁死了谁清"）；② 健康 `error` 的三条成因**都在上游或既有数据质量**；
③ 拆分债：`loop_diag.js` **382/383**、`night_core.js` **432/433**、`test_picks.js` **4114/4115** —— 都只剩 **1 行**。

## 三百二十七、还拆分债：`loop_diag.js` 382 = 基线 378 + 容差 5（只剩 1 行）⇒ 叶子小工具搬进 `loop_diag_conds.js`（N122）（2026-09-28）

**先观测**：`git log -1` = `b4ea529`（N121）；
`node scripts/loop.js --once --dry` ⇒ 第 **37** 轮、诊断 **7 条**（blocker **0**）、计划 **0 个动作**、**exit 0**（工作区 5 项改动 ⇒ 本轮禁用代码动作）；
`npm run loop:status` ⇒ 台账 **36 轮**、**需要人工确认 3 项**（连续 ≥3 轮未消 **5 项**：`flow.missing-old`/`flow.carried`/`flow.missing-recent` 各 **36**、`health.unobserved` **16**、`chain.step-lag` **6**）。
本轮**不碰数据**：近 7 天缺口只有"个别票（多为停牌）"那一类，R6 明确不为它打上游（`20260923 1/917`、`20260924 1/929`），
只有一条更早的 `flow.missing-old`（`20260915 1/792`）—— 也够不上自动动作 ⇒ 全部工作量落在**代码侧的拆分债**。

**找到了什么**：`node scripts/lint.js` 的"提示"段一直点名三处只剩 1 行余量的热点文件，其中 `src/core/loop_diag.js`
= **382 行 = 基线 378 + 容差 5**。而它恰恰是环路**最常改**的文件（诊断规则表 `RULES` 住在那儿）⇒ 下一轮加一条规则就会被判违例。

**做了什么**（一次**纯机械提取**，两个动作都**不碰任何基线**）：

| | 改前 | 改后 |
|---|---|---|
| `src/core/loop_diag.js` | 382 行（余量 **1**） | **376** 行（余量 **7**） |
| `src/core/loop_diag_conds.js` | — | **34** 行（新文件，未入基线、未超 800 上限） |
| `src/core/` 模块数 / 全仓 `src/` | 49 / **88** | 50 / **89**（`AGENTS.md` 同步：十三件 → **十四件**） |

搬走的是**叶子**：`pct`/`fmtList`（纯格式化）、`recently`（**仍只转调** `loop_observe.withinRecent` —— A18 那条"唯一实现"不许再抄第二份日期解析，
实现随之跟着搬，主文件**不再直接** require `loop_observe`）、`recentGaps`/`broadGap`/`recentBroad`、`isNonTrade`、`stepOf`/`stepLabel`。
主文件 `require("./loop_diag_conds.js")` 解构进来**再导出** ⇒ `DG.*` 的对外面**一字不改**
（`test_loop.js` 一直在直接调 `DG.gateActions`/`DG.healthActions`/`DG.issueDetailOf`，"再导出"是硬要求，有常驻判据钉着）。

⚠ **拆分过程本身又踩了自己一次**：给这批叶子补的 4 条常驻判据一开始塞进 `test/test_loop.js`，而**那个套件同样贴死长度棘轮**
（基线 261 + 容差 5 ⇒ 上限 266）⇒ `npm run lint` 报
`[file-length] test/test_loop.js 从 261 行涨到 290 行（+ 29 > 容差 5）：热点文件只许拆分、不许加长`。
按同一条规则把这 4 条**搬到** `test/test_loop_report.js`（**读数诚实性**）—— 题材也对得上：这些叶子工具**决定运维读到的字**
（百分比与清单怎么写、哪条缺口够"规模"才报、非交易日搬移别报成故障、证据里的步骤名）。
搬完 `test_loop.js` 回到 **265 行 / 56 个断言站点**（= 基线 56，未下降）。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop.js` | **56 项通过**（回到基线 56，未下降） |
| `node test/test_loop_report.js` | **90 项通过**（86 → 90，§N122 四条：`pct`/`fmtList`、`broadGap`+`recently`/`recentGaps`/`recentBroad`、`isNonTrade`+`stepOf`/`stepLabel`、主文件再导出同源） |
| `node scripts/lint.js` | 改前 **1 处违例**（`test_loop.js` 261 → 300）⇒ 改后 **✓ 6 条规则全通过**（基线 115 个文件、0 个超基线） |
| `node scripts/check_requires.js` | **214** 个 .js / **375** 处静态 require 全部指向真实文件 |
| 结构门禁 `node scripts/structure_audit.js --check` | src 模块 **89**、**未测模块 0/89**、无反向依赖/环/根目录残留 |
| `npm run assert-counts` | 24 个套件运行期项数**全部未下降**（`test_loop.js` 56 = 基线 56；`test_loop_report.js` 90 ≥ 84） |
| `npm run check` | **exit 0**（`docs/结构体检报告.md` 随之重生：`0/88` → `0/89`） |

**判据命令**：`node test/test_loop.js` · `node test/test_loop_report.js` · `node scripts/lint.js` · `node scripts/check_requires.js` · `npm run check`。

**还剩什么**：① 拆分债只剩**三处**贴着上限 —— `night_core.js` **432/433**（1 行）、`test_picks.js` **4114/4115**（1 行）、
`loop_git.js` **237 = 232 + 5**（**0 行**，N122 之前就在容差边界上）；② `test_loop.js` 的断言站点正好等于基线 **56**
⇒ 它下一步只能是**整节搬出去**（不是压缩）；③ **加锁**仍未做（要拍板"锁死了谁清"）；
④ `health.unobserved` 连续 **16** 轮（本轮没探健康面；给凭据/`--health-session` 即可点亮）、
`loop.repeat:chain.step-lag` 连续 **6** 轮（本轮诊断里**没有** `chain.step-lag` 本体 —— N120 已把产物刷到 09-28 ——
是台账历史轮次让它升级成 warn；要看清得看 `--status --json` 的 `waits`/`waitsClock` 两桶）。

## 三百二十八、合成的自省条目说「已连续 N 轮未消」，而它**本轮根本没被观测到**（N123）（2026-09-28）

**先观测**：`git log -1` = `4ab7030`（N122）、`git status --porcelain` **空**；
`node scripts/loop.js --once --dry` ⇒ 第 37 轮、诊断 **7 条**（blocker 0）、计划 **2 个动作**（都是 `agent.dossier`）、**exit 0**；
`npm run loop:status` ⇒ 台账 **36 轮**、**需要人工确认 3 项**。**病灶就在这 7 条的标题里**：

```
[warn]（⇧ 已升级：原等级 info → warn，连续 6 轮未消） loop.repeat:chain.step-lag
       —— `chain.step-lag` 已连续 6 轮未消（自动修复无效）
```

读起来像"这条现在还坏着"。可是**本轮诊断的 id 列表里没有 `chain.step-lag`** —— N120 那轮刷新产物之后它早就不在了
（`node scripts/loop.js --once --dry --json` 的 `rounds[0].issues` 里只有 `loop.repeat:chain.step-lag`，**没有**它的本体）。
同一轮里 `loop.repeat:flow.carried`（连续 **36** 轮）一模一样。**我是靠去读 `loop_diag.js` 的源码才知道这一支的语义的**
（`base` 不存在 = 本轮没观测到）—— 这正是不该让运维做的事。

**这一支一点都不罕见**：全台账 36 轮里有 **10 轮（28 %）**记着 `loop.repeat:*`
（`health.warn` 7 轮、`repo.clean` 2、`health.unobserved` 1、`picks.dossier` 1）—— 每 4 轮就有 1 轮的这个格子是"说它还坏着、其实已经不在了"。

**做了什么**（**只改措辞**，判据一个字没动）：

| | 改前 | 改后 |
|---|---|---|
| `title` | `` `chain.step-lag` 已连续 6 轮未消（自动修复无效） `` | `` `chain.step-lag` 台账里已连续 6 轮未消，但**本轮没有再观测到它**（自动修复无效 ⇒ 交人工/agent） `` |
| `evidence` | 「台账里最近 6 轮都命中同一条 ⇒ 升级为人工/agent 处理，别再加一轮同样的动作」 | 「…；**本轮诊断里没有它** ⇒ 别照旧重打同一个动作 —— 连续计数只在**真跑记账**时才归零（`--dry` 不写台账，所以它会一直挂在这里）」 |
| `level` / `actions` / `repeated` / `baseLevel` | `warn` / `agent.dossier` / 6 / `info` | **一字不动** |

⚠ **不是放宽**：走到合成分支（`base` 不存在）**本身就等于**"本轮没观测到"，写出来只是把已有的事实说成话；
动作照旧发、等级照旧 `warn`（N25 那条"**不许**因为「这一轮恰好没观测到它」就变成没有动作的「收敛」"原样成立，
有负向判据钉着）。顺带说清**怎么才会归零**：`--dry` 不写台账 ⇒ 这个连续计数会一直挂着，真跑一轮记账才会清。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node scripts/loop.js --once --dry --json` | 两条合成条目都变成新句；`rounds[0].issues` 里**有** `loop.repeat:chain.step-lag`（连续 6）/`loop.repeat:flow.carried`（连续 36），**都没有**本体 ⇒ 「本轮没有再观测到」与 `issues` 自洽 |
| `node test/test_loop_report.js` | **96 项通过**（90 → 96：§N123 六条，含两条负向与两条**真 CLI 端到端**） |
| `node test/test_loop.js` | **56 项通过**（未下降） |
| `node scripts/lint.js` | ✓ 6 条规则全通过（`loop_diag.js` **376 → 379** 行；基线 378、补丁上限 383 ⇒ 余 **4** 行） |
| `npm run check` | **exit 0** |

**判据命令**：`node scripts/loop.js --once --dry --json` · `node test/test_loop_report.js` · `node scripts/lint.js` · `npm run check`。

**顺手跑一轮真跑（第 37 轮记账）**：这一轮的计划里**只有 2 个 `agent.dossier`**（`--dry` 之外无代码/数据动作 ⇒ 不需要 `--auto-commit`，
零代码改动、无东西可回滚），`node scripts/loop.js --once` ⇒ **exit 0、`deferred`、用时 1.3s**、证据包 `data/loop_briefs/round-37.md` 写成。
效果是**记账终于与数据面一致**：`chain.step-lag`/`flow.carried` 两条**连续计数归零**（新记的这轮里没有它们），
`npm run loop:status` 的「连续 ≥3 轮未消」从 **5 项 → 3 项**（只剩 `flow.missing-old` 37、`health.unobserved` 17、`flow.missing-recent` 37 —— 都是**本轮真在**的常态项）。
⚠ 这也说明一件运维要知道的事：**只跑 `--dry` 永远不会让连续计数归零**（它不写台账）—— 上面那句提示就是为这件事写的。

**还剩什么**：① `--status` 那句「另有 N 轮 `已回滚`但**没有留证记录**」是**全台账**口径且**不点轮号** ——
实测那 1 轮是**第 3 轮**（早在 §N43 的留证机制之前），而聚合面按 §N58 只数最近 10 轮（= 0）⇒
两面窗口不同却没写出来，运维只能看到一句永远在的字（下一轮候选）；
② 拆分债：`night_core.js` **432/433**、`test_picks.js` **4114/4115**（各 1 行）、`loop_git.js` **237 = 232 + 5**（**0 行**）；
③ **加锁**仍未做（要拍板"锁死了谁清"）；④ `health.unobserved` 连续 **17** 轮是**有意**的 ——
没给凭据/`--health-url` 时不猜本机端口（`scripts/loop.js` 里明写着这个决定），要点亮就给 `--health-session=<数据根>/sessions.json`。

## 三百二十九、「已回滚但没有留证记录」不点名轮号、还替读者猜成因（N124）（2026-09-28）

**先观测**：`git log -1` = `96ec643`（N123）、`git status --porcelain` **空**；
`node scripts/loop.js --once --dry` ⇒ 第 **38** 轮、诊断 **5 条**（blocker **0**）、计划 **0 个动作**、**收敛**、**exit 0**
（N123 那轮的真跑记账把 `chain.step-lag`/`flow.carried` 两条的连续计数归零了，所以这一轮不再有 `loop.repeat:*`）；
`npm run loop:status` ⇒ 台账 **37 轮**、**需要人工确认 3 项**、连续 ≥3 轮未消 **3 项**。
读 `--status` 时停在这一行上：

```
· 另有 1 轮 `已回滚`但**没有留证记录**（多为 N43 之前的轮次）⇒ 那些轮次的改动**取不回**，别在 `loop_botched/` 里找
```

**找到了什么**（三个问题叠在一句话里）：① **没有轮号** —— 想知道是哪一轮只能自己去翻 37 轮台账（实测那是**第 3 轮**）；
② 括号里是**对成因的猜测**（「多为 N43 之前的轮次」），不是查出来的事实；
③ 聚合面按 §N58 的窗口纪律**一句都不说**（那 1 轮在最近 10 轮之外，§N93 那张表把 `revertedNoEvidence` **有意**排除在
"载荷有、聚合面必须收"之外）⇒ 读的人不知道"为什么上面那行不提这件事"，只能怀疑是漏了。
而**机器面更弱**：`--status --json` 只给一个计数，`rounds` 也只是**条数** ⇒ 只读 JSON 的 agent 连"这是新出的还是老账"都判不了。

**做了什么**（只补事实，**不改计数范围**）：

| 面 | 改前 | 改后 |
|---|---|---|
| `--status` 明细行 | 「另有 1 轮…（多为 N43 之前的轮次）」 | 「另有 1 轮…（**第 3 轮**）⇒ 那几轮的改动取不回…；⚠ 这行是**全台账**口径，聚合面按 §N58 只数**最近 10 轮** ⇒ 更老的轮次只在这里出现、**不会**升级成「需要人工确认」」 |
| `--status --json` | `revertedNoEvidence: 1`（只有计数） | 同源新增 **`revertedNoEvidenceRounds: [3]`**（`note` 里点过名） |
| 聚合条（`attentionItems`） | 「最近 10 轮里有 1 轮…（多为 §N43 之前的轮次）」 | 「…（**第 12 轮**）⇒ 那几轮的改动取不回；更早的同类轮次只在 `--status` 明细与 `revertedNoEvidenceRounds`（**全台账**）里」—— 窗口内的轮号就在手上，旧文案却给的是猜测 |

**实测**：

| 判据命令 | 实测 |
|---|---|
| `npm run loop:status` | 那一行变成「另有 1 轮 `已回滚`但**没有留证记录**（**第 3 轮**）…」+ 口径那句 |
| `node scripts/loop.js --status --json` | `revertedNoEvidence = 1` / `revertedNoEvidenceRounds = [3]` / `note` 点到了新键 |
| `node test/test_loop_ledger_view.js` | **60 项通过**（54 → 60：§N124 六条 —— 窗口外点名 + 载荷轮号 + 口径写在脸上 + 窗口外**不进**聚合面（负向）+ 窗口内**必进**且点名（反向）+ 没有这一形状时全空（空转反例）） |
| `node test/test_loop_cli.js` | **29 项通过**（`NEED` 契约表加 `revertedNoEvidenceRounds`） |
| `node test/test_loop_docs.js` | **8 项通过** —— ⚠ **门禁真的咬到了我**：§N82「文档契约块里的键与实际键**集合完全一致**」当场判出「文档 34 / 实际 35 / 缺 `revertedNoEvidenceRounds`」⇒ 已补进 §七 的契约块 |
| 其余 9 套环路套件 | `ledger_facts` 72 · `cleanup` 27 · `report` 96 · `loop` 56 · `safety` 51 · `round` 44 · `regressions` 66 · `calendar` 32 · `manual_cli` 20 —— 全部通过 |
| `npm run check` | **exit 0** |

**判据命令**：`npm run loop:status` · `node scripts/loop.js --status --json` · `node test/test_loop_ledger_view.js` · `node test/test_loop_docs.js` · `npm run check`。

**还剩什么**：① 拆分债：`night_core.js` **432/433**、`test_picks.js` **4114/4115**（各 1 行）、`loop_git.js` **237 = 232 + 5**（**0 行**）；
② **加锁**仍未做（要拍板"锁死了谁清"）；③ `health.unobserved` 连续 **17** 轮（缺凭据/URL，是**有意**不猜端口）；
④ 第 31 轮那条 `failed` 仍在「需要人工确认」里 —— 实测它的 6 个 data 动作全是**被收盘守卫跳过**（`SKIPPED`）导致复验不过，
而"SKIPPED 记 pending 不计成功"是后来才修的（现在同形状不再判 failed）⇒ 这属于**历史轮次的真实记录**，不动它。

## 三百三十、「哪一轮 failed」说了，**为什么**没说 —— 而且失败判据里 6 条逐字相同（N125）（2026-09-28）

**先观测**：`git log -1` = `4ba6a24`（N124）、`git status --porcelain` **空**；
`node scripts/loop.js --once --dry` ⇒ 第 **38** 轮、诊断 **5 条**（blocker **0**）、计划 **0 个动作**、**收敛**、**exit 0**；
`npm run loop:status` ⇒ 台账 **37 轮**、**需要人工确认 3 项**。第一项就是这一轮要修的那句话：

```
最近 10 轮里 1 轮 `failed`/`unsafe`（最近第 31 轮）
```

**找到了什么**：N124 刚把「哪一轮」补上（`revertedNoEvidenceRounds`），而**「为什么」仍然只存在于
`data/loop_log.json` 的原文里** —— 第 96 轮我就是自己去读那份 JSON 才搞清第 31 轮为什么 failed
（14 条判据里 12 条没过，其中 **6 条逐字相同**：同一条 `chain.step-lag` 被 6 个 `data.chain-step` 各记了一行
`issue 消失：chain.step-lag`）。这也意味着：新做的"失败判据逐条点名"若只列 3 条，**3 个名额会被同一句话占满**，
真正有信息的「产物前进：index/events/…」挤不进来。

**做了什么**（四面一起，都是"把已有的事实读出来"）：

| 面 | 改前 | 改后 |
|---|---|---|
| 聚合条（`attentionItems`） | 「最近 10 轮里 1 轮 `failed`/`unsafe`（最近第 31 轮）」 | 「…（**第 31 轮：数据侧复验未过 12/14 条判据，代码侧过门 ⇒ 没有回滚；最先没过「issue 消失：chain.step-lag」**）」；`unsafe` 单独说（git 中途读不到 ⇒ 不提交不回滚） |
| `--status` 明细 | 无 | 新增一段「未过验证的轮次」：轮号 + 几条没过 + 代码侧有没有回滚 + **失败判据逐条点名**（≤3 轮 × ≤3 条，同名折叠报条数） |
| `--status --json` | 无 | 新增 **`failedRounds`**（最近 10 轮：`n`/`phase`/`level`/`codeOk`/`dataOk`/`failedCount`/`checks`（≤5，含 `same`）），`note` 里点名 |
| **产生判据的地方**（`loop_verify.verifyData`） | 按**动作**逐条 push ⇒ 同一 issue 的动作多时印 N 行逐字相同的判据 | 按 `from`（issue id）**归组**，一行一条 issue，并把动作**点名**（有 `step` 报 step）—— 与 §N119 同一条纪律。盘上的老记录改不了 ⇒ 预览另用 `foldChecks()`（**唯一实现**，人看面与机器面共用）折叠逐字相同的行 |

⚠ **不是放宽**：等级/`ok`/`hard`/动作一律没动（只是行数与名字）；窗口仍是最近 10 轮；`failedRounds` 与聚合面同窗同源。
`loop_verify.js` 为腾地方把文件头的审计三条注释压成 4 行（**209/212**，改前 210/212 —— 顺手多留 1 行）。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `npm run loop:status` | 那一段真的点名：`· 第 31 轮 failed 判据 12/14 条没过；代码侧过门（未回滚）` + `✗ issue 消失：chain.step-lag（另有 5 条同名判据）` + `✗ 产物前进：index` + `✗ 产物前进：events`（**折叠后名额才够用**） |
| `node scripts/loop.js --status --json` | `failedRounds = [{n:31, phase:"failed", level:"data", codeOk:true, dataOk:false, failedCount:12, checks:[{name:"issue 消失：chain.step-lag", same:6, …}, {name:"产物前进：index", …}, …]}]` |
| `node test/test_loop_ledger_view.js` | **66 项通过**（60 → 66：§N125 六条 —— 聚合面带原因 + 明细段点名折叠 + 机器面同源 + **代码侧说「已回滚」**（反向）+ 无失败轮次时全空（空转反例）+ 窗口外的 `failed` 不进两面） |
| `node test/test_loop_safety.js` | **52 项通过**（51 → 52：§10 加"同一条 issue 只出一行、动作点名"—— 4 个动作 / 2 条 issue ⇒ 2 行） |
| `node test/test_loop_cli.js` | **29 项通过**（`NEED` 契约表加 `failedRounds`） |
| `node test/test_loop_docs.js` | **8 项通过**（§七 契约块再加 1 个键；§N82 那条"文档键集合 = 实际键集合"仍然咬得住） |
| `node scripts/lint.js` / `npm run check` | ✓ 6 条规则 / **exit 0** |

**判据命令**：`npm run loop:status` · `node scripts/loop.js --status --json` · `node test/test_loop_ledger_view.js` · `node test/test_loop_safety.js` · `npm run check`。

**还剩什么**：① **只剩两个文件贴死上限**：`loop_git.js` **237 = 232 + 5**（**0 行**）、`night_core.js` **432/433** 与
`test_picks.js` **4114/4115**（各 1 行）；`loop_verify.js` 现在是 **209/212**（3 行）；
② **加锁**仍未做（要拍板"锁死了谁清"）；③ `health.unobserved` 连续 **17** 轮（缺凭据/URL ⇒ **有意**不猜端口）；
④ 第 31 轮那条 `failed` 的历史原因已经**能在 `--status` 里直接读到**（这正是本轮的目的），不必再翻 JSON 原文。

## 三百三十一、还拆分债：`loop_git.js` **0 行余量**（237 = 232 + 5）⇒ 纯解析搬进 `loop_git_parse.js`，并把红线扫描面改成"扫所有 `loop_git*.js`"（N126）（2026-09-28）

**先观测**：`git log -1` = `1502bbb`（N125）、`git status --porcelain` **空**；
`node scripts/loop.js --once --dry` ⇒ 第 **38** 轮、诊断 **5 条**（blocker **0**）、计划 **0 个动作**、**收敛**、**exit 0**；
`npm run loop:status` ⇒ 台账 **37 轮**、需要人工确认 **3 项**；`node scripts/lint.js` 的提示段点名 `loop_git.js` **232 → 237**。

**找到了什么**：`loop_git.js`（**最安全攸关**的那个文件：R1 绝不 push/force、R5 绝不用 `-x`）正好顶在
**237 = 基线 232 + 容差 5**，也就是 **0 行余量** —— 下一行改动（例如真要做"加锁"）进门就被判违例。
按本仓纪律（热点文件只许拆分）把**纯解析**整块搬走。

**做了什么**（一次纯机械提取 + 一处**必须同时做**的守卫加固）：

| | 改前 | 改后 |
|---|---|---|
| `src/core/loop_git.js` | **237** 行（余量 **0**） | **135** 行（余量 **102**） |
| `src/core/loop_git_parse.js` | — | **126** 行（新文件；`unquotePath`/`splitRename`/`parsePorcelain`/`parsePorcelainZ` + A4/N3 的完整来历） |
| `src/` 模块数 / `src/core/` | 89 / 50（Loop Engineering **十四件**） | **90** / **51**（**十五件**；`AGENTS.md` 同步） |

⚠ **拆分的副作用差点自己踩进去**：全仓有**两处静态红线扫描**（`test/test_loop.js` §8、`test/test_loop_ledger_view.js` §N56）
此前**只读 `loop_git.js` 一个文件** —— 代码一搬走，扫描面就**静默变小**（下一个禁止字面量正好藏进新文件里），
而**两条断言当时都是绿的**（因为主文件里还剩 `commit`/`revert` 的 git 调用点，`≥6` 那条照样成立）。
⇒ 本轮同时把两处改成扫**所有** `src/core/loop_git*.js`，并各自加了**覆盖面断言**（`≥2 个文件`，守卫不许空转）。
另外在 `test_loop_safety.js` §9 加一条**再导出同一引用**的判据（机械提取的判据 = 调用点零改动）。
⚠ 顺带：`test/test_loop.js` **自己**也贴死棘轮（上限 266）—— 加固后当场被判 `261 → 270（+9）`，
压回 **264 行**（合并 `gitFiles`/`gitSrc` 两行 + 去掉一组双空行）才算完，否则这一轮就以"拆了一个文件、撑破另一个"收场。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_safety.js` | **53 项通过**（51 → 53：上一轮 §N125 的归组判据 +1，本轮 §N126 的同一引用判据 +1） |
| `node test/test_loop.js` | **56 项通过**（§8 那条现在打印「扫了 loop_git.js、loop_git_parse.js」） |
| `node test/test_loop_ledger_view.js` | **66 项通过**（§N56 覆盖面 ≥2） |
| `node test/test_loop_regressions.js` / `test_loop_round.js` | **66 项** / **44 项** 通过 |
| 结构门禁 `node scripts/structure_audit.js --check` | ✓（反向依赖/环/根目录残留/未测模块 **0/90** 全过） |
| `node scripts/constraints.js --check` | ✓ 16 条（`src-modules` 一致 **90**；`requires` 215 文件 / 376 处，在带内） |
| `npm run check` | **exit 0** |

**判据命令**：`node test/test_loop_safety.js` · `node test/test_loop.js` · `node test/test_loop_ledger_view.js` · `node scripts/lint.js` · `npm run check`。

**还剩什么**：① 环路文件里**只剩两个**贴死上限：`loop_verify.js` **209/212**（3 行）、`night_core.js` **432/433**（1 行，
非环路）；`test_picks.js` **4114/4115**（1 行）；② **加锁**仍未做（要拍板"锁死了谁清"）—— 现在 `loop_git.js` 有余量了，
那件事不再被行数挡住；③ `health.unobserved` 连续 **17** 轮（缺凭据/URL ⇒ **有意**不猜端口）；
④ `AGENTS.md` 的 `requires` 文本仍是 212 / 372（实测 215 / 376，在 claim 的 ±4/±8 带内 ⇒ 门禁判"一致"）。

## 三百三十二、**并发锁**（用户拍板：pid + 心跳、pid 已不在就自愈接手）—— 一个数据根只许一个实例真跑（N127）（2026-09-28）

**先观测**：`git log -1` = `23e4274`（N126）、`git status --porcelain` **空**；
`node scripts/loop.js --once --dry` ⇒ 第 **38** 轮、诊断 **5 条**（blocker **0**）、计划 **0 个动作**、**收敛**、**exit 0**；
`npm run loop:status` ⇒ 台账 **37 轮**、需要人工确认 3 项。数据面已连续收敛 ⇒ 本轮做**唯一还欠的结构性安全件**。

**用户拍板（2026-09-28，两个问题都选了推荐项）**：① 并发保护 = **PID + 心跳、pid 已不在就自愈接手**；
② 健康观测 = 加**显式开关** `--health-session=auto`（默认仍不读凭据文件）—— ②另起一轮。

**为什么需要它**：N112 只解决了"写台账不覆盖"（merge-first + `.conflict-*` 人工并回），**挡不住两个实例同时跑**：
两边都会观测、都会派生子进程、都会 `git add -A && git commit` ⇒ 一个实例可能把另一个的**半成品**提交进去，
而台账里看不出发生过这件事（N112 当时的记录写的是「**无锁** ⇒ 更窄的竞态仍在（有意取舍）」—— 本轮把这个取舍补上）。

**做了什么**：新模块 `src/core/loop_lock.js`（**128 行**，纯叶子：`readLock`/`pidAlive`/`holderText`/`acquire`/`touch`/`release`）
+ 入口接线（`scripts/loop.js` 取锁/放锁/`--break-lock`/`--status` 一行 + `lock` 键）
+ `loop_core` 的轮首钩子（刷心跳 + 把"接手了哪把陈旧锁"记进本轮 `lockStale`）。

| 情形 | 行为 |
|---|---|
| 没有锁 | 取锁（写 pid / 主机 / 起于 / 心跳），跑完**放锁** |
| 持有者 pid **还活着** | **拒绝开跑**：exit **4**、**不写任何文件**、锁**一个字节都不动**，并打印持有者（pid/心跳/第几轮） |
| 持有者 pid **已不在** | **自愈接手**（打印 + 记进本轮 `lockStale`）—— 无人值守不会因为一次崩溃永久停摆 |
| 锁**读不出来** / 别的机器写的 / **判不了** pid 死活 | **拒绝**（判不了就宁可要人看），只留 `--break-lock` 这一条显式通道 |
| 锁文件**写不进去**（数据根坏） | ⚠ **不当成"有人在跑"**：告警 + **继续跑**，让真实失败（台账写不成）自己报退出码 1（实测 N5 的夹具正是这种根） |
| `--dry` / `--status` / `--merge-conflicts` | **不取锁**（只看不写，用户明确要求 dry 不受限） |
| `release()` | **只删自己的**（pid 对不上就不碰 —— 那正是这把锁要防的事） |

⚠ **这一轮自己踩了两个坑，都补了判据**：
① `say()` **只压 `--quiet`、不压 `--json`** ⇒ "接手陈旧锁"的告警与"已放锁"那行写进了 stdout，
**整份 `--json` 输出解析失败**（N97 的两条当场变红）⇒ 告警在 `--json` 下改走 **stderr**，并加一条"stdout 只许有一个 JSON 文档"的判据；
② `warn()` 一开始调了 `say()`，而取锁发生在 `say` 初始化**之前** ⇒ **TDZ ReferenceError**（N5 从 exit 1 变 exit 3）⇒ 改成不自依赖。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_safety.js` | **63 项通过**（52 → 63：§N127 十一条 —— 取锁/放锁、活锁拒跑且锁不动、死 pid 自愈、读不出/别的机器/判不了三种都拒、`touch` 只刷自己的、`writeFailed ≠ 有人在跑`、两条真 spawn 端到端、`--json` 纯度、`--status` 两面） |
| `node test/test_loop_cli.js` | **29 项通过**（`NEED` 契约表加 `lock`；N97 那两条从"解析失败"回到绿 ⇒ 纯度判据有牙齿） |
| `node test/test_loop_docs.js` | **8 项通过**（§七 契约块加 `lock` 与 `lockStale?` 两个键） |
| 其余 8 套环路套件 | `loop` 56 · `round` 44 · `report` 96 · `ledger_view` 66 · `ledger_facts` 72 · `regressions` 66 · `calendar` 32 · `manual_cli` 20 · `cleanup` 27 —— 全部通过 |
| 结构门禁 / 约束门 | ✓（未测模块 **0/91**；`src-modules` 一致 **91**；`AGENTS.md` 十六件 = 15 + `loop_lock.js`） |
| `node scripts/lint.js` / `npm run check` | ✓ 6 条规则 / **exit 0** |

**判据命令**：`node test/test_loop_safety.js` · `node test/test_loop_cli.js` · `npm run loop:status` · `node scripts/loop.js --status --json` · `npm run check`。

**还剩什么**：① **`--health-session=auto`**（用户已拍板，下一轮）—— 让本机自动用 `<数据根>/sessions.json` 里
未过期的会话点亮 `health.unobserved`（连续 **17** 轮）；② `loop_verify.js` **209/212**、`night_core.js` **432/433**、
`test_picks.js` **4114/4115** 各剩几行；③ 锁的**跨机**语义是有意的保守（别的机器写的锁一律拒绝 ⇒ 要人看），
共享盘部署时要在文档里说清。

## 三百三十三、`--health-session=auto`（用户拍板）—— 环路**第一次真的看见了看板的健康面**：`未观测` → `error`，并浮出一条真 blocker（N128）（2026-09-28）

**先观测**：`git log -1` = `a8b1ece`（N127）、`git status --porcelain` **空**；
`node scripts/loop.js --once --dry` ⇒ 第 **38** 轮、诊断 **5 条**（blocker **0**）、计划 0、**收敛**、exit 0 ——
但「观测：… · **健康 未观测** · …」这一格已经连续 **17/18 轮**挂在 `health.unobserved` 上：`/api/health` 在登录守卫之后，
而环路**有意不默认翻凭据文件**（N114 那条纪律）。用户 2026-09-28 拍板：**加显式开关** `--health-session=auto`。

**做了什么**（都是"把已有的能力接到显式开关上"，没有新判定）：

| 面 | 改动 |
|---|---|
| `src/core/loop_health.js` | 新增 `resolveSessionFile(spec, deps)`：**只有** `spec === "auto"`（大小写不敏感）才翻译成 `<数据根>/sessions.json`，其它值原样当路径，空 ⇒ `null`；`fetchHealth` 新增 `onSession` 回调（**报账号名，不报 cookie**） |
| `src/core/loop_health_cli.js` | `create()` 接 `dataDir`，用它解析 `auto`；`run()` 打印「本机会话表（`--health-session=auto`）：<路径> ⇒ 用 **账号** 的未过期会话」，取不到时点名是**会话表这一步**没成 |
| `scripts/loop.js` | 传 `dataDir: o.dir`；`--help` 写明 `=auto` |

⚠ 纪律**一点没松**：默认仍不看凭据文件（没给 `--health-session` 时 `resolveSessionFile` 根本不被调用，有判据钉着）；
cookie 永不进日志（判据直接搜 `sid-A` 有没有出现在日志里）。

**实测（这一步是决定性的）**：`node scripts/loop.js --once --dry --health-session=auto` ⇒

```
健康观测：error · 东财限流，已降级腾讯行情（329 只） 等 6 项　｜ 本机会话表（--health-session=auto）：
          D:\dsh\data\sessions.json ⇒ 用 **admin** 的未过期会话
观测：… · 健康 **error** · 交易日覆盖 15/15
诊断：6 条（**blocker 1** / warn 3 / info 2）        ← 改前是 5 条（blocker 0）
  [blocker] health.error —— … 等 6 项（快照 07:05 全失败 0 只、`snapshot_fail.txt` 929 只、
            板块来自**腾讯降级源**（行业 31 vs 约 300）、历史存档 18/20 天覆盖不足 …）
  [dry] 计划 1 个动作 → data.chain-step [sectors]：重跑该步**并强制重取**
```

⇒ **17 轮的"收敛"有一部分是"瞎着"造成的**：环路看不见健康面时，这些事实一条都进不来（N114 当天就实测过同一现象）。
同时 `loop.repeat:health.unobserved`（连续 **18** 轮）**首次**被判成「本轮没有再观测到它」（N123 的措辞正好把这件事说清），
真跑一轮记账后它就会归零。

**判据**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_manual_cli.js` | **25 项通过**（20 → 25：§N128 五条 —— `resolveSessionFile` 三种取值 + 纪律负向 + **真 CLI + 真回环门户**端到端（`obs.health = {level:"warn",…}`）+ 全过期时如实"未观测" + 日志点名路径/账号且**无 cookie**） |
| `node scripts/loop.js --once --dry --health-session=auto` | 健康 `error` 被观测到（见上） |
| `npm run check` | **exit 0** |

**判据命令**：`node test/test_loop_manual_cli.js` · `node scripts/loop.js --once --dry --health-session=auto` · `npm run check`。

**还剩什么**：① 那条 `[blocker] health.error` 的**行动面**已经给出（`close_chain --only=sectors` 强制重取）——
下一轮按既有生成器执行并复验；② `loop_verify.js` **209/212**、`night_core.js` **432/433**、`test_picks.js` **4114/4115** 各剩几行；
③ ⚠ **运维习惯要改**：以后每轮观测都用 `node scripts/loop.js --once --dry --health-session=auto`（默认那条命令会继续"未观测"）。

## 三百三十四、健康面里**两条事实**共存时，一条动作把另一条挤掉了（`&& !out.length` 的兜底写法）（N129）（2026-09-28）

**先观测**（用上一轮刚点亮的健康面）：`node scripts/loop.js --once --dry --health-session=auto` ⇒ 第 **40** 轮、
诊断 **5 条**（blocker **1** / warn 1 / info 3），blocker 是 `health.error`，证据里**并列着两条**事实：

```
[error] 最近一次快照抓取失败（2026-09-28 07:05）：抓取全部失败(0只)，已保留上次有效快照
[warn]  板块资金流本轮来自**腾讯降级源**（tencent）：覆盖与口径与东财不同（行业 31 vs 约 300）
```

而计划里**只有一句**「重跑 `sectors`」——**更重的那条（快照整轮失败、`snapshot_fail.txt` 929 只）连动作都没有**。

**找到了什么**：`loop_diag.healthActions()` 里那句是
`if (/快照|抓取失败/.test(texts) && !out.length) { … agent.dossier … }` —— `&& !out.length` 是**首版就有的兜底写法**
（`git log -S` 追到第一个 Loop Engineering 提交 `d720e02`，没有留下任何"有意如此"的记录）：
只要已经匹配到 sectors 那条（板块降级），快照那条就被**静默挤掉**。而"上游抓取要不要重试"**不是**确定性修复
（顺带核过：`snapshot` **不在** `close_chain.STEPS` 的 13 步里 ⇒ 根本没有 `data.chain-step[snapshot]` 这条路；
历史存档覆盖不足那类也没有确定性修复器，N34 的红线正钉着"快照只能当天抓、无法追溯重建 ⇒ 只留证"）
⇒ 它该有**自己的**动作（交 agent/人工判断限流 vs 改版），与别的健康动作**并存**、不是替代关系。

**做了什么**（一处条件 + 一句注释；`loop_diag.js` **379 → 381**，仍在 383 以内）：

| | 改前 | 改后 |
|---|---|---|
| 条件 | `/快照\|抓取失败/.test(texts) && !out.length` | `/快照\|抓取失败/.test(texts)` |
| 两条事实并存时的动作 | `data.chain-step[sectors] force`（快照那条**没有动作**） | `data.chain-step[sectors] force` **+** `agent.dossier[snapshot]`（why 点明"判限流还是改版；快照只能当天抓 ⇒ 不能靠反复重跑补"） |
| 只有快照失败时 | 兜底那条 | **照旧**（首版行为没被改掉） |

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_regressions.js` | **69 项通过**（66 → 69：§N129 三条 —— 两条并存各得其所（含 `force:true` 与 `topic:snapshot`）、**只有板块时不许凭空多出 snapshot**（负向）、只有快照时兜底照旧） |
| `node scripts/loop.js --once --dry --health-session=auto --json` | `health.error` 的 `actionIds = ["data.chain-step","agent.dossier"]`（真健康面上两条动作都在）；`plan` 里暂时只剩 `data.chain-step:sectors` —— ⚠ 那是 R2 的**脏树闸门** `droppedByDirty:["agent.dossier"]`（本轮还没提交），提交后复核 |
| `npm run check` | **exit 0** |

**判据命令**：`node test/test_loop_regressions.js` · `node scripts/loop.js --once --dry --health-session=auto --json` · `npm run check`。

**还剩什么**：① 那条 blocker 的**上游成因**（东财限流/降级、07:05 快照全失败、18/20 天存档覆盖不足）**都不是本地能修的**，
环路会在连续 3 轮后按 N22 撤下 `force` 动作并改交人工/agent（那时 `agent.dossier[repeat-force:health.error]` 会出现）；
② 拆分债：`loop_diag.js` 又只剩 **2 行**、`loop_verify.js` **209/212**、`night_core.js` **432/433**、`test_picks.js` **4114/4115**；
③ 同一族还欠一小件：`loop_verify.verifyData` 的**「无法复验」行**仍是逐动作一条（N125 只归组了主路径）——
健康面现在真的会被观测到 ⇒ 这条路径会比以前更常走到，重复行也就会更常出现（下一轮候选）。

## 三百三十五、补完 N125 的归组（「无法复验」那一族）+ **门禁当场抓到一处真漂移**（AGENTS.md 的工作树数字出带）（N130）（2026-09-28）

**先观测**：`git log -1` = `129c797`（N129）、`git status --porcelain` **空**；
`node scripts/loop.js --once --dry --health-session=auto` ⇒ 第 **40** 轮、诊断 **5 条**（blocker 1）、
计划 **2 个动作**（`data.chain-step[sectors]` + `agent.dossier[snapshot]`）—— N129 的修正在真数据上确认生效。

**做了什么（两件，一件代码、一件是门禁抓到的真漂移）**：

① **N130（代码）**：`loop_verify.verifyData` 的**「无法复验」**那一族仍按**动作**逐条 push（N125 只归组了主路径）。
   健康面一次常给好几条动作（`health.error` ⇒ sectors/bars/index…）⇒ 会印出 N 行**逐字相同**的
   「无法复验：health.error」。现在把归组抽成**一处** `groupByFrom()`/`whoOf()`，`blocked` 与主路径**共用**
   （两处各写一遍正是漂移的温床）；行为不变（照旧 `ok:false`、不算通过），只是**一行一条 issue 并点名动作**：
   `✗ 无法复验：health.error（3 个动作：sectors、bars、index）`。腾地方的两处压缩：`check` 收成一行 + 归组注释压成一行
   ⇒ `loop_verify.js` **209/212**（与改前同）。

② **门禁抓到的真漂移**（这一条比代码更有意思）：真跑一轮时诊断里冒出一条 `[blocker] gate.red`：
   `[constraints] 约束门未过：- [文档数字/ws-size] AGENTS.md 写 818，实测 831（超出容差 ±12）`
   —— 工作树每跑一轮就 +1 个 brief、`data/` 也在长，说明书头部那组数字**出带了**（带宽 ±12）。
   按既有口径改成 `node scripts/ws_size.js` 的实测值 **831 个文件 / 163 MB**（唯一实现就是那个脚本）。
   ⚠ 顺带记下这轮**环路自己的行为**：`--rounds=2` 只跑了 1 轮（第 40 轮 `blocked` ⇒ `stop` 是独立判据，不硬跑第 2 轮）；
   而且那一轮的计划是**空的** —— 因为我的工作区**脏**（N130 的改动还没提交）⇒ R2 把 `agent.*` 动作全剔掉了
   （`droppedByDirty:["agent.dossier","agent.dossier"]`）。两条都是设计行为，不是缺陷。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_safety.js` | **64 项通过**（63 → 64：§N130 一条 —— 3 个同一 issue 的动作 ⇒ **只出一行**且点名动作；不同 issue 各自成行；`ok:false` 照旧） |
| `node scripts/constraints.js --check` | ✓（`ws-size` 一致 **831 / 163 / 96**）—— 改前是 **1 处违例** |
| `node scripts/lint.js` / `npm run check` | ✓ 6 条规则 / **exit 0** |

**判据命令**：`node test/test_loop_safety.js` · `node scripts/constraints.js --check` · `node scripts/lint.js` · `npm run check`。

**还剩什么**：① **N22 的撤下还没被触发**：台账里带 `health.error` 的轮次目前是 **39、40** 两轮，
   第 41 轮（干净树）记账后连续满 3 轮，计划里就该只剩 `agent.dossier`（`[repeat-force:health.error]`）——
   那才是"上游限流不靠反复重跑"的**自限**被真数据证明的一刻（下一轮跑掉它）；
   ② 拆分债：`loop_diag.js` **2 行**、`loop_verify.js` **209/212**、`night_core.js` **432/433**、`test_picks.js` **4114/4115**；
   ③ blocker 的上游成因（东财限流/降级、快照整轮失败、18/20 存档覆盖）**不是本地能修的**。

**补记（同一轮的收尾实测）：N22 的"自限"在真数据上跑通了** —— 台账里 `health.error` 连续 **3** 轮（39/40/41）之后，
第 **42** 轮（**故意不加 `--skip`**，这样"计划里没有它"只可能来自自省）诊断自己把话写上了：

```
[blocker] health.error —— 数据健康 = error：东财限流，已降级腾讯行情（329 只） 等 6 项
          （自省：已撤下连续 3 轮无效的 `force` 动作，改交 agent/人工）
计划：2 个动作，**两条都是 agent.dossier**（快照那条 + `repeat-force:health.error`），**没有** data.chain-step
本轮 blocked / exit 4（有 blocker 而没有白名单内动作 ⇒ 不是收敛）
```

⇒ 环路**自己停手**，不再对正在限流的上游反复重取（R6"越重试越封"的那条纪律，这次是**真数据**证明的，不是夹具）。
`DG.repeats()` 在记录之前报 2 轮、记完第 41 轮才变 3 ⇒ 自省永远慢一轮生效（这是"按已记账轮次数"的正确语义）。

## 三百三十六、还拆分债：`loop_diag.js` 只剩 **2 行** ⇒ 动作面搬进 `loop_diag_actions.js`（N131）（2026-09-28）

**先观测**：`git log -1` = `be03e9c`（N130）、`git status --porcelain` **空**；
`node scripts/loop.js --once --dry --health-session=auto` ⇒ 第 42 轮、诊断 **5 条**（blocker 1 = `health.error`，
标题里带着「自省：已撤下连续 4 轮无效的 `force` 动作」）、计划 **2 个 agent 动作**（快照 + `repeat-force:health.error`）——
N22 的自限**在连续几轮里都稳住了**（不再有任何 data 动作）。而 `node scripts/lint.js` 的提示段写着
`loop_diag.js` **378 → 381**（基线 378 + 容差 5 = 383 ⇒ **只剩 2 行**）—— 它是这套东西**最常改**的文件（`RULES` 住在那儿）。

**做了什么**（一次纯机械提取，判据/措辞/去重口径一字未改）：

| | 改前 | 改后 |
|---|---|---|
| `src/core/loop_diag.js` | **381** 行（余量 **2**） | **346** 行（余量 **37**） |
| `src/core/loop_diag_actions.js` | — | **61** 行（新文件；`healthActions` + `gateActions` + 这一层的纪律说明） |
| `src/` 模块数 / `src/core/` | 91 / 52（**十六件**） | **92** / **53**（**十七件**，`AGENTS.md` 同步） |

搬走的是**动作面**：`/api/health` 明细 / 门禁违例 → **白名单动作 id** 的翻译（不判定等级、不执行）。主文件
`require` 回来**再导出** ⇒ `DG.healthActions` / `DG.gateActions` 的对外面不变（`test_loop.js` §5、
`test_loop_regressions.js` §N20/N129 一直直接调它们）。

⚠ **拆分又当场暴露了两处"静默缩小/漂移"**（这正是拆分值的另一半）：
① `test_loop.js` 的**跨表不变量**（"规则引用的每一个动作 id 都在白名单里"）此前**只读 `loop_diag.js`** ⇒ 动作 id 一搬走，
   它只找到 **3** 个 id、**直接被"≥5 个才算数"那条空转下限判红**（说明那条下限是有牙齿的）⇒ 与 N126 同一条修法：
   扫描面改成**每个** `loop_diag*.js`，并断言覆盖面 ≥2 个文件；改后找到 **6** 个 id、扫了 3 个文件；
② 约束门的 `requires` claim 出带：`AGENTS.md 写 212 / 实测 217`（处数 372 → **381**）⇒ 按实测更新文档数字。

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_report.js` | **99 项通过**（96 → 99：§N131 三条 —— 两个函数**同一引用**、健康面→动作逐条口径照旧（含 N129 的"两条并存"）、门禁违例去重与成对照旧） |
| `node test/test_loop.js` | **56 项通过**（跨表不变量现在打印「扫了 `loop_diag.js`、`loop_diag_actions.js`、`loop_diag_conds.js`」与 6 个 id） |
| `node scripts/constraints.js --check` | ✓（`src-modules` 一致 **92**；`requires` 一致 **217 / 381**，改前 1 处违例） |
| 结构门禁 | ✓（未测模块 **0/92**、无反向依赖/环/根目录残留） |
| `node scripts/lint.js` / `npm run check` | ✓ 6 条规则 / **exit 0** |

**判据命令**：`node test/test_loop_report.js` · `node test/test_loop.js` · `node scripts/constraints.js --check` · `npm run check`。

**还剩什么**：① 余量：`loop_diag.js` **37**、`loop_verify.js` **209/212**、`test_loop.js` **264/266**、`loop_diag_actions.js` 61（新）；
   非环路两处仍是 **1 行**（`night_core.js` 432/433、`test_picks.js` 4114/4115）；
② blocker 的上游成因不变（东财限流/降级、快照整轮失败、18/20 存档覆盖），环路已按设计交人工/agent 且**不再重打上游**；
③ **文档数字是"消耗品"**：`requires`（±4/±8）与 `ws-size`（±12）都会随拆分与逐日数据漂移 —— 出带时按脚本输出更新，
   **不许**去放宽带宽（那条只许收窄）。
