/* =============================================================================
 * lhb_app.js — 「龙虎榜 / 涨停板晋级看板」页面逻辑（2026-11-06 新增）
 *
 * 只做三件事：① 取 `/api/lhb`（服务端 60s 缓存，取数与聚合在 src/fetch/lhb_live.js）；
 * ② 渲染（连板梯队 / 晋级漏斗 / 晋级概念 / 涨停池 / 炸板池 / 龙虎榜 / 近 5 日情绪）；
 * ③ 交互（搜索、筛选、点列排序、概念下钻、60s 自动刷新、深浅色）。
 * 口径不在本文件里发明：晋级/封板率由服务端算好下传，本文件只显示（避免"前端又算一遍"的漂移）。
 * 涨停板页专有的交互（列管理 / 排序下拉 / 下钻 / 导出）在 limitup_ui.js，本文件只在 bind 时挂一次。
 * ==========================================================================*/
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  /* 页面模式：/lhb（龙虎榜）与 /limitup（涨停板）共用本脚本，只渲染本页存在的挂载点。 */
  var PAGE = (document.body && document.body.getAttribute("data-lhb-page")) || "all";
  var LS = (function () { try { return window.localStorage; } catch (e) { return null; } })();

  var S = {
    data: null, loading: false, q: "", onlyProm: false, onlyHigh: false, onlyFirst: false, sealQ70: false, mainIn: false, earlyThick: false, sealFlt: "", intentFlt: "", flt: "", crossFlt: "", page: 1, pageSize: 10, hideCols: {}, colOrder: [], colW: {},
    mode: "chain", concept: null, ldTab: "market", lead: {}, leadWhy: {},
    cross: { zt: {}, zb: {}, lhb: {}, sameDay: false },
    sort: {
      zt: { k: "lbc", d: -1 }, zb: { k: "breakCnt", d: -1 }, lhb: { k: "net", d: -1 },
      series: { k: "date", d: -1 }
    }
  };

  /* ---------------- 小工具 ---------------- */
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); }
  /* ★ 2026-11-08：徽章文案**唯一**来源：描述在这里、数字从 `analysis().badges` 读（stats.json 每次重建都更新）；口径见 docs/lhb_field_dict.md §徽章 */
  var BADGE_TEXT = {
    "一字(不可买)": "一字板：09:25 封死、全天未开 —— 当日买不到，不等于「次日会跌」",
    "高位": "连板 ≥5：次日晋级率其实高于全样本，但已连涨多日，回撤风险是另一回事",
    "🏔最高板": "当日连板高度最高",
    "📈第二梯队": "仅次于最高板",
    "尾盘封": "首封晚于 14:30：封板太晚，次日晋级率明显偏低",
    "开板多": "炸板 ≥3 次：控盘偏弱（全场只差约 3pp，属弱信号）",
    "封单弱": "封单/流通 <1%：回封后抛压大（实测明显偏低）"
  };
  function badgeTip(f) {
    var base = BADGE_TEXT[f];
    if (!base) base = /^联动\(/.test(f) ? "所属题材当日涨停家数（越多越像主线）" : "";
    var a = analysis();
    var b = ((a && a.badges) || []).filter(function (x) { return x.key === f; })[0];
    if (b && b.n >= 20) {
      var all = a.badgeBase != null ? "，全样本 " + (a.badgeBase * 100).toFixed(1) + "%" : "";
      base += "｜同类历史次日晋级 " + (b.rate * 100).toFixed(1) + "%（n=" + b.n + all + "）";
    }
    return base;
  }
  function num(v) { return typeof v === "number" && isFinite(v) ? v : null; }
  function nf(v, d) { var n = num(v); return n == null ? "—" : n.toFixed(d == null ? 2 : d); }
  function yi(v) { var n = num(v); if (n == null) return "—"; var s = (n / 1e8).toFixed(2); return s === "-0.00" ? "0.00" : s; }
  function pct(v, d) { var n = num(v); return n == null ? "—" : (n > 0 ? "+" : "") + n.toFixed(d == null ? 2 : d) + "%"; }
  function cls(v) { var n = num(v); return n == null ? "" : (n > 0 ? "up" : (n < 0 ? "down" : "flat")); }
  function nz(v) { return v == null ? "—" : v; }
  function tag(kind, text, title) {
    return "<span class='tag " + kind + "'" + (title ? " title='" + esc(title) + "'" : "") + ">" + esc(text) + "</span>";
  }
  /* 封板类型：优先用服务端算好的 `sealType`（同花顺 `limit_up_type` + 首封/末封/开板兜底，
   * 唯一实现是 `lhb_analysis.sealTypeOf`）；页面只做兜底显示，不重造口径。 */
  /* ★ SEAL_DEF / TI_D_BASE / tiDetail 统一从 LhbDetail 读（两页共用，避免副本漂移）。
   *   tiTip 在 LhbDetail.tiTip 基础上追加 intentRateFor（本页内部依赖 analysis()）。 */
  var SEAL_DEF = window.LhbDetail && window.LhbDetail.SEAL_DEF || {};
  var TI_D_BASE = { "主动": true, "被动": true, "中性": true };
  function tiTip(intent, row) {
    var base = window.LhbDetail && window.LhbDetail.tiTip;
    var tip = base ? base(intent, row) : (intent + "（详情不可用）");
    var ir = row ? intentRateFor(row) : null;
    if (ir) tip += "\n📊 历史次日涨停率：" + (ir.rate * 100).toFixed(1) + "%（n=" + ir.n + "）";
    return tip;
  }
  function sealType(r) {
    if (!r) return null;
    if (r.sealType) return r.sealType;
    var raw = String(r.limitUpType || r.qType || r.type || "");
    if (/一字/.test(raw)) return "一字板";
    if (/T字/i.test(raw)) return "T字板";
    if (/换手/.test(raw)) return "换手板";
    var first = r.firstSeal, last = r.lastSeal;
    var open = r.breakCnt != null ? r.breakCnt : r.openNum;
    if (first === "09:25" && last === "09:25" && !open) return "一字板";
    if (first === "09:25" && ((last && last !== "09:25") || (open || 0) >= 1)) return "T字板";
    return first ? "换手板" : null;
  }
  function whyOf(code) { return S.leadWhy[code] || null; }
  /* `dashDay` 的唯一实现在 lhb_detail.js（本页两处调用都走它，别再各写一份）。 */
  function dashDay(s) { return window.LhbDetail ? window.LhbDetail.dashDay(s) : String(s || "—"); }
  /* ---------------- 产业链映射：由 lhb_detail.js 建一份，本页只读 ----------------
   * （两页共用同一个 map；本文件不再自己扫 PRESETS，避免 /lhb 与 /limitup 各算一份） */
  var CHAIN = (window.LhbDetail && window.LhbDetail.CHAIN) || { of: {}, label: {} };
  function chainsOf(code) { return window.LhbDetail ? window.LhbDetail.chainsOf(code) : []; }
  /* ---------------- 交叉身份（同一只票在两张榜上） ---------------- */
  function crossMaps() {
    var d = S.data, out = { zt: {}, zb: {}, lhb: {}, sameDay: false };
    if (!d || !d.ok) return out;
    ((d.zt && d.zt.rows) || []).forEach(function (r) { out.zt[r.code] = r; });
    ((d.zb && d.zb.rows) || []).forEach(function (r) { out.zb[r.code] = r; });
    out.sameDay = !!(d.lhb && d.lhb.sameDay);
    if (out.sameDay) ((d.lhb.rows) || []).forEach(function (r) { out.lhb[r.code] = r; });
    return out;
  }
  /* 徽章对象：`html` 直接进名称列，`text/tip` 供「+N」折叠后仍能读全（不丢信息，只不占版面）。
   * ★ 2026-11-13 去噪：实测每行 6–7 枚徽章把名称列撑到 627px、行高 52px（37 行只露 7 行），且**与列重复**：
   * 早/晚封=「首封」、厚/薄封单=「封单/流通」、多炸板=「炸板」、放量/缩量=「成交(亿)」、质量档=「封板质量」⇒ 折叠：前 3 枚直出，其余进「+N」。 */
  function bd(kind, text, tip) { return { html: tag(kind, text, tip), text: text, tip: tip || "" }; }
  function badgeFold(B) {
    if (!B.length) return "";
    var head = B.slice(0, 3).map(function (x) { return x.html; }).join("");
    if (B.length <= 3) return head;
    var rest = B.slice(3).map(function (x) { return x.text + (x.tip ? "：" + x.tip : ""); }).join("\n");
    return head + "<span class='tag more' title='" + esc(rest) + "'>+" + (B.length - 3) + "</span>";
  }
  /* 涨停池行徽章：**列里没有的信息**才直出（封板类型 / N天M板 / 上榜 / 龙头 / 未入候选 / 最高板 / 主力 / 联动）。
   * 与列重复的派生标记折进「+N」。口径不变，只是不再重复占版面。 */
  function ztBadges(r) {
    var B = [], z = r.ztStat, st = sealType(r), ti = r.tOpenIntent, mf = num(r.mainFlow);
    if (st) B.push(bd(st === "一字板" ? "risk" : (st === "T字板" ? "multi" : "seal"), st, SEAL_DEF[st]));
    if (z && z.days > z.ct && z.ct >= 2) B.push(bd("multi", z.days + "天" + z.ct + "板",
      "近 " + z.days + " 个交易日涨停 " + z.ct + " 次（当前 " + r.lbc + " 连板；不是连续 " + z.ct + " 天）"));
    if (S.cross.sameDay && S.cross.lhb[r.code]) B.push(bd("lhb", "上榜", "今日同时上龙虎榜"));
    var L = leadOf(r.code);
    if (L) { var _rr = (L.roles || []).map(function (x) { return x === "market" ? "市场" : (x === "buyable" ? "可买" : "题材"); });
      B.push(bd("lead", "👑", "龙头候选：" + _rr.join("/") + ((L.concepts && L.concepts.length) ? " · " + L.concepts.join("/") : (L.concept ? " · " + L.concept : "")))); }
    if (r.ladderPos === "最高板") B.push(bd("lead", "🏔最高板", "当日连板高度最高"));
    else if (r.ladderPos === "第二梯队") B.push(bd("multi", "📈第二梯队", "仅次于最高板"));
    var W = whyOf(r.code);
    if (W && !W.in && (r.lbc || 0) >= 2) B.push(bd("risk", "未入候选", (W.why || []).join("；")));
    if (ti && TI_D_BASE[ti]) B.push(bd(ti === "主动" ? "risk" : (ti === "被动" ? "seal" : "multi"),
      ti === "主动" ? "⚠T字·出货" : (ti === "被动" ? "✓T字·洗盘" : "T字·不明"), tiTip(ti, r)));
    if (mf != null) B.push(bd(mf > 0 ? "lead" : "risk", mf > 0 ? "🟢主力流入" : "🔴主力流出",
      "主力" + (mf > 0 ? "净流入 " : "净流出 ") + (Math.abs(mf) / 1e8).toFixed(2) + " 亿（同「今日快照」口径）"));
    if (r.themeWidth != null && r.themeWidth >= 3) B.push(bd(r.themeWidth >= 5 ? "lead" : "multi",
      r.themeWidth >= 5 ? "🔥强联动" + r.themeWidth : "🔗联动" + r.themeWidth, "所属题材当日涨停家数"));
    /* ↓ 以下与表格列重复（首封 / 封单流通 / 炸板 / 成交 / 质量），只进「+N」 */
    if (st !== "一字板") {
      var fm = hhmmMin(r.qFirstSeal || r.firstSeal);
      if (fm != null && (fm <= 9 * 60 + 35 || fm > 14 * 60)) B.push(bd(fm <= 9 * 60 + 35 ? "lead" : "risk", fm <= 9 * 60 + 35 ? "🟢早封" : "🔴晚封", "见「首封」列"));
      var sr = LhbDetail.sealRatio(r);
      if (sr != null && (sr >= 3 || sr < 1)) B.push(bd(sr >= 3 ? "lead" : "risk", sr >= 3 ? "🟢厚封单" : "🔴薄封单", "见「封单/流通」列"));
      var bn = r.qOpenNum != null ? r.qOpenNum : (r.openNum != null ? r.openNum : null);
      if (bn != null && bn >= 2) B.push(bd("risk", "🔴多炸板", "开板 " + bn + " 次，见「炸板」列"));
      var fc = num(r.qFloatCap || r.floatCap), amt = num(r.amount);
      if (fc != null && (fc < 3e9 || fc > 1e11)) B.push(bd(fc < 3e9 ? "multi" : "seal", fc < 3e9 ? "小盘" : "大盘", fc < 3e9 ? "流通<30亿" : "流通>100亿"));
      if (amt != null && (amt > 5e8 || amt < 1e8)) B.push(bd(amt > 5e8 ? "lead" : "risk", amt > 5e8 ? "放量" : "缩量", "见「成交(亿)」列"));
    }
    if (r.ftSealQuality && r.ftSealQuality.score != null) { var sq = r.ftSealQuality;
      B.push(bd(sq.score >= 70 ? "lead" : (sq.score < 40 ? "risk" : "multi"),
        (sq.score >= 70 ? "🟢强封" : (sq.score < 40 ? "🔴弱封" : "🟡一般")) + "(" + sq.score + ")",
        "见「封板质量」列：持续" + sq.sealPct + "%·平均开板" + sq.avgBreakSec + "s·封" + sq.enterCount + "次")); }
    if (r.ftTopBuyers && r.ftTopBuyers.length) B.push(bd("lhb", "🏛同花顺榜", "同花顺龙虎榜买1 " + (r.ftTopBuyers[0].net / 1e4).toFixed(0) + "万"));
    return badgeFold(B);
  }
  function zbBadges(r) {
    return (S.cross.sameDay && S.cross.lhb[r.code]) ? tag("lhb", "上榜", "今日同时上龙虎榜") : "";
  }
  /* 涨停原因（同花顺）：不新增列，压在名称下方一行；完全取不到就不写"—"，由表头备注说明覆盖率 */
  function reasonHtml(r) {
    if (!r.reason) return "";
    var full = r.reason;
    var short = r.reason.length > 26 ? r.reason.slice(0, 26) + "…" : r.reason;
    return "<span class='rsn' title='" + esc(full) + "'>" + esc(short) + "</span>";
  }
  function reasonTag(r) {
    var t = String((r && r.reason) || "").split("+").map(function (x) { return x.trim(); }).filter(Boolean);
    return t.length ? t[0] : "未分类";
  }
  function analysis() { return (S.data && S.data.analysis) || null; }
  function leadOf(code) { return S.lead[code] || null; }
  /* 龙虎榜行：它今天是不是涨停 / 炸板（只有同日榜单才标） */
  function lhbBadges(r) {
    if (!S.cross.sameDay) return "";
    var z = S.cross.zt[r.code];
    if (z) return tag("zt", z.lbc > 1 ? "涨停" + z.lbc + "板" : "涨停", "今日同时涨停");
    if (S.cross.zb[r.code]) return tag("zb", "炸板", "今日涨停被打开（炸板池）");
    return "";
  }
  /* 列 fmt 辅助（从 COLS 内联提取，减行数） */
  function fmtLastSeal(r) {
    var v = r.lastSeal; if (!v) return "—";
    var m = String(v).match(/(\d{1,2}):(\d{2})/), min = m ? parseInt(m[1],10)*60+parseInt(m[2],10) : null;
    var c = min != null ? (min <= 11*60 ? "up" : (min > 14*60 ? "down" : "")) : "";
    return "<span class='" + c + "' title='" + (min != null ? (min <= 11*60 ? "早盘回封（≤11:00）" : (min > 14*60 ? "尾盘回封（>14:00）" : "盘中回封")) : "") + "'>" + esc(v) + "</span>";
  }
  function fmtIntent(r) {
    var ti = r.tOpenIntent; if (!ti || !TI_D_BASE[ti]) return "<span class='sub'>—</span>";
    return tag(ti==="主动"?"risk":(ti==="被动"?"seal":"multi"), ti==="主动"?"⚠出货":(ti==="被动"?"✓洗盘":"不明"), tiTip(ti,r));
  }
  /* ---------------- 表格框架 ---------------- */
  var COLS = {
    zt: [
      { k: "code", t: "代码", w: "name", fmt: function (r) { return "<span class='code'>" + esc(r.code) + "</span>"; } },
      /* ★ 2026-11-13：原因也挂名称的 title —— 精简档收起原因行（37 行一屏看 23 行）时，悬停名称仍读得到全句 */
      { k: "name", t: "名称", fmt: function (r) { return "<b" + (r.reason ? " title='" + esc("涨停原因：" + r.reason) + "'" : "") + ">" + esc(r.name) + "</b>" + ztBadges(r) + reasonHtml(r); } },
      { k: "ind", t: "行业", fmt: function (r) { return esc(r.ind || "—"); } },
      { k: "chain", t: "产业链", fmt: function (r) { var c = chainsOf(r.code); return c.length ? c.map(function (x) { return "<span class='tag chain'>" + esc(x) + "</span>"; }).join("") : "<span class='sub' title='不在 36 条产业链预设池里（池外）'>—</span>"; } },
      { k: "lbc", t: "板数", tip: "连板数 = 该股连续在涨停池的天数（同花顺 high_days 只用于展示，不参与判定）", fmt: function (r) { return "<span class='lbc l" + (r.lbc >= 4 ? 4 : r.lbc) + "'>" + r.lbc + "板</span>"; } },
      { k: "pct", t: "涨幅", fmt: function (r) { return "<span class='" + cls(r.pct) + "'>" + pct(r.pct) + "</span>"; } },
      { k: "price", t: "现价", fmt: function (r) { return nf(r.price); } },
      { k: "fund", t: "封单(亿)", tip: "同花顺封单额 qSealAmount；缺失时回退东财 fund。与右侧「封单/流通」同一份口径。悬停时同时给出流通市值，便于判断封单的绝对量级", fmt: function (r) { return "<span class='up' title='流通 " + (r.floatCap ? (Math.round(r.floatCap / 1e6) / 100) + " 亿" : "—") + "'>" + yi(r.fund) + "</span>"; } },
      { k: "seal", t: "封单/流通", tip: "封单额 ÷ 流通市值（同花顺口径），与概率模型的特征同一来源", fmt: function (r) { var v = LhbDetail.sealRatio(r); if (v == null) return "—"; var c = v >= 3 ? "up" : (v < 1 ? "down" : ""); return "<span class='" + c + "' title='" + (v >= 3 ? "封单厚（≥3%，主力控盘强）" : (v < 1 ? "封单薄（<1%，回封后抛压大）" : "中间值")) + "'>" + nf(v, 2) + "%</span>"; } },
      { k: "mflow", t: "主力(亿)", tip: "当日主力净流入（东财 f62，元→亿）。涨停 + 主力净流出 = 拉高出货风险；空值 = 这一行东财没给（限流/停牌），不画 0", fmt: function (r) { return r.mainFlow == null ? "<span class='sub' title='这一行没有资金流数据：东财限流或停牌，不是 0'>—</span>" : "<span class='" + (r.mainFlow > 0 ? "up" : (r.mainFlow < 0 ? "down" : "")) + "'>" + yi(r.mainFlow) + "</span>"; } },
      { k: "prob", t: "次日概率", tip: "逻辑回归（246 天 · 12 列）预测「次日仍在涨停池」的概率；不是收益率、不是买卖建议。⚠ 不含封板质量：同质量档内概率由板数/一字/封单/首封决定 ⇒ 个例「质量 90 但概率 12%」不矛盾", fmt: function (r) { return probCell(r); } },
      { k: "amount", t: "成交(亿)", tip: "东财成交额；训练特征用的是 amountEst（流通市值×换手），两者接近但不同源", fmt: function (r) { return yi(r.amount); } },
      { k: "turnover", t: "换手", tip: "换手率（同花顺 qTurnover 优先）", fmt: function (r) { return nf(r.turnover) + "%"; } },
      { k: "firstSeal", t: "首封", tip: "首封时间（同花顺）；与 FTShare 的首封秒级时刻可能有 1 分钟内差异", fmt: function (r) { return esc(r.firstSeal || "—"); } },
      { k: "lastSeal", t: "末封", fmt: fmtLastSeal },
      { k: "breakCnt", t: "炸板", tip: "炸板次数（东财 breakCnt）；「开板」列用的是同花顺 openNum，两者口径不同，不可直接比较", fmt: function (r) { return r.breakCnt ? "<span class='down'>" + r.breakCnt + "</span>" : "0"; } },
      { k: "sealQ", t: "封板质量", tip: "FTShare 封板质量 0–100（持续封板 40% + 开板时长 30% + 封板次数 20% + 炸板 10%）。⚠ 只描述当日封板过程：实测（2025-11~2026-11）次日涨停率强封 22.6% > 一般 16.1% > 弱封 13.0%，但次日开盘溢价也随质量升高（强封 +2.8% / 一字 +6.5%）⇒「开盘买」的次日收益反而更低（强封 −0.1% / 弱封 +0.9%）。未进入概率模型", fmt: function (r) { var sq=r.ftSealQuality; if(!sq||sq.score==null)return "<span class='sub'>—</span>"; var cls=sq.score>=70?"up":(sq.score<40?"down":""); return "<span class='"+cls+"' title='持续"+sq.sealPct+"%·开板"+sq.avgBreakSec+"s·封"+sq.enterCount+"次·炸"+sq.breakCount+"次'>"+sq.score+"</span>"; } },
      { k: "lu", t: "近一年涨停", tip: "近 244 个交易日收盘涨停次数（同花顺口径，只在股票池内统计）—— 0–2 次是冷票、≥10 次是常客；空值 = 池外/上游没给", fmt: function (r) { return r.lu244 == null ? "<span class='sub' title='这只不在股票池内或上游没给（实测覆盖 84/85）'>—</span>" : "<b>" + r.lu244 + "</b>"; } },
      { k: "sealSuccess", t: "封板成功率", tip: "同花顺历史封板成功率（该股在涨停池里的封板成功比例，0–100%）—— ≥80% 说明封得稳、<50% 容易开板；空值 = 上游没给", fmt: function (r) { var v = r.qSuccessRate; if (v == null) return "<span class='sub' title='上游没给这一只的历史封板成功率'>—</span>"; var p2 = v <= 1 ? v * 100 : v; return "<span class='" + (p2 >= 80 ? "up" : (p2 < 50 ? "down" : "")) + "'>" + Math.round(p2) + "%</span>"; } },
      { k: "intent", t: "开板意图", tip: "T字板开板意图：被动≈洗盘 / 主动≈出货 / 中性；5 维规则判定，仅 T字板有值", fmt: fmtIntent },
      { k: "promoted", t: "晋级", tip: "只有今日晋级（昨日第 N 板 → 今日第 N+1 板）的票才有标记；「—」= 今日没晋级，不是缺数据", fmt: function (r) { return r.promoted ? "<span class='tag prom'>晋级</span>" : "<span class='sub' title='今日没晋级（不是缺数据）'>—</span>"; } }
    ],
    zb: [
      { k: "code", t: "代码", fmt: function (r) { return "<span class='code'>" + esc(r.code) + "</span>"; } },
      { k: "name", t: "名称", fmt: function (r) { return "<b>" + esc(r.name) + "</b>" + zbBadges(r); } },
      { k: "ind", t: "行业", fmt: function (r) { return esc(r.ind || "—"); } },
      { k: "chain", t: "产业链", fmt: function (r) { var c = chainsOf(r.code); return c.length ? c.map(function (x) { return "<span class='tag chain'>" + esc(x) + "</span>"; }).join("") : "<span class='sub' title='不在 36 条产业链预设池里（池外）'>—</span>"; } },
      { k: "pct", t: "涨幅", fmt: function (r) { return "<span class='" + cls(r.pct) + "'>" + pct(r.pct) + "</span>"; } },
      { k: "price", t: "现价", fmt: function (r) { return nf(r.price); } },
      { k: "toLimit", t: "距涨停", fmt: function (r) {
        var v = LhbDetail.toLimit(r);
        return v == null ? "—" : "<span class='sub' title='" + esc("涨停价 " + nf(r.ztp) + "（现价 " + nf(r.price) + "）") + "'>" + v.toFixed(2) + "%</span>";
      } },
      { k: "breakCnt", t: "炸板次数", fmt: function (r) { return "<b class='down'>" + (r.breakCnt || 0) + "</b>"; } },
      { k: "amount", t: "成交(亿)", fmt: function (r) { return yi(r.amount); } },
      { k: "mflow", t: "主力(亿)", tip: "当日主力净流入（东财 f62）——炸板最常见的解释就是主力在出；空值 = 这一行没有资金流", fmt: function (r) { return r.mainFlow == null ? "<span class='sub'>—</span>" : "<span class='" + (r.mainFlow > 0 ? "up" : (r.mainFlow < 0 ? "down" : "")) + "'>" + yi(r.mainFlow) + "</span>"; } },
      { k: "turnover", t: "换手", fmt: function (r) { return nf(r.turnover) + "%"; } },
      { k: "amplitude", t: "振幅", fmt: function (r) { return nf(r.amplitude) + "%"; } },
      { k: "firstSeal", t: "首封", fmt: function (r) { return esc(r.firstSeal || "—"); } },
      { k: "reason", t: "原因", tip: "同花顺涨停池只列「收盘涨停」的票 ⇒ 炸板股在上游本来就没有原因字段（不是取数失败）", fmt: function (r) { return r.reason ? reasonHtml(r) : "<span class='sub' title='上游无此字段：同花顺涨停池只列收盘涨停的票'>—</span>"; } }
    ],
    lhb: [
      { k: "code", t: "代码", fmt: function (r) { return "<span class='code'>" + esc(r.code) + "</span>"; } },
      { k: "name", t: "名称", fmt: function (r) { return lhbNameCell(r); } },
      { k: "net", t: "净买(亿)", fmt: function (r) {
        var v = LhbDetail.netRatio(r);
        return "<b class='" + cls(r.net) + "'>" + yi(r.net) + "</b>" +
          (v == null ? "" : "<span class='sub r' title='净买额 ÷ 榜内成交额'>" + (v > 0 ? "+" : "") + v.toFixed(1) + "%</span>");
      } },
      { k: "buy", t: "买入(亿)", fmt: function (r) { return yi(r.buy); } },
      { k: "sell", t: "卖出(亿)", fmt: function (r) { return yi(r.sell); } },
      { k: "dealAmt", t: "榜内成交(亿)", fmt: function (r) { return yi(r.dealAmt); } },
      { k: "pct", t: "涨跌幅", fmt: function (r) { return "<span class='" + cls(r.pct) + "'>" + pct(r.pct) + "</span>"; } },
      { k: "turnover", t: "换手", fmt: function (r) { return nf(r.turnover) + "%"; } },
      { k: "orgNet", t: "机构净买(亿)", fmt: function (r) {
        return r.orgNet == null ? "—" : "<span class='" + cls(r.orgNet) + "'>" + yi(r.orgNet) + "</span>" +
          (r.orgSeats ? "<span class='sub r' title='机构买卖席位数'>" + r.orgSeats + "席</span>" : "");
      } },
      { k: "reasons", t: "上榜原因", fmt: function (r) { var t = (r.reasons || []).join("；"); return "<span class='sub' title='" + esc(t) + "'>" + esc(t.length > 26 ? t.slice(0, 26) + "…" : t) + "</span>"; } }
    ],
    series: [
      { k: "date", t: "交易日", fmt: function (r) { return esc(r.date) + (r.missing ? " " + tag("miss", "取数失败", "该日涨停池/炸板池取数失败：留空，不当成 0 家") : ""); } },
      { k: "zt", t: "涨停", fmt: function (r) { return nz(r.zt); } },
      { k: "zb", t: "炸板", fmt: function (r) { return nz(r.zb); } },
      { k: "sealRate", t: "封板率", fmt: function (r) { return r.sealRate == null ? "—" : (r.sealRate * 100).toFixed(1) + "%"; } },
      { k: "baseN", t: "昨日基数", fmt: function (r) { return nz(r.baseN); } },
      { k: "promN", t: "晋级", fmt: function (r) { return nz(r.promN); } },
      { k: "promRate", t: "晋级率", fmt: function (r) { return r.promRate == null ? "—" : (r.promRate * 100).toFixed(1) + "%"; } }
    ]
  };
  S.hideCols = window.LhbDetail ? window.LhbDetail.loadCols(COLS.lhb) : {};
  var lay = window.LhbDetail ? window.LhbDetail.loadLayout(COLS.lhb) : { order: COLS.lhb.map(function (c) { return c.k; }), widths: {} };
  S.colOrder = lay.order; S.colW = lay.widths;

  function hhmmMin(s) { if (!s) return null; var m = String(s).match(/(\d{1,2}):(\d{2})/); return m ? parseInt(m[1],10)*60+parseInt(m[2],10) : null; }
  var INTENT_ORD = { "被动": 0, "中性": 1, "主动": 2 };
  function sortVal(r, k) {
    if (k === "chain") return chainsOf(r.code).join(",");
    if (k === "seal") return LhbDetail.sealRatio(r);
    if (k === "toLimit") return LhbDetail.toLimit(r);
    if (k === "reasons") return (r.reasons || []).join("；");
    if (k === "lastSeal") return hhmmMin(r.lastSeal);
    if (k === "intent") return r.tOpenIntent != null ? (INTENT_ORD[r.tOpenIntent] != null ? INTENT_ORD[r.tOpenIntent] : 1) : null;
    /* ★ 2026-11-08 修：这两列以前点了没反应 —— `sealQ` 不是数据字段（真值在 ftSealQuality.score）、
     *   `prob` 是对象（比较恒 NaN）。现在显式映射到数值。 */
    if (k === "sealQ") return r.ftSealQuality && r.ftSealQuality.score != null ? r.ftSealQuality.score : null;
    if (k === "prob") return r.prob && r.prob.p != null ? r.prob.p : null;
    var v = r[k];
    if (typeof v === "boolean") return v ? 1 : 0;
    return v == null ? null : v;
  }
  /* ⚠ 缺失值一律排最后（无论升/降序）：否则「机构净卖」按升序排时，`orgNet=null` 的票会顶到最前面
   *   ——那读起来像"机构净卖最多"，其实是"没有机构数据"。 */
  function sortRows(rows, st) {
    var k = st.k, d = st.d;
    return rows.slice().sort(function (a, b) {
      var x = sortVal(a, k), y = sortVal(b, k);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      if (typeof x === "string" || typeof y === "string") return d * String(x).localeCompare(String(y), "zh-CN");
      return d * (x === y ? 0 : (x < y ? -1 : 1));
    });
  }
  /* 龙虎榜名称格：桌面保持一行；手机上把代码 / 上榜原因 / 机构净买压进名称下方（列在窄屏被隐藏），
   * 这样 390px 宽只需要「名称 · 净买 · 涨跌幅」三列即可读完，不用横向拖。 */
  function lhbNameCell(r) {
    var rs = (r.reasons || []).join("；");
    var short = rs.length > 30 ? rs.slice(0, 30) + "…" : rs;
    var org = num(r.orgNet) == null ? "" : "<span class='mob-org " + cls(r.orgNet) + "'>机构 " + (r.orgNet > 0 ? "+" : "") + yi(r.orgNet) + "亿</span>";
    return "<b>" + esc(r.name) + "</b>" + lhbBadges(r) +
      "<span class='mob-sub'>" + esc(r.code) + "</span>" +
      (short ? "<span class='mob-rsn' title='" + esc(rs) + "'>" + esc(short) + "</span>" : "") + org;
  }
  function renderTable(tbl, kind, rows, emptyText) {
    if (!tbl) return;
    var LX = window.LimitupUI && window.LimitupUI.use(kind) ? window.LimitupUI : null;
    var cols = LX ? LX.cols(kind, COLS[kind]) : (kind === "lhb" && window.LhbDetail ? window.LhbDetail.orderCols(COLS[kind], S.colOrder) : COLS[kind]), st = S.sort[kind];
    var th = "<tr>" + cols.map(function (c) {
      var on = c.k === st.k;
      var ar = on ? (st.d < 0 ? "▼" : "▲") : "";
      var as = on ? (st.d < 0 ? "descending" : "ascending") : "none";
      return "<th class='c-" + c.k + "' data-k='" + c.k + "' tabindex='0' aria-sort='" + as + "' title='" + (c.tip ? esc(c.tip) + "｜" : "") + "点击或按 Enter 按 " + esc(c.t) + " 排序'>" + esc(c.t) + "<span class='ar'>" + ar + "</span></th>";
    }).join("") + "</tr>";
    var tb = rows.length ? rows.map(function (r) {
      var trAttr = kind === "lhb" ? " data-code='" + esc(r.code) + "' tabindex='0' title='点击查看详情'" : (LX ? " data-code='" + esc(r.code) + "' tabindex='0' title='点击查看详情 · 下钻'" : "");
      return "<tr" + trAttr + ">" + cols.map(function (c) { return "<td class='c-" + c.k + "' data-k='" + c.k + "'>" + c.fmt(r) + "</td>"; }).join("") + "</tr>";
    }).join("") : "<tr><td colspan='" + cols.length + "' class='empty'>" + esc(emptyText || "没有符合条件的标的") + "</td></tr>";
    tbl.querySelector("thead").innerHTML = th;
    tbl.querySelector("tbody").innerHTML = tb;
    Array.prototype.forEach.call(tbl.querySelectorAll("thead th"), function (el) {
      el.addEventListener("click", function () {
        var k = el.getAttribute("data-k");
        if (st.k === k) st.d = -st.d; else { st.k = k; st.d = (k === "name" || k === "code" || k === "ind" || k === "chain" || k === "firstSeal" || k === "reasons" || k === "toLimit") ? 1 : -1; }
        S.page = 1; renderAll();
      });
    });
    if (window.LhbDetail) window.LhbDetail.wireSortKeys(tbl);
    if (LX) LX.afterRender(tbl, kind, cols, rows);
    else if (kind === "lhb" && window.LhbDetail) {
      window.LhbDetail.applyColVis(tbl, cols, S.hideCols);
      window.LhbDetail.wireColLayout(tbl, cols, S.colOrder, S.colW, function (rerender) {
        window.LhbDetail.saveLayout(S.colOrder, S.colW);
        if (rerender) renderAll();
      });
    }
  }
  /* ---------------- 过滤 ---------------- */
  /* 龙虎榜行的行业：榜单接口不自带，同日涨停池里有就借过来（不同日不硬编） */
  function indOf(r) {
    var z = S.cross && S.cross.zt && S.cross.zt[r.code];
    return (r && r.ind) || (z && z.ind) || "";
  }
  function matchQ(r) {
    if (!S.q) return true;
    var q = S.q.toLowerCase();
    var hay = [r.code, r.name, indOf(r), r.reason, (r.reasons || []).join(" "), chainsOf(r.code).join(" ")].join(" ").toLowerCase();
    return hay.indexOf(q) >= 0;
  }
  var FLT = { "": "全部", netBuy: "净买", netSell: "净卖", orgBuy: "机构净买", orgSell: "机构净卖" };
  function lhbRows() {
    var rows = ((S.data && S.data.lhb && S.data.lhb.rows) || []).filter(matchQ);
    /* 单一筛选（互斥）：
     * 「净买/净卖」看 **net**（含游资/其他席位）；「机构净买/净卖」看 **orgNet**（唯一机构口径）。
     * `orgNet == null` 是**没有机构数据**，不是"净买为 0" ⇒ 两个机构筛都不收它。 */
    if (S.flt === "netBuy") rows = rows.filter(function (r) { return num(r.net) != null && r.net > 0; });
    else if (S.flt === "netSell") rows = rows.filter(function (r) { return num(r.net) != null && r.net < 0; });
    else if (S.flt === "orgBuy") rows = rows.filter(function (r) { return num(r.orgNet) != null && r.orgNet > 0; });
    else if (S.flt === "orgSell") rows = rows.filter(function (r) { return num(r.orgNet) != null && r.orgNet < 0; });
    if (S.crossFlt && window.LhbCross && S.cross && S.cross.sameDay) rows = window.LhbCross.filter(rows, S.crossFlt, S.cross);
    return rows;
  }
  function ztRows() {
    var rows = ((S.data && S.data.zt && S.data.zt.rows) || []).filter(matchQ);
    if (S.onlyProm) rows = rows.filter(function (r) { return r.promoted; }); if (S.onlyHigh) rows = rows.filter(function (r) { return r.lbc >= 2; }); if (S.onlyFirst) rows = rows.filter(function (r) { return r.lbc === 1; });   /* ★ 2026-11-28：「仅首板」=「2 板以上」的另一端（417 只里 388 只首板） */
    if (S.sealQ70) rows = rows.filter(function (r) { return r.ftSealQuality && r.ftSealQuality.score != null && r.ftSealQuality.score >= 70; });
    if (S.mainIn) rows = rows.filter(function (r) { return num(r.mainFlow) > 0; });
    if (S.earlyThick) rows = rows.filter(function (r) { var m = hhmmMin(r.firstSeal); return m != null && m <= 9 * 60 + 35 && LhbDetail.sealRatio(r) >= 3; });
    if (S.sealFlt) rows = rows.filter(function (r) { return sealType(r) === S.sealFlt; });
    if (S.intentFlt) rows = rows.filter(function (r) { return r.tOpenIntent === S.intentFlt; });
    if (S.concept) rows = rows.filter(function (r) {
      if (S.concept.mode === "ind") return (r.ind || "—") === S.concept.key;
      if (S.concept.mode === "reason") return reasonTag(r) === S.concept.key;
      var ks = CHAIN.of[r.code] || [];
      return S.concept.key === "__none" ? !ks.length : ks.indexOf(S.concept.key) >= 0;
    });
    return rows;
  }
  function zbRows() { return ((S.data && S.data.zb && S.data.zb.rows) || []).filter(matchQ); }

  /* ---------------- 渲染：梯队 / 漏斗 / 概念 ---------------- */
  function renderLadder() {
    var box = $("ladder");
    var rows = ((S.data && S.data.zt && S.data.zt.rows) || []);
    if (!rows.length) { box.innerHTML = "<div class='empty'>没有涨停数据（盘中 09:25 前或休市）</div>"; $("ladderNote").textContent = ""; return; }
    var max = rows.reduce(function (m, r) { return Math.max(m, r.lbc); }, 0);
    var groups = [];
    for (var h = max; h >= 1; h--) {
      var g = rows.filter(function (r) { return r.lbc === h; });
      if (!g.length) continue;
      g.sort(function (a, b) { return (b.fund || 0) - (a.fund || 0); });
      /* 每档最多铺 20 只（按封单降序）：1 板常有 60+ 只，全铺出来会把整页拉得很长（用户点名的「别太密集」）。
       * 剩下的靠档位标题的「N 只」+ 下方涨停池表（可搜索/排序）查看 —— 不是把它们丢掉。 */
      var shown = g.slice(0, window.LimitupUI ? window.LimitupUI.ladderCap() : 20);
      groups.push("<div class='rung'><div class='h h" + (h >= 4 ? 4 : h) + "'>" + h + " 板<br><span class='sub'>" + g.length + " 只</span></div><div class='names'>" +
        shown.map(function (r) {
          return "<span class='stk" + (r.promoted ? " prom" : "") + "' data-code='" + esc(r.code) + "' tabindex='0' role='button' title='" + esc(r.ind || "") + " · 封单 " + yi(r.fund) + " 亿 · 首封 " + esc(r.firstSeal || "—") + (r.promoted ? " · 晋级" : "") + "（点击或按 Enter 在涨停池定位）" + "'>" +
            "<b>" + esc(r.name) + "</b><span class='c'>" + esc(r.code) + "</span><span class='f'>" + yi(r.fund) + "亿</span></span>";
        }).join("") + (g.length > shown.length ? "<span class='stk more' title='其余 " + (g.length - shown.length) + " 只见下方涨停池'>+" + (g.length - shown.length) + " 只…</span>" : "") + "</div></div>");
    }
    box.innerHTML = groups.join("");
    $("ladderNote").textContent = "最高 " + max + " 板 · 共 " + rows.length + " 只（点名称可在下表定位）";
    Array.prototype.forEach.call(box.querySelectorAll(".stk"), function (el) {
      var go = function () {
        var c = el.getAttribute("data-code");
        S.q = c; $("q").value = c; renderAll();
      };
      el.addEventListener("click", go);
      /* 梯队名称可点 ⇒ 键盘同效（role=button 在生成时已给），与龙虎榜行/龙头表同一口径。 */
      if (window.LhbDetail) window.LhbDetail.keyAct(el, go);
    });
  }
  function renderProm() {
    var box = $("promBox"), d = S.data;
    if (!d || !d.stats || !d.stats.prom) { box.innerHTML = "<div class='empty'>没有晋级数据</div>"; return; }
    var p = d.stats.prom, out = [];
    if (p.prevMissing) {
      /* 取不到昨日池时 base/hit 都是 null —— 不许把它画成 0%，也不许把「算不了」说成「没有晋级」 */
      box.innerHTML = "<div class='empty'>昨日涨停池取数失败 ⇒ 晋级率、新首板、断板都算不了（已如实留空，不拿 0 冒充）</div>";
      return;
    }
    out.push("<div class='promrow'><span class='lv'>合计</span><div class='bar'><i class='" + (p.rate >= 0.25 ? "hot" : "") + "' style='width:" + (p.rate == null ? 0 : Math.min(100, p.rate * 100).toFixed(1)) + "%'></i></div><span class='n'>" + p.hit + " / " + p.base + " · " + (p.rate == null ? "—" : (p.rate * 100).toFixed(1) + "%") + "</span></div>");
    (p.byLbc || []).forEach(function (b) {
      var r = b.n ? b.promoted / b.n : null;
      out.push("<div class='promrow'><span class='lv'>" + b.lbc + " 板 → " + (b.lbc + 1) + " 板</span><div class='bar'><i style='width:" + (r == null ? 0 : Math.min(100, r * 100).toFixed(1)) + "%'></i></div><span class='n'>" + b.promoted + " / " + b.n + " · " + (r == null ? "—" : (r * 100).toFixed(1) + "%") + "</span></div>");
    });
    /* 新首板 / 断板：服务端 promote 实现算出来的量（退潮 = 断板多、新首板少；修复相反） */
    out.push("<div class='sub' style='margin-top:8px'>昨日涨停 " + p.base + " 只 → 今日晋级 " + p.hit + " 只；" +
      "今日新首板 " + nz(p.fresh) + " 只 · 昨日断板 " + nz(p.broken) + " 只。基数很小的档（如 4 板→5 板）晋级率波动大，别当胜率看。</div>");
    box.innerHTML = out.join("");
  }
  function conceptRows() {
    var rows = ((S.data && S.data.zt && S.data.zt.rows) || []);
    var g = {};
    rows.forEach(function (r) {
      var keys;
      if (S.mode === "ind") keys = ["ind:" + (r.ind || "—")];
      else if (S.mode === "reason") keys = ["reason:" + reasonTag(r)];
      else {
        var ks = CHAIN.of[r.code] || [];
        keys = ks.length ? ks.map(function (k) { return "chain:" + k; }) : ["none:"];
      }
      keys.forEach(function (k) {
        var o = g[k] = g[k] || { key: k, n: 0, prom: 0, maxLbc: 0, fund: 0, names: [], mode: k.indexOf("chain:") === 0 ? "chain" : (k.indexOf("ind:") === 0 ? "ind" : (k.indexOf("reason:") === 0 ? "reason" : "none")) };
        o.n++; if (r.promoted) o.prom++;
        o.maxLbc = Math.max(o.maxLbc, r.lbc);
        o.fund += (r.fund || 0);
        o.names.push(r.name + (r.lbc > 1 ? "(" + r.lbc + "板)" : ""));
      });
    });
    var out = Object.keys(g).map(function (k) {
      var o = g[k];
      o.label = o.mode === "ind" ? k.slice(4) : (o.mode === "reason" ? k.slice(7) : (o.mode === "none" ? "未归链" : (CHAIN.label[k.slice(6)] || k.slice(6))));
      o.rate = o.n ? o.prom / o.n : null;
      o.names = o.names.slice(0, 4);
      return o;
    });
    /* 未归链放最后：它是「池里没有的票」，对判断概念晋级没用，别占榜首 */
    out.sort(function (a, b) {
      if (a.mode === "none" || b.mode === "none") return (a.mode === "none" ? 1 : 0) - (b.mode === "none" ? 1 : 0);
      return (b.n - a.n) || (b.maxLbc - a.maxLbc) || (b.fund - a.fund);
    });
    return out;
  }
  function renderConcept() {
    var box = $("conceptBox"), rows = conceptRows();
    if (!rows.length) { box.innerHTML = "<div class='empty'>没有涨停数据</div>"; return; }
    var head = "<tr><th class='no-sort'>" + (S.mode === "ind" ? "行业" : (S.mode === "reason" ? "题材" : "产业链")) + "</th><th class='no-sort'>涨停</th><th class='no-sort'>晋级</th><th class='no-sort'>晋级率</th><th class='no-sort'>最高板</th><th class='no-sort'>代表股</th></tr>";
    var body = rows.slice(0, 20).map(function (o) {
      var sel = S.concept && ((S.concept.mode === "ind" && S.concept.key === o.label) || (S.concept.mode === "reason" && S.concept.key === o.label) || (S.concept.mode === "chain" && "chain:" + S.concept.key === o.key) || (S.concept.mode === "none" && o.mode === "none"));
      return "<tr data-key='" + esc(o.key) + "' class='" + (sel ? "hl" : "") + "' style='cursor:pointer'>" +
        "<td>" + esc(o.label) + "</td><td><b>" + o.n + "</b></td><td>" + o.prom + "</td><td>" + (o.rate == null ? "—" : (o.rate * 100).toFixed(0) + "%") + "</td><td>" + o.maxLbc + " 板</td><td class='sub'>" + esc(o.names.join("、")) + "</td></tr>";
    }).join("");
    var foot = "<tr><td colspan='6' class='sub' style='padding-top:8px'>" + (S.mode === "ind" ? "按东财行业（涨停池自带）聚合" : (S.mode === "reason" ? "按涨停原因的第一个标签聚合（同花顺）" : "按本仓产业链聚合（一只票可属多条链）")) + " · 点一行可筛选涨停池" + (S.concept ? " · 再点一次取消" : "") + "</td></tr>";
    box.innerHTML = "<table><thead>" + head + "</thead><tbody>" + body + foot + "</tbody></table>";
    Array.prototype.forEach.call(box.querySelectorAll("tbody tr[data-key]"), function (tr) {
      tr.addEventListener("click", function () {
        var k = tr.getAttribute("data-key");
        if (k.indexOf("ind:") === 0) { var key = k.slice(4); if (S.concept && S.concept.mode === "ind" && S.concept.key === key) S.concept = null; else S.concept = { mode: "ind", key: key }; }
        else if (k.indexOf("reason:") === 0) { var rk = k.slice(7); if (S.concept && S.concept.mode === "reason" && S.concept.key === rk) S.concept = null; else S.concept = { mode: "reason", key: rk }; }
        else if (k.indexOf("chain:") === 0) { var ck = k.slice(6); if (S.concept && S.concept.mode === "chain" && S.concept.key === ck) S.concept = null; else S.concept = { mode: "chain", key: ck }; }
        else S.concept = (S.concept && S.concept.mode === "none") ? null : { mode: "none", key: "__none" };
        renderAll();
      });
    });
  }

  /* ---------------- 渲染：情绪/推演 + 龙头候选 ---------------- */
  function rankText(p) { var n = num(p); return n == null ? "—" : "近史分位 " + Math.round(n * 100) + "%"; }
  function statusTag(st) {
    if (st === "passed") return tag("verified", "已验证", "留出段通过预注册判据");
    if (st === "failed") return tag("unverified", "未验证", "留出段未通过预注册判据；仅作描述");
    return tag("unverified", "样本不足");
  }
  function renderMood() {
    var box = $("moodBox"), a = analysis();
    if (!a) {
      box.innerHTML = "<div class='empty'>" + esc((S.data && S.data.analysisError) || "历史统计未生成") +
        "。生成：<code>node src/server/lhb_history.js --days=246 --apply</code></div>";
      $("moodNote").textContent = ""; return;
    }
    var s = a.sentiment || {};
    function card(label, v, p, unit) {
      return "<div class='mcard'><b>" + esc(v) + (unit || "") + "</b><span class='ml'>" + esc(label) +
        "</span><span class='mp'>" + esc(rankText(p)) + "</span></div>";
    }
    var cards = [
      card("涨停家数", s.zt && s.zt.v != null ? s.zt.v : "—", s.zt && s.zt.pct),
      card("晋级率", s.prom && s.prom.v != null ? (s.prom.v * 100).toFixed(1) : "—", s.prom && s.prom.pct, "%"),
      card("封板率", s.seal && s.seal.v != null ? (s.seal.v * 100).toFixed(1) : "—", s.seal && s.seal.pct, "%"),
      card("最高连板", s.maxStreak && s.maxStreak.v != null ? s.maxStreak.v : "—", s.maxStreak && s.maxStreak.pct, "板")
    ];
    var t = a.tomorrow;
    if (t) {
      var qv = function (x) { return x == null ? "—" : Math.round(x); };
      cards.push("<div class='mcard wide'><b>" + (t.p25 != null ? qv(t.p25) + " / <span class='up'>" + qv(t.p50) + "</span> / " + qv(t.p75) : "—") +
        "</b><span class='ml'>同状态次日涨停家数 下四分位/中位/上四分位" + (t.verified ? " " + statusTag("passed") : " " + statusTag("failed")) +
        "</span><span class='mp'>n=" + t.n + " · 历史同状态，不是预测</span></div>");
    } else {
      cards.push("<div class='mcard wide'><b>—</b><span class='ml'>同状态次日分布</span><span class='mp'>样本不足（n<10）</span></div>");
    }
    /* ★ 2026-11-13：今日该看的放首屏；H4/H8/H9a 的留出与 p 值折进 <details>（改前与「涨停家数」同权重占首屏）。 */
    var evi = [], st = a.sealTypes || {}, nH = st["换手板"] || 0, nT = st["T字板"] || 0, nO = st["一字板"] || 0, nAll = nH + nT + nO;
    cards.push("<div class='mcard wide'><b>换手 " + nH + " / T字 " + nT + " / 一字 " + nO + "</b><span class='ml'>封板结构</span>" +
      "<span class='mp'>一字=竞价封死未开；T字=开板后回封；换手=盘中换手后封板</span>" +
      (nAll ? "<div class='sealbar' role='img' aria-label='" + ("换手 " + nH + " / T字 " + nT + " / 一字 " + nO) + "'>" +
        "<i class='s-h' style='width:" + (nH / nAll * 100).toFixed(1) + "%'></i><i class='s-t' style='width:" + (nT / nAll * 100).toFixed(1) + "%'></i>" +
        "<i class='s-o' style='width:" + (nO / nAll * 100).toFixed(1) + "%'></i></div>" : "") + "</div>");
    var lv=a.eval&&a.eval.leader, tv=a.eval&&a.eval.theme, th=tv&&tv.holdout;
    var tvD = th?"留出 n="+th.nLead+" · "+(th.uplift*100).toFixed(1)+"pp · |t|="+(th.tUplift&&th.tUplift.t!=null?Math.abs(th.tUplift.t).toFixed(2):"—"):"留出段未产出";
    evi.push("<div class='mcard wide'><b>题材龙头（H8 口径）"+statusTag(tv?tv.status:null)+"</b><span class='ml'>题材=≥3只共享的非通用事件标签（名称梗也算）；龙头须 2 板以上</span><span class='mp'>"+esc(tvD)+(tv?"":"（旧口径 H1 "+(lv?statusTag(lv.status):"—")+"）")+"</span></div>");
    /* T字板开板意图分布 + H9a 差异检验 */
    var ti = a.tIntents || {}, tiN = (ti["主动"]||0)+(ti["被动"]||0)+(ti["中性"]||0);
    if (tiN > 0) {
      var irA = a.intentRates || [];
      var irAvg = function(t) { var h=0,n=0; irA.forEach(function(x){if(x.intent===t&&x.sufficient){h+=x.hit;n+=x.n;}}); return n?{rate:h/n,n:n}:null; };
      var pR=irAvg("被动"), aR=irAvg("主动"), nR=irAvg("中性");
      var tiTxt = "被动 "+(ti["被动"]||0)+(pR?"("+(pR.rate*100).toFixed(0)+"%)":"")+" / 主动 "+(ti["主动"]||0)+(aR?"("+(aR.rate*100).toFixed(0)+"%)":"")+" / 中性 "+(ti["中性"]||0)+(nR?"("+(nR.rate*100).toFixed(0)+"%)":"");
      evi.push("<div class='mcard wide'><b>"+tiTxt+"</b><span class='ml'>T字板开板意图（今日）</span><span class='mp'>括号内为历史次日涨停率·被动≈洗盘·主动≈出货·仅供参考</span></div>");
    }
    var ie = a.intentEval;
    if (ie && ie.status !== "insufficient") {
      var ieP = ie.status==="passed", ieD = ie.diff!=null?(ie.diff>0?"+":"")+(ie.diff*100).toFixed(1)+"pp":"—";
      var ieV = ie.pval!=null?(ie.pval<0.001?"<0.001":ie.pval.toFixed(3)):"—", ieH = ie.halves||{};
      var h1d = ieH.first&&ieH.first.diff!=null?(ieH.first.diff*100).toFixed(1)+"pp":"—";
      var h2d = ieH.second&&ieH.second.diff!=null?(ieH.second.diff*100).toFixed(1)+"pp":"—";
      evi.push("<div class='mcard wide'><b>被动 "+(ie.pRate!=null?(ie.pRate*100).toFixed(1):"—")+"% vs 主动 "+(ie.aRate!=null?(ie.aRate*100).toFixed(1):"—")+"%</b><span class='ml'>T字板意图差异检验（H9a）"+(ieP?" "+statusTag("passed"):" "+statusTag("failed"))+"</span><span class='mp'>差值 "+ieD+" · p="+ieV+" · 两半 "+h1d+"/"+h2d+" · 被动n="+(ie.pN||"—")+" 主动n="+(ie.aN||"—")+"</span></div>");
    }
    var ml = a.eval && a.eval.marketLeader;
    if (ml) {
      var mp = ml.uplift==null?"—":"提升 "+(ml.uplift*100).toFixed(1)+"pp（"+(ml.leaderRate*100).toFixed(1)+"% vs "+(ml.baseRate*100).toFixed(1)+"%）"+(ml.ci?" · 90%CI "+(ml.ci[0]*100).toFixed(0)+"~"+(ml.ci[1]*100).toFixed(0)+"%":"");
      mp += " · 含一字 "+(ml.oneWordRate==null?"—":(ml.oneWordRate*100).toFixed(0)+"%")+" · 可买 "+(ml.buyUplift==null?"—":(ml.buyUplift*100).toFixed(1)+"pp");
      evi.push("<div class='mcard wide'><b>市场龙头（H4 口径）"+statusTag(ml.status)+"</b><span class='ml'>连板→成交额；"+(ml.holdoutDays||"—")+" 天留出</span><span class='mp'>"+mp+"</span></div>");
    }
    box.innerHTML = cards.join("") + (evi.length
      ? "<details class='evi'><summary>📐 口径与证据（H4 / H8 / H9a · 留出检验与 p 值）<span class='sub'>历史 " + (a.windowDays || "—") + " 天，不是预测</span></summary><div class='evigrid'>" + evi.join("") + "</div></details>"
      : "");
    $("moodNote").textContent = "历史 " + (a.windowDays || "—") + " 天 · 截至 " + dashDay(a.asOf) +
      (a.stale ? " · ⚠ 统计已过期" : "") + " · 不是预测";
  }
  function lhbCell(x) {
    if (!x.lhb) return "<span class='sub'>—</span>";
    var l = x.lhb, out = [];
    if (l.orgNet > 0) out.push(tag("lead", "机构+" + yi(l.orgNet), "机构净买 " + yi(l.orgNet) + " 亿 · 席位 " + (l.orgSeats == null ? "—" : l.orgSeats)));
    else if (l.net > 0) out.push(tag("buy", "榜内+" + yi(l.net), "榜内净买 " + yi(l.net) + " 亿（含游资/其他，不是“游资净买”）"));
    else out.push("<span class='sub'>净卖/无</span>");
    return out.join("") + "<span class='sub r'>分" + (x.lhbScore == null ? "—" : x.lhbScore) + "</span>";
  }
  /* ★ 2026-11-08：删掉"展示层回退到冻表/精细格"的整条链（原 27 行 + 精细格 key 19 行）。
   *   为什么删：那条链最后会落到两年前的 H7b 冻表（2023-06~2024-03）⇒ 一旦 stats.probV2 缺失，
   *   整列会退回旧数字（用户点名的"绝对错误"）。现在只认服务端下发的 v2 概率，
   *   没有就显示「样本不可用」——宁可空着，不给旧数。冻表仍留给前瞻 monitor（`lhb_prob_monitor.js`）。 */
  /* ★ T字板开板意图的历史基准率（只给T字板 + sufficient 的格） */
  function intentRateFor(r) {
    var a = analysis();
    if (!a || !a.intentRates || !a.intentRates.length) return null;
    var intent = r.tOpenIntent || (sealType(r) === "T字板" ? "中性" : null);
    if (!intent) return null;
    var sk = (r.lbc || r.streak || 0) >= 5 ? ">=5" : String(r.lbc || r.streak || 0);
    for (var i = 0; i < a.intentRates.length; i++) {
      var x = a.intentRates[i];
      if (x.intent === intent && x.streak === sk && x.sufficient) return x;
    }
    return null;
  }
  /* 次日概率格（2026-11-13 去噪）：格内只留数字，样本/训练至/CI/驱动因子/意图率/影响因子全部进 tooltip
   * （实测该列曾占 260px、37 行各重复一遍「样本=17053 · 至11-11」）。⚠ 保留 `var c = x.prob;` / `c.sampleTo` /
   * `c.v2` / `c.kind === "logit"`：`test_lhb_prob_v2.js` ⑥ 靠它们证明「只读 v2、冻表回退已删」。 */
  function probCell(x) {
    var c = x.prob;
    if (!c || c.p == null) return "<span class='sub' title='服务端未给出概率（stats.probV2 缺失或该行无特征）'>—</span>";
    if (!(c.n >= 20)) return "<span class='sub' title='该格样本不足 20 条，不给概率（不拿 0 冒充）'>样本不足</span>";
    var FB_TIP = { fine: "四维精细格（首封·开板·封单比·板数）", streak: "同板数档汇总" }, tip = [];
    tip.push((c.kind === "logit" ? "逻辑回归" : "分格基准率") + " · " + (c.kind === "logit" ? "样本" : "n") + "=" + c.n + " · 训练至 " + (c.sampleTo || "—"));
    if (c.fallback) tip.push("回退档：" + (FB_TIP[c.fallback] || "同板数档"));
    if (c.ci) tip.push("CI " + (c.ci[0] * 100).toFixed(0) + "~" + (c.ci[1] * 100).toFixed(0) + "%");
    /* ★ v9：把「p 为什么会变」说清楚（用户点名：基准率修正会让单只票的 p 明显跳动） */
    if (c.shift != null && Math.abs(c.shift) >= 0.05) tip.push("基准率修正 " + (c.shift > 0 ? "+" : "") + c.shift + "（近 10 日晋级率 " + (c.rRecent * 100).toFixed(1) + "% vs 训练段 " + (c.rTrain * 100).toFixed(1) + "%）" + (c.gShift ? " · 一字×薄封组偏移 " + c.gShift : ""));
    if (c.v2 && c.drivers && c.drivers.length) tip.push("驱动因子：" + c.drivers.map(function (d) { return d.label + " " + (d.pp > 0 ? "+" : "") + d.pp.toFixed(1) + "pp"; }).join(" · "));
    if (c.calib) tip.push("⚠ 该子组样本外偏差 " + (c.calib.bias > 0 ? "+" : "") + (c.calib.bias * 100).toFixed(1) + "pp（n=" + c.calib.n + "，实际 " + (c.calib.rate * 100).toFixed(1) + "%）");
    var ir = intentRateFor(x);
    if (ir) tip.push("T字" + ir.intent + "：历史次日涨停 " + (ir.rate * 100).toFixed(1) + "%（n=" + ir.n + "）");
    var fs = probFactors(x);
    if (fs.length) tip.push("影响因子：" + fs.join("·"));
    return (c.fallback ? "<span class='sub'>≈</span>" : "") + "<b class='up'" + (c.calib ? " style='border-bottom:1px dotted #d29922'" : "") +
      " title='" + esc(tip.join("\n")) + "'>" + (c.p * 100).toFixed(1) + "%</b>" + (c.calib ? "<span class='sub'>⚠</span>" : "");
  }
  /* 影响因子摘要（原内联在 probCell 里；2026-11-13 提成纯函数以便折叠与单测）。口径不变。 */
  function probFactors(x) {
    var f = [], fm = hhmmMin(x.qFirstSeal || x.firstSeal);
    if (fm != null) { if (fm <= 9 * 60 + 35) f.push("早封"); else if (fm > 14 * 60) f.push("晚封"); }
    var sr = LhbDetail.sealRatio(x);
    if (sr != null) { if (sr >= 3) f.push("厚封单"); else if (sr < 1) f.push("薄封单"); }
    var fc = num(x.qFloatCap || x.floatCap);
    if (fc != null) { if (fc < 3e9) f.push("小盘"); else if (fc > 1e11) f.push("大盘"); }
    var amt = num(x.amount);
    if (amt != null) { if (amt > 5e8) f.push("放量"); else if (amt < 1e8) f.push("缩量"); }
    var bn = x.qOpenNum != null ? x.qOpenNum : (x.openNum != null ? x.openNum : null);
    if (bn != null && bn >= 2) f.push("多炸板");
    var mf = num(x.mainFlow);
    if (mf != null) { if (mf > 0) f.push("主力流入"); else if (mf < 0) f.push("主力流出"); }
    if (x.ftSealQuality && x.ftSealQuality.score != null) { var s = x.ftSealQuality.score; if (s >= 70) f.push("强封(" + s + ")"); else if (s < 40) f.push("弱封(" + s + ")"); }
    var a2 = analysis();
    if (a2 && a2.sentCells && a2.sentCells.length) {
      var LAB = { bull: "🟢利好", neutral: "⚪中性", bear: "🔴利空" }, lk = x.lbc != null ? x.lbc : x.streak, sk = lk >= 5 ? ">=5" : String(lk);
      for (var i = 0; i < a2.sentCells.length; i++) {
        var sc = a2.sentCells[i];
        if (sc.streak === sk && sc.sentiment !== "none" && sc.sufficient) { f.push(LAB[sc.sentiment] || sc.sentiment); break; }
      }
    }
    return f;
  }
  function renderLeaders() {
    var tbl = $("leaderTbl"), a = analysis();
    /* ★ 2026-11-13：14 列表格装 1–2 行龙头 ⇒ 1440 下横溢（实测 1496 > 1357）。改为卡片，复用抽屉的 .dgrid/.dcell。 */
    var TIP = {
      "封板质量": "FTShare 封板质量 0–100（持续封板 40% + 开板时长 30% + 封板次数 20% + 炸板 10%）。⚠ 只描述当日封板过程：强封次日涨停率更高，但开盘溢价也更高 ⇒ 质量高 ≠ 开盘买更赚；未进入概率模型（见 docs/lhb_prob_v4_prereg.md）",
      "封单/流通": "同花顺封单额 ÷ 同花顺流通市值（与概率模型同一源）",
      "次日概率": "逻辑回归（246 天 · 12 列）预测「次日仍在涨停池」的概率，不是收益率；悬停看样本与训练至",
      "历史次日晋级": "4 维精细格的同类历史晋级率（首封·开板·封单比·板数），与「次日概率」是两套口径",
      "主力净流入": "东财当日主力净流入（元），仅展示",
      "开板": "当日开板次数（同花顺优先，缺失用 FTShare 炸板次数）",
      "连板": "连板数 = 连续在涨停池的天数"
    };
    if (!a) { tbl.innerHTML = "<div class='empty'>历史统计未生成（见上方说明）</div>"; $("leaderNote").textContent = ""; return; }
    var want = S.ldTab === "buy" ? "buyable" : S.ldTab;
    var rows = (a.leaders || []).filter(function (x) { return (x.roles || [x.role]).indexOf(want) >= 0; });
    if (!rows.length) {
      tbl.innerHTML = "<div class='empty'>" + (S.ldTab === "buy" ? "没有 2 板以上的可买龙头（一字板不计入）"
        : (S.ldTab === "concept" ? "没有 ≥3 只共享题材、且含 2 板以上龙头的组" : "没有符合条件的龙头候选")) + "</div>";
    } else {
      tbl.innerHTML = "<div class='lcards'>" + rows.map(function (x) {
        var st = sealType(x), sq = x.ftSealQuality, mf = num(x.mainFlow);
        var base = x.base ? "<b class='" + (x.base.rate >= 0.2 ? "up" : "") + "'>" + (x.base.rate * 100).toFixed(1) + "%</b>" +
          "<span class='sub r'>n=" + x.base.n + (x.base.ci ? " · " + (x.base.ci[0] * 100).toFixed(0) + "~" + (x.base.ci[1] * 100).toFixed(0) + "%" : "") +
          (x.base.fallback === "streak" ? " · 同板数档" : "") + "</span>" : "<span class='sub'>样本不足</span>";
        var roles = (x.roles || [x.role]).map(function (r) { return r === "market" ? "市场" : (r === "buyable" ? "可买" : "题材"); }).join("/");
        var cs = x.concepts && x.concepts.length ? x.concepts : (x.concept ? [x.concept] : []);
        var cells = [
          ["连板", (x.streak != null ? x.streak + " 板" : "—") + (x.days ? " · " + x.days + "天" + (x.boards || "") + "板" : "")],
          ["首封", esc(x.firstSeal || "—")],
          ["封板", st ? tag(st === "一字板" ? "risk" : (st === "T字板" ? "multi" : "seal"), st, SEAL_DEF[st]) : "—"],
          ["封板质量", sq && sq.score != null ? "<b class='" + (sq.score >= 70 ? "up" : (sq.score < 40 ? "down" : "")) + "' title='持续" + sq.sealPct + "%·开板" + sq.avgBreakSec + "s·封" + sq.enterCount + "次·炸" + sq.breakCount + "次'>" + sq.score + "</b>" : "—"],
          ["封单/流通", x.sealRatio != null ? (x.sealRatio * 100).toFixed(2) + "%" : "—"],
          ["开板", x.openNum != null ? x.openNum + " 次" : "—"],
          ["次日概率", probCell(x)],
          ["历史次日晋级", base],
          ["主力净流入", mf == null ? "—" : "<b class='" + (mf > 0 ? "up" : "down") + "'>" + (mf > 0 ? "+" : "") + (mf / 1e8).toFixed(2) + " 亿</b>"],
          ["龙虎榜参考", lhbCell(x)]
        ];
        return "<div class='lcard' data-code='" + esc(x.code) + "' tabindex='0' role='button' title='点击或按 Enter 在涨停池定位'>" +
          "<div class='lhead'><b>" + esc(x.name) + "</b><span class='code'>" + esc(x.code) + "</span><span class='tag lead'>" + esc(roles) + "</span>" +
          (x.tOpenIntent && TI_D_BASE[x.tOpenIntent] ? tag(x.tOpenIntent === "主动" ? "risk" : (x.tOpenIntent === "被动" ? "seal" : "multi"), "T字·" + x.tOpenIntent, tiTip(x.tOpenIntent, x)) : "") +
          "<span class='lstreak'>" + (x.streak != null ? x.streak : "—") + " 板</span></div>" +
          "<div class='lconcept' title='" + esc(cs.join(" / ")) + "'>" + (cs.length ? esc(cs.join(" / ")) : "<span class='sub'>无 ≥3 只共享的题材</span>") +
          (x.themeWidthLabel ? " <span class='sub'>" + esc(x.themeWidthLabel) + "</span>" : "") +
          (x.ladderPos ? " " + tag("multi", x.ladderPos, "当日连板高度位置") : "") + "</div>" +
          "<div class='dgrid'>" + cells.map(function (c) {
            return "<div class='dcell'><span" + (TIP[c[0]] ? " title='" + esc(TIP[c[0]]) + "'" : "") + ">" + c[0] + "</span><b>" + c[1] + "</b></div>";
          }).join("") + "</div>" +
          "<div class='ltags'>" + ((x.flags || []).map(function (f) { return tag("risk", f, badgeTip(f)); }).join("") || "<span class='sub'>无风险标记</span>") + "</div></div>";
      }).join("") + "</div>";
    }
    Array.prototype.forEach.call(tbl.querySelectorAll(".lcard[data-code]"), function (el) {
      var go = function () {
        S.q = el.getAttribute("data-code"); $("q").value = S.q; renderAll();
        var zt = $("ztTbl"); if (zt && zt.scrollIntoView) zt.scrollIntoView({ behavior: "smooth", block: "center" });
      };
      el.addEventListener("click", go);
      /* 这一页其它可点元素（龙虎榜行、梯队名称）都支持 Enter/Space —— 龙头卡片同口径。 */
      if (window.LhbDetail) window.LhbDetail.keyAct(el, go);
    });
    var tv = a.eval && a.eval.theme;
    var ml = a.eval && a.eval.marketLeader;
    var ST_MAP = { passed:"已验证", failed:"未验证", insufficient:"样本不足" };
    var mlNote = "";
    if (S.ldTab==="market"&&ml) { mlNote=" · 市场龙头（H4）："+(ST_MAP[ml.status]||"未验证")+"（"+(ml.holdoutDays||"—")+" 天 "+(ml.uplift==null?"—":(ml.uplift*100).toFixed(1)+"pp")+(ml.oneWordRate==null?"":"；一字 "+(ml.oneWordRate*100).toFixed(0)+"%")+(ml.buyUplift==null?"":"；可买 "+(ml.buyUplift*100).toFixed(1)+"pp")+"）"; }
    else if (S.ldTab==="concept") { mlNote=" · 题材龙头（H8）："+(tv?(ST_MAP[tv.status]||"未评估"):"未评估")+(tv&&tv.holdout?"（n="+tv.holdout.nLead+" · "+(tv.holdout.uplift*100).toFixed(1)+"pp · |t|="+(tv.holdout.tUplift&&tv.holdout.tUplift.t!=null?Math.abs(tv.holdout.tUplift.t).toFixed(2):"—")+"）":""); }
    var baseNote = S.ldTab==="market"?"市场龙头：连板→成交额（H4）":(S.ldTab==="concept"?"题材：≥3只共享的非通用事件标签；龙头须 2 板以上":"可买：2 板以上且非一字");
    var le=a.eval&&a.eval.lhbEval, lhbNote=le?" · 龙虎榜参考："+(ST_MAP[le.h6]||"未验证")+"（不参与排序）":"";
    var pv=a.eval&&a.eval.probV2Eval, probNote=pv?" · 次日概率：v2 "+(ST_MAP[pv.status]||"未验证")+(pv.status==="passed"?"（"+pv.n+"条 · ECE "+(pv.ece*100).toFixed(1)+"pp · "+String(pv.from).slice(0,7)+"~"+String(pv.to).slice(0,7)+"）":""):"";
    $("leaderNote").textContent = "共 "+rows.length+" 只 · "+baseNote+mlNote+lhbNote+probNote;
  }

  /* ---------------- 渲染：全部 ---------------- */
  function setDelta(id, v, pp) { var el=$(id); if(!el)return; if(v==null){el.className="dl";el.textContent="较昨 —";return;} var txt=pp?(v*100).toFixed(1)+"pp":String(Math.round(v)); el.textContent="较昨 "+(v>0?"+":"")+txt; el.className="dl"+(v>0?" up":(v<0?" down":"")); }
  function renderKpis() {
    var d=S.data, setTxt=function(id,v){var el=$(id);if(el)el.textContent=v;};
    if (!d||!d.ok) { ["kZt","kZb","kSeal","kProm","kMax","kLhb","kLhbNet","kLhbSide","kLhbOrg"].forEach(function(id){setTxt(id,"—");}); ["kLhbNet","kLhbOrg"].forEach(function(id){var el=$(id);if(el)el.className="";}); ["dZt","dZb","dSeal","dProm"].forEach(function(id){var el=$(id);if(el){el.textContent="";el.className="dl";}}); return; }
    var st=d.stats||{}, dl=st.delta||{}, pm=st.prom||{};
    setTxt("kZt",st.ztCount); setTxt("kZb",st.zbCount);
    setTxt("kSeal",st.sealRate==null?"—":(st.sealRate*100).toFixed(1)+"%");
    setTxt("kProm",pm.rate!=null?(pm.rate*100).toFixed(1)+"%":(pm.prevMissing?"缺昨":"—"));
    var kp=$("kProm"); if(kp)kp.title=pm.prevMissing?"昨日涨停池取数失败⇒晋级率算不了":"昨日第 N 板→今日第 N+1 板";
    setTxt("kMax",st.maxLbc?st.maxLbc+"板":"—"); setTxt("kLhb",d.lhb&&d.lhb.count!=null?d.lhb.count:"—");
    /* 龙虎榜四件 KPI（合计/买卖家数/机构）由 lhb_detail.js 统一算与写；它不在时退回只显示家数 */
    if (window.LhbDetail && d.lhb) {
      window.LhbDetail.kpis(d).forEach(function (k) {
        var el = $(k.id); if (!el) return;
        el.textContent = k.text;
        if (k.cls != null) el.className = k.cls;
        if (k.title) el.title = k.title;
      });
    }
    setDelta("dZt", dl.zt);
    setDelta("dZb", dl.zb);
    setDelta("dSeal", dl.sealRate, true);
    setDelta("dProm", dl.promRate, true);
    setTxt("dayBadge", "数据日 " + dashDay(d.day));
    setTxt("srcBadge", d.source || "—");
    var sb = $("srcBadge");
    if (sb) sb.title = d.source || "";
  }
  /* 近 5 日龙虎榜：服务端从 `data/lhb/` 存档逐日读（当日用实时合并后的行），页面只交给 detail 渲染 */
  function renderLhbSeries() { if (window.LhbDetail) window.LhbDetail.fillSeries($("lhbSeriesTbl"), $("lhbSeriesNote"), S.data); }
  /* 龙虎榜行可点开详情（鼠标 / Enter / Space）；绑定与键盘语义在 lhb_detail.bindRows */
  function bindLhbRows() { if (window.LhbDetail) window.LhbDetail.bindRows($("lhbTbl"), openLhb); }
  function openLhb(code) {
    if (!window.LhbDetail) return;
    var rows = (S.data && S.data.lhb && S.data.lhb.rows) || [];
    var r = rows.filter(function (x) { return x.code === code; })[0];
    if (!r) return;
    var z = S.cross.zt[code] || null;
    window.LhbDetail.open(r, { lhb: r, zt: z, zb: S.cross.zb[code], sameDay: S.cross.sameDay, sealType: z ? sealType(z) : null,
      leader: leadOf(code), prob: z ? (z.prob || null) : null, chains: chainsOf(code), day: (S.data.lhb || {}).day, ind: indOf(r) }); if (window.LhbOps) window.LhbOps.onDrawer(r);   /* 抽屉「多日上榜」块 */
  }
  function renderAll() {
    var d = S.data; if (window.LhbOps) window.LhbOps.render(S);   /* 多日痕迹面板（放最前：下面失败分支会提前 return） */
    if (!d||!d.ok) {
      S.cross={zt:{},zb:{},lhb:{},sameDay:false}; S.lead={}; S.leadWhy={};
      [["ztTbl","zt","没有涨停数据"],["zbTbl","zb","没有炸板数据"],["lhbTbl","lhb","没有龙虎榜数据"],["seriesTbl","series","没有历史数据"]].forEach(function(a){renderTable($(a[0]),a[1],[],a[2]);});
      renderLhbSeries(); if(window.LhbDetail)window.LhbDetail.close();
      [["ladder","加载失败或没有数据"],["promBox","没有晋级数据"],["conceptBox","没有涨停数据"]].forEach(function(a){var el=$(a[0]);if(el)el.innerHTML="<div class='empty'>"+a[1]+"</div>";});
      if($("moodBox"))renderMood(); if($("leaderTbl"))renderLeaders(); return;
    }
    /* ★ 2026-12-02：Tab 上的两只计数（涨停 / 炸板） */
    if($("ztCount"))$("ztCount").textContent="("+((d.zt&&d.zt.rows)||[]).length+")"; if($("zbCount"))$("zbCount").textContent="("+((d.zb&&d.zb.rows)||[]).length+")";
    S.cross=crossMaps(); if (!S.cross.sameDay && S.crossFlt) S.crossFlt=""; S.lead={}; var an=analysis();
    S.leadWhy=(an&&an.leadWhy)||{};
    if(an)(an.leaders||[]).forEach(function(x){S.lead[x.code]=x;});
    if($("moodBox"))renderMood(); if($("leaderTbl"))renderLeaders(); if($("ladder"))renderLadder(); if($("promBox"))renderProm(); if($("conceptBox"))renderConcept();
    var zt=sortRows(ztRows(),S.sort.zt), zb=sortRows(zbRows(),S.sort.zb), lhb=sortRows(lhbRows(),S.sort.lhb);
    renderTable($("ztTbl"), "zt", zt, "没有符合条件的涨停");
    renderTable($("zbTbl"), "zb", zb, "没有符合条件的炸板");
    var lhbAll=(d.lhb&&d.lhb.rows)||[], orgN=0, posN=0, negN=0;
    lhbAll.forEach(function(r){if(num(r.orgNet)!=null){orgN++;if(r.orgNet>0)posN++;if(r.orgNet<0)negN++;}});
    var fltTag=S.flt?"「"+FLT[S.flt]+"」":"";
    var lhbEmpty = S.q ? ("没有匹配「"+S.q+"」的龙虎榜（全表 "+lhbAll.length+"）")
      : (S.crossFlt ? ("没有"+(S.crossFlt==="crossZt"?"同日涨停":"同日炸板")+"的龙虎榜（全表 "+lhbAll.length+"）")
      : ((S.flt==="orgBuy"||S.flt==="orgSell")?"没有"+fltTag+"的票（机构 "+orgN+"：净买 "+posN+"/净卖 "+negN+"）":(S.flt?"没有"+fltTag+"的票（全表 "+lhbAll.length+"）":"没有符合条件的龙虎榜")));
    var pg=window.LhbDetail?window.LhbDetail.sliceRows(lhb,S.page,S.pageSize):{rows:lhb,page:1};
    S.page=pg.page; renderTable($("lhbTbl"),"lhb",pg.rows,lhbEmpty);
    if(window.LhbDetail)window.LhbDetail.fillPager($("lhbPager"),$("lhbPageInfo"),$("lhbPrev"),$("lhbNext"),lhb.length,S.page,S.pageSize);
    bindLhbRows(); renderLhbSeries(); renderTable($("seriesTbl"),"series",sortRows((d.series||[]),S.sort.series),"没有历史数据");
    if (window.LhbCross) window.LhbCross.render(d, { analysis: analysis(), cross: S.cross, flt: S.crossFlt });
    var onLhb=S.cross.sameDay?zt.filter(function(r){return S.cross.lhb[r.code];}).length:null;
    var rs = (d.zt && d.zt.reasons) || null;
    var rsnNote = rs ? (rs.ok ? " · 原因 " + rs.matched + "/" + rs.total : " · 原因取不到") : "";
    if ($("ztNote")) $("ztNote").textContent = "共 " + zt.length + " 只" + (onLhb == null ? "" : " · 其中 " + onLhb + " 只同时上龙虎榜") + rsnNote +
      (S.onlyProm ? " · 仅晋级" : "") + (S.onlyHigh ? " · 2 板以上" : "") + (S.onlyFirst ? " · 仅首板" : "") + (S.sealQ70 ? " · 封板质量≥70" : "") + (S.mainIn ? " · 主力流入" : "") + (S.earlyThick ? " · 早封+厚封单" : "") + (S.sealFlt ? " · " + S.sealFlt : "") + (S.intentFlt ? " · 意图:" + S.intentFlt : "") + (S.concept ? " · 已按概念筛选" : "") + (S.q ? " · 搜索「" + S.q + "」" : "");
    if ($("zbNote")) $("zbNote").textContent = "共 " + zb.length + " 只 · 封板率 = 涨停 ÷（涨停 + 炸板）" + (S.q ? " · 搜索「" + S.q + "」· 命中 " + zb.length + " 只" : "") + " · 原因上游无（同花顺只列收盘涨停的票，不编）";
    var lb = d.lhb || {};
    /* 净买合计/买卖家数：服务端 `lhb.summary` 是唯一实现；旧缓存缺它时才用展示层兜底求和 */
    var sm = lb.summary || (window.LhbDetail ? window.LhbDetail.summary(lhbAll) : null);
    var netTxt = sm && sm.net != null ? ((sm.net > 0 ? "+" : "") + yi(sm.net) + " 亿") : "—";
    var crossTxt = S.crossFlt ? (S.crossFlt === "crossZt" ? " · 同日涨停" : " · 同日炸板") : "", hitTxt = (S.flt ? " · <b>仅" + esc(FLT[S.flt]) + "</b>" : "") + (S.q ? " · 搜索「" + esc(S.q) + "」" : "") + crossTxt + ((S.flt || S.q || S.crossFlt) ? " · 命中 " + lhb.length + " 只" : "");
    if ($("lhbNote")) $("lhbNote").innerHTML = lb.day
      ? ("共 " + lb.count + " 只 · 净买合计 " + netTxt + "（" + (sm ? sm.netBuy + " 买 / " + sm.netSell + " 卖" : "—") + "）" +
        " · 机构数据 " + orgN + "（净买 " + posN + " / 净卖 " + negN + "）" +
        hitTxt +
        " · 榜单日 " + esc(lb.day) +
        (lb.sameDay ? " · 与涨停池同日" : " <span class='tag lag'>滞后：与数据日不同</span> · 不做交叉标记"))
      : "取不到（可能未到发布日）";
    if ($("conceptNote")) {
      if (S.concept) $("conceptNote").textContent = "已选中：" + (S.concept.mode === "ind" ? S.concept.key : (S.concept.mode === "reason" ? S.concept.key : (S.concept.mode === "chain" ? (CHAIN.label[S.concept.key] || S.concept.key) : "未归链"))) + "（再点一次取消）";
      else $("conceptNote").textContent = S.mode === "reason" ? "按涨停原因首标签排序 · 点一行筛选" : "按今日涨停家数排序 · 点一行筛选";
    }
  }

  /* ---------------- 取数 ---------------- */
  function setErr(msg) { var el=$("errBox"); if(!el)return; if(!msg){el.hidden=true;el.textContent="";return;} el.hidden=false;el.textContent=msg; }
  function load(force) {
    if (S.loading) return; S.loading = true;
    var rb=$("btnRefresh"); if(rb){rb.disabled=true;rb.textContent="…";}
    fetch("/api/lhb"+(force?"?t="+Date.now():""),{credentials:"same-origin",cache:"no-store"})
      .then(function(r){return r.json();})
      .then(function(j) {
        if(!j||!j.ok){setErr((j&&j.error)||"取数失败");if(!S.data)S.data={ok:false};}else{setErr("");S.data=j;}
        S.loading=false; if(rb){rb.disabled=false;rb.textContent="↻ 刷新";}
        var ao=$("asOf"); if(ao)ao.textContent=window.MarketClock?MarketClock.statusText(new Date(),(j&&j.day)||(S.data&&S.data.day)||"",!!(j&&j.cached)):("更新 "+new Date().toLocaleTimeString("zh-CN",{hour12:false})+(j&&j.cached?"（缓存）":"")+" · 60s 自动刷新");   /* ★ 2026-11-28：时间文案由 MarketClock 统一（数据日 + 上次刷新 + 节拍），不再把休市写成「实时」 */
        renderKpis(); renderAll();
      })
      .catch(function (e) {
        setErr("取数失败：" + (e && e.message ? e.message : e) + "（登录过期请回看板重新登录）");
        S.loading = false;
        if (rb) { rb.disabled = false; rb.textContent = "↻ 刷新"; }
        renderKpis(); renderAll();
      });
  }

  /* ---------------- 交互 ---------------- */
  function bind() {
    ["q"].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener("input", function (e) { S.q = e.target.value.trim(); S.page = 1; renderAll(); });
    });
    [["onlyProm", "onlyProm"], ["onlyHigh", "onlyHigh"], ["onlyFirst", "onlyFirst"], ["sealQ70", "sealQ70"], ["mainIn", "mainIn"], ["earlyThick", "earlyThick"]].forEach(function (p) {
      var el = $(p[0]);
      if (!el) return;
      el.addEventListener("click", function () { S[p[1]] = !S[p[1]]; this.classList.toggle("on", S[p[1]]); renderAll(); });
    });
    /* 封板类型 / 开板意图下拉筛选 */
    var sf = $("sealFlt"); if (sf) sf.addEventListener("change", function () { S.sealFlt = this.value; S.page = 1; renderAll(); });
    var inf = $("intentFlt"); if (inf) inf.addEventListener("change", function () { S.intentFlt = this.value; S.page = 1; renderAll(); });
    /* 龙虎榜单一筛选（互斥；再点一次回到「全部」）。「机构净买」保留 id=onlyOrg（既有契约）。 */
    var FLT_IDS = { fltAll: "", onlyNetBuy: "netBuy", onlyNetSell: "netSell", onlyOrg: "orgBuy", onlyOrgSell: "orgSell" };
    function syncFlt() { Object.keys(FLT_IDS).forEach(function (id) { var x = $(id); if (x) x.classList.toggle("on", FLT_IDS[id] === S.flt); }); }
    Object.keys(FLT_IDS).forEach(function (id) {
      var el = $(id); if (!el) return;
      el.addEventListener("click", function () {
        var k = FLT_IDS[id];
        S.flt = (k && S.flt === k) ? "" : k; S.page = 1;
        /* 筛「净卖/机构净卖」时把排序也拨到对应方向：否则表里先显示净买最大的票，与筛选意图相反 */
        if (S.flt === "netSell") S.sort.lhb = { k: "net", d: 1 };
        else if (S.flt === "netBuy") S.sort.lhb = { k: "net", d: -1 };
        else if (S.flt === "orgSell") S.sort.lhb = { k: "orgNet", d: 1 };
        else if (S.flt === "orgBuy") S.sort.lhb = { k: "orgNet", d: -1 };
        syncFlt(); renderAll();
      });
    });
    syncFlt(); if (window.LhbOps) window.LhbOps.mount({ state: S, rerender: renderAll });   /* 多日面板 + 工具条 */
    if (window.LhbCross) window.LhbCross.mount(function (k) { S.crossFlt = (S.crossFlt === k ? "" : k); S.page = 1; renderAll(); });
    /* 手机分页：上一页/下一页 + 屏幕尺寸变化后重画（桌面切换回手机时按当前页夹取） */
    [["lhbPrev", -1], ["lhbNext", 1]].forEach(function (p) {
      var el = $(p[0]); if (el) el.addEventListener("click", function () { S.page = Math.max(1, S.page + p[1]); renderAll(); });
    });
    if (window.LhbDetail) window.LhbDetail.onResize(renderAll);
    ["chain", "ind", "reason"].forEach(function (m) {
      var el = $("mode" + m.charAt(0).toUpperCase() + m.slice(1));
      if (!el) return;
      el.addEventListener("click", function () {
        if (S.mode === m) return;
        S.mode = m; S.concept = null;
        ["modeChain", "modeInd", "modeReason"].forEach(function (id) { var x = $(id); if (x) x.classList.remove("on"); });
        el.classList.add("on"); renderAll();
      });
    });
    function ldTab(t) {
      S.ldTab = t;
      ["ldMarket", "ldConcept", "ldBuy"].forEach(function (id) {
        var x = $(id); if (x) x.classList.toggle("on", id === ({ market: "ldMarket", concept: "ldConcept", buy: "ldBuy" })[t]);
      });
      if ($("leaderTbl")) renderLeaders();
    }
    [["ldMarket", "market"], ["ldConcept", "concept"], ["ldBuy", "buy"]].forEach(function (p) {
      var el = $(p[0]); if (el) el.addEventListener("click", function () { ldTab(p[1]); });
    });
    var br = $("btnRefresh"); if (br) br.addEventListener("click", function () { load(true); });
    if (window.LhbDetail) window.LhbDetail.wireCols($("btnCols"), $("colPop"), COLS.lhb, S.hideCols, function () {
      window.LhbDetail.saveCols(S.hideCols);
      window.LhbDetail.applyColVis($("lhbTbl"), COLS.lhb, S.hideCols);
    }, function () {
      S.colOrder = COLS.lhb.map(function (c) { return c.k; }); S.colW = {};
      window.LhbDetail.saveCols(S.hideCols); window.LhbDetail.saveLayout(S.colOrder, S.colW); renderAll();
    });
    /* 主题：键/迁移/属性都走 theme_core.js（全站唯一实现）；此处只管本页按钮图标。
     * 旧键 `dsh_lhb_theme` 的迁移与删除在 theme_core.read() 里完成（读一次就搬走）。 */
    applyTheme(Theme.read());
    var bt = $("btnTheme"); if (bt) bt.addEventListener("click", function () { applyTheme(Theme.toggle()); });
    /* 涨停板页专有交互（列管理 / 排序下拉 / 行下钻 / 复制导出）：模块只在 /limitup 加载，别处不存在 ⇒ 此处判空。 */
    if (window.LimitupUI) window.LimitupUI.mount({ state: S, renderAll: renderAll, baseCols: COLS, analysis: analysis, sealType: sealType, chainsOf: chainsOf, leadOf: leadOf });
    if (window.MarketClock) window.MarketClock.start("limitup", function () { if (!document.hidden) load(false); }); else setInterval(function () { if (!document.hidden) load(false); }, 60000);   /* ★ 2026-11-28：旧实现是无条件 setInterval(60s) —— 实测周六 19:12 仍每 60 秒拉一次 /api/lhb（475–530KB） */
    document.addEventListener("visibilitychange", function () { if (!document.hidden) load(false); });
  }
  /* 主题落地走 theme_core 的 `Theme.apply`（唯一实现；此前本页自己又拼了一遍 data-theme）。 */
  function applyTheme(t) { Theme.apply(t); var bt = $("btnTheme"); if (bt) bt.textContent = t === "light" ? "🌙" : "☀️"; }

  bind();
  load(false);
})();