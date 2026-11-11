#!/usr/bin/env node
/* =============================================================================
 * test_compare_panel.js — 「📊 多日对比」面板（模型 / 渲染 / 交互 / 注册契约）
 *
 * 为什么单开一套（不塞进 `test_dashboard` 的 8 节）：那个文件是长度棘轮热点，只许拆分。
 * 本套覆盖 2026-11-12 IA/UI 重构新增的契约，**零网络、零真实数据依赖**（全部合成）：
 *   ① normalize：每日 coverage 用**该日自己的** count+invalid（池扩容后旧日期不再被误判 partial）；
 *   ② 默认对：最近两个完整截面；手动「今日」不会被"自动对比日"覆盖；
 *   ③ 区间聚合：累计净额 / 逐日复利涨跌 / 有效天 / 覆盖门槛 / 末日有行 / null≠0；
 *   ④ 序列与缺档：「连续第 N 天」、缺行日、工作日缺档；
 *   ⑤ 渲染：2 tab / 4 KPI 卡 / 真实条数文案 / data-arg 全是合法 JSON / 手机卡片；
 *   ⑥ CSV：BOM 由下载侧加、正文 CRLF；注册：页面 / SW / STATIC_ALLOW / pack / _frontend_source；
 *   ⑦ 包声明是 `var`（「↻ 重载数据」才真能重赋值）。
 *
 * ⚠ 数据感知的断言一律**无条件登记**：判不了也给 `chk(label, true, 原因)`，否则运行期项数
 *   会随数据状态浮动，`scripts/assert_counts.js` 会读成断言变少。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const DIR = path.resolve(__dirname, "..");
const CP = require(path.join(DIR, "public", "js", "compare_panel.js"));
const HC = require(path.join(DIR, "src", "core", "history_core.js"));
const SG = require(path.join(DIR, "src", "core", "signals_core.js"));

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
const section = t => console.log("\n=== " + t + " ===");
const read = rel => fs.readFileSync(path.join(DIR, rel), "utf8");
const near = (a, b, eps) => a != null && Math.abs(a - b) <= (eps == null ? 1e-6 : eps);

/* 合成行：[name, price, chg, mainFlow, mainPct, amount, bf] */
const row = (name, price, chg, flow, pct, amount) => ({ name: name, price: price, chg: chg, mainFlow: flow, mainPct: pct, amount: amount, bf: 0 });
/* 直接构造 history_core 索引（绕过 MIN_SAMPLE=500 的日级门槛，便于小样本） */
function mkIndex(days) {
  return days.map(d => ({
    date: d.date, count: Object.keys(d.byCode).length, partial: d.partial === true,
    nonTrade: d.nonTrade === true, backfilled: !!d.backfilled, byCode: d.byCode
  }));
}
const DAYS = [
  { date: "20260914", byCode: { A: row("A股", 10, -1, -1e8, -2, 5e8), B: row("B股", 20, 2, 2e8, 4, 6e8), C: row("C股", 5, 0, 0, 0, 1e8) } },
  { date: "20260915", byCode: { A: row("A股", 11, 10, 3e8, 5, 7e8), B: row("B股", 19.8, -1, -2e8, -4, 8e8), D: row("D股", 9, 3, 1e8, 2, 3e8) } },
  { date: "20260916", byCode: { A: row("A股", 12, 9, 2e8, 4, 8e8), B: row("B股", 19, -4, -1e8, -3, 7e8), D: row("D股", 9.5, 5, 1e8, 2, 4e8) } },
  { date: "20260917", byCode: { A: row("A股", 13, 8, 1e8, 2, 9e8), B: row("B股", 18.5, -2.6, -5e7, -1, 6e8), D: row("D股", 10, 5, 1e8, 2, 5e8) } }
];
const IDX = mkIndex(DAYS);
function html(opts) {
  return CP.html(Object.assign({ index: IDX, core: HC, signals: SG, mobile: false }, opts || {}));
}

