const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* ============================================================================
 * _rsp_study.js —— 「强势股回踩（右侧低吸）」是否比「追突破」更能赚钱：**事件研究**
 *
 * 上一支 _mom_study.js 已证明：按「近期涨幅/区间位/创新高」分档，5 档（最强）的前瞻超额
 * 并不优于 1 档，20 日反而是最差的一档。所以「买正在大涨的票」这条直觉在数据上不成立。
 * 但用户真正想要的是**能操作**的强势股方案。剩下的唯一说得通的形态是：
 *
 *   右侧 = 趋势已启动（站上 MA60、近 20 日有实质涨幅）
 *   低吸 = 价格回落到 MA10/MA20 附近（不是追在 60 日新高上）
 *   ——也就是"强势股回踩"，与传统左侧（超跌 + 低位，如 leftside_core 的 pos≤35%）**完全不同**。
 *
 * 本脚本用事件研究（event study）逐条量它的前瞻**池内超额**：
 *   · 事件不重叠：同一只票在冷却期内只记第一次（否则一次回踩被记十几天，t 值虚高）
 *   · 逐日算完再平均；t 按日算；非重叠 t 每 h 天取一格
 *   · 报两半段（前后各一半交易日）；只有两半同号才算稳定
 *   · 次日**开盘**成交口径（回踩单本来就是预挂限价，不是收盘追）
 *   · 与同期的「入选短线 v2 榜」平均超额做对照（同一段、同一口径）
 *
 * 用法：node --max-old-space-size=4096 _rsp_study.js [--code 600641]
 * ==========================================================================*/
"use strict";
const PC = require("../../src/core/picks_core.js");
const fs = require("fs");
const path = require("path");

/* ★ 输出**由脚本自己写 UTF-8**（见 _mom_study.js 同一段注释）：PowerShell 的 `>` 会写坏中文。
 * SEL_OUT="" 可关闭、只看终端。
 * ⚠ 2026-10-01（N331）改：默认落点从**仓库根**改成 `os.tmpdir()` —— 原默认会在项目根留下
 *   `_rsp_study_out.txt`，而 `scripts/lint.js` 的结构门禁把它判成「不在预期清单里（应归档或忽略）」⇒
 *   照文档跑一次这条判据命令，整门就红了（本轮实测踩到：PowerShell 里 `$env:SEL_OUT=""` 传到子进程时
 *   可能被当成"未设置"，于是走了默认落点）。 */
const OUT = process.env.SEL_OUT === "" ? null : (process.env.SEL_OUT || path.join(require("os").tmpdir(), "_rsp_study_out.txt"));
if (OUT) fs.writeFileSync(OUT, "", "utf8");
const _log = console.log.bind(console);
console.log = function () {
  const s = Array.prototype.map.call(arguments, x => typeof x === "string" ? x : String(x)).join(" ");
  if (OUT) fs.appendFileSync(OUT, s + "\n", "utf8");
  _log.apply(null, arguments);
};

const HS = [1, 3, 5, 10, 20];
const COOL = 10;                                  // 事件冷却期（交易日）：同一只票 10 日内只记一次

/* ★ N334：`--from=YYYY-MM-DD` 只取**该日之后**的交易日（预注册走查用 —— 冻结日之后才算"新样本"）；
 *   `--json` 另出机器面（`__RSP_JSON__` 一行），供 `tools/gate_walkforward.js` 套**预注册判据**。
 *   ⚠ 这一支**不是**第二份事件研究：切片加在**同一个** `dayRecs` 上、口径一字未改 ——
 *     本仓吃过"同一形态两份实现、各自漂移"的亏，所以宁可给旧脚本加参数，也不新写一份。 */
const FROM = (function () {
  const i = process.argv.indexOf("--from");
  if (i >= 0 && process.argv[i + 1]) return String(process.argv[i + 1]).slice(0, 10);
  const eq = process.argv.filter(a => a.indexOf("--from=") === 0)[0];
  return eq ? eq.slice(7, 17) : null;
})();
const JSON_OUT = process.argv.indexOf("--json") >= 0;
const JSONOUT = [];

