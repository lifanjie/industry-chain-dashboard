/* =============================================================================
 * test_sectors_archive.js — 板块资金流存档器验证（★ 2026-10-11）
 * ⚠ 纯函数测试：不联网、不写生产 data/。
 * ==========================================================================*/
"use strict";
var path = require("path");
var fs = require("fs");
var ROOT = path.resolve(__dirname, "..");
var SA = require(path.join(ROOT, "src", "fetch", "sectors_archive.js"));

var pass = 0, fail = 0;
var failures = [];
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; failures.push(label + (extra ? " ｜ " + extra : "")); console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
}
var section = function (t) { console.log("\n" + t); };

section("=== 板块资金流存档器（★ 2026-10-11）===");

/* ── §1 snapshotFromCurrent ─────────────────────────────────────────────── */
section("1. snapshotFromCurrent：从 sectors_data.js 拍快照");
(function () {
  var snap = SA.snapshotFromCurrent();
  if (snap.error) {
    chk("snapshot 无错误", false, snap.error);
  } else {
    chk("有 date", !!snap.date, snap.date);
    chk("date 格式 YYYYMMDD", /^\d{8}$/.test(snap.date));
    chk("有 industry", Array.isArray(snap.industry), "count=" + snap.industry.length);
    chk("industry ≥30", snap.industry.length >= 30);
    chk("有 concept", Array.isArray(snap.concept));
    chk("concept ≤100（截断）", snap.concept.length <= 100);
    chk("有 chainMatch", typeof snap.chainMatch === "object");
    chk("有 boardsSrc", !!snap.boardsSrc, snap.boardsSrc);
    if (snap.industry.length > 0) {
      var b = snap.industry[0];
      /* ⚠ FTShare 那个降级源按设计没有 chg（见 ftshare_boards.js 抬头）⇒ 那轮只要求 name/code/mainFlow */
      chk("industry 项有 name/code/mainFlow（chg 在非 FTShare 源还必须）", !!b.name && !!b.code && b.mainFlow !== undefined && (/ftshare/.test(String(snap.boardsSrc || "")) || b.chg !== undefined));
    }
  }
})();

/* ── §2 coverage ────────────────────────────────────────────────────────── */
section("2. coverage：覆盖查询");
(function () {
  var tmpDir = path.join(ROOT, "data", "_test_sec_" + Date.now());
  var sub = path.join(tmpDir, SA.SUB);
  fs.mkdirSync(sub, { recursive: true });
  var cov0 = SA.coverage(tmpDir);
  chk("空目录 days=0", cov0.days === 0);
  fs.writeFileSync(path.join(sub, "20261011.json"), '{"date":"20261011"}\n');
  var cov1 = SA.coverage(tmpDir);
  chk("一天 days=1", cov1.days === 1);
  chk("from=20261011", cov1.from === "20261011");
  try { fs.unlinkSync(path.join(sub, "20261011.json")); fs.rmdirSync(sub); fs.rmdirSync(tmpDir); } catch (e) {}
})();

/* ── §3 模块导出完整性 ─────────────────────────────────────────────────── */
section("3. 模块导出完整性");
(function () {
  chk("exports.run 是函数", typeof SA.run === "function");
  chk("exports.coverage 是函数", typeof SA.coverage === "function");
  chk("exports.snapshotFromCurrent 是函数", typeof SA.snapshotFromCurrent === "function");
  chk("exports.save 是函数", typeof SA.save === "function");
  chk("exports.has 是函数", typeof SA.has === "function");
  chk("exports.SUB 是字符串", typeof SA.SUB === "string", SA.SUB);
})();

/* ── §4 姊妹模块 `sectors_flow_backfill.js`（板块资金流**历史**回填，东财 push2his）──
 * 为什么在这套件里测它：两块同属"板块资金流存档"这条线、共用 SUB 命名风格，
 *   而**结构门禁要求每个 src 模块至少被一个测试提到**（新增模块不给测试是完全静默的）。
 *   这里只测它的**纯函数**（organizeByDate / 路径构造）—— 抓取要真联网，不在套件里跑。 */
section("4. 姊妹模块 sectors_flow_backfill.js（纯函数）");
(function () {
  var BF = require(path.join(ROOT, "src", "fetch", "sectors_flow_backfill.js"));
  chk("exports.run 是函数", typeof BF.run === "function");
  chk("exports.organizeByDate 是函数", typeof BF.organizeByDate === "function");
  chk("exports.SUB = sectors_flow", BF.SUB === "sectors_flow", BF.SUB);
  /* organizeByDate：{BK: {"YYYYMMDD": {mainFlow,…}}} × 板块元数据 → 按日重组 */
  var byDate = BF.organizeByDate(
    { BK0475: { "20261009": { mainFlow: 1e8, xlFlow: 3e7, lFlow: 2e7 } } },
    { BK0475: { code: "BK0475", name: "半导体设备" } }
  );
  chk("按日重组：日期键正确", !!byDate["20261009"] && !!byDate["20261009"].BK0475);
  chk("按日重组：带出板块名", byDate["20261009"].BK0475.name === "半导体设备");
  chk("按日重组：mainFlow 元 → 亿元（1e8 元 = 1 亿）", byDate["20261009"].BK0475.mainFlowYi === 1,
    "mainFlowYi=" + byDate["20261009"].BK0475.mainFlowYi);
  chk("按日重组：空输入 ⇒ 空对象", Object.keys(BF.organizeByDate({}, {})).length === 0);
})();

/* ── 汇总 ──────────────────────────────────────────────────────────────── */
console.log("\n=== 汇总 ===");
console.log("✓ 通过 " + pass + " 项（总计 " + (pass + fail) + "）");
if (failures.length) {
  console.log("\n失败项：");
  failures.forEach(function (f) { console.log("  ✗ " + f); });
}
process.exit(fail > 0 ? 1 : 0);
