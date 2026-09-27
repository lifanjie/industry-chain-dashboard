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
> · [docs/roadmap/2026-Q3-6.md](2026-Q3-6.md) —— 35 节（§二百零三 → §二百三十七），1569 行
> **保留期 4 季**：更早的季度已移出仓库 → `backups/roadmap-archive/`（**未删除**；`--keep-quarters=0` 可关闭清理）
> 查旧结论：`grep -n "关键字" docs/roadmap/*.md`（归档文件同样可用 grep 定位）

## 〇、结论先行

第六轮（2026-09-15）已完成：基本面覆盖 99.9%（791/792）、日线缓存 `daily_bars.js`（792×61 日，看板零 `/api/kline` 请求）、A 股预警引擎 `alerts_core.js`、持仓管理（服务端按账号隔离）、链级轮动矩阵、事件日历、账号鉴权 + PWA。

**`docs/dashboard_review.md` 的 P0/P1 大部分已闭环。剩余缺口集中在四块：决策闭环、数据一致性、资金流纵深、运维可靠性。**

本轮目标：把看板从"信息齐全的盘面"推进到**"可回溯、可验证、会主动提醒"的决策台"**。

---

## 二百三十八、台账**形状**不对不许抛栈（A13 的另一半）+ 台账读写独立成 `loop_ledger.js`（2026-09-27）

这一轮先做**对抗式探针**（临时数据根，不碰真台账），三条里两条正常、一条是真缺陷：

```
P1 台账是非法 JSON      ⇒ --status exit 0，印「⚠ 上一份台账损坏，已留证改名 loop_log.json.corrupt-<ts>」✓（A13 的功劳）
P3 --dir 指向不存在的目录 ⇒ exit 0，说「（空：还没跑过任何一轮）」，且**不创建目录** ✓
P2 JSON 合法、字段类型错  ⇒ **exit 3** + `TypeError: (r.issues || []).forEach is not a function`
   （临时台账 rounds=[{n:1,issues:"x"},{issues:null},{n:3}]）—— `--status` 与**每一轮**都崩，栈指向 loop_diag.js
```

**根因**：A13 治的是"台账**读不出来**"（非法 JSON ⇒ 改名留证 + 当空台账继续），但"**读得出来、形状不对**"没治 ——
`(r.issues || [])` 只挡住 `null`/`undefined`，**挡不住字符串这类真值非数组**。而且崩溃点不在读台账那一步、
而在**消费**它的地方（`repeats()` 发现窗口、`--status` 的 `(r.executed || []).filter`），所以修在读方不如修在**入口**。

**做了什么**（两件事，都是同一段代码）：

- 台账读写整段拆成 `src/core/loop_ledger.js`（N30 的同一个理由：`loop_core` 也贴死棘轮）：
  `loop_core` **450 → 411 行**（还回 39 行），`loop_ledger.js` 84 行；宿主再导出
  `loadLedger/saveLedger/ledgerPath/LEDGER_NAME/LEDGER_CAP` ⇒ `scripts/loop.js --status`、`runRound`、
  `test_loop_regressions` §N7 的调用点**一行都没改**（`CO.loadLedger === LL.loadLedger`、`LEDGER_CAP` 仍是宿主读到的 200
  —— `loop-ledger-cap` 那条 claim 继续成立）。
- `loadLedger` 里加**形状容忍 + 报数 + 留证一次**：只把循环按数组消费的两个字段（`issues`/`executed`）换成 `[]`，
  其余字段原样保留；`badRounds>0` 时把原件另存 `loop_log.json.shapes-bad`（**固定名、只存第一次**，否则每轮堆一份），
  并在 `--status` 与轮次日志里明说"⚠ 台账里有 N 轮形状不对 ⇒ 已按最小骨架读，原件另存 …；请人工看一眼"。

**真跑复核（临时数据根，改前/改后同一条命令）**：

```
改前：--status ⇒ exit 3 + TypeError 栈
改后：--status ⇒ exit 0
      ⚠ 台账里有 2 轮**形状不对**（`issues`/`executed` 不是数组）⇒ 已按最小骨架读，原件另存 loop_log.json.shapes-bad；请人工看一眼这份台账
      --once --dry 同样 exit 0、同样印这句；留证文件**只 1 份**（连跑两次仍 1 份）
```

**判据**：`node test/test_loop_report.js` ⇒ **33 项全通过**（新增 §N31 六条）；`test_loop` 56 ·
`test_loop_safety` 73 · `test_loop_regressions` 98 不变；`node scripts/check_requires.js` ⇒ 199 文件 / 335 处全解析；
`structure_audit --check` ⇒ 测试未提到的 src 模块 **0/83**；`npm run check` ⇒ **exit 0**。
文档同步：`AGENTS.md`（82→**83** 运行模块 · `src/core` 43→**44** · 七件→**八件**）、
`docs/工程化改造方案.md` §14、本方案 §九 N31。

**还剩什么**：① 运行期断言棘轮基线仍没有 `regressions 98 / report 33`（要 `assert-counts --update`，按红线**先问人**）；
② 另四个环路文件仍有 0 行余量（`loop_act` 316/311 · `loop_git` 237/232 · `loop_observe` 241/236；
  `loop_diag` 已是 340/378 ✓ 松开）；③ 真·缺文件日那个信号仍然哪里都不报；④ 仍建议带健康凭据跑一轮点亮 `健康 warn` 路径。

## 二百三十九、告警要**可行动**（N32）+ 交易日覆盖（N33）（2026-09-27）

上一节 ③ 留的"真·缺文件日哪里都不报"，本节把**读数**那一半做了（诊断规则那一半仍留给下一个决定）。

**观测到的数字**：

```
stdout 每轮：观测：存档 19 天（20260906 → 20260927，资金流缺口 3 天）· 产物 13 步 · 健康 未观测
             ↑ 19 天里混着 5 个周末/节假日的搬移快照（0906/0919/0925/0926/0927）⇒ **看不出交易日有没有缺**
--status 连续视图：health.unobserved —— 连续 8 轮以上
             而它的文案只说"服务没在跑或没给 --health-url" ⇒ **知道病了，不知道吃什么药**
```

**做了什么**（两个源文件 + 日历模块；环路文件只在既有行内扩写，`loop_observe` 仍是 0 行余量、未加行）：

- **N32（可行动）**：`health.unobserved` 的标题与证据写明点亮方式（`DSH_HEALTH_USER`/`DSH_HEALTH_PASS`、
  现成会话 `DSH_HEALTH_COOKIE`、命令行的 `--health-url`/`--health-user`/`--health-pass`，指到 AGENTS.md §0c）。
  守卫：点名的变量与 `loop_act.SECRET_ENV`（那三个名字的唯一真相源）对表，多/少一个都判失败。
- **N33（覆盖口径）**：`trading_days.coverage(dates, root)` —— 唯一日历自己算"该有几天、缺哪天"：
  判得出来的交易日 `14/14`、**缺的交易日点名**、日历**判不了**的只计 `beyond`（**绝不算缺**）。
  事实在**观测层**算（`obs.history.coverage`，一行内扩写），stdout 与证据包都渲染它（渲染处不重算）。

**真数据实测**（`node -e` 直接调 `TD.coverage`，真存档 19 天）：

```
{ days:19, trading:14, covered:14, missing:[], beyond:0, nonTrade:5 }      ← 与 §二百三十四 手工核对的一致
去掉最后一个交易日 20260924 ⇒ { covered:13, missing:["20260924"] }         ← 链停一天的形态从此可见
加一个日历外的 20261001     ⇒ { beyond:1, missing:[] }                     ← 判不了 ≠ 缺（N12 的纪律）
```

**判据**：`node test/test_loop_report.js` ⇒ **40 项全通过**（新增 §N32 两条 + §N33 五条，含**端到端**：
伪造 ≥20 天的日历 + 25 个存档日（故意缺 1 个交易日）⇒ stdout 印
`交易日覆盖 25/26（**缺 20260903**）`）；`test_loop` 56 · `test_loop_safety` 73 · `test_loop_regressions` 98 不变；
`npm run check` ⇒ **exit 0**。方案同步：§四 第 12 条 + §九 N32/N33。

