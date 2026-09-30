/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--days","--help","-h"]; const _g = require("../../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/dev/_logic_verify.js [--days]"); if (_g.exit !== null) process.exit(_g.exit);
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* ============================================================================
 * _logic_verify.js —— 四条选股逻辑（短线 / 中线 / 左侧 / 右侧）的**独立验证台**
 *
 * 为什么需要它（用户诉求：四条逻辑相互独立 + 验证实际是否有效 + 做出优化）：
 *   上一轮把"面板池化口径"与"真实 pickDay 路径"的分歧钉住了（中线 dev60：面板 +0.96% 净
 *   对真实 +0.11%）。所以本脚本**只走真实代码路径**，四条逻辑各有各的入口与评价口径：
 *
 *   | 逻辑 | 候选来源（真实函数） | 持有/评价口径 | 相对基准 |
 *   |---|---|---|---|
 *   | 短线 | `pickDay(ctx,i,{track:'short',variant})` | 1/3/5 日 · 退出规则 5 日 | 池内超额 |
 *   | 中线 | `pickDay(ctx,i,{track:'mid'})` | 5/20 日 · 退出规则 20 日 | 池内超额 |
 *   | 左侧 | `Signals.lsState` 的低位转折触发 | 3/5/10 日 | 池内超额 |
 *   | 右侧 | 强势回踩（>MA60/>MA20 · 20日≥20% · MA10±3%） | 1/3/5/10 日 | 池内超额 |
 *
 *   统一评价量（与项目判据同源，**逐条都报，不许只报最好看的那个**）：
 *     全样本超额 / 净（扣 0.30%）/ 中位 / 胜率 / 前半 / 后半 / 日 t / **非重叠 t** / 样本 / 触发频率 / 换手
 *   并额外给：
 *     · **独立性**：四条逻辑两两的名单重叠率（同一交易日选出的票重合多少）；
 *     · **状态条件化**：按 t−1 量能状态分档（§九十八 的教训：池化均值会藏起状态依赖）；
 *     · **优化候选**：每条逻辑可换的口径（短线 variant / 中线排序 / 右侧参数 / 左侧参数）逐一对 A/B。
 *
 * ⚠ 输出**由脚本自己写 UTF-8**（PowerShell 的 `>` 会把中文写成 U+FFFD）。
 *   用法：node --max-old-space-size=4096 _logic_verify.js [--days 260]
 * ==========================================================================*/
"use strict";
const PC = require("../../src/core/picks_core.js");
const Signals = require("../../src/core/signals_core.js");
const fs = require("fs");
const path = require("path");

const OUT = process.env.LV_OUT === "" ? null : (process.env.LV_OUT || path.join(path.resolve(__dirname, "../.."), "_logic_verify_out.txt"));
if (OUT) fs.writeFileSync(OUT, "", "utf8");
const _log = console.log.bind(console);
console.log = function () {
  const s = Array.prototype.map.call(arguments, x => typeof x === "string" ? x : String(x)).join(" ");
  if (OUT) fs.appendFileSync(OUT, s + "\n", "utf8");
  _log.apply(null, arguments);
};

const args = process.argv.slice(2);
const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
const DAYS = gi("--days", 260);
const COST = PC.CFG.roundTripCostPct;
const MAXH = 20;

function r2(v) { return v == null || !isFinite(v) ? null : Math.round(v * 100) / 100; }
function r1(v) { return v == null || !isFinite(v) ? null : Math.round(v * 10) / 10; }
function mean(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; }
function med(a) { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
function sd(a) { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1)); }
function tstat(a) { const s = sd(a); return (a.length > 1 && s > 0) ? mean(a) / (s / Math.sqrt(a.length)) : null; }

const t0 = Date.now();
const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error("[verify] " + ctx.error); process.exit(1); }
const cal = ctx.calendar || [];
const lastI = ctx.n - 1;
const start = Math.max(70, lastI - DAYS);
const end = lastI - MAXH;
console.log("=== 池 " + ctx.stocks.length + " 只 · 日线 " + ctx.n + " 根 · 来源 " + ctx.barsSource +
  " · 末日 " + String(ctx.meta.last).slice(0, 10) + " · 往返成本 " + COST + "%");
console.log("=== 回放区间 " + (cal.length ? cal[start] : start) + " ~ " + (cal.length ? cal[end] : end) +
  "（" + (end - start + 1) + " 个交易日 · 前瞻最长 " + MAXH + " 日）");

/* ── 逐日全池均值（超额基准），只算一次，四条逻辑共用 ────────────────────── */
const HS = [1, 3, 5, 10, 20];
const POOL = {}, STATE = {}, YMD = {};
for (let i = start; i <= end; i++) {
  const acc = {}; HS.forEach(h => acc[h] = []);
  ctx.stocks.forEach(st => {
    const b = ctx.bars[st.code];
    if (!b || !Array.isArray(b.c) || !(b.c[i] > 0)) return;
    HS.forEach(h => { if (i + h < b.c.length && b.c[i + h] > 0) acc[h].push((b.c[i + h] / b.c[i] - 1) * 100); });
  });
  POOL[i] = {}; HS.forEach(h => POOL[i][h] = acc[h].length ? mean(acc[h]) : null);
  STATE[i] = ctx.volStateAt ? (ctx.volStateAt(i - 1) || null) : null;   // 用 **t−1**（开盘前唯一可得）
  YMD[i] = cal.length ? cal[i] : String(i);
}

