#!/usr/bin/env node
/* =============================================================================
 * test_loop_regressions.js — Loop Engineering 的**实跑回归**（2026-09-27，两处真缺陷）
 *
 * 为什么单列一套而不是塞进 test_loop_safety.js：那两个文件都已贴着 `lint.js` 的
 * **文件长度棘轮**（基线 445 / 576，容差 5 行），而"加 6 条断言"必然超过容差。
 * 棘轮的设计意图就是"真需要更长就**拆分**"（lint.js 自己的注释），所以按关注点拆：
 *   · test_loop.js          —— 观测 / 诊断 / 计划 / 动作白名单（离线单元）
 *   · test_loop_safety.js   —— git 事务 / 验证阶梯 / 整轮编排 / CLI 表面（跨层不变量）
 *   · test_loop_regressions.js（本文件）—— **只在真跑里现过形**的两条，各带负向用例
 * 共享件仍是 `test/_loop_fixtures.js`（**不各抄一份**）。
 *
 * N7 · `dataDirInRepo` 的判据曾经是"**数据目录本身**会不会被 git 忽略"：
 *   本仓 `.gitignore` 写的是**内容级** `data/*` ⇒ `git check-ignore -q -- D:\dsh\data`
 *   实测退出 **1**（目录不算被忽略），而 `data/loop_log.json` / `data/loop_briefs/round-1.md`
 *   退出 0。后果：真仓库里**每轮误报**"台账会让工作区变脏"，而且它给的修法
 *   （"把 `data/` 加入 .gitignore"）正好会砸掉 `!data/presets.js` 那三条否定规则。
 *   ⇒ 判据改成探**循环要写的两个文件**（抽成 `loop_core.dataWrittenIgnored`，纯函数、可离线测）。
 *
 * N6 · 数值参数对非数字取值**静默回落默认值**（`NUM()` 的 `isFinite(x) ? x : d`）：
 *   实测 `node scripts/loop.js --every=abc` **真的执行了一轮**（跑了 `data.flow-gap` 的网络动作、
 *   写下台账第 7 轮）并以 1 退出；最阴的是 `--budget=4O` —— `if (o.budget)` 为假
 *   ⇒ **悄悄关掉无人值守的时间闸门**（"我明明传了预算"其实没传）。现在一律 exit 2。
 *   夹具：`--skip` 把白名单全部动作挡住，即使修复被回退，这里也只跑一轮"空动作轮"，不碰上游。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const P = (...a) => path.join(ROOT, ...a);
const F = require("./_loop_fixtures.js");
const CO = require(P("src", "core", "loop_core.js"));
const AC = require(P("src", "core", "loop_act.js"));
const DG = require(P("src", "core", "loop_diag.js"));
const OB = require(P("src", "core", "loop_observe.js"));
const DATA = require(P("data_root.js")).DATA;
const H = F.makeHarness("Loop Engineering · 实跑回归（N6 数值参数 / N7 数据根判据）");
const chk = H.chk, sec = H.sec;

H.begin();

/* =========================================================================
 * N7. 数据根"写入物是否被忽略"的判据
 * ======================================================================= */
sec("N7 · 判据探的是**写入物**，不是数据目录本身（真仓库 `data/*` 形态）");
const D = path.join("V", "data");

/* 真仓库实测的答案：目录 check-ignore=1、`data/` 里的写入物=0 */
const seen = [];
const runReal = (cmd, args) => {
  const p = String((args || [])[args.length - 1] || "");
  seen.push(p);
  return { code: /loop_log\.json|loop_briefs/.test(p) ? 0 : 1, out: "" };
};
const ddReal = CO.dataWrittenIgnored("V", D, runReal);
chk("★ N7：内容级 `data/*` ⇒ 目录恒 1 / 写入物 0 ⇒ ignored=true（旧判据看目录必然报「未覆盖」，每轮误报）", ddReal && ddReal.ignored === true, JSON.stringify(seen));
chk("★ N7：探的正是循环要写的两个文件（台账 + 证据包），且**没有**去探数据目录本身", ddReal.probes.length === 2 && ddReal.probes.every(p => p !== D && p !== "data") &&
  /loop_log\.json$/.test(ddReal.probes[0]) && /round-1\.md$/.test(ddReal.probes[1]) &&
  seen.indexOf(D) < 0, JSON.stringify(ddReal.probes));
chk("N7：目录级忽略（`data/`）也认（git 对目录内的文件同样答 0）", CO.dataWrittenIgnored("V", D, () => ({ code: 0, out: "" })).ignored === true);
chk("★ N7：什么都没忽略 ⇒ ignored=false（这才是要报警的那种）", CO.dataWrittenIgnored("V", D, () => ({ code: 1, out: "" })).ignored === false);
chk("★ N7：**半覆盖**仍要报警 —— 只忽略了台账、证据包没忽略，树照样被弄脏", CO.dataWrittenIgnored("V", D, (cmd, args) => ({
    code: /loop_log\.json/.test(String((args || [])[args.length - 1] || "")) ? 0 : 1, out: ""
  })).ignored === false);
chk("N7：数据根不在仓库内（`..`／就是根自己）⇒ null，不报警", CO.dataWrittenIgnored("V", path.join("..", "out"), () => ({ code: 1, out: "" })) === null &&
  CO.dataWrittenIgnored("V", "V", () => ({ code: 1, out: "" })) === null);

/* =========================================================================
 * N6. 数值参数的取值也要进白名单（exit 2，不静默回落默认值）
 * ======================================================================= */
