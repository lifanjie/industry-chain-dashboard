/* upstreak_scan.js —— 池内「连续上涨基因」扫描（**只读**：不改 data/、不改 presets.js、不联网）
 *
 * ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何 require 之前**。
 *
 * 用法：node tools/upstreak_scan.js [--days=250] [--min-runs=8] [--min-n3=20] [--min-gap=0]
 *                                  [--exclude-preset=limitup]… [--json]
 *
 * =============================================================================
 * 口径（**预注册，写死在这里**；运行时原样打印，不许事后改口径）
 *
 * 数据源：`data/daily_bars_long.js` 的 `DAILY_BARS_LONG[code]`（池子自己的长历史日线，末根=最新交易日，
 *   **不复权**）；名称/链/段来自 `data/presets.js`（vm 取 `PRESETS`，不手写名字、不联网）。
 * 窗口：每只票取**最近 `--days`（默认 250）个有效交易日**（有效=收盘>0；长历史前置 0 槽位算"无历史"先剔除）。
 *   ⚠ 窗口**自包含**：跨左边界的那一段被截断（`maxRun` 轻微低估）。
 *   ⚠ 不复权：除权日价格向下跳 ⇒ 不会造假"上涨日"，但**分红除权日会吃掉一根真实上涨**（每年至多 1 天/票）。
 * 上涨日：`c[i] > c[i-1]`（严格大于，平盘不算）。
 * 段：连续上涨日的**极大运行段**（run）。
 * 指标：`runs3`=长度 ≥3 的段数；`maxRun`=最长段长度；`bestGain`=所有 ≥3 段里累计涨幅最大者（%，段首日前收→段末日收盘）；
 *   `base`=窗口内上涨日占比（%）=上涨日数/(窗口天数-1)；`cont3`=**P(次日上涨 | 当日已连涨 ≥3 日)**（%）；
 *   `n3`=该条件样本数（条件日与其次日都必须在窗口内）；**`gap` = `cont3 − base`（单位：百分点 pp）**。
 * 命中判据（预注册）：**`runs3 ≥ --min-runs` 且 `n3 ≥ --min-n3` 且 `gap ≥ --min-gap`**。
 *   `--min-gap` 默认 0（即 cont3 ≥ base）；2026-10-14 用户拍板「先修判据」，实测口径定为
 *   `--min-runs=17`（池内 90 分位）·`--min-n3=30`·`--min-gap=8`（旧默认 8/20/>base 几乎不筛票：
 *   池内 runs3 中位 14 ⇒ 命中 617/1535 = 40.2%，故收紧）。
 * 排除链 `--exclude-preset=<链名>`（可重复）：该链的票**不参与排名与命中**，但**单独统计并打印**
 *   （几只 / 其中几只原本会命中 / 其中几只还在别的链里 —— 不静默丢）。用途：剔除"循环论证"——`limitup`
 *   链本身就是按涨停次数选出来的，不排除它，前排必然被它占满。
 * 历史不足 `--days` 个有效交易日的票**单独列、不进任何排名**。
 * 诚实性：这是**样本内描述**，不是可交易信号 —— `gap` 只说明"该票历史上连涨 ≥3 日后次日上涨的频率
 *   比它自己的基准高多少"，**没有**扣成本、**没有**做样本外、**没有**做多重比较校正（在整池里挑极端值，
 *   本身带选择偏差；`n3` 只有几十 ⇒ `gap` 的抽样误差达数个百分点）。
 *   **不许**据此下单；要落地必须先预注册 + 留出段检验（见 AGENTS.md §0d 与 `src/core/exec_eval.js`）。
 * ========================================================================== */
const CF = require("../src/shared/cli_flags.js");
const KNOWN = ["--days", "--min-runs", "--min-n3", "--min-gap", "--exclude-preset", "--json", "--help", "-h"];
const USAGE = "用法：node tools/upstreak_scan.js [--days=250] [--min-runs=17] [--min-n3=30] [--min-gap=8] [--exclude-preset=limitup]… [--json]";
const _g = CF.apply(process.argv.slice(2), KNOWN, USAGE);
if (_g.exit !== null) process.exit(_g.exit);
/* R12/N232 同族：`--x=`（显式空值）不许静默回落成默认值 ⇒ 直接拒绝 */
const _empty = CF.emptyValued(process.argv.slice(2), ["--days", "--min-runs", "--min-n3", "--min-gap", "--exclude-preset"]);
if (_empty.length) { console.error(USAGE + "\n  ⚠ 显式空值的参数：" + _empty.join("、") + "（**不许静默回落成默认值**）"); process.exit(2); }