function r2(v) { return v == null || !isFinite(v) ? null : Math.round(v * 100) / 100; }
function r1(v) { return v == null || !isFinite(v) ? null : Math.round(v * 10) / 10; }
function mean(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; }
function stdev(a) { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1)); }
function tstat(a) { const sd = stdev(a); return (a.length > 1 && sd > 0) ? mean(a) / (sd / Math.sqrt(a.length)) : null; }
function med(a) { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
function ma(c, i, n) { if (i + 1 < n) return null; let s = 0; for (let k = i - n + 1; k <= i; k++) { if (!(c[k] > 0)) return null; s += c[k]; } return s / n; }
function amt(bars, code, i) { const b = bars[code]; if (!b || !Array.isArray(b.v)) return null; const off = b.c.length - b.v.length; const k = i - off; if (k < 0 || k >= b.v.length) return null; const v = b.v[k]; return (v == null || !(v > 0)) ? null : v * 100 * b.c[i] / 1e8; }

const t0 = Date.now();
const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error("[rsp] " + ctx.error); process.exit(1); }
const bars = ctx.bars, stocks = ctx.stocks, cal = ctx.calendar || [], N = ctx.n;
console.log("=== 池 " + stocks.length + " 只 · 日线 " + N + " 根 · 日历 " + (ctx.calendarExact ? "精确" : "缺失") +
  " · 末日 " + String(ctx.meta.last).slice(0, 10) + " · 往返成本 " + PC.CFG.roundTripCostPct + "%");

/* ── point-in-time 主力资金流（新浪口径，flows_long.js）────────────────
 * qsUp / qsDiv / qMom 三个信号都要"当日主力净流入的**符号**"。flows_long 是**唯一**的
 * point-in-time 主力流长历史（history/ 存档只有最近 ~30 天；东财 f62 不可回放）。
 * ⚠ 口径陷阱（台账 L24）：flows_long 的 532 个交易日是**并集**，其中只有 **300 天**覆盖 ≥700 只
 *   ⇒ 这三个信号的"有效样本天数"必须报事件天数，不能报名义窗口；且新浪 netamount 与生产快照的
 *   东财 f62 口径不同（约 1.6 倍）—— 这里**只用符号**（>0 / <0），不用量级。 */
const flowAt = {};                       // code → { "YYYYMMDD": mainFlow }
(function () {
  let FL = null;
  try { FL = require(path.join(DATA, "flows_long.js")).FLOWS_LONG; } catch (e) { FL = null; }
  if (FL) Object.keys(FL).forEach(code => {
    const m = {}; FL[code].forEach(r => { m[String(r[0]).replace(/-/g, "")] = r[1]; });
    flowAt[code] = m;
  });
})();
const grades = ctx.grades || {};
/* ⚠ qMom 的「质量 A/B」来自 **当前快照**（fin_data，point-in-time 不可得）—— 给历史日打分有前视偏差
 * （L24 同款教训：含/不含前视项会给方向相反的结论）。所以 qMom 的结果必须标注这条 caveat。 */
const GRADE_OK = g => g === "A" || g === "B";

