#!/usr/bin/env node
/* =============================================================================
 * test_lhb_ops.js — 龙虎榜页「多日痕迹 + IA/UI」（2026-11-13）的离线守卫
 *
 * 四层，**零网络、零浏览器**（临时目录夹具；CI 可跑）：
 *   ① `src/server/lhb_hist.js` 的纯函数 `histOf`：窗口 / 次数 / 累计 / 连续 / 缺档 / 不补 0；
 *   ② `apply` 注入面：存档 + 当日实时行、窗口终点、滞后榜单不入统计、幂等、无榜单日不抛；
 *   ③ `public/js/lhb_ops.js` 的纯函数（vm 装载真实模块）：KPI 映射 / 行排序 / 连续文案 / 覆盖口径 / 空态；
 *   ④ 页面契约：锚点、脚本顺序、四处登记、工具栏分组、证据折叠、窄屏列类名、行数上限。
 *
 * 判据：`node test/test_lhb_ops.js`（< 1s）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm"), os = require("os");
const DIR = path.resolve(__dirname, "..");
const read = p => fs.readFileSync(path.join(DIR, p), "utf8");

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}

console.log("=== 1. lhb_hist.histOf：多日统计口径（纯函数，零 IO） ===");
const H = require(path.join(DIR, "src", "server", "lhb_hist.js"));
{
  const d1 = "2026-11-10", d2 = "2026-11-11", d3 = "2026-11-12";
  const entries = [
    { day: d1, rows: [{ code: "600001", name: "A", net: 1e8, orgNet: 2e7 }, { code: "600002", name: "B", net: -2e7, orgNet: null }] },
    { day: d2, rows: [{ code: "600001", name: "A", net: 1e8, orgNet: 1e7 }, { code: "600003", name: "C", net: 5e7, orgNet: 3e7 }] },
    { day: d3, rows: [{ code: "600001", name: "A", net: 1e8, orgNet: 1e7 }, { code: "600003", name: "C", net: 5e7, orgNet: null }] }
  ];
  const cal = [d1, d2, d3];
  const h = H.histOf(entries, { day: d3, cal: cal });
  chk("① 窗口 from/to/days 与日历来源", h.ok && h.from === d1 && h.to === d3 && h.days === 3 && h.calSrc === "calendar" && h.gaps === 0,
    JSON.stringify({ from: h.from, to: h.to, days: h.days, calSrc: h.calSrc }));
  const A = h.byCode["600001"];
  chk("② 单只：次数 / 累计净买 / 累计机构 / 有机构数据天数 / 首末", A && A.n === 3 && A.net === 3e8 && A.org === 4e7 && A.orgN === 3 && A.first === d1 && A.last === d3, JSON.stringify(A));
  chk("③ 连续在榜 = 3；只出现 1 次的从 0 起算", A && A.streak === 3 && A.gap === false && h.byCode["600002"].streak === 0 && h.byCode["600003"].streak === 2);
  chk("④ 机构缺失的天**不补 0**：C 的 org 只由 1 天求和 / orgN=1，B 的 org 保持 null",
    h.byCode["600003"].org === 3e7 && h.byCode["600003"].orgN === 1 && h.byCode["600002"].org === null, JSON.stringify(h.byCode["600002"]));
  chk("⑤ topOrg：只收有机构数据的天、按累计机构降序；未传 codes 时 onToday=null（不硬猜）",
    h.topOrg.length === 2 && h.topOrg[0].code === "600001" && h.topOrg[1].code === "600003" &&
    h.topOrg[0].onToday === null, JSON.stringify(h.topOrg.map(x => x.code + ":" + x.onToday)));
  chk("⑥ topN：按上榜次数降序（tie 用 |净买|）", h.topN[0].code === "600001" && h.topN[0].n === 3 && h.topN[1].n === 2);
  const h2 = H.histOf([entries[0], entries[2]], { day: d3, cal: cal });
  chk("⑦ 日历里有交易日但无存档 ⇒ gaps=1，连续数截断并标 gap（页面显示 ≥N）",
    h2.gaps === 1 && h2.byCode["600001"].streak === 1 && h2.byCode["600001"].gap === true, JSON.stringify(h2.byCode["600001"]));
  const h3 = H.histOf(entries, { day: d3, cal: cal, codes: ["600001"] });
  chk("⑧ codes 过滤只影响 byCode（topOrg 仍覆盖全窗口，且 onToday 有值）",
    Object.keys(h3.byCode).join() === "600001" && h3.topOrg.length === 2 && h3.total === 3 &&
    h3.topOrg[0].onToday === true && h3.topOrg[1].onToday === false, JSON.stringify(h3.topOrg.map(x => x.code + ":" + x.onToday)));
  const h4 = H.histOf([], { day: d3 });
  chk("⑨ 没有任何存档 ⇒ ok:false + why，不伪造 0",
    h4.ok === false && !!h4.why && Object.keys(h4.byCode).length === 0 && h4.topOrg.length === 0 && h4.topN.length === 0);
  chk("⑩ 坏档数原样透传（判不了就说判不了）", H.histOf(entries, { day: d3, cal: cal, bad: 2 }).bad === 2);
  chk("⑪ 窗口内没出现过的代码**不进** byCode（不补 0 次）",
    H.histOf(entries, { day: d3, cal: cal, codes: ["600001", "699999"] }).byCode["699999"] == null);
  chk("⑫ 负向：把「不补 0」改成补 0 ⇒ ④ 的判据为假",
    (function () { const b = Object.assign({}, h.byCode["600002"], { org: 0 }); return !(b.org === null); })());
}

console.log("=== 2. lhb_hist.apply：注入 payload（临时数据根夹具） ===");
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-lhbhist-"));
  const mk = (d, rows) => fs.writeFileSync(path.join(tmp, d.replace(/-/g, "") + ".json"), JSON.stringify({ schema: 1, day: d, lhb: { day: d, rows: rows } }), "utf8");
  mk("2026-11-10", [{ code: "600001", name: "A", net: 1e8, orgNet: 2e7 }]);
  mk("2026-11-11", [{ code: "600001", name: "A", net: 1e8, orgNet: 1e7 }]);
  /* 滞后榜单（文件日 11-09、榜单日 11-06）——绝不能进统计 */
  fs.writeFileSync(path.join(tmp, "20261109.json"), JSON.stringify({ schema: 1, day: "2026-11-09", lhb: { day: "2026-11-06", rows: [{ code: "600001", net: 9e9 }] } }), "utf8");
  H._cacheReset();
  const cal = ["2026-11-10", "2026-11-11", "2026-11-12"];
  const p = { lhb: { day: "2026-11-12", rows: [{ code: "600001", name: "A", net: 1e8, orgNet: 1e7 }, { code: "600009", name: "Z", net: 1e7, orgNet: null }] } };
  const hist = H.apply(p, { dir: tmp, cal: cal });
  chk("① 存档 2 天 + 当日实时行 = 3 天窗口；滞后榜单不入统计",
    hist.ok && hist.days === 3 && hist.from === "2026-11-10" && hist.to === "2026-11-12", JSON.stringify({ days: hist.days, from: hist.from, to: hist.to }));
  chk("② 当日实时行参与统计（600009 只今天上榜 ⇒ n=1）", hist.byCode["600009"] && hist.byCode["600009"].n === 1);
  chk("③ 注入位置是 `payload.lhb.hist`，不改 rows", Array.isArray(p.lhb.rows) && p.lhb.rows.length === 2 && p.lhb.hist === hist);
  const again = H.apply(p, { dir: tmp, cal: cal });
  chk("④ 幂等：同输入再跑一次结果一致", JSON.stringify(again) === JSON.stringify(hist));
  const p2 = { lhb: { day: "2026-11-11", rows: [{ code: "600001", name: "A", net: 1e8, orgNet: 1e7 }] } };
  const h2 = H.apply(p2, { dir: tmp, cal: cal });
  chk("⑤ 窗口终点取 **payload.lhb.day**（11-11 的 payload 不得吃到 11-12 的存档）",
    h2.ok && h2.to === "2026-11-11" && h2.days === 2, JSON.stringify({ to: h2.to, days: h2.days }));
  const p3 = { lhb: { day: null, rows: [] } };
  const h3 = H.apply(p3, { dir: tmp });
  chk("⑥ 上游没有榜单日 ⇒ ok:false 且不抛", !!h3 && h3.ok === false && !!h3.why);
  fs.rmSync(tmp, { recursive: true, force: true });
  H._cacheReset();
}

