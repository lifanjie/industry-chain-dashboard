"use strict";
// 按 DSH 各消费方的原始结构输出，获取失败时交还调用方处理。
const feed = require("./academic_data.js");

async function optional(flag, fn, ...args) {
  if (process.env["ACADEMIC_" + flag + "_PRIMARY"] !== "1") return null;
  try { return await fn(...args); }
  catch (err) { console.warn("[academic] " + fn.name + " " + err.message); return null; }
}

async function eventRows(flag, method, from, to) {
  return optional(flag, feed[method], from, to);
}

async function appointments(codes, today) {
  let missingFrom = null;
  const rows = await optional("FIN", feed.disclosures, codes, today, undefined, (from, err) => {
    missingFrom = from;
    console.warn("[academic] 披露计划自 " + from + " 起使用兜底 " + err.message);
  });
  return {cbRows:rows || [], missingFrom};
}

async function surveyRows(from, to) {
  return optional("SURVEY", feed.institutionalSurveys, from, to);
}

async function news(parseJin10Time) {
  if (process.env.ACADEMIC_NEWS_PRIMARY !== "1") return null;
  for (const capability of ["flash", "news"]) {
    try {
      const j = await feed.request(capability, { limit: 50 });
      const items = [];
      for (const r of j.data.rows) {
        const t = parseJin10Time(r.time);
        if (!t || !(r.title || r.content)) continue;
        const source = "academic/" + (r.source || j.source);
        items.push({ ...t, id: String(r.id || r.url || t.ts + "|" + r.title), source, label: source,
          title: r.title || "", content: r.content || r.summary || "", link: r.url || "", url: r.url || "", important: false });
      }
      if (items.length) return { items, pages: 1, bySource: items[0].source + ":" + items.length };
    } catch (err) { console.warn("[academic] " + capability + " " + err.message); }
  }
  return null;
}

async function earnings(rd) {
  if (process.env.ACADEMIC_FIN_PRIMARY === "1") {
    try {
      const j = await feed.request("earningsReport", { report_date: rd, limit: 6000 });
      if (j.data.rows.some(r => r.report_date !== rd)) throw new Error("财报期不匹配");
      return j.data.rows.map(r => ({
        SECURITY_CODE: r.code.slice(-6), SECURITY_NAME_ABBR: r.name, REPORTDATE: r.report_date,
        TOTAL_OPERATE_INCOME: r.total_revenue, YSTZ: r.revenue_yoy, PARENT_NETPROFIT: r.net_profit,
        SJLTZ: r.net_profit_yoy, WEIGHTAVG_ROE: r.roe, XSMLL: r.gross_margin,
        BASIC_EPS: r.eps, NOTICE_DATE: r.announcement_date
      }));
    } catch (e) { console.warn("[academic] earningsReport " + e.message); }
  }
  return null;
}

async function usDaily(sinaCode, num) {
  if (process.env.ACADEMIC_USKLINE_PRIMARY === "1") {
    try {
      const symbol = sinaCode.toUpperCase();
      const j = await feed.request("usKline", {symbol, period:"daily", count:num || 9999});
      const rows = j.data.rows;
      if (j.data.symbol !== symbol || j.data.period !== "daily" || j.data.adjust !== "" ||
          !rows.every((r,i) => r.symbol === symbol && /^\d{4}-\d{2}-\d{2}$/.test(r.date) &&
            (!i || rows[i-1].date < r.date) && [r.open,r.high,r.low,r.close,r.volume].every(Number.isFinite)))
        throw new Error("美股日线字段或日期不完整");
      return {code:sinaCode, source:"academic-research", bars:rows.map(r=>({
        d:r.date, o:r.open, h:r.high, l:r.low, c:r.close, v:r.volume
      }))};
    } catch (err) { console.warn("[academic] " + sinaCode + " " + err.message); }
  }
  return null;
}

async function sector(sp, r2) {
  if (process.env.ACADEMIC_BOARD_PRIMARY === "1") {
    try {
      const j = await feed.request("sector", {
        board_type: sp.type, limit: sp.type === "industry" ? 200 : 2000
      });
      if (j.data.board_type === sp.type) {
        const items = j.data.rows.filter(r => r.name && r.main_flow != null).map(r => ({
          name: r.name, code: r.code || "", chg: r2(r.change_pct), mainFlow: r2(r.main_flow / 1e8),
          mainPct: r2(r.main_flow_pct), upN: r.up_count, dnN: r.down_count, leader: r.leader
        }));
        if (items.length) return items;
      }
    } catch (e) { console.warn("[academic] " + sp.type + " " + e.message); }
  }
  return null;
}

async function futureRows(it, o, DAYS) {
  let rows = null;
  if (!o.fetchText && (o.academic || process.env.ACADEMIC_BARS_PRIMARY === "1")) {
    try {
      const j = await (o.academic || feed.request)("futuresKline", { code: it.c, count: o.days || DAYS });
      if (j.data.rows.length && j.data.rows.every((r, i, all) => r.code === it.c &&
          /^\d{4}-\d{2}-\d{2}$/.test(r.date) && (!i || all[i-1].date < r.date) &&
          Number.isFinite(r.close) && Number.isFinite(r.volume) && r.volume >= 0)) {
        rows = j.data.rows.map(r => ({ d: r.date, c: r.close, v: r.volume }));
      }
    } catch (err) { console.warn("[academic] " + it.c + " " + err.message); }
  }
  return rows;
}