/* ── 逐日截面：因子 + 前瞻（收盘/次日开盘两种口径的池内超额） ──────────────── */
const start = 121, end = N - 1 - Math.max.apply(null, HS);
const dayRecs = [];
for (let i = start; i <= end; i++) {
  /* ★ N334：只取 frozenAt **之后**的交易日（`cal[i]` 是 YYYY-MM-DD）——
   *   特征窗口仍用完整历史（这里是"样本切片"，不是"数据切片"）⇒ 与全窗口跑的每一天逐位相同。 */
  if (FROM && cal.length && String(cal[i]).slice(0, 10) <= FROM) continue;
  const rows = [];
  stocks.forEach(st => {
    const b = bars[st.code]; if (!b || !Array.isArray(b.c) || b.c.length <= i) return;
    const c = b.c, p = c[i]; if (!(p > 0)) return;
    const m5 = ma(c, i, 5), m10 = ma(c, i, 10), m20 = ma(c, i, 20), m60 = ma(c, i, 60);
    const r5 = i >= 5 ? (p / c[i - 5] - 1) * 100 : null;
    const r20 = i >= 20 ? (p / c[i - 20] - 1) * 100 : null;
    const r60 = i >= 60 ? (p / c[i - 60] - 1) * 100 : null;
    const w60 = c.slice(Math.max(0, i - 60), i + 1), hi60 = Math.max.apply(null, w60), lo60 = Math.min.apply(null, w60);
    const pos60 = hi60 > lo60 ? (p - lo60) / (hi60 - lo60) * 100 : null;
    const hi60prev = i >= 60 ? Math.max.apply(null, c.slice(i - 60, i)) : null;
    const newhi = hi60prev != null && p >= hi60prev ? 1 : 0;
    let daysSinceHi = null;                          // 距上一次 60 日新高的交易日数
    if (i >= 60) { for (let k = i; k >= Math.max(61, i - 60); k--) { if (c[k] >= Math.max.apply(null, c.slice(k - 60, k))) { daysSinceHi = i - k; break; } } }
    const a = amt(bars, st.code, i);
    const f = {}, fo = {};
    const e = PC.entryOpenAt(bars, st.code, i);
    HS.forEach(h => {
      if (i + h <= c.length - 1 && c[i + h] > 0) {
        f[h] = (c[i + h] / p - 1) * 100;
        if (e && e.ok && e.price > 0) fo[h] = (c[i + h] / e.price - 1) * 100;
      }
    });
    rows.push({ code: st.code, name: st.name, price: p, chg1: i >= 1 && c[i - 1] > 0 ? (p / c[i - 1] - 1) * 100 : null,
      m5: m5, m10: m10, m20: m20, m60: m60, r5: r5, r20: r20, r60: r60, pos60: pos60, newhi: newhi,
      daysSinceHi: daysSinceHi, dev20: m20 ? (p / m20 - 1) * 100 : null, dev10: m10 ? (p / m10 - 1) * 100 : null,
      dev60: m60 ? (p / m60 - 1) * 100 : null, amt: a, f: f, fo: fo,
      mainFlow: (flowAt[st.code] && flowAt[st.code][String(cal.length ? cal[i] : i).replace(/-/g, "")] != null)
        ? flowAt[st.code][String(cal.length ? cal[i] : i).replace(/-/g, "")] : null,
      grade: grades[st.code] || null });
  });
  if (rows.length < 20) continue;
  HS.forEach(h => {
    const mf = mean(rows.map(r => r.f[h]).filter(x => x != null));
    const mo = mean(rows.map(r => r.fo[h]).filter(x => x != null));
    rows.forEach(r => { r.e = r.e || {}; r.eo = r.eo || {};
      r.e[h] = (r.f[h] != null && mf != null) ? r.f[h] - mf : null;
      r.eo[h] = (r.fo[h] != null && mo != null) ? r.fo[h] - mo : null; });
  });
  dayRecs.push({ i: i, date: cal.length ? String(cal[i]).replace(/-/g, "") : String(i), rows: rows });
}
const MID = Math.floor(dayRecs.length / 2);
console.log("=== 事件窗口 " + dayRecs.length + " 个交易日" + (dayRecs.length
  ? "（" + dayRecs[0].date + " ~ " + dayRecs[dayRecs.length - 1].date + "）"
  : "（**空**：`--from " + (FROM || "?") + "` 之后没有交易日 ⇒ 0 天新样本；下面各表都会是空表，这是正常的）"));

