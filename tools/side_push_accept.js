#!/usr/bin/env node
/* =============================================================================
 * side_push_accept.js — 「今天那批建仓信号到底推没推、推出了什么」的**事后验收**（★ N374）
 *
 * 与 `tools/rehearsal_side_push.js` 的分工：那个是**事前**（合成一天、真起服务、走完整条链、打到本机桩），
 *   本工具是**事后**（读那一天的**真实**产物与台账，对出"该有的都在、内容都对"）。
 *   没有它，验收只能靠人一条条读六个文件 —— 而"读漏了"正是这一轮之前发生过的形态。
 *
 * 判据**全部复用已有实现**（不另写一份判定）：
 *   ① 留痕/台账/投递结果 → `src/core/badge_clock.js` 的 `pushState` + `pushItems`（健康面那一格的同一份逻辑）；
 *   ② 「这一串对哪一个开盘有效」 → `src/shared/trading_days.js`（从数据日 +1 逐个问日历，第一个 trading 就是它）；
 *   ③ 通道清单 → `src/server/alerts_side.js` 的 `CHANNEL`（规则名 ↔ 留痕列 ↔ 展示名 ↔ 锚点，唯一真相源）；
 *   ④ 池子（自选 ∪ 持仓）→ 与 `alerts_server` 同一口径（所有账号的 memo.watch ∪ positions.json）。
 *
 * 用法：node tools/side_push_accept.js [--dir=<数据根>] [--date=YYYY-MM-DD] [--json]
 * 退出码：0 = 全部通过；1 = 有失败项（每条都写着"想要什么 / 实际是什么"）；2 = 参数错
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const BCLK = require(path.join(ROOT, "src", "core", "badge_clock.js"));
const TD = require(path.join(ROOT, "src", "shared", "trading_days.js"));
const SR = require(path.join(ROOT, "src", "core", "side_recent.js"));
const Side = require(path.join(ROOT, "src", "server", "alerts_side.js"));

const args = process.argv.slice(2);
const KNOWN = ["--dir", "--date", "--now", "--json"];
const _g = require("../src/shared/cli_flags.js").apply(args, KNOWN,
  "用法：node tools/side_push_accept.js [--dir=<数据根>] [--date=YYYY-MM-DD] [--json]");
if (_g.exit !== null) process.exit(_g.exit);
const VAL = (n, d) => { const a = args.filter(x => x.indexOf(n + "=") === 0)[0]; return a == null ? d : a.slice(n.length + 1); };
const DIR = VAL("--dir", DATA);
const AS_JSON = args.indexOf("--json") >= 0;
const NOW = VAL("--now", null) ? new Date(VAL("--now")) : new Date();

const rows = [];
const add = (id, ok, want, got) => rows.push({ id: id, ok: !!ok, want: want, got: got });
const fileOf = f => path.join(DIR, f);
const readJson = f => { try { return JSON.parse(fs.readFileSync(fileOf(f), "utf8")); } catch (e) { return null; } };

/* ── ① 那一天有没有留痕、投递结果记没记（复用健康面那一格的两段逻辑）──────────────── */
const st = BCLK.pushState(DIR, NOW);
const barLast = (readJson("leftside_watch.json") || {}).barLast || null;
const face = BCLK.pushItems(st, barLast);
const warn = face.filter(x => x.level !== "ok");
const DAY = VAL("--date", null) || st.panelDate;
add("row", !!st.panelDate && (!VAL("--date", null) || st.panelDate === VAL("--date", null)),
  "留痕最新一行存在" + (VAL("--date", null) ? "且等于 " + VAL("--date", null) : ""),
  "panelDate=" + st.panelDate + (st.error ? " · 读不出来：" + st.error : ""));
add("face", warn.length === 0, "健康面那一格是 ok（留痕没停、投递结果记了、没失败）",
  warn.length ? warn.map(x => "[" + x.level + "] " + x.text).join(" ｜ ") : (face[0] ? "[" + face[0].level + "] " + face[0].text : "（没有条目）"));

