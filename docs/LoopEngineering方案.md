# Loop Engineering 方案 —— 让看板自己观测、自己修、自己验、自己记账

> 状态：已落地（`src/core/loop_*.js` + `scripts/loop.js` + `test/test_loop.js`）。
> 本文是这套东西的**契约**：它凭什么敢自动改、改到什么程度、怎么回滚、什么绝不许碰。
> 与 `docs/工程化改造方案.md` / `docs/工程结构评估与优化方案.md` 同一风格：先讲"为什么"，再讲"判据"。

## 一、为什么需要它（缺的是"闭环"，不是"更多脚本"）

本仓已经有两台很强的机器，但它们**各管一段、彼此不说话**：

| 已有 | 它做什么 | 它不管什么 |
|---|---|---|
| `src/server/close_chain.js`（13 步收盘链） | 按依赖顺序**跑**生成器，逐步报 ok/skipped/error | 跑完就结束了。某步 `error` 只在日志里躺一行；某步被**守卫静默跳过**（产物陈旧）根本没人回来看 |
| `npm run check`（15 道门） | **拦**住不合格的代码 | 只在"有人记得跑"时拦。红灯红了之后"谁去修、修完怎么认证、这次修动为什么成立"没有载体 |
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
因此下面的红线是**这套设计成立的前提**，不是建议：

| # | 红线 | 实现处 | 判据 |
|---|---|---|---|
| R1 | **绝不 `git push`**、绝不改远端、绝不 force | `loop_git.js` 只暴露 `status/commit/revert` | 全模块不含 `push`/`remote`/`--force` |
| R2 | **起点必须干净**：工作区有未提交改动 ⇒ 禁用代码动作（数据动作仍可做） | `loop_observe`/`loop_core` 的 `gitDirty` 判定 | `git status --porcelain` 非空即 `codeActionsDisabled` |
| R3 | **红了必回滚**：代码动作后 `verify` 未过 ⇒ `git checkout -- .` + 可选清理**本轮新增**的未跟踪文件 | `loop_core.revertRound` | 回滚后 `git status` 回到本轮起点 |
| R4 | **绝不自动改门禁基线**（`constraints --update` / `lint:baseline` / `assert-counts --update`）——除非显式 `--allow-baseline-update` | `loop_act.js` 的 `risk:"baseline"` 动作 | 默认计划里这些动作只出"人工命令"，不执行 |
| R5 | **绝不动 `data/` 之外的数据、绝不动 `backups/`**：清理未跟踪文件时 `-e data -e dist -e backups -e archive` | `loop_git.revert` | `git clean` 参数逐条断言在 `test_loop.js` 里 |
| R6 | **上游不许被打**：数据动作只对**最近 `--recent-days`（默认 7）天**的缺口出手 | `loop_diag` 的 `flow.missing-recent` 规则 | 更老的缺口只出"人工命令"，不自动抓 |
| R7 | **每轮一个提交、可逐个 `revert`**：提交信息带轮次与证据，并在 stdout 打印回滚命令 | `loop_core.commitRound` | 提交信息前缀 `loop(round-N):` |
| R8 | **不确定的事不自动做**：需要"发明代码"的改进（选股质量迭代）走 `--agent-cmd` 钩子，产出**证据包**交给外部 agent，循环只负责把它验回来 | `loop_act` 的 `agent.dossier` | 未配置 agent 时该动作记 `pending`，不改任何文件 |

## 三、观测面（OBSERVE）—— **不重复实现任何已有判定**

这是本设计最要紧的一条纪律：`/api/health` 的数据健康判定**已经有唯一实现**
（`src/core/snapshot_health.js` + `server.js` 的 `/api/health`）。循环**消费**它，不抄第二份。

| 观测项 | 来源（单一真相源） | 为什么 |
|---|---|---|
| 数据健康等级与逐条结论 | **HTTP `GET /api/health`**（推荐同轮带上 `--health-url`） | 服务在跑时，循环看到的和用户看到的**是同一份结论**；服务没跑时该项记 `未观测`，不猜 |
| 链产物新鲜度/缺失 | `close_chain.js` 的 **`STEPS` 表**（`products` 字段） | 产物的唯一权威清单就是那张表；另抄一份必然漂移 |
| 最近一次链结果 | `data/loop_log.json` 上一轮台账（链结果由 `data.chain-step` 动作回填） | 没有中间态：台账就是链结果的落地处 |
| 历史存档资金流缺口 | `data/history/YYYYMMDD.json` 的 `mainFlow` / `mainFlowCarriedFrom` / `flowSources` | 这是"连续资金流归零"的根因面，`/api/health` **只覆盖到"存档覆盖行数"**层 |
| 门禁现状 | `node scripts/lint.js --quiet`（快，含结构门/约束门） | 便宜探针；完整 `npm run check` 放在 VERIFY，一轮只跑一次 |
| 工作区/HEAD | `git status --porcelain` / `rev-parse` | R2 的判据 |