/* ── 事件定义（全部只用 T 日及之前的数据） ──────────────────────────────── */
const RULES = [
  { key: "rsp", label: "强势回踩：站上MA60 + 20日涨幅≥20% + 现价在 MA20 ±3% 内",
    hit: r => r.r20 != null && r.dev60 != null && r.r20 >= 20 && r.dev60 > 0 && r.dev20 != null && Math.abs(r.dev20) <= 3 },
  { key: "rsp10", label: "强势回踩（MA10 版）：同上但现价在 MA10 ±3% 内",
    hit: r => r.r20 != null && r.dev60 != null && r.r20 >= 20 && r.dev60 > 0 && r.dev10 != null && Math.abs(r.dev10) <= 3 },
  { key: "firstPull", label: "首次回踩：近 10 日内创过 60 日新高 + 20日涨幅≥20% + 现价在 MA20 ±3% 内",
    hit: r => r.daysSinceHi != null && r.daysSinceHi <= 10 && r.r20 != null && r.r20 >= 20 && r.dev20 != null && Math.abs(r.dev20) <= 3 },
  { key: "rspTight", label: "高位横盘：区间位≥70% + 20日涨幅≥15% + 5日涨幅 |·|≤5% + 距今高 ≤8 日",
    hit: r => r.pos60 != null && r.pos60 >= 70 && r.r20 != null && r.r20 >= 15 && r.r5 != null && Math.abs(r.r5) <= 5 &&
      r.daysSinceHi != null && r.daysSinceHi <= 8 },
  { key: "breakout", label: "【对照】突破：站上MA60 + 20日涨幅≥20% + 今创 60 日新高（=追涨）",
    hit: r => r.r20 != null && r.dev60 != null && r.r20 >= 20 && r.dev60 > 0 && r.newhi === 1 },
  { key: "chaseAll", label: "【对照】无脑追：20 日涨幅 ≥ 30%（不看形态）",
    hit: r => r.r20 != null && r.r20 >= 30 },
  { key: "leftClassic", label: "【对照】传统左侧：收盘 < MA60 且 区间位 ≤ 35%",
    hit: r => r.dev60 != null && r.dev60 < 0 && r.pos60 != null && r.pos60 <= 35 }
];

/* ── 事件聚合（含冷却期，避免重叠事件把 t 抬高） ─────────────────────────── */
function collect(rule, cool) {
  const lastHit = {};                              // code → 上次计入事件的 bar 下标
  const ev = [];                                   // {di, i, row}
  dayRecs.forEach((d, di) => {
    d.rows.forEach(r => {
      if (!rule.hit(r)) return;
      if (cool > 0 && lastHit[r.code] != null && d.i - lastHit[r.code] < cool) return;
      lastHit[r.code] = d.i;
      ev.push({ di: di, i: d.i, r: r });
    });
  });
  return ev;
}
function statsFor(ev, field, h, amtMin) {
  const raw = [], perDay = [], d1 = [], d2 = [], poolDay = [];
  const byDay = {}, evDay = {};
  ev.forEach(e => {
    if (amtMin > 0 && !(e.r.amt != null && e.r.amt >= amtMin)) return;
    const v = e.r[field] ? e.r[field][h] : null;
    if (v == null || !isFinite(v)) return;
    raw.push(v);
    (e.di < MID ? d1 : d2).push(v);
    (byDay[e.di] = byDay[e.di] || []).push(v);
    evDay[e.di] = 1;
  });
  const days = Object.keys(byDay).map(k => +k).sort((a, b) => a - b);
  const daily = days.map(k => mean(byDay[k]));
  const poolVals = [];
  days.forEach(k => { dayRecs[k].rows.forEach(r => { const v = r[field] ? r[field][h] : null; if (v != null && isFinite(v)) poolVals.push(v); }); });
  const no = []; for (let k = 0; k < daily.length; k += h) no.push(daily[k]);
  return {
    n: raw.length, days: days.length,
    mean: r2(mean(raw)), median: r2(med(raw)),
    win: raw.length ? r1(raw.filter(x => x > 0).length / raw.length * 100) : null,
    net: r2((mean(raw) || 0) - PC.CFG.roundTripCostPct),
    h1: r2(mean(d1)), h2: r2(mean(d2)),
    t: r1(tstat(daily)), tIndep: r1(tstat(no)), nIndep: no.length,
    poolMean: r2(mean(poolVals)),
    freqPct: r1(days.length / dayRecs.length * 100)
  };
}
/* 量能状态条件化 —— **必须做**：§九十八 已实测同一形态的超额由大盘量能状态决定
 * （放量 +0.59%/5日 t2.6 对 缩量 −0.62% t−2.4），所以池化口径的正均值可能只是
 * "这段样本放量天多"。本函数按 ctx.volStateAt 逐日分状态重报同一批事件。 */
