/* =============================================================================
 * cyq_shape_eval.js —— P3：筹码形态候选的**预注册复核**（只读，零副作用）
 *
 * 它做的事只有三件（判据与候选集**不在这里**，在 `src/core/picks_chip_shape.js`）：
 *   ① 读登记：候选、主口径期限、冻结日、阈值（`MIN_WINDOWS` / `MIN_TINDEP`）；
 *   ② 调**唯一实现**：`tools/cyq_peak_migrate.js --json --from=<冻结日>` —— 统计口径只有那一份，
 *      本脚本**不重算任何均值/t 值**（重算就是第二份口径，迟早与它漂开）；
 *   ③ 按登记判据判定并打印：训练段过没过、留出段过没过、**还差多少样本**。
 *
 * ⚠ 与 `gate_walkforward.js` 同一纪律：**只复核、不改动作**。解冻（把某个形态量接进排序/门槛/信号）
 *   仍要一次人工提交，且必须在 `picks_chip_shape.js` 里留下"哪一天、凭什么"。
 *
 * 用法：
 *   node --max-old-space-size=8192 tools/cyq_shape_eval.js [--json]
 *   node --max-old-space-size=8192 tools/cyq_shape_eval.js --panel-full   # 顺便打印全样本分档表
 * 退出码：0 = 复核跑通（**不代表候选通过**——过没过看打印的判定）；
 *         1 = 登记/统计/数据出问题（例如 p 里没有该 flag，说明候选集与工具已漂开）。
 * ==========================================================================*/
"use strict";
const path = require("path");
const { execFileSync } = require("child_process");
const ROOT = path.dirname(__dirname);
const KNOWN = ["--json", "--panel-full", "--days", "--help", "-h"];
const _g = require(path.join(ROOT, "src", "shared", "cli_flags.js"))
  .apply(process.argv.slice(2), KNOWN, "用法：node tools/cyq_shape_eval.js [--json] [--panel-full] [--days=N]");
if (_g.exit !== null) process.exit(_g.exit);
const args = process.argv.slice(2);
const JSON_OUT = args.indexOf("--json") >= 0;
const PANEL_FULL = args.indexOf("--panel-full") >= 0;
/* `--days=N` 只是**性能**开关（限制回看的交易日数）：`run()` 每次 3–10s，套件里用 250 天够判；
 * ⚠ **判据与阈值都不受它影响**（那些在 picks_chip_shape.js 里冻结）。 */
const DAYS = (() => { const i = args.indexOf("--days"); return i >= 0 ? Number(args[i + 1]) : 0; })();

const REG = require(path.join(ROOT, "src", "core", "picks_chip_shape.js"));
const CFG = require(path.join(ROOT, "src", "core", "picks_cfg.js")).CFG;
const H = REG.HORIZON;
const CRIT = REG.criteriaOf(CFG);
const MIN_W = REG.MIN_WINDOWS, MIN_T = REG.MIN_TINDEP;

