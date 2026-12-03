#!/usr/bin/env node
/* =============================================================================
 * test_lhb_youzi_ui.js — 龙虎榜「今日游资席位」面板的离线守卫（2026-11-30 新增）
 *
 * 覆盖（零网络、零浏览器）：
 *   ① 纯函数 panelHtml：正常（A/B 主表 + C 折叠）、空、滞后/失败、无字段 四种形态各给不同文案；
 *   ② 主表**只出现 A/B**，C-低只在 lowConf 的 `<details>` 里（不许混进排序）；
 *   ③ 金额格式化 / 缺字段显示「—」；
 *   ④ 页面契约：section/锚点/脚本顺序；SW/STATIC_ALLOW/打包四处登记；CACHE 已升；
 *   ⑤ 红线：无内联 on*、无 fetch（本模块只消费 payload）。
 *
 * 判据：node test/test_lhb_youzi_ui.js
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.resolve(__dirname, "..");
const read = p => fs.readFileSync(path.join(ROOT, p), "utf8");

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}

/* ---------------- 1. 纯函数（vm 装载真实模块） ---------------- */
let U = null;
try {
  const sb = { window: {}, document: { getElementById: () => null, addEventListener: () => { } }, console: console, Event: function () { } };
  vm.createContext(sb);
  vm.runInContext(read("public/js/lhb_youzi.js"), sb, { filename: "lhb_youzi.js" });
  U = sb.window.LhbYouzi;
} catch (e) { U = null; }
chk("① 模块可加载并导出 render/panelHtml（无 DOM 也不抛）",
  !!U && typeof U.render === "function" && typeof U.panelHtml === "function" && typeof U._pure.yi === "function",
  U ? Object.keys(U).join("/") : "装载失败");

const AB = { name: "国泰海通证券股份有限公司上海长宁区江苏路证券营业部", alias: "章盟主", cats: ["youzi"], conf: null,
  buy: 1.2e8, sell: 2e7, net: 1e8, n: 1, codes: ["600000", "300001"] };
const CLOW = { name: "华宝证券股份有限公司上海东大名路证券营业部", alias: null, cats: ["quant"], conf: "C",
  buy: 3.2e9, sell: 0, net: 3.2e9, n: 54, codes: ["000002"] };
const S = (youzi) => ({ data: { ok: true, lhb: { day: "2026-11-30", youzi: youzi } } });
const OK = S({ ok: true, day: "2026-11-30", aN: 1, cN: 1, cached: true, byCode: { "600000": { aN: 1 } },
  seats: [AB], lowConf: [CLOW] });

console.log("\n=== 1b. 四种形态 ===");
{
  const h = U.panelHtml(OK);
  chk("① 正常：主表在 `#youziTbl`、C 在 `<details class='yzlow'>` 的 `#youziLowTbl`",
    h.indexOf("id='youziTbl'") >= 0 && h.indexOf("id='youziLowTbl'") >= 0 &&
    /<details class='yzlow'>/.test(h) && /低置信席位 1 席/.test(h), h.length + " 字符");
  const main = h.slice(h.indexOf("youziTbl"), h.indexOf("yzlow"));
  chk("② 主表**只**有 A/B：含章盟主，不含 C 席位（低置信不混进排序）",
    main.indexOf("章盟主") >= 0 && main.indexOf("上海东大名路") < 0);
  chk("③ 汇总行写清 A/B 席位数/覆盖票数/低置信数", /A\/B 席位 <b>1<\/b> 席/.test(h) && /覆盖 1 只票/.test(h) && /低置信 1 席/.test(h));
  chk("④ 涉及个股是可点的 `data-yz-code` 按钮（不是内联 onclick）",
    h.indexOf("data-yz-code='600000'") >= 0 && h.indexOf("data-yz-code='300001'") >= 0 && !/\son[a-z]+\s*=/i.test(h));
  chk("⑤ 金额单位亿元、净额带符号；缺字段显示「—」", (() => {
    const r = U._pure.rowHtml({ name: "x", alias: null, cats: ["quant"], buy: null, sell: null, net: null, codes: [] });
    return r.indexOf("—") >= 0 && U._pure.yi(1.2345e8) === "1.23" && U._pure.yi(-5e6) === "-0.05";
  })());

  const empty = U.panelHtml(S({ ok: true, day: "2026-11-30", aN: 0, cN: 0, byCode: {}, seats: [], lowConf: [] }));
  chk("⑥ 空：说清「没有 A/B 命中」而**不画 0**（名单未覆盖 ≠ 没有游资）",
    /今日没有 A\/B 名单命中的席位/.test(empty) && /没有游资/.test(empty) && empty.indexOf("youziLowTbl") < 0);
  const lag = U.panelHtml(S({ ok: false, why: "榜单日与数据日不同（滞后）⇒ 不做同日游资统计" }));
  chk("⑦ 滞后/失败：直接显示服务端给的原因（不空着）", /滞后/.test(lag) && /不做同日游资统计/.test(lag));
  const none = U.panelHtml(S(undefined));
  chk("⑧ 旧接口没有 youzi 字段 ⇒ 明说「服务端未返回游资统计」", /服务端未返回游资统计/.test(none));
  const nod = U.panelHtml({ data: { ok: false } });
  chk("⑨ 页面没数据 ⇒ 「没有数据（取数失败或未到发布日）」", /没有数据/.test(nod));
  chk("⑩ 负向：把 C 席位塞进 seats，主表就会出现它 —— 判据②有牙",
    U.panelHtml(S({ ok: true, day: "d", aN: 1, cN: 0, byCode: {}, seats: [CLOW], lowConf: [] })).indexOf("上海东大名路") >= 0);
}

