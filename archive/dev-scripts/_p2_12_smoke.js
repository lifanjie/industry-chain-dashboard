/* 一次性（P2 #12 第 12 步）：拿**真实数据**把搬走的 7 个符号各调一次 —— 自由标识符 / 注入没接上
 * 都会当场炸出来。全部走 picks_core 的公开面（验"同名别名真的接上了"）。
 *
 * 用法：node archive/dev-scripts/_p2_12_smoke.js
 */
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const PC = require(path.join(ROOT, "src/core/picks_core.js"));

let fail = 0;
const ck = (name, fn) => {
  try { const v = fn(); console.log("✓ " + name + "  →  " + String(v).slice(0, 130)); }
  catch (e) { fail++; console.log("✗ " + name + "  →  " + e.message); }
};

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.log("✗ buildCtx：" + ctx.error); process.exit(1); }
const log = PC.loadLog(DATA);
const days = log.days || [];
console.log("ctx：n=" + ctx.n + " / stocks=" + ctx.stocks.length + " / 日志 " + days.length + " 日");

ck("trackOf({}) 缺省 short", () => PC.trackOf({}).key + " / listField=" + PC.trackOf({}).listField);
ck("trackOf({track:'nope'}) 未知轨道回退并标 fallback", () => JSON.stringify(PC.trackOf({ track: "nope" }).fallbackFrom));
ck("listFieldOf({})", () => PC.listFieldOf({}));
ck("listDays(days,{listField:'picks'})", () => {
  const r = PC.listDays(days, { listField: "picks" });
  return "可测量 " + r.days.length + " / 总 " + r.total + " / 未测 " + r.unmeasured;
});
ck("listDays(...,'picksMid')（老日志缺字段 ⇒ 既不算入选也不算缺席）", () => {
  const r = PC.listDays(days, { listField: "picksMid" });
  return "可测量 " + r.days.length + " / 总 " + r.total + " / 未测 " + r.unmeasured;
});
ck("streaks(days,{listField:'picks'})", () => {
  const rows = PC.streaks(days, { listField: "picks", track: "short" });
  return rows.length + " 行 / 在榜 " + rows.filter(r => r.isCurrent).length;
});
ck("verify(days, ctx, {horizons:[1,3,5]})", () => {
  const v = PC.verify(days, ctx, { horizons: [1, 3, 5], listField: "picks" });
  return "sample=" + JSON.stringify(v.sample).slice(0, 60) + " / 桶 " + Object.keys(v.buckets).join(",");
});
ck("trackMetaOf('short') / ('mid')", () => {
  const a = PC.trackMetaOf("short"), b = PC.trackMetaOf("mid");
  return a.label + "(" + a.hold.maxDays + "日/" + a.hold.maExit + ") / " + b.label + "(" + b.hold.maxDays + "日)";
});
ck("trackPack(days, ctx, 'short')（单轨完整读数）", () => {
  const t = PC.trackPack(days, ctx, "short", {});
  return "在榜 " + t.streak.length + " / 徽章 " + Object.keys(t.badges).length +
    " / statDays=" + t.statDays + " / 验证桶 " + Object.keys(t.verify.buckets || {}).join(",") +
    " / 权重和 " + t.portfolio.weightSum;
});
ck("trackPack(..., 'mid')（中线轨道）", () => {
  const t = PC.trackPack(days, ctx, "mid", {});
  return "在榜 " + t.streak.length + " / todayMissing=" + t.todayMissing + " / 权重和 " + t.portfolio.weightSum;
});
ck("未 init 的新实例按预期抛错（picks_track）", () => {
  const p = require.resolve(path.join(ROOT, "src/core/picks_track.js"));
  const saved = require.cache[p]; delete require.cache[p];
  let msg = null;
  try { require(p).init(); } catch (e) { msg = e.message; }
  if (saved) require.cache[p] = saved;
  if (!msg) throw new Error("应该抛错却没抛");
  return msg.slice(0, 80);
});

console.log(fail ? "\n✗ 失败 " + fail + " 项" : "\n✓ 全部通过（7 个符号 + 4 项附加）");
process.exit(fail ? 1 : 0);
