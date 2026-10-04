#!/usr/bin/env node
/* =============================================================================
 * src/server/chain_skip.js — 「收盘链要**跳过**哪几步」由**环境变量**控制（唯一实现，叶子模块）
 *
 * 为什么需要它（2026-10-04 生产事故的收尾处置）：
 *   操作员要把链里**最重的一步 `picks`**（实测峰值 **3.2GB**）从常驻服务进程里挪出去，
 *   改由**独立 systemd timer 在低峰时段跑**（服务只占 155–240MB ⇒ 那时整机基本全给它）。
 *   但 `boot_timers.js` 调 `chain.run(dir, {log,label})` **不给步骤过滤**（`--skip` 只在 CLI 上），
 *   ⇒ 服务侧没有"跳过 picks/leftside"的办法。原先只能给 `close_chain.js` 加代码，
 *   而那个文件**长度棘轮已经 288/288（余量 0）** ⇒ 按本仓纪律**只许拆分、不许加长**，故落到这里。
 *
 * 口径（与 CLI 的 `--skip=` **同一套校验**，不引入第二套语义）：
 *   · 读 `CHAIN_SKIP`，逗号分隔步骤 key（如 `picks,leftside`）；空/未设 ⇒ 返回 `[]`（= 不跳）；
 *   · **未知 key 一律抛错**（宁可链起不来，也不要"以为跳过了其实没跳" —— 与 `close_chain`
 *     参数白名单、`loop.js` 的 `rejectUnknown()` 同一条纪律）；
 *   · 顺序无关，返回值按传入的 `KEYS` 过滤（调用方拿去 `filter` 即可）。
 * ==========================================================================*/
"use strict";

const ENV = "CHAIN_SKIP";

/** @param {string[]} keys 合法的步骤 key（= `close_chain.STEPS.map(s=>s.key)`）
 *  @returns {string[]} 要从本次链里剔除的 key（未设/空 ⇒ `[]`） */
function envSkip(keys) {
  const raw = String(process.env[ENV] || "");
  const want = raw.split(",").map(s => s.trim()).filter(Boolean);
  if (!want.length) return [];
  const bad = want.filter(k => (keys || []).indexOf(k) < 0);
  if (bad.length) {
    throw new Error("★ 环境变量 " + ENV + " 里有**未知步骤**：" + bad.join(",") +
      "（可用：" + (keys || []).join(",") + "）—— 拒绝静默忽略：写错了就等于**没跳**，" +
      "而服务会照常把那一步跑起来（那正是我们想避免的重内存步骤）");
  }
  return (keys || []).filter(k => want.indexOf(k) >= 0);
}

module.exports = { envSkip: envSkip, ENV: ENV };
