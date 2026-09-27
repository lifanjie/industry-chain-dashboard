#!/usr/bin/env node
"use strict";
/* _p2_split_step6.js —— P2 #7 第 6 步：
 *   `round` + `round1`（9 行，被 24 处调用）→ 并入 `src/core/picks_stats.js`（统计工具）
 *   `ledgerEvidence` + `divergenceCheck` + `buildLedger` + `topGradeOf`（213 行）→ 并入 `src/core/picks_ledger.js`
 *      （台账模块本来就住着 MC / LEDGER_DEF / evidenceGrade — 这一批是"台账的装配与评级"，同源）
 * 并入时统一"删掉 exports 行 → 追加 → 重写 exports"，避免导出拿到未初始化的 const。
 * 段文件由 tools/cut_block.js --to 产出（逐字节照搬）。
 * 用法：node archive/dev-scripts/_p2_split_step6.js [--apply]
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const APPLY = process.argv.indexOf("--apply") >= 0;
const read = p => fs.readFileSync(path.join(ROOT, p), "utf8");
const seg = f => read("archive/dev-out/" + f).replace(/\s*$/, "") + "\n\n";

function appendBeforeExports(file, segFiles, extraNames, note) {
  let src = read(file);
  if (src.indexOf(extraNames[0].marker) >= 0) { console.log("· " + file + "：已含 " + extraNames[0].marker + "，跳过"); return; }
  const ex = src.match(/module\.exports = \{([^}]*)\};\s*$/);
  if (!ex) { console.log("✗ " + file + " 找不到末尾的 exports 行"); process.exit(1); }
  const names = ex[1].split(",").map(s => s.trim()).filter(Boolean).concat(extraNames.map(x => x.name));
  src = src.replace(/module\.exports = \{[^}]*\};\s*$/, "");
  let body = "";
  segFiles.forEach(f => { body += seg(f); });
  src += "\n" + body + "module.exports = { " + names.join(", ") + " };\n";
  if (APPLY) fs.writeFileSync(path.join(ROOT, file), src, "utf8");
  console.log("✓ " + file + "：" + note + "；exports 现 " + names.length + " 个" + (APPLY ? "" : "（dry-run）"));
}

/* ① picks_stats.js += round, round1 */
appendBeforeExports("src/core/picks_stats.js", ["_u_round.js", "_u_round1.js"],
  [{ name: "round", marker: "function round(" }, { name: "round1" }], "+ round/round1（9 行）");

/* ② picks_ledger.js += ledgerEvidence, divergenceCheck, buildLedger, topGradeOf
 *    并在顶部补一句 require("./picks_stats.js") 取 round1（MC 是本模块已有的）。 */
const ledPath = "src/core/picks_ledger.js";
let led = read(ledPath);
if (led.indexOf('require("./picks_stats.js")') < 0) {
  led = led.replace('"use strict";\n', '"use strict";\n/* `round1` 在 picks_stats（统计工具）；台账装配要用它。*/\nconst Stats = require("./picks_stats.js");\nconst round1 = Stats.round1;\n');
  if (APPLY) fs.writeFileSync(path.join(ROOT, ledPath), led, "utf8");
  console.log("✓ picks_ledger.js：补 require picks_stats 取 round1");
}
appendBeforeExports(ledPath, ["_g_ledgerevidence.js", "_g_divergence.js", "_g_buildledger.js", "_g_topgrade.js"],
  [{ name: "ledgerEvidence", marker: "function ledgerEvidence(" }, { name: "divergenceCheck" },
    { name: "buildLedger" }, { name: "topGradeOf" }], "+ 台账装配/评级（213 行）");
