/* 一次性：对比 picks_view.js 的主表（短线/中线）在 HEAD 与当前工作区的表头/行结构（只读） */
"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process");
const ROOT = path.join(__dirname, "..", "..");
const pull = (src, tag) => {
  const L = src.split("\n");
  const i = L.findIndex(l => /<th>#<\/th><th>名称<\/th><th>今日涨跌<\/th>/.test(l));
  console.log("── " + tag + "：主表头在第 " + (i + 1) + " 行");
  if (i < 0) return;
  console.log("   表头：" + L[i].replace(/.*<table>/, "").trim().slice(0, 140));
  const rows = L.slice(i + 1, i + 20).filter(l => /h \+= "<tr>|<tr><td/.test(l));
  const cnt = (s, t) => (s.match(new RegExp("<" + t + "[ >]", "g")) || []).length;
  console.log("   行块 td 数：" + cnt(rows.join("\n"), "td") + "（每条 <tr> 里）");
};
pull(cp.execSync("git show HEAD:public/js/picks_view.js", { cwd: ROOT, encoding: "utf8" }), "HEAD（部署版 v134）");
pull(fs.readFileSync(path.join(ROOT, "public", "js", "picks_view.js"), "utf8"), "当前工作区");
/* 顺带看：侧别表在 HEAD 与当前 的表头（确认我改对了） */
const side = (src, tag) => {
  const L = src.split("\n");
  const hits = L.filter(l => /<th>代码<\/th><th>名称<\/th>/.test(l));
  console.log("── " + tag + "：侧别表头 " + hits.length + " 处");
  hits.forEach(h => console.log("   " + h.replace(/.*<table>/, "").trim().slice(0, 150)));
};
side(cp.execSync("git show HEAD:public/js/picks_side_view.js", { cwd: ROOT, encoding: "utf8" }), "HEAD 侧别");
side(fs.readFileSync(path.join(ROOT, "public", "js", "picks_side_view.js"), "utf8"), "当前 侧别");
