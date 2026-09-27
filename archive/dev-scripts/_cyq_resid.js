/* 临时：把筹码候选的**正交化诊断**打出来 —— 回答"筹码是不是只是位置/趋势换了个名字" */
"use strict";
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
const path = require("path");   /* [工程化] 搬迁后自动补：用 path.resolve 定位项目根 */
const PC = require("../../src/core/picks_core.js");
const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error(ctx.error); process.exit(1); }
console.log("面板日 " + ctx.n + " 天 | cyqOk=" + ctx.cyqOk + (ctx.cyqWarn ? " | " + ctx.cyqWarn : ""));
const t0 = Date.now();
const ic = PC.factorIC(ctx, { horizons: [1, 3, 5, 10, 20] });
console.log("factorIC 耗时 " + ((Date.now() - t0) / 1000).toFixed(0) + "s | 天数 " + ic.days);
console.log("candidates keys: " + Object.keys(ic.candidates || {}).join(","));
const KEYS = [["x_cyqW", "获利比例"], ["x_cyqK", "90%集中度"], ["x_cyqTw5", "获利盘5日变化"], ["x_cyqTk20", "集中度20日变化"]];
console.log("\n因子              期限    IC      t    与残差因子的截面相关   正交化后IC   tResid");
KEYS.forEach(([k, label]) => {
  const f = (ic.candidates || {})[k];
  if (!f) { console.log(label + " 缺失"); return; }
  [1, 3, 5, 10, 20].forEach(h => {
    const c = f.byH[h];
    if (!c) return;
    console.log(label.padEnd(16) + String(h).padStart(3) +
      "  " + (c.ic == null ? "  —  " : c.ic.toFixed(4).padStart(7)) +
      "  " + (c.t == null ? "  — " : c.t.toFixed(2).padStart(6)) +
      "      " + (c.corrWith == null ? " — " : c.corrWith.toFixed(3).padStart(7)) +
      "        " + (c.icResid == null ? "  —  " : c.icResid.toFixed(4).padStart(7)) +
      "   " + (c.tResid == null ? "  — " : c.tResid.toFixed(2)));
  });
});
