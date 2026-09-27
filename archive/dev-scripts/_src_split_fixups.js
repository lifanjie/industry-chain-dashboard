#!/usr/bin/env node
/* tools/dev/_src_split_fixups.js — P7 收尾：清单 / 步骤表 / 运维脚本里的 src 路径带子目录
 * 用法：node tools/dev/_src_split_fixups.js [--apply] */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "../..");
const SRC = path.join(ROOT, "src");
const APPLY = process.argv.indexOf("--apply") >= 0;

const MAP = {};
fs.readdirSync(SRC).filter(d => fs.statSync(path.join(SRC, d)).isDirectory())
  .forEach(d => fs.readdirSync(path.join(SRC, d)).filter(f => /\.js$/.test(f)).forEach(f => { MAP[f] = "src/" + d + "/" + f; }));

const log = [];
function edit(rel, fn) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) { log.push("  ✗ 缺文件 " + rel); return; }
  const before = fs.readFileSync(p, "utf8");
  const out = fn(before);
  if (out === before) { log.push("  · " + rel + "：无变化"); return; }
  const n = before.split("\n").filter((l, i) => l !== out.split("\n")[i]).length;
  log.push("  · " + rel + "：" + n + " 行");
  if (APPLY) fs.writeFileSync(p, out, "utf8");
}

/* ① 任何文件里形如 "src/名字.js" 的字符串 → 带子目录（清单、包内说明、ps1 都需要） */
const fixSrcPaths = text => {
  let n = 0;
  Object.keys(MAP).forEach(name => {
    const flat = "src/" + name, full = MAP[name];
    const re = new RegExp(flat.replace(/\./g, "\\.") + "(?![\\w./-])", "g");
    text = text.replace(re, () => { n++; return full; });
  });
  return { text: text, n: n };
};
["tools/pack_deploy.js", "scripts/_verify_zip.ps1", "deploy/setup.sh", "scripts/_packinfo.ps1"].forEach(rel => {
  edit(rel, t => fixSrcPaths(t).text);
});

/* ② close_chain 的 STEPS：`module: "./x.js"` 是**相对 close_chain.js 自己**（现在在 src/server/） */
edit("src/server/close_chain.js", text => {
  let n = 0;
  const out = text.replace(/module:\s*"\.\/([\w.-]+\.js)"/g, (m, name) => {
    const to = MAP[name];
    if (!to) return m;
    n++;
    return 'module: "' + path.posix.relative("src/server", to).replace(/^(?!\.)/, "./") + '"';
  });
  log.push("    （步骤表改写 " + n + " 处）");
  return out;
});

console.log("=== P7 收尾同步" + (APPLY ? "（执行）" : "（试运行）") + " ===");
console.log(log.join("\n"));
if (!APPLY) console.log("加 --apply 才会写回。");
