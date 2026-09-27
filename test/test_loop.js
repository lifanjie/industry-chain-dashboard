#!/usr/bin/env node
/* =============================================================================
 * test_loop.js — Loop Engineering 的**单层不变量**（离线、注入式、< 1s）
 *
 * 分工（2026-09-27 拆）：本套件管**观测 / 诊断 / 计划 / 动作白名单**这四层；
 * "整轮编排 + CLI + git 事务 + 验证阶梯"那些**跨层安全不变量**在 `test/test_loop_safety.js`。
 * 拆的原因很实际：修审计缺陷要加大量负向用例，而本文件已入长度棘轮（热点文件只许拆分、
 * 不许加长）—— 所以按关注点拆，不是把基线抬高。
 *
 * 本套件守的四条：
 *   · 读不出来 ≠ 没有缺口（最危险的假绿）；
 *   · 规则引用的动作**必须在白名单里**（跨表不变量），且 16 条规则**逐条**都能被触发；
 *   · 计划里 chain-step 之间**必须按 STEPS 下标排**（顺序错了不报错，只静默产错数据）；
 *   · 动作白名单的四道闸门：未登记拒执行、写基线默认不动、外部副作用默认不动、pending 不算成功。
 * ==========================================================================*/
"use strict";
const fsReal = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const P = (...a) => path.join(ROOT, ...a);

const OB = require(P("src", "core", "loop_observe.js"));
const DG = require(P("src", "core", "loop_diag.js"));
const AC = require(P("src", "core", "loop_act.js"));
const VF = require(P("src", "core", "loop_verify.js"));
const GT = require(P("src", "core", "loop_git.js"));
const CO = require(P("src", "core", "loop_core.js"));
const { execFileSync } = require("child_process");

let pass = 0, fail = 0;
const chk = (l, c, x) => { if (c) pass++; else fail++; console.log((c ? "  ✓ " : "  ✗ ") + l + (x ? " ｜ " + x : "")); };
const sec = t => console.log("\n" + t);

/* ---------------- 注入件①：内存文件系统（夹具） ---------------- */
function memFs(entries) {
  const files = {}, mtimes = {};
  (entries || []).forEach(e => { files[e.p] = e.content == null ? "" : String(e.content); mtimes[e.p] = e.mtime == null ? 1000000 : e.mtime; });
  return {
    _files: files, _mtimes: mtimes,
    readdirSync: d => Object.keys(files).filter(f => path.dirname(f) === d).map(f => path.basename(f)),
    readFileSync: p => { if (files[p] == null) { const e = new Error("ENOENT " + p); e.code = "ENOENT"; throw e; } return files[p]; },
    writeFileSync: (p, s) => { files[p] = String(s); mtimes[p] = 2000000; },
    mkdirSync: () => { }, renameSync: (a, b) => { files[b] = files[a]; delete files[a]; },
    statSync: p => { if (files[p] == null) { const e = new Error("ENOENT " + p); e.code = "ENOENT"; throw e; } return { mtimeMs: mtimes[p], size: files[p].length }; },
    existsSync: p => files[p] != null
  };
}
/* ---------------- 注入件②：内存执行器（记录 argv，绝不真跑） ---------------- */
function memRun(rules) {
  const calls = [];
  const run = (cmd, args, opts) => {
    calls.push({ cmd: cmd, args: args || [], opts: opts || {} });
    const key = cmd + " " + (args || []).join(" ");
    for (const r of (rules || [])) if (key.indexOf(r.has) >= 0) return Object.assign({ code: 0, out: "" }, r.res);
    return { code: 0, out: "" };
  };
  run.calls = calls;
  return run;
}
const DAY = 86400000;
const NOW = Date.parse("2026-09-27T10:00:00+08:00");
const DIR = path.join("V", "data");
const HF = (d) => path.join(DIR, "history", d + ".json");
function snap(miss, carried, rows) {
  const st = {};
  for (let i = 0; i < rows; i++) {
    st["60000" + i] = { name: "x" + i, mainFlow: i < miss ? null : 1.5, mainFlowSrc: "eastmoney", mainFlowCarriedFrom: i < carried ? "20260901" : null };
  }
  return JSON.stringify({ ts: "2026-09-27T08:00:00Z", stocks: st, flowSources: { eastmoney: rows - miss - carried, sina: 0, none: miss + carried } });
}
const STEPS = [
  { key: "bars", label: "日线", products: ["daily_bars.js", "daily_bars_long.js"] },
  { key: "index", label: "指数", products: ["index_bars.js"] },
  { key: "sectors", label: "板块", products: ["sectors_data.js"] }
];
const PROD = [
  { p: path.join(DIR, "daily_bars.js"), content: "x", mtime: NOW - 3600000 },
  { p: path.join(DIR, "daily_bars_long.js"), content: "x", mtime: NOW - 3600000 },
  { p: path.join(DIR, "index_bars.js"), content: "x", mtime: NOW - 3600000 },
  { p: path.join(DIR, "sectors_data.js"), content: "x", mtime: NOW - 3600000 }
];

/* ---------------- 注入件③：一条"健康"的 obs（逐条规则改它来触发） ---------------- */
function dayObs(over) {
  const obs = Object.assign({
    at: "2026-09-27T02:00:00Z", dir: DIR, now: NOW, recentDays: 7,
    history: { dates: 2, first: "20260924", last: "20260925", scanned: 2 },
    flow: {
      dates: ["20260924", "20260925"], first: "20260924", last: "20260925", scanned: 2, maxRows: 4,
      days: [], gaps: [], errors: [],
      latest: { date: "20260925", rows: 4, missing: 0, carried: 0, src: {}, flowSources: { eastmoney: 4 } }
    },
    products: {
      newest: NOW - 3600000, newestKey: "bars",
      items: [
        { key: "bars", label: "日线", products: [], missing: [], newest: NOW - 3600000, ageDays: 0, lagDays: 0 },
        { key: "sectors", label: "板块", products: [], missing: [], newest: NOW - 3600000, ageDays: 0, lagDays: 0 }
      ],
      missing: [], stale: [], lagging: []
    },
    live: { marketLatest: { mtime: NOW, ageSec: 5, size: 10 }, snapshotFail: { count: 0 } },
    health: null,
    thresholds: { staleWarnDays: 3, staleErrDays: 7, lagWarnDays: 1.5 }
  }, over || {});
  /* ⚠ 规则读的是 `flowLatest` 而不是 `flow.latest` —— 夹具必须跟着派生，
   *   否则"改了 latest 却没触发规则"会被误诊成规则坏了（这里踩过一次）。 */
  obs.flowLatest = obs.flow.latest;
  return obs;
}
const CTX_OK = { gates: { ok: true, violations: [] }, git: { ok: true, dirty: false, head: "abc", branch: "main" }, ledger: { rounds: [] } };

