/* 一次性：实测"当日只有回填行 ⇒ refresh 必须重跑"（在临时目录里跑，不碰生产） */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const DATA = path.join(ROOT, "data");
const PC = require(path.join(ROOT, "src", "core", "picks_core.js"));
const PB = require(path.join(ROOT, "src", "core", "picks_build.js"));
const src = JSON.parse(fs.readFileSync(path.join(DATA, "picks_log.json"), "utf8"));
const today = String(src.days[src.days.length - 1].date);
const mk = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "pickg-"));
  ["market_latest.json", "daily_bars.js", "daily_bars_long.js", "picks_data.js", "presets.js", "index_bars.js"].forEach(f => {
    if (fs.existsSync(path.join(DATA, f))) fs.copyFileSync(path.join(DATA, f), path.join(d, f));
  });
  return d;
};
/* ① 当日那行是回填版（bf:true）⇒ 必须重跑（saved:true） */
const d1 = mk();
const back = { date: today, snapTs: "", bf: true, flowOk: false, picks: [], picksMid: [], dayIdx: 639 };
fs.writeFileSync(path.join(d1, "picks_log.json"), JSON.stringify({ days: [back] }));
const ctx = PC.buildCtx(d1, {});
const r1 = PB.refresh(d1, { ctx: ctx });
console.log("① 回填行 ⇒ " + JSON.stringify({ saved: r1.saved, reason: r1.reason, error: r1.error }));
const row1 = JSON.parse(fs.readFileSync(path.join(d1, "picks_log.json"), "utf8")).days.slice(-1)[0];
console.log("   末行 bf=" + row1.bf + " snapTs=" + JSON.stringify(row1.snapTs));
/* ② 当日那行已是实盘（bf:false）⇒ 必须跳过 */
const d2 = mk();
fs.writeFileSync(path.join(d2, "picks_log.json"), JSON.stringify({ days: [Object.assign({}, back, { bf: false, snapTs: "x" })] }));
const r2 = PB.refresh(d2, { ctx: PC.buildCtx(d2, {}) });
console.log("② 实盘行 ⇒ " + JSON.stringify({ saved: r2.saved, reason: r2.reason }));
[d1, d2].forEach(d => fs.rmSync(d, { recursive: true, force: true }));
