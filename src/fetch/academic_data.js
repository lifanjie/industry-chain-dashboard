/* 收盘链只读适配器。按交易日复用已验证的原始行，禁止用 stale 覆盖当日底座。 */
"use strict";
const fs = require("fs");
const path = require("path");
const { symbolOf } = require("../shared/market_of.js");
const long = require("./academic_long_bars_fetch.js");

async function request(capability, params, env = process.env) {
  const base = String(env.ACADEMIC_API_BASE || "http://127.0.0.1:8787").replace(/\/+$/, "");
  const root = new URL(base);
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(root.hostname);
  if (!loopback && (root.protocol !== "https:" || root.username || root.password || root.search || root.hash))
    throw new Error("数据服务必须为本机地址或 HTTPS 根地址");
  // 生产走子路径（/academic-api），不能用绝对路径 new URL 把基础路径丢掉。
  const url = new URL(base + "/api/v1/realtime/" + encodeURIComponent(capability));
  url.search = new URLSearchParams(params);
  const key = env.ACADEMIC_API_KEY || fs.readFileSync(env.ACADEMIC_API_KEY_FILE, "utf8").trim();
  const res = await fetch(url, { headers: { "X-API-Key": key }, redirect: "error", signal: AbortSignal.timeout(120000) });
  if (!res.ok) { await res.body.cancel(); throw new Error("academic HTTP " + res.status); }
  const j = await res.json();
  if (!j.ok || j.capability !== capability || j.meta?.authorization !== "open-licensed" ||
      j.meta.stale || !Array.isArray(j.data?.rows) || !j.data.rows.length) throw new Error("academic 返回过期、无来源或空数据");
  return j;
}

function validBars(rows) {
  return Array.isArray(rows) && rows.length > 0 && rows.every((r, i) =>
    /^\d{4}-\d{2}-\d{2}$/.test(r.date) && (!i || rows[i - 1].date < r.date) &&
    [r.open, r.high, r.low, r.close, r.volume].every(Number.isFinite) &&
    r.close > 0 && r.high >= r.low && r.volume >= 0);
}

async function daily(code, opts = {}) {
  if (!/^(?:sh|sz|bj)?\d{6}$/.test(code)) throw new Error("代码非法");
  const index = code.length !== 6;
  const now = opts.now || new Date();
  const day = long.dayTag(now);
  const file = path.join(long.pathsOf("", day, opts.root).rowsDir, code + ".json");
  const closed = now.getHours() * 60 + now.getMinutes() >= long.CLOSE_MIN;
  if (!index && closed) {
    try {
      const cached = JSON.parse(fs.readFileSync(file, "utf8"));
      if (cached.code === code && validBars(cached.rows) && cached.rows.at(-1).date.replace(/-/g, "") === day) return cached.rows;
    } catch { /* 缓存缺失或损坏 */ }
  }
  const symbol = index ? code : symbolOf(code);
  const params = { code: symbol, period: "day", count: index ? 1000 : 640 };
  if (!index && closed) params.prefer = "akshare_sina";
  const j = await (opts.request || request)("kline", params);
  const rows = j.data.rows;
  if (j.data.code !== symbol || j.data.adj !== "qfq" || j.data.period !== "day" ||
      j.data.units?.volume !== "手(100股)" || !validBars(rows)) throw new Error("行情代码或日线契约不一致");
  if (!index && closed && rows.at(-1).date.replace(/-/g, "") === day) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = file + "." + process.pid + ".tmp";
    fs.writeFileSync(temp, JSON.stringify({ code, rows, fetchedAt: j.meta.fetched_at, source: j.source }));
    fs.renameSync(temp, file);
  }
  return rows;
}

