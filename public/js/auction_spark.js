/* =============================================================================
 * auction_spark.js — 竞价轨迹（SVG 迷你图 + 形态识别）的唯一实现（★ 2026-11-19 从 auction_app.js 拆出）
 *
 * sparkSvg：纯函数 rows(逐笔 time/price/stage/volume) + summary(涨跌停价/昨收) → SVG 字符串。
 * trendOf：纯描述性形态分类（尾盘抢筹/竞价拉升/竞价砸盘/平稳），只按客观价量分档，不接买卖信号。
 * 无共享状态、不引用 auction_app.js 的任何全局（renderTable 里 sparkSvg(...)/trendOf(...) 直接调本全局函数）。
 * ==========================================================================*/
"use strict";
function sparkSvg(rows, w, h, summary) {
  if (!rows || rows.length < 2) return "";
  /* 提取价格+时间序列 */
  var pts_data = [];
  for (var i = 0; i < rows.length; i++) {
    var p = parseFloat(rows[i].price);
    if (!isFinite(p)) continue;
    pts_data.push({ price: p, time: rows[i].time || "" });
  }
  if (pts_data.length < 2) return "";
  var s = summary || {};
  /* Y轴范围：包含涨跌停价（如果有），确保参考线可见 */
  var prices = pts_data.map(function (d) { return d.price; });
  var minP = Math.min.apply(null, prices), maxP = Math.max.apply(null, prices);
  if (s.upPx != null && s.upPx > maxP) maxP = s.upPx;
  if (s.downPx != null && s.downPx < minP) minP = s.downPx;
  if (s.preclosePx != null) { if (s.preclosePx > maxP) maxP = s.preclosePx; if (s.preclosePx < minP) minP = s.preclosePx; }
  var pad = (maxP - minP) * 0.05 || 0.01; minP -= pad; maxP += pad;
  var range = maxP - minP || 1;
  /* 坐标映射 */
  var xOf = function (idx) { return 1 + (idx / (pts_data.length - 1)) * (w - 2); };
  var yOf = function (p) { return 1 + (1 - (p - minP) / range) * (h - 2); };
  /* 轨迹线 */
  var pts = [];
  for (var j = 0; j < pts_data.length; j++) pts.push(xOf(j).toFixed(1) + "," + yOf(pts_data[j].price).toFixed(1));
  var color = prices[prices.length - 1] >= prices[0] ? "var(--up,#f85149)" : "var(--down,#2ea043)";
  var svg = '<svg width="' + w + '" height="' + h + '" class="auc-spark">';
  /* 参考线：涨停（红虚线） */
  if (s.upPx != null) svg += '<line x1="0" y1="' + yOf(s.upPx).toFixed(1) + '" x2="' + w + '" y2="' + yOf(s.upPx).toFixed(1) + '" stroke="var(--up,#f85149)" stroke-width="0.5" stroke-dasharray="2,2" opacity="0.5"/>';
  /* 参考线：跌停（绿虚线） */
  if (s.downPx != null) svg += '<line x1="0" y1="' + yOf(s.downPx).toFixed(1) + '" x2="' + w + '" y2="' + yOf(s.downPx).toFixed(1) + '" stroke="var(--down,#2ea043)" stroke-width="0.5" stroke-dasharray="2,2" opacity="0.5"/>';
  /* 参考线：昨收（灰虚线） */
  if (s.preclosePx != null) svg += '<line x1="0" y1="' + yOf(s.preclosePx).toFixed(1) + '" x2="' + w + '" y2="' + yOf(s.preclosePx).toFixed(1) + '" stroke="var(--sub,#8b949e)" stroke-width="0.5" stroke-dasharray="3,2" opacity="0.4"/>';
  /* 可撤单/不可撤单分界线（09:20 垂直虚线） */
  var idx0920 = -1;
  for (var k = 0; k < pts_data.length; k++) { if (pts_data[k].time >= "09:20") { idx0920 = k; break; } }
  if (idx0920 > 0) svg += '<line x1="' + xOf(idx0920).toFixed(1) + '" y1="0" x2="' + xOf(idx0920).toFixed(1) + '" y2="' + h + '" stroke="var(--sub,#8b949e)" stroke-width="0.5" stroke-dasharray="2,2" opacity="0.3"/>';
  /* 轨迹线 */
  svg += '<polyline points="' + pts.join(" ") + '" fill="none" stroke="' + color + '" stroke-width="1.5" stroke-linejoin="round"/>';
  svg += '</svg>';
  return svg;
}

/* 竞价轨迹形态（★ 纯描述性：只按 rows 的客观价量分类，不接 signalOf、不产生买卖信号）。 */
function trendOf(rows, summary) {
  var s = summary || {};
  if (s.chgPct == null) return { txt: "", cls: "" };
  var chg = s.chgPct;
  /* 尾盘抢筹：09:22 后量增量占全天 ≥40% 且该段价升（最后一程集中放量推价） */
  if (rows && rows.length) {
    var v0922 = null, vLast = null, p0922 = null, pLast = null;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var p = parseFloat(r.price), v = parseFloat(r.volume);
      if (!isFinite(p) || !isFinite(v)) continue;
      vLast = v; pLast = p;
      if (r.time >= "09:22" && v0922 == null) { v0922 = v; p0922 = p; }
    }
    if (v0922 != null && vLast > 0 && p0922 != null && pLast != null && p0922 > 0 && (vLast - v0922) / vLast >= 0.4 && pLast > p0922) {
      return { txt: "尾盘抢筹", cls: "auc-trend-up" };
    }
  }
  if (chg > 0.5) return { txt: "竞价拉升", cls: "auc-trend-up" };
  if (chg < -0.5) return { txt: "竞价砸盘", cls: "auc-trend-down" };
  return { txt: "平稳", cls: "" };
}
