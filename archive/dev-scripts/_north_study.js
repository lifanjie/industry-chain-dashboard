/* ============================================================================
 * _north_study.js —— 「北向成交活跃度」能不能当四条逻辑的状态输入？
 *
 * 为什么需要这一轮（2026-09-25，目标：按最新数据源复检四条选股逻辑）：
 *   `fetch_sectors.js` 的 fetchNorth **只留最新 20 天**（series = slice(0,20)）⇒
 *   它在项目里被当作"快照类"数据，按《选股方法论》规律 2「当前快照会伪造优势」
 *   不能进任何排序。但同一张报表 `RPT_MUTUAL_DEAL_HISTORY` 实测 **count=15503 行**，
 *   分页可取全量（2014-11-17 起）。若成立，它就从"快照"变成"可回放日频状态"，
 *   与现有「A股量能状态（放量/中性/缩量）」并列成为**第二维状态**候选。
 *
 * 本脚本回答三件事（判据先写后跑）：
 *   ① 可回放性：能取到多少天、DEAL_AMT 是否非空、与 A股交易日历能否对齐；
 *   ② 独立性：northRatio 与「全市场量比」的相关性（>0.7 视为冗余，不必新开一维）；
 *   ③ 是否值得预注册：按 northRatio 分档，看①全池 5 日前瞻收益 ②短线 v2 新进组 5 日超额
 *      （真实 pickDay 路径 · 池内超额 · 扣往返 0.30%）。
 *
 * 口径纪律：
 *   · northRatio 与 fetch_sectors 同定义：当日 ÷ 最近 20 日（含当日）均值，**只用比值**
 *     （DEAL_AMT 单位未核实，给绝对数就是编数字）。
 *   · 只看 t−1（开盘前唯一可得的读数），与 shortGate / stateGates 同一时点约定。
 *   · 输出由脚本自己写 UTF-8（PowerShell 的 `>` 会把中文写成 U+FFFD）。
 *   用法：node archive/dev-scripts/_north_study.js [--days 541] [--no-fetch]
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const https = require("https");

const ROOT = path.resolve(__dirname, "../..");
const OUT = process.env.NS_OUT === "" ? null : (process.env.NS_OUT || path.join(ROOT, "archive/dev-out/_north_study_out.txt"));
const CACHE = path.join(ROOT, "archive/dev-out/_north_deal_history.json");
if (OUT) fs.writeFileSync(OUT, "", "utf8");
const _log = console.log.bind(console);
console.log = function () {
  const s = Array.prototype.map.call(arguments, x => typeof x === "string" ? x : String(x)).join(" ");
  if (OUT) fs.appendFileSync(OUT, s + "\n", "utf8");
  _log.apply(null, arguments);
};

const args = process.argv.slice(2);
const HAS = f => args.indexOf(f) >= 0;
const gi = (n, d) => { const i = args.indexOf(n); return i >= 0 ? parseInt(args[i + 1], 10) : d; };
const DAYS = gi("--days", 541);
const NO_FETCH = HAS("--no-fetch");
const COST = 0.30;

const PC = require(path.join(ROOT, "src/core/picks_core.js"));
const DATA = require(path.join(ROOT, "data_root.js")).DATA;

function r2(v) { return v == null || !isFinite(v) ? null : Math.round(v * 100) / 100; }
function mean(a) { return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; }
function sd(a) { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) * (x - m), 0) / (a.length - 1)); }
function tstat(a) { const s = sd(a); return (a.length > 1 && s > 0) ? mean(a) / (s / Math.sqrt(a.length)) : null; }
function pearson(x, y) {
  const n = Math.min(x.length, y.length); if (n < 3) return null;
  const mx = mean(x.slice(0, n)), my = mean(y.slice(0, n));
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const a = x[i] - mx, b = y[i] - my; sxy += a * b; sxx += a * a; syy += b * b; }
  return (sxx > 0 && syy > 0) ? sxy / Math.sqrt(sxx * syy) : null;
}
/* 非重叠 t：每 h 天取一格（与 _logic_verify 同口径） */
function tIndep(daily, h) {
  const s = []; for (let i = 0; i < daily.length; i += h) if (daily[i] != null && isFinite(daily[i])) s.push(daily[i]);
  return { n: s.length, t: s.length > 1 ? tstat(s) : null, mean: mean(s) };
}