async function bars(code, minimum, needTurnover) {
  if (process.env.ACADEMIC_BARS_PRIMARY !== "1") return null;
  try {
    const rows = await daily(code);
    if (rows.length < minimum || (needTurnover && !rows.some(r => Number.isFinite(r.turnover)))) return null;
    return rows.map(r => ({ d: r.date, o: r.open, c: r.close, h: r.high, l: r.low, v: r.volume, tr: r.turnover }));
  } catch (err) {
    console.warn("[academic] " + code + " " + err.message);
    return null;
  }
}
// 历史快照按当日真实成交价回填。禁止复用前复权底座。
async function historyQuotes(code, count, date, get = request) {
  const symbol = symbolOf(code);
  const {data, source} = await get("quote", {code:symbol, limit:count});
  const rows = [...data.rows].reverse();
  if (data.code !== symbol || data.adj !== "none" || data.units?.volume !== "手(100股)" ||
      data.units.price !== "元" || data.units.amount !== "元" || !validBars(rows) ||
      !rows.every(r => Number.isFinite(r.amount) && r.amount >= 0) ||
      (date && !rows.some(r => r.date === date))) throw new Error("不复权行情日期或字段不完整");
  return rows.map(r => ({d:r.date,o:r.open,c:r.close,h:r.high,l:r.low,v:r.volume,amt:r.amount,src:"academic/" + source}));
}

async function historyFlow(code, date, get = request) {
  const symbol = symbolOf(code);
  const {data, source} = await get("fundFlow", {code:symbol, limit:110});
  if (data.code !== symbol || data.units?.main_net !== "元" || data.units.super_large_net !== "元" ||
      data.units.main_net_ratio !== "%") throw new Error("资金流代码或单位不符");
  const out = {__src:"academic/" + source};
  for (const r of data.rows) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || out[r.date] ||
        ![r.main_net,r.super_large_net,r.main_net_ratio].every(Number.isFinite))
      throw new Error("资金流字段缺失或日期重复");
    out[r.date] = {main:r.main_net, xl:r.super_large_net, mainPct:r.main_net_ratio};
  }
  if (date && !out[date]) throw new Error("资金流缺少目标日期");
  return out;
}

async function eventLhb(from, to, get = request) {
  const result = await get("lhb", { start_date: from, end_date: to, limit: 6000 });
  const data = result.data;
  if (data.truncated !== false || data.date_range?.start !== from.replace(/-/g, "") ||
      data.date_range?.end !== to.replace(/-/g, "") || data.units?.lhb_amount !== "元" ||
      !data.rows.every(r => r.date >= from && r.date <= to && Number.isFinite(r.lhb_amount) &&
        Number.isFinite(r.pct_change) && r.reason)) throw new Error("龙虎榜区间或金额字段不完整");
  return data.rows.map(r => ({ SECURITY_CODE: r.code.slice(-6), TRADE_DATE: r.date, EXPLAIN: r.reason,
    CHANGE_RATE: r.pct_change, BILLBOARD_DEAL_AMT: r.lhb_amount }));
}

async function releases(from, to, get = request) {
  const {data} = await get("restrictedRelease", {scope:"market", start_date:from, end_date:to});
  if (data.truncated !== false || data.date_range?.start !== from || data.date_range?.end !== to ||
      data.units?.actual_release_shares !== "股" || data.units.actual_release_market_value !== "元" ||
      data.units.float_market_cap_ratio !== "%" || !data.rows.every(r =>
        /^(sh|sz|bj)\d{6}$/.test(r.code) && r.date >= from && r.date <= to && r.share_type &&
        Number.isFinite(r.actual_release_shares) && Number.isFinite(r.actual_release_market_value) &&
        Number.isFinite(r.float_market_cap_ratio))) throw new Error("限售解禁区间、单位或字段不完整");
  // events_fetch 沿用万股、万元和小数比率，按日期升序保留每一批次。
  return data.rows.map(r => ({
    SECURITY_CODE:r.code.slice(-6), FREE_DATE:r.date, FREE_SHARES_TYPE:r.share_type,
    CURRENT_FREE_SHARES:r.actual_release_shares / 10000,
    LIFT_MARKET_CAP:r.actual_release_market_value / 10000, FREE_RATIO:r.float_market_cap_ratio / 100
  })).sort((a,b) => a.FREE_DATE.localeCompare(b.FREE_DATE));
}