function statesFor(ev, field, h, amtMin) {
  const out = { byState: {}, missing: 0, daysByState: {} };
  const stateOfDay = {};
  dayRecs.forEach(d => {
    const st = ctx.volStateAt ? ctx.volStateAt(d.i) : null;
    stateOfDay[d.i] = st;
    if (st) out.daysByState[st] = (out.daysByState[st] || 0) + 1;
  });
  ev.forEach(e => {
    if (amtMin > 0 && !(e.r.amt != null && e.r.amt >= amtMin)) return;
    const v = e.r[field] ? e.r[field][h] : null;
    if (v == null || !isFinite(v)) return;
    const st = stateOfDay[e.i];
    if (!st) { out.missing++; return; }
    (out.byState[st] = out.byState[st] || {}).raw = out.byState[st].raw || [];
    out.byState[st].raw.push(v);
    (out.byState[st].byDay = out.byState[st].byDay || {});
    (out.byState[st].byDay[e.di] = out.byState[st].byDay[e.di] || []).push(v);
  });
  Object.keys(out.byState).forEach(st => {
    const B = out.byState[st];
    const days = Object.keys(B.byDay).map(k => +k).sort((a, b) => a - b);
    const daily = days.map(k => mean(B.byDay[k]));
    const no = []; for (let k = 0; k < daily.length; k += h) no.push(daily[k]);
    B.n = B.raw.length; B.days = days.length;
    B.mean = r2(mean(B.raw)); B.median = r2(med(B.raw));
    B.win = B.raw.length ? r1(B.raw.filter(x => x > 0).length / B.raw.length * 100) : null;
    B.t = r1(tstat(daily)); B.tIndep = r1(tstat(no)); B.nIndep = no.length;
    B.net = r2((mean(B.raw) || 0) - PC.CFG.roundTripCostPct);
    /* ★ N334：该状态的**两半段**（判据要"同号"）—— 与池化口径同款：按事件序对半 */
    const mid = Math.floor(B.raw.length / 2);
    B.h1 = r2(mean(B.raw.slice(0, mid))); B.h2 = r2(mean(B.raw.slice(mid)));
  });
  return out;
}
function pad(s, n) { s = String(s == null ? "—" : s); while (s.length < n) s = " " + s; return s; }
function padR(s, n) { s = String(s == null ? "—" : s); while (s.length < n) s = s + " "; return s; }

