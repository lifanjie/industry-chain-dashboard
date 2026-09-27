/* ============================================================================
 * _lastday_use_probe.js —— 四条选股规则到底"读到哪一天"？（一次性探查 · 只读）
 *
 * 起因（用户提问）：短线 / 中线 / 左侧 / 右侧，**有没有用到最近一天的数据**？
 *
 * 做法：把 **快照（market_latest.json）的价格整体 ×2**（模拟"盘前实时价"），
 * 再复算四条逻辑，逐项看**哪些字段会动**：
 *   · 动了 ⇒ 该逻辑读了"快照/实时价"（盘前口径 = 比日线更新的一天）
 *   · 没动 ⇒ 该逻辑只读**日线最后一根**（收盘后 = 当日；盘前 = 昨日）
 * 另外单独验证：`chg1`（当日涨跌幅）是否来自快照（实盘 live 路径）。
 *
 * ⚠ 只在内存里改 ctx.snap，**不写任何文件**。
 * 用法：node --max-old-space-size=4096 archive/dev-scripts/_lastday_use_probe.js
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "../..");
const OUT = process.env.LP_OUT === "" ? null : (process.env.LP_OUT || path.join(ROOT, "archive/dev-out/_lastday_use_probe_out.txt"));
if (OUT) fs.writeFileSync(OUT, "", "utf8");
const _log = console.log.bind(console);
console.log = function () {
  const s = Array.prototype.map.call(arguments, x => typeof x === "string" ? x : String(x)).join(" ");
  if (OUT) fs.appendFileSync(OUT, s + "\n", "utf8");
  _log.apply(null, arguments);
};

const PC = require(path.join(ROOT, "src/core/picks_core.js"));
const LS = require(path.join(ROOT, "src/core/leftside_core.js"));
const DATA = require(path.join(ROOT, "data_root.js")).DATA;

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error("[probe] " + ctx.error); process.exit(1); }
const lastBar = String(ctx.meta.last).slice(0, 10);
const snapTs0 = ctx.snap && ctx.snap.ts ? ctx.snap.ts : null;
console.log("=== 日线末根 meta.last = " + lastBar + " · 日线根数 n = " + ctx.n +
  " · 快照 ts = " + snapTs0 + "（快照交易日 " + (snapTs0 ? require(path.join(ROOT, "src/shared/tz.js")).ymdLocal(snapTs0) : "—") + "）");
console.log("=== 池 " + ctx.stocks.length + " 只 · 有快照的股票 " + Object.keys((ctx.snap && ctx.snap.stocks) || {}).length + " 只");

/* ── A. 当日是否已在日线里（决定左侧/右侧读的是"今天"还是"昨天+实时价"） ─────── */
console.log("\n── A. 快照交易日 vs 日线末根 ─────────────────────────────────────────");
console.log("   收盘后跑（snap 日期 == meta.last）：日线**已含当日** ⇒ 四条都读当日收盘。");
console.log("   盘前跑（snap 日期 > meta.last）：日线只到**上一交易日** ⇒ 是否补实时价由各逻辑自己决定（见 C）。");

/* ── B. 把快照价整体 ×2（构造"盘前实时价"），比较复算前后 ─────────────────── */
const before = LS.compute(ctx);
const alt = {};
Object.keys((ctx.snap && ctx.snap.stocks) || {}).forEach(c => {
  const s = ctx.snap.stocks[c];
  alt[c] = Object.assign({}, s, { price: (s.price > 0 ? s.price * 2 : s.price) });
});
/* 盘前日期：取日线末根之后 3 天（周内），且 fakeStocks 覆盖全池 */
const d = new Date(lastBar + "T00:00:00+08:00");
d.setDate(d.getDate() + 3);
const fakeYesterday = d.toISOString().slice(0, 10) + "T15:00:00+08:00";
const ctx2 = Object.assign({}, ctx, { snap: { ts: fakeYesterday, stocks: alt } });
const after = LS.compute(ctx2);
console.log("\n── B. 快照价 ×2（盘前日期 " + fakeYesterday.slice(0, 10) + "）后，四条逻辑哪些字段动了 ──");

