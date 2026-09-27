#!/usr/bin/env node
/* =============================================================================
 * tools/dev/_p4_survey.js — P4（数据分层）的"引用面"测量（只读）
 *
 * 目的：在动 46 个数据文件之前，先量清楚"路径引用"到底有多少、分布在哪些模块，
 * 以及**哪些引用来自测试/工具**（那些也要跟着改）。搬迁器只管"搬+改自己"，
 * 这一步是为了把"别人怎么找到数据"变成一张可核对的清单。
 *
 * 用法：node tools/dev/_p4_survey.js [--verbose]
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const VERBOSE = process.argv.indexOf("--verbose") >= 0;

/* 候选：所有"机器生成的数据" + 运行期台账 + 四个逐日存档目录 */
const DATA_JS = /^([a-z0-9_]+_data\.js|daily_bars(_long)?\.js|flows_long\.js|index_bars\.js|cyq_bars_long\.js|cyq_trend\.js|cyq_hist\.js|presets\.js|quality\.js|us_data\.js|backtest_data\.js|night_data\.js|history_recent\.js|character_(60|120)\.js|futures_data\.js)$/;
const STATE_JSON = /^(picks_log|market_latest|market_prev|market_snapshot_error|alerts_log|leftside_watch|walkforward|users|sessions|positions|memo|vapid_keys|push_subs|ai_news|ai_bundle|news_pending|lead_timing|_ls_ic|_news_seed.*|_verify_turnover_src|_push_cred|_cyq_fixture.*)\.json$/;
const DIRS = ["history", "cross", "news", "sentiment", "backups", "history_quarantine"];
const FAIL_TXT = /^(snapshot|fetch|bars|cyq|history_backfill|history_flowgap)_fail\.txt$/;

const candidates = new Set();
fs.readdirSync(ROOT).forEach(f => {
  if (DATA_JS.test(f) || STATE_JSON.test(f) || FAIL_TXT.test(f)) candidates.add(f);
});
DIRS.forEach(d => candidates.add(d));

/* 扫描范围：根模块 + test/ + tools/ + scripts/（这些都是"别人"） */
const files = [];
const walk = dir => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!/^(node_modules|\.git|archive|dist|public|data)$/.test(e.name)) walk(path.join(dir, e.name)); continue; }
    if (/\.js$/.test(e.name)) files.push(path.join(dir, e.name));
  }
};
fs.readdirSync(ROOT).forEach(f => { if (/\.js$/.test(f)) files.push(path.join(ROOT, f)); });
["test", "tools", "scripts", "deploy"].forEach(d => { const p = path.join(ROOT, d); if (fs.existsSync(p)) walk(p); });

/* 两类引用：
 *   ① path.join(<var>, "<name>"…)：变量可能是 DIR/ROOT/dataRoot 等
 *   ② require(<var>)/freshRequire(<var>) 里拼接的同上（已被 ① 覆盖）
 * 只统计"名字在候选集里"的，避免把代码文件误计。 */
const RE = /path\.join\(([A-Za-z_][A-Za-z0-9_]*)\s*,\s*"([^"]+)"/g;
const rows = [];
files.forEach(p => {
  const rel = path.relative(ROOT, p).replace(/\\/g, "/");
  const text = fs.readFileSync(p, "utf8");
  const lines = text.split(/\r?\n/);
  RE.lastIndex = 0;
  let m;
  while ((m = RE.exec(text))) {
    const name = m[2].split(/[\\/]/)[0];
    if (!candidates.has(name)) continue;
    const line = text.slice(0, m.index).split("\n").length;
    const lt = lines[line - 1] || "";
    if (/^\s*(\*|\/\/|\/\*)/.test(lt)) continue;              // 注释里的示例不算
    rows.push({ file: rel, line: line, varName: m[1], name: name, dir: path.dirname(rel) });
  }
});

const byFile = new Map();
rows.forEach(r => { if (!byFile.has(r.file)) byFile.set(r.file, []); byFile.get(r.file).push(r); });
const rootMods = [...byFile.keys()].filter(f => f.indexOf("/") < 0);
const others = [...byFile.keys()].filter(f => f.indexOf("/") >= 0);

console.log("=== P4 引用面 ===");
console.log("候选数据对象 " + candidates.size + " 个（数据 js / 台账 json / 存档目录 / fail 清单）");
console.log("引用总数 " + rows.length + " 处，分布在 " + byFile.size + " 个文件（根模块 " + rootMods.length + " 个 / 其它 " + others.length + " 个）");
console.log("\n— 根模块（运行时链，dir 变量多为 __dirname）—");
rootMods.sort((a, b) => byFile.get(b).length - byFile.get(a).length)
  .forEach(f => console.log("  " + f.padEnd(24) + byFile.get(f).length + " 处" + (VERBOSE ? "  " + [...new Set(byFile.get(f).map(r => r.name))].slice(0, 8).join(",") : "")));
