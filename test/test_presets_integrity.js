#!/usr/bin/env node
/* =============================================================================
 * test_presets_integrity.js — **股票池的结构不变量**（只读，不读生成数据、不联网）
 *
 * 为什么单开一套：`test_dashboard.js` 贴死长度棘轮（3145+5），加一行都不行；而这类"池子自洽"
 *   的判据**不属于**任何单个渲染套件。**来历（2026-10-04 实测）**：`solar` 链的两条标的
 *   （`688390 固德威` / `688516 奥特维`）写着 `seg:"逆变器/设备"`，而该链 `segOrder` 里只有
 *   `"逆变器"` ⇒ 桌面端 `renderChips()` 与移动端的芯片都按 `segOrder` 生成
 *   （`segOrder.filter(s => visibleStocks().some(x => x.seg === s))`）⇒ **这一档永远不出芯片**，
 *   那 2 只只能靠在「全部」里翻到。**静默、不报错、只在视觉上少一档。**
 *   ⇒ 于是有本套件：把"每个 `seg` 都必须在自己的 `segOrder` 里"变成机器判据。
 *
 * 判据（全部零注入、纯读 `data/presets.js`）：
 *   ① `seg` 必须在该链 `segOrder` 里（否则前端不出芯片）；
 *   ② `segOrder` 里的每一段都必须真有标的（否则芯片是空的、点了什么都没有）；
 *   ③ 代码必须是 6 位数字；`name`/`note` 非空、`def` 是布尔（前端与打包器都依赖这三项）；
 *   ④ `def:true` 的条目数是**可预期**的默认自选规模（不许静默归零/暴涨）。
 *
 * ⚠ 反空转：靶子（链数 / 条目数 / 段数）少于阈值即判失败 —— 免得"池子被读空"变成"没有违例"。
 * 判据：`node test/test_presets_integrity.js`（< 1s）。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const DIR = path.resolve(__dirname, "..");
const { DATA } = require(path.join(DIR, "data_root.js"));

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}

console.log("=== 股票池结构不变量（只读 data/presets.js）===\n");

const sb = {}; vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") + "; this.__R = { PRESETS };", sb);
const P = sb.__R.PRESETS;
const chains = Object.keys(P || {});
const all = [];
chains.forEach(k => (P[k].stocks || []).forEach(s => all.push(Object.assign({ preset: k }, s))));
const segTotal = chains.reduce((a, k) => a + (P[k].segOrder || []).length, 0);

/* ── 反空转：靶子够不够 ──────────────────────────────────────────────────── */
chk("★ 反空转：池子真读到了（链 / 条目 / 段都够多）",
  chains.length >= 20 && all.length >= 500 && segTotal >= 80,
  "链 " + chains.length + " / 条目 " + all.length + " / 段 " + segTotal);

/* ── ① seg ⊆ segOrder ──────────────────────────────────────────────────── */
const orphan = [];
chains.forEach(k => {
  const so = P[k].segOrder || [];
  (P[k].stocks || []).forEach(s => { if (so.indexOf(s.seg) < 0) orphan.push(k + "/" + s.name + "(" + s.code + ") seg=" + s.seg); });
});
chk("① 每条标的的 `seg` 都在本链 `segOrder` 里（否则前端**不出这一档芯片**）",
  orphan.length === 0, orphan.length ? orphan.join(" ｜ ") : "0 条孤儿");

/* ── ② segOrder 里没有空段 ─────────────────────────────────────────────── */
const emptySeg = [];
chains.forEach(k => {
  const used = new Set((P[k].stocks || []).map(s => s.seg));
  (P[k].segOrder || []).forEach(s => { if (!used.has(s)) emptySeg.push(k + "/" + s); });
});
chk("② `segOrder` 里没有空段（空段会生成一张点进去什么都没有的芯片）",
  emptySeg.length === 0, emptySeg.length ? emptySeg.join("、") : "0 个空段");

/* ── ③ 字段形状 ────────────────────────────────────────────────────────── */
const badCode = all.filter(x => !/^\d{6}$/.test(String(x.code || "")));
chk("③ 代码都是 6 位数字", badCode.length === 0,
  badCode.length ? badCode.slice(0, 5).map(x => x.preset + "/" + x.code).join(",") : all.length + " 条全合规");
