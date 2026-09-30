/* =============================================================================
 * loop_phase.js — 「这一轮算什么」：从 `executed` + 阶梯的**分档**结论派生 `phase` / `stop` / `needsHuman`，
 *   以及那一支该打的日志（含回滚前留证与"数据侧没复核成功**绝不**回滚代码"）。
 *
 * 为什么单列（2026-09-28，N118）：这块原住在 `loop_core.js` 的 `runRound` 里（约 48 行），而那个文件
 *   **450 行 = 基线 445 + 容差 5**，**余量 0**（任何一行都会判违例）。按本仓纪律（热点文件只许拆分）整块搬出，
 *   **只搬不改**：每一条分支的判据、日志文案、`needsHuman` 的置位一字未动。
 *
 * ⚠ 这里管的是审计里最要紧的一件事：**失败必须是失败**。
 *   · A1：旧实现的默认 `ok` 会让"动作全失败"看起来成功 ⇒ 现在从 `executed` 分档派生；
 *   · A7 第二形态：计划非空但动作全被闸门挡下时，若还有 blocker，**必须记 `blocked`**（不是 deferred，
 *     更不是收敛）—— 否则"门禁红了 + 只剩 baseline 类动作"会每轮 deferred + exit 0，cron 永远绿、永远不修；
 *   · A3 残留：`need==="code"` 而**只有数据侧**没复核成功时，**绝不回滚**已过 `npm run check` 的代码
 *     （一条 HTTP 健康探测返回 null 就会把同轮的代码活一起丢掉）；
 *   · N2：数据侧**硬判据**失败（缺口没下降 / 存档可读天数减少 / 冒出新 blocker）⇒ 即使代码提交了，退出码也必须非 0；
 *   · N43：回滚**之前先留证**（`revert()` 按整棵树还原）；N103：回滚**没成功**（`failed`）与**被拒绝**（`skipped`）
 *     都要置 `needsHuman`。
 *   · ★ N160：计划里有**白名单外**的动作（动作表漂了）⇒ 一律 `needsHuman`，且"一个动作都没做成"时记
 *     **`failed`**（不是 `blocked`/`deferred`）—— 那些动作只会被 `loop_act` 拒执行，永远做不成。
 * ==========================================================================*/
"use strict";

/** 最近一次回滚留证的路径（给日志/汇总用；没有就返回空串）。 */
const lastBotched = (r) => (r && r.botched && r.botched.ok) ? String(r.botched.patch || r.botched.dir || "") : "";

/**
 * @param {object} c
 *   `{ result, okActs, errActs, deferredActs, diag, git, need, v, gitLostMidRound, log,
 *      dir, fs, run, root, round, saveBotched, unknownActions }`
 *   —— `saveBotched` 由宿主注入（它在 `loop_core` 里，避免把 git/diff 那套搬两遍）；
 *      `v` = `loop_verify.ladder` 的结果（只读 `codeOk`/`dataOk`/`dataHardOk`/`checks`）。
 * @returns {{phase:string, stop:boolean, needsHuman:boolean}}
 */
