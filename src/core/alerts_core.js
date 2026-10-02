/* =============================================================================
 * alerts_core.js — A股预警规则引擎（PC 看板 storage_dashboard.html 与手机端 mobile.html 共用）
 *
 * 规则（全部基于实时行情 + 本地日线缓存 + 持仓，纯计算、无副作用）：
 *   chgUp    涨幅 ≥ 阈值%                      chgDown  跌幅 ≥ 阈值%
 *   vol      当日量 ≥ N 倍前20日均量            flowIn   主力净流入 ≥ 阈值亿
 *   flowOut  主力净流出 ≥ 阈值亿                surge    涨跌幅绝对值 ≥ 9.5%（涨跌停异动）
 *   ma20up   上穿 MA20（昨≤MA20昨 且 现价>MA20）ma20dn   下破 MA20
 *   costUp/cost  持仓盈亏 ≥ ±阈值%              stop     现价 ≤ 持仓止损价
 *
 * 用法：
 *   const list = AAlerts.eval({ map, pool, bars, meta, positions, cfg });
 *   // map: { code: { f2:价, f3:涨跌%, f5:量(手), f62:主力净流入(元) } }
 *   // pool: [{code,name}]  bars: DAILY_BARS  meta: BARS_META  positions: [{code,cost,stop,...}]
 *   // cfg: AAlerts.DEFAULT 同构（on/scope/chgUp/chgDown/vol/flow/ma20/surge/cost/stop）
 *   // 返回 [{code,name,rule,level,msg}]，level = "up" | "down"
 * ==========================================================================*/
