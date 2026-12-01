/* =============================================================================
 * snapshot_health.js — 数据健康度判定（服务端 /api/health 与前端横幅共用）
 *
 * 解决什么问题：
 *   快照失败、只只降级腾讯、日线缓存陈旧、历史存档覆盖不足——这些原先只写日志文件，
 *   页面完全看不出来，你会以为"数字是今天的"。本模块把它们统一成一句话结论 + 等级。
 *
 * 等级：
 *   ok    正常（数据新鲜、来源无降级）
 *   warn  需要留意（部分降级 / 缓存偏旧 / 历史覆盖不全）
 *   error 不可信（快照抓取大面积失败 / 服务端不可达 / 数据严重过期）
 *
 * 输入（与服务端 /api/health 返回同构，前端可直传）：
 *   { serverOk, tradeTime,                                      // 可达性 + 服务端判的"是否交易时段"
 *     session: { day, state, why, note, open, nextOpen },        // ★ 开市态（含法定节假日；见下"休市中"）
 *     snapshot: { ts, ageSec, count, pool, source, fallbackCount, mergedFromPrev },
 *     lastError: { ts, error, diag }, failList: { at, count },
 *     bars: { gen, last, codes, staleDays }, character: { gen, codes }, events: { gen, codes },
 *     index: { gen, last, codes },       // 指数日线缓存（picks 的 vsIndex/theme 大盘基准）
 *     sectors: { gen },                  // 板块资金流 / 两融 / 北向（sectors_data.js）
 *     night: { date }, history: [{ date, count, pool, partial }] }
 * ==========================================================================*/