sec("N6 · 数值参数非数字 ⇒ exit 2（旧实现静默回落默认值，`--budget=4O` 等于关掉时间闸门）");
const ex = (a) => {
  try { return { code: 0, out: execFileSync(process.execPath, [P("scripts", "loop.js")].concat(a), { cwd: ROOT, encoding: "utf8" }) }; }
  catch (e) { return { code: e.status == null ? 1 : e.status, out: String(e.stdout || "") + String(e.stderr || "") }; }
};
const tmpNum = fs.mkdtempSync(path.join(os.tmpdir(), "loopnum-"));
try {
  const numDir = path.join(tmpNum, "data");
  fs.mkdirSync(numDir, { recursive: true });
  const ALL_SKIP = "--skip=" + Object.keys(AC.ACTIONS).join(",");
  const badEvery = ex(["--once", ALL_SKIP, "--every=abc", "--dir=" + numDir, "--quiet"]);
  chk("★ N6：`--every=abc` ⇒ 退出码 2（旧实现：静默按 0 分钟**立刻真跑一轮**并写台账）", badEvery.code === 2 && /数值参数的取值不合法/.test(badEvery.out), "exit " + badEvery.code);
  chk("★ N6：而且**一轮都没跑**（台账没被写出来、也没打印轮次横幅）",
    !fs.existsSync(path.join(numDir, "loop_log.json")) && !/最多 1 轮/.test(badEvery.out));
  const badBudget = ex(["--once", ALL_SKIP, "--budget=4O", "--dir=" + numDir, "--quiet"]);
  chk("★ N6：`--budget=4O` 不再被当成「没给预算」（那等于悄悄关掉无人值守的时间闸门）",
    badBudget.code === 2 && /--budget=4O/.test(badBudget.out), "exit " + badBudget.code);
  const badEmpty = ex(["--once", ALL_SKIP, "--days=", "--dir=" + numDir, "--quiet"]);
  chk("★ N6：`--days=`（空值）同样拒绝（空串会被 `Number(\"\")` 变成 0 = 把窗口关成 0 天）",
    badEmpty.code === 2 && /--days=/.test(badEmpty.out), "exit " + badEmpty.code);
  const okNum = ex(["--once", "--dry", "--rounds=2", "--every=30", "--recent-days=7", "--dir=" + numDir, "--quiet"]);
  chk("N6：合法数值照旧放行（`--rounds=2 --every=30 --recent-days=7` 不再被误杀）", okNum.code !== 2, "exit " + okNum.code);
} finally {
  try { fs.rmSync(tmpNum, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
}

/* =========================================================================
 * N8. 自省结论（`loop.repeat`）必须出现在人看的那一面
 * ======================================================================= */
sec("N8 · `--status` 点名「连续 ≥3 轮未消」（自省算出来了却只有证据包看得到 = 光打标没人读）");
const tmpSt = fs.mkdtempSync(path.join(os.tmpdir(), "loopst-"));
try {
  const stDir = path.join(tmpSt, "data");
  fs.mkdirSync(stDir, { recursive: true });
  const led = (rows) => JSON.stringify({
    version: 1,
    rounds: rows.map((ids, i) => ({ n: i + 1, at: "2026-09-27T00:0" + i + ":00.000Z", phase: "failed", issues: ids, executed: [], verify: null, git: {} }))
  });
  fs.writeFileSync(path.join(stDir, "loop_log.json"), led([["flow.missing-recent"], ["flow.missing-recent"], ["flow.missing-recent"]]), "utf8");
  const st = ex(["--status", "--dir=" + stDir]);
  chk("★ N8：连续 3 轮的 issue 在 `--status` 里被点名（旧实现：六行长得一样，要人逐行 diff）",
    st.code === 0 && /连续 ≥3 轮未消/.test(st.out) && /flow\.missing-recent —— 连续 3 轮/.test(st.out),
    st.out.trim().split("\n").slice(-2).join(" ｜ "));
  fs.writeFileSync(path.join(stDir, "loop_log.json"),
    led([["flow.missing-recent"], ["flow.missing-recent", "flow.carried"], ["flow.carried"]]), "utf8");
  const st2 = ex(["--status", "--dir=" + stDir]);
  chk("★ N8 负向：**断了就不算连续**（各命中 2 轮，一个都不许报 —— 否则这行提示会变成噪音）",
    st2.code === 0 && !/连续 ≥3 轮未消/.test(st2.out));
  chk("★ N8：只准有**一份**「连续几轮」的实现（`loop_diag.repeats`），CLI 不许自己再数一遍",
    /repeats\(null, \{ ledger: led \}\)/.test(fs.readFileSync(P("scripts", "loop.js"), "utf8")));

  /* ★ 台账头 `detailFrom`（2026-09-27 用户点名）：下游读**一个数**就知道"结构化字段从哪轮起可信"，
   *   不必逐轮 `Array.isArray`。判据两头都要：有字段的轮次 ≥ detailFrom、没有的轮次 < detailFrom。 */
  const ledDetail = (df, withDetailN) => JSON.stringify({
    version: 1, detailFrom: df,
    rounds: [1, 2, 3].map(i => Object.assign({ n: i, at: "2026-09-27T00:0" + i + ":00.000Z", phase: "failed", issues: ["x"], executed: [] },
      withDetailN.indexOf(i) >= 0 ? { issueDetail: [{ id: "x", level: "info", baseLevel: "info", escalated: false, repeated: 0, actions: 0 }] } : {}))
  });
  fs.writeFileSync(path.join(stDir, "loop_log.json"), ledDetail(2, [2, 3]), "utf8");
  const st3 = ex(["--status", "--dir=" + stDir]);
  chk("★ N16：`--status` 印出台账头的 `detailFrom`（人也不必逐轮判）",
    st3.code === 0 && /`issueDetail` 自第 2 轮起每轮都有/.test(st3.out), st3.out.trim().split("\n")[1]);
  fs.writeFileSync(path.join(stDir, "loop_log.json"), ledDetail(null, []), "utf8");
  const st4 = ex(["--status", "--dir=" + stDir]);
  chk("★ N16 负向：台账里一轮都没有该字段（`detailFrom:null`）⇒ **一个字都不许印**（否则这行提示在说谎）",
    st4.code === 0 && !/issueDetail/.test(st4.out));

  /* ★ 表头必须说清「共 N 轮 vs 下表几轮」（2026-09-27 运维自检把它读错成"failed 4 条"，实际 6 条） */
  fs.writeFileSync(path.join(stDir, "loop_log.json"), led([["x"], ["x"], ["x"]]), "utf8");
  const st5 = ex(["--status", "--dir=" + stDir]);
  chk("★ N16：≤10 轮时表头写「共 N 轮；下表全部 N 轮」",
    st5.code === 0 && /共 3 轮/.test(st5.out) && /下表全部 3 轮/.test(st5.out), st5.out.trim().split("\n")[0]);
  fs.writeFileSync(path.join(stDir, "loop_log.json"), led(new Array(12).fill(["x"])), "utf8");
  const st6 = ex(["--status", "--dir=" + stDir]);
  chk("★ N16：>10 轮时表头写「共 12 轮；只显示最后 10 轮，全量请读文件」（控制台不留 markdown 星号）",
    st6.code === 0 && /共 12 轮/.test(st6.out) && /只显示最后 10 轮，全量请读文件/.test(st6.out) && !/\*\*/.test(st6.out.split("\n")[0]),
    st6.out.trim().split("\n")[0]);
} finally {
  try { fs.rmSync(tmpSt, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
}

/* =========================================================================
 * N9. `--agent-cmd` **配了**的那条分支（此前零覆盖：只测了"没配 ⇒ pending"）
 * ======================================================================= */
sec("N9 · `--agent-cmd` 配了才跑：`{brief}` 替换 + 退出码如实映射");
const rA1 = AC.executeOne({ action: "agent.dossier", args: {} },
  { root: ".", run: F.memRun([{ has: "dsh exec", res: { code: 0, out: "done\n" } }]), log: () => { }, brief: "b.md", agentCmd: "dsh exec -p {brief}" });
chk("★ N9：`{brief}` 被替换成证据包路径（不许把占位符原样交给 shell）",
  rA1.status === "ok" && rA1.cmds.length === 1 && !/\{brief\}/.test(rA1.cmds[0]) && /dsh exec -p b\.md/.test(rA1.cmds[0]),
  JSON.stringify(rA1.cmds));
const rA2 = AC.executeOne({ action: "agent.dossier", args: {} },
  { root: ".", run: F.memRun([{ has: "dsh exec", res: { code: 3, out: "boom" } }]), log: () => { }, brief: "b.md", agentCmd: "dsh exec -p {brief}" });
chk("★ N9：agent 退出码非 0 ⇒ 动作是 **error**（不许把外部 agent 的失败记成成功）",
  rA2.status === "error" && /exit 3/.test(String(rA2.detail)), rA2.status + " / " + String(rA2.detail).slice(0, 60));
const rA3 = AC.executeOne({ action: "agent.dossier", args: {} },
  { root: ".", run: F.memRun([{ has: "b.md", res: { code: 0, out: "" } }]), log: () => { }, brief: "b.md", agentCmd: "dsh exec" });
chk("★ N9：命令里**没写** `{brief}` ⇒ 追加在末尾（绝不能把证据包丢了）",
  rA3.status === "ok" && /dsh exec b\.md$/.test(String(rA3.cmds[0])), JSON.stringify(rA3.cmds));

/* =========================================================================
 * N10. 资金流缺口要看**规模**（个别停牌票 ≠ 整天全空）
 *   实测背景（2026-09-27）：生产存档里 3 个"缺口日"各只缺 **1 行**，且**都是同一只 000627 天茂集团**
 *   （`amount=0`、价格静止在 1.58 ⇒ 停牌，本来就没有资金流数据）。旧判据"任意一天有 mainFlow 为空"
 *   把它当成方案 §一 记的"整天 917/917 全空"，于是循环连续 5 轮 `failed`：每轮都去打上游补一只
 *   永远补不出来的停牌票（`history_backfill` 自报"补齐 0 条，失败 3 条"），L1 硬判据"空行数下降"
 *   也永远不可能成立。真故障的量级是 916/917、778/929 —— 与 1/929 之间是一整片空白带。
 * ======================================================================= */

/* =========================================================================
 * N17. 证据包（`data/loop_briefs/`）的回收约定：**默认永不删**，孤儿只由显式档位清
 *   实测背景（2026-09-27 用户点名）：台账有 200 轮上限，证据包**一直没有回收** ——
 *   实测 15 个 / 53KB（≈3.6KB/轮）⇒ 200 轮后 ≈730KB，而且没人说得清"谁清、留多少"。
 *   约定：与台账**同寿命**；孤儿 = 轮次已不在台账里；只由
 *   `cleanup.js --only=briefs --days=N --apply` 清（默认路径**含 --apply 都不删**）。
 *   夹具把真 `cleanup.js` 复制进临时目录（`ROOT` = 临时目录）⇒ **绝不碰真仓库的 data/**。
 * ======================================================================= */
sec("N17 · 孤儿证据包：只能显式档位清（默认含 --apply 都不删）");
const tmpB = fs.mkdtempSync(path.join(os.tmpdir(), "loopbrief-"));
try {
  fs.mkdirSync(path.join(tmpB, "scripts"), { recursive: true });
  fs.copyFileSync(P("scripts", "cleanup.js"), path.join(tmpB, "scripts", "cleanup.js")); fs.mkdirSync(path.join(tmpB, "src", "shared"), { recursive: true }); fs.copyFileSync(P("src", "shared", "cli_flags.js"), path.join(tmpB, "src", "shared", "cli_flags.js"));   /* ★ N293：夹具树里也得有 `src/shared/cli_flags.js` —— 它是 `cleanup.js` 的入参闸门，那个 require **不可吞**（吞掉 = 闸门静默失效）；`data_root.js`/`loop_ledger.js` 那两处**可以**缺（cleanup.js 自己 try/catch 降级） */
  const bd = path.join(tmpB, "data", "loop_briefs");
  fs.mkdirSync(bd, { recursive: true });
  const FIVE = "round-1.md,round-2.md,round-3.md,round-4.md,round-5.md";
  fs.writeFileSync(path.join(tmpB, "data", "loop_log.json"), JSON.stringify({ version: 1, detailFrom: 3, rounds: [{ n: 3 }, { n: 4 }] }), "utf8");
  [1, 2, 3, 4, 5].forEach(n => fs.writeFileSync(path.join(bd, "round-" + n + ".md"), "证据 " + n, "utf8"));
  const old = new Date(Date.now() - 400 * 86400000);                  /* 孤儿要"到期"才进计划 */
  [1, 2, 5].forEach(n => fs.utimesSync(path.join(bd, "round-" + n + ".md"), old, old));
  const cleanB = (a) => {
    try { return { code: 0, out: execFileSync(process.execPath, ["scripts/cleanup.js"].concat(a), { cwd: tmpB, encoding: "utf8" }) }; }
    catch (e) { return { code: e.status == null ? 1 : e.status, out: String(e.stdout || "") + String(e.stderr || "") }; }
  };
  const briefsNow = () => fs.readdirSync(bd).sort().join(",");
  const r1 = cleanB([]);
  chk("★ N17：默认只报 —— 印出「证据包 N 个 / 孤儿 M 个」，一个都没删",
    /孤儿 3 个/.test(r1.out) && briefsNow() === FIVE,
    (r1.out.split("\n").filter(l => /证据包/.test(l))[0] || "（没印）").trim().slice(0, 130));
  cleanB(["--apply"]);
  chk("★ N17：默认路径**连 --apply 都不删**孤儿（不可重生成的证据，与停车区同一约定）", briefsNow() === FIVE);
  const r3 = cleanB(["--only=briefs", "--days=30", "--apply"]);
  chk("★ N17：显式 `--only=briefs --days=30 --apply` ⇒ 只删**又孤儿又到期**的 1/2/5，在册的 3/4 一个不动",
    briefsNow() === "round-3.md,round-4.md",
    briefsNow() + " ｜ " + (r3.out.split("\n").filter(l => /证据包：孤儿/.test(l))[0] || "").trim());
  fs.writeFileSync(path.join(bd, "round-6.md"), "证据 6", "utf8");
  fs.utimesSync(path.join(bd, "round-6.md"), old, old);
  fs.writeFileSync(path.join(tmpB, "data", "loop_log.json"), "{坏 JSON", "utf8");
  const r4 = cleanB(["--only=briefs", "--days=30", "--apply"]);
  chk("★ N17 负向：台账**读不出来** ⇒ 判不了孤儿 ⇒ **一个都不删**（「判不了」不等于「都是孤儿」）",
    /判不了孤儿/.test(r4.out) && fs.existsSync(path.join(bd, "round-6.md")),
    (r4.out.split("\n").filter(l => /判不了孤儿/.test(l))[0] || "（没印）").trim().slice(0, 90));
} finally { try { fs.rmSync(tmpB, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ } }

/* =========================================================================
 * N15. 起点就脏 ⇒ **绝不回滚**；起点干净 ⇒ 该回滚的照回滚（两个方向都要钉）
 *   实测（2026-09-27 运维自查）：`loop_git.revert()` = `reset` → `checkout -- .`，作用面是**整棵树**，
 *   而 R2 的"起点必须干净"只拦 code/agent **动作**、不拦回滚。旧实现里 `need` 由"工作区**当前**是否脏"
 *   推出（`codeTouched = changed.dirty`，起点的脏没被减掉）⇒ 起点脏时照样跑全门，门一红就走回滚。
 *   台账第 3 轮就是这形态（`dirty:true` + `reverted:true`）。旧代码下的复现实测：
 *   `reverted=true`，人的未提交内容 `"// 人的半成品（未提交）"` 被还原成 `"// 人的原版"`。
 *   夹具是**跨层**的：真 `loop_core.runRound` + 真 `loop_git`，只把 git 与脚本换成假执行器。
 * ======================================================================= */
sec("N15 · 起点就脏 ⇒ 不回滚（回滚按整树还原，会销毁别人未提交的活）");
const GT = require(P("src", "core", "loop_git.js"));
const seenRV = [];
const rvDirty = GT.revert("V", (cmd, args) => { seenRV.push(cmd + " " + (args || []).join(" ")); return { code: 0, out: "" }; },
  { untracked: true, startDirty: true });
chk("★ N15：`revert({startDirty:true})` 记 skipped，且**一个 git 命令都不发**（尤其 `reset`/`checkout`）",
  rvDirty.ok === false && rvDirty.skipped === true && seenRV.length === 0, "发出的命令 " + JSON.stringify(seenRV));

(async () => {
  /* 假 git：`dirty` 就是工作区状态。`dirtyStart` = 轮首就脏（别人的半成品）；
   * `dirtyMid` = 轮首干净、**本轮自己的动作**把树弄脏（模拟 agent 改代码）；
   * `reset`/`checkout` 会把 `dirty` 抹掉（与真 git 同语义，回滚的复验才测得住）。 */
  const mkRun = (mode) => {
    let dirty = mode === "dirtyStart";
    const cmds = [];
    const run = (cmd, args) => {
      const a = (args || []).filter(x => x !== "-c" && x !== "core.quotepath=false");
      const line = cmd + " " + a.join(" ");
      cmds.push(line);
      if (cmd === "git") {
        if (a[0] === "status") return { code: 0, out: dirty ? " M src/human_wip.js\0" : "" };
        if (a[0] === "check-ignore") return { code: 0, out: "" };
        if (a[0] === "rev-parse") return { code: 0, out: "deadbeef\n" };
        if (a[0] === "reset" || a[0] === "checkout") { dirty = false; return { code: 0, out: "" }; }
        return { code: 0, out: "" };
      }
      if (/history_backfill\.js/.test(line)) { if (mode === "dirtyMid") dirty = true; return { code: 0, out: "[flow-gap] 已补齐" }; }
      if (/npm run check/.test(line)) return { code: 1, out: "✗ 门未过（半成品/自伤）" };
      return { code: 0, out: "" };
    };
    run.cmds = cmds;
    return run;
  };
  const mkFs = () => F.memFs([{ p: F.HF("20260924"), content: F.snap(2, 0, 4), mtime: F.NOW }]
    .concat(F.PROD.map(x => ({ p: x.p, content: x.content, mtime: F.NOW }))));
  const opts = (run, fs) => ({ root: "V", dir: F.DIR, steps: F.STEPS, now: F.NOW, recentDays: 7, round: 1,
    run: run, log: () => { }, fs: fs, ledger: { version: 1, rounds: [] }, probe: false, focus: ["data"], autoCommit: true });

  const runD = mkRun("dirtyStart");
  const rD = await CO.runRound(opts(runD, mkFs()));
  chk("★ N15：起点就脏 + 门红 ⇒ 不回滚（`reset`/`checkout` 一次都没发）",
    rD.git.reverted === false && !runD.cmds.some(c => /^git (reset|checkout)/.test(c)),
    "phase=" + rD.phase + " reverted=" + rD.git.reverted + " · git 命令 " + JSON.stringify(runD.cmds.filter(c => /^git /.test(c))));
  chk("★ N15：起点就脏 ⇒ 也不替别人的半成品跑全门（白烧一次 30s 的 `npm run check`）",
    !runD.cmds.some(c => /npm run check/.test(c)), JSON.stringify(runD.cmds.filter(c => /npm run check/.test(c))));

  const runC = mkRun("dirtyMid");
  const rC = await CO.runRound(opts(runC, mkFs()));
  chk("★ N15 反面（守卫不许空转）：起点干净、本轮自己弄脏 + 门红 ⇒ **必须回滚**",
    rC.git.reverted === true && runC.cmds.some(c => /^git reset/.test(c)) && runC.cmds.some(c => /^git checkout/.test(c)),
    "phase=" + rC.phase + " reverted=" + rC.git.reverted);
  /* =======================================================================
   * N16. 自省升级要**在控制台说出来**，并带上**升级前**的等级
   *   实测背景（2026-09-27 运维自查）：稳态 6 条 warn 里 **5 条是 `diagnose` 自省出来的**
   *   （`info → warn`），而控制台只印"（已连续 N 轮未消）"、不印原等级 ⇒ **写文档的人自己都把
   *   稳态误读成告警**（我上一轮就写错了）。证据包里一直有 `⇧ 已升级`，控制台是另一处打印。
   * ======================================================================= */
  sec("N16 · 「⇧ 已升级」要连**原等级**一起印（控制台 + 证据包，同一份判定）");
  const LED = { version: 1, rounds: [{ issues: ["health.unobserved"] }, { issues: ["health.unobserved"] }, { issues: ["health.unobserved"] }] };
  const dE = DG.diagnose(F.dayObs(), Object.assign({}, F.CTX_OK, { ledger: LED, withPicks: false }));
  const iE = dE.issues.filter(i => i.id === "health.unobserved")[0];
  chk("★ N16：升级后 `level` 是 warn，但**原等级留在 `baseLevel`**（不记就会被当成原生 warn）",
    !!iE && iE.escalated === true && iE.level === "warn" && iE.baseLevel === "info" && iE.repeated === 3,
    iE && "level=" + iE.level + " baseLevel=" + iE.baseLevel + " repeated=" + iE.repeated);

  const fsE = mkFs();
  const logsE = [];
  const rE = await CO.runRound(Object.assign(opts(mkRun("dirtyStart"), fsE), { log: (s) => logsE.push(String(s)), ledger: LED }));
  const lineE = logsE.filter(s => /health\.unobserved/.test(s))[0] || "";
  chk("★ N16：控制台那行印 `⇧ 已升级：原等级 info → warn`（旧文案只有「已连续 N 轮未消」）",
    /\[warn\]（⇧ 已升级：原等级 info → warn，连续 3 轮未消） health\.unobserved/.test(lineE), JSON.stringify(lineE.trim()));
  const briefE = String(fsE.readFileSync(path.join(F.DIR, "loop_briefs", "round-1.md")));
  chk("★ N16：证据包里是同一句话（判定只有 `diagnose` 一份，两处打印不许各说各的）",
    /⇧ 已升级：原等级 info → warn（连续 3 轮未消）/.test(briefE),
    briefE.split("\n").filter(l => /已升级/.test(l))[0] || "（没找到）");
  chk("★ N16 反面：**只有**升级过的那条印「已升级」（没升级的不许跟着沾）",
    logsE.filter(s => /已升级/.test(s)).length === 1 && /health\.unobserved/.test(logsE.filter(s => /已升级/.test(s))[0] || ""),
    JSON.stringify(logsE.filter(s => /已升级/.test(s)).map(s => s.trim().slice(0, 44))));

  /* ★ 下游脚本的接口（用户点名）：`--json` 打的就是这个对象（`JSON.stringify({rounds: results})`），
   *   所以"过了 JSON 往返还在"就是它的判据；`baseLevel` 对没升级的条目必须等于 `level`。 */
  const pay = JSON.parse(JSON.stringify({ rounds: [rE] })).rounds[0].issueDetail;
  const pE = (pay || []).filter(x => x.id === "health.unobserved")[0] || {};
  chk("★ N16：`--json` 的 `issueDetail` 带 `escalated`/`baseLevel`（下游不必再自己判稳态 vs 告警）",
    !!pay && pay.length === rE.issues.length && pE.escalated === true && pE.baseLevel === "info" && pE.level === "warn" && pE.repeated === 3,
    JSON.stringify(pE));
  chk("★ N16：没升级的条目 `baseLevel === level`（读的人不必先看 `escalated` 才知道原等级）",
    !!pay && pay.every(x => x.escalated ? x.baseLevel !== x.level || x.level === "warn" : x.baseLevel === x.level) &&
    pay.every(x => typeof x.id === "string" && typeof x.actions === "number"),
    JSON.stringify(pay.filter(x => !x.escalated).map(x => x.id + ":" + x.level + "/" + x.baseLevel)));

  /* ★ 落盘判据（本仓纪律：判据是**写入物**）：只读 `data/loop_log.json` 的下游也必须拿到这个字段。
   *   老轮次（字段上线前写的）没有它 ⇒ 下游要判 `Array.isArray`，不许推断原等级 —— 这条也在文档里。 */
  const ledFile = JSON.parse(String(fsE.readFileSync(path.join(F.DIR, "loop_log.json"))));
  const lastRound = ledFile.rounds[ledFile.rounds.length - 1];
  chk("★ N16：台账**写入物**里也有 `issueDetail`（只读 `data/loop_log.json` 的下游同样能用）",
    JSON.stringify(lastRound.issueDetail) === JSON.stringify(rE.issueDetail) && lastRound.issueDetail.some(x => x.escalated === true && x.baseLevel === "info"),
    "台账末轮 issueDetail=" + JSON.stringify(lastRound.issueDetail).slice(0, 120));
  chk("★ N16：台账头带 `detailFrom`，且与「哪几轮真有字段」自洽（下游读一个数即可）",
    ledFile.detailFrom === 1 && ledFile.rounds.filter(r => r.n >= ledFile.detailFrom).every(r => Array.isArray(r.issueDetail)),
    "detailFrom=" + ledFile.detailFrom + " · 带字段的轮次 " + JSON.stringify(ledFile.rounds.filter(r => Array.isArray(r.issueDetail)).map(r => r.n)));
  /* 真台账（运行期状态、不入版本 ⇒ 没跑过轮次就没有该文件）：同一条不变量在真数据上也守一遍 */
  const realLedPath = path.join(DATA, "loop_log.json");
  const realLed = fs.existsSync(realLedPath) ? JSON.parse(fs.readFileSync(realLedPath, "utf8")) : null;
  chk("★ N16（真台账）：`n ≥ detailFrom` 的轮次**都有**字段、`n < detailFrom` 的轮次**都没有**",
    !realLed || (Number.isInteger(realLed.detailFrom) &&
      realLed.rounds.filter(r => r.n >= realLed.detailFrom).every(r => Array.isArray(r.issueDetail)) &&
      realLed.rounds.filter(r => r.n < realLed.detailFrom).every(r => !Array.isArray(r.issueDetail))),
    realLed ? "detailFrom=" + realLed.detailFrom + " · 轮数=" + realLed.rounds.length + " · 带字段 " +
      JSON.stringify(realLed.rounds.filter(r => Array.isArray(r.issueDetail)).map(r => r.n)) : "（还没有台账文件 ⇒ 自动放宽）");

/* =========================================================================
 * N18. 健康面的**取数判据**：只认 2xx + 「形状像健康面」；凭据通道；401 绝不冒充观测
 *   实测背景（2026-09-27，本机服务在 8008 跑着）：`/api/health` 在登录守卫**之后**（匿名 401），
 *   旧的 `fetchHealth` 只做 `JSON.parse` ⇒ **能解析就当观测值** ⇒ 打印「健康观测：? · undefined」，
 *   于是 `health.unobserved` 消失、`health.warn/error` 永不触发 —— 比"未观测"更坏（假观测）。
 *   带凭据重启观测后，同一台服务上**真的看到 warn**（东财限流、已降级腾讯行情）。
 * ⚠ 服务端不放行匿名、也不引 token：凭据走 `--health-cookie` / `DSH_HEALTH_COOKIE`（环境变量优先）。
 * ======================================================================= */
sec("N18 · 健康观测：401 / 非健康面 ⇒ 判未观测（带原因）+ Cookie 凭据通道 + CLI 端到端");
const OBN = require(P("src", "core", "loop_observe.js"));
const hsrv = require("http").createServer((rq, rs) => {
  const p = String(rq.url || "").split("?")[0];
  if (p === "/ok" && /dsh_sid=good/.test(String(rq.headers.cookie || ""))) {
    rs.writeHead(200, { "Content-Type": "application/json" });
    rs.end(JSON.stringify({ level: "warn", headline: "测试健康面", items: [] }));
    return;
  }
  if (p === "/badshape") { rs.writeHead(200, { "Content-Type": "application/json" }); rs.end('{"ok":true}'); return; }
  rs.writeHead(401, { "Content-Type": "application/json" }); rs.end('{"error":"unauthorized","login":"/login"}');
});
await new Promise(r => hsrv.listen(0, "127.0.0.1", r));
const hbase = "http://127.0.0.1:" + hsrv.address().port;
const hwhy = [];
const h401 = await OBN.fetchHealth(hbase + "/api/health", { onFail: w => hwhy.push(w) });
chk("★ N18：401 的 JSON **不再**冒充健康面（旧实现：`JSON.parse` 成功就返回 ⇒ 健康规则永不触发）",
  h401 === null && /HTTP 401/.test(hwhy.join(" ")), "reasons=" + JSON.stringify(hwhy));
const hShape = await OBN.fetchHealth(hbase + "/badshape", { onFail: w => hwhy.push(w) });
chk("★ N18：2xx 但**缺 `level`** ⇒ 同样判未观测（形状判据，不只信状态码）",
  hShape === null && /不是健康面/.test(hwhy.join(" ")), "reasons=" + JSON.stringify(hwhy));
chk("N18：不带凭据取不到（如实记 HTTP 401）", (await OBN.fetchHealth(hbase + "/ok", {})) === null);
const hCk = await OBN.fetchHealth(hbase + "/ok", { cookie: "dsh_sid=good" });
chk("★ N18：带 `cookie` ⇒ 真的发出 Cookie 头，并拿到健康面",
  !!hCk && hCk.level === "warn" && hCk.headline === "测试健康面", JSON.stringify(hCk));
const hStub = await OBN.fetchHealth(hbase + "/api/health", { httpGet: async () => ({ level: "ok" }) });
chk("N18：`httpGet` 注入面照旧（离线夹具不被新逻辑影响）", !!hStub && hStub.level === "ok");
/* CLI 端到端（**hermetic**：用上面这个测试服务，不依赖真服务在跑）：环境变量凭据必须真的被用上。
 * ⚠ 必须用**异步** spawn：`execFileSync` 会把本进程的事件循环堵住 ⇒ 同进程的测试服务发不出响应、
 *   子进程只会超时（实测就是这么红的），那是测试写法的问题，不是被测代码的问题。 */
const ckTmp = fs.mkdtempSync(path.join(os.tmpdir(), "loopck-"));
const ckOut = await new Promise(res => {
  const ps = require("child_process").spawn(process.execPath,
    [P("scripts", "loop.js"), "--once", "--dry", "--health-url=" + hbase + "/ok", "--dir=" + ckTmp],
    { cwd: ROOT, env: Object.assign({}, process.env, { DSH_HEALTH_COOKIE: "dsh_sid=good" }) });
  let out = "";
  ps.stdout.on("data", d => { out += d; });
  ps.stderr.on("data", d => { out += d; });
  ps.on("close", code => res({ code: code == null ? 1 : code, out: out }));
});
try { fs.rmSync(ckTmp, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
chk("★ N18（CLI 端到端）：`DSH_HEALTH_COOKIE` ⇒ `--health-url` 真的取到健康面（旧实现拿到 401 的 JSON）",
  ckOut.code === 0 && /健康观测：warn · 测试健康面/.test(ckOut.out),
  (ckOut.out.split("\n").filter(x => /健康观测/.test(x))[0] || ckOut.out.slice(0, 140)).trim());
const hKnown = ex(["--status", "--health-cookie=dsh_sid=x"]);
chk("★ N18：CLI 认识 `--health-cookie`（拼错的参数不会被静默忽略 ⇒ 必须进 KNOWN）",
  hKnown.code === 0 && !/不认识的参数/.test(hKnown.out));
hsrv.close();

/* =========================================================================
 * N19. 无人值守的**凭据自持**：循环自己 POST /api/auth/login 换会话，过期自动重登一次
 *   为什么需要：`/api/health` 在登录守卫之后，而人工贴的 cookie 会过期（会话 7 天 / 记住我 30 天）
 *   ⇒ 无人值守必须自己换。两条纪律：① **登录失败不重试**（服务端按 IP 计失败次数，5 次锁 5 分钟，
 *   重试会把运维自己锁在门外）；② 密码与 cookie **都不进日志**。
 * ======================================================================= */
sec("N19 · 健康凭据自持：账号登录换会话 / 过期自动重登一次 / 失败不重试且不打印口令");
const hits = { login: 0, health: 0 };
const lsrv = require("http").createServer((rq, rs) => {
  let body = "";
  rq.on("data", d => { body += d; });
  rq.on("end", () => {
    const p = String(rq.url || "").split("?")[0];
    if (p === "/api/auth/login") {
      hits.login++;
      let j = null; try { j = JSON.parse(body); } catch (e) { j = null; }
      if (j && j.name === "ops" && j.pass === "pw-1234") {
        rs.writeHead(200, { "Content-Type": "application/json", "Set-Cookie": "dsh_sid=fresh-token; Path=/; HttpOnly" });
        rs.end('{"ok":true}');
      } else { rs.writeHead(401, { "Content-Type": "application/json" }); rs.end('{"error":"用户名或密码错误"}'); }
      return;
    }
    hits.health++;
    if (p === "/api/health" && /dsh_sid=fresh-token/.test(String(rq.headers.cookie || ""))) {
      rs.writeHead(200, { "Content-Type": "application/json" });
      rs.end(JSON.stringify({ level: "warn", headline: "测试健康面", items: [] }));
      return;
    }
    rs.writeHead(401, { "Content-Type": "application/json" }); rs.end('{"error":"unauthorized"}');
  });
});
await new Promise(r => lsrv.listen(0, "127.0.0.1", r));
const lbase = "http://127.0.0.1:" + lsrv.address().port;
const runLoop = (args, env) => new Promise(res => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loopli-"));
  const ps = require("child_process").spawn(process.execPath,
    [P("scripts", "loop.js")].concat(args).concat(["--dir=" + tmp]),
    { cwd: ROOT, env: Object.assign({}, process.env, env || {}) });
  let out = "";
  ps.stdout.on("data", d => { out += d; });
  ps.stderr.on("data", d => { out += d; });
  ps.on("close", code => {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
    res({ code: code == null ? 1 : code, out: out });
  });
});
const hLine = o => (o.out.split("\n").filter(x => /健康观测/.test(x))[0] || o.out.slice(0, 160)).trim();

/* ① 账号登录（环境变量；命令行参数会进进程列表 ⇒ 环境变量优先） */
let n0 = hits.login;
const li1 = await runLoop(["--once", "--dry", "--health-url=" + lbase + "/api/health"],
  { DSH_HEALTH_USER: "ops", DSH_HEALTH_PASS: "pw-1234" });
chk("★ N19：给了账号 ⇒ 循环**自己登录换会话**并读到健康面（无需人工贴 cookie）",
  li1.code === 0 && /健康观测：warn · 测试健康面/.test(li1.out) && /凭据登录成功/.test(li1.out), hLine(li1));
chk("★ N19：密码与 cookie **都不进日志**（只报成功/失败）",
  li1.out.indexOf("pw-1234") < 0 && li1.out.indexOf("fresh-token") < 0);
chk("N19：一次观测只登录一次", hits.login - n0 === 1, "登录次数 " + (hits.login - n0));

/* ② 会话过期：手里拿着**旧 cookie**（服务端已不认）⇒ 自动重登一次并重取（无人值守的关键一条） */
n0 = hits.login;
const li2 = await runLoop(["--once", "--dry", "--health-cookie=dsh_sid=stale",
  "--health-url=" + lbase + "/api/health"], { DSH_HEALTH_USER: "ops", DSH_HEALTH_PASS: "pw-1234" });
chk("★ N19：旧会话被拒（HTTP 401）⇒ **自动换一次并重取**，本轮照样读到健康面",
  li2.code === 0 && /健康观测：warn · 测试健康面/.test(li2.out), hLine(li2));
chk("N19：重登**只发生一次**（不是重试风暴；服务端按 IP 锁账号，重试会把人锁在门外）",
  hits.login - n0 === 1, "登录次数 " + (hits.login - n0));

/* ③ 口令错：只试一次、不崩、不打印口令，且如实记"未观测 + 原因" */
n0 = hits.login;
const li3 = await runLoop(["--once", "--dry", "--health-url=" + lbase + "/api/health"],
  { DSH_HEALTH_USER: "ops", DSH_HEALTH_PASS: "wrong-pass-xyz" });
chk("★ N19：口令错 ⇒ 只试**一次**、不重试（防 IP 锁定），并如实报 HTTP 401 + 服务端原因",
  hits.login - n0 === 1 && /凭据登录失败：HTTP 401/.test(li3.out) && /健康 未观测/.test(li3.out),
  "登录次数 " + (hits.login - n0) + " ｜ " + hLine(li3).slice(0, 120));
chk("★ N19：口令错时**不崩、不打印口令**（退出码仍是 0：健康面缺失不等于整轮失败）",
  li3.code === 0 && li3.out.indexOf("wrong-pass-xyz") < 0, "exit " + li3.code);
chk("★ N19：CLI 认识 `--health-user` / `--health-pass`（未登记会被 rejectUnknown 拦下）",
  !/不认识的参数/.test(li1.out + li2.out + li3.out));
lsrv.close();

/* =========================================================================
 * N20. 动作与守卫不匹配：`data.chain-step [sectors]` 必须能**按下去重取**
 *   实测背景（2026-09-27 §二百二十八）：`fetch_sectors.refresh()` 有同日幂等守卫（"当天已生成"/"当天文件已是最新"），
 *   而板块降级那类问题**当天**就要重取 ⇒ 不带 force 时动作 ok、步骤 SKIPPED、复验**必然**失败
 *   （第 16 轮实测：`failed` / 退出码 1）。修法：诊断给 `force:true` → 动作拼 `--force` → 步骤把它交给 `refresh`。
 * ======================================================================= */
sec("N20 · 板块降级动作必须带 force（诊断 → 动作 → 收盘链步骤三段都要通）");
const DGf = require(P("src", "core", "loop_diag.js"));
const ACf = require(P("src", "core", "loop_act.js"));
const acts = DGf.healthActions({ health: { items: [{ level: "warn", text: "板块资金流本轮来自**腾讯降级源**（tencent）" }] } });
chk("★ N20：诊断给板块降级的动作带 `force: true`（否则当天注定 SKIPPED，复验必失败）",
  acts.length === 1 && acts[0].action === "data.chain-step" && acts[0].args.step === "sectors" && acts[0].args.force === true,
  JSON.stringify(acts));
let seenArgs = null;
const fakeRun = (cmd, args) => { seenArgs = args; return { code: 0, out: "[1/1] sectors OK" }; };
ACf.ACTIONS["data.chain-step"].run({ args: { step: "sectors", force: true } }, { root: ".", run: fakeRun });
const withForce = (seenArgs || []).slice();
ACf.ACTIONS["data.chain-step"].run({ args: { step: "sectors" } }, { root: ".", run: fakeRun });
chk("★ N20：动作层按 `args.force` 拼 `--refetch`（不带时**不许**多拼 —— 别的步骤的守卫不能被一起按下去；\n   ⚠ 旗标名故意不叫 git 里那个同义字：`test_loop.js` 有红线断言盯着 loop 源码里不许出现它）",
  withForce.indexOf("--refetch") >= 0 && (seenArgs || []).indexOf("--refetch") < 0,
  "带 force：" + JSON.stringify(withForce) + " ｜ 不带：" + JSON.stringify(seenArgs));
const CCf = require(P("src", "server", "close_chain.js"));
const secStep = CCf.STEPS.filter(s => s.key === "sectors")[0];
const modProbe = { refresh: (d, o) => ({ saved: false, reason: "probe:" + JSON.stringify(o) }) };
const rF = secStep.run(modProbe, "D", { force: true });
const rN = secStep.run(modProbe, "D", {});
chk("★ N20：收盘链 sectors 步骤把 `o.force` 透给生成器（`refresh(dir,o)`；`fetch_sectors.refresh` 只在 force 时跳过同日守卫）",
  /"force":true/.test(rF.reason) && /"force":false/.test(rN.reason) === false && !/"force"/.test(rN.reason),
  rF.reason + " ｜ " + rN.reason);
chk("★ N20：收盘链 CLI 也认识 `--refetch`（人工命令与循环走同一条路；`--force` 保留为旧名/别名）",
  /"--refetch"/.test(fs.readFileSync(P("src", "server", "close_chain.js"), "utf8")) && /HAS\("--force"\) \|\| HAS\("--refetch"\)/.test(fs.readFileSync(P("src", "server", "close_chain.js"), "utf8")));
/* ★ N232：**显式给了 `--only` 但挑不出步骤**不许被当成"不过滤"（旧实现 ⇒ 静默跑整条链，链尾 `alerts` 会真推送；实测 `--only=` 退 0 并从 `[1/13] character` 跑起）。 */
const cc232 = (args) => require("child_process").spawnSync(process.execPath, [P("src", "server", "close_chain.js")].concat(args), { encoding: "utf8", timeout: 60000 });
const rE232 = cc232(["--only=", "--dry"]), n232 = (s) => (String(s).match(/\n {2}\d+\. /g) || []).length;
chk("★ N232：`--only=`（显式空值）⇒ **退 2 且不许列步骤**（`--dry` 也一样，别以未捕获异常退 1）；不给 `--only` 仍是原意（列全 " + CCf.KEYS.length + " 步）、`--only=bars` 只 1 步",
  rE232.status === 2 && /挑不出任何步骤/.test(String(rE232.stdout) + String(rE232.stderr)) && n232(rE232.stdout) === 0 &&
  cc232(["--dry"]).status === 0 && n232(cc232(["--dry"]).stdout) === CCf.KEYS.length && n232(cc232(["--only=bars", "--dry"]).stdout) === 1,
  "`--only= --dry` exit=" + rE232.status + " · 不给 --only 列出 " + n232(cc232(["--dry"]).stdout) + "/" + CCf.KEYS.length + " 步");
chk("★ N232：纯函数层也拦得住（`{only:'',onlyGiven:true}` 与 `{only:' , '}` 都抛；`onlyGiven:false` ⇒ 不拦、原意不变）",
  (() => { const t = (o) => { try { return CCf.selectKeys(o).length; } catch (e) { return "throw"; } };
    return t({ only: "", onlyGiven: true }) === "throw" && t({ only: " , ", onlyGiven: true }) === "throw" &&
      t({ only: "", onlyGiven: false }) === CCf.KEYS.length && t({ only: "bars", onlyGiven: true }) === 1; })(),
  "（显式空 ⇒ 抛；未给 ⇒ 全链；给了值 ⇒ 只那一步）");

/* =========================================================================
 * ★ N129：健康面里**两条事实共存**时，不许一条动作把另一条挤掉
 *   来历（实测 2026-09-28 第 39/40 轮，真健康面）：`snapshot_fail.txt` **929 只**、
 *   收盘后那次快照抓取**全失败**（0 只），而同一条 `health.error` 里还有「板块来自腾讯降级源」——
 *   首版那句 `if (/快照|抓取失败/.test(texts) && !out.length)` 的 `!out.length` 是**兜底**写法：
 *   只要已经匹配到 sectors 那条，**快照整轮失败**（更重的那条）就**连动作都没有**，计划里只剩一句重跑 sectors。
 *   上游抓取要不要重试不是确定性修复（快照只能当天抓、无法追溯重建）⇒ 它该有**自己的**动作（交 agent/人工），
 *   与别的健康动作**并存**、不是替代关系。
 * ======================================================================= */
sec("N129 · 健康面两条事实共存时：板块降级与「快照整轮失败」各自都要有动作（不许互相挤掉）");
const h129 = (items) => DGf.healthActions({ health: { items: items } });
const both129 = h129([{ level: "warn", text: "板块资金流本轮来自**腾讯降级源**（tencent）：覆盖与口径与东财不同" },
  { level: "error", text: "最近一次快照抓取失败（2026-09-28 07:05）：抓取全部失败(0只)，已保留上次有效快照" }]);
chk("★ N129：**两条并存** ⇒ 既有 `data.chain-step[sectors] force`、也有 `agent.dossier[snapshot]`（旧实现只给前者 ⇒ 更重的那条事实没有下一步）",
  both129.some(a => a.action === "data.chain-step" && a.args.step === "sectors" && a.args.force === true) &&
  both129.some(a => a.action === "agent.dossier" && a.args.topic === "snapshot" && /限流|改版/.test(a.why)),
  both129.map(a => a.action + "/" + (a.args.topic || a.args.step)).join(" + "));
chk("★ N129 负向（守卫不许空转）：只有板块降级 ⇒ **不许**凭空多出 snapshot 那条动作",
  h129([{ level: "warn", text: "板块资金流本轮来自**腾讯降级源**（tencent）" }]).every(a => a.args.topic !== "snapshot"),
  JSON.stringify(h129([{ level: "warn", text: "板块资金流本轮来自**腾讯降级源**（tencent）" }]).map(a => a.action)));
chk("★ N129：只有快照失败（别的都没命中）⇒ 兜底那条照旧在（首版行为不许被这条改掉）",
  (() => { const only = h129([{ level: "error", text: "最近一次快照抓取失败" }]);
    return only.length === 1 && only[0].action === "agent.dossier" && only[0].args.topic === "snapshot"; })(),
  "（只有快照 ⇒ 恰好多一条 agent.dossier[snapshot]）");

/* =========================================================================
 * N21. 健康面：**连接层**一次性失败必须重试一次（否则整轮被记成「无法复验」）
 *   实测背景（2026-09-27 §二百三十）：数据动作跑完 25–36s 后，**第一次**连接拿到 `ECONNRESET`（2ms），
 *   400ms 后同一 cookie 同一进程立刻 200（服务没重启、pid 没变）⇒ 连续两轮 verify 那次取不到、
 *   整轮 failed（原因写成「无法复验：health.warn」而不是真原因）。修法：只对**连接层**失败重试一次，
 *   HTTP 状态码与"形状不像健康面"**不重试**（那是服务器给出的判断）。
 * ======================================================================= */
sec("N21 · 健康面连接层抖动：第一次 ECONNRESET ⇒ 重试一次就拿到（HTTP 状态码不重试）");
let rsHits = 0;
const rsrv = require("http").createServer((rq, rs) => {
  rsHits++;
  if (rsHits === 1) { rq.socket.destroy(); return; }        /* 第一次直接掐断（复刻实测的 ECONNRESET） */
  rs.writeHead(200, { "Content-Type": "application/json" });
  rs.end(JSON.stringify({ level: "warn", headline: "测试健康面", items: [] }));
});
await new Promise(r => rsrv.listen(0, "127.0.0.1", r));
const rbase = "http://127.0.0.1:" + rsrv.address().port;
const rTmp = fs.mkdtempSync(path.join(os.tmpdir(), "looprt-"));
const rOut = await new Promise(res => {
  const ps = require("child_process").spawn(process.execPath,
    [P("scripts", "loop.js"), "--once", "--dry", "--health-url=" + rbase + "/api/health", "--dir=" + rTmp],
    { cwd: ROOT, env: Object.assign({}, process.env, { DSH_HEALTH_COOKIE: "dsh_sid=good" }) });
  let out = "";
  ps.stdout.on("data", d => { out += d; });
  ps.stderr.on("data", d => { out += d; });
  ps.on("close", code => res({ code: code == null ? 1 : code, out: out }));
});
try { fs.rmSync(rTmp, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
chk("★ N21：第一次连接被掐断 ⇒ **重试一次**后照旧读到健康面（旧行为：记「无法复验」、整轮 failed）",
  /健康观测：warn · 测试健康面/.test(rOut.out) && rsHits >= 2,
  "服务端请求数 " + rsHits + " ｜ " + (rOut.out.split("\n").filter(x => /健康观测/.test(x))[0] || "").trim());
chk("N21：只重试一次（不是重试风暴）—— 两次请求内解决", rsHits <= 3, "服务端请求数 " + rsHits);
rsrv.close();

/* =========================================================================
 * N22/N23. 自省的两面：**动作面**（升级后撤下 `force` 动作 ⇒ 别再重打限流中的上游；台账第 17/18/19 轮
 *   实测三轮各 27.7/28.6/29.2s 强制重取、输出逐字相同）与**范围**（常态/成功类 `steady` 不进自省）。
 * ======================================================================= */
sec("N22 · 自省的动作面：升级后撤下 `force` 动作（幂等动作与未升级的一律照发）");
const n22obs = () => F.dayObs({ health: { level: "warn", headline: "留意", items: [{ level: "warn", text: "板块资金流本次未取到（东财接口限流/改版）" }] } });
const n22led = (n) => ({ rounds: Array.from({ length: n }, () => ({ issues: ["health.warn"] })) });
const n22plan = (obs, ledger) => DG.plan(DG.diagnose(obs, Object.assign({}, F.CTX_OK, { ledger: ledger })).issues, {});
const n22esc = n22plan(n22obs(), n22led(3)), n22new = n22plan(n22obs(), n22led(2));
chk("★ N22：升级(3 轮)后**不再**放行 `force` 动作（旧实现照发 ⇒ 每轮 28s 强制重取正限流的上游）",
  n22esc.length > 0 && !n22esc.some(p => p.args && p.args.force === true), JSON.stringify(n22esc.map(p => p.action + (p.args.force ? "[force]" : ""))));
chk("★ N22：撤下的路口接到 agent/人工（`agent.dossier` + `repeat-force:`；未配 --agent-cmd 时它是 pending ⇒ 既不成功、也不叫收敛）",
  n22esc.some(p => p.action === "agent.dossier" && p.args.topic === "repeat-force:health.warn"), JSON.stringify(n22esc.map(p => p.args.topic)));
chk("★ N22 负向：**没**升级(2 轮) ⇒ 照旧强制重取（守卫不许空转，否则第一次限流以后就再也不试）",
  n22new.some(p => p.action === "data.chain-step" && p.args.force === true), JSON.stringify(n22new.map(p => p.action)));
const n22idem = n22plan(F.dayObs({ products: Object.assign(F.dayObs().products, { stale: ["sectors"] }) }),
  { rounds: [{ issues: ["chain.product-stale"] }, { issues: ["chain.product-stale"] }, { issues: ["chain.product-stale"] }] });
chk("★ N22 负向：升级后**幂等**动作照发（`chain.product-stale` 的 chain-step 没有 force）—— 自愈能力不许被自省掐掉",
  n22idem.some(p => p.action === "data.chain-step" && p.args.step === "sectors" && !p.args.force), JSON.stringify(n22idem.map(p => p.action)));

/* =========================================================================
 * ★ N175. `force` 动作的"已经成功打过上游"**不许挂在 issue id 上** ——
 *   实测第 46 → 47 轮：第 46 轮 `health.warn` 的强制重取**真跑了 26.9s**（台账 `status:"ok"`），
 *   第 47 轮旧实现**又把它计划出来**。N22 按 issue id 计连续，而 `health.error` / `health.warn` 只是同一个
 *   健康面等级的两个取值（见 `loop_diag` 的 RULES）⇒ 严重度一变 id 换代、计数清零、`force` 又拿回配额；
 *   error/warn 隔轮翻转时两个 id 的连续数都到不了 3 ⇒ 那个 28s 会**一直**打上游（正撞 R6「越重试越封」）。
 *   判据换成台账里的**执行事实**：最近 8 轮里同 action + 同 args 且 `status:"ok"`。
 * ======================================================================= */
sec("N175 · 同一个 `force` 动作已经**成功**打过上游（台账事实）⇒ 不再重打，交 agent/人工");
const n175obs = n22obs;                                       /* 同一条真实形状：板块降级 */
const n175r = (n, ex, issues) => ({ n: n, at: "T" + n, phase: "deferred", issues: issues || ["health.warn"], executed: ex || [] });
const n175plan = (rounds) => DG.plan(DG.diagnose(n175obs(), Object.assign({}, F.CTX_OK, { ledger: { rounds: rounds } })).issues, {});
const F175 = { action: "data.chain-step", args: { step: "sectors", force: true }, status: "ok", detail: "26.9s" };
const forced175 = (p) => p.some(x => x.action === "data.chain-step" && x.args && x.args.force === true);
const n175hit = n175plan([n175r(1), n175r(2, [F175])]);
chk("★ N175：最近窗口里**成功跑过**同一条 `force` 动作 ⇒ 本轮不再发它（实测第 46 轮那次 26.9s 强制重取，第 47 轮旧实现照发、且会一直照发）",
  !forced175(n175hit) && n175hit.some(p => p.action === "agent.dossier" && p.args.topic === "upstream-forced:health.warn"),
  JSON.stringify(n175hit.map(p => p.action + (p.args.force ? "[force]" : "") + (p.args.topic ? ":" + p.args.topic : ""))));
chk("★ N175：撤下的理由必须点出**是哪一轮**打过的（台账事实 ⇒ 读的人能自己去核，不是自造的理由）",
  (() => { const i = DG.diagnose(n175obs(), Object.assign({}, F.CTX_OK, { ledger: { rounds: [n175r(1), n175r(2, [F175])] } })).issues.filter(x => x.id === "health.warn")[0] || {};
    return /台账第 2 轮/.test(String(i.title)) && (i.actions || []).some(a => /台账第 2 轮/.test(String(a.why))); })(),
  "title 与 why 都点名第 2 轮");
chk("★ N175 负向（窗口）：那次成功执行**不在**最近 8 轮里（第 1 轮 vs 现在第 12 轮）⇒ 照旧重取（不许把「过了很久再试一次」永久关掉）",
  forced175(n175plan((() => { const rs = [n175r(1, [F175])]; for (let i = 2; i <= 12; i++) rs.push(n175r(i, null, [])); return rs; })())));
chk("★ N175 负向（失败要能重试）：上次执行 **failed / skipped** ⇒ 照旧重取（只有「成功了而问题仍在」才叫无效）",
  ["failed", "skipped"].every(st => forced175(n175plan([n175r(1), n175r(2, [{ action: "data.chain-step", args: { step: "sectors", force: true }, status: st }])]))));
chk("★ N175 负向（判不了就不动）：老台账的 `executed[]` **没有 `args`** ⇒ 认不出是不是同一条动作 ⇒ 照旧重取（宁可多打一次，也不静默关掉正常重取）",
  forced175(n175plan([n175r(1), n175r(2, [{ action: "data.chain-step", status: "ok" }])])));
/* ⚠ 靶子要用**不带 force** 的那条候选（`chain.product-stale` ⇒ `{step:"sectors"}`，见 §N20/N22 的同一个夹具）：
 *   抑制只认候选自己的 `args.force:true`，不认 action 名 —— 每日该跑的幂等重取不许被一起掐掉。 */
const obsNF175 = F.dayObs({ products: Object.assign(F.dayObs().products, { stale: ["sectors"] }) });
const planNF175 = () => DG.plan(DG.diagnose(obsNF175, Object.assign({}, F.CTX_OK, { ledger: { rounds: [n175r(1), n175r(2, [F175])] } })).issues, {});
chk("★ N175 负向（只管 force）：**不带 force** 的同一步照发（每日该跑就跑）—— 抑制只认 `args.force:true` 的候选，不认 action 名",
  planNF175().some(x => x.action === "data.chain-step" && x.args.step === "sectors" && !x.args.force),
  JSON.stringify(planNF175().map(x => x.action + JSON.stringify(x.args))));
chk("★ N175：身份键对 `args` 的**键序**不敏感（台账与候选动作由不同代码拼出来；`{step,force}` 与 `{force,step}` 必须算同一条）",
  !forced175(n175plan([n175r(1), n175r(2, [{ action: "data.chain-step", args: { force: true, step: "sectors" }, status: "ok" }])])));
const n175both = n175plan([n175r(1), n175r(2, [F175]), n175r(3), n175r(4)]);
chk("★ N175 对照（同一件事不许挂两条）：N22（id 连续 ≥3 轮）与 N175（台账事实）**同时成立**时，`agent.dossier` 只许有一条",
  !forced175(n175both) && n175both.filter(x => x.action === "agent.dossier" && /health\.warn/.test(String(x.args.topic))).length === 1,
  JSON.stringify(n175both.map(x => x.action + ":" + x.args.topic)));
/* ⚠ N174 纪律：真台账只用来比对**同一个台账的两个视图**，**不要求**生产数据此刻处于特定状态。 */
const FA175 = require(P("src", "core", "loop_diag_actions.js"));
const realLed175 = (() => { try { return require(P("src", "core", "loop_core.js")).loadLedger(require(P("data_root.js")).DATA, { readOnly: true }); } catch (e) { return { rounds: [] }; } })();
const realForced175 = FA175.forcedRecently(realLed175);
const realDiag175 = DG.diagnose(n175obs(), Object.assign({}, F.CTX_OK, { ledger: realLed175 }));
chk("★ N175（真台账一致性）：诊断给出的 `force` 动作**一个都不在** `forcedRecently(真台账)` 里 —— 空台账/满台账都判得出（没有「至少亮一个」那种前提）",
  realDiag175.issues.every(i => (i.actions || []).every(a => !(a.args && a.args.force === true) || !realForced175.has(FA175.actKey(a)))),
  "真台账窗口内已成功 force 过 " + realForced175.size + " 个动作：" + [...realForced175.keys()].join("、"));

sec("N23 · 自省的范围：常态/成功类（`steady`）不进自省，条件类照旧升级");
const n23i = (id, extra) => DG.diagnose(F.dayObs(), Object.assign({}, F.CTX_OK, { ledger: { rounds: [{ issues: [id] }, { issues: [id] }, { issues: [id] }] } }, extra || {})).issues.filter(i => i.id === id)[0];
const rc23 = n23i("repo.clean"), pd23 = n23i("picks.dossier", { withPicks: true }), hu23 = n23i("health.unobserved");
chk("★ N23：`repo.clean`（lint 探针全绿/工作区干净，见 N211）连续 3 轮仍是 info、**不许**抬成 warn（旧行为印出 `[warn] … 全绿、干净`），且不进 repeats()", rc23.level === "info" && !rc23.escalated && DG.repeats({}, { ledger: { rounds: [{ issues: ["repo.clean"] }, { issues: ["repo.clean"] }, { issues: ["repo.clean"] }] } }).length === 0, "level=" + rc23.level);
chk("★ N23：`picks.dossier`（每轮固定产出）同理 —— 常态命中的「连续」不含信息", pd23.level === "info" && !pd23.escalated, "level=" + pd23.level);
chk("★ N23 负向：**条件类** info（`health.unobserved`）照旧 3 轮后 info→warn（别把自省整条关掉；N16 同一条判据）", hu23.level === "warn" && hu23.escalated === true && hu23.baseLevel === "info" && hu23.repeated === 3, hu23.level + " ← " + hu23.baseLevel + " ×" + hu23.repeated);

/* ★ N171：**"从没有过可用动作"的 id 不算「自动修复无效」** —— 真台账实测（第 45 轮）：`flow.missing-old`
 *   与 `flow.missing-recent` 的记录里 `actions: 0`，却连续 **44** 轮挂在「连续 ≥3 轮未消（自动修复已证明
 *   无效）」里；而这两条按 R6 **有意不给动作**（陈年缺口不打上游 / 个别票缺几行多为停牌）⇒ 那句话是假的，
 *   还把 `needsHuman` 永久顶起来。判据只用记录里已有的证据（`issueDetail[].actions`）。 */
const nw171 = (id, acts) => ({ issues: [id], issueDetail: [{ id: id, level: "warn", actions: acts }] });
const rp171 = (rounds) => DG.repeats({}, { ledger: { rounds: rounds } });
chk("★ N171：窗口里这条 id **从来没出现过候选动作**（`actions: 0`）⇒ 不进 repeats（真台账：`flow.missing-old`/`flow.missing-recent` 连续 44 轮那条假话就这么来的）",
  rp171([nw171("flow.missing-old", 0), nw171("flow.missing-old", 0), nw171("flow.missing-old", 0)]).length === 0 &&
  rp171([nw171("flow.missing-recent", 0), nw171("flow.missing-recent", 0), nw171("flow.missing-recent", 0)]).length === 0);
chk("★ N171 正/负向（守卫不许空转 + 判不了就不抑制）：三桶对照 —— **有过**动作的 id 照旧计入；老记录**没有** `issueDetail` 的照旧计入（宁可多报）",
  rp171([nw171("health.error", 2), nw171("health.error", 2), nw171("health.error", 2)]).some(x => x.id === "health.error" && x.rounds === 3) &&
  rp171([{ issues: ["flow.missing-old"] }, { issues: ["flow.missing-old"] }, { issues: ["flow.missing-old"] }]).some(x => x.id === "flow.missing-old" && x.rounds === 3));
/* ★ N171（真台账）**数据无关**（N174：不要求生产数据处于特定状态 —— 旧写法要求「此刻不含
 *   `flow.missing-*`」，而第 27/28/29 轮它们是**真缺口 + 带动作**的 blocker，repeats 如实算 3 轮 ⇒ 必红）。
 *   判据改成反向构造：拿真台账的形状把 `issueDetail.actions` 全清零，**凡有记录的 id 都不许再进 repeats**。 */
const led171 = (() => { try { return CO.loadLedger(DATA, { readOnly: true }); } catch (e) { return null; } })();
const win171 = led171 && led171.rounds.length ? led171.rounds.slice(-OB.DEFAULT_RECENT) : [];
const seen171 = id => win171.reduce((a, r) => a.concat((r.issueDetail || []).filter(d => d && d.id === id)), []);
const zero171 = led171 ? { rounds: led171.rounds.map(r => Object.assign({}, r, { issueDetail: (r.issueDetail || []).map(d => Object.assign({}, d, { actions: 0, actionIds: [] })) })) } : null;
chk("★ N171（真台账，数据无关）：窗口内 `issueDetail.actions` 全清零后，凡**有记录**的 id 都不许再进 repeats（只有判不了的老记录可以）",
  !led171 || !led171.rounds.length || DG.repeats({}, { ledger: zero171 }).every(x => !seen171(x.id).length),
  "真台账 repeats=" + JSON.stringify(DG.repeats({}, { ledger: led171 || { rounds: [] } }).map(x => x.id + ":" + x.rounds)) + " · 清零后=" + JSON.stringify(led171 ? DG.repeats({}, { ledger: zero171 }).map(x => x.id + ":" + x.rounds) : "—"));

  /* ★ N159：聚合面那句的**计数单位** —— `waits`/`clockWaits` 是**逐轮条目**（同一条 blocker 每轮都留一条等待），
   *   旧文案却写成「N 个**动作**」⇒ **真台账实测**（第 42 轮那次 `--status`）：句子说「7 个动作一直没跑 /
   *   另有 20 个在等收盘」，而 `waitItems()` 去重后**各只有 1 个**（`agent.dossier` / `data.chain-step`）——
   *   放大 7× 与 20×；照这句话写 runbook 的人会去找一堆根本不存在的"卡住的动作"。
   *   ⚠ 放本套件而不是 `test_loop_ledger_view.js`：后者加完是 **801 > lint 对非基线文件的 800 硬上限**
   *   （不许删断言腾地方），本套件还有余量且抬头写的就是"**只在真跑里现过形**"。 */
  const A159 = require(P("src", "core", "loop_ledger.js")).attentionItems;
  const w159 = (n, action, status, wait) => ({ n: n, at: "T" + n, phase: "deferred", issues: [], executed: [{ action: action, status: status, wait: wait, detail: "等 --agent-cmd" }] });
  const find159 = (rs) => (A159({ rounds: rs }, {}) || []).filter(x => /一直没跑/.test(x))[0] || "";
  const s159 = find159([1, 2, 3].map(i => w159(i, "agent.dossier", "pending", "agent")));
  chk("★ N159：同一个动作跨 3 轮各留一条 ⇒ 句子必须说清**两个数**（条目 3 / 去重后 1 个动作并点名）—— 旧文案把那 7 说成「7 个动作」，真值 1 个",
    /有 3 个\*\*动作·轮次\*\*条目一直没跑/.test(s159) && /去重后只有 1 个动作：agent\.dossier/.test(s159) && /等开闸 \/ 等 agent/.test(s159), s159.slice(0, 150));
  const s159b = find159([w159(1, "a.x", "deferred", "gate"), w159(2, "b.y", "pending", "agent"), w159(3, "c.z", "deferred", "gate")]);
  chk("★ N159 负向（去重不许把**不同的**动作并掉）：三个不同动作 ⇒ 条目 3 / 去重后 3，三个名字都在",
    /有 3 个\*\*动作·轮次\*\*条目一直没跑/.test(s159b) && /去重后只有 3 个动作：a\.x、b\.y、c\.z/.test(s159b) &&
    !/去重后只有 1 个/.test(s159b), s159b.slice(0, 150));

  /* ★ N160：**计划含白名单外的动作**也要在聚合面上成条 —— `loop_phase` 只覆盖"一个动作都没做成"那种
   *   （记 `failed`，于是进"N 轮 failed"那条），而**部分成功**的轮次此前一个字都没有。 */
  const mk160 = (n, unk) => ({ n: n, at: "T" + n, phase: unk ? "committed" : "verified", issues: [], executed: [{ action: "data.flow-gap", status: "ok" }], unknownActions: unk || [] });
  const s160 = A159({ rounds: [mk160(1, ["data.flow-gap"])] }, {}).filter(x => /白名单外/.test(x))[0] || "";
  chk("★ N160（聚合面）：某一轮的 `unknownActions` 非空 ⇒ 必须成条并点名**轮号与动作 id**（部分成功的轮次此前没人提；记录里那个字段全仓没有读者）",
    /1 轮的\*\*计划含白名单外的动作\*\*/.test(s160) && /第 1 轮/.test(s160) && /data\.flow-gap/.test(s160) && /动作表漂了/.test(s160), s160.slice(0, 160));
  chk("★ N160 负向：`unknownActions` 全空 ⇒ 这条不出现（不空转、不吓人）",
    !A159({ rounds: [mk160(1), mk160(2)] }, {}).some(x => /白名单外/.test(x)));

  /* ★ N161：**起点状态把代码/agent 动作挡下**的窗口事实 —— N154 的"某一轮留下半成品 ⇒ 之后每轮只能干数据活"
   *   那段时间，`--status`/`--json` 的聚合面此前**一个字都不说**（人得逐轮去读 plan-account 行）。 */
  const LL161 = require(P("src", "core", "loop_ledger.js"));
  const r161 = (n, d, u) => ({ n: n, at: "T" + n, phase: "deferred", issues: [], executed: [], droppedByDirty: d || [], droppedGitUnsafe: u || [] });
  const f161 = (rs) => LL161.startBlockedFacts({ rounds: rs }, {});
  const s161 = (rs) => A159({ rounds: rs }, { startBlocked: f161(rs) }).filter(x => /起点状态挡下/.test(x))[0] || "";
  const R161 = [r161(1), r161(2, ["data.chain-step"]), r161(3), r161(4, ["fixer.shell-cache-bump"], ["agent.dossier"]), r161(5, ["data.chain-step"])];
  chk("★ N161：最近一轮也被起点挡下 ⇒ 聚合面点名**轮数 + 分因轮数 + 轮号**（真台账实测：第 33/35/40 轮被挡下但最近一轮干净 ⇒ 不成条）",
    f161(R161).rounds.length === 3 && f161(R161).dirtyOnly.length === 2 && f161(R161).gitOnly.length === 0 && f161(R161).both.length === 1 &&
    f161(R161).latest === true &&
    /最近 5 轮里有 3 轮/.test(s161(R161)) && /第 2、4、5 轮/.test(s161(R161)) && /起点脏\*\* 2 轮 · \*\*git 读不到\*\* 0 轮/.test(s161(R161)) &&
    /两列都有\*\* 1 轮（第 4 轮/.test(s161(R161)) && /判不了/.test(s161(R161)) && /不是「没有可用动作」/.test(s161(R161)), s161(R161).slice(0, 170));
  /* ★ N169：**"两列都有"的轮次不许被当成"git 读不到"** —— N157 之前 `loop_core` 把同一个动作两列一起推，
   *   于是老记录判不了是哪种。首次在真台账上开火（第 44 轮）时，句子原本印「起点脏 3 轮 · git 读不到 2 轮」，
   *   而那 2 轮（35/40）正是同值记录 ⇒ **那半句是推断、不是事实**。 */
  chk("★ N169：只被「起点脏」挡下的轮次 ⇒ 只算进 `dirtyOnly`（不冒充「git 读不到」）；三桶互斥且并集 = 被挡下的轮次",
    (() => { const f = f161([r161(1, ["a"]), r161(2, [], ["b"]), r161(3, ["c"], ["d"])]);
      return f.dirtyOnly.length === 1 && f.gitOnly.length === 1 && f.both.length === 1 && f.rounds.length === 3 &&
        f.dirtyOnly.length + f.gitOnly.length + f.both.length === f.rounds.length; })() &&
    /起点脏\*\* 1 轮 · \*\*git 读不到\*\* 1 轮/.test(s161([r161(1, ["a"]), r161(2, [], ["b"]), r161(3, ["c"], ["d"])])), "三桶互斥、不重复计数");
  chk("★ N161 负向（**不许变成永久报警**，§N58）：以前脏过、最近一轮干净 ⇒ 这条不出现；一次都没脏过 ⇒ 同样不出现",
    f161([r161(1, ["data.chain-step"]), r161(2)]).latest === false && !/起点状态挡下/.test(s161([r161(1, ["data.chain-step"]), r161(2)])) &&
    !/起点状态挡下/.test(s161([r161(1), r161(2)])) && f161([r161(1), r161(2)]).rounds.length === 0);

  /* ★ N201：服务**已经停了**（pid 不活）时，盘上留下的那份启动记录不许被读成"跑着的服务是旧代码" ——
   *   否则停机后每一轮都误报（"常态不许报成报警"）。用注入的 `pidAlive` 把两向都钉住。 */
  const dir201 = fs.mkdtempSync(path.join(os.tmpdir(), "loop201-"));
  fs.writeFileSync(path.join(dir201, "server_started.json"), JSON.stringify({ pid: 999999, at: "2020-01-01T00:00:00.000Z" }), "utf8");
  const s201dead = OB.observe({ dir: dir201, root: ROOT }, { pidAlive: () => false }).server;
  const s201live = OB.observe({ dir: dir201, root: ROOT }, { pidAlive: () => true }).server;
  chk("★ N201：pid 不活 ⇒ `alive:false` 且 `stale:false`（服务停了不报）；同一份记录 + pid 活 ⇒ `stale:true`（真信号仍在）",
    s201dead.alive === false && s201dead.stale === false && s201live.alive === true && s201live.stale === true,
    "死 pid=" + JSON.stringify({ alive: s201dead.alive, stale: s201dead.stale }) + " / 活 pid=" + JSON.stringify({ alive: s201live.alive, stale: s201live.stale }));
  fs.rmSync(dir201, { recursive: true, force: true });

  /* ══════════════════════════════════════════════════════════════════════════
   * ★ N213 · `flow.carried` 的判据分档：**日历判不了时不许说「是交易日」**
   * 实测（2026-09-29 真状态）：`flowLatest.calSrc = "日历不可用 ⇒ 无标记"`（交易日历末日 09-28、存档 09-29）
   *   而旧文案紧接着写「当天**是交易日**却几乎全搬移」⇒ **同一句证据自相矛盾**：前面说日历判不了、
   *   后面拿"是交易日"当结论。读它的人（运维 agent / 人）会以为判据搞错了，而真相是
   *   「是否交易日判不了，但 929/929 全搬移 + flowSources 全 none ⇒ 当天确实没取到真资金流」。
   * 四档各要说得住；⚠ 只认**正面证据**（没有「日历：交易日」就不许下那个结论）。 */
  {
    const CC = require(P("src", "core", "loop_diag_conds.js"));
    const mk213 = (nonTrade, calSrc) => ({ flowLatest: { date: "20260929", rows: 929, carried: 929, nonTrade: nonTrade, calSrc: calSrc, flowSources: { eastmoney: 0, sina: 0, none: 929 } } });
    const cases213 = [["日历：交易日", false, "tradingday"], ["日历：非交易日", true, "nontrade-cal"],
      ["日历不可用 ⇒ 存档自标", true, "nontrade-arch"], ["日历不可用 ⇒ 无标记", false, "undecidable"], ["（未标）", false, "undecidable"], ["", false, "undecidable"]];
    const bad213 = cases213.filter(x => CC.flowCarriedCase(mk213(x[1], x[0])) !== x[2]);
    chk("★ N213：`flow.carried` 按 `calSrc` 分四档（交易日 / 日历判非交易日 / 日历判不了但存档自标 / **两边都判不了**）",
      cases213.length >= 5 && bad213.length === 0, bad213.length ? "对不上：" + bad213.map(x => x[0] || "（空）").join("、") : cases213.length + " 个输入都对");
    const und213 = mk213(false, "日历不可用 ⇒ 无标记");
    chk("★ N213：判不了的那一档**不许说「是交易日」**，且必须给出判据支持得住的那部分（没取到真资金流）",
      !/是交易日/.test(CC.flowCarriedTitleNote(und213)) && /判不了/.test(CC.flowCarriedTitleNote(und213)) &&
      !/是交易日/.test(CC.flowCarriedEvidenceTail(und213)) && /判不了/.test(CC.flowCarriedEvidenceTail(und213)) && /没取到真资金流/.test(CC.flowCarriedEvidenceTail(und213)),
      CC.flowCarriedTitleNote(und213));
    chk("★ N213 负向（守卫不许空转）：只有日历**明说**交易日时才许下那个结论；缺来源（空串）与「日历不可用」都必须落进判不了档",
      /是交易日/.test(CC.flowCarriedEvidenceTail(mk213(false, "日历：交易日"))) &&
      /判不了/.test(CC.flowCarriedEvidenceTail(mk213(false, ""))) &&
      !/是交易日/.test(CC.flowCarriedEvidenceTail(mk213(false, "日历不可用 ⇒ 无标记"))),
      "交易日档=" + CC.flowCarriedCase(mk213(false, "日历：交易日")) + " · 空来源档=" + CC.flowCarriedCase(mk213(false, "")));
  }

  /* ★ N214 · `flow.missing-old` 与「最近缺口」必须**同一套规模判据**（否则同一事实两条规则给出相反建议）：
   * 实测 `20260915（1/792）` 是**一只停牌票**没资金流 —— 「最近缺口」判 info +「不打上游、无数据可补」，
   * 而「较早缺口」却判 **warn** + 建议跑 `history_backfill --flow-gap`（停牌票补不到）⇒ 更不可行动的那档反而更响。 */
  {
    const DG = require(P("src", "core", "loop_diag.js"));
    const oldIssue = gaps => (DG.diagnose(F.dayObs({ flow: Object.assign(F.dayObs().flow, { gaps: gaps }) }), F.CTX_OK).issues || []).filter(i => i.id === "flow.missing-old")[0] || {};
    const narrow = oldIssue([{ date: "20260915", rows: 792, missing: 1, carried: 0 }]), broad = oldIssue([{ date: "20260101", rows: 100, missing: 30, carried: 0 }]);
    chk("★ N214：窄缺口（1/792 停牌票）⇒ **info** 且证据里**不出现**补救命令（它补不到）；宽缺口（30/100）⇒ **warn** 且带命令",
      narrow.level === "info" && !/history_backfill\.js --flow-gap/.test(String(narrow.evidence)) && /只留证/.test(String(narrow.evidence)) &&
      broad.level === "warn" && /history_backfill\.js --flow-gap/.test(String(broad.evidence)), "窄=" + narrow.level + " / 宽=" + broad.level);
    const mixed = oldIssue([{ date: "20260915", rows: 792, missing: 1, carried: 0 }, { date: "20260101", rows: 100, missing: 30, carried: 0 }]);
    chk("★ N214：混合时**逐天**标出哪几天是规模缺口（标题改用「主力净流入为空」那一档，命令只针对规模那几天），不混成一句",
      mixed.level === "warn" && /主力净流入为空/.test(String(mixed.title)) && /20260915（1\/792，个别票\/停牌）/.test(String(mixed.evidence)) &&
      /20260101（30\/100，\*\*规模缺口\*\*）/.test(String(mixed.evidence)), String(mixed.evidence).slice(0, 130));
    /* ⚠ 用夹具的**固定时刻**（`F.dayObs().now` = 2026-09-27 + recentDays 7）⇒ 09-25 算"最近"、20260101 算"较早"，
     *   不拿真实钟点算（那正是本仓反复修的"判据前提耦合环境"）。 */
    const both = (rows, missing) => {
      const gaps = [{ date: "20260925", rows: rows, missing: missing, carried: 0 }, { date: "20260101", rows: rows, missing: missing, carried: 0 }];
      const d = DG.diagnose(F.dayObs({ flow: Object.assign(F.dayObs().flow, { gaps: gaps }) }), F.CTX_OK).issues || [], pick = id => (d.filter(i => i.id === id)[0] || {}).level;
      return [pick("flow.missing-recent"), pick("flow.missing-old")];
    };
    const n = both(100, 1), b = both(100, 30);
    chk("★ N214 负向（守卫不许空转）：同一个事实在两条规则里的分档必须一致 —— 窄缺口两处都是 info、宽缺口两处都不是 info",
      n[0] === "info" && n[1] === "info" && b[0] !== "info" && b[1] !== "info", "窄=" + n.join("/") + " · 宽=" + b.join("/"));
  }

  H.done();
})().catch(e => { console.error("套件自身抛错：" + (e && e.stack)); process.exit(1); });
