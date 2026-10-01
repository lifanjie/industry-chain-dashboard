/* =============================================================================
 * rs_fill_audit.js — 「🚀 强势回踩」那张单（预挂限价 = MA10）到底成不成交？（只读）
 *
 * 与 `ls_fill_audit.js`（左侧「预挂限价 = 今收」）**同款问题、同款分解**，但买法不同：
 *   左侧锚 **今收**，右侧锚 **MA10**（回踩单买的正是"跌到均线"那个价）。所以"能不能成交"的判据也不同。
 *
 * ★ 唯一合规的复算方式：**逐日调用 `leftside_core.compute()`**，不重写形态判定。
 *   右侧形态（>MA60 且 >MA20 · 近 20 日涨幅 ∈ [r20Min, maxR20] · 现价在 MA10 ± band 内）与
 *   「预挂限价 = MA10」都写在 `leftside_core` 的 `compute()` 里（**没有**导出的单只求值器）。
 *   这里按 `panelDays`/`barsAt` 的同一套切片方式造一个"第 i 日截面 ctx"，把它喂给 `compute()`，
 *   取它返回的 `rightSide`（= 页面上显示的那 top 15）与 `rightSelect`（精选：质量 A/B + 成交额 ≥2 亿）。
 *   代价是慢（每天一次 compute）⇒ 见用法里的实测耗时。
 *
 * 口径：
 *   · 样本 = 复算出的 `rightSide` 逐日行（**页面显示的就是它**，top 15 · 按 |距MA10| 升序）
 *   · 预挂限价 = 行里的 `limitHint`（= MA10；**当日就是涨停附近的行没有价** ⇒ 从成交率分母里剔除并单列）
 *   · 成交判据 = 次日 **low ≤ 预挂限价**（限价买单挂在开盘前）
 *   · 对照口径 = 次日**开盘**成交（`picks_gates.entryOpenAt`；开盘买不到的不计）
 *   · 收益 = 买入价 → 第 h 日收盘；扣往返成本 `CFG.roundTripCostPct`
 *
 * 用法：
 *   node --max-old-space-size=8192 tools/rs_fill_audit.js                 # 3/5/10 日
 *   node --max-old-space-size=8192 tools/rs_fill_audit.js --h=5
 *   node --max-old-space-size=8192 tools/rs_fill_audit.js --code=300684   # 该票的逐笔命中
 *   node --max-old-space-size=8192 tools/rs_fill_audit.js --split         # 精选 vs 非精选
 *   node --max-old-space-size=8192 tools/rs_fill_audit.js --json
 * ==========================================================================*/
"use strict";
/* 入参闸门（唯一实现 `src/shared/cli_flags.js`）：`--help` 退 0、未知标志退 2，都在**任何事之前**。 */
const KNOWN = ["--h", "--code", "--split", "--holdout", "--json", "--help", "-h"];
const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN,
  "用法：node tools/rs_fill_audit.js [--h=3|5|10] [--code=300684] [--split] [--holdout] [--json]");
if (_g.exit !== null) process.exit(_g.exit);

const path = require("path");
const ROOT = path.join(__dirname, "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const PC = require(path.join(ROOT, "src", "core", "picks_core.js"));
const LS = require(path.join(ROOT, "src", "core", "leftside_core.js"));
const Signals = require(path.join(ROOT, "src", "core", "signals_core.js"));
const CFG = require(path.join(ROOT, "src", "core", "picks_cfg.js")).CFG;
const DATES = require(path.join(ROOT, "data", "daily_bars_long.js")).DATES_LONG;
const COST = CFG.roundTripCostPct != null ? CFG.roundTripCostPct : 0.3;

const args = process.argv.slice(2);
const AS_JSON = args.indexOf("--json") >= 0;
const SPLIT = args.indexOf("--split") >= 0;
const HOLDOUT = args.indexOf("--holdout") >= 0;
/* ⚠ 两种写法都认（`cli_flags` 的判据只看 `=` 左边）—— 只按 `indexOf("--h")` 取会**静默忽略** `--h=5`。 */
const valOf = k => {
  const i = args.indexOf(k);
  if (i >= 0 && args[i + 1] != null && args[i + 1][0] !== "-") return args[i + 1];
  const eq = args.filter(a => a.slice(0, k.length + 1) === k + "=")[0];
  return eq == null ? null : eq.slice(k.length + 1);
};
const gi = (k, d) => { const v = valOf(k); return v == null ? d : Number(v); };
const gs = (k, d) => { const v = valOf(k); return v == null ? d : String(v); };
const WANT = gi("--h", null);
const CODE = gs("--code", null);
const HS = [3, 5, 10];                                  /* 与 ls_fill_audit 同口径、同一组期限 */
if (WANT != null && !(WANT > 0 && WANT <= 20)) { console.error("--h 只接受 1..20（收到 " + WANT + "）"); process.exit(2); }

const mean = a => { const x = a.filter(v => v != null && isFinite(v)); return x.length ? x.reduce((s, v) => s + v, 0) / x.length : null; };
const pct = x => x == null ? "—" : (x >= 0 ? "+" : "") + x.toFixed(2) + "%";

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error("[rs_fill_audit] " + ctx.error); process.exit(1); }
const B = ctx.bars, N = ctx.n;

