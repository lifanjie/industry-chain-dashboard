#!/usr/bin/env node
/* =============================================================================
 * lhb_history.js — 「涨停池 246 天长历史」的取数、派生、统计（2026-11-06 新增）
 *
 * 为什么不能只用东财：东财 `getTopicZTPool` 只保留约 **17 天**（实测 2026-10-15 起 0 行），
 *   而页面要做“打板找龙头 + 涨停趋势”的留出检验，需要 ≥240 个交易日。
 *   同花顺涨停池可回溯到 **2025-11-03**（246 天），且封单额/首封与东财在 11-05 逐只一致。
 *
 * 口径（预注册见 docs/lhb_prediction_prereg.md）：
 *   · `streak`（当前连板）= 该代码在**前一个交易日**池中也存在则 +1；断一天重置。
 *     ⚠ 同花顺 `high_days`（如「4天3板」）是 N天M板，**不是当前连板**，只作展示。
 *   · `openNum`/`orderAmount`/`firstSeal` 用同花顺口径（与东财开板次数有 ~13% 小差异，历史必须同源）。
 *   · 北交所不在 `HS,GEM2STAR` 内；ST 保留在文件里，分析层排除。
 *
 * 存储：
 *   data/lhb/hist/YYYYMMDD.json   一天一份（原子写、默认不覆盖，--force 才重写）
 *   data/lhb/stats.json           汇总统计（基准率/龙头评估/趋势评估；页面只读它）
 *
 * 用法：
 *   node src/server/lhb_history.js --days=246              # dry-run：列出缺哪些天
 *   node src/server/lhb_history.js --days=246 --apply      # 回填 + 重建 stats
 *   node src/server/lhb_history.js --day=2026-11-06 --apply
 *   node src/server/lhb_history.js --validate=11           # 与东财最近 11 天对拍（只读）
 *   node src/server/lhb_history.js --stats --apply         # 只重建 stats
 *   node src/server/lhb_history.js --list
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA } = require("../../data_root.js");
const T = require("../shared/trading_days.js");
const R = require("../fetch/zt_reason.js");
const A = require("./lhb_analysis.js");
const CF = require("../shared/cli_flags.js");

const DIR = path.join(DATA, "lhb", "hist");
const STATS_FILE = path.join(DATA, "lhb", "stats.json");
const SCHEMA = 1;
const MIN_DAYS = 240;

const pad2 = n => String(n).padStart(2, "0");
const ymd = d => d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
const d8 = day => String(day).replace(/\D/g, "").slice(0, 8);
const dashed = day => { const s = d8(day); return s.length === 8 ? s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8) : ""; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fileOf = day => path.join(DIR, d8(day) + ".json");

function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { return fallback; }
}
function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + "." + process.pid + "." + Math.random().toString(16).slice(2, 8) + ".tmp";
  try { fs.writeFileSync(tmp, JSON.stringify(obj), "utf8"); fs.renameSync(tmp, p); }
  catch (e) { try { fs.unlinkSync(tmp); } catch (x) { } throw e; }
}
function load(day) {
  const j = readJson(fileOf(day), null);
  if (!j || j.day !== dashed(day) || !Array.isArray(j.rows)) return null;
  /* 兼容 2026-11-06 回填中断时写下的早期文件（当时漏了 schema）；读取时归一，不手改数据 */
  if (j.schema == null) j.schema = SCHEMA;
  return j.schema === SCHEMA ? j : null;
}
function list() {
  let ns = [];
  try { ns = fs.readdirSync(DIR).filter(n => /^\d{8}\.json$/.test(n)); } catch (e) { return []; }
  return ns.map(n => load(n.slice(0, 8))).filter(Boolean).sort((a, b) => (a.day < b.day ? -1 : 1));
}
function prevTradingDay(day) { const ds = T.dates().filter(x => x < day); return ds.length ? ds[ds.length - 1] : null; }
function daysBack(n, end) {
  let ds = T.dates().filter(x => x <= end);
  if (!ds.length || ds[ds.length - 1] !== end) { try { if (T.isTradingDay(end)) ds = ds.concat([end]); } catch (e) { } }
  return ds.slice(Math.max(0, ds.length - n));
}

/* ---------------- 一天：取数 + 派生 ---------------- */
function normalize(r) {
  const tags = A.tagsOf(r.reason);
  return {
    code: r.code, name: r.name, reason: r.reason, tags: tags, primaryTag: tags[0],
    firstSeal: r.firstSeal, lastSeal: r.lastSeal, openNum: r.openNum, orderAmount: r.orderAmount,
    floatCap: r.floatCap, turnover: r.turnover, type: r.type, latest: r.latest, changeRate: r.changeRate,
    days: r.days, boards: r.boards, highDays: r.highDays,
    amountEst: (r.floatCap != null && r.turnover != null) ? r.floatCap * r.turnover / 100 : null,
    mainFlow: r.mainFlow != null ? r.mainFlow : null,  /* ★ 第3期：主力净流入（元） */
    isSt: A.isSt(r.name), isBse: A.isBse(r.code)
  };
}
async function fetchDay(day) {
  const r = await R.fetchReasons(day);
  if (!r.ok || !r.rows.length) throw new Error((r && r.error) || "涨停池取不到");
  return { schema: SCHEMA, day: dashed(day), source: "10jqka", asOf: new Date().toISOString(), count: r.rows.length,
    rows: r.rows.map(normalize) };
}
/** 日常增量：抓一天、派生 streak、原子写（链尾 21:00 用）。已有档默认不覆盖（历史池冻结），`{force:true}` 才重写。 */
async function syncDay(day, opts) {
  const d = dashed(day);
  const old = d ? load(d) : null;
  if (old && !(opts && opts.force)) return old;
  const obj = deriveStreak(d, await fetchDay(d));
  writeJson(fileOf(d), obj);
  return obj;
}
function deriveStreak(day, obj) {
  const prevDay = prevTradingDay(obj.day);
  const prev = prevDay ? load(prevDay) : null;
  const pmap = {};
  if (prev) (prev.rows || []).forEach(x => { pmap[x.code] = x.streak || 1; });
  (obj.rows || []).forEach(r => {
    const s = pmap[r.code];
    r.streak = s != null ? s + 1 : 1;
    r.streakFrom = prevDay || null;
    r.streakConfident = !!prev;
  });
  return obj;
}

