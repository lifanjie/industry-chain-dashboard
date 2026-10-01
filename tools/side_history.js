/* =============================================================================
 * side_history.js — 「近 N 个交易日里有谁亮过信号」的回看（**只读**）
 *
 * 为什么需要：三条通道（🎯低位观察 / 🎯低位转折 / 🚀强势回踩 + ⭐精选）都只是**当日快照** ——
 *   `leftside_watch.json` 每天被重算覆盖，只留当天名单。实测（2026-07~09 这 61 个交易日）：
 *   用户点名的 7 只**全都亮过**信号，但 🚀强势回踩 每只只亮 **2~7 天**、🎯低位转折 只亮 **1 天**，
 *   亮完就从面板上消失 ⇒ 当天没看就永久错过，事后也查不到"哪天亮过、之后涨了多少"。
 *
 * ⚠ 历史**一直在数据里**：面板是 `(日线 × 生产规则)` 的纯函数 ⇒ 逐日回放 `leftside_core.compute()`
 *   就能把任意一天的面板重建出来。本工具就是那个**读者**，**不是**第二份规则实现
 *   （形态判定一行都不在这里，与 `tools/rs_fill_audit.js` 同一套做法）。
 *
 * 口径（别混用）：
 *   · 判定 = 生产实现 `LS.compute()`（`pool`/`turns`/`rightSide`/`rightSelect` 四个字段）；
 *   · 收益 = **原始**收益（`picks_gates.entryOpenAt` 的次日开盘价 → 第 h 日**收盘**），
 *     **不扣**往返成本（要净额自己减 `CFG.roundTripCostPct`），**也不是**池内超额 ——
 *     池内超额的唯一口径在 `node src/server/leftside_watch.js --verify` 与 `tools/dev/_rsp_study.js`，
 *     同一个统计量两份实现必然漂移，本工具不另算一份；
 *   · 开盘一字涨停（`entryOpenAt.ok !== true`）⇒ 那笔**买不到**，不计入均值（不是"按开盘价成交"）。
 *
 * 用法：
 *   node tools/side_history.js                        # 近 20 个交易日 · 转折+回踩+精选
 *   node tools/side_history.js --days=60
 *   node tools/side_history.js --code=600641          # 只看一只
 *   node tools/side_history.js --channels=turn,right   # 只看两类
 *   node tools/side_history.js --channels=pool --days=5  # 低位观察池（很大，慎用）
 *   node tools/side_history.js --json
 *   node tools/side_history.js --write --days=10         # ★ 只此一档会**落盘**：把近 N 日留痕补进
 *                                                        #   `<数据根>/side_recent.json`（收盘链每天也会写当天那一行）
 * ==========================================================================*/
"use strict";
/* 入参闸门（唯一实现 `src/shared/cli_flags.js`）：`--help` 退 0、未知标志退 2，都在**任何事之前**。 */
const KNOWN = ["--days", "--code", "--channels", "--write", "--json", "--help", "-h"];
const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN,
  "用法：node tools/side_history.js [--days=20] [--code=600641] [--channels=turn,right,rightSelect] [--write] [--json]");
if (_g.exit !== null) process.exit(_g.exit);

