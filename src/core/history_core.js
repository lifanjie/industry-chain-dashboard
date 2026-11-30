/* =============================================================================
 * history_core.js — 多日快照对比内核（PC 看板 / 手机端 / Node 脚本共用）
 *
 * 为什么需要它：
 *   history/ 里早期存档只有 613 只、且部分行的 price 可能是 0（原数据源对停牌股返回 0）。
 *   直接做"今日 vs 昨日"排行，会把从未入档的标的误判成"新进榜"，把停牌股算成 -100%。
 *   本模块把三件事集中处理，任何对比视图都必须经过它：
 *     ① 覆盖守卫：样本不足 / 部分覆盖的日期标记 partial，默认跳过不做对比
 *     ② 无效行过滤：price<=0 或 price 为空 → 不参与任何统计
 *     ③ 榜单进出判定：只在两日**都有有效数据**的标的中判定"新进/掉榜"
 *
 * 数据形态（history/YYYYMMDD.json）：
 *   { ts, count, source, stocks: { code: {name, price, chg, vol, amount, mainFlow, ...} },
 *     coverage:{have,pool,withPrice,noData}, partial:bool, _backfill:{...} }
 *
 * 用法：
 *   浏览器：本文件用 <script> 引入，取 window.HistCore
 *   Node ：const H = require("./history_core.js")
 *
 *   const idx = H.buildIndex([histFileA, histFileB]);   // 或 H.loadDir(dir)
 *   const view = H.compare(idx, idx.length - 1, idx.length - 2);
 * ==========================================================================*/
