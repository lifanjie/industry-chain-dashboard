const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
const path = require("path");   /* [工程化] 搬迁后自动补：用 path.resolve 定位项目根 */
/* 一次性：在「昨日回调 + 小中盘 + 质量A/B」的候选里，按**项目自有的弹性口径**排前 10。
 *
 * 弹性口径与 screen_today.js 完全一致（池内**分位数排名**，不是绝对值）：
 *   0.18·涨停基因(lu) + 0.12·异动(big) + 0.16·波动率σ + 0.10·振幅(amp)
 *   + 0.16·30日股性(s30) + 0.13·盘子小(fcap 反向) + 0.15·20cm
 * 数据来自 character_data.js（ctx.char）与快照流通市值。
 * 排名池 = 过硬性门槛且质量≠D 的全体（与 screen_today 的"可用池内排名"同义）。
 *
 * 用法：node _scan_elastic.js [--cap 300] [--top 10] [--all]
 *   --all  不要求"昨日回调"，在全池里挑弹性最大的（对照）
 * 只读，不写文件。 */
"use strict";
const PC = require("../../src/core/picks_core.js");
const DIR = path.resolve(__dirname, "../..");
const args = process.argv.slice(2);
const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
const CAP = gi("--cap", 300);
const TOP = gi("--top", 10);
const ALL = args.indexOf("--all") >= 0;
const TIGHT = args.indexOf("--tight") >= 0;   // 再叠加"缩量 + 低位"两条（回到上一版的候选宇宙）

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error(ctx.error); process.exit(1); }
const dayIdx = ctx.n - 1;
PC.segFor(ctx, dayIdx);
const sub = Object.assign({}, ctx, { segByDay: ctx.segCache });
console.log("最新交易日 " + ctx.ymdOf(dayIdx) + " · 池 " + ctx.stocks.length + " 只 · 市值上限 " +
  (CAP > 0 ? CAP + "亿" : "不限") + (ALL ? " · 不要求回调" : " · 只取昨日回调"));

/* ---------- 1. 全池逐股取分 + 硬性剔除，得到"可用池" ---------- */
const rows = [];
ctx.stocks.forEach(st => {
  const code = st.code;
  const m = PC.scoreAt(sub, code, dayIdx, { live: false });
  if (!m) return;
  const b = ctx.bars[code];
  if (!b || !Array.isArray(b.c)) return;
  const c = b.c, nc = c.length;
  m.name = st.name; m.seg = st.seg; m.preset = st.preset;
  m.chg1 = (nc >= 2 && c[nc - 2] > 0 && c[nc - 1] != null) ? (c[nc - 1] / c[nc - 2] - 1) * 100 : null;
  m.lockedUp = PC.lockedAt(ctx.bars, code, dayIdx, "up");
  m.gate = PC.gatesOf(m, { live: false });
  const ch = (ctx.char || {})[code] || {};
  m.sigma = ch.sigma == null ? null : ch.sigma;
  m.s30c = ch.s30 == null ? null : ch.s30;
  m.amp = ch.amp == null ? null : ch.amp;
  m.bigc = ch.big == null ? null : ch.big;
  m.lu = ch.lu == null ? null : ch.lu;
  const sr = ctx.snap && ctx.snap.stocks ? ctx.snap.stocks[code] : null;
  m.fcap = sr && sr.fcap != null ? sr.fcap / 1e8 : m.capYi;
  m.limit = /^(30|68)/.test(code) ? 20 : 10;
  rows.push(m);
});
const usable = rows.filter(m => m.gate.pass && m.grade !== "D");
console.log("可用池（过门槛且质量≠D）: " + usable.length + " 只");
/* ★ 必须随名单一起打印的反向证据（2026-09-24 补）。
 * 为什么放在这里而不是文档里：本脚本的输出会被直接当成"推荐名单"转发，
 * 如果矛盾只写在别处，读者看到的就是一份"按已知负向因子降序"的名单。
 * 弹性分量的主体（σ / s30 / 振幅）就是项目里**可回放**的 char30：IC 全期限为负且显著。 */
console.log("\n⚠⚠ 反向证据（与本名单的排序方向相反，必须一起读）⚠⚠");
console.log("  弹性分量的主体（σ 0.16 / 股性30 0.16 / 振幅 0.10）＝ 项目可回放因子 char30（见 L22）。");
console.log("  charCheck 实测 IC：1日 −0.0376(t−3.21) / 3日 −0.0424(t−3.79) / 5日 −0.041(t−3.61) / 10日 −0.039(t−3.42)，");
console.log("  对 ③量比 正交化后同号（tResid −3.4~−4.0），两半段同号 ⇒ 判 pass=false。");
console.log("  即：**按弹性降序排，等于按一个已知为负的因子降序排**。本名单只应用于「定振幅预期与仓位」，");
console.log("  不能当作「更强」。按 L22 的纪律也**不许**把负号翻过来说成「应选低活跃股」。\n");

