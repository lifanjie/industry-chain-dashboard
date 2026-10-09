/* 一次性：验证 pkChainTxt 的变形（把 picks_side_view 里那个函数原样取出跑一遍）+ 侧别包带 preset（只读） */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
/* 1) 取 presets（页面里的全局 PRESETS） */
const sb = {}; vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(ROOT, "data", "presets.js"), "utf8") + "\n; this.PRESETS = PRESETS;", sb);
const PRESETS = sb.PRESETS;
/* 2) 从 picks_side_view.js 里把 pkChainTxt 的源码取出来（保证验的是真实现，不是抄一份） */
const src = fs.readFileSync(path.join(ROOT, "public", "js", "picks_side_view.js"), "utf8");
const m = /function pkChainTxt\(r\) \{[\s\S]*?\n\}/.exec(src);
if (!m) { console.log("**没抓到 pkChainTxt**（判据要跟着改）"); process.exit(1); }
const pkChainTxt = new Function("PRESETS", m[0] + "; return pkChainTxt;")(PRESETS);
console.log("链名变形（真实现）：");
["storage", "ai", "robot", "monitor", "semi", "chips", "fusion"].forEach(k => {
  console.log("  " + k.padEnd(9) + " label=" + JSON.stringify(PRESETS[k].label).padEnd(26) + " ⇒ 显示 " + JSON.stringify(pkChainTxt({ preset: k })));
});
console.log("  缺 preset  ⇒ " + JSON.stringify(pkChainTxt({})));
console.log("  未知 key  ⇒ " + JSON.stringify(pkChainTxt({ preset: "nope" })));
/* 3) 侧别包三张表的行是否都带 preset */
const W = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "leftside_watch.json"), "utf8"));
[["turns", "🌅左侧预挂单"], ["pool", "🌅②观察池"], ["rightSide", "🚀右侧强势回踩"]].forEach(([k, label]) => {
  const rows = W[k] || [];
  const withP = rows.filter(r => r.preset).length;
  console.log(label.padEnd(16) + " " + withP + "/" + rows.length + " 行带 preset" + (withP === rows.length ? " ✓" : " **有缺**"));
});
