# Graph Engineering 必要性评估 —— 看板运维 Agent（Loop Engineering 环路）

> **问题**：要不要把看板运维 Agent（`scripts/loop.js` 的环路）改造成 Graph Engineering？
> **结论（2026-11-16，当前台账 23 轮）**：**现在没有必要**。它的瓶颈不是控制流拓扑，而是
> **三类结构性供给缺口** —— 没有执行器（31/38 次动作停在 `pending`）· 没有可用动作（6/19 条规则按设计零动作）·
> 没有观测凭据（`health.warn` 出现在 20/23 轮）；外加一个本轮当场修掉的文档数字漂移（`gate.red` 14/23 轮）。
> 现有实现**语义上已经是一张图**：8 个 `phase`、19 条诊断规则、7 个动作、4 档验证阶梯；
> 缺的只是 `derive()` 那张转移表**没有画出来**（本文附录 A 补上）。
>
> **口径**：本文的 “Graph Engineering” = 用**显式图运行时**承载 agent 控制流（节点/边/状态/检查点/并行/中断），
> **不是**把产业链数据建成知识图谱（那是产品数据模型，不属于运维 agent 的重构，另评）。
> 台账窗口 = `2026-10-11T07:35:29Z` → `2026-11-16T11:05:24Z`（23 轮）。
> 所有数字都带判据命令；台账每天增长，读的时候按命令重跑。

---

## 一、先把“改造成 Graph Engineering”定义成可判的东西

| 图能力 | 在本仓意味着什么 | 现状（实测） | 判据 |
|---|---|---|---|
| **A 显式拓扑** | 节点/边可枚举、可画出来 | **部分**：8 个 phase、19 条规则、7 个动作都在表里；`loop_phase.js` 有 **23** 行 `if (`，`derive()` 的转移按附录 A 归并成 **10** 条 | `grep -cE 'if \(' src/core/loop_phase.js` = **23** |
| **B 检查点/断点续跑** | 一轮跑到一半失败，可从断点继续 | **无，且有意**：一轮是原子的（过门→提交 / 红了→回滚）；跨轮状态在台账、证据包、`loop_botched/*.patch` | `src/core/loop_phase.js` 的 `derive()` / `src/core/loop_git.js` 的 `revert()` |
| **C 条件路由** | 按状态选下一步 | **有**：规则→动作→phase→退出码，全由表驱动 | `src/core/loop_diag_rules.js`（19 条）/ `loop_act.js`（7 个）/ `loop_phase.js`（8 态） |
| **D 并行扇出/汇聚** | 同一轮多条分支并发 | **无，且有意**：动作串行 + 收盘链串行锁；R6 不许反复打上游、R7 每轮一个提交 | 红线表 R6/R7（`docs/LoopEngineering红线.md`） |
| **E 人机中断** | 暂停、等人、恢复 | **有**：4 个默认关闭的开关（`--allow-baseline-update` / `--allow-push` / `--allow-restart` / `--agent-cmd`） | `node scripts/loop.js --help` |

**这张表就是判断标准**：A/B/D 三项里，B 和 D 是**设计上不要**，不是做不到；A 只差一张表；C/E 已经具备。
所以“改造成图运行时”真正能新增的只有 A 的**表达形式**，而不是任何一项当前缺失的能力。

---

## 二、实测：瓶颈不在拓扑，在供给

### 2.1 23 轮的结局与动作（`data/loop_log.json`）

| 维度 | 实测 | 判据 |
|---|---|---|
| 轮次结局 | `blocked` **12** · `deferred` **5** · `failed` **4** · `noop` **2** | `npm run loop:status` |
| 真正执行成功的动作 | **5** 次（全部是 `data.chain-step`） | 台账 `executed[].status === "ok"` |
| 停在 `pending` 的动作 | **31** 次（全部是 `agent.dossier`，占 38 次动作执行的 **81.6%**） | 同上 |
| `deferred` 的动作 | 2 次（`ops.restart-service`，等 `--allow-restart`） | 同上 |
| 每轮计划条数 | 0 条 2 轮 · 1 条 8 轮 · 2 条 9 轮 · 3 条 4 轮（均值 **1.65**，最大 **3**） | 台账 `plan[]` |
| 有验证工作的轮次 | **4/23**（`data` 3 + `code` 1；其余 19 轮 `need=none`） | 台账 `verify.level` |
| 单轮墙钟中位数 | **3,970 ms** | 台账 `ms` |
| `converged` | **2/23** | 台账 `converged` |

**关键读数**：计划里**从来没有出现过“动作 B 依赖动作 A 的产物”**。多动作轮次（第 5–15 轮）全是
`agent.dossier` 的同类项（`[gate:constraints]` / `[snapshot]` / `[repeat-force:health.warn]`）；
第 16 轮是 `data.chain-step[picks]` + 两个 `agent.dossier`；第 23 轮是 `agent.dossier` + 两个 `data.chain-step`
（`chainfill` / `poolguard`，互不依赖）。**图要解决的是“边”，而这里没有边。**

