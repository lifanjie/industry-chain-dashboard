/* 一次性（P2 #14 第 14 步）：拿**真实数据**把搬走的 8 个符号各调一次 —— 自由标识符 / 注入没接上
 * 都会当场炸出来。本组「② = 0」（没有任何核心函数要注入），所以重点是"15 个兄弟模块符号都接对了"。
 *
 * ⚠ `panelDays` 很重（一次调用 5–10 份面板、常驻 234–273MB）—— 请后台跑：
 *   node archive/dev-scripts/_p2_14_smoke.js
 */
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const PC = require(path.join(ROOT, "src/core/picks_core.js"));
const Engine = require(path.join(ROOT, "src/core/picks_engine.js"));

let fail = 0;
const ck = (name, fn) => {
  const t0 = Date.now();
  try { const v = fn(); console.log("✓ " + name + "  →  " + String(v).slice(0, 130) + "  [" + Math.round((Date.now() - t0) / 1000) + "s]"); }
  catch (e) { fail++; console.log("✗ " + name + "  →  " + e.message); }
};

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.log("✗ buildCtx：" + ctx.error); process.exit(1); }
const last = ctx.n - 1, code = ctx.stocks[0].code;
console.log("ctx：n=" + ctx.n + " / stocks=" + ctx.stocks.length);
let M = null;

ck("scoreAt(ctx, 真实股, 最后一天)", () => {
  M = PC.scoreAt(ctx, code, last, {});
  return code + " score=" + M.score + " / 档位 " + M.sizeBand + " / 贡献 " + JSON.stringify(M.contrib);
});
ck("varKey({}) 缺省 / varOf('s1')", () => PC.varKey({}) + " / " + JSON.stringify(Engine.varOf("s1")).slice(0, 60));
ck("selectTop(真实行, 10)", () => {
  const rows = ctx.stocks.slice(0, 60).map((s, i) => ({ code: s.code, seg: s.seg, score: 100 - i }));
  const top = PC.selectTop(rows, 10, {});
  return top.length + " 只 / 环节分布 " + JSON.stringify(top.reduce((a, r) => (a[r.seg] = (a[r.seg] || 0) + 1, a), {}));
});
ck("pickDay(ctx, 最后一天)", () => {
  const d = PC.pickDay(ctx, last, {});
  return (d.error ? ("✗ " + d.error) : ("picks " + (d.picks || []).length + " / mid " + (d.picksMid || []).length));
});
ck("profileOf({profile:'short'}) / ('swing')", () => {
  const a = PC.profileOf({ profile: "short" }), b = PC.profileOf({ profile: "swing" });
  return a.key + "(H" + a.mainH + "/" + a.hold.maxDays + "日) / " + b.key + "(H" + b.mainH + "/" + b.hold.maxDays + "日)";
});
ck("exitOutcome(ctx, code, last)", () => JSON.stringify(PC.exitOutcome(ctx, code, last, {})).slice(0, 120));
ck("panelDays(ctx, {halves:true})（最重的一个）", () => {
  const p = PC.panelDays(ctx, { halves: true });
  return p.error ? ("✗ " + p.error) : ("面板日 " + (p.days || []).length + " / 键 " + Object.keys(p).slice(0, 7).join(","));
});
ck("未 init 的新实例按预期抛错（picks_engine）", () => {
  const p = require.resolve(path.join(ROOT, "src/core/picks_engine.js"));
  const saved = require.cache[p]; delete require.cache[p];
  let msg = null;
  try { require(p).init(); } catch (e) { msg = e.message; }
  if (saved) require.cache[p] = saved;
  if (!msg) throw new Error("应该抛错却没抛");
  return msg.slice(0, 80);
});
ck("pickDay 走**中线**轨道（链路：trackOf→selectTop→midAdmission/chainFamilyOf）", () => {
  const d = PC.pickDay(ctx, last, { track: "mid" });
  return d.error ? ("✗ " + d.error) : ("picks " + (d.picks || []).length + " / picksMid " + (d.picksMid || []).length);
});

console.log(fail ? "\n✗ 失败 " + fail + " 项" : "\n✓ 全部通过（8 个符号 + 2 项附加）");
process.exit(fail ? 1 : 0);
