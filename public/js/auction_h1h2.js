/* =============================================================================
 * auction_h1h2.js — 竞价页 H1/H2 卡片渲染 + 「竞价产物是否过期」纯函数（★ 2026-11-28）
 *
 * 为什么单列一份：`auction_app.js` 已顶到文件长度棘轮上限（729 = 基线 724 + 容差 5），
 *   本轮要改竞价页只能先拆。**纯搬移**：`renderH1H2` 与原来逐字一致（只加「竞价数据日」一处），
 *   依赖页面全局 `awCodes` / `poolMap` / `esc` / `renderKPIs` / `updateMeta`（auction_app.js / ui_core.js）。
 *
 * `aucMarksStale`：交易日 09:26–10:00 之间，若本地产物日期不是**今天**，就该重取一次
 *   `/api/auction-marks`（产物每天 09:26 后生成；此前 09:20 打开的页面只能手点 ↻ 才看得到）。
 *   纯函数、注入 now，便于静态守卫（test/test_auction.js §12）。
 *
 * ⚠ 口径：本文件不产生买卖信号，只做展示与「该不该重取」的判定。
 * ==========================================================================*/
"use strict";

/** 竞价产物的数据日（H1/H2 区块用它对照：H1/H2 的 gen 可能是休市日重扫的，数据日以竞价产物为准）。 */
function aucDataDay() { return (typeof aucData !== "undefined" && aucData && aucData.date) ? aucData.date : ""; }

/** `h1h2_alerts.json` 的 gen 是 **UTC ISO**（`2026-11-28T08:01:18.316Z` = 本地 16:01）。
 *  旧实现直接 `replace("T"," ")` 显示 ⇒ 页面上比真实时间早 8 小时（实测 08:01 vs 16:01）。这里换算成本地时间。 */
function aucLocalTime(iso) {
  var s = String(iso || "");
  try {
    var d = new Date(s);
    if (!isNaN(d.getTime())) {
      var p = function (n) { return n < 10 ? "0" + n : String(n); };
      return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
    }
  } catch (e) { /* 退回原样 */ }
  return s.replace("T", " ").slice(0, 19);
}

/** 产物是否该重取：交易日 + 09:26–10:00 + 产物日期不是今天（判不了/周末 ⇒ false，不猜）。 */
function aucMarksStale(now, dateStr, partial, captureAt) {
  var d = now || new Date();
  if (d.getDay() === 0 || d.getDay() === 6) return false;
  var hm = d.getHours() * 60 + d.getMinutes();
  if (hm < 9 * 60 + 15 || hm > 10 * 60) return false;          /* ★ 2026-12-03：竞价窗口内也要能刷到「进行中」快照 */
  var y = d.getFullYear(), m = ("0" + (d.getMonth() + 1)).slice(-2), dd = ("0" + d.getDate()).slice(-2);
  if (String(dateStr || "") !== y + "-" + m + "-" + dd) return true;
  /* 同一天但只是「进行中」快照：超过 2 分钟就该换一张（否则窗口内永远停在 09:16 那张） */
  if (partial && hm < 9 * 60 + 26 && captureAt) { var p2 = String(captureAt).split(":"), c2 = parseInt(p2[0], 10) * 60 + parseInt(p2[1], 10); if (isFinite(c2) && hm - c2 >= 2) return true; }
  return false;
}