function runRule(rule, cool, amtMin) {
  const ev = collect(rule, cool);
  console.log("\n############################################################");
  console.log("## " + rule.label);
  console.log("   事件 " + ev.length + " 个（冷却 " + cool + " 日" + (amtMin > 0 ? "，只算成交额 ≥" + amtMin + "亿" : "") +
    "）· 覆盖 " + r1(ev.length && new Set(ev.map(e => e.di)).size / dayRecs.length * 100) + "% 的交易日");
  ["eo", "e"].forEach(field => {
    console.log("\n  " + (field === "eo" ? "【次日开盘成交】" : "【当日收盘成交】") + " 池内超额%");
    console.log("    " + padR("期限", 7) + pad("事件数", 8) + pad("日均值", 9) + pad("净超额", 9) + pad("中位", 9) +
      pad("胜率%", 8) + pad("前半", 9) + pad("后半", 9) + pad("日t", 8) + pad("非重叠t", 9) + pad("窗口", 7) + pad("全池均值", 10));
    HS.forEach(h => {
      const s = statsFor(ev, field, h, amtMin);
      console.log("    " + padR(h + "日", 7) + pad(s.n, 8) + pad(s.mean, 9) + pad(s.net, 9) + pad(s.median, 9) +
        pad(s.win, 8) + pad(s.h1, 9) + pad(s.h2, 9) + pad(s.t, 8) + pad(s.tIndep, 9) + pad(s.nIndep, 7) + pad(s.poolMean, 10));
    });
  });
  /* 量能状态条件化：§九十八 的结论是"同一形态的超额由状态决定"，这里必须复核，
   * 否则池化口径的正均值可能只是"这段样本放量天多"。 */
  console.log("\n  【按大盘量能状态分档 · 次日开盘成交】池内超额%（状态由 ctx.volStateAt 逐日给定）");
  const st = statesFor(ev, "eo", 5, amtMin);
  /* ★ N334：机器面（供 `tools/gate_walkforward.js` 套预注册判据；只搬运标量，不搬 raw/byDay） */
  JSONOUT.push({ rule: rule.key, from: FROM, sampleDays: dayRecs.length, daysByState: st.daysByState,
    byState: Object.keys(st.byState).reduce((o, k) => {
      const B = st.byState[k];
      o[k] = { n: B.n, days: B.days, mean: B.mean, net: B.net, t: B.t, tIndep: B.tIndep, nIndep: B.nIndep, h1: B.h1, h2: B.h2 };
      return o;
    }, {}) });
  const stNames = Object.keys(st.byState);
  console.log("    该因子窗口内各状态天数：" + JSON.stringify(st.daysByState));
  if (!stNames.length) console.log("    " + (dayRecs.length === 0
    ? "**0 天新样本**（`--from` 之后没有交易日）⇒ 这一节判不了，不是「volStateAt 不可用」"
    : "（volStateAt 不可用 → 无法条件化，只能报池化口径）"));
  else {
    console.log("    " + padR("状态", 8) + pad("事件数", 8) + pad("日均值", 9) + pad("净超额", 9) + pad("中位", 9) +
      pad("胜率%", 8) + pad("日t", 8) + pad("非重叠t", 9) + pad("窗口", 7) + pad("覆盖天数", 9));
    stNames.forEach(s => {
      const B = st.byState[s];
      console.log("    " + padR(s, 8) + pad(B.n, 8) + pad(B.mean, 9) + pad(B.net, 9) + pad(B.median, 9) +
        pad(B.win, 8) + pad(B.t, 8) + pad(B.tIndep, 9) + pad(B.nIndep, 7) + pad(B.days, 9));
    });
    /* 每个状态 × 每个期限一行：找出"哪个状态哪个期限真的可用" */
    HS.forEach(h => {
      const s2 = statesFor(ev, "eo", h, amtMin);
      const line = stNames.map(s => {
        const B = s2.byState[s] || {};
        return s + " " + (B.mean == null ? "—" : B.mean) + "%(t" + (B.t == null ? "—" : B.t) + "/i" + (B.tIndep == null ? "—" : B.tIndep) + ")";
      });
      console.log("      " + padR(h + "日", 6) + line.join("   "));
    });
  }
}
RULES.forEach(rl => runRule(rl, COOL, 0));
runRule(RULES[0], COOL, 2);                        // 加成交额约束（可成交性）
runRule(RULES[3], COOL, 2);
/* ★ 左侧的「转折触发」也分量能状态 —— 用户要求"左右两侧各自独立成规则"，
 *   所以要能给左侧也写出一条有依据的状态适用条件，而不是只写"左侧没优势"。
 *   触发口径与 signals_core.ls / leftside_core.verify 一致：低位 + 当日涨 ≥ chgMin + 量比 ≥ volX。
 *   量比 = 当日量 / 前 5 日均量，需现算（每日截面里没存）。 */
