#!/usr/bin/env node
/* =============================================================================
 * frontend_split.js — 前端拆分辅助工具（**留在仓库里，不要用完就删**）
 *
 * 教训：这个脚本被删过两次，每次拆下一个模块都要重写一遍。它承担的校验
 * （边界特征、目标不存在、移出后不残留定义）正是"内容丢失"事故的防线，
 * 属于项目资产，不属于一次性脚本。
 *
 * 子命令：
 *   deps  <起-止> [<起-止> ...]     拆前体检：列出区间引用但定义在区间外的顶层标识符
 *   extract <目标js> <说明> <首行锚点> <起-止> [...] [--allow-adjacent]
 *                                  安全提取：先全部校验 → 内存构造并自检 → 最后落盘
 *
 * 用法示例：
 *   node frontend_split.js deps 1285-1591 1592-1687
 *   node frontend_split.js extract render_table.js "表格渲染" "渲染 ==========" 1285-1591 1592-1687
 * ==========================================================================*/
"use strict";
const fs = require("fs");

const P = "public/storage_dashboard.html";
const EXT_FILES = ["presets.js", "quality.js", "fin_data.js", "h1_data.js", "character_data.js", "daily_bars.js",
  "alerts_core.js", "signals_core.js", "snapshot_health.js", "history_core.js", "us_data.js", "events_data.js",
  "public/js/ui_core.js", "public/js/market_data.js", "public/js/chart_view.js", "public/js/positions.js", "public/js/signals_view.js", "public/js/render_table.js"];

