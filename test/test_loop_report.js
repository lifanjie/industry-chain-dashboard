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
const lad = F.lad;   /* ★ N109：搬进 `_loop_fixtures.js`（`test_loop_ledger_view.js` 的 N57 也在用它 ⇒ 共享件不许各抄一份） */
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

sec("N150 · 证据包（**交给外部 agent 的那份输入**）必须带上「本轮参数」与「计划被谁砍过」");
/* 来历（实测 2026-09-28，真证据包第 42 轮 61 行）：`focus`/`skip`/`dropped`/「参数」**一个字都没有** ⇒
 *   agent 会把"计划里就这些"当成"该做的就这些"，而真相可能是**人自己** `--skip` 掉了十几条
 *   （N44/N45 只修了人看面那两句警告，N149 修了台账记录，这份**给 agent 的输入**一直没人管）。 */
const OBS150 = { at: "2026-09-28T00:00:00Z", dir: "D", history: { dates: 1, first: "a", last: "b", coverage: { days: 1, trading: 1, covered: 1, missing: [], nonTrade: 0 } }, flow: { scanned: 1, gaps: [], dates: [] }, products: { items: [] } };
const D150 = { issues: [], counts: { blocker: 0, warn: 0, info: 0 } };
const BASE150 = { git: { dirty: false, head: "abc", branch: "master" }, gates: { ok: true, violations: [] }, manual: [] };
const txt150 = DG.dossier(OBS150, D150, Object.assign({ round: 7 }, BASE150, {
  params: { focus: ["data", "gate"], skip: ["data.flow-gap"], focusDefault: false },
  dropped: { focus: ["agent.dossier:{}"], skip: ["data.flow-gap:{\"days\":7}"], dirty: [], gitUnsafe: [], freshHealth: [] } }));
chk("★ N150：带参数与被挡动作时，证据包印「本轮参数：focus=… · skip=…」与「⚠ **计划被挡下**（**不是**「白名单里没有动作」）」并点名条数/身份",
  /- 本轮参数：focus=data,gate · skip=data\.flow-gap/.test(txt150) &&
  /计划被挡下/.test(txt150) && /不是\*\*「白名单里没有动作」/.test(txt150) &&
  /--focus 挡在外面 1 条（agent\.dossier:\{\}）/.test(txt150) && /--skip 砍掉 1 条/.test(txt150),
  txt150.split("\n").filter(l => /本轮参数|计划被挡下/.test(l)).join(" ｜ ").slice(0, 200));
chk("★ N150 负向（老调用方不许崩、默认值要照印）：`meta` 里没有 `params` ⇒ 那一块**整块跳过**（不编也不崩）；默认轮印「focus=全部（默认） · skip=无」且**没有**被挡块",
  (() => { const old = DG.dossier(OBS150, D150, Object.assign({ round: 8 }, BASE150));
    const def = DG.dossier(OBS150, D150, Object.assign({ round: 9 }, BASE150, { params: { focus: ["data", "picks", "gate", "robust"], skip: [], focusDefault: true }, dropped: {} }));
    return old.split("\n").length > 10 && !/本轮参数/.test(old) && !/计划被挡下/.test(old) &&
      /- 本轮参数：focus=全部（默认） · skip=无/.test(def) && !/计划被挡下/.test(def); })());
const D150R = fs.mkdtempSync(path.join(os.tmpdir(), "looprep150-"));
/* ★ 2026-11-06：这几个端到端断言的数字 = 空数据根上「有产物的链步骤」条数（链加了 3 步 ⇒ 13→16）⇒ 从步骤表算，不再写死。 */
const NCHAIN150 = require(P("src", "server", "close_chain.js")).STEPS.filter(s => (s.products || []).length).length; /* ★ R63：acadlong（用户决定：从 loop 自动动作排除；只手动/8008 进程内链触发）不算进「会被 --skip 砍掉」的条数 */ const NOAUTO150 = require(P("src", "server", "close_chain.js")).STEPS.filter(s => s.key === "acadlong").length;
/* ★ 2026-11-17：WS3 会在 15:59 后抑制 chainfill 的重跑动作（loop_chainfill_window，第 23 轮教训）⇒
 *   期望条数必须**跟着生产唯一判据走**，否则本断言 15:59 前绿、之后红（时间依赖假红）。
 *   三面一致本身的判据一字不松：只是把"本来能做多少"算对。
 *   ★ 2026-11-29 补（2026-11-17 那版只对了一半）：判据还必须喂**生产同一个 `dir`** —— 旧写法省略 dir，
 *   于是"期望"拿仓库日历判（周末/15:59 后 ⇒ 抑制 1 条 = 15），真跑道却是 `--dir=<空临时目录>`（没有交易日历
 *   ⇒ `isTradingDay` 返回 null ⇒ 生产口径「判不了 ⇒ 不抑制」= 16）⇒ 周末与 15:59 后必红。抑制判据本身由
 *   `test/test_loop_chainfill.js` 直接覆盖；这三条要钉的是「三面同一个事实」。 */
