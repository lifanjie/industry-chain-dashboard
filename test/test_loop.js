#!/usr/bin/env node
/* =============================================================================
 * test_loop.js — Loop Engineering 的守卫（离线、注入式、< 1s）
 *
 * 为什么这套测试值得写这么细：Loop 是**唯一会自己改代码并自己提交**的东西。
 * 它出错的形态不是"崩了"，而是"看起来每轮都成功"：
 *   · 拿命令退出码当"问题修好了"（`history_backfill --flow-gap` 在无缺口时也退出 0）；
 *   · 读不出来的存档被当成"没有缺口"（静默假绿）；
 *   · 工作区不干净时照旧改代码（回滚会把人的活一起丢掉）；
 *   · 让循环顺手把门禁基线改松（`constraints --update` 一跑就"全绿"）。
 * 这四条各有一组**负向用例**（喂坏数据 / 坏结果，断言必须报错），而不是只测顺路。
 *
 * 全程不碰网络、不读真 `data/`、不跑 git、不跑 npm：`fs` 与 `run` 都注入。
 * ==========================================================================*/
"use strict";
const fsReal = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const P = (...a) => path.join(ROOT, ...a);

const OB = require(P("src", "core", "loop_observe.js"));
const DG = require(P("src", "core", "loop_diag.js"));
const AC = require(P("src", "core", "loop_act.js"));
const VF = require(P("src", "core", "loop_verify.js"));
const GT = require(P("src", "core", "loop_git.js"));
const CO = require(P("src", "core", "loop_core.js"));

let pass = 0, fail = 0;
const chk = (l, c, x) => { if (c) pass++; else fail++; console.log((c ? "  ✓ " : "  ✗ ") + l + (x ? " ｜ " + x : "")); };
const sec = t => console.log("\n" + t);

/* =============================================================================
 * 注入件①：内存文件系统（夹具）
 * ==========================================================================*/
function memFs(entries) {
  const files = {}, mtimes = {};
  (entries || []).forEach(e => { files[e.p] = e.content == null ? "" : String(e.content); mtimes[e.p] = e.mtime == null ? 1000000 : e.mtime; });
  return {
    _files: files,
    _mtimes: mtimes,
    readdirSync: d => Object.keys(files).filter(f => path.dirname(f) === d).map(f => path.basename(f)),
    readFileSync: p => { if (files[p] == null) { const e = new Error("ENOENT " + p); e.code = "ENOENT"; throw e; } return files[p]; },
    writeFileSync: (p, s) => { files[p] = String(s); mtimes[p] = 2000000; },
    mkdirSync: () => { },
    renameSync: (a, b) => { files[b] = files[a]; delete files[a]; },
    statSync: p => { if (files[p] == null) { const e = new Error("ENOENT " + p); e.code = "ENOENT"; throw e; } return { mtimeMs: mtimes[p], size: files[p].length }; },
    existsSync: p => files[p] != null
  };
}
/* =============================================================================
 * 注入件②：内存执行器（记录 argv，按规则返回结果，绝不真执行）
 * ==========================================================================*/
function memRun(rules) {
  const calls = [];
  const run = (cmd, args, opts) => {
    calls.push({ cmd: cmd, args: args || [], opts: opts || {} });
    const key = cmd + " " + (args || []).join(" ");
    for (const r of (rules || [])) if (key.indexOf(r.has) >= 0) return Object.assign({ code: 0, out: "" }, r.res);
    return { code: 0, out: "" };
  };
  run.calls = calls;
  run.joined = () => calls.map(c => c.cmd + " " + c.args.join(" ")).join(" | ");
  return run;
}
const DAY = 86400000;
const NOW = Date.parse("2026-09-27T10:00:00+08:00");
const DIR = path.join("V", "data");
const HF = (d) => path.join(DIR, "history", d + ".json");
/* 一天的存档：`miss` 行 mainFlow 为空、`carried` 行为搬移口径（与真数据同构） */
function snap(miss, carried, rows) {
  const st = {};
  for (let i = 0; i < rows; i++) {
    st["60000" + i] = { name: "x" + i, mainFlow: i < miss ? null : 1.5, mainFlowSrc: "eastmoney", mainFlowCarriedFrom: i < carried ? "20260901" : null };
  }
  return JSON.stringify({ ts: "2026-09-27T08:00:00Z", stocks: st, flowSources: { eastmoney: rows - miss - carried, sina: 0, none: miss + carried } });
}
const STEPS = [
  { key: "bars", label: "日线", products: ["daily_bars.js", "daily_bars_long.js"] },
  { key: "sectors", label: "板块", products: ["sectors_data.js"] }
];
const LINT_OK = { has: "scripts/lint.js", res: { code: 0, out: "✓ lint 全部通过（6 条规则：a/b/c/d/e/f）\n" } };
const LINT_BAD = { has: "scripts/lint.js", res: { code: 1, out: "✗ lint 未过：2 处违例\n  - [constraints] 约束门未过：[壳缓存] SHELL 变了但 CACHE 未升\n  - [layers] 结构门禁未过：2 个模块没测试\n" } };