⚠ **本轮踩过的一个坑（值得记）**：那条端到端用例**第一版是红的** —— 伪造日历写成了**紧凑格式**（`20260820`），
而真 `daily_bars_long.js` 的 `DATES_LONG` 是 **ISO**（`2026-08-20`）⇒ `isTradingDay` 的三段比较按**字符串**
比出"早于日历起点"，25 天全判 `null`（输出 `0/0（另有 25 天在日历外）`）。**夹具必须与真文件同格式**。

**还剩什么**：① 运行期断言棘轮基线仍没有 `regressions 98 / report 40`（要 `assert-counts --update`，按红线**先问人**）；
② "缺的交易日"现在**看得见**（读数），但**没有诊断规则**去给它定级/给动作（属下一个决定：加一条 `flow.archive-missing`？
还是只留读数？）；③ `loop_act` / `loop_git` / `loop_observe` 仍是 0 行余量；④ 仍建议带健康凭据跑一轮点亮 `健康 warn`。

## 二百四十、整天没有存档的交易日：从"看得见"到"诊断得到"（规则表第 17 条）（2026-09-27）

上一节 ② 自己留的问题（"缺的交易日看得见但没有诊断规则：加一条还是只留读数？"）—— 本轮答：**加**。

**为什么值得加**：一整天没有存档是"**看不见的数据洞**"—— 多日对比与 `Signals.flowStreak` 会**静默跳过**它
（界面只会说"今天没有"，见 AGENTS.md §5 记的同族坑），而且**无法追溯重建**（快照只能当天抓，
`history_backfill --flow-gap` 只补**已存在**存档里的 `mainFlow`）。上一轮只把它印在观测行里，**没人定级**。

**做了什么**（`src/core/loop_diag.js` 规则表第 17 条；判据直接吃 N33 的 `trading_days.coverage`）：

```
| 17 | flow.archive-missing | data | warn | 有整天没有存档的交易日（日历判不了的日子不算缺）| 无 —— R6 的老纪律：没有办法追溯重建就不给自动动作 |
```

证据里写明后果（"`Signals.flowStreak` 会静默跳过这一天：不是算错，是看不见"）与"无法追溯重建"，
标题点名**哪几天**。**加规则要同时改三处**：`RULES`（+1 行）· `test/test_loop.js` §3 的 `RULE_CASES`（+1 行夹具）+ 两处条数断言
· §四 的"表里就是这 **17** 条"（这数字在约束门里有 claim）—— 三处都改了，条数断言从 16 → 17。

**真跑复核**：真数据 `交易日覆盖 14/14` ⇒ 新规则**不触发**（它只在真缺整天时才响，属"零影响、有备无患"那一类）：
改后 `--once --dry` 仍是 `诊断 6 条（blocker 0 / warn 2 / info 4）`、`交易日覆盖 14/14` ✓。

**判据**：`node test/test_loop_report.js` ⇒ **44 项全通过**（新增 §N34 四条：报 warn 且点名 / **无动作** /
只有 `beyond` 时**不许**报缺（N12 的纪律）/ 观测里没有 coverage 时不许误报）；`test_loop` **56 项**（§3 的
"16 条逐条能触发"已改为 17 条）；`test_loop_safety` 73 · `test_loop_regressions` 98 不变；`npm run check` ⇒ **exit 0**。

⚠ **同一轮修掉一条我自己写歪的守卫**：N30 那句"宿主行数 ≤350"是**当时的快照**，本轮加规则（`loop_diag` 340 → 355 行）
就把它弄红了 —— ⚠ 断言要盯**不变量**（"宿主不再持有那段实现"），别盯"当时的行数"（行数有 `lint` 的 file-length 棘轮盯）。
已改成前者，并在方案 §九 记下这条教训。

**还剩什么**：① 运行期断言棘轮基线仍没有 `regressions 98 / report 44`（要 `assert-counts --update`，按红线**先问人**）；
② 规则表现在 17 条，但**从未触发的有 9 条**（含新增的这条）—— 下一条规则该不该加，得先问"它今天能响吗"（本轮这条就是"零影响、有备无患"）；
③ `loop_act` / `loop_git` / `loop_observe` 仍是 0 行余量；④ 仍建议带健康凭据跑一轮点亮 `健康 warn`。

## 二百四十一、两个新环路套件**不受任何棘轮保护**：量基线时发现，补一条不动基线的守卫（N35）（2026-09-27）

上一节 ① 那句"基线里没有 `regressions 98 / report 44`"挂了三轮，本轮**把它量清楚**，结果比那句话更严重：

```
constraints_baseline.json · checkCmds（18 条）：有 test_loop.js / test_loop_safety.js
                                                 **没有** test_loop_regressions.js / test_loop_report.js
constraints_baseline.json · asserts（静态 chk( 站点棘轮）：只盖 _loop_fixtures.js / test_loop.js / test_loop_safety.js
scripts/assert_counts.json（运行期项数棘轮）：**一个环路套件都没有**
```

后果两条都是真的：
① **把两个新套件从 `npm run check` 里摘掉，没有任何机器会报** —— `checkCmds` 的"少了就违例"只覆盖**基线里记过**的命令；
   CI 一致性判据用的是**当前** check 列表 ⇒ 摘掉之后它也不在"待核对"名单里（`deploy/ci.sh` 里那行写着也无所谓）。
② 删它们里面的断言同样不报（两种棘轮都不覆盖那两个文件）—— 而这两个文件正是 N15（起点脏不许回滚）、
   N16、N22～N31 那一串**红线守卫**的落脚点。

**做了什么（不动任何基线）**：在 `test/test_loop_safety.js`（**它是**在两条棘轮基线里的那个文件）末尾加**一条**守卫：
断言四个环路套件同时登记在 `npm run check` 与 `deploy/ci.sh`，且 `test_loop_regressions.js` / `test_loop_report.js`
的 `chk(` 站点数**不得低于实测**（**98 / 44**，本轮当场量的）。整行只占 1 行 —— 该文件当时只剩 1 行余量，
所以顺手把末尾的一个空行并掉（仍是 **581/581**）。

**守卫不是空转（本轮实测的反面）**：

```
临时把 node test/test_loop_report.js 从 package.json 的 check 里摘掉
  ⇒ node test/test_loop_safety.js 立刻 `✗ ★ N35 …` + 「失败 1 项」
恢复后 git diff --stat package.json ⇒ 无输出（逐字节还原）
```

**判据**：`test_loop_safety` ⇒ **74 项全通过**（多出来的就是这条守卫）；`test_loop` 56 · `test_loop_regressions` 98 ·
`test_loop_report` 44 项不变；`npm run check` ⇒ **exit 0**。方案同步 §九 N35。

⚠ **残留（如实记，别当成已闭环）**：这条守卫**自己**还没进棘轮基线（`test_loop_safety.js` 基线 73 断言站点、
现在 74）—— 静态棘轮只在"**低于基线**"时报，所以**删掉这条守卫不会报**（新加的断言在基线被抬高之前都是"裸的"）。
要真正闭环得把两条基线记上：`node scripts/assert_counts.js --update --reason="…"` 与
`node scripts/constraints.js --update --reason="…"`（两个工具都**拒绝记低**，所以只会变强、不会变松）——
按红线**先问人**，本轮没做，只把话说清楚。

**还剩什么**：① 上面那条残留（等一句"可以记基线"就能闭环）；② 规则表 17 条里 9 条从未触发（加规则前先问"它今天能响吗"）；
③ `loop_act` / `loop_git` / `loop_observe` 仍 0 行余量；④ 仍建议带健康凭据跑一轮点亮 `健康 warn`。

## 二百四十二、证据包路径含空格 ⇒ agent 收到 4 段 argv，而动作记 `ok`（N36）（2026-09-27）

`--agent-cmd` 那条通道十一轮里**从没在真进程上跑过**（离线套件用注入的假 runner）。本轮先跑两条独立的真东西：

```
npm run loop:a4  ⇒ ✓ A4 真 git 自检通过（8 项），八进制中文路径 / 含空格 + 中文嵌套路径 / 重命名两个方向都过
deploy/ci.sh     ⇒ 第 53 行确实在跑它（文档那句"已登记"为真）
```

然后给 `--agent-cmd` 写了个真 recorder 探针（路径故意带空格），**当场抓到静默错参**：

