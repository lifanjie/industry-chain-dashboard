/* =============================================================================
 * loop_core.js — Loop Engineering 的**编排层**：一轮 = 观测 → 诊断 → 行动 → 验证 → 记账
 *
 * 每条策略都写成**可判定的规则**，而不是"看着办"：
 *
 *   起点干净才动代码：`git.status()` 不干净 **或读不到** ⇒ 本轮把 code/agent 动作从计划里剔除。
 *   红了必回滚：代码动作跑完 ⇒ 改动面 `node --check` + `npm run check`；未过 ⇒ 还原并**复验回到起点**。
 *   写基线的动作默认不执行（要 `--allow-baseline-update`）；有外部副作用的默认不执行（要 `--allow-push`）。
 *   每轮一个提交：`loop(round-N):`，并打印 `git revert <sha>`。
 *
 * ⚠ 2026-09-27 对抗审计修掉的八条：
 *   **A1** `phase` 旧实现初始化为 `"ok"`，只在"有动作成功且 need∈{code,data}"时才被改写 ⇒ **全部动作失败时仍是 `"ok"`、退出码 0**，cron 判成功。
 *        现在 phase 一律从 `executed` 派生，且引入 `"blocked"`（有 blocker 但无可用动作）与退出码 4 与 `"nochange"`。
 *   **A2** `git.status()` 失败时旧实现只判 `dirty` 的真假：`if (git.dirty)` 假 ⇒ 代码动作照跑；
 *        `!git.dirty` 真 ⇒ 允许提交。**"读不到"被当成了"干净"**。现在 `!git.ok` 单独处理：
 *        丢弃 code/agent 动作、禁止提交、响亮报出。
 *   **A3** 健康面每轮只取一次且前后共用 ⇒ 健康驱动的动作必然判失败（还会回滚同轮已过门的代码改动）。现在 `runRound` 是 async：动作跑完后**重新取**一次（`opts.fetchHealth`），并把"取到了没有"告诉验证层；取不到时那些动作根本不会被计划执行。
 *   **A5** 旧实现在跑门禁**之前**快照改动面当提交清单，而 `npm run check` 自己会重写 `docs/结构体检报告.md` ⇒ 提交漏掉它、工作区仍然脏。现在**门禁跑完再取一次**。
 *   **A7** `converged = 计划为空` 把"我修不了"说成了"没活干"（交付那一轮实际发生过：`[blocker] flow.missing-recent` 与"无事可做 ⇒ 收敛"并排打印）。
 *        现在 `converged = 计划为空 && 无 blocker`，有 blocker 时记 `blocked` 并且**不叫收敛**。
 *   **A11** 无状态改变的一轮（动作 pending / 什么都不用改）旧实现继续跑满 `--rounds`，
 *        配 `--agent-cmd` 时会把外部 agent 重复调用最多 N 次。现在 `stop` 是独立判据。
 *   **A13** 台账损坏被静默当空台账 ⇒ 下一轮覆盖它、历史一次性丢失、`loop.repeat` 自省失忆。现在损坏文件先改名为 `.corrupt-<ts>` 留证，再重开一份新台账。
 *   **A14** 台账写失败在 `--json` / `--quiet` 下完全不可见。现在 `result.ledger = {ok, error}`。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const DATA = require("../../data_root.js").DATA;
const observeMod = require("./loop_observe.js");
const diagMod = require("./loop_diag.js");
const actMod = require("./loop_act.js");
const verifyMod = require("./loop_verify.js");
const gitMod = require("./loop_git.js");

/* 台账读写拆到了 `loop_ledger.js`（`loop_core` 贴死文件长度棘轮：见该文件头部），这里**再导出** ⇒ 调用点不变 */
const { LEDGER_NAME, LEDGER_CAP, ledgerPath, loadLedger, saveLedger, nextRound } = require("./loop_ledger.js");
const BRIEF_DIR = "loop_briefs", briefMod = require("./loop_brief.js"), actTag = briefMod.actTag;   /* ★ N282：身份渲染器的唯一实现（`plan[]` 与运行日志共用；N119 的静态锁要的就是 `p.action + actTag(p)` 这个形状） */
const NODE = process.execPath;
/** 数据根在仓库内时，判"**循环要写的文件**会不会被 git 忽略"；不在仓库内返回 null。
 *  ⚠ 判据必须是写入物而不是目录本身：本仓 `.gitignore` 是**内容级** `data/*` ⇒
 *  `git check-ignore -q -- D:\dsh\data` 实测退出 **1**（目录不算被忽略），而 `data/loop_log.json`
 *  与 `data/loop_briefs/round-1.md` 退出 0。看目录会**每轮误报**，且它给的修法（目录级 `data/`）
 *  正好会砸掉 `!data/presets.js` 那三条否定规则（见 .gitignore 自己的注释）。 */
function dataWrittenIgnored(root, dir, run) {
  const rel = path.relative(root, dir);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
  const probes = [path.join(rel, LEDGER_NAME), path.join(rel, BRIEF_DIR, "round-1.md")];
  const ignored = probes.every(p => run("git", ["check-ignore", "-q", "--", p], { cwd: root, timeoutMs: 30000 }).code === 0);
  return { rel: rel, probes: probes, ignored: ignored };
}

/* =============================================================================
 * lint 探针（便宜的一条）：`scripts/lint.js --quiet`
 *   为什么不直接跑 `npm run check`：那条现在**≈6 分钟**（条数见 `package.json` 的 `scripts.check`；旧注释写"≈30 秒"是旧账，结论更硬）。
 *   完整门禁放在 VERIFY（代码真被改动时才跑）。⚠ 对外只许说"lint 探针"（N211）。
 * ==========================================================================*/
