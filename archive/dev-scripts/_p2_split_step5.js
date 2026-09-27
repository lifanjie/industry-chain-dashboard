#!/usr/bin/env node
"use strict";
/* _p2_split_step5.js —— P2 #7 第 5 步：把两个小叶子组分别并进/落成模块。
 *   `mergeDays` + `trimLegacy` → 新建 `src/core/picks_log.js`
 *   `OPEN_GATE` + `shortOpenGate` → 追加进 `src/core/picks_screen.js`（**必须插在 module.exports 之前**，
 *     否则 exports 里拿到的是未初始化的 const ⇒ undefined）
 * 段文件由 tools/cut_block.js --to 产出（逐字节照搬，不重打）。
 * 用法：node archive/dev-scripts/_p2_split_step5.js [--apply]
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const APPLY = process.argv.indexOf("--apply") >= 0;
const seg = f => fs.readFileSync(path.join(ROOT, "archive", "dev-out", f), "utf8").replace(/\s*$/, "") + "\n\n";

/* ① picks_log.js = 已有头注释 + mergeDays + trimLegacy + exports */
const logPath = path.join(ROOT, "src", "core", "picks_log.js");
let log = fs.readFileSync(logPath, "utf8");
if (log.indexOf("function mergeDays") < 0) {
  log += seg("_l_merge.js") + seg("_l_trim.js") + "module.exports = { mergeDays, trimLegacy };\n";
  console.log("① picks_log.js：+ mergeDays(" + seg("_l_merge.js").split("\n").length + " 行) + trimLegacy + exports");
} else console.log("① picks_log.js：已含 mergeDays，跳过");

/* ② picks_screen.js：在 exports 之前插入 OPEN_GATE + shortOpenGate，并更新 exports */
const scrPath = path.join(ROOT, "src", "core", "picks_screen.js");
let scr = fs.readFileSync(scrPath, "utf8");
if (scr.indexOf("const OPEN_GATE") < 0) {
  const ex = scr.match(/module\.exports = \{([^}]*)\};/);
  if (!ex) { console.log("✗ picks_screen.js 找不到 exports 行"); process.exit(1); }
  const names = ex[1].split(",").map(s => s.trim()).filter(Boolean).concat(["OPEN_GATE", "shortOpenGate"]);
  scr = scr.replace(/module\.exports = \{[^}]*\};\s*$/, "");
  scr += "\n" + seg("_s_opengate.js") + seg("_s_shortopen.js") + "module.exports = { " + names.join(", ") + " };\n";
  console.log("② picks_screen.js：+ OPEN_GATE + shortOpenGate，exports 现 " + names.length + " 个");
} else console.log("② picks_screen.js：已含 OPEN_GATE，跳过");

if (!APPLY) { console.log("\n（dry-run：未写盘，加 --apply）"); process.exit(0); }
fs.writeFileSync(logPath, log, "utf8");
fs.writeFileSync(scrPath, scr, "utf8");
console.log("✓ 已写入两个模块");
