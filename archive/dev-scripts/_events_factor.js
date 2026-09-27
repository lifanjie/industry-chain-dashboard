#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * _events_factor.js — 事件驱动回测（研究脚本，纯增量，不碰生产链）
 *
 * 回答的问题：7 类事件（解禁/龙虎榜/大宗/机构调研/业绩预告/融资融券/财报披露）
 * 能不能预测「事件日 → 后续收益」？这是把事件从「界面展示」升级为「参与排序因子」
 * 之前的**第一步测量**（与 news_measure / charCheck 同一哲学：先量、再上线）。
 *
 * 口径（与 panelDays / leftside_core.verify 完全同一套）：
 *   · fo{h}  次日开盘入场 → 持有 h 日后收盘（真实拿得到的价格，不是收盘价回测）
 *   · 超额   fo{h} − 当日全池 fo{h} 均值（去掉大盘 beta）
 *   · 非重叠 t  按「事件日」聚合后每 h 天取一格（h>1 时重叠窗口会高估显著性）
 *
 * 用法：
 *   node _events_factor.js            # 全部事件类型 + 关键分档
 *   node _events_factor.js --type dz  # 只看某一类
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const PC = require("../../src/core/picks_core.js");

const DIR = path.resolve(__dirname, "../..");
const HS = [1, 3, 5, 10, 20];
const TYPE = process.argv.indexOf("--type") >= 0 ? process.argv[process.argv.indexOf("--type") + 1] : null;

/* ---------- 统计工具（与 leftside_core.verify 同一套） ---------- */
const isNum = v => v != null && isFinite(v);
function stats(a) {
  const x = a.filter(isNum);
  if (!x.length) return { n: 0, mean: null, sd: null, win: null };
  const m = x.reduce((p, q) => p + q, 0) / x.length;
  return { n: x.length, mean: m,
    sd: x.length > 1 ? Math.sqrt(x.reduce((p, q) => p + (q - m) * (q - m), 0) / (x.length - 1)) : null,
    win: x.filter(v => v > 0).length / x.length * 100 };
}
/* 非重叠 t：每 h 天取一格（h=1 全是独立观测） */
function tIndep(daily, h) {
  const s = [];
  for (let i = 0; i < daily.length; i += h) if (isNum(daily[i])) s.push(daily[i]);
  const st = stats(s);
  return { n: st.n, t: (st.n && st.sd > 0) ? st.mean / (st.sd / Math.sqrt(st.n)) : null };
}
const fmt = v => v == null ? "  —" : (v > 0 ? "+" : "") + v.toFixed(2);

/* ---------- 事件抽取：返回 [{ code, date(YYYYMMDD), label }] ---------- */
function extract(EV) {
  const out = [];
  const norm = d => String(d || "").slice(0, 10).replace(/-/g, "");
  Object.keys(EV).forEach(code => {
    const e = EV[code];
    /* ② 龙虎榜：上榜日；分档按上榜原因里买/卖方向 */
    (e.lh || []).forEach(x => {
      const d = norm(x.d); if (!d) return;
      const exp = String(x.exp || "");
      const dir = /卖/.test(exp) ? "卖方" : (/买/.test(exp) ? "买方" : "中性");
      out.push({ code, date: d, kind: "龙虎榜", label: "龙虎榜", sub: dir, meta: exp });
    });
    /* ③ 大宗：溢价率分档 */
    (e.dz || []).forEach(x => {
      const d = norm(x.d); if (!d) return;
      const pm = x.pm;
      const sub = pm == null ? "无溢价" : (pm >= 3 ? "溢价≥3%" : (pm <= -3 ? "折价≤-3%" : "平价"));
      out.push({ code, date: d, kind: "大宗", label: "大宗", sub: sub, meta: "溢价" + (pm == null ? "—" : pm + "%") });
    });
    /* ④ 机构调研 */
    (e.dy || []).forEach(x => {
      const d = norm(x.d); if (!d) return;
      out.push({ code, date: d, kind: "调研", label: "机构调研", sub: "全", meta: x.obj || "" });
    });
    /* ⑤ 业绩预告：预增 vs 预减 */
    (e.yg || []).forEach(x => {
      const d = norm(x.d); if (!d) return;
      const t = String(x.t || "");
      const sub = /增/.test(t) ? "预增" : (/减|亏/.test(t) ? "预减/亏" : "其它");
      out.push({ code, date: d, kind: "业绩预告", label: "业绩预告", sub: sub, meta: t + (x.lo != null ? " " + x.lo + "~" + x.hi + "%" : "") });
    });
    /* ① 解禁（历史+未来双向；按占流通市值分档，历史段可回测） */
    (e.jj || []).forEach(x => {
      const d = norm(x.d); if (!d) return;
      const rt = x.rt;
      const sub = rt == null ? "占比未知" : (rt >= 5 ? "占比≥5%" : (rt >= 1 ? "占比1-5%" : "占比<1%"));
      out.push({ code, date: d, kind: "解禁", label: "解禁", sub: sub, meta: "占比" + (rt == null ? "—" : rt + "%") });
    });
    /* ⑦ 财报披露（预约披露日；done=true 的历史披露可回测） */
    (e.cb || []).forEach(x => {
      const d = norm(x.d); if (!d) return;
      out.push({ code, date: d, kind: "财报披露", label: "财报披露", sub: x.done ? "已披露" : "待披露", meta: (x.rd || "") + "期" });
    });
  });
  return out;
}

