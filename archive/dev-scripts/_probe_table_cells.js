/* 一次性：查 picks_view.js 里两张表的"表头 vs 表体"格数，并与 git HEAD 对照（只读） */
"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process");
const ROOT = path.join(__dirname, "..", "..");
const countTH = s => (s.match(/<th>/g) || []).length;
const countTD = s => (s.match(/<td/g) || []).length;

const cur = fs.readFileSync(path.join(ROOT, "public", "js", "picks_view.js"), "utf8").split("\n");
const head = cp.execSync("git show HEAD:public/js/picks_view.js", { cwd: ROOT, encoding: "utf8" }).split("\n");

function audit(lines, tag) {
  console.log("── " + tag);
  lines.forEach((l, i) => {
    if (!/<th>/.test(l)) return;
    /* 表头行 + 紧随其后的 6 行里找表体 */
    const th = countTH(l);
    const near = lines.slice(i, i + 14).join("\n");
    console.log("  第 " + (i + 1) + " 行：th=" + th + " · 该段内 td=" + countTD(near) + " · " + l.trim().slice(0, 80));
  });
}
audit(head, "git HEAD（部署版）");
audit(cur, "当前工作区");
/* 连榜档位表：表头是动态拼的，单独算 */
function dyn(lines, tag) {
  const i = lines.findIndex(l => /连榜档位/.test(l) && /<th>/.test(l));
  if (i < 0) { console.log("── " + tag + "：找不到连榜档位表"); return; }
  const hdr = lines.slice(i, i + 3).join("\n");
  const body = lines.slice(i + 3, i + 6).join("\n");
  console.log("── " + tag + " 连榜档位表：表头 th=" + countTH(hdr) + "（前导列 1 + ths.length + 结论 1）；表体一行 td=" + countTD(body.split("\n")[0] || ""));
}
dyn(head, "git HEAD");
dyn(cur, "当前");