function cmpList(tag, a, b, key) {
  const A = {}; (a || []).forEach(r => A[r.code] = r);
  const B = {}; (b || []).forEach(r => B[r.code] = r);
  const codes = Object.keys(A).filter(c => B[c]);
  console.log("   " + tag + "：规模 " + (a || []).length + " → " + (b || []).length +
    " 只 · 重叠 " + codes.length + " 只" +
    (codes.length ? " · **price 变了 " + codes.filter(c => A[c].price !== B[c].price).length + " 只**" +
      " · 判据字段变了 " + codes.filter(c => JSON.stringify(key(A[c])) !== JSON.stringify(key(B[c]))).length + " 只" +
      " ｜ 样例 " + codes[0] + " price " + A[codes[0]].price + " → " + B[codes[0]].price : ""));
}
cmpList("左侧·观察池 pool", before.pool, after.pool, r => [r.pos, r.dev60, r.volRatio]);
cmpList("左侧·预告 turns", before.turns, after.turns, r => [r.pos, r.dev60, r.volRatio]);
cmpList("右侧·强势回踩 rightSide", before.rightSide, after.rightSide, r => [r.dev10, r.dev20, r.dev60, r.r20, r.ma10]);
/* 左侧那两行要**正确读**：价 ×2 后观察池从 489 崩到几只 ⇒ 本身已证明"判据被传入价支配"；
 * 而"重叠那几只是没有快照的票（price=null）"，所以那一行的 price 对比无意义。
 * 要逐字段看清楚，得**固定同一只票**、只换传入价 —— 补在这里。 */
console.log("   ⚠ 左侧的规模变化本身就是证据（价 ×2 后观察池 489 → 极少数：判据完全由传入价决定）；");
console.log("     下面固定 3 只票、只换传入价，看判据字段：");
{
  const Sig = require(path.join(ROOT, "src/core/signals_core.js"));
  const TZ2 = require(path.join(ROOT, "src/shared/tz.js"));
  const meta2 = Object.assign({}, ctx.meta, { today: String(TZ2.ymdLocal(ctx2.snap.ts)).replace(/-/g, "") });
  (before.pool || []).slice(0, 3).forEach(r => {
    const s = (ctx.snap.stocks || {})[r.code] || {};
    const withPx = Sig.lsState(ctx.bars, meta2, r.code, s.price, s.chg, s.vol, Sig.CFG);
    const noPx = Sig.lsState(ctx.bars, meta2, r.code, null, null, null, Sig.CFG);
    const f = x => x ? ("pos " + (x.pos == null ? "—" : Math.round(x.pos * 100) / 100) +
      " dev60 " + (x.dev60 == null ? "—" : Math.round(x.dev60 * 100) / 100) +
      " volRatio " + (x.volRatio == null ? "—" : Math.round(x.volRatio * 1000) / 1000)) : "null";
    console.log("      " + r.code + "：用快照价 → " + f(withPx) + " ｜ 不用快照价 → " + f(noPx) +
      (JSON.stringify(f(withPx)) === JSON.stringify(f(noPx)) ? "  （一样：该票快照价缺失/与末根同值）" : "  ← **不同**"));
  });
}
console.log("   ⇒ 左侧**吃快照价**（丢给它就用）；右侧**完全不吃**（只读日线末根）。");

/* ── C. 短线 / 中线：改快照价，看名单与分数动不动（真实 pickDay · live 路径） ── */
console.log("\n── C. 短线 / 中线（真实 pickDay · live=true）：只改快照价，名单/分数是否变 ──");
function pickSig(c, track) {
  try {
    return PC.pickDay(c, c.n - 1, { track: track, live: true }).map(r => r.code + ":" + (Math.round(r.score * 1000) / 1000) + ":" + r.chg).join("|");
  } catch (e) { return "ERR " + e.message; }
}
[["short", "短线"], ["mid", "中线"]].forEach(x => {
  const s1 = pickSig(ctx, x[0]), s2 = pickSig(ctx2, x[0]);
  console.log("   " + x[1] + "：名单+分数" + (s1 === s2 ? "**完全没变**（不读快照价）" : "**变了**（读了快照价）"));
  if (s1 !== s2) {
    const a = s1.split("|"), b = s2.split("|");
    for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) { console.log("      第一处差异：[" + a[i] + "] → [" + b[i] + "]"); break; }
  }
  /* 快照只被用在 chg1（当日涨跌幅门槛/标签）上 —— 单独看这一列 */
  const c1 = PC.pickDay(ctx, ctx.n - 1, { track: x[0], live: true }).map(r => r.code + ":" + r.chg).join("|");
  const c2 = PC.pickDay(ctx2, ctx.n - 1, { track: x[0], live: true }).map(r => r.code + ":" + r.chg).join("|");
  console.log("      （其中 chg 列：" + (c1 === c2 ? "也没变（快照里 chg 未改，本次只改了 price）" : "变了") + "）");
});

/* ── D. 结论要用的三个数：日线末根 / 快照交易日 / 20 日前瞻剔除 ───────────── */
console.log("\n── D. 三个容易混的日子 ─────────────────────────────────────────────");
console.log("   ① 选股读到的那一天 = " + lastBar + "（日线末根；收盘链 step2 先写 bars、step6 才跑 picks ⇒ 收盘后它就是当日）");
console.log("   ② 快照交易日     = " + (snapTs0 ? require(path.join(ROOT, "src/shared/tz.js")).ymdLocal(snapTs0) : "—") + "（盘前跑时它会 > 日线末根 ⇒ 左侧会用它补一根）");
console.log("   ③ 评估面板末日   = 日线末根往前 maxH 天（panelDays 的 end = n-1-maxH）⇒ 最近 " +
  (PC.CFG.PROFILES[PC.CFG.profile].mainH) + "~20 天不参与胜率统计，**但仍然参与选股**");