/* ── 通用评价器 ───────────────────────────────────────────────────────────
 * sel: [{i, rows:[{code, name, seg}]}]  ；streakOf: (code, i) => 连榜天数（≤1 = 新进）
 * 口径可切换：entry = "close"（当日收盘）| "open"（次日开盘，短线的真实成交价） */
function evaluate(sel, opts) {
  const o = opts || {};
  const hs = o.horizons || HS;
  const onlyNew = o.onlyNew === true;
  const out = { hs: {}, days: 0, picks: 0, turnoverPerDay: null, byState: {}, codes: {} };
  const raw = {}, daily = {}, h1 = {}, h2 = {}, stateRaw = {};
  hs.forEach(h => { raw[h] = []; daily[h] = []; h1[h] = []; h2[h] = []; stateRaw[h] = {}; });
  const MID = Math.floor(sel.length / 2);
  let prev = null, turn = 0, turnDays = 0;
  sel.forEach((d, di) => {
    const rows = onlyNew ? d.rows.filter(r => r._new !== false) : d.rows;
    out.days++;
    if (prev) { const ps = {}; prev.forEach(c => ps[c] = 1); turn += d.rows.filter(r => !ps[r.code]).length; turnDays++; }
    prev = d.rows.map(r => r.code);
    rows.forEach(r => {
      out.picks++;
      out.codes[r.code] = (out.codes[r.code] || 0) + 1;
      const b = ctx.bars[r.code];
      const entry = o.entry === "open" ? PC.entryOpenAt(ctx.bars, r.code, d.i) : null;
      const p = (entry && entry.ok && entry.price > 0) ? entry.price : b.c[d.i];
      const isOpen = !!(entry && entry.ok && entry.price > 0);
      if (o.entry === "open" && !isOpen) return;                 // 开盘涨停买不到 → 不计入（与项目口径一致）
      hs.forEach(h => {
        if (!(d.i + h < b.c.length) || !(b.c[d.i + h] > 0) || POOL[d.i][h] == null) return;
        const ex = (b.c[d.i + h] / p - 1) * 100 - POOL[d.i][h];
        raw[h].push(ex);
        (di < MID ? h1 : h2)[h].push(ex);
        const st = STATE[d.i] || "未知";
        (stateRaw[h][st] = stateRaw[h][st] || []).push(ex);
      });
    });
    /* 日级 t：当天该组的超额均值算一个观测（与 panelReport 的日级配对同一理由：同日多只高度相关） */
    hs.forEach(h => {
      const b = ctx.bars[rows.length ? rows[0].code : ""] || null;
      const vals = [];
      rows.forEach(r => {
        const bb = ctx.bars[r.code];
        const e = o.entry === "open" ? PC.entryOpenAt(ctx.bars, r.code, d.i) : null;
        const p = (e && e.ok && e.price > 0) ? e.price : (bb && bb.c[d.i] > 0 ? bb.c[d.i] : null);
        if (p == null || !(d.i + h < bb.c.length) || !(bb.c[d.i + h] > 0) || POOL[d.i][h] == null) return;
        vals.push((bb.c[d.i + h] / p - 1) * 100 - POOL[d.i][h]);
      });
      if (vals.length) daily[h].push(mean(vals));
    });
  });
  out.turnoverPerDay = turnDays ? r1(turn / turnDays) : null;
  hs.forEach(h => {
    const no = []; for (let k = 0; k < daily[h].length; k += h) no.push(daily[h][k]);
    out.hs[h] = { n: raw[h].length, mean: r2(mean(raw[h])), med: r2(med(raw[h])),
      win: raw[h].length ? r1(raw[h].filter(x => x > 0).length / raw[h].length * 100) : null,
      net: r2((mean(raw[h]) || 0) - COST), h1: r2(mean(h1[h])), h2: r2(mean(h2[h])),
      t: r1(tstat(daily[h])), ti: r1(tstat(no)), nIndep: no.length };
    out.byState[h] = {};
    Object.keys(stateRaw[h]).forEach(st => {
      const a = stateRaw[h][st];
      out.byState[h][st] = { n: a.length, mean: r2(mean(a)), net: r2((mean(a) || 0) - COST) };
    });
  });
  return out;
}
function padR(s, n) { s = String(s == null ? "—" : s); while (s.length < n) s = s + " "; return s; }
function padL(s, n) { s = String(s == null ? "—" : s); while (s.length < n) s = " " + s; return s; }
function printEval(title, ev, hs) {
  console.log("\n  " + title);
  console.log("    " + padR("期限", 7) + padL("样本", 7) + padL("超额", 8) + padL("净", 8) + padL("中位", 8) +
    padL("胜率%", 8) + padL("前半", 8) + padL("后半", 8) + padL("日t", 7) + padL("非重叠t", 9) + padL("窗口", 6));
  (hs || HS).forEach(h => {
    const x = ev.hs[h]; if (!x) return;
    console.log("    " + padR(h + "日", 7) + padL(x.n, 7) + padL(x.mean, 8) + padL(x.net, 8) + padL(x.med, 8) +
      padL(x.win, 8) + padL(x.h1, 8) + padL(x.h2, 8) + padL(x.t, 7) + padL(x.ti, 9) + padL(x.nIndep, 6));
  });
  const st = ev.byState[5] || {};
  const parts = ["放量", "中性", "缩量", "未知"].filter(k => st[k]).map(k => k + " " + st[k].net + "%(n" + st[k].n + ")");
  if (parts.length) console.log("    t−1 状态分档（5 日净）：" + parts.join("   "));
}

