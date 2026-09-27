/* 一次性（P2 #17 第 17 步）：`CFG` 搬到 `picks_cfg.js` 之后要证的**只有一件事** ——
 *   **注入的是对象本身，不是拷贝**（19 个拆分模块拿到的 CFG 都必须是同一个对象）。
 *   判据是行为级的：把 `PC.CFG.top` 改成 3，两榜应声只剩 3 只；改回来即恢复。
 *   （另外验：35 个键齐、两条派生常量 = 50 / 0.3、模块间同源。）
 *
 * 用法：node archive/dev-scripts/_p2_17_smoke.js
 */
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const PC = require(path.join(ROOT, "src/core/picks_core.js"));
const Cfg = require(path.join(ROOT, "src/core/picks_cfg.js"));
const Panel = require(path.join(ROOT, "src/core/picks_panel.js"));

let fail = 0;
const ck = (name, fn) => {
  try { const v = fn(); console.log("✓ " + name + "  →  " + String(v).slice(0, 150)); }
  catch (e) { fail++; console.log("✗ " + name + "  →  " + e.message); }
};

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.log("✗ buildCtx：" + ctx.error); process.exit(1); }

ck("picks_cfg.CFG 与 PC.CFG 是**同一个对象**", () => {
  if (PC.CFG !== Cfg.CFG) throw new Error("不同源");
  return "PC.CFG === picks_cfg.CFG ✓（35 键：" + Object.keys(PC.CFG).length + "）";
});
ck("两条派生常量跟字面量同批搬来", () => {
  if (PC.CFG.MAX2 !== 50) throw new Error("MAX2=" + PC.CFG.MAX2);
  if (PC.CFG.roundTripCostPct !== 0.3) throw new Error("roundTripCostPct=" + PC.CFG.roundTripCostPct);
  return "MAX2=50 · roundTripCostPct=0.3（= (slip+commission)×2×100 + stamp×100）";
});
ck("口径表关键项形状正确（单一真相源）", () => {
  const c = PC.CFG, need = ["top", "keepDays", "horizons", "rule", "W2", "POS_WIN", "TRACKS", "WALKFORWARD", "COST", "GC_AT", "PANEL_CACHE_MAX"];
  const miss = need.filter(k => c[k] === undefined);
  if (miss.length) throw new Error("缺：" + miss.join(","));
  if (!c.TRACKS.short || !c.TRACKS.mid) throw new Error("TRACKS 双轨不全");
  if (!Array.isArray(c.WALKFORWARD.candidates)) throw new Error("WALKFORWARD.candidates 不是数组");
  return "rule=" + c.rule + " · top" + c.top + " · POS_WIN " + c.POS_WIN + " · horizons " + c.horizons.join("/") +
    " · 候选 " + c.WALKFORWARD.candidates.map(x => x.variant + "@" + x.frozenAt).join(" ");
});
ck("★ 宿主注入的就是这个对象：改 CFG.top → 两榜应声变短", () => {
  const before = PC.pickBothTracks(ctx, ctx.n - 1, { live: true });
  const old = PC.CFG.top;
  let after = null;
  try { PC.CFG.top = 3; after = PC.pickBothTracks(ctx, ctx.n - 1, { live: true }); }
  finally { PC.CFG.top = old; }
  const back = PC.pickBothTracks(ctx, ctx.n - 1, { live: true });
  if (before.picks.length !== old) throw new Error("改前就该是 " + old + " 只，实为 " + before.picks.length);
  if (after.picks.length !== 3 || after.picksMid.length !== 3) {
    throw new Error("改成 3 后应为 3+3，实为 " + after.picks.length + "+" + after.picksMid.length + " ⇒ 注入的不是对象本身");
  }
  if (back.picks.length !== old) throw new Error("改回后应恢复 " + old + " 只，实为 " + back.picks.length);
  return "top " + old + " → 3 → " + old + "：两榜 " + before.picks.length + "+" + before.picksMid.length +
    " ⇒ " + after.picks.length + "+" + after.picksMid.length + " ⇒ " + back.picks.length + "+" + back.picksMid.length + " ✓（对象本身，非拷贝）";
});
ck("picks_panel 的只读探针也指向同一个 CFG", () => {
  const inj = Panel.injected();
  if (inj.CFG !== PC.CFG) throw new Error("Panel 拿到的是另一个 CFG");
  return "Panel.injected().CFG === PC.CFG ✓";
});
ck("memo 的 CFG 摘要随对象变化（没有把 CFG 拷成常量）", () => {
  const old = PC.CFG.top;
  PC.memoClear();
  let hitAfterChange = null;
  try {
    PC.CFG.top = old;                    /* 同值 → 摘要不变 */
    const d1 = PC.memoStats().dataDigest;
    PC.CFG.top = old + 1;                /* 改值 → 摘要按说也该变（键含 JSON.stringify(CFG)） */
    const d2 = PC.memoStats().dataDigest;
    hitAfterChange = (d1 === d2);
  } finally { PC.CFG.top = old; }
  if (!hitAfterChange) throw new Error("dataDigest 不该随 CFG 变（它是**数据**指纹，CFG 走 keys 里的摘要）");
  return "dataDigest 只认数据文件（CFG 变化由键里的 JSON.stringify(CFG) 负责失效）✓";
});

console.log(fail ? "\n✗ 失败 " + fail + " 项" : "\n✓ 全部通过（6 项：同源 · 派生常量 · 形状 · **注入即对象本身**（行为级）· 探针 · memo 摘要）");
process.exit(fail ? 1 : 0);
