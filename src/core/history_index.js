/* =============================================================================
 * src/core/history_index.js — 读 data/history/*.json → history_core 索引
 *
 * 为什么在 core（工程化 P8）：
 *   这段逻辑原来住在 `src/server/history_export.js` 里，而 `leftside_core` 与 `picks_core`
 *   都需要"历史截面"（连续资金流、多日对比）—— 于是 core 反向 require 了 server 层。
 *   它本身是**纯数据读取 + 纯索引**，没有任何服务端语义 ⇒ 提到 core，两边都依赖它。
 *   `history_export.js` 继续 re-export `loadIndex`，外部调用方（CLI/测试）不用改。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const DATA = require("../../data_root.js").DATA;
const H = require("./history_core.js");

const DIR = DATA;

/* 读 history/ 下所有存档（YYYYMMDD.json）→ history_core 索引 */
function loadIndex(dir) {
  const hist = path.join(dir || DIR, "history");
  if (!fs.existsSync(hist)) return [];
  const files = fs.readdirSync(hist).filter(f => /^\d{8}\.json$/.test(f)).sort();
  const snaps = files.map(f => {
    const o = JSON.parse(fs.readFileSync(path.join(hist, f), "utf8"));
    if (!o.date) o.date = f.replace(/\.json$/, "");
    return o;
  });
  return H.buildIndex(snaps);
}

module.exports = { loadIndex };