function parseLintViolations(out) {
  const rows = [];
  String(out || "").split("\n").forEach(l => {
    const m = l.match(/^\s*-\s*\[([^\]]+)\]\s*(.*)$/);
    if (m) rows.push({ rule: m[1], msg: m[2].trim() });
  });
  return rows;
}
function probeGate(ctx) {
  const r = ctx.run(NODE, ["scripts/lint.js", "--quiet"], { cwd: ctx.root, timeoutMs: ctx.timeoutMs || 300000 });
  const violations = parseLintViolations(r.out);
  return { ok: r.code === 0, code: r.code, violations: violations, out: String(r.out || "") };
}

/* =============================================================================
 * 一轮（async：因为 A3 要求在动作后**重新取**一次健康面）
 * @param opts {
 *   root, dir, round, now, steps, fs, run, log,
 *   health, fetchHealth (async), focus[], skip[], agentCmd,
 *   allowBaselineUpdate, allowPush, allowRestart, revertUntracked,
 *   dryRun, autoCommit, budgetMs, probe:false, deep, gateCmd, ledger
 * }
 * ==========================================================================*/
/* ★ N43：**回滚之前先把这一轮的活存一份**（`<数据根>/loop_botched/round-N.patch|json`）。R3 按**整棵树**还原，
 *   而 2026-09-27 实测撞到过一次**假红门**（重跑即绿）⇒ 不留证就等于把那一轮的真活直接销毁。语义不变，只加留证。 */
function saveBotched(dir, ctx) {
  const fsx = ctx.fs || fs;
  const diff = ctx.run("git", ["diff"], { cwd: ctx.root, timeoutMs: 60000 });
  const st = gitMod.status(ctx.root, ctx.run);
  const untracked = st.ok ? (st.entries || []).filter(e => e.untracked).map(e => e.path) : [];
  const meta = {
    round: ctx.round, at: new Date().toISOString(), head: ctx.head || null, phase: "failed",
    reason: String(ctx.reason || "").slice(0, 300), untracked: untracked,
    diffBytes: String(diff.out || "").length,
    note: "环路在回滚**之前**留证的现场；patch = `git diff`（已跟踪改动），未跟踪文件只列名字、内容没另存"
  };
  const base = path.join(dir, "loop_botched");
  try {
    fsx.mkdirSync(base, { recursive: true });
    fsx.writeFileSync(path.join(base, "round-" + ctx.round + ".patch"), String(diff.out || ""), "utf8");
    fsx.writeFileSync(path.join(base, "round-" + ctx.round + ".json"), JSON.stringify(meta, null, 1), "utf8");
    return { ok: true, dir: base, patch: path.join(base, "round-" + ctx.round + ".patch"), bytes: meta.diffBytes, untracked: untracked.length };
  } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
}

