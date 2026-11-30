#!/usr/bin/env node
/* =============================================================================
 * test_lhb_mainflow.js — 涨停池「主力净流入」注入的离线守卫（2026-11-30 新增）
 *
 * 为什么单开一个套件：`src/fetch/lhb_live.js` 贴死长度棘轮，往 `test_lhb.js` 里加断言会超容差；
 *   而这条缺陷（裸 `require("fresh_require")` + 未声明 path/DATA，被 try/catch 静默吞掉）**必须**有负向守卫，
 *   否则下次重构很容易再写回去。
 *
 * 覆盖：
 *   ① 纯函数 `injectMainFlow`：同日才注入、缺字段不补 0、不重复计数；
 *   ② 负向：`sameDay=false`（历史回放）**一行都不许动**；
 *   ③ 源码静态：三个 require 都在、旧 `require("fresh_require")` 形态不许再出现、注入被 `snapDay === day` 守卫；
 *   ④ 有牙：把旧写法拼回去，③ 的判据必须为假。
 *
 * 零网络、零数据依赖。判据：node test/test_lhb_mainflow.js
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const DIR = path.resolve(__dirname, "..");
const LIVE = require(path.join(DIR, "src", "fetch", "lhb_live.js"));
const P = LIVE._pure;
const read = p => fs.readFileSync(path.join(DIR, p), "utf8");

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}

console.log("=== 1. injectMainFlow：同日才注入 ===");
{
  const rows = [{ code: "600000" }, { code: "300001" }, { code: "000002" }];
  const stocks = { "600000": { mainFlow: 123 }, "300001": { mainFlow: null }, "000002": {} };
  const n = P.injectMainFlow(rows, stocks, true);
  chk("① 只注入 mainFlow != null 的行；null/缺字段的行保持原样（不补 0）",
    n === 1 && rows[0].mainFlow === 123 && rows[1].mainFlow === undefined && rows[2].mainFlow === undefined,
    "n=" + n + " " + JSON.stringify(rows.map(r => r.mainFlow == null ? null : r.mainFlow)));
  const rows2 = [{ code: "600000" }, { code: "300001" }];
  const n2 = P.injectMainFlow(rows2, stocks, false);
  chk("② 负向：sameDay=false（历史回放）⇒ 0 行注入、对象未被改写",
    n2 === 0 && rows2.every(r => r.mainFlow === undefined));
  chk("③ 负向：stocks 缺失 ⇒ 0（不抛）", P.injectMainFlow([{ code: "x" }], null, true) === 0);
  chk("④ 空 rows / undefined ⇒ 0（不抛）", P.injectMainFlow([], { a: { mainFlow: 1 } }, true) === 0 &&
    P.injectMainFlow(null, { a: { mainFlow: 1 } }, true) === 0);
  const rows3 = [{ code: "600000" }];
  chk("⑤ 同一行不会被算两次（计数 = 命中行数，不是 stocks 的键数）",
    P.injectMainFlow(rows3, { "600000": { mainFlow: 7 }, "999999": { mainFlow: 9 } }, true) === 1 && rows3[0].mainFlow === 7);
}

console.log("\n=== 2. 源码契约：require 补齐 + 同日守卫 ===");
{
  const raw = read("src/fetch/lhb_live.js");
  /* 注释里会提到旧写法（"它是这条缺陷的根"）⇒ 判据必须先剥注释，否则守卫会被自己的说明文字绊倒
   * （与 `scripts/lint.js` ⑤ 当年那两个坑同一条纪律）。 */
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
  chk("① `path` / `data_root.DATA` / `fresh_require` 三个 require 都在（缺任何一个都会 ReferenceError）",
    /const path = require\("path"\)/.test(src) && src.indexOf('require("../../data_root.js")') >= 0 &&
    src.indexOf('require("../shared/fresh_require.js")') >= 0);
  chk("② 旧形态 `require(\"fresh_require\")` 不再出现（它是这条缺陷的根：裸 require 永远找不到模块）",
    src.indexOf('require("fresh_require")') < 0);
  chk("③ 注入被「快照日 == 数据日」守卫：`snapDay === day` 才注入（历史回放不拿今天的资金流）",
    /snapDay === day[\s\S]{0,80}injectMainFlow\(ztRows/.test(src));
  chk("④ `injectMainFlow` 在 `_pure` 里导出（能被夹具直接测）", typeof P.injectMainFlow === "function");
  chk("⑥ `fresh_require.js` 导出的是**对象**（`{freshRequire,…}`）⇒ 必须调 `FR.freshRequire(...)`；写成 `FR(...)` 会 TypeError 被 catch 吞掉（本轮实测踩过）",
    /FR\.freshRequire\(/.test(src) && /const ML = FR\(/.test(src) === false);
  const OLD = 'const ML = require("fresh_require")(path.join(DATA, "market_latest.json"));';
  chk("⑤ 负向：把旧写法拼回源码，② 的判据立刻为假（守卫有牙）",
    (src + OLD).indexOf('require("fresh_require")') >= 0 && src.indexOf('require("fresh_require")') < 0);
}

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 通过 " + pass + " 项（全部通过）"));
process.exit(fail ? 1 : 0);
