/* 一次性（P2 #8 第 8 步）：拿**真实数据**把搬走的四个方案函数各调一次 ——
 * 目的：把"少 require 一个依赖 / 注入漏一个"这类错在运行期撞出来（第 7 步的 `round` 就是这么漏的）。
 * 用法：node --max-old-space-size=4096 archive/dev-scripts/_p2_8_smoke_plans.js
 */
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const PC = require(path.join(ROOT, "src", "core", "picks_core.js"));
const Plans = require(path.join(ROOT, "src", "core", "picks_plans.js"));
const DATA = require(path.join(ROOT, "data_root.js")).DATA;

const out = [];
const run = (label, fn) => {
  try { const v = fn(); out.push([label, "ok", typeof v === "object" && v ? JSON.stringify(v).slice(0, 90) : String(v).slice(0, 90)]); }
  catch (e) { out.push([label, "抛！ " + e.message, ""]); }
};

/* ① 注入契约：模块**没有**被 init 过的新实例必须拒绝服务（用 vm 拿一份干净实例，避免污染单例） */
const vm = require("vm");
const fctx = { module: { exports: {} }, exports: {}, console: console };
fctx.require = p => require(p.charAt(0) === "." ? path.join(ROOT, "src", "core", p) : p);
vm.runInNewContext(require("fs").readFileSync(path.join(ROOT, "src/core/picks_plans.js"), "utf8"), fctx, { filename: "picks_plans.js" });
run("未 init 就 init 校验（应当抛）", () => { try { fctx.module.exports.init({}); return "没抛！"; } catch (e) { return "✓ 抛：" + e.message.slice(0, 40); } });

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.log("buildCtx 失败：" + ctx.error); process.exit(1); }
console.log("ctx: n=" + ctx.n + " stocks=" + ((ctx.stocks || []).length));

/* ② 真实数据调用（参数按各函数的签名给：三个 (ctx, opts) + 一个 (cost, A)） */
run("costPlan(ctx,{})", () => Plans.costPlan(ctx, {}));
run("stickyPlan(ctx,{})", () => Plans.stickyPlan(ctx, {}));
run("capPlan(ctx,{})", () => Plans.capPlan(ctx, {}));
/* shortHoldGate(cost, A)：A 从 panelReport 的产物里取（若取不到就给最小形状） */
run("shortHoldGate(cost,A)", () => {
  const A = Plans.costPlan(ctx, {});
  const cost = (A && (A.roundTripCostPct != null ? A.roundTripCostPct : A.cost)) || 0.3;
  return Plans.shortHoldGate(cost, A && A.buckets ? A.buckets : {});
});

out.forEach(r => console.log("  " + (r[1] === "ok" ? "✓" : "✗") + " " + r[0] + " → " + r[1] + (r[2] ? " ｜ " + r[2] : "")));
const bad = out.filter(r => !(r[1] === "ok" || r[1].startsWith("✓")));
process.exit(bad.length ? 1 : 0);