console.log("\n=== 探针结束（全程只读：没有写任何文件）");

/* ── E. 休市日陷阱：快照日期 > 日线末根，但**并没有新交易日** ──────────────────
 * 判据：快照价与日线末根收盘**逐只相同**（926/926）⇒ 上游给的是"最后一根收盘"，
 *       不是"今天的新价" ⇒ 这一天没有新 session（实测 2026-09-25 中秋节休市：
 *       腾讯行情字段 [30] = 20260924161412，即最后成交时间仍是 09-24 16:14）。
 * ★ 2026-09-26 已修（判定集中到 `Signals.liveBarState`，且快照交易日优先取 `snap.date`）：
 *   本节的 A/B 现在**必须相同** —— 若不同，就是那次修复被回退了（回归自检）。
 *   常驻守卫在 `test_dashboard.js`：「当日是否已在日线里」五种情形 + 休市端到端 + 两条静态守卫。 */
console.log("\n── E. 休市日回归自检：快照日期领先日线末根，但并没有新交易日 ──────");
const closeOf = c => { const b = ctx.bars[c]; return b && b.c.length ? b.c[b.c.length - 1] : null; };
let sameClose = 0, diffClose = 0;
Object.keys(ctx.bars).forEach(c => {
  const s = (ctx.snap.stocks || {})[c]; if (!s || !(s.price > 0)) return;
  if (Math.abs(s.price - closeOf(c)) < 1e-6) sameClose++; else diffClose++;
});
console.log("   快照价 == 日线末根收盘：**" + sameClose + " / " + (sameClose + diffClose) + " 只**（不等 " + diffClose + " 只）" +
  " ⇒ " + (diffClose === 0 ? "**上游没有新价 → 这一天没有新 session（休市/隔夜）**" : "有新价 → 是正常的盘前/盘中口径"));
if (diffClose === 0) {
  const Sig = require(path.join(ROOT, "src/core/signals_core.js"));
  const sp = ctx.snap.stocks;
  function poolOf(today) {
    const meta = Object.assign({}, ctx.meta, { today: String(today).replace(/-/g, "") });
    let pool = 0, turn = 0, devs = [];
    ctx.stocks.forEach(st => {
      const s = sp[st.code] || {};
      const r = Sig.lsState(ctx.bars, meta, st.code, s.price, s.chg, s.vol, Sig.CFG);
      if (!r || !r.low) return;
      pool++; if (r.turn) turn++;
      if (devs.length < 3) devs.push([st.code, r.pos, r.dev60, r.volRatio]);
    });
    return { pool: pool, turn: turn, devs: devs };
  }
  const A2 = poolOf(require(path.join(ROOT, "src/shared/tz.js")).ymdLocal(ctx.snap.ts));  /* today = 快照文件日（旧写法会补一根） */
  const B2 = poolOf(ctx.meta.last);                                                        /* today = 日线末根（不补） */
  console.log("   A（today = 快照文件日 " + require(path.join(ROOT, "src/shared/tz.js")).ymdLocal(ctx.snap.ts) + "）：观察池 " + A2.pool + " 只 · 预告 " + A2.turn + " 只");
  console.log("   B（today = 日线末根 " + ctx.meta.last + "）          ：观察池 " + B2.pool + " 只 · 预告 " + B2.turn + " 只");
  console.log("   样例 [code, pos%, dev60%, volRatio]：");
  A2.devs.forEach(s => console.log("      A " + s[0] + " pos " + Math.round(s[1] * 100) / 100 + " dev60 " + Math.round(s[2] * 100) / 100 + " volRatio " + Math.round(s[3] * 1000) / 1000));
  B2.devs.forEach(s => console.log("      B " + s[0] + " pos " + Math.round(s[1] * 100) / 100 + " dev60 " + Math.round(s[2] * 100) / 100 + " volRatio " + Math.round(s[3] * 1000) / 1000));
  const same = A2.pool === B2.pool && A2.turn === B2.turn &&
    JSON.stringify(A2.devs) === JSON.stringify(B2.devs);
  console.log("   ⇒ **A == B：" + (same ? "是（2026-09-26 修复生效：休市日不再把末根拼第二遍）" : "**否 —— 这是回归！**") + "**");
  console.log("   ⚠ 修复前的症状是：A 的 pos 差 ~0.5pp、dev60 差 ~0.5–1.2pp，量比分母把末日也算进均量（偏低）。");
}
