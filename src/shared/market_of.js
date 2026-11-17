/* =============================================================================
 * market_of.js — 6 位股票代码 → 带市场前缀的符号（`sh600000` / `sz000001` / `bj920047`）
 *
 * 为什么要有这个文件（2026-10-08 实测）：这段逻辑原先在仓里**拷贝了 6 份**，而且**已经漂移**——
 *   `server.js` / `snapshot_core.js` / `bars_fetch.js` / `cyq_fetch.js` / `character_fetch.js` 这 5 份
 *   都带**北交所**判据（`4/8` 开头与 `920`），而 `src/server/history_backfill.js` 里的 2 处
 *   写成 `code.startsWith("6") ? "sh" : "sz"` ⇒ **漏了北交所**，会把北交所代码当**深市**去取数
 *   （静默取错票或取空，不报错）。这就是本仓"唯一实现"纪律要防的形态。
 *
 * ⚠ 本模块是**纯函数叶子**：不 require 任何东西，也不读数据/环境 ⇒ 谁都能安全引用。
 * ==========================================================================*/
"use strict";

/**
 * 6 位代码 → 带市场前缀。
 * 判据（与原 5 份实现逐字一致）：`6` 开头 ⇒ 沪；`4`/`8` 开头或 `920` 开头 ⇒ 北交所；其余 ⇒ 深。
 * @param {string|number} c 6 位代码（可带空格/非数字，按原实现**不**清洗——调用方负责给对）
 * @returns {string} `sh` / `sz` / `bj`
 */
function prefixOf(c) {
  const s = String(c == null ? "" : c);
  return s.startsWith("6") ? "sh" : /^([48]\d{5}|920)/.test(s) ? "bj" : "sz";
}

/** 6 位代码 → 完整符号（`prefixOf(c) + c`）。 */
function symbolOf(c) {
  return prefixOf(c) + String(c == null ? "" : c);
}

/** 6 位代码 → 东财 secid（沪 `1.` / 其余 `0.`；北交所现状=`0.`，与收敛前 4 份拷贝逐字同行为）。
 *  ★ C2（2026-11-17）：原先 snapshot_core / character_fetch / cyq_fetch / history_backfill 各抄一份。 */
function secidOf(c) {
  const s = String(c == null ? "" : c);
  return (s.startsWith("6") ? "1." : "0.") + s;
}

module.exports = { prefixOf, symbolOf, secidOf };
