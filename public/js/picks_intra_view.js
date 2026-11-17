/* =============================================================================
 * picks_intra_view.js — 「★ 盘中重算清单」的唯一实现（★ 2026-10-06，用户拍板 docs/定时执行方案.md §5b 的 (a) 档）
 *
 * 为什么要有它（本轮查实的**真缺陷**）：服务端九槽（09:20 竞价 + 八槽）把**四块名单**重算并写进
 *   `<数据根>/intraday_marks.json`，但此前前端**只读它的时间戳** —— 印一句「★ 盘中 H:MM 口径」就完了，
 *   `plans.*` **一个消费者都没有**；而四块名单与 `🚀 强势回踩` 行内徽章读的仍是 `picks_data.js`（收盘包）。
 *   ⇒ 交易日 09:35–14:35，页面顶着一行「当日快照价重算」，下面那张名单却是**上一交易日**的。
 *   这一半就是把服务端重算出来的名单**显示出来**（查实判据 = 方案 §5b 那三条 grep）。
 *
 * 三条纪律：
 *   ① **口径分开、不说假话**：本节**只**展示盘中重算的结果；四块自身的名单**照旧**是收盘口径
 *      （连榜 / 验证 / 组合约束是收盘链按 `picks_log.json` 算的历史量，换一半会出现"同一块里两套口径"）。
 *      四块标题因此由 `pkClockHtml()` 改回实话（「本块名单仍是收盘口径（盘中不刷）」）。
 *   ② **不猜**：取不到接口 / 产物缺 `plans` / 四份都空 ⇒ 整节返回**空串**（页面照旧，不占位、不报错）。
 *      产物是旧版（只有 `codes` 没有 `rows`）⇒ 如实说"这份产物未带名称"，不拿代码冒充名单。
 *   ③ **前端不判钟点**：相位从产物读（`kind`/`phase`），与 `intraday_marks` 的分工一致。
 * ==========================================================================*/
"use strict";

/* `var`（不是 const）：这几个名字原先在 `picks_view.js` 里，读取方按全局变量找它们 */
var pkIntra = null, pkIntraLoading = false, pkIntraDrawn = false;

/** 拉一次 `/api/intraday-marks`（单飞；与 `loadSideHistory` / `loadNight` 同款）。
 *  ⚠ 取不到**不抛**：`pkIntra = null` ⇒ 全部判据失效 ⇒ 页面照旧（"还没有"不是错误）。 */
function loadIntradayMarks(cb) {
  if (pkIntra) { if (cb) cb(); return; }
  if (pkIntraLoading) return;
  pkIntraLoading = true;
  fetch("/api/intraday-marks", { credentials: "same-origin" }).then(function (r) {
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }).then(function (j) {
    pkIntraLoading = false;
    pkIntra = (j && j.plans) ? j : null;      /* 还没生成（新部署/没到窗口/休市）⇒ null，不是错误 */
    if (typeof loadAuctionMarks === "function") loadAuctionMarks(cb);   /* ★ 2026-11-17 竞价轨迹随盘中名单一起拉（单飞） */
    if (cb) cb();
  }).catch(function () { pkIntraLoading = false; pkIntra = null; if (typeof loadAuctionMarks === "function") loadAuctionMarks(cb); if (cb) cb(); });
}

/** 生效判据（**唯一**）：产物的数据日比收盘包的数据日**新** —— 只比两个数据日，前端不做钟点判断。
 *  收盘链跑完（≥15:05）后两边同日 ⇒ 自动不生效（本节消失，四块标题也不再多说一句）。 */
function pkIntraActive() {
  if (!pkIntra || !pkIntra.session) return false;
  var t = String(pkIntra.session.todayUsed || "").replace(/\D/g, "");
  var a = String((typeof pkAsOf === "function" ? pkAsOf() : "") || "").replace(/\D/g, "");
  return !!(t && a && t > a);
}

/** 相位标签（`★ 盘前 / ★ 午休 / ★ 盘中` + H:MM）—— **唯一实现**。
 *  相位值由服务端 `intraday_marks.PHASE` 随产物下发，前端只做映射；缺 `phase` ⇒ 按旧写法「盘中」（不猜）。 */
function pkPhaseTag() {
  var ph = String((pkIntra && pkIntra.phase) || "");
  var hm = String((pkIntra && pkIntra.gen) || "").slice(11, 16) || "—";
  return (ph === "盘前" ? "★ 盘前 " : (ph === "午休" ? "★ 午休 " : "★ 盘中 ")) + hm;
}

/** 四块标题上的注记 = **实话**：本块那两张名单来自 `picks_data.js`（收盘包），盘中不刷；
 *  当日盘中重算的结果在下方「盘中重算清单」。不生效 ⇒ 空串（各块原有的「收 X 口径」一个字不动）。 */
