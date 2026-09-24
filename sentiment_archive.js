#!/usr/bin/env node
/* =============================================================================
 * sentiment_archive.js — 市场情绪/资金面的**逐日存档**（sentiment/YYYYMMDD.json）
 *
 * 为什么要它：
 *   本项目反复出现同一个瓶颈 —— **中线的慢变量没有历史**。
 *   sectors_data.js（板块资金流/两融/北向/温度计）、market_latest.json（当日快照）、
 *   events_data.js 全都是"当前截面"，被后一天覆盖。于是任何"中线策略"都只能拿
 *   技术指标（日线）做回放，而这些真正属于中线的输入项**永远无法回放**，
 *   也就永远过不了 G1（可回放），等级永远停在 E2。
 *   本文件把它们每天**冻结**一份：从今天起，一个月后就有 20 天，一年后就有 240 天。
 *   一天一个 JSON（约 30~60 KB），一年约 15 MB —— 存得起。
 *
 * ★ 重要边界（写死在设计里）：
 *   这份存档**故意不被选股/预警消费**。现在没有任何历史去验证"板块资金流能不能预测收益"，
 *   拿它去打分就是又一个"用当前快照给历史打分"的前视错误。
 *   它现在只有一个用途：**为将来积累可回放样本**。等天数到了，再走一遍
 *   「先测量、再上线」的流程（见 methodology.md）。
 *
 * 记录结构：
 *   { date:"YYYYMMDD", ts, traded:true,
 *     index:{sh000905:{close, chg1, chg5}},        // 由 index_bars.js 末几根算，不是抓的
 *     pool:{n, upRatio, medianChg, limitUp, limitDown, amountYi, amountSrc},  // 池内广度，本地算
 *     board:{industry:[{name,chg,mainFlow,mainPct}], concept:[...]},          // 板块资金流前 N
 *     margin:{date, market}, north:{...}, heat:{...} }                        // 原样冻结
 *
 * 用法：
 *   node sentiment_archive.js            # 生成今天的存档（已存在则跳过）
 *   node sentiment_archive.js --force    # 覆盖
 *   node sentiment_archive.js --list     # 列出已存档天数与覆盖区间
 * 被 server.js 调用：sentiment.refresh(dir)（收盘链里排在 doPicks 之后）
 * 保护：拿不到任何有效输入 → 不写文件（宁缺勿假）
 * ==========================================================================*/
"use strict";
const TZ = require("./tz.js");
const fs = require("fs");
const path = require("path");

const DIR = __dirname;
const args = process.argv.slice(2);
const HAS = n => args.indexOf(n) >= 0;
const SUB = "sentiment";
const TOP_BOARD = 12;         // 每个板块类别冻结前 N 名（按主力净流入绝对值）

function subDir(dir) { return path.join(dir || DIR, SUB); }
function fileOf(dir, date) { return path.join(subDir(dir), date + ".json"); }
function dstr(d) {
  const x = d || new Date();
  return x.getFullYear() + String(x.getMonth() + 1).padStart(2, "0") + String(x.getDate()).padStart(2, "0");
}
function rd(v, d) { return (v == null || isNaN(v)) ? null : Math.round(v * Math.pow(10, d == null ? 2 : d)) / Math.pow(10, d == null ? 2 : d); }

/* 从 sectors_data.js 读（它是 `const SECTORS = {...}` + window/module 双导出） */
function readSectors(dir) {
  try {
    const t = fs.readFileSync(path.join(dir || DIR, "sectors_data.js"), "utf8");
    const m = t.match(/const SECTORS\s*=\s*(\{[\s\S]*?\});\s*\n/);
    if (!m) return null;
    return JSON.parse(m[1]);
  } catch (e) { return null; }
}
function readSnap(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir || DIR, "market_latest.json"), "utf8")); } catch (e) { return null; }
}
function readIndexBars(dir) {
  try { return require(path.join(path.resolve(dir || DIR), "index_bars.js")); } catch (e) { return null; }
}

