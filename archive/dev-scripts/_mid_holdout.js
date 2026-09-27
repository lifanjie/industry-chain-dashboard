/* ============================================================================
 * _mid_holdout.js —— 中线「dev60 vs off」的一次**先切分、后选因子**留出 A/B（预注册）
 *
 * 为什么需要它（《四条逻辑复检与改良方案》§2.2 / §四·3）：
 *   两个长面板的**真实路径**都显示 `dev60` 比现行的 `off` 好（20 日净 +0.57% / +0.58% 对 −0.27% / −0.66%），
 *   但 `dev60` 原本就是在**与评测量重叠**的数据上挑出来的 ⇒ 那不是证据，是循环。
 *   本脚本按预注册判据把它送进一次真正的留出检验。
 *
 * ★ 判据（**跑之前写死，跑完不改**）：
 *   · 切分：**按日期**取评估窗口的前 70% 作训练段、后 30% 作留出段；**只切一次**。
 *   · 训练段门槛：`dev60` 的 20 日**非重叠 t ≥ 2** 且**两半段同号** ⇒ 才算"可送留出"。
 *   · 留出段判据：净超额 > 0 ∧ 非重叠窗口 ≥ 12 ∧ 非重叠 |t| ≥ 2 ⇒ 才算"通过"。
 *   · **通过前后都不改默认**（`CFG.MID_FILTER.independentSort` 保持 `off`），本脚本只读不写。
 *
 * 口径（与 `tools/dev/_logic_verify.js` ② 节逐字一致，否则就成了换口径复核）：
 *   真实 `PC.pickDay(ctx,i,{track:'mid'})` · 新进组（连榜 ≤1）· 池内超额（减当日全池等权）· 扣 0.30% · 20 日
 *
 * 用法：
 *   node --max-old-space-size=4096 archive/dev-scripts/_mid_holdout.js [--days 560]
 *   DSH_DATA_DIR=D:\dsh\backups\longhist\data node ... --days 920     # 换源复核
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "../..");
const OUT = process.env.MH_OUT === "" ? null : (process.env.MH_OUT || path.join(ROOT, "archive/dev-out/_mid_holdout_out.txt"));
if (OUT) fs.writeFileSync(OUT, "", "utf8");
const _log = console.log.bind(console);
console.log = function () {
  const s = Array.prototype.map.call(arguments, x => typeof x === "string" ? x : String(x)).join(" ");
  if (OUT) fs.appendFileSync(OUT, s + "\n", "utf8");
  _log.apply(null, arguments);
};

const PC = require(path.join(ROOT, "src/core/picks_core.js"));
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const args = process.argv.slice(2);
const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
const DAYS = gi("--days", 560);
const H = 20, COST = PC.CFG.roundTripCostPct;

function r2(v) { return v == null || !isFinite(v) ? null : Math.round(v * 100) / 100; }
function r1(v) { return v == null || !isFinite(v) ? null : Math.round(v * 10) / 10; }
function mean(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; }
function sd(a) { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1)); }
function tstat(a) { const s = sd(a); return (a.length > 1 && s > 0) ? mean(a) / (s / Math.sqrt(a.length)) : null; }

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error("[mh] " + ctx.error); process.exit(1); }
const cal = ctx.calendar || [];
const lastI = ctx.n - 1;
const start = Math.max(70, lastI - DAYS), end = lastI - H;
const split = start + Math.floor((end - start + 1) * 0.7) - 1;

console.log("=== 池 " + ctx.stocks.length + " 只 · 日线 " + ctx.n + " 根 · 来源 " + (ctx.barsSource || "—") +
  " · 末日 " + String(ctx.meta.last).slice(0, 10) + " · 往返 " + COST + "%");
console.log("=== 评估窗口 " + cal[start] + " ~ " + cal[end] + "（" + (end - start + 1) + " 天）");
console.log("=== 预注册切分（按日期 70/30，只切一次）：训练 " + cal[start] + "~" + cal[split] + "（" +
  (split - start + 1) + " 天）｜留出 " + cal[split + 1] + "~" + cal[end] + "（" + (end - split) + " 天）");

/* 逐日全池等权 20 日前瞻（超额基准） */
const POOL = {};
for (let i = start; i <= end; i++) {
  const acc = [];
  ctx.stocks.forEach(st => {
    const b = ctx.bars[st.code];
    if (!b || !Array.isArray(b.c) || !(b.c[i] > 0)) return;
    if (i + H < b.c.length && b.c[i + H] > 0) acc.push((b.c[i + H] / b.c[i] - 1) * 100);
  });
  POOL[i] = acc.length ? mean(acc) : null;
}

