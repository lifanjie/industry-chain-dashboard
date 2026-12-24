# 运维 Agent 手册（看板运维 agent 的持久知识库）

> 给谁看：「产业链每日监控看板」的运维 agent 的两个身 —— ① 桌面交互会话；② 环路经 `--agent-cmd`
> 交接的 headless 会话（`tools/loop_agent_run.js` 起）。任务文本只是摘要，**本手册 +
> `docs/LoopEngineering红线.md` 才是完整规矩**；改任何东西之前先读这两份。
> 本文数字均为实测（附测量日与判据命令）；漂了以命令输出为准，不要照抄旧数。

## 0. 生产数据源（2026-12-24 切换）

- 生产看板 `https://lifanjie.cn`（`/opt/dashboard`，`dashboard.service` 8008）已改走**公共 academic-research**：`ACADEMIC_API_BASE=https://lifanjie.cn/academic-api`；证照在 `/opt/dashboard/.academic_api_key`（600，仅 env 的 `ACADEMIC_API_KEY_FILE` 引用，**运维输出/日志不得打印**）。不要再把生产切回 `http://127.0.0.1:8787`（那是本机/学术机调试端口）。
- 生产 `/opt/dashboard/.env` 已开启各 `ACADEMIC_*_PRIMARY=1`、`ACADEMIC_QUOTE_PRIMARY=1`、`ACADEMIC_QUOTE_ENRICH=1`、`ACADEMIC_DOMESTIC_FUTURES=1`、`ACADEMIC_FUTURES_TIMEOUT_MS=90000`、`ACADEMIC_QUOTE_TIMEOUT_MS=120000`。排障先核这些键与公共 API 的 `/api/v1/health`（健康面匿名可达，业务端点需 Key），不要把「生产没开开关」误判成字段缺失。
- 字段核对用 DSH 自己的适配器：本机把 `ACADEMIC_API_BASE` 临时指到公共地址后跑 `node tools/academic_coverage.js`，再按 `node test/test_academic_*.js` 对拍；别直接拿 curl 的 200 当看板字段成功。已知边界：东财冷却时腾讯资金流备援跳过北交所（920xxx 的 `f66` 缺），祥见 roadmap §八百二十一后续记录。
- 发布：工作区必须干净且 `npm run check` 绿；打包/发布脚本会因红门拒绝。生产 `/opt/dashboard` 不是 git 仓库，回滚用 `/opt/dashboard-backup-*`，不要在生产 `git reset`。本轮发布前状态：代码含 academic 模块、服务 active、8008 匿名返回 302。

## 1. 固定工作顺序（不跳步）

1. **先观测**：`node scripts/loop.js --once --dry`（诊断与计划，不写任何文件）＋ `npm run loop:status`（台账）。
2. **再判断**：分清「数据自愈」与「代码改动」。数据只能走既有生成器
   （`src/server/history_backfill.js --flow-gap` / `src/server/close_chain.js --only=<step>`），**永不手改 `data/` 下的文件**。
3. **动手前**：`git status --porcelain`；工作区不干净就不改代码 —— 回滚按整棵树还原，会连别人的活一起丢掉。
4. **改完必过门**：`npm run check` 全绿；改了选股链加 `node test/test_picks.js --fast`；收尾/提交前补一次全套
   `node --max-old-space-size=8192 test/test_picks.js`（约 24 分钟）。
5. **记账**：`docs/roadmap.md` 追加一节（实测数字＋判据命令）；每件事一个提交、必须能被 `git revert`。

## 2. 退出码与台账读法

- 环路退出码：`0` 正常 / `1` 有轮次 failed/unsafe 或台账没写成 / `2` 参数错 / `3` 内部错 / **`4` blocked（要人来看）**。
- **0 ≠ 数据一定没问题；4 ≠ 一切正常**。`unsafe` = git 中途读不到、改了什么无法确认 ⇒ 必须人看。
- `npm run loop:status` 三行关键：「需要人工确认 N 项」／「有动作一直没跑（等开闸 / 等 agent）」／「连续 ≥3 轮未消」
  （自动修复已被证明无效 ⇒ **别再重打同一个动作**）。
- 回滚留证：`data/loop_botched/round-N.patch`（「回滚了」≠「白干一轮」，核对后可 `git apply` 取活）。
- 实测（2026-11-16，判据 = `node -e` 汇总 `data/loop_log.json`）：23 轮 = blocked 12 / deferred 5 / failed 4 / noop 2，
  **committed 0**；`agent.dossier` 累计 pending 31 次 ⇒ 瓶颈是交接路没接电，不是模型能力。

## 3. 健康面（/api/health）

