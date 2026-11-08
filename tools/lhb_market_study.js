#!/usr/bin/env node
/* =============================================================================
 * lhb_market_study.js — 「市场龙头」100+ 天新样本研究（2026-11-06 新增；**只读行情，写研究数据**）
 *
 * 背景：10jqka 涨停池最早 2025-10-22；已有 246 天被 H1 用掉，凑不出 100+ 天“新样本”。
 *       日线没有题材/封单/首封 ⇒ 只能验证 **市场龙头（最高连板）**，不能验证题材龙头。
 * 预注册：docs/lhb_market_prereg.md（先写后跑；窗口 2025-03-03~2025-10-21，留出最后 100 天）。
 *
 * 口径：
 *   · 行情：腾讯不复权日线（与 tools/limitup_scan.js 同一端点）
 *   · 宇宙：pool_scan.allCodes() 过滤上市/非 ST/非北交所
 *   · 涨停：收盘≥最高−1e-6 且涨幅≥板幅−0.5pp（板幅 10/20/30/5）
 *   · streak：连续**交易日**涨停累加；停牌/断档重置
 *   · 龙头：streak 降序 → 成交额代理(close×volume)降序 → 代码升序
 *   · 基线：同日除龙头外全部涨停股；标签：下一交易日是否仍涨停
 *
 * 用法：
 *   node tools/lhb_market_study.js --from=2025-03-03 --to=2025-10-21 --apply
 *   node tools/lhb_market_study.js --eval --json
 *   node tools/lhb_market_study.js --limit=30 --apply        # 小样本冒烟（partial=true，eval 会拒）
 * ==========================================================================*/
"use strict";
const https = require("https");
const fs = require("fs");
const path = require("path");
const { DATA } = require("../data_root.js");
const T = require("../src/shared/trading_days.js");
const CF = require("../src/shared/cli_flags.js");
const A = require("../src/server/lhb_analysis.js");

let AS_JSON = false;
const TDATES = T.dates();
const DINDEX = {}; TDATES.forEach((d, i) => { DINDEX[d] = i; });
const prevTradingDay = d => (DINDEX[d] > 0 ? TDATES[DINDEX[d] - 1] : null);

const OUT = path.join(DATA, "lhb", "market_hist.json");
const EVAL = path.join(DATA, "lhb", "market_eval.json");
const SCHEMA = 1;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pad2 = n => String(n).padStart(2, "0");
const ymd = d => d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
const today = () => ymd(new Date());

/* pool_scan 的 cli_flags 跑在模块顶层：临时换 argv 再 require，加载后还原（同 limitup_scan 的做法） */
const PS = (() => {
  const _argv = process.argv, _r = require;
  process.argv = [_argv[0], __filename];
  const mod = _r(path.join(__dirname, "pool_scan.js"));
  process.argv = _argv;
  return mod;
})();

function getText(url) {
  return new Promise((res, rej) => {
    const req = https.get(url, { headers: { "User-Agent": "Mozilla/5.0", Referer: "https://gu.qq.com/" }, timeout: 25000 }, r => {
      const p = []; r.on("data", c => p.push(c));
      r.on("end", () => { try { res(new TextDecoder("gbk").decode(Buffer.concat(p))); } catch (e) { res(Buffer.concat(p).toString("utf8")); } });
    });
    req.on("error", rej); req.on("timeout", () => { req.destroy(); rej(new Error("timeout")); });
  });
}
function boardPct(code, name) {
  const n = String(name || "").toUpperCase();
  if (/ST/.test(n)) return 0.05;
  if (/^(30|688)/.test(code)) return 0.20;
  if (/^(8|920)/.test(code)) return 0.30;
  return 0.10;
}
function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + "." + process.pid + "." + Math.random().toString(16).slice(2, 8) + ".tmp";
  try { fs.writeFileSync(tmp, JSON.stringify(obj), "utf8"); fs.renameSync(tmp, p); }
  catch (e) { try { fs.unlinkSync(tmp); } catch (x) { } throw e; }
}
function readJson(p, fb) { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { return fb; } }

