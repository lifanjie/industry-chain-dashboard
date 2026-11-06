#!/usr/bin/env node
/* =============================================================================
 * lhb_archive.js — 「龙虎榜 / 涨停板」每日池落盘与回放（2026-11-06 新增）
 *
 * 预注册判据在 `docs/lhb_snapshot_prereg.md`：P1 冻结 / P2 可回放 / P3 覆盖 / P4 不伪造 /
 *   P5 幂等原子 / P6 门禁不变弱。本文件只做三件事：
 *     ① `--days=N --apply`：回填最近 N 个交易日的池 + 龙虎榜 + 涨停原因（按日升序，前一日先落盘）；
 *     ② `--verify[=DAY]`：**不联网**，从存档的池重算 stats，与保存时逐项对拍（P2）；
 *     ③ `--list`：列出已落盘的日子。
 *
 * 为什么回填要按“升序”：某天的晋级率依赖**前一日**的池；先落前一日，后一天读到的就是冻结值
 *   ⇒ P2 的「重算 == 保存」才成立（否则保存时用的是已经会漂的上游实时值）。
 *
 * 默认 dry-run（只显示会做什么）；`--apply` 才写盘。每日自动落盘由 `chain_late` 在 21:00–21:40
 *   调 `captureDay`（那时龙虎榜已发布），页面侧 `lhb_live.build()` 在 15:05 后也会自愈落盘。
 * ==========================================================================*/
"use strict";
const path = require("path");
const { DATA } = require("../../data_root.js");
const L = require("../fetch/lhb_live.js");
const S = require("../shared/lhb_store.js");
const T = require("../shared/trading_days.js");
const CF = require("../shared/cli_flags.js");

const pad2 = n => String(n).padStart(2, "0");
const ymd = d => d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
const sleep = ms => new Promise(r => setTimeout(r, ms));
const P = L._pure;

function daysBack(n, end) {
  let ds = (T.dates() || []).filter(d => d <= end);
  let trading = false;
  try { trading = !!T.isTradingDay(end); } catch (e) { trading = false; }
  if (trading && (!ds.length || ds[ds.length - 1] !== end)) ds = ds.concat([end]);
  return ds.slice(Math.max(0, ds.length - n));
}

async function captureDay(day, opts) {
  const o = opts || {};
  const r = await L.snapshot(day, { noSave: false, forceSave: !!o.force });
  const out = {
    ok: !!(r && r.ok), day: (r && r.day) || day,
    zt: r.zt ? r.zt.count : 0, zb: r.zb ? r.zb.count : 0,
    lhb: r.lhb ? { day: r.lhb.day, count: r.lhb.count } : null,
    reasons: r.zt ? r.zt.reasons : null,
    archive: r.archive || null, error: r.error || null
  };
  /* 日志报**落盘后的实际值**（不是刚抓到的值）：store 可能保留更早的冻结池（不覆盖），
   *   两者在 2026-11-06 的 11-04 上确实不同（抓 118 / 存 112）—— 报抓取值会让人以为存的是它。 */
  const saved = S.load(out.day);
  out.stored = saved ? { zt: (saved.zt.rows || []).length, zb: (saved.zb.rows || []).length,
    lhb: saved.lhb ? { day: saved.lhb.day, count: (saved.lhb.rows || []).length } : null } : null;
  if (o.log) {
    const a = out.archive || {}, st = out.stored;
    o.log("[lhb-archive] " + out.day + " 抓取 涨停 " + out.zt + " / 炸板 " + out.zb +
      " / 龙虎榜 " + (out.lhb ? (out.lhb.day + " " + out.lhb.count + " 只") : "未发布") +
      " / 原因 " + (out.reasons ? (out.reasons.matched + "/" + out.reasons.total) : "—") +
      (st ? " ⇒ 存档 " + st.zt + "/" + st.zb + "/" + (st.lhb ? st.lhb.count : "—") : "") +
      (a.frozen ? (a.saved ? " ⇒ 已落盘" : (a.error ? " ⇒ ✗ " + a.error : " ⇒ 无变化")) : " ⇒ 未冻结（15:05 后落盘）"));
  }
  /* 晚窗顺手把当天并入 246 天历史池并重建 stats（页面分析区只读 stats；失败不影响存档） */
  if (o.syncHistory) {
    try {
      const H = require("./lhb_history.js");
      const h = await H.syncDay(out.day);
      const st = H.buildStats({ apply: true });
      if (o.log) o.log("[lhb-archive] 历史池 " + out.day + "：" + (h && h.count || 0) + " 只；stats " + (st.ok ? st.stats.window.days + " 天" : "✗ " + st.error));
    } catch (e) { if (o.log) o.log("[lhb-archive] 历史池同步失败：" + (e && e.message || e)); }
    /* H7b 前瞻复核：冻结概率表写当日预测 + 给上一份打 hit；失败不影响存档 */
    try {
      const PM = require("./lhb_prob_monitor.js");
      const pm = PM.capture(out.day, { apply: true });
      if (o.log) o.log("[lhb-archive] H7b 前瞻 " + out.day + "：" + (pm.ok ? (pm.count + " 行 / 打标 " + pm.labeled) : "✗ " + pm.error));
    } catch (e) { if (o.log) o.log("[lhb-archive] H7b 前瞻失败：" + (e && e.message || e)); }
  }
  return out;
}