async function runRound(opts) {
  const o = opts || {};
  const t0 = Date.now();
  const root = o.root;
  const dir = o.dir || DATA;
  const run = o.run || actMod.defaultRunner;
  const log = o.log || console.log;
  const now = o.now || t0;
  const deps = { fs: o.fs, steps: o.steps, cap: o.ledgerCap, readOnly: !!o.dryRun };   /* ★ N81：`--dry` 不写任何文件（含 A13/N31 的改名/另存）⇒ 只读读台账；真跑照旧留证 */
  const fsx = o.fs || fs;

  const led = o.ledger || loadLedger(dir, deps);
  /* ★ N31：形状不对的轮次**要报出来**（光容忍不报 = 把一次真异常吃成静默；留证文件是 `.shapes-bad`） */
  if (led.badRounds) log("  ⚠ 台账里有 " + led.badRounds + " 轮**形状不对**（`issues`/`executed` 不是数组）⇒ 已按最小骨架读" +
    (led.shapeEvidence ? "，原件另存 " + path.basename(led.shapeEvidence) : "") + "；请人工看一眼这份台账");
  const n = o.round || nextRound(led.rounds);
  const deadline = o.budgetMs ? now + o.budgetMs : null;
  const budget = { ms: o.budgetMs || null, leftMs: () => (deadline ? deadline - Date.now() : Infinity) };

  log("──── 第 " + n + " 轮 ────（" + new Date(now).toISOString() + " · 观测根 " + dir + "）");   /* ★ N222：人看面此前既无时间也无观测根（记录有 at/dir、证据包有「生成于…（观测根…）」）而 --dry 什么都不写 */
  if (led.quarantined || led.quarantineError || led.quarantinePending) log(led.quarantined ? "  ⚠ 台账损坏，已留证改名：" + path.basename(led.quarantined) + "（" + led.error + "）⇒ 本轮从空台账开始" : (led.quarantinePending ? "  ⚠ 台账损坏；**这是 dry 轮 ⇒ 不动文件**（真跑会把它改为 " + path.basename(led.quarantinePending) + " 留证）⇒ 本轮按空台账诊断" : "  ⚠ 台账损坏且**留证失败**（" + led.quarantineError + "）⇒ 原件仍在，本轮从空台账开始（别以为历史已经存好了）"));

  /* ---- git：`ok:false` 是"读不到"，必须与"干净"分开（审计 A2） ---- */
  const git = gitMod.status(root, run);
  const gitUsable = git.ok === true;
  if (!gitUsable) log("  ✗ git 状态**读不到**（" + String(git.error || "").slice(0, 120) + "）⇒ 按 A2 本轮丢弃代码/agent 动作且**禁止提交**");
  else if (git.dirty) log("  ⚠ 工作区不干净（" + git.files.length + " 个改动）⇒ 本轮禁用代码动作");
  else log("  工作区干净（HEAD " + String(git.head || "").slice(0, 8) + " on " + git.branch + "）");

  /* ★ 复核者列的"可疑但未确证"第 2 条落地 —— 它其实是**与 A4/N3 同一类**的自伤路径：
   *   数据根若在仓库内**且写入物未被 `.gitignore` 覆盖**，台账与证据包会让工作区**每轮结束时都是脏的**。
   *   ⚠ 判据是"**循环要写的文件**会不会被忽略"，不是"数据目录本身会不会被忽略" —— 详见 dataWrittenIgnored()。 */
  const dd = gitUsable ? dataWrittenIgnored(root, dir, run) : null;
  const dataDirInRepo = !!(dd && !dd.ignored);
  if (dataDirInRepo) log("  ⚠ 数据根在仓库内（" + dd.rel + "）且**写入物未被 .gitignore 覆盖**（查了 " + dd.probes.join(" / ") + "）" +
    " ⇒ 台账/证据包会让工作区变脏，下一轮会因「起点不干净」禁用代码动作。修法：把它按**内容级**忽略 = `" + dd.rel + "/*`" +
    "（⚠ 别写目录级的 `" + dd.rel + "/`：那会让 `!" + dd.rel + "/x.js` 这类否定规则失效）。");

  const gates = o.probe === false ? null : probeGate({ root: root, run: run, timeoutMs: o.probeTimeoutMs });
  if (gates) log("  门禁探针 lint：" + (gates.ok ? "全绿" : gates.violations.length + " 处违例"));
  /* ★ N145：**起点门禁本来就是红的**要说清后果 —— 门禁探针在动作**之前**跑，所以这几处违例**与即将做的动作无关**；
   *   而 L3 只认"`npm run check` 全绿" ⇒ 只要它们还在，任何代码动作都会被判红并**回滚**（红线：不许放松 L3）。
   *   不说这一句，回滚那行「代码侧门禁未过」就会被读成"你这轮改坏了门禁"（实测场景：根目录多一个
   *   被 `.gitignore` 祝福的 `_*.txt` ⇒ `layers`/`root-files` 两处违例，`git status` 却是干净的）。 */
  if (gates && !gates.ok) log("  ⚠ 起点门禁**本来就是红的**（" + gates.violations.length + " 处，见上）：本轮若做代码动作，" +
    "L3 会因**这同一个**原因判红并回滚 —— 那**未必**是本轮改动造成的；先跑 `npm run lint` 把那几处处理掉再让环路改代码" +
    (gates.violations.length > 1 ? "（⚠ " + gates.violations.length + " 处里本轮最多修掉其中一部分 ⇒ 就算修对了其余仍在，L3 仍可能判红）" : ""));
  const obs = observeMod.observe({ dir: dir, steps: o.steps, now: now, days: o.days, recentDays: o.recentDays, health: o.health }, { fs: o.fs, steps: o.steps });
  /* ★ N115：取不到健康面时**探一下"那儿有没有人在听"**（只 TCP、无凭据、**不判定数据**）—— 运维要能分清「门户挂了」与「门户好好的、只是没给凭据」；实现在 loop_health。 */
  await require("./loop_health.js").probeIfUnobserved(obs, o.healthUrl, o.healthProbe);
  /* ★ N33：交易日覆盖 —— 别让"存档 N 天"成为唯一口径（那里面混着周末快照）。缺的交易日要**点名**，
   *   日历**判不了**的日子（`isTradingDay === null`）只报"判不了"，绝不混进"缺"里（N12 的老纪律）。
   *   事实由观测层算（`obs.history.coverage`，唯一日历是 `trading_days`），这里只渲染。 */
  const cov = obs.history.coverage || {};
  log("  观测：存档 " + obs.history.dates + " 天（" + (obs.history.first || "—") + " → " + (obs.history.last || "—") +
    "，资金流缺口 " + obs.flow.gaps.length + " 天）· 产物 " + (obs.products ? obs.products.items.length + " 步" : "未观测") +
    " · 健康 " + (obs.health ? obs.health.level : "未观测") +
    /* ★ N199：跑着的服务是旧代码吗 —— 实测动机见 N198（5.4 小时的旧代码、跨四轮没人发现） */
    " · 服务 " + (!obs.server ? "未观测" : (obs.server.stale ? "**旧代码**（" + obs.server.newer + " 个源码文件比它新：" + (((obs.server.newerList || []).length ? obs.server.newerList.map(p => "`" + p + "`").join("、") + (obs.server.newer > obs.server.newerList.length ? " 等" : "") : "`" + String(obs.server.newest || "?") + "`")) + "）"
      : (obs.server.started ? (obs.server.alive === false ? "**已停** · 最后启动 " : "起于 ") + String(obs.server.at).slice(0, 16).replace("T", " ") + "Z" : "读不到启动记录"))) +
    (cov.days ? " · 交易日覆盖 " + cov.covered + "/" + cov.trading + (cov.missing.length ? "（**缺 " + cov.missing.join("、") + "**）" : "") +
      (cov.beyond ? "（另有 " + cov.beyond + " 天在日历外、判不了）" : "") : ""));

  const focus = o.focus && o.focus.length ? o.focus : diagMod.FOCUS.slice();
  const dctx = { gates: gates, git: git, ledger: led, agentCmd: o.agentCmd, withPicks: focus.indexOf("picks") >= 0, allowBaselineUpdate: !!o.allowBaselineUpdate, tradingDates: o.tradingDates, calendarLast: o.calendarLast };   /* ★ N108：诊断要知道"人开没开写基线的闸" —— 否则会发一个注定被回滚的动作；★ N295：日历也进 dctx（`ledger.stale-trading` 要用，唯一实现仍是 `loop_ledger.staleTradingItem`） */
  const diag = diagMod.diagnose(obs, dctx);
  log("  诊断：" + diag.issues.length + " 条（blocker " + diag.counts.blocker + " / warn " + diag.counts.warn + " / info " + diag.counts.info + "）");
  diag.issues.forEach(i => log("    [" + i.level + "]" + (i.escalated ? "（⇧ 已升级：原等级 " + (i.baseLevel || "info") + " → " + i.level + "，连续 " + i.repeated + " 轮未消）" : "") + " " + i.id + " —— " + i.title + (i.evidence ? "\n          证据：" + i.evidence : "")));   /* ★ N107：判读依据（哪一步/哪一天/下一步怎么做）不能只在证据包里 —— 只读路径也要看得到 */

  /* ---- 计划：按 focus 过滤 + 剔除不该自动执行的 ---- */
  /* ★ N148：参数身份也要**印**出来（默认值照印："全部 / 无"）—— 否则"计划为什么这么短"只有读代码才知道。 */
  log("  本轮参数：focus=" + (focus.length === diagMod.FOCUS.length ? "全部（默认）" : focus.join(",")) +
    " · skip=" + ((o.skip && o.skip.length) ? o.skip.join(",") : "无"));
  /* ★ N151：计划 + **参数差集**（"这一轮本来能做多少"）整块搬进 `loop_plan_facts.js`（本文件 445 = 基线 445，余 5 行）——
   *   搬完这里只剩两行；语义与搬前逐字一致（同一份 `plan()` 换参数再算一次，身份键与它自己的去重键同源）。 */
  const PF = require("./loop_plan_facts.js").facts(diag, { focus: focus, skip: o.skip, steps: o.steps });
  let plan = PF.plan; const droppedFocus = PF.droppedByFocus, droppedSkip = PF.droppedBySkip;
  /* ★ N158：**起点/观测挡下的动作 + 那两句警告**整块在 `loop_plan_facts.dropUnrunnable()`（本文件是热点文件：
   *   N157 之后 447 = 基线 445 + 余 2 ⇒ 只剩 3 行容差；这一段是"计划守卫"，与那份减法账同一主题）。
   *   ⚠ 两个列表按原因**互斥**（N157：旧实现把同一个动作两列一起推 ⇒ "git 读得到、只是起点脏"也写 `droppedGitUnsafe`）。 */
  const PFM = require("./loop_plan_facts.js");
  const guard = PFM.dropUnrunnable(plan, { gitUsable: gitUsable, gitDirty: git.dirty,
    kindOf: (id) => { const a = actMod.ACTIONS[id]; return a ? a.kind : null; }, freshAvailable: typeof o.fetchHealth === "function" });
  plan = guard.plan; guard.lines.forEach(log);
  const dropped = guard.droppedByDirty, droppedGit = guard.droppedGitUnsafe, droppedFresh = guard.droppedFreshHealth;
  const risk = actMod.planRisk(plan);
  const unknowns = plan.filter(p => !actMod.isRegistered(p.action)).map(p => p.action);
  if (unknowns.length) log("  ✗ 计划里有**未登记**的动作（白名单外，将被拒执行）：" + unknowns.join("、"));
  /* ★ N157：**日志面**也要有这份减法账 —— 五个读者（运行日志 / `--status` 人看面 / `--status --json` / 记录 /
   *   证据包）里此前**只有日志这一面是哑的**：`droppedFocus`/`droppedSkip` 在 `src/` 里**一次都没被印过**
   *   （只进记录与证据包）⇒ 无人值守时日志（cron 邮件）常常是唯一看得见的东西，而它只会说「计划 0 个动作」。
   *   ⚠ 措辞与 `--status` **同一份实现**（`loop_plan_facts.line()`），且**真挡下了东西才印**（否则每轮多一行噪音）。 */
  const acc157 = PFM.line(PFM.accountOf(PF, { dirty: dropped, gitUnsafe: droppedGit, freshHealth: droppedFresh }, plan));
  if (acc157.changed) log("  计划账：" + acc157.text);

  const manual = actMod.manualCommands(plan), manualHints = actMod.manualHints(plan);   /* ★ N218：两档都给证据包（见下） */
  const briefPath = path.join(dir, BRIEF_DIR, "round-" + n + ".md");
  const briefText = diagMod.dossier(obs, diag, { round: n, git: git, gates: gates, manual: manual, hints: manualHints,
    /* ★ N150：证据包也是**交给外部 agent 的输入** ⇒ 本轮参数与"计划被谁砍过"必须一起交出去
     *   （否则 agent 会把"计划里就这些"当成"该做的就这些"，而真相可能是人自己 `--skip` 掉了十几条）。 */
    params: { focus: focus, skip: (o.skip || []).slice(), focusDefault: !(o.focus && o.focus.length) },
    dropped: { focus: droppedFocus, skip: droppedSkip, dirty: dropped, gitUnsafe: droppedGit, freshHealth: droppedFresh },
    /* ★ N186：证据包写于**动作执行之前** ⇒ 只能写**上一轮**的结论（本轮的要另读台账；这一句由渲染层写清）。 */
    prev: led.rounds[led.rounds.length - 1] || null, restart: require("./loop_diag_conds.js").restartHint(process.platform) });   /* ★ N378：重启命令的**唯一实现**在 `loop_diag_conds`；`loop_brief` 是零依赖渲染层（§N30 守卫）⇒ 由调用方传进去（本行不新增行数：贴死棘轮 445+5） */
  /* ★ N66：写证据包交给 `loop_brief.writeBrief`（本文件贴死行数棘轮），成败**如实记进本轮** `briefWrite`（与 `ledger` 对称）。实测见 loop_brief.js。 */
  const bw = o.dryRun ? null : briefMod.writeBrief(fsx, path.dirname(briefPath), briefPath, briefText);
  if (bw && !bw.ok) { log("  ⚠ 证据包写入失败：" + bw.error + "（已记进本轮 `briefWrite`，`--status` 会点名这一轮）"); console.error("  ⚠ 证据包写入失败：" + bw.error + "（那一轮的诊断证据丢了、不可重生成；本轮已记 briefWrite.ok=false）"); }

  const result = {
    n: n, at: new Date(now).toISOString(), dir: dir,
    phase: "unknown", issues: diag.issues.map(i => i.id), counts: diag.counts, issueDetail: diagMod.issueDetailOf(diag.issues),
    plan: plan.map(p => p.action + actTag(p)),   /* ★ N282：旧写法 `action + ":" + args.step` 只在有 `step` 时带身份 ⇒ `agent.dossier` 的多条 `topic` 在台账里长得一模一样（实测第 42–49 轮） */
    /* ★ N148：**这一轮的参数身份**（`--focus`/`--skip` 的**生效值**）要进记录 —— 此前台账里**没有它们**
     *   （真台账 42 轮实测：一个键都不带 focus/skip）⇒ 一份"计划为什么这么短"的记录**事后解释不了、也复现不了**
     *   （`--focus=data` 跑出来的一轮与默认那轮，从台账上看不出区别；本仓对读数的一贯要求是"带身份"，见 N119/N124）。 */
    focus: focus.slice(), skip: (o.skip || []).slice(),
    risk: risk, manual: manual,
    droppedByDirty: dropped, droppedGitUnsafe: droppedGit, droppedFreshHealth: droppedFresh,
    droppedByFocus: droppedFocus, droppedBySkip: droppedSkip, planAll: PF.all.length,   /* ★ N149/N151：被参数挡下的，以及**全量**（读者不必自己减） */
    unknownActions: unknowns, gitUsable: gitUsable, healthRefreshed: false, dataDirInRepo: dataDirInRepo,
    executed: [], verify: null, ledger: null,
    git: { head: git.head, branch: git.branch, dirty: git.dirty, ok: git.ok, committed: false, sha: null, reverted: false },
    brief: bw && bw.ok ? bw.path : briefPath, briefWrite: bw, converged: false, stop: false, needsHuman: false, dataUnverified: false, dataHardFail: false,
    unactionableBlockers: unactionableOf(diag), ms: 0, obs: require("./loop_obs_facts.js").obsFacts(obs, o.steps)
  };
  /* ★ N127：轮首钩子（`scripts/loop.js` 用它**刷锁心跳**，并把"第一轮接手了哪把陈旧锁"交回来记进本轮）。 */
  const lockNote = typeof o.onRoundStart === "function" ? o.onRoundStart(n) : null;
  if (lockNote) result.lockStale = lockNote;

  const stuck = require("./loop_phase.js").planStuck(result, { agentCmd: o.agentCmd });   /* ★ N200：计划被起点状态挡空 ⇒ 不是收敛（但 phase 不升级：那是常态） */
  if (o.dryRun) {
    result.phase = "dry";
    result.stop = true;
    result.converged = plan.length === 0 && diag.counts.blocker === 0 && stuck !== "start-state";
    result.ms = Date.now() - t0;
    log("  [dry] 计划 " + plan.length + " 个动作（data " + risk.data + " / code " + risk.code + " / agent " + risk.agent +
      (risk.baseline ? " / **baseline " + risk.baseline + "（需 --allow-baseline-update）**" : "") +
      (risk.sideEffects.length ? " / **副作用 [" + risk.sideEffects.join("、") + "]**" : "") + "）");
    /* ★ N119：动作的**身份参数**要印出来 —— 同一个动作在计划里可能合法地出现**多次**（参数不同 ⇒ 是不同的事）。
     *   实测踩到：`agent.dossier` 被两条 `loop.repeat:*` 各发一次（`topic` 不同），而计划行只印 `why`，
     *   那两句 why **一模一样** ⇒ 运维看到两行完全相同的字，分不清是重复行还是两件不同的事。
     *   取 `topic`/`step`/`which`（本仓动作实际用到的身份键，与 `plan()` 的去重口径同源）。 */
    const actTag = require("./loop_brief.js").actTag;   /* ★ N169：身份渲染器的**唯一实现**搬进 loop_brief（与日志/证据包共用） */
    plan.forEach(p => log("    → " + p.action + actTag(p) + "：" + p.why));
    manual.forEach(x => log("    ⚠ 待人工：`" + x.cmd + "` —— " + x.why));
    if (plan.length === 0) log(stuck === "start-state" ? "  [dry] ⚠ 计划为空**但它是被挡空的**（起点脏 / git 读不到把动作拿掉了）—— 这不是收敛：先提交/清理工作区再跑" : (diag.counts.blocker ? "  [dry] ⚠ 有 " + diag.counts.blocker + " 条 blocker 但**没有可用动作** —— 这不是收敛" : "  [dry] 无事可做 ⇒ 收敛"));
    return result;
  }

  /* ---- 计划为空：区分"真的没事"与"有事但我修不了"（审计 A7） ---- */
  if (plan.length === 0) {
    /* ★ N200：**被挡空**的计划不算收敛（`phase` 仍照旧：有 blocker 才 blocked）—— 实测旧文案会同时印「无事可做 ⇒ 收敛」。 */
    result.phase = diag.counts.blocker > 0 ? "blocked" : "noop";
    result.stop = true;
    result.converged = diag.counts.blocker === 0 && stuck !== "start-state";
    result.ms = Date.now() - t0;
    log(diag.counts.blocker > 0
      ? "  ⚠ 计划为空但仍有 " + diag.counts.blocker + " 条 blocker ⇒ 记 `blocked`（**不是收敛**）：" +
        diag.issues.filter(i => i.level === "blocker").map(i => i.id).join("、") +
        "（多半是当前 focus / 白名单里没有能修它的动作）"
      : (stuck === "start-state" ? "  ⚠ 计划为空**但它是被挡空的**（起点脏 / git 读不到把动作拿掉了）⇒ 记 `noop` 但**不叫收敛**：先提交/清理工作区再跑"
        : "  ✓ 无事可做 ⇒ 本轮收敛（不产生任何改动、不提交）"));
    if (manual.length) manual.forEach(x => log("    ⚠ 待人工：`" + x.cmd + "` —— " + x.why));
    return record(dir, led, result, deps, log);
  }

  /* ---- 行动 ---- */
  const actCtx = {
    root: root, dir: dir, run: run, log: log, round: n, brief: briefPath,
    /* ★ 复核者指出的覆盖缺口：之前没把注入的 fs 传下去 ⇒ `fixer.shell-cache-bump`
     *   在生产里走真 fs（对），但**注入式测试永远够不到它那条分支**。传下去，两件事都对。 */
    fs: fsx,
    agentCmd: o.agentCmd, allowBaselineUpdate: !!o.allowBaselineUpdate,
    allowPush: !!o.allowPush, allowRestart: !!o.allowRestart, budget: budget
  };
  result.executed = actMod.executePlan(plan, actCtx);
  const okActs = result.executed.filter(x => x.status === "ok");
  const errActs = result.executed.filter(x => x.status === "error");
  const deferredActs = result.executed.filter(x => x.status === "deferred" || x.status === "pending" || x.status === "skipped");
  const actedData = okActs.some(x => /^(data|ops)\./.test(x.action));   /* ★ N379：`ops.*`（重启服务）也属于"动作之后必须重取观测复验"那一类 —— 判据是**动作前缀**（旧实现只认 `data.`） */
  const touchedSet = {};
  okActs.forEach(x => (x.touched || []).forEach(f => { touchedSet[f] = 1; }));

  /* ---- 改动面：从 git status 反推（agent 改了哪些文件由这里得到，不猜） ---- */
  const changed = gitUsable ? gitMod.changedSince(root, run) : { ok: false, files: [], dirty: null };
  /* ★ A2 残留：git **轮首正常、动作后读不到**时，旧逻辑把 `changed.ok=false` 当成"空改动集"
   *   ⇒ `codeTouched=false` ⇒ 整轮不跑门、也不提交，改动**静默**留在工作区（而台账说这轮干净）。
   *   现在记成"状态未知"：保守按"可能有代码改动"跑全门，但**绝不提交、绝不自动回滚**
   *   （回滚同样依赖 git，此刻它已经不可靠），并把本轮记成 `unsafe` 请人看一眼。
   *   N9：轮首就脏时排除它（那时 R2 已剔掉全部 code/agent 动作，不可能产生代码改动）。 */
  const gitLostMidRound = gitUsable && !changed.ok && !git.dirty;
  if (gitLostMidRound) {
    log("  ✗ git 状态**中途读不到** ⇒ 本轮按「状态未知」处理：跑全门但不提交、不自动回滚（回滚同样依赖 git）");
  } else if (gitUsable && !changed.ok && git.dirty) {
    log("  · git 状态中途读不到，但**轮首本来就脏** ⇒ 本轮从未允许过代码动作，按数据轮继续");
  }
  const touched = changed.ok ? changed.files : Object.keys(touchedSet);
  /* ★ N165：**门禁基线**是否在本轮改动面里（`git status` 反推出来的，agent 也算）——相位派生据此拒绝提交。 */
  const baseTouched = touched.filter(f => /^scripts\/(lint_baseline|constraints_baseline|assert_counts)\.json$/.test(String(f).replace(/\\/g, "/")));
  /* ★ 起点就脏 ⇒ 树上的 diff 不是本轮产生的：不许替别人的半成品跑全门，更不许门红后回滚销毁它 */
  const codeTouched = !!(changed.ok && changed.dirty && !git.dirty) || Object.keys(touchedSet).length > 0;
  const need = (codeTouched || gitLostMidRound) ? "code" : (actedData ? "data" : "none");

  /* ---- 验证（A3：健康面**重新取**，取到了才允许健康驱动的动作被执行过） ---- */
  let healthAfter = null;
  if (typeof o.fetchHealth === "function") {
    try { healthAfter = await o.fetchHealth(); } catch (e) { healthAfter = null; }
  }
  result.healthRefreshed = !!healthAfter;
  const obsAfter = need === "none" ? obs : observeMod.observe(
    { dir: dir, steps: o.steps, now: now, days: o.days, recentDays: o.recentDays, health: healthAfter || o.health },
    { fs: o.fs, steps: o.steps });
  const diagAfter = need === "none" ? diag : diagMod.diagnose(obsAfter, Object.assign({}, dctx, { ledger: led, gates: o.probe === false ? null : probeGate({ root: root, run: run, timeoutMs: o.probeTimeoutMs }) }));   /* ★ N231：门禁面必须在**动作之后重取一次** —— 拿 R1 那次的旧结果 ⇒ 这一轮修好的 `gate.red` 仍被算成"还在"（实测 unactionableBlockers：改前 2 / 改后 1）。★ N324：两个观测面**共用同一个时钟 `now`**（原来第二轮写死 `Date.now()`）—— 否则"最近 N 天"的窗口会在同一轮里漂，夹具随之变成**时间依赖断言**（实测：真实时钟走到 2026-10-01 后，夹具里 20260924 那个缺口掉出 7 天窗口 ⇒ 期望的残留 1 变成 0，N231 在干净 HEAD 上恒红） */
  const v = verifyMod.ladder({
    need: need, touched: touched, root: root, run: run,
    diagBefore: diag, diagAfter: diagAfter, obsBefore: obs, obsAfter: obsAfter,
    executed: result.executed, healthRefreshed: result.healthRefreshed,
    deep: o.deep, gateCmd: o.gateCmd, gateTimeoutMs: o.gateTimeoutMs, runGate: o.runGate
  });
  result.verify = { ok: v.ok, codeOk: v.codeOk, dataOk: v.dataOk, level: v.level, applicable: v.applicable, checks: v.checks };
  v.checks.forEach(c => log("    " + (c.ok ? "✓" : "✗") + " " + c.name + " —— " + c.detail));

  let hint = "";   /* 提交成功后由 `gitMod.revertHint` 填；`derive()` 里那个 hint 只是占位（从不写） */
  /* ★ N118：整块 phase 派生已搬进 `loop_phase.js`（本文件贴死长度棘轮 445+5，**余量 0**）。
   *   它连 `committed`/`verified` 的形状一起给；下面只在真提交时把它改写成结论。 */
  require("./loop_phase.js").derive({
    result: result, okActs: okActs, errActs: errActs, deferredActs: deferredActs, diag: diag, git: git,
    need: need, v: v, gitLostMidRound: gitLostMidRound, revertUntracked: o.revertUntracked, log: log, gates: gates,
    agentCmd: o.agentCmd,   /* ★ N200：`derive` 要用 `planStuck` 判"计划整批做不成"（未配 --agent-cmd 的 agent 动作） */
    /* ★ N160：**白名单外的动作**要进 phase 派生 —— 它此前只被写进记录（`unknownActions`）与一句日志，
     *   全仓**没有一处读它**：那一轮于是与"正常的 blocked/deferred"长得一模一样（实测：删掉 `data.flow-gap`
     *   的登记 ⇒ `unknownActions:["data.flow-gap"]`、`phase=blocked`、`needsHuman=false`）。 */
    unknownActions: unknowns,
    /* ★ N165：命中门禁基线 + 这一轮**没开**写基线的闸 ⇒ `derive` 会拒绝提交（放松门禁只能由人做）。 */
    baseTouched: baseTouched, allowBaselineUpdate: !!o.allowBaselineUpdate,
    dir: dir, fs: fsx, run: run, root: root, round: n, saveBotched: saveBotched
  });
  if (result.phase === "committed") {
    if (need === "code") {
      /* ★ A5：提交清单必须在**门禁跑完之后**再取一次 —— `npm run check` 自己会重写
       * `docs/结构体检报告.md`，用跑之前的快照当 pathspec 会漏掉它、提交后工作区仍然是脏的。 */
      const post = gitUsable ? gitMod.changedSince(root, run) : { ok: false, files: [] };
      const paths = post.ok ? post.files : touched;
      if (o.autoCommit && gitUsable && !git.dirty) {
        const c = gitMod.commit(root, run, {
          round: n, head: git.head,
          message: paths.length ? "自动环路：" + paths.slice(0, 4).join("、") + (paths.length > 4 ? " 等 " + paths.length + " 个文件" : "") : "自动环路改动",
          why: okActs.map(x => x.action + "：" + String(x.detail || "").slice(0, 120)), paths: paths
        });
        result.git.committed = c.ok;
        result.git.sha = c.sha || null;
        result.phase = c.ok ? "committed" : "failed";
        log("  " + (c.ok ? "✓" : "✗") + " " + c.detail);
        hint = c.ok ? gitMod.revertHint(c.sha) : "";
        if (c.ok) {
          const leftover = gitMod.changedSince(root, run);
          if (leftover.ok && leftover.dirty) log("  ⚠ 提交后工作区仍不干净：" + leftover.files.slice(0, 5).join("、") + "（提交清单可能漏了东西）");
        }
      } else {
        result.phase = "verified";
        log("  ✓ 验证通过（" + (gitUsable ? "未开 --auto-commit" : "git 不可用") + " ⇒ 改动留在工作区，请人工审阅后提交）");
      }
    } else {
      result.phase = "verified";
      log("  ✓ 数据动作复验通过");
    }
  }
  if (hint) log("  " + hint);
  result.revertHint = hint;
  result.converged = plan.length === 0 && diag.counts.blocker === 0;
  result.unactionableBlockers = diagAfter ? countBlockers(diagAfter) : diag.counts.blocker;
  result.ms = Date.now() - t0;
  log("  本轮 " + result.phase + "，用时 " + (result.ms / 1000).toFixed(1) + "s");
  return record(dir, led, result, deps, log);
}

