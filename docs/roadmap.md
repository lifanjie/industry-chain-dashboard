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
> · [docs/roadmap/2026-Q3-8.md](2026-Q3-8.md) —— 21 节（§三百二十 → §三百四十），1015 行
> **保留期 4 季**：更早的季度已移出仓库 → `backups/roadmap-archive/`（**未删除**；`--keep-quarters=0` 可关闭清理）
> 查旧结论：`grep -n "关键字" docs/roadmap/*.md`（归档文件同样可用 grep 定位）

## 〇、结论先行

第六轮（2026-09-15）已完成：基本面覆盖 99.9%（791/792）、日线缓存 `daily_bars.js`（792×61 日，看板零 `/api/kline` 请求）、A 股预警引擎 `alerts_core.js`、持仓管理（服务端按账号隔离）、链级轮动矩阵、事件日历、账号鉴权 + PWA。

**`docs/dashboard_review.md` 的 P0/P1 大部分已闭环。剩余缺口集中在四块：决策闭环、数据一致性、资金流纵深、运维可靠性。**

本轮目标：把看板从"信息齐全的盘面"推进到**"可回溯、可验证、会主动提醒"的决策台"**。

---

## 三百四十一、"为什么非 0"只在 `error` 里，而**没有任何动作会印 `error`**（N136）（2026-09-28）

**先观测**：`git log -1` = `cba6ec9`（N135）、`git status --porcelain` **空**；`--health-session=auto` 的 dry 仍是
诊断 5 条（blocker 1）、计划 2 条 agent 动作。顺着上一轮"读 agent 路径"的线，核**执行器**本身。

**找到了什么**（探针实测，两种失败各跑一次）：

```
① 挂住的 agent（400ms 超时）  → runner 返回 {code:1, out:"", error:"spawnSync … ETIMEDOUT"}
   动作 detail：`agent exit 1；（无输出）`            ← 成因**一个字都没有**
② 不存在的命令               → runner 返回 {code:1, out:"'…' is not recognized …", error:"Command failed: …"}
   动作 detail：`agent exit 1；'…' is not recognized …`   ← 这种反而说清了
```

⇒ 执行器把"进程级失败原因"放在 `error` 里，而**所有动作的 detail 只印 `out`**（`tail(r.out, 3)`）——
于是**超时被杀 / 没权限（EPERM）/ 输出超上限（maxBuffer）** 这三类成因在台账、证据包、`--status` 里**一个字都没有**，
只剩「exit 1；（无输出）」。这不只影响 agent：`close_chain` 某一步超时也会这样，
而运维/agent 拿到的证据会让人以为"脚本自己退出 1"（该去看脚本，其实该看超时）。

**做了什么**（一处，在**唯一执行器** `defaultRunner` 的 catch 里）：把 `e.message` **并进 `out`**
（已经在 `out` 里就不重复），`error` 字段原样保留。`loop_act.js` **303 → 309**（基线 311，上限 316）。

| 情形 | 改前 detail | 改后 detail |
|---|---|---|
| 超时被杀 | `agent exit 1；（无输出）` | `agent exit 1；spawnSync C:\WINDOWS\system32\cmd.exe ETIMEDOUT` |
| 命令不存在 | `agent exit 1；'…' is not recognized …` | 同上 + `Command failed: <命令行>`（更清楚是哪条命令） |
| 成功 | 进程原样输出 | **原样**（不多一个字） |

