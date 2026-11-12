#!/usr/bin/env node
/* =============================================================================
 * backtest_report.js — 「信号体检」的**控制台报表** + CLI 数值参数闸门（从 backtest_core 拆出）
 *
 * 为什么拆（2026-10-02）：
 *   ① 长度棘轮：`backtest_core.js` 的基线是 **389 行**（热点文件只许拆分、不许加长）——
 *      本轮修"基线与信号分日口径"、加窗口夹住的回报、加"口径不可信"结论，一加就 +60 行。
 *   ② **口径不许分叉**：报表里的表头、单元格、结论列原来各自手写一份，测试又没法直接调它们。
 *      现在报表只在这里实现一次，`test/test_dashboard.js` 8i 用同一份 `numCell/verdictOf` 对账。
 *
 * 零依赖（除 text_width/backtest_core 的导出面），不进任何生产热路径：只有 CLI 与收盘链的
 * `--export` 分支会用到它（`exportData` 仍在 `backtest_core.js`）。
 * ==========================================================================*/
"use strict";
const TW = require("./text_width.js");

/** CLI 数值参数闸门：**给了标志就必须是正整数**，否则退 2（绝不静默取默认值或 NaN）。
 *  ★ 2026-10-02 修的实测缺陷：`--min abc` 原来直接 `parseInt` 冒泡成 NaN —— 既不报错也不退 2，
 *  照跑，然后在报告末尾印出「样本 ≥NaN」；更糟的是结论判定用它做 `<` 比较（**恒 false**）
 *  ⇒ 每一格都跳过"样本不足"，**小样本被当成有效**。这才是本仓最忌的"静默跑成另一件事"。 */
function cliArg(argv, name, dflt, usage) {
  const i = argv.indexOf(name);
  if (i < 0) return dflt;
  const raw = String(argv[i + 1]);
  const v = parseInt(raw, 10);
  if (!isFinite(v) || v <= 0 || raw.trim() !== String(v)) {
    console.error(usage + "\n  ⚠ " + name + " 需要一个**正整数**，给的是「" + raw + "」（默认 " + dflt + "）—— 绝不静默取默认值或 NaN");
    process.exit(2);
  }
  return v;
}

/** 报表里的数值格（唯一实现：测试拿它对账面板/导出包） */
function numCell(x, fmt) {
  if (!x || !x.n) return "— / — / — / 0";
  return fmt(x.mean) + "% / " + fmt(x.win, 0) + "% / " +
    (x.excess == null ? "—" : (x.excess > 0 ? "+" : "") + fmt(x.excess)) + "% / " + x.n;
}
/** 结论列取**最短前瞻那一档**的结论（面板同款口径） */
function verdictOf(row, firstH) {
  const first = (row.horizons || {})[firstH] || {};
  return first.verdict || "—";
}

/** 打印控制台报表（基线一行 + 逐信号表 + 脚注）。用 `TYPES_ORDER` 保证与面板同序。 */
function runReport(r, order, log) {
  const out = log || console.log;
  const fmt = (v, d) => (v == null ? "—" : v.toFixed(d == null ? 2 : d));
  const dispW = TW.dispWidth, padW = TW.padWidth;
  out("\n===== 信号回测（窗口 " + r.meta.window + " 日 / 前瞻 " + r.meta.horizons.join("·") + " 日 / 标的 " + r.meta.stocks + " 只）=====");
  const bars = r.meta.bars || {};
  out("数据源：" + (bars.source === "long" ? "长历史" : (bars.source === "short" ? "短历史" : "注入")) + " " + (bars.n || "?") + " 根" + (bars.note ? "（" + bars.note + "）" : "") + "　→ 短历史回退时左侧两类只能触发、测不出前瞻");
  out("基线（全部股票-日）：" + r.meta.horizons.map(h => h + "日 " + fmt(r.meta.baseline[h].mean) + "%（胜率 " +
    fmt(r.meta.baseline[h].win, 1) + "%，n=" + r.meta.baseline[h].n + "）").join("　｜　"));
  out("");
  /* ★ 2026-10-02 修（信号体检实测）：表格原来用 `String.padEnd` 对齐，而它按 **UTF-16 长度**补齐 ——
   *   中文字符在终端占 **2 列** ⇒ "5日 均值/胜率/超额/样本" 的 padEnd(24) 实际摆了 **23 列**，
   *   而数据格是 27 列 ⇒ 表头与每一行都错位，列与列还会粘在一起（实测 `… / 206-1.96% / …`）。
   *   宽度算法在 `text_width.js`（**唯一实现**），测试拿它当判据。 */
  const headLabel = "信号", headVerdict = "结论";
  const firstH = r.meta.horizons[0];
  const headCells = r.meta.horizons.map(h => h + "日 均值/胜率/超额/样本");
  /* ⚠ 名字列里**不放 emoji**：`⚠` 属"宽度不明"字符，终端可能按 1 列或 2 列渲染 ——
   *   排版函数算 2 而终端摆 1 ⇒ 整行错位。标记与口径说明都挪到"结论"列与表下面的脚注。 */
  const lines = (order || []).filter(k => r.signals[k]).map(k => {
    const row = r.signals[k];
    return { name: row.label + (row.note ? "*" : ""), cells: r.meta.horizons.map(h => numCell(row.horizons[h], fmt)),
      vd: verdictOf(row, firstH), note: row.note || "" };
  });
  const wSig = Math.max(dispW(headLabel), Math.max.apply(null, lines.map(l => dispW(l.name)).concat([0]))) + 2;
  const wCell = headCells.map((hc, i) => Math.max(dispW(hc), Math.max.apply(null, lines.map(l => dispW(l.cells[i])).concat([0]))) + 2);
  /* 结论列也要**补齐到同宽再 trimEnd**：最后一列不许在行尾留空格，但数据列必须逐行等宽 ——
   * 测试拿 `text_width.js` 当判据逐行比宽度（错位正是要抓的东西）。 */
  const wVd = Math.max(dispW(headVerdict), Math.max.apply(null, lines.map(l => dispW(l.vd)).concat([0])));
  out(padW(headLabel, wSig) + headCells.map((hc, i) => padW(hc, wCell[i])).join("") + headVerdict);
  lines.forEach(l => {
    out((padW(l.name, wSig) + l.cells.map((c, i) => padW(c, wCell[i])).join("") + padW(l.vd, wVd)).replace(/\s+$/, ""));
  });
  /* 口径说明走脚注（别再往表里挤成第五列：长句一挤，整张表都没法读） */
  lines.filter(l => l.note).forEach(l => { out(""); out("⚠ " + l.name.replace(/\*$/, "") + " —— " + l.note); });
  out("\n* 需要逐日资金流快照，历史存档不足，未参与回测");
  out("判定阈值：样本 ≥" + r.meta.minSample + " 且 平均收益>0 且 胜率≥55% → 有效；胜率按 >" + r.meta.winThreshold + "% 计（粗口径，未计交易成本）");
  out("局限：① 质量仍用当前评级 ② 股票池含幸存者偏差 ③ 未计成本与滑点 ④ 资金流两类不参与（回放只读日线）");
}

module.exports = { runReport, cliArg, numCell, verdictOf };
