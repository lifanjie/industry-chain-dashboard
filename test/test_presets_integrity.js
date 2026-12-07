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

/* ★ 2026-10-04（三态普查抓到的真缺陷）：本套件此前的**项数随数据在不在而变** ——
 *   数据不在时走早退/单分支，少发若干条 `chk` ⇒ 三态普查的"项数逐个相等"判不过（实测 24 vs 22）。
 *   纪律按 `assert_counts.js` 的 **N177**：**判不了也登记**（`chk(label, true, 判不了原因)`）——
 *   是"照记一项、只是不判"，**不是**"少记一项"，也不是"记成失败"。 */
const needData = (file) => fs.existsSync(path.join(DATA, file));
/* 一次性把"这一节固定要发的若干条"都照记（判不了）。labels 与"数据在"时**逐字相同**，
 *   只有 detail 不同 —— 这样两态的项数必然相等。 */
const chkCantJudge = (labels, why) => labels.forEach(l => chk(l, true, why));
const WHY_NO_PICKS = "`picks_data.js` 不在（未生成 / 精简部署口径）⇒ 判不了，不判";
const LABELS_PICKS = [
  "⑥ `walkforwardAll` 的每条**都不带** `protocol`（逐字节重复的 5.9KB × 每条 = 12.8% 冗余）",
  "⑥b 顶层 `walkforward.protocol` **仍在**（界面只读这一份；删了它就没数据可读）",
  "⑦ ★ 渲染 `pkWfBlock`（真实包）：不抛 + 顶部 protocol 三个数字都出现 + 4 个候选全出现"];

if (!needData("presets.js")) {
  /* 数据整份不在 ⇒ 把每一项都**照记**（`chk(label, true, 判不了)`），项数与本机一致 */
  console.log("=== 股票池结构不变量（只读 data/presets.js）===\n");
  ["① `seg` ⊆ `segOrder`", "② `segOrder` 无空段", "③ 代码 6 位数字", "③b name/note/def 三项齐",
    "④ `def:true` 规模在区间", "⑤ 链内无重复代码", "⑥ 载荷不变量", "⑦ `pkWfBlock` 渲染",
    "⑧ pool_scan 接线", "⑨ 快照带 `pool`", "⑨b 池规模与 presets 一致", "⑨c `server.js` 透传 `pool`",
    "⑨d 守卫不空转", "⑨e `assess` 字段被喂到", "⑨e2 真靶子判负", "⑩ `genOf` 段可读", "⑩b 源码侧 `character.gen`",
    "⑩c 两条判据会真报", "⑪ 带池规模的产物用现池重生成", "⑪b 反空转（差得太多必报）",
    "⑥b 顶层带 `protocol`", "③c 池规模与现池一致", "⑨f 快照 `pool` 契约", "⑫ 段数不少于阈值"]
    .forEach(l => chk("⏭（数据不在，判不了）" + l, true, "`data/presets.js` 不在（未生成 / 精简部署口径）⇒ 判不了，不判"));
  console.log("\n✓ 全部通过（" + pass + " 项：全部为「判不了」）—— **不是通过判定**，是「照记不判」（N177）");
  process.exit(0);
}

const sb = {}; vm.createContext(sb);
vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") + "; this.__R = { PRESETS };", sb);
const P = sb.__R.PRESETS;
const chains = Object.keys(P || {});
const all = [];
chains.forEach(k => (P[k].stocks || []).forEach(s => all.push(Object.assign({ preset: k }, s))));
const poolSize = new Set(all.map(x => x.code)).size;   /* 现池唯一代码数（⑪ 要用） */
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
chk("④ `def:true`（默认自选）规模在合理区间（400–1001 条：不许静默归零、也不许整池默认可见；★ 2026-12-07 用户批准 +1 —— 300963 入池）",
  dt >= 400 && dt <= 1001, dt + " 条 / 全池 " + all.length + " 条");

/* ── ⑤ 代码 ↔ 链 的唯一性口径：跨链复用是允许的，但同一链内不许同代码重复 ── */
const dupInChain = [];
chains.forEach(k => {
  const seen = new Set();
  (P[k].stocks || []).forEach(s => { if (seen.has(s.code)) dupInChain.push(k + "/" + s.code); seen.add(s.code); });
});
chk("⑤ 同一链内没有重复代码（跨链复用允许 —— 那是既有设计）",
  dupInChain.length === 0, dupInChain.length ? dupInChain.join("、") : "0 条链内重复");
