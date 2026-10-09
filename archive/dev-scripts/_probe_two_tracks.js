/* 一次性：核"短线榜 vs 中线榜"是不是同一份名单（只读，读 data/picks_data.js） */
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
const sb = {}; vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(ROOT, "data", "picks_data.js"), "utf8") + "; this.P = PICKS;", sb);
const P = sb.P;
["short", "mid"].forEach(k => {
  const t = P.tracks[k] && P.tracks[k].today;
  const picks = (t && t.picks) || [];
  console.log(k + "：date=" + (t && t.date) + " · n=" + picks.length + " · " +
    picks.map(p => p.code + "(" + Math.round(p.score * 10) / 10 + ",w" + p.weight + ")").join(" "));
});
const s = (P.tracks.short.today.picks || []).map(p => p.code);
const m = (P.tracks.mid.today.picks || []).map(p => p.code);
console.log("两榜代码完全相同？ " + (s.join() === m.join()));
console.log("交集 " + s.filter(c => m.indexOf(c) >= 0).length + " / 短线 " + s.length + " · 中线 " + m.length);
const mid = P.tracks.mid.today;
console.log("中线准入统计：候选 " + mid.midCandidates + " · 剔除 " + mid.midRejectedN +
  " · rule=" + mid.rule);
console.log("短线 rule=" + P.tracks.short.today.rule);