/* ══════════════════════════════════════════════════════════════════════════
 * ① 短线轨：只换 variant（pickDay 真实路径），看哪条口径真的更好
 * ═════════════════════════════════════════════════════════════════════════ */
console.log("\n" + "#".repeat(100));
console.log("## ① 短线轨（pickDay track='short' · 新进组 · 当日收盘成交 · 净=扣 0.30%）");
const VARIANTS = ["v2", "s1", "auto", "mr1", "mr2", "mom14"];
const SHORT = {};
VARIANTS.forEach(v => {
  const streak = {}, sel = [];
  for (let i = start; i <= end; i++) {
    let rows;
    try { rows = PC.pickDay(ctx, i, { track: "short", variant: v }); }
    catch (e) { rows = []; }
    const cur = {}; rows.forEach(r => cur[r.code] = 1);
    Object.keys(streak).forEach(c => { if (!cur[c]) delete streak[c]; });
    Object.keys(cur).forEach(c => { streak[c] = (streak[c] || 0) + 1; });
    if (i === start) continue;                                   // warmup：首日不算新进
    rows.forEach(r => { r._new = (streak[r.code] || 1) <= 1; });
    sel.push({ i: i, rows: rows });
  }
  SHORT[v] = { sel: sel, ev: evaluate(sel, { horizons: [1, 3, 5], onlyNew: true }) };
  const e3 = SHORT[v].ev.hs[3];
  console.log("  " + padR(v, 7) + "3日 超额 " + padL(e3.mean, 7) + " 净 " + padL(e3.net, 7) +
    " 前半 " + padL(e3.h1, 7) + " 后半 " + padL(e3.h2, 7) + " 日t " + padL(e3.t, 6) + " 非重叠t " + padL(e3.ti, 6) +
    " 窗口 " + padL(e3.nIndep, 4) + " 样本 " + padL(e3.n, 6) + " 换手 " + padL(SHORT[v].ev.turnoverPerDay, 5) + "/10");
});
var bestShort = VARIANTS.slice().sort((a, b) => (SHORT[b].ev.hs[3].mean || -9) - (SHORT[a].ev.hs[3].mean || -9))[0];
console.log("  → 3 日超额最高：" + bestShort + "（" + SHORT[bestShort].ev.hs[3].mean + "%）；默认仍是 v2：" + SHORT.v2.ev.hs[3].mean + "%");
printEval("【默认 v2】明细", SHORT.v2.ev, [1, 3, 5]);
printEval("【" + bestShort + "】明细", SHORT[bestShort].ev, [1, 3, 5]);

/* ══════════════════════════════════════════════════════════════════════════
 * ② 中线轨：只换排序（pickDay 真实路径 · 20 日口径）
 * ═════════════════════════════════════════════════════════════════════════ */
console.log("\n" + "#".repeat(100));
console.log("## ② 中线轨（pickDay track='mid' · 新进组 · 5/20 日 · 净=扣 0.30%）");
const SORTS = ["off", "dev60"];
const MID = {};
SORTS.forEach(s => {
  PC.CFG.MID_FILTER.independentSort = s;
  const streak = {}, sel = [];
  for (let i = start; i <= end; i++) {
    const rows = PC.pickDay(ctx, i, { track: "mid" });
    const cur = {}; rows.forEach(r => cur[r.code] = 1);
    Object.keys(streak).forEach(c => { if (!cur[c]) delete streak[c]; });
    Object.keys(cur).forEach(c => { streak[c] = (streak[c] || 0) + 1; });
    if (i === start) continue;
    rows.forEach(r => { r._new = (streak[r.code] || 1) <= 1; });
    sel.push({ i: i, rows: rows });
  }
  MID[s] = { sel: sel, ev: evaluate(sel, { horizons: [5, 20], onlyNew: true }) };
  const e20 = MID[s].ev.hs[20];
  console.log("  " + padR(s, 7) + "20日 超额 " + padL(e20.mean, 7) + " 净 " + padL(e20.net, 7) +
    " 前半 " + padL(e20.h1, 7) + " 后半 " + padL(e20.h2, 7) + " 日t " + padL(e20.t, 6) + " 非重叠t " + padL(e20.ti, 6) +
    " 窗口 " + padL(e20.nIndep, 4) + " 样本 " + padL(e20.n, 6) + " 换手 " + padL(MID[s].ev.turnoverPerDay, 5) + "/10");
});
PC.CFG.MID_FILTER.independentSort = "off";
printEval("【默认 off】明细", MID.off.ev, [5, 20]);

/* ══════════════════════════════════════════════════════════════════════════
 * ③ 左侧：低位转折触发（与 signals_core.ls 同口径，逐日现算）
 * ═════════════════════════════════════════════════════════════════════════ */