## 四、诊断规则（DIAGNOSE）

规则是**表驱动**（`loop_diag.js` 的 `RULES`），每条含 `focus / level / when / evidence / actions`。
四类 focus 与用户勾选的四项一一对应：`data`（数据新鲜度自愈）、`picks`（选股质量迭代）、
`gate`（代码与门禁健康）、`robust`（生产链路健壮性）。

| id | focus | level | 触发 | 映射动作 |
|---|---|---|---|---|
| `flow.missing-recent` | data | blocker | 最近 `recentDays` 天内有存档日 `mainFlow` 为空 | `data.flow-gap` |
| `flow.missing-old` | data | warn | 更早的存档日有空缺 | `agent.dossier`（附人工命令） |
| `flow.carried` | data | warn | 最新存档日 >50% 行是搬移口径（`mainFlowCarriedFrom`） | `agent.dossier` |
| `flow.coverage` | data | warn | 存档行数 < 历史最大行数 × 0.95 | `data.flow-gap`? 否 —— `agent.dossier` |
| `chain.product-missing` | data | blocker | `STEPS` 里某步的产物一个都不存在 | `data.chain-step:<key>` |
| `chain.product-stale` | data | warn/blocker | 产物 mtime ≥ 3 天（warn）/ ≥ 7 天（blocker） | `data.chain-step:<key>` |
| `chain.step-lag` | robust | warn | 某步产物落后"最新产物" > 1.5 天 ⇒ 链内有步骤掉队 | `data.chain-step:<key>` |
| `health.error` | data | blocker | `/api/health` 等级 error | 由 health 明细映射（`sectors` 陈旧→`data.chain-step:sectors`），映射不到就 `agent.dossier` |
| `health.warn` | data | warn | 等级 warn（含 `boardsStale` / 腾讯降级源 / 两融复核不一致） | 同上 |
| `gate.red` | gate | blocker | `scripts/lint.js` 退出码非 0 | 按违例文本映射 fixer，映射不到就 `agent.dossier` |
| `gate.shell-cache` | gate | warn | 违例里出现"壳缓存" | `fixer.shell-cache-bump` |
| `gate.roadmap-bloat` | gate | warn | 违例里出现"roadmap 体量" | `fixer.roadmap-archive` |
| `gate.baseline-drift` | gate | warn | 违例里出现"未入基线/断言站点/文件长度" | `fixer.baseline-record`（**risk=baseline，默认不自动执行**） |
| `picks.dossier` | picks | info | 每轮固定产出 | `agent.dossier` |
| `loop.repeat` | robust | warn | 同一 issue 连续 ≥3 轮未消 ⇒ 自动修复无效，升级 | `agent.dossier` |

**`loop.repeat` 是这套东西的"自省"**：没有它，循环会永远重复同一件无效的事，并且每轮都"成功"。

## 五、动作白名单（ACT）

动作分三类，**唯一实现**在 `loop_act.js` 的 `ACTIONS` 表：

### 5.1 数据动作（`kind:"data"`，默认自动执行）

| id | 实际命令 | 为什么安全 |
|---|---|---|
| `data.flow-gap` | `node src/server/history_backfill.js --flow-gap --days=<D>` | 只补 `mainFlow/xlFlow/mainPct` 三列、幂等、自带新浪限流退避（`--pace/--conc`）；且 R6 限定只对最近 N 天出手 |
| `data.chain-step` | `node --expose-gc --max-old-space-size=4096 src/server/close_chain.js --only=<key>` | 复用收盘链的**顺序与守卫**（未到收盘/当天已生成会自动 skipped）；不新增第二条执行路径 |

### 5.2 代码动作（`kind:"code"`，必须过 VERIFY 才提交）

