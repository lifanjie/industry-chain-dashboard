/* =============================================================================
 * boards_src_note.js — 「板块数字这一轮来自哪个源」的**唯一文案实现**
 *
 * 为什么单独一个模块（而不是写在 `snapshot_health.js` 里）：
 *   `snapshot_health.js` 行数已顶到**长度棘轮**（基线 204 行、容差 5），而本仓对热点文件的
 *   规矩是「只许拆分、不许加长」。这一族文案**每加一个数据源就要加一条**，注定要长，
 *   所以按本仓既有做法把"文案"抽出来：`snapshot_health.js` 只留一行调用，文案与判据在这里、
 *   并且**可单测**（`test_ashare_source.js` §15）。
 *
 * 为什么是**纯 CommonJS**（不加 UMD / 不登记前端五处）：
 *   唯一消费方是 `snapshot_health.js`，而它自己就是服务端 + 浏览器**双端**加载的 UMD。
 *   最初写成 UMD 时踩了一个真坑：浏览器里靠 `window.BoardsSrcNote`、Node 里那个全局**并不存在**
 *   ⇒ `typeof BoardsSrcNote !== "undefined"` 恒假 ⇒ **Node 侧静默不告警**（测试当场抓到）。
 *   现在由消费方按需选路：Node 走 `require`、浏览器走 `dshBoardsSrcNote`（由页面脚本登记），
 *   两条路都走**同一个文件**里的同一份文案（不是第二份实现）。
 * ==========================================================================*/
"use strict";

/* 每个降级源的文案。键是 `SECTORS_META.boardsSrc` 里可能出现的**片段**。 */
const NOTES = [
  { key: "ftshare", text: (src, meta) => "板块资金流本轮来自 **FTShare（东财同口径代理" + (meta && meta.boardsDate ? "，数据日 " + meta.boardsDate : "") + "）**（" + src + "）：资金流与东财同源；但该源**没有涨跌幅 / 涨跌家数 / 领涨股**（那三项只有东财 push2 给）⇒ 本轮的 chg/upN/dnN/leader 为空" },
  {
    key: "tencent",
    text: (src) => "板块资金流本轮来自**腾讯降级源**（" + src + "）：覆盖与口径与东财不同（行业 31 vs 约 300），别与平时直接比"
  },
  {
    key: "ashareapi",
    text: (src) => "板块资金流本轮含 **ashareapi 源**（" + src + "）：行业榜口径与东财/腾讯都不同，且该源**只有行业、没有概念** ⇒ 概念那半仍来自其它源或沿用旧份"
  }
];

/**
 * 由 `boardsSrc` 得出该报的警告文案（可能多条：两半来自不同源时写成 `a+b`）。
 * @param {string|undefined|null} boardsSrc
 * @returns {string[]} 空数组 = 无需告警（东财正常源 / 字段缺失）
 */
function notesFor(boardsSrc, meta) {
  const s = boardsSrc == null ? "" : String(boardsSrc);
  if (!s) return [];
  return NOTES.filter(n => s.indexOf(n.key) >= 0).map(n => n.text(s, meta));
}

/** 这一轮的板块数字是否**完全**来自正常源（唯一"不需要点名"的态）。 */
function isNormalSrc(boardsSrc) { return notesFor(boardsSrc).length === 0; }

const api = { notesFor, isNormalSrc, NOTES };
/* 同一份文案的**两条装载路**（消费方 `snapshot_health.js` 双端加载，见其调用点）：
 *   · Node（服务端 / 测试）→ CommonJS；
 *   · 浏览器 → `window.dshBoardsSrcNote`（页面 `<script src="boards_src_note.js">` 登记）。 */
if (typeof module !== "undefined" && module.exports) module.exports = api;
if (typeof window !== "undefined") window.dshBoardsSrcNote = api;
