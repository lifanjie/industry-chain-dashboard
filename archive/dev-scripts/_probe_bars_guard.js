/* 一次性：把 bars_fetch 的两道"跳过"闸门逐条走一遍（只读，写临时目录）
 * 用法：node archive/dev-scripts/_probe_bars_guard.js
 * 判据来源：bars_fetch.js 的 `existingFresh(outName, d)`（d 可注入）与 `refresh` 的 `doneDay`
 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-bars-"));
/* ⚠ 绝不改 process.env（那会污染同一条 shell 里后续的 npm run check）—— 只用注入参数 d */
const BF = require(path.join(ROOT, "src", "fetch", "bars_fetch.js"));
const write = (f, gen) => fs.writeFileSync(path.join(tmp, f), "/* x — 日线缓存（由 bars_fetch.js 于 " + gen + " 生成）\n * gen:\"" + gen + "\"\n", "utf8");
const now = new Date();
const pad = n => String(n).padStart(2, "0");
const today = now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate());
const yday = (() => { const d = new Date(now.getTime() - 86400000); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); })();
const cases = [
  ["今天 00:33（盘前生成）", today + "T00:33:00+08:00", "盘前那份拿的不是收盘价 ⇒ 收盘后必须重抓"],
  ["今天 11:40（午休生成）", today + "T11:40:00+08:00", "★ 文件注释里记着的大坑：午休价当收盘价 ⇒ 必须重抓"],
  ["今天 15:04（收盘前 1 分钟）", today + "T15:04:00+08:00", "差一分钟也不算 ⇒ 必须重抓"],
  ["今天 15:05（正点）", today + "T15:05:00+08:00", "边界：算最新"],
  ["今天 15:06", today + "T15:06:00+08:00", "算最新"],
  ["昨天 16:00", yday + "T16:00:00+08:00", "日期不是今天 ⇒ 必须重抓"]
];
console.log("当前时间 " + pad(now.getHours()) + ":" + pad(now.getMinutes()) + " · 今天 = " + today);
console.log("\n| 场景 | 期望 | `existingFresh` 实测 | 一致？ |");
console.log("|---|---|---|---|");
const afterCloseNow = now.getHours() * 60 + now.getMinutes() >= 15 * 60 + 5;
cases.forEach(([label, gen, why]) => {
  write("daily_bars.js", gen);
  write("daily_bars_long.js", gen);
  const a = BF.existingFresh("daily_bars.js", tmp);
  const b = BF.existingFresh("daily_bars_long.js", tmp);
  /* 期望：仅在"收盘后运行 + 生成于今天且 ≥15:05"时为 true */
  const isToday = gen.slice(0, 10) === today;
  const genMin = parseInt(gen.slice(11, 13), 10) * 60 + parseInt(gen.slice(14, 16), 10);
  const want = afterCloseNow && isToday && genMin >= 15 * 60 + 5;
  console.log("| " + label + " | " + (want ? "最新" : "重抓") + " | " + (a === b ? String(a) : (a + "/" + b + " **两文件不一致**")) + " | " + (a === want && b === want ? "✓" : "**✗**") + " |");
});
/* 缺文件 / 读不出来 ⇒ 必须 false（不然会"以为已最新"而跳过一天） */
console.log("\n| 场景 | `existingFresh` | 一致？ |");
console.log("|---|---|---|");
const miss = BF.existingFresh("不存在.js", tmp);
console.log("| 文件不存在 | " + miss + " | " + (miss === false ? "✓" : "**✗ 必须 false**") + " |");
const bad = fs.writeFileSync(path.join(tmp, "noGen.js"), "/* 没有 gen 字段 */\n", "utf8") || true;
const noGen = BF.existingFresh("noGen.js", tmp);
console.log("| 文件里没有 gen | " + noGen + " | " + (noGen === false ? "✓" : "**✗ 必须 false**") + " |");
fs.rmSync(tmp, { recursive: true, force: true });