/* ================= 1. normalize：每日自己的覆盖（本轮核心口径修复） ================= */
section("1. normalize：每日覆盖用该日自己的行数（不再用窗口最大值）");
{
  const bundle = [
    { date: "20260914", count: 2, invalid: 0, partial: false, backfilled: true, rows: { "300058": ["蓝色光标", 12.5, -1, -5e7, -3, 1234567, 1] } },
    { date: "20260915", count: 2, invalid: 1, partial: false, nonTrade: true, backfilled: false, rows: { "300058": ["蓝色光标", 12.79, -0.7, 3e7, 6, 1500000, 0] } }
  ];
  const n = CP.normalize(bundle);
  chk("字段映射 = 导出契约（7 个键、顺序固定）", JSON.stringify(Object.keys(n[0].stocks["300058"])) === JSON.stringify(["name", "price", "chg", "mainFlow", "mainPct", "amount", "bf"]));
  chk("per-day pool = count + invalid（不是别的日期的 count）", n[0].coverage.pool === 2 && n[1].coverage.pool === 3, n.map(x => x.coverage.pool).join("/"));
  chk("nonTrade / backfilled 原样搬", n[1].nonTrade === true && n[0].nonTrade === false && !!n[0]._backfill && !n[1]._backfill);
  const wide = HC.buildIndex(CP.normalize([
    { date: "20260914", count: 900, invalid: 0, partial: false, rows: Big(900, 10) },
    { date: "20260915", count: 1100, invalid: 0, partial: false, rows: Big(1100, 11) }
  ]));
  chk("★ 900 / 1100 两只池：旧日期（900）不再被窗口最大值（1100）判成 partial ⇒ 20 天全部可选",
    wide.length === 2 && wide.every(d => d.partial === false), wide.map(d => d.date + ":" + d.partial).join(" / "));
}
function Big(n, price) {
  const rows = {};
  for (let i = 0; i < n; i++) rows["C" + i] = ["股" + i, price, 1, 1e6, 0.1, 1e7, 0];
  return rows;
}

/* ================= 2. 默认对：最近两个完整截面，且手动今日不被覆盖 ================= */
section("2. 默认对 / 手动今日 / partial 跳过");
{
  const auto = CP.autoPair(IDX);
  chk("默认对 = 最后两个完整截面", auto.today === 3 && auto.prev === 2, auto.today + " / " + auto.prev);
  const withPartial = mkIndex([
    Object.assign({}, DAYS[0]),
    Object.assign({}, DAYS[1], { partial: true }),
    Object.assign({}, DAYS[2])
  ]);
  const ap = CP.autoPair(withPartial);
  chk("自动跳过 partial（今日=最后完整日，对比日=再前一个完整日）", ap.today === 2 && ap.prev === 0, ap.today + " / " + ap.prev);
  const allPartial = mkIndex([Object.assign({}, DAYS[0], { partial: true }), Object.assign({}, DAYS[1], { partial: true })]);
  chk("全部 partial 时退化为最近两日并标 degraded", (function () { const x = CP.autoPair(allPartial); return x.degraded === true && x.today === 1 && x.prev === 0; })());
  CP.reset(); CP.ui.today = "1"; CP.ui.prev = "auto";
  const rp = CP.resolvePair(IDX);
  chk("★ 手动指定今日 + 自动对比日：今日**不被**自动值覆盖（旧实现会被覆盖）", rp.ti === 1 && rp.pi === 0, "ti/pi=" + rp.ti + "/" + rp.pi);
  CP.ui.prev = "3";
  const rp2 = CP.resolvePair(IDX);
  chk("对比日 ≥ 今日时自动回退到今日前一个完整日", rp2.ti === 1 && rp2.pi === 0, "ti/pi=" + rp2.ti + "/" + rp2.pi);
  CP.reset();
}

