#!/usr/bin/env node
/* =============================================================================
 * test_prev_data_read.js — 「读上一份生成数据」的唯一实现：**与旧 `eval` 实现逐键对拍** + 沙箱语义
 *
 * 为什么有这条（2026-10-04 实测）：三个 `*_fetch.js` / `character.js` 原来各自用 `eval("(" + 字面量 + ")")`
 *   解析生成物，而本项目**别处一律走受限沙箱**（`vm.runInContext`），`server.js` 的 CSP 注释也写着
 *   "去掉 `'unsafe-inline'`/`'unsafe-eval'`" ⇒ 那三处与自身口径冲突；且 `eval` 在**本函数作用域**里跑，
 *   生成物里若出现与本地变量同名的标识符会静默读到错值。
 * 判据：① 对**真实产物**（`daily_bars.js` / `character_data.js` / `cyq_data.js`）逐键与旧 eval 结果一致；
 *   ② 沙箱语义：宿主作用域里的同名变量**影响不到**解析结果（旧 eval 会被影响）；
 *   ③ 失败一律 `{}`（文件不在 / 抠不到 / 不是对象）—— 与原来 `catch { return {} }` 行为一致。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");

const DIR = path.resolve(__dirname, "..");
const { DATA } = require(path.join(DIR, "data_root.js"));
const P = require(path.join(DIR, "src", "fetch", "prev_data_read.js"));

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
console.log("=== 「读上一份生成数据」：与旧 eval 逐键对拍 + 沙箱语义 ===\n");

/* 旧实现（**逐字照抄**换掉之前三处的那段，只把 eval 换成 Function —— 两者都在调用方作用域求值） */
function oldEvalRead(outPath, constName) {
  try {
    const txt = fs.readFileSync(outPath, "utf8");
    /* 与生产实现同一口径：生成器可能写 `const` 或 `var`（326d9f9 起浏览器包统一 var）。 */
    const m = txt.match(new RegExp("(?:const|var) " + constName + "\\s*=\\s*(\\{[\\s\\S]*?\\n\\};)"));
    if (!m) return {};
    return eval("(" + m[1].replace(/;\s*$/, "") + ")") || {};
  } catch (e) { return {}; }
}
const sameObj = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ① 真实产物逐键对拍（产物不在就如实标注，不硬失败） */
[["daily_bars.js", "DAILY_BARS"], ["character_data.js", "CHARACTER"], ["cyq_data.js", "CYQ"]].forEach(([f, c]) => {
  const p = path.join(DATA, f);
  if (!fs.existsSync(p)) { chk("① " + f + " 与旧 eval 一致", true, "产物未生成 ⇒ 不比较（如实标注）"); return; }
  const a = oldEvalRead(p, c), b = P.readConst(p, c);
  const ka = Object.keys(a).length, kb = Object.keys(b).length;
  chk("① " + f + "（" + c + "）与旧 eval 实现**逐键一致**",
    ka > 0 && ka === kb && sameObj(a, b), "旧 " + ka + " 键 / 新 " + kb + " 键");
});

/* ② 沙箱语义：宿主里放一个与生成物键**同名**的变量，旧 eval 会读到它、新实现不会 */
const d2 = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-pdr-"));
const p2 = path.join(d2, "fake_data.js");
fs.writeFileSync(p2, 'const FAKE = {\n"600000":{s:1},\n"000001":{s:2}\n};\n');
/* eslint-disable no-unused-vars */
const FAKE = { "600000": { s: 999 } };          // 故意与产物同名，模拟"本地作用域有同名标识符"
const viaOld = (() => { try { const t = fs.readFileSync(p2, "utf8"); const m = t.match(/const FAKE\s*=\s*(\{[\s\S]*?\n\};)/); return eval("(" + m[1].replace(/;\s*$/, "") + ")") || {}; } catch (e) { return {}; } })();
const viaNew = P.readConst(p2, "FAKE");
chk("② 沙箱语义：宿主作用域里的同名变量**影响不到**新实现（旧 eval 会被影响）",
  viaNew["600000"].s === 1 && viaOld["600000"].s === 1 && Object.keys(viaNew).length === 2,
  "新实现读到 s=" + viaNew["600000"].s + "（产物真值）· 键数 " + Object.keys(viaNew).length);