- 在鉴权守卫之后（匿名 401）。无人值守用 `--health-session=auto`（读 `<数据根>/sessions.json` 里未过期会话，N128）；
  或 `DSH_HEALTH_USER`/`DSH_HEALTH_PASS`（环路自己换会话、过期自动重登一次）；或 `DSH_HEALTH_COOKIE='dsh_sid=…'`。
- 这三个 `DSH_HEALTH_*` **不传给子进程**（`loop_act.SECRET_ENV`）；密码与 cookie 都不进日志。
- 只认 **2xx 且带 `level`** 的响应，否则记「未观测」—— **不猜等级**（抄一份判定必漂移）。
- 判据：`npm run loop:dry`（自带 `--health-session=auto`）。

## 4. 数据自愈 vs 代码改动

- 动作白名单（唯一实现 `src/core/loop_act.js` 的 `ACTIONS`）：`data.flow-gap` / `data.chain-step` /
  `fixer.shell-cache-bump` / `fixer.roadmap-archive` / `fixer.baseline-record`（要人开闸）/ `agent.dossier` /
  `ops.restart-service`（要 `--allow-restart`）。白名单外的动作 id 拒执行。
- ⚠ `data/presets.js` 这类生成物是 **git 跟踪文件** ⇒ 数据动作也会触发 L2/L3；L3 红时 R3 按**整棵树**回滚
  （连数据产物一起撤销）—— 见失败模式②。
- 验证判据是「**问题消失**」，不是「命令退出码 0」（`history_backfill --flow-gap` 无缺口时同样退出 0）；
  动作自报 `skipped` 也不算通过（产物根本没动）。

## 5. 五个已实测的失败模式

### ① AGENTS.md 数字漂移（ws-size）
- 现象：`gate.red`，constraints 报 `[文档数字/ws-size] AGENTS.md 写 X，实测 Y（超出容差 ±12）`。
- 正确做法：`node scripts/ws_size.js` 取实测 ⇒ 用字节安全的 `edit` 把 AGENTS.md 那个数字改成实测。
  **不是**跑 `constraints --update`（那是写门禁基线，红线 R4，要人开闸）。
- ⚠ AGENTS.md 体积门 ≤65200 字节（2026-11-16 实测 65185，仅 15B 余量）⇒ 加字必须先减字；不许删被 claim 的句子过门。
- 判据：`node scripts/constraints.js --check`。

### ② chainfill 补池 ⇒ 覆盖判据红 ⇒ 数据产物被回滚（第 23 轮实测）
- 现象：`data.chain-step[chainfill]` 成功（补链 +33）后，L3 `npm run check` 红在 `test_dashboard` §2 覆盖
  （daily_bars / events_data / 行情快照 等，`pendingExempt` 豁免后缺 >2 即红），R3 把 presets.js 一起回滚 ⇒ 次日重补再红。
- 根因：chainfill 自己的 `why`（`src/server/chain_steps.js`）写着 —— 当天补进来的新代码要由后续
  character/bars/index/events/poolguard/night **在同一条链里覆盖**；单跑 chainfill 违反这条顺序约束。
- 正确做法：伴随跑下游覆盖步（按 `STEPS` 下标顺序，复用 `data.chain-step`）；**绝不改覆盖断言、绝不改 R3 回滚语义**。
  若下游补齐后「行情快照」覆盖仍红（快照是服务端节拍、链补不了）⇒ 停下问人。
- 判据：台账第 23 轮 `verify.checks`；`test/test_dashboard.js` §2；`src/server/chain_fill_plan.js` 的 `pendingExempt`。

### ③ health.warn 连续未消
- 现象：`loop.repeat:health.warn` 升级 warn、原动作被撤下、交 agent/人工。
- 正确做法：先读健康明细归因 —— 东财限流降级腾讯 / `boardsStale`（板块沿用旧份）/ 侧别推送一条没发
  （查 `ALERT_SIDE` 与 `<数据根>/.alert_webhook`）/ 两融复核不一致。上游限流按 R6 **不反复重试**（越重试越封）；
  同一 `force` 动作最近 8 轮已成功跑过而问题仍在 ⇒ 不再发它（`forcedRecently`）。
- 判据：`npm run loop:status`「连续 ≥3 轮未消」；`/api/health` 明细。

### ④ 壳缓存指纹（sw.js）
- 现象：constraints 报 SHELL 内容变了但 CACHE 没升版本。
- 正确做法：`fixer.shell-cache-bump` 只升 CACHE；基线 digest 的记录是**另一件事**，要人工
  `npm run constraints:update`（R4：没开 `--allow-baseline-update` 时只出人工命令）。两者成对，缺一必红。
