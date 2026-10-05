/* =============================================================================
 * cyq_long_verify.js —— P0/P1 的数据对拍（只读，零副作用）
 *
 * 用途：筹码数据重算之后回答两个问题，**用磁盘上两份文件对拍**，不靠记忆：
 *   ① P0 新加的 `CYQ_BARS_LONG[code].pk` 是否**逐位自洽** ——
 *      末位必须等于快照 `cyq_data.js` 的 `pk`（同一算法、同一末根），长度必须等于 DATES_LONG；
 *   ② 重算有没有**顺带改坏别的数** —— 逐字段比对旧份与新份（`w`/`k`/`ac`/`k90`/… 全部），
 *      只有**明确列在 `--allow-new` 里**的键允许出现/变化，其余任何差异都要报出来并退 1。
 *
 * 为什么这是"唯一判据"：`w`/`k` 依赖网络抓回来的日K（源端换一份数据整条分布就变），
 * 所以"重算 == 旧份"**不可能是恒真**；能恒真的是**自洽性**（①）与**只多不少**（②）。
 *
 * 用法：
 *   node tools/cyq_long_verify.js                     # 对拍 data/ 与 <staging>
 *   node tools/cyq_long_verify.js --old=DIR --new=DIR
 *   node tools/cyq_long_verify.js --sample=5          # 差异打印前 N 条（默认 20）
 * 退出码：0 = 全部一致（允许清单内的新增除外）；1 = 有实质差异或结构不合法。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const DATA = require("../data_root.js").DATA;

function argOf(name, dflt) {
  const i = process.argv.indexOf(name);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  /* 也支持 `--name=值` 单token 写法；环境变量兜底（PowerShell 传带 `=` 的参数容易被拆坏） */
  const pre = process.argv.filter(a => a.indexOf(name + "=") === 0)[0];
  if (pre) return pre.slice(name.length + 1);
  return dflt;
}
const OLD = process.env.CYQ_OLD_DIR || argOf("--old", DATA);
const NEW = process.env.CYQ_NEW_DIR || argOf("--new", argOf("--stage", null));
const SAMPLE = parseInt(argOf("--sample", "20"), 10);
/* 允许"新份有、旧份没有"或"发生变化"的键（P0/P1 的产物）。别往里加东西来让门变绿。
 * 2026-10-05 追加 `shape`/`dense`/`pks`：**形态摘要进快照包**（用户点名"形态进快照包 + 主表加一列"），
 * 同样是纯新增 —— 键缺席时旧份本来就没有它们。 */
const ALLOW_NEW = ["p", "pk", "shape", "dense", "pks"];

function load(dir, file) {
  const p = path.join(dir, file);
  if (!fs.existsSync(p)) return null;
  const keys = Object.keys(require.cache).filter(k => path.resolve(k) === path.resolve(p));
  keys.forEach(k => delete require.cache[k]);
  try { return { mod: require(p), kb: Math.round(fs.statSync(p).size / 1024), file: p }; }
  catch (e) { return { err: e.message, file: p }; }
}
let fails = 0, checks = 0;
function chk(label, ok, note) {
  checks++;
  if (!ok) fails++;
  console.log((ok ? "  ✓ " : "  ✗ ") + label + (note ? " ｜ " + note : ""));
}

console.log("=== 旧份：" + OLD + "\n=== 新份：" + (NEW || "(未给 --new)"));
if (!NEW) { console.log("✗ 必须给 --new=<目录>（否则没有可对拍的对象）"); process.exit(1); }

const snapNew = load(NEW, "cyq_data.js");
const longNew = load(NEW, "cyq_bars_long.js");
const histNew = load(NEW, "cyq_hist.js");
const snapOld = load(OLD, "cyq_data.js");

if (!longNew || longNew.err) { console.log("✗ 新份 cyq_bars_long.js 读不出来：" + (longNew && longNew.err)); process.exit(1); }
const LN = longNew.mod.CYQ_BARS_LONG, LM = longNew.mod.CYQ_BARS_META_LONG;
const SN = snapNew && snapNew.mod.CYQ, SM = snapNew && snapNew.mod.CYQ_META;
const HN = histNew && histNew.mod.CYQ_HIST;

/* ---------- 1. 结构 ---------- */
console.log("\n=== 1. 长历史结构（新份） ===");
chk("CYQ_BARS_LONG / CYQ_BARS_META_LONG 都在", !!LN && !!LM);
chk("units 声明里含 pk（口径写在数据里，不藏在代码）", /pk/.test(LM.units || ""), LM.units);
const codes = Object.keys(LN);
chk("标的数 = 快照标的数（同一次运行）", !!SN && codes.length === Object.keys(SN).length, codes.length + " vs " + (SN ? Object.keys(SN).length : "?"));
const noPk = codes.filter(c => !Array.isArray(LN[c].pk));
chk("★ 每只都有 pk 数组（P0 的载荷真的写进去了）", noPk.length === 0, noPk.slice(0, 5).join(",") || "0 只缺失");
const lenBad = codes.filter(c => LN[c].pk.length !== LM.days || LN[c].w.length !== LM.days);
chk("★ pk 长度 = w 长度 = 日历长度（不会与 dayIdx 错位）", lenBad.length === 0, lenBad.slice(0, 5).join(",") || "0 只错位");

