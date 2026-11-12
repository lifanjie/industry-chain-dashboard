#!/usr/bin/env node
/* =============================================================================
 * backtest_load.js — 「信号体检」的数据装载：**长历史优先 + 短历史回退**
 *
 * 为什么要有它（2026-11-12，信号体检 IA/UI 重构）：
 *   `backtest_core.js` 原来只读 `daily_bars.js` 的 **61 根**收盘 / 21 根量。后果不是"样本少一点"，
 *   而是**两条规则结构上永远测不出来**：
 *     · lsPool / lsTurn 要 **61 根回看**（收盘<MA60 且 61 日区间位≤35%）+ **≥1 根前瞻**
 *       ⇒ 61 根序列里只有最后一根能判，而最后一根又留不出前瞻 ⇒ 0 样本（firings 也是 0，
 *       因为回放循环的最后一天还被 `b.c.length <= i+1` 跳过）；
 *     · volBreak 的 20 日档同理：量能序列只覆盖最近 21 天，与 20 日前瞻只重叠 1 天。
 *   服务端早就有 `daily_bars_long.js`（实测 2216 只 × 640 根，加载约 0.6s；picks 链在同一进程里
 *   本来就读它）⇒ 回放窗口恢复成代码自己写的 `window: 60`，四条规则里三条重新可测。
 *
 * ⚠ 本轮**只改"回看深度"，不改"回放窗口"**：窗口仍是 `min(60, 序列长 − 最长前瞻 − 1)`；
 *   样本门槛、胜率门槛、`verdict` 判据一个字不动（改判据属于方法论证伪，要预注册）。
 *
 * 回退是**显式**的：长历史缺失 / 形状不对 ⇒ 用短历史，并把原因写进 `note`（面板会显示
 * "只用 61 根 ⇒ 窗口 40 日、左侧两类只能触发测不出前瞻"）；显式要 `--bars=long` 时缺了就抛错，
 * **绝不静默换源**（"判不了"不能伪装成"另一个口径的结论"）。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const DATA = require("../../data_root.js").DATA;
const FR = require("../shared/fresh_require.js");
/* quality.js 是人工维护的评分代码（不是收盘链产物）⇒ 静态 require：动态 `require(path.join(__dirname,…))`
 * 在部署包里解析不到，必须逐个登记进 `DYNAMIC_REQUIRES`（少一条就静默漏包）。 */
const Q = require("./quality.js");

const SHORT_FILE = "daily_bars.js", LONG_FILE = "daily_bars_long.js";
const MODES = ["auto", "long", "short"];

/* 形状判据：不是"文件在"就算数 —— 空对象 / 缺 meta / 某只票序列不足 2 根都会让下游静默算出 0 样本。 */
function shapeOk(bars, meta) {
  if (!bars || typeof bars !== "object" || !meta) return false;
  const codes = Object.keys(bars);
  if (!codes.length) return false;
  if (!(Number(meta.n) > 1)) return false;
  return codes.some(c => bars[c] && Array.isArray(bars[c].c) && bars[c].c.length > 1);
}

/* 单文件装载：不存在 / 抛错 / 形状不对 ⇒ null（由调用方决定回退还是报错）。 */
function tryLoad(dir, file, barsKey, metaKey) {
  try {
    const p = path.join(dir || DATA, file);
    if (!fs.existsSync(p)) return null;
    const mod = FR.freshRequire(p);
    if (!mod) return null;
    const bars = mod[barsKey], meta = mod[metaKey];
    return shapeOk(bars, meta) ? { bars: bars, meta: meta } : null;
  } catch (e) { return null; }
}

function packOne(loaded, source, file, note) {
  const meta = loaded.meta || {};
  const n = Number(meta.n) || (loaded.bars[Object.keys(loaded.bars)[0]].c || []).length;
  return { bars: loaded.bars, meta: meta, source: source, file: file, n: n, last: meta.last || null, note: note || "" };
}

/** 日线源选择。
 *  @param {string} [dir] 数据根（默认 `DATA`；单测可给临时目录）
 *  @param {"auto"|"long"|"short"} [mode] 默认 auto
 *  @returns {{bars:Object, meta:Object, source:"long"|"short", file:string, n:number, last:string|null, note:string}} */
function loadBars(dir, mode) {
  const m = String(mode || "auto").toLowerCase();
  if (MODES.indexOf(m) < 0) throw new Error("bars 模式只认 auto/long/short，给的是「" + mode + "」");
  const d = dir || DATA;
  const long = m === "short" ? null : tryLoad(d, LONG_FILE, "DAILY_BARS_LONG", "BARS_META_LONG");
  if (long) return packOne(long, "long", LONG_FILE, "");
  if (m === "long") throw new Error("要长历史（--bars=long），但 " + LONG_FILE + " 缺失或形状不对");
  const short = tryLoad(d, SHORT_FILE, "DAILY_BARS", "BARS_META");
  if (short) {
    return packOne(short, "short", SHORT_FILE,
      m === "short" ? "" : "长历史 " + LONG_FILE + " 缺失或形状不对 ⇒ 回退短历史 61 根（窗口按数据夹住）");
  }
  throw new Error("日线都不可用：" + SHORT_FILE + " / " + LONG_FILE + " 均缺失（先跑收盘链的 bars 步骤）");
}

/* ---------- 股票池 / 质量评级（原在 backtest_core.js；搬到这里只为长度棘轮 + 装载集中一处） ---------- */
/** 新鲜读一个数据文件：收盘链是"先写后读"，裸 `require` 会静默拿到前一天的模块（见 fresh_require.js）。 */
function freshData(file, dir) { return FR.freshRequire(path.join(dir || DATA, file)); }

function loadStocks(dir) {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(dir || DATA, "presets.js"), "utf8") + `
    ; this.__list = [];
    for (const k of Object.keys(PRESETS)) PRESETS[k].stocks.forEach(s => this.__list.push({ code: s.code, name: s.name, seg: s.seg }));
  `, sb);
  const seen = {}, out = [];
  (sb.__list || []).forEach(x => { if (!seen[x.code]) { seen[x.code] = 1; out.push(x); } });
  return out;
}
function loadGrades(dir) {
  const fin = FR.freshRequire(path.join(dir || DATA, "fin_data.js"));
  const h1 = FR.freshRequire(path.join(dir || DATA, "h1_data.js"));
  const g = {};
  Object.keys(fin).forEach(c => {
    const f = Object.assign({}, fin[c]);
    if (h1[c]) { f.h1 = h1[c].h1; f.h1yoy = h1[c].h1yoy; }
    g[c] = Q.grade(f).grade;
  });
  return g;
}

module.exports = { loadBars, loadStocks, loadGrades, freshData, shapeOk, SHORT_FILE, LONG_FILE, MODES };
