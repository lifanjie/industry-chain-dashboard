/* 一次性（P2 #7 第 7 步）：因子模块切分前的**事实核查**（只读）。
 * 用法：node archive/dev-scripts/_p2_facts_factors.js
 *
 * 回答三个问题（决定 picks_factors.js 的切口与注入协议）：
 *   ① 组内四个函数之间有没有互相调用？（组内调用若走 raw 版本，memo 命中会少但没有语义变化）
 *   ② `IC_FACTORS` 除组内之外还有谁引用？（能一起搬走就不用注入）
 *   ③ 组内引用的 ③（statsOf / fitOLS / SCREEN / CFG / IC_FACTORS）各自从哪来、能否直接 require。
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const SRC = fs.readFileSync(path.join(ROOT, "src", "core", "picks_core.js"), "utf8");
const lines = SRC.split("\n");

/* 顶层声明行号（与 picks_split_plan 同口径） */
const decls = [];
lines.forEach((l, i) => {
  const m = l.match(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)|^(?:const|let|var)\s+([A-Za-z_$][\w$]*)/);
  if (m) decls.push({ name: m[1] || m[2], line: i + 1 });
});
const spanOf = name => {
  const i = decls.findIndex(d => d.name === name);
  if (i < 0) return null;
  const start = decls[i].line, end = (i + 1 < decls.length ? decls[i + 1].line : lines.length + 1) - 1;
  return { start, end, text: lines.slice(start - 1, end).join("\n") };
};

const GROUP = ["factorIC", "compositeIC", "charCheck", "extraFactors"];
const strip = t => t.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/[^\n]*/g, " ").replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, '""');

console.log("=== ① 组内互相调用 ===");
GROUP.forEach(a => {
  const sp = spanOf(a);
  if (!sp) { console.log("  " + a + "：找不到声明"); return; }
  const body = strip(sp.text);
  const calls = GROUP.filter(b => b !== a && new RegExp("\\b" + b + "\\s*\\(").test(body));
  console.log("  " + a + "（行 " + sp.start + "-" + sp.end + "，" + (sp.end - sp.start + 1) + " 行）→ 调用组内：" + (calls.join(", ") || "无"));
});

console.log("\n=== ② IC_FACTORS 的全部引用点（含注释） ===");
lines.forEach((l, i) => { if (/\bIC_FACTORS\b/.test(l)) console.log("  " + (i + 1) + ": " + l.trim().slice(0, 120)); });

console.log("\n=== ③ 组内引用的外部符号来源 ===");
["statsOf", "fitOLS", "SCREEN", "CFG", "verdictIC", "charAt", "panelDays"].forEach(n => {
  lines.forEach((l, i) => {
    if (new RegExp("^(?:const|let|var)\\s+.*\\b" + n + "\\b\\s*=").test(l) || new RegExp("^function\\s+" + n + "\\b").test(l)) {
      console.log("  " + n + "  ←  行 " + (i + 1) + ": " + l.trim().slice(0, 110));
    }
  });
});

console.log("\n=== ④ 组内各函数引用到的组外顶层函数（逐个核对 ②=3 是否可信） ===");
const topNames = decls.map(d => d.name).filter(n => /^[A-Za-z_$]/.test(n));
GROUP.forEach(a => {
  const sp = spanOf(a);
  const body = strip(sp.text);
  const used = topNames.filter(b => b !== a && GROUP.indexOf(b) < 0 && new RegExp("\\b" + b + "\\s*\\(").test(body));
  console.log("  " + a + " → " + (used.join(", ") || "无"));
});
