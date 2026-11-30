#!/usr/bin/env node
/* =============================================================================
 * test_youzi_c.js — 游资名单 **C-低层**的离线守卫（2026-11-30 新增）
 *
 * 为什么单开：`test_youzi_update.js` 贴死文件长度棘轮（基线 67 行），C 层的规则又必须逐条钉住；
 *   本仓纪律是「拆分别加长」⇒ 把 C 层的生成/合并/取舍规则放这里。
 *
 * 覆盖：
 *   ① C 层只补「A/B 完全没有」的席位 —— 同名 C **不改** A/B 的 cats、不生成名号（实测不这样做会改坏 22 条）；
 *   ② 默认（不收 C）仍是 191 家；`--min-conf=C` 才是 317；
 *   ③ 生成文件：`youzi_seats_c.js` 可加载、126 条、全部 conf=C、全部 alias=null；
 *   ④ 合并：主模块 require C 层后 317 条，且**同名时 A/B 优先**（C 不覆盖）。
 *
 * 判据：node test/test_youzi_c.js
 * ==========================================================================*/
"use strict";
const path = require("path"), fs = require("fs"), vm = require("vm");
const ROOT = path.resolve(__dirname, "..");
const U = require(path.join(ROOT, "tools", "youzi_seats_update.js"));
const C = require(path.join(ROOT, "src", "shared", "youzi_seats_c.js"));
const MAIN = require(path.join(ROOT, "src", "shared", "youzi_seats.js"));

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}

console.log("=== 1. 规则：C 只补未覆盖的席位 ===");
{
  const rowsC = [["营业部全称", "游资标签", "标签类型", "置信度"],
    ["甲证券股份有限公司上海江苏路证券营业部", "章盟主", "游资别名/路线席位", "A-高"],
    ["甲证券股份有限公司上海江苏路证券营业部", "量化基金", "策略/量化集群", "C-低"],
    ["丙证券股份有限公司某路证券营业部", "某低置信", "游资别名/路线席位", "C-低"]];
  const withC = U.rowsToSeats(rowsC, { minConf: "C" });
  chk("① 同名 C 不稀释 A/B：甲的 cats 仍只有 youzi、alias 仍是章盟主；丙是 C/无名号",
    Object.keys(withC.seats).length === 2 &&
    withC.seats["甲证券股份有限公司上海江苏路证券营业部"].cats.join(",") === "youzi" &&
    withC.seats["甲证券股份有限公司上海江苏路证券营业部"].alias === "章盟主" &&
    withC.seats["丙证券股份有限公司某路证券营业部"].conf === "C" &&
    withC.seats["丙证券股份有限公司某路证券营业部"].alias === null &&
    withC.ignored.covered === 1, JSON.stringify(withC.ignored));
  chk("② 负向：默认（不收 C）只 1 家 —— ① 的 2 家是 --min-conf=C 才有的",
    Object.keys(U.rowsToSeats(rowsC).seats).length === 1);
  const bad = U.rowsToSeats(rowsC, { minConf: "C" }).seats["甲证券股份有限公司上海江苏路证券营业部"];
  chk("③ 负向（有牙）：把 C 的 cats 并进去会变成 [quant,youzi] —— 断言它**不是**",
    bad.cats.indexOf("quant") < 0 && bad.cats.join(",") === "youzi");
}

console.log("\n=== 2. 生成文件：C 模块 ===");
{
  const keys = Object.keys(C.seats || {});
  chk("① 可加载、126 条、全部 conf=C、全部 alias=null、无空 cats",
    keys.length === 126 && keys.every(k => C.seats[k].conf === "C" && C.seats[k].alias === null && (C.seats[k].cats || []).length),
    "n=" + keys.length + " v=" + C.version);
  chk("② 华宝证券上海东大名路在 C 层（实测 10 日 54 次 / 327.6 亿，之前整段丢弃）",
    !!C.seats["华宝证券股份有限公司上海东大名路证券营业部"]);
  chk("③ 主模块合并后 = 317 条，且 C 不覆盖同名 A/B（主模块里没有 conf=C 的 alias）",
    Object.keys(MAIN.seats).length === 317 &&
    Object.keys(MAIN.seats).filter(k => MAIN.seats[k].conf === "C").every(k => !MAIN.seats[k].alias));
  chk("④ `buildCText` 只写 C 条（不混入 A/B）", (() => {
    const txt = U.buildCText(MAIN.seats, "t", "fixture");
    const m = { exports: {} };
    vm.runInNewContext(txt, { module: m, exports: m.exports }, { filename: "youzi-c-fixture.js" });
    return Object.keys(m.exports.seats).length === 126 && Object.values(m.exports.seats).every(x => x.conf === "C");
  })());
  chk("⑤ 文件是第一手产物：头注释写明「C 永不取名号 / 不参与主表统计」（口径可读）", (() => {
    const s = fs.readFileSync(path.join(ROOT, "src", "shared", "youzi_seats_c.js"), "utf8");
    return /永不生成 alias/.test(s) && /不进主表统计/.test(s) && /327\.6 亿/.test(s);
  })());
}

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 通过 " + pass + " 项（全部通过）"));
process.exit(fail ? 1 : 0);
