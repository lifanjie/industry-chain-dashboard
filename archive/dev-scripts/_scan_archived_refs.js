"use strict";
/* _scan_archived_refs.js —— P1#6 归档前自查：64 个待归档脚本在"真代码"里还有没有引用点。
 * 用法：node archive/dev-scripts/_scan_archived_refs.js [--keep=名字,名字]
 * 判定：[HARD] = 同一行出现 require(/execFileSync/spawnSync/readFileSync/path.join —— 真依赖，不能搬；
 *       [soft] = 只出现在注释/文档串里（例如结论串的"复现：node _x.js"）—— 可搬，但要在 INDEX.md 记档。
 * 扫描范围：根目录 + src/ test/ scripts/ tools/（跳过 tools/dev 自身、archive/、data/、dist/、backups/）。 */
const fs = require("fs");
const path = require("path");

const KEEP = (process.argv.find(a => a.indexOf("--keep=") === 0) || "").slice(7).split(",").filter(Boolean);
const dirs = ["."];
const skipDir = ["archive", "data", "dist", "backups", "node_modules", ".git"];
const files = [];

function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) {
      if (skipDir.indexOf(e.name) >= 0) continue;
      if (p === path.join("tools", "dev")) continue;
      walk(p);
    } else if (e.name.endsWith(".js")) {
      files.push(p);
    }
  }
}
for (const d of dirs.concat(["src", "test", "scripts", "tools"])) {
  if (fs.existsSync(d)) walk(d);
}
const uniq = [...new Set(files)];

const all = fs.readdirSync("tools/dev").filter(x => x.endsWith(".js"));
const arch = all.filter(x => KEEP.indexOf(x) < 0);
console.log("tools/dev 共 " + all.length + "；保留 " + KEEP.length + "；待归档 " + arch.length);
const missingKeep = KEEP.filter(k => all.indexOf(k) < 0);
if (missingKeep.length) console.log("!! 保留清单里有不存在的文件：" + missingKeep.join(", "));

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rx = new RegExp("([\\w./\\\\-]*)(" + arch.map(esc).join("|") + ")", "g");
let hard = 0, soft = 0;
for (const f of uniq) {
  const t = fs.readFileSync(f, "utf8").split("\n");
  for (let i = 0; i < t.length; i++) {
    rx.lastIndex = 0;
    if (!rx.test(t[i])) continue;
    const isHard = /require\s*\(|execFileSync|spawnSync|readFileSync|path\.join|existsSync/.test(t[i]);
    if (isHard) hard++; else soft++;
    console.log((isHard ? "[HARD] " : "[soft] ") + f + ":" + (i + 1) + " :: " + t[i].trim().slice(0, 160));
  }
}
console.log("扫描 " + uniq.length + " 个代码文件：HARD " + hard + " / soft " + soft);