function derive(c) {
  const result = c.result, okActs = c.okActs, errActs = c.errActs, deferredActs = c.deferredActs;
  const v = c.v, need = c.need, diag = c.diag, log = c.log;
  const codeFailed = need === "code" && v.codeOk === false;
  const dataFailed = need !== "none" && v.dataOk === false;
  /* ★ N160：**计划里有白名单外的动作**（动作表漂了）—— 这不是"没有可用动作"，是**表不一致**：
   *   它只会得到 `skipped`（`loop_act` 在 `a.run` 之前就拒执行），于是 `errActs` 为空 ⇒ 旧实现把它
   *   归成 `blocked`/`deferred`（有 blocker 时甚至与正常的 blocked 长得一模一样，`needsHuman=false`）。
   *   实测（删掉 `data.flow-gap` 的登记）：`unknownActions:["data.flow-gap"]`、`phase=blocked`、`needsHuman=false`。
   *   ⇒ 一律 `needsHuman`，并在"一个动作都没做成"时记 **`failed`**（表坏了，不是等谁）。 */
  const unknown = (c.unknownActions || []).slice();
  result.phase = "failed"; result.stop = false; result.needsHuman = unknown.length ? true : false;   /* 由下面各支改写 */
  if (unknown.length) log("  ✗ 计划里有 " + unknown.length + " 个**白名单外**的动作（" + Array.from(new Set(unknown)).join("、") +
    "）⇒ 它们**只会被拒执行**（`skipped`）：这是**动作表漂了**（`loop_act.ACTIONS` 与规则表不一致），**不是「没有可用动作」**——修好表再跑");
  if (!okActs.length) {
    /* ★ A7 的第二形态：计划非空、动作全被闸门挡下，若还有 blocker 就必须让 cron 看出来。
     * ★ N200：**只**在"有 blocker"时升级（见 `dryWouldBlock` 那段注释：无 blocker 的"计划做不成"是常态，升级会变永久报警）。 */
    const blockedNow = !errActs.length && diag.counts.blocker > 0;
    result.phase = (errActs.length || unknown.length) ? "failed" : (blockedNow ? "blocked" : "deferred");
    result.stop = true;
    /* ★ N154：**全失败的那一轮不会回滚**（R3 只对"跑过、门禁没过"的轮次回滚）—— 而失败的动作里若含
     *   代码/agent 类，**它可能已经改过文件**（实测：`--agent-cmd` 的假 agent 写了一个未跟踪文件后退出 1 ⇒
     *   文件**留在树上**、`git.reverted=false`、`needsHuman=false`，轮内只有一句「N 个动作全部失败」）⇒
     *   下一轮因起点脏而禁用代码动作（R2），**而没人知道是这一轮留下的**。这里如实说 + 交人看。
     *   ⚠ 有意**不自动回滚**：那会销毁 agent 留下的半成品（可能正是人要接着做的），而"报出来 + needsHuman"是
     *   可逆的；`--revert-untracked` 也只影响"回滚时清未跟踪文件"，不是这里的开关。 */
    const touched = errActs.filter(x => { const a = require("./loop_act.js").ACTIONS[x.action]; return a && (a.kind === "code" || a.kind === "agent"); });
    if (touched.length) {
      result.needsHuman = true;
      log("  ⚠ 其中 " + touched.length + " 个是**代码/agent 类**动作（" + Array.from(new Set(touched.map(x => x.action))).join("、") +
        "）⇒ 这一轮**没有回滚**（R3 只回滚「跑过、门禁没过」的轮次），**工作区可能留着半成品/未跟踪文件**：" +
        "人工 `git status` 看一眼（那会让下一轮的代码动作因起点不干净被禁用 —— 这不是「没有可用动作」）");
    }
    log(errActs.length
      ? "  ✗ " + errActs.length + " 个动作全部失败 ⇒ 本轮 `failed`（旧实现这里会报 ok / 退出码 0）"
      : unknown.length
        ? "  ✗ " + deferredActs.length + " 个动作都没做成（其中 " + unknown.length + " 个是**白名单外**的）⇒ 本轮 `failed`：**动作表漂了**，不是「在等谁」"
        : blockedNow
        ? "  ⚠ " + deferredActs.length + " 个动作都没做成（闸门 / 步骤自己的守卫），且仍有 " + diag.counts.blocker +
          " 条 blocker ⇒ 记 `blocked`（**不是 deferred、更不是收敛**）：" +
          diag.issues.filter(i => i.level === "blocker").map(i => i.id).join("、")
        : "  · 没有动作真正执行（" + deferredActs.length + " 个 deferred/pending/skipped）且无 blocker ⇒ 本轮 `deferred`，不算成功");
  } else if (c.gitLostMidRound) {
    result.phase = "unsafe"; result.stop = true; result.needsHuman = true;
    log("  ⚠ 本轮记 `unsafe`：git 中途读不到 ⇒ **改了什么无法确认**（已跑的门禁" + (v.codeOk ? "通过" : "未过") +
      "）⇒ 请人工 `git status` 看一眼工作区再决定");
  } else if (need === "none") {
    result.phase = "nochange"; result.stop = true;
    log("  · 动作成功但**没有产生任何文件改动**（也无数据变动需要复验）⇒ 本轮 `nochange`，不做提交、不再重复");
  } else if (codeFailed) {
    /* ★ N43：**先留证再回滚**（不留证就等于直接销毁这一轮的活） */
    const botched = c.saveBotched(c.dir, { fs: c.fs, run: c.run, root: c.root, round: c.round, head: c.git.head,
      reason: v.checks.filter(x => !x.ok).map(x => x.name).join("、") });
    result.botched = botched;
    log(botched.ok
      ? "  · 回滚前先留证：" + botched.patch + "（" + botched.bytes + " 字节" +
        (botched.untracked ? "，另有 " + botched.untracked + " 个未跟踪文件只列了名字" : "") + "）"
      : "  ⚠ 回滚前留证失败（" + botched.error + "）：树照样回滚，但这一轮的改动**没有副本**");
    const rv = require("./loop_git.js").revert(c.root, c.run, { untracked: !!c.revertUntracked, startDirty: !!c.git.dirty });
    result.git.reverted = rv.ok;
    if (!rv.ok) result.needsHuman = true;   /* ★ N103：拒绝回滚与树没被还原都要人看 —— 旧实现只盖了前者。 */
    result.phase = "failed"; result.stop = true;
    /* ★ N145：**起点门禁本来就是红的**时必须点一句，否则「代码侧门禁未过」会被读成"你这轮改坏了门禁"。
     *   门禁探针在动作之前跑 ⇒ `c.gates.violations` 是**动手之前**就有的那几处（与 L3 的红可能是同一个原因）；
     *   ⚠ 有意**不放松 L3**（红线：改动必须能过 `npm run check`），只把因果说清。 */
    log("  ✗ 代码侧门禁未过 ⇒ " + (rv.skipped ? "**拒绝回滚**：" : "回滚：") + rv.detail +
      (c.gates && c.gates.ok === false ? "（⚠ 起点门禁**本来就是红的**：" + c.gates.violations.length +
        " 处违例，见本轮开头的探针 —— 这次没过**未必**是本轮改动造成的）" : ""));
  } else if (dataFailed && need !== "code") {
    result.phase = "failed"; result.stop = true;
    log("  ✗ 数据复验未过（数据动作无需回滚，但**本轮不算成功**）");
  } else {
    /* 走到这里 = 代码侧过了全门（或本轮只有数据动作且复验通过）。★ A3 残留的修法：`need==="code"` 时若
     *   **只有数据侧**没通过/无法复验，**绝不该回滚已经过 `npm run check` 的代码改动**（那正是原缺陷的形态）。
     *   ⚠ `committed` 只是**先把形状摆好**：`loop_core` 紧接着那份提交清单/提交动作会把它改成真正的结论
     *   （`committed` / `failed` 依提交成败），数据轮则保持这里的 `verified`。两条支的语义与拆分前逐字一致。 */
    if (dataFailed) {
      result.dataUnverified = true;
      /* ★ N2：硬判据失败 ⇒ 即使代码提交了，本轮退出码也必须非 0（否则"存档被改坏了"会以 0 退出）。 */
      result.dataHardFail = v.dataHardOk === false;
      log("  ⚠ 数据侧未复验通过（" + v.checks.filter(x => !x.ok).map(x => x.name).join("、") +
        "）—— 代码侧已过全门，**不回滚**；这两件事分开记（旧实现会把代码一起回滚）" +
        (result.dataHardFail ? "；⚠ 其中含**硬判据**失败 ⇒ 本轮退出码非 0" : ""));
    }
    /* ★ A5：提交清单必须在**门禁跑完之后**再取一次（`loop_core` 负责）—— `npm run check` 自己会重写
     *   `docs/结构体检报告.md`，用跑之前的快照当 pathspec 会漏掉它、提交后工作区仍然是脏的。 */
    if (need === "code") {
      /* ★ N165：**放松门禁只能由人做** —— 提交清单是从 `git status` 反推的，所以 agent（或任何动作）改了
       *   `scripts/lint_baseline.json` / `constraints_baseline.json` / `assert_counts.json` 会被**一起提交**，
       *   而门禁恰恰是"拿基线当参照"的 ⇒ 那一轮会以 `committed`（成功）记进台账，**棘轮被静默放松**
       *   （本仓明令禁止"改基线来变绿"）。实测场景：agent 照着证据包里那条 `fixer.baseline-record` 的
       *   命令自行放松基线 —— 环路会把它当成本轮的成果提交。
       *   ⇒ 不提交、不回滚、要人看：改动**留在工作树**里，人工审阅后自己提交（或那一轮显式开
       *   `--allow-baseline-update`，那是白名单里唯一合法的放松通道）。 */
      if ((c.baseTouched || []).length && !c.allowBaselineUpdate) {
        result.phase = "failed"; result.stop = true; result.needsHuman = true;
        const why165 = "本轮改动含门禁基线（" + Array.from(new Set(c.baseTouched)).join("、") + "）且没开 --allow-baseline-update：不提交（放松门禁只能由人做）";
        /* ⚠ 理由要进**判据清单**（`--status` 的「未过验证的轮次——失败判据逐条点名」只读 `verify.checks`）——
         *   否则台账里只剩一句「failed」，下一个人还得去读日志才知道为什么（§N125 的同一课）。 */
        if (result.verify && Array.isArray(result.verify.checks)) result.verify.checks.push({ name: "门禁基线未被放松", ok: false, hard: false, detail: why165 });
        log("  ✗ 本轮改动**含门禁基线**（" + Array.from(new Set(c.baseTouched)).join("、") + "）⇒ **不提交**：" +
          "门禁是**拿基线当参照**的，提交它等于**把棘轮静默放松**（本仓红线：不为让测试变绿而抬基线）——" +
          "放松只能由人做，或显式 `--allow-baseline-update` 开闸；改动**留在工作树**里（不回滚），人工审阅后自己提交");
      } else {
        result.phase = "committed"; result.stop = false;
      }
    } else {
      result.phase = "verified"; result.stop = true;
      log("  ✓ 数据动作复验通过");
    }
  }
  return { phase: result.phase, stop: !!result.stop, needsHuman: !!result.needsHuman };
}

