/* =============================================================================
 * ls_fill_audit.js — 「左侧预挂限价 = 今收」这张单到底成不成交？（只读）
 *
 * 为什么需要它：`leftside_watch.js` / 看板「左侧预挂单」栏给的那一列**预挂限价 = 今收**，
 *   文案的依据是**一个例子**（002281：转折日开盘仅高于前收盘 0.37%，等确认再买贵 11%）——
 *   那说的是「买到的价格更好」，但它没回答另一半：**挂不挂得到**。
 *   而限价买单只在"次日跌回前收"时成交 ⇒ 它会**系统性漏掉高开的那批**。
 *   这个脚本把两半都量出来：成交率 + 价格效应 + 选择效应（口径见下）。
 *
 * 口径（与 `node src/server/leftside_watch.js --verify` **同一份面板样本**）：
 *   · 命中集合 = `picks_core.panelDays` 的面板行，条件与 `leftside_core.verify` 逐字同款：
 *       low  = 距MA60 < 0 且 61日区间位 ≤ 35%
 *       turn = low + 当日涨 ≥ 2% + 量比 ≥ 1.3
 *   · 开盘口径 = 面板的 `fo{h}`（= `picks_gates.entryOpenAt` 的**次日开盘价**，开盘买不到的没有值）
 *   · 限价口径 = 成交则按**当日收盘**买入（规则写的预挂价）；成交判据 = 次日 **low ≤ 当日收**
 *   · 毛收益 = 第 h 日收盘 / 买入价 − 1；扣往返成本另外单列（`CFG.roundTripCostPct`）
 *
 * ★ 实测（2026-10-01 · 570 天面板 · 8814 次有前瞻值的触发）：
 *   · 限价单成交率 **88.9%**（3/5/10 日期限同）；挂不到的 11.1% 是**高开**那批。
 *   · 5 日毛均值：全部按开盘成交 **+2.02%**（= verify 表印的那一格）· 规则写法 **+0.84%**。
 *   · 分解（5 日）：**价格效应 −0.39pp**（同一批交易，限价买到的价反而更差）+
 *     **选择效应 −0.79pp**（挂不到的那 979 笔按开盘买 = **+8.32%**，是成交组的 6.8 倍）。
 *   · 扣 0.30% 后：官方口径 +1.72% vs 规则写法 **+0.54%** ⇒ 这条买法自己吃掉约 **1.2pp**。
 *   ⚠ 这一条**不改任何规则**：它只回答"照这行字下单，会买到哪些、买不到哪些"。
 *     要改买法（例如高开也追）属**方法论证伪**，必须预注册 + 留出段，不许按这段结果直接改。
 *
 * ★ `--split` 另量**收窄层**：看板自己那层「精选」（质量 A/B + 成交额 ≥2 亿）到底有没有用。
 *   统计量与 `leftside_core.verify` 逐字同款（逐日平均池内超额 + 非重叠 t），只把样本切开。
 *   ★ 实测（同上，5 日 · 8814 笔）：全部命中 净超额 **−0.00%（t 0.76）** · 精选 **−0.07%（t 1.41）** ·
 *     非精选 **+0.31%（t 0.29）**；拆开看：质量 A/B **+0.01%（t 1.37）** vs C/D/无 −0.39%（t 0.32）·
 *     成交额 ≥2 亿 **−0.08%（t 1.34）** vs <2 亿 **+0.42%（t 1.23）**。
 *     ⇒ **两条支路都远不到 |t| ≥ 2、方向还偏向"被剔掉的那批"** ⇒ 「精选」是工程约束（拿得住/可操作），
 *       **不是**选股优势 —— 也就是说：**看板能点名，但没有一层已验证的"替你排序"**。
 *     ⚠ 成交额在回放里只能用 量×价 估算（实盘口径是快照 f6）⇒ 这一层是近似，只当方向读。
 *
 * 用法：
 *   node tools/ls_fill_audit.js                 # 3/5/10 日成交口径
 *   node tools/ls_fill_audit.js --h=5           # 只跑一个期限
 *   node tools/ls_fill_audit.js --code=300684   # 另打这只票的逐笔命中明细
 *   node tools/ls_fill_audit.js --split         # 另打「精选 vs 非精选」的收窄层对照
 *   node tools/ls_fill_audit.js --json          # 机器面（含 split）
 *   node tools/ls_fill_audit.js --anchor=ma60   # ★ 预挂价对照组（2026-10-10）：close(默认=今收) / ma60 / ma10
 *                                               #   只量不改默认值；三档对照结论见 docs/左侧预挂价对照.md
 * ==========================================================================*/
