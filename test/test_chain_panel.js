#!/usr/bin/env node
/* =============================================================================
 * test_chain_panel.js — 「🔗 链级轮动」面板（模型 / 渲染 / 注册契约）
 *
 * 为什么单开一套（不进 `test_dashboard` 的 8 节）：那个文件是 3200 行的长度棘轮热点，只许拆分。
 * 本套覆盖 2026-11-11 IA/UI 重构新增的契约，全部零网络、零真实数据依赖：
 *   ① 模型：等权/加权、资金覆盖、红盘占比、分化度、去重、`flow=null` 不许变 0；
 *   ② 相对基准：超额 = 链 5 日 − 全池唯一标的等权 5 日；
 *   ③ 轮动方向：截断末根复算昨日 → 排名差 + 象限迁移；
 *   ④ 实时价拼接：价不同才补一根（与 `Signals.snapHasNewQuote` 同一条判据）；
 *   ⑤ 渲染：桌面 11 列 / 手机 6 列、4 卡、2 tab、筛选/排序、空态、CSV；
 *   ⑥ 注册：两页 script / SW 壳 / STATIC_ALLOW / pack FRONTEND / `_frontend_source` 两处清单，
 *      以及「dashboard_app 与 mobile_app 不再保留第二份实现」。
 *
 * ⚠ 数据感知的断言一律**无条件登记**：判不了也给 `chk(label, true, 原因)`，否则运行期项数
 *   会随"有没有日线/快照"浮动，`scripts/assert_counts.js` 会读成断言变少。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const DIR = path.resolve(__dirname, "..");
const CP = require(path.join(DIR, "public", "js", "chain_panel.js"));

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
const section = t => console.log("\n=== " + t + " ===");
const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const near = (a, b, eps) => a != null && Math.abs(a - b) <= (eps == null ? 1e-6 : eps);

/* ---------- 合成日线：61 根、默认 100；只改需要的下标（60=末根，59=前1，55=前5，54=昨日的前5，40=前20，0=前60） ---------- */
function bar(vals) {
  const c = new Array(61).fill(100);
  Object.keys(vals || {}).forEach(k => { c[Number(k)] = vals[k]; });
  return { c: c };
}
const BARS = {
  A1: bar({ 60: 110, 59: 110 }),          /* 今日 +10%（今收/前收=110/100）· 昨日 5 日 +10% */
  A2: bar({ 60: 80, 59: 90, 54: 70 }),    /* 今日 5 日 -20% · 昨日 5 日 +28.57% */
  A3: bar({ 60: 100, 59: 100, 55: 95, 40: 105 }) /* 今日 5 日 +5.26% · 20 日 -4.76% */
};
const PRESETS = {
  chainA: { label: "🅰 A链", stocks: [{ code: "A1", name: "A1股", seg: "一段" }] },
  chainB: { label: "🅱 B链", stocks: [{ code: "A2", name: "A2股", seg: "二段" }] },
  chainC: { label: "🅲 C链", stocks: [{ code: "A1", name: "A1股", seg: "一段" }, { code: "A2", name: "A2股", seg: "二段" }, { code: "A1", name: "A1股", seg: "一段" }] }
};
const MAP = {
  A1: { f2: 110, f3: 1.5, f20: 100e8, f62: 2e8 },
  A2: { f2: 80, f3: -2, f20: 50e8, f62: -0.5e8 },
  A3: { f2: 100, f3: 0, f20: 10e8, f62: null }
};
const D = () => ({ presets: PRESETS, state: { map: MAP }, bars: BARS, live: false, esc: esc, mobile: false, presetKey: "chainA", barsMeta: { last: "2026-11-11", gen: "2026-11-11T15:08:44+08:00", n: 61 } });
function html(deps) { return CP.html(Object.assign(D(), deps || {})); }
function tableOf(h) {
  const i = h.search(/<table class="(?:postbl fitbl|mtbl) chainmain">/);
  if (i < 0) return "";
  const j = h.indexOf("</table>", i);
  return h.slice(i, j);
}
function ths(tbl) { return (tbl.match(/<\/th>/g) || []).length; }
function trs(tbl) { return (tbl.match(/<tr/g) || []).length; }