```
探针：--agent-cmd = node "…/rec.js" {brief}      brief = …/data dir with space/round-1.md
结果：status = ok
      detail = agent exit 0；["…\\Temp\\agsp-4qIGbT\\data","dir","with","space\\round-1.md"]   ← 路径被切成 4 段
```

**后果比"没调用"更糟**：agent 拿到一个不存在的路径、退出码 0，而循环记 `ok`（若它真去改代码，改的东西**不在**证据包语境里）。
N9 那三条断言（占位符要替换 / 退出码要如实 / 没写占位符要追加）**都没碰"路径本身要不要引号"**。
⚠ 本仓尤其中招：文档与数据路径**中文/空格都常见**，A4 那条真 git 自检专门拿"含空格 + 中文的嵌套路径"当靶子。

**做了什么**：helper `agentBriefArg(template, brief)` 落在 `loop_brief.js`（`loop_act` 贴死长度棘轮 0 行余量 ⇒
用它**内联 require**，并把 `loop_act` 头部三段注释压缩 4 行腾出空间；那三段内容都在方案 §2/§九 里有）：

- 路径含空白或 shell 元字符 ⇒ 加双引号（`cmd.exe` 与 `sh` 都认）；
- 用户**自己**已把 `{brief}` 用引号包住 ⇒ **不再加**第二层（避免双重引号）；
- 含 `"` 的极端路径 ⇒ **拒绝执行**（宁可报错，不许静默错参）；
- 模板里没写 `{brief}` ⇒ 追加在末尾（同样按需加引号）—— 守住 N9 那条"绝不能把证据包丢了"。

契约（写进方案 §九）：**别自己给 `{brief}` 加引号**，循环会按需加；示例 `dsh exec -p {brief}` 不变。

**判据**：`node test/test_loop_report.js` ⇒ **50 项全通过**（§N36 六条，含**真 spawn** 一个 recorder 断言
argv 只有一段）；`test_loop` 56 · `test_loop_safety` 74 · `test_loop_regressions` 98 不变；`npm run check` ⇒ **exit 0**。
真跑复核（同一探针、改后）：`detail = agent exit 0；["…\\data dir with space\\round-1.md"]` —— **一段** ✓。

**还剩什么**：① 上一条残留（记基线等一句"可以"）；② 规则表 17 条里 9 条从未触发；
③ `loop_act`（315/316）· `loop_git`（237/237）· `loop_observe`（241/241）仍在棘轮边上；④ 仍建议带健康凭据跑一轮。

## 二百四十三、动作**会跑的命令**没人盯：量完后补一条"引用必须解析得到"的常驻守卫（N37）（2026-09-27）

上一轮修完 agent 路径的引号，顺着"命令是怎么拼出来的"往下看了一层：**动作表里的命令是循环自己拼的**，
而仓里三条"引用必须解析得到"的机器门**都不管它** ——

```
check_requires.js     只管 require
lint ④                只管 package.json 里引用的 *.js
约束门的部署清单        只管 docs/deploy.md 里的文件
loop_act 的动作命令     node src/server/close_chain.js --only=… / node scripts/*.js …      ← **没有门**
```

⇒ 某次重构把脚本搬走/改名之后，循环的"**急救命令**"会悄悄指向不存在的文件，而且要**等它真被需要**（违规现场）才暴露。

**先量后动（一次性探针，6 个动作全收集）**：

```
data.flow-gap        ⇒ node --max-old-space-size=4096 src/server/history_backfill.js --flow-gap --days=7 --conc=2 --pace=400
data.chain-step      ⇒ node --expose-gc --max-old-space-size=4096 src/server/close_chain.js --only=bars
fixer.shell-cache-bump ⇒ （不起子进程：直接改 public/sw.js 的 CACHE）+ 人工命令 npm run constraints:update
fixer.roadmap-archive ⇒ node scripts/archive_roadmap.js --keep=15 --apply
fixer.baseline-record ⇒ node scripts/assert_counts.js --update --reason=r
agent.dossier        ⇒ 用户自己给的字符串（不是循环持有的引用）
结论：**当前没有漂移**（全部解析得到）；唯一命中的"rec.js 不存在"是探针自己编的假 agent 命令。
```

**做了什么**：把探针变成**常驻守卫**（`test/test_loop_report.js` §N37 三条）：

1. 守卫必须覆盖**全部已登记动作**（新增动作不补夹具 ⇒ 判失败；实测 **6/6**，不许空转）；
2. 检查器自己的**反面**（喂假脚本 / 假 npm script 必须被抓）；
3. 逐个动作核"**会跑的命令行** + `manualCommands` 打印的**人工命令**"里的每个 `*.js` 与
   `npm run <script>`（含 `constraints:update` / `lint:baseline` / `assert-counts:update` 三个 npm 名字）都真实存在，
   失败时**把是哪条命令打出来**。`agent.dossier` 那条**不核**（那是用户给的字符串，见 N36 只管它的引号）。

**判据**：`node test/test_loop_report.js` ⇒ **53 项全通过**（§N37 三条）；`test_loop` 56 · `test_loop_safety` 74 ·
`test_loop_regressions` 98 不变；`npm run check` ⇒ **exit 0**。方案同步 §九 N37。

**还剩什么**：① 记基线那条残留（等一句"可以"）；② 规则表 17 条里 9 条从未触发；
③ `loop_act`（315/316）· `loop_git`（237/237）· `loop_observe`（241/241）仍在棘轮边上；
④ 仍建议带健康凭据跑一轮点亮 `健康 warn`；⑤ 一次性探针用完即删（`archive/dev-out/_probe_*.js` 不留）。

## 二百四十四、规则的**渲染面**没人盯：`safe()` 会把抛错吞成一行字（N38）（2026-09-27）

上一轮查"命令引用能不能解析"，这一轮查"规则**命中之后印出来的那几行**对不对"。

**为什么这是个洞**：`diagnose` 里有一层 `safe()` —— `title/evidence` 抛错会被吞成一句
"（规则 X 的证据渲染失败：…）"，所以**渲染面坏了不会崩、只会印一行字**；而现有测试（§3 的 `RULE_CASES`）
只断言"该 id 出现了"，**没有一条看那句话**。更要紧的是：离线夹具是**照规则自己读的字段手写**的
⇒ 夹具全绿**证明不了**"观测层真的提供那些字段"（真数据形状与夹具不是一回事）。

**先量后动（一次性探针，17 条规则 × 真观测）**：

```
命中 6 条 / 17；命中规则上抛错或渲染失败：**（无）**
⚠ 探针第一版是错的、报了一堆假阳性（health.error.title 抛错：Cannot read properties of null …）——
  它在**未命中**的规则上也调了 title/evidence/actions，而生产里是 if (!hit) return（只在命中时渲染）。
  这条与 §二百四十 那条是同一类教训：**夹具/探针必须复刻生产的调用条件**。
```

**做了什么**：把探针变成常驻守卫（`test/test_loop_report.js` §N38 三条）：

1. 守卫**不许空转** —— 三个"什么都坏"的合成 obs 合起来必须命中**全部 17 条**规则（实测 **17/17**，
   失败时点名缺哪几条）；
2. 夹具路径上命中的规则，`title/evidence/actions` **一律不许抛错或渲染失败**（也不许空串）；
3. **真观测**（`loop_observe` 读真 `data/`）上命中的那几条同样干净 —— 防"夹具绿、真数据炸"
   （实测真观测命中 5 条、干净）。

**判据**：`node test/test_loop_report.js` ⇒ **56 项全通过**（§N38 三条）；`test_loop` 56 · `test_loop_safety` 74 ·
`test_loop_regressions` 98 不变；`npm run check` ⇒ **exit 0**。方案同步 §九 N38。探针用完即删。

⚠ **本轮记账时撞到一次"红门"，是**假红**（同一份代码、同一条命令重跑即绿）** —— 值得记下来，因为它直接关系到
"循环该不该信这一红"：

```
第一次 npm run check ⇒ EXIT=1：assert_counts 的**重跑**里 test/test_auth.js 报「8.0s 116 项 ← 退出码 1」
   而**同一次日志里链上的第一次跑**该套件是「✓ 全部通过（117 项）」 ⇒ 同轮内同一套件一次过、一次不过
随后单独连跑 2 次（117/117 ✓）、再整门重跑一次（**EXIT=0**，链上与 assert_counts 都是 117）⇒ 判定为**抖动**
```