const badField = all.filter(x => !x.name || !x.note || typeof x.def !== "boolean");
chk("③b `name`/`note` 非空且 `def` 是布尔（前端与打包器都按这三项取数）",
  badField.length === 0, badField.length ? badField.slice(0, 5).map(x => x.preset + "/" + (x.name || "?")).join(",") : "0 条缺项");

/* ── ④ 默认自选规模可预期 ──────────────────────────────────────────────── */
const dt = all.filter(x => x.def === true).length;
chk("④ `def:true`（默认自选）规模在合理区间（400–1000 条：不许静默归零、也不许整池默认可见）",
  dt >= 400 && dt <= 1000, dt + " 条 / 全池 " + all.length + " 条");

/* ── ⑤ 代码 ↔ 链 的唯一性口径：跨链复用是允许的，但同一链内不许同代码重复 ── */
const dupInChain = [];
chains.forEach(k => {
  const seen = new Set();
  (P[k].stocks || []).forEach(s => { if (seen.has(s.code)) dupInChain.push(k + "/" + s.code); seen.add(s.code); });
});
chk("⑤ 同一链内没有重复代码（跨链复用允许 —— 那是既有设计）",
  dupInChain.length === 0, dupInChain.length ? dupInChain.join("、") : "0 条链内重复");

/* ── ⑥ 包不变量：`picks_data.js` 里**不许有逐字节相同的重复块** ─────────────
 * 来历（2026-10-04 实测）：`walkforwardAll` 的**每条**都带一份 `protocol`，而它与顶层
 *   `pack.walkforward.protocol`（= `all[0]`）**逐字节相同** ⇒ 5.9KB × 每条 = **29,468 B = 12.8%**
 *   纯冗余（前端 `pkWfBlock` **只读顶层那份**，循环里从不读每条自己的）。
 *   ⇒ 现在判据钉住它：**每条都不许再带 `protocol`**，顶层那份必须还在（否则界面就没数据可读）。 */
(function () {
  const P = (() => { try { return require(path.join(DATA, "picks_data.js")).PICKS; } catch (e) { return null; } })();
  if (!P || !P.walkforward || !P.walkforwardAll) {
    chk("⑥ 包不变量：`picks_data.js` 未生成 / 形状异常 ⇒ 不比较（**不算过**，如实标注）",
      false, "读不到 PICKS.walkforward / walkforwardAll —— 请先 `close_chain --only=picks`");
    return;
  }
  const bad = (P.walkforwardAll || []).filter(x => x.protocol !== undefined).length;
  chk("⑥ `walkforwardAll` 的每条**都不带** `protocol`（逐字节重复的 5.9KB × 每条 = 12.8% 冗余）",
    bad === 0, bad ? bad + " 条仍带 protocol" : (P.walkforwardAll.length + " 条，全部干净"));
  chk("⑥b 顶层 `walkforward.protocol` **仍在**（界面只读这一份；删了它就没数据可读）",
    !!P.walkforward.protocol && typeof P.walkforward.protocol === "object",
    P.walkforward.protocol ? Object.keys(P.walkforward.protocol).length + " 键" : "**缺**");

  /* ── ⑦ ★ 直接**渲染**那块界面（把"删了逐条 protocol"的风险变成可验证） ──────────
   * 为什么必须补这条：⑥ 只证明"数据里没有重复块"，**证不了界面还能渲染**。
   *   `pkWfBlock` 只在顶部读 `wf.protocol` —— 本判据就**真调它**（在 vm 里载入 `ui_core.js` + `picks_view.js`，
   *   喂真实 `picks_data.js`），断言：① 不抛；② 顶部 protocol 的三个数字**出现在 HTML 里**；
   *   ③ **每个候选的名字都出现在 HTML 里**（若哪天有人顺手删了 `walkforwardAll` 或改了循环，这里会红）。 */
  (function () {
    const vm2 = require("vm");
    const sandbox = { console: console, setTimeout, clearTimeout, Date, Math, JSON,
      document: { getElementById: () => null, createElement: () => ({ style: {}, classList: { add() {} }, appendChild() {} }),
        querySelector: () => null, querySelectorAll: () => [], addEventListener() {} },
      window: {}, localStorage: { getItem: () => null, setItem() {} } };
    sandbox.window.document = sandbox.document;
    sandbox.PICKS_FOR_TEST = P;          /* 渲染入口要的那份包（与页面同形状） */
    vm2.createContext(sandbox);
    let ok = true, why = "";
    try {
      vm2.runInContext(fs.readFileSync(path.join(DIR, "public", "js", "ui_core.js"), "utf8"), sandbox, { filename: "ui_core.js" });
      vm2.runInContext(fs.readFileSync(path.join(DIR, "public", "js", "picks_view.js"), "utf8"), sandbox, { filename: "picks_view.js" });
    } catch (e) { ok = false; why = "载入失败：" + e.message.slice(0, 90); }
    if (!ok) { chk("⑦ 渲染 `pkWfBlock`（vm 里载入 ui_core + picks_view）", false, why); return; }
    let html = "";
    try { html = vm2.runInContext("pkWfBlock(PICKS_FOR_TEST.walkforward, PICKS_FOR_TEST.walkforwardAll)", sandbox); }
    catch (e) { chk("⑦ 渲染 `pkWfBlock`", false, "调用抛异常：" + e.message.slice(0, 90)); return; }
    const W = P.walkforward.protocol;
    const numsShown = [W.cadenceDays, W.minWindows, W.minTIndep].every(v => html.indexOf(String(v)) >= 0);
    const namesShown = (P.walkforwardAll || []).every(x => html.indexOf(x.variant) >= 0);
    chk("⑦ ★ 渲染 `pkWfBlock`（真实包）：不抛 + 顶部 protocol 三个数字都出现 + 4 个候选全出现",
      numsShown && namesShown && html.length > 200,
      "HTML " + html.length + " 字符 · 协议数字 " + (numsShown ? "齐" : "缺") + " · 候选 " +
      (P.walkforwardAll || []).length + " 条 " + (namesShown ? "全在" : "**有缺**"));
  })();
})();