const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.resolve(__dirname, "..");
const args = process.argv.slice(2);
const num = (name, def) => { const v = CF.value(args, name, String(def)); const n = parseInt(v, 10); return isFinite(n) ? n : def; };
const DAYS = num("--days", 250), MIN_RUNS = num("--min-runs", 8), MIN_N3 = num("--min-n3", 20), MIN_GAP = num("--min-gap", 0);
const AS_JSON = CF.has(args, "--json");
/* 可重复的 `--exclude-preset=`：取值唯一实现 CF.value 只给第一个 ⇒ 其余的按前缀补齐；两种写法都兼容 */
const EX = Array.from(new Set(
  args.filter(a => a.indexOf("--exclude-preset=") === 0).map(a => a.slice("--exclude-preset=".length))
    .concat((() => { const p = CF.value(args, "--exclude-preset", ""); return p ? [p] : []; })())
)).filter(Boolean);
const SUFFIX = (MIN_RUNS !== 8 || MIN_N3 !== 20 || MIN_GAP !== 0 ? "_strict" : "") + (EX.length ? "_no" + EX.join("-") : "");
const STAMP = new Date().toISOString().slice(0, 10) + SUFFIX;
const OUT_JSON = path.join(ROOT, "archive", "dev-out", "upstreak_" + STAMP + ".json");
const OUT_TXT = path.join(ROOT, "archive", "dev-out", "upstreak_" + STAMP + ".txt");

/* ---- 池子（presets，vm 取；名字不手写、不联网） ---- */
const sb = {}; vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(ROOT, "data", "presets.js"), "utf8") + "; this.__R = PRESETS;", sb);
const PRESETS = sb.__R;
const meta = {};                       /* code → {name, chain, seg, chains[]} */
Object.keys(PRESETS).forEach(k => (PRESETS[k].stocks || []).forEach(s => {
  if (!meta[s.code]) meta[s.code] = { name: s.name, chain: k, seg: s.seg, chains: [] };
  if (meta[s.code].chains.indexOf(k) < 0) meta[s.code].chains.push(k);
}));
const POOL = Object.keys(meta);

/* ---- 长历史日线 ---- */
const bl = require(path.join(ROOT, "data", "daily_bars_long.js"));
const L = bl.DAILY_BARS_LONG, DATES = bl.DATES_LONG;

const pct = (arr, p) => {                /* 最近秩（nearest-rank）分位 */
  if (!arr.length) return NaN;
  const a = arr.slice().sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.max(0, Math.round((a.length - 1) * p)))];
};
const r1 = x => Math.round(x * 10) / 10;

/* ---- 单只计算 ---- */
function metrics(code) {
  const rec = L[code];
  if (!rec || !Array.isArray(rec.c)) return { err: "长历史里没有这只票" };
  let lead = 0; while (lead < rec.c.length && !(rec.c[lead] > 0)) lead++;
  const all = rec.c.slice(lead);
  if (all.length < DAYS) return { err: "有效历史 " + all.length + " 日 < 窗口 " + DAYS, valid: all.length };
  const c = all.slice(-DAYS), n = c.length;
  const up = new Array(n).fill(false);
  for (let i = 1; i < n; i++) up[i] = c[i] > c[i - 1];
  /* 段 */
  const runs = []; let i = 1;
  while (i < n) {
    if (!up[i]) { i++; continue; }
    const start = i; while (i + 1 < n && up[i + 1]) i++;
    const end = i; runs.push({ start, end, len: end - start + 1 });
    i++;
  }
  const big = runs.filter(r => r.len >= 3);
  let bestGain = 0, bestRun = null;
  big.forEach(r => {
    const gain = (c[r.end] / c[r.start - 1] - 1) * 100;
    if (gain > bestGain) { bestGain = gain; bestRun = r; }
  });
  /* cont3：当日已连涨 ≥3 日 */
  const lenAt = new Array(n).fill(0);
  runs.forEach(r => { for (let j = r.start; j <= r.end; j++) lenAt[j] = j - r.start + 1; });
  let n3 = 0, hit3 = 0;
  for (let j = 1; j < n - 1; j++) if (lenAt[j] >= 3) { n3++; if (up[j + 1]) hit3++; }
  const upDays = up.filter(Boolean).length;
  const baseRaw = (upDays / (n - 1)) * 100, cont3Raw = n3 ? (hit3 / n3) * 100 : null;
  return {
    code, n, runs3: big.length, maxRun: runs.reduce((a, r) => Math.max(a, r.len), 0),
    bestGain: r1(bestGain), bestRunLen: bestRun ? bestRun.len : 0,
    base: r1(baseRaw), cont3: cont3Raw === null ? null : r1(cont3Raw), n3,
    gap: cont3Raw === null ? null : r1(cont3Raw - baseRaw),
    last: DATES[lead + all.length - 1] || DATES[DATES.length - 1],
  };
}
const isHit = r => r.runs3 >= MIN_RUNS && r.n3 >= MIN_N3 && r.gap !== null && r.gap >= MIN_GAP;