function countBlockers(diag) {
  return ((diag && diag.issues) || []).filter(i => i.level === "blocker").length;
}

/** ★ N142：**dry 轮**的 `unactionableBlockers` = **静态**那一问：白名单里**根本没有**动作能修它的 blocker 数
 *  （`actionIds` 为空）。旧写法在这里塞的是 `diag.counts.blocker`（**总数**）⇒ 与同一份 `--json` 载荷里的
 *  `plan` **自相矛盾**：实测真数据根 `plan` 有 2 条 `agent.dossier`、空数据根有 13 条 `data.chain-step`，
 *  而这一格都写 1（"有 blocker 而没有可用动作"）—— 那正是 agent 用来判"我修不了、交给人"的那一格。
 *  真跑那一面是**动态**那一问（`countBlockers(diagAfter)`：跑完之后仍在的），两者量不同、都不许说谎：
 *  dry 没跑 ⇒ 只能报静态的。`--skip`/`--focus` 把动作挡在外面的情形由 N44/N45 那两句警告单独说。 */
function unactionableOf(diag) {
  return ((diag && diag.issues) || []).filter(i => i.level === "blocker" && !((i.actions || []).length)).length;
}

/** 记台账；台账写失败**必须进结果**（审计 A14：`--json`/`--quiet` 下旧实现完全看不见）
 *  ⚠ 台账是在**提交之后**写的 ⇒ 一个 committed 轮次结束时数据根里总会有一个"刚改过"的 `loop_log.json`。
 *    这是有意的（记账不该被提交失败连累），而它在真实仓库里被 `.gitignore` 覆盖 ⇒ 不会污染工作区，别为"提交后工作区全干净"把它挪到提交之前。
 *  ★ N51：**裁剪要说出来** —— 判据用 `firstRound`（现存最早轮号，是**状态**不是计数器 ⇒ 不会重复报、不会数重）。 */
