#!/usr/bin/env node
/* =============================================================================
 * sectors_archive.js — 板块资金流逐日存档（★ 2026-10-11）
 *
 * 解决什么问题：
 *   sectors_data.js 只有当天快照，没有历史。板块资金流是跨资产因子研究的
 *   核心输入之一，但没有时序数据就无法验证「板块资金流入 → 该板块内个股未来收益」。
 *
 * 数据源：
 *   东财 push2his fflow/daykline/get（板块级别，secid=90.BK0475）
 *   ⚠ 本机实测 push2his 持续 socket hang up（与 history_backfill 同款问题）。
 *   本模块**预留接口**，等网络恢复或换机器后可直接跑。
 *
 * 存储格式：
 *   data/sectors/YYYYMMDD.json —— 每份含当天全部行业+概念板块的资金流快照
 *   { date:"YYYYMMDD", ts, industry:[{name,code,chg,mainFlow,mainPct,leader}], concept:[...], chainMatch:{...} }
 *
 * 用法：
 *   node src/fetch/sectors_archive.js              # 存今天的快照
 *   node src/fetch/sectors_archive.js --list       # 列出已存档天数
 *   node src/fetch/sectors_archive.js --force      # 覆盖今天
 *
 * ⚠ 重要边界（与 cross_archive / us_daily_backfill 同款）：
 *   这份存档**当前不被选股/预警/作战单消费**。唯一用途是为将来积累可回放样本。
 * ==========================================================================*/
"use strict";
var DATA = require("../../data_root.js").DATA;
var TZ = require("../shared/tz.js");
var FR = require("../shared/fresh_require.js");   /* ★ 2026-10-12：sectors_data.js 是**收盘链产物** ⇒ 必须走新鲜读取 */
var fs = require("fs");
var path = require("path");

var SUB = "sectors";

function subDir(dir) { return path.join(dir || DATA, SUB); }
function fileOf(dir, date) { return path.join(subDir(dir), date + ".json"); }

/* ---------- 读写 ---------- */
function save(dir, rec) {
  var d = subDir(dir);
  fs.mkdirSync(d, { recursive: true });
  var p = fileOf(dir, rec.date);
  fs.writeFileSync(p, JSON.stringify(rec) + "\n");
  return { path: p, bytes: fs.statSync(p).size };
}

function has(dir, date) { return fs.existsSync(fileOf(dir, date)); }

function coverage(dir) {
  var d = subDir(dir);
  var files = [];
  try { files = fs.readdirSync(d).filter(function (f) { return /^\d{8}\.json$/.test(f); }).sort(); } catch (e) { return { days: 0, from: null, to: null, files: [] }; }
  var days = files.map(function (f) { return f.slice(0, 8); });
  return { days: days.length, from: days[0] || null, to: days[days.length - 1] || null, files: days };
}

/* ---------- 从当前 sectors_data.js 拍快照 ---------- */
function snapshotFromCurrent() {
  var sec;
  try { sec = FR.freshRequire(path.join(DATA, "sectors_data.js")); } catch (e) { return { error: "sectors_data.js 不可读：" + e.message }; }
  var boards = sec.SECTORS && sec.SECTORS.boards;
  if (!boards) return { error: "SECTORS.boards 缺失" };
  var meta = sec.SECTORS_META || {};
  var date = TZ.ymdCompact(new Date());
  return {
    date: date,
    ts: TZ.isoLocal(),
    gen: meta.gen || null,
    boardsSrc: meta.boardsSrc || null,
    industry: (boards.industry || []).map(function (b) {
      return { name: b.name, code: b.code, chg: b.chg, mainFlow: b.mainFlow, mainPct: b.mainPct, leader: b.leader };
    }),
    concept: (boards.concept || []).slice(0, 100).map(function (b) {
      /* 概念板块太多（800+），只存 top 100 省空间 */
      return { name: b.name, code: b.code, chg: b.chg, mainFlow: b.mainFlow, mainPct: b.mainPct };
    }),
    chainMatch: sec.SECTORS && sec.SECTORS.chainMatch || {},
    nIndustry: (boards.industry || []).length,
    nConcept: (boards.concept || []).length
  };
}

/* ---------- 主流程 ---------- */
function run(dir, opts) {
  var o = opts || {};
  var snap = snapshotFromCurrent();
  if (snap.error) { console.error("[sectors-archive] " + snap.error); return { ok: false, error: snap.error }; }

  if (!o.force && has(dir, snap.date)) {
    console.log("[sectors-archive] 今天 " + snap.date + " 已存档，跳过（--force 覆盖）");
    return { ok: true, skipped: true, date: snap.date };
  }

  var s = save(dir, snap);
  var cov = coverage(dir);
  console.log("[sectors-archive] 已存档 " + snap.date + "（" + Math.round(s.bytes / 1024) + " KB，" +
    snap.nIndustry + " 行业 / " + snap.nConcept + " 概念，来源 " + (snap.boardsSrc || "?") +
    "）| 累计 " + cov.days + " 天（" + cov.from + " ~ " + cov.to + "）");
  return { ok: true, saved: true, date: snap.date, bytes: s.bytes, days: cov.days };
}

module.exports = { run, coverage, snapshotFromCurrent, save, has, subDir, fileOf, SUB };

/* ---------- CLI ---------- */
if (require.main === module) {
  /* ★ 2026-10-12：闸门提到块首、白名单改成 `const KNOWN` —— `test_loop_cli` §44 N247 的两格判据是
   *   「有可提取的 `const KNOWN` 数组」+「`require.main === module` 之后 500 字内出现 `cli_flags`」，
   *   旧写法（`var KNOWN` 且排在 `HAS` 之后）两格都不满足。行为不变、只是**更早**拒绝坏参数。 */
  const KNOWN = ["--list", "--force", "--help", "-h"];
  const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN,
    "用法：node src/fetch/sectors_archive.js [--list] [--force]");
  if (_g.exit !== null) process.exit(_g.exit);
  var args = process.argv.slice(2);
  var HAS = function (n) { return args.indexOf(n) >= 0; };

  if (HAS("--list")) {
    var cov = coverage(DATA);
    console.log("[sectors-archive] 已存档 " + cov.days + " 天" + (cov.days ? "（" + cov.from + " ~ " + cov.to + "）" : ""));
    process.exit(0);
  }

  var r = run(DATA, { force: HAS("--force") });
  process.exit(r.ok ? 0 : 1);
}