/* 阶段 A：批量报价，过滤上市/ST/北交所（复用 pool_scan 的 allCodes / isAlive） */
async function listedUniverse(limit) {
  const codes = PS.allCodes().filter(c => !/^(4|8|920)/.test(String(c)));
  const out = []; let unanswered = 0;
  const B = 60;
  for (let i = 0; i < codes.length; i += B) {
    const batch = codes.slice(i, i + B);
    let txt = "";
    try { txt = await getText("https://qt.gtimg.cn/q=" + batch.map(PS.sym).join(",")); }
    catch (e) { unanswered += batch.length; await sleep(200); continue; }
    batch.forEach(c => {
      const m = txt.match(new RegExp("v_" + PS.sym(c) + '="([^"]*)"'));
      if (!m) { unanswered++; return; }
      const f = m[1].split("~");
      const nm = String(f[1] || "");
      if (!nm || !isFinite(Number(f[44])) || !PS.isAlive(f)) { unanswered++; return; }
      if (/ST/i.test(nm)) return;                        /* 当前 ST：剔除（历史 ST 变更无法回溯，已在预注册写明） */
      out.push({ code: c, name: nm, floatMv: Number(f[44]) });
    });
    if (!AS_JSON && out.length && out.length % 1200 < B) console.log("  …宇宙已得 " + out.length + " 只");
    await sleep(60);
  }
  const sliced = limit && limit > 0 ? out.slice(0, limit) : out;
  return { total: codes.length, listed: sliced, unanswered };
}

/* 阶段 B：一只票的 N 根日线 → 窗口内涨停事件 + 炸板（带真实连续交易日 streak） */
async function fetchBars(code, end, bars) {
  const sym = PS.sym(code);
  const n = bars == null ? 320 : bars;
  const url = "https://web.ifzq.gtimg.cn/appstock/app/newfqkline/get?param=" + sym +
    ",day,," + end + "," + n + ",none&_var=kline_day";
  const txt = await getText(url);
  const m = txt.match(/=\s*(\{[\s\S]*\})\s*;?\s*$/);
  if (!m) throw new Error("返回不是 JSON");
  const j = JSON.parse(m[1]);
  const node = j.data && j.data[sym];
  const arr = node && (node.day || node.none || node.qfqday);
  if (!Array.isArray(arr) || !arr.length) throw new Error("没有日线");
  return arr.map(x => ({ d: String(x[0]), o: +x[1], c: +x[2], h: +x[3], l: +x[4], v: +x[5] }))
    .filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x.d) && isFinite(x.c));
}
/* ★ 2026-11-08 加炸板：炸板 = 最高触及板幅（high/p−1 ≥ 板幅−0.5pp）但未收在板上（close < high）。
 *   返回 { ups: 涨停事件[], broken: 炸板事件[] }；涨停口径与 H4 完全一致（不复权 + 0.5pp 容差）。 */
function eventsOf(bars, code, name, from, to) {
  const pct = boardPct(code, name), ups = [], broken = [];
  let streak = 0, prevD = null;
  for (let i = 1; i < bars.length; i++) {
    const p = bars[i - 1].c, c = bars[i];
    if (!(p > 0)) { streak = 0; prevD = c.d; continue; }
    /* 停牌/数据缺口：不是紧邻的上一个交易日 ⇒ 连板断 */
    const expectPrev = prevTradingDay(c.d);
    if (prevD && expectPrev && prevD !== expectPrev) streak = 0;
    const hit = (c.c / p - 1 >= pct - 0.005) && (c.c >= c.h - 1e-6);
    const brokenHit = (c.h / p - 1 >= pct - 0.005) && !hit;
    streak = hit ? streak + 1 : 0;
    prevD = c.d;
    if (c.d < from || c.d > to) continue;
    if (hit) ups.push({ d: c.d, code: code, name: name, streak: streak, amount: c.c * c.v,
      oneWord: (c.o >= c.h - 1e-6) && (c.l >= c.h - 1e-6) });
    else if (brokenHit) broken.push({ d: c.d, code: code });
  }
  return { ups: ups, broken: broken };
}