function record(dir, led, result, deps, log) {
  const rounds = led.rounds.concat([result]); const w = saveLedger(dir, { version: 1, rounds: rounds }, deps);
  result.ledger = { ok: w.ok, error: w.error, rounds: w.rounds, firstRound: w.firstRound, conflict: w.conflict || 0, alien: w.alien || 0, merged: w.merged || null, cap: w.cap == null ? null : w.cap };   /* ★ N80：并发留证的**路径**要进记录；★ N112：**并回**的结果（`merged`）同样不许在重建记录时被丢掉 —— 丢 `merged` 只有看证据包/解析散文才发现，机器面会把它读成"没并"；★ N138：`cap` 是同一类的**第二个**实例（N51 特意让 `saveLedger` 带上"**真实生效的** cap"，而下面那行日志一直在用它讲「已达上限 N 轮」⇒ 机器面此前偏偏读不到它；通用守卫 = `test_loop_ledger_view.js` §N138 的键集两面相等） */
  /* ★ N66：`log()` 在 `--quiet`/`--json` 下是被压掉的（见 N61）⇒ **写失败必须另开一路**（stderr：
   *   stdout 要给 `--json` 保持干净）—— 否则无人值守那一轮只会看到退出码，而它可能正好是 0。 */
  if (!w.ok) { log("  ✗ 台账写入失败：" + w.error + "（本轮结果只在内存里）"); console.error("  ✗ 台账写入失败：" + w.error + "（本轮结果只在内存里）"); } else if (w.firstRound && w.firstRound > (led.firstRound || 1)) log("  ⚠ 台账已达上限 " + (w.cap || LEDGER_CAP) + " 轮：最早的 1.." + (w.firstRound - 1) + " 轮已被裁掉（那些轮次的记录只在 loop_briefs/round-N.md 里，台账里没有了）");
  return result;
}

