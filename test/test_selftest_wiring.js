#!/usr/bin/env node
/* =============================================================================
 * test_selftest_wiring.js — **模块自证必须真的有人跑**（静态接线判据，零联网、< 1s）
 *
 * 为什么单开一套：`selftest()` 是本仓给"错过一次的逻辑"留固定向量的常用手法（`picks_toprows` /
 *   `formulas_ext` / `cost_formulas` / `combo_formulas` / `tools/pool_scan` 都有）。
 *   但 `chk("模块自证", ...)` 那句**只写在某个套件里**（现在在 `test_picks_split.js` 第 100 行）
 *   ⇒ 一旦有人新增一个带 `selftest()` 的模块却**没接进任何套件**，它的自证就是**死代码**：
 *   测试全绿、门禁全绿，而那个模块的固定向量**从来没跑过**。
 *   本套件把这条纪律变成机器判据：**每个导出了 `selftest` 的 src 模块，都必须能在某个 `test_*.js` 里
 *   找到真的调用点**；反过来，**接线表里写了导出名却在模块里不存在**也要红（防笔误）。
 *
 * ⚠ 反空转：靶子（找得到的 selftest 模块数 / 被调用的数）少于阈值即判失败 ——
 *   免得"正则写坏了、一个都没找到"被当成"没有违例"。
 * ⚠ 判据是**静态**的（源码里找得到调用点），不是"真跑一遍" —— 运行期空转由 ⑥⑦ 两道棘轮管
 *   （`constraints` 断言站点 + `assert_counts` 运行期项数），本套件只管**接线**。
 *
 * 判据：`node test/test_selftest_wiring.js`（< 1s）
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

const DIR = path.resolve(__dirname, "..");
const { DATA } = require(path.join(DIR, "data_root.js"));

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}

console.log("=== 模块自证接线判据（源码静态，不跑数据）===\n");

const walk = (d, out) => {
  for (const f of fs.readdirSync(path.join(DIR, d), { withFileTypes: true })) {
    const rel = d + "/" + f.name;
    if (f.isDirectory()) walk(rel, out);
    else if (f.name.endsWith(".js")) out.push(rel);
  }
  return out;
};
const srcFiles = walk("src", []).concat(fs.existsSync(path.join(DIR, "tools")) ? walk("tools", []) : []);
const testFiles = fs.readdirSync(path.join(DIR, "test")).filter(f => /^test_.*\.js$/.test(f));
const testText = testFiles.map(f => fs.readFileSync(path.join(DIR, "test", f), "utf8")).join("\n");

/* ① 找"真的导出了 selftest"的模块：看 `module.exports` 那几行里有没有 `selftest`。
 *    只字面匹配 `selftest` 会把 CLI 标志（`KNOWN = ["--selftest"]`）误算进来 —— 实测踩过
 *    （`src/server/push_core.js` 是 `node push_core.js --selftest`，不是导出）⇒ 必须看导出面。 */
const exporters = [];
srcFiles.forEach(rel => {
  const txt = fs.readFileSync(path.join(DIR, rel), "utf8");
  const exportBlocks = txt.match(/module\.exports\s*=\s*\{[\s\S]{0,400}?\}/g) || [];
  const exportsSelftest = exportBlocks.some(b => /\bselftest\b/.test(b));
  if (exportsSelftest) exporters.push(rel);
});

chk("★ 反空转：找到了 `selftest` 导出（>= 3 个才说明探测器没坏）",
  exporters.length >= 3, exporters.length + " 个：" + exporters.map(f => path.basename(f)).join(", "));

/* ② 每个导出者都必须能在 test/ 里找到调用点。
 *    调用形态有两种常见写法：
 *      a) 变量调用 `M.selftest()` / `T.selftest()`；
 *      b) 泛化接线（`test_picks_split.js` 第 100 行）—— 遍历接线表，对**每个** `M` 调 `M.selftest()`。
 *    所以判据是"**调用形态存在**" + "该模块被那个套件提到"。 */
const genericCall = /typeof\s+M\.selftest\s*===?\s*"function"[\s\S]{0,80}?M\.selftest\(\)/.test(testText)
  || /typeof\s+\w+\.selftest\s*===?\s*"function"[\s\S]{0,80}?\.selftest\(\)/.test(testText);
const unwired = [];
exporters.forEach(rel => {
  const base = path.basename(rel);
  const named = testText.indexOf(base) >= 0;
  /* 具名调用（`X.selftest()` 且同一文件里出现该模块名） */
  const namedCall = new RegExp("\\b([A-Za-z_$][\\w$]*)\\.selftest\\(\\)").test(testText) && named;
  /* 泛化接线：调用形态存在 + 该模块进了某张接线表（名字被提到） */
  if (!(namedCall || (genericCall && named))) unwired.push(rel);
});
chk("★ 每个导出 `selftest` 的模块，都必须能在 `test/` 里找到真的调用点（否则自证是死代码）",
  unwired.length === 0,
  unwired.length ? "没人跑：" + unwired.join(", ") : exporters.length + " 个全部已接线"
    + (genericCall ? "（含泛化接线：`typeof M.selftest === \"function\"` ⇒ `M.selftest()`）" : "（全部为具名调用）"));