const parseRange = r => { const m = /^(\d+)-(\d+)$/.exec(r); if (!m) { console.error("✗ 区间格式错误：" + r); process.exit(2); } return { a: +m[1], b: +m[2] }; };
const topDefs = src => {
  const s = new Set();
  for (const m of src.matchAll(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm)) s.add(m[1]);
  for (const m of src.matchAll(/^(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gm)) s.add(m[1]);
  for (const m of src.matchAll(/^(?:const|let|var)\s+[^\n=,]*,\s*([A-Za-z_$][\w$]*)\s*=/gm)) s.add(m[1]);
  return s;
};

const cmd = process.argv[2];

/* ---------------- deps ---------------- */
if (cmd === "deps") {
  const ranges = process.argv.slice(3).map(parseRange);
  const L = fs.readFileSync(P, "utf8").split(/\r?\n/);
  const inR = new Set();
  ranges.forEach(s => { for (let i = s.a; i <= s.b; i++) inR.add(i); });
  const block = [...inR].sort((x, y) => x - y).map(n => L[n - 1]).join("\n");
  const rest = L.filter((_, i) => !inR.has(i + 1)).join("\n");
  const inDefs = topDefs(block);
  const other = topDefs(rest);
  const ext = new Set();
  EXT_FILES.forEach(f => { if (fs.existsSync(f)) topDefs(fs.readFileSync(f, "utf8")).forEach(n => ext.add(n)); });
  const idents = new Set([...block.matchAll(/([A-Za-z_$][\w$]*)/g)].map(m => m[1]));
  const used = [...idents].filter(n => !inDefs.has(n));
  console.log("区间 " + ranges.map(s => s.a + "-" + s.b).join(", ") + "（" + inR.size + " 行）");
  console.log("\n区间内顶层定义(" + inDefs.size + "): " + [...inDefs].sort().join(", "));
  console.log("\n▶ 依赖本文件其它顶层(" + used.filter(n => other.has(n)).length + "):");
  console.log("   " + used.filter(n => other.has(n)).sort().join(", "));
  console.log("\n▶ 依赖数据/库文件(" + used.filter(n => ext.has(n)).length + "): " + used.filter(n => ext.has(n)).sort().join(", "));
  process.exit(0);
}

/* ---------------- extract ---------------- */
if (cmd === "extract") {
  const argv = process.argv.slice(3);
  const ALLOW_ADJ = argv.includes("--allow-adjacent");
  const pos = argv.filter(x => x !== "--allow-adjacent");
  const [out, note, headAnchor, ...rangeStrs] = pos;
  /* 工程化 P3：只给文件名时默认写进 public/js/（前端脚本的家） */
  const OUT = out.indexOf("/") >= 0 ? out : "public/js/" + out;
  if (!out || !headAnchor || !rangeStrs.length) {
    console.error('用法: node frontend_split.js extract <目标js> <说明> <首行锚点> <起-止> [...] [--allow-adjacent]'); process.exit(2);
  }
  const lines = fs.readFileSync(P, "utf8").split(/\r?\n/);
  const spans = rangeStrs.map(parseRange).sort((x, y) => x.a - y.a);

  /* 1. 前置校验 */
  spans.forEach((s, i) => {
    if (s.a < 1 || s.b > lines.length || s.a > s.b) { console.error("✗ 区间越界：" + s.a + "-" + s.b + "（文件 " + lines.length + " 行）"); process.exit(2); }
    const after = lines[s.b] || "";
    if (!ALLOW_ADJ && after.trim() !== "" && !/^\s*\/\*/.test(after)) {
      console.error("✗ 区间 " + s.a + "-" + s.b + " 末行的下一行既非空行也非注释开头：" + after.slice(0, 70));
      console.error("  若确实要一起搬走相邻函数，请显式加 --allow-adjacent");
      process.exit(2);
    }
    if (i > 0 && s.a <= spans[i - 1].b) { console.error("✗ 区间重叠"); process.exit(2); }
  });
  if (lines[spans[0].a - 1].indexOf(headAnchor) < 0) {
    console.error("✗ 首行不含锚点「" + headAnchor + "」：实际 = " + lines[spans[0].a - 1].slice(0, 80)); process.exit(2);
  }
  if (fs.existsSync(OUT)) { console.error("✗ 目标文件已存在：" + OUT); process.exit(2); }

  /* 2. 内存构造 + 自检 */
  const newJs = spans.map(s => lines.slice(s.a - 1, s.b).join("\n")).join("\n\n") + "\n";
  try { new Function(newJs); } catch (e) { console.error("✗ 目标文件语法不通过：" + e.message); process.exit(2); }
  const marker = [
    "/* ========== 以下内容已拆分到 " + OUT + " ========== */",
    "/* " + (note || "") + " 修改请去 " + OUT + "，不要在这里补回（会造成重复定义）。 */"
  ].join("\n");
  let arr = lines.slice();
  for (let i = spans.length - 1; i >= 0; i--) {
    const s = spans[i];
    arr = arr.slice(0, s.a - 1).concat(i === 0 ? [marker] : [], arr.slice(s.b));
  }
  const newHtml = arr.join("\n");
  const moved = topDefs(newJs);
  const still = [...moved].filter(n => new RegExp("^(?:async\\s+)?function\\s+" + n + "\\b", "m").test(newHtml));
  if (still.length) { console.error("✗ 这些函数在 HTML 里仍有定义（未移出）：" + still.join(", ")); process.exit(2); }
  console.log("前置校验通过：" + spans.length + " 段 " + spans.map(s => s.a + "-" + s.b).join(", "));
  console.log("内存自检通过：目标 " + newJs.split("\n").length + " 行 / 移出顶层定义 " + moved.size + " 个；HTML " + lines.length + " → " + newHtml.split("\n").length + " 行");

  /* 3. 落盘 */
  fs.writeFileSync(OUT, newJs, "utf8");
  fs.writeFileSync(P, newHtml, "utf8");
  console.log("已写入 " + OUT + " 与 " + P);
  process.exit(0);
}

console.error("用法:\n  node frontend_split.js deps <起-止> [...]\n  node frontend_split.js extract <目标js> <说明> <首行锚点> <起-止> [...] [--allow-adjacent]");
process.exit(2);