(async () => {
  console.log("=== Loop Engineering 守卫（离线注入）===");

  /* ---------------- 1. 观测：资金流缺口 ---------------- */
  sec("1. 观测 · 历史存档资金流缺口（读不出来 ≠ 没有缺口）");
  const fx1 = memFs([
    { p: HF("20260924"), content: snap(1, 0, 4) },
    { p: HF("20260925"), content: snap(0, 3, 4) },
    { p: HF("20260926"), content: snap(0, 0, 4) }
  ]);
  const fl = OB.scanFlow(DIR, { days: 30 }, { fs: fx1 });
  chk("日期升序且只认 YYYYMMDD.json", fl.dates.join(",") === "20260924,20260925,20260926", fl.dates.join(","));
  chk("缺口只算 mainFlow 为空的那一天", fl.gaps.length === 1 && fl.gaps[0].date === "20260924" && fl.gaps[0].missing === 1, JSON.stringify(fl.gaps.map(g => g.date + ":" + g.missing)));
  chk("★ 搬移口径（carried）单独计数：它行数 100% 覆盖、问题却看不见", fl.days[1].carried === 3 && fl.days[1].missing === 0);
  chk("flowSources 原样带出（口径分布留给诊断用）", fl.days[1].flowSources && fl.days[1].flowSources.none === 3);
  chk("maxRows 取窗口内最大行数（覆盖率的比较基准）", fl.maxRows === 4);
  const fxBad = memFs([{ p: HF("20260924"), content: "{ 这不是 JSON" }]);
  const flBad = OB.scanFlow(DIR, { days: 30 }, { fs: fxBad });
  chk("★ 负向：坏 JSON **不吞**，逐日点名进 errors", flBad.errors.length === 1 && flBad.errors[0].date === "20260924", JSON.stringify(flBad.errors));
  chk("★ 负向：坏掉的日期**不会**被算成 `gaps`（否则报错会伪装成「没缺口」）", flBad.gaps.length === 0);

  /* ---------------- 2. 观测：链产物新鲜度 ---------------- */
  sec("2. 观测 · 链产物新鲜度（判据与周末无关）");
  const fx2 = memFs([
    { p: path.join(DIR, "daily_bars.js"), content: "x", mtime: NOW - 1 * 3600000 },
    { p: path.join(DIR, "daily_bars_long.js"), content: "x", mtime: NOW - 1 * 3600000 },
    { p: path.join(DIR, "sectors_data.js"), content: "x", mtime: NOW - 4 * DAY }
  ]);
  const pr = OB.scanProducts(DIR, STEPS, { now: NOW }, { fs: fx2 });
  chk("产物缺失被点名（steps 表是唯一权威清单）", pr.items[0].missing.length === 0 && pr.items[1].missing.length === 0);
  chk("偏旧（≥3 天）进 stale", pr.stale.join(",") === "sectors", pr.stale.join(","));
  chk("★ 掉队判据 = 落后**最新产物**（因此与周末/节假日无关）", pr.lagging.join(",") === "sectors" && pr.items[1].lagDays === 4, JSON.stringify(pr.items.map(x => x.key + ":" + x.lagDays)));
  chk("newestKey 指出最新产物来自哪一步", pr.newestKey === "bars");
  const prMiss = OB.scanProducts(DIR, STEPS, { now: NOW }, { fs: memFs([]) });
  chk("一个产物都不在 ⇒ 该步进 missing（新克隆的空 data/ 属预期）", prMiss.missing.join(",") === "bars,sectors");

  /* ---------------- 3. 诊断规则表 ---------------- */
  sec("3. 诊断 · 表驱动规则的不变量");
  chk("规则 id 不重复", new Set(DG.RULES.map(r => r.id)).size === DG.RULES.length);
  chk("每条规则都有 focus/level/when/actions", DG.RULES.every(r => r.id && r.focus && r.level && typeof r.when === "function" && typeof r.actions === "function"));
  chk("focus 只在四类里（data/picks/gate/robust）", DG.RULES.every(r => DG.FOCUS.indexOf(r.focus) >= 0));
  chk("level 只在三档里", DG.RULES.every(r => ["blocker", "warn", "info"].indexOf(r.level) >= 0));
  const diagSrc = fsReal.readFileSync(P("src", "core", "loop_diag.js"), "utf8");
  /* 只看"动作 id 形态"的字符串（`agent.` / `data.` / `fixer.`）：
   * 证据包那些 `L.push("…")` 也是 push("…") 形态，不能一起捞进来。 */
  const used = Array.from(new Set((diagSrc.match(/(?:action:\s*|push\(\s*)"([^"]+)"/g) || [])
    .map(s => s.replace(/.*"([^"]+)".*/, "$1")).filter(id => /^(data|fixer|agent)\./.test(id))));
  chk("★ 跨表不变量：规则引用的**每一个**动作 id 都在白名单里", used.length >= 5 && used.every(id => AC.isRegistered(id)), used.join(","));
  chk("★ 规则表里出现过的动作 id 全被白名单认领（无遗漏）", used.filter(id => !AC.isRegistered(id)).length === 0);

  /* ---------------- 4. 诊断：真夹具走一遍 ---------------- */
  sec("4. 诊断 · 真夹具下的定级与动作映射");
  const obs4 = OB.observe({ dir: DIR, steps: STEPS, now: NOW, recentDays: 7, days: 30 },
    { fs: memFs([
      { p: HF("20260924"), content: snap(2, 0, 4), mtime: NOW - 3 * DAY },
      { p: HF("20260925"), content: snap(0, 0, 4), mtime: NOW - 2 * DAY },
      { p: path.join(DIR, "daily_bars.js"), content: "x", mtime: NOW - 3600000 },
      { p: path.join(DIR, "daily_bars_long.js"), content: "x", mtime: NOW - 3600000 },
      { p: path.join(DIR, "sectors_data.js"), content: "x", mtime: NOW - 5 * DAY }
    ]) });
  const d4 = DG.diagnose(obs4, { gates: { ok: true, violations: [] }, git: { dirty: false, head: "abc", branch: "main" }, ledger: { rounds: [] } });
  const ids = d4.issues.map(i => i.id);
  chk("近 7 天缺口 ⇒ blocker", ids.indexOf("flow.missing-recent") >= 0 && d4.issues.filter(i => i.id === "flow.missing-recent")[0].level === "blocker");
  chk("近缺口映射到 data.flow-gap，且**带 recentDays 当窗口**", (() => {
    const p = DG.plan(d4.issues, {}).filter(x => x.action === "data.flow-gap")[0];
    return p && p.args.days === 7;
  })());
  chk("产物偏旧 ⇒ data.chain-step 指向 sectors", DG.plan(d4.issues, {}).some(x => x.action === "data.chain-step" && x.args.step === "sectors"));
  chk("干净工作区 + 门禁绿 ⇒ repo.clean（info）", ids.indexOf("repo.clean") >= 0 && d4.issues.filter(i => i.id === "git.dirty").length === 0);
  const d4b = DG.diagnose(obs4, { gates: { ok: false, violations: [{ rule: "layers", msg: "结构门禁未过" }] }, git: { dirty: true, files: ["a.js"], head: "abc", branch: "main" }, ledger: { rounds: [] } });
  chk("门禁红 ⇒ blocker", d4b.issues.filter(i => i.id === "gate.red")[0].level === "blocker");
  chk("工作区脏 ⇒ git.dirty 且**没有** repo.clean", d4b.issues.some(i => i.id === "git.dirty") && !d4b.issues.some(i => i.id === "repo.clean"));
  chk("★ 读不出来的存档 ⇒ blocker（最危险的假绿）", DG.diagnose(Object.assign({}, obs4, {
    flow: Object.assign({}, obs4.flow, { errors: [{ date: "20260924", error: "boom" }] })
  }), {}).issues.some(i => i.id === "flow.unreadable" && i.level === "blocker"));

  /* ---------------- 5. 诊断：违例 → 修复器映射 ---------------- */
  sec("5. 诊断 · 门禁违例到确定性修复器的映射");
  const ga = DG.gateActions([{ rule: "constraints", msg: "约束门未过：[壳缓存] SHELL 变了" }]);
  chk("壳缓存违例 ⇒ fixer.shell-cache-bump", ga.length === 1 && ga[0].action === "fixer.shell-cache-bump");
  chk("roadmap 体量违例 ⇒ fixer.roadmap-archive", DG.gateActions([{ rule: "constraints", msg: "约束门未过：[roadmap 体量] 主文件超限" }])[0].action === "fixer.roadmap-archive");
  chk("门禁棘轮违例 ⇒ fixer.baseline-record（risk=baseline）", DG.gateActions([{ rule: "constraints", msg: "约束门未过：[门禁棘轮] 断言站点下降" }])[0].action === "fixer.baseline-record" && AC.ACTIONS["fixer.baseline-record"].risk === "baseline");
  chk("语义类违例 ⇒ agent.dossier（不硬修）", DG.gateActions([{ rule: "data-paths", msg: "写了项目根的数据文件" }])[0].action === "agent.dossier");
  chk("同一条违例只映射一次（去重）", DG.gateActions([{ rule: "constraints", msg: "[壳缓存] a" }, { rule: "constraints", msg: "[壳缓存] b" }]).length === 1);
  const ha = DG.healthActions({ health: { items: [{ level: "warn", text: "板块资金流本次未取到（东财接口限流/改版），排行沿用 2026-09-19 的数据" }] } });
  chk("板块沿用旧份 ⇒ 重跑 sectors 一步（复用收盘链的守卫与顺序）", ha.some(a => a.action === "data.chain-step" && a.args.step === "sectors"));

  /* ---------------- 6. 自省：连续无效 ⇒ 升级 ---------------- */
  sec("6. 诊断 · 自省（连续 N 轮未消就升级，否则循环永远「成功」地做无用功）");
  const rep3 = DG.repeats({}, { ledger: { rounds: [{ issues: ["flow.missing-recent"] }, { issues: ["flow.missing-recent"] }, { issues: ["flow.missing-recent"] }] } });
  chk("连续 3 轮命中 ⇒ 升级", rep3.length === 1 && rep3[0].rounds === 3);
  chk("★ 负向：只连续 2 轮**不**升级（避免噪音）", DG.repeats({}, { ledger: { rounds: [{ issues: ["x"] }, { issues: ["x"] }] } }).length === 0);
  chk("★ 中断即归零：最后一轮没有它就不算连续", DG.repeats({}, { ledger: { rounds: [{ issues: ["x"] }, { issues: ["x"] }, { issues: ["x"] }, { issues: [] }] } }).length === 0);
  const dEsc = DG.diagnose(obs4, { gates: { ok: true, violations: [] }, git: { dirty: false }, ledger: { rounds: [{ issues: ["flow.missing-recent"] }, { issues: ["flow.missing-recent"] }, { issues: ["flow.missing-recent"] }] } });
  chk("升级标记落在原 issue 上（escalated + repeated）", (() => {
    const i = dEsc.issues.filter(x => x.id === "flow.missing-recent")[0];
    return i && i.escalated === true && i.repeated === 3;
  })());

  /* ---------------- 7. 计划：focus / skip / 去重 ---------------- */
  sec("7. 计划 · focus / skip / 去重");
  const plan7 = DG.plan(d4.issues, { focus: ["data"] });
  chk("focus 过滤：只剩 data 类", plan7.length > 0 && plan7.every(p => p.focus === "data"));
  chk("skip 过滤按动作 id 生效", DG.plan(d4.issues, { skip: ["data.flow-gap"] }).every(p => p.action !== "data.flow-gap"));
  chk("无动作的 info 规则不进计划", DG.plan([{ id: "i", focus: "data", level: "info", actions: [] }], {}).length === 0);
  chk("同一动作+参数只出一次", DG.plan([
    { id: "a", focus: "data", level: "warn", actions: [{ action: "data.chain-step", args: { step: "sectors" } }] },
    { id: "b", focus: "data", level: "warn", actions: [{ action: "data.chain-step", args: { step: "sectors" } }] }
  ], {}).length === 1);
  chk("证据包带红线与去重后的候选动作（agent 的输入契约）", (() => {
    const t = DG.dossier(obs4, d4, { round: 1, git: { dirty: false, head: "abc", branch: "main" }, gates: { ok: true, violations: [] } });
    return /Loop 证据包 · 第 1 轮/.test(t) && /不许改门禁基线来变绿/.test(t) && /npm run check/.test(t);
  })());

  /* ---------------- 8. 动作白名单的红线 ---------------- */
  sec("8. 动作白名单 · 红线（逐条断言，不靠自觉）");
  const actSrc = fsReal.readFileSync(P("src", "core", "loop_act.js"), "utf8");
  const gitSrc = fsReal.readFileSync(P("src", "core", "loop_git.js"), "utf8");
  chk("每个动作都有 kind ∈ {data,code,agent}", Object.keys(AC.ACTIONS).every(id => ["data", "code", "agent"].indexOf(AC.ACTIONS[id].kind) >= 0));
  chk("每个动作都有可读 title 与 run 实现", Object.keys(AC.ACTIONS).every(id => typeof AC.ACTIONS[id].title === "function" && typeof AC.ACTIONS[id].run === "function"));
  chk("★ 红线：git 的每一次调用都不含 push/remote/--force/reset --hard（行为断言，不看注释）", (() => {
    const run = memRun([]);
    GT.status(".", run); GT.commit(".", run, { round: 1 }); GT.revert(".", run, { untracked: true });
    const gitCalls = run.calls.filter(c => c.cmd === "git");
    const bad = gitCalls.filter(c => /\bpush\b|\bremote\b|--force|reset\s+--hard/.test(c.args.join(" ")));
    return gitCalls.length >= 6 && bad.length === 0;
  })());
  chk("★ 红线：源码里连 `\"push\"` 这样的字面量都没有（只留注释里的说明）", (() => {
    const strip = t => String(t).replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n");
    return !/["']push["']|["']remote["']|["']--force["']/.test(strip(actSrc) + strip(gitSrc));
  })());
  chk("数据动作只调用本仓既有生成器（backfill / close_chain）", /history_backfill\.js/.test(actSrc) && /close_chain\.js/.test(actSrc));
  chk("★ risk=baseline 默认**不执行**：直接调 run 也只会 deferred", (() => {
    const run = memRun([]);
    const r = AC.executeOne({ action: "fixer.baseline-record", args: { which: "constraints" } }, { root: ".", run: run, log: () => { }, allowBaselineUpdate: false });
    return r.status === "deferred" && run.calls.length === 0;
  })());
  chk("★ 未登记的动作 ⇒ skipped（白名单外绝不执行）", (() => {
    const run = memRun([]);
    const r = AC.executeOne({ action: "evil.rm-rf", args: {} }, { root: ".", run: run, log: () => { }, allowBaselineUpdate: true });
    return r.status === "skipped" && run.calls.length === 0;
  })());
  chk("planRisk 汇总出 data/code/agent/baseline 与未登记项", (() => {
    const k = AC.planRisk([{ action: "data.flow-gap" }, { action: "fixer.baseline-record" }, { action: "nope" }]);
    return k.data === 1 && k.baseline === 1 && k.unknown.length === 1;
  })());
  chk("数据动作排序在代码动作之前（先让数据可读，再谈改代码）", (() => {
    const run = memRun([]);
    const out = AC.executePlan([{ action: "fixer.roadmap-archive", args: {} }, { action: "data.flow-gap", args: {} }], { root: ".", run: run, log: () => { } });
    return out[0].action === "data.flow-gap";
  })());

  /* ---------------- 9. git 事务 ---------------- */
  sec("9. git 事务 · 回滚面与红线");
  const pp = GT.parsePorcelain(" M src/a.js\n?? src/new.js\nR  old.js -> new.js\n");
  chk("解析 porcelain（含重命名取新名）", pp.length === 3 && pp[0].path === "src/a.js" && pp[1].untracked === true && pp[2].path === "new.js");
  chk("★ 清理未跟踪文件的红名单包含 data/dist/backups", ["data", "dist", "backups"].every(x => GT.CLEAN_EXCLUDES.indexOf(x) >= 0));
  chk("★ 回滚默认**只**还原已跟踪文件（git reset + checkout）", (() => {
    const run = memRun([]);
    const r = GT.revert(".", run, {});
    return r.ok && run.calls.length === 2 && run.calls[0].args.join(" ") === "reset" && run.calls[1].args.join(" ") === "checkout -- .";
  })());
  chk("★ 开了清理也必须带 -e 且**绝不用 -x**（-x 会连生成物一起删）", (() => {
    const run = memRun([]);
    GT.revert(".", run, { untracked: true });
    const cl = run.calls.filter(c => c.args[0] === "clean")[0];
    const s = cl.args.join(" ");
    return s.indexOf("-x") < 0 && /-e data/.test(s) && /-e dist/.test(s) && /-e backups/.test(s) && s.indexOf("-fd") >= 0;
  })());
  chk("dry 模式给 clean 加 -n（先看要删什么）", (() => {
    const run = memRun([]);
    GT.revert(".", run, { untracked: true, dry: true });
    return run.calls.filter(c => c.args[0] === "clean")[0].args.indexOf("-n") >= 0;
  })());
  chk("提交信息带轮次前缀（每轮一个提交、可逐个 revert）", (() => {
    const run = memRun([]);
    const r = GT.commit(".", run, { round: 7, message: "修 X", why: ["a=1"], head: "deadbeefcafe", paths: ["src/a.js"] });
    const msgArg = run.calls.filter(c => c.args[0] === "commit")[0].args[2];
    return r.ok && /^loop\(round-7\): /.test(msgArg) && /git revert deadbeef/.test(msgArg);
  })());
  chk("提交只 add 明确给出的路径（起点已被要求干净）", (() => {
    const run = memRun([]);
    GT.commit(".", run, { round: 1, paths: ["src/a.js"] });
    return run.calls.filter(c => c.args[0] === "add")[0].args.join(" ") === "add -A -- src/a.js";
  })());
  chk("revertHint 给出可照抄的回滚命令", /^回滚本轮：git revert [0-9a-f]{8}$/.test(GT.revertHint("0123456789abcdef")));
  chk("git status 非 0 退出 ⇒ ok:false（不把「读不到」当成「干净」）", (() => {
    const run = memRun([{ has: "git status", res: { code: 128, out: "fatal" } }]);
    return GT.status(".", run).ok === false;
  })());

  /* ---------------- 10. 验证阶梯 ---------------- */
  sec("10. 验证阶梯 · 不许用退出码冒充「修好了」");
  chk("★ 负向：data 动作退出 0 但 issue 仍在 ⇒ 验证**不通过**", (() => {
    const v = VF.verifyData({
      executed: [{ action: "data.flow-gap", status: "ok", from: "flow.missing-recent" }],
      diagBefore: { issues: [{ id: "flow.missing-recent", level: "blocker", title: "t" }] },
      diagAfter: { issues: [{ id: "flow.missing-recent", level: "blocker", title: "t" }] },
      obsBefore: { flow: { gaps: [{ missing: 5 }] } }, obsAfter: { flow: { gaps: [{ missing: 5 }] } }
    });
    return v.ok === false && v.checks.some(c => !c.ok);
  })());
  chk("issue 消失 ⇒ 通过", VF.verifyData({
    executed: [{ action: "data.flow-gap", status: "ok", from: "flow.missing-recent" }],
    diagBefore: { issues: [{ id: "flow.missing-recent", level: "blocker" }] }, diagAfter: { issues: [] },
    obsBefore: { flow: { gaps: [{ missing: 5 }] } }, obsAfter: { flow: { gaps: [] } }
  }).ok === true);
  chk("等级下降也算改善（blocker → warn）", VF.verifyData({
    executed: [{ action: "data.chain-step", status: "ok", from: "chain.product-stale" }],
    diagBefore: { issues: [{ id: "chain.product-stale", level: "blocker" }] },
    diagAfter: { issues: [{ id: "chain.product-stale", level: "warn" }] }, obsBefore: {}, obsAfter: {}
  }).ok === true);
  chk("★ 链产物判据是 mtime **前进**（不是命令 exit 0）", (() => {
    const base = { executed: [{ action: "data.chain-step", args: { step: "sectors" }, status: "ok", from: "x" }], diagBefore: { issues: [] }, diagAfter: { issues: [] } };
    const noAdvance = VF.verifyData(Object.assign({}, base, { obsBefore: { products: { items: [{ key: "sectors", newest: 1000 }] } }, obsAfter: { products: { items: [{ key: "sectors", newest: 1000 }] } } }));
    const advanced = VF.verifyData(Object.assign({}, base, { obsBefore: { products: { items: [{ key: "sectors", newest: 1000 }] } }, obsAfter: { products: { items: [{ key: "sectors", newest: 5000 }] } } }));
    return noAdvance.ok === false && advanced.ok === true;
  })());
  chk("无 data 动作 ⇒ 复验标 applicable:false（不是假通过）", VF.verifyData({ executed: [] }).applicable === false);
  chk("L2 语法：只对改动过的 .js 跑 node --check", (() => {
    const run = memRun([]);
    const v = VF.verifySyntax({ root: ".", run: run, touched: ["src/a.js", "docs/x.md"] });
    return v.ok && run.calls.length === 1 && run.calls[0].args[0] === "--check";
  })());
  chk("★ 负向：语法错 ⇒ 不通过", VF.verifySyntax({ root: ".", run: memRun([{ has: "--check", res: { code: 1, out: "SyntaxError" } }]), touched: ["src/a.js"] }).ok === false);
  chk("★ need=none 时**不跑门禁**（省掉 28 秒，且不给「没改动也绿」的错觉）", (() => {
    const run = memRun([]);
    const v = VF.ladder({ need: "none", run: run, root: "." });
    return v.ok === true && run.calls.length === 0;
  })());
  chk("need=code 时跑 `npm run check`（唯一被认可的代码级通过）", (() => {
    const run = memRun([{ has: "npm run check", res: { code: 0, out: "✓ 全部通过（100 项）" } }]);
    const v = VF.ladder({ need: "code", run: run, root: ".", touched: ["src/a.js"] });
    return v.ok === true && run.calls.some(c => c.args.length === 0 && /npm run check/.test(c.cmd));
  })());
  chk("★ 负向：门禁红 ⇒ 整轮不通过（哪怕动作本身都成功）", VF.ladder({
    need: "code", root: ".", touched: ["src/a.js"],
    run: memRun([{ has: "npm run check", res: { code: 1, out: "✗ lint 未过" } }])
  }).ok === false);

  /* ---------------- 11. 编排：一轮端到端（全注入） ---------------- */
  sec("11. 编排 · 一轮端到端（全注入，不跑真 git / 真 npm / 真 data）");
  const PROD = [
    { p: path.join(DIR, "daily_bars.js"), content: "x", mtime: NOW - 3600000 },
    { p: path.join(DIR, "daily_bars_long.js"), content: "x", mtime: NOW - 3600000 },
    { p: path.join(DIR, "sectors_data.js"), content: "x", mtime: NOW - 2 * 3600000 }
  ];
  /* 一个"数据面"夹具：`mutate` 决定回填动作**是否真的改盘** ——
   * 这正是这套循环最核心的那条纪律的夹具：命令退出 0 ≠ 问题修好。 */
  function dataCase(opts) {
    const o = opts || {};
    const fx = memFs([
      { p: HF("20260924"), content: snap(2, 0, 4), mtime: NOW - 3 * DAY },
      { p: HF("20260925"), content: snap(0, 0, 4), mtime: NOW - 2 * DAY }
    ].concat(o.products === false ? [] : PROD));
    const inner = memRun([
      LINT_OK,
      { has: "history_backfill.js", res: { code: 0, out: "[flow-gap] 已补齐" } },
      { has: "close_chain.js", res: { code: 0, out: "chain 完成：成功 1" } },
      { has: "git status", res: { code: 0, out: o.dirty || "" } }
    ]);
    const run = (cmd, args, op) => {
      const r = inner(cmd, args, op);
      if (o.mutate !== false && (args || []).join(" ").indexOf("history_backfill.js") >= 0) {
        fx._files[HF("20260924")] = snap(0, 0, 4);      /* 模拟回填真的把缺口补上了 */
        fx._mtimes[HF("20260924")] = NOW;
      }
      return r;
    };
    run.calls = inner.calls;
    return { fx: fx, run: run };
  }

  const c11 = dataCase({ mutate: true });
  const r11 = CO.runRound({
    root: path.join("V"), dir: DIR, steps: STEPS, now: NOW, recentDays: 7, round: 1,
    run: c11.run, log: () => { }, focus: ["data"], autoCommit: true,
    fs: c11.fx, ledger: { version: 1, rounds: [] }
  });
  chk("观测→诊断→计划→复验跑通，且执行了 data.flow-gap", r11.executed.some(x => x.action === "data.flow-gap" && x.status === "ok"), JSON.stringify(r11.executed.map(x => x.action + ":" + x.status)));
  chk("★ 数据轮不进 git 提交（改动面没变 ⇒ 不产生提交）", r11.git.committed === false && r11.phase === "verified", r11.phase);
  chk("★ 缺口真被补上 ⇒ 复验通过（判据是「缺口行数下降」）", r11.verify && r11.verify.ok === true && r11.verify.checks.some(c => /缺口行数下降/.test(c.name) && c.ok));

  const c12 = dataCase({ mutate: false });
  const r12 = CO.runRound({
    root: path.join("V"), dir: DIR, steps: STEPS, now: NOW, recentDays: 7, round: 2,
    run: c12.run, log: () => { }, focus: ["data"], autoCommit: false, fs: c12.fx, ledger: { version: 1, rounds: [] }
  });
  chk("★ 负向：动作退出 0 但缺口未变 ⇒ 本轮 failed（空跑不许记成功）", r12.phase === "failed" && r12.verify && r12.verify.ok === false, r12.phase);

  const c13 = dataCase({ products: false, dirty: " M src/x.js\n" });
  const r13 = CO.runRound({
    root: path.join("V"), dir: DIR, steps: STEPS, now: NOW, round: 3, probe: false,
    run: c13.run, log: () => { }, fs: c13.fx, ledger: { version: 1, rounds: [] }
  });
  chk("★ R2：工作区脏 ⇒ 执行过的动作里**一个 code/agent 类都没有**",
    r13.executed.filter(x => AC.ACTIONS[x.action] && AC.ACTIONS[x.action].kind !== "data").length === 0,
    JSON.stringify(r13.executed.map(x => x.action)));
  chk("★ R2：脏工作区下**不做任何 git 提交**", r13.git.committed === false && r13.git.sha == null);

  const noIssuesFs = memFs([]);
  const rConverged = CO.runRound({
    root: path.join("V"), dir: DIR, steps: [], now: NOW, round: 4, probe: false,
    run: memRun([]), log: () => { }, focus: [], fs: noIssuesFs, ledger: { version: 1, rounds: [] }
  });
  chk("★ 收敛判据 = 计划为空（无事可做），不是「跑满 N 轮」", rConverged.converged === true && rConverged.phase === "noop" && rConverged.executed.length === 0);

  const cDry = dataCase({});
  const rDry = CO.runRound({
    root: path.join("V"), dir: DIR, steps: STEPS, now: NOW, round: 5, probe: false, dryRun: true,
    run: cDry.run, log: () => { }, focus: ["data"], fs: cDry.fx, ledger: { version: 1, rounds: [] }
  });
  chk("★ dry 轮：不执行、不写台账、不写证据包", rDry.phase === "dry" && rDry.executed.length === 0 &&
    cDry.fx._files[CO.ledgerPath(DIR)] == null && cDry.fx._files[path.join(DIR, CO.BRIEF_DIR, "round-5.md")] == null);

  /* 台账：写入 + 保留上限 */
  const ledgerFs = memFs([]);
  CO.saveLedger(DIR, { version: 1, rounds: new Array(CO.LEDGER_CAP + 30).fill(0).map((_, i) => ({ n: i + 1 })) }, { fs: ledgerFs });
  const back = CO.loadLedger(DIR, { fs: ledgerFs });
  chk("★ 台账按上限截断（只留最近 " + CO.LEDGER_CAP + " 轮），且先写 .tmp 再改名", back.rounds.length === CO.LEDGER_CAP && ledgerFs._files[CO.ledgerPath(DIR) + ".tmp"] == null);
  chk("台账损坏 ⇒ 当作空台账而不是崩掉", CO.loadLedger(DIR, { fs: memFs([{ p: CO.ledgerPath(DIR), content: "{坏" }]) }).rounds.length === 0);
  chk("runLoop 命中收敛即提前结束（不做无用的后几轮）", (() => {
    const fsl = memFs([]);
    const out = CO.runLoop({ root: path.join("V"), dir: DIR, steps: [], now: NOW, probe: false, run: memRun([]), log: () => { }, rounds: 5, fs: fsl, ledgerCap: 50 });
    return out.length === 1 && out[0].converged === true;
  })());

  /* ---------------- 12. CLI 表面 ---------------- */
  sec("12. CLI · 拼错的参数不会被静默忽略");
  const ex = (args) => {
    try { return { code: 0, out: execFileSync(process.execPath, [P("scripts", "loop.js")].concat(args), { cwd: ROOT, encoding: "utf8" }) }; }
    catch (e) { return { code: e.status == null ? 1 : e.status, out: String(e.stdout || "") + String(e.stderr || "") }; }
  };
  const bad = ex(["--autocommit"]);
  chk("★ `--autocommit`（拼错）必须被拒绝并给可用清单", bad.code === 2 && /不认识的参数/.test(bad.out), "exit " + bad.code);
  const la = ex(["--list-actions"]);
  chk("`--list-actions` 列出全部动作 id 与风险档", la.code === 0 && Object.keys(AC.ACTIONS).every(id => la.out.indexOf(id) >= 0) && /baseline/.test(la.out));
  const st = ex(["--status", "--dir=" + path.join(ROOT, "data")]);
  chk("`--status` 读台账（空也照跑，不崩）", st.code === 0 && /台账/.test(st.out));

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("套件自身抛错：" + (e && e.stack)); process.exit(1); });