console.log("\n— 测试/工具/脚本（同样要改）—");
others.sort((a, b) => byFile.get(b).length - byFile.get(a).length)
  .forEach(f => console.log("  " + f.padEnd(32) + byFile.get(f).length + " 处" + (VERBOSE ? "  " + [...new Set(byFile.get(f).map(r => r.name))].slice(0, 8).join(",") : "")));
const vars = {};
rows.forEach(r => vars[r.varName] = (vars[r.varName] || 0) + 1);
console.log("\n— 被拼接的变量名分布 —");
Object.entries(vars).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => console.log("  " + k.padEnd(14) + v));

/* ★ 第二类引用：**静态相对 require**（`require("./data/presets.js")` / `require("./src/core/alerts_core.js")`）。
 * 这类最危险 —— 文件一进 data/，写法就得从 `./x.js` 变成 `./data/x.js`，而且往往藏在
 * "看起来是代码模块"的文件里（presets / quality / alerts_core / signals_core / history_core …）。 */
const REQ = /require\(\s*["']\.\/([^"']+)["']\s*\)/g;
const staticRefs = [];
files.forEach(p => {
  const rel = path.relative(ROOT, p).replace(/\\/g, "/");
  const text = fs.readFileSync(p, "utf8");
  const lines = text.split(/\r?\n/);
  REQ.lastIndex = 0;
  let m;
  while ((m = REQ.exec(text))) {
    const name = m[1].split(/[\\/]/)[0];
    if (!candidates.has(name)) continue;
    const line = text.slice(0, m.index).split("\n").length;
    if (/^\s*(\*|\/\/|\/\*)/.test(lines[line - 1] || "")) continue;
    staticRefs.push({ file: rel, line: line, name: name });
  }
});
console.log("\n=== 静态相对 require（改法：./x.js → ./data/x.js）===");
console.log("共 " + staticRefs.length + " 处，涉及 " + new Set(staticRefs.map(r => r.file)).size + " 个文件");
const byName = {};
staticRefs.forEach(r => { byName[r.name] = (byName[r.name] || 0) + 1; });
Object.entries(byName).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => console.log("  " + k.padEnd(24) + v + " 处"));
if (VERBOSE) staticRefs.forEach(r => console.log("    " + r.file + ":" + r.line + "  " + r.name));

/* ★ 决定性信息：每个文件里 `path.join(DIR, X)` 的 X **全是数据吗**？
 * 全是 ⇒ 可以把该文件的 DIR 直接定义为"数据目录"（一行改动，不用改 180 处调用）；
 * 混了 ⇒ 必须保留项目根、单独引入 DATA，并逐处改。 */
const ALL = /path\.join\(([A-Za-z_][A-Za-z0-9_]*)\s*,\s*"([^"]+)"/g;
const CODEISH = /(^|\.)js$|^history$|^cross$|^news$|^sentiment$|^backups$|^docs$|^public$|^deploy$|^tools$|^test$|^scripts$|^dist$|^archive$/;
console.log("\n=== 每个文件的 DIR 用途（data-only ⇒ 可一行改 DIR） ===");
files.forEach(p => {
  const rel = path.relative(ROOT, p).replace(/\\/g, "/");
  if (rel.indexOf("/") >= 0 && !/^(test|tools|scripts)\//.test(rel)) return;
  const text = fs.readFileSync(p, "utf8");
  const lines = text.split(/\r?\n/);
  const dataNames = new Set(), otherNames = new Set();
  ALL.lastIndex = 0;
  let m;
  while ((m = ALL.exec(text))) {
    if (!/^(DIR|dir|ROOT|root)$/.test(m[1])) continue;
    const line = text.slice(0, m.index).split("\n").length;
    if (/^\s*(\*|\/\/|\/\*)/.test(lines[line - 1] || "")) continue;
    const name = m[2].split(/[\\/]/)[0];
    if (candidates.has(name)) dataNames.add(name);
    else otherNames.add(name);
  }
  if (!dataNames.size && !otherNames.size) return;
  const onlyData = otherNames.size === 0;
  console.log("  " + (onlyData ? "[data-only] " : "[混用]      ") + rel +
    "  data=" + dataNames.size + " 其它=" + otherNames.size +
    (otherNames.size ? "  其它项: " + [...otherNames].slice(0, 12).join(",") : ""));
});