console.log("=== 3. lhb_ops.js 纯函数（vm 装载真实模块） ===");
let O = null;
{
  const sb = { window: {}, document: { getElementById: function () { return null; }, addEventListener: function () {}, querySelectorAll: function () { return []; } },
    console: console, setTimeout: setTimeout, location: {} };
  try { vm.createContext(sb); vm.runInContext(read("public/js/lhb_ops.js"), sb, { filename: "lhb_ops.js" }); O = sb.window.LhbOps; }
  catch (e) { O = null; }
  chk("① 可加载（无 DOM 也不抛）且导出面齐全", !!O && ["mount", "render", "onDrawer", "_pure"].every(k => O[k] != null), O ? Object.keys(O).join("/") : "装载失败");
  if (!O) { console.log("\n✗ 模块装载失败，后续判不了"); process.exit(1); }
  const P = O._pure;
  chk("② KPI → 控件映射（点芯片，不复制筛选逻辑）",
    P.kpiTarget("net") === "onlyNetBuy" && P.kpiTarget("org") === "onlyOrg" && P.kpiTarget("count") === "fltAll" &&
    P.kpiTarget("zt") === "__limitup__" && P.kpiTarget("side") == null);
  const hist = { ok: true, from: "2026-10-19", to: "2026-11-12", days: 19, gaps: 0, calSrc: "calendar", bad: 0,
    byCode: { "600001": { n: 3, org: 4e7, gap: false, streak: 3, last: "2026-11-12" }, "600002": { n: 1, org: null, gap: false, streak: 0, last: "2026-11-11" } } };
  const rows = [{ code: "600001", name: "A", net: 1e7 }, { code: "600002", name: "B", net: -1e7 }, { code: "600003", name: "C", net: 1e7 }];
  const list = P.histRowsOf(rows, hist, "n");
  chk("③ histRowsOf：只留窗口内出现过的代码，按次数降序", list.length === 2 && list[0].row.code === "600001", list.map(x => x.row.code).join(","));
  chk("④ 连续文案：缺档显示 ≥N、正常显示 N、无数据给 —",
    P.streakText({ streak: 2, gap: true }) === "≥2" && P.streakText({ streak: 2, gap: false }) === "2" && P.streakText(null) === "—");
  chk("⑤ 覆盖口径含天数/起止，缺档时点名",
    /19 个交易日/.test(P.covText(hist)) && /2026-10-19 ~ 2026-11-12/.test(P.covText(hist)) && /2 个交易日无存档/.test(P.covText(Object.assign({}, hist, { gaps: 2 }))));
  chk("⑥ 空态三态分开说（判不了 / 没存档 / 窗口内 0 条）",
    P.panelEmpty(null, 0) !== P.panelEmpty({ ok: false, why: "x" }, 0) && P.panelEmpty({ ok: false, why: "x" }, 0) === "x" && /没有可统计/.test(P.panelEmpty(hist, 0)));
  chk("⑦ 负向：hist.ok=false 时不得返回任何行（宁可空表给理由）", P.histRowsOf(rows, { ok: false }, "n").length === 0);
  chk("⑧ 行排序可切到「累计机构」档（面板默认按次数，机构档给 Top 用）",
    P.histRowsOf(rows, hist, "org")[0].row.code === "600001");
}

