#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * news_scan.js — 每日「消息面候选清单」扫描（半自动策划的第一步）
 *
 * 为什么是「半自动」而不是直接写 ai_news.json：消息面在本项目里是 **E0 并列层**，
 * 由 AI 读新闻/公告后**结构化**写入（sentiment/impact/confidence/note 都要人判断），
 * 机器只负责把「今天该看什么」收敛成一张候选清单，避免 AI 每天从全市场大海捞针。
 *
 * 本脚本**只读不写业务数据**（读快照 + events_data），产出 news_pending.json：
 *   · movers   当日异动（涨停/跌停/大涨/大跌），来自 market_latest.json
 *   · events   当日/近期公告事件（业绩预告/解禁/大宗/龙虎榜/调研/财报披露），来自 events_data.js
 *   · focus    当前两榜（短线∪中线）代码，供 AI 判断「哪条异动/公告最该优先结构化」
 *
 * 消费方：AI（读 news_pending.json → 按 ai_news_agent.md 写入 ai_news.json）。
 * 本脚本**绝不写 ai_news.json**、不改分、不改榜。
 *
 * 用法：
 *   node news_scan.js            # 扫描并写 news_pending.json
 *   node news_scan.js --json     # 只打印不写盘
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const TZ = require("../shared/tz.js");
const FR = require("../shared/fresh_require.js");   // events_data 是收盘链产物 → 新鲜读取

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
const OUT_NAME = "news_pending.json";
const HAS = n => process.argv.indexOf(n) >= 0;

/* ---------- 股票池：code → { name, seg }（presets.js 是唯一真相源） ---------- */
function loadPool() {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(DATA, "presets.js"), "utf8") + `
    ; this.__m = {};
    for (const k of Object.keys(PRESETS)) {
      PRESETS[k].stocks.forEach(s => { this.__m[s.code] = { name: s.name, seg: s.seg || k }; });
    }
  `, sb);
  return sb.__m || {};
}

/* ---------- 日期工具 ---------- */
const addDays = (ymd, n) => {
  const y = +ymd.slice(0, 4), m = +ymd.slice(4, 6) - 1, d = +ymd.slice(6, 8);
  const t = new Date(Date.UTC(y, m, d) + n * 86400000);
  return t.toISOString().slice(0, 10).replace(/-/g, "");
};
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/* ---------- 当日异动（快照） ---------- */
function scanMovers(snap, pool) {
  const movers = [];
  Object.keys(snap.stocks || {}).forEach(code => {
    const s = snap.stocks[code], meta = pool[code] || {};
    const chg = s.chg;
    let tag = null;
    if (chg == null) return;
    if (chg >= 9.8) tag = "涨停";
    else if (chg <= -9.8) tag = "跌停";
    else if (chg >= 7) tag = "大涨 +" + chg.toFixed(1) + "%";
    else if (chg <= -7) tag = "大跌 " + chg.toFixed(1) + "%";
    if (!tag) return;
    movers.push({ code: code, name: meta.name || "", seg: meta.seg || "",
      chg: +chg.toFixed(2), tag: tag });
  });
  movers.sort((a, b) => Math.abs(b.chg) - Math.abs(a.chg));
  return movers;
}

/* ---------- 当日/近期事件（events_data） ---------- */
function scanEvents(EV, pool, dayYmd) {
  /* dayYmd 形如 20260923；解禁/财报看「未来 7 天」，其余看「当日」 */
  const d0 = dayYmd, d7 = addDays(dayYmd, 7);
  const out = [];
  const push = (code, kind, date, title) => {
    const meta = pool[code] || {};
    out.push({ code: code, name: meta.name || "", seg: meta.seg || "",
      kind: kind, date: date, title: title });
  };
  Object.keys(EV).forEach(code => {
    const e = EV[code];
    (e.yg || []).forEach(x => {
      if (x.d && cmp(String(x.d).slice(0, 10).replace(/-/g, ""), d0) === 0) {
        push(code, "业绩预告", String(x.d).slice(0, 10),
          (x.t || "预告") + (x.lo != null ? " " + x.lo + "~" + x.hi + "%" : "") + (x.amt != null ? " 下限" + x.amt + "亿" : ""));
      }
    });
    (e.jj || []).forEach(x => {
      const d = String(x.d || "").slice(0, 10).replace(/-/g, "");
      if (d && cmp(d, d0) >= 0 && cmp(d, d7) <= 0) {
        push(code, "解禁", String(x.d).slice(0, 10),
          (x.mv != null ? "市值 " + (+x.mv).toFixed(0) + "万" : "") + (x.rt != null ? " 占比 " + x.rt + "%" : ""));
      }
    });
    (e.dz || []).forEach(x => {
      if (x.d && cmp(String(x.d).slice(0, 10).replace(/-/g, ""), d0) === 0) {
        push(code, "大宗交易", String(x.d).slice(0, 10),
          (x.amt != null ? (+x.amt).toFixed(1) + "亿" : "") + (x.pm != null ? " 溢价" + x.pm + "%" : ""));
      }
    });
    (e.lh || []).forEach(x => {
      if (x.d && cmp(String(x.d).slice(0, 10).replace(/-/g, ""), d0) === 0) {
        push(code, "龙虎榜", String(x.d).slice(0, 10), x.exp || "上榜");
      }
    });
    (e.dy || []).forEach(x => {
      if (x.d && cmp(String(x.d).slice(0, 10).replace(/-/g, ""), d0) === 0) {
        push(code, "机构调研", String(x.d).slice(0, 10), x.obj || "调研");
      }
    });
    (e.cb || []).forEach(x => {
      const d = String(x.d || "").slice(0, 10).replace(/-/g, "");
      if (d && cmp(d, d0) >= 0 && cmp(d, d7) <= 0 && !x.done) {
        push(code, "财报披露", String(x.d).slice(0, 10), (x.rd || "") + " 报告期预约披露");
      }
    });
  });
  out.sort((a, b) => cmp(a.date, b.date) || (a.code < b.code ? -1 : 1));
  return out;
}