含义：`npm run check` 偶发假红 ⇒ 而循环的 **R3 是"门红必回滚"**（`reset` + `checkout -- .`，按整棵树还原）——
一次抖动就会**把这一轮的真代码活丢掉**。这一条**不在本轮的改动范围内**（我没能稳定复现，也就没有证据去动它），
但它是"让每一次改进可验证"这条职责上的真问题，**留给下一轮**：要么按 N21 的先例给门加**一次**重试（真红仍会红两次、
抖动能救回），要么先复现并修掉 auth 套件里那条抖动的断言。⚠ 动 R3 属于红线相邻的改动 —— 动手前先问人。

**还剩什么**：① 记基线那条残留（等一句"可以"）；② 真观测今天只命中 5–6 条 ⇒ 另 11 条的"真数据形状"
仍然只有夹具背书（要更强只能等它们在生产上真命中）；③ `loop_act`（315/316）· `loop_git`（237/237）·
`loop_observe`（241/241）仍在棘轮边上；④ 仍建议带健康凭据跑一轮点亮 `健康 warn`。

## 二百四十五、追假红门：先"逼供"失败、再把失败证据补上（N39）（2026-09-27）

上一节留的"假红门"，本轮分两步走：**先试着复现**，复现不到就把**定位能力**补上。

**第一步：复现尝试（失败，但结论有用）** —— 假红的形态是"`test_auth.js` 报 116 项 + 退出码 1"（正常 117），
而它里面唯一与机器负载有关的是一条**挂钟比值**断言（§12：`5 并发总耗时 < 3.5 × 单次 scrypt`，用来证明
scrypt 异步化没把请求串行堵住）。于是写了个压力探针：**起 4 个 CPU burner** 再连跑 3 次套件 ——
**0/3 失败**（比值断言对"均匀变慢"是稳的：分子分母一起涨）。⇒ 复现不到就**不动它**（没有证据的"修"就是瞎改）。

**第二步：把"红门说不出原因"这件事修掉（N39）**。假红那次真正卡住我的是：`assert_counts.js` 把套件当子进程跑，
**失败时把它的输出全丢了**，台账上只剩一句"← 退出码 1" ✗ ⇒ 运维（和循环）**只能手工再跑一遍**才知道红在哪。
而这在循环里是要紧的：`npm run check` 是**唯一验证判据**，R3 又是"门红必回滚"（按整棵树还原）——
假红会**丢掉这一轮的真代码活**，还定位不到原因。

```
修法：failEvidence(out, code)（纯函数，可离线单测）
  优先摘出 ✗ 断言行（最多 6 条）；一条都没有（套件崩了/自己抛错）就退到末尾 4 行并**说明是退的**
运行器在红的套件那行**下面**打印它
```

**实测演示（本轮真做过、随后逐字节还原）**：把 §N39 里一条断言故意改成恒假 ⇒
```
✗ test/test_loop_report.js       4.5s  ★ 解析不出项数  ← 退出码 1
   套件打印的失败断言：
   ✗ ★ N39：守卫不许空转 —— 两种输入都必须给出**非空**证据（否则等于没打）
   ✗ 失败 1 项
```
⇒ 红门从此**自己说出是哪条断言红的** ✓。顺带查明：那条套件不在 `assert_counts` 基线里，所以
"解析不出项数"**不会**被记成违例（基线里没有它）—— 这是 §N35/N37 那类"新套件裸奔"的另一面。

**判据**：`node test/test_loop_report.js` ⇒ **60 项全通过**（§N39 四条，含静态锁"运行器真的调了它"——
本仓踩过"函数写了没人调"，如 A17.6 的 `manualCommands`）；`test_loop` 56 · `test_loop_safety` 74 ·
`test_loop_regressions` 98 不变；`npm run check` ⇒ **exit 0**。方案同步 §九 N39。压力探针用完即删。

**还剩什么**：① 记基线那条残留（等一句"可以"）；② **假红门仍未被复现**：下次再红时，`assert_counts` 会直接点名
⇒ 那时才有证据去修它（或按 N21 的先例给门加一次重试 —— 动 R3 前先问人）；③ `loop_act`（315/316）·
`loop_git`（237/237）· `loop_observe`（241/241）仍在棘轮边上；④ 仍建议带健康凭据跑一轮点亮 `健康 warn`。

## 二百四十六、"凭据自持"要拿**真 `server.js`** 跑一遍（N40）（2026-09-27）

第 4 轮留下的"仍建议带健康凭据跑一轮点亮 `健康 warn`"一直没做（怕触发一次 28s 强制重取）。本轮换了个不碰上游的做法：
**不起生产那个服务，而是自己起一个真 `server.js`（临时 `DSH_DATA_DIR` + 现注册账号）**，把"文档推荐的无人值守配置"
整链跑一遍。

**为什么这条没被覆盖过**：N19 覆盖的是**协议面**，但它用的是**假服务器**（自己按模型回 `200 + Set-Cookie: dsh_sid=…` / `401`）
⇒ "**循环 ↔ 真登录端点 + 真 `/api/health` 形状**"这条**组合**从来没跑过；而假服务器的模型一旦与真端点漂移，
本仓的纪律是"抄一份必然漂移"。

**探针实测（真服务 + 真账号，三条路径）**：

```
对账号     ⇒ 健康观测：warn · 未读到行情快照元数据（market_latest.json 缺失） 等 2 项 ｜ 凭据登录成功（会话已换到；密码与 cookie 都不打印） ✓
错口令     ⇒ 健康观测：取不到（… HTTP 401 …）｜ 凭据登录失败：HTTP 401 用户名或密码错误（还可尝试 4 次） + health.unobserved ✓
过期 cookie（无账号）⇒ 健康观测：取不到（… HTTP 401） + health.unobserved（带 N32 的点亮方式）✓
```

⇒ **三条路径都如实，没有缺陷**（这也顺带把 N32 那句"点亮方式"在真 401 场景下验了一遍）。

**做了什么**：落成常驻用例 `test/test_loop_report.js` §N40 三条 —— 正确凭据**真的观测到健康面**（不是 401/未观测）、
口令与 cookie **都不出现在输出里**、错口令**如实报且不重试**。⚠ 形态与代价：这是那套里**唯一不"离线注入"**的用例
（真起服务、真注册、真跑 CLI 两遍），报告套件 **5s → 8s**；因此**整套装进了 async IIFE**
（与姊妹套件 `test_loop_regressions` 同一形态，那套本来就有实跑用例）。

**判据**：`node test/test_loop_report.js` ⇒ **63 项全通过**；`test_loop` 56 · `test_loop_safety` 74 ·
`test_loop_regressions` 98 不变；`npm run check` ⇒ **exit 0**。方案同步 §九 N40。探针用完即删。

**还剩什么**：① 记基线那条残留（等一句"可以"）；② 假红门仍未被复现（下次再红，`assert_counts` 会点名）；
③ `loop_act`（315/316）· `loop_git`（237/237）· `loop_observe`（241/241）仍在棘轮边上；
④ **生产服务上的那次"带凭据跑一轮"仍未做** —— 它会触发一次 28s 的强制重取（限流期间不值得），
而本轮已经把"能不能观测到"这件事在真服务上验过了 ⇒ 这条的必要性下降（剩下的是"数据面会不会真被修"）。

## 二百四十七、CLI 面：能用的参数必须写在 `--help` 里（N41）（2026-09-27）

本仓对"文档清单"的纪律（约束门 ⓔ：`docs/deploy.md` 的部署清单每行都要能解析到真实文件）在 **CLI 面**此前**没有对应的门**。
本轮用一次性探针量了一遍"已接受参数（`KNOWN`）↔ `--help` 写了什么"：

```
KNOWN 参数 25 个 · help 里出现 23 个
❗ 已接受但 --help 没写：--quiet --help          ← cron / 测试用的静默档「能用但没人知道它存在」
❗ --help 写了但不接受：--fast                   ← **探针的假阳性**：帮助正文里提到 test_picks --fast
动作清单里出现 `?` 占位：true                    ← 「重跑收盘链步骤 `?`」（清单视图喂的是空 args）
```

**做了什么**：

- `scripts/loop.js` 的用法里补上 `--quiet`（写清语义：**不打印进度输出、只留退出码**，给 cron / 测试用）与 `--help, -h` ✓
  ⇒ `KNOWN 25 / help 25` 一一对应 ✓；
