#!/usr/bin/env node
/* =============================================================================
 * test_limitup_drawer.js — 涨停板页侧栏抽屉的「龙虎榜数据」契约（2026-11-29 新增）
 *
 * 为什么单开一套：实测 2026-11-27 的同日存档 —— 涨停池 **417** 只，其中 **18** 只同日上龙虎榜，
 *   而这 18 只的抽屉里「龙虎榜」5 个数值格（净买/买入/卖出/榜内成交/净买占比）+「上榜原因」
 *   **全部**被渲染成「—」、机构席位退化为一句「该股未出现在机构明细里」（暗示它上过榜）。
 *   根因：`drawerHtml` 只读传入的 `row`，而 `/limitup` 传的是**涨停池行**（没有 net/buy/sell/orgNet/reasons）。
 *   本套件把「同日榜单行必须由 opt.lhb 供给」这件事钉住，并守住「缺数据要说清原因、不画占位」。
 *
 * 三层，**零网络、零数据依赖**（合成夹具；CI/三态普查必然一致）：
 *   ① 有同日榜单行 ⇒ 5 格 + 机构 + 上榜原因都是真实值（含 in-榜但无机构明细的文案）；
 *   ② 没有 ⇒ 只说「今日未上榜」，不画 5 个「—」、不出现旧误导文案、不去请求席位；
 *   ③ 接线：limitup_ui 传 lhb + LhbOps 有守卫、lhb_app 传 lhb: r、limitup.html 加载并排在 lhb_app 之前。
 *
 * 每条正例都配负向（防"判据空转"）。判据：`node test/test_limitup_drawer.js`（< 1s）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const DIR = path.resolve(__dirname, "..");
const read = p => fs.readFileSync(path.join(DIR, p), "utf8");
const DETAIL = "public/js/lhb_detail.js", UI = "public/js/limitup_ui.js", APP = "public/js/lhb_app.js", PAGE = "public/limitup.html";

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
/** 取两个 h3 之间那一块（只看该块的文本，避免把别处的数字当成它自己的）。 */
function seg(html, from, to) {
  const a = html.indexOf(from), b = to ? html.indexOf(to, a) : -1;
  if (a < 0) return "";
  return html.slice(a, b > a ? b : html.length);
}

/* ---------------- 夹具：一只「涨停 + 同日上榜」的票（金额单位 = 元，页面显示亿元） ---------------- */
const ZT = { code: "600123", name: "测试甲", board: "main", pct: 10.02, price: 11.0, turnover: 4.2, amount: 6.0e8,
  floatCap: 5.0e9, lbc: 2, firstSeal: "09:32", fund: 8e7, qSealAmount: 8e7, qFloatCap: 5e9, ind: "元件" };
const LB = { code: "600123", name: "测试甲", net: 1.5e8, buy: 3.0e8, sell: 1.5e8, dealAmt: 4.5e8,
  orgNet: -2e7, orgSeats: 2, reasons: ["日涨幅偏离值达7%的证券"] };