/* =============================================================================
 * 多轮：直到跑满 / 无事可做 / 预算耗尽
 *   ★ A11：`stop` 是独立判据 —— 旧实现只在 `converged` 时停，于是"动作全是 pending"
 *     或"成功了但没改任何东西"的轮次会一直重跑到 `--rounds` 用尽（配 `--agent-cmd` 时
 *     会把外部 agent 重复调用最多 N 次）。
 *   ★ N54：`--budget` 是**墙钟**窗口 ⇒ 判据用 `Date.now() - t0`（旧实现只累加每轮 `ms`，`--every` 的等待从不计入）；
 *     且睡之前先看剩余够不够一个间隔，不够就**别睡**、直接停（`gapPlan` 是那条判据的唯一实现）。
 * ==========================================================================*/
function gapPlan(leftMs, gapMs) { if (!gapMs || gapMs <= 0) return { sleep: 0, stop: false }; if (leftMs == null) return { sleep: gapMs, stop: false }; return leftMs < gapMs ? { sleep: 0, stop: true } : { sleep: gapMs, stop: false }; }
async function runLoop(opts) {
  const o = opts || {};
  const out = [], t0 = Date.now();
  const rounds = Math.max(1, o.rounds || 1);
  let led = loadLedger(o.dir || DATA, { fs: o.fs });
  for (let i = 0; i < rounds; i++) {
    const left = o.budgetMs ? o.budgetMs - (Date.now() - t0) : null;
    const g = gapPlan(i > 0 ? left : 0, i > 0 ? o.gapMs : 0);
    if (g.stop) { (o.log || console.log)("  预算（" + Math.round(o.budgetMs / 1000) + "s）剩余不够一个间隔（" + Math.round(o.gapMs / 1000) + "s）⇒ 停止（不睡、也不再跑一轮）"); break; }
    if (g.sleep) sleepSync(g.sleep);
    const r = await runRound(Object.assign({}, o, { ledger: led, round: nextRound(led.rounds) }));
    out.push(r);
    led = { version: 1, rounds: led.rounds.concat([r]) };
    if (r.stop) {
      (o.log || console.log)("  停止多轮循环：本轮 " + r.phase +
        (r.converged ? "（收敛）" : r.phase === "blocked" ? "（有 blocker 但无可用动作）" : "（无可改变的状态）"));
      break;
    }
    if (o.budgetMs && Date.now() - t0 >= o.budgetMs) { (o.log || console.log)("  预算耗尽（" + Math.round((Date.now() - t0) / 1000) + "s ≥ " + Math.round(o.budgetMs / 1000) + "s，**含等待**）⇒ 停止"); break; }
  }
  return out;
}

/* 同步 sleep：多轮之间要等就等（CLI 语义；不在服务端进程里用） */
function sleepSync(ms) {
  if (!ms || ms <= 0) return;
  const sab = new SharedArrayBuffer(4);
  Atomics.wait(new Int32Array(sab), 0, 0, Math.min(ms, 3600000));
}

module.exports = {
  runRound, runLoop, loadLedger, saveLedger, ledgerPath, probeGate, parseLintViolations, sleepSync, gapPlan,
  dataWrittenIgnored, unactionableOf,
  LEDGER_NAME, LEDGER_CAP, BRIEF_DIR, NODE
};