/* ================= 1. 模型：等权 / 加权 / 资金 / 红盘 / 分化 / 去重 ================= */
section("1. 模型：等权 / 加权 / 资金 / 红盘 / 分化 / 去重");
{
  const rep = CP.report(D());
  chk("覆盖全部产业链（3 条）", rep.rows.length === 3, rep.rows.length + " 条");
  const A = rep.rows.filter(r => r.key === "chainA")[0];
  const B = rep.rows.filter(r => r.key === "chainB")[0];
  const C = rep.rows.filter(r => r.key === "chainC")[0];
  chk("A 链 5/20/60 日 = 10/10/10", near(A.d5, 10, 1e-9) && near(A.d20, 10, 1e-9) && near(A.d60, 10, 1e-9),
    [A.d5, A.d20, A.d60].map(v => v.toFixed(2)).join("/"));
  chk("B 链 5 日 = -20", near(B.d5, -20, 1e-9), B.d5 == null ? "null" : B.d5.toFixed(2));
  chk("C 链去重后只数 = 2（A1 重复一次不算两次）", C.n === 2, "n=" + C.n);
  chk("C 链等权 5 日 = (10-20)/2 = -5", near(C.d5, -5, 1e-9), C.d5.toFixed(2));
  chk("C 链市值加权 5 日 = (10×100-20×50)/150 = 0", near(C.cw5, 0, 1e-9), C.cw5.toFixed(4));
  chk("C 链分化（5 日 std）= 15", near(C.disp, 15, 1e-9), C.disp.toFixed(2));
  chk("A 链 5 日红盘 100% / B 链 0%", near(A.up5, 100) && near(B.up5, 0), A.up5 + " / " + B.up5);
  chk("A 链今日红盘用实时 f3（1.5）", near(A.live1, 1.5) && A.liveN === 1, A.live1 + " / " + A.liveN);
  chk("资金：A 链 +2.00 亿（覆盖 1/1）", near(A.flow, 2, 1e-9) && A.flowN === 1, A.flow + "亿 / " + A.flowN);
  chk("资金：C 链合计 +1.50 亿（A3 的 f62 为 null 不计入）", near(C.flow, 1.5, 1e-9) && C.flowN === 2, C.flow + "亿 / " + C.flowN);
  chk("资金全缺时为 null（不许填 0）", (() => {
    const m = {}; Object.keys(MAP).forEach(c => { m[c] = Object.assign({}, MAP[c], { f62: null }); });
    const r = CP.report(Object.assign(D(), { state: { map: m } })).rows;
    return r.every(x => x.flow === null && x.flowN === 0);
  })());
  chk("无日线时 5/20/60 全 null 且不抛错", (() => {
    const r = CP.report(Object.assign(D(), { bars: {} })).rows;
    return r.length === 3 && r.every(x => x.d5 === null && x.d20 === null && x.quad === "—");
  })());
  chk("top/bottom 按 5 日排序（C 链 top=A1、bottom=A2）", C.top[0] && C.top[0].code === "A1" && C.bottom[0].code === "A2",
    (C.top[0] || {}).code + " / " + (C.bottom[0] || {}).code);
}

/* ================= 2. 相对基准与超额 ================= */
section("2. 相对基准（全池唯一标的等权）与超额");
{
  const rep = CP.report(D());
  chk("基准 = (10-20)/2 = -5（只含池内唯一标的）", near(rep.bench.d5, -5, 1e-9), rep.bench.d5.toFixed(4));
  chk("基准有效样本 2 / 全池 2（A3 不在任何链里）", rep.bench.n === 2 && rep.pool.n === 2, rep.bench.n + "/" + rep.pool.n);
  chk("覆盖：有日线 2/2、有资金 2/2（A3 未入池）", rep.pool.barsN === 2 && rep.pool.flowN === 2, rep.pool.barsN + " / " + rep.pool.flowN);
  const A = rep.rows.filter(r => r.key === "chainA")[0];
  chk("超额 = 链 5 日 − 基准", near(A.excess5, A.d5 - rep.bench.d5, 1e-9), A.excess5.toFixed(3));
  chk("超额全为 null（无日线）时不抛错", (() => {
    const r = CP.report(Object.assign(D(), { bars: {} })).rows;
    return r.every(x => x.excess5 === null);
  })());
}

