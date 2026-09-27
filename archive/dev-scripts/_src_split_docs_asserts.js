#!/usr/bin/env node
/* tools/dev/_src_split_docs_asserts.js — P7：文档命令 + 测试断言的 src 子目录同步
 *   ① 文档 `node src/名字.js` → `node src/<子目录>/名字.js`
 *   ② 测试里断言/解析 close_chain 的写法：路径与"相对它自己"的步骤表
 * 用法：node tools/dev/_src_split_docs_asserts.js [--apply] */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "../..");
const SRC = path.join(ROOT, "src");
const APPLY = process.argv.indexOf("--apply") >= 0;

const MAP = {};
fs.readdirSync(SRC).filter(d => fs.statSync(path.join(SRC, d)).isDirectory())
  .forEach(d => fs.readdirSync(path.join(SRC, d)).filter(f => /\.js$/.test(f)).forEach(f => { MAP[f] = d; }));

const log = [];
function edit(rel, fn) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) return;
  const before = fs.readFileSync(p, "utf8");
  const out = fn(before);
  if (out === before) { log.push("  · " + rel + "：无变化"); return; }
  log.push("  · " + rel + "：" + before.split("\n").filter((l, i) => l !== out.split("\n")[i]).length + " 行");
  if (APPLY) fs.writeFileSync(p, out, "utf8");
}

/* ① 文档命令：`node [flags] src/<名>.js` → 带子目录 */
const DOCS = [];
["AGENTS.md", "README.md", "README.en.md"].forEach(f => { if (fs.existsSync(path.join(ROOT, f))) DOCS.push(f); });
["docs", "docs/notes"].forEach(d => {
  const p = path.join(ROOT, d);
  if (!fs.existsSync(p)) return;
  fs.readdirSync(p).forEach(f => { if (/\.md$/.test(f)) DOCS.push(d + "/" + f); });
});
DOCS.forEach(rel => edit(rel, t => t.replace(/\bnode((?:\s+--?[\w-]+(?:=\S+)?)*)(\s+)src\/([\w-]+)\.js/g,
  (m, flags, sp, name) => MAP[name + ".js"] ? "node" + flags + sp + "src/" + MAP[name + ".js"] + "/" + name + ".js" : m)));

/* ② 测试断言与解析。
 * ⚠ 断言里的路径是**正则字面量里的转义形式**（`src\/close_chain\.js`），所以只能用**字符串替换**
 * 去改那一段，不能用"看起来像真实路径"的正则 —— 那正是第一次没改上的原因。 */
["test/test_dashboard.js", "test/test_cyq.js"].forEach(rel => edit(rel, t =>
  t.split("src\\/close_chain\\.js").join("src\\/server\\/close_chain\\.js")));

console.log("=== P7 文档/断言同步" + (APPLY ? "（执行）" : "（试运行）") + " ===");
console.log(log.join("\n"));
if (!APPLY) console.log("加 --apply 才会写回。");