/* ---------------- 统计 ---------------- */
function statsOf(days) {
  const byDay = {}, order = [];
  days.forEach(d => { byDay[d.day] = d; order.push(d.day); });
  const daily = [], cells = {}, breadth = {};
  for (let i = 0; i < order.length; i++) {
    const d = byDay[order[i]], rows = d.rows || [];
    const prev = i > 0 ? byDay[order[i - 1]] : null;
    const pmap = {}; (prev ? prev.rows : []).forEach(r => { pmap[r.code] = r; });
    const promoted = rows.filter(r => pmap[r.code] && r.streak === (pmap[r.code].streak || 1) + 1).length;
    daily.push({ day: d.day, zt: rows.length, base: prev ? prev.rows.length : null,
      promoted: prev ? promoted : null, promRate: (prev && prev.rows.length) ? promoted / prev.rows.length : null,
      maxStreak: rows.reduce((m, r) => Math.max(m, r.streak || 0), 0) });
  }
  /* 基准率：D 行 → D+1 是否仍在池（只到倒数第二天） */
  const byStreak = {}, byIntent = {};
  const extCells = {};  /* ★ 第2期：6维扩展格（4维+市值+成交额） */
  const sentCells = {};  /* ★ 第3期：消息面情绪 × streak 聚合 */
  const intentDaily = [];  /* ★ H9：按日记录 passive/active 的 hit/n，用于两半切分 */
  /* ★ 第3期：预加载所有 news 存档（按 code→sentiment 索引） */
  const newsByDayCode = {};
  order.forEach(day => {
    const d8 = day.replace(/-/g, "");
    try {
      const nf = require(path.join(DATA, "news", d8 + ".json"));
      if (nf && nf.items) nf.items.forEach(i => { if (i.code && i.sentiment) newsByDayCode[day + "|" + i.code] = i.sentiment; });
    } catch (e) { /* no news file for this day */ }
  });
  /* ★ P0.1：预加载 lhb 每日存档的 mainFlow（按 code 索引） */
  const flowByDayCode = {};
  order.forEach(day => {
    const d8 = day.replace(/-/g, "");
    try {
      const lhb = JSON.parse(fs.readFileSync(path.join(DATA, "lhb", d8 + ".json"), "utf8"));
      const rows = [...(lhb.zt && lhb.zt.rows || []), ...(lhb.zb && lhb.zb.rows || [])];
      rows.forEach(r => { if (r.code && r.mainFlow != null) flowByDayCode[day + "|" + r.code] = r.mainFlow; });
    } catch (e) { /* no lhb archive for this day */ }
  });
  for (let i = 0; i < order.length - 1; i++) {
    const d = byDay[order[i]], nxt = byDay[order[i + 1]];
    const nset = new Set((nxt.rows || []).map(r => r.code));
    let dayP = { n: 0, hit: 0 }, dayA = { n: 0, hit: 0 };
    (d.rows || []).filter(r => !r.isSt && !r.isBse && (r.streak || 0) >= 1).forEach(r => {
      const k = A.cellKey(r);
      const c = cells[k] = cells[k] || { key: k, bucket: A.cellOf(r), n: 0, hit: 0 };
      c.n++; if (nset.has(r.code)) c.hit++;
      /* ★ P0.1：从 lhb 存档补充 mainFlow 到历史事件行（同花顺数据源无此字段） */
      const flowKey = d.day + "|" + r.code;
      if (r.mainFlow == null && flowByDayCode[flowKey] != null) r.mainFlow = flowByDayCode[flowKey];
      /* ★ 第3期：7维扩展格聚合（6维+资金流方向） */
      const ek = A.extCellKey7(r);
      const ec = extCells[ek] = extCells[ek] || { key: ek, n: 0, hit: 0 };
      ec.n++; if (nset.has(r.code)) ec.hit++;
      /* ★ 第3期：消息面情绪 × streak 聚合 */
      const sent = newsByDayCode[d.day + "|" + r.code] || "none";
      const sentK = sent + "|" + A.streakBucket(r.streak);
      const sc = sentCells[sentK] = sentCells[sentK] || { key: sentK, sentiment: sent, streak: A.streakBucket(r.streak), n: 0, hit: 0 };
      sc.n++; if (nset.has(r.code)) sc.hit++;
      const sk = A.streakBucket(r.streak);
      const b = byStreak[sk] = byStreak[sk] || { streak: sk, n: 0, hit: 0 };
      b.n++; if (nset.has(r.code)) b.hit++;
      /* ★ H9：T字板开板意图 × 次日涨停（只计T字板；非T字不计入） */
      const intent = A.tOpenIntent(r);
      if (intent) {
        const ik = intent + "|" + sk;
        const ib = byIntent[ik] = byIntent[ik] || { intent: intent, streak: sk, n: 0, hit: 0 };
        ib.n++; if (nset.has(r.code)) ib.hit++;
        if (intent === "被动") { dayP.n++; if (nset.has(r.code)) dayP.hit++; }
        else if (intent === "主动") { dayA.n++; if (nset.has(r.code)) dayA.hit++; }
      }
    });
    if (dayP.n || dayA.n) intentDaily.push({ date: d.day, p: dayP, a: dayA });
    /* 同题材宽度：只看 2+ 板 */
    const two = (d.rows || []).filter(r => !r.isSt && !r.isBse && (r.streak || 0) >= 2);
    const cnt = {};
    two.forEach(r => { cnt[r.primaryTag] = (cnt[r.primaryTag] || 0) + 1; });
    two.forEach(r => {
      const b = cnt[r.primaryTag];
      const bb = b <= 1 ? "1" : (b === 2 ? "2" : (b <= 4 ? "3-4" : ">=5"));
      const k = bb + "|" + A.streakBucket(r.streak);
      const c = breadth[k] = breadth[k] || { key: k, breadth: bb, streak: A.streakBucket(r.streak), n: 0, hit: 0 };
      c.n++; if (nset.has(r.code)) c.hit++;
    });
  }
  const cellsOut = Object.keys(cells).map(k => cells[k]).filter(c => c.n >= A.MIN_CELL_N)
    .map(c => Object.assign({}, c, { rate: c.hit / c.n, ci: A.wilson(c.hit, c.n) }));
  /* ★ 第2期：扩展格输出（MIN_CELL_N=10，比4维格更宽松） */
  const EXT_MIN_N = 10;
  const extCellsOut = Object.keys(extCells).map(k => extCells[k]).filter(c => c.n >= EXT_MIN_N)
    .map(c => Object.assign({}, c, { rate: c.hit / c.n, ci: A.wilson(c.hit, c.n) }));
  /* ★ 第3期：消息面情绪格输出 */
  const sentCellsOut = Object.keys(sentCells).map(k => sentCells[k]).filter(c => c.n >= EXT_MIN_N)
    .map(c => Object.assign({}, c, { rate: c.n ? c.hit / c.n : null, ci: c.n >= A.MIN_CELL_N ? A.wilson(c.hit, c.n) : null, sufficient: c.n >= A.MIN_CELL_N }));
  const breadthOut = Object.keys(breadth).map(k => breadth[k]).filter(c => c.n >= A.MIN_CELL_N)
    .map(c => Object.assign({}, c, { rate: c.hit / c.n, ci: A.wilson(c.hit, c.n) }));
  /* ★ H9：T字板开板意图 × 次日涨停（按 intent|streak 聚合；n<MIN_CELL_N 的格仍保留但标 insufficient） */
  const byIntentOut = Object.keys(byIntent).map(k => byIntent[k])
    .map(c => Object.assign({}, c, { rate: c.n ? c.hit / c.n : null, ci: c.n >= A.MIN_CELL_N ? A.wilson(c.hit, c.n) : null,
      sufficient: c.n >= A.MIN_CELL_N }));
  /* ★ H9b：含 intent 分箱 vs 不含 intent 分箱的 Brier 对比（开发段 fit / 留出段 eval） */
  const h9b = (function() {
    // 收集T字板事件（含 intent + hit）
    const events = [];
    for (let i = 0; i < order.length - 1; i++) {
      const d = byDay[order[i]], nxt = byDay[order[i + 1]];
      const nset = new Set((nxt.rows || []).map(r => r.code));
      (d.rows || []).filter(r => !r.isSt && !r.isBse && (r.streak || 0) >= 1).forEach(r => {
        const intent = A.tOpenIntent(r);
        if (!intent) return;  // 只计T字板
        events.push({ day: d.day, code: r.code, streak: r.streak || 1, oneWord: A.oneWord(r),
          intent: intent, hit: nset.has(r.code) ? 1 : 0 });
      });
    }
    if (events.length < 100) return { status: "insufficient", n: events.length };
    // 切分：前一半开发，后一半留出
    const cut = Math.floor(events.length / 2);
    const train = events.slice(0, cut), hold = events.slice(cut);
    // Laplace α=1
    const lap = o => (o.hit + 1) / (o.n + 2);
    // --- 不含 intent 的分箱（streak|oneWord）---
    const baseEx = {}, baseC0 = {}, baseAll = { n: 0, hit: 0 };
    train.forEach(e => {
      const k = A.streakBucket(e.streak) + "|" + (e.oneWord ? "Y" : "N");
      (baseEx[k] = baseEx[k] || { n: 0, hit: 0 }).n++; baseEx[k].hit += e.hit;
      const s = A.streakBucket(e.streak);
      (baseC0[s] = baseC0[s] || { n: 0, hit: 0 }).n++; baseC0[s].hit += e.hit;
      baseAll.n++; baseAll.hit += e.hit;
    });
    const baseGlobal = lap(baseAll);
    const basePredict = e => {
      const k = A.streakBucket(e.streak) + "|" + (e.oneWord ? "Y" : "N");
      if (baseEx[k] && baseEx[k].n >= 20) return lap(baseEx[k]);
      const s = A.streakBucket(e.streak);
      if (baseC0[s] && baseC0[s].n >= 20) return lap(baseC0[s]);
      return baseGlobal;
    };
    // --- 含 intent 的分箱（streak|oneWord|intent）---
    const intEx = {}, intC0 = {}, intAll = { n: 0, hit: 0 };
    train.forEach(e => {
      const k = A.streakBucket(e.streak) + "|" + (e.oneWord ? "Y" : "N") + "|" + e.intent;
      (intEx[k] = intEx[k] || { n: 0, hit: 0 }).n++; intEx[k].hit += e.hit;
      const fb = A.streakBucket(e.streak) + "|" + (e.oneWord ? "Y" : "N");
      (intC0[fb] = intC0[fb] || { n: 0, hit: 0 }).n++; intC0[fb].hit += e.hit;
      intAll.n++; intAll.hit += e.hit;
    });
    const intGlobal = lap(intAll);
    const intPredict = e => {
      const k = A.streakBucket(e.streak) + "|" + (e.oneWord ? "Y" : "N") + "|" + e.intent;
      if (intEx[k] && intEx[k].n >= 20) return lap(intEx[k]);
      const fb = A.streakBucket(e.streak) + "|" + (e.oneWord ? "Y" : "N");
      if (intC0[fb] && intC0[fb].n >= 20) return lap(intC0[fb]);
      return intGlobal;
    };
    // --- 留出段 Brier ---
    const mn = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
    const baseBrier = mn(hold.map(e => (basePredict(e) - e.hit) ** 2));
    const intBrier = mn(hold.map(e => (intPredict(e) - e.hit) ** 2));
    const imp = baseBrier ? (baseBrier - intBrier) / baseBrier : null;
    // 两半
    const hm = Math.floor(hold.length / 2);
    const halfImp = (arr) => {
      if (!arr.length) return null;
      const bb = mn(arr.map(e => (basePredict(e) - e.hit) ** 2));
      const ib = mn(arr.map(e => (intPredict(e) - e.hit) ** 2));
      return bb ? (bb - ib) / bb : null;
    };
    const h1 = halfImp(hold.slice(0, hm)), h2 = halfImp(hold.slice(hm));
    const passed = hold.length >= 50 && imp != null && imp >= 0.03 && h1 != null && h1 > 0 && h2 != null && h2 > 0;
    return { status: passed ? "passed" : (hold.length < 50 ? "insufficient" : "failed"),
      n: { train: train.length, hold: hold.length },
      baseBrier: baseBrier, intBrier: intBrier, improvement: imp,
      halves: [h1, h2],
      criteria: { ge3pct: imp != null && imp >= 0.03, bothPositive: h1 != null && h1 > 0 && h2 != null && h2 > 0 },
      failed: [hold.length < 50 ? "hold n<50" : null, (imp == null || imp < 0.03) ? "Brier 改善<3%" : null,
        (h1 == null || h1 <= 0 || h2 == null || h2 <= 0) ? "两半不同为正" : null].filter(Boolean) };
  })();
  /* ★ H9a 评估：被动 vs 主动（全窗口 + 两半切分） */
  const h9 = (function() {
    const pAll = { n: 0, hit: 0 }, aAll = { n: 0, hit: 0 };
    intentDaily.forEach(d => { pAll.n += d.p.n; pAll.hit += d.p.hit; aAll.n += d.a.n; aAll.hit += d.a.hit; });
    if (pAll.n < 50 || aAll.n < 50) return { status: "insufficient", pN: pAll.n, aN: aAll.n };
    const pr = pAll.hit / pAll.n, ar = aAll.hit / aAll.n, diff = pr - ar;
    const pp = (pAll.hit + aAll.hit) / (pAll.n + aAll.n);
    const se = Math.sqrt(pp * (1 - pp) * (1 / pAll.n + 1 / aAll.n));
    const z = se > 0 ? diff / se : 0;
    const pval = 2 * (1 - normalCDF(Math.abs(z)));
    // 两半切分
    const mid = Math.floor(intentDaily.length / 2);
    const h1 = { p: { n: 0, hit: 0 }, a: { n: 0, hit: 0 } }, h2 = { p: { n: 0, hit: 0 }, a: { n: 0, hit: 0 } };
    intentDaily.forEach((d, i) => {
      const tgt = i < mid ? h1 : h2;
      tgt.p.n += d.p.n; tgt.p.hit += d.p.hit; tgt.a.n += d.a.n; tgt.a.hit += d.a.hit;
    });
    const d1 = h1.p.n && h1.a.n ? (h1.p.hit / h1.p.n - h1.a.hit / h1.a.n) : null;
    const d2 = h2.p.n && h2.a.n ? (h2.p.hit / h2.p.n - h2.a.hit / h2.a.n) : null;
    const bothPositive = d1 != null && d2 != null && d1 > 0 && d2 > 0;
    const passed = diff >= 0.05 && pval < 0.10 && bothPositive;
    return { status: passed ? "passed" : "failed", pN: pAll.n, aN: aAll.n, pRate: pr, aRate: ar,
      diff: diff, z: z, pval: pval, halves: { first: { n: h1.p.n + h1.a.n, diff: d1 }, second: { n: h2.p.n + h2.a.n, diff: d2 } },
      criteria: { ge5pp: diff >= 0.05, pLt010: pval < 0.10, bothPositive: bothPositive } };
  })();
  function normalCDF(x) {
    const t = 1 / (1 + 0.2316419 * Math.abs(x));
    const d = 0.39894228040 * Math.exp(-x * x / 2);
    const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return x > 0 ? 1 - p : p;
  }
  /* ★ 龙虎榜机构参与度 × tOpenIntent 交叉分析
   *   龙虎榜存档在 data/lhb/YYYYMMDD.json（与 hist/ 分开），需显式加载 */
  const intentLhbCross = (function() {
    const LHB_DIR = path.join(DATA, "lhb");
    const groups = { "被动_机构买": { n: 0, hit: 0 }, "被动_机构卖": { n: 0, hit: 0 }, "被动_无榜": { n: 0, hit: 0 },
      "主动_机构买": { n: 0, hit: 0 }, "主动_机构卖": { n: 0, hit: 0 }, "主动_无榜": { n: 0, hit: 0 },
      "中性_机构买": { n: 0, hit: 0 }, "中性_机构卖": { n: 0, hit: 0 }, "中性_无榜": { n: 0, hit: 0 } };
    let daysWithLhb = 0;
    for (let i = 0; i < order.length - 1; i++) {
      const d = byDay[order[i]], nxt = byDay[order[i + 1]];
      const nset = new Set((nxt.rows || []).map(r => r.code));
      // 从 data/lhb/YYYYMMDD.json 加载龙虎榜（hist/ 里没有 lhb 字段）
      const ymd = String(d.day).replace(/\D/g, "");
      const lhbFile = path.join(LHB_DIR, ymd + ".json");
      let lhbRows = [];
      try { const lj = JSON.parse(fs.readFileSync(lhbFile, "utf8")); lhbRows = (lj && lj.lhb && lj.lhb.rows) || []; } catch (e) {}
      if (lhbRows.length) daysWithLhb++;
      const lhbMap = {};
      lhbRows.forEach(x => { if (x && x.code && x.orgNet != null) lhbMap[x.code] = x.orgNet; });
      (d.rows || []).filter(r => !r.isSt && !r.isBse).forEach(r => {
        const intent = A.tOpenIntent(r);
        if (!intent) return;
        const orgNet = lhbMap[r.code];
        const lhbTag = orgNet == null ? "无榜" : (orgNet > 0 ? "机构买" : "机构卖");
        const key = intent + "_" + lhbTag;
        if (groups[key]) { groups[key].n++; if (nset.has(r.code)) groups[key].hit++; }
      });
    }
    const out = {};
    Object.keys(groups).forEach(k => { const g = groups[k]; out[k] = { n: g.n, hit: g.hit, rate: g.n ? g.hit / g.n : null }; });
    const bpBuy = out["被动_机构买"], asSell = out["主动_机构卖"];
    const diff = (bpBuy && bpBuy.rate != null && asSell && asSell.rate != null) ? bpBuy.rate - asSell.rate : null;
    return { groups: out, daysWithLhb: daysWithLhb, totalDays: order.length,
      highlight: { passiveOrgBuy: bpBuy, activeOrgSell: asSell, diff: diff },
      note: daysWithLhb < 30 ? "龙虎榜存档仅 " + daysWithLhb + "/" + order.length + " 天，样本不足" :
        "被动+机构买 vs 主动+机构卖" + (diff != null ? " 差 " + (diff * 100).toFixed(1) + "pp" : " 样本不足") };
  })();

  /* ★ FTShare 封单 × tOpenIntent 交叉分析（从 seal_cache 读取） */
  const intentSealCross = (function() {
    const SEAL_DIR = path.join(DATA, "lhb", "seal_cache");
    const groups = { "被动_强封单": { n: 0, hit: 0 }, "被动_弱封单": { n: 0, hit: 0 }, "被动_无数据": { n: 0, hit: 0 },
      "主动_强封单": { n: 0, hit: 0 }, "主动_弱封单": { n: 0, hit: 0 }, "主动_无数据": { n: 0, hit: 0 },
      "中性_强封单": { n: 0, hit: 0 }, "中性_弱封单": { n: 0, hit: 0 }, "中性_无数据": { n: 0, hit: 0 } };
    let daysWithSeal = 0;
    const SEAL_THRESHOLD = 5e7;  /* 5千万以上为强封单 */
    for (let i = 0; i < order.length - 1; i++) {
      const d = byDay[order[i]], nxt = byDay[order[i + 1]];
      const nset = new Set((nxt.rows || []).map(r => r.code));
      const ymd = String(d.day).replace(/\D/g, "");
      const sealFile = path.join(SEAL_DIR, ymd + "_limit.json");
      let sealMap = {};
      try { const sj = JSON.parse(fs.readFileSync(sealFile, "utf8")); (sj.rows || []).forEach(s => { const bare = (s.symbol || "").replace(/[^0-9]/g, ""); if (bare.length === 6) sealMap[bare] = s; }); if (Object.keys(sealMap).length) daysWithSeal++; } catch (e) {}
      (d.rows || []).filter(r => !r.isSt && !r.isBse).forEach(r => {
        const intent = A.tOpenIntent(r);
        if (!intent) return;
        const seal = sealMap[r.code];
        const sealTag = !seal ? "无数据" : ((seal.sealValue || 0) >= SEAL_THRESHOLD ? "强封单" : "弱封单");
        const key = intent + "_" + sealTag;
        if (groups[key]) { groups[key].n++; if (nset.has(r.code)) groups[key].hit++; }
      });
    }
    const out = {};
    Object.keys(groups).forEach(k => { const g = groups[k]; out[k] = { n: g.n, hit: g.hit, rate: g.n ? g.hit / g.n : null }; });
    const bpStrong = out["被动_强封单"], asWeak = out["主动_弱封单"];
    const diff = (bpStrong && bpStrong.rate != null && asWeak && asWeak.rate != null) ? bpStrong.rate - asWeak.rate : null;
    return { groups: out, daysWithSeal: daysWithSeal, totalDays: order.length, threshold: SEAL_THRESHOLD,
      highlight: { passiveStrong: bpStrong, activeWeak: asWeak, diff: diff },
      note: daysWithSeal < 10 ? "FTShare封单缓存仅 " + daysWithSeal + "/" + order.length + " 天，样本不足" :
        "被动+强封单 vs 主动+弱封单" + (diff != null ? " 差 " + (diff * 100).toFixed(1) + "pp" : " 样本不足") };
  })();

  /* H1：题材龙头 vs **同题材非龙头**（D+1 是否仍涨停） */
  const hitDaily = [];
  for (let i = 0; i < order.length - 1; i++) {
    const d = byDay[order[i]], nxt = byDay[order[i + 1]];
    const nset = new Set((nxt.rows || []).map(r => r.code));
    const rank = A.rankLeaders(d.rows || []);
    if (!rank.concepts.length) { hitDaily.push({ date: d.day, a: null, b: null, nLead: 0 }); continue; }
    let leadHit = 0, baseHit = 0, baseN = 0;
    rank.concepts.forEach(c => {
      const group = (d.rows || []).filter(r => !r.isSt && !r.isBse && (r.streak || 0) >= 2 && r.primaryTag === c.tag);
      const bases = group.filter(r => r.code !== c.leader.code);
      if (!bases.length) return;                       /* 同题材没有非龙头基线 ⇒ 这一天/这题材不计 */
      leadHit += nset.has(c.leader.code) ? 1 : 0;
      baseN += bases.length;
      bases.forEach(r => { if (nset.has(r.code)) baseHit++; });
    });
    if (!baseN) { hitDaily.push({ date: d.day, a: null, b: null, nLead: 0 }); continue; }
    hitDaily.push({ date: d.day, a: baseHit / baseN, b: leadHit / rank.concepts.length, nLead: rank.concepts.length });
  }
  const leaderEval = A.evalHit(hitDaily);

  /* H8（★ 2026-11-07）：严谨题材口径的**可复核留出**——题材 = 被 ≥3 只当日涨停共享的
   *   非梗/非通用标签；龙头须 2 板以上；同一代码只在它领跑的题材里计一次，基线取这些题材
   *   2+ 板成员的并集。判据与 H1 **同一套**（evalHit 的 120 天留出 / n≥60 / 12 窗 / 两半同正 / |t|≥2），
   *   不因为口径变了就换判据。结果只作“是否可当预测”的依据，未过就如实标未验证。 */
  const themeDaily = [];
  for (let i = 0; i < order.length - 1; i++) {
    const d = byDay[order[i]], nxt = byDay[order[i + 1]];
    const nset = new Set((nxt.rows || []).map(r => r.code));
    const rk = A.rankStrict(d.rows || [], { minStreak: 2, minGroup: 3 });
    if (!rk.leaders.length) { themeDaily.push({ date: d.day, a: null, b: null, nLead: 0 }); continue; }
    let leadHit = 0, baseHit = 0, baseN = 0, nLead = 0;
    rk.leaders.forEach(x => {
      const peers = {};
      x.groups.forEach(g => (g.members || []).forEach(r => { if (r.code !== x.leader.code) peers[r.code] = r; }));
      const bases = Object.keys(peers).map(c => peers[c]);
      if (!bases.length) return;
      nLead++;
      leadHit += nset.has(x.leader.code) ? 1 : 0;
      baseN += bases.length;
      bases.forEach(r => { if (nset.has(r.code)) baseHit++; });
    });
    if (!baseN) { themeDaily.push({ date: d.day, a: null, b: null, nLead: 0 }); continue; }
    themeDaily.push({ date: d.day, a: baseHit / baseN, b: leadHit / nLead, nLead: nLead });
  }
  const themeEval = A.evalHit(themeDaily);

  /* H2：5×5；H5：3×3 粗状态 / 只用涨停家数三分位（见 docs/lhb_state_prereg.md） */
  const market = A.marketEval(daily);
  const h5 = A.marketEval(daily, { buckets: 3 });
  const h5zt = A.marketEval(daily, { buckets: 3, state: "zt" });
  const byStreakOut = Object.keys(byStreak).map(k => byStreak[k]).filter(c => c.n >= A.MIN_CELL_N)
    .map(c => Object.assign({}, c, { rate: c.hit / c.n, ci: A.wilson(c.hit, c.n) }));
  return {
    schema: SCHEMA, asOf: new Date().toISOString(),
    window: { from: order[0] || null, to: order[order.length - 1] || null, days: order.length, missing: [] },
    coverage: { days: order.length, expected: order.length },
    daily: daily, baseRates: { cells: cellsOut, extCells: extCellsOut, sentCells: sentCellsOut, breadth: breadthOut, byStreak: byStreakOut, byIntent: byIntentOut },
    intentEval: h9, intentBrierEval: h9b, intentLhbCross: intentLhbCross, intentSealCross: intentSealCross,
    leaderEval: leaderEval,
    themeEval: themeEval,
    market: { q: market.q, cells: market.cells || [], unconditional: null },
    marketEval: { status: market.status, n: market.n, mae: market.mae, baselineMae: market.baselineMae,
      improvement: market.improvement, halves: market.halves },
    h5: { status: h5.status, n: h5.n, mae: h5.mae, baselineMae: h5.baselineMae, improvement: h5.improvement,
      halves: h5.halves, buckets: h5.buckets, state: h5.state, q: h5.q, cells: h5.cells },
    h5zt: { status: h5zt.status, n: h5zt.n, mae: h5zt.mae, baselineMae: h5zt.baselineMae,
      improvement: h5zt.improvement, halves: h5zt.halves, buckets: h5zt.buckets, state: h5zt.state, q: h5zt.q, cells: h5zt.cells },
    hitDaily: hitDaily.length
  };
}