/* ---------- 主流程 ---------- */
function main() {
  const ctx = PC.buildCtx(DATA, {});
  if (ctx.error) { console.error("[events-factor] ctx:", ctx.error); return; }
  const built = PC.panelDays(ctx, { horizons: HS });
  if (built.error) { console.error("[events-factor] panelDays:", built.error); return; }

  /* dayIdx → { byCode, poolFo{h} } */
  const dayMap = {};
  built.days.forEach(d => {
    const byCode = {};
    d.rows.forEach(r => { byCode[r.code] = r; });
    const pool = {};
    HS.forEach(h => { pool[h] = stats(d.rows.map(r => r["fo" + h])).mean; });
    dayMap[d.i] = { byCode: byCode, pool: pool };
  });

  const EV = require("../../data/events_data.js").EVENTS || {};
  const all = extract(EV);
  /* 可回测 = 事件日能落到面板内（有 fo{h} 前瞻）；否则为「未来/超出面板」 */
  const inPanel = x => { const i = ctx.dayIdxOfDate(x.date); return i != null && dayMap[i] != null; };
  const hist = all.filter(inPanel);
  const fut = all.filter(x => !inPanel(x));

  console.log("=== 事件驱动回测（fo{h} 次日开盘 · 超额=fo{h}−全池均值 · 非重叠 t）===");
  console.log("面板 " + built.days.length + " 天（" + (ctx.ymdOf(built.days[0].i) || "") + " ~ " +
    (ctx.ymdOf(built.days[built.days.length - 1].i) || "") + "）· 事件 " + all.length +
    " 条（历史可回测 " + hist.length + " / 未来或超面板 " + fut.length + "）\n");

  /* 按 kind 汇总 */
  const kinds = [];
  const seen = {};
  hist.forEach(x => { if (!seen[x.kind]) { seen[x.kind] = 1; kinds.push(x.kind); } });
  if (TYPE) { /* 只跑指定类型 */ }

  kinds.forEach(kind => {
    const evs = hist.filter(x => x.kind === kind);
    if (TYPE && kind !== TYPE) return;
    console.log("■ " + kind + "（" + evs.length + " 条）");
    /* 全组 */
    printGroup(evs, "  全组", dayMap, ctx);
    /* 分档 */
    const subs = [];
    const seenSub = {};
    evs.forEach(x => { if (!seenSub[x.sub]) { seenSub[x.sub] = 1; subs.push(x.sub); } });
    if (subs.length > 1) subs.forEach(s => printGroup(evs.filter(x => x.sub === s), "  " + s, dayMap, ctx));
    console.log("");
  });

  /* 未来事件提示 */
  if (fut.length) {
    console.log("⚠ 未来/超面板事件 " + fut.length + " 条（解禁/财报披露的未来段 + 面板尾段），本次不纳入回测。");
  }
}

/* 一组事件 → 逐日超额 → 非重叠 t */
function printGroup(evs, label, dayMap, ctx) {
  const dayExcess = {};   // date → h → [excess]
  evs.forEach(x => {
    const i = ctx.dayIdxOfDate(x.date);
    if (i == null) return;
    const d = dayMap[i];
    if (!d) return;
    const row = d.byCode[x.code];
    if (!row) return;
    HS.forEach(h => {
      if (isNum(row["fo" + h]) && isNum(d.pool[h])) {
        (dayExcess[x.date] = dayExcess[x.date] || {})[h] = (dayExcess[x.date][h] || []);
        dayExcess[x.date][h].push(row["fo" + h] - d.pool[h]);
      }
    });
  });
  const dates = Object.keys(dayExcess).sort();
  /* 逐日均值序列（每个事件日先取均值，避免同一天多票重复计数） */
  const daily = {}; HS.forEach(h => { daily[h] = []; });
  dates.forEach(dt => {
    HS.forEach(h => {
      const a = (dayExcess[dt] || {})[h];
      if (a && a.length) daily[h].push(stats(a).mean);
    });
  });
  const line = HS.map(h => {
    const st = stats(daily[h]);
    const ti = tIndep(daily[h], h);
    return h + "日 " + fmt(st.mean) + "% (n=" + st.n + "/win " + (st.win == null ? "—" : st.win.toFixed(0) + "%") +
      ", t=" + (ti.t == null ? "—" : ti.t.toFixed(2)) + ", 独立" + ti.n + ")";
  }).join("  |  ");
  console.log("  " + label + "  事件日 " + dates.length + "：" + line);
}

main();