/* ---------------- 1. 纯渲染：drawerHtml 的龙虎榜块 ---------------- */
console.log("=== 1. 抽屉渲染：有 / 没有「同日榜单行」 ===");
let D = null;
{
  const els = {};
  const mk = id => (els[id] = els[id] || {
    id: id, innerHTML: "", textContent: "", hidden: true, className: "", style: {}, value: "",
    addEventListener() {}, setAttribute() {}, getAttribute() { return null; }, focus() {}, querySelectorAll() { return []; }
  });
  const sb = {
    console: console, setTimeout: setTimeout,
    document: { getElementById: mk, addEventListener() {}, querySelectorAll() { return []; },
      body: { classList: { add() {}, remove() {} } }, activeElement: null },
    fetch: () => { sb.__fetch = (sb.__fetch || 0) + 1; return Promise.resolve({ json: () => Promise.resolve({ ok: false, error: "夹具" }) }); }
  };
  sb.window = sb;
  vm.createContext(sb);
  try { vm.runInContext(read(DETAIL), sb, { filename: "lhb_detail.js" }); D = sb.LhbDetail; }
  catch (e) { D = null; }
  chk("① 模块可加载（无 DOM 内容也装载成功）且 drawerHtml / open 都在导出面",
    !!D && typeof D.drawerHtml === "function" && typeof D.open === "function", D ? Object.keys(D).length + " 个导出" : "装载失败");
  if (!D) { console.log("\n✗ 模块装载失败，后续渲染项无法判定"); process.exit(1); }

  const withLb = D.drawerHtml(ZT, { zt: ZT, sameDay: true, day: "2026-11-27", lhb: LB });
  const ztSec = seg(withLb, "<h3>龙虎榜</h3>", "<h3>买卖席位</h3>");
  chk("② 有同日榜单行 ⇒ 净买/买入/卖出/榜内成交/净买占比**都是真实值**（不再是「—」）",
    ["+1.50 亿", "3.00 亿", "1.50 亿", "4.50 亿", "+33.3%"].every(x => ztSec.indexOf(x) >= 0) && ztSec.indexOf("—") < 0,
    (ztSec.match(/<b[^>]*>[^<]*<\/b>/g) || []).length + " 个数值格");
  chk("③ 机构席位：净买与席位数来自榜单行（不是「无机构席位明细」）",
    withLb.indexOf("-0.20 亿") >= 0 && withLb.indexOf("2 席") >= 0 && withLb.indexOf("该股未出现在机构明细里") < 0);
  chk("④ 上榜原因显示榜单行里的原因原文",
    seg(withLb, "<h3>上榜原因</h3>", "<h3>所属产业链</h3>").indexOf("日涨幅偏离值达7%的证券") >= 0);

  const noLb = D.drawerHtml(ZT, { zt: ZT, sameDay: true, lhb: null });
  chk("⑤ 没有榜单行 ⇒ 只说「今日未上榜」，**不画** 5 个数值格（也不再出现机构提示）",
    noLb.indexOf("今日未上榜（不在同日龙虎榜）") >= 0 && noLb.indexOf("榜内成交") < 0 && noLb.indexOf("<h3>机构席位</h3>") < 0);
  chk("⑥ 没有榜单行 ⇒ 上榜原因说「今日未上榜，无上榜原因」，而不是一个「—」",
    seg(noLb, "<h3>上榜原因</h3>", "<h3>所属产业链</h3>").indexOf("今日未上榜，无上榜原因") >= 0);
  chk("⑦ 负向：② 的判据在「把 lhb 传成 null」时确实为假（防判据空转）",
    seg(D.drawerHtml(ZT, { zt: ZT, sameDay: true, lhb: null }), "<h3>龙虎榜</h3>", "<h3>买卖席位</h3>").indexOf("+1.50 亿") < 0);

  const noOrg = D.drawerHtml(ZT, { zt: ZT, sameDay: true, lhb: Object.assign({}, LB, { orgNet: null, orgSeats: null }) });
  chk("⑧ 在榜但机构明细里没有它 ⇒ 说清「在榜、但机构明细没有」，不沿用旧误导文案",
    noOrg.indexOf("该股在同日龙虎榜上，但机构明细里没有它") >= 0 && noOrg.indexOf("该股未出现在机构明细里") < 0);

  const legacy = D.drawerHtml(LB, { sameDay: true, day: "2026-11-27" });   /* 不传 lhb 键：/lhb 老调用方 */
  chk("⑨ 向后兼容：不传 opt.lhb、row 自带 net/reasons ⇒ 与 ② 同值（/lhb 页不受影响）",
    seg(legacy, "<h3>龙虎榜</h3>", "<h3>买卖席位</h3>").indexOf("+1.50 亿") >= 0 && legacy.indexOf("日涨幅偏离值达7%的证券") >= 0);

  const lag = D.drawerHtml(ZT, { zt: ZT, sameDay: false, lhb: null, lhbNote: "榜单日 2026-11-26 与数据日不同（滞后），不做交叉标记。" });
  chk("⑩ lhbNote 透传：滞后要说「滞后」，不能与「未上榜」混为一谈（只看龙虎榜块，上榜原因块另说）",
    seg(lag, "<h3>龙虎榜</h3>", "<h3>买卖席位</h3>").indexOf("与数据日不同（滞后）") >= 0 &&
    seg(lag, "<h3>龙虎榜</h3>", "<h3>买卖席位</h3>").indexOf("今日未上榜") < 0);
  chk("⑪ 净买缺失 ⇒ 「—」，不补 0（缺字段不许被算成 0.00 亿）",
    seg(D.drawerHtml(ZT, { zt: ZT, sameDay: true, lhb: Object.assign({}, LB, { net: null, dealAmt: null }) }),
      "<h3>龙虎榜</h3>", "<h3>买卖席位</h3>").indexOf("0.00 亿") < 0);
}

