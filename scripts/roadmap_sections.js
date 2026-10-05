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
  const all = markKeepAlways(splitSections(lines));
  const movable = all.filter(s => !s.keepAlways);
  for (let keep = movable.length - 1; keep >= 0; keep--) {
    /* ★ N382：要搬走的=按**同一个** `sectionsByKeep()`（CLI 也用这条）算出来的那批 —— 两边口径必须一致 */
    const drop = sectionsByKeep(all, keep);
    if (!drop.length) break;
    const left = lines.length - drop.reduce((a, s) => a + s.lines.length, 0);
    if (left <= cap) return Math.max(1, keep);              /* 至少留 1 节，别把日志清空 */
  }
  return null;
}

/** ★ N382：**`--keep=N` 该搬哪些节**的**唯一实现**（归档器与门共用这一条）。
 *   `N` 数的是**搬得动的**节 —— 文件开头那些 `keepAlways` 的"结论先行/摘要"节**不占名额**
 *   （它们永远留下，拿它们去抵 N 只会让命令"一节都搬不动"）。
 *   ⚠ 旧写法 `sections.slice(0, sections.length - N)` 数的是**全部**节 ⇒ 与 `adviseKeep()` 差一个
 *   `keepAlways` 的个数：2026-10-03 实测主文件 1499 行 / 31 节，门建议 `--keep=28`/`--keep=29` **两次都是空转**
 *   （印「没有需要归档的节」），而 `--keep=24` 真搬 6 节、1499 → 1367 行。
 *   ★ **方向（2026-10-05 修 N382 的残留 —— 它才是"刚写的那节被搬走"的根因）**：
 *   主文件是**"最新在前"**（每轮把新节 prepend 到顶部）⇒ `mv[0]` = **最新**、`mv[mv.length-1]` = **最老**。
 *   而"保留最近 N 节"= **留下头部那 N 节**、把**尾部（最老的）**搬走。
 *   旧写法 `mv.slice(0, mv.length - N)` 返回的正是**头部**，再被调用方当成"要搬的"⇒
 *   **把刚写的那一节搬进归档区、把最老的留在主文件**，与文档纪律（主文件只留最近若干节）**正好相反**。
 *   ⚠ 它长期没暴露：早前测试的合成主文件把**最老**那节放在**头部**（与线上相反），
 *   且 2026-10-04 归档时"没有比现有节更新的一节"（这时切头/切尾恰好同解）。
 *   实测现状：`--keep=33` 说"将归档 1 节"，而那 1 节是**最新**的 §六百四十五。
 *   @returns {object[]} 要搬走的节（**最老的若干节**；调用方再去 `keepAlways` 兜一道） */
function sectionsByKeep(sections, keep) {
  const mv = (sections || []).filter(s => !s.keepAlways);
  const n = Number(keep) || 0;
  if (!(n > 0)) return mv.slice();          /* keep 为 0/负/NaN ⇒ 全搬（调用方只有在 KEEP 为真时才走这条） */
  if (n >= mv.length) return [];            /* 留满/留多 ⇒ 一节都不搬 */
  /* ★ 切**尾部**：留下头部那 N 节（最新），把 mv[n..]（最老）交出去归档 */
  return mv.slice(n);
}

module.exports = { splitSections, markKeepAlways, adviseKeep, sectionsByKeep };