console.log("\n" + "#".repeat(100));
console.log("## ③ 左侧（低位转折触发：<MA60 且区间位 ≤35% + 当日涨 ≥2% + 量比 ≥1.3）");
function leftTurns(o) {
  const opt = o || {};
  const posMax = opt.posMax == null ? 35 : opt.posMax;
  const chgMin = opt.chgMin == null ? 2 : opt.chgMin;
  const volX = opt.volX == null ? 1.3 : opt.volX;
  const sel = [];
  for (let i = start; i <= end; i++) {
    const rows = [];
    ctx.stocks.forEach(st => {
      const b = ctx.bars[st.code];
      if (!b || !Array.isArray(b.c) || b.c.length < 62 || !(b.c[i] > 0)) return;
      const c = b.c, px = c[i];
      const ma60 = (function () { let s = 0; for (let k = i - 59; k <= i; k++) { if (!(c[k] > 0)) return null; s += c[k]; } return s / 60; })();
      if (!(ma60 != null && px < ma60)) return;
      const w = c.slice(i - 60, i + 1), hi = Math.max.apply(null, w), lo = Math.min.apply(null, w);
      const pos = hi > lo ? (px - lo) / (hi - lo) * 100 : null;
      if (!(pos != null && pos <= posMax)) return;
      if (!(c[i - 1] > 0)) return;
      const chg = (px / c[i - 1] - 1) * 100;
      if (!(chg >= chgMin)) return;
      /* 量比 = 当日量 / 前 5 日均量（v 与 c 尾对齐） */
      let vr = null;
      if (Array.isArray(b.v)) {
        const off = b.c.length - b.v.length, k = i - off;
        if (k >= 5 && k < b.v.length) {
          let s = 0, n = 0; for (let j = k - 5; j < k; j++) { if (b.v[j] > 0) { s += b.v[j]; n++; } }
          if (n === 5 && b.v[k] > 0) vr = b.v[k] / (s / 5);
        }
      }
      if (!(vr != null && vr >= volX)) return;
      rows.push({ code: st.code, name: st.name, seg: st.seg });
    });
    sel.push({ i: i, rows: rows });
  }
  return sel;
}
const LEFT = {};
[["默认(≤35% · ≥2% · ≥1.3)", {}],
 ["紧：≤25% · ≥3% · ≥1.5", { posMax: 25, chgMin: 3, volX: 1.5 }],
 ["松：≤45% · ≥2% · ≥1.2", { posMax: 45, chgMin: 2, volX: 1.2 }],
 ["只要低位(<MA60 且 ≤35%，不要求转折)", { chgMin: -99, volX: 0 }]].forEach(x => {
  const sel = leftTurns(x[1]);
  LEFT[x[0]] = { sel: sel, ev: evaluate(sel, { horizons: [3, 5, 10] }) };
  const e5 = LEFT[x[0]].ev.hs[5];
  console.log("  " + padR(x[0].slice(0, 26), 28) + "5日 超额 " + padL(e5.mean, 7) + " 净 " + padL(e5.net, 7) +
    " 中位 " + padL(e5.med, 7) + " 胜率 " + padL(e5.win, 5) + " 前半 " + padL(e5.h1, 7) + " 后半 " + padL(e5.h2, 7) +
    " 日t " + padL(e5.t, 6) + " 非重叠t " + padL(e5.ti, 6) + " 样本 " + padL(e5.n, 6) + " 次/天 " + padL(r1(e5.n / LEFT[x[0]].ev.days), 5));
});
printEval("【默认】明细", LEFT["默认(≤35% · ≥2% · ≥1.3)"].ev, [3, 5, 10]);

/* ══════════════════════════════════════════════════════════════════════════
 * ④ 右侧：强势回踩（逐日现算）
 * ═════════════════════════════════════════════════════════════════════════ */