console.log("--- 3b. 交互接线（假 DOM：KPI 点芯片 / 清空筛选 / 跳转）---");
{
  function el(id) {
    const s = new Set();
    const o = { id: id, value: "", hidden: false, clicked: 0, dispatched: 0,
      classList: { add: c => s.add(c), remove: c => s.delete(c),
        toggle: (c, on) => { if (on === undefined) { if (s.has(c)) s.delete(c); else s.add(c); } else if (on) s.add(c); else s.delete(c); },
        contains: c => s.has(c) },
      addEventListener: function () {}, dispatchEvent: function () { o.dispatched++; }, click: function () { o.clicked++; } };
    return o;
  }
  const ids = {}, H = {};
  const doc = { getElementById: function (id) { return ids[id] || (ids[id] = el(id)); },
    addEventListener: function (t, f) { (H[t] = H[t] || []).push(f); }, querySelectorAll: function () { return []; } };
  const sb2 = { window: {}, document: doc, console: console, setTimeout: setTimeout, location: {},
    Event: function (t, o) { this.type = t; this.bubbles = !!(o && o.bubbles); } };
  let O2 = null;
  try { vm.createContext(sb2); vm.runInContext(read("public/js/lhb_ops.js"), sb2, { filename: "lhb_ops.js" }); O2 = sb2.window.LhbOps; O2.mount({ state: null }); }
  catch (e) { O2 = null; }
  const fire = target => (H.click || []).forEach(f => f({ target: target }));
  chk("⑨ mount 真的接上 document 级 click（不是只定义函数）", !!O2 && (H.click || []).length > 0);
  fire({ closest: s => (s === "[data-kpi]" ? { getAttribute: () => "org" } : null) });
  chk("⑩ 点「机构净买」KPI ⇒ 只点一次 #onlyOrg（复用已绑定芯片）", ids.onlyOrg.clicked === 1);
  fire({ closest: s => (s === "[data-kpi]" ? { getAttribute: () => "zt" } : null) });
  chk("⑪ 点「涨停家数」KPI ⇒ 跳 /limitup（它不在本页筛）", sb2.location.href === "/limitup");
  const qel = doc.getElementById("q"); qel.value = "600001";
  fire({ closest: s => (s === "button, a" ? { id: "btnClearFlt" } : null) });
  chk("⑫ 清空筛选：清 q（派发 input 让 app 同步）+ 回到「全部」", qel.value === "" && qel.dispatched > 0 && doc.getElementById("fltAll").clicked === 1);
  const before = doc.getElementById("fltAll").clicked;
  qel.value = ""; doc.getElementById("fltAll").classList.add("on");
  fire({ closest: s => (s === "button, a" ? { id: "btnClearFlt" } : null) });
  chk("⑬ 负向：已经是「全部」且没筛选 ⇒ 不再点它（不制造多余重画）", doc.getElementById("fltAll").clicked === before);
}