async function blockTrades(from, to, get = request) {
  const day = 86400000, first = Date.parse(from), last = Date.parse(to);
  if (!(first <= last && last - first <= 60 * day)) throw new Error("大宗交易区间无效");
  const iso = t => new Date(t).toISOString().slice(0, 10);
  const out = [];
  for (let t = first; t <= last; t += 7 * day) {
    const start = iso(t), end = iso(Math.min(last, t + 6 * day));
    const {data} = await get("blockTrade", {scope:"market", start_date:start, end_date:end});
    if (data.truncated !== false || data.date_range?.start !== start || data.date_range?.end !== end ||
        data.units?.premium_discount !== "%" || data.units.amount !== "元" || data.units.trade_price !== "元" ||
        !data.rows.every(r => /^(sh|sz|bj)\d{6}$/.test(r.code) && r.date >= start && r.date <= end &&
          Number.isFinite(r.trade_price) && Number.isFinite(r.premium_discount) && Number.isFinite(r.amount)))
      throw new Error("大宗交易区间、单位或字段不完整");
    for (const r of data.rows) out.push({SECURITY_CODE:r.code.slice(-6), TRADE_DATE:r.date,
      DEAL_PRICE:r.trade_price, PREMIUM_RATIO:r.premium_discount / 100, DEAL_AMT:r.amount});
  }
  return out.sort((a,b) => b.TRADE_DATE.localeCompare(a.TRADE_DATE));
}

async function disclosures(codes, today, get = request, onMissing) {
  const pool = new Set(codes);
  const markets = ["沪深A股"];
  if (codes.some(c => /^(4|8|92)/.test(c))) markets.push("京市A股");
  const out = [];
  // 与 events_fetch 的历史范围一致，查询到当前季度末，包含下一期已预约但尚未披露的记录。
  for (let q = 2025 * 4 + 3; q <= today.getFullYear() * 4 + Math.floor(today.getMonth() / 3); q++) {
    const report_date = Math.floor(q / 4) + ["-03-31", "-06-30", "-09-30", "-12-31"][q % 4];
    const period = [];
    try {
      for (const market of markets) {
        const { data } = await get("disclosureSchedule", { market, report_date, limit: 6000 });
        if (data.truncated !== false || !data.rows.every(r => r.report_date === report_date && r.market === market))
          throw new Error("披露计划缺页或报告期不匹配");
        for (const r of data.rows) {
          const code = r.code.slice(-6);
          if (pool.has(code)) period.push({ SECURITY_CODE: code, REPORT_DATE: report_date,
            FIRST_APPOINT_DATE: r.first_appointment, ACTUAL_PUBLISH_DATE: r.actual_disclosure });
        }
      }
      out.push(...period);
    } catch (err) {
      // 当前报告期任一市场失败时放弃该期，保留之前已完整验证的报告期。
      if (!onMissing || !out.length) throw err;
      onMissing(report_date, err);
      return out;
    }
  }
  if (!out.length) throw new Error("股票池无披露计划");
  return out;
}
// 单次补链共用一个查询。逐日验证，截断或缺少休市日时不外推。
async function nextOpenInYear(year, get = request) {
  const { data } = await get("tradeCalendar", {year, trading_only:false, limit:366});
  const dates = new Map();
  let cursor = Date.UTC(year, 0, 1);
  for (const row of data.rows) {
    if (row.date !== new Date(cursor).toISOString().slice(0, 10) || typeof row.is_open !== "boolean")
      throw new Error("交易日历缺日或状态无效");
    dates.set(row.date, row.is_open);
    cursor += 86400000;
  }
  if (cursor !== Date.UTC(year + 1, 0, 1)) throw new Error("交易日历未覆盖全年");
  return date => {
    let ms = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    for (let n=0; n<40; n++) {
      ms += 86400000;
      const day = new Date(ms).toISOString().slice(0, 10);
      if (!dates.has(day)) return null;
      if (dates.get(day)) return day;
    }
    return null;
  };
}
// 机构调研对象：按公告日窗口保留事件，输出 events_fetch 原有行形状，机构名单来自 academic 聚合。
async function institutionalSurveys(from, to, get = request) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to)
    throw new Error("机构调研窗口无效");
  const { data } = await get("institutionalResearchObjects", {
    date: from.replace(/-/g, ""), limit: 5000
  });
  if (!Array.isArray(data.rows) || !data.rows.length) throw new Error("机构调研对象为空");
  const rows = [];
  for (const r of data.rows) {
    if (!r || !/^(sh|sz|bj)\d{6}$/.test(r.code || "") ||
        !/^\d{4}-\d{2}-\d{2}$/.test(r.research_date || "") ||
        !/^\d{4}-\d{2}-\d{2}$/.test(r.announcement_date || "") ||
        !Number.isInteger(r.institution_count) || r.institution_count < 0 ||
        (r.reception_object !== null && typeof r.reception_object !== "string") ||
        (r.reception_place !== null && typeof r.reception_place !== "string"))
      throw new Error("机构调研对象字段或日期不完整");
    if (r.announcement_date < from || r.announcement_date > to) continue;
    rows.push({
      SECURITY_CODE: r.code.slice(-6), NOTICE_DATE: r.announcement_date,
      RECEIVE_START_DATE: r.research_date, RECEIVE_OBJECT: r.reception_object || "",
      RECEIVE_PLACE: r.reception_place || ""
    });
  }
  if (!rows.length) throw new Error("机构调研窗口内无对象");
  return rows;
}
module.exports = { request, daily, bars, validBars, historyQuotes, historyFlow, eventLhb, releases, blockTrades, disclosures, institutionalSurveys, nextOpenInYear };