/* ---------- ① 调唯一实现 ---------- */
const toolsJs = path.join(ROOT, "tools", "cyq_peak_migrate.js");
const childArgs = ["--max-old-space-size=8192", toolsJs, "--json", "--h", String(H), "--from", REG.FROZEN_AT];
if (DAYS > 0) childArgs.push("--days", String(DAYS));
let raw;
try {
  raw = execFileSync(process.execPath, childArgs,
    { cwd: ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
} catch (e) {
  console.error("[cyq-shape] 复核失败：cyq_peak_migrate.js 退出非 0 —— " + (e.message || e));
  if (e.stdout) console.error(String(e.stdout).slice(-2000));
  process.exit(1);
}
let M;
try { M = JSON.parse(raw); } catch (e) { console.error("[cyq-shape] 解析 --json 输出失败：" + e.message); process.exit(1); }
if (!M.frozen || M.frozen.from !== REG.FROZEN_AT) {
  console.error("[cyq-shape] 切片没生效：frozen=" + JSON.stringify(M.frozen) + " 期望 from=" + REG.FROZEN_AT);
  process.exit(1);
}

/* ---------- ② 按登记判据判定 ---------- */
function verdictOf(cand) {
  const rec = (M.newBuckets || []).filter(x => x.key === cand.flag)[0];
  if (!rec) return { err: "统计里没有 flag「" + cand.flag + "」—— 候选集与 tools/cyq_peak_migrate.js 的 BUCKETS 已漂开" };
  const all = rec.h[H].newAll, tr = rec.h[H].newTrain, ho = rec.h[H].newHold;
  const enough = M.frozen.newHoldDays >= MIN_W * H;
  const trainOk = tr.indepTDm != null && Math.abs(tr.indepTDm) >= MIN_T && tr.meanDm != null && Math.sign(tr.meanDm) === cand.dir;
  const holdOk = enough && ho.meanDm != null && ho.meanDm > 0 && (ho.indepTDm != null && Math.abs(ho.indepTDm) >= MIN_T) && Math.sign(ho.meanDm) === cand.dir;
  return { rec: rec, all: all, train: tr, hold: ho, enough: enough, trainOk: trainOk, holdOk: holdOk,
    verdict: !enough ? "待样本（新样本不够判）" : (trainOk && holdOk ? "通过（可以进人工解冻流程）" : (trainOk ? "训练段过、留出段未过" : "训练段未过")) };
}

const results = REG.CHIP_SHAPE_CANDIDATES.map(c => ({ cand: c, v: verdictOf(c) }));
const bad = results.filter(r => r.v.err);

/* ---------- ③ 打印 ---------- */
if (JSON_OUT) {
  console.log(JSON.stringify({
    frozenAt: REG.FROZEN_AT, horizon: H, criteria: CRIT,
    newSample: M.frozen,
    results: results.map(r => ({ key: r.cand.key, label: r.cand.label, flag: r.cand.flag, dir: r.cand.dir,
      frozenStatus: r.cand.status, verdict: r.v.err ? "ERROR" : r.v.verdict,
      newAll: r.v.all, newTrain: r.v.train, newHold: r.v.hold, enough: r.v.enough,
      trainOk: r.v.trainOk, holdOk: r.v.holdOk })),
    errors: bad.map(r => r.cand.key + ": " + r.v.err)
  }, null, 1));
  process.exit(bad.length ? 1 : 0);
}

const pctS = x => x == null ? "—" : (x >= 0 ? "+" : "") + x.toFixed(2) + "%";
const tS = x => x == null ? "—" : x.toFixed(2);
const L = [];
L.push("=== P3 筹码形态候选 · 预注册复核（只读；判据与候选集在 src/core/picks_chip_shape.js）===");
L.push("冻结日 " + REG.FROZEN_AT + " · 主口径 H=" + H + " 日 · 唯一统计实现 tools/cyq_peak_migrate.js");
L.push("判据 ① " + CRIT.train);
L.push("判据 ② " + CRIT.holdout);
L.push("判据 ③ " + CRIT.cost);
L.push("");
L.push("纯新样本：" + M.frozen.newDays + " 个交易日（新样本内的训练 " + M.frozen.newTrainDays +
  " / 留出 " + M.frozen.newHoldDays + "）· 判据要求留出 ≥ " + (MIN_W * H) + " 个交易日");
if (M.frozen.newDays < MIN_W * H) {
  L.push("⇒ **待样本**：还差约 " + M.frozen.windowShortfall + " 个交易日。这一段**判不了** ——");
  L.push("  不许拿全样本/同段留出的读数当它的结论（那是同一段数据上再看一眼）。");
}
L.push("");
for (const r of results) {
  const c = r.cand, v = r.v;
  L.push("· " + c.key + " —— " + c.label);
  L.push("   登记状态：" + c.status);
  if (v.err) { L.push("   ✗ " + v.err); continue; }
  L.push("   纯新样本读数：全 " + pctS(v.all.meanDm) + "（日 t " + tS(v.all.dailyTDm) + "，非重叠 t " + tS(v.all.indepTDm) +
    "，n " + v.all.n + "）｜前 70% " + pctS(v.train.meanDm) + "（非重叠 t " + tS(v.train.indepTDm) + "）" +
    "｜后 30% " + pctS(v.hold.meanDm) + "（非重叠 t " + tS(v.hold.indepTDm) + "）");
  L.push("   判定：" + v.verdict + "（① 训练段 " + (v.trainOk ? "过" : "没过") + " · ② 留出段 " + (v.holdOk ? "过" : "没过") +
    (v.enough ? "" : " · 样本不足") + "）");
  L.push("   冻结时的读数（当时全样本内的训练/留出）：训练 " + pctS(c.frozenReads.train.meanDm) +
    "（非重叠 t " + tS(c.frozenReads.train.indepTDm) + "）· 留出 " + pctS(c.frozenReads.hold.meanDm) +
    "（非重叠 t " + tS(c.frozenReads.hold.indepTDm) + "）");
}
if (bad.length) L.push("\n✗ 有 " + bad.length + " 条登记与统计漂开了（见上）");
else L.push("\n✓ 复核跑通（注意：**跑通 ≠ 通过**；过没过看每条上面的判定）");
L.push("⚠ 本工具只复核、不改动作；解冻要走一次人工提交并在 picks_chip_shape.js 留下依据。");
if (PANEL_FULL) {
  L.push("");
  L.push("（附）全样本分档表（--panel-full；这只是背景，不是判据）");
  (M.buckets || []).forEach(rec => {
    const a = rec.h[H].all, hh = rec.h[H].hold;
    L.push("   " + rec.label.padEnd(28) + "n " + String(a.n).padStart(7) + " 去均值 " + pctS(a.meanDm) +
      " 非重叠 t " + tS(a.indepTDm) + " ｜留出 " + pctS(hh.meanDm) + " (t " + tS(hh.indepTDm) + ")");
  });
}
console.log(L.join("\n"));
process.exit(bad.length ? 1 : 0);