/* ③ 反向：接线表里点名了某个模块的 `selftest`，但那个模块**并没有**导出它（笔误/改名后没同步）。
 *    ⚠ 判据必须**只在真表里**找 —— 第一版按 `"x.js": [..., "selftest"]` 全仓匹配，结果把**本文件头注释里
 *    的示例**（`"x.js": [..., "selftest"]`）也当成了登记项，报出一条假违例。现在只在
 *    `const <名> = {` 开头的**对象字面量块**里找条目（`SPLIT` 那种接线表就是这个形状）。 */
const tableEntries = [];
for (const f of testFiles) {
  const txt = fs.readFileSync(path.join(DIR, "test", f), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n");
  const blockRe = /(?:const|let|var)\s+[A-Z][\w$]*\s*=\s*\{([\s\S]*?)\n\};/g;
  let b;
  while ((b = blockRe.exec(txt))) {
    const rowRe = /"([\w.]+\.js)"\s*:\s*\[([^\]]*)\]/g;
    let r;
    while ((r = rowRe.exec(b[1]))) if (/"selftest"/.test(r[2])) tableEntries.push(r[1]);
  }
}
const bogus = tableEntries.filter(f => {
  const cands = [path.join(DIR, "src/core", f), path.join(DIR, "src/server", f),
    path.join(DIR, "src/fetch", f), path.join(DIR, "src/shared", f), path.join(DIR, "tools", f)];
  const hit = cands.find(p => fs.existsSync(p));
  if (!hit) return true;                                   // 文件都不在（接线表写了不存在的文件）
  const txt = fs.readFileSync(hit, "utf8");
  return !(txt.match(/module\.exports\s*=\s*\{[\s\S]{0,400}?\}/g) || []).some(b => /\bselftest\b/.test(b));
});
chk("③ 接线表里写 `selftest` 的模块**必须真的导出它**（防笔误/改名后没同步）",
  bogus.length === 0 && tableEntries.length >= 3,
  "接线表登记 " + tableEntries.length + " 个" + (bogus.length ? " · 不成立：" + bogus.join(", ") : " · 全部成立"));

/* ④ ★ 守卫不许空转（负向用例，**不改仓库**）：把本文件的源码做两份**内存内**改造，喂给同一套判据函数，
 *    必须一份红一份绿。为什么必须做：探针/判据写坏（正则太窄、路径拼错）时会**恒为绿**，
 *    那就等于没有守卫 —— 本项目对每条守卫都要求反空转证据（见 `docs/LoopEngineering方案.md` §2）。 */
(function () {
  const selfSrc = fs.readFileSync(__filename, "utf8");
  /* 把 ⑤ 那段判据抽成函数：输入"测试文本"，输出"没人跑的模块" */
  const probe = (text) => exporters.filter(rel => {
    const base = path.basename(rel);
    const named = text.indexOf(base) >= 0;
    const generic = /typeof\s+M\.selftest\s*===?\s*"function"[\s\S]{0,80}?M\.selftest\(\)/.test(text);
    const namedCall = new RegExp("\\b([A-Za-z_$][\\w$]*)\\.selftest\\(\\)").test(text) && named;
    return !(namedCall || (generic && named));
  });
  const target = path.basename(exporters[0]);
  const stripped = testText.split(target).join("[已抹掉]");
  const bad = probe(stripped);
  const good = probe(testText);
  chk("④ ★ 守卫不许空转（负向）：把 `" + target + "` 从测试文本里抹掉 ⇒ 必须报出它「没人跑」；原文 ⇒ 一个都不报",
    bad.length >= 1 && bad.indexOf(exporters[0]) >= 0 && good.length === 0,
    "抹掉后报出 " + bad.length + " 个" + (bad.length ? "（含目标 ✓）" : "") + " · 原文报出 " + good.length + " 个");
  /* 反向再钉一次：**exporter 探测本身**也不能空转 —— 手工构造一段带 `module.exports = { selftest }` 的源码，
   * 它必须被认成导出者；而只写 `--selftest` CLI 标志（`push_core.js` 那种）**不许**被认成导出者。 */
  const looksExported = (t) => (t.match(/module\.exports\s*=\s*\{[\s\S]{0,400}?\}/g) || []).some(b => /\bselftest\b/.test(b));
  chk("④b 导出者探测器不自欺：`module.exports = { selftest }` 算、只写 CLI 标志 `--selftest` 不算",
    looksExported('module.exports = { selftest, a };') === true &&
    looksExported('const KNOWN = ["--selftest"]; if (process.argv.indexOf("--selftest") >= 0) {}') === false,
    "（实测踩过：`src/server/push_core.js` 是 CLI 标志，第一版审计把它误报成'自证没人跑'）");
  void selfSrc;
})();

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项："
  + exporters.length + " 个自证模块 / " + tableEntries.length + " 条接线登记 / " + testFiles.length + " 个测试文件）"));
void DATA;   /* 本套件只需静态读源码；保留 DATA 的 require 是为了与其它套件同口径（数据根可重定向） */
process.exit(fail ? 1 : 0);