/* 造「第 i 日截面」的 ctx —— 与 `panelDays` / `barsAt` 的切片方式同款。
 * ⚠ 两个坑（第一版探针都踩过）：
 *   ① `compute()` **不用 `ctx.map`**：它自己从 `ctx.snap.stocks[code]` 建 map（字段名 price/chg/vol/amount/mainFlow）。
 *      喂错形状（例如数组）不会报错，只会让 amount/ chg 全空 ⇒ `rightSelect` 恒空、`nearLimit` 恒 false。
 *   ② `ctx.n` 必须是 i+1 —— `stateGates` 取 t−1 用的是 `volStateAt(ctx.n - 2)`。 */
function dayCtx(i) {
  const bars = {}, snapStocks = {}, grades = {};
  ctx.stocks.forEach(st => {
    const bb = Signals.barsAt(B, st.code, i);
    if (!bb) return;
    const c = bb.c, p = c[c.length - 1], prev = c[c.length - 2];
    const vol = bb.v ? bb.v[bb.v.length - 1] : null;
    bars[st.code] = { c: c, v: bb.v, y0: bb.y0 };
    snapStocks[st.code] = { price: p, chg: prev > 0 ? (p / prev - 1) * 100 : null, vol: vol,
      amount: (vol > 0 && p > 0) ? vol * 100 * p : null, mainFlow: null };
    grades[st.code] = ctx.gradeAt ? ctx.gradeAt(st.code, i) : (ctx.grades[st.code] || null);
  });
  return { stocks: ctx.stocks, bars: bars, grades: grades, char: ctx.char || null,
    snap: { stocks: snapStocks, ts: null, date: DATES[i], dateSrc: "replay" },
    meta: { last: DATES[i], calendarLast: DATES[i] },
    n: i + 1, volStateAt: ctx.volStateAt, error: null };
}

const START = 61, END = N - 1 - Math.max.apply(null, HS);      /* 与 ls_fill_audit 的窗口同款 */
const t0 = Date.now();
const rows = [];
for (let i = START; i <= END; i++) {
  const out = LS.compute(dayCtx(i));
  if (out.error || !out.rightSide) continue;
  const selCodes = {};
  (out.rightSelect || []).forEach(r => { selCodes[r.code] = 1; });
  out.rightSide.forEach(r => {
    const bb = B[r.code];
    if (!bb || !bb.l) return;
    const ent = PC.entryOpenAt(B, r.code, i);
    const rec = { i: i, date: DATES[i], code: r.code, name: r.name, seg: r.seg,
      r20: r.r20, dev10: r.dev10, hot: r.hot === true, grade: r.grade, amountYi: r.amountYi,
      limit: r.limitHint, isSelect: selCodes[r.code] === 1,
      nextLow: bb.l[i + 1], nextOpen: ent.price, entryBlocked: ent.ok !== true,
      fill: (r.limitHint != null && bb.l[i + 1] > 0) ? bb.l[i + 1] <= r.limitHint + 1e-9 : null,
      ret: {} };
    HS.forEach(h => {
      const x = bb.c[i + h];
      /* ★ 开盘腿必须尊重 `entryOpenAt.ok`（开盘一字涨停 = 买不到 ⇒ 没有收益，不是"按开盘价成交"）。
       *   面板的 `fo{h}` 就是这么给的（`if (ent.ok)` 才写）—— 这里漏了它就会把买不到的那几笔算成能赚。 */
      const openOk = ent.ok === true && ent.price > 0;
      rec.ret["open" + h] = (openOk && x > 0) ? (x / ent.price - 1) * 100 : null;
      rec.ret["limit" + h] = (r.limitHint > 0 && x > 0) ? (x / r.limitHint - 1) * 100 : null;
    });
    rows.push(rec);
  });
}
const elapsed = (Date.now() - t0) / 1000;

