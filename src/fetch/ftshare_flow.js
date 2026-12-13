/* =============================================================================
 * ftshare_flow.js — FTShare「东财同口径」全市场资金流（补快照/存档的 mainFlow 缺口）
 * 数据源：`GET /api/v1/market/data/eastmoney-stock-flow?trade_date=YYYYMMDD&page=N&page_size=500`
 *   实测（2026-11-12）：5,295 行 / 11 页 / 10.4s；字段 `main_net` / `main_pct` / `super_large_net`
 *   与东财 push2 的 **`f62` / `f184` / `f66` 逐字段相等（60/60 全等）** ⇒ 这是**同口径代理**，
 *   不是"另一种资金流"（对比 `stock-capital-flows`：那是另一个口径，四只样本里三只差 2~9 倍）。
 * 为什么值得单开一个模块：
 *   东财 push2 被限流时，快照的 `mainFlow` 整列只能靠"同日更早那份"继承；跨日就全空，
 *   而 `Signals.flowStreak` 遇 null **就停**（实测 2026-09-23 917/917 空 ⇒ 两类资金流全 0）。
 *   本模块用**一次整市场拉取**把空行补齐，且因为口径相同，**不会**引入"新浪 vs 东财"那种不可比。
 *
 * 三条纪律：
 *   ① **只补空行**（`mainFlow == null`）：0 是停牌的有效值，绝不拿它当缺口；
 *   ② **逐条核对 `trade_date`**：上游参数写错时会**静默忽略**、回最新一天（比报错更危险）⇒
 *      任何一条记录的日期与请求日不一致就**整批拒用**；
 *   ③ 失败一律 `{ok:false}`，不抛；缺的保持 null（宁可空着，不写假数）。
 * ==========================================================================*/
"use strict";

const FTS = require("./ftshare_source.js");
const FIN = require("./ftshare_final.js");   /* ★ 2026-12-10：同日继承 → 当日终稿（`final:true` 才动，见该文件抬头） */

/** 路径（唯一字面量；测试有静态守卫） */
const PATH = "eastmoney-stock-flow";

/** `2026-11-12` / `20261112` / Date → `YYYYMMDD`；判不了返回 null。 */
function day8Of(v) {
  if (v == null) return null;
  if (v instanceof Date) return v.getFullYear() + String(v.getMonth() + 1).padStart(2, "0") + String(v.getDate()).padStart(2, "0");
  const s = String(v).replace(/\D/g, "");
  return s.length >= 8 ? s.slice(0, 8) : null;
}

/** 记录里的 `trade_date`（可能是 `YYYY-MM-DD` 或 `YYYYMMDD`）→ `YYYYMMDD`；判不了返回 null。 */
function recDayOf(x) {
  const s = String((x && x.trade_date) || "").replace(/\D/g, "");
  return s.length >= 8 ? s.slice(0, 8) : null;
}

/**
 * 取某交易日的整市场资金流。
 * @param {string|Date} day  交易日（`2026-11-12` / `20261112`）
 * @param {{get?:Function, env?:object, gapMs?:number, deadlineMs?:number, pageSize?:number}} [opts]
 *        `get` 供离线测试注入；`env` 供测试塞 Key
 * @returns {Promise<{ok:boolean, map:object, rows:number, pages:number|null, total:number|null,
 *                    complete:boolean, badDate:number, empty:boolean, error:string|null}>}
 *          `empty:true` = 上游正常但当日一行都没有（收盘瞬间未聚合好，≠ 故障）；`map[code6] = {main, mainPct, xl}`
 */
async function flowMap(day, opts) {
  const o = opts || {};
  const d8 = day8Of(day);
  const empty = (error, extra) => Object.assign({ ok: false, map: {}, rows: 0, pages: null, total: null, complete: false, badDate: 0, empty: false, error: error }, extra || {});
  if (!d8) return empty("日期判不了：" + String(day));
  if (!FTS.apiKey(o.env) && typeof o.get !== "function") return empty("未配置 FTSHARE_API_KEY");

  const r = await FTS.pagedAll(PATH, { trade_date: d8 }, Object.assign({ keyOf: x => String((x && x.code) || "") }, o));
  /* ★ 2026-12-10：把"上游正常但当日没数据"（`pagedAll` 对第 1 页 0 行给 `ok:false,error:null`）与真故障分开 —— 旧写法兜成"取数失败"，快照层据此吃满 10→60 分钟冷却；实测 12-07/08/10 收盘后都是"未就绪"，而 17:30 同一天有 5,299 行。 */
  if (!r.ok) return empty(r.error || "整市场资金流取数失败", { pages: r.pages, total: r.total, empty: !r.error && !((r.records || []).length) });

  const map = {};
  let badDate = 0, badVal = 0;
  r.records.forEach(x => {
    const code = String((x && x.code) || "");
    if (!/^\d{6}$/.test(code)) return;
    if (recDayOf(x) !== d8) { badDate++; return; }
    const main = FTS.num(x.main_net);
    if (main == null) { badVal++; return; }
    map[code] = { main: main, mainPct: FTS.num(x.main_pct), xl: FTS.num(x.super_large_net) };
  });
  /* 口径红线：一条日期不对就整批拒用（不拿别的日子的数字当今天） */
  if (badDate) return empty("trade_date 不一致 " + badDate + " 条（请求 " + d8 + "）⇒ 整批拒用，防止把别的交易日当今天", { pages: r.pages, total: r.total, badDate: badDate });
  if (!Object.keys(map).length) return empty("没有任何可解析的资金流行（badVal=" + badVal + "）", { pages: r.pages, total: r.total });
  return { ok: true, map: map, rows: Object.keys(map).length, pages: r.pages, total: r.total || null, complete: !!r.complete, badDate: 0, error: null };
}