/* ================= 3. 区间聚合：求和 / 复利 / 覆盖门槛 / 末日有行 / null≠0 ================= */
section("3. 区间聚合（4 个存档日）");
{
  const agg = CP.rangeAgg(IDX, 0, 3);
  chk("区间天 / 覆盖门槛（80%）正确", agg.N === 4 && agg.need === 4, agg.N + " 天 / 需 " + agg.need + " 天");
  const A = agg.rows.filter(x => x.code === "A")[0], B = agg.rows.filter(x => x.code === "B")[0], D = agg.rows.filter(x => x.code === "D")[0];
  chk("累计净额 = 逐日相加（A = -1+3+2+1 = 5e8）", A && near(A.flow, 5e8), A && (A.flow / 1e8).toFixed(2) + "亿");
  chk("区间涨跌 = 逐日复利（A = 0.99×1.10×1.09×1.08 − 1）", A && near(A.chg, (0.99 * 1.10 * 1.09 * 1.08 - 1) * 100, 1e-9), A && A.chg.toFixed(2) + "%");
  chk("红盘天 / 有效天按日计", A && A.upDays === 3 && A.flowDays === 4, A && A.upDays + "/" + A.flowDays);
  chk("只在末日出现的标的才参与（C 已退出 ⇒ 不在 rows）", !agg.rows.some(x => x.code === "C"));
  chk("末日有行但覆盖不足的标的保留在 rows、不进 eligible（D 只有 3/4 天）", !!D && D.rowDays === 3 && CP.eligible(agg, "flow").every(x => x.code !== "D"), D && D.rowDays + " 天");
  chk("资金有效天不足的标的不进资金榜（C/D 均被门槛挡住）", CP.eligible(agg, "flow").map(x => x.code).sort().join(",") === "A,B");
  chk("涨跌榜门槛同源（A/B 两日以上有涨跌 ⇒ 入选；D 只有 3 天 ⇒ 不入选）", CP.eligible(agg, "chg").map(x => x.code).sort().join(",") === "A,B");
  const zero = CP.rangeAgg(mkIndex([
    { date: "20260914", byCode: { Z: row("Z股", 1, 0, 0, 0, 1e8) } },
    { date: "20260915", byCode: { Z: row("Z股", 1, 0, null, null, 1e8) } }
  ]), 0, 1);
  const Z = zero.rows[0];
  chk("null 资金 ≠ 0：有效天只算有值的日子", Z.flowDays === 1 && Z.flow === 0, "flowDays=" + Z.flowDays);
}

/* ================= 4. 逐日序列 / 连续 / 缺档 ================= */
section("4. 逐日序列 / 连续第 N 天 / 缺档");
{
  const s = CP.seriesOf(IDX, "A", 0, 3);
  chk("逐日序列长度 = 区间天，且带运行中的连续号", s.length === 4 && s[3].runSign === 1 && s[3].runDays === 3, "末行 ↑" + s[3].runDays);
  const sC = CP.seriesOf(IDX, "C", 0, 3);
  chk("中途无行的标的：缺行日标 missing（不是补 0）", sC[0].missing === false && sC[1].missing === true && sC.length === 4);
  const gaps = CP.gaps(mkIndex([{ date: "20260914", byCode: {} }, { date: "20260917", byCode: {} }]));
  chk("工作日缺档点名（09-15/09-16；周末不算）", gaps.join(",") === "20260915,20260916", gaps.join(","));
  const st = CP.streakOf(IDX, 3, "A", SG);
  chk("连续天数复用 Signals.flowStreak（A 截至末日 = 3 天净流入）", !!st && st.sign === 1 && st.days === 3, st && (st.sign + " / " + st.days));
  chk("没有 Signals 注入时返回 null（界面显示 —，不是 0）", (function () {
    CP.reset(); CP.act("stock", "A");
    const r = CP.html({ index: IDX, core: HC, mobile: false });
    return r.indexOf("信号内核未加载") >= 0;
  })());
}

