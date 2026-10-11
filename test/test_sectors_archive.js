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
      chk("industry 项有 name/code/chg/mainFlow", !!b.name && !!b.code && b.chg !== undefined && b.mainFlow !== undefined);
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

/* ── 汇总 ──────────────────────────────────────────────────────────────── */
console.log("\n=== 汇总 ===");
console.log("✓ 通过 " + pass + " 项（总计 " + (pass + fail) + "）");
if (failures.length) {
  console.log("\n失败项：");
  failures.forEach(function (f) { console.log("  ✗ " + f); });
}
process.exit(fail > 0 ? 1 : 0);
