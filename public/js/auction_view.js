/* =============================================================================
 * auction_view.js — 「★ 竞价轨迹（候选级）」前端块的唯一实现（★ 2026-11-17，用户拍板本轮进界面）
 *
 * 与 picks_intra_view.js 同三条纪律：
 *   ① 口径分开、不说假话：本节只展示 pro /v1/auction 的**描述性**轨迹（价/量/触及涨跌停），
 *      不是买卖信号；产物 disclaimer 原样印出。
 *   ② 不猜：取不到接口 / 产物缺 candidates / 空 ⇒ 整块返回**空串**（页面照旧，不占位、不报错）。
 *      历史模式无 open_px ⇒ 产物标 openIsLast，这里印「(末笔)」，不冒充 09:25 撮合价。
 *   ③ 前端不判钟点：日期/生成时刻从产物读。
 * 挂载：picks_intra_view.loadIntradayMarks 随盘中名单一起拉（单飞），pkIntraListHtml 尾部拼本块。
 *   桌面盘前/盘中口径区可见；手机页不接（既有盘中重算清单本就只在桌面）。
 * ==========================================================================*/
"use strict";
var pkAuc = null, pkAucLoading = false;

/** 拉一次 /api/auction-marks（单飞；取不到不抛，pkAuc=null ⇒ 整块空串）。 */
function loadAuctionMarks(cb) {
  if (pkAuc) { if (cb) cb(); return; }
  if (pkAucLoading) return;
  pkAucLoading = true;
  fetch("/api/auction-marks", { credentials: "same-origin" }).then(function (r) {
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }).then(function (j) {
    pkAucLoading = false;
    pkAuc = (j && Array.isArray(j.candidates)) ? j : null;
    if (cb) cb();
  }).catch(function () { pkAucLoading = false; pkAuc = null; if (cb) cb(); });
}

function aucPct(v) { return v == null ? "—" : (v > 0 ? "+" : "") + (Math.round(v * 100) / 100).toFixed(2) + "%"; }

/** 这一块（不生效 / 没有可用行 ⇒ 空串）。纯展示：无 data-act、无内联 on*（CSP 强制）。 */
function auctionBlockHtml() {
  if (!pkAuc || !Array.isArray(pkAuc.candidates) || !pkAuc.candidates.length) return "";
  var h = '<div class="sec pkBig">★ 竞价轨迹（候选级）<span class="why">　' + esc(pkAuc.date || "") + " · " + esc(pkAuc.source || "") +
    " · " + esc(String(pkAuc.gen || "").slice(11, 16)) + " 生成 · 描述性数据，非买卖信号</span></div>";
  h += '<div class="pkhd why">开盘跳空 = 09:25 撮合价 vs 昨收；轨迹涨跌 = 竞价首笔→末笔；量 = 累计匹配量（手）；' +
    "触涨停/跌停 = 厂商判定（竞价段最高/最低价触及数据源原始涨跌停价）。取数失败的只数如实列出，不冒充数据。</div>";
  pkAuc.candidates.forEach(function (c) {
    var s = c.summary || {};
    var badges = (s.isLimitUp ? '<b class="' + cls(1) + '">触涨停</b> ' : "") + (s.isLimitDown ? '<b class="' + cls(-1) + '">触跌停</b> ' : "");
    h += '<div class="pkhd">' + esc(c.name || "") + '<span class="code">' + esc(c.code || "") + "</span> " + badges +
      '<span class="why">开</span>' + (s.openPx == null ? "—" : esc(s.openPx)) + (s.openIsLast ? '<span class="why">(末笔)</span>' : "") +
      ' <span class="why">跳空</span><b class="' + cls(s.gapPct) + '">' + aucPct(s.gapPct) + "</b>" +
      ' <span class="why">轨迹</span><b class="' + cls(s.chgPct) + '">' + aucPct(s.chgPct) + "</b>" +
      ' <span class="why">高/低</span>' + (s.high == null ? "—" : esc(s.high) + "/" + esc(s.low)) +
      ' <span class="why">量</span>' + (s.volTotal == null ? "—" : esc(s.volTotal)) +
      ' <span class="why">可撤/不可撤段量</span>' + (s.volCancel == null ? "—" : esc(s.volCancel)) + "/" + (s.volNoCancel == null ? "—" : esc(s.volNoCancel)) +
      "</div>";
  });
  if (pkAuc.failed && pkAuc.failed.length) {
    h += '<div class="pkhd why">取数失败 ' + pkAuc.failed.length + " 只：" +
      pkAuc.failed.map(function (f) { return esc(f.code) + "（" + esc(f.reason || f.state || "") + "）"; }).join("、") + "</div>";
  }
  if (pkAuc.disclaimer) h += '<div class="pkhd why">' + esc(pkAuc.disclaimer) + "</div>";
  return h;
}
