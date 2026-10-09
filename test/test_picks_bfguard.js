/* test_picks_bfguard.js — 「当日只有回填行(bf:true) ⇒ refresh 必须重跑」的**行为级**守卫
 *
 * 为什么要有它：`picks_build.refresh` 原先的"当天已写入"判据**只看日期**（`log.days.some(d => d.date === r.date)`），
 * 而回填（`--backfill`）会为**最新一根日线**也写一行（`bf:true`）⇒ 这一天**永远**拿不到实盘行：
 * 落盘产物缺 `snapTs`、`snapFreshness` 对它**判不了陈旧**（实测 77 天全是 `bf=true`、`snapTs=""`）。
 * 判据已改成看那行的 `bf`（配套 `picks_log.mergeDays:36`：实盘 `bf:false` 不被回填覆盖）。
 *
 * ⚠ 静态那条（`/prev\.bf !== true/`）在 `test_ai` 里；**这里测行为** —— 临时数据根、不碰生产、无网络。
 * ⚠ 夹具只需 4 个文件（实测够 `buildCtx` 跑通）：presets.js / market_latest.json / daily_bars.js / picks_data.js。
 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const DATA = path.join(__dirname, "..", "data");
const PC = require(path.join(__dirname, "..", "src", "core", "picks_core.js"));
let pass = 0, fail = 0;
const chk = (label, cond, extra) => { if (cond) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); } else { fail++; console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); } };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pbfguard-"));
try {
  ["presets.js", "market_latest.json", "daily_bars.js", "picks_data.js"].forEach(f => {
    if (fs.existsSync(path.join(DATA, f))) fs.copyFileSync(path.join(DATA, f), path.join(dir, f));
  });
  /* ★ 注入固定时钟：这一格测的是「回填行(bf:true) ⇒ 必须重跑」，不是"跑套件的钟点" ——
   *   走真实时钟时，`picks_build.refresh` 的 15:05 守卫会让它在**凌晨必红**（HEAD 上实测同红）。 */
  const FIXED = new Date("2026-10-09T16:00:00");
  const day = "20261009";
  const lp = path.join(dir, "picks_log.json");
  const put = bf => fs.writeFileSync(lp, JSON.stringify({ days: [{ date: day, bf: bf, snapTs: bf ? "" : "x", picks: [], picksMid: [] }] }));
  put(true);  const rb = PC.refresh(dir, { now: FIXED });
  put(false); const rl = PC.refresh(dir, { now: FIXED });
  const row = JSON.parse(fs.readFileSync(lp, "utf8")).days.slice(-1)[0];
  chk("★ 当日只有**回填行**(bf:true) ⇒ 必须**重跑**（saved:true）—— 否则永无实盘行、产物缺 snapTs",
    !!(rb && rb.saved === true), "saved=" + (rb && rb.saved) + " · reason/error=" + ((rb && (rb.reason || rb.error)) || "—"));
  chk("★ 重跑后那一行必须变成**实盘版**（bf 不再为 true）",
    !!(row && row.bf !== true), "末行 bf=" + (row && row.bf));
  chk("★ 反向（守卫不许空转）：已有**实盘行** ⇒ 照旧跳过（saved:false）—— 不许每次调用都重写",
    !!(rl && rl.saved === false && /已写入|已生成/.test(rl.reason || "")), "saved=" + (rl && rl.saved) + " · reason=" + ((rl && rl.reason) || "—"));
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log("\n" + (fail ? "✗ " : "✓ ") + pass + " 项通过" + (fail ? "，" + fail + " 项失败" : ""));
process.exit(fail ? 1 : 0);