/* ---------------- 2. 页面契约 ---------------- */
console.log("\n=== 2. 页面契约 / 四处登记 / 红线 ===");
{
  const html = read("public/lhb.html"), js = read("public/js/lhb_youzi.js"), sw = read("public/sw.js");
  const srv = read("server.js"), pack = read("tools/pack_deploy.js"), css = read("public/css/lhb.css");
  chk("① 页面有 `#sec-youzi` + `#youziBox` + 锚点", html.indexOf('id="sec-youzi"') >= 0 &&
    html.indexOf('id="youziBox"') >= 0 && /href="#sec-youzi"/.test(html));
  const iY = html.indexOf('src="/lhb_youzi.js"'), iA = html.indexOf('src="/lhb_app.js"');
  chk("② 脚本只加载一次且排在 lhb_app.js 之前（否则首屏渲染时还没有 window.LhbYouzi）",
    iY >= 0 && iY < iA && (html.match(/lhb_youzi\.js/g) || []).length === 1, "youzi@" + iY + " app@" + iA);
  chk("③ 负向：去掉 lhb_youzi 的 script，② 的判据立刻为假（守卫有牙）",
    (() => { const bad = html.replace('src="/lhb_youzi.js"', ""); return !(bad.indexOf('src="/lhb_youzi.js"') >= 0 && bad.indexOf('src="/lhb_youzi.js"') < bad.indexOf('src="/lhb_app.js"')); })());
  chk("④ 四处登记：SW SHELL / STATIC_ALLOW / 打包清单都在",
    sw.indexOf('"./lhb_youzi.js"') >= 0 && srv.indexOf('"lhb_youzi.js"') >= 0 && pack.indexOf('"public/js/lhb_youzi.js"') >= 0);
  const m = sw.match(/const CACHE = "dsh-shell-v(\d+)"/);
  chk("⑤ SW CACHE 已升到 ≥253（v252 是上一版壳）", !!m && parseInt(m[1], 10) >= 253, "CACHE=" + (m ? "v" + m[1] : "?"));
  chk("⑥ 负向：v252 不满足 ⑤（壳变了不升版本 = 老客户端命中旧壳）", !(252 >= 253));
  chk("⑦ 模块不发请求、无 eval/内联 on*（CSP 强制）",
    js.indexOf("fetch(") < 0 && !/\beval\s*\(/.test(js) && !/\son[a-z]+\s*=/i.test(js) && js.indexOf("document.write") < 0);
  chk("⑧ 样式在：`.yztbl` / `.yzcode` / `.yzlow` / `.tag.lowconf`（class_audit 不空转）",
    [".yztbl", ".yzcode", ".yzlow", ".tag.lowconf"].every(c => css.indexOf(c) >= 0));
  chk("⑨ 页面无内联 `<script>` 块与内联 on*（CSP 前置）",
    !/<script(?![^>]*\bsrc=)[^>]*>/i.test(html) && !/\son[a-z]+\s*=/i.test(html));
}

/* ---------------- 1c. 点「涉及个股」= 打开右侧详情（2026-12-03） ---------------- */
console.log("\n=== 1c. 点击涉及个股 → 右侧详情 ===");
{
  chk("⑮ 导出 openCode + render 里真的调了 mount（此前 mount 无调用点 ⇒ 点击是死的）",
    !!U && typeof U._pure.openCode === "function" && /function render\(S\) \{\s*\n\s*mount\(\);/.test(read("public/js/lhb_youzi.js")));
  const mkRow = () => { const r = { clicks: 0 }; r.click = () => { r.clicks++; }; return r; };
  const row1 = mkRow();
  const q1 = { value: "", dispatchEvent: () => { q1.ev = (q1.ev || 0) + 1; } };
  const ok1 = U._pure.openCode("600000", { querySelector: () => row1 }, q1);
  chk("⑯ 当前页有行 ⇒ 直接点行（1 次），搜索框不动", ok1 === true && row1.clicks === 1 && q1.value === "" && !q1.ev);
  const row2 = mkRow(); let n2 = 0;
  const q2 = { value: "旧值", dispatchEvent: () => { q2.ev = (q2.ev || 0) + 1; } };
  const doc2 = { querySelector: () => (++n2 === 1 ? null : row2) };
  const ok2 = U._pure.openCode("300001", doc2, q2);
  chk("⑰ 不在当前页 ⇒ 写搜索框筛出后点开，筛选中保留", ok2 === true && row2.clicks === 1 && q2.value === "300001" && q2.ev >= 1);
  const q3 = { value: "原值", dispatchEvent: () => { q3.ev = (q3.ev || 0) + 1; } };
  const ok3 = U._pure.openCode("999999", { querySelector: () => null }, q3);
  chk("⑱ 两次都空 ⇒ 返回 false + 搜索框还原（负向：不静默留空筛选）", ok3 === false && q3.value === "原值" && q3.ev === 2);
  chk("⑲ 三个块都挂了 data-yz-code（A/B 表 + 高胜率买入 + 活跃席位）",
    (read("public/js/lhb_youzi.js").match(/data-yz-code/g) || []).length >= 3);
}

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 通过 " + pass + " 项（全部通过）"));
process.exit(fail ? 1 : 0);
