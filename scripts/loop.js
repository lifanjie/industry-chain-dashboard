#!/usr/bin/env node
/* =============================================================================
 * scripts/loop.js — Loop Engineering 的命令行入口（自主更新与完善看板的那台发动机）
 *
 * 它做的一件事：**把"看板现在哪里不对"变成"改了什么、验过没有、记账在哪"**。
 * 设计契约见 `docs/LoopEngineering方案.md`。这个文件只负责四件事：
 *
 *   ① 解析参数（并**拒绝**不认识的**值** —— 静默忽略拼错的参数是自动化最阴的坑）；
 *   ② 取 `/api/health`（可选）与 `close_chain` 的 STEPS 表当观测输入；给了 URL 就交一个
 *      **可重取**的回调给 core（审计 A3：健康驱动的动作必须能用"重取的健康面"复验）；
 *   ③ 调 `src/core/loop_core.js` 跑轮（async），打印人看的摘要或 `--json` 给机器；
 *   ④ 退出码说实话：0 正常 / 1 失败或台账没写成 / 2 参数错 / 3 内部错 /
 *      **4 `blocked`**（有 blocker 但没有可用动作 —— 旧实现把它混进了"收敛、退出 0"）。
 *
 * 常用：
 *   node scripts/loop.js --once --dry                       # 只看诊断与计划（不写任何文件）
 *   node scripts/loop.js --once --focus=data                # 只做数据自愈
 *   node scripts/loop.js --once --auto-commit               # 全自主一轮（绿了提交）
 *   node scripts/loop.js --rounds=5 --every=30 --budget=40  # 无人值守连做 5 轮
 *   node scripts/loop.js --status                           # 看台账
 *   node scripts/loop.js --list-actions                     # 看动作白名单与风险档
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = require("../data_root.js").ROOT;
const DATA = require("../data_root.js").DATA;

const args = process.argv.slice(2);
/* ★ N282：动作**身份**的唯一渲染器（`action[topic|step|which]`）从 `loop_act` 复用（它自己那份 require 就在 `loop_act` 里）——
 *   这样本文件**不新增** require 处（`AGENTS.md` 的「requires 处数」是一条带 ±8 容差的文档数字门，见 constraints）；
 *   同一个 `ACT` 绑定顺带把下面几处**重复的** `require("../src/core/loop_act.js")` 合并掉（3 处 → 1 处，净减）。 */
const ACT = require("../src/core/loop_act.js");
const actTag = (p) => ACT.actTag(p);
const HAS = n => args.indexOf(n) >= 0;
const VAL = (n, d) => {
  const eq = args.filter(a => a.indexOf(n + "=") === 0)[0];
  if (eq) return eq.slice(n.length + 1);
  const i = args.indexOf(n);
  return i >= 0 && args[i + 1] && args[i + 1][0] !== "-" ? args[i + 1] : d;
};
const NUM = (n, d) => { const v = VAL(n, null); if (v == null) return d; const x = Number(v); return isFinite(x) ? x : d; };

/* ⚠ 数值参数**不许静默回落到默认值**。
 *   `NUM()` 的 `isFinite(x) ? x : d` 意味着 `--budget=4O`（字母 O）/ `--every=` 之类笔误会**悄悄变成默认值**：
 *   · `--budget=abc` ⇒ 等于**关掉**无人值守的时间闸门（`if (o.budget)` 为假）；
 *   · `--rounds=abc` ⇒ 悄悄只跑 1 轮（而不是 N 轮）；
 *   · `--every=abc` ⇒ 悄悄用 0 分钟，**立刻开跑一轮真动作**。
 *   2026-09-27 实测：`node scripts/loop.js --every=abc` 真的执行了一轮（跑了 `data.flow-gap` 的网络动作、
 *   写下台账第 7 轮）并以 1 退出 —— 本该在 exit 2（参数错）就停下。
 *   这和本文件第 66 行那句"拼错的参数**不会**被静默忽略"是同一个约定的数值版（A12 管的是 `--focus/--skip` 取值）。 */
const NUMERIC = ["--rounds", "--every", "--budget", "--days", "--recent-days"];
/* ★ N55：**无意义取值**也不许静默 —— R12 只治了"非数字 / 为空"，而 `0` 与负数**是合法数字**：
 *   `--days=0` / `--recent-days=0` 会被 `loop_observe` 的 `o.days || DEFAULT_DAYS` **静默换回 30 / 7**
 *   （同一个病灶换个入口）；`--budget=0` 让 `if (o.budget)` 为假 ⇒ **悄悄关掉无人值守的时间闸门**；
 *   `--rounds=0` 被 `Math.max(1, …)` 吃掉。⇒ 每个参数写清**合法下界**（`--every=0` 合法：就是不等待）。 */
const NUM_MIN = { "--rounds": 1, "--budget": 1, "--days": 1, "--recent-days": 1, "--every": 0 };
function badNumbers() {
  const bad = [];
  NUMERIC.forEach(n => {
    const v = VAL(n, null);
    if (v == null) return;
    const s = String(v).trim(), x = Number(s);
    if (s === "" || !isFinite(x)) { bad.push(n + "=" + s + "（不是数字）"); return; }
    if (x < NUM_MIN[n]) bad.push(n + "=" + s + "（必须 ≥ " + NUM_MIN[n] + "：0/负数会被静默换回默认，或悄悄关掉闸门/窗口）");
  });
  return bad;
}

/* ---------- 认识的参数（其余一律拒绝） ---------- */
const KNOWN = ["--once", "--rounds", "--every", "--budget", "--dry", "--auto-commit",
  "--focus", "--skip", "--agent-cmd", "--allow-baseline-update", "--allow-push", "--allow-restart", "--revert-untracked",
  "--health-url", "--health-cookie", "--health-session", "--health-user", "--health-pass", "--deep", "--json", "--status", "--list-actions", "--dir", "--days",
  "--recent-days", "--quiet", "--help", "-h", "--merge-conflicts", "--apply", "--break-lock"];

const EXIT = { OK: 0, FAILED: 1, ARGS: 2, INTERNAL: 3, BLOCKED: 4 };

function parse() {
  const o = {
    rounds: NUM("--rounds", null), every: NUM("--every", 0), budget: NUM("--budget", null),
    dry: HAS("--dry"), autoCommit: HAS("--auto-commit"), deep: HAS("--deep"),
    focus: (VAL("--focus", "") || "").split(",").map(s => s.trim()).filter(Boolean),
    skip: (VAL("--skip", "") || "").split(",").map(s => s.trim()).filter(Boolean),
    agentCmd: VAL("--agent-cmd", null), allowBaselineUpdate: HAS("--allow-baseline-update"),
    allowPush: HAS("--allow-push"), allowRestart: HAS("--allow-restart"), revertUntracked: HAS("--revert-untracked"),
    healthUrl: VAL("--health-url", null), json: HAS("--json"), quiet: HAS("--quiet"),
    /* ★ 凭据通道（2026-09-27）：`/api/health` 在登录守卫**之后**（匿名 401），裸 `--health-url` 取不到。
     *   三种给法：① `--health-cookie`（现成会话，一次性）② 账号（**循环自己登录换会话**，无人值守用这个；
     *   会话过期时见下面的"401 ⇒ 换一次会话并重取"）③ 环境变量（`DSH_HEALTH_COOKIE` / `DSH_HEALTH_USER` /
     *   `DSH_HEALTH_PASS`，命令行会进进程列表，故环境变量优先）④ ★ N114：`--health-session` = 本机门户的
     *   会话表（`<数据根>/sessions.json`）里**未过期**的那个会话 —— **显式**才读（它是密钥，绝不默认翻）。 */
    healthCookie: VAL("--health-cookie", process.env.DSH_HEALTH_COOKIE || null), healthSession: VAL("--health-session", null),
    healthUser: VAL("--health-user", process.env.DSH_HEALTH_USER || null), healthPass: VAL("--health-pass", process.env.DSH_HEALTH_PASS || null),
    dir: VAL("--dir", DATA), days: NUM("--days", null), recentDays: NUM("--recent-days", null),
    breakLock: HAS("--break-lock")   /* ★ N127：显式接管一把**读不出来 / 判不了死活 / 别的机器**的锁（默认一律拒绝） */
  };
  o.rounds = o.rounds == null ? 1 : Math.max(1, Math.floor(o.rounds));
  if (o.dry) o.autoCommit = false;                    /* dry 绝不提交（哪怕同时给了 --auto-commit） */
  return o;
}

function rejectUnknown() {
  const bad = args.filter(a => a[0] === "-" && KNOWN.indexOf(a.split("=")[0]) < 0);
  if (bad.length) {
    console.log("✗ 不认识的参数：" + bad.join("、"));
    console.log("  可用：" + KNOWN.join(" ") + "（拼错的参数**不会**被静默忽略 —— 自动化最阴的坑就是「我明明传了」）");
    return true;
  }
  return false;
}

/**
 * ★ A12：校验 `--focus` / `--skip` 的**取值**。
 *   旧实现只把 `--focus` 按逗号切开就直接用来过滤 ⇒ `--focus=dat`（拼错）会让每一条 issue
 *   都被丢掉 ⇒ 计划为空 ⇒ 打印"无事可做 ⇒ 本轮收敛"、**退出码 0**。
 *   这跟本文件开头那句"拼错的参数不会被静默忽略"是正面冲突的，所以取值也进白名单。
 */
function validateValues(o, diagMod, actMod) {
  const badNum = badNumbers();
  if (badNum.length) {
    console.log("✗ 数值参数的取值不合法：" + badNum.join("、") +
      "（不静默回落默认值 —— `--budget=4O` 那种笔误等于悄悄关掉无人值守的时间闸门）");
    return false;
  }
  const badFocus = o.focus.filter(f => diagMod.FOCUS.indexOf(f) < 0);
  if (badFocus.length) {
    console.log("✗ --focus 取值不认识：" + badFocus.join("、") + "（可用：" + diagMod.FOCUS.join(",") + "）");
    return false;
  }
  const badSkip = o.skip.filter(s => !actMod.isRegistered(s));
  if (badSkip.length) {
    console.log("✗ --skip 取值不是已登记的动作 id：" + badSkip.join("、") +
      "（可用：node scripts/loop.js --list-actions）");
    return false;
  }
  return true;
}

function help() {
  console.log([
    "node scripts/loop.js [选项]",
    "",
    "  --once                  跑一轮（默认就是一轮）",
    "  --rounds=N              最多跑 N 轮（无事可做 / 状态没变即提前结束）",
    "  --every=MIN             多轮之间等待的分钟数",
    "  --budget=MIN            总预算（分钟）；不足即停（⚠ **墙钟**窗口：等 `--every` 的时间也算进去，\n" +
    "                          剩余不够一个间隔就**不睡、直接停** —— 旧实现只累加每轮用时，等待从不计数）",
    "  --dry                   只诊断与出计划，**不写任何文件、不执行**（⚠ 退出码按**同一份判断**，**两类**都退 4：\n" +
    "                          ① `plan 为空 + 有 blocker`；② 计划非空但**全是**未配 --agent-cmd 的 `agent.*`（注定 pending），\n" +
    "                          有确定性动作的仍要跑完才知道）—— 首发 systemd unit 就是 --dry，读的只有退出码）",
    "  --focus=data,picks,gate,robust   只处理这几类（默认全部；取值进白名单）",
    "  --skip=动作id[,…]       计划里跳过这些动作（取值必须是已登记的动作 id）",
    "  --auto-commit           验证全绿后自动 git commit（每轮一个提交、可逐个 revert）",
    "  --allow-baseline-update 允许执行会写门禁基线的动作（默认只出人工命令）",
    "  --allow-push            允许执行有外部副作用的动作（收盘链的 alerts 会真推送告警）",
    "  --allow-restart         ★ N379（用户 2026-10-03 拍板）：允许执行**重启本机服务**（`ops.restart-service`）——",
    "                          服务是旧代码时唯一能真的修掉它的动作。默认关：它**短暂中断 /api/* 与页面**，",
    "                          且最坏情形是\"杀了旧进程、新的没起来\"（动作会复查新 pid 是否出现，没出现就如实报失败）",
    "  --revert-untracked      回滚时连**本轮新增**的未跟踪文件一起清理（绝不用 -x，绝不动 data/dist/backups）",
    "  --agent-cmd=CMD         证据包交给外部 agent；CMD 里可用 {brief} 占位（不给则只产出证据包）",
    "                          ★ G5：不给它时还会看 `<数据根>/loop_agent_cmd.txt`（**默认关**的文件开关；",
    "                          `node tools/loop_agent_run.js --enable` 开、`--disable` 关）与环境变量 DSH_LOOP_AGENT_CMD",
    "  --health-url=URL        取 /api/health 当观测输入；给了它，健康驱动的动作才能在动作后**重取**复验",
    "  --health-cookie=CK      /api/health **需要登录**（匿名 401）⇒ 带上会话 Cookie，如 `dsh_sid=…`；",
    "                          推荐用环境变量 DSH_HEALTH_COOKIE（命令行参数会进进程列表）",
    "  --health-user=NAME      **账号**（配合 --health-pass / DSH_HEALTH_USER + DSH_HEALTH_PASS）：循环自己",
    "  --health-pass=PASS      POST /api/auth/login 换会话，**会话过期会自动重登一次**（无人值守不用管 cookie 过期）；",
    "                          登录失败**不重试**（服务端按 IP 计失败次数，5 次锁 5 分钟）",
    "  --health-session=FILE   ★ N114：从**本机门户的**会话表取一个**未过期**会话（默认路径 `<数据根>/sessions.json`；",
    "                          显式给才读 —— 它是密钥、绝不默认翻，也绝不进日志）。本机运维最省事的一种给法",
    "  --health-session=auto   ★ N128：`auto` = 自动用 `<数据根>/sessions.json` 里**未过期**的那个会话（等价于显式",
    "                          给那个路径，只是不用手打；读到哪条账号、何时取不到都如实打印，cookie 永不进日志）",
    "  --deep                  改动落到选股链时加跑 test_picks --fast",
    "  --json                  机器可读输出（★ N60：`--status` ⇒ `attention`/`needsHuman`/`waits`/`lastRound` 等；`--list-actions` ⇒ 白名单 JSON）",
    "  --quiet                 不打印进度输出（**只留退出码**，给 cron / 测试用；`--json` 也静默）",
    "  --status                打印台账摘要后退出",
    "  --list-actions          打印动作白名单与风险档后退出",
    "  --merge-conflicts       把并发留证（`loop_log.json.conflict-*`）里停着的轮次**并回**台账（★ N112：",
    "                          默认 **dry-run 不写盘**；撞号会改号并如实记 `renumberedFrom`；",
    "                          ⚠ 判不了就不动：台账或留证读不出来 ⇒ 拒绝执行；",
    "                          ★ N137：`--apply` 会写台账 ⇒ 它和真跑一样取并发锁（有人在跑 ⇒ 退出码 4，一个字节都不动））",
    "  --apply                 只配 `--merge-conflicts` 用：**真写盘**（单独给它会被拒绝，绝不静默忽略）",
    "  --break-lock            ★ N127：显式接管一把**读不出来 / 判不了持有者死活 / 别的机器写的**锁；",
    "                          默认这些情形一律**拒绝开跑**（判不了就宁可要人看），持有者 pid 已不在时自动接手",
    "  --help, -h              打印这份用法后退出",
    "  --dir=DIR  --days=N  --recent-days=N   观测与记账的根（默认数据根 / 30 / 7）。",
    "                          ★ N283 起 **`data.*` 动作的产物也跟着它走**：那些动作派生的 `close_chain.js` / `history_backfill.js`",
    "                          会拿到 `DSH_DATA_DIR=<这个根>` ⇒ 「用临时根跑一轮」真的关在临时根里（此前只重定向观测/台账/证据包，",
    "                          产物会落进**真数据根** —— 2026-09-30 实测踩过，见 docs/roadmap.md §四百七十七）。",
    "                          ⚠ `code`（验的是仓库）/ `agent`（外部进程）动作**有意不重定向**；只想看诊断仍请用 `--dry`（一个字节都不写）。",
    "退出码：0 正常 / 1 有轮次 failed、unsafe、硬判据失败或台账没写成 / 2 参数错 / 3 内部错 /",
    "        4 blocked（有 blocker 但没有做成任何动作 —— **不是收敛**）"
  ].join("\n"));
  return EXIT.OK;
}

