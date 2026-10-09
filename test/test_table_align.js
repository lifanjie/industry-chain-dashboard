#!/usr/bin/env node
/* =============================================================================
 * test_table_align.js — **前端表格的「表头格数 = 每行格数」**守卫（★ 2026-10-09）
 *
 * 为什么单开一套：用户点名「选股连榜 · 短线/中线表格的标题和行内容不一致，没有对齐」。
 *   在**真浏览器**里量出来的是**侧别表**（🌅左侧预挂单 / 🌅②观察池 / 🚀右侧强势回踩）：
 *   加「产业链」列时把单元格插在了现价/涨跌**之后**，而表头写的是在「环节」**之后**
 *   ⇒ 整行错位一格（实测：`产业链` 列里显示的是预挂限价的数字、`涨跌%` 列里显示的是链名）。
 *
 * 为什么不能静态查：`.js` 里看不出运行期到底推了几个 `<td>`（`colspan`、条件分支、动态列都在里面）。
 *   ⇒ 必须**真装载真渲染**，再数标签。
 * 为什么单开一套而不是塞进 `test_phase_windows.js`：那一套贴死长度棘轮（基线 565 + 容差 5），
 *   本仓对热点文件的纪律是「只许拆分，不许加长」；而"表格列对齐"这个面还会长（新表/新列）。
 *
 * 三条纪律（与前几套一致）：
 *   · **零上游 / 零数据依赖**：只装载 `public/js/picks_side_view.js`，喂**合成的**一行；
 *     不读 `data/`、不联网、不起浏览器 ⇒ 判据与数据态无关（三态普查里必然"一致"）。
 *   · **判不了也 chk**（N177）：模块装载失败也登记成项并说明原因，不让整门项数随环境波动。
 *   · **每条正例都配负向**：只判"每行都对"会在"表数为 0 / 一行都没有"时空转 ⇒ 必须同时判"真出了表且有行"。
 *
 * 用法：node test/test_table_align.js
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.resolve(__dirname, "..");
let pass = 0, fail = 0;
const chk = (label, ok, extra) => { if (ok) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); } };
console.log("=== 前端表格列对齐守卫（★ 2026-10-09 · 观测根 " + ROOT + "）===");

/* 合成一行：字段名取自 `leftside_core.compute()` 的真实输出（`turns` / `pool` / `rightSide` 共用一套） */
const ROW = { code: "600000", name: "浦发银行", seg: "环节", preset: "storage", price: 12.45, chg: 1.234,
  pos: 30, pos61: 30, dev60: -3.2, dev10: 0.08, r20: 38.7, volRatio: 2.47, turn: true, stale: false,
  grade: "A", amountYi: 10.13, limitHint: 12.45, stopPrice: 11.45, takePrice: 13.7, hot: false, nearLimit: false };
const PACK = { turns: [ROW], pool: [ROW], poolSelect: [ROW], turnsSelect: [ROW],
  rightSide: [ROW], rightSelect: [ROW],
  counts: { pool: 1, turn: 1, right: 1, rightSelect: 1, stale: 0, poolPct: 1 },
  staleness: { note: "口径" }, rule: { pool: "池", chgMin: 2, volX: 1.3 }, verify: null, stateGates: null,
  rightNote: null, todayUsed: "20261009", barLast: "2026-10-08", n: 1 };

/* `pkChainTxt` 读全局 `PRESETS`；`pkRightBlock` 那一族还用到 `pkAsOf`（时钟）。都给最小实现。 */
let html = null, loadErr = null;
try {
  const c = { esc: s => String(s == null ? "" : s), cls: () => "num", pkNum: v => String(v),
    pkPct: v => (v == null ? "—" : String(v) + "%"), pkClockHtml: () => "", pkAsOf: () => "20261009",
    PRESETS: { storage: { label: "🧠 存储产业链" } } };
  vm.createContext(c);
  vm.runInContext("var lsSelectOnly = false;", c);   /* 模块级状态（页面上由"看精选"开关改） */
  vm.runInContext(fs.readFileSync(path.join(ROOT, "public", "js", "picks_side_view.js"), "utf8"), c);
  /* ⚠ 右侧是**独立函数**（`pkRightsideBlock`），不在 `pkLeftsideBlock` 里 —— 漏了它这条守卫只覆盖 2/3 张表 */
  html = vm.runInContext("pkLeftsideBlock(L) + pkRightsideBlock(L)", Object.assign(c, { L: PACK }));
} catch (e) { loadErr = (e && e.message) || String(e); }

chk("★ 侧别视图模块装载并渲染成功（判不了也登记站点 —— 不让项数随环境波动）",
  html != null, html != null ? "HTML " + html.length + "B" : "装载/渲染失败：" + loadErr);

const tables = html == null ? [] : html.split(/<table>/).slice(1).map(t => t.split("</table>")[0]);
const headOf = t => ((t.match(/<th[ >][\s\S]*?<\/tr>/) || [""])[0].match(/<th[ >]/g) || []).length;
const rowsOf = t => t.split(/<tr[ >]/).slice(1).map(r => (r.match(/<td[ >]/g) || []).length).filter(Boolean);
const stats = [], bad = [];
tables.forEach((t, i) => { const h = headOf(t), rs = rowsOf(t);
  stats.push("#" + i + " " + h + "/" + (rs.join(",") || "无行"));
  if (!rs.length || rs.some(n => n !== h)) bad.push("#" + i + " 表头" + h + " 行" + JSON.stringify(rs)); });

chk("★ 三张侧别表的**每一行**格数都等于表头格数（加/删列时插错位置 ⇒ 整行错位、内容与标题错开）",
  tables.length >= 3 && bad.length === 0 && stats.length >= 3,
  "表数 " + tables.length + " · " + stats.join(" · ") + (bad.length ? " ⇒ ✗ " + bad.join(" ｜ ") : ""));
chk("★ 负向（守卫不许空转）：上面那次渲染**真的出了 ≥3 张表且每张都有数据行** —— 否则「每行都对」是空集对空集",
  tables.length >= 3 && tables.every(t => rowsOf(t).length > 0),
  "表数 " + tables.length + " · 各表行数 " + JSON.stringify(tables.map(t => rowsOf(t).length)));
/* 反向：三张表必须都带「产业链」列（本轮用户点名的列；被谁删掉就该在这里红） */
chk("★ 反向：三张侧别表都**真的有「产业链」列**（用户点名的列不许被静默删掉）",
  tables.filter(t => /<th[^>]*>产业链<\/th>/.test(t)).length === 3,
  "含「产业链」列的表数 = " + tables.filter(t => /<th[^>]*>产业链<\/th>/.test(t)).length);

console.log("\n" + (fail ? "✗ " : "✓ ") + pass + " 项通过" + (fail ? "，" + fail + " 项失败" : ""));
process.exit(fail ? 1 : 0);
