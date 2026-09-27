#!/usr/bin/env node
/* =============================================================================
 * tools/dev/_data_move_refs.js — 数据文件下沉到 data/ 的引用同步（P4）
 *
 * 为什么不能靠"逐处手改"：本仓有 **180+ 处** `path.join(DIR, "<数据名>")`，外加 90 多处
 * "把数据根作为参数传出去"（`buildCtx(DIR)` / `loadLog(DIR)` / `init(ROOT)` / `refresh(__dirname)`）。
 * 手抄必漏，漏了就是**静默读到不存在的文件**（多数 load 会返回空而不是报错）。
 *
 * 做法（自动推导 + 事后自证）：
 *   ① 对每个目标文件，把所有 `path.join(<根变量>, "<数据名>"` 改写成 `path.join(DATA, "<数据名>"`
 *      —— 根变量限定 DIR/dir/ROOT/root/REPO，数据名限定在 DATA_NAMES 里（白名单，绝不误伤代码路径）；
 *   ② 已知"数据根 API"的第一个实参若是根变量，一并换成 DATA（buildCtx/loadLog/ctxFor/refresh/init…）；
 *   ③ 改写过的文件注入 `const DATA = require("<相对路径>/data_root.js").DATA;`；
 *   ④ **事后自证**：重新扫一遍，若还有 `path.join(<根变量>, "<数据名>"` 就报出来（不静默放过）。
 *
 * 用法：
 *   node tools/dev/_data_move_refs.js          # 试运行（列出每个文件改了多少处 + 事后自证）
 *   node tools/dev/_data_move_refs.js --apply  # 执行（幂等：DATA 已在场的整段跳过）
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const APPLY = process.argv.indexOf("--apply") >= 0;

/* P4 第一批：**纯生成数据**（不含运行期台账 json 与逐日存档目录，那些是第二批）。
 * ⚠ 这四类**不搬**：`alerts_core.js` / `signals_core.js` / `snapshot_health.js` / `quality.js`
 *   —— 它们看着像数据（浏览器要拉、pack_deploy 也登记在 DATA），但**被代码静态 require**
 *   （`require("./src/core/signals_core.js")` 等 15 处），本质是共享逻辑模块 → 归 P5 的 `src/`，不是 data/。 */
const DATA_NAMES = new Set([
  "presets.js", "us_data.js", "futures_data.js",
  "fin_data.js", "h1_data.js", "character_data.js", "character_60.js", "character_120.js",
  "daily_bars.js", "daily_bars_long.js", "index_bars.js",
  "events_data.js", "sectors_data.js",
  "cyq_data.js", "cyq_trend.js", "cyq_hist.js", "cyq_bars_long.js", "flows_long.js",
  "history_recent.js", "backtest_data.js", "picks_data.js", "night_data.js"
]);
const ROOT_VAR = /^(DIR|dir|ROOT|root|REPO)$/;
const DATA_API = /\b(buildCtx|loadLog|buildPack|ctxFor|refresh|compute|init|addNews|loadIndex|freshRequire)\s*\(\s*(DIR|ROOT)\b/g;

/* 目标文件：根模块 + 测试 + 工具 + 脚本 */
const TARGETS = [];
fs.readdirSync(ROOT).forEach(f => {
  if (/\.js$/.test(f) && !/^test_/.test(f) && !/^_/.test(f) && f !== "data_root.js") TARGETS.push(f);
});
const walk = d => {
  const abs = path.join(ROOT, d);
  if (!fs.existsSync(abs)) return;
  fs.readdirSync(abs, { withFileTypes: true }).forEach(e => {
    const rel = d + "/" + e.name;
    if (e.isDirectory()) { if (!/^(node_modules|dev)$/.test(e.name)) walk(rel); return; }
    if (/\.js$/.test(e.name)) TARGETS.push(rel);
  });
};
["test", "tools", "tools/dev", "scripts"].forEach(walk);

const relRequire = rel => {
  const depth = rel.split("/").length - 1;                 // 根=0，test/=1，tools/dev/=2
  return (depth === 0 ? "./" : "../".repeat(depth)) + "data_root.js";
};
const DIRECTIVE = rel =>
  'const DATA = require("' + relRequire(rel) + '").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */';

let changedFiles = 0, totalHits = 0;
const log = [], leftovers = [];

TARGETS.forEach(rel => {
  const p = path.join(ROOT, rel);
  const before = fs.readFileSync(p, "utf8");
  if (before.indexOf("data_root.js") >= 0) { log.push("  · " + rel + "：已应用（跳过）"); return; }
  let text = before;
  let hits = 0;

  /* ① path.join(<根变量>, "<数据名>" */
  text = text.replace(/path\.join\((\w+)\s*,\s*"([^"]+)"/g, (m, v, name) => {
    if (!ROOT_VAR.test(v)) return m;
    if (!DATA_NAMES.has(name.split(/[\\/]/)[0])) return m;
    hits++;
    return 'path.join(DATA, "' + name + '"';
  });

  /* ② 数据根 API 的首参 */
  text = text.replace(DATA_API, (m, api) => { hits++; return api + "(DATA"; });

  /* ③ 工具里常见的 `buildCtx(path.resolve(__dirname, "../.."))` */
  text = text.replace(/(\b(?:buildCtx|loadLog|ctxFor|refresh|init|loadIndex)\s*\(\s*)path\.resolve\(__dirname, "\.\.(\/\.\.)?"\)/g,
    (m, pre) => { hits++; return pre + "DATA"; });

  if (!hits) return;
  /* 注入 DATA（插在 "use strict" 之后；没有就插在首行之后） */
  const lines = text.split("\n");
  let at = /^#!/.test(lines[0]) ? 1 : 0;
  for (let i = at; i < Math.min(lines.length, at + 6); i++) {
    if (/^\s*["']use strict["'];?\s*$/.test(lines[i])) { at = i + 1; break; }
  }
  lines.splice(at, 0, DIRECTIVE(rel));
  text = lines.join("\n");

  totalHits += hits;
  changedFiles++;
  log.push("  · " + rel + "：" + hits + " 处");
  if (APPLY) fs.writeFileSync(p, text, "utf8");

  /* ④ 事后自证：还有没有漏网的（注释行不算） */
  const outLines = (APPLY ? text : text).split("\n");
  const re = /path\.join\((\w+)\s*,\s*"([^"]+)"/g;
  let m;
  while ((m = re.exec(text))) {
    if (!ROOT_VAR.test(m[1])) continue;
    if (!DATA_NAMES.has(m[2].split(/[\\/]/)[0])) continue;
    const ln = text.slice(0, m.index).split("\n").length;
    if (/^\s*(\*|\/\/|\/\*)/.test(outLines[ln - 1] || "")) continue;
    leftovers.push(rel + ":" + ln + "  " + m[2]);
  }
});

console.log("=== 数据下沉引用同步" + (APPLY ? "（执行）" : "（试运行）") + " ===");
console.log("目标文件 " + TARGETS.length + " 个；改写 " + changedFiles + " 个、共 " + totalHits + " 处");
console.log(log.join("\n"));
if (leftovers.length) {
  console.log("\n⚠ 事后自证发现漏网（需要人工看一眼）：");
  leftovers.forEach(l => console.log("   " + l));
  process.exit(1);
}
console.log("\n✓ 事后自证：目标文件里已无 `path.join(<根变量>, \"<数据名>\")`");
if (!APPLY) console.log("加 --apply 才会写回。");
