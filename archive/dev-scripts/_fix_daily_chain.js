/* 一次性：给 monitor 链加 `builtAt`（当日构建日）+ 让自选跨天重置为该日默认
 * 用法：node archive/dev-scripts/_fix_daily_chain.js            # 只做代码改动（幂等）
 *       node archive/dev-scripts/_fix_daily_chain.js --stamp    # 顺带把 presets.js 里的 monitor 盖成今天
 */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const STAMP = process.argv.indexOf("--stamp") >= 0;
const done = [];

/* ① pool_monitor.js：写入的链带 builtAt（当天 YYYYMMDD）—— 判据"这条链是不是当日构建的" */
const PM = path.join(ROOT, "tools", "pool_monitor.js");
let pm = fs.readFileSync(PM, "utf8");
if (pm.indexOf("builtAt") < 0) {
  const FROM = `    segOrder: [" + JSON.stringify(SEG_UP) + ", " + JSON.stringify(SEG_LHB) + "],\\n    stocks: [\\n" +`;
  const TO = `    segOrder: [" + JSON.stringify(SEG_UP) + ", " + JSON.stringify(SEG_LHB) + "],\\n    builtAt: " + JSON.stringify(day) + ",\\n    stocks: [\\n" +`;
  if (pm.indexOf(FROM) < 0) { console.error("① 没匹配到 inner 拼装片段（判据要跟着改）"); process.exit(2); }
  pm = pm.split(FROM).join(TO);
  fs.writeFileSync(PM, pm, "utf8");
  done.push("① pool_monitor.js：写入的链带 builtAt");
} else done.push("① 已有 builtAt（跳过）");

/* ② presets.js 里的 monitor 链：盖今天的 builtAt（只有 --stamp 才做） */
if (STAMP) {
  const PF = path.join(ROOT, "data", "presets.js");
  let ps = fs.readFileSync(PF, "utf8");
  const now = new Date();
  const day = now.getFullYear() + String(now.getMonth() + 1).padStart(2, "0") + String(now.getDate()).padStart(2, "0");
  const FROM = `  monitor: {\n    label: `;
  const m = /(  monitor: \{\n    label: [^\n]*\n    segOrder: \[[^\]]*\],\n)(    builtAt: "\d{8}",\n)?/.exec(ps);
  if (!m) { console.error("② 没匹配到 presets.js 的 monitor 链头（判据要跟着改）"); process.exit(2); }
  ps = ps.replace(m[0], m[1] + `    builtAt: "` + day + `",\n`);
  fs.writeFileSync(PF, ps, "utf8");
  done.push("② presets.js：monitor 链 builtAt = " + day);
}
done.forEach(x => console.log(x));
