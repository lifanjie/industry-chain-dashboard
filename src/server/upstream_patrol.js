/* =============================================================================
 * upstream_patrol.js — 上游数据源健康度每日巡检（★ 2026-10-11）
 *
 * 解决什么问题：
 *   看板的价值全部建立在数据新鲜度上，但既有 `/api/health` 只看"文件在不在、新不新"，
 *   看不到"这一行是不是空的"。已知的真实故障都是**静默降级**：
 *     · 2026-09-23 快照 917 行主力净流入全为 null（东财资金流失败、降级腾讯）
 *       ⇒ 两类连续资金流信号全市场归零，界面只会说"今天没有"
 *     · 2026-09-26 东财 push2 全节点持续失败 ⇒ 板块数据静默沿用 09-19 的旧份
 *     · 腾讯 fqkline?qfq 返回 501、东财 push2 被掐 ⇒ 日线抓取降级
 *   共同点：**系统静默降级，不报错，界面照常显示**。
 *
 * 设计原则：
 *   ① **进 /api/health**：通过 `items()` 纯函数并入，环路每轮自动观测
 *   ② **区分"没到"与"出错"**：所有指标查 sessionOf，休市日不计入故障
 *   ③ **复用既有实现**：flowState 已有（badge_clock），不重算；只扩展判定维度
 *   ④ **阈值有据**：每个阈值都说明"为什么是这个数"，不接受拍脑袋
 *
 * 五项指标（U1–U5）：
 *   U1 当日快照 mainFlow=null 占比（≥20% warn, ≥80% error）
 *   U2 板块 boardsStale 持续交易日数（≥2 warn, ≥5 error）
 *   U3 资金流源降级占比（交易时段内 sina≥50% warn）
 *   U4 快照 date 与交易日历一致性（不一致 warn）
 *   U5 历史存档 mainFlow 缺口 info 级（≥5% info, ≥20% 由 badge_clock 判 warn）
 *
 * 用法：
 *   const UP = require("./upstream_patrol.js");
 *   const items = UP.items(healthPayload);   // 纯函数，返回 [{level,text}]
 *   UP.applyTo(healthPayload);               // 并入 /api/health 载荷
 * ==========================================================================*/
"use strict";

/* ── 阈值常量（集中管理，测试可直接引用） ─────────────────────────────────────── */
const THRESHOLDS = {
  /* U1：mainFlow=null 占比。20% 与 badge_clock.flowItems 对齐（不造第二套标准）；
   *    80% 是 09-23 实测（917/917=100%）的"几乎全坏"档。 */
  FLOW_NULL_WARN_PCT: 0.20,
  FLOW_NULL_ERR_PCT: 0.80,
  /* U2：boardsStale 持续交易日数。1 天可能是瞬时限流；2 天以上说明不是瞬时故障；
   *    5 天 = 一周工作日，用户看到的数据已经是上周的。 */
  BOARDS_STALE_WARN_DAYS: 2,
  BOARDS_STALE_ERR_DAYS: 5,
  /* U3：资金流源降级占比。少量降级正常（个别票东财超时）；过半说明主源系统性不可用。
   *    只在交易时段内判（盘前/盘后 eastmoney 本来就不刷新）。 */
  FLOW_SRC_DEGRADED_PCT: 0.50,
  /* U5：历史存档 mainFlow 缺口 info 级。5% 是让运维能在 health 面看到趋势但不触发告警；
   *    ≥20% 由 badge_clock.flowItems 判 warn（那里已有完整文案与补法指引）。 */
  FLOW_GAP_INFO_PCT: 0.05
};

/* ── U1：当日快照 mainFlow=null 占比 ───────────────────────────────────────────
 * 数据来源：/api/health 的 snapshot + market_latest.json 的 stocks map
 * 用户假象：连续资金流信号全市场归零，界面说"今天没有"
 * 误报对策：只在 session.open=true 或 bars.last=date 时判（休市日快照继承同日早期值） */