/* ---------- 当前两榜（短线∪中线）代码，供 AI 判断优先级 ---------- */
function scanFocus() {
  const set = {};
  try {
    /* picks_data.js 是**运行时产物**（收盘链生成），用 vm 读而非 require ——
     * 避免把运行时数据文件变成后端硬依赖（pack_deploy 的依赖闭包会因此报错）。 */
    const sb = { module: { exports: {} } }; vm.createContext(sb);
    vm.runInContext(fs.readFileSync(path.join(DATA, "picks_data.js"), "utf8"), sb);
    const P = sb.module.exports.PICKS || sb.PICKS;
    ["short", "mid"].forEach(k => {
      const t = (P && P.tracks || {})[k] || {};
      (t.today && t.today.picks || []).forEach(p => { if (p && p.code) set[p.code] = 1; });
    });
  } catch (e) { /* picks_data 不可用就不给 focus */ }
  return Object.keys(set).sort();
}

function main() {
  const pool = loadPool();
  /* 数据日：优先 events 的 to（=最后交易日），缺则回退快照的北京日 */
  let dayYmd = null;
  let snap = { stocks: {} };
  try { snap = JSON.parse(fs.readFileSync(path.join(DATA, "market_latest.json"), "utf8")); } catch (e) {}
  try { dayYmd = FR.freshRequire(path.join(DATA, "events_data.js")).EVENTS_META.to.replace(/-/g, ""); } catch (e) {}
  if (!dayYmd) dayYmd = (snap.ts ? TZ.ymdLocal(snap.ts) : TZ.isoLocal()).slice(0, 10).replace(/-/g, "");

  const movers = scanMovers(snap, pool);
  let events = [];
  try { events = scanEvents(FR.freshRequire(path.join(DATA, "events_data.js")).EVENTS || {}, pool, dayYmd); } catch (e) {}
  const focus = scanFocus();

  const out = {
    date: dayYmd.slice(0, 4) + "-" + dayYmd.slice(4, 6) + "-" + dayYmd.slice(6, 8),
    gen: TZ.isoLocal(),
    note: "半自动：当日消息面候选清单。读本文件后按 ai_news_agent.md 结构化写入 ai_news.json（消息面 E0，不进分不改榜）。" +
      "movers=当日异动；events=当日/近 7 天公告事件；focus=当前短线∪中线榜（优先结构化这些代码）。",
    counts: { movers: movers.length, events: events.length, focus: focus.length },
    focus: focus,
    movers: movers.slice(0, 40),
    events: events.slice(0, 80)
  };

  if (HAS("--json")) { console.log(JSON.stringify(out, null, 1)); return out; }
  fs.writeFileSync(path.join(DIR, OUT_NAME), JSON.stringify(out, null, 1));
  console.log("[news-scan] → " + OUT_NAME + "：异动 " + movers.length + " 条 / 事件 " + events.length +
    " 条 / 两榜焦点 " + focus.length + " 只（数据日 " + out.date + "）");
  return out;
}

module.exports = { main, loadPool, scanMovers, scanEvents, scanFocus, OUT_NAME };

/* ★ N247：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**抓取之前**。 */
if (require.main === module) { const KNOWN = ["--json", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/fetch/news_scan.js [--json]"); if (_g.exit !== null) process.exit(_g.exit); main(); }
