#!/usr/bin/env node
/* =============================================================================
 * test_youzi_update.js — 游资名单更新器（tools/youzi_seats_update.js）的离线守卫
 *
 * ① CSV 解析（引号/逗号/BOM）→ 只收 A/B 置信度 → cats/alias 结构；
 * ② 生成的模块能被 Node 加载（不是拼出一段坏 JS）；
 * ③ diff 的增/删/改分档正确（更新前后可核对）；
 * ④ 当前名单自检（191 个、章盟主这个别名真的在）。
 * ==========================================================================*/
"use strict";
const path = require("path"), fs = require("fs"), vm = require("vm"), { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const U = require(path.join(ROOT, "tools", "youzi_seats_update.js"));
let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}

console.log("=== 1. CSV → 名单 ===");
const CSV = "\uFEFF营业部全称,游资标签,标签类型,置信度\r\n" +
  "甲证券股份有限公司上海江苏路证券营业部,章盟主,游资别名/路线席位,A-高\r\n" +
  "甲证券股份有限公司上海江苏路证券营业部,量化基金,策略/量化集群,B-中\r\n" +
  "\"乙证券,股份有限公司深圳分公司\",炒股养家,游资别名/路线席位,B-中\r\n" +
  "丙证券股份有限公司某路证券营业部,某低置信,游资别名/路线席位,C-低\r\n";
{
  const rows = U.parseCsv(CSV);
  chk("① CSV：BOM/CRLF/引号内逗号都能解析（4 行数据 + 表头）",
    rows.length === 5 && rows[3][0] === "乙证券,股份有限公司深圳分公司", JSON.stringify(rows[3]));
  const { seats, ignored } = U.rowsToSeats(rows);
  const a = seats["甲证券股份有限公司上海江苏路证券营业部"], b = seats["乙证券,股份有限公司深圳分公司"];
  chk("② 只收 A/B 置信度；C-低 被忽略（ignored.low=1）", Object.keys(seats).length === 2 && ignored.low === 1,
    "n=" + Object.keys(seats).length + " low=" + ignored.low);
  chk("③ 同名多条合并 cats；游资类别名取置信度最高的一条（章盟主 A > 量化 B）",
    a && a.alias === "章盟主" && a.cats.join(",") === "quant,youzi" && b && b.alias === "炒股养家",
    JSON.stringify({ a: a, b: b }));
  let threw = false; try { U.rowsToSeats([["标签类型"], ["x", "y"]]); } catch (e) { threw = /营业部全称/.test(e.message); }
  chk("④ 负向：缺「营业部全称」列 ⇒ 明确报错（不静默生成空名单）", threw);
}

console.log("\n=== 2. 生成的模块 / diff / 当前名单 ===");
{
  const seats = { "甲证券股份有限公司上海江苏路证券营业部": { cats: ["quant", "youzi"], alias: "章盟主" } };
  const code = U.buildModuleText(seats, "2026-11-07", "fixture");
  const m = { exports: {} };
  vm.runInNewContext(code, { module: m, exports: m.exports }, { filename: "youzi-fixture.js" });
  chk("⑤ 生成的是可加载的 JS 模块；version/source/seats/alias 全在",
    m.exports.version === "2026-11-07" && m.exports.source === "fixture" &&
    m.exports.seats["甲证券股份有限公司上海江苏路证券营业部"].alias === "章盟主");
  const a = { A: { cats: ["youzi"], alias: null }, B: { cats: ["quant"], alias: null }, C: { cats: ["youzi"], alias: "x" } };
  const b = { A: { cats: ["youzi"], alias: "章盟主" }, C: { cats: ["youzi"], alias: "x" }, D: { cats: ["quant"], alias: null } };
  const d = U.diffSeats(a, b);
  chk("⑥ diff 三档：新增 D / 删除 B / 变更 A（C 不变）",
    d.added.join() === "D" && d.removed.join() === "B" && d.changed.join() === "A",
    JSON.stringify(d));
  const cur = U.loadCurrent();
  chk("⑦ 当前名单：191 个营业部、v2026-06-24、至少一个「章盟主」别名",
    Object.keys(cur.seats).length === 191 && cur.version === "2026-06-24" &&
    Object.keys(cur.seats).some(k => cur.seats[k].alias === "章盟主"),
    "n=" + Object.keys(cur.seats).length + " v=" + cur.version);
  const out = execFileSync(process.execPath, [path.join(ROOT, "tools", "youzi_seats_update.js"), "--check"], { encoding: "utf8" });
  chk("⑧ `--check` 真跑：退出 0 且打印 191 / 异常 0", /191 个营业部/.test(out) && /异常 0/.test(out), out.trim().split(/\r?\n/)[0]);
}

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 通过 " + pass + " 项（全部通过）"));
process.exit(fail ? 1 : 0);