/* ---------- --list-actions / --status ---------- */
/* ★ N127：`--status` 也要看得见"现在有没有人在跑"（**只看不取锁** —— 看台账这件事不该排队）。 */
function lockFacts(dir) {
  const lk = require("../src/core/loop_lock.js");
  const cur = lk.readLock(dir, {});
  /* ★ N258：**`ok:false`（读不到）要先于"没有锁"判** —— 旧顺序把读失败被吞成的 `exists:false` 当"没有锁" ⇒ 印假话。
   *   `exists:null` 是"判不了"（路径中间那层是文件 / 它是目录）⇒ 人看面按 `unreadable` 那档说话。 */
  if (!cur.ok) return { exists: cur.exists === null ? null : true, holder: null, alive: null, path: cur.path, unreadable: true, error: cur.error };
  if (!cur.exists) return { exists: false, holder: null, alive: null, path: cur.path };
  const alive = lk.pidAlive(cur.data.pid, {});
  /* ★ N228：机器面也要带**心跳分档**（`{bucket,ageMs,text}`）—— 与 N227 给人看的那句话**同一份实现**
   *   （`livenessOf`）。否则读 `--status --json` 的 agent 得自己把 ISO 心跳与"2 小时"那个阈值比一遍
   *   = 第二份判定（本仓的老账：同一判定两份实现迟早漂开）。 */
  return { exists: true, holder: cur.data, alive: alive, path: cur.path, text: lk.holderText(cur.data),
    liveness: lk.livenessOf(cur.data, Date.now()) };
}
function listActions() {
  const A = ACT.ACTIONS, writesBaseline = ACT.writesBaseline, sideEffectsOf = ACT.sideEffectsOf;   /* ★ N282：同一个 `ACT` 绑定（顶部）—— 这里原来**三次** require 同一个模块 */
  /* ★ N60：`--json` 此前被**静默忽略**（照样印人看的表）⇒ 脚本拿不到机器可读的白名单。
   *   这里把同一份 `ACTIONS` 原样发出去（`risk`/`kind`/`title`/两道闸门都标出来）。 */
  if (HAS("--json")) {
    const out = Object.keys(A).map(id => {
      const item = { action: id, args: { step: "<step>", which: "constraints", days: 7, keep: 15, reason: "…" } };
      return { id: id, kind: A[id].kind, risk: A[id].risk || "normal", title: String((typeof A[id].title === "function" ? A[id].title(item) : A[id].title) || ""),
        writesBaseline: !!writesBaseline(item), mayHaveSideEffects: typeof A[id].sideEffects === "function" };
    });
    console.log(JSON.stringify({ actions: out }, null, 2));
    return EXIT.OK;
  }
  console.log("动作白名单（未登记的动作一律拒执行）：\n");
  Object.keys(A).forEach(id => {
    const a = A[id];
    /* ★ N41：给一份**样例 args** ⇒ 标题里的占位符不会印成 `?`（`data.chain-step` 的标题读 `args.step`）。
     *   这里只影响这一份"清单视图"，不影响执行路径（执行路径用的是诊断真给的 args）。 */
    const item = { action: id, args: { step: "<step>", which: "constraints", days: 7, keep: 15, reason: "…" } };
    const flags = [];
    if (writesBaseline(item)) flags.push("写门禁基线·默认关闭（需 --allow-baseline-update）");
    /* 用**函数是否存在**判断，而不是某一次具体调用：`data.chain-step` 只在 step=alerts 时
     * 才有副作用，只看 `args:{}` 会把这道闸门从清单里漏掉。 */
    if (typeof a.sideEffects === "function") flags.push("可能有外部副作用（需 " + (a.gateTxt || "--allow-push") + "，例如 alerts 会真推送 / 重启会短暂中断服务）");
    console.log("  " + id.padEnd(26) + " kind=" + a.kind.padEnd(6) + " risk=" + (a.risk || "normal") +
      (flags.length ? "  ← " + flags.join("；") : ""));
    console.log("      " + String((typeof a.title === "function" ? a.title(item) : a.title) || "").slice(0, 120));
  });
  console.log("\n观测面 / 诊断规则见 docs/LoopEngineering方案.md");
  return EXIT.OK;
}
/* ★ N63：**"要读盘才能说真话"的事实只有一份实现** —— 此前两个视图各写一份，机器面还漏搬了一半：
 *   ① 并发留证清单（`loop_log.json.conflict-*`）：两处各写了一遍 `readdirSync + 正则`；
 *   ② 回滚留证（`loop_botched/round-N.patch`）：人看的那面**真去磁盘看文件在不在**，而机器面
 *      **一个字段都没有** ⇒ agent 读到 `badRounds:1` 拿不到留给它的原件路径（`shapeEvidence` 同病）、
 *      读到"回滚前留了证"也不知道那份 patch **还在不在** —— 那正是 §N47 的纪律
 *      （"说留了证却不看文件在不在 = 假话"）在**第二个视图**上重演。
 *   ⇒ 事实在这里算一次，人看 / 机器读两面都从这里取（`exists` 已经过真实 fs 判定，
 *     机器面不必再猜"该信台账还是信磁盘"）。 */
/** 并发留证（`loop_log.json.conflict-*`）的**事实**：几份、里面**停着几轮**、有没有读不出来的。
 *   ★ N77：此前只数**文件个数** ⇒ 读者不知道"台账因此缺了几轮"，也不知道某一份是**坏 JSON**
 *   （那时它的轮数无从可知，但文件本身还在）。这三件事由这里算一次，两个视图与 `attention` 共用。
 *   ★ N79：还要给出**轮号**与**撞号**——"要并回时是安全追加还是必须重新编号"全看这个：
 *   实测（2026-09-27，8 个并发进程）**所有实例算出的轮号都是 n=1** ⇒ 直接追加会造出重复轮号
 *   （N50 的毒：台账里分不清哪条是哪一轮、`cleanup` 的孤儿判定也跟着糊）。`rounds` 给台账现存轮次时才算撞号。 */
function conflictFacts(dir, rounds) {
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => /^loop_log\.json\.conflict-/.test(f)).sort(); } catch (e) { return { files: [], rounds: 0, unreadable: [], newest: null, numbers: [], collisions: [] }; }
  let parked = 0; const unreadable = [], nums = [];
  files.forEach(f => {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
      if (Array.isArray(j.rounds)) {
        parked += j.rounds.length;
        j.rounds.forEach(r => { const v = roundNo(r); if (v != null) nums.push(v); });
      }
    } catch (e) { unreadable.push(f); }
  });
  const have = new Set((rounds || []).map(roundNo).filter(v => v != null));
  const numbers = Array.from(new Set(nums)).sort((a, b) => a - b);
  return { files: files, rounds: parked, unreadable: unreadable, newest: files.length ? files[files.length - 1] : null,
    numbers: numbers, collisions: numbers.filter(v => have.has(v)) };
}
/** 等着的动作（`pending`/`deferred`）：**窗口 = 最近 10 轮**，与 `attentionItems()` 和 `--status` 的表格同窗。
 *   ★ N64：`action` 缺失时给**空串**（不是 `undefined`）—— `JSON.stringify` 会把 `undefined` 的键**整个丢掉**，
 *   于是机器面读到"一个没有名字的等待"，人看的那面印 `→ undefined：（未登记，无命令）`（实测探针 L4）。
 *   ★ N105：分类（`clock`＝在等收盘、会自己好 vs 其余＝要人决定）**不在本函数里判** —— 它调
 *   `loop_ledger.waitItems()`（唯一实现），两面才不会各说各话。 */
function waitFacts(led) {
  const wq = require("../src/core/loop_ledger.js").waitItems(led, {});
  const sh = x => ({ n: x.n, action: x.action, step: x.step || null, topic: x.topic || null, detail: x.detail, wait: x.wait, stuck: !!x.stuck });
  /* ★ N237：`stuck` 原样带给两面 —— `--status --json` 的 `waitsClockStuck` 与 `--status` 人看面同源。 */
  return { human: wq.human.map(sh), clock: wq.clock.map(sh), stuck: wq.stuck || [] };
}
/** 机器面里的轮号一律**数字或 `null`**：实测 `n: "3"`（字符串）会原样进 JSON ⇒ 下游 `n + 1` 得到 `"31"`（静默错算）。 */
function roundNo(r) { const v = r && r.n; if (typeof v === "number" && isFinite(v)) return v; return /^\d+$/.test(String(v == null ? "" : v)) ? Number(v) : null; }
/* ★ N125：**折叠逐字相同的判据**（预览专用，不改台账）—— 老记录里同一条 issue 可能被**逐动作**各记一行
 *   （实测第 31 轮：14 条里 6 条是 `issue 消失：chain.step-lag`，逐字相同），而 `--status` 的预览只有 3 个名额
 *   ⇒ 不折叠的话名额全被同一句话占掉、真正有信息的「产物前进：xxx」挤不进来。源码侧的归组是 N125 的另一半
 *   （`loop_verify.verifyData` 现在按 issue 归组）—— 这一份是为了**已经写在盘上的老记录**（改不了历史）。 */
function foldChecks(fs) {
  const seen = {}, out = [];
  (fs || []).forEach(c => {
    const k = String(c && c.name || "") + "\u0000" + String(c && c.detail || "");
    if (seen[k] != null) { out[seen[k]].same++; return; }
    seen[k] = out.length;
    out.push({ name: String(c && c.name || "?"), hard: !!(c && c.hard), detail: String(c && c.detail || ""), same: 1 });
  });
  return out;
}
/** 回滚留证：`ok:false` 的轮次**没有副本**；`ok:true` 的轮次按"台账记的路径 → 数据根下同名文件"逐条真看磁盘。
 *   `patch` 一律给出**可用于 `git apply` 的路径**：还在就是解析出来的那个，不在就是台账记的那个（别让人照着一个不存在的路径敲）。 */
function rollbackFacts(dir, rounds) {
  return (rounds || []).filter(r => r.botched).map(r => {
    const base = { n: roundNo(r), bytes: r.botched.bytes || 0, untracked: r.botched.untracked || 0 };
    if (!r.botched.ok) return Object.assign(base, { ok: false, patch: null, exists: false, error: String(r.botched.error || "") });
    const p = String(r.botched.patch || ""), alt = path.join(dir, "loop_botched", path.basename(p));
    const here = !p ? null : (fs.existsSync(p) ? p : (fs.existsSync(alt) ? alt : null));
    return Object.assign(base, { ok: true, patch: here || p, exists: !!here, error: null });
  });
}
/** ★ N65：证据包在不在（`loop_briefs/round-N.md`）—— 台账里**每一轮**都记着它的路径，
 *   而它是那一轮**唯一、不可重生成**的诊断证据（`cleanup.js` 只报"孤儿"= 台账里没有的那些，**这个方向没人看**）。 */
function briefFacts(dir, rounds) { return require("../src/core/loop_ledger.js").briefFacts(dir, rounds); }
/** ★ N100：**交易日历**（唯一真相源 `shared/trading_days.js`，只读文件头）—— 给"该跑的那天没跑"那条判据用。
 *  返回 `{dates, last}`，其中 `last` = **知识边界**（"哪一天之后的交易日判不了"）。它的**唯一实现**在
 *  `loop_ledger.calBoundary()` 里（口径：max(日历最后一天, `gen` 那天)）—— 那里有注释解释为什么不能只取
 *  "日历最后一天"。读不到（文件缺 / 解析不到 / 太短）⇒ 返回 `null` ⇒ 那条判据**不报**（宁可不判，不许误判）。 */
function tradingCal(o) {
  try {
    const TD = require("../src/shared/trading_days.js");
    const c = TD.load(false, o.dir), cal = TD.dates(o.dir);
    if (!cal || !cal.length) return null;
    const last = require("../src/core/loop_ledger.js").calBoundary({ dates: cal, gen: c && c.gen });
    return { dates: cal, last: last };
  } catch (e) { return null; }
}
/* ★ N271：**最近一次链跑**的事实（唯一实现：两个面共用）—— 数据根里那份 `chain_last_run.json`（N269 起 `close_chain.run()` 落盘）。
 *   为什么需要它：`--status` 此前只能从产物 mtime 猜"链跑过没有"，答不出"跑成什么样"（几个步骤真跑了 / 跳过与失败的是哪些）。
 *   ⚠ `steps/total` 是**必须**的一格：CLI 的 `--only=X` 也是一次链跑，但它只覆盖 X 一步 —— 不报覆盖数就会把
 *   "单步手跑"读成"整条链刚跑过"。三态照旧分开：没有记录（≠ 没跑过）/ 读不到（判不了）/ 有记录。 */
function chainRunFacts(dir) {
  const total = (() => { try { return require("../src/server/close_chain.js").KEYS.length; } catch (e) { return null; } })();
  const rl = require("../src/core/chain_run_log.js").read(dir);
  const base = { exists: rl.exists, error: rl.error || null, at: rl.at || null, label: rl.label || null, counts: rl.counts || null, steps: 0, total: total, failed: [], skipped: [] };
  if (!rl.exists || rl.error) return base;
  const res = rl.results || [];
  return Object.assign(base, { steps: res.length,
    failed: res.filter(x => x && x.status === "error").map(x => x.key),
    skipped: res.filter(x => x && x.status === "skipped").map(x => x.key) });
}

/* ★ N60：`--status --json` —— **给脚本/运维 agent 的那一面**（此前 `--json` 被静默忽略，照样印人看的表）。
 *   它只是同一批纯函数（`loadLedger` / `attentionItems` / `repeats`）的**第二个视图**，所以不碰 `showStatus`：
 *   那边的分支/顺序（尤其"空台账先返回"那条，见 §N59）一行都不动。
 *   `needsHuman` = `attention` 非空 —— 就是"要不要人来看"的机器可读版；⚠ 它**只看台账**，数据面另跑 `--dry`。 */