- `--list-actions` 的清单视图改喂**样例 args**（`{step:"<step>", which:"constraints", days:7, keep:15, reason:"…"}`）
  ⇒ 标题不再印 `?`，而执行路径不受影响（它用的是诊断真给的 args）✓。

**判据**：`node test/test_loop_report.js` ⇒ **67 项全通过**（§N41 四条：已接受⇒都写了 / 写了⇒都接受 / 两侧 ≥20 不空转 /
清单里没有 `?` 占位）；`test_loop` 56 · `test_loop_safety` 74 · `test_loop_regressions` 98 不变；`npm run check` ⇒ **exit 0**。

⚠ **判据的提取规则本身就是这一轮踩出来的**：第一版直接用 `--[a-z-]+` 扫全文，把帮助正文里**别的工具**的旗标
（`… 加跑 test_picks --fast`）误判成"写了却不接受" ⇒ 现在**只数用法行行首连续的旗标**，描述文字一开始就停
（顺带正确处理 `--dir=DIR  --days=N  --recent-days=N` 这种一行三个的写法）。

**还剩什么**：① 记基线那条残留（等一句"可以"）；② 假红门仍未被复现（下次再红 `assert_counts` 会点名）；
③ `loop_act`（315/316）· `loop_git`（237/237）· `loop_observe`（241/241）仍在棘轮边上；
④ 生产服务上的"数据面真被修"那次仍未做（需要 28s 强制重取）。

## 二百四十八、台账的**跨字段不变量**（N42）（2026-09-27）

这一轮从"读台账找异常"开始（不是又去读代码）：台账是运维与下游脚本的**唯一历史**，而每个轮次有
`plan` / `executed` / `dropped*` / `counts` / `issueDetail` / `phase` / `unactionableBlockers` 一堆平行字段 ——
此前**没有任何断言要求它们互相自洽**（离线套件逐轮验的是"动作做了没"，不是"台账记对没"）。

**先量后动（真台账 28 轮）**：

```
executed.length !== plan.length 的轮次：**0**（18 轮有计划动作，逐轮都对得上）
counts 与 issueDetail 的等级分布：一致；phase 全在文档列的取值里
有 dropped* 的轮次：第 3 轮（dirty 1）、第 21 轮（dirty 1 / unsafe 1）—— 都如实记着"谁被挡下了"
unactionableBlockers：0 → 21 轮 · 1 → 1 轮 · **undefined → 6 轮**（字段上线前写的老轮次，与 detailFrom 同一个道理）
```

⇒ **没有缺陷**，于是把它落成守卫（`test/test_loop_report.js` §N42 三条：检查器自己的反面 / 真台账逐轮自洽
（实测 **28/28**）/ 非空守卫 ≥20 轮且至少 1 轮有计划动作）。

⚠ **本轮两次踩到"探针自己算错"**（教训与 §二百四十/二百四十四 同一条：**算术与调用条件都要先对着代码核一遍**）：

1. 把 `droppedByDirty` 这类字段当成**计数** —— 它们其实是**数组**（两个数组相加得到 `agent.dossieragent.dossier`
   这种字符串）⇒ 第一版探针报了一串"计划数对不上"的**假阳性**；
2. 反向用例第一版只破坏了**一处**不变量，却要求 ≥2 条被抓住 ⇒ 那个断言自己红了（改成破坏三处、要求 ≥3 ✓）。

**判据**：`node test/test_loop_report.js` ⇒ **70 项全通过**；`test_loop` 56 · `test_loop_safety` 74 ·
`test_loop_regressions` 98 不变；`npm run check` ⇒ **exit 0**。方案同步 §九 N42。

**还剩什么**：① 记基线那条残留（等一句"可以"—— 它的价值已经因为 §N35 的静态站点守卫而下降）；
② 假红门仍未被复现（下次再红 `assert_counts` 会点名）；③ `loop_act`（315/316）· `loop_git`（237/237）·
`loop_observe`（241/241）仍在棘轮边上；④ 生产服务上的"数据面真被修"那次仍未做（需要 28s 强制重取）。

## 二百四十九、红了回滚**之前**先把这一轮的活存一份（N43）（2026-09-27）

第 14 轮那次**假红门**的账，这次从另一头来还：`npm run check` 偶发假红 ⇒ R3"红了必回滚"⇒
`loop_git.revert()` 是 `reset` + `checkout -- .`，**按整棵树还原** ⇒ 那一次差一点把一整轮的**真改进**直接销毁
（`reset` 之后文件就没了）。修"假红"要证据（到现在还没复现），但**"别把它冲掉"这件事现在就能做**。

**做了什么**：`loop_core.saveBotched()` 在 `codeFailed` 分支里**先**跑 `git diff` 把现场写进
`<数据根>/loop_botched/round-N.patch`（+ `round-N.json`：round / 时间 / HEAD / 失败判据 / 未跟踪文件**名字**），
**然后**才 revert。语义**不变**（树照样回起点），台账多一个 `botched` 字段，stdout 也多一行：
`· 回滚前先留证：…/round-N.patch（185 字节）`。未跟踪文件只列名字、**内容不另存**（否则把数据/新模块整份复制一遍）；
与台账 A13 的 `.corrupt-` / N31 的 `.shapes-bad` 是同一条"**先留证再动手**"的纪律。

**判据**：`test/test_loop_report.js` §N43 三条，在**真 git 临时仓库**上端到端跑一轮「代码动作成功 + 门红」：

```
✓ 树照样回到起点（`git status --porcelain` 为空、reverted=true）—— R3 语义没变
✓ patch 里留着那一轮的活（CACHE v62 → v63，185 字节）—— 假红门不再等于「白干一轮」
✓ 命令序证明留证在回滚之前：git diff → git reset → git checkout -- .
```

⚠ **夹具两个坑（都当场踩过，也记进了方案与注释）**：
① `core.autocrlf=false` **必须写进仓库本地配置** —— 循环自己的 git 调用不带 `-c`，只给 `init/commit` 加的话
行尾归一化会让轮首就 `dirty` ⇒ R2 直接把代码动作全禁掉（那轮跑成 `blocked`，查了才明白）；
② 让探针报违例时**必须同时返回 `code:1`** —— 只给违例文本而 code 仍是 0 ⇒ `gates.ok` 为真 ⇒ `gate.red` 根本不触发。

**判据总账**：`node test/test_loop_report.js` ⇒ **73 项全通过**（8s）；`test_loop` 56 · `test_loop_safety` 74 ·
`test_loop_regressions` 98 不变；`npm run check` ⇒ **exit 0**。方案同步 §七（台账字段）+ §九 N43。
`loop_core` 为此把三段注释压掉 6 行（**450/450**，细节都搬进了方案）。

**还剩什么**：① 记基线那条残留（等一句"可以"）；② 假红门仍未被复现（下次再红 `assert_counts` 会点名，
而这一轮的 patch 会留在 `loop_botched/` ⇒ 两条证据一起到手）；③ `loop_act`（315/316）· `loop_git`（237/237）·
`loop_observe`（241/241）仍在棘轮边上；④ 生产服务上的"数据面真被修"那次仍未做（需要 28s 强制重取）。

## 二百五十、"没有可用动作"要分清「真的没有」与「被 `--focus` 挡在外面」（N44）（2026-09-27）

**怎么发现的**：拿一个**空数据根**（只有 `data/` 空目录）跑同一份命令，只换 `--focus`：

```
node scripts/loop.js --once --dry --focus=gate --dir=<空数据根>
  [dry] 计划 0 个动作（data 0 / code 0 / agent 0）
  [dry] ⚠ 有 1 条 blocker 但**没有可用动作** —— 这不是收敛
node scripts/loop.js --once --dry --focus=data --dir=<同一个根>
  [dry] 计划 13 个动作（data 13 / code 0 / agent 0 / **副作用 [push]**）
```

唯一的 blocker 是 `chain.product-missing`（**data 类**）。第一句"没有可用动作"技术上没错（本轮 focus 下确实没有），
但**读起来是"循环修不了这个"** —— 而同一个根换一个 focus 立刻拿出 13 个动作。这句误导把"聚焦"讲成了"没救"。

**改了什么**：`scripts/loop.js` 的汇总多一行（+11 行，`scripts/` **不在长度棘轮范围**内 ⇒ 不必动 450/450 的 `loop_core`）：