module.exports.pendingCheck = function (PLAN, TD, now, root, out) {
  let nextYear;
  async function pendingFor(list, dates) {
    const local = PLAN.pendingDecide({list}, now, {root, dates});
    if (!local.pending || local.until || process.env.ACADEMIC_BARS_PRIMARY !== "1" || now.getMonth() < 10) return local;
    if (!nextYear) nextYear = nextOpenInYear(now.getFullYear()+1)
      .catch(err => { out.warnings.push("跨年日历不可用，保留未知日期：" + err.message); return null; });
    const fromService = await nextYear;
    if (!fromService) return local;
    return PLAN.pendingDecide({list}, now, {root, dates, nextOpen: d => TD.nextOpen(d, root) || fromService(d)});
  }
  return pendingFor;
};

module.exports.backfill = async function (code, needFlow, date, NEED_ROWS, fetchTencentRows, fetchFlowRows, sleep) {
  let rows = null, flow = null;
  if (process.env.ACADEMIC_BARS_PRIMARY === "1") {
    try { rows = await historyQuotes(code, NEED_ROWS, date); } catch { /* 用原始价格源兜底 */ }
  }
  for (let t = 0; t < 3 && !rows; t++) {
    try { rows = await fetchTencentRows(code); } catch (e) { await sleep(400 + t * 500); }
  }
  if (!rows) return null;
  if (needFlow && process.env.ACADEMIC_FLOW_PRIMARY === "1") {
    try { flow = await historyFlow(code, date); } catch { /* 缺日或缺字段时兜底 */ }
  }
  for (let t = 0; needFlow && t < 2 && !flow; t++) {
    try { flow = await fetchFlowRows(code); } catch (e) { await sleep(600); }
  }
  return { rows, flow };
};

module.exports.probeBars = async function (code, barsKeys, BARSF, PLAN) {
  if (!barsKeys) return { usable: null };
  if (barsKeys.has(code)) return { usable: true };
  try {
    const got = await BARSF.fetchOne(code);
    return { usable: !!(got && got.rows && got.rows.length >= PLAN.MIN_BARS) };
  } catch (e) { return { usable: null }; }
};
