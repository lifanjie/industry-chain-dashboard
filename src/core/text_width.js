/* =============================================================================
 * text_width.js — 终端排版：**显示宽度**（全角算 2 列）与按宽度补齐/截断
 *
 * 为什么单独一个模块（2026-10-02，信号体检实测）：
 *   `backtest_core.js` 的控制台报表用 `String.padEnd` 对齐，而 padEnd 按 **UTF-16 长度**补齐 ——
 *   中文/全角字符在终端占 **2 列** ⇒ 表头 `"5日 均值/胜率/超额/样本".padEnd(24)` 实际只摆了 23 列，
 *   而数据格是 27 列 ⇒ **表头与每一行都错位、列与列还会粘在一起**（实测打印出 `… / 206-1.96% / …`）。
 *   这类 bug 用肉眼看"数对不对"是发现不了的，所以把它做成**有名字的纯函数**，
 *   由 `test/test_dashboard.js` 8i 用"列宽逐行相等"的判据钉住（新加别的终端表时也复用这一份）。
 *
 * ⚠ 宽度表是**近似**：终端对"宽度不明"字符（emoji、`⚠`、部分箭头）可能按 1 或 2 列渲染 ——
 *   本表把 emoji 记 2、把 `⚠`/`—`/`·` 记 1。所以**别把这些字符放在对齐列里**（放脚注最稳）。
 * ==========================================================================*/
"use strict";

/** 宽字符（占 2 列）码点区间。来源：East Asian Width = Wide/Fullwidth + emoji 区。 */
const WIDE = [
  [0x1100, 0x115F], [0x2E80, 0xA4CF], [0xAC00, 0xD7A3], [0xF900, 0xFAFF],
  [0xFE30, 0xFE6F], [0xFF00, 0xFF60], [0xFFE0, 0xFFE6], [0x1F300, 0x1FAFF]
];
function isWide(cp) {
  for (let i = 0; i < WIDE.length; i++) { if (cp >= WIDE[i][0] && cp <= WIDE[i][1]) return true; }
  return false;
}

/** 字符串在终端里占多少列（按**码点**遍历，代理对/星号 emoji 不会数成 2 个字符）。 */
function dispWidth(s) {
  const t = String(s == null ? "" : s);
  let w = 0;
  for (const ch of t) w += isWide(ch.codePointAt(0)) ? 2 : 1;
  return w;
}

/** 补齐到 `w` 列（已超宽就原样返回，**不截断** —— 宁可这行难看，也不要悄悄吃掉数据）。 */
function padWidth(s, w) {
  const t = String(s == null ? "" : s);
  return t + " ".repeat(Math.max(0, w - dispWidth(t)));
}

/** 按**宽度**截断（超长时在末尾加 `…`，总宽不超过 `w`）。用于列宽固定的场景，默认不用。 */
function truncWidth(s, w) {
  const t = String(s == null ? "" : s);
  if (dispWidth(t) <= w) return t;
  let out = "", acc = 0;
  for (const ch of t) {
    const cw = isWide(ch.codePointAt(0)) ? 2 : 1;
    if (acc + cw > w - 1) break;
    out += ch; acc += cw;
  }
  return out + "…";
}

module.exports = { dispWidth, padWidth, truncWidth, isWide };