function pkClockHtml() {
  if (!pkIntraActive() || !pkIntra.plans) return "";
  return '<span class="why">　★ 本块名单仍是收盘口径（盘中不刷）—— 当日盘中重算见下方「盘中重算清单」</span>';
}

/* ---------- 「★ 盘中重算清单」本体 ---------- */
/* 四块的键与显示名（顺序 = 方案 §4.3 那张表的顺序） */
var PK_IV_PLANS = [["short", "📈 短线"], ["mid", "🎯 中线"], ["left", "🌅 左侧交易方案"], ["right", "🚀 右侧强势回踩"]];

/** 百分比（本地实现：`pkPct` 住在 `picks_view.js`，本节不依赖它的加载顺序） */
function pkIvPct(v) { return v == null ? "—" : (v > 0 ? "+" : "") + (Math.round(v * 100) / 100).toFixed(2) + "%"; }
/** 一只票的一小块：名称 + 代码 + 涨跌（左边两张还带现价）。间距走内联样式（CSP 的 `style-src` 允许）。 */
function pkIvLine(p) {
  if (!p) return "";
  return '<span style="display:inline-block;margin:0 12px 3px 0;">' + esc(p.name || "") +
    '<span class="code">' + esc(p.code || "") + "</span>" +
    '<b class="' + cls(p.chg) + '">' + pkIvPct(p.chg) + "</b>" +
    (p.price == null ? "" : '<span class="why"> ' + esc(p.price) + "</span>") + "</span>";
}

/** 这一节（不生效 / 没有可用行 ⇒ **空串**）。 */
function pkIntraListHtml() {
  if (!pkIntraActive() || !pkIntra.plans) return "";
  var plans = pkIntra.plans, body = "", any = false;
  PK_IV_PLANS.forEach(function (kv) {
    var p = plans[kv[0]];
    if (!p) return;
    var rows = Array.isArray(p.rows) ? p.rows : null;
    if (!rows) {
      /* ⚠ 旧版产物（这一轮之前写下的）只带 `codes` —— 如实说，不拿代码冒充"带名字的名单" */
      if (!(p.codes && p.codes.length)) return;
      any = true;
      body += '<div class="pkhd">' + kv[1] + ' <b>' + p.n + "</b> 只（这份产物未带名称，只有代码）：" +
        esc(p.codes.join(" ")) + "</div>";
      return;
    }
    if (!rows.length) return;
    any = true;
    body += '<div class="pkhd">' + kv[1] + ' <b>' + rows.length + "</b> 只：" + rows.map(pkIvLine).join("") + "</div>";
  });
  if (!any) return "";
  /* ★ 2026-10-06（第四轮）：**标题也跟着相位走** —— 09:20 那一份是「盘前重算清单」。
   *   原先标题写死「盘中」、内层相位标签写「★ 盘前 09:20」、正文又说"在**盘中**各槽重算" ⇒ 同一个块里三种说法。
   *   相位值仍只从产物读（`pkIntra.phase`），前端不判钟点；缺 `phase` ⇒ 按旧写法「盘中」（不猜）。 */
  var ph = String(pkIntra.phase || "");
  var title = ph === "盘前" ? "★ 盘前重算清单" : (ph === "午休" ? "★ 午休重算清单" : "★ 盘中重算清单");
  /* ★ 2026-10-07（第十轮）：**基础样本多大也要说出来** —— 这一节声称"用的是当日快照价"，
   *   但拿到一份只有三成覆盖的快照，四份名单照样各有 10/10/25/9 条（静默）。数值来自产物
   *   `session.snapCount/snapPool`（服务端从快照顶层 `count/pool` 原样带出）；**旧产物没有这两格 ⇒ 什么都不说**
   *   （不编"975"、也不印 undefined）。这里**只陈述事实、不判好坏**：阈值与判级是健康面的事，前端不发明。 */
  var sz = (pkIntra.session && pkIntra.session.snapCount != null)
    ? "，这一次读到的快照覆盖 " + pkIntra.session.snapCount + (pkIntra.session.snapPool ? "/" + pkIntra.session.snapPool : "") + " 只" : "";
  var h = '<div class="sec pkBig">' + esc(title) + '<span class="why">　' + esc(pkPhaseTag()) +
    " 口径（服务端在**各槽**用**当日快照价**重算，非收盘口径" + sz + "）</span></div>" +
    '<div class="pkhd"><b>这四份与上方各块名单必然不同</b>：用的是当日快照价，而日线还没有当日那根 —— ' +
    "这不是故障。收盘链（≥15:05）跑完后本节自动消失，各块回到收盘口径。</div>" + body;
  if (pkIntra.note) h += '<div class="pkhd why">' + esc(pkIntra.note) + "</div>";
  return h + (typeof auctionBlockHtml === "function" ? auctionBlockHtml() : "");   /* ★ 2026-11-17 竞价轨迹块（auction_view.js；缺脚本⇒不显示，不报错） */
}