function statusJson(o) {
  const core = require("../src/core/loop_core.js");
  const led = core.loadLedger(o.dir, { readOnly: true });   /* ★ N81：`--status` 是**看**台账 ⇒ 不许动文件（含 A13/N31 的改名/另存） */
  const cf = conflictFacts(o.dir, led.rounds);
  const rep = require("../src/core/loop_diag.js").repeats(null, { ledger: led });
  const tradingCal0 = tradingCal(o);   /* ★ N100：日历（唯一真相源）—— 判"该跑的那天没跑"，读不到就不报 */
  const rbFacts = rollbackFacts(o.dir, led.rounds);   /* ★ N67：留证事实只算一次，聚合那句与明细那段共用 */
  /* ★ N74：**这份台账是不是在这个数据根上跑出来的**（轮次里记着当时的 `dir`）—— 事实给一次，两面共用。 */
  const rmF = require("../src/core/loop_ledger.js").rootMismatch(led.rounds, o.dir);
  /* ★ N98：**"这份台账是不是当前数据根跑的"的覆盖率** —— `rootMismatch` 只在**发现不一致**时说话，
   *   于是 `null` 同时代表"都核过了、对得上"与"**一轮都没记 dir，根本判不了**"（实测 12 轮全无 dir 的台账
   *   在两面上与"就是这份跑的"一模一样）。载荷里补一格只说覆盖率的事实。 */
  const rdF = require("../src/core/loop_ledger.js").rootDirFacts(led.rounds, o.dir);
  /* ★ N90：**证据包缺失也要进聚合**（`attention`/`needsHuman`）—— N65 只把它放进了载荷与明细行，
   *   于是 agent 只读 `needsHuman` 时那一格是 `false`（实测：记录指向不存在的 brief ⇒ `briefs.missing` 有、
   *   `attention:[]`、`needsHuman:false`）⇒ "唯一且不可重生成的证据没了"被读成"没人需要看"。
   *   ⚠ 聚合只收**台账里记了路径**（`recorded`）而文件不在的那些 —— 老轮次**根本没有** `brief` 字段、
   *   按命名约定去猜出来的"缺"是**老轮次**（§N84 的读法），把它算成"证据丢了"会让所有老台账
   *   永久报警（N58 的窗口教训）。载荷里仍然两个都报，并用 `recorded` 标出来路。 */
  const bfF = briefFacts(o.dir, led.rounds);
  /* ★ N91：**台账自身的毛病**（损坏 / 形状不对）也要进聚合 —— 否则"损坏"会被聚合面说成"循环从没跑过 / 数据根指错了"
   *   （实测），而 `badRounds` 干脆没有任何聚合条。 */
  const troubleF = { unreadable: led.readError || null, corrupt: led.quarantined ? ("已留证改名 " + path.basename(led.quarantined)) : (led.quarantinePending ? "只读命令没动文件；真跑会改名留证" : (led.quarantineError || led.error || null)), badRounds: led.badRounds, shapeEvidence: led.shapeEvidence };
  const lkF0 = lockFacts(o.dir);   /* ★ N258：**先算**（聚合面要用它 —— 锁读不到 ⇒ 每一次真跑都会被拒） */
  const attention = require("../src/core/loop_ledger.js").attentionItems(led, { lockUnreadable: lkF0.unreadable ? lkF0.error : null, conflictCount: cf.files.length, conflictRounds: cf.rounds, conflictUnreadable: cf.unreadable.length, conflictCollisions: cf.collisions.length, repeats: rep, rollback: rbFacts, startBlocked: require("../src/core/loop_ledger.js").startBlockedFacts(led), now: Date.now(), rootMismatch: rmF, tradingDates: (tradingCal0||{}).dates, calendarLast: (tradingCal0||{}).last, briefsMissing: bfF.filter(f => f.recorded && !f.exists).map(f => f.label), ledgerTrouble: troubleF, dir: o.dir });
  /* ★ N105：`waits` = **要人决定**的等待（`wait` 原样带出：`gate`/`agent`/`null`＝老记录没分类）；
   *   `waitsClock` = **在等（会自己好的）时钟**的（步骤守卫放行如未到收盘 / **本轮预算不足 ⇒ 等下一轮**）—— 会自己好，所以**不进 `attention`/`needsHuman`**，
   *   但机器面必须看得到它（"不报警"≠"藏起来"）。分界由 `loop_ledger.waitItems()` 唯一实现。 */
  const wq = waitFacts(led);
  const waits = wq.human.map(x => ({ round: roundNo(x), action: x.action, step: x.step, topic: x.topic || null, detail: x.detail.slice(0, 200), wait: x.wait }));
  /* ★ N237：clock 条目多带 `step`（结构性字段，来自记录里的 `args.step`）与 `stuck`（这一条已被证据否证
   *   「会自己好」）—— 逐条带出，下游不必去解析 `detail` 里的散文找是哪一步。
   *   ★ N280：`topic` 也要带（`agent.dossier` 的同一动作可以有多个主题；不带 ⇒ 下游只看到"一个动作在等"）。 */
  const waitsClock = wq.clock.map(x => ({ round: roundNo(x), action: x.action, step: x.step, topic: x.topic || null, detail: x.detail.slice(0, 200), wait: x.wait, stuck: x.stuck }));
  const waitsClockStuck = (wq.stuck || []).map(s => ({ kind: s.kind, action: s.action, step: s.step, rounds: s.rounds,
    firstAt: s.firstAt || null, lastAt: s.lastAt || null, hours: s.hours, detail: s.detail.slice(0, 200) }));
  const last = led.rounds[led.rounds.length - 1] || null;
  const briefs = briefFacts(o.dir, led.rounds);
  /* ★ N144：数据根留证的**存量**（隔离副本 / 形状留证 / 中间文件 / 并发留证 / 锁）—— 与 `--status` 人看面同源。 */
  const evF = require("../src/core/loop_ledger.js").rootEvidenceFacts(o.dir);
  console.log(JSON.stringify({
    ledger: core.ledgerPath(o.dir), rounds: led.rounds.length, firstRound: led.firstRound || null, detailFrom: led.detailFrom || null,
    fieldFrom: led.fieldFrom || null,   /* ★ N84：每个字段"自第几轮起才有" ⇒ 老轮次缺字段不再被读成"写失败/false" */
    quarantined: led.quarantined || null, quarantineError: led.quarantineError || null, quarantinePending: led.quarantinePending || null,
    shapeEvidencePending: led.shapeEvidencePending === true, badRounds: led.badRounds || 0, conflicts: cf.files,
    /* ★ N77：并发留证的**规模**（几份、里面停着几轮、有没有坏 JSON）—— "台账因此缺了几轮"必须能直接读到。 */
    parkedRounds: cf.rounds, unreadableConflicts: cf.unreadable, parkedNumbers: cf.numbers, collisionNumbers: cf.collisions,
    /* ★ N144：数据根里那几类**环路留证**的存量（含老的）—— 此前只有"这一次读到损坏/撞车"才点名，
     *   老的留着再没人提（`--status` 与 `cleanup.js` 一个字都没有）。只报，**不进 `attention`/`needsHuman`**。 */
    rootEvidence: evF,
    /* ★ N63：留证事实（原件路径 / 台账读不出来的原因 / 回滚副本在不在 / 台账没写成的轮号）——
     *   此前机器面一件都没有，agent 只能看到"有 3 轮回滚留了证"这种**没有下一步**的句子。
     *   `ledgerNotWritten` 与表格、`attentionItems()` **同窗**（最近 10 轮），不是"全台账"：
     *   窗口外那 190 轮的老失败在台账里仍然查得到，但不该让这一行**永远在报警**（见 §N58）。 */
    shapeEvidence: led.shapeEvidence || null, shapeEvidenceFresh: led.shapeEvidenceFresh === true, shapeEvidenceError: led.shapeEvidenceError || null, ledgerError: led.error || (led.readError ? ("台账读不到（" + led.readError + "）") : null),
    rootMismatch: rmF, rootDirs: rdF,
    rollback: rbFacts,
    /* ★ N271：**最近一次链跑**（数据根里的 `chain_last_run.json`，N269 起由 `close_chain.run()` 落盘）——
     *   运维的第一页此前答不出"链最近跑了吗、跑成什么样"（只能从产物 mtime 猜）。⚠ 三条纪律：
     *   ① **单步跑不许冒充整条链**（CLI 的 `--only=X` 同样是一次链跑，但只覆盖 X 一步）⇒ 报 `steps/total`；
     *   ② 三态分开：**没有记录**（`exists:false`，≠ 没跑过）/ **读不到**（`error` 非空 ⇒ 判不了）/ 有记录；
     *   ③ 失败与跳过的步骤**逐个点名**（最多 5 个），不只印计数。 */
    chainRun: chainRunFacts(o.dir),
    revertedNoEvidence: led.rounds.filter(r => r.git && r.git.reverted && !r.botched).length,
    /* ★ N124：**轮号**也要给 —— 那一（几）轮常常在"最近 10 轮"窗口**之外**，聚合面因此一句都不说
     *   （§N58 的窗口纪律，见 `test_loop_cleanup.js` §N93 那张表把它**有意**排除在外），而载荷此前只有个计数
     *   ⇒ 只读 JSON 的 agent 只能猜"是新出的还是 §N43 之前的老账"。与上面那个计数**同源、同口径**（全台账）。 */
    revertedNoEvidenceRounds: led.rounds.filter(r => r.git && r.git.reverted && !r.botched).map(roundNo),
    ledgerNotWritten: led.rounds.slice(-10).filter(r => r.ledger && r.ledger.ok === false).map(roundNo),
    /* ★ N112：最近 10 轮里**并回**过的轮次（撞车后改号并入台账）—— 并发这件事不再只体现为"侧文件"，
     *   所以机器面也要能读到它（`mergedRounds[].renumberedFrom` 是"这一轮原本叫几号"）。 */
    mergedRounds: led.rounds.slice(-10).filter(r => r.ledger && r.ledger.merged)
      .map(r => ({ n: roundNo(r), alien: (r.ledger.merged.alien || []), added: r.ledger.merged.added || 0, renumbered: r.ledger.merged.renumbered || [] })),
    briefNotWritten: led.rounds.slice(-10).filter(r => r.briefWrite && r.briefWrite.ok === false).map(roundNo),
    /* ★ N125：**未过验证的轮次为什么没过** —— 聚合面点名了"最近第 N 轮"，但原因此前只在 `loop_log.json` 的原文里
     *   （实测第 96 轮我为了搞清第 31 轮 failed 只能去读台账文件）。这里把每轮的**失败判据**（≤5 条）原样透出，
     *   `checks:null` = 那一轮**没留下**判据明细（`unsafe` 那类就是如此），不是"没有失败"。同窗（最近 10 轮）。 */
    failedRounds: led.rounds.slice(-10).filter(r => r.phase === "failed" || r.phase === "unsafe").map(r => {
      const v = r.verify || {}, cs = Array.isArray(v.checks) ? v.checks : null, fs = cs ? cs.filter(c => !c.ok) : null;
      const folded = fs ? foldChecks(fs) : null, rest = folded ? folded.slice(5) : null;
      /* ★ N264：**截断必须自己说出来** —— `checks` 一直只列前 5 个（折叠后），而 `failedCount` 是**原始**条数
       *   ⇒ 实测真台账第 31 轮：原始 12 条、折叠后 **7 个不同**判据、这里只列 5 个 ⇒ 被丢掉的
       *   `产物前进：sentiment` / `产物前进：cyq` **在机器面上不存在**，读者连"少了 2 个"都读不出来。
       *   ⇒ 加一格 `checksNote`：被截断时**报数 + 点名**（最多 5 个），没截断就是 `null`（不印噪声）。 */
      return { n: roundNo(r), phase: r.phase || null, level: v.level || null, codeOk: v.codeOk === undefined ? null : v.codeOk, dataOk: v.dataOk === undefined ? null : v.dataOk,
        failedCount: fs ? fs.length : null,
        checksNote: (rest && rest.length) ? "⚠ 折叠后共 " + folded.length + " 个**不同**的失败判据，这里列 5 个 ⇒ 另有 " + rest.length + " 个未列出：" + rest.slice(0, 5).map(c => c.name).join("、") + (rest.length > 5 ? " 等 " + rest.length + " 个" : "") : null,
        checks: folded ? folded.slice(0, 5).map(c => ({ name: c.name, hard: c.hard, same: c.same, detail: c.detail.slice(0, 200) })) : null };
    }),
    /* ★ N94：**"连续 ≥3 轮未消"到底是哪几项** —— 人看那一面（`showStatus`）列了 id 与连续轮数，
     *   而机器面此前只有 `attention` 里那句**汇总**（「N 项连续 ≥3 轮未消」，**不点名**）⇒
     *   只读 JSON 的 agent 知道"有条数"却不知道是**哪个** issue 在反复报警，也就无法回答
     *   "该不该重打同一轮"（那句警告的全部用意）。同一份 `repeats()`（`loop_diag` 是唯一实现）
     *   原样透出，不另算口径：两项一面。 */
    repeats: rep.map(x => ({ id: x.id, rounds: x.rounds, attempted: x.attempted, actionIds: x.actionIds })),
    briefs: { checked: briefs.length, missing: briefs.filter(f => !f.exists).map(f => ({ n: f.n, label: f.label, path: f.path, recorded: f.recorded })) },
    lastRound: last ? { n: roundNo(last), at: last.at || null, phase: last.phase || null } : null,
    /* ★ N156：**计划账**（"最近一轮本来能做多少、被谁挡下"）—— N148/N149/N151 把这些字段写进了记录、
     *   N150 交给了证据包、N155 进了人看面，而**机器面此前没有**（`lastRound` 只有 `n/at/phase`，
     *   `rounds` 还是**计数**）⇒ 只读 JSON 的 agent 看见「动作 0」也读不到"全量 13 条被 `--skip` 砍了"。
     *   ⚠ 与人看那一行**同源**（`loop_ledger.planAccount()` 是唯一实现）；缺失一律 `null`（**不是 0**），
     *   `fieldFrom` = `planAll` 自第几轮起才有（`null` = 本台账一轮都没有）；这几个数**不许相加**去凑全量。 */
    planAccount: require("../src/core/loop_ledger.js").planAccount(led),
    /* ★ N127：并发锁（只看不取）。`alive:null` = **判不了** pid 死活（≠ 没人跑）。 */
    lock: lkF0,
    waits: waits, waitsClock: waitsClock, waitsClockStuck: waitsClockStuck, attention: attention, needsHuman: attention.length > 0,
    note: "口径索引（**每个键都在这里点过名**，见 docs/LoopEngineering方案.md §七 的键契约）："
      + "`rounds`/`firstRound`/`detailFrom`/`fieldFrom`/`badRounds`/`lastRound` = 台账头与全台账；"
      + "`quarantined`/`quarantineError`/`quarantinePending`/`shapeEvidence`/`shapeEvidenceFresh`/`shapeEvidenceError`/`shapeEvidencePending`/`ledgerError` = 本次读盘看到的状态（只读命令不会去写，pending 就是「真跑会做」）；"
      + "`conflicts`/`parkedRounds`/`unreadableConflicts`/`parkedNumbers`/`collisionNumbers`/`rootEvidence` = 数据根里的留证存量：前五个只数**并发留证**（`.conflict-*`），`rootEvidence` 是**五类**（`corrupt`/`shape`/`tmp`/`conflict`/`lock`）的清单 + 每类条数 —— 它**不进 `attention`、不改 `needsHuman`**（老现场不该每轮喊人）；"
      + "`rollback`/`revertedNoEvidence`/`revertedNoEvidenceRounds`/`briefs`/`rootMismatch` = 全台账逐轮核对（`revertedNoEvidenceRounds` = 那几轮的**轮号**：它们在「最近 10 轮」之外时聚合面不会提，只在 `--status` 明细里出现；`rootMismatch` 只算记了 `dir` 的轮次；`rootDirs` 是那个覆盖率的**分子/分母** —— 它 `allUncheckable` 时 `rootMismatch` 会是 null，那是「**判不了**」不是「一致」）；"
      + "`ledgerNotWritten`/`briefNotWritten`/`waits`/`waitsClock`/`waitsClockStuck`/`repeats`/`mergedRounds`/`failedRounds` = **最近 10 轮**（`waits` 只装**要人决定**的等待，「在等步骤守卫放行（未到收盘）」那类在 `waitsClock` 里、**不算需要人工确认**；★ N237：**但「会自己好」要有证据** —— 同一件「动作 + 步骤」被 clock 挡下 ≥2 轮、跨 ≥12 小时、期间一次都没跑成、**且最近一轮仍在等** ⇒ 进 `waitsClockStuck`（`{kind, action, step, rounds, firstAt, lastAt, hours, detail}`）**并进 `attention`**（`waitsClock[i].stuck` 也逐条标出），那一类**不会自己好**：环路不是定时器，没人在这段时间跑它就一直等下去 ⇒ 去它自己的窗口内真跑一轮；`mergedRounds` = 撞车后**并回**过的轮次，含 `alien`/`add`/`renumbered`；`repeats` 的 id 与连续轮数由 `loop_diag.repeats()` 唯一实现给出（★ N239：每项还带 `attempted` = 窗口里这条的候选动作**真跑过**没有：`false` = 有候选动作但**一次都没执行**（全是 pending/deferred）⇒ 两个面说「**没有**自动修复」而不是「自动修复无效」；`null` = **判不了**（老记录没有 `issueDetail.actionIds`）⇒ 照旧说老话，不猜；`actionIds` = 候选动作 id）；`flow.carried`/`flow.missing-*` 这类**常态**项在其中，是「自动修复已证明无效」的判据；`failedRounds` = `failed`/`unsafe` 的那些轮**为什么没过**：`codeOk`/`dataOk` 分档 + **失败判据**（`checks` ≤5 条；`checks:null` = 那一轮**没留下**判据明细，不是「没有失败」））；"
      + "`planAccount` = **最近一轮的计划账**（N156，与人看面那一行**同源**，`loop_ledger.planAccount()` 是唯一实现）：`{recorded, fieldFrom, planAll, planned, droppedByFocus, droppedBySkip, droppedByDirty, droppedGitUnsafe, droppedFreshHealth}` —— 缺失一律 `null`（**不是 0**：这三个字段 N148/N149/N151 才进记录），`fieldFrom` = `planAll` **自第几轮起才有**（`null` = 本台账一轮都没有），`recorded:false` = 那一轮没记这三件新事；⚠ 这几个数**各自独立统计、不许相加**去凑 `planAll`（`--focus` 与 `--skip` 同时生效时被两者同时挡下的动作两边都不算）；⚠ **N157 之前**的轮次里 `droppedByDirty` 与 `droppedGitUnsafe` 可能**同值**（旧实现把同一个动作同时推进这两列，git 明明读得到也写 `droppedGitUnsafe`）⇒ 读历史轮次时以 `droppedByDirty` 为准；"
      + "`rootDirs` = 「这份台账是不是当前数据根跑的」的**覆盖率**（`allUncheckable` 为真时 `rootMismatch` 是 null，那是「判不了」不是「一致」）；"
      + "`attention`/`needsHuman` **只看台账**（相位/写失败那几条同样走 10 轮窗口）；数据面请另跑 `--dry` 看诊断；"
      + "`lock` = 数据根里的并发锁（N127）：`exists` 为假 = 现在没有实例在跑；`alive:null` = **判不了** pid 死活（≠ 没人跑）；`unreadable:true` = 锁文件读不出来（判不了就不动，要人看）；" + "★ N228：`liveness = {bucket,ageMs,text}` 是**心跳分档**（`fresh` / `stale` / `unknown`）—— `alive:true` **不等于**「有人正在跑」（pid 会被复用）；"
      + "`chainRun` = **最近一次链跑**（★ N271，`chain_run_log` 是唯一实现）：`{exists,error,at,label,counts,steps,total,failed[],skipped[]}` —— ⚠ `steps/total` **必须读**：CLI 的 `--only=X` 同样是一次链跑、却只覆盖一步；`exists:false` = **没有记录**（**不是**「没跑过」）/ `error` 非空 = **判不了**（读不到或解析失败）"
  }, null, 2));
  return EXIT.OK;
}
function showStatus(o) {
  const core = require("../src/core/loop_core.js");
  const led = core.loadLedger(o.dir, { readOnly: true });   /* ★ N81：`--status` 是**看**台账 ⇒ 不许动文件（含 A13/N31 的改名/另存） */
  /* ★ 说清"看到的是几轮"：旧输出只有"共 N 轮"，而下面只打**尾部 10 行** ——
   *   2026-09-27 运维自检就因为这一句把「failed 6 条」读成了「4 条」。 */
  const shown = led.rounds.length > 10 ? "下表只显示最后 10 轮，全量请读文件" : "下表全部 " + led.rounds.length + " 轮";
  console.log("台账：" + core.ledgerPath(o.dir) + "（共 " + led.rounds.length + " 轮" +
    (led.firstRound && led.firstRound > 1 ? "，现存第 " + led.firstRound + " 轮起（上限裁过）" : "") + "；" + shown + "）");
  /* ★ N127：**并发锁**也要看得见（沉默读起来是"没查"）。⚠ 只说**事实**：pid 死活的判不了照样写"判不了"。 */
  const lkF = lockFacts(o.dir);
  if (lkF.unreadable) console.log("  ⚠ 并发锁：" + lkF.error + "（**判不了**谁在用 ⇒ 真跑会拒绝开跑，要人确认后用 `--break-lock`）");   /* ★ N258：这一档要排在"没有"之前（`exists:null` 也是 falsy，旧顺序会把它印成「没有」） */
  else if (!lkF.exists) console.log("  · 并发锁：**没有**（此刻没有实例在持有这把锁）");
  else {
    /* ★ N228：`alive === true` **不等于**"有人正在跑"（pid 会被复用 / 卡死的实例也占着 pid）—— 与 N227 的
     *   **拒绝理由**用同一份 `livenessOf()` 分档说清楚，别让两个面对同一把锁各说各话。 */
    const lv = lkF.liveness || { bucket: "unknown", text: "读不出来" };
    const head = lv.bucket === "fresh" ? "**有人正在跑**（心跳 " + lv.text + "）"
      : lv.bucket === "stale" ? "**判不了它还在不在跑** —— pid 仍占着，但**心跳已停 " + lv.text + "**（阈值 2 小时；可能卡死、也可能那个 pid 已被别的进程复用）"
        : "**判不了它还在不在跑** —— pid 仍占着，但**心跳读不出来**";
    console.log("  ⚠ 并发锁：" + head + "（" + lkF.text + "）" +
      (lkF.alive === true ? (lv.bucket === "fresh" ? " —— pid 还活着 ⇒ 真跑会被挡（退出码 4）" : " —— 真跑会被挡（退出码 4）；确认没人在跑之后用 `--break-lock` 显式接管")
        : lkF.alive === false ? " —— ⚠ **pid 已不在** ⇒ 下一轮真跑会自动接手并记进台账" : " —— 判不了 pid 死活 ⇒ 真跑会拒绝（要人看）"));
  }
  /* ★ N51：台账有 `LEDGER_CAP`（200）轮上限 ⇒ **"共 200 轮"不是全部历史**。旧输出里没有任何痕迹，
   *   读者只能以为这个台账一共就跑了 200 轮；而更早轮次的记录只剩 `data/loop_briefs/round-N.md`
   *   —— 那正是 `cleanup.js` 当"孤儿"看、可以用显式档位删掉的那批 ⇒ 不说明就可能**默默删掉唯一证据**。 */
  if (led.firstRound && led.firstRound > 1) console.log("  ⚠ 台账有 " + core.LEDGER_CAP + " 轮上限：**最早的 1.." + (led.firstRound - 1) + " 轮已被裁掉**" +
    "（现存从第 " + led.firstRound + " 轮起）。那些轮次的记录只剩 `data/loop_briefs/round-N.md` —— " +
    "`cleanup.js` 会把它们当**孤儿**（要删得显式 `--only=briefs --days=N --apply`）⇒ 删之前先想清楚。");
  if (led.quarantined) console.log("  ⚠ 上一份台账损坏，已留证改名：" + path.basename(led.quarantined));
  /* ★ N71：改名**失败**时旧实现一个字都不说（`quarantined` 那次会谎报、这条分支根本没有）——
   *   而"台账损坏 + 没有留证 + 原件还在原地 + 本轮从空台账开始"比"已留证"更需要人看。
   *   ★ N81：`--status`/`--dry` 是**只读**命令 ⇒ 改成"没动文件 + 真跑会改名留证"（不许替人做写操作）。 */
  else if (led.quarantinePending) console.log("  ⚠ 上一份台账损坏；**只读命令没动文件**（真跑会把它改名为 " + path.basename(led.quarantinePending) +
    " 留证，然后从空台账开始）⇒ 想看诊断请用真跑，或先手动备份这份 " + core.LEDGER_NAME);
  else if (led.quarantineError) console.log("  ⚠ 上一份台账损坏且**留证失败**（" + led.quarantineError + "）：原件仍在 " +
    core.LEDGER_NAME + "（没被搬走）⇒ 本轮从空台账开始，请人工处理（别以为历史已经存好了）");
  /* ★ N31：形状不对的轮次**要报出来**（旧行为：`(r.issues || []).forEach` 抛 TypeError ⇒ 退出码 3、只剩一段栈）
   *   ★ N72：另存这件事必须**说准** —— 失败（原件没留下）/ 用的是早先那份（不是这一份）/ 本轮新存，三种情形读者要能分辨。 */
  if (led.badRounds) console.log("  ⚠ 台账里有 " + led.badRounds + " 轮**形状不对**（`issues`/`executed` 不是数组）⇒ 已按最小骨架读" +
    (led.shapeEvidence
      ? "，原件另存 " + path.basename(led.shapeEvidence) + (led.shapeEvidenceFresh ? "（**与当前台账逐字节相同** ⇒ 就是这一份）"
        : "，⚠ 但那是**早先**留下的那份副本、**不是这一份**台账（§N31 只存第一次）⇒ 想要这一份的原件请先自己备份")
      : (led.shapeEvidencePending ? "，**只读命令没另存**（真跑会另存 " + path.basename(String(led.shapeEvidence || "loop_log.json.shapes-bad")) +
        "，那份才是这一份台账的原件）" : "，⚠ **另存也没成功**（" + (led.shapeEvidenceError || "原因未知") + "）⇒ 这一份的原件**没留下**，别再动它")) +
    "；请人工看一眼这份台账");
  /* ★ 下游（含人）读一个数就知道"结构化字段从哪轮起可信"，不必逐轮判 `Array.isArray`。
   *   空串不代表这轮没问题：老轮次**就是没有**该字段，别把缺失当成"0 条"。 */
  if (led.detailFrom) console.log("  `issueDetail` 自第 " + led.detailFrom + " 轮起每轮都有（更早的轮次只当 id 数组用）");
  if (led.readError) console.log("  ⚠ 台账**读不到**：" + led.readError + " ⇒ 下面「共 0 轮」**不代表循环没跑过**（别据此重跑或改数据根）：先看这个路径是不是个目录、或权限够不够");
  if (!led.rounds.length) { console.log(led.readError ? "  （**读不出轮次 ≠ 没跑过** —— 上面那条就是原因）" : "  （空：还没跑过任何一轮）"); return EXIT.OK; }
  /* ★ N58：**先把"要不要人看"摆出来** —— 这一页此前列了一堆事实（failed / 回滚留证 / 并发留证 / 一直没跑 /
   *   连续未消），但"**我到底要不要动手**"这个第一问题没有答案。聚合逻辑在 `loop_ledger.attentionItems()`
   *   （纯函数、可单测：只搬运台账里已记的事实，**相位/写失败只数最近 10 轮**，免得老失败永久报警），
   *   这里只是给它补上两个"要读盘/要唯一实现"的入参，再照实报"最近一轮到现在多久"。
   *   ⚠ **必须在"空台账就返回"之后**（N59）：这段要读 `rounds[length-1].at`，排在前面时
   *   `--status --dir=<空目录>` 会 `TypeError: … reading 'at'` ⇒ **退出码 3**（而 `node --check` 是绿的）。 */
  const cf = conflictFacts(o.dir, led.rounds);
  const rep = require("../src/core/loop_diag.js").repeats(null, { ledger: led });
  /* ★ N67：留证事实要**先算**（聚合那句与下面的明细共用同一份；此前明细在聚合之后才算 ⇒
   *   聚合只能按台账字段猜"活还在"，实测 3 轮夹具里 2/3 是假的）。 */
  const rbFacts = rollbackFacts(o.dir, led.rounds);
  const bf = briefFacts(o.dir, led.rounds);   /* ★ N90：证据包事实也要**先算**（聚合面与下面的明细行共用同一份） */
  const troubleH = { unreadable: led.readError || null, corrupt: led.quarantined ? ("已留证改名 " + path.basename(led.quarantined)) : (led.quarantinePending ? "只读命令没动文件；真跑会改名留证" : (led.quarantineError || led.error || null)), badRounds: led.badRounds, shapeEvidence: led.shapeEvidence };
  const need = require("../src/core/loop_ledger.js").attentionItems(led, { lockUnreadable: lkF.unreadable ? lkF.error : null, conflictCount: cf.files.length, conflictRounds: cf.rounds, conflictUnreadable: cf.unreadable.length, conflictCollisions: cf.collisions.length, repeats: rep, rollback: rbFacts, startBlocked: require("../src/core/loop_ledger.js").startBlockedFacts(led), now: Date.now(), tradingDates: (tradingCal(o)||{}).dates, calendarLast: (tradingCal(o)||{}).last, rootMismatch: require("../src/core/loop_ledger.js").rootMismatch(led.rounds, o.dir), rootDirFacts: require("../src/core/loop_ledger.js").rootDirFacts(led.rounds, o.dir), briefsMissing: bf.filter(f => f.recorded && !f.exists).map(f => f.label), ledgerTrouble: troubleH, dir: o.dir });
  const lastR = led.rounds[led.rounds.length - 1], lastMs = Date.parse(String(lastR.at || ""));
  /* ★ N64：**未来时间戳不许印成负数年龄**。实测（探针 L3，`at` 超前一年）人看的那页写着
   *   「最近一轮：第 1 轮，**-2284.9 小时前**」—— 对着这句话读不出"到底什么时候跑的"：
   *   多半是**台账来自另一台时钟不一致的机器**（或备份还原），而这恰好是运维第一眼要判的事。 */
  const ageText = !isFinite(lastMs) ? "时间读不出来" : (function () {
    const h = (Date.now() - lastMs) / 3600000, fmt = (x) => (x >= 48 ? (x / 24).toFixed(1) + " 天" : x.toFixed(1) + " 小时");
    return h < 0 ? "**时间在未来**（超前 " + fmt(-h) + "，多半是机器时钟不一致）" : fmt(h) + "前";
  })();
  const RL = require("../src/core/loop_ledger.js").roundLabel;
  console.log("  " + (need.length ? "⚠ **需要人工确认 " + need.length + " 项**：" + need.join("；")
    : "· **台账里没有需要人工确认的信号**（无 failed/unsafe、无写失败、无留证、无等待、无连续未消）") +
    "（最近一轮：第 " + RL(lastR) + " 轮，" + ageText + "。⚠ 这只说**台账**，数据面请另跑 `node scripts/loop.js --dry` 看诊断）");
  /* ★ N49：台账里存的是 **UTC 的 ISO**（`toISOString()`），而本仓其它一切（systemd timer、部署文档、存档命名、
   *   `tz.js` 的约定）都按**本地时间**说话。旧输出把 `at` 一切了事（**连 Z 都切掉**）⇒ 看着就是本地时间：
   *   实测 2026-09-27 那一轮台账记 `15:34:10Z`、本地其实是 **23:34:10**（差 8 小时）—— 而"上一轮到底什么时候
   *   跑的"恰好是运维/无人值守第一眼要看的数（`docs/deploy.md` 的 timer 也写本地 15:40）。
   *   ⇒ 用本仓**唯一**的时区实现 `tz.isoLocal()` 渲染成"本地时间 + 显式偏移"，并在标题里说明是哪个钟；
   *   `--json` 里仍是 ISO/Z 原样（给机器读的那一面不动）。`tz.js` 的抬头正是为这一类 bug 写的。 */
  const TZ = require("../src/shared/tz.js");
  const stamp = (at) => { const s = String(at == null ? "" : at); return isFinite(Date.parse(s)) ? TZ.isoLocal(s).replace("T", " ") : (s || "—"); };
  console.log("  （下表的时间是**本地时间**、带 UTC 偏移；台账里存的是 UTC 的 ISO。现在：" +
    TZ.isoLocal().slice(0, 19).replace("T", " ") + " " + TZ.isoLocal().slice(19) + "）");
  led.rounds.slice(-10).forEach(r => {
    console.log("  第 " + RL(r).padStart(3) + " 轮  " + stamp(r.at) +
      /* ★ N64：`phase` **不是字符串**时不许印 `[object Object]`（实测 `phase:{x:1}` ⇒ 表格里那一格就是它）——
       *   它不是"看着像话的话"里最像的那一类，却是最容易被当成正常输出的一类。空串同样算坏值。 */
      "  " + (typeof r.phase === "string" && r.phase ? r.phase : (r.phase == null ? "—" : "?")).padEnd(10) +   /* ★ N61：老/极简台账没有 `phase` 时旧实现印字面量 `undefined` */
      " issues=" + (r.issues || []).length + "  动作=" + ((r.executed || []).filter(x => x.status === "ok").length) +
      /* ★ N64：`verify` **不是对象**（坏字段）时不许猜结论 —— 旧实现 `r.verify.ok` 取到 undefined ⇒ 印「未过」
       *   （让人去追一场根本不存在的验证失败）；三格（通过/未过/无需）仍然只对**正常对象**生效。 */
      "  验证=" + (r.verify && typeof r.verify === "object" ? (r.verify.applicable === false ? "无需" : (r.verify.ok ? "通过" : "未过")) : (r.verify == null ? "—" : "?")) +
      (r.git && r.git.sha ? "  sha=" + String(r.git.sha).slice(0, 8) : "") +
      (r.botched
        ? (r.botched.ok ? (r.git && r.git.reverted ? "  **已回滚·有留证**" : "  **留证了但没回滚**") : "  **回滚·留证失败**")
        : (r.git && r.git.reverted ? "  **已回滚**" : "")) +
      (r.ledger && r.ledger.ok === false ? "  **台账未写成**" : "") +
      /* ★ N66：证据包写失败也要在表格里看得见（此前只印在进度里 ⇒ `--quiet` / `--json` 下完全不可见） */
      (r.briefWrite && r.briefWrite.ok === false ? "  **证据包未写成**" : ""));
  });
  /* ★ N155/N156/N157：**最近一轮的计划账** —— `planAll`/`droppedByFocus`/`droppedBySkip` 是 N148/N149/N151 才进记录的，
   *   而它们此前**两个 CLI 面都读不到**（`--status` 只印「动作=0」；`--status --json` 的 `lastRound` 只有 `n/at/phase`）
   *   ⇒ 人分不清"这一轮本来就没动作"与"全量 13 条被人自己 `--skip` 砍掉了"。
   *   ★ N157：**措辞也只有一份**（`loop_plan_facts.line()`）—— 与运行日志那一行**逐字同源**；
   *   数由 `loop_ledger.planAccount()` 从台账字段取出（老台账缺字段给 `null`，那一函数与 `line()` 一起说清"没记"）。 */
  const lp155 = lastR, PA155 = require("../src/core/loop_ledger.js").planAccount(led);
  console.log("  · 最近一轮（第 " + RL(lp155) + " 轮）的计划账：" + require("../src/core/loop_plan_facts.js").line({
    planAll: PA155.planAll, planned: PA155.planned, focus: PA155.droppedByFocus, skip: PA155.droppedBySkip,
    dirty: PA155.droppedByDirty, gitUnsafe: PA155.droppedGitUnsafe, freshHealth: PA155.droppedFreshHealth, fieldFrom: PA155.fieldFrom
  }).text);
  /* ★ N125：**未过验证的轮次逐条点名失败判据**（最多 3 轮 × 3 条；全量读台账文件）—— 表格那行只给「验证=未过」，
   *   聚合面只给「最近第 N 轮」，而"为什么没过"此前**只有台账原文里有**（实测第 96 轮为搞清第 31 轮 failed，
   *   只能自己去读 `loop_log.json`）。⚠ 只读**已记录**的判据，绝不在这里重新判定。 */
  const badR125 = led.rounds.slice(-10).filter(r => r.phase === "failed" || r.phase === "unsafe");
  if (badR125.length) {
    console.log("  ⚠ 未过验证的轮次（最近 10 轮里 " + badR125.length + " 轮）—— 失败判据逐条点名（最多 3 轮 × 3 条，全量读台账文件）：");
    badR125.slice(-3).forEach(r => {
      const v = r.verify || {}, all = Array.isArray(v.checks) ? v.checks : null, fs = all ? all.filter(c => !c.ok) : null;
      console.log("      · 第 " + RL(r).padStart(3) + " 轮  " + (typeof r.phase === "string" && r.phase ? r.phase : "?") +
        (fs ? "  判据 " + fs.length + "/" + all.length + " 条没过；代码侧" + (v.codeOk === false ? "**没过（已回滚）**" : "过门（未回滚）") : "  （这一轮没留下判据明细）"));
      (fs ? foldChecks(fs).slice(0, 3).forEach(c => console.log("          ✗ " + c.name + (c.same > 1 ? "（另有 " + (c.same - 1) + " 条同名判据）" : "") + " —— " + c.detail.slice(0, 140))) : null);
      /* ★ N264：这一行只列 3 条 ⇒ 被截掉的那些**必须报数 + 点名**（否则"最多 3 条"要靠读者记得抬头的括号）。 */
      if (fs) { const fl = foldChecks(fs), restH = fl.slice(3);
        if (restH.length) console.log("          …另有 " + restH.length + " 个**不同**的失败判据未列出（折叠后共 " + fl.length + " 个）：" + restH.slice(0, 5).map(c => c.name).join("、") + (restH.length > 5 ? " 等 " + restH.length + " 个" : "") + " ⇒ 全量读台账 `rounds[].verify.checks`"); }
    });
  }
  /* ★ N47：**回滚了，但活留下了** —— 上面那行只印「已回滚」会让人以为那一轮白干了（N43 留的 patch 谁都没提，
   *   `--status` 里一个字都没有）；反过来，"说留了证"却**不看文件在不在**同样是假话：patch 可能被清理、
   *   或数据根换过位置 ⇒ 逐条真 `existsSync` 再说"还在"。留证**失败**的轮次更要人看（那一轮真的没副本）。 */
  const bot = rbFacts, revNoEv = led.rounds.filter(r => r.git && r.git.reverted && !r.botched);
  if (bot.length) {
    const badN = bot.filter(r => !r.ok).length;
    console.log("  · 有 " + bot.length + " 轮在回滚前**留了证**（成功 " + (bot.length - badN) + (badN ? "、失败 " + badN : "") + "）：");
    bot.forEach(f => {
      if (!f.ok) { console.log("      · 第 " + RL(f).padStart(3) + " 轮  留证**失败**：" + (f.error || "（没记原因）") + " ⇒ 这一轮的改动**没有副本**，别当它还在"); return; }
      console.log("      · 第 " + RL(f).padStart(3) + " 轮  " + path.basename(f.patch) + "（" + f.bytes + " 字节" +
        (f.untracked ? "，另有 " + f.untracked + " 个未跟踪文件只列了名字" : "") + "）—— " +
        (f.exists ? "文件**还在**：" + f.patch + "　取活：`git apply " + f.patch + "`" : "⚠ **文件已不在**（台账记的路径：" + f.patch + "）"));
    });
  }
  /* ★ N144：**数据根留证的存量** —— 五类现场文件（隔离副本 / 形状留证 / 写台账的中间文件 / 并发留证 / 锁）。
   *   此前只有"这一次读到损坏或撞车"时才点名，**老的**留着就再没人提（实测：临时根里放齐这三类，
   *   `--status`（人看 + JSON）与 `cleanup.js` **一个字都没有**；本仓对 `backups/` 正是用"判据碰不到的字节"
   *   批评这一类）。⚠ 只报：**不进 `attention` / 不改 `needsHuman`**（老现场不该让每一轮都喊人）。 */
  const ev = require("../src/core/loop_ledger.js").rootEvidenceFacts(o.dir);
  const evKinds = Object.keys(ev.kinds).sort().map(k => k + " " + ev.kinds[k]).join(" · ");
  console.log("  · 数据根留证：" + (ev.error ? ev.error : ev.files.length + " 份 / " + (ev.bytes / 1024).toFixed(1) + " KB" + (evKinds ? "（" + evKinds + "）" : "（没有）")) +
    " —— 只报不改 `needsHuman`；`--merge-conflicts` 并回 `.conflict-*`、`--break-lock` 处置 `loop.lock`、" +
    "`.corrupt-*`/`.shape-*` 是当场那份的**原样副本**、`.tmp` 是写台账没做完的痕迹 ⇒ 清理器**不删**它们（本项没有删除档位）");
  /* ★ N124：**点名是第几轮** + 说清这一行与聚合面为什么口径不同。旧文案写的是「（多为 §N43 之前的轮次）」——
   *   那是对**成因的猜测**（实测第 96/97 轮读到它时，我根本不知道是哪一轮），而 §N58 的窗口纪律又让聚合面
   *   **一句都不说**（那 1 轮在窗口外，§N93 那张表把 `revertedNoEvidence` **有意**排除在"载荷有、聚合面必须收"之外）
   *   ⇒ 运维看到一句没有轮号、没有下一步的字，只能自己去翻 37 轮台账。
   *   ⚠ 只补事实（轮号 + 口径），不改计数范围：它仍然是**全台账**，与载荷那两个字段同源。 */
  if (revNoEv.length) console.log("  · 另有 " + revNoEv.length + " 轮 `已回滚`但**没有留证记录**（第 " +
    revNoEv.map(RL).join("、") + " 轮）⇒ 那几轮的改动**取不回**，别在 `loop_botched/` 里找；" +
    "⚠ 这行是**全台账**口径（载荷的 `revertedNoEvidence`/`revertedNoEvidenceRounds` 与它同源），" +
    "而聚合面按 §N58 只数**最近 10 轮** ⇒ 更老的轮次只在这里出现、**不会**升级成「需要人工确认」");
  /* ★ N65：**每一轮的证据包在不在** —— 这一页此前只报"回滚留证"（patch），而**主证据**（`loop_briefs/round-N.md`
   *   那一轮的完整诊断）**一个字都不说**：实测 3 轮台账、磁盘只剩 2 个证据包时，这一页照样说
   *   「台账里没有需要人工确认的信号」。它是**不可重生成**的 ⇒ 必须在**两个方向**都说清（在 / 不在）。
   *   ⚠ 都在时**也要印一行**：沉默读起来是"没查"，不是"都在"（本仓"判据看着在、靶子错了"的教训）。 */
  const bfMiss = bf.filter(f => !f.exists);   /* ★ N90：`bf` 已在聚合之前算好（同一份事实给两面用） */
  if (bfMiss.length) console.log("  ⚠ 台账里有 " + bfMiss.length + " 轮**找不到证据包**（第 " + bfMiss.map(f => f.label).join("、") + " 轮）：" +
    bfMiss.map(f => path.basename(f.path)).join("、") + " —— 那是那些轮**唯一**、**不可重生成**的诊断证据" +
    "（`cleanup.js` 只报「孤儿」= 台账里没有的那些，**这个方向以前没人看**）⇒ 核对数据根是否搬过家 / 被显式清理过。");
  else console.log("  · 证据包：台账 " + bf.length + " 轮**逐轮都在**（`loop_briefs/`）。");  /* ★ N52：**并发留证**（`loop_log.json.conflict-<ts>`）也要看得见 —— 那是在"别的实例正在写台账"时
   *   本轮的**完整记录**（没进台账、也没覆盖对方）⇒ 不看这一行，那份记录就等于不存在。 */
  /* ★ N271：**最近一次链跑** —— 运维第一页要看得出"链跑过没有、跑成什么样"（以前只能从产物 mtime 猜）。
   *   ⚠ **覆盖步数**必须报：CLI 的 `--only=X` 也是一次链跑，只覆盖一步；不报就会把"单步手跑"读成"整条链刚跑过"。 */
  const crH = chainRunFacts(o.dir);
  const crTxt = crH.error ? ("**读不到**（" + crH.error + "）⇒ **判不了**链跑过没有（≠ 没跑过）")
    : (!crH.exists ? "**没有记录** —— 这**不是**「没跑过」的判据（N269 起才落盘）⇒ 先真跑一次 `node src/server/close_chain.js` 再看"
      : (String(crH.at).replace("T", " ").replace(/\.\d+Z$/, "Z") + (crH.label ? "（" + String(crH.label).trim() + "）" : "") +
        " 覆盖 **" + crH.steps + "/" + (crH.total == null ? "?" : crH.total) + " 步**" +
        (crH.total != null && crH.steps < crH.total ? "（⚠ **不是整条链**：`--only=` 的单步跑也算一次链跑）" : "") +
        " · 成功 " + (crH.counts ? crH.counts.ok : "?") + " / 跳过 " + (crH.counts ? crH.counts.skipped : "?") + " / 失败 " + (crH.counts ? crH.counts.error : "?") +
        (crH.failed.length ? " · **失败**：" + crH.failed.slice(0, 5).join("、") + (crH.failed.length > 5 ? " 等 " + crH.failed.length + " 步" : "") : "") +
        (crH.skipped.length ? " · 跳过：" + crH.skipped.slice(0, 5).join("、") + (crH.skipped.length > 5 ? " 等 " + crH.skipped.length + " 步" : "") : "")));
  console.log("  · 最近一次链跑：" + crTxt);
  if (cf.files.length) console.log("  ⚠ 有 " + cf.files.length + " 份**并发留证** `loop_log.json.conflict-*`（最新 " + cf.newest + "）：" +
    "那时**别的实例**正在写台账，本轮记录没进台账、也没覆盖对方" +
    /* ★ N77：**说清规模** —— "几份文件"读不出"台账因此缺了几轮"，而"缺几轮"才是判断历史完不完整的依据。 */
    (cf.rounds ? "（里面**停着 " + cf.rounds + " 轮** ⇒ 这份台账**不完整**、缺这 " + cf.rounds + " 轮" +
      (cf.numbers.length ? "；轮号 " + cf.numbers.join("、") : "") +
      (cf.collisions.length ? " —— ⚠ 其中 **" + cf.collisions.length + " 个与台账撞号**（" + cf.collisions.join("、") +
        "）⇒ 并回前**必须先重新编号**，直接追加会造出重复轮号（见 §N50）" : (cf.numbers.length ? " —— 与台账**不撞号**，可安全追加" : "")) + "）" : "（里面没有可读的轮次）") +
    (cf.unreadable.length ? "；⚠ 其中 " + cf.unreadable.length + " 份**读不出来**（坏 JSON）：" + cf.unreadable.map(f => path.basename(f)).join("、") : "") +
    " ⇒ 人工核对后把要留的并回来、其余自己删（`cleanup.js` 不动它）" +
    "。并回要点：**先备份数据根**（`data/loop_log.json` 是运行期状态文件、不在版本控制里）⇒ 撞号的先重新编号，不撞号的可按轮号顺序追加；" +
    "**别把 `data/` 当代码提**，改完再跑一次 `--status` 复核在册轮数。");
  /* ★ N53：`deferred` 行只印「动作=0」**看不出在等谁** —— 而台账里明明记着（`executed[].status=pending/deferred` + `detail`）。
   *   实测真台账第 23–28 轮连续六轮都是 `agent.dossier:pending`、detail 写着"未配置 --agent-cmd ⇒ 只产出证据包"，
   *   而 `--status` 那十行长得一模一样 ⇒ 运维看不出"这六轮为什么什么都没做"。
   *   这里把"在等什么"摆出来：动作名 + **台账记的原因**（照抄，不另算）+ 解除办法（取自 `loop_act.manualCommands()`
   *   —— **唯一实现**，CLI 不另写一份）。 */
  const wqH = waitFacts(led);   /* 明细要 `detail`/`n`，所以这里再取一遍（**判定**在 `waitItems()` 里，那份是唯一实现） */
  const humanWaits = wqH.human, clockWaits = wqH.clock, stuckWaits = wqH.stuck || [];
  if (humanWaits.length) {
    const acts = Array.from(new Set(humanWaits.map(x => x.action || "（没记动作名）")));
    /* ★ N280：**"1 个动作" ≠ "1 件事"** —— `agent.dossier` 的同一动作可以带不同 `topic`（实测真台账同一轮三个：
     *   `flow-carried` / `snapshot` / `upstream-forced:health.warn`），旧实现按 `action` 去重 ⇒ 只印一行、
     *   且那行里连 topic 都没有 ⇒ 运维看不到有三件事在等 agent。这里按**身份**（`动作[步骤|主题]`）去重取明细，
     *   并在计数句后追加身份账（只在身份数 > 动作数时出现）。 */
    const id664 = (x) => (x.action || "（没记动作名）") + actTag({ args: { topic: x.topic, step: x.step } });
    const uniq664 = []; const seen664 = new Set();
    humanWaits.forEach(x => { const k = id664(x); if (!seen664.has(k)) { seen664.add(k); uniq664.push(x); } });
    /* ★ N172：**计数单位要说对**（与 N159 同一课，补在明细行上）：旧文案印「最近 7 轮里有动作一直没跑（11 个）」
     *   —— 两个数一个都不好读："7 轮"是**窗口里有等待的轮数**（窗口本身是 10 轮），"11 个"是**动作·轮次条目**
     *   （去重后其实只有 1 个动作）。真台账实测：11 个条目 / 7 轮 / 1 个动作（`agent.dossier`）。 */
    console.log("  · 有动作**一直没跑**：" + Array.from(new Set(humanWaits.map(x => x.n))).length + " 轮 / " + humanWaits.length +
      " 个**动作·轮次**条目（等开闸 / 等 agent）—— 去重后 " + acts.length + " 个动作：" + acts.join("、") +
      (uniq664.length > acts.length ? "（⚠ **按「动作[步骤|主题]」算是 " + uniq664.length + " 件**：" + uniq664.slice(0, 3).map(x => "`" + id664(x) + "`").join("、") + (uniq664.length > 3 ? " 等" : "") + "）" : ""));
    /* ★ N113：这一面要的是「**解除办法**」（N53 的断言按 `cmd` 逐字对），**不是"待人工的命令"** ——
     *   同一个函数此前同时喂两面，把 agent 的"配置 --agent-cmd 后由环路自动执行"也印进了
     *   `--dry` 的「待人工的**命令**」段 ⇒ 那段里真命令与假命令混排、照抄必失败。这里改用 `manualHints()`。 */
    ACT.manualHints(uniq664.map(x => ({ action: x.action, args: x.topic ? { topic: x.topic } : (x.step ? { step: x.step } : null) }))).forEach(x => console.log("      → " + x.action + actTag(x) + "：" + x.cmd + (x.why ? "（" + x.why + "）" : "")));
    const lastWait = humanWaits[humanWaits.length - 1];
    if (lastWait.detail) console.log("      台账记的原因（第 " + lastWait.n + " 轮）：" + lastWait.detail.slice(0, 140));
  }
  /* ★ N105：**在等时钟**的等待单列一行 —— 它**不算「需要人工确认」**（会自己好），但绝不能从视图里消失
   *   （"不报警"与"看不到"是两回事；人看面与 `--status --json` 的 `waitsClock` 同源）。 */
  if (clockWaits.length) {
    const cActs = Array.from(new Set(clockWaits.map(x => x.action || "（没记动作名）")));
    /* ★ N172：同上一行的口径 —— "7 个"是**条目**、去重后是几个动作要一起说（真台账：14 个条目 / 1 个动作）。
     * ★ N237：那句「会自己好、不用你管」**只在没有被否证时才许说** —— 见下面的 `stuckWaits`。 */
    console.log("  · 另有 " + clockWaits.length + " 个**动作·轮次**条目在等时钟：步骤守卫放行（如未到收盘）/ 本轮预算不足 ⇒ 等下一轮" +
      "—— 去重后 " + cActs.length + " 个动作（" + cActs.join("、") + "）" +
      (stuckWaits.length ? "；⚠ **但** " + stuckWaits.map(s => s.kind).join("、") + " **等不出来**（见下）—— 那一类**不许**读成「不用你管」"
        : "；那类**会自己好、不用你管**") +
      (clockWaits[clockWaits.length - 1].detail ? "（台账记的原因：第 " + clockWaits[clockWaits.length - 1].n + " 轮「" + clockWaits[clockWaits.length - 1].detail.slice(0, 90) + "」）" : ""));
    /* ★ N237：**"会自己好"是个假设** —— 实测（真台账第 35 → 49 轮）`data.chain-step` 的步 `picks` 每一轮
     *   都被守卫挡下、跨 37 小时一次都没跑成，而这一行此前一直写着"不用你管"，同期 `picks_data.js` 已 3.06 天没更新。
     *   这里把三件事实摆出来（哪一轮、本地时刻、跨多久）**并指路**：环路不是定时器 —— 得有人在它自己的窗口内真跑一轮。 */
    stuckWaits.forEach(s => console.log("      ⚠ " + s.kind + " **等不出来**：最近 " + s.rounds.length + " 轮（第 " + s.rounds.join("、") +
      " 轮；本地 " + stamp(s.firstAt) + " → " + stamp(s.lastAt) + "，跨 " + s.hours + " 小时）**每一轮**都没轮上它、期间**一次都没跑成**" +
      " ⇒ **环路不是定时器**：这些运行时刻全在它的窗口外，没人在这段时间跑它就一直等下去 —— 去它自己的窗口内（如收盘后）**真跑一轮**" +
      "；它自报的原因（照抄）：" + s.detail.slice(0, 90)));
  }
  /* ★ N112：撞车**并回**过就说出来（并发不再以"侧文件"为唯一痕迹；这两面同源、都读同一个 `ledger.merged`）。 */
  const mergedR = led.rounds.slice(-10).filter(r => r.ledger && r.ledger.merged);
  if (mergedR.length) {
    console.log("  · 最近 10 轮里有 " + mergedR.length + " 轮是**并回**记录（撞车后改号并入）：" +
      mergedR.map(r => "第 " + roundLabel(r) + " 轮（alien " + ((r.ledger.merged.alien || []).join("、") || "—") + "）").join("、") +
      " ⇒ 两条记录都在，**不是丢一轮**");
  }
  /* ★ N8：`loop.repeat`（同一 issue 连续 ≥3 轮未消 ⇒ 自动修复无效）**算出来了却只有证据包看得到** ——
   *   台账视图里六行长得一模一样，读的人得自己逐行 diff。这里用**唯一实现** `loop_diag.repeats()`
   *   从台账重算一次（不另写一份"连续几轮"的逻辑），把自省结论摆到 `--status` 这一面。
   *   实测起点（7 轮台账）：flow.missing-recent 等 4 条已连续 7 轮、picks.dossier 6 轮、repo.clean 4 轮。 */
  if (rep.length) {
    /* ★ N239：**两组分开说** —— 「自动修复已被证明无效」（窗口里真跑过）与「从来没跑过自动修复」
     *   （候选动作是 agent/人工类、或一直被闸门挡着）是**两件不同的事**，给运维的下一步也不一样：
     *   前者是"别重打"，后者是"要么配 `--agent-cmd`、要么自己动手/开闸"。`attempted === null`（老记录判不了）并入前者。 */
    const repTry = rep.filter(x => x.attempted !== false), repNo = rep.filter(x => x.attempted === false);
    if (repTry.length) {
      console.log("  ⚠ 连续 ≥3 轮未消（`loop.repeat` · 自动修复已被证明无效，别再重打同一轮）：");
      repTry.forEach(x => console.log("      · " + x.id + " —— 连续 " + x.rounds + " 轮"));
    }
    if (repNo.length) {
      console.log("  ⚠ 连续 ≥3 轮未消，但**从来没跑过自动修复**（不是「无效」是「没跑」⇒ 别再等它自己好）：");
      repNo.forEach(x => console.log("      · " + x.id + " —— 连续 " + x.rounds + " 轮" +
        (x.actionIds && x.actionIds.length ? "，候选动作只有 " + x.actionIds.join("、") + "（要人/agent 动手，或等开闸）" : "")));
    }
  }
  return EXIT.OK;
}