/** ★ N200：这一轮的**计划为什么整批做不成** —— 两种成因，**与有没有 blocker 无关**：
 *   ① `start-state`：计划被**起点状态**挡空（`planAll > 0` 而 `plan = []`，`droppedByDirty`/`droppedGitUnsafe` 非空）
 *      —— 实测形态：工作区脏 ⇒ R2 把 3 个 `agent.dossier` 全拿掉；
 *   ② `agent-pending`：计划非空、但**每一条都是未配 `--agent-cmd` 的 `agent.*`**（只会产出证据包）。
 *   两类的共同点：**真跑也一个动作都做不成，而且要人**（先提交工作区 / 先配 `--agent-cmd`）。
 *   N185 的①②把这两类限制在"有 blocker"时才判 ⇒ 同一状态**没有 blocker** 时每轮退 0
 *   （实测：N199 收尾时真根 dry 就是 0，而人看面写着"这不是「没有可用动作」"）。
 *   @returns {string|null} 成因名；null = 不是这两类（计划正常 / 真的没事可做）
 */
function planStuck(rec, opts) {
  const r = rec || {}, o = opts || {}, plan = r.plan || [];
  const dropped = (r.droppedByDirty || []).length + (r.droppedGitUnsafe || []).length;
  if (!plan.length) return (dropped > 0 && (r.planAll || 0) > 0) ? "start-state" : null;
  return (!o.agentCmd && plan.every(x => /^agent\./.test(String(x)))) ? "agent-pending" : null;
}

