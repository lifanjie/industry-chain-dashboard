#!/usr/bin/env node
"use strict";
/* _p2_fix_dashsrc.js —— P2 #9 收尾：把"只读页面 HTML 找 JS 内容"的断言改成读**合并源**。
 *
 * 背景：三个页面的内联 `<script>` 已全部外链化，于是 17 条静态断言（字号/高对比/浅色主题/健康横幅/徽章…）
 * 在纯 HTML 里再也找不到函数与常量。`test_dashboard.js` 顶部已新增
 * `DASH_SRC / MOB_SRC / AUTH_SRC`（页面标记 + 它加载的前端脚本），这里把那几处局部变量换成它。
 * 只动"搜 JS 内容"的断言；**搜标记结构**的仍读页面本体（负向断言 `!/id="x"/` 不能被脚本内容污染）。
 *
 * 用法：node archive/dev-scripts/_p2_fix_dashsrc.js [--apply]
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const APPLY = process.argv.indexOf("--apply") >= 0;
const FILE = path.join(ROOT, "test", "test_dashboard.js");

const REPS = [
  ['  const src = fs.readFileSync(PUB("storage_dashboard.html"), "utf8");', '  const src = DASH_SRC;'],
  ['  const mobile = fs.readFileSync(PUB("mobile.html"), "utf8");', '  const mobile = MOB_SRC;'],
  ['  const dash = fs.readFileSync(PUB("storage_dashboard.html"), "utf8");', '  const dash = DASH_SRC;'],
  ['  const mob = fs.readFileSync(PUB("mobile.html"), "utf8");', '  const mob = MOB_SRC;'],
  ['  const acc = ["storage_dashboard.html", "mobile.html", "auth.html"].map(f => fs.readFileSync(PUB(f), "utf8"));',
    '  const acc = [DASH_SRC, MOB_SRC, AUTH_SRC];   /* 焦点/动效样式在页面里；脚本内容一并带上不影响这两条 */'],
  ['  const dashSrc = fs.readFileSync(PUB("storage_dashboard.html"), "utf8");', '  const dashSrc = DASH_SRC;'],
  /* 从页面 HTML 里"抠出某个函数体再 new Function 跑"的三处：函数已搬进外链脚本 ⇒ 改读合并源。 */
  ['const mm = html.match(new RegExp("function " + n', 'const mm = DASH_SRC.match(new RegExp("function " + n'],
  ['const m = html.match(new RegExp("function " + n', 'const m = DASH_SRC.match(new RegExp("function " + n'],
  ['  const th = ["storage_dashboard.html", "mobile.html", "auth.html"].map(f => fs.readFileSync(PUB(f), "utf8"));',
    '  const th = [DASH_SRC, MOB_SRC, AUTH_SRC];   /* P2 #9：开关逻辑已外链化 ⇒ 读合并源 */'],
  ['  const mob2 = fs.readFileSync(PUB("mobile.html"), "utf8");', '  const mob2 = MOB_SRC;'],
  ['  const mobNow = fs.readFileSync(PUB("mobile.html"), "utf8");', '  const mobNow = MOB_SRC;']
];

let text = fs.readFileSync(FILE, "utf8");
let hit = 0;
for (const [from, to] of REPS) {
  if (text.indexOf(from) < 0) { console.log("· 未命中（可能已改过）：" + from.trim().slice(0, 60)); continue; }
  text = text.split(from).join(to);
  hit++;
  console.log("✓ 替换：" + from.trim().slice(0, 70));
}
console.log((APPLY ? "已替换 " : "（dry-run）将替换 ") + hit + " 处" + (APPLY ? "" : "，加 --apply 执行"));
if (APPLY && hit) fs.writeFileSync(FILE, text, "utf8");