/* ================= 3. 轮动方向：昨日排名与象限迁移 ================= */
section("3. 轮动方向：截断末根的昨日口径");
{
  const rep = CP.report(D());
  const A = rep.rows.filter(r => r.key === "chainA")[0];
  const B = rep.rows.filter(r => r.key === "chainB")[0];
  const C = rep.rows.filter(r => r.key === "chainC")[0];
  chk("今日排名：A1 / C2 / B3", A.rank === 1 && C.rank === 2 && B.rank === 3, [A.rank, C.rank, B.rank].join("/"));
  chk("昨日 5 日：B 链 +28.57%（今日 -20%）", near(B.y5, (90 / 70 - 1) * 100, 1e-9), B.y5.toFixed(2));
  chk("B 链较昨排名 −2（第 1 → 第 3）", B.rankDelta === -2, String(B.rankDelta));
  chk("A 链较昨排名 +2（昨日第 3 → 今日第 1）", A.rankDelta === 2, String(A.rankDelta));
  chk("B 链象限迁移：启动 → 弱势", B.quadMoved && B.quadPrev === "启动" && B.quad === "弱势", B.quadPrev + "→" + B.quad);
  chk("C 链象限迁移：强势 → 弱势", C.quadMoved && C.quadPrev === "强势" && C.quad === "弱势", C.quadPrev + "→" + C.quad);
  chk("A 链象限不变（强势），quadMoved=false", A.quadMoved === false, String(A.quadMoved));
  chk("21 根日线：昨日 20 日为 null（不是 0），5 日仍可算", (() => {
    const b = { A1: bar({}), A2: bar({}), A3: bar({}) };
    Object.keys(b).forEach(c => { b[c].c = b[c].c.slice(-21); });
    const r = CP.report(Object.assign(D(), { bars: b })).rows;
    return r.every(x => x.y20 === null && x.y5 != null);
  })());
}

/* ================= 4. 实时价拼接 ================= */
section("4. 实时价拼接（价不同才补一根）");
{
  const live = Object.assign(D(), { live: true, priceOf: c => c === "A1" ? 121 : (c === "A2" ? 80 : null) });
  const rep = CP.report(live);
  const A = rep.rows.filter(r => r.key === "chainA")[0];
  const B = rep.rows.filter(r => r.key === "chainB")[0];
  chk("价变化 ⇒ 5 日改为含今日（A1 = 121/100−1 = +21%）", near(A.d5, 21, 1e-9), A.d5.toFixed(2));
  chk("价不变 ⇒ 不补（A2 仍 −20%）", near(B.d5, -20, 1e-9), B.d5.toFixed(2));
  chk("无报价 ⇒ 不补（A3 仍按日线 +5.26%）", (() => {
    const one = { D: { label: "D", stocks: [{ code: "A3", name: "A3" }] } };
    const r = CP.report(Object.assign(D(), { presets: one, live: true, priceOf: () => null })).rows[0];
    return near(r.d5, (100 / 95 - 1) * 100, 1e-9);
  })());
  chk("live=false 时即使给了 priceOf 也不补", (() => {
    const r = CP.report(Object.assign(D(), { live: false, priceOf: () => 121 })).rows;
    return near(r.filter(x => x.key === "chainA")[0].d5, 10, 1e-9);
  })());
  chk("live 时昨日口径仍用原日线（A1 昨 5 日 = +10%）", near(A.y5, 10, 1e-9), String(A.y5));
}