/** ★ N185：`--dry` 轮的"真跑会不会 `blocked`"**预判** —— 与 `derive()` 是同一条判据（`scripts/loop.js` 拿它补退出码）。
 *   `--dry` 不执行，所以大多数情形要跑完才知道；但有**两种**在 dry 时就能定：
 *     ① 计划为空 + 有 blocker（N46：旧行为是 dry 自己印着"这不是收敛"却退出 0）；
 *     ② 计划非空、但**每一条都是"注定 pending"的 `agent.*` 动作**（未配 `--agent-cmd`）⇒ 真跑一个也做不成。
 *   ⚠ ②是实测补的：2026-09-29 真跑第 47 轮（3 个 `agent.dossier` 全 pending）⇒ `blocked` / **exit 4**，
 *   而**同一状态**的 `--dry` 退出 **0** —— N46 的注释把"只有计划为空这一种情形可判定"写成了事实，这条补上第二种。
 *   ⚠ 代理判据：`agent.` 前缀 ≈ "没有 `--agent-cmd` 就只会产出证据包"（今天白名单里只有 `agent.dossier` 一个）。
 *   ★ N200：**有意**把①②整段挂在"有 blocker"上 —— 2026-09-29 我一度把它改成"计划整批做不成即 blocked（与 blocker 无关）"，
 *   当场被两条守卫打回（`N1 反面：无 blocker 且只 pending ⇒ 才是 deferred`、`N185 负向：没有 blocker 也一律不 blocked`），
 *   而它们的理由是**对的**：未配 `--agent-cmd`、"人在改代码导致起点脏"都是**常态**，做成每轮 exit 4 就是**永久报警**
 *   （本仓纪律：常态不许报成报警）；"要人看"那一面由**人看行的警告** + **台账聚合**（N147/N161：含最近一轮 ⇒ 进「需要人工确认」）承担。
 *   ⇒ 本函数只在"确实有 blocker 且做不成"时判 4；"计划被挡空"那一类走 `planStuck` 只影响 `converged` 与文案。
 * @returns {boolean} true = 真跑会记 `blocked`
 */
