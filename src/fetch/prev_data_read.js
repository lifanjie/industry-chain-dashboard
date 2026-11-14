#!/usr/bin/env node
/* =============================================================================
 * prev_data_read.js — 「读上一份**生成数据**」的唯一实现（解析用**受限沙箱**，不用 `eval`）
 *
 * 为什么有它（2026-10-04 实测）：
 *   三个 `*_fetch.js` / `character.js` 各自有一份 `readExisting(outPath, constName)`，形状一模一样：
 *     `const m = txt.match(/const X\s*=\s*(\{[\s\S]*?\n\};)/); return eval("(" + m[1] + ")") || {};`
 *   问题是这三处都用 **`eval`**，而本项目在**所有别处**解析生成物一律走受限沙箱
 *   （`vm.runInContext`：`presets.js` / `futures_data.js` / `us_data.js` / `sectors_data.js` …），
 *   `server.js` 的 CSP 注释也明确写着"去掉 `'unsafe-inline'`/`'unsafe-eval'`" ⇒ 这三处与自身口径冲突。
 *   `eval` 是在**本函数作用域**里执行：生成物里若出现与本地变量同名的标识符，就会静默读到错误的值
 *   （对比 `vm` 的沙箱里**只有该字面量自己的名字空间**，本地变量看不见）—— 这是"假读数"的又一条通道。
 *
 * 本模块把"读文件 + 抠出字面量 + 在沙箱里求值"收口成一处：
 *   `readConst(outPath, constName)` → 对象（**任何失败都返回 `{}`** —— 与原来三处的 `catch { return {} }` 行为一致）
 * 判据：`node test/test_prev_data_read.js`（纯函数 + 临时目录，零网络；含**与旧 eval 实现的逐键对拍**）。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const vm = require("vm");

/* 从 `src` 里抠出 `const <name> = { …\n};` 的那段字面量；找不到返回 null。
 * ⚠ 正则与原来各处**逐字一致**（`[\s\S]*?` 非贪婪到行首 `};`）—— 换实现不许顺手改口径。
 * ★ 2026-10-04：这条正则**也是唯一实现** —— `futures_bars_fetch.js` 原先自己又写了一份同样的
 *   `match(/const FUTURES_BARS\s*=\s*(\{[\s\S]*?\n\};)/)`；两处正则只要有一处漂了，"读上一份"
 *   就会一边成功一边静默返回空（合并保护随之失效）。现在两边都走这里。 */
function literalOf(src, constName) {
  /* ★ 2026-11-12：生成器自 326d9f9 起把浏览器包声明成 `var`（重载再注入不抛 already declared）⇒
   *   读上一份的实现必须同时认 `const` 与 `var`，否则 cyq_data.js 这类新产物会被读成 `{}`（实测 0 键）。 */
  const re = new RegExp("(?:const|var) " + constName + "\\s*=\\s*(\\{[\\s\\S]*?\\n\\};)");
  const m = String(src == null ? "" : src).match(re);
  return m ? m[1] : null;
}

/* 在受限沙箱里把字面量求值成对象。沙箱里**没有任何宿主变量**，所以生成物里写什么都影响不到调用方作用域。 */
function parseLiteral(literal) {
  if (!literal) return {};
  const sb = {};
  vm.createContext(sb);
  const v = vm.runInContext("(" + literal.replace(/;\s*$/, "") + ")", sb);
  return (v && typeof v === "object") ? v : {};
}

/* 读并解析。失败（文件不在 / 抠不到 / 不是对象）一律返回 `{}` —— 调用方据此走"没有上一份"的分支。
 * ⚠ 只走沙箱这一条路：`literalOf` 抠出来的字面量**以 `\n};` 结尾**。沙箱里 `runInContext` 求值的是
 *   **表达式**，对 JS 记法（裸键）与 JSON 记法（带引号键）**都吃得下** —— 这是选它而不选 `JSON.parse`
 *   的理由（后者只认 JSON 记法）。实测两者在**本仓现有的 4 个产物上等价**（`futures_bars` 45 键 /
 *   `daily_bars` 975 / `character_data` 976 / `cyq_data` 974，旧实现与新实现逐个相同）。 */
function readConst(outPath, constName) {
  try { return parseLiteral(literalOf(fs.readFileSync(outPath, "utf8"), constName)); }
  catch (e) { return {}; }
}

/** 读**数组**常量（`const DATES_LONG = […]`）：对象以 `\n};` 收尾、数组以 `];` 收尾，两种要分开匹配。 */
function readArray(outPath, c) { try { const m = fs.readFileSync(outPath, "utf8").match(new RegExp("(?:const|var) " + c + "\\s*=\\s*(\\[[\\s\\S]*?\\]);")); return m ? JSON.parse(m[1]) : []; } catch (e) { return []; } }

module.exports = { readConst, readArray, literalOf, parseLiteral };
