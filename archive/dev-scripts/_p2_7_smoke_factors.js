/* 一次性（P2 #7 第 7 步）：拿**真实数据**逐个调用新模块搬过来的每个函数，
 * 目的是把"少 require 一个依赖"这类错在运行期撞出来（本轮 `round` 就是这么漏的）。
 * 用法：node archive/dev-scripts/_p2_7_smoke_factors.js
 */
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const PC = require(path.join(ROOT, "src", "core", "picks_core.js"));
const DATA = require(path.join(ROOT, "data_root.js")).DATA;

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.log("buildCtx 失败：" + ctx.error); process.exit(1); }
const code = (ctx.stocks && ctx.stocks[0] && ctx.stocks[0].code) || Object.keys(ctx.bars || {})[0];
const dayIdx = ctx.n - 1;
const out = [];
const run = (label, fn) => {
  try { const v = fn(); out.push([label, "ok", typeof v === "object" && v ? JSON.stringify(v).slice(0, 70) : String(v).slice(0, 70)]); }
  catch (e) { out.push([label, "抛！ " + e.message, ""]); }
};

run("charAt", () => PC.charAt(ctx.bars, code, dayIdx, 30));
run("extraFactors", () => PC.extraFactors(ctx, code, dayIdx));
run("factorIC(h=[3])", () => PC.factorIC(ctx, { horizons: [3] }));
run("compositeIC(h=[1], keys=2)", () => PC.compositeIC(ctx, { horizons: [1], keys: PC.EXTRA_FACTORS.slice(0, 2).map(f => f.key) }));
run("charCheck", () => {
  const ic = PC.factorIC(ctx, { horizons: [3] });
  const sc = { ok: true, keys: [], rows: [] };
  return PC.charCheck(ctx, { mainH: 3 }, ic, sc, { picks: [] });
});

console.log("ctx: n=" + ctx.n + " code=" + code + " stocks=" + ((ctx.stocks || []).length));
out.forEach(r => console.log("  " + (r[1] === "ok" ? "✓" : "✗") + " " + r[0] + " → " + r[1] + (r[2] ? " ｜ " + r[2] : "")));
process.exit(out.some(r => r[1] !== "ok") ? 1 : 0);
