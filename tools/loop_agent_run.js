#!/usr/bin/env node
/* =============================================================================
 * loop_agent_run.js — 把环路这一轮的**证据包**交给 DSH 的看板运维 Agent（`dsh headless`），并留证。
 *
 * 用户口径（2026-10-03，G5）：环路计划里最常出现、却**永远停在 `pending`** 的动作就是 `agent.dossier`——
 *   台账 63 轮里它贡献了 **86/108 条 pending** 执行记录（`agent.dossier[snapshot]` 16 次、`[repeat-force:health.warn]` 13 次…）。
 *   原因只有一个：没配 `--agent-cmd` ⇒ 它只产出证据包、代码零改动。
 *   ⇒ 本条把那条路接上：**开关默认关**（`<数据根>/loop_agent_cmd.txt`，唯一实现在 `src/core/loop_agent_cmd.js`），
 *     开了之后环路会把 `agent.dossier` 真的交出去。
 *
 * **分工（与新闻那条完全一致，这是设计要点）**：
 *   · 谁需要大模型 → 交给 `dsh headless`（同一个 profile / 凭据 / 工具）；
 *   · **改什么、验什么、能不能提交 → 仍然全在环路手里**：本工具起完 agent 就退出，退出码原样交回，
 *     随后的"改动清单 → `npm run check` → 绿了提交 / 红了回滚留证"一个字母都不在这里。
 *   ⇒ agent 的自由度只剩"读证据包 + 改代码"这一件；**它不许自己提交**（提交是环路的事）。
 *
 * 本工具做四件事：
 *   ① `--prompt <brief>` 打印要交给 agent 的任务文本（纯字符串构造 ⇒ 可单测）；
 *   ② `--run <brief>`    真调 `dsh headless`（走 `news_agent_run.spawnHeadless` —— **DSH 调用契约的唯一实现**）；
 *   ③ **留证**            把这一跑的 brief / 退出码 / 输出尾部 / **前后脏文件数**写进 `<数据根>/loop_agent_runs.json`
 *      —— 无人值守的一轮里，这是唯一能事后回答"它到底跑没跑、改了没有"的东西；
 *   ④ `--enable` / `--disable` / `--state` 开关与状态（开关的读写走 `loop_agent_cmd.js`）。
 *
 * ⚠ 纪律：跑不动就**如实报错退出**（`dsh` 不在 / brief 读不到 ⇒ 绝不留一条"看起来跑过"的记录）。
 * ⚠ 权限：`headless` profile 默认 read-only + ask ⇒ 无人值守没人点批准，agent 一个工具都拿不到
 *   （实测只会回一句"请给我权限"、exit 0 却什么都没干）。所以 `--enable` 写的默认命令会经
 *   `deploy/dsh_headless_patch.yml` 抬到 danger-full-access + approval never —— **撤销 = `--disable`**。
 *
 * 用法：
 *   node tools/loop_agent_run.js --prompt data/loop_briefs/round-64.md
 *   node tools/loop_agent_run.js --run data/loop_briefs/round-64.md [--timeout-min=45] [--dsh-exe=路径]
 *   node tools/loop_agent_run.js --enable [--cmd="node tools/loop_agent_run.js --run {brief}"]
 *   node tools/loop_agent_run.js --disable
 *   node tools/loop_agent_run.js --state
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
/* ★ N380：DSH 的**调用契约**（argv 顺序 / ELECTRON_RUN_AS_NODE / stdin / 权限 patch）只有一份 ——
 *   就是 `news_agent_run.spawnHeadless`。本工具**不自己拼 argv**（静态守卫在 `test_loop_agent_cmd.js` §4）。 */
const NA = require(path.join(__dirname, "news_agent_run.js"));
/* ★ G5：开关的唯一实现（读/写/优先级）。 */
const AC = require(path.join(ROOT, "src", "core", "loop_agent_cmd.js"));
/* ★ WS1：每日上限的日期键走**唯一实现**（本地日；UTC 日跨日会判反，与 test_loop_ledger_daykey 同一课）。 */
const DK = require("../src/shared/day_key.js");