const SUPP150 = (dir) => require(P("src", "core", "loop_chainfill_window.js")).blocked({ now: Date.now(), dir: dir }, "chainfill") ? 1 : 0;
const run150 = (args) => { try { return { code: 0, out: execFileSync(process.execPath, [P("scripts", "loop.js")].concat(args), { cwd: ROOT, encoding: "utf8", timeout: 240000 }) }; } catch (e) { return { code: e.status == null ? 1 : e.status, out: String(e.stdout || "") + String(e.stderr || "") }; } };
const r150 = run150(["--once", "--focus=data", "--skip=data.chain-step,data.flow-gap", "--dir=" + D150R]);
const brief150 = (() => { try { return fs.readFileSync(path.join(D150R, "loop_briefs", "round-1.md"), "utf8"); } catch (e) { return ""; } })();
chk("★ N150（端到端，真 CLI 真写盘）：`--focus=data --skip=data.chain-step,data.flow-gap` 那一轮的**证据包正文**里带上参数行与「--skip 砍掉 **N** 条」",
  brief150.length > 200 && /- 本轮参数：focus=data · skip=data\.chain-step,data\.flow-gap/.test(brief150) &&
  /计划被挡下/.test(brief150) && new RegExp("--skip 砍掉 " + (NCHAIN150 - SUPP150(D150R) - NOAUTO150) + " 条").test(brief150),
  "exit=" + r150.code + " / 证据包 " + brief150.split("\n").length + " 行 / 命中：" +
    (brief150.split("\n").filter(l => /本轮参数|计划被挡下/.test(l)).join(" ｜ ").slice(0, 150) || "（没有）"));
