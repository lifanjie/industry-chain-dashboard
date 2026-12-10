#!/usr/bin/env node
/* =============================================================================
 * test_loop.js — Loop Engineering 的**观测 / 诊断 / 计划 / 动作白名单**（离线注入、< 1s）
 *
 * 姊妹套件 `test_loop_safety.js` 管跨层的安全不变量（git 事务 / 验证阶梯 / 整轮编排 / CLI）。
 * 两套共用 `_loop_fixtures.js` 的夹具与脚手架 —— **不是各抄一份**。
 *
 * 本套件守的四条：
 *   · 读不出来 ≠ 没有缺口（最危险的假绿）；
 *   · 18 条诊断规则**逐条**都能被触发（旧文档声称"逐条验"，实测只覆盖 5/16）；
 *   · 计划里 chain-step 之间**必须按 STEPS 下标排**（顺序错了不报错，只静默产错数据）；
 *   · 动作白名单的四道闸门：未登记拒执行、写基线默认不动、外部副作用默认不动、pending 不算成功。
 * ==========================================================================*/
"use strict";
const fsReal = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const P = (...a) => path.join(ROOT, ...a);
const F = require("./_loop_fixtures.js");
const { memFs, memRun, snap, STEPS, PROD, dayObs, CTX_OK, DIR, HF, NOW, DAY } = F;
const OB = require(P("src", "core", "loop_observe.js"));
const DG = require(P("src", "core", "loop_diag.js"));
const AC = require(P("src", "core", "loop_act.js"));
const H = F.makeHarness("Loop Engineering · 观测/诊断/计划/白名单");
const chk = H.chk, sec = H.sec;