function dryWouldBlock(round, opts) {
  const r = round || {}, o = opts || {};
  if (r.phase !== "dry") return false;
  if (!((r.counts || {}).blocker > 0)) return false;                 /* 没有 blocker ⇒ 真跑也不会 blocked（有意，见上） */
  const plan = r.plan || [];
  if (!plan.length) return true;                                     /* ① N46 的口径：计划为空 */
  return !o.agentCmd && plan.every(x => /^agent\./.test(String(x))); /* ② N185：全是注定 pending 的 agent 动作 */
}

/* =============================================================================
 * ★ N219：退出码的**唯一实现** + 它的人话理由
 *   退出码是 cron / systemd / 监控**唯一**读的那个数，而这条合成规则此前在 `scripts/loop.js` 里
 *   **写了两遍**（`--json` 分支 + 人看面汇总分支，逐字相同）—— 同一判定两份实现迟早漂移（本仓的老账）。
 *   更糟的是**日志里根本不印它**：2026-09-29 实测，同一状态我用四种方法读退出码得到**两种结果**
 *   （管道读数被 `Select-Object -First` 吃掉 / 重定向读数），而当时**没记下 blocker 数** ⇒ 事后**无法归因**。
 *   ⇒ 两件事一起做：① 合成收敛到这里（人看面与机器面共用）；② 人看面把码**印出来并给人话理由**。
 * ==========================================================================*/

