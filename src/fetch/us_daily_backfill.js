#!/usr/bin/env node
/* =============================================================================
 * us_daily_backfill.js — 新浪美股日K历史回填（★ 2026-10-11）
 *
 * 解决什么问题：
 *   cross_archive.js 只能从"今天起每天攒"，无法回填历史。
 *   新浪 US_MinKService.getDailyK 接口可回溯到 1984 年，覆盖全历史。
 *   本脚本把 usMap 里 125 只美股的日K批量拉下来，存入 data/cross_us/，
 *   为将来验证「隔夜美股涨跌 → 次日 A 股」积累可回放样本。
 *
 * 数据源：
 *   https://stock.finance.sina.com.cn/usstock/api/jsonp.php/var%20t=/US_MinKService.getDailyK
 *     ?symbol=AAPL&num=9999
 *   ⚠ JSONP 格式：var t=([{d,o,h,l,c,v,a}, ...])
 *   ⚠ 响应前可能带 <script>location.href='...'</script> 干扰，需跳过
 *   ⚠ 必须带 Referer: https://finance.sina.com.cn/
 *
 * 存储格式：
 *   data/cross_us/YYYYMMDD.json —— 每份含当天全部美股的 OHLCV
 *   { date:"YYYYMMDD", ts, stocks:{ AAPL:{o,h,l,c,v}, NVDA:{o,h,l,c,v}, ... }, n, failed:[...] }
 *   与 cross_archive 的 data/cross/ 互补但不重叠（cross 存环境快照，这里存纯日K）。
 *
 * 用法：
 *   node src/fetch/us_daily_backfill.js                    # 回填全部（增量）
 *   node src/fetch/us_daily_backfill.js --days=60          # 只回填最近 60 个交易日
 *   node src/fetch/us_daily_backfill.js --list             # 列出已回填天数
 *   node src/fetch/us_daily_backfill.js --force            # 覆盖已有文件
 *   node src/fetch/us_daily_backfill.js --conc=3           # 并发数（默认 2）
 *   node src/fetch/us_daily_backfill.js --pace=500         # 请求间隔 ms（默认 500）
 *
 * ⚠ 重要边界（与 cross_archive 同款）：
 *   这份存档**当前不被选股/预警/作战单消费**。它现在的唯一用途是
 *   **为将来积累可回放样本**；等天数到了，再走「先测量、再上线」。
 * ==========================================================================*/
"use strict";
const DATA = require("../../data_root.js").DATA;
const TZ = require("../shared/tz.js");
const fs = require("fs");
const path = require("path");
const https = require("https");
const crossCore = require("../core/cross_core.js");

const SUB = "cross_us";
const DEFAULT_CONC = 2;
const DEFAULT_PACE = 500;
const SINA_URL = "https://stock.finance.sina.com.cn/usstock/api/jsonp.php/var%20t=/US_MinKService.getDailyK";
const REFERER = "https://finance.sina.com.cn/";

function subDir(dir) { return path.join(dir || DATA, SUB); }
function fileOf(dir, date) { return path.join(subDir(dir), date + ".json"); }

/* ---------- 新浪代码映射 ---------- */
function readUsCodes(dir) {
  var consts = crossCore.readConsts(dir || DATA);
  if (consts.error) return { error: consts.error };
  var defs = consts.usDef || [];
  /* usDef 里的 c 字段形如 "usNVDA" / "usIXIC" / "hkHSI"。
   * 新浪 symbol 规则：
   *   · 美股个股：去 "us" 前缀 → NVDA / AAPL
   *   · 美股指数：去 "us" 后加 "." 前缀 → .IXIC / .DJI / .INX / .NDX
   *   · 港股（hk 开头）/ OTC：新浪 US_MinKService 不支持 → 跳过 */
  return defs.map(function (x) {
    var raw = x.c || "";
    if (/^hk/.test(raw)) return null; /* 港股不走美股接口 */
    var sina = raw.replace(/^us/, "");
    if (!sina) return null;
    /* 指数判定：只有这 4 个美股指数需要加 "." 前缀（新浪 US_MinKService 的规则） */
    if (sina === "IXIC" || sina === "DJI" || sina === "INX" || sina === "NDX") sina = "." + sina;
    return { key: raw, sina: sina, name: x.n || sina };
  }).filter(function (x) { return x && x.sina.length > 0; });
}

