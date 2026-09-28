#!/usr/bin/env node
/* =============================================================================
 * test_loop_report.js — Loop Engineering 的**读数诚实性**（第四套，2026-09-27 新开）
 *
 * 为什么另起一套：`test_loop_regressions.js` 已顶到 `lint.js` 对新文件的 **800 行硬上限**
 *   （实测 800/800，上一轮是压缩表头才塞进去的），而"运维读到的字不许比事实乐观"这一族断言
 *   与它原来的题材（实跑回归 N6/N7/N15–N23）不同 ⇒ 按关注点拆（与当初从 `test_loop_safety.js`
 *   拆出 regressions 同一个理由，见 `_loop_fixtures.js` 头部）。共享件仍是 `_loop_fixtures.js`。
 *
 * 本套守的两件事，都是**读数**问题（不是新能力）：
 *   N24 · `--status` 的「验证=」不许把"这一轮**根本没有可验的东西**"印成「通过」。
 *         实测台账第 20 轮：`deferred` + 动作 0，状态表却印 `验证=通过`（旧实现只有
 *         "verify 存在 ⇒ ok ? 通过 : 未过"，而 `verify.ok=true` 是因为阶梯 `applicable:false`
 *         —— 台账**没存**这个字段）。判据 = `loop_verify.ladder().applicable`，一路存进台账。
 *   N25 · 自省的**合成分支**（台账里连续 ≥3 轮、但**本轮恰好观测不到**那个 issue）也必须给动作。
 *         旧行为：只有配了 `--agent-cmd` 才有动作 ⇒ 没配时它是个**没有动作的 warn**，
 *         计划为空 ⇒ 整轮被报成「收敛」（实测 `loop.repeat:health.warn` 连续 5 轮那阵子就是这一格）。
 *         这和 R11「我修不了不许说成没事可做」是同一条纪律的两个面。
 *   N26 · 自省的「连续」按**观测到的轮次**数，不是按台账行数 —— `freshRequired` 类（判据只在健康面里）
 *         在"健康面取不到"的那一轮**缺席 = 不知道**，不是"好了"。实测生产台账：`health.warn` 第 16–20 轮
 *         连续命中 5 轮，第 21/22 轮取不到健康面 ⇒ 旧实现把它报成 **0 轮**（一次观测不到就清零 5 轮），
 *         于是 N22 的 `force` 门永远不生效、那个 28s 的强制重取会隔轮一直打。
 * ========================================================================== */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const P = (...a) => path.join(ROOT, ...a);
const F = require("./_loop_fixtures.js");
const DG = require(P("src", "core", "loop_diag.js"));
const V = require(P("src", "core", "loop_verify.js"));
const H = F.makeHarness("Loop Engineering · 读数诚实性（验证= 的第三格 / 自省的合成分支）");
const chk = H.chk, sec = H.sec;

(async () => {
H.begin();

sec("N24 · `验证=` 不许把「没有可验的东西」印成「通过」（判据 `ladder().applicable` 一路进台账）");
const lad = (over) => V.ladder(Object.assign({ need: "data", executed: [], diagBefore: { issues: [] }, diagAfter: { issues: [] }, obsBefore: null, obsAfter: null }, over || {}));
chk("★ N24：本轮无动作（need=none）⇒ `applicable=false` 而 `ok=true` —— 正是旧实现印「通过」的那一格",
  V.ladder({ need: "none" }).applicable === false && V.ladder({ need: "none" }).ok === true);
chk("★ N24：有计划但**一个动作都没成功**（动作 0）⇒ 同样 `applicable=false`", lad().applicable === false && lad().ok === true);
chk("★ N24 负向（守卫不许空转）：有成功的 data 动作 ⇒ `applicable=true`（这轮真的验过东西）",
  lad({ executed: [{ action: "data.chain-step", status: "ok", args: { step: "sectors" } }] }).applicable === true);
chk("★ N24：`loop_core` 真的把 `applicable` 写进台账（加了字段没人读 = 本仓点过名的「光打标没人读」）",
  /applicable: v\.applicable/.test(fs.readFileSync(P("src", "core", "loop_core.js"), "utf8")));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "looprep-"));
try {
  const d = path.join(tmp, "data"); fs.mkdirSync(d, { recursive: true });
  const row = (n, phase, verify) => ({ n: n, at: "2026-09-27T00:0" + n + ":00.000Z", phase: phase, issues: ["flow.missing-old"], issueDetail: [], executed: [], verify: verify, git: {} });
  fs.writeFileSync(path.join(d, "loop_log.json"), JSON.stringify({ version: 1, rounds: [
    row(1, "deferred", { ok: true, codeOk: true, dataOk: true, level: "none", applicable: false, checks: [] }),
    row(2, "failed", { ok: false, codeOk: true, dataOk: false, level: "data", checks: [] }),   /* 老台账：没有 applicable 字段 */
    row(3, "verified", { ok: true, codeOk: true, dataOk: true, level: "data", applicable: true, checks: [] })
  ] }), "utf8");
  const st = execFileSync(process.execPath, [P("scripts", "loop.js"), "--status", "--dir=" + d], { encoding: "utf8" });
  const line = (n) => st.split("\n").filter(l => new RegExp("^\\s+第\\s+" + n + " 轮").test(l))[0] || "";   /* ⚠ 锚在**表格行**：N58 之后 `--status` 顶部还有一行小结，也含「第 N 轮」 */
  chk("★ N24（端到端）：`--status` 把 `applicable=false` 的那轮印成 `验证=无需`（实测第 20 轮就是这一格）",
    /验证=无需/.test(line(1)), line(1).trim().slice(0, 90));
  chk("★ N24 负向：**老台账**（没存 `applicable`）不许被误判成「无需」—— 仍按 `ok` 印 `未过`",
    /验证=未过/.test(line(2)), line(2).trim().slice(0, 90));
  chk("N24：`applicable=true` 且 `ok` ⇒ 仍印 `通过`（三格都验到）", /验证=通过/.test(line(3)), line(3).trim().slice(0, 90));
} finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ } }

sec("N25 · 自省的合成分支（本轮观测不到那个 issue）也必须给动作，否则整轮会被报成「收敛」");
const repLed = (n) => ({ rounds: Array.from({ length: n }, () => ({ issues: ["health.warn"] })) });
const dSyn = DG.diagnose(F.dayObs({ health: null }), Object.assign({}, F.CTX_OK, { ledger: repLed(3) }));
const syn = dSyn.issues.filter(i => /^loop\.repeat:/.test(i.id))[0] || {};
chk("★ N25：`health.warn` 连续 3 轮 + 本轮健康面取不到 ⇒ 合成的 `loop.repeat:health.warn` 带动作，计划不再为空（不再「收敛」）",
  !!syn.id && (syn.actions || []).length > 0 && DG.plan(dSyn.issues, {}).length > 0,
  JSON.stringify(DG.plan(dSyn.issues, {}).map(p => p.action)) + " ｜ " + String(syn.id));
chk("★ N25 负向（守卫不许空转）：只连续 2 轮 ⇒ 不合成、也没有任何 `loop.repeat:*`",
  DG.diagnose(F.dayObs({ health: null }), Object.assign({}, F.CTX_OK, { ledger: repLed(2) })).issues.every(i => !/^loop\.repeat:/.test(i.id)));

sec("N26 · `freshRequired` 类的「连续」按观测到的轮次数 —— 一次观测不到不清零，不观测就照旧清零");
const W = ["health.warn"], U = ["health.unobserved"];
const rep = (rounds) => DG.repeats({}, { ledger: { rounds: rounds.map(issues => ({ issues: issues })) } }).map(x => x.id + "×" + x.rounds);
chk("★ N26：3 轮命中 + 2 轮取不到健康面 ⇒ 仍报 `health.warn×3`（生产台账第 16–20/21–22 轮的真实形状；旧实现报 0）",
  rep([W, W, W, U, U]).join() === "health.warn×3", JSON.stringify(rep([W, W, W, U, U])));
chk("★ N26 负向：3 轮命中 + 一轮**观测到了但没命中** ⇒ 照样归零（缺席 = 好了，不是「永不清零」）",
  rep([W, W, W, ["flow.missing-old"]]).length === 0, JSON.stringify(rep([W, W, W, ["flow.missing-old"]])));
chk("★ N26 负向：只 2 轮命中 + 观测不到 ⇒ 不够 3 轮，不升级（守卫不许空转）", rep([W, W, U]).length === 0);
chk("★ N26 负向：**非** `freshRequired` 的 id（`flow.missing-old`）夹着观测不到的一轮 ⇒ 照旧归零（桥接只给健康面判据）",
  rep([["flow.missing-old"], ["flow.missing-old"], ["flow.missing-old"], U]).length === 0);

sec("N27 · 自省只**计数**、不改规则给的等级（只有显式 `escalateOnRepeat` 的才抬；旧实现一律 info→warn）");
const led3 = (id) => ({ rounds: [1, 2, 3].map(() => ({ issues: [id] })) });
const lvlOf = (obs, id) => DG.diagnose(obs, Object.assign({}, F.CTX_OK, { ledger: led3(id) })).issues.filter(i => i.id === id)[0] || {};
const obsCarried = (() => { const o = F.dayObs(); o.flow.latest.carried = 3; o.flow.latest.rows = 3; o.flow.latest.nonTrade = true; return o; })();
const c27 = lvlOf(obsCarried, "flow.carried");
chk("★ N27：规则自己判 info、标题写着「正常，不是数据问题」的条目，连续 3 轮**仍是 info**（实测第 24 轮它被抬成 warn）",
  c27.level === "info" && !c27.escalated && c27.repeated === 3, "level=" + c27.level + " repeated=" + c27.repeated);
const i27 = lvlOf(F.dayObs({ flow: Object.assign({}, F.dayObs().flow, { gaps: [{ date: "20260925", rows: 929, missing: 1, carried: 0 }] }) }), "flow.missing-recent");
chk("★ N27：个别票缺口（info「无数据可补」）同理仍是 info；原生 warn（`flow.missing-old`）仍由规则自己定",
  i27.level === "info" && !i27.escalated && lvlOf(F.dayObs({ flow: Object.assign({}, F.dayObs().flow, { gaps: [{ date: "20260101", rows: 4, missing: 3, carried: 0 }] }) }), "flow.missing-old").level === "warn",
  "missing-recent=" + i27.level);
chk("★ N27 负向：显式声明 `escalateOnRepeat` 的 `health.unobserved` **照旧** info→warn（N16 的判据不许被这条改掉）",
  (() => { const h = lvlOf(F.dayObs({ health: null }), "health.unobserved"); return h.level === "warn" && h.escalated === true && h.baseLevel === "info" && h.repeated === 3; })());
chk("★ N27 负向：连续的事实不丢 —— 未升级的条目 `repeated` 仍记着，`repeats()` 仍返回它（`--status` 连续视图不空）",
  c27.repeated === 3 && DG.repeats({}, { ledger: led3("flow.carried") }).some(x => x.id === "flow.carried"));

sec("N28 · stdout 的「缺 N 天」口径错位 + 证据包（交给外部 agent 的那份）的两处硬伤");
const brf = DG.dossier(F.dayObs({ health: null }), DG.diagnose(F.dayObs({ health: null }), F.CTX_OK),
  { round: 9, git: { dirty: false, head: "abc12345", branch: "master" }, gates: { ok: true, violations: [] } });
chk("★ N28：证据包「历史存档」行是**计数**（旧实现把 `flow.dates` **数组**拼进去 ⇒ 印出 19 个日期再跟一个「天」）",
  /^- 历史存档：\d+ 天（/m.test(brf) && !/^- 历史存档：\d{8},/m.test(brf),
  (brf.split("\n").filter(l => /历史存档/.test(l))[0] || "").slice(0, 90));
chk("★ N28：证据包的「未观测」不许断言**没验证过的因果**（旧文案「（服务没跑）」—— 真实情况常常是没给 `--health-url`）",
  /数据健康：\*\*未观测\*\*（[^）]*没给 --health-url[^）]*）/.test(brf) && !/数据健康：\*\*未观测\*\*（服务没跑）/.test(brf));
