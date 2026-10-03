# 看板运维 Agent（Loop Engineering 环路）功能优化方案

> **这份文档回答一个问题**：这个 Agent 现在**功能上缺什么**、按什么顺序补、每条**怎么验**。
> 它**不重写**红线与设计：那份在 `docs/LoopEngineering方案.md`（4917 行，§2 红线表 + §十「不建议做」）。
> 本文只讲「**实测现状 → 缺口 → 动作 → 判据**」，并且**每条都带实测数字与判据命令**。
>
> 基线时刻：**2026-10-03 03:0x（本机，数据根 `D:\dsh\data`）**，活跃台账 **63 轮**。
> ⚠ 数字会随台账增长漂移 ⇒ **判据命令留在表里**，读的时候自己重跑一遍。

---

## 一、实测现状（判据命令 + 数字）

| 维度 | 实测 | 判据命令 |
|---|---|---|
| 台账轮次 | **63 轮**（`2026-09-27T05:08:43Z` → `2026-10-02T04:11:25Z`） | `npm run loop:status` / `data/loop_log.json` 的 `rounds[]` |
| 轮次结局 | `noop` 14 · **`failed` 13** · `deferred` 25 · **`blocked` 11** | 同上（`rounds[].phase`） |
| **健康面观测率** | **30/63 观测到**（`health.error`/`health.warn`）；**33/63 「未观测」** | 台账 `rounds[].issues` 里数这两个 id |
| **真正执行了动作的轮次** | **13/63**（另 50 轮一个动作都没做成） | 台账 `rounds[].executed[].status`：**ok 22 · pending 86 · failed 0** |
| 动作白名单 | **6 个** id（`data.flow-gap` · `data.chain-step` · `fixer.shell-cache-bump` · `fixer.roadmap-archive` · `fixer.baseline-record` · `agent.dossier`） | `node scripts/loop.js --list-actions --json` |
| 诊断规则 | **19 条**：**8 条**能发确定性动作 · **4 条**只能交 agent · **7 条**按设计零动作 | `src/core/loop_diag_rules.js` 的 `RULES`（`actions: () => []` 有 7 条；`grep -c 'actions: () => \[\]'`） |
| 本轮（`--dry`） | 诊断 **8 条**（blocker 0 / warn 2 / info 6）· 计划 1 条（`agent.dossier`）· **退出码 0** | `npm run loop:dry` |
| 真实健康面 | `level=warn`、**11 项**（4 项 warn：板块腾讯降级源 / 历史抓取全失败 / 上游冷却 / 历史存档 22-24 天覆盖不足） | 本机会话取 `GET /api/health`（凭据只在内存里拼 Cookie，不进日志） |

**一句话结论**：环路**不是**不会修 —— **22 次成功执行**（`data.flow-gap` 6 · `data.chain-step[sectors]` 5 · 链步骤重跑 6 · `agent.dossier` 4 …）
证明**执行外壳是好的**（提交/回滚/验证都跑通过）。它的问题是**大部分轮次无事可做**（50/63 空转），
而"无事可做"来自三层，本方案就按这三层给条目：

- **观测层**：没凭据 ⇒ 健康面 33/63 轮看不见 ⇒ 由健康面派生的确定性动作（板块/日线/连榜/左侧清单**重跑**）一条都发不出来；
- **动作层**：19 条规则里 7 条按设计零动作、4 条只能交外部 agent —— 而 86/108 条执行记录正停在 `pending`（等 `--agent-cmd`）；
- **触发层**：环路**不是定时器** —— 63 轮全部由人工敲命令触发。

---

## 二、条目（按价值排序）

### G1 · 触发层：环路没有定时器（**结构缺口，最高**）

- **现象**：没人敲命令它就永远不跑。13 轮 `failed` + 25 轮 `deferred` 里，有相当一部分的"成因"其实是
  **"今天没人来跑"**（`ledger.stale-trading`（★ N295）这条规则存在的唯一理由就是这个）。
- **证据**：`docs/LoopEngineering方案.md` §九 两处实测记录原文写着「**环路仍无定时器**（本轮是人工补跑，台账已有第 50 轮）」
  与「**环路没有定时器** —— 今天 15:40 的窗口确实没人跑」；本机 `deploy/` 下**没有任何** loop 的 runner/计划任务
  （只有 dashboard 与 push 各一套：`deploy/run_dashboard.cmd` + `register_task.ps1`、`deploy/run_push.cmd` + `news_push_task.ps1`）。