console.log("\n" + "#".repeat(100));
console.log("## ④ 右侧（强势回踩：>MA60 且 >MA20 · 20 日 ≥20% · 回到 MA10 ±3%）");
function rightPicks(o) {
  const opt = o || {};
  const r20Min = opt.r20Min == null ? 20 : opt.r20Min;
  const band = opt.band == null ? 3 : opt.band;
  const useMa20 = opt.useMa20 === true;
  const sel = [];
  for (let i = start; i <= end; i++) {
    const rows = [];
    ctx.stocks.forEach(st => {
      const b = ctx.bars[st.code];
      if (!b || !Array.isArray(b.c) || b.c.length < 62 || !(b.c[i] > 0)) return;
      const c = b.c, px = c[i];
      const ma = n => { let s = 0; for (let k = i - n + 1; k <= i; k++) { if (!(c[k] > 0)) return null; s += c[k]; } return s / n; };
      const m10 = ma(10), m20 = ma(20), m60 = ma(60);
      if (!(m10 && m20 && m60)) return;
      if (!(px > m60)) return;
      if (!(px > m20)) return;
      const r20 = c[i - 20] > 0 ? (px / c[i - 20] - 1) * 100 : null;
      if (!(r20 != null && r20 >= r20Min)) return;
      const ref = useMa20 ? m20 : m10;
      const dev = (px / ref - 1) * 100;
      if (!(Math.abs(dev) <= band)) return;
      rows.push({ code: st.code, name: st.name, seg: st.seg });
    });
    sel.push({ i: i, rows: rows });
  }
  return sel;
}
const RIGHT = {};
[["默认(≥20% · MA10 ±3%)", {}],
 ["更严(≥30% · MA10 ±2%)", { r20Min: 30, band: 2 }],
 ["更松(≥15% · MA10 ±4%)", { r20Min: 15, band: 4 }],
 ["MA20 ±3% 版", { useMa20: true }]].forEach(x => {
  const sel = rightPicks(x[1]);
  RIGHT[x[0]] = { sel: sel, ev: evaluate(sel, { horizons: [1, 3, 5, 10] }) };
  const e5 = RIGHT[x[0]].ev.hs[5];
  console.log("  " + padR(x[0].slice(0, 24), 26) + "5日 超额 " + padL(e5.mean, 7) + " 净 " + padL(e5.net, 7) +
    " 中位 " + padL(e5.med, 7) + " 胜率 " + padL(e5.win, 5) + " 前半 " + padL(e5.h1, 7) + " 后半 " + padL(e5.h2, 7) +
    " 非重叠t " + padL(e5.ti, 6) + " 样本 " + padL(e5.n, 6) + " 次/天 " + padL(r1(e5.n / RIGHT[x[0]].ev.days), 5));
});
printEval("【默认】明细", RIGHT["默认(≥20% · MA10 ±3%)"].ev, [1, 3, 5, 10]);

/* ══════════════════════════════════════════════════════════════════════════
 * ⑤ 独立性：四条逻辑两两名单重叠率（同一交易日选出的票重合多少）
 * ═════════════════════════════════════════════════════════════════════════ */
console.log("\n" + "#".repeat(100));
console.log("## ⑤ 独立性：四条逻辑两两名单重叠率（同一交易日 · 交集 ÷ 较小的那份名单）");
const SETS = {
  "短线 v2": SHORT.v2.sel, ["短线 " + bestShort]: SHORT[bestShort].sel, "中线 off": MID.off.sel,
  "中线 dev60": MID.dev60.sel, "左侧(转折)": LEFT["默认(≤35% · ≥2% · ≥1.3)"].sel,
  "右侧(回踩)": RIGHT["默认(≥20% · MA10 ±3%)"].sel
};
const KEYS = Object.keys(SETS);
console.log("    " + padR("", 16) + KEYS.map(k => padL(k.slice(0, 12), 14)).join(""));
KEYS.forEach(a => {
  let line = "    " + padR(a, 16);
  KEYS.forEach(b => {
    let inter = 0, small = 0, days = 0;
    const na = SETS[a], nb = SETS[b];
    for (let i = 0; i < Math.min(na.length, nb.length); i++) {
      if (na[i].i !== nb[i].i) continue;
      const sa = {}; na[i].rows.forEach(r => sa[r.code] = 1);
      const sb = {}; nb[i].rows.forEach(r => sb[r.code] = 1);
      let hit = 0;
      Object.keys(sa).forEach(c => { if (sb[c]) hit++; });
      inter += hit; small += Math.min(Object.keys(sa).length, Object.keys(sb).length); days++;
    }
    line += padL(small ? r1(inter / small * 100) + "%" : "—", 14);
  });
  console.log(line);
});
console.log("  ⇒ 100% = 两份名单完全一样；越接近 0 = 两条逻辑在选不同的票。");
/* 中线与短线的**排序相关性**：同一天两份名单的分数分布是否只是同一套分数的截断 */
(function () {
  const a = SHORT.v2.sel, b = MID.off.sel;
  let same = 0, n = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i].i !== b[i].i) continue;
    const sb = {}; b[i].rows.forEach(r => sb[r.code] = 1);
    a[i].rows.forEach(r => { n++; if (sb[r.code]) same++; });
    /* 中线的票在短线榜里的名次（若两者共用一套分数，中线票应集中在短线榜前列） */
  }
  console.log("  短线 v2 的票有多少也出现在中线榜里：" + r1(same / n * 100) + "%（n=" + n + "）");
})();

/* ══════════════════════════════════════════════════════════════════════════
 * ⑥ 汇总：四条逻辑的"实际是否有效"一句话判定（判据全部来自项目 MC.gates）
 * ═════════════════════════════════════════════════════════════════════════ */