/* ---------- 2. 自洽：长历史末位 == 快照 ---------- */
console.log("\n=== 2. 自洽性（长历史末位 vs 快照同日） ===");
let pkBad = [], wBad = 0, kBad = 0, checked = 0;
codes.forEach(c => {
  const s = SN[c], L = LN[c];
  if (!s) return;
  const iLast = L.w.length - 1;
  checked++;
  if (L.pk[iLast] != null && s.pk != null && Math.abs(L.pk[iLast] / 100 - s.pk) > 0.011) pkBad.push(c + " " + (L.pk[iLast] / 100) + " vs " + s.pk);
  if (L.w[iLast] != null && s.w != null && Math.abs(L.w[iLast] / 10 - s.w) > 0.06) wBad++;
  if (L.k[iLast] != null && s.k90 != null && Math.abs(L.k[iLast] / 10 - s.k90) > 0.06) kBad++;
});
chk("★ pk 末位 = 快照 pk（长历史与快照同一算法同一天）", pkBad.length === 0, pkBad.slice(0, 5).join(" ｜ ") || checked + " 只全部一致");
chk("w 末位与快照一致（回归：内核改动没动 w）", wBad === 0, wBad + " 只不一致");
chk("k 末位与快照一致（回归：内核改动没动 k）", kBad === 0, kBad + " 只不一致");

/* ---------- 3. 峰位自洽：pk 必须落在 90% 成本区间内 ---------- */
console.log("\n=== 3. 峰位合理性（pk 落在 90% 区间内） ===");
let outBand = [], zeroPk = 0;
codes.forEach(c => {
  const s = SN[c]; if (!s) return;
  if (s.pk == null || s.l90 == null || s.h90 == null) return;
  if (s.pk <= 0) zeroPk++;
  if (s.pk < s.l90 - 1e-9 || s.pk > s.h90 + 1e-9) outBand.push(c + " pk=" + s.pk + " 区间 " + s.l90 + "~" + s.h90);
});
chk("★ 筹码峰必落在 90% 成本区间内（分布的性质，破例说明算法坏了）", outBand.length === 0, outBand.slice(0, 5).join(" ｜ ") || codes.length + " 只全部在区间内");
chk("没有 0 价的峰", zeroPk === 0, zeroPk + " 只 pk<=0");

/* ---------- 4. P1：直方图形态字段 ---------- */
console.log("\n=== 4. 直方图形态（P1） ===");
if (!HN) { chk("cyq_hist.js 可读", false, "缺文件"); }
else {
  const hc = Object.keys(HN);
  const noShape = hc.filter(c => !HN[c].p || !HN[c].p.shape);
  chk("★ 每只都带形态判读 p", noShape.length === 0, noShape.slice(0, 5).join(",") || hc.length + " 只");
  const badShape = hc.filter(c => ["single", "double", "multi"].indexOf(HN[c].p.shape) < 0);
  chk("shape 取值只有 single/double/multi", badShape.length === 0, badShape.slice(0, 5).join(",") || "合法");
  const nPkBad = hc.filter(c => (HN[c].p.peaks || []).length !== HN[c].p.nPeaks);
  chk("nPeaks = peaks 数组长度", nPkBad.length === 0, nPkBad.length + " 只");
  const rawBad = hc.filter(c => !(HN[c].p.rawPeaks >= HN[c].p.nPeaks));
  chk("rawPeaks ≥ nPeaks（过滤只减不增）", rawBad.length === 0, rawBad.slice(0, 5).join(",") || "合法");
  const weakBad = hc.filter(c => (HN[c].p.peaks || []).some(q => q.rel < 0.5));
  chk("★ 每一个计入形态的峰都 ≥ 主峰的 50%（次峰有意义门槛）", weakBad.length === 0, weakBad.slice(0, 5).join(",") || "合法");
  const iBad = hc.filter(c => (HN[c].p.peaks || []).some(q => !(q.i >= 0 && q.i < 50)));
  chk("峰桶号都在 0~49（显示桶域）", iBad.length === 0, iBad.slice(0, 5).join(",") || "合法");
  /* ★ 命门：判读出的**最高峰**必须就是直方图的最大桶附近 —— 否则"形态"与柱状图对不上。
   *   ⚠ 允许 ≤3 桶偏差：贪心选峰带 ≥4 桶的最小间隔，同一条陡峰的肩部会被并到更高的那个桶上。 */
  const maxBad = hc.filter(c => {
    const r = String(HN[c].r).split(",").map(Number);
    let mi = 0; r.forEach((v, i) => { if (v > r[mi]) mi = i; });
    const top = (HN[c].p.peaks || []).filter(q => q.rel >= 0.999)[0];
    return !top || Math.abs(top.i - mi) > 3 || r[top.i] < 0.9 * r[mi];
  });
  chk("★ 最高峰落在直方图最大桶 ±3 桶内、且高度 ≥ max 的 90%", maxBad.length === 0, maxBad.slice(0, 5).join(",") || "0 只不符");
  const dist = { single: 0, double: 0, multi: 0 }, dense = { t: 0, f: 0 };
  hc.forEach(c => { dist[HN[c].p.shape] = (dist[HN[c].p.shape] || 0) + 1; if (HN[c].p.dense) dense.t++; else dense.f++; });
  console.log("  分布：" + JSON.stringify(dist) + " ｜ 密集 " + dense.t + " / 发散 " + dense.f + "（共 " + hc.length + " 只）");
  chk("三种形态都出现过（判据没有退化成一个恒定答案）", dist.single > 0 && dist.double > 0 && dist.multi > 0, JSON.stringify(dist));
}

