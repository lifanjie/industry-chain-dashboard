/* 一次性盘点：根目录里"像部署文件、却哪个打包清单都没进"的文件。
 * 用途：判断能否给 pack_deploy 加一条"漏登记"检测（若未登记的多是开发期脚本，就该显式白名单化）。
 * 只读。 */
"use strict";
const fs = require("fs");
const path = require("path");
const DIR = path.resolve(__dirname, "../..");
const pk = fs.readFileSync(path.join(DIR, "tools", "pack_deploy.js"), "utf8");
function grab(name) {
  const m = pk.match(new RegExp("const " + name + " = \\[([\\s\\S]*?)\\];"));
  if (!m) return [];
  return [...m[1].matchAll(/"([^"]+)"/g)].map(x => x[1]);
}
const lists = ["BACKEND", "FRONTEND", "DOCS", "TOOLS", "DATA", "RUNTIME_OPTIONAL", "BACKEND_DATA", "NEVER", "DIRS"];
const all = {};
lists.forEach(l => grab(l).forEach(f => { all[f] = l; }));
const rootFiles = fs.readdirSync(DIR).filter(f => { try { return fs.statSync(path.join(DIR, f)).isFile(); } catch (e) { return false; } });
const dep = rootFiles.filter(f => /\.(js|html|sh|conf|md|json|webmanifest)$/.test(f) && !/^_/.test(f) && !all[f]);
console.log("根目录文件 " + rootFiles.length + " 个 · 各清单合计 " + Object.keys(all).length + " 项");
console.log("未进任何清单的（按类型）：");
const byKind = { js: [], other: [] };
dep.forEach(f => { (f.endsWith(".js") ? byKind.js : byKind.other).push(f); });
console.log("  .js  (" + byKind.js.length + "): " + byKind.js.join(", "));
console.log("  其它 (" + byKind.other.length + "): " + byKind.other.join(", "));
/* 逐个判断是否被"生产代码"引用 —— 这是"该不该进包"的真正判据 */
const prod = lists.filter(l => l !== "NEVER" && l !== "DIRS").flatMap(l => grab(l));
const srcAll = {};
rootFiles.filter(f => f.endsWith(".js") && !/^_/.test(f)).forEach(f => { try { srcAll[f] = fs.readFileSync(path.join(DIR, f), "utf8"); } catch (e) { } });
console.log("\n未登记文件是否被**已进包**的模块 require / 引用：");
dep.forEach(f => {
  const base = f.replace(/\.js$/, "");
  const hit = prod.filter(p => (srcAll[p] || "").indexOf('"./' + f + '"') >= 0 || (srcAll[p] || "").indexOf(base + ".js") >= 0);
  if (hit.length) console.log("  ⚠ " + f + " ← 被引用于 " + hit.join(", "));
});
