/* 一次性扫描：最近一个交易日「缩量回调 + 趋势未破 + 低位 + 质量A/B」候选，
 * 并按流通市值（capYi / sizeBand）分组 —— 用于检验「缩量行情不选大市值」这条风格偏好。
 * 开发期脚本，不进部署包。用法：node _scan_pullback.js [--cap 200] [--top 20]
 * 口径：只读，不改任何生产文件。 */
"use strict";
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
const path = require("path");
const DIR = path.resolve(__dirname, "../..");
const PC = require("../../src/core/picks_core.js");

const args = process.argv.slice(2);
const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
const CAP = gi("--cap", 0);          // 0 = 不过滤
const TOP = gi("--top", 20);

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error("buildCtx 失败: " + ctx.error); process.exit(1); }
const dayIdx = ctx.n - 1;
PC.segFor(ctx, dayIdx);
const ymd = ctx.ymdOf ? ctx.ymdOf(dayIdx) : "?";
console.log("最新交易日 dayIdx=" + dayIdx + "  " + ymd + "  池 " + ctx.stocks.length + " 只");
console.log("量能状态: " + JSON.stringify((PC.volumeStates(ctx) || {}).last || PC.volumeStates(ctx) || null).slice(0, 200));

const sub = Object.assign({}, ctx, { segByDay: ctx.segCache });
const all = [];
ctx.stocks.forEach(st => {
  const code = st.code;
  const m = PC.scoreAt(sub, code, dayIdx, { live: false });
  if (!m) return;
  const bb = PC.loadBars ? null : null;
  const b = ctx.bars[code];
  let chg1 = null;
  if (b && b.c && b.c.length >= 2) {
    const n = b.c.length;
    if (b.c[n - 2] > 0 && b.c[n - 1] != null) chg1 = (b.c[n - 1] / b.c[n - 2] - 1) * 100;
  }
  m.name = st.name; m.seg = st.seg; m.chg1 = chg1;
  m.lockedUp = PC.lockedAt(ctx.bars, code, dayIdx, "up");
  m.char = (ctx.char || {})[code] || {};
  all.push(m);
});

const g = all.map(m => PC.gatesOf(m, { live: false }));
const byBand = { 小盘: 0, 中盘: 0, 大盘: 0, "?": 0 };
all.forEach(m => { byBand[m.sizeBand || "?"] = (byBand[m.sizeBand || "?"] || 0) + 1; });
const caps = all.map(m => m.capYi).filter(v => v != null && v > 0).sort((a, b) => a - b);
const q = p => caps.length ? caps[Math.min(caps.length - 1, Math.floor(caps.length * p))] : null;
console.log("\n流通市值分布（亿）: p10=" + q(.1).toFixed(0) + " p25=" + q(.25).toFixed(0) +
  " p50=" + q(.5).toFixed(0) + " p75=" + q(.75).toFixed(0) + " p90=" + q(.9).toFixed(0));
console.log("盘子档位（全池）: " + JSON.stringify(byBand));

/* —— 筛选：缩量回调 + 趋势未破 + 低位 + 质量A/B + 门槛通过 —— */
const cand = [];
all.forEach((m, i) => {
  if (!g[i].pass) return;
  if (m.chg1 == null || m.chg1 >= 0) return;                 // 当日下跌
  if (m.aboveMa20 !== true) return;                          // 趋势未破
  if (m.chg20 == null || m.chg20 <= 0) return;               // 20日仍为正
  if (m.volRatio == null || m.volRatio >= 1) return;         // 缩量
  if (m.posPct == null || m.posPct > 50) return;             // 低位
  if (m.grade !== "A" && m.grade !== "B") return;            // 质量
  if (CAP > 0 && (m.capYi == null || m.capYi > CAP)) return; // 市值上限
  cand.push(m);
});

const Cs = (ctx.char || {});
cand.forEach(m => { const c = Cs[m.code] || {}; m.sigma = c.sigma == null ? null : c.sigma; });
cand.sort((a, b) => (b.score - a.score) || ((b.sigma || 0) - (a.sigma || 0)) || (a.capYi - b.capYi));

console.log("\n命中 " + cand.length + " 只" + (CAP > 0 ? "（流通 ≤ " + CAP + "亿）" : "（未限市值）"));
console.log("代码    名称        环节/预设      分数   位置  量比  20日   当日   流通(亿) 成交(亿) 档位  σ    质量");
cand.slice(0, TOP).forEach(m => {
  console.log([
    m.code,
    (m.name || "").padEnd(6, "　").slice(0, 6),
    String(m.seg || m.preset || "?").padEnd(10, " ").slice(0, 10),
    (m.score).toFixed(1).padStart(5),
    (m.posPct == null ? "—" : m.posPct.toFixed(0)).padStart(5),
    (m.volRatio == null ? "—" : m.volRatio.toFixed(2)).padStart(5),
    ((m.chg20 > 0 ? "+" : "") + m.chg20.toFixed(1) + "%").padStart(7),
    ((m.chg1 > 0 ? "+" : "") + m.chg1.toFixed(2) + "%").padStart(7),
    (m.capYi == null ? "—" : m.capYi.toFixed(0)).padStart(8),
    (m.amountYi == null ? "—" : m.amountYi.toFixed(1)).padStart(8),
    (m.sizeBand || "—").padStart(4),
    (m.sigma == null ? "—" : m.sigma.toFixed(2)).padStart(5),
    m.grade
  ].join(" "));
});

const b2 = { 小盘: 0, 中盘: 0, 大盘: 0, "?": 0 };
cand.forEach(m => { b2[m.sizeBand || "?"]++; });
console.log("\n命中档位分布: " + JSON.stringify(b2));
if (CAP > 0) console.log("（提示：不加 --cap 时的命中总数见下一次运行）");