/* ---------- ★ N112：把并发留证并回台账（唯一会"写台账但不跑一轮"的命令） ---------- */
/** 为什么需要它：N52 的策略是"撞车时**另存**、不覆盖" ⇒ 那些轮次停在 `loop_log.json.conflict-*` 里，
 *  而"怎么并回去"此前**没有工具**（`data/` 又不许手改）⇒ 台账会一直"不完整"（`--status` 会点名）。
 *  本命令只做三件事：**读盘 → 并（`loop_ledger.mergeRounds` 是唯一实现）→ 如实报**（默认 dry-run 不写）。
 *  ⚠ **判不了就不动**：台账读不出来、或有留证读不出来 ⇒ `--apply` 拒绝执行（宁可不动，不要半懂地写）。
 *  ⚠ 留证文件**不删**（它们是不可重生成的现场证据）：并回后由人核对再自行清理 —— 与 `cleanup.js` 的默认不删同一纪律。
 *  ★ N137：`--apply` **会写台账** ⇒ 它和真跑一样**要取并发锁**（有人在跑 ⇒ 退出码 4，一个字节都不动）。
 *   默认的 dry-run 仍然只看不写、不取锁（用户明确要求 dry 不受限）。 */
function mergeConflicts() {
  const o = parse(), dir = o.dir || DATA, APPLY = HAS("--apply");
  const LL = require("../src/core/loop_ledger.js");
  /* ★ N137：**`--apply` 会写台账** ⇒ 它必须和真跑一样互斥。旧实现（与三处文档/提示）都写着
   *   "`--merge-conflicts` 只看不写 ⇒ 不取锁" —— 那句对 **dry-run** 成立、对 `--apply` **不成立**
   *   （`saveLedger` 就在下面）。N112 当初"不敢加锁"的理由是"锁残留会把无人值守永久卡住"，
   *   而 N127 已经把锁做成 **pid 死了就自愈接手** ⇒ 那个理由不再成立；留下的是一个真竞态：
   *   真跑实例正处在"读台账 → 派生动作 → 写台账"中间时，本条命令把**自己那份快照**写回去
   *   （`saveLedger` 的并回只在"盘上出现我们没见过的轮次"时兜底，而并回**前**的窗口里两边的
   *   读-改-写是交错的）。判不了/有人在跑 ⇒ **拒绝并回**（退出码 4 = blocked，要人来看），
   *   与"取不到锁就不开跑"同一条纪律；`--dry` 仍然一条字节都不写、也**不取锁**（用户明确要求）。 */
  let lockMod = null, lockHeld = false, lockNote = null;
  if (APPLY) {
    lockMod = require("../src/core/loop_lock.js");
    const got = lockMod.acquire(dir, { breakLock: o.breakLock });
    lockHeld = got.ok === true;
    if (!lockHeld && got.writeFailed && !got.held) {
      /* 与 `main()` 同一处置：数据根坏到写不下锁文件 ⇒ 报"有人在跑"是假话，继续跑，让写台账自己报错。 */
      lockNote = "⚠ 取不到并发锁（" + got.why + "）⇒ 本次并回**没有互斥保护**（这个数据根坏到写不下锁文件）；继续，写台账那一步会如实报错";
    } else if (!lockHeld) {
      const why = "本轮**不并回**：" + got.why + (got.holder ? "（持有者：" + lockMod.holderText(got.holder) + "）" : "") +
        " ⇒ 并回会写台账，而台账/工作区此刻属于**正在跑的那个实例**（N137）。等它跑完再并（pid 已消失会自动接手）" +
        (got.unreadable ? "；锁文件读不出来 ⇒ **判不了就不动**：确认没人在跑之后加 `--break-lock` 显式接管。" : "。");
      const ro = { dir: dir, ledgerRounds: 0, files: 0, parked: 0, unreadable: [], collisions: [],
        skipped: 0, added: 0, renumbered: [], applied: false, ok: false, error: why, note: null,
        lockTaken: false, lockNote: null };
      if (o.json) console.log(JSON.stringify(ro, null, 2));
      else console.log("=== 并发留证的并回（--apply）===\n  数据根：" + dir + "\n  ✗ " + why + "\n  （`--dry` / `--status` 不受这把锁限制；并回**默认是 dry-run** ⇒ 不带 `--apply` 照样能看要追加几轮。）");
      return EXIT.BLOCKED;
    } else if (got.broke) {
      lockNote = "⚠ 接手了一把**陈旧锁**（" + got.brokeWhy + "）：" + lockMod.holderText(got.broke);
    }
  }
  try {
    const led = LL.loadLedger(dir, { readOnly: true });    /* ⚠ 只读：这个命令**绝不**去改名/隔离别人的台账 */
    const cf = conflictFacts(dir, led.rounds);
    const out = { dir: dir, ledgerRounds: led.rounds.length, files: cf.files.length, parked: cf.rounds,
      unreadable: cf.unreadable, collisions: cf.collisions, skipped: 0, added: 0, renumbered: [], applied: false, ok: true, error: null, note: null,
      lockTaken: lockHeld, lockNote: lockNote };
    if (led.error && !led.rounds.length) { out.ok = false; out.error = "台账读不出来（" + String(led.error).slice(0, 120) + "）⇒ 不动"; }
    else if (!cf.files.length) { out.note = "数据根里没有并发留证 ⇒ 不需要并回"; }
    else if (cf.unreadable.length) { out.ok = false; out.error = cf.unreadable.length + " 份留证读不出来（" + cf.unreadable.join("、") + "）⇒ 判不了就不动"; }
    else {
      const incoming = [];
      cf.files.forEach(f => { try { const j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")); (j.rounds || []).forEach(r => incoming.push(r)); } catch (e) { /* 上面已拦 */ } });
      const m = LL.mergeRounds(led.rounds, incoming);
      out.skipped = m.skipped.length; out.added = m.added.length; out.renumbered = m.renumbered;
      if (APPLY && m.added.length) {
        const w = LL.saveLedger(dir, { version: 1, rounds: m.rounds }, {});
        out.applied = !!w.ok; out.ok = !!w.ok;
        if (!w.ok) out.error = String(w.error || "写入失败");
        else { out.ledgerRounds = w.rounds; if (w.merged) out.note = "写回时**又撞车了** ⇒ 已再次并回（alien=" + w.merged.alien.join("、") + "）"; }
      }
    }
    if (o.json) console.log(JSON.stringify(out, null, 2));
    else {
      console.log("=== 并发留证的并回（" + (APPLY ? "--apply" : "dry-run：不写盘") + "）===");
      console.log("  数据根：" + dir);
      if (lockNote) console.log("  " + lockNote);
      console.log("  留证：" + cf.files.length + " 份 / 停着 " + cf.rounds + " 轮" + (cf.unreadable.length ? "（**" + cf.unreadable.length + " 份读不出来**）" : "") + "；台账现存 " + led.rounds.length + " 轮");
      if (out.error) console.log("  ✗ " + out.error);
      else if (out.note) console.log("  · " + out.note);
      else {
        console.log("  已在台账里（跳过）" + out.skipped + " 轮；**将追加 " + out.added + " 轮**" +
          (out.renumbered.length ? "，其中 **" + out.renumbered.length + " 轮撞号改号**：" + out.renumbered.map(x => (x.from == null ? "?" : x.from) + "→" + x.to).join("、") : ""));
        if (APPLY) console.log("  ✓ 已写回台账（" + out.ledgerRounds + " 轮）；⚠ 留证文件**没有删** —— 核对无误后你自己清");
        else if (out.added) console.log("（dry-run：未写盘。加 `--apply` 执行）");
      }
    }
    return out.ok ? EXIT.OK : EXIT.FAILED;
  } finally {
    /* ★ N137：放锁**必须在异常路径上也发生**（与 `main()` 的 finally 同一处置）—— 否则留下本进程的活锁，
     *   下次并回要等 pid 消失才自愈。`--json` 下这里一个字都不许印（stdout 只许有一个 JSON 文档）。 */
    if (lockHeld && lockMod) {
      const rel = lockMod.release(dir, {});
      if (!o.json && !rel.removed) console.log("  ⚠ 放锁失败：" + rel.why + "（pid 已不在时下一轮会自愈接手；判不了要 `--break-lock`）");
    }
  }
}

/* ---------- 主流程 ---------- */
async function main() {
  if (HAS("--help") || HAS("-h")) return help();
  if (rejectUnknown()) return EXIT.ARGS;
  const o = parse();
  if (HAS("--list-actions")) return listActions();
  if (HAS("--status")) return o.json ? statusJson(o) : showStatus(o);   /* ★ N60：`--json` 走机器可读的那一面（此前被静默忽略） */
  /* ★ N112：`--apply` **只**配 `--merge-conflicts` 用 —— 别的命令上带着它一律拒（N55 的"无意义取值"同一条纪律：
   *   静默忽略 = "我明明传了"的坑）。 */
  if (HAS("--apply") && !HAS("--merge-conflicts")) {
    console.log("✗ `--apply` 只配 `--merge-conflicts` 用（其它命令没有「写盘」这一步可授权）⇒ 拒绝执行，别把它当无事发生");
    return EXIT.ARGS;
  }
  if (HAS("--merge-conflicts")) return mergeConflicts();                /* ★ N112：并回命令（默认 dry-run） */

  const core = require("../src/core/loop_core.js");
  const diagMod = require("../src/core/loop_diag.js");
  const actMod = require("../src/core/loop_act.js");
  const observeMod = require("../src/core/loop_observe.js");
  if (!validateValues(o, diagMod, actMod)) return EXIT.ARGS;

  const steps = require("../src/server/close_chain.js").STEPS;
  const log = o.json ? () => { } : (o.quiet ? () => { } : (s) => console.log(s));

  /* ★ N127：**并发锁**（用户 2026-09-28 拍板：记 pid + 每轮心跳、pid 已不在就自愈接手）。
   *   为什么在**入口**取锁：`--dry` / `--status` 只看不写，**不取锁**（`--merge-conflicts` 只在默认的
   *   dry-run 下不取 —— ★ N137 起 `--apply` 会写台账，所以它自己取锁，见 `mergeConflicts()`）；
   *   真跑才会动工作区与台账 ⇒ 只有它们需要互斥。拒绝开跑 = 退出码 **4**（blocked：有人占用，需要人来看），
   *   **不写任何文件**（那一轮属于持有者，替它写台账只会把两件事混在一起）。 */
  /* ★ N127：告警走**这条**通道 —— `--json` 下 stdout 只许有一个 JSON 文档（实测：把告警写 stdout
   *   会让整份输出解析失败，N97 那两条当场变红），所以 `--json` 时改走 stderr；`--quiet` 按约不印。
   *   ⚠ **不许调 `say()`**：它在下面才初始化，而取锁发生在更早 ⇒ 会撞 TDZ（实测 N5 因此从 exit 1 变 exit 3）。 */
  const warn = (s) => { if (o.json) console.error(s); else if (!o.quiet) console.log(s); };
  /* ★ G5：agent 命令有三个来源，优先级 **CLI > 环境变量 `DSH_LOOP_AGENT_CMD` > 文件开关**
   *   （`<数据根>/loop_agent_cmd.txt`，唯一实现 `src/core/loop_agent_cmd.js`；写它的工具是
   *   `node tools/loop_agent_run.js --enable`）。**默认关**：三样都没有 ⇒ `agentCmd:null` ⇒
   *   `agent.dossier` 只产出证据包、代码零改动（与加这个开关之前逐字相同的行为）。
   *   ⚠ 判不了要说出来：开关文件**读不出来**（权限/目录）时 `why` 非空 —— 那与"没配"不是一回事。 */
  const acMod = require("../src/core/loop_agent_cmd.js");
  const acRes = acMod.resolveAgentCmd({ cli: o.agentCmd }, o.dir);
  o.agentCmd = acRes.cmd;
  if (acRes.from === "file") warn("agent：由**文件开关**启用（`" + path.join(o.dir, acMod.CMD_FILE) + "`）⇒ 本轮证据包会交给外部 agent");
  else if (acRes.from === "env") warn("agent：由环境变量 `DSH_LOOP_AGENT_CMD` 启用 ⇒ 本轮证据包会交给外部 agent");
  if (acRes.why) warn("⚠ " + acRes.why);
  let lockHeld = false, lockStale = null, lockMod = null;
  if (!o.dry) {
    lockMod = require("../src/core/loop_lock.js");
    const got = lockMod.acquire(o.dir, { breakLock: o.breakLock, log: log });
    if (!got.ok) {
      /* ★ N127：**"取不到锁" ≠ "有人在跑"** —— 数据根坏到写不下一个锁文件时（实测 N5 的夹具：路径中间一层是文件），
       *   报「另一个实例正在跑」是**假话**；这种根里谁也放不了锁 ⇒ 没有互斥可言，继续跑，让真实失败（台账写不成）自己报退出码。 */
      if (got.writeFailed && !got.held) {
        warn("⚠ 取不到并发锁（" + got.why + "）⇒ 本轮**没有互斥保护**（这个数据根坏到写不下锁文件）；继续跑，下游会如实报错");
      } else {
        console.log("✗ 本轮**不开跑**：" + got.why + (got.holder ? "（持有者：" + lockMod.holderText(got.holder) + "）" : "") +
          "\n  ⇒ 一个数据根同时只许一个实例真跑（N127：两个实例同时跑会互相提交半成品）。" +
          (got.unreadable ? "锁文件读不出来 ⇒ **判不了就不动**：确认没人在跑之后用 `--break-lock` 显式接管。" : "等它跑完，或确认它已不在（pid 已消失会自动接手）。") +
          "\n  （`--dry` / `--status` 不受这把锁限制；`--merge-conflicts` 只在**默认的 dry-run**（不写盘）下不受限 —— ★ N137 起带 `--apply` 也要取这把锁。）");
        return EXIT.BLOCKED;
      }
    }
    lockHeld = got.ok === true;
    if (got.broke) {
      lockStale = got.broke;
      warn("⚠ 接手了一把**陈旧锁**（" + got.brokeWhy + "）：" + lockMod.holderText(got.broke) + " ⇒ 已记进本轮台账（`lockStale`）");
    }
  }

  /* 轮首的观测输入之一：/api/health。取不到就记"未观测"——**不猜等级**，也不拿 401 的 JSON 冒充健康面。
   * ★ 会话**过期也能自己救**（2026-09-27）：拿不到会话且给了账号 ⇒ POST /api/auth/login 换一个；
   *   会话被拒（HTTP 401）时**再换一次并重取**（无人值守不必人工定期换 cookie）。 */
  /* ★ N115：整块凭据/取数/重试/换会话已搬进 `src/core/loop_health_cli.js`（本文件曾 806 行 ⇒ 按纪律拆分）。
   *   接口很小：`hUrl`（解析后的地址，探活共用）、`fetchHealth`（复验用）、`run()`（取一次并把"为什么没取到"讲清楚）。 */
  const hc = require("../src/core/loop_health_cli.js").create({
    healthUrl: o.healthUrl, healthCookie: o.healthCookie, healthSession: o.healthSession,
    healthUser: o.healthUser, healthPass: o.healthPass, port: process.env.PORT, dataDir: o.dir,   /* ★ N128：`=auto` 要它才能拼出 <数据根>/sessions.json */
    observer: observeMod, log: console.log, quiet: o.json
  });
  const hUrl = hc.hUrl, fetchHealth = hc.fetchHealth;
  let health = null;
  if (fetchHealth) health = (await hc.run()).health;

  const common = {
    root: ROOT, dir: o.dir, steps: steps, health: health, fetchHealth: fetchHealth,
    /* ★ N115：没给 `--health-url` 时也能说清「门户挂了 / 门户好好的只是没凭据」—— 探活**只读**（一次 TCP、不带凭据、
     *   不判定数据）。目标：给了 URL 就用它；否则**只在人已给出凭据**（说明就是在跟这台门户打交道）时用
     *   `PORT`/默认 8008 —— 没人配过就别替人假设那里该有服务（免得每轮误报"门户没在跑"）。 */
    healthUrl: hUrl, healthProbe: observeMod.probeHealth,
    focus: o.focus, skip: o.skip,
    agentCmd: o.agentCmd, allowBaselineUpdate: o.allowBaselineUpdate, allowPush: o.allowPush, allowRestart: o.allowRestart,
    revertUntracked: o.revertUntracked,
    dryRun: o.dry, autoCommit: o.autoCommit, deep: o.deep, days: o.days, recentDays: o.recentDays,
    /* ★ N127：**每轮心跳** + 第一轮记下"接手了哪把陈旧锁"（`loop_core.runRound` 把返回值记进本轮记录）。 */
    onRoundStart: (n) => { if (lockMod) lockMod.touch(o.dir, { round: n }); const s = lockStale; lockStale = null; return s; },
    log: log
  };
  if (o.budget) common.budgetMs = o.budget * 60000;
  /* ★ N295：**日历进 dctx** —— `ledger.stale-trading` 要用它判"环路自己该跑的那天没跑"（唯一实现 `trading_days` + `loop_ledger.staleTradingItem`）。
   *   读不到就传空（规则据此不报，N12/N73）。 */
  { const tc = tradingCal(o) || {}; common.tradingDates = tc.dates; common.calendarLast = tc.last; }

  /* ★ N61：`--quiet` 的文档是「不打印进度输出（**只留退出码**，给 cron / 测试用）」，
   *   但旧实现只压了 `log()`（轮内进度），**横幅与汇总仍走 `console.log`** ⇒ 实测 `--once --dry --quiet`
   *   仍吐 333 字符（横幅 + 汇总）✗。这里把这两块也交给 `say()`：`--quiet`/`--json` 下一条都不印。
   *   ⚠ **报错照印**（参数错/内部错必须说清为什么退出非 0）—— 那些在 `validateValues()` / `main().catch` 里。 */
  const say = (s) => { if (!o.quiet) console.log(s); };
  if (!o.json) {
    say("=== Loop Engineering " + (o.dry ? "[dry] " : "") + "· 最多 " + o.rounds + " 轮 ===");
    say("观测根：" + o.dir + "　代码根：" + ROOT);
    if (o.dry) say("（dry：只出不写；诊断规则与动作白名单见 docs/LoopEngineering方案.md）");
    say("");
  }

  /* ★ N127：真跑期间**一直持有锁**（`--rounds=N` 也一样：整段跑完才放）；异常路径也必须放（否则留下陈旧锁，
   *   下一轮虽能自愈接手，但期间别人会被挡在外面）。 */
  let results = [];
  try {
    results = o.rounds > 1
      ? await core.runLoop(Object.assign({}, common, { rounds: o.rounds, gapMs: o.every * 60000 }))
      : [await core.runRound(common)];
  } finally {
    if (lockHeld && lockMod) {
      const rel = lockMod.release(o.dir, {});
      /* ⚠ `say()` 只压 `--quiet`，**不压 `--json`** ⇒ 这一行必须自己判（否则它会跑到 JSON 前面，实测整份输出解析失败）。 */
      if (!o.json) say(rel.removed ? "  · 已放锁（下一轮可以开跑）" : "  ⚠ 放锁失败：" + rel.why + "（pid 已不在时下一轮会自愈接手；判不了要 `--break-lock`）");
    }
  }

  const failed = results.filter(r => r.phase === "failed");
  /* ★ N46：`--dry` 轮次的 `phase` 被写成 `"dry"`（`loop_core` 的 dry 分支）⇒ "计划为空但有 blocker" 这条
   *   **判断**在这份过滤里丢掉了，于是那一轮**退出码 0**（实测 2026-09-27：`--dry --focus=data --skip=data.chain-step`
   *   印着"没有可用动作 —— 这不是收敛"、退出码 0；同一条命令去掉 `--dry` ⇒ 真跑 `blocked`、退出码 4）。
   *   矛盾的两头都是"给人看的"：`--help` 与方案写着「4 = blocked」，而 `docs/deploy.md` 给的首发 systemd unit
   *   **正是** `--dry` —— systemd 与监控读的偏偏只有退出码。这里按 **R11 ① 的同一条形状**（计划为空 && 有 blocker）
   *   把 dry 轮补进 `blocked`：dry 不执行 ⇒ "真跑会 blocked"里"有动作的那些要跑完才知道"，所以 dry **不**会因为
   *   "计划非空"就退出 4。
   *   ★ N185：但"计划非空"里有一类**在 dry 时就能定**——**每一条都是 `agent.*` 且未配 `--agent-cmd`**
   *   （那些动作按定义只会 `pending`：只产出证据包、代码零改动）。实测反例：真跑第 47 轮 3 个 `agent.dossier`
   *   全 pending ⇒ `blocked` / exit 4，而**同一状态**的 `--dry` 退出 0（N46 当年那句"只有计划为空这一种情形
   *   可判定"是**结论正确、前提不全**）。判据搬进 `loop_phase.dryWouldBlock()`（与 `derive()` 同一处，唯一实现）。 */
  const phaseMod = require("../src/core/loop_phase.js");
  const dryWouldBlock = r => phaseMod.dryWouldBlock(r, { agentCmd: o.agentCmd });
  const blocked = results.filter(r => r.phase === "blocked" || dryWouldBlock(r));
  const unsafe = results.filter(r => r.phase === "unsafe");
  const ledgerBad = results.filter(r => r.ledger && r.ledger.ok === false);
  const committed = results.filter(r => r.git && r.git.committed);
  const dataUnverified = results.filter(r => r.dataUnverified);
  /* ★ N2：硬判据失败（缺口未下降 / 存档可读天数减少 / 冒出新的 blocker）必须进退出码 ——
   *   否则"存档被改坏了但同轮代码过门"会以 0 退出，cron 永远看不出。 */
  const hardData = results.filter(r => r.dataHardFail);

  /* ★ N78：**这一轮跑完，台账是不是完整的？** —— 并发留证里停着的轮次没进主台账（N75 量过：8 个并发进程
   *   有 7 轮只在侧文件里）。`--once` 是任何人/agent 跑的第一条命令，它的汇总与 `--json` 都该说这件事，
   *   否则"读台账的人"会把一份**缺轮**的运行历史当成全部（§N77 只在 `--status` 那一面说了）。 */
  const cfNow = conflictFacts(o.dir, core.loadLedger(o.dir, { readOnly: true }).rounds);   /* ★ N81：汇总只为读数 ⇒ 只读 */

  /* ★ N219/N220：退出码的输入**只在这里组装一次**（人看面 + `--json` 顶层共用）；码本身由
   *   `loop_phase.exitCodeOf()` 判（唯一实现），`dryBlocked` 只给人话理由用。 */
  /* ★ N273：`blockers` = 这一批各轮 blocker 数的**合计** —— 退出码 0 也**可以有 blocker**（有可做的动作就不判 4），
   *   所以"退出码 0"那句话必须拿它来说，不能凭空写"无 blocker"（实测同一屏自相矛盾过）。 */
  const buckets = { failed: failed.length, ledgerBad: ledgerBad.length, unsafe: unsafe.length, hardData: hardData.length, blocked: blocked.length,
    blockers: results.reduce((a, r) => a + (((r.counts || {}).blocker) || 0), 0) };

  if (o.json) {
    /* ★ N220：这个顶层块在文档里叫「**退出码的解释**」，可是**它自己不含那个码** —— 消费者要按 §七 的散文
     *   （`failed || ledgerNotWritten || unsafe || hardDataFail` ⇒ 1；`blocked` ⇒ 4）自己重算一遍 = 第三份实现。
     *   这里与 `return` 用**同一个** `exitCodeOf()`，把码本身也交出去（N219 已经把码印进了人看面）。 */
    const codeJ = phaseMod.exitCodeOf(buckets);
    console.log(JSON.stringify({
      rounds: results, blocked: blocked.length, unsafe: unsafe.length,
      failed: failed.length, hardDataFail: hardData.length,
      /* ★ N97：**台账没写成的轮数**必须在这四个计数旁边单列** —— 实测（临时根，把 `loop_log.json`
       *   做成同名目录 ⇒ rename 必失败）：`--once --json` 退出码 **1**，而这四个计数**全 0**，
       *   载荷里**没有任何字段**能说出"为什么非 0"（人看那面有 `✗ N 轮的台账没写成：…`）。cron/agent
       *   只看 JSON 时会把"跑失败了"与"跑成功了但**这一轮的历史根本没落盘**"混成同一件、甚至读成后者是前者。
       *   ⚠ 它与 `failed` **不是一回事**：`record()` 在相位派生**之前**就落盘，台账失败不改变 `phase`
       *   （实测：同一轮 `phase=blocked`、`failed=0`）⇒ 少了这一格，那条退出码路径在机器面上**没有解释**。 */
      ledgerNotWritten: ledgerBad.length,
      /* ★ N273：**这一批各轮 blocker 数的合计** —— 退出码 0 不等于"没有 blocker"（有可做的动作就不判 4），
       *   而这份载荷此前只有"是否 blocked"，事后归因时读不出"当时到底有几条 blocker"（N219 的教训）。 */
      blockers: buckets.blockers,
      parkedRounds: cfNow.rounds, conflicts: cfNow.files.length,
      exitCode: codeJ
    }, null, 2));
    /* ★ N219：退出码的合成本来在上面这条与下面的汇总里**各写一遍**（逐字相同）⇒ 收敛到 `loop_phase.exitCodeOf()`
     *   （唯一实现）：机器面与人看面从此不可能对同一个状态给出不同的码。 */
    return codeJ;
  }

  say("");
  say("=== 汇总 ===");
  say("  本轮跑 " + results.length + " 轮（台账第 " + results.map(r => r.n).join("、") + " 轮）：" + results.map(r => r.phase).join(" / "));
  say("  问题 " + results.reduce((s, r) => s + (r.issues || []).length, 0) + " 条；执行成功动作 " +
    results.reduce((s, r) => s + (r.executed || []).filter(x => x.status === "ok").length, 0) + " 个");
  /* ★ N112：撞车**并回**了必须说出来（否则并发这件事就静默了 —— N52 的"不静默"那条纪律的延续）。 */
  results.forEach(r => {
    const mg = r.ledger && r.ledger.merged;
    if (!mg) return;
    say("  ⚠ 台账撞车：盘上多了别人的第 " + (mg.alien || []).join("、") + " 轮 ⇒ 已**并回**（追加 " + mg.added + " 轮" +
      ((mg.renumbered || []).length ? "，其中 " + mg.renumbered.length + " 轮改号：" + mg.renumbered.map(x => (x.from == null ? "?" : x.from) + "→" + x.to).join("、") : "") +
      "）—— 两条记录都在，不是丢一轮");
  });
  if (committed.length) say("  已提交 " + committed.length + " 个：回滚用 `git revert " +
    String(committed[0].git.sha).slice(0, 8) + "^..HEAD`（逐轮 revert 亦可）");
  /* ★ N78：**"这份台账不完整"要在跑完时就说**（不是等谁想起来去跑 `--status`）——见上面 cfNow 的注释。 */
  if (cfNow.rounds) say("  ⚠ 另有 " + cfNow.files.length + " 份**并发留证**里停着 " + cfNow.rounds + " 轮（这份台账**不完整**、缺这 " +
    cfNow.rounds + " 轮）⇒ `npm run loop:status` 看明细" + (cfNow.unreadable.length ? "；其中 " + cfNow.unreadable.length + " 份读不出来" : ""));
  const manual = results.reduce((a, r) => a.concat(r.manual || []), []);
  if (manual.length) {
    say("  待人工的命令（环路默认不执行这些）：");
    const seen = {};
    manual.forEach(x => { if (!seen[x.cmd]) { seen[x.cmd] = 1; say("    · " + x.cmd + "   —— " + x.why); } });
  }
  /* ★ N110：这一行也要**按类分**（`loop_ledger.waitItems()` 是唯一实现，与 `attentionItems()` / `--status` 同一份口径）。
   *   N105 已把"在等（会自己好的）时钟"（步骤守卫放行 / 本轮预算不足）从「需要人工确认」里分了出来，但**这一行**还在按老口径把它印成
   *   「待开闸/待 agent」（实测第 33 轮的摘要印的就是 `data.chain-step`）⇒ 同一轮的两个面各说各话。 */
  const wq110 = require("../src/core/loop_ledger.js").waitItems({ rounds: results }, { windowSize: Math.max(1, results.length) });
  /* ★ N280：这一行也按**身份**（`动作[步骤|主题]`）去重 —— 只印动作名会让人以为"三件事=一件事"。 */
  const idWait110 = (x) => x.action + actTag({ args: { topic: x.topic, step: x.step } });
  const humanWait = Array.from(new Set(wq110.human.map(idWait110)));
  const clockWait = Array.from(new Set(wq110.clock.map(idWait110)));
  if (humanWait.length) say("  待开闸/待 agent：" + humanWait.join("、"));
  if (clockWait.length) say("  在等步骤守卫放行（如未到收盘）：" + clockWait.join("、") + " —— 那类**会自己好**、不算「需要人工确认」");
  if (blocked.length) say("  ⚠ " + blocked.length + " 轮 `blocked`：**有 blocker 但没有做成任何动作**（在等开闸/等 agent/等收盘，见下面几行）—— 这不是收敛，需要人来判断" +
    (blocked.filter(r => r.phase === "dry").length ? "（其中 " + blocked.filter(r => r.phase === "dry").length + " 轮是 `--dry` 的**预判**：dry 也按同一份判断退出 4）" : ""));
  /* ★ N44：那句"没有可用动作 / 这不是收敛"必须分清"**真的没有**"与"**被 `--focus` 挡在外面**"。
   *   实测（2026-09-27）：`--focus=gate` 在一个只有 data blocker 的数据根上印"没有可用动作"，
   *   同一条命令改成 `--focus=data` 立刻计划出 **13** 个动作 ⇒ 不说清这句会让人以为"循环修不了数据"。 */
  const focused = o.focus && o.focus.length ? o.focus : null;
  if (focused) {
    const outside = [];
    results.forEach(r => (r.issueDetail || []).forEach(i => { if (i.level === "blocker" && focused.indexOf(i.focus) < 0) outside.push(i.id + "（" + i.focus + "）"); }));
    const uniq = Array.from(new Set(outside));
    if (uniq.length) say("  ⚠ 有 " + uniq.length + " 条 blocker 落在本轮 `--focus=" + focused.join(",") + "` **之外**：" +
      uniq.join("、") + " ⇒ 「没有可用动作 / 这不是收敛」可能只是被 focus 挡在外面（用对应的 --focus 再跑一轮就有动作）");
  }
  /* ★ N45：同一句话的第二个歧义源 —— `--skip`。实测（2026-09-27）：空数据根上 blocker `chain.product-missing`
   *   的 13 个动作**全被** `--skip=data.chain-step` 排除 ⇒ 照样印"没有可用动作"，而它其实**有**动作、是人自己跳过的。
   *   判据（含"部分跳过不提 / 没有动作不提 / focus 外不提"三条边界）在 `loop_diag.skippedBlockers()` 里，可单测。 */
  if (o.skip && o.skip.length) {
    const by = diagMod.skippedBlockers(results.reduce((a, r) => a.concat(r.issueDetail || []), []), o);
    const byId = {};
    by.forEach(x => { byId[x.id] = x; });
    const uniqS = Object.keys(byId).map(k => byId[k]);
    if (uniqS.length) say("  ⚠ 有 " + uniqS.length + " 条 blocker 的可用动作**被本轮 `--skip` 全部排除**：" +
      uniqS.map(x => x.id + "（动作 " + x.actionIds.join("/") + "）").join("、") +
      " ⇒ 去掉 `--skip`（或换个 focus）再跑一轮就有动作，别把它读成「循环修不了」");
  }
  if (unsafe.length) say("  ✗ " + unsafe.length + " 轮 `unsafe`：git 中途读不到 ⇒ 改了什么无法确认，**别当成功**，请人工看一眼工作区");
  if (dataUnverified.length) say("  ⚠ " + dataUnverified.length + " 轮：数据侧未复验通过，但代码侧过了全门 ⇒ 只提交了代码，**没有回滚它**（两件事分开记）");
  if (hardData.length) say("  ✗ " + hardData.length + " 轮踩了**数据硬判据**（缺口未下降 / 存档可读天数减少 / 冒出新的 blocker）⇒ 退出码非 0");
  if (failed.length) say("  ⚠ " + failed.length + " 轮未过验证（数据轮不回滚，代码轮已回滚）");
  if (ledgerBad.length) say("  ✗ " + ledgerBad.length + " 轮的台账没写成（第 " + ledgerBad.map(r => r.n).join("、") + " 轮）：" + ledgerBad.map(r => r.ledger.error).join("；"));   /* ★ N97：**点名轮号** —— 旧句只有 `error`（形如 `EPERM: … rename …`），机器面要按轮号核就得先解析那串散文 */
  say("");
  /* ★ N219：把**即将返回的退出码**印在汇总里 —— 它是 cron / systemd / 监控**唯一**读的那个数，而这份日志
   *   此前一个字都不提它。实测（2026-09-29）：同一状态我用四种方法读退出码得到**两种结果**，而**日志里没有
   *   可对照的数**、也没记当时的 blocker 数 ⇒ 事后**无法归因**（上一轮据此写进文档的那个「4」至今解释不了）。
   *   ⚠ 码与理由都来自 `loop_phase`（与上面 `--json` 分支同一份实现），不在这里另算一份。 */
  const bucketsOut = Object.assign({}, buckets, { dryBlocked: blocked.filter(r => r.phase === "dry").length });
  const codeOut = phaseMod.exitCodeOf(bucketsOut);
  say("");
  say("  → 退出码 " + codeOut + "：" + phaseMod.exitReasonOf(codeOut, bucketsOut,
    results.map(r => phaseMod.planStuck(r, { agentCmd: o.agentCmd })).filter(Boolean)));
  return codeOut;
}

main().then(code => process.exit(code)).catch(e => { console.error("loop 自身抛错：" + (e && e.stack || e)); process.exit(EXIT.INTERNAL); });