/* ---- 跑全池 ---- */
const rows = [], insuff = [], missing = [];
POOL.forEach(code => {
  const m = metrics(code);
  const mi = meta[code] || {};
  const nm = mi.name || "", ch = mi.chain || "", sg = mi.seg || "";
  if (m.err) { (m.valid != null ? insuff : missing).push({ code, name: nm, chain: ch, seg: sg, why: m.err, valid: m.valid }); return; }
  rows.push(Object.assign(m, { name: nm, chain: ch, seg: sg, chains: mi.chains || [ch], excluded: (mi.chains || [ch]).some(x => EX.indexOf(x) >= 0) }));
});

/* 排除链：不参与排名与命中，但单独统计 */
const ranked = rows.filter(r => !r.excluded), exRows = rows.filter(r => r.excluded);
const exHit = exRows.filter(isHit);
const exMulti = exRows.filter(r => r.chains.some(x => EX.indexOf(x) < 0));

const hits = ranked.filter(isHit).sort((a, b) => b.gap - a.gap || b.runs3 - a.runs3);
const byRuns = ranked.slice().sort((a, b) => b.runs3 - a.runs3 || b.gap - a.gap);
const byEdge = ranked.slice().sort((a, b) => b.gap - a.gap || b.runs3 - a.runs3);
const byGain = ranked.slice().sort((a, b) => b.bestGain - a.bestGain);
const R = k => ranked.map(r => r[k]).filter(v => v !== null && isFinite(v));
const gapArr = R("gap").sort((a, b) => a - b);
const totalDays = ranked.reduce((a, r) => a + r.n, 0);
const stN = a => a.filter(r => /ST/i.test(r.name)).length;

/* ---- 产物（JSON 全量 + TXT 人读） ---- */
const brief = r => [r.code, r.name, r.chain + "/" + r.seg, "runs3=" + r.runs3, "maxRun=" + r.maxRun,
  "bestGain=" + r.bestGain + "%", "cont3=" + r.cont3 + "%", "n3=" + r.n3, "base=" + r.base + "%", "gap=" + r.gap + "pp"].join(" ");