function buildStats(opts) {
  const o = opts || {};
  const days = list();
  if (days.length < MIN_DAYS) {
    return { ok: false, error: "历史不足 " + MIN_DAYS + " 天（现有 " + days.length + "）", days: days.length };
  }
  const st = statsOf(days);
  /* 覆盖：窗口内交易日里缺档的天数 */
  const want = T.dates().filter(x => x >= st.window.from && x <= st.window.to);
  const have = new Set(days.map(d => d.day));
  st.window.missing = want.filter(d => !have.has(d));
  st.coverage = { days: days.length, expected: want.length, pct: want.length ? days.length / want.length : null,
    missing: st.window.missing.length };
  if (o.apply) writeJson(STATS_FILE, st);
  return { ok: true, stats: st, file: STATS_FILE, applied: !!o.apply };
}

/* ---------------- 校验：与东财最近 N 天对拍（只读） ---------------- */
async function validate(n) {
  const L = require("../fetch/lhb_live.js");
  const want = daysBack(n || 11, ymd(new Date()));
  const out = [];
  for (const day of want) {
    const h = load(day);
    if (!h) { out.push({ day: day, ok: false, error: "缺历史档" }); continue; }
    const z = await L._fetch.fetchPool(day, "zt").catch(e => ({ rows: [], error: e.message }));
    if (!z.rows.length) { out.push({ day: day, ok: null, error: "东财无当日池（超出保留窗）" }); continue; }
    const em = {}, th = {};
    /* 10jqka 的 `HS,GEM2STAR` 不含北交所；东财池里还有退市股 —— 这两类**先剔除**再比代码集合，
     *   否则会把“数据源覆盖范围不同”误报成“同一天少了几只”。 */
    const skip = (code, name) => A.isBse(code) || /退/.test(String(name || ""));
    z.rows.forEach(r => { if (!skip(r.code, r.name)) em[r.code] = r; });
    (h.rows || []).forEach(r => { if (!skip(r.code, r.name)) th[r.code] = r; });
    const codes = new Set(Object.keys(em).concat(Object.keys(th)));
    let onlyEm = 0, onlyTh = 0, first = 0, fund = 0, streak = 0, both = 0;
    codes.forEach(c => {
      const a = em[c], b = th[c];
      if (!b) { onlyEm++; return; }
      if (!a) { onlyTh++; return; }
      both++;
      if (a.firstSeal !== b.firstSeal) first++;
      /* 10jqka 的封单额按 10 元取整（实测差 2–12 元）；>100 元才认为口径不一致 */
      if (Math.abs((a.fund || 0) - (b.orderAmount || 0)) > 100) fund++;
      if (a.lbc !== b.streak) streak++;
    });
    out.push({ day: day, ok: true, em: z.rows.length, th: h.rows.length, onlyEm: onlyEm, onlyTh: onlyTh,
      both: both, firstMismatch: first, fundMismatch: fund, streakMismatch: streak });
    await sleep(300);
  }
  const okDays = out.filter(x => x.ok === true);
  const bad = okDays.some(x => x.onlyEm > 0 || x.onlyTh > 0 || x.fundMismatch > 0 ||
    (x.both && x.firstMismatch / x.both > 0.05) ||
    (x.both && x.streakMismatch / x.both > 0.02));
  return { ok: !bad && okDays.length > 0, days: out };
}

