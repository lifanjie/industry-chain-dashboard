/* 清理误写入的 mainPct / xlFlow：
 * 第一批回填时我用新浪的 turnover 当成交额算了净额占比，得到 4117236% 这类荒谬值
 * （178 行全部 >100%，正常的 613 行中位数 6.59%）。xlFlow 也是不同口径。
 * 只保留确定正确的 mainFlow，其余置 null。
 *
 * 判定方式：只动"原本就没有 flow"的那批（它们的 mainPct 必然为 null），
 * 用 >100% 或绝对值异常作为二次校验，避免误伤本来正常的行。
 */
"use strict";
const fs = require("fs"), path = require("path");
const HIST = path.join(path.resolve(__dirname, "../.."), "history");
const BAD_PCT = 100;            // 净额占比超过 100% 视为异常（正常中位 6.59%）

let files = 0, rows = 0;
for (const f of fs.readdirSync(HIST).filter(x => /^\d{8}\.json$/.test(x))) {
  const fp = path.join(HIST, f);
  const snap = JSON.parse(fs.readFileSync(fp, "utf8"));
  const stocks = snap.stocks || {};
  let touched = 0;
  Object.keys(stocks).forEach(c => {
    const r = stocks[c];
    if (!r) return;
    const pct = Array.isArray(r) ? null : r.mainPct;
    if (pct != null && Math.abs(pct) > BAD_PCT) {
      r.mainPct = null;
      if (r.xlFlow != null) r.xlFlow = null;   // 同批写入，口径同样存疑
      touched++;
    }
  });
  if (touched) {
    if (snap._backfill) snap._backfill.note = (snap._backfill.note || "").replace("；资金流已补齐", "；mainFlow 已补齐（mainPct/xlFlow 留空：新浪口径不可靠）");
    fs.writeFileSync(fp, JSON.stringify(snap), "utf8");
    console.log("  " + f + "：清理 " + touched + " 行");
    files++; rows += touched;
  }
}
console.log("\n共处理 " + files + " 个存档，" + rows + " 行");

/* 清理后复核 */
console.log("\n=== 复核：各日 mainPct 是否已无异常 ===");
for (const f of fs.readdirSync(HIST).filter(x => /^\d{8}\.json$/.test(x)).sort()) {
  const snap = JSON.parse(fs.readFileSync(path.join(HIST, f), "utf8"));
  const rows2 = snap.stocks || {};
  const vals = Object.keys(rows2).map(c => rows2[c] && rows2[c].mainPct).filter(v => v != null).map(Math.abs);
  vals.sort((a, b) => a - b);
  const noFlow = Object.keys(rows2).filter(c => { const r = rows2[c]; const mf = Array.isArray(r) ? r[3] : (r || {}).mainFlow; return mf == null || isNaN(mf); }).length;
  console.log("  " + f + "  有mainPct " + String(vals.length).padStart(4) +
    "  中位 " + (vals.length ? vals[Math.floor(vals.length / 2)].toFixed(2) : "—") + "%" +
    "  最大 " + (vals.length ? vals[vals.length - 1].toFixed(2) : "—") + "%" +
    "  mainFlow缺失 " + noFlow);
}
