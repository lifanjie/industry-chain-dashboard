/* =============================================================================
 * loop_chainfill_window.js — ★ WS3：「chainfill 今天还能不能被 L3 验证」的**判据唯一实现**。
 *
 * 为什么需要（第 23 轮实测，2026-11-16）：环路 19:05 单跑 `data.chain-step[chainfill]`（补链 +33），
 *   而盘后补抓快照**只在交易日 15:05–15:59 一天一次**（`src/server/snapshot_schedule.js` 的
 *   CLOSE_MIN/CLOSE_TAIL）⇒ `market_latest.json` 停在旧池 ⇒ test_dashboard §2「行情快照覆盖」
 *   （`pendingExempt` 豁免后缺 >2）必红 ⇒ L3 红 ⇒ R3 按**整棵树**回滚（连 presets.js 一起）
 *   ⇒ 次日 chainfill 再补、再红（churn）。伴随跑下游覆盖步只能修 daily_bars/events/character/fin
 *   四条，**修不了快照那条**（快照是服务端节拍，链补不了）—— 归因详见 roadmap 本轮小节。
 * ⇒ 与 N296（明日作战单）同一纪律：**结构上永远清不掉的动作不映射** —— 窗口外/非交易日
 *   不发 chainfill 的重跑动作，把理由写进证据，等下一交易日 15:05 的全链在同一条链里覆盖。
 *
 * ⚠ 判据边界：
 *   · 窗口常量与 `snapshot_schedule.CLOSE_TAIL`（15:59）同口径；core 不许反向 require server
 *     （层门禁）⇒ 与 `loop_cal_fresh.CLOSE_MIN` 同款：同口径记在这里、注释点名源头。
 *   · 交易日走 `trading_days.isTradingDay`（**日历是唯一真相源**）；**null = 判不了 ⇒ 不抑制**
 *     （与 forcedRecently ③ 同一纪律：宁可多跑一次，也不要静默关掉正常的重取）。
 *   · 只抑制 chainfill；其它步骤的判据一字不改。窗口内（15:05–15:59）照旧发动作
 *     （快照仍可能赶上；赶不上时 L3 红⇒回滚，与改前同款，不变松也不变紧）。
 * 判据：node test/test_loop_chainfill.js
 * ==========================================================================*/
"use strict";
const TD = require("../shared/trading_days.js");
const CLOSE_TAIL_MIN = 15 * 60 + 59; /* 与 snapshot_schedule.CLOSE_TAIL 同口径：盘后补抓快照的窗口上界 */
/** 窗口外/非交易日 ⇒ chainfill 单跑注定 L3 红 ⇒ 抑制它的重跑动作。判不了 ⇒ 不抑制。deps.isTradingDay 可注入（单测零数据依赖）。 */
function blocked(obs, key, deps) {
  if (key !== "chainfill") return false;
  const o = obs || {};
  const now = o.now == null ? null : new Date(o.now);
  if (!now || isNaN(now.getTime())) return false;
  if (now.getHours() * 60 + now.getMinutes() > CLOSE_TAIL_MIN) return true;
  const isTD = (deps && deps.isTradingDay) || TD.isTradingDay;
  return isTD(now, o.dir) === false;
}
/** 被抑制时证据里要追加的那句（把"为什么没有动作"说清，不让读的人猜）。 */
function note() {
  return "（⚠ **chainfill 的快照补抓窗口今天已关**：盘后补抓快照只在交易日 15:05–15:59 一天一次（`snapshot_schedule`）⇒ 窗口外单跑 chainfill，新补的池在 `market_latest.json` 里缺 ⇒ 「行情快照覆盖」必红 ⇒ L3 红 ⇒ R3 连 presets.js 一起回滚（第 23 轮实测：补 +33 ⇒ 回滚 ⇒ 次日再补再红）⇒ **本轮不发重跑动作**，等下一交易日 15:05 的全链在同一条链里覆盖；急的话人工在窗口内跑全链）";
}
module.exports = { blocked: blocked, note: note, CLOSE_TAIL_MIN: CLOSE_TAIL_MIN };