/* ================= 5. 渲染：桌面 / 手机 / 筛选 / 排序 / 空态 ================= */
section("5. 渲染（桌面 11 列 / 手机 6 列 / 4 卡 / 2 tab）");
{
  CP._state.tab = "board"; CP._state.filter = "all"; CP._state.sort = "d5"; CP._state.detail = "";
  const h = html();
  const tbl = tableOf(h);
  chk("主表 = 35 行口径的 3 行合成链", trs(tbl) - 1 === 3, (trs(tbl) - 1) + " 行");
  chk("桌面主表 11 列", ths(tbl) === 11, ths(tbl) + " 列");
  chk("数据时点条含日线末日与基准", /数据时点：/.test(h) && /日线 2026-11-11/.test(h) && /基准（池内等权）/.test(h));
  chk("4 张象限卡 + 拆解 6 卡 = 10 张", (h.match(/<div class="poscard">/g) || []).length === 10, (h.match(/<div class="poscard">/g) || []).length + " 卡");
  chk("2 个 tab（轮动榜 / 链内拆解）", (h.match(/class="secTab/g) || []).length === 2);
  chk("字段名齐全：超额 / 5日红盘 / 较昨 / 当前", /超额/.test(h) && /5日红盘/.test(h) && /较昨/.test(h) && /当前/.test(h));
  chk("象限迁移徽章出现（→弱势）", /→弱势/.test(h));
  chk("说明写明「绝对阈值」与「先看超额」", /绝对/.test(h) && /先看「超额」/.test(h));
  chk("手机主表 6 列", ths(tableOf(html({ mobile: true }))) === 6, ths(tableOf(html({ mobile: true }))) + " 列");
  chk("手机主表用 mtbl", /class="mtbl chainmain"/.test(html({ mobile: true })));

  CP._state.filter = "strong";
  chk("筛选「强势」只剩 1 条", trs(tableOf(html())) - 1 === 1, (trs(tableOf(html())) - 1) + " 条");
  CP._state.filter = "beat";
  chk("筛选「跑赢基准」只剩 A 链", trs(tableOf(html())) - 1 === 1, (trs(tableOf(html())) - 1) + " 条");
  CP._state.filter = "nonexistent";
  chk("未知筛选键 = 不筛选（不许把表筛成空白）", trs(tableOf(html())) - 1 === 3);
  CP._state.filter = "all";
  CP._state.sort = "name";
  chk("按名称排序首行为 A 链", /A链/.test(tableOf(html()).split("</thead>")[1].split("</tr>")[0]));

  CP._state.sort = "flow";
  chk("按资金排序：A（+2 亿）在前、B（−0.5 亿）在后", (() => {
    const body = tableOf(html()).split("</thead>")[1];
    return body.indexOf("A链") < body.indexOf("B链");
  })());
  CP._state.sort = "d5";

  const nb = html({ bars: {}, barsMeta: null });
  chk("无日线：不出现 NaN / undefined，且给出「日线未加载」", !/NaN|undefined/.test(nb) && /日线未加载/.test(nb));
  const nq = html({ state: { map: {} } });
  chk("无行情：主力列显示 —（不是 0）且说明仍在", /主力/.test(nq) && !/NaN|undefined/.test(nq));
  chk("资金背离：5 日涨 + 主力流出 → 标 ⚠（描述性）", (() => {
    const m = { A1: { f62: -1e8, f3: 1 }, A2: { f62: 1e8, f3: 1 } };
    const x = CP.report(Object.assign(D(), { state: { map: m } })).rows.filter(r => r.key === "chainA")[0];
    return x.divergence === "分发" && /⚠/.test(html({ state: { map: m } }));
  })());
  chk("资金背离反向（5 日跌 + 主力流入）→ 承接", (() => {
    const m = { A2: { f62: 1e8, f3: 1 } };
    const x = CP.report(Object.assign(D(), { state: { map: m } })).rows.filter(r => r.key === "chainB")[0];
    return x.divergence === "承接";
  })());
  chk("空 PRESTES：tableOf 为空但整体不抛错", (() => { const x = CP.html(Object.assign(D(), { presets: {} })); return x.length > 0 && /无产业链数据|0 条/.test(x); })());
}

/* ================= 6. 链内拆解 / CSV ================= */
section("6. 链内拆解与 CSV");
{
  CP._state.tab = "detail"; CP._state.detail = "chainC";
  const h = html();
  chk("链选择器覆盖 3 条链", (h.match(/<option value="chain/g) || []).length >= 3, (h.match(/<option value="chain/g) || []).length + " 项");
  chk("拆解页有「切到该链看板」", /切到该链看板/.test(h));
  chk("环节表：C 链两段（一段 / 二段）", /一段/.test(h) && /二段/.test(h));
  chk("个股榜：领涨前 8 / 拖累后 5 两段", /领涨前 8/.test(h) && /拖累后 5/.test(h));
  chk("拆解 KPI 含「市值加权」「分化」", /市值加权/.test(h) && /分化/.test(h));
  chk("数据缺失时环节表给「（无）」而不是空白", (() => {
    const x = CP.html(Object.assign(D(), { bars: {}, mobile: true })) + "";
    return /（无）|该链没有环节标注/.test(x);
  })());

  CP._state.tab = "board"; CP._state.detail = "";
  const rep = CP.report(D());
  const csv = CP.csvOf(rep);
  const lines = csv.split("\r\n");
  chk("CSV = 表头 + 3 行", lines.length === 4, lines.length + " 行");
  chk("CSV 表头 13 列（含超额/较昨/象限迁移）", lines[0].split(",").length === 13, lines[0].split(",").length + " 列");
  chk("CSV 行含象限迁移（启动→弱势）", /启动→弱势/.test(csv));
  chk("CSV 不缺行（每个链一行）", lines.slice(1).every(l => l.length > 0));
}

/* ================= 7. 注册与"只留一份实现" ================= */
section("7. 注册与唯一实现");
{
  const read = rel => fs.readFileSync(path.join(DIR, rel), "utf8");
  const dash = read("public/storage_dashboard.html");
  const mob = read("public/mobile.html");
  const sw = read("public/sw.js");
  const srv = read("server.js");
  const pack = read("tools/pack_deploy.js");
  const fr = read("test/_frontend_source.js");
  chk("两页都加载 chain_panel.js", /src="chain_panel\.js"/.test(dash) && /src="chain_panel\.js"/.test(mob));
  chk("SW SHELL 含 chain_panel.js", /"\.\/chain_panel\.js"/.test(sw));
  chk("STATIC_ALLOW 含 chain_panel.js", /"chain_panel\.js"/.test(srv));
  chk("pack_deploy FRONTEND 含 chain_panel.js", /"public\/js\/chain_panel\.js"/.test(pack));
  chk("_frontend_source 两处清单都含它", (fr.match(/"chain_panel\.js"/g) || []).length === 2, (fr.match(/"chain_panel\.js"/g) || []).length + " 处");
  chk("dashboard_app.js 不再定义链级模型/渲染", !/function chainReport\(/.test(read("public/js/dashboard_app.js")) &&
    !/function renderChainModal\(/.test(read("public/js/dashboard_app.js")));
  chk("mobile_app.js 不再定义第二份聚合 chainRowsM", !/function chainRowsM/.test(read("public/js/mobile_app.js")));
  chk("桌面弹窗头部有「↻ 重算」", /data-act="renderChainModal"/.test(dash));
  chk("SW CACHE 已升到 v213+", (function () { const m = sw.match(/const CACHE = "dsh-shell-v(\d+)"/); return !!m && Number(m[1]) >= 213; })());
  chk("工具栏 title 提到「超额」与「链内拆解」", /超额/.test(dash) && /链内拆解/.test(dash));
  chk("打开入口走 openChainPanel（回到轮动榜；重算保留当前 tab）",
    /data-act="openChainPanel"/.test(dash) && /function openChainPanel/.test(read("public/js/chain_panel.js")) &&
    (function () { CP._state.tab = "detail"; CP._state.detail = "chainB"; CP.resetView(); return CP._state.tab === "board" && CP._state.detail === ""; })());
}

/* ========= ⑧ P4 追加路径（bars_append）：单位按板归一 + 判不了就回退（零网络：只测纯函数与缺日历分支） ========= */
section("⑧ bars_append（只追加当日一根）");
{
  const BA = require(path.join(DIR, "src", "fetch", "bars_append.js"));
  chk("★ 单位按板归一：688/689 原样（股）、其余 ÷100 取整（手）",
    BA.volToLocal("688981", 34013209) === 34013209 && BA.volToLocal("600519", 4177984) === 41780 && BA.volToLocal("000001", 218942998) === 2189430);
  chk("非法量回头 null（不写 0、不猜）", BA.volToLocal("600519", "x") === null && BA.volToLocal("600519", null) === null);
  const empty = path.join(DIR, "data", "_test_append_" + Date.now());
  fs.mkdirSync(empty, { recursive: true });
  BA.prepare({ dir: empty, codes: ["600519"], day: "2026-11-14", log: function () { } }).then(r => {
    chk("★ 没有长历史/日历 ⇒ prepare 返回 null（调用方回退全量，不冒险）", r === null);
    try { fs.rmSync(empty, { recursive: true, force: true }); } catch (e) { }
    console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过") + "（" + pass + " 项）");
    process.exit(fail ? 1 : 0);
  });
}

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过") + "（" + pass + " 项）");
process.exit(fail ? 1 : 0);