async function capture(opts) {
  const o = opts || {};
  const from = o.from, to = o.to, limit = o.limit || 0;
  if (!from || !to || from > to) throw new Error("--from/--to 不合法");
  const U = await listedUniverse(limit);
  if (U.listed.length < 3000 && !limit) throw new Error("宇宙不完整（<3000）⇒ 不发言");
  const byDay = {}, byDayBroken = {}, meta = {};
  let ok = 0, nodata = 0, fail = 0, events = 0, brokenEvents = 0, idx = 0;
  const CONC = o.concurrency || 10;
  const BARS = o.bars || 320;
  async function one(item) {
    try {
      const bars = await fetchBars(item.code, to, BARS);
      const r = eventsOf(bars, item.code, item.name, from, to);
      if (!bars.length) nodata++;
      else ok++;
      r.ups.forEach(e => { (byDay[e.d] = byDay[e.d] || []).push({ code: e.code, name: e.name, streak: e.streak, amount: Math.round(e.amount), oneWord: !!e.oneWord }); events++; });
      r.broken.forEach(b => { (byDayBroken[b.d] = byDayBroken[b.d] || []).push(b.code); brokenEvents++; });
      meta[item.code] = { name: item.name };
    } catch (e) { fail++; }
  }
  async function worker() {
    while (idx < U.listed.length) {
      const item = U.listed[idx++];
      if (idx % 500 === 0 && !AS_JSON) console.log("  …已处理 " + idx + "/" + U.listed.length + "（ok " + ok + " / fail " + fail + "）");
      await one(item);
      await sleep(20);
    }
  }
  await Promise.all(Array.from({ length: CONC }, worker));
  const allDayKeys = new Set([...Object.keys(byDay), ...Object.keys(byDayBroken)]);
  const days = [...allDayKeys].sort().map(d => {
    const zt = (byDay[d] || []).length, zb = (byDayBroken[d] || []).length;
    return { day: d, n: zt, zb: zb, breakRate: (zt + zb) ? zb / (zt + zb) : null, events: byDay[d] || [] };
  });
  const want = T.dates().filter(d => d >= from && d <= to);
  const got = new Set(days.map(d => d.day));
  const missing = want.filter(d => !got.has(d));
  const obj = { schema: SCHEMA, asOf: new Date().toISOString(), from: from, to: to,
    partial: !!limit, universe: U.total, listed: U.listed.length, ok: ok, nodata: nodata, fail: fail,
    failPct: U.listed.length ? fail / U.listed.length : null,
    days: days, expectedDays: want.length, missing: missing, events: events, brokenEvents: brokenEvents,
    meta: { engine: "tencent-newfqkline", boardPct: "10/20/30/5", tie: "streak desc → close*volume desc → code asc",
      brokenBoard: "炸板 = 最高触及板幅(high/p−1 ≥ 板幅−0.5pp) 但未收在板上" } };
  return { obj: obj, out: OUT };
}

