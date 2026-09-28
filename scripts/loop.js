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
  "--focus", "--skip", "--agent-cmd", "--allow-baseline-update", "--allow-push", "--revert-untracked",
  "--health-url", "--health-cookie", "--health-session", "--health-user", "--health-pass", "--deep", "--json", "--status", "--list-actions", "--dir", "--days",
  "--recent-days", "--quiet", "--help", "-h", "--merge-conflicts", "--apply"];

const EXIT = { OK: 0, FAILED: 1, ARGS: 2, INTERNAL: 3, BLOCKED: 4 };

function parse() {
  const o = {
    rounds: NUM("--rounds", null), every: NUM("--every", 0), budget: NUM("--budget", null),
    dry: HAS("--dry"), autoCommit: HAS("--auto-commit"), deep: HAS("--deep"),
    focus: (VAL("--focus", "") || "").split(",").map(s => s.trim()).filter(Boolean),
    skip: (VAL("--skip", "") || "").split(",").map(s => s.trim()).filter(Boolean),
    agentCmd: VAL("--agent-cmd", null), allowBaselineUpdate: HAS("--allow-baseline-update"),
    allowPush: HAS("--allow-push"), revertUntracked: HAS("--revert-untracked"),
    healthUrl: VAL("--health-url", null), json: HAS("--json"), quiet: HAS("--quiet"),
    /* ★ 凭据通道（2026-09-27）：`/api/health` 在登录守卫**之后**（匿名 401），裸 `--health-url` 取不到。
     *   三种给法：① `--health-cookie`（现成会话，一次性）② 账号（**循环自己登录换会话**，无人值守用这个；
     *   会话过期时见下面的"401 ⇒ 换一次会话并重取"）③ 环境变量（`DSH_HEALTH_COOKIE` / `DSH_HEALTH_USER` /
     *   `DSH_HEALTH_PASS`，命令行会进进程列表，故环境变量优先）④ ★ N114：`--health-session` = 本机门户的
     *   会话表（`<数据根>/sessions.json`）里**未过期**的那个会话 —— **显式**才读（它是密钥，绝不默认翻）。 */
    healthCookie: VAL("--health-cookie", process.env.DSH_HEALTH_COOKIE || null), healthSession: VAL("--health-session", null),
    healthUser: VAL("--health-user", process.env.DSH_HEALTH_USER || null), healthPass: VAL("--health-pass", process.env.DSH_HEALTH_PASS || null),
    dir: VAL("--dir", DATA), days: NUM("--days", null), recentDays: NUM("--recent-days", null)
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
    "  --dry                   只诊断与出计划，**不写任何文件、不执行**（⚠ 退出码按**同一份判断**：\n" +
    "                          `plan 为空 + 有 blocker` 也退出 4（blocked）—— 首发 systemd unit 就是 --dry，读的只有退出码）",
    "  --focus=data,picks,gate,robust   只处理这几类（默认全部；取值进白名单）",
    "  --skip=动作id[,…]       计划里跳过这些动作（取值必须是已登记的动作 id）",
    "  --auto-commit           验证全绿后自动 git commit（每轮一个提交、可逐个 revert）",
    "  --allow-baseline-update 允许执行会写门禁基线的动作（默认只出人工命令）",
    "  --allow-push            允许执行有外部副作用的动作（收盘链的 alerts 会真推送告警）",
    "  --revert-untracked      回滚时连**本轮新增**的未跟踪文件一起清理（绝不用 -x，绝不动 data/dist/backups）",
    "  --agent-cmd=CMD         证据包交给外部 agent；CMD 里可用 {brief} 占位（不给则只产出证据包）",
    "  --health-url=URL        取 /api/health 当观测输入；给了它，健康驱动的动作才能在动作后**重取**复验",
    "  --health-cookie=CK      /api/health **需要登录**（匿名 401）⇒ 带上会话 Cookie，如 `dsh_sid=…`；",
    "                          推荐用环境变量 DSH_HEALTH_COOKIE（命令行参数会进进程列表）",
    "  --health-user=NAME      **账号**（配合 --health-pass / DSH_HEALTH_USER + DSH_HEALTH_PASS）：循环自己",
    "  --health-pass=PASS      POST /api/auth/login 换会话，**会话过期会自动重登一次**（无人值守不用管 cookie 过期）；",
    "                          登录失败**不重试**（服务端按 IP 计失败次数，5 次锁 5 分钟）",
    "  --health-session=FILE   ★ N114：从**本机门户的**会话表取一个**未过期**会话（默认路径 `<数据根>/sessions.json`；",
    "                          显式给才读 —— 它是密钥、绝不默认翻，也绝不进日志）。本机运维最省事的一种给法",
    "  --deep                  改动落到选股链时加跑 test_picks --fast",
    "  --json                  机器可读输出（★ N60：`--status` ⇒ `attention`/`needsHuman`/`waits`/`lastRound` 等；`--list-actions` ⇒ 白名单 JSON）",
    "  --quiet                 不打印进度输出（**只留退出码**，给 cron / 测试用；`--json` 也静默）",
    "  --status                打印台账摘要后退出",
    "  --list-actions          打印动作白名单与风险档后退出",
    "  --merge-conflicts       把并发留证（`loop_log.json.conflict-*`）里停着的轮次**并回**台账（★ N112：",
    "                          默认 **dry-run 不写盘**；撞号会改号并如实记 `renumberedFrom`；",
    "                          ⚠ 判不了就不动：台账或留证读不出来 ⇒ 拒绝执行）",
    "  --apply                 只配 `--merge-conflicts` 用：**真写盘**（单独给它会被拒绝，绝不静默忽略）",
    "  --help, -h              打印这份用法后退出",
    "  --dir=DIR  --days=N  --recent-days=N   观测参数（默认数据根 / 30 / 7）",
    "",
    "退出码：0 正常 / 1 有轮次 failed、unsafe、硬判据失败或台账没写成 / 2 参数错 / 3 内部错 /",
    "        4 blocked（有 blocker 但没有做成任何动作 —— **不是收敛**）"
  ].join("\n"));
  return EXIT.OK;
}

