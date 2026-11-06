/* =============================================================================
 * zt_reason.js — 涨停池（含原因/封单/首封/连板统计）的唯一取数实现（2026-11-06 新增，2026-11-06 扩展）
 *
 * 为什么是**同花顺**而不是东财：
 *   · 东财涨停池（`push2ex getTopicZTPool`）只有连板/封单/首封/炸板/行业，**没有原因**；
 *   · 且东财历史池只保留约 **17 天**（实测 2026-10-15 起返回 0，10-20 才有）⇒ 做 246 天回测必须另找长历史源；
 *   · 同花顺 `data.10jqka.com.cn` 的涨停池可回到 **2025-11-03**，且 `order_amount`（封单额）与
 *     `first_limit_up_time`（首封）与东财在 2026-11-05 逐只对拍 **0 处不一致**（2026-11-06 实测）。
 *
 * 接口约束（实测）：
 *   · `date` 只认 **8 位** `YYYYMMDD`（带横线回「date参数不合法」）；
 *   · `limit` 上限 **200**（300 回「limitmust be less than or equal to 200」）⇒ 超过 200 家要翻页；
 *   · `filter=HS,GEM2STAR` 覆盖沪深主板 + 创业板 + 科创板；**不含北交所** ⇒ 北交所票为 null（不猜）；
 *   · 字段：`199112`=代码、`10`=名称、`9001`=涨停原因、`9002`=开板次数、`9003`=封板成功率、
 *     `330323`=首封时间、`330324`=最后封板时间、`330325`=涨停类型、`330329`=换手率、
 *     `133970/133971`=封单量、`1968584`=N天M板、`3475914`=其他。
 *
 * ⚠ **`high_days` 是「N天M板」，不是当前连板数**：实测 11-05 引力传媒东财 `lbc=2`、同花顺「4天3板」。
 *   当前连板必须由「连续交易日都在池里」推导（见 `lhb_history.js`），本模块只原样给出 `days/boards`。
 *
 * 失败口径：`ok:false` + 空 map（调用方保留 null，不编原因/不编封单）；单次重试后再失败才放弃。
 * ==========================================================================*/
"use strict";
const https = require("https");

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";
/* 全字段：原因 + 开板 + 封板率 + 首/末封 + 类型 + 换手 + 封单量 + N天M板 */
const FIELDS = "199112,10,9001,9002,9003,9004,330323,330324,330325,330329,133970,133971,1968584,3475914";
const MAX_PAGES = 3;

function getJson(url, timeout) {
  return new Promise((res, rej) => {
    const r = https.get(url, { headers: { "User-Agent": UA, Referer: "https://data.10jqka.com.cn/" }, timeout: timeout || 15000 }, x => {
      let d = ""; x.setEncoding("utf8");
      x.on("data", c => d += c);
      x.on("end", () => {
        if (x.statusCode !== 200) return rej(new Error("HTTP " + x.statusCode));
        try { res(JSON.parse(d)); } catch (e) { rej(new Error("JSON 解析失败（" + d.length + " 字节）")); }
      });
    });
    r.on("error", rej);
    r.on("timeout", () => { r.destroy(); rej(new Error("timeout")); });
  });
}

const ymd = day => String(day).replace(/\D/g, "").slice(0, 8);
const str = v => String(v == null ? "" : v).trim();
const num = v => { if (v == null || v === "") return null; const n = Number(v); return isFinite(n) ? n : null; };
/* epoch 秒 → 上海 HH:MM（加 8h 后按 UTC 读，避免依赖进程时区） */
function epochHm(sec) {
  const n = num(sec);
  if (n == null || n <= 0) return null;
  const t = new Date(n * 1000 + 8 * 3600 * 1000);
  if (!isFinite(t.getTime())) return null;
  return String(t.getUTCHours()).padStart(2, "0") + ":" + String(t.getUTCMinutes()).padStart(2, "0");
}
function parseHighDays(s) {
  const m = /(\d+)天(\d+)板/.exec(str(s));
  return m ? { days: +m[1], boards: +m[2] } : { days: null, boards: null };
}