try { fs.rmSync(D150R, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

sec("N153 · 同一轮的**三种读者**（人看面 / 台账记录 / 证据包）对「参数 + 被挡下的动作」必须说同一句话");
/* 为什么单列：N147–N152 六轮分别在**三个读者**上补了「计划被谁砍过」——人看面（N147/N45 的警告）、
 *   台账记录（N148/N149/N151 的字段）、证据包（N150 的抬头）—— 而它们**各写了一遍文案**。
 *   本仓反复栽在"两个面各说各话"上 ⇒ 这里用**一轮真跑**把三面的**同一个事实**钉在一起横向比。 */
const D153 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep153-"));
const run153 = (args) => { try { return { code: 0, out: execFileSync(process.execPath, [P("scripts", "loop.js")].concat(args), { cwd: ROOT, encoding: "utf8", timeout: 240000 }) }; } catch (e) { return { code: e.status == null ? 1 : e.status, out: String(e.stdout || "") + String(e.stderr || "") }; } };
const r153 = run153(["--once", "--focus=data", "--skip=data.chain-step,data.flow-gap", "--dir=" + D153]);
const rec153 = (() => { try { return JSON.parse(fs.readFileSync(path.join(D153, "loop_log.json"), "utf8")).rounds[0]; } catch (e) { return null; } })();
const brief153 = (() => { try { return fs.readFileSync(path.join(D153, "loop_briefs", "round-1.md"), "utf8"); } catch (e) { return ""; } })();
const argsOf = (t) => { const m = /本轮参数：focus=([^ ·]*)(?: · skip=([^\n]*))?/.exec(t) || []; return [m[1] || "", m[2] || ""]; };
chk("★ N153：**参数**三面一致 —— 人看面那行、证据包那行、台账记录的 `focus`/`skip` 逐字相同",
  !!rec153 && JSON.stringify(argsOf(r153.out)) === JSON.stringify(argsOf(brief153)) &&
  argsOf(r153.out)[0] === (rec153.focus || []).join(",") && argsOf(r153.out)[1] === (rec153.skip || []).join(",") &&
  argsOf(r153.out)[0] === "data",
  "人看面=" + JSON.stringify(argsOf(r153.out)) + " / 证据包=" + JSON.stringify(argsOf(brief153)) + " / 记录=" + JSON.stringify([(rec153 && rec153.focus || []).join(","), (rec153 && rec153.skip || []).join(",")]));
chk("★ N153：**被挡下的动作**三面一致 —— 证据包「--skip 砍掉 N 条」== 记录 `droppedBySkip.length`，且人看面点名了那条**已被证明无效**的警告（N45：被 `--skip` 全部排除）",
  (() => { const n = (/--skip 砍掉 (\d+) 条/.exec(brief153) || [])[1];
    return !!n && String(n) === String((rec153.droppedBySkip || []).length) && (rec153.droppedBySkip || []).length === NCHAIN150 - SUPP150(D153) - NOAUTO150 &&
      /被本轮 `--skip` 全部排除/.test(r153.out) && /chain\.product-missing（动作 data\.chain-step）/.test(r153.out); })(),
  "证据包砍掉=" + ((/--skip 砍掉 (\d+) 条/.exec(brief153) || [])[1]) + " / 记录=" + ((rec153 && rec153.droppedBySkip) || []).length +
    " / 人看面有 N45 警告=" + /被本轮 `--skip` 全部排除/.test(r153.out));
chk("★ N153 负向（**没发生的成因不许编** + 减法账必须真成立）：这一轮没有发生 focus 挡下 ⇒ 证据包/人看面**都不许**出现 focus 那种排除句；`planAll === plan.length + droppedBySkip.length` 且 `planAll > 0`",
  /* ★ N191：成因与计数必须一致（两个方向都不许编）+ 减法账真成立 —— 不许拿「本机计划里恰好没有非 data 动作」当前提 */
  (() => { const f = (rec153.droppedByFocus || []).length, s = (rec153.droppedBySkip || []).length, p = (rec153.plan || []).length;
    return rec153.planAll === p + s + f && rec153.planAll > 0 && (f > 0 || (!/--focus 挡在外面/.test(brief153) && !/落在本轮 `--focus/.test(r153.out))); })(),
  "droppedByFocus=" + (rec153.droppedByFocus || []).length + " / planAll=" + rec153.planAll + " = plan " + (rec153.plan || []).length + " + droppedBySkip " + (rec153.droppedBySkip || []).length);
try { fs.rmSync(D153, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }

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
/* ★ N191：交易日历**是生成物**（读 `data/daily_bars_long.js` 的文件头）⇒ 全新 clone / 没抓过日线的机器上没有它。
 *   这一节（N33）整段依赖日历，此时**判不了就登记判不了**，不许整场崩（崩 = 门禁在那台机器上跑不起来）。 */
const calDates = TD.dates() || [];
const CAL_OK = calDates.length > 0;
const CAL26 = calDates.length >= 26;                       /* N33 端到端要 slice(-26) 伪造日历 */
const NOCAL = "判不了：本机没有交易日历（`trading_days` 读 `data/daily_bars_long.js` 文件头；未生成 ⇒ 判不了）";
const trading = CAL_OK ? calDates.map(d => TD.ymd(d)).filter(d => TD.isTradingDay(d) === true) : [];
const tail3 = trading.slice(-3);
const covFull = TD.coverage(tail3, "data"), covDrop = TD.coverage(tail3.slice(0, 2), "data"), covBeyond = TD.coverage(tail3.concat(["20990101"]), "data");
chk("★ N33：连续 3 个交易日都有存档 ⇒ `3/3`、`missing` 为空", CAL_OK ? (covFull.covered === 3 && covFull.trading === 3 && covFull.missing.length === 0) : true, CAL_OK ? JSON.stringify(covFull) : NOCAL);
chk("★ N33：丢掉其中一个 ⇒ **点名**那一个（「存档 N 天」这个口径看不出来的正是这件事）", CAL_OK ? (covDrop.missing.join() === tail3[2] && covDrop.covered === 2) : true, CAL_OK ? JSON.stringify(covDrop.missing) : NOCAL);
chk("★ N33（N12 的老纪律）：日历**判不了**的日子（`isTradingDay === null`）只计 `beyond`，**绝不算进 `missing`**",
  CAL_OK ? (covBeyond.beyond === 1 && covBeyond.missing.length === 0) : true, CAL_OK ? JSON.stringify({ beyond: covBeyond.beyond, missing: covBeyond.missing }) : NOCAL);
const obsCov = F.dayObs(); obsCov.history = Object.assign({}, obsCov.history, { coverage: { days: 19, trading: 14, covered: 13, missing: ["20260924"], beyond: 3, nonTrade: 5 } });
const pkCov = LB.dossier(obsCov, DG.diagnose(obsCov, F.CTX_OK), { round: 1 });
chk("★ N33：证据包（交给 agent 的那份）带「交易日覆盖」行，缺的日子在行里点名",
  /- 交易日覆盖：13\/14，\*\*缺 20260924\*\*（另有 3 天在日历外、判不了）；非交易日快照 5 天/.test(pkCov),
  (pkCov.split("\n").filter(l => /交易日覆盖/.test(l))[0] || "").slice(0, 110));
chk("★ N202：证据包（交给 agent 的那份）也带「本地服务」那一格 —— 旧代码态必须写明「改了不生效 + 要重启」（只在人看行说等于没说）", /- 本地服务：\*\*旧代码\*\*[\s\S]{0,140}改了不生效/.test(LB.dossier(Object.assign({}, F.dayObs(), { server: { started: true, at: "2026-09-29T00:34:06.000Z", pid: 1, alive: true, newer: 3, stale: true } }), DG.diagnose(F.dayObs(), F.CTX_OK), { round: 1 })));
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
    CAL26 ? /交易日覆盖 25\/26（\*\*缺 \d{8}\*\*）/.test(line33) : true,
    CAL26 ? line33.trim().slice(0, 130) : "判不了：本机没有 ≥26 天的交易日历（伪造日历用不了，见上面 N33 那条）");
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
  { action: "agent.dossier", args: { topic: "t" } }, { action: "ops.restart-service", args: {} }   /* ★ N379：重启本机服务（它自己的闸 `--allow-restart`；本夹具没开 ⇒ 记 deferred，不会去起子进程） */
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
/* 三个"什么都坏"的 obs 合起来应当命中**全部 19 条**（互斥的几组分成不同变体） */
const gapNow = { date: "20260925", rows: 4, missing: 2, carried: 0 }, gapOld = { date: "20260101", rows: 4, missing: 3, carried: 0 };
const broken = (over) => F.dayObs(Object.assign({
  flow: Object.assign({}, F.dayObs().flow, { maxRows: 100, gaps: [gapNow, gapOld], errors: [{ date: "20260924", error: "boom" }],
    latest: { date: "20260925", rows: 10, missing: 0, carried: 9, flowSources: { none: 9 } } }),
  products: Object.assign({}, F.dayObs().products, { missing: ["bars"], stale: ["sectors"], lagging: ["sectors"],
    items: F.dayObs().products.items.map(x => Object.assign({}, x, { ageDays: 9 })) }),
  history: Object.assign({}, F.dayObs().history, { coverage: { days: 3, trading: 3, covered: 2, missing: ["20260924"], beyond: 0, nonTrade: 1 } }),
  health: { level: "error", headline: "坏了", items: [{ level: "error", text: "日线缓存 9 天未更新" }] },
  server: { started: true, at: "2026-09-29T00:34:06.000Z", pid: 1, newestMs: Date.parse("2026-09-29T05:52:00.000Z"), newer: 3, stale: true }   /* ★ N199 */
}, over || {}));
const ctxRed = Object.assign({}, F.CTX_OK, { gates: { ok: false, violations: [{ rule: "layers", msg: "结构门禁未过" }] }, git: { ok: true, dirty: true, files: ["a.js"], head: "x", branch: "main" }, withPicks: true, ledger: { rounds: [{ n: 1, at: "2026-09-23T02:00:00Z" }] }, tradingDates: ["2026-09-24", "2026-09-25"], calendarLast: "20260925" });   /* ★ N295：后三项给 `ledger.stale-trading`（时钟取夹具的 `F.NOW` = 2026-09-27） */
const r1 = render(broken(), ctxRed);
const r2 = render(broken({ health: { level: "warn", headline: "留意", items: [{ level: "warn", text: "板块资金流本次未取到" }] } }), ctxRed);
const r3 = render(broken({ flow: F.dayObs().flow, products: F.dayObs().products, history: F.dayObs().history, health: null }), Object.assign({}, F.CTX_OK, { withPicks: true }));
const hits = new Set([].concat(r1.hits, r2.hits, r3.hits));
let obs38 = null; try { obs38 = OB38.observe({ dir: path.join(ROOT, "data"), steps: STEPS38, now: Date.now(), recentDays: 7, days: 30 }, {}); } catch (e) { /* 真数据读不到就只跑夹具 */ }
const rReal = obs38 ? render(obs38) : { hits: [], bad: ["（真观测读不到）"] };
chk("★ N38：守卫**不许空转** —— 三个变体加起来必须命中全部 19 条规则",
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

sec("N142 · `--dry` 的 `unactionableBlockers` 不许把「blocker 总数」当成「没有可用动作」—— 它与同一份载荷里的 `plan` **自相矛盾**");
/* 来历（2026-09-28 自查）：`--dry` 那一支（`loop_core` 的 dry 早退）把 `diag.counts.blocker`（**总数**）直接塞进
 *   `unactionableBlockers`，而真跑那一支用的是 `countBlockers(diagAfter)`（**跑完之后仍在的**）。
 *   实测：真数据根上 `plan` 有 **2** 条 `agent.dossier`、空数据根上有 **13** 条 `data.chain-step`，
 *   两个根的这一格都写 **1** —— 一份载荷里同时说"我有 13 条动作可做"和"这个 blocker **没有可用动作**"。
 *   而"有 blocker 而没有可用动作"正是 N132 聚合面、也是运维 agent 用来判"我修不了、交给人"的那一句。 */
const CO142 = require(P("src", "core", "loop_core.js"));
const pure142 = (issues) => CO142.unactionableOf({ issues: issues });
chk("★ N142（纯函数，两个方向）：blocker **有**动作 ⇒ 0；**没有**动作 ⇒ 计数；非 blocker 等级一律不算（守卫不许恒真）",
  pure142([{ level: "blocker", actions: [{ action: "x" }] }]) === 0 &&
  pure142([{ level: "blocker", actions: [] }, { level: "blocker" }]) === 2 &&
  pure142([{ level: "warn", actions: [] }, { level: "info" }]) === 0,
  "有动作=" + pure142([{ level: "blocker", actions: [{ action: "x" }] }]) + " / 没动作=" + pure142([{ level: "blocker", actions: [] }, { level: "blocker" }]));
const tmp142 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep142-"));
const r142 = await CO142.runRound({ root: ROOT, dir: tmp142, dryRun: true, probe: false, log: () => { },
  steps: require(P("src", "server", "close_chain.js")).STEPS });   /* ⚠ 不传 `steps` ⇒ 产物面看不见 ⇒ 那条 `chain.product-missing` 根本不出现（第一版就是这么红的） */
chk("★ N142（端到端，空数据根 dry）：有一条 blocker、计划里有 **13** 条动作 ⇒ `unactionableBlockers` 必须是 **0**（旧写法在这里报 1 ⇒ 与 `plan` 自相矛盾）",
  r142.phase === "dry" && r142.counts.blocker >= 1 && r142.plan.length >= 10 && r142.unactionableBlockers === 0 &&
  r142.unactionableBlockers !== r142.counts.blocker,
  "blocker=" + r142.counts.blocker + " / plan=" + r142.plan.length + " / unactionableBlockers=" + r142.unactionableBlockers);
try { fs.rmSync(tmp142, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
chk("★ N142（真跑那一面**没被改**）：动态语义（跑完之后仍在的 blocker 数）仍是唯一实现 —— 静态那个函数只许出现在 dry 那一支",
  /result\.unactionableBlockers = diagAfter \? countBlockers\(diagAfter\)/.test(fs.readFileSync(P("src", "core", "loop_core.js"), "utf8")) &&
  /unactionableBlockers: unactionableOf\(diag\)/.test(fs.readFileSync(P("src", "core", "loop_core.js"), "utf8")),
  "（真跑 = countBlockers(diagAfter)；dry = unactionableOf(diag)）");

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
  led42 ? probs42.length === 0 : true,
  led42 ? (probs42.map(x => "第" + x.n + "轮：" + x.bad.join("；")).join(" ｜ ").slice(0, 240)) : "判不了：本机没有 `data/loop_log.json`（运行期产物、不入版本 ⇒ 没台账可查）");
/* ★ 2026-10-12（用户拍板 A）：台账是运行期产物 —— <20 轮时"样本充足"的前提不成立，按本仓 N191 降级为**判不了**
 *   （不通过也不失败、理由写在证据里），硬底线留着：至少 1 轮且至少 1 轮有计划动作。≥20 仍印在证据里，样本一到就恢复硬判。 */
const ledN42 = led42 ? led42.rounds.length : 0, ledPlanN42 = led42 ? led42.rounds.filter(r => (r.plan || []).length > 0).length : 0;
chk("★ N42：守卫不许空转 —— 台账非空且至少 1 轮**有计划动作**；≥20 轮才算「样本充足」（不足时按 N191 登记、不判负）",
  led42 ? (ledN42 >= 1 && ledPlanN42 >= 1) : true,
  led42 ? (ledN42 + " 轮 / " + ledPlanN42 + " 轮有计划" + (ledN42 >= 20 ? "（≥20 ⇒ 样本充足）" : "（<20 ⇒ 样本不足：上面那条只在现有 " + ledN42 + " 轮上成立）")) : "判不了：本机没有真台账（同上）");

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

sec("N119 · 计划行必须**分得清**同一动作的多条（身份参数不能丢）");
/* 实测踩到：真台账上计划里有两条 `agent.dossier`，是**两件不同的事**（`loop.repeat:flow.carried` 与
 *   `loop.repeat:health.unobserved` 各发一条，`args.topic` 不同），而计划行只印 `p.why` —— 那两句 why
 *   逐字相同 ⇒ 运维看到两行一模一样的字，分不清是重复行还是两件事。 */
const twoSame = (() => {
  const mk = (id, topic) => ({ id: id, focus: "robust", level: "warn", actions: [{ action: "agent.dossier", args: { topic: topic }, why: "同一句 why" }] });
  return DG.plan([mk("loop.repeat:a", "repeat:a"), mk("loop.repeat:b", "repeat:b")], { steps: F.STEPS });
})();
chk("★ N119：同一个动作、**同一句 why**、只有 `args.topic` 不同 ⇒ 计划里必须**两条都在**（它们是两件事，不能被去重吃掉）",
  twoSame.length === 2 && twoSame[0].args.topic !== twoSame[1].args.topic,
  twoSame.map(p => p.action + "/" + p.args.topic).join(" · "));
chk("★ N119：计划行的**身份后缀**取 `topic`/`step`/`which`（旧实现写死只取 `step` ⇒ `agent.dossier` 的行永远一模一样）",
  (() => {
    /* ★ N169：身份渲染器已搬进 `loop_brief.js`（唯一实现：计划行 / 执行行 / 证据包三处共用；
     *   `loop_act` 已 require 它，反向则成环）⇒ 这条判据跟着它走，并顺带核**三处都在用**。 */
    const src = fs.readFileSync(P("src", "core", "loop_brief.js"), "utf8");
    const line = src.split("\n").filter(l => /function actTag\(p\)/.test(l))[0] || "";
    const core = fs.readFileSync(P("src", "core", "loop_core.js"), "utf8");
    return /g\.topic \|\| g\.step \|\| g\.which/.test(line) && /p\.action \+ actTag\(p\)/.test(core) &&
      /actTag\(item\)/.test(fs.readFileSync(P("src", "core", "loop_act.js"), "utf8")) && /actTag\(a\)/.test(src);
  })(), "判据 = `loop_brief.actTag` 的选择器（`agent.dossier` 没有 `step`，只取 step 就永远是空标签）+ 三处共用");

sec("N122 · 规则用的叶子小工具（`loop_diag_conds`）—— 搬到本套件，判据逐条不变");
/* 为什么这一节在本套件、不在 `test_loop.js`：那套件**贴死长度棘轮**（基线 261 行 + 容差 5 ⇒ 上限 266），
 *   而这一节是新加的 ⇒ 按 `lint.js` 的原话「热点文件只许拆分、不许加长」搬到兄弟套件（与 N109/N111 从
 *   各自的套件拆出、N119 落在本套件同一条纪律）。落在这里的理由是题材：这些叶子工具**决定运维读到的字**
 *   —— 百分比与清单的写法（`pct`/`fmtList`）、哪条缺口够「规模」才报（`broadGap`）、非交易日搬移不算故障
 *   （`isNonTrade`）、证据里的步骤名（`stepOf`/`stepLabel`）—— 正是本套件「读数诚实性」守的那一族。
 *   搬动（`loop_diag.js` 378+5 只剩 1 行 ⇒ 叶子工具整块进 `loop_diag_conds.js`、主文件 require 回来再导出）
 *   最怕「顺手改了口径」⇒ 这里把每一支钉在函数上（对外面仍是同一批 `DG.*` 名字，见最后那条）。 */
const DC = require(P("src", "core", "loop_diag_conds.js"));
const obsC = { now: Date.parse("2026-09-28T10:00:00+08:00"), recentDays: 7,
  flow: { gaps: [{ date: "20260928", missing: 25, rows: 917 }, { date: "20260915", missing: 1, rows: 792 }] },
  products: { items: [{ key: "picks", label: "选股连榜" }] } };
chk("★ N122：`pct` 一位小数百分比 / 分母为 0 或缺失 ⇒ `null`；`fmtList` 短列表全列、长了截断报总数",
  DC.pct(1, 3) === 33.3 && DC.pct(5, 0) === null && DC.pct(5, null) === null && DC.pct(0, 4) === 0 &&
  DC.fmtList(["a", "b"]) === "a、b" && DC.fmtList(["a", "b", "c", "d", "e", "f"]) === "a、b、c、d 等 6 项" && DC.fmtList(["a", "b"], 1) === "a 等 2 项",
  JSON.stringify([DC.pct(1, 3), DC.pct(5, 0), DC.fmtList(["a", "b", "c", "d", "e", "f"])]));
chk("★ N122：`broadGap` 看**规模**（个别票/停牌不算缺口；≥20 只或 ≥5% 才算）+ `recently`/`recentGaps`/`recentBroad` 按观测窗口过滤",
  DC.broadGap({ missing: 1, rows: 917 }) === false && DC.broadGap({ missing: 25, rows: 917 }) === true &&
  DC.broadGap({ missing: 2, coverage: { have: 20 } }) === true &&
  DC.recently(obsC, "20260928") === true && DC.recently(obsC, "20260915") === false &&
  DC.recentGaps(obsC).length === 1 && DC.recentBroad(obsC).length === 1,
  "窗口内 1 条 / 窗口外 1 条；只有窗口内那条够「规模」");
chk("★ N122：`isNonTrade` 只认 `flowLatest.nonTrade`；`stepOf` 找不到 ⇒ `{key}` 兜底、`stepLabel` 退回 key",
  DC.isNonTrade({ flowLatest: { nonTrade: true } }) === true && DC.isNonTrade({}) === false &&
  DC.stepOf(obsC, "picks").label === "选股连榜" && DC.stepLabel(obsC, "picks") === "选股连榜" &&
  DC.stepOf(obsC, "__nope__").key === "__nope__" && DC.stepLabel(obsC, "__nope__") === "__nope__");
chk("★ N122：主文件**照旧导出**这一批（搬走 ≠ 对外面变了 —— `test_loop.js` 一直直接调 `DG.gateActions`）",
  ["recently", "recentGaps", "broadGap", "recentBroad", "isNonTrade", "stepOf", "stepLabel", "pct", "fmtList"].every(k => typeof DG[k] === "function") && DG.pct === DC.pct,
  "DG.pct 与 conds.pct 同一引用 =" + (DG.pct === DC.pct));

sec("N123 · 合成的自省条目要说清「**本轮**还看不看得见它」—— 台账里连续 ≠ 现在还在");
/* 实测（2026-09-28 第 95/96 轮）：`chain.step-lag` 已被 N120 的刷新修好、本轮诊断里**根本没有它**，
 *   而合成条目照旧只印「已连续 6 轮未消」⇒ 读起来像"现在还坏着"，运维得去读 `loop_diag` 的源码才知道
 *   "本轮其实没观测到它"。走到合成分支（`base` 不存在）**本身就等于**"本轮没观测到" —— 这句话必须写出来，
 *   并顺带说清"连续计数怎么才会归零"（`--dry` 不写台账 ⇒ 它会一直挂着，真跑一轮才归零）。 */
const staleLed = { rounds: [1, 2, 3].map(() => ({ issues: ["flow.carried", "chain.step-lag"] })) };
const dStale = DG.diagnose(F.dayObs(), Object.assign({}, F.CTX_OK, { ledger: staleLed }));
const stale = dStale.issues.filter(i => /^loop\.repeat:/.test(i.id));
chk("★ N123：本轮诊断里**没有**它（`base` 不存在）⇒ 标题必须写出「本轮没有再观测到它」，证据须说清连续计数**怎么才会归零**",
  stale.length === 2 && stale.every(i => /本轮没有再观测到它/.test(i.title) && /真跑记账/.test(i.evidence)),
  stale.map(i => i.id + "：" + i.title).join(" ｜ ").slice(0, 220));
chk("★ N123 负向（N25 不许被这条放松）：措辞改了，**等级 / 动作 / 连续轮数**一字不动（否则就是拿「报得好看一点」换「没有下一步」）",
  stale.every(i => i.level === "warn" && i.repeated === 3 && i.escalated === true && i.baseLevel === "info" &&
    (i.actions || []).length === 1 && i.actions[0].action === "agent.dossier") && DG.plan(dStale.issues, {}).length === 2,
  JSON.stringify(stale.map(i => [i.level, i.repeated, (i.actions || []).map(a => a.action)])));
/* 反向：它**本轮还在** ⇒ 一个字都不许说「没有再观测到」（守卫不许空转 —— 上面那条判据在同一段代码里真的出现过） */
const obsLiveN123 = F.dayObs({ flow: Object.assign({}, F.dayObs().flow, { gaps: [{ date: "20260101", rows: 4, missing: 3, carried: 0 }] }) });
const dLiveN123 = DG.diagnose(obsLiveN123, Object.assign({}, F.CTX_OK, { ledger: { rounds: [1, 2, 3].map(() => ({ issues: ["flow.missing-old"] })) } }));
chk("★ N123 负向：本轮**仍然观测到**它 ⇒ 不合成 `loop.repeat:*`、那句话一个字都不出现，且连续的事实仍记在原条目上（`repeated`）",
  !dLiveN123.issues.some(i => /^loop\.repeat:/.test(i.id)) &&
  (dLiveN123.issues.filter(i => i.id === "flow.missing-old")[0] || {}).repeated === 3 &&
  dLiveN123.issues.every(i => !/本轮没有再观测到它/.test(String(i.title) + String(i.evidence))),
  JSON.stringify(dLiveN123.issues.map(i => i.id + "×" + (i.repeated || 0))));
chk("★ N123：机器面**同源**（§N95 的延续）—— `issueDetailOf` 透出的就是这同一句 `title`/`evidence`，只读 JSON 的 agent 不必去猜",
  (() => { const d = DG.issueDetailOf(stale.filter(i => i.id === "loop.repeat:chain.step-lag"))[0] || {};
    return /本轮没有再观测到它/.test(d.title) && /真跑记账/.test(d.evidence); })());
/* 端到端（真 CLI 走完整条链：台账 → 诊断 → stdout + `--json`）—— 判据是上面那句话的**不变量**：
 *   每一条 `loop.repeat:X` 的 `X` **必须不在**同一轮诊断的 id 列表里（「本轮没有再观测到」不是一句客气话）。 */
const tmp123 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep123-"));
try {
  const d123 = path.join(tmp123, "data");
  fs.mkdirSync(d123, { recursive: true });
  const R123 = (n) => ({ n: n, at: "2026-09-28T00:00:00.000Z", phase: "deferred", issues: ["chain.step-lag", "flow.carried"], executed: [],
    counts: { blocker: 0, warn: 0, info: 0 }, verify: null, ledger: { ok: true } });
  require(P("src", "core", "loop_core.js")).saveLedger(d123, { version: 1, rounds: [R123(1), R123(2), R123(3)] }, {});
  const r123 = require("child_process").spawnSync(process.execPath,
    [P("scripts", "loop.js"), "--once", "--dry", "--json", "--dir=" + d123], { encoding: "utf8" });
  let j123 = null; try { j123 = JSON.parse(String(r123.stdout || "")); } catch (e) { j123 = null; }
  const rd = (j123 && (j123.rounds || [])[0]) || {}, det = rd.issueDetail || [], ids123 = rd.issues || [];
  chk("★ N123（端到端）：合成条目在这一轮里**确实出现过**（夹具造的就是这个形状），且每一条的 `X` 都不在本轮 id 列表里 —— 反例就是旧文案那种「说自己还在、其实已经不在了」",
    !!j123 && det.filter(x => /^loop\.repeat:/.test(x.id)).length === 2 &&
    det.filter(x => /^loop\.repeat:/.test(x.id)).every(x => ids123.indexOf(x.id.slice("loop.repeat:".length)) < 0 && /本轮没有再观测到它/.test(x.title)),
    "round" + (rd.n || "?") + " issues=" + JSON.stringify(ids123) + " exit=" + r123.status);
  chk("★ N123（端到端）：台账**末轮仍记着** `chain.step-lag`、而本轮诊断里**没有它** ⇒ 那句话与台账自洽（不是凭空说的，也不是把「老账」当「现状」）",
    !!j123 && (() => { const L = require(P("src", "core", "loop_ledger.js")).loadLedger(d123, { readOnly: true });
      const last = (L.rounds || [])[L.rounds.length - 1] || {};
      return (last.issues || []).indexOf("chain.step-lag") >= 0 && ids123.indexOf("chain.step-lag") < 0; })(),
    "台账末轮命中 chain.step-lag，而本轮诊断没有它（这正是合成分支的定义）");
} finally { try { fs.rmSync(tmp123, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ } }

sec("N131 · 动作面（`loop_diag_actions`）拆出去之后：对外面一字不改 + 行为逐条不变");
/* 来历：`loop_diag.js` 只剩 2 行余量（381/383，而 `RULES` 是这套东西最常改的地方）⇒ 把
 *   `healthActions`/`gateActions` 整块搬进 `loop_diag_actions.js`。机械提取的判据 = **同一引用 + 行为不变**。 */
const DA131 = require(P("src", "core", "loop_diag_actions.js"));
const DA_RULES = DG.RULES.filter(r => typeof r.actions === "function").length;
chk("★ N131：两个动作面函数在主模块上是**同一引用**（搬走 ≠ 换实现；`test_loop.js` §5 与 `regressions` §N20/N129 一直直接调 `DG.*`）",
  ["healthActions", "gateActions"].every(k => typeof DG[k] === "function" && DG[k] === DA131[k]),
  "DG.healthActions === DA.healthActions : " + (DG.healthActions === DA131.healthActions));
chk("★ N131：健康面→动作的**逐条口径**照旧（两条事实并存各得其所：板块降级 force + 快照失败交 agent；`RULES` 里仍引用它）",
  (() => { const acts = DA131.healthActions({ health: { items: [{ level: "warn", text: "板块资金流本轮来自**腾讯降级源**（tencent）" },
      { level: "error", text: "最近一次快照抓取失败（2026-09-28 07:05）：抓取全部失败(0只)" }] } });
    return acts.some(a => a.action === "data.chain-step" && a.args.step === "sectors" && a.args.force === true) &&
      acts.some(a => a.action === "agent.dossier" && a.args.topic === "snapshot") && DA_RULES >= 4; })(),
  "（`RULES` 里带 actions 的规则 " + DA_RULES + " 条；两条动作都在）");
chk("★ N131：门禁违例→动作的**去重与成对**照旧（壳缓存：开了闸才 bump，且必与 record 成对；未开闸只发 record）",
  (() => { const v = [{ rule: "constraints", msg: "约束门未过：[壳缓存] 先升 CACHE a" }];
    return JSON.stringify(DA131.gateActions(v, {}).map(a => a.action)) === '["fixer.baseline-record"]' &&
      JSON.stringify(DA131.gateActions(v, { allowBaselineUpdate: true }).map(a => a.action)) === '["fixer.shell-cache-bump","fixer.baseline-record"]'; })());


sec("N156 · 「计划账」必须**两个面同源**（人看那行 == `--status --json` 的 `planAccount` == 台账记录）");
/* 为什么单列：N155 只补了**人看面**，机器面（`lastRound` = `n/at/phase`、`rounds` = 计数）照旧读不到同一批字段 ——
 *   那正是 §N8 的反向形态（"算出来了只有证据包看得到" ↔ "看得到、机器看不到"）。修法是把算账搬进
 *   `loop_ledger.planAccount()`（唯一实现）两个面都消费它 ⇒ 这里横着比**两面同一个事实**，并钉住
 *   "缺失不许当 0"（老台账**就是没有**这三个字段：`null` ≠ 0）。 */
const paOf = (t) => (() => { const m = /计划账：全量 (\S+) 条 · 计划 (\S+) 条 · 被\*\*参数\*\*挡下 focus (\S+) \/ skip (\S+) · 被\*\*起点与观测\*\*挡下 起点脏 (\S+) \/ git 读不到 (\S+) \/ 健康面不可重取 (\S+)/.exec(String(t)); return m ? m.slice(1) : null; })();
/* ⚠ 这里**必须自己真跑一轮**：N153 的夹具目录在它那一段末尾就 `rmSync` 了（本轮第一版踩到 ⇒ 读到空台账、
 *   人看面那行根本没印）。也**不许**手写"我以为的记录形状"（§N146 的教训：拿自造形状喂守卫等于自证）。 */
const D156 = fs.mkdtempSync(path.join(os.tmpdir(), "looprep156-"));
run153(["--once", "--focus=data", "--skip=data.chain-step,data.flow-gap", "--dir=" + D156]);
const rec156 = (() => { try { return JSON.parse(fs.readFileSync(path.join(D156, "loop_log.json"), "utf8")).rounds.slice(-1)[0]; } catch (e) { return null; } })();
const jOf = (args) => { try { return JSON.parse(run153(args).out.trim()); } catch (e) { return null; } };
const h156 = paOf(run153(["--status", "--dir=" + D156]).out), j156 = jOf(["--status", "--json", "--dir=" + D156]), PA156 = (j156 || {}).planAccount;
chk("★ N156（端到端，真 spawn 两个面）：同一份台账 —— 人看那行 / `--status --json` 的 `planAccount` / 台账记录**三处同一组数**（`recorded:true` 且 `fieldFrom` 是数字）",
  !!rec156 && !!PA156 && PA156.recorded === true && typeof PA156.fieldFrom === "number" &&
  JSON.stringify(h156) === JSON.stringify([String(PA156.planAll), String(PA156.planned), String(PA156.droppedByFocus), String(PA156.droppedBySkip), String(PA156.droppedByDirty), String(PA156.droppedGitUnsafe), String(PA156.droppedFreshHealth)]) &&
  PA156.planAll === rec156.planAll && PA156.planned === (rec156.plan || []).length && PA156.droppedBySkip === (rec156.droppedBySkip || []).length && Number(h156[0]) >= 13 && String(h156[3]) === String(NCHAIN150 - SUPP150(D156) - NOAUTO150),
  /* ⚠ `全量` 用 `>= 13` 而不是 `=== 13`：这一轮的 `全量` = 默认 focus 下的**全部**动作，而那个数**受真实仓库的门禁状态影响**
   *   （实测 2026-09-29：本仓 lint 因为一个文件超长而变红 ⇒ 诊断多出 `fixer.baseline-record` ⇒ 全量 13 → 14，
   *   于是写死 13 的这条**假红**）。要钉住的是"两个面同源 + 夹具真的挡下了 13 条"，不是那个总数恰好是 13。 */
  "人看=" + JSON.stringify(h156) + " / JSON=" + JSON.stringify(PA156) + " / 记录 skip=" + ((rec156 && rec156.droppedBySkip) || []).length);
const D156o = fs.mkdtempSync(path.join(os.tmpdir(), "looprep156o-"));
LL.saveLedger(D156o, { version: 1, rounds: [{ n: 1, at: "2026-09-28T00:00:00.000Z", phase: "blocked", issues: [], executed: [], counts: { blocker: 1, warn: 0, info: 0 }, plan: ["data.flow-gap:{}"] }] }, {});
const h156o = run153(["--status", "--dir=" + D156o]).out, j156o = jOf(["--status", "--json", "--dir=" + D156o]), PA156o = (j156o || {}).planAccount;
chk("★ N156 负向（**缺失不许当 0**）：老形状的台账 ⇒ 两个面**都**说「没记」（`recorded:false`、`planAll:null`、人看面「—」且明写「本台账一轮都没有」）—— `全量 0 条` 与 `planAll:0` **都不许**出现",
  !!PA156o && PA156o.recorded === false && PA156o.planAll === null && PA156o.droppedBySkip === null && PA156o.fieldFrom === null &&
  /全量 — 条/.test(h156o) && /本台账一轮都没有/.test(h156o) && !/全量 0 条/.test(h156o) &&
  JSON.stringify(paOf(h156o)) === JSON.stringify(["—", "1", "—", "—", "—", "—", "—"]),
  "JSON=" + JSON.stringify(PA156o) + " / 人看=" + JSON.stringify(paOf(h156o)));

H.done();
})().catch(e => { console.error("套件自身抛错：" + (e && e.stack)); process.exit(1); });
