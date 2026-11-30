/* =============================================================================
 * quote_meta.js — 付费行情缺的三列（PE / 总市值 / 流通市值）从哪补（★ 2026-12-01）
 *
 * 为什么要有它：`/v1/quote` 只有 9 个字段（价/量/额/换手…），**没有 f9(PE) / f20(总市值) / f21(流通市值)**。
 *   实测开 `ASHARE_QUOTE_PRIMARY=1` 后 `/api/ulist` 每行这三列全 null，而当前腾讯降级路径**有**
 *   （600519 f9=22.3、f20=1.83e12）⇒ 直接切主源会让「全列 / 自定义列」用户看到整列 `—`。
 *
 * 两个补给口，按**新鲜度**排：
 *   ① `flowRows`：东财资金流那一份响应用的 `ULIST_EM_FIELDS` 本来就带 f9/f20/f21 —— **同一次请求、零额外调用**；
 *   ② `meta`：最近一份 `market_latest.json`（交易时段每 5 分钟刷新）—— 东财限流时才用，最多滞后一个快照周期。
 *   两者都没有 ⇒ 如实留 null（**不编、不拿别的字段顶**）。
 *
 * ⚠ 纪律：
 *   · `market_latest.json` 有 1.29 MB ⇒ 按 **mtime+size 缓存**，禁止每请求解析；
 *   · `blend` 是**纯函数**（meta 由调用方注入）⇒ 单元测试零文件系统依赖；
 *   · 返回值只说"这一批里有多少只补到了 PE/市值、用的是哪一口"（`src`），不改变任何已有值。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

let cache = null;   /* { file, mtimeMs, size, maps } —— 只按文件指纹失效 */

/** 读 `<数据根>/market_latest.json` → `{pe,mcap,fcap}` 三个 code→值 的 map（缺失/坏文件 ⇒ 空 map，不抛）。 */
function read(dir) {
  const file = path.join(dir || require("../../data_root.js").DATA, "market_latest.json");
  let st;
  try { st = fs.statSync(file); } catch (e) { return { pe: {}, mcap: {}, fcap: {} }; }
  if (cache && cache.file === file && cache.mtimeMs === st.mtimeMs && cache.size === st.size) return cache.maps;
  let j = null;
  try { j = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return { pe: {}, mcap: {}, fcap: {} }; }
  const stocks = (j && j.stocks) || {}, maps = { pe: {}, mcap: {}, fcap: {} };
  Object.keys(stocks).forEach(c => {
    const r = stocks[c];
    if (!r) return;
    if (r.pe != null) maps.pe[c] = r.pe;
    if (r.mcap != null) maps.mcap[c] = r.mcap;
    if (r.fcap != null) maps.fcap[c] = r.fcap;
  });
  cache = { file: file, mtimeMs: st.mtimeMs, size: st.size, maps: maps };
  return maps;
}

/**
 * 纯函数：给 `rows[code]` 补 f9/f20/f21 —— **只补空值**，先东财（flowRows）后快照（meta）。
 * @returns {{pe:number, mcap:number, src:"eastmoney"|"snapshot"|null}} 补到的只数与来源（供 `metaSrc`）
 */
function blend(rows, codes, flowRows, meta) {
  const m = meta || {}, flow = flowRows || {};
  let nPe = 0, nMc = 0, usedFlow = false, usedSnap = false;
  (codes || []).forEach(c => {
    const row = rows && rows[c];
    if (!row) return;
    const f = flow[c] || {};
    if (row.f9 == null && f.f9 != null) { row.f9 = f.f9; usedFlow = true; }
    if (row.f20 == null && f.f20 != null) { row.f20 = f.f20; usedFlow = true; }
    if (row.f21 == null && f.f21 != null) { row.f21 = f.f21; usedFlow = true; }
    if (row.f9 == null && m.pe && m.pe[c] != null) { row.f9 = m.pe[c]; usedSnap = true; }
    if (row.f20 == null && m.mcap && m.mcap[c] != null) { row.f20 = m.mcap[c]; usedSnap = true; }
    if (row.f21 == null && m.fcap && m.fcap[c] != null) { row.f21 = m.fcap[c]; usedSnap = true; }
    if (row.f9 != null) nPe++;
    if (row.f20 != null) nMc++;
  });
  return { pe: nPe, mcap: nMc, src: usedSnap ? "snapshot" : (usedFlow ? "eastmoney" : null) };
}

/**
 * 生产入口：按 `opts.meta`（注入）或 `opts.metaDir`（默认数据根；**`false` = 不读盘**，测试用）取快照后补列。
 * @returns {string|null} `metaSrc` —— 补列用到的来源
 */
function apply(rows, codes, flowRows, opts) {
  const o = opts || {};
  const meta = o.meta || (o.metaDir === false ? null : read(o.metaDir));
  return blend(rows, codes, flowRows, meta).src;
}

/** 测试/维护：清缓存（下一次 `read` 会真读盘）。 */
function _reset() { cache = null; }

module.exports = { read, blend, apply, _reset };
