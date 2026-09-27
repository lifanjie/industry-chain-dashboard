#!/usr/bin/env node
/* =============================================================================
 * tools/dev/_src_move_refs.js — P5（运行模块 → src/）的引用同步
 *
 * 关键点：**src/ 是平的** —— 41 个模块进同一个目录，它们之间的 `require("./x.js")` 原样有效
 * （所以搬迁器用 noRewrite 模式，不做内容改写）。要改的是"**src/ 之外**"的人怎么找到它们：
 *   · 入口 `server.js`（留根，部署契约）：`require("./x.js")` → `require("./src/x.js")`
 *   · 测试/工具/脚本：`path.join(DIR, "x.js")`、`require("../../x.js")` → 插入 `src/`
 *   · src/ 内部的 `require("./data_root.js")` / `./static_paths.js`（这两个留根）→ `../`
 *
 * 用法：node tools/dev/_src_move_refs.js [--apply]
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");
const APPLY = process.argv.indexOf("--apply") >= 0;

/* 已搬进 src/ 的模块（= 根目录与 src/ 的差集，去掉两个根常量与 server 入口） */
const SRC_DIR = path.join(ROOT, "src");
const MOVED = new Set(fs.readdirSync(SRC_DIR).filter(f => /\.js$/.test(f)));
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/* 待处理的"src 之外"的文件 */
const files = [];
const walk = (dir, rel) => {
  fs.readdirSync(dir, { withFileTypes: true }).forEach(e => {
    const r = rel ? rel + "/" + e.name : e.name;
    if (e.isDirectory()) {
      if (/^(node_modules|\.git|data|public|archive|dist|deploy|docs|src)$/.test(e.name)) return;
      walk(path.join(dir, e.name), r);
      return;
    }
    if (/\.js$/.test(e.name)) files.push(r);
  });
};
fs.readdirSync(ROOT, { withFileTypes: true }).forEach(e => {
  if (e.isFile() && /\.js$/.test(e.name)) files.push(e.name);
});
["test", "tools", "tools/dev", "scripts"].forEach(d => { const p = path.join(ROOT, d); if (fs.existsSync(p)) walk(p, d); });

let totalHits = 0;
const log = [], leftovers = [], after = {};