/* 阶段 C：读盘评估（H4） */
function evaluate(file) {
  const d = readJson(file || OUT, null);
  if (!d || d.schema !== SCHEMA) return { ok: false, error: "没有 market_hist.json" };
  if (d.partial) return { ok: false, error: "partial=true（--limit 小样本），不作评估" };
  if (d.failPct != null && d.failPct > 0.02) return { ok: false, error: "fail 占比 " + (d.failPct * 100).toFixed(2) + "% > 2% ⇒ 不发言" };
  if (!d.days || d.days.length < 100) return { ok: false, error: "有效交易日 " + (d.days ? d.days.length : 0) + " < 100 ⇒ 不发言" };
  const dates = d.days.map(x => x.day);
  const map = {}; d.days.forEach(x => { map[x.day] = x.events; });
  const rows = [];
  const desc = { days: 0, leaderOneWord: 0, buyLeaderN: 0, buyLeaderHit: 0, buyBaseN: 0, buyBaseHit: 0 };
  for (let i = 0; i < dates.length - 1; i++) {
    const ev = map[dates[i]] || [], nxt = new Set((map[dates[i + 1]] || []).map(x => x.code));
    if (ev.length < 2) continue;
    const leader = ev.slice().sort((a, b) => (b.streak - a.streak) || (b.amount - a.amount) || String(a.code).localeCompare(String(b.code)))[0];
    const base = ev.filter(x => x.code !== leader.code);
    if (!base.length) continue;
    rows.push({ date: dates[i], a: base.filter(x => nxt.has(x.code)).length / base.length,
      b: nxt.has(leader.code) ? 1 : 0, nLead: 1, leader: leader.code, leaderName: leader.name, leaderStreak: leader.streak,
      oneWord: !!leader.oneWord });
    /* 描述性（不进 H4 判据）：一字板不可买；剔除一字后的“可买龙头”与可买基线 */
    desc.days++; if (leader.oneWord) desc.leaderOneWord++;
    const buy = ev.filter(x => !x.oneWord);
    if (buy.length >= 2) {
      const bl = buy.slice().sort((a, b) => (b.streak - a.streak) || (b.amount - a.amount) || String(a.code).localeCompare(String(b.code)))[0];
      const bb = buy.filter(x => x.code !== bl.code);
      desc.buyLeaderN++; desc.buyLeaderHit += nxt.has(bl.code) ? 1 : 0;
      desc.buyBaseN += bb.length; desc.buyBaseHit += bb.filter(x => nxt.has(x.code)).length;
    }
  }
  const ev = A.evalHit(rows, { holdoutDays: 100 });
  if (ev.holdout.days < 100) { ev.status = "insufficient"; ev.failed = (ev.failed || []).concat(["留出段 <100 天"]); }
  const out = { schema: 1, asOf: new Date().toISOString(), from: d.from, to: d.to,
    data: { days: d.days.length, expected: d.expectedDays, missing: d.missing.length, events: d.events,
      listed: d.listed, ok: d.ok, nodata: d.nodata, fail: d.fail, failPct: d.failPct },
    rows: rows.length, eval: ev,
    desc: { days: desc.days, leaderOneWord: desc.leaderOneWord,
      leaderOneWordRate: desc.days ? desc.leaderOneWord / desc.days : null,
      buyLeaderRate: desc.buyLeaderN ? desc.buyLeaderHit / desc.buyLeaderN : null,
      buyBaseRate: desc.buyBaseN ? desc.buyBaseHit / desc.buyBaseN : null,
      buyUplift: (desc.buyLeaderN && desc.buyBaseN) ? (desc.buyLeaderHit / desc.buyLeaderN) - (desc.buyBaseHit / desc.buyBaseN) : null } };
  return { ok: true, eval: out, file: EVAL };
}