/* ---------- 从当日快照算池内广度（本地算，不额外抓） ---------- */
function poolStats(snap) {
  const rows = Object.keys((snap && snap.stocks) || {}).map(c => snap.stocks[c])
    .filter(r => r && r.price != null && isFinite(r.chg));
  if (!rows.length) return null;
  const chg = rows.map(r => r.chg);
  const sorted = chg.slice().sort((a, b) => a - b);
  const med = sorted.length % 2 ? sorted[(sorted.length - 1) / 2]
    : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  let amount = 0, amtSrc = null;
  rows.forEach(r => { if (r.amount > 0) { amount += r.amount; amtSrc = "快照"; } });
  return {
    n: rows.length,
    upRatio: rd(chg.filter(x => x > 0).length / chg.length * 100, 1),
    medianChg: rd(med, 2),
    limitUp: chg.filter(x => x >= 9.8).length,
    limitDown: chg.filter(x => x <= -9.8).length,
    amountYi: amount > 0 ? rd(amount / 1e8, 1) : null,
    amountSrc: amtSrc
  };
}
/* 指数当日/近 5 日涨跌：直接用 index_bars.js 的序列算（不再发请求，也不会与基准口径分叉） */
function indexStats(ib) {
  if (!ib || !ib.INDEX_BARS) return null;
  const out = {};
  Object.keys(ib.INDEX_BARS).forEach(c => {
    const a = ib.INDEX_BARS[c].c;
    if (!Array.isArray(a) || a.length < 6) return;
    const n = a.length;
    out[c] = { close: rd(a[n - 1], 2), chg1: rd((a[n - 1] / a[n - 2] - 1) * 100, 2), chg5: rd((a[n - 1] / a[n - 6] - 1) * 100, 2) };
  });
  return Object.keys(out).length ? out : null;
}
function topBoards(list) {
  return (list || []).slice()
    .sort((a, b) => Math.abs(b.mainFlow || 0) - Math.abs(a.mainFlow || 0))
    .slice(0, TOP_BOARD)
    .map(x => ({ name: x.name, chg: rd(x.chg, 2), mainFlow: rd(x.mainFlow, 2), mainPct: rd(x.mainPct, 2) }));
}

/* ---------- 组装 ---------- */
function build(dir, opts) {
  const o = opts || {};
  const sec = readSectors(dir);
  const snap = readSnap(dir);
  const ib = readIndexBars(dir);
  const pool = poolStats(snap);
  const index = indexStats(ib);
  const date = o.date || dstr();
  const rec = {
    date: date, ts: TZ.isoLocal(), traded: !!(pool || (sec && sec.heat)),
    index: index,
    pool: pool,
    board: sec && sec.boards ? { industry: topBoards(sec.boards.industry), concept: topBoards(sec.boards.concept) } : null,
    margin: sec && sec.margin ? { date: sec.margin.date || null, market: sec.margin.market == null ? null : sec.margin.market } : null,
    north: sec && sec.north && Object.keys(sec.north).length ? sec.north : null,
    heat: sec && sec.heat ? sec.heat : null
  };
  /* 一个有效输入都没有 → 不写（宁缺勿假：写一份空壳会让"已存档天数"变成假话） */
  if (!pool && !index && !rec.board && !rec.margin && !rec.north && !rec.heat) {
    return { saved: false, reason: "无任何有效输入（快照/板块/指数全缺）" };
  }
  return { saved: true, date: date, record: rec };
}

/* ---------- 读写 ---------- */
function save(dir, rec) {
  const d = subDir(dir);
  fs.mkdirSync(d, { recursive: true });
  const p = fileOf(dir, rec.date);
  fs.writeFileSync(p, JSON.stringify(rec) + "\n");
  return { path: p, bytes: fs.statSync(p).size };
}
function has(dir, date) { return fs.existsSync(fileOf(dir, date)); }
/* 已存档天数与覆盖区间 —— 这就是"中线输入什么时候才可回放"的唯一答案 */
function coverage(dir) {
  const d = subDir(dir);
  let files = [];
  try { files = fs.readdirSync(d).filter(f => /^\d{8}\.json$/.test(f)).sort(); } catch (e) { return { days: 0, from: null, to: null, files: [] }; }
  const days = files.map(f => f.slice(0, 8));
  return { days: days.length, from: days[0] || null, to: days[days.length - 1] || null, files: days };
}
function load(dir, n) {
  const cov = coverage(dir);
  const take = cov.files.slice(n ? -n : 0);
  const out = [];
  take.forEach(k => {
    try { out.push(JSON.parse(fs.readFileSync(fileOf(dir, k), "utf8"))); } catch (e) { /* 单份损坏不影响其余 */ }
  });
  return out;
}