"use strict";
/* 入参闸门（唯一实现 `src/shared/cli_flags.js`）：`--help` 退 0、未知标志退 2，都在**任何事之前**。 */
const KNOWN = ["--h", "--code", "--split", "--holdout", "--json", "--anchor", "--help", "-h"];
const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN,
  "用法：node tools/ls_fill_audit.js [--h=3|5|10] [--code=300684] [--split] [--holdout] [--json] [--anchor=close|ma60|ma10]");
if (_g.exit !== null) process.exit(_g.exit);

const path = require("path");
const ROOT = path.join(__dirname, "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const PC = require(path.join(ROOT, "src", "core", "picks_core.js"));
const CFG = require(path.join(ROOT, "src", "core", "picks_cfg.js")).CFG;
const DATES = require(path.join(ROOT, "data", "daily_bars_long.js")).DATES_LONG;   /* 只读：逐笔明细要印日期 */
const COST = CFG.roundTripCostPct != null ? CFG.roundTripCostPct : 0.3;
const LS = { posMax: 35, chgMin: 2, volX: 1.3 };        // = signals_core.CFG.ls（规则不在这里写，只作复算口径）

const args = process.argv.slice(2);
const AS_JSON = args.indexOf("--json") >= 0;
const HOLDOUT = args.indexOf("--holdout") >= 0;
/* ⚠ 取值必须**两种写法都认**：`cli_flags` 的判据是"看 `=` 左边"，所以 `--code=300684` 能过闸门；
 *   若这里只按 `args.indexOf("--code")` 取，就会**静默忽略**它（照跑不带该参数的活）——
 *   正是 cli_flags 存在的理由。 */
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
const SPLIT = args.indexOf("--split") >= 0;
/* ★ 预挂价锚（2026-10-10 对照组；默认 close = 现行生产口径「锚今收」，逐数与加旗标前一致）：
 *   成交判据与成交价的约定三档**完全相同**（次日 low ≤ 锚 ⇒ 按锚价入账），只有锚价本身换掉 ⇒
 *   与「锚今收」的差异全部来自锚位，不掺成交规则差异。ma60/ma10 用**信号日当天**收盘后算出的均线
 *   （开盘前可得 —— 与预挂这张单的动作时点一致，无前视）。 */
const ANCH = (gs("--anchor", "close") || "close").toLowerCase();
const ANCH_LABEL = { close: "锚今收（现行默认）", ma60: "锚 MA60", ma10: "锚 MA10" };
if (!ANCH_LABEL[ANCH]) { console.error("--anchor 只接受 close|ma60|ma10（收到 " + ANCH + "）—— 绝不静默按默认跑"); process.exit(2); }
const HS = WANT ? [WANT] : [3, 5, 10];
if (WANT != null && !(WANT > 0 && WANT <= 60)) { console.error("--h 只接受 1..60（收到 " + WANT + "）"); process.exit(2); }

const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
const pct = x => x == null ? "—" : (x >= 0 ? "+" : "") + x.toFixed(2) + "%";

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error("[ls_fill_audit] " + ctx.error); process.exit(1); }
/* ⚠ 面板**永远按 [3,5,10] 算**（`panelDays` 的 end 取决于 maxH ⇒ 只请求 5 日会把窗口拉长、
 *   样本数从 8814 变成 8991）。同一份口径在不同调用下给不同样本 = 静默漂移，必须避免。 */
const panel = PC.panelDays(ctx, { horizons: [3, 5, 10] });
if (panel.error) { console.error("[ls_fill_audit] " + panel.error); process.exit(1); }
const B = ctx.bars;

/* 命中判定与 leftside_core.verify 同款（字段名就是面板存的那四个） */
const isTurn = r => r.fx_dev60 != null && r.fx_dev60 < 0 && r.f_pos != null && r.f_pos <= LS.posMax &&
  r.f_vol != null && r.f_vol >= LS.volX && r.chg1 != null && r.chg1 >= LS.chgMin;

/* ── 锚价（--anchor）：close=当日收盘（现行默认）；ma60/ma10=**信号日收盘后**算的均线（开盘前可得，无前视）。
 * 均线按 (c 数组, need) 用 WeakMap 缓存（同一根 bar 数组在 3/5/10 三个期限的循环里反复出现）；
 * 窗口含非正收盘 ⇒ 该日均价判不了（null），那一行**不进该档样本**并逐期限计数，不静默丢。 */