function lhbAdapter({dash, emYmd, parsePool, parseLhb, parseOrg}) {
  async function academicRows(capability, day) {
    if (process.env.ACADEMIC_LHB_PRIMARY !== "1") return null;
    try {
      const j = await feed.request(capability, { date: dash(day), limit: 500 });
      if (j.data.rows.some(r => r.date !== dash(day))) throw new Error("日期不匹配");
      return j.data.rows;
    } catch (e) { console.warn("[academic] " + capability + " " + e.message); return null; }
  }

  function fromAcademicPool(rows, kind, day) {
    const pool = rows.map(r => {
      const stat = /^(\d+)\/(\d+)$/.exec(r.limit_stat || "");
      return { c: r.code.slice(-6), n: r.name, zdp: r.change_pct, p: r.price == null ? null : Math.round(r.price * 1000),
        lbc: r.streak, fund: r.seal_amount, amount: r.amount, hs: r.turnover_rate, ltsz: r.float_market_cap,
        fbt: r.first_seal_time, lbt: r.last_seal_time, zbc: r.broken_count, hybk: r.industry,
        ztp: r.limit_price == null ? null : Math.round(r.limit_price * 1000), zf: r.amplitude,
        zttj: stat ? { days: Number(stat[1]), ct: Number(stat[2]) } : null };
    });
    return { ...parsePool({ data: { qdate: emYmd(day), pool, tc: pool.length } }, kind), source: "academic-research" };
  }

  function fromAcademicLhb(rows) {
    return parseLhb({ result: { data: rows.map(r => ({
      SECURITY_CODE: r.code.slice(-6), SECURITY_NAME_ABBR: r.name, CHANGE_RATE: r.pct_change,
      CLOSE_PRICE: r.close, TURNOVERRATE: r.turnover_rate, FREE_MARKET_CAP: r.float_market_cap,
      ACCUM_AMOUNT: r.market_amount, BILLBOARD_NET_AMT: r.net_buy, BILLBOARD_BUY_AMT: r.lhb_buy,
      BILLBOARD_SELL_AMT: r.lhb_sell, BILLBOARD_DEAL_AMT: r.lhb_amount, EXPLANATION: r.reason
    })) } });
  }

  function fromAcademicOrg(rows) {
    return parseOrg({ result: { data: rows.map(r => ({
      SECURITY_CODE: r.code.slice(-6), NET_BUY_AMT: r.institution_net_buy, BUY_TIMES: r.buyer_institution_count,
      SELL_TIMES: r.seller_institution_count, EXPLANATION: r.reason
    })) } });
  }
  return {academicRows, fromAcademicPool, fromAcademicLhb, fromAcademicOrg};
}

module.exports = { eventRows, appointments, surveyRows, news, earnings, usDaily, sector, futureRows, lhbAdapter };

module.exports.stockBars = async function (code, fetchTX, fetchSina, sleep) {
  const rows = await feed.bars(code, 21, false);
  if (rows) return { src: "academic", rows };
  for (let t = 0; t < 2; t++) {
    try { const a = await fetchTX(code); if (a) return a; } catch (e) { /* 降级 */ }
    await sleep(250);
  }
  try { const b = await fetchSina(code); if (b) return b; } catch (e) { /* 放弃 */ }
  return null;
};

module.exports.keepIndices = function (existing, result, sources) {
  let kept = 0;
  try {
    const prev = existing();
    Object.keys(prev.INDEX_BARS || {}).forEach(c => {
      if (!result[c] || (sources[c] === "academic" && prev.INDEX_BARS[c].ld > result[c].ld)) {
        result[c] = prev.INDEX_BARS[c]; sources[c] = "retained"; kept++;
      }
    });
  } catch (e) { /* 首次生成 */ }
  return kept;
};

module.exports.keepFutures = function (result, fail, sources, o, DRY, existing) {
  let kept = 0;
  if ((fail.length || (sources.has("academic") && !o.dry && !DRY)) && !o.noMerge) {
    const prev = o.prev || existing();
    Object.keys(prev).forEach(c => {
      if ((!result[c] && fail.length) || (result[c] && prev[c]?.d?.at(-1) > result[c].d.at(-1))) {
        result[c] = prev[c]; kept++; sources.add("retained");
      }
    });
  }
  return kept;
};

module.exports.prevTradeDayOf = function (latest, TD) {
  const cal = TD.prevOf(latest);
  if (cal) return cal;
  const t = Date.parse(latest + "T00:00:00Z") - 86400000;
  const d = new Date(t);
  if (d.getUTCDay() === 0) return new Date(t - 2 * 86400000).toISOString().slice(0, 10);
  if (d.getUTCDay() === 6) return new Date(t - 86400000).toISOString().slice(0, 10);
  return d.toISOString().slice(0, 10);
};

/* 龙虎榜同样会**偶发空响应**（实测 2026-11-06 17:27 当天榜返回 0 行，30 秒后再查 63 行）。
 *   旧版一次空就退回上一交易日并打「滞后」标记 —— 读者会以为今天没发布。先重试一次再回退。 */
module.exports.fetchLhbSafe = async function (day, fetchLhb) {
  let last = { day: day, rows: [] };
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetchLhb(day);
      if (r.rows.length) return r;
      last = r;
    } catch (e) { last = { day: day, rows: [], error: e.message }; }
    if (i === 0) await new Promise(res => setTimeout(res, 250));
  }
  return last;
};