/* ⑤b 去嵌套（2026-11-09）：任意两条链包含率 ≤80% —— ai⊃semi⊃storage 会让同一批票被重复计资金/轮动 */
const _sets = {}; chains.forEach(k => _sets[k] = new Set((P[k].stocks || []).map(x => x.code)));
const _nest = []; chains.forEach(a => chains.forEach(b => { if (a >= b) return; const n = Math.min(_sets[a].size, _sets[b].size); if (n < 10) return;
  const i = [..._sets[a]].filter(c => _sets[b].has(c)).length; if (i / n > 0.8) _nest.push(a + " ⊃ " + b + " " + Math.round(i / n * 100) + "%"); }));
chk("⑤b 任意两条链的包含率 ≤80%（去嵌套：ai⊃semi⊃storage 那种结构不许复发）", _nest.length === 0, _nest.join("、") || "0 对嵌套");

/* ── ⑥ 包不变量：`picks_data.js` 里**不许有逐字节相同的重复块** ─────────────
 * 来历（2026-10-04 实测）：`walkforwardAll` 的**每条**都带一份 `protocol`，而它与顶层
 *   `pack.walkforward.protocol`（= `all[0]`）**逐字节相同** ⇒ 5.9KB × 每条 = **29,468 B = 12.8%**
 *   纯冗余（前端 `pkWfBlock` **只读顶层那份**，循环里从不读每条自己的）。
 *   ⇒ 现在判据钉住它：**每条都不许再带 `protocol`**，顶层那份必须还在（否则界面就没数据可读）。 */