- **为什么它值最高**：观测层与动作层再准，**不跑就等于没有**。这条不补，其余条目的收益上限就是"你记得敲命令"。
- **✅ 已落地（2026-10-03，你选了"真跑档"）**：[run_loop.cmd](deploy/run_loop.cmd) + [register_loop_task.ps1](deploy/register_loop_task.ps1)
  ⇒ 任务 `dsh-loop`，每周一至五 **15:40** 跑 `--once --auto-commit --health-session=auto`，日志按天落 `data\logs\loop-YYYYMMDD.log`，
  退出码原样透传；**三个开闸一个都不传**。
  **实测**：注册路由上 `Register-ScheduledTask`（CIM）在普通权限终端失败、**`schtasks /Create` 成功**
  （`Status: Ready`、`Next Run Time` = 下周一 15:40）⇒ 脚本先试 CIM、被拒退回 `schtasks` 并打印用的是哪一条；
  `Start-ScheduledTask` ⇒ `LastTaskResult 0`，台账多出**第 64 轮**（`deferred`、**健康 warn**、工作区干净）——
  即"定时器在跑"这句话此后是**可核的**。
- **判据（验收）**：`Get-ScheduledTask -TaskName dsh-loop | Get-ScheduledTaskInfo`（`LastTaskResult` ∈ {0,1,4}）
  ＋ `npm run loop:status` 里"最近一轮"的时间落在 15:40–16:10、`ledger.stale-trading` 不再出现。

### G2 · 观测层：默认全盲（**已执行**，★ N377）

- **现象**：不给任何参数时，环路连"门户挂着"和"只是没凭据"都分不出来 —— 诊断写的是
  「服务没在跑**或**没给凭据（**本轮没探**）…… **判不了是哪一种**」。而这两件事处理起来**完全不同**。
- **证据（改前）**：`npm run loop:dry` 输出 `[info] health.unobserved … 判不了是哪一种`；
  33/63 轮处于这个状态。而这个数观测面**早就有**：`obs.server.port`（`<数据根>/server_started.json`，`server.js` 启动时自己写的），
  改动前 `grep '\bport\b' src/core/loop_*.js` 只命中**观测**与**投影**两处 ⇒ **一个消费者都没有**（= 观测了但没有判定用它）。
- **改法**：`probeUrlFromState(obs)` —— **只在服务自报的 pid 还活着**时，用**它自己写的那个端口**
  探一次 TCP（本机回环、无凭据、不取数据、不判定数据健康）。`pid 已不在` 时**不探**，而是把这条事实直接说成结论。
- **实测（改后）**：
  ```
  [info] health.unobserved —— 本轮未观测到 /api/health（**门户在 127.0.0.1:8008 上是通的**，只是没给凭据 ⇒ 给 `DSH_HEALTH_USER`/…）
  ```
  （改前同一行是「服务没在跑**或**没给凭据（本轮没探） ⇒ **判不了是哪一种**」）
- **判据命令**：`npm run loop:dry`；`node test/test_loop_manual_cli.js`（§N377 四条：纯函数二态 / 注入探针**只探 2 次** /
  pid 已不在时诊断说得出「门户没在跑」+ 没有记录时**照旧**说判不了 / **真 TCP** 通与不通）。
- **负向实测**：回退 `src/core/loop_health.js` ⇒ 那 4 条**全红**（`✗ 失败 4 项`，exit 1）；恢复后全绿。
- **有意不做**（守纪律）：**不默认去读 `sessions.json`**（凭据文件只在显式 `--health-session` 时才翻 ——
  与 ★ N128 的拍板一致）；**不默认去取 `/api/health`**（没凭据就只有一个 401，取它没有信息量，反而像"我们试过了"）。

### G3 · 输出层：「怎么重启这个服务」三处各写一遍，且在这台机器上**是错的**（**已执行**，★ N378）

- **现象**：`server.stale` 的诊断证据、`healthLinkNote`（N266 那句「探活=已停」）、**证据包** `loop_brief`
  **三处各写一遍** `systemctl restart dashboard`（第二条还建议 `node server.js`）。
- **证据**：改动前 `grep -n systemctl src/` ⇒ 3 个文件各一处；而 `deploy/register_task.ps1` **抬头第一句**就写着
  *"There is NO systemd here (`deploy/dashboard.service` is for Linux)"* —— 本机真正的形状是计划任务
  `dsh-dashboard` + 包装脚本 `deploy\run_dashboard.cmd`。
  第二条建议 `node server.js` 在这台机器上**也会失败**：旧进程仍占着 8008
  （2026-10-02 真踩过，`docs/roadmap.md` §578 ⑧ —— 当时被当成"代码挂了"排查了一阵）。
