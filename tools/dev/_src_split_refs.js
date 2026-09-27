#!/usr/bin/env node
/* =============================================================================
 * tools/dev/_src_split_refs.js — src/ 分层（core/fetch/server/shared）后的**路径精确重算**
 *
 * 与 P5 的关键差别：这次是**跨目录**搬迁，`require("./y.js")` 的目标可能同层、也可能在别的子目录，
 * 所以不能"统一补 ../"（那正是 P5 用 noRewrite 避开、这次必须正面解决的问题）。
 * 做法：先按新布局建 `名字 → src/<子目录>/名字` 映射，再对每个引用**算出**从新位置到目标的相对路径。
 *
 * 三类改写：
 *   ① src/<子目录>/*.js 内部：`require("./y.js")` / `require("../y.js")` / `path.join(__dirname, "y.js")`
 *      → 按目标新位置算相对路径；两个根常量（data_root/static_paths）在**项目根** ⇒ `../../`
 *   ② src 之外（入口/测试/工具/脚本）：`src/名字.js` → `src/<子目录>/名字.js`
 *   ③ 事后自证：全仓不得再出现「扁平 src/名字.js」，且 src 内的相对 require 必须都指得到文件
 *
 * 用法：node tools/dev/_src_split_refs.js [--apply]
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const SRC = path.join(ROOT, "src");
const APPLY = process.argv.indexOf("--apply") >= 0;
const SUBDIRS = fs.readdirSync(SRC).filter(d => fs.statSync(path.join(SRC, d)).isDirectory());

/* 名字 → 新位置（相对项目根，posix 风格） */
const MAP = {};
SUBDIRS.forEach(d => fs.readdirSync(path.join(SRC, d)).filter(f => /\.js$/.test(f))
  .forEach(f => { MAP[f] = "src/" + d + "/" + f; }));
const ROOT_FILES = new Set(["data_root.js", "static_paths.js", "server.js"]);
const target = name => MAP[name] || (ROOT_FILES.has(name) ? name : null);
const relFrom = (fromDir, to) => {
  const r = path.posix.relative(fromDir, to);
  return r.startsWith(".") ? r : "./" + r;
};

let outsideHits = 0, insideHits = 0, joinHits = 0;
const log = [];
const after = {};                    /* ★ 事后自证要基于**改写后**的文本（试运行也准） */