/* 真实 pickDay 路径：off / dev60 各跑一遍（新进组） */
function runSort(sortKey) {
  const prevSort = PC.CFG.MID_FILTER.independentSort;
  PC.CFG.MID_FILTER.independentSort = sortKey;
  const streak = {}, byDay = {};
  let nPicks = 0;
  try {
    for (let i = start; i <= end; i++) {
      let rows;
      try { rows = PC.pickDay(ctx, i, { track: "mid" }); } catch (e) { rows = []; }
      const cur = {}; rows.forEach(r => cur[r.code] = 1);
      Object.keys(streak).forEach(c => { if (!cur[c]) delete streak[c]; });
      Object.keys(cur).forEach(c => { streak[c] = (streak[c] || 0) + 1; });
      if (i === start) continue;                                   /* warmup */
      const ex = rows.filter(r => (streak[r.code] || 1) <= 1).map(r => {
        const b = ctx.bars[r.code];
        if (!b || !(b.c[i] > 0) || !(i + H < b.c.length) || !(b.c[i + H] > 0) || POOL[i] == null) return null;
        return (b.c[i + H] / b.c[i] - 1) * 100 - POOL[i];
      }).filter(v => v != null);
      if (!ex.length) continue;
      nPicks += ex.length;
      byDay[i] = mean(ex);
    }
  } finally { PC.CFG.MID_FILTER.independentSort = prevSort; }
  return { byDay: byDay, nPicks: nPicks };
}
function stats(byDay, lo, hi) {
  const ks = Object.keys(byDay).map(Number).filter(i => i >= lo && i <= hi).sort((a, b) => a - b);
  const daily = ks.map(i => byDay[i]);
  const mid = Math.floor(daily.length / 2);
  const h1 = mean(daily.slice(0, mid)), h2 = mean(daily.slice(mid));
  const no = []; for (let k = 0; k < daily.length; k += H) no.push(daily[k]);
  return { days: daily.length, net: r2(mean(daily)), gross: r2((mean(daily) || 0) + COST),
    h1: r2(h1), h2: r2(h2), same: (h1 != null && h2 != null) ? ((h1 > 0) === (h2 > 0)) : false,
    t: r1(tstat(daily)), ti: r1(tstat(no)), nIndep: no.length };
}
function line(tag, s) {
  return "   " + tag + "：净 " + s.net + "% · 毛 " + s.gross + "% · 前半 " + s.h1 + " / 后半 " + s.h2 +
    "（" + (s.same ? "同号" : "异号") + "）· 日 t " + s.t + " · 非重叠 t " + s.ti + " · 窗口 " + s.nIndep + " · 日数 " + s.days;
}

const OFF = runSort("off"), DEV = runSort("dev60");
console.log("\n── 训练段（前 70%）—— 门槛：dev60 非重叠 t ≥ 2 且两半段同号");
const trOff = stats(OFF.byDay, start, split), trDev = stats(DEV.byDay, start, split);
console.log(line("off  ", trOff)); console.log(line("dev60", trDev));
const trainPass = (trDev.ti != null && Math.abs(trDev.ti) >= 2) && trDev.same;
console.log("   ⇒ 训练段门槛：" + (trainPass ? "**通过** ⇒ 可送留出" : "**未通过** ⇒ 按判据不该进留出（下面仍报留出数，只作信息）"));

console.log("\n── 留出段（后 30%）—— 判据：净 > 0 ∧ 窗口 ≥ 12 ∧ 非重叠 |t| ≥ 2");
const hoOff = stats(OFF.byDay, split + 1, end), hoDev = stats(DEV.byDay, split + 1, end);
console.log(line("off  ", hoOff)); console.log(line("dev60", hoDev));
const pass = (hoDev.net > 0) && (hoDev.nIndep >= 12) && (Math.abs(hoDev.ti == null ? 0 : hoDev.ti) >= 2);
const why = [hoDev.net > 0 ? null : "净 ≤ 0", hoDev.nIndep >= 12 ? null : "窗口 < 12",
  Math.abs(hoDev.ti == null ? 0 : hoDev.ti) >= 2 ? null : "非重叠 |t| < 2"].filter(Boolean);
console.log("\n=== 结论（预注册判据，跑完不改）：" + (pass
  ? "**通过** —— 但仍**不改默认**（`independentSort` 保持 off），只登记；改默认需一次人工提交。"
  : "**未通过**（" + why.join("；") + "）⇒ `dev60` 不转正，继续停在候选。"));
console.log("=== 默认未动：CFG.MID_FILTER.independentSort = " + PC.CFG.MID_FILTER.independentSort +
  "（本脚本只读数据、不写任何文件）");
