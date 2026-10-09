/* 一次性：复现 test_ai 那条端到端（临时根 + 2099 快照）看 picksPayload 给了什么（只读） */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const DATA = path.join(ROOT, "data");
const AI = require(path.join(ROOT, "src", "server", "ai_api.js"));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-probe-stale-"));
try {
  const pd = path.join(DATA, "picks_data.js");
  console.log("picks_data.js 存在？ " + fs.existsSync(pd) + " · mtime " + (fs.existsSync(pd) ? fs.statSync(pd).mtime.toISOString().slice(0, 19) : "-"));
  if (fs.existsSync(pd)) fs.copyFileSync(pd, path.join(tmp, "picks_data.js"));
  /* 按测试的 writeSnapTo 写一个 2099 的快照 */
  const snap = { ts: "2099-01-01T00:00:00.000Z", date: "20990101", count: 3, pool: 3,
    stocks: { "600000": { code: "600000", name: "浦发银行", price: 10, chg: 1, src: "eastmoney", mainFlow: 1, mainFlowSrc: "eastmoney" } } };
  fs.writeFileSync(path.join(tmp, "market_latest.json"), JSON.stringify(snap), "utf8");
  for (const f of ["daily_bars.js", "daily_bars_long.js"]) { if (fs.existsSync(path.join(DATA, f))) fs.copyFileSync(path.join(DATA, f), path.join(tmp, f)); }
  fs.mkdirSync(path.join(tmp, "history"), { recursive: true });
  const sp = AI.picksPayload(tmp, { track: "short" });
  console.log("picksPayload 顶层键：" + Object.keys(sp || {}).join(", "));
  console.log("snapshot 字段：" + JSON.stringify(sp && sp.snapshot));
  console.log("error/hint：" + JSON.stringify({ error: sp && sp.error, hint: sp && sp.hint }));
  console.log("items 数：" + ((sp && sp.items) || []).length);
  console.log("caveats：" + JSON.stringify((sp && sp.caveats) || []).slice(0, 300));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
