/* ============================================================================
 * _ls_tight_walkforward.js —— 左侧「紧档」候选的**走查复核台**（预注册，不改默认）
 *
 * 候选登记在 `src/core/signals_core.js` 的 `LS_TIGHT_CANDIDATE`（frozenAt / params / 判据 / 训练依据）。
 * 本脚本只做一件事：**按登记里的判据**，在**冻结日之后的新样本**上复核它。
 * 冻结日之前的数据**一律算训练段**（已经用来挑出这个候选了），不许再拿来判。
 *
 * 口径与 `tools/dev/_logic_verify.js` ③ 节**逐字一致**（否则"复核"会变成换口径复核）：
 *   左侧低位转折触发：收盘 < MA60 且 61 日区间位 ≤ posMax 且 当日涨 ≥ chgMin 且 量比 ≥ volX
 *   成交：当日收盘；超额：减当日全池等权；成本：往返 0.30%；t：日级 t 与**非重叠 t**（每 h 天取一格）
 *
 * 用法：
 *   node --max-old-space-size=4096 archive/dev-scripts/_ls_tight_walkforward.js [--after=YYYY-MM-DD]
 *   DSH_DATA_DIR=D:\dsh\backups\longhist\data node ...      # 换源复核（另一条复权序列）
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "../..");
const OUT = process.env.LW_OUT === "" ? null : (process.env.LW_OUT || path.join(ROOT, "archive/dev-out/_ls_tight_walkforward_out.txt"));
if (OUT) fs.writeFileSync(OUT, "", "utf8");
const _log = console.log.bind(console);
console.log = function () {
  const s = Array.prototype.map.call(arguments, x => typeof x === "string" ? x : String(x)).join(" ");
  if (OUT) fs.appendFileSync(OUT, s + "\n", "utf8");
  _log.apply(null, arguments);
};

const PC = require(path.join(ROOT, "src/core/picks_core.js"));
const Signals = require(path.join(ROOT, "src/core/signals_core.js"));
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const CAND = Signals.LS_TIGHT_CANDIDATE;
const args = process.argv.slice(2);
const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? String(args[i + 1]) : d; };
const COST = PC.CFG.roundTripCostPct;
const H = CAND.mainH;
const DEF = { posMax: Signals.CFG.ls.posMax, chgMin: Signals.CFG.ls.chgMin, volX: Signals.CFG.ls.volX };

function r2(v) { return v == null || !isFinite(v) ? null : Math.round(v * 100) / 100; }
function r1(v) { return v == null || !isFinite(v) ? null : Math.round(v * 10) / 10; }
function mean(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; }
function sd(a) { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1)); }
function tstat(a) { const s = sd(a); return (a.length > 1 && s > 0) ? mean(a) / (s / Math.sqrt(a.length)) : null; }
const ymd = d => String(d == null ? "" : d).replace(/[^0-9]/g, "").slice(0, 8);

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error("[lw] " + ctx.error); process.exit(1); }
const cal = ctx.calendar || [];
const LAST = ctx.n - 1;
const AFTER = gi("--after", CAND.frozenAt);
const WARM = 62;

/* 逐日全池等权前瞻（超额基准） */
const POOL = {};
for (let i = WARM; i <= LAST; i++) {
  const acc = [];
  ctx.stocks.forEach(st => {
    const b = ctx.bars[st.code];
    if (!b || !Array.isArray(b.c) || !(b.c[i] > 0)) return;
    if (i + H < b.c.length && b.c[i + H] > 0) acc.push((b.c[i + H] / b.c[i] - 1) * 100);
  });
  POOL[i] = acc.length ? mean(acc) : null;
}

function leftTurns(p, lo, hi) {
  const sel = [];
  for (let i = Math.max(WARM, lo); i <= hi; i++) {
    const rows = [];
    ctx.stocks.forEach(st => {
      const b = ctx.bars[st.code];
      if (!b || !Array.isArray(b.c) || b.c.length < 62 || !(b.c[i] > 0)) return;
      const c = b.c, px = c[i];
      let s = 0; for (let k = i - 59; k <= i; k++) { if (!(c[k] > 0)) return; s += c[k]; }
      const ma60 = s / 60;
      if (!(px < ma60)) return;
      const w = c.slice(i - 60, i + 1), hiP = Math.max.apply(null, w), loP = Math.min.apply(null, w);
      const pos = hiP > loP ? (px - loP) / (hiP - loP) * 100 : null;
      if (!(pos != null && pos <= p.posMax)) return;
      if (!(c[i - 1] > 0)) return;
      if (!((px / c[i - 1] - 1) * 100 >= p.chgMin)) return;
      let vr = null;
      if (Array.isArray(b.v)) {
        const off = b.c.length - b.v.length, k = i - off;
        if (k >= 5 && k < b.v.length) {
          let s2 = 0, n = 0; for (let j = k - 5; j < k; j++) { if (b.v[j] > 0) { s2 += b.v[j]; n++; } }
          if (n === 5 && b.v[k] > 0) vr = b.v[k] / (s2 / 5);
        }
      }
      if (!(vr != null && vr >= p.volX)) return;
      rows.push({ code: st.code });
    });
    sel.push({ i: i, rows: rows });
  }
  return sel;
}
function evaluate(sel, lo, hi) {
  /* 只统计落在 [lo, hi] 的日次（走查段），其余一律当训练段 */
  const raw = [], daily = [], h1 = [], h2 = [];
  let nDays = 0, nPicks = 0;
  const mid = Math.floor(sel.filter(d => d.i >= lo && d.i <= hi).length / 2);
  let di = -1;
  sel.forEach(d => {
    if (d.i < lo || d.i > hi) return;
    di++;
    nDays++;
    const vals = [];
    d.rows.forEach(r => {
      const b = ctx.bars[r.code];
      if (!(d.i + H < b.c.length) || !(b.c[d.i + H] > 0) || POOL[d.i] == null) return;
      const ex = (b.c[d.i + H] / b.c[d.i] - 1) * 100 - POOL[d.i];
      vals.push(ex); raw.push(ex);
      (di < mid ? h1 : h2).push(ex);
    });
    nPicks += vals.length;
    if (vals.length) daily.push(mean(vals));
  });
  const no = []; for (let k = 0; k < daily.length; k += H) no.push(daily[k]);
  return { days: nDays, n: nPicks, rawCount: raw.length,
    mean: r2(mean(raw)), net: r2((mean(raw) || 0) - COST),
    med: null, h1: r2(mean(h1)), h2: r2(mean(h2)), t: r1(tstat(daily)), ti: r1(tstat(no)), nIndep: no.length,
    freq: nDays ? r1(nPicks / nDays) : null };
}