const _maCache = new WeakMap();
function anchorPrice(bb, i) {
  if (ANCH === "close") return bb.c[i] > 0 ? bb.c[i] : null;
  const need = ANCH === "ma60" ? 60 : 10;
  let a = _maCache.get(bb.c);
  if (!a) {
    a = new Array(bb.c.length).fill(null);
    let s = 0, bad = 0;
    for (let k = 0; k < bb.c.length; k++) {
      const v = bb.c[k];
      if (v > 0) s += v; else bad++;
      if (k >= need) { const pv = bb.c[k - need]; if (pv > 0) s -= pv; else bad--; }
      if (k >= need - 1 && bad === 0) a[k] = s / need;
    }
    _maCache.set(bb.c, a);
  }
  return a[i];
}

const out = { panelDays: panel.days.length, cost: COST, rule: LS, anchor: ANCH, anchorLabel: ANCH_LABEL[ANCH], byH: {}, rowsH: {}, detail: [], split: {} };
HS.forEach(h => {
  const foKey = "fo" + h;
  const all = [];            // { open, limit, fill }
  const picks = [];
  let noAnchor = 0;          // 锚价判不了而被剔的命中行（close 档恒 0；ma 档 = 序列不足 need 根 / 窗口含非正价）
  panel.days.forEach(d => {
    /* 当日全池等权均值（verify 的基准口径：先滤掉 null 再取均值） */
    const pool = mean(d.rows.filter(r => r[foKey] != null).map(r => r[foKey]));
    d.rows.forEach(r => {
      if (!isTurn(r) || r[foKey] == null) return;
      const bb = B[r.code];
      const i = d.i;
      if (!bb || !bb.l || !(bb.l[i + 1] > 0) || !(bb.c[i + h] > 0)) return;
      const ap = anchorPrice(bb, i);
      if (ap == null) { noAnchor++; return; }
      const limit = (bb.c[i + h] / ap - 1) * 100;
      const rec = { code: r.code, name: r.name, date: DATES[i], i: i,
        close: bb.c[i], nextOpen: bb.o ? bb.o[i + 1] : null, nextLow: bb.l[i + 1], anchor: +ap.toFixed(3),
        openRet: r[foKey], limit: limit, fill: bb.l[i + 1] <= ap + 1e-9,
        /* 收窄层要用：质量走 **point-in-time**（回放口径）；成交额**只能用 量×价 估算**
         * （`leftside_core` 的实盘口径是快照 f6，回放拿不到 ⇒ 这一点必须如实标注）。 */
        grade: ctx.gradeAt ? ctx.gradeAt(r.code, i) : (ctx.grades[r.code] || null),
        amountYi: bb.v && bb.v[i] > 0 ? bb.v[i] * 100 * bb.c[i] / 1e8 : null,
        pool: pool, exc: pool == null ? null : r[foKey] - pool };
      all.push(rec);
      if (CODE && r.code === CODE) picks.push(rec);
    });
  });
  const F = all.filter(r => r.fill), N = all.filter(r => !r.fill);
  const mAllOpen = mean(all.map(r => r.openRet)), mFO = mean(F.map(r => r.openRet)), mFL = mean(F.map(r => r.limit)), mNO = mean(N.map(r => r.openRet));
  out.byH[h] = { n: all.length, filled: F.length, fillRate: +(F.length / all.length * 100).toFixed(1),
    noAnchor: noAnchor,
    openAll: mAllOpen, openFilled: mFO, limitFilled: mFL, openMissed: mNO,
    missedLimit: mean(N.map(r => r.limit)),
    priceEffect: mFL - mFO, selectionEffect: mFO - mAllOpen };
  out.rowsH[h] = all;
  if (CODE) out.detail = out.detail.concat(picks);
});

/* ── 买法候选的**预注册留出检验**（`--holdout`）：现行「预挂限价」vs 候选「次日开盘市价」────────
 * 设计（冻结在 `src/core/gate_candidates.js` 的 `EXEC_CANDIDATES`，判据与切分规则都不许事后调）：
 *   · 政策 A（现行）= 预挂限价：**未成交的那笔不交易**（计 0，钱没投出去），成交的按限价买入；
 *   · 政策 B（候选）= 次日开盘市价：**全部按次日开盘买入**；开盘一字涨停买不到 ⇒ 那笔也计 0；
 *   · 每笔都扣往返成本（COST）；逐日取平均 ⇒ 逐日配对，`d = B − A` 就是"纯买法差"；
 *   · 留出段长度 = `max(CFG.PROMOTION.minHoldoutDays, minWindows × h)`（沿用既有规则，**不看结果**）。
 * ⚠ 两侧评估的是**同一批命中行**（含"当日涨停附近、现行不给预挂价"的行只在它们两侧都计 0 时可比）。 */
