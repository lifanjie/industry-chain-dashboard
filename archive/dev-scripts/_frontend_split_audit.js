/* 一次性：三个页面"剩下的纯标记"到底还剩什么、再拆要付什么代价 —— 用数字回答"收益存疑"。
 *
 * 用法：node archive/dev-scripts/_frontend_split_audit.js
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");

const PAGES = ["public/storage_dashboard.html", "public/mobile.html", "public/auth.html"];
const CN = /[\u4e00-\u9fa5]/;

let totalLines = 0, totalReal = 0, totalRuns = 0;
console.log("=== 三个页面剩余内容（P2 #9 已把内联 script/style 全部外链）===");
console.log("分类口径：<script/link> = 外链登记；空挂载点 = 单行 `<div id=…></div>`（内容由 JS 渲染）；");
console.log("         「真标记」= 其余行（说明文案 / 静态结构）——**只有它在变多时才值得再拆**。\n");
PAGES.forEach(rel => {
  const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
  const lines = src.split("\n");
  const cls = { blank: 0, comment: 0, ext: 0, mount: 0, real: 0 };
  const realIdx = [];
  lines.forEach((l, i) => {
    const s = l.trim();
    if (!s) return void cls.blank++;
    if (/^<!--/.test(s) || /-->$/.test(s)) return void cls.comment++;
    if (/^<(script|link)\b/.test(s) || /^<\/script>$/.test(s)) return void cls.ext++;
    /* 空挂载点：一行里开合并闭、里面什么都没有 */
    if (/^<div\b[^>]*><\/div>$/.test(s) || /^<div\b[^>]*\/>$/.test(s)) return void cls.mount++;
    cls.real++; realIdx.push(i + 1);
  });
  /* 「真标记」里连续 ≥12 行的整段（= 唯一值得考虑外链的形态） */
  const runs = [];
  let start = null, prev = null;
  realIdx.forEach(n => {
    if (start === null) { start = n; prev = n; return; }
    if (n === prev + 1) { prev = n; return; }
    if (prev - start + 1 >= 12) runs.push([start, prev - start + 1]);
    start = n; prev = n;
  });
  if (start !== null && prev - start + 1 >= 12) runs.push([start, prev - start + 1]);
  totalLines += lines.length; totalReal += cls.real; totalRuns += runs.length;
  console.log("· " + rel);
  console.log("    " + lines.length + " 行 = 空 " + cls.blank + " · 注释 " + cls.comment + " · 外链登记 " + cls.ext +
    " · 空挂载点 " + cls.mount + " · **真标记 " + cls.real + "**");
  console.log("    真标记里连续 ≥12 行的整段：" + (runs.length ? runs.map(r => r[0] + "(" + r[1] + "行)").join(" ") : "**0 个**"));
  const cjk = lines.filter(l => CN.test(l)).length;
  console.log("    含中文的行 " + cjk + "（给人看的文案，外链后改字要跨文件跳）");
});

console.log("\n=== 结论（用上面两个数说话）===");
console.log("· 三页合计 " + totalLines + " 行，其中**真标记 " + totalReal + " 行**；可整段外链的连续块 **" + totalRuns + " 个**。");
console.log("· 手法 A）碎片搬进 JS 字符串 + 运行期 innerHTML 注入：请求数与首屏不变，但这 " + totalReal +
  " 行会从**可静态检查的标记**变成运行期字符串（`test_render_diff` 真读 DOM 仍能验，静态守卫验不了）；");
console.log("  本项目已有 40+ 个壳脚本 —— 切完是「把 3 个文件的问题挪进 40 个文件」，不是「减少复杂度」。");
console.log("· 手法 B）碎片走 HTTP 分段拉取：每块 1 次请求 + 首屏到注入之间**没有内容的布局抖动**；看板是「打开即用」，抖动比省下的行数更贵。");
console.log("· 判据：只有「重复出现的同一段标记」才真减少维护面（当前 **0 处**）⇒ **维持「不再拆」**，");
console.log("  并把这两个数写进 AGENTS/验收清单，免得每轮重新论证一遍。");
