/* 独立复核 flowIn/flowOut：用**另写一遍**的朴素逻辑手算连续同向天数，
 * 再与 signals_core.flowStreak 的结果逐只比对。不共用任何代码路径，
 * 目的是排除"函数自证"——若两者不一致，说明我对契约的理解有偏差。 */
const fs = require("fs"), vm = require("vm");

const sb = { console }; sb.window = sb; vm.createContext(sb);
vm.runInContext(fs.readFileSync("history_recent.js", "utf8"), sb);
vm.runInContext(fs.readFileSync("signals_core.js", "utf8"), sb);
vm.runInContext(fs.readFileSync("presets.js", "utf8"), sb);
const R = sb.HISTORY_RECENT;
const S = sb.Signals;
const STREAK = S.CFG.streak, YI = S.CFG.flowYi * 1e8;
console.log("口径：≥" + STREAK + " 天同向，且 **日均** |mainFlow| ≥ " + (YI / 1e8).toFixed(2) + "亿（= |合计|/天数，非逐日）\n");

/* 朴素手算：从最新日往前，跳过 partial 日（视为不存在），遇 0 或缺失即停 */
function naive(code) {
  let sign = 0, days = 0, sum = 0, skipped = 0;
  for (let i = R.length - 1; i >= 0; i--) {
    const d = R[i];
    if (d.partial === true) { skipped++; continue; }
    const row = (d.rows || {})[code];
    if (!row) { skipped++; continue; }
    const f = row[3];
    if (f == null) break;
    const s = f > 0 ? 1 : (f < 0 ? -1 : 0);
    if (s === 0) break;
    if (sign === 0) { sign = s; days = 1; sum = f; continue; }
    if (s !== sign) break;
    days++; sum += f;
  }
  return { days, sign, sum, skipped };
}

/* signals_core 需要的 hist 形态（与 signals_view.js 的 sigHistIndex 一致） */
const maxCount = R.reduce((a, d) => Math.max(a, d.count || 0), 0);
const hist = R.map(d => ({
  date: d.date, partial: d.partial === true, coverage: { pool: maxCount },
  byCode: Object.keys(d.rows || {}).reduce((o, c) => {
    const r = d.rows[c];
    o[c] = { name: r[0], price: r[1], chg: r[2], mainFlow: r[3], mainPct: r[4], amount: r[5], bf: r[6] };
    return o;
  }, {})
}));

const codes = Object.keys(R[R.length - 1].rows || {});
let mismatch = 0, cmp = 0;
const inList = [], outList = [];
codes.forEach(c => {
  const a = naive(c);
  const b = S.flowStreak(hist, c, YI);
  cmp++;
  if (a.days !== b.days || a.sign !== b.sign) {
    mismatch++;
    if (mismatch <= 5) console.log("  ✗ 不一致 " + c + "  手算 " + JSON.stringify({ days: a.days, sign: a.sign }) +
      "  函数 " + JSON.stringify({ days: b.days, sign: b.sign }));
  }
  const per = a.days ? Math.abs(a.sum) / a.days : 0;
  if (a.days >= STREAK && per >= YI) (a.sign > 0 ? inList : outList).push({ c, days: a.days, sum: a.sum });
});
console.log("比对 " + cmp + " 只，不一致 " + mismatch + " 只 " + (mismatch ? "← 需要查清" : "✓ 完全一致"));
inList.sort((x, y) => y.days - x.days || y.sum - x.sum);
outList.sort((x, y) => y.days - x.days || x.sum - y.sum);
console.log("\n连续净流入 " + inList.length + " 只（按天数、合计降序，前 8）：");
inList.slice(0, 8).forEach(x => {
  const row = R[R.length - 1].rows[x.c];
  const trail = R.filter(d => d.partial !== true).slice(-x.days).map(d => {
    const v = (d.rows[x.c] || [])[3];
    return d.date.slice(4) + ":" + (v == null ? "—" : (v / 1e8).toFixed(2));
  }).join("  ");
  console.log("  " + x.c + " " + String(row ? row[0] : "").padEnd(6) + " " + x.days + "天 合计" +
    (x.sum / 1e8).toFixed(2) + "亿  | " + trail);
});
console.log("\n连续净流出 " + outList.length + " 只（前 5）：");
outList.slice(0, 5).forEach(x => {
  const row = R[R.length - 1].rows[x.c];
  console.log("  " + x.c + " " + String(row ? row[0] : "").padEnd(6) + " " + x.days + "天 合计" +
    (x.sum / 1e8).toFixed(2) + "亿");
});