const EXEC = require(path.join(__dirname, "..", "src", "core", "exec_eval.js"));
const PCFG = require(path.join(__dirname, "..", "src", "core", "picks_cfg.js")).CFG;
const execOf = (rows, h) => {
  const byDay = {};
  rows.forEach(r => {
    const b = (r.openRet != null) ? r.openRet - COST : 0;      /* 开盘买不到 ⇒ 不交易 */
    const a = r.fill ? r.limit - COST : 0;                     /* 限价没成交 ⇒ 不交易 */
    (byDay[r.i] = byDay[r.i] || []).push({ a: a, b: b });
  });
  return Object.keys(byDay).map(Number).sort((x, y) => x - y)
    .map(i => ({ i: i, a: mean(byDay[i].map(r => r.a)), b: mean(byDay[i].map(r => r.b)) }));
};
if (HOLDOUT && ANCH !== "close") {
  /* 只记状态、不打印（--json 面必须保持纯净，人读段再解释） */
  out.exec = { skipped: "anchor != close ⇒ 冻结检验只在默认锚口径（今收）出裁决" };
} else if (HOLDOUT) {
  const EH = WANT || 5;
  const ev = EXEC.evalExec(execOf(out.rowsH[EH] || [], EH), { h: EH, minWindows: PCFG.PROMOTION.minWindows,
    minTIndep: PCFG.PROMOTION.minTIndep, minHoldoutDays: PCFG.PROMOTION.minHoldoutDays });
  out.exec = { h: EH, pendingKey: "lsEntryOpenMarket", ...ev };
}

/* ── 收窄层：看板自己那层「精选」（质量 A/B + 成交额 ≥2 亿）到底有没有用 ──────────────
 * 统计量与 `leftside_core.verify` **逐字同款**（逐日平均池内超额 + 非重叠 t），只是把样本切开。
 * ⚠ 回放里成交额只能由 量×价 估算（实盘口径是快照 f6）⇒ 这一层是**近似**，结论只当方向读。 */
const isNum = v => v != null && isFinite(v);
const statOf = a => { const x = a.filter(isNum); if (!x.length) return { n: 0, mean: null, sd: null };
  const m = x.reduce((p, q) => p + q, 0) / x.length;
  return { n: x.length, mean: m, sd: x.length > 1 ? Math.sqrt(x.reduce((p, q) => p + (q - m) * (q - m), 0) / (x.length - 1)) : null }; };
const tIndepOf = (daily, h) => { const s = []; for (let i = 0; i < daily.length; i += h) if (isNum(daily[i])) s.push(daily[i]);
  const st = statOf(s); return { n: st.n, t: (st.n && st.sd > 0) ? st.mean / (st.sd / Math.sqrt(st.n)) : null }; };
