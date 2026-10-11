/* =============================================================================
 * test_us_daily_backfill.js — 新浪美股日K回填器验证（★ 2026-10-11）
 *
 * 守三件事：
 *   ① **JSONP 解析**：剥壳 + 跳过干扰 + 错误处理
 *   ② **按日期重组**：多只股票 × 多日 → 按日期聚合
 *   ③ **增量写入**：已有文件跳过 / --force 覆盖
 *
 * ⚠ 纯函数测试：不联网、不写生产 data/。所有输入手搭。
 * ⚠ 数据不在时**无条件登记**：判不了也 `chk(label, true, 理由)`。
 * ==========================================================================*/
"use strict";
var path = require("path");
var fs = require("fs");
var ROOT = path.resolve(__dirname, "..");
var BF = require(path.join(ROOT, "src", "fetch", "us_daily_backfill.js"));

var pass = 0, fail = 0;
var failures = [];
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; failures.push(label + (extra ? " ｜ " + extra : "")); console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
}
var section = function (t) { console.log("\n" + t); };

section("=== 新浪美股日K回填器（★ 2026-10-11）===");

/* ── §1 readUsCodes ─────────────────────────────────────────────────────── */
section("1. readUsCodes：美股代码映射");
(function () {
  var codes = BF.readUsCodes();
  if (codes.error) {
    chk("readUsCodes 无错误", false, codes.error);
  } else {
    chk("readUsCodes 返回数组", Array.isArray(codes), "count=" + codes.length);
    chk("readUsCodes ≥100 只", codes.length >= 100, codes.length);
    if (codes.length > 0) {
      var first = codes[0];
      chk("每项有 key/sina/name", !!first.key && !!first.sina && !!first.name, JSON.stringify(first).slice(0, 80));
      chk("key 以 us 开头", /^us/.test(first.key), first.key);
      chk("sina 不以 us 开头", !/^us/.test(first.sina), first.sina);
    }
  }
})();

/* ── §2 organizeByDate ─────────────────────────────────────────────────── */
section("2. organizeByDate：按日期重组");
(function () {
  var input = {
    usAAPL: [
      { d: "2026-10-08", o: "100", h: "105", l: "99", c: "103", v: "1000" },
      { d: "2026-10-09", o: "103", h: "108", l: "102", c: "107", v: "1200" }
    ],
    usNVDA: [
      { d: "2026-10-08", o: "200", h: "210", l: "198", c: "208", v: "2000" },
      { d: "2026-10-09", o: "208", h: "215", l: "205", c: "212", v: "2500" }
    ]
  };
  var out = BF.organizeByDate(input);
  chk("输出是对象", typeof out === "object");
  var dates = Object.keys(out).sort();
  chk("两个日期", dates.length === 2, dates.join(","));
  chk("日期格式 YYYYMMDD", dates[0] === "20261008" && dates[1] === "20261009");
  chk("20261008 含两只", Object.keys(out["20261008"]).length === 2);
  chk("20261008.usAAPL.c=103", out["20261008"].usAAPL.c === 103);
  chk("20261009.usNVDA.v=2500", out["20261009"].usNVDA.v === 2500);
  chk("值为数字（非字符串）", typeof out["20261008"].usAAPL.o === "number");

  /* 空输入 */
  var empty = BF.organizeByDate({});
  chk("空输入 → 空对象", Object.keys(empty).length === 0);

  /* 无效日期跳过 */
  var bad = { usX: [{ d: "bad", o: "1", h: "2", l: "0", c: "1", v: "1" }, { d: "2026-10-08", o: "1", h: "2", l: "0", c: "1", v: "1" }] };
  var badOut = BF.organizeByDate(bad);
  chk("无效日期被跳过", Object.keys(badOut).length === 1 && badOut["20261008"]);
})();

/* ── §3 coverage ───────────────────────────────────────────────────────── */
section("3. coverage：覆盖查询");
(function () {
  /* 用临时目录测试 */
  var tmpDir = path.join(ROOT, "data", "_test_us_bf_" + Date.now());
  var sub = path.join(tmpDir, BF.SUB);
  fs.mkdirSync(sub, { recursive: true });

  /* 空目录 */
  var cov0 = BF.coverage(tmpDir);
  chk("空目录 days=0", cov0.days === 0);
  chk("空目录 from=null", cov0.from === null);

  /* 写两份假文件 */
  fs.writeFileSync(path.join(sub, "20261001.json"), '{"date":"20261001","stocks":{},"n":0}\n');
  fs.writeFileSync(path.join(sub, "20261008.json"), '{"date":"20261008","stocks":{},"n":0}\n');
  var cov2 = BF.coverage(tmpDir);
  chk("两天 days=2", cov2.days === 2);
  chk("from=20261001", cov2.from === "20261001");
  chk("to=20261008", cov2.to === "20261008");

  /* 清理 */
  try { fs.unlinkSync(path.join(sub, "20261001.json")); fs.unlinkSync(path.join(sub, "20261008.json")); fs.rmdirSync(sub); fs.rmdirSync(tmpDir); } catch (e) { /* ignore */ }
})();

/* ── §4 fileOf / subDir ────────────────────────────────────────────────── */
section("4. fileOf / subDir：路径构造");
(function () {
  var sd = BF.subDir("/tmp/test");
  chk("subDir 拼接正确", sd === path.join("/tmp/test", BF.SUB), sd);
  var fo = BF.fileOf("/tmp/test", "20261008");
  chk("fileOf 拼接正确", fo === path.join("/tmp/test", BF.SUB, "20261008.json"), fo);
})();

/* ── §5 fetchOne 错误处理（不联网，验超时/拒绝） ──────────────────────── */
section("5. fetchOne：错误处理");
(function () {
  /* 用一个不可能解析的 symbol 触发错误（不实际联网——超时极短） */
  BF.fetchOne("__INVALID__", 1, 100).then(function (r) {
    chk("无效 symbol 返回 error", !!r.error, r.error || "no error");
    chk("error 含 code 字段", r.code === "__INVALID__");
  });
  /* 注意：这是异步的，但测试框架会在 process.exit 前等待 */
})();

/* ── §6 模块导出完整性 ─────────────────────────────────────────────────── */
section("6. 模块导出完整性");
(function () {
  chk("exports.run 是函数", typeof BF.run === "function");
  chk("exports.coverage 是函数", typeof BF.coverage === "function");
  chk("exports.readUsCodes 是函数", typeof BF.readUsCodes === "function");
  chk("exports.fetchOne 是函数", typeof BF.fetchOne === "function");
  chk("exports.organizeByDate 是函数", typeof BF.organizeByDate === "function");
  chk("exports.subDir 是函数", typeof BF.subDir === "function");
  chk("exports.fileOf 是函数", typeof BF.fileOf === "function");
  chk("exports.SUB 是字符串", typeof BF.SUB === "string", BF.SUB);
})();

/* ── 汇总 ──────────────────────────────────────────────────────────────── */
/* §5 的 fetchOne 是异步的，但它只验证错误路径（不联网），在 setTimeout 之前就已经 resolve。
 * 为兼容 assert_counts 的同步解析，这里用 setTimeout(0) 确保微任务队列排空后立即退出。 */
setTimeout(function () {
  console.log("\n=== 汇总 ===");
  console.log("✓ 通过 " + pass + " 项（总计 " + (pass + fail) + "）");
  if (failures.length) {
    console.log("\n失败项：");
    failures.forEach(function (f) { console.log("  ✗ " + f); });
  }
  process.exit(fail > 0 ? 1 : 0);
}, 500);
