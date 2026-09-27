/* 一次性（P2 #16 第 16 步）：拿**真实数据**把搬走的三个模块各调一次 —— 只调**便宜**的那些
 *   （`logPath`/`loadLog`/`pickBothTracks`/`runToday`/`backfill`/`wfPath`/`loadWalkforward`/`memoWrap`/`_mt`），
 *   重的 `walkforward`（要 `panelDays`，分钟级）由**逐字节 A/B** 那次 `--reexport` 覆盖
 *   ——`buildPack` 主路径上就会调它，跑通 + 产物一致比再单跑一遍更有说服力。
 *
 * 用法：node archive/dev-scripts/_p2_16_smoke.js
 */
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const PC = require(path.join(ROOT, "src/core/picks_core.js"));
const Run = require(path.join(ROOT, "src/core/picks_run.js"));
const Wf = require(path.join(ROOT, "src/core/picks_wf.js"));
const Memo = require(path.join(ROOT, "src/core/picks_memo.js"));

let fail = 0;
const ck = (name, fn) => {
  const t0 = Date.now();
  try { const v = fn(); console.log("✓ " + name + "  →  " + String(v).slice(0, 140) + "  [" + Math.round((Date.now() - t0) / 1000) + "s]"); }
  catch (e) { fail++; console.log("✗ " + name + "  →  " + e.message); }
};

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.log("✗ buildCtx：" + ctx.error); process.exit(1); }
console.log("ctx：n=" + ctx.n + " / stocks=" + ctx.stocks.length + " / __fileBacked=" + (ctx.__fileBacked === true));

ck("picks_run：logPath 与宿主别名同源、指向台账", () => {
  const p = PC.logPath(DATA);
  if (p !== path.join(DATA, "picks_log.json")) throw new Error("路径不对：" + p);
  if (PC.logPath !== Run.logPath) throw new Error("别名不同源");
  return p.replace(ROOT, "<root>");
});
ck("picks_run：loadLog 读真台账（并集天数 / updated）", () => {
  const L = PC.loadLog(DATA);
  if (!Array.isArray(L.days)) throw new Error("days 不是数组");
  if (L.corrupt) throw new Error("台账被判损坏：" + L.corrupt);
  return "days=" + L.days.length + " / updated=" + L.updated + " / rule=" + L.meta.rule;
});
ck("picks_run：pickBothTracks(ctx, n-1, {live:true}) 两榜都在", () => {
  const b = PC.pickBothTracks(ctx, ctx.n - 1, { live: true });
  if (!b.picks || !b.picksMid) throw new Error("缺 picks/picksMid");
  return "短线 " + b.picks.length + " 只 / 中线 " + b.picksMid.length + " 只 / 短线候选 " + b.shortCandidates +
    " / 中线候选 " + b.midCandidates + " / 中线被剔 " + b.midRejectedN;
});
ck("picks_run：runToday(ctx) 记录形状（date / flowOk / capFam）", () => {
  const r = PC.runToday(ctx, {});
  if (r.error) throw new Error(r.error);
  if (!/^\d{8}$/.test(String(r.date))) throw new Error("date 不是 8 位：" + r.date);
  return "date=" + r.date + " / flowOk=" + r.flowOk + " / capFam=" + r.capFam + " / universe=" + r.universe +
    " / picks=" + r.picks.length + "+" + r.picksMid.length;
});
ck("picks_run：backfill(ctx, 2) 逐日回放（bf:true）", () => {
  const out = PC.backfill(ctx, 2, {});
  if (!Array.isArray(out)) throw new Error("不是数组");
  return out.length + " 日：" + out.map(d => d.date + "(bf=" + d.bf + "," + d.picks.length + "+" + d.picksMid.length + ")").join(" ");
});
ck("picks_wf：wfPath / loadWalkforward 读真台账", () => {
  const p = PC.wfPath(DATA);
  if (p !== path.join(DATA, PC.WF_NAME)) throw new Error("路径不对：" + p);
  if (PC.wfPath !== Wf.wfPath || PC.WF_NAME !== Wf.WF_NAME) throw new Error("别名不同源");
  const wf = PC.loadWalkforward(DATA);
  if (!Array.isArray(wf.evals)) throw new Error("evals 不是数组");
  return p.replace(ROOT, "<root>") + " / evals=" + wf.evals.length + " / updated=" + wf.updated;
});
ck("picks_memo：memoWrap 命中/深拷/自检三件（合成 ctx 必须绕过）", () => {
  PC.memoClear();
  const w = Memo.memoWrap("_p2_16_smoke", (c, n) => ({ v: n }));
  const a = w(ctx, 1), b = w(ctx, 1);              /* 第二次应命中 */
  const st = PC.memoStats();
  if (st.hits !== 1) throw new Error("命中数应为 1，实为 " + st.hits);
  if (a === b) throw new Error("返回的应是深拷副本（不同对象）");
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error("副本内容不一致");
  if (w({}, 1) !== undefined && PC.memoStats().hits !== 1) throw new Error("合成 ctx 不该进缓存");
  const cfg = PC.memoConfig({ cap: 5 });
  if (cfg.cap !== 5) throw new Error("memoConfig 没生效");
  PC.memoConfig({ cap: 24 });
  const cleared = PC.memoClear();
  const after = PC.memoStats();
  return "hits=1 / 副本隔离 ✓ / cap→5→24 ✓ / clear 后 size=" + after.size + " keys=" + JSON.stringify(after.keys);
});
ck("picks_memo：_MT/_mt 探针（未开 PICKS_MEMTRACE ⇒ 空操作、不抛）", () => {
  if (Memo._MT !== false) throw new Error("PICKS_MEMTRACE 未设时 _MT 应为 false");
  const t0 = Date.now();
  const r = Memo._mt("smoke", ctx);
  if (r !== undefined) throw new Error("空操作应返回 undefined");
  return "_MT=false / _mt 返回 undefined / " + (Date.now() - t0) + "ms";
});
ck("三模块未 init 的新实例都按预期抛错", () => {
  const msgs = [];
  ["picks_run.js", "picks_wf.js", "picks_memo.js"].forEach(f => {
    const p = require.resolve(path.join(ROOT, "src/core", f));
    const saved = require.cache[p]; delete require.cache[p];
    let msg = null;
    try { require(p).init(); } catch (e) { msg = e.message; }
    if (saved) require.cache[p] = saved;
    if (!msg) throw new Error(f + " 应该抛错却没抛");
    msgs.push(msg.slice(0, 30));
  });
  return msgs.join(" ｜ ");
});

console.log(fail ? "\n✗ 失败 " + fail + " 项" : "\n✓ 全部通过（9 项：运行入口/台账 + 滚动协议台账 + memo 语义 + 三个 init 守卫）");
process.exit(fail ? 1 : 0);