console.log("\n" + "#".repeat(100));
console.log("## ⑥ 有效性判定（判据：全样本净超额 > 0 且 非重叠窗口 ≥ 12 且 非重叠 |t| ≥ 2）");
function verdictOf(name, ev, h) {
  const x = ev.hs[h];
  const miss = [];
  if (!(x.net > 0)) miss.push("净 ≤ 0");
  if (!(x.nIndep >= 12)) miss.push("非重叠窗口 " + x.nIndep + " < 12");
  if (!(x.ti != null && Math.abs(x.ti) >= 2)) miss.push("非重叠 |t| " + x.ti + " < 2");
  if (!(x.h1 > 0 && x.h2 > 0)) miss.push("两半段未同为正");
  return { name: name, h: h, exc: x.mean, net: x.net, ti: x.ti, nIndep: x.nIndep, passes: miss.length === 0, miss: miss };
}
[["短线 v2", SHORT.v2.ev, 3], ["短线 " + bestShort, SHORT[bestShort].ev, 3],
 ["中线 off", MID.off.ev, 20], ["左侧(转折)", LEFT["默认(≤35% · ≥2% · ≥1.3)"].ev, 5],
 ["右侧(回踩)", RIGHT["默认(≥20% · MA10 ±3%)"].ev, 5]].forEach(x => {
  const v = verdictOf(x[0], x[1], x[2]);
  console.log("  " + padR(v.name, 18) + v.h + "日  超额 " + padL(v.exc, 7) + " 净 " + padL(v.net, 7) +
    " 非重叠t " + padL(v.ti, 6) + " 窗口 " + padL(v.nIndep, 4) + "  → " +
    (v.passes ? "**过判据**" : "未过：" + v.miss.join("；")));
});
console.log("\n  ⚠ 判据是项目预注册的硬门槛，**本轮没有为了让它通过而放宽任何一条**。");
console.log("  ⚠ 全部口径：当日收盘成交（短线另有次日开盘口径见 ① 的说明）· 池内超额 · 扣往返 " + COST + "% · 状态用 t−1。");

/* ══════════════════════════════════════════════════════════════════════════
 * ⑦ 优化：右侧「强势回踩」的参数微扫（找**平台**，不找单点最优）
 *   理由：§一百〇七 显示 `r20Min=20 / band=3` 在最近一年是唯一净超额为正的逻辑，
 *   所以优化应集中在它身上；而参数扫描的纪律是"看有没有一整片区域都好"，
 *   单点最优一律当噪声（见 methodology「窗口选择本身就是自由度」）。
 * ═════════════════════════════════════════════════════════════════════════ */
console.log("\n" + "#".repeat(100));
console.log("## ⑦ 优化候选：右侧回踩的参数微扫（5 日 · 池内超额 · 净=扣 0.30%）");
console.log("    行 = 近 20 日涨幅下限 · 列 = 距 MA10 的容差带");
const R20S = [10, 15, 20, 25, 30], BANDS = [1.5, 2, 3, 4];
console.log("    " + padR("r20Min\\band", 12) + BANDS.map(b => padL("±" + b + "%", 18)).join(""));
const SWEEP = {};
R20S.forEach(rm => {
  let line = "    " + padR("≥" + rm + "%", 12);
  BANDS.forEach(bd => {
    const sel = rightPicks({ r20Min: rm, band: bd });
    const ev = evaluate(sel, { horizons: [5], entry: "open" });
    const x = ev.hs[5];
    SWEEP[rm + "|" + bd] = x;
    line += padL((x.n < 100 ? "n小 " : "") + x.mean + "/" + x.net, 18);
  });
  console.log(line);
});
console.log("\n    同表 · 非重叠 t（< 2 一律不可用）与样本量：");
console.log("    " + padR("r20Min\\band", 12) + BANDS.map(b => padL("±" + b + "%", 20)).join(""));
R20S.forEach(rm => {
  let line = "    " + padR("≥" + rm + "%", 12);
  BANDS.forEach(bd => {
    const x = SWEEP[rm + "|" + bd];
    line += padL("i" + x.ti + " n" + x.n, 20);
  });
  console.log(line);
});
/* 平台判据：某一格它的**四个邻居**（上下左右）净超额都同号为正 —— 这才是"一片区域" */
const POS = (rm, bd) => { const x = SWEEP[rm + "|" + bd]; return x && x.net > 0; };
const plateau = [];
R20S.forEach((rm, ri) => BANDS.forEach((bd, bi) => {
  if (!POS(rm, bd)) return;
  const nb = [R20S[ri - 1], R20S[ri + 1]].filter(x => x != null).map(x => POS(x, bd))
    .concat([BANDS[bi - 1], BANDS[bi + 1]].filter(x => x != null).map(x => POS(rm, x)));
  if (nb.every(Boolean)) plateau.push("r20≥" + rm + "%/±" + bd + "%");
}));
console.log("\n  → 四邻皆为正（= 平台，不是孤立最优点）的格： " + (plateau.length ? plateau.join("、") : "**没有**"));
console.log("    现行默认 r20≥20%/±3% 的读数：净 " + SWEEP["20|3"].net + "% · 非重叠 t " + SWEEP["20|3"].ti + " · n " + SWEEP["20|3"].n);

/* ── ⑧ 优化：短线记分卡口径的**面板筛选**（再用真实路径复验前 2 名）──────────
 * 说明：这里刻意用面板筛选（快），但**结论只认真实路径**（§一百〇七 的教训）。
 *   面板行的逐项得分可从因子原值按 v2 分档重算（lerpScore + 原锚点），自检要求与 score 偏差 0。 */
console.log("\n" + "#".repeat(100));
console.log("## ⑧ 优化候选：短线记分卡的权重口径（面板池化筛选 → 真实路径复验）");
const W = PC.CFG.W2, CONT = PC.CFG.cont === true;
function posS(p) { return p == null ? 0 : (CONT ? PC.lerpScore(p, [[0, W.pos], [25, W.pos], [45, W.pos * 0.7], [65, W.pos * 0.35], [100, -6]])
  : (p < 25 ? W.pos : p < 45 ? W.pos * 0.7 : p < 65 ? W.pos * 0.35 : -6)); }
