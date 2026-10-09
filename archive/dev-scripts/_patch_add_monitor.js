/* 一次性：把 tools/pool_monitor.js 打算写的 monitor 链，**作为 PRESETS 的一个键**注入
 *   （而不是插在文件开头 —— 那里是注释，历史两次失败都栽在这）
 * 用法：node archive/dev-scripts/_patch_add_monitor.js [--apply]
 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), cp = require("child_process"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const PRESETS = path.join(ROOT, "data", "presets.js");
const APPLY = process.argv.indexOf("--apply") >= 0;

/* 1) 拿工具生成的条目（dry-run --json 的输出只含链内容，不含文件包装） */
const out = cp.execFileSync(process.execPath, [path.join(ROOT, "tools", "pool_monitor.js"), "--json"], { encoding: "utf8", maxBuffer: 1 << 26 });
const j = JSON.parse(out);
const rows = j.rows.map(r => "    " + JSON.stringify(r)).join(",\n");
const block = ',\n  monitor: {\n    label: ' + JSON.stringify("🐲 龙虎榜 · 涨停板（监控池）") + ',\n    segOrder: ["涨停连板", "龙虎榜机构"],\n    stocks: [\n' + rows + "\n    ]\n  }";

/* 2) 在真文件里找到 **PRESETS 对象那个收尾的 `};`**：从第一个行首 `const PRESETS = {` 起花括号配平 */
const raw = fs.readFileSync(PRESETS, "utf8");
const start = raw.search(/^const PRESETS = \{/m);
if (start < 0) { console.error("找不到 `const PRESETS = {`"); process.exit(2); }
let depth = 0, end = -1;
for (let i = start + "const PRESETS = {".length - 1; i < raw.length; i++) {
  const ch = raw[i];
  if (ch === '"' || ch === "'" || ch === "`") { const q = ch; i++; while (i < raw.length && raw[i] !== q) { if (raw[i] === "\\") i++; i++; } continue; }
  if (ch === "/" && raw[i + 1] === "*") { i = raw.indexOf("*/", i) + 1; continue; }
  if (ch === "/" && raw[i + 1] === "/") { i = raw.indexOf("\n", i); continue; }
  if (ch === "{") depth++;
  else if (ch === "}") { depth--; if (depth === 0) { end = i; break; } }
}
if (end < 0) { console.error("花括号没配平（拒写）"); process.exit(2); }
const tail = raw.slice(end, end + 3);
console.log("PRESETS 收尾在偏移 " + end + " · 尾部 3 字 = " + JSON.stringify(tail));
if (tail[0] !== "}" || tail[1] !== ";") { console.error("收尾不是 `};`（形状变了）⇒ 拒写"); process.exit(2); }

/* 3) 注入（把 `};` 换成 `, monitor: {...} };`）*/
const next = raw.slice(0, end) + block + raw.slice(end);
/* 4) 先用 vm 验（与 loader 同一手法），核不过就拒写 */
const sb = {}; vm.createContext(sb);
try { vm.runInContext(next + "\n; this.__P = PRESETS;", sb); } catch (e) { console.error("注入后解析失败：" + e.message + "（拒写）"); process.exit(2); }
const P = sb.__P;
const chains = Object.keys(P);
console.log("注入后：链数 " + chains.length + " · monitor 在？ " + (chains.indexOf("monitor") >= 0) +
  " · 该链条数 " + (P.monitor ? P.monitor.stocks.length : -1));
if (chains.indexOf("monitor") < 0) { console.error("monitor 没进去（拒写）"); process.exit(2); }
if (!APPLY) { console.log("（dry-run：没写盘；加 --apply 执行）"); return; }
fs.writeFileSync(PRESETS, next, "utf8");
console.log("已写入 " + PRESETS);