const out = {
  asOf: new Date().toISOString(), days: DAYS, minRuns: MIN_RUNS, minN3: MIN_N3, minGap: MIN_GAP, exclude: EX,
  pool: POOL.length, covered: rows.length, ranked: ranked.length, excluded: exRows.length,
  excludedWouldHit: exHit.length, excludedMultiChain: exMulti.length,
  insuff: insuff.length, missing: missing.length, totalDays,
  pctile: {
    gap: { p25: pct(gapArr, .25), p50: pct(gapArr, .5), p75: pct(gapArr, .75), p90: pct(gapArr, .9), p95: pct(gapArr, .95), p99: pct(gapArr, .99), max: gapArr.length ? gapArr[gapArr.length - 1] : NaN },
    runs3: { p25: pct(R("runs3"), .25), p50: pct(R("runs3"), .5), p75: pct(R("runs3"), .75), p90: pct(R("runs3"), .9) },
    cont3: { p25: pct(R("cont3"), .25), p50: pct(R("cont3"), .5), p75: pct(R("cont3"), .75) },
    base: { p25: pct(R("base"), .25), p50: pct(R("base"), .5), p75: pct(R("base"), .75) },
    bestGain: { p25: pct(R("bestGain"), .25), p50: pct(R("bestGain"), .5), p75: pct(R("bestGain"), .75) },
    maxRun: { p25: pct(R("maxRun"), .25), p50: pct(R("maxRun"), .5), p75: pct(R("maxRun"), .75) },
  },
  hits, hitsST: stN(hits), topRuns40: byRuns.slice(0, 40), topEdge40: byEdge.slice(0, 40), topGain40: byGain.slice(0, 40),
  excludedRows: exRows.map(r => ({ code: r.code, name: r.name, chains: r.chains, runs3: r.runs3, gap: r.gap, n3: r.n3, wouldHit: isHit(r) })),
  insufficient: insuff, missing, all: ranked,
};
fs.writeFileSync(OUT_JSON, JSON.stringify(out));
fs.writeFileSync(OUT_TXT, [
  "upstreak_scan " + out.asOf + " · 窗口 " + DAYS + " 日 · 判据 runs3>=" + MIN_RUNS + " 且 n3>=" + MIN_N3 + " 且 gap(=cont3-base)>=" + MIN_GAP + "pp" +
    (EX.length ? " · 排除链 [" + EX.join(",") + "]" : ""),
  "池 " + POOL.length + " · 覆盖 " + rows.length + " · 参与排名 " + ranked.length + " · 被排除 " + exRows.length +
    "（其中原本会命中 " + exHit.length + " · 还在别的链里 " + exMulti.length + "）· 历史不足 " + insuff.length + " · 长历史缺失 " + missing.length + " · 总样本日 " + totalDays,
  "gap 分位：25%=" + out.pctile.gap.p25 + " 50%=" + out.pctile.gap.p50 + " 75%=" + out.pctile.gap.p75 + " 90%=" + out.pctile.gap.p90 + " 95%=" + out.pctile.gap.p95 + " 99%=" + out.pctile.gap.p99 + " max=" + out.pctile.gap.max,
  "", "★ 命中（" + hits.length + " 只，按 gap 降序）", ...hits.map(r => "  " + brief(r)),
  "", "★ 被排除链的票（" + exRows.length + " 只；★=原本会命中）", ...out.excludedRows.map(r => "  " + (r.wouldHit ? "★ " : "  ") + r.code + " " + r.name + " [" + r.chains.join("+") + "] runs3=" + r.runs3 + " gap=" + r.gap + "pp n3=" + r.n3),
  "", "★ runs3 前 40（排除后）", ...byRuns.slice(0, 40).map((r, i) => "  " + (i + 1) + ". " + brief(r)),
  "", "★ gap 前 40（排除后）", ...byEdge.slice(0, 40).map((r, i) => "  " + (i + 1) + ". " + brief(r)),
  "", "★ bestGain 前 40（排除后）", ...byGain.slice(0, 40).map((r, i) => "  " + (i + 1) + ". " + brief(r)),
  "", "★ 历史不足（单独列，不进排名）", ...insuff.map(r => "  " + r.code + " " + r.name + " " + r.chain + "/" + r.seg + " — " + r.why),
  "", "★ 长历史缺失", ...missing.map(r => "  " + r.code + " " + r.name + " — " + r.why),
].join("\n"));