/* ── ① 拉北向全量日频（分页；缓存到 archive/dev-out） ─────────────────────── */
function getPage(p) {
  const url = "https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_MUTUAL_DEAL_HISTORY" +
    "&columns=" + encodeURIComponent("TRADE_DATE,MUTUAL_TYPE,DEAL_AMT,DEAL_NUM") +
    "&sortColumns=TRADE_DATE&sortTypes=-1&pageNumber=" + p + "&pageSize=500&source=WEB&client=WEB";
  return new Promise((res, rej) => {
    https.get(url, { headers: { "User-Agent": "Mozilla/5.0", "Referer": "https://data.eastmoney.com/" } }, r => {
      let s = ""; r.on("data", d => s += d);
      r.on("end", () => { try { const j = JSON.parse(s); res((j.result && j.result.data) || []); } catch (e) { rej(e); } });
    }).on("error", rej);
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function fetchAll() {
  const first = await getPage(1);
  const pages = 32; /* 实测 count=15503 / pageSize=500 ⇒ 32 页；多取一页作兜底 */
  const rows = first.slice();
  for (let p = 2; p <= pages; p++) {
    try { const r = await getPage(p); if (!r.length) break; rows.push.apply(rows, r); }
    catch (e) { console.log("[warn] 第 " + p + " 页失败：" + e.message); }
    await sleep(250);
  }
  return rows;
}
(async function main() {
  const t0 = Date.now();
  let raw;
  if (NO_FETCH && fs.existsSync(CACHE)) {
    raw = JSON.parse(fs.readFileSync(CACHE, "utf8"));
    console.log("=== 用缓存 " + path.relative(ROOT, CACHE) + "（" + raw.length + " 行）");
  } else {
    console.log("=== 分页拉取 RPT_MUTUAL_DEAL_HISTORY（pageSize=500）…");
    raw = await fetchAll();
    try { fs.writeFileSync(CACHE, JSON.stringify(raw), "utf8"); } catch (e) { /* 缓存失败不影响分析 */ }
    console.log("=== 共 " + raw.length + " 行；缓存 → " + path.relative(ROOT, CACHE));
  }
  const NORTH = { "001": 1, "003": 1 };   /* 只累加北向：001 沪股通 / 003 深股通 */
  const byDate = {};
  let nonNull = 0, nullRows = 0, allTypes = {};
  raw.forEach(r => {
    allTypes[String(r.MUTUAL_TYPE)] = (allTypes[String(r.MUTUAL_TYPE)] || 0) + 1;
    if (!NORTH[String(r.MUTUAL_TYPE)]) return;
    const d = String(r.TRADE_DATE || "").slice(0, 10);
    const v = r.DEAL_AMT;
    if (!d) return;
    if (v == null || !(v > 0)) { nullRows++; return; }
    nonNull++;
    byDate[d] = (byDate[d] || 0) + v;
  });
  const days = Object.keys(byDate).sort();     /* 升序 */
  console.log("\n── ① 可回放性 ─────────────────────────────────────────────");
  console.log("北向日（001+003，DEAL_AMT>0）：**" + days.length + "** 天 · " + days[0] + " ~ " + days[days.length - 1]);
  console.log("北向行 DEAL_AMT 非空 " + nonNull + " / 空 " + nullRows + "（空行率 " +
    (nonNull + nullRows ? (nullRows / (nonNull + nullRows) * 100).toFixed(1) : "-") + "%）");
  console.log("报表里出现过的 MUTUAL_TYPE：" + Object.keys(allTypes).sort().join(",") + "（001/003=北向，其余=南向，已排除）");
  /* 比值：当日 ÷ 最近 20 日（含当日）均值 —— 与 fetch_sectors.fetchNorth 同定义 */
  const ratio = {};   /* date → ratio */
  for (let i = 19; i < days.length; i++) {
    const win = days.slice(i - 19, i + 1).map(d => byDate[d]);
    const base = mean(win);
    if (base > 0) ratio[days[i]] = byDate[days[i]] / base;
  }
  const rDays = Object.keys(ratio);
  console.log("可算比值的日子：**" + rDays.length + "** 天（" + rDays[0] + " ~ " + rDays[rDays.length - 1] + "）" +
    "；最新一天 " + rDays[rDays.length - 1] + " = " + r2(ratio[rDays[rDays.length - 1]]) + "×");

  /* ── 载入 A股 ctx ─────────────────────────────────────────────────────── */
  const ctx = PC.buildCtx(DATA, {});
  if (ctx.error) { console.error("[north] " + ctx.error); process.exit(1); }
  const cal = ctx.calendar || [];
  const lastI = ctx.n - 1;
  const start = Math.max(70, lastI - DAYS);
  const end = lastI - 5;                      /* 前瞻 5 日 */
  console.log("\nA股：池 " + ctx.stocks.length + " 只 · 日线 " + ctx.n + " 根 · 末日 " + String(ctx.meta.last).slice(0, 10) +
    " · 评估区间 " + cal[start] + " ~ " + cal[end] + "（" + (end - start + 1) + " 天）");

  /* 全市场量比（与 volumeStates 同精神：当日总成交量 ÷ 前 5 日均值；此处只作相关性对照） */
  const volRatio = {}, poolRet5 = {}, poolDay = {};
  const tot = [];
  for (let i = 0; i < ctx.n; i++) {
    let sum = 0;
    ctx.stocks.forEach(st => { const b = ctx.bars[st.code]; if (b && Array.isArray(b.v) && b.v[i] > 0) sum += b.v[i]; });
    tot[i] = sum;
  }
  for (let i = start; i <= end; i++) {
    const prev = []; for (let k = 1; k <= 5; k++) if (tot[i - k] > 0) prev.push(tot[i - k]);
    volRatio[i] = (prev.length === 5 && tot[i] > 0) ? tot[i] / mean(prev) : null;
    /* 全池 5 日等权收益（绝对，不是超额） */
    const acc = [];
    ctx.stocks.forEach(st => {
      const b = ctx.bars[st.code]; if (!b || !Array.isArray(b.c)) return;
      if (b.c[i] > 0 && b.c[i + 5] > 0) acc.push((b.c[i + 5] / b.c[i] - 1) * 100);
    });
    poolRet5[i] = acc.length ? mean(acc) : null;
    poolDay[i] = acc.length;
  }

  /* 对齐（north 用 **t−1** 那天） */
  const AL = [];
  for (let i = start; i <= end; i++) {
    const dPrev = cal[i - 1];
    if (dPrev == null || ratio[dPrev] == null || volRatio[i] == null) continue;
    AL.push({ i: i, d: cal[i], northRatio: ratio[dPrev], volRatio: volRatio[i], state: ctx.volStateAt(i - 1) || null, ret5: poolRet5[i] });
  }
  console.log("对齐成功 **" + AL.length + "** 天（缺 ratio 或量比的对不上；两边交易日历只按日期严格配对）");

  /* ── ② 独立性 ─────────────────────────────────────────────────────────── */
  console.log("\n── ② 与 A股量能的独立性 ───────────────────────────────────");
  const c1 = pearson(AL.map(x => x.northRatio), AL.map(x => x.volRatio));
  console.log("corr(northRatio(t−1), 全市场量比(t−1)) = " + (c1 == null ? "—" : c1.toFixed(3)) +
    "（n=" + AL.length + "）  → 判读：" + (c1 == null ? "—" : (Math.abs(c1) >= 0.7 ? "**冗余**（不必新开一维）" : (Math.abs(c1) >= 0.4 ? "中度相关（可作增量候选，须控制量能状态）" : "**基本独立**（可作第二维状态候选）"))));
  const stNames = ["放量", "中性", "缩量"];
  console.log("  量能状态 × northRatio 中位数（四分位区间）：");
  stNames.forEach(s => {
    const v = AL.filter(x => x.state === s).map(x => x.northRatio).sort((a, b) => a - b);
    if (!v.length) { console.log("    " + s + "：n=0"); return; }
    const q = p => v[Math.min(v.length - 1, Math.floor(p * v.length))];
    console.log("    " + s + "：n=" + v.length + " · 中位 " + r2(q(0.5)) + " · p25 " + r2(q(0.25)) + " · p75 " + r2(q(0.75)));
  });

  /* ── ③ northRatio 分档：全池前瞻 5 日收益 ──────────────────────────────── */
  console.log("\n── ③ northRatio(t−1) 分档 → 全池 5 日等权收益（绝对口径） ──");
  const sorted = AL.map(x => x.northRatio).slice().sort((a, b) => a - b);
  const lo = sorted[Math.floor(sorted.length / 3)], hi = sorted[Math.floor(sorted.length * 2 / 3)];
  console.log("分档阈值（三等分）：低 < " + r2(lo) + " · 中 " + r2(lo) + "~" + r2(hi) + " · 高 ≥ " + r2(hi));
  const band = x => x.northRatio < lo ? "低" : (x.northRatio < hi ? "中" : "高");
  ["低", "中", "高"].forEach(b => {
    const rows = AL.filter(x => band(x) === b);
    const r5 = rows.map(x => x.ret5).filter(v => v != null);
    console.log("  " + b + "：n=" + rows.length + " 天 · 全池 5 日 " + r2(mean(r5)) + "% · 日 t " +
      (tstat(r5) == null ? "—" : tstat(r5).toFixed(2)) + " · 非重叠 t(5日) " +
      (tIndep(rows.map(x => x.ret5), 5).t == null ? "—" : tIndep(rows.map(x => x.ret5), 5).t.toFixed(2)));
  });

  /* ── ④ 短线 v2 新进组 5 日超额 按 northRatio 分档（真实 pickDay 路径） ──── */
  console.log("\n── ④ 短线 v2（真实 pickDay · 新进组 · 池内超额 · 扣 0.30%）按 northRatio 分档 ──");
  const HS = [1, 3, 5];
  const POOL = {};
  for (let i = start; i <= end; i++) {
    const acc = {}; HS.forEach(h => acc[h] = []);
    ctx.stocks.forEach(st => {
      const b = ctx.bars[st.code]; if (!b || !Array.isArray(b.c)) return; if (!(b.c[i] > 0)) return;
      HS.forEach(h => { if (b.c[i + h] > 0) acc[h].push((b.c[i + h] / b.c[i] - 1) * 100); });
    });
    POOL[i] = {}; HS.forEach(h => POOL[i][h] = acc[h].length ? mean(acc[h]) : null);
  }
  const byDay = {};      /* i → 当日「新进组」的池内净超额 */
  let nPicks = 0;
  const streak = {};
  for (let i = start; i <= end; i++) {
    let rows;
    try { rows = PC.pickDay(ctx, i, { track: "short" }); } catch (e) { rows = []; }
    const cur = {}; rows.forEach(r => cur[r.code] = 1);
    Object.keys(streak).forEach(c => { if (!cur[c]) delete streak[c]; });
    Object.keys(cur).forEach(c => { streak[c] = (streak[c] || 0) + 1; });
    if (i === start) continue;                                   /* warmup：首日不算新进 */
    rows = rows.filter(r => (streak[r.code] || 1) <= 1);          /* 新进组（连榜 ≤1 天） */
    if (!rows.length) continue;
    const ex = rows.map(r => {
      const b = ctx.bars[r.code]; if (!b || !(b.c[i] > 0) || !(b.c[i + 5] > 0)) return null;
      return (b.c[i + 5] / b.c[i] - 1) * 100 - POOL[i][5];
    }).filter(v => v != null);
    if (!ex.length) continue;
    nPicks += ex.length;
    byDay[i] = mean(ex) - COST;
  }
  console.log("新进组样本 " + nPicks + " 票 / " + Object.keys(byDay).length + " 天");
  const rowsAL = AL.filter(x => byDay[x.i] != null);
  ["低", "中", "高"].forEach(b => {
    const rows = rowsAL.filter(x => band(x) === b);
    const daily = rows.map(x => byDay[x.i]);
    const ti = tIndep(daily, 5);
    console.log("  " + b + "：n=" + daily.length + " 天 · 5 日净超额 " + r2(mean(daily)) + "% · 日 t " +
      (tstat(daily) == null ? "—" : tstat(daily).toFixed(2)) + " · 非重叠 t " + (ti.t == null ? "—" : ti.t.toFixed(2)) + " · 窗口 " + ti.n);
  });
  /* 二维：量能状态 × north 高/低 */
  console.log("  二维（t−1 量能状态 × north 高/低）：");
  stNames.forEach(s => {
    ["高", "低"].forEach(b => {
      const rows = rowsAL.filter(x => x.state === s && band(x) === b);
      const daily = rows.map(x => byDay[x.i]);
      if (daily.length < 3) { console.log("    " + s + " × " + b + "：n=" + daily.length + "（样本不足）"); return; }
      console.log("    " + s + " × " + b + "：n=" + daily.length + " · 5 日净超额 " + r2(mean(daily)) + "% · 日 t " + tstat(daily).toFixed(2));
    });
  });

  console.log("\n=== 判据（先写后跑）：① 可算天数 ≥ 500 才算「可回放」；② |corr| < 0.7 才算「不是量能的重复」；");
  console.log("    ③ 分档要有单调性且单档 |非重叠 t| ≥ 2 才够格进预注册研究。");
  console.log("=== 用时 " + ((Date.now() - t0) / 1000).toFixed(1) + "s ===");
})().catch(e => { console.error("[north] 失败：" + (e && e.stack || e)); process.exit(1); });