function trendS(c20, above) { let s = above ? W.trend * 0.6 : -6;
  if (c20 != null) { if (c20 > 0 && c20 < 25) s += W.trend * 0.4; else if (c20 >= 25) s += -5; } return s; }
function volS(r) { return r == null ? 0 : (r >= 1.3 && r <= 3.5 ? W.vol : r > 3.5 && r <= 6 ? W.vol * 0.5 : r > 6 ? W.vol * 0.2 : -3); }
function chainS(s) { return s == null ? 0 : (CONT ? PC.lerpScore(s, [[-10, -4], [0, W.chain * 0.5], [5, W.chain], [20, W.chain]])
  : (s > 5 ? W.chain : s > 0 ? W.chain * 0.5 : -4)); }
(function () {
  const built2 = PC.panelDays(ctx, { horizons: [1, 3, 5] });
  if (built2.error) { console.log("  面板不可用：" + built2.error); return; }
  let maxDiff = 0;
  built2.days.forEach(d => d.rows.forEach(r => {
    r._p = posS(r.f_pos); r._t = trendS(r.f_trend, r.f_ma20 === 1); r._v = volS(r.f_vol); r._c = chainS(r.f_chain);
    maxDiff = Math.max(maxDiff, Math.abs((r._p + r._t + r._v + r._c) - r.score));
  }));
  console.log("  自检：逐项重算 vs 面板 score 最大偏差 " + maxDiff.toFixed(6) + (maxDiff < 1e-6 ? " ✓" : " ✗ 不可用"));
  /* 只取最近一年（与验证台同区间） */
  const sub = built2.days.filter(d => d.i >= start && d.i <= end);
  console.log("  筛选区间：" + (cal[sub[0].i] || sub[0].i) + " ~ " + (cal[sub[sub.length - 1].i] || "") + "（" + sub.length + " 天）");
  const CANDS = [
    ["v2 现行", r => r._p + r._t + r._v + r._c],
    ["①+④", r => r._p + r._c],
    ["仅①", r => r._p],
    ["仅②③反号", r => -r._t - r._v],
    ["①+④+反向②③", r => r._p + r._c - r._t - r._v],
    ["②③归零+①双权重", r => 2 * r._p + r._c],
    ["四项按 IC 符号重加权", r => r._p + r._c - r._t - r._v]
  ];
  console.log("    " + padR("口径", 22) + padL("3日超额", 10) + padL("净", 9) + padL("前半", 9) + padL("后半", 9) +
    padL("日t", 8) + padL("非重叠t", 9) + padL("样本", 8));
  CANDS.forEach(v => {
    const raw = {}, daily = [], h1 = [], h2 = [];
    const MID = Math.floor(sub.length / 2);
    sub.forEach((d, di) => {
      const rows = d.rows.slice().sort((a, b) => (v[1](b) - v[1](a)) || (a.code < b.code ? -1 : 1));
      const out = [], per = {};
      for (let i = 0; i < rows.length && out.length < PC.CFG.top; i++) {
        const r = rows[i], k = PC.chainFamilyOf(r.seg);
        if ((per[k] || 0) >= PC.CFG.FILTER.maxPerSeg) continue;
        per[k] = (per[k] || 0) + 1; out.push(r);
      }
      const vals = out.map(r => r["e3"]).filter(x => x != null && isFinite(x));
      if (!vals.length) return;
      const m = mean(vals); daily.push(m);
      (di < MID ? h1 : h2).push(m);
      vals.forEach(x => { (raw.list = raw.list || []).push(x); });
    });
    const list = raw.list || [];
    const no = []; for (let k = 0; k < daily.length; k += 3) no.push(daily[k]);
    console.log("    " + padR(v[0], 22) + padL(r2(mean(list)), 10) + padL(r2((mean(list) || 0) - COST), 9) +
      padL(r2(mean(h1)), 9) + padL(r2(mean(h2)), 9) + padL(r1(tstat(daily)), 8) + padL(r1(tstat(no)), 9) + padL(list.length, 8));
  });
  console.log("  ⚠ 面板口径**不经过** gatesOf 的涨停/成交额门槛与「当日买不到」⇒ 只作筛选，");
  console.log("    要改默认值必须再用真实 pickDay 路径复验（§一百〇七 中线的教训）。");
})();

console.log("\n=== 用时 " + ((Date.now() - t0) / 1000).toFixed(1) + "s ===");

/* ══════════════════════════════════════════════════════════════════════════
 * ⑨ 中线「独立排序」还能不能更好：把候选排序在**最近一年**逐一对 A/B
 *   背景：中线现在与短线共用 v2 记分卡（名单重叠 38.8%），所以"独立"只做了一半。
 *   纪律：本节的数字是**面板池化口径**，只用来筛候选；要改默认值必须再用 ② 的真实路径复验。
 * ═════════════════════════════════════════════════════════════════════════ */
