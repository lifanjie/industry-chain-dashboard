/* 一次性（P2 #9 第 9 步）：拿**真实数据**把搬走的 15 个符号各调一次 —— 自由标识符 / 注入没接上
 * 都会当场炸出来（比读拆分报告可靠）。三个未导出的内部函数（restampAgo/verifyOut/limitOf）
 * 直接从新模块取，其余走 picks_core 的公开面（验"同名别名真的接上了"）。
 *
 * 用法：node archive/dev-scripts/_p2_9_smoke.js
 */
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const PC = require(path.join(ROOT, "src/core/picks_core.js"));
const Tools = require(path.join(ROOT, "src/core/picks_tools.js"));
const Admit = require(path.join(ROOT, "src/core/picks_admit.js"));

let fail = 0;
const ck = (name, fn) => {
  try { const v = fn(); console.log("✓ " + name + "  →  " + String(v).slice(0, 110)); }
  catch (e) { fail++; console.log("✗ " + name + "  →  " + e.message); }
};

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.log("✗ buildCtx：" + ctx.error); process.exit(1); }
const n = ctx.n, last = n - 1;
console.log("ctx：n=" + n + " / stocks=" + ctx.stocks.length);

ck("indexPrimaryFor(ctx)", () => JSON.stringify(PC.indexPrimaryFor(ctx)));
ck("flowInSet(index)", () => {
  const idx = (ctx.flowHist && ctx.flowHist.index) || [];
  return "index 天=" + idx.length + " / 命中 " + Object.keys(PC.flowInSet(idx)).length + " 只";
});
ck("limitOf(300001)=20 / limitOf(600000)=10", () => Admit.limitOf("300001") + " / " + Admit.limitOf("600000"));
ck("segFor(ctx, 最后一个面板日)", () => Object.keys(PC.segFor(ctx, last)).length + " 个环节");
ck("chainFamilyOf('半导体/设备')", () => PC.chainFamilyOf("半导体/设备"));
ck("autoRoute('放量')", () => PC.autoRoute("放量"));

const code = ctx.stocks[0].code;
const m = PC.scoreAt(ctx, code, last, {});
ck("scoreAt(真实股) 有分数", () => code + " score=" + (m && m.score));
ck("midAdmission(ctx, m, last)", () => JSON.stringify(PC.midAdmission(ctx, m, last)).slice(0, 100));
ck("gatesOf(m) 走的是 limitOf 别名", () => JSON.stringify(PC.gatesOf(m, { live: false })).slice(0, 90));
ck("suggestWeights(5 只, ctx, last)", () => {
  const rows = ctx.stocks.slice(0, 5).map(s => ({ code: s.code, seg: s.seg }));
  const w = PC.suggestWeights(rows, ctx, last);
  return JSON.stringify(w) + " 合计=" + w.reduce((a, x) => a + x, 0).toFixed(1) + "%";
});
ck("wfStats(合成序列, H=3)", () => {
  const series = [0, 1, 2, 3].map(i => ({ di: i, vals: [0.01 * i, 0.02, -0.01], exc: 0.005 * i }));
  return JSON.stringify(PC.wfStats(series, 3, 2));
});
ck("verifyOut(合成 verify 输出)", () => JSON.stringify(Tools.verifyOut({
  sample: { maturedDays: 3 },
  buckets: { all: { 1: { n: 3, mean: 0.01234, median: 0.01, win: 0.6667, mae: 0.02, verdict: "成立" } } },
  flow: { in: { 1: { n: 2, mean: -0.005, win: 0.5, verdict: "未过" } } }
})));
ck("buildText(最小 pack)", () => {
  const txt = PC.buildText({ meta: { gen: "2026-09-26T00:00:00+08:00", rule: "v2", top: 10, logDays: 1, barsLast: "20260924", tracks: [] }, trackOverlap: {} });
  return txt.split("\n").length + " 行 / 含 const PICKS = " + (txt.indexOf("const PICKS = ") >= 0);
});
ck("gateReasonText(门槛失败)", () => PC.gateReasonText({ pass: false, fails: ["质量非 A/B", "科创板688/689"], failCls: ["mid", "perm"] }));
ck("restampAgo(合成 days, ctx)", () => {
  const days = [{ date: "20260924", picks: [{ code: code, ago: 99 }], picksMid: [] }];
  const changed = Tools.restampAgo(days, ctx);
  return "改动 " + changed + " 处 → ago=" + days[0].picks[0].ago;
});
ck("gcPoint('smoke')（无 --expose-gc 时是空操作）", () => PC.gcPoint("smoke"));
ck("gcStats()", () => JSON.stringify(PC.gcStats()));
ck("未 init 的新实例按预期抛错（清 require 缓存另取一份）", () => {
  const p = require.resolve(path.join(ROOT, "src/core/picks_tools.js"));
  delete require.cache[p];
  const fresh = require(p);
  try { fresh.init({}); } catch (e) { return "✓ " + e.message.slice(0, 70); }
  throw new Error("应该抛错却没抛");
});

console.log(fail ? "\n✗ 失败 " + fail + " 项" : "\n✓ 全部通过（15 个符号 + 3 项附加）");
process.exit(fail ? 1 : 0);