function volRatioAt(code, i) {
  const b = bars[code];
  if (!b || !Array.isArray(b.v) || !Array.isArray(b.c)) return null;
  const off = b.c.length - b.v.length, k = i - off;
  if (k < 5 || k >= b.v.length) return null;
  let s = 0, n = 0;
  for (let j = k - 5; j < k; j++) { const v = b.v[j]; if (v == null || !(v > 0)) return null; s += v; n++; }
  if (n < 5 || !(b.v[k] > 0)) return null;
  return b.v[k] / (s / n);
}
const VR = {};
dayRecs.forEach(d => d.rows.forEach(r => {
  const key = r.code + "@" + d.i;
  VR[key] = volRatioAt(r.code, d.i);
  r.vol = VR[key];
  /* 区间位%：与左侧池同口径（近 61 根收盘） */
  const b = bars[r.code];
  if (b && i_in(b, d.i)) {
    const c = b.c, w = c.slice(Math.max(0, d.i - 60), d.i + 1);
    const hi = Math.max.apply(null, w), lo = Math.min.apply(null, w);
    r.pos60 = hi > lo ? (c[d.i] - lo) / (hi - lo) * 100 : null;
  }
}));
function i_in(b, i) { return i >= 0 && i < b.c.length; }
runRule({ key: "lsTurn", label: "【左侧】低位转折触发（<MA60 且 区间位 ≤35% + 当日涨 ≥2% + 量比 ≥1.3）",
  hit: r => r.dev60 != null && r.dev60 < 0 && r.pos60 != null && r.pos60 <= 35 &&
    r.chg1 != null && r.chg1 >= 2 && r.vol != null && r.vol >= 1.3 }, COOL, 0);

/* ── ★ 6 信号业绩验证（本脚本口径：次日开盘成交 · 事件冷却 10 日 · 池内超额 · 扣 0.30% · 主口径 5 日）──
 * 这是「信号本身有没有池内超额」的读数，与 stateGates 的「什么量能状态下可用」是两回事。
 * 每个信号都报 净超额 / 中位数 / 胜率 / 非重叠 t / 触发次数 / 事件天数 + 状态分档（≥2 状态同号是判据之一）。
 * ⚠ qsUp/qsDiv/qMom 的主力流是**新浪口径、只用符号**；qMom 的质量 A/B 是**当前快照（前视）**。 */
const SIGNAL_RULES = [
  { key: "lsTurn", label: "低位转折（<MA60 且区间位≤35% + 涨≥2% + 量比≥1.3）",
    hit: r => r.dev60 != null && r.dev60 < 0 && r.pos60 != null && r.pos60 <= 35 &&
      r.chg1 != null && r.chg1 >= 2 && r.vol != null && r.vol >= 1.3 },
  { key: "lsPool", label: "低位观察（观察池：收盘<MA60 且区间位≤35%）",
    hit: r => r.dev60 != null && r.dev60 < 0 && r.pos60 != null && r.pos60 <= 35 },
  { key: "rightSide", label: "强势回踩（站上MA60 + 20日≥20% + 回 MA10±3%）",
    hit: r => r.r20 != null && r.dev60 != null && r.r20 >= 20 && r.dev60 > 0 &&
      r.dev10 != null && Math.abs(r.dev10) <= 3 },
  { key: "qsUp", label: "量价齐升（20日>3% ∧ 主力净流入>0 ∧ 当日涨>0）",
    hit: r => r.r20 != null && r.r20 > 3 && r.mainFlow != null && r.mainFlow > 0 &&
      r.chg1 != null && r.chg1 > 0 },
  { key: "qsDiv", label: "资金背离（20日>5% ∧ 主力净流出<0 ∧ 当日跌<0）",
    hit: r => r.r20 != null && r.r20 > 5 && r.mainFlow != null && r.mainFlow < 0 &&
      r.chg1 != null && r.chg1 < 0 },
  { key: "qMom", label: "质量动量（质量A/B ∧ 20日转正 ∧ 主力净流入>0）",
    hit: r => GRADE_OK(r.grade) && r.r20 != null && r.r20 > 0 &&
      r.mainFlow != null && r.mainFlow > 0 }
];
function runSignals() {
  console.log("\n############################################################");
  console.log("## ★ 6 信号业绩验证（次日开盘成交 · 冷却 10 日 · 池内超额 · 扣 " + PC.CFG.roundTripCostPct + "% · 主口径 5 日）");
  const out = [];
  SIGNAL_RULES.forEach(rule => {
    const ev = collect(rule, COOL);
    const s = statsFor(ev, "eo", 5, 0);
    const st = statesFor(ev, "eo", 5, 0);
    const byState = Object.keys(st.byState).reduce((o, k) => {
      const B = st.byState[k];
      o[k] = { n: B.n, days: B.days, net: B.net, tIndep: B.tIndep };
      return o;
    }, {});
    const rec = { key: rule.key, label: rule.label, sampleDays: dayRecs.length,
      net: s.net, median: s.median, win: s.win, tIndep: s.tIndep, nIndep: s.nIndep,
      n: s.n, days: s.days, mean: s.mean, poolMean: s.poolMean, byState: byState };
    out.push(rec);
    console.log("\n  " + rule.label);
    console.log("    净超额 " + s.net + "% · 中位数 " + s.median + "% · 胜率 " + s.win +
      "% · 非重叠 t " + s.tIndep + "（n=" + s.nIndep + "）· 触发 " + s.n + " 次 · 事件天数 " + s.days + " / 窗口 " + dayRecs.length);
    const states = Object.keys(byState);
    console.log("    状态分档净超额：" + (states.length ? states.map(k => k + " " + byState[k].net + "%").join(" · ") : "（无状态）"));
  });
  JSONOUT.push({ signalStudy: { panel: "次日开盘成交 · 冷却 10 日 · 池内超额 · 扣 0.30% · 主口径 5 日", rules: out } });
}
runSignals();

