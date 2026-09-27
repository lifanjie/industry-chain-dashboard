/* 一次性预览：文档里出现的 `node xxx.js` 命令都有没有对应的真实文件。
 * 用途：给 test_dashboard 加一条"文档命令可执行性"断言前，先看清有哪些误报要排除。
 * 只读。 */
"use strict";
const fs = require("fs");
const path = require("path");
const DIR = path.resolve(__dirname, "../..");
const DOCS = ["AGENTS.md", "docs/deploy.md", "docs/ai_api.md", "docs/ai_news_agent.md", "README.md"];
const RE = /node\s+((?:--?[A-Za-z][\w-]*(?:=\S+)?\s+)*)((?:\.\/)?[\w./-]+\.(?:js|mjs))/g;
const missing = {}, found = {};
DOCS.forEach(f => {
  const p = path.join(DIR, f);
  if (!fs.existsSync(p)) return;
  const t = fs.readFileSync(p, "utf8");
  let m;
  while ((m = RE.exec(t))) {
    const flags = m[1].trim().split(/\s+/).filter(Boolean);
    const rel = m[2].replace(/^\.\//, "");
    const base = rel.split("/").pop();
    const ok = fs.existsSync(path.join(DIR, base)) || fs.existsSync(path.join(DIR, rel));
    (ok ? found : missing)[base] = (ok ? found : missing)[base] || { n: 0, flags: {}, files: [] };
    const rec = (ok ? found : missing)[base];
    rec.n++; rec.files.push(f);
    flags.forEach(x => { rec.flags[x] = (rec.flags[x] || 0) + 1; });
  }
});
console.log("文档里出现的脚本（存在）：");
Object.keys(found).sort().forEach(k => console.log("  " + k.padEnd(28) + found[k].n + " 次  " + Object.keys(found[k].flags).join(" ") +
  "  [" + [...new Set(found[k].files)].join(",") + "]"));
console.log("\n文档里出现的脚本（**文件不存在**）：");
Object.keys(missing).sort().forEach(k => console.log("  " + k + "  [" + [...new Set(missing[k].files)].join(",") + "]"));
if (!Object.keys(missing).length) console.log("  （无）");