/* ================= 5. 两日 KPI / 进出榜拆分 ================= */
section("5. 两日 KPI / 进出榜拆分");
{
  const view = HC.compare(IDX, 1, 0, { top: 1e9, guard: false });
  const k = CP.kpiDelta(IDX, 1, 0, view);
  chk("可比只数 = 两日都有有效数据的标的（A/B）", k.comparable === 2, "可比 " + k.comparable);
  chk("可比合计净额：昨 (-1+2)=1e8 → 今 (3-2)=1e8", near(k.sPrev, 1e8) && near(k.sNow, 1e8) && near(k.dFlow, 0), "昨 " + (k.sPrev / 1e8) + " / 今 " + (k.sNow / 1e8));
  chk("涨跌家数（今日 A/B/D = 2 涨 1 跌）", k.up === 2 && k.dn === 1 && k.flat === 0, k.up + "/" + k.dn + "/" + k.flat);
  chk("资金反转条数 = 全量（不受 top 截断）", view.turnIn.length === 1 && view.turnOut.length === 1, view.turnIn.length + "/" + view.turnOut.length);
  const split = CP.enteredSplit(IDX, 1, 0, [{ code: "D" }]);
  chk("进出榜拆分：更早存档出现过 ⇒ 算「补回」", split.seen === 0 && split.never === 1);
  const split2 = CP.enteredSplit(IDX, 3, 2, [{ code: "A" }, { code: "D" }]);
  chk("拆分对窗口内出现过的代码记 seen", split2.seen === 2 && split2.never === 0);
}

/* ================= 6. 渲染：桌面（2 tab / 4 卡 / 真实条数 / data-arg） ================= */
section("6. 渲染：桌面");
{
  CP.reset();
  const h = html();
  chk("含「对比区间」与两个 tab", h.indexOf("对比区间") >= 0 && h.indexOf("两日变化") >= 0 && h.indexOf("区间累计") >= 0);
  chk("4 张 KPI 卡", (h.match(/class="poscard"/g) || []).length >= 4, (h.match(/class="poscard"/g) || []).length + " 张");
  chk("时间条报存档天数/最近只数", /存档 4 天/.test(h) && /2026-09-17/.test(h));
  /* 真实条数：30 只全部由负转正，标题必须写 30 而不是被 top:20 截断成 20 */
  const d1 = {}, d2 = {};
  for (let i = 0; i < 30; i++) {
    d1["R" + i] = row("R" + i, 10, -1, -1e8, -2, 5e8);
    d2["R" + i] = row("R" + i, 11, 2, 1e8, 2, 6e8);
  }
  const bigIdx = mkIndex([{ date: "20260914", byCode: d1 }, { date: "20260915", byCode: d2 }]);
  CP.reset();
  const hb = CP.html({ index: bigIdx, core: HC, signals: SG, mobile: false });
  chk("★ 榜单标题用真实条数（共 30 只 · 显示前 20），不是把 20 当总数", /共 30 只 · 显示前 20/.test(hb), (hb.match(/共 \d+ 只[^<]*/) || [""])[0]);
  chk("只渲染前 20 行/榜（limit 默认 20）", (hb.match(/class="cmpRow"/g) || []).length === 40, (hb.match(/class="cmpRow"/g) || []).length + " 行（转正 20 + 涨幅 20）");
  const args = [...h.matchAll(/data-arg="([^"]*)"/g)].map(m => m[1].replace(/&quot;/g, '"'));
  chk("所有 data-arg 都是合法 JSON 数组（防「字面量单引号」静默错参）", args.length > 0 && args.every(a => { try { return Array.isArray(JSON.parse(a)); } catch (e) { return false; } }), args.length + " 处");
  chk("无内联 on*（CSP 已禁）", !/\son[a-z]+\s*=/.test(h));
  chk("区间 tab：累计区间 + 覆盖门槛 + 近 5 日芯片", (function () {
    CP.reset(); CP.act("tab", "range"); const r = CP.html({ index: IDX, core: HC, signals: SG, mobile: false });
    return r.indexOf("累计区间") >= 0 && r.indexOf("近 5 日") >= 0 && /覆盖门槛 4 天/.test(r);
  })());
  chk("个股轨迹：逐日明细 + SVG + 缺档行", (function () {
    CP.reset(); CP.act("stock", "C"); const r = CP.html({ index: IDX, core: HC, signals: SG, mobile: false });
    return r.indexOf("逐日明细") >= 0 && r.indexOf("cmpsvg") >= 0 && r.indexOf("缺档") >= 0;
  })());
  CP.reset();
}