const RUNS_NAME = "loop_agent_runs.json";
const DEFAULT_TIMEOUT_MIN = 45;
/* ★ WS1：每日次数上限（护栏，不是门禁）——默认 2 次/天。一次 agent.dossier 会起一个完整 headless 会话
 *   （实测 4s 到几十分钟、花 token），无人值守里必须有"今天最多烧几次"的闸。只数**真 headless 跑**
 *   （mode:"headless"）；cap-refused / 读不到证据包的留证**不占配额**。超限在 spawn **之前**拒绝并留证。 */
const DEFAULT_MAX_PER_DAY = 2;
/** 本地日 `now` 当天真跑过几次（runs 来自 readRuns().runs；now 可注入 ⇒ 跨日边界可单测）。 */
function countToday(runs, now) {
  const key = DK.ymdLocal(now == null ? new Date() : now);
  return (runs || []).filter(r => r && r.mode === "headless" && DK.ymdLocal(r.at) === key).length;
}
/** 到上限了吗（cap 缺省 = DEFAULT_MAX_PER_DAY；CLI 侧负责坏值 exit 2，这里不做静默回落）。 */
function capReached(runs, now, cap) { return countToday(runs, now) >= (cap == null ? DEFAULT_MAX_PER_DAY : cap); }

/* ---------- 入参闸门（唯一实现）：--help 退 0、未知标志退 2 ----------
 * ⚠ 这一行必须写成**字面量相对路径**（与 `news_agent_run.js` 同一形状）：`test_dashboard.js` §N293 的
 *   静态守卫按 `require("<…>cli_flags.js")` 认"这个入口接了闸门"，`path.join(ROOT, …)` 那种拼法它认不出来
 *   ⇒ 会被判成"未接闸门的研发入口"（这一轮实测被它当场拦下）。 */
const CF = require("../src/shared/cli_flags.js");
const _g = CF.apply(process.argv.slice(2),
  ["--prompt", "--run", "--enable", "--disable", "--state", "--cmd", "--timeout-min", "--max-per-day", "--dsh-exe", "--dsh-cli", "--json", "--help", "-h"],
  "用法：node tools/loop_agent_run.js [--prompt <brief> | --run <brief> [--timeout-min=N] [--max-per-day=N] [--dsh-exe=路径] | --enable [--cmd=\"…{brief}…\"] | --disable | --state] [--json]");
if (_g.exit !== null) process.exit(_g.exit);
const args = process.argv.slice(2);
/* ★ N381：`HAS`/`val` 走**共用实现**（`cli_flags.value/has`）—— 本文件原来自己那份只认 `--x v`、
 *   把文档里写的 `--dsh-exe=<路径>` 静默回落成默认 exe（实测每次都真起了 DSH 会话，见 cli_flags 抬头）。 */
const HAS = n => CF.has(args, n);
const val = (n, d) => CF.value(args, n, d);
/* ★ N381：**显式空值不是"没给"** —— `--dsh-exe=` 若被当成"没给"，就会回落默认 exe（= 真起 DSH 会话）。
 *   与 R12/N232 同一课：拒绝，而不是照跑一件别的事。 */
const _empty = CF.emptyValued(args, ["--run", "--prompt", "--cmd", "--timeout-min", "--max-per-day", "--dsh-exe", "--dsh-cli"]);
if (_empty.length) { console.error("[loop-agent] 这些标志给了**空值**：" + _empty.join("、") + "（显式空值不是「没给」—— 静默回落等于照跑另一件事；要么给值、要么去掉这个标志）"); process.exit(2); }
/* ★ WS1（R12 同一课）：上限必须是正整数 —— 0/负数/小数/非数字一律 exit 2，**不许静默回落默认值**
 *   （`--max-per-day=0` 若回落成 2 等于"以为关了闸其实还开着"；`--max-per-day=abc` 同理）。 */
if (CF.has(args, "--max-per-day")) {
  const v = String(CF.value(args, "--max-per-day", ""));
  if (!/^\d+$/.test(v) || parseInt(v, 10) < 1) { console.error("[loop-agent] --max-per-day 必须是正整数（收到 " + JSON.stringify(v) + "）—— 坏值 exit 2，不静默回落"); process.exit(2); }
}
/** `--run <brief>` 的位置参数（`--run=路径` 也认） */
const briefArg = () => val("--run", null) || val("--prompt", null);