/* 与**生产口径**对拍：最后一天用生产 ctx 算出的 rightSide 必须与复算逐只相同。
 * ⚠ 必须**单独复算那一天**：审计窗口到 `N-1-maxH` 就截止了（前瞻没走完的日子不进样本），
 *   拿 rows 里找末日会得到空集 ⇒ 假失败。 */
const liveCodes = ((LS.compute(ctx).rightSide) || []).map(r => r.code).sort().join(",");
const liveDayIdx = DATES.length - 1;
const repCodes = ((LS.compute(dayCtx(liveDayIdx)).rightSide) || []).map(r => r.code).sort().join(",");
const selfCheck = liveCodes === repCodes;

const noPrice = rows.filter(r => r.limit == null).length;                  /* 当日涨停附近 ⇒ 规则不给预挂价 */
const auditable = rows.filter(r => r.fill != null);
const F = auditable.filter(r => r.fill), M = auditable.filter(r => !r.fill);

const out = { window: [DATES[START], DATES[END]], days: END - START + 1, elapsedSec: +elapsed.toFixed(1),
  cost: COST, rows: auditable.length, allRows: rows.length, noLimitPrice: noPrice,
  entryBlocked: auditable.filter(r => r.entryBlocked).length, selfCheck: selfCheck,
  liveOn: DATES[liveDayIdx], byH: {}, split: {}, detail: [] };

/* `--json` 只出 JSON（与 `ls_fill_audit.js` 同约定）：人读的每一行都走 `say`，
 * 免得机器面被"====="标题挡住（那是解析器直接 SyntaxError 的坑）。 */
const say = (...a) => { if (!AS_JSON) console.log(...a); };
say("===== 🚀 强势回踩「预挂限价 = MA10」成交审计（只读）=====");
say("窗口 " + DATES[START] + " → " + DATES[END] + "（" + (END - START + 1) + " 天）· 复算 " + elapsed.toFixed(1) + "s" +
  " · 往返成本 " + COST + "%");
say("清单行 " + rows.length + "（页面显示的那 top 15）· 其中**没有预挂价**（当日涨停附近，规则不给价）" + noPrice + " 行" +
  " · 有价可审 " + auditable.length + " 行 · 次日开盘买不到的 " + out.entryBlocked + " 行");
say("口径对拍（末日 " + DATES[liveDayIdx] + "，复算 vs 生产 ctx）：" + (selfCheck ? "✓ 逐只相同" : "✗ **不一致**（形态口径可能已漂）"));
say("⚠ 本表与 `ls_fill_audit.js` 一样是**绝对收益**（不是池内超额）；`RS_EV` / 闸门文案引的是**池内超额**（带 10 日冷却、全事件）⇒ **两者不可比**。");

HS.forEach(h => {
  const oK = "open" + h, lK = "limit" + h;
  const mAll = mean(auditable.map(r => r.ret[oK])), mFO = mean(F.map(r => r.ret[oK]));
  const mFL = mean(F.map(r => r.ret[lK])), mMO = mean(M.map(r => r.ret[oK]));
  const b = { n: auditable.length, filled: F.length, fillRate: +(F.length / auditable.length * 100).toFixed(1),
    openAll: mAll, openFilled: mFO, limitFilled: mFL, openMissed: mMO,
    priceEffect: (mFL != null && mFO != null) ? mFL - mFO : null,
    selectionEffect: (mFO != null && mAll != null) ? mFO - mAll : null };
  out.byH[h] = b;
  say("\n── " + h + " 日 ──");
  say("  触发 " + b.n + " · 限价单能成交 " + b.filled + " ⇒ 成交率 **" + b.fillRate + "%**（挂不到 " + (b.n - b.filled) + " 笔）");
  say("  对照口径（全部按次日开盘成交）" + pct(b.openAll));
  say("  规则写法（限价单，只算成交的）  " + pct(b.limitFilled));
  say("  分解：价格效应 " + b.priceEffect.toFixed(2) + "pp（同一批交易）· 选择效应 " + b.selectionEffect.toFixed(2) +
    "pp（成交组 − 全部）");
  say("  挂不到的那批若按开盘买：" + pct(b.openMissed) + "（成交组 " + pct(b.openFilled) + "）");
  say("  扣 " + COST + "% 后：对照口径 " + pct(b.openAll - COST) + " · 规则写法 " + pct(b.limitFilled - COST));
});

