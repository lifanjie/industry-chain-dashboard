/* =============================================================================
 * loop_picks_deps.js — L4 深验（`--deep`）的**命中面**：picks 链的静态 require 闭包
 *
 * 为什么需要它（★ N140）：L4 的旧判据是"路径里有 `src/core/picks_`"（外加"`src/fetch/` 下的抓取器"）。
 *   实测 `src/core/picks_core.js` 的静态 require 闭包：**src/ 下 32 个文件，旧判据只命中 23 个**
 *   —— 漏掉的是 `src/shared/fresh_require.js`、`src/shared/tz.js`、`src/core/quality.js`、
 *   `src/core/signals_core.js`、`src/core/history_core.js`、`src/core/history_index.js`、
 *   `src/core/leftside_core.js`、`src/core/backtest_core.js`、`src/core/sentiment_ledger.js`
 *   （都是 picks_core 直接/间接 `require` 的）。
 *   ⇒ 改这些文件时 L4 **不会跑 `test_picks`**，而它印的那句话是「改动不涉及选股链：<文件列表>」
 *   —— **一句假话**，而读者（运维 agent / 人）会照着它放心让这一轮提交。同 N136/N112 的纪律：
 *   读数不许替读者做一个错的判断（这里错的方向最要命：**少跑**那道专治选股链的套件）。
 *
 * 判据：闭包 = 从入口沿**相对 `require`** 走的传递闭包。本仓零 npm 依赖 ⇒ 相对引用就是全部边
 *   （`check_requires.js` 是"全仓 require 路径完整性"的唯一实现，但它面向的是**全仓**、
 *   不做闭包；这里只走一小撮入口，独立实现、代价是读 ~33 个小文件）。
 * ⚠ **判不了就保守**：入口读不到 / 闭包为空 ⇒ **所有 touched 都算命中**（宁可多花 ~20 秒跑一次
 *   `--fast`，也绝不静默跳过选股套件），并如实把 `unknown` 交给调用方去说。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

const DEFAULT_ROOT = path.resolve(__dirname, "..", "..");
/** 入口：选股引擎本体（**其它 picks_* 模块都是从它 require 出去的**）。 */
const ENTRIES = ["src/core/picks_core.js"];
/** 抓取层：数据是选股链的输入，按**宽**处理（旧判据的这一半保留原样，不改宽也不改窄）。 */
const FETCH_RE = /^src\/fetch\/.*fetch/;

const posix = (p) => String(p || "").replace(/\\/g, "/");

/** 静态 require 闭包（相对引用 + 传递）。**一次性**即可 ⇒ 调用方缓存。
 *  @returns {{files:string[], error:string|null}} files 是**仓库相对**的 posix 路径 */
function closure(opts) {
  const o = opts || {}, root = o.root || DEFAULT_ROOT;
  const entries = o.entries || ENTRIES;
  const seen = new Set(), queue = [];
  entries.forEach(e => {
    const abs = path.resolve(root, e);
    if (fs.existsSync(abs)) queue.push(abs); else return;
  });
  if (!queue.length) return { files: [], error: "入口都读不到（" + entries.join("、") + "）⇒ 判不了" };
  while (queue.length) {
    const p = queue.shift();
    if (seen.has(p)) continue;
    let src = null;
    try { src = fs.readFileSync(p, "utf8"); } catch (e) { seen.add(p); continue; }
    seen.add(p);
    const dir = path.dirname(p), re = /require\(\s*["']([^"']+)["']\s*\)/g;
    let m;
    while ((m = re.exec(src))) {
      const spec = m[1];
      if (spec[0] !== ".") continue;                       /* 本仓零 npm 依赖：内置模块与包名都不是仓库文件 */
      let t = path.resolve(dir, spec);
      try {
        if (!fs.existsSync(t) && fs.existsSync(t + ".js")) t = t + ".js";
        if (!fs.existsSync(t) || !fs.statSync(t).isFile()) continue;
      } catch (e) { continue; }
      if (!seen.has(t)) queue.push(t);
    }
  }
  const files = Array.from(seen).map(p => posix(path.relative(root, p))).sort();
  return { files: files, error: files.length ? null : "闭包为空 ⇒ 判不了" };
}

/** touched 里哪些算"动了选股链"。`unknown:true` ⇒ 闭包扫不出来，**全部** touched 都算命中（保守）。 */
function hits(touched, opts) {
  const list = (touched || []).map(posix).filter(Boolean);
  const c = closure(opts);
  const entryHit = c.error ? list.slice() : list.filter(f => c.files.indexOf(f) >= 0);
  const fetchHit = list.filter(f => FETCH_RE.test(f));
  const hit = entryHit.slice();
  fetchHit.forEach(f => { if (hit.indexOf(f) < 0) hit.push(f); });
  return { hit: hit, unknown: !!c.error, error: c.error, files: c.files.length };
}

module.exports = { DEFAULT_ROOT, ENTRIES, FETCH_RE, closure, hits };
