"use strict";
/* =============================================================================
 * snapshot_api.js — `GET /api/snapshot`：把**已生成的** `market_latest.json`
 * 压成前端「今日信号」全库扫描需要的四列行情（只读、只转发、不重算任何信号）。
 *
 * 为什么需要它（2026-11-11 实测）：
 *   浏览器 `market_data.js` 只按 `visibleStocks()` 取实时报价（当前链 32 只），
 *   而 `signals_view` 把 `allStocks()`（1714 只）交给 `signals_core.evalAll` ——
 *   于是依赖当日价的 volBreak / qMom / lsTurn **实际只判当前链**，面板却写「全库扫描」。
 *   服务端早就有全量快照 `market_latest.json`（1727 行，price/chg/vol/mainFlow 齐全），
 *   这里只把其中四列压成 code → [price,chg,vol,mainFlow]，前端与实时报价合并后
 *   仍用**同一个** `signals_core.evalAll` 计算（避免「同一规则两条管道」）。
 *
 * 口径与边界：
 *   · 只收 `price > 0` 的行（停牌/无价 = 没有报价，与「map 里没有这只」等价）。
 *   · `vol` 是**手**、`mainFlow` 是**元**（与 state.map 的 f5 / f62 同单位）。
 *   · 目录走 `SNAPSHOT_DIR || DATA`（与 positions/memo 同一条覆盖规则；默认数据根）。
 *   · 文件没生成 / JSON 坏 ⇒ 仍回 HTTP 200 + `{ok:false, why}`（前端显示降级，不 500）。
 *   · 按 (file, mtime, size) 缓存紧凑结果，避免每个客户端每分钟解析 1MB 原文。
 * ==========================================================================*/
const fs = require("fs");
const path = require("path");

let cache = null;   /* { file, mtimeMs, size, body } —— body 是 compact 后的对象 */

function num(v) { return (typeof v === "number" && isFinite(v)) ? v : (v == null || v === "" ? null : (isFinite(+v) ? +v : null)); }

/* 纯函数：整份快照 → 紧凑行情。测试直接喂对象，不碰磁盘。 */
function compact(j) {
  const stocks = (j && j.stocks) || {};
  const rows = {};
  let count = 0;
  Object.keys(stocks).forEach(code => {
    const s = stocks[code];
    if (!s) return;
    const price = num(s.price);
    if (!(price > 0)) return;              /* 停牌/无价：不发明报价 */
    rows[code] = [price, num(s.chg), num(s.vol), num(s.mainFlow), num(s.prevClose), num(s.high), num(s.low), num(s.turnover), num(s.amount), num(s.pe), num(s.mcap), num(s.fcap), s.mainFlowCarriedFrom || null, num(s.mainPct)];   /* ★ 2026-12-03：末尾**追加** mainPct（index 13）—— append-only，任何重排都会让 flowOf/signals_data 静默错位 */
    count++;
  });
  return {
    ok: true,
    date: (j && j.date) || null,
    ts: (j && j.ts) || null,
    count: count,
    pool: (j && j.pool) || Object.keys(stocks).length,
    rows: rows
  };
}

/* 读数据根里的 market_latest.json（带 mtime 缓存）。 */
function read(dir) {
  const file = path.join(dir || "data", "market_latest.json");
  let st;
  try { st = fs.statSync(file); } catch (e) { return { ok: false, why: "market_latest.json 未生成（快照任务还没跑过）" }; }
  if (cache && cache.file === file && cache.mtimeMs === st.mtimeMs && cache.size === st.size) return cache.body;
  let j;
  try { j = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (e) { return { ok: false, why: "market_latest.json 解析失败：" + e.message }; }
  const body = compact(j);
  cache = { file: file, mtimeMs: st.mtimeMs, size: st.size, body: body };
  return body;
}

function handle(req, res, dataDir) {
  const dir = process.env.SNAPSHOT_DIR || dataDir;
  let body;
  try { body = read(dir); } catch (e) { body = { ok: false, why: "读取快照失败：" + e.message }; }
  /* ★ 2026-12-01：`?codes=a,b,c` 只回这几只 —— 切链"快照首帧"用，载荷 ~10KB 而不是 ~300KB */
  const m = /[?&]codes=([^&]+)/.exec(String((req && req.url) || ""));
  if (m && body && body.rows) { const want = decodeURIComponent(m[1]).split(",").map(x => String(x).trim().replace(/^[a-z]{2}/i, "")).filter(c => /^\d{6}$/.test(c)), rows = {}; want.forEach(c => { if (body.rows[c]) rows[c] = body.rows[c]; }); body = Object.assign({}, body, { rows: rows, count: Object.keys(rows).length, filtered: want.length }); }
  const s = JSON.stringify(body);
  res.writeHead(200, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(s)
  });
  res.end(s);
}

module.exports = { compact: compact, read: read, handle: handle, flowOf: flowOf };
function flowOf(dir, codes) { const body = read(dir); const out = {}; (codes || []).forEach(c => { const r = body && body.rows && body.rows[c]; if (!r || r[3] == null || r[12]) return; const pct = r[13] != null ? r[13] : (r[8] > 0 ? Math.round(r[3] / r[8] * 10000) / 100 : null); out[c] = pct == null ? { f62: r[3] } : { f62: r[3], f184: pct }; }); return out; }   /* ★ 2026-12-03：**必须带 f184**（原实现只回 f62 ⇒ 付费链路主力占比整列空白，实测 9/10 行缺失）；pct 缺失且成交额>0 时按「净额÷成交额」派生（同一定义）；跳过 mainFlowCarriedFrom 非空的行 */