/* ---- 打印 ---- */
const L1 = s => console.log(s);
L1("口径：窗口=最近 " + DAYS + " 个有效交易日 · 上涨日=收盘>前收 · 段=连续上涨极大段 · runs3=长度≥3 的段数 ·");
L1("      bestGain=≥3 段里最大累计涨幅(%) · base=上涨日占比(%) · cont3=P(次日上涨|当日已连涨≥3日)(%) · n3=该条件样本数 ·");
L1("      **gap = cont3 − base（pp）** · 判据（预注册）= runs3>=" + MIN_RUNS + " 且 n3>=" + MIN_N3 + " 且 gap>=" + MIN_GAP + "pp ·");
L1("      排除链 = [" + (EX.length ? EX.join(",") : "无") + "]（其票不参与排名与命中，单独统计）· 数据=daily_bars_long(不复权) · 窗口自包含(左界截断)。");
L1("⚠ 免责：样本内描述≠可交易信号 —— 未扣成本、未做样本外、未做多重比较校正（整池挑极值本身有选择偏差，且 n3 只有几十 ⇒ gap 有数 pp 抽样误差）。");
L1("");
L1("池 " + POOL.length + " 只 · 覆盖(≥" + DAYS + " 日) " + rows.length + " 只 · **参与排名 " + ranked.length + " 只** · 被排除 " + exRows.length + " 只 · 历史不足 " + insuff.length + " 只 · 长历史缺失 " + missing.length + " 只 · 总样本日 " + totalDays);
if (EX.length) L1("  被排除（[" + EX.join(",") + "]）：" + exRows.length + " 只，其中**原本会命中 " + exHit.length + " 只**、还在别的链里的 " + exMulti.length + " 只 ⇒ " + exMulti.slice(0, 8).map(r => r.code + r.name).join(" ") + (exMulti.length > 8 ? " …" : ""));
if (insuff.length) L1("  历史不足：" + insuff.map(r => r.code + r.name + "(" + r.valid + "日)").join(" "));
if (missing.length) L1("  缺失：" + missing.map(r => r.code + r.name).join(" "));
L1("命中（runs3>=" + MIN_RUNS + " 且 n3>=" + MIN_N3 + " 且 gap>=" + MIN_GAP + "pp）= **" + hits.length + " 只** / 参与排名 " + ranked.length + " = " + r1(hits.length / Math.max(1, ranked.length) * 100) + "%（其中名称带 ST " + out.hitsST + " 只）");
L1("**gap 分位**：25% " + out.pctile.gap.p25 + " · 中位 " + out.pctile.gap.p50 + " · 75% " + out.pctile.gap.p75 + " · 90% " + out.pctile.gap.p90 + " · 95% " + out.pctile.gap.p95 + " · 99% " + out.pctile.gap.p99 + " · max " + out.pctile.gap.max + "（pp）");
L1("runs3 分位：25% " + out.pctile.runs3.p25 + " · 中位 " + out.pctile.runs3.p50 + " · 75% " + out.pctile.runs3.p75 + " · 90% " + out.pctile.runs3.p90);
L1("cont3 分位：25% " + out.pctile.cont3.p25 + " · 中位 " + out.pctile.cont3.p50 + " · 75% " + out.pctile.cont3.p75 + " | base 分位：25% " + out.pctile.base.p25 + " · 中位 " + out.pctile.base.p50 + " · 75% " + out.pctile.base.p75);
L1("bestGain 分位：25% " + out.pctile.bestGain.p25 + " · 中位 " + out.pctile.bestGain.p50 + " · 75% " + out.pctile.bestGain.p75 + " | maxRun 分位：25% " + out.pctile.maxRun.p25 + " · 中位 " + out.pctile.maxRun.p50 + " · 75% " + out.pctile.maxRun.p75);
L1("");
L1("★ 命中清单 top " + Math.min(30, hits.length) + "（代码 名称 链/段 runs3 maxRun bestGain% cont3 n3 base gap）");
hits.slice(0, 30).forEach(r => L1("  " + brief(r)));
L1("");
L1("★ runs3 top12（排除后）：" + byRuns.slice(0, 12).map(r => r.code + " " + r.name + "(" + r.runs3 + "/gap" + r.gap + ")").join(" · "));
L1("★ bestGain top15：" + byGain.slice(0, 15).map(r => r.code + " " + r.name + " " + r.bestGain + "%").join(" · "));
L1("");
const bd = rows.find(r => r.code === "002552");
if (bd) {
  const rank = byRuns.findIndex(r => r.code === "002552") + 1, rankAll = rows.slice().sort((a, b) => b.runs3 - a.runs3).findIndex(r => r.code === "002552") + 1;
  L1("★ 002552 宝鼎科技（判据自证）：" + brief(bd) + " | 排除=" + bd.excluded + " · 命中=" + (hits.some(r => r.code === "002552") ? "是" : (bd.excluded ? "否（被排除链剔除；**原本会命中=" + (isHit(bd) ? "是" : "否") + "**）" : "否")) +
    " · runs3 排名 " + (rank || "-") + "/" + ranked.length + (rankAll ? "（含被排除全池第 " + rankAll + "/" + rows.length + "）" : ""));
} else L1("★ 002552 宝鼎科技：未在池内或长历史缺失");
L1("");
L1("产物：全量 JSON → " + OUT_JSON);
L1("      人读 TXT → " + OUT_TXT);
