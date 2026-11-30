#!/usr/bin/env node
/* =============================================================================
 * tools/youzi_seats_audit.js — 游资名单的**覆盖率核对**（只读；2026-11-30 新增）
 *
 * 回答三个问题（都用实测数字，不猜）：
 *   ① 现有名单（A/B 层）覆盖了多少**成交额**、多少行？
 *   ② 收 C-低层之后覆盖变成多少？（按日批量席位，2 请求/天）
 *   ③ 还有哪些**未标注的高频营业部**？（列出来给人/上游确认 —— **本工具从不自动标注**）
 *
 * 口径：
 *   · 行 = 买/卖报表里的**原始行**（含同一只票的多条上榜原因，与 `lhb_seats` 的历史口径一致）；
 *   · 机构口径（机构专用 / 沪深股通 / 自然人 / 投资者…）**不计入营业部分母**，否则覆盖率会被它们稀释；
 *   · 金额 = 买入额 + 卖出额（两侧各按本侧金额求和）。
 *
 * 护栏：天数 <5 或营业部行数 <1000 ⇒ 只输出「样本不足」并 exit 2（不发表结论）。
 * 落盘：只写 `<数据根>/lhb/seats/YYYYMMDD.json` 的**缓存**（就是被审计的数据，不是产物）。
 *
 * 用法：node tools/youzi_seats_audit.js [--days=10] [--top=20] [--json]
 * ==========================================================================*/
"use strict";
const path = require("path");
const ROOT = path.resolve(__dirname, "..");
const SeatsDay = require(path.join(ROOT, "src", "fetch", "lhb_seats_day.js"));
const Seats = require(path.join(ROOT, "src", "fetch", "lhb_seats.js"));
const T = require(path.join(ROOT, "src", "shared", "trading_days.js"));
/* N293：研发面入口统一过闸门（`--help` 退 0、未知标志退 2，都在**取数之前**）。 */
const KNOWN = ["--days", "--top", "--json", "--help", "-h"];
const _g = require(path.join(ROOT, "src", "shared", "cli_flags.js")).apply(process.argv.slice(2), KNOWN,
  "用法：node tools/youzi_seats_audit.js [--days=10] [--top=20] [--json]");
if (_g.exit !== null) process.exit(_g.exit);

const args = process.argv.slice(2);
const opt = (n, d) => { const a = args.find(x => x.indexOf("--" + n + "=") === 0); return a ? a.slice(n.length + 3) : d; };
const JSONOUT = args.indexOf("--json") >= 0;
const DAYS = Math.max(1, Math.min(60, parseInt(opt("days", "10"), 10) || 10));
const TOP = Math.max(1, Math.min(100, parseInt(opt("top", "20"), 10) || 20));
const MIN_DAYS = 5, MIN_ROWS = 1000;

/** 非营业部口径（机构专用/股通/自然人/投资者/基金…）——不计入分母。 */
const INST_RE = /机构专用|股通|自然人|投资者|^机构|基金|社保|保险|QFII|券商自营|证券自营|^其他/;
const isInst = name => INST_RE.test(String(name || ""));

/** 席位聚合：name -> {name, buy, sell, n, tag}（tag 取第一次命中的名单标签）。 */
function aggOf(rows) {
  const map = new Map();
  (rows || []).forEach(r => {
    if (!r || !r.name || isInst(r.name)) return;
    const e = map.get(r.name) || { name: r.name, buy: 0, sell: 0, n: 0, tag: null };
    e.buy += r.buy || 0; e.sell += r.sell || 0; e.n++; e.tag = e.tag || r.youzi || null;
    map.set(r.name, e);
  });
  return map;
}
/** 覆盖率：按行与按金额两套；A/B 与 A/B+C 各报一次。 */
function coverageOf(agg) {
  const out = { rows: 0, amt: 0, abRows: 0, abAmt: 0, cRows: 0, cAmt: 0, seats: 0, abSeats: 0, cSeats: 0 };
  agg.forEach(x => {
    const a = x.buy + x.sell;
    out.rows += x.n; out.amt += a; out.seats++;
    const conf = x.tag && x.tag.conf;
    if (conf === "A" || conf === "B") { out.abRows += x.n; out.abAmt += a; out.abSeats++; }
    else if (conf === "C") { out.cRows += x.n; out.cAmt += a; out.cSeats++; }
  });
  return out;
}
/** 未标注的高频营业部（按金额降序）；`tag` 为 null 的才算。 */
function topUnlabeled(agg, top) {
  return Array.from(agg.values()).filter(x => !x.tag)
    .map(x => ({ name: x.name, link: null, rows: x.n, amount: x.buy + x.sell }))
    .sort((a, b) => b.amount - a.amount).slice(0, top || 20)
    .map(x => ({ name: x.name, rows: x.rows, amount: x.amount, yi: +(x.amount / 1e8).toFixed(2) }));
}