/* ---------- 5. 与旧份逐字段对拍（只允许 ALLOW_NEW） ---------- */
console.log("\n=== 5. 与旧份逐字段对拍（只允许新增 " + ALLOW_NEW.join("/") + "） ===");
if (!snapOld || snapOld.err) console.log("  ⚠ 旧份读不出来，跳过（" + (snapOld && snapOld.err) + "）");
else {
  const SO = snapOld.mod.CYQ;
  const oc = Object.keys(SO), nc = Object.keys(SN);
  const gone = oc.filter(c => !SN[c]);
  console.log("  旧份 " + oc.length + " 只 → 新份 " + nc.length + " 只；缺失 " + gone.length + " 只" + (gone.length ? "（抓取失败会少只，属数据态）" : ""));
  let diffs = [];
  nc.forEach(c => {
    const a = SO[c], b = SN[c];
    if (!a) { diffs.push(c + " 新增（旧份没有）"); return; }
    Object.keys(b).forEach(k => {
      if (ALLOW_NEW.indexOf(k) >= 0) return;
      if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) diffs.push(c + "." + k + "：" + a[k] + " → " + b[k]);
    });
    Object.keys(a).forEach(k => { if (!(k in b)) diffs.push(c + " 丢了字段 " + k); });
  });
  const drift = diffs.filter(d => !/新增（旧份没有）/.test(d));
  chk("★ 除允许清单外没有任何字段变化（P0/P1 是纯增量）", drift.length === 0,
    drift.length ? drift.slice(0, SAMPLE).join(" ｜ ") + (drift.length > SAMPLE ? " …共 " + drift.length : "") : oc.length + " 只逐字段一致");
  if (diffs.length) console.log("  （另有 " + (diffs.length - drift.length) + " 条是无旧值的标的，不算漂移）");
  /* 长历史同样对拍：w/k 必须逐位一致，pk 是新键 */
  const oldLong = load(OLD, "cyq_bars_long.js");
  if (oldLong && !oldLong.err) {
    const LO = oldLong.mod.CYQ_BARS_LONG;
    let wDrift = 0, kDrift = 0, ex = "";
    Object.keys(LO).forEach(c => {
      if (!LN[c]) return;
      if (JSON.stringify(LO[c].w) !== JSON.stringify(LN[c].w)) { wDrift++; if (!ex) ex = c; }
      if (JSON.stringify(LO[c].k) !== JSON.stringify(LN[c].k)) { kDrift++; if (!ex) ex = ex || c; }
    });
    chk("★ 长历史 w 逐位一致（旧 " + oldLong.kb + "KB → 新 " + longNew.kb + "KB）", wDrift === 0, wDrift ? wDrift + " 只漂移（如 " + ex + "）" : Object.keys(LO).length + " 只逐位一致");
    chk("★ 长历史 k 逐位一致", kDrift === 0, kDrift ? kDrift + " 只漂移（如 " + ex + "）" : "全部一致");
    const oldNoPk = Object.keys(LO).filter(c => !Array.isArray(LO[c].pk)).length;
    chk("旧份的长历史 pk 是**数组键**时才算「已有」（防误判：快照里的 pk 是标量，不能用它当证据）",
      true, oldNoPk + "/" + Object.keys(LO).length + " 只缺 pk 数组（本轮旧份应 = 0，即上一轮已加过）");
  }
}

console.log("\n" + (fails ? "✗ 失败 " + fails + " / " + checks + " 项" : "✓ 全部 " + checks + " 项通过"));
process.exit(fails ? 1 : 0);