### 2.2 失败判据逐条点名（23 轮里的 4 个 `failed` 轮次）

| 未过判据 | 次数 | 是不是“顺序/拓扑”问题 |
|---|---|---|
| `issue 消失：health.warn` | 3 | **不是**：上游降级/凭据缺失，换任何顺序都不会消失 |
| `产物前进：picks` | 2 | **不是**：该步自报 `skipped`（守卫命中），是“这一步该不该跑”的问题 |
| `L3 npm run check` | 1 | **不是**：代码动作过一次门，单动作无顺序 |

**23 轮里没有一条失败可归因于“前置步骤没跑就跑了后置步骤”**。这类故障的形态应该是
“`chainfill` 产物没生成就去跑 `picks`”或“回滚前没留证”，台账里 0 条；对应的负向用例恰好都在
`test/test_loop_round.js`（A1/A2/A3/A5/A7/A11/A13/A14）与 `test_loop_safety.js`（§9–§12）里。

### 2.3 问题为什么反复出现（供给缺口，不是路由缺口）

| 缺口 | 实测 | 为什么图运行时解决不了 |
|---|---|---|
| **B1 没有执行器** | `agent.dossier` **31/38 pending**；本机 `data/loop_agent_cmd.txt` 不存在 | 图只能把“交给外部 agent”画成一个节点；**谁来执行**是配置与人拍板（`node tools/loop_agent_run.js --enable`，默认关：花 token + `danger-full-access`） |
| **B2 没有可用动作** | 19 条规则里 **6 条** `actions: () => []`；`flow.archive-missing` 出现在 **21/23** 轮 | 缺整天存档**不可追溯重建**（快照只能当天抓），加动作会撞 R6 与 G4/G6.3；图不能凭空造出一个合法动作 |
| **B3 起点门禁红** | `gate.red` 出现在 **14/23** 轮；本轮根因是 `AGENTS.md` 写 16485/330 而实测 16507/333 | 图不负责对齐文档；这条已在**本轮**修掉（见 §四） |
| **B4 没有观测凭据** | `health.warn` **20/23** 轮；`health.unobserved` 1/23（探活已能说“门户在 8008 上，只是没凭据”） | 图不持有凭据；修法是 `--health-session=auto` 或环境变量，仍是人的决定 |

---

## 三、成本面：改图运行时要重开哪一摊

| 维度 | 实测 | 判据 |
|---|---|---|
| 代码面 | **24** 个 `src/core/loop_*.js` + `scripts/loop.js`（共 25 个文件），**5,884** 行 | `wc -l src/core/loop_*.js scripts/loop.js` |
| 守卫面 | **15** 套件、**954** 处 `chk(` | `ls test/test_loop*.js`；`grep -rhoE 'chk\(' test/test_loop*.js` 再 `wc -l` |
| 审计历史 | 18 条确证缺陷（4 条高危），**每条都有负向用例** | `docs/LoopEngineering红线.md` §二 |
| 对外契约 | 8 个 `phase`、退出码 **0/1/4**（cron 只读这个数） | `src/core/loop_phase.js` 的 `exitCodeOf()` |
| 运行期依赖 | `package.json` 的 `dependencies` 只有 `ashareapi`；**没有工作流/图运行时** | `node -e "console.log(require('./package.json').dependencies)"` |

把编排层换成图运行时的代价不是“多一个库”，而是：**R1–R12 每一条都要在新运行时上重新证明**，
18 条缺陷的负向用例要重新找位置，退出码语义要重新对齐，且新增依赖会破坏“单进程、零重依赖”的部署面。
换来的能力（B 检查点 / D 并行 / E 中断）在当前设计里**要么不需要、要么被红线禁止**。

> 如果“图”的卖点是**可审计/可恢复**：先看现有台账的耐久性。当前数据根最早一轮是 `2026-10-11`，
> 而 `docs/运维Agent优化方案.md` 基线引用的 63 轮（截至 `2026-10-03`）**不在当前台账**，
> `backups/` 里也没有副本（`find backups -maxdepth 3 -name '*loop*'` = 0；`data/*` 在 `.gitignore`）。
> 这是**留证**问题，不是拓扑问题 —— 真要补，先给 `data/loop_log.json` 做轮转备份，比引入图运行时便宜两个量级。

---

## 四、本轮做了什么（可核）

1. **修掉 `gate.red` 的唯一可动作根因**：`AGENTS.md` 的工作树数字对齐 `node scripts/ws_size.js` 的实测
   **16,485 → 16,507 文件 / 330 → 333 MB**（不是改门禁基线；`constraints` 的 `ws-size` claim 本来就是
   拿来盯这处漂移的）。
2. **判据（改前 → 改后）**：
   - `node scripts/lint.js`：**exit 1（1 处违例）→ exit 0（6 条规则全绿）**；
   - `node scripts/loop.js --once --dry`：**blocker 1 → 0**（该轮 `gate.red` 消失；`git.dirty` 是我这次编辑造成的，
     提交后回 0）；
   - `npm run check`：**exit 0**（完整门禁；本机约 16 分钟，`test_loop_cli.js` 126s 与
     `test_data_state_counts` 的三态重跑是大头）。
