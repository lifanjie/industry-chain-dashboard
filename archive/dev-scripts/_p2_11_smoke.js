/* 一次性（P2 #11 第 11 步）：拿**真实数据**把搬走的 7 个符号各调一次 —— 自由标识符 / 注入没接上
 * 都会当场炸出来。未导出的内部符号（sizeBandsOf/diffSmallBig/INDEX_NAME/round2）直接从新模块取，
 * 其余走 picks_core 的公开面（验"同名别名真的接上了"）。
 *
 * 用法：node archive/dev-scripts/_p2_11_smoke.js
 */
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const PC = require(path.join(ROOT, "src/core/picks_core.js"));
const Env = require(path.join(ROOT, "src/core/picks_env.js"));
const Stats = require(path.join(ROOT, "src/core/picks_stats.js"));

let fail = 0;
const ck = (name, fn) => {
  try { const v = fn(); console.log("✓ " + name + "  →  " + String(v).slice(0, 120)); }
  catch (e) { fail++; console.log("✗ " + name + "  →  " + e.message); }
};

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.log("✗ buildCtx：" + ctx.error); process.exit(1); }
const last = ctx.n - 1;
console.log("ctx：n=" + ctx.n + " / stocks=" + ctx.stocks.length);

ck("marketRegime(DATA, ctx)（量能状态，读 data/history/*.json）", () => {
  const r = PC.marketRegime(DATA, ctx, {});
  return r.error || ("state=" + r.state + " trendRatio=" + r.trendRatio + " amountDays=" + r.amountDays + " volDays=" + r.volDays);
});
ck("marketRegime 不带 ctx（走注入的 buildCtx 兜底）", () => {
  const r = PC.marketRegime(DATA, null, {});
  return r.error || ("state=" + r.state + "（自建 ctx 成功）");
});
ck("breadthAt(ctx, 最后一天)", () => {
  const b = PC.breadthAt(ctx, last, {});
  return "dnShare=" + b.dnShare + " n=" + b.n + " / " + String(b.verdict).slice(0, 40);
});
ck("sizeBandsOf(真实 capRows)", () => {
  const rows = ctx.stocks.slice(0, 40).map(s => ({ code: s.code, fcap: (ctx.snap && ctx.snap.stocks[s.code] || {}).fcap }));
  const r = Env.sizeBandsOf(rows, null);
  return Object.keys(r).map(k => k + "=" + (Array.isArray(r[k]) ? r[k].length : r[k])).join(" ");
});
ck("diffSmallBig({小盘,大盘})", () => Env.diffSmallBig({ 小盘: 0.5, 大盘: -0.25 }));
ck("INDEX_NAME 表", () => Object.keys(Env.INDEX_NAME).join("/"));
ck("indexContextAt(ctx, 最后一天)", () => {
  const r = PC.indexContextAt(ctx, last);
  return JSON.stringify(r).slice(0, 110);
});
ck("round2（已并进 picks_stats）+ 宿主别名生效（scoreAt.scoreRaw 走的就是它）", () => {
  const code = ctx.stocks[0].code;
  const m = PC.scoreAt(ctx, code, last, {});
  return "Stats.round2(1.2345)=" + Stats.round2(1.2345) + " / null→" + Stats.round2(null) +
    " / scoreAt.scoreRaw=" + m.scoreRaw + "（非取整工具时会是长小数）";
});
ck("未 init 的新实例按预期抛错（picks_env）", () => {
  const p = require.resolve(path.join(ROOT, "src/core/picks_env.js"));
  const saved = require.cache[p]; delete require.cache[p];
  let msg = null;
  try { require(p).init(); } catch (e) { msg = e.message; }
  if (saved) require.cache[p] = saved;
  if (!msg) throw new Error("应该抛错却没抛");
  return msg.slice(0, 90);
});
ck("picks_env.init 逐个校验（只给 CFG 也抛）", () => {
  const p = require.resolve(path.join(ROOT, "src/core/picks_env.js"));
  const saved = require.cache[p]; delete require.cache[p];
  let msg = null;
  try { require(p).init({ CFG: PC.CFG }); } catch (e) { msg = e.message; }
  if (saved) require.cache[p] = saved;
  if (!msg) throw new Error("应该抛错却没抛");
  return msg.slice(0, 90);
});

console.log(fail ? "\n✗ 失败 " + fail + " 项" : "\n✓ 全部通过（7 个符号 + 3 项附加）");
process.exit(fail ? 1 : 0);
