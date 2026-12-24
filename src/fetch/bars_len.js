/* =============================================================================
 * bars_len.js — 「源端返回行数」的判定与措辞（bars_fetch 的唯一实现）
 *
 * 为什么单独成模块：`bars_fetch.js` 在长度棘轮上有基线（热点文件只许拆分、不许加长），
 *   而这条判定本身是**纯逻辑**（统计 + 措辞），抽出来既能守住棘轮，也能被测试**不联网单测** ——
 *   抓取链里其余分支都要真联网/真数据，只有它是"常年可验证"的那一条。
 *
 * 为什么必须点名"返回少于请求"：`bars_fetch` 的 `NEED` 默认 **1300**，而**腾讯源端硬顶 ~641 根**
 *   （`--long-c 1000` 实测只取到 640 根，见 roadmap §六十）⇒ **少给是常态**，
 *   长期只靠 `padTo` 补 null 间接体现；那条提示说的是"不足 LONG_C 根"，与本模块的"少于请求"是**两个轴**
 *   （`--days 210 --long-c 640` 时前者会响、后者不该响）。
 * 真正的异常是另一回事：`--days ≤ 641` 时源端**还**少给（截断/限流），padTo 补出来的 null
 *   会被当成"新股"混进面板 —— 不报错、只是悄悄少算。
 *
 * 判据（两个方向都点名，避免"狼来了"）：
 *   ① `NEED > 源端上限` ⇒ 提示**已知上限**，不是异常；
 *   ② `NEED ≤ 源端上限` 却仍少于请求 ⇒ ⚠️ 真告警（附前几只 `code:行数`）。
 * ⚠ 统计**每源一次**（不是每股一行）：792 只各打一行会把日志冲垮，而结论完全一样。
 * ==========================================================================*/
"use strict";
const TX_CAP = 641;                 /* 腾讯源端硬顶：`--long-c 1000` 实测只取到 640 根 */
const stat = () => ({ n: 0, min: null, max: null, short: 0, eg: [] });
function note(s, code, len, need) {
  s.n++;
  if (s.min === null || len < s.min) s.min = len;
  if (s.max === null || len > s.max) s.max = len;
  if (len < need) { s.short++; if (s.eg.length < 3) s.eg.push(code + ":" + len); }
  return s;
}
/* 统计 → { lines 提示, warnings 真告警, summary 机器可读 } */
function report(statMap, need, capOf) {
  const lines = [], warnings = [], summary = {};
  [["academic", "academic"], ["tencent", "腾讯"], ["sina", "新浪"]].forEach(pair => {
    const src = pair[0], label = pair[1];
    const s = statMap && statMap[src];
    if (!s || !s.n) return;
    const cap = capOf && capOf[src] != null ? capOf[src] : null;
    const known = cap != null && need > cap;      /* 请求量本就超过源端上限 ⇒ 少给是预期的 */
    summary[src] = { n: s.n, min: s.min, max: s.max, short: s.short, eg: s.eg.slice(), knownCap: known };
    if (!s.short) {
      lines.push("[bars] " + label + "：请求 " + need + " 行，返回 " + s.min + "–" + s.max + " 行（" + s.n + " 只）—— 全部足量");
      return;
    }
    const tail = known
      ? " —— **已知源端硬顶 ~" + cap + "**，不是异常（长历史会前向补 null，见后面那条提示）"
      : " —— ⚠️ 请求量在源端上限" + (cap == null ? "（未知）" : "（" + cap + "）") + "内却仍少给：截断/限流，补 null 会污染面板";
    (known ? lines : warnings).push("[bars] " + (known ? "" : "⚠️ ") + label + "：请求 " + need + " 行，实际返回 " +
      s.min + "–" + s.max + " 行，" + s.short + "/" + s.n + " 只少于请求（例 " + s.eg.join("/") + "）" + tail);
  });
  return { lines: lines, warnings: warnings, summary: summary };
}
/* 算 + 打印 + 把摘要交回给调用方（bars_fetch 的 run() 只用这一行） */
function print(statMap, need, capOf) {
  const r = report(statMap, need, capOf);
  r.lines.forEach(l => console.log(l));
  r.warnings.forEach(l => console.log(l));
  return r.summary;
}
module.exports = { TX_CAP, stat, note, report, print };
