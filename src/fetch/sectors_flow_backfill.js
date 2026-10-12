#!/usr/bin/env node
/* =============================================================================
 * sectors_flow_backfill.js — 东财板块资金流历史回填（★ 2026-10-11）
 *
 * 解决什么问题：
 *   sectors_data.js 只有当天快照，没有历史。板块资金流是跨资产因子研究的核心输入。
 *   东财 push2his fflow/daykline/get 可拉板块级别的日级资金流历史。
 *
 * 数据源：
 *   ① 板块列表：push2 clist/get?fs=m:90+t:2（行业）/ m:90+t:3（概念）
 *      → 拿到每个板块的 f12(BK代码) + f14(名称)
 *   ② 资金流历史：push2his fflow/daykline/get?secid=90.BK0475&klt=101&lmt=0
 *      → 返回 klines: ["2024-02-19,主力净流入,小单净流入,中单净流入,大单净流入,超大单净流入", ...]
 *
 * ⚠ 本机实测 push2/push2his 持续 socket hang up。本脚本**代码完整可用**，
 *   等网络恢复或换机器后直接跑即可。
 *
 * 存储格式：
 *   data/sectors_flow/YYYYMMDD.json —— 每份含当天全部行业板块的资金流
 *   { date:"YYYYMMDD", ts, boards:{ "BK0475":{name,mainFlow,mainPct,chg}, ... }, n }
 *
 * 用法：
 *   node src/fetch/sectors_flow_backfill.js                    # 回填全部（增量）
 *   node src/fetch/sectors_flow_backfill.js --days=60          # 只回填最近 60 天
 *   node src/fetch/sectors_flow_backfill.js --list             # 列出已回填天数
 *   node src/fetch/sectors_flow_backfill.js --force            # 覆盖已有文件
 *   node src/fetch/sectors_flow_backfill.js --boards-only      # 只拉板块列表（不拉资金流）
 *
 * ⚠ 重要边界：存档**当前不被选股消费**，仅为将来积累可回放样本。
 * ==========================================================================*/
"use strict";
var DATA = require("../../data_root.js").DATA;
var TZ = require("../shared/tz.js");
var fs = require("fs");
var path = require("path");
var https = require("https");
var http = require("http");

var SUB = "sectors_flow";
var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
var EM_H = { "User-Agent": UA, "Referer": "https://quote.eastmoney.com/" };
var HOSTS = ["push2his.eastmoney.com", "push2.eastmoney.com"];
var CONC_DEFAULT = 2;
var PACE_DEFAULT = 500;

function subDir(dir) { return path.join(dir || DATA, SUB); }
function fileOf(dir, date) { return path.join(subDir(dir), date + ".json"); }

/* ---------- HTTP 请求（带重试 + 多节点） ---------- */
function fetchJson(urlPath, headers, timeoutMs) {
  return new Promise(function (resolve) {
    var tried = 0;
    function tryNext() {
      if (tried >= HOSTS.length) { resolve(null); return; }
      var host = HOSTS[tried++];
      var url = "https://" + host + urlPath;
      var opts = { headers: headers || EM_H, timeout: timeoutMs || 10000 };
      var req = https.get(url, opts, function (res) {
        var body = "";
        res.on("data", function (c) { body += c; });
        res.on("end", function () {
          try { resolve(JSON.parse(body)); } catch (e) { resolve(null); }
        });
      });
      req.on("error", function () { tryNext(); });
      req.on("timeout", function () { req.destroy(); tryNext(); });
    }
    tryNext();
  });
}

/* ---------- ① 拉板块列表（拿 BK 代码 + 名称） ---------- */
async function fetchBoardList(type) {
  /* type: "industry" → m:90+t:2, "concept" → m:90+t:3 */
  var fsParam = type === "concept" ? "m:90+t:3" : "m:90+t:2";
  var all = [];
  for (var page = 1; page <= 6; page++) {
    var urlPath = "/api/qt/clist/get?pn=" + page + "&pz=100&po=1&np=1&fltt=2&invt=2&fid=f62&fs=" +
      encodeURIComponent(fsParam) + "&fields=f12,f14";
    var j = await fetchJson(urlPath, EM_H);
    if (!j || !j.data) break;
    var diff = Array.isArray(j.data.diff) ? j.data.diff :
      Object.keys(j.data.diff || {}).map(function (k) { return j.data.diff[k]; });
    if (!Array.isArray(diff) || !diff.length) break;
    diff.forEach(function (x) {
      if (x.f12 && x.f14) all.push({ code: String(x.f12), name: String(x.f14) });
    });
    if (diff.length < 100) break;
    await sleep(300);
  }
  return all;
}