```
⚠ 有 1 条 blocker 落在本轮 `--focus=gate` **之外**：chain.product-missing（data）
  ⇒ 「没有可用动作 / 这不是收敛」可能只是被 focus 挡在外面（用对应的 --focus 再跑一轮就有动作）
```

判据取自**本轮实际诊断**的 `issueDetail[].focus` 与 `o.focus` 求差（不另算规则），
且**只在给了 `--focus` 时**才算 —— `focused` 为空数组会让 `indexOf(...) < 0` 把**所有** blocker 都算成"之外"：
那正好是"默认全跑"的日常形态，误报会天天出现，所以那一位是**有 CI 的**（下面的负向 ③）。

**判据**：`test/test_loop_report.js` §N44 三条（**双向**：同一个空根，只改 `--focus`）：

```
✓ --focus=gate ⇒ 点名"落在本轮 `--focus=gate` **之外**：chain.product-missing（data）"并给出出路
✓ --focus=data（blocker 就在 focus 内）⇒ 点名行 = ""    ← 防"无条件打印"
✓ 不给 --focus（= 全部）⇒ 点名行 = ""                    ← 防"空 focus 数组 ⇒ 全算之外"
```

**实测代价**：报告套件 **73 → 76 项**，耗时 **8s → 13.6s**（三次真 spawn，各 1.6s；单侧断言分不清
"没印"是"不该印"还是"代码没走到"，这 5s 是买双向的）。`npm run check` ⇒ **exit 0**；
`node scripts/assert_counts.js` ⇒ `test/test_loop_report.js 13.6s 76 项`、`test_loop` 56 · `test_loop_safety` 74 ·
`test_loop_regressions` 98 不变、"运行期项数：13 个套件全部未下降"。

**还剩什么**：① 记基线那条残留（等一句"可以"—— 现在它会连 98/76 两个新套件一起记）；② 同类的"口径没讲全"还有一处没查：
`--skip` 把某类**已有动作**排除掉时，汇总只说"执行 N 个"，不区分"这类本来就没有动作"；
③ 假红门仍未复现；④ 生产服务上的"数据面真被修"仍未做。

## 二百五十一、"没有可用动作"的第二个歧义源：`--skip`（N45）（2026-09-27）

**上一节那句"还剩什么 ②"里猜错了口径**（写成"`--skip` 把某类排除掉"，其实 `--skip` 收的是**动作 id**：
`--skip=data` 会被 A12 直接拒收，`✗ --skip 取值不是已登记的动作 id：data` + **exit 2**）。于是照动作粒度实测：

```
node scripts/loop.js --once --dry --skip=data.chain-step --dir=<空数据根>
  [dry] 计划 0 个动作（data 0 / code 0 / agent 0）
  [dry] ⚠ 有 1 条 blocker 但**没有可用动作** —— 这不是收敛
```

这条 blocker（`chain.product-missing`）**有** 13 个动作（`data.chain-step` × 13 个步骤），全被 `--skip` 排除 ⇒
输出与"它压根没有可自动修的动作"**逐字相同**。同一个病灶、另一个入口，与 N44 是同一条纪律。

**改了什么**（分两半，都在小文件里）：
① `loop_diag.issueDetailOf()` 多一个 **`actionIds`**（`actions` 仍是**条数**，两者同一次映射）——
   只给条数，下游分不清"本来没动作"与"动作被 skip 排除"；这也是台账/`--json` 的字段，老轮次没有它 ⇒ 下游按 `|| []` 读；
② 新增**纯函数** `loop_diag.skippedBlockers(issueDetail, {skip, focus})`：报出"动作**一个不剩地**全在 skip 里"的 blocker，
   `scripts/loop.js` 的汇总据此印一行并给出出路（`去掉 --skip（或换个 focus）再跑一轮就有动作`）。
   三条边界全部落在纯函数里、**零 spawn** 地单测：**部分跳过不提**（不影响计划，提它是噪音）·
   **没有动作的不提**（那种"没有可用动作"本来就是实话）· **落在 `--focus` 外的不提**（那是 N44 那行的职责）。

**判据**：`test/test_loop_report.js` §N45 四条（三条正向 + 双向的端到端），实测：

```
✓ issueDetailOf 发 actionIds：有动作 ⇒ ["data.chain-step"]、无动作 ⇒ []
✓ skippedBlockers 只报全跳：focus=data ⇒ ["b1"]；skip 再加两条 id ⇒ ["b1","b2"]；不给 focus（= 全部类别）⇒ ["b1","g1"]
✓ 三条边界：空 skip ⇒ [] · 缺 actionIds ⇒ [] · focus=gate ⇒ 只剩 ["g1"]（data 类的不越界）
✓ 端到端 --skip=data.chain-step ⇒ 点名「chain.product-missing（动作 data.chain-step）被本轮 `--skip` 全部排除」
✓ 负向（同一条命令不给 --skip）⇒ 这句不出现
```

**两个实测教训**（都是本轮踩到的，已写进方案 §九）：
① **夹具的 blocker 集合依赖整仓门禁状态**：我先把 `test/test_loop.js` 加长到 **283** 行（基线 **261** + 容差 **5**）⇒
   `npm run check` 真红了（`✗ test/test_loop.js 从 261 行涨到 283 行（+ 22 > 容差 5）`），而**空数据根上凭空多出一条
   `gate.red`** ⇒ N44 那句"场上只有一条 blocker"的假设当场失效（**代码没错、夹具假设错了**）。断言改成只问
   "**这条** blocker 有没有被点名"，两个方向都不再依赖门禁状态。
② `test/test_loop.js` **恰好顶在棘轮上限**（HEAD 实测 **266** = 261 + 5）⇒ 那边**一行都加不得**：
   新用例只能进 `test_loop_report.js`（无基线、硬上限 800）。这就是"只许拆分、不许加长"在实践里的样子。

**判据总账**：`node test/test_loop_report.js` ⇒ **81 项全通过**（**14.9s**，只比上一节多 1 次 spawn）；
`test_loop` 56 / `test_loop_safety` 74 / `test_loop_regressions` 98 不变；`npm run check` ⇒ **exit 0**；
`loop_diag` 355 → **370/378 行**（棘轮内），`scripts/loop.js` 不在长度棘轮范围内。

**还剩什么**：① 记基线那条残留（等一句"可以"）；② 假红门仍未复现；③ 生产服务上的"数据面真被修"仍未做；
④ `test/test_loop.js` 已顶到上限 ⇒ 下一轮若要动它，得先想清楚往哪拆（不是抬基线）。

## 二百五十二、`--dry` 的退出码也必须走同一份"blocked"判断（N46）（2026-09-27）

**怎么发现的**：`--help` 与方案写着「**4 = blocked**」，而 `docs/deploy.md` 给的**首发 systemd unit 就是 `--dry`**
—— `ExecStart=/usr/bin/node scripts/loop.js --once --dry --health-url=…`（`Type=oneshot` + timer）。
systemd 与监控读的**只有退出码**。于是拿空数据根量同一条命令的两种形态：

```
node scripts/loop.js --once --dry --focus=data --skip=data.chain-step --dir=<空根>
  [dry] ⚠ 有 1 条 blocker 但**没有可用动作** —— 这不是收敛        ⇒ 退出码 **0**   ← 自相矛盾
node scripts/loop.js --once --focus=data --skip=data.chain-step --dir=<同一个根>
  ⚠ 计划为空但仍有 1 条 blocker ⇒ 记 `blocked`（**不是收敛**）    ⇒ 退出码 **4**
```

根因：dry 轮的 `phase` 被写成 `"dry"`，而 CLI 的 `results.filter(r => r.phase === "blocked")` 只看 phase ⇒
"计划为空 + 有 blocker"这条**判断**在退出码这一维上被丢掉了。

**改了什么**：CLI 按 **R11 ① 的同一条形状**把 dry 轮补进 `blocked`
（`r.phase === "dry" && r.plan.length === 0 && r.counts.blocker > 0`），并且**只补这一种情形** ——
dry 不执行，`deferred`/`verified`/`failed` 这些要跑完才知道，所以**计划非空时 dry 照旧退 0**；
汇总那行注明"（其中 N 轮是 `--dry` 的**预判**）"，不冒充真跑。顺带把契约写进 `--help`、`AGENTS.md` 一句话、
`docs/deploy.md` 的 systemd 注释（以前这三处都只看得到"4 = blocked"，看不出 dry 算不算）。