/** 一轮跑完后的退出码（只判 `EXIT` 的 0 / 1 / 4 三档；2 = 参数错、3 = 内部错在更早的路径上判）。
 *   分档（与方案 §二/§七 的语义同源）：**失败类**（未过验证 / 台账没写成 / `unsafe` / 数据硬判据）⇒ 1；
 *   否则 **blocked** ⇒ 4；否则 0。
 *   ⚠ⓐ 0 **不是**「数据没问题」：它只说"环路这一轮没失败"，数据面要看 `--dry` 的诊断。
 *   ⚠ⓑ 无 blocker 时"计划做不成"（未配 `--agent-cmd` / 起点脏）**有意**不判 4（N200：那是**常态**，
 *   做成每轮 4 就是永久报警）⇒ 那一面交给人看行的警告与台账聚合，理由里点名（见 `exitReasonOf`）。 */
function exitCodeOf(b) {
  const x = b || {};
  if (((x.failed || 0) + (x.ledgerBad || 0) + (x.unsafe || 0) + (x.hardData || 0)) > 0) return 1;
  return (x.blocked || 0) > 0 ? 4 : 0;
}

/** ★ N219：退出码的**人话理由** —— 只印数字，读日志的人还得回去翻代码（违反"读数要带身份"，同 N211）。
 *   @param {number} code `exitCodeOf()` 的结果
 *   @param {object} b 同 `exitCodeOf`（另可给 `dryBlocked` = 其中 `--dry` 预判的轮数）
 *   @param {string[]} stuck 本批各轮的 `planStuck()` 结果（去重后只认 `agent-pending` / `start-state`） */
function exitReasonOf(code, b, stuck) {
  const x = b || {}, s = Array.from(new Set(Array.isArray(stuck) ? stuck : []));
  if (code === 1) {
    const p = [];
    if (x.failed) p.push("未过验证 " + x.failed + " 轮");
    if (x.ledgerBad) p.push("台账没写成 " + x.ledgerBad + " 轮");
    if (x.unsafe) p.push("`unsafe` " + x.unsafe + " 轮（git 中途读不到）");
    if (x.hardData) p.push("踩数据硬判据 " + x.hardData + " 轮");
    return p.join(" / ") + " —— 非 0 不等于「数据坏了」，但这一轮的事没做成，先看上面那几行";
  }
  if (code === 4) {
    return "有 blocker 而这一轮**一个动作都没做成**" + (x.dryBlocked ? "（含 " + x.dryBlocked + " 轮 `--dry` 的预判）" : "") +
      " —— **不是收敛**，要人/agent 看（`npm run loop:status`）";
  }
  /* ★ N273：**「无 blocker」不许凭空断言** —— 退出码 0 的含义是"没有失败轮/台账写成/不构成 blocked"，
   *   而 **有 blocker 且这一轮有可做的动作**同样是 0（实测真根 `--dry`：上面印「诊断：9 条（blocker 1…）」、
   *   下面印「退出码 0：**无 blocker**、无失败轮…」——同一屏自相矛盾）。
   *   `b.blockers` = 这一批各轮 blocker 数的合计（调用方给）；**没给**就不替它断言（判不了 ≠ 没有）。 */
  const hasB = typeof x.blockers === "number";
  return (hasB ? (x.blockers ? "**有 " + x.blockers + " 条 blocker**（但这一轮**有可做的动作** ⇒ 按 R10/N200 不判 4，**不是收敛**）" : "无 blocker")
    : "（⚠ 这次**没统计** blocker 数 ⇒ 不代它断言「一条都没有」）") + "、无失败轮、台账都写成了" +
    (s.indexOf("agent-pending") >= 0 ? "；有轮次的计划**全是注定 pending** 的 `agent.*`（未配 `--agent-cmd`）⇒ 按 N200 有意不判 4，等谁见上面几行" : "") +
    (s.indexOf("start-state") >= 0 ? "；有轮次的计划被**起点状态**挡空 ⇒ 按 N200 不判 4，但那**不是收敛**" : "") +
    "；⚠ 0 只说「环路这一轮没失败」，数据面请另看 `--dry` 的诊断";
}

module.exports = { derive, lastBotched, dryWouldBlock, planStuck, exitCodeOf, exitReasonOf };