/** 纯函数：把一页响应归一成 {total, rows}；status_code!==0 视为失败（不拿空数组冒充"没有原因"）。 */
function parsePage(j) {
  if (!j || j.status_code !== 0) return { ok: false, total: 0, rows: [], error: (j && j.status_msg) || "status_code!=0" };
  const info = (j.data && j.data.info) || [];
  const rows = info.map(x => {
    const hd = parseHighDays(x.high_days);
    return {
      code: str(x.code), name: str(x.name),
      reason: str(x.reason_type) || null, type: str(x.limit_up_type) || null,
      firstSeal: epochHm(x.first_limit_up_time), lastSeal: epochHm(x.last_limit_up_time),
      openNum: num(x.open_num), successRate: num(x.limit_up_suc_rate),
      orderAmount: num(x.order_amount), orderVolume: num(x.order_volume),
      floatCap: num(x.currency_value), turnover: num(x.turnover_rate),
      latest: num(x.latest), changeRate: num(x.change_rate),
      highDays: str(x.high_days) || null, days: hd.days, boards: hd.boards,
      isNew: !!num(x.is_new), againLimit: !!num(x.is_again_limit),
      marketType: str(x.market_type) || null, changeTag: str(x.change_tag) || null
    };
  }).filter(x => x.code);
  return { ok: true, total: (j.data && j.data.page && Number(j.data.page.total)) || rows.length, rows: rows };
}

async function onePage(day, pageIndex) {
  const u = "https://data.10jqka.com.cn/dataapi/limit_up/limit_up_pool?page=" + pageIndex + "&limit=200&field=" + FIELDS +
    "&filter=HS,GEM2STAR&order_field=330324&order_type=0&date=" + ymd(day);
  return parsePage(await getJson(u));
}

/** 取一天：最多 3 页；网络/格式失败重试一次。返回 {day, ok, count, withReason, map, rows, error}。 */
async function fetchReasons(day) {
  const d = ymd(day);
  const map = {}, rows = [];
  let total = 0, lastErr = null;
  for (let p = 1; p <= MAX_PAGES; p++) {
    let r = await onePage(d, p).catch(e => ({ ok: false, error: e.message }));
    if (!r.ok) {
      await new Promise(res => setTimeout(res, 300));
      r = await onePage(d, p).catch(e => ({ ok: false, error: e.message }));
    }
    if (!r.ok) { lastErr = r.error; break; }
    total = r.total;
    r.rows.forEach(x => { if (!map[x.code]) { map[x.code] = x; rows.push(x); } });
    if (rows.length >= total || !r.rows.length) break;
  }
  const withReason = rows.filter(x => x.reason).length;
  if (lastErr && !rows.length) return { day: d, ok: false, count: 0, withReason: 0, map: {}, rows: [], error: lastErr };
  return { day: d, ok: true, count: rows.length, withReason: withReason, map: map, rows: rows, error: lastErr };
}

/** 把原因/封单等并进涨停池行（原地）。只补字段，不动家数；命中条数如实返回。 */
function applyReasons(rows, res) {
  const m = (res && res.map) || {};
  let hit = 0;
  (rows || []).forEach(r => {
    const x = m[r.code];
    if (x && x.reason) { r.reason = x.reason; if (x.type) r.limitUpType = x.type; hit++; }
    else { r.reason = null; r.limitUpType = null; }
    /* 给分析层用的同花顺口径（不改东财原字段；q 前缀 = quote/ths） */
    if (x) {
      r.qFirstSeal = x.firstSeal || null; r.qLastSeal = x.lastSeal || null;
      r.qOpenNum = x.openNum; r.qSealAmount = x.orderAmount; r.qFloatCap = x.floatCap;
      r.qTurnover = x.turnover; r.qType = x.type || null; r.qHighDays = x.highDays || null;
      r.qDays = x.days; r.qBoards = x.boards; r.qSuccessRate = x.successRate;
    }
  });
  return { hit: hit, total: (rows || []).length };
}

module.exports = { fetchReasons: fetchReasons, applyReasons: applyReasons,
  _pure: { parsePage: parsePage, ymd: ymd, applyReasons: applyReasons, epochHm: epochHm, parseHighDays: parseHighDays } };