**判据**：`test/test_loop_report.js` §N46 三条（`spawnSync` 直读退出码）：

```
✓ --dry + 计划为空 + 有 blocker ⇒ exit 4，且汇总说明这是 dry 的预判
✓ 同根同参的**真跑** ⇒ exit 4 且 stdout 有「记 `blocked`」 —— dry 的 4 不是自己乱报，两边不会各说各话
✓ 负向：dry 但计划非空（--focus=data 那条有 13 个动作）⇒ 仍 exit 0
```

**实测**：报告套件 **81 → 84 项**、14.9s → **19.5s**（+2 次 spawn：dry 与真跑各一次）；
真数据根 `node scripts/loop.js --once --dry` ⇒ `无事可做 ⇒ 收敛`、exit **0**（`npm run loop:dry` 语义不变）；
`npm run check` ⇒ **exit 0**。

**⚠ 顺手挡掉的一个坑（同一类错误的第二次）**：我最初把"`--focus=gate` 那条 dry 也退 4"写进断言 ——
**lint 绿**时它计划为空 ⇒ 4，**lint 红**时 `gate.red` 会带出 fixer 动作 ⇒ 计划非空 ⇒ 0：
那是**仓库状态**，不是被测语义（上一轮刚栽过一次，见 §二百五十一）。改成只断言
"计划非空 ⇒ 0"，并在注释里写明为什么不断言那一条。

**还剩什么**：① 记基线那条残留（等一句"可以"）；② 假红门仍未复现；③ 生产服务上的"数据面真被修"仍未做；
④ `test/test_loop.js` 顶在上限、`docs/roadmap.md` 已 **1465/1500 行** ⇒ 下一轮先跑
`node scripts/archive_roadmap.js --keep=15 --apply`。（⚠ 这条在同一轮里就触发了：见 §二百五十二 的归档小节。）

## 二百五十三、"回滚了，但活留下了"要在 `--status` 那一页看得见（N47）（2026-09-27）

**怎么发现的**：上一轮归档后我照例跑 `npm run loop:status`，表里有一行 `**已回滚**`。顺着 N43 想：
那一轮回滚**之前**明明把现场存进了 `loop_botched/round-N.patch`，可这一页**一个字都没提它** ——
运维扫一眼只会得出"那一轮白干了"，而 N43 的存在就是为了防这个误解。查台账：

```
第3轮 phase=failed at=2026-09-27T05:44:38.759Z botched=null      ← N43 之前的老轮次
有 botched 字段的轮次：0                                          ← 真台账里一条都没有（N43 之后还没红过门）
```

`scripts/loop.js` 里搜 `botched`：**0 处**（字段在台账里、结论只在轮次 stdout 出现过一次）。典型的
"算出来了、人看的那一面没有"—— 与 N8（自省结论只在证据包里）是同一类。

**改了什么**（`showStatus` 三段、约 15 行）：
① 表格行按 `botched` 分档：`**已回滚·有留证**` / `**留证了但没回滚**`（树可能还脏，更要人看）/ `**回滚·留证失败**`；
② 表后逐条列出 patch 名/字节/未跟踪文件数，并且**真 `fs.existsSync` 去看它在不在** ——
   证明不了的事不许说成"还在"（台账里记的绝对路径可能已被清理或换过数据根），
   不在就印「⚠ **文件已不在**（台账记的路径：…）」，并按**当前 `--dir`** 下的同名文件兜底找一次；
③ 留证**失败**的轮次单独点名（"这一轮的改动**没有副本**，别当它还在"），
   外加"回滚了但**没有**留证记录"的轮次（多为 N43 之前的）—— 别让人去 `loop_botched/` 里找一个不存在的副本。
（`docs/LoopEngineering方案.md` §九 N47 + `AGENTS.md` 那句"第三处留证"同步。）

**判据**：`test/test_loop_report.js` §N47 六条 —— 用 `loop_core.saveLedger()` 造一份**真台账**再跑 `--status`：

```
✓ 留证成功：报 patch 名/字节/未跟踪数 + 真去磁盘看 ⇒「文件**还在**：<绝对路径>　取活：`git apply <路径>`」
✓ 台账说有、磁盘没有（夹具故意不建文件）⇒「⚠ **文件已不在**（台账记的路径：…）」
✓ 留证失败 ⇒「留证**失败**：EACCES: 拒绝访问 ⇒ 这一轮的改动**没有副本**，别当它还在」
✓ 表格行分档：`**已回滚·有留证**` 与 `**回滚·留证失败**`
✓ 老轮次（回滚了、没留证记录）⇒「另有 1 轮 `已回滚`但**没有留证记录**」
✓ 负向：台账里一条留证记录都没有 ⇒ 那几句**一句都不出现**（守卫不空转：同一段代码在上一条台账里全都出现过）
```

**实测**：报告套件 **84 → 90 项**、19.5s → **17.3s**（`--status` 很便宜，不跑门禁探针）；真台账
`npm run loop:status` 现在多一行「另有 1 轮 `已回滚`但**没有留证记录**（多为 N43 之前的轮次）」；
`npm run check` ⇒ **exit 0**。

**⚠ 自己写错的断言（记一笔）**：我先写 `/没有副本，别当它还在/`，而实际输出是 `**没有副本**，别当它还在`
（粗体标记夹在中间）⇒ 断言假红。**是断言错、不是代码错**：改成 `/没有副本\*\*，别当它还在/`，
并把这一行的原文打进 detail，下次一眼能看出是断言的问题。

**还剩什么**：① `cleanup.js` 的清理报告**不认识 `loop_botched/`**（下一轮候选：只报不删，与 briefs 同一纪律）；
② 记基线那条残留（等一句"可以"）；③ 假红门仍未复现；④ 生产服务上的"数据面真被修"仍未做。

## 二百五十四、清理报告也要认识第三处留证（N48）（2026-09-27）

**怎么发现的**：上一节收尾时列的"还剩什么 ①"就是它。读 `cleanup.js` 的报告面发现它认识 `dist/`、`backups/`、
`loop_briefs/`、停车区，还专门列"**判据碰不到的字节**"—— 唯独 `loop_botched/` 一个字都没有。
实测（真仓库）：

```
node scripts/cleanup.js | grep loop_botched     ⇒ 0 行
Test-Path data/loop_botched                     ⇒ False      ← 目录还不存在，所以"隐形"这件事现在看不出来
```

**为什么这不是"小事"**：那个目录里是**回滚前唯一的一份副本**（N43/N47）。它不在任何清理报告里 ⇒
① 运维不知道它占多少、有多老；② 它和"判据碰不到的字节"一样是"没人管的角落"；
③ 更要紧的是**没有人会因为少写一句就红**，直到哪天真红了门才发现报表里没有它。

**改了什么**（`scripts/cleanup.js`，只读一段 + 两行报告）：
① 统计 patch 数 / meta 数 / 总体积 / **最新轮次与年龄**；
② **patch 与 meta 数量不一致就报警**（`round-N.json` 是同一个函数写的，数量不等 = 可能只写了一半）；
③ 明说「**只报不删（本项没有删除档位）**」+ 取回方式（`git apply <patch>`）+ 指到 `npm run loop:status`；
④ 目录不存在时**明说**「**不存在**（还没有轮次因门红回滚过）」，不许印「0 个」让人以为是空的。
⚠ **故意不加删除档位**：少一个能误删的开关，比多一个"方便"重要（假红门那次差点把整轮的活销毁）。

**判据**：`test/test_loop_report.js` §N48 五条，照 N17 的做法把**真** `cleanup.js` 复制进临时目录当 `ROOT`
（⇒ 绝不碰真仓库的 `data/`）：

```
✓ 报告点名 loop_botched/：2 个 patch / 1 个 meta / <体积>（最新 round-9，0 天前）+「只报不删（本项**没有**删除档位）」
✓ patch 与 meta **数量不一致** 要报出来（夹具故意只写 round-9.patch、不写它的 .json）
✓ 说明「回滚前唯一的副本」+ 取回用 `git apply` + `--status` 也列它
✓ 负向：**`--apply` 也不许删**（跑完两个文件仍在，且删除清单里不出现 loop_botched）
✓ 目录不存在时明说「还没有轮次因门红回滚过」
```