function briefAbs(p) { return p ? path.resolve(ROOT, String(p)) : null; }
/** 从 `round-64.md` 这类文件名里取轮号（取不到就 null —— 只是给台账读的人一个把手，判不了就不猜）。 */
function roundOf(p) {
  const m = /round-(\d+)\.md$/.exec(String(p || ""));
  return m ? Number(m[1]) : null;
}

/** 该给 agent 的任务文本。**纯字符串构造** ⇒ 可单测；路径全部写死，不让 agent 自己拼。 */
function promptFor(briefPath, opts) {
  const o = opts || {};
  const root = o.root || ROOT;
  const brief = briefAbs(briefPath);
  const n = roundOf(brief);
  const L = [];
  L.push("你是「产业链每日监控看板」的**运维 Agent**。环路（Loop Engineering）把这一轮的**证据包**交给你" +
    (n ? "（第 " + n + " 轮）" : "") + "：");
  L.push("  " + brief);
  L.push("");
  L.push("第一步：**完整读它**（含观测、诊断、本轮计划、上一轮结论、以及「待人工」两档清单）。");
  L.push("第二步：判断这一轮**该不该改代码**。改也行、**不改也行** —— 判据只有一条：证据包里的问题是否");
  L.push("  真的能在**不改代码**的前提下解释清楚（上游限流/非交易日/在等收盘窗口这类都不需要改代码）。");
  L.push("  **宁可不改**：写一句「本轮不改，理由…」比留下一个说不清动机的改动有价值。");
  L.push("第三步（要改才做）：在 `" + root + "` 下改，**改动尽量小且自成一体**（一次只解决一件写得清的事）。");
  L.push("");
  L.push("改之前**必读**（任务文本只是摘要，完整规矩在这两份里）：");
  L.push("  - `" + root + "/docs/LoopEngineering红线.md`（§二 红线表 / §六 验证阶梯 / §十 不做什么）");
  L.push("  - `" + root + "/docs/运维Agent手册.md`（固定工作顺序、退出码语义、五个已实测的失败模式与判据命令）");
  L.push("");
  L.push("红线（违反等于事故，这些是本仓的硬规则）：");
  L.push("- **不提交、不推送**：`git commit` / `git push` / `git reset --hard` / `git clean` **一个都不许**——");
  L.push("  提交是环路的事（它会按 `git status` 推改动清单、过全门、绿了才提交、红了就回滚并留证）。");
  L.push("- **不动 `data/` 下的文件**（那是生成物/台账，只能由生成器写；环路自己的观测根也在那儿）。");
  L.push("- **不放松门禁**：不许跑 `constraints --update` / `lint --update-baseline` / `assert-counts --update`，");
  L.push("  不许删断言、抬棘轮、或把命令从 `npm run check` 里摘掉（变绿只能靠真修）。");
  L.push("- **不猜数**：读数一律来自证据包或你自己跑出来的命令输出；判不了就写「判不了」。");
  L.push("");
  L.push("自验（**必须**）：改完在 `" + root + "` 下跑 `npm run check`，一直跑到**全绿**为止（这是唯一判据）。");
  L.push("  跑不绿就别留半成品：把你自己的改动还原（`git checkout -- <你改的文件>`），并在回报里说清楚卡在哪一条。");
  L.push("");
  L.push("记账（改了代码才做）：在 `docs/roadmap.md` **追加一节**（只追加、不改旧节）：改了什么、实测数字、判据命令。");
  L.push("  若 `roadmap-bloat` 门红，照门禁打印的 `node scripts/archive_roadmap.js --keep=N --apply` 跑（N 用它给的数）。");
  L.push("改**选股链**（picks_core 及其 require 闭包）还要先**预注册**（假设+通过线，只用冻结日之后的新样本判）、");
  L.push("  一次只改一处，并加跑 `node test/test_picks.js --fast`（AGENTS.md §0d/§4）；没有预注册就不改选股逻辑。");
  L.push("");
  L.push("最后用**一行中文**回报：改了哪几个文件、为什么；或「本轮不改」+ 理由；并附上 `npm run check` 的结论。");
  return L.join("\n");
}

