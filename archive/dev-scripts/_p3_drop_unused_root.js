#!/usr/bin/env node
"use strict";
/* _p3_drop_unused_root.js —— 删掉"声明了 `ROOT` 却从未使用"的死导入（P3 lint 抓出来的）。
 *
 * 背景：P4 把数据搬进 `data/` 时，一批模块顶部统一加了
 *   const ROOT = require("../../data_root.js").ROOT;
 * 但它们的 `DIR` 语义随后改成数据目录，`ROOT` 就再没人用了。死导入不是"无害的整洁问题"：
 * ① 它让"这个模块到底往哪个根写"变得含糊（下一个人很容易顺手用 ROOT 拼一个路径，正好踩 P4 红线）；
 * ② `scripts/lint.js` 的 check_data_paths 因此无法收得足够紧。
 *
 * 判据（严格）：文件里 `\bROOT\b` 的出现**只有那一行声明**（不含注释计数），才删。
 * 用法：node archive/dev-scripts/_p3_drop_unused_root.js [--apply]
 */
const fs = require("fs");
const path = require("path");
const ROOT_DIR = path.join(__dirname, "..", "..");
const APPLY = process.argv.indexOf("--apply") >= 0;

const files = [];
function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".js")) files.push(p);
  }
}
walk(path.join(ROOT_DIR, "src"));

const DECL = /^\s*const ROOT = require\(["'][^"']*data_root\.js["']\)\.ROOT;.*$/;
let removed = 0;
for (const f of files) {
  const lines = fs.readFileSync(f, "utf8").split("\n");
  let declAt = -1, uses = 0;
  lines.forEach((l, i) => {
    const isComment = /^\s*(?:\*|\/\/)/.test(l);
    const n = (l.match(/\bROOT\b/g) || []).length;
    if (DECL.test(l)) { declAt = i; return; }
    if (!isComment && n) uses += n;
  });
  if (declAt < 0) continue;
  if (uses > 0) { console.log("  · 保留 " + path.relative(ROOT_DIR, f) + "（还有 " + uses + " 处使用）"); continue; }
  console.log((APPLY ? "  - 删除 " : "  - 将删除 ") + path.relative(ROOT_DIR, f) + " 的死导入 ROOT");
  removed++;
  if (APPLY) {
    lines.splice(declAt, 1);
    fs.writeFileSync(f, lines.join("\n"), "utf8");
  }
}
console.log((APPLY ? "✓ 已删除 " : "（dry-run）将删除 ") + removed + " 个死导入" + (APPLY ? "" : "，加 --apply 执行"));
