const fs = require("fs");
const srcP = fs.readFileSync("presets.js", "utf8");
const srcF = fs.readFileSync("fin_data.js", "utf8");
const srcH = fs.readFileSync("h1_data.js", "utf8");
const all = srcP + "\n" + srcF + "\n" + srcH + "\n" + `
/* ---------- 全库质量体检 ---------- */
const QUAL = require("../../src/core/quality.js");
// H1 合并进 FIN（与看板逻辑一致）
if (typeof H1 !== "undefined") Object.keys(H1).forEach(c => { if (FIN[c]) { FIN[c].h1 = H1[c].h1; FIN[c].h1note = H1[c].h1note; } });

console.log("========== 全库质量体检（按 22 套预设） ==========\\n");
const dist = {};
const dList = {}; // code -> {name, presets:[]}
const aList = {};
let total = 0, totalFin = 0;
for (const k of Object.keys(PRESETS)) {
  const t = PRESETS[k];
  const d = { A: 0, B: 0, C: 0, D: 0, "?": 0 };
  for (const s of t.stocks) {
    const f = FIN[s.code];
    const g = QUAL.grade(f);
    total++;
    if (f) totalFin++;
    d[g.grade] = (d[g.grade] || 0) + 1;
    if (g.grade === "D") {
      if (!dList[s.code]) dList[s.code] = { name: s.name, presets: [] };
      dList[s.code].presets.push(k + "[" + s.seg + "]");
    }
    if (g.grade === "A" && f) {
      if (!aList[s.code]) aList[s.code] = { name: s.name, presets: [] };
      aList[s.code].presets.push(k);
    }
  }
  dist[k] = d;
  const pct = totalFin;
  console.log(k.padEnd(10), t.label.padEnd(15),
    "| A:" + String(d.A).padStart(2), "B:" + String(d.B).padStart(2), "C:" + String(d.C).padStart(2),
    "D:" + String(d.D).padStart(2), "无数据:" + String(d["?"]).padStart(3), "| 评级覆盖:" + Math.round(d.A + d.B + d.C + d.D) + "/" + (d.A + d.B + d.C + d.D + d["?"]));
}
console.log("\\n========== D 级（风险）标的全库名单 ==========");
const dCodes = Object.keys(dList).sort();
if (dCodes.length) {
  dCodes.forEach(c => {
    const it = dList[c];
    const f = FIN[c];
    const flags = QUAL.grade(f).flags.join("、");
    console.log("⚠️ " + it.name + "(" + c + ") | " + flags + " | 在:" + it.presets.join(" | "));
  });
} else { console.log("（无 D 级）"); }
console.log("\\n========== A 级（优质）标的全库名单（去重） ==========");
const aCodes = Object.keys(aList).sort();
if (aCodes.length) {
  aCodes.forEach(c => {
    const it = aList[c];
    console.log("✅ " + it.name + "(" + c + ") | " + it.presets.join("/"));
  });
} else { console.log("（无 A 级）"); }
console.log("\\n覆盖统计: 全库可见 " + total + " 只，有业绩数据可评级 " + totalFin + " 只（覆盖 " + Math.round(totalFin / total * 100) + "%）");
`;
eval(all);
