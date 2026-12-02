/* =============================================================================
 * auction_daban.js — 竞价页「打板提示」的唯一实现（★ 2026-12-03）
 *
 * 回答三个问题（全部**描述性**，不预测收益、不构成买卖建议）：
 *   ① 板相：现在离涨停还有多远（服务端 upPx 口径，不按板幅重算 —— ST/北交所不出错）；
 *   ② 打板质量：量能够不够、撤单是不是假单、竞价形态有没有走弱（0–3 分，缺数据**不算分**）；
 *   ③ 该不该回避：撤单 ≥35% / 高位（20日>30% 且 距MA20>15%）/ 高开≥3% 且尾盘砸盘。
 *
 * 阈值来自 2026-12-02 的 35 只候选实测：距板 ≤3% 仅 2 只、≤7% 6 只、撤单≥35% 1 只 ⇒
 *   打板标的本来就稀少，所以用「距离 × 质量」两维，而不是一个"能/不能打"。
 *
 * 数据来源（页面已有，零新请求）：
 *   summary.upPx / volCancel / volNoCancel / auctionVolRatio · pool.volRatio / amountYi · rows → trendOf
 * ==========================================================================*/
(function () {
  "use strict";
  function strengthOf(x) {
    var amt = x.aucAmtYi, prev = x.prevAmtYi;
    return (amt != null && prev != null && prev > 0) ? (amt / prev * 100) : null;
  }
  /** 打板质量 0–3：量能 / 撤单低 / 形态不差 —— 缺数据的那一项**不加分也不扣分**。 */
  function qualityOf(x) {
    var q = 0, st = strengthOf(x);
    if ((x.avr != null && x.avr >= 1.5) || (x.vr != null && x.vr >= 1.5) || (st != null && st >= 3)) q++;
    if (x.cancelRate != null && x.cancelRate < 0.2) q++;
    if (x.trendTxt !== "竞价砸盘") q++;
    return q;
  }
  function distOf(x) {
    var p = x.price, up = x.upPx;
    return (up != null && p != null && p > 0) ? ((up - p) / p * 100) : null;
  }
  /** 核心：给定一只候选的读数，返回标签 + tooltip 明细。 */
  function of(x) {
    x = x || {};
    if (x.noAuc) return { tier: "—", label: "—", cls: "sub", tip: "竞价产物里没有这只（生成时不在候选；下一交易日 09:26 起自动纳入）" };
    var dist = distOf(x), q = qualityOf(x), st = strengthOf(x);
    var fmt = function (v, d, suf) { return v == null ? "—" : (Math.round(v * Math.pow(10, d || 0)) / Math.pow(10, d || 0)) + (suf || ""); };
    var why = "距板 " + fmt(dist, 1, "%") + " · 量比 " + (x.avr != null ? fmt(x.avr, 2, "（竞价）") : "—（竞价）") +
      " / " + (x.vr != null ? fmt(x.vr, 2, "（日线）") : "—（日线）") +
      " · 强度 " + fmt(st, 1, "%") + " · 撤单 " + (x.cancelRate == null ? "—" : Math.round(x.cancelRate * 100) + "%") +
      " · 形态 " + (x.trendTxt || "—") + " · 质量 " + q + "/3";
    var sealed = (x.upPx != null && x.price != null && x.upPx > 0 && x.price >= x.upPx - 0.001);
    var tier, label, cls;
    if (sealed) { tier = "已板"; label = "🔥 已板"; cls = "daban-limit"; why = "竞价已封在涨停价 —— 打板窗口已过；" + why; }
    else if (x.isLimitUp) { tier = "回避"; label = "⚠ 触板回落"; cls = "daban-sell"; why = "竞价触及过涨停又回落（现价低于涨停价）—— 冲板被打下来，追高易套；" + why; }
    else if (x.isLimitDown) { tier = "回避"; label = "⛔ 跌停"; cls = "daban-sell"; why = "竞价触跌停；" + why; }
    else if (x.cancelRate != null && x.cancelRate >= 0.35) { tier = "回避"; label = "⛔ 撤单高"; cls = "daban-sell"; why = "撤单 ≥35%（假单/试盘）；" + why; }
    else if ((x.r20 != null && x.r20 > 30) && (x.devMA20 != null && x.devMA20 > 15)) { tier = "回避"; label = "⛔ 高位"; cls = "daban-sell"; why = "高位（20日 " + fmt(x.r20, 0, "%") + " · 距MA20 " + fmt(x.devMA20, 0, "%") + "）；" + why; }
    else if (x.gapPct != null && x.gapPct >= 3 && x.trendTxt === "竞价砸盘") { tier = "回避"; label = "⛔ 高开砸"; cls = "daban-sell"; why = "高开 " + fmt(x.gapPct, 1, "%") + " 但竞价走弱；" + why; }
    else if (dist == null) { tier = "—"; label = "—"; cls = "sub"; why = "缺涨停价，判不了板相；" + why; }
    else if (dist <= 3 && q >= 2) { tier = "可打"; label = "🔴 可打"; cls = "daban-buy"; }
    else if (dist <= 7 && q >= 2) { tier = "盯板"; label = "🟠 盯板"; cls = "daban-watch"; }
    else if (dist <= 7) { tier = "观察"; label = "👀 观察"; cls = "daban-mid"; }
    else { tier = "无板相"; label = "⚪ 无板相"; cls = "sub"; }
    return { tier: tier, label: label, cls: cls, tip: why + "\n→ " + ADVICE[tier], dist: dist, quality: q, strength: st };
  }
  var ADVICE = {
    "可打": "距板近 + 质量过关：若开盘不破竞价均价，可按封单强度试打；破均价即撤",
    "盯板": "还没到板：盯住冲板那一刻的量能，冲不上就不打（不要提前埋）",
    "观察": "距离够但质量不足：撤单高/量能弱，等它二次竞价或开盘放量再说",
    "无板相": "今天离涨停太远：不是打板标的（不代表会跌）",
    "回避": "撤单/高位/砸盘：追高风险大",
    "已板": "竞价已封：打板窗口已过，只在开板回封时才有机会",
    "—": "数据不足，不猜"
  };
  /** 「只看可打」= 可打 + 盯板。 */
  function pass(x) { var t = of(x).tier; return t === "可打" || t === "盯板"; }
  /** 渲染成单元格 HTML（class 供 CSS 上色；title 给全部理由）。 */
  function html(x) {
    var r = of(x);
    var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]; }); };
    return "<span class='daban " + r.cls + "' title='" + esc(r.tip) + "'>" + r.label + "</span>";
  }
  /** 固定向量自检（页面加载时跑一次；失败只报 console，不影响渲染）。 */
  function selftest() {
    var base = { price: 10, upPx: 11, gapPct: 1, cancelRate: 0.1, avr: 2, vr: 2, trendTxt: "竞价拉升", aucAmtYi: 1, prevAmtYi: 10 };
    var t = [];
    t.push(of(Object.assign({}, base, { price: 10.8 })).tier === "可打");
    t.push(of(Object.assign({}, base, { price: 10.5 })).tier === "盯板");
    t.push(of(Object.assign({}, base, { price: 10.5, avr: null, vr: null, aucAmtYi: null, prevAmtYi: null, cancelRate: 0.3 })).tier === "观察");
    t.push(of(Object.assign({}, base, { price: 9 })).tier === "无板相");
    t.push(of(Object.assign({}, base, { cancelRate: 0.4 })).tier === "回避");
    t.push(of(Object.assign({}, base, { r20: 40, devMA20: 20 })).tier === "回避");
    t.push(of(Object.assign({}, base, { isLimitUp: true, price: 11 })).tier === "已板" && of(Object.assign({}, base, { isLimitUp: true, price: 10.6 })).tier === "回避");
    t.push(of(Object.assign({}, base, { upPx: null })).tier === "—");
    t.push(of({ noAuc: true }).tier === "—");
    t.push(strengthOf({ aucAmtYi: 2, prevAmtYi: null }) === null && qualityOf(Object.assign({}, base, { avr: 0.5, vr: 0.5, aucAmtYi: 0.1, cancelRate: 0.3 })) === 1);
    return { ok: t.every(Boolean), n: t.length, fails: t.map(function (v, i) { return v ? null : i; }).filter(function (v) { return v != null; }) };
  }
  window.AuctionDaban = { of: of, pass: pass, html: html, qualityOf: qualityOf, strengthOf: strengthOf, distOf: distOf, selftest: selftest };
})();
