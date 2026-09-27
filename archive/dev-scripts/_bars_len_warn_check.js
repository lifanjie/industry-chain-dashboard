/* 一次性（但可反复跑）：验证 bars_fetch 新加的"返回少于请求"可见化 —— 三种情形必须是三种结论。
 *
 * 为什么必须单测这条：抓取链里唯一"常年能被验证"的分支就是它（其余分支要真联网/真数据）。
 * 判定逻辑是纯函数 `lenReport(stat, need, capOf)`，所以可以在这里把三种情形都摆出来对拍。
 *
 * 用法：node archive/dev-scripts/_bars_len_warn_check.js
 */
const path = require("path");
const B = require(path.resolve(__dirname, "..", "..", "src", "fetch", "bars_len.js"));

let bad = 0;
const ck = (label, cond, extra) => { console.log((cond ? "✓ " : "✗ ") + label + (extra ? " ｜ " + extra : "")); if (!cond) bad++; };
const empty = () => B.stat();
const mk = (pairs, need) => { const s = B.stat(); pairs.forEach(([c, n]) => B.note(s, c, n, need)); return s; };
const rep = (pairs, need) => B.report({ tencent: mk(pairs, need), sina: B.stat() }, need, { tencent: B.TX_CAP });

console.log("=== bars_fetch「返回少于请求」三种情形 ===");
console.log("（腾讯源端硬顶 TX_CAP=" + B.TX_CAP + "；默认 NEED 见 --days，当前 1300）\n");

const A = rep([["600000", 640], ["000001", 641], ["600519", 640]], 1300);
console.log("A) 默认 --days 1300（高于源端硬顶）");
A.lines.forEach(l => console.log("   提示  " + l));
A.warnings.forEach(l => console.log("   ⚠告警 " + l));
ck("A：少给但**已知上限** ⇒ 只提示、不告警、summary 标 knownCap",
  A.lines.length === 1 && A.warnings.length === 0 && A.summary.tencent.knownCap === true &&
  A.summary.tencent.short === 3 && A.summary.tencent.min === 640 && A.summary.tencent.max === 641,
  JSON.stringify(A.summary.tencent));

const Bc = rep([["600000", 210], ["000001", 210]], 210);
console.log("\nB) --days 210（在源端上限内、足量）");
Bc.lines.forEach(l => console.log("   提示  " + l));
Bc.warnings.forEach(l => console.log("   ⚠告警 " + l));
ck("B：足量 ⇒ 一行「全部足量」、零告警、short=0",
  Bc.lines.length === 1 && Bc.warnings.length === 0 && /全部足量/.test(Bc.lines[0]) && Bc.summary.tencent.short === 0,
  Bc.lines[0]);

const C = rep([["600000", 210], ["000001", 88], ["600519", 210]], 210);
console.log("\nC) --days 210（在源端上限内、却有 1 只少给）");
C.lines.forEach(l => console.log("   提示  " + l));
C.warnings.forEach(l => console.log("   ⚠告警 " + l));
ck("C：上限内却少给 ⇒ **真告警**（⚠️ + 点名截断/限流 + 附例 code:len）",
  C.lines.length === 0 && C.warnings.length === 1 && /⚠️/.test(C.warnings[0]) && /截断\/限流/.test(C.warnings[0]) &&
  /000001:88/.test(C.warnings[0]) && C.summary.tencent.knownCap === false,
  C.warnings[0]);

ck("示例最多 3 个（792 只不会把日志冲垮）", (() => { const s = mk([["a", 1], ["b", 2], ["c", 3], ["d", 4]], 9); return s.eg.length === 3 && s.eg[0] === "a:1"; })());
ck("两个源都没数据 ⇒ 一行都不打", B.report({ tencent: empty(), sina: empty() }, 1300, {}).lines.length === 0);
ck("新浪（上限未知）少给 ⇒ 也算真告警", (() => {
  const r = B.report({ tencent: empty(), sina: mk([["600000", 300]], 1300) }, 1300, { tencent: B.TX_CAP });
  return r.warnings.length === 1 && /未知/.test(r.warnings[0]);
})());

console.log(bad ? "\n✗ 失败 " + bad + " 项" : "\n✓ 全部通过（6 项：已知上限提示 / 足量 / 上限内少给告警 / 示例截断 / 空源 / 新浪未知上限）");
process.exit(bad ? 1 : 0);