const AB = g => g === "A" || g === "B";
function groupOf(tag, h, filter, quiet) {
  const rows = (out.rowsH[h] || []).filter(filter);
  const byDay = {};
  rows.forEach(r => { if (r.exc != null) (byDay[r.i] = byDay[r.i] || []).push(r.exc); });
  const daily = Object.keys(byDay).map(Number).sort((a, b) => a - b).map(i => statOf(byDay[i]).mean);
  const raw = statOf(rows.map(r => r.openRet)), ex = statOf(rows.map(r => r.exc)), ti = tIndepOf(daily, h);
  const win = rows.length ? rows.filter(r => r.openRet > 0).length / rows.length * 100 : null;
  const o = { tag, n: rows.length, dayN: daily.length, rawMean: raw.mean, winPct: win,
    netExMean: ex.mean == null ? null : ex.mean - COST, tIndep: ti.t, nIndep: ti.n };
  out.split[tag] = o;
  if (quiet) return o;
  console.log("  " + tag.padEnd(22) + String(o.n).padStart(6) + String(o.dayN).padStart(8) +
    pct(o.rawMean).padStart(10) + (o.winPct == null ? "—" : o.winPct.toFixed(1) + "%").padStart(8) +
    pct(o.netExMean).padStart(10) + (o.tIndep == null ? "—" : o.tIndep.toFixed(2)).padStart(8) + String(o.nIndep).padStart(7));
  return o;
}
/* 收窄层（`--split`）：**先算后印** —— JSON 面也要带上它，所以在 `if (AS_JSON)` 之前跑。 */
if (SPLIT) {
  const SH = WANT || 5, quiet = AS_JSON;
  if (!quiet) {
    console.log("\n── 收窄层：看板那层「精选」（质量 A/B + 成交额 ≥2 亿）有没有用 ──（" + SH + " 日 · 与 verify 同统计量）");
    console.log("  " + "分组".padEnd(22) + "笔数".padStart(6) + "有命中天".padStart(8) + "毛均值".padStart(10) +
      "胜率".padStart(8) + "净超额".padStart(10) + "非重叠t".padStart(8) + "独立样本".padStart(7));
  }
  groupOf("全部命中", SH, () => true, quiet);
  groupOf("精选(A/B 且 ≥2亿)", SH, r => AB(r.grade) && r.amountYi != null && r.amountYi >= 2, quiet);
  groupOf("非精选", SH, r => !(AB(r.grade) && r.amountYi != null && r.amountYi >= 2), quiet);
  if (!quiet) console.log("  ── 拆开看是哪一条在起作用 ──");
  groupOf("只看质量 A/B", SH, r => AB(r.grade), quiet);
  groupOf("只看质量 C/D/无", SH, r => !AB(r.grade), quiet);
  groupOf("只看 成交额≥2亿", SH, r => r.amountYi != null && r.amountYi >= 2, quiet);
  groupOf("只看 成交额<2亿", SH, r => r.amountYi != null && r.amountYi < 2, quiet);
  if (!quiet) {
    console.log("  ⚠ 成交额在回放里只能用 量×价 估算（实盘口径是快照 f6）⇒ 这一层是**近似**，只当方向读；");
    console.log("    判据仍是 |非重叠 t| ≥ 2 —— 两条支路都远不到，所以「精选」是工程约束，不是选股优势。");
  }
}

if (AS_JSON) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }

console.log("===== 左侧「预挂限价」成交审计（只读 · 不改任何默认值）=====");
console.log("面板 " + panel.days.length + " 天 · 命中 = 距MA60<0 且 区间位≤" + LS.posMax + "% + 涨≥" + LS.chgMin +
  "% + 量比≥" + LS.volX + " · 往返成本 " + COST + "%");
