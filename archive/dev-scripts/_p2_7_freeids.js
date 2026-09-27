/* 一次性（P2 #7 第 7 步）：核查新模块用到的**自由标识符**是否都拿得到。
 * 工具盲点：`picks_split_plan` 的 ② 只认"当前在 picks_core 里的顶层声明"——
 * 早前几步已经拆到别的模块、在 picks_core 里只剩**别名**的那些名字（`round`/`fitOLS`…）
 * 它看不见，于是"搬走以后新模块里少一个依赖"这种错不会被它拦下（本轮真的踩到：`round`）。
 *
 * 做法：把 picks_core 里所有"来自其它模块的别名"（`const X = Y.X` / `const X = M.X` 形态）
 * 收集起来，逐一在新模块里找；再对整份新模块做一次"未声明标识符"粗筛（排除 locals/params）。
 *
 * 用法：node archive/dev-scripts/_p2_7_freeids.js
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const core = fs.readFileSync(path.join(ROOT, "src", "core", "picks_core.js"), "utf8");
const mod = fs.readFileSync(path.join(ROOT, "src", "core", "picks_factors.js"), "utf8");

/* ① picks_core 里形如 `const A = B.A, C = D.C;`（含 let）的别名清单 */
const aliasRe = /(?:const|let|var)\s+([^;=]+?)\s*=\s*[A-Za-z_$][\w$]*\.([A-Za-z_$][\w$]*)/g;
const aliases = new Map();
let m;
while ((m = aliasRe.exec(core))) {
  m[1].split(",").forEach((part, idx) => {
    const name = part.trim();
    if (/^[A-Za-z_$][\w$]*$/.test(name)) aliases.set(name, m[0].slice(0, 60));
  });
}
console.log("picks_core 里的模块别名候选：" + aliases.size + " 个");

const used = [...aliases.keys()].filter(n => new RegExp("\\b" + n + "\\b").test(mod));
console.log("\n新模块里用到的别名（必须在新模块自己 require 到）：");
used.forEach(n => console.log("  " + n + "   ← " + aliases.get(n)));

/* ② 粗筛：新模块里的函数调用名，去掉本模块声明/参数/局部 var/内置 */
const declared = new Set();
mod.replace(/\b(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g, (_, n) => { declared.add(n); return _; });
mod.replace(/\b([A-Za-z_$][\w$]*)\s*\(/g, (_, n) => { declared.add(n); return _; });   /* 被调用的都先收进来，避免噪音 */
const GLOBALS = new Set(["require","module","exports","Math","JSON","Object","Array","String","Number","Boolean","Date",
  "isFinite","isNaN","parseInt","parseFloat","Set","Map","RegExp","Error","console","process","Promise","Infinity","NaN","undefined"]);
const called = new Set();
mod.replace(/(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*\(/g, (_, n) => { called.add(n); return _; });
const unresolved = [...called].filter(n => !declared.has(n) && !GLOBALS.has(n) && !aliases.has(n));
console.log("\n新模块里被调用、但本文件既没有声明也不是内置/已知别名的：" + (unresolved.join(", ") || "（无）"));
console.log("说明：上面若出现名字，就是**工具 ② 漏报的真依赖** —— 必须在新模块里 require 或在宿主注入。");
