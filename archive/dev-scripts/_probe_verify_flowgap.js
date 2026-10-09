/* 一次性：等东财资金流窗口 → 通了就立刻真跑 flow-gap → 复验 28 只是否补齐
 * 用法：node archive/dev-scripts/_probe_verify_flowgap.js [--max-min=20]
 * 判据（objective）：跑前记下缺口数 → 跑后缺口数必须**下降**（否则不算修好）。
 */
"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process"), https = require("https");
const ROOT = path.join(__dirname, "..", "..");
const HB = path.join(ROOT, "data", "history", "20261009.json");
const MAXMIN = (() => { const i = process.argv.indexOf("--max-min"); return i >= 0 ? +process.argv[i + 1] : 20; })();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = u => new Promise(res => {
  const r = https.get(u, { timeout: 8000, headers: { "User-Agent": "Mozilla/5.0", Referer: "https://quote.eastmoney.com/" } }, x => {
    let d = ""; x.setEncoding("utf8"); x.on("data", c => d += c);
    x.on("end", () => { let j = null; try { j = JSON.parse(d); } catch (e) {} const kl = j && j.data && j.data.klines;
      res(Array.isArray(kl) && kl.some(y => String(y).startsWith("2026-10-09"))); });
  });
  r.on("timeout", () => { r.destroy(); res(false); });
  r.on("error", () => res(false));
});
const gapOf = () => { const j = JSON.parse(fs.readFileSync(HB, "utf8"));
  return { miss: Object.keys(j.stocks).filter(c => j.stocks[c].mainFlow == null).length, total: Object.keys(j.stocks).length }; };
(async () => {
  const before = gapOf();
  console.log("跑前：缺口 " + before.miss + " / " + before.total + " 只（" + new Date().toTimeString().slice(0, 8) + "）");
  const t0 = Date.now(); let tries = 0, alive = false;
  while (Date.now() - t0 < MAXMIN * 60000) {
    tries++;
    /* 用缺口票本身当探针（002565 在 28 只里）：通了才有意义 */
    const ok = await get("https://push2his.eastmoney.com/api/qt/stock/fflow/kline/get?lmt=3&klt=101&fields1=f1,f2,f3,f7&fields2=f51,f52,f53&secid=0.002565");
    const ts = new Date().toTimeString().slice(0, 8);
    if (ok) { console.log("第 " + tries + " 次探测（" + ts + "）⇒ 东财**通了**，立刻真跑补写"); alive = true; break; }
    if (tries % 5 === 0) console.log("  …第 " + tries + " 次（" + ts + "）仍不通");
    await sleep(20000);
  }
  if (!alive) { console.log("⇒ " + MAXMIN + " 分钟内没等到窗口，如实收工（不硬打上游）"); return; }
  const r = cp.spawnSync(process.execPath, ["--expose-gc", "--max-old-space-size=4096",
    path.join(ROOT, "src", "server", "history_backfill.js"), "--flow-gap", "--conc", "2", "--pace", "400"],
    { encoding: "utf8", cwd: ROOT, timeout: 900000 });
  console.log((String(r.stdout || "").split("\n").filter(l => /flow-gap|补齐|失败/.test(l)).slice(-4).join("\n")) || "(无输出)");
  const after = gapOf();
  console.log("\n跑后：缺口 " + after.miss + " / " + after.total + " 只");
  console.log(after.miss < before.miss ? "★ 判据通过：缺口**下降** " + before.miss + " → " + after.miss
    : "✗ 判据未通过：缺口没降（" + before.miss + " → " + after.miss + "）—— 修复无效或窗口太短，如实记账");
})();