**实测**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_safety.js` | **72 项通过**（69 → 72：§16 三条 —— 超时成因进 `out`、**端到端到动作层**（detail 里带 `ETIMEDOUT` 而不是「（无输出）」）、**成功时 `out` 原样**（不许凭空加字）） |
| 相邻套件 | `loop` 56 · `regressions` 69 · `report` 99 · `round` 44 · `ledger_facts` 72 · `cli` 29 —— 全绿 |
| `node scripts/lint.js` / `npm run check` | ✓ 6 条规则 / **exit 0** |

**判据命令**：`node test/test_loop_safety.js` · （探针）用 400ms 超时跑一条挂住的命令 · `npm run check`。

**还剩什么**：① 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）——三个面都点着它、白名单里没有动作；
② 余量：`loop_verify.js` **209/212**、`test_loop.js` **264/266**、`loop_act.js` **309/316**、`loop_diag.js` **346/383**、
   `night_core.js` **432/433**、`test_picks.js` **4114/4115**；③ 主文件 roadmap 触顶时用 `--keep=22 --apply` 归档。

## 三百四十二、`--merge-conflicts --apply` **会写台账却不取锁** —— 而那句话对 dry-run 成立、对它不成立（N137）（2026-09-28）

**先观测**：`git log -1` = `3ea2b10`（N136）、`git status --porcelain` **空**；
`node scripts/loop.js --once --dry --health-session=auto` ⇒ 第 **43** 轮、工作区干净、门禁探针 lint 全绿、
存档 **20** 天（20260906 → 20260928，资金流缺口 **3** 天）、产物 **13** 步、健康 **error**（东财限流降级腾讯 329 只 等 6 项）、
诊断 **5** 条（blocker 1 / warn 1 / info 3）、计划 **2** 条（data 0 / code 0 / agent 2）、exit **0**；
`npm run loop:status` ⇒ 台账 **42** 轮、需要人工确认 **3** 项、最近 10 轮里 **4** 轮 blocked。

**找到了什么**（读 `mergeConflicts()` 时对着文案核代码）：三处注释/提示/文档都写着
「`--merge-conflicts` **只看不写** ⇒ **不取锁**」——`scripts/loop.js` 取锁那段的注释、`--status` 里"拒绝开跑"那句提示、
`src/core/loop_lock.js` 的文件头纪律（外加方案 §N127 段与 §三百三十二 的表格）。而 `mergeConflicts()` 自己那句
`--apply` 就是 `loop_ledger.saveLedger`（**真写盘**，与真跑同一份实现）⇒ 同一句话对**其中一条路径**成立、
对另一条**不成立**（N133「只挂在 `npm run loop:a4` 上」同族）。

N112 当初"不敢加锁"的理由是「锁残留会把无人值守永久卡住」——**N127 已把锁做成 pid 死了就自愈接手**，
那个理由不再成立；剩下的是一个真竞态：真跑实例正处在「读台账 → 派生动作 → 写台账」中间时，
并回把**自己那份快照**写回去（`saveLedger` 的并回只在"盘上出现我们没见过的轮次"时兜底，
而并回**前**的窗口里两边的读-改-写是交错的）。

**做了什么**（`scripts/loop.js` 一处 + 五处文案纠正）：

| 情形 | 改前 | 改后 |
|---|---|---|
| `--merge-conflicts --apply` 且有人在跑（pid 活着） | 照写台账（与真跑实例的读-改-写交错） | **拒绝并回**：exit **4**、`ok:false`、`applied:false`、`lockTaken:false`，**台账与目录一个字节都不动、锁也不删**，文案点名持有者 |
| 同上，锁**读不出来** / 别的机器 / 判不了 | 照写 | 拒绝 + 指路 `--break-lock`（判不了就不动） |
| 持有者 pid **已不在** | 照写 | **自愈接手**（打印「接手了一把陈旧锁」）+ 真并回 |
| 锁文件**写不进去**（数据根坏） | 照写 | 与真跑同一处置：告警 + 继续（不当成"有人在跑"），让写台账那步自己报错 |
| `--dry`（默认）/ `--status` | 不取锁 | **照旧不取锁、一个锁文件都不建**（用户明确要求 dry 不受限） |
| 放锁 | — | 在 `finally` 里（异常路径也放；`--json` 下**一个字都不印**，stdout 只许一个 JSON 文档） |

**实测**（探针，仓库外临时根、六种场景；`node scripts/loop.js` 真 spawn）：

| 场景 | 实测 |
|---|---|
| 活锁（`pid` = 本进程） | exit **4** / 台账 `1,2` 未动 / 目录逐字节未变 / **锁还在** / 点名持有者（pid · 主机 · 起于 · 心跳 · 第几轮） |
| 同一把活锁 + dry-run | exit **0**、如实报「将追加 **1 轮**」，目录逐字节未变（**一个锁文件都不建**） |
| 同一把活锁 + `--json` | stdout **可直接 parse**：`ok:false` / `lockTaken:false` / `error` 点名持有者 |
| 无锁 | exit **0**、`1,2 → 1,2,3`、**跑完不留锁**（留证文件仍在） |
| dead pid `999999` | exit **0**、真并回、印「自愈接手」、跑完锁消失 |
| 活锁 + `--break-lock` | exit **0**、真并回（人明确要求接手那条路必须存在） |
| 坏锁（`{ 坏 JSON`） | exit **4**、台账未动、锁未被删、`error` 里带 `break-lock` |

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_ledger_view.js` | **76 项通过**（70 → 76：§N137 六条 —— 活锁拒并回（exit 4 + 台账/目录未变 + 锁未删 + 点名持有者）/ **同一把活锁下 dry-run 照跑且一个锁文件都不建** / 负向：无锁照旧真并回且不留锁 / 死 pid 自愈接手 / `--break-lock` 显式接管 / 坏锁判不了就不动且 `--json` 仍可直接 parse） |
| 其余相邻套件 | `loop` 56 · `safety` 72 · `round` 44 · `cli` 29 · `ledger_facts` 72 · `manual_cli` 25 · `cleanup` 27 · `docs` 8 —— 全绿 |
| `node scripts/lint.js` / `npm run check` | ✓ 6 条规则 / **exit 0** |

**顺带修掉一处文档缺陷**：`§三百四十一` 末尾**串进了另外三轮的「还剩什么」**（N135/N134/N132 各一段，
还带着各自的过期数字 —— `loop_act.js` **299/316**、主文件 roadmap **1247/1500**），而它们**自己的小节里一段都没有**
⇒ 读者在 N136 那节会看到四段口径互相矛盾、且没有任何身份标记的"现状"。已按内容**各归其位**
（N132 → `§三百三十七` 末、N134 → `§三百三十九` 末、N135 → `§三百四十` 末），主文件 **1320 → 1321 行**、零丢失。

**判据命令**：`node test/test_loop_ledger_view.js` · `node scripts/loop.js --merge-conflicts --json`（只读面）· `npm run check`。

**还剩什么**：① 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）——三个面都点着它、白名单里没有动作，这是设计；
② 并发面还剩一处**有意留的窗口**：`saveLedger` 的"并回前再读一次"之外那个微秒级竞态（N112 的取舍）；
③ 余量：`loop_verify.js` **209/212**、`test_loop.js` **264/266**、`loop_act.js` **309/316**、`loop_diag.js` **346/383**、
   `night_core.js` **432/433**、`test_picks.js` **4114/4115**；④ 主文件 roadmap **1321/1500**。

## 三百四十三、`saveLedger` 的返回键在 `record()` 重建记录时被**静默丢掉**（第二个实例：`cap`）—— 把不变式做成守卫（N138）（2026-09-28）

**先观测**：`git log -1` = `54fed3e`（N137）、`git status --porcelain` **空**。
顺着上一轮"某句话对一条路径成立、对另一条不成立"的线，这轮核**同一个字段在两个面里的可见性**。

**找到了什么**：`loop_core.record()` 是**逐字段重建** `result.ledger` 的 ——
`{ok, error, rounds, firstRound, conflict, alien, merged}`，而 `saveLedger` 的返回键比它**多一个 `cap`**
（`writeRounds` 的返回值里有）。那个 `cap` 是 **N51 特意带上的「真实生效的上限」**（方案 §N51 修法①的原话），
`record()` 下面那行日志也一直在用它讲「台账已达上限 N 轮」 ⇒ **人看面有、机器面没有**：
只读 `--once --json` 的 agent 判不了"这份台账被裁到多少轮"，而裁剪正是 §N51 要防的静默
（更早轮次的记录只剩 `loop_briefs/round-N.md`，`cleanup.js` 把那批当孤儿）。

⚠ 这**就是 N112 的同一类**（`record()` 丢并回结果 `merged`）—— 当时只"再补一个字段"、没有通用判据，
于是同一个坑**第二次**踩。所以本轮不逐个字段打补丁，而是钉**不变式**。

**做了什么**（一处 + 一条通用守卫，不碰任何基线）：

| | 改前 | 改后 |
|---|---|---|
| `record()` 重建的键 | `ok,error,rounds,firstRound,conflict,alien,merged`（**7** 个） | 同上 + **`cap`**（写失败时 `null`，与 `merged \|\| null` 同一处置） |
| 守卫 | 只有 N80 那条**逐个字段**的精确键集（再加字段就得再补一条） | §N138 钉**键集两面相等**：`saveLedger` 的**三条返回路径**（正常 / 并回 / 撞车另存）与**真跑一轮**的记录 —— 少一个 = 写进去了读不到，多一个 = 承诺了一个它从不返回的字段 |
| 文档 | §七 只列了顶层字段 `ledger` | §七 补一块**嵌套 `ledger`** 的说明（与 `issueDetail[]`/`obs` 同一写法），并明写"别在这里抄键清单，守卫那面对得出来" |

**实测**：

| 判据命令 / 探针 | 实测 |
|---|---|
| 改动前（探针直读 `runRound` 的 `result.ledger`） | 记录键 **7** 个；`Object.keys(saveLedger(...))` 含 `cap`（并回路径 `merged,ok,error,rounds,firstRound,cap`） |
| 改动后 | 记录键 `ok,error,rounds,firstRound,conflict,alien,merged,cap`（**8**）、`cap=200`、`rounds=1`、`firstRound=1` |
| **负向对照**（临时去掉 `cap` 再跑套件） | §N138 第一条**当场红**：`记录键=…,merged`（7） vs `三路径并集=…,cap,merged,conflict,alien`（8）⇒ 守卫不空转；恢复后绿 |
| `node test/test_loop_ledger_view.js` | **78 项通过**（76 → 78） |
| `node test/test_loop_ledger_facts.js` | **72 项通过**（N80 的精确键集钉到 8 个键） |
| `node scripts/lint.js` / `node scripts/constraints.js --check` | 6 条规则 / 16 条文档数字全 ✓ |
| `npm run check` | **exit 0** |

**判据命令**：`node test/test_loop_ledger_view.js` · `node test/test_loop_ledger_facts.js` · `npm run check`。

**还剩什么**：① 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）——三个面都点着它、白名单里没有动作，这是设计；
② 同类**没被守卫覆盖**的地方还剩一处：`--status --json` 顶层键有 N82 的集合相等守卫，而 `rounds[]` 里**嵌套形状**
   （`issueDetail[]`/`obs`/`ledger`）目前只有 §N138 这一条对得出来，`obs` 那套更深的结构还没有等价守卫；
③ 余量：`loop_verify.js` **209/212**、`test_loop.js` **264/266**、`loop_act.js` **309/316**、`loop_diag.js` **346/383**、
   `night_core.js` **432/433**、`test_picks.js` **4114/4115**；④ 主文件 roadmap **1424/1500**（本节加完后的实测）。

## 三百四十四、§七 的**嵌套形状**（`obs` / `issueDetail[]`）此前**没有任何门核过** —— 加逐层形状比较器（N139）（2026-09-28）

**先观测**：`git log -1` = `15202a0`（N138）、`git status --porcelain` **空**。
顺着上一轮"同一个字段在两个面里的可见性"的线，这轮核**文档那两份嵌套契约是不是真的**。

**找到了什么**：文档 §七 里 `obs` 与 `issueDetail[]` 的**嵌套形状**是 N96/N107 写进去的（读 `--json` 的 agent
照它读数），而三条已有的文档契约守卫**全在顶层** —— §5 盯 `--status --json` 顶层键（N82）、§6 盯一轮记录的
顶层字段（N83）、§N138 盯 `ledger` ⇒ 往 `obs`/`issueDetail[]` 里加字段或改名，**文档会静默变旧**，
而照它读的人会去读一个不存在的键（N82 上线当天抓到的那类漂移，只是下一层）。

加这一节**当场抓到两件事**：① 文档里 `thresholds` 只是个**光名字**（实测有三个键
`staleWarnDays`/`staleErrDays`/`lagWarnDays`）⇒ 补全；② **我自己第一版解析器错了**：`flow`/`products` 被误判成数组
（`rest.indexOf("[")` 撞上了更深层的 `daysWithGaps[{…}]`）⇒ 判据改成"紧跟名字的第一个字符是 `[`"，套件当场红。

**做了什么**（`test/test_loop_docs.js` §7；新文件、零站点基线 ⇒ 不动任何棘轮）：三个纯函数
`balancedBlock`（取配平的花括号块，嵌套层数不限）+ `parseShape`（`{a, b{c}, d[{e}], f|null}` → spec 树）+
`cmpShape`（**逐层两面**：对象层比键集、`[...]` 比**元素 0**、文档没展开的当叶子、`|null` 允许 null），
配三条断言 + 一条自测：

| 判据 | 实测 |
|---|---|
| 文档 `obs` 形状 × **真跑一轮**的 `obs`（临时根，hermetic） | 文档顶层 **9** 个键 / **逐层一致** |
| `issueDetail[]` 的**每一条**（不是只看第一条） | 实测 **3** 条，逐层一致 |
| **真数据根**的**投射后** obs（覆盖临时根取不到的深层） | `flow.daysWithGaps[]` **3** 条 / `latest` **有** / 逐层一致 |
| 自测（合成四份） | 基准干净；少键 `["obs.flow.maxRows"]`、多键 `["obs.products.whatever"]`、**深层** `["obs.flow.daysWithGaps[].oops"]` 三个方向都被抓到 |

⚠ 另一处坑（第一版真踩了）：拿 `observe()` 的**原始输出**去比会得到一屏假"多键"
（`dir`/`now`/`flowLatest`/`marketLatest.mtime`…）—— 文档写的是**投射后**那一份，必须走
`loop_obs_facts.obsFacts`（唯一实现）。
⚠ **负向对照实测**（证明不空转）：把文档里 `flow.maxRows` 改成 `maxRowsX` ⇒ §7 三条**当场红**
（`少：obs.flow.maxRowsX 多：obs.flow.maxRows`），`issueDetail` 那条不受影响；恢复后绿。

**判据命令**：`node test/test_loop_docs.js` ⇒ **12 项**（8 → 12）· `node scripts/constraints.js --check` ⇒ ✓ · `npm run check` ⇒ **exit 0**。

**还剩什么**：① 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）——三个面都点着它、白名单里没有动作，这是设计；
② 嵌套形状现在有守卫的是 `obs`/`issueDetail[]`/`ledger` 三块；`plan`/`executed`/`git`/`brief` 这些**同级的对象**仍只被 N83 的顶层名单覆盖（加字段不报）；
③ 余量：`loop_verify.js` **209/212**、`test_loop.js` **264/266**、`loop_act.js` **309/316**、`loop_diag.js` **346/383**、
   `night_core.js` **432/433**、`test_picks.js` **4114/4115**；④ 主文件 roadmap **1463/1500**（余 **37** 行 ⇒ 下一节会触顶，届时应先 `node scripts/archive_roadmap.js --keep=22 --apply` 再追加，别放宽上限）。

## 三百四十五、L4 深验的**命中面**只认 `picks_` 前缀 ⇒ 漏掉 `picks_core` 依赖闭包里的 9 个文件，「改动不涉及选股链」是假话（N140）（2026-09-28）

**先观测**：`git log -1` = `449a05f`（N139）、`git status --porcelain` **空**；主文件 roadmap **1463/1500**
（← 本轮先按它给的命令归档：`node scripts/archive_roadmap.js --keep=22 --apply` ⇒ **1463 → 1085 行 / 23 节**，
7 节搬进新分片 `docs/roadmap/2026-Q3-8.md`，单片最大 2485/2500 —— 零丢失、幂等）。

**找到了什么**（顺着上一轮"判据面"的线）：L4 的命中判据一直是**看文件名前缀** ——
`(ctx.touched||[]).filter(f => /src\/core\/picks_/.test(f) || /src\/fetch\/.*fetch/.test(f))`。
实测 `src/core/picks_core.js` 的静态 require 闭包：**src/ 下 32 个文件，旧判据只命中 23 个**，
漏掉 9 个 —— `src/shared/fresh_require.js`、`src/shared/tz.js`、`src/core/quality.js`、`src/core/signals_core.js`、
`src/core/history_core.js`、`src/core/history_index.js`、`src/core/leftside_core.js`、`src/core/backtest_core.js`、
`src/core/sentiment_ledger.js`（都是 picks_core 直接/间接 `require` 的）。

⇒ 在 `--deep` 那一档，L4 会印「**改动不涉及选股链**：<文件列表>」并**跳过** `test_picks --fast` ——
而那份名单里可能就有 `fresh_require.js`（数据新鲜度层，改它必然改选股读数）。**一句假话**，
且错的方向最要命：`npm run check` **有意不跑** `test_picks`（`deploy/ci.sh` 抬头写着"不含 `test/test_picks.js`"）
⇒ 一次涉选股链的改动可以只过 `check` 就被提交，而 L4 的本意正是"选股链改动绕不过选股套件"。

**做了什么**（判定面搬进新模块 + 一行接线）：

| | 改前 | 改后 |
|---|---|---|
| 命中判据 | `verifyDeep` 里一行正则（`picks_` 前缀 + 抓取层） | `src/core/loop_picks_deps.js`（**78 行**，Loop Engineering **第十八件**）：闭包 = 从入口沿**相对 `require`** 走的传递闭包（本仓零 npm 依赖 ⇒ 相对引用就是全部边），入口 `picks_core.js`；抓取层宽口径原样保留 |
| 判不了时 | （不存在这种情形 —— 正则永远能跑） | **保守**：入口读不到 / 闭包为空 ⇒ **所有** touched 都算命中，`unknown:true` 并由 check 文案如实说"闭包扫不出来" |
| `loop_verify.js` | 208 行 | **210** 行（上限 212 ⇒ 不触棘轮） |

**实测**：闭包 **32** 个 src 文件；`hits(闭包全体)` ⇒ **32/32 命中**（旧判据 23/32）；9 个成员 **9/9** 命中，
而**闭包外**的 `src/core/auth_core.js`、`public/js/x.js` ⇒ **0** 命中；坏 root（不存在的目录）⇒
`hit` = 全部 touched 且 `unknown:true`。

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_ledger_view.js` | **82 项通过**（78 → 82：§N140 四条） |
| ⚠ **负向对照**（把 `verifyDeep` 换回旧判据再跑） | §N140 端到端那条**当场红**：`闭包成员 ⇒ 起 0 次进程`；恢复后绿 |
| `node scripts/lint.js` | 6 条规则 ✓（含 ③"src 模块都要有测试提到" —— 新模块被 §N140 提到） |
| `node scripts/constraints.js --check` | ✓（`src-modules` 当场抓到 **"AGENTS.md 写 92，实测 93"** ⇒ 已同步成 93 / `src/core` 54 / 十八件） |
| `npm run check` | **exit 0** |

**判据命令**：`node test/test_loop_ledger_view.js` · `node scripts/lint.js` · `node scripts/constraints.js --check` · `npm run check`。

**还剩什么**：① 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）——三个面都点着它、白名单里没有动作，这是设计；
② 命中面现在是**闭包**，但 L4 仍只在 `--deep` 下开（默认路径不跑 `test_picks`）—— 这是有意的成本取舍（`--fast` 约 20 秒），
   而无人值守那一轮**默认不带 `--deep`** ⇒ 真跑时它仍只过 `npm run check`；
③ 余量：`loop_verify.js` **210/212**、`test_loop.js` **264/266**、`loop_act.js` **309/316**、`loop_diag.js` **346/383**、
   `night_core.js` **432/433**、`test_picks.js` **4114/4115**；④ 主文件 roadmap 归档后 **1085** 行 + 本节。

## 三百四十六、**门禁成员资格**没有守卫：27 个 `test_*.js` 里 3 个不在门里，而「为什么不在」只在散文里（N141）（2026-09-28）

**先观测**：`git log -1` = `edeb101`（N140）、`git status --porcelain` **空**；`--dry` 第 **43** 轮、诊断 5 条（blocker 1）、
计划 2 条（agent 2）、exit 0。顺着"判据面"这根线，这轮核**"哪些守卫会被跑"这件事本身有没有守卫**。

**找到了什么**：`npm run check` 是本仓唯一的门，而**新增一个套件、谁都没接**不会让任何东西变红 ——
一个几百行的守卫就那样躺在 `test/` 里没人跑（本仓把这类叫"唯一守卫靠人记得跑 = 缺口"，N93/N102/N133 都是它）。
实测：磁盘上 **27** 个 `test_*.js`，**24** 个在 `check` 里，**3** 个不在 —— `test_picks.js`（≈24 分钟 / 2.8GB）、
`test_render_diff.js` 与 `test_split_modules.js`（都要**跑着的服务 + headless Chrome**）。
三者各有正当理由，但**理由只散在 `docs/deploy.md` 的散文里**：`deploy/ci.sh` 自己只点名了 `test_picks`
⇒ 「有意不跑」与「忘了接」在 CI 那一面**分不开**（读 ci.sh 的人会以为门里就是全部）。

**做了什么**（一处文案 + 一条守卫，不碰任何基线）：

| | 改前 | 改后 |
|---|---|---|
| `deploy/ci.sh` 抬头 | 只点名 `test_picks` | 两个浏览器套件**逐条点名**（为什么不在门里、发布前怎么跑、在哪份文档里、守卫在哪） |
| 守卫 | 只有"`check` 的套件必须进 ci.sh"（两个方向，N134）——**没人管"盘上的套件有没有进门"** | `test/test_constraints.js` §5b2（纯函数 `classify141(list, gate, offline)`，可喂合成数据）：每个 `test_*.js` **要么在 `check` 里、要么在名单里**；名单**不许有僵尸项**；名单每一项**必须在 ci.sh 或 AGENTS.md 里被点名** |
| 文档 | — | `AGENTS.md` ⑥ⓓ 补一句指向它（离线门跑不到的套件要逐条点名） |

**实测**：

| 判据命令 | 实测 |
|---|---|
| 现状 | 盘上 **27** 个 / 名单 **3** 个 / 在门里 **24** 个；名单三项**都有出处** |
| ⚠ **负向对照**（把 ci.sh 那段点名删掉再跑） | §5b2 第二条**当场红**，点名 `**只在守卫里、没有出处**：test_split_modules.js`（= 改动前的状态）；恢复后绿 |
| 自测（合成数据） | 没接的进 `unregistered`、门里/名单里的都不进、名单僵尸项进 `stale` |
| ⚠ **自测当场抓到我自己一次口径错** | 合成数据喂了带 `test/` 前缀的名字，而真实口径是"盘上清单 = 裸文件名、门里清单 = `test/<裸名>`" ⇒ 判据拼出 `test/test/a.js`、自测红（自测的用处正在这里） |
| `node test/test_constraints.js` | **90 项通过**（87 → 90） |
| `node scripts/constraints.js --check` / `npm run check` | ✓ 16 条文档数字 / **exit 0** |

**判据命令**：`node test/test_constraints.js` · `node scripts/constraints.js --check` · `npm run check`。

**还剩什么**：① 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）——三个面都点着它、白名单里没有动作，这是设计；
② 三个离线不跑的套件仍是**靠人记得跑**（`test_picks` 24 分钟、两个浏览器套件要服务）—— 本轮只保证"它们的缺席是**明写**的、不是忘了接"，
   没有（也不该）让它们进 `npm run check`；
③ 余量：`loop_verify.js` **210/212**、`test_loop.js` **264/266**、`loop_act.js` **309/316**、`loop_diag.js` **346/383**、
   `night_core.js` **432/433**、`test_picks.js` **4114/4115**；④ 主文件 roadmap **1170/1500**（本节加完后的实测）。

## 三百四十七、`--dry` 的 `unactionableBlockers` 报的是**blocker 总数** ⇒ 与同一份载荷里的 `plan` 自相矛盾（N142）（2026-09-28）

**先观测**：`git log -1` = `505e7e5`（N141）、`git status --porcelain` **空**；`--dry` 第 **43** 轮、诊断 5 条（blocker 1）、
计划 2 条（agent 2）、exit 0。这轮核的是"N132 那句「有 blocker 而**没有可用动作**」到底是**哪个数**在说它"。

**找到了什么**（探针，两个数据根各跑一次 dry）：

| | `counts.blocker` | `plan` | `unactionableBlockers` |
|---|---|---|---|
| 真数据根 | **1** | **2** 条 `agent.dossier` | **1** ← 自相矛盾 |
| 空数据根（把 `--dir` 打错一个字的形态） | **1** | **13** 条 `data.chain-step` | **1** ← 同一个毛病 |

⇒ `--dry` 那一支（`loop_core` 的 dry 早退）把 `diag.counts.blocker`（**总数**）直接塞进这一格，
而真跑那一支用的是 `countBlockers(diagAfter)`（**跑完之后仍在的**）。而"有 blocker 而没有可用动作"
正是 N132 聚合面、也是运维 agent 用来判"这不是收敛、要人接"的那一句
⇒ 一个只读 `--json` 的 agent 会据此**放弃一个本来有 13 条动作的问题**（错的方向与 N136/N140 同族：读数替读者做了错的判断）。

**做了什么**（一处 + 一个纯函数，真跑那一面一字不动）：

| | 改前 | 改后 |
|---|---|---|
| `--dry` 轮 | `diag.counts.blocker`（总数） | `unactionableOf(diag)` = **`actionIds` 为空的** blocker 数（**静态**那一问；已从 `loop_core` 导出） |
| 真跑轮 | `countBlockers(diagAfter)`（跑完之后仍在的） | **一字不动**（**动态**那一问） |
| 文档 | §七 的"两条读法" | 改"**三条读法**"：明写这两面**不是一个量、别跨轮次直接比**（`--skip`/`--focus` 挡住的情形仍由 N44/N45 两句警告单独说） |

**实测**：真数据根 dry ⇒ `blocker 1 / plan 2 / unactionable **0**`；空数据根 dry ⇒ `blocker 1 / plan 13 / unactionable **0**`；
纯函数两方向 ⇒ 有动作 `0` / 没动作 `2`（非 blocker 不算）。

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_report.js` | **102 项通过**（99 → 102：§N142 三条） |
| ⚠ **负向对照**（dry 那一支换回 `diag.counts.blocker` 再跑） | 端到端那条**当场红**（`blocker=1 / plan=13 / unactionableBlockers=1`），"真跑没被改"那条同时红；恢复后绿 |
| `node scripts/lint.js` / `npm run check` | 6 条规则 ✓ / **exit 0** |

⚠ 写这条时自己踩了一次**夹具**坑：`runRound` **不传 `steps`** ⇒ 产物面看不见 ⇒ `chain.product-missing` 那条 blocker
根本不出现（第一版端到端是 `blocker=0 / plan=0` 红的）⇒ 夹具补 `steps` 才对。`loop_core.js` **402 → 412**（基线 445）。

**判据命令**：`node test/test_loop_report.js` · `node scripts/loop.js --once --dry --json` · `npm run check`。

**还剩什么**：① 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）——三个面都点着它、白名单里没有动作，这是设计；
② 同一个字段在 dry / 真跑两面**语义不同**这件事本身仍是"名字不够好"（§七 现在写明了，但没有改名 —— 改名会动机器面契约）；
③ 余量：`loop_verify.js` **210/212**、`test_loop.js` **264/266**、`loop_act.js` **309/316**、`loop_diag.js` **346/383**、
   `night_core.js` **432/433**、`test_picks.js` **4114/4115**；④ 主文件 roadmap **1214/1500**（本节加完后的实测）。

## 三百四十八、`blocked` 的**成因**：不许把「有动作、只是没做成」说成「没有可用动作」（N143）（2026-09-28）

**先观测**：`git log -1` = `ff93540`（N142）、`git status --porcelain` **空**；`--dry` 第 **43** 轮、诊断 5 条（blocker 1）、
计划 2 条（agent 2）、exit 0。顺着上一轮"哪一格在说'我修不了'"的线，这轮核**聚合面那句话**。

**找到了什么**（读真台账）：4 轮 `blocked` 里有 **3** 轮（第 39/41/42 轮）`plan` 里**有** `agent.dossier`、
`executed` 全是 `pending/agent`：

| 轮 | plan | executed | 聚合面原话 |
|---|---|---|---|
| 39 | 1（`agent.dossier`） | 1 × `pending/agent` | 「有 blocker 而**没有可用动作**」✗ |
| 40 | 0 | — | 同上 ✓（这一轮才是实话） |
| 41 | 1 | 1 × `pending/agent` | ✗ |
| 42 | 2 | 2 × `pending/agent` | ✗（而且聚合面**点名的就是它**） |

⇒ 同一份 `--status` 上面那行正说着「最近 10 轮里有 **7** 个动作**一直没跑**（等开闸 / 等 agent）」
—— **一屏两句话互相打脸**。更要紧的是"没有可用动作"会把人/agent 引向"白名单修不了、只能人写代码"，
实际是"等一个能开闸 / 能起 agent 的人"，**两者要采取的行动完全不同**。

**做了什么**（按证据说话，不猜；`scripts/loop.js` 的单轮汇总与 `--help`/AGENTS.md 口径一起统一）：

| | 改前 | 改后 |
|---|---|---|
| 有计划动作（`plan` 非空） | 「有 blocker 而**没有可用动作**」 | 「有 blocker 而**它那一轮一个动作都没做成**：N 个在等 <类别>」—— 类别来自 `executed[].wait`（新助手 `waitWordOf()`：`agent`→agent/人工、`gate`→开闸、`clock`→步骤守卫放行） |
| 计划为空 | 同上（这一支是对的） | 「有 blocker 而**没有可用动作**」（**不变**） |
| 老记录没写 `wait` | —（旧文案不看这个字段） | 如实说「N 个没做成（**台账没记在等谁**）」—— **绝不猜**成某一个闸门 |
| `scripts/loop.js` 单轮汇总 | 「有 blocker 但没有可用动作」 | 「有 blocker 但**没有做成任何动作**（在等开闸/等 agent/等收盘，见下面几行）」（与 `--help`/AGENTS.md 的退出码表同口径） |

**实测**：真数据根 `--status` 现在读作「最近 10 轮里有 4 轮 `blocked`（有 blocker 而**它那一轮一个动作都没做成**：
**2** 个在等 agent/人工 ⇒ 不是收敛、需要人/agent）：最近第 42 轮，blocker `health.error`」⇒ 与下一句
「7 个动作一直没跑（等开闸 / 等 agent）」**不再打架**。

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_ledger_view.js` | **88 项通过**（82 → 88：§N143 六条，含端到端真 CLI 两面同源） |
| ⚠ **负向对照**（把那一句换回旧文案再跑） | §N143 **4 条当场红**（含端到端「人看面含旧句=true」）；恢复后绿 |
| `node scripts/lint.js` / `npm run check` | 6 条规则 ✓ / **exit 0** |

⚠ 写这一节时 ASCII 引号那个老坑又踩了一次（`chk` 的标题里写了 `"这一轮"` ⇒ SyntaxError，两处）——
改成 `「」` 后过。`loop_ledger.js` **548 → 566**（未入长度棘轮）。

**判据命令**：`node test/test_loop_ledger_view.js` · `npm run loop:status` · `npm run check`。

**还剩什么**：① 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）——三个面都点着它、白名单里没有动作，这是设计；
② 聚合面这一句现在与"一直没跑"那行一致，但**同一事物的三个编号**（轮号 4 轮 / 本轮 2 个 action / 窗口 7 个 action）仍在同一屏并列 —— 读者要自己分清口径（本节把它们写清了，没有改结构）；
③ 余量：`loop_verify.js` **210/212**、`test_loop.js` **264/266**、`loop_act.js` **309/316**、`loop_diag.js` **346/383**、
   `night_core.js` **432/433**、`test_picks.js` **4114/4115**；④ 主文件 roadmap **1249/1500**（本节加完后的实测）。

## 三百四十九、数据根里的**环路留证存量**没有任何视图看得见（N144）（2026-09-28）

**先观测**：`git log -1` = `5f0ff91`（N143）、`git status --porcelain` **空**；`--dry` 第 **43** 轮、诊断 5 条（blocker 1）、
计划 2 条（agent 2）、exit 0。顺着"哪些字节**判据看不见**"这条线（上一轮在台账读数、这轮从 `backups/` 挪到**数据根**）。

**找到了什么**（探针）：临时根里放一份 `loop_log.json.corrupt-*`（N71 隔离副本）、一份 `loop_log.json.tmp`
（写台账的中间文件）、一份 `loop_log.json.shape-*`（形状留证）——

| 面 | 改前 |
|---|---|
| `--status` 人看面 | 一个字都没有 |
| `--status --json` | `quarantined:null`、`quarantinePending:null`、`conflicts:` 空 ⇒ 读不出它们存在 |
| `cleanup.js` 报告段 | 只有 `loop_briefs/`、`loop_botched/`、停车区、`backups/` —— 这三类一个都不提 |

⇒ 典型的**判据看不见的字节**（本仓对 `backups/` 正是这么批评的），而它们与 `loop_botched/` 同级：
**不可重生成的现场**（`.tmp` 还是"上一次写台账没完成"的唯一痕迹）。

**做了什么**（**一份实现、两个视图**）：

| | 改前 | 改后 |
|---|---|---|
| 命名口径 | 散着（`conflictFacts` 在 CLI 里只管一层） | `loop_ledger.rootEvidenceFacts(dir)` —— 五类（`corrupt`/`shape`/`tmp`/`conflict`/`lock`）的**唯一真相源**，返回 `{files[{name,kind,bytes,at}],bytes,kinds}`；**无关文件一个都不算** |
| `--status` | 无 | 人看一行「数据根留证：N 份 / X KB（corrupt a · shape b · tmp c · conflict d · lock e）」+ 机器面新键 **`rootEvidence`** |
| `cleanup.js` | 无 | 报告段一行 + 「本项**没有删除档位**」+ 一句"都是不可重生成的现场、要清只能人工确认已处理" |
| `attention`/`needsHuman` | — | **有意不进**（老现场不该让每一轮都喊人；并发留证照旧进 N112 那一条） |

**实测**：扫描器五类各 1 份 ⇒ `kinds={"conflict":1,"corrupt":1,"lock":1,"shape":1,"tmp":1}`、无关文件（`picks_log.json`/`unrelated.txt`）不算；
`--status` 人看面「5 份」、`--json` 的 `rootEvidence.files` 5 条；干净根 ⇒ 「0 份（没有）」且 `kinds` 为空；
只有三类时 `attention` **0 条**、`needsHuman` 仍 false。

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_ledger_view.js` | **91 项通过**（88 → 91：§N144 三条） |
| `node test/test_loop_cleanup.js` | **29 项通过**（27 → 29：报告段点名 + 不许进删除计划） |
| `node test/test_loop_docs.js` | **12 项通过**（§七 契约 **37 → 38** 键，N82 那面当场核到） |
| `node scripts/lint.js` / `npm run check` | 6 条规则 ✓ / **exit 0** |

⚠ **夹具三次踩坑**（都写进注释了）：① 台账用 `{}`（0 轮）会走 N59 的"空台账先返回"⇒ 证据行根本到不了；
② 留证必须在写台账**之后**造 —— `saveLedger` 自己会用 `loop_log.json.tmp` 再改名，先造好会被它吃掉（只数到 4 类）；
③ 拿带 `.conflict-*` 的根去验"留证不许喊人"会验错对象（并发留证**本来就该**进 `attention`，N112）。

⚠ **门禁又抓到两处**（都是"新键 / 新 require"的连带义务，两处都是全门红的真原因）：
① `cleanup.js` 会被**三个套件单独复制进临时树**跑（`test_archive_park.js` / `test_loop_ledger_view.js` /
`test_loop_regressions.js`：那些树里没有 `src/core/`）⇒ **模块级 `require("../src/core/…")` 让清理器在夹具里
直接起不来**（`MODULE_NOT_FOUND`）⇒ 包 try/catch 并如实说"判不了"（不许静默当成"没有留证"）；
② `test_loop_cli.js` 的 **N86**（"`--status --json` 的每个键都要在 `note` 里点过名"，实测旧 note 只提过 10/29）
当场抓到 `rootEvidence` 没被点名 ⇒ `note` 补一句口径。

**判据命令**：`node test/test_loop_ledger_view.js` · `node test/test_loop_cleanup.js` · `node scripts/loop.js --status` · `npm run check`。

**还剩什么**：① 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）——三个面都点着它、白名单里没有动作，这是设计；
② 这五类留证现在**看得见但没人清**（有意：本项没有删除档位）—— 存量多了要靠人逐条确认，没有"批量退役"判据（`cleanup.js` 的 `--only` 里没有它们）；
③ 余量：`loop_verify.js` **210/212**、`test_loop.js` **264/266**、`loop_act.js` **309/316**、`loop_diag.js` **346/383**、
   `night_core.js` **432/433**、`test_picks.js` **4114/4115**；④ 主文件 roadmap **1317/1500**（本节加完后的实测）。

## 三百五十、**起点门禁本来就是红的**没有任何跨行因果提示（N145）（2026-09-28）

**先观测**：`git log -1` = `f18bd20`（N144）、`git status --porcelain` **空**；`--dry` 第 **43** 轮、诊断 5 条（blocker 1）、
计划 2 条（agent 2）、exit 0。这轮核**回滚那一行**（上一轮是台账读数、这一轮是"失败归因"）。

**找到了什么**（探针真踩到）：在仓库根放一个 `_probe_gate_scenario.txt`（**被 `.gitignore` 祝福**：`/.gitignore:16:/_*.txt`）——

| 观察 | 实测 |
|---|---|
| `git status --porcelain` | **空** ⇒ 环路看到的是"工作区干净"（`gitUsable=true`、`droppedByDirty=[]`） |
| 门禁探针 | **2 处违例**（`[layers] 根目录残留` + `[constraints] root-files 写 11 实测 12`）⇒ `gate.red` blocker |
| 计划 | 4 条 `agent.dossier`（`gate.red` 2 + `health.error` 2）、`unactionableBlockers=0` |
| 回滚那行（旧文案） | 「✗ 代码侧门禁未过 ⇒ 回滚：…」——**读起来像"你这轮改坏了门禁"** |

⇒ R2 对"起点**不干净**"专门禁用代码动作，而"起点**门禁红**"什么都没有；门禁探针在动作**之前**跑
（`gates.violations` 就是动手之前那几处），可 L3 只认"`npm run check` 全绿"⇒ 只要它们还在，
任何代码动作都会被判红并回滚。**红线不许放松**（"改动必须能过全门"），所以本轮只把**因果**说清。

**做了什么**（两处文案 + 一次 ctx 注入，`loop_core` 411 → 418 行、`loop_phase` 99 → 105 行）：

| 位置 | 改后 |
|---|---|
| `loop_core`（探针那行之后） | 「⚠ 起点门禁**本来就是红的**（2 处，见上）：本轮若做代码动作，L3 会因**这同一个**原因判红并回滚 —— 那**未必**是本轮改动造成的；先跑 `npm run lint` 把那几处处理掉再让环路改代码」（>1 处时再补一句"就算修对一部分，其余仍在 ⇒ 仍可能判红"） |
| `loop_phase.derive`（回滚那一行） | 末尾追加「（⚠ 起点门禁**本来就是红的**：N 处违例，见本轮开头的探针 —— 这次没过**未必**是本轮改动造成的）」（`gates` 由 `loop_core` 注入 ctx） |

**实测**：`derive` 单测（起点红 2 处）⇒ 回滚行含「未必」+ 违例数；起点全绿 ⇒ 那句一个字都不出现；
端到端真一整轮（壳缓存违例 + `npm run check` 红）⇒ `phase=failed`、轮内 **2** 处警告、**回滚那一行**里既有
「代码侧门禁未过」又有「未必」。

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_round.js` | **47 项通过**（44 → 47：§N145 三条） |
| ⚠ 负向对照（把 `derive` 那半句去掉再跑） | §N145 那条**当场红**（「（没有那句）」）；恢复后绿 |
| ⚠ 顺带收紧了一条**自己写空的**断言 | 端到端那条原先只查"整轮日志里出现过" ⇒ 会被**轮内另一处**警告顺带满足 ⇒ 改成**同一行**里同时有「代码侧门禁未过」与「未必」 |
| `node scripts/lint.js` / `npm run check` | 6 条规则 ✓ / **exit 0** |

**判据命令**：`node test/test_loop_round.js` · `npm run loop:dry` · `npm run check`。

**还剩什么**：① 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）——三个面都点着它、白名单里没有动作，这是设计；
② "起点红 ⇒ 代码动作注定被回滚"这件事**仍然只靠文案提醒**：没做成机械判据（要把 `gates.violations` 映射到"哪些动作能修它"，
那是 N108 那种**逐规则**知识；泛化会新增耦合，本轮不做）；
③ 余量：`loop_verify.js` **210/212**、`test_loop.js` **264/266**、`loop_act.js` **309/316**、`loop_diag.js` **346/383**、
   `night_core.js` **432/433**、`test_picks.js` **4114/4115**；④ 主文件 roadmap **1361/1500**（本节加完后的实测）。

## 三百五十一、N144 的扫描器认的是**我自己编的名字**（`.shape-*`）⇒ 形状留证永远数不到（N146）（2026-09-28）

**先观测**：`git log -1` = `a685bb1`（N145）、`git status --porcelain` **空**；这轮做的是**复核上一轮刚加的东西**
（"它真的在数真东西吗？"）。

**找到了什么**：`rootEvidenceFacts` 的 shape 那一行写的是 `/^loop_log\.json\.shape-/`，而**真写入器**
（`loop_ledger.loadLedger`，第 105 行 `const target = p + ".shapes-bad"`）写的是**固定名** `loop_log.json.shapes-bad`
（N31："只存第一次，免得每轮复制一遍"）⇒ 我那一类**永远为 0**。更糟的是 N144 的守卫**自己编了 `.shape-<时间戳>`
铺夹具** ⇒ 它绿着、而现实没被覆盖 —— **"守卫被自造夹具喂饱"**（本仓 `test_loop_docs.js` §4 的自测、§N82 自测都是为这个立的）。

**做了什么**（不只是改个正则）：

| | 改前 | 改后 |
|---|---|---|
| shape 正则 | `/^loop_log\.json\.shape-/`（**编的**） | `/^loop_log\.json\.shapes-bad$/`（**真名**，固定名无时间戳） |
| 判据形态 | 自造文件名铺夹具（名字两边都是我编的 ⇒ 恒真） | **行为式**：用真 `loadLedger` 造留证 —— 喂坏 JSON ⇒ 真改名成 `.corrupt-<ts>`；喂坏形状（`issues` 不是数组）⇒ 真另存成 `.shapes-bad`；再拿**写入器自己返回的路径**当靶子问扫描器认不认 |
| 负向 | — | 编出来的 `.shape-<ts>` **必须不**被认（"再编一个名字"不会静默通过） |

**实测**：`写入器写出：loop_log.json.corrupt-2026-09-28T14-42-13-248Z / loop_log.json.shapes-bad / loop_log.json.tmp ⇒ 扫描器 {"corrupt":1,"shape":1,"tmp":1}`；
连带把 N144 的夹具（两处）与 `test/test_loop_cleanup.js` §N144 的夹具/断言都换成真名。

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_ledger_view.js` | **93 项通过**（91 → 93：§N146 两条） |
| `node test/test_loop_cleanup.js` | **29 项通过**（夹具换真名后仍绿） |
| ⚠ **负向对照**（把正则换回编出来的那个） | §N144 三条 + §N146 两条**五条当场红**（`kinds` 少 `shape`、人看面「5 份」→「4 份」）；恢复后绿 |
| `node scripts/lint.js` / `npm run check` | 6 条规则 ✓ / **exit 0** |

**判据命令**：`node test/test_loop_ledger_view.js` · `node test/test_loop_cleanup.js` · `npm run check`。

**还剩什么**：① 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）——三个面都点着它、白名单里没有动作，这是设计；
② 教训是**一般性**的：只要"判据两边的名字"里有一边是手写的，就可能两边都写错而自洽 —— 本次只修了这一处，
   其它"名字来自两处"的地方（如 `BRIEF_RE`、`.conflict-*`）已由各自套件用真产物喂过（N76/N112），暂无同类嫌疑；
③ 余量：`loop_verify.js` **210/212**、`test_loop.js` **264/266**、`loop_act.js` **309/316**、`loop_diag.js` **346/383**、
   `night_core.js` **432/433**、`test_picks.js` **4114/4115**；④ 主文件 roadmap **1397/1500**（本节加完后的实测）。

## 三百五十二、R2 丢掉的代码/agent 动作在人看面上**一声不吭**（N147）（2026-09-28）

**先观测**：`git log -1` = `79ab5e7`（N146）、`git status --porcelain` **空**；`--dry` 第 **43** 轮、诊断 5 条（blocker 1）、
计划 2 条（agent 2）、exit 0。这轮把 N44/N45 那条"计划被砍要说清"的纪律**逐种情形过一遍**。

**找到了什么**：三种"计划被参数之外的东西砍了"——

| 情形 | 有没有人看面的警告 |
|---|---|
| `--focus` 挡在外面 | 有（N44，2026-09-27） |
| `--skip` 排除 | 有（N45，2026-09-27） |
| **起点脏 / git 读不到**（R2 红线） | **没有**（`loop_core` 只 `filter` + 记 `droppedByDirty`/`droppedGitUnsafe`） |

⇒ `--dry` 只印「计划 **0** 个动作」+「有 blocker 但没有可用动作」，读起来就是"白名单修不了、只能人写代码"；
真相是"有动作、被**起点状态**挡下"——两者的下一步完全不同（一个要改代码，一个只需 `git commit` 一下把工作区弄干净）。

**做了什么**（一处）：`loop_core` 在丢弃之后补一行 ——
「⚠ 本轮**不执行** N 个代码/agent 动作（R2：起点`不干净`/`git 读不到`）：<点名> ⇒ **这不是「没有可用动作」**，
是**起点状态**把它们挡下了；先提交/清理工作区（或修好 git）再跑（台账里记的是 `droppedByDirty`[/`droppedGitUnsafe`]）」。
两种成因用**同一句里的不同措辞**分开，台账字段名如实写出（机器面照旧从 record 读）。

**实测**（`test/test_loop_round.js` §N147，虚拟仓库 + 真一整轮）：

| 判据 | 实测 |
|---|---|
| 脏起点 + 计划里有代码动作 | 警告 1 行、点名 `shell-cache-bump`/`baseline-record`、含「不是「没有可用动作」」、`droppedByDirty` **2** 条、且**一个都没执行** |
| 干净起点（负向） | 那一句**一个字都不出现**、`droppedByDirty=[]`、`bump`/`record` 都 `ok` |
| ⚠ **负向对照**（把那一行去掉再跑） | §N147 第一条**当场红**（`警告行=0 条`）；恢复后绿 |

⚠ 夹具口径也踩了一次：`shellBad` 违例在**开了闸**时计划里有**两个**代码动作（`bump` + `record`），
第一版断言按 1 个写 ⇒ 当场红 ⇒ 改成按真实条数 2、并把两个名字都点名。

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_round.js` | **49 项通过**（47 → 49） |
| `node scripts/lint.js` / `npm run check` | 6 条规则 ✓ / **exit 0** |

**判据命令**：`node test/test_loop_round.js` · `npm run loop:dry` · `npm run check`。

**还剩什么**：① 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）——三个面都点着它、白名单里没有动作，这是设计；
② 三种"计划被砍"的情形现在都有警告了，但**它们各自是一段散文**（三处 log 调用）—— 没有统一的"计划为什么短了"结构（例如一个 `planDropped:{dirty,gitUnsafe,freshHealth,focus,skip}` 机器面）；
③ 余量：`loop_verify.js` **210/212**、`test_loop.js` **264/266**、`loop_act.js` **309/316**、`loop_diag.js` **346/383**、
   `night_core.js` **432/433**、`test_picks.js` **4114/4115**；④ 主文件 roadmap **1441/1500**（本节加完后的实测；再一节会触顶）。

## 三百五十三、一轮的**参数身份**（`--focus`/`--skip`）不进记录 ⇒ 台账里的短计划解释不了、也复现不了（N148）（2026-09-28）

**先观测**：`git log -1` = `219508d`（N147）、`git status --porcelain` **空**；
主文件 roadmap **1441/1500**（← 本轮先按它给的命令归档：`node scripts/archive_roadmap.js --keep=22 --apply`
⇒ **1441 → 1021 行 / 23 节**，8 节搬进已有的 `docs/roadmap/2026-Q3-8.md`（11 节 / 574 行，上限 2500）——零丢失、幂等）。

**找到了什么**（把「读数要带身份」这条纪律套到**参数**上）：读真台账的 42 轮，键集实测 32 个 ——
**没有一个键带 `focus`/`skip`**：

| 事实 | 实测 |
|---|---|
| 真台账出现过的字段 | `at, brief, briefWrite, converged, counts, dataDirInRepo, dataHardFail, dataUnverified, dir, droppedByDirty, droppedFreshHealth, droppedGitUnsafe, executed, git, gitUsable, healthRefreshed, issueDetail, issues, ledger, manual, ms, n, needsHuman, obs, phase, plan, revertHint, risk, stop, unactionableBlockers, unknownActions, verify`（**无 focus / 无 skip**） |
| 后果 | 同一份台账里，`--focus=data` 跑出来的一轮与默认那轮**看不出区别**：读者既解释不了「这一轮计划为什么这么短」，也复现不了它 |

**做了什么**（一处 + 一行打印；`loop_core` **422 → 429**，基线 445）：

| | 改前 | 改后 |
|---|---|---|
| 记录字段 | 无 | `focus` = **生效值**（没给 `--focus` 时是**全部 FOCUS 列表**）· `skip` = 没给时 `[]`（**不省键**） |
| 轮内打印 | 无 | 「本轮参数：focus=… · skip=…」（默认值照印「全部（默认）/ 无」，免得读者以为「没印 = 没限制」） |
| §七 契约 | 33 个必在字段 | **34** 个（`test_loop_docs.js` §6 那面当场核到） |

**实测**：`--focus=data --skip=data.flow-gap` ⇒ 记录 `focus=["data"] skip=["data.flow-gap"]`、轮内印 `focus=data · skip=data.flow-gap`；
默认轮 ⇒ `focus=["data","picks","gate","robust"]`（4 个 = 全部 FOCUS）、`skip=[]`，轮内印「全部（默认）· 无」。

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_round.js` | **51 项通过**（49 → 51：§N148 两条） |
| `node test/test_loop_docs.js` | **12 项通过**（契约 35 个 / 真跑记录 33 个、无遗漏） |
| `node scripts/lint.js` / `npm run check` | 6 条规则 ✓ / **exit 0** |

**判据命令**：`node test/test_loop_round.js` · `node test/test_loop_docs.js` · `npm run loop:dry` · `npm run check`。

**还剩什么**：① 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）——三个面都点着它、白名单里没有动作，这是设计；
② 其余**运行参数**（`--deep` / `--budget` / `--auto-commit` / `--allow-push` …）同样没进记录 —— 本轮只补了最影响「计划为什么这么短」的那两个；
③ 余量：`loop_verify.js` **210/212**、`test_loop.js` **264/266**、`loop_act.js` **309/316**、`loop_diag.js` **346/383**、
   `night_core.js` **432/433**、`test_picks.js` **4114/4115**；④ 主文件 roadmap **1059/1500**（归档 1441 → 1021，本节加完后实测）。

## 三百五十四、被 `--focus`/`--skip` 挡在外面的动作**不进记录**（N149）（2026-09-28）

**先观测**：`git log -1` = `7b7775f`（N148）、`git status --porcelain` **空**；`--dry` 第 **43** 轮、诊断 5 条（blocker 1）、
计划 2 条（agent 2）、exit 0。接着 N147/N148 往下数"计划为什么这么短"。

**找到了什么**：记录里的 `plan` 是**过滤后**的，而"被 `--focus`/`--skip` 砍掉的"只出现在人看面那两句警告里（N44/N45）
⇒ 只读 `--json` / 台账的 agent 看到「计划 **0** 条」，**分不清是"白名单修不了"还是"本来有 13 条、被人自己 `--skip` 掉了"**
（两者下一步完全不同）。实测（真数据根）：`--skip=data.chain-step` 会让 **13** 条全消失，而记录里一个字都不说。

**做了什么**（同一份 `plan()` 换参数再算一次取差集，**不另写过滤**；`loop_core` 429 → **439**，基线 445）：

| 字段 | 怎么算 |
|---|---|
| `droppedByFocus` | `plan({focus: 全部 FOCUS, skip: 真 skip})` − 真的计划 |
| `droppedBySkip` | `plan({focus: 真 focus, skip: []})` − 真的计划 |
| 元素形态 | **带身份**的 `action:<JSON args>` —— 与 `plan()` 自己的去重键**同源** |

⚠ **第一版只取 `action`**：`agent.dossier` 的不同 `topic` 被折叠成一个 ⇒ 差集**永远为空**（实测当场抓到，改成同源键）。
⚠ 夹具口径：`dataRepo()` 默认只计划 **1** 条（`data.flow-gap`），第一版断言按 chain-step 写 ⇒ 当场红 ⇒ 改成按真实计划的动作。

**实测**（`test/test_loop_round.js` §N149）：`--skip=data.flow-gap` ⇒ `droppedBySkip=["data.flow-gap:{\"days\":7}"]`、`droppedByFocus=[]`；
`--focus=gate` ⇒ `droppedByFocus=["data.flow-gap:{\"days\":7}"]`、`droppedBySkip=[]`；默认轮 ⇒ 两个列表都 `[]` 且 `plan` 非空。
真数据根（空根探针）复核：`--skip=data.chain-step` ⇒ `droppedBySkip` **13** 条（例 `data.chain-step:{"step":"character"}`）、
`--focus=gate` ⇒ `droppedByFocus` **13** 条。

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_round.js` | **53 项通过**（51 → 53） |
| `node test/test_loop_docs.js` | **12 项通过**（契约 34 → **36** 必在字段） |
| `node scripts/lint.js` / `npm run check` | 6 条规则 ✓ / **exit 0** |

**判据命令**：`node test/test_loop_round.js` · `node test/test_loop_docs.js` · `npm run loop:dry` · `npm run check`。

**还剩什么**：① 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）——三个面都点着它、白名单里没有动作，这是设计；
② 至此「计划为什么短」的**五种成因**（focus / skip / dirty / gitUnsafe / freshHealth）在记录里齐了；但**它们仍是五个平行列表**，
   没有一个"减法账"（计划 N 条 = 全量 M − 五种成因）—— 要读的人自己减；
③ `loop_core.js` **439/445**（余 **6** 行）⇒ 下一处改动要么压缩注释、要么按纪律拆分；
④ 余量：`loop_verify.js` **210/212**、`test_loop.js` **264/266**、`loop_act.js` **309/316**、`loop_diag.js` **346/383**；
   主文件 roadmap **1099/1500**（本节加完后的实测）。

## 三百五十五、证据包**不带「本轮参数」与「计划被谁砍过」**（N150）（2026-09-28）

**先观测**：`git log -1` = `b4b4044`（N149）、`git status --porcelain` **空**。接着 N147/N148/N149 往下走：
那三轮修的是**人看面**（N147）与**台账记录**（N148/N149），而证据包是**第三种读者** —— 外部 agent。

**找到了什么**：实测真证据包第 42 轮（**61 行**）：`focus` / `skip` / `dropped` / 「参数」**一个字都没有**
⇒ 一个拿到证据包的 agent 会把「计划里就这些」当成「该做的就这些」，而真相可能是**人自己** `--skip` 掉了 **13** 条
（它于是会去修一件人**明确排除**的事）。三种读者的覆盖情况：

| 读者 | N147/N148/N149 之后 |
|---|---|
| 人看面（轮内进度 + 汇总） | ✅ 有警告（N44/N45/N147）+ 参数行（N148） |
| 台账记录（`--json` / `loop_log.json`） | ✅ `focus`/`skip`（N148）+ `droppedBy*` 五个列表（N149） |
| **证据包（交给 agent 的那份）** | ❌ **一个字都没有**（本轮补上） |

**做了什么**（`loop_core` 传 2 个 meta 字段 + `loop_brief` 渲染；`loop_brief` 未入长度棘轮）：

| | 内容 |
|---|---|
| `meta.params` | `{focus, skip, focusDefault}` ⇒ 证据包抬头「- 本轮参数：focus=… · skip=…」（默认值照印「全部（默认）/ 无」） |
| `meta.dropped` | `{focus, skip, dirty, gitUnsafe, freshHealth}` ⇒ 「- ⚠ **计划被挡下**（**不是**「白名单里没有动作」）：--focus 挡在外面 N 条（…）；--skip 砍掉 N 条（…）」 |
| 老调用方 | `meta` 里没有 `params` ⇒ **整块跳过**（不崩、不许编） —— `test_loop.js` 那条纯渲染断言仍绿 |

⚠ 写这一节时又踩了一次 **ASCII 引号**（`loop_brief` 里写 `"这一轮本来能做多少"` ⇒ SyntaxError），改 `「」` 后过。

**实测**：纯渲染（带参数与被挡动作）⇒ 两行都在、点名 `agent.dossier:{}` 与 `data.flow-gap:{"days":7}`；
老调用方 ⇒ 无那两行且不崩；默认轮 ⇒ 「focus=全部（默认） · skip=无」且没有被挡块；
**端到端真 CLI 真写盘**：`--focus=data --skip=data.chain-step,data.flow-gap` 那一轮的证据包（**47 行**）里带上参数行与
「**--skip 砍掉 13 条**（`data.chain-step:{"step":"character"}`…）」（exit 4：计划全被 skip ⇒ `blocked`，但证据包照写）。

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_report.js` | **105 项通过**（102 → 105：§N150 三条） |
| `node scripts/lint.js` | 6 条规则 ✓（`loop_core` **445 = 基线**，未越线） |
| `npm run check` | **exit 0** |

**判据命令**：`node test/test_loop_report.js` · `npm run check`。

**还剩什么**：① 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）——三个面都点着它、白名单里没有动作，这是设计；
② `loop_core.js` **445 = 基线 445**（容差 5 ⇒ 实际余 **5** 行）⇒ 下一处改动必须压缩注释或拆分；`loop_verify.js` **210/212** 同理；
③ 三种读者（人看面 / 台账 / 证据包）现在都带参数与「被挡下」，但它们**各写了一遍文案**（三处 log / 字段 / 渲染）—— 没有共同的「这一轮本来能做多少」结构；
④ 余量：`test_loop.js` **264/266**、`loop_act.js` **309/316**、`loop_diag.js` **346/383**；主文件 roadmap **1142/1500**（本节加完后的实测）。

## 三百五十六、还拆分债：`loop_core.js` 445 = 基线 445 ⇒ 搬出"计划 + 参数差集"并给出**减法账**（N151）（2026-09-28）

**先观测**：`git log -1` = `0891559`（N150）、`git status --porcelain` **空**；每轮开头照例看一遍热点文件余量 ⇒
**`loop_core.js` 445 = 基线 445**（容差 5 ⇒ 实际余 **5** 行）：N144–N150 七轮里我在它上面连着加了七处补丁。

**做了什么**（按本仓既定做法「热点文件只许拆分」）：

| | 改前 | 改后 |
|---|---|---|
| 计划 + 参数差集住在哪 | `loop_core.js` 里 7 行（N148/N149 三轮加的补丁） | `src/core/loop_plan_facts.js`（Loop Engineering **第十九件**），`loop_core` 只剩 **2 行**调用 |
| `loop_core.js` 行数 | **445 = 基线 445**（余 5） | **437**（余 **13**） |
| 减法账 | 五个平行列表，读者自己减 | 新模块同时给 `all`（**全量**）⇒ 记录新增 `planAll` ⇒ `planAll ≥ plan.length` 成了可断言的不变量 |
| 身份键 | 散在 `loop_core` 的行内 | 与 `plan()` 自己的去重键同源（`action + JSON.stringify(args)`），**只有一处** |

⚠ **搬而不改**的判据：N149/N150 的守卫**跨过这次搬迁仍然全绿**（`droppedByFocus`/`droppedBySkip` 的语义与身份键逐字未动）。
⚠ AGENTS.md 的模块计数同步（93 → **94**、`src/core` 54 → **55**、十八件 → **十九件**）——
约束门 `src-modules` 当场核到：`node scripts/constraints.js --check` ⇒ ✓ 一致（**94**）。

**实测**：`loop_plan_facts.facts({issues:[]})` ⇒ `all`/`planned` 都是空数组、`idsOf([])` = `[]`；
端到端减法账：`--skip=data.flow-gap` 那轮 `planAll=1 plan=0 droppedBySkip=1`（`planAll === plan.length + droppedBySkip.length` ✓）、
默认轮 `planAll=1 plan=1` 且两个差集都空。

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_round.js` | **55 项通过**（53 → 55：§N151 两条） |
| `node test/test_loop_report.js` | **105 项通过**（搬迁不许动语义） |
| `node test/test_loop_docs.js` | **12 项通过**（契约 36 → 37 必在字段：`planAll`） |
| `node scripts/lint.js` | 6 条规则 ✓（无文件超过基线，**7 个已变短**） |
| `npm run check` | **exit 0** |

**判据命令**：`node test/test_loop_round.js` · `node test/test_loop_report.js` · `node scripts/lint.js` · `npm run check`。

**还剩什么**：① 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）——三个面都点着它、白名单里没有动作，这是设计；
② `loop_core` 余 13 行、`loop_verify` **210/212**（余 2）、`test_loop` **264/266**（余 2）—— 下次轮到它们要先拆/压缩；
③ 「减法账」现在只覆盖**参数**那两处；起点脏 / git 读不到 / 健康面不可重取那三处仍只有各自的列表（`planAll` 与它们不等）；
④ 余量：`loop_act.js` **309/316**、`loop_diag.js` **346/383**；主文件 roadmap **1179/1500**（本节加完后的实测）。

## 三百五十七、"本轮预算不足"被当成**"在等开闸/等 agent"**（要人决定）（N152）（2026-09-28）

**先观测**：`git log -1` = `099459c`（N151）、`git status --porcelain` **空**。顺着 N143 那句"按证据说成因"往下核**分类**。

**找到了什么**（探针：`node scripts/loop.js --once --budget=1 --dir=<空根>`）：

| 观察 | 实测 |
|---|---|
| `executed` 状态 | **12** 个 `skipped`（**无 `wait`**）+ 1 个 `deferred/gate` |
| `--status` 的 `waits` / `waitsClock` | `["data.chain-step"]` / `[]` ⇒ 12 个预算跳过落进**「要人决定」**桶 |
| `--status` 的聚合面原话 | 「13 个在等 **开闸**」—— 把 13 个**全说成在等开闸**（第二处假话） |

⇒ `--budget` 用完那一支在 `executeOne` 里**不记 `wait`**，而 `waitItems` 把 `wait!=="clock"` 的都算 human ⇒
无人值守会为一件「**下一轮有全新预算、会自己好**」的事被叫起来（N105/N110/N121 那条 clock vs human 分类的第三次漏网）。

**做了什么**（两处，都是"按证据说"）：

| | 改前 | 改后 |
|---|---|---|
| 预算支 | `status:"skipped"`、**无 `wait`** | `wait: "clock"`（既有 token，语义 = 会自己好）+ detail 写明「下一轮有全新预算 ⇒ 会自己好」 |
| 聚合面 | 「<全部 N> 个在等 <某一种成因>」 | **按 `wait` 类别分组计数**（新助手 `waitCountsOf`；`waitWordOf` 只有那一个调用点 ⇒ 删掉）⇒「13 个（时钟/自愈类×12 · 开闸×1）」 |
| `--status` 时钟文案 | 「在等步骤守卫放行（如未到收盘）」 | 「**在等（会自己好的）时钟**：步骤守卫放行 / **本轮预算不足 ⇒ 等下一轮**」 |

**实测**（`test/test_loop_ledger_view.js` §N152）：动作层（`budget:{leftMs:()=>1000}`）⇒ `status="skipped"`、`wait="clock"`、detail 含「会自己好」；
聚合面（12 clock + 1 gate）⇒「13 个（时钟/自愈类×12 · 开闸×1）」且**不再出现**「13 个在等」；
§N143 四条断言改成新形态（`1 个（agent/人工×1）` / `2 个（agent/人工×2）` / `台账没记在等谁×1` / 计划空 ⇒「没有可用动作」）。

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_ledger_view.js` | **95 项通过**（93 → 95：§N152 两条） |
| 相邻套件 | `cli` 29 · `ledger_facts` 72 · `report` 105 · `docs` 12 —— 全绿 |
| `node scripts/lint.js` / `npm run check` | 6 条规则 ✓ / **exit 0** |

**判据命令**：`node test/test_loop_ledger_view.js` · `node scripts/loop.js --once --budget=1` · `npm run check`。

**还剩什么**：① 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）——三个面都点着它、白名单里没有动作，这是设计；
② `waitItems` **仍然忽略 `skipped`**（只看 `pending`/`deferred`）⇒ 预算跳过**不会**出现在「一直没跑」那一段（这是有意的：
   它们不是"等某个闸门"，而是"这一轮没预算了"）；但这也意味着**只有聚合面**会提到它们；
③ 「时钟/自愈类」现在**两种成因共用一个 token**（`clock`）—— 文案分得开，机器面**分不开**（要分开得加 `wait:"budget"` 之类的新 token，会动 `waitItems` 的分类与它的断言，本轮有意不做）；
④ 余量：`loop_act.js` **309/316**（本轮 +0 行）、`loop_verify.js` **210/212**、`test_loop.js` **264/266**；主文件 roadmap **1220/1500**（本节加完后的实测）。

## 三百五十八、同一轮的**三种读者**必须说同一句话（N153）（2026-09-28）

**先观测**：`git log -1` = `b36fce5`（N152）、`git status --porcelain` **空**。这轮做的是**横向收口**：
N147–N152 六轮分别在**三个读者**上补了「计划被谁砍过」，而**没有任何一条断言横着比**（本仓反复栽在"两个面各说各话"上）。

**做了什么**（**只加守卫、不改产品代码**；一处真 CLI 整轮 + 三面读同一份事实）：

| 判据 | 实测 |
|---|---|
| ① **参数**三面逐字一致 | 人看面 `["data","data.chain-step,data.flow-gap"]` == 证据包同串 == 记录 `focus`/`skip` |
| ② **被挡下的动作**三面一致 | 证据包「--skip 砍掉 **13** 条」== 记录 `droppedBySkip.length`（13）== 人看面 N45 那条警告点名的 `chain.product-missing（动作 data.chain-step）` |
| ③ 负向：**没发生的成因不许编** + 减法账真成立 | `droppedByFocus=0` ⇒ 证据包/人看面都不出现 focus 那种排除句；`planAll 13 == plan 0 + droppedBySkip 13` 且 `planAll > 0` |

⚠ **负向对照实测**：把证据包参数行里的 `skip` 故意吞掉 ⇒ 第①条**当场红**
（`人看面=["data","data.chain-step,data.flow-gap"] / 证据包=["data","无"] / 记录=[…]`），恢复后绿。
⚠ 本轮**产品代码零改动**（只有 `test/test_loop_report.js` 一处在改）—— 这是第一轮"纯粹把已做的改进钉成横向不变量"的轮次。

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_report.js` | **108 项通过**（105 → 108：§N153 三条） |
| `node scripts/lint.js` / `npm run check` | 6 条规则 ✓ / **exit 0** |

**判据命令**：`node test/test_loop_report.js` · `npm run check`。

**还剩什么**：① 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）——三个面都点着它、白名单里没有动作，这是设计；
② 三面现在**参数与被挡下的动作**一致；**其它**事实（issues / 计划条目 / 健康面）仍是各写一份（人看面有 `[level] id —— title + 证据`、
   台账有 `issueDetail`、证据包有 `## 二、诊断出的问题`）—— 同样的横向守卫可以照着加，本轮只钉了最容易被三处各写一遍的那两件事；
③ `loop_act.js` **309/316**、`loop_verify.js` **210/212**、`test_loop.js` **264/266**；主文件 roadmap **1249/1500**（本节加完后的实测）。

## 三百五十九、`--agent-cmd` 的整轮路径从没被穿过 ⇒ 补上，并抓到「agent 失败后的半成品既没回滚也没人提」（N154）（2026-09-28）

**先观测**：`git log -1` = `67fdf9a`（N153）、`git status --porcelain` **空**。这轮先补**覆盖缺口**：
`--agent-cmd` 是"把活交给外部 agent"的**唯一生产路径**，而此前只有**动作层**单测
（`agent.dossier.run` 直调 / N36 的引号探针 / N135 的去重）+ A5 那条"agent 改的文件进提交"——
**A5 那个文件是「数据动作」的钩子造的，没经过 agent 那条命令** ⇒ 「起进程 → 改动面反推 → 门禁 → 提交」**从没被整轮穿过**。

**补测试时抓到的真缺陷**（真临时仓库 + 真 git：假 agent 写一个未跟踪文件后退出 1）：

| 观察（修前） | 实测 |
|---|---|
| 相位与提交 | `phase=failed`、`committed=false`、**`reverted=false`**（**根本没走回滚**） |
| 轮内唯一相关的一句 | 「✗ 1 个动作全部失败 ⇒ 本轮 `failed`」——**不提**它可能改过文件 |
| `needsHuman` | **false**（`--status` 的聚合面因此只会说"有 1 轮 failed"，不说"树上可能留着半成品"） |
| agent 写的文件 | **还在**（`git status`：`?? agent_new.js`） |

⚠ 根因：`derive` 里 `!okActs.length` 分支**先于** `codeFailed` 分支 ⇒ **全失败的那一轮不会回滚**，
而失败的动作里若含**代码/agent 类**，**它可能已经改过文件** ⇒ 下一轮因**起点脏**禁用代码动作（R2），
而**没人知道是这一轮留下的**（N147 那句只说"起点不干净"，不说**谁弄脏的**）。

**做了什么**（`loop_phase.derive` 的全失败分支，`loop_phase.js` 105 → 118；**有意不自动回滚**）：

| | 改后 |
|---|---|
| 判据 | `errActs` 里含 **`kind` 为 `code`/`agent`** 的动作 ⇒ 一句警告 + `needsHuman=true` |
| 话术 | 「⚠ 其中 N 个是**代码/agent 类**动作（…）⇒ 这一轮**没有回滚**（R3 只回滚「跑过、门禁没过」的轮次），**工作区可能留着半成品/未跟踪文件**：人工 `git status` 看一眼（那会让下一轮的代码动作因起点不干净被禁用 —— 这不是「没有可用动作」）」 |
| 为什么**不**自动回滚 | 那会销毁 agent 留下的半成品（可能正是人/git 要继续做的），而"报出来 + needsHuman"可逆；且 `revert()` 只还原**已跟踪**文件，未跟踪的半成品照样留下（要 `--revert-untracked`）⇒ 自动回滚并不能真正把树弄干净 |

**实测（修后，同一探针）**：`needsHuman=true`、文件**仍留在树上**（行为不变）、轮内多出那句警告。

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_round.js` | **59 项通过**（55 → 59：§N154 四条） |
| 其中「agent 那条命令真的被起了」 | `plan=["agent.dossier"]`、命令行 `node fake-agent.js V\data\loop_briefs\round-1.md`、`exec=["agent.dossier:ok"]` |
| 其中「它改的文件流进了提交」 | `added=["src/agent_new.js"]` |
| 其中「agent 非 0」 | `exec=["agent.dossier:error"] / phase=failed / committed=false / reverted=false / needsHuman=true / 有那两句=true` |
| 其中「只有数据动作全失败」负向 | `phase=failed` 且 `needsHuman=false`、不出现「半成品」那句（不许把纯数据失败也喊成人看） |
| `node scripts/lint.js` / `npm run check` | 6 条规则 ✓ / **exit 0** |

**判据命令**：`node test/test_loop_round.js` · `npm run check`。

**还剩什么**：① 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）——三个面都点着它、白名单里没有动作，这是设计；
② 「agent 失败留下的半成品」现在**报出来 + 要人看**，但**没有自动清理**（有意；`--revert-untracked` 是回滚时才生效的开关，
   不是这里的）；
③ `test_loop_report.js` **755/800**、`test_loop_ledger_facts.js` **770/800**（两个测试文件都逼近硬上限 ⇒ 下次轮到它们要先拆分）；
④ 余量：`loop_act.js` **309/316**、`loop_verify.js` **210/212**、`test_loop.js` **264/266**；主文件 roadmap **1296/1500**（本节加完后的实测）。

## 三百六十、`--status` 这一面读不到「计划账」（`planAll` / 被谁砍下）—— 三种读者补上最后一个（N155）（2026-09-28）

**先观测**：`git log -1` = `f738791`（N154）、`git status --porcelain` **空**。

**这轮补什么**：N148/N149/N151 把这些字段写进了**记录**、N150 交给了**证据包**，而复盘时人读的是 `npm run loop:status`
—— 实测那里**一个都不读**：

| 判据命令 | 实测 |
|---|---|
| `grep -n "planAll\|droppedByFocus\|droppedBySkip" scripts/loop.js` | **零命中**（`src/core` 里只有写入方 `loop_core.js` / `loop_plan_facts.js`，读方一个都没有） |
| `node scripts/loop.js --status --json` → `lastRound` | 只有 `n/at/phase` 三格；`rounds` 是**计数**（`42`）不是数组 ⇒ 机器面也读不到 |
| 真台账第 37–42 轮 | `planAll`/`focus`/`skip` **一个都没有**；`droppedByDirty`/`droppedGitUnsafe`/`droppedFreshHealth` **有**（0/0/0） |
| `fieldFrom.planAll` | `undefined`（本台账**一轮都没记过**那三个字段） |

后果：第 42 轮那一行只能看见「动作=0」，**分不清**「本来就没动作」与「全量 13 条被人自己 `--skip` 砍掉了」。

**改了什么**（`scripts/loop.js` 的 `showStatus`，表后加一行；该文件不在长度棘轮里）：

| | 改后 |
|---|---|
| 人看面 | `· 最近一轮（第 42 轮）的计划账：全量 — 条 · 计划 2 条 · 被**参数**挡下 focus — / skip — · 被**起点与观测**挡下 起点脏 0 / git 读不到 0 / 健康面不可重取 0` |
| 老台账 | 用 N84 的 `fieldFrom` 说清「**本台账一轮都没有**」/「`fieldFrom` 说它**自第 N 轮起才有**」，缺的格子打 `—` |
| 不许凑账 | 明写「各自独立统计、**不保证**相加等于全量（`--focus` 与 `--skip` 同时生效时被两者同时挡下的动作两边都不算）⇒ 别拿它们去凑账」 |

⚠ 两条**不许猜**都落在断言里：① 缺字段**不许印成 0**（真台账就是这个形状）；② 五个数**不许**相加凑全量
（夹具故意给 `13 = 1 + 13` 这种对不上的账 ⇒ 将来谁补一行 `=` 算术就会红）。

**实测（修后）**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_ledger_facts.js` | **76 项通过**（72 → 76：§N155 四条） |
| `node test/test_loop_ledger_view.js` | **95 项不变**（我先把那四条写在这里 ⇒ 文件涨到 **819 > lint 对非基线文件的 800 硬上限**，按纪律不许删断言腾地方 ⇒ 搬去台账事实套件，视图套件回到 785 行、站点数没下降） |
| 负向对照（把那一行 `console.log` 临时掐掉） | **4 项全红**（守卫不空转），恢复后 **76 项全通过** |
| `node scripts/loop.js --status`（真台账 42 轮） | 那行印出「全量 — 条 · 计划 2 条 · 起点脏 0 / git 读不到 0 / 健康面不可重取 0 ⇒ 上面的「—」是**没记**，不是 0」 |
| `node scripts/loop.js --status --json` | 顶层 **38** 键**不变**（本轮**没动**机器面） |
| `npm run check` | **exit 0**（29 条命令） |

**判据命令**：`node test/test_loop_ledger_facts.js` · `node scripts/loop.js --status` · `npm run check`。

**还剩什么**：① `--status --json` 的 `lastRound` 仍只有 `n/at/phase` ⇒ **只读 JSON 的 agent 仍拿不到计划账**
（改它要动 §七 的键契约与 `note` 的逐键对，另算一轮）；② 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、
18/20 存档覆盖）—— 三个面都点着它、白名单里没有动作，这是设计；③ `test_loop_report.js` **755/800**、
`test_loop_ledger_facts.js` **792/800**（本轮加完只剩 8 行 ⇒ **下次轮到它必先拆分**）；
④ 余量：`loop_act.js` **309/316**、`loop_verify.js` **210/212**、`test_loop.js` **264/266**；
主文件 roadmap **1343/1500**（本节加完后的实测）。

## 三百六十一、上一轮只补了人看面 ⇒ 机器面把同一批事实补上：「计划账」两面同源（N156）（2026-09-28）

**先观测**：`git log -1` = `4714b05`（N155）、`git status --porcelain` **空**。

**这轮补什么**（N155 那条"还剩什么"的第一项，直接量）：

| 判据命令 | 实测（修前） |
|---|---|
| `node scripts/loop.js --status --json` → `lastRound` | `{n,at,phase}` 三格；`rounds` 是**计数**（`42`） |
| 同上 → 顶层键 | **38** 个，没有一处带 `planAll`/`droppedBy*` |
| `scripts/loop.js` 人看面（N155 那行） | 有数（`全量 — 条 · 计划 2 条 · …`）⇒ **人看得到、机器看不到** |

⇒ 只读 JSON 的无人值守 agent 看见「动作 0」时，读不到「全量 13 条被人自己 `--skip` 砍掉了」——
这是 §N8 的**反向形态**（那一条是"算出来了只有证据包看得到"）。

**改了什么**（**两面同源**，不是各写一遍）：

| | 改后 |
|---|---|
| 唯一实现 | `src/core/loop_ledger.js` 的 `planAccount(led)` ⇒ `{recorded, fieldFrom, planAll, planned, droppedByFocus, droppedBySkip, droppedByDirty, droppedGitUnsafe, droppedFreshHealth}`（缺失一格一格给 `null`，**不是 0**） |
| 人看面 | 那一行改成**消费同一个对象**（渲染归渲染、算账归算账） |
| 机器面 | `--status --json` 新增顶层键 `planAccount` ⇒ 顶层键 **38 → 39**；契约（§七 的键清单 + `note` 的逐键索引）同步更新 —— `test_loop_docs.js` §5 与 `test_loop_cli.js` §26 会当场判违例，不许偷懒 |

⚠ 真台账那格仍是 `recorded:false` / `planAll:null` / `fieldFrom:null`（第 37–42 轮**就是没有**这三个字段），
而 `droppedByDirty`/`droppedGitUnsafe`/`droppedFreshHealth` 是 `0` —— 同一行里"没记"与"真的 0"必须分得开。

**实测（修后）**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_report.js` | **110 项通过**（108 → 110：§N156 两条） |
| 其中「两面同一组数」 | 人看 `["13","0","0","13","0","0","0"]` == JSON `planAll 13 / planned 0 / focus 0 / skip 13 / 脏0 / git0 / 健康0` == 记录 `droppedBySkip.length` **13** |
| 其中「老台账不许当 0」 | 两面都 `recorded:false`、`planAll:null`、人看面「—」+「本台账一轮都没有」；`全量 0 条` 不出现 |
| 负向对照（把 `planAccount` 那一格 `null` 临时改成 `0`） | 负向那条**红**（`JSON planAll:0` / 人看 `全量 0 条`），改回即绿 |
| `node scripts/loop.js --status`（真台账 42 轮） | 与修前逐字相同（`全量 — 条 · 计划 2 条 · …`）；`--status --json` **39** 键 |
| `node test/test_loop_docs.js` / `test_loop_cli.js` / `test_loop_ledger_view.js` / `test_loop_ledger_facts.js` | 12 / 29 / 95 / 76 项全通过 |
| `node scripts/constraints.js --check` | 通过（断言站点棘轮 **28** 个文件未减少、`deploy/ci.sh` 覆盖 24 个套件） |
| `npm run check` | **exit 0**（29 条命令） |

**判据命令**：`node test/test_loop_report.js` · `node scripts/loop.js --status --json` · `npm run check`。

**还剩什么**：① 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）—— 白名单里没有动作，这是设计；
② `--status --json` 的 `lastRound` 仍是 `n/at/phase` 三格（有意：计划账走 `planAccount`，两者都只讲**最近一轮**）；
③ `test_loop_report.js` **782/800**、`test_loop_ledger_facts.js` **792/800**（下次轮到它们必先拆分）；
④ 余量：`loop_act.js` **309/316**、`loop_verify.js` **210/212**、`test_loop.js` **264/266**；
主文件 roadmap **1390/1500**（本节加完后的实测）。

## 三百六十二、五个读者里只有**运行日志**那一面是哑的 ⇒ 计划账进日志；顺手抓到「git 读不到」的假标签（N157）（2026-09-28）

**先观测**：`git log -1` = `834a578`（N156）、`git status --porcelain` **空**。

**这轮补什么**（同一件事实的**第五个读者**）：N155 补人看面、N156 补机器面，读者其实有五个 ——
运行日志 / `--status` 人看面 / `--status --json` / 台账记录 / 证据包。实测（静态可核）：

| 判据命令 | 实测 |
|---|---|
| `grep -rn "droppedFocus\|droppedSkip" src/` | 只有**写入方**（`loop_core` 算 + 进记录 + 进证据包 meta），**一次 `log()` 都没有** |
| `node scripts/loop.js --once --dry`（真数据根） | 只有「计划 N 个动作」；**被挡下多少、被谁挡下一句都没有** |
| 被 `--skip` 砍掉 13 条的那一轮（夹具） | 日志：`计划 0 个动作` ⇒ 读日志的人**推不出**"本来有 13 条" |

⇒ 无人值守时 cron 日志常常是**唯一**看得见的东西（`--quiet` 下更只剩汇总）。

**改了什么**（措辞只有一份）：

| | 改后 |
|---|---|
| 唯一实现 | `loop_plan_facts.js` 新增 `accountOf()`（七个数量化）+ `line()`（那**一句话的唯一实现**，含"不许相加"的告诫） |
| 运行日志 | `loop_core` 在计划定稿处 `log("  计划账：…")` —— ⚠ **真挡下了东西才印**（否则每轮多一行噪音） |
| 人看面 | `--status` 那行改成**消费同一个 `line()`**（N155/N156 的渲染搬进唯一实现，措辞逐字不变 —— 由 §N156 的两面同源断言当场核过） |

⚠ **本轮第二个发现（被自己新加的那行打脸）**：`loop_core` 旧实现把被 R2 挡下的动作**同时**推进
`droppedByDirty` 与 `droppedGitUnsafe` ⇒ "git 读得到、只是起点脏"的一轮，记录里 `droppedGitUnsafe` 也非空，
新那行于是印出：

| | 实测 |
|---|---|
| 改前（真数据根，树脏但 git 读得好好的） | 「起点脏 **2** / git 读不到 **2**」—— 后半句是**假话** |
| 改后（同一棵树） | 「起点脏 **2** / git 读不到 **0**」（两列按原因**互斥**；警告句用并集） |
| 历史轮次 | N157 **之前**的轮次两列可能同值（真台账第 40 轮：`dD=2 / dU=2`）⇒ 读历史以 `droppedByDirty` 为准，已写进 `note` 与模块抬头 |

**实测（修后）**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_round.js` | **62 项通过**（59 → 62：§N157 三条） |
| 其中「`--skip` 那一轮」 | 日志 `计划账：全量 1 条 · 计划 0 条 · … skip 1` == 记录 `planAll/plan/skip` |
| 其中「起点脏那一轮」 | `droppedByDirty=2 / droppedGitUnsafe=0 / planAll=3 / plan=0`，日志 `起点脏 2 / git 读不到 0` |
| 其中「没挡下就不许印」 | 默认轮 `planAll=1 plan=1`，日志里**没有**这一行 |
| 负向对照（把 `log()` 那行临时改成 `if (false)`） | ①**红**（②③照绿：②判"不存在"、③判记录侧互斥），改回即绿 |
| 本轮第一版踩的坑（已钉住） | 拿 `facts().plan`（**起点过滤前**）当「计划」⇒ 树脏时印「计划 2 条」而实际 0 条 ⇒ §N157 ③ 判红 |
| `node scripts/lint.js` | 通过（`loop_core.js` **445 → 447**，在容差 5 内 —— 这是**加长热点文件**，见"还剩什么"） |
| `node scripts/loop.js --status` / `--once --dry` | 两个面**逐字同源**；真台账 42 轮那行仍说「没记…不是 0」 |
| `npm run check` | **exit 0**（29 条命令） |

**判据命令**：`node test/test_loop_round.js` · `node scripts/loop.js --once --dry` · `npm run check`。

**还剩什么**：① `loop_core.js` **447/450（基线 445 + 容差 5）** —— 本轮为"日志面"加了 2 行、为互斥列表加了 1 行；
   按纪律热点文件**只许拆分**，下一轮若还要碰它**先拆**（候选：把"起点/观测挡下"那三段的**渲染**搬走）；
② 历史轮次的 `droppedGitUnsafe` 可能同值（已写进 `note`，不改老记录）；
③ 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）；
④ `test_loop_report.js` **782/800**、`test_loop_ledger_facts.js` **792/800**（下次轮到它们必先拆分）；
⑤ 主文件 roadmap **1446/1500**（本节加完后的实测）—— 紧接着就被 N158 那轮归档掉了（见下节）。

## 三百六十三、还拆分债：`loop_core` 447/450 ⇒ 「计划守卫」搬进 `loop_plan_facts`；顺手归档 roadmap（N158）（2026-09-28）

**先观测**：`git log -1` = `64d21f6`（N157）、`git status --porcelain` **空**。

**这轮补什么**（N157 自己在"还剩什么"里写的下一件事）：热点文件余量盘点 —— `loop_core.js` **447** 行，
而 `lint` 的长度棘轮上限 = 基线 **445** + 容差 **5** = **450** ⇒ 只剩 **3 行**；此前三处补丁（N155/N156/N157）
都往同一个文件里塞。按纪律"热点文件**只许拆分**"：

| | 改后 |
|---|---|
| 搬走什么 | 起点/观测挡下的**过滤**（R2 + A3）**与那两句警告** ⇒ `loop_plan_facts.dropUnrunnable(plan, {gitUsable, gitDirty, kindOf, freshAvailable})` |
| 为什么放这里 | 这一段既不是观测也不是记账，是**计划的守卫**；与 N151 搬出去的减法账（`facts()`/`line()`）同一主题 |
| 宿主剩什么 | `guard.lines.forEach(log)`（措辞与事实同一处，宿主不再抄一遍）；**顺序不许换**：先 R2 再 A3 |
| 互斥两列 | 原样搬（起点脏 ⇒ `droppedByDirty`；git 读不到 ⇒ `droppedGitUnsafe`；警告句用并集）—— 不许退化回 N157 修掉的"两列一起推" |

**实测**：

| 判据命令 | 实测 |
|---|---|
| 两个文件的行数 | `loop_core.js` **447 → 433**（回到基线 445 以下）、`loop_plan_facts.js` 77 → 109 |
| `node scripts/lint.js` | 通过，且现在报「已变短 `src/core/loop_core.js` 445 → 433 行（可跑 `--update-baseline` 收紧棘轮）」——本轮**不**收（收紧基线要人点头） |
| `node test/test_loop_round.js` | **64 项通过**（62 → 64：§N158 两条，**直接单测纯函数**的四个分支 + 负向） |
| 负向对照（把 `dropUnrunnable` 改回"两列一起推"） | **3 条**独立断言同时红（§N158 ① 与 §N157 ③ 都盯着这个假话），改回即绿 |
| 既有整轮守卫（A2/A3/N147/N157） | 全绿 ⇒ 拆分**没改行为**（它们本来就是这些分支的端到端判据） |
| `node scripts/archive_roadmap.js --keep=22 --apply` | 主文件 **1446 → 995 行**、33 → 23 节；10 节逐字节搬进 `docs/roadmap/2026-Q3-8.md`（574 → 1015 ≤ 2500），既有 7 片**未被改写** |
| 自己写探针复核「搬家不是改写」（拿 `git show HEAD:docs/roadmap.md` 切节逐字节比） | **10/10 节逐字节一致** ✓（未静默改写） |
| `npm run check` | **exit 0**（29 条命令） |

**判据命令**：`node test/test_loop_round.js` · `node scripts/lint.js` · `npm run check`。

**还剩什么**：① `loop_core.js` **433/450**（余 17 行）；
② `test_loop_report.js` **782/800**、`test_loop_ledger_facts.js` **792/800**（下次轮到它们必先拆分）；
③ 归档区最满的一片 `2026-Q3-7.md` **2485/2500**（下次归档要留意，`--rebalance` 可重排）；
④ 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）；
⑤ 主文件 roadmap **1031/1500**（归档后 + 本节加完的实测）。

## 三百六十四、聚合面把那句的「条目」说成「个动作」—— 真台账放大 7× 与 20×（N159）（2026-09-28）

**先观测**：`git log -1` = `d466cc6`（N158）、`git status --porcelain` **空**。

**这轮补什么**（重读自己写的那句话）：`--status` 那句「最近 10 轮里有 **7** 个动作**一直没跑**；另有 **20** 个只是
**在等步骤守卫放行**」—— 拿 `waitItems(真台账)` 量了一下：

| 判据命令 | 实测 |
|---|---|
| `waitItems(真台账,{})` 的 human 桶 | **7 条条目 / 去重后 1 个动作**（`agent.dossier`） |
| 同上的 clock 桶 | **20 条条目 / 去重后 1 个动作**（`data.chain-step`） |
| 根因 | `waits`/`clockWaits` 是**逐轮条目**（同一条 blocker 每轮留一条，而它连着 40+ 轮没消），句子却写「N 个**动作**」 |

后果不是"数字难看"：照这句话写 runbook 的 agent 会去找**一堆根本不存在的**"卡住的动作"，同时**低估**真正有用的
结论 ——「其实只有 **1 个** `agent.dossier` 在反复等人、**1 个** `data.chain-step` 在等收盘」。

**改了什么**（不新增键、不改任何判据）：`attentionItems()` 里那句改成**两个数都说**并**点名去重后的动作**：

| | 改后（真台账实测） |
|---|---|
| 句子 | 「最近 10 轮里有 7 个**动作·轮次**条目一直没跑（等开闸 / 等 agent）—— 去重后只有 1 个动作：`agent.dossier`；另有 20 个条目只是在等步骤守卫放行（如未到收盘）—— 去重后只有 1 个动作：`data.chain-step`；那类会自己好、**不用你管**」 |
| 两面 | `--status` 人看面与 `--status --json` 的 `attention[]` **同源** ⇒ 一改两处都准 |
| 契约 | `waits`/`waitsClock` 数组**仍是逐轮条目**（机器面要轮号、能自己去重）⇒ 键契约与 `note` **一个字都不用改** |

**实测（修后）**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_regressions.js` | **71 项通过**（69 → 71：§N159 两条） |
| 其中「同一动作跨 3 轮」 | 句子给出条目 3 与去重后 1，并点名 `agent.dossier` |
| 其中负向「三个不同动作」 | 条目 3 / 去重后 3，三个名字都在（去重不许把不同的动作并掉） |
| 负向对照（把去重那半句临时去掉） | **2 项全红**，改回即绿 |
| 受影响套件（cleanup / facts / view / cli / report / round） | 全绿（`test_loop_ledger_view.js` 回到 **785** 行：本条判据放进了还有余量的 `test_loop_regressions.js`，因为视图套件加完是 **801 > 800** 硬上限） |
| `node scripts/loop.js --status` | 真台账那句两个数都报、并点名两个动作 |
| `npm run check` | **exit 0**（29 条命令） |

**判据命令**：`node test/test_loop_regressions.js` · `node scripts/loop.js --status` · `npm run check`。

**还剩什么**：① 同类"单位"问题值得再扫一遍别的聚合句（本轮只改了这一句；`staleTradingItem`/`repeats` 那几句
   说的是"项/轮"，与内容一致）；② `test_loop_report.js` **782/800**、`test_loop_ledger_facts.js` **792/800**、
   `test_loop_ledger_view.js` **785/800**（三套都逼近上限 ⇒ 下次轮到它们必先拆分，拆要动两份基线，得先问人）；
③ 归档区最满一片 `2026-Q3-7.md` **2485/2500**；
④ 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）；
⑤ 主文件 roadmap **1076/1500**（本节加完后的实测）。

## 三百六十五、「动作表漂了」被吞成正常的 blocked/deferred —— `unknownActions` 全仓没有读者（N160）（2026-09-28）

**先观测**：`git log -1` = `16261bf`（N159）、`git status --porcelain` **空**。

**这轮补什么**（把 A1/A7「失败必须是失败」那条线再拉一遍）：

| 判据命令 | 实测 |
|---|---|
| `grep -rn unknownActions src scripts test` | **3 处命中，全是写入与打日志**（`loop_core` 算/记/印）⇒ **没有任何判定读它** |
| 进程内删掉 `data.flow-gap` 的登记再跑一轮（夹具） | `unknownActions:["data.flow-gap"]`、**`phase=blocked`**、**`needsHuman=false`**、`executed=["data.flow-gap:skipped"]` |

⇒ 表级故障（规则表发出的动作 id 在 `loop_act.ACTIONS` 里不存在）读起来是「循环在等开闸」，真相是
**这个动作永远不会被执行**（`loop_act` 在 `a.run` 之前就拒执行）。

**改了什么**：

| | 改后 |
|---|---|
| `loop_core` | 把 `unknownActions` 交给 `derive()`（此前只进记录与日志） |
| `loop_phase.derive()` | 有白名单外动作 ⇒ 一律 `needsHuman=true` + 点名日志（「…**动作表漂了**…**不是「没有可用动作」**」）；**一个动作都没做成**时记 **`failed`**（不是 `blocked`/`deferred`）⇒ 退出码 1（**不触发回滚**：本支没有动作跑过） |
| `loop_ledger.attentionItems()` | 最近 10 轮里哪一轮计划含白名单外动作**成条**（点名轮号 + 动作 id）—— ② 只覆盖"一个都没做成"那种，**部分成功**的轮次此前一个字都没有 |

**实测（修后）**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_round.js` | **66 项通过**（64 → 66） |
| 其中「表漂了」 | `unknownActions=["data.flow-gap"]` / `phase=failed` / `needsHuman=true` / `exec=["data.flow-gap:skipped"]` + 日志点名 |
| 其中负向（登记完好 + 回填真补上缺口） | `unknownActions=[]` / `phase=verified` / `needsHuman=false` / `exec=["data.flow-gap:ok"]`、日志里没有「动作表漂了」 |
| `node test/test_loop_regressions.js` | **73 项通过**（71 → 73：聚合面成条 + 全空时不出现） |
| 负向对照 | 把 `attentionItems` 那段临时置空 ⇒ 聚合面那条**红**；把 `derive` 的 `|| unknown.length` 拿掉 ⇒ 轮级那条**红**（第一次跑本来就是红的） |
| 全部 12 套环路 + `lint` + `constraints --check` | 全绿 |
| `npm run check` | **exit 0**（29 条命令） |

**判据命令**：`node test/test_loop_round.js` · `node test/test_loop_regressions.js` · `npm run check`。

**还剩什么**：① 同一类"记了却没人读"的字段值得再扫一遍（本轮只查了 `unknownActions`；`dataUnverified`/`dataHardFail`/
   `lockStale` 都有读者，`obs` 是给证据包的）；② `test_loop_report.js` **782/800**、`test_loop_ledger_facts.js` **792/800**、
   `test_loop_ledger_view.js` **785/800**（三套逼近上限；拆分要动两份基线 ⇒ 得先问人）；
③ 归档区最满一片 `2026-Q3-7.md` **2485/2500**；④ 上游那条 blocker 仍在（东财限流/降级、快照整轮失败、18/20 存档覆盖）；
⑤ 主文件 roadmap **1118/1500**（本节加完后的实测）。

## 三百六十六、「起点状态挡下代码动作」那段时间聚合面一个字都不说（N161）（2026-09-28）

**先观测**：`git log -1` = `f058883`（N160）、`git status --porcelain` **空**。

**这轮补什么**（把 N147/N154 那件事补到**聚合面**）：起点被 R2 挡下（起点脏 / git 读不到）时，代码/agent 动作一轮全丢。
这件事有三个**逐轮**出口（N147 的警告行、N154 的「半成品」告警、N155/N156 的计划账行），但**只讲那一轮**：

| 判据命令 | 实测 |
|---|---|
| `startBlockedFacts(真台账)` | `{rounds:["33","35","40"], dirty:[33,35,40], gitUnsafe:[33,35,40], latest:false}` |
| 改前 `--status` 的聚合面 | 第 33/35/40 轮被挡下，而「需要人工确认」里**一个字都没有** ⇒ 只能逐轮去读 plan-account |

N154 的形态正是这个：某一轮留下半成品 ⇒ **之后每一轮**都只能干数据活，而**没人把这段时间串起来**。

**改了什么**（不新增键，只多一条聚合项）：

| | 改后 |
|---|---|
| 唯一实现 | `loop_ledger.startBlockedFacts(led,{windowSize})` ⇒ 最近 10 轮的 `{rounds,dirty,gitUnsafe,latest}`（⚠ 只数**轮数**、**不**把两列相加：N157 之前两列可能同值，相加会重复计数） |
| 聚合条 | `attentionItems(led,{startBlocked})` **只在 `latest` 为真时**成条（含最近一轮）⇒ 点名轮数 / 分因轮数 / 轮号 + 「**不是「没有可用动作」**」 |
| 有意不报警 | 以前脏过、现在干净了 ⇒ **一条都不报**（§N58 的教训：永久报警比没有更糟） |
| 两面同源 | `showStatus` 与 `statusJson` 都传这份事实 ⇒ 人看面与 `--json` 的 `attention[]` 一致 |

**实测（修后）**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_regressions.js` | **75 项通过**（73 → 75：§N161 两条） |
| 其中「最近一轮也被挡下」 | 「最近 5 轮里有 3 轮…（第 2、4、5 轮；起点脏 3 轮 · git 读不到 1 轮），**含最近一轮**…」 |
| 其中负向（不许变成永久报警） | 以前脏过 + 最近一轮干净 ⇒ 不出现；一次都没脏过 ⇒ 不出现 |
| 负向对照（把条件临时改成 `sb.latest \|\| true`） | 负向那条**红**，改回即绿 |
| 真台账复观 | `--status` 仍「需要人工确认 **3** 项」（`latest:false` ⇒ 不成条，**无假阳性**） |
| 全部 12 套环路 + `lint` + `constraints --check` | 全绿 |
| `npm run check` | **exit 0**（29 条命令） |

**判据命令**：`node test/test_loop_regressions.js` · `node scripts/loop.js --status` · `npm run check`。

**还剩什么**：① `startBlockedFacts` 的 `latest` 判据是"最近一轮的 `droppedByDirty`/`droppedGitUnsafe` 非空"——
   真跑一轮脏起点的真实样本还没进台账（本轮只有合成夹具 + 真台账的历史轮次）；
② `scripts/loop.js` **937 行**：`lint` 的长度棘轮**有意不管 `scripts/`/`tools/`**（"改工具不该触发热点文件变胖"），
   所以它不受 800 上限约束 —— 但它已经是本仓最长的运行链文件，下次动它**先看有没有可拆的块**；
③ `test_loop_report.js` **782/800**、`test_loop_ledger_facts.js` **792/800**、`test_loop_ledger_view.js` **785/800**（拆分要动两份基线 ⇒ 得先问人）；
④ 归档区最满一片 `2026-Q3-7.md` **2485/2500**；⑤ 上游那条 blocker 仍在；⑥ 主文件 roadmap **1162/1500**（本节加完后的实测）。

## 三百六十七、给上一节跑门时撞到的**假红**：无持仓 ⇒ 空池是对的，而那条断言写死了 `pool.length > 0`（N162）（2026-09-29）

**先观测**：`git log -1` = `f058883`（N160）；N161 那节的改动还在工作区，`npm run check` **红**：

| 判据命令 | 实测 |
|---|---|
| `npm run check` | **✗ 失败 1 项 / 通过 581 项**：`test_dashboard.js` 的「评估上下文可构建（快照+日线+持仓）」 |
| `node -e "require('./src/server/alerts_server.js').buildContext()"` | `{error: undefined, map: true, pool: 0, positions: 0}` |
| `data/positions.json` / `.bak` | `{accounts:{admin:[]}}` @17:05:59Z ／ `.bak` = `[{300058 蓝色光标 cost:1 shares:null}]` @17:05:55Z |

**根因**：默认 `ALERT_SCOPE=pos` ⇒ `pool = positions.map(…)`（`alerts_server.buildContext`）—— **没有持仓时池子本来就该是空的**；
而那条断言写死 `pool.length > 0`，同一套件别处却**早已显式容忍**「无 admin 持仓」（`skipNote("…尚无持仓记录")`）
⇒ 一份自检里两个相反的前提。**代价**：环路的验证判据就是 `npm run check`（R3 门红必回滚），
`assert_counts.js` 的注释写着"一次假红就会把这一轮的真代码活丢掉" ⇒ 在"用户清空持仓 / 全新部署"这类**合法状态**下，
环路会**回滚掉好的改动**，而人只看到一次红门。

**改了什么**（两处，**不动数据、不放宽判据**）：

| | 改后 |
|---|---|
| 断言 | 按**数据分档**：有持仓 ⇒ `pool.length > 0`（照旧强）；无持仓 ⇒ `pool.length === 0`（这才是对的） |
| 回归锁 | 新增一条**静态锁**（沿用本套件既有的 `TDCODE` 剥注释写法）：分档写法必须在、且 `ctx.pool.length > 0` **不许回潮** |

**实测（修后）**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_dashboard.js` | **583 项全通过**（581 通过 + 1 失败 → 583） |
| 负向对照（把那句临时改回写死） | **2 项红**（断言本身 + 回归锁），改回即绿 |
| `npm run check` | **exit 0**（29 条命令） |

⚠ **数据面观察（红线：不手改 `data/`，只如实报）**：`server.js` **只在 `POST /api/positions` 时写盘**（GET 只读），
而两个会写持仓的测试一个按原状还原、一个纯内存注入 ⇒ **不是测试写的**；4 秒前那份 `.bak` 的行形状
（`cost: price || null, shares: null`）正是**前端 UI** 的写法 ⇒ 最可能是仪表盘客户端把本地（空/一条）列表推了上去。
**可回滚的副本**：`backups/longhist/data/positions.json`（2026-09-21，admin 2 行：`603893 瑞芯微 190.071×200`、
`300058 蓝色光标 13.875×4800`）—— 是否要恢复由人决定（我不碰 `data/`）。

⚠ **修完它带出来的三件事（都当场量过）**：
1. **我那两处编辑让 `test/test_dashboard.js` 从 3145 涨到 3163**（基线 3145 + 容差 5 ⇒ 上限 3150）⇒ `lint` 立刻报
   `[file-length] … +18 > 容差 5`。**这正好演示了环路那条链路是活的**：仓里一有门禁违例 ⇒ 诊断多出
   `fixer.baseline-record`（focus=gate）⇒ 同一轮的 `PF.all` 从 **13 变 14**（`droppedByFocus: 1`）。
   ⇒ 我把注释压到 **3149**（**没有**去动基线）。
2. 上一条的**连带假红**：`test_loop_report.js` §N156 那条横向守卫把 `全量` 写死成 `13` ⇒ 上面那个 14 让它红。
   那是我上一轮自己写的脆弱断言 ⇒ 改成 `Number(h156[0]) >= 13`（要钉的是"两面同源 + 夹具真的挡下 13 条"）。
3. **更硬的一条（`assert_counts` 的棘轮陷阱）**：`test_dashboard.js` 里 **3 条**数据相关判据用 `skipCheck`
   跳过（不计入项数）⇒ 无持仓时运行期项数 **586 → 583**，而基线是固定的 **586** ⇒ `npm run check` 的
   **末位棘轮**判「运行期项数下降」。这与它自己的注释相反（"数据缺失时套件是直接崩，不会少跑几项"）。
   修法：那三条**无条件注册**（无持仓时判"判不了/无可失真"并写进 detail，`skipNote` 仍照印）⇒ 实测回到 **586 项**、
   `node scripts/assert_counts.js` ⇒ **exit 0**（「23 个套件全部未下降」）。

**判据命令**：`node test/test_dashboard.js` · `node test/test_loop_report.js` · `node scripts/assert_counts.js` · `npm run check`。

**还剩什么**：① 同类"把数据当前提"的断言值得再扫一遍 `test_dashboard.js`（本轮只修了这一条）；
② `test/test_dashboard.js` **3150/3150（基线 + 容差）** ⇒ 下次动它**先拆分**（再涨一行就违例）；
③ 前端把**本地空列表**推给服务端的竞态（`positions.js` 的 `posDirty` 分支）值得单独一轮——它是**产品**行为，
   超出本环路职责，已如实报给人；④ 上游那条 blocker 仍在；⑤ 主文件 roadmap **1219/1500**（本节加完后的实测）。

## 三百六十八、把「假红」那一类扫干净：24 个套件在空数据根下的运行期项数；并让「基线偏松」看得见（N163）（2026-09-29）

**先观测**：`git log -1` = `6d3c062`（N161+N162）、`git status --porcelain` **空**。

**这轮做什么**（N162 只修了一个例子，得知道**还有几个**）：`assert_counts` 的注释靠一条假设 ——「数据缺失时套件是
**直接崩**（exit 1）而不是'少跑几项'」，而 N162 实测 `test_dashboard.js` 恰好是反例 ⇒ **那条假设没人核过**。
用 `DSH_DATA_DIR=<空目录>` 把 `npm run check` 里的 24 个套件**逐个真跑**（探针在临时目录，不进仓）：

| 结果 | 数量 | 实测 |
|---|---|---|
| 空数据根下项数与正常态**相同** | **17** | 如 `loop_ledger_view 95`、`loop_safety 72`、`auth 117`、`loop 56` |
| **直接崩**（exit 1、解析不出项数） | **6** | `dashboard` / `loop_calendar` / `loop_report` / `loop_ledger_facts` / `futures` / `ai` ⇒ 正是注释里假设的那条路 |
| 崩且项数**下降**（exit 1） | **1** | `test_cyq.js` **197 → 134** ⇒ 同样被判「没跑通」（注释里也记着这个数） |

⇒ **结论：N162 那种"静默少跑几项"只剩它一个，已经修掉；那条假设现在真的成立。**

**顺手加的第二件事（基线偏松要看得见）**：这条棘轮只拦"下降" ⇒ 基线可能长期停在远低于当前的数上 —— 实测
`node scripts/assert_counts.js` 报出 **6 个套件**偏松：

| 套件 | 基线 → 当前 |
|---|---|
| `test_loop_safety.js` | 51 → **72** |
| `test_loop_round.js` | 35 → **66** |
| `test_loop_regressions.js` | 66 → 75 |
| `test_loop_report.js` | 84 → **110** |
| `test_loop_ledger_view.js` | 51 → **95** |
| `test_loop_docs.js` | 8 → 12 |

⇒ **它们掉一半也仍然绿**，而门面上写着"只许不降"。修法：门禁模式多一条**提示**（列出 `基线→当前` 与收紧命令），
⚠ **不判违例、不自动改基线**（收紧是 `--update`，按红线要人点头）。

**实测（修后）**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_constraints.js` | **91 项通过**（90 → 91：§N163 一条） |
| 负向对照（把偏松那段临时置空） | 该条**红**，改回即绿 |
| `node scripts/assert_counts.js` | **exit 0**，并打印那 6 个偏松套件（「运行期项数未下降」照旧） |
| `npm run check` | **exit 0**（29 条命令） |

**判据命令**：`node test/test_constraints.js` · `node scripts/assert_counts.js` · `npm run check`。

**还剩什么**：① 收紧那 6 个基线**需要人点头**（`npm run assert-counts:update -- --reason="…"`）——本轮只提示；
② 空数据根扫描是一次性探针（没进仓）：要常驻得先决定"多久跑一次"（它要跑 24 个套件 ≈ 两次 `assert_counts`），
   本轮只把**结论**与判据记进方案 §九；
③ `test_cyq.js` 在空数据根下 **197 → 134 且 exit 1** ⇒ 判"没跑通"是对的，但它顺带说明"部分跑完就崩"这条路
   在别的套件里也可能存在（本轮 24 个里只有它）；
④ 上游那条 blocker 仍在；⑤ 主文件 roadmap **1268/1500**（本节加完后的实测）。

## 三百六十九、清理器唯一没有年龄闸的一档：刚切完 1 秒的**回滚副本**立刻进删除计划（N164）（2026-09-29）

**先观测**：`git log -1` = `70acd7b`（N163）、`git status --porcelain` **空**。

**这轮核什么**（唯一会真删东西的入口）：`cleanup.js` 六档 —— `dist-zips`/`briefs`/`park` 各有守卫，
`backups`/`devout` 有年龄闸，**只有 `cutbak` 两样都没有**。实测（在真仓放一个刚建的探针文件，跑完即删）：

| 判据命令 | 实测（改前） |
|---|---|
| `node scripts/cleanup.js --only=cutbak` | `· [cutbak] tools\_probe_fresh.bak-cutblock（0.00 MB，cut_block.js 的手术留档（验证通过后应删））` ⇒ **刚创建 1 秒**的文件进了删除计划 |
| 它是什么 | `cut_block.js` 那一刀的**回滚副本**（"验证通过"**没有任何机器判据**）⇒ 一条 `--apply` 就能在手术中途带走唯一副本 |
| 与本仓其它回滚副本的处置 | **正相反**：`loop_botched/*.patch` 是「本项**没有**删除档位」，报告明说"要清只能人工确认已取回之后自己删" |

**改了什么**：

| | 改后 |
|---|---|
| `cutbak` | 加**年龄闸**（与 `backups`/`devout` 同一档：`> --days` 天，默认 30 才进计划） |
| 可测性 | 加 `DSH_CLEAN_ROOT`（扫描根重定向，与 N88 的 `DSH_DIST_DIR` 同形）—— 这三档此前**根本没法测**（扫描根写死 `ROOT`，本套件自己的注释就写着"没开关"）；覆盖时报告**打出扫描根**，且停车区不参与 |

**实测（修后）**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_cleanup.js` | **32 项通过**（29 → 32：§N164 三条，全部在重定向的临时树里做真删除） |
| 其中「旧的进计划、刚建的不进」 | `[backups] old.pre400` / `[cutbak] old.bak-cutblock` / `[devout] old.log` 在计划里；三份**刚创建**的全不在；并打出扫描根 |
| 其中「`--apply` 只删旧的」 | 旧的三份已删=true / 新的三份还在=true |
| 其中负向「`--days=9999`」 | 三档一个都不进计划 |
| 负向对照（拿掉 `ageDays(f) > DAYS`） | **2 项红**（刚建的那份进计划、`--apply` 把它带走），改回即绿 |
| `test_archive_park` / `test_constraints` / `test_loop_regressions` / `lint` | 全通过 |
| `npm run check` | **exit 0**（29 条命令） |

**判据命令**：`node test/test_loop_cleanup.js` · `node scripts/cleanup.js`（dry-run）· `npm run check`。

**还剩什么**：① `backups/` 的匹配仍是**文件名**判据（`*.bak/*.bak-*/*.pre400/*.tar.gz`）⇒ 那 4 个目录（实测 85MB）
   照旧"判据碰不到"，本轮只让它**可测**、没动它的判据（逐目录退役判据在 `docs/停车区清理方案.md` §3）；
② `cutbak` 的"验证通过"仍是**人的判断**（年龄只是代理）——真要做成机器判据得让 `cut_block.js` 写一份"已验证"的凭据，
   那是另一轮；③ 上游那条 blocker 仍在；④ 主文件 roadmap **1307/1500**（本节加完后的实测）。

## 三百七十、agent 放松门禁基线会被**一起提交**（门禁拿基线当参照 ⇒ 棘轮被静默放松）（N165）（2026-09-29）

**先观测**：`git log -1` = `3a32f3a`（N164）、`git status --porcelain` **空**。

**这轮补什么**（把"基线不许被绕过"这条红线追到**提交那一步**）：

| 判据命令 | 实测 |
|---|---|
| `grep -n "changedSince\|paths:" src/core/loop_core.js` | 提交清单 = `paths = gitMod.changedSince(root, run).files` ⇒ **整棵工作树的改动面**，谁写了文件谁就进提交 |
| `loop_act` 的 `writesBaseline` 闸 | 只拦**白名单动作**（要 `--allow-baseline-update`）——`--agent-cmd` 是**外部进程**，它自己 `writeFileSync` 谁也拦不住 |
| 证据包里那条候选动作 | 诊断会给出 `fixer.baseline-record`（含命令）⇒ agent 照着放松基线是**自然动作** |

⇒ 交互：agent 放松了基线 ⇒ `npm run check` **拿基线当参照** ⇒ 门是**绿的** ⇒ 环路记 `committed`（成功）
⇒ **棘轮被静默放松**，而台账上那一轮看起来还是一次成功的修复。本仓红线明写"不为让测试变绿而抬基线"。

**改了什么**（三处，都不碰基线本身）：

| | 改后 |
|---|---|
| `loop_core` | 从改动面里挑出**三个门禁基线文件**（精确路径、`\` 归一）⇒ 作为 `baseTouched` 进 phase 派生 |
| `loop_phase.derive()` | `need==="code"` 且 `baseTouched` 非空且**没开** `--allow-baseline-update` ⇒ `phase=failed`、`stop`、`needsHuman=true`，**不提交、不回滚**（改动留在工作树，人工审阅后自己提交）；显式开闸照旧 `committed` |
| 判据清单 | 理由写进 `result.verify.checks`（`{name:"门禁基线未被放松", ok:false}`）—— `--status` 的「失败判据逐条点名」只读 `verify.checks`，否则台账里只剩一句 `failed`（§N125 的同一课） |

**实测（修后）**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_round.js` | **69 项通过**（66 → 69：§N165 三条） |
| 其中端到端（夹具里让动作写一份 `scripts/assert_counts.json`） | `phase=failed` / `committed=false` / `needsHuman=true` / 文件**仍在工作树** / `committed` 快照里没有它 / 判据清单里有那条 |
| 其中「显式开闸」负向 | 照旧 `committed`（白名单里唯一合法的放松通道不许被挡） |
| 其中「没碰基线」负向 | 照旧 `committed`（含一次真一轮） |
| 负向对照（把 `loop_phase` 那条 `if` 临时改成恒假） | 端到端那条**红**（`phase=committed / committed=true` ⇒ 被放松的基线**真的会被提交**），改回即绿 |
| 12 套环路 + `lint` + `constraints --check` | 全绿 |
| `npm run check` | **exit 0**（29 条命令） |

**判据命令**：`node test/test_loop_round.js` · `npm run check`。

**还剩什么**：① 判据是**路径精确匹配**的三个基线文件；若将来新增基线文件（例如另一个 `*_baseline.json`），
   这条要跟着加（**没有**做成"`scripts/*_baseline.json` 通配"是怕误伤普通数据文件 —— 取舍写在这里）；
② 同类"提交清单 = 整棵工作树"的口子还有别的候选（例如 agent 改 `docs/LoopEngineering方案.md` 的 §2 红线表：
   它的守卫是 `test_loop_docs.js` 要求表里的符号存在 —— 本轮没动，值得单独一轮核）；
③ 上游那条 blocker 仍在；④ 主文件 roadmap **1350/1500**（本节加完后的实测）。

## 三百七十一、红线表的「判据」列是自由散文 —— 写「有守卫」也能过（N166）（2026-09-29）

**先观测**：`git log -1` = `6c6a83f`（N165）、`git status --porcelain` **空**。

**这轮补什么**（那张表最后一个没被机器核过的列）：`test_loop_docs.js` 已核**行数**（≥18 棘轮）、每行四格、
「判据」列**非空**、`§N/§A` 引用不悬空、实现符号能解析 —— 但**内容**只有"非空"一条：

| 判据命令 | 实测 |
|---|---|
| 探针把每行的引号片段拿到 11 套环路套件里逐字找 | **18 行里 16 行本来就命中**；`R9`/`R11` 是**转述**（写的是自己的话，不是那句断言） |
| 把判据换成「有守卫」 | 今天照样绿（行数没变、格子没空、符号与 `§` 引用都没动） |

而这张表的抬头自己写着"表里的符号都是真的，**且每条都点名守它的那条断言**"（§N68 的由来）。

**改了什么**：

| | 改后 |
|---|---|
| 文档 | `R9`/`R11` 的引文换成套件里的**原文**（`闸门 A16：alerts 会真推送 ⇒ 默认不执行，要 --allow-push`；`有 blocker 但无可用动作 ⇒ phase="blocked"、converged=false、stop=true` 等三句） |
| 检查器 | `checkRedline()` 多算 `weakCriteria`：每行判据列至少有一个引号片段（「…」/`` `…` ``，≥6 字）在 11 套里**逐字**找得到（两侧剥 `**`、空白压成一个空格） |
| 断言 | ① 每行都点名（≥18 行反空转）；② **自测**：合成的「有守卫」必须被抓、逐字引文必须干净 |

**实测（修后）**：

| 判据命令 | 实测 |
|---|---|
| `node test/test_loop_docs.js` | **14 项通过**（12 → 14：§4b 两条） |
| 其中「每行都点名」 | 行数 18 / 每行都点名了 |
| 其中自测 | 合成「有守卫」⇒ 记 2 行；合成逐字引文 ⇒ 0 行 |
| 负向对照（把 `R9` 的引文改回转述） | 该条**红**并**点名 `R9`**，改回即绿 |
| `npm run check` | **exit 0**（29 条命令） |

⚠ 顺带核过一个**假警报**：`R2` 那行的实现列里有 `\|\|`（转义的字面量竖线），一度怀疑它会把那一行切成 6 格 ——
用真文件复核：套件的切分正则在 `\|\|` 上**不切**（4 格 ✓），那次是我探针自己把正则写成了双反斜线（记在这里免得下次再疑）。

**判据命令**：`node test/test_loop_docs.js` · `npm run check`。

**还剩什么**：① 这条只要求"**至少一个**引文逐字命中"——一行里其余转述片段不管（做成"全部片段都要命中"会把
   正常的中文解释一起卡住，取舍写在这里）；② 同类"列内容没人核"的还有：第二列（红线**正文**）是自由散文
   —— 它本来就是给人读的，不打算进机器判据；③ 上游那条 blocker 仍在；
④ 主文件 roadmap **1392/1500**（本节加完后的实测；再写一两节就得先归档）。
