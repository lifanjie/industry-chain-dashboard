#!/usr/bin/env node
/* =============================================================================
 * lhb_hist_fetch.js — 龙虎榜历史落盘（2026-11-06 新增；只读上游、写研究数据）
 *
 * 用途：H6/H7 要把「机构净买 / 榜内净买（含游资/其他）」并进龙头打分与概率校准。
 *   `lhb_live.fetchLhb(day)` 实测可回溯到 2025-03（东财 datacenter），本工具按交易日逐日抓、
 *   只留 6 位 A 股（可转债/基金代码不是股票，剔掉），原子写 data/lhb/lhb_hist/YYYYMMDD.json。
 *
 * 字段（东财）：
 *   net     = 龙虎榜净买额（元）
 *   orgNet  = 机构净买额（元）
 *   orgSeats= 机构席位数
 *   buy/sell= 榜内买入/卖出（元）
 *   reasons = 上榜原因
 *   ⚠ 没有逐营业部“游资”标签；本工具不说“游资净买”，只说“榜内净买（含游资/其他）”。
 *
 * 用法：
 *   node tools/lhb_hist_fetch.js --from=2025-03-03 --to=2025-10-21 --apply
 *   node tools/lhb_hist_fetch.js --from=2025-11-03 --to=2026-11-06 --apply
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { DATA } = require("../data_root.js");
const T = require("../src/shared/trading_days.js");
const L = require("../src/fetch/lhb_live.js");
const CF = require("../src/shared/cli_flags.js");

const DIR = path.join(DATA, "lhb", "lhb_hist");
const SCHEMA = 1;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const d8 = d => String(d).replace(/\D/g, "").slice(0, 8);
const dashed = d => { const s = d8(d); return s.length === 8 ? s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8) : ""; };
const fileOf = d => path.join(DIR, d8(d) + ".json");
function readJson(p, fb) { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { return fb; } }
function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + "." + process.pid + "." + Math.random().toString(16).slice(2, 8) + ".tmp";
  try { fs.writeFileSync(tmp, JSON.stringify(obj), "utf8"); fs.renameSync(tmp, p); }
  catch (e) { try { fs.unlinkSync(tmp); } catch (x) { } throw e; }
}
const num = v => { const n = Number(v); return isFinite(n) ? n : null; };
function row(x) {
  return { code: x.code, name: x.name, net: num(x.net), orgNet: num(x.orgNet), orgSeats: num(x.orgSeats),
    buy: num(x.buy), sell: num(x.sell), reasons: x.reasons || null, pct: num(x.pct) };
}
async function fetchOne(day) {
  const r = await L._fetch.fetchLhb(day);
  if (!r || !r.rows || !r.rows.length) throw new Error("龙虎榜空");
  /* `fetchLhb` 只回榜单主表；机构净买在 `RPT_ORGANIZATION_TRADE_DETAILS`，必须单独合并（build 里也是这么做的） */
  const org = await L._fetch.fetchOrg(day).catch(() => ({}));
  const rows = r.rows.filter(x => /^\d{6}$/.test(String(x.code))).map(x => {
    const o = org[x.code] || {};
    return Object.assign(row(x), { orgNet: o.orgNet == null ? null : num(o.orgNet), orgSeats: o.orgSeats == null ? null : num(o.orgSeats) });
  });
  if (!rows.length) throw new Error("过滤后无 A 股");
  return { schema: SCHEMA, day: dashed(day), asOf: new Date().toISOString(), count: rows.length, rows: rows };
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const KNOWN = ["--from", "--to", "--apply", "--force", "--json", "--help", "-h"];
  const USAGE = "用法：node tools/lhb_hist_fetch.js --from=2025-03-03 --to=2025-10-21 [--apply] [--force] [--json]";
  const g = CF.apply(argv, KNOWN, USAGE);
  if (g.exit !== null) process.exit(g.exit);
  const empty = CF.emptyValued(argv, ["--from", "--to"]);
  if (empty.length) { console.error("✗ 显式空值：" + empty.join("、") + "\n" + USAGE); process.exit(2); }
  const FROM = dashed(CF.value(argv, "--from", "2025-03-03"));
  const TO = dashed(CF.value(argv, "--to", "2025-10-21"));
  const APPLY = CF.has(argv, "--apply"), FORCE = CF.has(argv, "--force"), JSONOUT = CF.has(argv, "--json");
  if (!FROM || !TO || FROM > TO) { console.error("✗ --from/--to 不合法"); process.exit(2); }
  const days = T.dates().filter(d => d >= FROM && d <= TO);
  const todo = days.filter(d => FORCE || !readJson(fileOf(d), null));
  (async () => {
    if (!APPLY) {
      console.log("=== 龙虎榜历史（dry-run）" + FROM + " ~ " + TO + " · " + days.length + " 天 ===");
      console.log("缺档 " + todo.length + " 天" + (todo.length ? "（" + todo[0] + " ~ " + todo[todo.length - 1] + "）" : ""));
      if (JSONOUT) console.log(JSON.stringify({ apply: false, days: days.length, todo: todo.length }));
      return;
    }
    let ok = 0, bad = 0, rows = 0;
    for (const d of todo) {
      try { const j = await fetchOne(d); writeJson(fileOf(d), j); ok++; rows += j.count; }
      catch (e) { bad++; console.error("[lhb-hist] " + d + " ✗ " + (e && e.message || e)); }
      await sleep(180);
    }
    if (JSONOUT) console.log(JSON.stringify({ apply: true, days: days.length, written: ok, bad: bad, rows: rows }, null, 1));
    else console.log("✓ 写 " + ok + " 天 / " + rows + " 行；失败 " + bad + " → " + DIR);
    process.exit(bad ? 1 : 0);
  })().catch(e => { console.error("✗ " + (e && e.message || e)); process.exit(1); });
}

module.exports = { DIR: DIR, fileOf: fileOf, fetchOne: fetchOne };