const pct = (a, b) => b ? (a / b * 100).toFixed(1) + "%" : "—";

async function main() {
  const dates = (T.dates() || []).filter(d => d <= new Date().toISOString().slice(0, 10)).slice(-DAYS);
  if (dates.length < MIN_DAYS) { console.error("样本不足：交易日历只给到 " + dates.length + " 天（<" + MIN_DAYS + "）"); process.exit(2); }
  const agg = new Map();
  const perDay = [];
  let rows = 0, failed = [];
  for (const d of dates) {
    const r = await SeatsDay.load(d).catch(e => ({ ok: false, error: e.message }));
    if (!r || !r.ok) { failed.push({ day: d, error: (r && r.error) || "取数失败" }); continue; }
    const dayAgg = aggOf((r.buyRows || []).concat(r.sellRows || []));
    dayAgg.forEach((v, k) => {
      const e = agg.get(k) || { name: k, buy: 0, sell: 0, n: 0, tag: null };
      e.buy += v.buy; e.sell += v.sell; e.n += v.n; e.tag = e.tag || v.tag;
      agg.set(k, e);
    });
    rows += dayAgg.size ? Array.from(dayAgg.values()).reduce((s, x) => s + x.n, 0) : 0;
    perDay.push({ day: d, rows: Array.from(dayAgg.values()).reduce((s, x) => s + x.n, 0), ok: true });
  }
  const cov = coverageOf(agg);
  const out = { at: new Date().toISOString(), days: dates.length, failed: failed, rows: rows,
    coverage: { ab: { rows: cov.abRows, rowsPct: +(cov.abRows / Math.max(1, cov.rows) * 100).toFixed(1),
      amt: cov.abAmt, amtPct: +(cov.abAmt / Math.max(1, cov.amt) * 100).toFixed(1), seats: cov.abSeats },
      c: { rows: cov.cRows, rowsPct: +(cov.cRows / Math.max(1, cov.rows) * 100).toFixed(1),
        amt: cov.cAmt, amtPct: +(cov.cAmt / Math.max(1, cov.amt) * 100).toFixed(1), seats: cov.cSeats },
      abc: { amtPct: +((cov.abAmt + cov.cAmt) / Math.max(1, cov.amt) * 100).toFixed(1),
        rowsPct: +((cov.abRows + cov.cRows) / Math.max(1, cov.rows) * 100).toFixed(1) } },
    seats: { distinct: cov.seats, ab: cov.abSeats, c: cov.cSeats, unlabeled: cov.seats - cov.abSeats - cov.cSeats },
    topUnlabeled: topUnlabeled(agg, TOP), perDay: perDay };

  if (rows < MIN_ROWS) { console.error("样本不足：营业部行数 " + rows + "（<" + MIN_ROWS + "）"); process.exit(2); }
  if (JSONOUT) { console.log(JSON.stringify(out, null, 1)); return; }
  console.log("窗口：最近 " + dates.length + " 个交易日（" + dates[0] + " ~ " + dates[dates.length - 1] + "）· 失败 " + failed.length + " 天");
  console.log("营业部行数 " + cov.rows + " · 去重营业部 " + cov.seats + " 家 · 成交额合计 " + (cov.amt / 1e8).toFixed(0) + " 亿");
  console.log("A/B 覆盖：行 " + pct(cov.abRows, cov.rows) + " · 金额 " + pct(cov.abAmt, cov.amt) + "（" + cov.abSeats + " 家出现）");
  console.log("C-低 +：行 " + pct(cov.cRows, cov.rows) + " · 金额 " + pct(cov.cAmt, cov.amt) + "（" + cov.cSeats + " 家）");
  console.log("A/B+C：金额 " + out.coverage.abc.amtPct + "% · 行 " + out.coverage.abc.rowsPct + "%");
  console.log("\n未标注的营业部 Top " + TOP + "（**不自动标注**；要给上游/人工确认）：");
  out.topUnlabeled.forEach((x, i) => console.log("  " + String(i + 1).padStart(2) + ". " + x.yi + " 亿 / " + x.rows + " 次  " + x.name));
}

if (require.main === module) {
  main().catch(e => { console.error("审计失败：" + (e && e.message || e)); process.exit(1); });
}

module.exports = { aggOf: aggOf, coverageOf: coverageOf, topUnlabeled: topUnlabeled, isInst: isInst,
  MIN_DAYS: MIN_DAYS, MIN_ROWS: MIN_ROWS };