function u1FlowNull(h) {
  if (!h || !h.snapshot) return [];
  /* 休市/非交易时段不判：快照可能继承同日早期值，null 偏高是正常的。
   * 只在 session.open=true 时判（交易时段内的快照才是实时抓取的）。 */
  var sess = h.session || null;
  var mktOpen = !!(sess && sess.open === true);
  if (!mktOpen) return [];

  /* 从 flowSources 推算 null 占比：flowSources = {eastmoney:N, sina:N, none:N}
   * none = mainFlow 为 null 的行（snapshot_core 写入时的口径）。
   * ⚠ 如果 flowSources 缺失（旧产物），退回"不判"（缺就不猜）。 */
  var fs = h.snapshot.flowSources || null;
  if (!fs) return [];
  var total = (fs.eastmoney || 0) + (fs.sina || 0) + (fs.none || 0);
  if (total <= 0) return [];
  /* ★ 2026-12-01：优先 `missing`（按 null 值数），老产物没有它才退回 `none`（按标签数）；**停牌**（缺流且无成交量）不算缺口 */
  var nullN = Math.max(0, ((fs.missing != null) ? fs.missing : (fs.none || 0)) - (fs.suspended || 0));
  if (nullN <= 0) return [];
  var pct = nullN / total;
  if (pct < THRESHOLDS.FLOW_NULL_WARN_PCT) return [];
  var lvl = pct >= THRESHOLDS.FLOW_NULL_ERR_PCT ? "error" : "warn";
  return [{ level: lvl, text: "上游巡检·资金流空值：当日快照 **" + nullN + "/" + total + "** 行（" +
    Math.round(pct * 100) + "%）主力净流入为空 ⇒ 连续资金流信号在这些票上断掉" +
    (lvl === "error" ? "（⚠ 几乎全坏，参考 09-23 故障）" : "") +
    "。补法：`node src/server/history_backfill.js --flow-gap`" }];
}

/* ── U2：板块 boardsStale 持续交易日数 ─────────────────────────────────────────
 * 数据来源：/api/health 的 sectors.boardsStale + sectors.boardsFrom + bars.last
 * 用户假象：板块排行显示一周前的数据，用户以为今天的
 * 误报对策：用交易日差（trading_days.dates 计数），不用自然日差 */
function u2BoardsStale(h) {
  if (!h || !h.sectors) return [];
  var sec = h.sectors;
  if (sec.boardsStale !== true) return [];
  var from = sec.boardsFrom || null;
  var barsLast = (h.bars && h.bars.last) || null;
  if (!from || !barsLast) {
    /* 只知道 stale 但不知道从哪天开始沿用 ⇒ 仍要报，只是不说天数 */
    return [{ level: "warn", text: "上游巡检·板块陈旧：板块资金流本次未取到，沿用旧份（来源日期未知）" }];
  }
  /* 计算交易日差：数 dates 里 >from 且 <=barsLast 的个数
   * ⚠★ 2026-10-12 修（真缺陷，实测）：`TD.dates()` 返回的是**带横杠**的 `"2024-02-20"`，
   *   而这里拿 `fromKey`/`lastKey`（已去掉横杠的 8 位）去比 ⇒ 字符串比较里 `"-"(0x2D) < "0"(0x30)`
   *   ⇒ `"2026-09-28" > "20260925"` **恒为 false** ⇒ `gapDays` **恒为 0** ⇒ `gapDays <= 0` 直接 return []
   *   ⇒ **只要 `boardsFrom` 存在，U2 这条告警就永远不会响**（2026-09-26 那次「板块沿用 8 天」正是它该抓的）。
   *   判据：`node archive/dev-out/_probe_u2.js`（修前 `u2BoardsStale({boardsFrom:"2026-09-25",bars.last:"2026-10-09"})`
   *   返回 `[]`，而真实交易日差是 **5** ⇒ 应为 error）。修法：把 dates 逐个归一化成 8 位再比。 */
  var tdDates = null;
  try { tdDates = require("../shared/trading_days.js").dates(); } catch (e) { /* 日历不可用 */ }
  var gapDays = null;
  if (tdDates && tdDates.length) {
    var fromKey = String(from).replace(/-/g, "");
    var lastKey = String(barsLast).replace(/-/g, "");
    gapDays = tdDates.map(function (d) { return String(d).replace(/-/g, ""); })
      .filter(function (d) { return d > fromKey && d <= lastKey; }).length;
  }
  if (gapDays == null) {
    /* 日历不可用 ⇒ 用自然日差兜底（比不报好，但文案标明口径） */
    var a = new Date(from), b = new Date(barsLast);
    if (!isNaN(a.getTime()) && !isNaN(b.getTime())) {
      gapDays = Math.max(0, Math.round((b.getTime() - a.getTime()) / 86400000));
    }
  }
  if (gapDays == null || gapDays <= 0) return [];
  var lvl = gapDays >= THRESHOLDS.BOARDS_STALE_ERR_DAYS ? "error" : (gapDays >= THRESHOLDS.BOARDS_STALE_WARN_DAYS ? "warn" : null);
  if (!lvl) return [];
  var calNote = tdDates ? "" : "（⚠ 日历不可用，按自然日估算）";
  return [{ level: lvl, text: "上游巡检·板块陈旧：板块资金流已沿用 **" + gapDays + " 个交易日**的旧份（自 " +
    String(from).slice(0, 10) + "）" + calNote +
    (lvl === "error" ? " ⇒ 排行数据严重过期" : "") +
    "。成因：东财 push2 持续不可达 / 腾讯降级源也失败" }];
}

/* ── U3：资金流源降级占比 ──────────────────────────────────────────────────────
 * 数据来源：/api/health 的 snapshot.flowSources + session.open
 * 用户假象：资金流数字来自不同口径，跨日对比失真
 * 误报对策：只在 session.open=true 时判 */