(async () => {
  console.log("=== Loop Engineering · 单层不变量（离线注入）===");

  /* ---------------- 1. 观测：资金流缺口 ---------------- */
  sec("1. 观测 · 历史存档资金流缺口（读不出来 ≠ 没有缺口）");
  const fl = OB.scanFlow(DIR, { days: 30 }, { fs: memFs([
    { p: HF("20260924"), content: snap(1, 0, 4) },
    { p: HF("20260925"), content: snap(0, 3, 4) },
    { p: HF("20260926"), content: snap(0, 0, 4) }
  ]) });
  chk("日期升序且只认 YYYYMMDD.json", fl.dates.join(",") === "20260924,20260925,20260926");
  chk("缺口只算 mainFlow 为空的那一天", fl.gaps.length === 1 && fl.gaps[0].missing === 1, JSON.stringify(fl.gaps.map(g => g.date + ":" + g.missing)));
  chk("★ 搬移口径（carried）单独计数：它行数 100% 覆盖、问题却看不见", fl.days[1].carried === 3 && fl.days[1].missing === 0);
  chk("maxRows 取窗口内最大行数（覆盖率的比较基准）", fl.maxRows === 4);
  const flBad = OB.scanFlow(DIR, { days: 30 }, { fs: memFs([{ p: HF("20260924"), content: "{ 这不是 JSON" }]) });
  chk("★ 负向：坏 JSON **不吞**，逐日点名进 errors", flBad.errors.length === 1 && flBad.errors[0].date === "20260924");
  chk("★ 负向：坏掉的日期**不会**被算成 `gaps`（否则报错会伪装成「没缺口」）", flBad.gaps.length === 0);
  chk("★ withinRecent 是唯一实现（loop_diag 不再自己解析日期）", OB.withinRecent("20260925", NOW, 7) === true && OB.withinRecent("20260101", NOW, 7) === false);

  /* ---------------- 2. 观测：链产物新鲜度 ---------------- */
  sec("2. 观测 · 链产物新鲜度（判据与周末无关）");
  const pr = OB.scanProducts(DIR, STEPS, { now: NOW }, { fs: memFs([
    { p: path.join(DIR, "daily_bars.js"), content: "x", mtime: NOW - 3600000 },
    { p: path.join(DIR, "daily_bars_long.js"), content: "x", mtime: NOW - 3600000 },
    { p: path.join(DIR, "index_bars.js"), content: "x", mtime: NOW - 3600000 },
    { p: path.join(DIR, "sectors_data.js"), content: "x", mtime: NOW - 4 * DAY }
  ]) });
  chk("偏旧（≥3 天）进 stale", pr.stale.join(",") === "sectors");
  chk("★ 掉队判据 = 落后**最新产物**（因此与周末/节假日无关）", pr.lagging.join(",") === "sectors" && pr.items[2].lagDays === 4);
  chk("newestKey 指出最新产物来自哪一步", pr.newestKey === "bars");
  chk("一个产物都不在 ⇒ 该步进 missing（新克隆的空 data/ 属预期）", OB.scanProducts(DIR, STEPS, { now: NOW }, { fs: memFs([]) }).missing.length === 3);

  /* ---------------- 3. 规则表：不变量 + 逐条触发 ---------------- */
  sec("3. 规则表 · 不变量与**逐条**触发（审计 A17.4：旧文档声称「逐条验」，实测只覆盖 5/16）");
  chk("规则 id 不重复", new Set(DG.RULES.map(r => r.id)).size === DG.RULES.length);
  chk("每条规则都有 focus/level/when/actions", DG.RULES.every(r => r.id && r.focus && r.level && typeof r.when === "function" && typeof r.actions === "function"));
  chk("focus 只在四类里", DG.RULES.every(r => DG.FOCUS.indexOf(r.focus) >= 0));
  chk("level 只在三档里", DG.RULES.every(r => ["blocker", "warn", "info"].indexOf(r.level) >= 0));
  const diagSrc = fsReal.readFileSync(P("src", "core", "loop_diag.js"), "utf8");
  const used = Array.from(new Set((diagSrc.match(/(?:action:\s*|push\(\s*)"([^"]+)"/g) || [])
    .map(s => s.replace(/.*"([^"]+)".*/, "$1")).filter(id => /^(data|fixer|agent)\./.test(id))));
  chk("★ 跨表不变量：规则引用的**每一个**动作 id 都在白名单里", used.length >= 5 && used.every(id => AC.isRegistered(id)), used.join(","));

  /* 逐条触发：16 条规则各一个夹具，断言该 id 出现在诊断里 */
  const gapRecent = [{ date: "20260925", rows: 4, missing: 2, carried: 0 }];
  const RULE_CASES = [
    ["flow.missing-recent", dayObs({ flow: Object.assign(dayObs().flow, { gaps: gapRecent }) })],
    ["flow.missing-old", dayObs({ flow: Object.assign(dayObs().flow, { gaps: [{ date: "20260101", rows: 4, missing: 3, carried: 0 }] }) })],
    ["flow.carried", dayObs({ flow: Object.assign(dayObs().flow, { latest: { date: "20260925", rows: 4, missing: 0, carried: 3, flowSources: { none: 3 } } }) })],
    ["flow.coverage", dayObs({ flow: Object.assign(dayObs().flow, { maxRows: 100, latest: { date: "20260925", rows: 10, missing: 0, carried: 0 } }) })],
    ["flow.unreadable", dayObs({ flow: Object.assign(dayObs().flow, { errors: [{ date: "20260924", error: "boom" }] }) })],
    ["chain.product-missing", dayObs({ products: Object.assign(dayObs().products, { missing: ["bars"] }) })],
    ["chain.product-stale", dayObs({ products: Object.assign(dayObs().products, { stale: ["sectors"] }) })],
    ["chain.product-ancient", dayObs({ products: (() => { const p = dayObs().products; p.items = p.items.map(x => x.key === "sectors" ? Object.assign({}, x, { ageDays: 9 }) : x); return p; })() })],
    ["chain.step-lag", dayObs({ products: Object.assign(dayObs().products, { lagging: ["sectors"] }) })],
    ["health.error", dayObs({ health: { level: "error", headline: "坏了", items: [{ level: "error", text: "日线缓存 9 天未更新" }] } })],
    ["health.warn", dayObs({ health: { level: "warn", headline: "留意", items: [{ level: "warn", text: "板块资金流本次未取到（东财接口限流/改版）" }] } })],
    ["health.unobserved", dayObs({ health: null })],
    ["gate.red", dayObs(), { gates: { ok: false, violations: [{ rule: "layers", msg: "结构门禁未过" }] } }],
    ["git.dirty", dayObs(), { gates: { ok: true, violations: [] }, git: { ok: true, dirty: true, files: ["a.js"] } }],
    ["repo.clean", dayObs(), CTX_OK],
    ["picks.dossier", dayObs(), Object.assign({}, CTX_OK, { withPicks: true })]
  ];
  const missingRules = [];
  RULE_CASES.forEach(([id, obs, ctx]) => {
    const got = DG.diagnose(obs, ctx || Object.assign({}, CTX_OK, { withPicks: false })).issues.map(i => i.id);
    if (got.indexOf(id) < 0) missingRules.push(id);
  });
  chk("★ 16 条规则**逐条**都能被触发（夹具驱动，不是只看表里有名字）",
    RULE_CASES.length === 16 && missingRules.length === 0, "未触发：" + (missingRules.join("、") || "无"));
  chk("规则表条数 = 16（加规则要同时加覆盖用例）", DG.RULES.length === 16, String(DG.RULES.length));

  /* ---------------- 4. 诊断：真夹具下的定级与映射 ---------------- */
  sec("4. 诊断 · 真夹具下的定级与动作映射");
  const obs4 = OB.observe({ dir: DIR, steps: STEPS, now: NOW, recentDays: 7, days: 30 },
    { fs: memFs([{ p: HF("20260924"), content: snap(2, 0, 4), mtime: NOW - 3 * DAY },
      { p: HF("20260925"), content: snap(0, 0, 4), mtime: NOW - 2 * DAY }].concat(PROD)) });
  const d4 = DG.diagnose(obs4, CTX_OK);
  chk("近 7 天缺口 ⇒ blocker", d4.issues.filter(i => i.id === "flow.missing-recent")[0].level === "blocker");
  chk("近缺口映射到 data.flow-gap 且**带 recentDays 当窗口**", DG.plan(d4.issues, {}).filter(x => x.action === "data.flow-gap")[0].args.days === 7);
  chk("干净工作区 + 门禁绿 ⇒ repo.clean（info）", d4.issues.some(i => i.id === "repo.clean") && !d4.issues.some(i => i.id === "git.dirty"));
  chk("★ 健康驱动的 issue 带 freshRequired（审计 A3：判据只在健康面里）", (() => {
    const d = DG.diagnose(dayObs({ health: { level: "warn", headline: "x", items: [{ level: "warn", text: "板块资金流本次未取到" }] } }), CTX_OK);
    const i = d.issues.filter(x => x.id === "health.warn")[0];
    return i && i.freshRequired === true && DG.plan(d.issues, {}).filter(p => p.action === "data.chain-step")[0].freshRequired === true;
  })());
  chk("老缺口只有证据、没有自动动作（R6：不为陈年缺口打上游）", (() => {
    const d = DG.diagnose(dayObs({ flow: Object.assign(dayObs().flow, { gaps: [{ date: "20260101", rows: 4, missing: 3, carried: 0 }] }) }), CTX_OK);
    return d.issues.filter(i => i.id === "flow.missing-old")[0].actions.length === 0;
  })());

  /* ---------------- 5. 违例 → 修复器映射 ---------------- */
  sec("5. 诊断 · 门禁违例到确定性修复器的映射");
  chk("壳缓存违例 ⇒ fixer.shell-cache-bump", DG.gateActions([{ rule: "constraints", msg: "约束门未过：[壳缓存] SHELL 变了" }])[0].action === "fixer.shell-cache-bump");
  chk("roadmap 体量违例 ⇒ fixer.roadmap-archive", DG.gateActions([{ rule: "constraints", msg: "约束门未过：[roadmap 体量] 主文件超限" }])[0].action === "fixer.roadmap-archive");
  chk("门禁棘轮违例 ⇒ fixer.baseline-record（且它写基线）", (() => {
    const a = DG.gateActions([{ rule: "constraints", msg: "约束门未过：[门禁棘轮] 断言站点下降" }])[0];
    return a.action === "fixer.baseline-record" && AC.writesBaseline({ action: a.action, args: a.args }) === true;
  })());
  chk("语义类违例 ⇒ agent.dossier（不硬修）", DG.gateActions([{ rule: "data-paths", msg: "写了项目根的数据文件" }])[0].action === "agent.dossier");
  chk("同一条违例只映射一次（去重）", DG.gateActions([{ rule: "constraints", msg: "[壳缓存] a" }, { rule: "constraints", msg: "[壳缓存] b" }]).length === 1);
  chk("板块沿用旧份 ⇒ 重跑 sectors 一步", DG.healthActions({ health: { items: [{ level: "warn", text: "板块资金流本次未取到（东财接口限流/改版），排行沿用 2026-09-19 的数据" }] } }).some(a => a.action === "data.chain-step" && a.args.step === "sectors"));

  /* ---------------- 6. 自省 ---------------- */
  sec("6. 诊断 · 自省（连续 N 轮未消就升级，否则循环永远「成功」地做无用功）");
  chk("连续 3 轮命中 ⇒ 升级", DG.repeats({}, { ledger: { rounds: [{ issues: ["x"] }, { issues: ["x"] }, { issues: ["x"] }] } })[0].rounds === 3);
  chk("★ 负向：只连续 2 轮**不**升级", DG.repeats({}, { ledger: { rounds: [{ issues: ["x"] }, { issues: ["x"] }] } }).length === 0);
  chk("★ 中断即归零", DG.repeats({}, { ledger: { rounds: [{ issues: ["x"] }, { issues: ["x"] }, { issues: ["x"] }, { issues: [] }] } }).length === 0);
  chk("升级标记落在原 issue 上（escalated + repeated）", (() => {
    const d = DG.diagnose(dayObs(), { gates: { ok: true, violations: [] }, git: { ok: true, dirty: false },
      ledger: { rounds: [{ issues: ["health.unobserved"] }, { issues: ["health.unobserved"] }, { issues: ["health.unobserved"] }] } });
    const i = d.issues.filter(x => x.id === "health.unobserved")[0];
    return i && i.escalated === true && i.repeated === 3;
  })());

  /* ---------------- 7. 计划 ---------------- */
  sec("7. 计划 · focus / skip / 去重 / ★ chain-step 必须按 STEPS 下标排");
  chk("focus 过滤：只剩 data 类", DG.plan(d4.issues, { focus: ["data"] }).every(p => p.focus === "data"));
  chk("skip 过滤按动作 id 生效", DG.plan(d4.issues, { skip: ["data.flow-gap"] }).every(p => p.action !== "data.flow-gap"));
  chk("无动作的 info 规则不进计划", DG.plan([{ id: "i", focus: "data", level: "info", actions: [] }], {}).length === 0);
  chk("同一动作+参数只出一次", DG.plan([
    { id: "a", focus: "data", level: "warn", actions: [{ action: "data.chain-step", args: { step: "sectors" } }] },
    { id: "b", focus: "data", level: "warn", actions: [{ action: "data.chain-step", args: { step: "sectors" } }] }
  ], {}).length === 1);
  /* ★ A8：严重度顺序会把 index(blocker) 排在 bars(warn) 前面 —— 那正是"拿昨日大盘比今日个股" */
  chk("★ A8：index(blocker) 与 bars(warn) 同时要跑时，计划仍按 STEPS 顺序（bars 先）", (() => {
    const p = DG.plan([
      { id: "s1", focus: "data", level: "warn", actions: [{ action: "data.chain-step", args: { step: "bars" } }] },
      { id: "s2", focus: "data", level: "blocker", actions: [{ action: "data.chain-step", args: { step: "index" } }] }
    ], { steps: STEPS });
    return p.length === 2 && p[0].args.step === "bars" && p[1].args.step === "index";
  })());
  chk("★ A8：三个步骤乱序输入也会被排成 STEPS 顺序", (() => {
    const mk = (s) => ({ id: "x" + s, focus: "data", level: "warn", actions: [{ action: "data.chain-step", args: { step: s } }] });
    const p = DG.plan([mk("sectors"), mk("bars"), mk("index")], { steps: STEPS });
    return p.map(x => x.args.step).join(",") === "bars,index,sectors";
  })());
  chk("★ A8：没有 steps 时退化为原顺序（不崩、不乱排）", DG.plan([
    { id: "a", focus: "data", level: "warn", actions: [{ action: "data.chain-step", args: { step: "sectors" } }] },
    { id: "b", focus: "data", level: "warn", actions: [{ action: "data.chain-step", args: { step: "bars" } }] }
  ], {}).length === 2);
  chk("证据包带红线、待人工命令段与去重后的候选动作", (() => {
    const t = DG.dossier(dayObs(), DG.diagnose(dayObs(), CTX_OK), { round: 1, git: { dirty: false, head: "abc", branch: "main" }, gates: { ok: true, violations: [] }, manual: [{ cmd: "npm run constraints:update", why: "手确认" }] });
    return /Loop 证据包 · 第 1 轮/.test(t) && /不许改门禁基线来变绿/.test(t) && /待人工的命令/.test(t) && /constraints:update/.test(t);
  })());

  /* ---------------- 8. 动作白名单的四道闸门与红线 ---------------- */
  sec("8. 动作白名单 · 四道闸门 + 红线（逐条断言，不靠自觉）");
  const actSrc = fsReal.readFileSync(P("src", "core", "loop_act.js"), "utf8");
  const gitSrc = fsReal.readFileSync(P("src", "core", "loop_git.js"), "utf8");
  chk("每个动作都有 kind ∈ {data,code,agent} 与可读 title/run", Object.keys(AC.ACTIONS).every(id =>
    ["data", "code", "agent"].indexOf(AC.ACTIONS[id].kind) >= 0 && typeof AC.ACTIONS[id].title === "function" && typeof AC.ACTIONS[id].run === "function"));
  chk("★ 红线：源码里连 `--force`/`remote` 这类字面量都没有（`push` 只在 loop_git 里禁）", (() => {
    const strip = t => String(t).replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n");
    const A = strip(actSrc), G = strip(gitSrc);
    /* loop_act 合法地用了 `["push"]` 当**副作用标签**（alerts 会真推送），所以那里只禁 git 形态；
     * loop_git 是真正执行 git 的地方，连 `"push"` 字面量都不许有。 */
    return !/--force|["']remote["']|reset\s+--hard/.test(A) && !/["']push["']|["']remote["']|--force|reset\s+--hard/.test(G);
  })());
  chk("数据动作只调用本仓既有生成器（backfill / close_chain）", /history_backfill\.js/.test(actSrc) && /close_chain\.js/.test(actSrc));
  /* 闸门①：未登记 */
  chk("★ 闸门：未登记的动作 ⇒ skipped 且**一次 run 都不发生**", (() => {
    const run = memRun([]);
    const r = AC.executeOne({ action: "evil.rm-rf", args: {} }, { root: ".", run: run, log: () => { }, allowBaselineUpdate: true, allowPush: true });
    return r.status === "skipped" && run.calls.length === 0;
  })());
  /* 闸门②+A10：写基线 */
  chk("★ 闸门 A10：写基线的动作在**调用 run 之前**就被拦下（不依赖动作首行自觉）", (() => {
    const run = memRun([]);
    const r = AC.executeOne({ action: "fixer.baseline-record", args: { which: "constraints" } }, { root: ".", run: run, log: () => { }, allowBaselineUpdate: false });
    return r.status === "deferred" && run.calls.length === 0 && /--allow-baseline-update/.test(r.detail);
  })());
  chk("★ A6：shell-cache-bump **只升 CACHE、不写基线、不起任何子进程**（行为断言）", (() => {
    const swPath = path.join("V", "public", "sw.js");
    const fx = memFs([{ p: swPath, content: 'const CACHE = "dsh-shell-v62";\nconst SHELL = [];\n' }]);
    const run = memRun([]);
    const r = AC.executeOne({ action: "fixer.shell-cache-bump", args: {} },
      { root: "V", run: run, log: () => { }, fs: fx, allowBaselineUpdate: false });
    return r.status === "ok" && run.calls.length === 0 &&
      /dsh-shell-v63/.test(fx._files[swPath]) && /constraints:update/.test((r.cmds || []).join(" ")) &&
      AC.writesBaseline({ action: "fixer.shell-cache-bump", args: {} }) === false;
  })());
  chk("★ A6：`defaultRunner` 会剔掉三个会把门禁改松的环境变量", (() => {
    process.env.CONSTRAINTS_ALLOW_GATE_WEAKEN = "1";
    const env = AC.childEnv();
    delete process.env.CONSTRAINTS_ALLOW_GATE_WEAKEN;
    return AC.GATE_LOOSENING_ENV.length === 3 && env.CONSTRAINTS_ALLOW_GATE_WEAKEN === undefined &&
      env.LINT_BASELINE_ALLOW_GROWTH === undefined && env.ASSERT_COUNTS_ALLOW_WEAKEN === undefined;
  })());
  /* 闸门③+A16：外部副作用 */
  chk("★ 闸门 A16：alerts 会真推送 ⇒ 默认不执行，要 --allow-push", (() => {
    const run = memRun([{ has: "close_chain.js", res: { code: 0, out: "ok" } }]);
    const r = AC.executeOne({ action: "data.chain-step", args: { step: "alerts" } }, { root: ".", run: run, log: () => { }, allowPush: false });
    return r.status === "deferred" && run.calls.length === 0 && /--allow-push/.test(r.detail);
  })());
  chk("普通步骤（sectors）没有副作用、照常执行", (() => {
    const run = memRun([{ has: "close_chain.js", res: { code: 0, out: "ok" } }]);
    const r = AC.executeOne({ action: "data.chain-step", args: { step: "sectors" } }, { root: ".", run: run, log: () => { }, allowPush: false });
    return r.status === "ok" && run.calls.length === 1;
  })());
  chk("sideEffectsOf 只对 alerts 报 push", AC.sideEffectsOf({ action: "data.chain-step", args: { step: "alerts" } }).join() === "push" &&
    AC.sideEffectsOf({ action: "data.chain-step", args: { step: "sectors" } }).length === 0);
  /* 闸门④+A11：pending */
  chk("★ A11：agent 未配置 ⇒ status=\"pending\"，**不算成功**", (() => {
    const r = AC.executeOne({ action: "agent.dossier", args: {} }, { root: ".", run: memRun([]), log: () => { }, brief: "b.md", agentCmd: null });
    return r.status === "pending" && r.pending === true;
  })());
  chk("planRisk 分别数出 baseline 与 sideEffects（`--dry` 会不会动基线的判据）", (() => {
    const k = AC.planRisk([{ action: "data.chain-step", args: { step: "alerts" } }, { action: "fixer.baseline-record", args: {} }, { action: "nope" }]);
    return k.baseline === 1 && k.sideEffects.join() === "push" && k.unknown.length === 1;
  })());
  chk("数据动作排序在代码动作之前（先让数据可读，再谈改代码）", (() => {
    const out = AC.executePlan([{ action: "fixer.roadmap-archive", args: {} }, { action: "data.flow-gap", args: {} }], { root: ".", run: memRun([]), log: () => { } });
    return out[0].action === "data.flow-gap";
  })());
  chk("★ A17.6：manualCommands 给出**可照抄**的命令（旧实现是死代码）", (() => {
    const mc = AC.manualCommands([{ action: "fixer.baseline-record", args: { which: "lint" }, why: "x" }, { action: "data.chain-step", args: { step: "alerts" }, why: "y" }]);
    return mc.length === 2 && /lint:baseline/.test(mc[0].cmd) && /close_chain\.js --only=alerts/.test(mc[1].cmd);
  })());

  /* =========================================================================
   * 9. git 事务（★ A4：中文路径 / 回滚复验）
   * ======================================================================= */
  sec("9. git 事务 · ★ A4 八进制转义还原 + 回滚复验（旧实现必然 fatal 且不回滚）");
  const pp = GT.parsePorcelain(' M "\\346\\226\\271\\346\\241\\210.md"\n?? "src/a b.js"\nR  old.js -> new.js\n');
  chk("★ A4：porcelain 的八进制字节序列被还原成真中文路径", pp[0].path === "方案.md", pp[0].path);
  chk("★ A4：只含空格、被引号包起来的路径也正确去引号", pp[1].path === "src/a b.js" && pp[1].untracked === true);
  chk("A4：重命名取新名", pp[2].path === "new.js" && pp.length === 3);
  chk("unquotePath 对普通路径是恒等（不动 ASCII）", GT.unquotePath("src/a.js") === "src/a.js" && GT.unquotePath("docs/仓库清单.md") === "docs/仓库清单.md");
  chk("★ A4：git 调用带 `-c core.quotepath=false`（第一层修法）", GT.CFG.join(" ") === "-c core.quotepath=false" && (() => {
    const run = memRun([]);
    GT.status(".", run);
    return run.calls[0].args.slice(0, 3).join(" ") === "-c core.quotepath=false status";
  })());
  chk("★ 红线：任何 git 调用都不含 push/remote/--force/reset --hard（行为断言）", (() => {
    const run = memRun([]);
    GT.status(".", run); GT.commit(".", run, { round: 1 }); GT.revert(".", run, { untracked: true });
    const gitCalls = run.calls.filter(c => c.cmd === "git");
    return gitCalls.length >= 6 && !gitCalls.some(c => /\bpush\b|\bremote\b|--force|reset\s+--hard/.test(c.args.join(" ")));
  })());
  chk("★ 清理未跟踪文件必须带 -e data/dist/backups 且**绝不用 -x**", (() => {
    const run = memRun([]);
    GT.revert(".", run, { untracked: true });
    const cl = run.calls.filter(c => c.args[0] === "clean")[0];
    const s = cl.args.join(" ");
    return s.indexOf("-x") < 0 && /-e data/.test(s) && /-e dist/.test(s) && /-e backups/.test(s) && s.indexOf("-fd") >= 0;
  })());
  chk("★ 回滚默认只还原已跟踪文件（reset + checkout -- .）", (() => {
    const run = memRun([]);
    GT.revert(".", run, {});
    const g = run.calls.filter(c => c.cmd === "git" && c.args[0] !== "-c");
    return g.length === 2 && g[0].args.join(" ") === "reset" && g[1].args.join(" ") === "checkout -- .";
  })());
  chk("★ R3(b)：回滚后**复验**工作区已回到起点（旧实现只看退出码）", (() => {
    /* revert 自己不先读状态：它 reset → checkout → **再**读一次状态并据此判 restored。
     * 所以这里的假 run 让 status 一律回"干净"，检查的就是那条复验路径真的被执行了。 */
    let statusCalls = 0;
    const run = (cmd, args) => {
      const sub = args && args[0] === "-c" ? args[2] : (args || [])[0];
      if (cmd === "git" && sub === "status") { statusCalls++; return { code: 0, out: "" }; }
      return { code: 0, out: "" };
    };
    const rv = GT.revert(".", run, {});
    return rv.ok === true && rv.restored === true && statusCalls === 1;
  })());
  chk("★ R3(b) 负向：checkout 没真还原时 restored:false 且如实报剩余文件", (() => {
    const run = (cmd, args) => {
      const sub = args && args[0] === "-c" ? args[2] : (args || [])[0];
      if (cmd === "git" && sub === "status") return { code: 0, out: " M a.js\n" };
      return { code: 0, out: "" };
    };
    const rv = GT.revert(".", run, {});
    return rv.ok === false && rv.restored === false && rv.remaining.join() === "a.js";
  })());
  chk("提交信息带轮次前缀与回滚命令；只 add 明确给出的路径", (() => {
    const run = memRun([]);
    GT.commit(".", run, { round: 7, message: "修 X", why: ["a=1"], head: "deadbeefcafe", paths: ["src/a.js"] });
    const msg = run.calls.filter(c => c.args[0] === "commit")[0].args[2];
    const add = run.calls.filter(c => c.args[0] === "add")[0].args.join(" ");
    return /^loop\(round-7\): /.test(msg) && /git revert deadbeef/.test(msg) && add === "add -A -- src/a.js";
  })());
  chk("git status 非 0 退出 ⇒ ok:false（不把「读不到」当成「干净」）", (() => {
    const run = memRun([{ has: "status --porcelain", res: { code: 128, out: "fatal: detected dubious ownership" } }]);
    const st = GT.status(".", run);
    return st.ok === false && st.dirty === null && /dubious/.test(st.error);
  })());

  /* =========================================================================
   * 10. 验证阶梯（★ A3 / A9 / A15）
   * ======================================================================= */
  sec("10. 验证阶梯 · 不许用退出码冒充「修好了」（A3/A9/A15 三条负向）");
  chk("★ 负向：data 动作退出 0 但 issue 仍在 ⇒ 验证**不通过**", VF.verifyData({
    executed: [{ action: "data.flow-gap", status: "ok", from: "flow.missing-recent" }],
    diagBefore: { issues: [{ id: "flow.missing-recent", level: "blocker" }] },
    diagAfter: { issues: [{ id: "flow.missing-recent", level: "blocker" }] },
    obsBefore: { flow: { gaps: [{ missing: 5 }], errors: [] } }, obsAfter: { flow: { gaps: [{ missing: 5 }], errors: [] } }
  }).ok === false);
  chk("issue 消失 + 缺口行数下降 ⇒ 通过", VF.verifyData({
    executed: [{ action: "data.flow-gap", status: "ok", from: "flow.missing-recent" }],
    diagBefore: { issues: [{ id: "flow.missing-recent", level: "blocker" }] }, diagAfter: { issues: [] },
    obsBefore: { flow: { gaps: [{ missing: 5 }], errors: [] } }, obsAfter: { flow: { gaps: [], errors: [] } }
  }).ok === true);
  chk("等级下降也算改善（blocker → warn）", VF.verifyData({
    executed: [{ action: "data.chain-step", args: { step: "sectors" }, status: "ok", from: "chain.product-stale" }],
    diagBefore: { issues: [{ id: "chain.product-stale", level: "blocker" }] },
    diagAfter: { issues: [{ id: "chain.product-stale", level: "warn" }] }, obsBefore: {}, obsAfter: {}
  }).ok === true);
  chk("★ A15：动作自报 skipped（产物没动）**不算通过**", (() => {
    const base = {
      executed: [{ action: "data.chain-step", args: { step: "sectors" }, status: "ok", from: "chain.product-stale", detail: "exit 0（含 skipped：守卫命中属正常幂等）" }],
      diagBefore: { issues: [{ id: "chain.product-stale", level: "warn" }] }, diagAfter: { issues: [{ id: "chain.product-stale", level: "warn" }] },
      obsBefore: { products: { items: [{ key: "sectors", newest: 1000 }] } }, obsAfter: { products: { items: [{ key: "sectors", newest: 1000 }] } }
    };
    const v = VF.verifyData(base);
    return v.ok === false && v.checks.some(c => /skipped/.test(c.detail));
  })());
  chk("★ A9：after 冒出**新的 blocker** ⇒ 不通过（旧实现完全不看新增问题）", (() => {
    const v = VF.verifyData({
      executed: [{ action: "data.flow-gap", status: "ok", from: "flow.missing-recent" }],
      diagBefore: { issues: [{ id: "flow.missing-recent", level: "blocker" }] },
      diagAfter: { issues: [{ id: "flow.unreadable", level: "blocker" }] },
      obsBefore: { flow: { gaps: [{ missing: 5 }], errors: [] } }, obsAfter: { flow: { gaps: [], errors: [] } }
    });
    return v.ok === false && v.checks.some(c => /没有新出现的 blocker/.test(c.name) && !c.ok);
  })());
  chk("★ A9：存档**可读天数减少**（写坏了）⇒ 不通过，哪怕缺口数字变好看", (() => {
    const v = VF.verifyData({
      executed: [{ action: "data.flow-gap", status: "ok", from: "flow.missing-recent" }],
      diagBefore: { issues: [] }, diagAfter: { issues: [] },
      obsBefore: { flow: { gaps: [{ missing: 5 }], errors: [] } },
      obsAfter: { flow: { gaps: [], errors: [{ date: "20260924", error: "Unexpected end of JSON" }] } }
    });
    return v.ok === false && v.checks.some(c => /存档可读天数不减少/.test(c.name) && !c.ok);
  })());
  chk("★ A3：判据只在健康面里的动作，没重取健康面 ⇒ 记「无法复验」，不算通过", (() => {
    const v = VF.verifyData({
      executed: [{ action: "data.chain-step", args: { step: "sectors" }, status: "ok", from: "health.warn", freshRequired: true }],
      diagBefore: { issues: [{ id: "health.warn", level: "warn" }] }, diagAfter: { issues: [{ id: "health.warn", level: "warn" }] },
      obsBefore: {}, obsAfter: {}, healthRefreshed: false
    });
    return v.ok === false && v.checks.some(c => /无法复验/.test(c.name));
  })());
  chk("★ A3：重取过健康面且 issue 消失 ⇒ 正常通过", VF.verifyData({
    executed: [{ action: "data.chain-step", args: { step: "sectors" }, status: "ok", from: "health.warn", freshRequired: true }],
    diagBefore: { issues: [{ id: "health.warn", level: "warn" }] }, diagAfter: { issues: [] },
    obsBefore: {}, obsAfter: {}, healthRefreshed: true
  }).ok === true);
  chk("★ 验证阶梯分档：need=code 且门禁绿 ⇒ codeOk=true", (() => {
    const v = VF.ladder({ need: "code", root: ".", touched: [], run: memRun([{ has: "npm run check", res: { code: 0, out: "✓" } }]) });
    return v.codeOk === true && v.dataOk === true;
  })());
  chk("★ 验证阶梯分档：门禁红 ⇒ codeOk=false（编排层据此才回滚）", (() => {
    const v = VF.ladder({ need: "code", root: ".", touched: [], run: memRun([{ has: "npm run check", res: { code: 1, out: "✗" } }]) });
    return v.codeOk === false && v.ok === false;
  })());
  chk("★ 验证阶梯分档：数据侧不过但代码侧过 ⇒ dataOk=false 而 codeOk=true（两件事分开）", (() => {
    const v = VF.ladder({
      need: "code", root: ".", touched: [], run: memRun([{ has: "npm run check", res: { code: 0, out: "✓" } }]),
      executed: [{ action: "data.chain-step", args: { step: "sectors" }, status: "ok", from: "health.warn", freshRequired: true }],
      diagBefore: { issues: [{ id: "health.warn", level: "warn" }] }, diagAfter: { issues: [{ id: "health.warn", level: "warn" }] },
      obsBefore: {}, obsAfter: {}, healthRefreshed: false
    });
    return v.dataOk === false && v.codeOk === true && v.ok === false;
  })());
  chk("无 data 动作 ⇒ 复验标 applicable:false（不是假通过）", VF.verifyData({ executed: [] }).applicable === false);
  chk("L2 只对改动过的 .js 跑 node --check；文件不存在时**不当成语法错**", (() => {
    const run = memRun([{ has: "--check", res: { code: 1, out: "Error: Cannot find module 'x'" } }]);
    const v = VF.verifySyntax({ root: ".", run: run, touched: ["a.js", "docs/x.md"] });
    return v.ok === false && run.calls.length === 1 && /路径问题/.test(v.checks[0].detail);
  })());
  chk("★ need=none 时**不跑门禁**（不给「没改动也绿」的错觉）", (() => {
    const run = memRun([]);
    return VF.ladder({ need: "none", run: run, root: "." }).ok === true && run.calls.length === 0;
  })());
  chk("need=code 时跑 `npm run check`；门禁红 ⇒ 整轮不通过", (() => {
    const bad = memRun([{ has: "npm run check", res: { code: 1, out: "✗ lint 未过" } }]);
    const good = memRun([{ has: "npm run check", res: { code: 0, out: "✓ 全部通过（100 项）" } }]);
    return VF.ladder({ need: "code", run: good, root: ".", touched: ["a.js"] }).ok === true &&
      VF.ladder({ need: "code", run: bad, root: ".", touched: ["a.js"] }).ok === false;
  })());

  /* =========================================================================
   * 11. 编排：整轮安全不变量（★ A1 / A2 / A3 / A5 / A7 / A11 / A13 / A14）
   * ======================================================================= */
  sec("11. 编排 · 整轮安全不变量（全注入：假 repo + 假执行器，不碰真 git/data）");
  /* 一个"虚拟仓库"：把已提交内容与工作区内容分开记着，
   * `git status` 按真实语义**从两个内容的差**算出来 —— 这样 A2/A5 才测得住。 */
  function vcs(initial, hook) {
    const committed = Object.assign({}, initial || {});
    const fx = memFs(Object.keys(committed).map(p => ({ p: p, content: committed[p], mtime: NOW })));
    const calls = [];
    const dirtyNow = () => Object.keys(fx._files).filter(p => fx._files[p] !== committed[p]);
    const run = (cmd, args, opts) => {
      const a = args || [];
      calls.push({ cmd: cmd, args: a, opts: opts || {} });
      const sub = a[0] === "-c" ? a[2] : a[0];
      /* ⚠ 钩子必须拿 **cmd + argv 拼起来的整行** 去匹配：本仓的动作用的是
       * `node <脚本> …`，脚本名在 args 里而不是 cmd 里 —— 只在 cmd 上匹配会让
       * 所有脚本钩子静默失效，于是"被测分支从没被命中"而套件照样全绿。 */
      const line = cmd + " " + a.join(" ");
      const h = hook ? hook(cmd, sub, fx, a, line) : null;
      if (h) return h;
      if (cmd === "git") {
        if (sub === "status") return { code: 0, out: dirtyNow().map(p => " M " + p).join("\n") };
        if (sub === "rev-parse") return { code: 0, out: "deadbeef\n" };
        if (sub === "add") return { code: 0, out: "" };
        if (sub === "commit") { Object.keys(fx._files).forEach(p => { committed[p] = fx._files[p]; }); return { code: 0, out: "[master abc1234] loop" }; }
        if (sub === "reset" || sub === "checkout") { Object.keys(committed).forEach(p => { if (fx._files[p] != null) fx._files[p] = committed[p]; }); return { code: 0, out: "" }; }
        return { code: 0, out: "" };
      }
      return { code: 0, out: "" };
    };
    run.calls = calls;
    run.dirtyNow = dirtyNow;
    run.addedPaths = () => {
      const c = calls.filter(x => x.cmd === "git" && (x.args[0] === "-c" ? x.args[2] : x.args[0]) === "add");
      if (!c.length) return null;
      const last = c[c.length - 1].args;
      const i = last.indexOf("--");
      return i < 0 ? "ALL" : last.slice(i + 1);
    };
    return { fx: fx, run: run, committed: committed };
  }
  const LINT_OK = { code: 0, out: "✓ lint 全部通过（6 条规则）\n" };
  const LINT_BAD = { code: 1, out: "✗ lint 未过：1 处违例\n  - [constraints] 约束门未过：[门禁棘轮] 断言站点下降\n" };
  /* 数据面夹具：一天有资金流缺口 + 四个新鲜产物；`mutate` 决定回填是否真改盘 */
  function dataRepo(opts) {
    const o = opts || {};
    const seeds = {};
    seeds[HF("20260924")] = snap(2, 0, 4);
    seeds[HF("20260925")] = snap(0, 0, 4);
    if (o.products !== false) PROD.forEach(x => { seeds[x.p] = x.content; });
    seeds[path.join(DIR, "loop_log.json")] = "";   /* 台账文件也在这棵树里，便于断言写入 */
    return vcs(seeds, (cmd, sub, fx, a, line) => {
      if (line.indexOf("lint.js") >= 0) return o.lintBad ? LINT_BAD : LINT_OK;
      if (line.indexOf("history_backfill.js") >= 0) {
        if (o.mutate) { fx._files[HF("20260924")] = snap(0, 0, 4); }
        return { code: o.flowFail ? 2 : 0, out: o.flowFail ? "抓取失败" : "[flow-gap] 已补齐" };
      }
      if (cmd === "npm run check") {
        if (o.gateWritesReport) fx._files[path.join(DIR, "结构体检报告.md")] = "regenerated";
        return { code: o.gateFail ? 1 : 0, out: o.gateFail ? "✗ lint 未过" : "✓ 全部通过（500 项）" };
      }
      return null;
    });
  }
  const runOpts = (v, over) => Object.assign({
    root: "V", dir: DIR, steps: STEPS, now: NOW, recentDays: 7, round: 1,
    run: v.run, log: () => { }, fs: v.fx, ledger: { version: 1, rounds: [] }, probe: false
  }, over || {});

  /* A1：全部动作失败 ⇒ phase 必须是 failed（旧实现报 ok、退出码 0） */
  const v1 = dataRepo({ flowFail: true });
  const r1 = await CO.runRound(runOpts(v1, { focus: ["data"] }));
  chk("★ A1：全部动作失败 ⇒ phase=\"failed\" 且 stop=true（旧实现留 ok / 退出码 0）",
    r1.phase === "failed" && r1.stop === true &&
    r1.executed.length > 0 && r1.executed.every(x => x.status === "error"),
    r1.phase + " / " + JSON.stringify(r1.executed.map(x => x.status)));
  chk("★ A1：phase 的初值不是 \"ok\"（任何路径都必须显式派生）", !/phase: "ok"/.test(fsReal.readFileSync(P("src", "core", "loop_core.js"), "utf8")));

  /* A2：git 读不到 ⇒ 丢代码动作 + 禁止提交 */
  const v2 = dataRepo({ lintBad: true });
  const r2 = await CO.runRound(runOpts(v2, {
    probe: true,
    run: ((inner) => (cmd, args, opts) => {
      const sub = args && args[0] === "-c" ? args[2] : (args || [])[0];
      if (cmd === "git" && sub === "status") return { code: 128, out: "fatal: detected dubious ownership" };
      return inner(cmd, args, opts);
    })(v2.run),
    autoCommit: true
  }));
  chk("★ A2：git 读不到 ⇒ gitUsable=false、**丢弃全部 code/agent 动作**、不提交",
    r2.gitUsable === false && r2.droppedGitUnsafe.length > 0 && r2.git.committed === false,
    "dropped=" + JSON.stringify(r2.droppedGitUnsafe) + " phase=" + r2.phase);
  chk("★ A2：git 读不到时**一次 `git add` 都没发生**（不会把你的未提交工作卷进提交）",
    !v2.run.addedPaths() && !v2.run.calls.some(c => c.cmd === "git" && (c.args[0] === "-c" ? c.args[2] : c.args[0]) === "add"));

  /* A3：健康驱动动作，没有可重取的 health ⇒ 不执行；有 ⇒ 执行 */
  const healthWarn = { level: "warn", headline: "板块沿用旧份", items: [{ level: "warn", text: "板块资金流本次未取到（东财接口限流/改版）" }] };
  const v3 = dataRepo({});
  const r3 = await CO.runRound(runOpts(v3, { focus: ["data"], health: healthWarn }));
  chk("★ A3：没有 fetchHealth ⇒ 健康驱动动作被剔除、不执行（避免「必然判失败」）",
    r3.droppedFreshHealth.indexOf("data.chain-step") >= 0 &&
    !r3.executed.some(x => x.action === "data.chain-step" && x.status === "ok"),
    JSON.stringify(r3.droppedFreshHealth));
  const v3b = dataRepo({});
  const r3b = await CO.runRound(runOpts(v3b, {
    focus: ["data"], health: healthWarn, fetchHealth: async () => ({ level: "ok", headline: "正常", items: [] })
  }));
  chk("★ A3：给了可重取的 health ⇒ 健康驱动动作被执行，且 healthRefreshed=true",
    r3b.healthRefreshed === true && r3b.executed.some(x => x.action === "data.chain-step" && x.status === "ok"),
    "refreshed=" + r3b.healthRefreshed + " exec=" + JSON.stringify(r3b.executed.map(x => x.action + ":" + x.status)));

  /* A5：提交清单必须在门禁跑完之后再取 */
  const v5 = dataRepo({ gateWritesReport: true, products: true });
  /* 让 agent 动作改一个文件（模拟外部 agent 改代码），再让门禁额外写一个报告 */
  const r5 = await CO.runRound(runOpts(v5, {
    focus: ["data"], autoCommit: true, probe: false,
    run: ((inner) => (cmd, args, opts) => {
      if ((args || []).join(" ").indexOf("history_backfill.js") >= 0) {
        v5.fx._files["src/agent_touched.js"] = "// agent 改的";      /* 制造 code 改动 */
        v5.fx._files[HF("20260924")] = snap(0, 0, 4);
        return { code: 0, out: "[flow-gap] 已补齐" };
      }
      return inner(cmd, args, opts);
    })(v5.run)
  }));
  chk("★ A5：提交清单在**门禁跑完之后**重取 ⇒ 门禁自己写的报告也进了提交",
    r5.git.committed === true && Array.isArray(v5.run.addedPaths()) &&
    v5.run.addedPaths().some(p => /结构体检报告\.md$/.test(p)) &&
    v5.run.addedPaths().some(p => /agent_touched\.js$/.test(p)),
    "added=" + JSON.stringify(v5.run.addedPaths()));
  chk("★ A5：提交后门禁写的报告与 agent 改的文件都已入库，不再残留脏文件", (() => {
    const d = v5.run.dirtyNow();
    /* `data/loop_log.json` 仍会"脏"：台账是在**提交之后**写的（它是运行期状态、
     * 真实仓库里被 .gitignore 覆盖，所以不影响）。这里只看 A5 那两个文件。 */
    return !d.some(p => /结构体检报告/.test(p)) && !d.some(p => /agent_touched/.test(p));
  })(), JSON.stringify(v5.run.dirtyNow()));

  const vA3 = dataRepo({});
  const rA3 = await CO.runRound(runOpts(vA3, {
    health: healthWarn, fetchHealth: async () => null, autoCommit: true,
    run: ((inner) => (cmd, args, opts) => {
      if ((args || []).join(" ").indexOf("history_backfill.js") >= 0) {
        vA3.fx._files["src/agent_touched.js"] = "// agent 改的";
        vA3.fx._files[HF("20260924")] = snap(0, 0, 4);
        return { code: 0, out: "[flow-gap] 已补齐" };
      }
      return inner(cmd, args, opts);
    })(vA3.run)
  }));
  chk("★ A3 残留：健康面重取失败（返回 null）时，代码改动**没有被回滚**",
    rA3.git.reverted === false && rA3.dataUnverified === true &&
    (rA3.phase === "committed" || rA3.phase === "verified"),
    "phase=" + rA3.phase + " reverted=" + rA3.git.reverted + " dataUnverified=" + rA3.dataUnverified);
  chk("★ A3 残留：代码侧要通过全门才会走到这一步（verify 分档字段存在）",
    rA3.verify && rA3.verify.codeOk === true && rA3.verify.dataOk === false,
    "codeOk=" + (rA3.verify && rA3.verify.codeOk) + " dataOk=" + (rA3.verify && rA3.verify.dataOk));

  /* ★ A2 残留：git 轮首正常、动作后读不到 ⇒ 不许静默放过 */
  const vA2b = dataRepo({});
  let statusCalls = 0;
  const runA2b = (cmd, args, opts) => {
    const sub = args && args[0] === "-c" ? args[2] : (args || [])[0];
    if (cmd === "git" && sub === "status") {
      statusCalls++;
      if (statusCalls > 1) return { code: 128, out: "fatal: index.lock 存在" };
    }
    return vA2b.run(cmd, args, opts);
  };
  const rA2b = await CO.runRound(runOpts(vA2b, { focus: ["data"], autoCommit: true, run: runA2b }));
  chk("★ A2 残留：git 中途读不到 ⇒ 记 `unsafe`、needsHuman、**不提交**",
    rA2b.phase === "unsafe" && rA2b.needsHuman === true && rA2b.git.committed === false,
    "phase=" + rA2b.phase + " calls=" + statusCalls);
  chk("★ A2 残留：状态未知时仍然**跑了全门**（否则就是静默放过）",
    vA2b.run.calls.some(c => /npm run check/.test(c.cmd)));
  chk("★ A2 残留：unsafe 轮**一次 git add 都没发生**", !vA2b.run.addedPaths());

  /* A7：计划为空但有 blocker ⇒ blocked（不是收敛），且 stop 仍为真 */
  const v7 = dataRepo({});
  const r7 = await CO.runRound(runOpts(v7, { focus: ["data"], skip: ["data.flow-gap"] }));
  chk("★ A7：有 blocker 但无可用动作 ⇒ phase=\"blocked\"、converged=false、stop=true",
    r7.phase === "blocked" && r7.converged === false && r7.stop === true && r7.counts.blocker > 0,
    r7.phase + " blocker=" + r7.counts.blocker);
  const v7b = vcs({}, null);
  const r7b = await CO.runRound(runOpts(v7b, { steps: [], now: NOW, focus: [] }));
  chk("★ A7：真的没事可做时才叫 noop/converged", r7b.phase === "noop" && r7b.converged === true, r7b.phase);
  chk("★ A7：源码里 converged 必须同时要求无 blocker（不再只是 `plan.length===0`）",
    /converged = plan\.length === 0 && diag\.counts\.blocker === 0/.test(fsReal.readFileSync(P("src", "core", "loop_core.js"), "utf8")));

  /* A11：动作全部 deferred ⇒ deferred 且 stop（不再跑满 N 轮） */
  const v11 = dataRepo({ lintBad: true });
  const r11 = await CO.runRound(runOpts(v11, { focus: ["gate"], probe: true }));
  chk("★ A11：动作只 deferred（写基线未授权）⇒ phase=\"deferred\"、stop=true，不算成功",
    r11.phase === "deferred" && r11.stop === true &&
    r11.executed.some(x => x.status === "deferred") && !r11.executed.some(x => x.status === "ok"),
    r11.phase + " / " + JSON.stringify(r11.executed.map(x => x.status)));

  /* A13：损坏台账必须留证改名，不能静默当空台账被覆盖 */
  const v13 = vcs({});
  v13.fx._files[CO.ledgerPath(DIR)] = "{ 这不是 JSON";
  const led13 = CO.loadLedger(DIR, { fs: v13.fx });
  chk("★ A13：损坏台账被改名为 .corrupt-* 留证（不再静默丢失历史）",
    led13.rounds.length === 0 && !!led13.quarantined && /\.corrupt-/.test(led13.quarantined) &&
    v13.fx._files[CO.ledgerPath(DIR)] == null);
  chk("★ A13：正常台账正常读（回归）", CO.loadLedger(DIR, { fs: memFs([{ p: CO.ledgerPath(DIR), content: JSON.stringify({ version: 1, rounds: [{ n: 1 }] }) }]) }).rounds.length === 1);

  /* A14：台账写失败必须进结果 */
  const v14 = dataRepo({});
  const brokenFs = Object.assign({}, v14.fx, {
    writeFileSync: () => { throw new Error("磁盘满"); },
    renameSync: () => { throw new Error("磁盘满"); }
  });
  const r14 = await CO.runRound(runOpts(v14, { focus: ["data"], fs: brokenFs }));
  chk("★ A14：台账写失败 ⇒ result.ledger.ok=false 且带原因（`--json` 下也看得见）",
    r14.ledger && r14.ledger.ok === false && /磁盘满/.test(r14.ledger.error));
  const v14b = dataRepo({ mutate: true });
  const r14b = await CO.runRound(runOpts(v14b, { focus: ["data"] }));
  chk("A14：台账写成 ⇒ result.ledger.ok=true", r14b.ledger && r14b.ledger.ok === true);

  /* 台账保留上限 + .tmp 改名 */
  const lf = memFs([]);
  CO.saveLedger(DIR, { version: 1, rounds: new Array(CO.LEDGER_CAP + 30).fill(0).map((_, i) => ({ n: i + 1 })) }, { fs: lf });
  chk("★ 台账按上限截断（只留最近 " + CO.LEDGER_CAP + " 轮），先写 .tmp 再改名",
    CO.loadLedger(DIR, { fs: lf }).rounds.length === CO.LEDGER_CAP && lf._files[CO.ledgerPath(DIR) + ".tmp"] == null);

  /* A11：runLoop 命中 stop 即结束 */
  const vLoop = vcs({}, null);
  const outLoop = await CO.runLoop(runOpts(vLoop, { steps: [], now: NOW, focus: [], rounds: 5 }));
  chk("★ A11：runLoop 在 stop 轮提前结束（不做无用的后几轮）", outLoop.length === 1 && outLoop[0].stop === true, String(outLoop.length) + " 轮");

  /* =========================================================================
   * 12. CLI 表面（★ A12：取值也要进白名单；A17.6：人工命令要真的打印）
   * ======================================================================= */
  sec("12. CLI · 参数与取值的白名单，退出码说实话");
  const ex = (a) => {
    try { return { code: 0, out: execFileSync(process.execPath, [P("scripts", "loop.js")].concat(a), { cwd: ROOT, encoding: "utf8" }) }; }
    catch (e) { return { code: e.status == null ? 1 : e.status, out: String(e.stdout || "") + String(e.stderr || "") }; }
  };
  const badFlag = ex(["--autocommit"]);
  chk("★ 拼错的**参数**被拒绝（退出码 2）", badFlag.code === 2 && /不认识的参数/.test(badFlag.out));
  const badFocus = ex(["--once", "--dry", "--focus=dat"]);
  chk("★ A12：拼错的 `--focus` **取值**也被拒绝（旧实现会静默变成「收敛、退出 0」）",
    badFocus.code === 2 && /--focus 取值不认识/.test(badFocus.out), "exit " + badFocus.code);
  const badSkip = ex(["--once", "--dry", "--skip=nope.nothing"]);
  chk("★ A12：`--skip` 取值必须是已登记的动作 id", badSkip.code === 2 && /--skip 取值/.test(badSkip.out));
  const la = ex(["--list-actions"]);
  chk("`--list-actions` 列出全部动作 id，并标出「写基线 / 外部副作用」两道闸门",
    la.code === 0 && Object.keys(AC.ACTIONS).every(id => la.out.indexOf(id) >= 0) &&
    /--allow-baseline-update/.test(la.out) && /--allow-push/.test(la.out));
  const st = ex(["--status", "--dir=" + path.join(ROOT, "data")]);
  chk("`--status` 读台账（空也照跑，不崩）", st.code === 0 && /台账/.test(st.out));
  const hp = ex(["--help"]);
  chk("`--help` 写明退出码语义（含 4 blocked —— 不是收敛）", hp.code === 0 && /4 blocked/.test(hp.out));

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("套件自身抛错：" + (e && e.stack)); process.exit(1); });