console.log("\n" + "#".repeat(100));
console.log("## ⑨ 中线独立排序候选（面板池化筛选 · 最近一年 · 20 日 · 同一份准入四条）");
(function () {
  const built2 = PC.panelDays(ctx, { horizons: [5, 20] });
  if (built2.error) { console.log("  面板不可用：" + built2.error); return; }
  const sub = built2.days.filter(d => d.i >= start && d.i <= end);
  const ma60cache = {};
  const ma60 = (code, i) => {
    const k = code + "@" + i; if (ma60cache[k] !== undefined) return ma60cache[k];
    const b = ctx.bars[code]; let s = 0, ok = b && b.c.length > i && i >= 59;
    if (ok) for (let j = i - 59; j <= i; j++) { if (!(b.c[j] > 0)) { ok = false; break; } s += b.c[j]; }
    return (ma60cache[k] = ok ? s / 60 : null);
  };
  const amt = (code, i) => {
    const b = ctx.bars[code]; if (!b || !Array.isArray(b.v) || !(b.c[i] > 0)) return null;
    const off = b.c.length - b.v.length, k = i - off;
    return (k < 0 || k >= b.v.length || !(b.v[k] > 0)) ? null : b.v[k] * 100 * b.c[i] / 1e8;
  };
  const c5 = (code, i) => { const b = ctx.bars[code]; return (b && i >= 5 && b.c[i - 5] > 0) ? (b.c[i] / b.c[i - 5] - 1) * 100 : null; };
  const SORTS = [
    ["off（与短线共用 v2 记分卡）", r => r.score, false],
    ["dev60（距 MA60 从深到浅）", r => (r.fx_dev60 == null ? 0 : r.fx_dev60), true],
    ["rev20（近 20 日涨幅从小到大=超跌优先）", r => (r.f_trend == null ? 0 : r.f_trend), true],
    ["仅①位置（区间位由低到高）", r => (r.f_pos == null ? 100 : r.f_pos), true],
    ["①+④（mom14 口径）", r => -r.f_pos - (r.f_chain == null ? 0 : r.f_chain), false],
    ["chainBreadth（环节广度由高到低）", r => -(r.fx_chainBreadth == null ? 0 : r.fx_chainBreadth), false]
  ];
  console.log("    " + padR("排序", 34) + padL("20日超额", 10) + padL("净", 9) + padL("前半", 9) + padL("后半", 9) +
    padL("非重叠t", 9) + padL("样本", 8) + padL("换手", 7));
  const results = {};
  SORTS.forEach(sv => {
    const raw = [], daily = [], h1 = [], h2 = [];
    const MID = Math.floor(sub.length / 2);
    let prev = null, turn = 0, tdays = 0;
    sub.forEach((d, di) => {
      const rows = d.rows.filter(r => {
        if (!(r.grade === "A" || r.grade === "B")) return false;
        if (!(amt(r.code, d.i) >= PC.CFG.MID_FILTER.amountMinYi)) return false;
        if (!sv[2]) { const m = ma60(r.code, d.i); if (!(m != null && ctx.bars[r.code].c[d.i] > m)) return false; }
        const x = c5(r.code, d.i); if (!(x != null && x <= PC.CFG.MID_FILTER.maxChg5Pct)) return false;
        return true;
      }).sort((a, b) => (sv[1](b) - sv[1](a)) || (a.code < b.code ? -1 : 1));
      const out = [], per = {};
      for (let i = 0; i < rows.length && out.length < PC.CFG.top; i++) {
        const r = rows[i], k = PC.chainFamilyOf(r.seg);
        if ((per[k] || 0) >= PC.CFG.FILTER.maxPerSeg) continue;
        per[k] = (per[k] || 0) + 1; out.push(r);
      }
      const vals = out.map(r => r["e20"]).filter(x => x != null && isFinite(x));
      if (prev) { const ps = {}; prev.forEach(c => ps[c] = 1); turn += out.filter(r => !ps[r.code]).length; tdays++; }
      prev = out.map(r => r.code);
      if (!vals.length) return;
      const m = mean(vals); daily.push(m); (di < MID ? h1 : h2).push(m);
      vals.forEach(x => raw.push(x));
    });
    const no = []; for (let k = 0; k < daily.length; k += 20) no.push(daily[k]);
    results[sv[0]] = { exc: r2(mean(raw)), net: r2((mean(raw) || 0) - COST), h1: r2(mean(h1)), h2: r2(mean(h2)),
      ti: r1(tstat(no)), n: raw.length, turn: r1(turn / (tdays || 1)) };
    const x = results[sv[0]];
    console.log("    " + padR(sv[0].slice(0, 32), 34) + padL(x.exc, 10) + padL(x.net, 9) + padL(x.h1, 9) +
      padL(x.h2, 9) + padL(x.ti, 9) + padL(x.n, 8) + padL(x.turn, 7));
  });
  console.log("\n  ⚠ 本节是**面板池化口径**（不经过 pickDay 的硬门槛与「当日买不到」）⇒ **只作候选名单，不作结论**。");
  console.log("    ★ 已实测：本节筛出的 rev20（面板净 +0.71%、两半段同为正）在**真实路径上是 −1.65%**");
  console.log("      （off −0.10%），dev60 也一样（面板 +1.26% → 真实 +0.11%）。");
  console.log("      ⇒ **面板口径不能当筛子用**（两次都错在同一方向：系统性高估）。");
  console.log("      纪律：要改默认排序，必须直接在真实 pickDay 路径上做 A/B（本文件 ② 节的做法）。");
})();