if (SPLIT) {
  const SH = WANT || 5, oK = "open" + SH, lK = "limit" + SH;
  /* ⚠ 口径声明：这里报的是**绝对净收益**（不是池内超额）。`ls_fill_audit.js --split` 报的是
   *   **池内超额**（减当日全池等权，数据来自 panelDays 的行）—— 两者**不可直接比**。
   *   这里不另造一个"全池"定义（那会变成第三套口径）；判据仍看**非重叠 t**（每 SH 天取一格）。 */
  const stat = a => { const x = a.filter(v => v != null && isFinite(v)); if (!x.length) return { n: 0, mean: null, sd: null };
    const m = x.reduce((s, v) => s + v, 0) / x.length;
    return { n: x.length, mean: m, sd: x.length > 1 ? Math.sqrt(x.reduce((s, v) => s + (v - m) * (v - m), 0) / (x.length - 1)) : null }; };
  const tIndep = (arr, key) => {
    const byDay = {};
    arr.forEach(r => { if (r.ret[key] != null) (byDay[r.i] = byDay[r.i] || []).push(r.ret[key]); });
    const daily = Object.keys(byDay).map(Number).sort((a, b) => a - b).map(i => stat(byDay[i]).mean);
    const s = []; for (let i = 0; i < daily.length; i += SH) if (daily[i] != null) s.push(daily[i]);
    const st = stat(s); return { t: (st.n && st.sd > 0) ? st.mean / (st.sd / Math.sqrt(st.n)) : null, n: st.n, dayN: daily.length };
  };
  say("\n── 收窄层：精选（质量 A/B + 成交额 ≥2 亿）vs 非精选（" + SH + " 日 · **绝对净收益**，非池内超额）──");
  say("  " + "分组".padEnd(20) + "行数".padStart(7) + "成交率".padStart(9) + "有命中天".padStart(10) +
    "对照口径".padStart(11) + "规则写法".padStart(11) + "非重叠t".padStart(9));
  [["全部", auditable], ["精选", auditable.filter(r => r.isSelect)], ["非精选", auditable.filter(r => !r.isSelect)]]
    .forEach(([tag, arr]) => {
      const f = arr.filter(r => r.fill);
      const ti = tIndep(arr, oK);
      const b = { n: arr.length, fillRate: arr.length ? +(f.length / arr.length * 100).toFixed(1) : null,
        dayN: ti.dayN, tIndep: ti.t, nIndep: ti.n,
        openAll: mean(arr.map(r => r.ret[oK])), limitFilled: mean(f.map(r => r.ret[lK])) };
      out.split[tag] = b;
      say("  " + tag.padEnd(20) + String(b.n).padStart(7) + (b.fillRate == null ? "—" : b.fillRate + "%").padStart(9) +
        String(b.dayN).padStart(10) + pct(b.openAll).padStart(11) + pct(b.limitFilled).padStart(11) +
        (b.tIndep == null ? "—" : b.tIndep.toFixed(2)).padStart(9));
    });
  say("  ⚠ 判据仍是 |非重叠 t| ≥ 2：精选 1.95（差一点）、非精选 1.20，而**两者的差没有检验** ⇒");
  say("    只能说「没有证据说精选更好」，不能说它更差；左侧同款审计里方向还反着（−0.07% 对 +0.31%）⇒ 两层都只当工程约束。");
  say("  ⚠ 右侧那条闸门（只在放量档）与「长样本推翻放量最强」的冲突见 leftside_core 的 RS_EV.caveat（待重估）。");
  say("  ⚠ 口径提醒：本表是**绝对收益**；`RS_EV` / 闸门文案引的是**池内超额**（且带 10 日冷却、全事件）⇒ **两者不可比**。");
}

if (CODE) {
  out.detail = rows.filter(r => r.code === CODE);
  say("\n── " + CODE + " 的逐笔命中（含没有预挂价的行）──");
  say(["日        ", "r20%", "距MA10%", "预挂价", "次日低", "成交?", "精选", "5日对照", "5日限价"].join("\t"));
  out.detail.forEach(r => say([r.date, r.r20, r.dev10, r.limit == null ? "（无价）" : r.limit,
    r.nextLow == null ? "—" : r.nextLow, r.fill === true ? "✓" : (r.fill === false ? "✗ 挂不到" : "—"),
    r.isSelect ? "是" : "否", pct(r.ret.open5), pct(r.ret.limit5)].join("\t")));
}