/* ================= 7. 渲染：手机（卡片列表，不铺宽表） ================= */
section("7. 渲染：手机");
{
  CP.reset();
  const h = html({ mobile: true });
  chk("手机用卡片列表（.cmpitem）", (h.match(/class="cmpitem"/g) || []).length > 0, (h.match(/class="cmpitem"/g) || []).length + " 张卡");
  chk("手机两日/区间列表不渲染宽表", !/<table class="postbl cmpmin">/.test(h));
  chk("手机仍有 2 tab 与 4 KPI 卡", h.indexOf("两日变化") >= 0 && h.indexOf("区间累计") >= 0 && (h.match(/class="poscard"/g) || []).length >= 4);
  CP.reset();
}

/* ================= 8. CSV / 包声明 / 注册契约 ================= */
section("8. CSV / 包声明 / 注册");
{
  chk("CSV 正文 CRLF（BOM 由下载侧加）", CP.csvText(["a", "b"], [[1, 2]]).indexOf("a,b\r\n1,2\r\n") === 0);
  chk("CSV 会转义逗号/引号", CP.csvText(["a"], [['x,y"z']]) === 'a\r\n"x,y""z"\r\n', JSON.stringify(CP.csvText(["a"], [['x,y"z']])));
  const xss = CP.html({ index: mkIndex([{ date: "20260914", byCode: { X: row("<img src=x>", 1, 1, 1e8, 1, 1e8) } }, { date: "20260915", byCode: { X: row("<img src=x>", 1.1, 1, 2e8, 1, 1e8) } }]), core: HC, signals: SG, mobile: false });
  chk("数据里的名称会被转义（不注入 HTML）", xss.indexOf("<img src=x>") < 0 && xss.indexOf("&lt;img") >= 0);
  const agg = CP.rangeAgg(IDX, 0, 3);
  const csv = CP.csvOf("rangeIn", CP.eligible(agg, "flow"), { N: agg.N, index: IDX, to: 3 });
  chk("区间 CSV 表头/行数正确（含「连续」列）", /累计净额\(亿\)/.test(csv) && /连续/.test(csv) && csv.split("\r\n").length === CP.eligible(agg, "flow").length + 2, csv.split("\r\n").length + " 行");
  chk("两日 CSV 导出全部（不是只导前 20）", (function () {
    const v = HC.compare(IDX, 1, 0, { top: 1e9, guard: false });
    return CP.csvOf("turnIn", v.turnIn).split("\r\n").length === v.turnIn.length + 2;
  })());
  const HE = require(path.join(DIR, "src", "server", "history_export.js"));
  const txt = HE.buildText([{ date: "20260914", count: 1, invalid: 0, partial: false, backfilled: false, byCode: { X: row("X股", 1, 1, 1e6, 1, 1e7) } }], 20);
  chk("★ 包用 `var HISTORY_RECENT`（否则「↻ 重载数据」再注入一次会抛 has already been declared）",
    /var HISTORY_RECENT = \[/.test(txt) && !/const HISTORY_RECENT/.test(txt));
  /* 同一类缺陷的其余四个浏览器包（cyq / 板块 / 回测 / 选股）——生成器都改成 var，重载才真生效。 */
  const PACK_DECL = [["src/server/history_export.js", "HISTORY_RECENT"], ["src/fetch/cyq_fetch.js", "CYQ"],
    ["src/fetch/fetch_sectors.js", "SECTORS"], ["src/core/backtest_core.js", "BACKTEST"], ["src/core/picks_tools.js", "PICKS"]];
  chk("★ 五个浏览器数据包都输出 var（const 会让「↻ 重载」再注入抛 already declared）",
    PACK_DECL.every(([f, n]) => read(f).indexOf('"var ' + n + " = ") >= 0 && read(f).indexOf('"const ' + n + " = ") < 0),
    PACK_DECL.map(([f, n]) => n + ":" + (read(f).indexOf('"var ' + n + " = ") >= 0 ? "var" : "?")).join(" "));
  const dash = read("public/storage_dashboard.html"), mob = read("public/mobile.html"), sw = read("public/sw.js");
  const srv = read("server.js"), pack = read("tools/pack_deploy.js"), fr = read("test/_frontend_source.js");
  chk("桌面页加载 compare_panel.js（在 chain_panel.js 之后）", /chain_panel\.js"><\/script>\s*<script src="compare_panel\.js"/.test(dash));
  chk("手机页加载 compare_panel.js 且有入口", /<script src="compare_panel\.js"><\/script>/.test(mob) && /data-act="openCompareM"/.test(mob));
  chk("SW SHELL 含 compare_panel.js 且 CACHE 已升到 v215+", /"\.\/compare_panel\.js"/.test(sw) && (function () { const m = sw.match(/const CACHE = "dsh-shell-v(\d+)"/); return !!m && Number(m[1]) >= 215; })());
  chk("STATIC_ALLOW 含 compare_panel.js", /"compare_panel\.js"/.test(srv));
  chk("pack_deploy FRONTEND 含 compare_panel.js", /"public\/js\/compare_panel\.js"/.test(pack));
  chk("_frontend_source 两处清单都含它", (fr.match(/"compare_panel\.js"/g) || []).length === 2, (fr.match(/"compare_panel\.js"/g) || []).length + " 处");
  chk("dashboard_app.js 不再定义渲染/normalize，只留指针", !/function renderCompareModal/.test(read("public/js/dashboard_app.js")) &&
    !/function cmpReportHtml/.test(read("public/js/dashboard_app.js")) && /已拆分到 compare_panel\.js/.test(read("public/js/dashboard_app.js")));
  chk("全局入口齐全（桌面 @open / 手机 chip / 信号面板 jump 都靠它）",
    /window\.renderCompareModal = renderCompareModal/.test(read("public/js/compare_panel.js")) &&
    /window\.loadHistoryPack = loadHistoryPack/.test(read("public/js/compare_panel.js")) &&
    /window\.cmpJump = cmpJump/.test(read("public/js/compare_panel.js")) &&
    /window\.openCompareM = openCompareM/.test(read("public/js/compare_panel.js")));
}

/* ================= 9. 空态 / 状态迁移 ================= */
section("9. 空态与状态迁移（Node 不触 DOM）");
{
  CP.reset();
  CP.act("tab", "range"); chk("tab 迁移（Node 下只改状态，不抛 document）", CP.ui.tab === "range");
  CP.act("minFlow", "0.5"); chk("阈值迁移", near(CP.ui.minFlowYi, 0.5));
  CP.act("limit", "all"); chk("显示条数迁移", CP.ui.limit === 1000);
  CP.act("today", "1"); chk("今日迁移", CP.ui.today === "1");
  CP.reset(); CP.act("tab", "range");
  const empty = CP.html({ index: mkIndex([{ date: "20260914", byCode: { X: row("X", 1, 0, null, null, 1e8) } }, { date: "20260915", byCode: { X: row("X", 1, 0, null, null, 1e8) } }]), core: HC, signals: SG, mobile: false });
  chk("资金整列缺失时榜单说清原因（不是假装 0）", /资金字段缺失|有效天达标/.test(empty), "empty hint");
  const one = CP.html({ index: mkIndex([{ date: "20260914", byCode: { X: row("X", 1, 0, 1, 0, 1) } }]), core: HC, signals: SG, mobile: false });
  chk("只有 1 天时给出补历史提示", /只有 1 天可用存档/.test(one));
  CP.reset();
}

console.log("\n" + "=".repeat(56));
console.log("多日对比面板：通过 " + pass + " 项，失败 " + fail + " 项");
if (fail) process.exit(1);