console.log("--- 3c. 抽屉「多日上榜」块（假 DOM）---");
{
  let inserted = null;
  const body = { querySelector: s => (s === ".dfoot" ? { tag: "dfoot" } : null),
    insertBefore: (el, ref) => { inserted = { el: el, ref: ref }; }, appendChild: el => { inserted = { el: el, append: true }; } };
  const ids = {};
  const doc = {
    getElementById: id => { if (id === "dBody") return body; return ids[id] || (ids[id] = { innerHTML: "", value: "", hidden: false, classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => false }, addEventListener: () => {}, dispatchEvent: () => {}, click: () => {} }); },
    createElement: () => ({ id: "", innerHTML: "", parentNode: null }),
    addEventListener: () => {}, querySelectorAll: () => []
  };
  const sb3 = { window: {}, document: doc, console: console, setTimeout: setTimeout, location: {}, Event: function () {} };
  let O3 = null;
  try { vm.createContext(sb3); vm.runInContext(read("public/js/lhb_ops.js"), sb3, { filename: "lhb_ops.js" }); O3 = sb3.window.LhbOps; } catch (e) { O3 = null; }
  const hist = { ok: true, days: 19, from: "2026-10-19", to: "2026-11-12", gaps: 0, calSrc: "calendar", bad: 0,
    byCode: { "600001": { n: 3, net: 3e8, org: 4e7, orgN: 3, first: "2026-11-10", last: "2026-11-12", streak: 2, gap: false } } };
  if (O3) O3.mount({ state: { data: { lhb: { hist: hist } } } });
  if (O3) O3.onDrawer({ code: "600001" });
  chk("⑭ 抽屉插入「多日上榜」块（在 .dfoot 之前）：次数/持续/累计都写出来",
    !!inserted && !!inserted.ref && inserted.ref.tag === "dfoot" && inserted.el.id === "dHist" &&
    /多日上榜/.test(inserted.el.innerHTML) && /3 次/.test(inserted.el.innerHTML) && />2 天</.test(inserted.el.innerHTML) && /0\.40/.test(inserted.el.innerHTML));
  inserted = null;
  if (O3) O3.onDrawer({ code: "699999" });
  chk("⑮ 窗口内没记录的代码 ⇒ 明说「不代表没上过榜」，不画 0", !!inserted && /不代表没上过榜/.test(inserted.el.innerHTML));
}

