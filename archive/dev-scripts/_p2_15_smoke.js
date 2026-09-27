/* 一次性（P2 #15 第 15 步）：拿**真实数据**把搬走的符号各调一次，并验证两件事：
 *   ① `buildCtx` 并进 `picks_load.js` 之后仍然装配出正确的 ctx（它是全项目最中心的一个入口）；
 *   ② **`factorIC` 的两阶段注入真的生效**（`promotionCheck` 内部会调它，必须走宿主那个 memoWrap 包装版）。
 *
 * ⚠ 很重（`panelReport` ≈1–2 分钟、`promotionCheck`/`screenPortfolio` 各数十秒）—— 请后台跑。
 * 用法：node archive/dev-scripts/_p2_15_smoke.js
 */
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const PC = require(path.join(ROOT, "src/core/picks_core.js"));
const Panel = require(path.join(ROOT, "src/core/picks_panel.js"));
const Load = require(path.join(ROOT, "src/core/picks_load.js"));
const Factors = require(path.join(ROOT, "src/core/picks_factors.js"));

let fail = 0;
const ck = (name, fn) => {
  const t0 = Date.now();
  try { const v = fn(); console.log("✓ " + name + "  →  " + String(v).slice(0, 130) + "  [" + Math.round((Date.now() - t0) / 1000) + "s]"); }
  catch (e) { fail++; console.log("✗ " + name + "  →  " + e.message); }
};

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.log("✗ buildCtx：" + ctx.error); process.exit(1); }
console.log("ctx：n=" + ctx.n + " / stocks=" + ctx.stocks.length + " / 来源 " + (ctx.meta && ctx.meta.source));

ck("buildCtx 由 picks_load 提供（别名同源）", () => String(PC.buildCtx === Load.buildCtx));
ck("buildCtx 的 ctx 结构完整", () => {
  const keys = ["bars", "meta", "stocks", "segOf", "lastClose", "snap", "n", "dayIdxOfDate", "ymdOf", "flowIn"];
  const missing = keys.filter(k => ctx[k] === undefined);
  if (missing.length) throw new Error("缺字段：" + missing.join(","));
  return keys.length + " 个关键字段齐全 / 存档台账 " + (ctx.flowHist ? "有" : "无");
});
ck("SPLIT_H / SPLIT_DEFS / SPLIT_GROUPS（面板口径唯一来源）", () => JSON.stringify(Panel.SPLIT_H) + " / " +
  Panel.SPLIT_DEFS.map(d => d.key + ":" + d.top).join(",") + " / " + Panel.SPLIT_GROUPS.join(","));
ck("winNetOf(合成)", () => Panel.winNetOf([{ e3: 0.01 }, { e3: -0.02 }, { e3: 0.03 }], 0.3));
ck("panelReport(ctx, {halves:true, raw:true})（两假设拆分面板）", () => {
  const p = PC.panelReport(ctx, { profile: "short", halves: true, raw: true });
  return p.error ? ("✗ " + p.error) : ("面板 block=" + Object.keys(p.panel || {}).length + " / raw " +
    (p.raw || []).length + " 日 / 键 " + Object.keys(p).slice(0, 7).join(","));
});
ck("screenPortfolio(ctx, {horizons:[3]})（组合筛查）", () => {
  const s = PC.screenPortfolio(ctx, { horizons: [3] });
  return s.error ? ("✗ " + s.error) : ("键 " + Object.keys(s).slice(0, 6).join(","));
});
ck("★★ factorIC 两阶段注入生效：模块内的就是宿主那个包装版", () => {
  const injected = Panel.injected();
  if (injected.factorIC !== PC.factorIC) throw new Error("模块内的 factorIC 不是宿主包装版 ⇒ 补注没生效");
  if (PC.factorIC === Factors.factorIC) throw new Error("宿主的 factorIC 竟然是未包装的 ⇒ memoWrap 没生效");
  return "Panel.injected().factorIC === PC.factorIC ✓ 且 !== picks_factors 里那个 ✓";
});
ck("promotionCheck(ctx)（晋级检验；内部会调 factorIC）", () => {
  PC.memoClear();
  const r = PC.promotionCheck(ctx, { horizons: [3] });
  const keys = PC.memoStats().keys;
  return (r.error ? ("✗ " + r.error) : ("rows " + (r.rows || []).length + " / byHorizon " +
    Object.keys(r.byHorizon || {}).join(","))) +
    " / memo keys 含 factorIC=" + (keys.indexOf("factorIC") >= 0) + "（含 = 说明内部调用走了包装版）";
});
ck("未 init 的新实例按预期抛错（picks_panel）", () => {
  const p = require.resolve(path.join(ROOT, "src/core/picks_panel.js"));
  const saved = require.cache[p]; delete require.cache[p];
  let msg = null;
  try { require(p).init(); } catch (e) { msg = e.message; }
  if (saved) require.cache[p] = saved;
  if (!msg) throw new Error("应该抛错却没抛");
  return msg.slice(0, 90);
});
ck("未 init 的新实例按预期抛错（picks_load，两个依赖都点名）", () => {
  const p = require.resolve(path.join(ROOT, "src/core/picks_load.js"));
  const saved = require.cache[p]; delete require.cache[p];
  let msg = null;
  try { require(p).init(); } catch (e) { msg = e.message; }
  if (saved) require.cache[p] = saved;
  if (!msg) throw new Error("应该抛错却没抛");
  return msg.slice(0, 90);
});

console.log(fail ? "\n✗ 失败 " + fail + " 项" : "\n✓ 全部通过（7 个符号/入口 + 4 项附加，含 factorIC 两阶段注入的定量判据）");
process.exit(fail ? 1 : 0);