"use strict";
(function () {
  var SNAP_FRESH_SEC = 15 * 60;      // 交易时段内快照超过 15 分钟没更新 = 偏旧
  var SNAP_STALE_SEC = 60 * 60;      // 超过 1 小时 = 不可信
  var BARS_WARN_DAYS = 2;            // 日线缓存 2 个自然日未更新 = 偏旧
  var BARS_ERR_DAYS = 5;
  var BENCH_WARN_DAYS = 2;           // 指数基准（picks 大盘基准）2 个自然日未更新 = 偏旧
  var BENCH_ERR_DAYS = 5;
  var SECTORS_WARN_DAYS = 2;         // 板块资金流 2 个自然日未更新 = 偏旧

  function num(v) { return (typeof v === "number" && isFinite(v)) ? v : null; }
  /** ★ 2026-12-01：快照的 FTShare 跳过原因是**那一刻**的事实；进程里已有 key ⇒ 点名"下次快照应消失"（否则读的人以为现在还缺） */
  function ftWhy(snap, h) { var why = (snap && snap.ftFlow && (snap.ftFlow.error || snap.ftFlow.skipped)) || "未观测", env = h && h.upstream && h.upstream.env; if (/冷却中（剩 \d+ 分钟）/.test(why)) return why + "（快照时点状态，非当前）"; return (why === "未配置 FTSHARE_API_KEY" && env && env.ftshare) ? why + "（⚠ 进程已读到 key，是快照生成时没读到 ⇒ 下次快照应消失）" : why; }
  /* ★ 2026-12-01：快照的 HH:MM（降级句必须说清"这是哪一刻的快照"，否则夜里看像"此刻正在限流"） */
  function hhmm(ts) { var d = ts ? parseTs(ts) : null; return d ? (("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2)) : ""; }/* 时间解析：兼容三种写法，避免把"刚刚生成"误判成"8 小时前"
   *   ① "…T09:49:59.123Z" UTC（market_latest.json 的 ts）；② "…T17:49:59" 无时区后缀 → 按北京时间
   *   (UTC+8) 解释（character_fetch / events_fetch 用本地时间拼的 gen）；③ "… 17:49:59" 同上、空格分隔 */
  function parseTs(iso) {
    if (!iso) return null;
    var s = String(iso).trim();
    if (/(Z|[+-]\d{2}:?\d{2})$/.test(s)) return new Date(s);
    s = s.replace(" ", "T");
    return new Date(s + "+08:00");
  }
  function daysBetween(isoA, isoB) {
    if (!isoA) return null;
    var a = parseTs(isoA);
    var b = isoB ? new Date(isoB) : new Date();
    if (!a || isNaN(a.getTime())) return null;
    return Math.floor((b.getTime() - a.getTime()) / 86400000);
  }
  /* A股交易时段（与 snapshot_core.js 一致）：周一~五 09:25~11:30 / 13:00~15:05 */
  function isWeekend(d) {
    var day = (d instanceof Date) ? d.getDay() : new Date(String(d) + "T12:00:00").getDay();
    return day === 0 || day === 6;
  }
  function isTradeTime(d) {
    d = d || new Date();
    if (d.getDay() === 0 || d.getDay() === 6) return false;
    var m = d.getHours() * 60 + d.getMinutes();
    return (m >= 9 * 60 + 25 && m <= 11 * 60 + 30) || (m >= 13 * 60 && m <= 15 * 60 + 5);
  }

  /* 主判定：返回 { level, headline, items:[{level,text}], lines:[string] } */
  function assess(h, now) {
    h = h || {};
    var items = [];
    var push = function (level, text) { items.push({ level: level, text: text }); };

    /* ① 服务端健康接口是否可达 */
    if (h.serverOk === false) {
      push("error", "服务端健康接口不可达（离线或服务未启动）");
    }

    /* ② 快照新鲜度 —— ★ 2026-10-01：**休市中**（`h.session` 由 /api/health 下发：周末/法定节假日）
     *   行情本来就不刷新 ⇒ 阈值放宽到 15d/30d，文案改说"停在哪个截面 + 几号开市"，
     *   别把长假里正常的不刷新报成「服务可能已停止」（那正是长假期间会出现的假告警）。 */
    var s = h.snapshot || null;
    if (s && num(s.ageSec) != null) {
      var mins = Math.round(s.ageSec / 60);
      var closed = !!(h.session && (h.session.state === "holiday" || h.session.state === "weekend"));
      var stale = s.ageSec > (closed ? 15 * 24 * 3600 : h.tradeTime === false ? 24 * 3600 : SNAP_FRESH_SEC);
      var dead = s.ageSec > (closed ? 30 * 24 * 3600 : h.tradeTime === false ? 3 * 24 * 3600 : SNAP_STALE_SEC);
      if (dead) push("error", "行情快照已 " + mins + " 分钟未更新（服务可能已停止）");
      else if (stale) push("warn", "行情快照距今 " + mins + " 分钟（阈值 " + (closed ? "15d" : h.tradeTime === false ? "24h" : "15min") + "）");
      else push("ok", closed
        ? "休市（" + h.session.why + "）：行情快照停在 " + String(s.ts || "").slice(0, 16).replace("T", " ") + "，休市中不再刷新属正常" + (h.session.nextOpen ? "（" + h.session.nextOpen + " 开市）" : "")
        : "行情快照 " + (mins < 1 ? "刚刚" : mins + " 分钟前") + "更新");
      if (num(s.pool) && num(s.count) != null && s.count < s.pool) push(s.count < s.pool * 0.9 ? "error" : "warn", "快照覆盖 " + s.count + "/" + s.pool + " 只");
      if (num(s.mergedFromPrev) > 0) push("warn", "有 " + s.mergedFromPrev + " 只用上一份快照补齐（stale 标记）");
      /* ★ 2026-12-01：先读 `missing`（按 null 值数），再把 **停牌**（缺流且当日无成交量）剔掉 —— 实测 2026-12-01 那 3 只全是停牌/退市整理，没有数据可补 */
      var fs0 = s.flowSources || {}, nf = num(fs0.missing) != null ? num(fs0.missing) : (num(fs0.none) || 0), susp = num(fs0.suspended) || 0, real = Math.max(0, nf - susp);
      if (s.source && String(s.source).indexOf("tencent") >= 0) push("warn", "东财限流，本快照" + (hhmm(s.ts) ? "（" + hhmm(s.ts) + "）" : "") + "已降级腾讯行情" + (num(s.fallbackCount) ? "（" + s.fallbackCount + " 只）" : "") + (real > 0 && num(s.count) ? "；资金流空 " + real + "/" + s.count + " 行（最近一次 FTShare 补缺：" + ftWhy(s, h) + "）" : "") + (susp > 0 ? "；另有 " + susp + " 只停牌（无数据可补）" : ""));
      /* ★ 上游限流止损（2026-09-27）：说清"为什么现在是降级数据"与"多久后再试"；只报**相对剩余分钟**，不报绝对钟点。 */
      var up = h.upstream || null, bt = s.blockedUntil ? parseTs(s.blockedUntil) : null;
      var remainMin = (up && num(up.quoteCooldownMs)) ? Math.ceil(up.quoteCooldownMs / 60000) : 0;
      var snapMin = (bt && !isNaN(bt.getTime())) ? Math.ceil((bt.getTime() - Date.now()) / 60000) : 0;
      /* ★ 2026-10-09：**休市时不说"熔断"**。冷却期是"实时行情这条路刚失败过"的记号，而休市时段本来就没有实时
       *   行情可取（页面每 15 秒轮询 `/api/ulist`、盘前返回 0 条差异 ⇒ 自伤地打开冷却 —— 实测本地 07:47 两页
       *   横幅挂成 `error`「已熔断」，那既不是故障也不是用户能处理的事）⇒ 只在**交易时段内**才算问题，休市不提。 */
      var sess = h.session || null;
      var mktOpen = !!(sess && sess.open === true);
      if (mktOpen && remainMin > 0) push("warn", "东财限流：实时行情已熔断（约 " + remainMin + " 分钟后重试；冷却期内行情走腾讯，资金流由 FTShare（东财同口径）/新浪补，**只有新浪补的那几行是新浪口径**，逐行 mainFlowSrc 可核）");
      else if (mktOpen && s.blocked === true && snapMin > 0) push("warn", "东财限流：本轮快照已止损（未再连打上游，约 " + snapMin + " 分钟后重试）");    } else if (h.serverOk !== false) {
      push("warn", "未读到行情快照元数据（market_latest.json 缺失）");
    }

    /* ③ 最近一次"全失败"记录 */
    var e = h.lastError;
    if (e && e.ts) {
      var newer = !s || !s.ts || String(e.ts) > String(s.ts);
      if (newer) push("error", "最近一次快照抓取失败（" + String(e.ts).slice(0, 16).replace("T", " ") + "）：" + (e.error || "未知原因"));
      else push("warn", "历史上出现过抓取全失败（" + String(e.ts).slice(0, 16).replace("T", " ") + "），当前快照已恢复");
      if (e.diag && e.diag.lastErrors && e.diag.lastErrors.length) push("warn", "错误样例：" + e.diag.lastErrors[0]);
    }
    /* ④ 未归档的失败清单（本轮部分失败） */
    if (h.failList && num(h.failList.count) > 0) push("warn", "最近一轮有 " + h.failList.count + " 只未取到（snapshot_fail.txt）");

    /* ⑤ 日线缓存 / 股性 / 事件陈旧 */
    var b = h.bars || null;
    if (b && b.gen) {
      var bd = daysBetween(b.gen, now);
      if (bd != null && bd >= BARS_ERR_DAYS) push("error", "日线缓存已 " + bd + " 天未更新（趋势/信号列会失真）");
      else if (bd != null && bd >= BARS_WARN_DAYS) push("warn", "日线缓存 " + bd + " 天未更新（" + b.gen.slice(0, 10) + "）");
      else push("ok", "日线缓存 " + String(b.gen).slice(0, 10) + "（" + (b.codes || "?") + " 只）");
    } else {
      push("warn", "日线缓存缺失（daily_bars.js 未加载，将回退实时 /api/kline）");
    }
    if (h.character && h.character.gen) {
      var cd = daysBetween(h.character.gen, now);
      if (cd != null && cd >= 7) push("warn", "股性数据 " + cd + " 天未更新");
    }
    if (h.events && h.events.gen) {
      var ed = daysBetween(h.events.gen, now);
      if (ed != null && ed >= 7) push("warn", "事件数据 " + ed + " 天未更新");
    }
    /* 指数基准（picks 的 vsIndex/theme 直接读它）。它必须与日线同拍：落后一天 =
     * 拿昨日大盘比今日个股 → 对比失真。优先看「末根是否落后日线」，再看日历陈旧。 */
    var ix = h.index || null;
    if (ix && ix.gen) {
      var b2 = h.bars || null;
      var lag = (b2 && b2.last && ix.last) ? (ix.last < b2.last) : false;
      if (lag) push("warn", "指数基准落后日线（末根 " + ix.last + " < 日线 " + b2.last + "）——大盘对比失真");
      else {
        var ixd = daysBetween(ix.gen, now);
        if (ixd != null && ixd >= BENCH_ERR_DAYS) push("error", "指数基准已 " + ixd + " 天未更新（大盘对比会失真）");
        else if (ixd != null && ixd >= BENCH_WARN_DAYS) push("warn", "指数基准 " + ixd + " 天未更新（" + ix.gen.slice(0, 10) + "）");
        else push("ok", "指数基准 " + String(ix.gen).slice(0, 10) + (ix.last ? "（末根 " + ix.last + "）" : ""));
      }
    }
    /* 板块资金流（sectors_data.js 每日收盘后重生成） */
    var sec = h.sectors || null;
    if (sec && sec.gen) {
      /* ★ 本次没抓到板块列表（push2 限流）⇒ 页面上的排行是沿用旧份的："文件今天生成"≠"数字今天抓的" */
      if (sec.boardsStale === true) push("warn", "板块资金流本次未取到（东财接口限流/改版），排行沿用 " + (sec.boardsFrom ? String(sec.boardsFrom).slice(0, 10) : "上一份") + " 的数据");
      /* ★ 第二/第三源（腾讯 / ashareapi）落地的轮次必须点名（文案与判据在 `boards_src_note.js`）。 */
      var BSN = (typeof module !== "undefined" && module.exports) ? require("./boards_src_note.js") : window.dshBoardsSrcNote;
      if (BSN) BSN.notesFor(sec.boardsSrc, sec).forEach(t => push("warn", t));
      /* ★ 两融官方复核：一致=安静记 ok；不一致必须响亮（东财口径可能已变更）；null=无法判定，不打扰 */
      if (sec.marginVerify === false) push("error", "两融余额与上交所官方明细不一致（东财口径可能已变更，请看 sectors_data.js 的 margin.verify）");
      else if (sec.marginVerify === true) push("ok", "两融余额已用上交所官方明细逐只复核一致");
      var sd = daysBetween(sec.gen, now);
      if (sd != null && sd >= SECTORS_WARN_DAYS) push("warn", "板块资金流 " + sd + " 天未更新（" + sec.gen.slice(0, 10) + "）");
      else push("ok", "板块资金流 " + String(sec.gen).slice(0, 10));
    }
    /* 明日作战单（night_data.js）：数据日必须 = 最后交易日，落后 = 还在用上一交易日收盘出计划。
     * ★ N296：**只在当天 22:00 之后才判**（与生成本身同一口径：`night_core` 的 `mins < 22*60` 守卫 + `server.js` 的 22:00 定时）。
     *   收盘后~22:00 这段，最新那份计划**本来就**是上一交易日出、给**次日**用的 ⇒ 那是**假落后**（实测 2026-09-30 17:2x：night 数据日 09-28 / bars.last 09-30
     *   ⇒ 看板挂横幅，而环路据此发了个**结构上永远清不掉**的动作、被自己的 L1 判 failed）。缺钟/坏钟 ⇒ 退回本机钟（浏览器那两处调用**不传** now）。 */
    var ng = h.night || null;
    if (ng && ng.date) {
      var barsRef = h.bars || null, nD = now ? new Date(now) : new Date(), nightDue = isFinite(nD.getTime()) && (nD.getHours() * 60 + nD.getMinutes() >= 22 * 60);
      if (barsRef && barsRef.last && ng.date < barsRef.last) {
        if (nightDue) push("warn", "明日作战单落后（数据日 " + ng.date + " < 最后交易日 " + barsRef.last + "）");
        else push("ok", "明日作战单数据日 " + ng.date + "（当天 22:00 后由服务端生成，现在还没到点）");
      } else push("ok", "明日作战单数据日 " + ng.date);
    }

    /* ⑥ 历史存档覆盖（多日对比的前提）。★ 2026-10-06：**非交易日快照不算"覆盖不足"** —— 档案自己标着
     *   `nonTrade:true` + 理由（周末/节假日不产生完整截面），那是设计使然；原先一律计入 ⇒ 口径说错（实测 14 里 11 是这类）。 */
    if (h.history && h.history.length) {
      var trade = h.history.filter(function (x) { return x.nonTrade !== true; });
      var bad = trade.filter(function (x) { return x.partial || (num(x.pool) && num(x.count) != null && x.count < x.pool * 0.95); });
      var ntN = h.history.length - trade.length, ntTail = ntN ? "；另有 " + ntN + " 天非交易日快照，按设计不参与多日对比" : "";
      if (bad.length) push("warn", "历史存档 " + bad.length + "/" + trade.length + " 个**交易日**覆盖不足（多日对比会自动跳过这些日期）" + ntTail);
      else push("ok", "历史存档 " + trade.length + " 个交易日覆盖完整" + ntTail);
    }

    /* ⑦ 盘中口径标记（★ 2026-10-06）：交易时段里它该跟着快照走；停摆时页面顶着旧名单而**没人报**（`maxGap` 由 intraday_schedule 给）。 */
    if (h.intraday && h.intraday.staleMin != null && h.tradeTime !== false && h.intraday.staleMin > h.intraday.maxGap) push("warn", "盘中口径标记 " + h.intraday.staleMin + " 分钟没更新（阈值 " + h.intraday.maxGap + "min；四块名单停在上一次重算）");
    var level = "ok";
    items.forEach(function (x) { if (x.level === "error") level = "error"; else if (x.level === "warn" && level === "ok") level = "warn"; });
    var problems = items.filter(function (x) { return x.level !== "ok"; });
    var headline = level === "ok"
      ? "数据健康：正常"
      : (problems[0] ? problems[0].text : "数据健康：需留意") + (problems.length > 1 ? " 等 " + problems.length + " 项" : "");
    return { level: level, headline: headline, items: items, lines: items.map(function (x) { return x.text; }) };
  }

  /* 前端便捷读取：拿不到（离线/未登录/服务未起）不抛错，返回 serverOk:false 的空壳 */
  function fetchHealth(url, timeoutMs) {
    if (typeof fetch !== "function") return Promise.resolve({ serverOk: false, reason: "no-fetch" });
    var ctl = (typeof AbortController === "function") ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, timeoutMs || 8000) : null;
    return fetch(url || "/api/health", { cache: "no-store", signal: ctl ? ctl.signal : undefined })
      .then(function (r) { return r.ok ? r.json() : { serverOk: false, reason: "HTTP " + r.status }; })
      .then(function (j) { if (timer) clearTimeout(timer); j.serverOk = j.serverOk !== false; return j; })
      .catch(function (e) { if (timer) clearTimeout(timer); return { serverOk: false, reason: String(e && e.message || e) }; });
  }

  var api = { assess: assess, fetchHealth: fetchHealth, isTradeTime: isTradeTime, isWeekend: isWeekend, daysBetween: daysBetween, parseTs: parseTs, SNAP_FRESH_SEC: SNAP_FRESH_SEC };
  if (typeof window !== "undefined") window.SnapHealth = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