/* ---------- HTTP 抓取（单只） ---------- */
async function fetchOne(sinaCode, num, timeoutMs) {
  const primary = await require("./academic_feeds.js").usDaily(sinaCode, num);
  if (primary) return primary;
  return new Promise(function (resolve) {
    var url = SINA_URL + "?symbol=" + encodeURIComponent(sinaCode) + "&num=" + (num || 9999);
    var opts = { headers: { "Referer": REFERER }, timeout: timeoutMs || 15000 };
    var req = https.get(url, opts, function (res) {
      var body = "";
      res.on("data", function (c) { body += c; });
      res.on("end", function () {
        try {
          /* 剥 JSONP 壳：响应可能是 "<script>...</script>\nvar t=([...])" */
          var m = body.match(/var\s+t\s*=\s*\((\[.*?\])\)\s*;?\s*$/s);
          if (!m) { resolve({ code: sinaCode, error: "JSONP parse fail", raw: body.slice(0, 200) }); return; }
          var arr = JSON.parse(m[1]);
          if (!Array.isArray(arr)) { resolve({ code: sinaCode, error: "not array" }); return; }
          resolve({ code: sinaCode, bars: arr });
        } catch (e) {
          resolve({ code: sinaCode, error: e.message, raw: body.slice(0, 200) });
        }
      });
    });
    req.on("error", function (e) { resolve({ code: sinaCode, error: e.message }); });
    req.on("timeout", function () { req.destroy(); resolve({ code: sinaCode, error: "timeout" }); });
  });
}

/* ---------- 并发控制 + 限速 ---------- */
async function fetchAll(codes, num, conc, paceMs) {
  var results = {};
  var failed = [];
  var queue = codes.slice();
  var running = 0;
  var done = 0;
  var total = codes.length;

  async function worker() {
    while (queue.length > 0) {
      var item = queue.shift();
      running++;
      var r = await fetchOne(item.sina, num);
      running--;
      done++;
      if (r.error) {
        failed.push({ code: item.key, sina: item.sina, error: r.error });
        if (done % 10 === 0 || done === total) {
          process.stderr.write("[us-backfill] " + done + "/" + total + " (failed " + failed.length + ")\n");
        }
      } else {
        results[item.key] = r.bars;
        if (done % 10 === 0 || done === total) {
          process.stderr.write("[us-backfill] " + done + "/" + total + " (ok " + Object.keys(results).length + ")\n");
        }
      }
      /* 限速：每个请求之间至少间隔 paceMs */
      if (queue.length > 0 && paceMs > 0) {
        await new Promise(function (res) { setTimeout(res, paceMs); });
      }
    }
  }

  var workers = [];
  for (var i = 0; i < Math.min(conc, codes.length); i++) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return { results: results, failed: failed };
}

/* ---------- 按日期重组 + 写入 ---------- */
function organizeByDate(allBars) {
  /* allBars = { usNVDA: [{d,o,h,l,c,v},...], ... } */
  var byDate = {};
  var codes = Object.keys(allBars);
  codes.forEach(function (key) {
    var bars = allBars[key];
    if (!Array.isArray(bars)) return;
    bars.forEach(function (b) {
      var d = String(b.d || "").replace(/-/g, "");
      if (!d || d.length !== 8) return;
      if (!byDate[d]) byDate[d] = {};
      byDate[d][key] = { o: +b.o, h: +b.h, l: +b.l, c: +b.c, v: +b.v };
    });
  });
  return byDate;
}

function saveDay(dir, date, stocks, failedCodes) {
  var d = subDir(dir);
  fs.mkdirSync(d, { recursive: true });
  var rec = {
    date: date,
    ts: TZ.isoLocal(),
    stocks: stocks,
    n: Object.keys(stocks).length,
    failed: failedCodes || []
  };
  var p = fileOf(dir, date);
  fs.writeFileSync(p, JSON.stringify(rec) + "\n");
  return { path: p, bytes: fs.statSync(p).size };
}

/* ---------- 覆盖查询 ---------- */
function coverage(dir) {
  var d = subDir(dir);
  var files = [];
  try { files = fs.readdirSync(d).filter(function (f) { return /^\d{8}\.json$/.test(f); }).sort(); } catch (e) { return { days: 0, from: null, to: null, files: [] }; }
  var days = files.map(function (f) { return f.slice(0, 8); });
  return { days: days.length, from: days[0] || null, to: days[days.length - 1] || null, files: days };
}

/* ---------- 交易日过滤 ---------- */
function tradingDatesInRange(fromKey, toKey) {
  /* 用 trading_days 日历过滤：只保留交易日。
   * ★ 2026-11-06 修一个**静默失效**：日历给的是 `YYYY-MM-DD`，而本文件的日期键（文件名 / `allDates`）
   *   是 `YYYYMMDD` ⇒ 直接比字符串时 `"2026-11-05" >= "20261104"` 恒假（`-` < `1`）⇒ `--days=N` **恒得 0 天**、
   *   程序照常打印"完成：写入 0 天"（退出码 0）。实测：`--days=250` 本该写最近 250 个交易日，实际一天都没写。
   *   修法：先归一成 8 位再比。 */
  var tdDates = null;
  try { tdDates = require("../shared/trading_days.js").dates(); } catch (e) { /* 日历不可用 */ }
  if (!tdDates || !tdDates.length) return null; /* 返回 null = 不过滤 */
  var d8 = function (x) { return String(x).replace(/-/g, ""); };
  return tdDates.map(d8).filter(function (d) { return d >= fromKey && d <= toKey; });
}

