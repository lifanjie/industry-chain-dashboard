/* 一次性：把存档中的资金流"归零待重取"，以便用与实时管线同口径的新浪数据统一重填。
 *
 * 为什么必须统一：项目自身选的资金流口径就是新浪（snapshot_core.fillFlowFromSina：
 * mainFlow=netamount / mainPct=ratioamount*100 / xlFlow=r0_net），但在东财 push2his
 * 还能连通的时期，部分存档行写的是东财"主力净流入"（同一只 600176 在 0915：
 * 存档 6.06亿 vs market_latest 16.50亿）。连续资金流横跨两种口径，
 * 实测 |净流|≥0.2亿 时符号一致率仅 89% —— 与其披露误差，不如彻底同源。
 *
 * 做法：把交易日存档的 mainFlow/xlFlow/mainPct 置 null、删掉 fsrc，
 *       随后 `node history_backfill.js --flow-gap` 会用新浪统一重填。
 * 非交易日（周末快照，如 0906）不动：新浪没有那一天的数据，置空反而丢信息。
 */
const fs = require("fs"), path = require("path");
const H = path.join(path.resolve(__dirname, "../.."), "history");
const DRY = !process.argv.includes("--apply");

let files = fs.readdirSync(H).filter(f => /^\d{8}\.json$/.test(f)).sort();
let touched = 0, nulled = 0, skipped = [];
for (const f of files) {
  const fp = path.join(H, f);
  const s = JSON.parse(fs.readFileSync(fp, "utf8"));
  if (s.nonTrade === true) { skipped.push(f + "（非交易日，保留）"); continue; }
  const st = s.stocks || {};
  let n = 0;
  Object.keys(st).forEach(c => {
    const r = st[c];
    if (!r || Array.isArray(r)) return;
    if (r.mainFlow != null || r.xlFlow != null || r.mainPct != null) n++;
    r.mainFlow = null; r.xlFlow = null; r.mainPct = null;
    delete r.fsrc;
  });
  s.coverage = Object.assign({}, s.coverage, { flowSina: 0, flowMissing: Object.keys(st).length });
  nulled += n;
  touched++;
  if (!DRY) fs.writeFileSync(fp, JSON.stringify(s));
  console.log("  " + f + "  置空 " + String(n).padStart(4) + " 行");
}
skipped.forEach(x => console.log("  跳过 " + x));
console.log("\n" + (DRY ? "（未加 --apply，仅预演）" : "✓ 已置空") + " " + nulled + " 行 / " + touched + " 个文件");
console.log("下一步：node history_backfill.js --flow-gap --conc 3 --pace 200");
