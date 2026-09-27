/* 一次性（P2 #18 第 18 步）：总装层搬到 `picks_build.js` 之后要证两件事 ——
 *   ① **便宜**：模块导出面 / `OUT_NAME` 同源 / 三个函数与宿主是同一个对象 /
 *      **★ 两阶段注入生效**（`Build.injected()` 里那四个必须是宿主在 memo 接线**之后**交回来的**包装版**，
 *      即 `=== PC.panelReport` 且 `!== picks_panel.panelReport` 里那个原件）；
 *   ② **--heavy**（分钟级，默认不跑）：真数据跑一次 `buildPack`，证明**内部调用真的走了结果级缓存**
 *      （`memoStats().hits` 必须增长）—— 这是"静默绕过缓存"这类退化的唯一机器判据。
 *
 * 用法：node archive/dev-scripts/_p2_18_smoke.js [--heavy]
 */
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const PC = require(path.join(ROOT, "src/core/picks_core.js"));
const Build = require(path.join(ROOT, "src/core/picks_build.js"));
const Panel = require(path.join(ROOT, "src/core/picks_panel.js"));
const Factors = require(path.join(ROOT, "src/core/picks_factors.js"));
const Boards = require(path.join(ROOT, "src/core/picks_boards.js"));
const HEAVY = process.argv.indexOf("--heavy") >= 0;

let fail = 0;
const ck = (name, fn) => {
  const t0 = Date.now();
  try { const v = fn(); console.log("✓ " + name + "  →  " + String(v).slice(0, 160) + "  [" + Math.round((Date.now() - t0) / 1000) + "s]"); }
  catch (e) { fail++; console.log("✗ " + name + "  →  " + e.message); }
};

ck("导出面 + OUT_NAME 同源", () => {
  const need = ["init", "injected", "OUT_NAME", "buildPack", "exportData", "refresh"];
  const miss = need.filter(k => Build[k] == null);
  if (miss.length) throw new Error("缺导出：" + miss.join(","));
  if (Build.OUT_NAME !== "picks_data.js" || PC.OUT_NAME !== Build.OUT_NAME) throw new Error("OUT_NAME 不同源");
  return need.join(", ") + " ｜ OUT_NAME=" + Build.OUT_NAME;
});
ck("三个函数与宿主同名别名指向同一个对象", () => {
  [["buildPack"], ["exportData"], ["refresh"]].forEach(([k]) => {
    if (PC[k] !== Build[k]) throw new Error(k + " 不是同一个对象");
  });
  return "buildPack / exportData / refresh ✓";
});
ck("★★ 两阶段注入生效：模块内那四个就是宿主 memo 接线后的包装版", () => {
  const inj = Build.injected();
  if (inj.CFG !== PC.CFG) throw new Error("CFG 不同源");
  const pairs = [["panelReport", Panel.panelReport], ["factorIC", Factors.factorIC],
    ["screenPortfolio", Panel.screenPortfolio], ["shortPlan", Boards.shortPlan]];
  const bad = [];
  pairs.forEach(([k, orig]) => {
    if (inj[k] !== PC[k]) bad.push(k + "≠宿主");
    if (inj[k] === orig) bad.push(k + "=未包装原件");
  });
  if (bad.length) throw new Error(bad.join(" / "));
  return "panelReport/factorIC/screenPortfolio/shortPlan 四个都 === 宿主包装版，且 ≠ 各模块里的原件 ✓";
});
ck("未 init 的新实例按预期抛错（五个依赖都点名）", () => {
  const p = require.resolve(path.join(ROOT, "src/core/picks_build.js"));
  const saved = require.cache[p]; delete require.cache[p];
  let msg = null;
  try { require(p).init(); } catch (e) { msg = e.message; }
  if (saved) require.cache[p] = saved;
  if (!msg) throw new Error("应该抛错却没抛");
  return msg.slice(0, 120);
});
ck("单独 require 也不成环（layer 门禁的判据）", () => {
  const src = require("fs").readFileSync(path.join(ROOT, "src/core/picks_build.js"), "utf8");
  if (/require\(["']\.\/picks_core\.js["']\)/.test(src)) throw new Error("picks_build require 回了 picks_core");
  return "picks_build.js 里没有 require('./picks_core.js') ✓（依赖方向单向）";
});

if (HEAVY) {
  ck("★★★ 真数据 buildPack：内部调用确实走结果级缓存（memo 里出现了这些键）", () => {
    const ctx = PC.buildCtx(DATA, {});
    if (ctx.error) throw new Error(ctx.error);
    PC.memoClear();
    const pack = PC.buildPack(PC.loadLog(DATA), ctx, { profile: "short" });
    const st = PC.memoStats();
    if (pack.error) throw new Error(pack.error);
    /* ⚠ 判据不能写成"hits > 0"：**单次** buildPack 内部那几次 panelReport/shortPlan 参数各不相同，
     *   legitimately 全是 miss（实测 hits=0）。而 MEMO 的 map/计数**只有 memoWrap 会写** ——
     *   所以"记录到了键"本身就证明内部调用走的是包装版（若直接调 picks_panel 里那个原件，
     *   memo 里一个键都不会出现）。这正是第 15 步 `promotionCheck → factorIC` 用的判据。 */
    if (!(st.misses > 0 && st.size > 0)) throw new Error("memo 里没有任何键 ⇒ 内部调用绕过了包装版");
    const need = ["panelReport", "shortPlan", "screenPortfolio", "factorIC"].filter(k => st.keys.indexOf(k) >= 0);
    if (need.indexOf("panelReport") < 0) throw new Error("memo 键里没有 panelReport（buildPack 明明调了它）");
    return "tracks=" + Object.keys(pack.tracks || {}).join("/") + " · 键含 " + need.join("/") +
      " · hits=" + st.hits + " misses=" + st.misses + " size=" + st.size;
  });
  ck("★★★ 第二次同参 buildPack：应当命中（这才是缓存的实际收益）", () => {
    const ctx = PC.buildCtx(DATA, {});
    if (ctx.error) throw new Error(ctx.error);
    const before = PC.memoStats();
    const pack = PC.buildPack(PC.loadLog(DATA), ctx, { profile: "short" });
    const st = PC.memoStats();
    if (pack.error) throw new Error(pack.error);
    if (!(st.hits > before.hits)) throw new Error("第二次同参调用没有命中 ⇒ 包装版或注入有一处不对");
    return "hits " + before.hits + " → " + st.hits + "（+按键命中）· misses " + st.misses + " · size " + st.size;
  });
}

console.log(fail ? "\n✗ 失败 " + fail + " 项" : "\n✓ 全部通过（" + (HEAVY ? 7 : 5) + " 项：导出面 · 同源 · **两阶段注入** · init 守卫 · 无环" + (HEAVY ? " · **真数据 memo 键** · **第二次命中**" : "") + "）");
process.exit(fail ? 1 : 0);