/* ── 个例：万业企业 最近 25 个交易日是否符合「强势回踩」 ─────────────────── */
const CODE = (function () { const i = process.argv.indexOf("--code"); return i >= 0 ? String(process.argv[i + 1]) : "600641"; })();
const b = bars[CODE];
if (b) {
  console.log("\n############################################################");
  console.log("## 个例 " + (ctx.nameOf[CODE] || CODE) + "（" + CODE + "）最近 25 日：强势回踩条件逐日判定");
  console.log("    " + padR("日期", 12) + pad("收盘", 9) + pad("20日%", 9) + pad("60日%", 9) + pad("距MA20%", 10) +
    pad("区间位%", 9) + pad("距上次新高", 11) + pad("成交额亿", 10) + "  强势回踩?");
  const lastI = b.c.length - 1;
  for (let i = Math.max(0, lastI - 24); i <= lastI; i++) {
    const c = b.c, p = c[i];
    const m20 = ma(c, i, 20), m60 = ma(c, i, 60);
    const r20 = i >= 20 ? (p / c[i - 20] - 1) * 100 : null;
    const r60 = i >= 60 ? (p / c[i - 60] - 1) * 100 : null;
    const w = c.slice(Math.max(0, i - 60), i + 1), hi = Math.max.apply(null, w), lo = Math.min.apply(null, w);
    const pos = hi > lo ? (p - lo) / (hi - lo) * 100 : null;
    let dsh = null;
    if (i >= 60) { for (let k = i; k >= Math.max(61, i - 60); k--) { if (c[k] >= Math.max.apply(null, c.slice(k - 60, k))) { dsh = i - k; break; } } }
    const dev20 = m20 ? (p / m20 - 1) * 100 : null;
    const dev60 = m60 ? (p / m60 - 1) * 100 : null;
    const ok = r20 != null && r20 >= 20 && dev60 != null && dev60 > 0 && dev20 != null && Math.abs(dev20) <= 3;
    console.log("    " + padR(cal.length ? String(cal[i]) : i, 12) + pad(r2(p), 9) + pad(r1(r20), 9) + pad(r1(r60), 9) +
      pad(r1(dev20), 10) + pad(r1(pos), 9) + pad(dsh, 11) + pad(r1(amt(bars, CODE, i)), 10) + "  " + (ok ? "★ 是" : ""));
  }
}
console.log("\n=== 用时 " + ((Date.now() - t0) / 1000).toFixed(1) + "s");
/* ★ N334：机器面走 `process.stdout.write`（**不经过被覆盖的 console.log**，免得混进 OUT 文件） */
if (JSON_OUT) process.stdout.write("__RSP_JSON__" + JSON.stringify({ from: FROM, rules: JSONOUT }) + "\n");