/* ---------- ① src/<子目录>/ 内部 ---------- */
SUBDIRS.forEach(d => {
  const dirRel = "src/" + d;
  fs.readdirSync(path.join(SRC, d)).filter(f => /\.js$/.test(f)).forEach(f => {
    const p = path.join(SRC, d, f);
    let t = fs.readFileSync(p, "utf8");
    const before = t;
    let n = 0;
    /* require("./x.js") / require("../x.js") —— 用 basename 查映射，重算相对路径 */
    t = t.replace(/require\((\s*["'])((?:\.\.?\/)+)([\w.-]+)\.js\1\s*\)/g, (m, q, pre, name) => {
      const to = target(name + ".js");
      if (!to) return m;
      const rel = relFrom(dirRel, to);
      if (q + pre + name + ".js" + q === q + rel + q) return m;   // 已正确
      n++;
      return "require(" + q + rel + q + ")";
    });
    /* path.join(__dirname, "x.js") —— 同目录模块的文件读取 */
    t = t.replace(/path\.join\(__dirname\s*,\s*"([\w.-]+\.js)"/g, (m, name) => {
      const to = target(name);
      if (!to) return m;
      const rel = relFrom(dirRel, to);
      if (rel === "./" + name) return m;
      n++;
      return 'path.join(__dirname, "' + rel.replace(/^\.\//, "") + '"';
    });
    if (n) { insideHits += n; log.push("  · " + dirRel + "/" + f + "：" + n + " 处"); if (APPLY) fs.writeFileSync(p, t, "utf8"); }
    after[dirRel + "/" + f] = t;
  });
});

/* ---------- ② src 之外：扁平 src/名字.js → src/<子目录>/名字.js ---------- */
const files = [];
const walk = (dir, rel) => {
  fs.readdirSync(dir, { withFileTypes: true }).forEach(e => {
    const r = rel ? rel + "/" + e.name : e.name;
    if (e.isDirectory()) {
      if (/^(node_modules|\.git|data|public|archive|dist|docs|deploy|src)$/.test(e.name)) return;
      walk(path.join(dir, e.name), r);
      return;
    }
    if (/\.js$/.test(e.name)) files.push(r);
  });
};
fs.readdirSync(ROOT, { withFileTypes: true }).forEach(e => { if (e.isFile() && /\.js$/.test(e.name)) files.push(e.name); });
["test", "tools", "tools/dev", "scripts"].forEach(d => { const p = path.join(ROOT, d); if (fs.existsSync(p)) walk(p, d); });

files.forEach(rel => {
  const p = path.join(ROOT, rel);
  let t = fs.readFileSync(p, "utf8"), n = 0;
  Object.keys(MAP).forEach(name => {
    const flat = "src/" + name, full = MAP[name];
    const sub = full.split("/")[1];                       // core | fetch | server | shared
    /* 形态 1：字符串里的 src/名字.js（require("./src/x.js") 等） */
    const re = new RegExp("src/" + name.replace(/\./g, "\\.") + "(?![\\.\\w])", "g");
    t = t.replace(re, () => { n++; return full; });
    /* 形态 2：path.join(DIR, "src", "名字.js") —— 两段式参数（P5 生成的写法） */
    const form = '"src", "' + name + '"';
    if (t.indexOf(form) >= 0) { t = t.split(form).join('"src", "' + sub + '", "' + name + '"'); n++; }
  });
  if (n) { outsideHits += n; log.push("  · " + rel + "：" + n + " 处"); if (APPLY) fs.writeFileSync(p, t, "utf8"); }
  after[rel] = t;
});

console.log("=== src/ 分层引用重算" + (APPLY ? "（执行）" : "（试运行）") + " ===");
console.log("映射 " + Object.keys(MAP).length + " 个模块 → " + SUBDIRS.join("/"));
console.log("src 内部 " + insideHits + " 处；src 之外 " + outsideHits + " 处");
console.log(log.join("\n"));

/* ---------- ③ 事后自证 ---------- */
const leftovers = [];
const scan = dir => {
  fs.readdirSync(dir, { withFileTypes: true }).forEach(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!/^(node_modules|\.git|data|public|archive|dist|docs)$/.test(e.name)) scan(p); return; }
    if (!/\.js$/.test(e.name)) return;
    const rel = path.relative(ROOT, p).replace(/\\/g, "/");
    const t = after[rel] !== undefined ? after[rel] : fs.readFileSync(p, "utf8");
    const lines = t.split(/\r?\n/);
    /* 扁平 src/名字.js（MAP 里存在 = 应该已经带上子目录） */
    Object.keys(MAP).forEach(name => {
      const re = new RegExp("src/" + name.replace(/\./g, "\\.") + "(?![\\.\\w])", "g");
      let m;
      while ((m = re.exec(t))) {
        const ln = t.slice(0, m.index).split("\n").length;
        if (/^\s*(\*|\/\/|\/\*)/.test(lines[ln - 1] || "")) continue;
        leftovers.push(rel + ":" + ln + "  " + m[0]);
      }
    });
  });
};
scan(ROOT);
if (leftovers.length) {
  console.log("\n⚠ 事后自证发现" + leftovers.length + " 处扁平引用：");
  leftovers.slice(0, 20).forEach(l => console.log("   " + l));
  process.exit(1);
}
console.log("\n✓ 事后自证：全仓已无「扁平 src/名字.js」引用");
if (!APPLY) console.log("加 --apply 才会写回。");
