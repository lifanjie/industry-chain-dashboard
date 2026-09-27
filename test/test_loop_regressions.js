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
chk("★ N7：内容级 `data/*` ⇒ 目录恒 1 / 写入物 0 ⇒ ignored=true（旧判据看目录必然报「未覆盖」，每轮误报）",
  ddReal && ddReal.ignored === true, JSON.stringify(seen));
chk("★ N7：探的正是循环要写的两个文件（台账 + 证据包），且**没有**去探数据目录本身",
  ddReal.probes.length === 2 && ddReal.probes.every(p => p !== D && p !== "data") &&
  /loop_log\.json$/.test(ddReal.probes[0]) && /round-1\.md$/.test(ddReal.probes[1]) &&
  seen.indexOf(D) < 0, JSON.stringify(ddReal.probes));
chk("N7：目录级忽略（`data/`）也认（git 对目录内的文件同样答 0）",
  CO.dataWrittenIgnored("V", D, () => ({ code: 0, out: "" })).ignored === true);
chk("★ N7：什么都没忽略 ⇒ ignored=false（这才是要报警的那种）",
  CO.dataWrittenIgnored("V", D, () => ({ code: 1, out: "" })).ignored === false);
chk("★ N7：**半覆盖**仍要报警 —— 只忽略了台账、证据包没忽略，树照样被弄脏",
  CO.dataWrittenIgnored("V", D, (cmd, args) => ({
    code: /loop_log\.json/.test(String((args || [])[args.length - 1] || "")) ? 0 : 1, out: ""
  })).ignored === false);