**实测**：报告套件 **90 → 95 项**、17.3s → **17.2s**（`cleanup.js` 单跑 **0.3s**、不跑门禁探针）；
真仓库 `node scripts/cleanup.js` 多一行「回滚留证 data/loop_botched/：**不存在**（还没有轮次因门红回滚过）」；
`npm run check` ⇒ **exit 0**；`AGENTS.md` **54395/65200 字节**、`docs/roadmap.md` 本节前 659 行（上限 1500，追加后仍在限内）、
`test/test_loop_report.js` **655/800 行**（无基线文件，走新文件硬上限）。

**还剩什么**：① **并发互斥没有**：`systemd` 的 oneshot+timer 不会重入，但"定时器正要跑 + 人手动再跑一轮"
会**同时**读写台账（`saveLedger` 是 `.tmp` + 改名，写是原子的；但"读 → 改 → 写"没有互斥 ⇒ 后写的会把先写的那轮挤掉）。
这是**设计决定**（加锁就要处理"锁残留把无人值守永久卡住"），**要用户拍板**再说；
② 记基线那条残留（等一句"可以"）；③ 假红门仍未复现；④ 生产服务上的"数据面真被修"仍未做。

## 二百五十五、台账视图的时钟：`at` 存 UTC，旧输出把 `Z` 切掉当本地印（N49）（2026-09-27）

**怎么发现的**：写 §二百五十四 时照例跑 `npm run loop:status` 对数，发现表里最新一轮写的是
`2026-09-27 15:34:10` —— 而**同一时刻**本地是 `Mon Sep 28 2026 01:33`（UTC+8）。查台账：

```
ledger.at      = 2026-09-27T15:34:10.623Z     ← UTC ISO（对）
--status 印的  = 2026-09-27 15:34:10          ← 把 Z 切掉了 ⇒ 看着就是本地时间（差 8 小时）
```

`scripts/loop.js:199` 的 `String(r.at).slice(0, 19).replace("T", " ")` 就是元凶。而 `src/shared/tz.js`
的抬头**正是为这一类 bug 写的**：「各个生成器原先用 `new Date().toISOString().slice(0,19)` 写 `gen` 字段
—— 那是 **UTC 时间，却不带 Z 后缀** …… 同一条时间戳两个模块理解相差 8 小时（实测：被判成"480 分钟前"）」。
⇒ 同一个 bug 类，在台账视图里又长了一次。"上一轮什么时候跑的"是无人值守第一眼要看的数，
而 `docs/deploy.md` 的 timer 写的是**本地** 15:40：拿被误读的 15:34 去比对，会得出"定时器没跑"的错误结论。

**改了什么**（`scripts/loop.js` 的 `showStatus`，3 行）：用本仓**唯一**的时区实现 `tz.isoLocal()` 渲染成
「本地时间 + 显式偏移」并在标题说明是哪个钟：

```
（下表的时间是**本地时间**、带 UTC 偏移；台账里存的是 UTC 的 ISO。现在：2026-09-28 01:34:01 +08:00）
  第  28 轮  2026-09-27 23:34:10+08:00  deferred   issues=7  动作=0  验证=无需
```

坏值/缺字段退化成 `—`（**不许印 `NaN`**，也不许因一行坏崩掉整个视图）。
⚠ `--json` 与证据包里的时间**故意不动**：给机器读的那一面保持 ISO/Z 原样（本来就无歧义）。

**判据**：`test/test_loop_report.js` §N49 四条，**与时区无关**（跑测试的机器在哪个时区都成立）：

```
✓ 每行都带显式 UTC 偏移，且不再是 `2026-09-27 00:00:00 ` 这种"没有钟"的写法
✓ Date.parse(打印值) === Date.parse(台账的 at)  ← 同一个瞬间：既没把 UTC 数字当本地，也没凭空加 8 小时
  （实测 打印 2026-09-27 08:00:00+08:00 ⇒ 1790467200000 vs 1790467200000）
✓ 标题说明是哪个钟（本地时间 + 台账存的是 UTC）
✓ 负向：`at` 是坏值 / 缺字段 ⇒ 不出现 NaN（退化成 `—` / 原样），两行都照印
```

**实测**：报告套件 **95 → 99 项**（`--status` 便宜，耗时基本不变）；真台账 `loop:status` 第 28 轮
从 `15:34:10` 变成 `23:34:10+08:00`；`npm run check` ⇒ **exit 0**。

**还剩什么**：① **并发互斥**（同上节，要你拍板）；② 记基线那条残留（等一句"可以"）；
③ 假红门仍未复现；④ 生产服务上的"数据面真被修"仍未做。

## 二百五十六、台账到 200 轮上限之后，轮号会**撞号**（N50）（2026-09-27）

**怎么发现的**：上一轮为了查"并发写台账"那条，去读 `loop_core.record()`，顺手看清了轮号是怎么来的：
`runLoop` 与 `runRound` 都用 **`led.rounds.length + 1`**。台账**没到顶**时它等于"最大轮号 + 1"，一到顶就错 ——
`saveLedger` 的 `slice(-LEDGER_CAP)` 开始裁掉最早的轮次 ⇒ `length` **恒等于 200**，而最大轮号还在涨。
用 200 轮夹具（n=1..200）+ 连跑 3 轮**实测**：

```
修复前：台账 200 轮 | 最大轮号 201 | 末尾 5 个 [199,200,201,201,201] | 重复轮号 ["201×3"]
修复后：台账 200 轮 | 最大轮号 203 | 末尾 5 个 [199,200,201,202,203] | 重复轮号 []
```

⇒ 到顶那天起，**每一轮都叫 201**：`--status` 印一串同号行（分不清哪条是哪一轮）、
`cleanup.js` 的孤儿判定（按轮号比）跟着糊、台账作为审计链**丢掉身份**。这是"到顶那天才发作"的潜伏缺陷，
而 200 轮上限是**设计里本来就会到达**的（`LEDGER_CAP`，方案 §七的 claim 之一）。

**改了什么**：新增 `loop_ledger.nextRound(rounds)` = **已有最大轮号 + 1**（本模块同时管 `LEDGER_CAP` 与裁剪，
放这里才叫唯一实现），两个调用点各改一行（`loop_core` **顶在长度棘轮上限 450/450 ⇒ 一行都不许加**，
所以两处都做成"同一行内替换"）。⚠ 顺手防住一个**自己引入的新风险**：`Math.max(m, r.n)` 遇到坏 `n`
（`normalizeRound` 只修 `issues`/`executed`，`n:"x"` 能活到这儿）会返回 **NaN** ⇒ 轮号写成 `"NaN"`，
比旧的 `length + 1` **还糟** ⇒ 非有限数一律忽略，并写进断言。

**判据**：`test/test_loop_report.js` §N50 三条：

```
✓ 纯函数：nextRound([])=1、带缺口 [{n:1},{n:7}] ⇒ 8；且**这个夹具上 `length+1`(201) 与 `nextRound`(202) 必须不同**（不空转守卫）
✓ 坏 `n` 免疫：nextRound([{n:'x'},{n:3},null,{}]) = 4（不是 NaN）
✓ 端到端（200 轮夹具上**进程内**真跑两轮，probe:false ⇒ 两轮合计 ~0.5s）：轮号 202/203、台账仍是 200 轮、零重复
```

**实测**：报告套件 **99 → 102 项**（15.6s，进程内跑比 spawn 便宜）；`npm run check` ⇒ **exit 0**；
`loop_core` **450/450 行（未变）**、`loop_ledger` 91 行（新文件上限 800）。

**还剩什么**：① **并发互斥 / 覆盖检测**（"读 → 改 → 写"没有互斥 ⇒ 两个实例同时跑时后写的会把先写的挤掉；
我倾向做成"检测到台账在本轮开工后被改过 ⇒ 不覆盖 + 记录另存 + 退出码非 0"，但**加锁是设计决定**，先问你）；
② 到顶后**裁剪本身**仍是静默的（没有"已裁掉最早 N 轮"的痕迹；与 N50 同一条链路，可作为下一轮候选）；
③ 记基线那条残留（等一句"可以"）；④ 假红门仍未复现；⑤ 生产服务上的"数据面真被修"仍未做。