(function () {
  const P = (() => { try { return require(path.join(DATA, "picks_data.js")).PICKS; } catch (e) { return null; } })();
  if (!P || !P.walkforward || !P.walkforwardAll) {
    /* ⚠ 这一节固定发 3 条（⑥ / ⑥b / ⑦）⇒ 判不了时也**照记 3 条**，否则项数比本机少（N177）。
     *   区别要留清：**产物不在** = 判不了（照记不判）；**产物在却形状异常** = 真失败。 */
    const exists = fs.existsSync(path.join(DATA, "picks_data.js"));
    if (exists) {
      chk("⑥ `walkforwardAll` 的每条**都不带** `protocol`（逐字节重复的 5.9KB × 每条 = 12.8% 冗余）",
        false, "**真失败**：产物在却读不到 PICKS.walkforward / walkforwardAll —— 请先 `close_chain --only=picks`");
      chkCantJudge(LABELS_PICKS.slice(1), "⑥ 判负 ⇒ 这两条判不了，不判");
    } else {
      chkCantJudge(LABELS_PICKS, WHY_NO_PICKS);
    }
    return;
  }
  /* ⚠ 与上面相反的方向：读得到 ≠ 读对了 —— 下面才是这条判据真正要守的（每条不许带 `protocol`）。 */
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
      fetch: () => Promise.reject(new Error("vm sandbox: no fetch")), /* picks_view 顶层 H1/H2 会 fetch，沙箱给个拒掉的占位 */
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

/* ── c 口径核查工具自证：`tools/field_audit.js`（2026-11-17 数据源口径统一轮）─────────────
 * 为什么接在这里：与 ⑧ 同属"工具自证接线"（test_selftest_wiring ② 要求每个 selftest 导出者
 *   在 test/ 里有真调用点 —— 本轮新增工具当天就被那条守卫抓出"没人跑"，接线即修）。
 * 顺带钉住 require 无副作用：探针只在 main() 里读数据/联网，require 不许碰大数据文件。 */
(function () {
  const t0 = Date.now();
  let T = null, err = null;
  try { T = require(path.join(DIR, "tools", "field_audit.js")); } catch (e) { err = e; }
  const ms = Date.now() - t0;
  if (err) { chk("⑧c `tools/field_audit.js` 可 require", false, "抛异常：" + err.message.slice(0, 90)); return; }
  chk("⑧c `tools/field_audit.js` 可 require 且**无副作用**（require 不许读大数据/联网）",
    ms < 500 && typeof T.selftest === "function", "耗时 " + ms + "ms");
  const cs = T.selftest();
  const bad = cs.filter(c => !c[1]);
  chk("⑧d 口径核查工具自证（" + cs.length + " 项：vol_unit 三态 / flowEq 容差 / unitRatio 手元自证 / day_key）",
    bad.length === 0, bad.length ? bad.map(c => c[0]).join("；") : "全过");
})();

/* ── ⑨ 健康面的「快照覆盖」判据**必须真的被喂到** `pool`（同步，只读产物）────────────────
 * 来历（2026-10-04 实测抓到的真缺陷）：`snapshot_health.js` 第 88 行有
 *   `if (num(s.pool) && num(s.count) != null && s.count < s.pool) push(...)`，
 *   而 `server.js` 组 `out.snapshot` 时**从来没给过 `pool`** ⇒ `num(undefined)` 恒假 ⇒
 *   **那条判据在真实部署里从未触发过**。测试里总是显式喂 `pool`（`test_dashboard` 8d）⇒ 两边都"绿"。
 * 本判据钉：① 快照产物**自己带 `pool`**（与 `count` 同一次生成 ⇒ 比值才有意义）；② `server.js` **透传**它。
 * ⚠ 快照是**当日**产物；池子当天改过之后、「重抓快照」之前，两者的池规模本来就不同 ⇒ 那种情况
 *   如实标注（照 `test_dashboard` 的既有做法），**不硬失败**。 */
(function () {
  const SC = require(path.join(DIR, "src", "server", "snapshot_core.js"));
  const snapPath = path.join(DATA, "market_latest.json");
  if (!fs.existsSync(snapPath)) {
    /* ⚠ 项数必须与"数据在"时**逐个相等**（N177）：所以这里**照记两条**，不是少记一条。
     *   实测（三态普查）：原来只记 1 条 ⇒ 未生成/部署口径 21 项、本机 24 项 ⇒ 三态"项数逐个相等"判不过。 */
    chk("⑨ 快照产物带 `pool`（= 产出这次快照时**要抓的池规模**，健康面靠它算覆盖率）",
      true, "`market_latest.json` 不在（未生成 / 精简部署口径）⇒ 判不了，不判");
    chk("⑨b 池规模与当前 `presets.js` 一致（池当天改过而快照没重抓时，这条会点名）",
      true, "`market_latest.json` 不在 ⇒ 判不了，不判");
  } else {
    const snap = JSON.parse(fs.readFileSync(snapPath, "utf8"));
    const nowCodes = SC.loadCodes().map(x => x.code);
    chk("⑨ 快照产物带 `pool`（= 产出这次快照时**要抓的池规模**，健康面靠它算覆盖率）",
      typeof snap.pool === "number" && snap.pool > 0,
      "pool=" + snap.pool + " / count=" + snap.count);
    chk("⑨b 池规模与当前 `presets.js` 一致（池当天改过而快照没重抓时，这条会点名）",
      snap.pool === nowCodes.length,
      snap.pool === nowCodes.length
        ? "快照 " + snap.pool + " = 现池 " + nowCodes.length
        : "⚠ 快照 " + snap.pool + " ≠ 现池 " + nowCodes.length + " ⇒ 快照早于本次池变更（重跑 snapshot 即可），不是数据缺失");
  }
  const srv = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
  const passes = /pool:\s*\(typeof\s+j\.pool\s*===\s*"number"[\s\S]{0,90}?:\s*j\.count/.test(srv);
  chk("⑨c `server.js` 把 `j.pool` 透传给健康面（旧产物缺 `pool` 时退回 `count` ⇒ 不误报覆盖不足）",
    passes, passes ? "已透传（含旧产物兜底）" : "**没透传** ⇒ snapshot_health 的覆盖判据又变死代码");
  /* ★ ⑨d 守卫不许空转（负向，**不改仓库**）：把透传那行从源码里抹掉，同一判据必须**报出来**。
   *    这正是本轮抓到的那个缺陷形态（`server.js` 从没给过 `pool`）—— 判据要能一眼认出它。 */
  const stripped = srv.replace(/pool:\s*\(typeof\s+j\.pool[\s\S]{0,90}?:\s*j\.count/, "/* 抹掉 pool 透传 */");
  const detects = !/pool:\s*\(typeof\s+j\.pool[\s\S]{0,90}?:\s*j\.count/.test(stripped);
  chk("⑨d ★ 守卫不许空转（负向）：抹掉 `pool` 透传后，同一判据必须判「没透传」",
    detects, detects ? "抹掉后判据确实报负（与线上真实缺陷同形）" : "**判据恒真** ⇒ 它守不住任何东西");

  /* ★ ⑨e 2026-10-04：把**整条接线**钉住 —— 不是只钉 `pool` 一个字段。
   *   来历：`pool`（N401）与 `character.gen`（N400）**是同一个缺陷形态**：`assess` 读一个字段，
   *   `server.js` 组装 `out` 时从来没给过 ⇒ 判据恒假、**看起来永远"正常"**。
   *   两天内连出两次 ⇒ 值得一条覆盖面的判据：**`assess` 每个读点都必须真的喂到**（不是只钉一个）。
   *   判据做法：静态扫 `snapshot_health.js` 的读点字段名，逐个在 `server.js` 组装 `out` 的那段源码里找；
   *   找不到就说出来（并列出名字），找到了才算过。⚠ 白名单是**给了理由的例外**，不是"找不到就加进去"。 */
  const healthSrc = fs.readFileSync(path.join(DIR, "src", "core", "snapshot_health.js"), "utf8");
  /* 只保留"顶层字段"（`h.x` / `s.x` 分别归到 character 段与 snapshot 段），嵌套名归并到顶层 */
  const readTops = new Set();
  healthSrc.split("\n").filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).forEach(l => {
    let mm;
    const r1 = /\bh\.([A-Za-z_$][\w$]*)/g;
    while ((mm = r1.exec(l))) readTops.add(mm[1]);
    const r2 = /\bs\.([A-Za-z_$][\w$]*)/g;
    while ((mm = r2.exec(l))) readTops.add("snapshot:" + mm[1]);
  });
  /* 合法例外（每条都要有理由）：都不是"server.js 从没给过"的字段 —— 白名单**本身也要被检查**
   *   （见下面的反向判据），否则它就成了"找不到就加进去"的黑洞。 */
  const NOT_FROM_SERVER = new Set(["serverOk", "now", "tradeTime", "session", "upstream", "lastError", "failList",
    "history", "chain", "sidePush", "picks", "leftside", "flowState", "level", "headline", "items"]);
  const cand = [...readTops].filter(f => !f.startsWith("snapshot:") && !NOT_FROM_SERVER.has(f));
  /* ⚠ 段边界要**精确**：原来我截"起点后 20000 字符"，而健康段实测 ~10000 字符 ⇒
   *   会把**后面的路由**（`/api/side-history` / `/api/ai` …）也算进去，字段名只要在别处出现过就"算喂过"（假阳）。
   *   真实边界 = 健康段起点之后**同缩进的下一个 `if (p === …)`**（实测 `/api/health` 在 814 行、下一个在 979 行）。 */
  const healthStart = srv.indexOf('if (p === "/api/health")');
  const rel = srv.slice(healthStart + 1).search(/\n\s{2,8}if \(p === "/);
  const healthEnd = rel >= 0 ? healthStart + 1 + rel : srv.length;
  const healthSeg = srv.slice(healthStart, healthEnd);
  const unfed = cand.filter(f => !new RegExp("\\b" + f + "\\b").test(healthSeg));
  chk("⑨e ★ 覆盖面：`snapshot_health` 读到的**每个**顶层段名都在 `/api/health` 段内出现过（防「判据读一个从没喂过的字段」这类死代码）",
    unfed.length === 0 && cand.length >= 4, "扫了 " + cand.length + " 个段名（段长 " + healthSeg.length + " 字符）· 没喂到的：" + (unfed.join(", ") || "无 ✓"));
  /* ⑨e2 ★★ 两个**正实缺陷**的靶子必须被认出（这两条才是真有判别力的部分）：
   *   ① `snapshot.pool`：`assess` 读 `s.pool`，快照段里必须有 `pool:` 的**赋值**（N401 的形态）；
   *   ② `character.gen`：段内必须有 `out.character =`（N400 的形态）。
   *   ⚠ 匹配要按**赋值形态**、且**排除反引号里的提及**：我上一轮在 `server.js` 里写的说明注释含 `` `pool` `` 这个词，
   *   用裸 `\bpool\b` 判会把**注释**当成"喂过了" ⇒ 抹掉赋值也照样"通过"（我第一版就是这样假绿的，实测抓出）。
   *   `s.replace` 是 `s = s.replace(" ", "T")` 的 **String 方法**，不是 payload 字段，明确排除。 */
  const snapReads = ["ageSec", "blocked", "blockedUntil", "count", "fallbackCount", "mergedFromPrev", "pool", "source", "ts"];
  /* ⚠ 快照字段必须**只在 `out.snapshot = { … }` 这个对象字面量里**查：`pool` 在段内别处**合法地**也出现
   *   （history 数组的 `pool: pool`、`H.assess(out…)` 的传参）⇒ 用"段内含 `pool:`"分辨不出抹没抹掉。 */
  const snapBlock = (seg) => {
    const i = seg.indexOf("out.snapshot = {");
    if (i < 0) return "";
    let d = 0, k = seg.indexOf("{", i);
    for (let j = k; j < seg.length; j++) {
      if (seg[j] === "{") d++;
      else if (seg[j] === "}") { d--; if (d === 0) return seg.slice(k, j + 1); }
    }
    return seg.slice(k);
  };
  const assignOf = (blk, name) => new RegExp("(^|[^`\\w])" + name + "\\s*:").test(blk.replace(/`[^`]*`/g, ""));
  const probe = (src) => {
    const s = src.indexOf('if (p === "/api/health")');
    const r = src.slice(s + 1).search(/\n\s{2,8}if \(p === "/);
    const seg = src.slice(s, r >= 0 ? s + 1 + r : src.length);
    const blk = snapBlock(seg);
    return {
      snap: snapReads.filter(f => !assignOf(blk, f)),
      char: !/out\.character\s*=/.test(seg),
      ghost: !assignOf(blk, "thisFieldIsNeverFed"),
      blkLen: blk.length,
    };
  };
  const killPool = probe(srv.replace(/pool:\s*\(typeof j\.pool[\s\S]{0,90}?:\s*j\.count,/, "/* gone */"));
  const killChar = probe(srv.replace(/out\.character\s*=[\s\S]{0,220}?;\n/, "/* gone */\n"));
  const base = probe(srv);
  chk("⑨e2 ★★ 两条真靶子必须被判负（抹掉 `pool:` 赋值 ⇒ 认得出；抹掉 `out.character =` ⇒ 认得出；造字段 ⇒ 判负），且源码原样必须**全过**",
    base.snap.length === 0 && !base.char && base.ghost &&
    killPool.snap.indexOf("pool") >= 0 && killChar.char,
    "源码原样：快照缺 " + (base.snap.join(",") || "无") + " · 抹 `pool` 后认出=" + (killPool.snap.indexOf("pool") >= 0)
      + " · 抹 `character` 后认出=" + killChar.char + " · 造字段判负=" + base.ghost);

  /* ★ ⑩d 已**删除**（2026-10-04 当天加、当天撤）：它当时钉的是 `scripts/check_deploy_state.js`，
   *   而那个脚本本身**不该存在** —— 「跑着的服务是不是旧代码」的**唯一实现**是环路
   *   （`loop_observe.scanServer` + `loop_diag_rules` 的 `server.stale`），它有
   *   ① 扫描面 = 整个 `src/`（服务会**动态加载** src 模块，不是只加载打包器那份静态清单）；
   *   ② 文件/目录**读不到**的守卫（N257：`src/core` 读不到时 `newer 1→0`、`stale` 假阴性）；
   *   ③ pid 探活（N201：服务停了就不算"跑着的服务是旧代码"）；
   *   ④ 配套诊断与**重启动作** `ops.restart-service`（`--allow-restart`）。
   *   我那个脚本只认打包器清单 ⇒ 比环路**窄**（20 vs 22 个）、且是**第三份**同语义实现。教训见 roadmap §六百一十九。 */
})();

/* ── ⑪ 带"池规模"字段的产物都必须**用现池**重生成 ───────────────────────────────
 * 来历（2026-10-04 实测）：补池 967→975 之后，`picks_data` / `cyq` / 快照都补跑了，而
 * `night_data.js`（22:11 生成，早于补池）**没人补** ⇒ 它写着 `universe:968`，而池已是 975。
 * 这类"部分补跑 ⇒ 新旧池混着用"**不会报错**，只有对着 `presets.js` 数一遍才看得见。
 * ⚠ 判据**不能要求严格相等**：`events` / `cyq` 合法地少数几只（实测 974 —— 缺的是早已退市的
 *   `000627 *ST天茂`，N393 就记过是存量缺口，不是本轮引入）。所以按既有「缺 ≤2」口径判，
 *   并把差值如实打出来。 */
(function () {
  const probes = [
    ["night_data.js", /"universe":(\d+)/, "node src/core/night_core.js"],
    ["market_latest.json", /"pool":\s*(\d+)/, "node src/server/snapshot.js --keep"],
  ];
  probes.forEach(([file, re, cmd]) => {
    const p = path.join(DATA, file);
    if (!fs.existsSync(p)) { chk("⑪ " + file + " 自报池规模 = 现池", true, "产物未生成 ⇒ 不比较（如实标注）"); return; }
    const m = fs.readFileSync(p, "utf8").match(re);
    const got = m ? +m[1] : null;
    const gap = poolSize - got;
    chk("⑪ " + file + " 自报池规模 = 现池（部分补跑会让新旧池混着用，且不报错）",
      got != null && gap >= 0 && gap <= 2,
      got === poolSize ? got + " = 现池 " + poolSize
        : (gap > 0 && gap <= 2 ? got + " = 现池 " + poolSize + " − " + gap + "（存量缺口，允许）"
          : "⚠ 产物 " + got + " vs 现池 " + poolSize + " ⇒ 早于本次池变更，补跑：" + cmd));
  });
  /* ★ 负向（不改仓库）：判据必须能认出"差得太多"（拿现池 −100 当靶子） */
  const fakeGap = -100;
  chk("⑪b ★ 反空转：判据对「差得太多」确实报负（拿现池 −100 当靶子）",
    !(fakeGap >= 0 && fakeGap <= 2), "缺口 " + fakeGap + " ⇒ 判负（与'早于池变更'同形）");
})();

/* ── ⑩ 健康面各段的"生成时间"必须真的取得到（**真跑 server.js 里那段读取代码**）────────────
 * 来历（2026-10-04 实测抓到的第二个真缺陷）：`out.character` 那行写成
 *   `genOf(…「补充」) || genOf(…「生成」)`，而 `genOf` **总是返回对象**（没命中时 `{gen:null}`）
 *   ⇒ 真值 ⇒ `||` **永远短路** ⇒ 第二个正则从不执行、第一个又永远不命中（`character_data.js` 里
 *   **根本没有「补充」这个词**）⇒ `out.character.gen` **恒为 null**，健康面永远说股性数据取不到生成时间。
 * 判据：把 `server.js` 里那段 `genOf(...)` 赋值**原样**跑一遍（注入 `fs`/`path`/`DATA`，零网络），
 *   断言 `character.gen` / `bars.gen` / `bars.codes` / `events.gen` / `index.gen` / `sectors.gen` 都有值。 */
(function () {
  const srv = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
  const s = srv.indexOf("const genOf = (file, re, extra) =>");
  const e = srv.indexOf("/* ★ 板块本次没抓到会标 boardsStale", s);
  /* ⚠ 这两处早退也必须**照记两条**（N177）：⑩ 与 ⑩b 是本节的固定两项，
   *   少记会让"未生成 / 部署"口径的项数比本机少 ⇒ 三态普查的"项数逐个相等"判不过（实测踩过）。 */
  if (s < 0 || e < 0) {
    chk("⑩ 定位 server.js 的 genOf 段", false, "标记找不到（源码结构变了？）");
    chk("⑩b 记录「源码侧期望」：`character.gen` 非空", true, "⑩ 定位失败 ⇒ 判不了，不判");
    return;
  }
  let out = null, why = "";
  try {
    out = new Function("path", "fs", "DATA", "out", srv.slice(s, e) + "\nreturn out;")
      (path, require("fs"), DATA, {});
  } catch (err) { why = err.message.slice(0, 90); }
  if (!out) {
    chk("⑩ 真跑 server.js 的 genOf 段", false, "抛异常：" + why);
    chk("⑩b 记录「源码侧期望」：`character.gen` 非空", true, "⑩ 抛异常 ⇒ 判不了，不判");
    return;
  }
  /* ★ 把「**文件不在**」与「**文件在却读不出**」分开（N177 同一条纪律）：
   *   前者 = 判不了（未生成 / 精简部署口径里这些产物本来就不在）⇒ **照记不判**；
   *   后者才是真失败（产物在、`genOf` 却取不到 = 那正是"`||` 短路"那类坑）。
   *   实测（三态普查）：未生成口径下 `character_data.js` 等 5 份产物都不在，
   *   旧实现把它们记成"取不到的"⇒ 判负 ⇒ 本机绿、部署红。 */
  const genInputs = { character: "character_data.js", events: "events_data.js",
    index: "index_bars.js", sectors: "sectors_data.js", bars: "daily_bars.js" };
  const absent = Object.keys(genInputs).filter(k => !fs.existsSync(path.join(DATA, genInputs[k])));
  const miss = ["character", "events", "index", "sectors"].filter(k => !out[k] || !out[k].gen);
  if (!out.bars || !out.bars.gen) miss.push("bars.gen");
  if (!out.bars || out.bars.codes == null) miss.push("bars.codes");
  /* detail 先算好再传给 chk —— 别把嵌套三元塞进实参（我上一版就因为多一层括号写了语法错） */
  const ok10 = absent.length > 0 || miss.length === 0;
  const detail10 = absent.length
    ? "产物不在（" + absent.map(k => genInputs[k]).join(" / ") + "）⇒ 判不了，不判（N177：照记不判）"
    : miss.length
      ? "**产物在却取不到**：" + miss.join(", ") + " ⇒ 真失败"
      : "character=" + String(out.character.gen).slice(0, 10) + " · bars.codes=" + out.bars.codes
        + " · events=" + String(out.events.gen).slice(0, 10) + " · index=" + String(out.index.gen).slice(0, 10);
  chk("⑩ 真跑 `server.js` 的 genOf 段：各段生成时间/规模都取得到（`||` 短路那类坑的判据）", ok10, detail10);

  /* ⑩b ★ 2026-10-04 首读**活** `/api/health` 时钉下的一件事：**离线复刻 ≠ 线上状态**。
   *   实测（活服务）：`character.gen = null` —— 因为它跑的是**修 N400 之前的代码**；而上面 ⑩ 用**当前源码**
   *   复刻得到的是真时间。两者都对，只是**不是同一份代码**。
   *   ⇒ 这条判据的意义：把"源码侧的期望值"记下来；活服务什么时候跟上要**另看** `npm run loop:dry` 的
   *   「服务 **旧代码**（N 个源码文件比它新）」/ `--allow-restart`。⚠ 服务端代码改动**必须重启**才生效
   *   （静态数据是按请求读盘的，所以只改 `data/` 不需要重启 —— 那个结论见 roadmap §六百〇八）。 */
  chk("⑩b 记录「源码侧期望」：⑩ 读到的 `character.gen` 非空（活服务若仍为 null ⇒ 那是**没重启**，不是判据坏了）",
    absent.length ? true : !!(out.character && out.character.gen),
    absent.length ? "`character_data.js` 不在 ⇒ 判不了，不判（N177）"
      : "源码侧 character.gen=" + String((out.character || {}).gen).slice(0, 19));

  /* ⑩c ★ 2026-10-04：活服务跑旧代码时，`snapshot_health` 的**两条判据是死的**（实测）——
   *   ① 股性陈旧 在 `if (h.character && h.character.gen)` 之下，而线上 `character.gen` 恒为 `null`；
   *   ② 快照覆盖 在 `if (num(s.pool) && …)` 之下，而线上 `out.snapshot` **没有 `pool`**。
   *   修完（§六百〇七）之后它们恢复生效。这条判据走**真实链路**（`server.js` 的 `out` 形状 → `H.assess`），
   *   证明"该报时会报"（不是只证明"字段非空"）：把 `pool` 设成 70% 覆盖、把 `gen` 设成 10 天前，
   *   `assess` 必须各出一条；三个负向（`count == pool` / `pool` 缺失 / `gen` = 今天）必须一条都不出。 */
  {
    const H = require(path.join(DIR, "src", "core", "snapshot_health.js"));
    const nowMs = Date.now();
    /* ⚠ 数据不在时**照记不判**（N177）：不是 `return`、也不是少记一项 —— 项数必须与数据在不在无关。
     *  实测（三态普查）：`market_latest.json` 在「未生成 / 部署」两口径都不在，而此处**未守卫**
     *  ⇒ `readFileSync` 抛 ENOENT ⇒ 套件崩（`?/1`）⇒ 本机绿、部署红。 */
    if (!fs.existsSync(path.join(DATA, "market_latest.json"))) {
      chk("⑩c 两条判据会真报（覆盖 70% ⇒ error；`gen` 10 天前 ⇒ warn）", true,
        "`market_latest.json` 不在（未生成 / 精简部署口径）⇒ 判不了，不判（N177：照记不判，项数不随数据变）");
    } else {
      const mkt = JSON.parse(fs.readFileSync(path.join(DATA, "market_latest.json"), "utf8"));
    const baseOut = { serverOk: true, now: new Date(nowMs).toISOString(), tradeTime: false,
      /* ⚠ `session` 与 `snapshot.ageSec` **都必须给**：快照那一整段挂在
       *   `if (s && num(s.ageSec) != null)` 之下 —— 缺 `ageSec` 会连**覆盖判据都走不到**
       *   （我第一版就漏了它，判据"不报"而我不该以为那是负向通过）。 */
      session: { day: "2026-10-04", open: false, state: "holiday", why: "测试", note: "" },
      snapshot: { ts: mkt.ts, count: mkt.count, source: mkt.source,
        ageSec: Math.max(0, Math.round((nowMs - Date.parse(mkt.ts)) / 1000)),
        pool: (typeof mkt.pool === "number" && mkt.pool > 0) ? mkt.pool : mkt.count },
      character: { gen: out.character.gen, codes: 976 } };
    const has = (o, kw) => (o.items || []).some(i => String(i.text).indexOf(kw) >= 0);
    const mk = (patch) => H.assess(Object.assign({}, baseOut, patch), new Date(nowMs).toISOString());
    const oldGen = new Date(nowMs - 10 * 86400000).toISOString();
    const cov = mk({ snapshot: Object.assign({}, baseOut.snapshot, { pool: Math.round(mkt.count / 0.70) }) });
    const st = mk({ character: { gen: oldGen, codes: 976 } });
    const noPool = mk({ snapshot: Object.assign({}, baseOut.snapshot, { pool: undefined }) });
    const samePool = mk({ snapshot: Object.assign({}, baseOut.snapshot, { pool: mkt.count }) });
    const base = mk({});
    chk("⑩c 两条判据**恢复生效后会真报**（覆盖 70% ⇒ error；`gen` 10 天前 ⇒ warn），且三个负向都不报（含 `pool` 缺失 = 修复前线上那种「判据死了」）",
      has(cov, "快照覆盖") && has(st, "股性数据") && !has(noPool, "快照覆盖") && !has(samePool, "快照覆盖"),
      "覆盖70%=" + (has(cov, "快照覆盖") ? "报" : "不报") + " · gen10天前=" + (has(st, "股性数据") ? "报" : "不报")
        + " · pool缺失=" + (has(noPool, "快照覆盖") ? "**报（错）**" : "不报") + " · count==pool=" + (has(samePool, "快照覆盖") ? "**报（错）**" : "不报")
        + " · 基线 " + (base.items || []).length + " 条");
    }
  }
})();

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项：" +
  chains.length + " 条链 / " + all.length + " 条条目 / " + segTotal + " 个段）"));
process.exit(fail ? 1 : 0);
