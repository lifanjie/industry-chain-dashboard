/* 一次性：对比 sectors_data.js 与它的 .bak，判断本次重跑是否造成降级。
 * 只读。用法：node _cmp_sectors.js */
"use strict";
const fs = require("fs"), vm = require("vm"), path = require("path");
const DIR = path.resolve(__dirname, "../..");
function load(f) {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DIR, f), "utf8") +
    ";this.S=(typeof SECTORS!=='undefined'?SECTORS:null);this.M=(typeof SECTORS_META!=='undefined'?SECTORS_META:null);", sb);
  return { S: sb.S || {}, M: sb.M };
}
[["sectors_data.js", "当前"], ["sectors_data.js.bak", "备份 09-15"]].forEach(([f, tag]) => {
  if (!fs.existsSync(path.join(DIR, f))) { console.log(tag + " 不存在"); return; }
  const { S, M } = load(f);
  const sz = fs.statSync(path.join(DIR, f)).size;
  console.log("--- " + tag + "（" + f + "，" + Math.round(sz / 1024) + " KB）");
  console.log("    META: " + JSON.stringify(M));
  console.log("    顶层键: " + Object.keys(S).join(", "));
  console.log("    boards: " + (S.boards ? ("industry=" + (S.boards.industry || []).length + " concept=" + (S.boards.concept || []).length) : "null"));
  console.log("    chainMatch: " + (S.chainMatch ? Object.keys(S.chainMatch).length + " 条" : "null"));
  console.log("    margin: date=" + (S.margin && S.margin.date) + " top=" + ((S.margin && S.margin.top) || []).length +
    " bottom=" + ((S.margin && S.margin.bottom) || []).length + " crowded=" + ((S.margin && S.margin.crowded) || []).length);
  console.log("    north: " + (S.north ? "有" : "null"));
  console.log("    heat: " + JSON.stringify(S.heat || null));
});