/* ---------------- 2. 行为：没有榜单行就不打席位请求 ---------------- */
console.log("\n=== 2. 席位请求：只在同日上榜时发出 ===");
{
  /* 另建一个沙箱，带可数的 fetch（① 的沙箱用自己的计数器，两者互不影响） */
  const els = {};
  const mk = id => (els[id] = els[id] || {
    id: id, innerHTML: "", textContent: "", hidden: true, className: "", style: {},
    addEventListener() {}, setAttribute() {}, getAttribute() { return null; }, focus() {}, querySelectorAll() { return []; }
  });
  const calls = [];
  const sb = {
    console: console, setTimeout: setTimeout,
    document: { getElementById: mk, addEventListener() {}, querySelectorAll() { return []; },
      body: { classList: { add() {}, remove() {} } }, activeElement: null },
    fetch: (u) => { calls.push(String(u)); return Promise.resolve({ json: () => Promise.resolve({ ok: false, error: "夹具" }) }); }
  };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(read(DETAIL), sb, { filename: "lhb_detail.js" });
  const X = sb.LhbDetail;
  X.open(ZT, { zt: ZT, sameDay: true, lhb: null });
  chk("⑫ 未上榜 ⇒ 席位块直接写「无席位明细」，且**一次上游请求都不发**",
    els.dSeats && els.dSeats.innerHTML.indexOf("无席位明细") >= 0 && calls.length === 0,
    "fetch " + calls.length + " 次｜" + String(els.dSeats && els.dSeats.innerHTML).slice(0, 60));
  X.open(ZT, { zt: ZT, sameDay: true, day: "2026-11-27", lhb: LB });
  chk("⑬ 同日上榜 ⇒ 席位仍按需取（day + code 进 URL，一次）",
    calls.length === 1 && calls[0].indexOf("day=2026-11-27") >= 0 && calls[0].indexOf("code=600123") >= 0, calls.join(" "));
  chk("⑭ 负向：⑫ 的判据在「有榜单行」时确实为假（否则它只是没被跑到）",
    !(els.dSeats.innerHTML.indexOf("无席位明细") >= 0 && calls.length === 0));
}