/* ---------- 留证 ---------- */
function readRuns(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir || DATA, RUNS_NAME), "utf8")) || { runs: [] }; } catch (e) { return { runs: [] }; }
}
function appendRun(dir, rec) {
  const p = path.join(dir || DATA, RUNS_NAME);
  const led = readRuns(dir);
  led.updatedAt = rec.at;
  led.runs = (led.runs || []).concat([rec]).slice(-60);
  const tmp = p + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(led, null, 1));
  fs.renameSync(tmp, p);
  return { path: p, runs: led.runs.length };
}
/** 脏文件数（"它到底改没改"的唯一可核读数）。**判不了返回 null**（读不到 git / 不是仓库），不许当成 0。 */
function dirtyCount(run) {
  try {
    const r = (run || spawnSync)("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf8", timeout: 20000 });
    if (r.status !== 0) return null;
    return String(r.stdout || "").split("\n").filter(Boolean).length;
  } catch (e) { return null; }
}

/* ---------- 真跑 ---------- */
function run(dir, opts) {
  const o = opts || {};
  const d = dir || DATA;
  const at = new Date().toISOString();
  const brief = briefAbs(o.brief);
  const timeoutMin = Math.max(1, parseInt(o.timeoutMin || DEFAULT_TIMEOUT_MIN, 10) || DEFAULT_TIMEOUT_MIN);
  const before = dirtyCount(o.gitRun);
  const rec = { at: at, mode: "headless", brief: brief, round: roundOf(brief), timeoutMin: timeoutMin,
    code: null, ok: false, dirtyBefore: before, dirtyAfter: null, changed: null, out: "", err: "" };
  if (!brief || !fs.existsSync(brief)) {
    /* 起都没起 ⇒ **没改任何东西**是确定的（不是"判不了"）：`changed:0` 比 `null` 诚实。 */
    rec.dirtyAfter = before; rec.changed = before == null ? null : 0;
    rec.err = "读不到证据包：" + String(brief || "(未给)") + "（用 `--run <brief>` 指定；**不假装跑过**）";
    appendRun(d, rec);
    return rec;
  }
  /* ★ WS1：每日上限 —— 在 spawn **之前**拒绝（护栏）：留 cap-refused 证据、不占配额、不起会话。
   *   `changed:0` 是确定的（起都没起）；git 读不到时仍按"判不了"给 null（与下面同一纪律）。 */
  const cap = o.maxPerDay == null || o.maxPerDay === "" ? DEFAULT_MAX_PER_DAY : Number(o.maxPerDay);
  const ranToday = countToday(readRuns(d).runs, new Date());
  if (ranToday >= cap) {
    rec.mode = "cap-refused";
    rec.dirtyAfter = before; rec.changed = before == null ? null : 0;
    rec.err = "今日 agent 运行已达上限 " + cap + " 次（本地日 " + DK.ymdLocal() + "，已跑 " + ranToday + " 次）—— 拒绝再起会话（护栏，不是故障；明天再试或 --max-per-day=N）";
    appendRun(d, rec);
    return rec;
  }
  const sp = NA.spawnHeadless(promptFor(brief), { exe: o.exe, cli: o.cli, timeoutMs: timeoutMin * 60000 });
  rec.exe = sp.exe; rec.patch = sp.patch; rec.keyFrom = sp.keyFrom; rec.code = sp.code; rec.ok = !sp.preErr && sp.code === 0;
  if (sp.stdout) rec.out = NA.decode(sp.stdout).slice(-8000);
  if (sp.stderr) rec.err = NA.decode(sp.stderr).slice(-2000);
  if (sp.preErr) rec.err = (rec.err ? sp.preErr + " ｜ " + rec.err : sp.preErr);
  const after = dirtyCount(o.gitRun);
  rec.dirtyAfter = after;
  /* `changed` 只在**两头都读得到**时给结论（少一头 ⇒ null = 判不了，绝不拿 0 冒充"没改"）。 */
  rec.changed = (before == null || after == null) ? null : (after - before);
  rec.answer = String(rec.out || "").split("\n").map(s => s.trim()).filter(Boolean).pop() || "";
  appendRun(d, rec);
  return rec;
}

