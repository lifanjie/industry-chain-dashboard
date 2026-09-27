#!/usr/bin/env node
/* tools/dev/_src_fix_docs.js — P5：文档里的 `node <模块>.js` 命令改成 `node src/<模块>.js`
 * （模块进了 src/；文档里的命令是照着敲的说明书，路径必须跟着走）
 * 用法：node tools/dev/_src_fix_docs.js [--apply] */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "../..");
const APPLY = process.argv.indexOf("--apply") >= 0;
const MOVED = new Set(fs.readdirSync(path.join(ROOT, "src")).filter(f => /\.js$/.test(f)));

const FILES = [];
["AGENTS.md", "README.md", "README.en.md"].forEach(f => { if (fs.existsSync(path.join(ROOT, f))) FILES.push(f); });
["docs", "docs/notes"].forEach(d => {
  const p = path.join(ROOT, d);
  if (!fs.existsSync(p)) return;
  fs.readdirSync(p).forEach(f => { if (/\.md$/.test(f)) FILES.push(d + "/" + f); });
});

let hits = 0;
FILES.forEach(rel => {
  const p = path.join(ROOT, rel);
  const before = fs.readFileSync(p, "utf8");
  let n = 0;
  const out = before.replace(/\bnode((?:\s+--?[\w-]+(?:=\S+)?)*)(\s+)([\w-]+\.js)/g, (m, flags, sp, name) => {
    if (!MOVED.has(name)) return m;
    n++;
    return "node" + flags + sp + "src/" + name;
  });
  if (!n) return;
  hits += n;
  console.log("  · " + rel + "：" + n + " 处");
  if (APPLY) fs.writeFileSync(p, out, "utf8");
});
console.log("=== 文档命令加 src/ 前缀：" + hits + " 处" + (APPLY ? "（已写回）" : "（试运行）"));
