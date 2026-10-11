# Loop Engineering 红线（AI 运维每轮必读）

> 本文件从 `docs/LoopEngineering方案.md` 拆出，只含 AI 运维每轮必读的红线 / 验证阶梯 / 不做什么清单。
> 完整方案（观测面 / 诊断规则 / 动作白名单 / 台账与收敛 / 测试与门禁等）仍在那份文件里。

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