/* ---------- --list-actions / --status ---------- */
function listActions() {
  const A = require("../src/core/loop_act.js").ACTIONS;
  const writesBaseline = require("../src/core/loop_act.js").writesBaseline;
  const sideEffectsOf = require("../src/core/loop_act.js").sideEffectsOf;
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
    if (typeof a.sideEffects === "function") flags.push("可能有外部副作用（需 --allow-push，例如 alerts 会真推送）");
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
  const sh = x => ({ n: x.n, action: x.action, detail: x.detail, wait: x.wait });
  return { human: wq.human.map(sh), clock: wq.clock.map(sh) };
}
/** 机器面里的轮号一律**数字或 `null`**：实测 `n: "3"`（字符串）会原样进 JSON ⇒ 下游 `n + 1` 得到 `"31"`（静默错算）。 */
function roundNo(r) { const v = r && r.n; if (typeof v === "number" && isFinite(v)) return v; return /^\d+$/.test(String(v == null ? "" : v)) ? Number(v) : null; }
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
  const troubleF = { corrupt: led.quarantined ? ("已留证改名 " + path.basename(led.quarantined)) : (led.quarantinePending ? "只读命令没动文件；真跑会改名留证" : (led.quarantineError || led.error || null)), badRounds: led.badRounds, shapeEvidence: led.shapeEvidence };
  const attention = require("../src/core/loop_ledger.js").attentionItems(led, { conflictCount: cf.files.length, conflictRounds: cf.rounds, conflictUnreadable: cf.unreadable.length, conflictCollisions: cf.collisions.length, repeats: rep, rollback: rbFacts, now: Date.now(), rootMismatch: rmF, tradingDates: (tradingCal0||{}).dates, calendarLast: (tradingCal0||{}).last, briefsMissing: bfF.filter(f => f.recorded && !f.exists).map(f => f.label), ledgerTrouble: troubleF, dir: o.dir });
  /* ★ N105：`waits` = **要人决定**的等待（`wait` 原样带出：`gate`/`agent`/`null`＝老记录没分类）；
   *   `waitsClock` = **在等步骤守卫放行**的（如未到收盘）—— 会自己好，所以**不进 `attention`/`needsHuman`**，
   *   但机器面必须看得到它（"不报警"≠"藏起来"）。分界由 `loop_ledger.waitItems()` 唯一实现。 */
  const wq = waitFacts(led);
  const waits = wq.human.map(x => ({ round: roundNo(x), action: x.action, detail: x.detail.slice(0, 200), wait: x.wait }));
  const waitsClock = wq.clock.map(x => ({ round: roundNo(x), action: x.action, detail: x.detail.slice(0, 200), wait: x.wait }));
  const last = led.rounds[led.rounds.length - 1] || null;
  const briefs = briefFacts(o.dir, led.rounds);
  console.log(JSON.stringify({
    ledger: core.ledgerPath(o.dir), rounds: led.rounds.length, firstRound: led.firstRound || null, detailFrom: led.detailFrom || null,
    fieldFrom: led.fieldFrom || null,   /* ★ N84：每个字段"自第几轮起才有" ⇒ 老轮次缺字段不再被读成"写失败/false" */
    quarantined: led.quarantined || null, quarantineError: led.quarantineError || null, quarantinePending: led.quarantinePending || null,
    shapeEvidencePending: led.shapeEvidencePending === true, badRounds: led.badRounds || 0, conflicts: cf.files,
    /* ★ N77：并发留证的**规模**（几份、里面停着几轮、有没有坏 JSON）—— "台账因此缺了几轮"必须能直接读到。 */
    parkedRounds: cf.rounds, unreadableConflicts: cf.unreadable, parkedNumbers: cf.numbers, collisionNumbers: cf.collisions,
    /* ★ N63：留证事实（原件路径 / 台账读不出来的原因 / 回滚副本在不在 / 台账没写成的轮号）——
     *   此前机器面一件都没有，agent 只能看到"有 3 轮回滚留了证"这种**没有下一步**的句子。
     *   `ledgerNotWritten` 与表格、`attentionItems()` **同窗**（最近 10 轮），不是"全台账"：
     *   窗口外那 190 轮的老失败在台账里仍然查得到，但不该让这一行**永远在报警**（见 §N58）。 */
    shapeEvidence: led.shapeEvidence || null, shapeEvidenceFresh: led.shapeEvidenceFresh === true, shapeEvidenceError: led.shapeEvidenceError || null, ledgerError: led.error || null,
    rootMismatch: rmF, rootDirs: rdF,
    rollback: rbFacts,
    revertedNoEvidence: led.rounds.filter(r => r.git && r.git.reverted && !r.botched).length,
    ledgerNotWritten: led.rounds.slice(-10).filter(r => r.ledger && r.ledger.ok === false).map(roundNo),
    /* ★ N112：最近 10 轮里**并回**过的轮次（撞车后改号并入台账）—— 并发这件事不再只体现为"侧文件"，
     *   所以机器面也要能读到它（`mergedRounds[].renumberedFrom` 是"这一轮原本叫几号"）。 */
    mergedRounds: led.rounds.slice(-10).filter(r => r.ledger && r.ledger.merged)
      .map(r => ({ n: roundNo(r), alien: (r.ledger.merged.alien || []), added: r.ledger.merged.added || 0, renumbered: r.ledger.merged.renumbered || [] })),
    briefNotWritten: led.rounds.slice(-10).filter(r => r.briefWrite && r.briefWrite.ok === false).map(roundNo),
    /* ★ N94：**"连续 ≥3 轮未消"到底是哪几项** —— 人看那一面（`showStatus`）列了 id 与连续轮数，
     *   而机器面此前只有 `attention` 里那句**汇总**（「N 项连续 ≥3 轮未消」，**不点名**）⇒
     *   只读 JSON 的 agent 知道"有条数"却不知道是**哪个** issue 在反复报警，也就无法回答
     *   "该不该重打同一轮"（那句警告的全部用意）。同一份 `repeats()`（`loop_diag` 是唯一实现）
     *   原样透出，不另算口径：两项一面。 */
    repeats: rep.map(x => ({ id: x.id, rounds: x.rounds })),
    briefs: { checked: briefs.length, missing: briefs.filter(f => !f.exists).map(f => ({ n: f.n, label: f.label, path: f.path, recorded: f.recorded })) },
    lastRound: last ? { n: roundNo(last), at: last.at || null, phase: last.phase || null } : null,
    waits: waits, waitsClock: waitsClock, attention: attention, needsHuman: attention.length > 0,
    note: "口径索引（**每个键都在这里点过名**，见 docs/LoopEngineering方案.md §七 的键契约）："
      + "`rounds`/`firstRound`/`detailFrom`/`fieldFrom`/`badRounds`/`lastRound` = 台账头与全台账；"
      + "`quarantined`/`quarantineError`/`quarantinePending`/`shapeEvidence`/`shapeEvidenceFresh`/`shapeEvidenceError`/`shapeEvidencePending`/`ledgerError` = 本次读盘看到的状态（只读命令不会去写，pending 就是「真跑会做」）；"
      + "`conflicts`/`parkedRounds`/`unreadableConflicts`/`parkedNumbers`/`collisionNumbers` = 数据根里**全部**并发留证；"
      + "`rollback`/`revertedNoEvidence`/`briefs`/`rootMismatch` = 全台账逐轮核对（`rootMismatch` 只算记了 `dir` 的轮次；`rootDirs` 是那个覆盖率的**分子/分母** —— 它 `allUncheckable` 时 `rootMismatch` 会是 null，那是「**判不了**」不是「一致」）；"
      + "`ledgerNotWritten`/`briefNotWritten`/`waits`/`waitsClock`/`repeats`/`mergedRounds` = **最近 10 轮**（`waits` 只装**要人决定**的等待，「在等步骤守卫放行（未到收盘）」那类在 `waitsClock` 里、**不算需要人工确认**；`mergedRounds` = 撞车后**并回**过的轮次，含 `alien`/`add`/`renumbered`；`repeats` 的 id 与连续轮数由 `loop_diag.repeats()` 唯一实现给出；`flow.carried`/`flow.missing-*` 这类**常态**项在其中，是「自动修复已证明无效」的判据）；"
      + "`rootDirs` = 「这份台账是不是当前数据根跑的」的**覆盖率**（`allUncheckable` 为真时 `rootMismatch` 是 null，那是「判不了」不是「一致」）；"
      + "`attention`/`needsHuman` **只看台账**（相位/写失败那几条同样走 10 轮窗口）；数据面请另跑 `--dry` 看诊断"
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
  if (!led.rounds.length) { console.log("  （空：还没跑过任何一轮）"); return EXIT.OK; }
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
  const troubleH = { corrupt: led.quarantined ? ("已留证改名 " + path.basename(led.quarantined)) : (led.quarantinePending ? "只读命令没动文件；真跑会改名留证" : (led.quarantineError || led.error || null)), badRounds: led.badRounds, shapeEvidence: led.shapeEvidence };
  const need = require("../src/core/loop_ledger.js").attentionItems(led, { conflictCount: cf.files.length, conflictRounds: cf.rounds, conflictUnreadable: cf.unreadable.length, conflictCollisions: cf.collisions.length, repeats: rep, rollback: rbFacts, now: Date.now(), tradingDates: (tradingCal(o)||{}).dates, calendarLast: (tradingCal(o)||{}).last, rootMismatch: require("../src/core/loop_ledger.js").rootMismatch(led.rounds, o.dir), rootDirFacts: require("../src/core/loop_ledger.js").rootDirFacts(led.rounds, o.dir), briefsMissing: bf.filter(f => f.recorded && !f.exists).map(f => f.label), ledgerTrouble: troubleH, dir: o.dir });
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
  if (revNoEv.length) console.log("  · 另有 " + revNoEv.length + " 轮 `已回滚`但**没有留证记录**（多为 N43 之前的轮次）⇒ 那些轮次的改动**取不回**，别在 `loop_botched/` 里找");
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
  const humanWaits = wqH.human, clockWaits = wqH.clock;
  if (humanWaits.length) {
    const acts = Array.from(new Set(humanWaits.map(x => x.action || "（没记动作名）")));
    console.log("  · 最近 " + Array.from(new Set(humanWaits.map(x => x.n))).length + " 轮里有动作**一直没跑**（" + humanWaits.length + " 个：等开闸 / 等 agent）：" + acts.join("、"));
    /* ★ N113：这一面要的是「**解除办法**」（N53 的断言按 `cmd` 逐字对），**不是"待人工的命令"** ——
     *   同一个函数此前同时喂两面，把 agent 的"配置 --agent-cmd 后由环路自动执行"也印进了
     *   `--dry` 的「待人工的**命令**」段 ⇒ 那段里真命令与假命令混排、照抄必失败。这里改用 `manualHints()`。 */
    require("../src/core/loop_act.js").manualHints(acts.map(a => ({ action: a }))).forEach(x => console.log("      → " + x.action + "：" + x.cmd + (x.why ? "（" + x.why + "）" : "")));
    const lastWait = humanWaits[humanWaits.length - 1];
    if (lastWait.detail) console.log("      台账记的原因（第 " + lastWait.n + " 轮）：" + lastWait.detail.slice(0, 140));
  }
  /* ★ N105：**在等时钟**的等待单列一行 —— 它**不算「需要人工确认」**（会自己好），但绝不能从视图里消失
   *   （"不报警"与"看不到"是两回事；人看面与 `--status --json` 的 `waitsClock` 同源）。 */
  if (clockWaits.length) {
    const cActs = Array.from(new Set(clockWaits.map(x => x.action || "（没记动作名）")));
    console.log("  · 另有 " + clockWaits.length + " 个动作**在等步骤守卫放行**（" + cActs.join("、") + "）—— 那类**会自己好、不用你管**" +
      (clockWaits[clockWaits.length - 1].detail ? "（台账记的原因：第 " + clockWaits[clockWaits.length - 1].n + " 轮「" + clockWaits[clockWaits.length - 1].detail.slice(0, 90) + "」）" : ""));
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
    console.log("  ⚠ 连续 ≥3 轮未消（`loop.repeat` · 自动修复已被证明无效，别再重打同一轮）：");
    rep.forEach(x => console.log("      · " + x.id + " —— 连续 " + x.rounds + " 轮"));
  }
  return EXIT.OK;
}

/* ---------- ★ N112：把并发留证并回台账（唯一会"写台账但不跑一轮"的命令） ---------- */
/** 为什么需要它：N52 的策略是"撞车时**另存**、不覆盖" ⇒ 那些轮次停在 `loop_log.json.conflict-*` 里，
 *  而"怎么并回去"此前**没有工具**（`data/` 又不许手改）⇒ 台账会一直"不完整"（`--status` 会点名）。
 *  本命令只做三件事：**读盘 → 并（`loop_ledger.mergeRounds` 是唯一实现）→ 如实报**（默认 dry-run 不写）。
 *  ⚠ **判不了就不动**：台账读不出来、或有留证读不出来 ⇒ `--apply` 拒绝执行（宁可不动，不要半懂地写）。
 *  ⚠ 留证文件**不删**（它们是不可重生成的现场证据）：并回后由人核对再自行清理 —— 与 `cleanup.js` 的默认不删同一纪律。 */
function mergeConflicts() {
  const o = parse(), dir = o.dir || DATA, APPLY = HAS("--apply");
  const LL = require("../src/core/loop_ledger.js");
  const led = LL.loadLedger(dir, { readOnly: true });      /* ⚠ 只读：这个命令**绝不**去改名/隔离别人的台账 */
  const cf = conflictFacts(dir, led.rounds);
  const out = { dir: dir, ledgerRounds: led.rounds.length, files: cf.files.length, parked: cf.rounds,
    unreadable: cf.unreadable, collisions: cf.collisions, skipped: 0, added: 0, renumbered: [], applied: false, ok: true, error: null, note: null };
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

  /* 轮首的观测输入之一：/api/health。取不到就记"未观测"——**不猜等级**，也不拿 401 的 JSON 冒充健康面。
   * ★ 会话**过期也能自己救**（2026-09-27）：拿不到会话且给了账号 ⇒ POST /api/auth/login 换一个；
   *   会话被拒（HTTP 401）时**再换一次并重取**（无人值守不必人工定期换 cookie）。 */
  const loginUrl = (() => { try { return new URL(o.healthUrl).origin + "/api/auth/login"; } catch (e) { return null; } })();
  let healthCookie = o.healthCookie || null, loginTried = false, loginNote = "", relogin = 1;
  const postJson = (url, body) => new Promise((resolve) => {
    let lib = null;
    try { lib = /^https:/.test(url) ? require("https") : require("http"); } catch (e) { resolve({ error: "取不到 http 模块" }); return; }
    const u = new URL(url), data = Buffer.from(JSON.stringify(body), "utf8");
    let req = null;
    try {
      req = lib.request({ hostname: u.hostname, port: u.port || (u.protocol === "https:" ? 443 : 80),
        path: u.pathname + u.search, method: "POST", timeout: 8000,
        headers: { "Content-Type": "application/json", "Content-Length": data.length } }, (res) => {
        let b = ""; res.setEncoding("utf8");
        res.on("data", (d) => { b += d; });
        res.on("end", () => {
          let j = null; try { j = JSON.parse(b); } catch (e) { j = null; }
          resolve({ code: res.statusCode, json: j, cookie: ((res.headers["set-cookie"] || [])[0] || "").split(";")[0] });
        });
      });
    } catch (e) { resolve({ error: String(e.message || e) }); return; }
    req.on("timeout", () => { try { req.destroy(); } catch (e) { /* 已关 */ } resolve({ error: "登录请求超时" }); });
    req.on("error", (e) => resolve({ error: "登录请求失败：" + String(e.message || e) }));
    req.write(data); req.end();
  });
  /* 用账号换一次会话。⚠ **失败不重试**：服务端按 IP 计失败次数（5 次锁 5 分钟），重试会把运维自己锁在门外。
   * ⚠ 密码与 cookie 都不进日志（只报成功/失败与 HTTP 码）。 */
  const ensureCookie = async () => {
    if (healthCookie) return healthCookie;
    if (loginTried || !loginUrl || !o.healthUser || !o.healthPass) return null;
    loginTried = true;
    const r = await postJson(loginUrl, { name: o.healthUser, pass: o.healthPass });
    if (r.cookie && /^dsh_sid=/.test(r.cookie)) { loginNote = "凭据登录成功（会话已换到；密码与 cookie 都不打印）"; healthCookie = r.cookie; }
    else loginNote = "凭据登录失败：" + (r.error || ("HTTP " + r.code + " " + ((r.json && r.json.error) || "")));
    return healthCookie;
  };
  let healthFail = null;
  /* ★ N115：**同一个解析结果贯穿取数与探活**（此前只有 `--health-url` 才去取健康面 ⇒ 给了凭据却不取，等于白给）。
   *   给了 URL 就用它；否则**只在人已给出凭据**时用 `PORT`/默认 8008（没人配过就别替人假设那里该有服务）。 */
  const hUrl = o.healthUrl || ((o.healthCookie || o.healthSession || o.healthUser) ? "http://127.0.0.1:" + (process.env.PORT || "8008") + "/api/health" : null);
  const onFail = (why) => { healthFail = why; };
  const fetchOnce = () => observeMod.fetchHealth(hUrl, { timeoutMs: 8000, cookie: healthCookie, sessionFile: o.healthSession, onFail: onFail });
  /* ⚠ **连接层**的一次性失败要重试一次（2026-09-27 实测）：数据动作跑完 25–36s 后，**第一次**连接会拿到
   *   `ECONNRESET`（实测 2ms），400ms 后同一进程同一 cookie 立刻 200（监听 pid 没变、服务没重启）。
   *   不重试的后果：复验那次取不到 ⇒ 记「无法复验：health.warn」⇒ 整轮 failed（连续两轮复现）。
   *   只重试**连接层**（`连接失败`）；HTTP 状态码与"形状不像健康面"**不重试** —— 那是服务器给出的判断。 */
  const fetchOnceRetry = async () => {
    let h = await fetchOnce();                 /* ⚠ 这里必须调**原始**那个：调自己会无限递归 */
    if (!h && /连接失败/.test(healthFail || "")) { await new Promise(r => setTimeout(r, 600)); h = await fetchOnce(); }
    return h;
  };
  const fetchHealth = hUrl ? async () => {
    healthFail = null;
    await ensureCookie();
    const used = healthCookie;                     /* 本次是否**带着会话**去取（决定要不要换会话重试） */
    let h = await fetchOnceRetry();
    /* ⚠ 只在"**本来有会话**、却被服务端拒了"时才换会话重试：否则口令错会连试两次
     *   （服务端按 IP 计失败次数，5 次锁 5 分钟）—— 这是测试 N19 抓到的真缺陷。 */
    if (!h && used && /HTTP 401/.test(healthFail || "") && relogin > 0 && o.healthUser && o.healthPass) {
      relogin--; healthCookie = null; loginTried = false;             /* 会话过期 ⇒ 换一次并重取 */
      if (await ensureCookie()) { healthFail = null; h = await fetchOnceRetry(); }
    }
    return h;
  } : null;
  let health = null;
  if (fetchHealth) {
    health = await fetchHealth();
    if (!o.json) console.log("健康观测：" + (health ? (health.level || "?") + " · " + health.headline
      : "取不到（" + o.healthUrl + (healthFail ? "：" + healthFail : "") +
        (healthFail && !healthCookie ? " —— /api/health 需要登录凭据：给 --health-cookie，或账号 --health-user/--health-pass（环境变量 DSH_HEALTH_*），本机门户也可 --health-session=<数据根>/sessions.json" : "") + "）") +
      (loginNote ? "　｜ " + loginNote : ""));
  }

  const common = {
    root: ROOT, dir: o.dir, steps: steps, health: health, fetchHealth: fetchHealth,
    /* ★ N115：没给 `--health-url` 时也能说清「门户挂了 / 门户好好的只是没凭据」—— 探活**只读**（一次 TCP、不带凭据、
     *   不判定数据）。目标：给了 URL 就用它；否则**只在人已给出凭据**（说明就是在跟这台门户打交道）时用
     *   `PORT`/默认 8008 —— 没人配过就别替人假设那里该有服务（免得每轮误报"门户没在跑"）。 */
    healthUrl: hUrl, healthProbe: observeMod.probeHealth,
    focus: o.focus, skip: o.skip,
    agentCmd: o.agentCmd, allowBaselineUpdate: o.allowBaselineUpdate, allowPush: o.allowPush,
    revertUntracked: o.revertUntracked,
    dryRun: o.dry, autoCommit: o.autoCommit, deep: o.deep, days: o.days, recentDays: o.recentDays,
    log: log
  };
  if (o.budget) common.budgetMs = o.budget * 60000;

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

  const results = o.rounds > 1
    ? await core.runLoop(Object.assign({}, common, { rounds: o.rounds, gapMs: o.every * 60000 }))
    : [await core.runRound(common)];

  const failed = results.filter(r => r.phase === "failed");
  /* ★ N46：`--dry` 轮次的 `phase` 被写成 `"dry"`（`loop_core` 的 dry 分支）⇒ "计划为空但有 blocker" 这条
   *   **判断**在这份过滤里丢掉了，于是那一轮**退出码 0**（实测 2026-09-27：`--dry --focus=data --skip=data.chain-step`
   *   印着"没有可用动作 —— 这不是收敛"、退出码 0；同一条命令去掉 `--dry` ⇒ 真跑 `blocked`、退出码 4）。
   *   矛盾的两头都是"给人看的"：`--help` 与方案写着「4 = blocked」，而 `docs/deploy.md` 给的首发 systemd unit
   *   **正是** `--dry` —— systemd 与监控读的偏偏只有退出码。这里按 **R11 ① 的同一条形状**（计划为空 && 有 blocker）
   *   把 dry 轮补进 `blocked`：dry 不执行 ⇒ "真跑会 blocked"只有这一种情形可判定（有动作的那些要跑完才知道，
   *   所以 dry **不**会因为"计划非空"就退出 4）。 */
  const dryWouldBlock = r => r.phase === "dry" && (r.plan || []).length === 0 && (r.counts || {}).blocker > 0;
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

  if (o.json) {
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
      parkedRounds: cfNow.rounds, conflicts: cfNow.files.length
    }, null, 2));
    if (failed.length || ledgerBad.length || unsafe.length || hardData.length) return EXIT.FAILED;
    return blocked.length ? EXIT.BLOCKED : EXIT.OK;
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
   *   N105 已把"在等步骤守卫放行（如未到收盘）"从「需要人工确认」里分了出来，但**这一行**还在按老口径把它印成
   *   「待开闸/待 agent」（实测第 33 轮的摘要印的就是 `data.chain-step`）⇒ 同一轮的两个面各说各话。 */
  const wq110 = require("../src/core/loop_ledger.js").waitItems({ rounds: results }, { windowSize: Math.max(1, results.length) });
  const humanWait = Array.from(new Set(wq110.human.map(x => x.action)));
  const clockWait = Array.from(new Set(wq110.clock.map(x => x.action)));
  if (humanWait.length) say("  待开闸/待 agent：" + humanWait.join("、"));
  if (clockWait.length) say("  在等步骤守卫放行（如未到收盘）：" + clockWait.join("、") + " —— 那类**会自己好**、不算「需要人工确认」");
  if (blocked.length) say("  ⚠ " + blocked.length + " 轮 `blocked`：**有 blocker 但没有可用动作** —— 这不是收敛，需要人来判断" +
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
  if (failed.length || ledgerBad.length || unsafe.length || hardData.length) return EXIT.FAILED;
  return blocked.length ? EXIT.BLOCKED : EXIT.OK;
}

main().then(code => process.exit(code)).catch(e => { console.error("loop 自身抛错：" + (e && e.stack || e)); process.exit(EXIT.INTERNAL); });