/* ---------------- 3. 接线契约（静态）+ 页面登记 ---------------- */
console.log("\n=== 3. 接线契约：谁把榜单行交给抽屉 ===");
{
  const ui = read(UI), app = read(APP), html = read(PAGE), detail = read(DETAIL);
  chk("① limitup_ui 取同日榜单行（S.cross.lhb）并作为 opt.lhb 交给抽屉",
    /S\.cross\.sameDay && S\.cross\.lhb/.test(ui) && /lhb: lhbRow/.test(ui) && /lhbNote:/.test(ui));
  chk("② 多日上榜块只在有榜单行时追加（hist.byCode 只覆盖今日在榜股，未上榜时调用会说不准的话）",
    /if \(lhbRow && window\.LhbOps\) window\.LhbOps\.onDrawer\(lhbRow\)/.test(ui));
  chk("③ 负向：把 onDrawer 调用的守卫去掉后 ② 的判据为假",
    !/if \(lhbRow && window\.LhbOps\) window\.LhbOps\.onDrawer\(lhbRow\)/.test(ui.replace("if (lhbRow && window.LhbOps)", "window.LhbOps")));
  chk("④ lhb_app 的 openLhb 显式声明 lhb: r（/lhb 页与 /limitup 页同一份口径）", /\{ lhb: r, zt: z/.test(app));
  chk("⑤ 抽屉只认 opt.lhb（有 `\"lhb\" in o` 的兼容回退，缺省仍可读 row）",
    /var LB = \("lhb" in o\)/.test(detail) && /\(\(num\(row\.net\) != null/.test(detail));
  chk("⑥ /limitup 加载 lhb_ops.js 且排在 lhb_app.js **之前**（否则 bind 时 window.LhbOps 还不存在）",
    html.indexOf('src="/lhb_ops.js"') >= 0 && html.indexOf('src="/lhb_ops.js"') < html.indexOf('src="/lhb_app.js"'));
  chk("⑦ 负向：把两行顺序颠倒后 ⑥ 的判据确实为假",
    (() => { const bad = html.replace('src="/lhb_ops.js"', "__X__").replace('src="/lhb_app.js"', 'src="/lhb_ops.js"').replace("__X__", 'src="/lhb_app.js"'); return !(bad.indexOf('src="/lhb_ops.js"') < bad.indexOf('src="/lhb_app.js"')); })());
}

/* ---------------- 4. 运行期接线：真调 openRow（不是只扫源码字符串） ---------------- */
console.log("\n=== 4. 运行期接线：点一行涨停股，抽屉真的收到同日榜单行 ===");
{
  const els = {};
  const mk = id => (els[id] = els[id] || {
    id: id, innerHTML: "", textContent: "", hidden: true, className: "", style: {}, value: "",
    classList: { toggle() {}, add() {}, remove() {}, contains() { return false; } },
    addEventListener() {}, setAttribute() {}, getAttribute() { return null; }, focus() {},
    querySelectorAll() { return []; }, querySelector() { return null; }, appendChild() {}
  });
  const store = { v: {}, getItem: k => (k in store.v ? store.v[k] : null), setItem: (k, v) => { store.v[k] = String(v); } };
  const opened = [], drawn = [];
  const sb = { console: console, setTimeout: setTimeout, localStorage: store,
    document: { getElementById: mk, addEventListener() {}, querySelectorAll() { return []; },
      createElement: () => mk("tmp" + Math.random()), body: { classList: { add() {}, remove() {} } } },
    window: null };
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(read("public/js/table_export.js"), sb, { filename: "table_export.js" });
  vm.runInContext(read(UI), sb, { filename: "limitup_ui.js" });
  const U = sb.LimitupUI;
  let cb = null;
  Object.assign(sb.window, { LhbDetail: {
    bindRows(t, f) { cb = f; }, orderCols: c => c, normCols() { return {}; }, normOrder() { return []; }, normWidths() { return {}; },
    dashDay: s => s, open(row, opt) { opened.push({ row, opt }); }, applyColVis() {}, wireColLayout() {},
    saveCols() {}, saveLayout() {}, wireCols() {}, fillPager() {}, sliceRows(r) { return { rows: r }; }
  }, LhbOps: { onDrawer(r) { drawn.push(r && r.code); }, render() {}, mount() {} } });
  const S = { q: "", hideCols: {}, colOrder: [], colW: {}, page: 1,
    sort: { zt: { k: "lbc", d: -1 }, zb: { k: "breakCnt", d: -1 } },
    data: { zt: { rows: [ZT] }, zb: { rows: [] }, lhb: { day: "2026-11-27", sameDay: true, rows: [LB] } },
    cross: { sameDay: true, lhb: {}, zt: {}, zb: {} } };
  S.cross.lhb[ZT.code] = LB;
  U.mount({ state: S, renderAll() {}, baseCols: { zt: [], zb: [] }, sealType: () => "换手板", chainsOf: () => [], leadOf: () => null });
  U.afterRender(mk("ztTbl"), "zt", [], [ZT]);
  chk("① afterRender 挂上的行点击回调可用（mount 之后 bindRows 收到回调）", typeof cb === "function");
  cb && cb(ZT.code);
  const o1 = opened[0] || { opt: {} };
  chk("② 点开涨停股 ⇒ opt.lhb 就是 S.cross.lhb 里那一行，day 用榜单日",
    o1.opt.lhb === LB && o1.opt.day === "2026-11-27", "lhb=" + (o1.opt.lhb && o1.opt.lhb.code) + " day=" + o1.opt.day);
  chk("③ 有榜单行 ⇒ 抽屉被要求追加「多日上榜」块（LhbOps.onDrawer 收到同一个 code）",
    drawn.length === 1 && drawn[0] === ZT.code, JSON.stringify(drawn));
  S.cross.sameDay = false; S.cross.lhb = {};
  opened.length = 0; drawn.length = 0;
  cb && cb(ZT.code);
  const o2 = opened[0] || { opt: {} };
  chk("④ 榜单滞后（sameDay=false）⇒ opt.lhb 为空、席位日为空、且**不**调 onDrawer（不拿昨天的榜凑数）",
    o2.opt.lhb === null && o2.opt.day === "" && drawn.length === 0 && /与数据日不同（滞后）/.test(String(o2.opt.lhbNote)),
    "lhb=" + o2.opt.lhb + " note=" + String(o2.opt.lhbNote).slice(0, 24));
}

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 通过 " + pass + " 项（全部通过）"));
process.exit(fail ? 1 : 0);