/* ── 买法候选的**预注册留出检验**（`--holdout`）：现行「预挂限价 = MA10」vs 候选「次日开盘市价」──
 * 设计与判据冻结在 `src/core/gate_candidates.js` 的 `EXEC_CANDIDATES`；统计量在 `src/core/exec_eval.js`
 * （**唯一实现**，左侧那个工具用的是同一份）。
 *   · 政策 A（现行）= 预挂 MA10：**没成交的那笔不交易**（计 0），成交的按 MA10 买入；
 *   · 政策 B（候选）= 次日开盘市价：全部按次日开盘买入；开盘一字涨停买不到 ⇒ 那笔也计 0；
 *   · 每笔扣往返成本；逐日取平均 ⇒ 逐日配对，`d = B − A` 是"纯买法差"；
 *   · 留出段 = `max(CFG.PROMOTION.minHoldoutDays, minWindows × h)`（沿用既有规则，不看结果）。 */
if (HOLDOUT) {
  const EXEC = require(path.join(ROOT, "src", "core", "exec_eval.js"));
  /* ⚠ 面板**永远按 [3,5,10] 算**（同 @ls_fill_audit 的理由）：样本不随 `--h` 漂。 */
  const EH = WANT || 5, oK = "open" + EH, lK = "limit" + EH;
  const byDay = {};
  auditable.forEach(r => {
    const b = (r.ret[oK] != null) ? r.ret[oK] - COST : 0;      /* 开盘买不到 ⇒ 不交易 */
    const a = r.fill ? (r.ret[lK] != null ? r.ret[lK] - COST : 0) : 0;
    (byDay[r.i] = byDay[r.i] || []).push({ a: a, b: b });
  });
  const daily = Object.keys(byDay).map(Number).sort((x, y) => x - y)
    .map(i => ({ i: i, a: mean(byDay[i].map(r => r.a)), b: mean(byDay[i].map(r => r.b)) }));
  const E = EXEC.evalExec(daily, { h: EH, minWindows: CFG.PROMOTION.minWindows,
    minTIndep: CFG.PROMOTION.minTIndep, minHoldoutDays: CFG.PROMOTION.minHoldoutDays });
  out.exec = { h: EH, pendingKey: "rsEntryOpenMarket", ...E };
  const T = E.train, Hh = E.holdout;
  say("\n── 买法候选「次日开盘市价」（= 高开也追）的**预注册留出检验** ──（" + EH + " 日 · 成本已逐笔扣）");
  say("  切分规则（沿用 CFG.PROMOTION，不看结果）：留出段 = max(" + CFG.PROMOTION.minHoldoutDays + ", " +
    CFG.PROMOTION.minWindows + "×" + EH + ") = **" + E.holdoutDays + " 个交易日** ⇒ 训练 " + T.days + " 天 / 留出 " + Hh.days + " 天");
  say("  " + "段".padEnd(8) + "日均A(限价)".padStart(12) + "日均B(开盘)".padStart(12) + "配对差B−A".padStart(12) +
    "非重叠t(B)".padStart(11) + "非重叠t(差)".padStart(12) + "窗口".padStart(7));
  [["训练段", T], ["留出段", Hh], ["全样本", E.all]].forEach(([tag, S]) => say("  " + tag.padEnd(8) +
    pct(S.meanA).padStart(12) + pct(S.meanB).padStart(12) + pct(S.meanDiff).padStart(12) +
    (S.tB.t == null ? "—" : S.tB.t.toFixed(2)).padStart(11) + (S.tD.t == null ? "—" : S.tD.t.toFixed(2)).padStart(12) +
    String(S.tB.n).padStart(7)));
  say("  五条判据（合取；**全样本只作披露、不作判据**）：");
  E.criteria.forEach((c, k) => say("    " + (c.ok ? "✓" : "✗") + " " + (k + 1) + ". " + c.key + " ｜ " +
    (Array.isArray(c.v) ? c.v.map(x => x == null ? "—" : (typeof x === "number" ? x.toFixed(2) : x)).join(" / ")
      : (c.v == null ? "—" : c.v.toFixed(2)))));
  say("  ⇒ **" + (E.pass ? "通过" : "不通过") + "**：" + E.next);
}

if (AS_JSON) { console.log(JSON.stringify(out, null, 1)); process.exit(selfCheck ? 0 : 1); }
say("\n⚠ 这不是选股规则，也不改任何默认值：它只量「照这行字挂 MA10 单，会买到哪些、买不到哪些」。" +
  (selfCheck ? "" : " ★ 口径对拍未过，请先查 leftside_core 的右侧形态是否改过。"));
process.exit(selfCheck ? 0 : 1);