"use strict";
(function () {
  const DEFAULT = { on: true, scope: "watch", chgUp: 5, chgDown: 5, vol: 2.5, flow: 1, ma20: true, surge: true, cost: 5, stop: true, notify: false };
  /* 展示优先级（数字小的排前面：风险类优先） */
  const ORDER = { stop: 0, ma20dn: 1, flowOut: 2, chgDown: 3, newsHit: 4, surge: 4, chgUp: 5, futPct: 6, flowIn: 6, vol: 7, ma20up: 8, cost: 9, costUp: 9 };
  const LABEL = {
    stop: "跌破止损", ma20dn: "跌破MA20", flowOut: "主力净流出", chgDown: "跌幅超阈值", surge: "涨跌停异动",
    chgUp: "涨幅超阈值", flowIn: "主力净流入", vol: "放量", ma20up: "站上MA20", cost: "持仓亏损", costUp: "持仓盈利",
    futPct: "期货异动", newsHit: "消息面命中"
  };

  /* 前 20 日均量（当日已在日线里时排除最后一条）。
   * ★ 2026-09-26：判定**不再自己写日期比较**，改走 `Signals.liveBarState`（唯一定义，见 signals_core）——
   *   它比"日期是否领先"多看一眼**报价是否真的变了**，所以休市日/隔夜刷新不会被误判成"盘前"。
   *   ⚠ 拿不到共享实现时**保守地不排除**最后一条（宁可少报几次放量，也不在错的基线上报警）。 */
  let SIG = null;
  function sigApi() {
    if (SIG) return SIG;
    try {
      SIG = (typeof window !== "undefined" && window.Signals) ||
        (typeof require === "function" ? require("./signals_core.js") : null);
    } catch (e) { SIG = null; }
    return SIG;
  }
  function prevAvgVol(bars, meta, code, today, livePrice, liveVol) {
    const b = bars ? bars[code] : null;
    if (!b || !Array.isArray(b.v) || b.v.length < 6) return null;
    const S = sigApi();
    const m = (meta && meta.today) ? meta : Object.assign({}, meta, { today: today });
    const st = (S && typeof S.liveBarState === "function") ? S.liveBarState(b, m, livePrice, liveVol, false) : null;
    const arr = (st && st.inclToday) ? b.v.slice(0, -1) : b.v.slice();
    const use = arr.slice(-20).filter(x => x > 0);
    if (use.length < 5) return null;
    return use.reduce((a, x) => a + x, 0) / use.length;
  }
  /* MA20 现值 / 前值 / 前收（用于判断穿越） */
  function ma20Info(bars, code) {
    const b = bars ? bars[code] : null;
    if (!b || !Array.isArray(b.c) || b.c.length < 22) return null;
    const c = b.c, n = c.length;
    const avg = a => a.reduce((s, v) => s + v, 0) / a.length;
    return { maNow: avg(c.slice(n - 20)), maPrev: avg(c.slice(n - 21, n - 1)), prev: c[n - 2] };
  }

  /* 规则吞噬：更强的信号触发时，去掉被它包含的弱信号（避免同一只票重复展示同一件事）
   *   surge（涨停/跌停 9.5%）已包含 chgUp/chgDown（5% 阈值）的信息
   *   stop（跌破止损）已包含 cost（亏损幅度）的信息 */
  const SWALLOW = { surge: ["chgUp", "chgDown"], stop: ["cost"] };
  function dedupe(list) {
    const byCode = {};
    list.forEach(x => (byCode[x.code] = byCode[x.code] || []).push(x));
    const out = [];
    Object.keys(byCode).forEach(c => {
      let items = byCode[c];
      Object.keys(SWALLOW).forEach(strong => {
        if (items.some(x => x.rule === strong)) {
          const drop = SWALLOW[strong];
          items = items.filter(x => drop.indexOf(x.rule) < 0);
        }
      });
      out.push.apply(out, items);
    });
    return out;
  }
  /* 按股票聚合：同一只票只占一个位置，多条信号合并显示（页面用它渲染预警条） */
  function group(list) {
    const by = {};
    list.forEach(x => {
      const g = by[x.code] = by[x.code] || { code: x.code, name: x.name, level: x.level, items: [], rank: 99 };
      g.items.push({ rule: x.rule, msg: x.msg, level: x.level });
      const r = ORDER[x.rule] != null ? ORDER[x.rule] : 50;
      if (r < g.rank) { g.rank = r; g.level = x.level; }
    });
    return Object.keys(by).map(c => by[c]).sort((a, b) => a.rank - b.rank);
  }

  function evalAlerts(ctx) {
    const c = ctx || {};
    const cfg = Object.assign({}, DEFAULT, c.cfg || {});
    if (!cfg.on) return [];
    const map = c.map || {}, bars = c.bars || null, meta = c.meta || null;
    const positions = c.positions || [], today = c.today || "";
    const out = [];
    (c.pool || []).forEach(st => {
      const d = map[st.code];
      if (!d) return;
      const chg = d.f3, price = d.f2;
      const nam = st.name || st.code;
      const push = (rule, level, msg) => out.push({ code: st.code, name: nam, rule: rule, level: level, msg: msg });
      if (chg != null && cfg.chgUp > 0 && chg >= cfg.chgUp) push("chgUp", "up", "涨 " + chg.toFixed(2) + "%");
      if (chg != null && cfg.chgDown > 0 && chg <= -cfg.chgDown) push("chgDown", "down", "跌 " + chg.toFixed(2) + "%");
      if (cfg.surge && chg != null && Math.abs(chg) >= 9.5) push("surge", chg > 0 ? "up" : "down", (chg > 0 ? "涨停 " : "跌停 ") + chg.toFixed(2) + "%");
      if (cfg.vol > 0 && d.f5 != null && d.f5 > 0) {
        const av = prevAvgVol(bars, meta, st.code, today, price, d.f5);
        if (av && av > 0) { const rt = d.f5 / av; if (rt >= cfg.vol) push("vol", (chg != null && chg < 0) ? "down" : "up", "放量 " + rt.toFixed(1) + "倍"); }
      }
      if (cfg.flow > 0 && d.f62 != null) {
        const fl = d.f62 / 1e8;
        if (fl >= cfg.flow) push("flowIn", "up", "主力净流入 " + fl.toFixed(2) + "亿");
        else if (fl <= -cfg.flow) push("flowOut", "down", "主力净流出 " + Math.abs(fl).toFixed(2) + "亿");
      }
      if (cfg.ma20 && price != null) {
        const m = ma20Info(bars, st.code);
        if (m) {
          if (m.prev <= m.maPrev && price > m.maNow) push("ma20up", "up", "站上 MA20(" + m.maNow.toFixed(2) + ")");
          else if (m.prev >= m.maPrev && price < m.maNow) push("ma20dn", "down", "跌破 MA20(" + m.maNow.toFixed(2) + ")");
        }
      }
      if (positions.length && price != null) {
        const p = positions.filter(x => x.code === st.code)[0];
        if (p) {
          if (cfg.stop && p.stop != null && p.stop > 0 && price <= p.stop) push("stop", "down", "⚠️ 跌破止损 " + p.stop);
          if (cfg.cost > 0 && p.cost) {
            const pnl = (price / p.cost - 1) * 100;
            if (pnl <= -cfg.cost) push("cost", "down", "亏损 " + pnl.toFixed(1) + "%（成本 " + p.cost + "）");
            else if (pnl >= cfg.cost) push("costUp", "up", "盈利 " + pnl.toFixed(1) + "%（成本 " + p.cost + "）");
          }
        }
      }
    });
    out.sort((a, b) => {
      const oa = ORDER[a.rule] != null ? ORDER[a.rule] : 50, ob = ORDER[b.rule] != null ? ORDER[b.rule] : 50;
      return oa - ob;
    });
    return dedupe(out);
  }

  /* ================= 期货异动阈值（外盘 / 国内商品） =================
   * 为什么也放在本文件：本文件的定位是"告警规则只有一套（PC/手机/服务端共用）"。
   * 期货虽然不是股票，但阈值判定同样是跨端共用的规则，另写一份必然出现两处不一致。
   *
   * 阈值为什么一品种一个数：各品种日常波动量级差很多 —— A50 日波动通常 <1%，
   * 原油能到 3~4%。若统一用 2%，结果是 A50 天天告警、原油从不告警。
   * 未单列的品种取 def。
   *
   * dir：both（涨跌都推，默认）| up（只推上涨，找机会）| down（只推下跌，避险） */
  const FUT_DEFAULT = {
    on: true, dir: "both", def: 2.5,
    pct: {
      hf_CHA50CFD: 0.8, hf_YM: 1, hf_ES: 1, hf_NQ: 1, hf_NK: 1.2,
      hf_CL: 3, hf_NG: 4, hf_GC: 1.5, hf_SI: 3, hf_HG: 1.5, hf_ZSD: 2,
      nf_SC0: 3, nf_RB0: 2, nf_I0: 3, nf_JM0: 3, nf_J0: 3, nf_SA0: 3, nf_FG0: 3,
      nf_LC0: 4, nf_SI0: 3, nf_LH0: 3, nf_M0: 2, nf_SR0: 2,
      /* 中金所（2026-09-25 收录）：阈值按**各品种自身 |日涨跌幅| 的 p90** 实测定，
       * 样本 n=832~2352 天（IF/IH/IC/T/TF 自 2017、TS 自 2018-08、IM 自 2022-07、TL 自 2023-04）：
       *   沪深300 1.90% · 上证50 1.82% · 中证500 2.23% · 中证1000 2.55%
       *   10年国债 0.32% · 5年国债 0.21% · 2年国债 0.09% · 30年国债 0.65%
       * 取法沿用既有品种（≈p90 ⇒ 约一成交易日告警，各品种假报率一致）。
       * ⚠️ 国债的绝对波动极小：若用默认 def=2.5%，**永远不会告警**（这就是"一品种一个数"的原因）。 */
      nf_IF0: 1.9, nf_IH0: 1.8, nf_IC0: 2.2, nf_IM0: 2.6,
      nf_T0: 0.3, nf_TF0: 0.2, nf_TS0: 0.1, nf_TL0: 0.7
    }
  };
  const FUT_LABEL = { futPct: "期货异动" };

  function futThreshold(cfg, code) {
    const c = cfg || {};
    const pct = Object.assign({}, FUT_DEFAULT.pct, c.pct || {});
    const v = pct[code];
    if (typeof v === "number" && isFinite(v) && v > 0) return v;
    const d = (typeof c.def === "number" && isFinite(c.def) && c.def > 0) ? c.def : FUT_DEFAULT.def;
    return d;
  }
  /* 联动提示：该期货异动时，A股里哪些方向受益 / 承压（来自 futures_data.js 的 FUT_MAP） */
  function futHint(futMap, code) {
    const mp = futMap && futMap[code] ? futMap[code].items : null;
    if (!mp || !mp.length) return "";
    const brief = a => a.slice(0, 3).map(i => i[1]).join("/") + (a.length > 3 ? " 等" + a.length + "只" : "");
    const up = mp.filter(i => (i[3] === undefined ? 1 : i[3]) === 1);
    const dn = mp.filter(i => i[3] === -1);
    const parts = [];
    if (up.length) parts.push("利好 " + brief(up));
    if (dn.length) parts.push("承压 " + brief(dn));
    return parts.join("；");
  }
  /* 期货告警：quotes = futures_core.parse 的输出；返回 [{code,name,rule:"futPct",level,msg,pct,thr}] */
  function evalFutures(cfg, quotes, futMap) {
    const c = Object.assign({}, FUT_DEFAULT, cfg || {});
    if (!c.on) return [];
    const out = [];
    (quotes || []).forEach(q => {
      /* 可疑值不告警：|涨跌|>30% 是字段错位的信号，报出去就是假警报（宁可漏报也不假报） */
      if (!q || q.empty || q.unsupported || q.suspect) return;
      if (q.pct === null || q.pct === undefined || !isFinite(q.pct)) return;
      const thr = futThreshold(c, q.c);
      if (Math.abs(q.pct) < thr) return;
      if (c.dir === "up" && q.pct <= 0) return;
      if (c.dir === "down" && q.pct >= 0) return;
      const up = q.pct > 0;
      const hint = futHint(futMap, q.c);
      const msg = (up ? "▲ +" : "▼ ") + q.pct.toFixed(2) + "%（阈值 " + thr + "%）" +
        (q.price !== null && q.price !== undefined && isFinite(q.price) ? " 现价 " + q.price : "") +
        (hint ? " → " + hint : "");
      out.push({ code: q.c, name: q.name || q.c, rule: "futPct", level: up ? "up" : "down",
        msg: msg, pct: q.pct, thr: thr, market: q.market || "", time: q.time || "" });
    });
    /* 按异动幅度降序：推送标题取第一条，最猛的排最前 */
    out.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
    return out;
  }

  /* ================= 连榜新进（每日选股连续入选） =================
   * 触发语义：某只股票**刚够线**的那天推一次（streak === minDays）。
   *   为什么不用"streak ≥ minDays 就每天推"：那样同一只票会连推 5、6、7… 天，
   *   而真正有信息量的是"它第一次达到 3 天"这个时刻。去重窗口只兜得住 30 分钟。
   *   onlyNew:false 可改成每天提醒（靠 alerts_log 的 30 分钟去重兜底）。 */
  /* ★ 默认关闭：「连榜越长越值得建仓」已实测否证（台账 L1），"连榜达标"只当"入选记录"提醒、
   * 不当机会信号。用户可在「⚙ 预警」里自行开启；memo 里显式 on 的旧用户不受影响。 */
  const PICK_DEFAULT = { on: false, minDays: 3, onlyNew: true };
  const PICK_LABEL = { pickStreak: "连榜新进" };

  function evalPickStreak(cfg, rows) {
    const c = Object.assign({}, PICK_DEFAULT, cfg || {});
    if (!c.on) return [];
    const minDays = (typeof c.minDays === "number" && c.minDays > 0) ? c.minDays : PICK_DEFAULT.minDays;
    const onlyNew = c.onlyNew !== false;
    const out = [];
    (rows || []).forEach(r => {
      if (!r || !r.isCurrent) return;                  // 只在榜的算
      if (!(r.streak >= minDays)) return;
      if (onlyNew && r.streak !== minDays) return;     // 只推"刚够线"那天
      const flowTxt = r.flowDays ? "，其中 " + r.flowDays + " 天有资金确认" : "";
      const bfTxt = r.bfDays ? "（含 " + r.bfDays + " 天回放）" : "";
      /* 拆榜后连榜有两条轨道：告警必须说清是**哪一榜**的连榜 ——
       * 同一只票"短线连榜 3 天"和"中线连榜 3 天"是两件事（准入与评估口径都不同）。 */
      const tkTxt = r.trackLabel ? "（" + r.trackLabel + "榜）" : "";
      out.push({
        code: r.code, name: r.name || r.code, rule: "pickStreak", level: "up",
        track: r.track || null, trackLabel: r.trackLabel || null,
        msg: tkTxt + "连续 " + r.streak + " 天入选每日选股" + flowTxt + bfTxt +
          (r.lastDate ? "，最近 " + r.lastDate : "") + (r.seg ? " · " + r.seg : ""),
        streak: r.streak, minDays: minDays
      });
    });
    out.sort((a, b) => b.streak - a.streak);
    return out;
  }

  const api = { DEFAULT: DEFAULT, ORDER: ORDER, LABEL: LABEL, SWALLOW: SWALLOW, eval: evalAlerts, dedupe: dedupe, group: group, prevAvgVol: prevAvgVol, ma20Info: ma20Info,
    FUT_DEFAULT: FUT_DEFAULT, FUT_LABEL: FUT_LABEL, evalFutures: evalFutures, futThreshold: futThreshold, futHint: futHint,
    PICK_DEFAULT: PICK_DEFAULT, PICK_LABEL: PICK_LABEL, evalPickStreak: evalPickStreak };
  if (typeof window !== "undefined") window.AAlerts = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