/* ---------------- CLI ---------------- */
if (require.main === module) {
  const argv = process.argv.slice(2);
  const KNOWN = ["--days", "--day", "--apply", "--force", "--stats", "--validate", "--list", "--json"];
  const USAGE = "用法：node src/server/lhb_history.js [--days=246] [--day=YYYY-MM-DD] [--apply] [--force] [--stats] [--validate=11] [--list] [--json]";
  const g = CF.apply(argv, KNOWN, USAGE);
  if (g.exit !== null) process.exit(g.exit);
  const empty = CF.emptyValued(argv, ["--days", "--day", "--validate"]);
  if (empty.length) { console.error("✗ 显式空值：" + empty.join("、") + "\n" + USAGE); process.exit(2); }
  const APPLY = CF.has(argv, "--apply"), FORCE = CF.has(argv, "--force"), JSONOUT = CF.has(argv, "--json");
  const daysArg = CF.value(argv, "--days", "246");
  const n = parseInt(daysArg, 10);
  if (!isFinite(n) || n < 1 || n > 300) { console.error("✗ --days 必须是 1..300 的整数（收到 " + JSON.stringify(daysArg) + "）"); process.exit(2); }
  const dayArg = CF.value(argv, "--day", "");
  const target = dayArg ? dashed(dayArg) : ymd(new Date());

  (async () => {
    if (CF.has(argv, "--list")) {
      const rows = list();
      if (JSONOUT) { console.log(JSON.stringify(rows.map(x => ({ day: x.day, count: x.count })), null, 1)); return; }
      console.log("历史池：" + rows.length + " 天" + (rows.length ? "（" + rows[0].day + " ~ " + rows[rows.length - 1].day + "）" : ""));
      rows.slice(-10).forEach(x => console.log("  " + x.day + "  " + x.count + " 只"));
      return;
    }
    if (CF.has(argv, "--validate")) {
      const r = await validate(parseInt(CF.value(argv, "--validate", "11"), 10) || 11);
      if (JSONOUT) console.log(JSON.stringify(r, null, 1));
      else {
        console.log("=== 与东财对拍（最近 " + r.days.length + " 天）===");
        r.days.forEach(x => console.log("  " + (x.ok === true ? "✓" : (x.ok === null ? "•" : "✗")) + " " + x.day +
          (x.ok === true ? "  东财 " + x.em + " / 同花顺 " + x.th + " · 仅东财 " + x.onlyEm + " · 仅同花顺 " + x.onlyTh +
            " · 首封差 " + x.firstMismatch + " · 封单差 " + x.fundMismatch + " · 连板差 " + x.streakMismatch : "  " + (x.error || ""))));
        console.log(r.ok ? "✓ 对拍通过" : "✗ 对拍未过");
      }
      process.exit(r.ok ? 0 : 1);
    }
    if (CF.has(argv, "--stats")) {
      const r = buildStats({ apply: APPLY });
      if (JSONOUT) console.log(JSON.stringify({ ok: r.ok, days: r.days, file: r.file }, null, 1));
      else console.log(r.ok ? "✓ stats 已生成（" + r.stats.window.days + " 天）→ " + r.file + (APPLY ? "" : "（dry-run）") : "✗ " + r.error);
      process.exit(r.ok ? 0 : 1);
    }

    const plan = dayArg ? [target] : daysBack(n, target);
    const todo = plan.filter(d => FORCE || !load(d));
    if (!APPLY) {
      console.log("=== 历史池回填（dry-run）· " + plan.length + " 天 ===");
      console.log("  缺档：" + todo.length + " 天" + (todo.length ? "（" + todo[0] + " ~ " + todo[todo.length - 1] + "）" : ""));
      console.log("（加 --apply 抓取并重建 stats；--force 覆盖已有档）");
      if (JSONOUT) console.log(JSON.stringify({ apply: false, plan: plan.length, todo: todo.length }, null, 1));
      return;
    }
    let bad = 0, done = 0;
    for (const d of plan) {
      if (!FORCE && load(d)) continue;
      try {
        const obj = deriveStreak(d, await fetchDay(d));
        writeJson(fileOf(d), obj);
        done++;
        if (!JSONOUT) console.log("[lhb-hist] " + d + "  " + obj.count + " 只 · 最高 " + obj.rows.reduce((m, r) => Math.max(m, r.streak || 0), 0) + " 板");
      } catch (e) { bad++; console.error("[lhb-hist] " + d + " ✗ " + (e && e.message || e)); }
      await sleep(350);
    }
    const st = buildStats({ apply: true });
    if (JSONOUT) console.log(JSON.stringify({ apply: true, written: done, bad: bad, stats: st.ok, days: st.days, error: st.error }, null, 1));
    else console.log(st.ok ? "✓ 回填 " + done + " 天，stats " + st.stats.window.days + " 天 → " + STATS_FILE : "✗ stats：" + st.error);
    process.exit(bad || !st.ok ? 1 : 0);
  })().catch(e => { console.error("失败：" + (e && e.message || e)); process.exit(1); });
}

module.exports = { DIR: DIR, STATS_FILE: STATS_FILE, SCHEMA: SCHEMA, MIN_DAYS: MIN_DAYS,
  fileOf: fileOf, load: load, list: list, fetchDay: fetchDay, syncDay: syncDay, deriveStreak: deriveStreak,
  buildStats: buildStats, statsOf: statsOf, validate: validate, daysBack: daysBack };
