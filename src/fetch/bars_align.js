/* bars_align.js — R75：长历史日历对齐重排（从 bars_fetch.js 拆出，避免热点文件加长；与 academic_long_bars_build.js R74 同口径）
 *
 * pack() 产出的仍是"该股最后 n 行按位"（n = cal.length = LONG_C）；alignToCalendar 用每只的 _d（行日期）把值落到日历下标 i 上：
 *   _d 与数组的对齐关系：pack 对不足 n 行的股票左补 null/0 → 数组下标 j = (n - _d.length) + k。
 * 停牌/缺行日 c/o/h/l=null、v=0（不再把后面的行前移）。无 _d 的旧缓存合并条目无法按日期落位 → 保持原样并计数。
 * 输入 result[c] 形状：{ c:[], v:[], o:[], h:[], l:[], y0, last, _d:[日期...] }（就地改写 c/v/o/h/l，其它字段不动）。
 */
"use strict";

function alignToCalendar(result, codes, cal) {
  const n = cal.length;
  const calIdx = {};
  cal.forEach((d, i) => { if (calIdx[d] === undefined) calIdx[d] = i; });
  let aligned = 0, unaligned = 0;
  for (const c of codes) {
    const b = result[c];
    if (!b || !Array.isArray(b._d) || !b._d.length) { unaligned++; continue; }
    const off = n - b._d.length;
    const nc = new Array(n).fill(null), no = new Array(n).fill(null), nh = new Array(n).fill(null), nl = new Array(n).fill(null), nv = new Array(n).fill(0);
    const o0 = b.o || [], h0 = b.h || [], l0 = b.l || [];
    for (let k = 0; k < b._d.length; k++) {
      const i = calIdx[String(b._d[k]).slice(0, 10)];
      if (i === undefined) continue;
      const j = off + k;
      if (j < 0 || j >= n) continue;
      nc[i] = b.c[j];
      nv[i] = b.v && b.v[j] != null ? b.v[j] : 0;
      no[i] = o0[j] === undefined ? null : o0[j];
      nh[i] = h0[j] === undefined ? null : h0[j];
      nl[i] = l0[j] === undefined ? null : l0[j];
    }
    b.c = nc; b.v = nv; b.o = no; b.h = nh; b.l = nl; aligned++;
  }
  return { aligned, unaligned };
}

module.exports = { alignToCalendar };
