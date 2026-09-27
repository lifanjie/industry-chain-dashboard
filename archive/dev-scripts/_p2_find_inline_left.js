/* 一次性：找出合并源里"剥注释后仍然存在"的内联 on* 到底在哪（lint ⑤ 的判据，P2 #9 收尾核查）。
 * 用法：node archive/dev-scripts/_p2_find_inline_left.js
 */
const fs = require("fs");
const path = require("path");
const F = require("../../test/_frontend_source.js");
const ROOT = path.resolve(__dirname, "..", "..");

const HITS = /\son[a-z]+\s*=\s*["']/g;
function scan(label, text) {
  const stripped = F.stripComments(text);
  let m, n = 0;
  HITS.lastIndex = 0;
  while ((m = HITS.exec(stripped))) {
    n++;
    const line = stripped.slice(0, m.index).split("\n").length;
    const seg = stripped.slice(Math.max(0, m.index - 90), m.index + 60).replace(/\n/g, "⏎");
    console.log("  [" + label + "] 行 " + line + "：" + seg);
  }
  return n;
}
let total = 0;
[["DESKTOP", F.DESKTOP_JS], ["MOBILE", F.MOBILE_JS], ["AUTH", F.AUTH_JS]].forEach(([k, list]) => {
  list.forEach(f => {
    const p = F.PUB(f);
    if (!fs.existsSync(p)) return;
    const n = scan(k + "/" + f, fs.readFileSync(p, "utf8"));
    total += n;
  });
});
["public/storage_dashboard.html", "public/mobile.html", "public/auth.html"].forEach(r => {
  const p = path.join(ROOT, r);
  if (fs.existsSync(p)) total += scan(r, fs.readFileSync(p, "utf8"));
});
console.log("\n剥注释后仍匹配的内联 on*：" + total + " 处");