| id | 做什么 | 风险档 |
|---|---|---|
| `fixer.shell-cache-bump` | `public/sw.js` 的 `SHELL` 内容变了但 `CACHE` 没升 ⇒ 升一版，再 `constraints --update` | 安全（这正是 `constraints` 要求的动作；`--update` 自己拒绝任何"改松"） |
| `fixer.roadmap-archive` | `node scripts/archive_roadmap.js --keep=15 --apply`（幂等，节内逐字节照搬） | 安全 |
| `fixer.baseline-record` | `constraints --update` / `lint --update-baseline` / `assert-counts --update` | **risk=baseline ⇒ 默认只出人工命令**（R4） |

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
| L1 数据复验 | **重跑观测器**，要求触发该动作的 issue **消失**（不是"命令退出码 0"） | 有数据动作后 |
| L2 语法 | `node --check <每个改动文件>` | 有代码动作后 |
| L3 门禁全体 | **`npm run check`**（15 道门）全绿 | 有代码动作后（这是唯一被认可的"代码级通过"） |
| L4 深验 | `node test/test_picks.js --fast` | 只有改动落在 `src/core/picks_*` 时（`--deep` 开） |

**为什么不认"命令退出码 0"当数据验证**：`history_backfill --flow-gap` 在没有缺口时也会退出 0。
判据必须是**问题消失**，否则循环会"每轮都成功、什么都没修"。

## 七、台账与收敛（RECORD）

- 台账：`data/loop_log.json`（**在数据根、被 `.gitignore` 覆盖**，属运行期状态，不入版本，
  与 `picks_log.json` / `walkforward.json` 同一处置）。保留最近 200 轮。
- 每轮记录：`{n, at, phase, focus, issues:[id], acts:[{id, kind, ok, ms}], verify:{...}, git:{head, committed, sha, reverted}, ms}`。
- 证据包：`data/loop_briefs/round-<N>.md`（同样在数据根）。
- **收敛判据**（停止 `--rounds=N` 循环）：本轮**没有任何动作被执行**且**没有新 issue** ⇒ `converged:true`。
  即"无事可做"才是收敛，而不是"跑满 N 轮"。

## 八、怎么跑

```bash
# ① 看它现在诊断出什么、打算做什么（不写任何文件）—— 永远先跑这个
node scripts/loop.js --once --dry

# ② 只看数据面（不碰代码），一轮
node scripts/loop.js --once --focus=data --health-url=http://127.0.0.1:8008/api/health

# ③ 全自主一轮：诊断 → 动作 → npm run check → 绿了提交
node scripts/loop.js --once --auto-commit --health-url=http://127.0.0.1:8008/api/health

# ④ 连做 5 轮，每轮之间等 30 分钟（无人值守）
node scripts/loop.js --rounds=5 --every=30 --auto-commit --budget=40

# ⑤ 接上外部 agent 做"发明性"改进（选股迭代那一类）
node scripts/loop.js --once --auto-commit --agent-cmd="dsh exec -p {brief}"

# ⑥ 看台账 / 看动作清单
node scripts/loop.js --status
node scripts/loop.js --list-actions
```

**每轮结束后 stdout 会打印这轮回滚命令**（`git revert <sha>` 或 `git checkout -- .`），照抄即可。

## 九、测试与门禁（本方案自己不例外）

- `test/test_loop.js`：诊断规则**逐条**用**真夹具**验（含负向：喂坏 JSON 必须报错而不是静默 0 缺口）、
  动作白名单的红线（不含 `push`、`risk:baseline` 默认不执行）、
  git 事务的 `git clean` 参数逐条断言、收敛判据、台账保留上限。
- 已登记：`npm run check`（含 `test/test_loop.js`）→ `deploy/ci.sh` → `constraints` 基线。
- 本文件里的"实测数字"（9 天缺口分布等）来自 `data/history/` 实测，可随时用
  `node scripts/loop.js --once --dry --json` 复核。

## 十、不做什么（明确的"不建议做"清单）

1. **不自己发明因子/阈值**：那属方法论证伪，慢且需要人的方法论判断。循环只负责把证据与验证外壳准备好。
2. **不自动 `git push`、不自动发布部署包**：发布是人的决定。
3. **不把 `/api/health` 的判定抄一份**：抄了必然漂移，且会让"循环看到的"与"用户看到的"分叉。
4. **不把循环挂在 `server.js` 里**：循环会改代码并提交，它必须是**开发机/检出目录**里的工具，
   而不是生产进程的一部分（生产进程 OOM 会连带把提交中的循环杀掉）。
5. **不自动改 `package.json` 的 `check` 命令集合**：那是 R4 的一部分。