const tmp28 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep28-"));
try {
  const d28 = path.join(tmp28, "data"); fs.mkdirSync(d28, { recursive: true });
  let out28 = "";
  try { out28 = execFileSync(process.execPath, [P("scripts", "loop.js"), "--once", "--dry", "--dir=" + d28], { encoding: "utf8" }); }
  catch (e) { out28 = String((e.stdout || "") + (e.stderr || "")); }
  const line28 = out28.split("\n").filter(l => /观测：存档/.test(l))[0] || "";
  chk("★ N28（端到端）：stdout 那行把**真正统计的东西**写清楚 —— `资金流缺口 N 天`（旧标签「缺 N 天」读起来像「存档缺日」，而它数的是有资金流缺口的存档日）",
    /资金流缺口 \d+ 天/.test(line28) && !/，缺 \d+ 天/.test(line28), line28.trim().slice(0, 110));
} finally { try { fs.rmSync(tmp28, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ } }

sec("N29 · 自省自己的产物（`loop.repeat:*`）不许再被自省 —— 否则套娃成 `loop.repeat:loop.repeat:*`");
const ledNest = { rounds: Array.from({ length: 8 }, () => ({ issues: ["health.unobserved", "loop.repeat:health.warn"] })) };
const obsH = F.dayObs({ health: { level: "warn", headline: "留意", items: [{ level: "warn", text: "板块资金流本次未取到" }] } });
const dNest = DG.diagnose(obsH, Object.assign({}, F.CTX_OK, { ledger: ledNest }));
chk("★ N29：基础 id 掉出 8 轮窗口、派生 id 还在窗口里 ⇒ 旧实现会合成 `loop.repeat:loop.repeat:health.warn`（离线实测可复现）",
  dNest.issues.every(i => !/^loop\.repeat:loop\.repeat:/.test(i.id)), JSON.stringify(dNest.issues.map(i => i.id)));
chk("★ N29：`repeats()` 也不许把派生 id 当「连续命中」返回（否则 `--status` 会报一条没有意义的套娃计数）",
  DG.repeats({}, { ledger: ledNest }).every(x => !/^loop\.repeat:/.test(x.id)), JSON.stringify(DG.repeats({}, { ledger: ledNest })));
chk("★ N29 负向（守卫不许空转）：**合法**的合成（基础 id 本轮未命中但台账里连续 ≥3 轮）照旧给动作 —— N25 不许被这条改掉",
  dNest.issues.some(i => i.id === "loop.repeat:health.unobserved" && (i.actions || []).length > 0));

sec("N30 · 六个环路文件都是 0 行余量 ⇒ 拆出证据包渲染（调用点不变、零依赖、不许成环）");
const LB = require(P("src", "core", "loop_brief.js"));
const briefPath = P("src", "core", "loop_brief.js"), diagPath = P("src", "core", "loop_diag.js");
chk("★ N30：`DG.dossier` 与 `loop_brief.dossier` 是**同一个函数**（宿主再导出 ⇒ loop_core 与各套件的调用点一行都不用改）",
  DG.dossier === LB.dossier);
chk("★ N30：拆出来的模块**零依赖**、不许 require 回 `loop_diag`（本仓踩过：回 require 会成环、并静默拿到半成品 exports）",
  !/require\(/.test(fs.readFileSync(briefPath, "utf8")));
chk("★ N30：宿主已不再持有那段实现（拆分不许被**静默撤回**；行数预算由 `lint` 的 file-length 棘轮盯，测试里**不写死当时那个数**）",
  !/function dossier\(/.test(fs.readFileSync(diagPath, "utf8")),
  "loop_diag 现在 " + fs.readFileSync(diagPath, "utf8").split("\n").length + " 行");
chk("★ N30：搬迁不是改写 —— 渲染出来的四个小节都在（含 N28 修过的计数行）",
  (() => { const pk = LB.dossier(F.dayObs({ health: null }), DG.diagnose(F.dayObs({ health: null }), F.CTX_OK), { round: 1 }); return ["## 一、", "## 二、", "## 三、", "## 四、"].every(s => pk.indexOf(s) >= 0) && /- 历史存档：\d+ 天/.test(pk); })());

sec("N31 · 台账**形状**不对（JSON 合法、字段类型错）⇒ 最小骨架 + 报数 + 留证一次（旧行为：抛栈、退出码 3）");
const CO = require(P("src", "core", "loop_core.js"));
const LL = require(P("src", "core", "loop_ledger.js"));
const ledName31 = path.join(F.DIR, "loop_log.json");
const badLed31 = JSON.stringify({ version: 1, rounds: [{ n: 1, issues: "x" }, { n: 2, issues: ["flow.missing-old"], executed: "nope" }, { n: 3, issues: ["repo.clean"] }] });
const memBad31 = F.memFs([{ p: ledName31, content: badLed31 }]);
const loaded31 = LL.loadLedger(F.DIR, { fs: memBad31 });
chk("★ N31：形状不对的轮次换成最小骨架（`issues`/`executed` → `[]`）、好轮次原样保留，并报出 `badRounds`",
  loaded31.badRounds === 2 && Array.isArray(loaded31.rounds[0].issues) && loaded31.rounds[1].issues.length === 1 && loaded31.rounds[1].executed.length === 0 && loaded31.rounds[2].issues[0] === "repo.clean",
  "badRounds=" + loaded31.badRounds);
chk("★ N31：原件**留证一次**（`.shapes-bad`）—— 不许每轮都复制一堆同名副本",
  !!loaded31.shapeEvidence && !!memBad31._files[loaded31.shapeEvidence] && LL.loadLedger(F.DIR, { fs: memBad31 }).shapeEvidence === loaded31.shapeEvidence);
chk("★ N31：`repeats()` 在规范化后的台账上不再抛栈（旧实现 `(r.issues || []).forEach` ⇒ TypeError ⇒ 整轮 exit 3）",
  (() => { try { DG.repeats({}, { ledger: loaded31 }); return true; } catch (e) { return false; } })());
chk("★ N31 负向（守卫不许空转）：正常台账 ⇒ `badRounds=0`、不写留证文件",
  (() => { const ok = F.memFs([{ p: ledName31, content: JSON.stringify({ version: 1, rounds: [{ n: 1, issues: ["repo.clean"], executed: [] }] }) }]); const l = LL.loadLedger(F.DIR, { fs: ok }); return l.badRounds === 0 && !l.shapeEvidence; })());
chk("★ N31：宿主再导出（`loop_core.loadLedger === loop_ledger.loadLedger`、`LEDGER_CAP` 仍取自宿主）且新模块不许 require 回**宿主**（会成环；`fs`/`path` 是正常的）",
  CO.loadLedger === LL.loadLedger && CO.ledgerPath === LL.ledgerPath && CO.LEDGER_CAP === 200 && !/require\(["'][^"']*loop_core/.test(fs.readFileSync(P("src", "core", "loop_ledger.js"), "utf8")));
const tmp31 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep31-"));
try {
  const d31 = path.join(tmp31, "data"); fs.mkdirSync(d31, { recursive: true });
  fs.writeFileSync(path.join(d31, "loop_log.json"), badLed31, "utf8");
  let out31 = "", code31 = 0;
  try { out31 = execFileSync(process.execPath, [P("scripts", "loop.js"), "--status", "--dir=" + d31], { encoding: "utf8" }); }
  catch (e) { out31 = String((e.stdout || "") + (e.stderr || "")); code31 = e.status == null ? 1 : e.status; }
  chk("★ N31（端到端）：`--status` 遇到形状不对的台账 ⇒ **exit 0** 且把问题说出来（旧行为：TypeError 栈、退出码 3）",
    code31 === 0 && /形状不对/.test(out31) && /shapes-bad/.test(out31), "exit " + code31);
} finally { try { fs.rmSync(tmp31, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ } }

sec("N32 · 盲飞那条告警要说清**怎么点亮健康面**（否则运维只能看见一句「未观测到」）");
const TD = require(P("src", "shared", "trading_days.js"));
const AC = require(P("src", "core", "loop_act.js"));
const dH = DG.diagnose(F.dayObs({ health: null }), F.CTX_OK);
const hUn = dH.issues.filter(i => i.id === "health.unobserved")[0] || {};
chk("★ N32：标题与证据都给出点亮方式（环境变量 / 会话 cookie / 命令行旗标）",
  /DSH_HEALTH_USER/.test(hUn.title) && /--health-url/.test(hUn.title) && /DSH_HEALTH_PASS/.test(hUn.evidence) && /DSH_HEALTH_COOKIE/.test(hUn.evidence),
  String(hUn.title).slice(0, 90));
chk("★ N32：点名变量**不许漂移** —— 证据里出现的每个 `DSH_HEALTH_*` 都必须是 `loop_act.SECRET_ENV` 里真实存在的那几个（唯一真相源）",
  (() => { const named = Array.from(new Set((hUn.evidence + hUn.title).match(/DSH_HEALTH_[A-Z]+/g) || [])); return named.length >= 3 && named.every(n => AC.SECRET_ENV.indexOf(n) >= 0); })(),
  JSON.stringify(AC.SECRET_ENV));

sec("N33 · 交易日覆盖（唯一日历 = trading_days）：缺的交易日点名，日历外的**判不了不算缺**");
const trading = TD.dates().map(d => TD.ymd(d)).filter(d => TD.isTradingDay(d) === true);
const tail3 = trading.slice(-3);
const covFull = TD.coverage(tail3, "data"), covDrop = TD.coverage(tail3.slice(0, 2), "data"), covBeyond = TD.coverage(tail3.concat(["20990101"]), "data");
chk("★ N33：连续 3 个交易日都有存档 ⇒ `3/3`、`missing` 为空", covFull.covered === 3 && covFull.trading === 3 && covFull.missing.length === 0, JSON.stringify(covFull));
chk("★ N33：丢掉其中一个 ⇒ **点名**那一个（「存档 N 天」这个口径看不出来的正是这件事）", covDrop.missing.join() === tail3[2] && covDrop.covered === 2, JSON.stringify(covDrop.missing));
chk("★ N33（N12 的老纪律）：日历**判不了**的日子（`isTradingDay === null`）只计 `beyond`，**绝不算进 `missing`**",
  covBeyond.beyond === 1 && covBeyond.missing.length === 0, JSON.stringify({ beyond: covBeyond.beyond, missing: covBeyond.missing }));
const obsCov = F.dayObs(); obsCov.history = Object.assign({}, obsCov.history, { coverage: { days: 19, trading: 14, covered: 13, missing: ["20260924"], beyond: 3, nonTrade: 5 } });
const pkCov = LB.dossier(obsCov, DG.diagnose(obsCov, F.CTX_OK), { round: 1 });
chk("★ N33：证据包（交给 agent 的那份）带「交易日覆盖」行，缺的日子在行里点名",
  /- 交易日覆盖：13\/14，\*\*缺 20260924\*\*（另有 3 天在日历外、判不了）；非交易日快照 5 天/.test(pkCov),
  (pkCov.split("\n").filter(l => /交易日覆盖/.test(l))[0] || "").slice(0, 110));
const tmp33 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep33-"));
try {
  const d33 = path.join(tmp33, "data"); fs.mkdirSync(path.join(d33, "history"), { recursive: true });
  const cal = trading.slice(-26);                                                /* ≥ MIN_DAYS(20)：让伪造日历真的可用 */
  /* ⚠ 伪造日历必须与**真文件同格式**（`DATES_LONG` 里是 ISO `YYYY-MM-DD`）：混用紧凑格式会让
   *   `isTradingDay` 的三段比较按字符串比出"早于日历起点" ⇒ 全判 null（本轮踩过，见 roadmap §二百三十九）。 */
  fs.writeFileSync(path.join(d33, "daily_bars_long.js"), "const DATES_LONG = [" + cal.map(d => "\"" + TD.iso(d) + "\"").join(",") + "];\n", "utf8");
  const dropped = cal[10];
  cal.filter(d => d !== dropped).forEach(d => fs.writeFileSync(path.join(d33, "history", d + ".json"), JSON.stringify({ date: TD.iso(d), rows: 3, stocks: [] }), "utf8"));
  let out33 = "";
  try { out33 = execFileSync(process.execPath, [P("scripts", "loop.js"), "--once", "--dry", "--dir=" + d33], { encoding: "utf8" }); }
  catch (e) { out33 = String((e.stdout || "") + (e.stderr || "")); }
  const line33 = out33.split("\n").filter(l => /观测：存档/.test(l))[0] || "";
  chk("★ N33（端到端）：伪造日历 + 25 个存档日（故意缺 1 个交易日）⇒ stdout 那行报 `25/26（**缺 …）`",
    /交易日覆盖 25\/26（\*\*缺 \d{8}\*\*）/.test(line33), line33.trim().slice(0, 130));
} finally { try { fs.rmSync(tmp33, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ } }

sec("N34 · `flow.archive-missing`：整天缺一份存档要报出来（但日历判不了的日子不算缺、且不给自动动作）");
const covOf = (over) => ({ days: 20, trading: 15, covered: 14, missing: [], beyond: 0, nonTrade: 5, ...over });
const d34miss = DG.diagnose(F.dayObs({ history: Object.assign({}, F.dayObs().history, { coverage: covOf({ missing: ["20260921"] }) }) }), F.CTX_OK);
const i34 = d34miss.issues.filter(i => i.id === "flow.archive-missing")[0];
chk("★ N34：有整天缺的交易日 ⇒ 报 warn（点名那几天），并说明后果是「多日对比/`Signals.flowStreak` **静默跳过**」",
  !!i34 && i34.level === "warn" && /20260921/.test(i34.evidence) && /静默跳过/.test(i34.evidence), i34 && i34.title);
chk("★ N34：**没有自动动作**（快照只能当天抓、无法追溯重建 ⇒ R6 的老纪律：不给动作只留证）",
  !!i34 && i34.actions.length === 0);
chk("★ N34 负向（N12 的纪律）：只有「日历判不了」的日子（`beyond>0`、`missing` 为空）⇒ **不许**报缺",
  DG.diagnose(F.dayObs({ history: Object.assign({}, F.dayObs().history, { coverage: covOf({ beyond: 3 }) }) }), F.CTX_OK).issues.every(i => i.id !== "flow.archive-missing"));
chk("★ N34 负向：观测里根本没有 coverage（老夹具 / 别的调用方）⇒ 不许误报", DG.diagnose(F.dayObs(), F.CTX_OK).issues.every(i => i.id !== "flow.archive-missing"));

sec("N36 · `--agent-cmd` 里的证据包路径：含空格时旧实现切成 4 段 argv，而退出码仍是 0 ⇒ 静默错参");
const ABA = require(P("src", "core", "loop_brief.js")).agentBriefArg;
const AC36 = require(P("src", "core", "loop_act.js"));
chk("★ N36：路径含空白 ⇒ 加引号（`cmd.exe` 与 `sh` 都认）",
  ABA("node rec.js {brief}", "C:\\a b\\r1.md").cmd === 'node rec.js "C:\\a b\\r1.md"', ABA("node rec.js {brief}", "C:\\a b\\r1.md").cmd);
chk("★ N36：不需要引号时**不许乱加**（argv 里出现多余引号同样会错参）", ABA("node rec.js {brief}", "C:\\ab\\r1.md").cmd === "node rec.js C:\\ab\\r1.md");
chk("★ N36：用户**自己**包了引号 ⇒ 不再加第二层（否则变双重引号）", ABA('node rec.js "{brief}"', "C:\\a b\\r1.md").cmd === 'node rec.js "C:\\a b\\r1.md"');
chk("★ N36：模板里没写 `{brief}` ⇒ 追加在末尾（且同样加引号）", ABA("node rec.js", "C:\\a b\\r1.md").cmd === 'node rec.js "C:\\a b\\r1.md"');
chk("★ N36：路径含 `\"` 这种没法安全拼的 ⇒ **拒绝执行**（宁可报错，不许静默错参）", String(ABA("node {brief}", 'C:\\a"b.md').error || "").indexOf("双引号") >= 0);
chk("★ N36（端到端，真 spawn）：recorder 打印自己的 argv ⇒ brief 路径是**一个**参数（旧实现是 4 段）",
  (() => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "looprep36-"));
    try {
      const d36 = path.join(tmp, "data dir with space"); fs.mkdirSync(d36, { recursive: true });
      const rec = path.join(d36, "rec.js"); fs.writeFileSync(rec, "console.log(JSON.stringify(process.argv.slice(2)))", "utf8");
      const brief = path.join(d36, "round-1.md"); fs.writeFileSync(brief, "# b", "utf8");
      const r = AC36.executeOne({ action: "agent.dossier", args: { topic: "t" } },
        { root: ROOT, dir: d36, run: AC36.defaultRunner, log: () => { }, agentCmd: "node \"" + rec + "\" {brief}", brief: brief, round: 1 });
      const argv = JSON.parse(String(r.detail).replace(/^agent exit \d+；/, "").trim());
      return r.status === "ok" && argv.length === 1 && argv[0] === brief;
    } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ } }
  })());

sec("N37 · 每个动作会跑的命令 + 打印的人工命令，都要指向**真实存在**的脚本与 npm script（重构最容易把它搬到别处）");
const PKG37 = require(P("package.json"));
const checkCmds = (src, cmd) => {
  const bad = [];
  (String(cmd).match(/[\w./-]+\.js/g) || []).forEach(p => { if (!fs.existsSync(path.join(ROOT, p))) bad.push(src + " → 脚本不存在：" + p); });
  (String(cmd).match(/npm run [a-z0-9:_-]+/g) || []).forEach(m => { const n = m.replace("npm run ", ""); if (!PKG37.scripts[n]) bad.push(src + " → npm script 不存在：" + n); });
  return bad;
};
const ITEMS37 = [
  { action: "data.flow-gap", args: { days: 7 } },
  { action: "data.chain-step", args: { step: "bars" } },
  { action: "data.chain-step", args: { step: "alerts", force: true } },      /* 顺带盖住带副作用那条人工命令 */
  { action: "fixer.shell-cache-bump", args: {} },
  { action: "fixer.roadmap-archive", args: { keep: 15 } },
  { action: "fixer.baseline-record", args: { which: "constraints", reason: "r" } },
  { action: "fixer.baseline-record", args: { which: "lint", reason: "r" } },
  { action: "fixer.baseline-record", args: { which: "assert", reason: "r" } },
  { action: "agent.dossier", args: { topic: "t" } }
];
chk("★ N37：这条守卫必须**覆盖全部已登记动作**（新增动作不补夹具 ⇒ 判失败，守卫不许空转）",
  Object.keys(AC.ACTIONS).every(id => ITEMS37.some(it => it.action === id)),
  "登记动作 " + Object.keys(AC.ACTIONS).length + " 个 / 夹具 " + new Set(ITEMS37.map(i => i.action)).size + " 个");
chk("★ N37 反面：检查器自己不许空转（喂假脚本、假 npm script 必须被抓）",
  checkCmds("x", "node scripts/__definitely_missing__.js").length > 0 && checkCmds("x", "npm run __definitely_missing__").length > 0);
const bad37 = (() => {
  const bad = [];
  ITEMS37.forEach(it => {
    const calls = [];
    const mem = F.memFs([{ p: path.join(ROOT, "public", "sw.js"), content: 'const CACHE = "dsh-shell-v62";' }]);
    const run = (cmd, args) => { calls.push([cmd].concat(args || []).join(" ")); return { code: 0, out: "" }; };
    try {
      AC.executeOne(it, { root: ROOT, dir: path.join(ROOT, "data"), run: run, log: () => { }, fs: mem,
        brief: path.join(ROOT, "data", "b.md"), agentCmd: "node rec.js {brief}",
        allowBaselineUpdate: true, allowPush: true, round: 1, budget: { leftMs: () => 999999 } });
    } catch (e) { bad.push(it.action + " → 抛错：" + e.message); }
    /* `agent.dossier` 的那条命令是**用户自己**给的字符串（不是循环持有的引用）⇒ 不核 */
    if (it.action !== "agent.dossier") calls.forEach(c => bad.push.apply(bad, checkCmds(it.action + "（会跑的）", c)));
    AC.manualCommands([it]).forEach(m => bad.push.apply(bad, checkCmds(it.action + "（人工命令）", m.cmd)));
  });
  return bad;
})();
chk("★ N37：所有动作的命令行 + 人工命令都指向真实脚本/npm script（重构搬走文件时这条会先响，而不是等它真被触发）",
  bad37.length === 0, bad37.join(" ｜ ").slice(0, 300));

sec("N38 · 17 条规则的 title/evidence/actions 在**命中**时不许抛 —— `diagnose` 的 safe() 会把抛错吞成「证据渲染失败」，而没有任何测试断言这件事");
const OB38 = require(P("src", "core", "loop_observe.js"));
const STEPS38 = require(P("src", "server", "close_chain.js")).STEPS;
const render = (obs, ctx) => {
  const out = { hits: [], bad: [] };
  DG.RULES.forEach(r => {
    let hit = false;
    try { hit = !!r.when(obs, ctx || F.CTX_OK); } catch (e) { out.bad.push(r.id + ".when → 抛错：" + e.message); }
    if (!hit) return;                                   /* ⚠ 生产里也是"只在命中时"才渲染（diagnose: if (!hit) return） */
    out.hits.push(r.id);
    ["title", "evidence"].forEach(k => {
      try { const v = String(r[k](obs, ctx || F.CTX_OK)); if (v.indexOf("渲染失败") >= 0) out.bad.push(r.id + "." + k + " → 渲染失败：" + v.slice(0, 60)); if (!v.trim()) out.bad.push(r.id + "." + k + " → 空串"); }
      catch (e) { out.bad.push(r.id + "." + k + " → 抛错：" + e.message); }
    });
    try { const a = r.actions(obs, ctx || F.CTX_OK); if (!Array.isArray(a)) out.bad.push(r.id + ".actions → 不是数组"); } catch (e) { out.bad.push(r.id + ".actions → 抛错：" + e.message); }
  });
  return out;
};
/* 三个"什么都坏"的 obs 合起来应当命中**全部 17 条**（互斥的几组分成不同变体） */
const gapNow = { date: "20260925", rows: 4, missing: 2, carried: 0 }, gapOld = { date: "20260101", rows: 4, missing: 3, carried: 0 };
const broken = (over) => F.dayObs(Object.assign({
  flow: Object.assign({}, F.dayObs().flow, { maxRows: 100, gaps: [gapNow, gapOld], errors: [{ date: "20260924", error: "boom" }],
    latest: { date: "20260925", rows: 10, missing: 0, carried: 9, flowSources: { none: 9 } } }),
  products: Object.assign({}, F.dayObs().products, { missing: ["bars"], stale: ["sectors"], lagging: ["sectors"],
    items: F.dayObs().products.items.map(x => Object.assign({}, x, { ageDays: 9 })) }),
  history: Object.assign({}, F.dayObs().history, { coverage: { days: 3, trading: 3, covered: 2, missing: ["20260924"], beyond: 0, nonTrade: 1 } }),
  health: { level: "error", headline: "坏了", items: [{ level: "error", text: "日线缓存 9 天未更新" }] }
}, over || {}));
const ctxRed = Object.assign({}, F.CTX_OK, { gates: { ok: false, violations: [{ rule: "layers", msg: "结构门禁未过" }] }, git: { ok: true, dirty: true, files: ["a.js"], head: "x", branch: "main" }, withPicks: true });
const r1 = render(broken(), ctxRed);
const r2 = render(broken({ health: { level: "warn", headline: "留意", items: [{ level: "warn", text: "板块资金流本次未取到" }] } }), ctxRed);
const r3 = render(broken({ flow: F.dayObs().flow, products: F.dayObs().products, history: F.dayObs().history, health: null }), Object.assign({}, F.CTX_OK, { withPicks: true }));
const hits = new Set([].concat(r1.hits, r2.hits, r3.hits));
let obs38 = null; try { obs38 = OB38.observe({ dir: path.join(ROOT, "data"), steps: STEPS38, now: Date.now(), recentDays: 7, days: 30 }, {}); } catch (e) { /* 真数据读不到就只跑夹具 */ }
const rReal = obs38 ? render(obs38) : { hits: [], bad: ["（真观测读不到）"] };
chk("★ N38：守卫**不许空转** —— 三个变体加起来必须命中全部 17 条规则",
  hits.size === DG.RULES.length, "命中 " + hits.size + "/" + DG.RULES.length + "，缺：" + DG.RULES.map(r => r.id).filter(id => !hits.has(id)).join("、"));
chk("★ N38：夹具路径上命中的规则，title/evidence/actions **一律不许抛错或渲染失败**（`safe()` 会把抛错吞成一句「证据渲染失败」）",
  r1.bad.concat(r2.bad, r3.bad).length === 0, r1.bad.concat(r2.bad, r3.bad).join(" ｜ ").slice(0, 300));
chk("★ N38：**真观测**上命中的那几条同样干净（真数据的形状与夹具不一样，这一格就是防「夹具绿、真数据炸」）",
  rReal.bad.length === 0, "真观测命中 " + rReal.hits.length + " 条 ｜ " + rReal.bad.join(" ｜ ").slice(0, 200));

sec("N39 · `assert_counts` 遇到红的套件要把**失败证据**打出来（R3 会按整棵树回滚 ⇒ 假红也毁活，得先能定位）");
const AC39 = require(P("scripts", "assert_counts.js"));
const src39 = fs.readFileSync(P("scripts", "assert_counts.js"), "utf8");
const ev1 = AC39.failEvidence("=== x ===\n  ✓ a\n  ✗ 断言 B 失败 ｜ 单次 3ms · 5 并发共 40ms\n  ✓ c\n✗ 失败 1 项", 1);
chk("★ N39：套件打印了 `✗` 行 ⇒ 直接把它摘出来（运维/循环一眼看到是哪条）",
  ev1.indexOf("断言 B 失败") >= 0 && ev1.indexOf("单次 3ms") >= 0, ev1.replace(/\n\s*/g, " ｜ ").slice(0, 120));
chk("★ N39：套件**没打印 ✗ 行**（崩了/自己抛错）⇒ 退到末尾几行，并说明是退的",
  (() => { const e = AC39.failEvidence("=== x ===\n  ✓ a\nError: boom\n    at f (x.js:1)", 1); return /没打印 ✗ 行/.test(e) && /Error: boom/.test(e); })());
chk("★ N39：守卫不许空转 —— 两种输入都必须给出**非空**证据（否则等于没打）",
  AC39.failEvidence("", 1).trim().length > 0 && ev1.trim().length > 0);
chk("★ N39：静态锁 —— 运行器**真的调用**了它（本仓踩过「函数写了没人调」，如 A17.6 的 manualCommands）",
  /failEvidence\(out, code\)/.test(src39));

sec("N40 · 循环 ↔ **真** `server.js`：账号登录换会话 / 错口令如实报且不重试 / 口令与 cookie 都不打印");
const httpMod = require("http");
const freePort = () => new Promise(res => { const s = httpMod.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
const postJson40 = (url, obj) => new Promise(res => {
  const b = JSON.stringify(obj);
  const rq = httpMod.request(url, { method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(b) } }, rs => {
    let t = ""; rs.on("data", d => { t += d; }); rs.on("end", () => res({ code: rs.statusCode, body: t }));
  });
  rq.on("error", e => res({ code: 0, body: String(e.message) }));
  rq.write(b); rq.end();
});
const get40 = (url, cookie) => new Promise(res => {
  const rq = httpMod.request(url, { method: "GET", headers: cookie ? { Cookie: cookie } : {} }, rs => { rs.resume(); rs.on("end", () => res(rs.statusCode)); });
  rq.on("error", () => res(0)); rq.end();
});
const PW40 = "OpsPass1234";
const tmp40 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep40-"));
let srv40 = null, outOk = "", outBad = "";
try {
  const port40 = await freePort();
  const base40 = "http://127.0.0.1:" + port40;
  srv40 = require("child_process").spawn(process.execPath, [P("server.js"), String(port40)],
    { cwd: ROOT, env: Object.assign({}, process.env, { DSH_DATA_DIR: path.join(tmp40, "data") }), stdio: "ignore" });
  let up40 = false;
  for (let i = 0; i < 40 && !up40; i++) { await new Promise(r => setTimeout(r, 250)); const c = await get40(base40 + "/api/health"); if (c === 401 || c === 200) up40 = true; }
  await postJson40(base40 + "/api/auth/register", { name: "ops", pass: PW40 });
  const loopRun = (env) => {
    try {
      return execFileSync(process.execPath, [P("scripts", "loop.js"), "--once", "--dry", "--health-url=" + base40 + "/api/health", "--dir=" + path.join(tmp40, "loopdata")],
        { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26, env: Object.assign({}, process.env, env) });
    } catch (e) { return String((e.stdout || "") + (e.stderr || "")); }
  };
  outOk = loopRun({ DSH_HEALTH_USER: "ops", DSH_HEALTH_PASS: PW40 });
  outBad = loopRun({ DSH_HEALTH_USER: "ops", DSH_HEALTH_PASS: "wrong-pass-xyz" });
} finally { try { if (srv40) srv40.kill(); } catch (e) { /* ignore */ } try { fs.rmSync(tmp40, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
chk("★ N40（端到端，真服务）：给对账号 ⇒ **健康面真的被观测到**（不是 401/未观测），并说明会话是换来的",
  /健康观测：(ok|warn|error) ·/.test(outOk) && /凭据登录成功/.test(outOk), (outOk.split("\n").filter(l => /健康观测|凭据/.test(l))[0] || "").trim().slice(0, 110));
chk("★ N40：口令与 cookie **都不许出现在输出里**（纪律：密码与 cookie 不进日志）",
  outOk.indexOf(PW40) < 0 && outBad.indexOf("wrong-pass-xyz") < 0 && !/dsh_sid=[0-9a-f]{8,}/.test(outOk));
chk("★ N40：给错口令 ⇒ 如实报「登录失败 + HTTP 401」且**不重试**（服务端按 IP 计失败次数），健康面老实记「未观测」",
  /凭据登录失败/.test(outBad) && /健康观测：取不到/.test(outBad) && /health\.unobserved/.test(outBad),
  (outBad.split("\n").filter(l => /健康观测|凭据/.test(l))[0] || "").trim().slice(0, 110));

sec("N41 · `--help` 必须覆盖**全部已接受参数**（本仓对文档清单的纪律：每一条都要对得上）");
const cliSrc = fs.readFileSync(P("scripts", "loop.js"), "utf8");
const knownFlags = ((cliSrc.match(/const KNOWN = \[([\s\S]*?)\];/) || [, ""])[1].match(/"--[a-z-]+"/g) || []).map(s => s.replace(/"/g, ""));
let helpOut = "";
try { helpOut = execFileSync(process.execPath, [P("scripts", "loop.js"), "--help"], { encoding: "utf8" }); }
catch (e) { helpOut = String((e.stdout || "") + (e.stderr || "")); }
/* ⚠ 只认**用法行**（行首就是 `--flag`），且只数**行首连续的旗标**（描述文字一开始就停）——
 *   否则会把帮助正文里提到别的工具的旗标（如 `… 加跑 test_picks --fast`）误判成"写了却不接受"（本轮踩过）。 */
const helpFlags = [];
helpOut.split("\n").forEach(l => {
  if (!/^\s+--/.test(l)) return;
  for (const tok of l.trim().split(/\s+/)) {
    if (tok.slice(0, 2) !== "--") break;
    const m = tok.match(/^--[a-z-]+/); if (m) helpFlags.push(m[0]);
  }
});
const undoc = knownFlags.filter(f => helpFlags.indexOf(f) < 0), ghost = helpFlags.filter(f => knownFlags.indexOf(f) < 0);
chk("★ N41：每条**已接受**的参数都写在 `--help` 里（实测踩过：`--quiet` 能用、帮助里找不到 ⇒ 运维看不见它）",
  undoc.length === 0, "未文档化：" + (undoc.join(" ") || "无"));
chk("★ N41 反面：`--help` 里**写着**的参数也必须真被接受（不许写着却拒收）", ghost.length === 0, "写了不吃：" + (ghost.join(" ") || "无"));
chk("★ N41：守卫不许空转 —— 两侧都必须非空且规模合理（≥20）", knownFlags.length >= 20 && helpFlags.length >= 20, "KNOWN " + knownFlags.length + " / help " + helpFlags.length);
chk("★ N41/N60：`--list-actions` 的标题不许把缺参数印成 `?`（清单视图要给它一份样例 args）；**`--list-actions --json` 必须真给 JSON**（此前 `--json` 被静默忽略 ⇒ 脚本拿不到白名单）",
  (() => { let la = "", lj = ""; try { la = execFileSync(process.execPath, [P("scripts", "loop.js"), "--list-actions"], { encoding: "utf8" }); } catch (e) { la = ""; }
    try { lj = execFileSync(process.execPath, [P("scripts", "loop.js"), "--list-actions", "--json"], { encoding: "utf8" }); } catch (e) { lj = ""; }
    let j = null; try { j = JSON.parse(lj); } catch (e) { j = null; }
    return la.indexOf("步骤 `?`") < 0 && /步骤 `<step>`/.test(la) && !!j && j.actions.length >= 6 && j.actions.some(a => a.writesBaseline === true) && j.actions.some(a => a.mayHaveSideEffects === true); })());

sec("N42 · 真台账的跨字段不变量：计划/执行/等级/phase 之间不许互相矛盾（读了 28 轮，全过）");
/* 文档 R10 列的 8 个 phase + CLI 侧的 `dry`（方案 §七 的两处清单合起来就是这 9 个） */
const PHASES42 = ["noop", "blocked", "deferred", "nochange", "unsafe", "failed", "verified", "committed", "dry"];
const ledgerRoundProblems = (r) => {
  const bad = [];
  if (!Array.isArray(r.plan) || !Array.isArray(r.executed)) bad.push("plan/executed 不是数组");
  else if (r.executed.length !== r.plan.length) bad.push("计划 " + r.plan.length + " 条、executed " + r.executed.length + " 条（做没做讲成了两个故事）");
  if (Array.isArray(r.issueDetail) && r.issueDetail.length !== (r.issues || []).length) bad.push("issues 与 issueDetail 条数不一致");
  if (r.counts && Array.isArray(r.issueDetail)) {
    const c = { blocker: 0, warn: 0, info: 0 }; r.issueDetail.forEach(i => { c[i.level] = (c[i.level] || 0) + 1; });
    if (c.blocker !== r.counts.blocker || c.warn !== r.counts.warn || c.info !== r.counts.info) bad.push("counts 与 issueDetail 的等级分布不一致：" + JSON.stringify(r.counts) + " vs " + JSON.stringify(c));
  }
  if (r.counts && r.unactionableBlockers != null && r.unactionableBlockers > r.counts.blocker) bad.push("unactionableBlockers > blocker 总数");
  if (PHASES42.indexOf(r.phase) < 0) bad.push("phase 不在文档列的取值里：" + r.phase);
  return bad;
};
chk("★ N42：检查器自己不许空转（喂一条**三处**自相矛盾的轮次必须逐条被抓）",
  ledgerRoundProblems({ plan: ["a", "b"], executed: ["a"], counts: { blocker: 1, warn: 0, info: 0 }, issueDetail: [{ level: "warn" }], issues: ["x"], phase: "nonsense" }).length >= 3,
  JSON.stringify(ledgerRoundProblems({ plan: ["a", "b"], executed: ["a"], counts: { blocker: 1, warn: 0, info: 0 }, issueDetail: [{ level: "warn" }], issues: ["x"], phase: "nonsense" })));
let led42 = null;
try { led42 = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "loop_log.json"), "utf8")); } catch (e) { /* 没有台账（新克隆 / CI）⇒ 这一格退化为"没得查" */ }
const probs42 = led42 ? led42.rounds.map(r => ({ n: r.n, bad: ledgerRoundProblems(r) })).filter(x => x.bad.length) : [];
chk("★ N42：真台账**每一轮**的 plan/executed/counts/phase 都自洽（本轮实测 28/28）",
  !!led42 && probs42.length === 0, led42 ? (probs42.map(x => "第" + x.n + "轮：" + x.bad.join("；")).join(" ｜ ").slice(0, 240)) : "（没有台账可查）");
chk("★ N42：守卫不许空转 —— 台账里必须有 ≥20 轮、且至少有 1 轮**有计划动作**（否则上面那条恒真）",
  !!led42 && led42.rounds.length >= 20 && led42.rounds.some(r => (r.plan || []).length > 0),
  led42 ? led42.rounds.length + " 轮 / " + led42.rounds.filter(r => (r.plan || []).length > 0).length + " 轮有计划" : "（没有台账）");

sec("N43 · 真 git 临时仓库上跑一轮「代码改动 + 门红」：树回起点，但 patch 里留着这一轮的活");
const tmp43 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep43-"));
let r43 = null; const calls43 = []; const repo43 = path.join(tmp43, "repo");
try {
  fs.mkdirSync(path.join(repo43, "public"), { recursive: true });
  fs.writeFileSync(path.join(repo43, "public", "sw.js"), 'const CACHE = "dsh-shell-v62";\n', "utf8");
  fs.writeFileSync(path.join(repo43, "fail.js"), "process.exit(1);\n", "utf8");
  /* ⚠ `fail.js` 必须在**第一次提交里**（未跟踪文件会让轮首 `git.dirty` 为真 ⇒ R2 会禁用代码动作 ✗）
   *   ⚠ `core.autocrlf=false`：否则回滚后行尾归一化会让"树已回起点"的断言飘 */
  execFileSync("git", ["-c", "core.autocrlf=false", "init", "-q"], { cwd: repo43 });
  execFileSync("git", ["config", "core.autocrlf", "false"], { cwd: repo43 });   /* ⚠ 必须写进**仓库本地**配置：循环自己的 git 调用不带 -c */
  execFileSync("git", ["add", "-A"], { cwd: repo43 });
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "-c", "core.autocrlf=false", "commit", "-qm", "init"], { cwd: repo43 });
  const run43 = (cmd, args, o) => {
    calls43.push(cmd + " " + (args || []).join(" "));
    /* 让**门禁探针**报一条"壳缓存"违例 ⇒ 诊断出 `gate.red` ⇒ 代码动作 `fixer.shell-cache-bump`；★ N108：bump 单独跑注定被回滚 ⇒ 只有开了 `--allow-baseline-update` 才发它（故这里显式开闸），并 `--skip` 掉配对的那半，把 R3 单独隔出来
     *   ⚠ 必须同时返回 **code:1**（探针有违例就是"没跑通"）：只给违例文本、code 仍是 0 的话 `gates.ok` 为真 ⇒ 规则根本不触发 */
    if (/lint\.js/.test((args || []).join(" "))) return { code: 1, out: "  - [壳缓存] 壳文件内容变了但 public/sw.js 的 CACHE 仍是 dsh-shell-v62：先升 CACHE，再跑 --update\n", ms: 1 };
    return AC.defaultRunner(cmd, args, o);
  };
  r43 = await CO.runRound({ root: repo43, dir: path.join(tmp43, "data"), steps: F.STEPS, now: F.NOW, recentDays: 7, round: 1,
    run: run43, log: () => { }, ledger: { version: 1, rounds: [] }, focus: ["gate"], allowBaselineUpdate: true, skip: ["fixer.baseline-record"], autoCommit: true, gateCmd: "node fail.js" });
} catch (e) { r43 = { error: String((e && e.message) || e) }; }
const patchPath43 = path.join(tmp43, "data", "loop_botched", "round-1.patch");
const patchTxt43 = fs.existsSync(patchPath43) ? fs.readFileSync(patchPath43, "utf8") : "";
let st43 = "";
try { st43 = execFileSync("git", ["status", "--porcelain"], { cwd: repo43, encoding: "utf8" }).trim(); } catch (e) { st43 = "（读不到）"; }
chk("★ N43（端到端，真 git）：代码动作成功 + 门红 ⇒ 树**照样回滚到起点**（R3 语义不变）",
  !!r43 && r43.phase === "failed" && r43.git && r43.git.reverted === true && st43 === "",
  "phase=" + (r43 && r43.phase) + " reverted=" + (r43 && r43.git && r43.git.reverted) + " 回滚后 status=" + JSON.stringify(st43.slice(0, 50)));
chk("★ N43：但这一轮的活**留下了副本**（patch 里有那次 CACHE 改动）—— 假红门不再等于「白干一轮」",
  !!r43 && !!r43.botched && r43.botched.ok === true && patchTxt43.indexOf("dsh-shell-v63") >= 0,
  "botched=" + JSON.stringify(r43 && r43.botched && { ok: r43.botched.ok, bytes: r43.botched.bytes }));
chk("★ N43：留证必须发生在回滚**之前**（命令序里 `git diff` 早于 `git reset`）",
  (() => { const d = calls43.findIndex(c => /^git diff/.test(c)), r = calls43.findIndex(c => /^git reset/.test(c)); return d >= 0 && r >= 0 && d < r; })(),
  calls43.filter(c => /^git (diff|reset|checkout)/.test(c)).join(" → "));
try { fs.rmSync(tmp43, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

sec("N44 · blocker 落在本轮 `--focus` 之外时单独点名（否则「没有可用动作」会被读成「循环修不了数据」）");
const tmp44 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep44-"));
/* ⚠ 夹具的诚实边界：这个根上**只有** `chain.product-missing`，但**整仓的门禁状态**会额外造出 `gate.red`
 *   （工作区里有超长热文件时 lint 就是红的 —— 本轮运维自己撞上过一次，见 roadmap §二百五十一）
 *   ⇒ 断言只问"**这条** blocker 有没有被点名"，绝不假设"全场只剩它一条"。 */
const cli44 = (focus, skip, extra) => {
  fs.mkdirSync(path.join(tmp44, "data"), { recursive: true });
  const args = [P("scripts", "loop.js"), "--once", "--dir=" + path.join(tmp44, "data")].concat(extra || ["--dry"]);
  if (focus) args.push("--focus=" + focus);
  if (skip) args.push("--skip=" + skip);
  /* spawnSync：非 0 退出**不抛**（N46 要读退出码） */
  const r = require("child_process").spawnSync(process.execPath, args, { encoding: "utf8" });
  return { code: r.status, out: String((r.stdout || "") + (r.stderr || "")) };
};
const R44gate = cli44("gate"), R44data = cli44("data"), R44none = cli44(""), R45skip = cli44("", "data.chain-step");
const out44gate = R44gate.out, out44data = R44data.out, out44none = R44none.out, out45skip = R45skip.out;
const line44 = (s, re) => (s.split("\n").filter(l => (re || /落在本轮/).test(l))[0] || "").trim();
chk("★ N44（端到端）：`--focus=gate` 而那条 data blocker 落在 focus 外 ⇒ 汇总**点名**它并给出出路",
  /落在本轮 `--focus=gate` \*\*之外\*\*/.test(out44gate) && /chain\.product-missing（data）/.test(out44gate) && /用对应的 --focus 再跑一轮/.test(out44gate),
  line44(out44gate).slice(0, 130) || "（没有这一行）");
chk("★ N44 负向：同一根上换成 `--focus=data`（它**在** focus 内）⇒ 这句里不许出现它（可以提到别的类，比如 `gate.red`）",
  !/chain\.product-missing/.test(line44(out44data)), "点名行=" + JSON.stringify(line44(out44data).slice(0, 110)));
chk("★ N44 负向：不给 `--focus`（= 全部）⇒ 整句都不出现（空 focus 数组会让 `indexOf<0` 把**所有** blocker 都算成「之外」）",
  !/落在本轮 `--focus=/.test(out44none), "点名行=" + JSON.stringify(line44(out44none)));

const idf45 = DG.issueDetailOf([{ id: "a", focus: "data", level: "blocker", actions: [{ action: "data.chain-step" }] }, { id: "b", focus: "data", level: "blocker", actions: [] }]);
chk("★ N45：`issueDetailOf` 发 `actionIds`（只给**条数**的话，下游分不清「本来没动作」与「动作被 `--skip` 排除」）",
  JSON.stringify(idf45.map(x => x.actionIds)) === '[["data.chain-step"],[]]' && idf45[0].actions === 1 && idf45[1].actions === 0, JSON.stringify(idf45.map(x => x.actionIds)));
const DET45 = [{ id: "b1", focus: "data", level: "blocker", actionIds: ["data.chain-step"] },
  { id: "b2", focus: "data", level: "blocker", actionIds: ["agent.dossier", "data.flow-gap"] },
  { id: "b3", focus: "data", level: "blocker", actionIds: [] },
  { id: "w1", focus: "data", level: "warn", actionIds: ["data.chain-step"] },
  { id: "g1", focus: "gate", level: "blocker", actionIds: ["data.chain-step"] }];
const sk45 = (o) => DG.skippedBlockers(DET45, o).map(x => x.id);
chk("★ N45：`skippedBlockers` 只报动作**一个不剩、全**被 `--skip` 排除的 blocker（部分跳过不影响计划 ⇒ 提它是噪音）",
  JSON.stringify(sk45({ skip: ["data.chain-step"], focus: ["data"] })) === '["b1"]' &&
  JSON.stringify(sk45({ skip: ["data.chain-step", "agent.dossier", "data.flow-gap"], focus: ["data"] })) === '["b1","b2"]' &&
  JSON.stringify(sk45({ skip: ["data.chain-step"] })) === '["b1","g1"]',                       /* 不给 focus = 全部类别都在范围内 */
  JSON.stringify(sk45({ skip: ["data.chain-step"], focus: ["data"] })) + " / " + JSON.stringify(sk45({ skip: ["data.chain-step", "agent.dossier", "data.flow-gap"], focus: ["data"] })) + " / 无 focus=" + JSON.stringify(sk45({ skip: ["data.chain-step"] })));
chk("★ N45 三条边界：没有动作的（`[]` / 缺字段）不提 · warn 不提 · 落在 `--focus` 外的不提（那是 N44 那行的事）· `--skip` 为空/不给都不提",
  sk45({ skip: ["data.chain-step"], focus: ["data"] }).join() === "b1" && sk45({ skip: [] }).length === 0 && sk45({}).length === 0 &&
  sk45({ skip: ["data.chain-step"], focus: ["gate"] }).join() === "g1" && DG.skippedBlockers([], { skip: ["data.chain-step"] }).length === 0,
  JSON.stringify({ focusData: sk45({ skip: ["data.chain-step"], focus: ["data"] }), 空skip: sk45({ skip: [] }), focusGate: sk45({ skip: ["data.chain-step"], focus: ["gate"] }) }));
chk("★ N45（端到端）：`--skip=data.chain-step`（该 blocker 的动作全在里面）⇒ 点名「被本轮 `--skip` 全部排除」并给出出路",
  /可用动作\*\*被本轮 `--skip` 全部排除\*\*/.test(out45skip) && /chain\.product-missing（动作 data\.chain-step）/.test(out45skip) && /去掉 `--skip`/.test(out45skip),
  line44(out45skip, /被本轮 `--skip`/).slice(0, 130) || "（没有这一行）");
chk("★ N45 负向：同一条命令**不给** `--skip` ⇒ 这句不出现（二者互为判据：只看单侧分不清「没印」与「没走到」）",
  !/被本轮 `--skip` 全部排除/.test(out44none), "点名行=" + JSON.stringify(line44(out44none, /--skip/)));

sec("N46 · `--dry` 的退出码：**计划为空 + 有 blocker ⇒ 4**（旧行为：dry 自己印着「这不是收敛」却退出 0）");
/* 为什么这条是运维级的：`--help` 与方案写着「4 = blocked」，而 `docs/deploy.md` 给的首发 systemd unit **就是** `--dry`
 * ⇒ systemd / 监控读的只有退出码。用 `--focus=data --skip=data.chain-step` 是**故意**的：它把 `gate.red`（整仓 lint
 * 红时才出现）连同数据动作一起挡在外面 ⇒ 这一轮"计划为空 + 有 blocker"与仓库状态**无关**（也因此**不**断言
 * `--focus=gate` 那条：lint 红时它有计划动作 ⇒ 0，绿时计划为空 ⇒ 4 —— 那是仓库状态，不是被测语义）。 */
const R46dry = cli44("data", "data.chain-step");
const R46real = cli44("data", "data.chain-step", []);                       /* 同根同参的**真跑**（不写 --dry）；计划为空 ⇒ 什么都不会执行 */
chk("★ N46（端到端）：`--dry` 遇到「计划为空 + 有 blocker」⇒ 退出码 **4**，且汇总说明这是 **dry 的预判**",
  R46dry.code === 4 && /没有可用动作/.test(R46dry.out) && /`--dry` 的\*\*预判\*\*/.test(R46dry.out),
  "exit " + R46dry.code);
chk("★ N46：与**真跑**同一个答案（同根同参 ⇒ 真跑记 `blocked`、exit 4）—— 证明 dry 的 4 不是自己乱报，两边不会各说各话",
  R46real.code === 4 && /记 `blocked`/.test(R46real.out), "真跑 exit " + R46real.code);
chk("★ N46 负向：dry 但计划**非空**（`--focus=data` 那条有 13 个动作）⇒ 仍然 0（dry 不执行 ⇒ 只有「计划为空」这一种情形可判定）",
  R44data.code === 0, "focus=data exit " + R44data.code);
try { fs.rmSync(tmp44, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

sec("N47 · `--status`：**回滚了但活留下了**要说清（只印「已回滚」会让人以为那一轮白干了）");
const tmp47 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep47-"));
const d47 = path.join(tmp47, "data"), botDir47 = path.join(d47, "loop_botched");
fs.mkdirSync(botDir47, { recursive: true });
const patch47 = path.join(botDir47, "round-1.patch");
fs.writeFileSync(patch47, "--- a/x\n+++ b/x\n", "utf8");
const gone47 = path.join(botDir47, "round-2.patch");                 /* 台账说有、磁盘上**故意**没有 */
const st47 = (dir) => { const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--status", "--dir=" + dir], { encoding: "utf8" }); return String((r.stdout || "") + (r.stderr || "")); };
const R47 = (over) => Object.assign({ at: "2026-09-27T00:00:00.000Z", phase: "failed", issues: [], executed: [],
  counts: { blocker: 0, warn: 0, info: 0 }, verify: null, ledger: { ok: true, error: null }, git: { reverted: true } }, over || {});
CO.saveLedger(d47, { version: 1, rounds: [
  R47({ n: 1, botched: { ok: true, dir: botDir47, patch: patch47, bytes: 185, untracked: 1 } }), R47({ n: 2, botched: { ok: true, dir: botDir47, patch: gone47, bytes: 0, untracked: 0 } }),
  R47({ n: 3, botched: { ok: false, error: "EACCES: 拒绝访问" } }), R47({ n: 4 })      /* 第 4 轮=老轮次：回滚了，但台账里没有留证记录 */
] }, {});
const out47 = st47(d47);
chk("★ N47（端到端）：留证成功的轮次报出 patch 名/字节/未跟踪数，并**真去磁盘看**它还在（打印可直接 `git apply` 的路径）",
  /有 3 轮在回滚前\*\*留了证\*\*（成功 2、失败 1）/.test(out47) &&
  /round-1\.patch（185 字节，另有 1 个未跟踪文件只列了名字）—— 文件\*\*还在\*\*/.test(out47) && out47.indexOf(patch47) >= 0,
  (out47.split("\n").filter(l => /round-1\.patch/.test(l))[0] || "（没有 round-1 那行）").trim().slice(0, 150));
chk("★ N47：台账说有、磁盘上**没有** ⇒ 必须说「文件已不在」（否则是替一个不存在的副本背书）",
  /round-2\.patch（0 字节）—— ⚠ \*\*文件已不在\*\*/.test(out47), (out47.split("\n").filter(l => /round-2/.test(l))[0] || "").trim().slice(0, 130));
chk("★ N47：留证**失败**的轮次单独点名（那一轮真的**没有副本**）",
  /留证\*\*失败\*\*：EACCES/.test(out47) && /没有副本\*\*，别当它还在/.test(out47),
  (out47.split("\n").filter(l => /留证\*\*失败\*\*/.test(l))[0] || "（没有失败那行）").trim().slice(0, 140));
chk("★ N47：表格那两行也要能一眼扫出来（`已回滚·有留证` / `回滚·留证失败`），而不是只印「已回滚」",
  /\*\*已回滚·有留证\*\*/.test(out47) && /\*\*回滚·留证失败\*\*/.test(out47));
chk("★ N47：老轮次（回滚了但没留证记录）单独说明 ⇒ 别让人去 `loop_botched/` 里找一个不存在的副本",
  /另有 1 轮 `已回滚`但\*\*没有留证记录\*\*/.test(out47), (out47.split("\n").filter(l => /另有/.test(l))[0] || "").trim().slice(0, 130));
const d47b = path.join(tmp47, "data-b");
fs.mkdirSync(d47b, { recursive: true });
CO.saveLedger(d47b, { version: 1, rounds: [R47({ n: 1, phase: "verified", git: { reverted: false, committed: true, sha: "0".repeat(40) } })] }, {});
const out47b = st47(d47b);
chk("★ N47 负向：没有任何留证记录 ⇒ 那三句都不出现（守卫不许空转：同一段代码在上面的台账里**全都出现过**）",
  !/留了证/.test(out47b) && !/没有留证记录/.test(out47b) && !/文件\*\*还在\*\*/.test(out47b), "out=" + JSON.stringify(out47b.split("\n").slice(-3).join(" | ").slice(0, 120)));
try { fs.rmSync(tmp47, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

sec("N48 · 清理报告要认识 `loop_botched/`（N47 让 `--status` 看得见它，清理报告这边一直是隐形的）");
const tmp48 = fs.mkdtempSync(path.join(os.tmpdir(), "loopbotched-"));
/* 夹具照 N17 的做法：把**真** `cleanup.js` 复制进临时目录（它的 `ROOT` 就是临时目录 ⇒ 绝不碰真仓库的 data/） */
fs.mkdirSync(path.join(tmp48, "scripts"), { recursive: true });
fs.copyFileSync(P("scripts", "cleanup.js"), path.join(tmp48, "scripts", "cleanup.js"));
const bd48 = path.join(tmp48, "data", "loop_botched");
fs.mkdirSync(bd48, { recursive: true });
fs.writeFileSync(path.join(bd48, "round-1.patch"), "--- a/x\n+++ b/x\n+" + "y".repeat(4000) + "\n", "utf8");
fs.writeFileSync(path.join(bd48, "round-1.json"), "{}", "utf8");
fs.writeFileSync(path.join(bd48, "round-9.patch"), "--- a/x\n", "utf8");   /* 故意**没有** .json ⇒ 数量不一致要报 */
const clean48 = (a, cwd) => {
  try { return { code: 0, out: execFileSync(process.execPath, ["scripts/cleanup.js"].concat(a || []), { cwd: cwd || tmp48, encoding: "utf8" }) }; }
  catch (e) { return { code: e.status == null ? 1 : e.status, out: String(e.stdout || "") + String(e.stderr || "") }; }
};
const out48 = clean48([]);
const line48 = (out) => (out.split("\n").filter(l => /loop_botched\//.test(l))[0] || "").trim();
chk("★ N48（端到端）：报告点名 `loop_botched/` 的 patch 数 / meta 数 / 体积 / 最新轮次，并说清「只报不删」",
  /2 个 patch \/ 1 个 meta \/ \d+\.\d\d MB（最新 round-9，0 天前）/.test(out48.out) && /只报不删（本项\*\*没有\*\*删除档位）/.test(out48.out),
  line48(out48.out).slice(0, 150) || "（报告里没有这一行）");
chk("★ N48：patch 与 meta **数量不一致**（写了一半）要报出来（不然读者以为两份都完整）",
  /patch 与 meta \*\*数量不一致\*\*/.test(out48.out));
chk("★ N48：说明「取回用 `git apply` + `--status` 也列它」，并点明它是**回滚前唯一的副本**",
  /回滚前唯一的一份副本/.test(out48.out) && /git apply/.test(out48.out) && /loop:status/.test(out48.out));
const ap48 = clean48(["--apply"]);
chk("★ N48（负向）：**`--apply` 也不许删它**（进了删除计划就是丢唯一副本）—— 报告照印、文件仍在、也不该出现在删除清单里",
  fs.existsSync(path.join(bd48, "round-1.patch")) && fs.existsSync(path.join(bd48, "round-9.patch")) && /loop_botched\//.test(ap48.out) &&
  !/^\s*·\s*\[.*loop_botched/m.test(ap48.out), "exit " + ap48.code + " / 删除清单里出现 loop_botched=" + /^\s*·\s*\[.*loop_botched/m.test(ap48.out));
const tmp48b = fs.mkdtempSync(path.join(os.tmpdir(), "loopbotched-b-"));
fs.mkdirSync(path.join(tmp48b, "scripts"), { recursive: true });
fs.copyFileSync(P("scripts", "cleanup.js"), path.join(tmp48b, "scripts", "cleanup.js"));
fs.mkdirSync(path.join(tmp48b, "data"), { recursive: true });
const out48b = clean48([], tmp48b).out;
chk("★ N48：目录不存在时**明说**（还没红过门），而不是印「0 个」让人以为是空的",
  /\*\*不存在\*\*（还没有轮次因门红回滚过）/.test(out48b), line48(out48b).slice(0, 120));
try { fs.rmSync(tmp48, { recursive: true, force: true }); fs.rmSync(tmp48b, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

sec("N49 · 台账视图的时钟：`at` 存的是 UTC ISO，旧输出连 `Z` 都切掉 ⇒ 看着就是本地时间（实测差 8 小时）");
const tmp49 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep49-")), d49 = path.join(tmp49, "data"); fs.mkdirSync(d49, { recursive: true });
const R49 = (over) => Object.assign({ phase: "deferred", issues: [], executed: [], counts: { blocker: 0, warn: 0, info: 0 }, ledger: { ok: true, error: null }, git: {} }, over || {});
CO.saveLedger(d49, { version: 1, rounds: [
  R49({ n: 1, at: "2026-09-27T00:00:00.000Z" }),      /* 一个**确定的瞬间**：本地是几点由跑测试的机器决定 */
  R49({ n: 2, at: "not-a-time" }), R49({ n: 3 })      /* 坏值 / 缺字段：都不许印成 NaN-NaN-NaN */
] }, {});
const out49 = (() => {
  const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--status", "--dir=" + d49], { encoding: "utf8" });
  return String((r.stdout || "") + (r.stderr || ""));
})();
const row49 = (out, n) => (out.split("\n").filter(l => new RegExp("第\\s*" + n + " 轮").test(l))[0] || "").trim();
const stamp49 = (row) => (/(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d[+-]\d\d:\d\d)/.exec(row) || [, ""])[1];
chk("★ N49（端到端）：`--status` 每行都带**显式 UTC 偏移**（旧输出是 `2026-09-27 00:00:00` 这种**没有钟**的写法）",
  /[+-]\d\d:\d\d$/.test(stamp49(row49(out49, 1))) && !/2026-09-27 00:00:00\s/.test(row49(out49, 1)),
  "第 1 轮行=" + JSON.stringify(row49(out49, 1).slice(0, 70)));
chk("★ N49：印出来的是**同一个瞬间**（`Date.parse(打印值) === Date.parse(台账的 at)`）—— 不是把 UTC 数字当本地、也不是凭空加 8 小时",
  Date.parse(stamp49(row49(out49, 1))) === Date.parse("2026-09-27T00:00:00.000Z"),
  "打印 " + stamp49(row49(out49, 1)) + " ⇒ " + Date.parse(stamp49(row49(out49, 1))) + " vs " + Date.parse("2026-09-27T00:00:00.000Z"));
chk("★ N49：标题里说明这是**哪个钟**（本地时间 + 台账存的是 UTC）",
  /下表的时间是\*\*本地时间\*\*、带 UTC 偏移/.test(out49) && /台账里存的是 UTC 的 ISO/.test(out49),
  (out49.split("\n").filter(l => /下表的时间是/.test(l))[0] || "").trim().slice(0, 120));
chk("★ N49（负向）：`at` 是坏值 / 缺字段 ⇒ **不许**印出 `NaN`（退化成 `—` 或原样），也不许因为一行坏就崩掉整个视图",
  !/NaN/.test(out49) && /第\s*2 轮/.test(out49) && /第\s*3 轮/.test(out49),
  "第 2 轮行=" + JSON.stringify(row49(out49, 2).slice(0, 60)) + " / 第 3 轮行=" + JSON.stringify(row49(out49, 3).slice(0, 60)));
try { fs.rmSync(tmp49, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

sec("N50 · 台账上限之后：轮号要**靠最大轮号**推进（旧实现 `rounds.length + 1` ⇒ 到顶后每轮都叫 201）");
const LL50 = require(P("src", "core", "loop_ledger.js"));
const cap50 = Array.from({ length: 200 }, (_, i) => ({ n: i + 2 }));       /* 到顶的台账：n = 2..201（最早的 1 已被裁掉） */
chk("★ N50：下一轮轮号 = **最大轮号 + 1**（不是 `length + 1`）—— 守卫不许空转：这个夹具上两者**必须不同**",
  LL50.nextRound([]) === 1 && LL50.nextRound([{ n: 1 }, { n: 7 }]) === 8 &&
  cap50.length + 1 !== LL50.nextRound(cap50) && LL50.nextRound(cap50) === 202,
  "nextRound(到顶夹具)=" + LL50.nextRound(cap50) + " vs 旧的 length+1=" + (cap50.length + 1));
chk("★ N50：坏 `n`（`normalizeRound` 不管它）不许把轮号毒成 `NaN` —— 非有限数忽略掉继续数",
  LL50.nextRound([{ n: "x" }, { n: 3 }, null, {}]) === 4 && isFinite(LL50.nextRound([{ n: null }])),
  "nextRound([{n:'x'},{n:3}])=" + LL50.nextRound([{ n: "x" }, { n: 3 }]));
const tmp50 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep50-"));
const d50 = path.join(tmp50, "data");
fs.mkdirSync(d50, { recursive: true });
CO.saveLedger(d50, { version: 1, rounds: cap50.map(x => Object.assign({ at: "2026-09-01T00:00:00.000Z", phase: "noop",
  issues: [], executed: [], counts: { blocker: 0, warn: 0, info: 0 }, verify: null, ledger: { ok: true, error: null }, git: {} }, x)) }, {});
const nums50 = [];
for (let i = 0; i < 2; i++) {
  const r50 = await CO.runRound({ root: ROOT, dir: d50, probe: false, focus: ["data"], skip: ["data.chain-step"], ledger: CO.loadLedger(d50, {}), log: () => { } });
  nums50.push(r50.n);
}
const n50 = CO.loadLedger(d50, {}).rounds.map(r => r.n);
const dup50 = n50.filter((n, i) => n50.indexOf(n) !== i);
chk("★ N50（端到端，到顶台账上真跑两轮）：轮号 202/203、台账仍是 200 轮、**零重复**（旧实现是 201/201、201 出现 3 次）",
  JSON.stringify(nums50) === "[202,203]" && n50.length === 200 && Math.max.apply(null, n50) === 203 && dup50.length === 0,
  "轮号 " + JSON.stringify(nums50) + " / 台账 " + n50.length + " 轮 / 末尾 " + JSON.stringify(n50.slice(-4)) + " / 重复 " + JSON.stringify(dup50));
try { fs.rmSync(tmp50, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

sec("N51 · 台账裁剪不许静默：`firstRound` 记进文件、`--status` 说明「最早的 1..N 轮已被裁掉」");
const LL51 = require(P("src", "core", "loop_ledger.js"));const tmp51 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep51-"));
const d51 = path.join(tmp51, "data");
const mk51 = (n) => ({ n: n, at: "2026-09-01T00:00:00.000Z", phase: "noop", issues: [], executed: [], counts: { blocker: 0, warn: 0, info: 0 }, verify: null, ledger: { ok: true, error: null }, git: {} });
const w51a = LL51.saveLedger(d51, { version: 1, rounds: [1, 2, 3, 4, 5].map(mk51) }, { cap: 3 });
const led51a = LL51.loadLedger(d51, {});
chk("★ N51：裁剪后 `firstRound` = **文件里现存最早的轮号**（写 5 轮/上限 3 ⇒ 3），且 `loadLedger` 原样读回",
  w51a.firstRound === 3 && led51a.firstRound === 3 && led51a.rounds.map(r => r.n).join(",") === "3,4,5",
  "write.firstRound=" + w51a.firstRound + " / load.firstRound=" + led51a.firstRound + " / 现存 " + led51a.rounds.map(r => r.n).join(","));
const w51b = LL51.saveLedger(d51, { version: 1, rounds: led51a.rounds.concat([mk51(6)]) }, { cap: 3 });
chk("★ N51：反复裁剪 ⇒ `firstRound` 单调且不重复计数（4）—— 故意**不记「裁掉多少轮」的累计数**，多轮循环里它必然数重",
  w51b.firstRound === 4 && LL51.loadLedger(d51, {}).firstRound === 4, "第二次 firstRound=" + w51b.firstRound);
chk("★ N51 负向：没到上限 ⇒ `firstRound` 就是第 1 轮（不许谎报「被裁过」）", (() => {
  const d = path.join(tmp51, "data-ok"); fs.mkdirSync(d, { recursive: true });
  const w = LL51.saveLedger(d, { version: 1, rounds: [mk51(1), mk51(2)] }, { cap: 3 });
  return w.firstRound === 1 && LL51.loadLedger(d, {}).firstRound === 1;
})());
const d51s = path.join(tmp51, "data-status");
fs.mkdirSync(d51s, { recursive: true });
fs.writeFileSync(path.join(d51s, "loop_log.json"), JSON.stringify({ version: 1, detailFrom: 6, rounds: [6, 7, 8, 9].map(mk51) }), "utf8");
const st51 = (dir) => { const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--status", "--dir=" + dir], { encoding: "utf8" }); return { code: r.status, out: String((r.stdout || "") + (r.stderr || "")) }; };
const out51 = st51(d51s);
chk("★ N51（端到端）：`--status` 说明「最早的 1..5 轮已被裁掉」并指出证据只剩 `loop_briefs/`（老台账没这字段也能看出来）",
  /共 4 轮，现存第 6 轮起（上限裁过）/.test(out51.out) && /最早的 1\.\.5 轮已被裁掉/.test(out51.out) && /loop_briefs\/round-N\.md/.test(out51.out) &&
  /--only=briefs/.test(out51.out), (out51.out.split("\n").filter(l => /上限裁过|已被裁掉/.test(l))[0] || "").trim().slice(0, 140));
const d51n = path.join(tmp51, "data-noTrim");
fs.mkdirSync(d51n, { recursive: true });
fs.writeFileSync(path.join(d51n, "loop_log.json"), JSON.stringify({ version: 1, firstRound: 1, rounds: [mk51(1)] }), "utf8");
chk("★ N51 负向：没被裁过的台账**一句都不许出现**（不空转、不吓人）", !/已被裁掉/.test(st51(d51n).out) && st51(d51n).code === 0);
const d51r = path.join(tmp51, "data-run");
fs.mkdirSync(d51r, { recursive: true });
LL51.saveLedger(d51r, { version: 1, rounds: [1, 2, 3].map(mk51) }, {});
const logs51 = [];
for (let i = 0; i < 2; i++) {
  await CO.runRound({ root: ROOT, dir: d51r, probe: false, focus: ["data"], skip: ["data.chain-step"], ledgerCap: 2, ledger: CO.loadLedger(d51r, {}), log: s => logs51.push(s) });
}
const trimmed51 = logs51.filter(s => /已被裁掉/.test(s));
chk("★ N51（端到端，进程内真跑两轮 / 上限注入 2）：轮次日志里要点名裁剪（**带上真实生效的上限**）、台账 `firstRound` 随之推进（4）",
  trimmed51.length === 2 && /已达上限 2 轮/.test(trimmed51[0]) && /最早的 1\.\.2 轮已被裁掉/.test(trimmed51[0]) &&
  /最早的 1\.\.3 轮已被裁掉/.test(trimmed51[1]) && CO.loadLedger(d51r, {}).firstRound === 4 && CO.loadLedger(d51r, {}).rounds.length === 2,
  "裁剪日志 " + JSON.stringify(trimmed51.map(s => s.trim().slice(0, 40))) + " / firstRound=" + CO.loadLedger(d51r, {}).firstRound);
try { fs.rmSync(tmp51, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

sec("N52 · 并发写台账：开工之后别人写过 ⇒ **不覆盖** + 本轮另存 `.conflict-<ts>` + `ledger.ok=false`");
const tmp52 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep52-")), d52 = path.join(tmp52, "data");
const mk52 = (n, at) => ({ n: n, at: at, phase: "noop", issues: [], executed: [], counts: { blocker: 0, warn: 0, info: 0 }, verify: null, ledger: { ok: true, error: null }, git: {} });
const LL52 = require(P("src", "core", "loop_ledger.js"));
const conf52 = (dir) => { try { return fs.readdirSync(dir).filter(f => /^loop_log\.json\.conflict-/.test(f)); } catch (e) { return []; } };
LL52.saveLedger(d52, { version: 1, rounds: [mk52(1, "T1")] }, {});
const stale52 = LL52.loadLedger(d52, {});                     /* 我们开工时读到的视图：只有第 1 轮 */
const w52a = LL52.saveLedger(d52, { version: 1, rounds: stale52.rounds.concat([mk52(2, "T2-ours")]) }, {});
chk("★ N52 负向（不许误报）：同一实例接着写下一轮 ⇒ 照旧 ok（内存那份 rounds 是我们自己 concat 出来的）", w52a.ok === true && conf52(d52).length === 0, "ok=" + w52a.ok + " / conflict " + JSON.stringify(conf52(d52)));
/* 并发：**另一个实例**在我们之后写了它的第 2 轮 —— 轮号**必然相同**（都基于同一份旧台账），只比轮号会漏 */
LL52.saveLedger(d52, { version: 1, rounds: LL52.loadLedger(d52, {}).rounds.concat([mk52(2, "T2-theirs")]) }, {});
const w52b = LL52.saveLedger(d52, { version: 1, rounds: stale52.rounds.concat([mk52(2, "T2-ours")]) }, {});
const rd52 = (p) => JSON.parse(fs.readFileSync(p, "utf8")).rounds.map(r => r.n + "@" + r.at);
const disk52 = rd52(path.join(d52, "loop_log.json")), side52 = w52b.conflict && fs.existsSync(w52b.conflict) ? rd52(w52b.conflict) : [];
chk("★ N52：并发 ⇒ `ok:false` + 点名「我们没见过的那一轮」 + **没覆盖对方**（盘上仍是 `T2-theirs`）+ 我们那轮另存（`T2-ours`）",
  w52b.ok === false && JSON.stringify(w52b.alien) === "[2]" && /没有覆盖/.test(w52b.error) && disk52.indexOf("2@T2-theirs") >= 0 && side52.indexOf("2@T2-ours") >= 0, "alien=" + JSON.stringify(w52b.alien) + " / 盘上 " + JSON.stringify(disk52) + " / 另存 " + JSON.stringify(side52));
chk("★ N52：判据是**轮次身份（轮号 + `at`）**不是轮号 —— 这个夹具两边轮号都是 2，只比轮号会漏", disk52.filter(x => /^2@/.test(x)).length === 2, JSON.stringify(disk52));
const d52b = path.join(tmp52, "data-multi"); fs.mkdirSync(d52b, { recursive: true });   /* 最像 `runLoop` 的路径：内存 rounds 增长 + 文件被裁剪 ⇒ 尤其不许误报 */
LL52.saveLedger(d52b, { version: 1, rounds: [1, 2, 3].map(n => mk52(n, "T" + n)) }, {});
const oks52 = [];
for (let i = 0; i < 2; i++) oks52.push((await CO.runRound({ root: ROOT, dir: d52b, probe: false, focus: ["data"], skip: ["data.chain-step"], ledgerCap: 3, ledger: CO.loadLedger(d52b, {}), log: () => { } })).ledger.ok);
chk("★ N52 负向（裁剪 + 多轮）：到顶后连跑两轮**都 ok:true**、不生成 conflict 文件（内存那份比盘上多的是我们自己写的）", JSON.stringify(oks52) === "[true,true]" && conf52(d52b).length === 0, "两轮 ledger.ok=" + JSON.stringify(oks52) + " / conflict " + JSON.stringify(conf52(d52b)));
const st52 = (dir) => { const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--status", "--dir=" + dir], { encoding: "utf8" }); return String((r.stdout || "") + (r.stderr || "")); };
chk("★ N52（端到端）：`--status` 报出并发留证（否则那份记录等于不存在）", /并发留证/.test(st52(d52)) && /conflict-/.test(st52(d52)), (st52(d52).split("\n").filter(l => /并发留证/.test(l))[0] || "").trim().slice(0, 90));
chk("★ N52 负向：没有并发留证 ⇒ 这句不出现（不吓人）", !/并发留证/.test(st52(d52b)));
try { fs.rmSync(tmp52, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

sec("N53 · `--status` 要看出在等谁：动作名 + **台账记的原因** + 解除办法（取自 `manualCommands()` 唯一实现）");
const tmp53 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep53-")), d53 = path.join(tmp53, "data"); fs.mkdirSync(d53, { recursive: true });
const mkR53 = (over) => Object.assign({ at: "2026-09-01T00:00:00.000Z", phase: "deferred", issues: [], executed: [], counts: { blocker: 0, warn: 0, info: 0 }, verify: null, ledger: { ok: true }, git: {} }, over || {});
CO.saveLedger(d53, { version: 1, rounds: [mkR53({ n: 1, executed: [{ action: "agent.dossier", status: "pending", detail: "未配置 --agent-cmd ⇒ 只产出证据包 round-1.md，代码零改动" }] })] }, {});
const how53 = require(P("src", "core", "loop_act.js")).manualCommands([{ action: "agent.dossier" }])[0].cmd;
const st53 = (dir) => { const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--status", "--dir=" + dir], { encoding: "utf8" }); return String((r.stdout || "") + (r.stderr || "")); };
const o53 = st53(d53);
chk("★ N53（端到端）：`--status` 点名「一直没跑」的动作 + 台账记的原因 + 解除办法（与 `manualCommands()` **逐字一致**，CLI 不另抄一份）",
  /一直没跑/.test(o53) && o53.indexOf("agent.dossier") >= 0 && o53.indexOf(how53) >= 0 && /未配置 --agent-cmd ⇒ 只产出证据包/.test(o53), (o53.split("\n").filter(l => /一直没跑|台账记的原因/.test(l)).join(" ｜ ") || "").slice(0, 110));
const d53b = path.join(tmp53, "data-ok"); fs.mkdirSync(d53b, { recursive: true });
CO.saveLedger(d53b, { version: 1, rounds: [mkR53({ n: 1, phase: "verified", executed: [{ action: "data.flow-gap", status: "ok" }] })] }, {});
chk("★ N53 负向：动作都跑完的台账 ⇒ 这句不出现（不空转、不吓人）", !/一直没跑/.test(st53(d53b)));
try { fs.rmSync(tmp53, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
sec("N54 · `--budget` 要数上「等 `--every`」的时间（旧实现只累加每轮 `ms`，等待从不计入 ⇒ 总时长可远超预算）");
const GP = require(P("src", "core", "loop_core.js")).gapPlan;
chk("★ N54：剩余预算不够一个间隔 ⇒ **不睡、直接停**；够 ⇒ 睡满间隔；没给预算（null）⇒ 一直睡；间隔 ≤0 ⇒ 不睡", GP(500, 1500).stop === true && GP(500, 1500).sleep === 0 && GP(5000, 1500).sleep === 1500 && GP(null, 1500).sleep === 1500 && GP(500, 0).sleep === 0 && GP(500, 0).stop === false, JSON.stringify([GP(null, 1500), GP(500, 1500), GP(5000, 1500), GP(500, 0)]));

chk("★ N55：数值参数的**无意义取值**一律 exit 2（`0`/负数是**合法数字**，旧实现静默换回默认或悄悄关闸门：`--days=0`→30、`--recent-days=0`→7、`--budget=0`=关闸门、`--rounds=0`→1）",
  ["--days=0", "--days=-1", "--recent-days=0", "--rounds=0", "--budget=0"].every(a => { const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--once", "--dry", a, "--dir=" + os.tmpdir()], { encoding: "utf8" }); return r.status === 2 && /必须 ≥/.test(String(r.stdout || "") + (r.stderr || "")); }) && ["--every=0", "--days=7"].every(a => { const r = require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--once", "--dry", a, "--dir=" + os.tmpdir()], { encoding: "utf8" }); return r.status !== 2; }),
  "5 个非法值必须 exit 2 + 说明下界；`--every=0` / `--days=7` 必须仍合法（合法数值照旧放行见 §N6）");

const gitSrc56 = require(P("test", "_frontend_source.js")).stripComments(fs.readFileSync(P("src", "core", "loop_git.js"), "utf8"));
const BAD56 = /["']\s*(?:push|remote|fetch|-x|--force|--hard|--no-verify)\s*["']/, gitCalls56 = (gitSrc56.match(/run\("git"/g) || []).length;
chk("★ N56：`loop_git` 源码里**没有**任何越界 git 动词/开关（`push`/`remote`/`fetch`/`-x`/`--force`/`--hard`/`--no-verify`，**注释先剥掉**）—— R1（绝不 push/force）与 R5（绝不用 -x）的**入口级**守卫，且扫到足够多调用点（守卫不许空转）",
  !BAD56.test(gitSrc56) && gitCalls56 >= 6, "git 调用点 " + gitCalls56 + " 个 / 越界开关 " + (BAD56.test(gitSrc56) ? "有 ✗" : "无 ✓"));

sec("N57 · L4 深验（`--deep`）：只有**动到选股链**才跑 `test_picks --fast`，且它红了算**代码侧**红（不许提交）");
const VV57 = require(P("src", "core", "loop_verify.js"));
const stub57 = (codePicks) => { const calls = []; return { calls: calls, run: (cmd, args) => { const line = [cmd].concat(args || []).join(" "); calls.push(line); return { code: /test_picks/.test(line) ? codePicks : 0, out: "" }; } }; };
const sOff57 = stub57(0), dOff57 = VV57.verifyDeep({ deep: false, touched: ["src/core/picks_core.js"], run: sOff57.run });
const sNo57 = stub57(0), dNo57 = VV57.verifyDeep({ deep: true, touched: ["public/js/x.js"], run: sNo57.run });
const sHit57 = stub57(0), dHit57 = VV57.verifyDeep({ deep: true, touched: ["src/core/picks_core.js"], run: sHit57.run });
chk("★ N57：`--deep` 没开 ⇒ 跳过且 `applicable:false`、**一次都不跑**（关了就不该花钱）；开了但没碰选股链 ⇒ 也不跑，并点名碰了哪些文件",
  dOff57.applicable === false && sOff57.calls.length === 0 && /跳过/.test(JSON.stringify(dOff57.checks)) &&
  dNo57.applicable === false && sNo57.calls.length === 0 && /public\/js\/x\.js/.test(JSON.stringify(dNo57.checks)), "off.calls=" + sOff57.calls.length + " / noHit.calls=" + sNo57.calls.length);
chk("★ N57：开了且碰到 `src/core/picks_*.js` ⇒ 跑**恰好一次** `test_picks.js --fast`、`applicable:true`",
  dHit57.applicable === true && sHit57.calls.length === 1 && /test_picks\.js --fast/.test(sHit57.calls[0]), JSON.stringify(sHit57.calls));
chk("★ N57：它红了 ⇒ 记为 `L4 test_picks --fast` 那条**代码侧**检查失败（`ladder().codeOk=false`）—— 选股链改动绕不过选股套件（假 run：只有 test_picks 返回 1）",
  (() => { const b = stub57(1), l = lad({ need: "code", deep: true, touched: ["src/core/picks_core.js"], run: b.run, runGate: false, root: ROOT });
    return l.codeOk === false && l.ok === false && l.checks.some(c => /L4 test_picks --fast/.test(c.name) && c.ok === false); })(),
  "同样的阶梯里 test_picks 返回 1 ⇒ codeOk=false");
chk("★ N57 负向（不许误伤）：同一份阶梯里 `test_picks` 返回 0 ⇒ `codeOk=true`（红的只有它时才拦）",
  (() => { const g = stub57(0), l = lad({ need: "code", deep: true, touched: ["src/core/picks_core.js"], run: g.run, runGate: false, root: ROOT });
    return l.codeOk === true && l.ok === true; })(), "test_picks 返回 0 ⇒ codeOk=true");

const A58 = require(P("src", "core", "loop_ledger.js")).attentionItems, mk58 = (n, over) => Object.assign({ n: n, at: "T" + n, phase: "noop", issues: [], executed: [], ledger: { ok: true } }, over || {});
const oldF58 = { rounds: Array.from({ length: 12 }, (_, i) => mk58(i + 1, i === 0 ? { phase: "failed" } : {})) }, recF58 = { rounds: [mk58(1, { phase: "failed" }), mk58(2, { executed: [{ action: "agent.dossier", status: "pending" }] })] };
chk("★ N58：`attentionItems()` 把台账事实聚合成「需要人看」的项（最近 10 轮里的 failed/写失败 · 回滚留证 · 并发留证 · 一直没跑 · 连续未消 各自成条）", A58(recF58, {}).length === 2 && /最近第 1 轮/.test(A58(recF58, {})[0]) && A58(recF58, { conflictCount: 1, repeats: [{}] }).length === 4, JSON.stringify(A58(recF58, { conflictCount: 1, repeats: [{}] })));
chk("★ N58 负向：**窗口语义** —— 第 1 轮的 `failed` 落在最近 10 轮之外 ⇒ 一条都不报（否则这一行永远在报警，人就学会忽略它了）；**空台账**则相反，必须报「一轮都没有」（给脚本的 `needsHuman` 不许把「从没跑过」读成「一切正常」）", A58(oldF58, {}).length === 0 && A58(oldF58, { conflictCount: 0, repeats: [] }).length === 0 && A58({ rounds: [] }, {}).length === 1, JSON.stringify(A58({ rounds: [] }, {})));
chk("★ N58/N59/N60：CLI 真把它接到 `--status` 上（静态锁）+ **空台账 / 不存在的数据根都不许崩**（N58 那轮曾在这条路上 `TypeError: … reading 'at'` ⇒ 退出码 3，而 `node --check` 是绿的、20 条门禁也全绿 ⇒ 只有真跑一次才看得见）+ **`--status --json` 要真给机器可读的那一面**（`needsHuman:true`、`rounds:0`）",
  /attentionItems\(/.test(fs.readFileSync(P("scripts", "loop.js"), "utf8")) && (() => { const dd = fs.mkdtempSync(path.join(os.tmpdir(), "looprep59-")); try { const run = (dir, extra) => require("child_process").spawnSync(process.execPath, [P("scripts", "loop.js"), "--status", "--dir=" + dir].concat(extra || []), { encoding: "utf8" }); const a = run(path.join(dd, "data")), b = run(path.join(dd, "nope")), c = run(path.join(dd, "data"), ["--json"]); let j = null; try { j = JSON.parse(String(c.stdout || "")); } catch (e) { j = null; } return a.status === 0 && /还没跑过任何一轮/.test(String(a.stdout || "")) && b.status === 0 && c.status === 0 && !!j && j.rounds === 0 && j.needsHuman === true; } finally { try { fs.rmSync(dd, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ } } })(), "空台账、不存在的目录 ⇒ 都必须 exit 0；`--status --json` ⇒ 可解析且 `needsHuman:true`");
H.done();
})().catch(e => { console.error("套件自身抛错：" + (e && e.stack)); process.exit(1); });
