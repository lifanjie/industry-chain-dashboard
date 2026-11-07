/* =============================================================================
 * test_seal_minute.js — FTShare 分钟封单模块的契约与纯函数测试（全离线，零网络）
 *
 * 用法：node test/test_seal_minute.js     （< 1s）
 * ==========================================================================*/
"use strict";
const S = require("../src/fetch/seal_minute.js");

let pass = 0, fail = 0;
function chk(label, ok) { if (ok) { pass++; console.log("  ✓ " + label); } else { fail++; console.log("  ✗ " + label); } }

console.log("=== seal_minute 纯函数 + 导出面 ===");

// 导出面
chk("① 导出 fetchSealMinute/getSealMap/summarizeSealTrend/apiKey",
  typeof S.fetchSealMinute === "function" && typeof S.getSealMap === "function" &&
  typeof S.summarizeSealTrend === "function" && typeof S.apiKey === "function");

// apiKey：未设环境变量时返回 null
delete process.env.FTSHARE_API_KEY;
chk("② apiKey() 未设环境变量 ⇒ null", S.apiKey() === null);
process.env.FTSHARE_API_KEY = "test_key";
chk("③ apiKey() 已设 ⇒ 返回值", S.apiKey() === "test_key");
delete process.env.FTSHARE_API_KEY;

// summarizeSealTrend：空输入
const empty = S.summarizeSealTrend(null);
chk("④ summarizeSealTrend(null) ⇒ trend=null, points=0",
  empty.trend === null && empty.points === 0 && empty.peakYuan === 0);

const emptyArr = S.summarizeSealTrend([]);
chk("⑤ summarizeSealTrend([]) ⇒ trend=null", emptyArr.trend === null);

// 只有 down 方向（跌停封单）⇒ 视为无涨停封单
const downOnly = S.summarizeSealTrend([
  { minute: "09:30", direction: "down", seal_amount_yuan: "1000000" }
]);
chk("⑥ 只有 down 方向 ⇒ trend=null", downOnly.trend === null && downOnly.points === 0);

// 正常涨停封单序列（增厚趋势）
const increasing = S.summarizeSealTrend([
  { minute: "09:30", direction: "up", seal_amount_yuan: "1000000" },
  { minute: "09:35", direction: "up", seal_amount_yuan: "2000000" },
  { minute: "09:40", direction: "up", seal_amount_yuan: "3000000" },
  { minute: "09:45", direction: "up", seal_amount_yuan: "5000000" },
  { minute: "09:50", direction: "up", seal_amount_yuan: "8000000" },
  { minute: "09:55", direction: "up", seal_amount_yuan: "10000000" }
]);
chk("⑦ 增厚趋势：trend=增厚, peak=10000000, first=09:30, last=09:55",
  increasing.trend === "增厚" && increasing.peakYuan === 10000000 &&
  increasing.firstMin === "09:30" && increasing.lastMin === "09:55" && increasing.points === 6);

// 变薄趋势
const decreasing = S.summarizeSealTrend([
  { minute: "09:30", direction: "up", seal_amount_yuan: "10000000" },
  { minute: "09:35", direction: "up", seal_amount_yuan: "8000000" },
  { minute: "09:40", direction: "up", seal_amount_yuan: "5000000" },
  { minute: "09:45", direction: "up", seal_amount_yuan: "3000000" },
  { minute: "09:50", direction: "up", seal_amount_yuan: "2000000" },
  { minute: "09:55", direction: "up", seal_amount_yuan: "1000000" }
]);
chk("⑧ 变薄趋势：trend=变薄", decreasing.trend === "变薄");

// 波动趋势（前后半段均值接近）
const flat = S.summarizeSealTrend([
  { minute: "09:30", direction: "up", seal_amount_yuan: "5000000" },
  { minute: "09:35", direction: "up", seal_amount_yuan: "5100000" },
  { minute: "09:40", direction: "up", seal_amount_yuan: "4900000" },
  { minute: "09:45", direction: "up", seal_amount_yuan: "5050000" }
]);
chk("⑨ 波动趋势：trend=波动", flat.trend === "波动");

// 少于 4 个点 ⇒ trend=null
const few = S.summarizeSealTrend([
  { minute: "09:30", direction: "up", seal_amount_yuan: "1000000" },
  { minute: "09:35", direction: "up", seal_amount_yuan: "2000000" },
  { minute: "09:40", direction: "up", seal_amount_yuan: "3000000" }
]);
chk("⑩ <4 个点 ⇒ trend=null, points=3", few.trend === null && few.points === 3);

// fetchSealMinute 无 Key ⇒ ok:false
chk("⑪ fetchSealMinute 无 Key ⇒ ok:false",
  S.fetchSealMinute("20261106").then(r => r.ok === false));

console.log("\n✓ 通过 " + pass + " 项" + (fail ? " · ✗ 失败 " + fail + " 项" : "（全部通过）"));
process.exit(fail ? 1 : 0);