const path = require("path");
const ROOT = path.join(__dirname, "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const PC = require(path.join(ROOT, "src", "core", "picks_core.js"));
const LS = require(path.join(ROOT, "src", "core", "leftside_core.js"));
const Signals = require(path.join(ROOT, "src", "core", "signals_core.js"));
const CFG = require(path.join(ROOT, "src", "core", "picks_cfg.js")).CFG;
const DATES = require(path.join(ROOT, "data", "daily_bars_long.js")).DATES_LONG;

const args = process.argv.slice(2);
const AS_JSON = args.indexOf("--json") >= 0;
const WRITE = args.indexOf("--write") >= 0;   /* ★ N342：唯一会落盘的一档（补留痕），默认全程只读 */
/* ⚠ 两种写法都认（`cli_flags` 的判据只看 `=` 左边）—— 只按 `indexOf("--days")` 取会**静默忽略** `--days=60`。 */
const valOf = k => {
  const i = args.indexOf(k);
  if (i >= 0 && args[i + 1] != null && args[i + 1][0] !== "-") return args[i + 1];
  const eq = args.filter(a => a.slice(0, k.length + 1) === k + "=")[0];
  return eq == null ? null : eq.slice(k.length + 1);
};
const gi = (k, d) => { const v = valOf(k); return v == null ? d : Number(v); };
const gs = (k, d) => { const v = valOf(k); return v == null ? d : String(v); };
const DAYS = gi("--days", 20);
const CODE = gs("--code", null);
const CH = gs("--channels", "turn,right,rightSelect").split(",").map(s => s.trim()).filter(Boolean);
const COST = CFG.roundTripCostPct != null ? CFG.roundTripCostPct : 0.3;
const HS = [5, 10];
if (!(DAYS > 0 && DAYS <= 250)) { console.error("--days 只接受 1..250（收到 " + DAYS + "）"); process.exit(2); }
/* ★ N367：`turnSelect`/`poolSelect` = 面板「精选」开关背后那两列（质量 A/B + 成交额 ≥2 亿），
 *   此前回放看不见它们 ⇒ 「推送该不该改推这一列」这类问题**无法用真数据回答**（`side_recent.json` 只存
 *   了 turn/right/select 三列）。字段名取自 `leftside_core.compute()` 的返回，**不重算任何判定**。 */
const FIELD = { pool: "pool", turn: "turns", turnSelect: "turnsSelect", poolSelect: "poolSelect",
  right: "rightSide", rightSelect: "rightSelect" };
const LABEL = { pool: "🎯低位观察", turn: "🎯低位转折", turnSelect: "🎯精选预告",
  poolSelect: "🌅精选观察", right: "🚀强势回踩", rightSelect: "⭐精选" };
for (const c of CH) if (!FIELD[c]) {
  console.error("--channels 只接受 pool,poolSelect,turn,turnSelect,right,rightSelect（收到 " + c + "）"); process.exit(2);
}

const ctx = PC.buildCtx(DATA, {});
if (ctx.error) { console.error("[side_history] " + ctx.error); process.exit(1); }
const B = ctx.bars, N = ctx.n;

/* 造「第 i 日截面」的 ctx —— 与 `tools/rs_fill_audit.js` 的 `dayCtx` **同款**（那份是首次实现）。
 * ⚠ 这是**第二份**：第三处再要回放，就该抽成模块（已在本轮 roadmap 记账）。两个坑与那份一致：
 *   ① `compute()` 自己从 `ctx.snap.stocks[code]` 建 map（字段名 price/chg/vol/amount/mainFlow），
 *      喂错形状不报错、只会让 amount/chg 全空 ⇒ 精选恒空；
 *   ② `ctx.n` 必须是 i+1 —— `stateGates` 取 t−1 用的是 `volStateAt(ctx.n - 2)`。 */
function dayCtx(i) {
  const bars = {}, snapStocks = {}, grades = {};
  ctx.stocks.forEach(st => {
    const bb = Signals.barsAt(B, st.code, i);
    if (!bb) return;
    const c = bb.c, p = c[c.length - 1], prev = c[c.length - 2];
    const vol = bb.v ? bb.v[bb.v.length - 1] : null;
    bars[st.code] = { c: c, v: bb.v, y0: bb.y0, ld: DATES[i] };
    snapStocks[st.code] = { price: p, chg: prev > 0 ? (p / prev - 1) * 100 : null, vol: vol,
      amount: (vol > 0 && p > 0) ? vol * 100 * p : null, mainFlow: null };
    grades[st.code] = ctx.gradeAt ? ctx.gradeAt(st.code, i) : (ctx.grades[st.code] || null);
  });
  return { stocks: ctx.stocks, bars: bars, grades: grades, char: ctx.char || null,
    snap: { stocks: snapStocks, ts: null, date: DATES[i], dateSrc: "replay" },
    meta: { last: DATES[i], calendarLast: DATES[i] },
    n: i + 1, volStateAt: ctx.volStateAt, error: null };
}

const START = Math.max(61, N - 1 - DAYS);
const t0 = Date.now();
const rows = [];
/* ★ `--write` = 把这几天的留痕补进 `<数据根>/side_recent.json`（**唯一写入方**仍是
 *   `src/core/side_recent.update`，这里只提供回放出来的面板）。⚠ 它**不受** `--code`/`--channels`
 *   影响：留痕记的是**当天全量**的真实名单，不是"我这次想看的那几只"。 */
const SR = WRITE ? require(path.join(ROOT, "src", "core", "side_recent.js")) : null;
let wrote = [];
for (let i = START; i <= N - 1; i++) {
  const out = LS.compute(dayCtx(i));
  if (out.error) { console.error("[side_history] compute: " + out.error); process.exit(1); }
  if (SR) { const kept = SR.update(DATA, out); if (kept) wrote = kept; }
  CH.forEach(ch => {
    (out[FIELD[ch]] || []).forEach(r => {
      if (CODE && r.code !== CODE) return;
      const bb = B[r.code];
      const ent = bb ? PC.entryOpenAt(B, r.code, i) : { ok: false, price: null };
      const fwd = {};
      HS.forEach(h => {
        const x = bb && bb.c ? bb.c[i + h] : null;
        /* 开盘腿必须尊重 `entryOpenAt.ok`：开盘一字涨停 = 买不到 ⇒ 没有收益，不是"按开盘价成交"。 */
        fwd["open" + h] = (ent.ok === true && ent.price > 0 && x > 0) ? +((x / ent.price - 1) * 100).toFixed(2) : null;
      });
      const lastC = bb && bb.c ? bb.c[bb.c.length - 1] : null;
      fwd.toLast = (ent.ok === true && ent.price > 0 && lastC > 0) ? +((lastC / ent.price - 1) * 100).toFixed(2) : null;
      rows.push({ date: DATES[i], i: i, channel: ch, code: r.code, name: r.name, seg: r.seg,
        price: r.price, chg: r.chg, entry: ent.price, entryBlocked: ent.ok !== true,
        /* ★ 末根那一日**还没有次日** ⇒ 那不是"买不到"（尚未发生 ≠ 一字涨停买不到），
         *   两者混在一起会让"可买笔数"凭空少一截（09-30 那一批全被算成买不到，实测）。 */
        pending: i + 1 >= N,
        read: ch === "turn" || ch === "pool" || ch === "turnSelect" || ch === "poolSelect"
          ? { pos: r.pos, dev60: r.dev60, volRatio: r.volRatio }
          : { r20: r.r20, dev10: r.dev10, dev60: r.dev60, pos61: r.pos61, grade: r.grade,
              amountYi: r.amountYi, hot: r.hot === true, limitHint: r.limitHint },
        fwd: fwd });
    });
  });
}
const elapsed = (Date.now() - t0) / 1000;

const mean = a => { const x = a.filter(v => v != null && isFinite(v)); return x.length ? x.reduce((s, v) => s + v, 0) / x.length : null; };
const win = a => { const x = a.filter(v => v != null && isFinite(v)); return x.length ? (x.filter(v => v > 0).length / x.length) * 100 : null; };
const pct = x => x == null ? "—" : (x >= 0 ? "+" : "") + x.toFixed(2) + "%";
const summary = CH.map(ch => {
  const rs = rows.filter(r => r.channel === ch);
  const o = { channel: ch, label: LABEL[ch], days: new Set(rs.map(r => r.date)).size, rows: rs.length,
    codes: new Set(rs.map(r => r.code)).size, pending: rs.filter(r => r.pending).length,
    buyable: rs.filter(r => !r.pending && !r.entryBlocked).length, avg: {}, win: {} };
  HS.forEach(h => { o.avg["open" + h] = mean(rs.map(r => r.fwd["open" + h])); o.win["open" + h] = win(rs.map(r => r.fwd["open" + h])); });
  o.avg.toLast = mean(rs.map(r => r.fwd.toLast)); o.win.toLast = win(rs.map(r => r.fwd.toLast));
  return o;
});

if (AS_JSON) {
  console.log(JSON.stringify({ window: [DATES[START], DATES[N - 1]], days: N - START, costPct: COST,
    channels: CH, elapsedSec: +elapsed.toFixed(1), summary: summary, rows: rows,
    wrote: SR ? wrote.map(d => d.date) : null }, null, 1));
} else {
  console.log("===== 信号回看" + (SR ? "（★ --write：已落盘留痕）" : "（只读）") + "=====");
  console.log("窗口 " + DATES[START] + " → " + DATES[N - 1] + "（" + (N - START) + " 个交易日）· 回放 " + elapsed.toFixed(1) + "s" +
    (CODE ? " · 只看 " + CODE : ""));
  if (SR) console.log("★ 已写留痕 " + wrote.length + " 天 → " + path.join(DATA, "side_recent.json") +
    "（" + wrote.map(d => d.date).join(", ") + "）");
  console.log("判定 = 生产实现 LS.compute()；收益 = 次日**开盘**买入 → 第 h 日收盘的**原始**收益（未扣往返成本 " + COST + "%、**非**池内超额）");
  console.log("⚠ 「买不到」= 次日开盘一字涨停（entryOpenAt）⇒ 不计入均值；「待次日」= 那一日就是日线末根，次日还没发生");
  console.log("");
  console.log("通道         触发天数  触发笔数  去重只数  待次日  可买      5日均    5日胜率   10日均   10日胜率  持有至今");
  summary.forEach(s => {
    console.log((s.label + "            ").slice(0, 11) + " " + String(s.days).padStart(6) + " " +
      String(s.rows).padStart(8) + " " + String(s.codes).padStart(8) + " " + String(s.pending).padStart(6) + " " +
      String(s.buyable).padStart(6) + "  " +
      pct(s.avg.open5).padStart(8) + " " + (s.win.open5 == null ? "—" : s.win.open5.toFixed(0) + "%").padStart(8) + "  " +
      pct(s.avg.open10).padStart(8) + " " + (s.win.open10 == null ? "—" : s.win.open10.toFixed(0) + "%").padStart(8) + "  " +
      pct(s.avg.toLast).padStart(8));
  });
  console.log("");
  /* 明细按「最近触发」倒序 —— 这正是用户要看的：「这两天谁亮过」。 */
  const byCode = {};
  rows.forEach(r => { (byCode[r.code] = byCode[r.code] || []).push(r); });
  const codes = Object.keys(byCode).sort((a, b) => {
    const la = byCode[a][byCode[a].length - 1], lb = byCode[b][byCode[b].length - 1];
    return lb.date < la.date ? -1 : (lb.date > la.date ? 1 : (a < b ? -1 : 1));
  });
  if (!codes.length) console.log("窗口内没有触发（把 --days 调大，或 --channels 换个通道）");
  codes.forEach(c => {
    const rs = byCode[c];
    console.log("── " + c + " " + rs[0].name + "（" + rs[0].seg + "）" + rs.length + " 次");
    rs.forEach(r => {
      const rd = r.channel === "turn" || r.channel === "pool" || r.channel === "turnSelect" || r.channel === "poolSelect"
        ? "区间位 " + (r.read.pos == null ? "—" : r.read.pos.toFixed(0)) + "% · 距MA60 " + (r.read.dev60 == null ? "—" : r.read.dev60.toFixed(1)) + "%" +
          (r.read.volRatio == null ? "" : " · 量比 " + r.read.volRatio.toFixed(2))
        : "r20 " + (r.read.r20 == null ? "—" : r.read.r20.toFixed(1)) + "% · 距MA10 " + (r.read.dev10 == null ? "—" : r.read.dev10.toFixed(2)) + "%" +
          " · 质量 " + (r.read.grade || "—") + " · 额 " + (r.read.amountYi == null ? "—" : r.read.amountYi.toFixed(2) + "亿") +
          (r.read.hot ? " · ★过热" : "");
      console.log("   " + r.date + " " + (LABEL[r.channel] + "      ").slice(0, 8) + " " + rd +
        " ⇒ 5日 " + pct(r.fwd.open5) + " · 10日 " + pct(r.fwd.open10) + " · 至今 " + pct(r.fwd.toLast) +
        (r.pending ? "（待次日开盘，尚未发生）" : (r.entryBlocked ? "（次日开盘一字涨停，买不到）" : "")));
    });
  });
  console.log("");
  console.log("提示：池内超额/统计显著性见 node src/server/leftside_watch.js --verify（本工具不另算一份）；");
  console.log("      净额 = 上面的原始收益 − " + COST + "pp（未扣费）。");
}