/* ── ② 台账里这一天该有的条目、投递结果、消息内容 ───────────────────────────── */
let mine = {};
try {
  const memo = (readJson("memo.json") || {}).accounts || {};
  Object.keys(memo).forEach(u => { const w = memo[u] && memo[u].watch; if (w && typeof w === "object") Object.keys(w).forEach(k => (w[k] || []).forEach(c => { if (c) mine[String(c)] = 1; })); });
  const pos = (readJson("positions.json") || {}).accounts || {};
  Object.keys(pos).forEach(u => (pos[u] || []).forEach(x => { if (x && x.code) mine[String(x.code)] = 1; }));
} catch (e) { /* 池子读不出来 ⇒ 只跳过 ★ 那一条（下面按"判不了"标注） */ }
const TOP = Math.max(1, parseInt(process.env.ALERT_SIDE_TOP || "8", 10) || 8);
const srow = (SR.read(DIR).days || []).filter(d => String(d.date) === String(DAY))[0] || null;
const log = readJson("alerts_log.json") || { items: [] };
const side = ((log.items) || []).filter(x => x && /^side/.test(String(x.rule || "")) && String(x.code) === String(DAY));
const chans = Side.CHANNEL.filter(c => (srow && (srow[c[1]] || []).length) || side.some(x => x.rule === c[0]));
add("log.count", !!srow && side.length === chans.length, "台账里这一天的侧别条目数 = 当日非空通道数（" + chans.length + "）",
  "台账 " + side.length + " 条 · 留痕 " + (srow ? chans.length : "没有这一天的行"));
const whOk = side.filter(x => /^ok/.test(String(x.wh || "")));
const whMiss = side.filter(x => x.wh == null);
const whBad = side.filter(x => x.wh != null && !/^ok/.test(String(x.wh)));
add("log.wh", side.length > 0 && whBad.length === 0 && whMiss.length === 0,
  "每条的 `wh` 都记着且以 ok 开头（`ok（重试 N 次）` 也算成功）",
  "ok=" + whOk.length + " · 未记录=" + whMiss.length + " · 失败=" + whBad.length + (whBad.length ? "（" + whBad[0].wh + "）" : ""));

/* ── ③ 消息内容：⏰ 那个日期必须**独立推得出来**；★ 只在"池内且有名字被截掉"时出现 ── */
let nextTD = null;
if (DAY) for (let d = new Date(String(DAY) + "T12:00:00"), i = 0; i < 40 && !nextTD; i++) {
  d.setDate(d.getDate() + 1);
  /* ⚠ 日历根用**模块级 `DATA`**、不是 `--dir`：生成那条消息的 `alerts_side` 就是这么取日历的
   *   （交易日历的真源在数据根里的 `daily_bars_long.js`，N370 写明了这条口径）—— 两边用不同的根
   *   会得到"生产者说 10-09、验收说判不了"的假红。DSH_DATA_DIR 生效时两者本来就是同一个根。 */
  if (TD.dayStateOf(new Date(d.getTime()), DATA).state === "trading") nextTD = TD.iso(new Date(d.getTime()));
}
const got = {};
side.forEach(x => { const m = String(x.msg || "").match(/⏰ 对 (\d{4}-\d{2}-\d{2}) 开盘有效/); got[x.rule] = m ? m[1] : null; });
add("msg.valid", side.length > 0 && side.every(x => got[x.rule] === nextTD),
  "每条汇总都写「⏰ 对 <数据日之后第一个交易日> 开盘有效」",
  "独立推出来的是 " + nextTD + " · 消息里：" + JSON.stringify(got));

const poolN = Object.keys(mine).length;
const starWant = {};   /* 规则 → 该通道"池内且被 top 截掉"的条数 */
chans.forEach(c => { const arr = (srow && srow[c[1]]) || []; starWant[c[0]] = arr.slice(TOP).filter(x => x && mine[String(x.c)]).length; });
const starGot = {};
side.forEach(x => { starGot[x.rule] = /★你的池子里还有/.test(String(x.msg || "")); });
const starOk = Object.keys(starWant).every(rule => (starWant[rule] > 0) === (starGot[rule] === true));
add("msg.pool", poolN > 0 && starOk,
  "池子（自选 ∪ 持仓）非空时：被 top 截掉的池内名字必须点出来（★），没有的通道不许出现 ★",
  "池子 " + poolN + " 只 · top=" + TOP + " · 该出 ★ 的条数=" + JSON.stringify(starWant) + " · 实际有 ★=" + JSON.stringify(starGot));

/* ── 汇总 ─────────────────────────────────────────────────────────────── */
const bad = rows.filter(r => !r.ok);
if (AS_JSON) console.log(JSON.stringify({ dir: DIR, day: DAY, nextTradingDay: nextTD, pool: poolN, top: TOP, pass: bad.length === 0, checks: rows }, null, 1));
else {
  console.log("侧别信号推送验收（数据日 " + DAY + " · 数据根 " + DIR + "）");
  rows.forEach(r => console.log("  " + (r.ok ? "✓" : "✗") + " " + r.id.padEnd(10) + " " + r.want + "\n      " + r.got));
  console.log(bad.length ? "→ ✗ " + bad.length + "/" + rows.length + " 项没过：" + bad.map(r => r.id).join("、")
    : "→ ✓ 全部通过（" + rows.length + " 项）：这一天的建仓信号**生成了、发出去了、内容对得上**");
}
process.exit(bad.length ? 1 : 0);