function state(dir) {
  const led = readRuns(dir);
  const runs = led.runs || [];
  const ok = runs.filter(x => x.ok);
  const last = runs.length ? runs[runs.length - 1] : null;
  return { updatedAt: led.updatedAt || null, runs: runs.length, ok: ok.length,
    today: countToday(runs, new Date()), maxPerDay: DEFAULT_MAX_PER_DAY,
    last: last ? Object.assign({}, last, { out: undefined, err: undefined }) : null,
    totalChanged: runs.reduce((s, x) => s + (x.changed || 0), 0), ledger: path.join(dir || DATA, RUNS_NAME) };
}

/* ---------- CLI ---------- */
if (require.main === module) {
  try {
    if (HAS("--state")) {
      const s = state(DATA);
      console.log(HAS("--json") ? JSON.stringify(s, null, 1) : ("跑过 " + s.runs + " 次（成功 " + s.ok + "）｜今日 " + s.today + "/" + s.maxPerDay + " 次｜累计改动 " + s.totalChanged +
        " 个文件｜台账 " + s.ledger + (s.last ? "｜最近一次 " + s.last.at + " exit=" + s.last.code + " 改动 " + s.last.changed +
        " 个：" + String(s.last.answer || "").slice(0, 80) : "")));
      process.exit(0);
    }
    if (HAS("--enable") || HAS("--disable")) {
      const r = AC.setSwitch(DATA, { off: HAS("--disable"), cmd: val("--cmd", "") });
      const sw = AC.readSwitch(DATA);
      if (!r.on) console.log("[loop-agent] 已**关**：删除 " + r.path + " ⇒ 环路回到「只产出证据包、代码零改动」（`agent.dossier` 记 pending）");
      else {
        console.log("[loop-agent] 已**开**：环路会把证据包交给 agent —— `" + r.cmd + "`（写入 " + r.path + "）");
        console.log("  ⚠ 代价三条：① 花 token；② agent 拿 danger-full-access + approval never" +
          "（`headless` 默认 read-only+ask，不抬它就一个工具都拿不到）；③ 它会**改本仓代码**，改动由环路门禁把关（绿了提交、红了回滚）。");
        console.log("  撤销 = `node tools/loop_agent_run.js --disable`；跑次与改动留证见 `--state`。");
      }
      console.log("  （此刻开关状态：on=" + sw.on + (sw.why ? "；" + sw.why : "") + "）");
      process.exit(0);
    }
    if (HAS("--prompt")) {
      const b = briefArg();
      if (!b) { console.error("[loop-agent] `--prompt` 需要证据包路径"); process.exit(2); }
      console.log(promptFor(b));
      process.exit(0);
    }
    if (HAS("--run")) {
      const b = briefArg();
      if (!b) { console.error("[loop-agent] `--run` 需要证据包路径"); process.exit(2); }
      const r = run(DATA, { brief: b, exe: val("--dsh-exe", ""), cli: val("--dsh-cli", ""), timeoutMin: val("--timeout-min", ""), maxPerDay: val("--max-per-day", "") });
      if (HAS("--json")) console.log(JSON.stringify(r, null, 1));
      else {
        console.log("[loop-agent] exit=" + r.code + (r.ok ? " ✓" : " ✗") + "｜证据包 " + r.brief +
          "｜脏文件 " + r.dirtyBefore + " → " + r.dirtyAfter + "（改动 " + (r.changed == null ? "判不了" : r.changed) + " 个）");
        if (r.answer) console.log("[loop-agent] agent 回报：" + r.answer);
        if (r.err) console.log("[loop-agent] 诊断尾部：" + String(r.err).slice(-300));
      }
      process.exit(r.ok ? 0 : 1);
    }
    console.log("用法：node tools/loop_agent_run.js [--prompt <brief> | --run <brief> [--timeout-min=N] [--max-per-day=N] [--dsh-exe=路径] | --enable [--cmd=\"…{brief}…\"] | --disable | --state] [--json]");
    process.exit(0);
  } catch (e) { console.error("[loop-agent] 异常：" + e.message); process.exit(1); }
}

module.exports = { promptFor: promptFor, run: run, state: state, readRuns: readRuns, appendRun: appendRun,
  dirtyCount: dirtyCount, briefAbs: briefAbs, roundOf: roundOf, RUNS_NAME: RUNS_NAME, DEFAULT_TIMEOUT_MIN: DEFAULT_TIMEOUT_MIN,
  countToday: countToday, capReached: capReached, DEFAULT_MAX_PER_DAY: DEFAULT_MAX_PER_DAY };