function u3FlowSrcDegraded(h) {
  if (!h || !h.snapshot) return [];
  var sess = h.session || null;
  if (!sess || sess.open !== true) return [];
  var fs = h.snapshot.flowSources || null;
  if (!fs) return [];
  var em = fs.eastmoney || 0, sina = fs.sina || 0;
  var total = em + sina;
  if (total <= 0) return [];
  var pct = sina / total;
  if (pct < THRESHOLDS.FLOW_SRC_DEGRADED_PCT) return [];
  return [{ level: "warn", text: "上游巡检·资金流降级：交易时段内 **" + sina + "/" + total + "** 行（" +
    Math.round(pct * 100) + "%）资金流来自新浪降级源（东财主源不可达）⇒ 与东财口径有 ≈2% 偏差，跨日对比可能失真" }];
}

/* ── U4：快照 date 与交易日历一致性 ────────────────────────────────────────────
 * 数据来源：/api/health 的 snapshot.date + session
 * 用户假象：同一根 K 线被算两遍，信号重复触发
 * 误报对策：只在 session.state=trading && date < session.lastTrade 时判 */
function u4DateMismatch(h) {
  if (!h || !h.snapshot || !h.snapshot.date) return [];
  var sess = h.session || null;
  if (!sess) return [];
  /* 只在"今天是交易日"且"快照日期早于今天"时判 —— 收盘后/休市日 date=昨日是正常的 */
  if (sess.state !== "trading") return [];
  var snapDate = String(h.snapshot.date).replace(/-/g, "");
  var today = String(sess.day || "").replace(/-/g, "");
  if (!today || snapDate >= today) return [];
  /* 快照日期早于今天的交易日 ⇒ 错位 */
  return [{ level: "warn", text: "上游巡检·日期错位：快照数据日 **" + String(h.snapshot.date).slice(0, 10) +
    "** 早于今天（" + String(sess.day).slice(0, 10) + "，交易日）⇒ 同一根 K 线可能被算两遍，信号可能重复触发" +
    "。常见成因：快照抓取失败后继承了上一份" }];
}

/* ── U5：历史存档 mainFlow 缺口 info 级 ───────────────────────────────────────
 * 数据来源：/api/health 的 flowState（badge_clock 已算好）
 * 用户假象：同 U1 但程度较轻
 * 与 badge_clock.flowItems 的关系：它判 ≥20% warn；这里补 ≥5% info（进 health 但不告警） */
function u5FlowGapInfo(h) {
  if (!h || !h.flowState) return [];
  var s = h.flowState;
  if (!s.date || !(s.count > 0) || !(s.nulls > 0)) return [];
  var pct = s.nulls / s.count;
  /* ≥20% 由 badge_clock.flowItems 判 warn，这里只补 5%~20% 的 info */
  if (pct >= THRESHOLDS.FLOW_NULL_WARN_PCT) return [];
  if (pct < THRESHOLDS.FLOW_GAP_INFO_PCT) return [];
  return [{ level: "ok", text: "上游巡检·资金流缺口（info）：最近交易日（" + s.date + "）有 " +
    s.nulls + "/" + s.count + " 行（" + Math.round(pct * 100) + "%）主力净流入为空（<20% 不触发 warn，但值得留意趋势）" }];
}

/* ── 汇总：纯函数，返回 [{level,text}] ─────────────────────────────────────── */
function items(h) {
  return [].concat(u1FlowNull(h)).concat(u2BoardsStale(h)).concat(u3FlowSrcDegraded(h))
    .concat(u4DateMismatch(h)).concat(u5FlowGapInfo(h));
}

/* ── 并入 /api/health 载荷（与 badge_clock.applyTo 同款） ─────────────────── */
function applyTo(out) {
  if (!out) return out;
  var extra = items(out);
  if (!extra.length) return out;
  out.items = (out.items || []).concat(extra);
  var bad = out.items.filter(function (x) { return x.level !== "ok"; });
  if (extra.some(function (x) { return x.level === "error"; })) out.level = "error";
  else if (out.level === "ok" && bad.length) out.level = "warn";
  if (bad.length) out.headline = bad[0].text + (bad.length > 1 ? " 等 " + bad.length + " 项" : "");
  /* 把巡检状态也挂上去，方便独立脚本读取 */
  out.upstreamPatrol = { itemCount: extra.length, hasError: extra.some(function (x) { return x.level === "error"; }) };
  return out;
}

module.exports = {
  items: items, applyTo: applyTo, THRESHOLDS: THRESHOLDS,
  /* 暴露单项供测试直接喂 */
  u1FlowNull: u1FlowNull, u2BoardsStale: u2BoardsStale, u3FlowSrcDegraded: u3FlowSrcDegraded,
  u4DateMismatch: u4DateMismatch, u5FlowGapInfo: u5FlowGapInfo
};