console.log("=== 4. 页面契约：锚点 / 工具分组 / 登记 / 折叠 ===");
{
  const html = read("public/lhb.html"), css = read("public/css/lhb.css"), app = read("public/js/lhb_app.js");
  const cross = read("public/js/lhb_cross.js"), ops = read("public/js/lhb_ops.js"), ztPage = read("public/limitup.html");
  const server = read("server.js"), sw = read("public/sw.js"), pack = read("tools/pack_deploy.js");
  const anchors = [...html.matchAll(/<a href="#([\w-]+)">/g)].map(m => m[1]);
  chk("① 页内锚点 6 个（2026-11-30 新增「💰 游资」），且每个都能落到真实 id", anchors.length === 6 && anchors.indexOf("sec-youzi") >= 0 && anchors.every(id => new RegExp("id=[\"']" + id + "[\"']").test(html)), anchors.join(","));
  const broken = html.replace('id="sec-facts"', 'id="sec-facts-x"');
  chk("② 负向：锚点指向不存在的 id ⇒ ① 的判据为假",
    ![...broken.matchAll(/<a href="#([\w-]+)">/g)].map(m => m[1]).every(id => new RegExp("id=[\"']" + id + "[\"']").test(broken)));
  chk("③ 脚本顺序：table_export 先于两个用它的脚本；lhb_ops 先于 lhb_app（否则 bind 时还不存在）",
    html.indexOf("/table_export.js") >= 0 && html.indexOf("/table_export.js") < html.indexOf("/lhb_ops.js") &&
    html.indexOf("/lhb_ops.js") < html.indexOf("/lhb_app.js") &&
    ztPage.indexOf("/table_export.js") >= 0 && ztPage.indexOf("/table_export.js") < ztPage.indexOf("/limitup_ui.js"));
  chk("④ 四处登记：页面 / STATIC_ALLOW / SW SHELL / 打包清单（前导 `/` 归一化）",
    ["lhb_ops.js", "table_export.js"].every(n => new RegExp('src="/' + n + '"').test(html) && server.indexOf('"' + n + '"') >= 0 &&
      sw.indexOf('"./' + n + '"') >= 0 && pack.indexOf('"public/js/' + n + '"') >= 0));
  chk("⑤ 工具栏 4 组带标签 + 清空按钮默认 hidden",
    (html.match(/class="tgroup"/g) || []).length === 4 && (html.match(/class="tlabel"/g) || []).length === 4 && /id="btnClearFlt"[^>]*hidden/.test(html));
  chk("⑥ KPI 可点：4 张卡带 data-kpi + role=button + tabindex",
    (html.match(/data-kpi="/g) || []).length === 4 && (html.match(/role="button" tabindex="0"/g) || []).length >= 4);
  chk("⑦ 研究证据移出交叉面板：cross 写 #factsBox，页面有折叠区挂点",
    cross.indexOf("factsBox") >= 0 && cross.indexOf("fillFacts") >= 0 && html.indexOf('id="factsBox"') >= 0 && html.indexOf('id="sec-facts"') >= 0);
  chk("⑧ lhb_app 三处接线（render / mount / onDrawer），且行数不超 lint 棘轮上限（基线 896 + 容差 5 = 901，基线读 lint_baseline.json）",
    /LhbOps\.render\(S\)/.test(app) && /LhbOps\.mount\(/.test(app) && /LhbOps\.onDrawer\(/.test(app) && app.split("\n").length <= require("../scripts/lint_baseline.json").sizes["public/js/lhb_app.js"] + 5,
    app.split("\n").length + " 行");
  chk("⑨ 窄屏按列类名收列（hist 表），不用 nth-child",
    /\.histtbl \.c-streak/.test(css) && !/#histTblA[^{}]*nth-child/.test(css) && !/#histTblB[^{}]*nth-child/.test(css));
  chk("⑩ 负向：把列类名换回 nth-child ⇒ ⑨ 的类名判据失效",
    !/\.histtbl \.c-streak/.test(css.replace(/\.histtbl \.c-streak/g, "#histTblA th:nth-child(3)")));
  chk("⑪ 新增前端文件都在磁盘上，且 lhb_ops 未超硬上限 800 行",
    ["public/js/lhb_ops.js", "public/js/table_export.js"].every(p => fs.existsSync(path.join(DIR, p))) && ops.split("\n").length < 800,
    ops.split("\n").length + " 行");
  chk("⑫ 页脚写清多日口径（窗口不是固定 20 日 / 缺档给 ≥N / 只描述不预测）",
    html.indexOf("不是固定 20 日") >= 0 && html.indexOf("≥N") >= 0 && html.indexOf("不是推荐、不是预测") >= 0);
}

console.log("=== 5. table_export：唯一实现 + limitup_ui 委托 ===");
{
  const TE = read("public/js/table_export.js"), LU = read("public/js/limitup_ui.js");
  chk("① 导出/复制只在 table_export.js 实现一次（CSV 拼装/BOM 不出现在 limitup_ui）",
    /function toCsv\(/.test(TE) && /function toTsv\(/.test(TE) && /window\.TableExport\s*=/.test(TE) &&
    TE.indexOf('join(",")') >= 0 && TE.indexOf("\\ufeff") >= 0 &&
    LU.indexOf('join(",")') < 0 && LU.indexOf("\\ufeff") < 0 && /return TE\(\)\.toCsv\(rows\)/.test(LU));
  chk("② limitup_ui 惰性委托（装载期不读 window.TableExport）",
    /function TE\(\)/.test(LU) && /TE\(\)\.tableRows/.test(LU) && /TE\(\)\.copyText/.test(LU));
  const sb = { window: {}, document: { getElementById: function () { return null; } }, console: console, setTimeout: setTimeout };
  let T = null;
  try { vm.createContext(sb); vm.runInContext(TE, sb, { filename: "table_export.js" }); T = sb.window.TableExport; } catch (e) { T = null; }
  chk("③ 模块可在无 DOM 环境装载", !!T && ["csvCell", "toCsv", "csvWithBom", "toTsv", "cellText", "tableRows", "copyText"].every(k => typeof T[k] === "function"));
  chk("④ CSV：逗号/引号/换行才加引号；行间 CRLF；导出带 BOM",
    T && T.csvCell("a,b") === '"a,b"' && T.csvCell('a"b') === '"a""b"' && T.toCsv([["a", "b"], ["1", "2"]]) === "a,b\r\n1,2" &&
    T.csvWithBom([["名称"]]).charCodeAt(0) === 65279);
  chk("⑤ TSV：制表/换行压成空格", T && T.toTsv([["x\ty", "z\nw"]]) === "x y\tz w");
  const td = { textContent: "上海电影", cloneNode: function () { return { textContent: "上海电影", querySelectorAll: function () { return []; } }; } };
  chk("⑥ cellText：无子元素时原样取文本", T && T.cellText(td) === "上海电影");
}

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 通过 " + pass + " 项（全部通过）"));
process.exit(fail ? 1 : 0);
