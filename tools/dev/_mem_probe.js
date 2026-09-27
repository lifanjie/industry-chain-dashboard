const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* 一次性实测（**只读**）：picks 的面板/ctx 各占多少内存。
 * 用途：改 `picks_core.js` 的面板或缓存之前，先量基线，别凭感觉优化。
 *
 *   node --max-old-space-size=8192 _mem_probe.js
 *
 * 口径说明：
 *   · 面板大小用 `v8.serialize` 量**深拷贝字节数**（比 JSON 准，也不怕循环引用）；
 *     它是"这块数据如果落盘要多少字节"，与堆里实际占用同量级（实测 ×1.1 上下）。
 *   · `ctx` 量不了（带函数，serialize 会抛）—— 所以只报堆差值。
 *   · 面板缓存现在是 `Map + LRU 上限`（`CFG.PANEL_CACHE_MAX`，默认 2 份）：
 *     这里手工按 buildPack 同款开缓存，看"不同变体会不会互相淘汰"。
 */
"use strict";
const v8 = require("v8");
const path = require("path");
const DIR = path.resolve(__dirname, "../..");
const MB = x => Math.round(x / 1048576);
const used = () => process.memoryUsage().heapUsed;
function note(tag) {
  const mu = process.memoryUsage();
  console.log("[mem] " + String(MB(mu.heapUsed)).padStart(5) + "MB(rss " +
    String(MB(mu.rss)).padStart(5) + ")  " + tag);
}
function sz(o) { try { return v8.serialize(o).length; } catch (e) { return -1; } }
function panelBytes(map) {
  let b = 0;
  map.forEach(v => { const s = sz(v); if (s > 0) b += s; });
  return b;
}

const PC = require(path.join(DIR, "src", "core", "picks_core.js"));
const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error("ctx 失败：" + ctx.error); process.exit(1); }
note("ctx 就绪（n=" + ctx.n + "，池 " + ctx.stocks.length + "，缓存上限 " + PC.CFG.PANEL_CACHE_MAX + " 份）");

/* buildPack 同款：面板缓存挂 ctx 上，离开即清空 */
ctx._panelCache = new Map();
const VARIANTS = [
  ["auto/short/[1,3,5]", {}],
  ["legacy/[1,3,5]", { legacy: true }],
  ["swing/[5,10,20]", { profile: "swing" }],
  ["ic/[1,3,5,10,20]", { horizons: [1, 3, 5, 10, 20] }],
  ["screen/[1,3,5]", { horizons: [1, 3, 5] }],
  ["promote/[1,3,5,20]", { horizons: [1, 3, 5, 20] }]
];
VARIANTS.forEach(function (v) {
  const t = Date.now();
  const before = ctx._panelCache.size;
  const keysBefore = Array.from(ctx._panelCache.keys());
  const d = PC.panelDays(ctx, Object.assign({}, v[1]));
  const b = sz(d);
  const size = ctx._panelCache.size;
  /* 命中判据：这次调用结束后，缓存里的键集合与调用前**完全相同**（既没新增也没换人）。
   * 只看 size 会误判 —— 满了以后"新算一份 + 淘汰一份"size 也不变。 */
  const keysAfter = Array.from(ctx._panelCache.keys());
  const hit = keysBefore.length === keysAfter.length && keysBefore.every((k, i) => k === keysAfter[i]);
  console.log("[panel] " + v[0].padEnd(22) + String((d.days || []).length).padStart(4) + " 天  " +
    String(MB(b)).padStart(4) + "MB  " + ((Date.now() - t) / 1000).toFixed(1) + "s  缓存 " +
    before + " → " + size + " 份 ≈ " + MB(panelBytes(ctx._panelCache)) + "MB" +
    (hit ? "  ← 命中（未新算）" : ""));
  note("after " + v[0]);
});
const days0 = ctx._panelCache.size ? ctx._panelCache.get(ctx._panelCache.keys().next().value) : null;
if (days0) {
  const rows = days0.days.reduce((s, d) => s + d.rows.length, 0);
  const r0 = days0.days[Math.min(10, days0.days.length - 1)].rows[0];
  console.log("[panel] " + days0.days.length + " 天 × 约 " + Math.round(rows / days0.days.length) +
    " 行/天（共 " + rows + " 行）");
  console.log("[row] " + Object.keys(r0).length + " 个字段，单行 serialize " + sz(r0) + "B");
}
ctx._panelCache = null;
note("缓存已释放");