const rewriteOutside = text => {
  let hits = 0;
  /* ① require("./x") / require("../x") / require("../../x") —— 多级前缀都要覆盖
   *   （`\.{1,2}\/` 只匹配一级，会漏掉 tools/dev 里的 `../../x.js`；实测漏了 3 处） */
  text = text.replace(/require\((\s*["'])((?:\.\.?\/)+)([\w.-]+)\.js\1\s*\)/g, (m, q, pre, name) => {
    if (!MOVED.has(name + ".js")) return m;
    hits++;
    return "require(" + q + pre + "src/" + name + ".js" + q + ")";
  });
  /* ② require(path.join(V, "x.js")) 与其它 path.join(V, "x.js")（读文件也算） */
  text = text.replace(/path\.join\((\w+)\s*,\s*"([\w.-]+\.js)"/g, (m, v, name) => {
    if (!MOVED.has(name)) return m;
    if (!/^(DIR|ROOT|root|dir|REPO)$/.test(v)) return m;
    hits++;
    return 'path.join(' + v + ', "src", "' + name + '"';
  });
  /* ③ require(path.join(V, "x.js")) 里 V 是拼接表达式（两种都覆盖了上面，这里兜底 `__dirname`） */
  text = text.replace(/path\.join\(__dirname\s*,\s*"([\w.-]+\.js)"/g, (m, name) => {
    if (!MOVED.has(name)) return m;
    hits++;
    return 'path.join(__dirname, "src", "' + name + '"';
  });
  return { text: text, hits: hits };
};

const rewriteInside = text => {
  let hits = 0;
  ["data_root.js", "static_paths.js"].forEach(f => {
    const a = 'require("./' + f + '")';
    if (text.indexOf(a) >= 0) { text = text.split(a).join('require("../' + f + '")'); hits++; }
  });
  /* ★ P4 的"修复阶段"曾把 `path.join(DIR, "src", "core", "quality.js")` 改成 `path.join(ROOT, "src", "core", "quality.js")`
   *   （那时这些共享模块还在根）。它们现在进了 src/ —— 同一个目录就是 `__dirname`。 */
  MOVED.forEach(name => {
    const a = 'path.join(ROOT, "' + name + '")';
    if (text.indexOf(a) >= 0) { text = text.split(a).join('path.join(__dirname, "' + name + '")'); hits++; }
  });
  /* ★ 同一枚硬币的另一面：P4 的修复阶段把"当时还在根"的**数据名**（`*_fail.txt`、`market_latest.json`…）
   *   钉成了 ROOT；它们后来也进了 data/ ⇒ 按"在 data/ 里存在"的判据改回 DATA。 */
  fs.readdirSync(path.join(ROOT, "data")).filter(f => /\.(js|json|txt)$/.test(f)).forEach(name => {
    const a = 'path.join(ROOT, "' + name + '")';
    if (text.indexOf(a) >= 0) { text = text.split(a).join('path.join(DATA, "' + name + '")'); hits++; }
  });
  return { text: text, hits: hits };
};

files.forEach(rel => {
  const p = path.join(ROOT, rel);
  const before = fs.readFileSync(p, "utf8");
  const r = rewriteOutside(before);
  after[rel] = r.text;                       /* ★ 自证用**改写后**的文本（试运行也准） */
  if (!r.hits) return;
  totalHits += r.hits;
  log.push("  · " + rel + "：" + r.hits + " 处");
  if (APPLY) fs.writeFileSync(p, r.text, "utf8");
});

/* src/ 内部：两个根常量在上一级 */
let insideHits = 0;
fs.readdirSync(SRC_DIR).filter(f => /\.js$/.test(f)).forEach(f => {
  const p = path.join(SRC_DIR, f);
  const before = fs.readFileSync(p, "utf8");
  const r = rewriteInside(before);
  if (!r.hits) return;
  insideHits += r.hits;
  log.push("  · src/" + f + "：" + r.hits + " 处（根常量上移一级）");
  if (APPLY) fs.writeFileSync(p, r.text, "utf8");
});

/* 事后自证：src 之外还有没有"按根找已搬模块"的写法 */
files.forEach(rel => {
  const p = path.join(ROOT, rel);
  const text = after[rel] !== undefined ? after[rel] : fs.readFileSync(p, "utf8");
  const lines = text.split(/\r?\n/);
  MOVED.forEach(name => {
    const re = new RegExp('require\\((\\s*["\'])(\\.{1,2}/)(?!src/)' + esc(name) + '\\1', "g");
    let m;
    while ((m = re.exec(text))) {
      const ln = text.slice(0, m.index).split("\n").length;
      if (/^\s*(\*|\/\/|\/\*)/.test(lines[ln - 1] || "")) continue;
      leftovers.push(rel + ":" + ln + "  require(\"" + m[2] + name + "\")");
    }
    const re2 = new RegExp('path\\.join\\((DIR|ROOT|root|dir|REPO)\\s*,\\s*"' + esc(name) + '"', "g");
    while ((m = re2.exec(text))) {
      const ln = text.slice(0, m.index).split("\n").length;
      if (/^\s*(\*|\/\/|\/\*)/.test(lines[ln - 1] || "")) continue;
      leftovers.push(rel + ":" + ln + "  path.join(" + m[1] + ", \"" + name + "\")");
    }
  });
});

console.log("=== src/ 搬迁引用同步" + (APPLY ? "（执行）" : "（试运行）") + " ===");
console.log("src 之外：" + totalHits + " 处；src 内部根常量：" + insideHits + " 处");
console.log(log.join("\n"));
if (leftovers.length) {
  console.log("\n⚠ 事后自证发现漏网（" + leftovers.length + " 处）：");
  leftovers.slice(0, 25).forEach(l => console.log("   " + l));
  if (!APPLY) { /* 试运行时报出来，便于先补规则 */ }
  process.exit(1);
}
console.log("\n✓ 事后自证：src 之外已无按根目录引用已搬模块");
if (!APPLY) console.log("加 --apply 才会写回。");