/**
 * 把整市场资金流**补进空行**（纯数据变换；可同步用注入的 `map`）。
 * @param {object} stocks 6 位代码 → 快照行（或数组行 `[code,name,?,mainFlow,mainPct,…]`）
 * @param {string|Date} day
 * @param {{map?:object, get?:Function, env?:object, legacy?:boolean, final?:boolean,
 *          pageSize?:number, gapMs?:number, deadlineMs?:number}} [opts]
 *        `legacy:true` 额外写 `fsrc`（历史存档的旧字段；快照不写，省字节）；
 *        `final:true` 额外把**继承来的**行覆盖成当日终稿（只用于收盘后的存档，见 `ftshare_final.js`）
 * @returns {Promise<{filled:number, considered:number, refreshed:number, refreshedCrossDay:number,
 *                    rows:number, pages:number|null, complete:boolean, error:string|null}>}
 */
async function fillStocks(stocks, day, opts) {
  const o = opts || {};
  let map = o.map || null, meta = { rows: 0, pages: null, complete: false, error: null };
  if (!map) {
    const r = await flowMap(day, o);
    meta = { rows: r.rows, pages: r.pages, complete: r.complete, error: r.error };
    if (!r.ok) return { filled: 0, considered: 0, refreshed: 0, rows: r.rows, pages: r.pages, complete: false, error: r.error };
    map = r.map;
  }
  let filled = 0, considered = 0;
  Object.keys(stocks || {}).forEach(code => {
    const row = stocks[code];
    if (!row) return;
    const isArr = Array.isArray(row);
    const cur = isArr ? row[3] : row.mainFlow;
    if (cur != null) return;                 /* 只补空；0 是停牌的有效值 */
    const f = map[code];
    if (!f) return;
    considered++;
    const main = Math.round(f.main);
    if (isArr) { row[3] = main; if (row.length > 4) row[4] = f.mainPct == null ? null : Math.round(f.mainPct * 100) / 100; }
    else {
      row.mainFlow = main;
      row.mainPct = f.mainPct == null ? null : Math.round(f.mainPct * 100) / 100;
      row.xlFlow = f.xl == null ? null : Math.round(f.xl);
      row.mainFlowSrc = "ftshare";
      if (o.legacy) row.fsrc = "ftshare";
    }
    filled++;
  });
  /* ★ 2026-12-10：`final:true` ⇒ 把"继承来的"行换成当日终稿（同日继承是盘中累计值，实测中位差 44.7%） */
  const rf = o.final ? FIN.refresh(stocks, day, map) : { n: 0, cross: 0, skipped: 0 };
  return { filled: filled, considered: considered, refreshed: rf.n, refreshedCrossDay: rf.cross, rows: meta.rows, pages: meta.pages, complete: meta.complete, error: null };
}

/** 人可读摘要（日志用） */
function describe(r) {
  if (!r) return "无结果";
  if (!r.ok) return "未取到 —— " + (r.error || "未知原因");
  return (r.rows || 0) + " 行 / " + (r.pages == null ? "?" : r.pages) + " 页" + (r.complete ? "（到齐）" : "（未到齐）");
}

module.exports = { PATH, day8Of, recDayOf, flowMap, fillStocks, describe };

/* ---------------------------------------------------------------------------
 * 只读自检：node src/fetch/ftshare_flow.js --check [--date=YYYYMMDD]
 * 退出码：0=到齐 / 3=取到但未到齐 / 2=没 Key / 1=失败
 * -------------------------------------------------------------------------*/
if (require.main === module) {
  try { require("../shared/env_file.js").load(require("path").join(__dirname, "../../.env")); } catch (e) {}   /* CLI-only：顶层不载（服务/测试会 require 本模块） */
  const CF = require("../shared/cli_flags.js");
  const KNOWN = ["--check", "--date", "--help", "-h"];
  const g = CF.apply(process.argv.slice(2), KNOWN, "用法：node src/fetch/ftshare_flow.js --check [--date=YYYYMMDD]");
  if (g.exit !== null) process.exit(g.exit);
  const day = (CF.value(process.argv.slice(2), "--date", "") || "").replace(/\D/g, "").slice(0, 8) || require("../shared/tz.js").ymdLocal();
  (async () => {
    const rd = FTS.ready();
    console.log("[ftshare-flow] Key=" + rd.key + " · 日期 " + day);
    if (!rd.ok) process.exit(2);
    const t0 = Date.now();
    const r = await flowMap(day);
    console.log("[ftshare-flow] " + describe(r) + " · " + (Date.now() - t0) + "ms");
    if (r.ok) console.log("  样本：" + JSON.stringify(["600667", "000001", "300002"].filter(c => r.map[c]).map(c => ({ c: c, main: r.map[c].main, pct: r.map[c].mainPct }))));
    process.exit(r.ok ? (r.complete ? 0 : 3) : 1);
  })();
}