/* ---------- 2. 池内分位数排名器（与 screen_today.js 同一实现） ---------- */
function ranker(get) {
  const vals = usable.map(get).filter(v => v != null && isFinite(v)).slice().sort((a, b) => a - b);
  return m => {
    const v = get(m);
    if (v == null || !isFinite(v) || !vals.length) return 0.5;
    let lo = 0, hi = vals.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (vals[mid] < v) lo = mid + 1; else hi = mid; }
    let up = lo; while (up < vals.length && vals[up] === v) up++;
    return ((lo + up) / 2) / Math.max(1, vals.length - 1);
  };
}
const EL = {
  lu: ranker(m => m.lu), big: ranker(m => m.bigc), sigma: ranker(m => m.sigma),
  amp: ranker(m => m.amp), s30: ranker(m => m.s30c),
  fcapInv: ranker(m => (m.fcap == null ? null : -m.fcap))
};
/* 逐项保留，便于解释"为什么这只弹性大" */
usable.forEach(m => {
  m.eParts = {
    lu: EL.lu(m), big: EL.big(m), sigma: EL.sigma(m), amp: EL.amp(m),
    s30: EL.s30(m), fcapInv: EL.fcapInv(m), cm20: m.limit === 20 ? 1 : 0
  };
  m.elastic = 100 * (0.18 * m.eParts.lu + 0.12 * m.eParts.big + 0.16 * m.eParts.sigma +
    0.10 * m.eParts.amp + 0.16 * m.eParts.s30 + 0.13 * m.eParts.fcapInv + 0.15 * m.eParts.cm20);
});

/* ---------- 3. 候选过滤 ---------- */
const cand = usable.filter(m => {
  if (m.price == null || !(m.price > 0)) return false;
  if (CAP > 0 && !(m.fcap > 0 && m.fcap <= CAP)) return false;
  if (m.grade !== "A" && m.grade !== "B") return false;
  if (!ALL) {
    if (m.chg1 == null || m.chg1 >= 0) return false;      // 昨日回调
    if (m.aboveMa20 !== true) return false;               // 趋势未破
  }
  if (TIGHT) {
    if (m.volRatio == null || m.volRatio >= 1) return false;   // 缩量
    if (m.posPct == null || m.posPct > 50) return false;       // 低位
    if (m.chg20 == null || m.chg20 <= 0) return false;         // 20 日仍为正
  }
  /* 用户既有偏好：获利盘 ≥80% 或 乖离 ≥15% 不建仓 */
  const w = m.extra && m.extra.cyqW, dv = m.extra && m.extra.dev20;
  if (w != null && w >= 80) { m.skip = "获利盘 " + w.toFixed(0) + "%"; return false; }
  if (dv != null && dv >= 15) { m.skip = "乖离 +" + dv.toFixed(1) + "%"; return false; }
  return true;
});
cand.sort((a, b) => (b.elastic - a.elastic) || (b.score - a.score) || (a.code < b.code ? -1 : 1));

console.log("候选 " + cand.length + " 只 → 取弹性前 " + TOP + "\n");
console.log("序号 代码    名称        环节           弹性  σ    s30  振幅  涨停 异动 20cm 流通(亿) 成交(亿) 位置 量比  20日   昨日    获利%  乖离");
cand.slice(0, TOP).forEach((m, i) => {
  const p = m.eParts;
  const w = m.extra && m.extra.cyqW, dv = m.extra && m.extra.dev20;
  console.log([
    String(i + 1).padStart(3),
    m.code,
    (m.name || "").padEnd(6, "　").slice(0, 6),
    String(m.seg || m.preset || "?").padEnd(12, " ").slice(0, 12),
    m.elastic.toFixed(1).padStart(5),
    (m.sigma == null ? "—" : m.sigma.toFixed(2)).padStart(5),
    (m.s30c == null ? "—" : String(m.s30c)).padStart(5),
    (m.amp == null ? "—" : m.amp.toFixed(1)).padStart(5),
    p.lu.toFixed(2).padStart(5),
    p.big.toFixed(2).padStart(5),
    (m.limit === 20 ? "20cm" : "10cm").padStart(5),
    (m.fcap == null ? "—" : m.fcap.toFixed(0)).padStart(8),
    (m.amountYi == null ? "—" : m.amountYi.toFixed(1)).padStart(8),
    (m.posPct == null ? "—" : m.posPct.toFixed(0)).padStart(4),
    (m.volRatio == null ? "—" : m.volRatio.toFixed(2)).padStart(5),
    ((m.chg20 > 0 ? "+" : "") + m.chg20.toFixed(1) + "%").padStart(7),
    ((m.chg1 > 0 ? "+" : "") + m.chg1.toFixed(2) + "%").padStart(7),
    (w == null ? "—" : w.toFixed(0)).padStart(5),
    (dv == null ? "—" : dv.toFixed(1)).padStart(6)
  ].join(" "));
});
const band = { 小盘: 0, 中盘: 0, 大盘: 0 };
cand.slice(0, TOP).forEach(m => { if (band[m.sizeBand] != null) band[m.sizeBand]++; });
console.log("\n前 " + TOP + " 档位: " + JSON.stringify(band) +
  " · 弹性均 " + (cand.slice(0, TOP).reduce((a, m) => a + m.elastic, 0) / Math.min(TOP, cand.length)).toFixed(1) +
  " · σ 均 " + (cand.slice(0, TOP).reduce((a, m) => a + (m.sigma || 0), 0) / Math.min(TOP, cand.length)).toFixed(2));
