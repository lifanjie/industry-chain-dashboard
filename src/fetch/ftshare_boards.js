/* =============================================================================
 * ftshare_boards.js — FTShare「东财同口径」板块资金流（东财 push2 板块列表的降级源）
 *
 * 数据源：`GET /api/v1/market/data/eastmoney-sector-flow?trade_date=YYYYMMDD&page=N&page_size=500`
 *   实测（2026-11-12）：1,058 行 / 3 页；496 行业 + 531 概念 + 31 地域；
 *   当前 `sectors_data.js` 里的 1,027 个板块代码 **一个不缺**；`main_net` 4 位小数
 *   （BK1036 = 23.5256 亿 vs 东财 23.53）、`main_pct` 与东财逐格相等 ⇒ **同口径代理**。
 *
 * ⚠ **它没有** `chg`（板块涨跌幅）/ `upN`/`dnN`（内部涨跌家数）/ `leader`（领涨股）——
 *   那三项只有东财 push2 的 clist 给。降级时这三列**留空**，由 `boards_src_note` 与
 *   `sectors_panel` 的横幅**双双披露**；绝不拿腾讯的口径去填（那是另一种分类体系）。
 *
 * 日期：`trade_date` 传错时上游会**静默忽略**回最新一天 ⇒ 逐条核对记录里的 `trade_date`；
 *   不传日期时按"今天 → 往前最多 3 个工作日"找**最近一个有数据的交易日**（05:00 预生成用得上）。
 * ==========================================================================*/
"use strict";

const FTS = require("./ftshare_source.js");

const PATH = "eastmoney-sector-flow";
const DEFAULT_LOOKBACK = 3;   /* 找"最近一个有数据的工作日"时最多回退几个工作日 */

const r2 = v => (v == null || isNaN(v)) ? null : Math.round(v * 100) / 100;
const num = v => { const n = parseFloat(v); return isNaN(n) ? null : n; };

/** 本地日 → `YYYYMMDD`。 */
function ymd8(d) {
  const t = d || new Date();
  return t.getFullYear() + String(t.getMonth() + 1).padStart(2, "0") + String(t.getDate()).padStart(2, "0");
}

/** 候选交易日（今天起、跳过周末、最多 n 个）。 */
function recentWorkdays(n, now) {
  const out = [], d = new Date((now || new Date()).getTime());
  let guard = 0;
  while (out.length < n && guard++ < 30) {
    if (d.getDay() !== 0 && d.getDay() !== 6) out.push(ymd8(d));
    d.setDate(d.getDate() - 1);
  }
  return out;
}

/** 记录里的 `trade_date` → `YYYYMMDD`；判不了返回 null。 */
function recDayOf(x) {
  const s = String((x && x.trade_date) || "").replace(/\D/g, "");
  return s.length >= 8 ? s.slice(0, 8) : null;
}

/** 记录 → 本项目板块行（**只给资金流**；chg/upN/dnN/leader 不写）。 */
function toBoardRow(x) {
  const flow = num(x && x.main_net);
  if (flow == null) return null;
  const b = { name: String(x.board_name || ""), code: String(x.board_code || ""), mainFlow: r2(flow), flowSrc: "ftshare" };
  const pct = num(x.main_pct);
  if (pct != null) b.mainPct = r2(pct);
  return b;
}

/**
 * 取某交易日（或最近一个有数据的交易日）的板块资金流。
 * @param {{day8?:string|number, get?:Function, env?:object, lookback?:number,
 *          gapMs?:number, deadlineMs?:number, now?:Date}} [opts]
 * @returns {Promise<{ok:boolean, day:string|null, industry:Array, concept:Array,
 *                    rows:number, pages:number|null, error:string|null}>}
 */
async function fetchBoardFlows(opts) {
  const o = opts || {};
  const empty = (error, extra) => Object.assign({ ok: false, day: null, industry: [], concept: [], rows: 0, pages: null, error: error }, extra || {});
  if (!FTS.apiKey(o.env) && typeof o.get !== "function") return empty("未配置 FTSHARE_API_KEY");

  const fixed = o.day8 == null ? null : String(o.day8).replace(/\D/g, "").slice(0, 8);
  const days = fixed ? [fixed] : recentWorkdays(o.lookback == null ? DEFAULT_LOOKBACK : o.lookback, o.now);
  let lastErr = null;
  for (let i = 0; i < days.length; i++) {
    const d8 = days[i];
    if (!/^\d{8}$/.test(d8)) { lastErr = "日期判不了：" + d8; continue; }
    const r = await FTS.pagedAll(PATH, { trade_date: d8 }, Object.assign({ keyOf: x => String((x && x.board_code) || "") }, o));
    if (!r.ok) { lastErr = r.error || "板块资金流取数失败"; if (fixed) break; continue; }
    const industry = [], concept = [];
    let badDate = 0, skipped = 0;
    r.records.forEach(x => {
      if (recDayOf(x) !== d8) { badDate++; return; }
      const b = toBoardRow(x);
      const t = String((x && x.board_type) || "");
      if (!b) { skipped++; return; }
      if (t === "industry") industry.push(b);
      else if (t === "concept") concept.push(b);
    });
    if (badDate) { lastErr = "trade_date 不一致 " + badDate + " 条（请求 " + d8 + "）"; if (fixed) break; continue; }
    if (!industry.length && !concept.length) { lastErr = "没有可解析的板块行（请求 " + d8 + "）"; if (fixed) break; continue; }
    return { ok: true, day: d8, industry: industry, concept: concept, rows: industry.length + concept.length, pages: r.pages, error: null };
  }
  return empty(lastErr || "取不到板块资金流");
}

module.exports = { PATH, DEFAULT_LOOKBACK, ymd8, recentWorkdays, recDayOf, toBoardRow, fetchBoardFlows };

/* ---------------------------------------------------------------------------
 * 只读自检：node src/fetch/ftshare_boards.js --check [--date=YYYYMMDD]
 * -------------------------------------------------------------------------*/
if (require.main === module) {
  /* ★ 2026-12-13：**CLI-only** 载入 .env（顶层不能载：本模块被服务/收盘链/测试 require，载了就泄漏 key） */
  try { require("../shared/env_file.js").load(require("path").join(__dirname, "../../.env")); } catch (e) {}
  const CF = require("../shared/cli_flags.js");
  const KNOWN = ["--check", "--date", "--help", "-h"];
  const g = CF.apply(process.argv.slice(2), KNOWN, "用法：node src/fetch/ftshare_boards.js --check [--date=YYYYMMDD]");
  if (g.exit !== null) process.exit(g.exit);
  const d8 = (CF.value(process.argv.slice(2), "--date", "") || "").replace(/\D/g, "").slice(0, 8);
  (async () => {
    console.log("[ftshare-boards] Key=" + FTS.maskKey(FTS.apiKey()));
    if (!FTS.apiKey()) process.exit(2);
    const t0 = Date.now();
    const r = await fetchBoardFlows(d8 ? { day8: d8 } : {});
    console.log("[ftshare-boards] " + (r.ok ? "✓ 数据日 " + r.day + " · 行业 " + r.industry.length + " / 概念 " + r.concept.length + " · " + r.pages + " 页" : "✗ " + r.error) + " · " + (Date.now() - t0) + "ms");
    if (r.ok) console.log("  样本：" + JSON.stringify(r.industry.slice(0, 2)));
    process.exit(r.ok ? 0 : 1);
  })();
}
