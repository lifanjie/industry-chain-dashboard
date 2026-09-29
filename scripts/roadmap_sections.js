/* =============================================================================
 * roadmap_sections.js — **切 roadmap 的节**与**「压到上限以下该留几节」的唯一实现**（N224）
 *
 * 为什么单列一个纯模块：`scripts/archive_roadmap.js` 是**线性脚本**（require 它就会把整理流程跑起来，
 * 只差没加 `--apply`），而 `scripts/constraints.js` 的「roadmap 体量」那条门**也要**算同一个数
 * （它得给出一条**真能**把主文件压到上限以下的补救命令）⇒ 只能把这两个纯函数提出来共用。
 *
 * 来历（2026-09-30 实测）：那条门此前写死建议 `--keep=40`，而当天 `roadmap.md` 是 **1522 行 / 40 节**
 *   （上限 1500）—— `--keep=40` 与 `--keep=39` 都印「没有需要归档的节」，`--keep=38` 才真搬 **1 节 / 47 行**
 *   （1522 → 1475）。根因：`keep` 是按**全部节**数的，而文件开头那些**无日期的"结论先行/摘要"节搬不走**
 *   （`keepAlways`）也要占名额 ⇒ 门给出的命令可以**一节都搬不动**，把人卡死。
 * ==========================================================================*/
"use strict";

/** 按 `^## ` 切整节（保证节内逐字节；文件头不参与）。
 *   入参**文本或行数组都收**（`adviseKeep()` 手里是行数组），并给出 `start`/`end`/`date`/`head`/`lines`。 */
function splitSections(textOrLines) {
  const l = Array.isArray(textOrLines) ? textOrLines : String(textOrLines).split("\n"), H = [];
  l.forEach((x, i) => { if (/^##\s/.test(x)) H.push(i); });
  return H.map((s, k) => {
    const end = k + 1 < H.length ? H[k + 1] : l.length, head = l[s];
    const dm = head.match(/(\d{4})-(\d{2})-(\d{2})/);
    return { start: s, end: end, lines: l.slice(s, end), head: head, date: dm ? dm[0] : null };
  });
}

/** 给节补「归属」：**没有日期的节**按"从前往后最近的一个日期"归属（只追加日志的天然属性，日期单调）；
 *  而**文件开头**那些没有日期、也不属于任何一轮的节（"结论先行/摘要"）打 `keepAlways = true` ——
 *  它们**搬不走**（读者点开主文件要能看到总的结论），`archive_roadmap.js` 与 `adviseKeep()` 共用这一条规则。 */
function markKeepAlways(secs) {
  let lastDate = null;
  secs.forEach(s => {
    if (s.date) { lastDate = s.date; return; }
    if (lastDate) { s.date = lastDate; return; }
    s.keepAlways = true;
  });
  return secs;
}

/** **门给出的补救命令必须真的能把主文件压到上限以下** —— 返回"最小该留几节"（`--keep=` 的值）。
 *   @param {string[]} lines 主文件的行数组
 *   @param {number} cap 上限（行）
 *   @returns {number|null} 能压到 `cap` 以下的最小 keep；压不下去（或本来就没超）返回 `null` */
function adviseKeep(lines, cap) {
  if (lines.length <= cap) return null;                     /* 本来就没超 ⇒ 不用搬（也别给一条无意义的命令） */
  const movable = markKeepAlways(splitSections(lines)).filter(s => !s.keepAlways);
  for (let keep = movable.length - 1; keep >= 0; keep--) {
    /* 「留 keep 节」时真正被搬走的是 movable 里最早的 `movable.length - keep` 节（keepAlways 那些永远留下） */
    const drop = movable.slice(0, Math.max(0, movable.length - keep));
    if (!drop.length) break;
    const left = lines.length - drop.reduce((a, s) => a + s.lines.length, 0);
    if (left <= cap) return Math.max(1, keep);              /* 至少留 1 节，别把日志清空 */
  }
  return null;
}

module.exports = { splitSections, markKeepAlways, adviseKeep };