(async () => {
  H.begin();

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
  const diagFiles = fsReal.readdirSync(P("src", "core")).filter(f => /^loop_diag.*\.js$/.test(f)).sort(), diagSrc = diagFiles.map(f => fsReal.readFileSync(P("src", "core", f), "utf8")).join("\n");   /* ★ N131：扫**所有** `loop_diag*.js` —— 拆出去的动作面（`loop_diag_actions.js`）也得进这张跨表不变量的扫描面，否则它会静默缩小（N126 的教训） */
  const used = Array.from(new Set((diagSrc.match(/(?:action:\s*|push\(\s*)"([^"]+)"/g) || [])
    .map(s => s.replace(/.*"([^"]+)".*/, "$1")).filter(id => /^(data|fixer|agent)\./.test(id))));
  chk("★ 跨表不变量：规则引用的**每一个**动作 id 都在白名单里（扫描面 = 每个 `loop_diag*.js`；覆盖面 <2 个文件即判失败 ⇒ 不许空转）", diagFiles.length >= 2 && used.length >= 5 && used.every(id => AC.isRegistered(id)), used.join(",") + " ｜ 扫了 " + diagFiles.join("、"));

  /* 逐条触发：19 条规则各一个夹具，断言该 id 出现在诊断里 */
  const gapRecent = [{ date: "20260925", rows: 4, missing: 2, carried: 0 }];
  const RULE_CASES = [
    ["flow.missing-recent", dayObs({ flow: Object.assign(dayObs().flow, { gaps: gapRecent }) })],
    ["flow.missing-old", dayObs({ flow: Object.assign(dayObs().flow, { gaps: [{ date: "20260101", rows: 4, missing: 3, carried: 0 }] }) })],
    ["flow.carried", dayObs({ flow: Object.assign(dayObs().flow, { latest: { date: "20260925", rows: 100, missing: 0, carried: 60, flowSources: { none: 60 } } }) })],
    ["flow.coverage", dayObs({ flow: Object.assign(dayObs().flow, { maxRows: 100, latest: { date: "20260925", rows: 10, missing: 0, carried: 0 } }) })],
    ["flow.unreadable", dayObs({ flow: Object.assign(dayObs().flow, { errors: [{ date: "20260924", error: "boom" }] }) })],
    /* ★ N34：整天没有存档（判据来自 N33 的 `trading_days.coverage`） */
    ["flow.archive-missing", dayObs({ history: Object.assign({}, dayObs().history, { coverage: { days: 3, trading: 3, covered: 2, missing: ["20260924"], beyond: 0, nonTrade: 1 } }) })],
    ["chain.product-missing", dayObs({ products: Object.assign(dayObs().products, { missing: ["bars"] }) })],
    ["chain.product-stale", dayObs({ products: (() => { const p = dayObs().products; p.items = p.items.map(x => x.key === "sectors" ? Object.assign({}, x, { ageDays: 5 }) : x); p.stale = ["sectors"]; return p; })() })],
    ["chain.product-ancient", dayObs({ products: (() => { const p = dayObs().products; p.items = p.items.map(x => x.key === "sectors" ? Object.assign({}, x, { ageDays: 9 }) : x); return p; })() })],
    ["chain.step-lag", dayObs({ products: (() => { const p = dayObs().products; p.items = p.items.map(x => x.key === "sectors" ? Object.assign({}, x, { lagDays: 4 }) : x); p.lagging = ["sectors"]; return p; })() })],
    ["health.error", dayObs({ health: { level: "error", headline: "坏了", items: [{ level: "error", text: "日线缓存 9 天未更新" }] } })],
    ["health.warn", dayObs({ health: { level: "warn", headline: "留意", items: [{ level: "warn", text: "板块资金流本次未取到（东财接口限流/改版）" }] } })],
    ["health.unobserved", dayObs({ health: null })],
    ["gate.red", dayObs(), { gates: { ok: false, violations: [{ rule: "layers", msg: "结构门禁未过" }] } }],
    ["git.dirty", dayObs(), { gates: { ok: true, violations: [] }, git: { ok: true, dirty: true, files: ["a.js"] } }],
    ["repo.clean", dayObs(), CTX_OK],
    /* ★ N199：服务进程比源码旧 ⇒ warn（事实来自 `obs.server`，读 <数据根>/server_started.json 比 mtime） */
    ["server.stale", dayObs({ server: { started: true, at: "2026-09-29T00:34:06.000Z", pid: 106660, newestMs: Date.parse("2026-09-29T05:52:00.000Z"), newer: 3, stale: true } })],
    ["picks.dossier", dayObs(), Object.assign({}, CTX_OK, { withPicks: true })], ["ledger.stale-trading", dayObs(), Object.assign({}, CTX_OK, { withPicks: false, ledger: { rounds: [{ n: 1, at: "2026-09-23T02:00:00Z" }] }, tradingDates: ["2026-09-24", "2026-09-25"], calendarLast: "20260925" })]   /* ★ N295：日历 + 台账最近一轮 + 固定钟（`dayObs().now` = 2026-09-27）⇒ 09-24/09-25 都已走完 ⇒ 必报 */
  ];
  const missingRules = [];
  RULE_CASES.forEach(([id, obs, ctx]) => {
    const got = DG.diagnose(obs, ctx || Object.assign({}, CTX_OK, { withPicks: false })).issues.map(i => i.id);
    if (got.indexOf(id) < 0) missingRules.push(id);
  });
  chk("★ 19 条规则**逐条**都能被触发（夹具驱动，不是只看表里有名字）", RULE_CASES.length === 19 && missingRules.length === 0, "未触发：" + (missingRules.join("、") || "无"));
  chk("规则表条数 = 19（加规则要同时加覆盖用例）", DG.RULES.length === 19, String(DG.RULES.length));
  chk("★ N199 负向（守卫不许空转）：服务**刚起过**（源码都更旧）⇒ `server.stale` **不许**报", !DG.diagnose(dayObs({ server: { started: true, at: new Date(Date.now() + 3600e3).toISOString(), newer: 0, stale: false } }), CTX_OK).issues.some(i => i.id === "server.stale")); chk("★ N295 负向：`ledger.stale-trading` **不许空转** —— 最近一轮**就在日历最末那天**跑过 ⇒ 不报；空台账（`rounds: []`）⇒ 不报；日历给 `null`（判不了）⇒ 不报", !DG.diagnose(dayObs(), Object.assign({}, CTX_OK, { ledger: { rounds: [{ n: 1, at: "2026-09-25T02:00:00Z" }] }, tradingDates: ["2026-09-24", "2026-09-25"], calendarLast: "20260925" })).issues.some(i => i.id === "ledger.stale-trading") && !DG.diagnose(dayObs(), CTX_OK).issues.some(i => i.id === "ledger.stale-trading") && !DG.diagnose(dayObs(), Object.assign({}, CTX_OK, { ledger: { rounds: [{ n: 1, at: "2026-09-23T02:00:00Z" }] }, tradingDates: null, calendarLast: null })).issues.some(i => i.id === "ledger.stale-trading"));
  chk("★ N200：`scanServer` 排除 `loop_*.js`（否则改环路自己的代码就误报「服务旧代码」—— 本机实测过）", /\/\^loop_\//.test(fsReal.readFileSync(P("src", "core", "loop_observe.js"), "utf8")));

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
    return d.issues.filter(i => i.id === "flow.missing-old")[0].actions.length === 0; })());

  /* ---------------- 5. 违例 → 修复器映射 ---------------- */
  sec("5. 诊断 · 门禁违例到确定性修复器的映射");
  chk("壳缓存违例 ⇒ ★N108：**没开闸**只发 record（bump 单独跑注定被回滚）；**开了闸**才发 bump、且与 record **成对**", (() => { const v = [{ rule: "constraints", msg: "约束门未过：[壳缓存] 壳文件内容变了但 public/sw.js 的 CACHE 仍是 dsh-shell-v62：先升 CACHE，再跑 --update" }]; return JSON.stringify(DG.gateActions(v, {}).map(a => a.action)) === '["fixer.baseline-record"]' && JSON.stringify(DG.gateActions(v, { allowBaselineUpdate: true }).map(a => a.action)) === '["fixer.shell-cache-bump","fixer.baseline-record"]'; })());
  chk("roadmap 体量违例 ⇒ fixer.roadmap-archive", DG.gateActions([{ rule: "constraints", msg: "约束门未过：[roadmap 体量] 主文件超限" }])[0].action === "fixer.roadmap-archive");
  chk("门禁棘轮违例 ⇒ fixer.baseline-record（且它写基线）", (() => {
    const a = DG.gateActions([{ rule: "constraints", msg: "约束门未过：[门禁棘轮] 断言站点下降" }])[0];
    return a.action === "fixer.baseline-record" && AC.writesBaseline({ action: a.action, args: a.args }) === true;
  })());
  chk("语义类违例 ⇒ agent.dossier（不硬修）", DG.gateActions([{ rule: "data-paths", msg: "写了项目根的数据文件" }])[0].action === "agent.dossier");
  chk("同一条违例只映射一次（去重）", (() => { const v = [{ rule: "constraints", msg: "[壳缓存] 先升 CACHE a" }, { rule: "constraints", msg: "[壳缓存] 先升 CACHE b" }]; return JSON.stringify(DG.gateActions(v, { allowBaselineUpdate: true }).map(a => a.action)) === '["fixer.shell-cache-bump","fixer.baseline-record"]'; })());
  chk("板块沿用旧份 ⇒ 重跑 sectors 一步", DG.healthActions({ health: { items: [{ level: "warn", text: "板块资金流本次未取到（东财接口限流/改版），排行沿用 2026-09-19 的数据" }] } }).some(a => a.action === "data.chain-step" && a.args.step === "sectors"));

  /* ---------------- 6. 自省 ---------------- */
  sec("6. 诊断 · 自省（连续 N 轮未消就升级，否则循环永远「成功」地做无用功）");
  chk("连续 3 轮命中 ⇒ 升级", DG.repeats({}, { ledger: { rounds: [{ issues: ["x"] }, { issues: ["x"] }, { issues: ["x"] }] } })[0].rounds === 3);
  chk("★ 负向：只连续 2 轮**不**升级", DG.repeats({}, { ledger: { rounds: [{ issues: ["x"] }, { issues: ["x"] }] } }).length === 0);
  chk("★ 中断即归零", DG.repeats({}, { ledger: { rounds: [{ issues: ["x"] }, { issues: ["x"] }, { issues: ["x"] }, { issues: [] }] } }).length === 0);
  chk("升级标记落在原 issue 上（escalated + repeated + **原等级 baseLevel**，否则读者会当成原生 warn）", (() => {
    const d = DG.diagnose(dayObs(), { gates: { ok: true, violations: [] }, git: { ok: true, dirty: false },
      ledger: { rounds: [{ issues: ["health.unobserved"] }, { issues: ["health.unobserved"] }, { issues: ["health.unobserved"] }] } });
    const i = d.issues.filter(x => x.id === "health.unobserved")[0];
    return i && i.escalated === true && i.repeated === 3 && i.level === "warn" && i.baseLevel === "info";
  })());
  /* ★ 下游脚本的接口（用户点名 2026-09-27）：`--json`/台账里的 `issueDetail` 由这个函数**唯一**产出 */
  const idf = DG.issueDetailOf([{ id: "a", focus: "gate", level: "info" }, { id: "b", focus: "data", level: "warn", baseLevel: "info", escalated: true, repeated: 4, actions: [{}] }]);
  chk("★ `issueDetailOf`：没升级的 `baseLevel===level`，升级的保留原等级，动作数如实",
    idf[0].baseLevel === "info" && idf[0].escalated === false && idf[0].repeated === 0 && idf[0].actions === 0 && idf[1].baseLevel === "info" && idf[1].level === "warn" && idf[1].escalated === true && idf[1].repeated === 4 && idf[1].actions === 1,
    JSON.stringify(idf));

  /* ---------------- 7. 计划 ---------------- */
  sec("7. 计划 · focus / skip / 去重 / ★ chain-step 必须按 STEPS 下标排");
  /* ⚠ 这两条断言必须带**非空守卫**：`[].every(...)` 恒真 —— 计划为空时它们会静默变绿（复核者抓到过）。
   *   注意 skip 那条不能写成"跳过之后还非空"：要断言的是"**基数非空 + 跳过的确实少了**"。 */
  const planData = DG.plan(d4.issues, { focus: ["data"] });
  chk("focus 过滤：只剩 data 类（且计划非空 ⇒ 断言不空转）", planData.length > 0 && planData.every(p => p.focus === "data"), planData.length + " 条");
  const planBase = DG.plan(d4.issues, {});
  const planSkip = DG.plan(d4.issues, { skip: ["data.flow-gap"] });
  chk("skip 过滤按动作 id 生效（基数非空 + 确实少了一条）",
    planBase.length > 0 && planBase.some(p => p.action === "data.flow-gap") &&
    planSkip.every(p => p.action !== "data.flow-gap") && planSkip.length < planBase.length,
    planBase.length + " → " + planSkip.length + " 条");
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
  /* ★ N126：扫描面 = **所有** `src/core/loop_git*.js`（只扫主文件 ⇒ 拆出去的字节**脱离红线扫描**；覆盖面另有断言）。 */
  const gitFiles = fsReal.readdirSync(P("src", "core")).filter(f => /^loop_git.*\.js$/.test(f)).sort(), gitSrc = gitFiles.map(f => fsReal.readFileSync(P("src", "core", f), "utf8")).join("\n");
  chk("每个动作都有 kind ∈ {data,code,agent} 与可读 title/run", Object.keys(AC.ACTIONS).every(id =>
    ["data", "code", "agent"].indexOf(AC.ACTIONS[id].kind) >= 0 && typeof AC.ACTIONS[id].title === "function" && typeof AC.ACTIONS[id].run === "function"));
  chk("★ 红线：源码里连 `--force`/`remote` 这类字面量都没有（`push` 只在 loop_git* 里禁），且扫描面覆盖**每个** `loop_git*.js`", (() => {
    const strip = t => String(t).replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n");
    const A = strip(actSrc), G = strip(gitSrc);
    /* loop_act 合法地用了 `["push"]` 当**副作用标签**（alerts 会真推送），所以那里只禁 git 形态；`loop_git*` 才真正执行 git。 */
    return gitFiles.length >= 2 && !/--force|["']remote["']|reset\s+--hard/.test(A) && !/["']push["']|["']remote["']|--force|reset\s+--hard/.test(G);
  })(), "扫了 " + gitFiles.join("、"));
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
  chk("★ A6：`defaultRunner` 会剔掉「把门禁改松」与「凭据类」环境变量（各 3 个，都不许传给子进程）", (() => {
    process.env.CONSTRAINTS_ALLOW_GATE_WEAKEN = "1"; process.env.DSH_HEALTH_PASS = "pw"; process.env.DSH_HEALTH_COOKIE = "dsh_sid=x";
    const env = AC.childEnv();
    delete process.env.CONSTRAINTS_ALLOW_GATE_WEAKEN; delete process.env.DSH_HEALTH_PASS; delete process.env.DSH_HEALTH_COOKIE;
    return AC.GATE_LOOSENING_ENV.length === 3 && AC.SECRET_ENV.length === 3 && env.CONSTRAINTS_ALLOW_GATE_WEAKEN === undefined && env.LINT_BASELINE_ALLOW_GROWTH === undefined && env.ASSERT_COUNTS_ALLOW_WEAKEN === undefined &&
      env.DSH_HEALTH_PASS === undefined && env.DSH_HEALTH_USER === undefined && env.DSH_HEALTH_COOKIE === undefined;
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

  H.done();
})().catch(e => { console.error("套件自身抛错：" + (e && e.stack)); process.exit(1); });