console.log("=== 候选：" + CAND.label + "（frozenAt **" + CAND.frozenAt + "**）");
console.log("=== 默认 " + JSON.stringify(DEF) + " → 紧档 " + JSON.stringify(CAND.params) + " · 主口径 " + H + " 日 · 往返 " + COST + "%");
console.log("=== 数据 池 " + ctx.stocks.length + " 只 · 日线 " + ctx.n + " 根 · 末日 " + String(ctx.meta.last).slice(0, 10) +
  " · 来源 " + (ctx.barsSource || "—"));
console.log("=== 判据（预注册）：新样本 净超额 > 0 ∧ 非重叠窗口 ≥ 12 ∧ 两半段同号 ∧ 非重叠 |t| ≥ 2");

/* 训练段（全区间，仅作对照 —— 不许用它判） */
const all = evaluate(leftTurns(DEF, WARM, LAST - H), WARM, LAST - H);
const allT = evaluate(leftTurns(CAND.params, WARM, LAST - H), WARM, LAST - H);
console.log("\n── 训练段对照（全区间 " + (cal[WARM] || WARM) + " ~ " + (cal[LAST - H] || (LAST - H)) + "，**不作判据**）");
console.log("   默认档：净 " + all.net + "% · 日 t " + all.t + " · 非重叠 t " + all.ti + " · " + all.freq + " 次/天 · n=" + all.n);
console.log("   紧  档：净 " + allT.net + "% · 日 t " + allT.t + " · 非重叠 t " + allT.ti + " · " + allT.freq + " 次/天 · n=" + allT.n);

/* 走查段（冻结日之后） */
let first = -1;
for (let i = 0; i < cal.length; i++) { if (ymd(cal[i]) > ymd(AFTER)) { first = i; break; } }
const lo = first < 0 ? LAST + 1 : Math.max(WARM, first);
const hi = LAST - H;
console.log("\n── 走查段（冻结日之后）：" + (lo > hi ? "**0 个可用交易日**（最早的可用日已超出前瞻窗口需要）"
  : (cal[lo] + " ~ " + cal[hi] + "（" + (hi - lo + 1) + " 天）")));
if (lo > hi) {
  console.log("   ⇒ 新样本 0 天：按判据**样本不足 ⇒ 未过**（既不许转正，也不许因为没样本就撤掉候选）。");
} else {
  const nw = evaluate(leftTurns(DEF, lo, hi), lo, hi);
  const nt = evaluate(leftTurns(CAND.params, lo, hi), lo, hi);
  const same = (nt.h1 != null && nt.h2 != null) ? ((nt.h1 > 0) === (nt.h2 > 0)) : false;
  const ok = (nt.net > 0) && (nt.nIndep >= 12) && same && (Math.abs(nt.ti == null ? 0 : nt.ti) >= 2);
  console.log("   默认档：净 " + nw.net + "% · 非重叠 t " + nw.ti + " · 窗口 " + nw.nIndep + " · n=" + nw.n);
  console.log("   紧  档：净 " + nt.net + "% · 前半 " + nt.h1 + " · 后半 " + nt.h2 + " · 非重叠 t " + nt.ti + " · 窗口 " + nt.nIndep + " · n=" + nt.n);
  console.log("   ⇒ 判读：" + (ok ? "**通过**（仍需一次人工提交才改 CFG.ls）"
    : "未过 —— " + [nt.net > 0 ? null : "净 ≤ 0", nt.nIndep >= 12 ? null : "窗口 < 12",
      same ? null : "两半段不同号", Math.abs(nt.ti == null ? 0 : nt.ti) >= 2 ? null : "非重叠 |t| < 2"].filter(Boolean).join("；")));
}
console.log("\n=== 默认一行未动：CFG.ls = " + JSON.stringify(Signals.CFG.ls) + "（本脚本只读，不写任何文件）");