/* 从存档重算 stats：不联网，只读 prev2/prev/day 三个档 + 纯函数（P2） */
function replay(day, dir) {
  const s = S.load(day, dir);
  if (!s) return { ok: false, error: "无存档" };
  const prevDay = P.prevTradingDay(day);
  const prev = prevDay ? S.load(prevDay, dir) : null;
  const prev2Day = prevDay ? P.prevTradingDay(prevDay) : null;
  const prev2 = prev2Day ? S.load(prev2Day, dir) : null;
  const pools = [];
  if (prev2) pools.push({ day: prev2.day, zt: prev2.zt, zb: prev2.zb });
  if (prev) pools.push({ day: prev.day, zt: prev.zt, zb: prev.zb });
  pools.push({ day: s.day, zt: s.zt, zb: s.zb });
  const series = P.seriesOf(pools);
  const cur = series[series.length - 1] || null;
  const sPrev = series.length >= 2 ? series[series.length - 2] : null;
  const pr = P.promote(prev ? prev.zt.rows : [], s.zt.rows);
  const zt = s.zt.rows.length, zb = s.zb.rows.length;
  const stats = {
    ztCount: zt, zbCount: zb, sealRate: (zt + zb) ? zt / (zt + zb) : null,
    maxLbc: s.zt.rows.reduce((m, r) => Math.max(m, r.lbc), 0),
    prom: { base: prev ? pr.base : null, hit: prev ? pr.hit : null, rate: prev ? pr.rate : null,
      fresh: prev ? pr.fresh : null, broken: prev ? pr.broken : null,
      byLbc: prev ? pr.byLbc : [], prevMissing: !prev },
    prev: sPrev ? { date: sPrev.date, zt: sPrev.zt, zb: sPrev.zb, sealRate: sPrev.sealRate,
      promN: sPrev.promN, baseN: sPrev.baseN, promRate: sPrev.promRate, missing: !!sPrev.missing } : null,
    delta: P.deltaOf(cur, sPrev)
  };
  return { ok: true, day: s.day, stats: stats, saved: s.stats || null, prev: prevDay, prev2: prev2Day };
}

function diffStats(a, b, path, out) {
  const A = a || {}, B = b || {};
  const keys = new Set(Object.keys(A).concat(Object.keys(B)));
  keys.forEach(k => {
    if (k === "byLbc") {
      const x = JSON.stringify(A[k] || []), y = JSON.stringify(B[k] || []);
      if (x !== y) out.push(path + "." + k);
      return;
    }
    const x = A[k], y = B[k];
    if (typeof x === "number" && typeof y === "number") { if (Math.abs(x - y) > 1e-9) out.push(path + "." + k + "（" + x + " ≠ " + y + "）"); return; }
    if (x && y && typeof x === "object" && typeof y === "object") { diffStats(x, y, path + "." + k, out); return; }
    if (x !== y) out.push(path + "." + k + "（" + JSON.stringify(x) + " ≠ " + JSON.stringify(y) + "）");
  });
  return out;
}

function verifyDay(day, dir) {
  const s = S.load(day, dir);
  if (!s) return { ok: false, day: day, error: "无存档", diffs: [] };
  const prevDay = P.prevTradingDay(day);
  const prev = prevDay ? S.load(prevDay, dir) : null;
  /* 最早那天的前一交易日没归档 ⇒ 它的 prom 是抓取时用实时前一日算的，回放无法复现；
   * 这不是失败，是"seed 日"，如实标出并跳过（P2 只抽查有前档的日子）。 */
  if (!prev) return { ok: true, seed: true, day: day, diffs: [], prev: prevDay,
    reasonRate: s.reasons && s.reasons.total ? s.reasons.matched / s.reasons.total : null,
    lhbDay: s.lhb ? s.lhb.day : null };
  const r = replay(day, dir);
  if (!r.ok) return { ok: false, day: day, error: r.error, diffs: [] };
  const diffs = diffStats(r.saved, r.stats, "stats", []);
  const reasonRate = s.reasons && s.reasons.total ? s.reasons.matched / s.reasons.total : null;
  return { ok: diffs.length === 0, day: day, diffs: diffs, prev: r.prev, prev2: r.prev2,
    reasonRate: reasonRate, lhbDay: s.lhb ? s.lhb.day : null };
}

