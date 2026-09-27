/* 一次性（P2 #13 第 13 步）：拿**真实数据**把搬走的 5 个符号各调一次，并**专门验证两阶段注入** ——
 * 本步的 `panelReport` 与 `shortPlan` 在宿主里都被 `memoWrap` 换成包装版，模块内部的
 * `boardsPlan → shortPlan`、`shortPlan/midPlan → panelReport` 必须走包装版，否则会绕过结果级缓存。
 * 判据用 `memoStats()` 量（命中数必须真的增加），不靠肉眼。
 *
 * ⚠ 本脚本**很慢**（shortPlan ≈85s、midPlan ≈60s、boardsPlan 再跑一次 ≈60s）—— 请后台跑：
 *   node archive/dev-scripts/_p2_13_smoke.js
 */
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const PC = require(path.join(ROOT, "src/core/picks_core.js"));
const Boards = require(path.join(ROOT, "src/core/picks_boards.js"));

let fail = 0;
const ck = (name, fn) => {
  const t0 = Date.now();
  try { const v = fn(); console.log("✓ " + name + "  →  " + String(v).slice(0, 130) + "  [" + Math.round((Date.now() - t0) / 1000) + "s]"); }
  catch (e) { fail++; console.log("✗ " + name + "  →  " + e.message); }
};

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.log("✗ buildCtx：" + ctx.error); process.exit(1); }
console.log("ctx：n=" + ctx.n + " / stocks=" + ctx.stocks.length);
const VOPT = { profile: "short" };
PC.memoClear();
let SP = null, MP = null;

ck("shortPlan(ctx)（短线作战板）", () => {
  SP = PC.shortPlan(ctx, VOPT);
  return SP.error ? ("✗ " + SP.error) : ("键 " + Object.keys(SP).slice(0, 8).join(",") + " / 结论 " + (SP.verdict && SP.verdict.pass ? "可转正" : "不转正"));
});
ck("fmtPctAny（宿主别名与模块同源）", () => Boards.fmtPctAny({ exc: 1.234 }) + " / " + Boards.fmtPctAny(null));
ck("REAL_MID_SORT 记录表", () => "verdict 含「off 更好」=" + /off 更好/.test(Boards.REAL_MID_SORT.verdict) + " / 键 " + Object.keys(Boards.REAL_MID_SORT).join(","));
ck("midPlan(ctx)（中线作战板）", () => {
  MP = PC.midPlan(ctx, VOPT);
  return MP.error ? ("✗ " + MP.error) : ("窗口 " + MP.indepWindows + " / 可判=" + MP.gate.ok + " / 键 " + Object.keys(MP).slice(0, 6).join(","));
});
ck("boardsPlan(ctx, o, SP, MP)（两板对照 + 路由表）", () => {
  const bp = PC.boardsPlan(ctx, VOPT, SP, MP);
  return bp.error ? ("✗ " + bp.error) : ("行 " + bp.rows.length + " / 路由 " + bp.route.length + " 行 / 状态 " + bp.route.map(r => r.state).join(","));
});

/* ★★ 两阶段注入的**定量**判据：内部调用必须命中 memo */
ck("★★ boardsPlan 内部的 shortPlan 调用**命中 memo**（两阶段注入生效）", () => {
  const before = PC.memoStats();
  const bp = PC.boardsPlan(ctx, VOPT);           // 不给 SP/MP ⇒ 内部走 shortPlan + midPlan
  const after = PC.memoStats();
  if (bp.error) throw new Error("boardsPlan 报错：" + bp.error);
  if (!(after.hits > before.hits)) throw new Error("命中数没有增加（" + before.hits + " → " + after.hits + "）⇒ 内部调用绕过了包装版");
  return "hits " + before.hits + " → " + after.hits + " / keys=" + after.keys.join(",");
});
ck("★ shortPlan 别名指向**包装版**（与模块内那个不同对象，这是设计）", () => {
  const sameAsModule = PC.shortPlan === Boards.shortPlan;
  const sameAsInjected = PC.shortPlan === Boards.setShortPlan();
  if (sameAsModule) throw new Error("宿主的 shortPlan 竟是未包装的那个 ⇒ 补注没生效");
  if (!sameAsInjected) throw new Error("模块内的 shortPlan 不是宿主包装版 ⇒ 补注没生效");
  return "PC.shortPlan!==Boards.shortPlan ✓ / PC.shortPlan===setShortPlan() ✓";
});
ck("未 init 的新实例按预期抛错（picks_boards）", () => {
  const p = require.resolve(path.join(ROOT, "src/core/picks_boards.js"));
  const saved = require.cache[p]; delete require.cache[p];
  let msg = null;
  try { require(p).init(); } catch (e) { msg = e.message; }
  if (saved) require.cache[p] = saved;
  if (!msg) throw new Error("应该抛错却没抛");
  return msg.slice(0, 90);
});

console.log(fail ? "\n✗ 失败 " + fail + " 项" : "\n✓ 全部通过（5 个符号 + 4 项附加，含两阶段注入的定量判据）");
process.exit(fail ? 1 : 0);