/* ── ⑧ 工具自证：`tools/pool_scan.js` 的三处"错过一次"的逻辑 ────────────────────
 * 为什么接在这里：那是**补池工具**（用它扫出池外候选），与本套件同属"池相关"。
 *   ① `allCodes()` 段位枚举（第一版漏了深主板 001/002/003 ⇒ 只拿到 2448 只，靠完整性闸门拦下）；
 *   ② `sym()` 交易所前缀（北交所 `920` **踩过两次**）；
 *   ③ `isAlive`/`isStaleName`（6 只退市/残留代码带着巨大"20 日涨幅"混进候选）。
 * ⚠ 2026-10-04 实测：加 `selftest()` 时发现 **`require` 该工具会立刻触发整个全市场网络扫描**
 *   （280 批报价 + 几千次日线）⇒ `pool_scan.js` 补了 `require.main === module` 真入口守卫；
 *   下面这条顺带**钉住"require 无副作用"**（否则本套件会变成一次联网扫描）。 */
(function () {
  const t0 = Date.now();
  let T = null, err = null;
  try { T = require(path.join(DIR, "tools", "pool_scan.js")); } catch (e) { err = e; }
  const ms = Date.now() - t0;
  if (err) { chk("⑧ `tools/pool_scan.js` 可 require", false, "抛异常：" + err.message.slice(0, 90)); return; }
  chk("⑧ `tools/pool_scan.js` 可 require 且**无副作用**（真入口守卫：require 不许联网扫描）",
    ms < 500 && typeof T.selftest === "function", "耗时 " + ms + "ms（> 500ms 说明它在 require 时就联网了）");
  const cs = T.selftest();
  const bad = cs.filter(c => !c[1]);
  chk("⑧b 补池工具自证（" + cs.length + " 项：段位枚举 / 交易所前缀 / 陈旧代码判据）",
    bad.length === 0, bad.length ? bad.map(c => c[0]).join("；") : "全过");
})();

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项：" + chains.length + " 条链 / " + all.length + " 条条目 / " + segTotal + " 个段）"));
process.exit(fail ? 1 : 0);