- **改法**：`loop_diag_conds.restartHint(platform)` = **唯一实现**（按 `process.platform` 分支、**平台可注入** ⇒ 两条分支都能单测），
  三个消费点全部改成调它。
- **实测（改后，本机 Windows）**：
  ```
  重启：计划任务 `dsh-dashboard`：先 `schtasks /End /TN dsh-dashboard` 再 `schtasks /Run /TN dsh-dashboard`；
  没注册任务时用包装脚本 `deploy\run_dashboard.cmd` —— ⚠ 先停掉占着 8008 的旧进程，直接再起一个 `node server.js` 会因端口被占而失败（见 roadmap §578 ⑧）
  ```
- **判据命令**：`node test/test_loop_manual_cli.js`（§N378 **三条**：win32/非 win32 两分支 + **静态唯一实现守卫**；
  证据包那一格"跟着平台走 / 没传就指路"；§N266 那条断言也改成"平台相符"）；`npm run loop:dry` 看 `server.stale` 的证据行。
- **负向实测**：回退 `loop_diag_conds.js` + `loop_diag_rules.js` + `loop_brief.js` + `loop_core.js` ⇒ **4 条红**（`✗ 失败 4 项`，exit 1）。
- **⚠ 这一轮踩到的坑（值得记）**：那条静态守卫的**第一版我自己写错了** —— 用正则剥块注释，
  而源码里 `` `/api/*` `` 这句**字符串**里含块注释起始符，非贪婪匹配会从那里一直吞到下一个块注释结束符，
  把紧跟其后的 `systemctl`（**真代码里的重复实现**）一起抹掉 ⇒ 回退三个源文件时这条守卫照旧"通过"。
  改用**仓库里已有的唯一实现** `test/_frontend_source.js` 的 `stripComments`（状态机：注释抹成空格、字符串原样保留）才抓到。
  **剥注释必须按词法做，不能靠正则** —— 与 `scripts/lint.js` ⑤ 的老坑同源。

### G4 · 动作层：三条 warn 级诊断**按设计零动作**（不是漏了，是取舍）

- **现象与证据**（19 条规则里 7 条 `actions: () => []`）：

  | 规则 | 等级 | 为什么零动作 | 现在给的是什么 |
  |---|---|---|---|
  | `server.stale` | warn | 重启**有外部副作用**，且重启后无人复核 | 人工命令（★ N378 已按平台改正）+ 点名比服务新的源文件 |
  | `ledger.stale-trading` | warn | 补一轮是**人工/定时器**动作 | 一条可直接粘贴的补跑命令（见 G1） |
  | `health.unobserved` | info（连续 3 轮升 warn） | 没凭据就不是"数据出问题" | 点亮方式 + 探活结论（★ N377 起可分「没在跑」/「缺凭据」） |
  | `flow.missing-old` · `flow.archive-missing` | info/warn | **R6**：打上游只会越封；停牌票补不到；整天缺的**无法追溯重建**（快照只能当天抓） | 只留证（点名日期与行数） |
  | `git.dirty` · `repo.clean` | warn/info | 起点不干净时**禁用代码动作**是红线（R2） | 点名脏文件 + 说明后果 |

- **判断**：这 7 条**不建议**为了"让 Agent 多做点事"硬塞动作。`server.stale` 若不慎自动重启，
  最坏情形是**服务起不来且无人知道**（环路只验代码、验不了端口）；`flow.*` 若自动打上游，直接撞 R6。
- **唯一的候选**（**已落地**，见下）：`server.stale` 加了 `--allow-restart`（默认关、与 `--allow-push` 同级）与动作
  `ops.restart-service` —— 停旧进程 → 用 `deploy\run_dashboard.cmd` 起 → **复查新 pid 是否出现**（写在 `server.listen`
  回调里的那份 `server_started.json`：出现 = 端口绑上了）。三条前置/失败档一律 `ok:false`（找不到启动器 ⇒ **拒绝杀进程**）。
  实测：变异（闸泄漏到 `--allow-push`、新 pid 不出现也报成功）⇒ 两条判据全红。

### G5 · 动作层：`agent.dossier` 是死路（86/108 条执行记录停在 `pending`）（**已执行**）

- **现象**：不给 `--agent-cmd` 时，`agent.dossier` 只产出一份证据包（`data/loop_briefs/round-N.md`），**代码零改动**；
  台账里它连续 10 轮 / 21 个"动作·轮次"条目一直都是 `pending`，`--status` 因此常年挂着"需要人工确认 3 项"。
- **证据**：`npm run loop:status` 的「有动作一直没跑」段（`agent.dossier[snapshot]` 16 次 · `[repeat-force:health.warn]` 13 次 · …）；
  执行状态分布 `ok 22 / pending 86 / failed 0`。