/* ---------------- CLI ---------------- */
if (require.main === module) {
  const argv = process.argv.slice(2);
  const KNOWN = ["--from", "--to", "--apply", "--eval", "--json", "--limit", "--concurrency", "--bars", "--help", "-h"];
  const USAGE = "用法：node tools/lhb_market_study.js [--from=2025-03-03] [--to=2025-10-21] [--apply] [--eval] [--json] [--limit=N] [--concurrency=10] [--bars=640]";
  const g = CF.apply(argv, KNOWN, USAGE);
  if (g.exit !== null) process.exit(g.exit);
  const empty = CF.emptyValued(argv, ["--from", "--to", "--limit", "--concurrency", "--bars"]);
  if (empty.length) { console.error("✗ 显式空值：" + empty.join("、") + "\n" + USAGE); process.exit(2); }
  const APPLY = CF.has(argv, "--apply");
  AS_JSON = CF.has(argv, "--json");
  const FROM = CF.value(argv, "--from", "2025-03-03");
  const TO = CF.value(argv, "--to", "2025-10-21");
  const LIMIT = parseInt(CF.value(argv, "--limit", "0"), 10) || 0;
  const CONC = Math.max(1, Math.min(20, parseInt(CF.value(argv, "--concurrency", "10"), 10) || 10));
  const BARS = Math.max(30, parseInt(CF.value(argv, "--bars", "320"), 10) || 320);

  (async () => {
    if (CF.has(argv, "--eval")) {
      const r = evaluate();
      if (!r.ok) { if (AS_JSON) console.log(JSON.stringify({ ok: false, error: r.error })); else console.error("✗ " + r.error); process.exit(1); }
      if (AS_JSON) console.log(JSON.stringify({ ok: true, rows: r.eval.rows, data: r.eval.data, eval: r.eval.eval }, null, 1));
      else {
        const e = r.eval.eval, h = e.holdout;
        console.log("=== 市场龙头 H4（" + r.eval.from + " ~ " + r.eval.to + "）===");
        console.log("数据：" + r.eval.data.days + " 天 / 事件 " + r.eval.data.events + " / fail " + (r.eval.data.failPct * 100).toFixed(2) + "%");
        console.log("配对日：" + r.eval.rows + "；留出 " + h.days + " 天 / 龙头观测 " + h.nLead + " / 非重叠窗口 " + h.tLeader.n);
        console.log("留出：龙头 " + (h.meanLeader * 100).toFixed(1) + "% vs 基线 " + (h.meanBase * 100).toFixed(1) + "% · 提升 " + (h.uplift * 100).toFixed(1) + "pp");
        console.log("两半段提升：" + (h.halvesUplift.h1 * 100).toFixed(1) + "pp / " + (h.halvesUplift.h2 * 100).toFixed(1) + "pp；非重叠 t(差值)=" + (h.tUplift.t == null ? "—" : h.tUplift.t.toFixed(2)));
        const ds = r.eval.desc || {};
        console.log("描述（不进 H4）：龙头一字率 " + (ds.leaderOneWordRate == null ? "—" : (ds.leaderOneWordRate * 100).toFixed(1) + "%") +
          " · 可买龙头 " + (ds.buyLeaderRate == null ? "—" : (ds.buyLeaderRate * 100).toFixed(1) + "%") +
          " vs 可买基线 " + (ds.buyBaseRate == null ? "—" : (ds.buyBaseRate * 100).toFixed(1) + "%"));
        console.log("结论：" + e.status + (e.failed && e.failed.length ? "（未过：" + e.failed.join("；") + "）" : ""));
      }
      if (APPLY) writeJson(EVAL, r.eval);
      process.exit(r.eval.eval.status === "passed" ? 0 : 1);
    }

    const r = await capture({ from: FROM, to: TO, limit: LIMIT, concurrency: CONC, bars: BARS });
    const o = r.obj;
    if (!AS_JSON) {
      console.log("=== 市场龙头抓取（" + o.from + " ~ " + o.to + "，bars=" + BARS + "）===");
      console.log("宇宙 " + o.universe + " ⇒ 上市非 ST 非北交所 " + o.listed + "；ok " + o.ok + " / nodata " + o.nodata + " / fail " + o.fail +
        "（" + (o.failPct * 100).toFixed(2) + "%）");
      console.log("有效交易日 " + o.days.length + " / 预期 " + o.expectedDays + " / 缺 " + o.missing.length + " / 涨停事件 " + o.events + " / 炸板事件 " + (o.brokenEvents || 0));
      if (o.partial) console.log("⚠ partial=true（--limit 冒烟），不能用于评估");
      if (APPLY) console.log("→ " + OUT);
      else console.log("（dry-run；加 --apply 落盘）");
    }
    if (APPLY) writeJson(OUT, o);
    if (AS_JSON) console.log(JSON.stringify({ ok: true, applied: APPLY, from: o.from, to: o.to, listed: o.listed, okN: o.ok, failPct: o.failPct, days: o.days.length, expected: o.expectedDays, missing: o.missing.length, events: o.events, partial: o.partial }, null, 1));
    process.exit(0);
  })().catch(e => { console.error("✗ " + (e && e.message || e)); process.exit(1); });
}

module.exports = { capture: capture, evaluate: evaluate, eventsOf: eventsOf, boardPct: boardPct, OUT: OUT, EVAL: EVAL };