/* ---------- 收盘后自动刷新（与 bars_fetch/index_fetch 同款守卫） ---------- */
let doneDay = null;
function refresh(dir, opts) {
  const o = opts || {};
  const now = new Date();
  const day = dstr(now);
  if (!o.force) {
    if (now.getHours() * 60 + now.getMinutes() < 15 * 60 + 5) return { saved: false, reason: "未到收盘时间" };
    if (doneDay === day) return { saved: false, reason: "当天已生成" };
    if (has(dir, day)) { doneDay = day; return { saved: false, reason: "当天已存档" }; }
  }
  try {
    const b = build(dir, o);
    if (!b.saved) return b;
    const s = save(dir, b.record);
    doneDay = day;
    const cov = coverage(dir);
    return { saved: true, date: b.date, bytes: s.bytes, days: cov.days, from: cov.from, to: cov.to };
  } catch (e) { return { saved: false, error: e.message }; }
}

/* ---------- 供数据包/界面引用的"输入可用性台账" ----------
 * 回答的是"哪些输入现在**可回放**、哪些完全不可回放"，而不是"情绪面该怎么用"。
 * 只有天数到了，才谈得上验证。 */
function inputLedger(dir) {
  const cov = coverage(dir);
  const G1 = 60;      // methodology.md 的门槛：独立交易日 ≥ 60 才算"可评级"的量级
  return {
    archive: { days: cov.days, from: cov.from, to: cov.to, gate: G1,
      canReplay: cov.days >= G1,
      why: cov.days >= G1 ? "存档已够 " + G1 + " 天，可以开始做可回放检验"
        : "存档仅 " + cov.days + " 天（需 ≥ " + G1 + " 天）→ 情绪面**不可回放**，任何「情绪面导致」的结论都只能是 E0/E1" },
    /* 这些是"当前截面"型输入，没有逐日存档就永远不可回放 */
    snapshotOnly: [
      { name: "market_latest.json（当日快照）", replayable: false, archivedSince: cov.from },
      { name: "sectors_data.js 板块资金流/两融/北向/温度计", replayable: false, archivedSince: cov.from },
      { name: "events_data.js 事件与催化", replayable: false, archivedSince: null },
      { name: "quality/character（当前快照项）", replayable: false, archivedSince: null }
    ],
    replayableNow: [
      { name: "daily_bars_long.js（210 日 OHLC）", replayable: true },
      { name: "index_bars.js（6 指数 601 日）", replayable: true },
      { name: "picks_log.json（规则逐日留档）", replayable: true }
    ],
    note: "本存档**当前不被选股/预警消费** —— 没有历史就没有验证，拿它打分即是前视。" +
      "它现在的唯一用途是为将来积累可回放样本。"
  };
}

module.exports = { build, save, load, has, coverage, refresh, inputLedger, poolStats, indexStats, topBoards,
  SUB, TOP_BOARD, fileOf };

if (require.main === module) {
  const dir = DIR;
  if (HAS("--list")) {
    const cov = coverage(dir);
    console.log("[sentiment] 已存档 " + cov.days + " 天" +
      (cov.days ? "（" + cov.from + " ~ " + cov.to + "）" : ""));
    console.log("[sentiment] " + inputLedger(dir).archive.why);
    process.exit(0);
  }
  const r = refresh(dir, { force: HAS("--force") });
  if (r.error) { console.error("[sentiment] 失败：" + r.error); process.exit(1); }
  if (!r.saved) { console.log("[sentiment] 跳过：" + r.reason); process.exit(0); }
  console.log("[sentiment] 已存档 " + r.date + "（" + Math.round(r.bytes / 1024) + " KB）→ sentiment/" +
    r.date + ".json | 累计 " + r.days + " 天（" + r.from + " ~ " + r.to + "）");
}