console.log("预挂价锚 = " + ANCH_LABEL[ANCH] + "（成交判据：次日 low ≤ 锚；成交价按锚入账 —— 三档同一约定，差异只来自锚位）");
console.log("（与 `node src/server/leftside_watch.js --verify` 同一份面板样本；开盘口径就是它的 fo{h}）\n");
HS.forEach(h => {
  const b = out.byH[h];
  console.log("── " + h + " 日 ──");
  console.log("  触发（有前瞻值）" + b.n + " · 限价单能成交 " + b.filled + " ⇒ 成交率 **" + b.fillRate + "%**（挂不到 " + (b.n - b.filled) + " 笔" +
    (b.noAnchor ? " · 另剔锚价判不了 " + b.noAnchor + " 笔（均线窗口不足/含非正价）**" : "") + "）");
  console.log("  官方表口径（全部按次日开盘成交）" + pct(b.openAll) + "   ← verify 的 rawMean 就是这一格");
  console.log("  规则写法（限价单，只算成交的）  " + pct(b.limitFilled));
  console.log("  分解：价格效应 " + b.priceEffect.toFixed(2) + "pp（同一批交易）· 选择效应 " + b.selectionEffect.toFixed(2) +
    "pp（成交组 − 全部）");
  console.log("  挂不到的那批若按开盘买：" + pct(b.openMissed) + "（成交组按开盘 " + pct(b.openFilled) + "）· 若按锚价追进则 " + pct(b.missedLimit));
  console.log("  扣 " + COST + "% 后：官方口径 " + pct(b.openAll - COST) + " · 规则写法 " + pct(b.limitFilled - COST) + "\n");
});
if (CODE) {
  console.log("── " + CODE + " 的逐笔命中 ──");
  console.log(["日        ", "收盘", "次日开", "次日低", "成交?", "开盘口径", "限价口径"].join("\t"));
  out.detail.forEach(r => console.log([r.date, r.close.toFixed(2), r.nextOpen == null ? "—" : r.nextOpen.toFixed(2),
    r.nextLow.toFixed(2), r.fill ? "✓" : "✗ 挂不到", pct(r.openRet), pct(r.limit)].join("\t")));
}
if (SPLIT) {
  const SH = WANT || 5;
  console.log("\n── 收窄层：看板那层「精选」（质量 A/B + 成交额 ≥2 亿）有没有用 ──（" + SH + " 日 · 与 verify 同统计量）");
  console.log("  " + "分组".padEnd(22) + "笔数".padStart(6) + "有命中天".padStart(8) + "毛均值".padStart(10) +
    "胜率".padStart(8) + "净超额".padStart(10) + "非重叠t".padStart(8) + "独立样本".padStart(7));
  Object.keys(out.split).forEach(k => {
    if (k === "只看质量 A/B") console.log("  ── 拆开看是哪一条在起作用 ──");
    const o = out.split[k];
    console.log("  " + k.padEnd(22) + String(o.n).padStart(6) + String(o.dayN).padStart(8) +
      pct(o.rawMean).padStart(10) + (o.winPct == null ? "—" : o.winPct.toFixed(1) + "%").padStart(8) +
      pct(o.netExMean).padStart(10) + (o.tIndep == null ? "—" : o.tIndep.toFixed(2)).padStart(8) + String(o.nIndep).padStart(7));
  });
  console.log("  ⚠ 成交额在回放里只能用 量×价 估算（实盘口径是快照 f6）⇒ 这一层是**近似**，只当方向读；");
  console.log("    判据仍是 |非重叠 t| ≥ 2 —— 两条支路都远不到，所以「精选」是工程约束，不是选股优势。");
}
if (HOLDOUT && out.exec && out.exec.skipped) {
  console.log("\n⚠ --holdout 是**预注册检验**，冻结口径就是默认锚「今收」（gate_candidates.lsEntryOpenMarket）；" +
    "给了 --anchor=" + ANCH + " ⇒ **不出裁决**（免得拿对照档的数冒充冻结检验）。去掉 --anchor 再跑判据命令。");
} else if (HOLDOUT && out.exec) {
  const E = out.exec, T = E.train, Hh = E.holdout;
  const fmt = x => x == null ? "—" : (x >= 0 ? "+" : "") + x.toFixed(2) + "%";
  const tt = x => x == null ? "—" : x.toFixed(2);
  console.log("\n── 买法候选「次日开盘市价」（= 高开也追）的**预注册留出检验** ──（" + E.h + " 日 · 成本已逐笔扣）");
  console.log("  切分规则（沿用 CFG.PROMOTION，不看结果）：留出段 = max(" + PCFG.PROMOTION.minHoldoutDays + ", " +
    PCFG.PROMOTION.minWindows + "×" + E.h + ") = **" + E.holdoutDays + " 个交易日** ⇒ 训练 " + T.days + " 天 / 留出 " + Hh.days + " 天");
  console.log("  " + "段".padEnd(8) + "日均A(限价)".padStart(12) + "日均B(开盘)".padStart(12) + "配对差B−A".padStart(12) +
    "非重叠t(B)".padStart(11) + "非重叠t(差)".padStart(12) + "窗口".padStart(7));
  [["训练段", T], ["留出段", Hh], ["全样本", E.all]].forEach(([tag, S]) => console.log("  " + tag.padEnd(8) +
    fmt(S.meanA).padStart(12) + fmt(S.meanB).padStart(12) + fmt(S.meanDiff).padStart(12) +
    tt(S.tB.t).padStart(11) + tt(S.tD.t).padStart(12) + String(S.tB.n).padStart(7)));
  console.log("  五条判据（合取；**全样本只作披露、不作判据**）：");
  E.criteria.forEach((c, k) => console.log("    " + (c.ok ? "✓" : "✗") + " " + (k + 1) + ". " + c.key +
    " ｜ " + (Array.isArray(c.v) ? c.v.map(x => x == null ? "—" : (typeof x === "number" ? x.toFixed(2) : x)).join(" / ") : (c.v == null ? "—" : c.v.toFixed(2)))));
  console.log("  ⇒ **" + (E.pass ? "通过" : "不通过") + "**：" + E.next);
}
console.log("⚠ 这不是选股规则，也不改任何默认值：它只量「照这行字下单，会买到哪些、买不到哪些」。");
