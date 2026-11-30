/* =============================================================================
 * test_seal_minute.js — FTShare 涨停封单模块的契约与纯函数测试（全离线，零网络）
 * ==========================================================================*/
"use strict";
const S = require("../src/fetch/seal_minute.js");

let pass = 0, fail = 0;
function chk(label, ok) { if (ok) { pass++; console.log("  ✓ " + label); } else { fail++; console.log("  ✗ " + label); } }

console.log("=== seal_minute 纯函数 + 导出面 ===");

chk("① 导出 fetchLimitSeal/getSealMap/enrichIntent/apiKey",
  typeof S.fetchLimitSeal === "function" && typeof S.getSealMap === "function" &&
  typeof S.enrichIntent === "function" && typeof S.apiKey === "function");

delete process.env.FTSHARE_API_KEY;
chk("② apiKey() 未设环境变量 ⇒ null", S.apiKey() === null);
process.env.FTSHARE_API_KEY = "test_key";
chk("③ apiKey() 已设 ⇒ 返回值", S.apiKey() === "test_key");
delete process.env.FTSHARE_API_KEY;

// enrichIntent 纯函数测试
chk("④ enrichIntent(null, '主动') ⇒ '主动'（无封单数据不覆盖）",
  S.enrichIntent(null, "主动") === "主动");
chk("⑤ enrichIntent(info, '主动') ⇒ '主动'（已有明确意图不覆盖）",
  S.enrichIntent({ breakCount: 1, sealValue: 1e8 }, "主动") === "主动");
chk("⑥ enrichIntent(单次开板+大封单, '中性') ⇒ '被动'",
  S.enrichIntent({ breakCount: 1, sealValue: 8e7 }, "中性") === "被动");
chk("⑦ enrichIntent(多次开板+小封单, '中性') ⇒ '主动'",
  S.enrichIntent({ breakCount: 4, sealValue: 1e7 }, "中性") === "主动");
chk("⑧ enrichIntent(中间值, '中性') ⇒ '中性'（无法判断）",
  S.enrichIntent({ breakCount: 2, sealValue: 4e7 }, "中性") === "中性");
chk("⑨ enrichIntent(缺字段, '中性') ⇒ '中性'",
  S.enrichIntent({ breakCount: null, sealValue: null }, "中性") === "中性");

// enrichIntent 边界：breakCount=0 + 大封单 ⇒ 被动
chk("⑩ enrichIntent(0次开板+大封单, '中性') ⇒ '被动'",
  S.enrichIntent({ breakCount: 0, sealValue: 1e8 }, "中性") === "被动");

// fetchLimitSeal 无 Key ⇒ ok:false
chk("⑪ fetchLimitSeal 无 Key ⇒ ok:false",
  S.fetchLimitSeal("20261106").then(r => r.ok === false));
/* ★ 2026-11-29：按日缓存判据见 src/shared/day_cache.js（`test_day_cache.js` 钉死）。
 *   这里只钉**签名兼容**：新增的 opts 不能让老调用方抛错，也不能在无 Key 时悄悄返回缓存。 */
chk("⑫ fetchLimitSeal(day, {expect}) / getSealMap(day, {expect}) 带 opts 不抛错，且无 Key 时仍如实 ok:false / {}",
  Promise.all([S.fetchLimitSeal("20261127", { expect: 417 }), S.getSealMap("20261127", { expect: 417 })])
    .then(([r, m]) => r.ok === false && typeof m === "object" && Object.keys(m).length === 0));

console.log("\n✓ 通过 " + pass + " 项" + (fail ? " · ✗ 失败 " + fail + " 项" : "（全部通过）"));
process.exit(fail ? 1 : 0);