"use strict";
(function () {
  /* 单日样本下限：低于此值的存档不参与对比（默认 500，与快照存档门槛一致） */
  var MIN_SAMPLE = 500;

  function num(v) { return (typeof v === "number" && isFinite(v)) ? v : null; }

  /* 一行是否有效：必须能取到价格（停牌股 price=0 视为无效） */
  function validRow(r) {
    if (!r) return false;
    var p = num(r.price);
    return p != null && p > 0;
  }

  /* 把一只股票的某日行情压成对比用的最小切片（不整份复制，避免大对象跨端传递） */
  function slice(code, r) {
    if (!validRow(r)) return null;
    return {
      code: code,
      name: r.name || code,
      price: num(r.price),
      chg: num(r.chg),
      vol: num(r.vol),
      amount: num(r.amount),
      mainFlow: num(r.mainFlow),
      mainPct: num(r.mainPct),
      bf: r.bf === 1 ? 1 : 0
    };
  }

  /* ---------- 单日索引 ---------- */
  function buildDay(snap) {
    var s = (snap && snap.stocks) || {};
    var codes = Object.keys(s);
    var valid = {}, n = 0, raw = 0;
    for (var i = 0; i < codes.length; i++) {
      var c = codes[i];
      var row = slice(c, s[c]);
      if (row) { valid[c] = row; n++; }
      else raw++;
    }
    var cov = (snap && snap.coverage) || null;
    var pool = (cov && num(cov.pool)) || Object.keys(s).length;
    var partial = (snap && snap.partial === true) || n < MIN_SAMPLE || (pool > 0 && n < pool * 0.95);
    return {
      date: String((snap && (snap.date || snap.gen || snap.ts)) || "").slice(0, 10).replace(/-/g, ""),
      raw: codes.length,
      count: n,                                   // 有效行数
      invalid: raw,                               // 无效行数（price<=0 / 无价）
      pool: pool,
      partial: partial,
      /* ★ N363：把「**休市快照**」单独立出来 —— `partial` 是**日级**覆盖旗标（为"多日对比"设的），
       *   而 `flowStreak`（逐只连续资金流）只需要**这一只票那一行**有效（详见 signals_core 里它的注释）。 */
      nonTrade: !!(snap && (snap.nonTrade === true || String(snap.partialReason || "").indexOf("非交易日") >= 0)),
      backfilled: !!(snap && snap._backfill),
      noData: (cov && num(cov.noData)) || 0,
      rejected: null,                             // 对比时若被守卫拒绝，填原因
      byCode: valid
    };
  }

  /* ---------- 索引构建 ----------
   * 入参：数组，元素可以是对象({date,stocks}) 或 JSON 字符串；日期取自 date/gen/ts/文件名
   * 返回：按日期升序的 [{date,count,invalid,partial,backfilled,byCode}, ...]
   */
  function buildIndex(input) {
    var arr = Array.isArray(input) ? input : [input];
    var out = [];
    var byDate = {};
    for (var i = 0; i < arr.length; i++) {
      var it = arr[i];
      if (it == null) continue;
      var obj;
      if (typeof it === "string") { try { obj = JSON.parse(it); } catch (e) { continue; } }
      else obj = it;
      var day = buildDay(obj);
      if (!day.count) continue;
      /* ★ 同一交易日的存档**只保留最后读到的那一份**（2026-09-25 修真实缺陷）。
       *   为什么会有重复：`history/` 的存档文件按**生成日**命名（收盘后一份、次日盘前又一份），
       *   而 day.date 记的是**交易归属日** ⇒ 两份的 date 相同（实测 20260924 出现了两次）。
       *   原来这里只 sort、不去重，于是 `history_recent.js` 里出现两个同日条目，
       *   直接打挂 `test_dashboard` 的「导出日期升序」断言；下游（对比/换手）按索引取"前一天"时
       *   也会取到**同一天的另一个快照** —— 那是静默错数，比断言失败更糟。
       *   取"后读到的"= 文件名更晚的那份 = 更新的快照（loadIndex 按文件名升序喂进来）。 */
      /* ★ 2026-11-29：同日两份时**交易日那份优先** —— 周末 `snapshot --keep` 会写一份 `date=上一交易日` 且 `nonTrade:true` 的快照（文件名是今天 ⇒ 排在后头），按"后读优先"会把真存档顶掉 ⇒ 浏览器索引/`flowStreak` 把上一个真交易日当休市跳过（静默少一天） */
      if (byDate[day.date] !== undefined) { if (!(day.nonTrade === true && out[byDate[day.date]].nonTrade !== true)) out[byDate[day.date]] = day; continue; }
      byDate[day.date] = out.length;
      out.push(day);
    }
    out.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
    return out;
  }

  /* 取最近 n 个交易日（升序返回） */
  function recent(index, n) {
    if (!index || !index.length) return [];
    return index.slice(Math.max(0, index.length - (n || index.length)));
  }

  /* ---------- 两日对比 ----------
   * guard=true 时：任一日 partial → 返回 { ok:false, reason }，调用方必须降级显示而不是出结论
   */
  function compare(index, iToday, iPrev, opts) {
    var o = opts || {};
    var guard = o.guard !== false;
    var a = index[iToday], b = index[iPrev];
    if (!a || !b) return { ok: false, reason: "缺少可比的两日存档" };
    if (a.date === b.date) return { ok: false, reason: "两日相同" };
    if (guard) {
      if (a.partial) return { ok: false, reason: a.date + " 覆盖不足（有效 " + a.count + "/" + a.pool + "），不做排行", today: a, prev: b };
      if (b.partial) return { ok: false, reason: b.date + " 覆盖不足（有效 " + b.count + "/" + b.pool + "），不做排行", today: a, prev: b };
    }
    var codesA = Object.keys(a.byCode), codesB = Object.keys(b.byCode);
    var setA = {}, setB = {};
    codesA.forEach(function (c) { setA[c] = 1; });
    codesB.forEach(function (c) { setB[c] = 1; });
    var both = codesA.filter(function (c) { return setB[c]; });
    /* 只在两日都有有效数据时才判定进出榜，避免"从未入档"被算成新进 */
    var entered = codesA.filter(function (c) { return !setB[c]; });
    var left = codesB.filter(function (c) { return !setA[c]; });

    var flowTurn = [], chgJump = [], flowDrop = [];
    var minYuan = (o.minFlowYi != null ? o.minFlowYi : 0.2) * 1e8;   // 资金反转最小量级：默认 0.2 亿（低于此视为噪声）
    both.forEach(function (c) {
      var t = a.byCode[c], p = b.byCode[c];
      if (t.mainFlow != null && p.mainFlow != null) {
        var mag = Math.max(Math.abs(t.mainFlow), Math.abs(p.mainFlow));
        if (mag >= minYuan) {
          if (p.mainFlow < 0 && t.mainFlow > 0) flowTurn.push({ code: c, name: t.name, prev: p.mainFlow, now: t.mainFlow, delta: t.mainFlow - p.mainFlow });
          else if (p.mainFlow > 0 && t.mainFlow < 0) flowDrop.push({ code: c, name: t.name, prev: p.mainFlow, now: t.mainFlow, delta: t.mainFlow - p.mainFlow });
        }
      }
      if (t.chg != null && p.chg != null) chgJump.push({ code: c, name: t.name, prev: p.chg, now: t.chg, delta: t.chg - p.chg });
    });
    var by = function (k) { return function (x, y) { return y[k] - x[k]; }; };
    flowTurn.sort(by("delta")); flowDrop.sort(by("delta")); chgJump.sort(by("delta"));
    /* 进出榜是否可信：两日覆盖量级必须相当（比值 ≥0.8）。
     * 否则"新进/掉榜"很可能只是股票池扩容或数据源漏抓，不是真实变化 —— 前端据此省略该榜。 */
    var ratio = Math.min(a.count, b.count) / Math.max(1, Math.max(a.count, b.count));
    var churnReliable = ratio >= (o.churnRatio != null ? o.churnRatio : 0.8);

    return {
      ok: true,
      today: { date: a.date, count: a.count, partial: a.partial, backfilled: a.backfilled },
      prev: { date: b.date, count: b.count, partial: b.partial, backfilled: b.backfilled },
      comparable: both.length,
      churnReliable: churnReliable,
      entered: entered.map(function (c) { return a.byCode[c]; }),
      left: left.map(function (c) { return b.byCode[c]; }),
      turnIn: flowTurn.slice(0, o.top || 20),
      turnOut: flowDrop.slice(0, o.top || 20),
      chgJump: chgJump.slice(0, o.top || 20),
      warn: (a.backfilled || b.backfilled) ? "含回填数据：涨跌幅/资金流可用，换手率/PE/市值为空" : ""
    };
  }

  /* ---------- 连续资金流天数（**只服务"多日对比"面板的逐日读数，不是信号规则**） ----------
   * ⚠ 信号用的那份是 `signals_core.flowStreak`（**唯一实现**：只跳休市日 + 逐只 null 即停 + 日均门槛）；
   *   本函数不认"休市快照"、也不做日均判定 ⇒ **别往它上面接新消费方**（接了=第二份实现，两端必然漂）。目前只有测试用它。
   * 从最新一日往前数：mainFlow 同号连续天数；返回 {days, sign} */
  function flowStreak(index, code, iFrom) {
    var i = (iFrom == null) ? index.length - 1 : iFrom;
    var sign = 0, days = 0;
    for (; i >= 0; i--) {
      var row = index[i].byCode[code];
      if (!row || row.mainFlow == null || row.mainFlow === 0) break;
      var s = row.mainFlow > 0 ? 1 : -1;
      if (sign === 0) { sign = s; days = 1; continue; }
      if (s !== sign) break;
      days++;
    }
    return { days: days, sign: sign };
  }

  /* ---------- 选出最近一对"可比"的交易日 ----------
   * 跳过 partial（覆盖不足/非交易日）的日期，避免用周末或残缺存档做对比。
   * 返回 [iPrev, iToday] 的索引；不足两天时返回 null。
   */
  function pickPair(index, opts) {
    var o = opts || {};
    var list = index || [];
    /* reqCount：要求候选日"有效行数"达到全索引最大值的 ratio（默认 0.95）。
     * 作用：股票池扩容后，早年 613 只的存档即使自身完整，也不适合与 792 只的今日做排行对比。 */
    var maxCount = 1;
    list.forEach(function (d) { if (d.count > maxCount) maxCount = d.count; });
    var reqCount = o.reqCount != null ? o.reqCount : (o.ratio != null ? maxCount * o.ratio : maxCount * 0.95);
    var ok = list.map(function (d, i) { return { d: d, i: i }; })
      .filter(function (x) {
        if (!o.allowPartial && x.d.partial) return false;
        if (x.d.count < reqCount) return false;
        return true;
      });
    if (ok.length < 2) {
      if (!o.allowPartial && list.length >= 2) {
        return { prev: list.length - 2, today: list.length - 1, degraded: "无满足覆盖要求的连续两日，已回退为最近两日（含 partial），结论仅供参考" };
      }
      return null;
    }
    return { prev: ok[ok.length - 2].i, today: ok[ok.length - 1].i };
  }

  var api = { MIN_SAMPLE: MIN_SAMPLE, buildIndex: buildIndex, buildDay: buildDay, compare: compare, recent: recent, pickPair: pickPair, flowStreak: flowStreak, validRow: validRow };
  if (typeof window !== "undefined") window.HistCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