/* ---------- 主流程 ---------- */
async function run(dir, opts) {
  var o = opts || {};
  var codes = readUsCodes(dir);
  if (codes.error) { console.error("[us-backfill] 读取美股映射失败：" + codes.error); return { ok: false, error: codes.error }; }
  console.log("[us-backfill] 美股映射 " + codes.length + " 只 | 并发 " + (o.conc || DEFAULT_CONC) + " | 步频 " + (o.pace || DEFAULT_PACE) + "ms");

  /* 抓取全部日K（num=9999 拿全历史） */
  var fetch = await fetchAll(codes, 9999, o.conc || DEFAULT_CONC, o.pace || DEFAULT_PACE);
  console.log("[us-backfill] 抓取完成：成功 " + Object.keys(fetch.results).length + " / " + codes.length +
    (fetch.failed.length ? " | 失败 " + fetch.failed.length : ""));

  if (Object.keys(fetch.results).length === 0) {
    console.error("[us-backfill] 无有效数据，不写盘");
    return { ok: false, error: "no data fetched" };
  }

  /* 按日期重组 */
  var byDate = organizeByDate(fetch.results);
  var allDates = Object.keys(byDate).sort();
  console.log("[us-backfill] 日期范围：" + allDates[0] + " ~ " + allDates[allDates.length - 1] + "（" + allDates.length + " 天）");

  /* 可选：只保留最近 N 个交易日 */
  var targetDates = allDates;
  if (o.days && o.days > 0) {
    /* 用交易日日历过滤 */
    var tdRange = tradingDatesInRange(allDates[0], allDates[allDates.length - 1]);
    if (tdRange && tdRange.length) {
      var recentTd = tdRange.slice(-o.days);
      var tdSet = {};
      recentTd.forEach(function (d) { tdSet[d] = true; });
      targetDates = allDates.filter(function (d) { return tdSet[d]; });
      console.log("[us-backfill] 限制最近 " + o.days + " 个交易日 → " + targetDates.length + " 天");
    } else {
      /* 日历不可用，取最后 N 个自然日 */
      targetDates = allDates.slice(-o.days);
      console.log("[us-backfill] 日历不可用，取最后 " + o.days + " 个自然日 → " + targetDates.length + " 天");
    }
  }

  /* 增量写入 */
  var written = 0, skipped = 0, totalBytes = 0;
  var failedPerDay = {};
  fetch.failed.forEach(function (f) { failedPerDay[f.code] = true; });

  targetDates.forEach(function (date) {
    if (!o.force && fs.existsSync(fileOf(dir, date))) { skipped++; return; }
    var stocks = byDate[date];
    if (!stocks || Object.keys(stocks).length === 0) return;
    var failedCodes = Object.keys(failedPerDay);
    var s = saveDay(dir, date, stocks, failedCodes);
    written++;
    totalBytes += s.bytes;
  });

  var cov = coverage(dir);
  console.log("[us-backfill] 完成：写入 " + written + " 天 | 跳过 " + skipped + " 天 | " +
    Math.round(totalBytes / 1024) + " KB | 累计 " + cov.days + " 天（" + cov.from + " ~ " + cov.to + "）");
  if (fetch.failed.length) {
    console.log("[us-backfill] 失败明细（" + fetch.failed.length + " 只）：");
    fetch.failed.forEach(function (f) { console.log("  " + f.key + " (" + f.sina + "): " + f.error); });
  }
  return { ok: true, written: written, skipped: skipped, days: cov.days, from: cov.from, to: cov.to };
}

module.exports = { run, coverage, readUsCodes, fetchOne, organizeByDate, subDir, fileOf, SUB, tradingDatesInRange };

/* ---------- CLI ---------- */
if (require.main === module) {
  require("../shared/env_file.js").load(require("path").join(__dirname,"../../.env"));
  /* ★ 2026-10-12：闸门提到块首（`test_loop_cli` §44 N247 要求「`require.main === module` 之后 500 字内
   *   出现 `cli_flags`」+「可提取的 `const KNOWN`」；旧写法把闸门排在 `gi` 之后 ⇒ 第一格不满足）。 */
  const KNOWN = ["--days", "--list", "--force", "--conc", "--pace", "--help", "-h"];
  const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN,
    "用法：node src/fetch/us_daily_backfill.js [--days N] [--list] [--force] [--conc N] [--pace MS]");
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
    console.log("[us-backfill] 已回填 " + cov.days + " 天" + (cov.days ? "（" + cov.from + " ~ " + cov.to + "）" : ""));
    process.exit(0);
  }

  run(DATA, {
    days: gi("--days", 0),
    force: HAS("--force"),
    conc: gi("--conc", DEFAULT_CONC),
    pace: gi("--pace", DEFAULT_PACE)
  }).then(function (r) {
    if (!r.ok) { console.error("[us-backfill] 失败：" + (r.error || "unknown")); process.exit(1); }
  }).catch(function (e) { console.error("[us-backfill] 异常：" + e.message); process.exit(1); });
}