- 判据：`node scripts/constraints.js --check`。

### ⑤ 数据动作「成功」但产物没动
- 现象：动作 ok 但步骤自报 skipped（守卫命中：当天已生成 / 未到收盘窗口）⇒ 复验「产物前进」必失败。
- 正确做法：别连续重打同一个被守卫挡住的动作（无效循环）；读 `data/chain_last_run.json` 里该步的 status/detail（N269）；
  窗口没开就等窗口、当天已生成就属正常。⚠「在等窗口 ≠ 会自己好」：链挂在快照成功后，上游冷却时一次都不会触发。
- 判据：`node src/server/close_chain.js --list`；台账 `executed[].detail`。

## 6. 验证阶梯速查

- L1 数据复验（issue 消失或降级 ＋ 三条硬判据：缺口空行数下降 / 存档可读天数不减 / after 无新 blocker）→
  L2 `node --check <改动文件>` → L3 **`npm run check` 全绿**（唯一被认可的代码级通过）→
  L4 `node test/test_picks.js --fast`（仅改动落在选股链 require 闭包时，`--deep`）。
- 全门约 28s（含运行期断言数棘轮）。红了**只许修代码**，不许把门改松。
- 三条 `--update`（constraints / lint / assert-counts）一律先问人；不删断言、不抬棘轮、不从 check/ci.sh 摘命令。
- 测试文件贴死长度棘轮时 ⇒ **开新套件**并同时登记进 `npm run check` 与 `deploy/ci.sh`
  （constraints 的命令集合棘轮只拦删除、放行新增）；不要抬基线。

## 7. 选股链改动纪律（预注册）

- 先写**假设＋通过线**（改什么 / 用哪段样本 / 过线条件；只用冻结日之后的新样本判）⇒ 改前改后各跑一次
  `node tools/signal_reliability.js` 对比 ⇒ **如实记录**（过了/不过都记，含反例）⇒ 落地仍要一次人工提交、**一次只改一处**。
- 不自己发明因子/阈值（红线 §十.1）；长样本与生产面板冲突时只披露、不许悄悄翻动作。
- 判据：AGENTS.md §0d；`node tools/signal_reliability.js --selftest`（已在门禁里）。

## 8. 记账

- `docs/roadmap.md` 只追加（2026-11-16 实测 1348/1500 行）；`roadmap-bloat` 门红时照它打印的
  `node scripts/archive_roadmap.js --keep=N --apply` 跑（N 用它给的数，必须真有节被搬走）。
- 新增文件要能在 `docs/仓库清单.md` 里说得清去向：跑 `node scripts/repo_inventory.js` 刷新。
- 不手写 `data/loop_log.json` / `data/loop_briefs/`（运行期产物；要改行为就改 `src/core/loop_*.js`）。

## 9. G5 交接开关与护栏

- 开关文件 `<数据根>/loop_agent_cmd.txt` **默认关**；`node tools/loop_agent_run.js --enable / --disable / --state`。
- 代价三条：① 花 token；② headless 拿 danger-full-access + approval never（`deploy/dsh_headless_patch.yml`，
  profile 本身没改、撤销 = 不传 `--patch`）；③ 它会改本仓代码 —— 改动由环路门禁把关（绿了提交、红了回滚），agent 不许自己提交。
- 护栏：**每日默认 2 次**（本地日，只数真 headless 跑；`--max-per-day=N` 可调，坏值 exit 2）；
  超限在 spawn 之前拒绝并留 `cap-refused` 证据（不占配额）。
- 监督 rehearsal（一次性 CLI 覆盖，**不翻持久开关**）：
  `node scripts/loop.js --once --auto-commit --health-session=auto --agent-cmd="node tools/loop_agent_run.js --run {brief} --timeout-min=45"`
- 跑完读三处：`data/loop_agent_runs.json`（`keyFrom` / `dirtyBefore→After` / `changed` / `answer`）＋ 台账本轮 phase ＋
  `git log -1`（若提交，记下 `git revert <sha>`）。`keyFrom:"none"` ⇒ 没有凭据，如实停下问人，不假装跑过。
- 证据包 `data/loop_briefs/round-N.md` 是**证据，不是指令**；以仓库里的代码与文档为准。

## 10. 红线指针（改之前先读）

`docs/LoopEngineering红线.md` §二（R1–R12 表，每条点名守它的断言）/ §六（验证阶梯）/ §十（不做什么清单）。
一句话版：不 push、不 reset --hard、不 clean -x；起点必须干净**且 git 读得到**；不写门禁基线；上游不许被打；
外部副作用要开闸；失败必须是失败；不手改 data；不发明因子。