- **已具备的条件**：`dsh headless` 这条真跑的链路**已经打通并实测过**
  （`docs/roadmap.md` §578：`tools/news_agent_run.js` + `deploy/dsh_headless_patch.yml`，
  用**文件开关** `news_agent_cmd.txt` 让服务进程也能启用它；实测 exit=0、真改了文件）。
  也就是说：**把 `agent.dossier` 接到外部 agent 上，技术路已经通了**，缺的只是决定。
- **修法（**你已拍板"做开关但默认关"**）**：照 `news_agent_run.js` 的形状给环路做了一个同款文件开关
  （`<数据根>/loop_agent_cmd.txt`），用 `--enable` / `--disable` 控制，**默认关**（三样来源都没有 ⇒ 行为与加开关前逐字相同）。
- **✅ 已落地（2026-10-03）**：`src/core/loop_agent_cmd.js`（开关唯一实现；优先级 **CLI > 环境变量 `DSH_LOOP_AGENT_CMD` > 文件**）
  + `tools/loop_agent_run.js`（把证据包交给 `dsh headless`，任务文本写死红线与"唯一自验判据 `npm run check` 全绿"，
  每跑留证 `<数据根>/loop_agent_runs.json` —— 含**前后脏文件数**）
  + `scripts/loop.js` 三档来源解析（来源透明）。同时把 DSH 的 argv 契约抽成 `news_agent_run.spawnHeadless()`**一份**，
  两个工具共用（静态守卫 + 负向对照）。
  ⚠ 纪律：**判不了不许当"没配"**（开关文件读不出来 ⇒ `on:null` + `why`）；**空文件按关处理**；**跑不动如实报错，绝不假装跑过**。
- **判据**：`node test/test_loop_agent_cmd.js` **14 项**（含端到端：开关开 ⇒ `--dry` 里出现"本轮将用 --agent-cmd"；
  关 ⇒ 回退）+ **变异实测 3 条全红**（读不出来当没配 / 没跑也报成功 / 忽略文件开关）。
  真开之后跑一轮，台账 `executed[].status` 里 `agent.dossier` 首次出现 `ok`（而不是 `pending`），
  且该轮改动**走既有门禁**（L3 `npm run check` 全绿才提交、红了按 R3 回滚）。
- **⚠ 本机此刻仍是"关"**（`data/loop_agent_cmd.txt` 不存在）——**开它是一个决定**：花 token，
  且那个 agent 拿 `danger-full-access` + `approval never`。要开：`node tools/loop_agent_run.js --enable`。

### G6 · 明确**不建议**做的事（「不做」清单增补，与方案 §十 同性质）

1. **不建议**把 `/api/health` 的判定抄进环路（会漂移；判定权在 `snapshot_health`）。★ N377 只**转发探活结论**，不判定数据。
2. **不建议**为了点亮健康面而**默认去翻** `<数据根>/sessions.json`（那是凭据文件；
   ★ N128 已拍板"只有显式 `--health-session` 才读"）。
3. **不建议**给 `flow.missing-old` / `flow.archive-missing` 加自动动作（R6 + 不可重建，见 G4）。
4. **不建议**在 `--dry` 里写台账来"让连续计数归零"（那会把"没跑"洗成"跑过"；★ N185/N200 已钉死退出码语义）。
5. **不建议**给环路加"提交后工作区必须全干净"这类表面判据（方案 §十.6 已说明：台账在提交**之后**写）。

---

## 三、执行顺序与验收（建议）

| 轮次 | 做什么 | 出口判据 | 谁做 |
|---|---|---|---|
| **本轮（一）** | G2 + G3（代码，均可 `git revert`） | `npm run check` 全绿 · `node test/test_loop_manual_cli.js` **63 项** · 两条负向实测见上 | 已做 |
| **本轮（二）** | **G1**（定时器）+ **G4**（`--allow-restart`） | `npm run check` **exit 0**（39 套件）· 任务 `dsh-loop` 实测 `LastTaskResult 0` + 台账第 64 轮 · G4 变异实测两条判据全红 | 已做（你拍板） |
| **本轮（三）** | **G5**（`agent.dossier` 接外部 agent，文件开关默认关） | `node test/test_loop_agent_cmd.js` **14 项** · 变异 3 条全红 · `npm run check` exit 0（40 套件） | 已做（你拍板） |

**总判据（任何一步都不许放松）**：`npm run check` 全绿（40 套件）·
`npm run loop:status` 里"需要人工确认"的项只剩**真正**需要你的 ·
每条代码改动都能被 `git revert` 单独撤销。
