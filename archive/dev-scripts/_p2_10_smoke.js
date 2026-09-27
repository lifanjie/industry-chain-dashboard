/* 一次性（P2 #10 第 10 步）：拿**真实数据**把搬走的 14 个符号各调一次 —— 自由标识符 / 注入没接上
 * 都会当场炸出来（比读拆分报告可靠）。未导出的内部函数（loadFlowHist/loadSnap/loadFin/loadChar/passes）
 * 直接从新模块取，其余走 picks_core 的公开面（验"同名别名真的接上了"）。
 *
 * 用法：node archive/dev-scripts/_p2_10_smoke.js
 */
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const PC = require(path.join(ROOT, "src/core/picks_core.js"));
const Load = require(path.join(ROOT, "src/core/picks_load.js"));
const Gates = require(path.join(ROOT, "src/core/picks_gates.js"));

let fail = 0;
const ck = (name, fn) => {
  try { const v = fn(); console.log("✓ " + name + "  →  " + String(v).slice(0, 120)); }
  catch (e) { fail++; console.log("✗ " + name + "  →  " + e.message); }
};

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.log("✗ buildCtx：" + ctx.error); process.exit(1); }
const last = ctx.n - 1, code = ctx.stocks[0].code;
console.log("ctx：n=" + ctx.n + " / stocks=" + ctx.stocks.length + " / 长历史=" + (ctx.meta && ctx.meta.long !== false));

ck("loadBars(DATA)", () => { const L = PC.loadBars(DATA); return L.source + " long=" + L.long + " 根数=" + (L.bars ? L.bars[code].c.length : "-"); });
ck("loadStocks(DATA)", () => PC.loadStocks(DATA).length + " 只（含 preset 字段：" + (PC.loadStocks(DATA)[0].preset || "-") + "）");
ck("loadGrades(DATA)", () => JSON.stringify(PC.loadGrades(DATA)).slice(0, 60));
ck("loadFin(DATA)", () => Object.keys(Load.loadFin(DATA)).length + " 个代码的财务记录");
ck("loadChar(DATA)", () => Object.keys(Load.loadChar(DATA)).length + " 个代码的股性");
ck("loadCyq(DATA)", () => { const C = PC.loadCyq(DATA); return (C.error || (C.source + " 序列 " + Object.keys(C.series || {}).length + " 只")); });
ck("loadIndex(DATA)", () => { const I = Load.loadIndex(DATA); return (I.error || (I.source + " " + Object.keys(I.idx || {}).join("/"))); });
ck("loadSnap(DATA)", () => { const S = Load.loadSnap(DATA); return S ? ("ts=" + S.ts + " / date=" + S.date + " / " + Object.keys(S.stocks || {}).length + " 只") : "null"; });
ck("loadFlowHist(DATA)（注入 flowInSet 的路径）", () => { const F = Load.loadFlowHist(DATA); return "截面 " + (F.index || []).length + " 天 / flowIn " + Object.keys(F.flowIn || {}).length + " 只"; });
ck("hasOHLC(ctx.bars, code)", () => PC.hasOHLC(ctx.bars, code));
ck("lockedAt(ctx.bars, code, last, 'up')", () => String(PC.lockedAt(ctx.bars, code, last, "up")));
ck("entryOpenAt(ctx.bars, code, last)", () => JSON.stringify(PC.entryOpenAt(ctx.bars, code, last)));
const m = PC.scoreAt(ctx, code, last, {});
ck("gatesOf(真实评分行)", () => JSON.stringify(PC.gatesOf(m, { live: false })).slice(0, 110));
ck("passes(真实评分行)", () => (Gates.passes(m) ? "放行" : "被门槛拦下"));
ck("loadBars 走真实数据根（不是仓库根）", () => (PC.loadBars(DATA).bars ? "✓ 有 bars" : "✗ 空"));
ck("未 init 的新实例按预期抛错（picks_load）", () => {
  const p = require.resolve(path.join(ROOT, "src/core/picks_load.js"));
  delete require.cache[p]; let msg = null;
  try { require(p).init(); } catch (e) { msg = e.message; }
  delete require.cache[p]; require(p).init({ flowInSet: PC.flowInSet });   /* 复原，避免影响后续 require */
  if (!msg) throw new Error("应该抛错却没抛");
  return msg.slice(0, 70);
});
ck("picks_gates.init 校验 limitOf（少一项就抛）", () => {
  const p = require.resolve(path.join(ROOT, "src/core/picks_gates.js"));
  const saved = require.cache[p]; delete require.cache[p];
  let msg = null;
  try { require(p).init({ CFG: PC.CFG }); } catch (e) { msg = e.message; }
  if (saved) require.cache[p] = saved;
  if (!msg) throw new Error("应该抛错却没抛");
  return msg.slice(0, 70);
});

console.log(fail ? "\n✗ 失败 " + fail + " 项" : "\n✓ 全部通过（14 个符号 + 3 项附加）");
process.exit(fail ? 1 : 0);