/* ---------- H1/H2 卡片（原 auction_app.js 搬出，逐字保留） ---------- */
function renderH1H2(data) {
  var box = document.getElementById("aucH1H2View"); if (!box) return;
  h1h2Data = data;
  if (!data || !data.ok || !Array.isArray(data.results) || !data.results.length) {
    var why = data && data.missing ? ("数据尚未生成（" + (data.why || "未知原因") + "）") : "今日暂无 H1/H2 命中";
    var lastGen = data && data.gen ? (' <span class="why">最近：' + esc(aucLocalTime(data.gen).slice(0, 16)) + ' · 下次 14:50 / 16:00' + (aucDataDay() ? ' · 竞价数据日 ' + esc(aucDataDay()) : "") + '</span>') : "";
    box.innerHTML = '<div class="pkhd why">' + why + lastGen + '</div>';
    renderKPIs(); updateMeta(); return;
  }
  var genStr = aucLocalTime(data.gen);
  var results = data.results;
  var h1 = results.filter(function (r) { return r.model === "H1"; });
  var h2 = results.filter(function (r) { return r.model === "H2"; });
  var h = '<div class="h1h2-meta">' + genStr + ' · 扫描 ' + data.scanned + ' · 命中 <b>' + data.count + '</b>（H1×' + h1.length + ' H2×' + h2.length + '）' +
    (aucDataDay() ? ' · 竞价数据日 ' + esc(aucDataDay()) : "") + '</div>';
  h += '<div class="h1h2-wrap">';
  results.forEach(function (r) {
    var isH2 = r.model === "H2";
    var limPct = /^(30|68)/.test(String(r.code)) ? 20 : 10;
    var limitUp = r.chg != null && r.chg >= limPct - 0.6;
    var chgCls = r.chg >= 0 ? "up" : "down";
    var watched = awCodes.indexOf(r.code) >= 0;
    var pg = poolMap[r.code] || {};
    h += '<div class="h1h2-card ' + (isH2 ? "h2" : "h1") + '">';
    if (watched) h += '<span class="watched-badge">📊 已关注</span>';
    if (limitUp) h += '<div class="h1h2-limitup">涨停</div>';
    h += '<div class="h1h2-head"><div><span class="h1h2-name">' + esc(r.name) + '</span><span class="h1h2-code">' + esc(r.code) + '</span></div>';
    h += '<span class="h1h2-badge ' + (isH2 ? "h2" : "h1") + '">' + esc(r.model) + '</span></div>';
    h += '<div class="h1h2-head"><span class="h1h2-chg ' + chgCls + '">' + (r.chg >= 0 ? "+" : "") + r.chg + '%</span></div>';
    h += '<dl class="h1h2-grid">';
    if (isH2) {
      h += '<dt>量比</dt><dd>' + r.vr + '</dd><dt>上影</dt><dd>' + r.sh + '%</dd>';
      h += '<dt>主力</dt><dd>' + r.flow + '亿</dd><dt>蓄势</dt><dd>' + r.accLowVr + '天</dd>';
      h += '<dt>振幅</dt><dd>' + r.accAmp + '%</dd><dt>评级</dt><dd>' + esc(r.grade) + '</dd>';
    } else {
      h += '<dt>量比</dt><dd>' + r.vr + '</dd><dt>上影</dt><dd>' + r.sh + '%' + (r.shadowNote ? ' <span class="h1h2-tag">' + esc(r.shadowNote) + '</span>' : '') + '</dd>';
      h += '<dt>主力</dt><dd>' + r.flow + '亿</dd><dt>区间位</dt><dd>' + r.pos + '%</dd>';
      h += '<dt>距MA60</dt><dd>' + (r.dev60 == null ? '—' : r.dev60 + '%') + '</dd><dt>20日</dt><dd>' + r.r20 + '%</dd>';
      h += '<dt>评级</dt><dd>' + esc(r.grade) + '</dd>';
    }
    h += '</dl>';
    /* v5: 补充 leftside pool 的预挂/止损 */
    if (pg.limitHint || pg.stopPrice) {
      h += '<div class="h1h2-plan"><span>预挂 <b>' + (pg.limitHint || r.limit || "—") + '</b></span><span>止损 <b>' + (pg.stopPrice || r.stop || "—") + '</b></span></div>';
    } else {
      h += '<div class="h1h2-plan"><span>预挂 <b>' + (r.limit || "—") + '</b></span><span>止损 <b>' + (r.stop || "—") + '</b></span></div>';
    }
    h += '<div class="h1h2-actions">';
    if (!watched) h += '<button class="wbtn wbtn-sm" data-act="aucAdd" data-arg="[&quot;' + r.code + '&quot;]">🔔 加入竞价</button>';
    h += '</div>';
    if (limitUp) h += '<div class="h1h2-warn">⚠ 涨停次日缺口风险</div>';
    h += '</div>';
  });
  h += '</div>';
  box.innerHTML = h;
  renderKPIs(); updateMeta();
}