3. **没有改任何 `loop_*.js`**，没有加依赖，没有开任何闸。`docs/结构体检报告.md` 由 `npm run check`
   重写（`docs/` 125 → 126 个文件），随本轮一起提交。

---

## 五、预注册的触发条件（什么时候再评估）

> 与「提升信号效果」同一纪律：**先写通过线，再看读数**。窗口 = 最近 **20 轮**；同时命中 **≥2 条**才立项。

| 编号 | 触发条件 | 当前实测 | 现状 |
|---|---|---|---|
| **T1** | 单轮计划 **≥4 条**，且其中存在“B 依赖 A 产物”的边 | 最大 3 条；依赖边 0 | 不满足 |
| **T2** | `failed` 轮次中 **≥30%** 可归因于顺序/拓扑 | **0/4**（0/23 轮） | 不满足 |
| **T3** | 出现“需要轮内断点续跑”的轮次（如门禁跑到一半被墙钟打断且不能回滚） | 0（`--budget` 到点即停，下轮重来） | 不满足 |
| **T4** | 出现“必须同轮并行”的动作（且不违反 R6/R7） | 0；当前串行是红线 | 不满足 |
| **T5** | 需要比 4 个开关更细的人机中断（如“批准后继续同一轮”） | 0 | 不满足 |

**即使 T1+T2 同时成立，第一步也只做表达层**：把 `derive()` 的转移表（附录 A）固化成文档/表，
加一条“每条边至少一个测试”的守卫 —— **不引入图运行时、不加依赖**。只有当“同一轮内需要多步、
带检查点、可恢复”的真实轮次连续出现（T3），才值得讨论运行时。

---

## 附录 A：现有状态机（源 `src/core/loop_phase.js` 的 `derive()`，2026-11-16）

初始值：`phase="failed"`、`stop=false`、`needsHuman = 白名单外动作>0`。
**默认是 `failed`**，任何没被下面分支覆盖的路径都不会“默认成功”。

| # | 进入条件（按判定顺序） | 终态 | `stop` |
|---|---|---|---|
| 1 | `okActs=[]` 且（有失败动作 或 有白名单外动作） | `failed` | true |
| 2 | `okActs=[]` 且无失败/无白名单外，且 `blocker>0` | `blocked` | true |
| 3 | `okActs=[]` 且以上都不成立 | `deferred` | true |
| 4 | `okActs>0` 且 git **中途**读不到 | `unsafe`（不提交、不回滚） | true |
| 5 | `okActs>0` 且 `need=none`（无文件改动） | `nochange` | true |
| 6 | `okActs>0` 且 `need=code` 且代码侧门禁未过 | `failed`（**先留证再回滚**） | true |
| 7 | `okActs>0` 且 `need≠code` 且数据侧复验未过 | `failed`（不回滚） | true |
| 8 | `okActs>0` 且 `need=code` 且改动含门禁基线、未开 `--allow-baseline-update` | `failed`（不提交、不回滚、`needsHuman`） | true |
| 9 | `okActs>0` 且其余（`need=code`） | `committed` | false |
| 10 | `okActs>0` 且其余（`need≠code`） | `verified` | true |

补充边（不改 `phase`，但改退出码/人看面）：`need=code` 且只有数据侧未过 ⇒ 记 `dataUnverified`、**不回滚**；
其中含硬判据失败 ⇒ 退出码非 0（R3b/R10b）。退出码合成：`failed/台账没写成/unsafe/硬数据` → **1**；
否则 `blocked` → **4**；否则 **0**（`exitCodeOf()`，0 不等于“数据没问题”）。

**测试覆盖的现状**：`test/test_loop*.js` 里逐字命中各 phase 名的次数（含数组/文案，**不是转移覆盖率**）
= `failed` 41 · `blocked` 22 · `deferred` 31 · `nochange` 5 · `unsafe` 8 · `noop` 40 · `verified` 12 · `committed` 11。
这是“有人在断言这个状态”的下界；转移覆盖率目前没有机器判据，这也正是
“表达层”唯一值得补的东西（见 §五）。

---

## 六、还剩什么（不在本轮范围）

1. **B1**：`--agent-cmd` 默认关。开它是人的决定（token + `danger-full-access`），本轮**不动**。
2. **B2**：7 个交易日整天缺存档（`20260928/29/30`、`20261008/09/14/16`），**不可追溯重建**；只能留证。
3. **B4**：健康面要凭据。给 `DSH_HEALTH_USER/PASS` 或 `--health-session=auto` 才能看见真实读数。
4. **数据侧**：第 23 轮曾诊断 `chain.product-stale` / `chain.step-lag` 各 2 步（`chainfill` / `poolguard`，落后约 3.8 天）；
   `21:01Z` 的链跑已覆盖这两步，当前 `--dry` 不再诊断 `chain.*`。若再次出现，根因是快照降级
   （东财限流、腾讯兜底）⇒ 链的触发条件未满足，**不是环路能修的**。