/* ---------------- CLI ---------------- */
if (require.main === module) {
  const argv = process.argv.slice(2);
  const KNOWN = ["--days", "--day", "--apply", "--json", "--verify", "--list", "--force"];
  const USAGE = "用法：node src/server/lhb_archive.js [--days=10] [--day=YYYY-MM-DD] [--apply] [--force] [--verify[=YYYY-MM-DD]] [--list] [--json]";
  const g = CF.apply(argv, KNOWN, USAGE);
  if (g.exit !== null) process.exit(g.exit);
  const empty = CF.emptyValued(argv, ["--days", "--day", "--verify"]);
  if (empty.length) { console.error("✗ 显式空值：" + empty.join("、") + "\n" + USAGE); process.exit(2); }
  const APPLY = CF.has(argv, "--apply"), JSONOUT = CF.has(argv, "--json"), FORCE = CF.has(argv, "--force");
  const dayArg = CF.value(argv, "--day", "");
  const daysArg = CF.value(argv, "--days", "10");
  const n = parseInt(daysArg, 10);
  if (!isFinite(n) || n < 1 || n > 60) { console.error("✗ --days 必须是 1..60 的整数（收到 " + JSON.stringify(daysArg) + "）"); process.exit(2); }
  const today = ymd(new Date());
  const target = dayArg ? L._pure.dash(dayArg) : today;

  (async () => {
    /* --list */
    if (CF.has(argv, "--list")) {
      const rows = S.list();
      if (JSONOUT) { console.log(JSON.stringify(rows, null, 1)); return; }
      console.log("存档：" + rows.length + " 天（" + (rows.length ? rows[rows.length - 1].day + " ~ " + rows[0].day : "空") + "）");
      rows.forEach(r => console.log("  " + r.day + "  涨停 " + String(r.zt).padStart(3) + " / 炸板 " + String(r.zb).padStart(2) +
        " / 龙虎榜 " + (r.lhbDay ? r.lhbDay + " " + r.lhb + "只" : "—") + " / 原因 " + (r.reasons == null ? "—" : r.reasons) +
        "  " + (r.savedAt || "")));
      return;
    }

    /* --verify[=DAY] */
    if (CF.has(argv, "--verify")) {
      const v = CF.value(argv, "--verify", "");
      const days = v ? [L._pure.dash(v)] : S.list().map(x => x.day);
      if (!days.length) { console.error("✗ 还没有任何存档可复核；先跑 --days=N --apply"); process.exit(1); }
      let bad = 0;
      const out = [];
      days.forEach(d => {
        const r = verifyDay(d);
        out.push(r);
        if (!r.ok) bad++;
        if (!JSONOUT) console.log((r.ok ? (r.seed ? "• " : "✓ ") : "✗ ") + d +
          (r.seed ? "  seed（前一交易日未归档，不判）" : (r.ok ? "  回放一致" : "  " + (r.error || r.diffs.join("；")))) +
          "  原因覆盖 " + (r.reasonRate == null ? "—" : (r.reasonRate * 100).toFixed(0) + "%"));
      });
      if (JSONOUT) console.log(JSON.stringify(out, null, 1));
      process.exit(bad ? 1 : 0);
    }

    /* 回填：dry-run 只列计划；--apply 按日升序抓并落盘 */
    let days;
    if (dayArg) days = [target];
    else if (target !== today) days = [target];
    else days = daysBack(n, today);
    if (!days.length) { console.error("✗ 取不到交易日列表（trading_days 为空？）"); process.exit(1); }
    const plan = days.map(d => {
      const s = S.load(d);
      return { day: d, have: !!(s && S._pure.poolOk(s.zt) && S._pure.poolOk(s.zb)),
        zt: s && s.zt ? s.zt.rows.length : 0, lhb: s && s.lhb ? s.lhb.day : null };
    });
    if (!JSONOUT) {
      console.log("=== 每日池落盘（" + (APPLY ? "APPLY" : "dry-run") + "）· " + plan.length + " 天 ===");
      plan.forEach(p => console.log("  " + p.day + "  " + (p.have ? "已有（涨停 " + p.zt + " · 龙虎榜 " + (p.lhb || "—") + "）" : "缺档")));
    }
    if (!APPLY) {
      if (JSONOUT) console.log(JSON.stringify({ apply: false, days: plan }, null, 1));
      else console.log("\n（dry-run：没写盘。加 --apply 执行；已有档默认跳过，--force 可重抓）");
      return;
    }
    let bad = 0;
    for (const p of plan) {
      if (p.have && !FORCE) continue;
      const r = await captureDay(p.day, { log: JSONOUT ? null : console.log, force: FORCE });
      if (!r.ok) bad++;
      await sleep(400);
    }
    if (JSONOUT) console.log(JSON.stringify({ apply: true, days: plan, bad: bad }, null, 1));
    process.exit(bad ? 1 : 0);
  })().catch(e => { console.error("失败：" + (e && e.message || e)); process.exit(1); });
}

module.exports = { captureDay: captureDay, replay: replay, verifyDay: verifyDay, diffStats: diffStats, daysBack: daysBack };