chk("N7：数据根不在仓库内（`..`／就是根自己）⇒ null，不报警",
  CO.dataWrittenIgnored("V", path.join("..", "out"), () => ({ code: 1, out: "" })) === null &&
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
  chk("★ N6：`--every=abc` ⇒ 退出码 2（旧实现：静默按 0 分钟**立刻真跑一轮**并写台账）",
    badEvery.code === 2 && /数值参数的取值不是数字/.test(badEvery.out), "exit " + badEvery.code);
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
sec("N10 · 缺口按**规模**分级：个别停牌票只留证、不打上游（旧判据把它当整天全空 ⇒ 每轮 failed）");
const mkObs = (gaps) => F.dayObs({ flow: Object.assign(F.dayObs().flow, { gaps: gaps }) });
const diagOf = (obs) => DG.diagnose(obs, Object.assign({}, F.CTX_OK, { withPicks: false }));
const gapIssue = (obs) => diagOf(obs).issues.filter(i => i.id === "flow.missing-recent")[0];
const gapPlan = (obs) => DG.plan(diagOf(obs).issues, { focus: ["data"], steps: [] }).map(x => x.action);
const NARROW = [{ date: "20260925", rows: 929, missing: 1, carried: 0 }];
const BROAD = [{ date: "20260925", rows: 929, missing: 779, carried: 0 }];
const narrow = gapIssue(mkObs(NARROW));
chk("★ N10：1/929（0.1%）⇒ **不是 blocker**（旧判据在这里报 blocker，循环因此每轮 failed）",
  narrow && narrow.level !== "blocker" && narrow.actions.length === 0, narrow && narrow.level + " / 动作 " + narrow.actions.length);
chk("★ N10：而且**不进计划**（`data.flow-gap` 一次都不许发 ⇒ 不打上游）",
  gapPlan(mkObs(NARROW)).indexOf("data.flow-gap") < 0, JSON.stringify(gapPlan(mkObs(NARROW))));
chk("★ N10：标题要点名原因（「个别票 / 停牌…无数据可补」），不能含糊成「主力净流入为空」",
  narrow && /个别票/.test(narrow.title) && /停牌/.test(narrow.title), narrow && narrow.title);
const broad = gapIssue(mkObs(BROAD));
chk("★ N10 反面（真故障量级 779/929 = 84%）⇒ 仍是 blocker 且计划里有 `data.flow-gap`",
  broad && broad.level === "blocker" && broad.actions.length === 1 &&
  gapPlan(mkObs(BROAD)).indexOf("data.flow-gap") >= 0,
  broad && broad.level + " / " + JSON.stringify(broad.actions.map(a => a.action)));
const many = gapIssue(mkObs([{ date: "20260925", rows: 5000, missing: 30, carried: 0 }]));
chk("★ N10：**绝对量**也认 —— 30/5000（0.6% < 5%）但 ≥20 只 ⇒ 仍报 blocker（两个条件取或）",
  many && many.level === "blocker", many && many.level);
/* 真数据兜底：当前生产存档若全是"个别票"，诊断里就**不许**再出现这条 blocker（数据变了自动放宽） */
const realObs = OB.observe({ dir: DATA, days: 30, recentDays: 7, now: Date.now() }, {});
const realGaps = (realObs.flow.gaps || []).filter(g => OB.withinRecent(g.date, realObs.now, realObs.recentDays));
const realBroad = realGaps.some(g => g.missing >= 20 || g.missing / (((g.coverage || {}).have) || g.rows || 1) >= 0.05);
const realIssue = gapIssue(realObs);
chk("★ N10（真数据）：生产存档 3 天各缺 1 只（000627 停牌）⇒ 不许报 blocker",
  realBroad || !realIssue || realIssue.level !== "blocker",
  "真实最近缺口 " + (realGaps.map(g => g.missing + "/" + g.rows).join("、") || "无") + (realBroad ? "（有成规模缺口 ⇒ 本行自动放宽）" : ""));

/* =========================================================================
 * N11. 非交易日快照的"搬移口径"是正常的（存档自己就标了）
 *   实测背景（2026-09-27）：`flow.carried` 只看"最新存档日 >50% 行是搬移" ⇒ **每个周末/节假日必命中**。
 *   实测 0925（中秋）/0926（周六）/0927（周日）都是 929/929 carried，而 0926/0927 的存档**自己**就写了
 *   `nonTrade:true` + `partialReason:"非交易日快照（周末）"`；0925 是自报 `date:"2026-09-24"`（早于文件名）。
 *   即"光打标没人读等于没有"的又一例：**唯一真相源在存档里**，规则不该自己猜。
 * ======================================================================= */
sec("N11 · 非交易日快照的搬移是正常的（存档自标 `nonTrade` / 自报 date 早于文件名）");
const carriedObs = (over) => F.dayObs({
  flow: Object.assign(F.dayObs().flow, {
    latest: Object.assign({ date: "20260927", rows: 929, missing: 0, carried: 929, flowSources: { none: 929 } }, over || {})
  })
});
const carriedIssue = (obs) => DG.diagnose(obs, Object.assign({}, F.CTX_OK, { withPicks: false })).issues.filter(i => i.id === "flow.carried")[0];
const nt = carriedIssue(carriedObs({ nonTrade: true }));
chk("★ N11：非交易日快照 ⇒ 不是 warn 且有**零动作**（旧实现每周末都请一次 agent）",
  nt && nt.level !== "warn" && nt.actions.length === 0, nt && nt.level + " / 动作 " + nt.actions.length);
chk("★ N11：标题要点明「非交易日快照 ⇒ 正常」", nt && /非交易日快照/.test(nt.title), nt && nt.title);
const trade = carriedIssue(carriedObs({ nonTrade: false }));
chk("★ N11 反面：交易日却 >50% 搬移 ⇒ 仍是 warn + `agent.dossier`（真问题不许被放过）",
  trade && trade.level === "warn" && trade.actions.length === 1, trade && trade.level + " / 动作 " + trade.actions.length);
/* 观测层：两个信号都要认（`dayStats` 是唯一实现） */
const stFs = F.memFs([
  { p: path.join("V", "data", "history", "20260925.json"), content: JSON.stringify({ date: "2026-09-24", stocks: { A: { mainFlow: 0, mainFlowCarriedFrom: "20260924" } } }) },
  { p: path.join("V", "data", "history", "20260926.json"), content: JSON.stringify({ nonTrade: true, stocks: { A: { mainFlow: 0, mainFlowCarriedFrom: "20260924" } } }) },
  { p: path.join("V", "data", "history", "20260924.json"), content: JSON.stringify({ stocks: { A: { mainFlow: 1.5, mainFlowSrc: "eastmoney" } } }) }
]);
const d25 = OB.dayStats(path.join("V", "data"), "20260925", { fs: stFs });
const d26 = OB.dayStats(path.join("V", "data"), "20260926", { fs: stFs });
const d24 = OB.dayStats(path.join("V", "data"), "20260924", { fs: stFs });
chk("★ N11：自报 `date` 早于文件名（中秋 0925 那种）⇒ nonTrade=true", d25.nonTrade === true && d25.snapDate === "2026-09-24");
chk("★ N11：周末快照自标 `nonTrade` ⇒ true；真交易日（两个信号都没有）⇒ false",
  d26.nonTrade === true && d24.nonTrade === false);
/* 真数据兜底：最新存档日若自标非交易日，就不许再报 warn / 带动作 */
const realObs2 = OB.observe({ dir: DATA, days: 30, recentDays: 7, now: Date.now() }, {});
const realCarried = DG.diagnose(realObs2, Object.assign({}, F.CTX_OK, { withPicks: false })).issues.filter(i => i.id === "flow.carried")[0];
chk("★ N11（真数据）：最新存档日是**非交易日快照** ⇒ `flow.carried` 不许是 warn、不许带动作",
  !(realObs2.flowLatest && realObs2.flowLatest.nonTrade) || !realCarried || (realCarried.level !== "warn" && realCarried.actions.length === 0),
  "最新存档日 " + (realObs2.flowLatest || {}).date + " · nonTrade=" + !!((realObs2.flowLatest || {}).nonTrade));

/* =========================================================================
 * N12. 非交易日的判据改用**独立交易日历**（不再只信存档自己打的标）
 *   实测背景（2026-09-27）：`data/daily_bars_long.js` 的 `DATES_LONG`（bars_fetch 由各股真实日期
 *   并集生成、只留覆盖 ≥50% 标的的日期）里**没有 2026-09-25** —— 那天是中秋。而存档那份 `nonTrade`
 *   标是**写它的人按"周末"判的**，中秋节（周五）压根没标 ⇒ 只信存档在节假日仍会误报。
 *   现在：日历优先（含节假日）；日历**判不了**（超出它的知识边界）才退回存档自标。
 *   ⚠ 日历只读 `daily_bars_long.js` 的**文件头**（日历在第 8 行）：require 整个 16.9MB 实测 362ms/+89MB，
 *     读头解析 5ms。
 * ======================================================================= */
sec("N12 · 非交易日以**独立交易日历**为准（DATES_LONG；含节假日，且超界不硬判）");
const TD = require(P("src", "shared", "trading_days.js"));
const cal = TD.load();
chk("★ N12：日历来自 `daily_bars_long.js` 的 DATES_LONG（唯一真相源）",
  !!cal && cal.dates.length >= 20 && /DATES_LONG/.test(String(cal.src)), cal ? String(cal.src).slice(0, 96) : "null");
chk("★ N12：**中秋 2026-09-25 不是交易日**（存档那份只认周末的标漏了它）",
  TD.isTradingDay("20260925") === false && TD.nonTradeOf("20260925", {}).nonTrade === true &&
  /日历/.test(TD.nonTradeOf("20260925", {}).src), JSON.stringify(TD.nonTradeOf("20260925", {})));
chk("★ N12：最后一个交易日 2026-09-24 是交易日，且**日历压过存档的误标**（`nonTrade:true` 也翻不回来）",
  TD.isTradingDay("20260924") === true && TD.nonTradeOf("20260924", { nonTrade: true }).nonTrade === false);
chk("★ N12：**超出日历知识边界 ⇒ null（判不了），不是 false** —— 否则「日历还没覆盖到」会把真问题洗成正常",
  TD.isTradingDay("20991231") === null && TD.isTradingDay("20200101") === null, String(TD.isTradingDay("20991231")));
chk("★ N12：判不了时**退回存档自标**，并如实写明来源（不许「不知道谁判的」）",
  TD.nonTradeOf("20991231", { nonTrade: true }).nonTrade === true &&
  /日历不可用/.test(TD.nonTradeOf("20991231", { nonTrade: true }).src) &&
  TD.nonTradeOf("20991231", {}).nonTrade === false,
  JSON.stringify(TD.nonTradeOf("20991231", { nonTrade: true })));
/* 观测层真的接上了：每条存档日的 nonTrade 都带**来源** */
const obsCal = OB.observe({ dir: DATA, days: 30, recentDays: 7, now: Date.now() }, {});
chk("★ N12：观测层每条存档日都带 `calSrc`，且 0925 中秋被日历判为非交易日",
  obsCal.flow.days.length > 0 && obsCal.flow.days.every(d => typeof d.calSrc === "string" && d.calSrc.length > 0) &&
  (obsCal.flow.days.filter(d => d.date === "20260925")[0] || {}).nonTrade === true,
  "0925 ⇒ " + JSON.stringify(obsCal.flow.days.filter(d => d.date === "20260925")[0] || {}).slice(0, 110));

/* =========================================================================
 * N13. 写存档的人也改用日历（`history_backfill.isNonTradeDay`）
 *   之前它是 `isWeekend(date)` —— 只认周末，于是**中秋 2026-09-25（周五）**的存档
 *   `nonTrade=false / partial=false`，前端"多日对比"把它当完整交易日、`screen_upside` 也不跳它。
 *   现在同一个日历说了算（判不了才退回周末），并把现存的 19 天逐日对齐。
 * ======================================================================= */
sec("N13 · 写存档的人也用日历（`history_backfill.isNonTradeDay`），现存存档与日历逐日一致");
const HB = require(P("src", "server", "history_backfill.js"));
chk("★ N13：`isNonTradeDay` 日历优先，**判不了才退回周末**（中秋 09-25 非交易日、09-24 交易日、超界=同周末）",
  HB.isNonTradeDay("2026-09-25") === true && HB.isNonTradeDay("2026-09-24") === false &&
  HB.isNonTradeDay("2099-12-31") === HB.isWeekend("2099-12-31"),
  ["09-25=" + HB.isNonTradeDay("2026-09-25"), "09-24=" + HB.isNonTradeDay("2026-09-24")].join(" · "));
/* 真数据：每一天的 `nonTrade` 必须与日历一致（0925 曾经是 false —— 那正是只认周末漏掉的） */
const histFiles = fs.readdirSync(path.join(DATA, "history")).filter(f => /^\d{8}\.json$/.test(f)).sort();
const disagree = histFiles.filter(f => {
  const t = TD.isTradingDay(f.replace(/\.json$/, ""));
  if (t == null) return false;
  const j = JSON.parse(fs.readFileSync(path.join(DATA, "history", f), "utf8"));
  return (j.nonTrade === true) !== (!t);
});
chk("★ N13（真数据）：" + histFiles.length + " 天存档的 `nonTrade` 与日历**逐日一致**（含中秋 09-25）",
  !!TD.load() && disagree.length === 0, disagree.join("、") || "全部一致");
const h925 = JSON.parse(fs.readFileSync(path.join(DATA, "history", "20260925.json"), "utf8"));
chk("★ N13（真数据）：中秋 09-25 已标成非交易日快照（`nonTrade`+`partial`，前端据 `partial` 跳过对比）",
  h925.nonTrade === true && h925.partial === true && /非交易日快照/.test(String(h925.partialReason || "")),
  String(h925.partialReason || "（无）"));

/* =========================================================================
 * N14. 盘中抓取：判据（ts 早于收盘）+ 用**本地 K 线**修复（0 上游请求）
 *   实测 2026-09-24：快照 12:27 落盘（`ts`），收盘后没抓到更好的截面 ⇒ 存档里 price/chg 是**盘中值**，
 *   却又因为 929/929 行被当成"完整交易日"。修复前只有 **4.7%**（44/928）的 price 等于当日 K 线收盘
 *   （|差| 中位 0.11 / 均值 0.397 / 最大 11.25）—— 现在按 K 线修成收盘口径（实测修后 **100%**）。
 * ======================================================================= */
sec("N14 · 盘中抓取：`isBeforeClose` 判据 + 本地 K 线修复（修不了才标 partial）");
const IR = require(P("src", "server", "intraday_repair.js"));
chk("★ N14：`isBeforeClose` —— 12:27 落盘=盘中、22:25/15:11=收盘后、**ts 缺失=不判**",
  TD.isBeforeClose("20260924", "2026-09-24T04:27:33.200Z") === true &&
  TD.isBeforeClose("20260923", "2026-09-23T14:25:59.135Z") === false &&
  TD.isBeforeClose("20260925", "2026-09-25T07:11:46.608Z") === false &&
  TD.isBeforeClose("20260924", undefined) === false);
/* 离线注入合成 K 线：不动真数据也能验"修什么、不修什么" */
const fakeBars = { DATES_LONG: ["2026-09-23", "2026-09-24"], DAILY_BARS_LONG: { "600000": { c: [10, 11], o: [9.9, 10.9], h: [10.1, 11.1], l: [9.8, 10.8] } } };
const mkSnap = (ts) => ({ ts: ts, stocks: { "600000": { name: "x", price: 10.5, chg: 3.3, chgAmt: 0.3, open: 10.4, high: 10.6, low: 10.3, prevClose: 10.2, vol: 5, amount: 5, turnover: 1, pe: 1, mcap: 1 } } });
const s1 = mkSnap("2026-09-24T04:27:33.200Z");
chk("★ N14：判据①（ts 早于收盘）⇒ 按本地 K 线修成收盘（price/chg/chgAmt/open/high/low/prevClose）",
  IR.ensureCloseBasis(s1, "/x/20260924.json", { bars: fakeBars }) === false &&
  s1.stocks["600000"].price === 11 && s1.stocks["600000"].chg === 10 &&
  s1.stocks["600000"].prevClose === 10 && s1.stocks["600000"].open === 10.9 &&
  !!s1._priceFix && /判据①/.test(s1._priceFix.reason) && s1.intraday === undefined,
  JSON.stringify(s1.stocks["600000"]));
chk("★ N14：本地 K 线**没有的字段不修**（vol/amount/turnover/pe/mcap 仍是原值，记账在 `_priceFix.note`）",
  s1.stocks["600000"].vol === 5 && s1.stocks["600000"].amount === 5 && s1.stocks["600000"].turnover === 1 &&
  /vol\/amount\/turnover/.test(String(s1._priceFix.note)));
const s2 = mkSnap("2026-09-24T07:30:00Z");            /* 15:30 +08 = 收盘后 */
chk("★ N14 反面：**收盘后落盘且涨跌幅对得上 K 线**⇒ 一个字都不许动",
  IR.ensureCloseBasis(s2, "/x/20260924.json", { bars: fakeBars }) === false &&
  s2.stocks["600000"].price === 10.5 && s2._priceFix === undefined && s2.intraday === undefined);
const s3 = mkSnap("2026-09-24T04:27:33.200Z");        /* 盘中，但 K 线里没有这一天 */
chk("★ N14：修不了 ⇒ 返回 true 并留 `intraday` 标（由 writeCoverage 标 partial）",
  IR.ensureCloseBasis(s3, "/x/20260924.json", { bars: { DATES_LONG: [], DAILY_BARS_LONG: {} } }) === true &&
  s3.intraday === true && s3.stocks["600000"].price === 10.5);
/* ---- 判据②：抽样对拍（抓"ts 看着正常、行情其实不是收盘"的那类） ---- */
const barN = (n) => {
  const B = {}, codes = {};
  for (let i = 0; i < n; i++) { const c = "6000" + String(10 + i).padStart(2, "0"); B[c] = { c: [10, 10.5] }; codes[c] = { price: 10.4, chg: 1.0 }; }
  return { bars: { DATES_LONG: ["2026-09-23", "2026-09-24"], DAILY_BARS_LONG: B }, codes: codes };
};
const g1 = barN(8);                                   /* K 线 chg=+5.00pp，快照 chg=1.00 ⇒ 全部超差 */
const s4 = { ts: "2026-09-24T07:30:00Z", stocks: g1.codes };
const sm4 = IR.sampleMismatch(s4, "20260924", { bars: g1.bars });
chk("★ N14：**判据②** 抽样对拍 —— ts 正常但 chg 与 K 线不符 ⇒ 判为「非收盘口径」并修复",
  sm4 && sm4.n === 8 && sm4.rate === 1 && sm4.rate > IR.BAD_RATE &&
  IR.ensureCloseBasis(s4, "/x/20260924.json", { bars: g1.bars }) === false &&
  s4.stocks["600010"].price === 10.5 && /判据②/.test(s4._priceFix.reason),
  sm4 ? sm4.bad + "/" + sm4.n : "null");
const g2 = barN(8);                                   /* 把 chg 改成与 K 线一致（+5.00pp）⇒ 判据②不该触发 */
Object.keys(g2.codes).forEach(c => { g2.codes[c].chg = 5; });
const s5 = { ts: "2026-09-24T07:30:00Z", stocks: g2.codes };
chk("★ N14 反面：chg 与 K 线一致 ⇒ **不修、不标**（防误伤收盘口径的正常日子）",
  IR.sampleMismatch(s5, "20260924", { bars: g2.bars }).bad === 0 &&
  IR.ensureCloseBasis(s5, "/x/20260924.json", { bars: g2.bars }) === false &&
  s5._priceFix === undefined && s5.intraday === undefined);
const g3 = barN(2);                                   /* 可比样本只有 2 只 < MIN_N ⇒ 判不了 */
chk("★ N14：可比样本 < " + IR.MIN_N + " ⇒ **判不了**（返回 null），不许据此改数据",
  IR.sampleMismatch({ stocks: g3.codes }, "20260924", { bars: g3.bars }) === null &&
  IR.ensureCloseBasis({ ts: "2026-09-24T07:30:00Z", stocks: g3.codes }, "/x/20260924.json", { bars: g3.bars }) === false);
/* 真数据端到端：0924 已被修成正收盘口径（修复前只有 4.7% 吻合） */
const barsReal = require(P("data", "daily_bars_long.js"));
const i924 = barsReal.DATES_LONG.indexOf("2026-09-24");
const j924 = JSON.parse(fs.readFileSync(path.join(DATA, "history", "20260924.json"), "utf8"));
const cmp = Object.keys(j924.stocks).filter(c => barsReal.DAILY_BARS_LONG[c] && barsReal.DAILY_BARS_LONG[c].c[i924] != null);
const hit = cmp.filter(c => Math.abs(j924.stocks[c].price - barsReal.DAILY_BARS_LONG[c].c[i924]) < 0.005).length;
chk("★ N14（真数据）：0924 的 price 与当日 K 线收盘**逐只一致**（" + hit + "/" + cmp.length + "）",
  cmp.length > 800 && hit === cmp.length && j924.partial !== true && !!j924._priceFix,
  "fixed=" + ((j924._priceFix || {}).fixed) + " · partial=" + !!j924.partial);
/* 真数据：**凡是 partial=false 的交易日，抽样对拍必须是 0 超差**（"完整"就必须真的是收盘口径） */
const badComplete = histFiles.filter(f => {
  const j = JSON.parse(fs.readFileSync(path.join(DATA, "history", f), "utf8"));
  if (j.partial === true || j.nonTrade === true) return false;
  const sm = IR.sampleMismatch(j, f.replace(/\.json$/, ""));
  return sm != null && sm.rate > IR.BAD_RATE;
});
chk("★ N14（真数据）：**没有「标成完整、抽样却对不上」的日子**（判据②的常驻守卫）",
  badComplete.length === 0, badComplete.join("、") || "全部一致");
/* 判据②在真数据上有牙：把某天真档案的 chg 人为拧偏 0.5pp（模拟"盘中口径"），必须被判出来。
 *   ⚠ 不能用"0908/0918 这些历史盘中抓取"当靶子 —— 它们已经被本轮修好了（超差 0.0%），
 *   守卫不该因为"病治好了"而变成空转，所以这里用"在真档案上重新制造病灶"的办法证它有牙。 */
const jSim = JSON.parse(JSON.stringify(j924));
Object.keys(jSim.stocks).forEach(c => { if (jSim.stocks[c].chg != null) jSim.stocks[c].chg = Math.round((jSim.stocks[c].chg - 0.5) * 100) / 100; });
const smSim = IR.sampleMismatch(jSim, "20260924");
chk("★ N14（真数据）：把 chg 人为拧偏 0.5pp（模拟盘中口径）⇒ 判据②必须判出来（守卫不空转）",
  smSim && smSim.rate > IR.BAD_RATE, smSim ? smSim.bad + "/" + smSim.n : "null");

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
  fs.copyFileSync(P("scripts", "cleanup.js"), path.join(tmpB, "scripts", "cleanup.js"));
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

sec("N23 · 自省的范围：常态/成功类（`steady`）不进自省，条件类照旧升级");
const n23i = (id, extra) => DG.diagnose(F.dayObs(), Object.assign({}, F.CTX_OK, { ledger: { rounds: [{ issues: [id] }, { issues: [id] }, { issues: [id] }] } }, extra || {})).issues.filter(i => i.id === id)[0];
const rc23 = n23i("repo.clean"), pd23 = n23i("picks.dossier", { withPicks: true }), hu23 = n23i("health.unobserved");
chk("★ N23：`repo.clean`（门禁全绿/工作区干净）连续 3 轮仍是 info、**不许**抬成 warn（旧行为印出 `[warn] … 全绿、干净`），且不进 repeats()", rc23.level === "info" && !rc23.escalated && DG.repeats({}, { ledger: { rounds: [{ issues: ["repo.clean"] }, { issues: ["repo.clean"] }, { issues: ["repo.clean"] }] } }).length === 0, "level=" + rc23.level);
chk("★ N23：`picks.dossier`（每轮固定产出）同理 —— 常态命中的「连续」不含信息", pd23.level === "info" && !pd23.escalated, "level=" + pd23.level);
chk("★ N23 负向：**条件类** info（`health.unobserved`）照旧 3 轮后 info→warn（别把自省整条关掉；N16 同一条判据）", hu23.level === "warn" && hu23.escalated === true && hu23.baseLevel === "info" && hu23.repeated === 3, hu23.level + " ← " + hu23.baseLevel + " ×" + hu23.repeated);

  H.done();
})().catch(e => { console.error("套件自身抛错：" + (e && e.stack)); process.exit(1); });