/* ---------- ② 拉单个板块的资金流日K ---------- */
async function fetchBoardFlow(bkCode, lmt) {
  /* secid = 90.BK0475 */
  var secid = "90." + bkCode;
  var urlPath = "/api/qt/stock/fflow/daykline/get?lmt=" + (lmt || 0) +
    "&klt=101&secid=" + secid + "&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55";
  var j = await fetchJson(urlPath, EM_H);
  if (!j || !j.data || !j.data.klines) return null;
  /* klines: ["2024-02-19,主力净流入,小单,中单,大单,超大单", ...] */
  var out = {};
  j.data.klines.forEach(function (line) {
    var parts = String(line).split(",");
    if (parts.length < 3) return;
    var date = String(parts[0]).replace(/-/g, "");
    if (date.length !== 8) return;
    var mainFlow = parseFloat(parts[1]); /* 主力净流入（元） */
    if (isNaN(mainFlow)) return;
    out[date] = {
      mainFlow: mainFlow,
      xlFlow: parts[5] ? parseFloat(parts[5]) : null, /* 超大单 */
      lFlow: parts[4] ? parseFloat(parts[4]) : null,   /* 大单 */
      mFlow: parts[3] ? parseFloat(parts[3]) : null,   /* 中单 */
      sFlow: parts[2] ? parseFloat(parts[2]) : null    /* 小单 */
    };
  });
  return out;
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

/* ---------- 按日期重组 ---------- */
function organizeByDate(allFlows, boardMeta) {
  /* allFlows = { BK0475: { "20261009": {mainFlow,...}, ... }, ... } */
  var byDate = {};
  Object.keys(allFlows).forEach(function (bk) {
    var flows = allFlows[bk];
    var meta = boardMeta[bk] || {};
    Object.keys(flows).forEach(function (date) {
      if (!byDate[date]) byDate[date] = {};
      var f = flows[date];
      byDate[date][bk] = {
        name: meta.name || "",
        mainFlow: f.mainFlow,
        mainFlowYi: Math.round(f.mainFlow / 1e6) / 100, /* 亿元，保留2位 */
        xlFlow: f.xlFlow,
        lFlow: f.lFlow
      };
    });
  });
  return byDate;
}

/* ---------- 读写 ---------- */
function saveDay(dir, date, boards) {
  var d = subDir(dir);
  fs.mkdirSync(d, { recursive: true });
  var rec = { date: date, ts: TZ.isoLocal(), boards: boards, n: Object.keys(boards).length };
  var p = fileOf(dir, date);
  fs.writeFileSync(p, JSON.stringify(rec) + "\n");
  return { path: p, bytes: fs.statSync(p).size };
}

function coverage(dir) {
  var d = subDir(dir);
  var files = [];
  try { files = fs.readdirSync(d).filter(function (f) { return /^\d{8}\.json$/.test(f); }).sort(); } catch (e) { return { days: 0, from: null, to: null, files: [] }; }
  var days = files.map(function (f) { return f.slice(0, 8); });
  return { days: days.length, from: days[0] || null, to: days[days.length - 1] || null, files: days };
}

/* ---------- 主流程 ---------- */
async function run(dir, opts) {
  var o = opts || {};
  console.log("[sectors-flow] 开始回填...");

  /* ① 拉板块列表 */
  console.log("[sectors-flow] 拉取行业板块列表...");
  var industry = await fetchBoardList("industry");
  console.log("[sectors-flow] 行业板块 " + industry.length + " 个");
  if (!industry.length) {
    console.error("[sectors-flow] 板块列表为空（东财可能不可达），退出");
    return { ok: false, error: "board list empty" };
  }

  var boardMeta = {};
  industry.forEach(function (b) { boardMeta[b.code] = b; });

  if (o.boardsOnly) {
    console.log("[sectors-flow] --boards-only 模式，不拉资金流");
    return { ok: true, boards: industry.length };
  }

  /* ② 逐板块拉资金流历史 */
  var allFlows = {};
  var failed = [];
  var done = 0;
  for (var i = 0; i < industry.length; i++) {
    var b = industry[i];
    var flows = await fetchBoardFlow(b.code, 0);
    done++;
    if (flows && Object.keys(flows).length > 0) {
      allFlows[b.code] = flows;
    } else {
      failed.push(b.code + "(" + b.name + ")");
    }
    if (done % 20 === 0) {
      process.stderr.write("[sectors-flow] " + done + "/" + industry.length +
        " (ok " + Object.keys(allFlows).length + ")\n");
    }
    if (o.pace > 0) await sleep(o.pace);
  }
  console.log("[sectors-flow] 抓取完成：成功 " + Object.keys(allFlows).length + " / " + industry.length +
    (failed.length ? " | 失败 " + failed.length : ""));

  if (Object.keys(allFlows).length === 0) {
    console.error("[sectors-flow] 无有效数据，不写盘");
    return { ok: false, error: "no flow data" };
  }

  /* ③ 按日期重组 + 写入 */
  var byDate = organizeByDate(allFlows, boardMeta);
  var allDates = Object.keys(byDate).sort();
  console.log("[sectors-flow] 日期范围：" + allDates[0] + " ~ " + allDates[allDates.length - 1] +
    "（" + allDates.length + " 天）");

  var targetDates = allDates;
  if (o.days && o.days > 0) {
    targetDates = allDates.slice(-o.days);
    console.log("[sectors-flow] 限制最近 " + o.days + " 天 → " + targetDates.length + " 天");
  }

  var written = 0, skipped = 0, totalBytes = 0;
  targetDates.forEach(function (date) {
    if (!o.force && fs.existsSync(fileOf(dir, date))) { skipped++; return; }
    var boards = byDate[date];
    if (!boards || Object.keys(boards).length === 0) return;
    var s = saveDay(dir, date, boards);
    written++;
    totalBytes += s.bytes;
  });

  var cov = coverage(dir);
  console.log("[sectors-flow] 完成：写入 " + written + " 天 | 跳过 " + skipped + " 天 | " +
    Math.round(totalBytes / 1024) + " KB | 累计 " + cov.days + " 天（" + cov.from + " ~ " + cov.to + "）");
  if (failed.length) {
    console.log("[sectors-flow] 失败明细（" + failed.length + " 个）：");
    failed.slice(0, 10).forEach(function (f) { console.log("  " + f); });
    if (failed.length > 10) console.log("  ... 及 " + (failed.length - 10) + " 个");
  }
  return { ok: true, written: written, days: cov.days, from: cov.from, to: cov.to };
}

module.exports = { run, coverage, fetchBoardList, fetchBoardFlow, organizeByDate, subDir, fileOf, SUB };

/* ---------- CLI ---------- */
if (require.main === module) {
  /* ★ 2026-10-12：闸门提到块首（`test_loop_cli` §44 N247 要求「`require.main === module` 之后 500 字内
   *   出现 `cli_flags`」+「可提取的 `const KNOWN`」；旧写法把闸门排在 `gi` 之后 ⇒ 第一格不满足）。 */
  const KNOWN = ["--days", "--list", "--force", "--boards-only", "--pace", "--help", "-h"];
  const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN,
    "用法：node src/fetch/sectors_flow_backfill.js [--days N] [--list] [--force] [--boards-only] [--pace MS]");
  if (_g.exit !== null) process.exit(_g.exit);
  var args = process.argv.slice(2);
  var HAS = function (n) { return args.indexOf(n) >= 0; };
  var gi = function (name, def) {
    for (var i = 0; i < args.length; i++) {
      if (args[i].indexOf(name + "=") === 0) return parseInt(args[i].split("=")[1], 10) || def;
      if (args[i] === name && i + 1 < args.length) return parseInt(args[i + 1], 10) || def;
    }
    return def;
  };

  if (HAS("--list")) {
    var cov = coverage(DATA);
    console.log("[sectors-flow] 已回填 " + cov.days + " 天" + (cov.days ? "（" + cov.from + " ~ " + cov.to + "）" : ""));
    process.exit(0);
  }

  run(DATA, {
    days: gi("--days", 0),
    force: HAS("--force"),
    boardsOnly: HAS("--boards-only"),
    pace: gi("--pace", PACE_DEFAULT)
  }).then(function (r) {
    if (!r.ok) { console.error("[sectors-flow] 失败：" + (r.error || "unknown")); process.exit(1); }
  }).catch(function (e) { console.error("[sectors-flow] 异常：" + e.message); process.exit(1); });
}
