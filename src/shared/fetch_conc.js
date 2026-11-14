/* =============================================================================
 * fetch_conc.js — 抓取并发度的**唯一解析实现**（2026-11-14）
 *
 * 为什么要有它：`bars_fetch` / `cyq_fetch` 的 `--conc` **只在 CLI 里生效**
 *   （`const CONC = gi("--conc", 5)`），而收盘链是**按模块调用**的
 *   （`close_chain` → `run(mod, dir, opts)`）⇒ CLI 参数根本到不了链里，链里**恒为 5**，
 *   想调只能改源码（`src/server/close_chain.js` 的调用点）。
 *
 * 优先级（高 → 低）：`opts.conc`（链 / 测试注入）> 环境变量（`BARS_CONC` / `CYQ_CONC`）> CLI 解析值 > 5。
 * 上限 **12**：再高对上游（腾讯/东财）就是主动找限流；下限 1。
 * 纪律：**默认行为一个字不变**（没有任何覆盖时仍是 5）。
 * ==========================================================================*/
"use strict";

/** 硬上限（超过它对上游就是找限流）。 */
const HARD_MAX = 12;
/** 默认并发（与历史 CLI 默认一致）。 */
const DEFAULT = 5;

/**
 * @param {{conc?:number|string, env?:string, envName?:string, cli?:number|string}} o
 * @returns {number} 1..HARD_MAX
 */
function resolve(o) {
  const opt = o || {};
  const envVal = opt.env != null ? opt.env : (opt.envName ? process.env[opt.envName] : null);
  const candidates = [opt.conc, envVal, opt.cli];
  for (let i = 0; i < candidates.length; i++) {
    const n = parseInt(candidates[i], 10);
    if (isFinite(n) && n > 0) return Math.min(n, HARD_MAX);
  }
  return DEFAULT;
}

module.exports = { HARD_MAX, DEFAULT, resolve };