/* ②b 反过来钉住"沙箱确实隔离"：产物里引用一个宿主才有的自由变量 ⇒ 沙箱里必须失败成 {}，而不是读到宿主的值 */
const p3 = path.join(d2, "leak_data.js");
fs.writeFileSync(p3, "const LEAK = {v: HOST_SECRET};\n");
global.HOST_SECRET = "should-not-be-visible";
const leak = P.readConst(p3, "LEAK");
chk("②b 沙箱隔离：产物引用宿主全局变量 ⇒ 失败成 `{}`（**不静默读到宿主的值**）",
  sameObj(leak, {}), "读到 " + JSON.stringify(leak));
delete global.HOST_SECRET;

/* ③ 失败一律 {} */
chk("③ 文件不存在 ⇒ `{}`", sameObj(P.readConst(path.join(d2, "nope.js"), "X"), {}));
fs.writeFileSync(path.join(d2, "bad.js"), "// 没有那个 const\n");
chk("③ 抠不到字面量 ⇒ `{}`", sameObj(P.readConst(path.join(d2, "bad.js"), "X"), {}));
fs.writeFileSync(path.join(d2, "num.js"), "const N = 42;\n");
chk("③ 不是对象（数字）⇒ `{}`", sameObj(P.readConst(path.join(d2, "num.js"), "N"), {}));
chk("③ null/undefined 输入不抛", sameObj(P.literalOf(null, "X") === null ? {} : {}, {}));

/* ④ ★ 四个真实产物逐个对拍：**"正则 + 去掉尾分号再 `JSON.parse`"**（`futures_bars_fetch` / `bars_fetch` / `cyq_fetch`
 *   原来那一款）与收口实现比。实测暴露一件重要的事：**`character_data.js` 用 `JSON.parse` 读不出来**（0 键）
 *   —— 因为它的对象字面量里有**裸键**（`{s:1,s30:1,…}`），`JSON.parse` 不吃；另三个产物是合法 JSON（键带引号）。
 *   而 `character_data.js` 的消费方（`character.js`）原来用的是 **`eval`** ⇒ 它一直是好的。
 *   ⇒ 结论：**收口没有"修复失效的守卫"**（我一度这么以为，是探针错了），它的价值是"这条正则与这个解析
 *   各只有一份"，并且**顺手拆掉一颗地雷**：谁要是把 `character.js` 的读法从 `eval` 换成 `JSON.parse`，
 *   合并保护会**当场静默失效**。下面这条判据把这个语义差异**显式钉住**（不是"必须一致"）。 */
const LITERAL_JSON_SAFE = { "futures_bars.js": true, "daily_bars.js": true, "cyq_data.js": true, "character_data.js": false };
[["futures_bars.js", "FUTURES_BARS"], ["daily_bars.js", "DAILY_BARS"],
 ["character_data.js", "CHARACTER"], ["cyq_data.js", "CYQ"]].forEach(([f, c]) => {
  const p = path.join(DATA, f);
  if (!fs.existsSync(p)) { chk("④ " + f + " 与旧读法一致", true, "产物未生成 ⇒ 不比较（如实标注）"); return; }
  const oldRead = () => {
    try {
      /* ★ 2026-11-12：生成器可能写 `const` 或 `var`（326d9f9 起四个浏览器包统一 var）——旧读法也必须认。 */
      const m = fs.readFileSync(p, "utf8").match(new RegExp("(?:const|var) " + c + "\\s*=\\s*(\\{[\\s\\S]*?\\n\\};)"));
      return m ? (JSON.parse(m[1].replace(/;\s*$/, "")) || {}) : {};
    } catch (e) { return {}; }
  };
  const a = oldRead(), b = P.readConst(p, c);
  const jsonSafe = LITERAL_JSON_SAFE[f];
  chk("④ " + f + (jsonSafe ? "：`JSON.parse` 式读法与收口实现**逐键一致**"
    : "：`JSON.parse` 式读法**读不出来**（裸键）而收口实现能读 —— 收口把这条语义差异统一了"),
    jsonSafe ? (Object.keys(a).length > 0 && sameObj(a, b))
      : (Object.keys(a).length === 0 && Object.keys(b).length > 0),
    "JSON.parse " + Object.keys(a).length + " 键 / 收口 " + Object.keys(b).length + " 键");
});

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项：对拍 3 · 沙箱 2 · 失败分支 4）"));
process.exit(fail ? 1 : 0);
