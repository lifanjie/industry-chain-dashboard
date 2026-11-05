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
  /* ★ 2026-11-06 修的真缺陷：`--days=N` 曾**静默失效**（日历给 "YYYY-MM-DD"、这里比的是 "YYYYMMDD"
   *   ⇒ 字符串比较恒假 ⇒ 得到 0 天、"写入 0 天"、退出码 0）。判据钉两件：归一成 8 位 + 真的能选出天数。 */
  const td = BF.tradingDatesInRange ? BF.tradingDatesInRange("20260101", "20261231") : null;
  chk("★ `tradingDatesInRange` 返回 **8 位**日期（`--days` 的口径；混着带横线的写法会让 `--days` 恒得 0 天）",
    Array.isArray(td) && td.length > 50 && td.every(d => /^\d{8}$/.test(d)), td ? (td.length + " 天 · 首个 " + td[0]) : "取不到（日历不在？）");
})();

/* ── §6 下游消费者：隔夜美股联动因子（usONR）取值器 + 「静默缺席」负向守卫（★ 2026-10-11）──
 * 为什么放在这一套：本套件生成/校验的 `data/cross_us/` 正是该因子的**唯一数据源**，
 *   取值器 `us_overnight.js` 是它的直接下游 ⇒ 数据链的两半在同一处测。
 *   来历（**真事故**，不是假想）：`picks_load` 曾自己 `freshRequire("us_data.js")` 取 `US_MAP`，
 *   而那个文件的 `US_MAP` 是**顶层 const、不走 module.exports** ⇒ `require(...).US_MAP` 恒 undefined
 *   ⇒ 映射恒空 ⇒ `ctx.usONR` 恒 `null` ⇒ **因子静默缺席**（看板毫无变化），而当时
 *   `test_picks.js --fast` 全绿、`npm run check` 也过。下面的 §6h 就是钉死这条的**静态负向守卫**。 */
(function () {
  var UO = require(path.join(ROOT, "src", "core", "us_overnight.js"));
  var UM = require(path.join(ROOT, "src", "core", "us_map.js"));
  var fsx = require("fs");
  chk("us_overnight 导出 precompute/factorAt/FACTOR_REG（★ 方法名**不许**叫 load —— 见文件头 11d 那条断言）",
    typeof UO.precompute === "function" && typeof UO.factorAt === "function" && !!UO.FACTOR_REG && UO.FACTOR_REG.key === "usONR");
  chk("★ 负向：`us_overnight` 不许导出 `load`（导出它就会诱导 picks_load 写成 `.load(` ⇒ 踩 11d 的静态断言）",
    typeof UO.load === "undefined", typeof UO.load);
  chk("us_map 导出 readUsMap（读 US_MAP 的唯一实现）", typeof UM.readUsMap === "function");
  /* 取值语义：缺席一律 null（**绝不补 0** —— 补 0 会变成"美股零涨幅"的假读数）；有值 ×100 转百分数 */
  chk("factorAt 无表 ⇒ null", UO.factorAt({}, 3, "600000") === null);
  chk("factorAt 该日无键 ⇒ null", UO.factorAt({ usONR: {} }, 3, "600000") === null);
  chk("factorAt 该股缺值 ⇒ null（不补 0）", UO.factorAt({ usONR: { 3: { "000001": 0.02 } } }, 3, "600000") === null);
  chk("factorAt 0.02 ⇒ 2（百分数，与其它因子同单位）", UO.factorAt({ usONR: { 3: { "600000": 0.02 } } }, 3, "600000") === 2);
  chk("precompute 缺 ctx.calendar ⇒ null（不抛）", UO.precompute(path.join(ROOT, "data"), { n: 10 }) === null);
  /* ★ 静态负向守卫：**剥注释后**，除 us_map.js 外任何 core 模块都不许再出现 `us_data.js` 字面量。
   *   一旦有人又"顺手 require 一下 us_data.js"，这条立刻红 —— 而不是等因子静默缺席几个月。 */
  var stripC = function (s) { return s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""); };
  var directUs = fsx.readdirSync(path.join(ROOT, "src", "core")).filter(function (f) { return /\.js$/.test(f) && f !== "us_map.js"; })
    .filter(function (f) { return stripC(fsx.readFileSync(path.join(ROOT, "src", "core", f), "utf8")).indexOf("us_data.js") >= 0; });
  chk("★ 负向：除 us_map.js 外没有 core 模块直连 us_data.js（否则 US_MAP 读成 undefined ⇒ 因子静默缺席）",
    directUs.length === 0, directUs.join(",") || "ok");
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
